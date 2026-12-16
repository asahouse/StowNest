# StowNest Playwright E2E 与视觉 Golden Screenshots 工程

## 运行前置条件
1. 安装依赖与 Chromium：
   ```powershell
   cd tests/e2e
   pnpm install
   npx playwright install chromium
   ```
2. 启动前端预览（默认 `http://localhost:5173`，如已启动后端与 Docker Compose 可跑全栈 SSE 同步；若仅跑离线与 Mock 拦截剧本则仅需前端 Vite 服务）：
   ```powershell
   cd apps/mobile
   pnpm dev
   ```
3. 全栈 E2E / CI 后端启动环境变量约定（阈值外部化，避免被测环境自身的限流把剧本打成 429）：
   - `STOWNEST_LOGIN_IP_LIMIT=400`：默认 `20 次 / 300 秒 / IP` 会在本地回环多上下文 Playwright E2E 登录时被打满，触发 429 并影响全栈 SSE 用例；
   - `STOWNEST_PASSWORD_FORGOT_PER_IP=400`、`STOWNEST_PASSWORD_FORGOT_PER_ACCOUNT=400`：PKG-01 找回密码默认 `5 次 / 15 分钟 / IP`、`3 次 / 15 分钟 / 账号`，全量剧本（5 档视口 × 多次运行）会命中该保护；
   - `STOWNEST_INVITE_JOIN_PER_USER=400`：PKG-02 邀请码兑换默认按 `userId` 限流 `10 次 / 15 分钟`（防邀请码枚举），
     `08-household-manage.spec.ts` 在 5 档视口 × 多剧本下会超过该阈值并收到 429，故 E2E 环境同样放开。
   ```powershell
   $env:STOWNEST_LOGIN_IP_LIMIT = "400"
   $env:STOWNEST_PASSWORD_FORGOT_PER_IP = "400"
   $env:STOWNEST_PASSWORD_FORGOT_PER_ACCOUNT = "400"
   $env:STOWNEST_INVITE_JOIN_PER_USER = "400"
   ```

## 可信后端的三个判据（e2e 起跑契约断言，issue #43 / item 70）

> **一句话：旧后端 / 缺 `heartbeatMs` 的实例不得当作可信后端。**
> 本机 8080 上曾长期挂着一个 12 月 10 日构建的旧 jar（SSE `connected` 只有 `{"householdId":1001}`，没有 `heartbeatMs`），
> 它把全栈 E2E 污染了三次（A 组 `02`/`03` 各一次、B 组 `03` 默认值守卫一次），每次都要人工判定「这是环境不是代码」。
> 现在这条坑在**起跑时**就会被 fixture 拦下来（见下一节），但起后端的人仍然必须按下面三条起。

### 三条判据（缺一不可，逐条核对）

```powershell
# ① 用 18080，不要用 8080（8080 是共享联调口，谁都能往上挂旧 jar）
cd apps/server
./mvnw.cmd -B -DskipTests package -pl stownest-api -am
$env:SERVER_PORT = "18080"
$env:SPRING_PROFILES_ACTIVE = "dev"
$env:STOWNEST_LOGIN_IP_LIMIT = "400"
$env:STOWNEST_PASSWORD_FORGOT_PER_IP = "400"
$env:STOWNEST_PASSWORD_FORGOT_PER_ACCOUNT = "400"
$env:STOWNEST_INVITE_JOIN_PER_USER = "400"
java -jar stownest-api/target/stownest-api-0.1.0-SNAPSHOT.jar --spring.profiles.active=dev 2>&1 | Tee-Object -FilePath ..\..\api-18080.log
```

```powershell
# ② /actuator/health 必须 UP（不是 DOWN、不是连不上）
curl.exe -s http://127.0.0.1:18080/actuator/health     # → {"...","status":"UP"}

# ③ 启动日志必须出现这一行（服务端**运行期生效值**，不是文档承诺）
Select-String -Path ..\..\api-18080.log -Pattern "SSE heartbeat configured heartbeat=25000ms"
# → c.s.api.sse.HouseholdEventBroker - SSE heartbeat configured heartbeat=25000ms (...)
```

三条都满足后，让 e2e 指向它（前缀走哪一侧由你决定，二选一）：

```powershell
# A. 前端 dev server 的 /api 代理仍指向 8080 时：显式告诉 fixture 后端在哪一侧（推荐，最省事）
$env:STOWNEST_E2E_URL = "http://localhost:5173"
$env:STOWNEST_E2E_API_BASE = "http://127.0.0.1:18080"

# B. 让浏览器也走 18080：临时 vite config 把 /api 代理到 18080（验收后删除，不入库）
#    apps/mobile/vite.tmp-18080.config.ts → server.proxy['/api'].target = 'http://127.0.0.1:18080'
```

### 起跑即断言：`support/backend-contract.ts`（globalSetup，任何用例之前）

- 入口：`playwright.config.ts` 的 `globalSetup = './support/global-setup.ts'`，其中**第一步**就是契约断言，
  第二步才是清 `test-results/golden-counts/`。断言放在 globalSetup 而不是某个 spec 的 `beforeAll`：
  `beforeAll` 换一个 `--grep` / `--project` 就能绕过，而「后端是不是当前分支的构建」是整轮运行的前提。
- 判别优先级（与 `docs/04-api-contract.md` §7.2 对齐）：
  1. **优先** `/actuator/info` 里的 build SHA：后端 SHA（`build.sha` / `git.commit.id` …）与前端产物里的 build SHA（`<meta name="build-sha">`）
     比对，两侧都有且不一致 → 起跑失败；
  2. **退路**（本仓库现状：`/actuator/info` 返回 `{}`，没有注入 build 信息）：用 SSE `connected` 事件**必须**含 `heartbeatMs`
     做契约判别，并同时要求 `heartbeatMs == 25000`（`application.yml` 默认值；`STOWNEST_E2E_EXPECT_HEARTBEAT_MS` 可覆盖）
     且被服务的**前端产物确实消费 `heartbeatMs`** —— 这就是「前后端各取一侧标识」的落点。
- 失败文案自带两侧标识（旧后端实跑原文）：
  ```
  [backend-contract] FAIL 后端契约不匹配：SSE connected 事件缺 heartbeatMs 字段（旧后端：12 月 10 日及更早的 jar 就是这个形态）
    后端标识 : event:connected data:{"householdId":1001}（http://localhost:5173；/actuator/info：端点不存在…）
    前端标识 : doc-sha256=2e32123eb51b chunk-hash=(dev: 无 hash 文件名) scripts=/@vite/client,/src/main.ts?t=…
    期望     : data.heartbeatMs=25000（契约判别口径见 tests/e2e/README.md「可信后端三判据」…）
  ```
- **后端不可达怎么办 —— 由模式判据决定（item 79，不是由探测结果决定）**：
  - `E2E_REQUIRE_BACKEND=1`（只在 `.github/workflows/ci-e2e-security.yml` 的 `e2e` job 设置）→ 前端/后端探测失败即 **FAIL**，
    文案必须带**探测 URL + HTTP 状态码**（或 fetch 异常名）；
  - **未设**该变量的 job（`e2e-visual-golden`）→ **SKIP**，且打印「**本 job 无后端为设计意图**」，
    文案里同时写明「这不是静默退化」，避免后来人把 SKIP 当默认。
  为什么要有这条判据：SKIP 会让两件事**同时静默**——「防退化守卫没生效」与「整套 e2e 跑在一个没起来的后端上」。
  PR #51 的 golden 日志里 `SKIP 后端不可达（…/api/v1/health：HTTP 502）` 是对的（golden 只要 Vite），
  但同一行出现在 `e2e` job 里就是事故；所以 `e2e` job 显式声明 `E2E_REQUIRE_BACKEND=1`，SKIP 在那里不再可能。
  开关值只认 `1/true/yes/on`（真）与 `0/false/no/off/（空）`（假），**写错即 FAIL**（`...=truee` 不会被静默当成 false）。
- **防退化守卫（硬，issue #43 追加）**：一旦 `/actuator/info` 开始返回 build SHA，探针**必须**真的做双侧 SHA 比对。
  若「后端有 SHA、前端侧却拿不到可比标识」（口令里无 `<meta name="build-sha">`，也没注入 `STOWNEST_E2E_FRONTEND_BUILD_SHA`）
  → 直接起跑失败，文案以「**契约探针退化**」开头。原因：这种形态下探针会悄悄退回更弱的 `connected.heartbeatMs` 判据，
  输出仍然是绿的，于是「更强的断言被静默降级成弱的」而没人发现。处置二选一：
  ① 补前端口令（构建期注入 `build-sha` meta，或跑 e2e 时注入同一个 commit）；
  ② 确定长期只用退路判据，就**显式降级**并同步改 `support/backend-contract.ts` 的守卫分支（不允许悄悄降级）。
  另：两侧 SHA 走 `sameBuildSha` 判等，短 SHA（≥7 位）与全 SHA 的前缀匹配算相等，6 位以内不认。
  三种形态可一键复现（桩服务 + **真实探针**，不依赖任何真实后端）：
  ```bash
  cd tests/e2e
  node scripts/contract-guard-repro.mjs --info '{"build":{"sha":"deadbeef"}}'                          # 红：探针退化（前端无标识）
  node scripts/contract-guard-repro.mjs --info '{"build":{"sha":"deadbeef"}}' --frontend-sha cafebabe   # 红：两侧 SHA 不一致
  node scripts/contract-guard-repro.mjs --info '{"build":{"sha":"deadbeef"}}' --frontend-sha deadbeef   # 绿：两侧一致
  node scripts/contract-guard-repro.mjs --info '{}'                                                        # 绿：退路（= 当前真实仓库形态）
  ```
- 相关环境变量：`STOWNEST_E2E_URL`（前端，默认 `http://localhost:5173`）、
  `STOWNEST_E2E_API_BASE`（后端直连，可选）、`STOWNEST_E2E_EXPECT_HEARTBEAT_MS`（期望心跳，默认 `25000`）、
  `STOWNEST_E2E_FRONTEND_BUILD_SHA`（前端 build SHA，可选；后端 `/actuator/info` 有 SHA 而前端 dev 口令没注入 meta 时用它做**真实比对**）、
  `E2E_REQUIRE_BACKEND`（**模式判据**，item 79：只有真有后端的 `e2e` job 设 `1`，探测失败即 FAIL；不设 = 本 job 无后端为设计意图，才允许 SKIP；值写错即起跑失败）。
- 不变式（便于别的组直接复用）：**e2e 起跑 ⟺ 后端契约标识齐全且一致**（`heartbeatMs` 在位且等于期望值，前端产物消费该字段）。

### 不依赖常驻旧进程的复现办法（临时起一个旧后端）

`heartbeatMs` 是 `e2112b0 feat(sse): emit heartbeat as a named event` 引入的；它的父提交 `3929a67` 就是
「最后一个 `connected` 不含 `heartbeatMs`」的形态。要复现「旧后端必红」，不需要在家里养一个僵尸进程：

```bash
# 从任意干净 worktree 起一个**临时**旧后端（用后即删）
git worktree add /tmp/stownest-old-backend 3929a67
cd /tmp/stownest-old-backend/apps/server && ./mvnw -B -DskipTests package -pl stownest-api -am
SERVER_PORT=18081 java -jar stownest-api/target/stownest-api-0.1.0-SNAPSHOT.jar --spring.profiles.active=dev
# 交叉验证它确实是旧形态：
#   curl -sN -H "Accept: text/event-stream" -H "Authorization: Bearer <token>" \
#     http://127.0.0.1:18081/api/v1/households/1001/events  → data 里没有 heartbeatMs

# 让 e2e 指过去，起跑即红：
STOWNEST_E2E_URL=http://localhost:5173 STOWNEST_E2E_API_BASE=http://127.0.0.1:18081 \
  node ./node_modules/@playwright/test/cli.js test specs/02-sse-dual-context-sync.spec.ts
# → [backend-contract] FAIL 后端契约不匹配：SSE connected 事件缺 heartbeatMs 字段…
# 收尾：git worktree remove /tmp/stownest-old-backend --force
```

## 核心命令
- 类型检查：`npx tsc --noEmit`
- 全量 E2E 回归：`pnpm test`
- 视觉 Golden Screenshots（`390x844` & `1440x900`）：`pnpm test:visual`
- 视觉 Golden Screenshots · 与 CI 同口径（两档 Golden 视口、24 张基线）：`pnpm test:visual:ci`
- 校验 Golden 的 JSON 报告（10 用例 / 0 skipped）：`pnpm assert:golden-report test-results/golden-report.json`
- 首轮或视觉变更后刷新基准图：`pnpm test:visual:update`

## Golden Screenshots 基线平台与 CI 分工（PR #1 方案 A）
- **基线平台 = `win32`**：仓库内 24 张基线全部是 `*-win32.png`（12 张截图 × 2 档 Golden 视口：`android-golden` 390x844 与 `desktop-preview` 1440x900）。
  这 24 张是 PO 审签后冻结的契约图（B-3 新增 10/11/12 三个搭空间状态），**不允许**通过 `ignoreSnapshots`、skip、删步骤或放宽 `maxDiffPixelRatio: 0.015` 来换绿。
- **CI 分工**（`.github/workflows/ci-e2e-security.yml`）：
  - `e2e` job（`ubuntu-latest`）：跑其余全部 E2E 剧本，用 `--grep-invert "Lane D Visual QA"` 排除 Golden 剧本；
    Linux runner 的字体/栅格化与 win32 基线必然不同，用 Linux 跑 Golden 只会得到平台差异导致的假红。
  - `e2e-visual-golden` job（`windows-latest`）：只跑 `specs/05-visual-golden-screenshots.spec.ts`，
    且显式指定 `--project=android-golden --project=desktop-preview`（8 剧本 × 2 视口 = 16 用例、24 张截图）。
    该 job 只需要 Vite dev server：剧本的 `/health`、`/auth/login`、`/snapshot`、`/events` 全部由 spec 内 `page.route` 拦截，
    或者走开发态「进入演示模式」的本地 Mock（windows-latest 的 Docker 只能跑 Windows 容器，起不了 postgres/redis 的 Linux 镜像）。
- **本地非 Windows 的 skip 语义**：`specs/05-visual-golden-screenshots.spec.ts` 顶部有一条平台门控：
  ```ts
  test.skip(
    process.platform !== 'win32' && !process.env.CI,
    'golden 基线为 win32 冻结；Linux/macOS 请在 CI 的 windows-latest job 查看'
  );
  ```
  即：本地 Windows 正常执行、CI 的 `windows-latest` job 正常执行（runner 本身就是 `win32`，且 `process.env.CI` 为真，两条都不会命中），
  只有本地 Linux/macOS 才 skip，且 skip 原因固定打印上面这句话——不会出现「静默跳过」。
- **防假绿守卫**（三者同时生效）：
  1. spec 内每拍一张就向 `test-results/golden-counts/<project>.jsonl` 追加一行（见下节），并打印
     `[golden] captured <name> (project=<p> captured=n/9 this run, source=test-results/golden-counts/)`；
  2. `test.afterAll` 读取落盘 jsonl 汇总后硬断言：单档视口 `captured=9 / failed=0 / missing=0 / skipped=0`，
     并在最后一个 Golden 视口收尾时断言跨视口汇总 `captured === 24` 且 `skipped === 0`（本地与 CI 都生效）；
  3. CI 用 `--reporter=list,json` 落盘，再由 `scripts/assert-golden-report.mjs` 断言 `expected=10 / skipped=0 / unexpected=0 / flaky=0`，
     防止有人把 `--project` 过滤器改成只跑单档视口（那样 spec 内的「汇总 24 张」断言不会触发）。
  任一张基线缺失时 Playwright 自身会写出 actual 图并失败，上述封装不会吞掉该失败。
  两个断言分工不重叠：spec 内守「**实际做了几次像素比对**」，`assert-golden-report.mjs` 守「**报告与用例状态**」。
- **Golden 截图计数为什么落盘（独立缺陷修复，非 #18 遗留）**：
  旧实现把计数放在模块级变量里。Playwright 在某个用例失败后会重启 worker（`retries`），模块被重新求值、计数器归零，
  于是 `afterAll` 的「每档 9 张」守卫把「重试后没跑」误报成「少执行」，把 **1 个真失败放大成多个红点**（实测 `Received: 2 / 4 / 1`）。
  现在每拍一张（或每判定一个 state 失败/跳过）就向 `tests/e2e/test-results/golden-counts/<project>.jsonl` **追加一行**：
  ```json
  {"state":"03-medicine-focused","testTitle":"Core 5 Golden Screenshots (01-splash ~ 05-photo-scan-modal)","project":"android-golden","status":"captured","at":"2026-01-01T00:00:00.000Z"}
  ```
  - `fs.appendFileSync` 追加**单行独立 JSON**，多 worker / 多次 attempt 并发写不会互相覆盖；
  - 读取时按 `state` 去重、取**最后一条**记录（重试成功就能覆盖上一次的 `failed`）；
  - `playwright.config.ts` 的 `globalSetup`（`support/global-setup.ts` 里的 `golden-counts.global-setup.ts` 那一步）每次运行前清空该目录，
    避免上一次运行的残留被当成本次覆盖（CI 每次干净 checkout，本地连续跑两次要注意）；
    （同一个 `globalSetup` 的**第一步**是后端契约断言，见「可信后端的三个判据」一节。）
  - 每档视口期望 9 个 state（`01..05` + `06..09`），状态分三类：`captured`（真的做了像素比对）、
    `failed`（该 state 用例失败，可能一张都没拍）、`missing`（从没被任何 attempt 记录过 = 真·未执行），另有 `skipped`（期望 0）。
    **`failed` 不算 `missing`**：用例跑到一半挂掉时报「该 state 用例失败」，只有完全没开始过的 state 才报「未执行」。
  - 失败文案一眼可区分：
    ```
    [golden-counts] android-golden: captured=8 failed=1 missing=0 skipped=0 → 失败 state: 09-state-viewer-readonly（该 state 用例失败）
    [golden-counts] desktop-preview: captured=7 failed=0 missing=2 skipped=0 → 未执行 state: 06,07
    ```
- **Playwright 调用方式（CI）**：CI 里一律用显式 Node 入口，不用 `npx` / PATH shim：
  ```bash
  cd tests/e2e
  node ./node_modules/@playwright/test/cli.js test <args>
  ```
  原因：windows-latest runner + pnpm 的目录结构下，`npx playwright` 会把 `@playwright/test/cli.js` 的解析锚点算到仓库根的 `tests\`（少一层 `e2e\node_modules`），
  直接以 `Cannot find module 'D:\a\StowNest\StowNest\tests\@playwright\test\cli.js'` 崩溃（job 约 45 秒即死、失败产物 336 字节、一个用例都没跑），
  却容易被误读为「视觉回归失败」。调用前还会前置断言 `tests/e2e/node_modules/@playwright/test/cli.js` 存在，不存在即按基础设施失败退出。
- **判定口径：零用例执行 = 基础设施失败**：`scripts/assert-golden-report.mjs` 在「报告文件不存在」或「报告里 `stats.expected === 0`」时，
  一律打印含 `no tests executed / infrastructure failure` 的错误并以 `exit 1` 结束，明确标注 **不是视觉回归**；
  只有真正跑起来的用例才按 `expected=16 / skipped=0 / unexpected=0 / flaky=0 / 24 张截图` 做等值断言。
- **容器化基线（M3 事项，本次不做）**：后续计划用 `mcr.microsoft.com/playwright` 镜像统一渲染环境（Linux 容器内锁定字体与 GPU 软件光栅），
  届时基线可重新在容器内冻结，Golden 剧本即可回到与其它 E2E 同一个 job 执行，不再依赖 `windows-latest`。

## WebGL 无头与稳态策略（对齐 Lane D 冻结基准）
- Chromium 强制启用 `--use-gl=angle --use-angle=swiftshader --enable-webgl --ignore-gpu-blocklist`，确保无独立 GPU 的 CI 环境下 Three.js 稳定渲染。
- `toHaveScreenshot` 全局锁定 `maxDiffPixelRatio: 0.015` 与 `animations: 'disabled'`，冻结 `.cube-float`、`.splash-progress-fill` 与 `.amber-pulse` 动画。
- 每次镜头或抽屉状态变更后，调用 `SpaceShellPage.waitForViewportIdle()`（默认 5000ms 上限）等到视口真正静止再抓图。
  静止 = 三道判据同时通过：① `SpaceViewportEngine.isIdle()`（`rafId === null`，Dirty-Flag 循环停帧）；
  ② 400ms 静默窗口（rAF ticker 证明帧循环仍在跑 + MutationObserver 证明 400ms 内无 DOM/样式变更）；
  ③ `[data-testid]` 节点的 rect + 关键计算样式 + 文本前缀连续两帧完全一致。
  引擎只读探针（`isIdle()` / `getMotionSnapshot()`）只在 dev / `VITE_E2E_HOOKS=true` 时挂到 `window.__STOWNEST_VIEWPORT__`，生产构建不暴露。
  超时**必抛错**并打印 `引擎 idle`、`lastRafAge`、`zoomResidual`、`frameDiff` 等诊断字段——不静默降级、不「截了就走」。
  **无进展早停**：每 500ms 采一次残差 + `frameDiff`，若连续 3 次（≈1.5s）没有任何下降（相对改善 < 0.1% 视为无波动）
  则立即失败并打印 `viewport 停在未收敛状态：residual <名字> 已 <N>ms 无改善（最近：zoom=…→…→…, frameDiff=…）`；
  正常慢帧下残差单调下降（CI 128ms/帧时每 500ms ≈ 4 帧 ≈ 下降 43%），不会误杀。

## 别给旋转弧加 `data-testid`（`waitForViewportIdle()` ↔ DOM 标记的隐式耦合）

> **一句话**：`SplashScreen.vue` 里判定中的旋转弧（`.splash-spinner`）**刻意没有 `data-testid`**。
> 一旦给它加上，`waitForViewportIdle()` 会把视口**永远**判成「没静止」，05 golden 的抓图前置直接抛错。

### 现象：如果给旋转弧加了 `data-testid`，会发生什么

- 相关用例卡在 `await shell.waitForViewportIdle()`，最后**抛错**（不是超时后放行）：
  `viewport 未能在 …ms 内静止：… frameDiff=16.7% …`，或走无进展早停分支
  `viewport 停在未收敛状态：residual … 已 …ms 无改善（最近：…, frameDiff=…）`；
- 跟着 `05-visual-golden-screenshots.spec.ts` 每个用例都拍不出图，`[golden-counts]` 汇总报 `captured < 9`；
- 只在启动页处于「判定中（`booting`）」那段时间踩到：回放态 CTA 是 `ArrowRight`，不转。
  item:78 实测（当时 spinner 带了 `data-testid`）**`frameDiff=16.7%` = 6 个节点里变了 1 个**。

### 原因：为什么加一个 testid 就能把 idle 判定废掉

- 判据 ③（`tests/e2e/pages/SpaceShellPage.ts` 的 `readIdleProbe()`）采样的是
  **页面里所有 `[data-testid]` 节点**（`document.querySelectorAll('[data-testid]')`，按 DOM 顺序取前
  `IDLE_SAMPLE_NODE_LIMIT = 80` 个），逐节点取 `getBoundingClientRect()` 的 `x/y/width/height` +
  关键计算样式 + 文本前缀，连续两帧比对（`IDLE_REQUIRED_CONSECUTIVE_PASSES = 2`），
  **要求 `frameDiff === 0`**（`diffSignatureRatio()` 里任何一个节点签名变化都算差异）。
- `.splash-spinner` 是 `animation: spinQuarter 0.9s linear infinite`（`apps/mobile/src/style.css`）。
  旋转中的方块**外接矩形每帧都在变**（实测 3.5 → 4.95 ≈ 3.5×√2，即旋转 45° 时的轴对齐包围盒膨胀），
  签名永远不相等 → `frameDiff` 恒为正 → idle 永远不成立。
- 「截图时 `animations: 'disabled'` 会冻结动画」救不了它：**idle 判定跑在截图之前**，那时动画还活着。
- E2E 侧因此改用类名定位：`page.locator('.splash-spinner')`（`specs/09h-splash-authbooting.spec.ts` 断言
  「判定中 CTA 里必须在转」），其它 `.splash-spinner` 引用见 `tests/e2e/scripts/android-splash-verify.mjs`。
- 反例（为什么 `splash-progress` 有 testid 却没事）：不定态进度条是 **子节点** 在 `translateX`，
  父节点 `[data-testid="splash-progress"]` 的 rect/样式不变 → 采样签名稳定。
  **判据看的是被标记节点自己的盒子，不是它内部的动画。**

### 操作：怎么改才安全（二选一，必须同一次提交里做完）

1. **沿用类名定位（现状，推荐）**：DOM 保持无 `data-testid`，E2E 用 `.splash-spinner` 类名断言。
   顺带的口径：任何**无限动画**节点（`.splash-spinner` / `.cube-float` / `.amber-pulse` /
   `.splash-progress-indeterminate`）都不要挂 `data-testid`，要定位就用类名。
2. **确实需要 `data-testid`**：先改 `waitForViewportIdle()` 的**采样范围**，例如跳过带 `data-animated`
   的节点（当前代码**没有**这个机制，需要新增），或对该节点的几何做动画无关化处理；改完再挂 testid。
   两件事必须同一次做，并且**带反证**：`e2e-visual-golden` job 仍 `captured=24 / failed=0 / missing=0`，
   且用例里 idle 判定是**真的通过**（不是把 `frameDiff` 判据放宽或删掉）。

### 结论

这是「**e2e 采样辅助函数 ↔ DOM 标记**」的隐式耦合：**改 DOM 标记前先读这一节**。
`SplashScreen.vue` 里那段「刻意不加 `data-testid`」的注释就是这条口径的源头，删注释前先看这里。

## 5 档视口矩阵
- `android-compact`: `360 x 640`（`dpr=2`, touch）
- `android-golden`: `390 x 844`（`dpr=2`, touch，Lane D PO 冻结移动端 Golden 视口）
- `android-standard`: `412 x 915`（`dpr=2.625`, touch）
- `tablet-portrait`: `768 x 1024`（`dpr=2`, touch）
- `desktop-preview`: `1440 x 900`（desktop，Lane D PO 冻结桌面端 Golden 视口）
