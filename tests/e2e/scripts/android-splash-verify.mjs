#!/usr/bin/env node
/**
 * item:78 端侧（Android 模拟器 emulator-5554）两档延迟的读数 + 截图脚本。
 *
 * 做法与仓库既有端侧取证一致（见 docs/qa/17-c-group-5x3.md §7.1）：
 *   `adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>` 把 WebView 的 DevTools
 *   端口转到宿主机，再直连 WebSocket 讲 CDP（`Runtime.evaluate` 读 DOM、`Page.captureScreenshot` 截图）。
 *   **不注入任何产品钩子**：被测包是 `--variant debug` 的**生产 web 产物**（`import.meta.env.DEV`
 *   已折叠为 false），读到的就是真机用户看到的 DOM。
 *
 * 注意：这里不能用 Playwright 的 `connectOverCDP()` —— Android WebView 是**页面级** CDP，
 * 不支持 browser 级的 context 管理（实测报 `Browser context management is not supported`）。
 *
 * 用法（在 tests/e2e 下）：
 *   node scripts/android-splash-verify.mjs <slow|hung> <outDir>
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ADB = 'C:/Users/Benjamin/AppData/Local/Android/Sdk/platform-tools/adb.exe';
const PKG = 'com.stownest.app';
const ACTIVITY = `${PKG}/.MainActivity`;
const CDP_PORT = 9333;

const tier = process.argv[2] ?? 'slow';
const outDir = process.argv[3] ?? '.';
mkdirSync(outDir, { recursive: true });

const adb = (...args) => execFileSync(ADB, args, { encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const record = (line) => {
  console.log(line);
  log.push(line);
};

/** 最小 CDP 客户端（Node 24 自带全局 WebSocket） */
class Cdp {
  static async attach() {
    // 等 WebView 的 devtools socket 起来
    let target;
    for (let i = 0; i < 60; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
        const list = await res.json();
        target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (target) break;
      } catch {
        /* 还没起来 */
      }
      await sleep(500);
    }
    if (!target) throw new Error('WebView devtools 没有可用的 page target');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    return new Cdp(ws, target.url);
  }

  constructor(ws, url) {
    this.ws = ws;
    this.url = url;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP 超时：${method}`));
        }
      }, 20_000);
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res.exceptionDetails) throw new Error(`页面内异常：${JSON.stringify(res.exceptionDetails)}`);
    return res.result.value;
  }

  async screenshot(path) {
    const res = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    writeFileSync(path, Buffer.from(res.data, 'base64'));
  }

  close() {
    this.ws.close();
  }
}

const READOUT_JS = `(() => {
  const splash = document.querySelector('[data-splash]');
  const caption = document.querySelector('[data-testid="splash-caption"]');
  const errorPanel = document.querySelector('[data-testid="boot-error-panel"]');
  const errorMessage = document.querySelector('[data-testid="boot-error-message"]');
  const authPanel = document.querySelector('[data-auth-panel]');
  const retry = document.querySelector('[data-testid="boot-retry-btn"]');
  const enter = document.querySelector('[data-testid="splash-enter-btn"]');
  const spinner = document.querySelector('.splash-spinner');
  const fill = document.querySelector('[data-testid="splash-progress"] > div');
  const center = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
  const style = splash ? getComputedStyle(splash) : null;
  const rect = splash ? splash.getBoundingClientRect() : null;
  return {
    splashCount: document.querySelectorAll('[data-splash]').length,
    splashMode: splash ? splash.dataset.splashMode : null,
    splashOpacity: style ? Number.parseFloat(style.opacity) : null,
    splashCoversViewport: rect ? (rect.width >= window.innerWidth - 1 && rect.height >= window.innerHeight - 1) : null,
    captionText: caption ? caption.textContent.trim() : null,
    spinnerPresent: Boolean(spinner),
    progressFillWidth: fill ? fill.getBoundingClientRect().width : null,
    enterDisabled: enter ? enter.disabled : null,
    splashEnterVisible: Boolean(enter),
    authPanelPresent: Boolean(authPanel),
    errorPanelPresent: Boolean(errorPanel),
    errorMessage: errorMessage ? errorMessage.textContent.trim() : null,
    retryPresent: Boolean(retry),
    retryEnabled: retry ? retry.disabled === false : null,
    centerHitInsideSplash: Boolean(center && center.closest('[data-splash]')),
    centerHitInsideError: Boolean(center && center.closest('[data-testid="boot-error-panel"]')),
    centerHitTag: center ? center.tagName : null,
    viewport: window.innerWidth + 'x' + window.innerHeight
  };
})()`;

async function connect() {
  let lastErr;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    let pid = null;
    try {
      pid = adb('shell', 'pidof', PKG).trim();
    } catch {
      /* 进程还没起来 */
    }
    if (!pid || !/^\d+/.test(pid)) {
      await sleep(500);
      continue;
    }
    pid = pid.split(/\s+/)[0];
    try {
      adb('forward', `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`);
      const cdp = await Cdp.attach();
      record(`# 已连上 WebView CDP（host pid=${pid}，page url=${cdp.url}）`);
      return cdp;
    } catch (err) {
      lastErr = err;
      record(`# 第 ${attempt + 1} 次连 CDP 失败（pid=${pid}）：${err?.message ?? err}`);
      try {
        adb('forward', '--remove', `tcp:${CDP_PORT}`);
      } catch {
        /* ignore */
      }
      await sleep(1000);
    }
  }
  throw new Error(`连不上 WebView CDP：${lastErr?.message ?? lastErr}`);
}

const main = async () => {
  record(`# Android 端侧读数 · tier=${tier} · ${new Date().toISOString()}`);
  record(`# adb=${ADB} serial=emulator-5554`);

  // 清掉上一次联调留在设备上的 token / 快照：本单要的是「冷启动 + 无 token」这条路径，
  // 不清数据会直接进上次的离线预览态（实测踩到过：首屏是主壳 + 离线横幅，根本没有启动页）
  adb('shell', 'pm', 'clear', PKG);
  adb('shell', 'am', 'force-stop', PKG);
  await sleep(800);
  adb('shell', 'am', 'start', '-n', ACTIVITY);
  const startedAt = Date.now();

  const cdp = await connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  // 等启动页首次出现（判定窗口开始的证据），以它为计时起点
  let firstSeenAt = null;
  for (let i = 0; i < 200; i += 1) {
    const count = await cdp.evaluate('document.querySelectorAll("[data-splash]").length');
    if (count > 0) {
      firstSeenAt = Date.now();
      break;
    }
    await sleep(100);
  }
  record(
    `# 启动页首次可见：${firstSeenAt ? `${firstSeenAt - startedAt}ms after am start` : '未出现（判定窗口可能还没开始）'}`
  );
  const t0 = firstSeenAt ?? startedAt;
  const bundles = await cdp.evaluate(
    'performance.getEntriesByType("resource").map(e => e.name).filter(n => /assets\\/index-.*\\.(js|css)$/.test(n))'
  );
  record(`# 页面实际加载的入口产物：${JSON.stringify(bundles)}`);
  // 运行包识别（放在启动页出现之后：启动页没挂上时这个属性本来就不在 DOM 里）：
  if (!firstSeenAt) {
    const chunks = await cdp.evaluate(
      'performance.getEntriesByType("resource").map(e => e.name).filter(n => /index-.*\\.js/.test(n))'
    );
    throw new Error(
      `20s 内没见到启动页；页面主 chunk=${JSON.stringify(chunks)}（本分支应为 ${process.env.EXPECT_CHUNK ?? '未指定'}）` +
        '——若 chunk 不符，说明模拟器上被别的分支的包覆盖了，重新 adb install -r 本分支 APK'
    );
  }
  const mode = await cdp.evaluate(
    '(() => { const el = document.querySelector("[data-splash]"); return el ? el.dataset.splashMode ?? null : null; })()'
  );
  record(`# 运行包识别：data-splash-mode=${mode}`);
  if (mode !== 'booting') {
    throw new Error(`启动页出现时 data-splash-mode=${mode}（应为 booting）——设备上跑的不是本分支的包`);
  }

  if (tier === 'slow') {
    // 越过旧实现的 2300ms wall-clock 之后再读数
    while (Date.now() < t0 + 2600) await sleep(100);
    const r = await cdp.evaluate(READOUT_JS);
    record(`[slow] ${Date.now() - t0}ms 后读数（越过旧 2300ms 墙钟）：${JSON.stringify(r)}`);
    const shot = join(outDir, 'android-emulator-5554-health-slow-wait-signal.png');
    await cdp.screenshot(shot);
    record(`[slow] 截图：${shot}`);

    // 判定完成（无 token → 登录面板）：09d 的硬口径在端侧再过一遍
    let done = null;
    for (let i = 0; i < 300; i += 1) {
      const cur = await cdp.evaluate(READOUT_JS);
      if (cur.splashCount === 0) {
        done = cur;
        break;
      }
      await sleep(100);
    }
    record(`[slow] 判定完成读数：${JSON.stringify(done)}`);
    const shot2 = join(outDir, 'android-emulator-5554-health-slow-decided-auth-panel.png');
    await cdp.screenshot(shot2);
    record(`[slow] 截图：${shot2}`);
  } else {
    // >20s 档：先确认 3.1s 时启动页仍在等，再等 15s 上限出错误态
    while (Date.now() < t0 + 3100) await sleep(100);
    const mid = await cdp.evaluate(READOUT_JS);
    record(`[hung] 3.1s 读数（应仍在判定中）：${JSON.stringify(mid)}`);

    let errAt = null;
    let errReadout = null;
    for (let i = 0; i < 400; i += 1) {
      const cur = await cdp.evaluate(READOUT_JS);
      if (cur.errorPanelPresent) {
        errAt = Date.now();
        errReadout = cur;
        break;
      }
      await sleep(100);
    }
    record(
      `[hung] 错误态出现：${errAt ? `${errAt - startedAt}ms after am start / ${errAt - t0}ms after 启动页可见` : '未出现'}：${JSON.stringify(errReadout)}`
    );
    const shot = join(outDir, 'android-emulator-5554-health-hung-error-retry.png');
    await cdp.screenshot(shot);
    record(`[hung] 截图：${shot}`);

    // 重试入口可用：点下去重新开判定窗口（启动页重新挂载）
    const clicked = await cdp.evaluate(`(() => {
      const btn = document.querySelector('[data-testid="boot-retry-btn"]');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    record(`[hung] 点「重试连接」：${clicked ? '已点击' : '按钮不存在'}`);
    await sleep(600);
    const retried = await cdp.evaluate(READOUT_JS);
    record(`[hung] 重试后读数：${JSON.stringify(retried)}`);
    const shot2 = join(outDir, 'android-emulator-5554-health-hung-after-retry-splash-back.png');
    await cdp.screenshot(shot2);
    record(`[hung] 截图：${shot2}`);
  }

  cdp.close();
  adb('forward', '--remove', `tcp:${CDP_PORT}`);
  writeFileSync(join(outDir, `android-verify-${tier}.txt`), `${log.join('\n')}\n`, 'utf8');
  record(`# 读数落盘：android-verify-${tier}.txt`);
};

main().catch((err) => {
  record(`# 失败：${err?.stack ?? err}`);
  try {
    writeFileSync(join(outDir, `android-verify-${tier}.txt`), `${log.join('\n')}\n`, 'utf8');
  } catch {
    /* ignore */
  }
  process.exitCode = 1;
});
