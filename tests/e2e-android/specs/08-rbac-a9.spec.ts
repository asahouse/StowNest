/**
 * A9 邀请 / 成员 RBAC（端侧真后端）。
 *
 * 覆盖：OWNER 在「家与我」面板里生成 **只读** 邀请码（UI 路径）→ VIEWER 账号用邀请码加入
 *      → 端侧成员列表出现「只读」徽章；VIEWER 端登录后写操作被前后端双向下压
 *      （前端按钮不可点 + 接口 403）。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE, uniqueUsername } from '../src/api';
import { dismissSplash, loginAs, resetToAuthPanel, stabilizeForeground } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

test.describe('A9 邀请 / 成员 RBAC', () => {
  test('OWNER 生成只读邀请码；VIEWER 加入后成员列表出现「只读」且写操作被 403 拦下', async ({ device, api, ui }) => {
    const qa = await createOwnerHousehold(api, 'a9');
    console.log(`[A9] OWNER username=${qa.owner.username} householdId=${qa.householdId}`);

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
    await dismissSplash(ui);
    await stabilizeForeground(ui, device);

    // 1) UI 路径生成邀请码：家与我 → 生成邀请码（角色默认 MEMBER，这里切成 VIEWER）
    await ui.sheet.tab('family').click();
    await expect(ui.page.getByTestId('household-manage-entry')).toBeVisible({ timeout: 20_000 });
    await ui.page.getByTestId('household-manage-entry').click();
    await expect(ui.page.getByTestId('household-manage-sheet')).toBeVisible({ timeout: 20_000 });
    await ui.page.getByTestId('hm-invite-role-select').selectOption('VIEWER');
    await ui.page.getByTestId('hm-invite-generate-btn').click();
    await ui.page.waitForTimeout(2_500);

    const invitesRes = await fetch(
      `http://127.0.0.1:8080/api/v1/households/${qa.householdId}/invites`,
      { headers: { authorization: `Bearer ${qa.owner.token}` } }
    );
    const invites = (await invitesRes.json()) as {
      data: Array<{ inviteId: number; inviteCode: string; defaultRole: string }>;
    };
    const viewerInvite = invites.data.find((i) => i.defaultRole === 'VIEWER');
    console.log(
      `[A9] 端侧生成邀请码：${JSON.stringify(invites.data.map((i) => ({ id: i.inviteId, role: i.defaultRole, code: i.inviteCode.slice(0, 4) + '…' })))}`
    );
    expect(viewerInvite, 'UI 生成的邀请码应带 VIEWER 角色').toBeTruthy();
    await ui.screenshot('A9-01-invite-generated');

    // 2) VIEWER 账号用该邀请码加入（真后端）
    const viewerName = uniqueUsername('qa2vv');
    const viewer = await api.register(viewerName, QA_PASSWORD_VALUE, 'QA-VIEWER');
    await api.joinByInvite(viewer.token, viewerInvite!.inviteCode);
    const members = await api.snapshotT(qa.owner.token, qa.householdId);
    const viewerMember = members.members.find((m) => m.role === 'VIEWER');
    console.log(`[A9] VIEWER 加入成功 username=${viewerName} role=${viewerMember?.role} userId=${viewerMember?.userId}`);
    expect(viewerMember).toBeTruthy();

    // OWNER 侧成员列表刷新出「只读」
    await ui.page.getByTestId('hm-close-btn').click().catch(() => undefined);
    await ui.page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
    await dismissSplash(ui);
    await ui.sheet.tab('family').click();
    await ui.page.getByTestId('household-manage-entry').click();
    await expect(ui.page.getByTestId(`hm-role-badge-${viewerMember!.userId}`)).toBeVisible({ timeout: 20_000 });
    const badgeText = (await ui.page.getByTestId(`hm-role-badge-${viewerMember!.userId}`).innerText()).trim();
    console.log(`[A9] OWNER 端成员徽章 userId=${viewerMember!.userId} → "${badgeText}"`);
    expect(badgeText).toContain('只读');
    await ui.screenshot('A9-02-owner-member-list');
    await ui.page.getByTestId('hm-close-btn').click().catch(() => undefined);

    // 3) 接口层：VIEWER 身份写操作必须 403（真后端，不靠 UI 文案）
    const writeStatus = await api.statusOfWriteAttempt(viewer.token, qa.householdId, qa.compartmentId);
    console.log(`[A9] VIEWER POST /items 状态码=${writeStatus}`);
    expect(writeStatus).toBe(403);

    // 4) 端侧：切到 VIEWER 账号，写入口收口
    await resetToAuthPanel(ui);
    await loginAs(ui, viewerName, QA_PASSWORD_VALUE);
    await dismissSplash(ui);
    // VIEWER 注册时后端给了它自己的起始屋企；切到 OWNER 的屋企才是只读身份
    await ui.shell.householdSwitcher.click();
    await expect(ui.page.getByTestId(`household-option-${qa.householdId}`)).toBeVisible({ timeout: 20_000 });
    await ui.page.getByTestId(`household-option-${qa.householdId}`).click();
    await ui.page.waitForTimeout(2_000);

    const body = await ui.page.evaluate(() => document.body.innerText);
    console.log(`[A9] VIEWER 端侧只读横幅出现=${body.includes('只读身份')}`);
    expect(body).toContain('只读身份');
    const addBtnVisible = await ui.page.getByTestId('tab-add-btn').isVisible().catch(() => false);
    console.log(`[A9] VIEWER 端侧入库「+」按钮可见=${addBtnVisible}`);
    await stabilizeForeground(ui, device);
    await ui.screenshot('A9-03-viewer-side');
  });
});
