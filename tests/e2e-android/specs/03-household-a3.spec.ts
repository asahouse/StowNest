/**
 * A3 建屋企（端侧真后端）。
 *
 * 产品现状（重要，报告同口径）：**App 端没有「新建屋企」UI 入口**，
 * 屋企只能通过 `POST /api/v1/households` 创建（PKG-02 既有 E2E 也是这么造的）。
 * 因此 A3 的端侧价值落在：新建后**端侧列表能刷出来**、**能切过去**、且**不被打回登录**。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import { loginAs, reloadWebView, resetToAuthPanel } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

test.describe('A3 建屋企 → 端侧列表刷新 → 不被打回登录', () => {
  test('API 新建 household 后端侧可见，端侧切换器刷新出该屋企且会话不失效', async ({ api, ui }) => {
    const qa = await createOwnerHousehold(api, 'a3');
    console.log(`[A3] OWNER username=${qa.owner.username} 首个 householdId=${qa.householdId} name=${qa.householdName}`);

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);

    // 切换器里先看到第一个自建屋企
    await ui.shell.householdSwitcher.click();
    await expect(ui.page.getByTestId(`household-option-${qa.householdId}`)).toBeVisible({ timeout: 20_000 });
    await ui.page.keyboard.press('Escape').catch(() => undefined);
    await ui.page.waitForTimeout(400);

    // 端侧新建（真后端 API，同一账号），随后端侧刷新
    const secondName = `QA屋企B-${Date.now().toString().slice(-5)}`;
    const second = await api.createHousehold(qa.owner.token, secondName);
    console.log(`[A3] 新建 householdId=${second.householdId} name=${secondName}`);

    await reloadWebView(ui);

    // 不被打回登录
    await expect(ui.shell.authPanel).toBeHidden({ timeout: 20_000 });
    const token = await ui.page.evaluate(() => window.localStorage.getItem('stownest_token'));
    expect(token, '刷新后 token 仍在（会话未被打回）').toBeTruthy();

    // 列表即时刷新：新旧两个屋企都在切换器里
    await ui.shell.householdSwitcher.click();
    await expect(ui.page.getByTestId(`household-option-${second.householdId}`)).toBeVisible({ timeout: 20_000 });
    await expect(ui.page.getByTestId(`household-option-${qa.householdId}`)).toBeVisible({ timeout: 20_000 });
    const optionCount = await ui.page.locator('[data-testid^="household-option-"]').count();
    console.log(`[A3] 端侧切换器屋企条目数=${optionCount}`);
    expect(optionCount).toBeGreaterThanOrEqual(2);
    await ui.screenshot('A3-01-household-list');

    // 端侧切到新屋企：快照必须能拉到（真后端 200），切换器标题跟着变
    await ui.page.getByTestId(`household-option-${second.householdId}`).click();
    await ui.page.waitForTimeout(1500);
    const switcherText = (await ui.shell.householdSwitcher.innerText()).trim();
    console.log(`[A3] 切换后切换器文案="${switcherText.replace(/\n+/g, ' ')}"`);
    expect(switcherText).toContain(secondName);
    await expect(ui.shell.householdSwitcher).toBeVisible();
    await ui.screenshot('A3-02-switched-household');
  });
});
