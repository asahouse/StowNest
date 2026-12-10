import { expect, test } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';

/**
 * QA-BUG-020 回归守卫（预期红灯）：
 *
 * 现象：在「AI 拍照识物入库」弹窗里手动填写「距过期天数（可选）」后点击「确认入库并聚焦到 3D 柜体」，
 * 浏览器端抛出 `TypeError: expireDays.value.trim is not a function`，弹窗不关闭、物品不会入库。
 *
 * 根因：`apps/mobile/src/components/PhotoScanModal.vue`
 *  - `expireDays` 声明为 `ref<string>('')`，但模板写的是 `<input v-model="expireDays" type="number">`；
 *  - Vue 3 对 `type="number"` 的 v-model 默认应用 `.number` 修饰符，输入后 `expireDays.value` 变成 number；
 *  - `submitForm()` 里 `expireDays.value.trim()` 直接调用字符串方法 → 抛错，整个提交中断。
 *  - vitest（happy-dom）不会像真实浏览器那样把 number input 转成数值，所以单测恰好掩盖了这个缺陷。
 *
 * 修复建议（业务源码，QA 不代改）：`const expireDays = ref<string | number>('')` 并在 submitForm 中改为
 * `String(expireDays.value ?? '').trim()`，或将 ref 改为 `ref<number | null>(null)` 搭配 `v-model.number`。
 *
 * 本用例以 `test.fail()` 作为“预期红灯”守卫：缺陷修复后该用例会自动变红（unexpectedly passed），
 * 届时移除 test.fail() 即可转为正向回归断言。
 */
test.describe('QA-BUG-020 (expected red) · 手动填写距过期天数后入库', () => {
  test.fail(
    true,
    'QA-BUG-020: PhotoScanModal submitForm 对 number 类型 expireDays 调用 .trim()，浏览器端抛错导致入库中断'
  );

  test('填入手动过期天数后提交应关闭弹窗并入库', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/v1/health', (route) => route.abort('failed'));

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();

    await sheet.openPhotoScanModal();
    await sheet.itemNameInput.fill('QA-BUG-020 临期物品');
    await sheet.expireDaysInput.fill('20');
    await sheet.submitItemBtn.click();

    await expect(sheet.photoScanModal).toBeHidden({ timeout: 5000 });
    await expect(sheet.sheet).toContainText('QA-BUG-020 临期物品');
    expect(pageErrors).toEqual([]);
  });
});
