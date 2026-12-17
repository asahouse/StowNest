# 交接文档索引（Handover）

> 本目录存放**面向接手人**的交接与现状对照文档。与 `docs/archive/handover-2026-12-16/`（各角色历史交付快照）分工不同：
> **归档目录 = 历史快照，不作现状规格；本目录 = 当前基线、现状对照与后续排期。**

## 1. 当前基线（2026-12-16 17:00 实测）

| 项 | 值 |
| :--- | :--- |
| `origin/master` | `35c329e`（PR #72 项目状态快照 + PR #73 归档已合入；业务代码与 `f39ce68` 相同） |
| 最新 Release | `v0.2.0-m2.2`（Pre-release，target `f39ce68`），`versionCode 3` / `0.2.0-m2.2` |
| 在途 PR | [#70](https://github.com/asahouse/StowNest/pull/70) 离线只读（4/4 checks 绿，可合）；[#71](https://github.com/asahouse/StowNest/pull/71) 隐私 V10（Draft，仅 integration 红：唯一失败用例 `FlywayHnswEmbeddingIT#annQueryPlanWithViewerVisibilityUsesHnswIndex`，根因见下方分析文档 §5） |
| 下一版本 | `v0.2.0-m2.3`，`versionCode` 从 **4** 起，沿用同一 release keystore |
| 开放 issue | 20 个（PKG-06 / PKG-05 / #8 契约生成 / #2 生产编排 / #17 / #41(P0) 等） |

## 2. 本目录文档

| 文档 | 内容 |
| :--- | :--- |
| [2026-12-16-takeover-analysis.md](./2026-12-16-takeover-analysis.md) | 接手全量分析：基线与 worktree 布局、架构心智模型与硬不变量、领域真伪边界、**PR #71 红灯根因与经实测验证的修复方案**、两个高风险数据缺陷、P0~P6 后续排期 |

## 3. 文档 ↔ 实现 现状对照（重要）

主干文档里**有接口表但代码尚未实现**的条目，照抄会写出不存在的功能。以 Controller / Service / Migration / 测试为准。

| 文档条目 | 文档位置 | 实际状态（`origin/master` @ `35c329e`） |
| :--- | :--- | :--- |
| `GET /households/{id}/furnitures/{fid}/shares` | `docs/04-api-contract.md` | **未实现**（表中已标 PKG-06 定型）；实现见 PR #71 分支 `asahouse/privacy-v10-backend` |
| `PUT /households/{id}/furnitures/{fid}/shares` | `docs/04-api-contract.md` | **未实现**，同上 |
| `GET /households/{id}/items/{itemId}` | `docs/04-api-contract.md` | **未实现**；`ItemController` 当前只有 `GET /`、`GET /search`、`PUT /{itemId}`、`PUT /{itemId}/photo`、`DELETE /{itemId}`、`POST /{itemId}/move`、`POST /batch`、`POST /{itemId}/take`、`POST /{itemId}/return` |
| `furnitures.visibility` / `furniture_shared_members` / `created_by` | `docs/03-database-and-rbac.md`、`docs/06` | **主干无 V10 迁移**；`V10__furniture_privacy_and_sharing.sql` 只在 PR #71 分支 |
| 本笔仅定型，不落业务源码与迁移实体 | `docs/06-privacy-visibility-miniform.md` 状态行 | 定型阶段属实；PR #71 落地后该行需同步更新（**改它会与 PR #71 冲突，请等 PR #71 合入后一并改**） |
| 阶段 0（当前） | `docs/01-architecture.md` 分期演进路线 | 阶段标记陈旧，实际已到阶段三收口 / 准备 m2.3；已在本次交接中修正 |
| 二期 16 枚物品图标 | `docs/archive/.../design-assets/icons-v1/`（36 枚） | 资产已归档但**未接入前端**：`apps/mobile/src/assets/icons-v1/` 仍 20 枚，`itemIconRegistry` 仍 20 键 |
| AI 拍照识别 / 语义检索 | 全仓 | **全链路 Mock**：`STOWNEST_AI_MODE` 不驱动真实 provider，勿对外承诺真实识别 |

## 4. 读文档的正确顺序

1. `docs/project-status-2026-12-16.md`（PO 决策与收缩快照，含 v0.2.0-m2.3 范围）
2. 本目录的接手分析
3. `docs/01`~`docs/06`（契约，**注意第 3 节的漂移**）
4. `docs/qa/22-v0.2.0-m2.2-release-layer1-layer2-verify-report.md`（最近一次发版验收）
5. `docs/archive/handover-2026-12-16/README.md`（历史交付物索引，**仅作索引，不作现状规格**）

## 5. 接手工作规范（沿用团队既有规矩）

- 一个任务一个 worktree，分支 `asahouse/<主题>`，基于 `origin/master`。
- 主 checkout `C:/Users/Benjamin/orca/projects/StowNest` 仅作基线镜像，不在脏 worktree 上开工。
- PR 必须 CI 全绿且按 head SHA 合入；**不许放宽断言/容差、不许删测试迁就实现**。
- 端侧验收必须跑 Android 模拟器并归档 APK 与证据；每阶段收口必须发 Release（签名 APK + SHA256SUMS + 中文说明）。
- Flyway 编号不回头补号；`V2` 只在 `db/devdata/`；V10=隐私、V11=物品别名。
