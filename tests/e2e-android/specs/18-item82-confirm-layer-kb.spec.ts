/**
 * item 82 端侧回归（层 2：Android 模拟器 + debug APK）——
 * **确认层出现后 200ms 内，两个按钮必须可点且不被键盘覆盖**（终态 + 时限，不断言瞬间值）。
 *
 * ## 口径（PO 裁定 2026-12-11，取代早前的「插入瞬间 --kb-h 必须为 0」）
 *
 * IME 收起有动画：确认层插入那一刻读到 `--kb-h=336px` 是**正常过程**，不是缺陷。
 * 断言瞬间值会逼实现去做「等 IME 完全收起再弹层」这种拖慢交互的改法，所以：
 *
 *  - **主断言**：确认层出现后 `SETTLE_DEADLINE_MS = 200` 内，两个按钮同时满足
 *    ① `document.elementsFromPoint(几何中心)` 命中队列包含按钮自身（或其后代），
 *       且排在它之前的元素只允许属于确认层自己（不被别的 DOM 元素盖住）；
 *    ② 按钮矩形与**该时刻**的键盘矩形不相交（`top = innerHeight - --kb-h`）；
 *    并要求窗口结束后（终态）依然满足。
 *  - **诊断（不作为失败条件）**：挂载起每 ~10ms 采一条 `--kb-h` / `data-kb` 时间序列，
 *    证明「键盘在收、按钮没有被盖住」，并量出 `settledMs`。
 *
 * ## 为什么是断言，而不是「给确认层加 `bottom: var(--kb-h)`」
 *
 * PO 已否决防御样式。技术上 `--kb-h` 的唯一写入点是
 * `apps/mobile/src/services/keyboardInset.ts` 的 `commitKeyboardInset()`，只由
 * `@capacitor/keyboard` 的四个原生事件 + `visualViewport` 驱动，输入源完全可控；
 * 现有代码里「弹确认层前先收键盘」成立，**没有靶子就不动产品代码**，
 * 改由本条断言把这个行为钉住：将来真出现「键盘不收」的路径，这里立刻红。
 *
 * ## 两个真实入口都测（不许只测一个就报通过）
 *
 *  1. **硬件返回键**：IME 开着 → 第 1 次 BACK 只收 IME（守卫不被调用）→ 第 2 次 BACK 才
 *     由 `OnBackPressedCallback` → `window.__stownestRequestClose()` →
 *     `requestCloseActiveEditSession()` → 弹确认层。**mount 瞬间 `--kb-h = 0`**。
 *  2. **键盘上方保存条「取消」**：`[data-kb-cancel]` → `session.requestClose()` 同步置
 *     `showUnsavedConfirm = true`，而 IME 收起是异步的。**mount 瞬间 `--kb-h = 336px`**，
 *     50–190ms 内归零 —— 这正是「终态 + 时限」口径存在的理由。
 */
import { expect, test, type UiSession } from '../src/fixtures';
import {
  assertSettledWithin,
  CONFIRM_SELECTOR,
  firstSettledSample,
  formatSeries,
  formatSnapshot,
  hitTestButtons,
  installConfirmKbProbe,
  KB_NOTE_EPSILON_PX,
  mountSnapshots,
  readConfirmKbSnapshots,
  readKeyboardState,
  resetConfirmKbProbe,
  SETTLE_DEADLINE_MS,
  settleProbeSeries,
  snapshotNow
} from '../src/confirm-kb-probe';
import { stabilizeForeground } from '../src/flows';

const EVIDENCE = 'item82';

/**
 * 清掉上一条用例留下的浮层 / 确认层（层 2 是 workers=1 串行、同一个 WebView，没有 per-test 重启）。
 *
 * 17 号 spec 最后一条会故意把「物品编辑卡 + 放弃修改？」留在屏幕上；确认层是全屏遮罩，
 * 会拦住下一条用例的 `tab-inventory` 点击（Playwright 默认没有 action timeout，表现为整条用例超时）。
 * 这里只用产品自带入口收拾：确认层 → 点「放弃修改」（不写回）；还有任务层 → 发真实 BACK。
 */
async function dismissLeftoverOverlays(
  ui: UiSession,
  device: Parameters<typeof stabilizeForeground>[1]
): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    const state = await ui.page.evaluate(() => ({
      confirm: Boolean(document.querySelector('[data-unsaved-confirm]')),
      overlay: Boolean(document.querySelector('[data-overlay-task]'))
    }));
    if (!state.confirm && !state.overlay) return;
    if (state.confirm) {
      await ui.page.evaluate(() => {
        (document.querySelector('[data-unsaved-discard]') as HTMLElement | null)?.click();
      });
      await ui.page.waitForTimeout(300);
      continue;
    }
    // 只有确实还有任务层时才按 BACK（无浮层时 BACK 会把 Activity 退出）
    device?.inputKeyevent(4);
    await ui.page.waitForTimeout(800);
  }
}

/**
 * 真实触摸点按（`Input.dispatchTouchEvent`，与真机手指同一输入源）。
 *
 * 为什么不用 `locator.click()`：Android WebView 上鼠标输入源会被 IME 当成「鼠标 / 触控笔」，
 * Gboard 一旦切到手写浮条模式，`mInputShown=true` 但 ime inset 恒 0，`--kb-h` 永远起不来
 * （排障实录见 `docs/qa/20-item82-confirm-layer-no-keyboard-invariant.md` §6）。
 */
async function tapWithTouch(ui: UiSession, selector: string): Promise<{ x: number; y: number }> {
  const point = await ui.page.evaluate((sel) => {
    const el = document.querySelector(sel as string);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, selector);
  if (!point) throw new Error(`找不到要点的元素：${selector}`);
  await ui.cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: point.x, y: point.y, radiusX: 8, radiusY: 8, force: 1, id: 1 }]
  });
  await ui.page.waitForTimeout(60);
  await ui.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  return point;
}

/** 真实入口：清单页行内「编辑」→ 打开物品编辑卡片（与 16 / 17 号 spec 同一条入口）。 */
async function openItemEditSheet(ui: UiSession): Promise<void> {
  await ui.page.getByTestId('tab-inventory').click();
  await ui.page.locator('[data-testid^="item-edit-btn-"]').first().click();
  await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toBeVisible({ timeout: 15_000 });
}

/** 让 IME 真的弹起来（真实触摸点输入框），并把「键盘真的开着」这条前置条件写全。 */
async function focusNameFieldAndWaitIme(ui: UiSession): Promise<number> {
  await tapWithTouch(ui, '[data-testid="item-edit-name"]');
  await expect
    .poll(async () => (await readKeyboardState(ui.page)).kbPx, {
      timeout: 20_000,
      message:
        '键盘没弹起来：--kb-h 一直是 0。设备侧先查：①`adb shell settings put secure show_ime_with_hard_keyboard 1`；' +
        '②Gboard 若停在手写/浮动模式（只剩一条竖浮动工具条），ime inset 恒 0，`adb reboot` 可复原；见 docs/qa/20 §6'
    })
    .toBeGreaterThan(KB_NOTE_EPSILON_PX);
  const state = await readKeyboardState(ui.page);
  expect(state.kbAttr, `IME 弹起后 data-kb 应为 open，实际 ${state.kbAttr}`).toBe('open');
  expect(state.kbBarCount, 'IME 弹起后键盘上方保存条应渲染').toBe(1);
  return state.kbPx;
}

/** 打开卡片 + 让键盘弹起 + 制造脏位（两个入口共用的前置）。 */
async function prepareDirtySheetWithKeyboard(ui: UiSession, device: Parameters<typeof stabilizeForeground>[1]): Promise<string> {
  stabilizeForeground(ui, device);
  await dismissLeftoverOverlays(ui, device);
  await openItemEditSheet(ui);

  // 取证钩子必须在触发前装好（装晚了就漏掉 mount 瞬间）
  const installed = await installConfirmKbProbe(ui.page);
  expect(
    ['installed', 'already-installed'],
    `取证钩子没装上（返回 ${installed}）：页面里还挂着旧版本，先重启 App 再跑：` +
      '`adb shell am force-stop com.stownest.app && adb shell am start -n com.stownest.app/.MainActivity`'
  ).toContain(installed);

  const originalName = await ui.page.getByTestId('item-edit-name').inputValue();
  const kbUpPx = await focusNameFieldAndWaitIme(ui);
  await ui.page.getByTestId('item-edit-name').fill(`${originalName}-82`);
  await expect(ui.page.locator('[data-kb-bar]')).toBeVisible({ timeout: 10_000 });
  console.log(`[item82] 键盘弹起高度 ${kbUpPx}px（--kb-h），data-kb=open，保存条已渲染`);
  return originalName;
}

/** 打印一条挂载记录的 mount 态 + 时间序列（诊断用，报告直接引用）。 */
function logRecord(label: string, record: Parameters<typeof formatSnapshot>[0]): void {
  const settled = firstSettledSample(record);
  console.log(`[item82][${label}] mount 瞬间：--kb-h=${record.kbH} data-kb=${record.kbAttr ?? 'null'} kbBar=${record.kbBarCount}`);
  console.log(`[item82][${label}] ${formatSeries(record)}`);
  console.log(`[item82][${label}] settledMs=${settled ? settled.ms : 'never'}（时限 ${SETTLE_DEADLINE_MS}ms）`);
  console.log(`[item82][${label}] 明细：${formatSnapshot(record)}`);
}

/** 稳定后再量一次几何（此刻若还有按钮点不到，说明不是时序问题而是布局问题）。 */
async function assertStillClickable(ui: UiSession, label: string): Promise<void> {
  const liveHits = await hitTestButtons(ui.page);
  for (const hit of liveHits) {
    expect(hit.hitIndex, `${label}：稳定后按钮 ${hit.selector} 中心仍未命中自身：${JSON.stringify(hit)}`).toBeGreaterThanOrEqual(0);
    expect(hit.coverers, `${label}：稳定后按钮 ${hit.selector} 被确认层以外的东西盖住：${JSON.stringify(hit)}`).toEqual([]);
    expect(hit.intersectsKeyboard, `${label}：稳定后按钮 ${hit.selector} 仍与键盘矩形相交：${JSON.stringify(hit)}`).toBe(false);
  }
}

test.describe('item 82 确认层 × 键盘态（终态 + 200ms 时限）', () => {
  test('入口一·硬件返回键：mount 瞬间 --kb-h=0，主断言 ≤200ms（实测 0ms）', async ({ ui, device }) => {
    const originalName = await prepareDirtySheetWithKeyboard(ui, device);

    await resetConfirmKbProbe(ui.page);

    // 第 1 次 BACK：IME 还在，返回键被 IME 吃掉 → 确认层不许出现
    device.inputKeyevent(4);
    await expect
      .poll(async () => (await readKeyboardState(ui.page)).kbPx, { timeout: 15_000 })
      .toBeLessThan(KB_NOTE_EPSILON_PX);
    expect(
      (await readKeyboardState(ui.page)).confirmCount,
      '第 1 次 BACK 只应收 IME，不该直接弹确认层'
    ).toBe(0);

    // 第 2 次 BACK：真正走守卫 → 弹确认层；挂载起自动开始 10ms 采样
    device.inputKeyevent(4);
    await expect(ui.page.locator(CONFIRM_SELECTOR)).toBeVisible({ timeout: 15_000 });
    await settleProbeSeries(ui.page);
    await ui.screenshot(`${EVIDENCE}-back-confirm-settled`);

    const records = mountSnapshots(await readConfirmKbSnapshots(ui.page));
    for (const record of records) logRecord('BACK', record);
    // 诊断：晚读对照（这一入口 mount 瞬间本来就是 0，晚读只是复核）
    const late = await snapshotNow(ui.page);
    if (late) console.log(`[item82][BACK] 晚读对照：${formatSnapshot(late)}`);

    // 主断言：200ms 内可点 + 不被键盘覆盖，且终态保持
    assertSettledWithin(records, 'BACK 入口');
    await assertStillClickable(ui, 'BACK 入口');

    // 收尾：继续编辑 → 内容仍在 → 放弃修改 → 卡片关闭
    await ui.page.locator('[data-unsaved-keep]').click();
    await expect(ui.page.locator(CONFIRM_SELECTOR)).toHaveCount(0);
    await expect(ui.page.getByTestId('item-edit-name')).toHaveValue(`${originalName}-82`);
    await ui.page.locator('[data-close-task]').first().click();
    await expect(ui.page.locator(CONFIRM_SELECTOR)).toBeVisible({ timeout: 10_000 });
    await ui.page.locator('[data-unsaved-discard]').click();
    await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toHaveCount(0);
  });

  test('入口二·保存条「取消」：mount 瞬间 --kb-h=336，主断言 ≤200ms（实测 50–190ms）', async ({ ui, device }) => {
    const originalName = await prepareDirtySheetWithKeyboard(ui, device);

    await resetConfirmKbProbe(ui.page);

    // 真实触摸点「取消」：requestClose() 同步置 showUnsavedConfirm，IME 收起是异步的
    await tapWithTouch(ui, '[data-kb-cancel]');
    await expect(ui.page.locator(CONFIRM_SELECTOR)).toBeVisible({ timeout: 10_000 });
    await settleProbeSeries(ui.page);
    await ui.screenshot(`${EVIDENCE}-cancel-confirm-settled`);

    const records = mountSnapshots(await readConfirmKbSnapshots(ui.page));
    for (const record of records) logRecord('CANCEL', record);

    // 这一入口的意义：mount 瞬间键盘还开着（336px），靠「终态 + 200ms 时限」判定合格
    expect(records.length, '取消入口：没捕到确认层挂载').toBeGreaterThan(0);
    expect(records[0].kbPx, '取消入口：mount 瞬间键盘还开着（这一入口本来就是 336px 起跳）').toBeGreaterThan(KB_NOTE_EPSILON_PX);

    assertSettledWithin(records, '保存条取消入口');
    await assertStillClickable(ui, '保存条取消入口');

    // 收尾：继续编辑 → 内容仍在 → 放弃修改 → 卡片关闭
    await ui.page.locator('[data-unsaved-keep]').click();
    await expect(ui.page.locator(CONFIRM_SELECTOR)).toHaveCount(0);
    await expect(ui.page.getByTestId('item-edit-name')).toHaveValue(`${originalName}-82`);
    await ui.page.locator('[data-close-task]').first().click();
    await expect(ui.page.locator(CONFIRM_SELECTOR)).toBeVisible({ timeout: 10_000 });
    await ui.page.locator('[data-unsaved-discard]').click();
    await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toHaveCount(0);
  });
});
