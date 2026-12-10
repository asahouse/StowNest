# StowNest 阶段二 PR-A2 全量验收报告（QA-BUG-020/021 复验 + Testcontainers IT + ARCH-04/05 + 换图 P1 + DEC-05）

> 执行人：QA 执行 worker（受「屋企3D收纳-资深测试工程师」指派）
> 基线：`master = f7ae0db7d722eea523c248b0856f250c49a2b120`（含阶段二 4 提交 `487d10f` 与换图 P1 修复 `7d02f9d`）
> 工作区：`C:/Users/Benjamin/orca/workspaces/StowNest/stage2-qa-verify`（分支 `asahouse/stage2-qa-verify`）
> 执行日期：2026-12-10（本机时间，UTC+8 08:30 ~ 09:10）
> 环境：Windows + Git-Bash 2.5x、Node v24.12.0、pnpm 11.28.5、JDK 25.0.1、Maven Wrapper 3.9.9、Docker Engine 29.10.1

---

## 0. 结论速览

| # | 关口 | 命令 / 方式 | 结果 |
| :-- | :--- | :--- | :--- |
| 1 | QA-BUG-020 守卫变红 | `npx playwright test specs/06-qa-bug-020-expiry-days-submit.spec.ts` | **5/5 变红**（`Expected to fail, but passed.`）→ 证明修复生效 |
| 1 | QA-BUG-020 翻转 | 去掉 `test.fail()`，改 6 条正向回归（5 视口 = 30 用例） | **30 passed** |
| 1 | 前端单测边界 | `pnpm test` | **通过** 5 files / **39** tests（基线 38，+1）0 unhandled rejection |
| 1 | 前端门禁 | `pnpm type-check` / `pnpm build` | **0 error** / 拆包基线不变（vendor-three 536.80 kB 等 4 组仍在） |
| 2 | 活体全栈 E2E | `STOWNEST_LOGIN_IP_LIMIT=400` 启动后端 + `npx playwright test` | **75 passed / 0 failed / 15 skipped**（9.5m） |
| 2 | Golden Screenshots | 18 张（9 态 × 2 视口），`maxDiffPixelRatio: 0.015` | **零回退**（`05` 规格 2 视口全绿） |
| 2 | QA-BUG-021 日志噪声 | `grep` 后端日志 | `AsyncRequestNotUsableException` = **0**、`HttpMessageNotWritableException` = **0**、`ERROR` 行 = **0**（Wave 2B 单次 E2E 为 79 组） |
| 2 | 指标污染消零 | `/actuator/prometheus` | `uri="/error"` = **0**、完成计时器 `uri="UNKNOWN"` = **0**（Wave 2B 两条污染系列已消失） |
| 3 | Flyway 重建 | `docker compose -p stownest down -v` + 冷启动 | **V1→V2(devdata)→V3→V4 全部 success**，零 checksum 冲突 |
| 3 | V4 索引/表 | `\d+ items` / `\d+ media_assets` | `idx_items_embedding_hnsw(m=16,ef_construction=64)`、`idx_items_missing_embedding`、`media_assets` + 4 索引 + CHECK 全部就绪 |
| 3 | HNSW 命中 | `EXPLAIN (ANALYZE)` | 纯 ANN top-30 **走 `Index Scan using idx_items_embedding_hnsw`**，1.37 ms（seq scan 16.73 ms，4 万行 × 1024 维） |
| 3 | `hnsw.iterative_scan` | `SET LOCAL` + `SHOW` + PG 语句日志 | 事务内 `relaxed_order`；后端真实下发该语句（PID 111 日志紧随其后执行 RRF CTE） |
| 3 | 异步回填 / 补偿幂等 | 活体 + 定时任务 | 入库后 **23 ms** 内完成 AFTER_COMMIT 回填；补偿任务首轮补 2 条、次轮 **0** 条、行数不变 |
| 3 | ARCH-05 + 换图 P1 | 31 项活体断言脚本 | **31/31 PASS**（presign 强校验 / 越权 403 / TMP→ACTIVE / 换图新 ACTIVE 旧 DELETED / 删物 DELETED / GC 不误删） |
| 4 | Testcontainers IT | `.\mvnw.cmd -pl stownest-api -am verify` | **BUILD SUCCESS**：既有单测 **63** + 新增 IT **11**（5+2+4）全绿 |
| 4 | IT 不污染 `test` 阶段 | `.\mvnw.cmd test` | **BUILD SUCCESS**，仍只跑 63 项单测，不起 Docker |
| 5 | CI 静态核验 | `grep` / `file` / `grep -qU $'\r'` | `STOWNEST_LOGIN_IP_LIMIT: '400'` 已配 → ✓；`deploy/` `:latest` = **0** → ✓；`scripts/ops/*.sh` 4/4 **LF** → ✓ |
| 5 | 容灾演练 | `pg-backup.sh` + `pg-restore-verify.sh` | **PASS**：临时 PG17 还原容器 → 扩展/Flyway/media_assets/HNSW 断言全绿 → `trap` 销毁，`docker ps -a` 无残留 |
| 新发现 | Jackson 3 原始类型缺省 400 | 活体复现 | 见 §7.1（P3，客户端缺省 `seasonal` 即 400） |
| 新发现 | 媒体 URL 未出 API | 代码 + 契约核对 | 见 §7.2（P3，ARCH-05 客户端链路缺口） |

**本次改动（未 push）**：前端单测边界 1 处、E2E 守卫翻转 1 处、Testcontainers IT 套件（3 类 + 1 基类 + `pom.xml`）、本报告。业务源码、`scripts/ops/`、`deploy/` **零改动**。

---

## 1. 任务一：QA-BUG-020 守卫翻转 + 前端单测复核

### 1.1 步骤 1 —— 先跑真浏览器，让旧 `test.fail()` 按设计变红

命令：

```bash
cd tests/e2e
npx playwright test specs/06-qa-bug-020-expiry-days-submit.spec.ts --reporter=list
```

输出（完整摘录）：

```
Running 5 tests using 1 worker

  ok 1 [android-compact] › specs\06-qa-bug-020-expiry-days-submit.spec.ts:29:3 › QA-BUG-020 (expected red) · 手动填写距过期天数后入库 › 填入手动过期天数后提交应关闭弹窗并入库 (7.3s)
  ok 2 [android-golden]  › ... (7.4s)
  ok 3 [android-standard] › ... (7.8s)
  ok 4 [tablet-portrait]  › ... (7.8s)
  ok 5 [desktop-preview]  › ... (7.5s)

  1) [android-compact] › specs\06-qa-bug-020-expiry-days-submit.spec.ts:29:3 › QA-BUG-020 (expected red) · 手动填写距过期天数后入库
    Expected to fail, but passed.
    attachment #1: screenshot (image/png) ── test-results\06-qa-bug-020-...-android-compact\test-failed-1.png
  2) [android-golden]   Expected to fail, but passed.
  3) [android-standard] Expected to fail, but passed.
  4) [tablet-portrait]  Expected to fail, but passed.
  5) [desktop-preview]  Expected to fail, but passed.

  5 failed
    [android-compact] [android-golden] [android-standard] [tablet-portrait] [desktop-preview]
    全部 "Expected to fail, but passed."
```

结论：**真实浏览器里 `.trim()` 崩溃已不存在**，`5b57e91` 的 `parseExpireDays()` 修复生效，守卫按设计自动变红（`test-results/` 下每视口一张 `test-failed-1.png` 存档）。

### 1.2 步骤 2 —— 移除 `test.fail()`，改为正向回归断言

`tests/e2e/specs/06-qa-bug-020-expiry-days-submit.spec.ts` 重写为 6 条正向用例（每个视口 6 条 × 5 视口）：

| # | 用例 | 覆盖点 |
| :-- | :--- | :--- |
| 1 | 正整数天数 20 → 提交成功、弹窗关闭、物品入清单且零 `pageerror` | 缺陷主路径（离线 mock 模式） |
| 2 | 不填过期天数（空值）→ 提交成功 | 可选字段边界（`parseExpireDays('') → null`） |
| 3 | 非法输入 `0` / `-5` → 不抛 `TypeError`，被原生 `min="1"` 拦截；改 `7` 后可继续提交 | 0 / 负数边界 + 守卫不阻断主流程 |
| 4 | 非数字输入 → `type="number"` 归零为 `''`，提交仍成功 | 非数字边界 |
| 5 | **在线模式**抓包：`POST /households/1001/items` 报文 `expireDays` 为 **number 20** | 证明数值转换后落到 API 的是数字而非字符串 |
| 6 | 在线模式不填 → 报文 `expireDays` 为 **null** | 缺省语义（不是 `''`、不是 `undefined`） |

实测：

```
Running 30 tests using 1 worker
  30 passed (3.5m)
```

### 1.3 步骤 3 —— `PhotoScanModal.spec.ts` 数值型 expireDays 边界复核

**复核结论**：`5b57e91` 已补的用例（`7` / `30` / `14.9` / `0.5` / `0` / `-5` / 空白 / `abc`）覆盖了“浏览器 v-model 把 number 塞进 ref”的核心路径，但缺三类边界，本次补齐：

| 新增覆盖 | 断言 |
| :--- | :--- |
| `1`（模板 `min="1"` 下限）、`1000`（`max` 上限） | `expireDays: 1` / `1000` |
| `' 30 '`（前后空白）、`NaN`、`Infinity` | 依次 `30` / `null` / `null` |
| 新增独立用例：**完全不填**（真实用户最常见路径）→ `expireDays: null` | 断言 `createItem` 收到 `null` |
| 新增独立用例：**直接向 ref 塞 number 42**（等价 `v-model.number`） | 断言 `expireDays: 42`，不再触碰字符串方法 |

命令与结果：

```
$ pnpm test
 Test Files  5 passed (5)
      Tests  39 passed (39)          ← 基线 38，本次 +1
   Duration  1.06s
（无 unhandled rejection）
```

> 根因复核：happy-dom 不做 `type="number"` 的数值转换，因此单测必须**显式喂 number** 才能守住该缺陷；本次两条新用例分别走「完全不填」与「ref 直塞数值」两个方向，属单测层的加固，非重复覆盖。

### 1.4 前端门禁

```
$ pnpm type-check
（无输出，0 error）

$ pnpm build
✓ 1796 modules transformed.
dist/index.html                       0.83 kB │ gzip:  0.46 kB
dist/assets/index-lwbHKjkJ.css       36.37 kB │ gzip:  8.01 kB
dist/assets/web-BnA6eF6b.js           0.89 kB │ gzip:  0.45 kB
dist/assets/web-DPTN9vRe.js           4.43 kB │ gzip:  1.28 kB
dist/assets/vendor-icons-C1fGEf7w.js  6.27 kB │ gzip:  2.53 kB
dist/assets/vendor-telemetry-*.js    35.28 kB │ gzip: 10.07 kB
dist/assets/vendor-vue-Bj_qlucu.js   75.37 kB │ gzip: 29.62 kB
dist/assets/index-DflZKkoP.js       132.61 kB │ gzip: 41.08 kB
dist/assets/vendor-three-Hd81igrT.js 536.80 kB │ gzip:132.79 kB
✓ built in 435ms
```

拆包基线不变：4 组 vendor 分包 + index 仍在，`vendor-three` 536.80 kB 触发既有 `chunkSizeWarningLimit: 500` 提示（与 Wave 2B 一致，非回归）。

---

## 2. 任务二：QA-BUG-021 SSE 断连与 Prometheus 复验

### 2.1 活体后端启动（显式 `STOWNEST_LOGIN_IP_LIMIT=400`）

```bash
STOWNEST_LOGIN_IP_LIMIT=400 java -jar stownest-api-0.1.0-SNAPSHOT.jar > /tmp/server-e2e.log 2>&1 &
# GET /api/v1/health → 200 {"code":"OK",...,"status":"UP"}
```

> 若不设该值（默认 20 次/300 s/IP），单回环多上下文自动登录会被打满 → 前端回退 mock → `02-sse-dual-context-sync` 假绿/假红。

### 2.2 全量 Playwright E2E（5 视口矩阵）

```bash
cd tests/e2e && npx playwright test --reporter=list
...
  15 skipped
  75 passed (9.5m)        # 0 failed
```

- `15 skipped` = `05-visual-golden-screenshots` 在 `android-compact / android-standard / tablet-portrait` 三个非 Golden 视口的既定分流。
- 基线对比：Wave 2B 为 50 passed / 15 skipped；本次 06 规格由 1 条扩到 6 条（×5 视口 = +25），故 **75 = 50 + 25**，无新增失败。
- 覆盖：`01` 4 项 UX 基线、`02` SSE 双上下文 + 屋企隔离、`03` 离线降级、`04` AI 429 降级、`05` 视觉门禁（18 张 Golden）、`06` QA-BUG-020 正向回归 6 条。

### 2.3 Golden Screenshots 零回退

```
tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/   18 个 PNG
  ok [android-golden]   Core 5 Golden Screenshots (01-splash ~ 05-photo-scan-modal)
  ok [android-golden]   Supplementary State 06/07/08/09
  ok [desktop-preview]  Core 5 Golden Screenshots (01-splash ~ 05-photo-scan-modal)
  ok [desktop-preview]  Supplementary State 06/07/08/09
```

9 态 × 2 冻结视口 = 18 张，`maxDiffPixelRatio: 0.015` 内全部通过，**零回退**。

### 2.4 QA-BUG-021 噪声消零（E2E 期间真实断连 + 定向复测）

E2E 期间 3 个浏览器上下文关闭会打断 SSE 长连接；此外追加一次**定向复现**：

```bash
# 1) 建立 SSE 连接后 3 秒强制断开（模拟客户端刷新）
timeout 3 curl -sN http://localhost:8080/api/v1/households/1001/events -H "Authorization: Bearer $TOKEN"
#    → event:connected / data:{"householdId":1001}
# 2) 断开后立即触发广播（入库 → item-changed 事件打到已死 emitter）
curl -s -X POST .../households/1001/items ... > /dev/null
```

日志核查（`/tmp/server-e2e.log`，含全量 E2E + 上述定向复现）：

```
AsyncRequestNotUsableException count: 0
HttpMessageNotWritableException count: 0
ERROR lines total:                  0
```

对比 Wave 2B：单次 E2E 曾产生 **79 组** 上述异常对（`ERROR` 刷屏）。**现已归零**。

### 2.5 `/actuator/prometheus` 指标污染消零

```
GET /actuator/prometheus                 → 1449 条时间序列（E2E 后）/ 1522 条（断连复测后）
grep -c 'uri="/error"'                   → 0
完成计时器 http_server_requests_seconds_* 中 uri="UNKNOWN" → 0
任意 counter 中 uri="UNKNOWN"            → 0
```

完成计时器（`http_server_requests_seconds_count`）的 9 条序列，取值全部为模板路径：

```
uri="/actuator/prometheus"
uri="/api/v1/auth/login"
uri="/api/v1/health"
uri="/api/v1/households/{householdId}/events"          (2 条：SSE 正常结束/中止)
uri="/api/v1/households/{householdId}/items/{itemId}/return"
uri="/api/v1/households/{householdId}/items/{itemId}/take"
uri="/api/v1/households/{householdId}/snapshot"
uri="/api/v1/telemetry/frontend"
```

**唯一残留的 `UNKNOWN`** 出现在 `http_server_requests_active_seconds_*`（Micrometer **in-flight 长任务计时器**，即抓取瞬间仍活跃的请求），共 2 个逻辑序列（GET/POST）× 31 个桶 = 64 行，`gcount=1`、`gsum≈0.12s`：

```
http_server_requests_active_seconds_gcount{method="GET",status="200",uri="UNKNOWN"} 1
http_server_requests_active_seconds_gsum{method="GET",status="200",uri="UNKNOWN"} 0.1225435
```

判定：该标签来自「路由尚未解析即创建的活动计时器」这一 Micrometer 固有行为，与 QA-BUG-021 的 `/error` 分发污染**不同源**，不随请求结束留存；完成计时器与全部 counter 中 `/error` 与 `UNKNOWN` **均为 0**。Wave 2B 的 1736 条序列基线中两条污染系列已消失。

---

## 3. 任务三：Flyway V4 重建 + 活体 ARCH-04 / ARCH-05 + 换图 P1

### 3.1 卷清理与冷启动迁移

```bash
docker compose -p stownest down -v
#  → Removed: stownest-postgres / stownest-redis / stownest-s3
#  → Removed volumes: stownest_stownest_pgdata / stownest_stownest_redis / stownest_stownest_s3data
#  → Removed network: stownest_default
docker compose -p stownest up -d postgres redis s3     # pgvector/pgvector:pg17(17.12) + redis:7 + rustfs
STOWNEST_LOGIN_IP_LIMIT=400 java -jar stownest-api-0.1.0-SNAPSHOT.jar
```

Flyway 日志（`dev` profile，`classpath:db/migration,classpath:db/devdata`）：

```
Successfully validated 4 migrations
Migrating schema "public" to version "1 - init schema"
Migrating schema "public" to version "2 - seed demo data"
Migrating schema "public" to version "3 - security and auth hardening"
Migrating schema "public" to version "4 - search hnsw and media assets"
DB: relation "idx_items_household_comp" already exists, skipping   ← V4 使用 IF NOT EXISTS，幂等
DB: relation "idx_items_household_expire" already exists, skipping
Successfully applied 4 migrations to schema "public", now at version v4
Started StownestApplication in 6.409 seconds
ItemEmbeddingBackfillJob - Backfilled embeddings for 24 item(s) using model mock-embedding-v1-1024
```

台账核对：

```
 installed_rank | version |         description          | success |  checksum
----------------+---------+------------------------------+---------+-------------
              1 | 1       | init schema                  | t       |  1852832703
              2 | 2       | seed demo data               | t       |  1891079859
              3 | 3       | security and auth hardening  | t       | -1209769709
              4 | 4       | search hnsw and media assets | t       |    52217517
```

**零 checksum 冲突**；V4 的 `IF NOT EXISTS` 让「V1 已建的同名索引」不报错而只告警。

### 3.2 V4 索引 / 表实证

`\d+ items`（真实列，**无 `status` 列**——V4 复合索引已按 `taken_by_user_id / seasonal / expire_at` 对齐）：

```
"idx_items_category_trgm"      gin (category gin_trgm_ops)
"idx_items_embedding_hnsw"     hnsw (embedding vector_cosine_ops) WITH (m='16', ef_construction='64')
"idx_items_embedding_version"  btree (embedding_model_version, id)
"idx_items_household_comp"     btree (household_id, compartment_id)
"idx_items_household_expire"   btree (household_id, expire_at) WHERE expire_at IS NOT NULL
"idx_items_household_seasonal" btree (household_id, id DESC) WHERE seasonal = true
"idx_items_household_taken"    btree (household_id, taken_by_user_id) WHERE taken_by_user_id IS NOT NULL
"idx_items_missing_embedding"  btree (household_id, id) WHERE embedding IS NULL
```

`\d+ media_assets`：

```
 id | object_key | household_id | ref_item_id | content_type | content_length |
 status(VARCHAR(16) DEFAULT 'TMP' CHECK IN ('TMP','ACTIVE','DELETED')) | created_at | confirmed_at | deleted_at
Indexes:
  media_assets_pkey
  media_assets_object_key_key  UNIQUE
  idx_media_assets_household_status  btree (household_id, status, created_at)
  idx_media_assets_ref_item          btree (household_id, ref_item_id) WHERE ref_item_id IS NOT NULL
  idx_media_assets_tmp_gc            btree (created_at) WHERE status='TMP'
  idx_media_assets_deleted_gc        btree (deleted_at) WHERE status='DELETED' AND deleted_at IS NOT NULL
Constraints: media_assets_status_check (TMP/ACTIVE/DELETED)、household FK ON DELETE CASCADE、ref_item FK ON DELETE SET NULL
```

### 3.3 HNSW 命中与 `hnsw.iterative_scan`

**（a）索引可用性（纯 ANN 路径）** —— 造 40,000 行 × 1024 维语料（4,000 + 36,000 两批，独立 scratch 屋企，验证后已清理）：

```sql
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT i.id, (i.embedding <=> CAST((SELECT array_agg(0.5)::real[] FROM generate_series(1,1024)) AS vector)) AS dist
FROM items i WHERE i.embedding IS NOT NULL
ORDER BY i.embedding <=> CAST(...) LIMIT 30;
```

```
 Limit (actual time=1.070..1.291 rows=30 loops=1)
   ->  Index Scan using idx_items_embedding_hnsw on items i (actual time=1.069..1.287 rows=30 loops=1)
         Order By: (embedding <=> ((InitPlan 1).col1)::vector)
 Execution Time: 1.370 ms
```

对照：同数据量强关索引后 `Seq Scan on items ... Execution Time: 16.730 ms` → **走索引，约 12× 加速**。

**（b）带 `household_id` 过滤的 `vec_hits` CTE（多租户真实形态）**：

| 场景 | 计划 | 耗时 |
| :--- | :--- | :--- |
| 4 万行中取 4,000 行租户（10% 选择率） | `Bitmap Index Scan on idx_items_household_comp` → `Bitmap Heap Scan` → top-N Sort | 23.2 ms |
| 4 万行中取 24 行租户（0.06%） | `Index Scan using idx_items_household_comp` → Sort | 0.77 ms |

结论与风险：**HNSW 索引本身可用且被纯 ANN 路径命中**；但在「先按 `household_id` 精确过滤、再取 top-30」的形态下，PG17 规划器在 4 万行量级选择 btree 精确过滤 + top-N 排序更划算（对单租户 4,000 行仅 23 ms）。即 `vec_hits` 当前实际计划**不必然**落在 HNSW 上——属优化空间，非功能缺陷（见 §7.4）。`SET LOCAL hnsw.iterative_scan = relaxed_order` 的作用是在规划器**选择** HNSW 时允许带过滤的宽松迭代扫描，不改变成本模型选择。

**（c）`SET LOCAL hnsw.iterative_scan = relaxed_order` 生效性**：

```sql
BEGIN; SET LOCAL hnsw.iterative_scan = relaxed_order; SHOW hnsw.iterative_scan; ROLLBACK;
 hnsw.iterative_scan
---------------------
 relaxed_order
```

> 环境注记：新建会话直接 `SHOW hnsw.iterative_scan` 会报 `unrecognized configuration parameter`——pgvector 的 GUC 在扩展库首次加载时注册，需先触达任一 vector 类型/函数（本报告先执行 `select '[1,2,3]'::vector`），之后 `SHOW` 正常返回默认 `strict_order`。

**（d）后端确实下发该语句**：打开 `log_statement=all` 后调用 `GET /households/1001/items/search?q=药`，PostgreSQL 日志同一后端会话（PID 111）连续记录：

```
LOG:  execute <unnamed>: SET LOCAL hnsw.iterative_scan = relaxed_order
LOG:  execute <unnamed>: WITH kw_hits AS (
	    SELECT i.id, ROW_NUMBER() OVER (ORDER BY CASE WHEN i.name ILIKE ...
```

即 `ItemDomainService.searchItems → readOnlyTxTemplate → ItemMapper.enableHnswIterativeScan()` 与 RRF 查询处于**同一事务/同一会话**，顺序正确。RRF 检索功能活体验证：

```
GET /api/v1/households/1001/items/search?q=药
{"code":"OK","data":[{"name":"布洛芬缓释胶囊","roomName":"主卧","furnitureName":"药箱抽屉"}, ... ]}
```

### 3.4 AFTER_COMMIT 异步回填 + 补偿任务幂等

**（a）写入即回填（AFTER_COMMIT + 虚拟线程）**：

```
POST /households/1001/items  → 200 item.id=40033
items 表:  created_at = 2026-12-10 08:41:33.11919+00
          updated_at = 2026-12-10 08:41:33.142369+00     ← 晚 23 ms，由 updateEmbedding 写入
          embedding_model_version = mock-embedding-v1-1024, embedding NOT NULL（首轮轮询即已回填）
```

**（b）补偿任务幂等**（清空 2 条历史记录的向量后连续观测 14 轮，每 10 s 一轮）：

```
== t0 08:41:52 清空 items 1,2 的 embedding
t+10s ... t+50s   pending=2  rebackfilled_ids=[]
t+60s             pending=0  rebackfilled_ids=[1,2]      ← 定时任务补齐（日志 "Backfilled embeddings for 2 item(s)"）
t+70s ... t+140s  pending=0  rebackfilled_ids=[1,2]      ← 连续 9 轮无重复写入
items 行数不变：25|25|25（total | embedding not null | version 匹配）
```

后端日志仅 3 条回填记录（启动 24 条、scratch 语料 50 条、幂等验证 2 条），此后无重复刷写 → **幂等成立**。

### 3.5 ARCH-05 + 换图 P1（`7d02f9d`）全链路活体断言

脚本（`/tmp/qa/media-smoke.mjs`，真实直传 RustFS + DB 取证，未入库仓库）：**31/31 PASS**。

```
PASS  A1 presign 合法入参 200 且生成 tmp/ 前缀对象键
PASS  A2 contentLength 0B → 400          「图片大小须在 1B 至 10MB 之间」
PASS  A2 contentLength 1B → 200          （下边界放行）
PASS  A2 contentLength 10MB → 200        （上边界放行）
PASS  A2 contentLength 10MB+1 → 400
PASS  A2 contentLength -1 → 400
PASS  A3 contentLength 缺失 → 400
PASS  A4 MIME application/x-msdownload → 400  「仅支持 jpeg/png/webp/heic 图片格式」
PASS  A4 MIME text/plain → 400
PASS  A4 MIME video/mp4 → 400
PASS  A5 MIME image/jpeg|png|webp|heic → 200   （白名单 4/4 放行）
PASS  B1 预签名 PUT 直传 RustFS 200
PASS  B2 presign 后台账立即记 TMP
PASS  B3 入库后媒体由 TMP 转正为 ACTIVE 且键迁到 confirmed/households/1001/202612/...
PASS  B4 ACTIVE 媒体 presign-read 200
PASS  B5 跨屋企 presign-read（以 1002 路径读 1001 对象）→ 403 HOUSEHOLD_ACCESS_DENIED
PASS  B6 路径穿越 confirmed/households/1001/../1002/evil.jpg → 403
PASS  C1 新图预签名 PUT 200
PASS  C2 换图接口 PUT /items/{id}/photo 200
PASS  C3 换图后新图为 ACTIVE（confirmed/ 前缀）
PASS  C4 新图 presign-read 200                     ← P1 核心：换图不误删新图
PASS  C5 旧图台账 DELETED 且 presign-read 404       ← P1 核心：旧图正确淘汰
PASS  C6 重复提交同一 key 后新图仍 ACTIVE 且可读（不自删）
PASS  C7 换图后该物品 ACTIVE 媒体恰好 1 条
PASS  D1 删物后该物品全部媒体台账 DELETED（rows=["DELETED","DELETED"]）
PASS  D2 删物后其媒体 presign-read 404
PASS  D3 同屋企其它在用媒体不受影响（presign-read 200）
PASS  E1 在用 ACTIVE 媒体不落入 72h DELETED GC 候选集（candidates=0）
```

台账侧证（`media_assets`）：旧图行 `status=DELETED, deleted_at NOT NULL`；新图行 `status=ACTIVE, confirmed_at NOT NULL`，且该物品 `ACTIVE` 恰好 1 行 —— 证明 `markObjectDeleted`（单行）+ `markItemMediaDeletedExcluding`（保留 confirmedKey）语义拆分正确。

---

## 4. 任务四：Testcontainers `*IT.java` 集成测试沉淀（关闭 PM R-18）

### 4.1 新增文件

| 文件 | 作用 |
| :--- | :--- |
| `apps/server/stownest-api/src/test/java/com/stownest/api/it/AbstractStownestIT.java` | 基类：`pgvector/pgvector:pg17` + `redis:7-alpine` **单例容器**（手动 `start()`，避免基类 `@Container` 在每个测试类结束被停掉）、`@SpringBootTest(RANDOM_PORT)`、JDK `HttpClient` 直连真实端点、`@DirtiesContext(AFTER_CLASS)` 防上下文串用 |
| `.../it/SecurityRbacArgon2AndRateLimitIT.java` | Argon2id 惰性升级、跨屋企 IDOR 403（快照/清单/写入/储物格/媒体读）、乐观锁 409、登录限流 429 |
| `.../it/FlywayHnswEmbeddingIT.java` | Flyway V1~V4 + HNSW/缺失向量/媒体台账索引、RRF 混合检索与屋企隔离、`SET LOCAL hnsw.iterative_scan` 事务内生效、ANN 计划命中 HNSW、补偿回填幂等 |
| `.../it/MediaLifecycleAndPresignIT.java` | presign 强校验（contentLength 1B~10MB / MIME 白名单）、`TMP → ACTIVE → 换图(新 ACTIVE/旧 DELETED) → 删物 DELETED`、GC 不误删在用媒体、越权 403 |
| `apps/server/stownest-api/pom.xml` | **test 作用域**依赖 `testcontainers` / `testcontainers-junit-jupiter` / `testcontainers-postgresql`（版本由 `spring-boot-dependencies` 的 `testcontainers.version=2.0.5` 管理）+ `maven-failsafe-plugin`（`include **/*IT.java`，绑定 `integration-test`/`verify`） |

> **Surefire/Failsafe 分工**：Surefire 默认 include 为 `*Test / Test* / *Tests / *TestCase`，`*IT.java` 不在其中；Failsafe 默认 include `*IT.java` 并绑定到 `integration-test`/`verify`。因此 `mvnw test` **不会**启动 Docker、仍只跑 63 项单测；`mvnw verify` 才执行 IT。业务主干源码 **零改动**。

### 4.2 运行命令与实测结果

```bash
# 单测（不启容器，验证不污染 test 阶段）
cd apps/server && .\mvnw.cmd test
  [stownest-auth  ] Tests run: 4
  [stownest-domain] Tests run: 30
  [stownest-api   ] Tests run: 29
  合计 Tests run: 63, Failures: 0, Errors: 0, Skipped: 0
  BUILD SUCCESS

# 单测 + Testcontainers IT 全量
cd apps/server && .\mvnw.cmd -pl stownest-api -am verify
  [单元测试] Tests run: 4 + 30 + 29 = 63, Failures: 0, Errors: 0, Skipped: 0
  [IT] Tests run: 5, Failures: 0, Errors: 0, Skipped: 0 -- in com.stownest.api.it.FlywayHnswEmbeddingIT (12.97 s)
  [IT] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0 -- in com.stownest.api.it.MediaLifecycleAndPresignIT (2.35 s)
  [IT] Tests run: 4, Failures: 0, Errors: 0, Skipped: 0 -- in com.stownest.api.it.SecurityRbacArgon2AndRateLimitIT (1.41 s)
  [IT] 合计 Tests run: 11, Failures: 0, Errors: 0, Skipped: 0
  BUILD SUCCESS

# 也可只跑 IT
.\mvnw.cmd -pl stownest-api -am verify -DskipTests=false -Dit.test=SecurityRbacArgon2AndRateLimitIT
```

### 4.3 各 IT 用例结论

**SecurityRbacArgon2AndRateLimitIT（4/4）**

| 用例 | 断言要点 | 结果 |
| :--- | :--- | :--- |
| `argon2idLazyUpgradeOnlyOnSuccessfulLogin` | 种子哈希 64 位 ≠ `$argon2id$`；demo 登录后变 `$argon2id$`；**mom 未登录哈希不变**（惰性）；mom 登录后升级 | ✅ |
| `crossHouseholdIdorReturns403` | 非成员读 9101 快照/清单 → 403 `HOUSEHOLD_ACCESS_DENIED`；写 9101 → 403；1001 传 9101 储物格 → 403；9101 路径读 1001 媒体 → 403 | ✅ |
| `staleExpectedVersionReturns409` | `expectedVersion+99` → 409 `CONFLICT` 且版本不推进；正确版本 → 200 且 version+1；再 return 还原 | ✅ |
| `loginIpRateLimitReturns429` | 第 1~3 次错密码 → 401，第 4 次 → **429** + `Retry-After` + `TOO_MANY_REQUESTS` | ✅ |

**FlywayHnswEmbeddingIT（5/5）**

| 用例 | 结论 |
| :--- | :--- |
| `flywayV1ToV4AppliedAndArchIndexesReady` | history ≥4 条且 `1,2,3,4` 全部 success；HNSW DDL 含 `using hnsw`、`vector_cosine_ops`、`m='16'`、`ef_construction='64'`；items 7 条索引 + media_assets 4 条索引 + CHECK 存在；items 列含 `taken_by_user_id/seasonal/expire_at` 且**无 `status`** ✅ |
| `hybridSearchFusesKeywordAndVectorHits` | 关键词命中置顶、行唯一、JOIN 出房间名；不含 1002 物品；`vectorLiteral=null` 走纯关键词仍可召回 ✅ |
| `hnswIterativeScanRelaxedOrderIsAppliedInsideTransaction` | 事务内 `SHOW hnsw.iterative_scan = relaxed_order`；提交后回退 `strict_order`（`SET LOCAL` 作用域正确）✅ |
| `annQueryPlanUsesHnswIndex` | 造 320 行向量语料，事务内 `enable_seqscan=off` 后 `EXPLAIN` 含 `idx_items_embedding_hnsw` ✅ |
| `embeddingBackfillJobIsIdempotent` | 首轮 `>0`、次轮 **0**、`items` 行数不变、1001 全量行 version 匹配 ✅ |

**MediaLifecycleAndPresignIT（2/2）**

| 用例 | 结论 |
| :--- | :--- |
| `presignEnforcesContentLengthAndMimeWhitelist` | 0 / 10MB+1 / -1 / 缺失 → 400；`application/x-msdownload`、`text/plain` → 400；`image/heic` 10MB 边界 → 200 且台账 `TMP`；跨屋企读 → 403；`../` 穿越 → 403 ✅ |
| `mediaLifecycleFromTmpToActiveAndReplacement` | TMP → 入库转正（`confirmed/households/1001/`，`copyObject` 被调用，原 `tmp/` 行迁走）→ 换图后**新图 ACTIVE + 200 / 旧图 DELETED + 404** → 重复提交同 key 不自删 → 删物后该物品媒体全 DELETED 且 404，同屋企在用媒体仍 200 → `cleanupExpiredDeletedObjects()` 返回 0（72h 宽限）→ `verifyReadable` 对已删对象抛「已删除」✅ |

---

## 5. 任务五：DEC-05 CI 与容灾脚本实测演练

### 5.1 静态核验

| 项 | 命令 | 结果 |
| :--- | :--- | :--- |
| CI 显式配置 `STOWNEST_LOGIN_IP_LIMIT=400` | `grep -n STOWNEST_LOGIN_IP_LIMIT .github/workflows/*.yml` | ✅ `ci-e2e-security.yml:57`（step 名）、`:60`（`STOWNEST_LOGIN_IP_LIMIT: '400'`）、`:65`（`STOWNEST_LOGIN_IP_LIMIT=400 nohup java -jar ...`） |
| `deploy/` 零 `:latest` | `grep -rn ":latest" deploy/` | ✅ 命中 0 行（`docker-compose.prod.yml` / `monitoring` / `redis-ha` 全部固定 tag） |
| `scripts/ops/*.sh` 全 LF | `grep -qU $'\r'` 逐个判定 + `file` | ✅ `pg-backup.sh` / `pg-restore-verify.sh` / `redis-backup.sh` / `rustfs-backup.sh` 4/4 LF（`Bourne-Again shell script, Unicode text, UTF-8 text executable`） |

### 5.2 备份 / 还原演练（本机 Docker 实跑）

```bash
# 备份（容器名/账号/目录通过环境变量注入，脚本零改动）
MSYS_NO_PATHCONV=1 PG_CONTAINER=stownest-postgres POSTGRES_USER=stownest POSTGRES_DB=stownest \
  BACKUP_ROOT="C:/Users/Benjamin/qa-drill2/backup" TEXTFILE_DIR="C:/Users/Benjamin/qa-drill2/textfile" \
  bash scripts/ops/pg-backup.sh

[pg-backup] Checking PostgreSQL readiness in container 'stownest-postgres'...
[pg-backup] Creating custom-format compressed pg_dump -> .../daily/stownest-20261210T090837Z.dump
[pg-backup] PASS: .../daily/stownest-20261210T090837Z.dump
# 产物：stownest-20261210T090837Z.dump（172,074 B）+ .dump.sha256 + textfile 指标
```

```bash
# 还原验证（临时 PG17 容器 + env 断言；VERIFY_IMAGE 指定本机已有 pgvector/pgvector:pg17）
MSYS_NO_PATHCONV=1 BACKUP_ROOT="C:/Users/Benjamin/qa-drill2/backup" TEXTFILE_DIR="C:/Users/Benjamin/qa-drill2/textfile" \
  VERIFY_IMAGE=pgvector/pgvector:pg17 POSTGRES_DB=stownest POSTGRES_USER=stownest POSTGRES_PASSWORD=verify_ephemeral_pwd \
  bash scripts/ops/pg-restore-verify.sh

[pg-restore-verify] Booting ephemeral verify container 'stownest-pg-verify-1796893718-2781' (pgvector/pgvector:pg17)...
[pg-restore-verify] Restoring dump: .../stownest-20261210T090837Z.dump
[pg-restore-verify] Executing SQL integrity & HNSW assertions...
[pg-restore-verify] PASS: backup '...' restored and passed all SQL + HNSW assertions.
```

断言覆盖：`vector` + `pg_trgm` 两扩展齐备、`flyway_schema_history` 无失败迁移、`media_assets` 表存在（V4）、`idx_items_embedding_hnsw` **有效（indisvalid=true）**、`users/households/items` 非空。

`trap` 销毁验证：

```
docker ps -a | grep stownest-pg-verify     → 无输出（无残留还原容器）✅
# 且在一次「中途失败」的运行中同样无残留（见 §6 Windows 兼容坑）
```

指标产物：

```
stownest_pg_backup_last_success_timestamp 1796893718
stownest_pg_backup_verify_success{env="prod"} 1
```

### 5.3 ⚠️ Windows Git-Bash 兼容坑（未代改 `scripts/ops/`，仅上报）

| 现象 | 根因 | 最小修补建议（供 Owner 决定） |
| :--- | :--- | :--- |
| 用 POSIX 路径（`/tmp/...`）时 `docker cp` 报 `GetFileAttributesEx C:\tmp\qa: The system cannot find the file specified.` | MSYS 把 `/tmp/...` 转成 `C:\tmp\...`，与真实临时目录不一致 | 演练时改用 Windows 风格路径 + `MSYS_NO_PATHCONV=1`（本次即如此通过） |
| `docker exec ... pg_restore ... /tmp/restore.dump` 报 `could not open input file "C:/Users/.../Temp/restore.dump"` | MSYS 把**容器内**路径 `/tmp/restore.dump` 也做了路径转换 | 在脚本头部加 `export MSYS_NO_PATHCONV=1`（仅 MSYS 环境生效，Linux CI 无副作用）；或容器内改用绝对路径变量并加引号规避 |
| `VERIFY_IMAGE` 默认 `pgvector/pgvector:0.8.0-pg17` 本机/CI 未必有 | 默认镜像 tag 与 `docker-compose.yml` 的 `pg17` 不一致 | 统一为 `pgvector/pgvector:pg17` 或显式拉取，避免 `docker run` 拉取失败 |

> 三种情况均可通过环境变量绕过，**不影响脚本在生产 Linux 环境的行为**；本次未修改 `scripts/ops/`。

---

## 6. 遗留风险与新发现缺陷

### 6.1 【新发现】Jackson 3 原始类型缺省即 400，API 契约变脆（P3）

- 复现（活体后端，`f7ae0db`）：

```bash
POST /api/v1/households/1001/items  {"compartmentId":10001,"name":"缺省 seasonal","category":"日用"}
→ 400 {"code":"BAD_REQUEST","message":"请求体格式不合法"}

POST 同上 + "seasonal":false
→ 200
```

- 服务端真实异常（`logging.level.org.springframework.web=DEBUG`）：

```
HttpMessageNotReadableException: JSON parse error:
Cannot map `null` into type `boolean`
(set `DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES` to 'false' to allow)
```

- 根因：Spring Boot 4 / Jackson 3 默认开启 `FAIL_ON_NULL_FOR_PRIMITIVES`，而 `CreateItemRequest` 的 `seasonal` 是原始 `boolean`；请求体省略该字段时被当作 `null` 注入 → 反序列化失败。
- 影响：现有 App/Web 客户端始终显式发送 `seasonal`，故现网不受影响；但任何第三方/脚本/未来端省略该可选字段都会得到 400 而非默认 `false`。
- 最小修复建议（业务源码，QA 未改）：`CreateItemRequest` 用 `Boolean seasonal` 并在服务层 `Boolean.TRUE.equals(...)`；或 `application.yml` 增加 `spring.jackson.deserialization.fail-on-null-for-primitives: false`。**建议随 PR-A3 一并处理**，并同步补 IT 用例。

### 6.2 【新发现】ARCH-05 媒体读路径在客户端侧无消费者（P3，集成缺口）

- `SpaceDtos.ItemDto`（`apps/server/stownest-domain/.../dto/SpaceDtos.java:75-89`）与 snapshot DTO **均不含** `photoUrl` / 预签名读地址；`apps/mobile/src` 全量 grep **无** `presign` / `presign-read` / `photoUrl` 引用。
- 结论：`media_assets` 台账与 `presign-read` 已能正确服务图片（本报告 §3.5 全部通过），但**前端目前拿不到 object_key，也无法渲染物品照片**；`GET /media/presign-read` 属「已建好但未接入」的能力。
- 建议：PR-A3 在 snapshot/item DTO 增加 `photoObjectKey`（或直接下发短期 `photoReadUrl`），前端在物品卡片/详情消费；同时在 05 视觉基线里补一张「有照片的物品」截图。
- 本次未改业务源码，仅记录。

### 6.3 HNSW 索引在多租户过滤形态下未必然命中（P3，优化建议）

见 §3.3（b）：4 万行语料下，`vec_hits`（`WHERE household_id=? AND embedding IS NOT NULL ORDER BY <=> LIMIT 30`）由规划器选择 `idx_items_household_comp` + top-N 排序；HNSW 仅在纯 ANN 路径被选中（1.37 ms vs 16.73 ms）。当前单租户 4,000 行仅 23 ms，可接受；若单租户物品规模上升（>10 万），建议评估 `vec_hits` 改为「先 ANN 全局 top-K 再租户过滤」或为高频租户开 partial HNSW 索引，并用 `hnsw.iterative_scan=relaxed_order` 保证召回。

### 6.4 其它遗留

1. **`uri="UNKNOWN"` 在 in-flight 计时器上仍存在**（2 个逻辑序列，见 §2.5）。不影响错误口径与告警（`http_server_requests_seconds` 已干净），但若后续把 `http_server_requests_active_seconds` 纳入 SLO 面板，需排除该标签。
2. **`05` 视觉门禁只在 2 个 Golden 视口运行**（既有设计，15 skipped 为既定分流）；新增视口若纳入门禁需重新建档。
3. **Testcontainers IT 依赖 Docker**：CI 需保证 Docker 可用（当前 `ci-server.yml` 若仅跑 `mvnw test` 则不会触发 IT）。建议在 CI 增加 `mvnw -pl stownest-api -am verify` 步骤（或独立 IT job），否则 R-18 的自动化收益只在本地生效。
4. **IT 数据与 devdata 共用**（`db/devdata` 参与 Flyway），`FlywayHnswEmbeddingIT` 会插入 320 行 `QA-ANN-*` 语料（仅存在于一次性容器内，随容器销毁）。如需更纯粹，可后续引入 `db/testdata` 或 `@Sql` 清理。

---

## 7. 复现指引（命令清单）

```bash
# 0. 基线核对
git rev-parse HEAD            # f7ae0db7d722eea523c248b0856f250c49a2b120
git log --oneline -3

# 1. 前端
cd apps/mobile && pnpm install --frozen-lockfile
pnpm type-check && pnpm build && pnpm test

# 2. E2E（先起活体后端 + vite）
docker compose -p stownest down -v
docker compose -p stownest up -d postgres redis s3
cd apps/server && ./mvnw.cmd -q -DskipTests package
STOWNEST_LOGIN_IP_LIMIT=400 java -jar stownest-api/target/stownest-api-0.1.0-SNAPSHOT.jar &
cd apps/mobile && pnpm dev &          # 5173，代理 /api → 8080
cd tests/e2e && pnpm install --frozen-lockfile && npx playwright test --reporter=list

# 3. 指标与日志
grep -c AsyncRequestNotUsableException /tmp/server-e2e.log      # 0
grep -c HttpMessageNotWritableException /tmp/server-e2e.log     # 0
curl -s http://localhost:8080/actuator/prometheus | grep -c 'uri="/error"'   # 0

# 4. 后端单测 / IT
cd apps/server && ./mvnw.cmd test                              # 63
./mvnw.cmd -pl stownest-api -am verify                         # 63 + 11 IT

# 5. 容灾演练（Windows Git-Bash 需 MSYS_NO_PATHCONV=1 + Windows 风格路径）
MSYS_NO_PATHCONV=1 PG_CONTAINER=stownest-postgres POSTGRES_USER=stownest \
  BACKUP_ROOT="C:/Users/Benjamin/qa-drill2/backup" TEXTFILE_DIR="C:/Users/Benjamin/qa-drill2/textfile" \
  bash scripts/ops/pg-backup.sh
MSYS_NO_PATHCONV=1 BACKUP_ROOT="C:/Users/Benjamin/qa-drill2/backup" \
  TEXTFILE_DIR="C:/Users/Benjamin/qa-drill2/textfile" VERIFY_IMAGE=pgvector/pgvector:pg17 \
  POSTGRES_USER=stownest bash scripts/ops/pg-restore-verify.sh
docker ps -a | grep stownest-pg-verify      # 应为空
```

---

## 8. 收尾说明

- 本报告所有命令、日志、SQL 输出均来自本工作区实跑，未做任何美化。
- **未 push、未发起 PR**；PO 的 master 工作区未被修改；业务源码 / `scripts/ops/` / `deploy/` **零改动**。
- 收工前已停止本 worktree 内的 `vite`（5173）与 Spring Boot（8080）进程，`git status --short` 为空。
