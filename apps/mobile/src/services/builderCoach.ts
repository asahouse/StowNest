/**
 * 「搭空间」一次性 coach 的本地标记（PRD §2.2 / AC-ENT-04）。
 *
 * 键固定为 `spaceBuilderCoachDismissed`，值为按 `(householdId, userId)` 记录的 JSON map：
 * `{ "1001:1": true }`。关闭 coach 即写入；空态 CTA 永远数据驱动，不受该标记影响。
 * 读写全部包 try/catch：隐私模式/测试环境没有 localStorage 时退化为「未关闭」，
 * 绝不影响空间编辑主链路。
 */
export const BUILDER_COACH_STORAGE_KEY = 'spaceBuilderCoachDismissed';

export function builderCoachEntryKey(householdId: number, userId: number): string {
  return `${householdId}:${userId}`;
}

function readDismissedMap(): Record<string, boolean> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(BUILDER_COACH_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, boolean>;
  } catch {
    return {};
  }
}

export function isBuilderCoachDismissed(householdId: number, userId: number): boolean {
  if (!householdId) return false;
  return readDismissedMap()[builderCoachEntryKey(householdId, userId)] === true;
}

export function dismissBuilderCoach(householdId: number, userId: number): void {
  if (!householdId) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const map = readDismissedMap();
    map[builderCoachEntryKey(householdId, userId)] = true;
    localStorage.setItem(BUILDER_COACH_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 存储不可用时静默：coach 只是一次性提示，不阻塞任何编辑能力。
  }
}
