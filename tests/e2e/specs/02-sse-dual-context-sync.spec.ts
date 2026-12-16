import { expect, test } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';

test.describe('SSE Dual-Context Real-Time Sync & Household Isolation', () => {
  test('syncs item take/return between demo and mom in 1001 while isolating dad in 1002', async ({ browser, request }) => {
    const baseURL = process.env.STOWNEST_E2E_URL ?? 'http://localhost:5173';
    const healthOk = await request
      .get(`${baseURL}/api/v1/health`)
      .then((res) => res.ok())
      .catch(() => false);
    test.skip(!healthOk, 'Live backend /api/v1/health is offline; skipping full-stack SSE dual-context test');

    const ctxDemo = await browser.newContext();
    const ctxMom = await browser.newContext();
    const ctxDadIsolated = await browser.newContext();

    try {
      const pageDemo = await ctxDemo.newPage();
      const pageMom = await ctxMom.newPage();
      const pageDad = await ctxDadIsolated.newPage();

      const shellDemo = new SpaceShellPage(pageDemo);
      const shellMom = new SpaceShellPage(pageMom);
      const shellDad = new SpaceShellPage(pageDad);

      const sheetDemo = new BottomSheetPage(pageDemo);
      const sheetMom = new BottomSheetPage(pageMom);
      const sheetDad = new BottomSheetPage(pageDad);

      await Promise.all([shellDemo.gotoHome(), shellMom.gotoHome(), shellDad.gotoHome()]);
      await Promise.all([
        shellDemo.dismissSplashIfVisible(),
        shellMom.dismissSplashIfVisible(),
        shellDad.dismissSplashIfVisible()
      ]);

      // Switch ctxMom to mom in household 1001
      await sheetMom.tab('family').click();
      await sheetMom.accountSwitch('mom').click();
      await expect(sheetMom.sheet).toContainText('当前账号：妈妈 (mom)', { timeout: 15_000 });

      // Switch ctxDadIsolated to dad in household 1002 (Parents' home)
      await sheetDad.tab('family').click();
      await sheetDad.accountSwitch('dad').click();
      // 等账号切换真正完成（login/快照/SSE 重挂）再切屋企，否则并发的 applyAuthSession 会把
      // activeHouseholdId 写回 dad 默认屋企 1001，导致 dad 误收 1001 SSE/残留旧 DOM（B3 实测）。
      await expect(sheetDad.sheet).toContainText('当前账号：爸爸 (dad)', { timeout: 15_000 });
      await expect(pageDad.locator('text=实时同步中')).toBeVisible({ timeout: 15_000 });
      await shellDad.householdSwitcher.click();
      await expect(shellDad.householdOption(1002, '父母家')).toBeVisible({ timeout: 10_000 });
      await shellDad.householdOption(1002, '父母家').click();
      await expect(shellDad.householdSwitcher).toContainText('父母家', { timeout: 15_000 });
      await expect(sheetDad.sheet).toContainText('在本屋企身份', { timeout: 15_000 });

      // Ensure mom is focused on medicine drawer in 1001
      await sheetMom.tab('space').click();
      await sheetMom.furnitureCard('药箱').click();

      // Demo focuses medicine drawer and takes Ibuprofen
      await sheetDemo.furnitureCard('药箱').click();
      await sheetDemo.itemTakeBtn('1', '布洛芬缓释胶囊').click();

      // Mom receives SSE sync toast and sees updated button state without refresh
      await expect(pageMom.locator('text=实时同步')).toBeVisible({ timeout: 5_000 });
      await expect(sheetMom.itemTakeBtn('1', '布洛芬缓释胶囊')).toContainText('放回');

      // Dad in 1002 must NOT receive household 1001 sync toast
      await expect(pageDad.locator('text=布洛芬缓释胶囊')).toHaveCount(0);

      // Cleanup: Mom returns the item so Demo recovers
      await sheetMom.itemTakeBtn('1', '布洛芬缓释胶囊').click();
      await expect(sheetDemo.itemTakeBtn('1', '布洛芬缓释胶囊')).toContainText('拿走', { timeout: 5_000 });
    } finally {
      await Promise.all([ctxDemo.close(), ctxMom.close(), ctxDadIsolated.close()]);
    }
  });
});
