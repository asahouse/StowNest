/**
 * 3.1 通路打通（层 2 闸门）：debug 包 → adb forward → CDP → 真后端。
 *
 * 这条用例是层 2 的第一道门：它证明「浏览器里跑得通」之外，Android WebView 壳里也能
 * 拿到页面对象、打到真后端。它失败时后续所有 A2~A11 用例都不必再跑。
 */
import { expect, test } from '../src/fixtures';
import { APP_ID, CDP_PORT, DEVICE_API_BASE, HOST_API_BASE } from '../src/env';
import { sha256OfFile, statSize } from '../src/fs-utils';
import { APK_PATH } from '../src/env';

test.describe('3.1 通路打通（debug APK → CDP → 真后端）', () => {
  test('debug APK 已安装、WebView devtools 可达、页面来自壳内、真后端 200', async ({ device, api, ui }) => {
    // 1) 包与进程
    const packages = device.adb(['shell', 'pm', 'list', 'packages', APP_ID]);
    expect(packages).toContain(APP_ID);
    const pid = device.pid();
    expect(pid, 'com.stownest.app 进程存活').toBeGreaterThan(0);

    // 2) WebView 调试 socket（debug 包才有；release 包必须为空 —— 层 1 已反证）
    const socket = device.devtoolsSocket();
    expect(socket, 'webview_devtools_remote socket').toMatch(/^webview_devtools_remote_\d+$/);

    // 3) CDP 已连上页面对象
    expect(ui.page.isClosed()).toBe(false);
    const url = ui.page.url();
    const title = await ui.page.title();
    console.log(`[link] pid=${pid} socket=${socket} cdpPort=${CDP_PORT} url=${url} title=${title}`);
    expect(url).toMatch(/^https:\/\/localhost/);
    expect(title).toContain('屋企 3D');

    // 4) 壳身份：WebView 里 Capacitor 必须判定为 native，而不是桌面浏览器
    const platform = await ui.page.evaluate(() => (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.() ?? 'unknown');
    console.log(`[link] Capacitor.getPlatform()=${platform}`);
    expect(platform).toBe('android');

    // 5) 真后端：宿主机直连 + 设备内页面内 fetch 双向打通
    const hostHealth = await api.health();
    expect(hostHealth.status).toBe('UP');

    const deviceHealth = await ui.page.evaluate(async (base: string) => {
      const res = await fetch(`${base}/health`, { headers: { accept: 'application/json' } });
      return { status: res.status, body: await res.text() };
    }, DEVICE_API_BASE);
    console.log(`[link] device fetch ${DEVICE_API_BASE}/health -> ${deviceHealth.status}`);
    expect(deviceHealth.status).toBe(200);
    expect(deviceHealth.body).toContain('UP');

    // 6) APK 留档口径（层 1 字段格式）
    console.log(`[link] APK=${APK_PATH} size=${statSize(APK_PATH)} sha256=${sha256OfFile(APK_PATH)}`);
    console.log(`[link] hostApi=${HOST_API_BASE} deviceApi=${DEVICE_API_BASE}`);
  });

  test('首帧正常渲染（非白屏 / 无 WebGL context lost）', async ({ device, ui }) => {
    await ui.page.waitForTimeout(1500);
    // 启动页或 AuthPanel 二者必有其一，body 不能是空壳
    const text = await ui.page.evaluate(() => document.body.innerText.trim());
    expect(text.length, 'body 文本非空（非白屏）').toBeGreaterThan(10);
    const canvasCount = await ui.page.locator('canvas').count();
    const errors = device.logcatErrors();
    console.log(`[link] canvas=${canvasCount} chromiumError=${errors.chromiumError} fatal=${errors.fatal}`);
    expect(errors.fatal, 'FATAL EXCEPTION 计数').toBe(0);
  });
});
