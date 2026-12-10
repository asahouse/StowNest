#!/usr/bin/env node
/**
 * 心跳 / 看门狗**双向耦合断言**（轻量、零依赖，接在 CI 的 e2e job 里跑）。
 *
 * 为什么需要它：服务端心跳与客户端看门狗分处两个仓库目录（Java 配置 / TS 常量），
 * 任何一方单独改数值都会让「假离线」或「永远不判死」悄悄上线。这里把两边的**默认值**
 * 读出来做一次机械校验，与 `docs/04-api-contract.md` §7.2 的承诺对齐。
 *
 * 判定是**双向**的（PO 裁定：默认值保留 25s/45s，门禁两侧都卡）：
 * - **下界** `watchdog >= heartbeat × 1.8`：1.8 倍 = 「容忍丢掉一个心跳（25s）再留 20s 抖动余量」
 *   （25s + 20s = 45s = 25s × 1.8）。低于这条线，一次网络抖动 / 一次心跳延迟就会被误判成断网，
 *   横幅会在用户在线的状态下乱闪。
 * - **上界** `watchdog <= heartbeat × 3`：防止有人把看门狗调到 10 分钟，把「断网感知」做成摆设
 *   ——链路半死时用户要干坐十几分钟才看到横幅。25s × 3 = 75s 是允许的上限。
 *
 * 另外仍固定断言两端的**默认值**（服务端 25000ms / 客户端 45000ms），
 * 任何一方私自改默认值都会在这里变成红，而不是等到线上才被用户发现。
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 下界系数：容忍丢一个心跳（25s）+ 20s 抖动余量 → 25s × 1.8 = 45s */
const LOWER_RATIO = 1.8;
/** 上界系数：断网感知不得被调成摆设 → 25s × 3 = 75s 封顶 */
const UPPER_RATIO = 3;

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ymlPath = resolve(repoRoot, 'apps/server/stownest-api/src/main/resources/application.yml');
const watchdogPath = resolve(repoRoot, 'apps/mobile/src/services/sseWatchdog.ts');

const yml = readFileSync(ymlPath, 'utf8');
const watchdogSource = readFileSync(watchdogPath, 'utf8');

const heartbeatMatch = yml.match(/heartbeat-ms:\s*\$\{STOWNEST_SSE_HEARTBEAT_MS:(\d+)\}/);
const watchdogMatch = watchdogSource.match(
  /SSE_WATCHDOG_TIMEOUT_MS\s*=\s*Number\(\s*import\.meta\.env\.VITE_SSE_WATCHDOG_MS\s*\?\?\s*(\d+)\s*\)/
);

const parseFailures = [];
if (!heartbeatMatch) {
  parseFailures.push(
    'application.yml 里找不到 `heartbeat-ms: ${STOWNEST_SSE_HEARTBEAT_MS:<默认值>}`（服务端心跳默认值不可解析）'
  );
}
if (!watchdogMatch) {
  parseFailures.push(
    'sseWatchdog.ts 里找不到 `SSE_WATCHDOG_TIMEOUT_MS = Number(import.meta.env.VITE_SSE_WATCHDOG_MS ?? <默认值>)`'
  );
}

if (parseFailures.length > 0) {
  console.error(`[sse-coupling] FAIL\n- ${parseFailures.join('\n- ')}`);
  process.exit(1);
}

const heartbeatMs = Number(heartbeatMatch[1]);
const watchdogMs = Number(watchdogMatch[1]);
const ratio = watchdogMs / heartbeatMs;
const lowerMs = heartbeatMs * LOWER_RATIO;
const upperMs = heartbeatMs * UPPER_RATIO;
/** 错误信息里的统一口径行（QA/PO 对照用） */
const verdictLine = `heartbeat=${heartbeatMs}ms watchdog=${watchdogMs}ms lower=${LOWER_RATIO}x upper=${UPPER_RATIO}x`;

const violations = [];
if (watchdogMs < lowerMs) {
  violations.push(
    `下限违规（看门狗太小）：watchdog=${watchdogMs}ms < heartbeat=${heartbeatMs}ms × ${LOWER_RATIO} = ${lowerMs}ms —— ` +
      `不到「容忍丢一个心跳 + 20s 抖动余量」，用户在线的状态下横幅会随抖动乱闪`
  );
}
if (watchdogMs > upperMs) {
  violations.push(
    `上限违规（看门狗太大）：watchdog=${watchdogMs}ms > heartbeat=${heartbeatMs}ms × ${UPPER_RATIO} = ${upperMs}ms —— ` +
      `「断网感知」被调成摆设，链路半死后要等 ${Math.round(watchdogMs / 1000)}s 以上才亮横幅`
  );
}

const checks = [
  ['服务端默认心跳 = 25000ms', heartbeatMs === 25000, `实际 ${heartbeatMs}ms`],
  ['客户端默认看门狗 = 45000ms', watchdogMs === 45000, `实际 ${watchdogMs}ms`],
  [
    `下界：watchdog ≥ heartbeat × ${LOWER_RATIO}（容忍丢一个心跳 25s + 20s 抖动余量）`,
    watchdogMs >= lowerMs,
    `${watchdogMs}ms vs ${heartbeatMs}ms × ${LOWER_RATIO} = ${lowerMs}ms`
  ],
  [
    `上界：watchdog ≤ heartbeat × ${UPPER_RATIO}（断网感知不得被调成摆设，75s 封顶）`,
    watchdogMs <= upperMs,
    `${watchdogMs}ms vs ${heartbeatMs}ms × ${UPPER_RATIO} = ${upperMs}ms`
  ],
  ['看门狗 > 心跳（否则每来一次心跳前就被判死）', watchdogMs > heartbeatMs, `${watchdogMs}ms vs ${heartbeatMs}ms`]
];

console.log('[sse-coupling] 服务端心跳 / 客户端看门狗默认值（双向判定）：');
for (const [label, ok, detail] of checks) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}（${detail}）`);
}
console.log(`[sse-coupling] ratio = watchdog/heartbeat = ${ratio.toFixed(2)}（允许区间 ${LOWER_RATIO}x ~ ${UPPER_RATIO}x）`);

const failedChecks = checks.filter(([, ok]) => !ok);
if (violations.length > 0 || failedChecks.length > 0) {
  console.error(`[sse-coupling] FAIL ${verdictLine}`);
  for (const violation of violations) {
    console.error(`  - ${violation}`);
  }
  if (failedChecks.length > 0) {
    console.error(`  - 默认值/基本关系不满足：${failedChecks.map(([label]) => label).join('；')}`);
  }
  process.exit(1);
}
console.log(`[sse-coupling] OK ${verdictLine}`);
