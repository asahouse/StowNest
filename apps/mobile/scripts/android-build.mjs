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
 * 退出码：0 成功；非 0 失败（缺签名、缺 SDK、Gradle 失败都会显式失败，绝不静默回落 debug key）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID_ROOT = join(MOBILE_ROOT, 'android');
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

  if (!args.skipSync) {
    run('npx', ['vite', 'build', '--mode', args.variant === 'release' ? 'android-release' : 'android']);
    run('npx', ['cap', 'sync', 'android']);
  }

  const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  console.log(`[android-build] cwd=${ANDROID_ROOT}`);
  const result = spawnSync(gradlew, [`:app:assemble${variantCap}`], {
    cwd: ANDROID_ROOT,
    stdio: 'inherit',
    env: process.env,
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
