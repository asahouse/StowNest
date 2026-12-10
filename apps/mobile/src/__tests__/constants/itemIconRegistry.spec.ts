import { describe, expect, it } from 'vitest';
import {
  ITEM_ICON_ACCEPTED_KEYS,
  ITEM_ICON_EXTENDED_KEYS,
  ITEM_ICON_REGISTRY,
  ITEM_ICON_WHITELIST,
  isAcceptedItemIconKey,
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
});
