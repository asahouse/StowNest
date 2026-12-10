import { expect, test, type Page } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import { MockSseBackend } from '../support/mockSseBackend';

/**
 * 真实尺度（**不压钟**）的 SSE 长时验证 —— 发布前必跑，不进 PR 门禁。
 *
 * 由 `.github/workflows/sse-long-silence.yml` 手动触发；默认超时值保持产品默认：
 * 服务端心跳 25s（MockSseBackend.heartbeatMs = 25000）、客户端看门狗 45000ms（不注入 VITE_SSE_WATCHDOG_MS）。
 *
 * 覆盖四段（对应 Issue #21 的验收点，压钟 e2e 只能证明逻辑，这一段证明**真实时间尺度**下不自伤）：
 * 1. 静默长跑：3 分钟（≈7 个心跳周期）不重连、不出横幅；
 * 2. 断流判死：挂起 SSE（连心跳一起挡）→ 1 分钟内必须被看门狗判死并亮横幅；
 * 3. 恢复：退避回落到 1s、横幅消失、自动重连成功；
 * 4. App 切后台 60s 再回前台：先「重连中」再回在线，不得误报离线。
 */
const BASE_URL = process.env.STOWNEST_E2E_LONG_SILENCE_URL ?? 'http://127.0.0.1:5175';
const MOCK_ORIGIN = process.env.STOWNEST_E2E_MOCK_ORIGIN ?? 'http://127.0.0.1:8123';
const REAL_HEARTBEAT_MS = 25000;
const REAL_WATCHDOG_MS = 45000;
/** 3 分钟静默窗口 */
const SILENCE_WINDOW_MS = 180_000;
/** 排查用开关：跳过 3 分钟静默（workflow_dispatch 的 skip_silence）；发布前必跑不得勾选 */
const SKIP_SILENCE = process.env.SKIP_SILENCE === 'true';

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
      const silenceWindowMs = SKIP_SILENCE ? 30_000 : SILENCE_WINDOW_MS;
      const requiredHeartbeats = SKIP_SILENCE
        ? 1
        : Math.floor(SILENCE_WINDOW_MS / REAL_HEARTBEAT_MS) - 1;
      if (SKIP_SILENCE) console.log('[long-silence] SKIP_SILENCE=true：静默窗口缩到 30s（仅供排查）');
      const silenceStartedAt = Date.now();
      await page.waitForTimeout(silenceWindowMs);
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
