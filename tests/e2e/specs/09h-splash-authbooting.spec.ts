import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { C_GROUP_MATRIX } from '../support/cGroupMatrix';
import { installMockedOnlineBackend } from '../support/overlayHarness';

/**
 * item:78 —— **启动页在 `authBooting` 期间不许被 wall-clock 兜底定时器隐藏**。
 *
 * 缺陷（实测，不要重新论证）：`SplashScreen.vue` 旧 `scheduleAutoDismiss()` 是
 * `setTimeout(..., 2300)` 的纯墙钟，到点无条件把 `splashVisible` 置 false，
 * 与 `authBooting` 出没出结论无关。`/health` 慢于 2.3s 时启动页 opacity 1→0，
 * 但元素仍在 DOM、`toBeVisible()` 仍为真 —— 于是所有「可见性断言」集体假绿，
 * 用户看到的是**纯奶油色空白页**（PR #51 失败产物 `01-splash-screen-actual.png` 2743 B，
 * 基线 13956 B）。反过来，同处代码在 09d 那条链上是另一个方向的缺陷（启动页压住登录面板），
 * 已由 `09d-auth-first-screen.spec.ts` 用「`[data-splash]` 数量 = 0」的硬口径守住。
 *
 * 本文件按 PO 口径逐条验：
 *  1. `/health` 延迟 >3s（越过旧 2.3s 墙钟）：启动页**仍然不透明地显示**，并给出可感知等待信号
 *     （不定态进度条 + 「正在连接服务端…」），`elementFromPoint` 命中的仍是启动页 ⇒ 不是空白底片；
 *  2. `/health` 延迟 >20s：15s 上限落成**可行动的失败**（明确错误态 + 可点的「重试连接」），
 *     而不是「把启动页藏掉」；错误面板自己占满屏 ⇒ 也不是空白底片；
 *  3. 与 09d 的边界不破：任一结论产生后 `[data-splash]` 数量必须 = 0（启动页从 DOM 移除，
 *     不参与 z / DOM 顺序竞争），登录面板随后可命中；
 *  4. 反证可红：把旧墙钟塞回去（`RED_PROOF=1` 在本文件内 addInitScript 注入一个 2300ms 定时器
 *     把启动页 opacity 打到 0）时，第 1 档必须变红 —— 命令与红输出见
 *     `docs/qa/artifacts/20261211-splash-authbooting/red-proof-*.txt`。
 *
 * **时序口径（为什么用闸门而不是固定 sleep）**：`/health` 由测试**挂住**、到点由测试放行，
 * 「等了多久」以「启动页第一次可见」为起点在测试侧计时。这样
 *  - 与被测机快慢无关（冷启动时 Vite 首次依赖预打包会强制整页 reload，固定墙钟会很脆——实测踩到过一次）；
 *  - 判据仍是产品要的那一条：**判定窗口持续 >2.3s 时，启动页必须还在屏幕上且不透明**。
 *
 * 截图落 `docs/qa/artifacts/20261211-splash-authbooting/`（不提交=没做），PR 正文直接引用。
 */

/** 视口参数复用 C 组公共矩阵文件（`support/cGroupMatrix.ts`），不改 09d 的任何一行 */
const pickRow = (name: string) => {
  const row = C_GROUP_MATRIX.find((r) => r.name === name);
  if (!row) throw new Error(`cGroupMatrix 里没有 ${name} 这一行`);
  return row;
};
const TIER_VIEWPORTS = [pickRow('360x640-dpr2'), pickRow('1080x2400')];

/** 档①：`/health` 至少挂住这么久再回包（旧墙钟 2300ms 早已过去） */
const HEALTH_SLOW_MS = 3_500;
/** 档②：`/health` 一直挂住（>20s 都不回包），判定上限必须自己收场 */
const HEALTH_HUNG_MS = 25_000;
/** 判定上限（与 `apps/mobile/src/stores/useSpaceStore.ts` 的 `BOOT_DEADLINE_MS` 同值，用例自身复核） */
const BOOT_DEADLINE_MS = 15_000;
/** 旧实现的 wall-clock 隐藏时点：越过它之后启动页必须仍然不透明 */
const OLD_WALL_CLOCK_MS = 2_300;

/**
 * 截图落盘目录：Playwright 的工作目录是 `tests/e2e`，所以按 `<repo>/docs/qa/artifacts/...` 拼。
 * 证据必须进仓库并在 PR 正文引用（不提交=没做）。
 */
const ARTIFACT_DIR = join(
  process.cwd(),
  '..',
  '..',
  'docs',
  'qa',
  'artifacts',
  '20261211-splash-authbooting'
);
mkdirSync(ARTIFACT_DIR, { recursive: true });

const json = (data: unknown) => ({ code: 'OK', message: 'success', data });

/** 可手动放行的闸门：把 `/health` 钉在「没回包」上，由用例决定什么时候放行 */
function createGate(): { promise: Promise<void>; release: () => void } {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/** 健康检查挂住 / 放行（其余接口仍走公共 fixture 的打桩） */
async function gateHealth(page: Page): Promise<() => void> {
  const gate = createGate();
  await page.route('**/api/v1/health', async (route) => {
    await gate.promise;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json({ service: 'stownest-api', status: 'UP' }))
    });
  });
  return gate.release;
}

/** 打目标元素几何中心，读回它「真正命中的是谁」——空白页与半透明残留都逃不过这条 */
async function hitAtCenterOf(
  page: Page,
  selector: string
): Promise<{ hitTestId: string | null; hitTag: string | null; insideTarget: boolean }> {
  return page.evaluate((sel) => {
    const target = document.querySelector(sel) as HTMLElement | null;
    if (!target) return { hitTestId: null, hitTag: null, insideTarget: false };
    const rect = target.getBoundingClientRect();
    const hit = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2
    ) as HTMLElement | null;
    return {
      hitTestId: hit ? (hit.dataset.testid ?? null) : null,
      hitTag: hit ? hit.tagName : null,
      insideTarget: hit ? hit === target || target.contains(hit) : false
    };
  }, selector);
}

/** 从「启动页第一次可见」开始等到判定窗口熬过 `targetMs`（不依赖机器快慢） */
async function waitBootingPast(page: Page, targetMs: number): Promise<void> {
  const splash = page.locator('[data-splash]');
  await expect(splash, '判定中启动页必须已经挂上').toBeVisible();
  const seenAt = Date.now();
  const remaining = targetMs - (Date.now() - seenAt);
  if (remaining > 0) await page.waitForTimeout(remaining);
}

/** 启动页「真的在屏幕上」的三件套：不透明 + 铺满视口 + 等待信号可见 */
async function expectSplashActuallyOnScreen(page: Page): Promise<void> {
  const splash: Locator = page.locator('[data-splash]');
  await expect(splash, '判定中启动页必须还在 DOM 里').toHaveCount(1);
  const readout = await splash.evaluate((el) => {
    const node = el as HTMLElement;
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return {
      opacity: Number.parseFloat(style.opacity),
      pointerEvents: style.pointerEvents,
      coversViewport:
        rect.width >= window.innerWidth - 1 && rect.height >= window.innerHeight - 1,
      mode: node.dataset.splashMode ?? null
    };
  });
  // 旧实现在 2.3s 之后 opacity 就是 0 了 —— 空白底片的根因：元素还在、`toBeVisible()` 还是真。
  expect(
    readout.opacity,
    `启动页 opacity 必须为 1（>2.3s 之后旧墙钟会把它打到 0，页面只剩奶油底）：${JSON.stringify(readout)}`
  ).toBe(1);
  expect(readout.pointerEvents, '判定中启动页不得提前放开指针事件').not.toBe('none');
  expect(readout.coversViewport, `启动页必须铺满视口（不是塌成一条）：${JSON.stringify(readout)}`).toBe(true);
  expect(readout.mode, '判定中的启动页必须是 booting 态（不是品牌回放）').toBe('booting');

  // 可感知等待信号：文案 + 不定态进度条
  await expect(page.getByTestId('splash-caption')).toBeVisible();
  await expect(page.getByTestId('splash-caption')).toHaveText('正在连接服务端…');
  const fill = page.locator('[data-testid="splash-progress"] > div').first();
  await expect(fill).toBeVisible();
  expect(
    await fill.evaluate((el) => (el as HTMLElement).getBoundingClientRect().width),
    '不定态进度条必须有可见宽度（等待信号不能只是「存在但 0 宽」）'
  ).toBeGreaterThan(1);
  // CTA 图标位的旋转弧：按钮在这段时间不可点，但它不能「看起来能点却点不动」
  await expect(page.locator('.splash-spinner'), '判定中 CTA 里必须在转').toBeVisible();

  // 几何命中：视口中心命中的必须是启动页自己（不是空白 body，也不是别的东西）
  const hitInsideSplash = await page.evaluate(() => {
    const hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    return Boolean(hit && hit.closest('[data-splash]'));
  });
  expect(hitInsideSplash, '视口中心必须命中启动页（空白底片时命中的是 body）').toBe(true);
}

for (const row of TIER_VIEWPORTS) {
  test.describe(`09h 启动页判定窗口 · ${row.name}`, () => {
    test.use({ viewport: row.viewport, deviceScaleFactor: row.deviceScaleFactor });
    test.describe.configure({ timeout: 120_000 });

    test.beforeEach(async ({ page }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'android-standard',
        '09h 固定跑在 android-standard project 上，视口由 test.use 按行显式覆盖'
      );
      // 反证开关：把旧墙钟塞回去（见文件头注 4）。默认关闭，CI 里恒为关闭。
      if (process.env.RED_PROOF === '1') {
        await page.addInitScript(() => {
          window.setTimeout(() => {
            const el = document.querySelector('[data-splash]') as HTMLElement | null;
            if (el) el.style.opacity = '0';
          }, 2300);
        });
      }
    });

    test(`档① /health 延迟 >${OLD_WALL_CLOCK_MS}ms（实际挂 ${HEALTH_SLOW_MS}ms）：启动页 + 等待信号，不是空白底片；判定完成 [data-splash]=0`, async ({
      page
    }) => {
      await installMockedOnlineBackend(page);
      const releaseHealth = await gateHealth(page);
      await page.goto('/');

      // 越过旧的 2300ms 墙钟之后再读数：旧实现此刻 opacity=0（纯奶油空白页）
      await waitBootingPast(page, OLD_WALL_CLOCK_MS + 800);
      await expectSplashActuallyOnScreen(page);
      // 「提前进入」在判定窗口内不可点（点了只会把启动页隐掉 → 空白）
      await expect(page.getByTestId('splash-enter-btn')).toBeDisabled();

      await page.screenshot({
        path: join(ARTIFACT_DIR, `web-${row.name}-health${HEALTH_SLOW_MS}ms-wait-signal.png`),
        fullPage: false,
        animations: 'disabled'
      });

      // ── 放行判定（无 token → AuthPanel）：09d 的硬口径在这里再过一遍
      releaseHealth();
      await expect(page.locator('[data-auth-panel]'), '健康检查回包后必须落到登录面板').toBeVisible({
        timeout: 20_000
      });
      expect(
        await page.locator('[data-splash]').count(),
        '判定完成后 [data-splash] 必须为 0：启动页要从 DOM 移除，不是变透明/留下层'
      ).toBe(0);
      // 登录输入必须可命中（09d 的几何口径，这里只做一次快速回归）
      const account = await hitAtCenterOf(page, '[data-testid="auth-account-input"]');
      expect(account.insideTarget, `登录输入框中心必须命中输入框：${JSON.stringify(account)}`).toBe(true);
      await expect(page.getByTestId('auth-account-input')).toBeEnabled();
    });

    test(`档② /health 挂住 >${HEALTH_HUNG_MS}ms（>20s 不回包）：15s 上限落成「错误 + 重试」，不是空白`, async ({
      page
    }) => {
      await installMockedOnlineBackend(page);
      // 注意：这条闸门**故意永不打开**（模拟 /health 挂住）。用例结束由浏览器上下文回收。
      await gateHealth(page);
      await page.goto('/');

      const startedAt = Date.now();
      // 15s 上限之前：启动页仍然在等（不许提前判死，也不许被 2.3s 墙钟藏掉）
      await waitBootingPast(page, OLD_WALL_CLOCK_MS + 800);
      await expectSplashActuallyOnScreen(page);

      // 上限之后：必须给出**可行动的失败**
      const errorPanel = page.getByTestId('boot-error-panel');
      await expect(errorPanel, '判定超过 15s 必须落到显式错误态').toBeVisible({
        timeout: BOOT_DEADLINE_MS + 10_000
      });
      const elapsed = Date.now() - startedAt;
      expect(elapsed, `错误态必须在 15s 上限附近出现（实测 ${elapsed}ms）`).toBeGreaterThanOrEqual(13_000);
      expect(elapsed, `错误态不许等到健康检查回包（${HEALTH_HUNG_MS}ms）之后（实测 ${elapsed}ms）`).toBeLessThan(
        24_000
      );

      // 错误态自己就是阻断层：启动页必须已经不在 DOM（09d 口径），且视口中心命中错误面板
      expect(await page.locator('[data-splash]').count(), '错误态下启动页必须已从 DOM 移除').toBe(0);
      const message = page.getByTestId('boot-error-message');
      await expect(message).toBeVisible();
      const text = (await message.innerText()).trim();
      expect(text, `错误文案必须说清「网络或服务端异常」：${text}`).toContain('网络或服务端异常');
      expect(text, `错误文案必须交代等待上限（15 秒）：${text}`).toContain('15 秒');
      const hitInsideError = await page.evaluate(() => {
        const hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
        return Boolean(hit && hit.closest('[data-testid="boot-error-panel"]'));
      });
      expect(hitInsideError, '视口中心必须命中错误面板（空白底片时命中的是 body）').toBe(true);

      const retry = page.getByTestId('boot-retry-btn');
      await expect(retry, '错误态必须给出「重试连接」入口').toBeVisible();
      await expect(retry).toBeEnabled();
      const retryHit = await hitAtCenterOf(page, '[data-testid="boot-retry-btn"]');
      expect(retryHit.insideTarget, `重试按钮中心必须命中按钮本身：${JSON.stringify(retryHit)}`).toBe(true);

      await page.screenshot({
        path: join(ARTIFACT_DIR, `web-${row.name}-health${HEALTH_HUNG_MS}ms-error-retry.png`),
        fullPage: false,
        animations: 'disabled'
      });

      // 重试入口真的可用：点下去重新开判定窗口（启动页重新挂载），不是死按钮
      await retry.click();
      await expect(page.locator('[data-splash]'), '重试必须重新打开判定窗口（启动页重新挂载）').toHaveCount(1);
      await expect(page.getByTestId('splash-caption')).toHaveText('正在连接服务端…');
      // 说明：这里不再等「第二次判定」自己收敛 —— 「判定有结论 → 启动页移除」已由档①证明，
      // 「晚到的结论不许翻掉错误态」由 store 级用例（`useSpaceStore.firstScreen.spec.ts`）覆盖。
      // 本用例要证的是「重试入口不是一个死按钮」：点下去 `authBooting` 重新打开、启动页重新挂载。
    });
  });
}
