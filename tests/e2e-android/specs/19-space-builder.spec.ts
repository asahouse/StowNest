/**
 * 搭空间（SpaceBuilder）Phase B-3 端侧验收（层 2：Android 模拟器 + debug APK + 真后端）。
 *
 * 覆盖 PRD §7 关键路径（真实后端，不 mock）：
 *  - ENT/RM/FR/CP：E0-B 空白家 → Step 1（4 角+4 边手柄 ≥44dp / 预设 / 标尺 / 下一步才落库）
 *    → Step 2（6 款托盘 / 放家具 / 尺寸微调）→ Step 3（增格 / 快捷命名 / 均分 / 完成引导）
 *  - E0-C：有房间无家具 → CTA 直达 Step 2（旧静态文案已移除）
 *  - 示例家：仅空白屋企可见；一键加载生成 1 房 + 2 家具 + 2 物品后入口消失
 *  - 权限：VIEWER 空态 CTA 原生 disabled + aria-disabled + 中文提示，顶栏无搭空间入口
 *  - ST-05：硬件返回键 dirty 弹 [data-unsaved-confirm]；取消保留草稿；放弃零写请求关闭
 *
 * 真值断言一律回读宿主机 `GET /snapshot`，不靠 UI 文案自证；证据落 `.qa-artifacts/layer2/SPACEBUILDER-*`。
 */
import { expect, test, type UiSession } from '../src/fixtures';
import { QA_PASSWORD_VALUE, uniqueUsername, type SnapshotDto } from '../src/api';
import { dismissSplash, loginAs, resetToAuthPanel, stabilizeForeground, waitForViewportIdle } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

interface BlankOwner {
  username: string;
  token: string;
  householdId: number;
}

async function registerBlankOwner(
  api: { register: (u: string, p?: string, n?: string) => Promise<{ token: string; username: string; defaultHouseholdId: number | null; households: Array<{ householdId: number }> }> },
  tag: string
): Promise<BlankOwner> {
  const username = uniqueUsername(`qa3${tag}`);
  const owner = await api.register(username, QA_PASSWORD_VALUE, `QA-${tag}`);
  const householdId = Number(owner.defaultHouseholdId ?? owner.households[0]?.householdId);
  expect(householdId, `账号 ${username} 注册后应有默认空白屋企`).toBeGreaterThan(0);
  return { username, token: owner.token, householdId };
}

async function loginOwner(ui: UiSession, username: string): Promise<void> {
  await resetToAuthPanel(ui);
  await loginAs(ui, username, QA_PASSWORD_VALUE);
  await dismissSplash(ui);
  await expect(ui.shell.canvas).toBeVisible({ timeout: 30_000 });
  await waitForViewportIdle(ui);
}

function furnitureOf(snap: SnapshotDto, roomId: string, furnitureId: string) {
  return snap.rooms.find((r) => r.id === roomId)?.furnitures.find((f) => f.id === furnitureId);
}

async function readSnapshot(
  api: { snapshotT: (t: string, h: number) => Promise<SnapshotDto> },
  token: string,
  householdId: number
): Promise<SnapshotDto> {
  return api.snapshotT(token, householdId);
}

async function assertMinTouch(ui: UiSession, selector: string, label: string): Promise<number> {
  const boxes = await ui.page.locator(selector).evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height };
    })
  );
  expect(boxes.length, `${label} 应至少命中 1 个元素`).toBeGreaterThan(0);
  for (const box of boxes) {
    expect(box.w, `${label} 命中盒 width=${box.w}`).toBeGreaterThanOrEqual(43.5);
    expect(box.h, `${label} 命中盒 height=${box.h}`).toBeGreaterThanOrEqual(43.5);
  }
  return boxes.length;
}

test.describe('搭空间 Phase B-3（端侧真后端）', () => {
  test('OWNER 空白家：E0-B → Step 1 手柄/预设/落库 → Step 2 托盘/改尺寸 → Step 3 增格/快命名/均分/完成', async ({
    device,
    api,
    ui
  }) => {
    test.setTimeout(480_000);
    const owner = await registerBlankOwner(api, 'main');
    console.log(
      `[SPACEBUILDER] owner username=${owner.username} householdId=${owner.householdId} deviceApiBase=${process.env.STOWNEST_DEVICE_API_BASE ?? '(default)'}`
    );
    device.logcatClear();
    device.grantNotifications();

    await loginOwner(ui, owner.username);
    stabilizeForeground(ui, device);

    // E0-B 空态卡 + 一次性 coach（不自动弹任务层）
    await expect(ui.page.getByTestId('empty-household-no-room')).toBeVisible({ timeout: 20_000 });
    await expect(ui.page.getByTestId('space-builder-start')).toBeVisible();
    await expect(ui.page.getByTestId('builder-load-demo')).toBeVisible();
    await expect(ui.page.locator('[data-overlay-task]')).toHaveCount(0);
    const coach = ui.page.getByTestId('space-builder-coach');
    if (await coach.isVisible().catch(() => false)) {
      await ui.screenshot('SPACEBUILDER-01-e0b-coach');
      await ui.page.getByTestId('space-builder-coach-dismiss').click();
      await expect(coach).toHaveCount(0);
    }
    await expect(ui.page.getByTestId('space-builder-start')).toBeVisible();
    expect((await readSnapshot(api, owner.token, owner.householdId)).rooms).toHaveLength(0);

    // 进入 Step 1
    await ui.page.getByTestId('space-builder-start').click();
    const overlay = ui.page.locator('[data-overlay-task="spaceEdit"]');
    await expect(overlay).toBeVisible({ timeout: 20_000 });
    await expect(overlay).toHaveAttribute('data-builder-step', '1');
    await expect(overlay).toHaveAttribute('data-builder-mode', 'wizard');
    await expect(ui.page.locator('[data-overlay-task="spaceEdit"]')).toHaveCount(1);

    // 4 角点 + 4 墙边手柄，命中盒 ≥44dp
    const corners = ui.page.locator('[data-room-handle="corner"]');
    const edges = ui.page.locator('[data-room-handle="edge"]');
    await expect(corners).toHaveCount(4);
    await expect(edges).toHaveCount(4);
    expect(await assertMinTouch(ui, '[data-room-handle="corner"]', '角点手柄')).toBe(4);
    expect(await assertMinTouch(ui, '[data-room-handle="edge"]', '墙边手柄')).toBe(4);

    // 房型预设：只改草稿（标尺同帧更新、名称=主卧），未点下一步不发写请求
    await ui.page.getByTestId('builder-preset-master').click();
    await expect(ui.page.getByTestId('room-ruler')).toHaveText('4.20 m × 3.60 m · 15.12 ㎡');
    await expect(ui.page.getByTestId('room-ruler-3d')).toHaveText('4.20 m × 3.60 m · 15.12 ㎡');
    await expect(ui.page.getByTestId('builder-room-name')).toHaveValue('主卧');
    expect((await readSnapshot(api, owner.token, owner.householdId)).rooms).toHaveLength(0);
    await ui.screenshot('SPACEBUILDER-02-step1');

    // 下一步才 POST 房间
    await ui.page.getByTestId('builder-step1-next').click();
    await expect(overlay).toHaveAttribute('data-builder-step', '2', { timeout: 25_000 });
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, owner.householdId);
        return s.rooms.length === 1 ? `${s.rooms[0].name}|${s.rooms[0].size.w}|${s.rooms[0].size.d}` : '';
      }, { timeout: 25_000 })
      .toBe('主卧|4.2|3.6');
    const snapAfterRoom = await readSnapshot(api, owner.token, owner.householdId);
    const room = snapAfterRoom.rooms[0];
    console.log(`[SPACEBUILDER] room created id=${room.id} size=${room.size.w}x${room.size.d}`);

    // Step 2：托盘恰 6 款现有模板（无 P1 三款），单行不换行
    await expect(ui.page.getByTestId('builder-furniture-tray')).toBeVisible();
    await expect(ui.page.locator('[data-testid^="builder-template-"]')).toHaveCount(6);
    const trayText = await ui.page.getByTestId('builder-furniture-tray').innerText();
    for (const label of ['高身立柜', '多层抽屉柜', '储物箱床', '原木书桌', '电视矮柜', '墙面吊柜']) {
      expect(trayText, `托盘应包含模板「${label}」`).toContain(label);
    }
    for (const banned of ['冰箱', '置物架', '叠放箱']) {
      expect(trayText, '本期不做 P1 三款模板').not.toContain(banned);
    }
    await assertMinTouch(ui, '[data-testid^="builder-template-"]', '家具托盘模板卡');

    // 点选放入家具（默认生成 1 个收纳格），等待真值落库
    await ui.page.getByTestId('builder-template-drawer_unit').click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, owner.householdId);
        return s.rooms[0].furnitures.length;
      }, { timeout: 25_000 })
      .toBe(1);
    let snap = await readSnapshot(api, owner.token, owner.householdId);
    const fur = snap.rooms[0].furnitures[0];
    expect(fur.rotationY).toBe(0);
    expect(fur.pos[1]).toBeCloseTo(fur.size[1] / 2, 2);
    expect(fur.compartments.length).toBeGreaterThanOrEqual(1);
    // 已知缺陷（B3-F3，PRD §4.1 新家具自动选中）：真机+真后端下 SSE refresh gate coalesce 会让
    // selectFurnitureForEdit 找不到新 id，操作条不自动出现。独立用例「新家具自动选中」保留真实红断言；
    // 本主链路用例在未自动选中时显式点行继续验证 Step 2/3 其余路径（不隐藏缺陷）。
    const row = ui.page.getByTestId(`builder-furniture-row-${fur.id}`);
    await expect(row).toBeVisible({ timeout: 20_000 });
    if ((await row.getAttribute('data-selected')) !== 'true') {
      console.log(`[SPACEBUILDER][KNOWN-DEFECT B3-F3] 新家具 ${fur.id} 未自动选中，显式点行继续`);
      await row.click();
    }
    await expect(row).toHaveAttribute('data-selected', 'true');
    await expect(ui.page.getByTestId('builder-furniture-actions')).toBeVisible({ timeout: 20_000 });
    await assertMinTouch(ui, '[data-testid="builder-furniture-actions"] button', '选中家具操作条按钮');
    console.log(
      `[SPACEBUILDER] furniture created id=${fur.id} template=${fur.templateType} pos=${fur.pos.join(',')} size=${fur.size.join(',')} compartments=${fur.compartments.length}`
    );

    // 尺寸微调 +0.05m（宽）→ 回读真值
    await ui.page.getByTestId('builder-size-w-plus').click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, owner.householdId);
        const f = furnitureOf(s, room.id, fur.id);
        return f ? Number(f.size[0]).toFixed(2) : '';
      }, { timeout: 25_000 })
      .toBe(Number(fur.size[0] + 0.05).toFixed(2));
    await ui.screenshot('SPACEBUILDER-03-step2');

    // 进入 Step 3：管理收纳格
    await ui.page.getByTestId('builder-manage-compartments').click();
    await expect(overlay).toHaveAttribute('data-builder-step', '3', { timeout: 20_000 });
    snap = await readSnapshot(api, owner.token, owner.householdId);
    const initialComps = furnitureOf(snap, room.id, fur.id)!.compartments;
    const firstCompId = String(initialComps[0].id);
    await expect(ui.page.getByTestId(`builder-compartment-row-${firstCompId}`)).toBeVisible();
    await expect(ui.page.locator('[data-highlighted-compartment]')).toHaveCount(1);

    // 增加一格 + 快捷命名
    await ui.page.getByTestId('builder-add-compartment').click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, owner.householdId);
        return furnitureOf(s, room.id, fur.id)!.compartments.length;
      }, { timeout: 25_000 })
      .toBe(initialComps.length + 1);
    snap = await readSnapshot(api, owner.token, owner.householdId);
    const compsAfterAdd = furnitureOf(snap, room.id, fur.id)!.compartments;
    const added = compsAfterAdd.find((c) => !initialComps.some((x) => x.id === c.id)) ?? compsAfterAdd[compsAfterAdd.length - 1];
    await ui.page.getByTestId(`builder-compartment-select-${added.id}`).click();
    await expect(ui.page.getByTestId('builder-name-pill-常备药')).toBeVisible();
    await ui.page.getByTestId('builder-name-pill-常备药').click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, owner.householdId);
        return furnitureOf(s, room.id, fur.id)!.compartments.find((c) => String(c.id) === String(added.id))?.name;
      }, { timeout: 25_000 })
      .toBe('常备药');

    // 一键均分（几何不变式：N 格高度差 ≤0.01m）
    await ui.page.getByTestId('builder-equalize-compartments').click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, owner.householdId);
        const comps = furnitureOf(s, room.id, fur.id)!.compartments;
        const heights = comps.map((c) => Number((c as unknown as { size?: number[] }).size?.[1] ?? 0));
        if (heights.some((h) => h <= 0)) return '';
        const spread = Math.max(...heights) - Math.min(...heights);
        return spread <= 0.011 ? 'ok' : '';
      }, { timeout: 25_000 })
      .toBe('ok');
    await ui.screenshot('SPACEBUILDER-04-step3');

    // 完成引导卡 + 双 CTA ≥44dp；「先看看我的空间」关闭任务层
    await ui.page.getByTestId('builder-complete').click();
    await expect(ui.page.getByTestId('builder-complete-card')).toBeVisible({ timeout: 20_000 });
    expect(await assertMinTouch(ui, '[data-testid="builder-put-first-item"]', '完成卡主 CTA')).toBe(1);
    expect(await assertMinTouch(ui, '[data-testid="builder-photo-ingest"]', '完成卡次 CTA')).toBe(1);
    await ui.screenshot('SPACEBUILDER-05-complete');
    await ui.page.getByTestId('builder-look-around').click();
    await expect(ui.page.locator('[data-overlay-task="spaceEdit"]')).toHaveCount(0, { timeout: 20_000 });

    // 最终真值核对
    snap = await readSnapshot(api, owner.token, owner.householdId);
    expect(snap.rooms).toHaveLength(1);
    expect(snap.rooms[0].name).toBe('主卧');
    const finalFur = furnitureOf(snap, room.id, fur.id)!;
    expect(finalFur.compartments.length).toBe(initialComps.length + 1);
    expect(finalFur.compartments.some((c) => c.name === '常备药')).toBe(true);
    console.log(
      `[SPACEBUILDER] final room=${snap.rooms[0].name}(${room.id}) furniture=${finalFur.id} compartments=${finalFur.compartments.map((c) => `${c.id}:${c.name}`).join(',')}`
    );

    const errors = device.logcatErrors();
    console.log(`[SPACEBUILDER] logcat fatal=${errors.fatal} chromiumError=${errors.chromiumError} androidRuntime=${errors.androidRuntime}`);
    expect(errors.fatal).toBe(0);
  });

  test('CP-02/03 收纳格删除：含物品确认层展示件数、取消零删除、确认级联清物品；最后一格阻止删除', async ({
    api,
    ui,
    device
  }) => {
    test.setTimeout(300_000);
    const qa = await createOwnerHousehold(api, 'cp03');
    const { owner, householdId } = qa;
    const second = await api.createCompartment(owner.token, householdId, qa.furnitureId, {
      name: '含物品格',
      kind: 'drawer'
    });
    const createdItem = await api.createItem(owner.token, householdId, {
      compartmentId: String(second.id),
      name: 'CP03 待级联物品'
    });

    await loginOwner(ui, owner.username);
    stabilizeForeground(ui, device);
    await waitForViewportIdle(ui);
    await ui.page.getByTestId('alert-toggle-btn').click();
    await ui.page.getByTestId('space-edit-entry').click();
    const overlay = ui.page.locator('[data-overlay-task="spaceEdit"]');
    await expect(overlay).toHaveAttribute('data-builder-step', '2');
    await ui.page.getByTestId('builder-step-3').click();
    await expect(overlay).toHaveAttribute('data-builder-step', '3');
    await expect(ui.page.getByTestId(`builder-compartment-row-${qa.compartmentId}`)).toBeVisible();
    await expect(ui.page.getByTestId(`builder-compartment-row-${second.id}`)).toBeVisible();

    // 删除含物品格：确认层展示准确件数（=1）
    await ui.page.getByTestId(`builder-compartment-delete-${second.id}`).click();
    const confirm = ui.page.getByTestId('compartment-delete-confirm');
    await expect(confirm).toBeVisible({ timeout: 10_000 });
    await expect(confirm).toContainText('1 件物品');
    expect(await assertMinTouch(ui, '[data-testid="compartment-delete-cancel-btn"]', '取消按钮')).toBe(1);
    expect(await assertMinTouch(ui, '[data-testid="compartment-delete-confirm-btn"]', '确认删除按钮')).toBe(1);
    await ui.screenshot('SPACEBUILDER-10-compartment-delete-confirm');

    // 取消：零删除
    await ui.page.getByTestId('compartment-delete-cancel-btn').click();
    await expect(confirm).toHaveCount(0);
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, householdId);
        return furnitureOf(s, qa.roomId, qa.furnitureId)!.compartments.length;
      })
      .toBe(2);

    // 再删并确认：格与物品一并移除（无孤儿）
    await ui.page.getByTestId(`builder-compartment-delete-${second.id}`).click();
    await expect(confirm).toBeVisible();
    await ui.page.getByTestId('compartment-delete-confirm-btn').click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, householdId);
        return furnitureOf(s, qa.roomId, qa.furnitureId)!.compartments.map((c) => c.id).join(',');
      }, { timeout: 25_000 })
      .toBe(String(qa.compartmentId));
    const itemsAfter = await api.listItems(owner.token, householdId);
    expect(itemsAfter.some((item) => item.id === createdItem.item.id)).toBe(false);

    // 删除最后一格：被阻止（提示 + 快照格数仍为 1）
    await ui.page.getByTestId(`builder-compartment-delete-${qa.compartmentId}`).click();
    await expect(ui.page.getByTestId('toast')).toContainText('至少保留一格收纳空间', { timeout: 10_000 });
    const finalSnap = await readSnapshot(api, owner.token, householdId);
    expect(furnitureOf(finalSnap, qa.roomId, qa.furnitureId)!.compartments).toHaveLength(1);
    await expect(confirm).toHaveCount(0);
  });

  test('PRD §4.1 新家具自动选中：点模板后 data-selected=true 且操作条自动出现', async ({ api, ui, device }) => {
    test.setTimeout(300_000);
    const owner = await registerBlankOwner(api, 'autosel');
    await api.createRoom(owner.token, owner.householdId, { name: '自动选中房', widthM: 5.0, depthM: 4.5 });
    await loginOwner(ui, owner.username);
    stabilizeForeground(ui, device);

    await expect(ui.page.getByTestId('empty-room-no-furniture')).toBeVisible({ timeout: 20_000 });
    await ui.page.getByTestId('space-builder-start').click();
    const overlay = ui.page.locator('[data-overlay-task="spaceEdit"]');
    await expect(overlay).toHaveAttribute('data-builder-step', '2');
    await ui.page.getByTestId('builder-template-drawer_unit').click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, owner.householdId);
        return s.rooms[0].furnitures.length;
      }, { timeout: 25_000 })
      .toBe(1);
    const snap = await readSnapshot(api, owner.token, owner.householdId);
    const fur = snap.rooms[0].furnitures[0];
    const row = ui.page.getByTestId(`builder-furniture-row-${fur.id}`);
    await expect(row, '新家具行应出现').toBeVisible({ timeout: 15_000 });
    await expect(row, '新家具必须自动选中（PRD §4.1）').toHaveAttribute('data-selected', 'true');
    await expect(
      ui.page.getByTestId('builder-furniture-actions'),
      '新家具自动选中后应进入选中家具操作条模式'
    ).toBeVisible();
  });

  test('E0-C 有房间无家具：旧静态文案消失，CTA 直达 Step 2 且托盘 6 款', async ({ api, ui, device }) => {
    test.setTimeout(300_000);
    const owner = await registerBlankOwner(api, 'e0c');
    const room = await api.createRoom(owner.token, owner.householdId, { name: '空房间', widthM: 5.0, depthM: 4.5 });
    expect(String(room.id).length).toBeGreaterThan(0);

    await loginOwner(ui, owner.username);
    stabilizeForeground(ui, device);
    await expect(ui.page.getByTestId('empty-room-no-furniture')).toBeVisible({ timeout: 20_000 });
    await expect(ui.page.getByText('这间屋企还空着')).toHaveCount(0);
    const cta = ui.page.getByTestId('space-builder-start');
    await expect(cta).toBeVisible();
    await expect(cta).toBeEnabled();
    expect(await assertMinTouch(ui, '[data-testid="space-builder-start"]', 'E0-C 主 CTA')).toBe(1);
    await ui.screenshot('SPACEBUILDER-06-e0c');

    await cta.click();
    const overlay = ui.page.locator('[data-overlay-task="spaceEdit"]');
    await expect(overlay).toBeVisible({ timeout: 20_000 });
    await expect(overlay).toHaveAttribute('data-builder-step', '2');
    await expect(ui.page.locator('[data-testid^="builder-template-"]')).toHaveCount(6);
    await expect(ui.page.getByTestId('builder-step2-size-summary')).toContainText('5.00 m × 4.50 m');
  });

  test('一键加载示例家：仅空白屋企可见可用，加载后 1 房 + 2 家具 + 2 物品，入口消失', async ({
    api,
    ui,
    device
  }) => {
    test.setTimeout(360_000);
    const owner = await registerBlankOwner(api, 'demo');
    await loginOwner(ui, owner.username);
    stabilizeForeground(ui, device);

    await expect(ui.page.getByTestId('empty-household-no-room')).toBeVisible({ timeout: 20_000 });
    const loadDemo = ui.page.getByTestId('builder-load-demo');
    await expect(loadDemo).toBeVisible();
    await expect(loadDemo).toBeEnabled();
    expect(await assertMinTouch(ui, '[data-testid="builder-load-demo"]', '示例家按钮')).toBe(1);

    await loadDemo.click();
    await expect
      .poll(async () => {
        const s = await readSnapshot(api, owner.token, owner.householdId);
        return `${s.rooms.length}|${s.rooms[0]?.furnitures.length ?? 0}|${s.items?.length ?? 0}`;
      }, { timeout: 60_000 })
      .toBe('1|2|2');
    const snap = await readSnapshot(api, owner.token, owner.householdId);
    const demoRoom = snap.rooms[0];
    expect(demoRoom.name).toBe('示例客厅');
    expect(demoRoom.size.w).toBeCloseTo(5.0, 2);
    expect(demoRoom.size.d).toBeCloseTo(4.5, 2);
    const templates = demoRoom.furnitures.map((f) => f.templateType).sort();
    expect(templates).toEqual(['drawer_unit', 'wardrobe_tall']);
    for (const f of demoRoom.furnitures) {
      expect(f.compartments.length, `示例家具 ${f.id} 应有收纳格`).toBeGreaterThanOrEqual(1);
    }
    const itemNames = (snap.items ?? []).map((i) => i.name).sort();
    expect(itemNames).toEqual(['常备药盒', '备用充电线'].sort());

    // 已有房间后空态卡与示例家入口不再出现（幂等 / 仅空白屋企可用）
    await expect(ui.page.getByTestId('builder-load-demo')).toHaveCount(0, { timeout: 20_000 });
    await expect(ui.page.getByTestId('empty-household-no-room')).toHaveCount(0);
    await ui.screenshot('SPACEBUILDER-07-sample-home');
    console.log(
      `[SPACEBUILDER] sample home loaded room=${demoRoom.id}(${demoRoom.name}) furnitures=${demoRoom.furnitures.map((f) => f.id).join(',')} items=${(snap.items ?? []).map((i) => i.id).join(',')}`
    );
  });

  test('VIEWER 只读：空态 CTA 原生 disabled + aria-disabled + 中文提示，顶栏无搭空间入口', async ({
    api,
    ui,
    device
  }) => {
    test.setTimeout(300_000);
    const owner = await registerBlankOwner(api, 'view');
    await api.createRoom(owner.token, owner.householdId, { name: '只读测试房', widthM: 4.0, depthM: 3.5 });
    const invite = await api.createInvite(owner.token, owner.householdId, 'VIEWER');
    const viewerName = uniqueUsername('qa3v');
    const viewer = await api.register(viewerName, QA_PASSWORD_VALUE, 'QA-VIEWER');
    await api.joinByInvite(viewer.token, invite.inviteCode);

    await loginOwner(ui, viewerName);
    stabilizeForeground(ui, device);
    // 切到 OWNER 的屋企（只读身份）
    await ui.shell.householdSwitcher.click();
    await expect(ui.page.getByTestId(`household-option-${owner.householdId}`)).toBeVisible({ timeout: 20_000 });
    await ui.page.getByTestId(`household-option-${owner.householdId}`).click();
    await expect(ui.page.getByTestId('empty-room-no-furniture')).toBeVisible({ timeout: 20_000 });

    const cta = ui.page.getByTestId('space-builder-start');
    await expect(cta).toBeVisible();
    await expect(cta).toBeDisabled();
    await expect(cta).toHaveAttribute('aria-disabled', 'true');
    await expect(ui.page.getByText('请联系主理人或管理员搭建空间').first()).toBeVisible();

    await ui.page.getByTestId('alert-toggle-btn').click();
    await expect(ui.page.getByTestId('space-edit-entry')).toHaveCount(0);
    await expect(ui.page.locator('[data-overlay-task="spaceEdit"]')).toHaveCount(0);
    await ui.screenshot('SPACEBUILDER-08-viewer-readonly');
  });

  test('ST-05 硬件返回键 + 未保存确认：dirty 弹 [data-unsaved-confirm]，取消保留、放弃零写请求', async ({
    api,
    ui,
    device
  }) => {
    test.setTimeout(300_000);
    const owner = await registerBlankOwner(api, 'dirty');
    await loginOwner(ui, owner.username);
    stabilizeForeground(ui, device);

    await ui.page.getByTestId('space-builder-start').click();
    const overlay = ui.page.locator('[data-overlay-task="spaceEdit"]');
    await expect(overlay).toBeVisible({ timeout: 20_000 });
    await expect(overlay).toHaveAttribute('data-builder-step', '1');

    // 改房间名（未提交草稿）→ 先收起 IME 再按真实硬件返回键
    const nameInput = ui.page.getByTestId('builder-room-name');
    await nameInput.fill('只改草稿的房间');
    await ui.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(ui.page.locator('html[data-kb="open"]')).toHaveCount(0);
    await expect(ui.page.locator('[data-unsaved-confirm]')).toHaveCount(0);

    device.inputKeyevent(4);
    await expect(ui.page.locator('[data-unsaved-confirm]')).toBeVisible({ timeout: 15_000 });
    await expect(ui.page.getByTestId('builder-unsaved-cancel')).toBeVisible();
    await expect(ui.page.getByTestId('builder-unsaved-discard')).toBeVisible();
    expect(await assertMinTouch(ui, '[data-unsaved-confirm] button', '未保存确认按钮')).toBe(2);
    await ui.screenshot('SPACEBUILDER-09-unsaved-confirm');

    // 取消：留在当前步，草稿仍在
    await ui.page.getByTestId('builder-unsaved-cancel').click();
    await expect(ui.page.locator('[data-unsaved-confirm]')).toHaveCount(0);
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('data-builder-step', '1');
    await expect(nameInput).toHaveValue('只改草稿的房间');

    // 再按返回 → 放弃：关闭任务层，不发任何写请求（快照仍 0 房间）
    device.inputKeyevent(4);
    await expect(ui.page.locator('[data-unsaved-confirm]')).toBeVisible({ timeout: 15_000 });
    await ui.page.getByTestId('builder-unsaved-discard').click();
    await expect(overlay).toHaveCount(0, { timeout: 15_000 });
    expect(await ui.page.evaluate(() => document.visibilityState)).toBe('visible');
    const snap = await readSnapshot(api, owner.token, owner.householdId);
    expect(snap.rooms).toHaveLength(0);
  });
});
