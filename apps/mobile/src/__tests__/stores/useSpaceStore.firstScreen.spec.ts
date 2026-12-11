import { createPinia, setActivePinia } from 'pinia';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * item:71 / 09d —— 启动页**存在窗口**（`authBooting`）的 store 级守卫。
 *
 * 端侧几何证据在 `tests/e2e/specs/09d-auth-first-screen.spec.ts`（`elementFromPoint` + focus + 真实输入），
 * 这里补的是「窗口开关本身」的毫秒级单元证据：
 *  - 冷启动默认在判定窗口内（启动页可渲染）；
 *  - 判定一有结论（未登录 / 致命错误 / 演示模式）就关闭窗口 —— 注意 `bootstrap()` 有多条 `return`
 *    分支，任何分支漏关都会让启动页常驻，所以三条路径都各断言一次；
 *  - 登录后的「重播启动页」只挂视觉层 + 粘滞挂载位，**不重开**判定窗口
 *    （否则登录面板存在时又会出现 `[data-splash]`，把 09d 的硬口径打回去）。
 */
const mockApiClient = vi.hoisted(() => ({
  health: vi.fn(),
  getToken: vi.fn(),
  setToken: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  getSnapshot: vi.fn(),
  subscribeHouseholdEvents: vi.fn(() => () => undefined)
}));

vi.mock('@/services/apiClient', () => ({
  apiClient: mockApiClient,
  ApiError: class ApiError extends Error {
    readonly status: number;
    readonly code: string;
    constructor(message: string, status: number, code: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }
}));

vi.mock('@/services/nativeBridge', () => ({
  nativeBridge: {
    isNative: vi.fn(() => false),
    triggerDetentHaptic: vi.fn(async () => undefined),
    captureCompartmentPhoto: vi.fn(async () => null),
    scheduleExpiryReminder: vi.fn(async () => undefined)
  }
}));

const { useSpaceStore, REPLAY_AUTO_DISMISS_MS, BOOT_DEADLINE_MS } = await import(
  '@/stores/useSpaceStore'
);

describe('useSpaceStore · 首屏启动页窗口（item:71 / 09d）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('冷启动默认处于判定窗口：authBooting=true（启动页可渲染），且未进入回放挂载态', () => {
    const store = useSpaceStore();
    expect(store.authBooting).toBe(true);
    expect(store.splashVisible).toBe(true);
    expect(store.splashReplayMounted).toBe(false);
  });

  it('判定结论=未登录：bootstrap 结束即关闭窗口（启动页该从 DOM 移除）', async () => {
    mockApiClient.health.mockResolvedValue({ status: 'UP' });
    mockApiClient.getToken.mockReturnValue(null);

    const store = useSpaceStore();
    await store.bootstrap();

    expect(store.authState).toBe('unauthenticated');
    expect(store.authBooting).toBe(false);
    expect(store.splashVisible).toBe(false);
  });

  it('判定结论=服务端不可达（error 分支提前 return）：窗口同样必须关闭', async () => {
    mockApiClient.health.mockRejectedValue(new Error('Network offline'));

    const store = useSpaceStore();
    await store.bootstrap();

    expect(store.authState).toBe('error');
    expect(store.authBooting).toBe(false);
    expect(store.splashVisible).toBe(false);
  });

  it('判定结论=演示模式（VITE_USE_MOCK 提前 return）：窗口同样必须关闭', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true');

    const store = useSpaceStore();
    await store.bootstrap();

    expect(store.authState).toBe('mock');
    expect(store.authBooting).toBe(false);
    expect(store.splashVisible).toBe(false);
  });

  it('重试连接会重新打开窗口（判定中才允许启动页存在，用完即关）', async () => {
    mockApiClient.health.mockRejectedValueOnce(new Error('Network offline'));
    mockApiClient.health.mockResolvedValueOnce({ status: 'UP' });
    mockApiClient.getToken.mockReturnValue(null);

    const store = useSpaceStore();
    await store.bootstrap();
    expect(store.authBooting).toBe(false);

    const pending = store.bootstrap();
    // 同一个同步 tick 内窗口已经重新打开（启动页重新挂载），判定结束后再关闭
    expect(store.authBooting).toBe(true);
    expect(store.splashVisible).toBe(true);
    await pending;
    expect(store.authBooting).toBe(false);
    expect(store.authState).toBe('unauthenticated');
  });

  it('replaySplash 只挂视觉层与粘滞挂载位，不重开判定窗口', async () => {
    // 回放入口只在主界面（已登录 / 演示模式）可达：先走完一次判定，窗口已关闭
    vi.stubEnv('VITE_USE_MOCK', 'true');
    const store = useSpaceStore();
    await store.bootstrap();
    expect(store.authBooting).toBe(false);

    store.replaySplash();

    expect(store.splashReplayMounted).toBe(true);
    expect(store.splashVisible).toBe(true);
    // 关键：登录态判定不可被「重播启动页」重新打开，否则 AuthPanel 存在时又会有 [data-splash]
    expect(store.authBooting).toBe(false);
  });

  it('登出会清掉回放挂载位：登录面板出现时不得再有 [data-splash] 残留', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true');
    const store = useSpaceStore();
    await store.bootstrap();
    store.replaySplash();
    expect(store.splashReplayMounted).toBe(true);

    await store.logout();

    expect(store.authState).toBe('unauthenticated');
    expect(store.splashReplayMounted).toBe(false);
    expect(store.splashVisible).toBe(false);
  });
});

/**
 * item:78 —— 判定慢于 2.3s 时「启动页不得被 wall-clock 定时器藏掉」，15s 上限必须落成**错误态**。
 *
 * 这一组是 09h E2E（真实 `/health` 延迟 + 截图）的毫秒级对照：E2E 证明「屏幕上是什么」，
 * 这里证明「状态机里是什么」——两者都要，缺一个就可能出现「store 好了但界面还是白的」或
 * 「界面好了但晚到的判定又把它覆盖回去」。
 */
describe('useSpaceStore · 判定上限与晚到结论（item:78）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('阈值常量：判定上限 15s（错误态），回放淡出仍是 2300ms（只服务回放）', () => {
    // 两条时长职责不同，不许再合并回一个 wall-clock：判定上限是「可行动的失败」的时点，
    // 回放淡出只是品牌动画的收尾。
    expect(REPLAY_AUTO_DISMISS_MS).toBe(2300);
    expect(BOOT_DEADLINE_MS).toBe(15_000);
    expect(BOOT_DEADLINE_MS).toBeGreaterThan(REPLAY_AUTO_DISMISS_MS * 3);
  });

  it('判定中超过旧 2300ms：窗口必须还开着（启动页仍在 DOM 里、且不透明）', async () => {
    vi.useFakeTimers();
    // `/health` 永远不回包 —— 就是「服务端挂住」那个现场
    mockApiClient.health.mockImplementation(() => new Promise(() => undefined));

    const store = useSpaceStore();
    const pending = store.bootstrap();

    // 旧实现在这一刻（2300ms）把 splashVisible 置 false → 纯奶油空白页
    await vi.advanceTimersByTimeAsync(2_600);
    expect(store.authBooting).toBe(true);
    expect(store.splashVisible).toBe(true);
    expect(store.authState).toBe('loading');

    // 拖到上限之前仍然如此（不是「多等一会儿再藏」）
    await vi.advanceTimersByTimeAsync(BOOT_DEADLINE_MS - 2_600 - 100);
    expect(store.authBooting).toBe(true);
    expect(store.splashVisible).toBe(true);

    // 上限：落成**错误态**（可重试），而不是把启动页藏掉
    await vi.advanceTimersByTimeAsync(200);
    await pending;
    expect(store.authState).toBe('error');
    expect(store.authBooting).toBe(false);
    expect(store.splashVisible).toBe(false);
    expect(store.bootstrapError).toContain('网络或服务端异常');
    expect(store.bootstrapError).toContain('15 秒');
    expect(store.bootstrapError).toContain('重试连接');
  });

  it('超过上限后晚到的判定结论不得翻掉用户看到的错误态', async () => {
    vi.useFakeTimers();
    let resolveHealth!: (value: { status: string }) => void;
    mockApiClient.health.mockImplementation(
      () => new Promise<{ status: string }>((resolve) => { resolveHealth = resolve; })
    );
    mockApiClient.getToken.mockReturnValue(null);

    const store = useSpaceStore();
    const pending = store.bootstrap();
    await vi.advanceTimersByTimeAsync(BOOT_DEADLINE_MS + 100);
    await pending;
    expect(store.authState).toBe('error');

    // 服务端在 16s 才回包：在飞的那次判定已作废，不许把「未登录」写回来
    resolveHealth({ status: 'UP' });
    await flushPromises();
    expect(store.authState).toBe('error');
    expect(store.bootstrapError).toContain('网络或服务端异常');
  });

  it('重试会重新开窗；旧判定晚到不得关掉新窗口', async () => {
    vi.useFakeTimers();
    let resolveFirst!: (value: { status: string }) => void;
    mockApiClient.health.mockImplementationOnce(
      () => new Promise<{ status: string }>((resolve) => { resolveFirst = resolve; })
    );
    mockApiClient.getToken.mockReturnValue(null);

    const store = useSpaceStore();
    const first = store.bootstrap();
    await vi.advanceTimersByTimeAsync(1_000);

    // 用户点「重试连接」：第二次判定立刻开窗，且这次会很快给出结论
    mockApiClient.health.mockResolvedValue({ status: 'UP' });
    const second = store.bootstrap();
    expect(store.authBooting).toBe(true);
    expect(store.splashVisible).toBe(true);
    await second;
    expect(store.authState).toBe('unauthenticated');

    // 第一次判定的 promise 在此刻才 settle：它已被顶掉，不许重置状态/关窗
    resolveFirst({ status: 'UP' });
    await first;
    expect(store.authState).toBe('unauthenticated');
    expect(store.authBooting).toBe(false);
  });
});
