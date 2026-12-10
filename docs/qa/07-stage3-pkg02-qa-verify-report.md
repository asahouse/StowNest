# 阶段三 PKG-02 独立复验报告（家庭邀请/成员 RBAC + V7 审计保留）

| 项目 | 值 |
| --- | --- |
| 复验角色 | StowNest QA 执行 worker（独立复验，不采信开发方自报数字） |
| 被测基线 | `23a0aad`（V7 审计保留），父 `facaa48` |
| 被测提交链 | `23a0aad` ← `c1cd0fb` ← `9e476b9` ← `6b05b64` ← `5b9fb65` ← `3348af5` ← `759cbbf` ← `5c0f68d` ← `29164e4` ← `facaa48`（共 9 个提交，实测 `git log --oneline -10` 已核对） |
| 复验分支 | `asahouse/stage3-qa-pkg02-verify`（基于 `23a0aad`，**未 push**） |
| 复验 worktree | `C:/Users/Benjamin/orca/workspaces/StowNest/pkg02-qa-verify` |
| 环境 | Windows 11 / JDK 25.0.1（`release 21` 编译）/ Maven wrapper / Node 24.12.0 / pnpm 11.28.5 / Docker 29.10.1 / Playwright 1.65.2 / Git 2.52.0 |
| 基础设施 | 复用既有容器 `stownest-postgres`(5432, pgvector/pgvector:pg17)、`stownest-redis`(6380, redis:7-alpine)、`stownest-s3`(9000)。**独立库 `stownest_qa_pkg02`**（全新创建，避免污染共享 dev 库）；IT 用 Testcontainers 自起 pg17 + redis |
| 复验时间 | 2026-12-10 |

## 0. 结论（Go / No-Go）

**总判定：Go（可合入）**。无阻断项；1 项「与 spec 口径不一致」的偏差（C：邀请码失败状态码不中性）+ 8 项非阻断遗留，最小修法见 §6。

PO 追加口径的执行结果：
1. **生产限流默认值仍是 10 次 / 15 分钟 / 用户 —— 双证据成立，不阻断。** 见 §2-C。
2. `docs/04-api-contract.md` 的 SSE/角色生效说法与实测**逐条一致**（无需改文档），见 §2-E。
3. `ci-e2e-security.yml` 判定：**无「全剧本 × 全视口」矩阵缺口 → 不阻断合入**；但 `05-visual-golden` 在 3 个非基准视口按设计 skip，口径需在 README 里写清，见 §3-R3。

| # | 复验项 | 结论 | 关键实测 |
| --- | --- | --- | --- |
| A | 最后一名 OWNER 保护 | **Go** | self-leave → **409**「你是唯一屋主…」；ADMIN 移除 OWNER → **403**；OWNER 移除自己 → **400**；把唯一 OWNER 降级 → **400**；被拒后 `household_members` 仍 1 行、`owner_user_id` 不变 |
| B | 解散家庭 | **Go** | `confirmName` 不一致 → 400；非 OWNER → 403；解散后 snapshot/items/members/invites/events **全部 403**（零 404/零 500，口径单一）；OWNER 的 SSE 立刻断流；`households`/`household_members`/`household_invites` 均 0 行；旧邀请码兑换 → 404 |
| C | 邀请码限流 | **Go（含 1 项偏差）** | #01~#10 → 404，#11 → **429** + `Retry-After: 899`；换 `X-Forwarded-For`/`X-Real-IP` → 仍 429（键 `stownest:rl:invite:join:user:3`，TTL 899s）；**生产默认值 10/900s 双证据成立**。偏差：不存在码 404 / 过期码 400 / 已撤销码 409 —— 状态码**不中性**（§6-N1） |
| D | VIEWER 越权 | **Go** | create / take / return / delete item、media/presign、create invite **全部 403**；members / snapshot / items / items/search **全部 200** |
| E | 角色变更即时生效（含 SSE） | **Go** | 同一 token：MEMBER→VIEWER 后紧接着 `POST /items` **403**、`GET /members` **200**（无需重登）；降级后既有 SSE **未断流且仍收到 `space-changed` 广播**；被移除后 SSE **立刻断流**（不等 30 分钟超时）；与 `docs/04-api-contract.md` §3.2 **逐条一致** |
| F | 邀请码一次性与并发 | **Go** | `max_uses=1` 并发两人：mom **200** / dad **409「邀请码使用次数已达上限」**，`used_count=1`，`household_members` 仅 2 行（OWNER+胜者）、重复行 **0**；对照组 `max_uses=10` 并发两人均 200、`used_count=2` |
| G | 跨租户隔离 | **Go** | 非成员访问他人 `householdId` 的 members/snapshot/items/invites **全部 403**（统一文案，不泄露存在性）；不存在的 `householdId` 同样 **403**（与存在的不可区分） |
| H | 观测性（范围已定） | **Go（含 1 项措辞偏差）** | `activity_logs` 四类动作齐备：`household_dissolve=6`、`invite_redeem=7`、`member_leave=1`、`member_remove=2`；`action_type`/`location_label` 全部固定枚举/固定文案；**本笔零新增 Prometheus 指标/看板**（`git diff` 无任何 `MeterRegistry`/`Counter.builder`/`@Timed`/`monitoring/`/`deploy/` 变更）。偏差：`summary` 载荷含屋企名/成员昵称（§6-N2） |
| I | E2E 与视觉 | **Go** | `08-household-manage`：**10 passed**（2 剧本 × 5 视口）；`05-visual-golden`：**10 passed / 15 skipped**（5 剧本 × 仅 `android-golden`+`desktop-preview` 两个基准视口）；`maxDiffPixelRatio: 0.015` **未放宽**（`playwright.config.ts` 不在 diff 内）；基准 png **零变更** |
| J | 迁移 | **Go** | Flyway `V1→V7` 顺序应用成功（`now at version v7`）；`activity_logs.household_id` 可空、外键 `fk_activity_logs_household_id … ON DELETE SET NULL`（`pg_constraint.confdeltype='n'` **实查**）；V7 对已到 v7 的库**重放成功**（幂等）；V1/V3/V4/V5 sha256 与基线**逐字节相同** |
| R1 | V7 审计保留 | **Go** | 解散后 `household_dissolve` 行仍在（`household_id=NULL`、`household_ref_id=1004`）；索引 `idx_logs_household_ref` 可用（`Index Scan`）；普通成员活动流 **200 且不含该行**；**无新增可枚举他人解散历史的 HTTP 端点**（新增 7 条路由全在 `@RequireHouseholdRole` 下，无 audit/history 端点） |
| R2 | 角色缓存 | **Go** | 直接改库：redis 缓存值仍 `MEMBER`（TTL 599s），随后写操作 **200**（命中 ≤10 分钟陈旧窗口，与文档一致）；手动 `DEL` 后 **403**；走 API 变更：立刻 200 / 立刻 403（双向即时） |
| R3 | 全量 E2E 口径 | **Go（非阻断）** | `pnpm --dir tests/e2e test` = `playwright test`，**无 `--grep`/`--project` 过滤**，8 个 spec × 5 project 全部执行；唯一缺口是 `05` 的 3 视口按设计 skip，见 §3-R3 |
| 守卫 | CI 守卫自证（`29164e4`） | **Go（含 2 处 fail-open，非阻断）** | 正证 `expected_sum=39 == completed=39, skipped=0` → OK；反证（`@Disabled` 一个 IT）→ Maven 仍 **exit 0**、守卫 **判红 exit 1**；已完整还原 |
| 回归 | Wave 1 回归面 | **Go** | `seasonal` 契约成立（缺省/`true`/`false` → 200，`"true"`/`""`/`1`/`0` → 400）；`07-auth-login-panel` **20 passed**；前端 `pnpm test` **66/66**（Wave 1 基线 52，+14） |

---

## 1. 工作区与基线核对

```console
$ git checkout -b asahouse/stage3-qa-pkg02-verify 23a0aad
Switched to a new branch 'asahouse/stage3-qa-pkg02-verify'

$ git log --oneline -10
23a0aad feat(api): retain household audit trail across dissolution (V7)
c1cd0fb docs(rbac): record the dissolve-audit cascade limitation and its minimal follow-up
9e476b9 ci(e2e): raise invite-join rate limit for the Playwright environment
6b05b64 fix(mobile): keep the household switch that lands during login
5b9fb65 test(e2e): household invite and member management
3348af5 feat(mobile): household manage sheet with role-gated actions
759cbbf feat(api): household member/invite lifecycle with RBAC and audit
5c0f68d test(api)+fix(mobile): seasonal contract cases and QA-N2/N3 corrections
29164e4 ci(server): derive IT class list and expected count from sources with exact-match guard
facaa48 Merge branch 'asahouse/stage3-qa-verify' into master: stage-3 Wave 1 (PR-A3 + PKG-01) …

$ git rev-parse HEAD HEAD^
23a0aad92ed3e781604b5e6a6274683dba6c7b2e
c1cd0fb368988fb72dda50bc0b612e2d86bdf116
```
9 个提交、HEAD=`23a0aad`、父=`c1cd0fb`（其父 `facaa48`）与任务书一致。`git diff --stat facaa48..23a0aad` = 37 files changed, 3589 insertions(+), 48 deletions(-)。

**未触碰** `C:/Users/Benjamin/orca/workspaces/StowNest/barb`；未改 `master`；未 `git push`；未改任何产品代码（`apps/server` 主代码 / `apps/mobile/src` 非测试代码 / `deploy/` / `scripts/` / `.github/workflows/` 全部零改动）。

## 2. A~J 逐条结论与证据

复验使用两套独立证据：(1) 后端 `mvnw clean verify` 的真实 Testcontainers IT；(2) QA 自建的黑盒探针 `tests/qa/pkg02-verify-probe.sh`（真 HTTP + 真 PostgreSQL + 真 Redis，独立库 `stownest_qa_pkg02`，未注入 `STOWNEST_INVITE_JOIN_PER_USER` 以验证**默认**阈值）。探针全文见仓库文件；本节所有 `HTTP xxx` 均为探针原始输出。

### A. 最后一名 OWNER 保护（两条路径都测）

```
== A-1 唯一 OWNER 主动退出（self-leave 路径，期望 409 且家庭状态不被破坏） ==
create H_A -> HTTP 200 householdId=1004
leave(sole OWNER) -> HTTP 409  {"code":"CONFLICT","message":"你是唯一屋主，请先转让屋企或解散",...}
  家庭状态: 1 名成员, owner_user_id=1
  被拒后 GET members -> HTTP 200（家庭未被破坏）

== A-2 唯一 OWNER 被他人 remove（被移除路径，期望 4xx 明确拒绝，非 500） ==
  mom join -> HTTP 200
  mom -> ADMIN -> HTTP 200
  ADMIN 移除唯一 OWNER -> HTTP 403  {"code":"HOUSEHOLD_ACCESS_DENIED","message":"屋企屋主不可被移除，请先转让屋企或解散",...}
  OWNER 移除自己 -> HTTP 400  {"code":"BAD_REQUEST","message":"不能移除自己，请使用「退出屋企」",...}
  把唯一 OWNER 降级 -> HTTP 400  {"code":"BAD_REQUEST","message":"至少保留一位屋企房主 (OWNER)",...}
  家庭状态: OWNER:1 ADMIN:2
```

结论：**Go**。两条路径都是明确 4xx（409/403/400），零 500，且拒绝后家庭状态（成员行数、`owner_user_id`）未被破坏。代码路径：`HouseholdDomainService.java:288-308`（leave 的 `countByRole <= 1` 判定）、`:275-277`（remove 的 OWNER 拦截）、`:483-491`（唯一 OWNER 降级拦截）。

### B. 解散家庭

```
== B-1 == 
  confirmName 不一致 -> HTTP 400  {"message":"屋企名称不一致，请重新输入后再解散"}
  非 OWNER 解散 -> HTTP 403  {"message":"当前账号不属于该屋企或访问权限已撤销"}

== B-2 解散后 snapshot/items/members/invites 口径一致性 + SSE 断流 ==
  OWNER SSE 建连行数: 3
  OWNER 解散(名字一致) -> HTTP 200  {"data":{"dissolved":true,"householdId":1004}}
  解散后 OWNER SSE 已断流 -> PASS
  GET /households/1004/snapshot   -> 403
  GET /households/1004/items      -> 403
  GET /households/1004/members    -> 403
  GET /households/1004/invites    -> 403
  GET /households/1004/events     -> 403
  POST leave on dissolved         -> 403
  用已解散屋企的邀请码兑换 -> HTTP 404
  households 行数=0  household_members 行数=0  household_invites 行数=0
```

结论：**Go**。解散后全部端点统一 **403**（不是 403/404 混用，也零 500），SSE 立刻 `complete()`，成员与邀请码全部失效（`household_invites` 级联删除，旧码兑换 404「邀请码无效或不存在」）。代码路径：`HouseholdController.java:175-190`（dissolve 后逐个 `disconnectUser`）、`HouseholdPermissionAspect.java:56-62`（成员行不存在 → 统一 403）。

### C. 邀请码限流（含 PO 追加口径的「生产默认值」双证据）

**C-1 默认阈值仍然是 10 次 / 15 分钟 / user（未注入任何环境变量）：**

```
== C-1 ==
  #01 -> 404
  …
  #10 -> 404
  #11 -> 429  {"code":"TOO_MANY_REQUESTS","message":"邀请码兑换尝试过于频繁，请稍后再试",...}
  #12 换源 IP (X-Forwarded-For) -> 429（期望仍 429：键含 userId）
  #13 换 X-Real-IP -> 429（期望仍 429）
  Retry-After 响应头: Retry-After: 899
  redis 键: stownest:rl:invite:join:user:3 stownest:rl:invite:join:user:2
  TTL(user:3)=899 秒
```

**生产默认值 10/900s 的「配置 + 代码」双证据：**

| 证据类型 | 位置 | 内容 |
| --- | --- | --- |
| 配置（默认值） | `apps/server/stownest-api/src/main/resources/application.yml:72-73` | `invite-join-per-user: ${STOWNEST_INVITE_JOIN_PER_USER:10}` / `invite-join-window-seconds: ${STOWNEST_INVITE_JOIN_WINDOW_SECONDS:900}` |
| 配置（生产 profile 未覆盖） | `apps/server/stownest-api/src/main/resources/application-prod.yml` | 全文**无** `rate-limit` 段 → 直接继承 `application.yml` 的 10/900 |
| 配置（其他 profile 未覆盖） | `application-dev.yml` / `application-staging.yml` | 均无 `rate-limit` 段 |
| 代码（fallback 常量） | `apps/server/stownest-auth/.../RateLimitProperties.java:24-25` | `private int inviteJoinPerUser = 10;` / `private int inviteJoinWindowSeconds = 900;` |
| 放宽位置 | `.github/workflows/ci-e2e-security.yml:63,71` + `tests/e2e/README.md:18,24` | 仅在 **CI workflow 的环境变量注入** 与 E2E 文档前置条件里出现 `STOWNEST_INVITE_JOIN_PER_USER: '400'`；`deploy/` 全仓**无**该变量 |
| 提交范围 | `git show 9e476b9 --stat` | 只改 `ci-e2e-security.yml`(4 行) + `tests/e2e/README.md`(5 行)，**未触碰** `application*.yml` 与 `RateLimitProperties` |

→ 按 PO 判定规则（「放宽能落到生产 profile 生效的位置」才算阻断）：**不能**，放宽只存在于 CI 注入与 E2E 文档，生产默认值仍是 10 次 / 15 分钟。**不阻断。**

**C-2 失败态的状态码中性性（偏差，见 §6-N1）：**

```
  不存在码 -> HTTP 404  {"code":"RESOURCE_NOT_FOUND","message":"邀请码无效或不存在"}
  已过期码 -> HTTP 400  {"code":"BAD_REQUEST","message":"邀请码已过期，请联系屋企管理员重新生成"}
  已撤销码 -> HTTP 409  {"code":"CONFLICT","message":"邀请码已被撤销，请联系屋企管理员重新生成"}
```
spec 要求「过期码与不存在码文案状态码中性」，实测三种失败态给出 **404 / 400 / 409** 三种码与三套文案 → **偏差成立**。缓解因素：兑换已按 `userId` 限流 10 次/15 分钟，枚举 32^6 空间不可行。判定：**非阻断**，最小修法见 §6-N1。

### D. VIEWER 越权

```
PATCH mom->VIEWER -> HTTP 200
  VIEWER POST items(create)       -> HTTP 403  {"message":"需要屋企角色 MEMBER 及以上，当前为 VIEWER"}
  VIEWER POST items/{id}/take     -> HTTP 403
  VIEWER POST items/{id}/return   -> HTTP 403
  VIEWER DELETE items/{id}        -> HTTP 403
  VIEWER POST media/presign       -> HTTP 403
  VIEWER POST invites             -> HTTP 403  {"message":"需要屋企角色 ADMIN 及以上，当前为 VIEWER"}
  VIEWER GET members   (读放行)    -> HTTP 200
  VIEWER GET snapshot  (读放行)    -> HTTP 200
  VIEWER GET items     (读放行)    -> HTTP 200
  VIEWER GET items/search (读放行) -> HTTP 200
```
结论：**Go**。写接口 6/6 全部 403、读接口 4/4 全部 200。对照基线证明 403 来自角色而非别的校验：同一账号 `MEMBER` 时 `POST /items` → **200**（`E-1a MEMBER 基线`）。

### E. 角色变更即时生效（重点，含 SSE）+ 与文档逐条对证

**E-1 同一 token，无需重登（文档 §3.2 第 1 条）**

```
API mom->MEMBER -> HTTP 200
同一 token POST items -> HTTP 200（期望 200）
API mom->VIEWER（同一条 token 不换） -> HTTP 200
紧接着 POST items -> HTTP 403  {"message":"需要屋企角色 MEMBER 及以上，当前为 VIEWER"}
紧接着 GET members -> HTTP 200（期望 200）
```

**E-2 SSE：降级不断流、仍收广播；被移除立刻断流（文档 §3.2 第 2 条）**

```
  建连后 mom 收到 3 行; 首 3 行: event:connected / data:{"householdId":1003}
  降级 mom->VIEWER -> HTTP 200
  dad join -> HTTP 200
  owner 移除 dad（触发 space-changed 广播） -> HTTP 200
  降级+广播后 mom 的 SSE 仍存活 -> PASS（降级不误杀）
  广播后 mom 的 SSE 行数: 6      是否收到 space-changed: 1
  owner 移除 mom -> HTTP 200
  被移除后 mom 的 SSE 已断流 -> PASS（不等 30 分钟超时/25 秒心跳）
  SSE 尾 3 行: event:space-changed / data:{"snapshotVersion":4,...,"summary":"家庭成员已更新"}
  被移除后 mom GET members -> HTTP 403
  被移除后 mom 重建 SSE -> HTTP 403
```

**与 `docs/04-api-contract.md` §3.2 的反证对账表**

| 文档原文（`docs/04-api-contract.md` §3.2） | 实测 | 是否一致 |
| --- | --- | --- |
| 「**写接口：即时生效，无需重登。**…把成员从 `MEMBER` 改为 `VIEWER` 后，紧接着的 `POST /items` 立刻 403，而 `GET /members`、`GET /snapshot` 仍 200」 | 同一 token `PATCH→VIEWER` 后 `POST /items`=**403**，`GET /members`=**200** | ✅ 一致（**不需要重登**，实测复现） |
| 「`MEMBER → VIEWER` 降级后既有连接仍会收到事件」 | 降级后连接存活，且收到 `space-changed`（1 次） | ✅ 一致 |
| 「成员被**移除 / 主动退出 / 屋企解散**时…服务端…主动 `complete()`…浏览器侧表现为流关闭（`__EOF__`），不需要重登、也不必等 30 分钟超时或 25 秒心跳」 | 移除后连接**立即**关闭（2s 内）；解散后 OWNER 连接**立即**关闭 | ✅ 一致（无需重登） |
| 「直接改库（不经业务接口）变更角色时，最多会有 10 分钟的 Redis 角色缓存陈旧窗口…运维改库后需手动 `DEL stownest:hm:role:{householdId}:{userId}`」 | 见 R2：改库后缓存仍 `MEMBER`（TTL 599s）、写操作 200；`DEL` 后 403 | ✅ 一致 |
| 「（邀请码兑换等）角色变更路径…都会 `evict` 对应的 Redis 角色键」 | `leave`/`remove`/`transfer-owner`/邀请兑换/`updateMemberRole` 全部调用 `roleCacheService.evict(...)`（`HouseholdDomainService.java:132,278,301,342-343,374,442,493`） | ✅ 一致 |

结论：**Go**。文档与实测**零差异**，没有「文档说需要重登但实际不用（或反之）」的情况，因此按 PO 口径（文档与实测不一致即不通过）**本项通过**，且**无需订正文档**。

### F. 邀请码一次性与并发（重点实测）

```
== F-1 max_uses=1 同一邀请码并发两人兑换（H_F 上 mom/dad 均非成员，先清限流计数）==
  H_F 现有成员: OWNER:1
  码=HCQDLF  max_uses/used_count=1/0
  并发#1(mom) -> HTTP 200  {"role":"MEMBER",...}
  并发#2(dad) -> HTTP 409  {"code":"CONFLICT","message":"邀请码使用次数已达上限",...}
 invite_code | max_uses | used_count
 HCQDLF      |        1 |          1
 household_id | user_id |  role
         1006 |       1 |  OWNER
         1006 |       2 | MEMBER
  household_members 行数(household=1006): 2（期望 1=只有 demo OWNER，至多 +1 胜者 = 2）
  同 (household,user) 重复行数: 0
  已耗尽码再兑一次(mom) -> HTTP 200（已是成员，幂等返回）

== F-2 max_uses=10 对照组 ==
  并发#1(mom) -> HTTP 200   并发#2(dad) -> HTTP 200
  H_F10 成员: OWNER:1 MEMBER:2 MEMBER:3    used_count: 2
```

结论：**Go**。一 200 / 一 409、`used_count=1`、`household_members` 无双写、重复行 0。对照组（`max_uses=10`）两人都成功、`used_count=2`，证明 200/409 差异确实来自 `max_uses` 而非时序偶然。机制：`HouseholdInviteMapper.selectByCodeForUpdate`（`SELECT … FOR UPDATE`）串行化 + 条件自增 `WHERE used_count < max_uses AND expires_at > NOW() AND revoked_at IS NULL` 双防线 + 撞 `uk_household_user` 整笔回滚（`HouseholdDomainService.java:435-441`）。

「已接受码复用失败」的口径说明：**他人**复用 → **409**（本实测 dad）；**已加入者本人**复用 → **200 幂等**返回自己的成员摘要（`HouseholdDomainService.java:400-407` 的 early return）。后者不产生越权，但与「复用必须失败」的字面口径不同，见 §6-N2。

### G. 跨租户隔离

```
  demo(非成员) GET /households/1005/members   -> 403  {"message":"当前账号不属于该屋企或访问权限已撤销"}
  demo(非成员) GET /households/1005/snapshot  -> 403
  demo(非成员) GET /households/1005/items     -> 403
  demo(非成员) GET /households/1005/invites   -> 403
  不存在的 householdId /members               -> 403（与存在的不可区分）
```
结论：**Go**。跨租户 **403**（不是 404/500），且「不存在」与「存在但非成员」返回**完全相同**的 403，无存在性泄露。邀请码只能加入码所属屋企（F 段成员表 `household_id` 断言 + `Used` 计数一致）。

### H. 观测性（范围已定）

```
    action_type     |   location_label    | count
 household_dissolve | 家庭管理 · 屋企设置 |     6
 invite_redeem      | 家庭管理 · 邀请码   |     7
 member_leave       | 家庭管理 · 成员     |     1
 member_remove      | 家庭管理 · 成员     |     2
  action_type 去重清单: ADD,household_dissolve,invite_redeem,member_leave,member_remove,TAKE,UPDATE
```
- **四类动作齐备**：leave / remove / dissolve / invite-redeem 全部落 `activity_logs`。
- **`action_type` / `location_label` 不含用户输入**：新增四类的 `action_type` 是 `HouseholdDomainService.java:49-53` 的固定常量，`location_label` 是 `:56-58` 的三个固定文案（`家庭管理 · 成员|邀请码|屋企设置`）；探针实测去重结果只有这三个值。
- **本笔零新增 Prometheus 指标/看板**：`git diff facaa48..23a0aad` 中 `MeterRegistry|Counter.builder|Gauge.builder|Timer.builder|micrometer|@Timed|DistributionSummary|Gauge` **零命中**；`monitoring/`、`deploy/`、`scripts/` **零变更**（`git diff --stat` 为空）。
- 偏差（非阻断，§6-N2）：`summary` 列含屋企名/成员昵称。

### I. E2E 与视觉

```
$ pnpm exec playwright test specs/08-household-manage.spec.ts
Running 10 tests using 1 worker
  ok 1..10  [android-compact|android-golden|android-standard|tablet-portrait|desktop-preview]
  10 passed (2.3m)

$ pnpm exec playwright test specs/05-visual-golden-screenshots.spec.ts
Running 25 tests using 1 worker
  ok 6..10   [android-golden]      (5 剧本)
  ok 21..25  [desktop-preview]     (5 剧本)
  15 skipped  10 passed (1.6m)
```
- `08-household-manage`：2 剧本 × 5 视口 = **10 passed**，零失败零跳过。
- `05-visual-golden-screenshots`：5 剧本 × **2 个基准视口**（`android-golden` 390×844、`desktop-preview` 1440×900）= **10 passed**；其余 3 视口 `15 skipped`，原因是 spec 内 `GOLDEN_VIEWPORTS = new Set(['android-golden','desktop-preview'])` 的 `test.skip`（`tests/e2e/specs/05-visual-golden-screenshots.spec.ts:11,61-66` 的 `beforeEach`）——这是**本笔之前的既有设计**（`05` 与 `playwright.config.ts` 均不在 `git diff facaa48..23a0aad` 内）。
- `maxDiffPixelRatio: 0.015` **未放宽**：`tests/e2e/playwright.config.ts` 不在 diff 内，工作区实读仍为 `0.015`（`playwright.config.ts:24`）。
- **Golden 零回退**：`tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/` 在 diff 中 **零变更**（无新增/无更新 png），10 次基准比对全通过。
- **新增 UI 的视觉覆盖说明**：本笔新增 `apps/mobile/src/components/HouseholdManageSheet.vue`（518 行）+ `BottomSheetPanel.vue` 改动，但**没有新增对应的 golden 截图**。故新 UI 的视觉回归目前只由 `08-household-manage` 的功能断言（DOM/文案/可见性）兜底，属覆盖缺口（非阻断，§6-N5）。
- 后端前置条件：`STOWNEST_LOGIN_IP_LIMIT=400` + `STOWNEST_INVITE_JOIN_PER_USER=400`（与 `ci-e2e-security.yml` 完全一致；单纯 `STOWNEST_LOGIN_IP_LIMIT=400` 会因本笔新增的按 userId 兑换限流在 5 视口 × 多剧本下被打成 429）。

### J. 迁移

**J-1 Flyway 顺序与 checksum（全新库 `stownest_qa_pkg02`，dev profile）**

```
2026-12-10 ... DbMigrate - Current version of schema "public": << Empty Schema >>
  Migrating schema "public" to version "1 - init schema"
  Migrating schema "public" to version "2 - seed demo data"
  Migrating schema "public" to version "3 - security and auth hardening"
  Migrating schema "public" to version "4 - search hnsw and media assets"
  Migrating schema "public" to version "5 - auth password reset"
  Migrating schema "public" to version "6 - household invite revocation"
  Migrating schema "public" to version "7 - activity logs audit retention"
  Successfully applied 7 migrations to schema "public", now at version v7 (execution time 00:00.180s)
```
```
 installed_rank | version |          description          |  checksum   | success
              1 | 1       | init schema                   |  1852832703 | t
              2 | 2       | seed demo data                |  1891079859 | t
              3 | 3       | security and auth hardening   | -1209769709 | t
              4 | 4       | search hnsw and media assets  |    52217517 | t
              5 | 5       | auth password reset           |  -577388617 | t
              6 | 6       | household invite revocation   | -1185032357 | t
              7 | 7       | activity logs audit retention |   466713650 | t
```

**J-2 `V1~V6` 未被修改（逐文件 sha256 证据）**

| 文件 | 工作区（`23a0aad`）sha256 | 基线（`facaa48`）sha256 | 结论 |
| --- | --- | --- | --- |
| `V1__init_schema.sql` | `ebb34b79752f7f26de31aa807dbebc1b63f5027949b39a313f058d9523e0cd04` | `ebb34b79…3e0cd04` | 相同 |
| `V3__security_and_auth_hardening.sql` | `245843221d1dfb2c668ebb06d069685a5123cdd2035ed4ccbe06f15ca9ece49e` | `24584322…9ece49e` | 相同 |
| `V4__search_hnsw_and_media_assets.sql` | `b79f3e5ed18945a6287f712eb61e5beab378ac4dcd1c7fda03ef552d628897e1` | `b79f3e5e…8897e1` | 相同 |
| `V5__auth_password_reset.sql` | `adf9eb191f530d182801883ace665ba678ddd4e7f4073649069656290589973b` | `adf9eb19…89973b` | 相同 |
| `V6__household_invite_revocation.sql` | `8483c4beb6b94ad05013c14ab55d54c8d7855d4600d90698694431eaec9ff8f2` | （基线不存在） | **本笔新增**，非修改 |

`git diff --stat facaa48..23a0aad -- …/db/migration/V1,V3,V4,V5` **为空**。**重要澄清**：任务书假设 V6 已存在，实测 `V6`/`V7` **都是本笔新增**（`git log --diff-filter=A` 显示 V6 由 `759cbbf` 加入、V7 由 `23a0aad` 加入）。结论不变且更强：**没有任何已应用过的迁移被改动**，因此不存在 checksum 漂移风险；基线已有的 V1/V3/V4/V5 逐字节相同。

**J-3 `household_id` 外键确为 `ON DELETE SET NULL`（`pg_constraint` 实查，不看迁移文本）**

```
$ psql -c "SELECT c.conname, pg_get_constraintdef(c.oid), c.confdeltype FROM pg_constraint c WHERE c.conrelid='activity_logs'::regclass AND c.contype='f';"
             conname              |                                   def                                   | confdeltype
 activity_logs_actor_user_id_fkey | FOREIGN KEY (actor_user_id) REFERENCES users(id)                        | a
 fk_activity_logs_household_id    | FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE SET NULL | n

$ psql -c "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name='activity_logs' AND column_name IN ('household_id','household_ref_id');"
 household_id     | YES
 household_ref_id | YES
```
`confdeltype='n'` = `SET NULL`（`c`=CASCADE、`r`=RESTRICT、`a`=NO ACTION），约束名也不是硬编码的 `activity_logs_household_id_fkey`，而是迁移里通过 `pg_constraint` 发现旧名后替换成的 `fk_activity_logs_household_id`。

**J-4 V7 可重复执行（对已到 v7 的库再跑一遍同一文件）**

```
$ psql -v ON_ERROR_STOP=1 -f V7__activity_logs_audit_retention.sql
ALTER TABLE
NOTICE:  column "household_ref_id" of relation "activity_logs" already exists, skipping
ALTER TABLE
CREATE INDEX
NOTICE:  relation "idx_logs_household_ref" already exists, skipping
UPDATE 0
DO
$ echo $?
0
```
重放后外键仍只有一条 `fk_activity_logs_household_id … ON DELETE SET NULL`，**未产生重复约束**，`ON_ERROR_STOP=1` 下 exit 0。结论：**Go**。

## 3. V7 专项与 R1~R3

### R1 V7 审计保留

**R1-1 解散后仍可按 `household_ref_id` 倒查**

```
$ psql -c "SELECT id, household_id, household_ref_id, actor_user_id, action_type, location_label, summary, created_at FROM activity_logs WHERE household_ref_id=1004 ORDER BY id;"
 id | household_id | household_ref_id | actor_user_id |    action_type     |   location_label    |              summary              |          created_at
 11 |              |             1004 |             2 | invite_redeem      | 家庭管理 · 邀请码   | 通过邀请码加入了屋企「QAPROBE-A」 | 2026-12-10 14:16:26.713815+00
 19 |              |             1004 |             2 | member_leave       | 家庭管理 · 成员     | 退出了屋企「妈妈」                | 2026-12-10 14:16:39.441056+00
 20 |              |             1004 |             1 | household_dissolve | 家庭管理 · 屋企设置 | 解散了屋企「QAPROBE-A」           | 2026-12-10 14:16:43.040314+00
  其中 household_dissolve 行 household_id 是否为 NULL: t
```
索引可用性（强制关掉 seqscan 验证索引可被选用）：
```
$ SET enable_seqscan=off; EXPLAIN SELECT * FROM activity_logs WHERE household_ref_id=1004 AND action_type='household_dissolve';
 Index Scan using idx_logs_household_ref on activity_logs  (cost=0.13..8.15 rows=1 width=1058)
   Index Cond: (household_ref_id = 1004)
   Filter: ((action_type)::text = 'household_dissolve'::text)
```
（默认计划是 `Seq Scan`：表只有 6 行，优化器选 seqscan 属正常，不是缺少索引。）

**R1-2 普通成员的活动流既不报错也不出现该行（接口实测，不只 SQL）**

```
== R1-2 普通成员活动流：不报错且不出现该解散行（HTTP 实测） ==
  mom GET /households/1001/snapshot -> HTTP 200
  logs_count=3
  contains_household_dissolve=False
  contains_dissolved_household_ref_1004=False
  sample=[{"id":"1","time":"18 分钟前","member":"爸爸","action":"拿走了「家用剪刀与封箱胶带」","roomLabel":"主卧 · 书桌抽屉",...},
          {"id":"2",...,"member":"妈妈","action":"更新了「布洛芬缓释胶囊」保质期",...},
          {"id":"3",...,"member":"我","action":"收纳了「长款防风羽绒服」并标记换季",...}]
  mom 可见口径 household_dissolve 行数（应为 0）: 0
```
活动流仍按 `household_id` 取行，解散后被置空的行自然不可见，**且没有引入 `household_ref_id` 兜底查询**，所以不报错也不泄露。

**R1-3 未新增可枚举他人解散历史的 HTTP 端点**（路由清单对比）

```
$ git diff facaa48..23a0aad | grep -E "^\+.*(@GetMapping|@PostMapping|@PatchMapping|@DeleteMapping|@RequestMapping)"
    @GetMapping("/{householdId}/invites")
    @PostMapping("/{householdId}/invites/{inviteId}/revoke")
    @GetMapping("/{householdId}/members")
    @DeleteMapping("/{householdId}/members/{memberUserId}")
    @PostMapping("/{householdId}/leave")
    @PostMapping("/{householdId}/transfer-owner")
    @DeleteMapping("/{householdId}")
```
7 条新增路由全部在 `HouseholdController` 上并带 `@RequireHouseholdRole`，**没有** audit / history / dissolve-log 一类端点。`findDissolutionAudits` 只暴露在 `HouseholdDomainService.java:504-509` + `ActivityLogMapper.selectByHouseholdRefIdAndAction`，注释（`:497-503`）显式说明「不提供 HTTP 端点，否则等于允许枚举他人历史」。结论：**Go**。

### R2 角色缓存（两条路径都给实测）

```
== R2-1 直接改库 → ≤10 分钟陈旧窗口 ==
  改库前 demo(MEMBER) POST items -> HTTP 200（基线可写）
  已直接改库 demo=>VIEWER（不经业务接口）
  redis 角色键值='MEMBER'  TTL=599 秒
  改库后立刻 POST items -> HTTP 200（200 = 命中陈旧窗口）
  手动 DEL 缓存后 POST items -> HTTP 403  {"message":"需要屋企角色 MEMBER 及以上，当前为 VIEWER"}

== R2-2 走 API 变更必须即时生效 ==
  API demo=>MEMBER -> HTTP 200
  同一 token 立刻 POST items -> HTTP 200（即时生效，无需重登）
  API demo=>VIEWER -> HTTP 200
  同一 token 立刻 POST items -> HTTP 403（降级即时生效，无需重登）
```
结论：**Go**，与 `docs/04-api-contract.md` §3.2「已知边界」逐字一致（TTL `Duration.ofMinutes(10)`，`HouseholdRoleCacheService.java:21`；负缓存 `__NONE__` 1 分钟，`:50`）。运维改库后必须手动 `DEL stownest:hm:role:{householdId}:{userId}`，文档已写明。

### R3 全量 E2E 口径（判定 + 是否阻断）

**`ci-e2e-security.yml` 确实执行无过滤的全矩阵**：
- 执行命令是 `pnpm --dir tests/e2e test`（workflow 第 108 行附近），`tests/e2e/package.json` 的 `test` = `playwright test`；
- `playwright.config.ts` 的 `testDir: './specs'`、无 `grep`/`grepInvert`/`project` 过滤，`projects` 为 5 个视口；
- 因此 8 个 spec 文件 × 5 project 全量展开（本机抽样确认展开数：`08` = 10、`05` = 25、`07` = 20，与 2/5/4 剧本 × 5 视口完全吻合）。

**缺口清单与最小补法**

| # | 缺口 | 性质 | 是否阻断合入 | 最小补法 |
| --- | --- | --- | --- | --- |
| R3-1 | `05-visual-golden-screenshots` 只在 `android-golden`/`desktop-preview` 两视口断言，另 3 视口恒 skip（本次 15/25 skip） | **设计使然**（`GOLDEN_VIEWPORTS` 白名单），非本笔引入 | **否** | 要么把 3 个视口并入白名单并生成基准 png；要么在 `tests/e2e/README.md` 明确写「golden 仅 2 个基准视口，其余视口不比对」，避免「全剧本 × 全视口」的口径误解 |
| R3-2 | `CI: true` 时 `retries: 1`，偶发失败可被一次重试掩盖成绿 | 既有配置 | **否** | 对 `05`/`08` 这类强断言剧本用 `test.describe.configure({ retries: 0 })`，或用 `playwright test --reporter=json` + 自研「存在 flaky 即红」检查 |
| R3-3 | `08-household-manage.spec.ts:117` 有 `test.skip(!healthOk, ...)` 软跳过：CI 里后端若未起，剧本会静默 skip 而整体仍绿 | 本笔引入的便利写法 | **否**（workflow 已在起服务步骤用 `curl /api/v1/health` 硬门禁，健康检查失败会先 exit 1） | 在 spec 里改成 `test.skip(!healthOk && !process.env.CI, ...)`，即 CI 中后端不可达直接 `test.fail` |

**判定：非阻断，可合入。**

## 4. CI 守卫自证（`29164e4`）

### 4.1 静态审读

- **等值比较**：`if [ "$completed" -ne "$expected_sum" ]` → `-ne`（等值），不是 `>=`；`skipped` 判断是 `if [ "$skipped" -ne 0 ]`。
- **类清单由源码反推**：`classes=$(cd "$it_dir" && grep -L 'abstract class' *IT.java | sed 's/\.java$//' | sort)`，无手写白名单。
- **期望用例数由源码反推**：`grep -cE '^[[:space:]]*@Test([[:space:]]*\(|[[:space:]]*$)'`，行首锚定 → 注释行与 `@TestPropertySource` 不会误计。
- **逐类报告存在性**：缺报告即 `exit 1`（防止类被 include/`-Dit.test` 静默抽掉）。
- **参数化/重复测试注解出现即 `::warning`**（不 fail）。

### 4.2 正向自证（当前分支）

```
$ bash <从 ci-server.yml 逐字提取的守卫步骤>
  FlywayHnswEmbeddingIT: @Test=5
  HouseholdLifecycleIT: @Test=11
  ItemCreateSeasonalContractIT: @Test=5
  LegacySeedUpgradeAndPasswordChangeIT: @Test=1
  MediaLifecycleAndPresignIT: @Test=2
  PasswordEndpointRateLimitIT: @Test=4
  PasswordResetAndChangeIT: @Test=4
  PasswordResetFlowWithSmsChannelIT: @Test=3
  SecurityRbacArgon2AndRateLimitIT: @Test=4
IT classes=9 expected_sum=39 completed=39 skipped=0
OK: 39 IT cases / 9 classes executed, 0 skipped, exactly matching sources.
EXIT=0
```
`stownest-api/target/failsafe-reports/failsafe-summary.xml`：`<completed>39</completed> <errors>0</errors> <failures>0</failures> <skipped>0</skipped>`。

### 4.3 反向自证（QA 自己制造假绿，验证守卫判红）

临时给一个 IT 打 `@Disabled`（**不改任何断言**），然后跑同一套 `verify`：

```console
$ ./mvnw -B -pl stownest-api -am verify
[INFO] Tests run: 39, Failures: 0, Errors: 0, Skipped: 1
[INFO] BUILD SUCCESS
$ echo $?
0                                  # ← Maven 侧完全绿：这就是「假绿」
```
守卫侧：
```
IT classes=9 expected_sum=39 completed=39 skipped=1
::error title=IT cases skipped::expected skipped=0, actual skipped=1 — refusing fake green.
GUARD_EXIT=1                       # ← 守卫判红
```
**关键细节**：`completed` 仍是 39（failsafe 把 `@Disabled` 计入 completed、同时计入 skipped），所以**只有 `skipped == 0` 这一条能抓住这种假绿**——等值比较单独不够，两条都必须留。

**还原**：`git checkout -- apps/server/stownest-api/src/test/java/com/stownest/api/it/HouseholdLifecycleIT.java` → `git status --short` 为空；重跑 `verify` 回到 `completed=39 skipped=0`、守卫 `EXIT=0`。仓内**无残留 `@Disabled`、无临时文件**（`grep -n Disabled` 该文件零命中）。

### 4.4 守卫的统计漏洞（读脚本给结论）

| 场景 | 守卫行为 | 方向 |
| --- | --- | --- |
| `@ParameterizedTest` / `@RepeatedTest` / `@TestFactory` 出现 | 只 `::warning`，**不把 invocation 数并入 `expected_sum`** | **fail-safe（会判红）**：一次参数化方法声明产生 N 条 invocation，`@Test` 计数却只按声明行算 0 条 → `completed > expected_sum` → `exit 1`。即「漏统计」表现为**假红**而不是假绿，方向安全 |
| **非 `it/` 目录的 `*IT.java`**（如 `com.stownest.api.qa.FooIT`） | failsafe `**/*IT.java` 会**执行**它，但守卫只扫 `it/` 目录 → 不计入 `expected_sum` | **fail-safe（会判红）**：`completed > expected_sum` |
| **`it/` 目录下但文件名不以 `IT.java` 结尾**（如 `HouseholdExtraIt.java`） | failsafe 不匹配 `**/*IT.java` → **不执行**；守卫 `*IT.java` glob 也不匹配 → **不统计** | **⚠ 真实漏洞（fail-open，假绿）**：这类文件既跑不到也不报错，守卫完全看不见 |
| 具体 IT 类里有 `abstract class` 字样（含注释/字符串） | `grep -L 'abstract class'` 会把该类从清单剔除 → 不计 `expected_sum`，但 failsafe 仍会跑它 | fail-safe（会判红） |
| **surefire 单测**（`*Test`） | 守卫**完全不覆盖**（只查 failsafe） | **⚠ 真实漏洞（fail-open，假绿）**：删/禁用若干 `*Test` 单元测试不会让守卫变红 |

最小补法（非阻断，建议下一笔）：

```yaml
# 1) 堵「it/ 下非 *IT.java 的测试类」：类清单改用 failsafe 的 include 语义，并断言目录内每个 *.java 都被统计
expected_classes=$(cd "$it_dir" && ls *.java | grep -v 'abstract class' …)   # 用 java 文件清单而非 *IT.java glob
# 2) 补 surefire 一条同样的等值守卫（本次实测 surefire = 7 + 53 + 46 = 106）
sf_expected=$(grep -rcE '^[[:space:]]*@Test([[:space:]]*\(|[[:space:]]*$)' --include=*Test.java …| awk -F: '{s+=$2} END{print s}')
# 3) 参数化注解直接从 ::warning 升级为 ::error（或把 invocation 数并入 expected_sum）
```

## 5. 回归面（Wave 1 已合入 master 的能力）

**5.1 登录态与 `AuthPanel`**：`07-auth-login-panel.spec.ts` 4 剧本 × 5 视口 = **20 passed (2.3m)**（未登录渲染 AuthPanel + 错误密码 401 文案；demo/stownest123 登录进主界面、登出回 AuthPanel 且 SSE 断开；找回密码短信通道未开通显式提示；注册入口字段齐全才可提交）。前端单测 66/66 通过（含 `AuthPanel`/`HouseholdManageSheet` 相关 spec）。

**5.2 `seasonal` 契约仍成立**（真后端 `household 1001`，demo token）：

```
{"compartmentId":10001,"name":"s1"}                        -> HTTP 200（缺省 → false）
{"compartmentId":10001,"name":"s2","seasonal":"true"}      -> HTTP 400  {"code":"BAD_REQUEST","message":"请求体格式不合法"}
{"compartmentId":10001,"name":"s3","seasonal":""}          -> HTTP 400
{"compartmentId":10001,"name":"s4","seasonal":1}           -> HTTP 400
{"compartmentId":10001,"name":"s5","seasonal":0}           -> HTTP 400
{"compartmentId":10001,"name":"s6","seasonal":true}        -> HTTP 200
{"compartmentId":10001,"name":"s7","seasonal":false}       -> HTTP 200
```
与 `ItemCreateSeasonalContractIT`（5 例全绿）一致：缺省/布尔 → 200，`"true"`/`""`/`1`/`0` → 400。

**5.3 Golden 零回退**：见 §2-I（基准 png 零变更、10 次比对全通过、`0.015` 未放宽）。

**5.4 前端 `pnpm test` 不倒退**：

```
$ pnpm test
 Test Files  7 passed (7)
      Tests  66 passed (66)
   Duration  2.34s
```
Wave 1 基线 52 → 本包 66（+14），**核实开发方自报 66 正确**，无倒退。

## 6. 命令清单与原始输出摘要

| # | 命令 | 结果 |
| --- | --- | --- |
| 1 | `./mvnw.cmd -B clean verify`（`apps/server`，全量 7 模块） | **BUILD SUCCESS**（56.5s）。surefire：Auth 7 + Domain 53 + API 46 = **106**（期望 106 ✔）；failsafe：9 类 **39** 例，`completed=39 skipped=0 failures=0 errors=0`（期望 39 ✔） |
| 2 | `./mvnw -B -pl stownest-api -am verify`（守卫正/反证各一次 + 还原后复跑） | 3 次全 BUILD SUCCESS；反证时 `Skipped: 1` 且守卫 `EXIT=1`；还原后守卫 `EXIT=0` |
| 3 | 守卫步骤（从 `ci-server.yml` 逐字提取） | 正证 `expected_sum=39 == completed=39 skipped=0` → OK；反证 `skipped=1` → 判红 |
| 4 | `pnpm type-check`（`apps/mobile`） | `vue-tsc --noEmit` **exit 0**，零错误 |
| 5 | `pnpm build`（`apps/mobile`） | `✓ built in 493ms`；仅既有 `vendor-three` >500 kB chunk 体积告警（与本笔无关） |
| 6 | `pnpm test`（`apps/mobile`） | **7 files / 66 tests passed** |
| 7 | `pnpm exec playwright test specs/08-household-manage.spec.ts` | **10 passed (2.3m)** |
| 8 | `pnpm exec playwright test specs/05-visual-golden-screenshots.spec.ts` | **10 passed / 15 skipped (1.6m)** |
| 9 | `pnpm exec playwright test specs/07-auth-login-panel.spec.ts`（回归面） | **20 passed (2.3m)** |
| 10 | `bash tests/qa/pkg02-verify-probe.sh`（QA 自建，独立库） | 225 行输出，A~H + R1/R2 全部按预期；结束状态 `残留 QAPROBE 屋企: 0` |
| 11 | `psql`：`pg_constraint` / `information_schema.columns` / `flyway_schema_history` / `EXPLAIN` | 见 §2-J、§3-R1 |
| 12 | `psql -f V7__activity_logs_audit_retention.sql`（幂等重放） | exit 0，零重复约束 |
| 13 | `sha256sum` + `git show facaa48:<path> \| sha256sum` | V1/V3/V4/V5 逐字节相同 |
| 14 | `git diff facaa48..23a0aad \| grep -E 'MeterRegistry\|Counter.builder\|…'` | **零命中**（无新增指标） |

**收工状态**：`git status --short` 仅含本次新增的 `tests/qa/` 与本报告；8080/5173 端口已释放（`taskkill /T /F`），`netstat` 确认无监听；`apps/mobile/dist` 与 `tests/e2e/playwright-report` 已被 `.gitignore` 覆盖。

## 7. 阻断项与非阻断遗留

**阻断项：无。**

| # | 项目 | 严重度 | 文件:行号 | 最小修复建议 |
| --- | --- | --- | --- | --- |
| N1 | 邀请码失败态状态码/文案**不中性**（spec C 要求「过期码与不存在码文案状态码中性」）：不存在=404、过期=400、已撤销=409，三者可区分 | P3（低；已按 userId 限流 10/15min，枚举 32^6 不可行） | `HouseholdDomainService.java:387`（404）、`:411`（409）、`:414`（400） | 把「不存在 / 已过期 / 已撤销 / 次数耗尽」统一成同一个状态码与同一句文案（建议统一 `409 CONFLICT "邀请码无效或已失效，请联系屋企管理员重新生成"`，或统一 404）；差异细节只进服务端日志 |
| N2 | `activity_logs.summary` 载荷含用户输入（屋企名/成员昵称），与「载荷不含用户输入」的字面口径不一致（`action_type`/`location_label` 本身合规） | P3 | `HouseholdDomainService.java:280-281, 303-304, 344-345, 370-371, 443-444`（拼接 `hh.getName()` / `target.getDisplayName()` / `member.getDisplayName()`），写入点 `:511-522` | 二选一：(a) `summary` 改为不含用户输入的固定文案（如「解散了屋企」），把可读名字只放在前端按 `household_ref_id` 另行解析；(b) 若保留可读性，则在 `docs/03-database-and-rbac.md` 里把口径改成「`action_type`/`location_label` 不含用户输入，`summary` 允许显示名」，并把该列纳入注入/长度约束 |
| N3 | 已加入成员用**已撤销/已过期**的码再兑换 → HTTP 200（`existing != null` 短路在撤销/过期校验之前） | P3（无越权，仅语义） | `HouseholdDomainService.java:400-407` | 把 `existing != null` 的幂等早返回移到 revoked/expired/used 校验**之后**，或对「已是成员」返回 200 + 显式 `alreadyMember: true` 字段，避免用户以为撤销生效了 |
| N4 | 未映射路由被 `@ExceptionHandler(Exception.class)` 兜成 **500**（`GET /households/{id}/items/{itemId}` 等），跨租户探测时也会拿到 500 | P3，**既有缺陷**（`GlobalExceptionHandler` 不在本笔 diff 内） | `apps/server/stownest-api/src/main/java/com/stownest/api/exception/GlobalExceptionHandler.java:103-116` | 追加 `@ExceptionHandler(NoResourceFoundException.class)` → 404，或对 `NoHandlerFoundException`/`NoResourceFoundException` 统一返回 404，避免「不存在的路径 = 系统故障」 |
| N5 | 本笔新增 `HouseholdManageSheet.vue`（518 行）**无对应 golden 截图**，新 UI 视觉回归缺口 | P3 | `apps/mobile/src/components/HouseholdManageSheet.vue`（新增）、`tests/e2e/specs/05-visual-golden-screenshots.spec.ts`（未新增剧本） | 在 `05` 里新增 `Supplementary State 10: Household Manage Sheet`（OWNER 态 + VIEWER 态各 1 张），在 `android-golden`+`desktop-preview` 生成基准；或明确记录「新 UI 由 08 功能断言兜底」 |
| N6 | CI 守卫存在**两处 fail-open**：(a) `it/` 下不以 `*IT.java` 结尾的测试类既不执行也不统计；(b) surefire 单测完全无守卫 | P3 | `.github/workflows/ci-server.yml`（守卫步骤） | 见 §4.4 最小补法（类清单改用 `*.java` 清单 + 补 surefire 等值守卫 + 参数化注解升级为 error） |
| N7 | `08-household-manage.spec.ts` 的健康检查是**软跳过**，CI 中后端不可达会静默 skip | P3（workflow 已有 health 硬门禁） | `tests/e2e/specs/08-household-manage.spec.ts:117` | `test.skip(!healthOk && !process.env.CI, …)`，CI 内改为硬失败 |
| N8 | 代码格式回归：`checkTelemetryAllowed` 的左花括号被并入同一行 | P4（纯风格） | `apps/server/stownest-auth/src/main/java/com/stownest/auth/service/RedisRateLimitService.java:307` | `public void checkTelemetryAllowed(String clientIp) {` 后换行 |
| N9 | `action_type` 命名风格不一致：本笔新增四类用 snake_case（`member_leave` 等），既有物品动作用大写（`ADD`/`TAKE`/`UPDATE`） | P4 | `HouseholdDomainService.java:49-53` vs 既有 `ItemDomainService` | 记录为技术债；若要做报表统一，需一次性迁移既有大写枚举（含 V8 数据回填），不建议在本笔夹带 |

## 8. 与开发方自报数字的差异

| 指标 | 开发方自报 | QA 实测 | 差异 |
| --- | --- | --- | --- |
| 后端 surefire | 106 | **106**（Auth 7 + Domain 53 + API 46） | 一致 |
| 后端 failsafe | 9 类 39 例、`expected_sum=39 == completed`、`skipped=0` | **9 类 39 例**、`completed=39 / skipped=0 / failures=0 / errors=0` | 一致 |
| 前端 `pnpm test` | 66 | **66**（7 文件） | 一致（Wave 1 基线 52，+14 属实） |
| Playwright | 「2 + 5」 | `08`：**10 passed**（2 剧本 × 5 视口）；`05`：**10 passed / 15 skipped**（5 剧本 × 2 基准视口） | 数字不矛盾，但「2 + 5」是**剧本数**口径，实际执行数是 10 + 10（另有 15 按设计 skip）。建议开发方文档统一写成「2 剧本 × 5 视口 / 5 剧本 × 2 视口」 |
| 迁移文件 | 任务书假设 V6 已存在、本笔只加 V7 | 实测 **V6 与 V7 都是本笔新增** | 描述口径差异（不影响结论：无既有迁移被改，零 checksum 漂移） |
| 并发兑换 | 「max_uses=1 只允许一人成功、另一人 409」 | **实测一致**（200/409、`used_count=1`、无双写） | 一致 |
| 生产限流默认值 | 10 次/15 分钟 | **双证据确认 10/900**，放宽只在 CI env | 一致 |

## 9. 复验资产

- `tests/qa/pkg02-verify-probe.sh` —— A~H + R1/R2 的独立黑盒探针（真 HTTP + 真 PG + 真 Redis，自带探针屋企创建与清理，不依赖开发方测试代码）。
- 复验所用独立库 `stownest_qa_pkg02`（一次性，非共享 dev 库），探针结束 `残留 QAPROBE 屋企: 0`。
