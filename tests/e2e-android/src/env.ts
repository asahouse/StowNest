/**
 * 层 2（真机壳 / Android WebView）联调环境常量。
 *
 * 所有路径都可用环境变量覆盖，避免把本机路径硬编码进仓库。
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Android SDK：任务环境里 adb / emulator 都不在 PATH，必须用全路径。 */
export const ANDROID_SDK =
  process.env.ANDROID_HOME ??
  process.env.ANDROID_SDK_ROOT ??
  join(process.env.LOCALAPPDATA ?? 'C:/Users/Benjamin/AppData/Local', 'Android', 'Sdk');

export const ADB = process.env.STOWNEST_ADB ?? join(ANDROID_SDK, 'platform-tools', 'adb.exe');
export const EMULATOR = process.env.STOWNEST_EMULATOR ?? join(ANDROID_SDK, 'emulator', 'emulator.exe');
export const AAPT2 = join(ANDROID_SDK, 'build-tools', process.env.STOWNEST_BUILD_TOOLS ?? '37.0.0', 'aapt2.exe');

/** AVD 名（层 1 复用过的那台）。 */
export const AVD_NAME = process.env.STOWNEST_AVD ?? 'Medium_Phone_API_37.0';

export const APP_ID = 'com.stownest.app';
export const APP_ACTIVITY = `${APP_ID}/.MainActivity`;

/** 宿主机仓库根（tests/e2e-android 上两级）。 */
export const REPO_ROOT =
  process.env.STOWNEST_REPO_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const APK_PATH =
  process.env.STOWNEST_APK ??
  join(REPO_ROOT, 'apps', 'mobile', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');

/** CDP 端口：`adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>`。 */
export const CDP_PORT = Number(process.env.STOWNEST_CDP_PORT ?? 9222);

/** 宿主机侧后端（真后端，Playwright APIRequestContext / fetch 直连）。 */
export const HOST_API_BASE = process.env.STOWNEST_HOST_API_BASE ?? 'http://127.0.0.1:8080/api/v1';

/**
 * 设备侧后端：WebView 页面源是 `https://localhost`（capacitor androidScheme=https），
 * 直连 `http://10.0.2.2:8080` 会被 Chromium 混合内容策略在渲染进程内拦掉，
 * 因此联调时用 tools/https-api-proxy.mjs 在宿主机 8443 起自签 TLS 反代。
 */
export const DEVICE_API_BASE = process.env.STOWNEST_DEVICE_API_BASE ?? 'https://10.0.2.2:8443/api/v1';

/** 证据输出目录（不入库）。 */
export const EVIDENCE_DIR = process.env.STOWNEST_EVIDENCE_DIR ?? join(REPO_ROOT, '.qa-artifacts', 'layer2');

/** QA 专用测试账号口令（自建 household，不动他人数据）。 */
export const QA_PASSWORD = process.env.STOWNEST_QA_PASSWORD ?? 'qa-layer2-Passw0rd';

export function assertSdkPresent(): void {
  const missing = [ADB, EMULATOR].filter((p) => !existsSync(p));
  if (missing.length > 0) {
    throw new Error(`Android SDK 工具缺失：${missing.join(', ')}（可用 ANDROID_HOME / STOWNEST_ADB 覆盖）`);
  }
}
