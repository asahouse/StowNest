import { defineConfig } from '@playwright/test';

/**
 * 层 2 真机壳（Android WebView）E2E 配置。
 *
 * - **不启动本地浏览器**：所有用例通过 `chromium.connectOverCDP('http://127.0.0.1:9222')`
 *   连 `adb forward` 过来的 WebView devtools socket（见 src/fixtures.ts）；
 * - 设备上一个 WebView 只有一个页面，因此严格串行（workers=1）；
 * - 超时放宽到 120s：真机输入（adb shell input text）、SSE 重连、3D 视口收敛都比桌面慢；
 * - 失败证据统一落在 `.qa-artifacts/layer2`（截图/日志），由用例内显式调用。
 */
export default defineConfig({
  testDir: './specs',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['json', { outputFile: '../../.qa-artifacts/layer2/report.json' }]],
  use: {
    trace: 'off',
    screenshot: 'off',
    video: 'off'
  }
});
