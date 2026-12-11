#!/usr/bin/env node
/**
 * 明文 HTTP 前向代理探针（issue #22 证据用）：把设备 `http://10.0.2.2:<port>` 的每个请求
 * 记到日志，再原样转发给宿主机真后端（默认 `127.0.0.1:8080`）。
 *
 * 用途：验证「release 包访问 http 后端被 WebView 拦」这件事发生在渲染进程内、连接根本没出设备。
 *   - release 包（`android.allowMixedContent=false`）：WebView 在发请求前就拦掉，
 *     本机日志应记录到 **0 条**设备连接；
 *   - debug 包（`android.allowMixedContent=true`）：请求真的发出来，日志里有记录且转发拿到 200。
 * 也就是说，「0 条」是 release 的**正向证据**，不是「探针没起来」——所以起探针后先用
 * `curl http://127.0.0.1:<port>/api/v1/health` 打一条，确认探针自身是通的，再看设备侧计数。
 *
 * 与 `docs/qa/artifacts/20261210-issue22/tools/qa22-cdp.mjs` 的分工：那个是 CDP 驱动（连
 * `webview_devtools_remote_<pid>` 看页面源、混合内容报错、走一条真实登录链路），管「渲染进程里
 * 发生了什么」；本脚本是网络入口，管「请求到底有没有出设备」。两者用途不同，都保留。
 *
 * 用法（宿主机，仓库根；端口用设备侧 API base 的端口，日志路径随意，落在工作区外更好）：
 *   node tools/plain-http-probe.mjs 8081 ./plain-http-requests.log
 *   # 参数：<listenPort> [logFile]；下游固定转发到 127.0.0.1:8080
 *   # 设备侧把 API base 指到 http://10.0.2.2:8081/api/v1（构建时进程环境变量覆盖），
 *   # 跑完把日志条数写进证据：release=0 条、debug>0 条且响应 200。
 */
import { createServer } from 'node:http';
import { request as httpRequest } from 'node:http';
import { appendFileSync, writeFileSync } from 'node:fs';

const PORT = Number(process.argv[2] ?? 8081);
const LOG = process.argv[3] ?? './plain-http-requests.log';
writeFileSync(LOG, '');

const server = createServer((req, res) => {
  const line = `${new Date().toISOString()} ${req.method} ${req.url} ua=${(req.headers['user-agent'] ?? '').slice(0, 40)}`;
  console.log(`[plain-http] ${line}`);
  appendFileSync(LOG, `${line}\n`);
  const upstream = httpRequest(
    { host: '127.0.0.1', port: 8080, method: req.method, path: req.url, headers: { ...req.headers, host: '127.0.0.1:8080' } },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    }
  );
  upstream.on('error', (err) => {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'upstream_unreachable', detail: err.message }));
  });
  req.pipe(upstream);
});
server.listen(PORT, '0.0.0.0', () => console.log(`[plain-http] listening 0.0.0.0:${PORT} -> 127.0.0.1:8080, log=${LOG}`));
