import { expect, test, type Page } from '@playwright/test';
import { installMockedOnlineBackend } from '../support/overlayHarness';

/**
 * item:71 / 09d —— **首屏可见性**：启动页（Splash）绝不能挡在登录入口之上。
 *
 * 为什么不能只写 `toBeVisible()`：
 * 之前 `AuthPanel`、`boot-error-panel`、`SplashScreen` 同为 `--z-blocker(100)`，
 * 同级 z 由 DOM 顺序决胜，冷启动未登录时启动页压住登录面板长达 2.3s，且**永远留在 DOM 里**。
 * 元素 `visible=true` 也照样点不到——`toBeVisible()` 对「被同级后者覆盖」完全无感。
 * 所以本文件用**真几何 + 真命中 + 真输入**三件套：
 *  1. `document.elementFromPoint()` 打目标控件的**几何中心**，命中元素必须落在目标面板内
 *     （不是启动页、不是遮罩）；
 *  2. `focus()` 之后 `document.activeElement` 必须命中该控件（被覆盖的元素拿不到焦点）；
 *  3. 真实 `fill()` 后 `input.value` 变化（**禁用 `force`**：force 会跳过可交互性检查，等于自己骗自己）。
 *
 * 断言顺序固定：**先断前一层让位（旧层不可命中 / 已从 DOM 移除），再断新层可用**。
 * 反序会假绿：新层还没上屏时旧层刚好消失，两条断言各自都“通过”，但用户看到的仍是旧层。
 *
 * 产品口径（PO，覆盖「改层级 / 调 DOM 顺序」那条路）：启动页职责只有「还在判定登录状态」的
 * 那一小段时间；一旦有结论（未登录 → AuthPanel；已登录 → 主界面；不可达 → boot-error-panel），
 * 启动页必须**从 DOM 移除**——不接受「两者都在 DOM 里，靠 z / 顺序决定谁盖谁」。
 * 因此链 ① 里有一句最硬的断言：登录面板可见时 `[data-splash]` 数量必须为 **0**。
 * 「常驻但降到下层」同样不合格（`elementFromPoint` 会绿），必须由这条数量断言挡下来。
 *
 * 视口**外置参数化**：后续 C 组只往 {@link FIRST_SCREEN_VIEWPORTS} 加行，断言体不动。
 */

interface ViewportRow {
  readonly name: string;
  readonly viewport: { width: number; height: number };
  /** 字号档标记（与 09/09b 同一口径：A 组只标档位，字号 token 生效属 C 组） */
  readonly fsScale: string;
}

/**
 * 必跑两档（派发单硬要求）：
 *  - `360×640@130%`：最小屏 + 最大字号，登录表单最容易溢出/被压；
 *  - `1080×2400@100%`：超长屏（宽视口也会走 md: 断点，覆盖「桌面尺寸下 fixed inset-0 阻断层」这条几何）。
 */
/**
 * C 组（item:66）只在这里加视口维度，断言体一行不动：
 *  - 6 档视口 × 3 档字号 = 18 行，覆盖「启动页与 AuthPanel 同为 --z-blocker、靠 DOM 顺序决胜」的修复；
 *  - 360×640@130%（最小屏 + 最大字号）与 1080×2400@100% 是派发单硬要求，保留在最前；
 *  - 其余 4 档为规范 §7.1 的 S1 基准 / S1″ 高危变体 / S2 平板竖 / S3 平板横。
 */
const C_GROUP_VIEWPORTS = [
  { name: '360x640', viewport: { width: 360, height: 640 } },
  { name: '1080x2400', viewport: { width: 1080, height: 2400 } },
  { name: '411x914', viewport: { width: 411, height: 914 } },
  { name: '360x800', viewport: { width: 360, height: 800 } },
  { name: '800x1280', viewport: { width: 800, height: 1280 } },
  { name: '1280x800', viewport: { width: 1280, height: 800 } }
] as const;
const C_GROUP_FS_SCALES = ['100', '115', '130'] as const;

export const FIRST_SCREEN_VIEWPORTS: readonly ViewportRow[] = C_GROUP_VIEWPORTS.flatMap((row) =>
  C_GROUP_FS_SCALES.map((fsScale) => ({
    name: `${row.name}-fs${fsScale}`,
    viewport: row.viewport,
    fsScale
  }))
);

/** 一次几何命中读数（全部在页面里算，避免「外面算的坐标」和「浏览器算的坐标」不是同一套） */
interface HitReadout {
  targetFound: boolean;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  /** `elementFromPoint` 命中的元素标签 / testid / 类名前 60 字（失败时贴进报错） */
  hitTag: string | null;
  hitTestId: string | null;
  hitClass: string | null;
  /** 命中元素是否就是目标控件或它的后代（按钮里的 <span>/<svg> 也算命中） */
  hitInsideTarget: boolean;
  /** 命中元素是否落在目标面板内 */
  hitInsideTargetPanel: boolean;
  /** 命中元素是否落在启动页 / 任意其他阻断层内 */
  hitInsideSplash: boolean;
  hitInsideAuthPanel: boolean;
  hitInsideTopBar: boolean;
}

const describeHit = (label: string, readout: HitReadout): string =>
  `${label}：几何中心 (${readout.centerX.toFixed(1)}, ${readout.centerY.toFixed(1)}), ` +
  `尺寸 ${readout.width.toFixed(1)}×${readout.height.toFixed(1)} → elementFromPoint 命中 ` +
  `<${readout.hitTag ?? 'null'}> testid=${readout.hitTestId ?? 'null'} class="${readout.hitClass ?? ''}"` +
  `（inside target=${readout.hitInsideTarget}, splash=${readout.hitInsideSplash}, ` +
  `authPanel=${readout.hitInsideAuthPanel}, topBar=${readout.hitInsideTopBar}）`;

/** 打目标控件的几何中心，读回 `elementFromPoint` 的命中链（面板归属一次返回） */
async function hitTestAtCenterOf(page: Page, selector: string): Promise<HitReadout> {
  return page.evaluate((sel) => {
    const target = document.querySelector(sel) as HTMLElement | null;
    const empty: HitReadout = {
      targetFound: false,
      centerX: 0,
      centerY: 0,
      width: 0,
      height: 0,
      hitTag: null,
      hitTestId: null,
      hitClass: null,
      hitInsideTarget: false,
      hitInsideTargetPanel: false,
      hitInsideSplash: false,
      hitInsideAuthPanel: false,
      hitInsideTopBar: false
    };
    if (!target) return empty;

    const rect = target.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(centerX, centerY) as HTMLElement | null;

    return {
      targetFound: true,
      centerX,
      centerY,
      width: rect.width,
      height: rect.height,
      hitTag: hit ? hit.tagName : null,
      hitTestId: hit ? (hit.dataset.testid ?? null) : null,
      hitClass: hit ? String(hit.className ?? '').slice(0, 60) : null,
      hitInsideTarget: hit ? hit === target || target.contains(hit) : false,
      hitInsideTargetPanel: hit ? hit.closest('[data-auth-panel], [data-testid="top-bar"]') !== null : false,
      hitInsideSplash: hit ? hit.closest('[data-splash]') !== null : false,
      hitInsideAuthPanel: hit ? hit.closest('[data-auth-panel]') !== null : false,
      hitInsideTopBar: hit ? hit.closest('[data-testid="top-bar"]') !== null : false
    };
  }, selector);
}

/** 打任意坐标（用于「旧层消失后，同一个几何点不再命中旧层」） */
async function hitTestAtPoint(
  page: Page,
  x: number,
  y: number
): Promise<Pick<HitReadout, 'hitTag' | 'hitTestId' | 'hitClass' | 'hitInsideSplash' | 'hitInsideAuthPanel'>> {
  return page.evaluate(
    ({ px, py }) => {
      const hit = document.elementFromPoint(px, py) as HTMLElement | null;
      return {
        hitTag: hit ? hit.tagName : null,
        hitTestId: hit ? (hit.dataset.testid ?? null) : null,
        hitClass: hit ? String(hit.className ?? '').slice(0, 60) : null,
        hitInsideSplash: hit ? hit.closest('[data-splash]') !== null : false,
        hitInsideAuthPanel: hit ? hit.closest('[data-auth-panel]') !== null : false
      };
    },
    { px: x, py: y }
  );
}

/** `document.activeElement` 的 testid（focus() 之后必须命中目标控件） */
async function activeElementTestId(page: Page): Promise<string | null> {
  return page.evaluate(
    () => (document.activeElement as HTMLElement | null)?.dataset?.testid ?? null
  );
}

/** 可手动放行的闸门（用于把「判定中」这一帧钉住，见链 ①） */
function createGate(): { promise: Promise<void>; release: () => void } {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

for (const row of FIRST_SCREEN_VIEWPORTS) {
  test.describe(`09d 首屏可见性 · ${row.name}`, () => {
    // 视口外置：C 组只加行，不改断言体
    test.use({ viewport: row.viewport });
    test.describe.configure({ timeout: 120_000 });

    test.beforeEach(async ({ page }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'android-standard',
        '09d 首屏可见性矩阵固定在 android-standard project 上跑，视口由 test.use 按行显式覆盖'
      );
      await page.addInitScript((scale) => {
        // 与 09/09b 同一口径：这里只标注字号档位（A 组不持有字号 token，C 组负责生效）
        document.documentElement.dataset.fsScale = scale;
      }, row.fsScale);
    });

    test('链① 未登录冷启动：判定中只有启动页；判定完成启动页销毁，登录输入可命中/可聚焦/可输入', async ({
      page
    }) => {
      await installMockedOnlineBackend(page);
      // 把 health 挂住 = 把「还在判定登录状态」这一帧钉住（启动页唯一合法存在窗口）。
      // 放行后走真实 requireLogin 路径落到 AuthPanel，不直接改 store。
      const healthGate = createGate();
      await page.route('**/api/v1/health', async (route) => {
        await healthGate.promise;
        await route.fallback();
      });

      await page.goto('/');

      // ── 判定中：启动页确实存在（证明后面那句「数量=0」不是因为启动页根本没渲染）
      await expect(page.locator('[data-splash]'), '判定中必须渲染启动页（data-splash 钩子）').toBeVisible();
      await expect(page.getByTestId('splash-progress'), '启动页本体（进度条）必须已上屏').toBeVisible();
      expect(
        await page.locator('[data-auth-panel]').count(),
        '判定中不该出现登录面板（两层同屏正是本单要消灭的形态）'
      ).toBe(0);

      // ── 判定完成：health 放行 → requireLogin() → AuthPanel
      healthGate.release();
      await expect(page.locator('[data-auth-panel]'), '未登录冷启动必须落到 AuthPanel').toBeVisible();

      // 【先断前一层让位】启动页必须已 **从 DOM 移除**（不是变透明、不是降到下层）
      const splashInDom = await page.evaluate(() => document.querySelectorAll('[data-splash]').length);
      expect(
        splashInDom,
        '判定完成后 [data-splash] 必须为 0 个：启动页要从 DOM 移除，而不是「留在下层/变透明」'
      ).toBe(0);
      expect(await page.locator('[data-splash]').count()).toBe(0);

      // 【再断新层可用】三件套：几何命中 + 焦点 + 真实输入
      const accountInput = page.getByTestId('auth-account-input');
      const passwordInput = page.getByTestId('auth-password-input');

      for (const testId of ['auth-account-input', 'auth-password-input', 'auth-submit-btn']) {
        const readout = await hitTestAtCenterOf(page, `[data-testid="${testId}"]`);
        expect(readout.targetFound, `目标控件 ${testId} 必须在 DOM 里`).toBe(true);
        expect(readout.hitInsideSplash, describeHit(`${testId} 中心点被启动页命中`, readout)).toBe(false);
        expect(readout.hitInsideAuthPanel, describeHit(`${testId} 中心点未落在登录面板内`, readout)).toBe(true);
        expect(readout.hitInsideTarget, describeHit(`${testId} 中心点没有命中控件本身`, readout)).toBe(true);
      }

      await accountInput.focus();
      expect(await activeElementTestId(page), 'focus() 之后 activeElement 必须是账号输入框').toBe(
        'auth-account-input'
      );
      await passwordInput.focus();
      expect(await activeElementTestId(page), 'focus() 之后 activeElement 必须是密码输入框').toBe(
        'auth-password-input'
      );

      // 真实输入（禁 force）：值必须变
      await accountInput.fill('demo');
      await expect(accountInput).toHaveValue('demo');
      await passwordInput.fill('stownest123');
      await expect(passwordInput).toHaveValue('stownest123');

      // 输入后仍然没人挡着（键盘弹起/高度变化后重新打一次几何中心）
      const submitReadout = await hitTestAtCenterOf(page, '[data-testid="auth-submit-btn"]');
      expect(submitReadout.hitInsideSplash, describeHit('填完表单后提交按钮中心点被启动页命中', submitReadout)).toBe(
        false
      );
      expect(submitReadout.hitInsideTarget, describeHit('填完表单后提交按钮中心点没有命中按钮', submitReadout)).toBe(
        true
      );
    });

    test('链② 登录成功：AuthPanel 让位（旧几何点不可命中），主壳成为唯一可交互层', async ({ page }) => {
      await installMockedOnlineBackend(page);
      await page.goto('/');

      // 前置：未登录落到登录面板（login 请求由 installMockedOnlineBackend 打桩）
      await expect(page.locator('[data-auth-panel]')).toBeVisible();
      expect(await page.locator('[data-splash]').count(), '登录面板可见时启动页不该存在').toBe(0);

      const accountInput = page.getByTestId('auth-account-input');
      const passwordInput = page.getByTestId('auth-password-input');
      const submitBtn = page.getByTestId('auth-submit-btn');

      // 登录前先证明登录层真的可用（真实点击，不带 force —— 点击本身就会做命中检查）
      await accountInput.fill('demo');
      await passwordInput.fill('stownest123');
      const submitCenterBeforeLogin = await hitTestAtCenterOf(page, '[data-testid="auth-submit-btn"]');
      expect(
        submitCenterBeforeLogin.hitInsideTarget,
        describeHit('登录前提交按钮中心点没有命中按钮', submitCenterBeforeLogin)
      ).toBe(true);
      await submitBtn.click();

      // ── 【先断前一层让位】AuthPanel 从 DOM 移除
      await expect(page.locator('[data-auth-panel]'), '登录成功后 AuthPanel 必须让位').toHaveCount(0);
      expect(await page.locator('[data-auth-panel]').count()).toBe(0);
      // 同一个几何坐标（登录按钮原来的中心）现在不能再命中登录层
      const afterLoginHit = await hitTestAtPoint(
        page,
        submitCenterBeforeLogin.centerX,
        submitCenterBeforeLogin.centerY
      );
      expect(
        afterLoginHit.hitInsideAuthPanel,
        `登录成功后原登录按钮中心仍被 AuthPanel 命中：<${afterLoginHit.hitTag}> ` +
          `testid=${afterLoginHit.hitTestId} class="${afterLoginHit.hitClass}"`
      ).toBe(false);
      expect(
        afterLoginHit.hitInsideSplash,
        `登录成功后原登录按钮中心被启动页命中：<${afterLoginHit.hitTag}> testid=${afterLoginHit.hitTestId}`
      ).toBe(false);
      expect(await page.locator('[data-splash]').count(), '登录成功后启动页不该回流').toBe(0);

      // ── 【再断新层可用】主壳顶栏控件可命中 → 真实点击打开搜索层 → 焦点 + 输入
      const toggleReadout = await hitTestAtCenterOf(page, '[data-testid="search-toggle-btn"]');
      expect(
        toggleReadout.hitInsideTopBar,
        describeHit('主壳搜索按钮中心点没有落在顶栏（主壳）内', toggleReadout)
      ).toBe(true);
      expect(
        toggleReadout.hitInsideTarget,
        describeHit('主壳搜索按钮中心点没有命中按钮', toggleReadout)
      ).toBe(true);

      await page.getByTestId('search-toggle-btn').click();
      const searchInput = page.getByTestId('search-input');
      await expect(searchInput).toBeVisible();

      const searchReadout = await hitTestAtCenterOf(page, '[data-testid="search-input"]');
      expect(searchReadout.hitInsideSplash, describeHit('搜索输入框中心点被启动页命中', searchReadout)).toBe(false);
      expect(searchReadout.hitInsideTarget, describeHit('搜索输入框中心点没有命中输入框', searchReadout)).toBe(true);

      await searchInput.focus();
      expect(await activeElementTestId(page), 'focus() 之后 activeElement 必须是搜索输入框').toBe('search-input');
      await searchInput.fill('药箱');
      await expect(searchInput).toHaveValue('药箱');
    });
  });
}
