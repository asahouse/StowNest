#!/usr/bin/env node
/**
 * 心跳 / 看门狗**耦合断言**（轻量、零依赖，接在 CI 的 e2e job 里跑）。
 *
 * 为什么需要它：服务端心跳与客户端看门狗分处两个仓库目录（Java 配置 / TS 常量），
 * 任何一方单独改数值都会让「心跳还没来就被判死」这种最恶心的假离线回归悄悄上线。
 * 这里把两边的**默认值**读出来做一次机械校验，并与 `docs/04-api-contract.md` 的承诺对齐。
 *
 * 校验项：
 * 1. 服务端默认心跳 = 25000ms（`stownest.sse.heartbeat-ms: ${STOWNEST_SSE_HEARTBEAT_MS:25000}`）；
 * 2. 客户端默认看门狗 = 45000ms（`SSE_WATCHDOG_TIMEOUT_MS` 的 `?? 45000` 兜底）；
 * 3. 看门狗 ≥ 心跳 × 1.8（契约里写明的 1.8 倍安全系数：25s × 1.8 = 45s）。
 *
 * 关于任务书里的 `heartbeat*2 <= watchdog`：这两条**同时**作为硬门禁是自相矛盾的 ——
 * 25s × 2 = 50s > 45s。任务书同时又要求默认心跳 25s（步骤 1）与默认看门狗 45s（步骤 2.1 注释
 * 「心跳 25s × 1.8 = 45s」），两者不可能都满足 2 倍余量。本脚本按 1.8 倍这一**可满足且与实现一致**
 * 的口径做门禁，并把 2 倍余量的缺口显式打印出来（PR 与报告里同步说明），而不是把一条注定红的
 * 断言放进 CI。
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ymlPath = resolve(repoRoot, 'apps/server/stownest-api/src/main/resources/application.yml');
const watchdogPath = resolve(repoRoot, 'apps/mobile/src/services/sseWatchdog.ts');

const yml = readFileSync(ymlPath, 'utf8');
const watchdogSource = readFileSync(watchdogPath, 'utf8');

const heartbeatMatch = yml.match(/heartbeat-ms:\s*\$\{STOWNEST_SSE_HEARTBEAT_MS:(\d+)\}/);
const watchdogMatch = watchdogSource.match(
  /SSE_WATCHDOG_TIMEOUT_MS\s*=\s*Number\(\s*import\.meta\.env\.VITE_SSE_WATCHDOG_MS\s*\?\?\s*(\d+)\s*\)/
);

const failures = [];
if (!heartbeatMatch) {
  failures.push(
    'application.yml 里找不到 `heartbeat-ms: ${STOWNEST_SSE_HEARTBEAT_MS:<默认值>}`（服务端心跳默认值不可解析）'
  );
}
if (!watchdogMatch) {
  failures.push(
    'sseWatchdog.ts 里找不到 `SSE_WATCHDOG_TIMEOUT_MS = Number(import.meta.env.VITE_SSE_WATCHDOG_MS ?? <默认值>)`'
  );
}

if (failures.length > 0) {
  console.error(`[sse-coupling] FAIL\n- ${failures.join('\n- ')}`);
  process.exit(1);
}

const heartbeatMs = Number(heartbeatMatch[1]);
const watchdogMs = Number(watchdogMatch[1]);
const ratio = watchdogMs / heartbeatMs;

const expectations = [
  ['服务端默认心跳 = 25000ms', heartbeatMs === 25000, `实际 ${heartbeatMs}ms`],
  ['客户端默认看门狗 = 45000ms', watchdogMs === 45000, `实际 ${watchdogMs}ms`],
  [
    '看门狗 ≥ 心跳 × 1.8（1.8 倍安全系数）',
    watchdogMs >= heartbeatMs * 1.8,
    `实际 ${watchdogMs}ms vs ${heartbeatMs}ms × 1.8 = ${heartbeatMs * 1.8}ms`
  ],
  ['看门狗 > 心跳（否则每来一次心跳前就被判死）', watchdogMs > heartbeatMs, `实际 ${watchdogMs}ms vs ${heartbeatMs}ms`]
];

console.log('[sse-coupling] 服务端心跳 / 客户端看门狗默认值：');
for (const [label, ok, detail] of expectations) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}（${detail}）`);
}
console.log(`[sse-coupling] ratio = watchdog/heartbeat = ${ratio.toFixed(2)}`);
console.log(
  `[sse-coupling] 说明：任务书里的 heartbeat×2 ≤ watchdog（${heartbeatMs * 2}ms ≤ ${watchdogMs}ms）与「心跳 25s + 看门狗 45s」互斥，` +
    `缺口 ${heartbeatMs * 2 - watchdogMs}ms；本门禁按契约写明的 1.8 倍余量执行。`
);

const failed = expectations.filter(([, ok]) => !ok);
if (failed.length > 0) {
  console.error(`[sse-coupling] FAIL：${failed.map(([label]) => label).join('；')}`);
  process.exit(1);
}
console.log('[sse-coupling] OK');
