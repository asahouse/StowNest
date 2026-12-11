import { expect, test } from '@playwright/test';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import { BottomSheetPage } from '../pages/BottomSheetPage';

test.describe('StowNest 4 Core UX Baselines', () => {
  test('Baseline 1: Splash 判定窗口不被 wall-clock 隐藏、判定完成即销毁、品牌回放 2300ms 淡出', async ({ page }) => {
    const shell = new SpaceShellPage(page);

    // 启动页的存在窗口 = 「还在判定登录状态」（`authBooting`）那一段时间（item:71 / 09d）。
    // 基线 1 要断言启动页本体，就把 `/health` 挂在判定中：判定不仅不阻塞下面两句断言，
    // 反而把「启动页可见 + 提前进入 + 重播」变成确定性时序（不再与服务端响应竞速）。
    let releaseHealth!: () => void;
    const healthGate = new Promise<void>((resolve) => {
      releaseHealth = resolve;
    });
    await page.route('**/api/v1/health', async (route) => {
      await healthGate;
      // 放行到原有链路（本地无后端 → boot-error；CI 有真后端 → AuthPanel），不改成打桩
      await route.continue();
    });

    await shell.gotoHome();

    await expect(shell.splashOverlay).toBeVisible();
    await expect(shell.splashProgress).toBeVisible();

    // item:78 —— 判定没有结论时启动页**不许被 wall-clock 定时器藏掉**：
    // 越过旧的 2300ms 后它仍须不透明（`opacity-0` + 元素仍在 DOM = 纯奶油空白页，`toBeVisible()` 照样为真），
    // 并给出可感知等待信号；「提前进入」在判定窗口内不可点（点进去没有东西可进入）。
    await page.waitForTimeout(2600);
    await expect(shell.splashOverlay).not.toHaveClass(/pointer-events-none/);
    await expect(shell.splashOverlay).toHaveClass(/opacity-100/);
    expect(
      await shell.splashOverlay.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity)),
      '判定中启动页必须仍然不透明（>2.3s 也不许淡出）'
    ).toBe(1);
    await expect(page.getByTestId('splash-caption')).toHaveText('正在连接服务端…');
    await expect(shell.splashEnterBtn).toBeDisabled();

    // 放行判定：启动页必须从 DOM 移除（判定完成即销毁，不再靠 z / DOM 顺序让位）
    releaseHealth();
    await expect(page.locator('[data-splash]')).toHaveCount(0);
    await expect(page.locator('[data-auth-panel], [data-testid="boot-error-panel"]').first()).toBeVisible();

    // PKG-01：不再有 demo 自动登录，重播启动页按钮位于登录后的主界面顶栏，故先完成登录
    await shell.ensureSession();
    await shell.replaySplashBtn.click();
    await expect(shell.splashOverlay).not.toHaveClass(/pointer-events-none/);
    await expect(shell.splashProgress).toBeVisible();

    // 回放态（判定已完成）仍然 2300ms 自动淡出：这条定时器只服务品牌回放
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
    await shell.waitForViewportIdle();
    const activeLabel = shell.roomLabel('living', '返回客厅');
    await expect(activeLabel).toContainText('返回客厅');

    // Clicking inverted label exits focus mode back to room overview
    await activeLabel.click();
    await shell.waitForViewportIdle();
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
    await shell.waitForViewportIdle();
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
    await shell.waitForViewportIdle();
    await expect(shell.alertPopover).toBeHidden();

    await shell.alertToggleBtn.click();
    await shell.lensBtn('seasonal').click();
    await shell.waitForViewportIdle();

    await shell.alertToggleBtn.click();
    await shell.lensBtn('normal').click();
    await shell.waitForViewportIdle();
  });
});
