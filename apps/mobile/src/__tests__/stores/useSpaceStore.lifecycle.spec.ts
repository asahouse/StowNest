import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthResponseDto, BatchItemResultDto } from '@/services/apiClient';
import type { HouseholdSnapshot } from '@/types/spatial';

/**
 * P0-3 PKG-04 物品生命周期单测：编辑 / 跨格移动 / 删除 / 批量入库（逐条成败）/ 真实搜索与离线回落 / AI 余量徽章。
 *
 * 口径：
 * - 在线态必须真的打到对应 REST 接口（不是本地假成功）；
 * - 离线/演示态必须保留「本地可用 + 明确降级」的既有行为（写操作拒绝、搜索回落本地过滤）；
 * - 搜索一次性接真实 `/items/search`，但断网时必须回落到端侧过滤并把 source 标成 local（离线角标数据源）。
 */
const mockApiClient = vi.hoisted(() => ({
  health: vi.fn(),
  getToken: vi.fn(() => 'tok'),
  setToken: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  getSnapshot: vi.fn(),
  updateItem: vi.fn(),
  moveItem: vi.fn(),
  deleteItem: vi.fn(),
  createItemsBatch: vi.fn(),
  fetchAiQuota: vi.fn(),
  searchItems: vi.fn(),
  subscribeHouseholdEvents: vi.fn(() => () => undefined),
  retryHouseholdEventsNow: vi.fn()
}));

const mockApiError = vi.hoisted(() => {
  class ApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly retryAfterSec: number | null;

    constructor(message: string, status: number, code: string, retryAfterSec: number | null = null) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
      this.retryAfterSec = retryAfterSec;
    }
  }
  return { ApiError };
});

const mockNativeBridge = vi.hoisted(() => ({
  isNative: vi.fn(() => false),
  triggerDetentHaptic: vi.fn(async () => undefined),
  captureCompartmentPhoto: vi.fn(async () => null),
  scheduleExpiryReminder: vi.fn(async () => undefined)
}));

vi.mock('@/services/apiClient', () => ({
  apiClient: mockApiClient,
  ApiError: mockApiError.ApiError
}));

vi.mock('@/services/nativeBridge', () => ({
  nativeBridge: mockNativeBridge
}));

import { useSpaceStore } from '@/stores/useSpaceStore';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';

function snapshot(): HouseholdSnapshot {
  return structuredClone(MOCK_HOUSEHOLDS[0]);
}

function auth(overrides: Partial<AuthResponseDto> = {}): AuthResponseDto {
  return {
    token: 'tok-item-lifecycle',
    userId: 1,
    username: 'demo',
    nickname: '我',
    avatarBg: '#D46B43',
    deviceType: 'WEB',
    defaultHouseholdId: 1001,
    households: [{ householdId: 1001, name: '我的屋企', role: 'OWNER', snapshotVersion: 12 }],
    ...overrides
  };
}

const mutationStub = {
  item: {} as never,
  snapshotVersion: 13,
  actorName: '我',
  summary: 'ok'
};

describe('useSpaceStore（P0-3 PKG-04 物品生命周期）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockApiClient.getSnapshot.mockResolvedValue(snapshot());
    mockApiClient.login.mockResolvedValue(auth());
    mockApiClient.updateItem.mockResolvedValue(mutationStub);
    mockApiClient.moveItem.mockResolvedValue(mutationStub);
    mockApiClient.deleteItem.mockResolvedValue(mutationStub);
    mockApiClient.subscribeHouseholdEvents.mockReturnValue(() => undefined);
  });

  it('在线态：编辑物品会带上乐观锁版本，落到 PUT 并刷新快照', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    expect(store.backendMode).toBe('online');

    const ok = await store.editItem('i1', {
      name: '布洛芬（新）',
      category: '药品',
      iconKey: 'pill',
      quantity: 5,
      expireDays: 30,
      seasonal: false
    });

    expect(ok).toBe(true);
    expect(mockApiClient.updateItem).toHaveBeenCalledWith(
      1001,
      'i1',
      expect.objectContaining({
        name: '布洛芬（新）',
        iconKey: 'pill',
        quantity: 5,
        expireDays: 30,
        // 快照里 i1 的 version=1，编辑必须带 expectedVersion 做乐观锁
        expectedVersion: 1
      })
    );
    // 提交后刷新快照（回读一致），而不是本地猜测新值
    expect(mockApiClient.getSnapshot).toHaveBeenCalledTimes(2);
  });

  it('在线态：跨格移动走 POST /move；删除走 DELETE 并把该物品从搜索缓存里剔除', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });

    const moved = await store.moveItem('i3', '10007');
    expect(moved).toBe(true);
    expect(mockApiClient.moveItem).toHaveBeenCalledWith(1001, 'i3', {
      targetCompartmentId: 10007,
      expectedVersion: 1
    });

    // 非数字格 id（演示数据形态）不能发给服务端，直接拒掉
    expect(await store.moveItem('i3', 'comp_entry_mid')).toBe(false);

    store.searchRows = [{ id: 'i3', name: '防水透气创可贴', locationLabel: '主卧 · 药箱抽屉', source: 'server' }];
    const deleted = await store.deleteItem('i3');
    expect(deleted).toBe(true);
    expect(mockApiClient.deleteItem).toHaveBeenCalledWith(1001, 'i3');
    expect(store.searchRows.find((row) => row.id === 'i3')).toBeUndefined();
  });

  it('在线态：批量入库按行回传成败（部分失败逐条可见），并保留 batchId', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });

    const batch: BatchItemResultDto = {
      batchId: 'PB-20261211-120000-ABCDEF',
      total: 3,
      succeeded: 2,
      failed: 1,
      snapshotVersion: 13,
      actorName: '我',
      summary: '批量入库 2 成功 / 1 失败（批次 PB-20261211-120000-ABCDEF）',
      rows: [
        { index: 0, success: true, itemId: '901', name: '口罩', errorCode: null, errorMessage: null },
        { index: 1, success: false, itemId: null, name: '', errorCode: 'BAD_REQUEST', errorMessage: '物品名称不能为空' },
        { index: 2, success: true, itemId: '902', name: '退烧贴', errorCode: null, errorMessage: null }
      ]
    };
    mockApiClient.createItemsBatch.mockResolvedValue(batch);
    mockApiClient.fetchAiQuota.mockResolvedValue({
      householdId: 1001,
      date: '20261211',
      dailyLimit: 100,
      dailyUsed: 7,
      dailyRemaining: 93,
      minuteLimit: 10
    });

    const res = await store.batchAddItems([
      { compartmentId: 10003, name: '口罩', category: '日用', expireDays: null, quantity: 2 },
      { compartmentId: 10003, name: '', category: '日用', expireDays: null, quantity: null },
      { compartmentId: 10003, name: '退烧贴', category: '药品', expireDays: 28, quantity: null }
    ]);

    expect(mockApiClient.createItemsBatch).toHaveBeenCalledWith(1001, expect.any(Array));
    expect(res?.batchId).toBe('PB-20261211-120000-ABCDEF');
    expect(res?.rows.map((row) => row.success)).toEqual([true, false, true]);
    expect(res?.rows[1].errorMessage).toContain('名称');
    // 有成功行才刷新快照
    expect(mockApiClient.getSnapshot).toHaveBeenCalledTimes(2);
  });

  it('搜索：在线走真实 /items/search（source=server）；接口失败回落本地过滤（source=local，供离线角标）', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });

    mockApiClient.searchItems.mockResolvedValue([
      {
        id: 'i1',
        compartmentId: 'comp_med_top',
        name: '布洛芬缓释胶囊',
        category: '药品',
        expireAt: null,
        seasonal: false,
        roomName: '主卧',
        furnitureName: '药箱抽屉'
      }
    ]);

    await store.runItemSearch('布洛芬');
    expect(mockApiClient.searchItems).toHaveBeenCalledWith(1001, '布洛芬');
    expect(store.searchSource).toBe('server');
    expect(store.searchRows.map((row) => row.name)).toEqual(['布洛芬缓释胶囊']);

    // 接口不可达 → 本地过滤兜底（既有「断网仍能找物」口径不许破坏）
    mockApiClient.searchItems.mockRejectedValue(new Error('ECONNREFUSED'));
    await store.runItemSearch('布洛芬');
    expect(store.searchSource).toBe('local');
    expect(store.searchRows.map((row) => row.id)).toContain('i1');
  });

  it('搜索：离线态完全不发请求，直接本地过滤（离线角标数据源 local）', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    expect(store.backendMode).toBe('mock');

    await store.runItemSearch('药');

    expect(mockApiClient.searchItems).not.toHaveBeenCalled();
    expect(store.searchSource).toBe('local');
    expect(store.searchRows.length).toBeGreaterThan(0);
  });

  it('AI 余量：在线读服务端真值；离线置空（不编造数字）', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    mockApiClient.fetchAiQuota.mockResolvedValue({
      householdId: 1001,
      date: '20261211',
      dailyLimit: 100,
      dailyUsed: 12,
      dailyRemaining: 88,
      minuteLimit: 10
    });

    await store.refreshAiQuota();
    expect(mockApiClient.fetchAiQuota).toHaveBeenCalledWith(1001);
    expect(store.aiQuota?.dailyRemaining).toBe(88);
    expect(store.aiQuota?.dailyLimit).toBe(100);

    store.backendMode = 'offline';
    await store.refreshAiQuota();
    expect(store.aiQuota).toBeNull();
  });

  it('演示模式：编辑/移动/删除/批量都在本地生效（不伪装成接口成功）', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();

    await store.editItem('i1', {
      name: '布洛芬（本地）',
      category: '药品',
      iconKey: 'pill',
      quantity: 9,
      expireDays: null,
      seasonal: false
    });
    const edited = store.activeItems.find((it) => it.id === 'i1')!;
    expect(edited.name).toBe('布洛芬（本地）');
    expect(edited.quantity).toBe(9);
    expect(edited.version).toBe(2);

    await store.moveItem('i1', 'comp_entry_mid');
    expect(store.activeItems.find((it) => it.id === 'i1')!.compartmentId).toBe('comp_entry_mid');

    const batch = await store.batchAddItems([
      { compartmentId: 10003, name: '本地批量 A', category: '日用', expireDays: null, quantity: 1 },
      { compartmentId: 10003, name: '', category: '日用', expireDays: null, quantity: 1 }
    ]);
    expect(batch?.succeeded).toBe(1);
    expect(batch?.failed).toBe(1);
    expect(batch?.batchId).toContain('PB-LOCAL-');
    expect(store.activeItems.some((it) => it.name === '本地批量 A' && it.batchId === batch?.batchId)).toBe(true);
    expect(mockApiClient.createItemsBatch).not.toHaveBeenCalled();

    await store.deleteItem('i2');
    expect(store.activeItems.find((it) => it.id === 'i2')).toBeUndefined();
  });
});
