import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 键盘态编辑卡片（issue #41 §1.6 / §6.2 R4 · B 组 B5–B7）组件测。
 *
 * 验的是「不靠真机也能验」的那部分：
 *  - 键盘态：`[data-kb-cancel]` 存在、中间文案是**具体字段名**（不是只写「保存」）；
 *  - 紧凑编辑模式：短屏（360×640）键盘态字段**单列**、低频区块沉到「更多字段」；
 *  - 有未保存内容时走二次确认：继续编辑不丢数据、放弃修改才关；
 *  - 无未保存内容直接关，不做多余拦截。
 *
 * 真机 / 浏览器里的矩形与 IME 相交断言在 `tests/e2e/specs/09g-b-group-keyboard.spec.ts`。
 */
const mockApiClient = vi.hoisted(() => ({
  health: vi.fn(),
  getToken: vi.fn(),
  setToken: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  getSnapshot: vi.fn(),
  updateItem: vi.fn(),
  moveItem: vi.fn(),
  deleteItem: vi.fn(),
  createItemsBatch: vi.fn(),
  fetchAiQuota: vi.fn(),
  searchItems: vi.fn(),
  subscribeHouseholdEvents: vi.fn(() => () => undefined)
}));

const mockNativeBridge = vi.hoisted(() => ({
  isNative: vi.fn(() => false),
  triggerDetentHaptic: vi.fn(async () => undefined),
  captureCompartmentPhoto: vi.fn(async () => null),
  scheduleExpiryReminder: vi.fn(async () => undefined)
}));

vi.mock('@/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/apiClient')>();
  return { ApiError: actual.ApiError, apiClient: mockApiClient };
});

vi.mock('@/services/nativeBridge', () => ({ nativeBridge: mockNativeBridge }));

import ItemLifecycleSheet from '@/components/ItemLifecycleSheet.vue';
import KeyboardBar from '@/components/KeyboardBar.vue';
import { activeEditSession, requestCloseActiveEditSession } from '@/services/editSession';
import { keyboardInset, setKeyboardInsetForTest, resetKeyboardInset } from '@/services/keyboardInset';
import { useSpaceStore } from '@/stores/useSpaceStore';

/** 360×640@130% 的键盘态：IME 占 280dp（R4 的原始场景） */
const KB_HEIGHT = 280;

function demoStore() {
  const store = useSpaceStore();
  store.enterDemoMode();
  store.householdManageOpen = false;
  return store;
}

function element(wrapper: ReturnType<typeof mount>, selector: string): HTMLElement {
  const found = wrapper.find(selector);
  expect(found.exists(), `缺少 ${selector}`).toBe(true);
  return found.element as HTMLElement;
}

describe('KeyboardBar.vue（键盘上方 48 高 sticky 保存条）', () => {
  beforeEach(() => {
    resetKeyboardInset();
  });

  it('键盘收起时整条不渲染（不占位、不挡列表）', () => {
    const wrapper = mount(KeyboardBar);
    expect(wrapper.find('[data-kb-bar]').exists()).toBe(false);
    expect(activeEditSession.value).toBeNull();
  });
});

describe('ItemLifecycleSheet.vue × 键盘态（R4）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    resetKeyboardInset();
  });

  it('键盘态渲染保存条：取消按钮存在、中间是具体字段名而不是光秃秃的「保存」', async () => {
    const store = demoStore();
    const wrapper = mount(ItemLifecycleSheet, { attachTo: document.body });
    store.openItemLifecycle('i1');
    await flushPromises();
    setKeyboardInsetForTest(KB_HEIGHT);
    await flushPromises();

    expect(keyboardInset.open).toBe(true);
    const bar = element(wrapper, '[data-kb-bar]');
    expect(bar).toBeTruthy();
    expect(wrapper.find('[data-kb-cancel]').exists()).toBe(true);
    // R4 断言：文案匹配 /保存(物品名称|物品|数量|位置)/
    const label = element(wrapper, '[data-kb-bar-label]').textContent ?? '';
    expect(label).toMatch(/保存(物品名称|物品|数量|位置)/);
    expect(label).not.toBe('保存');

    // 焦点切到数量 → 保存条跟着改字段名
    await wrapper.find('[data-testid="item-edit-quantity"]').trigger('focusin');
    await flushPromises();
    expect(element(wrapper, '[data-kb-bar-label]').textContent).toBe('保存物品数量');

    wrapper.unmount();
  });

  it('360×640 紧凑编辑模式：字段单列，图标/换季/移动/删除沉到「更多字段」', async () => {
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true, writable: true });
    const store = demoStore();
    const wrapper = mount(ItemLifecycleSheet, { attachTo: document.body });
    store.openItemLifecycle('i1');
    await flushPromises();
    setKeyboardInsetForTest(KB_HEIGHT);
    await flushPromises();

    // 单列：归类/数量 的网格不再是 grid-cols-2
    const quantity = wrapper.find('[data-testid="item-edit-quantity"]');
    const grid = quantity.element.parentElement?.parentElement as HTMLElement;
    expect(grid.className).toContain('grid-cols-1');
    expect(grid.className).not.toContain('grid-cols-2');

    // 低频区块收起，但「更多字段」能展开回来
    expect(wrapper.find('[data-testid="item-edit-icon"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="item-edit-seasonal"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="item-move-submit"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="item-delete-btn"]').exists()).toBe(false);

    const more = wrapper.find('[data-testid="item-edit-more-fields"]');
    expect(more.exists()).toBe(true);
    await more.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="item-edit-icon"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="item-delete-btn"]').exists()).toBe(true);

    wrapper.unmount();
    Object.defineProperty(window, 'innerHeight', {
      value: originalHeight,
      configurable: true,
      writable: true
    });
  });

  it('高屏（>700）键盘态不收起区块，只做单列', async () => {
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true, writable: true });
    const store = demoStore();
    const wrapper = mount(ItemLifecycleSheet, { attachTo: document.body });
    store.openItemLifecycle('i1');
    await flushPromises();
    setKeyboardInsetForTest(KB_HEIGHT);
    await flushPromises();

    expect(wrapper.find('[data-testid="item-edit-icon"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="item-move-submit"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="item-edit-more-fields"]').exists()).toBe(false);

    wrapper.unmount();
    Object.defineProperty(window, 'innerHeight', {
      value: originalHeight,
      configurable: true,
      writable: true
    });
  });

  it('无未保存内容时「取消」直接关闭，不弹二次确认', async () => {
    const store = demoStore();
    const wrapper = mount(ItemLifecycleSheet, { attachTo: document.body });
    store.openItemLifecycle('i1');
    await flushPromises();
    setKeyboardInsetForTest(KB_HEIGHT);
    await flushPromises();

    await wrapper.find('[data-kb-cancel]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-unsaved-confirm]').exists()).toBe(false);
    expect(store.itemLifecycleOpen).toBe(false);
    wrapper.unmount();
  });

  it('有未保存内容时：取消 → 「放弃修改？」；继续编辑不丢数据；再取消 → 放弃才关', async () => {
    const store = demoStore();
    const wrapper = mount(ItemLifecycleSheet, { attachTo: document.body });
    store.openItemLifecycle('i1');
    await flushPromises();
    setKeyboardInsetForTest(KB_HEIGHT);
    await flushPromises();

    const nameInput = wrapper.find('[data-testid="item-edit-name"]');
    await nameInput.setValue('布洛芬缓释胶囊（改）');
    await flushPromises();

    await wrapper.find('[data-kb-cancel]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-unsaved-confirm]').exists()).toBe(true);

    // 「继续编辑」：卡片还在、输入内容一个字没丢
    await wrapper.find('[data-unsaved-keep]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-unsaved-confirm]').exists()).toBe(false);
    expect(store.itemLifecycleOpen).toBe(true);
    expect((wrapper.find('[data-testid="item-edit-name"]').element as HTMLInputElement).value).toBe(
      '布洛芬缓释胶囊（改）'
    );

    // 再取消 → 放弃修改 → 关掉
    await wrapper.find('[data-kb-cancel]').trigger('click');
    await flushPromises();
    await wrapper.find('[data-unsaved-discard]').trigger('click');
    await flushPromises();
    expect(store.itemLifecycleOpen).toBe(false);
    // 放弃后不写回：store 里的名字还是原值
    const item = store.activeItems.find((it) => it.id === 'i1');
    expect(item?.name).not.toBe('布洛芬缓释胶囊（改）');

    wrapper.unmount();
  });

  it('X 按钮与 Escape 都走同一条 requestClose 路径（不静默丢数据）', async () => {
    const store = demoStore();
    const wrapper = mount(ItemLifecycleSheet, { attachTo: document.body });
    store.openItemLifecycle('i1');
    await flushPromises();
    setKeyboardInsetForTest(KB_HEIGHT);
    await flushPromises();

    await wrapper.find('[data-testid="item-edit-name"]').setValue('改名');
    await flushPromises();

    // 全局关闭入口（App.vue 的 Escape 也调这个）
    expect(requestCloseActiveEditSession()).toBe(true);
    await flushPromises();
    expect(wrapper.find('[data-unsaved-confirm]').exists()).toBe(true);
    expect(store.itemLifecycleOpen).toBe(true);

    await wrapper.find('[data-unsaved-discard]').trigger('click');
    await flushPromises();
    expect(store.itemLifecycleOpen).toBe(false);
    // 会话在关闭时被清掉，下一次 Escape 不会打到已关的卡片
    expect(activeEditSession.value).toBeNull();

    wrapper.unmount();
  });

  it('离线/重连只读态时键盘保存条「保存」按钮原生 disabled 且保留未保存内容，恢复在线后可用', async () => {
    const store = useSpaceStore();
    store.authState = 'authenticated';
    store.backendMode = 'online';
    const wrapper = mount(ItemLifecycleSheet, { attachTo: document.body });
    store.openItemLifecycle('i1');
    await flushPromises();
    setKeyboardInsetForTest(KB_HEIGHT);
    await flushPromises();

    await wrapper.find('[data-testid="item-edit-name"]').setValue('离线键盘草稿');
    await flushPromises();

    for (const mode of ['offline', 'reconnecting'] as const) {
      store.backendMode = mode;
      await flushPromises();
      const saveBtn = wrapper.find('[data-kb-save]');
      expect(saveBtn.attributes('disabled')).toBeDefined();
      expect(saveBtn.attributes('aria-disabled')).toBe('true');
      await saveBtn.trigger('click');
      await flushPromises();
      expect(mockApiClient.updateItem).not.toHaveBeenCalled();
    }

    store.backendMode = 'online';
    await flushPromises();
    const saveBtnOnline = wrapper.find('[data-kb-save]');
    expect(saveBtnOnline.attributes('disabled')).toBeUndefined();
    expect((wrapper.find('[data-testid="item-edit-name"]').element as HTMLInputElement).value).toBe(
      '离线键盘草稿'
    );
    wrapper.unmount();
  });
});
