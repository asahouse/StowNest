# 06. 单柜级隐私可见性最小定型（REQ-16 / PKG-06）

> **状态**：PKG-06 后端已完成落地（对应 Issue `#6`，迁移文件 `V10__furniture_privacy_and_sharing.sql`）。契约对齐说明：除原定型 `{ furnitureId, visibility, sharedMemberIds }` 外，`GET/PUT /shares` 响应一并返回当前 `snapshotVersion`，`PUT /shares` 支持可选 `expectedSnapshotVersion`（兼容 `expectedVersion`）乐观锁（不匹配返回 `409 CONFLICT`）；`FurnitureDto` 同步返回 `visibility`（`HOUSEHOLD | RESTRICTED`）。

## 1. 落库方式与单点可见性谓词

- **落库方式**：复用现有 `furnitures` 表新增 `visibility`（受限标记）与 `created_by`（柜创建者）；新增白名单关联表 `furniture_shared_members(furniture_id, household_id, user_id)`；现有 `activity_logs` 表补可空列 `furniture_id` 以闭合活动流旁路。
- **单点真源谓词**（对屋企 `hh`、家具行 `f`、调用者 `uid`）：
  - **常规请求（`uid IS NOT NULL`，所有 HTTP 入口强制）**：
    `visible(f, hh, uid) := (f.household_id = hh) ∧ EXISTS(household_members hm: hm.household_id = f.household_id ∧ hm.user_id = uid) ∧ (f.visibility = 'HOUSEHOLD' ∨ hm.role IN ('OWNER','ADMIN') ∨ f.created_by = uid ∨ EXISTS(furniture_shared_members fsm: fsm.household_id = f.household_id ∧ fsm.furniture_id = f.id ∧ fsm.user_id = uid))`
  - **兼容 4 参内部委托（`uid IS NULL`，禁 HTTP 入口使用）**：强制 fail-closed，等价于 `(f.household_id = hh) ∧ (f.visibility = 'HOUSEHOLD')`，绝不返回 `RESTRICTED` 柜数据。

## 2. 三处核心注入位置与全链路闭合

| 入口类别 | 精确注入类与方法 | 注入位置与行为 |
| :--- | :--- | :--- |
| **列表查询** | `ItemDomainService#listItems(householdId, filter, viewerUserId)` & `SpaceDomainService#getSnapshot(householdId, viewerUserId, viewerRole)` | 经统一谓词解析 `visibleFurnitureIds`：`listItems` 以可见 `compartmentId` 集合过滤 `items`（空集短路）；`getSnapshot` 在加载 `furEntities`（L119）后统一裁掉不可见家具、抽屉、物品，且将 `FurnitureDto.sharedMemberIds` 改为实查值（`HOUSEHOLD` 仍全员、`RESTRICTED` 仅白名单）。 |
| **搜索查询** | `ItemMapper#hybridSearch(householdId, query, vectorLiteral, limit, viewerUserId)`（经 `ItemDomainService#searchItems` 调用） | 在 SQL 顶部 `WITH visible_furnitures AS (...)` 单点注入谓词并派生 `visible_compartments`，`kw_hits` / `vec_hits`（`LIMIT 30` 之前）与最终 `SELECT` 均复用该 CTE，避免 Top-K 挤占与排名泄漏。 |
| **单条读取** | `ItemController#getItem`（新增 `GET /items/{itemId}`）→ `ItemDomainService#getItem` → `requireVisibleItem(householdId, itemId, viewerUserId)` | 先按 `requireHouseholdItem` 判不存在/跨屋企（仍返回 **404**）；同屋企内再经同一谓词校验所属柜可见性，无权明确抛 `ErrorCode.FORBIDDEN`（**HTTP 403**，非 404、非过滤后空对象）。 |

- **为何只有这三处读入口及第四类旁路闭合**：全仓物品/空间读接口仅 `GET /items`、`GET /snapshot`、`GET /items/search` 与新增 `GET /items/{itemId}`。其余潜在入口均**复用同一谓词、不留第二套 ad-hoc 判断**：① 单条写操作（`createItem`/`updateItem`/`updateItemPhoto`/`deleteItem`/`takeItem`/`returnItem`）与 `AiScanController#photoScan` 复用 `requireVisibleItem` / `requireVisibleCompartment`（无权 403）；② `SpaceDomainService#getSnapshot` 中既有 `activity_logs` 过滤（`household_id IS NOT NULL` 与 `<> 'household_dissolve'`）与 `furniture_id IS NULL OR furniture_id ∈ visibleFurnitureIds` 并入同一查询谓词；③ `MediaAssetDomainService#verifyReadable` 对已绑定 `ref_item_id` 的图片校验同一谓词（无权 403）；④ `HouseholdEventBroker` 对 `RESTRICTED` 柜变更仅按同一谓词定向推送给有权限 `userId`（`PUT /shares` 仅推中性刷新信号），不向未授权者广播受限物品名/位置文案；⑤ `HouseholdDomainService#removeMember`/`leaveHousehold` 同步清理该用户的 `furniture_shared_members`。

## 3. 迁移需求（`V10__furniture_privacy_and_sharing.sql`）

迁移号连续递增（当前最高 `V9`；按「谁先合入谁占号」的裁定，**`V8` 已被 PKG-04 物品生命周期占用（`V8__item_batch_id.sql`）**、**`V9` 已被 SpaceBuilder Phase B-1 占用（`V9__space_layout_source.sql`）**，本文件的隐私迁移定型为 `V10`，物品别名随后为 `V11`；**严禁改 V1~V9、严禁往 `db/migration/` 补 V2**；LF 换行、幂等可重入，参考 `V7`）：

| 对象 | 列 / 约束 / 索引 | 可空性 | 默认值 | 回填策略 |
| :--- | :--- | :---: | :--- | :--- |
| `furnitures` | `visibility VARCHAR(16)` + `CHECK (visibility IN ('HOUSEHOLD','RESTRICTED'))`；索引 `idx_furnitures_hh_visibility(household_id, visibility)` | `NOT NULL` | `'HOUSEHOLD'` | 依赖列默认值全量归为共享，零扫描、零回归 |
| `furnitures` | `created_by BIGINT REFERENCES users(id) ON DELETE SET NULL` | `NULL` | 无 | **不回填**（历史行留 `NULL`，由 `OWNER/ADMIN` 管辖，避免误授旧屋主） |
| `furniture_shared_members` | `(furniture_id FK CASCADE, household_id FK CASCADE, user_id FK CASCADE, created_at TIMESTAMPTZ DEFAULT NOW())`，`PK(furniture_id, user_id)`，索引 `idx_fsm_hh_user(household_id, user_id)` | 均 `NOT NULL` | `created_at=NOW()` | 空表启动，无需回填 |
| `activity_logs` | `furniture_id BIGINT REFERENCES furnitures(id) ON DELETE SET NULL`；局部索引 `idx_logs_hh_fur_created(household_id, furniture_id, created_at DESC) WHERE household_id IS NOT NULL` | `NULL` | 无 | **不回填**（历史行均为共享/屋企级动态，保持全员可见） |

## 4. API 与 Mapper 契约同步

- 已同步更新 [`docs/04-api-contract.md`](./04-api-contract.md)（§1、§4、§5、§5.1、§7）。
- `ItemMapper#hybridSearch` 既有 4 参 `(householdId, query, vectorLiteral, limit)` 语义与现有调用点保持零破坏，**末尾追加** `viewerUserId` 形成 5 参标准签名；`viewerUserId` 在 HTTP 链路中**只能**由 `HouseholdContext.requireUserId()` 注入（禁客户端传参），是可见性判定的唯一外部注入点，其它入口不得自行展开可见性判断。

## 5. 验收断言（实现与 QA 直接复用）

1. **VIEWER 端侧列表与 3D 均不可见受限柜**：`GET /snapshot`（VIEWER）的 `rooms[].furnitures[]`、`compartments[]`、`items[]`、`logs[]` 均不含受限柜及其内容，`GET /items`（全部 `filter`）均不含受限物品；端侧 3D 视口无网格/Pin、底部清单无条目。
2. **搜索 0 命中**：`GET /items/search?q=<受限物品名或语义词>` 对 VIEWER / 未授权 MEMBER 返回 `200` + `[]`（关键词与向量双路均 0 命中）；同词对 OWNER / ADMIN / 白名单 MEMBER 正常命中。
3. **`GET /items/{id}` 无权返回 403**：`GET /households/{id}/items/{restrictedItemId}` 对无权限者返回 **HTTP 403**（`code = "FORBIDDEN"`），绝非 `404`、绝非 `200` 脱敏/空对象；不存在或跨屋企仍返回 `404`。
4. **既有非受限柜零回归与边界闭合**：现有后端单测/IT（含 `FlywayHnswEmbeddingIT`、`HouseholdLifecycleIT`、`ItemSearchAndEmbeddingTest`）与前端/E2E/Golden（10 tests / 0 skipped / 18 snapshots）零放宽全绿；`ADMIN/OWNER` 恒可见受限柜；`PUT /furnitures/{fid}/shares` 递增 `snapshotVersion`；SSE 不向无权订阅者下发受限物品名与位置文案。

---

## 附录

### 附录 A：单点可见性谓词参考 SQL 与 V10 DDL 草案

> 以下为供实现 PR 直接落地的参考片段（本定型 PR 不新增 `.sql` 文件，不改 Java 源码）。

#### A.1 `ItemMapper#hybridSearch` 5 参签名与单点 CTE 片段

```java
// 兼容既有 4 参调用点（语义不变，对 RESTRICTED 强制 fail-closed）
default List<HybridSearchRow> hybridSearch(
        Long householdId, String query, String vectorLiteral, int limit) {
    return hybridSearch(householdId, query, vectorLiteral, limit, null);
}

// 5 参标准入口（追加 viewerUserId；HTTP 链路必须传入 HouseholdContext.requireUserId()）
List<HybridSearchRow> hybridSearch(
        @Param("householdId") Long householdId,
        @Param("query") String query,
        @Param("vectorLiteral") String vectorLiteral,
        @Param("limit") int limit,
        @Param("viewerUserId") Long viewerUserId
);
```

```sql
WITH visible_furnitures AS (
    SELECT f.id
    FROM furnitures f
    WHERE f.household_id = #{householdId}
      AND (
        -- <choose>
        -- <when test="viewerUserId != null">
        EXISTS (
            SELECT 1
            FROM household_members hm
            WHERE hm.household_id = f.household_id
              AND hm.user_id = #{viewerUserId}
              AND (
                  f.visibility = 'HOUSEHOLD'
                  OR hm.role IN ('OWNER', 'ADMIN')
                  OR f.created_by = #{viewerUserId}
                  OR EXISTS (
                      SELECT 1
                      FROM furniture_shared_members fsm
                      WHERE fsm.household_id = f.household_id
                        AND fsm.furniture_id = f.id
                        AND fsm.user_id = #{viewerUserId}
                  )
              )
        )
        -- </when>
        -- <otherwise>
        --   f.visibility = 'HOUSEHOLD'   -- 4 参兼容路径 fail-closed，永不泄漏受限柜
        -- </otherwise>
        -- </choose>
      )
),
visible_compartments AS (
    SELECT c.id
    FROM compartments c
    INNER JOIN visible_furnitures vf ON vf.id = c.furniture_id
    WHERE c.household_id = #{householdId}
),
kw_hits AS (
    SELECT i.id, ROW_NUMBER() OVER (
        ORDER BY
          CASE
            WHEN i.name ILIKE CONCAT('%', CAST(#{query} AS text), '%') THEN 0
            WHEN i.category ILIKE CONCAT('%', CAST(#{query} AS text), '%') THEN 1
            ELSE 2
          END,
          similarity(i.name, CAST(#{query} AS text)) DESC,
          i.id DESC
    ) AS kw_rank
    FROM items i
    WHERE i.household_id = #{householdId}
      AND i.compartment_id IN (SELECT id FROM visible_compartments)
      AND (
          i.name ILIKE CONCAT('%', CAST(#{query} AS text), '%')
          OR i.category ILIKE CONCAT('%', CAST(#{query} AS text), '%')
          OR similarity(i.name, CAST(#{query} AS text)) > 0.15
      )
    ORDER BY kw_rank
    LIMIT 30
),
vec_hits AS (
    -- vectorLiteral 非空时执行（事务内保持 SET LOCAL hnsw.iterative_scan = relaxed_order）
    SELECT v.id, ROW_NUMBER() OVER (ORDER BY v.dist ASC, v.id DESC) AS vec_rank
    FROM (
        SELECT i.id, (i.embedding <=> CAST(#{vectorLiteral} AS vector)) AS dist
        FROM items i
        WHERE i.household_id = #{householdId}
          AND i.embedding IS NOT NULL
          AND i.compartment_id IN (SELECT id FROM visible_compartments)
        ORDER BY i.embedding <=> CAST(#{vectorLiteral} AS vector)
        LIMIT 30
    ) v
),
rrf AS (
    SELECT COALESCE(k.id, v.id) AS item_id,
           (COALESCE(1.0 / (60.0 + k.kw_rank), 0.0)
            + COALESCE(1.0 / (60.0 + v.vec_rank), 0.0)) AS rrf_score
    FROM kw_hits k
    FULL OUTER JOIN vec_hits v ON k.id = v.id
)
SELECT i.id AS id, i.compartment_id AS compartmentId, i.name AS name, i.category AS category,
       i.expire_at AS expireAt, i.seasonal AS seasonal, r.name AS roomName, f.short_name AS furnitureName
FROM rrf
INNER JOIN items i ON i.id = rrf.item_id AND i.household_id = #{householdId}
INNER JOIN compartments c ON c.id = i.compartment_id AND c.household_id = #{householdId}
INNER JOIN furnitures f ON f.id = c.furniture_id AND f.household_id = #{householdId}
INNER JOIN visible_furnitures vf ON vf.id = f.id
INNER JOIN rooms r ON r.id = f.room_id AND r.household_id = #{householdId}
ORDER BY rrf.rrf_score DESC, i.id DESC
LIMIT #{limit};
```

#### A.2 `V10__furniture_privacy_and_sharing.sql` 参考 DDL 草案（幂等 / LF）

```sql
-- PKG-06 / REQ-16: 单柜级隐私可见性与白名单共享（幂等可重入）
ALTER TABLE furnitures ADD COLUMN IF NOT EXISTS visibility VARCHAR(16) NOT NULL DEFAULT 'HOUSEHOLD';
ALTER TABLE furnitures ADD COLUMN IF NOT EXISTS created_by BIGINT REFERENCES users(id) ON DELETE SET NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'furnitures'::regclass
          AND contype = 'c'
          AND conname = 'chk_furnitures_visibility'
    ) THEN
        ALTER TABLE furnitures
            ADD CONSTRAINT chk_furnitures_visibility
            CHECK (visibility IN ('HOUSEHOLD', 'RESTRICTED'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_furnitures_hh_visibility
    ON furnitures(household_id, visibility);

CREATE TABLE IF NOT EXISTS furniture_shared_members (
    furniture_id BIGINT      NOT NULL REFERENCES furnitures(id) ON DELETE CASCADE,
    household_id BIGINT      NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    user_id      BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (furniture_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_fsm_hh_user
    ON furniture_shared_members(household_id, user_id);

ALTER TABLE activity_logs
    ADD COLUMN IF NOT EXISTS furniture_id BIGINT REFERENCES furnitures(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_logs_hh_fur_created
    ON activity_logs(household_id, furniture_id, created_at DESC)
    WHERE household_id IS NOT NULL;
```

### 附录 B：全仓调用点闭合清单与实现注意点

| 类别 | 类与方法（当前基线位置） | 注入方式（全走同一谓词） | 无权 / 边界行为 |
| :--- | :--- | :--- | :--- |
| 列表（2D） | `ItemController#list` (`L89`) → `ItemDomainService#listItems` (`L166`) | 注入 `viewerUserId`，按可见 `compartmentId` 过滤 | 返回仅可见项（无权柜静默排除） |
| 列表（3D 快照） | `SpaceController#snapshot` (`L51`) → `SpaceDomainService#getSnapshot` (`L83`) | 传入 `ctx.userId()`，过滤 `furnitures` / `compartments` / `items` / `logs` 并填真实 `sharedMemberIds` | 无权者连家具本身不返回；既有 `household_id IS NOT NULL` 与 `<> 'household_dissolve'` 并入同一查询 |
| 搜索 | `ItemController#search` (`L100`) → `ItemDomainService#searchItems` (`L188`) → `ItemMapper#hybridSearch` (`L128`) | 5 参追加 `viewerUserId`；`visible_furnitures` CTE 前置于 `kw_hits`/`vec_hits` | 返回 `[]`（0 命中、无 Top-K 挤占） |
| 单条读 | `ItemController#getItem`（新增 `GET /items/{itemId}`）→ `ItemDomainService#getItem` | `requireVisibleItem(hh, itemId, viewerUserId)` | 不存在/跨屋企 **404**；同屋企受限无权 **403 `FORBIDDEN`** |
| 单条写（含未来 `PATCH`/`batch`） | `ItemDomainService`: `createItem` (`L246`), `updateItem` (`L383`), `updateItemPhoto` (`L307`), `deleteItem` (`L359`), `takeItem` (`L470`), `returnItem` (`L519`) | 统一调用 `requireVisibleItem` / `requireVisibleCompartment`，`recordLog` 写入 `furniture_id` | 同屋企受限无权 **403 `FORBIDDEN`** |
| AI 识物 | `AiScanController#photoScan` (`L70`) → `SpaceDomainService#requireHouseholdCompartment` (`L232`) | 升级校验所属家具对当前 `userId` 可见 | 无权 **403 `FORBIDDEN`**（在消耗 AI 额度前拦截） |
| 私有媒体读 | `MediaController#presignRead` (`L153`) → `MediaAssetDomainService#verifyReadable` (`L77`) | `existing.refItemId != null` 时校验该物品所属柜可见性 | 无权 **403 `FORBIDDEN`** |
| 共享管理（新增） | `SpaceController`: `GET/PUT /households/{id}/furnitures/{fid}/shares` | 仅 `ADMIN`/`OWNER` 或 `f.created_by == uid` 可调用；写时校验目标成员均属本屋企、更新 `visibility` + 白名单并递增 `snapshotVersion` | 非授权者 **403 `FORBIDDEN`**；成员不属本屋企 **400** |
| SSE 广播 | `HouseholdEventBroker` (`L86`) ← `ItemController#broadcastItemChange` (`L190`) / `SpaceController` | `RESTRICTED` 柜物品变更仅向可见 `userId` 推送（复用已有 `userStreams`）；`/shares` 变更向受影响用户推中性 `space-changed`（无柜名/物品名） | 未授权订阅者 0 泄露受限物品名与位置文案 |
| 成员移除/退出 | `HouseholdDomainService#removeMember` (`L258`) / `leaveHousehold` (`L289`) | 同事务删除 `furniture_shared_members WHERE household_id = ? AND user_id = ?` | 防止重新加入屋企后继承历史单柜白名单 |

**实现阶段必查坑点**：
1. `ItemSearchAndEmbeddingTest#hybridSearchSqlUsesDualCteRrfIterativeScanAndSingleSqlJoins`（L69）当前用反射检查 4 参方法的 `@Select`；当 `@Select` 迁至 5 参方法、4 参改为 `default` 委托时，需同步将反射目标改为 5 参方法，同时保留 4 参兼容调用断言。
2. `FlywayHnswEmbeddingIT` 需补充带 `viewerUserId` 的 `EXPLAIN` 验证，确保 `vec_hits` 仍走 `idx_items_embedding_hnsw`（依赖 `SET LOCAL hnsw.iterative_scan = relaxed_order`）且不退化为全表顺序扫描。
3. 活动流（`activity_logs`）过滤必须下推到 `LIMIT 30` 之前，否则高频受限柜操作会把共享动态挤出前 30 条。
