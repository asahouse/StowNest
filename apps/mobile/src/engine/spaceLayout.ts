import type { FurnitureTemplateType, Vec3 } from '@/types/spatial';

/**
 * 空间编辑器几何工具（纯函数，便于单测与引擎/Store 复用）。
 *
 * 规范来源：`docs/02-spatial-schema.md` §2
 * - 水平移动吸附步长 0.05 m（精调）；
 * - 绕 Y 轴旋转锁定为 0/90/180/270 四档；
 * - 房间原点位于地板几何中心，pos 为家具包围盒中心。
 */

/** 网格吸附步长（米） */
export const SPACE_GRID_STEP_M = 0.05;
/** 家具边缘距墙小于该阈值时吸附到墙面（米） */
export const SPACE_WALL_SNAP_M = 0.28;

export interface RoomFootprint {
  w: number;
  d: number;
}

export interface FurnitureTemplateInfo {
  label: string;
  size: Vec3;
}

/**
 * 参数化家具模板默认尺寸（与 docs/02-spatial-schema.md §3 一致）。
 * 新增家具时由前端按模板落一条默认尺寸，用户可再改。
 */
export const FURNITURE_TEMPLATES: Record<FurnitureTemplateType, FurnitureTemplateInfo> = {
  wardrobe_tall: { label: '高身立柜', size: [1.4, 2.2, 0.7] },
  drawer_unit: { label: '多层抽屉柜', size: [1.45, 1.3, 0.72] },
  bed_storage: { label: '储物箱床', size: [1.95, 0.56, 2.15] },
  desk: { label: '原木书桌', size: [1.25, 0.84, 0.72] },
  low_console: { label: '电视矮柜', size: [2.4, 0.68, 0.65] },
  wall_cabinet: { label: '墙面吊柜', size: [2.3, 0.88, 0.55] }
};

export const FURNITURE_TEMPLATE_OPTIONS = (
  Object.entries(FURNITURE_TEMPLATES) as Array<[FurnitureTemplateType, FurnitureTemplateInfo]>
).map(([type, info]) => ({ type, ...info }));

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/** 四舍五入到 3 位小数，避免浮点误差写进快照（0.1 + 0.2 之类）。 */
export function roundM(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  // 归一化 -0：吸附/夹紧后的 -0 与 0 数值等价，但 JSON 与断言里会造成噪音。
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function snapToGrid(value: number, step = SPACE_GRID_STEP_M): number {
  if (!Number.isFinite(value)) return 0;
  return roundM(Math.round(value / step) * step);
}

/** 把任意角度归一化到 0/90/180/270（90° 步进，负数也能正确回绕）。 */
export function normalizedRotationY(rotationY: number, delta = 0): 0 | 90 | 180 | 270 {
  const base = Number.isFinite(rotationY) ? rotationY : 0;
  const stepped = Math.round((base + delta) / 90) * 90;
  const mod = ((stepped % 360) + 360) % 360;
  return mod as 0 | 90 | 180 | 270;
}

/** 旋转 90° 后家具在房间平面上的有效占位（90/270 时宽深互换）。 */
export function footprintForRotation(size: Vec3, rotationY: number): RoomFootprint {
  const rotated = normalizedRotationY(rotationY) % 180 !== 0;
  return rotated ? { w: Math.abs(size[2]), d: Math.abs(size[0]) } : { w: Math.abs(size[0]), d: Math.abs(size[2]) };
}

export interface SnapFurnitureInput {
  pos: Vec3;
  size: Vec3;
  rotationY: number;
  roomSize: RoomFootprint;
  gridStep?: number;
  wallThreshold?: number;
}

/**
 * 家具拖动落点吸附：
 * 1) x/z 先吸附到 0.05 m 网格；
 * 2) 再夹紧在房间内（按旋转后的有效占位计算半宽/半深）；
 * 3) 若已贴近墙面（距离 ≤ wallThreshold），贴墙到零偏差，保证紧贴墙面。
 * y 保持传入值（落地家具/吊柜的竖直位置不在水平拖拽里改）。
 */
export function snapFurniturePosition(input: SnapFurnitureInput): Vec3 {
  const step = input.gridStep ?? SPACE_GRID_STEP_M;
  const wallThreshold = input.wallThreshold ?? SPACE_WALL_SNAP_M;
  const footprint = footprintForRotation(input.size, input.rotationY);
  const maxX = Math.max(0, input.roomSize.w / 2 - footprint.w / 2);
  const maxZ = Math.max(0, input.roomSize.d / 2 - footprint.d / 2);

  let x = clampNumber(snapToGrid(input.pos[0], step), -maxX, maxX);
  let z = clampNumber(snapToGrid(input.pos[2], step), -maxZ, maxZ);

  // 只有房间在该轴留出了足够空间时才做贴墙吸附，避免小房间里把家具强行推到某一侧。
  if (maxX >= wallThreshold && Math.abs(x) > step && maxX - Math.abs(x) <= wallThreshold) {
    x = Math.sign(x) * maxX;
  }
  if (maxZ >= wallThreshold && Math.abs(z) > step && maxZ - Math.abs(z) <= wallThreshold) {
    z = Math.sign(z) * maxZ;
  }

  return [roundM(x), roundM(input.pos[1]), roundM(z)];
}

/** 尺寸下限保护：拖动/输入 0 或负数会被后端 400，这里先在端侧收口到 0.1 m。 */
export function sanitizeFurnitureSize(size: Vec3): Vec3 {
  return [
    roundM(clampNumber(size[0] ?? 0.1, 0.1, 12)),
    roundM(clampNumber(size[1] ?? 0.1, 0.1, 12)),
    roundM(clampNumber(size[2] ?? 0.1, 0.1, 12))
  ];
}

/** 修改高度后保持「落地家具」贴地：原中心高度约等于旧高度一半时，同步改成新高度一半。 */
export function recenterFloorY(pos: Vec3, oldSize: Vec3, newSize: Vec3): Vec3 {
  const floorY = oldSize[1] / 2;
  const isFloorFurniture = Math.abs(pos[1] - floorY) <= 0.03;
  return [pos[0], isFloorFurniture ? roundM(newSize[1] / 2) : pos[1], pos[2]];
}

/** 墙面吊柜（ART-03 / PRD Q13）：默认悬空中心高度 1.75 m，且必须满足 y - h/2 >= 0 与 y >= 1.45 m。 */
export const WALL_CABINET_DEFAULT_Y = 1.75;
export const WALL_CABINET_MIN_Y = 1.45;

/** 家具默认中心高度：吊柜悬空 1.75 m（修复 ART-03），落地家具 y = h/2。 */
export function defaultFurnitureY(templateType: FurnitureTemplateType | undefined, size: Vec3): number {
  if (templateType === 'wall_cabinet') {
    return roundM(Math.max(WALL_CABINET_DEFAULT_Y, WALL_CABINET_MIN_Y, size[1] / 2));
  }
  return roundM(size[1] / 2);
}

/** 新家具默认摆在房间后墙中央（贴墙吸附后落库）。 */
export function defaultFurniturePlacement(
  size: Vec3,
  roomSize: RoomFootprint,
  templateType?: FurnitureTemplateType
): { pos: Vec3; rotationY: 0 } {
  const footprint = footprintForRotation(size, 0);
  const z = -roomSize.d / 2 + footprint.d / 2;
  const pos = snapFurniturePosition({
    pos: [0, defaultFurnitureY(templateType, size), z],
    size,
    rotationY: 0,
    roomSize
  });
  return { pos, rotationY: 0 };
}

/** 新抽屉默认尺寸：占家具内部宽/高的固定比例（与后端 createCompartment 的缺省口径一致）。 */
export function defaultCompartmentSize(furnitureSize: Vec3): Vec3 {
  return [
    roundM(Math.max(0.1, furnitureSize[0] * 0.84)),
    roundM(Math.max(0.1, Math.min(furnitureSize[1] * 0.42, 0.42))),
    roundM(Math.max(0.1, furnitureSize[2] * 0.82))
  ];
}
