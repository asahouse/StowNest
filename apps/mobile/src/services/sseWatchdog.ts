/**
 * SSE 链路健康判定与会话内的轻量状态（#21）。
 *
 * 设计取舍：把「怎么判定死了」「怎么退避」「怎么去重」抽成**纯函数 + 独立数据结构**，
 * 这样它们能在 vitest 里逐个断言边界（`== timeoutMs` 不判死、`> timeoutMs` 才判死、退避封顶、
 * 去重集合有界），而不必把整个浏览器环境（fetch / ReadableStream / visibility）拖进单测。
 *
 * 真正的连接生命周期在 `apiClient.ts` 的 HouseholdEventStream 里，它只调用这里的判定；
 * 两层之间用 `subscribeSseLinkEvents` 这条**进程内总线**通信，避免 store 与 apiClient 互相 import。
 */

/** 看门狗判死阈值（毫秒）：心跳 25s × 1.8 = 45s，可由 VITE_SSE_WATCHDOG_MS 在构建期覆盖（压钟用例用）。 */
export const SSE_WATCHDOG_TIMEOUT_MS = Number(import.meta.env.VITE_SSE_WATCHDOG_MS ?? 45000);
/** 看门狗巡检间隔（毫秒）：5s 一次，判死延迟最坏 = 阈值 + 5s。 */
export const SSE_WATCHDOG_CHECK_INTERVAL_MS = 5000;
/** 重连退避序列（毫秒）：1s → 2s → 4s → 8s → 16s → 30s（封顶），成功后回到 1s。 */
export const SSE_RECONNECT_BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000] as const;
/** 业务事件去重窗口（毫秒）：同一条事件在 10 分钟内重复到达视为重复投递。 */
export const SSE_DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
/** 业务事件去重集合上限（条）：超过按 FIFO 淘汰，保证长会话内存有界。 */
export const SSE_DUPLICATE_MAX_ENTRIES = 200;

/**
 * 是否该把连接判死。
 *
 * 边界契约（单测逐条钉死）：
 * - `now - lastByteAt === timeoutMs` → **不**关（刚好压线不算超时，避免抖动误杀）；
 * - `now - lastByteAt > timeoutMs`   → 关；
 * - `lastByteAt === 0`（从未收到任何字节）同样按 `now - 0 > timeoutMs` 判定。
 */
export function shouldClose(lastByteAt: number, now: number, timeoutMs: number): boolean {
  return now - lastByteAt > timeoutMs;
}

/** 第 attempt 次重连的退避时长（attempt 从 0 开始）；超出序列长度时封顶在最后一档。 */
export function backoffDelayForAttempt(attempt: number): number {
  const index = Math.min(Math.max(Math.trunc(attempt) || 0, 0), SSE_RECONNECT_BACKOFF_MS.length - 1);
  return SSE_RECONNECT_BACKOFF_MS[index];
}

/**
 * 业务事件去重键：`(householdId, snapshotVersion, actorName)`。
 * 缺少 snapshotVersion 时返回 null（无法判定同一事件，宁可不合并也不误吞真实变更）。
 */
export function businessEventKey(
  householdId: number,
  data: Record<string, unknown>
): string | null {
  const version = data.snapshotVersion;
  if (typeof version !== 'number' && typeof version !== 'string') return null;
  const actor = typeof data.actorName === 'string' ? data.actorName : '';
  return `${householdId}|${String(version)}|${actor}`;
}

/**
 * 有界业务事件去重集合。
 *
 * 淘汰策略（两条同时生效，注释即契约）：
 * 1. **时间窗口**：`now - seenAt > windowMs`(10 分钟) 的键在每次 register 时从表头开始清理；
 * 2. **容量上限**：登记后若 `size > maxEntries`(200)，按插入顺序（Map 迭代序 = 插入序，即 FIFO）
 *    从最老的键开始删除，直到回到上限以内。
 * 于是无论会话多久、事件多密，集合大小与内存占用都是有界的（≤200 条）。
 */
export class BoundedSseEventKeySet {
  private readonly entries = new Map<string, number>();

  constructor(
    private readonly maxEntries: number = SSE_DUPLICATE_MAX_ENTRIES,
    private readonly windowMs: number = SSE_DUPLICATE_WINDOW_MS
  ) {}

  get size(): number {
    return this.entries.size;
  }

  /** 登记一个事件键；返回 true = 首次出现（应处理），false = 窗口内重复（应跳过）。 */
  register(key: string, now: number): boolean {
    this.evictExpired(now);
    const seenAt = this.entries.get(key);
    if (seenAt !== undefined) return false;
    this.entries.set(key, now);
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
    return true;
  }

  clear(): void {
    this.entries.clear();
  }

  private evictExpired(now: number): void {
    for (const [key, seenAt] of this.entries) {
      if (now - seenAt <= this.windowMs) break;
      this.entries.delete(key);
    }
  }
}

/** 断线原因：`error` = 请求/流失败，`watchdog` = 静默超时被判死，`offline` = 浏览器离线。 */
export type SseDisconnectReason = 'error' | 'watchdog' | 'offline';

export type SseLinkEvent =
  | { type: 'open'; householdId: number; attempt: number; status: number }
  | { type: 'config'; householdId: number; heartbeatMs: number | null; watchdogMs: number }
  | { type: 'heartbeat'; householdId: number; ageMs: number }
  | { type: 'business'; householdId: number; name: string; count: number }
  | { type: 'duplicate-skip'; householdId: number; key: string }
  | { type: 'disconnected'; householdId: number; reason: SseDisconnectReason }
  | { type: 'reconnected'; householdId: number }
  | { type: 'visibility-resume'; householdId: number };

type SseLinkListener = (event: SseLinkEvent) => void;

const sseLinkListeners = new Set<SseLinkListener>();

/** 订阅链路事件（返回退订函数）。store 用它把 SSE 真实状态映射成 UI 三态。 */
export function subscribeSseLinkEvents(listener: SseLinkListener): () => void {
  sseLinkListeners.add(listener);
  return () => {
    sseLinkListeners.delete(listener);
  };
}

/** 广播链路事件（只由 HouseholdEventStream 调用；监听器异常不影响其它监听器与连接本身）。 */
export function publishSseLinkEvent(event: SseLinkEvent): void {
  for (const listener of sseLinkListeners) {
    try {
      listener(event);
    } catch {
      // 监听器（store）出错不能反过来打断 SSE 读取循环
    }
  }
}
