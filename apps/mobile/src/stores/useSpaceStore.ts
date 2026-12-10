import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';
import { ApiError, apiClient, type PhotoScanResultDto } from '@/services/apiClient';
import { nativeBridge } from '@/services/nativeBridge';
import {
  formatRoleLabel,
  futureIsoDate,
  isExpiringSoon,
  type BottomSheetSnap,
  type Compartment,
  type Furniture,
  type HouseholdSnapshot,
  type NavTab,
  type Room,
  type SpaceLens,
  type StorageItem
} from '@/types/spatial';

export interface AiScanErrorState {
  kind: 'rate_limit_minute' | 'quota_daily' | 'service_unavailable' | 'unknown';
  message: string;
  retryAfterSec?: number;
}

export const useSpaceStore = defineStore('space', () => {
  const households = ref<HouseholdSnapshot[]>(structuredClone(MOCK_HOUSEHOLDS));
  const activeHouseholdId = ref<number>(1001);
  const activeRoomId = ref<string>('bedroom');
  const selectedFurnitureId = ref<string | null>(null);
  const selectedCompartmentId = ref<string | null>(null);
  const focusedMode = ref<boolean>(false);

  const backendMode = ref<'online' | 'mock'>('mock');
  const currentUser = ref<{ userId: number; username: string; nickname: string }>({
    userId: 1,
    username: 'demo',
    nickname: '我'
  });

  const lens = ref<SpaceLens>('normal');
  const xray = ref<boolean>(false);
  const activeTab = ref<NavTab>('space');
  const inventoryFilter = ref<'all' | 'expiry' | 'seasonal' | 'taken'>('all');
  const sheetSnap = ref<BottomSheetSnap>('half');

  const searchOpen = ref<boolean>(false);
  const alertPopoverOpen = ref<boolean>(false);
  const addModalOpen = ref<boolean>(false);
  const splashVisible = ref<boolean>(true);
  const toastMessage = ref<string>('');
  const lastAiScanError = ref<AiScanErrorState | null>(null);
  let toastTimer: number | null = null;
  let unsubscribeSse: (() => void) | null = null;

  function clearAiScanError(): void {
    lastAiScanError.value = null;
  }

  const activeHousehold = computed<HouseholdSnapshot>(() => {
    return (
      households.value.find((h) => h.householdId === activeHouseholdId.value) ??
      households.value[0]
    );
  });

  const sortedRooms = computed<Room[]>(() =>
    [...activeHousehold.value.rooms].sort((a, b) => a.sortOrder - b.sortOrder)
  );

  const activeRoom = computed<Room>(() => {
    return (
      sortedRooms.value.find((r) => r.id === activeRoomId.value) ?? sortedRooms.value[0]
    );
  });

  const allFurnitures = computed<Furniture[]>(() =>
    activeHousehold.value.rooms.flatMap((r) => r.furnitures)
  );

  const allCompartments = computed<Compartment[]>(() =>
    allFurnitures.value.flatMap((f) => f.compartments)
  );

  const selectedFurniture = computed<Furniture | null>(() => {
    if (!selectedFurnitureId.value) return null;
    return allFurnitures.value.find((f) => f.id === selectedFurnitureId.value) ?? null;
  });

  const activeItems = computed<StorageItem[]>(() => activeHousehold.value.items);

  const expiringCount = computed<number>(
    () => activeItems.value.filter((it) => isExpiringSoon(it)).length
  );

  const seasonalCount = computed<number>(
    () => activeItems.value.filter((it) => it.seasonal).length
  );

  function showToast(msg: string): void {
    toastMessage.value = msg;
    if (toastTimer) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(() => {
      toastMessage.value = '';
    }, 2600);
  }

  function replaceHouseholdSnapshot(snapshot: HouseholdSnapshot): void {
    const idx = households.value.findIndex((h) => h.householdId === snapshot.householdId);
    if (idx >= 0) {
      households.value[idx] = snapshot;
    } else {
      households.value.push(snapshot);
    }
  }

  function attachSse(householdId: number): void {
    unsubscribeSse?.();
    unsubscribeSse = null;
    if (backendMode.value !== 'online') return;
    unsubscribeSse = apiClient.subscribeHouseholdEvents(householdId, (eventName, payload) => {
      if (eventName === 'item-changed' || eventName === 'space-changed') {
        void refreshActiveSnapshot();
        const summary = typeof payload.summary === 'string' ? payload.summary : '屋企数据已更新';
        showToast(`实时同步：${summary}`);
      }
    });
  }

  async function refreshActiveSnapshot(): Promise<void> {
    if (backendMode.value !== 'online') return;
    try {
      const snap = await apiClient.getSnapshot(activeHouseholdId.value);
      replaceHouseholdSnapshot(snap);
    } catch {
      // ignore transient error
    }
  }

  async function bootstrap(): Promise<void> {
    const useMockOnly = import.meta.env.VITE_USE_MOCK === 'true';
    if (useMockOnly) {
      backendMode.value = 'mock';
      return;
    }
    try {
      await apiClient.health();
      let authData;
      if (apiClient.getToken()) {
        try {
          authData = await apiClient.me();
        } catch {
          apiClient.setToken(null);
          authData = await apiClient.login('demo', 'stownest123', 'WEB');
        }
      } else {
        authData = await apiClient.login('demo', 'stownest123', 'WEB');
      }

      currentUser.value = {
        userId: authData.userId,
        username: authData.username,
        nickname: authData.nickname
      };

      const loaded: HouseholdSnapshot[] = [];
      for (const hh of authData.households) {
        const snap = await apiClient.getSnapshot(hh.householdId);
        loaded.push(snap);
      }
      if (loaded.length > 0) {
        households.value = loaded;
        activeHouseholdId.value = authData.defaultHouseholdId ?? loaded[0].householdId;
        const firstRoom = loaded.find((h) => h.householdId === activeHouseholdId.value)?.rooms[0];
        if (firstRoom) activeRoomId.value = firstRoom.id;
      }

      backendMode.value = 'online';
      attachSse(activeHouseholdId.value);
    } catch {
      backendMode.value = 'mock';
    }
  }

  async function switchDemoAccount(username: 'demo' | 'mom' | 'dad'): Promise<void> {
    if (backendMode.value !== 'online') {
      showToast('当前处于离线预览模式，连接服务后可切换真实账号');
      return;
    }
    try {
      const authData = await apiClient.login(username, 'stownest123', 'WEB');
      currentUser.value = {
        userId: authData.userId,
        username: authData.username,
        nickname: authData.nickname
      };
      const loaded: HouseholdSnapshot[] = [];
      for (const hh of authData.households) {
        loaded.push(await apiClient.getSnapshot(hh.householdId));
      }
      if (loaded.length > 0) {
        households.value = loaded;
        if (!loaded.some((h) => h.householdId === activeHouseholdId.value)) {
          activeHouseholdId.value = loaded[0].householdId;
        }
      }
      focusedMode.value = false;
      selectedFurnitureId.value = null;
      selectedCompartmentId.value = null;
      const room = activeHousehold.value.rooms[0];
      if (room) activeRoomId.value = room.id;
      attachSse(activeHouseholdId.value);
      showToast(
        `已切换账号：${authData.nickname}（${activeHousehold.value.name}: ${formatRoleLabel(activeHousehold.value.myRole)}）`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '账号切换失败');
    }
  }

  function getItemsInCompartment(compartmentId: string): StorageItem[] {
    return activeItems.value.filter((it) => it.compartmentId === compartmentId);
  }

  function getItemsInFurniture(furnitureId: string): StorageItem[] {
    const fur = allFurnitures.value.find((f) => f.id === furnitureId);
    if (!fur) return [];
    const compIds = new Set(fur.compartments.map((c) => c.id));
    return activeItems.value.filter((it) => compIds.has(it.compartmentId));
  }

  function getItemsInRoom(roomId: string): StorageItem[] {
    const room = activeHousehold.value.rooms.find((r) => r.id === roomId);
    if (!room) return [];
    const compIds = new Set(
      room.furnitures.flatMap((f) => f.compartments.map((c) => c.id))
    );
    return activeItems.value.filter((it) => compIds.has(it.compartmentId));
  }

  function locatePathForCompartment(compartmentId: string): {
    room: Room;
    furniture: Furniture;
    compartment: Compartment;
  } | null {
    for (const room of activeHousehold.value.rooms) {
      for (const fur of room.furnitures) {
        const comp = fur.compartments.find((c) => c.id === compartmentId);
        if (comp) {
          return { room, furniture: fur, compartment: comp };
        }
      }
    }
    return null;
  }

  async function switchHousehold(householdId: number): Promise<void> {
    const target = households.value.find((h) => h.householdId === householdId);
    if (!target || target.householdId === activeHouseholdId.value) return;
    activeHouseholdId.value = householdId;
    focusedMode.value = false;
    selectedFurnitureId.value = null;
    selectedCompartmentId.value = null;
    activeRoomId.value = target.rooms[0]?.id ?? '';

    if (backendMode.value === 'online') {
      try {
        const snap = await apiClient.getSnapshot(householdId);
        replaceHouseholdSnapshot(snap);
        if (snap.rooms[0]) activeRoomId.value = snap.rooms[0].id;
        attachSse(householdId);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '切换屋企失败');
      }
    }
    showToast(`已切换至「${activeHousehold.value.name}」（${formatRoleLabel(activeHousehold.value.myRole)}）`);
  }

  function switchRoom(roomId: string, fromScrubber = false): void {
    if (activeRoomId.value === roomId) return;
    activeRoomId.value = roomId;
    focusedMode.value = false;
    selectedFurnitureId.value = null;
    selectedCompartmentId.value = null;
    if (fromScrubber) {
      void nativeBridge.triggerDetentHaptic();
    } else {
      const room = activeHousehold.value.rooms.find((r) => r.id === roomId);
      if (room) showToast(`已切换至「${room.name}」大视野`);
    }
  }

  function focusFurniture(furnitureId: string, compartmentId?: string): void {
    const fur = allFurnitures.value.find((f) => f.id === furnitureId);
    if (!fur) return;
    if (activeRoomId.value !== fur.roomId) {
      activeRoomId.value = fur.roomId;
    }
    selectedFurnitureId.value = fur.id;
    selectedCompartmentId.value =
      compartmentId && fur.compartments.some((c) => c.id === compartmentId)
        ? compartmentId
        : fur.compartments[0]?.id ?? null;
    focusedMode.value = true;
    activeTab.value = 'space';
    if (sheetSnap.value === 'collapsed') {
      sheetSnap.value = 'half';
    }
  }

  function selectCompartment(compartmentId: string): void {
    selectedCompartmentId.value = compartmentId;
  }

  function returnToRoomOverview(): void {
    focusedMode.value = false;
    selectedFurnitureId.value = null;
    selectedCompartmentId.value = null;
  }

  function setLens(nextLens: SpaceLens): void {
    lens.value = nextLens;
    if (nextLens === 'expiry') {
      showToast('过期预警模式：仅亮起 30 天内临期物品所在柜格');
    } else if (nextLens === 'seasonal') {
      const hasSeasonalInRoom = activeRoom.value.furnitures.some((fur) =>
        getItemsInFurniture(fur.id).some((it) => it.seasonal)
      );
      if (!hasSeasonalInRoom) {
        showToast('当前区间暂无换季物品，可滑动左侧竖条切换房间');
      }
    }
  }

  function locateItemIn3D(itemId: string): void {
    const it = activeItems.value.find((x) => x.id === itemId);
    if (!it) return;
    const path = locatePathForCompartment(it.compartmentId);
    if (!path) return;
    focusFurniture(path.furniture.id, path.compartment.id);
    showToast(`已定位：${path.room.name} · ${path.furniture.shortName}「${it.name}」`);
  }

  async function toggleTakeItem(itemId: string): Promise<void> {
    if (activeHousehold.value.myRole === 'VIEWER') {
      showToast('当前为访客只读身份，仅可查看与找物');
      return;
    }
    const it = activeItems.value.find((x) => x.id === itemId);
    if (!it) return;

    if (backendMode.value === 'online') {
      try {
        if (it.takenByName) {
          await apiClient.returnItem(activeHouseholdId.value, itemId, it.version);
          showToast(`已将「${it.name}」放回原位并同步家庭成员`);
        } else {
          await apiClient.takeItem(activeHouseholdId.value, itemId, it.version);
          showToast(`已标记「${it.name}」为使用中，家人实时可见`);
        }
        await refreshActiveSnapshot();
      } catch (err) {
        if (err instanceof ApiError && (err.status === 409 || err.code === 'CONFLICT')) {
          await refreshActiveSnapshot();
          showToast('刚被家人更新了状态，已为你刷新最新记录');
        } else {
          showToast(err instanceof Error ? err.message : '状态同步失败');
        }
      }
      return;
    }

    const path = locatePathForCompartment(it.compartmentId);
    const roomLabel = path ? `${path.room.name} · ${path.furniture.shortName}` : '';
    if (it.takenByName) {
      it.takenByName = null;
      it.version += 1;
      activeHousehold.value.logs.unshift({
        id: `log_${Date.now()}`,
        time: '刚刚',
        member: currentUser.value.nickname,
        action: `放回了「${it.name}」`,
        roomLabel
      });
      showToast(`已将「${it.name}」标记为放回原位`);
    } else {
      it.takenByName = currentUser.value.nickname;
      it.version += 1;
      activeHousehold.value.logs.unshift({
        id: `log_${Date.now()}`,
        time: '刚刚',
        member: currentUser.value.nickname,
        action: `拿走了「${it.name}」`,
        roomLabel
      });
      showToast(`已标记「${it.name}」为使用中，家人同步可见`);
    }
  }

  async function addItem(payload: {
    compartmentId: string;
    name: string;
    category: string;
    expireDays: number | null;
    seasonal: boolean;
  }): Promise<void> {
    if (activeHousehold.value.myRole === 'VIEWER') {
      showToast('当前为访客只读身份，无法新增物品');
      return;
    }

    if (backendMode.value === 'online') {
      try {
        const compNum = Number.parseInt(payload.compartmentId, 10);
        const res = await apiClient.createItem(activeHouseholdId.value, {
          compartmentId: compNum,
          name: payload.name,
          category: payload.category,
          expireDays: payload.expireDays,
          seasonal: payload.seasonal
        });
        if (payload.expireDays && payload.expireDays <= 30) {
          void nativeBridge.scheduleExpiryReminder(
            String(res.item?.id ?? `item_${Date.now()}`),
            payload.name,
            payload.expireDays
          );
        }
        await refreshActiveSnapshot();
        const path = locatePathForCompartment(payload.compartmentId);
        if (path) {
          focusFurniture(path.furniture.id, path.compartment.id);
          showToast(`已入库「${payload.name}」并同步给家庭成员`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '入库失败');
      }
      return;
    }

    const expireAt =
      payload.expireDays && payload.expireDays > 0
        ? futureIsoDate(payload.expireDays)
        : null;
    const newItemId = `item_${Date.now()}`;
    activeHousehold.value.items.unshift({
      id: newItemId,
      householdId: activeHousehold.value.householdId,
      compartmentId: payload.compartmentId,
      name: payload.name,
      category: payload.category || (payload.seasonal ? '换季' : '日用'),
      icon: expireAt ? 'sparkles' : 'package',
      quantity: 1,
      expireAt,
      seasonal: payload.seasonal,
      takenByName: null,
      updatedByName: currentUser.value.nickname,
      version: 1
    });

    if (payload.expireDays && payload.expireDays <= 30) {
      void nativeBridge.scheduleExpiryReminder(newItemId, payload.name, payload.expireDays);
    }

    const path = locatePathForCompartment(payload.compartmentId);
    if (path) {
      activeHousehold.value.logs.unshift({
        id: `log_${Date.now()}`,
        time: '刚刚',
        member: currentUser.value.nickname,
        action: `AI 拍照入库了「${payload.name}」`,
        roomLabel: `${path.room.name} · ${path.furniture.shortName}`
      });
      focusFurniture(path.furniture.id, path.compartment.id);
      showToast(`已入库「${payload.name}」并聚焦至 ${path.room.name} · ${path.furniture.shortName}`);
    }
  }

  async function scanPhotoWithAi(
    compartmentId: string,
    hintText?: string
  ): Promise<PhotoScanResultDto | null> {
    lastAiScanError.value = null;
    if (backendMode.value !== 'online') return null;
    try {
      const compNum = Number.parseInt(compartmentId, 10);
      return await apiClient.photoScan(activeHouseholdId.value, {
        compartmentId: Number.isFinite(compNum) ? compNum : 10003,
        hintText
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        const isDailyQuota =
          err.code === 'AI_QUOTA_DAILY_EXHAUSTED' ||
          /日|今日|每日|daily|100/i.test(err.message);
        if (isDailyQuota) {
          lastAiScanError.value = {
            kind: 'quota_daily',
            message:
              '今日智能识物次数已达上限（100/100），明日 00:00 重置；已为你保留照片，可直接手动填写入库'
          };
        } else {
          const sec = err.retryAfterSec ?? 15;
          lastAiScanError.value = {
            kind: 'rate_limit_minute',
            retryAfterSec: sec,
            message: `拍得太快啦，AI 正在稍作休息（每分钟限 10 次），约 ${sec} 秒后再试或直接手动录入`
          };
        }
      } else if (
        err instanceof ApiError &&
        (err.status === 503 || err.code === 'AI_SERVICE_UNAVAILABLE')
      ) {
        lastAiScanError.value = {
          kind: 'service_unavailable',
          message: '智能识别暂时繁忙，已为你保留照片，可直接手动填写清单入库'
        };
      } else {
        lastAiScanError.value = {
          kind: 'unknown',
          message: '智能识物暂未成功，已为你保留照片，可直接手动录入'
        };
      }
      showToast(lastAiScanError.value.message);
      return null;
    }
  }

  async function createInviteCode(): Promise<void> {
    if (backendMode.value !== 'online') {
      showToast('已生成演示邀请码「STW829」（离线预览）');
      return;
    }
    try {
      const res = await apiClient.createInvite(activeHouseholdId.value, 'MEMBER');
      showToast(`已生成邀请码「${res.inviteCode}」，默认身份：${formatRoleLabel(res.defaultRole)}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '无权限生成邀请码');
    }
  }

  return {
    households,
    activeHouseholdId,
    activeHousehold,
    sortedRooms,
    activeRoom,
    activeRoomId,
    allFurnitures,
    allCompartments,
    selectedFurnitureId,
    selectedFurniture,
    selectedCompartmentId,
    focusedMode,
    backendMode,
    currentUser,
    lens,
    xray,
    activeTab,
    inventoryFilter,
    sheetSnap,
    searchOpen,
    alertPopoverOpen,
    addModalOpen,
    splashVisible,
    toastMessage,
    lastAiScanError,
    clearAiScanError,
    activeItems,
    expiringCount,
    seasonalCount,
    showToast,
    bootstrap,
    switchDemoAccount,
    getItemsInCompartment,
    getItemsInFurniture,
    getItemsInRoom,
    locatePathForCompartment,
    switchHousehold,
    switchRoom,
    focusFurniture,
    selectCompartment,
    returnToRoomOverview,
    setLens,
    locateItemIn3D,
    toggleTakeItem,
    addItem,
    scanPhotoWithAi,
    createInviteCode
  };
});
