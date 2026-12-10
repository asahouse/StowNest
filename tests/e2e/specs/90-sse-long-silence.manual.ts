import { expect, test, type Page } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import { MockSseBackend } from '../support/mockSseBackend';

/**
 * 真实尺度（**不压钟**）的 SSE 长时验证 —— 发布门禁（`sse-long-silence.yml`），不进 PR 门禁。
 *
 * 两个阶段，缺一不可（对应 Issue #21 的验收点）：
 *
 * **阶段 A · Mock 故障注入**（`MockSseBackend`，端口 8123）：压钟做不到的时间维度编排都放这里，
 * 1. 静默长跑：3 分钟（≈7 个心跳周期）不重连、不出横幅；
 * 2. 断流判死：挂起 SSE（连心跳一起挡）→ 1 分钟内必须被看门狗判死并亮横幅；
 * 3. 恢复：退避回落到 1s、横幅消失、自动重连成功；
 * 4. App 切后台 60s 再回前台：先「重连中」再回在线，不得误报离线。
 *
 * **阶段 B · 真实后端**（真实 jar + 真实 Postgres/Redis，端口 8080）：证明 Mock 之外的另一个世界也成立，
 * 1. 客户端 `[sse] config` 必须是 `heartbeat=25000ms watchdog=45000ms`（未注入任何压缩时钟）；
 * 2. 服务端 `actuator/prometheus` 的 `stownest_sse_connections` 必须是 1（服务端侧真实连接数）；
 * 3. 静默 ≥60s（≥2 个真实 25s 心跳周期）零重连、零断线、横幅不出现、连接数保持 1。
 *
 * 服务端**启动日志**的 `heartbeat=25000ms` 由 workflow 在起后端那一步 grep 断言（本文件只断言
 * 客户端观测值与服务端连接数，三者互证）。
 *
 * 默认超时值保持产品默认：服务端心跳 25s、客户端看门狗 45000ms（不注入 VITE_SSE_WATCHDOG_MS）。
 */
const BASE_URL = process.env.STOWNEST_E2E_LONG_SILENCE_URL ?? 'http://127.0.0.1:5175';
const MOCK_ORIGIN = process.env.STOWNEST_E2E_MOCK_ORIGIN ?? 'http://127.0.0.1:8123';
/** 阶段 B：真实后端前面的 Vite 实例（CI 里走默认 /api 代理 → 127.0.0.1:8080） */
const REAL_BASE_URL = process.env.STOWNEST_E2E_REAL_URL ?? 'http://127.0.0.1:5176';
/** 阶段 B：真实后端的 Prometheus 端点（stownest_sse_connections 在这里） */
const REAL_ACTUATOR_URL =
  process.env.STOWNEST_ACTUATOR_URL ?? 'http://127.0.0.1:8080/actuator/prometheus';
const REAL_HEARTBEAT_MS = 25000;
const REAL_WATCHDOG_MS = 45000;
/** 3 分钟静默窗口（**没有**跳过开关：本剧本是发布门禁，任何缩短都不允许产出白的发布证据） */
const SILENCE_WINDOW_MS = 180_000;
/** 阶段 B 的真实后端静默窗口：≥60s（覆盖 2 个以上真实 25s 心跳周期） */
const REAL_BACKEND_SILENCE_MS = Number(process.env.STOWNEST_REAL_SILENCE_MS ?? 65_000);

interface ConsoleLogs {
  lines: string[];
}

function countOccurrences(logs: string[], needle: string): number {
  return logs.filter((line) => line.includes(needle)).length;
}

/**
 * 记录横幅状态轨迹（用于断言「先重连中再回在线、全程不出现离线」）。
 * 注意：不能用 `locator.evaluate()`——它对未挂载元素会**自动等待**到用例超时（本剧本就踩到过 15 分钟卡死），
 * 这里直接读 document，无自动等待、无元素时返回 null。
 */
async function readBannerState(page: Page): Promise<string | null> {
  return page
    .evaluate(
      () => document.querySelector('[data-testid="offline-banner"]')?.getAttribute('data-state') ?? null
    )
    .catch(() => null);
}

async function waitForLog(logs: string[], needle: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = logs.find((line) => line.includes(needle));
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `未等到控制台日志「${needle}」（${timeoutMs}ms）。最近日志：\n${logs.slice(-30).join('\n')}`
  );
}

test.describe('SSE long silence @ real timings (25s heartbeat / 45s watchdog)', () => {
  test.describe.configure({ timeout: 900_000 });

  test('3 分钟静默不重连 → 断流 1 分钟内判死 → 恢复后 1s 退避重置 → 后台 60s 回前台不误报离线', async ({
    browser
  }) => {
    const backend = new MockSseBackend({ port: Number(new URL(MOCK_ORIGIN).port) });
    // 真实尺度：心跳 25s，全程不注入 VITE_SSE_WATCHDOG_MS（客户端看门狗 = 默认 45000ms）
    backend.heartbeatMs = REAL_HEARTBEAT_MS;
    await backend.start();

    const context = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true
    });
    await context.addInitScript(() => {
      window.localStorage.setItem('stownest_token', 'e2e-token');
      // 用可写开关模拟「App 切后台」：document.hidden 只读，故用 getter 覆盖 + 手动派发 visibilitychange
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => Boolean((window as unknown as { __FORCE_HIDDEN__?: boolean }).__FORCE_HIDDEN__)
      });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () =>
          (window as unknown as { __FORCE_HIDDEN__?: boolean }).__FORCE_HIDDEN__
            ? 'hidden'
            : 'visible'
      });
    });

    const page = await context.newPage();
    const logs: ConsoleLogs = { lines: [] };
    page.on('console', (msg) => logs.lines.push(msg.text()));
    page.on('pageerror', (err) => logs.lines.push(`pageerror: ${err.message}`));

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);

    try {
      await page.goto('/');
      await shell.dismissSplash();
      await expect(sheet.sheet).toBeVisible({ timeout: 30_000 });

      const configLine = await waitForLog(logs.lines, '[sse] config', 30_000);
      console.log(`[long-silence] 真实尺度配置自证：${configLine}`);
      expect(configLine).toContain(`heartbeat=${REAL_HEARTBEAT_MS}ms`);
      expect(configLine).toContain(`watchdog=${REAL_WATCHDOG_MS}ms`);

      // ---------------- 1) 静默 3 分钟：不允许任何重连 / 横幅 ----------------
      const requiredHeartbeats = Math.floor(SILENCE_WINDOW_MS / REAL_HEARTBEAT_MS) - 1;
      const silenceStartedAt = Date.now();
      await page.waitForTimeout(SILENCE_WINDOW_MS);
      const heartbeats = countOccurrences(logs.lines, '[sse] heartbeat age=');
      const reconnects = countOccurrences(logs.lines, '[sse] reconnect in');
      const disconnects = countOccurrences(logs.lines, '[sse] disconnected');
      console.log(
        `[long-silence] 静默 ${Math.round((Date.now() - silenceStartedAt) / 1000)}s：` +
          `心跳 ${heartbeats} 个、重连 ${reconnects} 次、断线 ${disconnects} 次、连接数 ${backend.connectCount}`
      );
      expect(heartbeats).toBeGreaterThanOrEqual(requiredHeartbeats);
      expect(reconnects).toBe(0);
      expect(disconnects).toBe(0);
      expect(backend.connectCount).toBe(1);
      await expect(page.getByTestId('offline-banner')).toBeHidden();

      // ---------------- 2) 断流（连心跳一起挡）：1 分钟内必须判死 ----------------
      backend.setMode('hang', { dropExisting: true });
      const deadStartedAt = Date.now();
      await expect(page.getByTestId('offline-banner')).toBeVisible({ timeout: 60_000 });
      const deadLatencyMs = Date.now() - deadStartedAt;
      console.log(`[long-silence] 断流→横幅耗时 ${deadLatencyMs}ms（阈值 ≤60000ms）`);
      expect(deadLatencyMs).toBeLessThan(60_000);
      // 断流后重连到「半个字节都没有」的挂起连接：这一条才是半死场景，
      // 必须由**看门狗**（45s 阈值 + 5s 巡检）而不是 TCP 错误判死。
      const watchdogStartedAt = Date.now();
      await waitForLog(logs.lines, '[sse] disconnected reason=watchdog', 90_000);
      console.log(
        `[long-silence] 半死（挂起、无任何字节）被看门狗判死耗时 ${Date.now() - watchdogStartedAt}ms（阈值 ≤90000ms）`
      );

      // ---------------- 3) 恢复：退避回落到 1s、横幅消失、自动重连 ----------------
      backend.setMode('stream');
      await expect(page.getByTestId('offline-banner')).toBeHidden({ timeout: 60_000 });
      await waitForLog(logs.lines, '[sse] reconnected', 60_000);
      await waitForLog(logs.lines, '[sse] backoff reset to 1s', 60_000);
      console.log(`[long-silence] 恢复后连接数 ${backend.connectCount}、退避已回落 1s`);

      // ---------------- 4) App 切后台 60s 再回前台：先重连中、再回在线、不误报离线 ----------------
      await page.evaluate(() => {
        (window as unknown as { __FORCE_HIDDEN__?: boolean }).__FORCE_HIDDEN__ = true;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForTimeout(60_000);
      await page.evaluate(() => {
        (window as unknown as { __FORCE_HIDDEN__?: boolean }).__FORCE_HIDDEN__ = false;
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('pageshow'));
      });
      await waitForLog(logs.lines, '[sse] foreground', 12_000);
      // 「先重连中」的确定性证据：回前台先置 reconnecting，再由 /health + 首个心跳定态
      await waitForLog(logs.lines, '[store] backendMode=reconnecting (foreground resume)', 5_000);

      // 记录回前台后 40s 内的横幅轨迹：必须出现过「重连中」，且全程不出现「离线」
      const states: Array<string | null> = [];
      const observeDeadline = Date.now() + 40_000;
      while (Date.now() < observeDeadline) {
        states.push(await readBannerState(page));
        if (await page.getByTestId('offline-banner').isHidden().catch(() => false)) break;
        await page.waitForTimeout(250);
      }
      const nonNull = states.filter((state): state is string => state !== null);
      console.log(
        `[long-silence] 回前台横幅轨迹：${JSON.stringify(nonNull)}（最终 ${
          (await readBannerState(page)) ?? 'hidden'
        }）`
      );
      expect(nonNull).not.toContain('offline');
      expect(nonNull).toContain('reconnecting');
      await expect(page.getByTestId('offline-banner')).toBeHidden({ timeout: 40_000 });
      await waitForLog(logs.lines, '[store] backendMode=online', 40_000);
    } finally {
      await context.close();
      await backend.stop();
    }
  });
});

/**
 * 阶段 B：真实后端（真实 jar + 真实 Postgres/Redis，非 Mock）静默 ≥60s。
 *
 * 与阶段 A 的分工：阶段 A 用 Mock 编排「断流 / 半死 / 后台」这类真实环境难以稳定复现的故障；
 * 阶段 B 证明**在真实服务端上**心跳周期、连接数、零重连同样成立——特别是不允许靠 Mock 的
 * 定时器把「25s 心跳」伪装出来。服务端启动日志里的 `heartbeat=25000ms` 在 workflow 起后端时断言。
 */
test.describe('SSE real backend silence (real jar, 25s heartbeat)', () => {
  test.describe.configure({ timeout: 600_000 });

  test('真实后端静默 ≥60s：客户端口径 25000/45000、服务端连接数恒为 1、零重连零断线', async ({
    browser,
    request
  }) => {
    /** 读服务端 Prometheus 的 SSE 在线连接数（服务端侧真实连接数，不是 Mock 计数） */
    async function readSseGauge(): Promise<number | null> {
      const res = await request.get(REAL_ACTUATOR_URL).catch(() => null);
      if (!res || !res.ok()) return null;
      const text = await res.text();
      const match = text.match(/^stownest_sse_connections(?:\{[^}]*\})?\s+([\d.]+)$/m);
      return match ? Number(match[1]) : null;
    }

    const context = await browser.newContext({
      baseURL: REAL_BASE_URL,
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true
    });
    const page = await context.newPage();
    const logs: ConsoleLogs = { lines: [] };
    page.on('console', (msg) => logs.lines.push(msg.text()));
    page.on('pageerror', (err) => logs.lines.push(`pageerror: ${err.message}`));

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);

    try {
      await page.goto('/');
      await shell.dismissSplash();
      // 真实后端没有预置 token：走 AuthPanel 的 demo 登录（dev profile 的种子账号）
      await shell.dismissSplashIfVisible();
      await expect(sheet.sheet).toBeVisible({ timeout: 60_000 });

      const configLine = await waitForLog(logs.lines, '[sse] config', 60_000);
      console.log(`[long-silence] 真实后端客户端生效值：${configLine}`);
      expect(configLine).toContain(`heartbeat=${REAL_HEARTBEAT_MS}ms`);
      expect(configLine).toContain(`watchdog=${REAL_WATCHDOG_MS}ms`);

      // 服务端侧证据：actuator 里必须真的出现 1 条 SSE 连接（先等它建立）
      await expect.poll(readSseGauge, { timeout: 30_000 }).toBe(1);

      const startedAt = Date.now();
      const firstLineIndex = logs.lines.length;
      await page.waitForTimeout(REAL_BACKEND_SILENCE_MS);
      const windowLines = logs.lines.slice(firstLineIndex);
      const elapsedMs = Date.now() - startedAt;
      const heartbeats = windowLines.filter((line) => line.includes('[sse] heartbeat age=')).length;
      const reconnects = windowLines.filter((line) => line.includes('[sse] reconnect in')).length;
      const disconnects = windowLines.filter((line) => line.includes('[sse] disconnected')).length;
      console.log(
        `[long-silence] 真实后端静默 ${Math.round(elapsedMs / 1000)}s：真实心跳 ${heartbeats} 个` +
          `（25s 周期）、重连 ${reconnects} 次、断线 ${disconnects} 次`
      );
      expect(heartbeats).toBeGreaterThanOrEqual(Math.floor(REAL_BACKEND_SILENCE_MS / REAL_HEARTBEAT_MS));
      expect(reconnects).toBe(0);
      expect(disconnects).toBe(0);
      await expect(page.getByTestId('offline-banner')).toBeHidden();

      const gaugeAfter = await readSseGauge();
      console.log(`[long-silence] 真实后端静默结束时连接数（actuator stownest_sse_connections）= ${gaugeAfter}`);
      expect(gaugeAfter).toBe(1);
    } finally {
      await context.close();
    }
  });
});
