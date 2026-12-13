# PKG-09 层 2：Android WebView（真机壳）端侧 E2E

层 2 的目标不是「浏览器里跑得通」，而是**在 Android WebView 壳里、连真后端、走真机输入/通知路径**跑得通。

本目录是层 2 的测试脚手架与用例：

```
tests/e2e-android/
├── src/
│   ├── env.ts           SDK / AVD / APK / CDP / 双端 API base 常量（全部可用环境变量覆盖）
│   ├── device.ts        设备连接层：adb 封装、开机轮询、forward、真机输入、logcat、截图、dumpsys
│   ├── api.ts           宿主机侧真后端 REST 客户端（造数据 + 真值断言）
│   ├── qa-data.ts       专用测试账号 + 自建 household / 房间 / 家具（可复现，不碰他人数据）
│   ├── flows.ts         会话重置 / 登录 / 启动页处理 / 3D 视口收敛 / 真机输入封装
│   ├── fixtures.ts      Playwright fixture：CDP 连真机壳 WebView（含证书忽略与句柄自愈）
│   ├── proxy.ts         宿主机 HTTPS 反代起停（断网注入 + 日常联调）
│   ├── camera-stub.ts   相机测试栓（Capacitor `Camera.getPhoto` → 确定性图片，见 §6）
│   └── fs-utils.ts      APK 留档用的 size / sha256
├── specs/               01 通路 → 02..10 为 A2~A11 → 11..13 为三项新增 → 14 为扫描闭环
├── tools/
│   ├── gen-tls-cert.mjs          生成自签 PKCS12（SAN: 10.0.2.2 / localhost）
│   ├── https-api-proxy.mjs       自签 TLS 反代：https://0.0.0.0:8443 → http://127.0.0.1:8080
│   ├── plain-http-probe.mjs      明文 HTTP 前向代理探针：设备 http://10.0.2.2:<port> → 记录 → 127.0.0.1:8080
│   └── probe-3d-compositing.mjs  端侧 3D 合成探针（画布是否有可见像素 + drawCalls 读数，见 §8）
├── playwright.config.ts
└── package.json
```

**Page Object 复用**：全部用例直接 import `tests/e2e/pages` 里的 `SpaceShellPage` / `BottomSheetPage`，
没有复制第二份 page object。因此本目录的 `@playwright/test` 用 `link:../e2e/node_modules/@playwright/test`
指向同一份安装（否则一个进程里会出现两份 playwright 实例，报 `Requiring @playwright/test second time`）。

---

## 0. 工作区纪律（先读，违反即打回）

本目录的一切命令——构建、`cap sync`、`gradlew`、起反代/探针、装 APK——**只能在 worker 自己的 worktree 里跑**
（Orca 分给你的那个目录，例如 `C:/Users/Benjamin/orca/workspaces/StowNest/<任务名>`）。

**禁止写主工作区** `C:/Users/Benjamin/orca/projects/StowNest`：不 `cap sync`、不 `gradlew`、
不跑 `android-build.mjs` / 探针、不改文件。主工作区是所有人对齐的基线，它的 `git status` 必须永远为空。

收工前自查（**输出必须为空**；有输出就停下报告，不要用 `git checkout --`/`git clean` 掩盖）：

```powershell
git -C C:/Users/Benjamin/orca/projects/StowNest status --short
```

为什么写这条：曾有一次 worker 直接在主工作区跑 `android-build.mjs`，脚本往 `apps/mobile/android/` 下写了
一串生成物，主工作区冒出未提交改动，别人清理/切分支时差点把那份活儿丢掉；同时「主工作区是否干净」
这个唯一的基线信号也失效了，之后谁都分不清哪些改动是自己的。

---

## 1. 为什么需要 HTTPS 反代（重要，先读）

Capacitor 的页面源是 `https://localhost`（`apps/mobile/capacitor.config.ts` 的 `server.androidScheme: 'https'`），
而 `apps/mobile/.env.android` 的 `VITE_API_BASE_URL` 是 `http://10.0.2.2:8080/api/v1`。
Chromium 的混合内容策略会在**渲染进程内**直接拦掉 https 页面的 http 请求：

```text
Mixed Content: The page at 'https://localhost/' was loaded over HTTPS, but requested an insecure
resource 'http://10.0.2.2:8080/api/v1/health'. This request has been blocked.
```

实测连 Playwright `page.route()` 都拦不到（请求根本没出渲染进程），所以**不能用请求拦截绕过**。
层 2 采用的可复现做法：

1. 宿主机起一个自签 TLS 反代 `https://0.0.0.0:8443 → http://127.0.0.1:8080`（`tools/https-api-proxy.mjs`）；
2. APK 构建时用**进程环境变量**覆盖 API base（不改仓库里的 `.env.android`）：
   `VITE_API_BASE_URL=https://10.0.2.2:8443/api/v1`；
3. 用例在每个 CDP session 上执行 `Security.setIgnoreCertificateErrors(true)` 忽略自签证书。

> 这是**测试装置**，不是产品方案。产品侧若要真机联调开箱可用，需要在
> `capacitor.config.ts` 的 `androidScheme`、`network_security_config`（debug-overrides）
> 或后端 TLS 三者里选一个正式方案（见报告 §6 遗留）。

> **issue #22 已落地（2026-12-10）**：debug 包现在放行混合内容（`android.allowMixedContent` 仅在 debug 构建为
> `true`，release 恒 `false`），因此 debug 包可以**直连** `http://10.0.2.2:8080`，不必再架 8443 反代：
>
> ```powershell
> $env:STOWNEST_DEVICE_API_BASE = "http://10.0.2.2:8080/api/v1"   # fixtures.ensureApiProxy() 会自动跳过反代
> pnpm test:link
> ```
>
> 反代仅剩 A8 断网注入（`specs/07-offline-a8.spec.ts`）还在用；release 侧对 http 仍然是拦的（`blockedReason=mixed-content`）。
> 报告：`docs/qa/12-issue22-debug-mixed-content.md`。
>
> 「拦」的**网络侧证据**用 `tools/plain-http-probe.mjs`（明文 HTTP 前向代理）：起在 8081，把设备
> `http://10.0.2.2:8081` 的请求记进日志再转给 `127.0.0.1:8080`——release 包本机应记录 **0 条**设备连接，
> debug 包应有记录且转发拿到 200。用法见脚本头注释；它与 `docs/qa/artifacts/20261210-issue22/tools/qa22-cdp.mjs`
> （CDP 驱动，看渲染进程内部）用途不同，两者都保留。

---

## 2. 前置条件

| 项 | 值 / 命令 |
| --- | --- |
| Android SDK | `%LOCALAPPDATA%\Android\Sdk`（`adb`/`emulator` 不在 PATH，脚手架用全路径） |
| AVD | `Medium_Phone_API_37.0`（API 37 / Android 17 / x86_64） |
| Node / pnpm | Node 24 / pnpm 11 |
| 后端 | `apps/server` 真后端跑在宿主机 8080，**必须**放开登录限流 |
| 依赖 | docker 里的 `stownest-postgres` / `stownest-redis` / `stownest-s3`（既有容器，**不要** `down -v`） |

### 2.1 启动后端（宿主机 8080）

```powershell
cd apps/server
./mvnw -B package -DskipTests
$env:STOWNEST_LOGIN_IP_LIMIT = "400"          # 默认 20 次/300s/IP，端侧多轮登录会把阈值打满
$env:STOWNEST_PASSWORD_FORGOT_PER_IP = "400"
$env:STOWNEST_PASSWORD_FORGOT_PER_ACCOUNT = "400"
$env:STOWNEST_INVITE_JOIN_PER_USER = "400"
$env:STOWNEST_AI_MODE = "mock"
java -jar stownest-api/target/stownest-api-0.1.0-SNAPSHOT.jar
# 健康检查：curl http://127.0.0.1:8080/api/v1/health
```

### 2.2 起 TLS 反代

```powershell
cd tests/e2e-android
node tools/gen-tls-cert.mjs --out ../../.qa-tmp/stownest-tls.p12   # 只需一次，生成到工作区外的临时目录
node tools/https-api-proxy.mjs --p12 ../../.qa-tmp/stownest-tls.p12 --port 8443 --target 127.0.0.1:8080
# 自检：curl -k https://127.0.0.1:8443/api/v1/health
```

> 用例里的 `ui` fixture 会调 `ensureApiProxy()`（未起则自动拉起，起不来直接报错），
> A8 断网用例还会临时 kill 再重启它。

### 2.3 构建并安装 debug APK

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:VITE_API_BASE_URL = "https://10.0.2.2:8443/api/v1"   # 只为层 2 联调覆盖，不改 .env.android
cd apps/mobile
pnpm install --frozen-lockfile
pnpm android:assemble:debug
# 产物：apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

> debug 包才会 `WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)`，因此层 2 只能跑 debug 包。
> ⚠️ 「release 包没有 `webview_devtools_remote_*` socket」这条反证在 userdebug AVD 上会**假阳性**，
> 见 §7——AVD 上即使 release 包也会暴露该 socket，别拿它当 release 安全证据。

### 2.4 起模拟器、安装、forward

```powershell
& "$env:ANDROID_HOME\emulator\emulator.exe" -avd Medium_Phone_API_37.0 -no-snapshot-save `
    -gpu host -no-boot-anim -no-audio
# 注：`-gpu swiftshader_indirect`（层 2 报告里的写法）在本机同样跑得通，但 3D 画布在两种 GPU 后端下
# 都拿不到可见像素（引擎 drawCalls=20，截图 diff=0），见 §6.2 与 `docs/qa/10-...` §5。
adb -s emulator-5554 wait-for-device
# 轮询 sys.boot_completed=1（脚手架内最多等 180s，不用长 sleep 循环）

adb -s emulator-5554 install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5554 shell am start -n com.stownest.app/.MainActivity

# CDP：socket 名带 pid，pid 变了要重建 forward（fixture 每次 attach 会自动重建）
adb -s emulator-5554 forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof com.stownest.app)
curl http://127.0.0.1:9222/json/list
```

---

## 3. 跑用例

```powershell
cd tests/e2e && pnpm install            # 必须：本目录复用它的 @playwright/test 与 pages/
cd ../e2e-android && pnpm install
npx playwright test                      # 全量
npx playwright test specs/02-auth-a2.spec.ts   # 单条（建议按组加，别一上来跑全量）
```

| 脚本 | 覆盖 |
| --- | --- |
| `pnpm test:link` | 3.1 通路打通（APK → CDP → 真后端） |
| `pnpm test:auth` | A2 登录 / 错误密码 |
| `pnpm test:household` | A3 建屋企 → 列表刷新 |
| `pnpm test:space` | A4 建空间 / 储物格 → 3D 渲染 |
| `pnpm test:item` | A5 入库（真机输入 + 空值 / 0 天 + `expireAt` 真值） |
| `pnpm test:search` | A6 中文搜索 / 输入法组词 |
| `pnpm test:offline` | A8 断网与恢复（含已知缺陷用例） |
| `pnpm test:rbac` | A9 邀请 / 成员 RBAC |
| `pnpm test:notify` | A11 通知权限 + 渠道 |
| `pnpm test:viewer` | 新增 #1 VIEWER 只读态 + 归因 |
| `pnpm test:widescreen` | 新增 #2 宽屏 / 平板（`wm size` 两档） |
| `pnpm test:notify-live` | 新增 #3 通知（真后端临期提醒） |
| `pnpm test:scan` | P0-1 扫描闭环（扫描入口 → 真 photo-scan → 入库 → 3D 定位） |
| `pnpm test:space-edit` | PKG-03 空间编辑整链（房间/家具/抽屉 CRUD → 拖拽吸附 → 90° 旋转 → 杀 App 重启后一致） |
| `pnpm test:confirm-kb` | item 82：两个真实入口（硬件返回键 / 键盘条「取消」）都断言「确认层出现后 **200ms 内**两个按钮可点（`elementsFromPoint` 命中自身）且不被键盘覆盖（按钮矩形与该时刻 `--kb-h` 算出的键盘矩形不相交）」，并打印 `--kb-h`/`data-kb` 时间序列作诊断 |
| `pnpm test:item-lifecycle` | P0-3 / PKG-04 物品生命周期整链（AI 余量徽章 → 编辑 → 跨格移动 → 删除 → 批量入库含失败行 → 真实 `/items/search` → 断网回落本地过滤 + 离线角标） |
| `pnpm probe:3d` | 端侧 3D 合成探针（诊断用，不是用例） |

可选环境变量：`ANDROID_HOME`、`STOWNEST_AVD`、`STOWNEST_APK`、`STOWNEST_CDP_PORT`、
`STOWNEST_HOST_API_BASE`、`STOWNEST_DEVICE_API_BASE`、`STOWNEST_EVIDENCE_DIR`、`STOWNEST_TLS_P12`。

---

## 4. 几个必须知道的「坑」（都已写进代码注释）

| 坑 | 表现 | 处理 |
| --- | --- | --- |
| 混合内容 | 页面 https、API http → 请求被渲染进程拦掉，`page.route` 也拦不到 | 宿主机 8443 自签 TLS 反代 + CDP 忽略证书错误 |
| `@playwright/test` 双实例 | `Requiring @playwright/test second time` | 本目录用 `link:../e2e/node_modules/@playwright/test` 复用同一份安装 |
| App 重启换 socket | `connectOverCDP` 卡满 30s / ECONNREFUSED | fixture 每次 attach 前按当前 pid 重建 forward，最多重试 3 次 |
| `browser.close()` 杀渲染进程 | 下一条用例 attach 到临死 target：`Target page ... has been closed` | fixture teardown 刻意不 close（worker 退出自然释放） |
| 启动页挡住点击 | AuthPanel `z-[55]` 拦截「进入我的屋企」的指针事件，`click()` 动作性超时 30s | `dismissSplash()` 先等 2300ms 自动消失，再用 DOM `click()` 兜底 |
| `networkidle` 永不 settle | SSE 长连接让 `waitForLoadState('networkidle')` 卡到用例超时 | 改成等 `splash/auth/switcher/boot-error` 之一出现 |
| 系统权限弹窗抢焦点 | `adb shell input text` / 按键全部打到弹窗，输入框一个字都进不去 | `pm grant` 预授权 + `resolvePermissionDialog()` 用 uiautomator 点「允许」 |
| 3D 视口收敛 | 缓动按帧乘算（模拟器 13~60fps 波动），固定毫秒等待不可靠 | `waitForViewportIdle()`：连续 3 帧画面 hash 相同才继续，并把 fps/耗时写进证据 |
| `adb shell input text` 不支持中文 | `NullPointerException: Attempt to get length of null array` | 中文走 CDP IME（`Input.imeSetComposition` + `Input.insertText`）并如实记录平台限制 |
| `pidof` 非 0 退出码 | App 未启动时 `adb shell pidof` 抛错 | 统一按「查不到=0」处理，`startApp()` 轮询等 pid |
| `wm size` 后 App 重启 | 旧 WebView target 失效 | 改完分辨率重启 App 后 `reattach(ui)` |
| `-gpu swiftshader_indirect` 下 3D 不可见 | 画布隐藏/显示的两张截图逐像素相同（`diff=0`），但 `/telemetry/frontend` 上报 `drawCalls=20` —— 引擎在画、合成没上屏；`-gpu host` 下同一读数仍是 `diff=0` | 与业务无关，是本机模拟器 GPU 翻译层问题；用 `pnpm probe:3d` 复现。端侧 3D 证据不要只靠截图，见报告 §5 |
| Android 12+ 精确闹钟默认拒绝 | 入库带 `expireDays<=30` 的物品会排临期提醒，插件在 `SCHEDULE_EXACT_ALARM` 未授权时**跳到系统「闹钟和提醒」设置页**抢焦点，之后 CDP 截图直接挂死（实测 5 分钟用例超时） | 用例开头 `device.grantExactAlarms()` + 失败路径 `device.dismissSettingsPage()`；`waitForViewportIdle` 的截图已加 15s 超时，挂死会报错而不是白等 |
| IME 打不开 / 打开了但 `--kb-h` 恒 0 | ①AVD 带硬件键盘时软键盘不弹；②Gboard 停在**手写/浮动**模式（只剩一条竖向浮动工具条 + 「Try out your stylus」引导）时 `mInputShown=true`，但 ime inset 恒 0，`--kb-h` 永远起不来 | `adb shell settings put secure show_ime_with_hard_keyboard 1`；Gboard 跑飞了用 `adb reboot`（或 `pm clear com.google.android.inputmethod.latin` 后把 stylus 引导一路点 Next 走完）。点输入框优先用真实触摸（`Input.dispatchTouchEvent` / `adb shell input tap`）。详见 `docs/qa/20` §6 |

---

## 5. 收工清理

```powershell
adb -s emulator-5554 emu kill
adb devices                       # 应为空
adb forward --remove-all
# 停掉宿主机 8443 反代（node tools/https-api-proxy.mjs）与后端 jar
# 需要更干净时：taskkill /T /F /IM qemu-system-x86_64.exe
```

证据与报告不入本目录：截图/日志落在 `.qa-artifacts/layer2/`（本机临时），
结论与留档见 `docs/qa/09-stage3-pkg09-layer2-android-verify.md` 与 `docs/qa/artifacts/<日期>-<sha>/`。

---

## 6. P0-1 扫描闭环与结果字段（icon / quantity / bbox）在 AVD 上怎么验

扫描闭环用例：`specs/14-scan-flow.spec.ts`（`pnpm test:scan`）。它跑的是**真链路**：WebView 里发
`POST /ai/photo-scan` → 候选（label/icon/quantity/bbox）→ 回填表单 → `POST /items` 落库 →
`GET /items` 回读 → 3D 定位。相机通道用 `src/camera-stub.ts` 注入确定性桩图（原生相机选择器是 GUI 交互，
不可重复），业务源码零改动。

### 6.1 前置（缺一不可）

1. 后端 `STOWNEST_AI_MODE=mock`（`MockVisionScanAdapter` 返回确定性候选：`日式退烧贴 (6片)` /
   `icon=pill` / `quantity=1` / `bbox=[0.18,0.22,0.44,0.51]`），并按 §2.1 放开 4 项限流；
2. 宿主机 8443 自签 TLS 反代在跑（`node tools/https-api-proxy.mjs --port 8443 --target 127.0.0.1:8080`）；
   WebView 侧 API base 必须是 `https://10.0.2.2:8443/api/v1`（构建时进程环境变量覆盖，不改仓库 `.env.android`）；
3. debug APK 已安装（端侧断言靠 CDP；release 包在真机/可商用镜像上没有 devtools socket，
   但这条反证在 userdebug AVD 上是假阳性，见 §7 与 `docs/qa/09-...` §3.1）；
4. 精确闹钟预授权：用例内部已调 `device.grantExactAlarms()`（否则入库带 `expireDays<=30` 会跳系统设置页抢焦点）。

### 6.2 一条命令跑

```powershell
cd tests/e2e && pnpm install          # 复用它的 @playwright/test 与 pages/（首次必须）
cd ../e2e-android && pnpm install
npx playwright test specs/14-scan-flow.spec.ts --reporter=list
```

期望在日志里看到（关键字）：

```
[SCAN] photo-scan：status=200 provider=mock-agentscope-user candidates=2 [0]={...,icon=pill,qty=1,...bbox=[0.18,0.22,0.44,0.51]}
[SCAN] UI 回填：name="日式退烧贴 (6片)" expireDays="28" seasonal=false icon=pill quantity=1
[SCAN] 候选卡片 bbox 渲染：left=18% top=22% width=26% height=29%；缩略图=... 框=... （接口 bbox=[...]）
[SCAN] 入库请求体={"compartmentId":...,"name":"日式退烧贴 (6片)","category":"药品","expireDays":28,"seasonal":false,"iconKey":"pill","quantity":1}
[SCAN] 回读真值 itemId=... icon=pill quantity=1（与候选一致）
[SCAN][OBS-2] icon=pill quantity=1 与候选一致（落库 + 回读 + 响应三处一致）
```

### 6.3 三条真值链路（只信其一会被打回）

| 链路 | 取证点 | 说明 |
| --- | --- | --- |
| 请求体 | `POST /items` 的 `postData()` | 必须含 `iconKey` / `quantity` 且等于候选值（用例断言并打印） |
| 落库 + 回读 | `GET /items`（宿主侧 API + 端侧抓响应） | `icon` / `quantity` 与候选一致；服务端不再按 `expireAt` 改写 icon、不再固定 1 |
| UI 呈现 | 候选卡片 DOM | `[data-testid="ai-candidate-<i>-bbox"]` 存在且 `left/top/width/height` 百分比 = 接口 bbox × 100（±0.5pp） |

后端契约（字段、缺省值、越界错误码、白名单 37 键）见 `docs/04-api-contract.md` §5.2。

### 6.4 强断言清单（OBS-1 / OBS-2，已从「按产品现状」升级为强断言）

| # | 断言 | 用例位置 |
| :-: | :--- | :--- |
| OBS-1-a | 候选卡片缩略图上**必须**有 bbox 框选元素（`ai-candidate-0-bbox` 可见） | 步骤 3b |
| OBS-1-b | 框的 inline `left/top/width/height` 百分比 = 接口 `bbox` 线性换算（±0.5pp），且框的实际占位比例与缩略图一致（证明真画在图上） | 步骤 3b |
| OBS-1-c | 无 `bbox` / bbox 非法时候选卡片不渲染任何框（组件单测 `PhotoScanModal.spec.ts` 覆盖，不留空白框） | `apps/mobile` vitest |
| OBS-2-a | 表单里 `quantity-input` 值 = `candidate.quantity`，`icon-option-<candidate.icon>` 为选中态 | 步骤 3b |
| OBS-2-b | `POST /items` 请求体 `iconKey` / `quantity` = 候选值 | 步骤 4 |
| OBS-2-c | `GET /items` 回读 `icon` / `quantity` = 候选值，且 `POST` 响应回显一致 | 步骤 4 |
| A1 | 图标按钮与数量输入的实测触控尺寸 ≥44dp（`boundingBox()`），选择器 5 列 | 步骤 3b |
| A2 | 数量输入 `type=number` + `inputmode=numeric` + `min/max`，且「可填 1–999」提示可见 | 步骤 3b |
| A3 | 选择器 `role=group` + `aria-label=图标选择`，每个按钮 `aria-label` 为中文、选中项 `aria-pressed=true`，下方可见「已选：药品」 | 步骤 3b |
| B | 图标按钮数 == `RENDERABLE_ICON_KEYS.length`（用例在 Node 侧解析 `apps/mobile/src/constants/itemIconRegistry.ts` 取常量长度，防漂移） | 步骤 3b |

> 这些断言只证明「落下去 + 看得见」，**不追识别精度**（候选本身仍由 `MockVisionScanAdapter` 给）。


---

## 7. ⚠️ release「未开调试」的反证在 AVD 上是假阳性

WebView 远程调试开关是安全红线（`setWebContentsDebuggingEnabled(BuildConfig.DEBUG)`，见
`apps/mobile/android/README.md` §8）。端侧反证的习惯写法是：

```powershell
adb -s emulator-5554 shell cat /proc/net/unix | grep webview_devtools
```

**在这台 AVD 上这条反证不成立**（2026-12-10 实测，issue #22）：

- AVD 镜像 `ro.debuggable=1`（userdebug）。即使装的是 **release 包**（`dumpsys package` 里没有
  `DEBUGGABLE` 位），WebView 仍会暴露 `@webview_devtools_remote_<pid>`，`/json/version` 也能读；
- 因此「AVD 上 `/proc/net/unix` 没有 webview_devtools 输出」**不能**用来证明 release 没开调试——
  这条命令在 AVD 上本来就可能**有**输出，拿它反证 release 是**假阳性**（反过来把「有输出」读成
  「release 开了调试」同样是误判，那是 AVD 的 `ro.debuggable=1`，不是 App 的 `BuildConfig.DEBUG`）。

| 证据 | 能否作为 release 安全证据 |
| --- | --- |
| 源码 `BuildConfig.DEBUG` 恒 `false` + `grep -n setWebContentsDebuggingEnabled ...` | 可以（源码级） |
| AVD（userdebug）上 `/proc/net/unix` 无 `webview_devtools` | **不可以**，假阳性 |
| 真机 / 可商用 release 镜像上 `/proc/net/unix` 无 `webview_devtools` | 可以（端侧） |

> 结论：**release 的端侧安全证据必须在真机（可商用镜像）上复核**；AVD 结果只能作为开发期观察，
> 不得写进 release 结论。同一限制也记在 `apps/mobile/android/README.md` §8。

---

## 8. PKG-03 空间编辑端侧验收（`specs/15-space-edit.spec.ts`）

跑一条真实操作链：**新建房间 → 放家具 → 改尺寸 → 旋转 90° → 抽屉增/删/重排 → 3D 拖拽吸附 → 杀 App 重启 → 顺序/位置/尺寸/朝向一致**。

```powershell
# 1) 单独起一个后端实例（避免污染 8080 的日常联调实例；同一 PostgreSQL/Redis 即可）
cd apps/server
./mvnw -B -DskipTests package -pl stownest-api -am
java -jar stownest-api/target/stownest-api-0.1.0-SNAPSHOT.jar --spring.profiles.active=dev --server.port=8081

# 2) 构建 debug APK（进程环境变量覆盖 API base；VITE_E2E_HOOKS 只用于 debug 测试包，
#    release 构建不带这个变量，探针不会进生产包）
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:VITE_API_BASE_URL = "http://10.0.2.2:8081/api/v1"
$env:VITE_E2E_HOOKS = "true"
cd apps/mobile
pnpm android:assemble:debug
adb install -r android/app/build/outputs/apk/debug/app-debug.apk

# 3) 跑用例（debug 包已放行混合内容，无需 8443 反代）
cd tests/e2e-android
$env:STOWNEST_HOST_API_BASE = "http://127.0.0.1:8081/api/v1"
$env:STOWNEST_DEVICE_API_BASE = "http://10.0.2.2:8081/api/v1"
pnpm test:space-edit
```

证据：截图 `.qa-artifacts/layer2/PKG03-01..09-*.png`；真值来自宿主侧 `GET /snapshot` 重启前后逐字段比对；
logcat 关键行以 `[space-edit]` 前缀检索（房间/家具/抽屉创建、旋转、拖拽吸附、抽屉顺序、级联删除）。
报告：`docs/qa/13-pkg03-space-edit-android-verify.md`。

> Playwright 1.65 连 Android WebView 需要 `connectOverCDP(..., { noDefaults: true })`：
> WebView devtools 不支持 browser 级上下文管理，否则会报
> `Protocol error (Browser.setDownloadBehavior): Browser context management is not supported`。
> 该参数已固化在 `src/fixtures.ts`。


