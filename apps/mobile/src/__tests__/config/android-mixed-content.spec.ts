/**
 * 混合内容策略守卫（issue #22 / QA-BUG-010）。
 *
 * 安全红线：`android.allowMixedContent` 只能在 **debug** 构建开启。
 * 这条开关一旦默认打开，release 包的 `https://localhost` 页面就能被中间人塞明文脚本，
 * 等于把 https 页面源的意义抹掉。因此把它钉成单元测试：
 *   - 没有构建脚本注入时，默认必须 false（手动 `cap sync` / 直接 gradlew 都不例外）；
 *   - 只有 `STOWNEST_ANDROID_ALLOW_MIXED_CONTENT=1`（android-build.mjs 仅在 debug 注入）才为 true；
 *   - 无论开关如何，`server.androidScheme` 必须保持 'https'（不改 origin / CORS 白名单）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const ENV_KEY = 'STOWNEST_ANDROID_ALLOW_MIXED_CONTENT';

async function loadCapacitorConfig() {
  // 配置模块在 import 时读环境变量，因此每次都清掉模块缓存重新求值。
  vi.resetModules();
  return (await import('../../../capacitor.config')).default;
}

describe('android 混合内容开关（debug-only）', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('默认关闭：没有任何注入时 allowMixedContent 恒为 false', async () => {
    vi.stubEnv(ENV_KEY, undefined);

    const config = await loadCapacitorConfig();

    expect(config.android?.allowMixedContent).toBe(false);
    expect(config.server?.androidScheme).toBe('https');
  });

  it('debug 构建注入 1 时打开，且页面源仍是 https', async () => {
    vi.stubEnv(ENV_KEY, '1');

    const config = await loadCapacitorConfig();

    expect(config.android?.allowMixedContent).toBe(true);
    expect(config.server?.androidScheme).toBe('https');
  });

  it.each(['0', '', 'true', 'yes'])('非精确 "1" 的取值 %j 一律视为关闭', async (value) => {
    vi.stubEnv(ENV_KEY, value);

    const config = await loadCapacitorConfig();

    expect(config.android?.allowMixedContent).toBe(false);
  });
});
