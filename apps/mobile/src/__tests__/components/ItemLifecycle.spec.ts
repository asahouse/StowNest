import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';

/**
 * P0-3 PKG-04 组件测：物品编辑/移动/删除面板与批量入库面板。
 *
 * 关注点（与任务验收一一对应）：
 * - 编辑面板把名称/图标/数量/过期天数/归类真的提交给 store（store 再落到 PUT /items/{id}）；
 * - 跨格移动提交目标格 id；
 * - 删除是二步确认（第一次点只进入确认态，第二次才真的删）；
 * - 批量入库按行渲染「成功 / 失败 + 原因」并显示批次号（批次号落库可回读的端侧一半）。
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

import BatchIngestSheet from '@/components/BatchIngestSheet.vue';
import ItemLifecycleSheet from '@/components/ItemLifecycleSheet.vue';
import { useSpaceStore } from '@/stores/useSpaceStore';

function demoStore() {
  const store = useSpaceStore();
  store.enterDemoMode();
  return store;
}

describe('ItemLifecycleSheet.vue（编辑 / 移动 / 删除）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it('打开时回填当前物品值；保存把名称/图标/数量/过期天数/归类/换季写回 store', async () => {
    const store = demoStore();
    const wrapper = mount(ItemLifecycleSheet);

    store.openItemLifecycle('i1');
    await flushPromises();

    expect(wrapper.find('[data-testid="item-lifecycle-sheet"]').exists()).toBe(true);
    expect((wrapper.find('[data-testid="item-edit-name"]').element as HTMLInputElement).value).toBe(
      '布洛芬缓释胶囊'
    );
    expect((wrapper.find('[data-testid="item-edit-icon"]').element as HTMLSelectElement).value).toBe('pill');

    await wrapper.find('[data-testid="item-edit-name"]').setValue('布洛芬（改）');
    await wrapper.find('[data-testid="item-edit-quantity"]').setValue('4');
    await wrapper.find('[data-testid="item-edit-expire-days"]').setValue('60');
    await wrapper.find('[data-testid="item-edit-category"]').setValue('药品');
    await wrapper.find('[data-testid="item-edit-icon"]').setValue('heart-pulse');
    await wrapper.find('[data-testid="item-edit-save"]').trigger('click');
    await flushPromises();

    // store 的写路径是动态 import 的独立 chunk（包体预算门禁），因此等一拍再断言
    await vi.waitFor(() => {
      const item = store.activeItems.find((it) => it.id === 'i1')!;
      expect(item.name).toBe('布洛芬（改）');
      expect(item.icon).toBe('heart-pulse');
      expect(item.quantity).toBe(4);
      expect(item.category).toBe('药品');
      expect(item.expireAt).not.toBeNull();
      // 保存成功后自动关闭面板
      expect(store.itemLifecycleOpen).toBe(false);
    });
  });

  it('移动：选中目标格后提交，物品 compartmentId 改到目标格并关闭面板', async () => {
    const store = demoStore();
    const wrapper = mount(ItemLifecycleSheet);

    store.openItemLifecycle('i1');
    await flushPromises();

    const options = wrapper.findAll('[data-testid="item-move-target"] option');
    expect(options.length).toBeGreaterThan(1);
    const targetCompartmentId = (options[1].element as HTMLOptionElement).value;

    await wrapper.find('[data-testid="item-move-target"]').setValue(targetCompartmentId);
    await wrapper.find('[data-testid="item-move-submit"]').trigger('click');
    await flushPromises();

    await vi.waitFor(() => {
      expect(store.activeItems.find((it) => it.id === 'i1')!.compartmentId).toBe(targetCompartmentId);
      expect(store.itemLifecycleOpen).toBe(false);
    });
  });

  it('删除需要二步确认：第一次点击只进入确认态，第二次才真的删掉', async () => {
    const store = demoStore();
    const wrapper = mount(ItemLifecycleSheet);

    store.openItemLifecycle('i2');
    await flushPromises();

    await wrapper.find('[data-testid="item-delete-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="item-delete-confirm"]').exists()).toBe(true);
    expect(store.activeItems.find((it) => it.id === 'i2')).toBeDefined();

    await wrapper.find('[data-testid="item-delete-btn"]').trigger('click');
    await vi.waitFor(() => {
      expect(store.activeItems.find((it) => it.id === 'i2')).toBeUndefined();
      expect(store.itemLifecycleOpen).toBe(false);
    });
  });
});

describe('BatchIngestSheet.vue（批量入库逐条成败）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it('提交两行（一行故意失败）：逐行显示成功/失败原因，并显示落库可回读的批次号', async () => {
    const store = demoStore();
    store.enterDemoMode();
    const wrapper = mount(BatchIngestSheet);

    store.openBatchIngest();
    await flushPromises();

    await wrapper.find('[data-testid="batch-row-name-0"]').setValue('批量口罩');
    await wrapper.find('[data-testid="batch-row-quantity-0"]').setValue('3');
    // 第 2 行故意留空名称 → 该行失败，但整批仍返回
    await wrapper.find('[data-testid="batch-row-name-1"]').setValue('');

    await wrapper.find('[data-testid="batch-submit"]').trigger('click');
    await flushPromises();

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="batch-row-result-0"]').exists()).toBe(true);
    });
    const first = wrapper.find('[data-testid="batch-row-result-0"]');
    const second = wrapper.find('[data-testid="batch-row-result-1"]');
    expect(first.text()).toContain('成功');
    expect(second.text()).toContain('失败');
    expect(second.text()).toContain('名称');

    const badge = wrapper.find('[data-testid="batch-id-badge"]').text();
    expect(badge).toContain('批量批次');
    expect(badge).toContain('PB-');
    expect(wrapper.find('[data-testid="batch-result-summary"]').text()).toContain('成功 1 件');
    expect(store.activeItems.some((it) => it.name === '批量口罩' && Boolean(it.batchId))).toBe(true);
    expect(MOCK_HOUSEHOLDS[0].items.some((it) => it.name === '批量口罩')).toBe(false);
  });

  it('可以增删行：加一行后出现第 3 行，删掉后回到 2 行', async () => {
    const store = demoStore();
    const wrapper = mount(BatchIngestSheet);
    store.openBatchIngest();
    await flushPromises();

    expect(wrapper.find('[data-testid="batch-row-1"]').exists()).toBe(true);
    await wrapper.find('[data-testid="batch-row-add"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="batch-row-2"]').exists()).toBe(true);

    await wrapper.find('[data-testid="batch-row-remove-2"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="batch-row-2"]').exists()).toBe(false);
  });
});
