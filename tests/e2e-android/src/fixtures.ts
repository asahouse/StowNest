/**
 * Playwright fixtures：把「CDP 连真机壳 WebView」封装成标准 page fixture。
 *
 * 关键点：
 * - `chromium.connectOverCDP` 连的是 `adb forward` 过来的 WebView devtools socket，
 *   不是本地浏览器，所以**不能**用默认的 `page` fixture（会另起一个桌面 chromium）；
 * - 页面源是 `https://localhost`（Capacitor），API 走宿主机 8443 的自签 TLS 反代，
 *   必须在每个 CDP session 上 `Security.setIgnoreCertificateErrors`，否则子资源全部证书错误。
 */
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page, test as base } from '@playwright/test';

import { BottomSheetPage } from '../../e2e/pages/BottomSheetPage';
import { SpaceShellPage } from '../../e2e/pages/SpaceShellPage';
import { BackendApi } from './api';
import { DeviceController } from './device';
import { ensureApiProxy } from './proxy';
import { CDP_PORT, EVIDENCE_DIR } from './env';

export interface UiSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  cdp: CDPSession;
  shell: SpaceShellPage;
  sheet: BottomSheetPage;
  /** 失败三件套之三：CDP 侧截图。 */
  screenshot: (name: string) => Promise<string>;
}

interface Fixtures {
  device: DeviceController;
  api: BackendApi;
  ui: UiSession;
}

export async function attach(port = CDP_PORT): Promise<UiSession> {
  // App 重启 / 渲染进程重建都会换 `webview_devtools_remote_<pid>`，旧的 adb forward 会指向死 socket，
  // 表现为 connectOverCDP 卡满 30s 超时。这里每次 attach 前按当前 pid 重建 forward（幂等），
  // 并在「App 正在重启、socket 还没出现」时最多重试 3 次（每次 3s，不无限重试）。
  let browser: Browser | null = null;
  let lastError = '';
  for (let attempt = 1; attempt <= 3 && !browser; attempt += 1) {
    try {
      const dev = new DeviceController();
      if (dev.pid() === 0) {
        // 进程被杀（系统内存回收等）时先拉起 App，否则永远等不到 webview_devtools socket
        console.log('[fixtures] App 进程不在，先拉起 MainActivity');
        await dev.startApp();
      }
      dev.ensureAppForeground();
      dev.removeForwards();
      dev.forwardDevtools(port);
      // Playwright 1.65 在 connectOverCDP 时默认会给 WebView 下发 Browser.setDownloadBehavior，
      // 而 Android WebView 的 devtools 不支持 browser 级上下文管理（报
      // `Browser context management is not supported`）。`noDefaults: true` 跳过这组默认覆盖
      // （下载/font/focus/media emulation），对端侧用例没有影响。
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true });
    } catch (err) {
      lastError = (err as Error).message.split('\n')[0];
      console.log(`[fixtures] attach 第 ${attempt} 次失败：${lastError}`);
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
  }
  if (!browser) {
    throw new Error(`无法接管 WebView（重试 3 次后仍失败）：${lastError}`);
  }
  const context = browser.contexts()[0];
  if (!context) throw new Error('CDP 连接成功但没有 context：WebView 还没加载页面？');
  let page = context.pages()[0];
  if (!page) {
    page = await context.waitForEvent('page', { timeout: 15_000 });
  }
  const cdp = await context.newCDPSession(page);
  await cdp.send('Security.enable');
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true });
  return {
    browser,
    context,
    page,
    cdp,
    shell: new SpaceShellPage(page),
    sheet: new BottomSheetPage(page),
    screenshot: async (name: string) => {
      const path = `${EVIDENCE_DIR}/${name}.png`;
      try {
        // 系统弹窗/设置页一旦抢到前台，WebView 停止合成，CDP 截图会一直挂到用例超时。
        await page.screenshot({ path, fullPage: false, timeout: 10_000 });
        return path;
      } catch (err) {
        console.log(`[fixtures] page.screenshot 失败，回退设备 screencap：${(err as Error).message.split('\n')[0]}`);
        try {
          return new DeviceController().screencap(name);
        } catch (fallbackErr) {
          console.log(`[fixtures] screencap 也失败：${(fallbackErr as Error).message}`);
          return '';
        }
      }
    }
  };
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  device: async ({}, use) => {
    const device = new DeviceController();
    await use(device);
  },
  // eslint-disable-next-line no-empty-pattern
  api: async ({}, use) => {
    await use(new BackendApi());
  },
  // eslint-disable-next-line no-empty-pattern
  ui: async ({}, use) => {
    // 端侧所有请求都经宿主机 8443 的自签 TLS 反代；先确保它在，否则全矩阵假失败
    await ensureApiProxy();
    const session = await attach();
    await use(session);
    // 刻意**不**调用 `session.browser.close()`：对 CDP 连上来的 WebView，
    // close() 会把渲染进程一起干掉（页面 target 消失），下一个用例 attach 到临死的 target 上，
    // 表现为 “Target page, context or browser has been closed”（层 2 实测踩过）。
    // worker 退出时连接自然释放。
  }
});

export { expect } from '@playwright/test';
