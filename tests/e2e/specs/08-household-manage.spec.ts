import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';

/**
 * PKG-02 家庭邀请 / 成员 RBAC 闭环（真实后端 + 真实前端）。
 *
 * 覆盖剧本：
 * 1. OWNER 在「家庭管理」里生成邀请码（只读）→ mom 用该邀请码加入 → 成员列表出现「妈妈 · 只读」；
 * 2. 再生成「成员」邀请码 → dad 加入 → OWNER 在 UI 上移除 dad → 成员列表不再出现 dad；
 * 3. mom 用自己的会话打开面板：只读身份看不到生成邀请码 / 移除 / 转让 / 解散，只能看列表 + 退出；
 *    退出后被服务端判定为非成员（403），且「最后一名 OWNER 不可退出」在 UI 上以禁用 + 提示呈现；
 * 4. OWNER 解散屋企需要输入完全一致的屋企名，输入一致前按钮禁用；解散后访问快照 403/404。
 *
 * 依赖真实后端（`STOWNEST_LOGIN_IP_LIMIT=400`）；后端离线时本剧本自动跳过。
 */
const PASSWORD = 'stownest123';

function uniqueHouseholdName(): string {
  return `E2E家庭管理${Date.now().toString().slice(-6)}`;
}

async function apiLogin(request: APIRequestContext, username: string): Promise<string> {
  const res = await request.post('/api/v1/auth/login', {
    data: { username, password: PASSWORD, deviceType: 'WEB' }
  });
  expect(res.status(), `API 登录 ${username} 失败: ${await res.text()}`).toBe(200);
  const body = await res.json();
  return body.data.token as string;
}

async function apiCreateHousehold(
  request: APIRequestContext,
  token: string,
  name: string
): Promise<number> {
  const res = await request.post('/api/v1/households', {
    headers: { Authorization: `Bearer ${token}` },
    data: { name }
  });
  expect(res.status(), `建房失败: ${await res.text()}`).toBe(200);
  return (await res.json()).data.householdId as number;
}

async function apiJoin(
  request: APIRequestContext,
  token: string,
  inviteCode: string
): Promise<number> {
  const res = await request.post('/api/v1/households/join', {
    headers: { Authorization: `Bearer ${token}` },
    data: { inviteCode }
  });
  expect(res.status(), `加入失败: ${await res.text()}`).toBe(200);
  return (await res.json()).data.householdId as number;
}

async function apiMembersStatus(
  request: APIRequestContext,
  token: string,
  householdId: number
): Promise<number> {
  const res = await request.get(`/api/v1/households/${householdId}/members`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  return res.status();
}

/** 测试自清理：无论断言是否失败，都不把「E2E 家庭管理屋企」留在共享 dev 库里。 */
async function apiDissolve(
  request: APIRequestContext,
  token: string,
  householdId: number,
  name: string
): Promise<void> {
  await request
    .delete(`/api/v1/households/${householdId}`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { confirmName: name }
    })
    .catch(() => undefined);
}

async function openManageSheet(page: Page, householdId: number): Promise<void> {
  const shell = new SpaceShellPage(page);
  await shell.gotoHome();
  await shell.dismissSplash();
  if (await shell.authPanel.isVisible().catch(() => false)) {
    await shell.login('demo', PASSWORD);
  }
  await expect(shell.householdSwitcher).toBeVisible();
  await shell.householdSwitcher.click();
  await page.getByTestId(`household-option-${householdId}`).click();
  await new BottomSheetPage(page).tab('family').click();
  await page.getByTestId('household-manage-entry').click();
  await expect(page.getByTestId('household-manage-sheet')).toBeVisible();
}

/**
 * issue #41 §3.2 / A6：邀请码管理已从「家庭管理主页面内联」改为**面板内二级页（push）**——
 * 同一个 surface 换内容、不新增 z 层。所以断言邀请码 UI 前必须先点 `data-page-push`，
 * 这是被测路径的真实变化，不是放宽容差。
 */
async function openInvitesPage(page: Page): Promise<void> {
  const entry = page.getByTestId('hm-invite-page-entry');
  if ((await entry.count()) > 0) {
    await entry.click();
    await expect(page.locator('[data-page="invites"]')).toBeVisible();
  }
}

async function generateInvite(page: Page, role: 'MEMBER' | 'VIEWER' | 'ADMIN'): Promise<string> {
  await openInvitesPage(page);
  await page.getByTestId('hm-invite-role-select').selectOption(role);
  await page.getByTestId('hm-invite-generate-btn').click();
  const newestRow = page.locator('[data-testid^="hm-invite-row-"]').first();
  await expect(newestRow).toBeVisible();
  const code = (await newestRow.locator('span.font-mono').innerText()).trim();
  expect(code).toMatch(/^[A-Z2-9]{6}$/);
  return code;
}

test.describe('PKG-02 Household Manage Sheet & Member RBAC', () => {
  test.setTimeout(180_000);

  test.beforeEach(async ({ request }) => {
    const healthOk = await request
      .get('/api/v1/health')
      .then((res) => res.ok())
      .catch(() => false);
    test.skip(!healthOk, 'Live backend /api/v1/health is offline; skipping PKG-02 household manage test');
  });

  test('生成邀请码 → mom 加入 → 成员列表 → 移除/退出 → 只读权限收敛 → 解散', async ({
    browser,
    page,
    request
  }) => {
    const householdName = uniqueHouseholdName();

    // ---------- API 预置：OWNER 建一间全新屋企（隔离于种子数据） ----------
    const ownerToken = await apiLogin(request, 'demo');
    const momToken = await apiLogin(request, 'mom');
    const dadToken = await apiLogin(request, 'dad');
    const householdId = await apiCreateHousehold(request, ownerToken, householdName);
    try {
      // ---------- OWNER：UI 生成只读邀请码，mom 用它加入 ----------
      await openManageSheet(page, householdId);
      const viewerCode = await generateInvite(page, 'VIEWER');
      expect(await apiJoin(request, momToken, viewerCode)).toBe(householdId);

      // 重新打开面板触发刷新：成员列表出现「妈妈 · 只读」
      await page.getByTestId('hm-close-btn').click();
      await page.getByTestId('household-manage-entry').click();
      const momRow = page.locator('[data-testid^="hm-member-row-"]', { hasText: '妈妈' });
      await expect(momRow).toBeVisible();
      await expect(momRow.locator('[data-testid^="hm-role-badge-"]')).toHaveText('只读');

      // ---------- OWNER：生成「成员」邀请码，dad 加入后从 UI 移除 ----------
      const memberCode = await generateInvite(page, 'MEMBER');
      expect(await apiJoin(request, dadToken, memberCode)).toBe(householdId);
      await page.getByTestId('hm-close-btn').click();
      await page.getByTestId('household-manage-entry').click();

      const dadRow = page.locator('[data-testid^="hm-member-row-"]', { hasText: '爸爸' });
      await expect(dadRow).toBeVisible();
      const dadUserId = (await dadRow.getAttribute('data-testid'))!.replace('hm-member-row-', '');
      await page.getByTestId(`hm-remove-btn-${dadUserId}`).click();
      await page.getByTestId(`hm-remove-confirm-${dadUserId}`).click();
      await expect(page.locator('[data-testid^="hm-member-row-"]', { hasText: '爸爸' })).toHaveCount(0);

      // OWNER 行没有移除按钮，且「最后一名 OWNER 退出」被禁用并给出提示
      const ownerRow = page.locator('[data-testid^="hm-member-row-"]', { hasText: '我' }).first();
      const ownerUserId = (await ownerRow.getAttribute('data-testid'))!.replace('hm-member-row-', '');
      await expect(page.getByTestId(`hm-remove-btn-${ownerUserId}`)).toHaveCount(0);
      await expect(page.getByTestId('hm-sole-owner-hint')).toBeVisible();
      await expect(page.getByTestId('hm-leave-btn')).toBeDisabled();

      // 解散按钮：输入不一致前禁用
      const dissolveBtn = page.getByTestId('hm-dissolve-btn');
      await expect(dissolveBtn).toBeDisabled();
      await page.getByTestId('hm-dissolve-input').fill(`${householdName}错`);
      await expect(dissolveBtn).toBeDisabled();
      await page.getByTestId('hm-dissolve-input').fill(householdName);
      await expect(dissolveBtn).toBeEnabled();

      // ---------- mom：只读身份权限收敛 + 主动退出 ----------
      const momContext = await browser.newContext({
        baseURL: process.env.STOWNEST_E2E_URL ?? 'http://localhost:5173',
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true
      });
      const momPage = await momContext.newPage();
      try {
        const momShell = new SpaceShellPage(momPage);
        await momShell.gotoHome();
        await momShell.dismissSplash();
        if (await momShell.authPanel.isVisible().catch(() => false)) {
          await momShell.submitLogin('mom', PASSWORD);
        }
        await expect(momShell.householdSwitcher).toBeVisible();
        await momShell.householdSwitcher.click();
        await momPage.getByTestId(`household-option-${householdId}`).click();
        await new BottomSheetPage(momPage).tab('family').click();
        await momPage.getByTestId('household-manage-entry').click();

        await expect(momPage.getByTestId('household-manage-sheet')).toBeVisible();
        await expect(momPage.getByTestId('hm-my-role')).toHaveText('只读');
        await expect(momPage.locator('[data-testid^="hm-member-row-"]')).toHaveCount(2);
        // 只读：看不到任何管理动作
        await expect(momPage.getByTestId('hm-invite-generate-btn')).toHaveCount(0);
        await expect(momPage.locator('[data-testid^="hm-invite-row-"]')).toHaveCount(0);
        await expect(momPage.locator('[data-testid^="hm-remove-btn-"]')).toHaveCount(0);
        await expect(momPage.getByTestId('hm-transfer-btn')).toHaveCount(0);
        await expect(momPage.getByTestId('hm-dissolve-btn')).toHaveCount(0);
        // 只读仍然可以退出
        await expect(momPage.getByTestId('hm-leave-btn')).toBeEnabled();
        await momPage.getByTestId('hm-leave-btn').click();
        await momPage.getByTestId('hm-leave-confirm').click();
        await expect(momPage.getByTestId('household-manage-sheet')).toHaveCount(0);
        expect(await apiMembersStatus(request, momToken, householdId)).toBe(403);
      } finally {
        await momContext.close();
      }

      // ---------- OWNER：解散屋企（名称一致才执行） ----------
      await page.getByTestId('hm-dissolve-btn').click();
      await page.getByTestId('hm-dissolve-confirm').click();
      await expect(page.getByTestId('household-manage-sheet')).toHaveCount(0);

      const snapshot = await request.get(`/api/v1/households/${householdId}/snapshot`, {
        headers: { Authorization: `Bearer ${ownerToken}` }
      });
      expect([403, 404]).toContain(snapshot.status());
    } finally {
      // 清理兜底：UI 解散已删除时这里是 404，幂等忽略；失败重试时也不会在共享 dev 库留下脏数据
      await apiDissolve(request, ownerToken, householdId, householdName);
    }
  });

  test('成员列表对只读角色开放，但邀请码列表需要 ADMIN/OWNER', async ({ page, request }) => {
    const householdName = uniqueHouseholdName();
    const ownerToken = await apiLogin(request, 'demo');
    const dadToken = await apiLogin(request, 'dad');
    const householdId = await apiCreateHousehold(request, ownerToken, householdName);

    await openManageSheet(page, householdId);
    const viewerCode = await generateInvite(page, 'VIEWER');
    expect(await apiJoin(request, dadToken, viewerCode)).toBe(householdId);

    // VIEWER 直接调管理接口被 403 拦下
    const invites = await request.get(`/api/v1/households/${householdId}/invites`, {
      headers: { Authorization: `Bearer ${dadToken}` }
    });
    expect(invites.status()).toBe(403);
    expect(await apiMembersStatus(request, dadToken, householdId)).toBe(200);

    // 自清理：不在共享 dev 库里留下 E2E 屋企（否则会拖慢后续剧本的 /auth/me 快照加载）
    await apiDissolve(request, ownerToken, householdId, householdName);
  });
});
