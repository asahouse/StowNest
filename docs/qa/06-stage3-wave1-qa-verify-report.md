# 阶段三 Wave 1 独立复验报告（PR-A3 + PKG-01 账号体系）

| 项目 | 值 |
| --- | --- |
| 复验角色 | StowNest QA 执行 worker（独立复验，不采信开发方自报数字） |
| 被测基线 | `ea82852`（PR-A3 + PKG-01），父 `eb088c7` |
| 被测提交链 | `ea82852` ← `19e707e` ← `ab2a6b5` ← `3a0f3a7` ← `87ef900` ← `eb088c7` |
| 复验分支 | `asahouse/stage3-qa-verify`（基于 `ea82852`，未 push） |
| 复验 worktree | `C:/Users/Benjamin/orca/workspaces/StowNest/stage3w1-qa-verify` |
| 环境 | Windows 11 / JDK 25.0.1（release 21 编译）/ Maven 3.9.9 wrapper / Node 24.12.0 / pnpm 11.28.5 / Docker 29.10.1 / Playwright 1.65.2 |
| 基础设施 | `stownest-postgres`(5432, pgvector/pgvector:pg17)、`stownest-redis`(6380)、`stownest-s3`(9000) 均为既有容器；IT 使用 Testcontainers 自起 pg17 + redis:7 |
| 复验时间 | 2026-12-10 |

## 0. 结论（Go / No-Go）

**总判定：Go（可合入）**，附带 1 项「合入后第一笔必修」的 CI 守卫补强与 4 项非阻断遗留（见 §3、§4）。

| # | 复验项 | 结论 | 关键实测 |
| --- | --- | --- | --- |
| 1 | `seasonal` 契约（`87ef900`） | **Go** | 缺省/`null` → 200 且落库 `f`；`true` → 200 且落库 `t`；`"true"`/`""`/`1`/`0`/`"false"` → 400 |
| 2 | 账号体系（`ab2a6b5` + V5） | **Go** | NoOp 通道 `forgot`=503（无令牌落库）；令牌单次消费、过期 410、库内仅哈希、双会话吊销、限流三维度全部实测通过 |
| 3 | 连跑用例（SHA-256 → Argon2id → 立刻改密） | **Go（QA 新增，已通过）** | 新增 `LegacySeedUpgradeAndPasswordChangeIT`：1 例，含 3 段哈希不变性断言 |
| 4 | 前端认证（`19e707e` + `ea82852`） | **Go** | 52/52 前端单测通过；生产构建冒烟：0 次自动 `/auth/login`、0 个演示入口、后端不可达进可重试错误态；登出后 SSE `requestfailed` 被断言 |
| 5 | Flyway V5 | **Go** | `Successfully validated 5 migrations`，重复启动 `Schema up to date`，V1/V3/V4 哈希逐字节相同 |
| 6 | Golden Screenshots | **Go** | 变更 png **仅 1 张**（State 08），`maxDiffPixelRatio: 0.015` 未改动 |
| 7 | CI workflow 静态审（`3a0f3a7`） | **不阻断**（守卫不完整，见 §3.1） | 4 类/`completed>=13` 白名单未含 `PasswordResetAndChangeIT`，存在窄口径假绿 |

---

## 1. 工作区与基线核对

```console
$ git fetch --all
$ git log --oneline -6 ea82852
ea82852 test(e2e): cover login panel and logout SSE teardown
19e707e feat(mobile): add AuthPanel and remove demo auto-login fallback
ab2a6b5 feat(auth): add password change/forgot/reset with one-time reset tokens (V5)
3a0f3a7 ci(server): run Testcontainers integration tests in CI verify job
87ef900 refactor(api): unify CreateItemRequest.seasonal as Boolean with false default
eb088c7 Merge branch 'asahouse/stage2-qa-verify' into master

$ git checkout -b asahouse/stage3-qa-verify ea82852
Switched to a new branch 'asahouse/stage3-qa-verify'
```

基线符合任务约定（`ea82852` 可达、父提交 `eb088c7`），分支名 `asahouse/stage3-qa-verify` 未被占用，**未使用** `-2` 备用名。

---

## 2. 逐项实测

### 2.0 全量重跑（先跑基线，后加 QA 用例，两次分别留证）

#### 2.0.1 基线重跑（未加任何 QA 用例，用于与开发方自报数字对账）

```console
$ cd apps/server && ./mvnw -B clean verify
...
[INFO] BUILD SUCCESS
[INFO] Total time:  46.794 s
```

surefire（逐类原样）：

```text
com.stownest.api.AiSpiIsolationTest                Tests run: 2,  Failures: 0, Errors: 0, Skipped: 0
com.stownest.api.ArchitectureBoundaryTest          Tests run: 4,  Failures: 0, Errors: 0, Skipped: 0
com.stownest.api.AuthPasswordEndpointsUnitTest     Tests run: 12, Failures: 0, Errors: 0, Skipped: 0
com.stownest.api.BaselineDefectRegressionTest      Tests run: 8,  Failures: 0, Errors: 0, Skipped: 0
com.stownest.api.HouseholdPermissionAspectTest     Tests run: 1,  Failures: 0, Errors: 0, Skipped: 0
com.stownest.api.HouseholdRbacSecurityTest         Tests run: 4,  Failures: 0, Errors: 0, Skipped: 0
com.stownest.api.MediaPresignAndReadTest           Tests run: 2,  Failures: 0, Errors: 0, Skipped: 0
com.stownest.api.PrA1HardeningUnitTest             Tests run: 5,  Failures: 0, Errors: 0, Skipped: 0
com.stownest.api.SseDisconnectHandlingTest         Tests run: 3,  Failures: 0, Errors: 0, Skipped: 0
com.stownest.auth.adapter.NoOpSmsCodeAdapterTest   Tests run: 3,  Failures: 0, Errors: 0, Skipped: 0
com.stownest.auth.service.RedisRateLimitServiceTest Tests run: 4, Failures: 0, Errors: 0, Skipped: 0
com.stownest.domain.service.AuthDomainServiceTest  Tests run: 14, Failures: 0, Errors: 0, Skipped: 0
com.stownest.domain.service.HouseholdDomainServiceTest Tests run: 3, Failures: 0, Errors: 0, Skipped: 0
com.stownest.domain.service.ItemDomainServiceTest  Tests run: 9,  Failures: 0, Errors: 0, Skipped: 0
com.stownest.domain.service.ItemSearchAndEmbeddingTest Tests run: 5, Failures: 0, Errors: 0, Skipped: 0
com.stownest.domain.service.MediaLifecycleAndGcTest Tests run: 6, Failures: 0, Errors: 0, Skipped: 0
com.stownest.domain.util.PasswordHashUtilTest      Tests run: 3,  Failures: 0, Errors: 0, Skipped: 0
──────────────────────────────────────────────────────────────────────────────────────
surefire 合计：88 tests / 0 failures / 0 errors / 0 skipped
```

failsafe（`apps/server/stownest-api/target/failsafe-reports/failsafe-summary.xml` 原样）：

```xml
<completed>17</completed>
<errors>0</errors>
<failures>0</failures>
<skipped>0</skipped>
<flakes>0</flakes>
```

failsafe 实际执行的 IT 类（5 类）：

```text
com.stownest.api.it.FlywayHnswEmbeddingIT               Tests run: 5, Failures: 0, Errors: 0, Skipped: 0
com.stownest.api.it.ItemCreateSeasonalContractIT        Tests run: 2, Failures: 0, Errors: 0, Skipped: 0   ← 新增
com.stownest.api.it.MediaLifecycleAndPresignIT          Tests run: 2, Failures: 0, Errors: 0, Skipped: 0
com.stownest.api.it.PasswordResetAndChangeIT            Tests run: 4, Failures: 0, Errors: 0, Skipped: 0   ← 新增
com.stownest.api.it.SecurityRbacArgon2AndRateLimitIT    Tests run: 4, Failures: 0, Errors: 0, Skipped: 0
```

**开发方自报 surefire 88 / failsafe completed=17 —— 完全复现，无差异。**

#### 2.0.2 加入 QA 用例后的全量重跑

```console
$ cd apps/server && ./mvnw -B clean verify
[INFO] Tests run: 41, Failures: 0, Errors: 0, Skipped: 0   (stownest-api surefire)
[INFO] Tests run: 40, Failures: 0, Errors: 0, Skipped: 0   (stownest-domain surefire)
[INFO] Tests run: 7,  Failures: 0, Errors: 0, Skipped: 0   (stownest-auth surefire)
[INFO] Tests run: 25, Failures: 0, Errors: 0, Skipped: 0   (failsafe / 8 类)
[INFO] BUILD SUCCESS
```

```xml
<completed>25</completed><errors>0</errors><failures>0</failures><skipped>0</skipped>
```

surefire 仍为 **88**（QA 只加 IT，不动单测），failsafe 由 17 → **25**（QA 新增 3 类 8 例）。

#### 2.0.3 前端

```console
$ cd apps/mobile && pnpm type-check
$ vue-tsc --noEmit
EXIT=0

$ pnpm build
dist/index.html                             0.83 kB │ gzip:   0.46 kB
dist/assets/index-BT9K2hhw.js             147.26 kB │ gzip:  44.97 kB
dist/assets/vendor-three-Hd81igrT.js      536.80 kB │ gzip: 132.79 kB
✓ built in 601ms
EXIT=0

$ pnpm test
 Test Files  6 passed (6)
      Tests  52 passed (52)
   Duration  1.69s
EXIT=0
```

`files=6 / tests=52 / 0 failed`，vitest 输出无 `Unhandled Rejection` / `unhandled error` 字样。**与开发方自报 52 passed 一致。**

#### 2.0.4 Playwright（后端以 `STOWNEST_LOGIN_IP_LIMIT=400` + 密码端点阈值 400 启动）

后端启动命令（实际使用，见 `tests/e2e/README.md` 约定）：

```console
$ cd apps/server
$ STOWNEST_LOGIN_IP_LIMIT=400 \
  STOWNEST_PASSWORD_FORGOT_PER_IP=400 \
  STOWNEST_PASSWORD_FORGOT_PER_ACCOUNT=400 \
  java -jar stownest-api/target/stownest-api-0.1.0-SNAPSHOT.jar
$ curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8080/api/v1/health
200
$ cd apps/mobile && pnpm dev        # vite :5173，/api 代理到 :8080
$ curl -s -o /dev/null -w "%{http_code}\n" http://localhost:5173/api/v1/health
200
```

| 剧本 | 命令 | 实测 |
| --- | --- | --- |
| `07-auth-login-panel` | `npx playwright test specs/07-auth-login-panel.spec.ts` | **20 passed**（4 例 × 5 视口），2.2m |
| `01`+`02`+`03` | `npx playwright test specs/01-... specs/02-... specs/03-...` | **30 passed**（6 例 × 5 视口），4.2m |
| `05-visual-golden` | `npx playwright test specs/05-visual-golden-screenshots.spec.ts` | **10 passed / 15 skipped**（golden 仅冻结 `android-golden`+`desktop-preview` 两档），1.5m |

`07` 关键断言（原样）：

```text
ok  2 [android-compact] › 正确 demo/stownest123 登录后进入主界面，登出回到 AuthPanel 且断开 SSE (7.5s)
     └─ 断言 page.waitForEvent('requestfailed', url 含 /api/v1/households/1001/events) 命中
ok  3 [android-compact] › 找回密码在短信通道未开通时显式提示「短信通道未开通」，不进入假成功 (6.1s)
```

`05` 关键断言：`android-golden` State 08（`8-state-offline-banner-android-golden-win32.png`）与 `desktop-preview` 五档 golden 全部逐像素通过（差异 ≤ `0.015` 且实际为 0 重写）。

合计 Playwright：**60 passed / 15 skipped / 0 failed**。

---

### 2.1 `seasonal` 契约（`87ef900`）

#### 原始 HTTP 实测（ASCII 名称，避免控制台 GBK 干扰；`compartmentId=10003`、`householdId=1001`）

```console
$ POST /api/v1/households/1001/items
{"compartmentId":10003,"name":"QA-ascii-4"}                        → HTTP 200  {"seasonal":false,...}
{"compartmentId":10003,"name":"QA-ascii-3","seasonal":null}        → HTTP 200  {"seasonal":false,...}
{"compartmentId":10003,"name":"QA-ascii-1","seasonal":false}       → HTTP 200  {"seasonal":false,...}
{"compartmentId":10003,"name":"QA-ascii-2","seasonal":true}        → HTTP 200  {"seasonal":true,"category":"换季",...}
{"compartmentId":10003,"name":"QA-illegal-true","seasonal":"true"} → HTTP 400  {"code":"BAD_REQUEST","message":"请求体格式不合法"}
{"compartmentId":10003,"name":"QA-illegal-","seasonal":""}         → HTTP 400
{"compartmentId":10003,"name":"QA-illegal-1","seasonal":1}         → HTTP 400
{"compartmentId":10003,"name":"QA-illegal-0","seasonal":0}         → HTTP 400
{"compartmentId":10003,"name":"QA-illegal-false","seasonal":"false"} → HTTP 400
```

落库证据：

```console
$ docker exec stownest-postgres psql -U stownest -d stownest \
  -c "SELECT id, name, seasonal FROM items WHERE name LIKE 'QA-%' ORDER BY id;"
  id   |    name    | seasonal
-------+------------+----------
 40049 | QA-ascii-1 | f          ← 显式 false
 40050 | QA-ascii-2 | t          ← 显式 true
 40051 | QA-ascii-3 | f          ← 显式 null
 40052 | QA-ascii-4 | f          ← 字段缺省
```

> 注：任务书要求的形态集合多测了 `"seasonal": false`（200/`f`）与 `"seasonal": "false"`（400）两个开发方用例外形态。

#### 收敛检查（无残留 `String` 比较 / primitive `boolean`）

```console
$ grep -rn "parseBoolean|Boolean.valueOf|\"true\"|\"false\"" --include=*.java apps/server/*/src/main
# 命中仅 3 处，全部是注释/无关配置：
#  S3BucketInitializer.java:23  @ConditionalOnProperty(... havingValue = "true")      ← 与 seasonal 无关
#  ItemController.java:59       注释中的契约说明
#  StrictBooleanDeserializer.java:11  注释中的契约说明
# → 业务代码 0 处 String→boolean 比较

$ grep -n "seasonal" apps/server/stownest-api/.../ItemController.java
68:  @JsonDeserialize(using = StrictBooleanDeserializer.class) Boolean seasonal,   ← DTO：Boolean
# Service：
apps/server/stownest-domain/.../ItemDomainService.java:237,251  Boolean seasonal   ← Service：Boolean
apps/server/stownest-domain/.../ItemDomainService.java:255      boolean seasonFlag = Boolean.TRUE.equals(seasonal);  ← 唯一收敛点
# Entity / Mapper VO：
apps/server/stownest-domain/.../entity/ItemEntity.java:23   private Boolean seasonal;
apps/server/stownest-domain/.../mapper/ItemMapper.java:22   private Boolean seasonal;
```

前端调用点（全部 `boolean`，无字符串比较）：

```text
apps/mobile/src/services/apiClient.ts:235        seasonal: boolean;          ← createItem 请求体类型
apps/mobile/src/components/PhotoScanModal.vue:169 seasonal: seasonal.value     ← checkbox v-model，boolean
apps/mobile/src/services/apiClient.ts:68,91,235  seasonal: boolean            ← 响应/快照 DTO
```

**结论：DTO / Service / Entity / Mapper / 前端调用点已全部收敛到 `Boolean`（前端为 `boolean`），无 `String` 比较残留、无 primitive `boolean` 入参。**

#### `ItemCreateSeasonalContractIT` 是否真的覆盖了任务书要求的形态？

**部分覆盖。** 逐项对照（源码 `apps/server/stownest-api/src/test/java/com/stownest/api/it/ItemCreateSeasonalContractIT.java`）：

| 任务书要求形态 | IT 是否覆盖 | 证据行 |
| --- | --- | --- |
| 缺省（不含字段）→ 200 且落库 `false` | ✅ | `seasonalDefaultsToFalseWhenAbsentAndHonorsExplicitTrue()`，断言 `HTTP 200` + 响应 `seasonal=false` + `SELECT seasonal` = false |
| 显式 `"seasonal": null` → `false` | ✅ | 同上，`explicitNull` 分支，仅断言 DB（未断言响应回显） |
| 显式 `"true"` → 200/落库 true（防「一律 false」伪修复） | ✅ | 同上，`explicitTrue` 分支 |
| `"true"` / `""` / `1` / `0` → 400 | ✅ | `seasonalRejectsNonBooleanJsonScalars()` 循环 `{"true","", "yes", 1, 0}`，断言 400 + `code=BAD_REQUEST` |
| 显式 `"seasonal": false` → 落库 false | ❌ 未覆盖 | 由本次 QA 手工 HTTP 补齐（200 / `f`） |
| `"seasonal": "false"` → 400 | ❌ 未覆盖 | 由本次 QA 手工 HTTP 补齐（400） |
| 400 时不落库（无副作用） | ❌ 未断言 | 建议补 `SELECT count(*)` 不变断言 |

结论：**核心三种合法形态 + 四种非法标量形态确实覆盖，未覆盖的只有 `false` 正向与 `"false"` 非法两种边角形态**，不影响契约判定，建议作为后续补测项（见 §4.3）。

---

### 2.2 账号体系（`ab2a6b5` + V5）

#### (a) `forgot` 在 NoOp 短信通道下必须 503，不得假成功

```text
# apps/server/stownest-api/src/test/java/com/stownest/api/it/PasswordResetAndChangeIT.java（开发方用例，实跑通过）
$ POST /api/v1/auth/password/forgot {"account":"demo"}            → 503 {"code":"SMS_CHANNEL_UNAVAILABLE","message":"短信通道未开通，请联系管理员"}
$ POST /api/v1/auth/password/forgot {"account":"no-such-account"} → 503 {"code":"SMS_CHANNEL_UNAVAILABLE", ...}   ← 与存在账号同码同文案
$ SELECT COUNT(*) FROM password_reset_tokens                      → 0                                               ← 未创建任何令牌
```

实现侧根因（`AuthDomainService#requestPasswordReset` 第 1 步）：

```java
if (!smsCodePort.channelAvailable()) {
    throw new BizException(ErrorCode.SMS_CHANNEL_UNAVAILABLE);   // 探测前置，绝不 "假成功"
}
```
`NoOpSmsCodeAdapter#channelAvailable()` 恒 `false`（`stownest-auth/.../NoOpSmsCodeAdapter.java:23`）。

#### (b) 账号存在与否响应中性（不可枚举）

| 端点 | 通道状态 | 存在账号 | 不存在账号 | 是否中性 |
| --- | --- | --- | --- | --- |
| `forgot` | NoOp（默认） | 503 `SMS_CHANNEL_UNAVAILABLE` | 503 `SMS_CHANNEL_UNAVAILABLE` | ✅ |
| `forgot` | 可用（QA `@MockitoBean` 模拟） | 200 + `"如果账号存在，重置验证码已发送"` | 200 + **同一句** | ✅（QA 新增 IT 逐字段断言 `data` 节点零差异） |
| `reset` | 任一 | 400 `"验证码无效或已过期，请重新获取"` | 400 **同一句** | ✅ |

#### (c) `reset`：单次消费 / 过期 410 / 库内只存哈希

表结构证据（等价 `\d password_reset_tokens`）：

```sql
                                   Table "public.password_reset_tokens"
   Column   |           Type           | Nullable |              Default
------------+--------------------------+----------+-----------------------------------
 id         | bigint                   | not null | nextval('password_reset_tokens_id_seq')
 user_id    | bigint                   | not null |
 scene      | character varying(32)    | not null |
 token_hash | character varying(64)    | not null |      ← 只有摘要，无 token/plain/code 列
 expires_at | timestamp with time zone | not null |
 used_at    | timestamp with time zone |          |      ← 单次消费标记
 created_at | timestamp with time zone | not null | now()
Indexes:
    "password_reset_tokens_pkey" PRIMARY KEY, btree (id)
    "idx_prt_user_scene" btree (user_id, scene, expires_at)
    "uk_prt_token_hash" UNIQUE, btree (token_hash)      ← 摘要唯一
Foreign-key constraints:
    "password_reset_tokens_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
```

单次消费的 SQL 语义（`PasswordResetTokenMapper#consume`）：

```sql
UPDATE password_reset_tokens SET used_at = #{usedAt} WHERE id = #{id} AND used_at IS NULL
-- 返回 0 行 = 已被消费/并发双消费，业务侧抛 400
```

实测（QA 新增 `PasswordResetFlowWithSmsChannelIT`，`@MockitoBean SmsCodePort` 模拟已接入供应商，真 Postgres + 真 Redis，3 例全绿）：

```text
# 1) forgot 后库内只落一行、只存 64 位摘要，短信通道拿到的是原始令牌且 sha256(原文)=库内摘要
password_reset_tokens: count=1, scene=PASSWORD_RESET, token_hash 匹配 [0-9a-f]{64}, used_at IS NULL
expires_at - now ≈ 14~15 分钟
sendCode(phone="13800000001", scene="PASSWORD_RESET", rawToken) → sha256Hex(rawToken) == token_hash 且 rawToken != token_hash
information_schema 列集合 == {created_at, expires_at, id, scene, token_hash, used_at, user_id}（无 token/code 明文列）

# 2) 验证码错误 → 400，令牌不被消费（used_at 仍 NULL），密码哈希不变
# 3) 首次 reset 成功 → 200，哈希变为 $argon2id$ 且 matches("Stownest456")，旧密码失效，used_at IS NULL 计数 = 0
# 4) 同一令牌/验证码再次提交 → 400 "验证码无效或已过期，请重新获取"，哈希不变  ← 单次消费
# 5) 令牌过期（UPDATE expires_at = NOW() - INTERVAL '1 minute'）→ 410 PASSWORD_RESET_TOKEN_EXPIRED，密码不变、令牌未被消费
```

单测侧同口径覆盖（`AuthDomainServiceTest`，14 例）：`resetPasswordConsumesTokenOnlyOnce`（`consume` 依次返回 1、0）、`resetPasswordRejectsExpiredToken`（410）、`requestPasswordResetStoresOnlyTokenHash`（摘要 64 hex + TTL 15min + 原文只给通道）、`resetPasswordDoesNotLeakAccountExistence`。

#### (d) `change` 成功后其它会话被吊销（两个 session）

```text
# PasswordResetAndChangeIT#changePasswordRotatesHashAndRevokesAllSessions（实跑通过）
tokenA = login(demo)   tokenB = login(demo)          → me(tokenA).code == "OK"
POST /password/change {oldPassword:"stownest123", newPassword:"Stownest456"}  (用 tokenA)
  → 200 {"sessionsRevoked":true}
  → password_hash 变为 $argon2id$...
  → me(tokenA).code == "UNAUTHORIZED"   ← 当前会话
  → me(tokenB).code == "UNAUTHORIZED"   ← 其它设备会话（关键）
  → login(demo / stownest123) == 401 ; login(demo / Stownest456) == 200
```

#### (e) 限流阈值真的生效（真 Redis + 真 HTTP，QA 新增 `PasswordEndpointRateLimitIT`，4 例全绿）

测试上下文把阈值临时压低：`password-change-per-user=2`、`password-forgot-per-ip=3`、`password-forgot-per-account=2`。

```text
[change 按 userId]  第 1、2 次 → 400 原密码错误；第 3 次 → 429 TOO_MANY_REQUESTS + Retry-After
                    redis: stownest:rl:pwd:change:user:1 == "3"，TTL > 0（默认 900s）
                    被限流的请求未触达领域层（password_hash 不变）

[forgot 按账号]     第 1、2 次 → 503（通道未开通）；第 3 次 → 429
                    redis: stownest:rl:pwd:forgot:account:demo == "3"

[forgot 按 IP]      同 IP 换 3 个不同账号 → 均 503；第 4 次 → 429
                    redis: stownest:rl:pwd:forgot:ip:127.0.0.1 == "4"

[reset 按账号]      第 1、2 次 → 503；第 3 次 → 429
                    redis: stownest:rl:pwd:reset:account:demo == "3"，
                    stownest:rl:pwd:forgot:account:demo IS NULL（两 scope 计数键独立）
```

开发方原有覆盖仅到 Controller 单测（mock 掉 `RedisRateLimitService`，只证明「抛 429 会被透出」），**阈值与计数键维度是本次 QA 首次给出真 Redis 证据**。

---

### 2.3 补一条开发方没跑的连跑用例（任务硬性要求）

新增 `apps/server/stownest-api/src/test/java/com/stownest/api/it/LegacySeedUpgradeAndPasswordChangeIT.java`（1 例，走真 HTTP + 真 Postgres + 真 Redis）。

```console
$ cd apps/server
$ ./mvnw -B -pl stownest-api -am verify \
    -Dit.test='LegacySeedUpgradeAndPasswordChangeIT,PasswordResetFlowWithSmsChannelIT,PasswordEndpointRateLimitIT'
[INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0 -- in com.stownest.api.it.LegacySeedUpgradeAndPasswordChangeIT
[INFO] Tests run: 4, Failures: 0, Errors: 0, Skipped: 0 -- in com.stownest.api.it.PasswordEndpointRateLimitIT
[INFO] Tests run: 3, Failures: 0, Errors: 0, Skipped: 0 -- in com.stownest.api.it.PasswordResetFlowWithSmsChannelIT
[INFO] Tests run: 8, Failures: 0, Errors: 0, Skipped: 0
[INFO] BUILD SUCCESS
```

用例断言链（防二次哈希 / 重哈希回归）：

```text
0) 前置：users.password_hash == 093a83dd…120b5（V2 devdata 的 SHA-256 种子），且 PasswordHashUtil.matches("stownest123", 该哈希) == true
1) login(demo/stownest123) → 200；库内哈希 startsWith("$argon2id$")   ← 惰性升级
   且 matches("stownest123", 新哈希) == true                          ← 升级未二次哈希
2) 同一 token 立刻 POST /password/change → 200 sessionsRevoked=true
   库内哈希仍 $argon2id$ 且 != 升级后的哈希（随机盐）
   matches("Stownest456", 新哈希) == true；matches("stownest123", 新哈希) == false   ← 未二次哈希
3) me(旧 token) → UNAUTHORIZED；login(旧密码) → 401；login(新密码) → 200
4) 重新登录后库内哈希不再变化（Argon2id 不被重复升级，避免"每登录一次哈希就变"）
```

---

### 2.4 前端认证（`19e707e` + `ea82852`）

#### (a) 生产 profile 下 demo 账号无法自动登录

代码证据（`apps/mobile/src/stores/useSpaceStore.ts#bootstrap`）：

```ts
async function bootstrap(): Promise<void> {
  const useMockOnly = import.meta.env.VITE_USE_MOCK === 'true';
  if (useMockOnly) { enterDemoMode(); return; }

  authState.value = 'loading'; bootstrapError.value = '';
  try { await apiClient.health(); }
  catch (err) { backendMode.value = 'online';
                bootstrapError.value = `无法连接服务端：${describeAuthError(err)}`;
                authState.value = 'error'; return; }          // ← 不再 catch→mock

  if (!apiClient.getToken()) { requireLogin(); return; }      // ← 不再硬编码 demo 自动登录

  try { authData = await apiClient.me(); }
  catch (err) { if (ApiError && status === 401) { requireLogin(); return; }
                bootstrapError.value = `会话校验失败：…`; authState.value = 'error'; return; }
  ...
}
```

```console
$ grep -rn "apiClient.login(" apps/mobile/src/stores/useSpaceStore.ts
# 0 处（bootstrap 内已无 login 调用；仅 login()/switchDemoAccount() 显式动作会调用）
$ grep -rn "backendMode.value = 'mock'" apps/mobile/src --include=*.ts --include=*.vue | grep -v __tests__
apps/mobile/src/stores/useSpaceStore.ts:274   ← 在 logout() 里（不是 catch 回落）
apps/mobile/src/stores/useSpaceStore.ts:295   ← 在 enterDemoMode() 里（显式入口）
```

**生产构建冒烟（独立于开发方 E2E，`import.meta.env.DEV === false`）**
新增脚本 `tests/e2e/scripts/qa-prod-build-smoke.mjs`，前置 `pnpm build && pnpm preview --port 4173`：

```console
$ cd tests/e2e && node scripts/qa-prod-build-smoke.mjs
{
  "results": [
    { "name": "A: /health 失败",
      "bootErrorVisible": true,
      "bootErrorMessage": "无法连接服务端：Failed to fetch",
      "retryBtnCount": 1,
      "demoEntryCount": 0,            ← 生产构建无「进入演示模式」后门
      "authPanelVisible": false,
      "householdSwitcherCount": 0,    ← 未静默渲染 mock 主界面
      "loginCalls": [],
      "apiCalls": ["GET /api/v1/health"] },
    { "name": "B: /health 正常且无 token",
      "bootErrorVisible": false,
      "authPanelVisible": true,       ← 直接落 AuthPanel
      "householdSwitcherCount": 0,
      "demoEntryCount": 0,
      "loginCalls": [],               ← 0 次自动 /auth/login
      "apiCalls": ["GET /api/v1/health"] }
  ],
  "failures": []
}
PASS: 生产构建无 demo 自动登录、无演示模式入口、后端不可达时进入可重试错误态
```

#### (b) 401 → AuthPanel；500/网络 → 可重试错误态（不是 mock）

| 场景 | 断言 | 实测 |
| --- | --- | --- |
| 无 token | `authState='unauthenticated'`，`me` 未被调用，`login` 未被调用 | `useSpaceStore.spec.ts [PKG-01] without any token bootstrap lands on the login panel` ✅ |
| `me` 返回 401 | `setToken(null)` → `unauthenticated` | `…clears invalid token and enters unauthenticated state without any demo auto-login` ✅ |
| `/health` 网络失败 | `authState='error'`、`bootstrapError` 含「无法连接服务端」、`backendMode='online'`、无 `login()` | `…surfaces an explicit error state (retryable) when /health is offline, never silent mock` ✅ |
| `me` 返回 500 | `authState='error'`、`bootstrapError` 含「会话校验失败」、**不**清 token | `…surfaces an explicit error state when /auth/me fails with 500 instead of mocking` ✅ |
| 密码错误 401 文案 | `authError` 文案 == `账号或密码错误` | Playwright `07` case 1 × 5 视口 ✅ |
| 后端离线 UI | `boot-error-panel` + `boot-retry-btn` 可见，`auth-panel` 隐藏 | Playwright `03` × 5 视口 ✅ + 生产冒烟场景 A ✅ |

错误态 UI：`apps/mobile/src/App.vue` 的 `boot-error-panel`（含 `boot-retry-btn` → `store.bootstrap()`），演示入口 `enter-demo-mode-btn` 由 `demoEntryEnabled = import.meta.env.DEV || VITE_USE_MOCK === 'true'` 双重门控。

#### (c) mock 仅显式开关可进

```text
进入 mock 的唯二入口：
1) import.meta.env.VITE_USE_MOCK === 'true'（构建期开关）        → useSpaceStore.ts:315-318
2) 用户点击 boot-error-panel 里的「进入演示模式」按钮            → App.vue:73，且 demoEntryEnabled 门控
演示账号切换器（demo/mom/dad）仅开发态渲染：
  BottomSheetPanel.vue:39  showDemoSwitcher = import.meta.env.DEV && VITE_ENABLE_DEMO_SWITCHER !== 'false'
生产冒烟实测 demoEntryCount == 0（见 (a) 场景 A）。
```

#### (d) 登出后 `EventSource`（SSE）已关闭、无重连

```text
Playwright 07 case 2（× 5 视口全绿）：
  登录 → 打开 Family tab 触发 /api/v1/households/1001/events 长连接
  → 点击 data-testid="logout-btn"
  → 断言 authPanel 可见、householdSwitcher 隐藏
  → 断言 requestfailed 事件（predicate: url 含 /api/v1/households/1001/events）在 15s 内命中
     （AbortController.abort() 在浏览器侧表现为 net::ERR_ABORTED）

单测 07 用例 + useSpaceStore.spec.ts `logout() clears token, detaches SSE and every household/snapshot`：
  expect(sseUnsubscribe).toHaveBeenCalledTimes(1)    ← unsubscribe 只调一次，引用被清空（detachSse）
  expect(mockApiClient.subscribeHouseholdEvents) 未再被调用
  → 无残留连接、无 SSE 重连（attachSse 只在 applyAuthSession/login 里调用，logout 后不经此路径）
```

---

### 2.5 Flyway V5（`V5__auth_password_reset.sql`）

```console
$ docker exec stownest-postgres psql -U stownest -d stownest \
  -c "SELECT installed_rank, version, description, checksum, success FROM flyway_schema_history ORDER BY installed_rank;"
 installed_rank | version |         description          |  checksum   | success
----------------+---------+------------------------------+-------------+---------
              1 | 1       | init schema                  |  1852832703 | t
              2 | 2       | seed demo data               |  1891079859 | t
              3 | 3       | security and auth hardening  | -1209769709 | t
              4 | 4       | search hnsw and media assets |    52217517 | t
              5 | 5       | auth password reset          |  -577388617 | t     ← 新增，success
```

**重复启动不报错**（第二次冷启动后端，原样日志）：

```text
2026-12-10 04:17:18.850 [main] INFO org.flywaydb.core.FlywayExecutor - Database: jdbc:postgresql://localhost:5432/stownest?stringtype=unspecified (PostgreSQL 17.12)
2026-12-10 04:17:18.944 [main] INFO o.f.core.internal.command.DbValidate - Successfully validated 5 migrations (execution time 00:00.037s)
2026-12-10 04:17:18.967 [main] INFO o.f.core.internal.command.DbMigrate - Current version of schema "public": 5
2026-12-10 04:17:18.971 [main] INFO o.f.core.internal.command.DbMigrate - Schema "public" is up to date. No migration necessary.
$ curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8080/api/v1/health
200
```

IT 侧同样自证（`FlywayHnswEmbeddingIT` 5 例通过，且 `PasswordResetFlowWithSmsChannelIT` 上下文启动日志可见 `Successfully validated 5 migrations`）。

**V1/V3/V4 未被修改**（逐字节 sha256 对照 + diff）：

```console
$ git diff eb088c7..ea82852 --stat -- apps/server/stownest-domain/src/main/resources/db/
 .../resources/db/migration/V5__auth_password_reset.sql | 16 ++++++++++++++++
 1 file changed, 16 insertions(+)

$ sha256(V1__init_schema.sql)              base == new  SAME  (ebb34b79…e0cd04)
$ sha256(V3__security_and_auth_hardening)  base == new  SAME  (2458432…5a3e0)
$ sha256(V4__search_hnsw_and_media_assets) base == new  SAME  (b79f3e5e…897e1)
```

CI 的 LF 校验（`.github/workflows/ci-server.yml` 的 `! grep -rn $'\r' …`）本地复跑：

```console
$ cd apps/server && ! grep -rn $'\r' stownest-domain/src/main/resources/db/ stownest-api/src/main/resources/application*.yml && echo "LF OK (no CR found)"
LF OK (no CR found)   exit=0
```

---

### 2.6 Golden Screenshots

**只有 1 张 golden 变更**：

```console
$ git diff eb088c7..ea82852 --name-status -- '*.png'
M  tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/08-state-offline-banner-android-golden-win32.png

$ git diff eb088c7..ea82852 --stat -- '*.png'
 ...08-state-offline-banner-android-golden-win32.png | Bin 86642 -> 86423 bytes
 1 file changed, 0 insertions(+), 0 deletions(-)
```

**`maxDiffPixelRatio` 未被放宽**：

```console
$ git diff eb088c7..ea82852 -- tests/e2e/playwright.config.ts
(空 —— 文件未改动)
$ grep -n "maxDiffPixelRatio" tests/e2e/playwright.config.ts
30:       maxDiffPixelRatio: 0.015,
31:       animations: 'disabled'
```

Golden 实跑（State 08 与其余 9 张全部通过，未产生新的 `-actual`/`-diff` 残留文件，`git status` 干净）：

```text
ok  9 [android-golden]  › Supplementary State 08: Offline Banner & Family View (7.0s)   ← 唯一变更的基准图
ok 21 [desktop-preview] › Core 5 Golden Screenshots (01-splash ~ 05-photo-scan-modal) (14.5s)
...
10 passed / 15 skipped（其余 3 档视口无冻结基准，属设计如此）
```

---

### 2.7 CI workflow 静态审（`3a0f3a7`）

`server-integration` job 逐条核对：

| 审查点 | 实际内容 | 判定 |
| --- | --- | --- |
| Docker 前置 | `Verify Docker daemon is available` 步骤：`docker info`，失败 `exit 1`，绝不 `assumeTrue/@Disabled/continue-on-error` | ✅ |
| 真跑 IT | `./mvnw -B -pl stownest-api -am verify`（failsafe 绑定 `integration-test`+`verify`） | ✅ |
| 防 `verify` 假绿 | `failsafe-summary.xml` 必须存在；`completed >= 13`；`skipped == 0` | ⚠️ 见下 |
| 逐类报告存在性 | 白名单 4 类：`FlywayHnswEmbeddingIT`、`MediaLifecycleAndPresignIT`、`SecurityRbacArgon2AndRateLimitIT`、`ItemCreateSeasonalContractIT` | ⚠️ 见下 |
| 原 job 降为 `test` | `Run unit & architecture boundary tests` 改为 `./mvnw -B test`（只跑 surefire，IT 交给新 job） | ✅ |
| failsafe `failIfNoTests` | `apps/server/stownest-api/pom.xml` 增加 `<failIfNoTests>true</failIfNoTests>`，IT 源码/包含规则失配 → 构建失败 | ✅ |
| job 隔离 | 独立 job、`timeout-minutes: 30`、无 `continue-on-error` | ✅ |

#### 必须判定的问题：白名单未含 `PasswordResetAndChangeIT`（阈值 `completed>=13`）是否会导致 CI 假绿？

**答：会，但只在「新增的这一类 IT 被静默抽掉」这一窄口径下会；对既有 4 类仍有保护。结论：不阻断合入，但合入后第一笔提交必须补齐。**

推演（本次实测数据代入）：

- 当前 5 类共 17 例：`5 + 2 + 2 + 4 + 4 = 17`。
- 若 `PasswordResetAndChangeIT`（4 例）被重命名 / 移出 `**/*IT.java` 规则 / 整个类被 `@Disabled`：
  - `failsafe-summary.xml` 仍会生成 → 存在性检查通过；
  - `completed == 13`，恰好 **等于**阈值下限 `>= 13` → 通过；
  - `skipped == 0` → 通过；
  - 白名单 4 类报告都存在 → 通过；
  - **结论：CI 绿，而 PKG-01 的 4 条核心 IT（503 不假成功 / 双会话吊销 / 改密旧密码错误 / 重置 503 不改哈希）一条没跑。**
- 若被抽掉的是既有 4 类中的任一类：`completed < 13` 或白名单报告缺失 → 失败，守卫有效。
- 更极端：同时抽掉 1 个既有类 + `PasswordResetAndChangeIT` → `completed = 11 < 13` → 失败。

根因是「**魔法数字阈值 + 手写白名单**」两处都只覆盖到「合入时刻的既有 4 类」，新加的第 5 类没人守。`failIfNoTests=true` 只能防「0 例被执行」，防不了「少一类」。

#### 「合入后第一笔补成 5 类 / 阈值 17」是否足够？

**方向正确，但不够，且会立刻失效。**

1. 「5 类 / 阈值 17」只对**当前**的 5 类成立。本次 QA 已把 IT 扩到 **8 类 / 25 例**（新增 `LegacySeedUpgradeAndPasswordChangeIT`、`PasswordResetFlowWithSmsChannelIT`、`PasswordEndpointRateLimitIT`）。若按 5 类清单 + 阈值 17 固化，那么新加的 3 类 8 例将成为下一轮「不被守卫的一类」，同样的假绿需求无限循环。
2. 建议的最小修复（改 `.github/workflows/ci-server.yml` 的断言步骤，不涉及产品代码）：

```yaml
# 用源码目录里的 *IT.java 反推清单，杜绝「白名单漏一类」的结构性假绿
- name: Assert integration tests actually executed (no silent skip)
  run: |
    set -euo pipefail
    summary=stownest-api/target/failsafe-reports/failsafe-summary.xml
    [ -f "$summary" ] || { echo "::error title=No failsafe summary::missing"; exit 1; }
    completed=$(sed -n 's:.*<completed>\([0-9]*\)</completed>.*:\1:p' "$summary")
    skipped=$(sed -n 's:.*<skipped>\([0-9]*\)</skipped>.*:\1:p' "$summary")
    expected_classes=$(cd stownest-api/src/test/java/com/stownest/api/it && ls *IT.java | sed 's/\.java$//' | sort)
    echo "failsafe completed=${completed:-0} skipped=${skipped:-0}"
    echo "expected IT classes:"; echo "$expected_classes"
    for cls in $expected_classes; do
      report="stownest-api/target/failsafe-reports/com.stownest.api.it.${cls}.txt"
      [ -f "$report" ] || { echo "::error title=IT class skipped::$cls produced no failsafe report"; exit 1; }
    done
    expected_min=$(grep -rc "@Test" stownest-api/src/test/java/com/stownest/api/it/*IT.java | awk -F: '{s+=$2} END {print s}')
    [ "${completed:-0}" -ge "$expected_min" ] || { echo "::error title=Too few IT cases::expected >= $expected_min, got ${completed:-0}"; exit 1; }
    [ "${skipped:-0}" -eq 0 ] || { echo "::error title=IT cases skipped::${skipped}"; exit 1; }
```

   （`expected_min` 由源码 `@Test` 计数推导，本次为 25；即便未来只改 `5 类/阈值 17` 的静态版本，也至少要**把 8 个类名逐个列全**。）

3. 附带风险提示：`completed>=13` 与白名单是「事后断言」，而 `-Dit.test` / `-Dtest` 一旦被误加入 CI 命令就会让两者一起失真 —— 建议 CI 断言里额外校验 `git status` 中不存在对 `pom.xml` 的临时 surefire/failsafe 过滤器（可选）。

---

## 3. 阻断项（Blocker）

**无阻断合入的产品级缺陷。** 全部 7 个复验项的关键行为均实测通过。

### 3.1 非阻断但「合入后第一笔必做」

| ID | 项 | 证据 | 最小修复建议 |
| --- | --- | --- | --- |
| CI-1 | `server-integration` 防假绿断言未覆盖新增 `PasswordResetAndChangeIT`（4 类白名单 / `completed>=13`），该 IT 被静默抽掉时 CI 仍绿 | `.github/workflows/ci-server.yml` 断言步骤；实测 5 类 17 例，抽掉该类后 `completed=13` 恰过阈值 | 见 §2.7 代码块：用 `ls *IT.java` 反推类清单 + 由源码 `@Test` 计数推导阈值（本次 8 类 / 25 例） |

---

## 4. 非阻断遗留清单

| ID | 项 | 证据（文件:行） | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| QA-N1 | `410 PASSWORD_RESET_TOKEN_EXPIRED` 在默认配置下 HTTP 层**不可达**：`resetPassword` 先判 `channelAvailable()`，NoOp 生效时直接 503，永远走不到过期判定 | `apps/server/stownest-domain/.../AuthDomainService.java:229-232`（`if (!smsCodePort.channelAvailable()) throw 503;`）位于 `findLatestUnused` 之前 | 接入真实短信通道前，410 分支只有单测覆盖（本次 QA 用 `@MockitoBean` 才在 IT 中覆盖）；用户拿到的是 503 而非 410，语义上可接受但不利排障 | 在 `reset` 的 OpenAPI 描述/README 里注明「未接通道时 503 优先于 410」；或把过期判定前移到通道探测之前（需产品确认文案优先级） |
| QA-N2 | `logout()` 把 `backendMode` 置为 `'mock'`，语义与实际状态（已连接、未登录）不符 | `apps/mobile/src/stores/useSpaceStore.ts:274` | 无用户可见影响（未登录时主界面整体不渲染），但 Family 面板状态文案 `store.backendMode === 'online' ? '实时同步中' : '离线预览'` 的语义被污染，后续若复用该字段易踩坑 | 改为 `'online'`（与 `requireLogin()` 一致）或新增 `'offline'` 枚举 |
| QA-N3 | 生产 bundle 仍包含 `switchDemoAccount()` 的硬编码体验密码 `'stownest123'` | `apps/mobile/src/stores/useSpaceStore.ts:370` | 该 UI 入口已被 `import.meta.env.DEV` 门控，生产不可达；字符串本身在仓库 devdata 中已公开，无新增泄密面，属于「死代码进包」 | 把体验账号常量改为 `import.meta.env.DEV ? 'stownest123' : ''`，或整体移入 dev-only 模块以便 tree-shaking |
| QA-N4 | `ItemCreateSeasonalContractIT` 未覆盖显式 `false` 正向、`"false"` 非法，以及「400 时不落库」 | `apps/server/stownest-api/src/test/java/com/stownest/api/it/ItemCreateSeasonalContractIT.java:86-101` | 契约核心已覆盖，属边角补强（本次 QA 已用原始 HTTP 手工验证 200/`f` 与 400） | 在两个用例里各加一行断言（`false` → 200 且 DB `f`；`"false"` → 400；400 后 `SELECT count(*)` 不变） |

---

## 5. 与开发方自报数字的差异说明

| 指标 | 开发方自报 | 本次实测 | 差异 | 说明 |
| --- | --- | --- | --- | --- |
| server surefire | 88 | **88** | 无 | 逐类计数已在 §2.0.1 列全 |
| server failsafe `completed` | 17 | **17** | 无 | 5 类：5+2+2+4+4 |
| mobile vitest | 52 passed | **52 passed / 6 files** | 无 | — |
| mobile type-check / build | 未自报 | **exit 0 / exit 0** | — | 本次补充实测 |
| Playwright | 15 passed | **60 passed / 15 skipped / 0 failed** | **+45** | 分项：`07`=**20**（4 例 × 5 视口）、`01`+`02`+`03`=**30**（6 例 × 5 视口）、`05`=**10 passed / 15 skipped**。`15` 无法复现：`07` 在本分支是 4 个用例（含「注册入口可用」），即便按 3 例 × 5 视口也应为 15，但实跑 4 例全绿 = 20，推测开发方按加入第 4 个用例之前的版本自报，或只数了单个视口。**以本次为准：60 passed。** |
| 新增 IT 后 failsafe | — | **25**（8 类） | +8 | QA 新增 3 类：`LegacySeedUpgradeAndPasswordChangeIT`(1)、`PasswordResetFlowWithSmsChannelIT`(3)、`PasswordEndpointRateLimitIT`(4) |

---

## 6. 本次复验产出的文件

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `apps/server/stownest-api/src/test/java/com/stownest/api/it/LegacySeedUpgradeAndPasswordChangeIT.java` | 新增测试 | 任务 2.3：SHA-256 种子登录 → Argon2id 升级 → 立刻改密（1 例） |
| `apps/server/stownest-api/src/test/java/com/stownest/api/it/PasswordResetFlowWithSmsChannelIT.java` | 新增测试 | 任务 2.2(c)：模拟已接通道，验证单次消费 / 过期 410 / 只存哈希 / 账号枚举中性（3 例） |
| `apps/server/stownest-api/src/test/java/com/stownest/api/it/PasswordEndpointRateLimitIT.java` | 新增测试 | 任务 2.2(e)：真 Redis 阈值证据，change 按 userId、forgot/reset 按 IP+账号（4 例） |
| `tests/e2e/scripts/qa-prod-build-smoke.mjs` | 新增脚本 | 任务 2.4：生产构建冒烟（无自动登录 / 无演示入口 / 可重试错误态），不在默认 E2E 套件内，需 `pnpm preview` 前置 |
| `docs/qa/06-stage3-wave1-qa-verify-report.md` | 新增文档 | 本报告 |

**未修改任何产品代码**（`apps/server` 主代码、`apps/mobile/src` 非测试代码、`deploy/`、`scripts/ops/`、`.github/workflows/` 全部零改动）。

---

## 7. 清理与残留确认

### 7.1 自起进程与端口

| 自起进程 | 端口 | 收尾 |
| --- | --- | --- |
| `pnpm dev`（vite dev server，E2E 用） | 5173 | 已 `taskkill /T /F`（PID 27504 及子进程 44708） |
| `pnpm preview`（vite preview，生产冒烟用） | 4173 | 已 `taskkill /T /F`（PID 51196 及子进程 10892） |
| `java -jar stownest-api-…-SNAPSHOT.jar`（E2E 后端） | 8080 | 已 `taskkill /T /F`（PID 41180 及子进程 46580） |
| Playwright chromium / headless_shell | — | 用例结束即自退，收尾检查无 `headless_shell` 残留进程 |

收尾实测（3000/5173/4173/8080 全空）：

```console
$ for p in 3000 5173 4173 8080; do if netstat -ano | grep -q ":$p .*LISTENING"; then echo "$p STILL LISTENING"; else echo "$p free"; fi; done
3000 free
5173 free
4173 free
8080 free
```

> 说明：用户本机既有的 Google Chrome 进程（非 Playwright `headless_shell`）未列入清理范围，未做任何 kill。

### 7.2 未被触碰的外部资源

- **未**触碰开发方工作区 `C:/Users/Benjamin/orca/workspaces/StowNest/cachalot`。
- **未**对 PO 的 master 工作区做任何写操作；**未** `git push`（远端无新增分支/提交）。
- Docker 容器 `stownest-postgres` / `stownest-redis` / `stownest-s3` 为复验开始前就存在的既有容器，全程未停止、未重建；dev 库 `flyway_schema_history` 仍为 5 行 `success=t`（仅多出 QA 手工入库的 4 条 `QA-ascii-*` 物品记录，属 dev 库可丢弃测试数据）。

### 7.3 提交状态

```console
$ git log --oneline -3
3da9a4e test(qa): independent re-verification of stage-3 wave-1 (PR-A3 + PKG-01) with report
ea82852 test(e2e): cover login panel and logout SSE teardown
19e707e feat(mobile): add AuthPanel and remove demo auto-login fallback

$ git status --short
(空)

$ git diff ea82852..HEAD --stat
 .../it/LegacySeedUpgradeAndPasswordChangeIT.java   | 142 ++++
 .../api/it/PasswordEndpointRateLimitIT.java        | 177 +++++
 .../api/it/PasswordResetFlowWithSmsChannelIT.java  | 241 +++++++
 docs/qa/06-stage3-wave1-qa-verify-report.md        | 718 +++++++++++++++++++++
 tests/e2e/scripts/qa-prod-build-smoke.mjs          |  73 +++
 5 files changed, 1351 insertions(+)
```

全部变更都在测试代码与 `docs/qa/` 内，**0 处产品代码改动**；未 push。
