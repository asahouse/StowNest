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
| `FORBIDDEN` / `HOUSEHOLD_ACCESS_DENIED` | 403 | 非该屋企成员、角色等级不足，或无权访问单柜隐私（`RESTRICTED`）受限资源（绝不返回 404 或过滤后空对象） |
| `RESOURCE_NOT_FOUND` | 404 | 屋企 / 房间 / 家具 / 抽屉 / 物品不存在 |
| `CONFLICT` | 409 | 乐观锁冲突（物品已被家人同时修改/拿走） |
| `AI_SERVICE_UNAVAILABLE` | 503 | AI 识图供应商不可用（SPI 接缝异常降级，语义见 §1.1）；额度超限**不走此码**，仍是 429 |

---

### 1.1 AI 识图降级语义：`503 AI_SERVICE_UNAVAILABLE`

> 对客户端可见的契约（PO 裁定）。实现：`AiScanController#callVisionProvider`；仅作用于 `POST /households/{householdId}/ai/photo-scan`。

- **何时返回**：位于 `stownest-ai-spi` 接缝的视觉供应商抛 `RuntimeException`（供应商未配置、不可达、供应商内部错误）时，由控制器收敛为 `503`，`message` 固定为 `AI 识别服务暂不可用`。**限流不走这条路**：DEC-02 额度超限仍返回 `429 AI_RATE_LIMIT_MINUTE` / `429 AI_QUOTA_DAILY_EXHAUSTED`（`RateLimitException` 分支），两者客户端语义不同。
- **不带 `Retry-After`**：`Retry-After` / `X-RateLimit-Remaining` / `X-RateLimit-Daily-Remaining` 仅由 `GlobalExceptionHandler` 在 `RateLimitException` 分支写入，**503 不承诺 `Retry-After`**；服务端**不自动重试**供应商，客户端也不应据此排队重试。
- **错误信封**：与 §1 全局信封一致 `{ code, message, data: null, timestamp }`，`code = AI_SERVICE_UNAVAILABLE`；**不回显**供应商异常 message、端点 URL、密钥或栈帧（服务端日志同样只记适配器名 + 异常类型）。追踪号沿用全局口径：仅 `500 INTERNAL_ERROR` 兜底分支把「（追踪号: xxx）」写进 `message`，503 无独立 `traceId` 字段/文案。
- **前端降级分支**：`useSpaceStore` 将 `status === 503 || code === 'AI_SERVICE_UNAVAILABLE'` 映射为 `lastAiScanError.kind = 'service_unavailable'`，提示「智能识别暂时繁忙，已为你保留照片，可直接手动填写清单入库」，**不自动重试**；照片与已填清单保留，用户可手动录入（`PhotoScanModal` 的 503 提示条）。

---

## 2. 认证与跨端会话（`AuthController`）

| 方法与路径 | 说明 | 核心请求体 / 响应 |
| :--- | :--- | :--- |
| `POST /auth/login` | 账号登录（支持跨端设备类型 `ANDROID` / `IOS` / `WEB`） | Req: `{ username, password, deviceType }` → Resp: `{ token, userId, nickname, defaultHouseholdId }` |
| `POST /auth/register` | 注册新账号（SpaceBuilder Phase B-1 Q1） | Req: `{ username, password, nickname?, phone?, deviceType? }` → Resp: 同登录响应；**仅创建空白屋企 + `OWNER` 成员关系（0 房间 / 0 家具 / 0 抽屉）**，不再预置默认主卧与 `drawer_unit` 起始家具；登录后由前端 Step 0「开始搭空间」引导调用既有 `POST /rooms` 建第一个房间 |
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
| `GET /households/{householdId}/snapshot` | `VIEWER` | 返回前端渲染 3D 所需整屋快照（`rooms + furnitures + compartments + items + members + snapshotVersion`）；`RoomDto.layoutSource` / `FurnitureDto.layoutSource` 同步回读（`NULL` 归一为 `MANUAL`，见 §4.1）；PKG-06 起 `FurnitureDto` 新增 `visibility`（`HOUSEHOLD \| RESTRICTED`）且 `sharedMemberIds` 对受限柜仅返回白名单，无权限者快照完全省略受限家具、其抽屉、物品与关联动态 |
| `POST /households/{householdId}/rooms` | `ADMIN` | 新增房间（支持设置尺寸 `widthM`, `depthM`；`sortOrder` 由服务端按当前房间数追加）；可选 `layoutSource`（缺省 `MANUAL`，见 §4.1） |
| `PATCH /households/{householdId}/rooms/{roomId}` | `ADMIN` | 更新房间名称 / 宽深（`areaSqm` 由 `widthM × depthM` 重算）；可选 `layoutSource`（未传按 `MANUAL` 落库，见 §4.1） |
| `DELETE /households/{householdId}/rooms/{roomId}` | `ADMIN` | 删除房间：家具 → 抽屉/隔层 → 物品按 V1 schema 的 `ON DELETE CASCADE` 级联清理，不留孤儿；剩余房间 `sortOrder` 重排 |
| `PATCH /households/{householdId}/rooms/reorder` | `ADMIN` | 批量更新房间顺序（body `roomIds` 必须是当前屋企全部房间的完整集合），同步左侧竖向阻尼滑块顺序 |
| `POST /households/{householdId}/rooms/{roomId}/furnitures` | `ADMIN` | 根据家具模板放置家具（自动生成默认抽屉 `Compartment`）；可选 `rotationY`（仅接受 `0/90/180/270`，缺省 `0`，非法 400，见 §4.1）与可选 `layoutSource`（缺省 `MANUAL`）；`wall_cabinet` 缺省坐标悬空 `y=1.75`、缺省尺寸 `[2.30,0.88,0.55]`（见 §4.1） |
| `PATCH /households/{householdId}/furnitures/{furnitureId}` | `ADMIN` | 更新名称 / 简称 / 坐标 `pos` / 尺寸 `size` / 旋转角 `rotationY`（仅接受 `0/90/180/270`，网格吸附结果落库）；可选 `layoutSource`（未传按 `MANUAL` 落库，见 §4.1） |
| `DELETE /households/{householdId}/furnitures/{furnitureId}` | `ADMIN` | 删除家具：其抽屉/隔层与物品由外键级联清理 |
| `POST /households/{householdId}/furnitures/{furnitureId}/compartments` | `ADMIN` | 新增抽屉/隔层（`name` 必填，`kind` 缺省 `drawer`，尺寸/偏移/滑出方向有安全缺省） |
| `PATCH /households/{householdId}/compartments/{compartmentId}` | `ADMIN` | 更新抽屉名称 / 类型 / 尺寸 / 相对偏移 / 滑出方向 / `sortOrder` |
| `DELETE /households/{householdId}/compartments/{compartmentId}` | `ADMIN` | 删除抽屉：其下物品由外键级联清理 |
| `PATCH /households/{householdId}/furnitures/{furnitureId}/compartments/reorder` | `ADMIN` | 重排单件家具的抽屉顺序（body `compartmentIds` 必须是该家具全部抽屉的完整集合） |
| `GET /households/{householdId}/furnitures/{furnitureId}/shares` | `OWNER`/`ADMIN` 或家具创建者 | （PKG-06 落地）查询单柜 `visibility`（`HOUSEHOLD \| RESTRICTED`）、白名单成员 `sharedMemberIds` 与 `snapshotVersion`；非授权者 `403 FORBIDDEN`，不存在/跨屋企 `404` |
| `PUT /households/{householdId}/furnitures/{furnitureId}/shares` | `OWNER`/`ADMIN` 或家具创建者 | （PKG-06 落地）更新单柜 `visibility` 与白名单成员（支持可选 `expectedSnapshotVersion`/`expectedVersion` 乐观锁，不匹配 `409`）；校验成员全属当前屋企并递增 `snapshotVersion`，同时向受影响用户定向推中性 `space-changed` |

### 4.1 布局来源 `layoutSource` 与吊柜默认高度（SpaceBuilder Phase B-1 / Q10 / Q13）

- **字段与枚举**：`rooms` / `furnitures` 同步落库 `layout_source`（迁移 `V9__space_layout_source.sql`，可空，`DEFAULT 'MANUAL'`，枚举 `MANUAL \| ESTIMATED \| SCANNED`）；表示「当前几何值的最后写入来源」（房间=尺寸来源，家具=摆放/尺寸来源）。
- **写接口可选入参**：`POST /rooms`、`PATCH /rooms/{roomId}`、`POST /rooms/{roomId}/furnitures`、`PATCH /furnitures/{furnitureId}` 均接受可选 `layoutSource`：
  - 缺省/未传 → 按 `MANUAL` 落库（手工搭建/手工修正即最后写入来源为手动；扫描/估算导入若未改该实体，需显式传入 `ESTIMATED` / `SCANNED` 以保留来源）；
  - 非法值（不在三枚举内，含空字符串/大小写不符）→ **400 `BAD_REQUEST`**，走统一错误信封 `{ code, message, data: null, timestamp }`（`message` 形如 `layoutSource 仅支持 MANUAL / ESTIMATED / SCANNED`），不落库、不半写入；
  - 手工创建/修改未传时写 `MANUAL`；`PATCH` 未传 `layoutSource` 会把该实体来源重置为 `MANUAL`（表达「本次写入为手工」）。
- **回读一致**：`POST`/`PATCH` 响应（`RoomEntity` / `FurnitureEntity`）带 `layoutSource`；`GET /snapshot` 的 `RoomDto.layoutSource` / `FurnitureDto.layoutSource` 同步回读，历史 `NULL` 一律归一为 `MANUAL`（不出现 `null` 来源）。
- **迁移号**：固定 `V9__space_layout_source.sql`（SpaceBuilder `layoutSource`）；**PKG-06 单柜隐私顺延 `V10`、物品别名顺延 `V11`**；不修改 V1、V3~V8 迁移文件；不动 `items` / `compartments`。
- **Q14 创建家具旋转角 `rotationY`**：`POST /rooms/{roomId}/furnitures` 接受可选 `rotationY`（`Integer`）：缺省/未传 → `0`；仅接受 `{0, 90, 180, 270}`；非法值（如 `45`）→ **400 `BAD_REQUEST`**（统一错误信封，`message` 形如 `rotationY 仅支持 0/90/180/270 度`），不落库、不半写入；响应 `FurnitureEntity.rotationY` 与快照 `FurnitureDto.rotationY` 回读一致；向后兼容旧调用（不传仍为 0）。
- **Q13 吊柜高度**：`wall_cabinet` 默认悬空中心高度 `pos.y = 1.75`（满足 ART-03 `y ≥ 1.45` 且 `y - h/2 ≥ 0`；默认尺寸 `[2.30, 0.88, 0.55]` 时 `1.75 - 0.44 = 1.31`）。后端通用坐标校验（`|分量| ≤ 12m`）**允许 `y=1.75`**（无模板级硬拒绝）；`POST /rooms/{roomId}/furnitures` 未传 `pos` 时，后端对 `wall_cabinet` 回退悬空坐标 `[0.0, 1.75, -1.5]`（未传 `size` 时缺省尺寸 `[2.30, 0.88, 0.55]`），其余模板保持既有回退坐标 `[0.0, 0.65, -1.5]` / 尺寸 `[1.4, 1.3, 0.72]`；前端 `defaultFurniturePlacement` 负责常规放置的默认高度。

---

## 5. 物品管理、混合寻物与拿取状态（`ItemController`）

| 方法与路径 | 最低角色 | 说明 |
| :--- | :--- | :--- |
| `GET /households/{householdId}/items` | `VIEWER` | 按房间 / 柜格 / `filter=all\|expiry\|seasonal\|taken` 查询 2D 清单（PKG-06 起按 §5.1 过滤不可见受限柜物品） |
| `GET /households/{householdId}/items/search?q=...` | `VIEWER` | 关键词模糊（`pg_trgm`）+ 语义向量（`pgvector`）混合寻物，返回精确定位路径以驱动 3D 镜头飞往目标（PKG-06 起经 §5.1 5 参签名过滤，受限柜对无权者 0 命中） |
| `GET /households/{householdId}/items/{itemId}` | `VIEWER` | （PKG-06 定型）单条物品读取；不存在或跨屋企返回 **404**，同屋企内无权访问受限柜物品返回 **403 `FORBIDDEN`**（不返回 404、不返回过滤后空对象） |
| `POST /households/{householdId}/items` | `MEMBER` | 单件或批量确认入库，并自动记录一条家庭动态 |
| `POST /households/{householdId}/items/{itemId}/take` | `MEMBER` | 标记「我拿走了」（带 `version` 乐观锁防并发冲突） |
| `POST /households/{householdId}/items/{itemId}/return` | `MEMBER` | 标记「已放回原位」 |
| `PUT /households/{householdId}/items/{itemId}` | `MEMBER` | （PKG-04）编辑名称 / 图标 / 数量 / 过期天数 / 归类 / 目标格；带 `expectedVersion` 乐观锁，不匹配 **409 `CONFLICT`** |
| `POST /households/{householdId}/items/{itemId}/move` | `MEMBER` | （PKG-04）跨格移动（可跨家具、跨房间，同屋企即可）；改的是同一行 `items.compartment_id`，原格不再持有该物品 |
| `POST /households/{householdId}/items/batch` | `MEMBER` | （PKG-04）批量入库 1~50 行，**部分失败逐条返回** `success / errorCode / errorMessage`；成功行共享同一个 `batchId` |
| `DELETE /households/{householdId}/items/{itemId}` | `MEMBER` | 删除物品（关联媒体进入 72h 宽限期 `DELETED`）；删除后 `GET /items` 与 `GET /items/search` 都不再命中 |
| `GET /households/{householdId}/ai/quota` | `VIEWER` | AI 每日余量真值（`dailyLimit / dailyUsed / dailyRemaining / minuteLimit`），端侧「今日剩余 N/100」徽章数据源 |

### 5.1 单柜隐私可见性与 `ItemMapper.hybridSearch` 签名扩展（PKG-06 / REQ-16，定型契约）
- **4 参签名追加 `viewerUserId`（向后兼容）**：
  - 保留既有 4 参签名 `ItemMapper.hybridSearch(Long householdId, String query, String vectorLiteral, int limit)` 的参数语义与既有调用点行为（作为兼容委托入口传入 `viewerUserId = null`，对 `RESTRICTED` 柜强制 fail-closed 仅匹配 `visibility = 'HOUSEHOLD'`，既有非受限柜用例零回归）；
  - 在 4 参末尾**追加**第 5 参 `viewerUserId`，定型标准签名为 `ItemMapper.hybridSearch(Long householdId, String query, String vectorLiteral, int limit, Long viewerUserId)`。
- **唯一注入点原则（Single Injection Point）**：
  - `viewerUserId` 是单柜隐私可见性判定的**唯一外部注入参数**；HTTP 链路严禁从 Query / Body / Header 接受客户端传入的 `viewerUserId`，必须统一由认证切面写入的 `HouseholdContext.requireUserId()` 注入；
  - 全部读/写/快照/活动流/媒体/SSE 入口均须收敛到 [`docs/06-privacy-visibility-miniform.md`](./06-privacy-visibility-miniform.md) 定义的同一单点谓词，**其它入口不得自行展开或拼装第二套可见性判断**。
- **共享管理契约与快照回读（PKG-06 落地）**：
  - `GET /households/{householdId}/furnitures/{furnitureId}/shares`（鉴权通过后业务校验 `OWNER`/`ADMIN` 或 `f.created_by == uid`，否则 `403 FORBIDDEN`；家具不存在或跨屋企 `404 RESOURCE_NOT_FOUND`）：返回 `{ furnitureId, visibility, sharedMemberIds, snapshotVersion }`；
  - `PUT /households/{householdId}/furnitures/{furnitureId}/shares`：请求体 `{ visibility, sharedMemberIds, expectedSnapshotVersion? }`（兼容 `expectedVersion`）；`visibility` 仅接受 `HOUSEHOLD | RESTRICTED`（非法 `400 BAD_REQUEST`）；`sharedMemberIds` 须全属当前屋企成员且非空值（越界/非成员 `400 BAD_REQUEST`）；携带乐观锁且与当前 `snapshotVersion` 不一致时返回 `409 CONFLICT`；写后更新白名单（`HOUSEHOLD` 时清空白名单）并递增 `snapshotVersion`，返回更新后的 `{ furnitureId, visibility, sharedMemberIds, snapshotVersion }` 并仅向变更前后可见集合并集推送中性 `space-changed`；
  - `GET /households/{householdId}/snapshot` 中的 `FurnitureDto` 新增 `visibility` 字段（`HOUSEHOLD | RESTRICTED`），`sharedMemberIds` 对 `HOUSEHOLD` 仍为全员 ID、对 `RESTRICTED` 仅返回白名单成员 ID。

---

### 5.2 入库请求体 `CreateItemRequest`（含扫描结果字段落库口径，P0-1 OBS-1/OBS-2）

`POST /households/{householdId}/items` 请求体（除 `compartmentId` / `name` 外均可选）：

| 字段 | 类型 | 必填 | 缺省 / 默认值 | 校验与落库口径 |
| :--- | :--- | :-: | :--- | :--- |
| `compartmentId` | `Long` | 是 | — | 必须属于当前屋企，否则 **403 `HOUSEHOLD_ACCESS_DENIED`** |
| `name` | `String` | 是 | — | 去首尾空白后落库；空白 **400 `BAD_REQUEST`** |
| `category` | `String` | 否 | 换季物品 `换季`，其余 `日用` | 空白等价缺省 |
| `expireDays` | `Integer` | 否 | `null`（不落 `expireAt`） | 与 `expireAt` 二选一；`expireDays > 0` 时落 `today + expireDays` |
| `expireAt` | `LocalDate`（`yyyy-MM-dd`） | 否 | `null` | 显式给出时优先于 `expireDays` |
| `seasonal` | `Boolean` | 否 | `false` | 严格反序列化（`StrictBooleanDeserializer`）：字符串 `"true"`/`""`、数字 `1`/`0` 一律 **400** |
| `photoObjectKey` | `String` | 否 | `null` | 传值时按媒体台账校验并绑定，非法对象键拒绝 |
| `iconKey` | `String` | 否 | **按 `expireAt` 派生**：`expireAt != null ? 'sparkles' : 'package'` | 命中图标白名单（20 核心键 + 17 扩展色板键 = **37 键**，与 `apps/mobile/src/constants/itemIconRegistry.ts` 同源）才原样落 `items.icon`；**缺省/空白/未收录/大小写不符/超长一律回退上述派生规则，返回 200（不 400、不 500）** |
| `quantity` | `Integer` | 否 | **`1`** | 必须是正整数且 `1 ≤ quantity ≤ 999`；越界或非整数 → **400 `BAD_REQUEST`**（Bean Validation），且不落库 |

落库与回读口径：

- 响应 `data.item` 回显 `icon` / `quantity`；`GET /items`、`GET /snapshot` 回读同一真值（`ItemCreateIconQuantityContractIT` 同时校验响应、直连 SQL 与 `GET /items` 三处一致）。
- **旧客户端零回归**：不传 `iconKey` / `quantity` 时，请求语义与历史版本逐字节一致（`icon = expireAt ? 'sparkles' : 'package'`、`quantity = 1`），既有 `ItemCreateSeasonalContractIT` 等用例不受影响。
- **`bbox` 不落库**：`photo-scan` 候选的 `bbox` 只用于前端候选缩略图的 DOM 框选高亮（`items.ai_bbox_json` 列保留给后续版本，本期不入库、不参与查询）。
- 前端口径：`PhotoScanModal` 点选候选后把候选的 `iconKey` / `quantity` 带入表单，客户在表单里改动后**以输入为准**；未选图标/数量时不传这两个字段（保持上一条零回归语义）。

---

### 5.3 物品生命周期接口（PKG-04，P0-3）

#### 5.3.1 编辑 `PUT /households/{householdId}/items/{itemId}`

请求体全部字段可选（`null`/缺省 = 不修改）：

| 字段 | 类型 | 口径 |
| :--- | :--- | :--- |
| `name` | `String` | 去首尾空白后落库；空白等价「不改」 |
| `category` | `String` | 同上 |
| `iconKey` | `String` | 命中 37 键白名单才落库；**非法/空白不改变现有图标**（与入库时「回退派生」刻意区分，编辑不得把图标洗成派生值） |
| `quantity` | `Integer` | `1 ≤ quantity ≤ 999`（Bean Validation 越界 400）；`null` 保留原值 |
| `expireDays` | `Integer` | 优先于 `expireAt`：`> 0` 落 `today + N`，`≤ 0` 清空过期日 |
| `expireAt` | `LocalDate` | `expireDays` 缺省时生效；`null` 即清空 |
| `seasonal` | `Boolean` | 严格反序列化（同入库） |
| `compartmentId` | `Long` | 改到另一格（同屋企）；不传则不改格 |
| `expectedVersion` | `Integer` | 乐观锁；与当前 `version` 不一致 → **409 `CONFLICT`** |

响应 `data.item` 为更新后的 `ItemDto`；`GET /items` 回读一致（`ItemLifecycleContractIT` 同时校验响应、`GET /items` 与直连 SQL）。

#### 5.3.2 跨格移动 `POST /households/{householdId}/items/{itemId}/move`

```json
{ "targetCompartmentId": 10007, "expectedVersion": 1 }
```

- 目标格必须属于当前屋企，否则 **403 `HOUSEHOLD_ACCESS_DENIED`**；`targetCompartmentId` 缺失 → **400 `BAD_REQUEST`**；
- 只改 `items.compartment_id`，因此「原格不再有它 / 目标格有它」在刷新与重开后都一致；
- 目标格与当前格相同视为幂等成功（不报错）。

#### 5.3.3 批量入库 `POST /households/{householdId}/items/batch`

```json
{ "rows": [ { "compartmentId": 10003, "name": "口罩", "category": "日用", "quantity": 5, "expireDays": null } ] }
```

- `rows` 长度 1~50，越界 → **400 `BAD_REQUEST`**；空数组同样 400；
- **每行独立事务**：某一行失败只回滚该行，其余行照常落库（不会整批 400，也不会整批回滚）；
- 行内校验（返回逐行可读原因，`errorCode` 沿用既有错误码）：`name` 空白 / 超 128 字、`category` 超 32 字、`quantity` 越界、`compartmentId` 缺失或跨屋企；
- 响应：

```json
{
  "batchId": "PB-20261210-185629-8FDD5E",
  "total": 2, "succeeded": 1, "failed": 1,
  "snapshotVersion": 14, "actorName": "我",
  "summary": "批量入库 1 成功 / 1 失败（批次 PB-...）",
  "rows": [
    { "index": 0, "success": true,  "itemId": "31", "name": "口罩", "errorCode": null, "errorMessage": null },
    { "index": 1, "success": false, "itemId": null, "name": "", "errorCode": "BAD_REQUEST", "errorMessage": "物品名称不能为空" }
  ]
}
```

- **新增字段 `batchId` 落库可读**：同一批次的成功行共享 `items.batch_id`（迁移 `V8__item_batch_id.sql`，可空 + 部分索引），`GET /items` / `GET /snapshot` 的 `ItemDto.batchId` 回读；端侧清单行显示「批量批次 PB-…」。

#### 5.3.4 AI 余量 `GET /households/{householdId}/ai/quota`

返回 `{ householdId, date, dailyLimit, dailyUsed, dailyRemaining, minuteLimit }`（`VIEWER` 及以上可读）。
端侧清单页徽章「今日剩余 N/100」直接读该接口，**不在端侧自行计数**；断网/不可达时不编造数字（徽章隐藏为「AI 余量待同步」）。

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
           "icon": "pill",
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
   - 候选字段：`name` / `category` / `icon`（图标键，取值见 §5.2 白名单）/ `quantity` / `suggestedExpireDays` / `seasonal` / `confidence` / `bbox`（归一化 `[x1, y1, x2, y2]`，仅前端渲染框选高亮，不入库）。

   - 降级语义：供应商异常 → `503 AI_SERVICE_UNAVAILABLE`（**不带 `Retry-After`**、不自动重试、不回显供应商异常/端点/密钥）；额度超限仍为 `429 AI_RATE_LIMIT_MINUTE` / `429 AI_QUOTA_DAILY_EXHAUSTED`。详见 §1.1。

---

## 7. 家庭实时动态推送（`HouseholdEventController`）

- `GET /households/{householdId}/events`（`VIEWER`，`text/event-stream`）
- 服务端按 `householdId` 分组维护 `SseEmitter` 连接池；成员新增物品、拿走/放回或空间编辑提交后，广播轻量事件通知同屋企在线端刷新快照或动态列表：
  - `event: item-changed` / `event: space-changed`
  - `data: { "householdId": 1001, "snapshotVersion": 13, "actorName": "爸爸", "summary": "拿走了「家用剪刀」" }`
- 成员被移除 / 退出 / 屋企解散时，服务端主动关闭该用户的 SSE 连接（见 §3.2）。
- **受限柜推送边界（PKG-06 定型）**：`RESTRICTED` 柜的物品变更与共享范围变更受 §5.1 同一可见性谓词约束，不得向无权限订阅者广播受限物品名或受限位置文案（见 `docs/06-privacy-visibility-miniform.md`）。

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
- **默认 25s / 看门狗 45s（PO 裁定保留）**：`stownest.sse.heartbeat-ms`（环境变量 `STOWNEST_SSE_HEARTBEAT_MS` 覆盖）默认为 **25000ms**；
  客户端 `SSE_WATCHDOG_TIMEOUT_MS`（构建期 `VITE_SSE_WATCHDOG_MS` 可覆盖）默认为 **45000ms**。两者的耦合由
  `tests/e2e/scripts/assert-sse-coupling.mjs`（CI `e2e` job 的 `Assert SSE heartbeat / watchdog coupling` step）**双向**机械校验：
  - **下界 `watchdog ≥ heartbeat × 1.8`**：依据是「容忍丢掉一个心跳（25s）再留 20s 抖动余量」，即 25s + 20s = 45s = 25s × 1.8。
    低于这条线，一次心跳延迟或网络抖动就会把在线连接误判成断网，横幅会在用户仍在线时乱闪。
  - **上界 `watchdog ≤ heartbeat × 3`**：防止有人把看门狗调到 10 分钟，把「断网感知」做成摆设——链路半死
    （TCP 不 RST、心跳全停）时用户要干坐十几分钟才看到横幅。25s × 3 = 75s 为允许上限。
  - 任一侧越界，脚本 `exit 1`，并在错误信息里打印 `heartbeat=<n>ms watchdog=<n>ms lower=1.8x upper=3x` 与具体违规方向。
- **老客户端兼容**：只监听 `item-changed` / `space-changed` 的实现会把未知具名事件忽略掉，行为与改造前一致。
