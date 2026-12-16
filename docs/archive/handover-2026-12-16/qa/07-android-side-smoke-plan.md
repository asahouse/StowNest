# Stage 3 端侧（Android 模拟器）验证方案（2026-12-10 拟，待 PKG-09 落地执行）

项目负责人新流程：凡模拟/UI/端侧测试一律在 Android 模拟器执行，每次测试完成后导出 APK 归档。本文件是方案交付（不动代码），PKG-09（Android 外壳 + 签名 APK）到位后落地。

已核实的本机环境：SDK `%LOCALAPPDATA%\Android\Sdk`；`adb` 未在 PATH（用 `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`）；AVD `Medium_Phone_API_37.0`；`apps/mobile` 尚无 `android/`；`apps/mobile` 已有 `@capacitor/camera`、`@capacitor/local-notifications`，`cap:add:android` / `cap:sync` 脚本就绪；`capacitor.config.ts` appId `com.stownest.app`；`.gitignore:45` 已忽略 `*.apk`。

## 1. 端侧冒烟清单（映射现有 Web E2E）

| ID | 端侧场景 | 对应 Web E2E | 端侧特有断言 | 级别 |
| :-- | :-- | :-- | :-- | :-- |
| A1 | 冷启动到首屏 | `01-splash-and-baselines` | 无白屏、logcat 无 `chromium: ERROR`/FATAL、splash 不闪回 | 必测 |
| A2 | 登录 / 错误密码 / 生产包无 demo 自动登录 | `07-auth-login-panel` | 键盘弹出不遮挡输入框（SoftInput 模式）、401 文案、`AuthPanel` 可见 | 必测 |
| A3 | 建屋企 | `08-household-manage` | 写后列表即时刷新、无 401 回登录 | 必测 |
| A4 | 建空间 / 储物格 | `02-sse-dual-context-sync` | 3D 视口出现新空间、无 WebGL context lost | 必测 |
| A5 | 入库（含 seasonal 缺省、过期天数数值输入） | `06-qa-bug-020-expiry-days-submit` | `type=number` 真机键盘输入后仍能提交并入库（happy-dom 掩盖过的坑） | 必测 |
| A6 | 搜索（中文关键词 + 混合检索） | 搜索剧本 | 结果命中、无 429 抖动、输入法组词不误触发 | 必测 |
| A7 | 拍照上传物品照片 | 媒体闭环（presign→ACTIVE） | 相机/相册权限弹窗、上传后照片可读（presign-read 200） | 必测（层 3） |
| A8 | 断网提示与恢复 | `03-offline-fallback` | 飞行模式→离线横幅；恢复→SSE 重连、无重复推送 | 必测 |
| A9 | 邀请 / 成员 RBAC | `08-household-manage` | VIEWER 只读按钮不可点、邀请码加入成功 | 必测 |
| A10 | 3D 视口真机 sanity | `05-visual-golden-screenshots` | 真机 GPU 下非白屏、帧率、无 tone mapping 相关报错（**不做像素比对**，真机 GPU 与 SwiftShader 基线不可比） | 必测 |
| A11 | 本地通知（临期提醒） | — | 权限请求、`ic_stat_stownest` 图标、点击跳转 | 必测 |
| A12 | 前后台切换与 SSE 恢复 | `02` | 后台 30s 回来不重复登录、事件不丢 | 可选 |

## 2. 驱动方式选型（三档分层，推荐组合）

| 方案 | 能力 | 成本 | 限制 |
| :-- | :-- | :-- | :-- |
| ① adb-only（`am start` + `uiautomator dump` + `input tap` + `screencap` + `logcat`） | 安装/启动/截图/日志/原生节点点击，**对签名 release 包也有效** | 最低，零依赖 | WebView 内容通常只暴露为单个节点（除非开 WebView 可访问性），选择器脆弱，不适合写复杂用例 |
| ② CDP over `adb forward` + Playwright `connectOverCDP` | **直接复用现有 `tests/e2e/pages` 与断言**，能力最强、落地最快 | 低（只写设备连接层） | 仅 debug/开启 WebView 调试的包含 DevTools socket；点不到原生系统对话框 |
| ③ Appium 2 + uiautomator2 driver | 跨 context（`NATIVE_APP`/`WEBVIEW_com.stownest.app`），能点权限弹窗、相机、文件选择器 | 最高（server + drivers + chromedriver 版本匹配 + CI 容器化难） | 维护成本高 |

**推荐分层（不要一把梭 Appium）**
- **层 1 闸门（必过，release 签名 APK）**：adb 五连——`install -r`、`am start -n com.stownest.app/.MainActivity`、`logcat -d` 抓 `FATAL EXCEPTION`/`chromium.*ERROR`、`exec-out screencap -p`、`uiautomator dump` 存证据。覆盖 A1 + 无崩溃 + 首屏截图。
- **层 2 主用例（debug APK）**：CDP + Playwright，复用现有 page objects；新增 `tests/e2e-android/` 只放设备连接与原生壳交互（安装、权限、前后台）。
- **层 3 按需（原生对话框）**：只在相机/权限/文件选择器相关 3~4 条用例引入 Appium，或先用 `adb shell pm grant` 预授权绕开，减少 Appium 依赖面。

**层 2 最小实现要点**
1. Android 壳在 debug 构建显式 `WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)`（release 关闭）——PKG-09 需预留这一行。
2. `adb forward tcp:9222 localabstract:webview_devtools_remote` → `chromium.connectOverCDP('http://127.0.0.1:9222')` → `contexts()[0].pages()[0]` 即 WebView 页面。
3. baseURL 指向**模拟器回环** `http://10.0.2.2:8080`（真实后端 + 真鉴权），不要指向 vite dev server。
4. 失败证据三件套：`page.screenshot()` + `adb exec-out screencap -p` + logcat 片段。
5. 启动隔离：`emulator -avd Medium_Phone_API_37.0 -no-snapshot-save -gpu swiftshader_indirect`（无 GPU 主机稳定），跑完 `adb emu kill`，避免残留占锁。

## 3. APK 导出与归档约定

- 构建：`apps/mobile/android` 下 `./gradlew assembleDebug` / `assembleRelease`；签名走 PKG-09 的 signing config，keystore 与口令**不入库**（本机 `~/.gradle/gradle.properties` 或 CI secrets）。
- 每次测试完成后归档到 `docs/qa/artifacts/<YYYYMMDD>-<short-sha>/`（如 `20261215-23a0aad/`），内容：
  - `app-debug.apk` 或 `app-release.apk`（**不入 git**，`.gitignore` 已有 `*.apk`）、`APK.txt`（versionName/versionCode/commit/构建命令）、`APK.sha256`
  - `report.md`（A1~A12 逐条结果 + 设备信息）
  - `screens/<case-id>_<step>_<ok|fail>.png`（入库，评审需要）
  - `logs/logcat-<case-id>.txt`（只留相关片段，单文件 <2MB，超大不入库）
  - `devices.txt`（AVD 名、`ro.build.version.sdk`、density）
- 保留策略：artifacts 只保留最近 10 次或按里程碑保留，防止仓库膨胀。
- 门禁：层 1 每次提交/合并前必过；层 2 主用例在里程碑跑；层 3 仅在相机/权限相关变更时跑。

## 4. PO 追加口径（2026-12-10，已定稿，覆盖上文任何冲突处）

1. **release 包必须关闭 WebView 远程调试**（`setWebContentsDebuggingEnabled` 在 release 恒 false）——安全红线，不得为自动化在 release 打开；因此**层 2 只对 debug 包成立**，属设计约束而非妥协。
2. **「签名包只跑层 1」不等于「签名包没人碰」**：每个里程碑对 release 包补一轮人工/半自动探索冒烟（A1 / A2 / A8 三条最关键路径 + 首屏截图 + logcat 无 FATAL），结果写进同一份 `report.md`，防「debug 能跑、release 起不来」（混淆/签名/WebView 版本差异）。
3. **层 3 不常驻 Appium server**：先用 `adb shell pm grant` 预授权绕开权限弹窗，只有相机/文件选择器实际不可绕时才临时起 Appium。
4. **签名 release APK 每次层 1 闸门都要归档**（`app-release.apk` + `APK.txt` + `APK.sha256`，不入 git）；负责人要的「测完导出 APK 作过程记录」由 release 包承担，debug 包不能替代。
5. A10 不做像素比对、A5 用真机键盘验 `expireDays`——两个判断均确认按原方案执行。
6. PKG-09 规格已带入两条前提：壳里 `WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)`（release 恒 false），`assembleDebug`/`assembleRelease` 脚本入口 + 签名配置说明（keystore 与口令不入库）。
