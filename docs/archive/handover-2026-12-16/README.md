# StowNest 交付归档与交接总览（2026-12-16 停机收尾）

> 依据项目负责人 2026-12-16 直接指令：**立即收缩全队任务、禁止新任务/新功能，全部手头代码与文档归档提交 GitHub**。本目录为各角色 bot home 中项目交付文档的仓库归档快照；代码与发布产物在 GitHub 分支/PR/Release。

## 1. 当前仓库与发布基线

- 最新 `master`（本归档分支基点）：`c0ea12b`（PR #69 docs 归档已合入，含 v0.2.0-m2.2 QA 报告与证据）。
- 已发布 Release：
  - `v0.2.0-m2.2`（Pre-release，2026-12-16，target `f39ce68`）：`StowNest-v0.2.0-m2.2-android-release.apk` 4,298,354 B，SHA-256 `fb2779870753457b36c4792a111c0f38f173405de82c8d9a9d44e5fa50cab1ad`；`SHA256SUMS.txt` 107 B，SHA-256 `9067cbcc7201cec0e44397ff4bb1339ae4fceed2c600909511da88ff39219d41`；证书 SHA-256 `900e5db8cea455ffca9394afb34f41d2c648dccb7ec5725e980aaa5ecc44c8cf`；层 1 四闸门（含 m2.1→m2.2 同签名覆盖升级）与层 2（含 E0-A）全 PASS。QA 报告见 `docs/qa/22-v0.2.0-m2.2-release-layer1-layer2-verify-report.md`。
  - `v0.2.0-m2.1`（Pre-release，2026-12-13，target `71ed243`）：`StowNest-v0.2.0-m2.1-android-release.apk` SHA-256 `e43cf93d4ac3a1fc123fca811c8395cff86c5256eb88af3de98334a951bddee2`。
- 版本号现状：`versionCode 3` / `versionName 0.2.0-m2.2`（`apps/mobile/android/app/build.gradle`、`apps/mobile/package.json`）。

## 2. 未合入分支与 PR（已冻结，等待项目负责人决定）

| PR / 分支 | Head SHA | 状态 | 说明 |
| :--- | :--- | :--- | :--- |
| PR #70 `asahouse/offline-readonly-polish` | `c5b95588887ea063c7d96df4aaace02d7d77d698` | OPEN，4/4 checks 全绿，分支冻结 | v0.2.0-m2.3「离线只读完善」：离线期间写操作拒绝而非排队、收敛剩余写入口、只读提示、重连后 snapshotVersion 对账（未合入，等老板决定是否发版） |
| PR #71（Draft）`asahouse/privacy-v10-backend` | `61745311cbe305dc4111bd9687865e756f8cb431` | OPEN/Draft，WIP，未构建/未测/CI 未验证 | 单柜隐私 PKG-06 后端 WIP：`V10__furniture_privacy_and_sharing.sql`（38 行）、`FurnitureVisibilityService`、`ItemMapper.hybridSearch` 5 参 + 可见性 CTE、管理 API（`GET/PUT /furnitures/{id}/shares`）、SSE 过滤、单测/IT 草稿（27 文件 +3018/−117）。**未完成**：构建/单测/IT 未跑、架构师按最终 head 评审未做、前端隐私接入未做、docs 契约可能需按实现回写 |

## 3. 已完成 vs 未完成

### 已完成（已合入 master 或已发布）
- 一期核心闭环与 M1/M2 主线（账号/RBAC/空间编辑/物品生命周期/混合检索/扫描闭环/可用性 issue #41/SSE 断网重连等，详见 `pm/feature-vs-requirements-2026-12-15.md`）。
- 阶段三阶段发版：`v0.2.0-m2.1`、`v0.2.0-m2.2` 正式签名预发布。
- **「搭空间」SpaceBuilder Phase A + Phase B（v0.2.0-m2.2 核心）**：Phase A PRD 53 条 AC/交互规范/HTML 原型（本归档 `prd/`、`design/`）；Phase B 实现（B2 前端 PR #64、B1 后端 PR #63、缺陷修复 PR #67/#68、B3 测试 PR #66、版本递增 PR #65 全部合入并已发布）。
- **二期 16 枚物品 SVG 美术交付**：16 枚 SVG 已交付并归档于 `design/design-assets/icons-v1/`（smartphone/plug/camera/headphones/glasses/watch/umbrella/shopping-bag/footprints/baby/paw-print/spray-can/utensils/cookie/file-text/gift，均 viewBox 24/stroke 1.75/currentColor/≤654B）。**前端尚未接入**（registry 仍 20 键 + 兜底）。
- **单柜隐私 V10 定型**：规范 `architecture/arch-review-space-builder-2026-12-15.md`、`architecture/privacy-v10-contract-check-2026-12-16.md` 与仓库 `docs/06-privacy-visibility-miniform.md`（V10 固定；V9 已被 `V9__space_layout_source.sql` 占用，物品别名顺延 V11）。
- **离线只读完善 PR #70**：代码完成且 4/4 checks 全绿（分支冻结待决）。
- **v0.2.0-m2.2 文档归档**：PR #69 已合入 `c0ea12b`（`docs/qa/22-*` + 证据）。

### 未完成 / 遗留
- **单柜隐私 PKG-06**：后端 WIP 未编译/未验证（PR #71 Draft）；前端可见性设置/共享成员管理/受限柜 UI 未接入；架构师最终 head 复核未做；端侧验收未做；`V10` 虽已定义但未合入。
- **16 枚图标前端接入**：`apps/mobile/src/assets/icons-v1/` 仍 20 枚；`itemIconRegistry` 20 键；37 键标签表/守卫待扩至 36 键；未合入。
- **v0.2.0-m2.3**：未立项合入、未递增 `versionCode 4` / `0.2.0-m2.3`、未发版；`versionCode 3` 仍为当前。
- **离线只读完善**：PR #70 未合入（等决定是否发版）。
- **PRD 其它未排期项**：REQ-14（别名/备注+向量, V11）、REQ-15（语音寻物）、REQ-17（冰箱/置物架/叠放箱 3 模板）、REQ-18（SQLite 离线持久化）、REQ-19（未放回提醒/条码）、REQ-20（二维码贴纸）、REQ-21（二期 AI 管家 Agent）、REQ-22（iOS）。
- **下一里程碑**：阶段四「扫空间」（M3 拍照估算 / M4 真 3D 扫描）未开始；Phase A 仅预留 `LayoutDraft`/`layoutSource` 同构契约。
- **测试工具链债**：`tests/e2e-android` tsc 报错（Item 57）；历史 golden 时序残留 issue #35；issue #10/#24 等旧遗留项。

### 已知风险 / 注意
- PR #71（隐私 WIP）**未通过任何编译/测试**，不可直接合入；若恢复工作须先构建+单测+IT+架构师评审，并补齐前端接入。
- PR #70 已全绿但未在最终 master 合入；若恢复需按当时 master rebase 重跑全套 CI（含 golden 24/24 与端侧）。
- 本地 `artifacts/b4-release-snapshot` 与 bot home 进度日志未纳入仓库；旧基线 `a85997f` 的 APK/证据已作废（E0-A 修复前）。
- 归档中的旧版 PRD/评审文档含历史链接/旧迁移号上下文，以仓库 `docs/06` 与最新 `master` 为准。

## 4. 归档目录说明

| 目录 | 来源角色 | 内容 |
| :--- | :--- | :--- |
| `prd/` | 需求分析师（3d-2） | 竞品调研、MVP PRD v1.1、UI/UX 视觉诉求、搭空间 Phase A PRD（53 AC） |
| `design/` | 美术设计师（3d-5） | 设计系统/tokens、36 图标规范、3D 参数化/空态/色调规范、issue #41 可用性规范、搭空间交互规范、HTML 可交互原型、`design-assets/`（icons-v1 36 SVG + android/illustrations 资产） |
| `architecture/` | 资深架构师（3d-3） | 架构优化任务、UI/3D 资产集成规范、生产 NFR、DevOps 路线、搭空间架构评审、隐私 V10 契约核对 |
| `qa/` | 资深测试工程师（3d-4） | 测试用例矩阵/自动化/UIUX 模拟计划/文档模板、阶段遗留与复验记录、搭空间测试方案、B4 release 验收摘要（正式报告已在仓库 `docs/qa/`） |
| `dev/` | 资深软件开发工程师（3d-6） | 阶段三 M2 实施拆解与环境避坑手册、搭空间开发计划与预审 |
| `pm/` | 项目经理（3d） | PM 台账/角色与路由、阶段发版硬规/Release Notes 终稿、M2 覆盖与功能需求对比、工程控制与迁移号裁定、主包拆分/缺陷断言沉淀等 |

> 归档内容为各 bot home `memory/` 中 Markdown/JSON/HTML/SVG 交付物快照（不含进度日志/临时文件/密钥；已扫描无口令/私钥/真实密钥）。
