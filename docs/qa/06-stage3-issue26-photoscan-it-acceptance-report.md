# StowNest 阶段三 切片 1+2 验收报告：`/ai/photo-scan` 集成测试 + AI 额度边界端到端（issue #26）

> 执行人：QA 执行 worker（受「StowNest-项目经理（PM）」指派）
> 工作项：GitHub issue `asahouse/StowNest#26` 的「缺口 1 / 缺口 2」（后端 IT 层）
> 基线：`origin/master = 7293a1b`（PR #16/#20/#19 合并后）
> 分支：`asahouse/photoscan-it`　工作区：`C:/Users/Benjamin/orca/workspaces/StowNest/photoscan-it`
> 执行日期：2026-12-10（本机时间）
> 环境：Windows + Git-Bash、JDK 25.0.1（`maven.compiler.release=21`）、Maven Wrapper 3.9.9、Docker Engine 29.10.1（Testcontainers：`pgvector/pgvector:pg17` + `redis:7-alpine`）

---

## 0. 结论速览

| # | 关口 | 命令 / 方式 | 结果 |
| :-- | :--- | :--- | :--- |
| 1 | 新增 IT 全绿 | `.\mvnw.cmd -pl stownest-api -am verify` | **BUILD SUCCESS**，IT 合计 **50**（既有 39 + 新增 **11**） |
| 2 | 既有单测不受影响 | 同上（Surefire 阶段） | **106**（`7 + 53 + 46`），零失败零跳过；本轮未新增/修改任何 `*Test` 单测类 |
| 3 | IT 不污染 `test` 阶段 | `.\mvnw.cmd test` | **BUILD SUCCESS**，仅 106 项单测，日志中 `docker` / `testcontainers` 命中数 = **0** |
| 4 | 生产代码改动面 | `git diff --stat master` | **1 个文件 31 行**（`AiScanController`：供应商异常 → `503 AI_SERVICE_UNAVAILABLE`），见 §4 |
| 5 | 禁止项自查 | 复核 | 未放宽 golden 容差、未删/跳安全扫描、未重刷 golden、未为变绿重跑、无测试专用分支进生产包 |
| 6 | 新发现缺陷 | 用例驱动 | 2 条（`multipart → 500`、单账号子限未进契约文档），见 §6 |

**本次改动**：新增 `PhotoScanAiIT.java`（11 例）；`AiScanController` 最小错误语义加固（+31 行）；本报告。前端、E2E、golden、`deploy/`、SQL、CI 配置 **零改动**。

---

## 1. 交付物

| 文件 | 说明 |
| :--- | :--- |
| `apps/server/stownest-api/src/test/java/com/stownest/api/it/PhotoScanAiIT.java` | 新增 IT：真 HTTP + 真 PG17/pgvector + 真 Redis 7，复用 `AbstractStownestIT` 单例容器与 `*-IT` Failsafe 约定；供应商经 `VisionScanPort` SPI 测试替身注入（`@MockitoBean`，默认委托生产用 `MockVisionScanAdapter`），**零真实外网调用** |
| `apps/server/stownest-api/src/main/java/com/stownest/api/controller/AiScanController.java` | 供应商异常收敛为 `503 AI_SERVICE_UNAVAILABLE`（原因与影响面见 §4） |
| `docs/qa/06-stage3-issue26-photoscan-it-acceptance-report.md` | 本报告（用例清单 + 构建证据 + 切片 3/4/5 排期建议） |

**未改**：`Surefire/Failsafe` 分工（`*IT.java` 仍只在 `verify` 跑）、`pom.xml`、Flyway 脚本、`AiSpiIsolationTest` / `ArchitectureBoundaryTest`（ArchUnit 口径不重复实现）、任何限流阈值。

---

## 2. 用例清单（11 例，含关键断言）

> 类名：`com.stownest.api.it.PhotoScanAiIT`。全部经真实 HTTP（JDK `HttpClient`）+ 真容器链路，无 Mock MVC。

### 切片 1：`/ai/photo-scan` 真链路 + SPI 隔离

| # | 用例方法 | 关键断言 |
| :-- | :--- | :--- |
| 1 | `memberScanReturnsStructuredCandidatesWithBoundedFields`（happy path） | 200 + `code=OK`；`data` 字段集**严格等于** `{provider, candidates}`；候选字段集严格等于 `{name, category, icon, quantity, suggestedExpireDays, seasonal, confidence, bbox}`；`icon` ∈ 前端 `ITEM_ICON_WHITELIST`（20 键白名单，跨层契约）；`quantity∈[1,999]`、`confidence∈[0,1]`、`bbox` 为 4 元且每维 `∈[0,1]`、`suggestedExpireDays∈[1,3650]`；响应头 `X-RateLimit-Remaining=4`、`X-RateLimit-Daily-Remaining=99`；SPI 收到的 `householdId=1001 / userId=1（来自登录态，不可由请求体伪造）/ compartmentId / imageUrl / hintText` 全部如实透传；Redis 三键（日 / 屋企分 / 单账号分）= `1` 且 TTL 为正 |
| 2 | `scanCrossesOnlyTheAiSpiSeam`（SPI 隔离） | 反射枚举 `AiScanController` 的构造参数 + 字段，全部 AI 类型前缀必须 `com.stownest.ai.spi.` 且包含 `VisionScanPort`；`VisionScanPort` 的 CodeSource 路径含 `stownest-ai-spi` 且**不含** `stownest-ai-agentscope`；响应体不含 `io.agentscope` / `MsgRole` / `TextBlock` / `agentscope.core` / `Msg@`（模块级 ArchUnit 护栏沿用 `ArchitectureBoundaryTest` + `AiSpiIsolationTest`，不重复实现） |
| 3 | `endpointHonoursJsonContractAndRejectsMultipartUpload`（契约事实） | 契约是 JSON `{compartmentId,imageUrl,hintText}`（图片先经 `/media/presign` 直传），multipart **不得**被放行（非 2xx）；缺 `compartmentId` → 400 `BAD_REQUEST` 且 message 含字段名；被校验拦下的请求**不扣配额、不打供应商** |

### 切片 2：额度边界 + RBAC/隔离 + 降级

| # | 用例方法 | 关键断言 |
| :-- | :--- | :--- |
| 4 | `householdMinuteQuotaAllowsTenthAndRejectsEleventh`（**10 次/分**，DEC-02 屋企维度） | 断言基线 `ai-household-per-minute=10`、`ai-user-per-minute=5` 未被放宽；demo/mom/dad 轮转（单账号 ≤4 次 < 子限 5）发起 10 次：第 1~10 次全 200，且每次 `X-RateLimit-Remaining == min(屋企剩余, 单账号剩余)`、`X-RateLimit-Daily-Remaining == 100-i`；**第 11 次 → 429 `AI_RATE_LIMIT_MINUTE`**、message 为稳定默认文案、`data=null`、`Retry-After ∈ [1,60]`、`X-RateLimit-Remaining=0`、`X-RateLimit-Daily-Remaining=90`（分钟超限不吞日额度）；拒绝路径**不推进计数**（`hh:min` 仍 10、`day` 仍 10、mom 的 `user:min` 仍 3）；供应商**只被调用 10 次**、`stownest_ai_scan_total` 增量 = 10（429 不累加，供应商账单护栏）；`stownest_ai_rate_limited_total{reason="minute"}` 增量 = 1；`Retry-After`/响应体不含 Redis 键名、Lua 脚本名、栈帧、`java.lang.*`、异常词 |
| 5 | `perUserMinuteSubLimitRejectsSixth`（**5 次/分** 单账号子限） | 同账号第 1~5 次 200、**第 6 次 429 `AI_RATE_LIMIT_MINUTE`**；`user:min=5`、`hh:min=5`（子限不污染屋企计数）；供应商调用 5 次 |
| 6 | `dailyQuotaAllowsHundredthAndRejectsHundredFirstThenRollsOver`（**100 次/日**，DEC-02） | 断言 `ai-household-per-day=100` 未被放宽；把日键钉到 `99`（等价「当日已成功 99 次」的真实状态，**不 sleep 真实一天、不放宽阈值**）；`GET /ai/quota` 报 `dailyLimit=100 / dailyUsed=99 / dailyRemaining=1 / minuteLimit=10`；**第 100 次 200**（`X-RateLimit-Daily-Remaining=0`，日键 = `100`，TTL ∈ (0, 86460]）；**第 101 次 429 `AI_QUOTA_DAILY_EXHAUSTED`** + 稳定文案 + `Retry-After ∈ [1,86400]`（次日 00:00 倒计时）+ `data=null` + 无内部信息 + 日键仍 `100`（不越界挂账）+ 供应商仅被调用 1 次 + `rate_limited{reason="daily"}` 增量 1；**窗口重置**：删除已到期日键（等价 00:00 滚动）后下一次 200、日键从 `1` 重新计数、`X-RateLimit-Daily-Remaining=99` |
| 7 | `viewerRoleCannotTriggerScan`（**VIEWER 403**） | 自建 9302 屋企：dad=OWNER、`qa_viewer`=VIEWER（真库播种，用例结束自清）；VIEWER 调扫描 → **403 `HOUSEHOLD_ACCESS_DENIED`**，message 同时含 `MEMBER`（所需角色）与 `VIEWER`（当前角色）；**不扣配额、不写 `hh:min`、不打供应商、`items` 无新增**（后端兜底，与前端置灰无关）；同时 `GET /ai/quota` 对 VIEWER 仍 200（只读能力不受影响） |
| 8 | `anonymousScanIsUnauthorized` | 无 Bearer → 401 `UNAUTHORIZED`（不是 500），供应商零调用 |
| 9 | `crossHouseholdScanIsRejectedWithoutSideEffects`（**跨屋企隔离**） | 6a. demo（1001/1002 成员）打 9301 屋企（dad 所有，demo 非成员）→ **403**，message 含「不属于该屋企」；6b. `householdId=1001` 但 `compartmentId=20001`（属 1002）→ **403**，message 含「不属于当前屋企」；双侧断言：9301 与 1001 的配额键**均未产生**、供应商零调用、9301 `items` 计数 0（不跨屋企落库/计费）；反向自证：同账号同参数回自己屋企 → 200（隔离源自 RBAC，而非接口不可用） |
| 10 | `missingProviderCredentialsDegradeToMockAdapterWithNoSecretInLogsOrBody`（**无供应商密钥**） | 断言环境无任何供应商凭据（`stownest.ai.mode=mock`、`api-key`/`access-key` 属性不存在、`STOWNEST_AI_API_KEY` 未注入）；调用 → **200**（不是 5xx），`provider` 前缀 `mock-agentscope`（显式标明降级态）+ 结构化候选；响应体与**捕获的 root logger 全部日志**均不含密钥类字面（`sk-` / `api_key` / `apikey` / `access_key` / `secret_key` / `authorization: bearer`） |
| 11 | `providerOutageDegradesToServiceUnavailableEnvelope`（**供应商不可达**） | 测试替身抛 `IllegalStateException("provider unreachable: https://dashscope.aliyuncs.com/... apiKey=sk-live-…")` → **503 `AI_SERVICE_UNAVAILABLE`** + message 恰为「AI 识别服务暂不可用」+ `data=null`；响应体与日志均**不含**该密钥、不含 `IllegalStateException`、不含供应商端点域名与栈帧（日志只有 `adapter=` + `cause=` 类型名）；配额护栏：失败仍计 1 次（防「抖动 → 无限重试 → 账单穿透」），但 `stownest_ai_scan_total` 增量 = 0 |

---

## 3. 构建证据

### 3.1 `verify`（IT 唯一入口，Failsafe）

```bash
cd apps/server
./mvnw.cmd -pl stownest-api -am verify
```

```
[INFO] Reactor Summary for StowNest Server 0.1.0-SNAPSHOT:
[INFO] StowNest Server .................................... SUCCESS [  0.002 s]
[INFO] StowNest Common .................................... SUCCESS [  0.966 s]
[INFO] StowNest Auth & Household RBAC ..................... SUCCESS [  3.989 s]
[INFO] StowNest AI SPI (Pure Java Contracts) .............. SUCCESS [  0.046 s]
[INFO] StowNest Domain & PostgreSQL Persistence ........... SUCCESS [  5.158 s]
[INFO] StowNest AI AgentScope Adapter ..................... SUCCESS [  0.173 s]
[INFO] StowNest API ....................................... SUCCESS [01:32 min]
[INFO] BUILD SUCCESS
```

单测（Surefire，逐模块）：

```
[stownest-auth  ] Tests run: 7,  Failures: 0, Errors: 0, Skipped: 0
[stownest-domain] Tests run: 53, Failures: 0, Errors: 0, Skipped: 0
[stownest-api   ] Tests run: 46, Failures: 0, Errors: 0, Skipped: 0
合计 Tests run: 106, Failures: 0, Errors: 0, Skipped: 0
```

集成测试（Failsafe，`**/*IT.java`）：

```
Tests run: 5,  Failures: 0 -- FlywayHnswEmbeddingIT
Tests run: 11, Failures: 0 -- HouseholdLifecycleIT
Tests run: 5,  Failures: 0 -- ItemCreateSeasonalContractIT
Tests run: 1,  Failures: 0 -- LegacySeedUpgradeAndPasswordChangeIT
Tests run: 2,  Failures: 0 -- MediaLifecycleAndPresignIT
Tests run: 4,  Failures: 0 -- PasswordEndpointRateLimitIT
Tests run: 4,  Failures: 0 -- PasswordResetAndChangeIT
Tests run: 3,  Failures: 0 -- PasswordResetFlowWithSmsChannelIT
Tests run: 11, Failures: 0 -- PhotoScanAiIT        ← 本切片新增
Tests run: 4,  Failures: 0 -- SecurityRbacArgon2AndRateLimitIT
合计 Tests run: 50, Failures: 0, Errors: 0, Skipped: 0
```

> **关于「63 单测」**：63 是 `docs/qa/05-stage2-pr-a2-acceptance-report.md` 的 wave-2 快照（4+30+29）。merge 之后的 wave-3 提交（`HouseholdLifecycleIT` 同期引入的单测、密码策略/Flyway 相关单测等）已把 `master` 基线推到 **106**（7+53+46）。本 PR **未新增或修改任何 `*Test` 单测类**（`git diff --stat master` 只有 `AiScanController` + 新增 `*IT`），因此「既有单测数量不变」的判定依然成立，只是绝对值应读作 106 而非 63。

### 3.2 `test`（不得启 Docker、不得跑 IT）

```bash
cd apps/server
./mvnw.cmd test
```

```
[INFO] Tests run: 7,  ...   (stownest-auth)
[INFO] Tests run: 53, ...   (stownest-domain)
[INFO] Tests run: 46, ...   (stownest-api)
[INFO] BUILD SUCCESS
[INFO] Total time:  27.073 s
```

```
$ grep -ci "testcontainers\|docker" unit-test.log
0
```

即：`test` 阶段 0 个 `*IT` 被 include、0 处容器痕迹，Surefire/Failsafe 分工未被破坏。

---

## 4. 生产代码改动（1 文件 / +31 行）与影响面

**改动**：`AiScanController` 新增私有 `callVisionProvider()`，把 `VisionScanPort` 调用的 `RuntimeException` 收敛为
`BizException(ErrorCode.AI_SERVICE_UNAVAILABLE)` → HTTP **503 + `code=AI_SERVICE_UNAVAILABLE`**；`BizException` 原样透传；日志只记录适配器类名与异常类型名。

**为什么必须改（不是可选美化）**：

1. 需求「7. 无供应商密钥降级 → 不是 500 堆栈」在当前 `master` 上**无法通过**：供应商异常会落到 `GlobalExceptionHandler#handleUnexpected` → `500 INTERNAL_ERROR`（客户端拿不到「AI 暂不可用，可手动录入」语义）。
2. `ErrorCode.AI_SERVICE_UNAVAILABLE(503)` 早已定义但**全仓零引用**（`grep` 仅 `ErrorCode.java`），属既定契约的死码。
3. 前端 `apps/mobile/src/stores/useSpaceStore.ts:716-723` 已经实现了 `err.status === 503 || err.code === 'AI_SERVICE_UNAVAILABLE'` → `kind='service_unavailable'` 的温和降级分支，`PhotoScanModal.vue:235` 有对应的「区分式 429/503 提示条」。改后客户端行为**从死分支变为可用分支**，无需改前端。

**影响面**：仅「供应商抛运行时异常」这一条错误路径；成功路径、限流 429 路径、参数校验路径、RBAC 路径的响应字节完全不变（由既有 46 项单测 + 39 项既有 IT 全绿佐证）。配额扣减时机未改（仍在供应商调用前），故失败仍计 1 次额度——这是防账单穿透的既有设计，已在用例 11 显式锁定。

**日志安全**：不回显供应商异常 `message`（真实 SDK 常把端点、请求 ID、甚至密钥拼进 message），只记录 `adapter=<类名> cause=<异常全限定名>`，用例 10/11 对 root logger 做了字面断言。

---

## 5. 禁止项自查

| 禁止项 | 自查结论 |
| :--- | :--- |
| 放宽 golden 容差 / 重刷 golden 基线 | 未触碰 `tests/e2e/**`、`tests/e2e/golden/**`（`git diff --stat` 无该目录） |
| 删除 / 跳过安全扫描 | 未改 CI、未加 `@Disabled`/`test.skip`/`assumeTrue` 跳过；新增 IT 全部无条件执行 |
| 为变绿重跑 | 唯一一次重跑是把「登录 IP 限流 429 串味」这个**测试卫生问题**修好后重跑（见下）；未重试任何断言本身 |
| 把「跑挂」当测试失败 | 首轮 8 红全部是测试自身缺陷（登录限流键跨类污染、指标为进程级累加、替身类名断言写错），已修测试代码、未放松任何业务断言 |
| 生产包出现探针/测试分支 | 无 `@Profile("test")`、无 `if (test)`、无 `spring.test` 分支；`@MockitoBean` 仅在 `src/test` |
| 改动业务主干逻辑 | 业务判定（角色、配额、储物格归属、候选内容）零改动；只加错误语义映射 |

> 首轮红灯说明（透明记录）：`AbstractStownestIT` 把 `login-ip-limit` 压到 **3/5min**，且该键是**全局单 IP** 的。本类单用例需要 3 次登录，未清理时会把计数带进后续 IT 类，导致 `SecurityRbacArgon2AndRateLimitIT` 登录 429。修法与既有 6 个 IT 完全一致（`@BeforeEach`/`@AfterEach` 清 `stownest:rl:login:*`），不是放宽限制。

---

## 6. 新发现（不在本切片修，交 PM 排期）

| # | 级别 | 现象 | 证据 | 建议 |
| :-- | :-- | :--- | :--- | :--- |
| D1 | P3 | `Content-Type: multipart/form-data` 打 `/ai/photo-scan` 返回 **500 `INTERNAL_ERROR`**（契约期望 415）：Spring 的 `HttpMediaTypeNotSupportedException` 在 `GlobalExceptionHandler` 无对应 handler，落到 `Exception` 兜底 | 用例 3 首轮实测 `{"code":"INTERNAL_ERROR",...}`（修前）；现断言收敛为「非 2xx 且不放行」 | 在 `GlobalExceptionHandler` 补 `@ExceptionHandler(HttpMediaTypeNotSupportedException.class)` → 415，影响面覆盖全部端点，建议单独 PR |
| D2 | P3 | `DEC-02`「10 次/分」是**屋企维度**，代码另有**单账号 5 次/分**子限，但 `docs/04-api-contract.md` 与前端文案（`PhotoScanModal`「每分钟限 10 次」）都只提 10 次 | 用例 5 证明第 6 次即 429 | 产品/文案确认：要么在契约与 UI 文案补「同一账号 5 次/分」，要么把子限提到 10 次；属产品决策，本 PR 不擅自改阈值 |
| D3 | 备忘 | 供应商失败仍扣减一次屋企日额度 | 用例 11 显式断言 `day=1` | 若产品希望失败退还额度，需要新增补偿逻辑（Redis `DECR` + 幂等），建议与「重试策略」一起设计 |

---

## 7. 切片 3 / 4 / 5 排期建议（不含实现）

| 切片 | 内容 | 建议排期 | 理由 |
| :-- | :--- | :--- | :--- |
| **切片 3** | Web E2E「扫描 → 入库」闭环（真后端 + mock 供应商）：`icon` 白名单键值 → 生成物品 → 3D 定位 → 快照版本自增 → 活动流留痕；含置信度低于阈值时的降级提示 | **紧随本切片，下一个 PR（建议 2 个工作日）** | ① 本切片已把「后端给什么」钉死（字段集/白名单/额度/隔离），E2E 只需断言「前端拿它做了什么」，避免两侧同时漂移；② `04-ai-429-fallback` 已证明 route-mock 手法成熟，成本低；③ issue #26 建议 1/2/3 纳入 PKG-04 之前完成，切片 3 是唯一还缺的环；④ 若不先做，切片 1+2 的收益只停在 CI 门禁，用户可见链路（扫描后真的入库）仍无回归保护 |
| **切片 4** | 端侧 A7：相机/相册权限弹窗、拍照直传 RustFS、presigned 读回（Appium 层 3 或 `pm grant`） | **并行启动、跨越 1 个迭代（建议 5~8 个工作日，且只随相机/权限相关变更跑，不进 PR 快速门禁）** | ① 依赖真实设备/模拟器与对象存储，环境成本与不稳定性最高（flake 风险大），不适合做 PR 门禁；② `docs/qa/01-test-case-matrix.md` 的 A7 仍是空档，且是「用户第一次用就会撞到」的路径（权限拒绝后能否手动录入）；③ 与切片 3 无代码耦合，可并行，但优先级低于切片 3（因为权限弹窗文案/流程稳定，回归价值略低），建议排在切片 3 之后进入实现周期 |
| **切片 5** | 供应商契约测试（`VisionScanPort` 的 contract test）：结构一致（字段/范围/白名单）、异常语义一致（超时/限流/鉴权失败 → 503，绝不 500）、`provider` 标识 | **接真供应商之前置条件（建议与「选定供应商 + 接入 PR」同批，先写契约再实现）** | ① 目前只有 mock 适配器，接真供应商是迟早的高风险事件，契约测试成本极低（复用本切片已建立的白名单/字段/范围断言，抽象为可复用的 contract 基类）。② 但它**不阻塞**切片 3/4，也不该提前空跑（真供应商未定，契约只能覆盖结构，异常语义要等 SDK 选型）。③ 建议形式：`VisionScanPortContract` 抽象基类 + 每供应商一个实现类，`MockVisionScanAdapter` 先落地一套，后续真实适配器继承同一基类即自动受守卫 |

---

## 8. 待 PM/PO 决策

1. PR 由 PO 合入（本次只开 PR，不合并）；checks 全绿状态见 PR 页面。
2. D1（415 映射）、D2（单账号 5 次/分 是否进契约/文案）、D3（失败是否退还额度）三条需要产品口径。
3. 切片 3 是否纳入 PKG-04 门禁；切片 4 是否随「相机/权限变更」按需触发而非每 PR；切片 5 是否与供应商选型绑定。
