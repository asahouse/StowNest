# StowNest 项目状态与后续计划（2026-12-16 收缩归档快照）

> 本文档由 PO 在项目负责人「立即收缩所有角色任务并归档」指令下编写，记录当前已完成交付、收缩时的在途工作、计划任务与后续目标。
> 基线：`master @ c0ea12bb0dbeb264319eac89f687936db05f992b`（含 v0.2.0-m2.2 基线与 QA 归档 PR #69）。

## 1. 当前已交付状态

### 已发布版本（GitHub Releases，Pre-release）

| 版本 | 基线 | 内容摘要 |
| :--- | :--- | :--- |
| `v0.2.0-m2.1` | `71ed243` | 首个阶段预发布：M1 全栈收口（登录/家庭 RBAC、5 层空间与物品 CRUD、拍照识物、批量入库、混合搜索、AI 每日余量、可观测性/监控、生产编排）与 P0 可用性修复。 |
| `v0.2.0-m2.2` | `f39ce68` | **「搭空间」（SpaceBuilder）Phase B** 全向导（真空白家开局 + 一键加载示例家、3D 拉房间大小、摆家具、增收纳格）、`layoutSource`（Flyway `V9`）、`rotationY`（0/90/180/270）、无屋企态 SSE 断流锁死修复（E0-A）。`versionCode 3`，支持 `m2.1 → m2.2` 覆盖升级。 |

- 发版签名 keystore 固定为仓库外 `stownest-prod-release.jks`，后续版本须沿用同一签名与单调递增 `versionCode`（下一版本从 `4` 起）。
- 每个阶段收口后，须发布签名 Release APK + `SHA256SUMS.txt` 到 GitHub Releases，并附中文版本说明；发布流程见 `memory/release-and-apk-policy.md`（团队侧）与 GitHub Wiki。

### 近期合入主干的关键工作（2026-12-16 前）

- 搭空间 Phase B：B2 前端（PR #64）、B1 后端（PR #63）、修复 PR #67、B3 测试工程（PR #66）、版本递增 PR #65、E0-A 修复 PR #68，全部已合入 `master`。
- `v0.2.0-m2.2` QA 验收报告与端侧证据归档：PR #69（docs-only，39 文件，`docs/qa/22-*` 与 `docs/qa/artifacts/20261216-v0.2.0-m2.2-release/**`），2026-12-16T09:50Z 合入 `master @ c0ea12b`。
- 7 个角色分工与路由机制、GitHub 流程（分支 + PR + CI 全绿 + PO 合入）、Wiki 文档与发布规范均已落地。

## 2. 收缩时在途工作（v0.2.0-m2.3：阶段三剩余三项）

项目负责人于 2026-12-16 拍板「按原计划推进阶段三剩余三项并出 `v0.2.0-m2.3`」后启动，在收缩指令到达时处于如下状态；所有任务已停止、不再继续消耗资源，未完成工作以分支 / PR 形式保留在 GitHub：

1. **离线只读完善（前端）**
   - 分支 `asahouse/offline-readonly-polish`，PR #70（OPEN，Draft=false），head `c5b9558`。
   - 内容：`fix(mobile): enforce offline read-only guards and reconnect reconciliation`；CI 4/4 全绿（CI Mobile / e2e / e2e-visual-golden / security）。
   - 状态：已具备合入条件但**未合入**，等后续决定（可随时合入后进入 `v0.2.0-m2.3`）。
2. **单柜隐私 V10（后端，未完成）**
   - 分支 `asahouse/privacy-v10-backend`（由资深软件开发工程师 Son 开发，基于 `f39ce68`）。
   - 进度：已完成大部分后端实现但未提交冻结——含 `V10__furniture_privacy_and_sharing.sql`、`FurnitureSharedMemberEntity/Mapper`、`FurnitureVisibilityService`、`ItemMapper.hybridSearch` 5 参 viewer 注入、`Item/Media/Space Controller` 与 `HouseholdDomainService` 谓词、SSE 定向推送、相关单测/IT（`FurniturePrivacyV10IT`、`PrivacySseAndControllerUnitTest`、`FurniturePrivacyUnitTest`）及 `docs/03·04·06` 更新；最后一步在跑定向 Testcontainers 集成测试。
   - 状态：WIP 已提交并 push 到远端分支，已开 Draft PR #71（head `6174531`），**未验证 / 未合入**；隐私前端 UI 尚未开始。
   - 定型约束见架构师清单：`V10` 迁移 LF/幂等、严禁改 `V1~V9`；`created_by` 与 `activity_logs.furniture_id` 不回填历史行；`hybridSearch` 保留 4 参 default 委托；全链路统一可见性谓词；管理 API `GET/PUT /furnitures/{fid}/shares` 仅 OWNER/ADMIN 或 `created_by` 可调；写后递增 `snapshotVersion` 并推中性 `space-changed`。
3. **二期 16 枚物品图标（美术资产，已产出待归档）**
   - 美术设计师已按 `02-item-icons-36-spec.md` 产出二期 16 枚 SVG（`icons-v1` 目录共 36 枚，含一期 20 枚 + 二期 16 枚），资产在设计师工作目录，需归档进仓库后再由前端接入。
   - 状态：资产已完成并已归档于 PR #73（`docs/archive/handover-2026-12-16/design/design-assets/`），**未接入前端**（registry 仍 20 键）、未合入。
4. **Batch 3（`versionCode 4` / `v0.2.0-m2.3` 打包发版）**：尚未开始。

## 3. 计划任务（恢复推进时按此顺序）

1. **收尾归档（当前）**：全队停机；PR #70 状态冻结；隐私 V10 WIP 分支 push + Draft PR；二期 16 枚图标与需求/美术交付文档归档进仓库；更新本状态文档。
2. **完成 `v0.2.0-m2.3`**：
   - 后端：按架构师 V10 定型清单完成隐私后端剩余 IT 与自测，开 PR、全套 CI 全绿后合入；
   - 前端：接入二期 16 枚图标；实现单柜隐私前端（共享列表 / 权限设置 / 来源徽标）；合入离线只读 PR #70 并按 QA 复验；
   - QA：B 批集成测试与端侧层 1/层 2 复验（含隐私 V10 权限矩阵、离线只读、图标显示）；
   - 发版：递增 `versionCode 4` / `versionName 0.2.0-m2.3`，打包签名 APK 并发布 GitHub Release（沿用同一 keystore）。
3. **阶段四「扫空间」（M3/M4）**：
   - 已为「扫空间」预留 `layoutSource` 字段（`MANUAL/ESTIMATED/SCANNED`），保障后续零返工；
   - M3：单目拍照 AI 估算尺寸 / 推荐家具模板，生成后进「搭空间」微调；
   - M4：接入 ARCore / RoomPlan 真 3D 空间扫描，轮廓落入「搭空间」精修。

## 4. 后续目标与遗留事项

- **PRD 未完成项**：REQ-14 物品别名（迁移 `V11`）/ REQ-15 语音 / REQ-17 三模板 / REQ-18 离线持久化 / REQ-19 未放回提醒与条码 / REQ-20 二维码贴纸 / REQ-21 二期 AI 收纳管家 / REQ-22 iOS。

- **产品方向**：以「搭空间」→「扫空间」成对演进，完成从空白家建模到真实扫描建模的闭环；随后推进二期「屋企 AI 收纳管家 Agent」（AgentScope Java，多步盘点与人机确认执行）。
- **技术债与遗留**（详见 GitHub Issues 与 `docs/qa/`）：低优先级可用性缺陷（如 VIEWER 按钮未原生 `disabled`、App 无独立新建屋企入口）、SSE 无事件回放（issue #24，靠 `snapshotVersion` 对账兜底）、CI 缓存与性能/包体优化等。
- **协作与质量红线**（恢复推进时继续遵守）：PR CI 必须全绿且按 head SHA 合入；不许放宽断言/容差、不许删测试迁就实现；端侧验收必跑 Android 模拟器并归档 APK 与证据；每阶段收口必须发 Release。

## 5. 收缩处置记录（2026-12-16）

- **停机**：全部角色任务已停止，无活跃 worker；已 worker-stop 两个待自动续跑的 Antigravity worker（`ctx_0ed99f77b4dd`、`ctx_bfb071f96773`）；PO/PM 侧 automation 已清空；各角色 bot 已收到停机令并确认（资深架构师因 usage limit 排队未读，但无活跃动作）。各在途分支与 worktree 已冻结且工作区 clean。
- **GitHub 归档状态**：
  - `master @ c0ea12bb0dbeb264319eac89f687936db05f992b`（含 v0.2.0-m2.2 基线与 QA 归档 PR #69）；
  - PR #70（`asahouse/offline-readonly-polish`，head `c5b9558`）：OPEN、4/4 checks 全绿、冻结待决，已有状态留言；
  - PR #71（`asahouse/privacy-v10-backend`，head `6174531`）：Draft/WIP，27 文件已提交并 push，未验证；
  - PR #73（`asahouse/archive-m2.3-handover`，head `5951235`）：docs-only 归档，102 文件全部 `docs/archive/handover-2026-12-16/**`（含各角色 PRD/设计/架构/QA/开发/PM 文档、36 枚图标 SVG 等资产及交接总览 `README.md`）；
  - PR #72（`asahouse/po-status-2026-12-16`）：本文档。
- **未入库/已知遗留**：本地 `artifacts/b4-release` 与 bot home 进度日志未入库；`tests/e2e-android` tsc 报错（Item 57）、golden 时序残留 issue #35、issue #10/#24 等旧遗留；旧基线 `a85997f` 的 m2.2 证据已作废。

> 各角色交付文档总览详见归档目录 `docs/archive/handover-2026-12-16/README.md`。

## 6. 接手补充（2026-12-16 17:00）

本节由接手人追加，**不改写上面 1~5 节的历史快照**，只登记基线对齐动作与后续排期入口。

- **基线已拉齐**：主 checkout 与 `scan-result-fields` 的 `master` 均快进到 `origin/master @ 35c329e`（原先分别落后 8 / 97 提交）。两个在途分支 `asahouse/offline-readonly-polish`（PR #70）与 `asahouse/privacy-v10-backend`（PR #71）已 rebase 到 `35c329e`，**逐文件代码差异未变**（PR #70 仍 23 文件 +1681/-162；PR #71 仍 27 文件 +3018/-117）。
- **重放后复验**：PR #70 移动端 `pnpm test` 29 文件 / 285 用例全绿、`pnpm type-check` 通过；PR #71 后端 `mvnw -B test` 49 tests / 0 failures（BUILD SUCCESS）。PR #71 的 IT 仍红于 `FlywayHnswEmbeddingIT` 1 例，**根因与修复方案见 `docs/handover/2026-12-16-takeover-analysis.md` §5**（查询计划问题，非功能缺陷）。
- **文档↔实现漂移**已登记于 `docs/handover/README.md` 的现状对照表（`/shares`、`GET /items/{itemId}`、`V10` 等在主干文档有描述但代码尚未落地）。
- **后续排期**见 `docs/handover/2026-12-16-takeover-analysis.md` §7（P0~P6）。

> 本节之外的现状问题，请以 `docs/handover/` 为准；`docs/archive/handover-2026-12-16/**` 仍只作历史交付索引。
