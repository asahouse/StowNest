# StowNest 接手分析与后续排期（2026-12-16）

> 面向接手人的全量分析：基线事实、架构心智模型、领域真伪边界、**PR #71 红灯的根因与经实测验证的修复方案**、两个高风险数据缺陷，以及 P0~P6 排期。
> 全部结论附实测证据；与任何文档冲突时，以 Controller / Service / Migration / 测试为准。

---

## 0. 一页结论

StowNest（屋企 3D 收纳）是**家庭空间/物品管理应用**：前端 Vue 3 + Pinia + Three.js + Capacitor Android，后端 Java 21 + Spring Boot 4 的 6 模块 Maven 服务 + PostgreSQL 17(pgvector/pg_trgm) + Redis 7 + S3。核心闭环（注册 → 家庭 RBAC → 搭空间 → 物品生命周期 → 混合寻物 → SSE 同步 → 到期/换季筛选）已跑通并发布到 `v0.2.0-m2.2`。

**项目不是停摆，而是停在收口前的最后一步**：

| 维度 | 事实（2026-12-16 17:00 实测） |
| :--- | :--- |
| 主干 | `origin/master` @ `35c329e`（PR #72 状态快照 + PR #73 归档已合入），业务代码与 `f39ce68` 相同 |
| 本地基线 | 主 checkout 与 `scan-result-fields` 的 master **均已对齐 `35c329e`**（原先分别落后 8 / 97） |
| 在途 PR | **#70** 离线只读（OPEN，4/4 checks 全绿，可合）、**#71** 隐私 V10（Draft，仅 integration 红；e2e 重跑已转绿） |
| 开放 issue | 20 个，含 PKG-06(#6) / PKG-05(#5) / #8 OpenAPI→TS / #2 PKG-08 / #17 / #41(P0) |
| 下个版本 | PO 已定 `v0.2.0-m2.3` = 隐私 V10 + 离线只读 + 二期 16 图标，`versionCode` 从 **4** 起，沿用同一 release keystore |
| 最大阻断 | PR #71 的 1 个集成测试失败。**非功能缺陷，是查询计划与断言的冲突** —— 根因已定位，修复方案已实测验证（§5） |

---

## 1. worktree 布局与基线

主 checkout 在 `C:/Users/Benjamin/orca/projects/StowNest`；`C:/Users/Benjamin/orca/workspaces/StowNest` **不是 Git 仓库**，是同一仓库约 20 个 worktree 的容器。

| worktree | 分支 | HEAD | 说明 |
| :--- | :--- | :--- | :--- |
| 主 checkout | `asahouse/fix-22-debug-allow-mixed-content` | `35c329e` | 内容早已随 PR #68 合入，现已快进到主干，仅作基线镜像 |
| `scan-result-fields` | `master` | `35c329e` | 原为 `f9c7610`（落后 97），已快进修复 |
| `osprey` | `asahouse/offline-readonly-polish` | `6efc42f` | **PR #70 主体**，已 rebase 到 `35c329e` |
| `privacy-v10-backend` | `asahouse/privacy-v10-backend` | `1247794` | **PR #71 主体**，已 rebase 到 `35c329e` |
| `docs-handover` | `asahouse/takeover-docs-2026-12-16` | `35c329e` | 本文档所在分支 |
| `item-lifecycle` / `space-builder-b3` / `opah` 等 | 历史分支 | — | 有大量历史未提交改动，**不要 reset/clean**，先确认归属 |

新建任务基线（团队既有规矩：一任务一 worktree）：

``§powershell
git -C C:/Users/Benjamin/orca/projects/StowNest fetch origin
git -C C:/Users/Benjamin/orca/projects/StowNest worktree add C:/Users/Benjamin/orca/workspaces/StowNest/<任务名> -b asahouse/<分支> origin/master
``§

### 1.1 两个在途分支的 rebase 成本 = 0（已完成）

``§
origin/asahouse/offline-readonly-polish  merge-base=f39ce68  分支提交=1  master 侧独有=8
origin/asahouse/privacy-v10-backend     merge-base=f39ce68  分支提交=1  master 侧独有=8
``§

master 独有的 8 个提交**全是 docs**（PR #69/#72/#73）→ rebase 无代码冲突。rebase 后逐文件差异未变（PR #70 仍 23 文件 +1681/-162；PR #71 仍 27 文件 +3018/-117）。

**rebase 后复验结果（本地实测）**：

| 分支 | 复验 | 结果 |
| :--- | :--- | :--- |
| PR #70 | 移动端 `pnpm test`（vitest） | **29 文件 / 285 用例全绿** |
| PR #70 | 移动端 `pnpm type-check`（vue-tsc） | **通过** |
| PR #71 | 后端 `mvnw -B test`（surefire 单测，不含 IT） | **49 tests / 0 failures，BUILD SUCCESS** |
| PR #71 | 后端 IT | **仍红**：`FlywayHnswEmbeddingIT` 1 例（见 §5）；全量 verify 未在本轮复跑 |

### 1.2 本地环境坑（实测）

- **JDK**：`pom.xml` 要求 `maven.compiler.release=21`，本机只有 **JDK 25.0.1 与 JDK 8**；实测用 JDK 25 编译 + Testcontainers 跑通，**不必安装 JDK 21**。
- **Docker**：29.10.2，Testcontainers 2.0.5 走 npipe 正常，`pgvector/pgvector:pg17` 已缓存。
- **Maven**：`mvnw.cmd` + `~/.m2` 缓存齐全；单个 IT 类本地跑约 19s（容器启动约 10s）。
- **CI 工作流**：`ci-server.yml` / `ci-mobile.yml` / `ci-e2e-security.yml` / `sse-long-silence.yml`。

---

## 2. 架构心智模型与硬不变量

``§
apps/mobile (Vue3+Pinia+Three.js+Capacitor)
   | HTTPS REST + SSE
stownest-api (Controller/SSE Broker/OpenAPI/metrics)
   |- stownest-auth   Sa-Token 会话 + @RequireHouseholdRole + Redis 角色缓存(10min) + 限流
   |- stownest-domain 实体/MyBatis-Plus/Flyway/S3 媒体台账/Embedding 回填
   |- stownest-ai-spi 纯 Java 端口（Vision/Embedding/Steward）
   \- stownest-ai-agentscope 唯一允许 import io.agentscope.* 的模块（目前全 Mock）
``§

**硬不变量（改动时必须守住）**

1. 所有 `/households/{householdId}` 端点必须声明角色注解；`ArchitectureBoundaryTest` 会守。
2. Controller 不得直接用 Mapper；AI SPI 不得引入 Spring/AgentScope 类型。
3. `HouseholdContext.requireUserId()` 是可见性/审计的唯一身份来源，**禁止客户端传 viewerUserId**。
4. 角色变更/移除/退出/兑换邀请必须主动 evict Redis 角色缓存（直接改库有 10 分钟陈旧窗）。
5. 五层模型 `Household → Room → Furniture → Compartment(可嵌套) → Item`；所有查询带 `household_id`。
6. Flyway 编号：主干 `V1,V3..V9`（**V2 是 dev 种子，在 `db/devdata/`**，别在 `db/migration` 补 V2）；V10=隐私（PR #71）；V11=物品别名（预留）；**严禁改 V1~V9**。
7. 版本号：`items.version` 单物品乐观锁；`households.snapshot_version` 空间/物品写原子递增，SSE 对账依据。

---

## 3. 领域边界：哪些是真的、哪些是假的

| 能力 | 真实状态 |
| :--- | :--- |
| AI 拍照识别 / 语义检索 | **全链路 Mock**。`AgentScopeAiConfiguration` 只注册 Mock Bean，`STOWNEST_AI_MODE` 不驱动真实 provider。对外文案不得承诺真实识别 |
| 单柜隐私 V10 | PR #71 后端 WIP；**前端未做**；主干无 `visibility` / `/shares` / `GET /items/{id}` |
| 离线只读 | PR #70，4/4 绿，**未合入** |
| 二期 16 枚图标 | 资产已归档（36 枚），**前端仍 20 枚 / registry 20 键，未接入** |
| M3/M4 扫空间 | 仅 `layoutSource ∈ MANUAL/ESTIMATED/SCANNED` 字段与迁移，无实现无 UI |
| 二期 AI 管家 Agent | 只有 `StewardAgentPort` + Mock adapter |
| SSE 事件回放 | 无（issue #24），靠 `snapshotVersion` 对账兜底 |
| iOS / 语音 / 别名 V11 / 离线持久化 / 二维码 | 全部未排期（REQ-14/15/17/18/19/20/22） |

---

## 4. 在途工作状态

| PR | 分支 | 状态 | CI |
| :--- | :--- | :--- | :--- |
| [#70](https://github.com/asahouse/StowNest/pull/70) 离线只读打磨 | `asahouse/offline-readonly-polish` | OPEN，23 文件 +1681/-162 | **e2e / e2e-visual-golden / security / lint-test-build 全 success** |
| [#71](https://github.com/asahouse/StowNest/pull/71) 隐私 V10 | `asahouse/privacy-v10-backend` | **Draft**，27 文件 +3018/-117（V10 迁移、FurnitureVisibilityService、5 参 hybridSearch、`/shares` API、SSE 定向推送、单测/IT） | unit / golden / security / **e2e** success；**integration FAIL**（CI 日志实测 74 tests / 1 failure，唯一失败为 `FlywayHnswEmbeddingIT#annQueryPlanWithViewerVisibilityUsesHnswIndex`，其余 13 个 IT 类全绿，含新增 `FurniturePrivacyV10IT` 6/6；此前 e2e 曾因 Maven Central 返回 429 失败，重跑已转绿） |

> 上表 check 结论为 2026-12-16 17:45 的快照（PR #70 已 4/4 绿、PR #71 仅 integration 红），**以 GitHub 实时状态为准**。

**20 个开放 issue**（按接手价值排序）：#6 隐私(PKG-06) · #5 二期图标(PKG-05) · #8 OpenAPI→TS 契约防漂移(REQ-13) · #2 PKG-08 生产编排复验(DEC-05) · #17 PKG-09 复验遗留 · #41 P0 UI 重叠 · #23 VIEWER 按钮 disabled + 新建屋企入口 · #21 离线横幅/自动重连 · #43 e2e 契约断言 · #26 扫描链路测试缺口 · #25/#15 CI 缓存与 Android 构建 · #24 SSE 回放 · #35 golden 时序 · #10/#52。

**PO 决策基线**（`docs/project-status-2026-12-16.md`）：阶段三剩余三项 = ①离线只读 ②隐私 V10 ③二期 16 图标 → 出 `v0.2.0-m2.3`（Batch 3，versionCode 4）→ 之后才是阶段四扫空间（M3 拍照估算 / M4 ARCore 真扫描）。

---

## 5. PR #71 阻断项：根因复现与修复方案

### 5.1 复现

``§
mvnw -pl stownest-api -am verify -Dit.test=FlywayHnswEmbeddingIT
``§

→ **6 tests / 1 failure**，与 GitHub integration check 一致：

``§
FlywayHnswEmbeddingIT.annQueryPlanWithViewerVisibilityUsesHnswIndex
Expecting plan to contain 「idx_items_embedding_hnsw」
``§

实际计划（节选）：

``§
WindowAgg
  -> Incremental Sort (Sort Key: dist, i.id DESC)
     -> Limit
        -> Sort (Sort Key: dist)                       <-- 全量排序 162 行
           -> Bitmap Heap Scan on items i
              Recheck Cond: (household_id = 1001) AND (compartment_id = ANY (InitPlan 4))
              Filter: (embedding IS NOT NULL)
              -> Bitmap Index Scan on idx_items_household_comp
``§

### 5.2 根因（不是可见性谓词写错）

可见性 CTE 被优化成 InitPlan（hash join 出 compartment id 数组），**并被当成索引条件喂给了 `idx_items_household_comp`**。该 btree 路径选择性极高（162 行），全量排序比 ANN 便宜 → 规划器根本没考虑 `idx_items_embedding_hnsw`。

**关键判断**：这不是隐私改造破坏了 ANN 能力，而是 **350 行语料下精确排序本来就更便宜**。生产语义（可见性过滤在 LIMIT 之前）没有错。

### 5.3 规划器对照实验

方法：独立 pgvector 容器，最小复刻同 schema、同索引、同查询形状（`items` 含 1024 维向量、`idx_items_household_comp`、`idx_items_embedding_hnsw`(hnsw, m=16, ef_construction=64)、同样的可见性 CTE）。

| 语料规模 | 规划器选择 |
| :--- | :--- |
| 350 / 1,000 / 3,000 / 6,000 行 | Bitmap Index Scan `idx_items_household_comp` + 全量 Sort |
| **12,000 行** | **Index Scan using `idx_items_embedding_hnsw`**（`Order By: embedding <=> ...`，可见性谓词作为 Filter，**仍在 LIMIT 之前生效**） |
| 30,000 行 | 同上，稳定走 HNSW |

即：**同一段生产 SQL 在规模够大时确实会走 HNSW**，V10 的 CTE 改写没有破坏 ANN 能力。

另已验证「改写生产 SQL」这条路 **不可行**：把可见性过滤挪到 ANN 之外（over-fetch LIMIT 200 再 semi-join）在小规模下**依然走 btree**，且破坏契约要求的「过滤先于 LIMIT 30」，会引入 Top-K 挤占的召回缺陷 → **排除此方案**。

### 5.4 推荐修复（最小改动、不放宽断言、不改生产 SQL）

把该 IT 的语料从 320 行提到 **≥12,000 行（建议 15,000 留余量）**，断言保持「必须出现 `idx_items_embedding_hnsw`」不变。

- 语义更强：从「小语料下的计划形状」变成「**真实规模下必须走 ANN 索引**」，正是契约要守的东西（不退化为顺序扫描）。
- 生产 SQL **零改动**；不违反「不许放宽断言 / 不许删测试迁就实现」的红线。
- 需同步更新 `docs/archive/handover-2026-12-16/architecture/privacy-v10-contract-check-2026-12-16.md` §2 的措辞（补「在 ≥1.2 万行规模下验证」）。
- 副作用：15,000 条 1024 维向量插入会给该 IT 增加约 10~30s；若 CI 时间敏感，可降到 12,000 并固定随机种子保稳定。

**次选**（CI 时间不可接受时）：把断言降级为「不得出现 Seq Scan 且必须走索引」，并在契约文档明确「HNSW 在 <1 万行规模下不保证被选中」。这属于放宽断言，**需 PO 同意**。

### 5.5 复现命令

``§
cd apps/server
mvnw -B -pl stownest-api -am verify -Dtest=NoUnitTests -Dsurefire.failIfNoSpecifiedTests=false -Dit.test=FlywayHnswEmbeddingIT
``§

---

## 6. 复核确认的两个高风险数据缺陷

以下两条在 `origin/master` 代码上逐条复核属实（不只是文档说法），与 m2.3 主线并行处理。

### 6.1 媒体台账被级联删除绕过 → S3 孤儿对象（高）

- 单物品删除走 `ItemDomainService → markItemMediaDeleted`（进入 72h GC 宽限），**正确**。
- 但删房间/家具/抽屉（`SpaceDomainService` 的 `roomMapper / furnitureMapper / compartmentMapper.deleteById`）与解散屋企（`householdMapper.deleteById`）**只靠 DB `ON DELETE CASCADE`**，没有把媒体标 `DELETED`。
- `media_assets.ref_item_id` 是 `ON DELETE SET NULL`，GC 只处理 `TMP`/`DELETED` → 留下 **ACTIVE + 空引用** 的台账行与 S3 对象；解散屋企时台账行被级联删掉，**S3 对象彻底成孤儿**（无任何索引可回收）。
- **修法**：在级联删除事务里批量把相关媒体标 `DELETED`（或加定时对账任务）；补「带照片物品 → 删家具 / 删房间 / 解散屋企」的 IT，验证 72h GC 与对象回收。

### 6.2 空间写入无乐观锁 + 快照非单事务（中高）

- `PATCH /rooms/{roomId}`、`PATCH /furnitures/{furnitureId}`、`PATCH /compartments/{compartmentId}` 的 Request **不含** `expectedVersion`，Service 直接 `updateById` → **后写覆盖先写**（last-write-wins）。
- 前端已有 409 冲突提示与重读逻辑，但**当前后端不会产生 409**（属错觉）。
- `SpaceDomainService#getSnapshot` 未加 `@Transactional`，依次查 7 张表 → 并发写时可能拼出**跨版本混合快照**，且 `snapshotVersion` 取自第一条查询。
- 另：角色变更/加入家庭（`updateMemberRole / joinByInviteCode`）**既不自增 snapshotVersion 也不广播 SSE** → 其他在线端 UI 不会刷新（服务端权限本身即时生效）。

---

## 7. 后续排期（P0~P6）

### P0 复工基线 —— 本轮已完成

- [x] 主 checkout 与 `scan-result-fields` 的 master 快进到 `35c329e`（原落后 8 / 97）。
- [x] PR #70 / PR #71 分支 rebase 到 `35c329e`，代码差异逐文件未变；本地单测/类型检查复验通过。
- [x] 新建 `docs-handover` worktree 与本交接文档（`docs/handover/`）。
- [ ] 待 PO 决定：是否将 rebase 后的分支 force-push 回远端以重跑 CI。

### P1 解阻 m2.3 后端（1~2 天）

1. **PR #71 integration 红灯**：按 §5.4 扩语料 → 本地跑单 IT → 再跑全量 `mvnw -pl stownest-api -am verify`（14 IT 类 / 74 tests）。
2. **PR #71 e2e**：重跑已转绿（此前红灯根因是 Maven Central 429，属依赖下载抖动、非业务断言）；依赖缓存/镜像加固仍值得做（issue #25「加 actions/cache + 单次重试」），避免后续再次整条红。
3. PR #71 从 **Draft 转 Ready**，补架构师对最终 head 的复核。
4. 隐私前端开工前先固化**前端接入清单**：`GET/PUT /furnitures/{id}/shares` 客户端、柜可见性徽标、受限柜 3D 无网格/Pin、`GET /items/{id}` 的 403/404 区分。`viewerUserId` 绝不来自客户端。

### P2 合入离线只读 + 复验（1 天）

5. **PR #70** rebase 后重跑全套 CI（4 个 check + golden 24/24）→ 合入 master。
6. QA 复验：离线期间写操作被拒（而非排队）、重连后 `snapshotVersion` 对账、剩余写入口收敛。

### P3 二期 16 图标（0.5~1 天）

7. 从 `docs/archive/handover-2026-12-16/design/design-assets/icons-v1/` 把 16 枚 SVG 复制进 `apps/mobile/src/assets/icons-v1/`（20 → 36）。
8. `itemIconRegistry` 扩到 36 键 + 标签表/守卫同步；兜底仍回退 `package`。
9. 设计规范要求 `viewBox 24 / stroke 1.75 / currentColor / ≤654B`；并需决定是否把图标**移出 archive 目录**，避免继续被当历史快照。

### P4 发版 v0.2.0-m2.3（1 天）

10. `versionCode 3 → 4`、`versionName 0.2.0-m2.3`（`apps/mobile/package.json` + `android/app/build.gradle`）。
11. **沿用同一 release keystore**（仓库外 `stownest-prod-release.jks`）签名打包，产出 `SHA256SUMS.txt`，发 GitHub Pre-release + 中文版本说明。
12. QA 层 1（签名/覆盖升级/四闸门）+ 层 2（人工冒烟）复验并归档证据到 `docs/qa/`（沿用 PR #69 的归档格式）。

### P5 与主线并行的技术债（各 0.5~1 天，可拆独立 PR）

13. 媒体级联删除/解散的 GC 修复（§6.1）——**建议在 m2.3 发版前修**，发版后用户会真正开始删家具。
14. 空间写入乐观锁 + 快照一致性（§6.2）——先与产品定「last-write-wins 是否可接受」。
15. 角色变更/加入后的 snapshotVersion + SSE 广播缺失。
16. issue #8：OpenAPI → TS 契约生成（防 API 漂移）。
17. issue #23 / #21 / #41 等可用性项。

### P6 阶段四「扫空间」（m2.3 之后，先做契约不做实现）

18. M3 单目拍照估算尺寸 → 产出 `LayoutDraft`/`layoutSource=ESTIMATED`；M4 ARCore/RoomPlan 真扫描 → `SCANNED`。
19. 先落**契约与迁移占位**（字段已预留），避免 M4 返工。

---

## 8. 接手红线（照抄仓库既有规范）

- PR 必须 **CI 全绿**且按 head SHA 合入；**不许放宽断言/容差、不许删测试迁就实现**。
- 端侧验收必须跑 Android 模拟器并归档 APK 与证据。
- 每阶段收口必须发 Release（签名 APK + SHA256SUMS + 中文版本说明）。
- 迁移编号不回头补号；V2 只在 `db/devdata/`；严禁改 V1~V9。
- 身份/权限来源唯一：`HouseholdContext.requireUserId()`。
- 一个任务一个 worktree；不在脏 worktree 上开工。

---

## 9. 需要 PO / 架构师拍板的 3 件事

1. **§5.4 选 A（扩语料，断言不变）还是 B（降级断言）**。建议 A；B 需要 PO 明确同意，因为它是「放宽断言」。
2. **是否把二期图标从 `docs/archive` 迁出到正式资源目录**，避免继续被当历史快照。
3. **m2.3 发版前是否插入 §6.1 媒体 GC 修复**。建议插入（发版后用户会开始删家具，孤儿对象会累积）。

---

## 10. 速查表

| 项 | 值 |
| :--- | :--- |
| 仓库 | `https://github.com/asahouse/StowNest` |
| 主干基线 | `origin/master` @ `35c329e`；最新 tag `v0.2.0-m2.2` → `f39ce68` |
| 主 checkout | `C:/Users/Benjamin/orca/projects/StowNest` |
| API | `/api/v1`；本地 API 8080，Vite 5173，PG 5432，Redis 6380，S3 9000/9001 |
| 认证 | `Authorization: Bearer <saToken>`；家庭上下文 `X-Household-Id` 或路径 |
| 角色 | `OWNER(40) > ADMIN(30) > MEMBER(20) > VIEWER(10)` |
| 后端模块 | `apps/server`：common / auth / domain / ai-spi / ai-agentscope / api |
| 前端要点 | `stores/useSpaceStore.ts`（~3400 行）、`services/apiClient.ts`、`constants/itemIconRegistry.ts` |
| 单测命令 | 后端 `mvnw -B test`；IT `mvnw -B -pl stownest-api -am verify`；移动端 `pnpm test` / `pnpm type-check` |
| 版本 | `versionCode 3` / `0.2.0-m2.2` → m2.3 从 **4** 起 |

---

*本文结论以 `origin/master` 代码、GitHub API 实测与本地复现为准；与任何文档冲突时，以 Controller / Service / Migration / 测试为准。*
