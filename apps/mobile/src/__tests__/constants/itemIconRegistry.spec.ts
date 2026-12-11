import { describe, expect, it } from 'vitest';
import {
  ITEM_ICON_ACCEPTED_KEYS,
  ITEM_ICON_EXTENDED_KEYS,
  ITEM_ICON_LABELS,
  ITEM_ICON_REGISTRY,
  ITEM_ICON_WHITELIST,
  RENDERABLE_ICON_KEYS,
  isAcceptedItemIconKey,
  itemIconLabel,
  resolveItemIconKey
} from '@/constants/itemIconRegistry';

/**
 * 图标键白名单契约（P0-1 OBS-2）。
 *
 * 服务端 `apps/server/stownest-domain/.../util/ItemIconKeys.java` 是同源真源：
 * 20 核心键 + 17 扩展色板键 = 37 键。两侧任何一侧漂移，落库的 `items.icon` 就会在另一端退化成 `package`，
 * 表现为「候选 icon 与清单 icon 不一致」——这里把规模与集合钉死，漂移即在 CI 报红。
 */
describe('item icon registry contract', () => {
  it('核心白名单 20 键，扩展键 17 键，合计 37 键', () => {
    expect(ITEM_ICON_WHITELIST).toHaveLength(20);
    expect(ITEM_ICON_EXTENDED_KEYS).toHaveLength(17);
    expect(ITEM_ICON_ACCEPTED_KEYS).toHaveLength(37);
    // 两组不重叠
    expect(new Set(ITEM_ICON_ACCEPTED_KEYS).size).toBe(37);
  });

  it('每个核心键都有可渲染的 SVG 与配色', () => {
    for (const key of ITEM_ICON_WHITELIST) {
      const config = ITEM_ICON_REGISTRY[key];
      expect(config, `缺少 ${key} 的图标配置`).toBeTruthy();
      expect(config.svg).toContain('<svg');
      expect(config.bg).toMatch(/^#[0-9A-F]{6}$/i);
      expect(config.color).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });

  it('accepted keys 判定：白名单内为真，大小写/空白/未收录为假', () => {
    expect(isAcceptedItemIconKey('pill')).toBe(true);
    expect(isAcceptedItemIconKey('cup-soda')).toBe(true);
    // 扩展色板键同样是服务端可落库的键（渲染为 package 轮廓 + 独立配色）
    expect(isAcceptedItemIconKey('smartphone')).toBe(true);
    expect(isAcceptedItemIconKey('PILL')).toBe(false);
    expect(isAcceptedItemIconKey('not-a-real-icon')).toBe(false);
    expect(isAcceptedItemIconKey('')).toBe(false);
    expect(isAcceptedItemIconKey(null)).toBe(false);
    expect(isAcceptedItemIconKey(undefined)).toBe(false);
  });

  it('渲染回退口径不变：未收录键仍回退 package（既有行为零回归）', () => {
    expect(resolveItemIconKey('pill')).toBe('pill');
    expect(resolveItemIconKey('smartphone')).toBe('package');
    expect(resolveItemIconKey(undefined)).toBe('package');
    expect(resolveItemIconKey('not-a-real-icon')).toBe('package');
  });

  // ---- 标签守卫（项目负责人要求：做成不靠人记得） ----
  it('守卫 ①：ITEM_ICON_LABELS 覆盖服务端白名单全部 37 键，且都是有效中文名', () => {
    const labelKeys = Object.keys(ITEM_ICON_LABELS);
    expect(labelKeys).toHaveLength(37);
    // 反向也成立：标签表里不许出现白名单以外的键（防止删键后残留）
    expect([...labelKeys].sort()).toEqual([...ITEM_ICON_ACCEPTED_KEYS].sort());

    for (const key of ITEM_ICON_ACCEPTED_KEYS) {
      const label = ITEM_ICON_LABELS[key as keyof typeof ITEM_ICON_LABELS];
      expect(label, `缺少 ${key} 的中文名`).toBeTruthy();
      expect(label.trim().length, `${key} 的中文名为空串`).toBeGreaterThan(0);
      // 直接复用 kebab-case 键名等于没翻译
      expect(label, `${key} 的中文名不能等于键名本身`).not.toBe(key);
      // 至少包含一个非 ASCII 字符（中文/全角），避免「翻译」成英文缩写
      expect(/[^\x00-\x7F]/.test(label), `${key} 的中文名应包含中文字符，实际="${label}"`).toBe(true);
    }
  });

  it('守卫 ②：RENDERABLE_ICON_KEYS ⊆ 标签表，且当前等于核心 20 键', () => {
    expect(RENDERABLE_ICON_KEYS).toHaveLength(ITEM_ICON_WHITELIST.length);
    expect([...RENDERABLE_ICON_KEYS]).toEqual([...ITEM_ICON_WHITELIST]);
    for (const key of RENDERABLE_ICON_KEYS) {
      expect(ITEM_ICON_LABELS[key], `可渲染键 ${key} 缺少中文名`).toBeTruthy();
      expect(ITEM_ICON_REGISTRY[key]?.svg, `可渲染键 ${key} 缺少 SVG`).toContain('<svg');
      // 可渲染键必须同时是服务端可接受键（否则选了也存不进去）
      expect(ITEM_ICON_ACCEPTED_KEYS).toContain(key);
    }
    // 扩展键不渲染：它们没有自己的切图，渲出来会同形误导用户
    for (const key of ITEM_ICON_EXTENDED_KEYS) {
      expect(RENDERABLE_ICON_KEYS as readonly string[]).not.toContain(key);
    }
  });

  it('守卫 ②（文案）：itemIconLabel 返回中文名，未知键退化为键本身而不是空串', () => {
    expect(itemIconLabel('pill')).toBe('药品');
    expect(itemIconLabel('paw-print')).toBe('宠物用品');
    expect(itemIconLabel('  pill  ')).toBe('药品');
    expect(itemIconLabel('')).toBe('未指定');
    expect(itemIconLabel(null)).toBe('未指定');
    expect(itemIconLabel('not-a-real-icon')).toBe('not-a-real-icon');
  });
});
