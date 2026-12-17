import {
  ApiError,
  apiClient,
  type BatchItemRowPayloadDto,
  type BatchItemResultDto
} from '@/services/apiClient';
import type { HouseholdRole, HouseholdSnapshot, StorageItem } from '@/types/spatial';
import { futureIsoDate } from '@/types/spatial';

/**
 * P0-3 PKG-04 物品生命周期的写路径（编辑 / 跨格移动 / 删除 / 批量入库）。
 *
 * **为什么单独成模块并由 store 动态 import**：主入口 chunk 有 220 KiB 预算门禁
 * （`.github/workflows/ci-mobile.yml` 的 bundle size gate），而这些写路径只在用户点开
 * 「编辑」「批量入库」面板时才用到。放进独立 chunk 既不牺牲功能，也不把首屏包体顶过门线。
 *
 * 所有上下文（当前屋企、角色、网络态、toast、刷新快照）由 store 显式传入，
 * 因此本模块本身不持有任何全局状态，可以安全地被懒加载与单测直接调用。
 */
export interface ItemActionContext {
  householdId: number;
  household: HouseholdSnapshot;
  role: HouseholdRole;
  backendMode: 'online' | 'reconnecting' | 'offline' | 'mock';
  nickname: string;
  toast: (message: string) => void;
  /** 重新拉整快照（服务端写成功后必须回读，不在本地猜测新值）。 */
  refresh: () => Promise<void>;
}

export interface ItemEditPayload {
  name: string;
  category: string;
  iconKey: string;
  quantity: number;
  expireDays: number | null;
  seasonal: boolean;
}

function actionErrorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return '物品刚被家人更新，已为你刷新最新记录';
    return err.message;
  }
  return err instanceof Error ? err.message : fallback;
}

function findItem(ctx: ItemActionContext, itemId: string): StorageItem | undefined {
  return ctx.household.items.find((it) => it.id === itemId);
}

function rejectIfDisconnected(ctx: ItemActionContext): boolean {
  if (ctx.backendMode === 'offline') {
    ctx.toast('当前离线，操作未提交，请恢复网络后重试');
    return true;
  }
  if (ctx.backendMode === 'reconnecting') {
    ctx.toast('重连中，操作未提交，请等待连接恢复后重试');
    return true;
  }
  return false;
}

/** 编辑物品（名称/图标/数量/过期天数/归类）。 */
export async function runItemEdit(
  ctx: ItemActionContext,
  itemId: string,
  payload: ItemEditPayload
): Promise<boolean> {
  if (rejectIfDisconnected(ctx)) return false;
  const it = findItem(ctx, itemId);
  if (!it) return false;

  if (ctx.backendMode === 'online') {
    try {
      await apiClient.updateItem(ctx.householdId, itemId, {
        name: payload.name,
        category: payload.category,
        iconKey: payload.iconKey,
        quantity: payload.quantity,
        expireDays: payload.expireDays,
        seasonal: payload.seasonal,
        expectedVersion: it.version
      });
      await ctx.refresh();
      ctx.toast(`已保存「${payload.name}」的修改`);
      return true;
    } catch (err) {
      if (err instanceof ApiError) await ctx.refresh();
      ctx.toast(actionErrorText(err, '保存失败'));
      return false;
    }
  }

  // 离线预览（显式演示模式）：本地改，行为与在线一致但不假装同步成功
  it.name = payload.name;
  it.category = payload.category;
  it.icon = payload.iconKey;
  it.quantity = payload.quantity;
  it.expireAt = payload.expireDays && payload.expireDays > 0 ? futureIsoDate(payload.expireDays) : null;
  it.seasonal = payload.seasonal;
  it.version += 1;
  ctx.toast(`已保存「${payload.name}」的修改（离线预览）`);
  return true;
}

/** 跨格移动（含跨家具、跨房间）：只改该行 compartmentId，原格自然不再持有它。 */
export async function runItemMove(
  ctx: ItemActionContext,
  itemId: string,
  targetCompartmentId: string,
  targetLabel: string,
  numericTargetCompartmentId: number | null
): Promise<boolean> {
  if (rejectIfDisconnected(ctx)) return false;
  const it = findItem(ctx, itemId);
  if (!it) return false;

  if (ctx.backendMode === 'online') {
    if (numericTargetCompartmentId === null) {
      ctx.toast('目标储物格无效，请重新选择');
      return false;
    }
    try {
      await apiClient.moveItem(ctx.householdId, itemId, {
        targetCompartmentId: numericTargetCompartmentId,
        expectedVersion: it.version
      });
      await ctx.refresh();
      ctx.toast(`已把「${it.name}」移到 ${targetLabel}`);
      return true;
    } catch (err) {
      if (err instanceof ApiError) await ctx.refresh();
      ctx.toast(actionErrorText(err, '移动失败'));
      return false;
    }
  }

  it.compartmentId = targetCompartmentId;
  it.version += 1;
  ctx.toast(`已移动「${it.name}」（离线预览）`);
  return true;
}

/** 删除物品：删除后列表与搜索都不再命中（UI 侧二步确认后再调这里）。 */
export async function runItemDelete(
  ctx: ItemActionContext,
  itemId: string
): Promise<boolean> {
  if (rejectIfDisconnected(ctx)) return false;
  const it = findItem(ctx, itemId);
  if (!it) return false;
  const name = it.name;

  if (ctx.backendMode === 'online') {
    try {
      await apiClient.deleteItem(ctx.householdId, itemId);
      await ctx.refresh();
      ctx.toast(`已删除「${name}」`);
      return true;
    } catch (err) {
      if (err instanceof ApiError) await ctx.refresh();
      ctx.toast(actionErrorText(err, '删除失败'));
      return false;
    }
  }

  ctx.household.items = ctx.household.items.filter((x) => x.id !== itemId);
  ctx.toast(`已删除「${name}」（离线预览）`);
  return true;
}

/**
 * 批量入库：一次提交多行，**部分失败逐条可见**。
 * 在线态由服务端逐行返回成败；离线预览态本地模拟同样的行结果结构（不伪装成接口成功）。
 */
export async function runBatchAddItems(
  ctx: ItemActionContext,
  rows: BatchItemRowPayloadDto[]
): Promise<BatchItemResultDto | null> {
  if (rejectIfDisconnected(ctx)) return null;
  if (rows.length === 0) {
    ctx.toast('至少填写一行再提交');
    return null;
  }

  if (ctx.backendMode === 'online') {
    try {
      const res = await apiClient.createItemsBatch(ctx.householdId, rows);
      if (res.succeeded > 0) await ctx.refresh();
      ctx.toast(res.summary);
      return res;
    } catch (err) {
      ctx.toast(actionErrorText(err, '批量入库失败'));
      return null;
    }
  }

  const batchId = `PB-LOCAL-${Date.now()}`;
  const result: BatchItemResultDto = {
    batchId,
    total: rows.length,
    succeeded: 0,
    failed: 0,
    snapshotVersion: ctx.household.snapshotVersion,
    actorName: ctx.nickname,
    summary: '',
    rows: []
  };
  rows.forEach((row, index) => {
    const name = row.name.trim();
    if (!name) {
      result.rows.push({
        index,
        success: false,
        itemId: null,
        name,
        errorCode: 'BAD_REQUEST',
        errorMessage: '物品名称不能为空'
      });
      result.failed += 1;
      return;
    }
    const newId = `item_${Date.now()}_${index}`;
    ctx.household.items.unshift({
      id: newId,
      householdId: ctx.household.householdId,
      compartmentId: String(row.compartmentId),
      name,
      category: row.category || '日用',
      icon: row.iconKey ?? 'package',
      quantity: row.quantity ?? 1,
      expireAt: row.expireDays && row.expireDays > 0 ? futureIsoDate(row.expireDays) : null,
      seasonal: Boolean(row.seasonal),
      takenByName: null,
      updatedByName: ctx.nickname,
      version: 1,
      batchId
    });
    result.rows.push({ index, success: true, itemId: newId, name, errorCode: null, errorMessage: null });
    result.succeeded += 1;
  });
  result.summary = `批量入库 ${result.succeeded} 成功 / ${result.failed} 失败（批次 ${batchId}）`;
  ctx.toast(result.summary + '（离线预览）');
  return result;
}
