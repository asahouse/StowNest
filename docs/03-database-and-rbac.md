# 03. PostgreSQL (pgvector) 数据库设计与多家庭交叉 RBAC 模型

## 1. 实体关系图（核心表）

```mermaid
erDiagram
    users ||--o{ household_members : "belongs_to (N:M)"
    households ||--o{ household_members : "has"
    households ||--o{ household_invites : "issues"
    households ||--o{ rooms : "contains"
    rooms ||--o{ furnitures : "places"
    furnitures ||--o{ furniture_shared_members : "shares_with"
    users ||--o{ furniture_shared_members : "can_view"
    furnitures ||--o{ compartments : "splits_into"
    compartments ||--o{ compartments : "parent_id (nested)"
    compartments ||--o{ items : "stores"
    households ||--o{ items : "isolates"
    households ||--o{ activity_logs : "records"

    users {
        bigint id PK
        varchar username UK
        varchar phone
        varchar email
        varchar nickname
        varchar avatar_bg
        varchar password_hash
    }
    households {
        bigint id PK
        varchar name
        bigint owner_user_id FK
        int snapshot_version
    }
    household_members {
        bigint id PK
        bigint household_id FK
        bigint user_id FK
        varchar role "OWNER|ADMIN|MEMBER|VIEWER"
        varchar display_name
    }
    rooms {
        bigint id PK
        bigint household_id FK
        varchar name
        numeric area_sqm
        int sort_order
        numeric width_m
        numeric depth_m
        varchar layout_source "V9 新增，可空；MANUAL|ESTIMATED|SCANNED，缺省 MANUAL"
    }
    furnitures {
        bigint id PK
        bigint household_id FK
        bigint room_id FK
        varchar name
        varchar template_type
        jsonb pos_json
        jsonb size_json
        int rotation_y
        varchar layout_source "V9 新增，可空；MANUAL|ESTIMATED|SCANNED，缺省 MANUAL"
        varchar visibility "V10 新增，非空；HOUSEHOLD|RESTRICTED，默认 HOUSEHOLD"
        bigint created_by FK "V10 新增，可空（不回填历史行）"
    }
    furniture_shared_members {
        bigint furniture_id PK,FK "ON DELETE CASCADE"
        bigint household_id FK "ON DELETE CASCADE"
        bigint user_id PK,FK "ON DELETE CASCADE"
        timestamptz created_at
    }
    compartments {
        bigint id PK
        bigint household_id FK
        bigint furniture_id FK
        bigint parent_id FK
        varchar name
        varchar kind
        jsonb local_offset_json
        jsonb size_json
        jsonb slide_dir_json
    }
    items {
        bigint id PK
        bigint household_id FK
        bigint compartment_id FK
        varchar name
        varchar category
        date expire_at
        boolean seasonal
        bigint taken_by_user_id FK
        int version
        vector embedding "pgvector(1024)"
    }
    activity_logs {
        bigint id PK
        bigint household_id FK "可空；解散后 ON DELETE SET NULL"
        bigint household_ref_id "V7 新增，无外键；审计发生时的屋企 id"
        bigint furniture_id FK "V10 新增，可空；删除家具时 ON DELETE SET NULL"
        bigint actor_user_id FK
        varchar action_type
        varchar summary
        varchar location_label
    }
```

完整 DDL 迁移脚本见：[V1__init_schema.sql](../../apps/server/stownest-domain/src/main/resources/db/migration/V1__init_schema.sql)。

### 关键设计要点
1. **统一“自己的家”与“加入别人的家”**：新账号注册只创建一条空白 `households` 记录，并在 `household_members` 插入 `role = 'OWNER'`（**不预置房间 / 家具 / 抽屉**，SpaceBuilder Phase B-1 Q1；前端登录后直接落入空白家，由「开始搭空间」引导拉起第一个房间）；受邀加入其他账号的屋企仅在 `household_members` 新增一条绑定记录。演示数据仅来自 `db/devdata/V2__seed_demo_data.sql`（已有演示家庭不受注册改动影响）。业务表均不直接挂 `user_id`，统一挂 `household_id`。
2. **全业务表冗余 `household_id`**：`furnitures`、`compartments`、`items` 均直接持有 `household_id` 并建立 `(household_id, ...)` 复合索引，所有写操作与单资源查询强制附加 `AND household_id = #{householdId}`，从 SQL 层根绝 IDOR 越权。
3. **语义寻物免双写**：直接在 `items` 表内置 `embedding vector(1024)` 列并启用 `pg_trgm` 与 `pgvector` HNSW 索引，避免拆分外部向量库造成的数据同步延迟或跨家庭泄漏。

---

## 2. 跨端账号与多家庭交叉 RBAC 权限方案

### 背景约束
- 同一个账号（`userId`）可能同时作为「自己屋企」的 `OWNER`、「父母屋企」的 `ADMIN/MEMBER`、「合租屋企」的 `VIEWER`。
- 同一账号可在 **Android 手机、iPad/iOS 手机** 多端并发登录，不同设备在同一时刻可能处于不同的屋企视图中。

### 职责边界：AuthN（Sa-Token）与 AuthZ（家庭切面）解耦

| 层级 | 负责组件 | 职责说明 | 禁止踩坑项 |
| :--- | :--- | :--- | :--- |
| **身份认证 & 设备会话 (AuthN)** | `Sa-Token` (`sa-token-spring-boot4-starter` + Redis) | 签发跨端 Token，区分 `ANDROID / IOS / WEB` 设备类型（同端/异端可配置并发与踢出）；校验 `StpUtil.checkLogin()` 并解析当前 `userId`。 | **严禁**把「当前切换的 `householdId`」写入 Sa-Token Session（多设备同时看不同屋企会串家）；**严禁**使用全局 `@SaCheckRole("OWNER")` 判断家庭接口。 |
| **家庭级授权 (AuthZ)** | `@RequireHouseholdRole` + `HouseholdPermissionAspect` + Redis | 每次请求由路径 `/households/{householdId}/...` 或 Header `X-Household-Id` 显式传入当前操作的 `householdId`；切面读取 `stownest:hm:role:{householdId}:{userId}`（miss 时查库并回写 10 分钟 TTL），校验 `actualRole.atLeast(requiredRole)` 后写入 `HouseholdContext`，请求结束 `finally` 清理。 | 房主对某成员降权、踢出或成员退出屋企时，**必须立即删除 Redis key `stownest:hm:role:{householdId}:{userId}`**，保证权限秒级失效。 |
| **AI 上下文隔离** | `AgentScope` Session / Prompt 边界 | 无论语义检索还是二期管家 Agent 工具调用，隔离键强制使用 `(householdId, userId)` 组合键，确保不会在「自己家」的会话中检索或误改「父母家」的物品。 | 严禁仅按 `userId` 作为 Agent 记忆或向量检索过滤键。 |

### 4 级家庭角色权限矩阵

| 角色（等级值） | 查看空间/3D/搜物 | 标记「拿走/放回」 | 拍照/新增/编辑/删除物品 | 编辑房间/家具/抽屉布局 | 生成邀请码/管理成员角色 | 解散屋企/转让房主 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `VIEWER` (10) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| `MEMBER` (20) | ✅ | ✅ | ✅（新增/改自己或共享项） | ❌ | ❌ | ❌ |
| `ADMIN` (30) | ✅ | ✅ | ✅ | ✅ | ✅（仅管理 MEMBER/VIEWER） | ❌ |
| `OWNER` (40) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

---

## 3. PKG-02 家庭管理写入的审计约定（`activity_logs`）

家庭生命周期动作复用既有 `activity_logs` 表与 `recordLog` 范式，**不新建 Prometheus 指标或看板**，`action_type` 只使用固定枚举字符串（用户输入永不进入标签或枚举）：

| `action_type` | 触发端点 | `location_label`（固定文案） | 说明 |
| :--- | :--- | :--- | :--- |
| `member_remove` | `DELETE /households/{id}/members/{memberUserId}` | `家庭管理 · 成员` | 管理员/屋主移除成员 |
| `member_leave` | `POST /households/{id}/leave` | `家庭管理 · 成员` | 成员主动退出 |
| `owner_transfer` | `POST /households/{id}/transfer-owner` | `家庭管理 · 屋企设置` | 屋主转让（原屋主降为 `ADMIN`） |
| `household_dissolve` | `DELETE /households/{id}` | `家庭管理 · 屋企设置` | 解散屋企，`DELETE` 前先落审计；解散后审计行保留（见 3.1） |
| `invite_redeem` | `POST /households/join` | `家庭管理 · 邀请码` | 邀请码兑换成功 |

迁移说明：`V6__household_invite_revocation.sql` 只新增一列 `household_invites.revoked_at TIMESTAMPTZ`（可空）与一个
`(household_id, revoked_at, expires_at)` 索引，用于撤销状态；不新增表、不留 V1~V5 空洞。
`V7__activity_logs_audit_retention.sql` 见 3.1（审计留痕保留），同样只改 `activity_logs` 一表。

### 3.1 解散审计的留痕保留（V7，PO 定方案 A）

`V7__activity_logs_audit_retention.sql` 把 `activity_logs` 从「随屋企级联删除」改为「解散后留痕」：

1. `household_id` 放开 `NOT NULL`，外键由 `ON DELETE CASCADE` 换成 `ON DELETE SET NULL`（先 `DROP CONSTRAINT`，
   约束名由 `pg_constraint` 实查后 `ADD CONSTRAINT fk_activity_logs_household_id`，不硬编码 `*_fkey`）；
2. 新增 `household_ref_id BIGINT`（可空、无外键）记录审计发生时的屋企 id，并建索引
   `idx_logs_household_ref (household_ref_id, created_at DESC)`；
3. 历史行回填 `household_ref_id = household_id`（`WHERE household_ref_id IS NULL`）。

写入侧：`HouseholdDomainService.recordLog` 与 `ItemDomainService.recordLog` 统一双写
`householdRefId = householdId`，因此 leave / remove / owner_transfer / invite_redeem / household_dissolve
全部审计行都能按「原屋企 id」倒查。`household_dissolve` 仍在删除 `households` 之前同事务写入，删除后
其 `household_id` 由外键自动置空、`household_ref_id` 永久保留。

读侧空值处理：
- 活动流（`GET /households/{id}/snapshot` 的 `logs`）显式带 `household_id IS NOT NULL` 且排除
  `action_type = 'household_dissolve'`，解散行永不出现在普通成员的活动流里，也不会因空值报错；
- **倒查口径（本包选择：只做 service + mapper 层，不加 HTTP 端点）**：
  `ActivityLogMapper#selectByHouseholdRefIdAndAction(householdRefId, actionType)`（走 `idx_logs_household_ref`）
  与 `HouseholdDomainService#findDissolutionAudits(householdRefId)`，供管理端 / 运维工具直接调用，
  例如 `SELECT * FROM activity_logs WHERE household_ref_id = ? AND action_type = 'household_dissolve';`。

为什么**不**加 `@RequireHouseholdRole(ADMIN)` 端点：解散后 `households` 与 `household_members` 行已被级联清空，
切面无从鉴权；若改成「按 userId 是否曾属于该屋企」判断，又需要额外保存历史成员关系（等于本包改动量翻倍），
否则端点等价于「任意登录用户可枚举他人解散历史」。故按改动最小且不泄漏的原则，只提供 mapper/service 口径，
由带运维权限的进程内调用（与 `Metrics` / 运维 SQL 同一信任边界）。

`member_remove` / `member_leave` / `owner_transfer` / `invite_redeem` 四类动作随屋企存活期持久保留，行为不变。
`HouseholdLifecycleIT` 的 `dissolveRequiresExactNameAndRevokesAllAccess`、
`dissolveAuditIsRetrievableByHouseholdRefAndHiddenFromMemberFeed`、
`v7MigrationIsRepeatableAndSchemaMatchesRetentionContract` 三条用例分别锁定：解散行仍在库且 `household_id IS NULL`、
按 `household_ref_id` 可倒查且不出现在成员活动流、迁移二次执行不报错且 schema 与契约一致。

### 3.2 空间布局来源 `layout_source`（V9，SpaceBuilder Phase B-1 / Q10）

`V9__space_layout_source.sql` 为 `rooms` 与 `furnitures` 各追加一个可空加法列 `layout_source VARCHAR(16) DEFAULT 'MANUAL'`：

1. 枚举：`MANUAL`（手动搭建/手动修正，缺省）/ `ESTIMATED`（M3 拍照估算）/ `SCANNED`（M4 真 3D 扫描）；
2. 约束：`CHECK (layout_source IS NULL OR layout_source IN ('MANUAL','ESTIMATED','SCANNED'))`（约束名 `ck_rooms_layout_source` / `ck_furnitures_layout_source`），非法值由数据库兜底拒绝；
3. 语义：表示「当前几何值的最后写入来源」——房间级（尺寸来源）与家具级（摆放/尺寸来源）；手工写接口未显式传 `layoutSource` 时落 `MANUAL`，扫描/估算导入保留来源须显式传入；
4. 历史数据：迁移内把 V1~V8 期间写入的行回填为 `MANUAL`，列仍保持可空，读侧（快照 DTO）把 `NULL` 归一为 `MANUAL`，**不动 `items` / `compartments`**；
5. 迁移号：本迁移固定为 `V9__space_layout_source.sql`（SpaceBuilder `layoutSource`）；**PKG-06 单柜隐私顺延 `V10`、物品别名顺延 `V11`**（见 `docs/06-privacy-visibility-miniform.md`）；V1、V3~V8 原样未改；
6. 幂等可重入：`ADD COLUMN IF NOT EXISTS` + 约束存在性判断 + 回填 `WHERE layout_source IS NULL`，二次执行零变更。

### 3.3 单柜隐私可见性与白名单共享（V10，PKG-06）

`V10__furniture_privacy_and_sharing.sql`（LF 换行、幂等可重入，不改 V1~V9）落地单柜级隐私与成员白名单共享：

1. `furnitures`：
   - 新增 `visibility VARCHAR(16) NOT NULL DEFAULT 'HOUSEHOLD'` + `CHECK (visibility IN ('HOUSEHOLD','RESTRICTED'))`（`chk_furnitures_visibility`）与索引 `idx_furnitures_hh_visibility(household_id, visibility)`；历史数据依赖列默认值归为 `'HOUSEHOLD'`；
   - 新增可空列 `created_by BIGINT REFERENCES users(id) ON DELETE SET NULL`（**不回填历史行**；新建家具由 `createFurniture` 写入 `HouseholdContext.requireUserId()`）；
2. `furniture_shared_members`：
   - `(furniture_id FK CASCADE, household_id FK CASCADE, user_id FK CASCADE, created_at TIMESTAMPTZ DEFAULT NOW())`，主键 `(furniture_id, user_id)`，索引 `idx_fsm_hh_user(household_id, user_id)`；
   - 成员被移除（`removeMember`）或主动退出（`leaveHousehold`）时，同事务清理该用户在该屋企的 `furniture_shared_members` 行，防止重新加入后继承历史白名单；
3. `activity_logs`：
   - 新增可空列 `furniture_id BIGINT REFERENCES furnitures(id) ON DELETE SET NULL`（**不回填历史行**）与局部索引 `idx_logs_hh_fur_created(household_id, furniture_id, created_at DESC) WHERE household_id IS NOT NULL`；
   - 活动流读侧在 `LIMIT 30` 之前统一合并 V7 解散排除与单柜可见性谓词（见 `docs/06-privacy-visibility-miniform.md`）。
