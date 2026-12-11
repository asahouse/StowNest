import { afterEach, describe, expect, it } from 'vitest';
import {
  applyFontScale,
  FONT_SCALE_STEPS,
  installFontScale,
  normalizeFontScale,
  readRawFontScale
} from '@/services/fontScale';

type ScaleHost = {
  StowNestNative?: { getFontScale?: () => unknown };
  __STOWNEST_FONT_SCALE__?: unknown;
};

const host = window as unknown as ScaleHost;

afterEach(() => {
  delete host.StowNestNative;
  delete host.__STOWNEST_FONT_SCALE__;
  delete document.documentElement.dataset.fsScale;
});

describe('fontScale / normalizeFontScale（C7 clamp 100–130%）', () => {
  it('只输出 100 / 115 / 130 三档', () => {
    expect(FONT_SCALE_STEPS).toEqual([100, 115, 130]);
  });

  it('系统 0.85（85%）被抬到下限 100，不会缩小到 85', () => {
    expect(normalizeFontScale(0.85)).toBe(100);
    expect(normalizeFontScale('0.85')).toBe(100);
    expect(normalizeFontScale(85)).toBe(100);
  });

  it('系统 1.0 / 1.15 / 1.3 精确落到三档', () => {
    expect(normalizeFontScale(1.0)).toBe(100);
    expect(normalizeFontScale(1.15)).toBe(115);
    expect(normalizeFontScale(1.3)).toBe(130);
  });

  it('系统 1.5（150%）被夹在上限 130，不继续放大', () => {
    expect(normalizeFontScale(1.5)).toBe(130);
    expect(normalizeFontScale(150)).toBe(130);
    expect(normalizeFontScale(2)).toBe(130);
  });

  it('中间值按最近档归并（107.4 → 100 / 107.5 → 115 / 122.4 → 115 / 122.5 → 130）', () => {
    expect(normalizeFontScale(1.074)).toBe(100);
    expect(normalizeFontScale(1.075)).toBe(115);
    expect(normalizeFontScale(1.224)).toBe(115);
    expect(normalizeFontScale(1.225)).toBe(130);
  });

  it('缺失 / 非法值回退 100（不把 NaN 写进 DOM）', () => {
    expect(normalizeFontScale(undefined)).toBe(100);
    expect(normalizeFontScale(null)).toBe(100);
    expect(normalizeFontScale('abc')).toBe(100);
    expect(normalizeFontScale(0)).toBe(100);
    expect(normalizeFontScale(-1)).toBe(100);
  });
});

describe('fontScale / applyFontScale + 来源优先级', () => {
  it('applyFontScale 写 html[data-fs-scale]', () => {
    expect(applyFontScale(1.15)).toBe(115);
    expect(document.documentElement.dataset.fsScale).toBe('115');
    expect(applyFontScale(1.5)).toBe(130);
    expect(document.documentElement.dataset.fsScale).toBe('130');
  });

  it('原生桥优先于显式注入与预置属性', () => {
    document.documentElement.dataset.fsScale = '100';
    host.__STOWNEST_FONT_SCALE__ = 1.15;
    host.StowNestNative = { getFontScale: () => 1.3 };
    expect(readRawFontScale()).toBe(1.3);
    expect(applyFontScale()).toBe(130);
  });

  it('原生桥异常时退回显式注入，再退回预置属性', () => {
    document.documentElement.dataset.fsScale = '130';
    host.StowNestNative = {
      getFontScale: () => {
        throw new Error('bridge not ready');
      }
    };
    expect(applyFontScale()).toBe(130);

    host.__STOWNEST_FONT_SCALE__ = 1.15;
    expect(applyFontScale()).toBe(115);
  });

  it('installFontScale 启动即注入，并在 visibilitychange 回到前台时重读', () => {
    host.__STOWNEST_FONT_SCALE__ = 1.0;
    const uninstall = installFontScale();
    expect(document.documentElement.dataset.fsScale).toBe('100');

    host.__STOWNEST_FONT_SCALE__ = 1.3;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(document.documentElement.dataset.fsScale).toBe('130');

    uninstall();
    host.__STOWNEST_FONT_SCALE__ = 1.15;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(document.documentElement.dataset.fsScale).toBe('130');
  });
});
