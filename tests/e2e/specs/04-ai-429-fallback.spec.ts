import { expect, test } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';

const MOCK_SNAPSHOT_1001 = {
  code: 'OK',
  message: 'success',
  timestamp: '2026-12-09T08:00:00Z',
  data: {
    householdId: 1001,
    name: '我的屋企',
    myRole: 'OWNER',
    snapshotVersion: 12,
    members: [
      { userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role: 'OWNER' }
    ],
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
  }
};

test.describe('AI Photo Scan 429 Rate-Limit Fallback (BA v1.1 AC-3.4)', () => {
  test('does not crash and preserves manual entry path when /ai/photo-scan returns HTTP 429', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/v1/health', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: 'OK', message: 'success', data: { service: 'stownest-api', status: 'UP' } }) })
    );
    await page.route('**/api/v1/auth/login', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'OK',
          message: 'success',
          data: {
            token: 'e2e-token',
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
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_SNAPSHOT_1001) })
    );
    await page.route('**/api/v1/households/1001/events', (route) =>
      route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: connected\ndata: {"householdId":1001}\n\n' })
    );
    await page.route('**/api/v1/households/1001/ai/photo-scan', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: { 'Retry-After': '30' },
        body: JSON.stringify({
          code: 'RATE_LIMITED',
          message: '拍得太快啦，AI 正在稍作休息（每分钟限 10 次），请直接手动录入'
        })
      })
    );
    await page.route('**/api/v1/households/1001/items', async (route) => {
      if (route.request().method() === 'POST') {
        const created = {
          id: '999',
          householdId: 1001,
          compartmentId: '10003',
          name: '手动入库创可贴',
          category: '药品',
          icon: 'bandage',
          quantity: 1,
          expireAt: '2027-01-20',
          seasonal: false,
          takenByName: null,
          updatedByName: '我',
          version: 1
        };
        MOCK_SNAPSHOT_1001.data.items.unshift(created);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'OK',
            message: 'success',
            data: { item: created, snapshotVersion: 13, actorName: '我', summary: '手动入库' }
          })
        });
        return;
      }
      await route.continue();
    });

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();

    await sheet.openPhotoScanModal();
    await sheet.aiCaptureBtn.click();

    // Modal must stay open and responsive after 429
    await expect(sheet.photoScanModal).toBeVisible();
    await sheet.itemNameInput.fill('手动入库创可贴');
    // 注：此处不填写「距过期天数」——该路径存在 QA-BUG-020（见 06-qa-bug-020 回归守卫剧本）
    await sheet.submitItemBtn.click();

    await expect(sheet.photoScanModal).toBeHidden();
    await expect(sheet.sheet).toContainText('手动入库创可贴');
    expect(pageErrors).toEqual([]);
  });
});
