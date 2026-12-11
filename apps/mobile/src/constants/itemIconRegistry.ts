import bandageSvg from '@/assets/icons-v1/bandage.svg?raw';
import batteryChargingSvg from '@/assets/icons-v1/battery-charging.svg?raw';
import bedDoubleSvg from '@/assets/icons-v1/bed-double.svg?raw';
import bookOpenSvg from '@/assets/icons-v1/book-open.svg?raw';
import coffeeSvg from '@/assets/icons-v1/coffee.svg?raw';
import cupSodaSvg from '@/assets/icons-v1/cup-soda.svg?raw';
import dropletSvg from '@/assets/icons-v1/droplet.svg?raw';
import heartPulseSvg from '@/assets/icons-v1/heart-pulse.svg?raw';
import keyRoundSvg from '@/assets/icons-v1/key-round.svg?raw';
import layersSvg from '@/assets/icons-v1/layers.svg?raw';
import packageOpenSvg from '@/assets/icons-v1/package-open.svg?raw';
import packageSvg from '@/assets/icons-v1/package.svg?raw';
import pillSvg from '@/assets/icons-v1/pill.svg?raw';
import scissorsSvg from '@/assets/icons-v1/scissors.svg?raw';
import shirtSvg from '@/assets/icons-v1/shirt.svg?raw';
import snowflakeSvg from '@/assets/icons-v1/snowflake.svg?raw';
import soupSvg from '@/assets/icons-v1/soup.svg?raw';
import sparklesSvg from '@/assets/icons-v1/sparkles.svg?raw';
import wheatSvg from '@/assets/icons-v1/wheat.svg?raw';
import wrenchSvg from '@/assets/icons-v1/wrench.svg?raw';
import { getDaysUntilExpiry, type StorageItem } from '@/types/spatial';

export const ITEM_ICON_WHITELIST = [
  'pill',
  'heart-pulse',
  'bandage',
  'shirt',
  'layers',
  'package',
  'snowflake',
  'bed-double',
  'book-open',
  'scissors',
  'key-round',
  'sparkles',
  'coffee',
  'package-open',
  'battery-charging',
  'wrench',
  'wheat',
  'soup',
  'droplet',
  'cup-soda'
] as const;

export type ItemIconKey = (typeof ITEM_ICON_WHITELIST)[number];

export interface ItemIconConfig {
  svg: string;
  bg: string;
  color: string;
}

export interface ItemBadgeVisual {
  key: ItemIconKey;
  svg: string;
  bg: string;
  color: string;
  ringClass: string;
}

export const ITEM_ICON_REGISTRY: Record<ItemIconKey, ItemIconConfig> = {
  pill: { svg: pillSvg, bg: '#FDECE8', color: '#B03720' },
  'heart-pulse': { svg: heartPulseSvg, bg: '#FDF5E6', color: '#8E5D09' },
  bandage: { svg: bandageSvg, bg: '#FBF0EB', color: '#AE4722' },
  shirt: { svg: shirtSvg, bg: '#EEF2F6', color: '#4A6178' },
  layers: { svg: layersSvg, bg: '#F4F0E8', color: '#7C6549' },
  package: { svg: packageSvg, bg: '#F6F3EC', color: '#7C6549' },
  snowflake: { svg: snowflakeSvg, bg: '#EDF5F8', color: '#3F6B80' },
  'bed-double': { svg: bedDoubleSvg, bg: '#F4F0E8', color: '#7C6549' },
  'book-open': { svg: bookOpenSvg, bg: '#EFF3EC', color: '#3F6B42' },
  scissors: { svg: scissorsSvg, bg: '#F3F1EC', color: '#5E5850' },
  'key-round': { svg: keyRoundSvg, bg: '#FDF5E6', color: '#8E5D09' },
  sparkles: { svg: sparklesSvg, bg: '#EDF6F3', color: '#396B5B' },
  coffee: { svg: coffeeSvg, bg: '#F5EFE8', color: '#755235' },
  'package-open': { svg: packageOpenSvg, bg: '#F4F0E8', color: '#7C6549' },
  'battery-charging': { svg: batteryChargingSvg, bg: '#EEF2F6', color: '#4A6178' },
  wrench: { svg: wrenchSvg, bg: '#EFECE6', color: '#4D4842' },
  wheat: { svg: wheatSvg, bg: '#FDF5E6', color: '#8E5D09' },
  soup: { svg: soupSvg, bg: '#FBF0EB', color: '#AE4722' },
  droplet: { svg: dropletSvg, bg: '#FDF5E6', color: '#8E5D09' },
  'cup-soda': { svg: cupSodaSvg, bg: '#EDF5F8', color: '#3F6B80' }
};

/** 扩展品类预设色板（待第二批 SVG 切图交付前统一回退 package.svg 轮廓，保持 WCAG AA 色彩区分） */
const EXTENDED_ICON_PALETTE: Record<string, { bg: string; color: string }> = {
  smartphone: { bg: '#EEF2F6', color: '#4A6178' },
  plug: { bg: '#EFECE6', color: '#4D4842' },
  camera: { bg: '#EEF2F6', color: '#4A6178' },
  headphones: { bg: '#EEF2F6', color: '#4A6178' },
  glasses: { bg: '#F3F1EC', color: '#5E5850' },
  watch: { bg: '#F5EFE8', color: '#755235' },
  umbrella: { bg: '#EDF5F8', color: '#3F6B80' },
  'shopping-bag': { bg: '#F4F0E8', color: '#7C6549' },
  footprints: { bg: '#F5EFE8', color: '#755235' },
  baby: { bg: '#FBF0EB', color: '#AE4722' },
  'paw-print': { bg: '#F5EFE8', color: '#755235' },
  'spray-can': { bg: '#F9EEF2', color: '#91465F' },
  utensils: { bg: '#F6F3EC', color: '#7C6549' },
  cookie: { bg: '#FDF5E6', color: '#8E5D09' },
  'file-text': { bg: '#EFF3EC', color: '#3F6B42' },
  gift: { bg: '#F9EEF2', color: '#91465F' },
  dumbbell: { bg: '#EEF2F6', color: '#4A6178' }
};

export function resolveItemIconKey(rawKey?: string | null): ItemIconKey {
  const normalized = rawKey?.trim();
  return ITEM_ICON_WHITELIST.includes(normalized as ItemIconKey)
    ? (normalized as ItemIconKey)
    : 'package';
}

/** 扩展品类键（暂无独立 SVG，用 `package.svg` 轮廓 + 独立配色呈现）。 */
export const ITEM_ICON_EXTENDED_KEYS = Object.keys(EXTENDED_ICON_PALETTE) as readonly string[];

/** 扩展键的联合类型（由色板字面量键推导，增删色板键时类型同时变）。 */
export type ExtendedItemIconKey = keyof typeof EXTENDED_ICON_PALETTE;

/** 服务端可接受的全部键（核心键 | 扩展键）。 */
export type ItemIconAnyKey = ItemIconKey | ExtendedItemIconKey;

/**
 * 图标键的中文名（无障碍与可见文本用：屏幕阅读器读「药品」而不是「pill」）。
 *
 * 约束（由 `__tests__/constants/itemIconRegistry.spec.ts` 与
 * `scripts/guard-item-icon-keys.mjs` 双重守住）：
 * - 必须覆盇服务端白名单全部 37 键（核心 20 + 扩展 17），Record 类型在编译期也会卡住缺键；
 * - 值不得为空 / 不得直接复用 kebab-case 键名（否则等于没翻译）。
 */
export const ITEM_ICON_LABELS: Record<ItemIconAnyKey, string> = {
  // 核心 20 键（有独立 SVG）
  pill: '药品',
  'heart-pulse': '健康用品',
  bandage: '医疗敷料',
  shirt: '衣物',
  layers: '叠放用品',
  package: '包裹',
  snowflake: '冷冻食品',
  'bed-double': '床品',
  'book-open': '书籍',
  scissors: '剪刀',
  'key-round': '钥匙',
  sparkles: '清洁用品',
  coffee: '咖啡饮品',
  'package-open': '开封食品',
  'battery-charging': '电池数码',
  wrench: '工具五金',
  wheat: '粮食主食',
  soup: '汤料食品',
  droplet: '液体',
  'cup-soda': '饮料',
  // 扩展 17 键（当前以 package.svg 轮廓渲染，入库可用、选择器暂不渲染）
  smartphone: '手机',
  plug: '插头电器',
  camera: '相机',
  headphones: '耳机',
  glasses: '眼镜',
  watch: '手表',
  umbrella: '雨伞',
  'shopping-bag': '购物袋',
  footprints: '鞋类',
  baby: '母婴',
  'paw-print': '宠物用品',
  'spray-can': '喷雾清洁',
  utensils: '餐具',
  cookie: '零食',
  'file-text': '文件票据',
  gift: '礼品',
  dumbbell: '健身器材'
};

/**
 * 选择器实际渲染的图标键（当前 = 有独立 SVG 的核心 20 键）。
 *
 * 扩展 17 键没有自己的切图，渲出来会是 20+17 个同形 `package` 按钮——同一个图标对应多个按钮会误导用户，
 * 所以选择器只渲染这个集合；扩展键仍可入库（服务端白名单 37 键）与正常显示（按色板 + package 轮廓）。
 */
export const RENDERABLE_ICON_KEYS: readonly ItemIconKey[] = ITEM_ICON_WHITELIST;

/** 取图标键的中文名（未知键回退化到键本身的友好占位，不返回空串）。 */
export function itemIconLabel(rawKey?: string | null): string {
  const normalized = rawKey?.trim();
  if (!normalized) return '未指定';
  return ITEM_ICON_LABELS[normalized as ItemIconAnyKey] ?? normalized;
}

/**
 * 服务端 `items.icon` 可接受的全部键（核心 20 + 扩展 17 = 37 键）。
 *
 * 与 `apps/server/stownest-domain/.../util/ItemIconKeys.java` 同源：入库时（`CreateItemRequest.iconKey`）
 * 只有这个集合内的键会原样传给后端，其余键一律不传，由后端沿用既有派生规则（`expireAt ? sparkles : package`）。
 */
export const ITEM_ICON_ACCEPTED_KEYS: readonly string[] = [
  ...ITEM_ICON_WHITELIST,
  ...ITEM_ICON_EXTENDED_KEYS
];

/** 是否为服务端可接受的图标键（不做大小写折叠：图标键是小写 kebab-case 契约值）。 */
export function isAcceptedItemIconKey(rawKey?: string | null): boolean {
  const normalized = rawKey?.trim();
  return Boolean(normalized) && ITEM_ICON_ACCEPTED_KEYS.includes(normalized as string);
}

/** 按 5 级业务状态优先级解析物品 SVG 图标与 WCAG AA 徽章配色 */
export function resolveItemBadgeVisual(
  item: Pick<StorageItem, 'icon' | 'takenByName' | 'expireAt' | 'seasonal'>
): ItemBadgeVisual {
  const rawKey = item.icon?.trim() || 'package';
  const key = resolveItemIconKey(rawKey);
  const svg = ITEM_ICON_REGISTRY[key].svg;

  if (item.takenByName) {
    return { key, svg, bg: '#F3F1EC', color: '#827B72', ringClass: '' };
  }

  const days = getDaysUntilExpiry(item.expireAt);
  if (days !== null && days <= 0) {
    return {
      key,
      svg,
      bg: '#FDECE8',
      color: '#B03720',
      ringClass: 'ring-1 ring-[#C84B31]/25'
    };
  }

  if (days !== null && days <= 30) {
    return {
      key,
      svg,
      bg: '#FDF5E6',
      color: '#8E5D09',
      ringClass: 'ring-1 ring-[#D99B26]/25'
    };
  }

  if (item.seasonal) {
    return { key, svg, bg: '#FBF0EB', color: '#AE4722', ringClass: '' };
  }

  const defaultPalette = EXTENDED_ICON_PALETTE[rawKey] ?? ITEM_ICON_REGISTRY[key];
  return {
    key,
    svg,
    bg: defaultPalette.bg,
    color: defaultPalette.color,
    ringClass: ''
  };
}
