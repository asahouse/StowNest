import { defineConfig } from '@playwright/test';

const baseURL = process.env.STOWNEST_E2E_URL ?? 'http://localhost:5173';
const swifshaderArgs = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-webgl',
  '--ignore-gpu-blocklist'
];

export default defineConfig({
  testDir: './specs',
  timeout: 45_000,
  fullyParallel: false,
  // 每次运行前清空 test-results/golden-counts/：Golden 截图计数是落盘累加的，
  // 不清空会让上一次运行的记录被当成本次覆盖率（本地连续两次运行尤其要注意）。
  globalSetup: './support/golden-counts.global-setup.ts',
  // SwiftShader 软件渲染环境下并发多个 WebGL 页面会导致浏览器 GPU 进程崩溃/页面冻结，
  // 故串行执行，保证 Golden Screenshots 与全栈 E2E 的可复现性（仅影响测试调度，不改变视口与截图参数）。
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.015,
      animations: 'disabled'
    }
  },
  use: {
    baseURL,
    channel: 'chromium',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: swifshaderArgs
    }
  },
  projects: [
    {
      name: 'android-compact',
      use: {
        browserName: 'chromium',
        viewport: { width: 360, height: 640 },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true
      }
    },
    {
      name: 'android-golden',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true
      }
    },
    {
      name: 'android-standard',
      use: {
        browserName: 'chromium',
        viewport: { width: 412, height: 915 },
        deviceScaleFactor: 2.625,
        hasTouch: true,
        isMobile: true
      }
    },
    {
      name: 'tablet-portrait',
      use: {
        browserName: 'chromium',
        viewport: { width: 768, height: 1024 },
        deviceScaleFactor: 2,
        hasTouch: true
      }
    },
    {
      name: 'desktop-preview',
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
        hasTouch: false
      }
    }
  ]
});
