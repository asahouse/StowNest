import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * 真实尺度（心跳 25s / 看门狗 45s）发布门禁的 Playwright 配置 —— 不进 PR 门禁。
 *
 * 由 `.github/workflows/sse-long-silence.yml` 调用：
 * `node ./node_modules/@playwright/test/cli.js test --config=playwright.long-silence.config.ts`
 *
 * 与 PR 门禁配置的差别（全部是「发布证据必须可判」的要求）：
 * 1. `testMatch` 只收 `90-sse-long-silence.manual.ts`（文件名刻意不含 `.spec.`，默认配置不会收它）；
 * 2. `retries: 0` **显式**写死并由 `support/long-silence.guard.ts` 断言实际生效值为 0（不靠重跑变绿）；
 * 3. 单用例上限 15 分钟（真实 3 分钟静默 + 断流判死 + 后台 60s + 真实后端静默 60s）；
 * 4. 只跑一档视口（本剧本验的是网络状态机，与视口无关）；
 * 5. globalSetup 换成生效值守卫：断言 retries/timeout/project 数正确，且**没有任何压缩时钟环境变量**
 *    （`STOWNEST_SSE_HEARTBEAT_MS` / `VITE_SSE_WATCHDOG_MS` 必须为空，否则 25s/45s 的真实尺度不成立）。
 */
export default defineConfig({
  ...base,
  testMatch: /90-sse-long-silence\.manual\.ts/,
  timeout: 900_000,
  // 发布门禁：一次失败就是失败，绝不允许重试把它洗成绿的
  retries: 0,
  workers: 1,
  reporter: [['list']],
  globalSetup: './support/long-silence.guard.ts',
  projects: (base.projects ?? []).filter((project) => project.name === 'android-golden')
});
