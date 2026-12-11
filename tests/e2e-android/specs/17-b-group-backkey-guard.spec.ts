/**
 * D1 端侧回归（层 2：Android 模拟器 + debug APK）—— 硬件返回键守卫。
 *
 * 为什么必须是端侧 spec（PO 明确要求）：缺陷 D1 只在**原生返回键**这条路径上出现 ——
 * Android 13+ 的返回键走 `OnBackInvokedCallback`，Capacitor 的 `BridgeActivity` 在
 * 「WebView 无可后退历史」时直接 finish Activity。Web 端 e2e 按 Escape（应用内路径）永远测不到。
 *
 * 本 spec 覆盖（每条都用真实 `adb shell input keyevent 4`，不合成 DOM 事件）：
 *  1. 有未保存内容 → 弹 `[data-unsaved-confirm]`，Activity **不**退出；
 *     「继续编辑」→ 不退且内容仍在；「放弃修改」→ 关闭卡片且**不写回**；
 *  2. 无未保存内容 → 返回只关闭卡片（不弹框），再无浮层时才允许退出；
 *  3. 多层面板 → 返回先关最上层（批量入库任务层 / 家庭气泡）；
 *  4. logcat 里必须有 `[back-guard]` 行（`StowNestBackGuard` tag），证明是原生回调在判定。
 *
 * 证据：截图落 `.qa-artifacts/layer2/D1-*.png`；logcat 关键行随断言打印。
 */
import { expect, test } from '../src/fixtures';
import { stabilizeForeground } from '../src/flows';

const EVIDENCE = 'D1';

test.describe('D1 硬件返回键守卫（未保存内容不许静默丢弃）', () => {
  test('有未保存 → 弹确认；继续编辑不退；放弃才关且不写回', async ({ ui, device }) => {
    stabilizeForeground(ui, device);
    // 进入物品编辑卡片（真实入口：清单页行内「编辑」）
    await ui.page.getByTestId('tab-inventory').click();
    await ui.page.locator('[data-testid^="item-edit-btn-"]').first().click();
    await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toBeVisible({ timeout: 15_000 });

    const originalName = await ui.page.getByTestId('item-edit-name').inputValue();
    const edited = `${originalName}-D1`;
    await ui.page.getByTestId('item-edit-name').fill(edited);
    await expect(ui.page.locator('[data-unsaved-confirm]')).toHaveCount(0);

    // 真实返回键
    device.inputKeyevent(4);
    await expect(ui.page.locator('[data-unsaved-confirm]')).toBeVisible({ timeout: 10_000 });
    // Activity 不能被 finish：页面还活着、卡片还在
    expect(await ui.page.evaluate(() => document.visibilityState)).toBe('visible');
    await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toBeVisible();
    await ui.screenshot(`${EVIDENCE}-confirm-shown`);

    // 继续编辑 → 不退，内容仍在
    await ui.page.locator('[data-unsaved-keep]').click();
    await expect(ui.page.locator('[data-unsaved-confirm]')).toHaveCount(0);
    await expect(ui.page.getByTestId('item-edit-name')).toHaveValue(edited);
    await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toBeVisible();

    // 再返回 → 放弃 → 卡片关闭
    device.inputKeyevent(4);
    await expect(ui.page.locator('[data-unsaved-confirm]')).toBeVisible({ timeout: 10_000 });
    await ui.page.locator('[data-unsaved-discard]').click();
    await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toHaveCount(0);

    // 不写回：重开同一条，名称仍是原值
    await ui.page.locator('[data-testid^="item-edit-btn-"]').first().click();
    await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toBeVisible({ timeout: 15_000 });
    expect(await ui.page.getByTestId('item-edit-name').inputValue()).toBe(originalName);
    await ui.screenshot(`${EVIDENCE}-discard-does-not-persist`);
    await ui.page.locator('[data-close-task]').first().click();
  });

  test('无未保存 → 返回只关卡片，不弹框', async ({ ui, device }) => {
    stabilizeForeground(ui, device);
    await ui.page.getByTestId('tab-inventory').click();
    await ui.page.locator('[data-testid^="item-edit-btn-"]').first().click();
    await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toBeVisible({ timeout: 15_000 });

    device.inputKeyevent(4);
    await expect(ui.page.locator('[data-unsaved-confirm]')).toHaveCount(0);
    await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toHaveCount(0);
    await ui.screenshot(`${EVIDENCE}-nodirty-closes-card`);
  });

  test('多层面板 → 返回先关最上层（批量入库 / 家庭下拉）', async ({ ui, device }) => {
    stabilizeForeground(ui, device);
    // 任务层：批量入库
    await ui.page.getByTestId('tab-inventory').click();
    await ui.page.getByTestId('batch-ingest-entry').click();
    await expect(ui.page.locator('[data-overlay-task="bulkImport"]')).toBeVisible({ timeout: 15_000 });
    device.inputKeyevent(4);
    await expect(ui.page.locator('[data-overlay-task="bulkImport"]')).toHaveCount(0);
    await ui.screenshot(`${EVIDENCE}-batch-layer-closed`);

    // 气泡：家庭下拉
    await ui.page.getByTestId('household-switcher').click();
    await expect(ui.page.getByTestId('household-menu-role')).toBeVisible({ timeout: 10_000 });
    device.inputKeyevent(4);
    await expect(ui.page.getByTestId('household-menu-role')).toBeHidden({ timeout: 10_000 });
    await ui.screenshot(`${EVIDENCE}-popover-closed`);
  });

  test('原生侧确实在判定（logcat 有 [back-guard]）', async ({ ui, device }) => {
    stabilizeForeground(ui, device);
    await ui.page.getByTestId('tab-inventory').click();
    await ui.page.locator('[data-testid^="item-edit-btn-"]').first().click();
    await expect(ui.page.locator('[data-testid="item-lifecycle-sheet"]')).toBeVisible({ timeout: 15_000 });
    await ui.page.getByTestId('item-edit-name').fill('D1-logcat-证明');
    device.logcatClear();
    device.inputKeyevent(4);
    await expect(ui.page.locator('[data-unsaved-confirm]')).toBeVisible({ timeout: 10_000 });
    const log = device.logcatDump();
    expect(log, `logcat 里没有 [back-guard] 行：\n${log.slice(-2000)}`).toMatch(/\[back-guard\] can-leave=false/);
  });
});
