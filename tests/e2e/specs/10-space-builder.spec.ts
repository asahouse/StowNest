import { expect, test, type Page } from '@playwright/test';
import { SpaceShellPage } from '../pages/SpaceShellPage';

/**
 * Phase B-2「搭空间」（SpaceBuilder）E2E：入口步映射、权限只读、Step 1 手柄/预设/下一步落库、
 * Step 2 六款托盤、Step 3 完成引导同帧切换任务层、一次性 coach。
 *
 * 与 A 组浮层矩阵同一策略：后端全部 `page.route` 打桩，登录走真实 AuthPanel 路径；
 * 固定在 android-standard（412×915）上跑，避免 5 档重复导致的端侧耗时。
 */
test.use({ viewport: { width: 412, height: 915 } });

test.beforeEach(({}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'android-standard',
    '搭空间 E2E 固定在 android-standard project 上跑（与 09 矩阵同一口径）'
  );
});

interface BackendState {
  snapshot: {
    householdId: number;
    name: string;
    myRole: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
    snapshotVersion: number;
    members: Array<{ userId: number; name: string; initials: string; avatarBg: string; role: string }>;
    rooms: Array<Record<string, unknown>>;
    items: Array<Record<string, unknown>>;
    logs: Array<Record<string, unknown>>;
  };
  roomPosts: Array<Record<string, unknown>>;
  furniturePosts: Array<Record<string, unknown>>;
}

const json = (data: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ code: 'OK', message: 'success', data })
});

async function installBuilderBackend(page: Page, state: BackendState): Promise<void> {
  await page.route('**/api/v1/health', (route) =>
    route.fulfill(json({ service: 'stownest-api', status: 'UP' }))
  );
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill(
      json({
        token: 'builder-token',
        userId: 1,
        username: 'demo',
        nickname: '我',
        avatarBg: '#BA532E',
        deviceType: 'WEB',
        defaultHouseholdId: 1001,
        households: [
          {
            householdId: 1001,
            name: '我的屋企',
            role: state.snapshot.myRole,
            snapshotVersion: state.snapshot.snapshotVersion
          }
        ]
      })
    )
  );
  await page.route('**/api/v1/households/1001/snapshot', (route) => route.fulfill(json(state.snapshot)));
  await page.route('**/api/v1/households/1001/events', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'event: connected\ndata: {"householdId":1001,"heartbeatMs":25000}\n\n'
    })
  );
  await page.route('**/api/v1/households/1001/ai/quota', (route) =>
    route.fulfill(json({ dailyLimit: 100, dailyRemaining: 100 }))
  );
  // POST /rooms：落库到桩快照，供后续 refresh 回读
  await page.route('**/api/v1/households/1001/rooms', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fulfill(json({ snapshotVersion: state.snapshot.snapshotVersion }));
      return;
    }
    const body = route.request().postDataJSON() as {
      name: string;
      widthM: number;
      depthM: number;
    };
    state.roomPosts.push(body);
    state.snapshot.rooms.push({
      id: '900',
      name: body.name,
      areaSqm: Math.round(body.widthM * body.depthM * 100) / 100,
      sortOrder: 0,
      size: { w: body.widthM, d: body.depthM },
      furnitures: []
    });
    await route.fulfill(json({ id: '900', name: body.name }));
  });
  // POST /rooms/900/furnitures
  await page.route('**/api/v1/households/1001/rooms/900/furnitures', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fulfill(json({ snapshotVersion: state.snapshot.snapshotVersion }));
      return;
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.furniturePosts.push(body);
    const room = state.snapshot.rooms[0];
    (room.furnitures as Array<Record<string, unknown>>).push({
      id: '901',
      roomId: '900',
      name: body.name,
      shortName: body.shortName ?? body.name,
      subtitle: '自定义储物柜体',
      templateType: body.templateType,
      pos: body.pos,
      size: body.size,
      rotationY: body.rotationY ?? 0,
      sharedMemberIds: [1],
      compartments: [
        {
          id: '910',
          furnitureId: '901',
          parentId: null,
          name: '默认储物格',
          kind: 'drawer',
          localOffset: [0, 0, 0],
          size: [1.2, 0.4, 0.6],
          slideDir: [0, 0, 0.45]
        }
      ]
    });
    await route.fulfill(json({ id: '901', name: body.name }));
  });
  // 其它写接口（家具/收纳格的 PATCH/DELETE）统一返回成功，避免 404 干扰断言
  await page.route('**/api/v1/households/1001/furnitures/**', (route) =>
    route.fulfill(json({ id: '901', name: '多层抽屉柜' }))
  );
  await page.route('**/api/v1/households/1001/compartments/**', (route) =>
    route.fulfill(json({ id: '910', name: '默认储物格' }))
  );
}

function baseMember(role: BackendState['snapshot']['myRole']) {
  return [{ userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role }];
}

async function boot(page: Page): Promise<SpaceShellPage> {
  const shell = new SpaceShellPage(page);
  await page.goto('/');
  await shell.dismissSplashIfVisible();
  await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
  return shell;
}

test.describe('搭空间 · Phase B-2', () => {
  test('E0-B → Step 1 手柄 4+4 / 预设不写库 / 下一步 POST 房间 → Step 2 六款托盤 → Step 3 完成引导同帧切层', async ({
    page
  }) => {
    const state: BackendState = {
      snapshot: {
        householdId: 1001,
        name: '我的屋企',
        myRole: 'OWNER',
        snapshotVersion: 1,
        members: baseMember('OWNER'),
        rooms: [],
        items: [],
        logs: []
      },
      roomPosts: [],
      furniturePosts: []
    };
    await installBuilderBackend(page, state);
    await boot(page);

    // E0-B 空态卡（3D 视口内）+ 一次性 coach（不自动弹任务层）
    await expect(page.locator('[data-testid="empty-household-no-room"]')).toBeVisible();
    await expect(page.locator('[data-testid="space-builder-start"]')).toBeVisible();
    await expect(page.locator('[data-testid="space-builder-coach"]')).toBeVisible();
    await expect(page.locator('[data-overlay-task]')).toHaveCount(0);
    await expect(page.locator('[data-testid="builder-load-demo"]')).toBeVisible();

    await page.locator('[data-testid="space-builder-start"]').click();
    const overlay = page.locator('[data-overlay-task="spaceEdit"]');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('data-builder-step', '1');

    // 4 角点 + 4 墙边手柄，命中盒 ≥44dp
    const corners = page.locator('[data-room-handle="corner"]');
    const edges = page.locator('[data-room-handle="edge"]');
    await expect(corners).toHaveCount(4);
    await expect(edges).toHaveCount(4);
    for (const locator of [corners, edges]) {
      for (let i = 0; i < 4; i += 1) {
        const box = await locator.nth(i).boundingBox();
        expect(box, '房间手柄必须有可测量命中盒').not.toBeNull();
        expect(box!.width).toBeGreaterThanOrEqual(43.5);
        expect(box!.height).toBeGreaterThanOrEqual(43.5);
      }
    }

    // 点房型预设：只改草稿（标尺同帧更新、名称变主卧），不发写请求
    await page.locator('[data-testid="builder-preset-master"]').click();
    await expect(page.locator('[data-testid="room-ruler"]')).toHaveText(
      '4.20 m × 3.60 m · 15.12 ㎡'
    );
    await expect(page.locator('[data-testid="room-ruler-3d"]')).toHaveText(
      '4.20 m × 3.60 m · 15.12 ㎡'
    );
    await expect(page.locator('[data-testid="builder-room-name"]')).toHaveValue('主卧');
    expect(state.roomPosts).toHaveLength(0);

    // 下一步才 POST 房间
    await page.locator('[data-testid="builder-step1-next"]').click();
    await expect(overlay).toHaveAttribute('data-builder-step', '2');
    expect(state.roomPosts).toHaveLength(1);
    expect(state.roomPosts[0]).toMatchObject({ name: '主卧', widthM: 4.2, depthM: 3.6 });

    // Step 2：6 款现有模板（不含 P1 三款）
    await expect(page.locator('[data-testid="builder-furniture-tray"]')).toBeVisible();
    await expect(page.locator('[data-testid^="builder-template-"]')).toHaveCount(6);
    const trayText = await page.locator('[data-testid="builder-furniture-tray"]').innerText();
    expect(trayText).toContain('高身立柜');
    expect(trayText).toContain('墙面吊柜');
    expect(trayText).not.toContain('冰箱');
    expect(trayText).not.toContain('置物架');
    expect(trayText).not.toContain('叠放箱');

    await page.locator('[data-testid="builder-template-drawer_unit"]').click();
    await expect(page.locator('[data-testid="builder-furniture-actions"]')).toBeVisible({
      timeout: 10_000
    });
    await expect(page.locator('[data-testid="builder-furniture-row-901"]')).toHaveAttribute(
      'data-selected',
      'true'
    );
    expect(state.furniturePosts).toHaveLength(1);

    // 进入 Step 3 → 完成引导
    await page.locator('[data-testid="builder-step2-next"]').click();
    await expect(overlay).toHaveAttribute('data-builder-step', '3');
    await expect(page.locator('[data-testid="builder-compartment-row-910"]')).toBeVisible();
    await expect(page.locator('[data-testid="builder-complete"]')).toBeEnabled();
    await page.locator('[data-testid="builder-complete"]').click();
    await expect(page.locator('[data-testid="builder-complete-card"]')).toBeVisible();
    await expect(page.locator('[data-testid="builder-put-first-item"]')).toBeVisible();
    await expect(page.locator('[data-testid="builder-photo-ingest"]')).toBeVisible();

    // 主 CTA：同帧切换任务层（spaceEdit 消失，新任务层出现）
    await page.locator('[data-testid="builder-put-first-item"]').click();
    await expect(page.locator('[data-overlay-task="spaceEdit"]')).toHaveCount(0);
    await expect(page.locator('[data-overlay-task="bulkImport"]')).toBeVisible();
  });

  test('E0-C 房间无家具：CTA 进 Step 2；coach 关闭写本地标记且 CTA 仍可点', async ({ page }) => {
    const state: BackendState = {
      snapshot: {
        householdId: 1001,
        name: '我的屋企',
        myRole: 'OWNER',
        snapshotVersion: 1,
        members: baseMember('OWNER'),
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
      },
      roomPosts: [],
      furniturePosts: []
    };
    await installBuilderBackend(page, state);
    await boot(page);

    // 旧静态文案「这间屋企还空着」已移除，替换为可点主 CTA
    await expect(page.getByText('这间屋企还空着')).toHaveCount(0);
    await expect(page.locator('[data-testid="empty-room-no-furniture"]')).toBeVisible();
    await expect(page.locator('[data-testid="space-builder-start"]')).toBeVisible();
    await expect(page.locator('[data-testid="space-builder-coach"]')).toBeVisible();
    await expect(page.locator('[data-overlay-task]')).toHaveCount(0);

    await page.locator('[data-testid="space-builder-coach-dismiss"]').click();
    await expect(page.locator('[data-testid="space-builder-coach"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="space-builder-start"]')).toBeVisible();
    const stored = await page.evaluate(() => localStorage.getItem('spaceBuilderCoachDismissed'));
    expect(stored ?? '').toContain('1001:1');

    await page.locator('[data-testid="space-builder-start"]').click();
    const overlay = page.locator('[data-overlay-task="spaceEdit"]');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('data-builder-step', '2');
    await expect(page.locator('[data-testid^="builder-template-"]')).toHaveCount(6);
  });

  test('MEMBER/VIEWER 只读：空态 CTA 原生 disabled + aria-disabled + 中文提示，顶栏入口不渲染', async ({
    page
  }) => {
    const state: BackendState = {
      snapshot: {
        householdId: 1001,
        name: '我的屋企',
        myRole: 'MEMBER',
        snapshotVersion: 1,
        members: baseMember('MEMBER'),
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
      },
      roomPosts: [],
      furniturePosts: []
    };
    await installBuilderBackend(page, state);
    await boot(page);

    const cta = page.locator('[data-testid="space-builder-start"]');
    await expect(cta).toBeVisible();
    await expect(cta).toBeDisabled();
    await expect(cta).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByText('请联系主理人或管理员搭建空间').first()).toBeVisible();
    await expect(page.locator('[data-testid="space-builder-coach"]')).toHaveCount(0);

    await page.locator('[data-testid="alert-toggle-btn"]').click();
    await expect(page.locator('[data-testid="space-edit-entry"]')).toHaveCount(0);
    await expect(page.locator('[data-overlay-task="spaceEdit"]')).toHaveCount(0);
  });

  test('离线：空态 CTA 原生 disabled，不发写请求', async ({ page }) => {
    const state: BackendState = {
      snapshot: {
        householdId: 1001,
        name: '我的屋企',
        myRole: 'OWNER',
        snapshotVersion: 1,
        members: baseMember('OWNER'),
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
      },
      roomPosts: [],
      furniturePosts: []
    };
    await installBuilderBackend(page, state);
    const shell = new SpaceShellPage(page);
    await page.goto('/?state=offline');
    await shell.dismissSplashIfVisible();
    await expect(shell.canvas).toBeVisible({ timeout: 20_000 });

    const cta = page.locator('[data-testid="space-builder-start"]');
    await expect(cta).toBeVisible();
    await expect(cta).toBeDisabled();
    await expect(cta).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('[data-overlay-task="spaceEdit"]')).toHaveCount(0);
    expect(state.roomPosts).toHaveLength(0);
    expect(state.furniturePosts).toHaveLength(0);
  });

  test('360dp：coach 关闭按钮与 E0-B 空态卡 6 组合避让（不相交 + 命中自身 + ≥44dp）', async ({ page }) => {
    const state: BackendState = {
      snapshot: {
        householdId: 1001,
        name: '我的屋企',
        myRole: 'OWNER',
        snapshotVersion: 1,
        members: baseMember('OWNER'),
        rooms: [],
        items: [],
        logs: []
      },
      roomPosts: [],
      furniturePosts: []
    };
    await installBuilderBackend(page, state);
    const shell = new SpaceShellPage(page);
    await page.goto('/');
    await shell.dismissSplashIfVisible();
    await expect(shell.canvas).toBeVisible({ timeout: 20_000 });

    const dismiss = page.locator('[data-testid="space-builder-coach-dismiss"]');
    const card = page.locator('[data-testid="empty-household-no-room"]');
    await expect(card).toBeVisible();
    await expect(dismiss).toBeVisible();

    for (const vp of [
      { width: 360, height: 640 },
      { width: 360, height: 800 }
    ]) {
      for (const fs of [100, 115, 130]) {
        await page.setViewportSize(vp);
        await page.evaluate((scale) => {
          document.documentElement.dataset.fsScale = String(scale);
          window.dispatchEvent(new Event('resize'));
        }, fs);
        await page.waitForTimeout(120);
        const db = await dismiss.boundingBox();
        const cb = await card.boundingBox();
        expect(db, 'dismiss 必须有可见盒').not.toBeNull();
        expect(cb, '空态卡必须有可见盒').not.toBeNull();
        const ix = Math.max(0, Math.min(db!.x + db!.width, cb!.x + cb!.width) - Math.max(db!.x, cb!.x));
        const iy = Math.max(0, Math.min(db!.y + db!.height, cb!.y + cb!.height) - Math.max(db!.y, cb!.y));
        expect(Math.round(ix * iy), `${vp.width}x${vp.height}@${fs}% dismiss 与空态卡相交面积`).toBe(0);
        expect(db!.width).toBeGreaterThanOrEqual(43.5);
        expect(db!.height).toBeGreaterThanOrEqual(43.5);
        const hitsSelf = await page.evaluate(
          ({ x, y }) => {
            const el = document.elementFromPoint(x, y);
            return Boolean(el && el.closest('[data-testid="space-builder-coach-dismiss"]'));
          },
          { x: db!.x + db!.width / 2, y: db!.y + db!.height / 2 }
        );
        expect(hitsSelf, `${vp.width}x${vp.height}@${fs}% dismiss 中心必须命中自身`).toBe(true);
        const sheetBox = await page.locator('[data-testid="bottom-sheet"]').boundingBox();
        expect(sheetBox).not.toBeNull();
        expect(cb!.y + cb!.height).toBeLessThanOrEqual(sheetBox!.y + 0.5);
      }
    }
  });
});
