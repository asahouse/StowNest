# PKG-09 层 2 复验报告：Android WebView（真机壳）端侧 E2E

| 项目 | 值 |
| --- | --- |
| 复验角色 | StowNest QA 执行 worker（层 2 独立复验，不采信开发方自报数字） |
| 被测基线 | `master 839905b`（PKG-09 已合入；`git log --oneline -1` 实测） |
| 复验分支 | `asahouse/pkg09-layer2-android-verify` |
| 被测包 | debug APK，`versionName 0.1.0` / `versionCode 1` / `minSdk 29` / `targetSdk 35` / `compileSdk 37` |
| APK SHA-256 | `83cb08b8845464bc0f4829a11015dd8c9a4acf88b3f2530e00476685b15fd1a3`（18,790,369 bytes） |
| 设备 | AVD `Medium_Phone_API_37.0`（API 37 / Android 17 / x86_64 / 1080x2400 / 420dpi / dpr 2.625） |
| WebView | Chrome/145.0.7632.218（`/json/version` 实测） |
| 后端 | 宿主机 8080 真后端（`STOWNEST_LOGIN_IP_LIMIT=400` 等 4 项限流放开），既有 postgres/redis/s3 容器未动 |
| 端侧 API 通道 | 宿主机 8443 自签 TLS 反代（`https://10.0.2.2:8443/api/v1`）+ CDP 证书忽略，见 §3.1 |
| 证据 | 截图/日志：本机 `.qa-artifacts/layer2/`；留档：`docs/qa/artifacts/20261210-839905b/` |
| 执行时间 | 2026-12-10 |

## 0. 结论摘要

**层 2 判定：Go（带 1 项必修环境缺陷 + 1 项功能缺陷 + 1 项无障碍级缺陷）。**
主链路（debug 包 → CDP → 真后端 → 真机输入 → 3D 渲染 → 通知排程）在真机壳里全部打通；
A2~A11 逐条实测 10/11 通过（A8 的「离线横幅 + SSE 自动重连」实测不成立，已单列为缺陷用例），
三项新增（VIEWER 只读态 / 宽屏 / 通知）全部有端侧证据。

| # | 项 | 结论 | 关键实测 |
| :-: | :--- | --- | :--- |
| 3.1 | 通路打通 | **PASS** | `webview_devtools_remote_3729` → CDP 拿到 `https://localhost/`，`Capacitor.getPlatform()=android`，设备内 `GET /health`=200 |
| A2 | 登录 / 错误密码 | **PASS** | 错误密码文案「账号或密码错误」；正确密码进主界面；WebGL `canvases=1 alive=1 lost=0`；token 冷启动不被打回 |
| A3 | 建屋企 | **PASS** | 真后端新建 household → 端侧切换器条目数=2，切换后标题跟随，token 未失效 |
| A4 | 建空间 / 储物格 | **PASS** | 新建房间 + 家具 → 端侧 `room-label` 出现，`lost=0`，logcat 无 context lost |
| A5 | 入库（真机输入） | **PASS（三层）** | `adb shell input text` 落值 `name/expireDays=7`；报文 `"expireDays":7`；回读 `expireAt=today+7`；空值 → `expireDays:null`/`expireAt=null`；`0 天` 被原生 `min=1` 拦下 |
| A6 | 中文搜索 | **PASS（附平台限制）** | `adb shell input text 感冒药` 抛 NPE（平台限制）；改 CDP IME 组词 + 上屏，命中「感冒药」且不含「护照」 |
| A8 | 断网与恢复 | **FAIL（缺陷）** | SSE 断开有证据（`net::ERR_CONNECTION_ABORTED`），但**无离线横幅、恢复后不自动重连**；无重复推送 |
| A9 | 邀请 / 成员 RBAC | **PASS** | UI 生成 VIEWER 邀请码 → 加入成功 → 成员徽章「只读」；VIEWER `POST /items`=**403** |
| A11 | 通知权限 + 渠道 | **PASS** | 首次入库弹出 `GrantPermissionsActivity`；渠道 `stownest_reminders`（importance 3）；`TimedNotificationPublisher` 闹钟落在本地 09:00 |
| A10 | sanity | **PASS** | 非白屏（body 文本 242 字）、`canvases=1 lost=0`、首屏元素齐备、`FATAL=0` |
| 新增1 | VIEWER 只读态 | **PASS（附缺陷 QA-BUG-031）** | 只读横幅在、点「+」不打开表单、`POST /items`=403、SSE `RESP 200`；入库按钮非原生 `disabled` |
| 新增2 | 宽屏 / 平板 | **PASS** | `1600x2560`→CSS 609x975 竖屏、`2560x1600`→975x609 横屏，A2 + 只读态均正常，`wm size reset` 已还原 |
| 新增3 | 通知（真后端） | **PASS（投递条件如实记录）** | 3 天后到期物品 → active 闹钟 2 条（`origWhen=2026-12-11 09:00:27`）+ 渠道 + 点击意图指向 `MainActivity`；未到 09:00 不投递 |

---

## 1. 工作区与基线核对

```console
$ git log --oneline -1
839905b Merge pull request #12 from asahouse/asahouse/stage3-pkg-09-android
$ git status --short        # 开工时为空
$ git branch --show-current
asahouse/pkg09-layer2       # worktree 预置分支；交付分支为 asahouse/pkg09-layer2-android-verify
```

新增内容仅落在 `tests/e2e-android/**` 与 `docs/qa/**`；未改任何产品代码
（`apps/mobile/src/**`、`apps/mobile/android/**`、`apps/server/**`、`deploy/`、`scripts/`、`.github/workflows/`）。
`tests/e2e/pages` 的两个 page object 被直接复用（未复制第二份）。

---

## 2. 复验方法（为什么这样测）

| 关注点 | 做法 | 理由 |
| --- | --- | --- |
| 真机壳身份 | 断言 `Capacitor.getPlatform()==='android'`、`page.url()` 为 `https://localhost/` | 浏览器里跑通 ≠ 壳里跑通 |
| 端侧通道 | `adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>` + `connectOverCDP` | debug 包才开 WebView 调试（层 1 已反证 release 无 socket） |
| 真后端 | 宿主机 8080 起 jar；端侧经 8443 自签 TLS 反代访问同一后端 | 见 §3.1「混合内容」 |
| 真机输入 | 关键输入一律 `adb shell input text`（先 click 聚焦，再落值校验 + 重试） | `page.type` 不走真机输入路径（happy-dom 掩盖过 QA-BUG-020） |
| 真值断言 | 一律回读 `GET /households/{id}/items` 的 `expireAt` / `POST` 状态码 | 只断 Toast/弹窗关闭不算通过 |
| 3D 视口等待 | `waitForViewportIdle()`：连续 3 帧画面 hash 相同即判定收敛，并记录 fps/耗时 | 引擎缓动按帧乘算，模拟器 rAF 13~62fps 波动，固定 sleep 不可靠（见 §7 依赖项） |
| 失败证据 | `page.screenshot` + `adb exec-out screencap` + `logcat`（`E chromium`/`FATAL`/`AndroidRuntime`） | 见 §6 |

---

## 3. 3.1 通路打通（先做，成功才继续）

### 3.1.1 构建 / 安装 / 拉起

```console
$ $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$ $env:VITE_API_BASE_URL = "https://10.0.2.2:8443/api/v1"     # 仅进程环境变量覆盖，未改 .env.android
$ cd apps/mobile && pnpm android:assemble:debug
[android-build] APK: ...\apps\mobile\android\app\build\outputs\apk\debug\app-debug.apk
BUILD SUCCESSFUL in 40s / 108 actionable tasks

$ adb -s emulator-5554 install -r android/app/build/outputs/apk/debug/app-debug.apk
Performing Streamed Install
Success
$ adb -s emulator-5554 shell am start -n com.stownest.app/.MainActivity
Starting: Intent { cmp=com.stownest.app/.MainActivity }
```

- APK：18,790,369 bytes，SHA-256 `83cb08b8…5fd1a3`（`docs/qa/artifacts/20261210-839905b/APK.txt`）
- 首次安装需先 `adb uninstall com.stownest.app`：AVD 上残留层 1 的签名 release 包，签名不一致会
  `INSTALL_FAILED_UPDATE_INCOMPATIBLE`（实测一次，卸载后 `install -r` 成功）
- 开机轮询：`getprop sys.boot_completed` 第 1 轮即 `1`（≤180s 硬上限内，无长 sleep）

### 3.1.2 CDP → 页面 → 真后端

```console
$ adb -s emulator-5554 shell cat /proc/net/unix | grep webview_devtools
... @webview_devtools_remote_3729
$ adb -s emulator-5554 forward tcp:9222 localabstract:webview_devtools_remote_3729
$ curl -s http://127.0.0.1:9222/json/list
[{ "title": "屋企 3D 收纳 — 日式极简暖木空间", "url": "https://localhost/",
   "webSocketDebuggerUrl": "ws://127.0.0.1:9222/devtools/page/..." }]
```

用例输出（`specs/01-device-link.spec.ts`）：

```text
[link] pid=3729 socket=webview_devtools_remote_3729 cdpPort=9222 url=https://localhost/ title=屋企 3D 收纳 — 日式极简暖木空间
[link] Capacitor.getPlatform()=android
[link] device fetch https://10.0.2.2:8443/api/v1/health -> 200
[link] APK=...app-debug.apk size=18790369 sha256=83cb08b8845464bc0f4829a11015dd8c9a4acf88b3f2530e00476685b15fd1a3
ok 1 specs/01-device-link.spec.ts › debug APK 已安装、WebView devtools 可达、页面来自壳内、真后端 200 (4.0s)
ok 2 specs/01-device-link.spec.ts › 首帧正常渲染（非白屏 / 无 WebGL context lost） (3.3s)
```

耗时：`emulator` 启动到 `sys.boot_completed=1` ≈ 10s（AVD 已有快照禁用但启动很快）；`install -r` ≈ 2.4s；
`am start` → devtools socket 可见 ≈ 8s；CDP attach + 断言 ≈ 4s。

### 3.1.3 ⚠ 通路上的第一个真问题：混合内容（QA-BUG-010，必修）

按仓库原样构建（`.env.android` 的 `http://10.0.2.2:8080/api/v1`）的包，在真机壳里**首屏即失败**：

```text
[console error] Mixed Content: The page at 'https://localhost/' was loaded over HTTPS, but requested
                an insecure resource 'http://10.0.2.2:8080/api/v1/health'. This request has been blocked.
[reqfail] http://10.0.2.2:8080/api/v1/health mixed-content
body: 屋企 3D | … | 暂时无法连接服务端 | 无法连接服务端：Failed to fetch | 重试连接
```

- 根因：`capacitor.config.ts` 的 `server.androidScheme: 'https'`（页面源 `https://localhost`）与
  `.env.android` 的 http API base 冲突，Chromium 在**渲染进程内**拦掉请求；
- 实测 `page.route('**://10.0.2.2:8080/**')` **拦不到**（route hits = 0）——混合内容判定发生在网络栈之前，
  所以层 2 不能用请求拦截绕过；
- 层 2 的解法（测试装置，不改产品代码）：宿主机 8443 自签 TLS 反代 + 构建时用进程环境变量覆盖
  `VITE_API_BASE_URL=https://10.0.2.2:8443/api/v1` + 每个 CDP session `Security.setIgnoreCertificateErrors(true)`；
- 对照包留档：`c2cd86f2871519b57a76550a0792d2d6825c87fabdb45c870e2a02398692b824`（未覆盖，仅用于复现该缺陷）。

> 结论：**debug 包按仓库现状无法在真机壳里联调**。产品侧需在
> `androidScheme`、`network_security_config`（debug-overrides）或后端 TLS 三者间选一个正式方案，
> 否则层 3（真机回归）会遇到同一堵墙。详见 §8 遗留 R1。

---

## 4. A2 ~ A11 逐条实测

> 每一项均由 `tests/e2e-android/specs/*.spec.ts` 断言，下面只摘关键输出；完整日志见本机 `.qa-artifacts/layer2/report.json`。
> 测试数据全部挂在**当轮新建的专用 QA 账号**下（每轮用户名带时间戳），报告里给出 username / householdId / itemId 供复现。

### A2 登录 / 错误密码 — PASS

```text
[A2] 测试账号 username=qa2a2hwsxxx householdId=1146 name=QA-a2的屋企
[A2] 错误密码文案="账号或密码错误"
[A2] 主界面 WebGL canvases=1 alive=1 lost=0
[A2] token 持久化冷启动 → 直接进入主界面（未被打回登录）
[A2] demo 账号登录成功：demo
```

- 未登录必落 `AuthPanel`，`household-switcher` 隐藏；错误密码 401 文案原样展示且不进主界面；
- 正确密码后 `household-switcher` + `space-canvas` 可见；token 落 `localStorage.stownest_token`，
  重载（等价冷启动）直接进主界面；
- 内置 `demo/stownest123` 在真机壳里同样可登录（3 个真实 `POST /auth/login` 均 200）。

### A3 建屋企 — PASS（附产品缺口）

```text
[A3] 新建 householdId=1148 name=QA屋企B-35420
[A3] 端侧切换器屋企条目数=2
[A3] 切换后切换器文案="QA屋企B-35420 主理人"
```

- **产品缺口（记录，不算缺陷）**：App 端没有「新建屋企」UI 入口，屋企只能经 `POST /api/v1/households` 创建
  （PKG-02 既有 E2E 同样如此）。端侧价值因此落在：新建后**列表能刷出来**、**能切过去**、**会话不失效**；
- 刷新方式为页面重载（端侧没有「屋企列表轮询/SSE」通道）；重载后 `token` 仍在、`auth-panel` 不出现。

### A4 建空间 / 储物格 — PASS

```text
[A4] OWNER username=qa2a4hwvxxx householdId=1149 room=358 furniture=2159 compartment=20159
[A4] 建空间前 canvases=1 alive=1 收敛耗时=3069ms fps≈56 采样=4
[A4] 新建 roomId=359 furnitureId=2160
[A4] 端侧 room-label=3 pin=1 新房间标签可见；收敛耗时=3113ms fps≈39 采样=4
[A4] 建空间后 canvases=1 alive=1 lost=0
[A4] logcat chromiumError=2 fatal=0
```

- 同样无 UI 入口：房间/家具经 `POST /rooms`、`POST /rooms/{roomId}/furnitures` 创建，家具模板自动生成储物格；
- 端侧断言新房间的 `room-label-<roomId>` 可见、`WebGL isContextLost()=false`、logcat 无 `context lost`；
- `chromiumError` 计数全部来自自签反代的 `SSL error code 1 net_error -202`（测试装置噪声，见 §6）。

### A5 入库（真机输入 + PO 加严三层） — PASS

```text
[A5] 真机输入落值 name="QAVit7442" expireDays="7" (valueAsNumber 类型=number)
[A5] 提交报文={"compartmentId":20064,"name":"QAVit7442","category":"日用","expireDays":7,"seasonal":false}
[A5] 入库真值 itemId=40066 name=QAVit7442 expireAt=2026-12-17 期望=2026-12-17
[A5-空值] 提交报文={"compartmentId":20029,"name":"QAEmpty0276",…,"expireDays":null,"seasonal":false}
[A5-空值] 入库真值 itemId=40055 expireAt=null（期望 null）
[A5-0天] 输入值=0 min=1 HTML 校验通过=false
[A5-0天] 提交后弹窗仍开=true 后端是否落库=false
[A5-0天] 接口 expireDays=0 → itemId=40056 expireAt=null（口径：不设过期）
```

加严三层逐条：

1. **真机输入路径**：输入框先 click 聚焦 → `adb shell input text` 注入 → 再回读 `input.value` 确认落值
   （`name="QAVit7442"`、`expireDays="7"`，`type=number` 的 `valueAsNumber` 为 number）。首轮曾出现
   「adb 注入落空」：真因是系统权限弹窗抢焦点把按键吃掉了（见 §6.1），已加入 `pm grant` 预授权与
   弹窗清理后稳定通过；
2. **空值 vs `0` 天**：
   - 空值 → `parseExpireDays('')===null` → 报文 `"expireDays":null` → 后端 `expireAt=null`（= 不设过期）✅
   - `0` 天 → `<input type="number" min="1">` 原生校验 `checkValidity()=false`，提交被拦、弹窗不关闭、
     后端无记录（**不产生 0 天过期的物品**，QA-BUG-020 的 `Number('')===0` 路径未复现）；
   - 接口口径：直接 `POST` `expireDays:0` → 后端 `expireAt=null`（`expireDays > 0` 才计算）
     —— 即「0 天」在两端都表示「不设过期」，**不是**「今天到期」；这是当前产品口径，按此记录而非假设通过；
3. **入库真值**：`GET /households/{id}/items` 回读 `expireAt == today+7`（`2026-12-17`），只断 Toast/弹窗关闭不算通过。

### A6 中文搜索 / 输入法组词 — PASS（附平台限制）

```text
[A6] adb shell input text 中文 → ok=false 输出=
[A6] 空关键词时的候选条目数=3
[A6] 组词中 value="感冒" 结果条目=1（本地过滤按组词串即时收窄，未产生任何网络请求）
[A6] 上屏后 value="感冒药" 命中条目=1：感冒药 验收房间 · QA柜 放大定位 →
```

- `adb shell input text 感冒药` 在 API 37 上抛 `java.lang.NullPointerException: Attempt to get length of null array`
  （`InputShellCommand.sendText` 只映射 ASCII 键位）——**平台限制，不是被测缺陷**，如实记录；
- 替代路径：CDP 的 IME 通道 `Input.imeSetComposition`（组词中）+ `Input.insertText`（上屏），
  与真机输入法同源（浏览器层 composition/input 事件）；
- 组词中只做本地收窄、**不发任何网络搜索请求**（搜索是 `TopOverlayBar.matchedItems` 对
  `store.activeItems` 的本地 includes，未调用 `/items/search`）；上屏后命中「感冒药」且不含「护照」；
- 附带观察：WebView 里组词串不会被后续 `insertText` 覆盖（实测 value 变 `感冒感冒药`），
  用例先清空输入框再提交，已在代码注释中标明。

### A8 断网与恢复 — **FAIL（缺陷 QA-BUG-030）**

```text
[A8] 断网前：SSE 响应=200 失败=0
[A8] 飞行模式 enable ok=true；页面仍在线=true（模拟器虚拟网卡不受飞行模式影响）
[A8] 断网后：SSE 失败证据=net::ERR_CONNECTION_ABORTED 离线横幅=false
[A8] 恢复后：离线横幅=false 后端同名物品数=1（不重复推送校验）SSE 响应=200,200
[A8-缺陷] 断网后离线横幅=false（期望 true）
```

- 断网跑法（按可靠性记录，报告同口径）：
  1. `adb shell cmd connectivity airplane-mode enable` —— 模拟器走虚拟以太网，**实测无效**（页面仍在线），仅记录；
  2. `svc wifi disable && svc data disable` —— 同上无效；
  3. **停掉宿主机 8443 反代** —— 等价「服务端不可达」，SSE 立刻 `net::ERR_CONNECTION_ABORTED`，本用例以此注入；
- **缺陷**：SSE 断裂后前端**没有任何用户可见的离线提示**，且**不会自动重连**（前 2 项均为实测）：
  - `backendMode` 仅在「进入演示模式」时变 `offline`，网络失败不会改它 → 离线横幅永不出现；
  - `subscribeHouseholdEvents` 的 `catch { /* aborted or disconnected */ }` 吞掉连接异常，无重连/无退避；
  - 恢复后必须**手动重载页面**才重新挂上 SSE（本用例恢复段的 SSE 200 是 reload 产生的）。
- 该期望已单列为 `test.fail()` 标注的缺陷用例（`QA-BUG-030`），CI 里会显示为 expected failure 而不是静默跳过；
- 不重复推送：恢复后后端同名物品数 `=1`，未见重复写入。

### A9 邀请 / 成员 RBAC — PASS

```text
[A9] 端侧生成邀请码：[{"id":81,"role":"VIEWER","code":"572K…"}]
[A9] VIEWER 加入成功 username=qa2vvhw0xxx role=VIEWER userId=42
[A9] OWNER 端成员徽章 userId=42 → "只读"
[A9] VIEWER 端侧只读横幅出现=true
```

- 邀请码走**端侧 UI 路径**生成（家与我 → 家庭管理 → 角色选「只读」→ 生成邀请码），随后从接口回读确认
  `defaultRole=VIEWER`（注意服务端字段名是 `defaultRole`，传 `role` 会静默降级成 MEMBER——本轮踩过）；
- VIEWER 账号加入后，OWNER 端成员列表出现「只读」徽章；
- 接口层 `POST /households/{id}/items` 以 VIEWER 身份 → **403**（`@RequireHouseholdRole(MEMBER)` 生效）。

### A11 本地通知权限 + 渠道 — PASS

```text
[A11] 已 pm revoke POST_NOTIFICATIONS，appops=Uid mode: POST_NOTIFICATION: ignore
[A11] 系统焦点=topResolvedActivity=... com.google.android.permissioncontroller/...GrantPermissionsActivity
[A11] 权限弹窗出现=true
[A11] 授权后 appops POST_NOTIFICATION=No operations. Default mode: allow
[A11] dumpsys notification 渠道行：NotificationChannel{mId='stownest_reminders', mName=临期提醒, …, mImportance=3, …}
[A11] dumpsys alarm 中 stownest 条目=16 TimedNotificationPublisher=true 含 09:00=true
[A11] 入库真值 itemId=40109 name=QANotify8714 expireAt=2026-12-13
```

- 端侧真路径：`pm revoke` 恢复到「首次安装」→ 入库一件 3 天后到期物品（`expireDays ≤ 30` 才触发
  `scheduleExpiryReminder`）→ 系统弹出 `GrantPermissionsActivity`（POST_NOTIFICATIONS 运行时权限）→ 授权；
- 渠道 `stownest_reminders`（`mName=临期提醒`、`mImportance=3`）存在；`TimedNotificationPublisher` 闹钟存在且落在本地 09:00。

### A10 sanity — PASS

```text
[A10] 视口=411x914@2.625 rAF fps≈62 收敛=2749ms（采样 4 次，连续相同帧 3）
[A10] 首屏元素：canvas=true switcher=true search=true tabs=true roomLabels=2 pins=1
[A10] WebGL canvases=1 alive=1 lost=0；body 文本长度=242
[A10] logcat：FATAL=0 AndroidRuntime=0 E chromium=4
```

- 非白屏、无 WebGL context lost、首屏关键元素齐备；**未做像素比对**（像素契约由 `tests/e2e` 的 Golden 负责）；
- `E chromium=4` 全部是自签反代握手的 `net_error -202`（测试装置噪声），无一条指向页面/业务错误。

---

## 5. 三项新增（层 2 核心价值）

### 5.1 VIEWER 只读态端侧

```text
[VIEWER] 端侧视口={"w":411,"h":914,"dpr":2.625}
[VIEWER] 只读横幅=true 搜索=true 3D画布=true 屋企切换=true
[VIEWER] 入库「+」按钮={"disabled":false,"ariaDisabled":null,"title":"拍照或手动快速入库"/"访客仅可查看","opacity":"0.55","cursor":"not-allowed"}
[VIEWER] 点「+」后入库弹窗打开=false（期望 false）；页面出现「只读」提示=true
[VIEWER] VIEWER POST /items → 403
[VIEWER] 3D 视口收敛=5056ms fps≈35；SSE 观测=RESP 200
```

三层结论：

| 维度 | 实测 | 判定 |
| --- | --- | --- |
| 写操作按钮 | 入库「+」**不是原生 `disabled`**，而是 `opacity 0.55 + cursor:not-allowed + title=访客仅可查看 + 点击处理 early-return`；点击确实不打开表单 | 行为正确，**实现方式有缺陷（QA-BUG-031）**：键盘/辅助技术仍能聚焦与激活 |
| 拿取 / 放回 | `:disabled="isViewer"`（原生 disabled），本轮该抽屉无物品渲染，未取到按钮实例 | 静态实现正确，端侧未取到实测样本（记录为未覆盖） |
| 接口 | `POST /items` = **403** | PASS |
| SSE | 只读态 `/events` `RESP 200`，未断流 | PASS |
| 读能力 | 快照/搜索/3D 视口正常，只读横幅与「访客·只读」徽章在 | PASS |

**与 CI `e2e-visual-golden` State 09 是否同源？**

端侧逐档视口盘点（`新增#1` 第二条用例）：

```text
[VIEWER-归因] 视口=411x914
[VIEWER-归因] tab-add-btn            inDom=true  visible=true  display=flex  size=48x44
[VIEWER-归因] household-manage-entry inDom=false visible=false display=null  size=null
[VIEWER-归因] search-toggle-btn      inDom=true  visible=true  display=flex  size=44x44
[VIEWER-归因] alert-toggle-btn       inDom=true  visible=true  display=flex  size=44x44
[VIEWER-归因] space-canvas           inDom=true  visible=true  display=block size=411x494
[VIEWER-归因] tab-family             inDom=true  visible=true  display=flex  size=56x47
```

结论（明确表态）：

- 端侧只读态**唯一「缺失」的元素是「家庭管理」入口**（`household-manage-entry` 不在 DOM；
  VIEWER 底部文案改为「查看成员 · 退出屋企」，`BottomSheetPanel` 用 `v-if="!isViewer"` 拦掉管理入口），
  这是**状态相关**（`myRole === 'VIEWER'` 的分支），**与视口无关**；
- 其余关键元素在 411x914 / 609x975 / 975x609 三档视口全部 `inDom && visible`，没有发现「视口相关」的缺失；
- 因此**不是同源**：端侧看到的是「VIEWER 状态下按设计不渲染管理入口」；
  CI State 09 的 desktop 视口少一张，属于**用例执行计数层面**（`05-visual-golden-screenshots.spec.ts` 的
  5 条用例里 desktop-preview 有一条没走到 `expectGolden`，`capturedSnapshots` 少 1），代码里没有视口条件分支，
  两张基线（`09-state-viewer-readonly-android-golden-win32.png` / `-desktop-preview-win32.png`）内容也都齐备。
  定位建议：看 windows-latest job 的 `[golden] captured … (n/9 this project)` 与
  `[golden] afterAll project=desktop-preview captured=x/9` 日志，确认是哪一条用例没跑到截图。
  （本环境无法跑 windows CI，故该归因给出的是「代码与端侧双侧证据 + 定位方法」，不等于 CI 复现。）

### 5.2 宽屏 / 平板

```text
[宽屏/平板竖屏] 原始 wm size=Physical size: 1080x2400
[宽屏/平板竖屏] OWNER 登录后视口=609x975@2.625 landscape=false canvas=true
[宽屏/平板竖屏] VIEWER 视口=609x975 只读横幅=true 入库按钮 disabled=false title=访客仅可查看 cursor=not-allowed opacity=0.55
[宽屏/平板竖屏] VIEWER 点「+」后入库弹窗打开=false（期望 false）
[宽屏/平板竖屏] 已还原 wm size：Physical size: 1080x2400
[宽屏/平板横屏] OWNER 登录后视口=975x609@2.625 landscape=true canvas=true
[宽屏/平板横屏] VIEWER 视口=975x609 只读横幅=true …点击「+」后弹窗打开=false
[宽屏/平板横屏] 已还原 wm size：Physical size: 1080x2400
```

- `wm size 1600x2560` + dpr 2.625 → CSS 视口 **609x975（竖屏）**；`wm size 2560x1600` → **975x609（横屏）**；
- 两档都跑了 A2 登录 + VIEWER 只读态：布局重排正常（`space-canvas` 尺寸随视口变化）、
  只读横幅与写入口收口一致、`WebGL lost=0`；
- 每档结束（含失败路径 `finally`）都执行 `wm size reset`，实测还原为 `Physical size: 1080x2400`。

### 5.3 通知（真后端）

```text
[NOTIFY] 入库真值 itemId=40108 name=QANearExpiry4457 expireAt=2026-12-12 期望=2026-12-12
[NOTIFY] 渠道：NotificationChannel{mId='stownest_reminders', mName=临期提醒, …, mImportance=3, …}
[NOTIFY] 设备时区=America/Los_Angeles；stownest 闹钟块=2（active=2），含 TimedNotificationPublisher 的块=2，active origWhen=["2026-12-11 09:00:27"]
[NOTIFY] PendingIntent 中含 MainActivity 启动意图=true
[NOTIFY] 当前是否已有已投递通知=false
```

- 触发路径：端侧入库「2 天后到期」物品（真后端落库 `expireAt=2026-12-12` 已回读）→
  `nativeBridge.scheduleExpiryReminder` 排每日 09:00 的 `RTC_WAKEUP` →
  `AlarmManager` 中可见 `TimedNotificationPublisher`（active 2 条，`origWhen=2026-12-11 09:00:27` 本地时间）；
- 点击跳转：`dumpsys activity intents` 中该通知的 contentIntent
  `act=android.intent.action.MAIN … cmp=com.stownest.app/.MainActivity (has extras)` —— 点击可拉起主界面 ✅；
- **实际投递未观测到**：本地通知按「每日 09:00」懒调度，未到点不投递（`已投递通知=false`）。
  触发条件 = 设备本地时间到达 09:00（时区 America/Los_Angeles）+ 通知权限 allow；
  替代验证 = 「闹钟已排入 AlarmManager + 渠道存在 + 权限 allow + 点击意图指向 MainActivity」三查（本轮全部满足）。
  非 root 的 `user` 版本 AVD 无法改系统时间（`adb shell date` 需要 root），因此不做「拨表催投递」的伪验证。

---

## 6. 失败证据三件套（本轮真实踩到的问题，均留证）

证据目录：`.qa-artifacts/layer2/`（`*.png` 截图、`proxy.log`、`report.json`）。

### 6.1 真机输入落空（已解决，记为「环境陷阱」）

```text
# $ adb shell dumpsys window | grep mCurrentFocus
mCurrentFocus=Window{79206f7 u0 com.google.android.permissioncontroller/…GrantPermissionsActivity}
# logcat（注意形态是 `E chromium:`）
12-10 10:29:27.775  6820 6873 E chromium: [ERROR:net/socket/ssl_client_socket_impl.cc:918] handshake failed; SSL error code 1, net_error -202
```

- 现象：入库表单里 `adb shell input text` 一个字都进不去（`input.value` 为空 → `required` 拦下提交、弹窗不关）；
- 真因：带过期天数的入库触发了 `POST_NOTIFICATIONS` 运行时权限，系统弹窗抢走焦点，且 WebView 停止合成
  （`page.screenshot` 也会挂到超时）；
- 处理：用例预 `pm grant` + `resolvePermissionDialog()`（uiautomator 找「允许」并点）+ `stabilizeForeground()`；
  截图加 10s 超时并回退 `adb exec-out screencap`。修复后 A5/A11 稳定通过；
- 影响判读：`E chromium` 的 `net_error -202` 是**自签反代证书不被信任**造成的装置噪声（CDP 证书忽略只对已 attach 的
  session 生效，App 自身在 attach 前的请求会被拒），不是产品缺陷。

### 6.2 SSR 断裂无提示（QA-BUG-030，未解决 → 缺陷）

见 §4 A8：`net::ERR_CONNECTION_ABORTED` 有证据，横幅/重连均无。

### 6.3 首个 A5 用例整体超时（已定位）

首轮 A5「正数天数」用例 180s 超时，`error-context.md` 快照里 `splash-overlay` 与主界面同时存在：
启动页 `z-[60]` 盖在 `AuthPanel z-[55]` 之上，`dismissSplash()` 的 `click()` 被 AuthPanel 拦截 → 动作性超时 30s/次，
多个步骤累计到超时。改为「先等 2300ms 自动消失，再用 DOM `click()` 兜底」后稳定。

---

## 7. 依赖项与工程约束（开发方需要知道的）

| # | 项 | 现状 | 影响 |
| :-: | :--- | :--- | :--- |
| D1 | 3D 引擎没有对外 idle 信号 | `SpaceViewportEngine.rafId` 是 private，`tick` 收敛后不再排帧，但外部无法查询 | 层 2 用「连续 3 帧画面 hash 相同」判定收敛（`waitForViewportIdle`），并把当时的 fps/耗时写进日志（实测 2749~8070ms、fps 13~62）。**建议开发方暴露 `isIdle()`/`onIdle`**，golden 与 end-to-end 都能少踩 |

---

## 8. 遗留 / 缺陷清单

| ID | 级别 | 描述 | 证据 | 最小下一步 |
| --- | --- | --- | --- | --- |
| QA-BUG-010 | **必修（阻断真机联调）** | debug 包按 `.env.android`（http API）在 `https://localhost` 页面源下被混合内容策略拦死，真机壳里层 2/层 3 均无法连后端 | §3.1.3 控制台/reqfail 原文；对照包 sha256 `c2cd86f2…` | 三选一：①`capacitor.config.ts` 为 debug 打开 `androidScheme:'http'`；②`network_security_config` + 后端 https；③后端提供 TLS。选定后层 2 可去掉自签反代 |
| QA-BUG-030 | 中（功能缺口） | SSE 断开无用户可见离线提示，且不自动重连（`backendMode` 不变、`catch {}` 吞异常） | §4 A8 输出；`specs/07-offline-a8.spec.ts` 的 `test.fail()` 用例 | 给 `subscribeHouseholdEvents` 加重连退避 + 断线态标记，横幅复用 `backendMode !== 'online'` |
| QA-BUG-031 | 中（无障碍） | VIEWER 的入库「+」无原生 `disabled`，仅靠 `opacity/cursor/title` + 点击 early-return；键盘/读屏仍可聚焦激活 | §5.1 audit JSON | 加 `:disabled="isViewer"` 与 `aria-disabled` |
| R1 | 依赖 | 层 2 端侧通道依赖「宿主机 8443 自签 TLS 反代 + CDP 证书忽略」（测试装置） | `tests/e2e-android/tools/https-api-proxy.mjs` | QA-BUG-010 修复后可直接去掉 |
| R2 | 覆盖缺口 | VIEWER 的「拿走/放回」按钮本轮未取到实例（该抽屉无物品渲染）；只读态列表条目数=0 | §5.1 | 后续用有物品的抽屉重跑一次该断言 |
| R3 | 环境限制 | 非 root 的 `user` 版 AVD 无法改系统时间，通知**实际投递**未观测（仅验证到排程 + 渠道 + 点击意图） | §5.3 | 需要时用可 root 的镜像或 mock 时钟做投递验证 |
| R4 | 平台限制 | `adb shell input text` 不支持中文（NPE） | §4 A6 | 中文输入固定用 CDP IME 或安装 ADBKeyboard 输入法 |
| R5 | 产品缺口 | App 无「新建屋企 / 新建房间 / 摆放家具」UI 入口，A3/A4 只能经接口造数据后做端侧观测 | §4 A3/A4 | 如产品计划支持，再补端侧 UI 用例 |

---

## 9. 复跑指引

见 `tests/e2e-android/README.md`（含后端前置环境变量、8443 反代、APK 构建命令、AVD 名、按组跑法、
以及 11 条「必须知道的坑」）。

---

## 10. 证据清单

`docs/qa/artifacts/20261210-839905b/`

| 文件 | 说明 |
| --- | --- |
| `APK.txt` | 被测 debug APK 元数据（包名/版本/权限/构建命令/为什么覆盖 API base/对照包 sha256） |
| `APK.sha256` | `83cb08b8…5fd1a3  app-debug.apk`（APK 本体不入库） |
| `devices.txt` | AVD / API 37 / x86_64 / 1080x2400 / 420dpi / 时区 / WebView 版本 / 启动与 forward 命令 |
| `screens/A2-02-logged-in.png` | A2 正确密码进入主界面（真机壳） |
| `screens/A5-01-item-created.png` | A5 真机输入入库后主界面 |
| `screens/A5-02-zero-days-blocked.png` | A5「0 天」被原生 `min=1` 拦下（弹窗不关闭） |
| `screens/A6-01-chinese-search.png` | A6 中文搜索命中「感冒药」 |
| `screens/A9-03-viewer-side.png` / `VIEWER-01-readonly.png` | VIEWER 只读态（访客·只读徽章 + 只读横幅 + 灰色「+」） |
| `screens/VIEWER-02-attribution.png` | 只读态元素归因（同视口下的 DOM 盘点现场） |
| `screens/WIDE-1600x2560-02-viewer.png` / `WIDE-2560x1600-02-viewer.png` | 宽屏/平板两档视口下的只读态 |
| `screens/A11-01-permission.png` | 首轮 POST_NOTIFICATIONS 系统权限弹窗（`adb exec-out screencap`） |

本机临时证据（不入库）：`.qa-artifacts/layer2/`（全部 24 张截图、`proxy.log`、`report.json`）。
