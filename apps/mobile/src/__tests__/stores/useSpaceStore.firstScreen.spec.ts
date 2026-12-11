import { createPinia, setActivePinia } from 'pinia';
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

const { useSpaceStore } = await import('@/stores/useSpaceStore');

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
