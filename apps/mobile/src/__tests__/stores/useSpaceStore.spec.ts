import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthResponseDto, ItemMutationResultDto } from '@/services/apiClient';
import type { HouseholdSnapshot } from '@/types/spatial';

const mockApiClient = vi.hoisted(() => ({
  health: vi.fn(),
  getToken: vi.fn(),
  setToken: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  changePassword: vi.fn(),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
  getSnapshot: vi.fn(),
  createItem: vi.fn(),
  takeItem: vi.fn(),
  returnItem: vi.fn(),
  photoScan: vi.fn(),
  createInvite: vi.fn(),
  subscribeHouseholdEvents: vi.fn()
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


function cloneSnapshot(id: number, overrides: Partial<HouseholdSnapshot> = {}): HouseholdSnapshot {
  const base = MOCK_HOUSEHOLDS.find((h) => h.householdId === id) ?? MOCK_HOUSEHOLDS[0];
  return {
    ...structuredClone(base),
    ...overrides
  };
}

function makeAuthResponse(overrides: Partial<AuthResponseDto> = {}): AuthResponseDto {
  return {
    token: 'tok-demo-123',
    userId: 1,
    username: 'demo',
    nickname: '我',
    avatarBg: '#D46B43',
    deviceType: 'WEB',
    defaultHouseholdId: 1001,
    households: [
      { householdId: 1001, name: '我的屋企', role: 'OWNER', snapshotVersion: 12 },
      { householdId: 1002, name: '父母家', role: 'MEMBER', snapshotVersion: 5 }
    ],
    ...overrides
  };
}

describe('useSpaceStore', () => {
  let sseUnsubscribe: ReturnType<typeof vi.fn<() => void>>;
  let sseCallback: ((eventName: string, data: Record<string, unknown>) => void) | null;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    sseUnsubscribe = vi.fn<() => void>();
    sseCallback = null;
    mockApiClient.subscribeHouseholdEvents.mockImplementation(
      (_hhId: number, cb: (eventName: string, data: Record<string, unknown>) => void) => {
        sseCallback = cb;
        return sseUnsubscribe;
      }
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('stays in mock mode when VITE_USE_MOCK is true without calling health', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true');
    const store = useSpaceStore();

    await store.bootstrap();

    expect(store.backendMode).toBe('mock');
    expect(mockApiClient.health).not.toHaveBeenCalled();
    expect(store.households).toHaveLength(2);
  });

  it('recovers online session via existing token on bootstrap and attaches SSE', async () => {
    const snap1001 = cloneSnapshot(1001, { snapshotVersion: 21 });
    const snap1002 = cloneSnapshot(1002, { snapshotVersion: 8 });
    mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
    mockApiClient.getToken.mockReturnValue('existing-token');
    mockApiClient.me.mockResolvedValue(makeAuthResponse());
    mockApiClient.getSnapshot.mockImplementation(async (id: number) =>
      id === 1001 ? snap1001 : snap1002
    );

    const store = useSpaceStore();
    await store.bootstrap();

    expect(store.backendMode).toBe('online');
    expect(mockApiClient.me).toHaveBeenCalledTimes(1);
    expect(mockApiClient.login).not.toHaveBeenCalled();
    expect(store.activeHouseholdId).toBe(1001);
    expect(store.activeHousehold.snapshotVersion).toBe(21);
    expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenCalledWith(1001, expect.any(Function));
  });

  it('[PKG-01] clears invalid token and enters unauthenticated state without any demo auto-login', async () => {
    mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
    mockApiClient.getToken.mockReturnValue('expired-token');
    mockApiClient.me.mockRejectedValue(new mockApiError.ApiError('未登录或 Token 已失效', 401, 'UNAUTHORIZED'));

    const store = useSpaceStore();
    await store.bootstrap();

    expect(mockApiClient.setToken).toHaveBeenCalledWith(null);
    // 硬性要求：不再回落 demo 自动登录，也不回落 mock 快照
    expect(mockApiClient.login).not.toHaveBeenCalled();
    expect(store.authState).toBe('unauthenticated');
    expect(store.backendMode).toBe('online');
    expect(store.households).toHaveLength(0);
  });

  it('[PKG-01] without any token bootstrap lands on the login panel (AuthPanel) instead of auto-logging in', async () => {
    mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
    mockApiClient.getToken.mockReturnValue(null);

    const store = useSpaceStore();
    await store.bootstrap();

    expect(store.authState).toBe('unauthenticated');
    expect(mockApiClient.me).not.toHaveBeenCalled();
    expect(mockApiClient.login).not.toHaveBeenCalled();
    expect(store.households).toHaveLength(0);
  });

  it('[PKG-01] surfaces an explicit error state (retryable) when /health is offline, never silent mock', async () => {
    mockApiClient.health.mockRejectedValue(new Error('Network offline'));

    const store = useSpaceStore();
    await store.bootstrap();

    expect(store.authState).toBe('error');
    expect(store.bootstrapError).toContain('无法连接服务端');
    expect(store.backendMode).toBe('online');
    expect(mockApiClient.login).not.toHaveBeenCalled();
  });

  it('[PKG-01] surfaces an explicit error state when /auth/me fails with 500 instead of mocking', async () => {
    mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
    mockApiClient.getToken.mockReturnValue('tok');
    mockApiClient.me.mockRejectedValue(new mockApiError.ApiError('系统繁忙', 500, 'INTERNAL_ERROR'));

    const store = useSpaceStore();
    await store.bootstrap();

    expect(store.authState).toBe('error');
    expect(store.bootstrapError).toContain('会话校验失败');
    expect(mockApiClient.setToken).not.toHaveBeenCalledWith(null);
  });

  it('[PKG-01] mock data is only reachable through explicit demo mode, not through bootstrap fallback', async () => {
    mockApiClient.health.mockRejectedValue(new Error('offline'));

    const store = useSpaceStore();
    await store.bootstrap();
    expect(store.authState).toBe('error');

    store.enterDemoMode();
    expect(store.authState).toBe('mock');
    expect(store.backendMode).toBe('mock');
    expect(store.households).toHaveLength(2);
    expect(store.activeHouseholdId).toBe(1001);
  });

  it('[PKG-01] login() applies the session, loads snapshots and attaches SSE', async () => {
    mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
    mockApiClient.getToken.mockReturnValue(null);
    mockApiClient.login.mockResolvedValue(makeAuthResponse());
    mockApiClient.getSnapshot.mockImplementation(async (id: number) => cloneSnapshot(id));

    const store = useSpaceStore();
    await store.bootstrap();
    expect(store.authState).toBe('unauthenticated');

    await store.login({ account: ' demo ', password: 'stownest123' });

    expect(mockApiClient.login).toHaveBeenCalledWith('demo', 'stownest123', 'WEB');
    expect(store.authState).toBe('authenticated');
    expect(store.backendMode).toBe('online');
    expect(store.currentUser).toMatchObject({ userId: 1, username: 'demo' });
    expect(store.activeHouseholdId).toBe(1001);
    expect(store.households).toHaveLength(2);
    expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenCalledWith(1001, expect.any(Function));
  });

  it('[PKG-01] logout() clears token, detaches SSE and every household/snapshot, returning to AuthPanel', async () => {
    mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
    mockApiClient.getToken.mockReturnValue('tok');
    mockApiClient.me.mockResolvedValue(makeAuthResponse());
    mockApiClient.getSnapshot.mockImplementation(async (id: number) => cloneSnapshot(id));
    mockApiClient.logout.mockResolvedValue(undefined);

    const store = useSpaceStore();
    await store.bootstrap();
    expect(store.authState).toBe('authenticated');

    await store.logout();

    expect(mockApiClient.logout).toHaveBeenCalledTimes(1);
    expect(mockApiClient.setToken).toHaveBeenCalledWith(null);
    expect(sseUnsubscribe).toHaveBeenCalledTimes(1);
    expect(store.authState).toBe('unauthenticated');
    expect(store.backendMode).toBe('online');
    expect(store.households).toHaveLength(0);
    expect(store.currentUser.username).toBe('');
    expect(store.selectedFurnitureId).toBeNull();
  });

  it('[PKG-01] logout() still clears local state when the backend is unreachable', async () => {
    const store = useSpaceStore();
    store.backendMode = 'online';
    mockApiClient.getToken.mockReturnValue('tok');
    mockApiClient.logout.mockRejectedValue(new Error('Network down'));

    await store.logout();

    expect(mockApiClient.setToken).toHaveBeenCalledWith(null);
    expect(store.authState).toBe('unauthenticated');
    expect(store.households).toHaveLength(0);
  });

  it('switches household, resets focus state, and refreshes snapshot + SSE in online mode', async () => {
    mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
    mockApiClient.getToken.mockReturnValue('existing-token');
    mockApiClient.me.mockResolvedValue(makeAuthResponse());
    mockApiClient.getSnapshot.mockImplementation(async (id: number) => cloneSnapshot(id));

    const store = useSpaceStore();
    await store.bootstrap();
    store.focusFurniture('bed_medicine_drawer', 'comp_med_top');
    expect(store.focusedMode).toBe(true);

    await store.switchHousehold(1002);

    expect(store.activeHouseholdId).toBe(1002);
    expect(store.focusedMode).toBe(false);
    expect(store.selectedFurnitureId).toBeNull();
    expect(store.selectedCompartmentId).toBeNull();
    expect(store.activeRoomId).toBe('parents_living');
    expect(sseUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenLastCalledWith(1002, expect.any(Function));
  });

  it('[PKG-02] keeps a household switch that lands while the login snapshots are still loading', async () => {
    // 复现「切账号后立刻切屋企」竞态：login 的快照加载尚未完成时用户已切到 1002，
    // 登录收尾不得把 activeHouseholdId 覆盖回 defaultHouseholdId(1001)。
    mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
    mockApiClient.getToken.mockReturnValue('existing-token');
    mockApiClient.me.mockResolvedValue(makeAuthResponse());

    let releaseSnapshots: (() => void) | undefined;
    const gated = new Promise<void>((resolve) => {
      releaseSnapshots = resolve;
    });
    let snapshotCalls = 0;
    mockApiClient.getSnapshot.mockImplementation(async (id: number) => {
      snapshotCalls += 1;
      if (snapshotCalls <= 2) {
        // 首次会话（bootstrap）的快照立即返回，让 store 处于有屋企可切的状态
        return cloneSnapshot(id);
      }
      await gated;
      return cloneSnapshot(id);
    });

    const store = useSpaceStore();
    await store.bootstrap();
    expect(store.activeHouseholdId).toBe(1001);

    // 账号切换：login 进入 applyAuthSession，快照加载被 gate 住
    const loginTask = store.login({ account: 'dad', password: 'stownest123' });
    await Promise.resolve();
    await Promise.resolve();

    // 用户在加载期间切到 1002（switchHousehold 自身还要再拉一次快照）
    mockApiClient.getSnapshot.mockImplementationOnce(async (id: number) => cloneSnapshot(id));
    await store.switchHousehold(1002);
    expect(store.activeHouseholdId).toBe(1002);

    releaseSnapshots?.();
    await loginTask;

    expect(store.activeHouseholdId).toBe(1002);
    expect(store.activeHousehold.householdId).toBe(1002);
    expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenLastCalledWith(1002, expect.any(Function));
  });

  it('switches room, clears focus, and triggers detent haptic only when triggered from scrubber', () => {
    const store = useSpaceStore();
    store.focusFurniture('bed_medicine_drawer', 'comp_med_top');

    store.switchRoom('living', true);
    expect(store.activeRoomId).toBe('living');
    expect(store.focusedMode).toBe(false);
    expect(store.selectedFurnitureId).toBeNull();
    expect(mockNativeBridge.triggerDetentHaptic).toHaveBeenCalledTimes(1);

    store.switchRoom('kitchen', false);
    expect(store.activeRoomId).toBe('kitchen');
    expect(mockNativeBridge.triggerDetentHaptic).toHaveBeenCalledTimes(1);
    expect(store.toastMessage).toContain('厨房');
  });

  it('focuses furniture across rooms and expands collapsed bottom sheet to half', () => {
    const store = useSpaceStore();
    store.sheetSnap = 'collapsed';
    store.activeTab = 'inventory';

    store.focusFurniture('liv_tv_console', 'comp_tv_tools');

    expect(store.activeRoomId).toBe('living');
    expect(store.focusedMode).toBe(true);
    expect(store.selectedFurnitureId).toBe('liv_tv_console');
    expect(store.selectedCompartmentId).toBe('comp_tv_tools');
    expect(store.activeTab).toBe('space');
    expect(store.sheetSnap).toBe('half');
  });

  it('blocks VIEWER role in toggleTakeItem and handles offline and online item mutations', async () => {
    const store = useSpaceStore();
    store.activeHousehold.myRole = 'VIEWER';

    await store.toggleTakeItem('i1');
    expect(store.toastMessage).toContain('当前为访客只读身份，仅可查看与找物');
    expect(store.activeItems.find((i) => i.id === 'i1')?.takenByName).toBeNull();

    store.activeHousehold.myRole = 'OWNER';
    await store.toggleTakeItem('i1');
    const itemOffline = store.activeItems.find((i) => i.id === 'i1');
    expect(itemOffline?.takenByName).toBe('我');
    expect(itemOffline?.version).toBe(2);

    await store.toggleTakeItem('i1');
    expect(itemOffline?.takenByName).toBeNull();
    expect(itemOffline?.version).toBe(3);

    store.backendMode = 'online';
    const mutationResult: ItemMutationResultDto = {
      item: itemOffline!,
      snapshotVersion: 15,
      actorName: '我',
      summary: '拿走了「布洛芬缓释胶囊」'
    };
    mockApiClient.takeItem.mockResolvedValue(mutationResult);
    mockApiClient.returnItem.mockResolvedValue(mutationResult);
    mockApiClient.getSnapshot.mockResolvedValue(cloneSnapshot(1001, { snapshotVersion: 15 }));

    await store.toggleTakeItem('i1');
    // PR-A2 乐观锁：takeItem 需携带 expectedVersion
    expect(mockApiClient.takeItem).toHaveBeenCalledWith(1001, 'i1', 3);
    expect(mockApiClient.getSnapshot).toHaveBeenCalledWith(1001);
  });

  it('adds items offline with expiry reminder and adds items online via API', async () => {
    const store = useSpaceStore();
    const initialCount = store.activeItems.length;

    await store.addItem({
      compartmentId: 'comp_med_top',
      name: '体温计',
      category: '药品',
      expireDays: 10,
      seasonal: false
    });

    expect(store.activeItems).toHaveLength(initialCount + 1);
    expect(store.activeItems[0].name).toBe('体温计');
    expect(store.focusedMode).toBe(true);
    expect(mockNativeBridge.scheduleExpiryReminder).toHaveBeenCalledWith(
      expect.stringMatching(/^item_/),
      '体温计',
      10
    );

    store.backendMode = 'online';
    mockApiClient.createItem.mockResolvedValue({} as ItemMutationResultDto);
    mockApiClient.getSnapshot.mockResolvedValue(cloneSnapshot(1001, { snapshotVersion: 16 }));

    await store.addItem({
      compartmentId: '10003',
      name: '退热贴',
      category: '药品',
      expireDays: 20,
      seasonal: false
    });

    expect(mockApiClient.createItem).toHaveBeenCalledWith(1001, {
      compartmentId: 10003,
      name: '退热贴',
      category: '药品',
      expireDays: 20,
      seasonal: false
    });
    expect(mockApiClient.getSnapshot).toHaveBeenCalledWith(1001);
  });

  it('[QA-BUG-015] online addItem with expiring item should also schedule local expiry reminder', async () => {
    const store = useSpaceStore();
    store.backendMode = 'online';
    mockApiClient.createItem.mockResolvedValue({} as ItemMutationResultDto);
    mockApiClient.getSnapshot.mockResolvedValue(cloneSnapshot(1001, { snapshotVersion: 16 }));

    await store.addItem({
      compartmentId: '10003',
      name: '线上临期眼药水',
      category: '药品',
      expireDays: 15,
      seasonal: false
    });

    expect(mockNativeBridge.scheduleExpiryReminder).toHaveBeenCalledWith(
      expect.any(String),
      '线上临期眼药水',
      15
    );
  });

  it('refreshes snapshot and shows real-time sync toast when SSE item-changed or space-changed arrives', async () => {
    mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
    mockApiClient.getToken.mockReturnValue('tok');
    mockApiClient.me.mockResolvedValue(makeAuthResponse());
    mockApiClient.getSnapshot.mockImplementation(async (id: number) => cloneSnapshot(id));

    const store = useSpaceStore();
    await store.bootstrap();
    mockApiClient.getSnapshot.mockClear();

    expect(sseCallback).not.toBeNull();
    sseCallback?.('connected', { householdId: 1001 });
    expect(mockApiClient.getSnapshot).not.toHaveBeenCalled();

    sseCallback?.('item-changed', { summary: '妈妈拿走了「布洛芬缓释胶囊」' });
    await vi.waitFor(() => {
      expect(mockApiClient.getSnapshot).toHaveBeenCalledWith(1001);
    });
    expect(store.toastMessage).toBe('实时同步：妈妈拿走了「布洛芬缓释胶囊」');

    mockApiClient.getSnapshot.mockClear();
    sseCallback?.('space-changed', { summary: '新增房间「书房」' });
    await vi.waitFor(() => {
      expect(mockApiClient.getSnapshot).toHaveBeenCalledWith(1001);
    });
    expect(store.toastMessage).toBe('实时同步：新增房间「书房」');
  });

  // ---- P0-1 OBS-2：扫描结果字段（iconKey / quantity）必须透传到入库接口并在离线态落进内存模型 ----
  it('passes scan candidate iconKey and quantity through to createItem (online)', async () => {
    const store = useSpaceStore();
    store.backendMode = 'online';
    mockApiClient.createItem.mockResolvedValue({} as ItemMutationResultDto);
    mockApiClient.getSnapshot.mockResolvedValue(cloneSnapshot(1001, { snapshotVersion: 16 }));

    await store.addItem({
      compartmentId: '10003',
      name: '日式退烧贴 (6片)',
      category: '药品',
      expireDays: 28,
      seasonal: false,
      iconKey: 'pill',
      quantity: 3
    });

    expect(mockApiClient.createItem).toHaveBeenCalledWith(1001, {
      compartmentId: 10003,
      name: '日式退烧贴 (6片)',
      category: '药品',
      expireDays: 28,
      seasonal: false,
      iconKey: 'pill',
      quantity: 3
    });
  });

  it('defaults icon/quantity exactly as before when scan fields are absent (offline mock mode)', async () => {
    const store = useSpaceStore();
    store.backendMode = 'mock';

    await store.addItem({
      compartmentId: store.activeItems[0].compartmentId,
      name: '离线无候选棉签',
      category: '日用',
      expireDays: 10,
      seasonal: false
    });

    const created = store.activeItems.find((it) => it.name === '离线无候选棉签');
    expect(created).toBeTruthy();
    // 既有派生：有 expireAt → sparkles；数量恒 1
    expect(created!.icon).toBe('sparkles');
    expect(created!.quantity).toBe(1);
  });

  it('persists candidate icon/quantity into the offline model instead of the derived defaults', async () => {
    const store = useSpaceStore();
    store.backendMode = 'mock';

    await store.addItem({
      compartmentId: store.activeItems[0].compartmentId,
      name: '离线候选退烧贴',
      category: '药品',
      expireDays: 28,
      seasonal: false,
      iconKey: 'pill',
      quantity: 4
    });

    const created = store.activeItems.find((it) => it.name === '离线候选退烧贴');
    expect(created!.icon).toBe('pill');
    expect(created!.quantity).toBe(4);
  });
});
