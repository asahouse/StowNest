#!/usr/bin/env node
/**
 * 端侧 3D 渲染探针（只读诊断，不属于任何 spec）。
 *
 * 目的：把「3D 视口到底画出来没有」从主观判断变成可复现的读数。四件事一起做：
 *  1) 取 WebGL 上下文信息（renderer / context lost / drawingBuffer 尺寸 / computed style / 是否被遮挡）；
 *  2) **合成对照**：同一区域「画布可见」vs「画布 visibility:hidden」两张图逐像素比对；
 *  3) **页内像素证据**：`gl.readPixels` / `canvas.toDataURL()` / `drawImage(canvas)` 三条互不依赖的读回；
 *  4) 拖动画布触发引擎 tick，截获 `/telemetry/frontend` 上报的 `drawCalls/geometries/frameMs`。
 *
 * ⚠ 抓屏通道（QA-BUG-040 的根因，别再踩）：
 *   第 2 步的"两张图"**必须**用设备帧缓冲 `adb exec-out screencap -p`（或 CDP `fromSurface:false`）来抓。
 *   `page.screenshot()` / `Page.captureScreenshot fromSurface:true` 在 Android WebView 上抓的是浏览器
 *   **surface 快照**，这条路径**不含 GPU 合成的 WebGL 层**（DOM / 2D canvas 照常可见），
 *   于是「可见 vs 隐藏」逐像素相同（diff=0），看起来像"3D 没渲染"——那是假阴性，不是产品缺陷。
 *   本工具仍会把 `fromSurface:true` 的差值一起打出来，作为"假象对照"钉住这一点（`compositing.control`）。
 *
 * ⚠ 页内读法：three.js 的上下文是 `preserveDrawingBuffer:false`，帧提交后后备缓冲会被清空，
 *   所以"随手在 rAF / 定时器里 readPixels"会读到全 0（假空白）。正确做法是挂在
 *   `drawElements/drawArrays` 之后的 microtask 里读——本工具的 `naiveRafReadPixels` 就是这个陷阱的对照。
 *
 * 用法（设备已装 debug 包、App 在前台、adb forward 已建立）：
 *   cd tests/e2e-android && pnpm probe:3d          # 默认 CDP 9222 / 默认 adb 路径
 *   STOWNEST_CDP_PORT=9223 STOWNEST_PROBE_OUT=../../.qa-artifacts/probe3d pnpm probe:3d
 *
 * 退出码：画布对设备帧缓冲有可见贡献（画布区域 diff > 1%）→ 0；没有 → 1（这时才值得怀疑产品渲染）。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { chromium } from '@playwright/test';

// 与 src/env.ts 保持同口径（这里不直接 import TS，避免 .mjs 需要额外 loader）
const CDP_PORT = Number(process.env.STOWNEST_CDP_PORT ?? 9222);
const DEVICE_API_BASE = process.env.STOWNEST_DEVICE_API_BASE ?? 'https://10.0.2.2:8443/api/v1';
const ADB =
  process.env.STOWNEST_ADB ??
  join(process.env.LOCALAPPDATA ?? process.env.HOME ?? '/usr/local', 'Android', 'Sdk', 'platform-tools', 'adb');
const OUT_DIR = process.env.STOWNEST_PROBE_OUT ?? join(process.cwd(), '.probe-3d');

const hash = (buf) => createHash('sha1').update(buf).digest('hex').slice(0, 12);
const adbScreencap = () => execFileSync(ADB, ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 });

mkdirSync(OUT_DIR, { recursive: true });

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
const context = browser.contexts()[0];
if (!context) throw new Error('CDP 连上但没有 context：App 是否在前台 / 是否 debug 包？');
const page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 15_000 }));
const cdp = await context.newCDPSession(page);
await cdp.send('Security.enable');
await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true });

const telemetry = [];
page.on('request', (req) => {
  if (req.url().includes('/telemetry/')) telemetry.push(req.postData() ?? '');
});

// ---------------------------------------------------------------- 1) 画布与遮挡检查
const canvasInfo = await page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  if (!canvas) return { error: 'no-canvas' };
  const rect = canvas.getBoundingClientRect();
  const style = getComputedStyle(canvas);
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  const debugInfo = gl?.getExtension('WEBGL_debug_renderer_info');
  return {
    attrSize: [canvas.width, canvas.height],
    cssSize: [Math.round(rect.width), Math.round(rect.height)],
    rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
    viewport: [innerWidth, innerHeight],
    dpr: window.devicePixelRatio,
    glVersion: gl?.getParameter(gl.VERSION) ?? null,
    glRenderer: gl && debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : null,
    contextLost: gl ? gl.isContextLost() : null,
    contextAttributes: gl ? gl.getContextAttributes() : null,
    canvasVisible: style.visibility,
    computedStyle: {
      display: style.display,
      visibility: style.visibility,
      opacity: style.opacity,
      transform: style.transform,
      position: style.position,
      zIndex: style.zIndex,
      background: style.backgroundColor
    },
    // 画布中心最顶层的元素栈：栈顶不是 CANVAS 就说明画布被别的东西盖住了
    topOfStackAtCenter: document.elementsFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      .slice(0, 4)
      .map((el) => {
        const s = getComputedStyle(el);
        return `${el.tagName.toLowerCase()}.${String(el.className || '').trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.')} bg=${s.backgroundColor} z=${s.zIndex}`;
      })
  };
});
if (canvasInfo.error) throw new Error('页面上没有 canvas：先让 App 进入 3D 空间');

// ---------------------------------------------------------------- 3) 页内像素证据（顺带制造一帧）
// 引擎是"按需渲染"（交互/状态变化才出帧），所以先装挂钩、再用真实拖拽制造帧，帧里采样。
await page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  const state = { draws: 0, sample: null, naive: null, error: null };
  window.__PROBE3D__ = state;

  const stats = (buf, w, h) => {
    const clear = Array.from(gl.getParameter(gl.COLOR_CLEAR_VALUE), (v) => Math.round(v * 255));
    let alphaNonZero = 0;
    const colors = new Set();
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        if (buf[i + 3] > 8) alphaNonZero += 1;
        if (x % 13 === 0 && y % 13 === 0) colors.add((buf[i] << 16) | (buf[i + 1] << 8) | buf[i + 2]);
      }
    }
    const px = (x, y) => {
      const i = (y * w + x) * 4;
      return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
    };
    return {
      bufferSize: [w, h],
      clearColorRGBA: clear,
      alphaNonZeroPercent: +((alphaNonZero / (w * h)) * 100).toFixed(3),
      distinctColorsSampled: colors.size,
      centerPixel: px(w >> 1, h >> 1),
      corners: { tl: px(0, 0), tr: px(w - 1, 0), bl: px(0, h - 1), br: px(w - 1, h - 1) }
    };
  };

  const readFull = () => {
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const buf = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    return { buf, w, h };
  };

  const drawImageStats = () => {
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const scratch = document.createElement('canvas');
    scratch.width = w;
    scratch.height = h;
    const ctx = scratch.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    let nonClear = 0;
    const colors = new Set();
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 8) nonClear += 1;
      if ((i / 4) % 97 === 0) colors.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    }
    return {
      alphaNonZeroPercent: +((nonClear / (w * h)) * 100).toFixed(3),
      distinctColorsSampled: colors.size,
      centerPixel: [...ctx.getImageData(w >> 1, h >> 1, 1, 1).data]
    };
  };

  // 陷阱对照：不加挂钩，直接在 rAF 里 readPixels（preserveDrawingBuffer:false → 常见全 0）
  requestAnimationFrame(() => {
    try {
      const { buf, w, h } = readFull();
      state.naive = stats(buf, w, h);
    } catch (err) {
      state.error = `naive: ${err.message}`;
    }
  });

  // 正确读法：挂 draw 之后的 microtask（仍在帧提交之前）
  let armed = true;
  const sampleOnDraw = () => {
    if (!armed) return;
    armed = false;
    queueMicrotask(() => {
      try {
        const { buf, w, h } = readFull();
        const url = canvas.toDataURL('image/png');
        state.sample = {
          readPixels: stats(buf, w, h),
          toDataURL: { chars: url.length, approxBytes: Math.round((url.length * 3) / 4), base64: url.split(',')[1] },
          drawImageReadback: drawImageStats()
        };
      } catch (err) {
        state.error = `sample: ${err.message}`;
      }
    });
  };
  const wrap = (name) => {
    const orig = gl[name].bind(gl);
    gl[name] = function patched(...args) {
      state.draws += 1;
      const out = orig(...args);
      sampleOnDraw();
      return out;
    };
  };
  wrap('drawElements');
  wrap('drawArrays');
});

// 拖动画布：既制造渲染帧（页内采样用），也让引擎上报 render metrics（telemetry 用）
const anchor = { x: canvasInfo.rect.x + canvasInfo.rect.w / 2, y: canvasInfo.rect.y + Math.min(160, canvasInfo.rect.h / 3) };
await page.mouse.move(anchor.x, anchor.y);
await page.mouse.down();
for (let step = 0; step < 12; step += 1) {
  await page.mouse.move(anchor.x + step * 8, anchor.y + step * 4);
  await page.waitForTimeout(60);
}
await page.mouse.up();

let pixelProbe = null;
for (let i = 0; i < 50; i += 1) {
  pixelProbe = await page.evaluate(() => {
    const s = window.__PROBE3D__;
    return s ? { draws: s.draws, sample: s.sample, naive: s.naive, error: s.error } : null;
  });
  if (pixelProbe?.sample || pixelProbe?.error) break;
  await page.waitForTimeout(200);
}
if (!pixelProbe?.sample) throw new Error(`没有拿到页内像素样本：${pixelProbe?.error ?? 'no-draw'}`);

const inPageEvidence = {
  drawsObserved: pixelProbe.draws,
  naiveRafReadPixels: pixelProbe.naive,
  readPixelsAfterDraw: pixelProbe.sample.readPixels,
  drawImageReadback: pixelProbe.sample.drawImageReadback,
  toDataURL: { chars: pixelProbe.sample.toDataURL.chars, approxBytes: pixelProbe.sample.toDataURL.approxBytes }
};
const toDataUrlBuf = Buffer.from(pixelProbe.sample.toDataURL.base64, 'base64');
writeFileSync(join(OUT_DIR, 'canvas-toDataURL.png'), toDataUrlBuf);
inPageEvidence.toDataURL.pngBytes = toDataUrlBuf.length;
inPageEvidence.toDataURL.sha1_12 = hash(toDataUrlBuf);

// 等引擎回到静止（相机缓动结束），否则「可见 / 隐藏」两张图会拍到不同位姿
let lastDraws = -1;
for (let i = 0; i < 40; i += 1) {
  const draws = await page.evaluate(() => window.__PROBE3D__?.draws ?? 0);
  if (draws === lastDraws) break;
  lastDraws = draws;
  await page.waitForTimeout(300);
}

// ---------------------------------------------------------------- 2) 合成对照（正确通道 + 假象对照）
const shots = {
  adbVisible: adbScreencap(),
  surfaceTrueVisible: Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })).data, 'base64'),
  surfaceFalseVisible: Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: false })).data, 'base64')
};
writeFileSync(join(OUT_DIR, 'adb-canvas-visible.png'), shots.adbVisible);
writeFileSync(join(OUT_DIR, 'cdp-fromSurface-true-canvas-visible.png'), shots.surfaceTrueVisible);
writeFileSync(join(OUT_DIR, 'cdp-fromSurface-false-canvas-visible.png'), shots.surfaceFalseVisible);

await page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  if (canvas) canvas.style.visibility = 'hidden';
});
await page.waitForTimeout(500);

shots.adbHidden = adbScreencap();
shots.surfaceTrueHidden = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })).data, 'base64');
writeFileSync(join(OUT_DIR, 'adb-canvas-hidden.png'), shots.adbHidden);
writeFileSync(join(OUT_DIR, 'cdp-fromSurface-true-canvas-hidden.png'), shots.surfaceTrueHidden);

await page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  if (canvas) canvas.style.visibility = '';
});

const comparisons = await page.evaluate(
  async ({ visAdb, hidAdb, visSurface, hidSurface, rect, viewW, viewH }) => {
    const load = (b64) =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = `data:image/png;base64,${b64}`;
      });
    const pixels = async (b64) => {
      const img = await load(b64);
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return { data: ctx.getImageData(0, 0, img.width, img.height).data, w: img.width, h: img.height };
    };
    const compare = async (aB64, bB64) => {
      const a = await pixels(aB64);
      const b = await pixels(bB64);
      if (a.w !== b.w || a.h !== b.h) return { error: `尺寸不同 ${a.w}x${a.h} vs ${b.w}x${b.h}` };
      const sx = Math.round((rect.x * a.w) / viewW);
      const ex = Math.round(((rect.x + rect.w) * a.w) / viewW);
      const sy = Math.round((rect.y * a.h) / viewH);
      const ey = Math.round(((rect.y + rect.h) * a.h) / viewH);
      let inDiff = 0, inTotal = 0, outDiff = 0, outTotal = 0;
      for (let y = 0; y < a.h; y += 1) {
        for (let x = 0; x < a.w; x += 1) {
          const i = (y * a.w + x) * 4;
          const changed = a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2];
          if (x >= sx && x < ex && y >= sy && y < ey) {
            inTotal += 1;
            if (changed) inDiff += 1;
          } else {
            outTotal += 1;
            if (changed) outDiff += 1;
          }
        }
      }
      return {
        imageSize: [a.w, a.h],
        // 画布外区域是稳定性对照：它应当≈0，这样画布区域的 0 才可信
        outsideCanvasRegion: { total: outTotal, diff: outDiff, diffPercent: +((outDiff / outTotal) * 100).toFixed(4) },
        total: inTotal,
        diff: inDiff,
        diffRatioPercent: +((inDiff / inTotal) * 100).toFixed(3)
      };
    };
    return {
      adbScreencap: await compare(visAdb, hidAdb),
      cdpFromSurfaceTrue: await compare(visSurface, hidSurface)
    };
  },
  {
    visAdb: shots.adbVisible.toString('base64'),
    hidAdb: shots.adbHidden.toString('base64'),
    visSurface: shots.surfaceTrueVisible.toString('base64'),
    hidSurface: shots.surfaceTrueHidden.toString('base64'),
    rect: canvasInfo.rect,
    viewW: canvasInfo.viewport[0],
    viewH: canvasInfo.viewport[1]
  }
);

const adbDiff = comparisons.adbScreencap;
const verdict = {
  // 判据：设备帧缓冲（= 用户看到的像素）里，画布区域「可见 vs 隐藏」差异 > 1% 才算"用户能看到 3D"
  userCanSee3d: (adbDiff.diffRatioPercent ?? 0) > 1,
  canvasContributesPixels: (adbDiff.diff ?? 0) > 0,
  screenshotPathShowsContribution: (comparisons.cdpFromSurfaceTrue.diff ?? 0) > 0,
  note:
    'canvasContributesPixels 取自设备帧缓冲（adb screencap）；screenshotPathShowsContribution 恒为 false 是抓屏通道限制，不代表渲染失败。'
};

console.log(
  JSON.stringify(
    {
      deviceApiBase: DEVICE_API_BASE,
      device: { cdpPort: CDP_PORT, adb: ADB, outDir: OUT_DIR },
      canvas: canvasInfo,
      inPageEvidence,
      compositing: {
        captureChannel: 'adb exec-out screencap -p',
        clip: { x: canvasInfo.rect.x, y: canvasInfo.rect.y, width: canvasInfo.rect.w, height: canvasInfo.rect.h },
        withCanvasHash: hash(shots.adbVisible),
        withoutCanvasHash: hash(shots.adbHidden),
        ...adbDiff,
        // 假象对照：同一次运行里 fromSurface:true 永远读 0（QA-BUG-040 的成因）
        control: { captureChannel: 'CDP Page.captureScreenshot fromSurface:true（Playwright page.screenshot）', ...comparisons.cdpFromSurfaceTrue }
      },
      verdict,
      renderMetrics: telemetry.slice(-3).map((body) => {
        try {
          return JSON.parse(body);
        } catch {
          return body;
        }
      })
    },
    null,
    2
  )
);
process.exit(verdict.userCanSee3d ? 0 : 1);
