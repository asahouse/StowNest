# issue #22 验收：debug-only 混合内容放行（QA-BUG-010）

- 关联：issue #22 / QA-BUG-010（P1，`android` `bug` `stage3`）
- 分支：`asahouse/mixed-content-2`
- 设备：`Medium_Phone_API_37.0`（AVD 实际运行 Android 16 / SDK 36 / `sdk_gphone64_x86_64` / WebView `133.0.6943.137`）
- 证据目录：`docs/qa/artifacts/20261210-issue22/`
- 结论：**Go**。debug 包在 `https://localhost` 页面源下可直连 `http://10.0.2.2:8080` 跑通真实链路；release 包
  `android.allowMixedContent` 恒为 `false`，端侧对 http 请求返回 `blockedReason=mixed-content`，对 https 正常。

---

## 1. 实现方式（构建脚本按变体注入 + 产物断言 + 单元测试）

`androidScheme` **保持 `'https'` 未动**（改它会同时改 release 的 origin 与后端 CORS 白名单，风险大于收益）。

| 文件 | 改动 | 作用 |
| --- | --- | --- |
| `apps/mobile/capacitor.config.ts` | 读取 `STOWNEST_ANDROID_ALLOW_MIXED_CONTENT === '1'` 作为 `android.allowMixedContent`，默认 `false` | 唯一开关；显式写出 `false`（而不是省略），让 release 产物里的值是「可 grep 的 false」 |
| `apps/mobile/scripts/android-build.mjs` | debug 注入 `=1`、release **从子进程环境里删除**该变量；`cap sync` 后读 `app/src/main/assets/capacitor.config.json` 断言变体符合预期，不符直接 fail | 变体隔离 + 防串味（先 debug sync、再 `--skip-sync` 组 release 也会被拦下） |
| `apps/mobile/src/__tests__/config/android-mixed-content.spec.ts` | 6 条断言：无注入恒 `false`；仅精确 `'1'` 为 `true`；`'0' / '' / 'true' / 'yes'` 一律 `false`；`androidScheme` 恒 `https` | 进 `pnpm test`，在 CI 上守住「默认关闭」这条安全红线 |
| `tests/e2e-android/src/proxy.ts` | `ensureApiProxy()` 在 `STOWNEST_DEVICE_API_BASE` 不指向 8443 反代时自动跳过 | 让层 2 在 debug 包上可以直连 8080，不必再架自签 TLS 反代 |

为什么不用 `MainActivity` 里 `BuildConfig.DEBUG` 的 Java 分支：Capacitor 自己在 `Bridge.initWebView()`
按 `CapConfig.isMixedContentAllowed()` 设置 `mixedContentMode`，而 `CapConfig` 是从打包进 APK 的
`assets/capacitor.config.json` 读的。用配置 + 构建期断言，证据直接落在**产物文件**上（`unzip -p .../capacitor.config.json`
即可复核），审计成本最低；Java 侧再写一遍会变成两处真相。

构建期断言的真实输出（两个变体各一次）：

```text
# pnpm android:assemble:debug
[android-build] android.allowMixedContent=true (debug) ✔
# pnpm android:assemble:release
[android-build] android.allowMixedContent=false (release) ✔
```

---

## 2. release 仍拦：三层证据

### 2.1 源码 / 构建路径

- `capacitor.config.ts` 默认 `false`；release 路径由 `android-build.mjs` 主动删除环境变量，不是「靠没人设」；
- `assertMixedContentPolicy('release')` 在打包前读 `capacitor.config.json`，若为 `true` 立即失败（含
  「上一次 debug sync 污染」的报错文案），所以 `--skip-sync` 也绕不过去。

### 2.2 产物（release APK 内 `assets/capacitor.config.json`）

`docs/qa/artifacts/20261210-issue22/logs/apk-capacitor-config.txt`：

```json
"server": { "androidScheme": "https" },
"android": { "allowMixedContent": false }
```

同一份日志里 debug APK 是 `"allowMixedContent": true`：分包直接对比即可。

### 2.3 端侧（同一条 release 包，A/B 两次构建）

两次都是 **release 构建**（`assembleRelease` + R8，`dumpsys` 的 `flags` 不含 `DEBUGGABLE`），
只有编译进 Web 产物的 `VITE_API_BASE_URL` 不同：

| | A：`http://10.0.2.2:8080/api/v1` | B：`https://<公网 TLS 隧道>/api/v1` |
| --- | --- | --- |
| APK SHA-256 | `a0ee7fd47a3de6c9bcb0c58763ed046e96b78b193aa653ec1e95ef2981bd09e9` | `3ed0b48f9e36f70e17b7fe21c27ec1158d7f20d93ec50f12823423efb8e90af2` |
| 页面源 | `https://localhost/` | `https://localhost/` |
| 页面内 `fetch(.../health)` | `Failed to fetch`（5 ms，未出渲染进程） | **200**，`{"code":"OK",...,"status":"UP"}`（412 ms） |
| DevTools console | `Mixed Content: ... 'http://10.0.2.2:8080/api/v1/health'. **This request has been blocked**; the content must be served over HTTPS.` | 无（0 条 mixed content） |
| CDP `Network.loadingFailed` | 2 条，`blockedReason=mixed-content` | 0 条 |
| 登录 / 业务链路 | 失败：`GET /auth/me` → `Failed to fetch` | **成功**：`POST /auth/login` 200 → `/auth/me` 200 → `/households/1235/snapshot` 200（1 个房间，`QA-22的屋企`） |
| UI | `screens/release-http-03-after-login.png`：全屏「暂时无法连接服务端 / 无法连接服务端：Failed to fetch」 | `screens/release-https-03-after-login.png`：登录后 3D 空间正常渲染 |

原始记录：`logs/run-release-http.txt`、`logs/summary-release-http.json`、`logs/run-release-https.txt`、
`logs/summary-release-https.json`。

> B 列的 https 端点是**公网 TLS 终止 → 本机 8080 真后端**的临时隧道（`cloudflared` 的
> `trycloudflare.com`，公信 CA 签发），用本地 397 天的自签证书在本 AVD 上过不了 Chromium 的证书策略
> （见 §5.2）。这条链路里没有任何证书忽略/绕过，`androidScheme` 与页面源也没变。

---

## 3. debug 端侧证据（AVD + debug APK + 明文后端真链路）

- APK：`app-debug.apk`，SHA-256 `2a364811ab16e459319606e1593ba406e3e09e9a616ba8bc32336c3488b99411`（18,739,370 B）
- 设备：`logs/devices.txt`（model `sdk_gphone64_x86_64`、Android 16 / SDK 36、WebView 133、userdebug 镜像）
- 包：`logs/package-debug.txt`（`versionName=0.1.0`，`flags` 含 `DEBUGGABLE`）

`logs/run-debug.txt` / `logs/summary-debug.json` 的核心读数：

```text
[shell] href=https://localhost/  capacitor.platform=android isNative=true
[mixed-content] device fetch http://10.0.2.2:8080/api/v1/health -> 200 (12ms)
[chain] 真机输入回读 account="qa2249242" passwordLen=18
[chain] login ok=true householdSwitcher=true
[chain] tokenPresent=true prefix=57751ac0
[chain] GET /auth/me -> 200
[chain] householdId=1235 snapshotStatus=200 snapshotRooms=1
[mixed-content] mixed content 警告/提示 8 行，其中「被拦」 0 行
```

注意区分两种 console 文案（这也是本次最容易误判的地方）：

- 放行（ALWAYS_ALLOW）：`Mixed Content: ... This content **should also** be served over HTTPS.`（warning，请求照常 200）；
- 拦截（NEVER_ALLOW / release）：`Mixed Content: ... This request has been **blocked**; ...`（error，`blockedReason=mixed-content`）。

登录是 **真机输入路径**（`adb shell input tap/text`，不是 JS 直接改 DOM），一条真实链路是：
登录 → token 落 `localStorage` → `/auth/me` → `/households/1235/snapshot` → SSE `/households/1235/events` 打开（`[sse] open ... status=200`）→ 3D 空间渲染。

截图：`screens/debug-01-auth-panel.png`、`debug-02-login-filled.png`、`debug-03-after-login.png`（登录后 3D 空间）、
`debug-04-device-screencap.png`（`adb exec-out screencap`，与 CDP 截图互为独立通道）。

---

## 4. 复现

```powershell
# 0) 后端（宿主机 8080）与 AVD 按 tests/e2e-android/README.md §2.1 / §2.4 准备
$env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"

# 1) debug 包（.env.android 已是 http://10.0.2.2:8080/api/v1，无需覆盖）
cd apps/mobile; pnpm install --frozen-lockfile; pnpm android:assemble:debug

# 2) 安装并起包
adb -s emulator-5554 install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5554 shell am start -n com.stownest.app/.MainActivity

# 3) 连 WebView devtools（socket 名带 pid）后跑采集器
$pid = (adb -s emulator-5554 shell pidof com.stownest.app).Trim()
adb -s emulator-5554 forward tcp:9222 localabstract:webview_devtools_remote_$pid
node docs/qa/artifacts/20261210-issue22/tools/qa22-cdp.mjs `
  --out .qa-artifacts/issue22/raw --device-base http://10.0.2.2:8080/api/v1 `
  --account <QA账号> --password qa-layer2-Passw0rd

# 4) release 侧：A（http 基址，期望被拦）/ B（https 基址，期望正常）
$env:VITE_API_BASE_URL="http://10.0.2.2:8080/api/v1";  pnpm android:assemble:release
$env:VITE_API_BASE_URL="https://<tls-endpoint>/api/v1"; pnpm android:assemble:release
```

`pnpm android:assemble:release` 需要 `STOWNEST_KEYSTORE_*` 四件套（本次用一次性 QA keystore，
不入库：`~/.gradle/keys/stownest-qa22-release.jks`，口令仅在本地环境变量里）。

---

## 5. 遗留与债务（都不在本次范围，但必须记下来）

1. **层 2 的 Playwright 装置在当前版本组合下连不上 WebView**：`@playwright/test` 1.65.2 的
   `chromium.connectOverCDP()` 会对 WebView(Chrome 133) 发 `Browser.setDownloadBehavior`，被直接拒绝
   （`Browser.setProtocolError: Browser context management is not supported`），三次 attach 全失败。
   与本次改动无关（改前改后一致）。本次端侧证据因此改用**裸 CDP**（`tools/qa22-cdp.mjs`，只用 Node 内置
   `WebSocket`）。建议单独开 issue 决定「锁 Playwright 版本」还是「把层 2 fixture 换成裸 CDP 驱动」。
2. **自签 CA 在这台 AVD 上装不进信任库**：Android 16 的信任锚在 Conscrypt APEX
   （`/apex/com.android.conscrypt/cacerts`），`/system/etc/security/cacerts` 已不被读取；把 CA
   绑进 zygote 的 mount namespace 后 Chromium 仍按 `ERR_CERT_NON_UNIQUE_NAME (-210)` 拒绝。
   因此 release 的 https 证据改用公网 CA 签发的临时隧道（§2.3），而不是 `Security.setIgnoreCertificateErrors`
   ——后者会把「https 正常」变成自证。
3. **userdebug AVD 上「release 无 devtools socket」的判据不成立**：本次实测 release 包
   （`dumpsys` 无 `DEBUGGABLE` 位）在 `ro.debuggable=1` 的 userdebug 镜像上仍然暴露
   `@webview_devtools_remote_<pid>`，`/json/version` 可读（`Android-Package: com.stownest.app`）。
   安全红线仍由源码 `WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)` 守住（release 恒 false），
   但 `apps/mobile/android/README.md` §8 里「release 包内该 socket 应为空」的反证方法在 userdebug AVD 上
   会给出**假阳性**，已在 README 里标注。生产包需在可商用的 release 镜像/真机上复核。

---

## 6. 证据清单（`docs/qa/artifacts/20261210-issue22/`）

```text
APK.sha256                          三个包的 sha256（debug / release-http / release-https）
devices.txt                         设备与 WebView 版本
logs/apk-capacitor-config.txt       ★ 两个 APK 内的 capacitor.config.json（release=false / debug=true）
logs/run-debug.txt                  ★ debug：页面源、http health 200、真机输入登录、me/snapshot 200
logs/summary-debug.json             ★ 同上机读
logs/run-release-http.txt           ★ release：blocked 文案、blockedReason=mixed-content、fetch 失败
logs/summary-release-http.json      ★ 同上机读
logs/run-release-https.txt          ★ release：health 200、登录成功、snapshot 200、0 blocked
logs/summary-release-https.json     ★ 同上机读
logs/logcat-debug-mixed-content.txt logcat 侧「should also be served over HTTPS」（放行，非拦截）
logs/package-debug.txt              debug 包 flags（含 DEBUGGABLE）/ devtools socket
logs/package-release.txt            release 包 flags（无 DEBUGGABLE）
logs/qa-account.txt                 本次 QA 账号（QA-22 / householdId=1235）
screens/debug-*.png                 登录前 / 输入 / 登录后 3D / adb 截屏
screens/release-http-*.png          release + http：全屏「暂时无法连接服务端」
screens/release-https-*.png         release + https：登录前 / 输入 / 登录后 3D / adb 截屏
tools/qa22-cdp.mjs                  本次采集器（裸 CDP）
```
