# 04. StowNest 首期核心 REST 与 SSE API 契约

- **Base Path**: `/api/v1`
- **认证 Header**: `Authorization: Bearer <saToken>`（由 Sa-Token 签发，登录/注册/健康检查接口除外）
- **家庭上下文**: 涉及具体屋企资源的接口，通过 URL 路径 `{householdId}` 传入（亦支持 Header `X-Household-Id` 辅助校验，若同时存在且不一致则拒绝请求）。

---

## 1. 统一响应信封与错误码

```json
{
  "code": "OK",
  "message": "success",
  "data": {},
  "timestamp": "2026-12-09T12:00:00Z"
}
```

| 错误码 `code` | HTTP 状态码 | 含义 |
| :--- | :--- | :--- |
| `OK` | 200 | 请求成功 |
| `BAD_REQUEST` | 400 | 参数校验失败 / 缺少 `householdId` |
| `UNAUTHORIZED` | 401 | 未登录或 Sa-Token 已失效 |
| `FORBIDDEN` / `HOUSEHOLD_ACCESS_DENIED` | 403 | 非该屋企成员或角色等级不足 |
| `RESOURCE_NOT_FOUND` | 404 | 屋企 / 房间 / 家具 / 抽屉 / 物品不存在 |
| `CONFLICT` | 409 | 乐观锁冲突（物品已被家人同时修改/拿走） |
| `AI_SERVICE_UNAVAILABLE` | 503 | AI 识图供应商暂不可用或限流 |

---

## 2. 认证与跨端会话（`AuthController`）

| 方法与路径 | 说明 | 核心请求体 / 响应 |
| :--- | :--- | :--- |
| `POST /auth/login` | 账号登录（支持跨端设备类型 `ANDROID` / `IOS` / `WEB`） | Req: `{ username, password, deviceType }` → Resp: `{ token, userId, nickname, defaultHouseholdId }` |
| `POST /auth/logout` | 退出当前设备登录 | 仅注销当前设备 Token |
| `GET /auth/me` | 获取当前账号资料及所属屋企摘要列表 | Resp: `{ user, households: [{ householdId, name, role }] }` |

---

## 3. 屋企与多家庭交叉成员协作（`HouseholdController`）

| 方法与路径 | 最低角色 | 说明 |
| :--- | :--- | :--- |
| `GET /households` | 登录用户 | 列出当前账号所属的全部屋企及各自角色（`OWNER / ADMIN / MEMBER / VIEWER`） |
| `POST /households` | 登录用户 | 创建新屋企，创建者自动成为 `OWNER` |
| `POST /households/{householdId}/invites` | `ADMIN` | 生成短期 6 位邀请码（可选默认授予角色 `MEMBER` / `VIEWER`） |
| `POST /households/join` | 登录用户 | 输入邀请码加入他人屋企（不影响自己名下已有屋企） |
| `PATCH /households/{householdId}/members/{memberUserId}/role` | `OWNER` | 变更成员角色，并即时驱逐 Redis 角色缓存 |
| `GET /households/{householdId}/members` | `VIEWER` | 家庭成员列表：`userId / displayName / initials / avatarBg / role / joinedAt`（不返回伪造的 `lastActiveAt`，当前 users 表未持久化最近活跃时间） |
| `DELETE /households/{householdId}/members/{memberUserId}` | `ADMIN` | 移除成员；**`OWNER` 永不可被移除**，移除自己请走 `leave`；成功写 `member_remove` 审计并递增 `snapshotVersion` |
| `GET /households/{householdId}/invites` | `ADMIN` | 邀请码列表：`inviteCode / defaultRole / expiresAt / maxUses / usedCount / revoked / expired / createdBy` |
| `POST /households/{householdId}/invites/{inviteId}/revoke` | `ADMIN`（或创建者） | 撤销邀请码（`revoked_at` 置位）；已撤销 / 已过期一律幂等返回 `revoked=true`，不再 4xx |
| `POST /households/{householdId}/leave` | `VIEWER` | 主动退出；**最后一名 `OWNER` 退出返回 409**「你是唯一屋主，请先转让屋企或解散」，其余角色可直接退出；成功写 `member_leave` 审计 |
| `POST /households/{householdId}/transfer-owner` | `OWNER` | `{ targetUserId }`，目标必须是本屋企成员；同一事务内替换 `households.owner_user_id` 并把原 `OWNER` 降为 `ADMIN`、目标升为 `OWNER` |
| `DELETE /households/{householdId}` | `OWNER` | 解散屋企，需 `{ confirmName }` 与屋企名**完全一致**（否则 400）；先写 `household_dissolve` 审计，再依赖既有 `ON DELETE CASCADE` 清理子树；V7 起该审计行**不随解散删除**（`household_id` 置空、`household_ref_id` 保留原 id），倒查口径见 `docs/03-database-and-rbac.md` §3.1，**不新增 HTTP 端点** |

响应字段无变化：快照活动流 `logs[]` 仍为 `id / time / member / action / roomLabel / createdAt`，
新增的 `householdRefId` 只落在库内供运维倒查，不下发前端，因此移动端类型无需同步。

### 3.1 邀请码兑换的并发与枚举防护（PKG-02）

- `POST /households/join` 不再"先查后写"：事务内 `SELECT ... FOR UPDATE` 锁住邀请码行，重读 `used_count / revoked_at / expires_at` 后，先走条件自增
  （`WHERE used_count < max_uses AND expires_at > NOW() AND revoked_at IS NULL`）再插入成员；插入撞 `uk_household_user` 时整笔事务回滚并返回 **409「你已是该屋企成员」**（次数不会被白烧）。
- 验收口径：同一邀请码并发两人加入时，`max_uses=1` 只允许一人成功、另一人 409；成员表不会出现同一用户双行（`HouseholdLifecycleIT` 用双线程并发验证）。
- 枚举防护：兑换按 `userId` 限流（默认 **10 次 / 15 分钟**，`stownest.rate-limit.invite-join-per-user` / `-window-seconds`，环境变量 `STOWNEST_INVITE_JOIN_PER_USER` / `STOWNEST_INVITE_JOIN_WINDOW_SECONDS`），超限 429 + `Retry-After`。

### 3.2 角色变更的生效时延（实测结论）

- **写接口：即时生效，无需重登。** Sa-Token 会话不缓存 `currentHouseholdId`，每个请求都经 `HouseholdPermissionAspect` → `HouseholdRoleCacheService` 解析角色；角色变更路径（`PATCH .../role`、`leave`、`remove`、`transfer-owner`、邀请兑换）都会 `evict` 对应的 Redis 角色键。`HouseholdLifecycleIT` 用**同一个 token** 实测：把成员从 `MEMBER` 改为 `VIEWER` 后，紧接着的 `POST /items` 立刻 403，而 `GET /members`、`GET /snapshot` 仍 200。
- **SSE 长连接：只读降级不断流，失去成员资格立刻断流。** 建连时校验 `VIEWER`，之后不再逐帧鉴权：
  - `MEMBER → VIEWER` 降级后既有连接仍会收到事件（只读角色收事件属于允许行为，`HouseholdLifecycleIT#sseStreamSurvivesDowngradeButIsClosedOnRemoval` 实测覆盖）；
  - 成员被**移除 / 主动退出 / 屋企解散**时，服务端调用 `HouseholdEventBroker#disconnectUser` 主动 `complete()` 该用户在该屋企的全部 SSE 连接，浏览器侧表现为流关闭（`__EOF__`），不需要重登、也不必等 30 分钟超时或 25 秒心跳。
- **已知边界（不复位语义）**：直接改库（不经业务接口）变更角色时，最多会有 10 分钟的 Redis 角色缓存陈旧窗口（`HouseholdRoleCacheService` TTL），运维改库后需手动 `DEL stownest:hm:role:{householdId}:{userId}`。

---

## 4. 3D 空间快照与布局编辑（`SpaceController`）

| 方法与路径 | 最低角色 | 说明 |
| :--- | :--- | :--- |
| `GET /households/{householdId}/snapshot` | `VIEWER` | 返回前端渲染 3D 所需整屋快照（`rooms + furnitures + compartments + items + members + snapshotVersion`） |
| `POST /households/{householdId}/rooms` | `ADMIN` | 新增房间（支持设置尺寸 `widthM`, `depthM` 与 `sortOrder`） |
| `PATCH /households/{householdId}/rooms/reorder` | `ADMIN` | 批量更新房间顺序，同步左侧竖向阻尼滑块顺序 |
| `POST /households/{householdId}/rooms/{roomId}/furnitures` | `ADMIN` | 根据家具模板放置家具（自动生成默认抽屉 `Compartment`） |
| `PATCH /households/{householdId}/furnitures/{furnitureId}` | `ADMIN` | 更新坐标 `pos`、尺寸 `size` 或 `rotationY`（网格吸附结果落库） |

---

## 5. 物品管理、混合寻物与拿取状态（`ItemController`）

| 方法与路径 | 最低角色 | 说明 |
| :--- | :--- | :--- |
| `GET /households/{householdId}/items` | `VIEWER` | 按房间 / 柜格 / `filter=all\|expiry\|seasonal\|taken` 查询 2D 清单 |
| `GET /households/{householdId}/items/search?q=...` | `VIEWER` | 关键词模糊（`pg_trgm`）+ 语义向量（`pgvector`）混合寻物，返回精确定位路径以驱动 3D 镜头飞往目标 |
| `POST /households/{householdId}/items` | `MEMBER` | 单件或批量确认入库，并自动记录一条家庭动态 |
| `POST /households/{householdId}/items/{itemId}/take` | `MEMBER` | 标记「我拿走了」（带 `version` 乐观锁防并发冲突） |
| `POST /households/{householdId}/items/{itemId}/return` | `MEMBER` | 标记「已放回原位」 |

---

## 6. 照片直传与 AI 识物（`AiScanController`）

1. **申请直传凭证**：`POST /households/{householdId}/media/presign`（`MEMBER`）→ 返回 MinIO/S3 Presigned PUT URL 与 `objectKey`。
2. **触发拍照识物**：`POST /households/{householdId}/ai/photo-scan`（`MEMBER`）
   - 请求：`{ compartmentId, imageUrl, hintText }`
   - 响应（由 `stownest-ai-spi` 统一 DTO 输出，绝不暴露 AgentScope 内部类型）：
   ```json
   {
     "code": "OK",
     "data": {
       "provider": "mock-agentscope",
       "candidates": [
         {
           "name": "日式退烧贴 (6片)",
           "category": "药品",
           "quantity": 1,
           "suggestedExpireDays": 28,
           "seasonal": false,
           "confidence": 0.96,
           "bbox": [0.18, 0.22, 0.44, 0.51]
         }
       ]
     }
   }
   ```

---

## 7. 家庭实时动态推送（`HouseholdEventController`）

- `GET /households/{householdId}/events`（`VIEWER`，`text/event-stream`）
- 服务端按 `householdId` 分组维护 `SseEmitter` 连接池；成员新增物品、拿走/放回或空间编辑提交后，广播轻量事件通知同屋企在线端刷新快照或动态列表：
  - `event: item-changed` / `event: space-changed`
  - `data: { "householdId": 1001, "snapshotVersion": 13, "actorName": "爸爸", "summary": "拿走了「家用剪刀」" }`
- 成员被移除 / 退出 / 屋企解散时，服务端主动关闭该用户的 SSE 连接（见 §3.2）。

### 7.1 握手事件 `connected`

建连成功后立即下发，用于告知客户端本次连接所属屋企与**服务端实际生效的心跳间隔**（客户端据此自证配置，并与自己的看门狗做耦合校验）：

```
event: connected
data: {"householdId":1001,"heartbeatMs":25000}
```

### 7.2 心跳事件 `heartbeat`（具名事件，无 id）

```
event: heartbeat
data: {"ts":1733812345678}
```

- **具名事件**：老实现发的是 SSE 注释行（`:heartbeat`），客户端只能看到「字节在动」却拿不到任何事件，
  无法把「服务端还活着」与「连接半死」区分开；改为具名事件后，客户端每收到一次心跳就刷新一次
  「最近字节时刻」，看门狗才有真实输入（Issue #21）。
- **不带 `id:`**：心跳不参与 `Last-Event-ID` 回放，不计入业务事件，也不推进 `snapshotVersion`；
  因此客户端断线重连后的补发/对账只看 `item-changed` / `space-changed`，心跳永远不会被当成业务变更。
- **默认 25s**：`stownest.sse.heartbeat-ms`（环境变量 `STOWNEST_SSE_HEARTBEAT_MS` 覆盖）。
  客户端看门狗默认 45s（心跳 25s × 1.8），两个默认值的耦合由
  `tests/e2e/scripts/assert-sse-coupling.mjs` 在 CI 里机械校验。
- **老客户端兼容**：只监听 `item-changed` / `space-changed` 的实现会把未知具名事件忽略掉，行为与改造前一致。
