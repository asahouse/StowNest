# StowNest（屋企 3D 收纳）七人团队（PO + 六角色）里程碑、依赖、风险台账与 M1 全量收口、阶段二执行看板

> 编制角色：`屋企3D收纳-项目经理`（PM）  
> 统筹汇报对象：`屋企3D收纳-PO` / 项目负责人  
> 台账版本：v10.0（M1 全里程碑准出 DONE · 阶段三待拍板版）  
> 更新基准时间：2026-12-10 01:20 -08:00  
> 本版变更：**M1 阶段二全绿闭环，M1 整体准出通过（Go）**。本地 `master` 最终 HEAD **`eb088c75cce7aed4c01783b1ff55025fe28670a6`**（工作区干净、未 push），合入链 `487d10f → f7ae0db → eb088c7`；门禁实测：前端 39/39、后端 63/63 + Testcontainers 11/11 IT、Playwright 75 passed + 18 张 Golden 零回退、SSE ERROR=0、`/error` 与完成态 `UNKNOWN` 双消零、`down -v` + Flyway V1→V4 零冲突、`pg-restore-verify` 演练 PASS；验收报告 `docs/qa/05-stage2-pr-a2-acceptance-report.md`；**M1 准出报告已出具**：`memory/m1-exit-report-2026-12-10.md`；`R-11`/`R-13`/`R-14`/`R-18`/`R-20` 关闭；PO Item #21 `Done`，阶段三决策项 PO Item #29 已建（`Needs you`）  
> 上一版要点：阶段二研发已**无冲突全部合入本地 `master`（`f7ae0db`，工作区干净、未 push）**：团队扩编为 **PO + 六角色**，新增 `屋企3D收纳-资深软件开发工程师`（Pi + Deepseek 4.1 flash，`bot:56e0f667-…`，主目录 `3d-6`）承接核心业务编码与环境部署落地、分担 Antigravity 额度；其入组任务为纯只读导入 `master 7f1886a` 并输出《阶段三（M2）工程实施拆解与环境部署避坑手册》，与架构师阶段二（架构 Item #23）零冲突；其余内容继承 v7.0  
> 基线与评审来源：  
> - 技术摸底基线：`C:\Users\Benjamin\.orca\bots\3d-bot\memory\stownest-baseline-2026-12-09.md`  
> - PO M0 综合评审裁定：`C:\Users\Benjamin\.orca\bots\3d-bot\memory\m0-synthesis-2026-12-09.md`  
> 目标仓库：`C:\Users\Benjamin\orca\projects\StowNest`（Orca repoId: `786c26cd-ddfb-451b-aafe-f6afdb210e0e`，分支 `master`）

---

## 1. 基线快照与全队六角色实时盘点

### 1.1 Wave 0 / Wave 1 收口基线与本地环境现状
- **Wave 0 基准（DONE）**：`master` 基线起点 `da2b380db2ef1ce7e827fc597246259687659c3b`（5 个原子 Commit，`112` 跟踪文件，PO Item #1 `Done`）。
- **Wave 1 收口（DONE）**：四泳道全部在各自独立分支/交付路径完成本地开发与验证（详见 1.2 与第 4 章），PO Item #12 已正式关闭（`Done`）。
- **Wave 2 全绿闭环（DONE，2026-12-09 23:16 复核）**：PO Item #17 已关闭（`Done`）。本地 `master` 最终 HEAD **`7f1886aecc4b15021bc494c77116ece9d53b5356`**，工作区干净（`git status --porcelain` 空），**未 `git push`、未开外部 PR**。合入链：`218cbbf` lane-a-backend → `4f428d3` lane-b-frontend → `7901512` lane-c-qa-foundation → `ce0a020`/`6a3159b`/`df24706`（2B 转绿 + E2E/Golden）→ **`d749cd4` 合入 `asahouse/wave2b-qa-green`** → **`7f1886a`** 补实验收报告 SHA 与 `STOWNEST_LOGIN_IP_LIMIT=400` 文档约定。
- **Wave 2 全绿验收基线（逐项已核）**：
  - 前端 `apps/mobile`：`pnpm type-check` / `pnpm build` 0 error，`vitest` **5 files / 37/37 passed**（原 10 项 `it.fails` 守卫归零）；
  - 后端 `apps/server`：`.\mvnw.cmd test` **7 模块 42/42 passed**（原 8 项 `expected-red-baseline` 归零）；
  - 活体全栈：`docker compose -p stownest down -v` 重建后 5/5 接口冒烟通过、Playwright **50 passed / 0 failed / 15 skipped**（skip 为非 Golden 视口的既定视觉门禁分流）、归档 **9 态 × 2 视口 = 18 张** Golden Screenshots（`maxDiffPixelRatio: 0.015` 比对通过）；
  - 性能：k6 `ai-ratelimit-verify` **21/21 checks**；`hybrid-search-load`（5k 种子、20→50→100 VU）**P95 38.6ms / P99 52.14ms、0.00% 错误**（远优于 P95 `<250ms` 门禁）；
  - 验收归档：`docs/qa/04-wave2b-acceptance-report.md`（含 `02-automation-e2e-plan.md` 同步更新）。
- **工作区现状（2026-12-09 23:50 复核，已收敛）**：`git worktree list` **仅剩 `C:/Users/Benjamin/orca/projects/StowNest`（`master @ 7f1886a`）**；`git branch -a` 仅 `master`，`asahouse/wave2b-qa-green` 分支与 `workspaces/StowNest/wave2b-qa-green` 工作区已由 `资深测试工程师` 彻底移除；`git status` 无输出。
- **阶段二启动状态（2026-12-09 23:50）**：项目负责人已批复两项决策（QA Item #20「纳入 `PR-A2` 一并修复」e132；PO Item #21「按计划启动阶段二并一并修复两项缺陷」e137）；PO 已发 `msg_0b38ef443233` 单线派发 `资深架构师`，实测其会话（antigravity，`orca_session_id:c0e07574-9818-4cb8-a190-80c0fa437711`）**正在工作**，尚未在其 Item 上新建条目；测试侧 Item #20 置 `Waiting`（等 `PR-A2` 合入）。
- **阶段二研发交付状态（2026-12-10 00:40 已核）**：本地 `master` HEAD **`f7ae0db7d722eea523c248b0856f250c49a2b120`**，`git status` 无输出、未 push。合入链：`8753e78`（V4/RRF/HNSW/异步 Embedding）→ `36d3186`（私有预签名 + 三段式孤儿图 GC）→ `863d3a7`（DEC-05 编排与 CI）→ `487d10f`（架构师阶段二合并）→ `7d02f9d`（P1 换图误标 `DELETED` 修复）→ `f7ae0db`（合并该修复）。已核在库：`V4__search_hnsw_and_media_assets.sql`（含 hnsw）、`MediaController` 预签名、`MediaOrphanGcJob`、`deploy/docker-compose.prod.yml` + `monitoring.yml` + `nginx|postgres|redis`、`.github/workflows/ci-e2e-security.yml` 内含 `STOWNEST_LOGIN_IP_LIMIT`。复验数据（PO/worker 报告，PM 未重跑）：前端 38/38、后端 7 模块 63/63（含 `AiSpiIsolationTest` / `ArchitectureBoundaryTest`）。
- **验收关口与工作区（2026-12-10 00:40）**：QA Item #20 已由 PO 派发全量验收（`msg_7c62d20143db`）；`git worktree list` 为 `projects/StowNest`（`master @ f7ae0db`）+ `workspaces/StowNest/asahouse-stage2-pr-a2-prod @ 863d3a7`（空闲，待闭环后清理）；`betta` 工作区已通知清理。
- **M1 最终闭环（2026-12-10 01:20 已核）**：`master` HEAD **`eb088c75cce7aed4c01783b1ff55025fe28670a6`**，`git status --short` 空、未 push；合入链补 `e0d3658`（守卫翻转）→ `b4f62ce`（Testcontainers IT）→ `b44b791`（PR-A2 验收报告）→ `eb088c7`（合并 `stage2-qa-verify`）。门禁：前端 **39/39**、后端 **63/63** + IT **11/11**、Playwright **75 passed** + 18 张 Golden 零回退、SSE ERROR=0、`/error`/`UNKNOWN` 双消零、`down -v` + Flyway V1→V4 零冲突、`pg-restore-verify` PASS；归档 `docs/qa/05-stage2-pr-a2-acceptance-report.md`。**M1 准出报告**：`memory/m1-exit-report-2026-12-10.md`。
- **工作区终态（2026-12-10 01:20 独立复核）**：`git worktree list` 仅 `C:/Users/Benjamin/orca/projects/StowNest`（`master @ eb088c7`）；`git branch -a` 仅 `master`；`workspaces/StowNest/` 目录已空 —— PO 原判「`asahouse-stage2-pr-a2-prod` 仍空闲残留」与实际不符，**该工作区与分支均已不存在，`R-20` 可直接关闭**。
- **团队编制（2026-12-10 00:10）**：**PO + 六角色 = 7 个 bot**。新增 `屋企3D收纳-资深软件开发工程师`（`bot:56e0f667-b92e-43f1-b8c6-6a1b6f327109`，`Pi` + `Deepseek 4.1 flash`，主目录 `C:\Users\Benjamin\.orca\bots\3d-6`）已于 `orca bot list` 核实存在，尚未建 Item；分工为协助架构师承担核心业务编码细节、开发技巧优化与环境部署落地，**目的是把编码落地量从 Antigravity 侧移到 Pi 侧以保护额度**（`R-12` 的缓解手段）。
- **阶段二/三衔接现状（零冲突）**：架构师阶段二归 PO Item #21 + 架构 **Item #23**（`In progress`，1 worker）；新角色入组任务（PO `msg_ad2024347b70`）为**纯只读**导入 `master 7f1886a` 与团队规范，产出 `3d-6/memory/stage3-m2-impl-blueprint.md`（《阶段三（M2）工程实施拆解与环境部署避坑手册》），**严禁触碰代码与工作区**；两份工作目录、分支与交付物均不重叠。待阶段二交付后由 PO 正式拉通二者协作。
- **本机工具链现状**：Windows 环境；`JAVA_HOME=C:\Program Files\Microsoft\jdk-25.0.1.8-hotspot\`（目标 Java 21）；Lane A `PR-A0` 已补齐 Maven Wrapper `3.9.9`（`./mvnw.cmd`）；Node `v24.12.0`、pnpm `11.28.5`、Docker `29.9.3`；**`ANDROID_HOME` 仍未配置**。
- **Orca 连接器现状**：GitHub（`gh`）与 Linear（`orca linear`）已登录未配事件唤醒；Slack 与 Google 未连接。

### 1.2 全队七人（PO + 六角色）M1 收口 / 阶段二推进实时盘点表（核验时间：2026-12-10 00:10 -08:00）

| 角色 / 代理 | Orca Bot ID / 工作区 | Orca Item 全集与实时状态 | 泳道与执行实态（2026-12-09 23:50） |
| :--- | :--- | :--- | :--- |
| **屋企3D收纳-PO** | `bot:6332d077-d5b7-4869-851a-971accbe3b89`<br>`C:\Users\Benjamin\.orca\bots\3d-bot` | **Item #1 / #6 / #12 / #17 / #21**（`Done`）<br>**Item #29**（`Needs you`）：推进阶段三（M2 / PR-A3） | `idle`（等负责人对阶段三拍板）；阶段二已全绿闭环（3 workers），已建阶段三决策项 |
| **屋企3D收纳-项目经理** | `bot:cdeb1f61-d9bb-4b0c-890e-510c60e754e2`<br>`C:\Users\Benjamin\.orca\bots\3d` | **Item #2 / #7 / #9 / #16 / #18 / #22 / #24**（`Done`） | `working`；已升级台账至 v10.0、出具 M1 准出报告并回报 PO；**本轮未唤醒任何其他角色** |
| **屋企3D收纳-需求分析师** | `bot:71552f26-2637-44c1-b15a-10c8ab626720`<br>`C:\Users\Benjamin\.orca\bots\3d-2` | **Item #4**（`Done`, v3）：竞品、PRD 与 UI/UX 视觉诉求（v1.1） | `idle`；M0/v1.1 需求基准已冻结 |
| **屋企3D收纳-资深架构师** | `bot:bd34cc10-a85b-4663-96a0-8cd7095120e4`<br>`C:\Users\Benjamin\.orca\bots\3d-3` | **Item #5 / #10**（`Done`）<br>**Item #14**（`Done`, v5，**Lane A**）：`asahouse/lane-a-backend`（`b9115b6` PR-A0 → `1e3f577` PR-A1，已合入 `master`）<br>**Item #15**（`Done`, v6，**Lane B**）：`asahouse/lane-b-frontend @ 4d575c0`（已合入 `master`）<br>**Item #23**（`Done`）：阶段二 PR-A2 架构深化、`QA-BUG-020/021` 修复与 `DEC-05` 生产编排 | **`DONE`（阶段二研发交付）**：4 提交已合入 `master`（`487d10f`）；工作区 `asahouse-stage2-pr-a2-prod` 空闲，待阶段二闭环后清理 |<br>1. Lane A：48 文件，Maven Wrapper `3.9.9`，`V2` 迁至 `db/devdata/` + `docs/dev-db-migration-note.md` + `V3__security_and_auth_hardening.sql`，7 模块 **`26/26` 单测全绿**；<br>2. Lane B：接入 Lane D 资产、修复 3D/UIUX 急修、补 6 组件 `data-testid`、Vite `manualChunks` 主包压降至 `133.10 kB`（gzip `41.23 kB`），`pnpm type-check` 0 错 & `pnpm build` 通过 |
| **屋企3D收纳-资深测试工程师** | `bot:8196f7f3-5e51-462b-929a-a64e3c7b72b2`<br>`C:\Users\Benjamin\.orca\bots\3d-4` | **Item #3 / #8 / #13 / #19 / #20**（`Done`）<br>**Item #28**（`Waiting`）：把 CI 跑 IT 与 Jackson 契约并入 PR-A3 | **`DONE`（M1 全量验收收口）**：阶段二验收 3 提交（`e0d3658`/`b4f62ce`/`b44b791`）已合入 `eb088c7`；`stage2-qa-verify` 工作区已清理；残留登记 `3d-4/memory/05-stage2-residuals.md` |
| **屋企3D收纳-美术设计师** | `bot:948dd6f4-b7ec-4bc6-a025-a101d04e3ef3`<br>`C:\Users\Benjamin\.orca\bots\3d-5` | **Item #11**（`Done`, v4，**Lane D**）：UI/UX 视觉系统、20 首批 SVG、Android/状态 SVG 与 `THREE.NoToneMapping` 规范 | **`DONE`（Wave 1 收口）**：`design-tokens.json`、`01~06` 号规范、20 枚物品 SVG、5 枚 Android SVG、8 枚状态 SVG 与 `THREE.NoToneMapping` 冻结规范全部就绪并已被 Lane B 接入 |
| **屋企3D收纳-资深软件开发工程师**（新增 2026-12-10） | `bot:56e0f667-b92e-43f1-b8c6-6a1b6f327109`（`Pi` + `Deepseek 4.1 flash`）<br>`C:\Users\Benjamin\.orca\bots\3d-6` | **Item #25 / #26**（`Done`）<br>**Item #27**（`Planned`）：M2 批量入库 `confirmAndBindToItem` 重名 `object_key` 冲突防护 | **`DONE`（首战交付）**：0 Antigravity 额度完成 P1 修复（`7d02f9d`）与 M2 拆解手册；阶段三 PO 建议由其 `Pi` 单线起跑（Item #29） |
| **Wave 2 集成 / 2B 收口 worker**（归属 PO Item #17，已收尾） | `dispatch:ctx_468dd16b84d8`（`task_c46198a5acf9`）等 2 workers<br>`C:\Users\Benjamin\orca\projects\StowNest` (`master`) | 关联 PO **Item #17**（`Done`） | **`DONE`**：lane-a → lane-b → lane-c → wave2b-qa-green 顺序本地合入 `master`（不 push），全绿基线见 §1.1；`orca bot work list` 已无我方在跑的 worker；`wave2b-qa-green` 工作区/分支已清理 |

> **工具实测纠偏记录**：`orca bot item list --everyone` 在当前 Orca CLI 版本下仅返回当前 bot 自身 Item；全队进度采集必须逐角色执行 `orca bot item list --bot "<角色名>" --all` + `orca bot item show <n>`。

---

## 2. 项目硬约束、强制红线与 PO/负责人既定裁定

### 2.1 项目负责人已锁定硬约束（全周期严禁偏离）
1. **平台边界**：仅做**独立 Android App**（后续扩展 **iOS App**）+ **独立后端**，前后端分离；严禁规划或引入非独立 App 端技术路线。
2. **前端技术栈**：`Capacitor 9.1.1 + Vue 3.5.47 + TypeScript ~5.8.3 + Tailwind CSS 4.3.5 + Pinia 4.1.0 + Three.js 0.187.0 + Vite 8.4.2`。
3. **后端技术栈**：`Java 21` 目标字节码 + `Spring Boot 4.1.3` + `MyBatis-Plus 3.5.19` + `PostgreSQL 17 (pgvector + pg_trgm)` + `Redis 7` + `Flyway`。
4. **AI 架构隔离**：选用 **`AgentScope Java 2.0.5`**，仅由独立模块 `stownest-ai-agentscope` 引入，通过纯 Java 21 零外部依赖的 `stownest-ai-spi` 与核心业务/Spring Boot 4/Jackson 3 隔离；禁用 Spring AI。
5. **产品视觉与 4 项交互基线**：沿用日式原木风比例模型（暖白墙地 `#F3F1EC/#F0ECE4`、原木柜体 `#D4B284`、赤陶高亮 `#D46B43`、效期琥珀 `#D99B26`）及 4 项既定交互（等轴测原木开屏与重播、左侧无箭头竖排贴边房间阻尼条及聚焦反色返回态、顶部默认收起搜索栏、右上角 `!` 警报浮层）。
6. **多家庭交叉成员权限模型**：同一账号可属多个家庭并担任不同角色（`VIEWER:10 / MEMBER:20 / ADMIN:30 / OWNER:40`）；Sa-Token 仅管登录态与设备会话，严禁在 Session 存 `currentHouseholdId`；所有屋企接口显式传 `householdId` + `@RequireHouseholdRole` AOP + Redis 缓存校验。
7. **分期隔离与全栈监控**：一期「3D 空间 + AI 拍照识物 + 语义寻物」，二期「屋企 AI 收纳管家 Agent」模块隔离；全栈保持 SkyWalking + Prometheus + Grafana + Postgres/Redis/S3 探针 + 前端 3D RUM 可视化监控。

### 2.2 强制红线（持续生效，违者阻断）

#### 2.2.1 【项目负责人长期红线 — Antigravity 订阅额度保护】
- **触发即停，严禁重试**：在执行任务或派生 worker 过程中，**一旦遇到 Antigravity 订阅额度 / `usage limit` 用完，立即停止本角色及下属 worker 的推进（严禁盲目重试或自动续跑）**。
- **第一时间上报审核**：立即向 `屋企3D收纳-PO` 上报；由 PO 统一暂停全队并向项目负责人发起「请求继续」审核，获明确确认后再恢复工程。

#### 2.2.2 仓库与分支纪律
- **严禁直接 `git push` 或开外部 PR**：Wave 2 监督集成 worker 仅在本地 `master` 完成合入与复验。
- **职责隔离红线**：测试 Lane C 保持零业务源码修改，Wave 2B 复验中如需修复新暴露的代码缺陷需交还架构师。

### 2.3 PO 内部裁定与 M0 项目负责人最终定调汇总
- **PO 内部裁定**：`QA-BUG-001`（P0）与 `QA-BUG-002/003`（P1）并入 M1；一期纯参数化 3D（零 `.glb`）+ `THREE.NoToneMapping`；36 键图标（首批 20 键）；并发拿走返 `409 CONFLICT`；`VIEWER` 前端隐藏/置灰且后端 `403`；已过期正数红标「已过期 N 天」；k6 SLA 混合检索 P95 `<250ms`、SSE P95 `<500ms`。
- **M0 战略定调（Item #1 / #6 已关闭）**：`DEC-01`（直接建 `master` 首个基线）、`ORG-01`（美术已创建并交付 Item #11）、`DEC-02`（AI 限流 `10次/分、100次/日`，稍后定供应商）、`DEC-03`（`手机号/用户名 + Argon2id 密码（预留短信位）`）、`DEC-04`（`Android 10 (API 29)+，先发签名内测 APK`）、`DEC-05`（**`全自建 Docker Compose（含 RustFS）`**）。

---

## 3. 里程碑路线图（M0–M4）与 M1 / M3 强制门禁

### 3.1 里程碑总览（M0–M4）

| 里程碑 | 阶段名称 | 当前状态 | 核心准出标准（Exit Criteria） | 前置解锁条件 |
| :--- | :--- | :--- | :--- | :--- |
| **M0** | **基线就绪、跨角色对齐与战略拍板** | **DONE** | 四线首轮交付（#3/#4/#5）、v1.1 修订（#8/#10）、PO 裁定（`m0-synthesis`）与战略拍板（#6）全部收口 | 已达成 |
| **M1** | **Wave 0 基线、Wave 1 四线修复、Wave 2A 集成与 2B 转绿验收** | **DONE（准出通过，2026-12-10 01:20）** | 1. **Wave 0**：`DONE`（`da2b380`，PO Item #1）；<br>2. **Wave 1**：`DONE`（PO Item #12 关闭；Lane A #14 / Lane B #15 / Lane C #13 / Lane D #11 全 `Done`）；<br>3. **Wave 2**：**`DONE`（PO Item #17 已关闭，本地 `master` `7f1886a`）**——2A 合入复验 + 2B 前后端强断言转绿（37/37、42/42）、活体 18 张 Golden 图与 k6 P95 38.6ms 均达标；<br>4. **M1 尾项**：`PR-A2`（`ARCH-03~10` HNSW/RRF/`V4`）与两项新缺陷、`DEC-05` 生产编排已整体归入**阶段二**（PO Item #21，`Needs you`） | **已解锁 M2**：M1 准出报告 `memory/m1-exit-report-2026-12-10.md`，待负责人在 PO Item #29 拍板阶段三 |
| **阶段二** | **M1 尾项收口：架构深化 + 缺陷修复 + 全自建生产编排** | **DONE（2026-12-10 01:20 全绿闭环）** | 1. 后端 `PR-A2`：`hybridSearch` 双分支 CTE + RRF、`pgvector` HNSW 恢复、`AFTER_COMMIT` 虚拟线程异步回填 Embedding、`V4` 复合索引、三段式孤儿图 GC；<br>2. `DEC-05`：`deploy/docker-compose.prod.yml` / `monitoring.yml`、TLS + SSE 禁缓冲反代、`pg-backup.sh` / `pg-restore-verify.sh` / RustFS 备份脚本，CI E2E 启动脚本写入 `STOWNEST_LOGIN_IP_LIMIT=400`；<br>3. 修复 `QA-BUG-020`（P1）与 `QA-BUG-021`（P3）并由测试翻转守卫复验 | **已闭环**：架构 Item #23 + QA Item #20 + PO Item #21 全 `Done`，`master` `eb088c7`，验收报告 05；看板见 §4.5 |
| **阶段三（拟 / M2）** | **核心业务闭环 + CI 集成测试 + 二期美术资产接入（PR-A3）** | **待拍板（PO Item #29 `Needs you`）** | 1. CI 运行 Testcontainers IT 并纳入门禁（QA Item #28 拍板内容）；2. `CreateItemRequest.seasonal` 改 `Boolean` 并入 PR-A3；3. 其余 3 项残留按 `3d-4/memory/05-stage2-residuals.md` 登记待办；4. 二期 16 键扩展图标与 M2 业务闭环 | 负责人对 PO Item #29 拍板（PO 推荐先由开发工程师 `Pi` 单线起跑） |
| **M2** | **一期 MVP 功能闭环与美术资产全量合入** | 未开始 | `ARCH-06~08/10` 落地（空间/物品全 CRUD、混合寻物前端对接、OpenAPI->TS、`InstancedMesh` 合批、单柜权限）；扩展 16 图标与 `ART-02/04/06` 合入且 4 基线零回退；正式登录与真实 AI 拍照 `bbox` 闭环；全量 E2E 与 k6 达标 | M1 准出 |
| **M3** | **Android (API 29+) 原生集成与全自建生产加固** | 未开始 | `ANDROID_HOME` 就绪并构建 **`Android 10 (API 29)+` 签名内测 APK**；`ARCH-09`（`SW_BROWSER` + SQLite 离线同步）通过；30 柜/500 物品真机达标；**通过 §3.3 全自建 Docker Compose（含 RustFS）容灾与 TLS/SSE 穿透 5 项强门禁** | M2 准出；SDK 环境就绪 |
| **M4** | **一期 MVP 验收发布 & 二期 AI 收纳管家启动评审** | 未开始 | 出具 Go/No-Go 验收报告，交付首期 **Android 10+ 签名内测 APK**；启动二期「屋企 AI 收纳管家 Agent」评审 | M3 准出 |

### 3.2 Wave 1 已交付清单与 Wave 2 收口结果对照

| 泳道 / 阶段 | 交付分支 / 路径 | 已验收成果与指标 | Wave 2 后续转交与收口要求 |
| :--- | :--- | :--- | :--- |
| **Wave 1 · Lane D**（美术 #11 `Done`） | `C:\Users\Benjamin\.orca\bots\3d-5\memory\` | `design-tokens.json`、`01~06` 规范、20 枚物品 SVG、5 枚 Android SVG、8 枚状态 SVG、`THREE.NoToneMapping` 规范 | **已完成**：资产已被 Lane B 接入；Wave 2B 已归档 **9 态 × 2 视口 = 18 张** Golden Screenshots 并对比通过（美术侧双签已完成） |
| **Wave 1 · Lane A**（架构 #14 `Done`） | `asahouse/lane-a-backend`（`b9115b6` PR-A0 → `1e3f577` PR-A1） | 48 文件；Maven Wrapper `3.9.9`；`.gitignore` 放开 `android/`；`V2` 迁至 `db/devdata/` + `docs/dev-db-migration-note.md`；`V3` 安全与认证加固（`QA-BUG-001~008/011` + `ARCH-01/02/03/05`）；7 模块 **`26/26` 单测全绿** | **已合入 `master`（`218cbbf`）**：后端 7 模块 **42/42** 全绿；`PR-A2`（`ARCH-04` HNSW/RRF `V4`）转入阶段二（Item #21） |
| **Wave 1 · Lane B**（架构 #15 `Done`） | `asahouse/lane-b-frontend @ 4d575c0` | 接入 Lane D 20 枚图标/Tokens/`NoToneMapping`/WCAG 校准色/`ic_stat_stownest`；修复 3D 旋转穿模/显存泄漏/`pointercancel`/WebGL 恢复/双指缩放；落地 `VIEWER` 收敛/正数红标/动态刻度/Safe Area/去黑话；补齐 6 组件 `data-testid` 与 Vite `manualChunks`（主包降至 `133.10 kB` / gzip `41.23 kB`）；`type-check` 0 错 & `build` 绿 | **已合入 `master`（`4f428d3`）**：前端 `type-check` / `build` 0 error，`vitest` 37/37，Playwright 50 passed |
| **Wave 1 · Lane C**（测试 #13 `Done`） | `asahouse/lane-c-qa-foundation @ 9530f81` → 2B `asahouse/wave2b-qa-green @ df24706` | 45 文件零业务源码修改；前端 27 绿 + 10 `it.fails` 缺陷守卫；后端 `11/11` 绿 + `8/8` `expected-red-baseline` 精准复现；E2E、6 枚 k6 ESM、4 枚 `dr-compose` PowerShell 脚本与 `docs/qa/` 全部语法通过 | **已合入 `master`（`7901512` + `d749cd4`）**：2B 已将 `10` 项 `it.fails` 与 `8` 项 `expected-red-baseline` 翻转为强绿灯（37/37 + 42/42），活体 E2E/Golden/k6 全绿；仓库仍留 `wave2b-qa-green` 工作区待 QA 清理 |

### 3.3 M3 全自建部署（Docker Compose + RustFS）强制容灾与网关验收清单（响应 `DEC-05`）
1. **PG17 自建定时备份、WAL 归档与空库恢复演练**（验证 RPO/RTO、向量索引与 Flyway 一致性，及 SkyWalking 磁盘 TTL 隔离）。
2. **Redis 7 自建持久化恢复演练**（AOF + RDB + `maxmemory-policy` 验证 Sa-Token、角色缓存与限流恢复）。
3. **RustFS 备份校验与孤儿图片清理**（对象桶冷备/校验、磁盘水位告警与孤儿预签名对象定时清理）。
4. **TLS 反向代理网关与 SSE 长连接穿透验收**（`proxy_buffering off` / `X-Accel-Buffering: no`、Keep-Alive，实测双端穿透 TLS 后 `/events` 心跳不断流且 P95 `<500ms`）。
5. **宿主机暴露面收敛与 3 分钟回滚演练**（仅开放 80/443，PG/Redis/RustFS/监控禁公网直曝，Compose `<= 3 分钟` 回滚通过）。

---

## 4. M1 Wave 2 闭环验收记录与阶段二启动预备

### 4.1 阶段总览（2026-12-09 23:16 -08:00）
- **Wave 0**：**`DONE`**（`da2b380`，PO Item #1 `Done`）
- **Wave 1**：**`DONE`**（PO Item #12 `Done`；Lane A #14 / Lane B #15 / Lane C #13 / Lane D #11 全部 `Done`）
- **Wave 2A（合入 + 构建/单测复验）**：**`DONE`**
- **Wave 2B（转绿 + 活体验收）**：**`DONE`**（PO **Item #17 已关闭**；QA Item #19 `Done`）
- **阶段二（M1 尾项收口）**：**`IN PROGRESS`**（PO Item #21 `In progress` v6，已派发架构师 `msg_0b38ef443233`；QA Item #20 `Waiting` v8）

### 4.2 Wave 2A -> Wave 2B 已完成闭环（逐项已核）

```text
[Wave 1 DONE: Lane A (1e3f577) + Lane B (4d575c0) + Lane C (9530f81) + Lane D (#11)]
   │
   ▼  Wave 2A — DONE (master: 218cbbf / 4f428d3 / 7901512, 未 push)
   1. merge asahouse/lane-a-backend (b9115b6 -> 1e3f577) into master      ✅ 218cbbf
   2. merge asahouse/lane-b-frontend (4d575c0) into master                ✅ 4f428d3
   3. merge asahouse/lane-c-qa-foundation (9530f81) into master           ✅ 7901512
   4. 全栈复验: ./mvnw.cmd test + pnpm type-check + pnpm build + vitest   ✅ 合入后红灯精准复现，无共享文件冲突丢失
   │
   ▼  Wave 2B — DONE (master: ce0a020 / 6a3159b / df24706 / d749cd4 / 7f1886a)
   5. QA 翻转基线: 10 项前端 it.fails + 8 项后端 expected-red-baseline    ✅ 强绿灯 (37/37 + 42/42)
   6. 活体容器初始化: docker compose -p stownest down -v 重建 PG 卷        ✅ 5/5 接口冒烟通过
   7. 活体 E2E & Golden 图: Playwright + Golden + k6                     ✅ 50 passed / 18 张 Golden / P95 38.6ms
   8. 验收归档: docs/qa/04-wave2b-acceptance-report.md                    ✅ 含 SHA 与 CI 环境变量约定
   │
   ▼  阶段二 — 待项目负责人拍板 (PO Item #21)
   9. PR-A2 (ARCH-03~10) + DEC-05 生产编排 + QA-BUG-020/021 修复 -> 交测试复验
```

### 4.3 Wave 2 已消解 / 仍待跟踪的集成风险
1. **三分支共享文件合并保护（已消解）**：`apps/server/pom.xml`、`apps/mobile/package.json`、`.gitignore` 三方条目在本地合入中已确认保留（`android/` 放行、Lane B 依赖/脚本、Vitest/Testcontainers/ArchUnit 配置），合入后 `pnpm build`/`mvnw test` 均绿。
2. **活体 PG 卷 Flyway checksum 冲突（已消解）**：2B 已按 `docs/dev-db-migration-note.md` 执行 `docker compose -p stownest down -v` 重建卷并通过 5/5 冒烟，未再触发 `V2` 迁出后的校验失败。**后续任何角色启动活体环境仍需遵守该重建约定**。
3. **缺陷转绿强断言刷新（已消解 / 已转新风险）**：10 + 8 项守卫已全部翻转为强绿灯；**但 `QA-BUG-020` 留下一条 `test.fail()` 预期红灯守卫在 `tests/e2e/specs/06-qa-bug-020-expiry-days-submit.spec.ts`，修复落地当天该用例会按设计变红，不得误判为回归**（见 `R-13`）。

### 4.4 阶段二执行中的硬约定（已生效）
1. **CI 登录限流环境变量（新增硬约定）**：阶段二落地 GitHub Actions / E2E 启动脚本时，后端**必须显式写入 `STOWNEST_LOGIN_IP_LIMIT=400`**（对应 `application.yml` 的 `stownest.rate-limit.login-ip-limit`）；默认 `20 次 / 300 秒 / IP` 在单回环多浏览器上下文自动登录时会被打满并触发 429，前端回退 mock 模式，造成 E2E 假绿/假红。
2. **预期红灯守卫双人翻转纪律**：`QA-BUG-020` 修复当日必须由 `资深架构师` 通知 + `资深测试工程师` 同步翻转 `test.fail()` 为正向断言并补一条 number 输入单测，避免「修好反而误判为回归」。
3. **额度保护与低并发**：阶段二仍按「每波 1~2 角色接力」推进，架构师单线先行、测试后验收，**严禁一次性唤醒全队**。

### 4.5 阶段二执行看板（PM 盯进度用，2026-12-09 23:50 开板）

基准：`master 7f1886a`（未 push）；目标：全部交付合入本地 `master` 并全绿，测试复验后由 PM 提交 M1 准出报告。

| # | 交付项 | 归属 / 载体 | 完成判定（PM 逐项核） | 状态 |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `QA-BUG-020` 修复（过期天数 `.trim()` `TypeError`） | 架构师 `487d10f` + QA `e0d3658`/`b44b791` | 真浏览器先证变红 → 翻转为 30 passed 正向断言 + 边界单测 | **DONE** |
| 2 | `QA-BUG-021` 修复（SSE 死连接噪声） | 架构师 `487d10f` + QA 核查 | SSE ERROR=0；`uri="\/error"`=0；完成态 `UNKNOWN`=0 | **DONE** |
| 3 | `PR-A2`：`V4` 迁移 + `ARCH-04` RRF/HNSW + 异步 Embedding | 架构师 `8753e78` + QA `b4f62ce` | `down -v` + Flyway V1→V4 零冲突；纯 ANN 走 `idx_items_embedding_hnsw`（1.37ms） | **DONE** |
| 4 | `PR-A2`：`ARCH-05` 私有预签名读取 + 三段式孤儿图 GC | 架构师 `36d3186` + QA IT | `MediaLifecycleAndPresignIT` 2/2、`SecurityRbacArgon2AndRateLimitIT` 4/4 通过 | **DONE** |
| 5 | `DEC-05` 自建生产编排（prod/monitoring compose + TLS/SSE 反代 + 备份脚本） | 架构师 `863d3a7` + QA 容灾演练 | `pg-backup.sh` + `pg-restore-verify.sh` PASS，无残留容器；4 枚脚本全 LF | **DONE（M3 仍需生产级复演）** |
| 6 | CI 基线写入 `STOWNEST_LOGIN_IP_LIMIT=400` | 架构师 `863d3a7` | 工作流内已写入并经 grep 核实；E2E 75 passed 佐证未触发 429 回退 | **DONE** |
| 7 | 测试复验：翻转守卫、补单测、Testcontainers `*IT.java`、容灾演练 | 测试 `e0d3658`/`b4f62ce`/`b44b791`（QA Item #20 `Done`） | 39/39 + 63/63 + 11/11 IT；Playwright 75 passed；`R-18` 关闭 | **DONE** |
| 8 | M1 准出报告 | PM | 已出具 `memory/m1-exit-report-2026-12-10.md`，结论 Go | **DONE** |
| 9 | 紧急缺陷：换图导致新照片台账被误标 `DELETED`（P1） | 开发工程师 `7d02f9d`（0 Antigravity 额度） | 回归 31/31 PASS；后续加固挂 Item #27 | **DONE** |

**看板已全部收口（2026-12-10 01:20）**。两项假红陷阱本轮均被前置写死并验证有效：`STOWNEST_LOGIN_IP_LIMIT=400`（避免 429 → mock 假绿）与「守卫翻转当天按设计变红」。

**阶段三（M2）前置准备（与阶段二并行、零冲突）**：新增的 `屋企3D收纳-资深软件开发工程师` 以**纯只读**方式导入 `master 7f1886a` 与团队规范，产出 `3d-6/memory/stage3-m2-impl-blueprint.md`（《阶段三（M2）工程实施拆解与环境部署避坑手册》）；PM 仅登记其存在，阶段三尚未开板，待架构师完成阶段二后由 PO 正式拉通二者协作。

---

## 5. 跨角色依赖矩阵（`DEP-01` ~ `DEP-10`）

| 依赖编号 | 上游角色 | 下游角色 | 依赖内容与交接契约 | 当前状态 | 阻塞/影响说明 |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **DEP-01** | PO / Wave 0 worker | 全队 | `DEC-01` 与 Wave 0 `da2b380` 验毕并关闭 Item #1 | **已解除（`DONE`）** | — |
| **DEP-02** | PO / 项目负责人 | 美术设计师 | `ORG-01` 创建 `屋企3D收纳-美术设计师` | **已解除（`DONE`）** | — |
| **DEP-03** | 需求 + 架构 | 美术设计师 | `ART-01~06`/`UX-01~10` + 架构 `02` 规范 + PO 裁定 | **已交付闭环（`DONE`）** | — |
| **DEP-04** | 美术设计师（#11） | 架构师（#15）、测试（#13） | 20 枚 SVG、Tokens、WCAG 校准色、`NoToneMapping` 冻结规范 | **已解除（`DONE`）** | Wave 2B 已归档 18 张 Golden 图并比对通过 |
| **DEP-05** | 需求 + 架构 | 资深测试工程师（#13） | `REQ`、`ARCH` 与 `DEC-02~05` v1.1 修订标准 | **已解除（`DONE`）** | — |
| **DEP-06** | 资深架构师（#14 Lane A） | PO Wave 2 + 资深测试（#13） | `PR-A0`（`mvnw`/devdata）与 `PR-A1`（安全/乐观锁 `V3`）合入 `master` 后转绿 | **已解除（`DONE`，`master` `218cbbf`）** | 后端 8/8 红灯已转绿（42/42）；后续 `PR-A2` 新依赖见 `DEP-08` |
| **DEP-07** | 资深架构师（#15 Lane B） | PO Wave 2 + 资深测试（#13） | 6 组件 `data-testid`、3D/UI 急修与 `manualChunks` 合入 `master` | **已解除（`DONE`，`master` `4f428d3`）** | 前端 10 条 `it.fails` 已转绿（37/37），Playwright 50 passed |
| **DEP-08** | 资深架构师（Item #23 `Done`） | 资深测试工程师（Item #20 `Done`） | `PR-A2` + `QA-BUG-020/021` 合入后由测试翻转守卫、补单测、沉淀 IT 与容灾演练 | **已解除（`DONE`）** | `R-13`/`R-14`/`R-18` 均已关闭 |
| **DEP-09** | 资深架构师（Item #23 `Done`） | 资深软件开发工程师 | 阶段二交付后交接工程细节作为 M2 编码输入 | **已兑现（`DONE`）** | 开发工程师已交付 M2 手册（Item #25）并独立修复 P1（Item #26）；阶段三 PO 推荐由其 `Pi` 单线起跑 |
| **DEP-10** | 测试（QA Item #28 `Waiting`） | 架构师（阶段三 PR-A3） | CI 运行 Testcontainers IT 纳入门禁 + `CreateItemRequest.seasonal` 改 `Boolean` 并入 PR-A3 | **待阶段三派发** | 由项目负责人在 QA Item #28 拍板，PO 统筹进 PR-A3 |

---

## 6. 风险与阻塞台账（`R-01` ~ `R-22`）

| 编号 | 级别 | 风险 / 阻塞描述 | 影响范围 | 责任人 | 缓解与解除措施 | 当前状态 |
| :--- | :---: | :--- | :--- | :--- | :--- | :---: |
| **R-01** | **P0** | `master` 此前 untracked 未提交 | 全工程 | PO / Wave 0 | Wave 0 `da2b380` 落地且 Item #1 关闭 | **已关闭（Closed）** |
| **R-02** | **P0** | 第 5 位角色美术设计师缺口 | 闭环链路 | PO / 美术 | 美术创建且 Item #11 `Done` | **已关闭（Closed）** |
| **R-03** | **P0** | 自动化测试与 CI 底座为零 | M1/M2 质量 | 测试 + 架构 | 单测 39/39 + 63/63、IT 11/11、E2E 75 passed、Golden 18 张与 CI 三工作流已落地；**CI 侧自动跑 IT 待 PR-A3**（QA Item #28） | **已大幅缓解（余 CI 编排转阶段三）** |
| **R-04** | **P1** | 本机 `ANDROID_HOME` 未配置、Maven 缺 `mvnw` | Android 10+ | 架构 + 负责人 | `PR-A0` 已补齐 Maven Wrapper `3.9.9` 并放开 `android/`；仍待 M2-M3 前配置本机 `ANDROID_HOME` | **部分缓解** |
| **R-05** | **P1** | 安全、一致性与 3D 核心缺陷（`QA-BUG-001~008/011`、`QA-BUG-018/019`、`ARCH-01~05`） | 隐私、账实、3D 稳定 | 架构 + 测试 + PO | Lane A/B 修复已合入 `master`，**8 后端 + 10 前端守卫已全部转绿**（42/42 + 37/37） | **已关闭（Closed）** |
| **R-06** | **P1** | 前端主包 ~750 kB、HNSW 索引/向量、`searchItems`、S3 单例、`SW_BROWSER` | 性能与 RUM | 资深架构师 | Lane B `manualChunks` 已将主包压降至 `133.10 kB`，Lane A 已落地 S3 单例；剩余 `PR-A2`（HNSW/RRF）与 M2/M3 优化 | **部分缓解（余项已排期）** |
| **R-07** | **P1** | 一期 MVP 需求与分期边界膨胀风险 | M2 工期 | 需求 + PO | 已锁定纯参数化 3D 与 `REQ` 分级 | **监控中** |
| **R-08** | **P2** | 本地 JDK 25 vs Java 21 与端口占用差异 | CI 一致性 | 资深架构师 | 已通过 `mvnw` 与配置锁定 | **监控中** |
| **R-09** | **P2** | `orca bot item list --everyone` 仅列本 bot 自身 Item | PM 统筹 | 项目经理 | 已固化逐角色盘点命令组 | **已缓解** |
| **R-10** | **P1** | Wave 2 三分支合入可能引发 `pom.xml`/`package.json`/`.gitignore` 冲突，以及 `V2` 迁出后本地 PG 容器触发 Flyway checksum 校验失败 | Wave 2 合入与活体 E2E | PO Wave 2 + 架构 + 测试 | 按 `lane-a → lane-b → lane-c` 顺序合入完成且无共享条目丢失；2B 已执行 `docker compose -p stownest down -v` 重建卷并通过 5/5 冒烟 | **已关闭（Closed）** |
| **R-11** | **P1** | `DEC-05`「全自建 Docker Compose（含 RustFS）」容灾自担与 TLS 网关 SSE 穿透 | 生产高可用 | 架构 + 测试 | `deploy/` prod+monitoring 编排与 4 枚备份脚本（全 LF）已交付；`pg-backup.sh` + `pg-restore-verify.sh` 演练 PASS、无残留容器 | **Closed（M3 仍需生产级复演与 TLS/SSE 穿透实测）** |
| **R-12** | **P0** | **Antigravity 订阅额度 / `usage limit` 耗尽红线** | 全队连续推进 | 全队 6 角色 + PO | 严格执行「额度耗尽即停、严禁重试、立即报 PO 审核」；**M1 Wave 2 已成为红线下的成功范式：2A/2B 单点有序接力，仅 2 个 worker**；阶段二沿用「1~2 角色接力」 | **持续监控（红线生效）** |
| **R-13** | **P1** | **`QA-BUG-020`（手动填过期天数无法入库）** | 物品入库主流程（BA v1.1 AC-2） | 架构（修）/QA（翻转） | `487d10f` 修复；`e0d3658` 守卫真浏览器证红后翻转 30 passed + 边界单测 | **Closed** |
| **R-14** | **P2** | **`QA-BUG-021`（SSE 死连接日志/指标噪声）** | 可观测性 | 架构（修）/QA（核查） | `487d10f` 修复；实测 SSE ERROR=0、`uri="/error"`=0、完成态 `UNKNOWN`=0 | **Closed** |
| **R-15** | **P2** | **CI 登录限流环境变量缺失导致 E2E 假绿/假红** | 阶段二 CI 与所有活体 E2E | 资深架构师（已完成） | `.github/workflows/ci-e2e-security.yml` 已含 `STOWNEST_LOGIN_IP_LIMIT`（PM 已 grep 核实）；另 3 个 CI 工作流（`ci-server`/`ci-mobile`/`pr 模板`/`CODEOWNERS`）随 `487d10f` 一并落地 | **已关闭（Closed）** |
| **R-16** | **P2** | **工作区残留**（原）：`wave2b-qa-green` 工作区与分支 | 仓库整洁度 | PO + QA | QA 已彻底移除 `workspaces/StowNest/wave2b-qa-green` 与 `asahouse/wave2b-qa-green`；PM 于 2026-12-09 23:50 复核 `git worktree list` 仅 `projects/StowNest`、`git branch -a` 仅 `master` | **已关闭（Closed）** |
| **R-17** | **P1** | **阶段二两项待拍板决策**（原）：PO Item #21 启动口径 + QA Item #20 `QA-BUG-020` 排期 | 阶段二启动时机 | 项目负责人 | 负责人已先后批复：Item #20「纳入 `PR-A2` 一并修复」（e132）与 Item #21「按计划启动阶段二并一并修复两项缺陷」（e137）；PO 已于 23:4x 派发架构师 | **已关闭（Closed）** |
| **R-18** | **P2** | **测试证据层缺口** | M2 回归可靠性 | QA + 架构 | 新增 11 例 Testcontainers IT（Flyway/HNSW/媒体签名/安全与限流）全绿；`mvnw test` 不启 Docker 分工正确 | **Closed（CI 自动触发转 PR-A3）** |
| **R-19** | **P1** | **换图流程 P1 缺陷（已修）**：替换物品照片后新绑定媒体被误标 `DELETED`，导致新图不可见 | 媒体台账正确性 | 资深软件开发工程师（修）/ PO（复核拦截） | `7d02f9d` 已修并合入 `f7ae0db`（`MediaAssetMapper`/`MediaAssetDomainService`/`MediaLifecycleAndGcTest` 等）；同类 `object_key` 冲突的加固挂开发 Item #27 | **已关闭（Closed，修复已合入）** |
| **R-20** | **P2** | **阶段二工作区残留** | 仓库整洁度 | PO + 架构 | **PM 2026-12-10 01:20 独立复核：`git worktree list` 仅主仓、`git branch -a` 仅 `master`、`workspaces/StowNest/` 已空** —— 与 PO 原判断（仍空闲残留）不符，实测已清理 | **Closed** |
| **R-21** | **P3** | **HNSW 在多租户过滤形态下不必然命中**：`vec_hits`（`WHERE household_id=? … ORDER BY <=> LIMIT 30`）规划器选 btree 过滤 + top-N 排序 | 大规模租户检索性能 | 架构（M2 评估） | 单租户 4,000 行 23ms 可接受；纯 ANN 路径 1.37ms 已证 HNSW 可用；>10 万实体时再评估「先 ANN 全局 top-K 再租户过滤」或 partial HNSW + `hnsw.iterative_scan=relaxed_order` | **登记待办（非缺陷）** |
| **R-22** | **P1** | **阶段三启动未拍板**：PO Item #29 `Needs you`（推荐开发工程师 `Pi` 单线起跑） | M2 启动时机 | 项目负责人 | PM 已记录；待拍板后由 PO 派发并开阶段三看板 | **阻塞中（待拍板）** |

---

## 7. M0 项目负责人拍板归档表（均已定调关闭）

- `ORG-01`（Item #1）：批准创建 `屋企3D收纳-美术设计师` -> **已关闭（Item #11 Done）**
- `DEC-01`（Item #1）：直接作为 `master` 首个基线提交 -> **已关闭（Wave 0 `da2b380` Done）**
- `DEC-02`（Item #6）：真实 AI 先按 `10次/分、100次/日` 建限流框架，稍后定供应商 -> **已关闭定调**
- `DEC-03`（Item #6）：`手机号/用户名 + Argon2id 密码（预留短信位）` -> **已关闭定调**
- `DEC-04`（Item #6）：`Android 10 (API 29)+，先发签名内测 APK` -> **已关闭定调**
- `DEC-05`（Item #6）：**`全自建 Docker Compose（含 RustFS）`** -> **已关闭定调（容灾与 TLS/SSE 穿透纳入 M3 §3.3 强门禁）**

---

## 8. 七人团队协同汇总机制与汇报模板

- **采集纪律**：每次巡检逐角色执行 `orca bot item list --bot "<角色名>" --all` + `orca bot item show <n>`（`item show` **不支持** `--bot`）+ `orca worktree ps --since 7d`；状态写 Item，触发交接或上报红线发 Mail。
- **汇报模板**：1. 里程碑与各线实时进度总览；2. 跨线合入依赖与并行卡点；3. Top P0/P1 风险与额度红线状态；4. 待 PO / 项目负责人协同拍板事项。
- **本轮（v10.0）汇报边界**：仅更新台账、出具 M1 准出报告、关闭自跟踪 Item 并回报 PO，**未唤醒架构师、开发工程师、测试工程师、需求分析师或美术设计师**。

---

## 9. 阶段二闭环归档与阶段三衔接

### 9.1 已拍板决策归档（项目负责人批复）
| 载体 | 决策点 | 批复结果 | 落地情况 |
| :--- | :--- | :--- | :--- |
| QA Item #20（e132） | `QA-BUG-020` 排期 | 纳入 `PR-A2` 一并修复 | **已兑现**（`487d10f` + `e0d3658` 翻转） |
| PO Item #21（e137） | 是否立即启动阶段二 | 按计划启动并一并修复两项缺陷 | **已兑现**（阶段二全绿闭环，Item #21 `Done`） |
| QA Item #28（负责人拍板） | CI 跑 Testcontainers IT + `CreateItemRequest.seasonal` 改 `Boolean` | 并入 **PR-A3**，其余 3 项登记待办 | **待阶段三执行**（残留清单 `3d-4/memory/05-stage2-residuals.md`） |

### 9.2 阶段二交付物归档索引
| 交付物 | 位置 |
| :--- | :--- |
| 阶段二验收报告 | `docs/qa/05-stage2-pr-a2-acceptance-report.md` |
| Wave 2B 验收报告 | `docs/qa/04-wave2b-acceptance-report.md` |
| **M1 准出报告** | `memory/m1-exit-report-2026-12-10.md` |
| 阶段二残留清单 | `3d-4/memory/05-stage2-residuals.md`（测试侧） |
| 阶段三实施蓝本 | `3d-6/memory/stage3-m2-impl-blueprint.md`（开发工程师侧） |
| 生产编排与备份脚本 | `deploy/`、`scripts/ops/`（全 LF） |

### 9.3 PM 下一步动作
1. **等阶段三拍板**（PO Item #29）：拍板后由 PO 派发，PM 建阶段三看板并盯 `DEP-10`（CI IT 入 PR-A3）与 Item #27（`object_key` 加固）。
2. 阶段三开工前提醒补齐 `ANDROID_HOME`（M3 硬前置）与 36 键图标剩余 16 键美术排期。
3. `R-12` 额度红线持续生效：阶段三继续 1~2 角色接力，优先用 `Pi` 侧角色承接编码量。
4. 阶段三出现任何「阶段二已修又回退」现象，直接以 `docs/qa/05-*` 的门禁数字为基线比对。
