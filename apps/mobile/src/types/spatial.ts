export type HouseholdRole = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

export type SpaceLens = 'normal' | 'expiry' | 'seasonal';

export type NavTab = 'space' | 'search' | 'inventory' | 'family';

export type BottomSheetSnap = 'collapsed' | 'half' | 'expanded';

export type FurnitureTemplateType =
  | 'wardrobe_tall'
  | 'drawer_unit'
  | 'bed_storage'
  | 'desk'
  | 'low_console'
  | 'wall_cabinet';

export type Vec3 = [number, number, number];

/**
 * 空间几何来源标识（PRD §9.3 / AC-SC-02）：
 * - `MANUAL`：手动搭建或手动修正（缺省）；
 * - `ESTIMATED`：M3 拍照估算；
 * - `SCANNED`：M4 真 3D 扫描。
 * 只表示「当前几何值的最后写入来源」，加法可选字段；字段缺省一律视作 MANUAL。
 */
export type LayoutSource = 'MANUAL' | 'ESTIMATED' | 'SCANNED';

export interface HouseholdMember {
  userId: number;
  name: string;
  initials: string;
  avatarBg: string;
  role: HouseholdRole;
}

export interface Compartment {
  id: string;
  furnitureId: string;
  parentId: string | null;
  name: string;
  kind: 'drawer' | 'shelf' | 'box';
  localOffset: Vec3;
  size: Vec3;
  slideDir: Vec3;
}

export interface Furniture {
  id: string;
  roomId: string;
  name: string;
  shortName: string;
  subtitle: string;
  templateType: FurnitureTemplateType;
  pos: Vec3;
  size: Vec3;
  rotationY: 0 | 90 | 180 | 270;
  compartments: Compartment[];
  sharedMemberIds: number[];
  /** 摆放/尺寸来源（可选，缺省 MANUAL） */
  layoutSource?: LayoutSource;
}

export interface Room {
  id: string;
  name: string;
  areaSqm: number;
  sortOrder: number;
  size: {
    w: number;
    d: number;
  };
  furnitures: Furniture[];
  /** 房间尺寸来源（可选，缺省 MANUAL） */
  layoutSource?: LayoutSource;
}

export interface StorageItem {
  id: string;
  householdId: number;
  compartmentId: string;
  name: string;
  category: string;
  icon: string;
  quantity: number;
  /** ISO date YYYY-MM-DD; null means non-perishable */
  expireAt: string | null;
  seasonal: boolean;
  takenByName: string | null;
  updatedByName: string;
  version: number;
  /**
   * 批量入库批次号（P0-3 PKG-04，后端 items.batch_id）：
   * 单件入库为 null/缺省；同一次批量提交的每一行共享同一个批次号（端侧清单行会回显）。
   */
  batchId?: string | null;
}

export interface ActivityLog {
  id: string;
  time: string;
  member: string;
  action: string;
  roomLabel: string;
}

export interface HouseholdSnapshot {
  householdId: number;
  name: string;
  myRole: HouseholdRole;
  snapshotVersion: number;
  members: HouseholdMember[];
  rooms: Room[];
  items: StorageItem[];
  logs: ActivityLog[];
}

export interface ProjectedPin {
  furnitureId: string;
  shortName: string;
  itemCount: number;
  expiringCount: number;
  x: number;
  y: number;
  isSelected: boolean;
  dotColor: string;
}

export type ExpiryBadgeStatus = 'expired' | 'today' | 'soon' | 'normal';

export interface ExpiryBadgeInfo {
  status: ExpiryBadgeStatus;
  days: number;
  label: string;
  badgeClass: string;
}

export const ROLE_LABELS: Record<HouseholdRole, string> = {
  OWNER: '主理人',
  ADMIN: '管理员',
  MEMBER: '成员',
  VIEWER: '访客'
};

export function formatRoleLabel(role: HouseholdRole | string, verboseViewer = false): string {
  if (role === 'VIEWER') {
    return verboseViewer ? '访客 · 只读' : '访客';
  }
  return ROLE_LABELS[role as HouseholdRole] ?? role;
}

export function getRoleBadgeClass(role: HouseholdRole | string): string {
  switch (role) {
    case 'OWNER':
      return 'bg-[#FBF0EB] text-[#AE4722]';
    case 'ADMIN':
      return 'bg-[#EEF5EE] text-[#3F6B42]';
    case 'MEMBER':
      return 'bg-[#EEF2F6] text-[#4A6178]';
    case 'VIEWER':
    default:
      return 'bg-[#EAE6DE] text-[#5E5850]';
  }
}

export function futureIsoDate(daysFromNow: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/** 计算距过期天数（基于本地日历日差值，避免跨时区零点漂移） */
export function getDaysUntilExpiry(expireAt: string | null): number | null {
  if (!expireAt) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(expireAt.trim());
  if (match) {
    const targetDay = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Math.round((targetDay.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  }
  const fallback = new Date(expireAt);
  if (Number.isNaN(fallback.getTime())) return null;
  const targetDay = new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
  return Math.round((targetDay.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function isExpiringSoon(item: StorageItem, thresholdDays = 30): boolean {
  const days = getDaysUntilExpiry(item.expireAt);
  return days !== null && days <= thresholdDays;
}

/** 生成满足 WCAG AA 对比度与正数文案规范的效期标签 */
export function formatExpiryBadge(expireAt: string | null): ExpiryBadgeInfo | null {
  const days = getDaysUntilExpiry(expireAt);
  if (days === null) return null;
  if (days < 0) {
    return {
      status: 'expired',
      days,
      label: `已过期 ${Math.abs(days)} 天`,
      badgeClass: 'bg-[#FDECE8] text-[#B03720] border border-[#C84B31]/30'
    };
  }
  if (days === 0) {
    return {
      status: 'today',
      days: 0,
      label: '今日到期',
      badgeClass: 'bg-[#FDECE8] text-[#B03720] border border-[#C84B31]/45'
    };
  }
  if (days <= 30) {
    return {
      status: 'soon',
      days,
      label: `余 ${days} 天`,
      badgeClass: 'bg-[#FDF5E6] text-[#8E5D09] border border-[#D99B26]/35'
    };
  }
  return {
    status: 'normal',
    days,
    label: `余 ${days} 天`,
    badgeClass: 'bg-[#F3F1EC] text-[#5E5850]'
  };
}
