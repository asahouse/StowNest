import { expect, type Locator, type Page } from '@playwright/test';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import { BottomSheetPage } from '../pages/BottomSheetPage';

/**
 * A 组（issue #41 §A）浮层互斥 E2E 公共装置。
 *
 * 设计取舍（对应验收骨架「容易假绿的五个坑」）：
 *  - 后端全部用 `page.route` 打桩（health / login / snapshot / events / quota / members / invites），
 *    用例不依赖 docker 后端与真数据库，30+6 组合才能在本机与 CI 稳定重放；
 *  - 登录走真实 AuthPanel 路径（`shell.login()`），不直接改 store，
 *    保证「进入主界面」这一步本身没有绕过权限/初始化；
 *  - 任务层切换走开发态钩子 `window.__stowTest.openTask`（`VITE dev` 才有）：
 *    真实入口分属 4 个不同 TAB/气泡，无法在「一层已经打开」时点到另一层的真实入口，
 *    真实入口由 `09-overlay-exclusivity.spec.ts` 的 `入口契约` 用例逐条点击验证。
 */

export type TaskLayer =
  | 'search'
  | 'itemEdit'
  | 'bulkImport'
  | 'household'
  | 'scan'
  | 'spaceEdit';

export const LAYERS: TaskLayer[] = [
  'search',
  'itemEdit',
  'bulkImport',
  'household',
  'scan',
  'spaceEdit'
];

/**
 * 六个「必跑」有序组合（派发单指定；覆盖关闭顺序 / 焦点回落 / snap 目标三类差异）：
 * search→itemEdit、itemEdit→scan、scan→household、household→bulkImport、bulkImport→search、spaceEdit→itemEdit
 */
export const REQUIRED_PAIRS: Array<[TaskLayer, TaskLayer]> = [
  ['search', 'itemEdit'],
  ['itemEdit', 'scan'],
  ['scan', 'household'],
  ['household', 'bulkImport'],
  ['bulkImport', 'search'],
  ['spaceEdit', 'itemEdit']
];

/** 30 个有序组合（A→B 与 B→A 是两条不同路径，不能只测 15 对） */
export function allOrderedPairs(): Array<[TaskLayer, TaskLayer]> {
  const pairs: Array<[TaskLayer, TaskLayer]> = [];
  for (const first of LAYERS) {
    for (const second of LAYERS) {
      if (first === second) continue;
      pairs.push([first, second]);
    }
  }
  return pairs;
}

/** 抽跑用：每 3 个取 1，并保证六个必跑组合在内（去重后仍是 1/3 量级） */
export function sampledPairs(): Array<[TaskLayer, TaskLayer]> {
  const all = allOrderedPairs();
  const picked = all.filter((_, index) => index % 3 === 0);
  for (const pair of REQUIRED_PAIRS) {
    if (!picked.some(([a, b]) => a === pair[0] && b === pair[1])) picked.push(pair);
  }
  return picked;
}

export const SNAPSHOT = {
  householdId: 1001,
  name: '我的屋企',
  myRole: 'OWNER',
  snapshotVersion: 12,
  members: [
    {
      userId: 1,
      name: '我',
      initials: '我',
      avatarBg: '#BA532E',
      role: 'OWNER'
    }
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
            },
            {
              id: '10004',
              furnitureId: '1002',
              parentId: null,
              name: '下层日用格',
              kind: 'drawer',
              localOffset: [0, -0.24, 0.02],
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
    },
    {
      id: '2',
      householdId: 1001,
      compartmentId: '10004',
      name: '备用口罩',
      category: '日用',
      icon: 'package',
      quantity: 3,
      expireAt: null,
      seasonal: false,
      takenByName: null,
      updatedByName: '我',
      version: 1
    }
  ],
  logs: []
} as const;

const json = (data: unknown) => ({
  code: 'OK',
  message: 'success',
  data
});

/** 打桩：健康检查 / 登录 / 快照 / SSE / AI 余量 / 成员 / 邀请码 / 搜索 */
export async function installMockedOnlineBackend(page: Page): Promise<void> {
  await page.route('**/api/v1/health', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json({ service: 'stownest-api', status: 'UP' }))
    })
  );
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        json({
          token: 'a-group-token',
          userId: 1,
          username: 'demo',
          nickname: '我',
          avatarBg: '#BA532E',
          deviceType: 'WEB',
          defaultHouseholdId: 1001,
          households: [{ householdId: 1001, name: '我的屋企', role: 'OWNER', snapshotVersion: 12 }]
        })
      )
    })
  );
  await page.route('**/api/v1/households/1001/snapshot', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json(SNAPSHOT))
    })
  );
  await page.route('**/api/v1/households/1001/events', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'event: connected\ndata: {"householdId":1001}\n\n'
    })
  );
  await page.route('**/api/v1/households/1001/ai/quota', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json({ dailyLimit: 100, dailyRemaining: 100 }))
    })
  );
  await page.route('**/api/v1/households/1001/members', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json([{ userId: 1, displayName: '我', role: 'OWNER', joinedAt: null }]))
    })
  );
  await page.route('**/api/v1/households/1001/invites', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json([]))
    })
  );
  await page.route('**/api/v1/households/1001/items/search**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json([]))
    })
  );
}

export interface ShellFixture {
  shell: SpaceShellPage;
  sheet: BottomSheetPage;
}

/**
 * 开页 → 关启动页 → 用真实登录表单进入主界面 → 等 3D 视口可见（不靠固定时长）。
 * `query` 用于 A5 的 `?state=offline` 注入。
 */
export async function bootSignedInShell(page: Page, query = ''): Promise<ShellFixture> {
  await installMockedOnlineBackend(page);
  const splash = page.locator('[data-testid="splash-overlay"]');
  const shell = new SpaceShellPage(page);
  const sheet = new BottomSheetPage(page);
  await page.goto(`/${query}`);
  // 启动页有两种合法的「不再是阻断层」形态（item:78）：
  //  - 判定完成 → `authBooting` 归零 → 整棵子树从 DOM 移除（本文件绝大多数用例走这条）；
  //  - 回放态 → 启动页留在 DOM 里但 `pointer-events-none`（01 Baseline 1 走这条）。
  // 判定窗口内「进入我的屋企」是 **disabled**（点进去只会是空白），所以先问一次 isEnabled
  // 再点——否则 Playwright 会对一个 disabled 按钮白等 1.5s。
  if ((await splash.count()) > 0) {
    const enter = page.locator('[data-testid="splash-enter-btn"]');
    if ((await enter.isVisible().catch(() => false)) && (await enter.isEnabled().catch(() => false))) {
      await enter.click({ timeout: 1500 }).catch(() => undefined);
    }
    await page
      .waitForFunction(
        () => {
          const el = document.querySelector('[data-testid="splash-overlay"]');
          return el === null || el.classList.contains('pointer-events-none');
        },
        undefined,
        { timeout: 12_000 }
      )
      .catch(() => undefined);
  }
  await shell.ensureSession();
  await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-scene-viewport]')).toBeVisible();
  return { shell, sheet };
}

/** 30+6 矩阵的驱动入口：开发态钩子（真实入口见 `入口契约` 用例） */
export async function openTaskViaHook(page: Page, kind: TaskLayer): Promise<void> {
  const installed = await page.evaluate(() => Boolean((window as unknown as { __stowTest?: unknown }).__stowTest));
  expect(
    installed,
    'window.__stowTest 未挂载：被测环境必须是 vite dev（或 VITE_E2E_HOOKS=true），生产包按红线 1 不暴露'
  ).toBe(true);
  await page.evaluate((k) => {
    (window as unknown as { __stowTest: { openTask: (kind: string) => void } }).__stowTest.openTask(k);
  }, kind);
}

export const visibleTasks = (page: Page): Locator => page.locator('[data-overlay-task]:visible');

/** 关掉当前任务层：优先点 `[data-close-task]`，没有才退到 Escape（骨架要求两者都验证） */
export async function closeCurrentTask(page: Page): Promise<void> {
  const close = page.locator('[data-overlay-task] [data-close-task]').first();
  if (await close.count()) {
    await close.click();
    return;
  }
  await page.keyboard.press('Escape');
}

export async function rectOf(locator: Locator): Promise<{
  x: number;
  y: number;
  width: number;
  height: number;
}> {
  const box = await locator.boundingBox();
  expect(box, `元素没有可测量的矩形：${locator}`).not.toBeNull();
  return box!;
}

export function overlapArea(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): number {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return width * height;
}

/** opacity 用 parseFloat 比较（骨架坑 5：不要用 toBe('0') 字符串比较） */
export async function opacityOf(locator: Locator): Promise<number> {
  return Number(
    await locator.evaluate((el) => Number.parseFloat(getComputedStyle(el as HTMLElement).opacity))
  );
}

/** 等两帧：用于验证「同帧替换、后续帧也不出现两层」 */
export async function waitTwoFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      })
  );
}

/** 打开真实入口所在的 TAB（移动端 TAB 在底部 5-Tab 里） */
export async function switchTab(sheet: BottomSheetPage, tab: 'space' | 'inventory' | 'family'): Promise<void> {
  await sheet.tab(tab).click();
  await expect(sheet.sheet).toBeVisible();
}
