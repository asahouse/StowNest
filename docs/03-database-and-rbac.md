# 03. PostgreSQL (pgvector) 数据库设计与多家庭交叉 RBAC 模型

## 1. 实体关系图（9 张核心表）

```mermaid
erDiagram
    users ||--o{ household_members : "belongs_to (N:M)"
    households ||--o{ household_members : "has"
    households ||--o{ household_invites : "issues"
    households ||--o{ rooms : "contains"
    rooms ||--o{ furnitures : "places"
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
        bigint household_id FK
        bigint actor_user_id FK
        varchar action_type
        varchar summary
        varchar location_label
    }
```

完整 DDL 迁移脚本见：[V1__init_schema.sql](../../apps/server/stownest-domain/src/main/resources/db/migration/V1__init_schema.sql)。

### 关键设计要点
1. **统一“自己的家”与“加入别人的家”**：新账号注册或首次建柜时自动生成一条 `households` 记录，并在 `household_members` 插入 `role = 'OWNER'`；受邀加入其他账号的屋企仅在 `household_members` 新增一条绑定记录。业务表均不直接挂 `user_id`，统一挂 `household_id`。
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
| `household_dissolve` | `DELETE /households/{id}` | `家庭管理 · 屋企设置` | 解散屋企，`DELETE` 前先落审计（**见下方「解散审计的持久化限制」**） |
| `invite_redeem` | `POST /households/join` | `家庭管理 · 邀请码` | 邀请码兑换成功 |

迁移说明：`V6__household_invite_revocation.sql` 只新增一列 `household_invites.revoked_at TIMESTAMPTZ`（可空）与一个
`(household_id, revoked_at, expires_at)` 索引，用于撤销状态；不新增表、不留 V1~V5 空洞。

### 3.1 解散审计的持久化限制（已知边界，非本包回归）

`activity_logs.household_id` 自 `V1__init_schema.sql` 起即为
`BIGINT NOT NULL REFERENCES households(id) ON DELETE CASCADE`。因此 `dissolveHousehold` 虽然在
`DELETE` 之前按约定插入 `action_type = 'household_dissolve'` 的审计行，但随后删除屋企会把这行**同事务级联删除**：
解散动作**执行过写审计**，却不会留下可供事后取证的记录（`HouseholdLifecycleIT#dissolveRequiresExactNameAndRevokesAllAccess`
以 `COUNT(*) = 0` 显式锁定该现状，避免被误判为「有留痕」）。

`member_remove` / `member_leave` / `owner_transfer` / `invite_redeem` 四类动作的审计行不受影响，随屋企存活期持久保留。

若 PO 要求「解散后仍可倒查」，最小改动是新增一笔迁移（例如 `V7`）：
`ALTER TABLE activity_logs ALTER COLUMN household_id DROP NOT NULL;` +
`DROP CONSTRAINT` / `ADD CONSTRAINT ... ON DELETE SET NULL`，并在 `recordLog` 中支持 `household_id = NULL`；
或单独建 `household_dissolution_audits` 表。本包按「不擅自改 V1~V5、不新增计划外迁移」约束，仅记录为遗留项。
