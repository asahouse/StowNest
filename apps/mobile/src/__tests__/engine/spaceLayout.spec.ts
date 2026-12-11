import { describe, expect, it } from 'vitest';
import {
  SPACE_GRID_STEP_M,
  defaultCompartmentSize,
  defaultFurniturePlacement,
  footprintForRotation,
  normalizedRotationY,
  recenterFloorY,
  sanitizeFurnitureSize,
  snapFurniturePosition,
  snapToGrid
} from '@/engine/spaceLayout';
import type { Vec3 } from '@/types/spatial';

const ROOM = { w: 5.4, d: 4.8 };

describe('spaceLayout（PKG-03 拖拽吸附 / 90° 旋转几何）', () => {
  it('0.05m 网格吸附使用四舍五入且消除浮点尾差', () => {
    expect(SPACE_GRID_STEP_M).toBe(0.05);
    expect(snapToGrid(0.1234)).toBe(0.1);
    expect(snapToGrid(-0.1234)).toBe(-0.1);
    expect(snapToGrid(0.1 + 0.2)).toBe(0.3);
    expect(snapToGrid(1.379)).toBe(1.4);
  });

  it('旋转只允许 90° 步进并正确回绕负数', () => {
    expect(normalizedRotationY(0, 90)).toBe(90);
    expect(normalizedRotationY(270, 90)).toBe(0);
    expect(normalizedRotationY(0, -90)).toBe(270);
    expect(normalizedRotationY(95)).toBe(90);
  });

  it('90/270 度时有效占位的宽深互换，180 度不换', () => {
    const size: Vec3 = [1.45, 1.3, 0.72];
    expect(footprintForRotation(size, 0)).toEqual({ w: 1.45, d: 0.72 });
    expect(footprintForRotation(size, 90)).toEqual({ w: 0.72, d: 1.45 });
    expect(footprintForRotation(size, 180)).toEqual({ w: 1.45, d: 0.72 });
    expect(footprintForRotation(size, 270)).toEqual({ w: 0.72, d: 1.45 });
  });

  it('拖动落点先吸网格，再夹紧在房间边界内', () => {
    const snapped = snapFurniturePosition({
      pos: [99, 0.65, -99],
      size: [1.45, 1.3, 0.72],
      rotationY: 0,
      roomSize: ROOM
    });
    // maxX = 5.4/2 - 1.45/2 = 1.975；maxZ = 4.8/2 - 0.72/2 = 2.04
    expect(snapped[0]).toBeCloseTo(1.975, 3);
    expect(snapped[2]).toBeCloseTo(-2.04, 3);
    expect(snapped[1]).toBe(0.65);
  });

  it('靠近墙面时贴墙吸附，且旋转 90° 后按交换后的深度贴墙', () => {
    const nearWall = snapFurniturePosition({
      pos: [1.9, 0.65, 1.9],
      size: [1.45, 1.3, 0.72],
      rotationY: 0,
      roomSize: ROOM
    });
    expect(nearWall[0]).toBeCloseTo(1.975, 3);
    expect(nearWall[2]).toBeCloseTo(2.04, 3);

    const rotated = snapFurniturePosition({
      pos: [2.15, 0.65, 1.9],
      size: [1.45, 1.3, 0.72],
      rotationY: 90,
      roomSize: ROOM
    });
    // 旋转后 footprint = 0.72 × 1.45 → maxX = 2.34, maxZ = 1.675
    expect(rotated[0]).toBeCloseTo(2.34, 3);
    expect(rotated[2]).toBeCloseTo(1.675, 3);
  });

  it('房间中央不会因为贴墙阈值被强行推到某一侧', () => {
    const centered = snapFurniturePosition({
      pos: [0.02, 0.65, -0.01],
      size: [1.45, 1.3, 0.72],
      rotationY: 0,
      roomSize: ROOM
    });
    expect(centered[0]).toBe(0);
    expect(centered[2]).toBe(0);
  });

  it('尺寸输入有下限保护，落地家具改高后自动重新贴地', () => {
    expect(sanitizeFurnitureSize([0, -1, 30])).toEqual([0.1, 0.1, 12]);
    expect(recenterFloorY([0, 0.65, -1.75], [1.45, 1.3, 0.72], [1.45, 1.7, 0.72])).toEqual([
      0, 0.85, -1.75
    ]);
    // 吊柜（不贴地）改高时保持原有 y
    expect(recenterFloorY([0, 1.75, -1.55], [2.3, 0.88, 0.55], [2.3, 1.2, 0.55])).toEqual([
      0, 1.75, -1.55
    ]);
  });

  it('新家具默认贴后墙中央，新抽屉尺寸按家具尺寸派生', () => {
    const placement = defaultFurniturePlacement([1.45, 1.3, 0.72], ROOM);
    expect(placement.pos[0]).toBe(0);
    expect(placement.pos[1]).toBe(0.65);
    expect(placement.pos[2]).toBeCloseTo(-2.04, 3);

    const compSize = defaultCompartmentSize([1.45, 1.3, 0.72]);
    expect(compSize[0]).toBeCloseTo(1.218, 3);
    expect(compSize[1]).toBeCloseTo(0.42, 3);
    expect(compSize[2]).toBeCloseTo(0.59, 3);
  });
});
