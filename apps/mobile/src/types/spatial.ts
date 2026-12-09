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

export function futureIsoDate(daysFromNow: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
}

/** 计算距过期天数（实时基于绝对日期 expireAt 计算，避免静态天数漂移） */
export function getDaysUntilExpiry(expireAt: string | null): number | null {
  if (!expireAt) return null;
  const target = new Date(`${expireAt}T23:59:59`);
  const now = new Date();
  const diffMs = target.getTime() - now.getTime();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export function isExpiringSoon(item: StorageItem, thresholdDays = 30): boolean {
  const days = getDaysUntilExpiry(item.expireAt);
  return days !== null && days <= thresholdDays;
}
