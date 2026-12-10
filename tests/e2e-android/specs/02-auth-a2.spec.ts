/**
 * A2 登录 / 错误密码（真机壳 + 真后端）。
 *
 * 断言链：AuthPanel 可见 → 错误密码 401 文案「账号或密码错误」→ 主界面不得出现
 *        → 正确密码 → 进入主界面（3D 视口 + 屋企切换器）。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import { loginAs, resetToAuthPanel, restoreSession, webglContextAlive } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

const QA_PASSWORD = QA_PASSWORD_VALUE;
const DEMO_ACCOUNT = process.env.STOWNEST_DEMO_ACCOUNT ?? 'demo';
const DEMO_PASSWORD = process.env.STOWNEST_DEMO_PASSWORD ?? 'stownest123';

test.describe('A2 登录 / 错误密码（端侧真后端）', () => {
  test('未登录渲染 AuthPanel；错误密码给出 401 文案；正确密码进入主界面', async ({ api, ui }) => {
    const qa = await createOwnerHousehold(api, 'a2');
    console.log(`[A2] 测试账号 username=${qa.owner.username} householdId=${qa.householdId} name=${qa.householdName}`);

    await resetToAuthPanel(ui);
    await expect(ui.shell.authAccountInput).toBeVisible();
    await expect(ui.shell.authPasswordInput).toBeVisible();
    await expect(ui.shell.householdSwitcher).toBeHidden();

    // 错误密码 → 401 文案，且不得进入主界面
    await ui.shell.submitLogin(qa.owner.username, 'definitely-wrong-password');
    await expect(ui.shell.authError).toBeVisible({ timeout: 20_000 });
    const errorText = (await ui.shell.authError.innerText()).trim();
    console.log(`[A2] 错误密码文案="${errorText}"`);
    expect(errorText).toContain('账号或密码错误');
    await expect(ui.shell.authPanel).toBeVisible();
    await expect(ui.shell.householdSwitcher).toBeHidden();
    await ui.screenshot('A2-01-wrong-password');

    // 正确密码 → 主界面
    await ui.shell.authAccountInput.fill(qa.owner.username);
    await ui.shell.authPasswordInput.fill(QA_PASSWORD);
    await ui.shell.authSubmitBtn.click();
    await expect(ui.shell.authPanel).toBeHidden({ timeout: 30_000 });
    await expect(ui.shell.householdSwitcher).toBeVisible({ timeout: 30_000 });
    await expect(ui.shell.canvas).toBeVisible({ timeout: 30_000 });
    await ui.shell.waitForViewportSettled(600);
    const gl = await webglContextAlive(ui);
    console.log(`[A2] 主界面 WebGL canvases=${gl.canvases} alive=${gl.alive} lost=${gl.lost}`);
    expect(gl.canvases).toBeGreaterThan(0);
    expect(gl.lost).toBe(0);
    await ui.screenshot('A2-02-logged-in');

    // 冷启动（App 重启等价）= token 持久化后直接进主界面，不被打回登录
    const token = await ui.page.evaluate(() => window.localStorage.getItem('stownest_token'));
    expect(token, '登录后 token 落 localStorage').toBeTruthy();
    await restoreSession(ui, token as string);
    await expect(ui.shell.authPanel).toBeHidden({ timeout: 30_000 });
    await expect(ui.shell.householdSwitcher).toBeVisible({ timeout: 30_000 });
    console.log('[A2] token 持久化冷启动 → 直接进入主界面（未被打回登录）');
  });

  test('内置 demo 账号（demo/stownest123）在真机壳里同样可登录', async ({ ui }) => {
    await resetToAuthPanel(ui);
    await loginAs(ui, DEMO_ACCOUNT, DEMO_PASSWORD);
    await expect(ui.shell.canvas).toBeVisible({ timeout: 30_000 });
    await ui.shell.waitForViewportSettled(600);
    console.log(`[A2] demo 账号登录成功：${DEMO_ACCOUNT}`);
    await ui.screenshot('A2-03-demo-account');
  });
});
