import { expect, test, type Page } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import {
  GOLDEN_PROJECT_ORDER,
  GOLDEN_SCREENSHOTS_PER_PROJECT,
  GOLDEN_SCREENSHOTS_TOTAL,
  GOLDEN_STATE_IDS,
  appendGoldenCount,
  formatGoldenProjectHead,
  formatGoldenProjectSummary,
  formatGoldenRunSummary,
  goldenCountsDir,
  goldenStateCode,
  isGoldenProject,
  summarizeGoldenProject,
  summarizeGoldenRun,
  type GoldenCountStatus,
  type GoldenState
} from '../support/golden-counts';

/**
 * Lane D (Item #11) 与 PO 冻结视觉门禁剧本：
 * - 覆盖两档审签分辨率：390x844 (android-golden) 与 1440x900 (desktop-preview)；
 * - 统一采用 animations: 'disabled' 冻结 CSS 呼吸/进度动画 + 500ms Dirty-Flag 停帧等待；
 * - 覆盖 5 张核心 Golden Screenshots + 4 张补充状态规范截图。
 *
 * 基线平台 = win32（18 张 `*-win32.png` 冻结图，见 tests/e2e/README.md）。
 * CI：本剧本只在 `ci-e2e-security.yml` 的 `e2e-visual-golden` job（windows-latest）执行，
 * ubuntu 的 `e2e` job 以 `--grep-invert "Lane D Visual QA"` 排除本文件，
 * 避免用 Linux 渲染结果去比对 win32 冻结基线（那是纯粹的平台差异假红）。
 */
const GOLDEN_VIEWPORTS = new Set<string>(GOLDEN_PROJECT_ORDER);
/** 5 张核心 Golden 截图，按顺序在同一个用例内拍摄 */
const CORE_STATE_IDS: readonly GoldenState[] = [
  '01-splash-screen',
  '02-bedroom-overview',
  '03-medicine-focused',
  '04-expiry-lens-xray',
  '05-photo-scan-modal'
];

/**
 * 用例 → 它负责的 state 清单。
 *
 * 失败时用它判定「是哪个 state 失败了」，从而把 `failed` 与 `missing` 分开：
 * 用例跑到一半失败（比如 `03-medicine-focused` 的断言挂了），失败的 state 是 `failed`，
 * 而完全没被任何 attempt 记录过的 state 才是 `missing`（真·未执行）。
 */
function plannedStatesForTitle(title: string): readonly GoldenState[] {
  if (title.startsWith('Core 5 Golden Screenshots')) return CORE_STATE_IDS;
  const stateTest = /^Supplementary State (\d{2}):/.exec(title);
  if (!stateTest) return [];
  const stateCode = stateTest[1];
  return GOLDEN_STATE_IDS.filter((state) => state.startsWith(`${stateCode}-`));
}

/** 本次 attempt 内已记录过的 state（仅用于失败时定位「在飞」的 state；真值永远在 jsonl 里） */
let statesRecordedInThisAttempt = new Set<GoldenState>();
/** 本次 attempt 里是否已经记录过某个 state 的失败（像素比对失败），避免重复定性 */
let failedStateRecordedInThisAttempt: GoldenState | undefined;

/** 把一次 state 判定追加到 `test-results/golden-counts/<project>.jsonl`（一行一条） */
function recordGoldenState(state: GoldenState, status: GoldenCountStatus): void {
  const info = test.info();
  appendGoldenCount({
    state,
    testTitle: info.title,
    project: info.project.name,
    status,
    at: new Date().toISOString()
  });
  statesRecordedInThisAttempt.add(state);
  if (status === 'failed') failedStateRecordedInThisAttempt = state;
}

/**
 * 等全局 toast 完全消失（文本清空 + 过渡结束 opacity=0）。
 *
 * **在共享截图入口 `expectGolden()` 里统一调用**：golden 基线只允许包含稳定 UI，
 * 而 toast 是「定时自动消失」的一次性状态（`store.showToast` → 2.6s 后清空）。它是否还在屏幕上
 * 完全取决于抓图时机，于是同一个 state 会在「有 toast / 无 toast」之间随机摇摆——
 * 这等于我们把一个不确定输入烤进基线，下一个带 toast 的 state 必然偶发判红
 * （实测那个 lens 切换 toast 占 `android-golden` viewport 的 1.33%，而门禁阈值是 1.5%，
 * 余量只剩 0.17pp）。
 *
 * 放在 `expectGolden()` 里而不是某个 state 的调用点，是为了「不靠人记得」：
 * 所有 state 都要经过这里（无 toast 时是快速直通：文案本来就是空、opacity 本来就是 0）。
 * 它只等待/不改任何断言——`maxDiffPixelRatio`、截图参数、state 覆盖全部原样。
 *
 * 静默窗口 `TOAST_QUIET_MS`：只看到「此刻没有 toast」还不够——`toHaveText('')` 可能命中
 * 「刚点完按钮、提示还没渲染出来的同一帧」，于是漏掉紧随其后上屏的 toast（18 个 state 全量清查时
 * 实测到过这种情况）。所以要求连续一个静默窗口内都没有 toast 才放行。
 */
const TOAST_QUIET_MS = 350;

async function waitForToastGone(page: Page, timeoutMs = 15_000): Promise<void> {
  const toast = page.getByTestId('toast');
  await expect(toast, 'golden 截图前必须能定位到全局 toast 容器').toHaveCount(1);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await expect(toast, 'golden 截图前 toast 文案必须已清空（瞬时提示不进基线）').toHaveText('', {
      timeout: timeoutMs
    });
    await expect
      .poll(
        async () => Number(await toast.evaluate((el) => getComputedStyle(el as HTMLElement).opacity)),
        { timeout: timeoutMs, message: 'golden 截图前 toast 必须已完成淡出（opacity=0）' }
      )
      .toBe(0);
    // 静默期双重确认：`toHaveText('')` 可能命中「刚点完按钮、toast 还没渲染出来的同一帧」，
    // 于是漏掉紧随其后出现的提示。隔 350ms 再看一次仍然为空/全透明，才放行截图。
    await page.waitForTimeout(TOAST_QUIET_MS);
    const stillEmpty = (await toast.innerText()).trim() === '';
    const stillTransparent =
      Number(await toast.evaluate((el) => getComputedStyle(el as HTMLElement).opacity)) === 0;
    if (stillEmpty && stillTransparent) return;
    if (Date.now() > deadline) {
      throw new Error(`toast 在 ${timeoutMs}ms 内没有稳定退净（静默窗口 ${TOAST_QUIET_MS}ms 内仍然出现）`);
    }
  }
}

/**
 * 启动页**自动消失**定时器的值（wall-clock，与 `apps/mobile/src/components/SplashScreen.vue`
 * 的 `scheduleAutoDismiss()` 里的 `window.setTimeout(..., 2300)` 对齐）。
 *
 * 为什么 e2e 需要知道这个常量：`/health` 被挂住只能把 `authState` 钉在 `loading`，
 * 钉不住组件内这条**兜底**定时器 —— 它到点就把启动页从 `opacity-100` 切成 `opacity-0`
 * （元素仍在 DOM 里，`toBeVisible()` 也仍然为真，因为 Playwright 的可见性判定不看 opacity）。
 * 于是「起跑慢一点 / runner 卡一下」就会拍到一张纯色空白底片。实测（windows-latest，PR #51）：
 * actual 2743 字节纯奶油底 vs 基线 13956 字节，7289px / 3%，而且**失败当刻**的截图也是空白
 * ——证明不是瞬时抖动，是启动页已经淡出。
 */
const SPLASH_AUTO_DISMISS_MS = 2300;

/**
 * 把启动页的**自动消失**定时器捏住（只针对这一条，按 delay 精确匹配），让 01 的抓图时点
 * 由测试决定，而不是由 runner 的快慢决定。
 *
 * 为什么要捏住而不是「尽量早拍」：抓图前还要等 golden 的统一稳定条件（toast 退净 + 视口 idle），
 * 这些耗时在慢 runner 上没有上界；「早一点」永远是概率，不是不变式。
 *
 * 不会悄悄失效：调用方在抓图**之前**硬断言 `[data-splash]` 的 `opacity === 1`。
 * 如果启动页将来改了实现（换了 delay 或换了机制），本守卫就捏不住，
 * 那条断言会立刻失败并指向这里，而不是拍一张空白底片混过去。
 *
 * 抓完 01 立刻 `release()`（只翻开关，不补跑被吞掉的定时器）：02 起的路径与原来完全一致。
 */
async function holdSplashAutoDismiss(page: Page): Promise<{ release: () => Promise<number> }> {
  await page.addInitScript((dismissMs: number) => {
    const host = window as unknown as {
      __stownestSplashHold?: { dismissMs: number; held: number; released: boolean };
    };
    host.__stownestSplashHold = { dismissMs, held: 0, released: false };
    const nativeSetTimeout = window.setTimeout.bind(window);
    window.setTimeout = ((
      handler: TimerHandler,
      timeout?: number,
      ...args: unknown[]
    ) => {
      const state = host.__stownestSplashHold;
      if (state && !state.released && timeout === state.dismissMs) {
        state.held += 1;
        return 0;
      }
      return nativeSetTimeout(handler as never, timeout, ...(args as never[]));
    }) as typeof window.setTimeout;
  }, SPLASH_AUTO_DISMISS_MS);

  return {
    release: () =>
      page.evaluate(() => {
        const host = window as unknown as {
          __stownestSplashHold?: { held: number; released: boolean };
        };
        if (!host.__stownestSplashHold) return -1;
        host.__stownestSplashHold.released = true;
        return host.__stownestSplashHold.held;
      })
  };
}

/**
 * 统一封装截图断言：保留原有的 animations/maxDiffPixelRatio 冻结参数（不放宽），
 * 并在每次真正执行 `toHaveScreenshot` 之后把「该 state 已 captured」落盘。
 * 落盘而不是进程内 ++：worker 因 retry 重启不会归零，多 worker 并发也不会互相覆盖。
 * 基线缺失时 Playwright 自身会写 actual 并失败，本封装不会吞掉任何失败（照旧 rethrow）。
 */
async function expectGolden(page: Page, name: string): Promise<void> {
  const state = name.replace(/\.png$/, '');
  try {
    // 统一稳定条件：任何 state 截图前都先等定时消失的瞬时提示退净（见 waitForToastGone 注释）。
    // 放在 try 内：万一 toast 迟迟不退，也照旧按「该 state 失败」定性，不会被误判成 missing。
    await waitForToastGone(page);
    await expect(page).toHaveScreenshot(name, {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015
    });
  } catch (error) {
    recordGoldenState(state, 'failed');
    throw error;
  }
  recordGoldenState(state, 'captured');
  const summary = summarizeGoldenProject(test.info().project.name);
  console.log(
    `[golden] captured ${name} (project=${summary.project} captured=${summary.captured.length}/${GOLDEN_SCREENSHOTS_PER_PROJECT} this run, source=test-results/golden-counts/)`
  );
}

// 平台门控（PR #1 方案 A）：基线仅在 win32 冻结，本地 Linux/macOS 跳过并打印明确原因；
// CI 一律不命中此分支（CI 的 Golden 只在 windows-latest 的 e2e-visual-golden job 执行）。
test.skip(
  process.platform !== 'win32' && !process.env.CI,
  'golden 基线为 win32 冻结；Linux/macOS 请在 CI 的 windows-latest job 查看'
);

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
  /**
   * 单用例上限从全局 45s 提到 120s：只给「自适应等待」留够窗口，不改任何断言/容差。
   * 根据：windows-latest + SwiftShader 实测 110~130ms/帧，聚焦缩放的缓动需要 ~50 帧（≈6s），
   * Core-5 用例里有多处镜头/抽屉过渡，45s 会被这些真实耗时吃掉（PR #18 首轮失败日志：
   * viewport 在 5000ms 内未静止（引擎 idle=false, zoomResidual=0.0057, frameDiff=3.6%, maxRafGap=313ms））。
   * 单次等待仍有 20000ms 硬上限且超时必抛错，截图次数与跳过数不变。
   */
  test.describe.configure({ timeout: 120_000 });
  test.beforeAll(({}, workerInfo) => {
    console.log(
      `[golden] beforeAll project=${workerInfo.project.name} platform=${process.platform} CI=${process.env.CI ?? 'false'} countsDir=${goldenCountsDir()} expectedStates=${GOLDEN_STATE_IDS.length} expectedTotal=${GOLDEN_SCREENSHOTS_TOTAL}`
    );
  });

  test.afterAll(({}, workerInfo) => {
    const project = workerInfo.project.name;
    if (!isGoldenProject(project)) {
      console.log(`[golden] project=${project} is not a golden viewport; golden counts not asserted`);
      return;
    }
    // 从落盘 jsonl 汇总（重试/worker 重启都不会丢之前的记录）
    const summary = summarizeGoldenProject(project);
    console.log(formatGoldenProjectSummary(summary));
    const isLastGoldenProject = project === GOLDEN_PROJECT_ORDER[GOLDEN_PROJECT_ORDER.length - 1];
    // 跨 project 汇总行只在最后一个 Golden 视口收尾时打印（中途打印会把「还没跑的视口」读成 missing）
    if (isLastGoldenProject) console.log(formatGoldenRunSummary(summarizeGoldenRun()));

    // 防假绿 1：单档视口全部 state（见 GOLDEN_STATE_IDS）必须全部 captured（failed / missing / skipped 都为 0）
    const problems: string[] = [];
    if (summary.failed.length > 0) {
      problems.push(`失败 state: ${summary.failed.join(',')}（该 state 用例失败）`);
    }
    if (summary.missing.length > 0) {
      problems.push(`未执行 state: ${summary.missing.map(goldenStateCode).join(',')}`);
    }
    if (summary.skipped.length > 0) {
      problems.push(`跳过 state: ${summary.skipped.map(goldenStateCode).join(',')}（期望 skipped=0）`);
    }
    if (summary.captured.length !== GOLDEN_SCREENSHOTS_PER_PROJECT) {
      problems.push(
        `captured=${summary.captured.length}/${GOLDEN_SCREENSHOTS_PER_PROJECT}（覆盖不降：每档视口 ${GOLDEN_SCREENSHOTS_PER_PROJECT} 个 state 必须全部通过像素比对）`
      );
    }
    if (problems.length > 0) {
      throw new Error(`${formatGoldenProjectHead(summary)} → ${problems.join('；')}`);
    }

    // 防假绿 2：最后一个 Golden 视口收尾时，跨 project 汇总必须恰好 GOLDEN_SCREENSHOTS_TOTAL 张、skipped=0
    if (isLastGoldenProject) {
      const run = summarizeGoldenRun();
      const aggregateProblems: string[] = [];
      if (run.captured !== GOLDEN_SCREENSHOTS_TOTAL) {
        aggregateProblems.push(
          `captured=${run.captured}/${GOLDEN_SCREENSHOTS_TOTAL}（${GOLDEN_PROJECT_ORDER.join(' + ')} 汇总必须 ${GOLDEN_SCREENSHOTS_TOTAL} 张）`
        );
      }
      if (run.skipped !== 0) {
        aggregateProblems.push(`skipped=${run.skipped}（期望 skipped=0）`);
      }
      if (aggregateProblems.length > 0) {
        throw new Error(`${formatGoldenRunSummary(run)} → ${aggregateProblems.join('；')}`);
      }
    }
  });

  test.beforeEach(({}, testInfo) => {
    test.skip(
      !GOLDEN_VIEWPORTS.has(testInfo.project.name),
      'Golden screenshot gates run specifically on android-golden (390x844) and desktop-preview (1440x900)'
    );
    statesRecordedInThisAttempt = new Set<GoldenState>();
    failedStateRecordedInThisAttempt = undefined;
  });

  /**
   * 用例失败但没走到 `toHaveScreenshot`（例如点击/等待超时）时，把「在飞」的那个 state 记成 failed：
   * 该 state 的用例确实失败了、可能一张都没拍，这**不是**「未执行」，不能报成 missing。
   * 若失败已经由 expectGolden 记成 failed（像素比对失败），这里不再补记，
   * 让后面真正没开始的 state 保持 missing（没跑过就是没跑过）。
   */
  test.afterEach(({}, testInfo) => {
    const project = testInfo.project.name;
    if (!isGoldenProject(project)) return;
    const planned = plannedStatesForTitle(testInfo.title);
    if (planned.length === 0) return;
    if (testInfo.status === 'skipped') {
      for (const state of planned) recordGoldenState(state, 'skipped');
      return;
    }
    if (testInfo.status === testInfo.expectedStatus) return;
    if (failedStateRecordedInThisAttempt) return;
    const inFlight = planned.find((state) => !statesRecordedInThisAttempt.has(state));
    if (inFlight) recordGoldenState(inFlight, 'failed');
  });

  test('Core 5 Golden Screenshots (01-splash ~ 05-photo-scan-modal)', async ({ page }) => {
    // 01-splash 的**抓图时点**（item:71 / 09d）：启动页只在「还在判定登录状态」（`authBooting`）
    // 这一个窗口内存在于 DOM，判定一有结论（未登录 → AuthPanel、已登录 → 主界面、不可达 → boot-error）
    // 就从 DOM 移除。所以这里把 `/health` 挂住，让 `authState` 停在 `loading`，在启动页唯一合法的
    // 存在窗口里截图；截完再放行（abort → boot-error 态 → 演示模式，02 起与旧路径一致）。
    //
    // 为什么基线像素不受影响：启动页根节点是 `studio-grid`（`background-color: var(--bg-studio)` 不透明），
    // 抓图时它下面有没有别的内容根本不可见；本文件其余 17 张与其他参数（`maxDiffPixelRatio`、
    // `animations: 'disabled'`、viewports）一律未改。
    let releaseHealth!: () => void;
    const healthGate = new Promise<void>((resolve) => {
      releaseHealth = resolve;
    });
    // 01 抓图时点守卫：捏住启动页自身的 2300ms 自动消失定时器（说明见 holdSplashAutoDismiss）。
    // 必须在 `gotoHome()` **之前**装：addInitScript 要赶在应用脚本之前生效。
    const splashHold = await holdSplashAutoDismiss(page);
    await page.route('**/api/v1/health', async (route) => {
      await healthGate;
      await route.abort('failed');
    });
    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);

    await shell.gotoHome();
    await shell.waitForViewportIdle();

    // 01: Splash Screen（判定中：启动页是唯一的阻断层）
    await expect(shell.splashOverlay).toBeVisible();
    // 抓图前硬断言：启动页面**完全不透明**。绿色分支说明自动消失定时器已被 holdSplashAutoDismiss 捏住；
    // 一旦这条开始失败 → 启动页的自动消失实现变了（delay 或机制），请同步 SPLASH_AUTO_DISMISS_MS /
    // holdSplashAutoDismiss，而不是放宽这里或重定基线。
    await expect(
      shell.splashOverlay,
      '启动页必须在抓图时点保持 opacity=1（若失败：见 SPLASH_AUTO_DISMISS_MS 的守卫说明）'
    ).toHaveCSS('opacity', '1');
    await expectGolden(page, '01-splash-screen.png');
    // 抓完立刻放行：02 起的路径（releaseHealth → boot-error → 演示模式）与原来完全一致
    await splashHold.release();

    // 放行判定 → 启动页必须从 DOM 销毁（09d 的硬口径；这里顺带守住，避免 02 起拍到半透明残留）
    releaseHealth();
    await expect(page.locator('[data-splash]')).toHaveCount(0);
    await expect(shell.bootErrorPanel).toBeVisible();

    // 02: Bedroom Overview + Pins + RoomScrubber
    await shell.dismissSplashIfVisible();
    await shell.waitForViewportIdle();
    await expectGolden(page, '02-bedroom-overview.png');

    // 03: Medicine Drawer Focused + Inverted Room Return Label
    await sheet.furnitureCard('药箱').click();
    await shell.waitForViewportIdle();
    await expectGolden(page, '03-medicine-focused.png');

    // 04: Expiry Lens + X-Ray Overlay
    await shell.selectLens('expiry');
    await shell.xrayToggleBtn.click();
    await shell.waitForViewportIdle();
    await expectGolden(page, '04-expiry-lens-xray.png');

    // 05: AI Photo Scan Modal
    await shell.xrayToggleBtn.click();
    await shell.selectLens('normal');
    await sheet.openPhotoScanModal();
    // toast 退净已由共享入口 expectGolden() 统一保证（这里不再单独调用，避免两处）
    await shell.waitForViewportIdle();
    await expectGolden(page, '05-photo-scan-modal.png');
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
    await shell.waitForViewportIdle();

    await expectGolden(page, '06-state-empty-room.png');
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
    await shell.waitForViewportIdle();

    await expectGolden(page, '07-state-empty-drawer.png');
  });

  test('Supplementary State 08: Offline Banner & Family View', async ({ page }) => {
    await page.route('**/api/v1/health', (route) => route.abort('failed'));
    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);

    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await sheet.tab('family').click();
    await shell.waitForViewportIdle();

    await expectGolden(page, '08-state-offline-banner.png');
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
    await shell.waitForViewportIdle();

    await expectGolden(page, '09-state-viewer-readonly.png');
  });

  test('Supplementary State 10: SpaceBuilder Step 1 (room sizing)', async ({ page }) => {
    // 固定 coach 为「已关闭」（localStorage 标记），避免一次性引导卡在不同视口遮挡/漂移基线
    await page.addInitScript(() => {
      window.localStorage.setItem('spaceBuilderCoachDismissed', JSON.stringify({ '1001:1': true }));
    });
    await setupMockedOnlineSnapshot(page, {
      householdId: 1001,
      name: '我的屋企',
      myRole: 'OWNER',
      snapshotVersion: 1,
      members: [{ userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role: 'OWNER' }],
      rooms: [],
      items: [],
      logs: []
    });

    const shell = new SpaceShellPage(page);
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await shell.waitForViewportIdle();

    // 一次性 coach 已通过本地标记关闭（不进入本状态基线）
    await expect(page.getByTestId('space-builder-coach')).toHaveCount(0);
    await expect(page.getByTestId('empty-household-no-room')).toBeVisible();

    await page.getByTestId('space-builder-start').click();
    const overlay = page.locator('[data-overlay-task="spaceEdit"]');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('data-builder-step', '1');
    await expect(page.locator('[data-room-handle="corner"]')).toHaveCount(4);
    await expect(page.locator('[data-room-handle="edge"]')).toHaveCount(4);

    // 点主卧预设：草稿 4.20×3.60（15.12 ㎡），只改草稿不写库
    await page.getByTestId('builder-preset-master').click();
    await expect(page.getByTestId('room-ruler')).toHaveText('4.20 m × 3.60 m · 15.12 ㎡');
    await expect(page.getByTestId('room-ruler-3d')).toHaveText('4.20 m × 3.60 m · 15.12 ㎡');
    await shell.waitForViewportIdle();
    await expectGolden(page, '10-space-builder-step1.png');
  });

  test('Supplementary State 11: SpaceBuilder Step 2 (furniture tray)', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('spaceBuilderCoachDismissed', JSON.stringify({ '1001:1': true }));
    });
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
          areaSqm: 25.92,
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
    await shell.waitForViewportIdle();

    await expect(page.getByTestId('space-builder-coach')).toHaveCount(0);
    await expect(page.getByTestId('empty-room-no-furniture')).toBeVisible();

    await page.getByTestId('space-builder-start').click();
    const overlay = page.locator('[data-overlay-task="spaceEdit"]');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('data-builder-step', '2');
    await expect(page.getByTestId('builder-furniture-tray')).toBeVisible();
    await expect(page.locator('[data-testid^="builder-template-"]')).toHaveCount(6);
    await shell.waitForViewportIdle();
    await expectGolden(page, '11-space-builder-step2.png');
  });

  test('Supplementary State 12: SpaceBuilder Step 3 (compartments)', async ({ page }) => {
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
          areaSqm: 25.92,
          sortOrder: 0,
          size: { w: 5.4, d: 4.8 },
          furnitures: [
            {
              id: '1002',
              roomId: '101',
              name: '多层抽屉柜',
              shortName: '抽屉柜',
              subtitle: '搭空间收纳格金基线',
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
                  name: '常备药',
                  kind: 'drawer',
                  localOffset: [0, 0.28, 0.02],
                  size: [1.22, 0.4, 0.6],
                  slideDir: [0, 0, 0.52]
                },
                {
                  id: '10004',
                  furnitureId: '1002',
                  parentId: null,
                  name: '常用工具',
                  kind: 'drawer',
                  localOffset: [0, -0.22, 0.02],
                  size: [1.22, 0.4, 0.6],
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
    await shell.gotoHome();
    await shell.dismissSplashIfVisible();
    await shell.waitForViewportIdle();

    await page.getByTestId('alert-toggle-btn').click();
    await page.getByTestId('space-edit-entry').click();
    const overlay = page.locator('[data-overlay-task="spaceEdit"]');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('data-builder-step', '2');
    await page.getByTestId('builder-step-3').click();
    await expect(overlay).toHaveAttribute('data-builder-step', '3');
    await expect(page.getByTestId('builder-compartment-row-10003')).toBeVisible();
    await expect(page.getByTestId('builder-compartment-row-10004')).toBeVisible();
    await expect(page.locator('[data-highlighted-compartment]')).toHaveCount(1);
    await shell.waitForViewportIdle();
    await expectGolden(page, '12-space-builder-step3.png');
  });
});
