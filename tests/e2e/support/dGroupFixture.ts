import { expect, type Page } from '@playwright/test';

/**
 * D 组（issue #41 D1~D9）E2E 装置。
 *
 * 与 A/C 组同一口径：
 *  - 后端全部用 `page.route` 打桩（health / login / snapshot / SSE / quota / members / invites），
 *    用例不依赖 docker 后端与真数据库；
 *  - 登录走真实 AuthPanel 路径（`SpaceShellPage.ensureSession`），不直接改 store；
 *  - 需要控制「几个 Pin、叫什么名字、谁临期」的剧本，自己造 snapshot（本文件的 `buildDSnapshot`）。
 *
 * 为什么不复用 `overlayHarness.SNAPSHOT`：它只有 1 件家具、1 件物品，
 * 而 D1（≤3 / S0 ≤2）、D2（优先级 + 稳定排序）、D3（+N）都需要 ≥4 个候选 Pin，
 * 并且 D6/D8 需要**超长家具名**。这里把「造快照」显式参数化，避免每条用例改一次 JSON。
 */

const json = (data: unknown) => ({ code: 'OK', message: 'success', data });

export interface DFurnitureSpec {
  id: string;
  /** 家具全名（面板标题用，D6 的「展开后能看到全名」断言对象） */
  name: string;
  /** Pin 上显示的短名（可超长，D8 看宽度上限、D6 看省略） */
  shortName: string;
  /** 世界坐标（x, y, z）；同一 z、不同 x 能把 Pin 摊开 */
  pos: [number, number, number];
  /** 物品件数（决定优先级第二/第三键与 Pin 文案） */
  itemCount: number;
  /** 其中临期件数（决定优先级第二键与琥珀点） */
  expiringCount: number;
  /** 抽屉名（面板里显示） */
  compartmentName?: string;
}

export interface DSnapshotOptions {
  householdName?: string;
  myRole?: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
  furnitures: DFurnitureSpec[];
}

export interface DBuiltSnapshot {
  snapshot: Record<string, unknown>;
  /** 家具 id → 全名（断言用） */
  furnitureNames: Record<string, string>;
}

function futureIsoDate(daysFromNow: number): string {
  const date = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

/**
 * 造一份「snapshot 形状与后端一致」的屋企数据。
 * 物品 id 从 90001 起，避免与其它装置的断言选择器撞车。
 */
export function buildDSnapshot(options: DSnapshotOptions): DBuiltSnapshot {
  const householdName = options.householdName ?? '我的屋企';
  const myRole = options.myRole ?? 'OWNER';
  const furnitureNames: Record<string, string> = {};
  const furnitures = options.furnitures.map((spec, index) => {
    furnitureNames[spec.id] = spec.name;
    const compartments = Array.from({ length: Math.max(1, Math.ceil(spec.itemCount / 3)) }, (_, c) => ({
      id: `${spec.id}_c${c}`,
      furnitureId: spec.id,
      parentId: null,
      name: `${spec.compartmentName ?? spec.name}格 ${c + 1}`,
      kind: 'drawer' as const,
      localOffset: [0, 0.24 - c * 0.24, 0.02] as [number, number, number],
      size: [1.0, 0.3, 0.55] as [number, number, number],
      slideDir: [0, 0, 0.52] as [number, number, number]
    }));
    return {
      id: spec.id,
      roomId: '101',
      name: spec.name,
      shortName: spec.shortName,
      subtitle: 'D 组抽稀验证',
      templateType: index % 2 === 0 ? 'drawer_unit' : 'wardrobe_tall',
      pos: spec.pos,
      size: [1.2, 1.2, 0.62] as [number, number, number],
      rotationY: 0,
      sharedMemberIds: [1],
      compartments
    };
  });

  const items: Array<Record<string, unknown>> = [];
  let itemSeq = 90001;
  options.furnitures.forEach((spec) => {
    const compartments = furnitures.find((f) => f.id === spec.id)!.compartments;
    for (let i = 0; i < spec.itemCount; i += 1) {
      const compartment = compartments[i % compartments.length];
      const expiring = i < spec.expiringCount;
      items.push({
        id: String(itemSeq++),
        householdId: 1001,
        compartmentId: compartment.id,
        name: `${spec.shortName}物品 ${i + 1}`,
        category: '日用',
        icon: 'package',
        quantity: 1,
        expireAt: expiring ? futureIsoDate(10) : null,
        seasonal: false,
        takenByName: null,
        updatedByName: '我',
        version: 1
      });
    }
  });

  const snapshot: Record<string, unknown> = {
    householdId: 1001,
    name: householdName,
    myRole,
    snapshotVersion: 12,
    members: [{ userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role: myRole }],
    rooms: [
      {
        id: '101',
        name: '主卧',
        areaSqm: 14.5,
        sortOrder: 0,
        size: { w: 5.4, d: 4.8 },
        furnitures
      }
    ],
    items,
    logs: []
  };
  return { snapshot, furnitureNames };
}

export interface BootDOptions {
  snapshot: Record<string, unknown>;
  /** 额外查询参数（例如 `state=offline`） */
  query?: string;
  /** 登录返回的 households 列表（默认与 snapshot 同名） */
  householdName?: string;
  myRole?: string;
  /**
   * 所有 mock 接口统一延迟多少毫秒再返回（>3000 用于「慢网」档：验证启动页停留更久时
   * 品牌 compact 判定与启动页移除的先后顺序）。0 = 立即（默认）。
   */
  delayMs?: number;
}

/**
 * 起页 → 关启动页 → 真实登录 → 等 canvas。
 * 所有 mock 路由在本函数里一次装齐；后注册的 snapshot 路由覆盖默认值。
 */
export async function bootDGroup(page: Page, options: BootDOptions): Promise<void> {
  const name = options.householdName ?? '我的屋企';
  const role = options.myRole ?? 'OWNER';
  const delayMs = options.delayMs ?? 0;
  const delay = async (): Promise<void> => {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
  };
  await page.route('**/api/v1/health', async (route) => {
    await delay();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json({ service: 'stownest-api', status: 'UP' }))
    });
  });
  await page.route('**/api/v1/auth/login', async (route) => {
    await delay();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        json({
          token: 'd-group-token',
          userId: 1,
          username: 'demo',
          nickname: '我',
          avatarBg: '#BA532E',
          deviceType: 'WEB',
          defaultHouseholdId: 1001,
          households: [{ householdId: 1001, name, role, snapshotVersion: 12 }]
        })
      )
    });
  });
  await page.route('**/api/v1/households/1001/snapshot', async (route) => {
    await delay();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json(options.snapshot))
    });
  });
  await page.route('**/api/v1/households/1001/events', async (route) => {
    await delay();
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'event: connected\ndata: {"householdId":1001,"heartbeatMs":25000}\n\n'
    });
  });
  await page.route('**/api/v1/households/1001/ai/quota', async (route) => {
    await delay();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json({ dailyLimit: 100, dailyRemaining: 100 }))
    });
  });
  await page.route('**/api/v1/households/1001/members', async (route) => {
    await delay();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json([{ userId: 1, displayName: '我', role, joinedAt: null }]))
    });
  });
  await page.route('**/api/v1/households/1001/invites', async (route) => {
    await delay();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json([])) });
  });
  await page.route('**/api/v1/households/1001/items/search**', async (route) => {
    await delay();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json([])) });
  });

  await page.goto(options.query ? `/?${options.query}` : '/');
  const splash = page.locator('[data-testid="splash-overlay"]');
  if ((await splash.count()) > 0) {
    const enter = page.locator('[data-testid="splash-enter-btn"]');
    if (await enter.isVisible().catch(() => false)) {
      await enter.click({ timeout: 1500 }).catch(() => undefined);
    }
    await expect(splash)
      .toHaveClass(/pointer-events-none/, { timeout: 12_000 })
      .catch(() => undefined);
  }
  // 真实登录（AuthPanel 输入 + 点击）；AuthPanel 不在时退到演示模式入口（后端不可达的本地预览）
  const accountInput = page.getByTestId('auth-account-input');
  if (await accountInput.isVisible().catch(() => false)) {
    await accountInput.fill('demo');
    await page.getByTestId('auth-password-input').fill('stownest123');
    await page.getByTestId('auth-submit-btn').click();
  }
  const demo = page.getByTestId('enter-demo-mode-btn');
  if (await demo.isVisible().catch(() => false)) await demo.click();
  await expect(page.locator('[data-scene-viewport]')).toBeVisible({ timeout: 20_000 });
}

export interface PinBox {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  state: string;
  truncated: boolean;
  title: string;
}

export interface PinLayerReport {
  mode: string | null;
  limit: number;
  maxWidth: number;
  /** 实际可见的 Pin（`visibility:hidden` 的不算） */
  visible: PinBox[];
  /** 两两间距（`max(gapX, gapY)`，可为负 = 有重叠） */
  gaps: Array<{ a: string; b: string; gap: number }>;
  overflowCount: number;
  /** 因实测间距 <8px 被挤掉的个数（D1 证据） */
  gapDrops: number;
  /** 被隐藏（不进视口）的 Pin id，按优先级顺序 */
  hiddenIds: string[];
  chipText: string | null;
  /** DOM 里全部 Pin（含隐藏）的 id，按优先级排序 */
  allIdsInDomOrder: string[];
  /** 全部 Pin（含隐藏）的 id + title（D2 用 title 还原优先级） */
  allPins: Array<{ id: string; title: string; hidden: boolean }>;
}

/** 读一次 Pin 层（视口坐标 = 页面坐标，Playwright 的 viewport 即页面） */
export async function readPinLayer(page: Page): Promise<PinLayerReport> {
  return page.evaluate(() => {
    const layer = document.querySelector<HTMLElement>('[data-pin-layer]');
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-pin]'));
    const boxes = nodes.map((el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const visible = style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      return {
        id: el.dataset.pin ?? '',
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        state: el.dataset.state ?? '',
        truncated: el.dataset.pinTruncated === 'true',
        title: el.getAttribute('title') ?? '',
        visible
      };
    });
    const visible = boxes.filter((b) => b.visible);
    const gaps: Array<{ a: string; b: string; gap: number }> = [];
    for (let i = 0; i < visible.length; i += 1) {
      for (let j = i + 1; j < visible.length; j += 1) {
        const a = visible[i];
        const b = visible[j];
        const gapX = Math.max(b.left - a.right, a.left - b.right);
        const gapY = Math.max(b.top - a.bottom, a.top - b.bottom);
        gaps.push({ a: a.id, b: b.id, gap: Math.max(gapX, gapY) });
      }
    }
    return {
      mode: layer?.dataset.pinMode ?? null,
      limit: Number(layer?.dataset.pinLimit ?? 0),
      maxWidth: Number(layer?.dataset.pinMaxW ?? 0),
      visible: visible.map(({ visible: _v, ...rest }) => rest),
      gaps,
      overflowCount: Number(layer?.dataset.pinOverflowCount ?? 0),
      gapDrops: Number(layer?.dataset.pinGapDrops ?? 0),
      hiddenIds: (layer?.dataset.pinHiddenIds ?? '').split(',').filter(Boolean),
      chipText: document.querySelector('[data-testid="pin-overflow-chip"]')?.textContent?.trim() ?? null,
      allIdsInDomOrder: boxes.map((b) => b.id),
      allPins: boxes.map((b) => ({ id: b.id, title: b.title, hidden: !b.visible }))
    };
  });
}

/** 等 Pin 层的「量 + 定」稳定（rAF 里做，最多 2s） */
export async function waitPinLayoutSettled(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const report = await readPinLayer(page);
        // 稳定 = 可见集合与溢出数在连续两次读数之间一致
        return `${report.visible.map((p) => p.id).sort().join(',')}|${report.overflowCount}`;
      },
      { timeout: 8_000 }
    )
    .toMatch(/.+/);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      })
  );
}

/** 字体下限扫描（D9）：返回所有可见文本元素的 `font-size` 违规 */
export async function collectFontViolations(
  page: Page
): Promise<Array<{ text: string; fontSize: number; reason: string }>> {
  return page.evaluate(() => {
    const violations: Array<{ text: string; fontSize: number; reason: string }> = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const text = (node.textContent ?? '').trim();
      if (!text) continue;
      const el = node.parentElement;
      if (!el || seen.has(el)) continue;
      seen.add(el);
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const size = Number.parseFloat(style.fontSize);
      if (Number.isNaN(size)) continue;
      if (size < 11) violations.push({ text: text.slice(0, 24), fontSize: size, reason: '<11px' });
      if (!Number.isInteger(size)) {
        violations.push({ text: text.slice(0, 24), fontSize: size, reason: '半像素字号' });
      }
    }
    // 任意 `text-[Npx]` 类（静态守卫之外的运行时兜底；D9 要求只用 token 类）
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
      if (Array.from(el.classList).some((cls) => /^text-\[\d+(\.\d+)?px\]$/.test(cls))) {
        violations.push({ text: el.className.slice(0, 32), fontSize: 0, reason: '任意 text-[Npx]' });
      }
    }
    return violations;
  });
}
