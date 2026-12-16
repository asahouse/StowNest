import { describe, expect, it } from 'vitest';
import {
  COMPARTMENT_GAP_M,
  COMPARTMENT_MIN_HEIGHT_M,
  COMPARTMENT_NAME_MAX_LENGTH,
  COMPARTMENT_NAME_PILLS,
  ROOM_MAX_M,
  ROOM_MIN_M,
  ROOM_PRESETS,
  ROOM_SIZE_RANGE_ERROR,
  builderReadOnlyHint,
  builderTemplateOptions,
  canEditSpaceForRole,
  checkFurniturePlacement,
  compartmentUsableHeight,
  equalizeCompartmentLayout,
  findFurnitureOutOfBounds,
  findPlacementForTemplate,
  formatRoomRuler,
  isFurnitureInRoom,
  isLayoutSource,
  layoutSourceLabel,
  layoutSourceOf,
  maxCompartmentCount,
  normalizeLayoutSource,
  parseRoomDimensionInput,
  placementViolationMessage,
  rectOverlapArea,
  resolveBuilderEntryStep,
  roomAreaSqm,
  snapRoomDimension,
  validateCompartmentLayout,
  validateCompartmentName,
  validateHouseholdName,
  validateRoomName,
  validateRoomSize
} from '@/engine/spaceBuilder';
import { FURNITURE_TEMPLATES, defaultFurniturePlacement } from '@/engine/spaceLayout';
import type { Furniture } from '@/types/spatial';

function furniture(overrides: Partial<Furniture> = {}): Furniture {
  return {
    id: 'f1',
    roomId: 'r1',
    name: '多层抽屉柜',
    shortName: '抽屉柜',
    subtitle: '',
    templateType: 'drawer_unit',
    pos: [0, 0.65, -2.04],
    size: [1.45, 1.3, 0.72],
    rotationY: 0,
    compartments: [],
    sharedMemberIds: [],
    ...overrides
  };
}

describe('spaceBuilder · 权限与入口步（AC-ENT-02/06）', () => {
  it('canEditSpaceForRole 仅 OWNER / ADMIN 为真', () => {
    expect(canEditSpaceForRole('OWNER')).toBe(true);
    expect(canEditSpaceForRole('ADMIN')).toBe(true);
    expect(canEditSpaceForRole('MEMBER')).toBe(false);
    expect(canEditSpaceForRole('VIEWER')).toBe(false);
    expect(canEditSpaceForRole(null)).toBe(false);
  });

  it('只读提示使用中文角色文案（无英文角色缩写）', () => {
    expect(builderReadOnlyHint('MEMBER')).toContain('请联系主理人或管理员');
    expect(builderReadOnlyHint('VIEWER')).toContain('请联系主理人或管理员');
    expect(builderReadOnlyHint('MEMBER')).not.toMatch(/MEMBER|VIEWER|OWNER/);
    expect(builderReadOnlyHint('VIEWER')).not.toMatch(/MEMBER|VIEWER|OWNER/);
  });

  it('resolveBuilderEntryStep：无屋企→0，无房间→1，其余→2', () => {
    expect(resolveBuilderEntryStep({ householdCount: 0, roomCount: 0, activeFurnitureCount: 0 })).toBe(0);
    expect(resolveBuilderEntryStep({ householdCount: 1, roomCount: 0, activeFurnitureCount: 0 })).toBe(1);
    expect(resolveBuilderEntryStep({ householdCount: 1, roomCount: 1, activeFurnitureCount: 0 })).toBe(2);
    expect(resolveBuilderEntryStep({ householdCount: 2, roomCount: 3, activeFurnitureCount: 4 })).toBe(2);
  });
});

describe('spaceBuilder · 房间边界 / 吸附 / 标尺（AC-RM-03/04/05）', () => {
  it('边界 1.50 ~ 12.00 且 0.05 整数倍', () => {
    expect(ROOM_MIN_M).toBe(1.5);
    expect(ROOM_MAX_M).toBe(12);
    expect(validateRoomSize(4.2, 3.6).ok).toBe(true);
    expect(validateRoomSize(1.45, 3).error).toBe(ROOM_SIZE_RANGE_ERROR);
    expect(validateRoomSize(13, 3).error).toBe(ROOM_SIZE_RANGE_ERROR);
    expect(validateRoomSize(Number.NaN, 3).ok).toBe(false);
    expect(validateRoomSize(4.22, 3).ok).toBe(false);
  });

  it('snapRoomDimension：默认 0.10m，精调 0.05m，并夹紧边界', () => {
    expect(snapRoomDimension(4.24)).toBe(4.2);
    expect(snapRoomDimension(4.26)).toBe(4.3);
    expect(snapRoomDimension(4.24, true)).toBe(4.25);
    expect(snapRoomDimension(0.2)).toBe(1.5);
    expect(snapRoomDimension(99)).toBe(12);
    expect(validateRoomSize(snapRoomDimension(7.77), snapRoomDimension(3.33)).ok).toBe(true);
  });

  it('parseRoomDimensionInput：非数字/越界给 error 且不返回 value', () => {
    expect(parseRoomDimensionInput('4.20')).toEqual({ value: 4.2, ok: true, error: '' });
    expect(parseRoomDimensionInput('')).toMatchObject({ ok: false, value: null });
    expect(parseRoomDimensionInput('abc')).toMatchObject({ ok: false, value: null });
    expect(parseRoomDimensionInput('1.49')).toMatchObject({ ok: false, value: null });
    expect(parseRoomDimensionInput('12.01')).toMatchObject({ ok: false, value: null });
  });

  it('实时标尺格式与面积口径', () => {
    expect(formatRoomRuler(4.2, 3.6)).toBe('4.20 m × 3.60 m · 15.12 ㎡');
    expect(formatRoomRuler(5, 4.5)).toBe('5.00 m × 4.50 m · 22.50 ㎡');
    expect(formatRoomRuler(4.2, 3.6)).toMatch(/^\d+\.\d{2} m × \d+\.\d{2} m · \d+\.\d{2} ㎡$/);
    expect(roomAreaSqm(4.2, 3.6)).toBe(15.12);
  });

  it('findFurnitureOutOfBounds：缩小房间会挡住出界家具', () => {
    const fur = furniture({ pos: [1.35, 1.15, -1.75], size: [1.55, 2.3, 0.72] });
    expect(findFurnitureOutOfBounds([fur], { w: 5.4, d: 4.8 })).toEqual([]);
    expect(findFurnitureOutOfBounds([fur], { w: 4, d: 3 })).toHaveLength(1);
  });

  it('isFurnitureInRoom 按旋转后 footprint 判断', () => {
    const fur = furniture({ pos: [0, 0.65, -0.6], size: [1.45, 1.3, 0.72], rotationY: 90 });
    expect(isFurnitureInRoom(fur, { w: 3.2, d: 2.8 })).toBe(true);
    expect(isFurnitureInRoom({ ...fur, pos: [0, 0.65, -0.9] }, { w: 3.2, d: 2.8 })).toBe(false);
  });

  it('5 个房型预设与 6 款模板（无 P1 三款）', () => {
    expect(ROOM_PRESETS).toHaveLength(5);
    expect(ROOM_PRESETS.map((p) => p.name)).toEqual(['主卧', '次卧', '客厅', '书房', '储物间']);
    const options = builderTemplateOptions();
    expect(options).toHaveLength(6);
    expect(options.map((o) => o.type)).toEqual(Object.keys(FURNITURE_TEMPLATES));
    expect(options.map((o) => o.type)).not.toContain('fridge');
  });
});

describe('spaceBuilder · 名称校验', () => {
  it('房间名 trim 后 1–32 字', () => {
    expect(validateRoomName('  主卧  ')).toEqual({ ok: true, value: '主卧', error: '' });
    expect(validateRoomName('   ').ok).toBe(false);
    expect(validateRoomName('房'.repeat(32)).ok).toBe(true);
    expect(validateRoomName('房'.repeat(33)).ok).toBe(false);
  });

  it('屋企名 1–32 字', () => {
    expect(validateHouseholdName('我的屋企').ok).toBe(true);
    expect(validateHouseholdName('').ok).toBe(false);
    expect(validateHouseholdName('家'.repeat(33)).ok).toBe(false);
  });

  it('收纳格名 trim 后 1–16 字 + 5 枚快捷命名胶囊', () => {
    expect(COMPARTMENT_NAME_MAX_LENGTH).toBe(16);
    expect(validateCompartmentName(' 常备药 ')).toEqual({ ok: true, value: '常备药', error: '' });
    expect(validateCompartmentName('').ok).toBe(false);
    expect(validateCompartmentName('格'.repeat(16)).ok).toBe(true);
    expect(validateCompartmentName('格'.repeat(17)).ok).toBe(false);
    expect(Array.from(COMPARTMENT_NAME_PILLS)).toEqual([
      '常备药',
      '证件',
      '换季衣物',
      '数码线材',
      '日常杂物'
    ]);
  });
});

describe('spaceBuilder · 家具碰撞 / 贴墙 / 吊柜高度（AC-FR-02/03/04/05）', () => {
  it('wall_cabinet 默认悬空 y=1.75，落地家具 y=h/2', () => {
    const room = { w: 5, d: 4.5 };
    const wall = defaultFurniturePlacement(FURNITURE_TEMPLATES.wall_cabinet.size, room, 'wall_cabinet');
    expect(wall.pos[1]).toBeCloseTo(1.75);
    const floor = defaultFurniturePlacement(FURNITURE_TEMPLATES.drawer_unit.size, room, 'drawer_unit');
    expect(floor.pos[1]).toBeCloseTo(FURNITURE_TEMPLATES.drawer_unit.size[1] / 2);
    // 兼容旧调用（不传 templateType）：仍为落地 y=h/2
    expect(defaultFurniturePlacement([1.45, 1.3, 0.72], room).pos[1]).toBeCloseTo(0.65);
  });

  it('rectOverlapArea 与重叠公差 ≤0.001 ㎡', () => {
    const a = { x: 0, z: 0, w: 1, d: 1 };
    expect(rectOverlapArea(a, { x: 2, z: 0, w: 1, d: 1 })).toBe(0);
    expect(rectOverlapArea(a, { x: 0.5, z: 0, w: 1, d: 1 })).toBeCloseTo(0.5);
    const tiny = { x: 1.0005, z: 0, w: 1, d: 1 };
    expect(rectOverlapArea(a, tiny)).toBeLessThanOrEqual(0.001);
  });

  it('checkFurniturePlacement：边界/重叠/非法旋转', () => {
    const roomSize = { w: 4, d: 3 };
    const other = furniture({ id: 'o1', name: '高身立柜', pos: [0, 1.1, 0], size: [1.4, 2.2, 0.7] });
    const ctx = { roomSize, furnitures: [other], ignoreId: 'self' };
    expect(
      checkFurniturePlacement({ pos: [1.2, 0.65, -1.0], size: [1.45, 1.3, 0.72], rotationY: 0 }, ctx).legal
    ).toBe(true);
    const overlap = checkFurniturePlacement(
      { pos: [0, 0.65, 0], size: [1.45, 1.3, 0.72], rotationY: 0 },
      ctx
    );
    expect(overlap).toMatchObject({ legal: false, reason: 'overlap', conflictName: '高身立柜' });
    expect(placementViolationMessage(overlap)).toContain('高身立柜');
    const bounds = checkFurniturePlacement(
      { pos: [3, 0.65, 0], size: [1.45, 1.3, 0.72], rotationY: 0 },
      ctx
    );
    expect(bounds).toMatchObject({ legal: false, reason: 'bounds' });
    expect(
      checkFurniturePlacement(
        { pos: [0, 0.65, 0], size: [1, 1, 1], rotationY: 45 as never },
        { roomSize, furnitures: [] }
      )
    ).toMatchObject({ legal: false, reason: 'rotation' });
  });

  it('findPlacementForTemplate：避让已有家具；房间太小时返回 null', () => {
    const roomSize = { w: 5, d: 4.5 };
    const size = FURNITURE_TEMPLATES.drawer_unit.size;
    const existing = [furniture({ id: 'a', name: '已占用后墙', pos: [0, 0.65, -2.04], size, rotationY: 0 })];
    const placed = findPlacementForTemplate('drawer_unit', size, roomSize, existing);
    expect(placed).not.toBeNull();
    const check = checkFurniturePlacement(
      { pos: placed!.pos, size, rotationY: placed!.rotationY },
      { roomSize, furnitures: existing }
    );
    expect(check.legal).toBe(true);
    // 12×12 的巨型家具放不进 1.5×1.5 小房间
    expect(
      findPlacementForTemplate('bed_storage', FURNITURE_TEMPLATES.bed_storage.size, { w: 1.5, d: 1.5 }, [])
    ).toBeNull();
  });
});

describe('spaceBuilder · 收纳格均分与几何不变式（AC-CP-01/02）', () => {
  it('maxCompartmentCount = floor((h - 0.12)/0.12)', () => {
    expect(compartmentUsableHeight(1.3)).toBeCloseTo(1.18);
    expect(maxCompartmentCount(1.3)).toBe(9);
    expect(maxCompartmentCount(0.56)).toBe(3);
    expect(maxCompartmentCount(2.2)).toBe(17);
  });

  it('equalizeCompartmentLayout 满足数量/包围盒/间隙/单层最小高度', () => {
    const size: [number, number, number] = [1.45, 1.3, 0.72];
    for (const count of [1, 2, 5, 9]) {
      const slots = equalizeCompartmentLayout(size, count);
      expect(slots).toHaveLength(count);
      const result = validateCompartmentLayout(size, slots);
      expect(result.ok, result.error).toBe(true);
      for (const slot of slots) {
        expect(slot.size[1]).toBeGreaterThanOrEqual(COMPARTMENT_MIN_HEIGHT_M - 1e-6);
        expect(slot.size[0]).toBeCloseTo(1.45 * 0.84, 2);
        expect(slot.size[2]).toBeCloseTo(0.72 * 0.82, 2);
      }
    }
  });

  it('请求超过上限会被夹到最大格数', () => {
    const size: [number, number, number] = [1.45, 1.3, 0.72];
    const slots = equalizeCompartmentLayout(size, 999);
    expect(slots).toHaveLength(maxCompartmentCount(size[1]));
    expect(validateCompartmentLayout(size, slots).ok).toBe(true);
  });

  it('相邻间隙 ≥0.02m；越界/间隙不足被校验拒绝', () => {
    const size: [number, number, number] = [1.45, 1.3, 0.72];
    const slots = equalizeCompartmentLayout(size, 3);
    const gap = slots[1].localOffset[1] - slots[0].localOffset[1] - slots[0].size[1];
    expect(gap).toBeGreaterThanOrEqual(COMPARTMENT_GAP_M - 1e-6);
    expect(validateCompartmentLayout(size, []).ok).toBe(false);
    expect(
      validateCompartmentLayout(size, [
        { localOffset: [0, 0.6, 0], size: [1, 0.3, 0.5] },
        { localOffset: [0, 0.9, 0], size: [1, 0.3, 0.5] }
      ]).ok
    ).toBe(false);
    expect(
      validateCompartmentLayout(size, [{ localOffset: [0, 0, 0], size: [2, 0.3, 0.5] }]).ok
    ).toBe(false);
  });
});

describe('spaceBuilder · layoutSource 缺省（AC-SC-02）', () => {
  it('缺省/非法视作 MANUAL，合法值保留', () => {
    expect(isLayoutSource('MANUAL')).toBe(true);
    expect(isLayoutSource('SCANNED')).toBe(true);
    expect(isLayoutSource('manual')).toBe(false);
    expect(normalizeLayoutSource(undefined)).toBe('MANUAL');
    expect(normalizeLayoutSource('bogus')).toBe('MANUAL');
    expect(normalizeLayoutSource('ESTIMATED')).toBe('ESTIMATED');
    expect(layoutSourceLabel(undefined)).toBe('手动');
    expect(layoutSourceLabel('ESTIMATED')).toBe('估算');
    expect(layoutSourceLabel('SCANNED')).toBe('扫描');
    expect(layoutSourceOf({})).toBe('MANUAL');
  });
});
