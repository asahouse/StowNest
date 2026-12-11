#!/usr/bin/env node
/**
 * 契约探针「防退化守卫」的**可复现夹具**（不参与 CI，只用于 PR 反证与排障复核）。
 *
 * 为什么需要它：防退化守卫的三条反证分别需要「后端 /actuator/info 有 SHA」「前端口令有/没有
 * build-sha」「两侧一致/不一致」这几种组合，而真实后端目前并不返回 build SHA（返回 `{}`），
 * 前端口令也没有注入 build-sha。靠「我本地试过了」无法复现，于是这里起一个**桩服务**
 * 同时扮演前端口令与后端 actuator（外加退路判据需要的 login + SSE），再用**真实探针**
 * （`support/backend-contract.ts`）对它跑一次起跑判据，打印判定并以探针的成败作为退出码。
 *
 * 用法（在 tests/e2e 下执行；需要 Node ≥ 22.18/24，探针是 TypeScript 由 Node 直接做类型擦除加载）：
 *   # 红①：后端有 build SHA，前端侧没有任何可比标识 → 契约探针退化（起跑即失败）
 *   node scripts/contract-guard-repro.mjs --info '{"build":{"sha":"deadbeef"}}'
 *
 *   # 红②：两侧都有 SHA 但不等
 *   node scripts/contract-guard-repro.mjs --info '{"build":{"sha":"deadbeef"}}' --frontend-sha cafebabe
 *
 *   # 绿①：两侧都有且相等（短 SHA 前缀匹配也算相等，见 sameBuildSha）
 *   node scripts/contract-guard-repro.mjs --info '{"build":{"sha":"deadbeef"}}' --frontend-sha deadbeef
 *
 *   # 绿②：当前真实仓库形态（/actuator/info 返回 {}）→ 仍走 connected.heartbeatMs 退路
 *   node scripts/contract-guard-repro.mjs --info '{}'
 *   #   去掉 heartbeatMs 即复现旧后端（退路判据的既有文案不变）：--sse-heartbeat-ms none
 *
 *   # 想用**真的 Playwright 起跑**证明「0 用例执行」时，先 --serve-only 把桩挂在固定端口：
 *   node scripts/contract-guard-repro.mjs --info '{"build":{"sha":"deadbeef"}}' --serve-only --port 18090
 *   STOWNEST_E2E_URL=http://127.0.0.1:18090 node ./node_modules/@playwright/test/cli.js test specs/02-sse-dual-context-sync.spec.ts
 */
import { createServer } from 'node:http';

const argv = process.argv.slice(2);
const argOf = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] !== undefined ? argv[index + 1] : fallback;
};
const hasFlag = (name) => argv.includes(`--${name}`);

const infoBody = argOf('info', '{}');
const frontendSha = hasFlag('no-frontend-sha') ? null : argOf('frontend-sha', null);
/** `none` = 复现旧后端（connected 事件不带 heartbeatMs） */
const sseHeartbeat = argOf('sse-heartbeat-ms', '25000');
/** 只起桩、不跑探针：配合真 Playwright 起跑，证明「globalSetup 失败 → 0 用例执行」 */
const serveOnly = hasFlag('serve-only');
const requestedPort = Number(argOf('port', '0'));

const html = [
  '<!DOCTYPE html>',
  '<html lang="zh-CN"><head>',
  '<meta charset="UTF-8" />',
  frontendSha ? `<meta name="build-sha" content="${frontendSha}" />` : '<!-- 故意不注入 build-sha：复现「前端侧没有可比标识」 -->',
  '<title>contract-guard stub</title>',
  '</head><body><div id="app"></div></body></html>'
].join('\n');

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const json = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  if (url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }
  if (url.pathname === '/actuator/info') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(infoBody);
    return;
  }
  if (url.pathname === '/api/v1/health') {
    json(200, { code: 'OK', message: 'success', data: { status: 'UP', service: 'contract-guard-stub' } });
    return;
  }
  if (url.pathname === '/api/v1/auth/login') {
    json(200, { code: 'OK', message: 'success', data: { token: 'stub-token', userId: 1, defaultHouseholdId: 1001 } });
    return;
  }
  if (url.pathname === '/api/v1/households/1001/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const payload =
      sseHeartbeat === 'none'
        ? { householdId: 1001 }
        : { householdId: 1001, heartbeatMs: Number(sseHeartbeat) };
    res.write(`event:connected\ndata:${JSON.stringify(payload)}\n\n`);
    // 不主动关连接：探针拿到 connected 后会自己 abort
    req.on('close', () => res.end());
    return;
  }
  json(404, { code: 'NOT_FOUND', message: `${url.pathname} not stubbed` });
});

const port = await new Promise((resolve) => {
  server.listen(requestedPort, '127.0.0.1', () => resolve(server.address().port));
});
const baseURL = `http://127.0.0.1:${port}`;

console.log(`[contract-guard-repro] stub 起在 ${baseURL}`);
console.log(`[contract-guard-repro]   /actuator/info      → ${infoBody}`);
console.log(`[contract-guard-repro]   前端口令 build-sha   → ${frontendSha ?? '(未注入，故意缺项)'}`);
console.log(`[contract-guard-repro]   connected.heartbeatMs → ${sseHeartbeat === 'none' ? '(无字段：旧后端形态)' : sseHeartbeat}`);
console.log('');

if (serveOnly) {
  console.log(`[contract-guard-repro] --serve-only：桩常驻在 ${baseURL}（Ctrl+C 结束）`);
  console.log(`[contract-guard-repro]   例：STOWNEST_E2E_URL=${baseURL} node ./node_modules/@playwright/test/cli.js test specs/02-sse-dual-context-sync.spec.ts`);
} else {
let exitCode = 0;
try {
  const module = await import(new URL('../support/backend-contract.ts', import.meta.url).href);
  await module.assertBackendContract({ baseURL, expectedHeartbeatMs: 25_000 });
  console.log('\n[contract-guard-repro] RESULT 契约断言通过（exit 0）');
} catch (error) {
  exitCode = 1;
  const message = error instanceof Error ? error.message : String(error);
  console.log(`\n[contract-guard-repro] RESULT 起跑失败（exit 1）：${message.split('\n')[0]}`);
} finally {
  // Windows 上「server.close() + process.exit()」会触发 libuv 断言（UV_HANDLE_CLOSING），
  // 所以这里显式掐断 keep-alive 连接、等 close 真正完成，再用 exitCode 自然退出。
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}
process.exitCode = exitCode;
}
