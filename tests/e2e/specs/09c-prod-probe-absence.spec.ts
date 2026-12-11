import { expect, test } from '@playwright/test';
import path from 'node:path';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import { installMockedOnlineBackend } from '../support/overlayHarness';

/**
 * 红线 1（探针不进生产包）的**生产构建实证**：不是「应该无效」，而是跑在生产产物上验。
 *
 * 前置：`pnpm --dir apps/mobile build` + `pnpm --dir apps/mobile preview --port 4173`，
 * 并设置 `STOWNEST_E2E_PROD_URL=http://127.0.0.1:4173`。未设置 env 时整文件 skip（CI 不跑）。
 *
 * 断言两条：
 *  1. `window.__stowTest` / `window.__STOWNEST_VIEWPORT__` 在生产包中**不存在**；
 *  2. 同一套接口打桩下（能正常登录进主界面），`?state=offline` **不会**把连接态钉成离线
 *     ——对比开发态（`09-overlay-exclusivity.spec.ts` A5）同一个 URL 会出现离线状态条。
 */
const PROD_URL = process.env.STOWNEST_E2E_PROD_URL;
const SCREEN_DIR = path.resolve(
  process.cwd(),
  '../../docs/qa/artifacts/20261212-a-group-overlay/screens'
);

test.use({ viewport: { width: 411, height: 914 } });

test.beforeEach(({}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'android-standard',
    '生产包实证只在 android-standard project 上跑一次'
  );
  test.skip(!PROD_URL, '需要 STOWNEST_E2E_PROD_URL 指向 `vite preview` 的生产构建（本地实证用，CI 不跑）');
});

test('生产构建：?state=offline 注入无效，且开发/E2E 钩子不存在', async ({ page }) => {
  if (!PROD_URL) return;
  await installMockedOnlineBackend(page);
  const shell = new SpaceShellPage(page);
  await page.goto(`${PROD_URL}/?state=offline`);
  await shell.dismissSplashIfVisible();
  await expect(shell.canvas).toBeVisible({ timeout: 30_000 });

  // 1) 注入无效：生产包没有任何「强制离线」的状态条
  await expect(page.locator('[data-status-strip] [data-testid="offline-banner"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="status-strip"]')).toHaveCount(1);

  // 2) 开发/E2E 钩子不存在
  const hooks = await page.evaluate(() => ({
    stowTest: '__stowTest' in window,
    viewportProbe: '__STOWNEST_VIEWPORT__' in window
  }));
  expect(hooks.stowTest).toBe(false);
  expect(hooks.viewportProbe).toBe(false);

  // 3) 页面本身可用（证明「没有注入」不是靠白屏/崩溃换来的）
  await expect(page.locator('[data-testid="bottom-sheet"]')).toBeVisible();
  await expect(page.locator('[data-pin]').first()).toBeVisible();

  await page.screenshot({ path: path.join(SCREEN_DIR, '411x914-prod-state-offline-ineffective.png') });
});
