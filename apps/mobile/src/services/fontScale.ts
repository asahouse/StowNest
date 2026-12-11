/**
 * 系统字号档注入（issue #41 §2.1 / C7）。
 *
 * 链路：原生 `Configuration.fontScale`（0.85 / 1.0 / 1.15 / 1.3 / 1.5 …）
 *   → Android MainActivity 的 `StowNestNative.getFontScale()` JS 接口
 *   → 本模块 clamp 到 [1.0, 1.3] 并归到 100 / 115 / 130 三档
 *   → 写 `document.documentElement.dataset.fsScale`（style.css 的 token 覆盖按它生效）。
 *
 * 为什么不在 CSS 里用 `rem` 跟系统缩放：WebView 的 textZoom 只放大文字不重排（§2.1 第 1 条），
 * 所以原生侧强制 `textZoom = 100`，字号只认这张静态 token 表。
 *
 * 取值兼容三种来源（优先级从高到低）：
 *   1. 原生桥 `window.StowNestNative.getFontScale()`（真机）；
 *   2. `window.__STOWNEST_FONT_SCALE__`（E2E / 调试显式注入）；
 *   3. 页面已有的 `html[data-fs-scale]`（E2E init script 预置，A 组 09/09b 沿用）。
 */

export type FontScaleStep = 100 | 115 | 130;

export const FONT_SCALE_STEPS: readonly FontScaleStep[] = [100, 115, 130];

/** 低于 107.5% 归 100，低于 122.5% 归 115，其余归 130（clamp 之后）。 */
export function normalizeFontScale(raw: unknown): FontScaleStep {
  const parsed =
    typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseFloat(raw) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return 100;

  // 原生给的是 ratio（1.15），调试注入可能给百分比（115）；>3 一律按百分比理解。
  const ratio = parsed > 3 ? parsed / 100 : parsed;
  const clamped = Math.min(1.3, Math.max(1.0, ratio));
  const percent = clamped * 100;
  if (percent < 107.5) return 100;
  if (percent < 122.5) return 115;
  return 130;
}

type NativeFontScaleHost = {
  StowNestNative?: { getFontScale?: () => unknown };
  __STOWNEST_FONT_SCALE__?: unknown;
};

export function readRawFontScale(): unknown {
  if (typeof window === 'undefined') return undefined;
  const host = window as unknown as NativeFontScaleHost;

  try {
    const nativeValue = host.StowNestNative?.getFontScale?.();
    if (nativeValue !== undefined && nativeValue !== null) return nativeValue;
  } catch {
    // 真机接口异常 → 退回显式注入 / 预置属性，不阻断启动
  }

  if (host.__STOWNEST_FONT_SCALE__ !== undefined) return host.__STOWNEST_FONT_SCALE__;

  const preset = document.documentElement.dataset.fsScale;
  return preset ?? undefined;
}

/** 把原始 fontScale 落到 `html[data-fs-scale]`，返回最终档位（供日志 / 断言）。 */
export function applyFontScale(raw: unknown = readRawFontScale()): FontScaleStep {
  const step = normalizeFontScale(raw);
  document.documentElement.dataset.fsScale = String(step);
  return step;
}

/**
 * 启动时注入，并在回到前台时重读（用户可能在系统设置里改了字号）。
 * 返回清理函数，便于单测/热重载。
 */
export function installFontScale(): () => void {
  applyFontScale();

  const reapply = (): void => {
    applyFontScale();
  };
  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') reapply();
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('focus', reapply);
  window.addEventListener('resize', reapply);

  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('focus', reapply);
    window.removeEventListener('resize', reapply);
  };
}
