# PKG-09 层 1 闸门报告（Android 模拟器 · 签名 release APK）

- 日期：2026-12-10
- 分支 / 提交：`asahouse/stage3-pkg-09-android` / `e931c0b`
- 被测包：`app-release.apk`（`versionName 0.1.0`、`versionCode 1`、`minSdk 29`、`targetSdk 35`、`compileSdk 37`）
- SHA-256：`e623f4d7e41da342417f3a6a0dcf366824c4c128364889714052cc4cbd9e9d4f`（见 `APK.sha256`）
- 签名：`CN=StowNest QA, OU=QA, O=StowNest, ...`，SHA-256 `e3c1d0f8aee9829b4ae99fc8970ebbe806e4054ccb9873c880d1cbd620907cd0`（见 `APK.txt`）
- 设备：`Medium_Phone_API_37.0`（API 37 / Android 17 / 1080x2400 / 420dpi / x86_64），详见 `devices.txt`
- 判定：**PASS**（层 1 五项断言全绿；首屏渲染成功，无 `FATAL EXCEPTION`，无 `chromium: ERROR`）

> 说明：release 包的 `VITE_API_BASE_URL` 是占位地址 `https://api.stownest.example.com/api/v1`，本轮**未启动后端**，
> 所以首屏显示的是应用自己的「暂时无法连接服务端 / Failed to fetch + 重试连接」降级面板 ——
> 这正是层 1（外壳 + WebView + 首帧）要验证的可渲染性，后端联调不在层 1 闸门范围内。

## 1. 逐项结果

| # | 步骤 | 实际命令 | 结果 | 判定 |
| :-: | :--- | :--- | :--- | :-: |
| 1 | 启动 AVD | `emulator.exe -avd Medium_Phone_API_37.0 -no-snapshot-save -gpu swiftshader_indirect -no-boot-anim` | 进程起来，`adb devices` 先 `offline` 后 `device` | PASS |
| 1b | 等待 boot | `adb -s emulator-5554 wait-for-device` + `adb shell getprop sys.boot_completed` 轮询（≤180s） | 第 1 轮即返回 `1` | PASS |
| 2 | 安装签名 release APK | `adb -s emulator-5554 install -r app-release.apk` | `Performing Streamed Install` → `Success` | PASS |
| 3 | 拉起 MainActivity | `adb -s emulator-5554 shell am start -n com.stownest.app/.MainActivity`；等待 5s | `Starting: Intent { cmp=com.stownest.app/.MainActivity }`，进程存活 `pidof com.stownest.app` → `6397` | PASS |
| 4 | logcat 断言 | `adb -s emulator-5554 logcat -d`（1422 行） | `FATAL EXCEPTION` = **0**；`chromium: ERROR` = **0**（chromium 只有 `INFO`/`WARNING`，见 §2） | PASS |
| 5 | 首帧截图 | `adb -s emulator-5554 exec-out screencap -p > screens/01-first-frame.png` | PNG 1080x2400，82,898 bytes，可见「屋企 3D」品牌背景 + 连接失败降级卡片 + 「重试连接」按钮 | PASS |
| 6 | UI 树 | `adb shell uiautomator dump /sdcard/ui.xml` + `adb pull /sdcard/ui.xml screens/ui.xml` | 8,073 bytes；含 `屋企 3D 收纳 — 日式极简暖木空间`、`进入我的屋企`、`暂时无法连接服务端` 等节点（见 §3） | PASS |
| 7 | 收尾 | `adb -s emulator-5554 emu kill` | `OK: killing emulator, bye bye`，随后 `adb devices` 为空 | PASS |

## 2. logcat 关键片段（`logs/logcat-head.txt`，完整 1422 行仅本地保留）

```text
12-10 08:18:13.038  D nativeloader: Load .../WebViewGoogle.apk!/lib/x86_64/libwebviewchromium.so ...: ok
12-10 08:18:13.078  I chromium: [INFO:android_webview/browser/variations/variations_seed_loader.cc:67] Failed to open file for reading.: ...
12-10 08:18:13.355  W chromium: [WARNING:net/dns/dns_config_service_android.cc:69] Failed to read DnsConfig.
12-10 08:18:13.385  W chromium: [WARNING:android_webview/browser/network_service/net_helpers.cc:137] HTTP Cache size is: 20971520
12-10 08:18:13.712  W chromium: [WARNING:content/child/runtime_features.cc:564] Fenced frames cannot be enabled in this configuration. ...
12-10 08:18:13.300  I cr_WebViewApkApp: version=145.0.7632.218 (763221809) minSdkVersion=29 ...
```

断言命令与结果：

```text
$ adb logcat -d | grep -c "FATAL EXCEPTION"
0
$ adb logcat -d | grep -c "chromium: ERROR"
0
```

（`chromium: [INFO:...]` / `[WARNING:...]` 属于 WebView 启动常规噪音，不是失败信号；`variations_seed_loader` 与
`Failed to read DnsConfig` 是模拟器无 Google 变体种子 / 无 DNS 配置的已知信息级日志。）

## 3. uiautomator 输出摘要（`screens/ui.xml`）

```text
text="屋企 3D 收纳 — 日式极简暖木空间"
text="屋企 3D"
text="日式暖木空间收纳 · 把家的每一格装进掌心"
text="进入我的屋企"
text="主卧 · 客厅 · 厨房 · 已同步 3 位家庭成员"
text="暂时无法连接服务端"
text="无法连接服务端：Failed to fetch"
```

`package="com.stownest.app"`，根节点 `FrameLayout [0,0][1080,2400]`，说明 Capacitor WebView 已加载
`https://localhost` 的打包产物并完成首帧布局。

## 4. WebView 调试开关（安全红线）反证

```text
$ grep -n "setWebContentsDebuggingEnabled|BuildConfig.DEBUG" apps/mobile/android/app/src/main/java/com/stownest/app/MainActivity.java
19:        // BuildConfig.DEBUG 在 release 构建下恒为 false，因此 chrome://inspect / adb devtools socket
22:        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);

$ adb -s emulator-5554 shell cat /proc/net/unix | grep -c webview_devtools
0
```

release 包运行期没有任何 `webview_devtools_remote_*` UNIX socket → 远程调试确实关闭。

## 5. 补充验证 #2：通知通道与权限声明（同一 release 包，二次启动）

层 1 闸门之后又做了一次轻量补充验证（不替代上述层 1，只覆盖 issue 第 2 项的 Android 侧通知能力）：

```text
$ adb -s emulator-5554 install -r app-release.apk        → Success
$ adb -s emulator-5554 shell am start -n com.stownest.app/.MainActivity
$ adb shell dumpsys notification --noredact | grep -A6 stownest_reminders
NotificationChannel{mId='stownest_reminders', mName=临期提醒, mImportance=3, ..., mShowBadge=true, mDeleted=false, ...}
```

通道由 `MainActivity.createReminderChannel()` 在 release 包里成功创建（`IMPORTANCE_DEFAULT = 3`、`showBadge=true`、
描述已设置）；权限状态（`dumpsys package com.stownest.app`）：

```text
android.permission.POST_NOTIFICATIONS: granted=false, flags=[ USER_SENSITIVE_WHEN_GRANTED|USER_SENSITIVE_WHEN_DENIED]
android.permission.SCHEDULE_EXACT_ALARM           （已声明）
```

`granted=false` 是预期状态：`POST_NOTIFICATIONS` 是 targetSdk 33+ 的**运行时权限**，本应用只在用户真正创建
临期物品时（`nativeBridge.scheduleExpiryReminder`）才 `requestPermissions()`，本轮没有触发该业务路径。
完整输出：`logs/notification-channel.txt`。

## 6. 遗留风险（已知未覆盖）

1. **通知权限与每日 09:00 调度未做端到端触发**：需要真实入库一个 30 天内过期的物品才走 `requestPermissions()`
   + AlarmManager 调度；本轮只验证到「通道创建成功 + 权限已声明未授予」。API 37 下 `POST_NOTIFICATIONS`
   的弹窗行为、以及 `SCHEDULE_EXACT_ALARM` 被系统关时的提示文案都需要真机/模拟器手工回归。
2. **`compileSdk 37` 偏离 issue 要求**：`targetSdk 35` 的行为基线未变，但若后续把 Capacitor/androidx 降级到
   支持 `compileSdk 35` 的版本，应回到 35 以减少与 issue 文本的差异。
3. **JDK 25 工具链钉定**：根 `build.gradle` 的 `subprojects { java.toolchain }` 覆盖了 Capacitor 插件声明的
   toolchain 21；团队装上 JDK 21 后可删除该段回到上游默认。
4. **后端联调未在本轮**：release 包指向占位 API 地址，首屏为降级面板；debug 包（`10.0.2.2:8080`）与真后端、
   真鉴权、CORS `https://localhost` 的联调需在后续包执行。
5. **CI 未覆盖 Android 构建**：按 issue 要求本轮不添加 Linux CI 的 Android SDK 步骤，后续需补
   `assembleDebug`（无签名）回归，否则 Android 外壳改动在 PR 阶段无自动护栏。

## 7. 归档清单

| 文件 | 入库 | 说明 |
| :--- | :-: | :--- |
| `APK.txt` | ✅ | versionName/versionCode/commit/构建命令/签名指纹 |
| `APK.sha256` | ✅ | APK 校验和 |
| `devices.txt` | ✅ | AVD、SDK/Release、density、分辨率、启动参数 |
| `report.md` | ✅ | 本文件 |
| `screens/01-first-frame.png` | ✅ | 首帧截图 |
| `screens/ui.xml` | ✅ | uiautomator 导出的 UI 树 |
| `logs/logcat-head.txt` | ✅ | 裁剪后的关键 logcat（56 行） |
| `logs/notification-channel.txt` | ✅ | 补充验证 #2 的通道/权限 dumpsys 输出 |
| `app-release.apk` | ❌（`.gitignore` 的 `*.apk`） | 仅本地留档，不入库 |
| 完整 logcat（1422 行） | ❌ | 仅本地 `/tmp/logcat-layer1-full.txt`，不入库 |
| keystore / 口令 | ❌ | 仅本机 `~/.gradle/keys/`，不入库 |

归档约定详见 `docs/qa/README.md` 的「Android 层 1 闸门归档约定」一节。
