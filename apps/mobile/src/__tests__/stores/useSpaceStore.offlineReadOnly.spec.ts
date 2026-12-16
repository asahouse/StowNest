import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthResponseDto } from '@/services/apiClient';
import { publishSseLinkEvent } from '@/services/sseWatchdog';
import type { HouseholdSnapshot } from '@/types/spatial';

const mockApiClient = vi.hoisted(() => ({
  health: vi.fn(),
  getToken: vi.fn(() => 'tok'),
  setToken: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  getSnapshot: vi.fn(),
  createItem: vi.fn(),
  takeItem: vi.fn(),
  returnItem: vi.fn(),
  updateItem: vi.fn(),
  moveItem: vi.fn(),
  deleteItem: vi.fn(),
  createItemsBatch: vi.fn(),
  fetchAiQuota: vi.fn(),
  searchItems: vi.fn(),
  photoScan: vi.fn(),
  createInvite: vi.fn(),
  createHousehold: vi.fn(),
  listHouseholds: vi.fn(),
  createRoom: vi.fn(),
  updateRoom: vi.fn(),
  deleteRoom: vi.fn(),
  reorderRooms: vi.fn(),
  createFurniture: vi.fn(),
  updateFurniture: vi.fn(),
  deleteFurniture: vi.fn(),
  createCompartment: vi.fn(),
  updateCompartment: vi.fn(),
  deleteCompartment: vi.fn(),
  reorderCompartments: vi.fn(),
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

import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';
import {
  runBatchAddItems,
  runItemDelete,
  runItemEdit,
  runItemMove,
  type ItemActionContext
} from '@/services/itemLifecycleActions';
import { useSpaceStore } from '@/stores/useSpaceStore';

function snapshot(id = 1001, overrides: Partial<HouseholdSnapshot> = {}): HouseholdSnapshot {
  const base = MOCK_HOUSEHOLDS.find((h) => h.householdId === id) ?? MOCK_HOUSEHOLDS[0];
  return {
    ...structuredClone(base),
    ...overrides
  };
}

function auth(overrides: Partial<AuthResponseDto> = {}): AuthResponseDto {
  return {
    token: 'tok-offline-test',
    userId: 1,
    username: 'demo',
    nickname: '我',
    avatarBg: '#D46B43',
    deviceType: 'WEB',
    defaultHouseholdId: 1001,
    households: [
      { householdId: 1001, name: '我的屋企', role: 'OWNER', snapshotVersion: 12 },
      { householdId: 1002, name: '父母家', role: 'OWNER', snapshotVersion: 5 }
    ],
    ...overrides
  };
}

function expectZeroWriteApiCalls(): void {
  expect(mockApiClient.createItem).not.toHaveBeenCalled();
  expect(mockApiClient.takeItem).not.toHaveBeenCalled();
  expect(mockApiClient.returnItem).not.toHaveBeenCalled();
  expect(mockApiClient.updateItem).not.toHaveBeenCalled();
  expect(mockApiClient.moveItem).not.toHaveBeenCalled();
  expect(mockApiClient.deleteItem).not.toHaveBeenCalled();
  expect(mockApiClient.createItemsBatch).not.toHaveBeenCalled();
  expect(mockApiClient.photoScan).not.toHaveBeenCalled();
  expect(mockApiClient.createInvite).not.toHaveBeenCalled();
  expect(mockApiClient.createHousehold).not.toHaveBeenCalled();
  expect(mockApiClient.createRoom).not.toHaveBeenCalled();
  expect(mockApiClient.updateRoom).not.toHaveBeenCalled();
  expect(mockApiClient.deleteRoom).not.toHaveBeenCalled();
  expect(mockApiClient.reorderRooms).not.toHaveBeenCalled();
  expect(mockApiClient.createFurniture).not.toHaveBeenCalled();
  expect(mockApiClient.updateFurniture).not.toHaveBeenCalled();
  expect(mockApiClient.deleteFurniture).not.toHaveBeenCalled();
  expect(mockApiClient.createCompartment).not.toHaveBeenCalled();
  expect(mockApiClient.updateCompartment).not.toHaveBeenCalled();
  expect(mockApiClient.deleteCompartment).not.toHaveBeenCalled();
  expect(mockApiClient.reorderCompartments).not.toHaveBeenCalled();
  expect(mockApiClient.login).not.toHaveBeenCalled();
}

describe('useSpaceStore · offline / reconnecting read-only boundary', () => {
  let trackedStores: Array<ReturnType<typeof useSpaceStore>> = [];

  function createTrackedStore() {
    const store = useSpaceStore();
    trackedStores.push(store);
    return store;
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    trackedStores = [];
    vi.clearAllMocks();
    mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
    mockApiClient.login.mockResolvedValue(auth());
    mockApiClient.getSnapshot.mockImplementation(async (id: number) => snapshot(id));
    mockApiClient.subscribeHouseholdEvents.mockReturnValue(() => undefined);
  });

  afterEach(() => {
    for (const s of trackedStores) s.$dispose();
    trackedStores = [];
  });

  for (const mode of ['offline', 'reconnecting'] as const) {
    it(`rejects every item, space, household, and AI write without queuing or local mutation when backendMode=${mode}`, async () => {
      const store = createTrackedStore();
      await store.login({ account: 'demo', password: 'pwd' });
      mockApiClient.login.mockClear();
      mockApiClient.getSnapshot.mockClear();

      const beforeSnapshot = JSON.stringify(store.activeHousehold);
      const expectedPrefix = mode === 'offline' ? '当前离线' : '重连中';

      store.backendMode = mode;
      expect(store.isNetworkReadOnly).toBe(true);
      expect(store.spaceBuilderWritesBlocked).toBe(true);
      expect(store.offlineWriteHint).toContain(expectedPrefix);

      // 物品生命周期写操作
      await store.toggleTakeItem('i1');
      expect(store.toastMessage).toContain(expectedPrefix);
      expect(store.toastMessage).not.toMatch(/OWNER|ADMIN|MEMBER|VIEWER/);

      expect(
        await store.addItem({
          compartmentId: 'comp_med_top',
          name: '离线不入库',
          category: '药品',
          expireDays: 10,
          seasonal: false
        })
      ).toBe(false);
      expect(store.toastMessage).toContain(expectedPrefix);

      expect(
        await store.editItem('i1', {
          name: '改名失败',
          category: '药品',
          iconKey: 'pill',
          quantity: 3,
          expireDays: 10,
          seasonal: false
        })
      ).toBe(false);
      expect(await store.moveItem('i1', 'comp_med_bottom')).toBe(false);
      expect(await store.deleteItem('i1')).toBe(false);
      expect(
        await store.batchAddItems([
          { compartmentId: 10003, name: '批量不提交', category: '日用', expireDays: null, quantity: 1 }
        ])
      ).toBeNull();

      store.openItemLifecycle('i1');
      expect(store.itemLifecycleOpen).toBe(false);
      expect(store.toastMessage).toContain(expectedPrefix);

      store.openBatchIngest();
      expect(store.batchIngestOpen).toBe(false);
      expect(store.toastMessage).toContain(expectedPrefix);

      // 空间「搭空间」写操作
      store.openSpaceEditor();
      expect(store.spaceEditOpen).toBe(false);
      expect(store.toastMessage).toContain(expectedPrefix);

      expect(await store.createRoom({ name: '新书房', widthM: 3, depthM: 3 })).toBe(false);
      expect(await store.updateRoom('bedroom', { name: '改主卧', widthM: 6 })).toBe(false);
      expect(await store.deleteRoom('bedroom')).toBe(false);
      expect(await store.moveRoom('bedroom', 1)).toBe(false);

      expect(await store.createFurniture('bedroom', 'drawer_unit')).toBeNull();
      expect(await store.updateFurniture('bed_medicine_drawer', { rotationY: 90 })).toBe(false);
      expect(await store.deleteFurniture('bed_medicine_drawer')).toBe(false);
      expect(await store.rotateFurniture('bed_medicine_drawer', 90)).toBe(false);
      expect(await store.commitFurnitureDrag('bed_medicine_drawer', [0, 0.65, -1.5])).toBe(false);

      expect(await store.createCompartment('bed_medicine_drawer', '新格')).toBeNull();
      expect(await store.updateCompartment('comp_med_top', { name: '改格名' })).toBe(false);
      expect(await store.deleteCompartment('comp_med_top')).toBe(false);
      expect(await store.moveCompartment('comp_med_bottom', -1)).toBe(false);

      expect(await store.commitRoomDraft(true)).toBe(false);
      expect(await store.builderAddFurniture('desk')).toBeNull();
      expect(await store.builderRotateFurniture('bed_medicine_drawer', 90)).toBe(false);
      expect(await store.builderResizeFurniture('bed_medicine_drawer', [1.5, 1.3, 0.7])).toBe(false);
      expect(await store.builderCommitFurnitureDrag('bed_medicine_drawer', [0, 0.65, -1.5])).toBe(false);
      expect(await store.builderAddCompartmentSlot('bed_medicine_drawer')).toBeNull();
      expect(await store.builderMoveCompartment('comp_med_bottom', -1)).toBe(false);
      expect(await store.builderEqualizeCompartments('bed_medicine_drawer')).toBe(false);
      const renameRes = await store.builderRenameCompartment('comp_med_top', '新格名');
      expect(renameRes.ok).toBe(false);
      expect(renameRes.error).toContain(expectedPrefix);

      store.builderGoPutItem('scan');
      expect(store.overlayTask).toBe('none');
      expect(store.toastMessage).toContain(expectedPrefix);

      // 新建屋企 / 示例家
      expect(await store.createHousehold('新家')).toBe(false);
      expect(await store.loadDemoHousehold()).toBe(false);

      // AI 识物 / 邀请码 / 演示切换
      expect(await store.scanPhotoWithAi('10003', '药箱')).toBeNull();
      expect(store.toastMessage).toContain(expectedPrefix);

      await store.createInviteCode();
      expect(store.toastMessage).toContain(expectedPrefix);

      await store.switchDemoAccount('mom');
      expect(store.toastMessage).toContain(expectedPrefix);

      expectZeroWriteApiCalls();
      expect(mockApiClient.getSnapshot).not.toHaveBeenCalled();
      expect(JSON.stringify(store.activeHousehold)).toBe(beforeSnapshot);
    });
  }

  it('defense-in-depth: itemLifecycleActions rejects offline/reconnecting directly without mutating mock data', async () => {
    for (const mode of ['offline', 'reconnecting'] as const) {
      const hh = snapshot(1001);
      const before = JSON.stringify(hh);
      const toast = vi.fn();
      const refresh = vi.fn(async () => undefined);
      const ctx: ItemActionContext = {
        householdId: 1001,
        household: hh,
        role: 'OWNER',
        backendMode: mode,
        nickname: '我',
        toast,
        refresh
      };

      expect(
        await runItemEdit(ctx, 'i1', {
          name: '不应写入',
          category: '药品',
          iconKey: 'pill',
          quantity: 5,
          expireDays: 10,
          seasonal: false
        })
      ).toBe(false);
      expect(await runItemMove(ctx, 'i1', 'comp_med_bottom', '下格', 10004)).toBe(false);
      expect(await runItemDelete(ctx, 'i1')).toBe(false);
      expect(
        await runBatchAddItems(ctx, [
          { compartmentId: 10003, name: '不应入库', category: '日用', expireDays: null, quantity: 1 }
        ])
      ).toBeNull();

      expectZeroWriteApiCalls();
      expect(refresh).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledTimes(4);
      expect(toast.mock.calls[0][0]).toContain(mode === 'offline' ? '当前离线' : '重连中');
      expect(JSON.stringify(hh)).toBe(before);
    }
  });

  it('privacy write-guard extension point enforces network read-only and VIEWER boundaries', async () => {
    const store = createTrackedStore();
    await store.login({ account: 'demo', password: 'pwd' });

    expect(store.evaluateWriteGuard('privacy')).toEqual({
      allowed: true,
      reason: 'ok',
      message: ''
    });

    store.backendMode = 'offline';
    const offlineGuard = store.evaluateWriteGuard('privacy');
    expect(offlineGuard.allowed).toBe(false);
    expect(offlineGuard.reason).toBe('offline');
    expect(offlineGuard.message).toContain('当前离线');
    expect(store.guardWrite('privacy')).toBe(false);
    expect(store.toastMessage).toContain('当前离线');

    store.backendMode = 'reconnecting';
    const reconnectingGuard = store.evaluateWriteGuard('privacy');
    expect(reconnectingGuard.allowed).toBe(false);
    expect(reconnectingGuard.reason).toBe('reconnecting');
    expect(reconnectingGuard.message).toContain('重连中');

    store.backendMode = 'online';
    store.activeHousehold.myRole = 'VIEWER';
    const viewerGuard = store.evaluateWriteGuard('privacy');
    expect(viewerGuard.allowed).toBe(false);
    expect(viewerGuard.reason).toBe('permission');
    expect(viewerGuard.message).toContain('访客');
  });

  it('reconciles by snapshotVersion on reconnect, clears stale read-only state, and preserves dirty room draft', async () => {
    const store = createTrackedStore();
    await store.login({ account: 'demo', password: 'pwd' });
    store.openSpaceEditor(1);

    // 模拟之前写接口遇 403 残留本地只读，且用户改了未提交草稿
    store.spaceBuilderForbidden = true;
    store.updateRoomDraft({ name: '我的未提交主卧', w: 6.2 }, { source: 'input' });
    expect(store.spaceBuilderDirty).toBe(true);

    // 断网 → 重连中 → 恢复在线（远端版本前进 12 → 15）
    window.dispatchEvent(new Event('offline'));
    expect(store.backendMode).toBe('offline');
    expect(store.isNetworkReadOnly).toBe(true);

    const remoteSnap = snapshot(1001, { snapshotVersion: 15, name: '我的屋企', myRole: 'OWNER' });
    remoteSnap.rooms[0].name = '远端改名主卧';
    mockApiClient.getSnapshot.mockResolvedValueOnce(remoteSnap);

    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => {
      expect(mockApiClient.retryHouseholdEventsNow).toHaveBeenCalledWith(1001);
    });
    expect(store.backendMode).toBe('reconnecting');

    publishSseLinkEvent({ type: 'reconnected', householdId: 1001 });
    await vi.waitFor(() => {
      expect(store.activeHousehold.snapshotVersion).toBe(15);
    });

    // 过期只读态已清掉，未提交草稿保留不被远端覆盖
    expect(store.backendMode).toBe('online');
    expect(store.isNetworkReadOnly).toBe(false);
    expect(store.spaceBuilderForbidden).toBe(false);
    expect(store.spaceBuilderWritesBlocked).toBe(false);
    expect(store.spaceBuilderRoomDraft.name).toBe('我的未提交主卧');
    expect(store.spaceBuilderRoomDraft.w).toBe(6.2);

    // 若版本号相等（15 === 15），对账 skip，不覆盖本地快照引用
    const snapshotRefBeforeSkip = store.activeHousehold;
    mockApiClient.getSnapshot.mockResolvedValueOnce(snapshot(1001, { snapshotVersion: 15 }));
    await store.reconcileAfterReconnect();
    expect(store.activeHousehold).toBe(snapshotRefBeforeSkip);
  });

  it('reattaches SSE and reconciles cleanly if user switched household while offline', async () => {
    const store = createTrackedStore();
    await store.login({ account: 'demo', password: 'pwd' });
    expect(store.activeHouseholdId).toBe(1001);
    mockApiClient.subscribeHouseholdEvents.mockClear();

    window.dispatchEvent(new Event('offline'));
    expect(store.backendMode).toBe('offline');

    // 离线期间切换到 1002
    await store.switchHousehold(1002);
    expect(store.activeHouseholdId).toBe(1002);
    expect(mockApiClient.subscribeHouseholdEvents).not.toHaveBeenCalled();

    const remote1002 = snapshot(1002, { snapshotVersion: 9 });
    mockApiClient.getSnapshot.mockResolvedValueOnce(remote1002);

    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => {
      expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenCalledWith(1002, expect.any(Function));
    });
    await vi.waitFor(() => {
      expect(store.activeHousehold.snapshotVersion).toBe(9);
    });
    expect(store.backendMode).toBe('online');
    expect(store.isNetworkReadOnly).toBe(false);
  });
});
