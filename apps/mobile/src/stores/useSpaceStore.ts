import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';
import {
  ApiError,
  apiClient,
  type AuthResponseDto,
  type PhotoScanResultDto
} from '@/services/apiClient';
import { nativeBridge } from '@/services/nativeBridge';
import { subscribeSseLinkEvents, type SseLinkEvent } from '@/services/sseWatchdog';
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

/**
 * 认证/引导态（决定 App.vue 渲染 AuthPanel 还是主界面）：
 * - `loading`：启动中（SplashScreen 期间、bootstrap 未完成）；
 * - `unauthenticated`：无 token 或 token 已失效 → 渲染 AuthPanel；
 * - `authenticated`：token 有效且 house hold 快照已加载；
 * - `mock`：**仅** `VITE_USE_MOCK=true` 或用户显式点击“进入演示模式”时才会进入；
 * - `error`：/health 或 /me 出现 500/网络错误，显式报错并允许重试（绝不静默回落 mock）。
 */
export type AuthState = 'loading' | 'unauthenticated' | 'authenticated' | 'mock' | 'error';

/**
 * 后端连接态（#21）：由 SSE 真实链路 + /health 巡检驱动，不再只在启动/登录时置位。
 * - `online`：SSE 活着且持续在收心跳/业务事件；
 * - `reconnecting`：链路断了，正在退避重连（横幅「重连中」，写操作按只读降级）；
 * - `offline`：浏览器 offline 或连续 2 次 /health 失败（横幅「当前离线」，写操作拒绝）；
 * - `mock`：用户显式进入的本地演示模式，不是网络态，不受断网影响。
 */
export type BackendMode = 'online' | 'reconnecting' | 'offline' | 'mock';

export interface LoginPayload {
  account: string;
  password: string;
}

export interface RegisterPayload {
  username: string;
  password: string;
  nickname?: string;
  phone?: string;
}

export const useSpaceStore = defineStore('space', () => {
  const households = ref<HouseholdSnapshot[]>(structuredClone(MOCK_HOUSEHOLDS));
  const activeHouseholdId = ref<number>(1001);
  const activeRoomId = ref<string>('bedroom');
  const selectedFurnitureId = ref<string | null>(null);
  const selectedCompartmentId = ref<string | null>(null);
  const focusedMode = ref<boolean>(false);

  const backendMode = ref<BackendMode>('mock');
  const authState = ref<AuthState>('loading');
  const bootstrapError = ref<string>('');
  const currentUser = ref<{ userId: number; username: string; nickname: string }>({
    userId: 0,
    username: '',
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
  /** 会话/屋企选择版本号：登录收尾与显式切换之间的竞态裁决（见 applyAuthSession 注释） */
  let householdEpoch = 0;
  /** 家庭管理 BottomSheet 开关（成员/邀请码/退出/转让/解散） */
  const householdManageOpen = ref<boolean>(false);
  const lastAiScanError = ref<AiScanErrorState | null>(null);
  let toastTimer: number | null = null;
  let unsubscribeSse: (() => void) | null = null;

  /** 在线态 /health 巡检间隔（30s）；离线态不轮询（断网时不再发请求） */
  const HEALTH_POLL_INTERVAL_MS = 30_000;
  /** 连续多少次 /health 失败才判离线（一次抖动不亮横幅，避免来回闪） */
  const HEALTH_FAILURES_BEFORE_OFFLINE = 2;

  let healthPollTimer: number | null = null;
  let consecutiveHealthFailures = 0;
  /**
   * 共享的快照刷新闸门（重连对账 / SSE 事件刷新 / 409 冲突刷新共用）：
   * 同一时刻只允许一个整快照写回，避免并发返回时新快照被旧快照覆盖（丢失更新）。
   */
  let refreshing = false;
  let refreshQueued = false;

  function clearAiScanError(): void {
    lastAiScanError.value = null;
  }

  /**
   * 未登录/登出瞬间 households 会被清空（PKG-01），此时给出一个安全的空快照，
   * 避免 SplashScreen 等始终挂载的组件在 render 阶段读到 undefined 而整页崩掉。
   */
  const EMPTY_HOUSEHOLD: HouseholdSnapshot = {
    householdId: 0,
    name: '未登录',
    myRole: 'VIEWER',
    snapshotVersion: 0,
    members: [],
    rooms: [],
    items: [],
    logs: []
  };

  const activeHousehold = computed<HouseholdSnapshot>(() => {
    return (
      households.value.find((h) => h.householdId === activeHouseholdId.value) ??
      households.value[0] ??
      EMPTY_HOUSEHOLD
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
    detachSse();
    if (backendMode.value !== 'online') return;
    unsubscribeSse = apiClient.subscribeHouseholdEvents(householdId, (eventName, payload) => {
      if (eventName === 'item-changed' || eventName === 'space-changed') {
        void applyRealtimeEvent(payload);
      }
    });
    startHealthMonitor();
  }

  /** 业务事件：先 toast 再整快照对齐（去重已在 apiClient 做过，重复投递不会走到这里） */
  async function applyRealtimeEvent(payload: Record<string, unknown>): Promise<void> {
    const summary = typeof payload.summary === 'string' ? payload.summary : '屋企数据已更新';
    console.info(`[store] toast 实时同步：${summary}`);
    showToast(`实时同步：${summary}`);
    await refreshActiveSnapshot();
  }

  /** 连接态三态 → 横幅文案（同时是写操作只读降级的依据） */
  const connectionBanner = computed<{ state: 'offline' | 'reconnecting'; text: string } | null>(() => {
    if (backendMode.value === 'offline') {
      return { state: 'offline', text: '当前离线 · 操作未提交，请恢复网络后重试' };
    }
    if (backendMode.value === 'reconnecting') {
      return { state: 'reconnecting', text: '重连中 · 正在恢复实时同步…' };
    }
    return null;
  });

  const isNetworkReadOnly = computed<boolean>(
    () => backendMode.value === 'offline' || backendMode.value === 'reconnecting'
  );

  /** 横幅期间写操作直接拒绝并提示（不做离线队列：PKG-10 范围） */
  function rejectWhileDisconnected(): boolean {
    if (!isNetworkReadOnly.value) return false;
    showToast('当前离线，操作未提交，请恢复网络后重试');
    return true;
  }

  function startHealthMonitor(): void {
    stopHealthMonitor();
    consecutiveHealthFailures = 0;
    healthPollTimer = window.setInterval(() => {
      void runHealthCheck();
    }, HEALTH_POLL_INTERVAL_MS);
  }

  function stopHealthMonitor(): void {
    if (healthPollTimer !== null) {
      window.clearInterval(healthPollTimer);
      healthPollTimer = null;
    }
    consecutiveHealthFailures = 0;
  }

  /**
   * 一次健康巡检：成功则清零失败计数（并拉起离线态 → 重连中）；
   * 连续 {@link HEALTH_FAILURES_BEFORE_OFFLINE} 次失败才置 offline，且置 offline 后立刻停掉巡检（离线态不轮询）。
   */
  async function runHealthCheck(): Promise<boolean> {
    if (authState.value !== 'authenticated') return false;
    try {
      await apiClient.health();
      consecutiveHealthFailures = 0;
      if (backendMode.value === 'offline') {
        backendMode.value = 'reconnecting';
        console.info('[store] backendMode=reconnecting (health recovered) → retry sse now');
        apiClient.retryHouseholdEventsNow?.(activeHouseholdId.value);
      }
      return true;
    } catch {
      consecutiveHealthFailures += 1;
      console.info(`[store] health fail consecutive=${consecutiveHealthFailures}`);
      if (consecutiveHealthFailures >= HEALTH_FAILURES_BEFORE_OFFLINE) {
        markOffline('health');
      }
      return false;
    }
  }

  /** 进入离线态（唯一入口）：置状态 + 停掉 /health 巡检（离线态不轮询，避免断网时刷请求） */
  function markOffline(source: string): void {
    if (backendMode.value === 'offline') return;
    backendMode.value = 'offline';
    console.info(`[store] backendMode=offline (${source})`);
    stopHealthMonitor();
  }

  /** 浏览器 offline：立即置离线（不等 /health 巡检），写操作随之拒绝 */
  function handleBrowserOffline(): void {
    if (backendMode.value === 'mock') return;
    console.info('[store] navigator offline');
    markOffline('navigator');
  }

  /** 浏览器 online：先 /health 再决定是否重连（避免网络回来了但后端还没回来就盲目重连） */
  async function handleBrowserOnline(): Promise<void> {
    if (backendMode.value === 'mock') return;
    console.info('[store] navigator online → health check before reconnect');
    backendMode.value = 'reconnecting';
    const ok = await runHealthCheck();
    if (!ok) return;
    if (healthPollTimer === null) startHealthMonitor();
    apiClient.retryHouseholdEventsNow?.(activeHouseholdId.value);
  }

  /** SSE 链路事件 → 三态机（apiClient 只管连接，store 只管状态与对账） */
  function handleSseLinkEvent(event: SseLinkEvent): void {
    if (event.householdId !== activeHouseholdId.value) return;
    if (backendMode.value === 'mock') return;
    switch (event.type) {
      case 'disconnected':
        if (event.reason === 'offline') {
          markOffline('sse');
        } else {
          backendMode.value = 'reconnecting';
          console.info(`[store] backendMode=reconnecting reason=${event.reason}`);
        }
        break;
      case 'reconnected':
        backendMode.value = 'online';
        consecutiveHealthFailures = 0;
        if (healthPollTimer === null) startHealthMonitor();
        console.info('[store] backendMode=online (reconnected) → reconcile snapshot');
        void reconcileAfterReconnect();
        break;
      case 'visibility-resume':
        // 回前台不按墙钟判死：先「重连中」，由 /health + 首个心跳定态
        backendMode.value = 'reconnecting';
        console.info('[store] backendMode=reconnecting (foreground resume)');
        void runHealthCheck();
        break;
      default:
        break;
    }
  }

  /**
   * 重连后的**对账单点**：读远端 snapshotVersion，只有 `remote > local` 才整快照覆盖，
   * 否则 skip（避免每次重连都无脑重刷一次，把本地正打开的详情/滚动位置打断）。
   * 与 409 冲突刷新共用同一个 {@link refreshing} 闸门。
   */
  async function reconcileAfterReconnect(): Promise<void> {
    if (authState.value !== 'authenticated' || backendMode.value !== 'online') return;
    if (!apiClient.getToken()) return;
    const householdId = activeHouseholdId.value;
    await withRefreshGate(async () => {
      const local =
        households.value.find((h) => h.householdId === householdId)?.snapshotVersion ?? 0;
      try {
        const remoteSnapshot = await apiClient.getSnapshot(householdId);
        const remote = remoteSnapshot.snapshotVersion;
        if (remote > local) {
          replaceHouseholdSnapshot(remoteSnapshot);
          console.info(`[store] snapshotVersion local=${local} remote=${remote} → refresh`);
        } else {
          console.info(`[store] snapshotVersion local=${local} remote=${remote} → skip`);
        }
      } catch (err) {
        console.info(`[store] reconnect reconcile failed: ${describeAuthError(err)}`);
      }
    }, 'reconnect-reconcile');
  }

  /** 串行化整快照写回：忙时只登记一次补跑（合并突发事件），不排队堆积 */
  async function withRefreshGate(task: () => Promise<void>, label: string): Promise<void> {
    if (refreshing) {
      refreshQueued = true;
      console.info(`[store] refresh gate busy → coalesce (${label})`);
      return;
    }
    refreshing = true;
    try {
      await task();
    } finally {
      refreshing = false;
      if (refreshQueued) {
        refreshQueued = false;
        console.info(`[store] refresh gate drained (${label})`);
        void withRefreshGate(task, label);
      }
    }
  }

  /**
   * 断开实时同步（登出/换账号/进入错误态时必须调用）。
   * 当前 SSE 基于 fetch ReadableStream + AbortController，unsubscribe 内部即 `controller.abort()`；
   * 引用清空后可安全重复调用。
   */
  function detachSse(): void {
    unsubscribeSse?.();
    unsubscribeSse = null;
    stopHealthMonitor();
  }

  function describeAuthError(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.status === 401) {
        return '登录状态已失效，请重新登录';
      }
      if (err.status === 429) {
        return `请求过于频繁，请 ${err.retryAfterSec ?? 60} 秒后再试`;
      }
      return err.message;
    }
    if (err instanceof Error && err.message) {
      return err.message;
    }
    return '网络异常，请检查连接后重试';
  }

  /**
   * 把一次成功登录/注册/me 的会话结果写入 store（包含 household 快照与默认屋企选择）。
   *
   * <p>登录期间要逐个拉取快照，属于多轮 await；若用户在此期间已经手动切换了屋企
   * （`switchHousehold` 会自增 `householdEpoch`），登录收尾不得再把 activeHouseholdId
   * 覆盖回 `defaultHouseholdId`，否则「切账号后立刻切屋企」会跳回默认屋企（PKG-02 E2E 实测）。
   */
  async function applyAuthSession(authData: AuthResponseDto): Promise<void> {
    const epoch = ++householdEpoch;
    currentUser.value = {
      userId: authData.userId,
      username: authData.username,
      nickname: authData.nickname
    };

    const loaded: HouseholdSnapshot[] = [];
    for (const hh of authData.households) {
      // 快照拉取失败不吞掉：上抛后由 login/bootstrap 显式进入错误态（禁止静默 mock）
      loaded.push(await apiClient.getSnapshot(hh.householdId));
    }
    if (loaded.length > 0) {
      const switchedDuringLogin = householdEpoch !== epoch;
      const fallbackId = authData.defaultHouseholdId ?? loaded[0].householdId;
      households.value = loaded;
      const keepCurrent =
        switchedDuringLogin && loaded.some((h) => h.householdId === activeHouseholdId.value);
      if (!keepCurrent) {
        activeHouseholdId.value = fallbackId;
      }
      const target = loaded.find((h) => h.householdId === activeHouseholdId.value) ?? loaded[0];
      activeRoomId.value = target.rooms[0]?.id ?? activeRoomId.value;
    }

    backendMode.value = 'online';
    bootstrapError.value = '';
    attachSse(activeHouseholdId.value);
  }

  /** 登录：失败时显式抛错给 AuthPanel 展示（401/429/503 原样文案） */
  async function login(payload: LoginPayload): Promise<void> {
    const authData = await apiClient.login(payload.account.trim(), payload.password, 'WEB');
    await applyAuthSession(authData);
    authState.value = 'authenticated';
  }

  async function register(payload: RegisterPayload): Promise<void> {
    const authData = await apiClient.register({
      username: payload.username.trim(),
      password: payload.password,
      nickname: payload.nickname?.trim() || undefined,
      phone: payload.phone?.trim() || undefined,
      deviceType: 'WEB'
    });
    await applyAuthSession(authData);
    authState.value = 'authenticated';
  }

  /** 清空用户/屋企/快照等会话级状态（登出与 token 失效时复用） */
  function resetSessionState(): void {
    currentUser.value = { userId: 0, username: '', nickname: '我' };
    households.value = [];
    activeHouseholdId.value = 0;
    activeRoomId.value = '';
    selectedFurnitureId.value = null;
    selectedCompartmentId.value = null;
    focusedMode.value = false;
    activeTab.value = 'space';
    searchOpen.value = false;
    alertPopoverOpen.value = false;
    householdManageOpen.value = false;
    inventoryFilter.value = 'all';
    lastAiScanError.value = null;
  }

  /**
   * 体验账号（demo/mom/dad）共用口令。
   *
   * 只存在于开发态：`import.meta.env.DEV` 在 Vite 生产构建里被替换成常量 `false`，
   * 整个三元表达式随之被常量折叠/摇树成 `''`，生产 bundle 里不留明文口令（QA-N3）。
   * 对应 UI 入口（BottomSheetPanel 的「切换体验成员」）同样由 `import.meta.env.DEV` 门控。
   */
  const DEMO_ACCOUNT_PASSWORD = import.meta.env.DEV ? 'stownest123' : '';

  /** 登出：调用后端 → 清 token → 断 SSE → 清 store → 回到 AuthPanel */
  async function logout(): Promise<void> {
    try {
      if (backendMode.value === 'online' && apiClient.getToken()) {
        await apiClient.logout();
      }
    } catch {
      // 后端不可达也必须完成本地登出，避免“假登录态”
    }
    apiClient.setToken(null);
    detachSse();
    resetSessionState();
    // 已连接但已登出：与 requireLogin() 保持一致，不能标记成 mock（QA-N2）
    backendMode.value = 'online';
    bootstrapError.value = '';
    authState.value = 'unauthenticated';
  }

  /** 未登录 → 登录态（bootstrap 中 token 失效时使用） */
  function requireLogin(): void {
    apiClient.setToken(null);
    detachSse();
    resetSessionState();
    // 服务端可达但无有效会话：属于“已连接但未登录”，不能标记成 mock
    backendMode.value = 'online';
    authState.value = 'unauthenticated';
  }

  /**
   * 显式进入演示模式（仅开发态按钮或 VITE_USE_MOCK=true 可达）。
   * 生产构建下 App.vue 不会渲染该入口。
   */
  function enterDemoMode(): void {
    detachSse();
    backendMode.value = 'mock';
    households.value = structuredClone(MOCK_HOUSEHOLDS);
    activeHouseholdId.value = MOCK_HOUSEHOLDS[0].householdId;
    activeRoomId.value = MOCK_HOUSEHOLDS[0].rooms[0]?.id ?? '';
    currentUser.value = { userId: 0, username: 'demo', nickname: '我' };
    bootstrapError.value = '';
    authState.value = 'mock';
  }

  async function refreshActiveSnapshot(): Promise<void> {
    if (backendMode.value !== 'online') return;
    await withRefreshGate(async () => {
      try {
        const snap = await apiClient.getSnapshot(activeHouseholdId.value);
        replaceHouseholdSnapshot(snap);
      } catch {
        // 瞬时失败不抛：SSE 事件与 409 路径都靠下一次事件/巡检自愈
      }
    }, 'snapshot-refresh');
  }

  async function bootstrap(): Promise<void> {
    const useMockOnly = import.meta.env.VITE_USE_MOCK === 'true';
    if (useMockOnly) {
      enterDemoMode();
      return;
    }

    authState.value = 'loading';
    bootstrapError.value = '';
    try {
      await apiClient.health();
    } catch (err) {
      // 后端不可达/5xx：显式错误态（可重试），绝不静默回落 mock 预览
      backendMode.value = 'online';
      bootstrapError.value = `无法连接服务端：${describeAuthError(err)}`;
      authState.value = 'error';
      return;
    }

    if (!apiClient.getToken()) {
      // 无 token 视为未登录：清掉本地快照，渲染 AuthPanel，不再硬编码 demo 自动登录
      requireLogin();
      return;
    }

    let authData: AuthResponseDto;
    try {
      authData = await apiClient.me();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        requireLogin();
        return;
      }
      backendMode.value = 'online';
      bootstrapError.value = `会话校验失败：${describeAuthError(err)}`;
      authState.value = 'error';
      return;
    }

    try {
      await applyAuthSession(authData);
    } catch (err) {
      backendMode.value = 'online';
      bootstrapError.value = `加载屋企数据失败：${describeAuthError(err)}`;
      authState.value = 'error';
      return;
    }
    authState.value = 'authenticated';
  }

  async function switchDemoAccount(username: 'demo' | 'mom' | 'dad'): Promise<void> {
    if (backendMode.value !== 'online') {
      showToast('当前处于离线预览模式，连接服务后可切换真实账号');
      return;
    }
    // 生产构建下 DEMO_ACCOUNT_PASSWORD 已被折叠为空串，这里显式短路，避免用空口令发起登录。
    if (!DEMO_ACCOUNT_PASSWORD) {
      showToast('体验账号切换仅在开发态可用');
      return;
    }
    try {
      await login({ account: username, password: DEMO_ACCOUNT_PASSWORD });
      const authNickname = currentUser.value.nickname;
      focusedMode.value = false;
      selectedFurnitureId.value = null;
      selectedCompartmentId.value = null;
      attachSse(activeHouseholdId.value);
      showToast(
        `已切换账号：${authNickname}（${activeHousehold.value.name}: ${formatRoleLabel(activeHousehold.value.myRole)}）`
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
    // 显式切换优先于「登录收尾时写默认屋企」，避免并发登录把用户拨回默认屋企
    householdEpoch += 1;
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
    if (rejectWhileDisconnected()) return;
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
    /** 扫描候选的图标键（可选）；缺省/非法时由服务端回退到既有派生规则。 */
    iconKey?: string | null;
    /** 扫描候选的数量（可选）；缺省落 1，越界由服务端 400。 */
    quantity?: number | null;
  }): Promise<void> {
    if (activeHousehold.value.myRole === 'VIEWER') {
      showToast('当前为访客只读身份，无法新增物品');
      return;
    }
    if (rejectWhileDisconnected()) return;

    if (backendMode.value === 'online') {
      try {
        const compNum = Number.parseInt(payload.compartmentId, 10);
        const res = await apiClient.createItem(activeHouseholdId.value, {
          compartmentId: compNum,
          name: payload.name,
          category: payload.category,
          expireDays: payload.expireDays,
          seasonal: payload.seasonal,
          // 未指定时保持字段缺省（JSON.stringify 丢弃 undefined）——旧路径请求体与历史版本逐字节一致
          iconKey: payload.iconKey ?? undefined,
          quantity: payload.quantity ?? undefined
        });
        if (payload.expireDays && payload.expireDays <= 30) {
          void nativeBridge
            .scheduleExpiryReminder(
              String(res.item?.id ?? `item_${Date.now()}`),
              payload.name,
              payload.expireDays
            )
            .then((hint) => {
              if (hint) showToast(hint);
            });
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
      icon: payload.iconKey ?? (expireAt ? 'sparkles' : 'package'),
      quantity: payload.quantity ?? 1,
      expireAt,
      seasonal: payload.seasonal,
      takenByName: null,
      updatedByName: currentUser.value.nickname,
      version: 1
    });

    if (payload.expireDays && payload.expireDays <= 30) {
      void nativeBridge
        .scheduleExpiryReminder(newItemId, payload.name, payload.expireDays)
        .then((hint) => {
          if (hint) showToast(hint);
        });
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
    if (rejectWhileDisconnected()) return null;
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
    if (rejectWhileDisconnected()) return;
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

  // 浏览器网络事件 + SSE 链路事件只在浏览器环境注册（单测里 apiClient 被 mock，不应被这两个监听器影响）
  if (typeof window !== 'undefined') {
    window.addEventListener('offline', handleBrowserOffline);
    window.addEventListener('online', () => {
      void handleBrowserOnline();
    });
    subscribeSseLinkEvents(handleSseLinkEvent);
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
    connectionBanner,
    isNetworkReadOnly,
    authState,
    bootstrapError,
    currentUser,
    lens,
    xray,
    activeTab,
    inventoryFilter,
    sheetSnap,
    searchOpen,
    alertPopoverOpen,
    addModalOpen,
    householdManageOpen,
    splashVisible,
    toastMessage,
    lastAiScanError,
    clearAiScanError,
    activeItems,
    expiringCount,
    seasonalCount,
    showToast,
    bootstrap,
    login,
    register,
    logout,
    detachSse,
    enterDemoMode,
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
    createInviteCode,
    refreshActiveSnapshot
  };
});
