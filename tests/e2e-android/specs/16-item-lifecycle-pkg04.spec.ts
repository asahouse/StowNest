/**
 * P0-3 PKG-04 物品生命周期端侧验收（层 2：Android 模拟器 + debug APK + 真后端）。
 *
 * 一条真实操作链（全部在端侧点，不用 Web 端替代）：
 *   AI 余量徽章（服务端真值）→ 编辑（名称/图标/数量/过期天数/归类）→ 跨格移动（跨家具跨房间）→
 *   删除（二步确认）→ 批量入库（含一条故意失败，逐条显示成败原因）→ 搜索命中（真实 `/items/search`）→
 *   断网搜索回落本地过滤 + 离线角标。
 *
 * 证据口径（与任务书一致）：
 * - 每一步 CDP 截图落在 `.qa-artifacts/layer2/PKG04-*.png`；
 * - **接口回读**：每一步都用宿主机侧 `GET /items`（与端侧同一读路径）回读真值，不靠 UI 文案自证；
 * - **端侧可见**：新增字段（批量批次 `batchId`、AI 余量）必须同时有 UI 可见证据（`item-batch-badge-*` /
 *   `ai-quota-badge`）与接口回读证据；
 * - 断网用 CDP `Network.emulateNetworkConditions(offline)` 注入（渲染进程内生效，等价飞行模式），
 *   并断言「搜索回落本地过滤 + 离线角标」既有一致性；
 * - logcat 保留 WebView console 行，便于把端侧行为对回代码。
 *
 * 前置（README §2）：宿主机 8080 真后端 + debug APK（debug 包已放行混合内容，可直连 10.0.2.2:8080）。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import { APK_PATH, AVD_NAME, DEVICE_API_BASE } from '../src/env';
import {
  dismissSplash,
  loginAs,
  resetToAuthPanel,
  stabilizeForeground,
  waitForViewportIdle
} from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

const STAMP = Math.floor(Date.now() / 1000) % 100000;
const EDIT_NAME = `PKG04 编辑后 ${STAMP}`;
const DELETE_NAME = `PKG04 待删除 ${STAMP}`;
const BATCH_NAME = `PKG04 批量成功 ${STAMP}`;
const SEARCH_KEYWORD = `PKG04编辑后${STAMP}`;

test.describe('P0-3 物品生命周期（编辑/移动/删除/批量/真实搜索/离线回落/AI 余量）', () => {
  test('端侧整链：编辑 → 跨格移动 → 删除 → 批量（含失败行）→ 搜索 → 断网回落 → 余量徽章', async ({
    device,
    api,
    ui
  }) => {
    test.setTimeout(900_000);

    // ---------------------------------------------------------------- 0) 环境与证据头
    const qa = await createOwnerHousehold(api, 'pkg04');
    const { owner, householdId } = qa;
    const stamp = Math.floor(Date.now() / 1000) % 100000;

    // 第二个储物格：另一个房间里的另一件家具 → 天然「跨家具 + 跨房间」
    const targetRoom = await api.createRoom(owner.token, householdId, {
      name: `PKG04 次卧 ${stamp}`,
      widthM: 4.2,
      depthM: 3.6
    });
    const targetFurniture = await api.createFurniture(owner.token, householdId, String(targetRoom.id), {
      name: 'PKG04 目标柜 · 抽屉',
      shortName: 'PKG04柜',
      templateType: 'drawer_unit',
      pos: [0.2, 0.65, -1.2],
      size: [1.35, 1.25, 0.7]
    });
    const snap = await api.snapshotT(owner.token, householdId);
    const targetCompartmentId = String(
      snap.rooms
        .flatMap((room) => room.furnitures)
        .find((f) => String(f.id) === String(targetFurniture.id))?.compartments[0]?.id ?? ''
    );
    expect(targetCompartmentId, '目标家具应自动带一个储物格').not.toBe('');

    const seed = await api.createItem(owner.token, householdId, {
      compartmentId: qa.compartmentId,
      name: `PKG04 待编辑 ${stamp}`,
      category: '日用',
      expireDays: null
    });
    const seedId = String(seed.item.id);
    const toDelete = await api.createItem(owner.token, householdId, {
      compartmentId: qa.compartmentId,
      name: DELETE_NAME,
      category: '日用'
    });
    const deleteId = String(toDelete.item.id);

    const apkSha = existsSync(APK_PATH)
      ? createHash('sha256').update(readFileSync(APK_PATH)).digest('hex')
      : '(APK not found)';
    const webview = device
      .dumpsys('webviewupdate')
      .split(/\r?\n/)
      .find((line) => line.includes('Current WebView package'))
      ?.trim();
    console.log(
      `[PKG04] APK=${APK_PATH} sha256=${apkSha} AVD=${AVD_NAME} serial=${device.serial} deviceApiBase=${DEVICE_API_BASE}`
    );
    console.log(
      `[PKG04] 设备：model=${device.adb(['shell', 'getprop', 'ro.product.model']).trim()} ` +
        `release=${device.adb(['shell', 'getprop', 'ro.build.version.release']).trim()} ` +
        `sdk=${device.adb(['shell', 'getprop', 'ro.build.version.sdk']).trim()} ` +
        `wm=${device.wmSizeCurrent().replace(/\s+/g, ' ')} ` +
        `density=${device.adb(['shell', 'wm', 'density']).trim().replace(/\s+/g, ' ')} ` +
        `webview="${webview ?? 'unknown'}"`
    );
    console.log(
      `[PKG04] QA username=${owner.username} householdId=${householdId} ` +
        `源格=${qa.compartmentId} 目标格=${targetCompartmentId} seedItemId=${seedId} deleteItemId=${deleteId}`
    );

    device.logcatClear();
    device.grantNotifications();
    device.grantExactAlarms();

    await resetToAuthPanel(ui);
    await loginAs(ui, owner.username, QA_PASSWORD_VALUE);
    await dismissSplash(ui);
    await waitForViewportIdle(ui);

    // 记录端侧真实发出的搜索请求（证明搜索走的是 /items/search，不是端侧过滤）
    const searchRequests: string[] = [];
    ui.page.on('request', (req) => {
      if (req.url().includes('/items/search')) searchRequests.push(req.url());
    });

    // ---------------------------------------------------------------- 1) AI 余量徽章
    await ui.sheet.tab('inventory').click();
    await expect(ui.page.getByTestId('ai-quota-badge')).toBeVisible({ timeout: 25_000 });

    const quota = await api.aiQuota(owner.token, householdId);
    const quotaText = (await ui.page.getByTestId('ai-quota-badge').innerText()).replace(/\s+/g, ' ');
    console.log(
      `[PKG04][1/8] AI 余量徽章 UI="${quotaText}" 接口回读 dailyRemaining=${quota.dailyRemaining}/${quota.dailyLimit} date=${quota.date}`
    );
    expect(quotaText).toContain('今日剩余');
    expect(quotaText).toContain(`${quota.dailyRemaining}/${quota.dailyLimit}`);
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-01-ai-quota-badge');

    // ---------------------------------------------------------------- 2) 编辑物品
    await expect(ui.page.getByTestId(`item-edit-btn-${seedId}`)).toBeVisible({ timeout: 25_000 });
    await ui.page.getByTestId(`item-edit-btn-${seedId}`).click();
    await expect(ui.page.getByTestId('item-lifecycle-sheet')).toBeVisible({ timeout: 15_000 });

    await ui.page.getByTestId('item-edit-name').fill(EDIT_NAME);
    await ui.page.getByTestId('item-edit-category').fill('药品');
    await ui.page.getByTestId('item-edit-icon').selectOption('heart-pulse');
    await ui.page.getByTestId('item-edit-quantity').fill('7');
    await ui.page.getByTestId('item-edit-expire-days').fill('45');
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-02-edit-form');
    await ui.page.getByTestId('item-edit-save').click();
    await expect(ui.page.getByTestId('item-lifecycle-sheet')).toBeHidden({ timeout: 25_000 });

    await expect
      .poll(
        async () => {
          const items = await api.listItems(owner.token, householdId);
          const item = items.find((it) => it.id === seedId);
          return item ? `${item.name}|${item.icon}|${item.quantity}|${item.category}` : 'missing';
        },
        { timeout: 30_000, message: '编辑后 GET /items 应回读到新值' }
      )
      .toBe(`${EDIT_NAME}|heart-pulse|7|药品`);

    const edited = (await api.listItems(owner.token, householdId)).find((it) => it.id === seedId)!;
    // 过期日期的「today」由服务端 JVM 时区决定，测试机时区不同就会差一天；
    // 因此用同一条链路的服务端真值作基准：再用 API 造一件 expireDays=45 的物品，回读它的 expireAt。
    const expireProbe = await api.createItem(owner.token, householdId, {
      compartmentId: qa.compartmentId,
      name: `PKG04 期限基准 ${stamp}`,
      expireDays: 45
    });
    console.log(
      `[PKG04][2/8] 编辑回读：name=${edited.name} icon=${edited.icon} quantity=${edited.quantity} ` +
        `category=${edited.category} expireAt=${edited.expireAt}（服务端 expireDays=45 基准=${expireProbe.item.expireAt}）`
    );
    expect(edited.expireAt, '编辑的过期天数应落库成与服务端同一口径的 today+45').toBe(
      expireProbe.item.expireAt
    );
    // 端侧可见：清单行同样显示新名称（UI 与接口同源，双向都要有证据）
    await expect(
      ui.page.getByTestId(`item-row-${seedId}`).filter({ hasText: EDIT_NAME })
    ).toBeVisible({ timeout: 25_000 });
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-03-edited-in-list');

    // ---------------------------------------------------------------- 3) 跨格移动
    await ui.page.getByTestId(`item-edit-btn-${seedId}`).click();
    await expect(ui.page.getByTestId('item-lifecycle-sheet')).toBeVisible({ timeout: 15_000 });
    await ui.page.getByTestId('item-move-target').selectOption(targetCompartmentId);
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-04-move-target');
    await ui.page.getByTestId('item-move-submit').click();
    await expect(ui.page.getByTestId('item-lifecycle-sheet')).toBeHidden({ timeout: 25_000 });

    await expect
      .poll(
        async () => {
          const items = await api.listItems(owner.token, householdId);
          return items.find((it) => it.id === seedId)?.compartmentId ?? 'missing';
        },
        { timeout: 30_000, message: '移动后 GET /items 应回读到目标格' }
      )
      .toBe(targetCompartmentId);

    const afterMove = await api.listItems(owner.token, householdId);
    const movedItem = afterMove.find((it) => it.id === seedId)!;
    const stillInSource = afterMove.filter(
      (it) => it.compartmentId === qa.compartmentId && it.id === seedId
    );
    console.log(
      `[PKG04][3/8] 移动回读：compartmentId=${movedItem.compartmentId}（目标 ${targetCompartmentId}）源格残留=${stillInSource.length}`
    );
    expect(movedItem.compartmentId).toBe(targetCompartmentId);
    expect(stillInSource).toHaveLength(0);

    // 刷新 + 重开（reload）后仍然一致：移动是改同一行，不是端侧临时状态
    await ui.page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
    await dismissSplash(ui);
    await waitForViewportIdle(ui);
    const afterReload = (await api.listItems(owner.token, householdId)).find((it) => it.id === seedId)!;
    expect(afterReload.compartmentId, '刷新重开后目标格仍持有该物品').toBe(targetCompartmentId);
    console.log(`[PKG04][3/8] reload 后回读 compartmentId=${afterReload.compartmentId} 一致 ✓`);

    // ---------------------------------------------------------------- 4) 删除（二步确认）
    await ui.sheet.tab('inventory').click();
    await expect(ui.page.getByTestId(`item-edit-btn-${deleteId}`)).toBeVisible({ timeout: 30_000 });
    await ui.page.getByTestId(`item-edit-btn-${deleteId}`).click();
    await expect(ui.page.getByTestId('item-lifecycle-sheet')).toBeVisible({ timeout: 15_000 });
    await ui.page.getByTestId('item-delete-btn').click();
    await expect(ui.page.getByTestId('item-delete-confirm')).toBeVisible({ timeout: 10_000 });
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-05-delete-confirm');
    await ui.page.getByTestId('item-delete-btn').click();
    await expect(ui.page.getByTestId('item-lifecycle-sheet')).toBeHidden({ timeout: 25_000 });

    await expect
      .poll(
        async () => (await api.listItems(owner.token, householdId)).some((it) => it.id === deleteId),
        { timeout: 30_000, message: '删除后 GET /items 不应再有该物品' }
      )
      .toBe(false);
    const hitsAfterDelete = await api.search(owner.token, householdId, DELETE_NAME);
    console.log(
      `[PKG04][4/8] 删除回读：listItems 命中=${(await api.listItems(owner.token, householdId)).filter((i) => i.id === deleteId).length} ` +
        `search 命中=${hitsAfterDelete.filter((h) => h.name === DELETE_NAME).length}`
    );
    expect(hitsAfterDelete.filter((h) => h.name === DELETE_NAME)).toHaveLength(0);
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-06-deleted');

    // ---------------------------------------------------------------- 5) 批量入库（含故意失败）
    await ui.page.getByTestId('batch-ingest-entry').click();
    await expect(ui.page.getByTestId('batch-ingest-sheet')).toBeVisible({ timeout: 15_000 });
    await ui.page.getByTestId('batch-row-name-0').fill(BATCH_NAME);
    await ui.page.getByTestId('batch-row-quantity-0').fill('3');
    await ui.page.getByTestId('batch-row-expire-days-0').fill('20');
    // 第 2 行故意留空名称 → 该行必须逐条显示失败原因，但不影响第 1 行落库
    await ui.page.getByTestId('batch-row-name-1').fill('');
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-07-batch-form');
    await ui.page.getByTestId('batch-submit').click();

    await expect(ui.page.getByTestId('batch-row-result-0')).toContainText('成功', { timeout: 30_000 });
    await expect(ui.page.getByTestId('batch-row-result-1')).toContainText('失败', { timeout: 15_000 });
    await expect(ui.page.getByTestId('batch-row-result-1')).toContainText('名称', { timeout: 15_000 });
    const batchIdText = (await ui.page.getByTestId('batch-id-badge').innerText()).replace(/\s+/g, ' ');
    const batchId = /PB-[0-9A-Za-z-]+/.exec(batchIdText)?.[0] ?? '';
    console.log(`[PKG04][5/8] 批量逐行结果：${await ui.page.getByTestId('batch-result-summary').innerText()} | 批次=${batchId}`);
    expect(batchId, '端侧应显示服务端返回的批次号').toContain('PB-');
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-08-batch-results');
    await ui.page.getByTestId('batch-ingest-close').click();
    await expect(ui.page.getByTestId('batch-ingest-sheet')).toBeHidden({ timeout: 15_000 });

    // 接口回读：批量成功行可读、batchId 落库；故意失败那行没有落库
    const batchReadback = await api.listItems(owner.token, householdId);
    const batchRow = batchReadback.find((it) => it.name === BATCH_NAME);
    console.log(
      `[PKG04][5/8] 批量接口回读：itemId=${batchRow?.id} batchId=${batchRow?.batchId} ` +
        `quantity=${batchRow?.quantity} 失败行是否存在=${batchReadback.some((it) => it.name === '')}`
    );
    expect(batchRow, '批量成功行应能 GET /items 回读到').toBeTruthy();
    expect(batchRow!.batchId, 'GET /items 回读 batchId 应与端侧显示一致').toBe(batchId);
    expect(batchRow!.quantity).toBe(3);
    // 端侧可见（第二半证据）：清单行显示同一个批次号
    await expect(
      ui.page.getByTestId(`item-batch-badge-${batchRow!.id}`)
    ).toContainText(batchId, { timeout: 25_000 });
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-09-batch-badge-in-list');

    // ---------------------------------------------------------------- 6) 搜索命中（真实接口）
    searchRequests.length = 0;
    await ui.page.getByTestId('search-toggle-btn').click();
    const searchInput = ui.page.getByTestId('search-input');
    await expect(searchInput).toBeVisible({ timeout: 15_000 });
    await searchInput.click();
    await stabilizeForeground(ui, device);
    await ui.cdp.send('Input.insertText', { text: SEARCH_KEYWORD });
    const searchRoot = searchInput.locator('xpath=ancestor::div[contains(@class,"max-w-md")]');
    await expect
      .poll(async () => searchRoot.locator('div.absolute.sheet-card button').allInnerTexts(), {
        timeout: 30_000,
        message: '真实 /items/search 应命中编辑后的物品名'
      })
      .toEqual(expect.arrayContaining([expect.stringContaining(EDIT_NAME)]));
    console.log(
      `[PKG04][6/8] 端侧搜索请求=${searchRequests.length} 条：${searchRequests.map((u) => u.split('/api/v1')[1]).join(' | ')}`
    );
    expect(searchRequests.length, '搜索必须走真实 /items/search（不得停留在端侧过滤）').toBeGreaterThan(0);
    await expect(ui.page.getByTestId('search-offline-badge')).toHaveCount(0);
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-10-search-online');

    // ---------------------------------------------------------------- 7) 断网 → 本地过滤 + 离线角标
    await ui.cdp.send('Network.enable');
    await ui.cdp.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0
    });
    // 触发一次新搜索：断网下真实接口会失败，必须回落端侧过滤并且亮离线角标
    await searchInput.fill('');
    await ui.page.waitForTimeout(300);
    await ui.cdp.send('Input.insertText', { text: SEARCH_KEYWORD });
    await expect(ui.page.getByTestId('search-offline-badge')).toBeVisible({ timeout: 30_000 });
    const offlineBadgeText = (await ui.page.getByTestId('search-offline-badge').innerText()).replace(/\s+/g, ' ');
    await expect
      .poll(async () => searchRoot.locator('div.absolute.sheet-card button').allInnerTexts(), {
        timeout: 30_000,
        message: '断网后应回落端侧过滤并仍能命中本机快照里的物品'
      })
      .toEqual(expect.arrayContaining([expect.stringContaining(EDIT_NAME)]));
    console.log(`[PKG04][7/8] 断网搜索：离线角标="${offlineBadgeText}" 本地命中仍包含「${EDIT_NAME}」`);
    expect(offlineBadgeText).toContain('本地过滤');
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-11-search-offline-fallback');

    await ui.cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1
    });

    // ---------------------------------------------------------------- 8) logcat 关键行
    const logcat = device.logcatDump();
    const keyLines = logcat
      .split(/\r?\n/)
      .filter((line) => /\[store\]|backendMode|items\/search|item-|PKG04/.test(line))
      .slice(-25);
    console.log(`[PKG04][8/8] logcat 关键行（${keyLines.length} 条）：`);
    for (const line of keyLines) console.log(`  ${line}`);
    await stabilizeForeground(ui, device);
    await ui.screenshot('PKG04-12-final');
  });
});
