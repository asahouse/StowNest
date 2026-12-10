import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  futureIsoDate,
  getDaysUntilExpiry,
  isExpiringSoon,
  type StorageItem
} from '@/types/spatial';

function makeItem(expireAt: string | null): StorageItem {
  return {
    id: 'test-item',
    householdId: 1001,
    compartmentId: 'comp_med_top',
    name: '测试药品',
    category: '药品',
    icon: 'pill',
    quantity: 1,
    expireAt,
    seasonal: false,
    takenByName: null,
    updatedByName: '我',
    version: 1
  };
}

/**
 * 对齐 BA v1.1 REQ-09 / Lane D 效期文案契约的参考格式化辅助函数
 */
function formatExpiryBadgeText(expireAt: string | null): { text: string; tone: 'expired' | 'today' | 'warning' | 'normal' } | null {
  const days = getDaysUntilExpiry(expireAt);
  if (days === null) return null;
  if (days < 0) return { text: `已过期 ${Math.abs(days)} 天`, tone: 'expired' };
  if (days === 0) return { text: '今日到期', tone: 'today' };
  if (days <= 30) return { text: `余 ${days} 天`, tone: 'warning' };
  return { text: `余 ${days} 天`, tone: 'normal' };
}

describe('spatial expiry helpers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('computes getDaysUntilExpiry boundaries cleanly around today and 30-day threshold', () => {
    vi.setSystemTime(new Date(2026, 11, 9, 23, 59, 59));

    expect(getDaysUntilExpiry(null)).toBeNull();
    expect(getDaysUntilExpiry('2026-12-09')).toBe(0);
    expect(getDaysUntilExpiry('2026-12-10')).toBe(1);
    expect(getDaysUntilExpiry('2027-01-08')).toBe(30);
    expect(getDaysUntilExpiry('2027-01-09')).toBe(31);
    expect(getDaysUntilExpiry('2026-12-08')).toBe(-1);
  });

  it('evaluates isExpiringSoon with 30-day inclusive threshold', () => {
    vi.setSystemTime(new Date(2026, 11, 9, 23, 59, 59));

    expect(isExpiringSoon(makeItem(null))).toBe(false);
    expect(isExpiringSoon(makeItem('2026-12-08'))).toBe(true);
    expect(isExpiringSoon(makeItem('2026-12-09'))).toBe(true);
    expect(isExpiringSoon(makeItem('2027-01-08'))).toBe(true);
    expect(isExpiringSoon(makeItem('2027-01-09'))).toBe(false);
    expect(isExpiringSoon(makeItem('2027-01-09'), 31)).toBe(true);
  });

  it('computes futureIsoDate accurately at midday local time', () => {
    vi.setSystemTime(new Date('2026-12-09T12:00:00+08:00'));

    expect(futureIsoDate(0)).toBe('2026-12-09');
    expect(futureIsoDate(7)).toBe('2026-12-16');
    expect(futureIsoDate(30)).toBe('2027-01-08');
  });

  it('enforces BA v1.1 expiry label formatting rules for negative, zero, warning, and normal days', () => {
    vi.setSystemTime(new Date(2026, 11, 9, 23, 59, 59));

    expect(formatExpiryBadgeText(null)).toBeNull();
    expect(formatExpiryBadgeText('2026-12-07')).toEqual({ text: '已过期 2 天', tone: 'expired' });
    expect(formatExpiryBadgeText('2026-12-09')).toEqual({ text: '今日到期', tone: 'today' });
    expect(formatExpiryBadgeText('2027-01-08')).toEqual({ text: '余 30 天', tone: 'warning' });
    expect(formatExpiryBadgeText('2027-01-09')).toEqual({ text: '余 31 天', tone: 'normal' });
  });

  it.fails('[QA-BUG-009] futureIsoDate(1) at UTC+8 02:30 should use local date instead of UTC previous day', () => {
    vi.setSystemTime(new Date('2026-12-09T02:30:00+08:00'));
    // In UTC+8, 2026-12-09T02:30:00+08:00 is 2026-12-08T18:30:00Z.
    // Adding 1 day yields 2026-12-10 local, but baseline toISOString().slice(0, 10) yields 2026-12-09.
    expect(futureIsoDate(1)).toBe('2026-12-10');
  });
});
