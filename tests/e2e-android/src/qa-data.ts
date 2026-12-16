/**
 * QA 自建测试数据（可复现）：专用账号 + 自建 household + 房间/家具/储物格。
 *
 * 纪律：
 * - **禁止 `docker compose down -v`**，也不碰他人已有数据；所有数据都挂在本次运行新建的
 *   专用账号下，报告里写明 username / householdId / itemId 供开发方按同 ID 复现。
 * - 每次运行都新建账号（带时间戳后缀），失败重跑不会撞 409，也不会互相污染。
 */
import { BackendApi, QA_PASSWORD_VALUE, uniqueUsername, type AuthDto } from './api';

export interface QaContext {
  owner: AuthDto;
  viewer: AuthDto;
  householdId: number;
  householdName: string;
  roomId: string;
  furnitureId: string;
  /** 家具模板自动生成的抽屉/储物格（取第一个）。 */
  compartmentId: string;
  inviteCode: string;
}

/** 创建 OWNER 账号 + 自建 household + 1 房间 + 1 家具（含自动生成储物格）。 */
export async function createOwnerHousehold(api: BackendApi, tag: string): Promise<{
  owner: AuthDto;
  householdId: number;
  householdName: string;
  roomId: string;
  furnitureId: string;
  compartmentId: string;
}> {
  const username = uniqueUsername(`qa2${tag}`);
  const owner = await api.register(username, QA_PASSWORD_VALUE, `QA-${tag}`);
  // B1（SpaceBuilder Q1）后注册只会创建「空白屋企 + OWNER 成员关系」，不再预置主卧/起始抽屉/起始收纳格。
  // 注册响应仍带 defaultHouseholdId / households[0]；端侧要观测的数据必须写进这间默认屋企
  // （本函数紧接着经现有 POST /rooms + /furnitures 建最小房间+家具，兼容 B1 前后）。
  const householdId = Number(owner.defaultHouseholdId ?? owner.households[0]?.householdId);
  if (!householdId) {
    throw new Error(`账号 ${username} 注册后没有默认屋企：${JSON.stringify(owner)}`);
  }
  const householdName = owner.households.find((h) => Number(h.householdId) === householdId)?.name ?? `QA层2-${tag}`;

  const room = await api.createRoom(owner.token, householdId, { name: '验收房间', widthM: 5.4, depthM: 4.8 });
  const furniture = await api.createFurniture(owner.token, householdId, String(room.id), {
    name: 'QA 验收柜 · 抽屉',
    shortName: 'QA柜',
    templateType: 'drawer_unit',
    pos: [-0.3, 0.65, -1.75],
    size: [1.45, 1.3, 0.72]
  });
  const snapshot = await api.snapshotT(owner.token, householdId);
  const compartmentId =
    snapshot.rooms
      .flatMap((r) => r.furnitures)
      .find((f) => String(f.id) === String(furniture.id))
      ?.compartments[0]?.id ?? undefined;
  if (!compartmentId) {
    throw new Error(`家具 ${furniture.id} 没有自动生成储物格，快照结构: ${JSON.stringify(snapshot.rooms)}`);
  }
  return {
    owner,
    householdId,
    householdName,
    roomId: String(room.id),
    furnitureId: String(furniture.id),
    compartmentId: String(compartmentId)
  };
}

/** OWNER 生成 VIEWER 邀请码 → 另一个专用账号加入 → 得到 VIEWER 账号。 */
export async function addViewer(api: BackendApi, ownerToken: string, householdId: number, tag: string): Promise<{
  viewer: AuthDto;
  inviteCode: string;
}> {
  const invite = await api.createInvite(ownerToken, householdId, 'VIEWER');
  const viewerName = uniqueUsername(`qa2v${tag}`);
  const viewer = await api.register(viewerName, QA_PASSWORD_VALUE, `QA-V-${tag}`);
  await api.joinByInvite(viewer.token, invite.inviteCode);
  return { viewer, inviteCode: invite.inviteCode };
}

export async function buildQaContext(api: BackendApi, tag: string): Promise<QaContext> {
  const base = await createOwnerHousehold(api, tag);
  const { viewer, inviteCode } = await addViewer(api, base.owner.token, base.householdId, tag);
  return { ...base, viewer, inviteCode };
}
