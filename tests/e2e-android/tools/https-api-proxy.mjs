#!/usr/bin/env node
/**
 * 层 2 设备联调用的 HTTPS↔HTTP 反向代理（仅测试脚手架，不进入产品代码）。
 *
 * 为什么需要：Capacitor 的 WebView 以 `https://localhost` 作为页面源（capacitor.config.ts
 * `server.androidScheme: 'https'`），而 `.env.android` 的 API base 是 `http://10.0.2.2:8080`。
 * Chromium 的混合内容策略会在渲染进程里直接拦掉 https 页面的 http 子资源请求
 * （实测 `[reqfail] ... mixed-content`，连 Playwright `page.route` 都拦不到，因为请求根本没出渲染进程）。
 * 因此在宿主机上起一个自签 TLS 代理，让 WebView 用 `https://10.0.2.2:8443` 访问真实后端，
 * 证书错误由测试侧 CDP `Security.setIgnoreCertificateErrors` 忽略。
 *
 * 用法：node tools/https-api-proxy.mjs --p12 <FILE> [--pass changeit] [--port 8443] [--target 127.0.0.1:8080]
 */
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https';
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}

const port = Number(arg('port', '8443'));
const target = arg('target', '127.0.0.1:8080');
const [tHost, tPort] = target.split(':');
const p12 = arg('p12', '');
const passphrase = arg('pass', 'changeit');
if (!p12) {
  console.error('缺少 --p12 <PKCS12 文件>');
  process.exit(2);
}

const tlsOptions = { pfx: readFileSync(p12), passphrase, minVersion: 'TLSv1.2' };

const server = createHttpsServer(tlsOptions, (req, res) => {
  const headers = { ...req.headers, host: `${tHost}:${tPort}` };
  const upstream = httpRequest(
    { host: tHost, port: Number(tPort), method: req.method, path: req.url, headers },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res); // SSE / chunked 必须流式透传，不能缓冲
    }
  );
  upstream.on('error', (err) => {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'upstream_unreachable', detail: err.message }));
  });
  req.pipe(upstream);
});
server.on('tlsClientError', () => {}); // 证书不被信任的探测连接不打断代理
server.listen(port, '0.0.0.0', () => {
  console.log(`[https-api-proxy] https://0.0.0.0:${port} -> http://${target}`);
});

// 健康探针用的纯 HTTP 端口（仅本机 curl 用，可选）
createHttpServer((req, res) => res.end('proxy-alive')).listen(port + 1, '127.0.0.1');
