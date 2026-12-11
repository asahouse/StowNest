import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthResponseDto } from '@/services/apiClient';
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

import { useSpaceStore } from '@/stores/useSpaceStore';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';

function snapshot(): HouseholdSnapshot {
  return structuredClone(MOCK_HOUSEHOLDS[0]);
}

function auth(overrides: Partial<AuthResponseDto> = {}): AuthResponseDto {
  return {
    token: 'tok-space-edit',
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

describe('useSpaceStore（PKG-03 空间编辑）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockApiClient.getSnapshot.mockResolvedValue(snapshot());
    mockApiClient.login.mockResolvedValue(auth());
    mockApiClient.createRoom.mockResolvedValue({ id: '900', name: '书房' });
    mockApiClient.updateRoom.mockResolvedValue({ id: '900', name: '书房' });
    mockApiClient.deleteRoom.mockResolvedValue({ snapshotVersion: 13 });
    mockApiClient.reorderRooms.mockResolvedValue({ snapshotVersion: 13 });
    mockApiClient.createFurniture.mockResolvedValue({ id: '901', name: '多层抽屉柜' });
    mockApiClient.updateFurniture.mockResolvedValue({ id: '901', name: '多层抽屉柜' });
    mockApiClient.deleteFurniture.mockResolvedValue({ snapshotVersion: 13 });
    mockApiClient.createCompartment.mockResolvedValue({ id: '902', name: '新抽屉' });
    mockApiClient.updateCompartment.mockResolvedValue({ id: '902', name: '新抽屉' });
    mockApiClient.deleteCompartment.mockResolvedValue({ snapshotVersion: 13 });
    mockApiClient.reorderCompartments.mockResolvedValue({ snapshotVersion: 13 });
    mockApiClient.subscribeHouseholdEvents.mockReturnValue(() => undefined);
  });

  it('演示模式：房间 → 家具 → 改尺寸 → 90° 旋转 → 抽屉增删改与重排全部本地持久化', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    expect(store.canEditSpace).toBe(true);

    await store.createRoom({ name: '书房', widthM: 3.2, depthM: 2.8 });
    const room = store.activeRoom;
    expect(room.name).toBe('书房');
    expect(room.areaSqm).toBeCloseTo(8.96);

    const furnitureId = await store.createFurniture(room.id, 'drawer_unit');
    expect(furnitureId).toBeTruthy();
    const furniture = store.activeRoom.furnitures.find((f) => f.id === furnitureId)!;
    expect(furniture.compartments).toHaveLength(1);
    const defaultCompartmentId = furniture.compartments[0].id;

    await store.updateFurniture(furnitureId!, {
      size: [1.6, 1.5, 0.8]
    });
    expect(furniture.size).toEqual([1.6, 1.5, 0.8]);
    // 落地家具改高后中心 y 自动重新贴地
    expect(furniture.pos[1]).toBeCloseTo(0.75);

    await store.rotateFurniture(furnitureId!, 90);
    expect(furniture.rotationY).toBe(90);
    await store.rotateFurniture(furnitureId!, -90);
    expect(furniture.rotationY).toBe(0);

    const secondId = await store.createCompartment(furnitureId!, '第二格');
    expect(secondId).toBeTruthy();
    expect(furniture.compartments).toHaveLength(2);
    expect(furniture.compartments[1].name).toBe('第二格');

    await store.moveCompartment(secondId!, -1);
    expect(furniture.compartments[0].id).toBe(secondId);

    await store.updateCompartment(secondId!, {
      name: '工具抽',
      size: [1.2, 0.2, 0.5]
    });
    expect(furniture.compartments[0].name).toBe('工具抽');
    expect(furniture.compartments[0].size).toEqual([1.2, 0.2, 0.5]);

    // 默认抽屉里放一件物品，验证删除抽屉会按 schema 级联清掉其下物品。
    store.activeHousehold.items.unshift({
      id: 'item_in_new_drawer',
      householdId: 1001,
      compartmentId: defaultCompartmentId,
      name: '临时物品',
      category: '日用',
      icon: 'package',
      quantity: 1,
      expireAt: null,
      seasonal: false,
      takenByName: null,
      updatedByName: '我',
      version: 1
    });
    const itemsBefore = store.activeItems.length;
    await store.deleteCompartment(defaultCompartmentId);
    expect(furniture.compartments.find((c) => c.id === defaultCompartmentId)).toBeUndefined();
    expect(store.activeItems.length).toBeLessThan(itemsBefore);

    await store.rotateFurniture(furnitureId!, 90);
    // 拖拽落库：落点被网格吸附（0.05m）
    await store.commitFurnitureDrag(furnitureId!, [0.1234, 0.75, -0.876]);
    expect(furniture.pos[0]).toBeCloseTo(0.1);
    // 房间 3.2×2.8、家具旋转 90° 后深度 1.6 → z 最大 1.4-0.8 = 0.6
    expect(furniture.pos[2]).toBeCloseTo(-0.6);

    await store.deleteFurniture(furnitureId!);
    expect(store.activeRoom.furnitures.find((f) => f.id === furnitureId)).toBeUndefined();

    await store.deleteRoom(room.id);
    expect(store.sortedRooms.find((r) => r.id === room.id)).toBeUndefined();
  });

  it('在线模式：每次空间变更都调用对应 REST 接口并刷新快照', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    expect(store.backendMode).toBe('online');
    expect(store.activeRoom.id).toBe('bedroom');

    await store.createRoom({ name: '书房', widthM: 3.2, depthM: 2.8 });
    expect(mockApiClient.createRoom).toHaveBeenCalledWith(
      1001,
      expect.objectContaining({ name: '书房', widthM: 3.2, depthM: 2.8 })
    );
    expect(store.activeRoomId).toBe('900');

    await store.updateRoom('bedroom', { name: '书房 B', widthM: 4, depthM: 3 });
    expect(mockApiClient.updateRoom).toHaveBeenCalledWith(1001, 'bedroom', {
      name: '书房 B',
      widthM: 4,
      depthM: 3
    });

    await store.moveRoom('bedroom', 1);
    expect(mockApiClient.reorderRooms).toHaveBeenCalledWith(1001, expect.any(Array));

    const createdFurnitureId = await store.createFurniture('bedroom', 'drawer_unit');
    expect(mockApiClient.createFurniture).toHaveBeenCalledWith(
      1001,
      'bedroom',
      expect.objectContaining({ templateType: 'drawer_unit' })
    );
    expect(createdFurnitureId).toBe('901');

    await store.rotateFurniture('bed_medicine_drawer', 90);
    expect(mockApiClient.updateFurniture).toHaveBeenCalledWith(
      1001,
      'bed_medicine_drawer',
      expect.objectContaining({ rotationY: 90 })
    );

    await store.commitFurnitureDrag('bed_medicine_drawer', [0.1234, 0.65, -0.876]);
    expect(mockApiClient.updateFurniture).toHaveBeenLastCalledWith(
      1001,
      'bed_medicine_drawer',
      // 房间已改成 4×3、家具已旋转 90°：z 被夹紧到 3/2 - 1.45/2 = 0.775（贴墙）
      expect.objectContaining({ pos: [0.1, 0.65, -0.775] })
    );

    await store.updateFurniture('bed_medicine_drawer', { size: [1.6, 1.5, 0.8] });
    expect(mockApiClient.updateFurniture).toHaveBeenLastCalledWith(
      1001,
      'bed_medicine_drawer',
      expect.objectContaining({ size: [1.6, 1.5, 0.8] })
    );

    await store.createCompartment('bed_medicine_drawer', '新抽屉');
    expect(mockApiClient.createCompartment).toHaveBeenCalledWith(
      1001,
      'bed_medicine_drawer',
      expect.objectContaining({ name: '新抽屉', kind: 'drawer' })
    );

    await store.updateCompartment('comp_med_bottom', { name: '改名抽屉', size: [1, 0.2, 0.5] });
    expect(mockApiClient.updateCompartment).toHaveBeenCalledWith(
      1001,
      'comp_med_bottom',
      expect.objectContaining({ name: '改名抽屉' })
    );

    await store.moveCompartment('comp_med_bottom', -1);
    expect(mockApiClient.reorderCompartments).toHaveBeenCalledWith(
      1001,
      'bed_medicine_drawer',
      expect.any(Array)
    );

    await store.deleteCompartment('comp_med_bottom');
    expect(mockApiClient.deleteCompartment).toHaveBeenCalledWith(1001, 'comp_med_bottom');

    await store.deleteFurniture('bed_medicine_drawer');
    expect(mockApiClient.deleteFurniture).toHaveBeenCalledWith(1001, 'bed_medicine_drawer');

    await store.deleteRoom('bedroom');
    expect(mockApiClient.deleteRoom).toHaveBeenCalledWith(1001, 'bedroom');
  });

  it('访客只读：编辑入口与所有写操作被拒绝', async () => {
    const viewerSnapshot = snapshot();
    viewerSnapshot.myRole = 'VIEWER';
    mockApiClient.getSnapshot.mockResolvedValue(viewerSnapshot);
    mockApiClient.login.mockResolvedValue(
      auth({ households: [{ householdId: 1001, name: '我的屋企', role: 'VIEWER', snapshotVersion: 12 }] })
    );

    const store = useSpaceStore();
    await store.login({ account: 'viewer', password: 'pwd' });
    expect(store.canEditSpace).toBe(false);

    store.openSpaceEditor();
    expect(store.spaceEditOpen).toBe(false);
    expect(store.toastMessage).toContain('只读');

    const ok = await store.createRoom({ name: '不准建', widthM: 3, depthM: 3 });
    expect(ok).toBe(false);
    expect(mockApiClient.createRoom).not.toHaveBeenCalled();
  });

  it('写接口失败：toast 真实错误并刷新快照，不留下半成品', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    mockApiClient.createRoom.mockRejectedValue(new Error('后端拒绝'));

    const ok = await store.createRoom({ name: '书房', widthM: 3, depthM: 3 });

    expect(ok).toBe(false);
    expect(store.toastMessage).toContain('后端拒绝');
    expect(mockApiClient.getSnapshot).toHaveBeenCalled();
    expect(store.spaceEditBusy).toBe(false);
  });
});
