import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * 真实尺度（心跳 25s / 看门狗 45s）长时验证的**手动**配置 —— 不进 PR 门禁。
 *
 * 由 `.github/workflows/sse-long-silence.yml`（`workflow_dispatch`）调用：
 * `node ./node_modules/@playwright/test/cli.js test --config=playwright.long-silence.config.ts`
 *
 * 与 PR 门禁的差别只有三点：
 * 1. `testMatch` 只收 `90-sse-long-silence.manual.ts`（文件名刻意不含 `.spec.`，默认配置不会收它）；
 * 2. 单用例上限 15 分钟（真实 3 分钟静默 + 断流判死 + 后台 60s）；
 * 3. 只跑一档视口（本剧本验的是网络状态机，与视口无关）。
 */
export default defineConfig({
  ...base,
  testMatch: /90-sse-long-silence\.manual\.ts/,
  timeout: 900_000,
  retries: 0,
  reporter: [['list']],
  projects: (base.projects ?? []).filter((project) => project.name === 'android-golden')
});
