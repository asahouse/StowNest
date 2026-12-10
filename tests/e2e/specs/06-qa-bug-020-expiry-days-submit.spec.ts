import { expect, test, type Page } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';

/**
 * QA-BUG-020 正向回归守卫（阶段二 PR-A2 复验翻转）
 *
 * 历史缺陷：`PhotoScanModal.vue` 把 `expireDays` 声明为 `ref<string>('')`，模板却是
 * `<input v-model="expireDays" type="number">`；Vue 3 对 `type="number"` 的 v-model 默认应用
 * `.number` 修饰符，真实浏览器里输入后 `expireDays.value` 变为 number，
 * `submitForm()` 内 `expireDays.value.trim()` 抛 `TypeError: ...trim is not a function`，
 * 弹窗不关闭、物品不入库。vitest（happy-dom）不做数值转换，故单测恰好掩盖该缺陷。
 *
 * 基线 `f7ae0db`（含修复 `5b57e91`：`ref<string | number | null>` + `parseExpireDays()`）实测
 * 原 `test.fail()` 守卫在 5 个视口全部 "Expected to fail, but passed." 变红，证明修复已生效，
 * 故本文件按设计翻转为正向回归断言：
 *   1) 正整数天数 → 提交成功入库；
 *   2) 不填（空值）→ 提交成功，expireDays 缺省为空；
 *   3) 非法输入 0 / 负数 → 不抛 TypeError（被原生 min 校验拦截），修正后可继续提交；
 *   4) 非数字 → 浏览器将 type="number" 视为空值，提交报文 expireDays 为 null；
 *   5) 在线模式抓取真实提交报文，断言 expireDays 落库为 number 而非 string。
 *
 * 变红证据见 `docs/qa/05-stage2-pr-a2-acceptance-report.md`（第 2 节）。
 */

const MOCK_SNAPSHOT = {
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
          subtitle: 'QA-BUG-020 回归',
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
};

/** 离线 / mock 模式：health 探活失败，前端退回本地 mock 数据 */
async function prepareOffline(page: Page): Promise<void> {
  await page.route('**/api/v1/health', (route) => route.abort('failed'));
}

/** 在线模式：mock 登录与快照，并捕获 POST /households/{id}/items 的真实报文 */
async function prepareOnline(page: Page, captured: Array<Record<string, unknown>>): Promise<void> {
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
          token: 'qa-bug-020-token',
          userId: 1,
          username: 'demo',
          nickname: '我',
          avatarBg: '#BA532E',
          deviceType: 'WEB',
          defaultHouseholdId: 1001,
          households: [{ householdId: 1001, name: '我的屋企', role: 'OWNER', snapshotVersion: 1 }]
        }
      })
    })
  );
  await page.route('**/api/v1/households/1001/snapshot', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'OK', message: 'success', data: MOCK_SNAPSHOT })
    })
  );
  await page.route('**/api/v1/households/1001/events', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'event: connected\ndata: {"householdId":1001}\n\n'
    })
  );
  await page.route('**/api/v1/households/1001/items', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback();
      return;
    }
    captured.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'OK',
        message: 'success',
        data: { item: { id: '9001', version: 1 }, snapshotVersion: 2 }
      })
    });
  });
}

async function openModalAndFill(page: Page, name: string, expireDays?: string): Promise<BottomSheetPage> {
  const shell = new SpaceShellPage(page);
  const sheet = new BottomSheetPage(page);
  await shell.gotoHome();
  await shell.dismissSplashIfVisible();
  await sheet.openPhotoScanModal();
  await sheet.itemNameInput.fill(name);
  if (expireDays !== undefined) {
    await sheet.expireDaysInput.fill(expireDays);
  }
  return sheet;
}

test.describe('QA-BUG-020 正向回归 · 手动填写距过期天数后入库', () => {
  test('正整数天数 20 → 提交成功、弹窗关闭、物品入清单且零页面异常', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await prepareOffline(page);
    const sheet = await openModalAndFill(page, 'QA-BUG-020 临期物品', '20');
    await sheet.submitItemBtn.click();

    await expect(sheet.photoScanModal).toBeHidden({ timeout: 5000 });
    await expect(sheet.sheet).toContainText('QA-BUG-020 临期物品');
    // 回归核心：修复前这里必有 `expireDays.value.trim is not a function`
    expect(pageErrors).toEqual([]);
  });

  test('不填过期天数（空值）→ 提交成功，允许 expireDays 缺省', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await prepareOffline(page);
    const sheet = await openModalAndFill(page, 'QA-BUG-020 无过期物品');
    await expect(sheet.expireDaysInput).toHaveValue('');
    await sheet.submitItemBtn.click();

    await expect(sheet.photoScanModal).toBeHidden({ timeout: 5000 });
    await expect(sheet.sheet).toContainText('QA-BUG-020 无过期物品');
    expect(pageErrors).toEqual([]);
  });

  test('非法输入 0 / 负数 → 不抛 TypeError（原生 min 校验拦截），修正后可继续提交', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await prepareOffline(page);
    const sheet = await openModalAndFill(page, 'QA-BUG-020 非法边界', '0');

    // 0 违反 min="1"：原生约束校验拦截提交，弹窗保持打开且不抛异常
    await sheet.submitItemBtn.click();
    await expect(sheet.photoScanModal).toBeVisible();
    expect(await sheet.expireDaysInput.evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(false);
    expect(pageErrors).toEqual([]);

    // 负数同样被拦截
    await sheet.expireDaysInput.fill('-5');
    await sheet.submitItemBtn.click();
    await expect(sheet.photoScanModal).toBeVisible();
    expect(await sheet.expireDaysInput.evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(false);
    expect(pageErrors).toEqual([]);

    // 改为合法正整数后可正常入库（说明守卫只拦非法值，不阻断主流程）
    await sheet.expireDaysInput.fill('7');
    await sheet.submitItemBtn.click();
    await expect(sheet.photoScanModal).toBeHidden({ timeout: 5000 });
    await expect(sheet.sheet).toContainText('QA-BUG-020 非法边界');
    expect(pageErrors).toEqual([]);
  });

  test('非数字输入 → 浏览器归零为 type="number" 空值，提交仍成功', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await prepareOffline(page);
    const sheet = await openModalAndFill(page, 'QA-BUG-020 非数字输入');
    // type="number" 输入非数字字符时浏览器不会保留该值
    await sheet.expireDaysInput.pressSequentially('abc');
    expect(await sheet.expireDaysInput.inputValue()).toBe('');
    await sheet.submitItemBtn.click();

    await expect(sheet.photoScanModal).toBeHidden({ timeout: 5000 });
    await expect(sheet.sheet).toContainText('QA-BUG-020 非数字输入');
    expect(pageErrors).toEqual([]);
  });

  test('在线模式提交报文 expireDays 为 number 20（非字符串），不含 trim 崩溃痕迹', async ({ page }) => {
    const captured: Array<Record<string, unknown>> = [];
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await prepareOnline(page, captured);
    const sheet = await openModalAndFill(page, 'QA-BUG-020 在线报文', '20');
    await sheet.submitItemBtn.click();

    await expect(sheet.photoScanModal).toBeHidden({ timeout: 5000 });
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      name: 'QA-BUG-020 在线报文',
      category: '日用',
      expireDays: 20,
      seasonal: false
    });
    expect(typeof captured[0].expireDays).toBe('number');
    expect(pageErrors).toEqual([]);
  });

  test('在线模式不填过期天数 → 报文 expireDays 为 null', async ({ page }) => {
    const captured: Array<Record<string, unknown>> = [];
    await prepareOnline(page, captured);
    const sheet = await openModalAndFill(page, 'QA-BUG-020 在线空值');
    await sheet.submitItemBtn.click();

    await expect(sheet.photoScanModal).toBeHidden({ timeout: 5000 });
    expect(captured).toHaveLength(1);
    expect(captured[0].expireDays).toBeNull();
  });
});
