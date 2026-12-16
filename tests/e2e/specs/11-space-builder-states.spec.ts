import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { SpaceShellPage } from '../pages/SpaceShellPage';

/**
 * 搭空间 Phase B-3 Web 状态/可用性补测（与 10-space-builder.spec.ts 同口径：page.route 打桩，
 * 固定 android-standard，避免 5 档视口重复耗时）：
 *  - 静态守卫 guard:space-builder（TaskLayer 6 值 / overlay 唯一根 / space-edit-sheet 唯一 / 无散装布尔 / 无「捏空间」/ 6 模板 / layoutSource 三端 / 零 .glb）
 *  - AC-ENT-05：E0-A 无屋企 → Step 0 内联新建屋企（非法名校验 + 成功直达 Step 1）
 *  - AC-ST-03：409 冲突 → 冲突提示条可见、不产生幽灵家具、草稿区仍可操作
 *  - AC-ST-08：WebGL 不可用 → `space-builder-2d-fallback` 可见且面板仍可改尺寸/推进
 *  - AC-ST-06：键盘态 `data-kb="open"` + 48dp KeyboardBar 字段名（保存房间名）
 *  - AC-UX-08：360×640 / 360×800 × 100/115/130% 无横向溢出、overlay 内可点控件 ≥44dp、.text-body 实测 14/16/18
 */
test.use({ viewport: { width: 412, height: 915 } });

test.beforeEach(({}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'android-standard',
    '搭空间状态补测固定在 android-standard project 上跑（与 10-space-builder 同口径）'
  );
});

interface MemberSeed {
  userId: number;
  name: string;
  initials: string;
  avatarBg: string;
  role: string;
}

function baseMember(role: string): MemberSeed[] {
  return [{ userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role }];
}

function snapshotOf(overrides: Record<string, unknown> = {}) {
  return {
    householdId: 1001,
    name: '我的屋企',
    myRole: 'OWNER',
    snapshotVersion: 1,
    members: baseMember('OWNER'),
    rooms: [] as Array<Record<string, unknown>>,
    items: [] as Array<Record<string, unknown>>,
    logs: [] as Array<Record<string, unknown>>,
    ...overrides
  };
}

function json(data: unknown) {
  return { status: 200, contentType: 'application/json', body: JSON.stringify({ code: 'OK', message: 'success', data }) };
}

async function installMocks(
  page: Page,
  options: {
    snapshot: Record<string, unknown>;
    households?: Array<Record<string, unknown>>;
    createHousehold?: (body: { name: string }) => Record<string, unknown>;
    createRoom?: (body: Record<string, unknown>) => Record<string, unknown>;
    createFurniture?: (body: Record<string, unknown>) => { status?: number; body?: unknown } | Record<string, unknown>;
    extraRoutes?: (page: Page) => Promise<void>;
  }
): Promise<{
  roomPosts: Array<Record<string, unknown>>;
  furniturePosts: Array<Record<string, unknown>>;
  householdPosts: Array<Record<string, unknown>>;
  sseRequests: number[];
}> {
  const roomPosts: Array<Record<string, unknown>> = [];
  const furniturePosts: Array<Record<string, unknown>> = [];
  const householdPosts: Array<Record<string, unknown>> = [];
  const sseRequests: number[] = [];
  const households = options.households ?? [
    { householdId: 1001, name: '我的屋企', role: 'OWNER', snapshotVersion: 1 }
  ];
  const defaultHouseholdId = households.length > 0 ? Number(households[0].householdId) : null;

  await page.route('**/api/v1/health', (route) => route.fulfill(json({ service: 'stownest-api', status: 'UP' })));
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill(
      json({
        token: 'builder-token',
        userId: 1,
        username: 'demo',
        nickname: '我',
        avatarBg: '#BA532E',
        deviceType: 'WEB',
        defaultHouseholdId,
        households
      })
    )
  );
  await page.route('**/api/v1/households', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { name: string };
      householdPosts.push(body);
      const created = options.createHousehold?.(body) ?? { householdId: 2002, name: body.name };
      await route.fulfill(json(created));
      return;
    }
    await route.fulfill(json(households));
  });
  await page.route('**/api/v1/households/*/snapshot', (route) =>
    route.fulfill(json(options.snapshot))
  );
  await page.route('**/api/v1/households/*/events', (route) => {
    const match = route.request().url().match(/\/households\/(-?\d+)\/events/);
    const hid = match ? Number(match[1]) : Number.NaN;
    sseRequests.push(hid);
    if (!Number.isInteger(hid) || hid <= 0) {
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'HOUSEHOLD_ACCESS_DENIED', message: '无权访问该屋企' })
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: `event: connected\ndata: {"householdId":${hid},"heartbeatMs":25000}\n\nevent: heartbeat\ndata: {"ts":1}\n\n`
    });
  });
  await page.route('**/api/v1/households/*/ai/quota', (route) =>
    route.fulfill(json({ dailyLimit: 100, dailyRemaining: 100 }))
  );
  await page.route('**/api/v1/households/*/rooms', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fulfill(json({ snapshotVersion: 1 }));
      return;
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    roomPosts.push(body);
    const created = options.createRoom?.(body) ?? { id: '900', name: body.name };
    await route.fulfill(json(created));
  });
  await page.route('**/api/v1/households/*/rooms/*/furnitures', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fulfill(json({ snapshotVersion: 1 }));
      return;
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    furniturePosts.push(body);
    const result = options.createFurniture?.(body) ?? { id: '901', name: body.name };
    if (result && typeof result === 'object' && 'status' in result && typeof (result as { status?: unknown }).status === 'number') {
      await route.fulfill({
        status: (result as { status: number }).status,
        contentType: 'application/json',
        body: JSON.stringify((result as { body: unknown }).body)
      });
      return;
    }
    await route.fulfill(json(result));
  });
  await page.route('**/api/v1/households/*/furnitures/**', (route) =>
    route.fulfill(json({ id: '901', name: '多层抽屉柜' }))
  );
  await page.route('**/api/v1/households/*/compartments/**', (route) =>
    route.fulfill(json({ id: '910', name: '第 1 格' }))
  );
  if (options.extraRoutes) await options.extraRoutes(page);
  return { roomPosts, furniturePosts, householdPosts, sseRequests };
}

async function boot(page: Page): Promise<SpaceShellPage> {
  const shell = new SpaceShellPage(page);
  await page.goto('/');
  await shell.dismissSplashIfVisible();
  await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
  return shell;
}

async function dismissCoach(page: Page): Promise<void> {
  const dismiss = page.getByTestId('space-builder-coach-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
}

test('静态守卫 guard:space-builder（TaskLayer/overlay 唯一根/模板/layoutSource/零 .glb）', () => {
  const out = execFileSync(process.execPath, ['scripts/guard-space-builder.mjs'], {
    cwd: process.cwd(),
    encoding: 'utf8'
  });
  expect(out).toContain('[guard:space-builder] OK');
  expect(out).toContain('overlay-root spaceEdit');
  expect(out).toContain('space-edit-sheet-unique');
  expect(out).toContain('furniture-templates: 6 款');
  expect(out).toContain('layout-source frontend');
  expect(out).toContain('layout-source migration');
  expect(out).toContain('layout-source contract');
});

test('AC-ENT-05 E0-A 无屋企：内联新建屋企（非法名禁用零写请求 → 合法创建直达 Step 1）', async ({ page }) => {
  const created: Array<Record<string, unknown>> = [];
  const state = snapshotOf({ householdId: 2002, name: '新家', rooms: [] });
  const mocks = await installMocks(page, {
    snapshot: state,
    households: [],
    createHousehold: (body) => {
      created.push(body);
      return { householdId: 2002, name: body.name, role: 'OWNER', snapshotVersion: 1 };
    }
  });

  await boot(page);
  await page.waitForTimeout(300);
  expect(mocks.sseRequests, 'E0-A 无屋企态不得请求 /households/0/events').toEqual([]);
  await expect(page.getByTestId('offline-banner')).toHaveCount(0);
  await expect(page.getByTestId('empty-household-card')).toBeVisible();
  const startCta = page.getByTestId('space-builder-start');
  await expect(startCta).toHaveText(/新建屋企并开始搭空间/);
  await expect(startCta).toBeEnabled();
  await expect(page.locator('[data-overlay-task]')).toHaveCount(0);

  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('online'));
  });
  await page.waitForTimeout(200);
  expect(mocks.sseRequests).toEqual([]);
  await expect(page.getByTestId('offline-banner')).toHaveCount(0);
  await expect(startCta).toBeEnabled();

  await startCta.click();
  const overlay = page.locator('[data-overlay-task="spaceEdit"]');
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveAttribute('data-builder-step', '0');
  const nameInput = page.getByTestId('builder-household-name');
  const submit = page.getByTestId('builder-create-household');

  await nameInput.fill('   ');
  await nameInput.blur();
  await expect(submit).toBeDisabled();
  await expect(page.getByTestId('builder-household-error')).toBeVisible();
  expect(mocks.householdPosts).toHaveLength(0);

  await nameInput.fill('新家');
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(overlay).toHaveAttribute('data-builder-step', '1');
  expect(mocks.householdPosts).toEqual([{ name: '新家' }]);
  await expect(page.getByTestId('room-ruler')).toBeVisible();
  expect(created).toEqual([{ name: '新家' }]);
  await expect.poll(() => mocks.sseRequests).toContain(2002);
  expect(mocks.sseRequests.every((id) => id === 2002)).toBe(true);
  await expect(page.getByTestId('offline-banner')).toHaveCount(0);
});

test('AC-ST-03 409 冲突：提示条可见、不产生幽灵家具、保留未保存草稿', async ({ page }) => {
  const snapshot = snapshotOf({
    rooms: [
      {
        id: '101',
        name: '主卧',
        areaSqm: 25.92,
        sortOrder: 0,
        size: { w: 5.4, d: 4.8 },
        furnitures: []
      }
    ]
  });
  const mocks = await installMocks(page, {
    snapshot,
    createFurniture: () => ({
      status: 409,
      body: { code: 'CONFLICT', message: '空间刚被家人更新，请刷新后重试' }
    })
  });

  await boot(page);
  await dismissCoach(page);
  await page.getByTestId('space-builder-start').click();
  const overlay = page.locator('[data-overlay-task="spaceEdit"]');
  await expect(overlay).toHaveAttribute('data-builder-step', '2');
  await page.getByTestId('builder-template-drawer_unit').click();

  await expect(page.getByTestId('space-builder-conflict')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('space-builder-conflict')).toContainText(/家人更新|刷新/);
  expect(mocks.furniturePosts).toHaveLength(1);
  await expect(page.locator('[data-testid^="builder-furniture-row-"]')).toHaveCount(0);
  await expect(page.getByTestId('builder-furniture-tray')).toBeVisible();
  await expect(overlay).toHaveAttribute('data-builder-step', '2');
});

test('AC-ST-08 WebGL 不可用：space-builder-2d-fallback 可见、手柄不可用、面板仍可改尺寸并提交房间', async ({
  page
}) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function patched(this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
      return original.call(this, type as never, ...(rest as never[]));
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  const snapshot = snapshotOf({ rooms: [] });
  const mocks = await installMocks(page, {
    snapshot,
    createRoom: (body) => {
      snapshot.rooms.push({
        id: '900',
        name: body.name,
        areaSqm: Number((Number(body.widthM) * Number(body.depthM)).toFixed(2)),
        sortOrder: 0,
        size: { w: body.widthM, d: body.depthM },
        furnitures: []
      });
      return { id: '900', name: body.name };
    }
  });

  await boot(page);
  await dismissCoach(page);
  await expect(page.getByTestId('empty-household-no-room')).toBeVisible();
  await page.getByTestId('space-builder-start').click();
  const overlay = page.locator('[data-overlay-task="spaceEdit"]');
  await expect(overlay).toBeVisible();
  await expect(page.getByTestId('space-builder-2d-fallback')).toBeVisible();
  await expect(page.locator('[data-room-handle]')).toHaveCount(0);

  await page.getByTestId('builder-preset-master').click();
  await expect(page.getByTestId('room-ruler')).toHaveText('4.20 m × 3.60 m · 15.12 ㎡');
  await page.getByTestId('builder-step1-next').click();
  await expect(overlay).toHaveAttribute('data-builder-step', '2', { timeout: 10_000 });
  expect(mocks.roomPosts).toEqual([{ name: '主卧', widthM: 4.2, depthM: 3.6 }]);
});

test('AC-ST-06 键盘态：data-kb=open + 48dp KeyboardBar「保存房间名」（不遮输入框）', async ({ page }) => {
  await installMocks(page, { snapshot: snapshotOf({ rooms: [] }) });
  await boot(page);
  await dismissCoach(page);
  await page.getByTestId('space-builder-start').click();
  const overlay = page.locator('[data-overlay-task="spaceEdit"]');
  await expect(overlay).toHaveAttribute('data-builder-step', '1');

  await page.evaluate(() => {
    (window as unknown as { __stowTest: { setKeyboardInset: (n: number) => void } }).__stowTest.setKeyboardInset(280);
  });
  await page.getByTestId('builder-room-name').focus();
  await expect(page.locator('html')).toHaveAttribute('data-kb', 'open');
  const bar = page.locator('[data-kb-bar]');
  await expect(bar, '搭空间输入聚焦时必须有 48dp sticky KeyboardBar').toBeVisible();
  await expect(page.locator('[data-kb-bar-label]')).toHaveText(/保存(房间名|房间尺寸|家具名|收纳格名)/);
  await expect(page.locator('[data-kb-bar-label]')).not.toHaveText(/^保存$/);
  await expect(page.locator('[data-kb-cancel]')).toBeVisible();
  await expect(page.locator('[data-kb-save]')).toBeVisible();
  const barBox = await bar.boundingBox();
  expect(barBox).not.toBeNull();
  expect(Math.round(barBox!.height)).toBe(48);
  expect(Math.round(barBox!.y + barBox!.height)).toBeLessThanOrEqual(915 - 280 + 2);
  await expect(page.locator('[data-testid="tab-bar"]')).toBeHidden();
});

test('AC-ST-02 403 无权修改：中文提示可见、控件收敛只读、无后续写请求/无幽灵节点', async ({ page }) => {
  const snapshot = snapshotOf({
    rooms: [
      { id: '101', name: '主卧', areaSqm: 25.92, sortOrder: 0, size: { w: 5.4, d: 4.8 }, furnitures: [] }
    ]
  });
  const mocks = await installMocks(page, {
    snapshot,
    createFurniture: () => ({
      status: 403,
      body: { code: 'FORBIDDEN', message: '当前账号无权修改空间' }
    })
  });

  await boot(page);
  await dismissCoach(page);
  await page.getByTestId('space-builder-start').click();
  const overlay = page.locator('[data-overlay-task="spaceEdit"]');
  await expect(overlay).toHaveAttribute('data-builder-step', '2');
  await page.getByTestId('builder-template-drawer_unit').click();

  const banner = page.getByTestId('space-builder-conflict');
  await expect(banner).toBeVisible({ timeout: 10_000 });
  await expect(banner).toContainText('当前账号无权修改空间');
  await expect(banner).not.toContainText(/OWNER|ADMIN|MEMBER|VIEWER/);
  expect(mocks.furniturePosts).toHaveLength(1);
  await expect(page.locator('[data-testid^="builder-furniture-row-"]')).toHaveCount(0);
  const trayDisabled = await page
    .locator('[data-testid^="builder-template-"]')
    .evaluateAll((els) => els.every((el) => (el as HTMLButtonElement).disabled));
  expect(trayDisabled, '403 后写控件应原生 disabled 收敛为只读').toBe(true);
  await expect(page.getByTestId('builder-step2-next')).toBeDisabled();
});

test('AC-ST-10 401 登录失效：提示登录过期、关闭任务层回登录页、零幽灵节点', async ({ page }) => {
  const snapshot = snapshotOf({
    rooms: [
      { id: '101', name: '主卧', areaSqm: 25.92, sortOrder: 0, size: { w: 5.4, d: 4.8 }, furnitures: [] }
    ]
  });
  const mocks = await installMocks(page, {
    snapshot,
    createFurniture: () => ({
      status: 401,
      body: { code: 'UNAUTHORIZED', message: '登录状态已失效，请重新登录' }
    })
  });

  await boot(page);
  await dismissCoach(page);
  await page.getByTestId('space-builder-start').click();
  const overlay = page.locator('[data-overlay-task="spaceEdit"]');
  await expect(overlay).toHaveAttribute('data-builder-step', '2');
  await page.getByTestId('builder-template-drawer_unit').click();

  await expect(page.getByTestId('toast')).toContainText('登录状态已过期', { timeout: 10_000 });
  await expect(page.getByTestId('auth-panel')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-overlay-task]')).toHaveCount(0);
  expect(mocks.furniturePosts).toHaveLength(1);
});

test('AC-UX-08 360dp × 3 档字号：无横向溢出、overlay 控件 ≥44dp、.text-body 实测 14/16/18', async ({
  page
}) => {
  test.setTimeout(120_000);
  const expectedBody = { '100': 14, '115': 16, '130': 18 } as const;
  await installMocks(page, { snapshot: snapshotOf({ rooms: [] }) });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => {
    (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = 100;
  });
  await page.goto('/');
  const shell = new SpaceShellPage(page);
  await shell.dismissSplashIfVisible();
  await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('space-builder-start').click();
  const overlay = page.locator('[data-overlay-task="spaceEdit"]');
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveAttribute('data-builder-step', '1');
  await page.getByTestId('builder-preset-master').click();

  for (const viewport of [
    { width: 360, height: 640 },
    { width: 360, height: 800 }
  ]) {
    for (const scale of ['100', '115', '130'] as const) {
      await page.setViewportSize(viewport);
      await page.evaluate((value) => {
        (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = Number(value);
        document.documentElement.dataset.fsScale = value;
        window.dispatchEvent(new Event('resize'));
      }, scale);
      await page.waitForTimeout(350);

      const report = await page.evaluate(() => {
        const root = document.documentElement;
        const overlayEl = document.querySelector('[data-overlay-task="spaceEdit"]') as HTMLElement;
        const sheet = document.querySelector('[data-testid="space-edit-sheet"]') as HTMLElement;
        const small: string[] = [];
        for (const el of Array.from(overlayEl.querySelectorAll('button, input, select, [role="button"]'))) {
          const style = getComputedStyle(el as HTMLElement);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const r = (el as HTMLElement).getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          if (r.width < 43.5 || r.height < 43.5) {
            small.push(`${el.tagName.toLowerCase()}:${(el as HTMLElement).dataset.testid ?? ''}:${Math.round(r.width)}x${Math.round(r.height)}`);
          }
        }
        const bodyEl = overlayEl.querySelector('.text-body') as HTMLElement | null;
        const ruler = document.querySelector('[data-testid="room-ruler-3d"]') as HTMLElement | null;
        const rulerRect = ruler?.getBoundingClientRect();
        return {
          overflow: {
            docScroll: root.scrollWidth,
            docClient: root.clientWidth,
            sheetScroll: sheet.scrollWidth,
            sheetClient: sheet.clientWidth
          },
          fsScale: root.dataset.fsScale,
          small,
          bodyFont: bodyEl ? getComputedStyle(bodyEl).fontSize : '',
          rulerVisible: Boolean(rulerRect && rulerRect.width > 0 && rulerRect.height > 0)
        };
      });
      expect(report.fsScale, `${viewport.width}×${viewport.height}@${scale}% data-fs-scale`).toBe(scale);
      expect(report.overflow.docScroll, `${viewport.width}×${viewport.height}@${scale}% 根横向溢出`).toBeLessThanOrEqual(report.overflow.docClient + 1);
      expect(report.overflow.sheetScroll, `${viewport.width}×${viewport.height}@${scale}% 面板横向溢出`).toBeLessThanOrEqual(report.overflow.sheetClient + 1);
      expect(report.small, `${viewport.width}×${viewport.height}@${scale}% <44dp 控件`).toEqual([]);
      expect(parseFloat(report.bodyFont), `${viewport.width}×${viewport.height}@${scale}% .text-body`).toBe(expectedBody[scale]);
      expect(report.rulerVisible, `${viewport.width}×${viewport.height}@${scale}% 3D 标尺可见`).toBe(true);
    }
  }
});

test('AC-ENT-04/AC-UX-08 360dp：E0-B 空态卡不得遮挡 coach 关闭按钮（2 视口 × 3 档字号）', async ({ page }) => {
  test.setTimeout(120_000);
  await installMocks(page, { snapshot: snapshotOf({ rooms: [] }) });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => {
    (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = 100;
  });
  await page.goto('/');
  const shell = new SpaceShellPage(page);
  await shell.dismissSplashIfVisible();
  await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('empty-household-no-room')).toBeVisible();
  await expect(page.getByTestId('space-builder-coach')).toBeVisible();

  const failures: string[] = [];
  for (const viewport of [
    { width: 360, height: 640 },
    { width: 360, height: 800 }
  ]) {
    for (const scale of ['100', '115', '130'] as const) {
      await page.setViewportSize(viewport);
      await page.evaluate((value) => {
        (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = Number(value);
        document.documentElement.dataset.fsScale = value;
        window.dispatchEvent(new Event('resize'));
      }, scale);
      await page.waitForTimeout(250);

      const probe = await page.evaluate(() => {
        const dismiss = document.querySelector('[data-testid="space-builder-coach-dismiss"]') as HTMLElement | null;
        const card = document.querySelector('[data-testid="empty-household-no-room"]') as HTMLElement | null;
        if (!dismiss || !card) return { missing: true as const };
        const d = dismiss.getBoundingClientRect();
        const dismissSize = { w: d.width, h: d.height };
        const c = card.getBoundingClientRect();
        const cx = d.x + d.width / 2;
        const cy = d.y + d.height / 2;
        const hit = document.elementsFromPoint(cx, cy).map((el) => ({
          tag: el.tagName.toLowerCase(),
          testid: (el as HTMLElement).dataset.testid ?? '',
          inDismiss: dismiss === el || dismiss.contains(el)
        }));
        const hitDismiss = hit.some((h) => h.inDismiss);
        const overlap = Math.max(0, Math.min(d.right, c.right) - Math.max(d.left, c.left)) *
          Math.max(0, Math.min(d.bottom, c.bottom) - Math.max(d.top, c.top));
        return {
          missing: false as const,
          dismiss: { x: d.x, y: d.y, w: d.width, h: d.height },
          dismissSize,
          card: { x: c.x, y: c.y, w: c.width, h: c.height },
          hitDismiss,
          hitTop: hit.slice(0, 3),
          overlap
        };
      });
      if (probe.missing) {
        failures.push(`${viewport.width}×${viewport.height}@${scale}%: 找不到 coach 关闭按钮或空态卡`);
        continue;
      }
      console.log(
        `[coach-overlap] ${viewport.width}×${viewport.height}@${scale}% overlap=${probe.overlap.toFixed(1)}px² ` +
          `hitDismiss=${probe.hitDismiss} dismiss=${probe.dismissSize.w}x${probe.dismissSize.h}`
      );
      if (!probe.hitDismiss || probe.overlap > 0.5 || probe.dismissSize.w < 43.5 || probe.dismissSize.h < 43.5) {
        failures.push(
          `${viewport.width}×${viewport.height}@${scale}%: hitDismiss=${probe.hitDismiss} overlap=${probe.overlap.toFixed(1)}px² ` +
            `dismissSize=${probe.dismissSize.w}x${probe.dismissSize.h} ` +
            `dismiss=${JSON.stringify(probe.dismiss)} card=${JSON.stringify(probe.card)} topHit=${JSON.stringify(probe.hitTop)}`
        );
      }
    }
  }
  expect(failures, `coach 关闭按钮被空态卡遮挡（AC-ENT-04/AC-UX-08）：\n${failures.join('\n')}`).toEqual([]);
});
