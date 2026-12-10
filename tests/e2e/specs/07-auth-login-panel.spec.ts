import { expect, test } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';

/**
 * PKG-01 正式账号体系收口（前端）回归剧本：
 * - 未登录必须落在 AuthPanel，而不是 demo 自动登录 / 静默 mock；
 * - 401 文案、短信通道未开通文案原样展示；
 * - demo/stownest123 登录后进入主界面；
 * - 登出后回到 AuthPanel，并且 SSE 实时同步连接被显式断开（不再后台挂连接）。
 *
 * 依赖真实后端（`STOWNEST_LOGIN_IP_LIMIT=400`）；后端离线时本剧本自动跳过。
 */
test.describe('PKG-01 Auth Panel & Logout SSE Teardown', () => {
  test.beforeEach(async ({ request }) => {
    const baseURL = process.env.STOWNEST_E2E_URL ?? 'http://localhost:5173';
    const healthOk = await request
      .get(`${baseURL}/api/v1/health`)
      .then((res) => res.ok())
      .catch(() => false);
    test.skip(!healthOk, 'Live backend /api/v1/health is offline; skipping PKG-01 auth panel test');
  });

  test('未登录渲染 AuthPanel，且错误密码展示 401「账号或密码错误」', async ({ page }) => {
    const shell = new SpaceShellPage(page);
    await shell.gotoHome();
    await shell.dismissSplash();

    await expect(shell.authPanel).toBeVisible();
    await expect(shell.authAccountInput).toBeVisible();
    await expect(shell.authPasswordInput).toBeVisible();
    // 主界面（3D 视口 / 屋企切换器）在未登录时不得出现
    await expect(shell.householdSwitcher).toBeHidden();

    await shell.submitLogin('demo', 'definitely-wrong-password');
    await expect(shell.authError).toBeVisible();
    await expect(shell.authError).toHaveText('账号或密码错误');
    await expect(shell.authPanel).toBeVisible();
  });

  test('正确 demo/stownest123 登录后进入主界面，登出回到 AuthPanel 且断开 SSE', async ({ page }) => {
    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);

    await shell.gotoHome();
    await shell.dismissSplash();
    await expect(shell.authPanel).toBeVisible();

    await shell.login('demo', 'stownest123');
    await expect(shell.authPanel).toBeHidden();
    await expect(shell.householdSwitcher).toBeVisible();
    await expect(shell.canvas).toBeVisible();
    await shell.waitForViewportSettled(450);

    // 登出后 SSE 长连接必须被主动 abort（浏览器侧表现为请求失败 net::ERR_ABORTED）
    await sheet.tab('family').click();
    const sseAborted = page.waitForEvent('requestfailed', {
      predicate: (req) => req.url().includes('/api/v1/households/1001/events'),
      timeout: 15_000
    });
    await expect(shell.logoutBtn).toBeVisible();
    await shell.logoutBtn.click();

    await expect(shell.authPanel).toBeVisible();
    await expect(shell.householdSwitcher).toBeHidden();
    await sseAborted;
  });

  test('找回密码在短信通道未开通时显式提示「短信通道未开通」，不进入假成功', async ({ page }) => {
    const shell = new SpaceShellPage(page);
    await shell.gotoHome();
    await shell.dismissSplash();
    await expect(shell.authPanel).toBeVisible();

    await page.getByTestId('auth-tab-forgot').click();
    await shell.authAccountInput.fill('demo');
    await shell.authSubmitBtn.click();

    // 容器内注册的是 NoOpSmsCodeAdapter：必须明确报错而不是返回“已发送”
    await expect(shell.authError).toHaveText('短信通道未开通，请联系管理员');
    await expect(page.getByTestId('auth-reset-code-input')).toBeHidden();
  });

  test('注册入口可用：字段齐全才允许提交', async ({ page }) => {
    const shell = new SpaceShellPage(page);
    await shell.gotoHome();
    await shell.dismissSplash();
    await expect(shell.authPanel).toBeVisible();

    await page.getByTestId('auth-tab-register').click();
    await expect(page.getByTestId('auth-register-username')).toBeVisible();
    await expect(page.getByTestId('auth-register-nickname')).toBeVisible();
    await expect(page.getByTestId('auth-register-phone')).toBeVisible();
    await expect(shell.authSubmitBtn).toBeDisabled();

    await page.getByTestId('auth-register-username').fill('e2e-newcomer');
    await shell.authPasswordInput.fill('Stownest123');
    await expect(shell.authSubmitBtn).toBeEnabled();
  });
});
