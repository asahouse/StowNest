import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';
import {
  ApiError,
  apiClient,
  type AiQuotaDto,
  type AuthResponseDto,
  type BatchItemResultDto,
  type BatchItemRowPayloadDto,
  type PhotoScanResultDto,
  type SearchHitDto
} from '@/services/apiClient';
import { nativeBridge } from '@/services/nativeBridge';
import { subscribeSseLinkEvents, type SseLinkEvent } from '@/services/sseWatchdog';
import {
  FURNITURE_TEMPLATES,
  defaultCompartmentSize,
  defaultFurniturePlacement,
  normalizedRotationY,
  recenterFloorY,
  sanitizeFurnitureSize,
  snapFurniturePosition
} from '@/engine/spaceLayout';
import {
  formatRoleLabel,
  futureIsoDate,
  isExpiringSoon,
  type BottomSheetSnap,
  type Compartment,
  type Furniture,
  type FurnitureTemplateType,
  type HouseholdSnapshot,
  type NavTab,
  type Room,
  type SpaceLens,
  type StorageItem,
  type Vec3
} from '@/types/spatial';

export interface AiScanErrorState {
  kind: 'rate_limit_minute' | 'quota_daily' | 'service_unavailable' | 'unknown';
  message: string;
  retryAfterSec?: number;
}

/** 搜索结果的统一行（服务端 `/items/search` 与本地回退都用它，UI 不必分两条分支）。 */
export interface ItemSearchRow {
  id: string;
  name: string;
  /** 已拼好的位置文案，如「主卧 · 药箱抽屉」 */
  locationLabel: string;
  source: 'server' | 'local';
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
 * 「重播启动页」品牌回放的自动淡出时长（item:78）：**只服务回放**。
 *
 * 旧实现把它当成整个启动页的 wall-clock 兜底（`setTimeout(..., 2300)` 到点就 `splashVisible = false`），
 * 与 `authBooting` 有没有出结论毫无关系：`/health` 慢于 2.3s 时启动页 opacity 归零、元素仍在 DOM，
 * `toBeVisible()` 依然为真，用户看到的是纯奶油色空白页。现在这条定时器只在
 * 「已判定完成 + 主界面已就位」的回放态生效，判定窗口（`authBooting`）里一律不启动。
 */
export const REPLAY_AUTO_DISMISS_MS = 2300;

/**
 * 冷启动判定的**硬上限**（item:78）。
 *
 * 到点做的**不是「把启动页藏掉」**，而是「把这次判定判成失败」：`authState = 'error'` +
 * `boot-error-panel`（文案说清「网络或服务端异常」+ 可点「重试连接」）。
 * 之所以需要这个上限：`apiClient.health()` 的 fetch 没有自己的超时，服务端挂住（TCP 已连接但
 * 不回包）时判定永远出不了结论——那样启动页要么永久转圈、要么（旧实现）被 2300ms 定时器藏掉
 * 变成纯奶油空白页。两头都不是可行动的失败，所以上限落在「错误态」，不落在「隐藏」。
 */
export const BOOT_DEADLINE_MS = 15_000;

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

/**
 * 任务层单例（issue #41 §3.2）：同一时刻只允许一个 `[data-overlay-task]` 处于交互态。
 * 6 个历史布尔量（searchOpen / itemLifecycleOpen / batchIngestOpen / householdManageOpen /
 * addModalOpen / spaceEditOpen）全部退化为 `overlayTask` 的**只读投影 + 写穿 setter**，
 * 这样既满足「不是 6 个布尔量」的状态机要求，又不用改 6 个组件的调用点。
 */
export type TaskLayer =
  | 'none'
  | 'search'
  | 'itemEdit'
  | 'bulkImport'
  | 'household'
  | 'scan'
  | 'spaceEdit';

/** 锚定气泡：全局最多一个，任务层打开期间一律不弹（§3.2） */
export type OverlayPopover = 'none' | 'householdMenu' | 'alert';

/**
 * 状态条一行的唯一形状（D7）：`id` 决定去重与优先级，`state` 给断言用，`text` 是用户看到的文案。
 * 用 `id` 而不是文案做键：文案会改，去重口径不能跟着改。
 */
export interface StatusRow {
  id: 'connection' | 'viewer' | 'preview';
  state: 'offline' | 'reconnecting' | 'viewer' | 'preview';
  text: string;
}

/** 同屏状态条上限（D7：≤2）。优先级 connection > viewer > preview，超出截断。 */
export const STATUS_ROW_LIMIT = 2;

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

  /**
   * 唯一交互所有者：`overlayTask` 是**唯一真值**，6 个布尔量都是它的投影（见文件顶部 TaskLayer）。
   * `openTask` 同一帧先收起旧层再设新层；重复打开同一层不叠第二层。
   */
  const overlayTask = ref<TaskLayer>('none');
  const overlayPopover = ref<OverlayPopover>('none');
  /** 打开任务层之前的面板快照位：关闭后恢复（§3.3「关闭后恢复」列） */
  const sheetSnapBeforeTask = ref<BottomSheetSnap>('half');

  const searchOpen = taskFlagComputed('search');
  const addModalOpen = taskFlagComputed('scan');

  function taskFlagComputed(kind: TaskLayer) {
    return computed<boolean>({
      get: () => overlayTask.value === kind,
      set: (open: boolean) => {
        if (open) openTask(kind);
        else if (overlayTask.value === kind) closeTask();
      }
    });
  }
  /**
   * 启动页的**存在窗口**（item:71 / 09d）：只有「还在判定登录状态」这段时间为 true。
   *
   * 为什么不是一个纯视觉开关：`AuthPanel`、`boot-error-panel`、`SplashScreen` 曾经同为
   * `--z-blocker(100)`，同级 z 由 DOM 顺序决胜，于是「谁盖谁」取决于模板块的书写顺序——
   * 冷启动未登录时启动页常驻在登录面板之上，用户点不到登录输入（软键盘/焦点都进不去）。
   * 现在改为**状态驱动的显隐**：判定一有结论（未登录 / 已登录 / 致命错误）立即置 false，
   * `App.vue` 的 `v-if` 把启动页整棵子树从 DOM 移除，阻断层永远只有一个可交互层，
   * 不再参与 z / DOM 顺序竞争（见 `App.vue` 模板末尾注释）。
   */
  const authBooting = ref<boolean>(true);
  /**
   * 启动页的**视觉状态**（item:78）。
   *
   * 它不是「启动页还在不在」的真值：
   *  - 判定窗口内（{@link authBooting} = true）它恒为 true，**没有任何 wall-clock 定时器**能把它改成 false ——
   *    启动页在 `/health` 慢于 2.3s 时仍然是「不透明 + 带等待信号」的那一屏（旧实现到点就 opacity→0，页面只剩奶油底）；
   *  - 只有两种情形会让它变 false：判定完成（{@link bootstrap} 的 `finally`）与回放态下
   *    {@link REPLAY_AUTO_DISMISS_MS} 到点 / 点「进入我的屋企」（见 SplashScreen）。
   * 是否存在于 DOM 仍由 {@link authBooting} 与 {@link splashReplayMounted} 决定。
   */
  const splashVisible = ref<boolean>(true);
  /**
   * 登录后的品牌回放是否已把启动页挂上（幂等粘滞位）。
   *
   * 回放结束后启动页要留在 DOM 里保持 `pointer-events-none`（既有 `01-splash-and-baselines.spec.ts` Baseline 1 的断言），
   * 因此不能靠 `splashVisible` 兼任挂载标志——它归零时挂载就会消失。
   * 该标记只由 `replaySplash()` 置位，且只在已登录/演示模式（主界面）下可达，
   * 不影响「登录面板可见时 `[data-splash]` 必须为 0 个」这条硬口径。
   */
  const splashReplayMounted = ref<boolean>(false);
  const toastMessage = ref<string>('');
  /** 会话/屋企选择版本号：登录收尾与显式切换之间的竞态裁决（见 applyAuthSession 注释） */
  let householdEpoch = 0;
  /** 家庭管理 BottomSheet 开关（成员/邀请码/退出/转让/解散） */
  const householdManageOpen = taskFlagComputed('household');
  const lastAiScanError = ref<AiScanErrorState | null>(null);
  /**
   * AI 每日余量（P0-3 PKG-04 功能面 6）：**服务端真值**，来自 `GET /households/{id}/ai/quota`，
   * 不是端侧自己数的。清单页徽章「今日剩余 N/100」直接读这里。
   */
  const aiQuota = ref<AiQuotaDto | null>(null);
  /** 搜索来源：`server` = 真实 `/items/search`；`local` = 断网/演示回退的端侧过滤。 */
  const searchSource = ref<'server' | 'local'>('local');
  /** 当前搜索结果行（服务端命中或本地回退命中，统一形状给 UI）。 */
  const searchRows = ref<ItemSearchRow[]>([]);
  const searchBusy = ref(false);
  let searchRequestSeq = 0;
  /** PKG-03 空间编辑面板开关（打开后 3D 视口进入拖拽编辑模式） */
  const spaceEditOpen = taskFlagComputed('spaceEdit');
  /** P0-3 PKG-04 物品编辑/移动/删除面板开关 + 目标物品 id */
  const itemLifecycleOpen = taskFlagComputed('itemEdit');
  const itemLifecycleTargetId = ref<string | null>(null);
  /** P0-3 PKG-04 批量入库面板开关 */
  const batchIngestOpen = taskFlagComputed('bulkImport');
  /** 编辑面板收起为悬浮条：保持 editMode（可继续在 3D 视口拖拽），把画布让出来。 */
  const spaceEditMinimized = ref<boolean>(false);
  const spaceEditTab = ref<'rooms' | 'furniture' | 'compartments'>('rooms');
  /** 空间编辑写入中（防重复点击；失败时 toast 并保留面板） */
  const spaceEditBusy = ref<boolean>(false);
  let toastTimer: number | null = null;
  let unsubscribeSse: (() => void) | null = null;
  /** 开发/E2E 的强制离线注入（`?state=offline`）：一旦置位，巡检与重连不再把状态拉回在线 */
  let devForcedOffline = false;

  // ---------------------------------------------------------------------------
  // 浮层互斥状态机（issue #41 §3.2）
  // ---------------------------------------------------------------------------

  function setBodyOverlayFlag(kind: TaskLayer): void {
    if (typeof document === 'undefined') return;
    if (kind === 'none') delete document.body.dataset.overlay;
    else document.body.dataset.overlay = 'task';
  }

  /** 离开某一层时归还它自己持有的附属状态（目标物 id / 收起态），避免残留影响到下一层 */
  function exitTaskOwnState(kind: TaskLayer): void {
    if (kind === 'itemEdit') itemLifecycleTargetId.value = null;
    if (kind === 'spaceEdit') spaceEditMinimized.value = false;
  }

  /**
   * 唯一交互所有者的唯一入口。
   * 顺序是硬约束（A1）：先 `closePopover()`、再同一帧收起旧 task、最后才设新 task；
   * 重复打开同一层直接 return（不叠第二层）。
   */
  function openTask(kind: TaskLayer): void {
    if (kind === 'none') {
      closeTask();
      return;
    }
    closePopover();
    if (overlayTask.value === kind) return;
    if (overlayTask.value === 'none') {
      sheetSnapBeforeTask.value = sheetSnap.value;
    } else {
      exitTaskOwnState(overlayTask.value);
    }
    overlayTask.value = kind;
    // 面板 snap：物品编辑保留 half（作为上下文锚点），其余收起给任务层腾高度（§3.3）。
    sheetSnap.value = kind === 'itemEdit' ? 'half' : 'collapsed';
    setBodyOverlayFlag(kind);
  }

  /** 关闭任务层：恢复打开前的面板快照位（A3），并清掉旧层附属状态 */
  function closeTask(): void {
    if (overlayTask.value === 'none') return;
    exitTaskOwnState(overlayTask.value);
    overlayTask.value = 'none';
    sheetSnap.value = sheetSnapBeforeTask.value;
    setBodyOverlayFlag('none');
  }

  /** 打开气泡：任务层打开期间直接忽略（不弹），保证气泡永远不会浮在任务层上（A4） */
  function openPopover(kind: OverlayPopover): void {
    if (kind === 'none') {
      closePopover();
      return;
    }
    if (overlayTask.value !== 'none') return;
    overlayPopover.value = kind;
  }

  function closePopover(): void {
    overlayPopover.value = 'none';
  }

  function togglePopover(kind: OverlayPopover): void {
    if (kind === 'none') return;
    if (overlayTask.value !== 'none') {
      closePopover();
      return;
    }
    overlayPopover.value = overlayPopover.value === kind ? 'none' : kind;
  }

  const alertPopoverOpen = computed<boolean>({
    get: () => overlayPopover.value === 'alert',
    set: (open: boolean) => {
      if (open) openPopover('alert');
      else if (overlayPopover.value === 'alert') closePopover();
    }
  });

  const householdMenuOpen = computed<boolean>({
    get: () => overlayPopover.value === 'householdMenu',
    set: (open: boolean) => {
      if (open) openPopover('householdMenu');
      else if (overlayPopover.value === 'householdMenu') closePopover();
    }
  });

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

  /**
   * 状态条的行模型（issue #41 §5.2 / §5.3 · D7）。
   *
   * 三条状态从三处收口到**一个**来源：
   *  1. `connection`：断网 / 重连中（原来只有它在 StatusStrip，选择器 `data-testid="offline-banner"` 保持不变）；
   *  2. `viewer`：访客只读身份（原先在 BottomSheetPanel 滚动流第一行）；
   *  3. `preview`：离线预览（演示模式，本地数据；原先也在面板滚动流里）。
   *
   * 「同屏状态条 ≤2」由这里**在数据层**保证：优先级 connection > viewer > preview，
   * 超出直接截断——不靠 UI 各自决定显隐（那种做法一旦再多一条横幅就会破线）。
   * 去重也在这里：`connection` 只在非 mock 的 offline/reconnecting 出现，`preview` 只在 mock，
   * 两者天然互斥；`viewer` 与任一条都可共存（角色与网络是两个维度），但最多占第 2 行。
   */
  const statusRows = computed<StatusRow[]>(() => {
    const rows: StatusRow[] = [];
    const banner = connectionBanner.value;
    if (banner) {
      rows.push({ id: 'connection', state: banner.state, text: banner.text });
    }
    if (activeHousehold.value.myRole === 'VIEWER') {
      rows.push({
        id: 'viewer',
        state: 'viewer',
        text: '访客 · 只读身份：仅支持查看空间与搜物，无权拿取或修改'
      });
    }
    if (backendMode.value === 'mock') {
      rows.push({ id: 'preview', state: 'preview', text: '当前为离线预览 · 变更将在联网后同步' });
    }
    return rows.slice(0, STATUS_ROW_LIMIT);
  });

  /** 空间编辑权限（PKG-03）：访客只读，其余角色可编辑；编辑入口按此隐藏/禁用。 */
  const canEditSpace = computed<boolean>(() => activeHousehold.value.myRole !== 'VIEWER');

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
    // 强制离线注入（开发/E2E）：不请求、不把状态拉回在线
    if (devForcedOffline) return false;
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

  /**
   * 开发/E2E 专用：按 URL 强制进入离线态（`?state=offline`）。
   * 由 `src/dev/e2eStateOverrides.ts` 调用，生产构建里该模块被摇树掉，不存在调用点；
   * 即使被手动调用也只是把状态置成离线，无副作用。
   */
  function forceOfflineForDiagnostics(): void {
    if (backendMode.value === 'mock') return;
    devForcedOffline = true;
    detachSse();
    backendMode.value = 'offline';
    stopHealthMonitor();
    console.info('[store] backendMode=offline (dev forced override)');
  }

  /** 浏览器 online：先 /health 再决定是否重连（避免网络回来了但后端还没回来就盲目重连） */
  async function handleBrowserOnline(): Promise<void> {
    if (backendMode.value === 'mock') return;
    if (devForcedOffline) return;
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
    if (devForcedOffline) return;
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
    if (devForcedOffline) {
      // 开发/E2E 的强制离线注入是「粘性」的：登录成功也不能把状态拉回在线
      detachSse();
      backendMode.value = 'offline';
    } else {
      attachSse(activeHouseholdId.value);
    }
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
    // 会话级浮层状态整体归零：不论当前开的是哪一层/哪个气泡，登出后不得残留（#41）
    closePopover();
    closeTask();
    inventoryFilter.value = 'all';
    lastAiScanError.value = null;
    // P0-3 PKG-04：会话级残留也要清，免得上一个屋企的余量/搜索结果/面板在登出后还在
    aiQuota.value = null;
    searchRows.value = [];
    searchSource.value = 'local';
    searchBusy.value = false;
    itemLifecycleOpen.value = false;
    itemLifecycleTargetId.value = null;
    batchIngestOpen.value = false;
    // item:71 / 09d：登出/失效会话后不得带着「重播启动页」的挂载位进入登录面板——
    // 登录面板可见时 DOM 里必须没有 [data-splash]（硬口径），所以两个启动页开关一起归零。
    splashReplayMounted.value = false;
    splashVisible.value = false;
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

  /**
   * 冷启动判定的**硬上限**（item:78）。
   *
   * 到点做的**不是「把启动页藏掉」**，而是「把这次判定判成失败」：`authState = 'error'` +
   * `boot-error-panel`（文案说清「网络或服务端异常」+ 可点「重试连接」）。
   * 之所以需要这个上限：`apiClient.health()` 的 fetch 没有自己的超时，服务端挂住（TCP 已连接但
   * 不回包）时判定永远出不了结论——那样启动页要么永久转圈、要么（旧实现）被 2300ms 定时器藏掉
   * 变成纯奶油空白页。两头都不是可行动的失败，所以上限落在「错误态」，不落在「隐藏」。
   */
  /** 判定序号：重试/超时用它作废「在飞的那次判定」，晚到的结论不得翻掉用户正在看的界面 */
  let bootSeq = 0;
  let activeBoot: { seq: number; timedOut: boolean } | null = null;
  const bootIsStale = (token: { seq: number; timedOut: boolean }): boolean =>
    token.timedOut || activeBoot !== token;

  /**
   * 判定主体（不负责启动页窗口的开/关，窗口归 {@link bootstrap} 的 `finally`）。
   * 每个 `await` 之后先问一次 `isStale()`：超时或已被重试顶掉的那次判定，即使晚到也不许再写状态。
   */
  async function decideBootState(token: { seq: number; timedOut: boolean }): Promise<void> {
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
      if (bootIsStale(token)) return;
      // 后端不可达/5xx：显式错误态（可重试），绝不静默回落 mock 预览
      backendMode.value = 'online';
      bootstrapError.value = `无法连接服务端：${describeAuthError(err)}`;
      authState.value = 'error';
      return;
    }
    if (bootIsStale(token)) return;

    if (!apiClient.getToken()) {
      // 无 token 视为未登录：清掉本地快照，渲染 AuthPanel，不再硬编码 demo 自动登录
      requireLogin();
      return;
    }

    let authData: AuthResponseDto;
    try {
      authData = await apiClient.me();
    } catch (err) {
      if (bootIsStale(token)) return;
      if (err instanceof ApiError && err.status === 401) {
        requireLogin();
        return;
      }
      backendMode.value = 'online';
      bootstrapError.value = `会话校验失败：${describeAuthError(err)}`;
      authState.value = 'error';
      return;
    }
    if (bootIsStale(token)) return;

    try {
      await applyAuthSession(authData);
    } catch (err) {
      if (bootIsStale(token)) return;
      backendMode.value = 'online';
      bootstrapError.value = `加载屋企数据失败：${describeAuthError(err)}`;
      authState.value = 'error';
      return;
    }
    if (bootIsStale(token)) return;
    authState.value = 'authenticated';
  }

  /**
   * 冷启动/重试连接时的登录态判定。
   *
   * 启动页窗口 = 本函数的执行期（{@link authBooting}）：进入时打开、`finally` 里关闭，
   * 所以「未登录 / 已登录 / 致命错误」任一结论产生的那一帧，启动页就从 DOM 移除，
   * 登录面板（或主界面）立即成为唯一可交互层（item:71 / 09d）。
   * 判定本身有 {@link BOOT_DEADLINE_MS} 上限，到点落成**错误态**（可重试），不是把启动页藏掉（item:78）。
   */
  async function bootstrap(): Promise<void> {
    const token = { seq: ++bootSeq, timedOut: false };
    activeBoot = token;
    authBooting.value = true;
    splashVisible.value = true;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const outcome = await Promise.race<'decided' | 'deadline'>([
        decideBootState(token).then(() => 'decided' as const),
        new Promise<'deadline'>((resolve) => {
          deadlineTimer = setTimeout(() => resolve('deadline'), BOOT_DEADLINE_MS);
        })
      ]);
      if (outcome === 'deadline' && activeBoot === token) {
        // 判超时 = 判失败：作废在飞的那次判定（它晚到的结论不许翻掉错误态），给出可行动的失败。
        token.timedOut = true;
        backendMode.value = 'online';
        bootstrapError.value =
          `网络或服务端异常：等待服务端响应超过 ${BOOT_DEADLINE_MS / 1000} 秒，已停止等待。` +
          '请检查网络后点「重试连接」；开发态也可进入演示模式先看界面。';
        authState.value = 'error';
      }
    } finally {
      if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
      // 只由「当前这次判定」关窗：被重试顶掉的旧判定不许把新窗口关掉。
      if (activeBoot === token) {
        // 判定完成：关闭启动页窗口并复位视觉状态（下一次 bootstrap 会重新打开）。
        // 两者在同一次同步赋值里落地 → Vue 同一次 flush 内卸载启动页 + 挂载新层，不存在「两层并存」的中间帧。
        authBooting.value = false;
        splashVisible.value = false;
      }
    }
  }

  /**
   * 顶栏「重播启动页」（登录后的品牌回放，等同旧行为 `splashVisible = true`）。
   * 只挂视觉状态 + 粘滞挂载位，不重开 {@link authBooting}：登录态判定已完成，启动页此刻只是一层
   * `pointer-events-none` 的装饰，{@link REPLAY_AUTO_DISMISS_MS} 后自行淡出
   * （见 SplashScreen 的 `scheduleReplayAutoDismiss`；这条 2300ms 只服务回放，不参与判定）。
   */
  function replaySplash(): void {
    splashReplayMounted.value = true;
    splashVisible.value = true;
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

  // ---------------------------------------------------------------------------
  // P0-3 PKG-04 物品生命周期：编辑 / 跨格移动 / 删除 / 批量入库 / 真实搜索 / AI 余量
  // ---------------------------------------------------------------------------

  function guardItemWrite(): boolean {
    if (activeHousehold.value.myRole === 'VIEWER') {
      showToast('当前为访客只读身份，无法修改物品');
      return false;
    }
    if (rejectWhileDisconnected()) return false;
    return true;
  }

  /** 端侧本地过滤（断网/演示回退口径：名称 / 分类 / 房间名 / 家具名 命中即算）。
   *
   * <p>比较时剔空白与大小写：中文输入法常常不会输入名称里的空格（例如名称「PKG04 编辑后 123」
   * 与关键词「PKG04编辑后123」），断网回落不能因此搜不到东西。
   */
  function localSearchRows(query: string): ItemSearchRow[] {
    const norm = (raw: string): string => raw.toLowerCase().replace(/\s+/g, '');
    const q = norm(query.trim());
    if (!q) return [];
    return activeItems.value
      .filter((it) => {
        const path = locatePathForCompartment(it.compartmentId);
        return (
          norm(it.name).includes(q) ||
          norm(it.category).includes(q) ||
          norm(path?.furniture.name ?? '').includes(q) ||
          norm(path?.room.name ?? '').includes(q)
        );
      })
      .map((it) => {
        const path = locatePathForCompartment(it.compartmentId);
        return {
          id: it.id,
          name: it.name,
          locationLabel: path ? `${path.room.name} · ${path.furniture.shortName}` : '',
          source: 'local' as const
        };
      });
  }

  function mapServerHits(hits: SearchHitDto[]): ItemSearchRow[] {
    return hits.map((h) => {
      const path = locatePathForCompartment(h.compartmentId);
      const serverLabel = [h.roomName, h.furnitureName].filter(Boolean).join(' · ');
      return {
        id: h.id,
        name: h.name,
        locationLabel: path ? `${path.room.name} · ${path.furniture.shortName}` : serverLabel,
        source: 'server' as const
      };
    });
  }

  /**
   * 搜索：**默认真实接口** `/items/search`（P0-3 PKG-04 功能面 5）。
   *
   * <p>离线口径必须保留（PO 硬口径 2）：服务端不可达/断网/演示模式下回落端侧过滤，
   * 并把 {@link searchSource} 置为 `local`，UI 据此显示「离线搜索 · 本地过滤」角标。
   * 请求用序号丢弃过期响应（快打快停不会把旧结果盖在新输入上）。
   */
  async function runItemSearch(query: string): Promise<void> {
    const q = query.trim();
    const seq = ++searchRequestSeq;
    if (!q) {
      searchRows.value = [];
      searchSource.value = 'local';
      return;
    }
    if (backendMode.value === 'online') {
      searchBusy.value = true;
      try {
        const hits = await apiClient.searchItems(activeHouseholdId.value, q);
        if (seq !== searchRequestSeq) return;
        searchRows.value = mapServerHits(hits ?? []);
        searchSource.value = 'server';
        return;
      } catch {
        // 走下面的本地回退（断网/500/超时都按「搜索不可达」处理）
      } finally {
        if (seq === searchRequestSeq) searchBusy.value = false;
      }
    }
    if (seq !== searchRequestSeq) return;
    searchRows.value = localSearchRows(q);
    searchSource.value = 'local';
  }

  /** 读服务端 AI 每日余量（徽章数据源）；离线/失败时不编造数字，置 null 由 UI 隐藏。 */
  async function refreshAiQuota(): Promise<void> {    if (backendMode.value !== 'online') {
      aiQuota.value = null;
      return;
    }
    try {
      aiQuota.value = await apiClient.fetchAiQuota(activeHouseholdId.value);
    } catch {
      aiQuota.value = null;
    }
  }

  /**
   * 物品写路径（编辑/移动/删除/批量入库）在独立 chunk 里实现（`services/itemLifecycleActions`）：
   * 主入口 chunk 有 220 KiB 预算门禁，这些低频面板的代码不该占首屏包体。
   */
  async function itemActionsModule(): Promise<typeof import('@/services/itemLifecycleActions')> {
    return import('@/services/itemLifecycleActions');
  }

  function itemActionContext(): import('@/services/itemLifecycleActions').ItemActionContext {
    return {
      householdId: activeHouseholdId.value,
      household: activeHousehold.value,
      role: activeHousehold.value.myRole,
      backendMode: backendMode.value,
      nickname: currentUser.value.nickname,
      toast: (message: string) => showToast(message),
      refresh: refreshActiveSnapshot
    };
  }

  /** 编辑物品（名称/图标/数量/过期天数/归类）：在线态落 PUT /items/{id} 并回读快照。 */
  async function editItem(
    itemId: string,
    payload: {
      name: string;
      category: string;
      iconKey: string;
      quantity: number;
      expireDays: number | null;
      seasonal: boolean;
    }
  ): Promise<boolean> {
    if (!guardItemWrite()) return false;
    const { runItemEdit } = await itemActionsModule();
    return runItemEdit(itemActionContext(), itemId, payload);
  }

  /** 跨格移动（含跨家具、跨房间）：在线态落 POST /items/{id}/move。 */
  async function moveItem(itemId: string, targetCompartmentId: string): Promise<boolean> {
    if (!guardItemWrite()) return false;
    const path = locatePathForCompartment(targetCompartmentId);
    const label = path
      ? `${path.room.name} · ${path.furniture.shortName} · ${path.compartment.name}`
      : '新位置';
    const parsed = Number.parseInt(targetCompartmentId, 10);
    const { runItemMove } = await itemActionsModule();
    return runItemMove(
      itemActionContext(),
      itemId,
      targetCompartmentId,
      label,
      Number.isFinite(parsed) ? parsed : null
    );
  }

  /** 删除物品：在线态落 DELETE /items/{id}；成功后把该物品从搜索缓存里剔除。 */
  async function deleteItem(itemId: string): Promise<boolean> {
    if (!guardItemWrite()) return false;
    const { runItemDelete } = await itemActionsModule();
    const ok = await runItemDelete(itemActionContext(), itemId);
    if (ok) searchRows.value = searchRows.value.filter((row) => row.id !== itemId);
    return ok;
  }

  /** 批量入库：一次提交多行，部分失败逐条可见（结果结构由服务端逐行返回）。 */
  async function batchAddItems(rows: BatchItemRowPayloadDto[]): Promise<BatchItemResultDto | null> {
    if (!guardItemWrite()) return null;
    const { runBatchAddItems } = await itemActionsModule();
    const res = await runBatchAddItems(itemActionContext(), rows);
    if (res && res.succeeded > 0) void refreshAiQuota();
    return res;
  }

  function openItemLifecycle(itemId: string): void {
    if (activeHousehold.value.myRole === 'VIEWER') {
      showToast('访客仅可查看，无法编辑物品');
      return;
    }
    itemLifecycleTargetId.value = itemId;
    itemLifecycleOpen.value = true;
  }

  function closeItemLifecycle(): void {
    itemLifecycleOpen.value = false;
    itemLifecycleTargetId.value = null;
  }

  function openBatchIngest(): void {
    if (activeHousehold.value.myRole === 'VIEWER') {
      showToast('访客仅可查看，无法批量入库');
      return;
    }
    batchIngestOpen.value = true;
  }

  function closeBatchIngest(): void {
    batchIngestOpen.value = false;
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

  // ---------------------------------------------------------------------------
  // PKG-03 空间编辑：房间 / 家具 / 抽屉 CRUD、拖拽吸附落库、90° 旋转、重排持久化
  // ---------------------------------------------------------------------------

  let spaceWriteDepth = 0;

  function guardSpaceWrite(): boolean {
    if (!canEditSpace.value) {
      showToast('当前为访客只读身份，无法编辑空间');
      return false;
    }
    if (rejectWhileDisconnected()) return false;
    return true;
  }

  function spaceErrorText(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.status === 409) return '空间刚被家人更新，已为你刷新最新布局';
      return err.message;
    }
    return err instanceof Error ? err.message : '网络异常';
  }

  /** 串行化空间写操作：失败时刷新快照回滚本地乐观更新，并 toast 真实原因。 */
  async function withSpaceWrite<T>(label: string, action: () => Promise<T>): Promise<T | null> {
    spaceWriteDepth += 1;
    spaceEditBusy.value = true;
    try {
      return await action();
    } catch (err) {
      showToast(`${label}失败：${spaceErrorText(err)}`);
      await refreshActiveSnapshot();
      return null;
    } finally {
      spaceWriteDepth = Math.max(0, spaceWriteDepth - 1);
      spaceEditBusy.value = spaceWriteDepth > 0;
    }
  }

  function openSpaceEditor(): void {
    if (!canEditSpace.value) {
      showToast('访客 · 只读身份：无法编辑空间布局');
      return;
    }
    alertPopoverOpen.value = false;
    spaceEditOpen.value = true;
    spaceEditMinimized.value = false;
    if (!activeRoom.value) return;
    if (!activeRoom.value.furnitures.some((f) => f.id === selectedFurnitureId.value)) {
      selectedFurnitureId.value = activeRoom.value.furnitures[0]?.id ?? null;
    }
  }

  function closeSpaceEditor(): void {
    spaceEditOpen.value = false;
    spaceEditMinimized.value = false;
  }

  /** 收起/展开编辑面板（不退出编辑模式，3D 拖拽继续可用）。 */
  function setSpaceEditorMinimized(minimized: boolean): void {
    spaceEditMinimized.value = minimized;
  }

  /** 编辑模式下的选中：只高亮/联动面板，不触发镜头飞入特写（拖拽时需要稳定视角）。 */
  function selectFurnitureForEdit(furnitureId: string): void {
    const path = findFurniturePath(furnitureId);
    if (!path) return;
    if (activeRoomId.value !== path.room.id) activeRoomId.value = path.room.id;
    selectedFurnitureId.value = furnitureId;
    selectedCompartmentId.value = path.furniture.compartments[0]?.id ?? null;
    focusedMode.value = false;
    spaceEditTab.value = 'furniture';
  }

  function findRoomById(roomId: string): Room | null {
    return activeHousehold.value.rooms.find((r) => r.id === roomId) ?? null;
  }

  function findFurniturePath(furnitureId: string): { room: Room; furniture: Furniture } | null {
    for (const room of activeHousehold.value.rooms) {
      const furniture = room.furnitures.find((f) => f.id === furnitureId);
      if (furniture) return { room, furniture };
    }
    return null;
  }

  function findCompartmentPath(
    compartmentId: string
  ): { room: Room; furniture: Furniture; compartment: Compartment } | null {
    for (const room of activeHousehold.value.rooms) {
      for (const furniture of room.furnitures) {
        const compartment = furniture.compartments.find((c) => c.id === compartmentId);
        if (compartment) return { room, furniture, compartment };
      }
    }
    return null;
  }

  function applyRoomPatch(room: Room, patch: { name?: string; widthM?: number; depthM?: number }): void {
    if (patch.name !== undefined && patch.name.trim()) room.name = patch.name.trim();
    if (patch.widthM !== undefined && Number.isFinite(patch.widthM)) {
      room.size.w = Math.round(Math.max(0.5, Math.min(50, patch.widthM)) * 100) / 100;
    }
    if (patch.depthM !== undefined && Number.isFinite(patch.depthM)) {
      room.size.d = Math.round(Math.max(0.5, Math.min(50, patch.depthM)) * 100) / 100;
    }
    room.areaSqm = Math.round(room.size.w * room.size.d * 100) / 100;
    // 房间尺寸变了，家具位置按新边界重新吸附，避免留在墙外。
    for (const furniture of room.furnitures) {
      furniture.pos = snapFurniturePosition({
        pos: furniture.pos,
        size: furniture.size,
        rotationY: furniture.rotationY,
        roomSize: room.size
      });
    }
  }

  function applyFurniturePatch(
    furniture: Furniture,
    room: Room,
    patch: {
      name?: string;
      shortName?: string;
      size?: Vec3;
      rotationY?: number;
      pos?: Vec3;
    }
  ): void {
    if (patch.name !== undefined && patch.name.trim()) furniture.name = patch.name.trim();
    if (patch.shortName !== undefined && patch.shortName.trim()) furniture.shortName = patch.shortName.trim();
    if (patch.size) {
      const oldSize = furniture.size;
      const next = sanitizeFurnitureSize(patch.size);
      furniture.size = next;
      if (!patch.pos) furniture.pos = recenterFloorY(furniture.pos, oldSize, next);
      furniture.compartments = furniture.compartments.map((comp) => ({
        ...comp,
        localOffset: [
          comp.localOffset[0],
          Math.max(-next[1] / 2, Math.min(next[1] / 2, comp.localOffset[1])),
          comp.localOffset[2]
        ] as Vec3,
        size: [
          Math.min(comp.size[0], Math.max(0.1, next[0] * 0.94)),
          Math.min(comp.size[1], Math.max(0.1, next[1] * 0.94)),
          Math.min(comp.size[2], Math.max(0.1, next[2] * 0.94))
        ] as Vec3
      }));
    }
    if (patch.rotationY !== undefined) furniture.rotationY = normalizedRotationY(patch.rotationY);
    if (patch.pos) furniture.pos = [...patch.pos] as Vec3;
    furniture.pos = snapFurniturePosition({
      pos: furniture.pos,
      size: furniture.size,
      rotationY: furniture.rotationY,
      roomSize: room.size
    });
  }

  function mockId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  }

  function removeItemsInCompartments(compartmentIds: Set<string>): void {
    if (compartmentIds.size === 0) return;
    activeHousehold.value.items = activeHousehold.value.items.filter(
      (it) => !compartmentIds.has(it.compartmentId)
    );
  }

  async function createRoom(payload: { name: string; widthM: number; depthM: number }): Promise<boolean> {
    if (!guardSpaceWrite()) return false;
    const name = payload.name.trim();
    if (!name) {
      showToast('房间名称不能为空');
      return false;
    }
    if (backendMode.value === 'online') {
      const created = await withSpaceWrite('新建房间', async () => {
        const res = await apiClient.createRoom(activeHouseholdId.value, {
          name,
          widthM: payload.widthM,
          depthM: payload.depthM
        });
        await refreshActiveSnapshot();
        return res;
      });
      if (!created) return false;
      activeRoomId.value = String(created.id);
      selectedFurnitureId.value = null;
      selectedCompartmentId.value = null;
      console.info(`[space-edit] room created id=${created.id} name=${name}`);
      showToast(`已新增房间「${name}」`);
      return true;
    }

    const width = Math.max(0.5, payload.widthM);
    const depth = Math.max(0.5, payload.depthM);
    const room: Room = {
      id: mockId('room'),
      name,
      areaSqm: Math.round(width * depth * 100) / 100,
      sortOrder: activeHousehold.value.rooms.length,
      size: { w: width, d: depth },
      furnitures: []
    };
    activeHousehold.value.rooms.push(room);
    activeRoomId.value = room.id;
    selectedFurnitureId.value = null;
    selectedCompartmentId.value = null;
    showToast(`已新增房间「${name}」（离线预览）`);
    return true;
  }

  async function updateRoom(
    roomId: string,
    payload: { name?: string; widthM?: number; depthM?: number }
  ): Promise<boolean> {
    if (!guardSpaceWrite()) return false;
    const room = findRoomById(roomId);
    if (!room) return false;
    applyRoomPatch(room, payload);
    if (backendMode.value === 'online') {
      const updated = await withSpaceWrite('更新房间', async () => {
        const res = await apiClient.updateRoom(activeHouseholdId.value, roomId, payload);
        await refreshActiveSnapshot();
        return res;
      });
      if (!updated) return false;
    }
    console.info(`[space-edit] room updated id=${roomId} size=${room.size.w}x${room.size.d}`);
    showToast(`已更新房间「${room.name}」`);
    return true;
  }

  async function deleteRoom(roomId: string): Promise<boolean> {
    if (!guardSpaceWrite()) return false;
    const room = findRoomById(roomId);
    if (!room) return false;
    if (activeHousehold.value.rooms.length <= 1) {
      showToast('至少保留一个房间，无法删除最后一个房间');
      return false;
    }
    if (backendMode.value === 'online') {
      const ok = await withSpaceWrite('删除房间', async () => {
        await apiClient.deleteRoom(activeHouseholdId.value, roomId);
        await refreshActiveSnapshot();
        return true;
      });
      if (!ok) return false;
    } else {
      // 离线预览也按 schema 的级联语义清理家具 → 抽屉 → 物品，绝不产生孤儿。
      const compIds = new Set(room.furnitures.flatMap((f) => f.compartments.map((c) => c.id)));
      removeItemsInCompartments(compIds);
      activeHousehold.value.rooms = activeHousehold.value.rooms.filter((r) => r.id !== roomId);
      activeHousehold.value.rooms.forEach((r, idx) => {
        r.sortOrder = idx;
      });
    }
    if (activeRoomId.value === roomId) {
      activeRoomId.value = sortedRooms.value[0]?.id ?? '';
    }
    selectedFurnitureId.value = null;
    selectedCompartmentId.value = null;
    focusedMode.value = false;
    console.info(`[space-edit] room deleted id=${roomId} (cascade furnitures/compartments/items)`);
    showToast(`已删除房间「${room.name}」及其家具与物品`);
    return true;
  }

  async function moveRoom(roomId: string, direction: -1 | 1): Promise<boolean> {
    if (!guardSpaceWrite()) return false;
    const ordered = [...sortedRooms.value];
    const idx = ordered.findIndex((r) => r.id === roomId);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= ordered.length) return false;
    const [moved] = ordered.splice(idx, 1);
    ordered.splice(target, 0, moved);
    ordered.forEach((room, index) => {
      room.sortOrder = index;
    });
    if (backendMode.value === 'online') {
      const ok = await withSpaceWrite('重排房间', async () => {
        await apiClient.reorderRooms(activeHouseholdId.value, ordered.map((r) => r.id));
        await refreshActiveSnapshot();
        return true;
      });
      if (!ok) return false;
    }
    console.info(`[space-edit] room order saved: ${ordered.map((r) => r.id).join(',')}`);
    showToast('已保存新的房间顺序');
    return true;
  }

  async function createFurniture(
    roomId: string,
    templateType: FurnitureTemplateType
  ): Promise<string | null> {
    if (!guardSpaceWrite()) return null;
    const room = findRoomById(roomId);
    const template = FURNITURE_TEMPLATES[templateType];
    if (!room || !template) return null;
    const size = [...template.size] as Vec3;
    const placement = defaultFurniturePlacement(size, room.size);

    if (backendMode.value === 'online') {
      const created = await withSpaceWrite('添加家具', async () => {
        const res = await apiClient.createFurniture(activeHouseholdId.value, roomId, {
          name: template.label,
          shortName: template.label,
          templateType,
          pos: placement.pos,
          size
        });
        await refreshActiveSnapshot();
        return res;
      });
      if (!created) return null;
      const newId = String(created.id);
      activeRoomId.value = roomId;
      selectFurnitureForEdit(newId);
      console.info(`[space-edit] furniture created id=${newId} room=${roomId} template=${templateType}`);
      showToast(`已放置「${template.label}」`);
      return newId;
    }

    const id = mockId('fur');
    const furniture: Furniture = {
      id,
      roomId,
      name: template.label,
      shortName: template.label,
      subtitle: '自定义储物柜体',
      templateType,
      pos: placement.pos,
      size,
      rotationY: 0,
      sharedMemberIds: activeHousehold.value.members.map((m) => m.userId),
      compartments: [
        {
          id: mockId('comp'),
          furnitureId: id,
          parentId: null,
          name: '默认储物格',
          kind: 'drawer',
          localOffset: [0, 0, 0.02],
          size: defaultCompartmentSize(size),
          slideDir: [0, 0, 0.45]
        }
      ]
    };
    room.furnitures.push(furniture);
    activeRoomId.value = roomId;
    selectFurnitureForEdit(id);
    showToast(`已放置「${template.label}」（离线预览）`);
    return id;
  }

  async function updateFurniture(
    furnitureId: string,
    payload: {
      name?: string;
      shortName?: string;
      size?: Vec3;
      rotationY?: number;
      pos?: Vec3;
    }
  ): Promise<boolean> {
    if (!guardSpaceWrite()) return false;
    const path = findFurniturePath(furnitureId);
    if (!path) return false;
    applyFurniturePatch(path.furniture, path.room, payload);
    if (backendMode.value === 'online') {
      // 改尺寸会重算贴地 y、旋转/改尺寸会重算贴墙吸附后的落点：几何变更必须把 pos 一起落库，
      // 否则刷新快照后旧坐标会把家具留在墙外/悬空。只改名称时不动坐标。
      const geometryChanged =
        payload.pos !== undefined || payload.size !== undefined || payload.rotationY !== undefined;
      const ok = await withSpaceWrite('更新家具', async () => {
        await apiClient.updateFurniture(activeHouseholdId.value, furnitureId, {
          name: payload.name,
          shortName: payload.shortName,
          size: payload.size ? path.furniture.size : undefined,
          rotationY: payload.rotationY !== undefined ? path.furniture.rotationY : undefined,
          pos: geometryChanged ? path.furniture.pos : undefined
        });
        await refreshActiveSnapshot();
        return true;
      });
      if (!ok) return false;
    }
    console.info(
      `[space-edit] furniture updated id=${furnitureId} rotation=${path.furniture.rotationY} ` +
        `pos=${path.furniture.pos.join(',')} size=${path.furniture.size.join(',')}`
    );
    return true;
  }

  async function deleteFurniture(furnitureId: string): Promise<boolean> {
    if (!guardSpaceWrite()) return false;
    const path = findFurniturePath(furnitureId);
    if (!path) return false;
    if (backendMode.value === 'online') {
      const ok = await withSpaceWrite('删除家具', async () => {
        await apiClient.deleteFurniture(activeHouseholdId.value, furnitureId);
        await refreshActiveSnapshot();
        return true;
      });
      if (!ok) return false;
    } else {
      const compIds = new Set(path.furniture.compartments.map((c) => c.id));
      removeItemsInCompartments(compIds);
      path.room.furnitures = path.room.furnitures.filter((f) => f.id !== furnitureId);
    }
    if (selectedFurnitureId.value === furnitureId) {
      // 在线路径的 refresh 已把快照替换成新数组：从当前快照重新取，避免选到刚删除的家具。
      const currentRoom = findRoomById(path.room.id);
      const nextFurniture = currentRoom?.furnitures[0];
      selectedFurnitureId.value = nextFurniture?.id ?? null;
      selectedCompartmentId.value = nextFurniture?.compartments[0]?.id ?? null;
    }
    console.info(`[space-edit] furniture deleted id=${furnitureId} (cascade compartments/items)`);
    showToast(`已删除「${path.furniture.shortName}」及其抽屉与物品`);
    return true;
  }

  /** 90° 步进旋转并持久化（引擎按 rotationY 重建家具朝向）。 */
  async function rotateFurniture(furnitureId: string, delta = 90): Promise<boolean> {
    const path = findFurniturePath(furnitureId);
    if (!path) return false;
    const next = normalizedRotationY(path.furniture.rotationY, delta);
    const ok = await updateFurniture(furnitureId, { rotationY: next });
    if (ok) showToast(`已旋转至 ${next}°（预览同时贴墙校正）`);
    return ok;
  }

  /** 拖拽松手：落点已被引擎按 0.05m 网格 + 墙面吸附处理，这里直接持久化。 */
  async function commitFurnitureDrag(furnitureId: string, pos: Vec3): Promise<boolean> {
    const path = findFurniturePath(furnitureId);
    if (!path) return false;
    const snapped = snapFurniturePosition({
      pos,
      size: path.furniture.size,
      rotationY: path.furniture.rotationY,
      roomSize: path.room.size
    });
    const ok = await updateFurniture(furnitureId, { pos: snapped });
    if (ok) {
      console.info(
        `[space-edit] furniture drag persisted id=${furnitureId} ` +
          `pos=${snapped[0].toFixed(2)},${snapped[2].toFixed(2)} (grid 0.05m + wall snap)`
      );
      showToast(`已吸附到 (${snapped[0].toFixed(2)}, ${snapped[2].toFixed(2)}) 并保存`);
    }
    return ok;
  }

  async function createCompartment(furnitureId: string, name: string): Promise<string | null> {
    if (!guardSpaceWrite()) return null;
    const path = findFurniturePath(furnitureId);
    const trimmed = name.trim();
    if (!path) return null;
    if (!trimmed) {
      showToast('抽屉名称不能为空');
      return null;
    }
    const size = defaultCompartmentSize(path.furniture.size);
    if (backendMode.value === 'online') {
      const created = await withSpaceWrite('新增抽屉', async () => {
        const res = await apiClient.createCompartment(activeHouseholdId.value, furnitureId, {
          name: trimmed,
          kind: 'drawer',
          localOffset: [0, 0, 0.02],
          size,
          slideDir: [0, 0, 0.45]
        });
        await refreshActiveSnapshot();
        return res;
      });
      if (!created) return null;
      const newId = String(created.id);
      selectedFurnitureId.value = furnitureId;
      selectedCompartmentId.value = newId;
      spaceEditTab.value = 'compartments';
      console.info(`[space-edit] compartment created id=${newId} furniture=${furnitureId} name=${trimmed}`);
      showToast(`已新增抽屉「${trimmed}」`);
      return newId;
    }
    const compartment: Compartment = {
      id: mockId('comp'),
      furnitureId,
      parentId: null,
      name: trimmed,
      kind: 'drawer',
      localOffset: [0, 0, 0.02],
      size,
      slideDir: [0, 0, 0.45]
    };
    path.furniture.compartments.push(compartment);
    selectedCompartmentId.value = compartment.id;
    spaceEditTab.value = 'compartments';
    showToast(`已新增抽屉「${trimmed}」（离线预览）`);
    return compartment.id;
  }

  async function updateCompartment(
    compartmentId: string,
    payload: { name?: string; size?: Vec3; localOffset?: Vec3 }
  ): Promise<boolean> {
    if (!guardSpaceWrite()) return false;
    const path = findCompartmentPath(compartmentId);
    if (!path) return false;
    if (payload.name !== undefined) {
      const trimmed = payload.name.trim();
      if (!trimmed) {
        showToast('抽屉名称不能为空');
        return false;
      }
      path.compartment.name = trimmed;
    }
    if (payload.size) path.compartment.size = sanitizeFurnitureSize(payload.size);
    if (payload.localOffset) path.compartment.localOffset = [...payload.localOffset] as Vec3;
    if (backendMode.value === 'online') {
      const ok = await withSpaceWrite('更新抽屉', async () => {
        await apiClient.updateCompartment(activeHouseholdId.value, compartmentId, {
          name: payload.name,
          size: payload.size ? path.compartment.size : undefined,
          localOffset: payload.localOffset ? path.compartment.localOffset : undefined
        });
        await refreshActiveSnapshot();
        return true;
      });
      if (!ok) return false;
    }
    console.info(`[space-edit] compartment updated id=${compartmentId} name=${path.compartment.name}`);
    showToast(`已更新抽屉「${path.compartment.name}」`);
    return true;
  }

  async function deleteCompartment(compartmentId: string): Promise<boolean> {
    if (!guardSpaceWrite()) return false;
    const path = findCompartmentPath(compartmentId);
    if (!path) return false;
    if (backendMode.value === 'online') {
      const ok = await withSpaceWrite('删除抽屉', async () => {
        await apiClient.deleteCompartment(activeHouseholdId.value, compartmentId);
        await refreshActiveSnapshot();
        return true;
      });
      if (!ok) return false;
    } else {
      removeItemsInCompartments(new Set([compartmentId]));
      path.furniture.compartments = path.furniture.compartments.filter((c) => c.id !== compartmentId);
    }
    if (selectedCompartmentId.value === compartmentId) {
      const currentPath = findFurniturePath(path.furniture.id);
      selectedCompartmentId.value = currentPath?.furniture.compartments[0]?.id ?? null;
    }
    console.info(`[space-edit] compartment deleted id=${compartmentId} (cascade items)`);
    showToast(`已删除抽屉「${path.compartment.name}」及其物品`);
    return true;
  }

  async function moveCompartment(compartmentId: string, direction: -1 | 1): Promise<boolean> {
    if (!guardSpaceWrite()) return false;
    const path = findCompartmentPath(compartmentId);
    if (!path) return false;
    const ordered = [...path.furniture.compartments];
    const idx = ordered.findIndex((c) => c.id === compartmentId);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= ordered.length) return false;
    const [moved] = ordered.splice(idx, 1);
    ordered.splice(target, 0, moved);
    path.furniture.compartments = ordered;
    if (backendMode.value === 'online') {
      const ok = await withSpaceWrite('重排抽屉', async () => {
        await apiClient.reorderCompartments(
          activeHouseholdId.value,
          path.furniture.id,
          ordered.map((c) => c.id)
        );
        await refreshActiveSnapshot();
        return true;
      });
      if (!ok) return false;
    }
    console.info(`[space-edit] compartment order saved: ${ordered.map((c) => c.id).join(',')}`);
    showToast('已保存新的抽屉顺序');
    return true;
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
    statusRows,
    isNetworkReadOnly,
    authState,
    bootstrapError,
    currentUser,
    lens,
    xray,
    activeTab,
    inventoryFilter,
    canEditSpace,
    spaceEditOpen,
    spaceEditMinimized,
    spaceEditTab,
    spaceEditBusy,
    openSpaceEditor,
    closeSpaceEditor,
    setSpaceEditorMinimized,
    selectFurnitureForEdit,
    createRoom,
    updateRoom,
    deleteRoom,
    moveRoom,
    createFurniture,
    updateFurniture,
    deleteFurniture,
    rotateFurniture,
    commitFurnitureDrag,
    createCompartment,
    updateCompartment,
    deleteCompartment,
    moveCompartment,
    sheetSnap,
    // 浮层互斥（issue #41 §3.2）：唯一交互所有者 + 6 个布尔量投影（写穿 setter，旧调用点不变）
    overlayTask,
    overlayPopover,
    openTask,
    closeTask,
    openPopover,
    closePopover,
    togglePopover,
    householdMenuOpen,
    forceOfflineForDiagnostics,
    searchOpen,
    alertPopoverOpen,
    addModalOpen,
    householdManageOpen,
    itemLifecycleOpen,
    itemLifecycleTargetId,
    batchIngestOpen,
    openItemLifecycle,
    closeItemLifecycle,
    openBatchIngest,
    closeBatchIngest,
    aiQuota,
    refreshAiQuota,
    searchSource,
    searchRows,
    searchBusy,
    runItemSearch,
    editItem,
    moveItem,
    deleteItem,
    batchAddItems,
    authBooting,
    splashVisible,
    splashReplayMounted,
    replaySplash,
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
