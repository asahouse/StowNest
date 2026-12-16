# StowNest（屋企 3D 收纳）M1 里程碑准出报告

> 出具角色：`屋企3D收纳-项目经理`（PM）
> 报送对象：`屋企3D收纳-PO` / 项目负责人
> 出具时间：2026-12-10 01:20 -08:00
> 台账版本：v10.0（`memory/stownest-pm-ledger-2026-12-09.md`）
> 结论：**M1 准出通过（Go）**，建议解锁 M2

---

## 1. 准出结论

| 项 | 结论 | 依据 |
| :--- | :--- | :--- |
| M1 是否达成准出标准 | **达成（Go）** | Wave 0/1/2A/2B 与阶段二全部交付物已在本地 `master` 全绿闭环 |
| 交付基线 | **`master` HEAD `eb088c75cce7aed4c01783b1ff55025fe28670a6`** | 工作区 `git status --short` 为空，未 `git push`、未开外部 PR（符合红线） |
| 冲突残留 | 无 | `git worktree list` 仅 `C:/Users/Benjamin/orca/projects/StowNest`；`git branch -a` 仅 `master`；`workspaces/StowNest/` 目录为空 |
| 遗留阻断项 | 无 P0/P1 | 遗留为 P2/P3 优化与阶段三待办（见 §6） |
| 建议 | **解锁 M2（阶段三 / PR-A3）** | 待项目负责人对 PO Item #29 拍板启动 |

---

## 2. 交付基线与合入链（PM 已逐条 `git log` 核实）

```text
da2b380  Wave 0 基线（PO Item #1 Done）
   │
   ├─ Wave 1：Lane A（PR-A0 b9115b6 → PR-A1 1e3f577）/ Lane B（4d575c0）
   │           / Lane C（9530f81）/ Lane D（美术 #11，无分支）
   ▼
218cbbf → 4f428d3 → 7901512   Wave 2A：Lane A/B/C 合入 master
ce0a020 → 6a3159b → df24706   Wave 2B：10 前端 it.fails + 8 后端 expected-red 翻转强断言
d749cd4 → 7f1886a             Wave 2B 收口（E2E/Golden 建档 + 验收报告 04）
   ▼
8753e78 → 36d3186 → 863d3a7   阶段二架构师 PR-A2（V4/RRF/HNSW + ARCH-05 预签名/孤儿图 GC + DEC-05 编排与 CI）
487d10f                       阶段二架构师 4 提交合入
7d02f9d → f7ae0db             开发工程师修复 P1 换图媒体误标 DELETED（PO 复核拦截后合入）
e0d3658 → b4f62ce → b44b791   测试工程师阶段二验收 3 提交（守卫翻转 + Testcontainers IT + 验收报告 05）
eb088c7                       阶段二验收合入 = M1 最终 HEAD
```

---

## 3. 准出门禁实测证据（来源：`docs/qa/04-wave2b-acceptance-report.md`、`docs/qa/05-stage2-pr-a2-acceptance-report.md`）

### 3.1 前端（`apps/mobile`）
- `pnpm type-check` / `pnpm build`：**0 错误**。
- `vitest`：**5 files / 39/39 passed**（Wave 2B 为 37/37，阶段二 +2；报告 §113 行 `Tests 39 passed (39)`）。
- `06-qa-bug-020` 守卫：**先证真浏览器变红 → 翻转为 30 passed 正向断言**，符合「修复当天守卫按设计变红、不得误判回归」的定向约定。

### 3.2 后端（`apps/server`）
- `.\mvnw.cmd test`：7 模块 **63/63 passed**（`stownest-auth` 4 + `stownest-domain` 30 + `stownest-api` 29），`AiSpiIsolationTest` / `ArchitectureBoundaryTest` 绿灯。
- `.\mvnw.cmd -pl stownest-api -am verify`：新增 Testcontainers **11/11 IT passed**（`FlywayHnswEmbeddingIT` 5 + `MediaLifecycleAndPresignIT` 2 + `SecurityRbacArgon2AndRateLimitIT` 4），`mvnw test` 仍不启 Docker（Surefire/Failsafe 分工正确）。
- 业务主干源码零改动（IT 仅新增测试资产）。

### 3.3 活体全栈与容灾
- Playwright：**75 passed / 0 failed / 15 skipped**（skip 为非 Golden 视口的既定视觉门禁分流），18 张 Golden Screenshots **零回退**。
- 指标洁净：SSE ERROR = **0**；Prometheus `uri="/error"` = **0**；完成态 `uri="UNKNOWN"` = **0**（Wave 2B 的两条污染系列已消失）。
- 数据库：`docker compose -p stownest down -v` + Flyway **V1→V4 零冲突**；HNSW/RRF 与换图 P1 回归 **31/31 PASS**。
- 容灾：`pg-backup.sh` + `pg-restore-verify.sh` 演练 **PASS**（临时 PG17 还原容器校验扩展/Flyway/media_assets/HNSW 后 `trap` 销毁，`docker ps -a` 无残留）。

---

## 4. 里程碑完成度（M0–M1）

| 里程碑 | 内容 | 状态 |
| :--- | :--- | :--- |
| M0 | 基线就绪、跨角色对齐、战略拍板（`DEC-01~05` / `ORG-01`） | **DONE** |
| M1-Wave 0 | `master` 首个基线 `da2b380` | **DONE** |
| M1-Wave 1 | Lane A/B/C/D 四线交付（含美术 20 图标 + 4 项交互基线） | **DONE** |
| M1-Wave 2 | 2A 集成复验 + 2B 转绿与活体验收 | **DONE** |
| M1-阶段二 | `PR-A2`（V4/RRF/HNSW/异步 Embedding/孤儿图 GC）+ `DEC-05` 自建生产编排 + `QA-BUG-020/021` 修复 + Testcontainers IT | **DONE** |

**质量演进**：前端用例 27 绿 + 10 `it.fails` → **39/39 强断言**；后端 11 绿 + 8 `expected-red-baseline` → **63/63 单测 + 11/11 IT**；E2E 从无到 **75 passed**，Golden 18 张建档；k6 混合检索 P95 **38.6ms**（门禁 `<250ms`）。

---

## 5. 风险收口（台账 §6）

| 风险 | 原描述 | 处置 | 状态 |
| :--- | :--- | :--- | :--- |
| `R-03` | 自动化测试与 CI 底座为零 | 单测/E2E/Golden/IT 全绿；CI 工作流已落地（`ci-server`/`ci-mobile`/`ci-e2e-security`） | **大幅缓解**（CI 侧 IT 触发转入 PR-A3） |
| `R-05` | 安全与 3D 缺陷族 | 8 后端 + 10 前端守卫转绿 | **Closed** |
| `R-10` | 合入冲突 / Flyway checksum | 依赖顺序合入完成，`down -v` 约定固化 | **Closed** |
| `R-11` | `DEC-05` 容灾与 TLS/SSE 穿透 | 编排与 4 枚备份脚本交付，`pg-restore-verify` 演练 PASS | **Closed（M3 仍需生产级复演）** |
| `R-13` | `QA-BUG-020` 手动填过期天数无法入库（P1） | `487d10f` 修复 + 守卫真浏览器翻转 + 边界单测 | **Closed** |
| `R-14` | `QA-BUG-021` SSE 死连接噪声 | 修复后 SSE ERROR=0、`/error`/`UNKNOWN` 消零 | **Closed** |
| `R-15` | CI 缺 `STOWNEST_LOGIN_IP_LIMIT=400` | 工作流内已写入并经 grep 核实 | **Closed** |
| `R-16` / `R-17` | 工作区残留 / 待拍板决策 | 已清理、已批复 | **Closed** |
| `R-18` | 测试证据层缺口 | 11 例 Testcontainers `*IT.java` 落地 | **Closed**（CI 自动触发转 PR-A3） |
| `R-19` | 换图媒体误标 `DELETED`（P1） | 开发工程师 `7d02f9d` 修复，0 Antigravity 额度 | **Closed** |
| `R-20` | 阶段二工作区残留 | **PM 复核：`workspaces/StowNest/` 已空，工作区与分支均已不存在** | **Closed**（PO 原判断其仍存在，实测已清） |
| `R-12` | Antigravity 额度红线 | 全程 1~2 角色接力，编码量分流至 Pi 侧角色，无额度耗尽事故 | **持续生效** |

---

## 6. 遗留事项（不阻断 M1 准出，转阶段三 / M2）

1. **CI 跑 Testcontainers IT**：项目负责人已在 QA Item #28 拍板并入 **PR-A3**（同时 `CreateItemRequest.seasonal` 改为 `Boolean`），另 3 项残留登记于 `3d-4/memory/05-stage2-residuals.md`。
2. **HNSW 多租户过滤形态不必然命中（P3 优化建议）**：4 万行语料下 `vec_hits`（`WHERE household_id=? … ORDER BY <=> LIMIT 30`）由规划器选 `idx_items_household_comp` + top-N（纯 ANN 路径 1.37ms vs seq scan 16.73ms）；单租户 4,000 行仅 23ms 可接受，若单租户规模 >10 万建议评估「先 ANN 全局 top-K 再租户过滤」或 partial HNSW + `hnsw.iterative_scan=relaxed_order`。
3. **`object_key` 重名冲突加固**（开发 Item #27，`Planned`）：M2 批量入库时加固 `confirmAndBindToItem`。
4. **`ANDROID_HOME` 未配置**（`R-04`）：M3 出 APK 前必须就绪，当前不影响 M2 编码。
5. **阶段三启动待拍板**：PO Item #29（`Needs you`，推荐先由 `屋企3D收纳-资深软件开发工程师`（`Pi`）单线起跑）。

---

## 7. 过程复盘（3 条对后续有用的经验）

1. **假红陷阱要前置写死**：`STOWNEST_LOGIN_IP_LIMIT=400`（429 → mock 回退）与「守卫翻转当天按设计变红」两类，如果不在 spec 里写死，验收阶段至少各浪费一轮。已在台账 §4.4 固化。
2. **额度保护可以靠角色分工实现，而不是靠少干活**：阶段二的 P1 换图缺陷由 `Pi` + Deepseek 角色以 0 Antigravity 额度修复，验证了「AntiGravity 主设计 + Pi 主实现」的分流模式。
3. **「报告说做了」不等于「在库」**：本次 PM 对 `V4__search_hnsw_and_media_assets.sql`、`MediaOrphanGcJob`、`deploy/*.yml`、`ci-e2e-security.yml` 做了实库抽查，也据此发现 `R-20` 的工作区其实已清理（与上游判断相反）。建议后续每次阶段收口都保留这一层「抽样核实」。

---

## 8. 下一步建议

1. 项目负责人对 PO Item #29 拍板；阶段三仍按「1~2 角色接力 + 额度保护」推进，建议 `Pi` 角色先起跑编码类任务，AntiGravity 侧承担设计与评审。
2. 阶段三开工前补齐 `ANDROID_HOME`（M3 硬前置），并确认 36 键图标剩余 16 键的美术排期。
3. PM 将持续维护台账 v10.0 起的阶段三看板，按周向 PO 汇总。
