import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import { installMockedOnlineBackend } from '../support/overlayHarness';
import { C_GROUP_MATRIX, C_GROUP_SCALES } from '../support/cGroupMatrix';

/**
 * C 组证据截图（issue #41 §7.1 / C6）：6 视口 × 3 字号 = 18 张 + 1080×2400 两密度对照 2 张。
 *
 * 只在显式 `C_GROUP_CAPTURE=1` 时执行（CI 默认 skip），产物写入
 * `docs/qa/artifacts/20261214-c-group-5x3/screens/`，与 09e 的断言互不替代：
 * 断言管自动（09e/09d），截图管眼见（本文件）。
 */

const CAPTURE_ENABLED = process.env.C_GROUP_CAPTURE === '1';
const OUT_DIR = path.resolve(process.cwd(), '../../docs/qa/artifacts/20261214-c-group-5x3/screens');

test.skip(!CAPTURE_ENABLED, 'C_GROUP_CAPTURE=1 时才拍证据截图（CI 不写仓库文件）');

test.beforeAll(() => {
  mkdirSync(OUT_DIR, { recursive: true });
});

for (const row of C_GROUP_MATRIX) {
  for (const scale of C_GROUP_SCALES) {
    test.describe(`capture ${row.name} @${scale}`, () => {
      test.use({
        viewport: row.viewport,
        deviceScaleFactor: row.deviceScaleFactor,
        isMobile: row.viewport.width < 800,
        hasTouch: row.viewport.width < 800
      });
      test.describe.configure({ timeout: 120_000 });

      test('首页', async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== 'android-standard', '截图矩阵固定在 android-standard 上跑');
        await page.addInitScript((value) => {
          (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = value;
        }, scale / 100);
        await installMockedOnlineBackend(page);
        const shell = new SpaceShellPage(page);
        await page.goto('/');
        await shell.dismissSplashIfVisible();
        await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
        await shell.waitForViewportIdle();
        await page.screenshot({
          path: path.join(OUT_DIR, `${row.viewport.width}x${row.viewport.height}-dpr${row.deviceScaleFactor}-fs${scale}.png`),
          animations: 'disabled'
        });
      });
    });
  }
}

/** C6：同一 1080×2400 物理分辨率的两种 density（2.625 → 411×914 / 3.0 → 360×800），
 *  统一展开到 expanded，看「96px 3D + 高亮目标 Pin」在两密度下是否都在。 */
for (const density of [
  { dpr: 2.625, viewport: { width: 411, height: 914 }, label: '2.625' },
  { dpr: 3, viewport: { width: 360, height: 800 }, label: '3.0' }
] as const) {
  test.describe(`capture 1080x2400 density ${density.label}`, () => {
    test.use({ viewport: density.viewport, deviceScaleFactor: density.dpr, isMobile: true, hasTouch: true });
    test.describe.configure({ timeout: 120_000 });

    test('expanded + 选中 Pin', async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'android-standard', '密度对照固定在 android-standard 上跑');
      await page.addInitScript(() => {
        (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = 1.3;
      });
      await installMockedOnlineBackend(page);
      const shell = new SpaceShellPage(page);
      await page.goto('/');
      await shell.dismissSplashIfVisible();
      await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
      await shell.waitForViewportIdle();
      await page.locator('[data-pin]').first().click();
      await shell.waitForViewportIdle();
      await page.getByTestId('sheet-drag-handle').click();
      await shell.waitForViewportIdle();
      await page.screenshot({
        path: path.join(OUT_DIR, `density-1080x2400-dpr${density.label}-expanded.png`),
        animations: 'disabled'
      });
    });
  });
}
