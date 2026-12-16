import type {
  ActivityLog,
  HouseholdMember,
  HouseholdRole,
  HouseholdSnapshot,
  Room,
  StorageItem
} from '@/types/spatial';
import {
  BoundedSseEventKeySet,
  SSE_WATCHDOG_CHECK_INTERVAL_MS,
  SSE_WATCHDOG_TIMEOUT_MS,
  backoffDelayForAttempt,
  businessEventKey,
  publishSseLinkEvent,
  shouldClose,
  type SseDisconnectReason
} from '@/services/sseWatchdog';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';
const TOKEN_KEY = 'stownest_token';

export interface ApiResponse<T> {
  code: string;
  message: string;
  data: T;
  timestamp: string;
}

export interface HouseholdMemberDto {
  userId: number;
  displayName: string;
  initials: string;
  avatarBg: string;
  role: HouseholdRole;
  joinedAt: string | null;
}

export interface HouseholdInviteDto {
  inviteId: number;
  inviteCode: string;
  defaultRole: HouseholdRole;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
  revoked: boolean;
  expired: boolean;
  createdBy: number;
  createdAt: string;
}

export interface CreateInviteResultDto {
  householdId: number;
  inviteId: number;
  inviteCode: string;
  defaultRole: HouseholdRole;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
}

export interface MemberRemovalResultDto {
  householdId: number;
  removedUserId: number;
  snapshotVersion: number;
}

export interface MembershipExitResultDto {
  householdId: number;
  userId: number;
  snapshotVersion: number;
}

export interface OwnershipTransferResultDto {
  householdId: number;
  previousOwnerUserId: number;
  newOwnerUserId: number;
}

export interface HouseholdSummaryDto {
  householdId: number;
  name: string;
  role: HouseholdRole;
  snapshotVersion: number;
}

export interface CreateHouseholdResultDto {
  householdId?: number;
  id?: number;
  name?: string;
  role?: HouseholdRole;
  snapshotVersion?: number;
}

export interface AuthResponseDto {
  token: string;
  userId: number;
  username: string;
  nickname: string;
  avatarBg: string;
  deviceType: string;
  defaultHouseholdId: number | null;
  households: HouseholdSummaryDto[];
}

export interface RegisterPayloadDto {
  username: string;
  password: string;
  nickname?: string;
  phone?: string;
  deviceType?: string;
}

export interface PasswordMessageDto {
  message: string;
  sessionsRevoked: boolean;
}

export interface ServerSnapshotDto {
  householdId: number;
  name: string;
  myRole: HouseholdRole;
  snapshotVersion: number;
  members: HouseholdMember[];
  rooms: Room[];
  items: StorageItem[];
  logs: ActivityLog[];
}

export interface ScannedItemCandidateDto {
  name: string;
  category: string;
  icon: string;
  quantity: number;
  suggestedExpireDays: number | null;
  seasonal: boolean;
  confidence: number;
  bbox: number[];
}

export interface PhotoScanResultDto {
  provider: string;
  candidates: ScannedItemCandidateDto[];
}

export interface ItemMutationResultDto {
  item: StorageItem;
  snapshotVersion: number;
  actorName: string;
  summary: string;
}

export interface SearchHitDto {
  id: string;
  compartmentId: string;
  name: string;
  category: string;
  expireAt: string | null;
  seasonal: boolean;
  roomName: string;
  furnitureName: string;
}

/** 空间编辑（PKG-03）请求体。字段与后端 SpaceController 的 record 一一对应。 */
export interface CreateRoomPayloadDto {
  name: string;
  widthM: number;
  depthM: number;
}

export interface UpdateRoomPayloadDto {
  name?: string;
  widthM?: number;
  depthM?: number;
}

export interface CreateFurniturePayloadDto {
  name: string;
  shortName?: string;
  templateType: string;
  pos: [number, number, number];
  size: [number, number, number];
  /** 可选：模板放置朝向（0/90/180/270，缺省 0） */
  rotationY?: number;
}

export interface UpdateFurniturePayloadDto {
  name?: string;
  shortName?: string;
  pos?: [number, number, number];
  size?: [number, number, number];
  rotationY?: number;
}

export interface CreateCompartmentPayloadDto {
  name: string;
  kind?: string;
  localOffset?: [number, number, number];
  size?: [number, number, number];
  slideDir?: [number, number, number];
}

export interface UpdateCompartmentPayloadDto {
  name?: string;
  kind?: string;
  localOffset?: [number, number, number];
  size?: [number, number, number];
  slideDir?: [number, number, number];
  sortOrder?: number;
}

export interface SnapshotVersionDto {
  snapshotVersion: number;
}

/**
 * 编辑物品请求体（P0-3 PKG-04）：字段全部可选，null/undefined = 不修改。
 *
 * <p>与后端 {@code ItemController.UpdateItemRequest} 一一对应：
 * {@code expireDays} 优先于 {@code expireAt}；{@code iconKey} 只接受图标白名单；
 * {@code quantity} 1~999；{@code expectedVersion} 为乐观锁（不匹配服务端回 409）。
 */
export interface UpdateItemPayloadDto {
  name?: string;
  category?: string;
  iconKey?: string;
  quantity?: number;
  expireDays?: number | null;
  expireAt?: string | null;
  seasonal?: boolean;
  compartmentId?: number;
  expectedVersion?: number;
}

/** 跨格移动请求体（P0-3 PKG-04）。 */
export interface MoveItemPayloadDto {
  targetCompartmentId: number;
  expectedVersion?: number;
}

/** 批量入库单行（P0-3 PKG-04）。 */
export interface BatchItemRowPayloadDto {
  compartmentId: number;
  name: string;
  category?: string;
  expireDays?: number | null;
  seasonal?: boolean;
  iconKey?: string;
  quantity?: number | null;
}

/** 批量入库单行结果：成功/失败逐条可见。 */
export interface BatchItemRowResultDto {
  index: number;
  success: boolean;
  itemId: string | null;
  name: string;
  errorCode: string | null;
  errorMessage: string | null;
}

/** 批量入库整批结果（batchId 会落在每行 items.batch_id 上，GET /items 可回读）。 */
export interface BatchItemResultDto {
  batchId: string;
  total: number;
  succeeded: number;
  failed: number;
  snapshotVersion: number;
  actorName: string;
  summary: string;
  rows: BatchItemRowResultDto[];
}

/** AI 每日余量（服务端 {@code GET /households/{id}/ai/quota} 回读）。 */
export interface AiQuotaDto {
  householdId: number;
  date: string;
  dailyLimit: number;
  dailyUsed: number;
  dailyRemaining: number;
  minuteLimit: number;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSec: number | null;

  constructor(
    message: string,
    status: number,
    code: string,
    retryAfterSec: number | null = null
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

class ApiClient {
  private token: string | null =
    typeof window !== 'undefined' ? window.localStorage.getItem(TOKEN_KEY) : null;

  getToken(): string | null {
    return this.token;
  }

  setToken(token: string | null): void {
    this.token = token;
    if (typeof window !== 'undefined') {
      if (token) window.localStorage.setItem(TOKEN_KEY, token);
      else window.localStorage.removeItem(TOKEN_KEY);
    }
  }

  async request<T>(
    path: string,
    options: RequestInit & { householdId?: number } = {}
  ): Promise<T> {
    const headers = new Headers(options.headers);
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (this.token) {
      headers.set('Authorization', `Bearer ${this.token}`);
    }
    if (options.householdId !== undefined) {
      headers.set('X-Household-Id', String(options.householdId));
    }

    const res = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers
    });
    const retryRaw = res.headers.get('Retry-After');
    const parsedRetry = retryRaw ? Number.parseInt(retryRaw, 10) : Number.NaN;
    const retryAfterSec =
      Number.isFinite(parsedRetry) && parsedRetry > 0 ? parsedRetry : null;
    const body = (await res.json().catch(() => null)) as ApiResponse<T> | null;
    if (!res.ok || !body || body.code !== 'OK') {
      throw new ApiError(
        body?.message || `HTTP ${res.status}`,
        res.status,
        body?.code || `HTTP_${res.status}`,
        retryAfterSec
      );
    }
    return body.data;
  }

  health(): Promise<{ service: string; status: string }> {
    return this.request('/health');
  }

  async login(account: string, password: string, deviceType = 'WEB'): Promise<AuthResponseDto> {
    const data = await this.request<AuthResponseDto>('/auth/login', {
      method: 'POST',
      // 后端 LoginRequest 同时兼容 account/username 字段，account 支持用户名或手机号
      body: JSON.stringify({ account, username: account, password, deviceType })
    });
    this.setToken(data.token);
    return data;
  }

  async register(payload: RegisterPayloadDto): Promise<AuthResponseDto> {
    const data = await this.request<AuthResponseDto>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ deviceType: 'WEB', ...payload })
    });
    this.setToken(data.token);
    return data;
  }

  logout(): Promise<void> {
    return this.request('/auth/logout', { method: 'POST' });
  }

  changePassword(oldPassword: string, newPassword: string): Promise<PasswordMessageDto> {
    return this.request('/auth/password/change', {
      method: 'POST',
      body: JSON.stringify({ oldPassword, newPassword })
    });
  }

  forgotPassword(account: string): Promise<PasswordMessageDto> {
    return this.request('/auth/password/forgot', {
      method: 'POST',
      body: JSON.stringify({ account })
    });
  }

  resetPassword(account: string, code: string, newPassword: string): Promise<PasswordMessageDto> {
    return this.request('/auth/password/reset', {
      method: 'POST',
      body: JSON.stringify({ account, code, newPassword })
    });
  }

  me(): Promise<AuthResponseDto> {
    return this.request('/auth/me');
  }

  listHouseholds(): Promise<HouseholdSummaryDto[]> {
    return this.request('/households');
  }

  /**
   * 新建屋企（issue #23 A3 / PRD §2.3 E0-A）：后端契约 `POST /households { name }`。
   * 兼容服务端可能返回 `{ householdId, name, role, snapshotVersion }` 或 `{ id, name }` 两种形状，
   * 调用方通过 listHouseholds + getSnapshot 归一化到完整快照。
   */
  createHousehold(payload: { name: string }): Promise<CreateHouseholdResultDto> {
    return this.request('/households', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async getSnapshot(householdId: number): Promise<HouseholdSnapshot> {
    return this.request<ServerSnapshotDto>(`/households/${householdId}/snapshot`, {
      householdId
    });
  }

  /**
   * 入库新物品。
   *
   * <p>`iconKey` / `quantity` 是扫描结果落库字段（P0-1 OBS-1/OBS-2，可选）：
   * 不传时服务端行为与历史版本完全一致（`icon = expireAt ? 'sparkles' : 'package'`、`quantity = 1`），
   * 旧调用点因此零回归。`iconKey` 必须是 `ITEM_ICON_WHITELIST`（20 核心键）或扩展色板键；
   * 越界 `quantity`（<1 或 >999）由服务端返回 400。
   */
  createItem(
    householdId: number,
    payload: {
      compartmentId: number;
      name: string;
      category: string;
      expireDays: number | null;
      seasonal: boolean;
      iconKey?: string;
      quantity?: number;
    }
  ): Promise<ItemMutationResultDto> {
    return this.request(`/households/${householdId}/items`, {
      method: 'POST',
      householdId,
      body: JSON.stringify(payload)
    });
  }

  takeItem(
    householdId: number,
    itemId: string,
    expectedVersion?: number
  ): Promise<ItemMutationResultDto> {
    return this.request(`/households/${householdId}/items/${itemId}/take`, {
      method: 'POST',
      householdId,
      body: JSON.stringify(expectedVersion !== undefined ? { expectedVersion } : {})
    });
  }

  returnItem(
    householdId: number,
    itemId: string,
    expectedVersion?: number
  ): Promise<ItemMutationResultDto> {
    return this.request(`/households/${householdId}/items/${itemId}/return`, {
      method: 'POST',
      householdId,
      body: JSON.stringify(expectedVersion !== undefined ? { expectedVersion } : {})
    });
  }

  searchItems(householdId: number, q: string): Promise<SearchHitDto[]> {
    return this.request(`/households/${householdId}/items/search?q=${encodeURIComponent(q)}`, {
      householdId
    });
  }

  // ---------------------------------------------------------------------------
  // 物品生命周期（P0-3 PKG-04）：编辑 / 跨格移动 / 删除 / 批量入库 / AI 余量
  // ---------------------------------------------------------------------------

  updateItem(
    householdId: number,
    itemId: string,
    payload: UpdateItemPayloadDto
  ): Promise<ItemMutationResultDto> {
    return this.request(`/households/${householdId}/items/${itemId}`, {
      method: 'PUT',
      householdId,
      body: JSON.stringify(payload)
    });
  }

  moveItem(
    householdId: number,
    itemId: string,
    payload: MoveItemPayloadDto
  ): Promise<ItemMutationResultDto> {
    return this.request(`/households/${householdId}/items/${itemId}/move`, {
      method: 'POST',
      householdId,
      body: JSON.stringify(payload)
    });
  }

  deleteItem(householdId: number, itemId: string): Promise<ItemMutationResultDto> {
    return this.request(`/households/${householdId}/items/${itemId}`, {
      method: 'DELETE',
      householdId
    });
  }

  createItemsBatch(
    householdId: number,
    rows: BatchItemRowPayloadDto[]
  ): Promise<BatchItemResultDto> {
    return this.request(`/households/${householdId}/items/batch`, {
      method: 'POST',
      householdId,
      body: JSON.stringify({ rows })
    });
  }

  /** AI 每日余量（服务端真值，用于「今日剩余 N/100」徽章）。 */
  fetchAiQuota(householdId: number): Promise<AiQuotaDto> {
    return this.request(`/households/${householdId}/ai/quota`, { householdId });
  }

  // ---------------------------------------------------------------------------
  // 空间编辑（PKG-03）：房间 / 家具 / 抽屉 CRUD + 房间与抽屉重排
  // ---------------------------------------------------------------------------

  createRoom(householdId: number, payload: CreateRoomPayloadDto): Promise<{ id: string; name: string }> {
    return this.request(`/households/${householdId}/rooms`, {
      method: 'POST',
      householdId,
      body: JSON.stringify(payload)
    });
  }

  updateRoom(
    householdId: number,
    roomId: string,
    payload: UpdateRoomPayloadDto
  ): Promise<{ id: string; name: string }> {
    return this.request(`/households/${householdId}/rooms/${roomId}`, {
      method: 'PATCH',
      householdId,
      body: JSON.stringify(payload)
    });
  }

  deleteRoom(householdId: number, roomId: string): Promise<SnapshotVersionDto> {
    return this.request(`/households/${householdId}/rooms/${roomId}`, {
      method: 'DELETE',
      householdId
    });
  }

  reorderRooms(householdId: number, roomIds: string[]): Promise<SnapshotVersionDto> {
    return this.request(`/households/${householdId}/rooms/reorder`, {
      method: 'PATCH',
      householdId,
      body: JSON.stringify({ roomIds: roomIds.map((id) => Number(id)) })
    });
  }

  createFurniture(
    householdId: number,
    roomId: string,
    payload: CreateFurniturePayloadDto
  ): Promise<{ id: string; name: string }> {
    return this.request(`/households/${householdId}/rooms/${roomId}/furnitures`, {
      method: 'POST',
      householdId,
      body: JSON.stringify(payload)
    });
  }

  updateFurniture(
    householdId: number,
    furnitureId: string,
    payload: UpdateFurniturePayloadDto
  ): Promise<{ id: string; name: string }> {
    return this.request(`/households/${householdId}/furnitures/${furnitureId}`, {
      method: 'PATCH',
      householdId,
      body: JSON.stringify(payload)
    });
  }

  deleteFurniture(householdId: number, furnitureId: string): Promise<SnapshotVersionDto> {
    return this.request(`/households/${householdId}/furnitures/${furnitureId}`, {
      method: 'DELETE',
      householdId
    });
  }

  createCompartment(
    householdId: number,
    furnitureId: string,
    payload: CreateCompartmentPayloadDto
  ): Promise<{ id: string; name: string }> {
    return this.request(`/households/${householdId}/furnitures/${furnitureId}/compartments`, {
      method: 'POST',
      householdId,
      body: JSON.stringify(payload)
    });
  }

  updateCompartment(
    householdId: number,
    compartmentId: string,
    payload: UpdateCompartmentPayloadDto
  ): Promise<{ id: string; name: string }> {
    return this.request(`/households/${householdId}/compartments/${compartmentId}`, {
      method: 'PATCH',
      householdId,
      body: JSON.stringify(payload)
    });
  }

  deleteCompartment(householdId: number, compartmentId: string): Promise<SnapshotVersionDto> {
    return this.request(`/households/${householdId}/compartments/${compartmentId}`, {
      method: 'DELETE',
      householdId
    });
  }

  reorderCompartments(
    householdId: number,
    furnitureId: string,
    compartmentIds: string[]
  ): Promise<SnapshotVersionDto> {
    return this.request(`/households/${householdId}/furnitures/${furnitureId}/compartments/reorder`, {
      method: 'PATCH',
      householdId,
      body: JSON.stringify({ compartmentIds: compartmentIds.map((id) => Number(id)) })
    });
  }

  photoScan(
    householdId: number,
    payload: { compartmentId: number; imageUrl?: string; hintText?: string }
  ): Promise<PhotoScanResultDto> {
    return this.request(`/households/${householdId}/ai/photo-scan`, {
      method: 'POST',
      householdId,
      body: JSON.stringify(payload)
    });
  }

  createInvite(
    householdId: number,
    defaultRole: HouseholdRole = 'MEMBER'
  ): Promise<CreateInviteResultDto> {
    return this.request(`/households/${householdId}/invites`, {
      method: 'POST',
      householdId,
      body: JSON.stringify({ defaultRole })
    });
  }

  listHouseholdMembers(householdId: number): Promise<HouseholdMemberDto[]> {
    return this.request(`/households/${householdId}/members`, { householdId });
  }

  removeHouseholdMember(householdId: number, memberUserId: number): Promise<MemberRemovalResultDto> {
    return this.request(`/households/${householdId}/members/${memberUserId}`, {
      method: 'DELETE',
      householdId
    });
  }

  listHouseholdInvites(householdId: number): Promise<HouseholdInviteDto[]> {
    return this.request(`/households/${householdId}/invites`, { householdId });
  }

  revokeHouseholdInvite(householdId: number, inviteId: number): Promise<HouseholdInviteDto> {
    return this.request(`/households/${householdId}/invites/${inviteId}/revoke`, {
      method: 'POST',
      householdId
    });
  }

  leaveHousehold(householdId: number): Promise<MembershipExitResultDto> {
    return this.request(`/households/${householdId}/leave`, {
      method: 'POST',
      householdId
    });
  }

  transferHouseholdOwner(
    householdId: number,
    targetUserId: number
  ): Promise<OwnershipTransferResultDto> {
    return this.request(`/households/${householdId}/transfer-owner`, {
      method: 'POST',
      householdId,
      body: JSON.stringify({ targetUserId })
    });
  }

  dissolveHousehold(
    householdId: number,
    confirmName: string
  ): Promise<{ householdId: number; dissolved: boolean }> {
    return this.request(`/households/${householdId}`, {
      method: 'DELETE',
      householdId,
      body: JSON.stringify({ confirmName })
    });
  }

  /**
   * 使用 fetch ReadableStream 订阅按 householdId 隔离的 SSE 流，避免将 Token 放进 URL 查询串。
   *
   * <p>容错策略（#21，与 {@link HouseholdEventStream} 一致）：
   * <ul>
   *   <li>心跳是**具名事件** `heartbeat`：只刷新 `lastByteAt`，不触发业务刷新、不参与业务事件计数；</li>
   *   <li>看门狗每 {@link SSE_WATCHDOG_CHECK_INTERVAL_MS} 巡检一次，`now - lastByteAt > SSE_WATCHDOG_TIMEOUT_MS` 判死；</li>
   *   <li>断线（error / watchdog / offline）后 1s→2s→4s→8s→16s→30s 退避重连，收到首个心跳/业务事件后回落到 1s；</li>
   *   <li>`document.hidden` 期间暂停判死，回前台只重置计时基准并等首个心跳，不按墙钟误杀；</li>
   *   <li>业务事件按 `(householdId, snapshotVersion, actorName)` 去重（有界集合，最近 200 条 / 10 分钟窗口）。</li>
   * </ul>
   * 返回退订函数（内部即关闭连接 + 停掉所有定时器）。
   */
  subscribeHouseholdEvents(
    householdId: number,
    onEvent: (eventName: string, data: Record<string, unknown>) => void
  ): () => void {
    const stream = new HouseholdEventStream(householdId, this.token, onEvent);
    activeEventStreams.set(householdId, stream);
    stream.start();
    return () => {
      if (activeEventStreams.get(householdId) === stream) {
        activeEventStreams.delete(householdId);
      }
      stream.stop();
    };
  }

  /** 立即重连（浏览器 online / 健康检查恢复时调用），忽略当前退避计时；连接还活着时只重置计时基准。 */
  retryHouseholdEventsNow(householdId: number): void {
    activeEventStreams.get(householdId)?.retryNow();
  }
}

/** 当前活跃的 SSE 连接（按 householdId 复用一份，便于 online/健康检查恢复时立即重连）。 */
const activeEventStreams = new Map<number, HouseholdEventStream>();

/**
 * 单条 household SSE 连接的生命周期：建连 → 读流 → 判定（看门狗 / 错误 / 离线）→ 指数退避重连。
 *
 * 日志口径（e2e 与运维都按这些前缀检索，改动需同步 tests/e2e）：
 * - `[sse] open` / `[sse] config heartbeat=..ms watchdog=..ms`（压钟自证与默认值守卫）
 * - `[sse] heartbeat age=..ms`（debug 级，避免 25s 一条刷屏）
 * - `[sse] business events=n` / `[sse] duplicate event skipped`
 * - `[sse] watchdog timeout age=..ms > timeout=..ms` → `[sse] disconnected reason=watchdog|error|offline`
 * - `[sse] reconnect in ..ms attempt=n` → `[sse] reconnected` + `[sse] backoff reset to 1s`
 */
class HouseholdEventStream {
  private readonly householdId: number;
  private readonly token: string | null;
  private readonly onEvent: (eventName: string, data: Record<string, unknown>) => void;
  private readonly seen = new BoundedSseEventKeySet();

  private controller: AbortController | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private visibilityListener: (() => void) | null = null;
  private pageShowListener: (() => void) | null = null;

  /** 最近一次「收到字节」的时刻：收到心跳或任何业务事件时刷新；建连/回前台时重置为基准 */
  private lastByteAt = Date.now();
  /** 最近一段静默时长（上次字节→本次字节的间隔），只用于心跳日志，不参与判定 */
  private lastByteGapMs = 0;
  private attempt = 0;
  private businessEventCount = 0;
  /** 由看门狗等主动 abort 时记录原因，供 catch 区分「我们关的」与「真失败」 */
  private pendingReason: SseDisconnectReason | null = null;
  /** 已经排过重连、但还没收到首个心跳/业务事件（= 恢复判定待定） */
  private awaitingRecovery = false;
  private recovered = false;
  private stopped = false;

  constructor(
    householdId: number,
    token: string | null,
    onEvent: (eventName: string, data: Record<string, unknown>) => void
  ) {
    this.householdId = householdId;
    this.token = token;
    this.onEvent = onEvent;
  }

  start(): void {
    this.lastByteAt = Date.now();
    this.connect();
    this.watchdogTimer = setInterval(() => this.checkWatchdog(), SSE_WATCHDOG_CHECK_INTERVAL_MS);
    if (typeof document !== 'undefined') {
      this.visibilityListener = () => {
        if (document.hidden) return;
        this.handleForeground();
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }
    if (typeof window !== 'undefined') {
      this.pageShowListener = () => this.handleForeground();
      window.addEventListener('pageshow', this.pageShowListener);
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.watchdogTimer !== null) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    this.clearReconnectTimer();
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
    if (this.pageShowListener && typeof window !== 'undefined') {
      window.removeEventListener('pageshow', this.pageShowListener);
      this.pageShowListener = null;
    }
    this.pendingReason = null;
    this.controller?.abort();
    this.controller = null;
  }

  /** 立即重连（忽略退避）：连接看着还活着时只重置计时基准，由心跳自证生死 */
  retryNow(): void {
    if (this.stopped) return;
    this.clearReconnectTimer();
    this.attempt = 0;
    this.lastByteAt = Date.now();
    this.awaitingRecovery = true;
    this.recovered = false;
    if (this.isLive()) return;
    this.connect();
  }

  private isLive(): boolean {
    return this.controller !== null && !this.controller.signal.aborted;
  }

  private connect(): void {
    if (this.stopped) return;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.pendingReason = null;
    this.recovered = false;
    // 建连即设基准：否则 lastByteAt 会停在 0，看门狗会在还没握手时就判死
    this.lastByteAt = Date.now();

    const headers = new Headers();
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
    headers.set('X-Household-Id', String(this.householdId));

    void this.run(controller, headers);
  }

  private async run(controller: AbortController, headers: Headers): Promise<void> {
    try {
      const resp = await fetch(`${API_BASE_URL}/households/${this.householdId}/events`, {
        headers,
        signal: controller.signal
      });
      if (!resp.ok || !resp.body) {
        console.info(`[sse] open failed householdId=${this.householdId} status=${resp.status}`);
        this.handleFailure('error');
        return;
      }
      console.info(`[sse] open householdId=${this.householdId} status=${resp.status} attempt=${this.attempt}`);
      publishSseLinkEvent({
        type: 'open',
        householdId: this.householdId,
        attempt: this.attempt,
        status: resp.status
      });

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let currentEvent = 'message';

      while (!this.stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        const byteNow = Date.now();
        // 收到任何字节（心跳/具名心跳/业务事件）都算「链路活着」
        this.lastByteGapMs = byteNow - this.lastByteAt;
        this.lastByteAt = byteNow;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            const eventName = currentEvent;
            currentEvent = 'message';
            const raw = line.slice(5).trim();
            if (raw) this.dispatch(eventName, raw);
          }
        }
      }

      if (this.stopped) return;
      // 服务端干净地关闭了流（部署/驱逐/30 分钟超时）：这是「正常关闭」而不是失败，
      // 因此**不亮离线横幅**，只静默重连；真正的失败由 error / watchdog / offline 三条路径负责。
      console.info(`[sse] stream ended householdId=${this.householdId}; silent reconnect`);
      this.controller = null;
      this.scheduleReconnect();
    } catch (err) {
      if (this.stopped) return;
      const navigatorOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;
      const reason: SseDisconnectReason = this.pendingReason ?? (navigatorOffline ? 'offline' : 'error');
      this.pendingReason = null;
      if (reason === 'error') {
        console.info(`[sse] stream error householdId=${this.householdId}: ${(err as Error)?.message ?? 'unknown'}`);
      }
      this.handleFailure(reason);
    }
  }

  private dispatch(eventName: string, raw: string): void {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return; // 非 JSON 帧（例如代理注入的 keep-alive 文本）直接忽略
    }

    if (eventName === 'heartbeat') {
      // 心跳只证明链路活着：刷新 lastByteAt（已在读循环里做过）+ 参与恢复判定，
      // **不触发业务刷新、不计入 business events**。
      const ageMs = this.lastByteGapMs;
      console.debug(`[sse] heartbeat age=${ageMs}ms householdId=${this.householdId}`);
      publishSseLinkEvent({ type: 'heartbeat', householdId: this.householdId, ageMs });
      this.markRecovered();
      return;
    }

    if (eventName === 'connected') {
      const heartbeatMs = typeof data.heartbeatMs === 'number' ? data.heartbeatMs : null;
      // 压钟自证 / 默认值守卫就断言这一行：服务端实际心跳 + 客户端实际看门狗
      console.info(
        `[sse] config heartbeat=${heartbeatMs === null ? 'unknown' : `${heartbeatMs}ms`}` +
          ` watchdog=${SSE_WATCHDOG_TIMEOUT_MS}ms householdId=${this.householdId}`
      );
      publishSseLinkEvent({
        type: 'config',
        householdId: this.householdId,
        heartbeatMs,
        watchdogMs: SSE_WATCHDOG_TIMEOUT_MS
      });
      return;
    }

    this.businessEventCount += 1;
    console.info(
      `[sse] business events=${this.businessEventCount} name=${eventName} householdId=${this.householdId}`
    );
    publishSseLinkEvent({
      type: 'business',
      householdId: this.householdId,
      name: eventName,
      count: this.businessEventCount
    });
    this.markRecovered();

    const key = businessEventKey(this.householdId, data);
    if (key !== null && !this.seen.register(key, Date.now())) {
      // 重复投递（断线重连后服务端重发/双端回显）：不二次 refresh、不二次 toast
      console.debug(`[sse] duplicate event skipped key=${key}`);
      publishSseLinkEvent({ type: 'duplicate-skip', householdId: this.householdId, key });
      return;
    }
    this.onEvent(eventName, data);
  }

  /**
   * 本连接收到首个心跳/业务事件：若此前排过重连（或刚从后台回前台），这就是「真正恢复」的判据，
   * 清零退避并通知上层做对账。
   */
  private markRecovered(): void {
    if (!this.awaitingRecovery || this.recovered) return;
    this.recovered = true;
    this.awaitingRecovery = false;
    this.attempt = 0;
    console.info(`[sse] reconnected householdId=${this.householdId} (first heartbeat/business event)`);
    console.info('[sse] backoff reset to 1s');
    publishSseLinkEvent({ type: 'reconnected', householdId: this.householdId });
  }

  private checkWatchdog(): void {
    if (this.stopped || !this.isLive()) return;
    // 后台/锁屏期间不做判死：移动端切后台会冻结定时器与网络，
    // 按墙钟判死只会在回前台瞬间误报离线。
    if (typeof document !== 'undefined' && document.hidden) return;
    const now = Date.now();
    if (!shouldClose(this.lastByteAt, now, SSE_WATCHDOG_TIMEOUT_MS)) return;
    console.info(
      `[sse] watchdog timeout age=${now - this.lastByteAt}ms > timeout=${SSE_WATCHDOG_TIMEOUT_MS}ms` +
        ` householdId=${this.householdId}`
    );
    this.pendingReason = 'watchdog';
    this.controller?.abort();
  }

  /** 回前台：不按墙钟判死，只重置计时基准并把状态交回 store（先「重连中」，由首个心跳定态） */
  private handleForeground(): void {
    if (this.stopped) return;
    this.lastByteAt = Date.now();
    // 关键：回前台后连接可能已经悄悄断了，也可能只是被冻结。两种情况下都要等**首个心跳**
    // 才能重新确认在线 —— 而「首个心跳 = 恢复」这条路径只在 awaitingRecovery 为真时生效，
    // 所以这里必须重新置位，否则会出现「横幅一直亮着重连中、心跳到了也不转在线」。
    this.awaitingRecovery = true;
    this.recovered = false;
    console.info(
      `[sse] foreground householdId=${this.householdId}: lastByteAt reset, awaiting first heartbeat`
    );
    publishSseLinkEvent({ type: 'visibility-resume', householdId: this.householdId });
  }

  private handleFailure(reason: SseDisconnectReason): void {
    if (this.stopped) return;
    this.controller = null;
    console.info(`[sse] disconnected reason=${reason} householdId=${this.householdId}`);
    publishSseLinkEvent({ type: 'disconnected', householdId: this.householdId, reason });
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer !== null) return;
    this.awaitingRecovery = true;
    const delay = backoffDelayForAttempt(this.attempt);
    this.attempt += 1;
    console.info(`[sse] reconnect in ${delay}ms attempt=${this.attempt} householdId=${this.householdId}`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

export const apiClient = new ApiClient();
