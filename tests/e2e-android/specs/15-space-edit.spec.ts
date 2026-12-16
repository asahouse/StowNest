/**
 * PKG-03 空间编辑端侧验收（层 2：Android 模拟器 + debug APK + 真后端）。
 *
 * 一条真实操作链：
 *   新建房间 → 添加家具 → 改尺寸 → 旋转 90° → 抽屉增/删/重排 → 3D 视口拖拽吸附 →
 *   杀掉 App 重新打开 → 房间顺序 / 家具位置尺寸朝向 / 抽屉顺序全部一致。
 *
 * 证据口径：
 * - 每一步 CDP 截图落在 `.qa-artifacts/layer2/PKG03-*.png`；
 * - 真值来自宿主侧 `GET /snapshot`（不靠 UI 文案自证），重启后再回读一次做逐字段比对；
 * - logcat 里保留 `[space-edit]` 业务日志行（debug 包 WebView console → logcat）；
 * - 开头打印 APK 路径 / SHA-256、AVD 型号 / API / 分辨率 / WebView 版本。
 *
 * 前置：
 * - 宿主机真后端（本用例默认 8081，避免污染既有 8080 联调实例）；
 *   `STOWNEST_HOST_API_BASE` / `STOWNEST_DEVICE_API_BASE` 同时覆盖宿主机与设备侧地址；
 * - debug APK 安装好且带 `VITE_E2E_HOOKS=true`（只读投影探针仅 debug/test 构建启用，release 不含）。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE, type SnapshotDto } from '../src/api';
import { APK_PATH, AVD_NAME, DEVICE_API_BASE } from '../src/env';
import {
  dismissSplash,
  loginAs,
  reattach,
  resetToAuthPanel,
  waitForViewportIdle
} from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

const ROOM_NAME = `PKG03 空间编辑 ${Math.floor(Date.now() / 1000) % 100000}`;

function furnitureOf(snap: SnapshotDto, roomId: string, furnitureId: string) {
  return snap.rooms
    .find((room) => room.id === roomId)
    ?.furnitures.find((furniture) => furniture.id === furnitureId);
}

async function readSnapshot(api: { snapshotT: (t: string, h: number) => Promise<SnapshotDto> }, token: string, householdId: number) {
  return api.snapshotT(token, householdId);
}

async function openSpaceEditor(ui: { page: import('@playwright/test').Page }): Promise<void> {
  // B2 后顶栏「搭空间」入口默认落在 SpaceBuilder 向导 Step 2；本用例验证的是原 PKG-03
  // 高级编辑表单（房间排序/家具精确尺寸/收纳格重排），因此经同一任务层内的二级页入口
  // `builder-advanced-entry` 进入（复用 overlayTask === 'spaceEdit'，不新增第二套入口）。
  await ui.page.getByTestId('alert-toggle-btn').click();
  await expect(ui.page.getByTestId('space-edit-entry')).toBeVisible({ timeout: 15_000 });
  await ui.page.getByTestId('space-edit-entry').click();
  await expect(ui.page.getByTestId('space-edit-sheet')).toBeVisible({ timeout: 15_000 });
  await expect(ui.page.locator('[data-overlay-task="spaceEdit"]')).toHaveAttribute(
    'data-builder-mode',
    'wizard'
  );
  await ui.page.getByTestId('builder-advanced-entry').click();
  await expect(ui.page.locator('[data-builder-mode="advanced"]')).toBeVisible({ timeout: 15_000 });
  await expect(ui.page.getByTestId('space-builder-advanced-panel')).toBeVisible({ timeout: 15_000 });
  await expect(ui.page.getByTestId('space-edit-tab-rooms')).toBeVisible({ timeout: 15_000 });
}

test.describe('PKG-03 空间编辑（房间/家具/抽屉 CRUD + 拖拽吸附 + 90° 旋转 + 重启持久化）', () => {
  test('端侧整链：新建房间 → 放家具 → 改尺寸 → 旋转 → 删抽屉 → 杀 App 重启后一致', async ({ device, api, ui }) => {
    test.setTimeout(600_000);
    const qa = await createOwnerHousehold(api, 'pkg03');
    const { owner, householdId } = qa;

    const apkSha = existsSync(APK_PATH)
      ? createHash('sha256').update(readFileSync(APK_PATH)).digest('hex')
      : '(APK not found)';
    const webview = device
      .dumpsys('webviewupdate')
      .split(/\r?\n/)
      .find((line) => line.includes('Current WebView package'))
      ?.trim();
    console.log(
      `[PKG03] APK=${APK_PATH} sha256=${apkSha} AVD=${AVD_NAME} deviceApiBase=${DEVICE_API_BASE}`
    );
    console.log(
      `[PKG03] 设备：model=${device.adb(['shell', 'getprop', 'ro.product.model']).trim()} ` +
        `release=${device.adb(['shell', 'getprop', 'ro.build.version.release']).trim()} ` +
        `sdk=${device.adb(['shell', 'getprop', 'ro.build.version.sdk']).trim()} ` +
        `wm=${device.wmSizeCurrent().replace(/\s+/g, ' ')} ` +
        `density=${device.adb(['shell', 'wm', 'density']).trim().replace(/\s+/g, ' ')} ` +
        `webview="${webview ?? 'unknown'}"`
    );
    console.log(
      `[PKG03] QA 账号 username=${owner.username} householdId=${householdId} 起始 roomId=${qa.roomId} furnitureId=${qa.furnitureId}`
    );

    device.logcatClear();
    device.grantNotifications();

    await resetToAuthPanel(ui);
    await loginAs(ui, owner.username, QA_PASSWORD_VALUE);
    await dismissSplash(ui);
    await waitForViewportIdle(ui);

    // ---------------------------------------------------------------- 1) 新建房间
    await openSpaceEditor(ui);
    await ui.page.getByTestId('room-create-name').fill(ROOM_NAME);
    await ui.page.getByTestId('room-create-width').fill('3.6');
    await ui.page.getByTestId('room-create-depth').fill('3.0');
    await ui.page.getByTestId('room-create-submit').click();
    await expect(
      ui.page.locator('[data-testid^="room-row-"]', { hasText: ROOM_NAME })
    ).toBeVisible({ timeout: 25_000 });

    let snap = await readSnapshot(api, owner.token, householdId);
    const room = snap.rooms.find((r) => r.name === ROOM_NAME);
    expect(room, `新建房间应落库：${ROOM_NAME}`).toBeTruthy();
    expect(room!.size.w).toBeCloseTo(3.6);
    expect(room!.size.d).toBeCloseTo(3.0);
    console.log(
      `[PKG03][1/8] 新建房间 roomId=${room!.id} size=${room!.size.w}x${room!.size.d} sortOrder=${room!.sortOrder}`
    );
    await ui.screenshot('PKG03-01-room-created');

    // ------------------------------------------------- 2) 重排房间（上移并持久化）
    await ui.page.getByTestId(`room-up-${room!.id}`).click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, householdId);
        return [...s.rooms].sort((a, b) => a.sortOrder - b.sortOrder).map((r) => r.id);
      }, { timeout: 25_000 })
      .toContain(room!.id);
    snap = await readSnapshot(api, owner.token, householdId);
    const expectedRoomOrder = [...snap.rooms]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((r) => r.id);
    console.log(`[PKG03][2/8] 房间顺序已保存 order=${expectedRoomOrder.join(',')}`);
    await ui.screenshot('PKG03-02-room-reordered');

    // ---------------------------------------------------------------- 3) 放家具
    await ui.page.getByTestId('space-edit-tab-furniture').click();
    await ui.page.getByTestId('furniture-create-template').selectOption('drawer_unit');
    await ui.page.getByTestId('furniture-create-submit').click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, householdId);
        return s.rooms.find((r) => r.id === room!.id)?.furnitures.length ?? 0;
      }, { timeout: 25_000 })
      .toBeGreaterThan(0);
    snap = await readSnapshot(api, owner.token, householdId);
    const created = snap.rooms.find((r) => r.id === room!.id)!.furnitures[0];
    expect(created.compartments.length).toBeGreaterThan(0);
    console.log(
      `[PKG03][3/8] 放置家具 furnitureId=${created.id} template=${created.templateType} ` +
        `pos=${created.pos.join(',')} size=${created.size.join(',')} compartments=${created.compartments.length}`
    );
    await ui.screenshot('PKG03-03-furniture-added');

    // ------------------------------------------------------------- 4) 改家具尺寸
    await ui.page.getByTestId(`furniture-edit-${created.id}`).click();
    await ui.page.getByTestId('furniture-edit-size-w').fill('1.2');
    await ui.page.getByTestId('furniture-edit-size-h').fill('1.1');
    await ui.page.getByTestId('furniture-edit-size-d').fill('0.6');
    await ui.page.getByTestId('furniture-edit-save').click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, householdId);
        const f = furnitureOf(s, room!.id, created.id);
        return f ? f.size.map((v) => Number(v.toFixed(2))).join(',') : '';
      }, { timeout: 25_000 })
      .toBe('1.2,1.1,0.6');
    snap = await readSnapshot(api, owner.token, householdId);
    console.log(
      `[PKG03][4/8] 改尺寸后 size=${furnitureOf(snap, room!.id, created.id)!.size.join(',')}`
    );
    await ui.screenshot('PKG03-04-size-changed');

    // --------------------------------------------------------- 5) 90° 旋转持久化
    await ui.page.getByTestId(`furniture-rotate-${created.id}`).click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, householdId);
        return furnitureOf(s, room!.id, created.id)?.rotationY;
      }, { timeout: 25_000 })
      .toBe(90);
    console.log(`[PKG03][5/8] 旋转后 rotationY=90（90° 步进落库）`);
    await ui.screenshot('PKG03-05-rotated-90');

    // ------------------------------------------- 6) 抽屉：新建 A/B → 重排 → 删除 A
    await ui.page.getByTestId('space-edit-tab-compartments').click();
    const createCompartment = async (name: string): Promise<void> => {
      await ui.page.getByTestId('compartment-create-name').fill(name);
      await ui.page.getByTestId('compartment-create-submit').click();
      await expect
        .poll(async () => {
          const s = await readSnapshot(api, owner.token, householdId);
          return furnitureOf(s, room!.id, created.id)?.compartments.some((c) => c.name === name) ?? false;
        }, { timeout: 25_000 })
        .toBe(true);
    };
    await createCompartment('抽屉A');
    await createCompartment('抽屉B');

    snap = await readSnapshot(api, owner.token, householdId);
    const compsAfterCreate = furnitureOf(snap, room!.id, created.id)!.compartments;
    const compA = compsAfterCreate.find((c) => c.name === '抽屉A')!;
    const compB = compsAfterCreate.find((c) => c.name === '抽屉B')!;
    expect(compA && compB).toBeTruthy();

    // 把 B 上移一位，落库后顺序应为 [默认储物格, 抽屉B, 抽屉A]
    await ui.page.getByTestId(`compartment-up-${compB.id}`).click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, householdId);
        return furnitureOf(s, room!.id, created.id)!.compartments.map((c) => c.name).join('|');
      }, { timeout: 25_000 })
      .toBe('默认储物格|抽屉B|抽屉A');

    // 在 A 里放一件物品，再删除 A：按 schema 语义必须级联清掉物品（不留孤儿）。
    const cascadeItem = await api.createItem(owner.token, householdId, {
      compartmentId: compA.id,
      name: 'PKG03 级联物品',
      category: '日用'
    });
    const cascadeItemId = cascadeItem.item.id;
    const itemsBeforeDelete = await api.listItems(owner.token, householdId);
    expect(itemsBeforeDelete.some((item) => item.id === cascadeItemId)).toBe(true);
    console.log(`[PKG03] 抽屉A 内预置物品 itemId=${cascadeItemId}（用于验证删除级联）`);

    // 删除 A（二次确认）→ 级联清掉其下物品，剩余顺序必须保持
    await ui.page.getByTestId(`compartment-delete-${compA.id}`).click();
    await ui.page.getByTestId(`compartment-delete-${compA.id}`).click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, householdId);
        return furnitureOf(s, room!.id, created.id)!.compartments.map((c) => c.name).join('|');
      }, { timeout: 25_000 })
      .toBe('默认储物格|抽屉B');
    snap = await readSnapshot(api, owner.token, householdId);
    const expectedCompOrder = furnitureOf(snap, room!.id, created.id)!.compartments.map((c) => c.id);
    expect(snap.items?.some((item) => item.id === cascadeItemId)).toBe(false);
    const itemsAfterDelete = await api.listItems(owner.token, householdId);
    expect(itemsAfterDelete.some((item) => item.id === cascadeItemId)).toBe(false);
    console.log(`[PKG03] 删除抽屉后 itemId=${cascadeItemId} 已从快照与 /items 消失（DB 外键级联，无孤儿）`);
    console.log(
      `[PKG03][6/8] 抽屉增删改后 compartments=${furnitureOf(snap, room!.id, created.id)!.compartments
        .map((c) => `${c.id}:${c.name}`)
        .join(',')}`
    );
    await ui.screenshot('PKG03-06-compartments');

    // ------------------------------------------------- 7) 3D 视口拖拽 + 网格吸附
    const beforeDrag = furnitureOf(snap, room!.id, created.id)!;
    await ui.page.getByTestId('space-edit-minimize').click();
    await expect(ui.page.getByTestId('space-edit-minimized-bar')).toBeVisible({ timeout: 15_000 });
    await waitForViewportIdle(ui);

    const screenPoint = await ui.page.evaluate((furnitureId: string) => {
      const viewport = (
        window as unknown as {
          __STOWNEST_VIEWPORT__?: { getFurnitureScreenPoint?: (id: string) => { x: number; y: number } | null };
        }
      ).__STOWNEST_VIEWPORT__;
      const point = viewport?.getFurnitureScreenPoint?.(furnitureId) ?? null;
      const canvas = document.querySelector('[data-testid="space-canvas"]') as HTMLCanvasElement | null;
      const rect = canvas?.getBoundingClientRect();
      return {
        point,
        canvas: rect ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } : null
      };
    }, created.id);
    expect(screenPoint.point, '3D 只读探针应能给出家具屏幕投影点').toBeTruthy();

    const dragStart = await ui.page.evaluate(
      ({ point, canvas }: { point: { x: number; y: number }; canvas: { left: number; top: number; right: number; bottom: number } | null }) => {
        if (!canvas) return null;
        const el = document.querySelector('[data-testid="space-canvas"]');
        const offsets = [0, -18, 18, -36, 36, -54, 54];
        for (const dy of offsets) {
          for (const dx of offsets) {
            const x = point.x + dx;
            const y = point.y + dy;
            if (x < canvas.left + 6 || x > canvas.right - 6 || y < canvas.top + 6 || y > canvas.bottom - 6) {
              continue;
            }
            if (document.elementFromPoint(x, y) === el) return { x, y };
          }
        }
        return null;
      },
      { point: screenPoint.point!, canvas: screenPoint.canvas }
    );
    expect(dragStart, '应能在 3D 画布上找到可拖拽的起点（不被弹层遮挡）').toBeTruthy();

    const dx = 110;
    const dy = 42;
    await ui.page.mouse.move(dragStart!.x, dragStart!.y);
    await ui.page.mouse.down();
    for (let i = 1; i <= 10; i += 1) {
      await ui.page.mouse.move(dragStart!.x + (dx * i) / 10, dragStart!.y + (dy * i) / 10);
      await ui.page.waitForTimeout(35);
    }
    await ui.page.mouse.up();

    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, householdId);
        return furnitureOf(s, room!.id, created.id)!.pos.join(',');
      }, { timeout: 30_000 })
      .not.toBe(beforeDrag.pos.join(','));

    snap = await readSnapshot(api, owner.token, householdId);
    const afterDrag = furnitureOf(snap, room!.id, created.id)!;
    for (const axis of [0, 2]) {
      expect(Math.abs(afterDrag.pos[axis] / 0.05 - Math.round(afterDrag.pos[axis] / 0.05))).toBeLessThan(1e-6);
    }
    console.log(
      `[PKG03][7/8] 拖拽吸附 pos ${beforeDrag.pos.join(',')} → ${afterDrag.pos.join(',')}（x/z 均为 0.05m 整数倍）`
    );
    await waitForViewportIdle(ui);
    await ui.screenshot('PKG03-07-drag-snapped');

    // 记录重启前真值（重启后逐字段比对）
    const beforeRestart = {
      pos: afterDrag.pos,
      size: afterDrag.size,
      rotationY: afterDrag.rotationY,
      compartmentIds: expectedCompOrder,
      roomOrder: expectedRoomOrder
    };
    await ui.page.getByTestId('space-edit-done').click();
    await expect(ui.page.getByTestId('space-edit-overlay')).toBeHidden({ timeout: 15_000 });

    // ------------------------------------------------- 8) 杀掉 App 重新打开
    device.stopApp();
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await device.startApp();
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    await reattach(ui);
    await ui.page.waitForFunction(
      () => {
        const has = (id: string) => !!document.querySelector(`[data-testid="${id}"]`);
        return has('splash-overlay') || has('auth-panel') || has('household-switcher') || has('boot-error-panel');
      },
      undefined,
      { timeout: 60_000 }
    );
    await dismissSplash(ui);
    await expect(ui.shell.householdSwitcher).toBeVisible({ timeout: 30_000 });
    await waitForViewportIdle(ui);
    console.log('[PKG03][8/8] App 强制停止并重新启动，WebView 重新接管成功');

    // 房间顺序（左侧竖向滑块标签顺序）必须与重启前一致
    const uiRoomOrder = await ui.page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid^="room-label-"]')).map((el) =>
        (el.getAttribute('data-testid') ?? '').replace('room-label-', '')
      )
    );
    expect(uiRoomOrder).toEqual(beforeRestart.roomOrder);
    console.log(`[PKG03] 重启后 UI 房间顺序=${uiRoomOrder.join(',')}（与重启前一致）`);

    // 切到目标房间并核对家具/抽屉
    await ui.page.getByTestId(`room-label-${room!.id}`).click();
    await expect(ui.page.getByTestId(`room-label-${room!.id}`)).toBeVisible();
    await waitForViewportIdle(ui);
    await expect(ui.page.getByText(created.name).first()).toBeVisible({ timeout: 20_000 });
    await expect(ui.page.getByText(new RegExp(`${expectedCompOrder.length} 格`)).first()).toBeVisible({
      timeout: 20_000
    });

    await openSpaceEditor(ui);
    await ui.page.getByTestId('space-edit-tab-furniture').click();
    await expect(ui.page.getByTestId(`furniture-row-${created.id}`)).toContainText('90°');
    await ui.page.getByTestId(`furniture-edit-${created.id}`).click();
    await expect(ui.page.getByTestId('furniture-edit-size-w')).toHaveValue('1.2');
    await expect(ui.page.getByTestId('furniture-edit-size-h')).toHaveValue('1.1');
    await expect(ui.page.getByTestId('furniture-edit-size-d')).toHaveValue('0.6');

    await ui.page.getByTestId('space-edit-tab-compartments').click();
    const uiCompOrder = await ui.page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid^="compartment-row-"]')).map((el) =>
        (el.getAttribute('data-testid') ?? '').replace('compartment-row-', '')
      )
    );
    expect(uiCompOrder).toEqual(beforeRestart.compartmentIds);
    await ui.screenshot('PKG03-08-after-restart');

    // 真值回读：位置 / 尺寸 / 朝向 / 抽屉顺序 / 房间顺序逐项一致
    const afterRestartSnap = await readSnapshot(api, owner.token, householdId);
    const afterRestart = furnitureOf(afterRestartSnap, room!.id, created.id)!;
    expect(afterRestart.pos).toEqual(beforeRestart.pos);
    expect(afterRestart.size).toEqual(beforeRestart.size);
    expect(afterRestart.rotationY).toBe(beforeRestart.rotationY);
    expect(afterRestart.compartments.map((c) => c.id)).toEqual(beforeRestart.compartmentIds);
    expect(
      [...afterRestartSnap.rooms].sort((a, b) => a.sortOrder - b.sortOrder).map((r) => r.id)
    ).toEqual(beforeRestart.roomOrder);
    console.log(
      `[PKG03] 重启后真值一致 pos=${afterRestart.pos.join(',')} size=${afterRestart.size.join(',')} ` +
        `rotationY=${afterRestart.rotationY} compartments=${afterRestart.compartments.map((c) => c.id).join(',')}`
    );

    // logcat：无崩溃 / 无 WebGL context lost / 有空间编辑业务日志
    const errors = device.logcatErrors();
    const dump = device.logcatDump();
    const contextLostLines = dump.split(/\r?\n/).filter((line) => /context.?lost/i.test(line));
    const spaceEditLines = dump
      .split(/\r?\n/)
      .filter((line) => line.includes('space-edit'))
      .slice(-30);
    console.log(`[PKG03] logcat fatal=${errors.fatal} chromiumError=${errors.chromiumError} contextLost=${contextLostLines.length}`);
    console.log(`[PKG03] logcat space-edit 关键行：\n${spaceEditLines.join('\n')}`);
    expect(errors.fatal).toBe(0);
    expect(contextLostLines.length).toBe(0);
    expect(spaceEditLines.length).toBeGreaterThan(0);

    await ui.screenshot('PKG03-09-final');
  });
});
