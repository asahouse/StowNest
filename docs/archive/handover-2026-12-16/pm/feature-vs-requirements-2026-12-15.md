# StowNest 已实现功能 vs 起初需求对比（2026-12-15）

> 基线：`origin/master` `71ed2435285edaa243c9ef982681156bb35bb59b`（= `v0.2.0-m2.1` 预发布版本，GitHub Release 已发）
> 需求来源：`3d-2/memory/stownest-mvp-prd-2026-12-09.md`（PRD v1.1，`REQ-01~22` + `DEC-02~05`）、`3d/memory/m2-coverage-2026-12-10.md`（PKG-01~09 覆盖清单）、issue #41 可用性规范、README 4 项交互基线
> 核实方式：逐项 `git grep` / `git ls-tree` origin/master 实际源码与迁移（不只看 issue/PR 标题）

## 1. 结论

- 一期 MVP 的骨架与主要 P0 功能面已上线：账号体系、跨家庭 RBAC、空间编辑、物品生命周期、混合检索、扫描闭环（mock AI）、可用性/适配、Android 签名包与发布。
- 未收口（M2 剩余）：单柜隐私（REQ-16，仅定型）、16 枚扩展图标（REQ-09 部分）、冷启动单柜引导（REQ-03）、拍照链路真实上传/隐私开关（REQ-06 部分）、离线持久化（REQ-18）、Bottom Sheet 跟手弹簧（REQ-10 部分）、聚合临期提醒（REQ-11 部分）、OpenAPI 代码生成（REQ-13 部分）。
- 未开始：REQ-14/15/17/19（P1）、REQ-20/21/22（P2）。

## 2. 需求对比总表

| 需求 | 状态 | 事实依据 / 缺口 |
| :--- | :---: | :--- |
| REQ-01 账号与安全 | 吻合 | `AuthPanel.vue`、`AuthController` login/register/logout/password change/forgot/reset（`V5`）、Argon2id、登录限流；demo 自动登录仅 DEV/`VITE_USE_MOCK` |
| REQ-02 跨家庭协同 | 吻合 | `HouseholdManageSheet.vue` + `HouseholdController`：建/切屋企、邀请（选角色/复制/撤销）、成员列表/改角色/移除、退出/转让/解散（`V6`、PR #1） |
| REQ-03 60 秒单柜冷启动引导 | **未实现** | 前端无 onboarding/向导（grep `单柜/onboard/wizard` 0 命中） |
| REQ-04 3D 空间编辑 | 吻合 | `SpaceController` 房间 CRUD/reorder、家具 CRUD、`SpaceEditSheet.vue` 拖拽吸附 + 90° 旋转；`SpaceViewportEngine` 支持 `rotationY`（PR #40，`docs/qa/13-*`） |
| REQ-05 储物格管理 | 吻合 | `SpaceController` compartments POST/PATCH/DELETE + reorder；`SpaceEditSheet` 增删改/重排（嵌套 `parentId` 仅数据模型默认 null，UI 未做嵌套子盒） |
| REQ-06 AI 识物闭环 | **部分** | 已做：拍照预览、候选 `icon/quantity` 落库、bbox 展示、`/items/batch` 批量入库、429（分/日）与 503 文案、AI 余量。缺：客户端压缩 + `/media/presign` 直传（`scanPhotoWithAi` 只传 `compartmentId + hintText`，图片未上传，后端 `STOWNEST_AI_MODE=mock`）；bbox 仅展示不可编辑；候选单选非多选勾选；无「仅识别不留存原图」开关 |
| REQ-07 物品生命周期 | 吻合 | `ItemController` PATCH/DELETE/move/batch、`expectedVersion` 乐观锁 409；`ItemLifecycleSheet.vue`（PR #42，`docs/qa/14-*`） |
| REQ-08 混合寻物 | 吻合 | `useSpaceStore` 调 `/items/search`（hybrid RRF/HNSW，PR-A2）+ 离线回退本地过滤；`SearchPanel.vue` |
| REQ-09 视觉规范修正 | **部分** | 过期文案「已过期 N 天/今日到期/余 N 天」已改；图标 20/36 枚 SVG + `package` 兜底 + 37 键中文标签（`constants/itemIconRegistry.ts`）；16 枚扩展图标 issue #5 未交付 |
| REQ-10 移动端物理交互 | **部分** | 已做：键盘/安全区避让（PR #49）、3D 双指捏合缩放、返回键路由栈（`backGuard.ts`，PR #54）。缺：Bottom Sheet 仍是三挡阈值切换（`BottomSheetPanel.vue` `touchStartY/touchEnd`），未做连续跟手弹簧阻尼与滚动仲裁 |
| REQ-11 效期本地提醒 | **部分** | `nativeBridge.scheduleExpiryReminder` 已改为真实 `LocalNotifications` 每日 09:00 重复 + 通知权限提示；缺 30/7/1/当天聚合为一条摘要、缺「提醒设置」总开关；仅在入库 `<=30 天` 时排程 |
| REQ-12 异常与权限兜底 | 基本吻合 | 断网横幅/重连/snapshot 对账（PR #33）、409/429/503 文案、WebGL context lost 恢复 + 降级提示、VIEWER 只读收敛、空态插图、401 登录态 |
| REQ-13 工程基线化 | **部分** | 主包拆分（PR #46，main chunk 151 587 B / 门禁 225 280）、Android Gradle 构建/签名已做；OpenAPI→TS 代码生成未做（无 `openapi-typescript`，DTO 手写，issue #8） |
| REQ-14 别名/备注 + 向量 | **未实现** | 无 V9/V10 迁移（最新 `V8__item_batch_id.sql`），无 alias/note 字段 |
| REQ-15 语音寻物 | **未实现** | grep 0 命中 |
| REQ-16 单柜隐私 | **仅定型** | `docs/06-privacy-visibility-miniform.md` + 契约 §5.1（PR #28）；服务端 grep `RESTRICTED/visibility` 0 命中，无迁移 |
| REQ-17 三款新家具模板 | **未实现** | `spaceLayout.ts` 仅 6 款原模板（无 fridge / shelf / storage_box） |
| REQ-18 离线持久化升级 | **未实现/部分** | 无 SQLite/IndexedDB；仅内存快照 + 断网横幅只读 + 恢复重连对账 |
| REQ-19 未放回提醒 + 条码 | **未实现** | grep 0 命中 |
| REQ-20 二维码贴纸 | **未实现** | P2 |
| REQ-21 二期 AI 管家 | **未实现（隔离已就绪）** | `stownest-ai-spi` `StewardAgentPort` + Mock 适配器，UI 未暴露 |
| REQ-22 iOS | **未开始** | 仅 Capacitor 工程可复用 |

## 3. 决策与工程基线

| 项 | 状态 | 说明 |
| :--- | :---: | :--- |
| DEC-02 限流框架（10/分、100/日） | 吻合 | `RedisRateLimitService`、`GET /ai/quota`、429 区分文案 |
| DEC-03 Argon2id + 手机号/用户名 | 吻合 | `V3`、`AuthDomainService`、SmsCodePort 预留位 |
| DEC-04 Android 10+ / 签名内测 APK | 吻合 | minSdk 29；`v0.2.0-m2.1` 签名 Release APK（4 277 053 B）已发 GitHub Release；层 1 闸门实测通过 |
| DEC-05 全自建 Compose + RustFS | 吻合 | `deploy/docker-compose.prod.yml`、`docker-compose.monitoring.yml`、DR 演练（M1） |
| 全栈可观测性 | 吻合 | SkyWalking + Prometheus + Grafana + 3D RUM，6 监控容器 |
| 4 项交互基线 | 吻合 | 启动页等轴测开屏、左侧竖排阻尼条（聚焦反色返回）、默认收起搜索栏 + `!` 浮层、三段 Bottom Sheet |
| issue #41 可用性（A/B/C/D 组） | 吻合 | PR #44/#45/#47/#48/#49/#60/#61（浮层互斥、09d 首屏、5×3 分辨率×字号、键盘安全区、Pin 抽稀、确认层键盘不变式） |
| CI 与测试基线 | 吻合 | 4 workflows + 6 静态守卫；后端单测/IT、Vitest 210、Playwright 375 + golden 18/18 |
| PKG-09 Android 外壳与端侧验收 | 吻合 | PR #12/#16/#20，端侧 E2E `tests/e2e-android/` |
| PKG-06 单柜隐私实现 | 未实现 | issue #6 仍 open，V9 未落地 |
| PKG-05 16 枚图标 | 未实现 | issue #5 仍 open（blocked 等美术） |
| PKG-07 OpenAPI→TS | 未实现 | issue #8 仍 open |

## 4. 视角：与「起初需求」偏离/变化的地方

- 「一期 MVP」原定的 22 条 REQ 中，P0 的账号/协同/空间编辑/物品生命周期/混合寻物/异常与权限兜底/可用性基本落地；**P0 里真正没做完的是 REQ-03（冷启动引导）、REQ-06 的真实图片直传与隐私开关、REQ-09 的 36 图标、REQ-10 的跟手弹簧、REQ-11 的聚合提醒**。
- 原本列为 P1 的 **REQ-16 单柜隐私** 被 M2 功能覆盖清单提为 P0 收口项，但只完成了定型；是 M2 最大功能缺口。
- 原本「AI 供应商未定」的 DEC-02 导致扫描闭环停留在 mock AI 链路（功能面可跑通，真实视觉识别未接入，符合 M0「识别精度不进 M2 门槛」口径）。
- 阶段三中途引入的 issue #41（多分辨率/字号/浮层/键盘适配）不在最初 PRD 里，是项目负责人后来追加的 P0 可用性要求，已全部收口并超出原 PRD 范围。
- 阶段二 PR-A2 的架构加固（RRF/HNSW/异步 embedding/孤儿图 GC/限流/生产编排）也超出 PRD 原始条目，但属于 ARCH 路线图范围并已完成。

## 5. 证据索引

- PRD：`C:\Users\Benjamin\.orca\bots\3d-2\memory\stownest-mvp-prd-2026-12-09.md`
- M2 覆盖清单：`C:\Users\Benjamin\.orca\bots\3d\memory\m2-coverage-2026-12-10.md`
- 验收报告：`docs/qa/04~20`（`13-pkg03`、`14-pkg04`、`15-a-group`、`16-09d`、`17-c-group`、`18-b-group`、`19-d-group`、`20-item82`）
- 发布版本：https://github.com/asahouse/StowNest/releases/tag/v0.2.0-m2.1
