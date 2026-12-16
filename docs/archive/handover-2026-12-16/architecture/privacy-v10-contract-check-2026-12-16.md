# v0.2.0-m2.3 隐私 V10 只读定型确认与实现契约清单

- **核对基线**：`origin/master` = `f39ce6827b7bd5a4870c899e543739ff09d519d9`
- **依据文档**：`docs/06-privacy-visibility-miniform.md`、`docs/04-api-contract.md` §4/§5/§5.1、`docs/03-database-and-rbac.md`、`3d-6/memory/stage3-m2-impl-blueprint.md` §2.0-B/§PKG-06、`3d-2/memory/stownest-mvp-prd-2026-12-09.md` REQ-16
- **结论**：**无未清点，可按 `docs/06` 实施**（后端当前尚未落 V10、5 参 `hybridSearch`、`GET /items/{itemId}` 与 `GET/PUT /shares`，本次 PKG-06 一次性对齐落地）。

---

## 1. V10 迁移文件 `V10__furniture_privacy_and_sharing.sql` 最终 DDL

- **路径**：`apps/server/stownest-domain/src/main/resources/db/migration/V10__furniture_privacy_and_sharing.sql`（LF 换行、幂等可重入）
- **顺序兼容**：当前 `db/migration/` 最高为 `V9__space_layout_source.sql`（`V8__item_batch_id.sql` 已占用 V8，`V2__seed_demo_data.sql` 在 `db/devdata/`）；V10 顺接 V9，V11 留给物品别名；**严禁改 V1~V9**。
- **DDL 要点**（与 `docs/06` 附录 A.2 一致）：
  1. `furnitures`：
     - `visibility VARCHAR(16) NOT NULL DEFAULT 'HOUSEHOLD'` + `DO $$` 检查 `pg_constraint` 后加 `chk_furnitures_visibility CHECK (visibility IN ('HOUSEHOLD', 'RESTRICTED'))` + `idx_furnitures_hh_visibility(household_id, visibility)`（不回填，靠默认值全量归共享）。
     - `created_by BIGINT REFERENCES users(id) ON DELETE SET NULL`（可空、**不回填**历史行，历史行由 `OWNER/ADMIN` 管辖）。
  2. `furniture_shared_members`：
     - `(furniture_id BIGINT NOT NULL REFERENCES furnitures(id) ON DELETE CASCADE, household_id BIGINT NOT NULL REFERENCES households(id) ON DELETE CASCADE, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (furniture_id, user_id))`
     - 索引 `idx_fsm_hh_user(household_id, user_id)`（空表启动）。
  3. `activity_logs`：
     - `furniture_id BIGINT REFERENCES furnitures(id) ON DELETE SET NULL`（可空、不回填）
     - 局部索引 `idx_logs_hh_fur_created(household_id, furniture_id, created_at DESC) WHERE household_id IS NOT NULL`（兼容 V7 解散保留审计行 `household_id IS NULL`）。
- **手工回滚参考**：`DROP TABLE IF EXISTS furniture_shared_members; ALTER TABLE activity_logs DROP COLUMN IF EXISTS furniture_id; ALTER TABLE furnitures DROP CONSTRAINT IF EXISTS chk_furnitures_visibility, DROP COLUMN IF EXISTS created_by, DROP COLUMN IF EXISTS visibility;`

## 2. `ItemMapper.hybridSearch` 签名与三处谓词注入

- **签名扩展（需扩 1 参）**：
  - 保留 4 参 `default` 兼容委托：`hybridSearch(householdId, query, vectorLiteral, limit)` → 传 `viewerUserId = null`（SQL `<otherwise>` 强制 `f.visibility = 'HOUSEHOLD'` fail-closed）。
  - `@Select` 迁至 5 参标准签名：`hybridSearch(@Param("householdId") Long householdId, @Param("query") String query, @Param("vectorLiteral") String vectorLiteral, @Param("limit") int limit, @Param("viewerUserId") Long viewerUserId)`。
  - HTTP 链路（`ItemController#search` → `ItemDomainService#searchItems`）**只能**由 `HouseholdContext.requireUserId()` 注入，禁客户端传参。
- **单点 CTE + 三处注入位置**：顶部定义 `WITH visible_furnitures AS (...)` + `visible_compartments AS (...)`：
  1. `kw_hits` 内层 `WHERE`：`AND i.compartment_id IN (SELECT id FROM visible_compartments)`（`LIMIT 30` 前过滤，防 Top-K 挤占）；
  2. `vec_hits` 内层子查询 `WHERE`：`AND i.compartment_id IN (SELECT id FROM visible_compartments)`（`LIMIT 30` 前过滤，事务内保持 `SET LOCAL hnsw.iterative_scan = relaxed_order`）；
  3. 最终 `SELECT` 主体：`INNER JOIN visible_furnitures vf ON vf.id = f.id`（防 `roomName`/`furnitureName` 泄漏）。
- **测试必改**：`ItemSearchAndEmbeddingTest`（L69）反射目标从 4 参改为 5 参并保留 4 参兼容断言；`FlywayHnswEmbeddingIT` 补带 `viewerUserId` 的 `EXPLAIN` 验证仍走 `idx_items_embedding_hnsw`。

## 3. 全链路可见性统一规则

- **单点谓词**：`OWNER`/`ADMIN` 可见全部；`HOUSEHOLD` 柜全员可见；`RESTRICTED` 柜仅 `OWNER`/`ADMIN`、`f.created_by == uid` 或 `furniture_shared_members` 白名单可见。
- **端到端行为**：
  - `GET /items`（`ItemDomainService#listItems`）：按可见 `compartmentId` 集合过滤（空集短路），静默排除。
  - `GET /snapshot`（`SpaceDomainService#getSnapshot`）：`SpaceController#snapshot` 传入 `ctx.userId()`，裁掉不可见家具/抽屉/物品与受限 `activity_logs`（过滤下推到 `LIMIT 30` 前，与 `household_id IS NOT NULL` / `<> 'household_dissolve'` 合并）；`FurnitureDto.sharedMemberIds` 改为实查值（`HOUSEHOLD` 仍全员、`RESTRICTED` 仅白名单）。3D 视口无网格/Pin。
  - `GET /items/search`：对 `VIEWER` / 未授权 `MEMBER` 返回 `200 + []`（双路 0 命中）。
  - `GET /items/{itemId}`（新增）：不存在/跨屋企 → **404 `RESOURCE_NOT_FOUND`**；同屋企受限无权 → **403 `FORBIDDEN`**（非 404、非 200 空对象）。
  - 写入口与旁路：`ItemDomainService` 全写操作（含 `moveItem` 目标格与 `createItemsBatch` 逐行）+ `AiScanController#photoScan` + `MediaAssetDomainService#verifyReadable`（`refItemId != null`）统一走 `requireVisibleItem`/`requireVisibleCompartment`，同屋企无权 → **403 `FORBIDDEN`**。
  - SSE（`HouseholdEventBroker`）：`RESTRICTED` 柜变更按 `userStreams` 仅向可见 `userId` 推送（`createItemsBatch` 跨柜时注意按可见性过滤受限摘要）；`/shares` 变更推中性 `space-changed`。
  - 成员移除/退出（`HouseholdDomainService#removeMember`/`leaveHousehold`）：同事务清理 `furniture_shared_members WHERE household_id = ? AND user_id = ?`。
  - 创建家具落库（`SpaceDomainService#createFurniture`）：须同步写入 `furnitures.created_by = HouseholdContext.requireUserId()`。

## 4. 共享管理 API 契约（`SpaceController` 新增）

- `GET /api/v1/households/{householdId}/furnitures/{furnitureId}/shares`
  - 权限：`OWNER`/`ADMIN` 或 `f.created_by == uid`；非授权者 → **403 `FORBIDDEN`**；家具不存在/跨屋企 → **404 `RESOURCE_NOT_FOUND`**。
  - 返回：`{ furnitureId, visibility, sharedMemberIds }`。
- `PUT /api/v1/households/{householdId}/furnitures/{furnitureId}/shares`
  - 权限同上（非授权者 → **403 `FORBIDDEN`**；不存在/跨屋企 → **404 `RESOURCE_NOT_FOUND`**）。
  - 校验：`visibility` 仅接受 `HOUSEHOLD | RESTRICTED`（非法 → **400 `BAD_REQUEST`**）；`sharedMemberIds` 须全属当前屋企成员（含非本屋企成员 → **400 `BAD_REQUEST`**）；若带乐观锁版本不匹配 → **409 `CONFLICT`**。
  - 行为：更新 `furnitures.visibility` + 替换 `furniture_shared_members` + 递增 `snapshotVersion` + 按可见性推送中性 `space-changed`。

## 5. 需 PO 拍板的未清点

**无未清点，可按 `docs/06` 实施。**
