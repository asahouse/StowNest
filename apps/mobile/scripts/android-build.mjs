#!/usr/bin/env node
/**
 * StowNest Android 可复现构建入口（debug / release）。
 *
 * 用法（在 apps/mobile 下）：
 *   pnpm android:assemble:debug            # 模拟器联调包
 *   pnpm android:assemble:release          # 签名 release 包（必须提供 STOWNEST_KEYSTORE_* 四件套）
 *   node scripts/android-build.mjs --variant release --skip-sync   # 只跑 Gradle，复用已有 web 产物
 *
 * 职责边界（刻意保持薄）：
 *   1) 跑对应 mode 的 Vite 构建，把 API base 编译进 web 产物；
 *   2) `cap sync android` 把 dist 与插件清单同步进原生工程；
 *   3) 调 gradlew，签名口令只经环境变量 / ~/.gradle/gradle.properties 传给 Gradle，脚本本身不落盘。
 *
 * issue #22：`android.allowMixedContent` 的唯一开关也在这里 —— debug 注入 '1'、release 显式清空，
 * 并在 `cap sync` 之后断言产物里的 capacitor.config.json 真的符合变体（见 assertMixedContentPolicy）。
 *
 * 退出码：0 成功；非 0 失败（缺签名、缺 SDK、Gradle 失败都会显式失败，绝不静默回落 debug key）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID_ROOT = join(MOBILE_ROOT, 'android');
/** `cap sync` 写进 APK assets 的最终配置；断言就落在这个文件上。 */
const GENERATED_CAP_CONFIG = join(ANDROID_ROOT, 'app', 'src', 'main', 'assets', 'capacitor.config.json');
/** issue #22：debug-only 混合内容放行开关。仅本脚本按 variant 注入，仓库里不落任何默认值。 */
const MIXED_CONTENT_ENV = 'STOWNEST_ANDROID_ALLOW_MIXED_CONTENT';
const REQUIRED_SIGNING_KEYS = [
  'STOWNEST_KEYSTORE_FILE',
  'STOWNEST_KEYSTORE_PASSWORD',
  'STOWNEST_KEYSTORE_ALIAS',
  'STOWNEST_KEYSTORE_ALIAS_PASSWORD'
];

function parseArgs(argv) {
  const args = { variant: 'debug', skipSync: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--variant' || token === '-v') {
      args.variant = String(argv[++i] ?? '').toLowerCase();
    } else if (token === '--skip-sync') {
      args.skipSync = true;
    } else if (token === '--help' || token === '-h') {
      console.log('用法: node scripts/android-build.mjs [--variant debug|release] [--skip-sync]');
      process.exit(0);
    } else {
      console.error(`未知参数: ${token}`);
      process.exit(2);
    }
  }
  if (args.variant !== 'debug' && args.variant !== 'release') {
    console.error(`--variant 只支持 debug / release，收到: ${args.variant}`);
    process.exit(2);
  }
  return args;
}

function fail(message) {
  console.error(`\n[android-build] 失败: ${message}\n`);
  process.exit(1);
}

function run(command, commandArgs, env = process.env) {
  console.log(`[android-build] $ ${command} ${commandArgs.join(' ')}`);
  const result = spawnSync(command, commandArgs, {
    cwd: MOBILE_ROOT,
    stdio: 'inherit',
    env,
    shell: process.platform === 'win32'
  });
  if (result.status !== 0) {
    fail(`${command} ${commandArgs.join(' ')} 退出码 ${result.status ?? result.signal}`);
  }
}

/** 读 ~/.gradle/gradle.properties，判断签名四件套是否已由用户级配置提供。 */
function gradleUserProperties() {
  const path = join(homedir(), '.gradle', 'gradle.properties');
  const map = new Map();
  if (!existsSync(path)) return map;
  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    map.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  return map;
}

function assertReleaseSigning() {
  const fromGradleProperties = gradleUserProperties();
  const missing = REQUIRED_SIGNING_KEYS.filter((key) => {
    const fromEnv = process.env[key];
    return !(fromEnv && fromEnv.trim()) && !fromGradleProperties.get(key);
  });
  if (missing.length > 0) {
    fail(
      `release 构建缺少签名配置，拒绝回落 debug key。缺少: ${missing.join(', ')}\n` +
        '  1) 生成 keystore（一次性，文件放 ~/.gradle/keys/ 且永不入库）:\n' +
        '     keytool -genkeypair -v -keystore "%USERPROFILE%\\.gradle\\keys\\stownest-release.jks" \\\n' +
        '       -alias stownest -keyalg RSA -keysize 4096 -validity 10000\n' +
        '  2) 在 ~/.gradle/gradle.properties 或环境变量里提供:\n' +
        '     STOWNEST_KEYSTORE_FILE / STOWNEST_KEYSTORE_PASSWORD /\n' +
        '     STOWNEST_KEYSTORE_ALIAS / STOWNEST_KEYSTORE_ALIAS_PASSWORD\n' +
        '  详见 apps/mobile/android/README.md'
    );
  }
}

/**
 * 按变体固定混合内容策略（issue #22）：
 *   - debug  → 注入 '1'，让 capacitor.config.ts 输出 android.allowMixedContent = true；
 *   - release → 从子进程环境里**删掉**该变量（父 shell 里即使残留也无效），输出 false。
 * 返回给 vite / cap sync 用的环境变量副本，绝不改动调用者自己的 process.env。
 */
function buildEnvFor(variant) {
  const env = { ...process.env };
  if (variant === 'debug') {
    env[MIXED_CONTENT_ENV] = '1';
  } else {
    delete env[MIXED_CONTENT_ENV];
  }
  return env;
}

/**
 * 组包前守住产物：read `app/src/main/assets/capacitor.config.json`（cap sync 生成）。
 * debug 必须是 true（否则本次端侧验收证据无效），release 必须是 false/不存在（安全红线）。
 * 这条断言同时挡住「先 debug sync、再 --skip-sync 组 release」这种串味路径。
 */
function assertMixedContentPolicy(variant) {
  if (!existsSync(GENERATED_CAP_CONFIG)) {
    fail(`未找到 cap sync 产物 ${GENERATED_CAP_CONFIG}，无法校验混合内容开关（请去掉 --skip-sync 重跑）`);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(GENERATED_CAP_CONFIG, 'utf8'));
  } catch (err) {
    fail(`capacitor.config.json 解析失败: ${err.message}`);
  }
  const actual = parsed?.android?.allowMixedContent;
  if (variant === 'debug') {
    if (actual !== true) {
      fail(`debug 产物里 android.allowMixedContent 期望 true，实际 ${JSON.stringify(actual)}（端侧 http 联调会被拦死）`);
    }
  } else if (actual === true) {
    fail(
      'release 产物里 android.allowMixedContent 为 true —— 安全红线：混合内容只允许在 debug 放行。' +
        `请检查 ${GENERATED_CAP_CONFIG} 是否被上一次 debug sync 污染，然后重跑 pnpm android:assemble:release。`
    );
  }
  console.log(`[android-build] android.allowMixedContent=${JSON.stringify(actual)} (${variant}) ✔`);
}

function assertAndroidSdk() {
  const sdkFromEnv = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  const localProperties = join(ANDROID_ROOT, 'local.properties');
  const hasLocalProperties = existsSync(localProperties);
  if (!sdkFromEnv && !hasLocalProperties) {
    fail(
      '未找到 Android SDK：请设置 ANDROID_HOME，或在 apps/mobile/android/local.properties 写入 sdk.dir=<SDK 路径>（该文件不入库）。'
    );
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const variantCap = args.variant === 'release' ? 'Release' : 'Debug';

  assertAndroidSdk();
  if (args.variant === 'release') {
    assertReleaseSigning();
  }

  const buildEnv = buildEnvFor(args.variant);

  if (!args.skipSync) {
    run('npx', ['vite', 'build', '--mode', args.variant === 'release' ? 'android-release' : 'android'], buildEnv);
    run('npx', ['cap', 'sync', 'android'], buildEnv);
  }
  assertMixedContentPolicy(args.variant);

  const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  console.log(`[android-build] cwd=${ANDROID_ROOT}`);
  const result = spawnSync(gradlew, [`:app:assemble${variantCap}`], {
    cwd: ANDROID_ROOT,
    stdio: 'inherit',
    env: buildEnv,
    shell: process.platform === 'win32'
  });
  if (result.status !== 0) {
    fail(`gradlew :app:assemble${variantCap} 退出码 ${result.status ?? result.signal}`);
  }

  const apk = join(
    ANDROID_ROOT,
    'app',
    'build',
    'outputs',
    'apk',
    args.variant,
    `app-${args.variant}.apk`
  );
  console.log(`[android-build] APK: ${apk}${existsSync(apk) ? '' : '（未找到，请检查 Gradle 输出）'}`);
}

main();
