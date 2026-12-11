/**
 * 宿主机 HTTPS 反代进程管理（A8 断网注入 / 日常联调）。
 *
 * 反代本身见 `tools/https-api-proxy.mjs`；这里只负责「按需起停」，并且每次起停都留日志，
 * 便于在报告里给出「断网是怎么造的」这一证据链。
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { DEVICE_API_BASE, EVIDENCE_DIR, REPO_ROOT } from './env';

const PROXY_SCRIPT = join(REPO_ROOT, 'tests', 'e2e-android', 'tools', 'https-api-proxy.mjs');
const P12 = process.env.STOWNEST_TLS_P12 ?? join(REPO_ROOT, '.qa-tmp', 'stownest-tls.p12');
const PORT = Number(process.env.STOWNEST_PROXY_PORT ?? 8443);

let child: ChildProcess | null = null;

/** 设备侧 API base 是否指向本反代（https://<host>:8443）；直连明文后端时为 false。 */
export function needsApiProxy(base = DEVICE_API_BASE): boolean {
  return base.includes(`:${PORT}/`);
}

function log(line: string): void {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  appendFileSync(join(EVIDENCE_DIR, 'proxy.log'), `${new Date().toISOString()} ${line}\n`);
}

export function startApiProxy(): void {
  if (child && !child.killed) return;
  // detached + unref：反代要活过单个测试进程（A8 之后还有用例要用），
  // 收工由 README 里的「清理」步骤或 killApiProxy 负责。
  child = spawn(process.execPath, [PROXY_SCRIPT, '--p12', P12, '--port', String(PORT), '--target', '127.0.0.1:8080'], {
    detached: true,
    stdio: 'ignore'
  });
  child.unref();
  log(`started pid=${child.pid} port=${PORT} p12=${P12}`);
}

export function killApiProxy(): void {
  if (process.platform === 'win32') {
    // Windows 上 node 子进程会 fork 出 esbuild 之类的同级进程；按命令行精确匹配后 taskkill /T
    spawnSync('powershell', [
      '-NoProfile',
      '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*https-api-proxy.mjs*' } | ForEach-Object { taskkill /PID $_.ProcessId /T /F }`
    ], { stdio: 'ignore' });
  } else if (child?.pid) {
    process.kill(child.pid, 'SIGTERM');
  }
  child = null;
  log('killed');
}

/**
 * 确保反代在线（幂等）；起不来就抛错，避免所有用例都表现为「后端不可达」的假失败。
 *
 * issue #22 之后 debug 包已放行混合内容，端侧可以直连 `http://10.0.2.2:8080`：
 * 当 `STOWNEST_DEVICE_API_BASE` 不再指向本反代端口时（例如直连 8080），这里自动跳过，
 * 层 2 就不必再架 8443 自签 TLS 装置。
 */
export async function ensureApiProxy(): Promise<void> {
  if (!needsApiProxy()) {
    log(`skipped: DEVICE_API_BASE=${DEVICE_API_BASE} 不指向 8443 反代（debug 直连明文后端）`);
    return;
  }
  if (isApiProxyAlive()) return;
  startApiProxy();
  for (let i = 0; i < 20; i += 1) {
    if (isApiProxyAlive()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('宿主机 HTTPS 反代起不来（8443/8444），请先执行 node tools/https-api-proxy.mjs --p12 <p12>');
}

export function isApiProxyAlive(): boolean {
  const res = spawnSync(process.execPath, [
    '-e',
    "fetch('http://127.0.0.1:8444/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
  ], { timeout: 8_000 });
  return res.status === 0;
}
