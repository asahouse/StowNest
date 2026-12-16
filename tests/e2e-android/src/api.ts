/**
 * 宿主机侧真后端 API 客户端（Playwright 测试进程内直连 http://127.0.0.1:8080/api/v1）。
 *
 * 用途：
 * 1. 造数据（专用 QA 账号 / household / 邀请码 / 物品）；
 * 2. **真值断言**：入库后回读 `expireAt`、`myRole`、成员列表，不靠 UI 文案自证。
 *
 * 前置：宿主机 8080 起真后端（`STOWNEST_LOGIN_IP_LIMIT=400`），见 README。
 */
import { HOST_API_BASE, QA_PASSWORD } from './env';

export interface ApiEnvelope<T> {
  code: string;
  message: string;
  data: T;
}

export interface ItemDto {
  id: string;
  householdId: number;
  compartmentId: string;
  name: string;
  category: string | null;
  icon: string;
  quantity: number;
  expireAt: string | null;
  seasonal: boolean;
  taken: boolean;
  photoUrl: string | null;
  version: number;
  /** 批量入库批次号（P0-3 PKG-04，items.batch_id）；单件入库为 null。 */
  batchId?: string | null;
}

/** AI 每日余量（`GET /households/{id}/ai/quota`）。 */
export interface AiQuotaDto {
  householdId: number;
  date: string;
  dailyLimit: number;
  dailyUsed: number;
  dailyRemaining: number;
  minuteLimit: number;
}

/** 批量入库单行结果（部分失败逐条可见）。 */
export interface BatchRowResultDto {
  index: number;
  success: boolean;
  itemId: string | null;
  name: string;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface BatchResultDto {
  batchId: string;
  total: number;
  succeeded: number;
  failed: number;
  snapshotVersion: number;
  actorName: string;
  summary: string;
  rows: BatchRowResultDto[];
}

export interface SnapshotDto {
  householdId: number;
  name: string;
  myRole: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
  snapshotVersion: number;
  members: Array<{ userId: number; name: string; role: string }>;
  rooms: Array<{
    id: string;
    name: string;
    sortOrder: number;
    size: { w: number; d: number };
    furnitures: Array<{
      id: string;
      roomId: string;
      name: string;
      shortName: string;
      templateType: string;
      pos: [number, number, number];
      size: [number, number, number];
      rotationY: number;
      compartments: Array<{ id: string; name: string; kind: string; size?: number[] }>;
    }>;
  }>;
  /** 快照里内嵌的物品清单（端侧 3D / 抽屉列表的数据源，扫码闭环用来自证「目标储物格是否有物品」）。 */
  items?: Array<{
    id: string;
    compartmentId: string;
    name: string;
    category?: string | null;
    expireAt?: string | null;
    seasonal?: boolean;
    takenByName?: string | null;
  }>;
}

export interface AuthDto {
  token: string;
  userId: number;
  username: string;
  nickname: string;
  defaultHouseholdId: number | null;
  households: Array<{ householdId: number; name: string; myRole: string }>;
}

export class BackendApi {
  constructor(private readonly base = HOST_API_BASE) {}

  private async call<T>(
    method: string,
    path: string,
    options: { token?: string; householdId?: number; data?: unknown } = {}
  ): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.householdId !== undefined) headers['X-Household-Id'] = String(options.householdId);
    if (options.data !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers,
      body: options.data === undefined ? undefined : JSON.stringify(options.data)
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
    }
    return (JSON.parse(text) as ApiEnvelope<T>).data;
  }

  health(): Promise<{ status: string }> {
    return this.call('GET', '/health');
  }

  register(username: string, password = QA_PASSWORD, nickname = username): Promise<AuthDto> {
    return this.call('POST', '/auth/register', {
      data: { username, password, nickname, deviceType: 'WEB' }
    });
  }

  login(account: string, password = QA_PASSWORD): Promise<AuthDto> {
    return this.call('POST', '/auth/login', {
      data: { username: account, password, deviceType: 'WEB' }
    });
  }

  me(token: string): Promise<AuthDto> {
    return this.call('GET', '/auth/me', { token });
  }

  createHousehold(token: string, name: string): Promise<{ householdId: number }> {
    return this.call('POST', '/households', { token, data: { name } });
  }

  createInvite(
    token: string,
    householdId: number,
    role: 'MEMBER' | 'VIEWER'
  ): Promise<{ inviteId: number; inviteCode: string; defaultRole: string }> {
    // 服务端 `InviteRequest` 字段名是 `defaultRole`（缺省按 MEMBER 落库），传错字段会静默降级成成员
    return this.call('POST', `/households/${householdId}/invites`, { token, householdId, data: { defaultRole: role } });
  }

  joinByInvite(token: string, inviteCode: string): Promise<{ householdId: number }> {
    return this.call('POST', '/households/join', { token, data: { inviteCode } });
  }

  snapshotT(token: string, householdId: number): Promise<SnapshotDto> {
    return this.call('GET', `/households/${householdId}/snapshot`, { token, householdId });
  }

  createRoom(
    token: string,
    householdId: number,
    payload: { name: string; widthM: number; depthM: number }
  ): Promise<{ id: string }> {
    return this.call('POST', `/households/${householdId}/rooms`, { token, householdId, data: payload });
  }

  createFurniture(
    token: string,
    householdId: number,
    roomId: string,
    payload: { name: string; shortName: string; templateType: string; pos: number[]; size: number[] }
  ): Promise<{ id: string }> {
    return this.call('POST', `/households/${householdId}/rooms/${roomId}/furnitures`, {
      token,
      householdId,
      data: payload
    });
  }

  createCompartment(
    token: string,
    householdId: number,
    furnitureId: string,
    payload: { name: string; kind?: string; localOffset?: number[]; size?: number[]; slideDir?: number[] }
  ): Promise<{ id: string; name: string }> {
    return this.call('POST', `/households/${householdId}/furnitures/${furnitureId}/compartments`, {
      token,
      householdId,
      data: payload
    });
  }

  createItem(
    token: string,
    householdId: number,
    payload: {
      compartmentId: string;
      name: string;
      category?: string;
      expireDays?: number | null;
      expireAt?: string | null;
      seasonal?: boolean;
    }
  ): Promise<{ item: ItemDto; snapshotVersion: number; /** @deprecated 服务端返回 item.id；保留兼容旧用例 */ itemId?: string }> {
    return this.call('POST', `/households/${householdId}/items`, { token, householdId, data: payload });
  }

  listItems(token: string, householdId: number): Promise<ItemDto[]> {
    return this.call('GET', `/households/${householdId}/items`, { token, householdId });
  }

  /** 编辑物品（P0-3 PKG-04）：名称/图标/数量/过期天数/归类/目标格，字段可选。 */
  updateItem(
    token: string,
    householdId: number,
    itemId: string,
    payload: {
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
  ): Promise<{ item: ItemDto; snapshotVersion: number }> {
    return this.call('PUT', `/households/${householdId}/items/${itemId}`, {
      token,
      householdId,
      data: payload
    });
  }

  /** 跨格移动物品（P0-3 PKG-04）。 */
  moveItem(
    token: string,
    householdId: number,
    itemId: string,
    payload: { targetCompartmentId: number; expectedVersion?: number }
  ): Promise<{ item: ItemDto; snapshotVersion: number }> {
    return this.call('POST', `/households/${householdId}/items/${itemId}/move`, {
      token,
      householdId,
      data: payload
    });
  }

  /** 删除物品（P0-3 PKG-04）。 */
  deleteItem(token: string, householdId: number, itemId: string): Promise<{ item: ItemDto }> {
    return this.call('DELETE', `/households/${householdId}/items/${itemId}`, { token, householdId });
  }

  /** 批量入库（P0-3 PKG-04）：整批结果含每行成败与原因。 */
  createItemsBatch(
    token: string,
    householdId: number,
    rows: Array<{
      compartmentId: number;
      name: string;
      category?: string;
      expireDays?: number | null;
      quantity?: number | null;
    }>
  ): Promise<BatchResultDto> {
    return this.call('POST', `/households/${householdId}/items/batch`, {
      token,
      householdId,
      data: { rows }
    });
  }

  /** AI 每日余量（徽章真值）。 */
  aiQuota(token: string, householdId: number): Promise<AiQuotaDto> {
    return this.call('GET', `/households/${householdId}/ai/quota`, { token, householdId });
  }

  search(
    token: string,
    householdId: number,
    q: string
  ): Promise<Array<{ id: string; name: string; compartmentId?: string }>> {
    return this.call('GET', `/households/${householdId}/items/search?q=${encodeURIComponent(q)}`, {
      token,
      householdId
    });
  }

  /** 直连探测某写接口在 VIEWER 身份下的状态码（期望 403）。 */
  async statusOfWriteAttempt(token: string, householdId: number, compartmentId: string): Promise<number> {
    const res = await fetch(`${this.base}/households/${householdId}/items`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        'X-Household-Id': String(householdId)
      },
      body: JSON.stringify({ compartmentId, name: 'VIEWER 越权探测' })
    });
    return res.status;
  }
}

/** 每次运行唯一的测试账号名（便于开发方按 ID 复现，且不污染既有账号）。 */
export function uniqueUsername(prefix: string): string {
  const stamp = Date.now().toString(36).slice(-6);
  return `${prefix}${stamp}`.toLowerCase();
}

export function todayPlusDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export const QA_PASSWORD_VALUE = QA_PASSWORD;
