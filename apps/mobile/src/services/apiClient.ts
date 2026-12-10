import type {
  ActivityLog,
  HouseholdMember,
  HouseholdRole,
  HouseholdSnapshot,
  Room,
  StorageItem
} from '@/types/spatial';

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

  /** 使用 fetch ReadableStream 订阅按 householdId 隔离的 SSE 流，避免将 Token 放进 URL 查询串 */
  subscribeHouseholdEvents(
    householdId: number,
    onEvent: (eventName: string, data: Record<string, unknown>) => void
  ): () => void {
    const controller = new AbortController();
    const headers = new Headers();
    if (this.token) {
      headers.set('Authorization', `Bearer ${this.token}`);
    }
    headers.set('X-Household-Id', String(householdId));

    void (async () => {
      try {
        const resp = await fetch(`${API_BASE_URL}/households/${householdId}/events`, {
          headers,
          signal: controller.signal
        });
        if (!resp.ok || !resp.body) return;
        const reader = resp.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let currentEvent = 'message';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (line.startsWith('event:')) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              const raw = line.slice(5).trim();
              if (raw) {
                try {
                  onEvent(currentEvent, JSON.parse(raw) as Record<string, unknown>);
                } catch {
                  // ignore non-json frames
                }
              }
              currentEvent = 'message';
            }
          }
        }
      } catch {
        // aborted or disconnected
      }
    })();

    return () => controller.abort();
  }
}

export const apiClient = new ApiClient();
