# StowNest（屋企 3D 收纳）全量测试用例矩阵

> 文档版本：v1.1
> 编写角色：屋企3D收纳-资深测试工程师
> 创建日期：2026-12-09（v1.1 更新于 2026-12-09）
> 适用范围：StowNest 首期 MVP（独立 Android 10 / API 29+ App 先发签名内测 APK，后续扩展 iOS + 全自建 Docker Compose 独立后端；含二期 AI 收纳管家隔离边界验证）
> 基线依据：`stownest-baseline-2026-12-09.md`、`docs/01~05`、M0 战略拍板（`DEC-02/03/04/05`）及只读源码走查（`apps/server`、`apps/mobile`）

---

## 1. 测试夹具与账号/家庭角色基准

依据 `V2__seed_demo_data.sql` 与 `HouseholdPermissionAspect` 设计，测试基线数据包含 3 个预置账号（默认密码 `stownest123`）、2 个交叉归属屋企，以及补充构造的 `VIEWER` 与外部陌生屋企夹具。

### 1.1 测试账号与多家庭交叉角色夹具表

| 夹具标识 | 用户名 (`userId`) | 在 `1001 我的屋企` 的角色 | 在 `1002 父母家` 的角色 | 在 `1003 陌生屋企` 的角色 | 用途说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `U_DEMO` | `demo` (`1`) | `OWNER` (40) | `MEMBER` (20) | 无归属 (`__NONE__`) | 核心跨屋企降权与越权验证 |
| `U_MOM` | `mom` (`2`) | `ADMIN` (30) | `OWNER` (40) | 无归属 (`__NONE__`) | 房主移交、邀请码与成员管理边界 |
| `U_DAD` | `dad` (`3`) | `MEMBER` (20) | `ADMIN` (30) | 无归属 (`__NONE__`) | 物品操作与空间编辑权限切分 |
| `U_VIEWER` *(测试构造)* | `guest` (`4`) | `VIEWER` (10) | 无归属 (`__NONE__`) | `OWNER` (40) | 只读访客全量写接口 403 拦截 |
| `U_OUTSIDER` *(测试构造)* | `stranger` (`5`) | 无归属 (`__NONE__`) | 无归属 (`__NONE__`) | `OWNER` (40) | 外部用户 IDOR 横向越权验证 |

### 1.2 核心空间与物品种子 ID 映射（用于接口与 IDOR 用例）

| 归属屋企 | 房间 ID | 家具 ID | 储物格 ID | 物品 ID（关键状态） |
| :--- | :--- | :--- | :--- | :--- |
| `1001 我的屋企` | `101` 主卧、`102` 客厅、`103` 厨房 | `1001`~`1010`（其中 `1007` 电视柜 `rotationY=180`） | `10001`~`10013` | `1` 布洛芬（+14天临期）、`4` 羽绒服（换季）、`10` 剪刀（`taken_by=3`, `version=2`） |
| `1002 父母家` | `201` 客厅、`202` 阳台 | `2001`~`2003` | `20001`~`20003` | `21` 血压计、`22` 阿司匹林（+16天临期）、`23` 老陈皮、`24` 洗衣凝珠（+22天临期） |

---

## 2. 跨家庭 RBAC 权限矩阵与安全越权测试用例（`TC-RBAC-*`）

### 2.1 全端点 × 角色权限对照矩阵

> 状态码约定：`200` = 业务成功 `code="OK"`；`401` = `UNAUTHORIZED`；`403` = `HOUSEHOLD_ACCESS_DENIED`；`400` = `BAD_REQUEST`。

| 端点路径 | 方法 | 未登录 | 陌生人（无归属） | `VIEWER` (10) | `MEMBER` (20) | `ADMIN` (30) | `OWNER` (40) | 注解/控制器要求 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `/api/v1/health` | `GET` | `200` | `200` | `200` | `200` | `200` | `200` | `SaTokenWebConfig` 放行 |
| `/api/v1/auth/login` | `POST` | `200` | `200` | `200` | `200` | `200` | `200` | 校验账密，签发设备 Token |
| `/api/v1/auth/register` | `POST` | `200` | `200` | `200` | `200` | `200` | `200` | 放行，重名返回 `409` |
| `/api/v1/auth/logout` | `POST` | `401` | `200` | `200` | `200` | `200` | `200` | 仅注销当前设备 Token |
| `/api/v1/auth/me` | `GET` | `401` | `200` | `200` | `200` | `200` | `200` | 需登录态 |
| `/api/v1/households` | `GET` / `POST` | `401` | `200` | `200` | `200` | `200` | `200` | 登录用户可查自己/新建屋企 |
| `/api/v1/households/join` | `POST` | `401` | `200` | `200` | `200` | `200` | `200` | 有效邀请码加入 |
| `/api/v1/households/{hid}/invites` | `POST` | `401` | `403` | `403` | `403` | `200` | `200` | `@RequireHouseholdRole(ADMIN)` |
| `/api/v1/households/{hid}/members/{uid}/role` | `PATCH` | `401` | `403` | `403` | `403` | `403` | `200` | `@RequireHouseholdRole(OWNER)` |
| `/api/v1/households/{hid}/snapshot` | `GET` | `401` | `403` | `200` | `200` | `200` | `200` | `@RequireHouseholdRole(VIEWER)` |
| `/api/v1/households/{hid}/rooms` | `POST` | `401` | `403` | `403` | `403` | `200` | `200` | `@RequireHouseholdRole(ADMIN)` |
| `/api/v1/households/{hid}/rooms/{rid}/furnitures` | `POST` | `401` | `403` | `403` | `403` | `200` | `200` | `@RequireHouseholdRole(ADMIN)` |
| `/api/v1/households/{hid}/items` | `GET` | `401` | `403` | `200` | `200` | `200` | `200` | `@RequireHouseholdRole(VIEWER)` |
| `/api/v1/households/{hid}/items/search?q=` | `GET` | `401` | `403` | `200` | `200` | `200` | `200` | `@RequireHouseholdRole(VIEWER)` |
| `/api/v1/households/{hid}/items` | `POST` | `401` | `403` | `403` | `200` | `200` | `200` | `@RequireHouseholdRole(MEMBER)` |
| `/api/v1/households/{hid}/items/{iid}/take` | `POST` | `401` | `403` | `403` | `200` | `200` | `200` | `@RequireHouseholdRole(MEMBER)` |
| `/api/v1/households/{hid}/items/{iid}/return` | `POST` | `401` | `403` | `403` | `200` | `200` | `200` | `@RequireHouseholdRole(MEMBER)` |
| `/api/v1/households/{hid}/media/presign` | `POST` | `401` | `403` | `403` | `200` | `200` | `200` | `@RequireHouseholdRole(MEMBER)` |
| `/api/v1/households/{hid}/ai/photo-scan` | `POST` | `401` | `403` | `403` | `200` | `200` | `200` | `@RequireHouseholdRole(MEMBER)` |
| `/api/v1/households/{hid}/events` | `GET` | `401` | `403` | `200` | `200` | `200` | `200` | `@RequireHouseholdRole(VIEWER)` |
| `/api/v1/telemetry/frontend` | `POST` | `200` | `200` | `200` | `200` | `200` | `200` | 免鉴权（需限流与防基数爆炸） |

### 2.2 核心跨家庭与安全越权测试用例

| 用例编号 | 优先级 | 测试场景 | 前置条件与操作步骤 | 预期结果与可观测性/数据断言 |
| :--- | :---: | :--- | :--- | :--- |
| `TC-RBAC-001` | P0 | 同账号跨家庭差异化权限实时切换 | `U_DEMO` 登录获得单一 `token`；依次调用：<br>1. `POST /households/1001/rooms`（OWNER 权限）<br>2. `GET /households/1002/snapshot`（MEMBER 权限）<br>3. `POST /households/1002/rooms`（需 ADMIN）<br>4. `PATCH /households/1001/members/3/role`（OWNER） | 1/2/4 返回 `200 OK`；第 3 步返回 `403 HOUSEHOLD_ACCESS_DENIED`，提示「需要屋企角色 ADMIN 及以上，当前为 MEMBER」；Prometheus `stownest_rbac_denied_total` +1。 |
| `TC-RBAC-002` | P0 | 外部用户访问陌生家庭（防 IDOR） | `U_OUTSIDER` 使用合法 Token 依次请求 `/households/1001/snapshot`、`/households/1001/items`、`/households/1001/events` | 全部返回 `403 HOUSEHOLD_ACCESS_DENIED`；Redis 写入 `stownest:hm:role:1001:5 = "__NONE__"`（TTL=60s）；不泄漏任何 1001 数据。 |
| `TC-RBAC-003` | P0 | 路径参数与 `X-Household-Id` Header 一致性与冲突拦截 | `U_DEMO` 登录：<br>A. Path=`1001` 且 Header `X-Household-Id: 1002`<br>B. Path=`1001` 且 Header `X-Household-Id: abc`<br>C. Path=`1001` 且不传 Header<br>D. Path=`0` 或 `-1` | A 返回 `400 BAD_REQUEST`（路径与 Header 不一致）；B 返回 `400 BAD_REQUEST`（格式非法）；C 按 `1001` 放行 `200`；D 返回 `400 BAD_REQUEST`（缺少有效 householdId）。 |
| `TC-RBAC-004` | P0 | 多端并发会话不串家（Android + Web） | `U_DEMO` 分别以 `deviceType=ANDROID` 与 `deviceType=WEB` 登录；Android 并发访问 `1001`，Web 同时并发访问 `1002`（压测 50 次交错请求） | 两端 Token 互不踢出；`1001` 快照与 `1002` 快照绝不串扰；AOP `finally` 确保 `HouseholdContext.current()` 始终为空，无 ThreadLocal 污染。 |
| `TC-RBAC-005` | P0 | 成员降权 Redis 角色缓存秒级失效 | `U_MOM` 先请求一次 `1001`（预热缓存 `stownest:hm:role:1001:2 = ADMIN`）；`U_DEMO` 调 `PATCH /households/1001/members/2/role` 将 `U_MOM` 降为 `VIEWER`；`U_MOM` 1 秒内调 `POST /households/1001/items` | Redis key `stownest:hm:role:1001:2` 立即删除；`U_MOM` 的写请求立即返回 `403 HOUSEHOLD_ACCESS_DENIED`，不会等到 10 分钟 TTL 过期才生效。 |
| `TC-RBAC-006` | P1 | 负缓存 `__NONE__` 被邀请入家后立即清除 | `U_OUTSIDER` 先越权访问 `/households/1001/snapshot` 触发 60 秒 `__NONE__` 缓存；随后使用 `U_DEMO` 生成的邀请码调用 `/households/join` 加入 `1001`，立即再访问 `/households/1001/snapshot` | `joinByInviteCode` 执行 `roleCacheService.evict(1001, 5)`，清除 `__NONE__` 占位；后续访问立即返回 `200 OK`（不能误报 403 持续 1 分钟）。 |
| `TC-RBAC-007` | P1 | Redis 缓存脏值容错自愈 | 人工向 Redis 写入 `stownest:hm:role:1001:3 = "INVALID_ROLE"`；`U_DAD` 请求 `GET /households/1001/snapshot` | `HouseholdRoleCacheService` 捕获 `IllegalArgumentException`，删除脏 key 并回源 PG 查询，恢复写入 `"MEMBER"`，接口返回 `200 OK`。 |
| `TC-RBAC-008` | P0 | 跨家庭子资源 IDOR：房间/物品归属错配 | `U_DEMO`（在 `1001` 为 OWNER，在 `1002` 为 MEMBER）在 `/households/1001/...` 下恶意传入 `1002` 的 ID：<br>A. `POST /households/1001/rooms/201/furnitures`<br>B. `POST /households/1001/items` (`compartmentId=20001`)<br>C. `POST /households/1001/items/21/take`<br>D. `POST /households/1001/items/21/return` | A/C/D 返回 `404 RESOURCE_NOT_FOUND`；B 返回 `403 HOUSEHOLD_ACCESS_DENIED`；`1002` 的家具与物品记录毫发无损，无日志产生。 |
| `TC-RBAC-009` | P0 | **【基线缺陷回归】** AI 识物接口跨家庭 `compartmentId` IDOR 校验 | `U_DEMO`（`1001` OWNER）调用 `POST /households/1001/ai/photo-scan`，请求体传入 `1002` 的 `compartmentId: 20001` 或不存在 ID `999999` | **预期应修复为**：拦截并抛出 `403/404`；**当前基线实况（`QA-BUG-001`）**：`AiScanController` 未校验 `compartmentId` 归属直接返回 `200 OK`。（待修复后转为强制回归门禁） |
| `TC-RBAC-010` | P1 | **【基线缺陷回归】** ADMIN 生成邀请码权限上限控制 | `U_MOM`（`1001` ADMIN）调用 `POST /households/1001/invites`，请求体传入 `{"defaultRole": "ADMIN"}` 与 `{"defaultRole": "OWNER"}` | `OWNER` 降级或拒绝；**当前基线实况（`QA-BUG-002`）**：`ADMIN` 可生成 `defaultRole=ADMIN` 邀请码实现横向自我提权，应限制 ADMIN 最高仅可签发 `MEMBER/VIEWER`。 |
| `TC-RBAC-011` | P1 | 唯一房主 (OWNER) 降级防孤儿校验 | `U_DEMO`（`1001` 唯一 OWNER）调 `PATCH /households/1001/members/1/role` 尝试将自己降级为 `ADMIN` | 返回 `400 BAD_REQUEST`（至少保留一位屋企房主 OWNER）；若先将 `U_MOM` 升为 `OWNER`（共 2 位 OWNER），则允许降级自身。 |
| `TC-RBAC-012` | P1 | VIEWER 角色全量写接口及前端操作隔离 | 为 `U_VIEWER` 授予 `1001` `VIEWER` 角色；测试全部写接口（增/改/取/还/识图/预签名/建房/建柜/发邀请）及前端 UI | 所有写接口返回 `403 HOUSEHOLD_ACCESS_DENIED`；前端点击「拿走/入库」阻断提示只读权限（后续需在前端直接置灰/隐藏写入口）。 |
| `TC-RBAC-013` | P1 | 邀请码边界：过期、次数耗尽、并发超用、重复加入 | 1. 构造 `expires_at < NOW()` 邀请码加入<br>2. 构造 `used_count = max_uses` 邀请码加入<br>3. 已在 `1001` 的 `U_MOM` 再次使用邀请码加入<br>4. `max_uses=1` 时 10 并发不同用户同时 `join` | 1/2 返回 `400 BAD_REQUEST`；3 幂等返回现有成员角色且不递增 `used_count`；4 仅允许 1 人成功（**当前基线缺陷 `QA-BUG-003`**：非原子更新会导致多人并发加入突破 `max_uses`）。 |
| `TC-RBAC-014` | P1 | `OPTIONS` CORS 预检免登录及响应头白名单 | 从 `Origin: capacitor://localhost` 与 `http://localhost:5173` 发送 `OPTIONS /api/v1/households/1001/snapshot`（不带 Token） | `SaRouter.match(SaHttpMethod.OPTIONS).stop()` 放行返回 `200`/`204`；`Access-Control-Expose-Headers` 包含 `sw8`（保障 SkyWalking Trace 透传）；禁止任意非法公网 Origin 通配。 |
| `TC-RBAC-015` | P2 | `MEMBER` 修改他人/共享单柜边界（一期预留/二期扩展） | 当 `SpaceDomainService` 支持家具级 `sharedMemberIds` 后，非共享成员访问或操作私有柜体 | 按单柜权限矩阵返回 `403` 并屏蔽私有柜物品明细。（当前基线 `SpaceDomainService.java` L159 统一映射为 `allMemberIds`）。 |

---

## 3. 认证会话与安全限流测试用例（`TC-AUTH-*`）

| 用例编号 | 优先级 | 测试场景 | 前置条件与操作步骤 | 预期结果与断言 |
| :--- | :---: | :--- | :--- | :--- |
| `TC-AUTH-001` | P0 | 手机号/用户名双标识登录与多端 `deviceType`（`DEC-03`） | 1. 分别使用 `username="demo"` 与绑定 `phone="13800000001"` 配合 `password="stownest123"` 调用 `POST /auth/login` (`deviceType="ANDROID"`)<br>2. `deviceType` 为空、密码错误或前后含空格 `" 13800000001 "`<br>3. 携带预留短信位字段（暂未启用）提交 | 1 手机号与用户名均登录成功返回 UUID Token 与所属屋企列表；2 `deviceType` 默认为 `"ANDROID"`，错密返回 `401`；3 预留短信字段暂不阻塞密码流，伪造短信字段不会绕过密码校验。 |
| `TC-AUTH-002` | P0 | 新账号注册冷启动（手机号/用户名 + 预留短信位，`DEC-03`） | 调用 `POST /auth/register`（传入 `username`、唯一 `phone`、`password`、`nickname` 及可选预留短信位字段） | 返回 `200 OK` 并自动登录；校验手机号格式合法性；PG 事务内新建 `users`、默认屋企(`OWNER`)、房间 `"主卧"`、家具 `"衣柜 A · 起始收纳抽屉"` 及 `"常备日用抽屉"`。 |
| `TC-AUTH-003` | P1 | 重复用户名/手机号注册拦截与参数空校验 | 1. 注册已存在 `username="demo"` 或已绑定 `phone="13800000001"`<br>2. `username=""` 或 `password=""` 或非法手机号格式 | 1 返回 `409 CONFLICT`（用户名或手机号已存在）；2 触发 `@Valid` 返回 `400 BAD_REQUEST`。 |
| `TC-AUTH-004` | P0 | 多端独立登出互不影响 | `U_DEMO` 同时登录 `ANDROID` (Token A) 与 `IOS` (Token B)；使用 Token A 调用 `POST /auth/logout`；分别用 A 和 B 调用 `GET /auth/me` | Token A 请求 `/auth/me` 返回 `401 UNAUTHORIZED`；Token B 请求 `/auth/me` 仍返回 `200 OK`（`sa-token.is-concurrent=true, is-share=false`）。 |
| `TC-AUTH-005` | P1 | **【基线缺陷回归】** 禁用账号 (`status=0`) 登录与在途会话拦截 | 将 `users.status` 置为 `0` 后调用 `POST /auth/login` 与携带旧 Token 调 `GET /auth/me` | **预期应修复为**：拒绝登录返回 `401/403` 并强制注销；**当前基线实况（`QA-BUG-004`）**：`AuthDomainService.authenticate` 未校验 `status` 字段导致仍可正常登录。 |
| `TC-AUTH-006` | P0 | 密码存储强哈希升级验证（`Argon2id`，`DEC-03`） | 升级 `PasswordHashUtil` 为 `Argon2id` 后：注册新账号校验 `$argon2id$` 密文前缀、每用户独立随机盐与算法参数；老账号平滑迁移登录 | 不同用户相同密码生成不同 `$argon2id$` 哈希值（彻底废弃 `stownest-salt-v1:` 固定盐 SHA-256）；历史账号首次登录自动平滑重哈希为 `Argon2id` 且校验通过。 |
| `TC-AUTH-007` | P1 | 账号登录防爆破与 AI 双窗口限流（`10次/分 & 100次/日`，`DEC-02`） | 1. 单 IP / 单账号连续错误密码登录 10 次<br>2. `U_DEMO` 连续调用 `POST /ai/photo-scan`：第 1~10 次、第 11 次（1 分钟内），及累计第 101 次（24 小时内）<br>3. 单用户建立超过上限的 SSE 连接 | 1 登录防爆破返回 `429`；<br>2 AI 第 1~10 次放行，第 11 次与第 101 次触发 Redis 限流拦截返回 `429`（含 `Retry-After`），跨分钟/跨日重置且不同用户/屋企计数隔离；<br>3 超限 SSE 连接按上限拦截。 |
| `TC-AUTH-008` | P1 | **【基线缺陷回归】** `/api/v1/telemetry/frontend` 恶意指标基数攻击防护 | 连续发送 1000 次请求，每次携带不同 `errorKind`（如 `rand_001`~`rand_1000`）与超大字符串 | **当前基线实况（`QA-BUG-005`）**：免鉴权接口直接把任意 `errorKind` 作为 Prometheus Tag 注册导致内存/监控基数爆炸；修复后应限制为枚举白名单（`webgl`/`js`/`api`/`resource`/`unknown`）并限流。 |

---

## 4. 5 层空间结构管理测试用例（`TC-SPACE-*`）

| 用例编号 | 优先级 | 测试场景 | 前置条件与操作步骤 | 预期结果与断言 |
| :--- | :---: | :--- | :--- | :--- |
| `TC-SPACE-001` | P0 | 整屋 5 层快照完整聚合与排序 | `U_DEMO` 调用 `GET /households/1001/snapshot` | 返回 `snapshotVersion`、3 个 `members`（含单字 `initials` 与 `avatarBg`）、按 `(sort_order, id)` 升序的 3 个 `rooms`、10 个 `furnitures`、13 个 `compartments`（含 `localOffset/size/slideDir` Vec3）、按 `id` 倒序的 20 个 `items`、最多 30 条 `logs`。 |
| `TC-SPACE-002` | P1 | 成员为空、无房间、空抽屉或脏 JSON 容错 | 构造房间无家具、家具无抽屉、`pos_json` 为损坏 JSON 字符串的记录，调 `GET /snapshot` | 接口不抛出 500；`parseVec3` 自动回退默认值 `[0,0.65,-1.5]`；空列表返回 `[]` 而非 `null`。 |
| `TC-SPACE-003` | P0 | 新增房间成功与 `snapshotVersion` 递增 | `U_DEMO` 调 `POST /households/1001/rooms` (`name="书房"`, `widthM=3.60`, `depthM=3.20`) | 返回 `200`，自动计算 `areaSqm=11.52`，`sortOrder=3`；`households.snapshot_version` +1；触发 `space-changed` SSE 广播。 |
| `TC-SPACE-004` | P1 | 新增房间参数边界校验 | 1. `widthM` / `depthM` 传 `null`（缺省）<br>2. `widthM = -2.0` 或 `0` 或 `999`<br>3. `name = "   "` | 1 使用默认值 `5.00 x 4.50` (`areaSqm=22.50`)；2 **当前基线缺少 `@DecimalMin/@DecimalMax` 校验会落库负面积**，应补充拦截返回 `400`；3 触发 `@NotBlank` 返回 `400`。 |
| `TC-SPACE-005` | P0 | 房间内新增家具及默认抽屉自动生成 | `U_DEMO` 调 `POST /households/1001/rooms/101/furnitures`，传入 `templateType="wardrobe_tall"`, `pos=[0.5, 1.1, -1.6]`, `size=[1.2, 2.2, 0.7]` | 插入 `furnitures` 1 条并自动生成 `compartments` 默认格（尺寸按 `[0.84*w, min(0.42*h, 0.42), 0.82*d]` 计算）；`snapshotVersion` +1；广播 `space-changed`。 |
| `TC-SPACE-006` | P1 | 新增家具 `pos`/`size` 异常数组与跨房间归属校验 | 1. 传入 `pos=[0, 1]`（长度 2）或 `size=null`<br>2. 向 `/households/1001/rooms/9999/furnitures` 或 `roomId=201`（属 1002）提交 | 1 `SpaceDomainService` 自动兜底默认 Vec3（后续严格校验应提示 400）；2 返回 `404 RESOURCE_NOT_FOUND`（房间不属于当前屋企）。 |
| `TC-SPACE-007` | P2 | 一期增量空间编辑接口验收（待开发准出） | 对接后续补齐的 `PATCH /rooms/reorder`、`PATCH /furnitures/{id}`（网格吸附 0.05m/0.10m 与 `rotationY ∈ {0,90,180,270}`）、抽屉/嵌套盒 (`parentId`) CRUD | 重排后 `GET /snapshot` 顺序与 `RoomScrubber` 一致；非 90° 倍数角度返回 `400`；删除含子盒/物品的抽屉受级联保护或二次确认提示。 |

---

## 5. 物品全生命周期、乐观锁并发与效期边界测试用例（`TC-ITEM-*`）

| 用例编号 | 优先级 | 测试场景 | 前置条件与操作步骤 | 预期结果与断言 |
| :--- | :---: | :--- | :--- | :--- |
| `TC-ITEM-001` | P0 | 物品清单 4 类过滤器 (`all / expiry / seasonal / taken`) | 调 `GET /households/1001/items?filter=...` | `all`: 返回全部 20 件按 `id` 倒序；<br>`expiry`: 仅返回 `expire_at <= CURRENT_DATE + 30` 且非空，按到期日升序（含今日及已过期物品）；<br>`seasonal`: 仅 `seasonal=true`（`4,5,6,7` 共 4 件）；<br>`taken`: 仅 `taken_by_user_id IS NOT NULL`（`10` 剪刀）。 |
| `TC-ITEM-002` | P0 | 新增物品成功与 `expireAt` / `expireDays` 优先级 | 1. 同时传 `expireAt="2027-01-15"` 与 `expireDays=10`<br>2. 仅传 `expireDays=25`<br>3. `category=null` 且 `seasonal=true` | 1 优先取绝对日期 `expireAt="2027-01-15"`；2 计算 `CURRENT_DATE + 25`；3 `category` 默认 `"换季"`；同时生成 1024 维 `embedding`、插入 `ADD` 动态日志、递增 `snapshotVersion`、推送 `item-changed` SSE、`stownest_item_mutations_total{action="add"}` +1。 |
| `TC-ITEM-003` | P1 | 新增物品边界值校验（超长名称/负天数/非法抽屉） | 1. `name` 为空或超过 128 字符<br>2. `expireDays = 0` 或 `-5`<br>3. `compartmentId` 不存在或属 `1002` | 1 空名 `400`，超长需 `@Size(max=128)` 拦截返回 `400`（防止 PG 抛 500 截断异常）；2 `expireDays <= 0` 视为无保质期 (`null`)，需明确 UI 禁止输入 `<=0`；3 抛出 `403 HOUSEHOLD_ACCESS_DENIED`。 |
| `TC-ITEM-004` | P0 | 拿走物品 (`take`) 正常流转与并发乐观锁冲突 (`409`) | 准备 `item 1` (`version=1`)；模拟线程 A 与线程 B 同时执行 `takeItem`（或在单测中注入版本递增拦截） | 先提交者成功更新：`taken_by_user_id` 设为操作人、`version` 变为 `2`、记录 `TAKE` 日志；后提交者 MyBatis-Plus `OptimisticLockerInnerInterceptor` 受影响行数为 0，抛出 `409 CONFLICT`（物品状态已被家人更新，请刷新后重试）。 |
| `TC-ITEM-005` | P0 | **【基线缺陷回归】** 客户端过期版本号提交 `take` 绕过检测 | 客户端缓存 `snapshotVersion=12` 时的 `item 1 (version=1)`；另一端已将其改到 `version=2`；客户端携带旧状态发起 `POST /items/1/take` | **预期应修复为**：接口支持 `expectedVersion`（必填或可选校验），版本不匹配直接返回 `409 CONFLICT`；**当前基线实况（`QA-BUG-006`）**：`ItemController.take` 无请求体，服务端重新 `selectById` 读取最新 `version=2` 覆盖写入。 |
| `TC-ITEM-006` | P0 | **【基线缺陷回归】** `returnItem` 绕过 MyBatis-Plus 乐观锁 | 对 `item 10`（`taken_by=3, version=2`）并发发起两个 `POST /items/10/return` 请求（或一个 `return` 与一个更新并发） | **预期应修复为**：使用 `WHERE id=? AND household_id=? AND version=?` 乐观锁更新，冲突返回 `409 CONFLICT`；**当前基线实况（`QA-BUG-007`）**：`ItemDomainService.returnItem` (`L212-L221`) 使用 `LambdaUpdateWrapper` 手动 `.set(version, version+1)` 未在 `WHERE` 校验原版本，并发必静默覆盖。 |
| `TC-ITEM-007` | P1 | **【基线缺陷回归】** 重复拿走与空放回状态机约束 | `item 10` 已被 `dad` 拿走；`demo` 再次调 `take`；再对未拿走的 `item 1` 调 `return` | **预期应修复为**：已被他人拿走未放回时再次 `take` 返回 `409 CONFLICT`（提示当前已被爸爸拿走）；未拿走时 `return` 返回幂等提示或 `400`；**当前基线实况（`QA-BUG-008`）**：静默覆盖前借用人并多写一条日志。 |
| `TC-ITEM-008` | P1 | **【基线缺陷回归】** 跨时区保质期天数计算与过期文案 | 1. 将系统时间 Mock 至 `UTC+8 02:30`（UTC 前一日 `18:30`），调前端 `futureIsoDate(1)`<br>2. 校验 `expireAt` 为今日、明日、+30 天、+31 天、以及昨天（`-1` 天）时 `getDaysUntilExpiry` 与 `isExpiringSoon` 与 UI 文案 | 1 **当前基线实况（`QA-BUG-009`）**：`futureIsoDate` 用 `toISOString()` 取 UTC 日期导致 UTC+8 凌晨少算 1 天；<br>2 +30 天亮琥珀警告，+31 天为灰底常规；昨天（`<0`）**当前基线实况（`QA-BUG-010`）** 前端显示 `余 -1 天`，应改为红色「已过期 1 天」。 |

---

## 6. 混合检索、AI 拍照识物与 S3 预签名上传测试用例（`TC-SEARCH-*` / `TC-AI-*` / `TC-MEDIA-*`）

| 用例编号 | 优先级 | 测试场景 | 前置条件与操作步骤 | 预期结果与断言 |
| :--- | :---: | :--- | :--- | :--- |
| `TC-SEARCH-001` | P0 | 混合检索精准关键词优先与路径组装 | 调用 `GET /households/1001/items/search?q=布洛芬` | `name ILIKE` 匹配记录排在最前；返回 `SearchHitDto` 含 `roomName="主卧"`、`furnitureName="药箱抽屉"`、`compartmentId="10003"`；SkyWalking Trace 记录 `HybridItemSearch` 与 `DomainHybridSearch` Span。 |
| `TC-SEARCH-002` | P0 | 混合检索跨家庭零泄漏 | 在 `1001` 搜索 `"阿司匹林"` 或 `"血压计"`（仅存在于 `1002`） | 返回空数组 `[]`；即使计算了向量相似度，`WHERE household_id = 1001` 确保绝不命中 `1002` 物品。 |
| `TC-SEARCH-003` | P1 | **【基线缺陷回归】** 向量噪声召回与空白/缺失 `q` 异常 | 1. `POST /items` 新增 3 件已生成 `embedding` 的物品后，搜索完全无关词 `q="火星飞船"`<br>2. 请求 `GET /items/search`（不带 `q` 参数）<br>3. 请求 `GET /items/search?q=%20%20`（纯空格） | 1 **当前基线实况（`QA-BUG-012`）**：`ItemMapper.hybridSearch` `OR (vectorLiteral IS NOT NULL AND embedding IS NOT NULL)` 无距离阈值，会把全部带向量的物品全量召回；修复后应限定 `embedding <=> vector <= 阈值`；<br>2 **当前基线实况（`QA-BUG-011`）**：缺 `q` 返回 `500` 而非 `400`；<br>3 纯空格应直接返回 `[]` 或 `400`（避免 `ILIKE '%%'` 全表扫描）。 |
| `TC-SEARCH-004` | P2 | `pgvector` HNSW 索引与大屋企检索性能 | 对 `items` 注入 1000+ 条 1024 维向量并启用 `idx_items_embedding_hnsw`，对比 `EXPLAIN ANALYZE` | 使用 HNSW 索引或复合索引过滤 `household_id`，且 `searchItems` 优化为 SQL JOIN 后不再全量加载整屋结构。 |
| `TC-MEDIA-001` | P0 | S3 预签名凭证申请与 RustFS 直传全链路 | `U_DEMO` 调 `POST /households/1001/media/presign` (`filename="drawer photo#1.jpg"`, `contentType="image/jpeg"`)；随后用返回的 `uploadUrl` 对 RustFS 执行 HTTP `PUT` 上传一张真实 JPEG 图片 | 接口返回 `200`，`objectKey` 自动清洗特殊字符为 `households/1001/<uuid>-drawer_photo_1.jpg`；`stownest_media_presign_total` +1；HTTP `PUT` 到 `uploadUrl` 返回 `200 OK`（**注**：需确保 RustFS 已存在 `stownest-media` Bucket，见 `QA-BUG-013`）。 |
| `TC-MEDIA-002` | P1 | 预签名安全性与文件类型校验 | 1. 修改已签名 `uploadUrl` 中的任意 query 参数（过期时间/key）再 `PUT`<br>2. 上传 `Content-Type` 与签名不一致（签 `image/jpeg` 传 `text/plain`）<br>3. 传 `filename="../../etc/passwd"` 或 `contentType="text/html"` | 1/2 RustFS 返回 `403 SignatureDoesNotMatch`；3 路径穿越字符被替换，但 **当前基线缺少 `contentType` 图片白名单（`QA-BUG-013`）**，应只允许 `image/jpeg|image/png|image/webp`。 |
| `TC-MEDIA-003` | P1 | 自建 RustFS 大图片上传与体积边界（`DEC-05`） | 使用 `POST /media/presign` 直传 5MB、10MB（边界）与 25MB（超限）JPEG/WEBP 抽屉照至自建 RustFS，并在弱网下测上传超时 | 5MB/10MB 压缩后上传 `200 OK` 且可正常下载预览；超限文件前端拦截提示压缩、RustFS 策略拒绝超出上限对象，无连接挂死。 |
| `TC-MEDIA-004` | P1 | 自建 RustFS Bucket 自动建桶与孤儿图片回收（`DEC-05`） | 1. 清空 RustFS 桶后重启 `stownest-api`，执行直传<br>2. 上传照片 A（仅传未入库超过保留窗口）与照片 B（已绑定 `items.photo_url`），触发孤儿清理任务 | 1 启动自检自动创建 `stownest-media` Bucket，直传一次成功；<br>2 孤儿 GC 准确清理照片 A 释放存储空间，**照片 B 零误删**且仍可访问。 |
| `TC-AI-001` | P0 | AI 拍照识物端口与 AgentScope SPI 隔离验证 | 1. 调 `POST /households/1001/ai/photo-scan`（`hintText="药箱抽屉"`）<br>2. 调 `hintText="冬季羊毛衣柜"`<br>3. 验证响应体 JSON 结构（Jackson 3） | 1 返回 `provider="mock-agentscope-user"` 及 2 个药品/日用候选，含 `[0..1]` 归一化 `bbox`；<br>2 返回 `provider="mock-agentscope"` 及「羊绒围巾」(`seasonal=true`)；<br>3 业务 DTO 不包含任何 `io.agentscope.core.*` 类型；Metrics 记录 `stownest_ai_scan_total` 与 `stownest_ai_scan_duration`；SkyWalking 采集 `AiPhotoScan` & `AgentScopeVisionScan`。 |
| `TC-AI-002` | P1 | 多模态真模型接入容错（待接真实供应商后执行） | Mock 真实大模型超时（>10s）、返回非 JSON 乱码、HTTP 429 限流、503 服务不可用 | 适配器捕获异常后统一转换为 `ErrorCode.AI_SERVICE_UNAVAILABLE` (`503`)，前端 `PhotoScanModal` 降级允许手动填写表单入库而不阻塞用户。 |
| `TC-AI-003` | P2 | 二期 `StewardAgentPort` 模块隔离与会话边界守卫 | 运行 `MockStewardAgentAdapter` 对 `(1001, 10)` 与 `(1002, 10)` 发送相同巡检指令，验证 `ArchUnit` 与流事件 | 生成独立 `sessionId="steward-1001-10"` 与 `"steward-1002-10"`；所有写操作计划节点强制 `requiresConfirmation=true`；仅 `stownest-ai-agentscope` 依赖 `agentscope-core`。 |
| `TC-AI-004` | P0 | AI 限流框架双窗口门禁（`10次/分 & 100次/日`，`DEC-02`） | 在不依赖具体 AI 供应商的前提下，模拟单账号 60 秒内发起 11 次 `/ai/photo-scan` 及单日累计发起 101 次请求 | 前置限流过滤器在进入 `VisionScanPort` 前精准返回 `429`（`stownest_ai_scan_total` 不再累加无效模型调用），防止供应商账单被打穿。 |

---

## 7. SSE 实时同步、离线回退与可观测性测试用例（`TC-SSE-*` / `TC-OBS-*`）

| 用例编号 | 优先级 | 测试场景 | 前置条件与操作步骤 | 预期结果与断言 |
| :--- | :---: | :--- | :--- | :--- |
| `TC-SSE-001` | P0 | SSE 建连首帧、同屋企实时广播与跨屋企隔离 | 客户端 A 订阅 `GET /households/1001/events`；客户端 B 订阅 `GET /households/1002/events`；客户端 C（另一浏览器）在 `1001` 拿走 `item 1` | A 建连立即收到 `event: connected` (`{"householdId": 1001}`)；C 操作后 A 在 `<1s` 内收到 `event: item-changed`（含 `snapshotVersion` 与 `summary`）并触发前端快照刷新与 Toast；B 全程零事件泄漏。 |
| `TC-SSE-002` | P1 | SSE 客户端断连/切换屋企资源释放验证 | 客户端依次订阅 `1001`，然后切屋企至 `1002`（调用旧 `AbortController.abort()`），最后关闭连接；检查 `/actuator/prometheus` | 切换时旧连接立即 Abort；客户端全部断开且下一次写入触发清理或超时完成后，`stownest_sse_connections` Gauge 准确回归 `0`，无 `SseEmitter` 内存泄漏。 |
| `TC-SSE-003` | P1 | **【基线缺陷回归】** SSE 长连接保活、断线重连与增量同步 | 模拟网络抖动切断服务端到前端的 `/events` 响应流，10 秒后恢复网络，期间另一成员入库 1 件物品 | **当前基线实况（`QA-BUG-014`）**：后端无心跳帧，前端 `apiClient.subscribeHouseholdEvents` 断流后静默退出且不重连；修复后应指数退避重连并对比 `snapshotVersion` 自动补拉快照。 |
| `TC-OFFLINE-001` | P0 | 后端离线自动降级至 `mockHousehold.ts` | 停止 Java 后端（或代理返回 502/超时），打开前端页面执行 `store.bootstrap()` | `/health` 失败后 1 秒内无阻塞自动切入 `backendMode='mock'`；加载 2 套本地 Mock 屋企数据，顶部显示可感知的离线状态（待完善醒目 Banner），3D 渲染、房间切换、搜索、拿取与本地入库均可流畅交互。 |
| `TC-OFFLINE-002` | P1 | **【基线缺陷回归】** 在线模式下新增临期物品未触发本地通知 | 在 Capacitor 原生环境 Mock `isNativePlatform()=true` 且 `backendMode='online'`，调用 `store.addItem` 添加 `expireDays=15` 物品 | **当前基线实况（`QA-BUG-015`）**：仅在 `mock` 分支触发 `nativeBridge.scheduleExpiryReminder`，`online` 分支漏调；修复后在线入库临期物品同样调度本地通知。 |
| `TC-OBS-001` | P0 | SkyWalking 全链路 Trace `[TID]` 透传验证 | 携带 `sw8` Trace Header 从前端发起 `/households/1001/items/search?q=药` 与 `/ai/photo-scan` | 后端 `logback-spring.xml` 日志输出真实 `[TID: ...]`；SkyWalking UI (`:8088`) 可查到 `stownest-mobile -> stownest-api -> HybridItemSearch / AgentScopeVisionScan -> PostgreSQL` 完整拓扑与耗时 Span。 |
| `TC-OBS-002` | P1 | RustFS S3 宕机探针与前端 3D RUM 指标上报 | 1. 停止 `stownest-s3` 容器等待 20s，再恢复，查看 Prometheus `stownest_s3_up`<br>2. 触发一次 3D 帧渲染与一次 `onWebGlError`，查看 Prometheus 指标 | 1 S3 停机后 `stownest_s3_up` 变为 `0`，恢复后回升 `1`；2 `stownest_frontend_frame_ms`、`draw_calls`、`geometries`、`errors_total` 实时更新（**当前基线缺陷 `QA-BUG-016`**：前端上报的 `textures` 被 `TelemetryController` 丢弃）。 |

### 7.2 全自建 Docker Compose 生产部署与容灾测试矩阵（`TC-OPS-*`，`DEC-05`）

| 用例编号 | 优先级 | 测试场景 | 前置条件与演练步骤 | 预期结果与可观测性/数据断言 |
| :--- | :---: | :--- | :--- | :--- |
| `TC-OPS-001` | P0 | PG17（含 `pgvector`）定时 `pg_dump` / WAL 备份与冷恢复演练 | 1. 写入含 1024 维向量的新物品并触发定时 `pg_dump` 与 WAL 归档<br>2. 销毁测试实例数据卷并执行冷恢复至全新 PG17 (`pgvector`) 容器 | 恢复后 9 张表记录、`VECTOR(1024)` 列、`pg_trgm`/HNSW 索引、自增序列 `setval` 100% 完整；启动 `stownest-api` 后混合检索、RBAC 与历史记录全部正常，达标约定 RPO/RTO。 |
| `TC-OPS-002` | P0 | Redis 7 持久化重启与容器故障自愈验证 | 1. `U_DEMO` 登录并缓存 `1001/1002` 角色后，执行 `docker compose restart stownest-redis` 与强制 `docker kill`<br>2. 在重连期间及重启后 5 秒内连续发起 `/auth/me` 与 `/snapshot` | 开启 AOF/RDB 持久化后现有 Sa-Token 会话不丢失，用户无需重新登录；容器恢复后角色缓存缺省自动回源 PG 重建，不产生长期 500 雪崩。 |
| `TC-OPS-003` | P0 | 自建 RustFS 持久化、自动建桶、大图片与孤儿回收演练 | 1. 新空卷冷启动 RustFS 并重启验证已上传照片（含 5~10MB 大图）SHA-256 完整性<br>2. 模拟孤儿图片定时回收（未绑定 `items` 且超保留期的对象） | 数据卷重建/重启后文件零丢失；启动自动建 `stownest-media` Bucket；大图片直传成功；孤儿回收精准清理冗余文件，在用图片 100% 保留。 |
| `TC-OPS-004` | P0 | HTTPS/TLS 反向代理下 SSE 长连接穿透（无缓冲、不断流重连） | 经 Nginx/Caddy HTTPS 反向代理（配置 `proxy_buffering off` / `X-Accel-Buffering: no` 与长超时）订阅 `/events`，并分别：<br>A. 保持连接 10 分钟（跨 60s/300s 代理超时点）<br>B. 执行代理热 reload 或短暂断网后恢复 | `connected` 首帧 `< 500ms` 立即直达客户端不被代理缓存积压；心跳保活下 10 分钟不中断；遭遇热 reload 或断网时前端自动指数退避重连，并比对 `snapshotVersion` 自动补拉遗漏更新。 |
| `TC-OPS-005` | P1 | 全栈 Compose 编排顺序与可观测性自愈验证 | 整栈执行 `docker compose down && docker compose up -d`，校验 `service_healthy` 依赖链、Flyway 幂等重入与监控栈恢复 | SkyWalking OAP (`:11800/:12800`)、Prometheus (`:9091`)、Grafana (`:3000`) 与 PG/Redis Exporter 自动恢复抓取，全链路 `[TID]` 与 3D RUM 曲线连续不断档。 |
| `TC-OPS-006` | P1 | 全自建生产安全加固与签名内测 APK 联调 | 核查生产 Profile 配置，并使用 `Android 10 (API 29)+` 签名内测 APK 连接 HTTPS 公网/内网域名 | Grafana 关闭匿名 Admin；Actuator/Swagger/Telemetry 仅内网或鉴权开放；TLS 1.2+/1.3 校验通过；APK 走真实域名完成登录、拍照直传 RustFS 与 SSE 同步。 |

---

## 8. 首轮只读代码走查识别的基线缺陷与风险总表

> 本表为 2026-12-09 对当前工作区源码进行只读静态分析所得的**真实已存在问题清单**，建议纳入首轮 Bug Triage，待仓库基线提交后由对应角色认领修复。

| 缺陷编号 | 严重等级 | 位置（文件与行号） | 缺陷描述与潜在影响 | 建议责任角色 |
| :--- | :---: | :--- | :--- | :--- |
| `QA-BUG-001` | **P0** | `AiScanController.java` L46-L60 | `photoScan` 未校验请求体 `compartmentId` 是否属于当前 `householdId`，存在跨家庭 IDOR 与错误日志污染风险。 | 资深架构师 |
| `QA-BUG-007` | **P0** | `ItemDomainService.java` L212-L221 | `returnItem` 使用 `LambdaUpdateWrapper` 手动递增 `version`，未校验原版本号，彻底绕过 MyBatis-Plus 乐观锁防并发覆盖保护。 | 资深架构师 |
| `QA-BUG-002` | **P1** | `HouseholdDomainService.java` L104-L118 | `createInvite` 允许 `ADMIN` 生成 `defaultRole=ADMIN` 的邀请码，超出 `docs/03` 规定的「ADMIN 仅管理 MEMBER/VIEWER」边界。 | 资深架构师 |
| `QA-BUG-003` | **P1** | `HouseholdDomainService.java` L133-L167 | `joinByInviteCode` 校验和递增 `used_count` 非原子操作，并发请求可突破 `max_uses` 限制。 | 资深架构师 |
| `QA-BUG-004` | **P1** | `AuthDomainService.java` L66-L74；`PasswordHashUtil.java` | 登录未拦截 `status != 1` 禁用账号；密码使用固定盐 SHA-256（`stownest-salt-v1:`），按 `DEC-03` 投产前必须升级为每用户随机盐 `Argon2id` 并支持手机号登录。 | 资深架构师 |
| `QA-BUG-006` | **P1** | `ItemController.java` L103-L110；`ItemDomainService.java` L186-L195 | `takeItem` 未接收客户端传入的 `expectedVersion`，无法阻止基于过期快照的拿取覆盖。 | 资深架构师 |
| `QA-BUG-012` | **P1** | `ItemMapper.java` L18-L40；`V1__init_schema.sql` L125-L126 | `hybridSearch` 向量条件无相似度距离阈值导致任意词全量召回无关有向量物品；种子向量全 `NULL` 且 HNSW 索引未启用；全量加载整屋结构。 | 资深架构师 |
| `QA-BUG-013` | **P1** | `MediaController.java` L76-L109 | 每次预签名新建并关闭 `S3Presigner`；启动未自动建 Bucket（RustFS 直传易 404）；缺 `contentType` 图片白名单、大图片限制与孤儿图片回收（`DEC-05` 全自建必过项）。 | 资深架构师 |
| `QA-BUG-014` | **P1** | `HouseholdEventBroker.java`；`apiClient.ts` L212-L263；`SpaceController.java` | SSE 无心跳帧、前端断流不重连不补拉、`space-changed` 缺 `snapshotVersion`、本端写操作触发重复刷新（`DEC-05` TLS 反代穿透必过项）。 | 资深架构师 |
| `QA-BUG-017` | **P1** | `RoomScrubber.vue` L98-L156；`BottomSheetPanel.vue` L25-L29 | 移动端 BottomSheet 展开至 `82vh` 时视口仅剩 `18vh`，固定 `236px` 高的 `RoomScrubber` 被上下裁剪；静态 7 根刻度线不适配非 3 房户型。 | 架构师 + 美术设计 |
| `QA-BUG-018` | **P1** | `SpaceViewportEngine.ts` L397-L509 | 构建家具模型时未应用 `fur.rotationY`，导致 `1007 电视柜 (rotationY=180)` 门板朝前而抽屉向 `-Z` 穿模滑出。 | 资深架构师 |
| `QA-BUG-019` | **P1** | `SpaceViewportEngine.ts` L425, L647-L658 | `EdgesGeometry` 临时 `BoxGeometry` 未 `.dispose()` 导致切房泄漏；未监听 `pointercancel` 易造成拖拽锁死空转；缺 WebGL 上下文丢失降级 UI。 | 资深架构师 |
| `QA-BUG-020` | **P1** | `index.html` L5；`TopOverlayBar.vue`；`BottomSheetPanel.vue` | 未适配 `env(safe-area-inset-top/bottom)` 导致 Android 挖孔/手势条遮挡风险；`VIEWER` 角色未在前端禁用写操作按钮。 | 架构师 + 美术设计 |
| `QA-BUG-005` | **P2** | `SaTokenWebConfig.java` L45；`TelemetryController.java` | `/telemetry/frontend` 免鉴权且直接将任意 `errorKind` 注册为 Prometheus Tag，存在高基数 OOM 风险。 | 资深架构师 |
| `QA-BUG-008` | **P2** | `ItemDomainService.java` L186-L231 | 重复 `take` 会覆盖前借用人；未借出状态下 `return` 仍记操作日志并递增版本号。 | 资深架构师 |
| `QA-BUG-009` | **P2** | `spatial.ts` L110-L128 | `futureIsoDate` 取 UTC 日期而 `getDaysUntilExpiry` 按本地时区解析，在 UTC+8 凌晨 `00:00~07:59` 入库存在 1 天偏差。 | 资深架构师 |
| `QA-BUG-010` | **P2** | `BottomSheetPanel.vue` L223-L232, L431-L436 | 已过期物品展示 `余 -N 天`，未按「已过期 N 天」差异化渲染与文案提示。 | 需求 + 美术 + 架构 |
| `QA-BUG-011` | **P2** | `ItemController.java` L73；`GlobalExceptionHandler.java` | `/items/search` 缺失 `?q=` 参数返回 `500` 而非 `400`；纯空格查询未过滤导致全表模糊命中。 | 资深架构师 |
| `QA-BUG-015` | **P2** | `useSpaceStore.ts` L395-L440 | `addItem` 在 `online` 模式下漏调 `nativeBridge.scheduleExpiryReminder`，真实入库临期物品无本地通知。 | 资深架构师 |
| `QA-BUG-016` | **P2** | `TelemetryController.java`；`TopOverlayBar.vue`；`BottomSheetPanel.vue` | 丢弃前端上报的 `textures` 指标；顶部搜索栏未接入 `/items/search` 后端混合检索；物品图标硬编码 `<Package>`。 | 资深架构师 |
