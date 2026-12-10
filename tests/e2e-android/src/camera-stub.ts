/**
 * 相机测试桩（层 2/端侧扫码闭环用）：把 Capacitor `Camera.getPhoto` 替换成**确定性图片**。
 *
 * 为什么需要它：
 * - `PhotoScanModal.takeRealPhoto()` 真机路径会走 `nativeBridge.captureCompartmentPhoto()` →
 *   `Camera.getPhoto({ source: CameraSource.Prompt })`，在 Android 上弹出系统「拍照 / 从相册选」原生选择器。
 *   那是一次 GUI 交互，模拟器上既不可重复（取决人手点）、又会抢焦点导致 WebView 停止合成，
 *   与「不得依赖人工点击」的验收口径冲突；
 * - 因此这里在**当前 WebView 会话内存里**给 `window.Capacitor.nativePromise` 包一层：
 *   只拦截 `Camera.getPhoto`，返回一张按字节确定性生成的 PNG `dataUrl`，其它插件调用原样透传。
 *
 * 红线自查：
 * - 不修改任何业务源码（`apps/mobile/src/**`、`apps/mobile/android/**` 均未动）；
 * - 不写 `VITE_E2E_HOOKS`、不加 `data-testid`、不进构建产物 —— 桩只在 Playwright 用 CDP 注入到运行时，
 *   页面重载即失效（`resetToAuthPanel`/`reload` 之后需要重新安装，见 `installCameraStub`）；
 * - 相机原生路径本身由层 3（真机回归）负责，本模块只保证「识别 → 入库 → 3D 定位」这段在端侧可重复执行。
 *
 * 复现性：图片由固定算法生成（同一份代码 → 同一份字节），哈希在用例里打印并写进报告，不做跨机器硬编码。
 */
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

import type { Page } from '@playwright/test';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** CRC-32（PNG 规范要求的 chunk 校验）。 */
function crc32(input: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of input) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

/**
 * 画一张「抽屉俯拍照」：暖木底 + 抽屉内衬 + 两个物件轮廓 + 顶部标签带。
 *
 * 纯像素运算，无第三方依赖：目的是给端侧一条**真实可解码的图片**（<img>.naturalWidth 会校验），
 * 而不是随便塞一段 base64 字符串。
 */
export function buildDrawerPhotoPng(width = 320, height = 240): Buffer {
  const stride = width * 3 + 1; // 每行 1 字节 filter 类型 + RGB
  const raw = Buffer.alloc(stride * height, 0);

  const put = (x: number, y: number, r: number, g: number, b: number): void => {
    const offset = y * stride + 1 + x * 3;
    raw[offset] = r;
    raw[offset + 1] = g;
    raw[offset + 2] = b;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // 暖木底（自上而下轻微渐变）
      const shade = 226 - Math.round((y / height) * 22);
      let r = shade;
      let g = shade - 18;
      let b = shade - 40;

      // 抽屉内衬（内缩 24px，米白）
      const inset = 24;
      if (x > inset && x < width - inset && y > inset && y < height - inset) {
        r = 244;
        g = 240;
        b = 231;
        // 抽屉内衬下沿阴影
        if (y > height - inset - 14) {
          r -= 12;
          g -= 14;
          b -= 16;
        }
      }

      // 顶部标签带（赤陶色，与 App 主色一致）
      if (y < 18) {
        r = 212;
        g = 107;
        b = 67;
      }

      put(x, y, r, g, b);
    }
  }

  // 物件 A：药盒轮廓（左侧，占 1/4 区域）
  for (let y = 60; y < 150; y += 1) {
    for (let x = 52; x < 150; x += 1) {
      put(x, y, 244, 246, 250);
    }
  }
  // 物件 A 的封口线
  for (let x = 52; x < 150; x += 1) {
    put(x, 96, 158, 168, 182);
  }

  // 物件 B：湿巾袋轮廓（右侧）
  for (let y = 84; y < 168; y += 1) {
    for (let x = 176; x < 272; x += 1) {
      put(x, y, 214, 236, 228);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

export interface CameraStub {
  /** 供 `<img src>` 使用的 data URL。 */
  dataUrl: string;
  /** 图片原始尺寸（用例用它校验 `<img>.naturalWidth`，证明是能解码的真图片）。 */
  width: number;
  height: number;
  byteLength: number;
  /** 图片字节 sha256（写进日志/报告，便于跨轮比对同一张桩图）。 */
  sha256: string;
}

/** 生成确定性的「抽屉照片」桩。 */
export function buildCameraStub(width = 320, height = 240): CameraStub {
  const png = buildDrawerPhotoPng(width, height);
  return {
    dataUrl: `data:image/png;base64,${png.toString('base64')}`,
    width,
    height,
    byteLength: png.length,
    sha256: createHash('sha256').update(png).digest('hex')
  };
}

interface StubWindow extends Window {
  Capacitor?: {
    nativePromise?: (plugin: string, method: string, options: unknown) => Promise<unknown>;
    isNativePlatform?: () => boolean;
  };
  __STOWNEST_QA_CAMERA__?: { calls: string[]; installedAt: number };
}

/**
 * 在当前 WebView 页面里装上相机桩（幂等；页面重载后需重新调用）。
 *
 * 只包一层 `Capacitor.nativePromise`：`Camera.getPhoto` 直接返回桩图，其他插件（LocalNotifications /
 * Haptics / SystemBars）调用原样透传给原生桥，避免副作用。
 */
export async function installCameraStub(page: Page, stub: CameraStub): Promise<{ nativePlatform: boolean }> {
  return page.evaluate((payload: { dataUrl: string }) => {
    const host = window as StubWindow;
    const capacitor = host.Capacitor;
    if (!capacitor || typeof capacitor.nativePromise !== 'function') {
      throw new Error('页面上没有 Capacitor.nativePromise：WebView 原生桥未就绪，相机桩无法安装');
    }
    const original = capacitor.nativePromise.bind(capacitor);
    const calls: string[] = [];
    host.__STOWNEST_QA_CAMERA__ = { calls, installedAt: Date.now() };
    capacitor.nativePromise = (plugin: string, method: string, options: unknown) => {
      calls.push(`${plugin}.${method}`);
      if (plugin === 'Camera' && method === 'getPhoto') {
        return Promise.resolve({ dataUrl: payload.dataUrl, format: 'png', saved: false });
      }
      return original(plugin, method, options);
    };
    return { nativePlatform: capacitor.isNativePlatform?.() === true };
  }, { dataUrl: stub.dataUrl });
}

/** 读取桩的调用记录（证明图片确实是从 Capacitor 相机通道拿到的）。 */
export async function cameraStubCalls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const host = window as StubWindow;
    return host.__STOWNEST_QA_CAMERA__?.calls ?? [];
  });
}
