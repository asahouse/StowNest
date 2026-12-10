import { expect, test, type Page } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';

/**
 * Lane D (Item #11) 与 PO 冻结视觉门禁剧本：
 * - 覆盖两档审签分辨率：390x844 (android-golden) 与 1440x900 (desktop-preview)；
 * - 统一采用 animations: 'disabled' 冻结 CSS 呼吸/进度动画 + 500ms Dirty-Flag 停帧等待；
 * - 覆盖 5 张核心 Golden Screenshots + 4 张补充状态规范截图。
 */
const GOLDEN_VIEWPORTS = new Set(['android-golden', 'desktop-preview']);

async function setupMockedOnlineSnapshot(
  page: Page,
  snapshotOverride: Record<string, unknown>
): Promise<void> {
  await page.route('**/api/v1/health', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'OK', message: 'success', data: { service: 'stownest-api', status: 'UP' } })
    })
  );
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'OK',
        message: 'success',
        data: {
          token: 'golden-token',
          userId: 1,
          username: 'demo',
          nickname: '我',
          avatarBg: '#BA532E',
          deviceType: 'WEB',
          defaultHouseholdId: 1001,
          households: [{ householdId: 1001, name: '我的屋企', role: 'OWNER', snapshotVersion: 12 }]
        }
      })
    })
  );
  await page.route('**/api/v1/households/1001/snapshot', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'OK', message: 'success', data: snapshotOverride })
    })
  );
  await page.route('**/api/v1/households/1001/events', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'event: connected\ndata: {"householdId":1001}\n\n'
    })
  );
}

test.describe('Lane D Visual QA & Golden Screenshots Gate', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(
      !GOLDEN_VIEWPORTS.has(testInfo.project.name),
      'Golden screenshot gates run specifically on android-golden (390x844) and desktop-preview (1440x900)'
    );
  });

  test('Core 5 Golden Screenshots (01-splash ~ 05-photo-scan-modal)', async ({ page }) => {
    await page.route('**/api/v1/health', (route) => route.abort('failed'));
    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);

    await shell.gotoHome();
    await shell.waitForViewportSettled(450);

    // 01: Splash Screen
    await expect(shell.splashOverlay).toBeVisible();
    await expect(page).toHaveScreenshot('01-splash-screen.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015
    });

    // 02: Bedroom Overview + Pins + RoomScrubber
    await shell.dismissSplashIfVisible();
    await shell.waitForViewportSettled(550);
    await expect(page).toHaveScreenshot('02-bedroom-overview.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015
    });

    // 03: Medicine Drawer Focused + Inverted Room Return Label
    await sheet.furnitureCard('药箱').click();
    await shell.waitForViewportSettled(550);
    await expect(page).toHaveScreenshot('03-medicine-focused.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015
    });

    // 04: Expiry Lens + X-Ray Overlay
    await shell.selectLens('expiry');
    await shell.xrayToggleBtn.click();
    await shell.waitForViewportSettled(550);
    await expect(page).toHaveScreenshot('04-expiry-lens-xray.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015
    });

    // 05: AI Photo Scan Modal
    await shell.xrayToggleBtn.click();
    await shell.selectLens('normal');
    await sheet.openPhotoScanModal();
    await shell.waitForViewportSettled(450);
    await expect(page).toHaveScreenshot('05-photo-scan-modal.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015
    });
  });

  test('Supplementary State 06: Empty Room (no furnitures)', async ({ page }) => {
    await setupMockedOnlineSnapshot(page, {
      householdId: 1001,
      name: '我的屋企',
      myRole: 'OWNER',
      snapshotVersion: 1,
      members: [{ userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role: 'OWNER' }],
      rooms: [
        {
          id: '101',
          name: '主卧',
          areaSqm: 14.5,
          sortOrder: 0,
          size: { w: 5.4, d: 4.8 },
          furnitures: []
        }
      ],
      items: [],
      logs: []
    });

    const shell = new SpaceShellPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await shell.waitForViewportSettled(500);

    await expect(page).toHaveScreenshot('06-state-empty-room.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015
    });
  });

  test('Supplementary State 07: Empty Drawer (0 items in focused compartment)', async ({ page }) => {
    await setupMockedOnlineSnapshot(page, {
      householdId: 1001,
      name: '我的屋企',
      myRole: 'OWNER',
      snapshotVersion: 1,
      members: [{ userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role: 'OWNER' }],
      rooms: [
        {
          id: '101',
          name: '主卧',
          areaSqm: 14.5,
          sortOrder: 0,
          size: { w: 5.4, d: 4.8 },
          furnitures: [
            {
              id: '1002',
              roomId: '101',
              name: '衣柜 A · 药箱与日用抽屉',
              shortName: '药箱抽屉',
              subtitle: '空抽屉引导验证',
              templateType: 'drawer_unit',
              pos: [-0.3, 0.65, -1.75],
              size: [1.45, 1.3, 0.72],
              rotationY: 0,
              sharedMemberIds: [1],
              compartments: [
                {
                  id: '10003',
                  furnitureId: '1002',
                  parentId: null,
                  name: '上层常备药格',
                  kind: 'drawer',
                  localOffset: [0, 0.24, 0.02],
                  size: [1.22, 0.36, 0.6],
                  slideDir: [0, 0, 0.52]
                }
              ]
            }
          ]
        }
      ],
      items: [],
      logs: []
    });

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await sheet.furnitureCard('药箱').click();
    await shell.waitForViewportSettled(500);

    await expect(page).toHaveScreenshot('07-state-empty-drawer.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015
    });
  });

  test('Supplementary State 08: Offline Banner & Family View', async ({ page }) => {
    await page.route('**/api/v1/health', (route) => route.abort('failed'));
    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);

    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await sheet.tab('family').click();
    await shell.waitForViewportSettled(450);

    await expect(page).toHaveScreenshot('08-state-offline-banner.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015
    });
  });

  test('Supplementary State 09: VIEWER Read-Only Mode', async ({ page }) => {
    await setupMockedOnlineSnapshot(page, {
      householdId: 1001,
      name: '我的屋企',
      myRole: 'VIEWER',
      snapshotVersion: 12,
      members: [{ userId: 4, name: '访客', initials: '访', avatarBg: '#5A524A', role: 'VIEWER' }],
      rooms: [
        {
          id: '101',
          name: '主卧',
          areaSqm: 14.5,
          sortOrder: 0,
          size: { w: 5.4, d: 4.8 },
          furnitures: [
            {
              id: '1002',
              roomId: '101',
              name: '衣柜 A · 药箱与日用抽屉',
              shortName: '药箱抽屉',
              subtitle: '双层抽屉 · 家庭共享',
              templateType: 'drawer_unit',
              pos: [-0.3, 0.65, -1.75],
              size: [1.45, 1.3, 0.72],
              rotationY: 0,
              sharedMemberIds: [4],
              compartments: [
                {
                  id: '10003',
                  furnitureId: '1002',
                  parentId: null,
                  name: '上层常备药格',
                  kind: 'drawer',
                  localOffset: [0, 0.24, 0.02],
                  size: [1.22, 0.36, 0.6],
                  slideDir: [0, 0, 0.52]
                }
              ]
            }
          ]
        }
      ],
      items: [
        {
          id: '1',
          householdId: 1001,
          compartmentId: '10003',
          name: '布洛芬缓释胶囊',
          category: '药品',
          icon: 'pill',
          quantity: 1,
          expireAt: '2026-12-23',
          seasonal: false,
          takenByName: null,
          updatedByName: '我',
          version: 1
        }
      ],
      logs: []
    });

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await sheet.furnitureCard('药箱').click();
    await shell.waitForViewportSettled(500);

    await expect(page).toHaveScreenshot('09-state-viewer-readonly.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015
    });
  });
});
