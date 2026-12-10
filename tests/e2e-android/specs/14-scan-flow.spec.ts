/**
 * P0-1 扫描闭环（端侧 / Android WebView + 签名包）：扫描入口 → 真 photo-scan → 候选 → 入库 → 3D 定位。
 *
 * 一条用例走完全链路，全部在真机壳（`https://localhost` 页面源 + 真后端 + 真 3D 引擎）里完成：
 *
 *   1. 底部面板「+」→ `PhotoScanModal`（扫描入口）；
 *   2. 点「打开相机拍摄抽屉照 / 模拟拍照触发 AI 识物」→ 经 **Capacitor 相机通道** 拿到一张图
 *      （相机原生选择器是 GUI 交互，不可重复，这里用 `src/camera-stub.ts` 在 WebView 运行时注入确定性桩图；
 *       桩只替换 `Capacitor.nativePromise` 的 `Camera.getPhoto`，业务源码零改动）；
 *   3. 走**真实** `POST /api/v1/households/{id}/ai/photo-scan`（后端 `STOWNEST_AI_MODE=mock` 的
 *      MockVisionScanAdapter 返回确定性候选集合），断言响应含 `candidates[].name` 与 `bbox`；
 *   4. 候选回填表单（名称/分类/过期天数/换季/图标/数量）→ 提交 → 抓 `POST /items` 请求体 → 回读
 *      `GET /items` 与快照，断言落库真值（compartmentId / expireAt / category / seasonal / **icon / quantity**）；
 *   5. 入库后引擎 `focusFurniture(furniture, compartment)` 自动聚焦目标柜体：断言被选中的 pin、
 *      储物格胶囊计数、抽屉内 `item-row-<id>`；再重载页面（等价冷启动）在「清单」里用
 *      `locateItemIn3D` 重新定位，证明定位来自后端快照而不是内存里的乐观态；
 *   6. 截图 5 张 + APK sha256/AVD/logcat 一并打印，供报告留档。
 *
 * 口径说明（P0-1 OBS-1/OBS-2 已收口为**强断言**，不再"按产品现状断言"）：
 * - OBS-1（bbox 呈现）：候选卡片缩略图上必须有 DOM 框选高亮元素（`[data-testid="ai-candidate-<i>-bbox"]`），
 *   且其 left/top/width/height 百分比必须由接口 bbox 线性换算而来（不是写死的占位框）；
 * - OBS-2（icon/quantity 落库）：`POST /items` 请求体必须带 `iconKey`/`quantity` 且与候选一致，
 *   `GET /items` 回读的 `icon`/`quantity` 也必须与候选一致（服务端不再按 `expireAt` 改写 icon、不再固定 1）。
 *   契约见 `docs/04-api-contract.md` §5.2；AVD 上的复现/取证步骤见 `tests/e2e-android/README.md` §6.4。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from '../src/fixtures';
import type { UiSession } from '../src/fixtures';
import { QA_PASSWORD_VALUE, todayPlusDays, type ItemDto } from '../src/api';
import {
  bodyText,
  dismissSplash,
  loginAs,
  openItemForm,
  reloadWebView,
  resetToAuthPanel,
  stabilizeForeground,
  waitForViewportIdle,
  webglContextAlive
} from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';
import { buildCameraStub, cameraStubCalls, installCameraStub } from '../src/camera-stub';
import { APK_PATH, AVD_NAME, DEVICE_API_BASE, REPO_ROOT } from '../src/env';

interface ApiEnvelope<T> {
  code: string;
  message: string;
  data: T;
}

/**
 * 候选 icon 键 → 中文名（镜像 `apps/mobile/src/constants/itemIconRegistry.ts` 的 `ITEM_ICON_LABELS`）。
 * 只覆盖本用例可能拿到的候选键；未收录时测试直接失败（逼迫同步），不静默兜底。
 */
const ICON_LABELS: Record<string, string> = {
  pill: '药品',
  sparkles: '清洁用品',
  snowflake: '冷冻食品',
  package: '包裹'
};

interface ScanCandidate {
  name: string;
  category: string;
  icon: string;
  quantity: number;
  suggestedExpireDays: number | null;
  seasonal: boolean;
  confidence: number;
  bbox: number[];
}

interface ScanPayload {
  provider: string;
  candidates: ScanCandidate[];
}

interface MutationPayload {
  item: ItemDto;
  snapshotVersion: number;
}

/** 3D 视口「定位是否真的动了」的取样区域：避开底部面板与顶部工具条，只取画布中上部。 */
const CANVAS_CLIP = { x: 0, y: 90, width: 400, height: 260 };

function sha1(buf: Buffer): string {
  return createHash('sha1').update(buf).digest('hex').slice(0, 12);
}

/** 对 3D 画布取样区域取帧 hash（相机缓动收敛后两帧相同 → 与 `waitForViewportIdle` 互补）。 */
async function canvasFrameHash(ui: UiSession): Promise<string> {
  const shot = await ui.page.screenshot({ clip: CANVAS_CLIP, animations: 'disabled', timeout: 15_000 });
  return sha1(shot);
}

/**
 * 从 `apps/mobile/src/constants/itemIconRegistry.ts` 解析「选择器实际渲染的图标键」数量。
 *
 * 端侧用例不 import 前端源码（`@/assets/*.svg?raw` 只在 Vite 里能解析），但按钮数必须与
 * `RENDERABLE_ICON_KEYS` 对齐，所以直接读源码解析（该常量允许两种写法：内联字面量 / 别名到核心白名单）。
 * 另有 `apps/mobile/scripts/guard-item-icon-keys.mjs` 在 `lint-test-build` 里守前后端 37 键同源。
 */
function renderableIconKeyCount(): number {
  const registryPath = join(REPO_ROOT, 'apps', 'mobile', 'src', 'constants', 'itemIconRegistry.ts');
  const source = readFileSync(registryPath, 'utf8');
  const start = source.indexOf('export const RENDERABLE_ICON_KEYS');
  if (start < 0) throw new Error('前端常量 RENDERABLE_ICON_KEYS 不存在');
  const declaration = source.slice(start, source.indexOf(';', start));
  if (/=\s*ITEM_ICON_WHITELIST\s*$/.test(declaration.trim())) {
    const coreStart = source.indexOf('export const ITEM_ICON_WHITELIST = [');
    const coreBlock = source.slice(coreStart, source.indexOf('] as const', coreStart));
    return [...coreBlock.matchAll(/'([a-z][a-z-]*)'/g)].length;
  }
  return [...declaration.matchAll(/'([a-z][a-z-]*)'/g)].length;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 等页面里出现匹配文案（toast 只停留 2.6s，且没有 data-testid —— 不为了测试往产品码里加钩子，
 * 所以这里按「轮询 body 文本」取证，返回值写进日志）。
 */
async function waitForBodyMatch(ui: UiSession, pattern: RegExp, timeoutMs = 10_000): Promise<string> {
  const started = Date.now();
  let last = '';
  while (Date.now() - started < timeoutMs) {
    last = await bodyText(ui);
    const hit = last.match(pattern);
    if (hit) return hit[0];
    await ui.page.waitForTimeout(200);
  }
  throw new Error(`页面文案未出现（${timeoutMs}ms）：${pattern}；body 尾部=${last.slice(-200)}`);
}

test.describe('P0-1 扫描闭环（端侧：扫描 → 识别 → 入库 → 3D 定位）', () => {
  test('扫描入口 → 真 photo-scan → 候选回填 → 入库 → 3D 定位（端侧全链路）', async ({ device, api, ui }) => {
    // 端侧整条链路包含一次页面重载（冷启动快照）与两轮 3D 视口收敛，180s 全局超时偏紧，单独放宽并注明。
    test.setTimeout(300_000);
    // 入库会排「每日 09:00」临期提醒（expireDays ≤ 30）：先授权，避免系统权限弹窗抢焦点打断后续交互。
    device.grantNotifications();
    device.resolvePermissionDialog();
    // Android 12+ 精确闹钟默认拒绝：不预授权时插件会跳到系统「闹钟和提醒」设置页（实测抢焦点 + WebView 停合成）
    console.log(`[SCAN] SCHEDULE_EXACT_ALARM 预授权=${device.grantExactAlarms() || 'ok'} 状态=${device.exactAlarmsState().replace(/\s+/g, ' ')}`);
    if (device.dismissSettingsPage()) console.log('[SCAN] 开局清理了残留在前台的系统设置页');

    const apkSha = existsSync(APK_PATH)
      ? createHash('sha256').update(readFileSync(APK_PATH)).digest('hex')
      : 'missing';
    console.log(`[SCAN] APK=${APK_PATH} sha256=${apkSha} AVD=${AVD_NAME} deviceApiBase=${DEVICE_API_BASE}`);

    const qa = await createOwnerHousehold(api, 'scan');
    const snapshotBefore = await api.snapshotT(qa.owner.token, qa.householdId);
    const targetFurniture = snapshotBefore.rooms
      .flatMap((room) => room.furnitures.map((fur) => ({ roomName: room.name, fur })))
      .find((entry) => String(entry.fur.id) === qa.furnitureId);
    const compartmentName =
      targetFurniture?.fur.compartments.find((c) => String(c.id) === qa.compartmentId)?.name ?? '未知抽屉';
    const roomName = targetFurniture?.roomName ?? '验收房间';
    console.log(
      `[SCAN] username=${qa.owner.username} householdId=${qa.householdId} room=${roomName}(${qa.roomId}) ` +
        `furniture=${qa.furnitureId} compartment=${qa.compartmentId}(${compartmentName})`
    );

    // 幂等前置：本轮新建 household 的目标储物格必须是空的（不依赖上一轮残留）
    const itemsBefore = (snapshotBefore.items ?? []).filter((it) => String(it.compartmentId) === qa.compartmentId);
    expect(itemsBefore, '新建 household 的目标储物格应为空（幂等前提）').toHaveLength(0);

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
    await stabilizeForeground(ui, device);
    await dismissSplash(ui);
    await expect(ui.shell.householdSwitcher).toBeVisible({ timeout: 30_000 });

    // ---------- 步骤 1：扫描入口（底部面板「+」→ PhotoScanModal） ----------
    const overviewHash = await canvasFrameHash(ui);
    await openItemForm(ui);
    await expect(ui.sheet.photoScanModal).toBeVisible({ timeout: 20_000 });
    const captureBtn = ui.sheet.aiCaptureBtn;
    await expect(captureBtn).toBeVisible({ timeout: 15_000 });
    await expect(captureBtn).toBeEnabled();

    // 目标储物格：用弹窗里真实的下拉框选择（默认落在「起始抽屉」，这里显式切到本轮 QA 柜）
    const compartmentSelect = ui.page.locator('[data-testid="photo-scan-modal"] select');
    await compartmentSelect.selectOption(qa.compartmentId);
    await expect(ui.sheet.photoScanModal).toContainText(`目标位置：${roomName}`);
    await expect(ui.sheet.photoScanModal).toContainText(compartmentName);
    const scanEntryShot = await ui.screenshot('SCAN-01-scan-entry');
    console.log(`[SCAN] 扫描入口截图=${scanEntryShot} 目标位置=${roomName} · QA柜 · ${compartmentName}`);

    // ---------- 步骤 2：取图（Capacitor 相机通道 + 确定性桩图） ----------
    const stub = buildCameraStub();
    const stubState = await installCameraStub(ui.page, stub);
    expect(stubState.nativePlatform, '必须在真机壳（Capacitor 原生平台）里跑').toBe(true);
    console.log(
      `[SCAN] 相机桩：${stub.width}x${stub.height} bytes=${stub.byteLength} sha256=${stub.sha256}`
    );

    const scanResponsePromise = ui.page.waitForResponse(
      (res) => res.url().includes('/ai/photo-scan') && res.request().method() === 'POST',
      { timeout: 45_000 }
    );
    await captureBtn.click({ timeout: 20_000 });
    const scanResponse = await scanResponsePromise;
    const scanRequest = scanResponse.request();
    const scanRequestBody = JSON.parse(scanRequest.postData() ?? '{}') as {
      compartmentId?: number;
      hintText?: string;
      imageUrl?: string;
    };
    const scanStatus = scanResponse.status();
    const scanEnvelope = (await scanResponse.json()) as ApiEnvelope<ScanPayload>;
    const rateLimitHeaders = {
      minute: scanResponse.headers()['x-ratelimit-remaining'] ?? '',
      daily: scanResponse.headers()['x-ratelimit-daily-remaining'] ?? ''
    };

    // ---------- 步骤 3：真实 photo-scan 通道与候选契约 ----------
    // 端侧通道证明：请求是 WebView 自己发出的（走设备侧 10.0.2.2:8443 自签 TLS 反代），不是宿主进程代发
    expect(new URL(scanResponse.url()).host, '端侧请求必须走设备侧 API 通道').toBe(new URL(DEVICE_API_BASE).host);
    expect(scanStatus, `photo-scan 状态码（body=${JSON.stringify(scanEnvelope)}）`).toBe(200);
    expect(scanEnvelope.code).toBe('OK');
    expect(scanRequestBody.compartmentId, '扫描请求必须带目标储物格').toBe(Number(qa.compartmentId));
    expect(typeof scanRequestBody.hintText, '扫描请求应带 hintText（当前产品口径：物品名为空时用默认提示词）').toBe(
      'string'
    );

    const candidates = scanEnvelope.data.candidates;
    expect(candidates.length, '识别候选不应为空').toBeGreaterThan(0);
    const candidate = candidates[0];
    expect(candidate.name.length, '候选必须有 label（name）').toBeGreaterThan(0);
    expect(candidate.category.length).toBeGreaterThan(0);
    expect(Array.isArray(candidate.bbox) && candidate.bbox.length === 4, '候选必须有 4 元 bbox').toBe(true);
    for (const value of candidate.bbox) {
      expect(typeof value).toBe('number');
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect(candidate.confidence).toBeGreaterThan(0);
    expect(candidate.confidence).toBeLessThanOrEqual(1);
    console.log(
      `[SCAN] photo-scan：status=${scanStatus} provider=${scanEnvelope.data.provider} ` +
        `candidates=${candidates.length} [0]={name=${candidate.name},category=${candidate.category},icon=${candidate.icon},` +
        `qty=${candidate.quantity},expireDays=${candidate.suggestedExpireDays},seasonal=${candidate.seasonal},` +
        `confidence=${candidate.confidence},bbox=[${candidate.bbox.join(',')}]}`
    );
    console.log(
      `[SCAN] 请求体=${JSON.stringify(scanRequestBody)} 剩余配额(分钟/日)=${rateLimitHeaders.minute}/${rateLimitHeaders.daily}`
    );
    const stubCalls = await cameraStubCalls(ui.page);
    expect(stubCalls, '图片应经 Capacitor Camera.getPhoto 通道取得').toContain('Camera.getPhoto');
    console.log(`[SCAN] Capacitor 调用记录=${stubCalls.join(',')}`);

    // ---------- 步骤 3b：UI 上可见（预览图 + 候选回填 + toast） ----------
    const previewImg = ui.page.locator('[data-testid="photo-scan-modal"] img[alt="抽屉拍照预览"]');
    await expect(previewImg).toBeVisible({ timeout: 15_000 });
    const preview = await previewImg.evaluate((el) => {
      const img = el as HTMLImageElement;
      return { naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, srcPrefix: img.src.slice(0, 22) };
    });
    expect(preview.naturalWidth, '预览图必须是能解码的真图片（naturalWidth>0）').toBe(stub.width);
    expect(preview.naturalHeight).toBe(stub.height);
    expect(preview.srcPrefix).toBe('data:image/png;base64,');

    await expect(ui.sheet.itemNameInput).toHaveValue(candidate.name);
    if (candidate.suggestedExpireDays !== null) {
      await expect(ui.sheet.expireDaysInput).toHaveValue(String(candidate.suggestedExpireDays));
    }
    const seasonalChecked = await ui.page
      .locator('[data-testid="photo-scan-modal"] input[type="checkbox"]')
      .isChecked();
    expect(seasonalChecked, '「换季物品」勾选态应跟随候选').toBe(candidate.seasonal);

    // OBS-2 强断言（UI 侧）：候选的 icon/quantity 必须回填到表单
    const quantityInput = ui.page.getByTestId('quantity-input');
    await expect(quantityInput).toHaveValue(String(candidate.quantity));
    const iconOption = ui.page.getByTestId(`icon-option-${candidate.icon}`);
    await expect(iconOption, `候选 icon=${candidate.icon} 必须在图标选择器里可选中`).toBeVisible({
      timeout: 10_000
    });
    expect((await iconOption.getAttribute('class')) ?? '', '候选 icon 应为选中态').toContain('border-[#D46B43]');

    // 候选 icon 的中文名（选择器按钮 aria-label 与「已选：…」文案都必须用它）
    const iconLabelOfCandidate = ICON_LABELS[candidate.icon];
    expect(
      iconLabelOfCandidate,
      `候选 icon=${candidate.icon} 未收录到 ICON_LABELS（请与 ITEM_ICON_LABELS 同步）`
    ).toBeTruthy();

    // ---- A/无障碍强断言：数量输入的可输入性强约束 + 可见范围提示 ----
    expect(await quantityInput.getAttribute('type'), '数量输入必须是 type=number').toBe('number');
    expect(await quantityInput.getAttribute('inputmode'), '数量输入必须声明 inputmode=numeric（唤起数字键盘）').toBe(
      'numeric'
    );
    expect(await quantityInput.getAttribute('min')).toBe('1');
    expect(await quantityInput.getAttribute('max')).toBe('999');
    const quantityHint = ui.page.getByTestId('quantity-hint');
    await expect(quantityHint, '界面必须有可见的 1–999 范围提示（不只是 min/max 属性）').toBeVisible({
      timeout: 10_000
    });
    await expect(quantityHint).toContainText('1–999');
    const quantityBox = await quantityInput.boundingBox();
    expect(quantityBox, '数量输入必须可见').toBeTruthy();
    expect(Math.round(quantityBox!.height), '数量输入触控高度必须 ≥44dp').toBeGreaterThanOrEqual(44);

    // ---- A/无障碍强断言：图标选择器（role=group + 中文 aria-label + aria-pressed + 44dp 触控 + 按钮数） ----
    const iconPicker = ui.page.getByTestId('icon-picker');
    await expect(iconPicker).toBeVisible({ timeout: 10_000 });
    expect(await iconPicker.getAttribute('role'), '图标选择器必须是 role=group').toBe('group');
    expect(await iconPicker.getAttribute('aria-label'), '图标选择器必须有中文组名').toBe('图标选择');
    const iconButtons = iconPicker.locator('button');
    const expectedIconCount = renderableIconKeyCount();
    expect(expectedIconCount, '渲染集合常量应解析出非空键数').toBeGreaterThan(0);
    await expect(
      iconButtons,
      `图标按钮数必须等于 RENDERABLE_ICON_KEYS.length（${expectedIconCount}）`
    ).toHaveCount(expectedIconCount);
    for (let i = 0; i < expectedIconCount; i += 1) {
      const button = iconButtons.nth(i);
      const label = await button.getAttribute('aria-label');
      expect(label ?? '', `第 ${i} 个图标按钮缺少 aria-label`).not.toBe('');
      // 念中文名，不念英文键
      expect(/[^\x00-\x7F]/.test(label ?? ''), `第 ${i} 个图标按钮的 aria-label 应为中文：${label}`).toBe(true);
      const box = await button.boundingBox();
      expect(box, `第 ${i} 个图标按钮必须可见`).toBeTruthy();
      expect(Math.round(box!.width), `第 ${i} 个图标按钮触控宽 ≥44dp`).toBeGreaterThanOrEqual(44);
      expect(Math.round(box!.height), `第 ${i} 个图标按钮触控高 ≥44dp`).toBeGreaterThanOrEqual(44);
    }
    // 选中项可辨识：aria-pressed=true + 可见中文名（不是英文键）
    expect(await iconOption.getAttribute('aria-label'), '候选 icon 的按钮必须有中文 aria-label').toBe(
      iconLabelOfCandidate
    );
    expect(await iconOption.getAttribute('aria-pressed'), '候选 icon 的按钮应为 aria-pressed=true').toBe('true');
    const selectedIconText = ui.page.getByTestId('icon-selected-label');
    await expect(selectedIconText, '选择器下方必须有「已选：<中文名>」可见文字').toContainText(
      `已选：${iconLabelOfCandidate}`
    );
    const nonSelectedButton = iconPicker.locator('button[aria-pressed="false"]').first();
    await expect(nonSelectedButton, '未选中项必须 aria-pressed=false').toHaveCount(1);
    console.log(
      `[SCAN] 图标选择器：${expectedIconCount} 个按钮（= RENDERABLE_ICON_KEYS.length）` +
        ` 组名="${await iconPicker.getAttribute('aria-label')}"` +
        ` 选中「${iconLabelOfCandidate}」aria-pressed=true` +
        ` 数量输入 inputmode=${await quantityInput.getAttribute('inputmode')}` +
        ` 提示="${(await quantityHint.textContent())?.trim()}"`
    );

    // OBS-1 强断言：候选卡片缩略图上必须有 DOM 框选高亮，且坐标来自接口 bbox 的线性换算
    const candidateCard = ui.page.getByTestId('ai-candidate-0');
    await expect(candidateCard, '真候选卡片必须渲染（含缩略图 + bbox 框）').toBeVisible({ timeout: 15_000 });
    const bboxOverlay = ui.page.getByTestId('ai-candidate-0-bbox');
    await expect(bboxOverlay, '候选缩略图上必须渲染 bbox 框选高亮元素').toBeVisible({ timeout: 10_000 });
    // 坐标契约：框的百分比必须由接口 bbox 线性换算而来（读 inline style 原值，不是浏览器换算后的 px）
    const bboxStyle = await bboxOverlay.evaluate((el) => {
      const style = (el as HTMLElement).style;
      return { left: style.left, top: style.top, width: style.width, height: style.height };
    });
    const toPercent = (value: string): number => Number.parseFloat(value);
    const [bx1, by1, bx2, by2] = candidate.bbox;
    const expectPct = {
      left: Math.min(bx1, bx2) * 100,
      top: Math.min(by1, by2) * 100,
      width: Math.abs(bx2 - bx1) * 100,
      height: Math.abs(by2 - by1) * 100
    };
    // 容差 0.5 个百分点：覆盖前端百分比取整（保留 1 位小数）
    for (const key of ['left', 'top', 'width', 'height'] as const) {
      expect(
        Math.abs(toPercent(bboxStyle[key]) - expectPct[key]),
        `bbox ${key}：渲染=${bboxStyle[key]} 期望=${expectPct[key].toFixed(2)}%（接口 bbox=[${candidate.bbox.join(',')}]）`
      ).toBeLessThanOrEqual(0.5);
    }
    // 几何契约：框在缩略图上的实际占位比例与 bbox 一致（证明框真的画在图上，不是零尺寸占位）
    const thumbBox = await ui.page.getByTestId('ai-candidate-0-thumb').boundingBox();
    const overlayBox = await bboxOverlay.boundingBox();
    expect(thumbBox, '候选缩略图必须可见（bbox 的参照坐标系）').toBeTruthy();
    expect(overlayBox, 'bbox 框必须可见').toBeTruthy();
    expect(overlayBox!.width / thumbBox!.width).toBeCloseTo(expectPct.width / 100, 1);
    expect(overlayBox!.height / thumbBox!.height).toBeCloseTo(expectPct.height / 100, 1);
    console.log(
      `[SCAN] 候选卡片 bbox 渲染：left=${bboxStyle.left} top=${bboxStyle.top} width=${bboxStyle.width} ` +
        `height=${bboxStyle.height}；缩略图=${Math.round(thumbBox!.width)}x${Math.round(thumbBox!.height)} ` +
        `框=${Math.round(overlayBox!.width)}x${Math.round(overlayBox!.height)}（接口 bbox=[${candidate.bbox.join(',')}]）`
    );

    const recognizeToast = await waitForBodyMatch(
      ui,
      new RegExp(`${escapeRegExp(scanEnvelope.data.provider)}.*识别到「${escapeRegExp(candidate.name)}」`)
    );
    console.log(
      `[SCAN] UI 回填：name="${candidate.name}" expireDays="${candidate.suggestedExpireDays ?? ''}" ` +
        `seasonal=${seasonalChecked} icon=${candidate.icon} quantity=${candidate.quantity}`
    );
    console.log(`[SCAN] toast="${recognizeToast}"`);
    const candidateShot = await ui.screenshot('SCAN-02-ai-candidates');
    console.log(`[SCAN] 识别候选截图=${candidateShot}（图片 naturalWidth=${preview.naturalWidth}）`);

    // ---------- 步骤 4：确认入库（请求体 + 后端回读一致） ----------
    const itemResponsePromise = ui.page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        res.url().includes(`/households/${qa.householdId}/items`) &&
        !res.url().includes('/take') &&
        !res.url().includes('/return'),
      { timeout: 45_000 }
    );
    await ui.sheet.submitItemBtn.click({ timeout: 20_000 });
    const itemResponse = await itemResponsePromise;
    const itemRequestBody = JSON.parse(itemResponse.request().postData() ?? '{}') as {
      compartmentId?: number;
      name?: string;
      category?: string;
      expireDays?: number | null;
      seasonal?: boolean;
      iconKey?: string;
      quantity?: number;
    };
    const itemStatus = itemResponse.status();
    const itemEnvelope = (await itemResponse.json()) as ApiEnvelope<MutationPayload>;
    expect(itemStatus, `入库状态码（body=${JSON.stringify(itemEnvelope)}）`).toBe(200);
    expect(itemEnvelope.code).toBe('OK');
    await expect(ui.sheet.photoScanModal).toBeHidden({ timeout: 20_000 });

    console.log(`[SCAN] 入库请求体=${JSON.stringify(itemRequestBody)}`);
    expect(itemRequestBody.compartmentId).toBe(Number(qa.compartmentId));
    expect(itemRequestBody.name).toBe(candidate.name);
    expect(itemRequestBody.category).toBe(candidate.category);
    expect(itemRequestBody.expireDays).toBe(candidate.suggestedExpireDays);
    expect(itemRequestBody.seasonal).toBe(candidate.seasonal);
    // OBS-2 强断言（请求体侧）：候选 icon/quantity 必须随请求一起入库，而不是留给服务端派生
    expect(itemRequestBody.iconKey, '入库请求体必须带候选 iconKey').toBe(candidate.icon);
    expect(itemRequestBody.quantity, '入库请求体必须带候选 quantity').toBe(candidate.quantity);

    // 后端真值：GET /items 回读（只看 UI 文案不算通过）
    const itemsAfter = await api.listItems(qa.owner.token, qa.householdId);
    const created = itemsAfter.find((it) => it.name === candidate.name);
    expect(created, `后端应能查到物品 ${candidate.name}`).toBeTruthy();
    const expectedExpireAt = candidate.suggestedExpireDays ? todayPlusDays(candidate.suggestedExpireDays) : null;
    console.log(
      `[SCAN] 回读真值 itemId=${created!.id}（POST 返回=${itemEnvelope.data.item.id}）` +
        ` compartmentId=${created!.compartmentId} category=${created!.category} expireAt=${created!.expireAt}` +
        `（期望 ${expectedExpireAt}） icon=${created!.icon} quantity=${created!.quantity} seasonal=${created!.seasonal}`
    );
    expect(String(created!.id)).toBe(String(itemEnvelope.data.item.id));
    expect(String(created!.compartmentId)).toBe(qa.compartmentId);
    expect(created!.category).toBe(candidate.category);
    expect(created!.seasonal).toBe(candidate.seasonal);
    expect(created!.expireAt ?? null).toBe(expectedExpireAt);
    // OBS-2 强断言（落库侧）：GET /items 回读的 icon/quantity 必须与候选完全一致
    expect(created!.icon, `候选 icon=${candidate.icon} 必须落库（不再按 expireAt 派生）`).toBe(candidate.icon);
    expect(created!.quantity, `候选 quantity=${candidate.quantity} 必须落库（不再固定 1）`).toBe(
      candidate.quantity
    );
    expect(itemEnvelope.data.item.icon, 'POST 响应回显 icon 也必须是候选值').toBe(candidate.icon);
    expect(itemEnvelope.data.item.quantity, 'POST 响应回显 quantity 也必须是候选值').toBe(candidate.quantity);
    console.log(`[SCAN][OBS-2] icon=${created!.icon} quantity=${created!.quantity} 与候选一致（落库 + 回读 + 响应三处一致）`);

    const snapshotAfter = await api.snapshotT(qa.owner.token, qa.householdId);
    const inCompartment = (snapshotAfter.items ?? []).filter(
      (it) => String(it.compartmentId) === qa.compartmentId
    );
    expect(inCompartment.map((it) => it.name)).toContain(candidate.name);

    // ---------- 步骤 5：3D 定位（入库后自动 focusFurniture + 选中态可见） ----------
    // 入库时可能因精确闹钟/通知权限把系统页拉到前台（会抢焦点 + 停合成）：先收回 App 再取样
    if (device.dismissSettingsPage()) console.log('[SCAN] 已从系统设置页返回 App（入库触发的权限跳转）');
    stabilizeForeground(ui, device);
    device.resolvePermissionDialog();
    device.ensureAppForeground();
    await ui.page.waitForTimeout(300);

    const idleAfterSubmit = await waitForViewportIdle(ui, { timeoutMs: 45_000 });
    const focusedHash = await canvasFrameHash(ui);
    console.log(
      `[SCAN] 入库后 3D 收敛：${idleAfterSubmit.elapsedMs}ms 稳定帧=${idleAfterSubmit.stableFrames} ` +
        `fps≈${idleAfterSubmit.fps} 帧hash 概览=${overviewHash} 聚焦=${focusedHash}`
    );
    expect(focusedHash, '入库后 3D 视口必须发生定位变化（相机移到目标柜体）').not.toBe(overviewHash);

    const pin = ui.page.getByTestId(`pin-${qa.furnitureId}`);
    await expect(pin).toBeVisible({ timeout: 15_000 });
    const pinBadgeClass = await pin.locator('div').first().getAttribute('class');
    expect(pinBadgeClass ?? '', '目标家具的 pin 应处于选中（高亮）态').toContain('border-[#D46B43]/60');

    // 储物格胶囊：真实 `selectCompartment` 交互点。注意 Playwright 的 hasText 正则**不做首尾 trim**
    // （实测 button.textContent = "默认储物格 (1) "，带尾随空格），所以不能用 `$` 锚定。
    const compartmentCapsule = ui.page
      .locator('aside button')
      .filter({ hasText: new RegExp(`${escapeRegExp(compartmentName)}\\s*\\(1\\)`) })
      .first();
    await expect(compartmentCapsule).toBeVisible({ timeout: 15_000 });
    const capsuleClass = await compartmentCapsule.getAttribute('class');
    expect(capsuleClass ?? '', '目标储物格胶囊应为选中态').toContain('bg-[#D46B43]');
    await compartmentCapsule.click({ timeout: 15_000 }); // 真实 selectCompartment 交互

    const itemRow = ui.page.getByTestId(`item-row-${created!.id}`);
    await expect(itemRow).toBeVisible({ timeout: 15_000 });
    await expect(itemRow).toContainText(candidate.name);
    console.log(
      `[SCAN] 3D 定位：pin 选中=${Boolean(pinBadgeClass?.includes('border-[#D46B43]'))} ` +
        `胶囊="${compartmentName} (1)" 选中=${capsuleClass?.includes('bg-[#D46B43]')} itemRow=${created!.id}`
    );
    const focusShot = await ui.screenshot('SCAN-03-3d-focus');
    console.log(`[SCAN] 3D 定位截图=${focusShot}`);

    // ---------- 步骤 6：冷启动复现（重载 → 清单 → 再次 3D 定位） ----------
    // 目的：证明 3D 定位来自后端快照，而不是 submit 之后内存里的乐观态。
    await reloadWebView(ui);
    await expect(ui.shell.householdSwitcher).toBeVisible({ timeout: 30_000 });
    await stabilizeForeground(ui, device);
    await ui.sheet.tab('inventory').click();
    const reloadedRow = ui.page.getByTestId(`item-row-${created!.id}`);
    await expect(reloadedRow).toBeVisible({ timeout: 20_000 });
    await expect(reloadedRow).toContainText(candidate.name);
    await expect(reloadedRow).toContainText(roomName);
    await expect(reloadedRow).toContainText('QA柜');
    const listShot = await ui.screenshot('SCAN-04-inventory-after-reload');
    console.log(`[SCAN] 冷启动清单截图=${listShot}（条目=${created!.id} ${roomName} · QA柜）`);

    const beforeLocateHash = await canvasFrameHash(ui);
    await reloadedRow.click({ timeout: 15_000 });
    const locateToast = await waitForBodyMatch(ui, new RegExp(`已定位：${escapeRegExp(roomName)} · QA柜「`));
    const idleAfterLocate = await waitForViewportIdle(ui, { timeoutMs: 45_000 });
    const locatedHash = await canvasFrameHash(ui);
    console.log(
      `[SCAN] 清单点击定位 toast="${locateToast}" 收敛=${idleAfterLocate.elapsedMs}ms fps≈${idleAfterLocate.fps} ` +
        `帧hash 定位前=${beforeLocateHash} 定位后=${locatedHash}`
    );
    expect(locatedHash).not.toBe(beforeLocateHash);
    const pinAfterLocate = await pin.locator('div').first().getAttribute('class');
    expect(pinAfterLocate ?? '', '冷启动后重新定位，pin 仍应高亮').toContain('border-[#D46B43]/60');

    const locateShot = await ui.screenshot('SCAN-05-3d-locate-after-reload');
    const deviceShot = device.screencap('SCAN-06-device-screencap');
    console.log(`[SCAN] 冷启动定位截图=${locateShot} 设备截图=${deviceShot}`);

    // ---------- 收尾取证：WebGL 存活 + logcat ----------
    const webgl = await webglContextAlive(ui);
    const logcat = device.logcatErrors();
    console.log(
      `[SCAN] WebGL canvases=${webgl.canvases} alive=${webgl.alive} lost=${webgl.lost}；` +
        `logcat FATAL=${logcat.fatal} AndroidRuntime=${logcat.androidRuntime} E chromium=${logcat.chromiumError}`
    );
    expect(webgl.lost, '3D 画布不应出现 WebGL context lost').toBe(0);
    expect(logcat.fatal, 'logcat 不应出现 FATAL').toBe(0);

    console.log(
      `[SCAN][SUMMARY] ${JSON.stringify({
        householdId: qa.householdId,
        room: `${roomName}(${qa.roomId})`,
        furnitureId: qa.furnitureId,
        compartmentId: qa.compartmentId,
        compartmentName,
        provider: scanEnvelope.data.provider,
        candidate: candidate.name,
        bbox: candidate.bbox,
        itemId: created!.id,
        expireAt: created!.expireAt,
        icon: created!.icon,
        quantity: created!.quantity,
        photos: [scanEntryShot, candidateShot, focusShot, listShot, locateShot, deviceShot],
        apkSha256: apkSha,
        avd: AVD_NAME
      })}`
    );
  });
});
