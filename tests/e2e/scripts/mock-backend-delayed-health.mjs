#!/usr/bin/env node
/**
 * item:78 端侧验收用的「延迟 /health」后端桩（只在验收机上跑，不进产品代码）。
 *
 * 为什么需要它：Android 模拟器里的 app 是 `vite build --mode android` 的生产产物，
 * `VITE_API_BASE_URL=http://10.0.2.2:8080/api/v1` 直连宿主机 8080（`.env.android`）。
 * Playwright 的 `page.route` 只能拦浏览器上下文里的请求，拦不到原生 WebView 发向 10.0.2.2 的那一路，
 * 所以端侧两档延迟（>3s / >20s）必须由一个真实 HTTP 服务来制造。
 *
 * 用法：
 *   HEALTH_DELAY_MS=6000 node docs/qa/artifacts/20261211-splash-authbooting/mock-backend-delayed-health.mjs
 *
 * 行为：`GET /api/v1/health` 挂起 HEALTH_DELAY_MS 再回 200；其余接口一律 200 空壳
 * （本轮只看首屏启动页/错误态，不做业务断言）。CORS 全放开：WebView 的 origin 是 https://localhost。
 */
import http from 'node:http';

const PORT = Number(process.env.MOCK_PORT ?? 8080);
const HEALTH_DELAY_MS = Number(process.env.HEALTH_DELAY_MS ?? 3500);

const cors = (res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
};

const sendJson = (res, status, data) => {
  cors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ code: 'OK', message: 'success', data }));
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  console.log(`[mock] ${new Date().toISOString()} ${req.method} ${url.pathname} (healthDelay=${HEALTH_DELAY_MS}ms)`);

  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204).end();
    return;
  }

  if (url.pathname === '/api/v1/health') {
    await sleep(HEALTH_DELAY_MS);
    console.log(`[mock] ${new Date().toISOString()} /health 回包（挂了 ${HEALTH_DELAY_MS}ms）`);
    sendJson(res, 200, { service: 'stownest-api', status: 'UP' });
    return;
  }

  // 其余接口：本单不需要业务数据，给空壳即可（没有 token 时 app 走未登录分支，不会请求这些）
  sendJson(res, 200, null);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[mock] listening on :${PORT}，/api/v1/health 延迟 ${HEALTH_DELAY_MS}ms`);
});
