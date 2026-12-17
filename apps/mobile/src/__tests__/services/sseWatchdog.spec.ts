import { describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/services/apiClient';
import {
  BoundedSseEventKeySet,
  SSE_DUPLICATE_MAX_ENTRIES,
  SSE_DUPLICATE_WINDOW_MS,
  SSE_RECONNECT_BACKOFF_MS,
  SSE_WATCHDOG_TIMEOUT_MS,
  backoffDelayForAttempt,
  businessEventKey,
  shouldClose,
  subscribeSseLinkEvents
} from '@/services/sseWatchdog';

describe('sseWatchdog / shouldClose', () => {
  const TIMEOUT = 45_000;

  it('刚好等于阈值时不判死（压线不算超时，避免抖动误杀）', () => {
    expect(shouldClose(1_000, 1_000 + TIMEOUT, TIMEOUT)).toBe(false);
  });

  it('超过阈值 1ms 才判死', () => {
    expect(shouldClose(1_000, 1_000 + TIMEOUT + 1, TIMEOUT)).toBe(true);
  });

  it('从未收到任何字节（lastByteAt=0）时按 now - 0 判定', () => {
    expect(shouldClose(0, TIMEOUT, TIMEOUT)).toBe(false);
    expect(shouldClose(0, TIMEOUT + 1, TIMEOUT)).toBe(true);
  });

  it('压钟值同样按同一套边界判定（3000ms 阈值）', () => {
    expect(shouldClose(5_000, 8_000, 3_000)).toBe(false);
    expect(shouldClose(5_000, 8_001, 3_000)).toBe(true);
  });
});

describe('sseWatchdog / 默认值守卫', () => {
  it('未注入 VITE_SSE_WATCHDOG_MS 时看门狗默认 45000ms（= 心跳 25s × 1.8）', () => {
    expect(SSE_WATCHDOG_TIMEOUT_MS).toBe(45_000);
  });

  it('退避序列为 1s→2s→4s→8s→16s→30s 并封顶在 30s', () => {
    expect([...SSE_RECONNECT_BACKOFF_MS]).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000]);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 20].map(backoffDelayForAttempt)).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000, 30_000
    ]);
    // 负数/NaN 等异常输入回落到第一档，不产生 0ms 的「狂喷重连」
    expect(backoffDelayForAttempt(-3)).toBe(1_000);
    expect(backoffDelayForAttempt(Number.NaN)).toBe(1_000);
  });
});

describe('sseWatchdog / BoundedSseEventKeySet', () => {
  it('窗口内同一键第二次登记判为重复', () => {
    const seen = new BoundedSseEventKeySet();
    expect(seen.register('1001|12|妈妈', 0)).toBe(true);
    expect(seen.register('1001|12|妈妈', 1)).toBe(false);
  });

  it('超过 10 分钟窗口后同一键可再次登记（不被永久吞掉）', () => {
    const seen = new BoundedSseEventKeySet();
    expect(seen.register('1001|12|妈妈', 0)).toBe(true);
    expect(seen.register('1001|12|妈妈', SSE_DUPLICATE_WINDOW_MS)).toBe(false);
    expect(seen.register('1001|12|妈妈', SSE_DUPLICATE_WINDOW_MS + 1)).toBe(true);
  });

  it('灌 300 条后集合有界（≤200 条，FIFO 淘汰最老）', () => {
    const seen = new BoundedSseEventKeySet();
    for (let i = 0; i < 300; i += 1) {
      expect(seen.register(`1001|${i}|妈妈`, i)).toBe(true);
    }
    expect(seen.size).toBeLessThanOrEqual(SSE_DUPLICATE_MAX_ENTRIES);
    expect(seen.size).toBe(SSE_DUPLICATE_MAX_ENTRIES);
    // 最老的键已被淘汰：同一键重新登记会被当作新事件（有界集合的代价，被注释在实现里）
    expect(seen.register('1001|0|妈妈', 301)).toBe(true);
    // 最新的键仍在窗口内：仍是重复
    expect(seen.register('1001|299|妈妈', 301)).toBe(false);
    expect(seen.size).toBeLessThanOrEqual(SSE_DUPLICATE_MAX_ENTRIES);
  });

  it('按时间窗口清理后集合同样有界', () => {
    const seen = new BoundedSseEventKeySet();
    for (let i = 0; i < 50; i += 1) seen.register(`k${i}`, i);
    expect(seen.size).toBe(50);
    // 一次性推进两个窗口：下一次登记会把全部过期键清掉
    seen.register('fresh', SSE_DUPLICATE_WINDOW_MS * 2);
    expect(seen.size).toBe(1);
  });
});

describe('sseWatchdog / businessEventKey', () => {
  it('键为 (householdId, snapshotVersion, actorName)', () => {
    expect(businessEventKey(1001, { snapshotVersion: 13, actorName: '妈妈' })).toBe('1001|13|妈妈');
    expect(businessEventKey(1002, { snapshotVersion: '14', actorName: '爸爸' })).toBe('1002|14|爸爸');
  });

  it('缺少 snapshotVersion 时返回 null（无法判定同一事件，宁可不合并）', () => {
    expect(businessEventKey(1001, { actorName: '妈妈' })).toBeNull();
    expect(businessEventKey(1001, {})).toBeNull();
  });

  it('actorName 缺失时仍可用（空串占位）', () => {
    expect(businessEventKey(1001, { snapshotVersion: 3 })).toBe('1001|3|');
  });
});

describe('apiClient / retryHouseholdEventsNow live recovery', () => {
  it('re-arms awaitingRecovery when stream is still live so the next heartbeat emits reconnected', async () => {
    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
        controller.enqueue(encoder.encode('event: connected\ndata: {"householdId":1001,"heartbeatMs":25000}\n\n'));
      }
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' }
      })
    );

    const events: string[] = [];
    const unsubEvents = subscribeSseLinkEvents((ev) => {
      events.push(`${ev.type}:${ev.householdId}`);
    });
    const stopStream = apiClient.subscribeHouseholdEvents(1001, () => undefined);

    try {
      await vi.waitFor(() => {
        expect(events).toContain('config:1001');
      });

      // 流本身仍然活着（未断开/未 scheduleReconnect），此时调用 retryHouseholdEventsNow 必须重设恢复态
      apiClient.retryHouseholdEventsNow(1001);
      streamController!.enqueue(encoder.encode('event: heartbeat\ndata: {"ts":1}\n\n'));

      await vi.waitFor(() => {
        expect(events).toContain('reconnected:1001');
      });
    } finally {
      stopStream();
      unsubEvents();
      fetchSpy.mockRestore();
    }
  });
});
