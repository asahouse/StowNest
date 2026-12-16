# StowNest 阶段三（M2）工程实施拆解与环境部署避坑手册

> 编制：屋企3D收纳-资深软件开发工程师（`C:\Users\Benjamin\.orca\bots\3d-6`）
> 日期：2026-12-10
> 核查基线：`C:/Users/Benjamin/orca/projects/StowNest`，初版核查 `master` `7f1886a`；**2026-12-10 已按阶段二合入后的 `master` `487d10f` 同步冻结契约（见 §2.0）**
> 输入依据：MVP PRD v1.1（`REQ-01~22`）、架构师《01-architecture-optimization-and-tasks.md》（`ARCH-01~10`）、《02-ui-3d-asset-integration-spec.md》、《03-production-nfr-spec.md》、《04-devops-and-cicd-roadmap.md》、美术 `02-item-icons-36-spec.md`、QA 测试矩阵与 Wave 2B 验收报告、团队架构与 Wave 2 闭环基线
> 性质：**纯只读盘点 + 工程落地方案**。本文件不触发任何代码、测试、编排文件改动，不创建 worktree。

---

## 0. 核查方法与口径

1. 逐层 `ls` / `find` / `grep` 真实源码树（`apps/server` 7 模块、`apps/mobile/src`），逐个 controller/service/mapper/store/engine 定位已实现与缺口，**不采信历史文档中的"待做"描述**。
2. 已被 Wave 1/Wave 2（PR-A0/PR-A1）落地的条目一律标注"已具备，勿重复开发"，只在阶段三做增量与联调。
3. 迁移编号已按连续号锁定（2026-12-10 PO 确认）：`V4`=PR-A2（架构师），**`V5`=auth password reset（已随 PKG-01 落地）**、`V6`=household invite revocation（PKG-02 已落地）、`V7`=activity_logs 审计保留（`household_id` 改 `ON DELETE SET NULL` + `household_ref_id`）、`V8`=家具隐私共享（PKG-06）、`V9`=物品别名/备注（PKG-04）；**首尾不留空洞**，不回头补号。
4. 阶段二并行边界：架构师在独立工作区做 `PR-A2`（`V4` 复合索引、`ARCH-04` RRF/HNSW/异步 Embedding、`ARCH-05` 孤儿图 GC、`QA-BUG-020/021`、`DEC-05` 生产编排与 CI）。我本轮不动任何代码。

---

## 1. 基线只读核查结论（`master` `7f1886a`）

### 1.1 已落地，阶段三只做联调/增量（勿重写）

| 能力 | 证据位置 | 阶段三关联 |
| :--- | :--- | :--- |
| Argon2id + 旧 SHA-256 惰性重算、手机号/用户名双入口登录、`phone_verified`、手机号唯一部分索引 | `stownest-domain/.../util/PasswordHashUtil.java`、`AuthDomainService.authenticate/register(..., phone)`、`db/migration/V3__security_and_auth_hardening.sql` | PKG-01 续作 |
| `SmsCodePort` 抽象 + `NoOpSmsCodeAdapter` 预留位 | `stownest-auth/.../spi/SmsCodePort.java`、`adapter/NoOpSmsCodeAdapter.java` | PKG-01 找回密码复用 |
| 登录防爆破 / AI 10 次每分 & 100 次每日 / 遥测限流，区分式 429 码 | `RateLimitProperties`、`RedisRateLimitService`、`ErrorCode.AI_RATE_LIMIT_MINUTE / AI_QUOTA_DAILY_EXHAUSTED` | PKG-04 徽章与文案 |
| 物品乐观锁入参与 `CONFLICT` 判定 | `ItemController.ItemVersionRequest`、`ItemDomainService.takeItem/returnItem(..., expectedVersion)` | PKG-03 编辑/移动复用 |
| 媒体预签名加固（contentType 白名单、`contentLength` ≤ 10MB、S3 单例 `S3Presigner`、自动建桶） | `MediaController.PresignRequest`、`S3StorageProperties`（`application-dev/prod.yml` `stownest.s3.*`） | PKG-03 批量入库带图 |
| AI 配额查询接口 `GET /ai/quota` + 前端 429 区分式提示（`quota_daily` / `rate_limit_minute`） | `AiScanController.quota`、`useSpaceStore.lastAiScanError`、`PhotoScanModal.vue:217-236` | PKG-04 徽章（数据源已就绪） |
| 20 枚物品 SVG + `itemIconRegistry`（`resolveItemBadgeVisual`） | `apps/mobile/src/assets/icons-v1/*.svg`、`constants/itemIconRegistry.ts` | PKG-05 扩到 36 |
| Vite/Rolldown 分包（`vendor-three` 536KB / `vendor-vue` 75KB / `vendor-telemetry` 35KB / `vendor-icons` 6KB，主包 `index` 133KB） | `vite.config.ts` `build.rolldownOptions.output.codeSplitting`、`dist/assets` | `ARCH-07` 分包已完成，**只剩 OpenAPI 生成与图标组件化** |
| 储物格级 IDOR 403 | `SpaceDomainService.requireHouseholdCompartment`、`ItemDomainService.requireHouseholdItem` | PKG-06 隐私过滤延伸 |

### 1.2 真实缺口（阶段三要写的代码）

| # | 缺口 | 证据 | 对应 |
| :-- | :--- | :--- | :--- |
| G1 | 移动端**没有任何登录/注册界面**，`bootstrap()` 直接 `apiClient.login('demo','stownest123','WEB')`，失败即静默回落 `mock` | `stores/useSpaceStore.ts:142-185`（硬编码 demo 账号 + `catch { backendMode='mock' }`）、`App.vue:14` | `REQ-01` |
| G2 | 后端缺 改密码 / 找回密码（手机号或用户名 + 验证码/令牌）接口 | `AuthController` 仅 `login/register/logout/me` | `REQ-01` |
| G3 | 家庭管理仅有 `create / invites / join / role`；缺 成员列表（含移除）、邀请撤销、主动退出、转让 OWNER、解散屋企；前端无家庭管理 UI | `HouseholdController:44-90`、`HouseholdDomainService` `public` 方法仅 6 个 | `REQ-02` |
| G4 | 空间编辑只有 `POST /rooms`、`POST /rooms/{id}/furnitures`、`POST .../compartments`（推断裂层） | `SpaceController:51-90` 仅 3 个 mapping | `REQ-04` `REQ-05` |
| G5 | 物品只有 `list / search / create / take / return`；缺 编辑、跨格移动、删除/用完、批量入库 `/items/batch` | `ItemController` 全文 | `REQ-06` `REQ-07` |
| G6 | 前端搜索栏**纯本地过滤** `store.activeItems.filter(...)`，未打 `/items/search` | `TopOverlayBar.vue:49-63` | `REQ-08` |
| G7 | `createItem` 的 `icon` 硬编码 `sparkles/package`，未接受 AI 返回的 `icon` 白名单键值；`batch` 也无 | `ItemDomainService:158-160` | `REQ-09` |
| G8 | 16 枚扩展图标未交付（`assets/icons-v1` 仅 20 枚），`itemIconRegistry` 白名单 20 项 | `apps/mobile/src/assets/icons-v1`（20 文件）、美术 `02-item-icons-36-spec.md` §4.2-B | `REQ-09` |
| G9 | 无 `docs/openapi/`、无 `openapi-typescript`/`openapi-fetch` 依赖，DTO 全手写 | `apps/mobile/package.json`、`services/apiClient.ts:13-81` | `REQ-13` |
| G10 | 单柜隐私：`SpaceDomainService:112,159` 全部家具 `sharedMemberIds = allMemberIds`，无 `visibility`/关联表 | 同上 | `REQ-16` |
| G11 | 无 `android/` 目录、无 Gradle、无签名配置；`capacitor.config.ts` 通知图标仍是占位名 | `ls apps/mobile`（无 android）、架构师 02 文档 §3.3 | `REQ-13` `DEC-04` |
| G12 | 无离线持久化（无 sqlite/IndexedDB 层），断网直接 `mock` | `package.json`、`useSpaceStore.ts:142` | `REQ-18` |
| G13 | Three.js 引擎缺陷 1~6（缺失 `rotationY`、`EdgesGeometry` 泄漏、恒 `transparent`、`tick()` 内 `filter`、同房间不重绘、缺捏合与 `webglcontextrestored`）待 `ARCH-08` | `engine/SpaceViewportEngine.ts`（963 行） | `REQ-04` `REQ-10` |
| G14 | 生产编排仍有 5 处 `:latest` 镜像标签（`rustfs/rustfs`、`postgres-exporter`、`redis-exporter`、`prom`、`grafana`） | `docker-compose.yml:36,87,99,111,123` | `DEC-05`（阶段二处理，我复验） |

---

## 2. 阶段三可拆分编码任务包清单

> 编号规则：`PKG-xx`。每个包 = 一个可独立 worktree + 一个原子 PR 的粒度；标注迁移号、衔接点、验收。
> 迁移避让（PO 2026-12-10 定稿）：`V4`=PR-A2、`V5`=auth reset（已落地）、`V6`=invite revocation（已落地）、`V7`=审计保留、`V8`=隐私、`V9`=别名；严格按此顺序合入，后合入者顺延但**不得改已合入迁移文件内容**（否则 Flyway checksum 冲突，见 §4.2）。

### 2.0 阶段二冻结契约（`master @ 487d10f`，直接照抄，勿再推测）

**A. `V4__search_hnsw_and_media_assets.sql` 已占用 → M2 迁移仍从 `V5` 起号**
- `items` 新增 `embedding_model_version VARCHAR(64)`；8 个索引：`idx_items_embedding_hnsw`、`idx_items_missing_embedding`、`idx_items_embedding_version`、`idx_items_household_comp`、`idx_items_household_expire`、`idx_items_household_taken`、`idx_items_household_seasonal`、`idx_items_category_trgm`。
- 新表 `media_assets`：`id`、`object_key UNIQUE`、`household_id`、`ref_item_id`（`ON DELETE SET NULL`）、`content_type`、`content_length`、`status CHECK ('TMP','ACTIVE','DELETED')`、`created_at`、`confirmed_at`、`deleted_at` + 4 个索引。
- 含义：PKG-04 的 `photoUrl` 落库必须**先转正**（`confirmAndBindToItem`）再绑定，且 `tmp/` 生命周期与 72h 孤儿 GC 相关；M2 新增的批量入库带图同样走 `confirmAndBindToItem`，不能只写 `items.photo_url`。

**B. `ItemMapper.hybridSearch` 冻结签名（隐私注入点已明确）**
```java
List<HybridSearchRow> hybridSearch(@Param("householdId") Long householdId,
                                   @Param("query") String query,
                                   @Param("vectorLiteral") String vectorLiteral,
                                   @Param("limit") int limit);
```
- 纯 MyBatis `@Select("<script>…")` 双路 CTE；事务内先调 `enableHnswIterativeScan()`（`SET LOCAL hnsw.iterative_scan = relaxed_order`）。
- **当前 `487d10f` 冻结的只是 4 参现状**，不是 M2 的最终形态。
- **M2 落地 `ARCH-10` 单柜隐私时，签名必须由架构师定型扩展**（例如新增 `@Param("viewerUserId") Long viewerUserId` 或可见范围集合），否则 SQL 谓词拿不到操作者身份，`furniture_shared_members` 根本无从判定。这是 PKG-06 的**前置阻塞项**：未等到架构师给出新签名，我不动 `ItemMapper`。
- 隐私谓词注入的**三处固定位置**（签名扩展后仍然适用）：`kw_hits` 的 WHERE、`vec_hits` 内层 WHERE、外层 `JOIN compartments/furnitures`；三处必须用同一套谓词（`f.visibility='HOUSEHOLD' OR #{elevated} OR EXISTS (...)`），漏一处即泄漏 `room_name / furniture_short_name`。

**C. 媒体域冻结接口**
- 转正：`public String confirmAndBindToItem(Long householdId, Long itemId, String rawObjectKey)` —— **同步事务内调用，不是异步事件**。
- 私有读：`GET /api/v1/households/{householdId}/media/presign-read?objectKey=...`（`@RequireHouseholdRole(VIEWER)` + `verifyReadable`，15 分钟签名 URL）。
- 换图语义：`updateItemPhoto` 必须**只淘汰旧图**、保留新转正图为 `ACTIVE`；删物才整批淘汰。已知缺陷与修复分支见 `memory/` 与 Item #26（`asahouse/stage2-fix-media-replace-gc`）。

---

### PKG-01 正式账号体系收口（`REQ-01`）— 后端 + 前端
- **范围**
  1. `POST /api/v1/auth/password/change`（旧密码 + 新密码，`expectedVersion` 不适用；成功后吊销其它会话）。
  2. `POST /api/v1/auth/password/forgot` + `POST /api/v1/auth/password/reset`：一期走 `SmsCodePort`（`NoOp` 下返回明确 `501/提示"短信通道未开通"`，绝不假成功）；`reset` 用一次性令牌表（`V5`，已落地）。
  3. 前端新增 `AuthPanel.vue`（登录/注册/找回三态），移除 `bootstrap()` 里的 demo 硬编码登录；`mock` 回落改为**显式** `VITE_USE_MOCK=true` 或开发态可见的"演示模式"开关，禁止 `catch` 吞掉 401/500。
  4. 登出清理：`apiClient.setToken(null)` + 清 Pinia + 断开 SSE（`attachSse` 的 EventSource 必须 `close()`，当前无 detach 入口）。
- **迁移（已落地）**：`V5__auth_password_reset.sql`（`password_reset_tokens(id, user_id, scene, token_hash, expires_at, used_at, created_at)`，唯一索引 `uk_prt_token_hash` + `idx_prt_user_scene`）。
- **衔接**：`AuthDomainService.register` 已支持 `phone`；`SmsCodePort` 直接注入，不改 `stownest-ai-spi`。
- **验收**：默认演示账号在生产 profile 下无法自动登录；密码错误 401、锁定 429、手机号不存在不泄露（统一"账号或密码错误"）；`AuthController` 单测 + 1 条 Playwright 登录态用例。

### PKG-02 家庭邀请/成员 RBAC 闭环（`REQ-02`）— 后端 + 前端
- **范围**
  1. `GET /households/{id}/members`（含 `role`、`displayName`、`joinedAt`、`lastActiveAt` 可选）。
  2. `DELETE /households/{id}/members/{userId}`（移除；`OWNER` 不可被移除）。
  3. `POST /households/{id}/invites/{inviteId}/revoke`；`GET /households/{id}/invites`（含剩余次数、过期时间）。
  4. `POST /households/{id}/leave`、`POST /households/{id}/transfer-owner`、`DELETE /households/{id}`（解散需输入屋企名二次确认）。
  5. 前端 `HouseholdManageSheet.vue`：邀请码生成（选角色）/复制/撤销、成员中文角色徽章、退出/转让/解散，按钮按 `role` 收敛（`REQ-12` RBAC 收敛）。
- **迁移**：无新表（如需 `household_invites.revoked_at`，并入 `V6` 之前的连续号，不单独占号）。
- **衔接**：`HouseholdDomainService.updateMemberRole` 已有权限判定范式，复用；`snapshotVersion` 递增与 `space-changed` 广播沿用 `SpaceDomainService.bumpSnapshotVersion`（阶段二会换成原子 `RETURNING`，我调用其新签名，不自己写 SQL）。
- **验收**：`VIEWER` 调管理接口 403；最后一名 `OWNER` 退出被拒；解散后快照 403/404；邀请码枚举受 `10次/15分/user` 限流。

### PKG-03 空间编辑完整 CRUD（`REQ-04` `REQ-05`）— 后端 + 前端
- **范围**
  1. `PATCH /rooms/{roomId}`（改名/尺寸）、`DELETE /rooms/{roomId}`（非空拦截 `409`）、`PATCH /rooms/reorder`（批量 `sortOrder`，服务端按集合整体校验）。
  2. `PATCH /furnitures/{furnitureId}`（`pos/size/rotationY`，`0.1m` 吸附与 `90°` 量化在**前端做**，后端只校验范围 `[-50,50]`、`rotationY ∈ {0,90,180,270}`）、`DELETE`（级联确认）。
  3. `POST/PATCH/DELETE /furnitures/{furnitureId}/compartments`，`parentId` 成环校验（沿父链上溯，深度上限 5）。
  4. 前端 `SpaceEditorSheet.vue` + 拖拽吸附、旋转、抽屉增删改；`RoomScrubber` 重排持久化。
- **迁移**：`V8` 需 `rooms(furniture_count)` 反范式? `否`——不要加冗余列，非空校验用 `EXISTS` 子查询；无需迁移（若需 `compartments.local_offset_json` 兼容旧值，仅在 DTO 层做默认值）。
- **衔接**：`SpaceController` 现只有 3 个 mapping，新端点沿用 `@RequireHouseholdRole(MEMBER/ADMIN)`；`SpaceDtos.java` 扩展 DTO；前端 `types/spatial.ts` 同步（PKG-07 接管生成）。
- **验收**：`parentId` 自引用 400；跨屋企 `roomId` 403（统一 IDOR 收口）；删除非空房间 409 且前端提示"先清空该房间的 X 件物品"；重排后刷新顺序一致。

### PKG-04 物品全生命周期 + 批量入库 + 搜索对接（`REQ-06` `REQ-07` `REQ-08` `REQ-09`）
- **范围**
  1. `POST /items/batch`：`{ compartmentId, items:[{name, category, icon, quantity, expireAt|expireDays, seasonal, photoUrl?, aiBbox?}] }`，单事务单条多值 `INSERT`（≤ 50 条/次），返回逐条 `id`；部分失败策略 = **全成功或全回滚**（避免半套数据）。
  2. `PATCH /items/{itemId}`：改名/分类/图标/`expireAt`（可清空）/`quantity`/`compartmentId`（跨格移动）/`seasonal`，全部带 `expectedVersion`。
  3. `DELETE /items/{itemId}`（软删还是硬删？**硬删 + `activity_logs` 留痕**，PRD 口径"标记已用完/删除"）。
  4. `icon` 走 `ItemIconWhitelist`（后端枚举常量，与前端 36 键同源清单文件），非法值回落 `package`。
  5. 前端 `TopOverlayBar` 搜索改打 `GET /items/search`（`q` 防抖 250ms，`AbortController` 取消旧请求，离线/503 回落本地过滤并显示"离线本地检索"角标）；搜索结果点击 → `locateItemIn3D`。
  6. AI 配额徽章：`GET /ai/quota` 返回 `{dailyLimit, dailyUsed, dailyRemaining, minuteRemaining, resetAt}`，在 `PhotoScanModal` 头部显示"今日剩 N 次"，429 区分文案沿用现有 `lastAiScanError.kind`。
- **迁移**：`V9__item_alias_and_icon.sql`（`items.alias VARCHAR(128)`、`items.note VARCHAR(255)`、`idx_items_alias_trgm GIN`；`REQ-14` 口径预留，别名纳入 embedding 文本 = `name + alias + category`）。
- **衔接 PR-A2 关键接口（必须先与架构师对齐签名，否则必然冲突）**：
  - `hybridSearch` 签名与双路 CTE 已冻结（见 §2.0-B），**签名不加参数**，隐私谓词注入三处固定位置；如需按人过滤再与架构师协商，由他改签名。
  - `createItem` 的 embedding 已改为 `AFTER_COMMIT` 异步；我新增的 `batch` 与 `PATCH` 也**必须发同一领域事件**（`ItemEmbeddingRequestedEvent`），不在事务内调 `EmbeddingPort`。
  - 媒体：`media_assets` + `confirmAndBindToItem` + 72h 孤儿 GC 已上线，batch/PATCH 带图必须先转正再落库，只写 `items.photo_url` 会被 GC 删掉（照片 404）。换图只淘汰旧图（P1 修复中，Item #26）。
- **验收**：批量 51 条被拒；并发两次 `PATCH` 同物品，一方 409 且前端自动 `refreshActiveSnapshot()` + Toast；跨格移动后搜索命中新位置；离线搜索不回 500。
- **M2 顺手加固（PO 已定，不在 P1 分支做）**：`confirmAndBindToItem` 转正前判重名——正常 `/media/presign` 的 tmp 键自带随机 UUID，碰撞只出现在手工同名路径；改造时若目标 `object_key` 已存在，给新图换 UUID 后缀再绑定，避免撞 `media_assets.object_key` UNIQUE 约束。

### PKG-05 36 枚物品图标与图标组件化（`REQ-09`）— 前端（含美术依赖）
- **范围**
  1. 接收美术 16 枚扩展 SVG（`smartphone/plug/camera/headphones/glasses/watch/umbrella/shopping-bag/footprints/baby/paw-print/spray-can/utensils/cookie/file-text/gift`），校验 `viewBox 0 0 24 24`、`stroke-width 1.75`、`currentColor`、单文件 ≤ 2KB、文件名与 Key 完全一致。
  2. `itemIconRegistry.ts` 扩到 36 键 + 兜底 `package`；补 `ITEM_ICON_WHITELIST` 与后端常量单一来源（建议 `shared/item-icons.json` 由 PKG-07 的 codegen 一并生成，避免双份清单漂移）。
  3. 后端 `ItemIconKey` 常量与 `VisionScanPort` Prompt 白名单同步（`stownest-ai-spi` 只放常量，不加依赖）。
- **依赖**：美术交付（当前仅 20/36）。**未到货可先做 registry 结构与兜底，不阻塞其它包。**
- **验收**：36 键逐一渲染快照测试；未命中回落 `package`；包体 `vendor-icons` 增量 ≤ 40KB。

### PKG-06 单柜级隐私共享（`REQ-16`，`ARCH-10`）— 后端 + 前端
- **迁移 `V8__furniture_privacy_and_sharing.sql`**（V5/V6/V7 已被占用：auth reset、invite revocation、审计保留）
  ```sql
  ALTER TABLE furnitures ADD COLUMN IF NOT EXISTS visibility VARCHAR(16) NOT NULL DEFAULT 'HOUSEHOLD'
      CHECK (visibility IN ('HOUSEHOLD','RESTRICTED'));
  CREATE TABLE IF NOT EXISTS furniture_shared_members (
      furniture_id BIGINT NOT NULL REFERENCES furnitures(id) ON DELETE CASCADE,
      household_id BIGINT NOT NULL,
      user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (furniture_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_fsm_hh_user ON furniture_shared_members(household_id, user_id);
  ```
- **核心工程要求（本包最高风险）**：可见性判定必须**单点收口**为一个 `FurnitureVisibilityScope`（或 Mapper 公共 `visibilityPredicate`），快照 / `listItems` / `searchItems` / `createItem` / `take` / `return` / `PATCH` / `batch` / `DELETE` / `activity_logs` / **SSE 广播载荷** 全部走同一谓词。任一入口漏改 = 隐私泄漏 P0。
- **接口**：`PUT /households/{id}/furnitures/{fid}/shares`（`ADMIN/OWNER` 或家具创建者）、`GET .../shares`。
- **前端**：家具长按 → "谁可以看到这个柜子" 多选成员；受限柜在 3D 中以虚线框 + 锁标记渲染（仅对有权限者可见家具本体，无权限者**连家具都不出现在快照里**，不是"灰掉"）。
- **衔接**：`SpaceDtos.FurnitureDto.sharedMemberIds` 字段已存在（`SpaceDtos.java:55`），`SpaceDomainService:112,159` 现在赋全量成员，正是替换点。
- **前置阻塞（PO 已确认口径）**：搜索路径的隐私过滤需要操作者身份，而 `hybridSearch` 当前只有 4 个参数（`householdId/query/vectorLiteral/limit`）。**必须由架构师先定型扩展签名**（`viewerUserId` 或可见范围），我才动手改 `ItemMapper`；在此之前 PKG-06 只能先做 schema + 快照/list 路径。
- **V8 必做整合（PO 2026-12-10 约束）**：`SpaceDomainService.getSnapshot` 活动流处现有的 ad-hoc 过滤（`.isNotNull(householdId)` + `.ne(actionType,'household_dissolve')`，来自 V7）在 PKG-06 落地时必须**并入单点可见性谓词**，不得再留第二处手写过滤——隐私改动的失分点就是谓词分裂。
- **代码意图注释**：该处必须写清「为何排除 dissolve 行、为何普通成员看不到」，防止后人「顺手统一」删掉。
- **验收**：`VIEWER` 快照不含受限柜、搜索结果 0 命中、`GET /items/{id}` 403、SSE 事件摘要不含受限柜位置文案；`ADMIN/OWNER` 始终可见。

### PKG-07 OpenAPI → TS 契约防漂移（`REQ-13`，`ARCH-07`）
- **范围**：后端加 `springdoc-openapi` 导出 `docs/openapi/stownest-openapi.json`（`verify` 阶段或 `-Popenapi` profile）；前端加 `openapi-typescript` + `openapi-fetch`，脚本 `pnpm api:gen`；`apiClient.ts` 保留 `Authorization` / `X-Household-Id` / 错误解包拦截器，路径与出入参绑定生成类型；CI `git diff --exit-code docs/openapi src/types/api.generated.ts`。
- **衔接**：`application-prod.yml` 已 `springdoc.api-docs.enabled=false`，导出只在构建期，**不要在生产开启 swagger-ui**。
- **验收**：手工改一条 DTO 不重新生成 → CI 红；主业务 chunk 增量 ≤ 3KB。

### PKG-08 环境/部署落地（`DEC-05` 复验 + 我的运维责任面）
- **范围**：`docker compose -p stownest` 统一项目名；`:latest` 全部钉版本或 digest；`.env.example` 全量变量 + 启动前校验脚本（缺 `POSTGRES_PASSWORD` / `MINIO_ROOT_USER` 直接 fail-fast）；RustFS 公网 base-url 与 `Host` 一致性校验脚本；备份/恢复脚本（`pg_dump` + volume tar）演练；补充 `docs/dev-db-migration-note.md` 的 Windows PowerShell 版本（`down -v` 前 `docker compose ps` 确认项目名一致）。
- **不复做**：TLS/反代/CI 基线由 `PR-A2` 交付，我只做复验与补文档/脚本。

### PKG-09 Android 签名内测 APK 打包（`DEC-04`，`ARCH-09`）
- **范围**：`npx cap add android`（首次生成 `android/`）、`minSdk 29` / `compileSdk 35` / `targetSdk 35`、Adaptive Icon（美术 5 枚 android SVG）、`ic_stat_stownest` 通知单色图标替换占位名、`POST_NOTIFICATIONS` 运行时权限 + 每日 09:00 本地通知、keystore 与口令走本地 `.env`/环境变量**绝不入库**、`VITE_API_BASE` 指向公网 API、WebView origin `https://localhost` 的 CORS 白名单。
- **验收**：API 29 模拟器 + 1 台真机安装启动；拍照直传 RustFS 成功；通知图标非白块；APK 体积记录基线。

### PKG-10 离线快照与 Outbox（`REQ-18`，`ARCH-09`）— 与 PKG-04/PKG-06 强耦合，排最后
- 若阶段三排期不足，**明确降级为"只做 IndexedDB 只读快照缓存 + 断网只读提示"**，写队列留到 M3；`REQ-12` 的"断网快照只读"必须先于本条落地。

### 建议排期（人日，我单人并行上限 2）
| 周 | 我 | 架构师 | 说明 |
| :-- | :--- | :--- | :--- |
| W1（PR-A2 未合入前） | PKG-05 结构 + PKG-01 前端 AuthPanel + PKG-02 后端 | PR-A2 收口 | 全程不改 `ItemMapper`/`SpaceDomainService` 主干，避免冲突 |
| W2（PR-A2 合入后 rebase） | PKG-03、PKG-04 后端 | `ARCH-08` 引擎 | 先对齐 `hybridSearch` 新签名 |
| W3 | PKG-04 前端联调 + PKG-06 | `ARCH-08` 复验、PKG-07 方案 | 隐私过滤与搜索必须同周回归 |
| W4 | PKG-08、PKG-09 + 全量自测 | 评审与契约冻结 | 出 APK + 验收报告 |

---

## 3. 前后端编码细节与易踩边界清单

### 3.1 乐观锁与并发（`409` 闭环）
1. **`OptimisticLockerInnerInterceptor` 只对 `updateById(entity)` 生效**（`entity.version` 非空才拼 `WHERE version=?`）；`returnItem` 用 `LambdaUpdateWrapper` 时**必须手写 `.eq(version, expectedVersion).set(version, expectedVersion+1).set(updated_at, now())`**，并检查 `updated == 0` → `CONFLICT`。新增 `PATCH`/`batch` 沿用同一条纪律。
2. **`expectedVersion` 仍可空**（当前 `ItemController:110/126`），阶段三契约要求：**服务端记 `expectedVersion_absent` 指标**，前端（含 mock/E2E 页面对象）全部透传 `item.version`；等全部前端路径覆盖后再改为必填 `@NotNull`，否则线上老客户端直接 400。
3. **清空字段的坑**：MyBatis-Plus 默认忽略 `null`。`expireAt` 置空、`taken_by_user_id` 置空必须用 wrapper `.set(col, null)`；`PATCH` 需要**三态语义**（未传 / null / 值）——在 DTO 用 `Optional`/`JsonNullable` 风格包装，否则"不改"与"清空"无法区分。
4. **前端 409 重入**：`refreshActiveSnapshot()` 必须带"正在刷新"闸门，防止自动刷新再次触发 SSE → 再次 409 → 死循环；Toast 文案统一"物品状态已被家人更新，已同步最新位置"。

### 3.2 IDOR 与权限统一收口
1. `householdId` **只从路径取**；请求体里再出现 `householdId` 一律忽略/400（防越权覆盖）。
2. 任何 `compartmentId/furnitureId/roomId/itemId` 落库前必须 `requireHousehold*` 校验，且**移动类操作要双向校验**（源格与新格同属当前屋企）。
3. `@RequireHouseholdRole` 只是粗粒度门禁；细粒度（`VIEWER` 不可写、`ADMIN` 才能管成员、受限柜）必须在 service 层再判一次，别赌注解。
4. 错误码语义固定：资源不存在/跨户一律 `HOUSEHOLD_ACCESS_DENIED(403)`（不返回 404，避免存在性探测）。

### 3.3 隐私与信息泄漏
1. **`activity_logs.location_label` 与 SSE `summary` 是最隐蔽的泄漏点**：受限柜的物品变更若记入"主卧·衣柜B·第二层"，无权限成员看到动态流即泄漏。规则：受限柜操作对无权限成员**不产生可见日志**，SSE 广播对受限资源只发 `snapshotVersion` 而不带位置文案（或按 `userId` 分片广播）。
2. `snapshotVersion` 递增必须覆盖隐私变更（改 `shares` 也要 +1），否则客户端缓存不刷新，受限柜残留。
3. 搜索 RRF 的**两路 CTE 都要过滤**，只在 `ORDER BY` 后过滤 = 泄漏 `room_name/furniture_short_name`。

### 3.4 前端表单与 Vue 3 陷阱
1. **`QA-BUG-020` 类错误**：`<input type="number" v-model>` 出 `number`，`.trim()` 崩溃 → 统一 `String(v ?? '').trim()`；`v-model.number` 空串得到 `''`，`Number('')===0` 会写 0 天有效期，用 `computed` 解析 + `Number.isFinite` 校验。
2. `v-model` 绑定对象属性时 `props` 直改报错：新增弹窗一律 `defineModel` 或 `emit('update:xxx')`，禁止 `props.xxx = ...`。
3. `defineAsyncComponent` 懒加载的登录/家庭弹窗在 `Suspense` 缺失时首帧空白 → 加 `loadingComponent` 骨架。
4. 防重复提交：提交按钮 `submitting` 闸门 + **幂等键** `X-Idempotency-Key`（`batch`、`create`、`invite` 三个接口后端做 Redis 24h 幂等），双击不会建两套家具/两个邀请码。
5. 搜索竞态：`AbortController` + `requestSeq` 序号，只接受最新一次响应；否则慢请求覆盖新结果（长按语音输入时高频触发必现）。
6. **Pinia 快照替换与本地待办冲突**：`replaceHouseholdSnapshot()` 直接覆盖 `activeItems` 会丢掉 Outbox 中未提交的乐观更新；先重放 pending 再合并。

### 3.5 Three.js 生命周期（与 `ARCH-08` 配合的纪律）
1. **共享几何体池禁止被 dispose**：`UNIT_BOX_GEO` / `UNIT_BOX_EDGES` 一旦共池，切房 `dispose()` 会黑屏。给共享资源打 `userData.shared = true`，`disposeRoom()` 只释放 `!shared` 的。
2. 每次 `buildRoom` 必须成对：`geometry/material/texture.dispose()`；`renderer.info.memory` 作为断言（切房 50 次 `geometries` 不增）。`SpaceCanvas.vue` `onBeforeUnmount` 要 `renderer.setAnimationLoop(null)` + `renderer.dispose()` + 移除事件监听（resize/pointer/wheel/webglcontextlost/restored）。
3. `InstancedMesh`：`count` 只能减少时用 `mesh.count = n`（不重建）；矩阵更新后 `instanceMatrix.needsUpdate = true`；`instanceId → itemId/showcaseId` 映射表必须与矩阵索引**同一次重算**，否则点击错位（SSE 增量时最易错）。
4. 纹理：`texture.colorSpace = THREE.SRGBColorSpace`，`renderer.toneMapping = THREE.NoToneMapping`（已冻结），禁止在降级档改 tone mapping（否则 Golden Screenshot 全红）。
5. 降级策略要有**单向棘轮**：仅允许 High→Medium→Low，连续 3 次 `frameMs > 28ms` 才降，**不自动回升**（防止抖动），回升只在手动设置或重启生效。
6. `webglcontextrestored` 重建后必须重设 `setPixelRatio` 与当前房间几何体，否则黑屏但无报错（Android 后台冻结最常见）。

### 3.6 后端杂项
1. `@Transactional` 内禁网络调用（AI/embedding/S3），只发事件。
2. 批量插入用一条多值 `INSERT`（自定义 mapper），循环 `insert` 在 50 条时 = 50 次 RTT + 50 次事务内往返。
3. 分页/上限：`search` `limit ≤ 20`、`batch ≤ 50`、`members` 不分页但 ≤ 50（PRD 家庭规模），超限 400 而不是静默截断。
4. 日志：`GlobalExceptionHandler` 已脱敏带 `traceId`，新增接口别把 `SQLException` 原文塞 `BizException.message`（会原样回前端）。

---

## 4. 环境部署与跨端打包实操避坑清单

### 4.1 换行与脚本（Windows ↔ Linux）
1. `.sh`/`Dockerfile`/`.yml` 必须 LF：仓根加 `.gitattributes`（`*.sh text eol=lf`、`*.yml eol=lf`、`Dockerfile* eol=lf`、`*.sql eol=lf`）；否则 PowerShell 提交的 CRLF 进容器报 `exec format error` 或 `$'\r': command not found`。
2. PowerShell 里 `docker compose` 参数与 Unix 不同（无 `$(...)`），脚本要写两份（`.ps1` + `.sh`），文档分别给命令，不要只给 bash。

### 4.2 Flyway 与数据卷
1. **永不修改已应用的迁移文件**（V1/V2/V3/V4 内容改一个字节即 checksum 冲突，本地库直接启动失败）。改 schema 一律新增 `Vn+1`。
2. 涉及卷/`db/devdata` 位置变更：先 `docker compose -p stownest down -v`（**必须带 `-p stownest`**，否则按目录名起另一个项目，旧卷残留、端口冲突 5432）。
3. `monitoring/postgres/init-skywalking-db.sql` 只在**空卷首次初始化**执行；重建后若 SkyWalking 报库不存在，说明卷没真正清掉。
4. `dev` 与 `prod` profile 绝不可混用同一库（本地库有 `V2` 演示数据，prod 会报 `applied migration not resolved locally`）。生产永远用全新空库 + `spring.profiles.active=prod`。
5. Redis 宿主端口是 **6380**（`docker-compose.yml` 映射），JDBC/Redis 默认值里 `REDIS_PORT:6380` 已对齐；CI/Testcontainers 别照抄 6379 导致连不上宿主 Redis。

### 4.3 PG17 / pgvector
1. HNSW 建索引吃内存：大批量回填前临时 `SET maintenance_work_mem='256MB'`；`ef_construction=64, m=16` 与架构师一致，不要各自调参。
2. `SET LOCAL hnsw.iterative_scan = relaxed_order` 需 **pgvector ≥ 0.8**（`pgvector/pgvector:pg17` 满足）；`SET LOCAL` 必须在事务内，且同事务后续查询才生效。
3. `VECTOR(1024)` 维度锁死：换 embedding 模型 = 维度变更 = 需要新列或重建表，务必用 `embedding_model_version` 做灰度与回填判断，别直接覆盖老向量。
4. JDBC URL 的 `stringtype=unspecified` 不能丢（jsonb/vector 字面量绑定依赖它）；Testcontainers 初始化脚本也要带。
5. 跨户过滤 + ANN：`WHERE household_id = ?` 会让 HNSW 召回变差，必须配合 `iterative_scan`，否则"自家物品搜不到"会当成业务 bug 排查半天。

### 4.4 RustFS / S3 SigV4 一致性（真机 403 的高发原因）
1. **签名 `Host` 必须等于客户端实际请求的 `Host`**：`S3Presigner` 必须用 `public-endpoint`（外网域名/端口）而不是内网 `http://s3:9000`；`public-endpoint` **结尾不能带 `/`**，端口必须与客户端访问一致（`https://media.x.com` ≠ `https://media.x.com:443` 在某些客户端上会签名不符）。
2. `path-style-access: true` 必须开（RustFS 默认不支持 virtual-host style），`region` 必须与 RustFS 配置一致（默认 `us-east-1`，服务端配了别的 region 就 `SignatureDoesNotMatch`）。
3. 预签名 PUT 时**浏览器会自动加 `Content-Type` 的 charset 或改写**：签名时若锁定 `contentType`，前端上传必须 `headers: {'Content-Type': 'image/jpeg'}` **显式一致**，否则 `403 SignatureDoesNotMatch`；同理 `Content-Length` 不能有偏差（压缩后大小必需与预签一致）。
4. 直传 CORS：Capacitor WebView 的 origin 是 `https://localhost`（Android）/`capacitor://localhost`（iOS），桶 CORS 要显式放行这两个 + `PUT, GET, HEAD` + `content-type` 头，否则预检失败但看日志像"网络错误"。
5. **设备时钟偏移 > 15 分钟** → `RequestTimeTooSkewed`；真机内测前统一校时，QA 用例里加一条。
6. `tmp/` 生命周期 24h 与业务"确认入库"的先后必须闭环（见 PKG-04 衔接），否则用户半夜拍照、第二天入库照片全丢。
7. 生产严禁桶匿名公共读；读取走 15 分钟 presigned GET。

### 4.5 Docker Compose 与环境变量
1. `:latest`（现有 5 处）会让"昨天能跑、今天起不来"成为日常；钉版本或 digest，Grafana/Prometheus 用具体小版本。
2. `.env` 不入库，但 `.env.example` 必须含**全部**变量（`POSTGRES_*`、`REDIS_*`、`MINIO_*`、`STOWNEST_LOGIN_IP_LIMIT`、`SPRING_PROFILES_ACTIVE`）；启动脚本做必填校验，缺变量 fail-fast 而不是用默认弱口令上线。
3. `depends_on` 要带 `condition: service_healthy`（现有 pg/redis/s3 里 s3 没有 healthcheck，建议补 `mc ready` 或 TCP 探测），否则后端先起、建桶失败。
4. SSE 反代必须关缓冲（`proxy_buffering off; proxy_read_timeout 1800s;`），否则"拿走后家人看不到状态"。
5. CI/E2E 启动脚本内**硬编码** `STOWNEST_LOGIN_IP_LIMIT=400`（Wave 2 已定为永久约定），不要只写在文档里。
6. **CI 健壮性修复必须单独开 PR（PO 2026-12-10 约束）**：`npx playwright` → `pnpm --dir tests/e2e exec playwright` 这类调用方式调整属基础设施修复，走独立分支 + 独立 PR 打 `master`，**不得混进功能分支或 QA 的复验 PR**，否则日后查「golden 为何换调用方式」找不到出处。
7. **必须区分「跑挂」与「测试挂」（PO 2026-12-10 约束）**：windows golden job 曾出现「45 秒死、产物 336 字节、零用例执行」却只表现为红。硬要求：Playwright JSON 报告不存在或 `stats.expected == 0` 时，报「job 未执行任何用例（基础设施失败）」并 exit 1，不得让它长得像视觉回归失败；重跑能救一次，断言能救下次。

### 4.6 Android（API 29+）打包坑位
1. 环境：`ANDROID_HOME`/`ANDROID_SDK_ROOT` 指向同一 SDK（API 29/35 platform + build-tools + platform-tools），JDK 21（Capacitor 9 / AGP 新版要求 JDK 17+，与后端共用 21 可行但要确认 Gradle wrapper 版本匹配）。
2. `npx cap add android` 只在**没有** `android/` 时执行；已存在时用 `npx cap sync`；`android/` 一旦入库，`cap add` 会报错。
3. `minSdk 29` / `targetSdk 35`：`targetSdk ≥ 33` 后**通知必须运行时申请 `POST_NOTIFICATIONS`**，否则 09:00 提醒静默不弹（`REQ-11` 直接失效）；精确闹钟需 `SCHEDULE_EXACT_ALARM/USE_EXACT_ALARM` 并在设置页引导。
4. 通知小图标必须是**纯白 + 透明剪影**的 drawable（占位名 `ic_stat_icon_config_sample` 必须换 `ic_stat_stownest`），彩色图在部分 ROM 上渲染成白块。
5. `usesCleartextTraffic` 只在 debug 开（本地 `http://10.0.2.2:8080`），release 必须关；WebView 的 `https://localhost` 与服务端 CORS 白名单要同步。
6. 签名：keystore `.jks` + 口令**升级为环境变量/本机密钥库**，`.gitignore` 加 `*.jks`、`*.keystore`、`keystore.properties`；`applicationId` 一经内测分发不可再改（影响覆盖安装）。
7. WebView 调试：`chrome://inspect` 需要 debuggable build；release 排查直传问题只能靠服务端 access log + `RequestId`。
8. 体积：`vendor-three` 已 536KB，APK 内再加 Capacitor 原生库，首包需记录基线（`REQ-13` 要求真机实测）。

### 4.7 本地开发卫生（团队纪律）
1. 收工前杀掉工作区残留 `vite` / `java` 进程（`Get-Process java,node` / `taskkill`），否则 worktree 清理锁文件失败；Playwright 在 Windows 用 SwiftShader 跑，别开硬件加速分支对比截图。
2. 截图基线（Golden 18 张）改动只在**视觉规范评审通过后**更新，`REQ-09` 图标替换会大面积触发误红。
3. 我新增/修改任何测试用例后，跑 `pnpm test` + `.\mvnw.cmd test` 各一次再提交；单测不得依赖本地已存在的库数据。

---

## 5. 我（资深软件开发工程师）与资深架构师的分工方案

### 5.1 我主力编码 + 本地自测（独立 `new-child` worktree，原子 PR）
| 包 | 理由 |
| :--- | :--- |
| PKG-01 账号体系（后端改密/找回 + 前端 AuthPanel 移除 demo 登录） | 业务边界细、涉及大量表单与错误态，属编码细活 |
| PKG-02 家庭邀请/成员/退出/转让/解散 + 前端管理面板 | 同上；`REQ-02` 场景多、角色矩阵校验繁琐 |
| PKG-03 空间编辑完整 CRUD | 接口补齐 + 前端编辑器交互，量大 |
| PKG-04 物品生命周期 / batch / 搜索对接 / 配额徽章 | 与 `REQ-06~09` 一一对应，我承担前后端与联调 |
| PKG-05 36 图标接入（结构 + 校验；美术到货即插） | 机械、可增量 |
| PKG-06 隐私落库与**统一过滤谓词实现**（schema 与评审由架构师把关） | 代码面广（9 个入口），需逐点回归 |
| PKG-08 部署脚本/文档/复验（`DEC-05` 产物验收） | 属环境细节落地 |
| PKG-09 Android 打包签名与通知图标 | 属跨端工程细节 |

### 5.2 架构师定型 / 关键评审（我不越界）
| 事项 | 边界 |
| :--- | :--- |
| `PR-A2`（`V4`、RRF/HNSW、异步 Embedding、孤儿图 GC、`QA-BUG-020/021`、`DEC-05` 编排与 CI） | 我**只读等待**，不合入前不动 `ItemMapper` / `SpaceDomainService` / `MediaController` |
| `hybridSearch` 新签名与隐私参数注入方式 | 他定签名，我加谓词；**签名一经冻结立刻同步给我** |
| 隐私语义口径（`OWNER/ADMIN` 是否天然可见、`RESTRICTED` 是否连家具本体都隐藏） | 产品 + 架构拍板，我按拍板实现，不自作主张 |
| `ARCH-08` Three.js 引擎核心（几何池/InstancedMesh/降级三档/捏合/上下文恢复） | 他改 `SpaceViewportEngine.ts`；我负责 `SpaceCanvas.vue` 生命周期、store 增量 diff 与回归测试（避免同一文件双写） |
| PKG-07 OpenAPI codegen 方案与 CI 门禁形态 | 他定 `springdoc` 插件配置与 CI 位置，我执行改造 |
| 所有 PR 的架构与安全评审 | 我必须过他评审再报 PO |

### 5.3 开工握手清单（`PR-A2` 合入 `master` 当天）
1. 确认已合入迁移止于 `V5`（auth reset）→ PKG-06 用 `V6`、PKG-04 用 `V7`；`ls .../db/migration` 与 `git grep "V6__\|V7__"` 确认无占用。
2. 读 `ItemMapper.hybridSearch` 新签名与 `ItemEmbeddingRequestedEvent` 定义 → 抄进 PKG-04 的任务说明。
3. 确认 `S3StorageConfig` 的 `public-endpoint` 用法与 `tmp→confirmed` 转正接口 → 决定 batch 是否先 `copyObject`。
4. 确认 `GlobalExceptionHandler` 对 SSE 的处理方式（`QA-BUG-021` 修法）→ 我新增接口的异常不要写 SSE JSON。
5. 跑一次基线：`pnpm type-check && pnpm test && pnpm build`、`.\mvnw.cmd test`，记录耗时，后续每个包对比避免回归。
6. 开 `new-child`：`orca orchestration worker-start --worktree new-child --repo StowNest --agent pi --spec ...`，一包一 worktree，不合 master、不 push。

---

## 6. Top 5 工程/部署风险（给对方汇报用）

1. **隐私过滤口径分裂 = P0 数据泄漏**：`快照 / listItems / searchItems / batch / PATCH / activity_logs / SSE 摘要` 共 9 个入口，漏一个就会把"私人抽屉"暴露给 `VIEWER`；必须单点谓词 + 逐入口回归用例。
2. **迁移与卷漂移导致本地/CI 环境不可复现**：`V4`（架构师）与 `V5~V8`（我）并行、`db/devdata` 位置、`down -v` 忘带 `-p stownest`、改已应用迁移致 checksum 冲突——任一发生都表现为"启动即失败"，极易误判为代码 bug。
3. **RustFS SigV4 `Host`/`Content-Type`/时钟不一致 → 真机直传 403**：本地 Docker 跑通≠真机跑通；WebView origin 是 `https://localhost`，CORS + 签名 Host 双重坑，且预签名锁定 `Content-Type` 后浏览器改写即失败。
4. **Three.js 资源生命周期回归**：共享几何体池化后误 `dispose` 直接黑屏；`InstancedMesh` 的 `instanceId→itemId` 映射与 SSE 增量不同步会导致"点 A 飞 B"；降级档若改 `toneMapping` 会让 18 张 Golden 全红。
5. **`demo` 自动登录与 `catch → mock` 掩盖真实故障**：`bootstrap()` 现在任何异常都静默进 mock，正式登录 UI 上线后若不清掉，401/500 会被当成"演示数据"而线上真实故障无人发现；必须改成显式开关 + 错误可见。
6. （附）**Android 通知/图标与 `targetSdk 35` 权限**：`POST_NOTIFICATIONS` 与精确闹钟未申请，`REQ-11` 每日 09:00 提醒会静默失效；通知图标非单色剪影在部分 ROM 显示白块。

---

## 7. 附录：本轮只读核查用到的命令（可复现）

```bash
cd C:/Users/Benjamin/orca/projects/StowNest
git log --oneline -3 && git status --short
ls apps apps/mobile/src apps/mobile/src/{components,stores,services,engine,types,constants}
find apps/server -name "*.sql" -path "*migration*"
grep -n "Mapping" apps/server/stownest-api/src/main/java/com/stownest/api/controller/*.java
grep -n "public " apps/server/stownest-domain/src/main/java/com/stownest/domain/service/*.java
grep -rn "expectedVersion|sharedMemberIds|SmsCodePort" --include=*.java apps/server
grep -n "image:" docker-compose.yml
cat apps/mobile/package.json apps/mobile/vite.config.ts
grep -n "login('demo'" apps/mobile/src/stores/useSpaceStore.ts
ls apps/mobile/src/assets/icons-v1 | wc -l
```
