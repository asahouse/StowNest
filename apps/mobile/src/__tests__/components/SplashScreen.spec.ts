import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SplashScreen from '@/components/SplashScreen.vue';
import { REPLAY_AUTO_DISMISS_MS, useSpaceStore } from '@/stores/useSpaceStore';

/**
 * item:78 —— 启动页自身的两条纪律（与 store 级用例互补）：
 *  1. **判定窗口内（`authBooting`）没有任何 wall-clock 能把启动页藏掉**：
 *     超过旧的 2300ms 之后，根节点仍然是 `opacity-100`（不是 `opacity-0`），
 *     文案是「正在连接服务端…」（可感知等待信号），CTA 不可点（旧「提前进入」只会把启动页隐掉 → 奶油空白页）。
 *  2. 判定完成后的「重播启动页」回放行为不变：2300ms 自动淡出、点 CTA 立即淡出（01 Baseline 1 守的那条）。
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

describe('SplashScreen · 判定窗口内不允许 wall-clock 隐藏（item:78）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('参数校验：回放淡出 2300ms 不再充当判定兜底', () => {
    expect(REPLAY_AUTO_DISMISS_MS).toBe(2300);
  });

  it('判定中超过 2300ms：仍然不透明、给出「正在连接服务端…」、CTA 不可点', async () => {
    const store = useSpaceStore();
    expect(store.authBooting).toBe(true);
    const wrapper = mount(SplashScreen);

    // 旧实现：这里到点就把 splashVisible 置 false → 根节点 opacity-0，页面剩纯奶油底
    await vi.advanceTimersByTimeAsync(2_600);
    await wrapper.vm.$nextTick();

    expect(store.splashVisible).toBe(true);
    expect(wrapper.classes()).toContain('opacity-100');
    expect(wrapper.classes()).not.toContain('opacity-0');

    const caption = wrapper.get('[data-testid="splash-caption"]');
    expect(caption.text()).toBe('正在连接服务端…');
    expect(wrapper.attributes('data-splash-mode')).toBe('booting');

    const enter = wrapper.get('[data-testid="splash-enter-btn"]');
    expect(enter.attributes('disabled')).toBeDefined();
    await enter.trigger('click');
    expect(store.splashVisible).toBe(true);

    // 进度条在判定中是不定态（不假装有百分比）
    const fill = wrapper.get('[data-testid="splash-progress"] > div');
    expect(fill.classes()).toContain('splash-progress-indeterminate');
    expect(fill.classes()).not.toContain('splash-progress-fill');

    wrapper.unmount();
  });

  it('判定完成 → 回放态：2300ms 自动淡出（既有 01 Baseline 1 行为不变）', async () => {
    const store = useSpaceStore();
    store.authBooting = false;
    store.splashReplayMounted = true;
    store.splashVisible = true;

    const wrapper = mount(SplashScreen);
    expect(wrapper.attributes('data-splash-mode')).toBe('replay');
    expect(wrapper.get('[data-testid="splash-caption"]').text()).not.toBe('正在连接服务端…');
    expect(wrapper.get('[data-testid="splash-enter-btn"]').attributes('disabled')).toBeUndefined();
    expect(wrapper.get('[data-testid="splash-progress"] > div').classes()).toContain('splash-progress-fill');

    await vi.advanceTimersByTimeAsync(REPLAY_AUTO_DISMISS_MS - 100);
    await wrapper.vm.$nextTick();
    expect(store.splashVisible).toBe(true);

    await vi.advanceTimersByTimeAsync(200);
    await wrapper.vm.$nextTick();
    expect(store.splashVisible).toBe(false);
    expect(wrapper.classes()).toContain('pointer-events-none');

    wrapper.unmount();
  });

  it('判定窗口重新打开（重试连接）会撤销在跑的回放定时器', async () => {
    const store = useSpaceStore();
    store.authBooting = false;
    store.splashVisible = true;
    const wrapper = mount(SplashScreen);
    await wrapper.vm.$nextTick();

    // 回放定时器已启动；此刻用户点「重试连接」→ authBooting 重新打开
    store.authBooting = true;
    await wrapper.vm.$nextTick();
    await vi.advanceTimersByTimeAsync(REPLAY_AUTO_DISMISS_MS * 3);
    await wrapper.vm.$nextTick();

    expect(store.splashVisible, '判定窗口内回放定时器不许把启动页藏掉').toBe(true);

    wrapper.unmount();
  });
});
