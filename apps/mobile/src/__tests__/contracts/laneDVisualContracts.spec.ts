import { readFileSync } from 'node:fs';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BottomSheetPanel from '@/components/BottomSheetPanel.vue';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';
import { useSpaceStore } from '@/stores/useSpaceStore';
import capacitorConfig from '../../../capacitor.config';

const styleCssRaw = readFileSync('src/style.css', 'utf8');

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Lane D Visual QA & Token Alignment Contracts', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('verifies all 20 baseline item.icon keys exist in MOCK_HOUSEHOLDS', () => {
    const expected20Icons = [
      'bandage',
      'battery-charging',
      'bed-double',
      'book-open',
      'coffee',
      'cup-soda',
      'droplet',
      'heart-pulse',
      'key-round',
      'layers',
      'package',
      'package-open',
      'pill',
      'scissors',
      'shirt',
      'snowflake',
      'soup',
      'sparkles',
      'wheat',
      'wrench'
    ];
    const actualIcons = Array.from(
      new Set(MOCK_HOUSEHOLDS.flatMap((h) => h.items.map((it) => it.icon)))
    ).sort();

    expect(actualIcons).toHaveLength(20);
    expect(actualIcons).toEqual(expected20Icons);
  });

  it('verifies Lane D WCAG AA calibrated ink tokens and 8 Morandi avatar palette contrast ratios', () => {
    expect(contrastRatio('#8E5D09', '#FDF5E6')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#AE4722', '#FBF0EB')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#AE4722', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#B03720', '#FDECE8')).toBeGreaterThanOrEqual(4.5);

    const morandiAvatars = [
      '#BA532E',
      '#5D7759',
      '#556D85',
      '#966824',
      '#7D5C7E',
      '#3F726B',
      '#9B5463',
      '#5A524A'
    ];
    expect(morandiAvatars).toHaveLength(8);
    for (const bg of morandiAvatars) {
      expect(contrastRatio('#FFFFFF', bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('preserves baseline Japanese warm-wood studio CSS tokens in style.css', () => {
    expect(styleCssRaw).toContain('--bg-studio: #F3F1EC');
    expect(styleCssRaw).toContain('#D9D4C9');
    expect(styleCssRaw).toContain('--terracotta: #D46B43');
    expect(styleCssRaw).toContain('--amber: #D99B26');
  });

  it.fails('[Lane-D WCAG Tokens] style.css defines --amber-ink, --terracotta-ink, and --status-expired-ink', () => {
    expect(styleCssRaw).toContain('--amber-ink: #8E5D09');
    expect(styleCssRaw).toContain('--terracotta-ink: #AE4722');
    expect(styleCssRaw).toContain('--status-expired-ink: #B03720');
  });

  it.fails('[Lane-D Morandi Avatars] MOCK_HOUSEHOLDS member avatarBg colors satisfy WCAG AA >= 4.5:1 against white', () => {
    for (const household of MOCK_HOUSEHOLDS) {
      for (const member of household.members) {
        expect(contrastRatio('#FFFFFF', member.avatarBg)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it.fails('[Lane-D / QA-BUG-016 Dynamic item.icon] BottomSheetPanel renders distinct SVG icons per item.icon', () => {
    const store = useSpaceStore();
    store.focusFurniture('bed_medicine_drawer', 'comp_med_top');
    const wrapper = mount(BottomSheetPanel);

    const svgs = wrapper.findAll('.group .w-10 svg');
    expect(svgs.length).toBeGreaterThanOrEqual(2);
    // Baseline hardcodes <Package /> for both 'pill' and 'heart-pulse'
    expect(svgs[0].html()).not.toBe(svgs[1].html());
  });

  it.fails('[Lane-D / QA-BUG-010 Positive Expired Badge] expired item shows positive "已过期 2 天" instead of "余 -2 天"', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 9, 23, 59, 59));

    const store = useSpaceStore();
    store.activeHousehold.items[0].expireAt = '2026-12-07';
    store.focusFurniture('bed_medicine_drawer', 'comp_med_top');
    const wrapper = mount(BottomSheetPanel);

    expect(wrapper.text()).toContain('已过期 2 天');
    expect(wrapper.text()).not.toContain('余 -');
  });

  it.fails('[Lane-D Notification Icon] capacitor.config.ts configures LocalNotifications smallIcon as ic_stat_stownest', () => {
    expect(capacitorConfig.plugins?.LocalNotifications?.smallIcon).toBe('ic_stat_stownest');
  });
});
