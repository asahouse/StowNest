import { expect, type Locator, type Page } from '@playwright/test';

/** waitForViewportIdle 的轮询间隔（ms） */
const IDLE_POLL_INTERVAL_MS = 50;
/** 第二道判据的静默窗口：连续 400ms 无 rAF 驱动的 DOM/样式变更（ms） */
const IDLE_QUIET_WINDOW_MS = 400;
/** 第三道判据的几何/样式比对精度（px 小数位） */
const IDLE_RECT_PRECISION = 2;
/**
 * 默认总等待上限（ms）。
 *
 * 为何是 20000 而不是 5000：SpaceViewportEngine 的缓动是**按帧**收敛的（zoom 每帧只走 13%），
 * 从总览缩放到聚焦（1.0 → 1.85）需要约 ln(0.0008/0.85)/ln(0.87) ≈ 50 帧才能落到引擎自己的
 * 吸附门限 0.0008 以下。windows-latest + SwiftShader 的实测帧间隔是 110~130ms/帧
 * （PR #18 首轮 golden 失败日志：lastFrameAge=113ms、maxRafGap=313ms），50 帧≈ 5.5~6.5s，
 * 已超过 5000ms；localhost 快帧（17ms/帧）下同样过程只要 ~0.9s。
 * 所以这里给的是自适应等待的**天花板**（静止即返回，不会白等），不充当固定时长；
 * 它仍远小于单用例 45s 超时（golden 剧本另将上限提到 120s），且超时依然抛错。
 */
const DEFAULT_VIEWPORT_IDLE_TIMEOUT_MS = 20_000;
/** 第三道判据采样的 [data-testid] 节点上限（按 DOM 顺序） */
const IDLE_SAMPLE_NODE_LIMIT = 80;
/** 三道判据需连续通过的最小轮数（额外 50ms 观察，避免单帧巧合） */
const IDLE_REQUIRED_CONSECUTIVE_PASSES = 2;
/** canvas 已挂载但引擎探针缺失的容忍时长（ms）：超过即判为探针故障并抛错 */
const IDLE_PROBE_MISSING_GRACE_MS = 1000;
/** 无进展早停的采样间隔（ms） */
const IDLE_PROGRESS_SAMPLE_MS = 500;
/** 连续几次「无进展」采样后立即失败（3 次 × 500ms ≈ 1.5s） */
const IDLE_STALL_SAMPLES = 3;
/** 相对改善小于该比例（0.1%）则视为「无进展」（允许极小波动） */
const IDLE_PROGRESS_EPSILON = 0.001;
/** 无进展判定用的残差名字（与引擎 getMotionSnapshot().residuals 的 key 一致） */
const IDLE_RESIDUAL_KEYS = ['zoom', 'yaw', 'pitch', 'lookAt', 'drawerSlide'] as const;

/** 页面内探针状态（由 ensureIdleProbes 安装到 window.__STOWNEST_IDLE_PROBES__） */
interface IdleProbeState {
  installedAt: number;
  lastRafAt: number;
  rafCount: number;
  frameGapMax: number;
  lastMutationAt: number;
  mutationCount: number;
}

/** 引擎只读快照（SpaceViewportEngine.getMotionSnapshot 的子集） */
interface EngineMotionSnapshot {
  idle: boolean;
  lastFrameAt: number;
  rafScheduled: boolean;
  residuals: Record<string, number>;
}

/** 一次采样的完整读数：rAF/变更探针 + 引擎快照 + DOM 几何签名 */
interface ViewportProbeReadout extends IdleProbeState {
  now: number;
  /** 引擎只读探针快照；canvas 未挂载时为 null（见 canvasPresent） */
  engine: EngineMotionSnapshot | null;
  /** 视口 canvas 是否已在 DOM 里（启动页/登录页等状态天然没有 canvas） */
  canvasPresent: boolean;
  signature: Array<[string, string]>;
}

/** 无进展早停的一次采样（每 500ms 一次） */
interface IdleProgressSample {
  at: number;
  /** 不稳定性得分 = 最大残差 + frameDiff（任一变小都算有进展） */
  score: number;
  /** 卡住的主因（最大残差的名字，或 frameDiff） */
  dominantName: string;
  residuals: Record<string, number>;
  frameDiff: number;
}

export class SpaceShellPage {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  get splashOverlay(): Locator {
    return this.page
      .getByTestId('splash-overlay')
      .or(this.page.locator('div.fixed.inset-0.z-\\[60\\]'));
  }

  get splashEnterBtn(): Locator {
    return this.page
      .getByTestId('splash-enter-btn')
      .or(this.page.getByRole('button', { name: /进入我的屋企/ }));
  }

  get splashProgress(): Locator {
    // 注意：不能用 `.or('.splash-progress-fill')` 回退，命中轨道与子填充条两个不同元素会触发严格模式违例
    return this.page.getByTestId('splash-progress');
  }

  get replaySplashBtn(): Locator {
    return this.page
      .getByTestId('replay-splash-btn')
      .or(this.page.getByTitle('重播启动页'));
  }

  get householdSwitcher(): Locator {
    // 仅使用 data-testid：文案回退（/我的屋企|父母家/）会同时命中启动页「进入我的屋企」按钮，导致严格模式违例
    return this.page.getByTestId('household-switcher');
  }

  householdOption(householdId: number, fallbackName: string): Locator {
    return this.page
      .getByTestId(`household-option-${householdId}`)
      .or(this.page.locator('div.sheet-card button', { hasText: fallbackName }));
  }

  get alertToggleBtn(): Locator {
    return this.page
      .getByTestId('alert-toggle-btn')
      .or(this.page.getByTitle('空间提醒（过期预警与换季）'));
  }

  get alertPopover(): Locator {
    return this.page
      .getByTestId('alert-popover')
      .or(this.page.locator('div.sheet-card', { hasText: '空间状态提醒' }));
  }

  lensBtn(lens: 'normal' | 'expiry' | 'seasonal'): Locator {
    const labelMap = {
      normal: '常规视图',
      expiry: '过期预警',
      seasonal: '换季整理'
    } as const;
    return this.page
      .getByTestId(`lens-btn-${lens}`)
      .or(this.page.locator('div.sheet-card button', { hasText: labelMap[lens] }));
  }

  get searchToggleBtn(): Locator {
    return this.page
      .getByTestId('search-toggle-btn')
      .or(this.page.getByTitle('搜索全屋物品'));
  }

  get searchInput(): Locator {
    return this.page
      .getByTestId('search-input')
      .or(this.page.getByPlaceholder(/搜物品或房间/));
  }

  get searchCloseBtn(): Locator {
    return this.page
      .getByTestId('search-close-btn')
      .or(this.page.getByTitle('收起搜索栏'));
  }

  get scrubberTrack(): Locator {
    return this.page
      .getByTestId('room-scrubber-track')
      .or(this.page.getByTitle('上下拖动或点击切换房间区间'));
  }

  roomLabel(roomId: string, fallbackName: string): Locator {
    return this.page
      .getByTestId(`room-label-${roomId}`)
      .or(this.page.locator('button.vertical-text', { hasText: fallbackName }));
  }

  get canvas(): Locator {
    return this.page.getByTestId('space-canvas').or(this.page.locator('canvas'));
  }

  get xrayToggleBtn(): Locator {
    return this.page
      .getByTestId('xray-toggle-btn')
      .or(this.page.getByTitle('切换轻透视模式'));
  }

  get cameraResetBtn(): Locator {
    return this.page
      .getByTestId('camera-reset-btn')
      .or(this.page.getByTitle('重置建筑视角'));
  }

  pin(furnitureId: string, fallbackShortName: string): Locator {
    return this.page
      .getByTestId(`pin-${furnitureId}`)
      .or(this.page.locator('div.cursor-pointer', { hasText: fallbackShortName }));
  }

  get authPanel(): Locator {
    return this.page.getByTestId('auth-panel');
  }

  get authError(): Locator {
    return this.page.getByTestId('auth-error');
  }

  get authInfo(): Locator {
    return this.page.getByTestId('auth-info');
  }

  get authAccountInput(): Locator {
    return this.page.getByTestId('auth-account-input');
  }

  get authPasswordInput(): Locator {
    return this.page.getByTestId('auth-password-input');
  }

  get authSubmitBtn(): Locator {
    return this.page.getByTestId('auth-submit-btn');
  }

  get bootErrorPanel(): Locator {
    return this.page.getByTestId('boot-error-panel');
  }

  get enterDemoModeBtn(): Locator {
    return this.page.getByTestId('enter-demo-mode-btn');
  }

  get logoutBtn(): Locator {
    return this.page.getByTestId('logout-btn');
  }

  async gotoHome(): Promise<void> {
    await this.page.goto('/');
  }

  /** 仅关闭启动页，不做任何认证动作（PKG-01 登录态剧本需要断言 AuthPanel） */
  async dismissSplash(): Promise<void> {
    const enterBtn = this.splashEnterBtn;
    // 判定窗口内（`authBooting`）「进入我的屋企」是 disabled（item:78）：
    // 点它既不应该也不会有反应，直接等判定出结论后启动页被 `v-if` 从 DOM 卸载；
    // 回放态（判定已完成）才点它提前结束品牌回放。
    if (await enterBtn.isVisible().catch(() => false)) {
      if (await enterBtn.isEnabled().catch(() => false)) {
        await enterBtn.click({ timeout: 5000 }).catch(() => undefined);
      }
    }
    await this.page
      .locator('[data-testid="splash-overlay"]')
      .waitFor({ state: 'hidden', timeout: 12_000 })
      .catch(() => undefined);
    await this.page.waitForTimeout(350);
  }

  /**
   * PKG-01：去掉 demo 硬编码自动登录后，既有剧本需显式完成认证。
   * - 未登录（AuthPanel 可见）→ 用演示账号登录；
   * - 后端不可达（显式错误态）→ 点击开发态「进入演示模式」按钮回落本地 Mock。
   */
  async ensureSession(): Promise<void> {
    if (await this.authPanel.isVisible().catch(() => false)) {
      await this.login();
      return;
    }
    if (await this.enterDemoModeBtn.isVisible().catch(() => false)) {
      await this.enterDemoModeBtn.click();
      await expect(this.authPanel).toBeHidden();
    }
  }

  /** 关闭启动页 + 完成认证（既有剧本的统一入口） */
  async dismissSplashIfVisible(): Promise<void> {
    await this.dismissSplash();
    await this.ensureSession();
  }

  async submitLogin(account = 'demo', password = 'stownest123'): Promise<void> {
    await this.authAccountInput.fill(account);
    await this.authPasswordInput.fill(password);
    await this.authSubmitBtn.click();
  }

  async login(account = 'demo', password = 'stownest123'): Promise<void> {
    await this.submitLogin(account, password);
    await expect(this.authPanel).toBeHidden({ timeout: 15_000 });
  }

  async switchRoom(roomId: string, fallbackName: string): Promise<void> {
    await this.roomLabel(roomId, fallbackName).click();
    await this.waitForViewportIdle();
  }

  async selectLens(lens: 'normal' | 'expiry' | 'seasonal'): Promise<void> {
    await this.alertToggleBtn.click();
    await this.lensBtn(lens).click();
    await this.waitForViewportIdle();
  }

  /**
   * 等待 3D 视口真正静止（取代写死时长的 waitForTimeout）—— 三道判据同时通过才算静止：
   *
   * 1. 引擎 idle：`window.__STOWNEST_VIEWPORT__.getMotionSnapshot()` 的 `idle === true`
   *    （= `rafId === null`，Dirty-Flag 循环已停帧）且 `rafScheduled === false`；
   * 2. 400ms 静默窗口：rAF ticker 记录的帧循环仍在跑（lastRafAge 小）+ 400ms 内无任何 DOM/样式变更
   *    （MutationObserver 监听 subtree 的 childList/attributes/characterData）；
   * 3. 第二道可判定校验（idle 只覆盖引擎驱动）：[data-testid] 节点的 `getBoundingClientRect()` +
   *    关键计算样式（display/visibility/fontSize/zIndex）+ 文本前缀连续两帧完全相同。
   *
   * 取舍说明：
   * - `WebGLRenderer` 未开 `preserveDrawingBuffer`，`canvas.toDataURL()` 拿到的永远是空白帧，
   *   因此不能用它做像素比对；本实现改为「canvas 外层容器 + 关键 DOM 节点」的 rect/样式两帧比对，
   *   便宜（纯 evaluate，无截图开销）且能覆盖 setTimeout 驱动的红标/延迟刷新。
   * - 不把 opacity/transform 计入判据：`.cube-float`（floatCube）与 `.amber-pulse`（pulseRing）
   *   是永不停的 CSS 动画，计入只会把 400ms 窗口拖成必超时；它们由截图的 `animations: 'disabled'`
   *   冻结，与镜头/抽屉缓动无关。必要时可改成对目标元素做一次 Playwright 元素截图哈希，
   *   但每次截图有 30~80ms 成本且同样会踩到这两个无限动画，故不作为默认判据。
   * - 「连续 400ms 无 rAF」不能字面理解为 rAF 帧计数为 0：headless Chromium + SwiftShader 下
   *   自调度 ticker 是自由跑帧（实测 1.5s ≈ 262 帧），帧计数永不为 0。因此第二道判据用 ticker 记录
   *   帧龄/帧间隔来证明「帧循环还活着、不是被冻住/卡死」，用 MutationObserver 证明「这 400ms
   *   里确实没有任何 rAF 驱动的 DOM/样式变更」；两者的原始数字（lastRafAge / maxRafGap）都进超时报错。
   *
   * 超时**抛错**（不静默降级、不「截了就走」），文案同时给出「动画停不下来」与「机器慢」两类线索。
   *
   * 无进展早停（避免「动画真的停不下来」时白等满 20s）：每 500ms 采一次
   * `getMotionSnapshot().residuals` + `frameDiff`，若连续 3 次采样（≈1.5s）**没有任何**下降
   * （相对改善 < 0.1% 视为无波动）则立即失败，并在文案里指明卡住的残差与最近 3 次采样值。
   * 正常慢帧下残差是单调下降的（CI 128ms/帧时每 500ms ≈ 4 帧 ≈ 下降 43%），不会误杀。
   *
   * 关于「引擎探针缺失」：启动页 / 登录页 / boot-error 状态下 SpaceCanvas 未挂载，本来就没有 engine
   * 可以等（此时只有判据 2/3 生效，并在超时文案里标明 `canvas=absent`）；
   * 但 canvas 已在 DOM 里而探针始终缺失（例如生产构建关掉了 dev 探针、或 SpaceCanvas 忘了暴露）
   * 超过 1s 就**抛错**——那说明探针本身坏了，不能当“已静止”放过。
   */
  async waitForViewportIdle(timeoutMs = DEFAULT_VIEWPORT_IDLE_TIMEOUT_MS): Promise<void> {
    await this.ensureIdleProbes();

    let previousSignature: Array<[string, string]> | null = null;
    let lastReadout: ViewportProbeReadout | null = null;
    let lastFrameDiffRatio = 0;
    let consecutivePasses = 0;
    let canvasWithoutProbeSince: number | null = null;

    // 无进展早停状态（只在「确实卡住」时触发，正常慢帧不误杀）
    const progressHistory: IdleProgressSample[] = [];
    let lastProgressSampleAt: number | null = null;
    let lastProgressAt: number | null = null;
    let stallStreak = 0;

    const deadline = Date.now() + timeoutMs;

    while (Date.now() <= deadline) {
      const readout = await this.readIdleProbe();
      lastReadout = readout;

      lastFrameDiffRatio = diffSignatureRatio(previousSignature, readout.signature);
      previousSignature = readout.signature;

      const engine = readout.engine;
      // 探针在 canvas 已挂载时持续缺失 → 直接抛错（探针坏了，不降级为“已静止”）
      if (readout.canvasPresent && engine === null) {
        if (canvasWithoutProbeSince === null) canvasWithoutProbeSince = readout.now;
        const missingForMs = readout.now - canvasWithoutProbeSince;
        if (missingForMs > IDLE_PROBE_MISSING_GRACE_MS) {
          throw new Error(
            `viewport 探针缺失：canvas 已挂载 ${Math.round(missingForMs)}ms 但 window.__STOWNEST_VIEWPORT__ 不可用` +
              `（引擎 idle=absent, canvas=present, sampledTestIds=${readout.signature.length}）。` +
              '空间视口 E2E 探针只在 VITE dev / VITE_E2E_HOOKS=true 下暴露，请确认被测环境是 vite dev 且 SpaceCanvas 正常挂载。'
          );
        }
      } else {
        canvasWithoutProbeSince = null;
      }

      // 判据 1：引擎停帧（无待调度帧）；canvas 未挂载时没有引擎缓动可等，由判据 2/3 兜底
      const engineIdle =
        engine !== null
          ? engine.idle === true && engine.rafScheduled === false
          : !readout.canvasPresent;
      // 判据 2：帧循环还活着（lastRafAge/maxRafGap 进诊断）+ 400ms 内无 DOM/样式变更
      const rafAlive = readout.rafCount > 0 && readout.now - readout.lastRafAt <= IDLE_QUIET_WINDOW_MS;
      const quiet = rafAlive && readout.now - readout.lastMutationAt >= IDLE_QUIET_WINDOW_MS;
      // 判据 3：两帧几何/样式完全一致
      const framesEqual = previousSignature !== null && lastFrameDiffRatio === 0;

      if (engineIdle && quiet && framesEqual) {
        consecutivePasses += 1;
        if (consecutivePasses >= IDLE_REQUIRED_CONSECUTIVE_PASSES) return;
      } else {
        consecutivePasses = 0;
      }

      // 无进展早停：每 500ms 仅采样一次残差 / frameDiff，连续 3 次无下降就立即失败
      if (lastProgressSampleAt === null || readout.now - lastProgressSampleAt >= IDLE_PROGRESS_SAMPLE_MS) {
        const sample = buildIdleProgressSample(readout, lastFrameDiffRatio);
        const previousSample = progressHistory[progressHistory.length - 1];
        progressHistory.push(sample);
        if (progressHistory.length > IDLE_STALL_SAMPLES + 1) progressHistory.shift();
        lastProgressSampleAt = sample.at;
        lastProgressAt ??= sample.at;

        if (previousSample) {
          const improved = sample.score < previousSample.score * (1 - IDLE_PROGRESS_EPSILON);
          const grew = sample.score > previousSample.score * (1 + IDLE_PROGRESS_EPSILON);
          if (improved || grew) {
            // 有下降 = 在收敛；变大 = 目标被改了（不是卡住），两者都重置计数
            stallStreak = 0;
            lastProgressAt = sample.at;
          } else if (sample.score > 0) {
            stallStreak += 1;
          } else {
            // 得分已归 0（引擎 idle + 两帧一致），只差静默窗口，交给 20s 上限
            stallStreak = 0;
          }
        }

        if (stallStreak >= IDLE_STALL_SAMPLES) {
          throw new Error(
            describeIdleStall(
              progressHistory.slice(-(IDLE_STALL_SAMPLES + 1)),
              stallStreak,
              readout,
              readout.now - (lastProgressAt ?? sample.at)
            )
          );
        }
      }

      await this.page.waitForTimeout(IDLE_POLL_INTERVAL_MS);
    }

    throw new Error(describeIdleTimeout(timeoutMs, lastReadout, lastFrameDiffRatio));
  }

  /** 安装 rAF ticker + MutationObserver（幂等，整页只装一次；只观测，不驱动任何产品行为） */
  private async ensureIdleProbes(): Promise<void> {
    await this.page.evaluate(() => {
      const host = window as unknown as { __STOWNEST_IDLE_PROBES__?: IdleProbeState };
      if (host.__STOWNEST_IDLE_PROBES__) return;

      const now = performance.now();
      const state: IdleProbeState = {
        installedAt: now,
        lastRafAt: now,
        rafCount: 0,
        frameGapMax: 0,
        lastMutationAt: now,
        mutationCount: 0
      };
      host.__STOWNEST_IDLE_PROBES__ = state;

      // 自调度 rAF ticker：只记录帧时间戳与帧间隔（不改 DOM、不驱动任何产品行为）
      let previous = now;
      const tick = (frameTs: number): void => {
        const gap = frameTs - previous;
        previous = frameTs;
        if (gap > state.frameGapMax) state.frameGapMax = gap;
        state.lastRafAt = frameTs;
        state.rafCount += 1;
        window.requestAnimationFrame(tick);
      };
      window.requestAnimationFrame(tick);

      // 任何 DOM/样式/文本变更都算「rAF 驱动面还在动」（覆盖 canvas 之外的 Vue/CSS 侧调度）
      const observer = new MutationObserver(() => {
        state.lastMutationAt = performance.now();
        state.mutationCount += 1;
      });
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true
      });
    });
  }

  /** 采样一次：探针读数 + 引擎只读快照 + [data-testid] 节点几何/样式签名 */
  private async readIdleProbe(): Promise<ViewportProbeReadout> {
    return this.page.evaluate(
      ({ limit, precision }) => {
        const now = performance.now();
        const host = window as unknown as {
          __STOWNEST_IDLE_PROBES__?: IdleProbeState;
          __STOWNEST_VIEWPORT__?: { getMotionSnapshot?: () => EngineMotionSnapshot };
        };
        const state = host.__STOWNEST_IDLE_PROBES__;
        const engineProbe = host.__STOWNEST_VIEWPORT__;

        let engine: EngineMotionSnapshot | null = null;
        try {
          const snapshot = engineProbe?.getMotionSnapshot?.();
          if (snapshot) engine = snapshot;
        } catch {
          // 引擎已销毁（组件卸载）时探针可能已失活：按「无引擎快照」处理，由超时报错点明
          engine = null;
        }

        // 只比较布局几何 + 布局相关计算样式 + 文本前缀：不采样永不停的 transform/opacity 动画，
        // 又能捕捉 setTimeout 驱动的红标/延迟刷新带来的位置、显隐、文案变化。
        const signature: Array<[string, string]> = [];
        const nodes = Array.from(document.querySelectorAll('[data-testid]')).slice(0, limit);
        for (const el of nodes) {
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 48);
          signature.push([
            el.getAttribute('data-testid') ?? '',
            [
              rect.x.toFixed(precision),
              rect.y.toFixed(precision),
              rect.width.toFixed(precision),
              rect.height.toFixed(precision),
              style.display,
              style.visibility,
              style.fontSize,
              style.zIndex,
              text
            ].join(',')
          ]);
        }

        return {
          now,
          installedAt: state?.installedAt ?? now,
          lastRafAt: state?.lastRafAt ?? 0,
          rafCount: state?.rafCount ?? 0,
          frameGapMax: state?.frameGapMax ?? 0,
          lastMutationAt: state?.lastMutationAt ?? 0,
          mutationCount: state?.mutationCount ?? 0,
          engine,
          canvasPresent: document.querySelector('[data-testid="space-canvas"]') !== null,
          signature
        };
      },
      { limit: IDLE_SAMPLE_NODE_LIMIT, precision: IDLE_RECT_PRECISION }
    );
  }
}

/** 两帧 DOM 签名差异比例（0 = 完全一致；按节点计数，超时报错里以百分比展示） */
function diffSignatureRatio(
  previous: Array<[string, string]> | null,
  current: Array<[string, string]>
): number {
  if (previous === null) return current.length > 0 ? 1 : 0;
  const previousMap = new Map(previous);
  const currentIds = new Set(current.map(([testId]) => testId));
  let changed = 0;
  for (const [testId, value] of current) {
    if (previousMap.get(testId) !== value) changed += 1;
  }
  // 节点消失（testid 不在当前快照里）也算差异
  const removed = previous.filter(([testId]) => !currentIds.has(testId)).length;
  const total = Math.max(current.length, previous.length, 1);
  return (changed + removed) / total;
}

/**
 * 构造一次无进展采样：得分 = 最大残差 + frameDiff（两项任一变小都能算“有进展”）。
 * 得分 > 0 才参与「卡住」计数，得分归 0 时只差静默窗口，不在早停范围。
 */
function buildIdleProgressSample(
  readout: ViewportProbeReadout,
  frameDiffRatio: number
): IdleProgressSample {
  const residuals: Record<string, number> = {};
  for (const key of IDLE_RESIDUAL_KEYS) {
    const value = readout.engine?.residuals?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) residuals[key] = value;
  }

  let dominantName = 'frameDiff';
  let maxResidual = 0;
  for (const [name, value] of Object.entries(residuals)) {
    if (value > maxResidual) {
      maxResidual = value;
      dominantName = name;
    }
  }
  if (frameDiffRatio > maxResidual) dominantName = 'frameDiff';

  return {
    at: readout.now,
    score: maxResidual + frameDiffRatio,
    dominantName,
    residuals,
    frameDiff: frameDiffRatio
  };
}

/**
 * 无进展早停文案：指明是哪个残差卡住 + 最近 3 次采样值 + 当时的引擎/rAF 状态。
 * 形如：`viewport 停在未收敛状态：residual zoom 已 1500ms 无改善（最近：zoom=0.1837→0.1837→0.1836, frameDiff=3.6%→3.6%→3.6%）`
 */
function describeIdleStall(
  history: IdleProgressSample[],
  stallSamples: number,
  readout: ViewportProbeReadout,
  stalledMs: number
): string {
  const last = history[history.length - 1];
  const series = (pick: (sample: IdleProgressSample) => string): string =>
    history.slice(-IDLE_STALL_SAMPLES).map(pick).join('→');

  const stuckName = last?.dominantName ?? 'unknown';
  const residualSeries =
    stuckName === 'frameDiff'
      ? `frameDiff=${series((s) => `${(s.frameDiff * 100).toFixed(1)}%`)}`
      : `${stuckName}=${series((s) => (s.residuals[stuckName] ?? 0).toFixed(4))}`;
  const frameDiffSeries =
    stuckName === 'frameDiff' ? '' : `, frameDiff=${series((s) => `${(s.frameDiff * 100).toFixed(1)}%`)}`;

  const engine = readout.engine;
  const lastMutationAge = Math.round(readout.now - readout.lastMutationAt);
  const lastFrameAge = engine?.lastFrameAt ? Math.round(readout.now - engine.lastFrameAt) : -1;

  return [
    `viewport 停在未收敛状态：residual ${stuckName} 已 ${Math.round(stalledMs)}ms 无改善` +
      `（连续 ${stallSamples} 次 × ${IDLE_PROGRESS_SAMPLE_MS}ms 采样，改善 < ${IDLE_PROGRESS_EPSILON * 100}% 视为无波动；` +
      `最近：${residualSeries}${frameDiffSeries}）`,
    `诊断：引擎 idle=${engine ? engine.idle : 'absent'}, rafScheduled=${
      engine ? engine.rafScheduled : 'absent'
    }, lastFrameAge=${lastFrameAge >= 0 ? `${lastFrameAge}ms` : 'never'}, lastMutationAge=${lastMutationAge}ms, ` +
      `canvas=${readout.canvasPresent ? 'present' : 'absent'}, sampledTestIds=${readout.signature.length}`,
    '含义：残差不再下降说明缓动/目标在互相抵消或彻底冻住——不是「机器慢」（慢帧下残差仍单调下降），也不会再等到静止。'
  ].join('\n');
}

/**
 * 超时文案（缺一不可）：等待时长、最后观测残差、当时是否还有 rAF 在跑/帧龄、引擎 idle 状态。
 * 示例：`viewport 在 5000ms 内未静止（引擎 idle=true, lastRafAge=120ms, zoomResidual=0.0042, frameDiff=2.1%）`
 */
function describeIdleTimeout(
  timeoutMs: number,
  readout: ViewportProbeReadout | null,
  frameDiffRatio: number
): string {
  const frameDiff = `${(frameDiffRatio * 100).toFixed(1)}%`;
  if (!readout) {
    return `viewport 在 ${timeoutMs}ms 内未静止（引擎 idle=unknown, lastRafAge=unknown, frameDiff=${frameDiff}）：一次采样都没拿到，页面可能已崩溃/导航`;
  }

  const engine = readout.engine;
  const residuals = engine?.residuals ?? {};
  const topResiduals = Object.entries(residuals)
    .filter(([, value]) => Number.isFinite(value))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, value]) => `${name}Residual=${value.toFixed(4)}`)
    .join(', ');

  const lastRafAge = Math.round(readout.now - readout.lastRafAt);
  const lastMutationAge = Math.round(readout.now - readout.lastMutationAt);
  const lastFrameAge = engine?.lastFrameAt ? Math.round(readout.now - engine.lastFrameAt) : -1;
  const observedMs = Math.round(readout.now - readout.installedAt);
  const engineIdleLabel = engine ? `${engine.idle}` : readout.canvasPresent ? 'absent' : 'n/a(canvas 未挂载)';

  return [
    `viewport 在 ${timeoutMs}ms 内未静止（引擎 idle=${engineIdleLabel}, rafScheduled=${
      engine ? engine.rafScheduled : readout.canvasPresent ? 'absent' : 'n/a'
    }, canvas=${readout.canvasPresent ? 'present' : 'absent'}, lastRafAge=${lastRafAge}ms, lastFrameAge=${
      lastFrameAge >= 0 ? `${lastFrameAge}ms` : 'never'
    }, lastMutationAge=${lastMutationAge}ms, ${
      topResiduals || 'residuals=unavailable'
    }, frameDiff=${frameDiff}, maxRafGap=${Math.round(
      readout.frameGapMax
    )}ms, mutations=${readout.mutationCount}, sampledTestIds=${readout.signature.length}, 引擎探针=${
      engine ? 'present' : 'absent'
    }, 探针存活=${observedMs}ms）`,
    '诊断口径：引擎 idle=false 且 zoom/yaw/drawerSlide 残差大于门限（yaw/pitch/zoom 0.0008、抽屉 0.003）说明镜头/抽屉缓动没收敛；',
    '引擎 idle=true 但 frameDiff>0 或 lastMutationAge<400ms 说明 canvas 之外还有 Vue/CSS/setTimeout 在刷新；',
    'lastRafAge/maxRafGap 很大（例如 >200ms）则更像机器慢/主线程被占（CI 慢帧），而不是动画停不下来。'
  ].join('\n');
}
