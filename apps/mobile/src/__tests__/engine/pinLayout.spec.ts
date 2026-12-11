import { describe, expect, it } from 'vitest';
import {
  PIN_LIMIT,
  PIN_LIMIT_S0,
  PIN_MIN_GAP_PX,
  applySpacing,
  selectVisiblePins,
  clampAnchor,
  comparePins,
  overflowAnchor,
  pinLimitForViewport,
  pinMaxWidthForViewport,
  rectSeparation,
  selectPins,
  sortPinsByPriority,
  violatesMinGap,
  type PinCandidate,
  type PinRectLike
} from '@/engine/pinLayout';

/** 造一个 Pin 候选：默认无临期、1 件、未选中 */
function pin(overrides: Partial<PinCandidate> & { furnitureId: string }): PinCandidate {
  return {
    itemCount: 1,
    expiringCount: 0,
    isSelected: false,
    ...overrides
  };
}

function rect(left: number, top: number, width: number, height: number): PinRectLike {
  return { left, top, right: left + width, bottom: top + height };
}

describe('D1 同屏 Pin 上限（≤3 / S0<390 ≤2）', () => {
  it('视口 360（S0）上限 2，389 仍是 2，390 起回到 3', () => {
    expect(pinLimitForViewport(360)).toBe(PIN_LIMIT_S0);
    expect(pinLimitForViewport(389)).toBe(PIN_LIMIT_S0);
    expect(pinLimitForViewport(390)).toBe(PIN_LIMIT);
    expect(pinLimitForViewport(1440)).toBe(PIN_LIMIT);
  });

  it('4 个 Pin 在 S0 只留 2 个、在 S1 只留 3 个，其余进 overflow', () => {
    const pins = ['a', 'b', 'c', 'd'].map((id) => pin({ furnitureId: id }));
    expect(selectPins(pins, pinLimitForViewport(360)).visible).toHaveLength(2);
    expect(selectPins(pins, pinLimitForViewport(360)).overflow).toHaveLength(2);
    expect(selectPins(pins, pinLimitForViewport(411)).visible).toHaveLength(3);
    expect(selectPins(pins, pinLimitForViewport(411)).overflow).toHaveLength(1);
  });

  it('间距判据：两轴空白都 <8px 才算太近（横向或纵向 ≥8px 即已分开）', () => {
    const a = rect(0, 0, 100, 40);
    expect(violatesMinGap(a, rect(100, 0, 100, 40))).toBe(true); // 贴边：gapX=0、gapY=0 都 <8 → 太近
    expect(violatesMinGap(rect(0, 0, 100, 40), rect(107, 0, 100, 40))).toBe(true); // 水平间距 7px
    expect(violatesMinGap(rect(0, 0, 100, 40), rect(108, 0, 100, 40))).toBe(false); // 水平间距 8px
    expect(violatesMinGap(rect(0, 0, 100, 40), rect(0, 47, 100, 40))).toBe(true); // 垂直间距 7px
    expect(violatesMinGap(rect(0, 0, 100, 40), rect(0, 48, 100, 40))).toBe(false); // 垂直间距 8px
    expect(rectSeparation(rect(0, 0, 100, 40), rect(0, 48, 100, 40))).toBe(PIN_MIN_GAP_PX);
  });
});

describe('D2 优先级 + 稳定排序', () => {
  it('选中 > 临期 > 件数多 > furnitureId 字典序', () => {
    const selected = pin({ furnitureId: 'z', isSelected: true });
    const expiring = pin({ furnitureId: 'y', expiringCount: 1 });
    const many = pin({ furnitureId: 'x', itemCount: 9 });
    const few = pin({ furnitureId: 'w', itemCount: 1 });
    expect(sortPinsByPriority([few, many, expiring, selected]).map((p) => p.furnitureId)).toEqual([
      'z',
      'y',
      'x',
      'w'
    ]);
  });

  it('同优先级按 furnitureId 决胜（与输入顺序无关）', () => {
    const a = pin({ furnitureId: 'a' });
    const b = pin({ furnitureId: 'b' });
    expect(comparePins(a, b)).toBeLessThan(0);
    expect(sortPinsByPriority([b, a]).map((p) => p.furnitureId)).toEqual(['a', 'b']);
    expect(sortPinsByPriority([a, b]).map((p) => p.furnitureId)).toEqual(['a', 'b']);
  });

  it('同一数据多次渲染顺序一致（打乱输入 100 次，输出恒等）', () => {
    const base = ['f1', 'f2', 'f3', 'f4', 'f5'].map((id, index) =>
      pin({ furnitureId: id, itemCount: index % 3, expiringCount: index % 2 === 0 ? 1 : 0 })
    );
    const expected = sortPinsByPriority(base).map((p) => p.furnitureId);
    for (let round = 0; round < 100; round += 1) {
      // 每次用不同确定性洗牌（避免 Math.random，测试本身也要可重放）
      const shuffled = [...base].sort((x, y) => ((round * 7 + x.furnitureId.charCodeAt(1)) % 5) - ((round * 7 + y.furnitureId.charCodeAt(1)) % 5));
      expect(sortPinsByPriority(shuffled).map((p) => p.furnitureId)).toEqual(expected);
    }
  });

  it('Map 迭代顺序不影响结果：候选以 Map.values() 打乱注入', () => {
    const byId = new Map<string, PinCandidate>();
    byId.set('f9', pin({ furnitureId: 'f9', itemCount: 2 }));
    byId.set('f1', pin({ furnitureId: 'f1', itemCount: 2 }));
    byId.set('f5', pin({ furnitureId: 'f5', itemCount: 2 }));
    expect(sortPinsByPriority([...byId.values()]).map((p) => p.furnitureId)).toEqual([
      'f1',
      'f5',
      'f9'
    ]);
  });
});

describe('D3 溢出聚合锚点', () => {
  it('空集合没有锚点；有集合时取几何中心（与顺序无关）', () => {
    expect(overflowAnchor([])).toBeNull();
    const a = { x: 10, y: 20 };
    const b = { x: 30, y: 60 };
    expect(overflowAnchor([a, b])).toEqual({ x: 20, y: 40 });
    expect(overflowAnchor([b, a])).toEqual({ x: 20, y: 40 });
  });

  it('锚点被夹在视口内（不把 +N 画到屏幕外）', () => {
    expect(clampAnchor({ x: -50, y: -50 }, { width: 360, height: 640 })).toEqual({ x: 28, y: 24 });
    expect(clampAnchor({ x: 9999, y: 9999 }, { width: 360, height: 640 })).toEqual({
      x: 332,
      y: 616
    });
    expect(clampAnchor({ x: 180, y: 300 }, { width: 360, height: 640 })).toEqual({ x: 180, y: 300 });
  });
});

describe('D8 Pin 宽度上限分档 120/160/200', () => {
  it('S0 120 / S1 160 / 桌面 200，且分界与 style.css token 一致', () => {
    expect(pinMaxWidthForViewport(360)).toBe(120);
    expect(pinMaxWidthForViewport(389)).toBe(120);
    expect(pinMaxWidthForViewport(390)).toBe(160);
    expect(pinMaxWidthForViewport(768)).toBe(160);
    expect(pinMaxWidthForViewport(1023)).toBe(160);
    expect(pinMaxWidthForViewport(1024)).toBe(200);
    expect(pinMaxWidthForViewport(1440)).toBe(200);
  });
});

describe('D1 上限 + 间距一次贪心（selectVisiblePins）', () => {
  it('名额可补位：前两个挤在一起时，第三个远距离候选仍能补上空位', () => {
    const rects = new Map<string, PinRectLike>([
      ['a', rect(0, 0, 100, 40)],
      ['b', rect(6, 4, 100, 40)],
      ['c', rect(300, 0, 100, 40)]
    ]);
    const ordered = ['a', 'b', 'c'].map((id) => pin({ furnitureId: id }));
    const { visible, hidden } = selectVisiblePins(ordered, 3, (p) => rects.get(p.furnitureId) ?? null);
    expect(visible.map((p) => p.furnitureId)).toEqual(['a', 'c']);
    expect(hidden.map((p) => p.furnitureId)).toEqual(['b']);
  });

  it('超过上限的一律 hidden（即使空位「看起来」够）', () => {
    const rects = new Map<string, PinRectLike>([
      ['a', rect(0, 0, 100, 40)],
      ['b', rect(200, 0, 100, 40)],
      ['c', rect(400, 0, 100, 40)]
    ]);
    const ordered = ['a', 'b', 'c'].map((id) => pin({ furnitureId: id }));
    const { visible, hidden } = selectVisiblePins(ordered, 2, (p) => rects.get(p.furnitureId) ?? null);
    expect(visible.map((p) => p.furnitureId)).toEqual(['a', 'b']);
    expect(hidden.map((p) => p.furnitureId)).toEqual(['c']);
  });
});

describe('D1 间距贪心（applySpacing）', () => {
  const rects = new Map<string, PinRectLike>([
    ['a', rect(0, 0, 100, 40)],
    ['b', rect(10, 8, 100, 40)], // 与 a 太近
    ['c', rect(300, 0, 100, 40)] // 与 a / b 都够远
  ]);
  const ordered = ['a', 'b', 'c'].map((id) => pin({ furnitureId: id }));
  const rectOf = (p: PinCandidate) => rects.get(p.furnitureId) ?? null;

  it('低优先级让位，保留的 Pin 两两 ≥8px', () => {
    const { visible, dropped } = applySpacing(ordered, rectOf);
    expect(visible.map((p) => p.furnitureId)).toEqual(['a', 'c']);
    expect(dropped.map((p) => p.furnitureId)).toEqual(['b']);
  });

  it('量不到的 Pin 保守不保留（不会画到别人的标签上）', () => {
    const { visible, dropped } = applySpacing(ordered, (p) =>
      p.furnitureId === 'c' ? null : rectOf(p)
    );
    expect(visible.map((p) => p.furnitureId)).toEqual(['a']);
    expect(dropped.map((p) => p.furnitureId)).toEqual(['b', 'c']);
  });
});
