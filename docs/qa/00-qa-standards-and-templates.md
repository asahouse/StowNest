# StowNest（屋企 3D 收纳）测试文档体系规范与模板

> 文档版本：v1.1
> 编写角色：屋企3D收纳-资深测试工程师
> 创建日期：2026-12-09（v1.1 更新于 2026-12-09）
> 适用范围：StowNest 全生命周期研发与质量交付流程（覆盖 PO、PM、需求、美术、架构、测试多角色协同；对齐 M0 战略拍板 `DEC-02/03/04/05`）

---

## 1. 项目级测试文档目录规划与职责矩阵（RACI）

已在仓库 `docs/qa/` 下建立以下标准化测试文档体系：

```text
docs/qa/
├── README.md                             # QA 文档中心与自动化命令索引
├── 00-qa-standards-and-templates.md      # 本规范与标准模板集
├── 01-test-case-matrix.md                # 全量功能/RBAC/异常/可观测性测试用例矩阵
├── 02-automation-e2e-plan.md             # 分层自动化与 E2E/Appium/k6 测试工程方案
├── 03-uiux-3d-simulation-plan.md         # 4 项交互基线、3D 渲染与多端视觉模拟方案
├── plans/
│   └── TP-YYYYMMDD-<milestone>.md        # 各版本/里程碑专项测试计划
├── defects/
│   └── DEFECT-LOG.md                     # 缺陷台账与每日 Triage 跟踪（或对接 Linear/GitHub Issues）
└── releases/
    └── RELEASE-REPORT-vX.Y.Z.md          # 版本发布质量验收报告（Go / No-Go）
```

### 跨角色质量协同 RACI 矩阵

| 质量活动 | PO (`屋企3D收纳-PO`) | PM (`项目经理`) | 需求 (`需求分析师`) | 美术 (`美术设计师`) | 架构 (`资深架构师`) | 测试 (`资深测试工程师`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| 里程碑测试计划审批 | **A** | **C** | **C** | **C** | **C** | **R** |
| PRD 验收标准与权限边界评审 | **A** | **I** | **R** | **C** | **C** | **C** |
| L1/L2 单元测试与集成门禁建设 | **I** | **I** | **I** | **I** | **R**（自测+CI） | **A/C**（规范+覆盖率审核） |
| E2E / 性能压测与全量回归执行 | **I** | **I** | **I** | **I** | **C**（环境支持） | **R** |
| 3D 交互基线与视觉 Golden 审签 | **A** | **I** | **C** | **R/C** | **C** | **R** |
| P0/P1 缺陷分诊（Triage）与排期 | **C** | **R** | **C** | **C** | **C** | **R** |
| 发布准出（Go / No-Go）拍板 | **A** | **C** | **I** | **C** | **C** | **R**（出具质量结论） |

> 图例：`R`=执行负责（Responsible）、`A`=最终拍板（Accountable）、`C`=参与评审（Consulted）、`I`=知情同步（Informed）。

---

## 2. 标准测试计划模板（Test Plan Template）

> 命名规范：`TP-<YYYYMMDD>-<迭代/里程碑简称>.md`

```markdown
# 测试计划：<版本/迭代名称>（如 v0.2.0-M1 核心闭环版本）

- **计划编号**：TP-YYYYMMDD-XX
- **负责人**：屋企3D收纳-资深测试工程师
- **关联需求 / 基线**：<PRD 链接 / 架构文档 / Commit SHA>
- **计划周期**：YYYY-MM-DD ~ YYYY-MM-DD

## 1. 测试目标与范围
### 1.1 本期纳入测试范围（In Scope）
- [ ] 后端 API 与数据库迁移（Flyway `V*` 脚本幂等性与回滚评估）
- [ ] 账号与限流基线（手机号/用户名 + Argon2id 密码登录、`10次/分 & 100次/日` AI 限流框架）
- [ ] 跨家庭 RBAC 权限变更验证
- [ ] 前端 3D 引擎 / 交互组件变更与美术 Lane D 5 张 Golden Screenshots 对齐
- [ ] Android 10 (API 29)+ 签名内测 APK 原生插件（Camera / Haptics / LocalNotifications / HTTPS 域名连通）
- [ ] 全自建 Docker Compose 容灾与代理穿透（PG17 备份恢复、Redis 持久化重启、RustFS 大图与孤儿回收、HTTPS 反代 SSE 穿透）
- [ ] SkyWalking / Prometheus / Grafana 可观测性指标核验

### 1.2 本期明确排除项（Out of Scope）
- 例如：二期「AI 收纳管家 Agent」对话流暂仅做 SPI 隔离与 Mock 边界验证，不测真实对话业务。

## 2. 测试环境与数据准备
| 环境项 | 配置与版本 | 数据基准 | 负责人 |
| :--- | :--- | :--- | :--- |
| 后端与反代 | Java 21 / Spring Boot 4.1.3 / SkyWalking Agent 9.8.0 + HTTPS/TLS 反向代理 | Flyway V1+V2 + 压测补充集 | 架构师 |
| 全自建存储栈 | 全自建 Docker Compose：PG17 (`pgvector`, 定时 `pg_dump`/WAL) + Redis 7 (持久化) + RustFS S3 | 容器隔离与容灾演练脚本 | 测试 / 架构师 |
| 客户端 | Chrome 最新版（多视口）+ **Android 10 (API 29)+ 真机签名内测 APK** | `stownest_test` 账号池 | 测试 |

## 3. 准入标准（Entry Criteria）
1. 目标分支代码已冻结并完成基线提交，CI `L1 单测` 与 `pnpm type-check && pnpm build` 100% 通过。
2. 所有规划后端端点在 Swagger `/v3/api-docs` 可查，前端关键元素已补齐约定 `data-testid`。
3. 架构师已完成阻塞级已知 P0 缺陷修复并在自测环境验证通过（附冒烟日志或 `TID`）。

## 4. 测试执行策略与排期
- **Day 1**：L2 Testcontainers 集成测试 + RBAC 全矩阵 & AI 限流回归 + P0 主路径冒烟。
- **Day 2**：Playwright 多视口 E2E + UI/UX 4 项基线 & 3D 交互模拟 + 美术 Lane D 5 张 Golden 图联签。
- **Day 3**：Android 10+ 签名内测 APK 验收 + 全自建部署 4 项容灾/HTTPS 反代 SSE 穿透演练 + k6 压测与 Go/No-Go 报告。

## 5. 准出标准（Exit Criteria）
- [ ] P0 / P1 测试用例执行率 100%，通过率 100%。
- [ ] 遗留未解决 P0 缺陷 = 0，P1 缺陷 = 0；P2 缺陷须有明确降级方案及 PO 书面豁免。
- [ ] 全自建部署 4 项专项（PG 备份恢复、Redis 重启自愈、RustFS 持久/自动建桶/大图/孤儿回收、HTTPS 反代 SSE 穿透）全部通过。
- [ ] 3D 渲染指标满足《UI/UX 与 3D 交互模拟测试方案》绿色基线，无内存泄漏与 WebGL Error。
- [ ] SkyWalking Trace 链与 Prometheus 业务/基础设施指标无异常报警。

## 6. 风险与应对预案
| 风险描述 | 概率/影响 | 缓解措施 |
| :--- | :---: | :--- |
| 真机缺少目标机型或 SDK 延迟 | 中 / 高 | 先行通过 Playwright Android 视口覆盖 85% 业务流程，原生插件借用云测补充 |
```

---

## 3. 测试用例编写规范与模板

### 3.1 编号与元数据规范
1. **用例 ID 格式**：`TC-<DOMAIN>-<NNN>`
   - `<DOMAIN>` 枚举：`RBAC`、`AUTH`、`SPACE`、`ITEM`、`SEARCH`、`MEDIA`、`AI`、`SSE`、`OFFLINE`、`OPS`、`UX`、`3D`、`ANDROID`、`PERF`、`OBS`。
2. **优先级定义**：
   - `P0`（冒烟/阻塞）：核心登录、跨家庭 RBAC 403/200 隔离、物品入库/拿走/放回/并发锁、3D 渲染不白屏。
   - `P1`（主干/高优）：4 项交互基线、混合检索、S3 预签名上传、SSE 双端同步、离线降级 Mock、Safe Area 适配。
   - `P2`（常规/边界）：极端参数校验、多房间刻度适配、时区临界值、空态/错误态提示。
   - `P3`（体验/建议）：动效微调、极小概率交互瑕疵。
3. **自动化状态标签**：`[Manual]` / `[Unit]` / `[Integration-IT]` / `[Playwright-E2E]` / `[Appium]` / `[k6]`。
4. **全栈断言强制要求**：所有写接口与核心读接口用例，除了断言 HTTP 状态码与返回体外，**必须明确写明数据库副作用（如 `snapshot_version`、`activity_logs`）、Redis 缓存状态（如 `stownest:hm:role:*`）及可观测性埋点（如 `Metrics` / `SkyWalking TID`）**。

### 3.2 单条详细用例编写模板（Given-When-Then）

```markdown
### TC-ITEM-004：多端并发标记「拿走」触发乐观锁冲突拦截
- **优先级**：P0
- **自动化标签**：`[Integration-IT]`
- **关联需求/缺陷**：`docs/04#item-take`、`QA-BUG-006`
- **前置条件 (Given)**：
  1. 屋企 `1001` 下存在物品 `id=1`（布洛芬缓释胶囊），`taken_by_user_id=NULL`，`version=1`，`snapshot_version=12`。
  2. `demo`（Android）与 `mom`（Web）同时拉取到 `snapshotVersion=12` 的快照。
- **操作步骤 (When)**：
  1. `demo` 与 `mom` 使用 `CountDownLatch` 同步发起 `POST /api/v1/households/1001/items/1/take`（携带 `expectedVersion=1`）。
- **预期结果 (Then)**：
  1. 恰有 1 个请求返回 `200 OK`，物品 `version` 更新为 `2`，`taken_by_user_id` 记录先胜出者。
  2. 另 1 个请求返回 `409 CONFLICT`（`code="CONFLICT"`），提示「物品状态已被家人更新，请刷新后重试」。
  3. `activity_logs` 仅新增 1 条 `TAKE` 记录；`households.snapshot_version` 仅递增 1 次（变为 `13`）；`stownest_item_mutations_total{action="take"}` 仅增加 `1`。
```

---

## 4. 缺陷分级标准、流转规范与报告模板

### 4.1 缺陷严重等级与 SLA 响应标准

| 等级 | 定义与判定准则 | 典型 StowNest 场景示例 | 修复与验证 SLA |
| :---: | :--- | :--- | :--- |
| **P0 (Blocker)** | 系统崩溃、数据丢失/损毁、跨家庭安全越权、核心主流程完全阻断且无替代方案 | • 跨家庭 IDOR 越权读写/AI 识物越权（如 `QA-BUG-001`）<br>• 并发写绕过乐观锁导致静默覆盖（如 `QA-BUG-007`）<br>• Android App 启动闪退或 WebGL 黑屏白屏<br>• 仓库/环境无法构建启动 | 立即响应，**4 小时内**给出修复方案，**24 小时内**合入并回归闭环；**阻断发布** |
| **P1 (Critical)** | 核心功能逻辑错误、权限边界漏洞、严重内存泄漏、主要移动端 UI 遮挡导致核心操作困难 | • 角色权限限制不严或缓存未及时驱逐（`QA-BUG-002`/`003`）<br>• 3D 模型朝向与抽屉方向错误（`QA-BUG-018`）或切房几何体泄漏（`QA-BUG-019`）<br>• BottomSheet 展开裁剪 `RoomScrubber`（`QA-BUG-017`）<br>• SSE 断线不重连不补拉（`QA-BUG-014`） | **24 小时内**确认排期，当前迭代/发版前**100% 清零** |
| **P2 (Major)** | 次要功能异常、边界校验遗漏并返回 500、视觉与交互规范偏差、有明确绕过方式 | • 缺查询参数返回 500 而非 400（`QA-BUG-011`）<br>• 跨时区保质期少算 1 天或显示 `余 -N 天`（`QA-BUG-009`/`010`）<br>• 在线入库漏调本地临期提醒（`QA-BUG-015`） | 纳入当前或下个迭代修复；若延期需 **PO 评估确认** |
| **P3 (Minor)** | 轻微文案错别字、非核心动画小瑕疵、控制台低级别警告、优化建议 | • Toast 提示持续时间微调、极窄边界微对齐建议 | 沉淀至 Backlog，按排期统筹优化 |

### 4.2 缺陷生命周期流转状态机

```mermaid
stateDiagram-v2
    [*] --> New: 测试发现并提交缺陷
    New --> Triaged: PM与测试每日分诊确认等级与归属
    Triaged --> Rejected: 重复提交 / 非缺陷(需附依据并经测试确认)
    Triaged --> Deferred: P2/P3经PO签字延期至下期
    Triaged --> InProgress: 架构/前端/美术认领修复
    InProgress --> Fixed: 修复合入并附自测记录与SkyWalking TID
    Fixed --> Reopened: 测试回归未通过或引入新问题
    Reopened --> InProgress: 退回重新修复
    Fixed --> VerifiedClosed: 测试在对应环境回归通过
    Rejected --> [*]
    Deferred --> [*]
    VerifiedClosed --> [*]
```

### 4.3 标准缺陷报告模板（Bug Report Template）

```markdown
### [QA-BUG-XXX] <简明标题：模块 + 现象 + 影响>
- **严重等级**：P0 / P1 / P2 / P3
- **归属模块**：`apps/server (stownest-*)` / `apps/mobile` / `Android Native` / `Infra`
- **发现环境**：分支/Commit、端侧（Chrome/Android 机型+系统版本）、后端模式（`online`/`mock`）
- **追踪上下文（必填）**：
  - 测试账号 & `householdId`：`demo (userId=1)` / `householdId=1001`
  - **SkyWalking Trace ID (`[TID]`)**：`<若涉后端请求必填，如 TID: 7f8a...>`
  - **3D 渲染遥测（若涉前端/3D）**：`frameMs=...ms, drawCalls=..., geometries=...`
- **复现步骤**：
  1. ...
  2. ...
- **实际结果**（附截图 / 录屏 / 接口响应 JSON / 控制台报错栈）：
  - ...
- **预期结果**（引用 PRD / `docs/01~05` 条款）：
  - ...
- **补充分析与回归验证指引**：
  - 涉及源码位置与回归关联用例 ID（如 `TC-RBAC-009`）。
```

---

## 5. 版本发布质量验收报告（Go / No-Go Release Readiness Report）模板

> 命名规范：`RELEASE-REPORT-<vX.Y.Z>-<YYYYMMDD>.md`

```markdown
# StowNest 版本发布质量验收报告：<版本号>

- **评估版本**：`vX.Y.Z`（Tag / Commit SHA：`...`）
- **发布范围**：独立 Android App（**`Android 10 / API 29+` 签名内测 APK**，Build Code: ...）+ **全自建 Docker Compose 后端栈**（含 RustFS 与 HTTPS/TLS 反向代理）
- **报告日期**：YYYY-MM-DD
- **最终验收结论**：**🟢 GO（准予发布）** / **🟡 CONDITIONAL GO（附条件放行）** / **🔴 NO-GO（暂缓发布）**

---

## 1. 质量门禁核查总表（Release Quality Gates）

| 门禁维度 | 要求标准 | 本次实测结果 | 是否达标 |
| :--- | :--- | :--- | :---: |
| **L1 单元测试** | 后端 `./mvnw test` 100% 绿灯；Domain 覆盖率 >= 85%；前端 Vitest >= 80% | `Server: XX/XX (Cov XX%)` / `Mobile: XX/XX` | ✅ / ❌ |
| **L2 集成、认证与 AI 限流** | `./mvnw verify` Testcontainers 全绿；跨屋企 RBAC 矩阵 100% 通过；**手机号/用户名+Argon2id（`DEC-03`）**、**AI 限流 `10次/分 & 100次/日`（`DEC-02`）** 验证通过 | `XX/XX Passed` | ✅ / ❌ |
| **L3 E2E 与美术 Lane D 联签** | Playwright 4 视口 100% 通过；4 项交互基线 & 美术 Lane D 5 张 Golden 图 Diff <= 1.5% | `XX/XX Passed` | ✅ / ❌ |
| **Android 10+ 签名内测 APK** | `Android 10 (API 29)+` 签名内测 APK 冷启动、覆盖升级、HTTPS 域名连通、Camera/Haptics/Notifications/Safe Area 通过 | `已测机型 X 款 (API 29~35)` | ✅ / ❌ |
| **L4 性能与 3D 基线** | k6 混合检索 P95 < 250ms；SSE P95 < 500ms；3D `frameMs <= 16.6ms` 零泄漏 | `Search P95=...ms, 3D frameMs=...ms` | ✅ / ❌ |
| **【全自建 `DEC-05`】PG17 备份恢复** | PG17（含 `pgvector`）定时 `pg_dump` / WAL 归档与空库冷恢复演练通过，向量/索引/业务 100% 完整 | `RPO=..., RTO=...` | ✅ / ❌ |
| **【全自建 `DEC-05`】Redis 持久化自愈** | Redis 7 容器重启/强杀后 Sa-Token 会话不丢失，角色缓存自动回源重建，服务零 500 雪崩 | `已验证重启自愈` | ✅ / ❌ |
| **【全自建 `DEC-05`】RustFS 存储与 GC** | 自建 RustFS 卷持久化重启无损、自动建 `stownest-media` 桶、5~10MB 大图片直传与孤儿图片回收零误删 | `SHA-256 与 GC 校验通过` | ✅ / ❌ |
| **【全自建 `DEC-05`】HTTPS 反代 SSE 穿透** | Nginx/Caddy TLS 反代下 SSE 首帧 `< 500ms` 无缓冲、10min 心跳不断流、代理 reload/断网自动重连补拉 | `已穿透压测验证` | ✅ / ❌ |
| **全栈可观测性 & 安全加固** | SkyWalking `[TID]` 连通；Grafana 禁用匿名 Admin；Actuator/Swagger 收口；无硬编码生产密钥 | `已验证` | ✅ / ❌ |

## 2. 本期缺陷统计与遗留项清单
- **本期新增缺陷**：P0 `X` 个 / P1 `X` 个 / P2 `X` 个 / P3 `X` 个
- **累计已修复闭环**：`X` 个
- **遗留带病上线/延期缺陷（若有，须 PO 签字确认）**：

| 缺陷编号 | 等级 | 简述 | 临时降级方案 | 计划修复版本 | PO 豁免确认 |
| :--- | :---: | :--- | :--- | :---: | :--- |
| `...` | P2 | ... | ... | `vX.Y.(Z+1)` | @屋企3D收纳-PO |

## 3. 风险提示与上线后首小时观测 Checklist
1. **监控重点关注项**：Grafana 大盘 `stownest_rbac_denied_total`、`stownest_s3_up`、`stownest_sse_connections`、`stownest_frontend_errors_total`。
2. **回滚触发条件**：线上 5xx 错误率 > 1%、核心登陆/快照不可用超过 3 分钟、或发现跨屋企串数据 P0 事件。

## 4. 五角色联合审签栏

| 角色 | 审签意见 | 签字确认状态 | 日期 |
| :--- | :--- | :---: | :--- |
| **资深测试工程师**（质量评估出具方） | | ⬜ 已签 / ⬜ 驳回 | |
| **资深架构师**（工程与部署就绪） | | ⬜ 已签 | |
| **美术设计师**（视觉与 3D 体验还原） | | ⬜ 已签 | |
| **需求分析师**（PRD 验收闭环） | | ⬜ 已签 | |
| **项目经理（PM）**（里程碑与风险收敛） | | ⬜ 已签 | |
| **PO（屋企3D收纳-PO）**（最终发布决策） | | ⬜ **GO** / ⬜ **NO-GO** | |
```
