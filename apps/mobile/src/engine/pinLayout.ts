/**
 * Pin 抽稀 / 优先级 / 间距 / 溢出的**纯函数**层（issue #41 D1 / D2 / D3 / D8）。
 *
 * 为什么单独抽出来：
 *  - 引擎 `SpaceViewportEngine.emitPins()` 每帧都在发原始投影，抽稀必须在「渲染前」做，
 *    不能塞回引擎（引擎只管几何，不该知道 DOM 的点击热区与可读性）；
 *  - 「优先级 + 稳定排序」必须是可单测的纯函数：排序里只要有一处依赖 `Map` 迭代顺序 /
 *    对象键顺序，同一份数据两次渲染就可能换顺序，这种回归在 e2e 里表现为「截图偶发不同」，
 *    很难定位。这里把**全部**比较键写死在 `comparePins()` 里，并以 `furnitureId` 做最终
 *    决胜键，保证同一输入集合的输出顺序完全确定。
 *
 * 口径（与 D 组验收逐条对应）：
 *  - D1：同屏 Pin ≤ {@link PIN_LIMIT}（S0 `width < 390` 为 {@link PIN_LIMIT_S0}），
 *        Pin 两两之间至少留 {@link PIN_MIN_GAP_PX}px 的空白（由 DOM 实测矩形判定）；
 *  - D2：优先级 = 选中/编辑目标 > 有临期 > 件数多 > `furnitureId` 字典序（稳定决胜）；
 *  - D3：被上限 / 间距挤掉的 Pin 进入 overflow，由 UI 聚合成 `+N`；
 *  - D8：Pin 宽度上限按视口档 120 / 160 / 200（token 在 style.css 的 `--pin-max-w`）。
 *
 * 这个文件**不碰 DOM**，也不 import 任何组件；DOM 实测那一步在 `SpaceCanvas.vue` 里，
 * 只调用这里的 {@link violatesMinGap} / {@link selectPins}。
 */

/** 常规档同屏 Pin 上限（D1：≤3） */
export const PIN_LIMIT = 3;
/** S0（`width < 390`）同屏 Pin 上限（D1：≤2） */
export const PIN_LIMIT_S0 = 2;
/** S0 的宽度阈值（与 C 组 6 档里的 360 / 411 分界一致；用 `<` 不含等号） */
export const PIN_S0_MAX_WIDTH = 390;
/** Pin 之间最小空白（px，D1） */
export const PIN_MIN_GAP_PX = 8;
/** Pin 宽度上限的视口分档（D8）：与 style.css `--pin-max-w` 的三档一一对应 */
export const PIN_MAX_WIDTH_TIERS = [
  { minWidth: 0, maxWidth: 120 },
  { minWidth: 390, maxWidth: 160 },
  { minWidth: 1024, maxWidth: 200 }
] as const;

/** `selectPins` 需要的最小字段（`ProjectedPin` 天然满足） */
export interface PinCandidate {
  furnitureId: string;
  itemCount: number;
  expiringCount: number;
  isSelected: boolean;
}

/** DOM 实测矩形（只留比较用到的四边，`getBoundingClientRect()` 直接可用） */
export interface PinRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 按视口宽度取同屏 Pin 上限（D1） */
export function pinLimitForViewport(viewportWidth: number): number {
  return viewportWidth < PIN_S0_MAX_WIDTH ? PIN_LIMIT_S0 : PIN_LIMIT;
}

/** 按视口宽度取 Pin 宽度上限（D8） */
export function pinMaxWidthForViewport(viewportWidth: number): number {
  let resolved: number = PIN_MAX_WIDTH_TIERS[0].maxWidth;
  for (const tier of PIN_MAX_WIDTH_TIERS) {
    if (viewportWidth >= tier.minWidth) resolved = tier.maxWidth;
  }
  return resolved;
}

/**
 * 优先级三元组（越大越优先，逐项比较）。
 *  - 第 0 位：选中 / 编辑目标（用户当前视线锚点，永远最先留）；
 *  - 第 1 位：有临期件（过期预警是「现在就要处理」的信息）；
 *  - 第 2 位：件数（信息密度高的柜子更值得占一个标签位）。
 */
export function pinPriority(pin: PinCandidate): readonly [number, number, number] {
  return [pin.isSelected ? 1 : 0, pin.expiringCount > 0 ? 1 : 0, pin.itemCount];
}

/** 稳定排序比较器：所有比较键都显式写在这里，最终以 `furnitureId` 决胜（D2） */
export function comparePins(a: PinCandidate, b: PinCandidate): number {
  const pa = pinPriority(a);
  const pb = pinPriority(b);
  for (let i = 0; i < pa.length; i += 1) {
    if (pa[i] !== pb[i]) return pb[i] - pa[i];
  }
  // 决胜键必须是「与输入顺序 / Map 迭代顺序无关」的确定性键。
  // 不用 localeCompare：不同 ICU / 语言环境对同一对 id 的比较结果可能不同（实测 zh 与 en 对
  // 数字/下划线的权重不一致），这里直接按 UTF-16 码元比较。
  if (a.furnitureId === b.furnitureId) return 0;
  return a.furnitureId < b.furnitureId ? -1 : 1;
}

/** 稳定排序后的副本（输入数组不被修改） */
export function sortPinsByPriority<T extends PinCandidate>(pins: readonly T[]): T[] {
  return [...pins].sort(comparePins);
}

export interface PinSelection<T extends PinCandidate> {
  /** 进入渲染的 Pin（已按优先级排序，长度 ≤ limit） */
  visible: T[];
  /** 被上限挤出的 Pin（按同样的优先级顺序，供 `+N` 面板列举） */
  overflow: T[];
  limit: number;
}

/**
 * 按上限抽稀（D1 / D2）。`limit` 由调用方按视口宽度算好
 * （{@link pinLimitForViewport}），这里不再读 `window`，纯函数可直接单测。
 */
export function selectPins<T extends PinCandidate>(
  pins: readonly T[],
  limit: number
): PinSelection<T> {
  const ordered = sortPinsByPriority(pins);
  const safeLimit = Math.max(0, Math.floor(limit));
  return {
    visible: ordered.slice(0, safeLimit),
    overflow: ordered.slice(safeLimit),
    limit: safeLimit
  };
}

/** 两矩形在某一轴上的空白（相交时为负） */
function axisGap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(bStart - aEnd, aStart - bEnd);
}

/**
 * 两 Pin 矩形是否**不满足** {@link PIN_MIN_GAP_PX} 的空白要求（D1）。
 *
 * 判定是「两个轴上的空白都 < 8px」才算太近：只要横向或纵向有 ≥8px 的空白，
 * 视觉上就已经分开了（Pin 是矩形标签，不是圆形热区）。
 */
export function violatesMinGap(a: PinRectLike, b: PinRectLike, minGap: number = PIN_MIN_GAP_PX): boolean {
  const gapX = axisGap(a.left, a.right, b.left, b.right);
  const gapY = axisGap(a.top, a.bottom, b.top, b.bottom);
  return gapX < minGap && gapY < minGap;
}

/** 两 Pin 矩形之间的实际空白（`max(gapX, gapY)`，可为负；断言报错时打印用） */
export function rectSeparation(a: PinRectLike, b: PinRectLike): number {
  return Math.max(
    axisGap(a.left, a.right, b.left, b.right),
    axisGap(a.top, a.bottom, b.top, b.bottom)
  );
}

export interface SpacingSelection<T extends PinCandidate> {
  visible: T[];
  /** 因间距不足被挤掉的（按优先级顺序） */
  dropped: T[];
}

/**
 * 一次完成「上限 + 间距」的贪心选择（D1）：按优先级从头扫，
 *  - 已选满 `limit` → 后面的全部 hidden；
 *  - 与已选的任一 Pin 间距不足 → 该 Pin hidden，**继续向下看**（后面的高间距候选可以补位）；
 *  - 量不到矩形 → 保守 hidden（宁可少一个标签，不要画到别的标签上）。
 *
 * 与 `applySpacing(selectPins(...))` 的区别：那条链路在「上限内两两冲突」时会把名额浪费掉
 * （3 个候选里两个挤在一起 ⇒ 只显示 2 个，哪怕第 4 个离得很远）。这里用全量候选一起贪心，
 * 名额可以补位。输入必须是**已按优先级排序**的全量候选（`sortPinsByPriority` 的输出）。
 */
/** 被隐藏的原因：额度用完 / 实测间距不足 / 还没量到矩形 */
export type PinHiddenReason = 'limit' | 'gap' | 'unmeasured';

export interface PinVisibility<T extends PinCandidate> {
  visible: T[];
  hidden: T[];
  /** 每个 hidden 的原因（与 `hidden` 同序；E2E 用它证明「少画的那些是被实测间距挤掉的」） */
  reasons: PinHiddenReason[];
  limit: number;
}

export function selectVisiblePins<T extends PinCandidate>(
  ordered: readonly T[],
  limit: number,
  rectOf: (pin: T) => PinRectLike | null,
  minGap: number = PIN_MIN_GAP_PX
): PinVisibility<T> {
  const safeLimit = Math.max(0, Math.floor(limit));
  const visible: T[] = [];
  const hidden: T[] = [];
  const reasons: PinHiddenReason[] = [];
  for (const pin of ordered) {
    if (visible.length >= safeLimit) {
      hidden.push(pin);
      reasons.push('limit');
      continue;
    }
    const rect = rectOf(pin);
    if (!rect) {
      hidden.push(pin);
      reasons.push('unmeasured');
      continue;
    }
    const conflict = visible.some((accepted) => {
      const acceptedRect = rectOf(accepted);
      return acceptedRect !== null && violatesMinGap(acceptedRect, rect, minGap);
    });
    if (conflict) {
      hidden.push(pin);
      reasons.push('gap');
    } else {
      visible.push(pin);
    }
  }
  return { visible, hidden, reasons, limit: safeLimit };
}

/**
 * 在「已按优先级排序」的候选里贪心保留：按优先级从头扫，
 * 与已保留的任一 Pin 间距不足就挤掉（低优先级的让位）。确定性由输入顺序保证。
 *
 * `rectOf` 返回 `null` 时（DOM 还没量到 / 节点被隐藏）保守地不保留该 Pin——
 * 宁可少一个标签，也不要在「量不到」的情况下把它画到别的标签上。
 */
export function applySpacing<T extends PinCandidate>(
  orderedVisible: readonly T[],
  rectOf: (pin: T) => PinRectLike | null,
  minGap: number = PIN_MIN_GAP_PX
): SpacingSelection<T> {
  const visible: T[] = [];
  const dropped: T[] = [];
  for (const pin of orderedVisible) {
    const rect = rectOf(pin);
    if (!rect) {
      dropped.push(pin);
      continue;
    }
    const conflict = visible.some((accepted) => {
      const acceptedRect = rectOf(accepted);
      return acceptedRect !== null && violatesMinGap(acceptedRect, rect, minGap);
    });
    if (conflict) dropped.push(pin);
    else visible.push(pin);
  }
  return { visible, dropped };
}

/** `+N` 聚合芯片的锚点（被聚合 Pin 的几何中心，确定性） */
export function overflowAnchor<T extends { x: number; y: number }>(
  aggregated: readonly T[]
): { x: number; y: number } | null {
  if (aggregated.length === 0) return null;
  let sumX = 0;
  let sumY = 0;
  for (const pin of aggregated) {
    sumX += pin.x;
    sumY += pin.y;
  }
  return { x: sumX / aggregated.length, y: sumY / aggregated.length };
}

/** 把芯片锚点限制在可视区内（左右各留半个芯片宽 + 一点边距） */
export function clampAnchor(
  anchor: { x: number; y: number },
  viewport: { width: number; height: number },
  padding = { x: 28, y: 24 }
): { x: number; y: number } {
  const minX = padding.x;
  const maxX = Math.max(minX, viewport.width - padding.x);
  const minY = padding.y;
  const maxY = Math.max(minY, viewport.height - padding.y);
  return {
    x: Math.min(maxX, Math.max(minX, anchor.x)),
    y: Math.min(maxY, Math.max(minY, anchor.y))
  };
}
