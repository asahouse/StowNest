import { expect, test } from '@playwright/test';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import { BottomSheetPage } from '../pages/BottomSheetPage';

test.describe('StowNest 4 Core UX Baselines', () => {
  test('Baseline 1: Splash screen auto-dismiss, early enter, and brand replay', async ({ page }) => {
    const shell = new SpaceShellPage(page);
    await shell.gotoHome();

    await expect(shell.splashOverlay).toBeVisible();
    await expect(shell.splashProgress).toBeVisible();

    await shell.splashEnterBtn.click();
    await expect(shell.splashOverlay).toHaveClass(/pointer-events-none/);

    // PKG-01：不再有 demo 自动登录，重播启动页按钮位于登录后的主界面顶栏，故先完成登录
    await shell.ensureSession();
    await shell.replaySplashBtn.click();
    await expect(shell.splashOverlay).not.toHaveClass(/pointer-events-none/);
    await expect(shell.splashProgress).toBeVisible();

    // Auto-dismiss after 2300ms
    await page.waitForTimeout(2600);
    await expect(shell.splashOverlay).toHaveClass(/pointer-events-none/);
  });

  test('Baseline 2: Arrowless vertical RoomScrubber switch and inverted return button', async ({ page }) => {
    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();

    await expect(shell.scrubberTrack).toBeVisible();
    await expect(shell.roomLabel('living', '客厅')).toHaveClass(/vertical-text/);

    // Switch room via vertical label
    await shell.switchRoom('living', '客厅');
    await expect(sheet.sheet).toContainText('客厅空间概览');

    // Focus a furniture card -> Room label turns inverted "返回客厅"
    await sheet.furnitureCard('餐边囤货柜').click();
    await shell.waitForViewportSettled(450);
    const activeLabel = shell.roomLabel('living', '返回客厅');
    await expect(activeLabel).toContainText('返回客厅');

    // Clicking inverted label exits focus mode back to room overview
    await activeLabel.click();
    await shell.waitForViewportSettled(450);
    await expect(sheet.sheet).toContainText('客厅空间概览');
  });

  test('Baseline 3: Top search bar defaults collapsed, focuses on open, locates item, and closes on ESC', async ({ page }) => {
    const shell = new SpaceShellPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();

    await expect(shell.searchInput).toBeHidden();
    await shell.searchToggleBtn.click();
    await expect(shell.searchInput).toBeVisible();
    await expect(shell.searchInput).toBeFocused();

    await shell.searchInput.fill('布洛芬');
    await page.locator('button', { hasText: '布洛芬缓释胶囊' }).first().click();
    await shell.waitForViewportSettled(450);
    await expect(shell.searchInput).toBeHidden();

    await shell.searchToggleBtn.click();
    await expect(shell.searchInput).toBeVisible();
    await shell.searchInput.press('Escape');
    await expect(shell.searchInput).toBeHidden();
  });

  test('Baseline 4: Top-right alert popover and 3-lens switching (normal / expiry / seasonal)', async ({ page }) => {
    const shell = new SpaceShellPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();

    await shell.alertToggleBtn.click();
    await expect(shell.alertPopover).toBeVisible();

    await shell.lensBtn('expiry').click();
    await shell.waitForViewportSettled(450);
    await expect(shell.alertPopover).toBeHidden();

    await shell.alertToggleBtn.click();
    await shell.lensBtn('seasonal').click();
    await shell.waitForViewportSettled(450);

    await shell.alertToggleBtn.click();
    await shell.lensBtn('normal').click();
    await shell.waitForViewportSettled(450);
  });
});
