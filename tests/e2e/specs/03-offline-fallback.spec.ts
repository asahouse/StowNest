import { expect, test } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';

test.describe('Offline Backend Fallback to Local Mock Mode', () => {
  test('falls back cleanly to mockHousehold when /api/v1/health fails and keeps 3D + CRUD usable with zero console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      // 本剧本有意 abort /api/v1/health 以模拟后端离线，浏览器必然记录一条 net::ERR_FAILED，
      // 它属于预期噪声而非应用报错，按请求 URL 精确过滤。
      const url = msg.location()?.url ?? '';
      if (url.includes('/api/v1/health')) return;
      errors.push(`console.error: ${msg.text()}`);
    });

    await page.route('**/api/v1/health', (route) => route.abort('failed'));

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();

    // Verify Family tab shows offline/mock status indicator
    await sheet.tab('family').click();
    await expect(sheet.sheet).toContainText(/本地 Mock|离线/);

    // Switch back to Space, switch room, focus furniture, toggle X-Ray
    await sheet.tab('space').click();
    await shell.switchRoom('living', '客厅');
    await shell.xrayToggleBtn.click();
    await shell.waitForViewportSettled(450);
    await expect(shell.canvas).toBeVisible();

    // Add offline item via modal
    // 注：此处不填写「距过期天数」——该路径存在 QA-BUG-020（见 06-qa-bug-020 回归守卫剧本）
    await sheet.openPhotoScanModal();
    await sheet.itemNameInput.fill('离线测试护手霜');
    await sheet.submitItemBtn.click();
    await expect(sheet.photoScanModal).toBeHidden();

    // Verify new item appears and take/return works offline
    await expect(sheet.sheet).toContainText('离线测试护手霜');
    await sheet.itemTakeBtn('new', '离线测试护手霜').click();
    await expect(sheet.itemTakeBtn('new', '离线测试护手霜')).toContainText('放回');

    expect(errors).toEqual([]);
  });
});
