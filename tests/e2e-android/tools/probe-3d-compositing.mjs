#!/usr/bin/env node
/**
 * 端侧 3D 渲染探针（只读诊断，不属于任何 spec）。
 *
 * 目的：把「3D 视口到底画出来没有」从主观判断变成可复现的读数。三件事一起做：
 *  1) 取 WebGL 上下文信息（renderer / context lost / drawingBuffer 尺寸）；
 *  2) **合成对照**：同一区域「画布可见」vs「画布 visibility:hidden」两张截图逐像素比对 ——
 *     差值为 0 说明 WebGL 画布对屏幕没有任何可见贡献；
 *  3) 拖动画布触发引擎 tick，截获 `/telemetry/frontend` 上报的 `drawCalls/geometries/frameMs` ——
 *     说明引擎**确实在画**（有 draw call），可与第 2 步的「看不见」并列，区分「没画」与「画了但没合成」。
 *
 * 用法（设备已装 debug 包、App 在前台、adb forward 已建立）：
 *   node tools/probe-3d-compositing.mjs            # 默认 CDP 9222
 *   STOWNEST_CDP_PORT=9223 node tools/probe-3d-compositing.mjs
 */
import { createHash } from 'node:crypto';

import { chromium } from '@playwright/test';

// 与 src/env.ts 保持同口径（这里不直接 import TS，避免 .mjs 需要额外 loader）
const CDP_PORT = Number(process.env.STOWNEST_CDP_PORT ?? 9222);
const DEVICE_API_BASE = process.env.STOWNEST_DEVICE_API_BASE ?? 'https://10.0.2.2:8443/api/v1';

const clip = { x: 0, y: Math.round(90), width: 400, height: 240 };
const hash = (buf) => createHash('sha1').update(buf).digest('hex').slice(0, 12);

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

const canvasInfo = await page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  if (!canvas) return { error: 'no-canvas' };
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  const rect = canvas.getBoundingClientRect();
  const debugInfo = gl?.getExtension('WEBGL_debug_renderer_info');
  return {
    attrSize: [canvas.width, canvas.height],
    cssSize: [Math.round(rect.width), Math.round(rect.height)],
    dpr: window.devicePixelRatio,
    glVersion: gl?.getParameter(gl.VERSION) ?? null,
    glRenderer: gl && debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : null,
    contextLost: gl ? gl.isContextLost() : null,
    canvasVisible: getComputedStyle(canvas).visibility
  };
});

const withCanvas = await page.screenshot({ clip, animations: 'disabled', timeout: 15_000 });
await page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  if (canvas) canvas.style.visibility = 'hidden';
});
await page.waitForTimeout(400);
const withoutCanvas = await page.screenshot({ clip, animations: 'disabled', timeout: 15_000 });
await page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  if (canvas) canvas.style.visibility = '';
});

const pixelDiff = await page.evaluate(
  async ({ a, b }) => {
    const load = (base64) =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = `data:image/png;base64,${base64}`;
      });
    const [imgA, imgB] = await Promise.all([load(a), load(b)]);
    const scratch = document.createElement('canvas');
    scratch.width = imgA.width;
    scratch.height = imgA.height;
    const ctx = scratch.getContext('2d');
    ctx.drawImage(imgA, 0, 0);
    const dataA = ctx.getImageData(0, 0, scratch.width, scratch.height).data;
    ctx.clearRect(0, 0, scratch.width, scratch.height);
    ctx.drawImage(imgB, 0, 0);
    const dataB = ctx.getImageData(0, 0, scratch.width, scratch.height).data;
    let diff = 0;
    for (let i = 0; i < dataA.length; i += 4) {
      if (dataA[i] !== dataB[i] || dataA[i + 1] !== dataB[i + 1] || dataA[i + 2] !== dataB[i + 2]) diff += 1;
    }
    const total = dataA.length / 4;
    return { total, diff, diffRatioPercent: Number(((diff / total) * 100).toFixed(3)) };
  },
  { a: withCanvas.toString('base64'), b: withoutCanvas.toString('base64') }
);

// 拖动画布：引擎缓动会持续 tick，>4.5s 后上报一帧 render metrics（drawCalls/geometries）
await page.mouse.move(200, 250);
await page.mouse.down();
for (let step = 0; step < 20; step += 1) {
  await page.mouse.move(200 + step * 6, 250 + step * 3);
  await page.waitForTimeout(80);
}
await page.mouse.up();
await page.waitForTimeout(8_000);

console.log(
  JSON.stringify(
    {
      deviceApiBase: DEVICE_API_BASE,
      canvas: canvasInfo,
      compositing: {
        clip,
        withCanvasHash: hash(withCanvas),
        withoutCanvasHash: hash(withoutCanvas),
        ...pixelDiff,
        canvasContributesPixels: pixelDiff.diff > 0
      },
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
process.exit(0);
