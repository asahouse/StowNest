#!/usr/bin/env node
/**
 * issue #22 端侧证据采集器（debug 包）—— 裸 CDP 驱动，不依赖 Playwright。
 *
 * 为什么不用 tests/e2e-android 的 Playwright fixtures：
 *   本机 @playwright/test 1.65.2 的 `chromium.connectOverCDP()` 在连接 WebView(Chrome 133)
 *   时会发 `Browser.setDownloadBehavior`，WebView 的 CDP 直接回
 *   `Browser context management is not supported`，attach 三次全失败。
 *   该问题与本次改动无关（改前改后一致），属于测试装置的版本债，已记在报告 §6。
 *   本脚本只用 Node 24 内置的全局 WebSocket 直连 devtools socket，把「页面源 https /
 *   子资源 http 能通 / 一条真实登录链路」这三件事钉在证据里。
 *
 * 用法（宿主机，仓库根）：
 *   adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
 *   node docs/qa/artifacts/20261210-issue22/tools/qa22-cdp.mjs \
 *     --out .qa-artifacts/issue22/raw \
 *     --device-base http://10.0.2.2:8080/api/v1 \
 *     --account <qa账号> --password qa-layer2-Passw0rd
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

const OUT = arg('out', '.qa-artifacts/issue22/raw');
const DEVICE_BASE = arg('device-base', 'http://10.0.2.2:8080/api/v1');
const ACCOUNT = arg('account');
const PASSWORD = arg('password', 'qa-layer2-Passw0rd');
const CDP_HTTP = arg('cdp', 'http://127.0.0.1:9222');
const SERIAL = arg('serial', 'emulator-5554');
const ADB = process.env.STOWNEST_ADB ?? join(process.env.LOCALAPPDATA ?? 'C:/Users/Benjamin/AppData/Local', 'Android', 'Sdk', 'platform-tools', 'adb.exe');
mkdirSync(OUT, { recursive: true });

const lines = [];
function log(...parts) {
  const line = parts.join(' ');
  lines.push(line);
  console.log(line);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(`${JSON.stringify(msg.error)}`)) : resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`${method} 超时`));
      }, 30_000);
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    });
    if (res.exceptionDetails) {
      throw new Error(`eval 异常: ${res.exceptionDetails.exception?.description ?? JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result.value;
  }

  async waitFor(expression, timeoutMs = 30_000, intervalMs = 400) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        if (await this.evaluate(expression)) return true;
      } catch {
        /* 页面正在重建时 evaluate 会抛，继续等 */
      }
      if (Date.now() > deadline) return false;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  async screenshot(file) {
    const res = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    writeFileSync(join(OUT, file), Buffer.from(res.data, 'base64'));
    log(`[shot] ${file}`);
  }
}

async function connect() {
  const targets = await (await fetch(`${CDP_HTTP}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page') ?? targets[0];
  if (!page?.webSocketDebuggerUrl) throw new Error(`没有可连的 page target: ${JSON.stringify(targets)}`);
  log(`[cdp] target title=${JSON.stringify(page.title)} url=${page.url}`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('devtools socket 连接失败')), { once: true });
  });
  return new Cdp(ws);
}

/** 等启动页消失（AuthPanel 会挡住启动页按钮，所以用 DOM click 而不是坐标点击）。 */
async function dismissSplash(cdp) {
  await cdp.waitFor(`!document.querySelector('[data-testid="splash-overlay"]')`, 8_000);
  await cdp.evaluate(`(() => {
    const btn = document.querySelector('[data-testid="splash-enter-btn"]');
    if (btn) btn.click();
    return true;
  })()`);
  await cdp.waitFor(`!document.querySelector('[data-testid="splash-overlay"]')`, 8_000);
}

/** 真机输入路径：adb shell input（不经 JS，避免「脚本能跑、真人点不动」的假证据）。 */
function adb(args) {
  const res = spawnSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`adb ${args.join(' ')} 失败: ${res.stderr || res.stdout}`);
  return res.stdout;
}

/** 取元素的物理像素中心点（CSS 坐标 × devicePixelRatio）。 */
async function centerOf(cdp, selector) {
  const metrics = await cdp.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const scaleX = (window.innerWidth * dpr) / document.documentElement.clientWidth / dpr;
    return { x: (r.left + r.width / 2) * dpr, y: (r.top + r.height / 2) * dpr, dpr, w: r.width, h: r.height };
  })()`);
  if (!metrics) throw new Error(`找不到元素 ${selector}`);
  return { x: Math.round(metrics.x), y: Math.round(metrics.y), dpr: metrics.dpr };
}

async function main() {
  const cdp = await connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');

  // 1) 壳身份 + 页面源（混合内容策略只对 https 页面生效，所以先钉住 https://localhost）
  const shell = await cdp.evaluate(`(() => ({
    href: location.href,
    origin: location.origin,
    title: document.title,
    ua: navigator.userAgent,
    platform: window.Capacitor?.getPlatform?.() ?? 'unknown',
    isNative: window.Capacitor?.isNativePlatform?.() ?? null
  }))()`);
  log(`[shell] href=${shell.href}`);
  log(`[shell] origin=${shell.origin}`);
  log(`[shell] title=${shell.title}`);
  log(`[shell] capacitor.platform=${shell.platform} isNative=${shell.isNative}`);
  log(`[shell] ua=${shell.ua}`);

  // 2) 混合内容硬证据：https 页面里 fetch 明文后端
  const health = await cdp.evaluate(`(async () => {
    const t0 = performance.now();
    try {
      const res = await fetch('${DEVICE_BASE}/health', { headers: { accept: 'application/json' } });
      return { ok: true, status: res.status, body: (await res.text()).slice(0, 300), ms: Math.round(performance.now() - t0) };
    } catch (err) {
      return { ok: false, error: String(err && err.message || err), ms: Math.round(performance.now() - t0) };
    }
  })()`);
  log(`[mixed-content] device fetch ${DEVICE_BASE}/health -> ${health.ok ? health.status : health.error} (${health.ms}ms)`);
  if (health.ok) log(`[mixed-content] body=${health.body}`);

  await dismissSplash(cdp);
  await cdp.screenshot('01-auth-panel.png');

  // 3) 一条真实链路：WebView 里登录（POST /auth/login 走明文 http）→ 拿到 token → 携带 token 拉真实数据
  const hasAuth = await cdp.evaluate(`!!document.querySelector('[data-testid="auth-panel"]')`);
  let login = { skipped: true };
  if (hasAuth) {
    // 真机输入：点账号框 → 输入 → 点密码框 → 输入 → 点「登录」
    const accountInput = await centerOf(cdp, '[data-testid="auth-account-input"]');
    const passwordInput = await centerOf(cdp, '[data-testid="auth-password-input"]');
    const submit = await centerOf(cdp, '[data-testid="auth-submit-btn"]');
    log(`[chain] tap coords dpr=${accountInput.dpr} account=(${accountInput.x},${accountInput.y}) password=(${passwordInput.x},${passwordInput.y}) submit=(${submit.x},${submit.y})`);

    // 输入法弹起会把 WebView 视口顶上去，坐标随即失效 —— 每步都：收起 IME → 重新量坐标 → 点。
    const hideIme = async () => {
      adb(['shell', 'input', 'keyevent', '111']); // KEYCODE_ESCAPE：只收 IME，不触发返回导航
      await new Promise((r) => setTimeout(r, 700));
    };

    await hideIme();
    adb(['shell', 'input', 'tap', String(accountInput.x), String(accountInput.y)]);
    await new Promise((r) => setTimeout(r, 800));
    adb(['shell', 'input', 'text', ACCOUNT ?? '']);
    await new Promise((r) => setTimeout(r, 800));
    await hideIme();

    const pw2 = await centerOf(cdp, '[data-testid="auth-password-input"]');
    log(`[chain] 重测密码框坐标 (${pw2.x},${pw2.y})`);
    adb(['shell', 'input', 'tap', String(pw2.x), String(pw2.y)]);
    await new Promise((r) => setTimeout(r, 800));
    adb(['shell', 'input', 'text', PASSWORD]);
    await new Promise((r) => setTimeout(r, 800));
    await hideIme();
    await cdp.screenshot('02-login-filled.png');

    const filled = await cdp.evaluate(`(() => ({
      account: document.querySelector('[data-testid="auth-account-input"]')?.value ?? '',
      passwordLen: (document.querySelector('[data-testid="auth-password-input"]')?.value ?? '').length
    }))()`);
    log(`[chain] 真机输入回读 account=${JSON.stringify(filled.account)} passwordLen=${filled.passwordLen}`);

    const submit2 = await centerOf(cdp, '[data-testid="auth-submit-btn"]');
    log(`[chain] 重测登录按钮坐标 (${submit2.x},${submit2.y})`);
    adb(['shell', 'input', 'tap', String(submit2.x), String(submit2.y)]);
    const ok = await cdp.waitFor(`!document.querySelector('[data-testid="auth-panel"]')`, 45_000);
    const errText = await cdp.evaluate(
      `document.querySelector('[data-testid="auth-error"]')?.innerText ?? ''`
    );
    login = {
      ok,
      authError: errText,
      householdSwitcher: await cdp.evaluate(`!!document.querySelector('[data-testid="household-switcher"]')`)
    };
    log(`[chain] login ok=${ok} authError=${JSON.stringify(errText)} householdSwitcher=${login.householdSwitcher}`);
  }

  await dismissSplash(cdp);
  await cdp.waitFor(`!!document.querySelector('[data-testid="household-switcher"]')`, 10_000).catch(() => false);
  await cdp.screenshot('03-after-login.png');

  // 4) 带 token 的真实业务读取（宿主机/设备内双份，证明同一条明文链路可用）
  const chain = await cdp.evaluate(`(async () => {
    const token = localStorage.getItem('stownest_token') || '';
    const out = { tokenPresent: !!token, tokenPrefix: token ? token.slice(0, 8) : '' };
    const call = async (path) => {
      const res = await fetch('${DEVICE_BASE}' + path, {
        headers: { accept: 'application/json', authorization: 'Bearer ' + token }
      });
      const text = await res.text();
      return { status: res.status, body: text, preview: text.slice(0, 240) };
    };
    try {
      out.me = await call('/auth/me');
      const households = JSON.parse(out.me.body).data?.households ?? [];
      out.householdCount = households.length;
      out.householdId = households[0]?.householdId ?? null;
      if (out.householdId) {
        out.snapshot = await call('/households/' + out.householdId + '/snapshot');
        out.rooms = JSON.parse(out.snapshot.body).data?.rooms?.length ?? null;
      }
    } catch (err) {
      out.error = String(err && err.message || err);
    }
    return out;
  })()`);
  log(`[chain] tokenPresent=${chain.tokenPresent} prefix=${chain.tokenPrefix}`);
  log(`[chain] GET /auth/me -> ${chain.me?.status ?? chain.error}`);
  log(`[chain] householdId=${chain.householdId} snapshotStatus=${chain.snapshot?.status}`);
  log(`[chain] me.preview=${chain.me?.preview ?? ''}`);
  log(`[chain] snapshot.preview=${chain.snapshot?.preview ?? ''} rooms=${chain.rooms ?? 'n/a'}`);

  // 5) 页面内控制台/网络事件：
  //    - ALWAYS_ALLOW 下 Chromium 仍会打「should also be served over HTTPS」**警告**（放行），
  //    - 被拦的关键词是「This request has been blocked」（NEVER_ALLOW 才会出现）。
  const consoleLines = cdp.events
    .filter((e) => e.method === 'Runtime.consoleAPICalled' || e.method === 'Log.entryAdded')
    .map((e) =>
      e.method === 'Log.entryAdded'
        ? `[log:${e.params.entry.level}] ${e.params.entry.text}`
        : `[console:${e.params.type}] ${e.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`
    );
  const mixed = consoleLines.filter((l) => /mixed content/i.test(l));
  const blocked = mixed.filter((l) => /\bblocked\b/i.test(l));
  const warningsOnly = mixed.filter((l) => !/\bblocked\b/i.test(l));
  log(`[console] 捕获 ${consoleLines.length} 行：mixed content 警告/提示 ${warningsOnly.length} 行，其中「被拦」 ${blocked.length} 行`);
  for (const l of mixed) log(`[console] ${l}`);
  for (const l of consoleLines.filter((l) => !/mixed content/i.test(l)).slice(-10)) log(`[console] ${l}`);

  const networkFailures = cdp.events
    .filter((e) => e.method === 'Network.loadingFailed')
    .map((e) => `${e.params.errorText} blockedReason=${e.params.blockedReason ?? 'n/a'} ${e.params.requestId}`);
  log(`[network] loadingFailed=${networkFailures.length}`);
  for (const l of networkFailures.slice(-20)) log(`[network] ${l}`);

  writeFileSync(join(OUT, 'run.txt'), lines.join('\n') + '\n');
  const summary = {
    href: shell.href,
    origin: shell.origin,
    platform: shell.platform,
    deviceBase: DEVICE_BASE,
    health,
    loginOk: login.ok === true,
    householdId: chain.householdId ?? null,
    snapshotStatus: chain.snapshot?.status ?? null,
    snapshotRooms: chain.rooms ?? null,
    meStatus: chain.me?.status ?? null,
    mixedContentWarnings: warningsOnly.length,
    mixedContentBlocked: blocked.length,
    networkFailures: networkFailures.length
  };
  writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));

  const failed = !health.ok || health.status !== 200 || blocked.length > 0 || login.ok === false;
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(`[fatal] ${err.stack || err}`);
  writeFileSync(join(OUT, 'run.txt'), lines.join('\n') + `\n[fatal] ${err.message}\n`);
  process.exit(2);
});
