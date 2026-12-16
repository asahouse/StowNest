import { createPinia, disposePinia, getActivePinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  listHouseholds: vi.fn(),
  createHousehold: vi.fn(),
  createItem: vi.fn(),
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
import { publishSseLinkEvent } from '@/services/sseWatchdog';

function snapshot(): HouseholdSnapshot {
  return structuredClone(MOCK_HOUSEHOLDS[0]);
}

function emptySnapshot(role: HouseholdSnapshot['myRole'] = 'OWNER'): HouseholdSnapshot {
  return {
    householdId: 1001,
    name: '我的屋企',
    myRole: role,
    snapshotVersion: 1,
    members: [{ userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role }],
    rooms: [],
    items: [],
    logs: []
  };
}

function auth(overrides: Partial<AuthResponseDto> = {}): AuthResponseDto {
  return {
    token: 'tok-builder',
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

function resetPinia(): void {
  const prev = getActivePinia();
  if (prev) disposePinia(prev);
  setActivePinia(createPinia());
}

describe('useSpaceStore · 搭空间 Phase B-2', () => {
  beforeEach(() => {
    resetPinia();
    vi.clearAllMocks();
    mockApiClient.getSnapshot.mockResolvedValue(snapshot());
    mockApiClient.login.mockResolvedValue(auth());
    mockApiClient.listHouseholds.mockResolvedValue([
      { householdId: 1001, name: '我的屋企', role: 'OWNER', snapshotVersion: 12 }
    ]);
    mockApiClient.createHousehold.mockResolvedValue({ householdId: 2001, name: '新家', role: 'OWNER' });
    mockApiClient.createItem.mockResolvedValue({
      item: {
        id: 'item_1',
        householdId: 1001,
        compartmentId: 'comp_1',
        name: '常备药盒',
        category: '药品',
        icon: 'pill',
        quantity: 1,
        expireAt: null,
        seasonal: false,
        takenByName: null,
        updatedByName: '我',
        version: 1
      },
      snapshotVersion: 2,
      actorName: '我',
      summary: 'ok'
    });
    mockApiClient.createRoom.mockResolvedValue({ id: '900', name: '书房' });
    mockApiClient.updateRoom.mockResolvedValue({ id: '900', name: '书房' });
    mockApiClient.createFurniture.mockResolvedValue({ id: '901', name: '多层抽屉柜' });
    mockApiClient.updateFurniture.mockResolvedValue({ id: '901', name: '多层抽屉柜' });
    mockApiClient.deleteFurniture.mockResolvedValue({ snapshotVersion: 13 });
    mockApiClient.createCompartment.mockResolvedValue({ id: '902', name: '第 2 格' });
    mockApiClient.updateCompartment.mockResolvedValue({ id: '902', name: '第 2 格' });
    mockApiClient.deleteCompartment.mockResolvedValue({ snapshotVersion: 13 });
    mockApiClient.reorderCompartments.mockResolvedValue({ snapshotVersion: 13 });
    mockApiClient.subscribeHouseholdEvents.mockReturnValue(() => undefined);
  });

  afterEach(() => {
    const active = getActivePinia();
    if (active) disposePinia(active);
  });

  it('权限口径唯一：MEMBER 只读、ADMIN 可编辑；入口/写操作全部拒绝', async () => {
    const memberSnapshot = snapshot();
    memberSnapshot.myRole = 'MEMBER';
    mockApiClient.getSnapshot.mockResolvedValue(memberSnapshot);
    mockApiClient.login.mockResolvedValue(
      auth({ households: [{ householdId: 1001, name: '我的屋企', role: 'MEMBER', snapshotVersion: 12 }] })
    );
    const store = useSpaceStore();
    await store.login({ account: 'member', password: 'pwd' });
    expect(store.canEditSpace).toBe(false);
    store.openSpaceEditor();
    expect(store.spaceEditOpen).toBe(false);
    expect(store.spaceEditBusy).toBe(false);
    const ok = await store.createRoom({ name: '不准建', widthM: 3, depthM: 3 });
    expect(ok).toBe(false);
    expect(mockApiClient.createRoom).not.toHaveBeenCalled();

    resetPinia();
    const adminSnapshot = snapshot();
    adminSnapshot.myRole = 'ADMIN';
    mockApiClient.getSnapshot.mockResolvedValue(adminSnapshot);
    mockApiClient.login.mockResolvedValue(
      auth({ households: [{ householdId: 1001, name: '我的屋企', role: 'ADMIN', snapshotVersion: 12 }] })
    );
    const store2 = useSpaceStore();
    await store2.login({ account: 'admin', password: 'pwd' });
    expect(store2.canEditSpace).toBe(true);
    store2.openSpaceEditor();
    expect(store2.overlayTask).toBe('spaceEdit');
  });

  it('入口步解析：无屋企 E0-A → 0；有屋企无房间 E0-B → 1；有房间 → 2', async () => {
    mockApiClient.getSnapshot.mockResolvedValue(emptySnapshot());
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    store.openSpaceEditor();
    expect(store.spaceBuilderStep).toBe(1);
    expect(store.overlayTask).toBe('spaceEdit');

    resetPinia();
    mockApiClient.getSnapshot.mockResolvedValue(snapshot());
    const store2 = useSpaceStore();
    await store2.login({ account: 'demo', password: 'pwd' });
    store2.openSpaceEditor();
    expect(store2.spaceBuilderStep).toBe(2);
  });

  it('Step 1 草稿：预设不写库、缩小挡住家具、非法输入不写库、下一步才 POST', async () => {
    mockApiClient.getSnapshot.mockResolvedValue(emptySnapshot());
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    store.openSpaceEditor();
    expect(store.spaceBuilderStep).toBe(1);
    expect(store.spaceBuilderRoomDraft.roomId).toBeNull();

    store.updateRoomDraft({ w: 4.2, d: 3.6, name: '主卧' }, { source: 'preset' });
    expect(store.spaceBuilderRoomDraft.w).toBe(4.2);
    expect(store.spaceBuilderRoomDraft.name).toBe('主卧');
    expect(mockApiClient.createRoom).not.toHaveBeenCalled();
    expect(mockApiClient.updateRoom).not.toHaveBeenCalled();
    expect(store.spaceBuilderRuler).toBe('4.20 m × 3.60 m · 15.12 ㎡');

    // 非法尺寸：不静默夹紧、不改草稿
    expect(store.updateRoomDraft({ w: 0.5 }, { source: 'input' })).toBe(false);
    expect(store.spaceBuilderRoomDraft.w).toBe(4.2);
    expect(store.spaceBuilderRoomError).toContain('1.50 m ~ 12.00 m');

    // 新房间：拖拽/步进不提交，下一步才 POST
    expect(store.updateRoomDraft({ d: 3.0 }, { source: 'stepper', commit: true })).toBe(true);
    expect(mockApiClient.createRoom).not.toHaveBeenCalled();
    const nextOk = await store.builderGoNext();
    expect(nextOk).toBe(true);
    expect(mockApiClient.createRoom).toHaveBeenCalledWith(1001, {
      name: '主卧',
      widthM: 4.2,
      depthM: 3.0
    });
    expect(store.spaceBuilderStep).toBe(2);
  });

  it('已有房间：预设不写库；拖拽松手提交 1 次 PATCH；缩小挡住家具', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    store.openSpaceEditor(1);
    expect(store.spaceBuilderRoomDraft.roomId).toBe('bedroom');

    // 预设只改草稿
    store.updateRoomDraft({ w: 5.0, d: 4.5 }, { source: 'preset' });
    expect(mockApiClient.updateRoom).not.toHaveBeenCalled();

    // 缩小到 4×3 会让卧室家具出界 → 阻断
    expect(store.updateRoomDraft({ w: 4, d: 3 }, { source: 'drag' })).toBe(false);
    expect(store.spaceBuilderRoomError).toBe('有家具超出新边界，请先移入房间内');
    expect(store.spaceBuilderRoomDraft.w).toBe(5.0);

    // 合法放大 → 拖拽松手提交 1 次 PATCH
    store.updateRoomDraft({ w: 6.0 }, { source: 'drag' });
    expect(mockApiClient.updateRoom).not.toHaveBeenCalled();
    await store.commitRoomDraft();
    expect(mockApiClient.updateRoom).toHaveBeenCalledTimes(1);
    // 字段级 payload：未改名称不发 name（避免 layoutSource 被洗成 MANUAL）
    expect(mockApiClient.updateRoom).toHaveBeenCalledWith(1001, 'bedroom', {
      widthM: 6.0,
      depthM: 4.5
    });
  });

  it('Step 1 字段级 dirty：无变更不发 PATCH；只改名称只发 name；名称未提交计入未保存确认（P1-4）', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    store.openSpaceEditor(1);
    expect(store.spaceBuilderDirty).toBe(false);

    // 无变更直接提交 / 下一步：零 PATCH
    await store.commitRoomDraft();
    expect(mockApiClient.updateRoom).not.toHaveBeenCalled();
    expect(store.spaceBuilderDirty).toBe(false);

    // 只改名称（尚未 blur）：dirty = true，硬件返回/Escape 先弹未保存确认
    store.updateRoomDraft({ name: '主卧 B' }, { source: 'input' });
    expect(store.spaceBuilderDirty).toBe(true);
    expect(store.requestBuilderExit()).toBe(true);
    expect(store.spaceBuilderConfirmOpen).toBe(true);
    store.cancelBuilderDiscard();

    // 改回原名 → 重新变干净（不误弹确认）
    store.updateRoomDraft({ name: '主卧' }, { source: 'input' });
    expect(store.spaceBuilderDirty).toBe(false);

    // 只改名称并提交：payload 只有 name
    store.updateRoomDraft({ name: '主卧 B' }, { source: 'input' });
    await store.commitRoomDraft();
    expect(mockApiClient.updateRoom).toHaveBeenCalledTimes(1);
    expect(mockApiClient.updateRoom).toHaveBeenCalledWith(1001, 'bedroom', { name: '主卧 B' });
    expect(store.spaceBuilderDirty).toBe(false);

    // 再次提交无变更：不再 PATCH
    mockApiClient.updateRoom.mockClear();
    await store.commitRoomDraft();
    expect(mockApiClient.updateRoom).not.toHaveBeenCalled();
  });

  it('收纳格上移/下移按列表显示顺序（上→下 y 降序）工作且落库顺序一致（P0-1）', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    await store.createRoom({ name: '收纳测试', widthM: 4, depthM: 4 });
    store.openSpaceEditor(2);
    const furId = await store.builderAddFurniture('drawer_unit');
    expect(furId).toBeTruthy();
    store.selectBuilderFurniture(furId!);
    store.setBuilderStep(3);
    const fur = store.selectedFurniture!;
    // 追加两格 → 共 3 格
    await store.builderAddCompartmentSlot(furId!);
    await store.builderAddCompartmentSlot(furId!);
    await store.builderEqualizeCompartments(furId!);

    const displayTopDown = () =>
      [...store.selectedFurniture!.compartments]
        .sort((a, b) => b.localOffset[1] - a.localOffset[1])
        .map((c) => c.name);
    const before = displayTopDown();
    expect(before).toHaveLength(3);
    expect(new Set(before).size).toBe(3);

    // 把列表中间项「上移」：应与它上方项交换位置（索引 -1）
    const middle = [...store.selectedFurniture!.compartments].sort(
      (a, b) => b.localOffset[1] - a.localOffset[1]
    )[1];
    await store.builderMoveCompartment(middle.id, -1);
    const afterUp = displayTopDown();
    expect(afterUp[0]).toBe(before[1]);
    expect(afterUp[1]).toBe(before[0]);
    // 存储数组顺序 = 显示顺序（y 降序）
    expect(store.selectedFurniture!.compartments.map((c) => c.name)).toEqual(afterUp);

    // 再下移回到原位
    await store.builderMoveCompartment(middle.id, 1);
    expect(displayTopDown()).toEqual(before);
    expect(store.selectedFurniture!.compartments.map((c) => c.name)).toEqual(before);
    void fur;
  });

  it('家具尺寸校验：0.05 整数倍 + 吊柜 y - h/2 ≥ 0（P1-5）', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    await store.createRoom({ name: '吊柜房', widthM: 6, depthM: 5 });
    store.openSpaceEditor(2);
    const wallId = await store.builderAddFurniture('wall_cabinet');
    expect(wallId).toBeTruthy();
    store.selectBuilderFurniture(wallId!);
    // 非 0.05 整数倍 → 拒绝
    expect(await store.builderResizeFurniture(wallId!, [2.3, 0.88, 0.56])).toBe(false);
    // 吊柜高度 4.0 → y=1.75, 1.75 - 2.0 < 0 → 拒绝
    expect(await store.builderResizeFurniture(wallId!, [2.3, 4.0, 0.55])).toBe(false);
    expect(store.selectedFurniture!.size[1]).toBeCloseTo(0.88);
    expect(store.toastMessage).toContain('底部不能低于地面');
  });

  it('Step 2：房间放不下不创建；wall_cabinet 默认 y=1.75；越界/重叠旋转被拒', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    await store.createRoom({ name: '小房', widthM: 1.5, depthM: 1.5 });
    expect(store.spaceBuilderStep).toBe(1);
    // 小房放不下储物箱床 → 不创建 + 无幽灵节点
    const bedId = await store.builderAddFurniture('bed_storage');
    expect(bedId).toBeNull();
    expect(store.activeRoom.furnitures).toHaveLength(0);
    expect(store.toastMessage).toContain('房间放不下这件家具');

    await store.createRoom({ name: '客厅', widthM: 6, depthM: 5 });
    const wallId = await store.builderAddFurniture('wall_cabinet');
    expect(wallId).toBeTruthy();
    const wall = store.activeRoom.furnitures.find((f) => f.id === wallId)!;
    expect(wall.pos[1]).toBeCloseTo(1.75);

    const drawerId = await store.builderAddFurniture('drawer_unit')!;
    expect(drawerId).toBeTruthy();
    const drawer = store.activeRoom.furnitures.find((f) => f.id === drawerId)!;
    // 把抽屉柜挪到墙柜正下方 → 重叠
    const moved = await store.builderCommitFurnitureDrag(drawerId!, [wall.pos[0], drawer.pos[1], wall.pos[2]]);
    expect(moved).toBe(false);
    expect(store.toastMessage).toMatch(/重叠|超出房间边界/);
  });

  it('Step 3：均分/新增/删除最后格被阻止/名称校验/完成引导同帧切任务层', async () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(2);
    const furId = await store.builderAddFurniture('drawer_unit');
    expect(furId).toBeTruthy();
    store.selectBuilderFurniture(furId!);
    store.setBuilderStep(3);
    const fur = store.selectedFurniture!;
    expect(fur.compartments).toHaveLength(1);

    // 至少保留一格：DELETE 被阻止
    const removed = await store.deleteCompartment(fur.compartments[0].id);
    expect(removed).toBe(false);
    expect(store.toastMessage).toContain('至少保留一格收纳空间');

    // 增加一格 → 均分后几何合法（格数 2）
    const secondId = await store.builderAddCompartmentSlot(furId!);
    expect(secondId).toBeTruthy();
    expect(store.selectedFurniture!.compartments).toHaveLength(2);
    const layoutCheck = await store.builderEqualizeCompartments(furId!);
    expect(layoutCheck).toBe(true);
    const comps = store.selectedFurniture!.compartments;
    const sorted = [...comps].sort((a, b) => a.localOffset[1] - b.localOffset[1]);
    const gap = sorted[1].localOffset[1] - sorted[0].localOffset[1] - sorted[0].size[1];
    expect(gap).toBeGreaterThanOrEqual(0.02 - 1e-6);

    // 名称校验
    const bad = await store.builderRenameCompartment(secondId!, '  ');
    expect(bad.ok).toBe(false);
    const tooLong = await store.builderRenameCompartment(secondId!, '格'.repeat(17));
    expect(tooLong.ok).toBe(false);
    const good = await store.builderRenameCompartment(secondId!, '常备药');
    expect(good.ok).toBe(true);
    expect(store.selectedFurniture!.compartments.find((c) => c.id === secondId)!.name).toBe('常备药');

    // 完成引导：默认目标格 = 最后操作的格；主/次 CTA 同帧切换任务层
    store.completeSpaceBuilder();
    expect(store.spaceBuilderComplete).toBe(true);
    expect(store.selectedCompartmentId).toBe(secondId);
    store.builderGoPutItem('scan');
    expect(store.overlayTask).toBe('scan');
    expect(store.selectedCompartmentId).toBe(secondId);
    store.builderGoPutItem('manual');
    expect(store.overlayTask).toBe('bulkImport');
    expect(store.selectedCompartmentId).toBe(secondId);
  });

  it('未保存确认：脏位打开确认，取消保留草稿，放弃零写请求并关闭', () => {
    const store = useSpaceStore();
    store.enterDemoMode();
    store.openSpaceEditor(1);
    store.updateRoomDraft({ w: 5.5 }, { source: 'input' });
    expect(store.spaceBuilderDirty).toBe(true);
    // 返回 → 弹确认（不立刻关闭）
    expect(store.requestBuilderExit()).toBe(true);
    expect(store.spaceBuilderConfirmOpen).toBe(true);
    store.cancelBuilderDiscard();
    expect(store.spaceBuilderConfirmOpen).toBe(false);
    expect(store.spaceBuilderRoomDraft.w).toBe(5.5);
    // 再次返回 → 确认 → 放弃
    store.requestBuilderExit();
    store.discardBuilderDraft();
    expect(store.spaceBuilderDirty).toBe(false);
    expect(store.overlayTask).toBe('none');
  });

  it('409 冲突：刷新快照 + 提示可见 + 草稿保留；500 回滚且 busy 复位', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    store.openSpaceEditor(1);
    store.updateRoomDraft({ w: 6.0 }, { source: 'input' });
    mockApiClient.updateRoom.mockRejectedValueOnce(new mockApiError.ApiError('conflict', 409, 'CONFLICT'));
    const ok409 = await store.commitRoomDraft();
    expect(ok409).toBe(false);
    expect(store.spaceBuilderConflict).toContain('空间刚被家人更新');
    expect(store.spaceBuilderRoomDraft.w).toBe(6.0);
    expect(store.spaceEditBusy).toBe(false);

    // 409 后的草稿仍保留（w=6.0）；再改一次让字段级 diff 存在，验证 500 回滚
    store.updateRoomDraft({ w: 6.1 }, { source: 'input' });
    mockApiClient.updateRoom.mockRejectedValueOnce(new Error('服务器异常'));
    const ok500 = await store.commitRoomDraft();
    expect(ok500).toBe(false);
    expect(store.spaceEditBusy).toBe(false);
    expect(store.toastMessage).toContain('服务器异常');
  });

  it('403：本地收敛只读，后续写请求为 0', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    store.openSpaceEditor(1);
    mockApiClient.updateRoom.mockRejectedValueOnce(new mockApiError.ApiError('forbidden', 403, 'FORBIDDEN'));
    await store.updateRoom('bedroom', { widthM: 5.5 });
    expect(store.spaceBuilderForbidden).toBe(true);
    expect(store.spaceBuilderWritesBlocked).toBe(true);
    mockApiClient.updateRoom.mockClear();
    const ok = await store.updateRoom('bedroom', { widthM: 5.6 });
    expect(ok).toBe(false);
    expect(mockApiClient.updateRoom).not.toHaveBeenCalled();
  });

  it('离线：入口点击不打开任务层，已打开时写控件统一阻断', async () => {
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    store.openSpaceEditor();
    expect(store.overlayTask).toBe('spaceEdit');
    store.forceOfflineForDiagnostics();
    expect(store.isNetworkReadOnly).toBe(true);
    expect(store.spaceBuilderWritesBlocked).toBe(true);
    const ok = await store.updateRoomDraft({ w: 5.5 }, { source: 'input', commit: true });
    expect(ok).toBe(true); // 草稿可编辑（不丢）
    const committed = await store.commitRoomDraft();
    expect(committed).toBe(false);
    expect(mockApiClient.updateRoom).not.toHaveBeenCalled();
    store.closeSpaceEditor();
    store.openSpaceEditor();
    expect(store.overlayTask).toBe('none');
    expect(store.toastMessage).toContain('当前离线，暂时不能修改空间');
  });

  it('示例家中途失败回滚：删除已建示例房并回到空白可重试（must-fix 3）', async () => {
    mockApiClient.getSnapshot.mockResolvedValue(emptySnapshot());
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    mockApiClient.createRoom.mockResolvedValueOnce({ id: '900', name: '示例客厅' });
    mockApiClient.createFurniture
      .mockResolvedValueOnce({ id: '901', name: '多层抽屉柜' })
      .mockRejectedValueOnce(new Error('创建第二件家具失败'));
    mockApiClient.deleteRoom.mockResolvedValue({ snapshotVersion: 9 });

    const ok = await store.loadDemoHousehold();
    expect(ok).toBe(false);
    expect(mockApiClient.deleteRoom).toHaveBeenCalledWith(1001, '900');
    expect(store.spaceBuilderDemoBusy).toBe(false);
    expect(store.activeHousehold.rooms).toHaveLength(0);
    expect(store.toastMessage).toContain('加载示例家失败');
  });

  it('E0-A：内联新建屋企校验 + 成功后直达 Step 1', async () => {
    mockApiClient.getSnapshot.mockResolvedValueOnce(emptySnapshot());
    mockApiClient.login.mockResolvedValueOnce(
      auth({ defaultHouseholdId: null, households: [] })
    );
    const store = useSpaceStore();
    await store.login({ account: 'new', password: 'pwd' });
    expect(store.households).toHaveLength(0);
    store.openSpaceEditor();
    expect(store.spaceBuilderStep).toBe(0);

    // 空名/超长被拒且零写请求
    expect(await store.createHousehold('   ')).toBe(false);
    expect(await store.createHousehold('家'.repeat(33))).toBe(false);
    expect(mockApiClient.createHousehold).not.toHaveBeenCalled();

    mockApiClient.getSnapshot.mockResolvedValueOnce(emptySnapshot());
    mockApiClient.createHousehold.mockResolvedValueOnce({ householdId: 2001, name: '新家', role: 'OWNER' });
    const created = await store.createHousehold('新家');
    expect(created).toBe(true);
    expect(mockApiClient.createHousehold).toHaveBeenCalledWith({ name: '新家' });
    expect(store.activeHouseholdId).toBe(2001);
    expect(store.activeHousehold.myRole).toBe('OWNER');
    expect(store.spaceBuilderStep).toBe(1);
    // 新建屋企后重新订阅 SSE（旧流 detach + 新屋企 attach，P1-3）
    expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenLastCalledWith(
      2001,
      expect.any(Function)
    );
  });

  it('示例家：仅空白屋企可用、幂等、在线写请求 ≤6、角色受限', async () => {
    mockApiClient.getSnapshot.mockResolvedValue(emptySnapshot());
    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });

    // mock 一次在线快照：带 1 房间 2 家具 + 默认收纳格
    const demoSnap = emptySnapshot();
    demoSnap.rooms = [
      {
        id: '900',
        name: '示例客厅',
        areaSqm: 22.5,
        sortOrder: 0,
        size: { w: 5, d: 4.5 },
        furnitures: [
          {
            id: '901',
            roomId: '900',
            name: '多层抽屉柜',
            shortName: '多层抽屉柜',
            subtitle: '',
            templateType: 'drawer_unit',
            pos: [0, 0.65, -1.89],
            size: [1.45, 1.3, 0.72],
            rotationY: 0,
            compartments: [
              {
                id: '910',
                furnitureId: '901',
                parentId: null,
                name: '默认储物格',
                kind: 'drawer',
                localOffset: [0, 0, 0],
                size: [1.2, 0.4, 0.6],
                slideDir: [0, 0, 0.45]
              }
            ],
            sharedMemberIds: [1]
          },
          {
            id: '902',
            roomId: '900',
            name: '高身立柜',
            shortName: '高身立柜',
            subtitle: '',
            templateType: 'wardrobe_tall',
            pos: [1.4, 1.1, -1.89],
            size: [1.4, 2.2, 0.7],
            rotationY: 0,
            compartments: [
              {
                id: '911',
                furnitureId: '902',
                parentId: null,
                name: '默认储物格',
                kind: 'drawer',
                localOffset: [0, 0, 0],
                size: [1.1, 0.5, 0.6],
                slideDir: [0, 0, 0.45]
              }
            ],
            sharedMemberIds: [1]
          }
        ]
      }
    ];
    mockApiClient.getSnapshot.mockImplementation(async () => demoSnap);
    mockApiClient.createItem.mockResolvedValue({
      item: {
        id: 'item_demo',
        householdId: 1001,
        compartmentId: '910',
        name: '常备药盒',
        category: '药品',
        icon: 'pill',
        quantity: 1,
        expireAt: null,
        seasonal: false,
        takenByName: null,
        updatedByName: '我',
        version: 1
      },
      snapshotVersion: 3,
      actorName: '我',
      summary: 'ok'
    });

    const ok = await store.loadDemoHousehold();
    expect(ok).toBe(true);
    const writes =
      mockApiClient.createRoom.mock.calls.length +
      mockApiClient.createFurniture.mock.calls.length +
      mockApiClient.createItem.mock.calls.length +
      mockApiClient.updateRoom.mock.calls.length +
      mockApiClient.updateFurniture.mock.calls.length;
    expect(writes).toBeLessThanOrEqual(6);
    expect(mockApiClient.createRoom).toHaveBeenCalledTimes(1);
    expect(mockApiClient.createFurniture).toHaveBeenCalledTimes(2);
    expect(mockApiClient.createItem).toHaveBeenCalledTimes(2);
    expect(store.activeRoom.furnitures).toHaveLength(2);
    expect(store.activeHousehold.items.length).toBeGreaterThanOrEqual(2);

    // 幂等：已有房间（rooms>0）时拒绝再次加载
    mockApiClient.createRoom.mockClear();
    const again = await store.loadDemoHousehold();
    expect(again).toBe(false);
    expect(mockApiClient.createRoom).not.toHaveBeenCalled();
  });

  it('缺陷 3 / PRD §4.1：SSE 先占住 refresh gate 时，createFurniture 等待补跑完成并自动选中新家具', async () => {
    const base = emptySnapshot('OWNER');
    base.snapshotVersion = 12;
    base.rooms = [
      {
        id: '101',
        name: '主卧',
        areaSqm: 22.5,
        sortOrder: 0,
        size: { w: 5.0, d: 4.5 },
        furnitures: []
      }
    ];
    mockApiClient.getSnapshot.mockResolvedValueOnce(base);
    mockApiClient.login.mockResolvedValue(auth());
    mockApiClient.createFurniture.mockResolvedValue({ id: '901', name: '多层抽屉柜' });

    const store = useSpaceStore();
    await store.login({ account: 'demo', password: 'pwd' });
    expect(store.activeRoom.id).toBe('101');

    // 第一次快照（SSE 先触发，返回创建前的旧版本）挂在 deferred 上
    let resolveStale: (value: HouseholdSnapshot) => void = () => undefined;
    const stalePromise = new Promise<HouseholdSnapshot>((resolve) => {
      resolveStale = resolve;
    });
    const fresh = structuredClone(base);
    fresh.snapshotVersion = 13;
    fresh.rooms[0].furnitures = [
      {
        id: '901',
        roomId: '101',
        name: '多层抽屉柜',
        shortName: '多层抽屉柜',
        subtitle: '自定义储物柜体',
        templateType: 'drawer_unit',
        pos: [0, 0.65, -1.5],
        size: [1.45, 1.3, 0.72],
        rotationY: 0,
        compartments: [],
        sharedMemberIds: [1]
      }
    ];
    mockApiClient.getSnapshot
      .mockImplementationOnce(() => stalePromise)
      .mockResolvedValueOnce(fresh);

    // SSE 路径先进入 gate（在途，尚未返回）
    const sseRefresh = store.refreshActiveSnapshot();
    await Promise.resolve();
    await Promise.resolve();

    // 写路径：POST 返回后调用 refreshActiveSnapshot 命中 gate busy → 必须等补跑完成
    const createdPromise = store.createFurniture('101', 'drawer_unit');
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // 旧快照返回：若 gate 只立即 return，选择时找不到 901；修复后继续补跑新快照再选中
    resolveStale(base);
    const [createdId] = await Promise.all([createdPromise, sseRefresh]);
    expect(createdId).toBe('901');
    expect(store.activeRoom.furnitures.some((f) => f.id === '901')).toBe(true);
    expect(store.selectedFurnitureId).toBe('901');
    expect(store.selectedFurniture?.id).toBe('901');
    expect(store.activeHousehold.snapshotVersion).toBe(13);
  });

  describe('E0-A 无屋企态 SSE 断路防重连 (B4)', () => {
    const activeStores: Array<ReturnType<typeof useSpaceStore>> = [];

    function createTrackedStore() {
      const store = useSpaceStore();
      activeStores.push(store);
      return store;
    }

    afterEach(() => {
      while (activeStores.length > 0) {
        activeStores.pop()?.$dispose();
      }
    });

    it('无屋企登录不触发 attachSse(0)、不进入 reconnecting/只读，并清理旧会话 SSE', async () => {
      const unsub1001 = vi.fn();
      mockApiClient.subscribeHouseholdEvents.mockReturnValueOnce(unsub1001);
      mockApiClient.login.mockResolvedValueOnce(auth());
      mockApiClient.getSnapshot.mockResolvedValueOnce(snapshot());

      const store = createTrackedStore();
      await store.login({ account: 'demo', password: 'pwd' });
      expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenCalledWith(1001, expect.any(Function));

      mockApiClient.subscribeHouseholdEvents.mockClear();
      mockApiClient.login.mockResolvedValueOnce(auth({ defaultHouseholdId: null, households: [] }));

      await store.login({ account: 'qa4e0a01588', password: 'pwd' });

      expect(unsub1001).toHaveBeenCalledTimes(1);
      expect(mockApiClient.subscribeHouseholdEvents).not.toHaveBeenCalled();
      expect(store.households).toHaveLength(0);
      expect(store.activeHouseholdId).toBe(0);
      expect(store.hasActiveHousehold).toBe(false);
      expect(store.backendMode).toBe('online');
      expect(store.connectionBanner).toBeNull();
      expect(store.isNetworkReadOnly).toBe(false);

      store.openSpaceEditor(0);
      expect(store.overlayTask).toBe('spaceEdit');
      expect(store.spaceBuilderStep).toBe(0);
    });

    it('无屋企态下前后台切换与 online/offline 恢复不触发 attachSse(0) 或重连锁死', async () => {
      mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
      mockApiClient.login.mockResolvedValueOnce(auth({ defaultHouseholdId: null, households: [] }));

      const store = createTrackedStore();
      await store.login({ account: 'qa4e0a01588', password: 'pwd' });
      expect(mockApiClient.subscribeHouseholdEvents).not.toHaveBeenCalled();

      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
      publishSseLinkEvent({ type: 'visibility-resume', householdId: 0 });
      publishSseLinkEvent({ type: 'disconnected', householdId: 0, reason: 'error' });

      expect(store.backendMode).toBe('online');
      expect(store.isNetworkReadOnly).toBe(false);
      expect(store.connectionBanner).toBeNull();
      expect(mockApiClient.subscribeHouseholdEvents).not.toHaveBeenCalled();
      expect(mockApiClient.retryHouseholdEventsNow).not.toHaveBeenCalled();

      window.dispatchEvent(new Event('online'));
      await vi.waitFor(() => {
        expect(mockApiClient.health).toHaveBeenCalledTimes(1);
      });
      expect(store.backendMode).toBe('online');
      expect(store.isNetworkReadOnly).toBe(false);
      expect(mockApiClient.subscribeHouseholdEvents).not.toHaveBeenCalled();
      expect(mockApiClient.retryHouseholdEventsNow).not.toHaveBeenCalled();

      // 真实浏览器离线语义不受影响
      window.dispatchEvent(new Event('offline'));
      expect(store.backendMode).toBe('offline');
      expect(store.isNetworkReadOnly).toBe(true);
      expect(store.connectionBanner?.state).toBe('offline');

      // 恢复在线后直接回到 online（不卡死在 reconnecting），且仍不调用 attachSse(0)
      window.dispatchEvent(new Event('online'));
      await vi.waitFor(() => {
        expect(mockApiClient.health).toHaveBeenCalledTimes(2);
        expect(store.backendMode).toBe('online');
      });
      expect(store.isNetworkReadOnly).toBe(false);
      expect(store.connectionBanner).toBeNull();
      expect(mockApiClient.subscribeHouseholdEvents).not.toHaveBeenCalled();
      expect(mockApiClient.retryHouseholdEventsNow).not.toHaveBeenCalled();
    });

    it('E0-A 创建首个屋企后正常调用 attachSse(newId) 并恢复实时同步', async () => {
      mockApiClient.login.mockResolvedValueOnce(auth({ defaultHouseholdId: null, households: [] }));
      const store = createTrackedStore();
      await store.login({ account: 'qa4e0a01588', password: 'pwd' });
      expect(mockApiClient.subscribeHouseholdEvents).not.toHaveBeenCalled();

      store.openSpaceEditor(0);
      expect(store.spaceBuilderStep).toBe(0);

      mockApiClient.createHousehold.mockResolvedValueOnce({ householdId: 2001, name: '新家', role: 'OWNER' });
      mockApiClient.getSnapshot.mockResolvedValueOnce({
        ...emptySnapshot('OWNER'),
        householdId: 2001,
        name: '新家'
      });

      expect(await store.createHousehold('新家')).toBe(true);
      expect(store.activeHouseholdId).toBe(2001);
      expect(store.hasActiveHousehold).toBe(true);
      expect(store.backendMode).toBe('online');
      expect(store.isNetworkReadOnly).toBe(false);
      expect(store.connectionBanner).toBeNull();
      expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenCalledTimes(1);
      expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenCalledWith(2001, expect.any(Function));

      publishSseLinkEvent({ type: 'disconnected', householdId: 2001, reason: 'error' });
      expect(store.backendMode).toBe('reconnecting');
      expect(store.isNetworkReadOnly).toBe(true);

      mockApiClient.getSnapshot.mockResolvedValueOnce({
        ...emptySnapshot('OWNER'),
        householdId: 2001,
        name: '新家',
        snapshotVersion: 2
      });
      publishSseLinkEvent({ type: 'reconnected', householdId: 2001 });
      expect(store.backendMode).toBe('online');
      expect(store.isNetworkReadOnly).toBe(false);
      await vi.waitFor(() => {
        expect(store.activeHousehold.snapshotVersion).toBe(2);
      });
    });

    it('解散或退出最后一个屋企（403/404）清旧 SSE 并安全落入 E0-A；多屋企时切至剩余屋企', async () => {
      const unsub1001 = vi.fn();
      mockApiClient.subscribeHouseholdEvents.mockReturnValueOnce(unsub1001);
      mockApiClient.login.mockResolvedValueOnce(auth());
      mockApiClient.getSnapshot.mockResolvedValueOnce(snapshot());

      const storeA = createTrackedStore();
      await storeA.login({ account: 'demo', password: 'pwd' });
      mockApiClient.subscribeHouseholdEvents.mockClear();

      mockApiClient.getSnapshot.mockRejectedValueOnce(
        new mockApiError.ApiError('无权访问', 403, 'FORBIDDEN')
      );
      await storeA.refreshActiveSnapshot();

      expect(unsub1001).toHaveBeenCalledTimes(1);
      expect(storeA.households).toHaveLength(0);
      expect(storeA.activeHouseholdId).toBe(0);
      expect(storeA.hasActiveHousehold).toBe(false);
      expect(storeA.backendMode).toBe('online');
      expect(storeA.isNetworkReadOnly).toBe(false);
      expect(mockApiClient.subscribeHouseholdEvents).not.toHaveBeenCalled();

      storeA.$dispose();

      resetPinia();
      vi.clearAllMocks();
      const snap1001 = snapshot();
      const snap1002 = { ...emptySnapshot('MEMBER'), householdId: 1002, name: '父母家' };
      mockApiClient.login.mockResolvedValueOnce(
        auth({
          defaultHouseholdId: 1001,
          households: [
            { householdId: 1001, name: '我的屋企', role: 'OWNER', snapshotVersion: 12 },
            { householdId: 1002, name: '父母家', role: 'MEMBER', snapshotVersion: 1 }
          ]
        })
      );
      mockApiClient.getSnapshot
        .mockResolvedValueOnce(snap1001)
        .mockResolvedValueOnce(snap1002);

      const storeB = createTrackedStore();
      await storeB.login({ account: 'demo', password: 'pwd' });
      mockApiClient.subscribeHouseholdEvents.mockClear();

      mockApiClient.getSnapshot.mockRejectedValueOnce(
        new mockApiError.ApiError('屋企已解散', 404, 'NOT_FOUND')
      );
      await storeB.refreshActiveSnapshot();

      expect(storeB.households.map((h) => h.householdId)).toEqual([1002]);
      expect(storeB.activeHouseholdId).toBe(1002);
      expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenCalledTimes(1);
      expect(mockApiClient.subscribeHouseholdEvents).toHaveBeenLastCalledWith(
        1002,
        expect.any(Function)
      );
    });

    it('回归守卫：已有屋企时 offline → online → reconnected 保持既有重连与只读语义', async () => {
      mockApiClient.health.mockResolvedValue({ service: 'stownest-api', status: 'UP' });
      mockApiClient.login.mockResolvedValueOnce(auth());
      mockApiClient.getSnapshot.mockResolvedValue(snapshot());

      const store = createTrackedStore();
      await store.login({ account: 'demo', password: 'pwd' });
      expect(store.backendMode).toBe('online');

      window.dispatchEvent(new Event('offline'));
      expect(store.backendMode).toBe('offline');
      expect(store.isNetworkReadOnly).toBe(true);

      window.dispatchEvent(new Event('online'));
      await vi.waitFor(() => {
        expect(mockApiClient.retryHouseholdEventsNow).toHaveBeenCalledWith(1001);
      });
      expect(store.backendMode).toBe('reconnecting');
      expect(store.isNetworkReadOnly).toBe(true);

      publishSseLinkEvent({ type: 'reconnected', householdId: 1001 });
      expect(store.backendMode).toBe('online');
      expect(store.isNetworkReadOnly).toBe(false);
    });
  });
});
