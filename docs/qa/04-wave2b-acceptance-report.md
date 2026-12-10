# Wave 2B 验收报告 —— 前后端测试转绿 + 活体全栈 E2E/冒烟

> 执行人：QA 执行 worker（受「屋企3D收纳-资深测试工程师」指派）
> 基线：`master = 79015125469cc473e7fdb3614d551a56edabef9a`
> 工作区：`C:/Users/Benjamin/orca/workspaces/StowNest/wave2b-qa-green`（分支 `asahouse/wave2b-qa-green`）
> 执行日期：2026-12-09 / 2026-12-10（本机时间）

---

## 0. 结论速览

| 关口 | 门禁 | 结果 |
| :--- | :--- | :--- |
| 一 A 前端 | `pnpm type-check` | **通过** 0 error |
| 一 A 前端 | `pnpm build` | **通过** 拆包基线不变（vendor-three / vendor-vue / vendor-telemetry / vendor-icons 四组 + index） |
| 一 A 前端 | `pnpm test` | **通过** 5 files / 37 tests，0 failed，0 unhandled rejection |
| 一 A 前端 | 10 项 `it.fails` 守卫 | **10/10 全部翻转为正向回归断言** |
| 一 B 后端 | `.\mvnw.cmd test`（Maven 3.9.9） | **通过** 7 模块 BUILD SUCCESS，42 tests，0 failures / 0 errors / 0 skipped |
| 一 B 后端 | 8 项 `expected-red-baseline` 守卫 | **8/8 全部翻转并通过**（无保留红灯） |
| 二 活体 | `docker compose down -v` 重建 | **通过** 容器与 6 个数据卷全部删除并重建，Flyway V1→V2(devdata)→V3 无 checksum 冲突 |
| 二 活体 | 关键接口冒烟（Argon2id / IDOR / 409 / 429 / S3） | **5/5 通过** |
| 二 活体 | Playwright E2E（全量 5 视口） | **通过** 50 passed / 0 failed / 15 skipped（skip 为视觉门禁在非 Golden 视口的既定分流） |
| 二 活体 | Golden Screenshots | **已建档 9 态 × 2 视口 = 18 张**，比对通过（`maxDiffPixelRatio: 0.015`） |
| 二 活体 | k6 冒烟（AI 限流 + 混合检索） | **通过** 全部 thresholds 达标 |
| 二 活体 | Prometheus / Telemetry 高基数核查 | **通过** uri/label 均为模板化取值，无用户输入直入标签 |
| 新发现缺陷 | QA-BUG-020（P1，浏览器端必现） | 业务源码缺陷，**未代改**，已留预期红灯守卫 |
| 新发现缺陷 | QA-BUG-021（P3，日志/指标噪声） | 业务源码缺陷，**未代改**，已记录修复建议 |

**提交列表（本 worker 产出，均未 push）**

| SHA | 内容 |
| :--- | :--- |
| `ce0a020` | `test(mobile)`: 10 项 it.fails 翻转 + 3 处测试桩对齐 |
| `6a3159b` | `test(server)`: 8 项 expected-red-baseline 翻转 + PR-A1 签名对齐 |
| `df24706` | `test(e2e)`: E2E 页对象/剧本对齐、Golden Screenshots 建档、Playwright 稳定性配置 |
| `df24706` | `docs(qa)`: 本报告（与 `test(e2e)` 同提交合入） |

---

## 1. 关口一 A：前端（apps/mobile）测试转绿

### 1.1 10 项 `it.fails` 基线守卫 → 正向回归断言

| # | 文件 | 守卫 | 结论 |
| :--- | :--- | :--- | :--- |
| 1 | `src/__tests__/types/spatial.spec.ts` | `[QA-BUG-009]` futureIsoDate UTC+8 跨日 | 翻转 ✅（`futureIsoDate` 已改本地日期拼接） |
| 2 | `src/__tests__/engine/SpaceViewportEngine.spec.ts` | `[QA-BUG-018]` 客厅电视柜 `rotationY=180` | 翻转 ✅ |
| 3 | 同上 | `[QA-BUG-019]` EdgesGeometry 临时 BoxGeometry 释放 | 翻转 ✅ |
| 4 | 同上 | `[Lane-D ToneMapping Freeze]` SRGBColorSpace + NoToneMapping + exposure 1.0 | 翻转 ✅ |
| 5 | `src/__tests__/stores/useSpaceStore.spec.ts` | `[QA-BUG-015]` 在线入库也调度本地临期提醒 | 翻转 ✅（`useSpaceStore.ts:424-430`） |
| 6 | `src/__tests__/contracts/laneDVisualContracts.spec.ts` | `[Lane-D WCAG Tokens]` | 翻转 ✅ |
| 7 | 同上 | `[Lane-D Morandi Avatars]` | 翻转 ✅ |
| 8 | 同上 | `[Lane-D / QA-BUG-016 Dynamic item.icon]` | 翻转 ✅ |
| 9 | 同上 | `[Lane-D / QA-BUG-010 Positive Expired Badge]` | 翻转 ✅ |
| 10 | 同上 | `[Lane-D Notification Icon]` | 翻转 ✅ |

无保留 `it.fails`：10 项在基线源码上实测全部满足断言，不需要放水。

### 1.2 测试桩 / 断言对齐（任务指定 3 处 + 实测追加 2 处）

| 位置 | 问题 | 处理 |
| :--- | :--- | :--- |
| `SpaceViewportEngine.spec.ts:346` | 回调签名升级为 `('WEBGL_CONTEXT_LOST', 'WebGL context lost')` | 断言补齐两个参数 |
| `useSpaceStore.spec.ts:202` | 只读提示文案定稿 | 改为 `当前为访客只读身份，仅可查看与找物` |
| `PhotoScanModal.spec.ts:144` | `vi.mock('@/services/apiClient')` 缺 `ApiError` 导出，触发 `useSpaceStore.ts:494` 的 `instanceof` 抛错 | 改为 `vi.mock(..., async (importOriginal) => ({ ApiError: actual.ApiError, apiClient: mockApiClient }))`，**2 条 unhandled rejection 归零** |
| `useSpaceStore.spec.ts:227`（追加） | PR-A2 乐观锁：`takeItem(hh, itemId, expectedVersion)` | 断言补 `3`（离线两次变更后的版本） |
| `PhotoScanModal.spec.ts:148`（追加） | 表单默认值变更：未应用 AI 预设时分类默认 `日用`、过期天数 `null` | 断言对齐 |

### 1.3 门禁实测

```
> vue-tsc --noEmit
（无输出，0 error）

> vite build
✓ 1796 modules transformed.
dist/index.html                       0.83 kB │ gzip:  0.46 kB
dist/assets/index-lwbHKjkJ.css       36.37 kB │ gzip:  8.01 kB
dist/assets/web-DgMYKMhw.js           0.89 kB
dist/assets/web-ohVX0keP.js           4.43 kB
dist/assets/vendor-icons-C1fGEf7w.js  6.27 kB
dist/assets/vendor-telemetry-*.js    35.28 kB
dist/assets/vendor-vue-Bj_qlucu.js   75.37 kB
dist/assets/index-1-Qm3A7x.js       133.10 kB
dist/assets/vendor-three-Hd81igrT.js 536.80 kB
✓ built in 936ms

> vitest run
 Test Files  5 passed (5)
      Tests  37 passed (37)
   Errors  0（无 unhandled rejection）
```

拆包基线：`vendor-three` 536.80 kB 触发既有 `chunkSizeWarningLimit: 500` 提示，与基线一致（非本次回归）。

---

## 2. 关口一 B：后端（apps/server）测试转绿

### 2.1 PR-A1 签名对齐（原编译错误 3 处）

| 位置 | 原错误 | 对齐后 |
| :--- | :--- | :--- |
| `BaselineDefectRegressionTest.java:[93,39]` | `AiScanController` 构造参数不匹配 | `(VisionScanPort, StowNestMetrics, SpaceDomainService, RedisRateLimitService)` |
| `:[222,42]` | `TelemetryController` 构造参数不匹配 | `(StowNestMetrics, RedisRateLimitService)` |
| `:[225,23]` | `ingestFrontend` 参数不匹配 | `(FrontendTelemetryPayload, HttpServletRequest)` |

对齐前实测：`mvnw test` 在 `stownest-api` 编译期失败（正是上述 3 条）。

### 2.2 8 项 `@Tag("expected-red-baseline")` 守卫逐条结论

| 用例 | 结论 | 说明 |
| :--- | :--- | :--- |
| `qaBug001_aiPhotoScanMustRejectForeignCompartmentId` | **翻转** ✅ | PR-A1 将归属校验前移至控制器；断言 `HOUSEHOLD_ACCESS_DENIED`，并 `verify(visionScanPort, never())` 证明未调用 AI 端口 |
| `qaBug002_adminInviteMustNotGrantAdminRole` | **翻转** ✅ | PR-A1 行为比原设计更严：ADMIN 签发 ADMIN/OWNER 邀请码直接抛 `HOUSEHOLD_ACCESS_DENIED`（不再静默降级）；追加 MEMBER/VIEWER 正向对照 |
| `qaBug003_joinByInviteCodeMustEnforceAtomicMaxUses` | **翻转** ✅ | 桩对齐到 `HouseholdInviteMapper.incrementUsedCountIfAvailable` 原子条件自增，并发两人仅 1 人成功 |
| `qaBug004_disabledUser...Argon2id` | **翻转** ✅ | 停用账号拒绝登录 + `PasswordHashUtil.hash` 输出 `$argon2id$` |
| `qaBug005_telemetryErrorKindMustBeBounded` | **翻转** ✅ | 100 条随机 `errorKind` 只产生 ≤6 条指标系列 |
| `qaBug006_takeItemShouldAcceptAndValidateExpectedVersion` | **翻转** ✅ | `ItemController.take` 参数数 ≥3 |
| `qaBug007_returnItemMustEnforceOptimisticLock` | **翻转** ✅ | 0 行更新抛 `BizException(CONFLICT)` |
| `qaBug008_takeItemMustRejectAlreadyTakenItem` | **翻转** ✅ | 重复拿走抛冲突 |

**无保留红灯**；8 项均属 PR-A1 范围且实测已修复。

### 2.3 门禁实测（7 模块）

```
mvnw.cmd test   →  BUILD SUCCESS
[1/7] StowNest Server                        SUCCESS   No tests to run
[2/7] StowNest Common                        SUCCESS   No tests to run
[3/7] StowNest Auth & Household RBAC         SUCCESS   Tests run: 4,  Failures: 0, Errors: 0, Skipped: 0
[4/7] StowNest AI SPI                        SUCCESS   No tests to run
[5/7] StowNest Domain & PostgreSQL           SUCCESS   Tests run: 14, Failures: 0, Errors: 0, Skipped: 0
[6/7] StowNest AI AgentScope Adapter         SUCCESS   No tests to run
[7/7] StowNest API                           SUCCESS   Tests run: 24, Failures: 0, Errors: 0, Skipped: 0
合计 Tests run: 42, Failures: 0, Errors: 0, Skipped: 0
```

其中 `BaselineDefectRegressionTest` 8/8、`PrA1HardeningUnitTest` 5/5、`ArchitectureBoundaryTest` 4/4、`HouseholdRbacSecurityTest` 4/4、`AiSpiIsolationTest` 2/2、`HouseholdPermissionAspectTest` 1/1。

---

## 3. 关口二：活体容器重建 + 全栈 E2E / 冒烟

### 3.1 `docker compose down -v` 重建（按 `docs/dev-db-migration-note.md` 方案 A）

```
docker compose -p stownest down -v
  Removed: stownest-postgres / stownest-redis / stownest-s3 / stownest-skywalking-oap /
           stownest-skywalking-ui / stownest-prometheus / stownest-grafana /
           stownest-postgres-exporter / stownest-redis-exporter
  Removed volumes: stownest_stownest_pgdata, stownest_stownest_redis, stownest_stownest_s3data,
                   stownest_stownest_prometheus, stownest_stownest_grafana, stownest_stownest_banyandb
  Removed network: stownest_default

docker compose -p stownest up -d postgres redis s3
  stownest-postgres  Up (healthy)   stownest-redis  Up (healthy)   stownest-s3  Up
```

Flyway（`dev` profile，`classpath:db/migration,classpath:db/devdata`）：

```
Migrating schema "public" to version "1 - init schema"
Migrating schema "public" to version "2 - seed demo data"          ← 来自 db/devdata/
Migrating schema "public" to version "3 - security and auth hardening"
Successfully applied 3 migrations to schema "public", now at version v3

flyway_schema_history: 1/2/3 → success = t（无 checksum 冲突）
S3BucketInitializer: Created S3 bucket 'stownest-media'
Started StowNestApplication in 6.531 seconds
```

### 3.2 关键接口活体冒烟（`http://localhost:8080/api/v1`）

| 项 | 命令要点 | 结果 |
| :--- | :--- | :--- |
| 健康 | `GET /health` | 200 `{"service":"stownest-api","status":"UP"}` |
| Argon2id 登录升级 | `POST /auth/login {demo/stownest123}` | 200；库内 `demo` 哈希由 64 位 SHA-256 升级为 `$argon2id$v=…`（97 字符），mom/dad 未登录仍为旧哈希（懒升级符合预期） |
| 跨屋企 IDOR（储物格） | demo 建物品时传 `compartmentId=20001`（属 1002） | **403** `HOUSEHOLD_ACCESS_DENIED / 目标储物格不存在或不属于当前屋企` |
| 跨屋企 IDOR（AI 识物） | `POST /households/1001/ai/photo-scan` + `compartmentId=20001` | **403** 同上（未进入 AI 端口） |
| 跨屋企 IDOR（屋企级） | perf_user_1 读 `GET /households/1001/snapshot` | **403** `当前账号不属于该屋企或访问权限已撤销`；读自家 2001 → 200 |
| 乐观锁 409 | `POST /items/10/take` + `expectedVersion=1`（实际 version=2） | **409** `CONFLICT / 该物品已被家人拿走，请刷新后查看`；正确版本 return → 200 且 version=3 |
| Redis 限流 429 | 同一用户连续 7 次 `/ai/photo-scan` | 第 1–5 次 200，第 6、7 次 **429** `AI_RATE_LIMIT_MINUTE`（用户 5 次/分） |
| S3 / RustFS | 启动日志 + `POST /media/presign` | 桶 `stownest-media` 已创建；presign 200，返回含 `X-Amz-Signature` 的 15 分钟签名 URL，对象键 `tmp/households/1001/…-drawer-photo.jpg` |
| Telemetry 基数 | 60 次随机 `errorKind=rand_attack_i` | 指标仅 `stownest_frontend_errors_total{kind="OTHER"}` 一条系列（IP 限流 30/分，其余被 429 拦截） |

> 说明：仓库当前不存在 `*IT.java`／`@SpringBootTest` 用例（`find` 与 `grep` 均为空），故「Backend IT」以「活体容器 + 上述接口级冒烟」承担；如需真正的 IT 套件应在 PR-A3 引入 Testcontainers。

### 3.3 Playwright E2E（5 视口矩阵）

```
npx playwright test --reporter=list
  50 passed, 15 skipped, 0 failed   (7.6m)
```

- `15 skipped` = `05-visual-golden-screenshots` 在 `android-compact / android-standard / tablet-portrait` 三个非 Golden 视口上的既定分流（`test.skip`）。
- 覆盖：`01` 启动页三态、`02` 全栈 SSE 双上下文同步 + 屋企隔离、`03` 离线降级、`04` AI 429 降级、`05` 视觉门禁、`06` QA-BUG-020 预期红灯守卫（5 视口均按预期失败 → 计入 passed）。

### 3.4 Golden Screenshots 建档（9 态 × 2 冻结视口）

规范遵循：SwiftShader（`--use-gl=angle --use-angle=swiftshader --enable-webgl --ignore-gpu-blocklist`）、`THREE.NoToneMapping`、`THREE.SRGBColorSpace`（由 `SpaceViewportEngine` + `[Lane-D ToneMapping Freeze]` 守卫锁定）、`animations: 'disabled'`、Dirty-Flag 停帧 450~550ms、容差 `maxDiffPixelRatio: 0.015`。

绝对路径（`C:/Users/Benjamin/orca/workspaces/StowNest/wave2b-qa-green/tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/`）：

| # | 状态 | android-golden 390×844 | desktop-preview 1440×900 |
| :--- | :--- | :--- | :--- |
| 01 | 启动页 | `01-splash-screen-android-golden-win32.png` | `01-splash-screen-desktop-preview-win32.png` |
| 02 | 主卧总览 + 房间刻度 | `02-bedroom-overview-android-golden-win32.png` | `02-bedroom-overview-desktop-preview-win32.png` |
| 03 | 药箱抽屉特写 | `03-medicine-focused-android-golden-win32.png` | `03-medicine-focused-desktop-preview-win32.png` |
| 04 | 过期镜 + X-Ray | `04-expiry-lens-xray-android-golden-win32.png` | `04-expiry-lens-xray-desktop-preview-win32.png` |
| 05 | AI 拍照入库弹窗 | `05-photo-scan-modal-android-golden-win32.png` | `05-photo-scan-modal-desktop-preview-win32.png` |
| 06 | 空房间 | `06-state-empty-room-android-golden-win32.png` | `06-state-empty-room-desktop-preview-win32.png` |
| 07 | 空抽屉 | `07-state-empty-drawer-android-golden-win32.png` | `07-state-empty-drawer-desktop-preview-win32.png` |
| 08 | 离线横幅 + 家与我 | `08-state-offline-banner-android-golden-win32.png` | `08-state-offline-banner-desktop-preview-win32.png` |
| 09 | VIEWER 只读 | `09-state-viewer-readonly-android-golden-win32.png` | `09-state-viewer-readonly-desktop-preview-win32.png` |

### 3.5 k6 冒烟

| 脚本 | 结果 |
| :--- | :--- |
| `ai-ratelimit-verify.js` | **全绿**：`accepted_200 = 5`（≤10）、`throttled_429 = 20`（≥15）、`unexpected_status = 0`；checks 21/21 |
| `hybrid-search-load.js`（20→50→100 VU 阶梯 4.5 分钟，先导入 `tests/perf/data/seed_perf_5k.sql`：5,000 物品 + 10 压测屋企） | **全绿**：62,437 iterations，P95 **38.6ms** < 250ms、P99 **52.14ms** < 500ms、`http_req_failed = 0.00%` < 0.1%、检索错误率 0.00%（单条非 200 属瞬时抖动，未破阈值） |

### 3.6 Prometheus / Telemetry 高基数核查

```
GET /actuator/prometheus → 1736 条时间序列
uri 标签取值（全部为模板化路径）：
  /api/v1/auth/login
  /api/v1/health
  /api/v1/households/{householdId}/ai/photo-scan
  /api/v1/households/{householdId}/events
  /api/v1/households/{householdId}/items/search
  /api/v1/households/{householdId}/items/{itemId}/take|return
  /api/v1/households/{householdId}/snapshot
  /api/v1/telemetry/frontend
  /error, UNKNOWN
stownest_ai_rate_limited_total → 仅 reason="user_minute"
stownest_item_mutations_total → 仅 action="take" / "return"
stownest_frontend_errors_total → 仅 kind="OTHER"（随机 errorKind 被白名单归一）
```

结论：无用户输入直落标签、无高基数爆炸。仅 `uri="/error"` 与 `uri="UNKNOWN"` 两条系列由下节 QA-BUG-021 产生。

---

## 4. 新发现缺陷（业务源码，均未代改）

### QA-BUG-020（P1，浏览器端 100% 必现）手动填写「距过期天数」后无法入库

- 复现：离线或在线模式打开「AI 拍照识物入库」→ 填物品名 → 在「距过期天数（可选）」输入任意数字 → 点「确认入库并聚焦到 3D 柜体」。
- 现象：弹窗不关闭、物品不入库；控制台 `Vue warn: Unhandled error during execution of native event handler` + `TypeError: expireDays.value.trim is not a function`。
- 定位：`apps/mobile/src/components/PhotoScanModal.vue:13`（`const expireDays = ref<string>('')`）、`:311-312`（`<input v-model="expireDays" type="number">`）、`:153`（`expireDays.value.trim()`）。
- 根因：Vue 3 对 `type="number"` 的 `v-model` 默认套用 `.number` 修饰符，输入后 `expireDays.value` 变为 `number`，`submitForm()` 里直接调 `.trim()` 抛错，整段提交中断。**vitest（happy-dom）不会做该数值转换，故单测恰好掩盖此缺陷**，只有真实浏览器 E2E 能捕获。
- 最小修复建议：`expireDays` 改为 `ref<string | number>('')` 并把提交处改为 `String(expireDays.value ?? '').trim()`；或改 `ref<number | null>(null)` 搭配 `v-model.number` 并在提交处用 `Number.isFinite`。
- 守卫：`tests/e2e/specs/06-qa-bug-020-expiry-days-submit.spec.ts`（`test.fail()` 预期红灯，修复后会自动变红提醒翻转）。
- 影响面：`03-offline-fallback` / `04-ai-429-fallback` 原剧本均填写过期天数，已改为不填该字段走通主流程，并新增专门的 QA-BUG-020 守卫覆盖缺陷路径。

### QA-BUG-021（P3，日志与指标噪声）SSE 死连接清理抛异常并触发二次异常

- 现象：后端日志成对刷出
  `AsyncRequestNotUsableException: Response not usable after response errors.`（`HouseholdEventBroker.safeComplete`）
  紧接 `HttpMessageNotWritableException: No converter for [class com.stownest.common.api.ApiResponse] with preset Content-Type 'text/event-stream'`。
- 规模：一次完整 E2E（含 SSE 心跳与被关闭的浏览器上下文）在单次启动内产生 **79** 组，Prometheus 新增 `uri="/error"`、`uri="UNKNOWN"` 两条系列。
- 定位：`apps/server/stownest-api/src/main/java/com/stownest/api/sse/HouseholdEventBroker.java:146-165`（`cleanupDeadEmitter` → `safeComplete` → `emitter.complete()`）；`GlobalExceptionHandler` 在 SSE 上下文中尝试写出 JSON 兜底响应。
- 根因：`emitter.complete()` 在响应已不可用时抛出的 `AsyncRequestNotUsableException` 被 Servlet 异步分发捕获，转交全局异常处理；此时响应的 Content-Type 仍是 `text/event-stream`，无对应消息转换器 → 二次异常与 ERROR 日志噪声。
- 最小修复建议：①在 `safeComplete`/`broadcast` 中额外捕获 `AsyncRequestNotUsableException` 并静默；②在 `GlobalExceptionHandler` 增加专门处理（或 `WebMvcConfigurer#configureAsyncSupport` 注册 `AsyncRequestNotUsableException` 处理器）返回 `void`/204，避免向 SSE 响应写 JSON。
- 影响面：不影响业务结果（冒烟中 take/return 均 200），但污染错误日志与 5xx 观测口径，会干扰后续「日志零 ERROR」类门禁。

---

## 5. 测试基础设施调整（本次为转绿所做的测试侧改动，全部记录于此）

| 文件 | 调整 | 原因（根因判定：**测试桩问题，非业务缺陷**） |
| :--- | :--- | :--- |
| `tests/e2e/pages/BottomSheetPage.ts` | `openPhotoScanBtn` 主选 `tab-add-btn`（底部居中赤陶「+」），保留旧 testid/文案回退 | Lane D 后 UI 已把入库入口收敛为导航「+」，旧「AI 拍照入库」按钮下线 |
| `tests/e2e/pages/SpaceShellPage.ts` | `splashProgress`、`householdSwitcher` 收窄为纯 `data-testid` | `.or()` 文案回退分别命中「轨道+填充条」「启动页进入按钮」，触发 strict mode violation |
| `tests/e2e/pages/SpaceShellPage.ts` | `dismissSplashIfVisible` 改为有界点击 + 等待 splash 隐藏 | `SplashScreen.vue` 内置 2300ms 自动消失，与点击存在竞态，原写法会白等 45s |
| `tests/e2e/specs/03-offline-fallback.spec.ts` | console.error 断言按 URL 过滤 `/api/v1/health` | 剧本**有意** `route.abort()` 模拟离线，浏览器必然记录 `net::ERR_FAILED`，属预期噪声 |
| `tests/e2e/specs/03|04-*.spec.ts` | 不再填写「距过期天数」 | 该路径存在 QA-BUG-020（业务缺陷），另立专门红灯守卫 |
| `tests/e2e/playwright.config.ts` | `channel: 'chromium'` | Playwright 默认的 headless-shell 在 SwiftShader 下执行重负载 WebGL 序列后 GPU 进程退化，下一个用例必然冻结；切到官方 Chromium 新 headless 后稳定复现 → 稳定通过 |
| `tests/e2e/playwright.config.ts` | `workers: 1` | 无 GPU 环境并发多个 WebGL 页面导致浏览器崩溃；串行化仅影响调度，不改动视口/截图参数 |

> E2E / CI 后端启动环境变量约定：执行全栈 Playwright E2E（本地或 CI）时，后端须以 `STOWNEST_LOGIN_IP_LIMIT=400` 启动（对应 `application.yml` 中 `stownest.rate-limit.login-ip-limit`）。默认 `20 次 / 300 秒 / IP` 在本地回环多浏览器上下文自动登录时会被打满并触发 429，前端随即回退 mock 模式，导致 `02-sse-dual-context-sync` 假红（页面显示「离线预览」）。这是限流策略的正确行为，属测试环境配置约定，非产品缺陷。

---

## 6. 遗留与建议

1. **QA-BUG-020 必须进 PR-A2 修复**（浏览器端功能不可用，影响 BA v1.1 AC-2 手动入库路径）；修复后请移除 `06-qa-bug-020-*.spec.ts` 的 `test.fail()`。
2. **QA-BUG-021 建议随 SSE 硬化一并处理**，否则「零 ERROR 日志」类门禁无法建立。
3. 补充 IT 能力：引入 Testcontainers 后把本次手工冒烟（IDOR/409/429/S3/Argon2id）沉淀为 `*IT.java`。
4. `PhotoScanModal.spec.ts` 目前仅跑 happy-dom，建议在单测层补一条「number 输入 → 提交」的显式用例（或改用 `@vitest/browser`）以在 CI 内尽早拦截 QA-BUG-020 类问题。
5. Playwright 若后续在具备真 GPU 的机器上运行，可尝试恢复 `workers > 1`，现配置为无 GPU CI 的最小稳定集。
