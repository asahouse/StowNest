import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import { MockSseBackend } from '../support/mockSseBackend';

/**
 * PKG-01 起语义变更：/api/v1/health 失败 **不再静默回落 mock**，
 * 而是先进入显式错误态（可重试 + 开发态“进入演示模式”按钮），
 * 用户显式选择演示模式后才使用本地 mock 数据。
 */
test.describe('Offline Backend Fallback to Local Mock Mode', () => {
  test('shows an explicit retryable error state when /api/v1/health fails, then keeps 3D + CRUD usable in explicit demo mode with zero console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      // 本剧本有意 abort /api/v1/health 以模拟后端离线，浏览器必然记录一条 net::ERR_FAILED，
      // 它属于预期噪声而非应用报错，按请求 URL 精确过滤。
      const url = msg.location()?.url ?? '';
      if (url.includes('/api/v1/health')) return;
      errors.push(`console.error: ${msg.text()}`);
    });

    await page.route('**/api/v1/health', (route) => route.abort('failed'));

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await shell.gotoHome();
    await shell.dismissSplash();

    // 1) 显式错误态：提示 + 重试 + 演示模式入口，绝不自动 mock
    await expect(shell.bootErrorPanel).toBeVisible();
    await expect(page.getByTestId('boot-error-message')).toContainText('无法连接服务端');
    await expect(page.getByTestId('boot-retry-btn')).toBeVisible();
    await expect(shell.enterDemoModeBtn).toBeVisible();
    await expect(shell.authPanel).toBeHidden();

    // 2) 用户显式选择演示模式后，才进入本地 mock 主界面
    await shell.enterDemoModeBtn.click();
    await expect(shell.canvas).toBeVisible();

    // Verify Family tab shows offline/mock status indicator
    await sheet.tab('family').click();
    await expect(sheet.sheet).toContainText(/本地 Mock|离线/);

    // Switch back to Space, switch room, focus furniture, toggle X-Ray
    await sheet.tab('space').click();
    await shell.switchRoom('living', '客厅');
    await shell.xrayToggleBtn.click();
    await shell.waitForViewportIdle();
    await expect(shell.canvas).toBeVisible();

    // Add offline item via modal
    // 注：此处不填写「距过期天数」——该路径存在 QA-BUG-020（见 06-qa-bug-020 回归守卫剧本）
    await sheet.openPhotoScanModal();
    await sheet.itemNameInput.fill('离线测试护手霜');
    await sheet.submitItemBtn.click();
    await expect(sheet.photoScanModal).toBeHidden();

    // Verify new item appears and take/return works offline
    await expect(sheet.sheet).toContainText('离线测试护手霜');
    await sheet.itemTakeBtn('new', '离线测试护手霜').click();
    await expect(sheet.itemTakeBtn('new', '离线测试护手霜')).toContainText('放回');

    expect(errors).toEqual([]);
  });
});

/**
 * ================= #21 会话中途断网：离线横幅 + 看门狗 + 指数退避重连 =================
 *
 * 三块被测能力：
 * 1. **断流判定**：连接被掐（`error`）/ 半个字节都没有（`watchdog`）/ 浏览器离线（`offline`）三态驱动横幅；
 * 2. **不误判**：只挡业务事件、心跳照常时必须保持在线（阴性对照）；心跳持续到达时永不 close（静默长跑）；
 * 3. **恢复后对账**：`snapshotVersion` 单调比较（remote > local 才 refresh，否则 skip）+ 同一事件重复投递不二次应用。
 *
 * 压钟（clock compression）：本 describe 的用例走**压钟 Vite 实例**（默认 5174），
 * 启动时注入 `VITE_SSE_WATCHDOG_MS=3000`，并由 `VITE_API_BASE_URL` 指向下面的
 * `MockSseBackend`（默认 8123），由用例把心跳压到 1000ms —— 于是本应 45s 才判死的路径 3~8s 就能跑完。
 * 「默认值守卫」用例则回到默认实例（5173 + 真实后端），断言不注入 env 时心跳 25000ms / 看门狗 45000ms。
 */
const COMPRESSED_BASE_URL = process.env.STOWNEST_E2E_COMPRESSED_URL ?? 'http://127.0.0.1:5174';
const MOCK_ORIGIN = process.env.STOWNEST_E2E_MOCK_ORIGIN ?? 'http://127.0.0.1:8123';
const COMPRESSED_HEARTBEAT_MS = 1000;
const COMPRESSED_WATCHDOG_MS = 3000;
/** GitHub Actions 把 CI 置为字符串 'true'；本地跑时常常是未设或 'false'，两者不能混为一谈 */
const IS_CI = (process.env.CI ?? '').toLowerCase() === 'true' || process.env.CI === '1';
/** 看门狗最长一次判死的上界：timeout 3000ms + 巡检间隔 5000ms，再留一个心跳周期余量 */
const WATCHDOG_DEADLINE_MS = 20_000;

interface OpenSession {
  context: BrowserContext;
  page: Page;
  shell: SpaceShellPage;
  sheet: BottomSheetPage;
  logs: string[];
  close(): Promise<void>;
}

/** 收敛「等待某条控制台日志出现」：失败时把最近 40 行日志贴进断言信息，避免只看到超时 */
async function waitForLog(logs: string[], needle: string, timeoutMs = 20_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = logs.find((line) => line.includes(needle));
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(
    `未等到控制台日志「${needle}」（${timeoutMs}ms）。最近日志：\n${logs.slice(-40).join('\n')}`
  );
}

function countLogs(logs: string[], needle: string): number {
  return logs.filter((line) => line.includes(needle)).length;
}

test.describe('SSE mid-session loss, watchdog and reconnect (compressed clock)', () => {
  const port = Number(new URL(MOCK_ORIGIN).port);
  let backend: MockSseBackend;

  test.describe.configure({ timeout: 120_000 });

  test.beforeAll(async () => {
    backend = new MockSseBackend({ port });
    await backend.start();
  });

  test.afterAll(async () => {
    await backend.stop();
  });

  test.beforeEach(() => {
    backend.reset();
  });

  // 压钟剧本自己建 context（固定 390x844），与 Playwright project 无关：
  // 只跑一档视口，否则同一套网络状态时机要重复跑 5 遍（CI 时长白花 4 倍）。
  test.beforeEach(({}, testInfo) => {
    test.skip(
      testInfo.project.name !== 'android-compact',
      '压钟 SSE 剧本与视口无关，只在 android-compact 一档执行'
    );
  });

  /** 进站到「已登录 + SSE 已 open」的稳定在线态（压钟实例 + 可编程后端） */
  async function openCompressedSession(browser: Browser): Promise<OpenSession> {
    const context = await browser.newContext({
      baseURL: COMPRESSED_BASE_URL,
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true
    });
    await context.addInitScript(() => {
      window.localStorage.setItem('stownest_token', 'e2e-token');
    });
    const page = await context.newPage();
    const logs: string[] = [];
    page.on('console', (msg) => logs.push(msg.text()));
    page.on('pageerror', (err) => logs.push(`pageerror: ${err.message}`));

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await page.goto('/');
    await shell.dismissSplash();
    await expect(sheet.sheet).toBeVisible({ timeout: 20_000 });
    await waitForLog(logs, '[sse] open', 20_000);

    return {
      context,
      page,
      shell,
      sheet,
      logs,
      close: () => context.close()
    };
  }

  function banner(page: Page) {
    return page.getByTestId('offline-banner');
  }

  test('会话中途断流：<3s 出现横幅，恢复后自动重连并消失', async ({ browser }) => {
    const session = await openCompressedSession(browser);
    try {
      const { page, logs } = session;
      await expect(banner(page)).toBeHidden();
      expect(backend.connectCount).toBe(1);

      // 会话中途断流：掐掉既有连接，并让后续建连直接失败
      backend.setMode('abort', { dropExisting: true });
      const droppedAt = Date.now();
      await expect(banner(page)).toBeVisible({ timeout: 3000 });
      const bannerLatencyMs = Date.now() - droppedAt;
      await expect(banner(page)).toHaveAttribute('data-state', 'reconnecting');
      console.log(`[sse-e2e] 断流→横幅时延 ${bannerLatencyMs}ms（阈值 <3000ms）`);
      expect(bannerLatencyMs).toBeLessThan(3000);
      await waitForLog(logs, '[sse] disconnected reason=error', 5000);

      // 网络回来：等退避到点后的自动重连，横幅随首个心跳消失
      backend.setMode('stream');
      await expect(banner(page)).toBeHidden({ timeout: 20_000 });
      await waitForLog(logs, '[sse] reconnected', 20_000);
      await waitForLog(logs, '[sse] backoff reset to 1s', 20_000);
      // 轮询而不是立即读：重连是退避 1s 之后才真正建连的，断言的落点必须等它发生
      await expect.poll(() => backend.connectCount, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    } finally {
      await session.close();
    }
  });

  test('半死 (a)：SSE 响应被挂起（连心跳一起挡、不 flush 不 abort）→ 看门狗判死 + 退避 + 横幅', async ({ browser }) => {
    // 建连即挂起：客户端能拿到 200 响应头，但一个字节都等不到（既无 connected 也无心跳）
    backend.setMode('hang');
    const session = await openCompressedSession(browser);
    try {
      const { page, logs } = session;

      await expect(banner(page)).toBeVisible({ timeout: WATCHDOG_DEADLINE_MS });
      await expect(banner(page)).toHaveAttribute('data-state', 'reconnecting');
      await waitForLog(logs, '[sse] disconnected reason=watchdog', WATCHDOG_DEADLINE_MS);
      // 退避序列起点 1s，第二次 2s（有界重连，不是死循环猛冲）
      await waitForLog(logs, '[sse] reconnect in 1000ms attempt=1', 5000);
      // 「已经排了重连」到「重连真的发出」之间隔着 1s 退避：这里必须轮询等待，
      // 否则在慢机器（CI）上会读到还没发生重连的旧计数（本用例首轮就是这么假红的）。
      await expect.poll(() => backend.connectCount, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
      const ageLogLine = logs.find((line) => line.includes('[sse] watchdog timeout'));
      expect(ageLogLine, `watchdog 必须打印判死时的字节龄：${logs.slice(-20).join('\n')}`).toBeTruthy();

      backend.setMode('stream');
      await expect(banner(page)).toBeHidden({ timeout: 20_000 });
      await waitForLog(logs, '[sse] reconnected', 20_000);
    } finally {
      await session.close();
    }
  });

  test('半死 (b)：连接活着但心跳停了 → 同样被看门狗判死并重连', async ({ browser }) => {
    backend.setMode('silent');
    const session = await openCompressedSession(browser);
    try {
      const { page, logs } = session;
      // 握手事件（connected）已到，心跳始终不到
      await waitForLog(logs, '[sse] config', 10_000);
      await expect(banner(page)).toBeVisible({ timeout: WATCHDOG_DEADLINE_MS });
      await waitForLog(logs, '[sse] disconnected reason=watchdog', WATCHDOG_DEADLINE_MS);

      backend.setMode('stream');
      await expect(banner(page)).toBeHidden({ timeout: 20_000 });
      await waitForLog(logs, '[sse] reconnected', 20_000);
    } finally {
      await session.close();
    }
  });

  test('阴性对照 + 静默长跑：只挡业务事件、心跳照常 → 10 个心跳周期保持在线、不出横幅、不重连', async ({ browser }) => {
    backend.blockBusinessEvents = true;
    const session = await openCompressedSession(browser);
    try {
      const { page, logs } = session;
      // 静默跑满 10 个心跳周期（压钟 1000ms × 10）
      await waitForLog(logs, '[sse] heartbeat age=', 5_000);
      const deadline = Date.now() + COMPRESSED_HEARTBEAT_MS * 10 + 5_000;
      while (Date.now() < deadline) {
        if (countLogs(logs, '[sse] heartbeat age=') >= 10) break;
        await page.waitForTimeout(100);
      }
      const heartbeatCount = countLogs(logs, '[sse] heartbeat age=');
      console.log(`[sse-e2e] 静默长跑收到心跳 ${heartbeatCount} 个（要求 ≥10）`);
      expect(heartbeatCount).toBeGreaterThanOrEqual(10);
      await expect(banner(page)).toBeHidden();
      expect(countLogs(logs, '[sse] reconnect in')).toBe(0);
      expect(countLogs(logs, '[sse] disconnected')).toBe(0);
      expect(backend.connectCount).toBe(1);
    } finally {
      await session.close();
    }
  });

  test('压钟自证：注入的 heartbeat=1000ms / watchdog=3000ms 必须等于实际生效值', async ({ browser }) => {
    const session = await openCompressedSession(browser);
    try {
      const { logs } = session;
      const configLine = await waitForLog(logs, '[sse] config', 10_000);
      console.log(`[sse-e2e] 压钟自证：${configLine}`);
      expect(configLine).toContain(`heartbeat=${COMPRESSED_HEARTBEAT_MS}ms`);
      expect(configLine).toContain(`watchdog=${COMPRESSED_WATCHDOG_MS}ms`);
    } finally {
      await session.close();
    }
  });

  test('对账两段 ①②：断流期间他端改物品 → 恢复后按 snapshotVersion 对账；恢复后再改一次 → 实时同步', async ({ browser }) => {
    const session = await openCompressedSession(browser);
    try {
      const { page, logs, sheet } = session;
      const localBefore = 12;

      // ① 断流期间另一路客户端改物品（版本 12 → 13）
      backend.setMode('abort', { dropExisting: true });
      await expect(banner(page)).toBeVisible({ timeout: 3000 });
      const changed = backend.applyItemChange('断网期间新增的护手霜');
      expect(changed.snapshotVersion).toBe(localBefore + 1);

      // 恢复 → 重连 → 对账（remote 13 > local 12 → refresh）
      backend.setMode('stream');
      await expect(banner(page)).toBeHidden({ timeout: 20_000 });
      const refreshLine = await waitForLog(logs, 'snapshotVersion local=12 remote=13', 20_000);
      console.log(`[sse-e2e] 对账①（refresh 分支）：${refreshLine}`);
      expect(refreshLine).toContain('→ refresh');
      await sheet.tab('inventory').click();
      await expect(page.getByTestId(`item-row-${changed.itemId}`)).toBeVisible({ timeout: 10_000 });

      // ① 再验 skip 分支：断开 → 重连但远端版本没有前进 → 必须 skip（不重复整快照覆盖）
      const snapshotRequestsBeforeSkip = backend.snapshotRequestCount;
      const versionNow = backend.snapshotVersion;
      backend.setMode('abort', { dropExisting: true });
      await expect(banner(page)).toBeVisible({ timeout: 3000 });
      backend.setMode('stream');
      await expect(banner(page)).toBeHidden({ timeout: 20_000 });
      const skipLine = await waitForLog(
        logs,
        `snapshotVersion local=${versionNow} remote=${versionNow}`,
        20_000
      );
      console.log(`[sse-e2e] 对账①（skip 分支）：${skipLine}`);
      expect(skipLine).toContain('→ skip');
      expect(backend.snapshotRequestCount).toBeGreaterThan(snapshotRequestsBeforeSkip);

      // ② 恢复后再改一次：收到 item-changed 并同步到 UI
      const second = backend.applyItemChange('恢复后新增的棉签');
      backend.pushBusinessEvent('item-changed', {
        householdId: backend.householdId,
        snapshotVersion: second.snapshotVersion,
        actorName: '妈妈',
        summary: '妈妈新增了「恢复后新增的棉签」'
      });
      await waitForLog(logs, '[sse] business events=', 10_000);
      await expect(page.getByTestId(`item-row-${second.itemId}`)).toBeVisible({ timeout: 15_000 });
    } finally {
      await session.close();
    }
  });

  test('不重复应用：同一事件重复投递不得二次 refresh / 二次 toast', async ({ browser }) => {
    const session = await openCompressedSession(browser);
    try {
      const { page, logs } = session;
      const change = backend.applyItemChange('去重验证物品');
      const payload = {
        householdId: backend.householdId,
        snapshotVersion: change.snapshotVersion,
        actorName: '妈妈',
        summary: '妈妈新增了「去重验证物品」'
      };
      const before = backend.snapshotRequestCount;

      backend.pushBusinessEvent('item-changed', payload);
      await waitForLog(logs, 'duplicate event skipped', 15_000).catch(() => undefined);
      // 首投：一次 refresh
      await expect
        .poll(() => backend.snapshotRequestCount - before, { timeout: 15_000 })
        .toBe(1);
      const toastCountAfterFirst = countLogs(logs, '[store] toast');

      // 重复投递同一条（同 householdId + snapshotVersion + actorName）
      backend.pushBusinessEvent('item-changed', payload);
      backend.pushBusinessEvent('item-changed', payload);
      await waitForLog(logs, 'duplicate event skipped', 15_000);
      await page.waitForTimeout(1500);

      // 仍只有一次 refresh，且不再弹 toast
      expect(backend.snapshotRequestCount - before).toBe(1);
      expect(countLogs(logs, 'duplicate event skipped')).toBeGreaterThanOrEqual(2);
      expect(countLogs(logs, '[store] toast')).toBe(toastCountAfterFirst);
    } finally {
      await session.close();
    }
  });

  test('默认值守卫：不注入 env 时 heartbeat=25000ms、watchdog=45000ms（默认实例 + 真实后端）', async ({ browser, request }) => {
    const defaultBaseURL = process.env.STOWNEST_E2E_URL ?? 'http://localhost:5173';
    const healthOk = await request
      .get(`${defaultBaseURL}/api/v1/health`)
      .then((res) => res.ok())
      .catch(() => false);
    if (!healthOk) {
      // CI 必须跑到（e2e job 里后端与 5173 常驻）；本地仅在后端起不来时跳过，并明确打印原因
      expect(
        IS_CI,
        'CI 下默认实例 + 真实后端不可达：默认值守卫不允许被跳过'
      ).toBe(false);
      test.skip(true, '默认实例/真实后端不可达，本地跳过默认值守卫');
    }

    const context = await browser.newContext({
      baseURL: defaultBaseURL,
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true
    });
    try {
      const page = await context.newPage();
      const logs: string[] = [];
      page.on('console', (msg) => logs.push(msg.text()));

      const shell = new SpaceShellPage(page);
      await page.goto('/');
      await shell.dismissSplash();
      await shell.dismissSplashIfVisible();

      const configLine = await waitForLog(logs, '[sse] config', 30_000);
      console.log(`[sse-e2e] 默认值守卫：${configLine}`);
      expect(configLine).toContain('heartbeat=25000ms');
      expect(configLine).toContain('watchdog=45000ms');
    } finally {
      await context.close();
    }
  });
});
