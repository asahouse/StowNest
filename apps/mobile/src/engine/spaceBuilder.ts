import {
  FURNITURE_TEMPLATES,
  SPACE_GRID_STEP_M,
  defaultFurniturePlacement,
  defaultFurnitureY,
  footprintForRotation,
  normalizedRotationY,
  roundM,
  snapFurniturePosition,
  type RoomFootprint
} from '@/engine/spaceLayout';
import type {
  Furniture,
  FurnitureTemplateType,
  HouseholdRole,
  LayoutSource,
  Room,
  Vec3
} from '@/types/spatial';

/**
 * 「搭空间」（SpaceBuilder）纯函数层：所有可被单测锁定的规则都在这里。
 *
 * 规范来源：`space-builder-prd-2026-12-15.md`（Step 1/2/3、§6 状态矩阵、§9.3 layoutSource）
 * 与 `space-builder-interaction-spec-2026-12-15.md`。
 * 组件（SpaceBuilderSheet / SpaceCanvas）与 store 只做编排，不在 UI 层重复写死阈值。
 */

// ---------------------------------------------------------------------------
// 类型与常量
// ---------------------------------------------------------------------------

export type BuilderStep = 0 | 1 | 2 | 3;

/** 单边房间尺寸边界（PRD Q3 / AC-RM-03） */
export const ROOM_MIN_M = 1.5;
export const ROOM_MAX_M = 12;
/** 拖拽默认吸附 0.10 m（AC-RM-03） */
export const ROOM_DRAG_SNAP_M = 0.1;
/** 精调步进 0.05 m（与 SPACE_GRID_STEP_M 对齐） */
export const ROOM_FINE_SNAP_M = SPACE_GRID_STEP_M;
/** 房间/屋企名称上限（PRD §2.3 / §3.1） */
export const ROOM_NAME_MAX_LENGTH = 32;
export const HOUSEHOLD_NAME_MAX_LENGTH = 32;
/** 收纳格名称上限（PRD §5.2 / AC-CP-04） */
export const COMPARTMENT_NAME_MAX_LENGTH = 16;
/** 收纳格单层最小高度与相邻间隙（AC-CP-01） */
export const COMPARTMENT_MIN_HEIGHT_M = 0.12;
export const COMPARTMENT_GAP_M = 0.02;
/** 上下各预留 0.06 m 边距 → usableH = h - 0.12（PRD §5.1） */
export const COMPARTMENT_VERTICAL_INSET_M = 0.06;
/** 收纳格默认宽/深占家具比例（沿用 defaultCompartmentSize） */
export const COMPARTMENT_WIDTH_RATIO = 0.84;
export const COMPARTMENT_DEPTH_RATIO = 0.82;
/** 重叠面积公差（㎡）：≤0.001 视为不重叠（AC-FR-04） */
export const OVERLAP_AREA_TOLERANCE_SQM = 0.001;
/** 几何边界容差 */
export const GEOMETRY_EPSILON = 1e-6;

export const NEW_ROOM_DEFAULT_W = 5.0;
export const NEW_ROOM_DEFAULT_D = 4.5;

export interface RoomPreset {
  key: string;
  name: string;
  w: number;
  d: number;
}

/** Step 1 房型预设（PRD §3.1：5 张横向胶囊卡） */
export const ROOM_PRESETS: RoomPreset[] = [
  { key: 'master', name: '主卧', w: 4.2, d: 3.6 },
  { key: 'second', name: '次卧', w: 3.4, d: 3.0 },
  { key: 'living', name: '客厅', w: 5.0, d: 4.5 },
  { key: 'study', name: '书房', w: 3.0, d: 2.8 },
  { key: 'storage', name: '储物间', w: 2.2, d: 1.8 }
];

/** Step 3 快捷命名胶囊（项目负责人口径 5 枚） */
export const COMPARTMENT_NAME_PILLS = ['常备药', '证件', '换季衣物', '数码线材', '日常杂物'] as const;

// ---------------------------------------------------------------------------
// 权限（AC-ENT-06）
// ---------------------------------------------------------------------------

/** 权限口径唯一：OWNER / ADMIN 可编辑，MEMBER / VIEWER 只读。 */
export function canEditSpaceForRole(role: HouseholdRole | string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}

/** 只读角色中文提示（不出现英文角色缩写；PRD 缺口 6 术语去技术化） */
export function builderReadOnlyHint(role: HouseholdRole | string | null | undefined): string {
  if (role === 'VIEWER') return '当前为访客视角，请联系主理人或管理员搭建空间';
  return '当前为成员视角，请联系主理人或管理员搭建空间';
}

// ---------------------------------------------------------------------------
// 入口步解析（AC-ENT-02）
// ---------------------------------------------------------------------------

export interface BuilderEntryContext {
  /** 可见屋企数量（0 → E0-A 建屋企） */
  householdCount: number;
  /** 当前屋企房间数（0 → E0-B 拉房间） */
  roomCount: number;
  /** 当前房间家具数（0 → E0-C 摆家具） */
  activeFurnitureCount: number;
}

/**
 * 空态 CTA 与顶栏入口共用的入口步计算：
 * - 无屋企 → Step 0（内联建屋企后直达 Step 1）
 * - 有屋企无房间 → Step 1
 * - 其余（含 E0-C 空房 / 顶栏进入已有房间）→ Step 2
 */
export function resolveBuilderEntryStep(ctx: BuilderEntryContext): BuilderStep {
  if (!ctx.householdCount || ctx.householdCount <= 0) return 0;
  if (!ctx.roomCount || ctx.roomCount <= 0) return 1;
  return 2;
}

// ---------------------------------------------------------------------------
// 名称 / 数值校验
// ---------------------------------------------------------------------------

export interface NameValidation {
  ok: boolean;
  value: string;
  error: string;
}

export function characterLength(value: string): number {
  return Array.from(value).length;
}

export function validateRoomName(raw: string): NameValidation {
  const value = raw.trim();
  if (!value) return { ok: false, value, error: '请输入房间名称' };
  if (characterLength(value) > ROOM_NAME_MAX_LENGTH) {
    return { ok: false, value, error: `房间名称最多 ${ROOM_NAME_MAX_LENGTH} 个字` };
  }
  return { ok: true, value, error: '' };
}

export function validateHouseholdName(raw: string): NameValidation {
  const value = raw.trim();
  if (!value) return { ok: false, value, error: '请输入屋企名称' };
  if (characterLength(value) > HOUSEHOLD_NAME_MAX_LENGTH) {
    return { ok: false, value, error: `屋企名称最多 ${HOUSEHOLD_NAME_MAX_LENGTH} 个字` };
  }
  return { ok: true, value, error: '' };
}

export function validateCompartmentName(raw: string): NameValidation {
  const value = raw.trim();
  const max = COMPARTMENT_NAME_MAX_LENGTH;
  if (!value) return { ok: false, value, error: '请输入收纳格名称' };
  if (characterLength(value) > max) {
    return { ok: false, value, error: `收纳格名称最多 ${max} 个字` };
  }
  return { ok: true, value, error: '' };
}

export function round2(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function isRoomDimensionMultiple(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const steps = value / ROOM_FINE_SNAP_M;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

export interface RoomSizeValidation {
  ok: boolean;
  error: string;
}

export const ROOM_SIZE_RANGE_ERROR = `房间单边尺寸需在 ${ROOM_MIN_M.toFixed(2)} m ~ ${ROOM_MAX_M.toFixed(2)} m 之间`;

/** 校验已落库/草稿房间尺寸（AC-RM-03） */
export function validateRoomSize(w: number, d: number): RoomSizeValidation {
  for (const value of [w, d]) {
    if (!Number.isFinite(value)) {
      return { ok: false, error: ROOM_SIZE_RANGE_ERROR };
    }
    if (value < ROOM_MIN_M - 1e-9 || value > ROOM_MAX_M + 1e-9) {
      return { ok: false, error: ROOM_SIZE_RANGE_ERROR };
    }
    if (!isRoomDimensionMultiple(value)) {
      return { ok: false, error: '房间尺寸需为 0.05 m 的整数倍' };
    }
  }
  return { ok: true, error: '' };
}

/** 拖拽/步进吸附：默认 0.10 m，精调 0.05 m，并夹紧在 [1.50, 12.00]（AC-RM-03） */
export function snapRoomDimension(value: number, fine = false): number {
  const step = fine ? ROOM_FINE_SNAP_M : ROOM_DRAG_SNAP_M;
  if (!Number.isFinite(value)) return ROOM_MIN_M;
  const clamped = Math.max(ROOM_MIN_M, Math.min(ROOM_MAX_M, value));
  const snapped = Math.round(clamped / step) * step;
  return round2(Math.max(ROOM_MIN_M, Math.min(ROOM_MAX_M, snapped)));
}

export interface RoomInputParse {
  value: number | null;
  ok: boolean;
  error: string;
}

/** 表单精确输入解析：非数字/越界给出 role=alert 文案，不静默夹紧（AC-RM-05） */
export function parseRoomDimensionInput(raw: string | number): RoomInputParse {
  const text = typeof raw === 'number' ? String(raw) : raw.trim();
  if (!text) return { value: null, ok: false, error: ROOM_SIZE_RANGE_ERROR };
  const value = Number(text);
  if (!Number.isFinite(value)) {
    return { value: null, ok: false, error: ROOM_SIZE_RANGE_ERROR };
  }
  if (value < ROOM_MIN_M || value > ROOM_MAX_M) {
    return { value: null, ok: false, error: ROOM_SIZE_RANGE_ERROR };
  }
  return { value: round2(value), ok: true, error: '' };
}

/** 实时标尺文本（AC-RM-04）：`4.20 m × 3.60 m · 15.12 ㎡` */
export function formatRoomRuler(w: number, d: number): string {
  const ww = round2(w);
  const dd = round2(d);
  const area = round2(ww * dd);
  return `${ww.toFixed(2)} m × ${dd.toFixed(2)} m · ${area.toFixed(2)} ㎡`;
}

/** 面积口径：round(w × d, 2) */
export function roomAreaSqm(w: number, d: number): number {
  return round2(w * d);
}

// ---------------------------------------------------------------------------
// 家具摆放 / 碰撞 / 边界（Step 1 缩小阻断 & Step 2 家具合法）
// ---------------------------------------------------------------------------

export type FurnitureLike = Pick<Furniture, 'pos' | 'size' | 'rotationY'> & {
  id?: string;
  name?: string;
};

export interface FurnitureRect {
  x: number;
  z: number;
  w: number;
  d: number;
}

export function furnitureRect(item: Pick<FurnitureLike, 'pos' | 'size' | 'rotationY'>): FurnitureRect {
  const fp = footprintForRotation(item.size, item.rotationY);
  return { x: item.pos[0], z: item.pos[2], w: fp.w, d: fp.d };
}

export function rectOverlapArea(a: FurnitureRect, b: FurnitureRect): number {
  const overlapW = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const overlapD = Math.min(a.z + a.d / 2, b.z + b.d / 2) - Math.max(a.z - a.d / 2, b.z - b.d / 2);
  if (overlapW <= 0 || overlapD <= 0) return 0;
  return roundM(overlapW * overlapD);
}

export function furnitureRectsOverlap(a: FurnitureRect, b: FurnitureRect): boolean {
  return rectOverlapArea(a, b) > OVERLAP_AREA_TOLERANCE_SQM;
}

/** 家具是否完全在房间边界内（容忍 1e-6 浮点误差；AC-RM-06 / AC-FR-04） */
export function isFurnitureInRoom(
  item: Pick<FurnitureLike, 'pos' | 'size' | 'rotationY'>,
  room: RoomFootprint
): boolean {
  const fp = footprintForRotation(item.size, item.rotationY);
  return (
    Math.abs(item.pos[0]) + fp.w / 2 <= room.w / 2 + GEOMETRY_EPSILON &&
    Math.abs(item.pos[2]) + fp.d / 2 <= room.d / 2 + GEOMETRY_EPSILON
  );
}

/** 筛选出在目标房间尺寸下会越界的家具（Step 1 缩小阻断，AC-RM-06） */
export function findFurnitureOutOfBounds(
  furnitures: FurnitureLike[],
  room: RoomFootprint
): FurnitureLike[] {
  return furnitures.filter((f) => !isFurnitureInRoom(f, room));
}

export type PlacementViolation = 'rotation' | 'bounds' | 'overlap' | 'height';

export interface PlacementCheck {
  legal: boolean;
  reason: PlacementViolation | null;
  conflictName: string | null;
}

export interface PlacementCheckContext {
  roomSize: RoomFootprint;
  furnitures: FurnitureLike[];
  /** 忽略自身（改尺寸/旋转/拖拽已有家具时） */
  ignoreId?: string | null;
  /** 家具模板类型（吊柜等竖直约束用） */
  templateType?: FurnitureTemplateType;
}

/** 家具最终落位合法性：旋转枚举 + 边界 + 两两不重叠（公差 ≤0.001 ㎡） */
export function checkFurniturePlacement(
  candidate: Pick<FurnitureLike, 'pos' | 'size' | 'rotationY'>,
  ctx: PlacementCheckContext
): PlacementCheck {
  const rot = candidate.rotationY;
  if (rot !== 0 && rot !== 90 && rot !== 180 && rot !== 270) {
    return { legal: false, reason: 'rotation', conflictName: null };
  }
  if (!isFurnitureInRoom(candidate, ctx.roomSize)) {
    return { legal: false, reason: 'bounds', conflictName: null };
  }
  // 竖直约束（AC-FR-06）：任何家具底部不得低于地面；墙面吊柜同样满足 y - h/2 ≥ 0
  if (candidate.pos[1] - candidate.size[1] / 2 < -GEOMETRY_EPSILON) {
    return { legal: false, reason: 'height', conflictName: null };
  }
  const rect = furnitureRect(candidate);
  for (const other of ctx.furnitures) {
    if (ctx.ignoreId && other.id && other.id === ctx.ignoreId) continue;
    if (furnitureRectsOverlap(rect, furnitureRect(other))) {
      return { legal: false, reason: 'overlap', conflictName: other.name ?? null };
    }
  }
  return { legal: true, reason: null, conflictName: null };
}

export function placementViolationMessage(check: PlacementCheck): string {
  if (check.reason === 'overlap') {
    return check.conflictName
      ? `与「${check.conflictName}」位置重叠，请移动或旋转`
      : '与房间内其它家具位置重叠，请移动或旋转';
  }
  if (check.reason === 'bounds') return '超出房间边界';
  if (check.reason === 'height') return '吊柜/家具底部不能低于地面，请降低高度';
  if (check.reason === 'rotation') return '旋转角度只能为 0° / 90° / 180° / 270°';
  return '';
}

export interface PlacementCandidate {
  pos: Vec3;
  rotationY: 0 | 90 | 180 | 270;
}

/**
 * 为模板家具在房间内找一个合法默认落位：
 * 1) 优先后墙中央（defaultFurniturePlacement，吊柜 y = 1.75 m）；
 * 2) 否则按 0/90/180/270 遍历朝向，在房间内按 0.1 m 网格扫描第一个与现有家具不重叠的位置；
 * 3) 任一朝向都放不下 → 返回 null（调用方不创建，AC-FR-02）。
 */
export function findPlacementForTemplate(
  templateType: FurnitureTemplateType,
  size: Vec3,
  roomSize: RoomFootprint,
  furnitures: FurnitureLike[] = []
): PlacementCandidate | null {
  const rotations: Array<0 | 90 | 180 | 270> = [0, 90, 180, 270];
  const defaultY = defaultFurnitureY(templateType, size);
  for (const rotationY of rotations) {
    const fp = footprintForRotation(size, rotationY);
    if (fp.w > roomSize.w + GEOMETRY_EPSILON || fp.d > roomSize.d + GEOMETRY_EPSILON) continue;
    // 首选：后墙中央（仅在 rotation=0 时用既有默认落位，保持既有行为兼容）
    if (rotationY === 0) {
      const def = defaultFurniturePlacement(size, roomSize, templateType);
      const check = checkFurniturePlacement(
        { pos: def.pos, size, rotationY: def.rotationY },
        { roomSize, furnitures }
      );
      if (check.legal) return { pos: def.pos, rotationY: def.rotationY };
    }
    const maxX = Math.max(0, roomSize.w / 2 - fp.w / 2);
    const maxZ = Math.max(0, roomSize.d / 2 - fp.d / 2);
    // 扫描顺序：先靠后墙（z 从 -maxZ 递增），再从左到右；步长 0.1 m（0.05 的整数倍）。
    const step = 0.1;
    const xs: number[] = [0];
    for (let v = step; v <= maxX + 1e-9; v = roundM(v + step)) {
      xs.push(roundM(v), roundM(-v));
    }
    const zs: number[] = [];
    for (let v = -maxZ; v <= maxZ + 1e-9; v = roundM(v + step)) zs.push(roundM(v));
    if (zs.length === 0) zs.push(0);
    for (const z of zs) {
      for (const x of xs) {
        const pos = snapFurniturePosition({
          pos: [x, defaultY, z],
          size,
          rotationY,
          roomSize
        });
        if (Math.abs(pos[0] - x) > 0.051 || Math.abs(pos[2] - z) > 0.051) continue;
        const check = checkFurniturePlacement({ pos, size, rotationY }, { roomSize, furnitures });
        if (check.legal) return { pos, rotationY };
      }
    }
  }
  return null;
}

/**
 * 旋转/改尺寸后的候选家具是否合法（忽略自身，不写库）。
 * 返回规范化后的候选（含按新尺寸重算的落地 y 与网格吸附）。
 */
export function resolveFurnitureCandidate(
  current: FurnitureLike,
  patch: { pos?: Vec3; size?: Vec3; rotationY?: number },
  ctx: PlacementCheckContext
): { candidate: { pos: Vec3; size: Vec3; rotationY: 0 | 90 | 180 | 270 }; check: PlacementCheck } {
  const roomSize = ctx.roomSize;
  const size = (patch.size ?? current.size).map((v) => roundM(Math.max(0.1, Math.min(12, v)))) as Vec3;
  const rotationY = normalizedRotationY(patch.rotationY ?? current.rotationY);
  let pos: Vec3 = patch.pos ? ([...patch.pos] as Vec3) : ([...current.pos] as Vec3);
  // 落地家具高度变化时保持贴地（吊柜保持原中心 y）
  const oldFloorY = current.size[1] / 2;
  const isFloorFurniture = Math.abs(current.pos[1] - oldFloorY) <= 0.03;
  if (patch.size && isFloorFurniture && !patch.pos) {
    pos = [pos[0], roundM(size[1] / 2), pos[2]];
  }
  if (patch.pos) {
    // 水平拖动：吸附网格 + 房间夹紧 + 贴墙（保留原 y）
    const snapped = snapFurniturePosition({
      pos,
      size,
      rotationY,
      roomSize
    });
    pos = snapped;
  }
  const baseCtx: PlacementCheckContext = {
    roomSize,
    furnitures: ctx.furnitures,
    ignoreId: ctx.ignoreId ?? current.id ?? null,
    templateType: ctx.templateType
  };
  const check = checkFurniturePlacement({ pos, size, rotationY }, baseCtx);
  // 旋转/改尺寸后若越界，尝试夹紧到合法位置（保持旋转结果），最终仍越界/重叠则判非法
  if (!check.legal && check.reason === 'bounds') {
    pos = snapFurniturePosition({ pos, size, rotationY, roomSize });
  }
  const finalCheck = checkFurniturePlacement({ pos, size, rotationY }, baseCtx);
  return { candidate: { pos, size, rotationY }, check: finalCheck };
}

// ---------------------------------------------------------------------------
// 收纳格几何不变式（Step 3 / AC-CP-01）
// ---------------------------------------------------------------------------

export function compartmentUsableHeight(furnitureHeight: number): number {
  return Math.max(0, roundM(furnitureHeight - COMPARTMENT_VERTICAL_INSET_M * 2));
}

/** 最大格数 = floor(usableH / 0.12)，至少 1（AC-CP-01 / CP-02） */
export function maxCompartmentCount(furnitureHeight: number): number {
  const usable = compartmentUsableHeight(furnitureHeight);
  return Math.max(1, Math.floor((usable + 1e-9) / COMPARTMENT_MIN_HEIGHT_M));
}

export interface CompartmentSlot {
  localOffset: Vec3;
  size: Vec3;
}

/**
 * 均分布局（纯函数）：N 格沿高度均匀堆叠，间隙 ≥0.02 m，单层 ≥0.12 m，
 * 全部落在家具包围盒内（宽 0.84w / 深 0.82d）。
 */
export function equalizeCompartmentLayout(furnitureSize: Vec3, requestedCount: number): CompartmentSlot[] {
  const maxCount = maxCompartmentCount(furnitureSize[1]);
  const count = Math.max(1, Math.min(maxCount, Math.floor(requestedCount) || 1));
  const usable = compartmentUsableHeight(furnitureSize[1]);
  const totalGap = COMPARTMENT_GAP_M * (count - 1);
  const rawSlotH = (usable - totalGap) / count;
  // 向下取整到 0.001 m，绝不因四舍五入突破上边界；最小 0.12 m 保底。
  const slotH = roundM(Math.max(COMPARTMENT_MIN_HEIGHT_M, Math.floor(rawSlotH * 1000) / 1000));
  const w = roundM(Math.max(0.1, furnitureSize[0] * COMPARTMENT_WIDTH_RATIO));
  const d = roundM(Math.max(0.1, furnitureSize[2] * COMPARTMENT_DEPTH_RATIO));
  const firstCenterY = roundM(-furnitureSize[1] / 2 + COMPARTMENT_VERTICAL_INSET_M + slotH / 2);
  const slots: CompartmentSlot[] = [];
  for (let i = 0; i < count; i += 1) {
    const y = roundM(firstCenterY + i * (slotH + COMPARTMENT_GAP_M));
    slots.push({
      localOffset: [0, y, 0],
      size: [w, slotH, d]
    });
  }
  return slots;
}

export function isValidCompartmentGeometry(
  furnitureSize: Vec3,
  comp: { localOffset: Vec3; size: Vec3 }
): boolean {
  for (let axis = 0; axis < 3; axis += 1) {
    if (!Number.isFinite(comp.size[axis]) || comp.size[axis] <= 0) return false;
    if (
      Math.abs(comp.localOffset[axis]) + comp.size[axis] / 2 >
      furnitureSize[axis] / 2 + GEOMETRY_EPSILON
    ) {
      return false;
    }
  }
  return true;
}

/** 校验整组收纳格是否满足数量、包围盒与相邻间隙不变式（AC-CP-01 不变式锁） */
export function validateCompartmentLayout(
  furnitureSize: Vec3,
  compartments: Array<{ localOffset: Vec3; size: Vec3 }>
): { ok: boolean; error: string } {
  const count = compartments.length;
  if (count < 1) return { ok: false, error: '至少保留一格收纳空间' };
  const maxCount = maxCompartmentCount(furnitureSize[1]);
  if (count > maxCount) return { ok: false, error: `这件家具最多放 ${maxCount} 格` };
  for (const comp of compartments) {
    if (!isValidCompartmentGeometry(furnitureSize, comp)) {
      return { ok: false, error: '收纳格超出家具包围盒' };
    }
    if (comp.size[1] < COMPARTMENT_MIN_HEIGHT_M - GEOMETRY_EPSILON) {
      return { ok: false, error: `单层高度不能小于 ${COMPARTMENT_MIN_HEIGHT_M.toFixed(2)} m` };
    }
  }
  const sorted = [...compartments].sort((a, b) => a.localOffset[1] - b.localOffset[1]);
  for (let i = 1; i < sorted.length; i += 1) {
    const prevTop = sorted[i - 1].localOffset[1] + sorted[i - 1].size[1] / 2;
    const currBottom = sorted[i].localOffset[1] - sorted[i].size[1] / 2;
    if (currBottom - prevTop < COMPARTMENT_GAP_M - 1e-6) {
      return { ok: false, error: `相邻收纳格间隙不能小于 ${COMPARTMENT_GAP_M.toFixed(2)} m` };
    }
  }
  return { ok: true, error: '' };
}

// ---------------------------------------------------------------------------
// layoutSource（PRD §9.3 / AC-SC-02）
// ---------------------------------------------------------------------------

export const LAYOUT_SOURCES: LayoutSource[] = ['MANUAL', 'ESTIMATED', 'SCANNED'];
export const LAYOUT_SOURCE_LABELS: Record<LayoutSource, string> = {
  MANUAL: '手动',
  ESTIMATED: '估算',
  SCANNED: '扫描'
};

export function isLayoutSource(value: unknown): value is LayoutSource {
  return value === 'MANUAL' || value === 'ESTIMATED' || value === 'SCANNED';
}

/** DTO 缺省/非法一律视作 MANUAL（不依赖后端 B1 是否已加字段） */
export function normalizeLayoutSource(value: unknown): LayoutSource {
  return isLayoutSource(value) ? value : 'MANUAL';
}

export function layoutSourceLabel(value: unknown): string {
  return LAYOUT_SOURCE_LABELS[normalizeLayoutSource(value)];
}

export function layoutSourceOf(entity: { layoutSource?: LayoutSource } | null | undefined): LayoutSource {
  return normalizeLayoutSource(entity?.layoutSource);
}

// ---------------------------------------------------------------------------
// 模板 & 展示辅助
// ---------------------------------------------------------------------------

export const BUILDER_TEMPLATE_ORDER: FurnitureTemplateType[] = [
  'wardrobe_tall',
  'drawer_unit',
  'bed_storage',
  'desk',
  'low_console',
  'wall_cabinet'
];

export function builderTemplateOptions(): Array<{
  type: FurnitureTemplateType;
  label: string;
  size: Vec3;
}> {
  return BUILDER_TEMPLATE_ORDER.filter((type) => type in FURNITURE_TEMPLATES).map((type) => ({
    type,
    label: FURNITURE_TEMPLATES[type].label,
    size: [...FURNITURE_TEMPLATES[type].size] as Vec3
  }));
}

export function roomSizeSummary(room: Pick<Room, 'size'> | null | undefined): string {
  if (!room) return '';
  return `${round2(room.size.w).toFixed(2)} m × ${round2(room.size.d).toFixed(2)} m · ${round2(
    room.size.w * room.size.d
  ).toFixed(2)} ㎡`;
}

export const BUILDER_STEP_TITLES: Record<BuilderStep, string> = {
  0: '第 0 步 · 新建屋企',
  1: '第 1 步 · 拉出房间大小',
  2: '第 2 步 · 摆好家具',
  3: '第 3 步 · 增加收纳空间'
};
