# StowNest Android 外壳（`apps/mobile/android`）

> 关联 issue：[#7 PKG-09 Android 外壳 + 签名 APK + 模拟器层 1 闸门](../../../docs/qa/artifacts/)
> 本目录由 `npx cap add android`（Capacitor 9.1.1）生成，**已入库**，只在此基础上做最小可审改动。

## 1. 版本与工具链（本机实测）

| 项 | 值 | 说明 |
| :--- | :--- | :--- |
| `applicationId` | `com.stownest.app` | 与 `capacitor.config.ts` 的 `appId` 一致 |
| `minSdkVersion` | `29`（Android 10） | 产品基线 |
| `targetSdkVersion` | `35`（Android 15） | 业务运行时行为按 API 35 冻结 |
| `compileSdkVersion` | `37` | **偏离** issue 里写的 35，原因见 §2 |
| AGP / Gradle / JDK | `9.4.1` / `9.8.2` / Microsoft OpenJDK `25.0.1` | Capacitor 9 模板默认值；JDK 25 直接可用 |
| SDK | `%LOCALAPPDATA%\Android\Sdk`（`platforms;android-37.0`、`build-tools;36.0.0`、`platform-tools`） | `adb` 不在 PATH |
| AVD | `Medium_Phone_API_37.0`（API 37 system image） | 唯一 AVD |

### 2. 为什么 `compileSdk = 37`（偏离 issue 要求的 35）

issue 要求 `compileSdk 35 / targetSdk 35 / minSdk 29`。实测把 `compileSdk` 设成 35 时，Capacitor 9 依赖链直接拒绝构建：

```
Dependency 'androidx.core:core:1.19.1' requires libraries and applications that
depend on it to compile against version 36 or later of the Android APIs.
:app is currently compiled against android-35.
（同样的报错还有 androidx.activity:activity:1.13.0、activity-ktx:1.13.0、core-ktx:1.19.1、
  navigationevent-android:1.0.0）
```

即 `compileSdk` 不是产品基线而是**编译期 API 面**：Capacitor 9 / androidx 已要求 ≥ 36。因此：
- `minSdk = 29`、`targetSdk = 35` 按 issue 保留（运行时行为、权限模型以这两个为准）；
- `compileSdk = 37`（本机已装 `platforms;android-37.0`，与 Capacitor 9 生成模板默认值一致）。

`app/build.gradle` 里显式写 `targetSdkVersion rootProject.ext.targetSdkVersion`，否则 AGP 会默认取 `compileSdk`。

> **升级 `targetSdk` 前必须先确认 Capacitor 依赖链的 `compileSdk` 下限。**
> `compileSdk` 不是冻结值，它只为编译期 API 存在，会随 Capacitor / androidx 升级被抬高（上面 1.19.1 的报错就是一次抬高）；
> 真正冻结业务行为的是 `targetSdk`（当前 **35**）。所以往上抬 `targetSdk` 时，先跑一遍
> `./gradlew.bat :app:assembleDebug` 确认依赖链仍接受当前 `compileSdk`，再把 `targetSdk` 的行为变更
> （权限、后台限制、通知）单独过一遍；两件事不要合并成一次改动。

### 3. JDK 工具链

Capacitor 9 的插件模块（`capacitor-android` / `capacitor-camera` / `capacitor-haptics` /
`capacitor-local-notifications`）在各自 `build.gradle` 里声明 `java toolchain = 21`。本机只有
JDK 25（`C:\Program Files\Microsoft\jdk-25.0.1.8-hotspot`）与 Android Studio 自带 JBR（同为 25），
且**不额外下载 JDK**，所以根 `build.gradle` 把子工程 toolchain 统一钉到「当前运行 Gradle 的 JDK」：

```groovy
def localJavaLanguageVersion = JavaLanguageVersion.of(JavaVersion.current().majorVersion.toInteger())
subprojects { subproject ->
    subproject.afterEvaluate {
        def javaExtension = subproject.extensions.findByName('java')
        if (javaExtension != null) javaExtension.toolchain.languageVersion = localJavaLanguageVersion
    }
}
```

Android 字节码的 `source/target` 仍由各模块 `compileOptions` 决定，不会被抬到 25。
团队装上 JDK 21 后删掉该段即可回到上游默认行为。

> **若后续 CI 增加 Android 构建，必须显式钉 JDK 版本**，不要依赖 runner 默认 JDK。
> 上面那段 toolchain 改写取的是「当前运行 Gradle 的 JDK」，runner 默认 JDK 一升级，字节码级别、
> AGP 校验和 `keytool`/`apksigner` 行为就跟着漂，构建结果不可复现。
> 对应 issue **#15**（CI 增加 Android 回归）：`assembleDebug` 断言无签名也能构建 + `aapt dump badging`
> 断言 `sdkVersion=29` / `targetSdkVersion=35`；届时用 `actions/setup-java` 显式指定 `java-version`
> （或在构建前 `java -version` 断言）把 JDK 钉死。

## 4. 构建入口（可复现）

在 `apps/mobile/` 下：

```powershell
# 1) 依赖（首次）
pnpm install

# 2) debug：Web 产物走 .env.android（VITE_API_BASE_URL=http://10.0.2.2:8080/api/v1）+ sync + assemble
pnpm android:assemble:debug

# 3) release：Web 产物走 .env.android-release（占位 https 地址，可用同名环境变量覆盖）+ sync + assembleRelease
pnpm android:assemble:release
```

等价的裸命令（脚本 `scripts/android-build.mjs` 就是这三步）：

```powershell
cd apps/mobile
npx vite build --mode android          # 或 --mode android-release
npx cap sync android
cd android
./gradlew.bat :app:assembleDebug       # 或 :app:assembleRelease
```

产物：
- debug：`apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`
- release：`apps/mobile/android/app/build/outputs/apk/release/app-release.apk`

`android/local.properties`（`sdk.dir=...`）与整个 `app/build/`、`.gradle/`、`assets/public/` 都在
`.gitignore` 里，不入库；SDK 路径也可用环境变量 `ANDROID_HOME` / `ANDROID_SDK_ROOT` 提供。

## 5. 签名（release）

**keystore、口令、`keystore.properties`、`*.apk` 一律不入库**（根 `.gitignore` 已覆盖）。

### 5.1 生成 keystore（一次性）

```powershell
mkdir "$env:USERPROFILE\.gradle\keys" -Force
keytool -genkeypair -v `
  -keystore "$env:USERPROFILE\.gradle\keys\stownest-release.jks" `
  -alias stownest -keyalg RSA -keysize 4096 -validity 10000
```

### 5.2 提供签名配置

`app/build.gradle` 依次读 **Gradle 属性**（`-P` 或 `~/.gradle/gradle.properties`）与**环境变量**：

| 键 | 含义 |
| :--- | :--- |
| `STOWNEST_KEYSTORE_FILE` | keystore 绝对路径 |
| `STOWNEST_KEYSTORE_PASSWORD` | store 口令 |
| `STOWNEST_KEYSTORE_ALIAS` | key alias |
| `STOWNEST_KEYSTORE_ALIAS_PASSWORD` | key 口令 |

`~/.gradle/gradle.properties`（用户级，不入库）：

```properties
STOWNEST_KEYSTORE_FILE=C:/Users/<you>/.gradle/keys/stownest-release.jks
STOWNEST_KEYSTORE_PASSWORD=******
STOWNEST_KEYSTORE_ALIAS=stownest
STOWNEST_KEYSTORE_ALIAS_PASSWORD=******
```

或本进程环境变量（CI 推荐，不落盘）：

```powershell
$env:STOWNEST_KEYSTORE_FILE="C:/Users/<you>/.gradle/keys/stownest-release.jks"
$env:STOWNEST_KEYSTORE_PASSWORD="******"
$env:STOWNEST_KEYSTORE_ALIAS="stownest"
$env:STOWNEST_KEYSTORE_ALIAS_PASSWORD="******"
pnpm android:assemble:release
```

### 5.3 缺签名时 release **显式失败**（绝不静默回落 debug key）

`app/build.gradle` 在 `gradle.taskGraph.whenReady` 里检查：只要本次要执行
`assemble*/bundle*/package*/install*Release`，而四件套缺任意一项，直接 `throw new GradleException`。
实测：

```text
release 构建缺少签名配置，已中止（不会回落 debug key）。缺少: STOWNEST_KEYSTORE_FILE, ... 
BUILD FAILED in 3s
```

`scripts/android-build.mjs` 在调 Gradle 之前做同一断言，给出可操作的指引后退出码 1。

### 5.4 校验签名

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\build-tools\36.0.0\apksigner.bat" verify --print-certs `
  apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

`docs/qa/artifacts/<YYYYMMDD>-<short-sha>/APK.txt` 记录了本次层 1 闸门所用包的指纹。

## 6. 网络与 WebView origin

- **debug**：`.env.android` → `VITE_API_BASE_URL=http://10.0.2.2:8080/api/v1`（`10.0.2.2` 是模拟器访问宿主机
  `localhost` 的固定回环地址），真后端 + 真鉴权。
- **release**：`.env.android-release` 是占位地址 `https://api.stownest.example.com/api/v1`；
  发布时用环境变量覆盖，**无需改文件**（Vite 中进程环境变量优先于 `.env`）：
  `VITE_API_BASE_URL=https://api.example.com/api/v1 pnpm build:android:release`（PowerShell 用 `$env:...`）。
- **WebView origin = `https://localhost`**（`capacitor.config.ts` 的 `server.androidScheme: 'https'`）。
  后端 `SaTokenWebConfig` 的 `stownest.cors.allowed-origin-patterns` **默认值已包含** `https://localhost`
  与 `capacitor://localhost`，因此**无需改后端代码**；若生产环境改过该配置，必须把 `https://localhost`
  留在白名单里（`allowCredentials=true`，不支持 `*`）。
- **明文 HTTP**：`res/xml/network_security_config.xml` 只对 `10.0.2.2` / `localhost` / `127.0.0.1`
  放开 `cleartextTrafficPermitted`，其余域名强制 HTTPS。release 的接口地址必须是 https。

### 6.1 debug-only 混合内容放行（issue #22 / QA-BUG-010）

页面源是 `https://localhost`，debug 的 API 却是 `http://10.0.2.2:8080`。Chromium 的混合内容策略会在渲染进程内
拦掉这种请求（`page.route()` 都拦不到），层 2 原先只能额外架 8443 自签 TLS 反代绕过。现在：

- `capacitor.config.ts` 的 `android.allowMixedContent` 只由 `scripts/android-build.mjs` 按变体注入：
  **debug 注入 `STOWNEST_ANDROID_ALLOW_MIXED_CONTENT=1`，release 主动删除该变量**；默认恒 `false`；
- `cap sync` 之后脚本会断言 `app/src/main/assets/capacitor.config.json`：debug 必须 `true`、release 必须是
  `false`/不存在，否则组包直接失败（先 debug sync 再 `--skip-sync` 组 release 也会被拦）；
- `androidScheme` **保持 `'https'`** 未动（改它会同时改 release 的 origin 与 CORS 白名单）；
- 复核：`unzip -p <apk> assets/capacitor.config.json`；单元测试 `src/__tests__/config/android-mixed-content.spec.ts`。

> 层 2 因此可以直接用 `STOWNEST_DEVICE_API_BASE=http://10.0.2.2:8080/api/v1` 跑（`ensureApiProxy()` 会自动跳过
> 8443 反代）；反代只剩 A8 断网注入还在用。完整证据见 `docs/qa/12-issue22-debug-mixed-content.md`。

## 7. 图标与本地通知

- **Launcher / Adaptive Icon**：Lane D 美术资产（`ic_launcher_background/foreground/monochrome.svg`）
  转成 VectorDrawable，落在 `res/drawable/ic_launcher_*.xml`；`mipmap-anydpi-v26/ic_launcher.xml` 与
  `ic_launcher_round.xml` 组装 `<background>/<foreground>/<monochrome>`（monochrome 供 Android 13+
  主题图标使用，API 26~32 忽略）。模板的 `res/drawable-v24/ic_launcher_foreground.xml` **已删除**，
  否则 `-v24` 会盖掉新前景图。
- **启动图**：`drawable/splash_icon_android12.xml`（Android 12 SplashScreen，`windowSplashScreenAnimatedIcon` +
  `windowSplashScreenBackground`）；API 21~30 继续用 Capacitor 生成的位图 `@drawable/splash`。
- **通知小图标**：`res/drawable/ic_stat_stownest.xml`（纯白剪影，24dp），由 `capacitor.config.ts`
  的 `LocalNotifications.smallIcon: 'ic_stat_stownest'` 引用；`iconColor: '#D46B43'` 为 Lane D 主色。
- **通知通道**：`MainActivity.createReminderChannel()` 建 `stownest_reminders`（「临期提醒」），
  `nativeBridge.scheduleExpiryReminder` 调度时带同一个 `channelId`，每日 **09:00** 用
  `{ on: { hour: 9, minute: 0 }, repeats: true, allowWhileIdle: true }` 重复。
- **权限**（`AndroidManifest.xml`）：
  - `POST_NOTIFICATIONS`：targetSdk 33+ 需运行时授权，`requestPermissions()` 被拒时返回可读中文提示，
    store 用 toast 呈现（「未获得通知权限…」）；
  - `SCHEDULE_EXACT_ALARM`：精确闹钟可被用户在系统设置里关闭，调度异常时返回「系统未允许精确闹钟…」提示；
  - **不声明 `USE_EXACT_ALARM`**：该权限只对闹钟/计时器/日历类应用开放（Google Play 政策限制），
    家居收纳提醒不应滥用。

## 8. WebView 远程调试开关（安全红线）

`app/src/main/java/com/stownest/app/MainActivity.java`：

```java
// SECURITY RED LINE: WebView 远程调试只允许在 debug 构建开启。
// BuildConfig.DEBUG 在 release 构建下恒为 false ...
WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
```

- `release` 恒 `false`（`BuildConfig.DEBUG` 由 `buildFeatures.buildConfig = true` 生成），
  硬编码 `true` 视为不合格；
- 校验：`grep -n "setWebContentsDebuggingEnabled" apps/mobile/android/app/src/main/java/com/stownest/app/MainActivity.java`
- release 包内可用 `adb shell cat /proc/net/unix | grep webview_devtools` 反证（**可商用 release 镜像/真机上**应为空）。
  ⚠️ 实测限制（2026-12-10，issue #22）：在 `ro.debuggable=1` 的 **userdebug AVD** 上，即使 release 包的
  `dumpsys package` 里没有 `DEBUGGABLE` 位，WebView 仍会暴露 `@webview_devtools_remote_<pid>` 且 `/json/version`
  可读。也就是说这条反证在 AVD 上会给出**假阳性**，不能当作「release 没开 devtools」的端侧证明，
  只能证明源码恒 `false`（`BuildConfig.DEBUG`）+ 需要真机/可商用镜像复核。

## 9. 层 1 闸门（模拟器）

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe" -avd Medium_Phone_API_37.0 `
  -no-snapshot-save -gpu swiftshader_indirect -no-boot-anim
& $adb wait-for-device
& $adb shell getprop sys.boot_completed        # 轮询到 1（≤180s）
& $adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk
& $adb shell am start -n com.stownest.app/.MainActivity
Start-Sleep -Seconds 5
& $adb logcat -d > logs/logcat-full.txt        # 断言无 FATAL EXCEPTION / chromium: ERROR
& $adb exec-out screencap -p > screens/01-first-frame.png
& $adb shell uiautomator dump /sdcard/ui.xml; & $adb pull /sdcard/ui.xml screens/ui.xml
& $adb -s emulator-5554 emu kill
```

最近一次结果与归档：见 `docs/qa/artifacts/`（归档约定在 `docs/qa/README.md`）。

## 10. 返回键守卫（原生 ↔ JS 契约）：两条**不要当 bug 修**的既定口径

> 关联：缺陷 D1（P1 数据丢失，`issue #41 §6.2 R4`）、PR #54、验收文档
> `docs/qa/18-b-group-keyboard-and-safe-area.md` §9（修法与端侧复验）与 §10（item 81 收尾固化）。
> 本节内容是 **PO 已认可的口径**。后续任何人（含 AI）读代码时若觉得「这里怪」，先读本节再决定要不要动手。

`MainActivity.installBackGuard()`（在 `onCreate()` 里调用）注册一个**常驻**的
`OnBackPressedCallback`（`getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true))`）。
每次硬件返回键都由它在 `evaluateJavascript` 里**同步**问前端 `window.__stownestCanLeave()`；
返回 `false` 时再调 `window.__stownestRequestClose()`，让前端走既有的 `requestCloseActiveEditSession()`
弹「放弃修改？」。JS 侧实现在 `apps/mobile/src/services/backGuard.ts`，由 `apps/mobile/src/main.ts`
一行 `installBackGuard()` 接入。

### 10.1 `__stownestCanLeave` / `__stownestRequestClose` **没有** DEV 门控，这是故意的

- 这两个全局函数是**原生契约**，不是 E2E 探针：`MainActivity` 的常驻 `OnBackPressedCallback` 用
  `evaluateJavascript` **直接调用**它们，所以**生产包里必须存在**——页面需要能被原生随时调用，
  而「原生随时可能按返回键」这件事在生产包里同样成立。
- 因此 `installBackGuard()` 在 `main.ts` 里**不加** `import.meta.env.DEV` 判断，也**不**放进
  `apps/mobile/src/dev/e2eStateOverrides.ts`。把它们挪进 DEV 门控 / E2E 覆盖模块，生产包里就会退化成
  「契约缺失」（`js-contract-missing`），返回键永远既不 finish 也不弹确认，等于把 D1 重开一遍。
- 函数名刻意**不含** `guard:prod-probes` 禁的 `__stownet` 子串（`__stownest...` 与 `__stownet...` 不是同一个串），
  所以 `pnpm guard:prod-probes`（`apps/mobile/scripts/guard-prod-bundle-probes.mjs`）的五条红线关键字里
  `__stownet` / `__stowTest` / `e2eStateOverrides` 仍 **0 命中**，守卫通过。改函数名时先确认不会撞上该子串。
- 复核方式：

```powershell
cd apps/mobile
pnpm build
node scripts/guard-prod-bundle-probes.mjs   # 等价 pnpm guard:prod-probes
# 期望：__stownet → 0 命中 ✓；__stowTest / e2eStateOverrides → 0 命中 ✓
```

> **结论：不要把它们挪进 DEV 门控或 `dev/e2eStateOverrides.ts`。**

### 10.2 「不 finish」是设计取舍，不是卡顿

三条失败路径——**JS 契约未就绪（回调给 `null`）/ 300ms 超时（`BACK_GUARD_JS_TIMEOUT_MS = 300L`）/
`evaluateJavascript` 抛异常**——一律**不** finish Activity。这是刻意的方向选择：
**「宁可让用户多按一次，不可静默丢数据」**。D1 的定性是 P1 数据丢失，多按一次只是体验噪声；
静默丢弃未保存内容是不可接受的结果。所以看到「按返回键没退出去」时，先按 §10.2 的日志确认是
`can-leave=false`（正常，前端在弹确认）还是 `js-unavailable`（异常，但保守方向正确），**不要**把
「不 finish」直接当 bug 改成「超时就 finish」。

logcat tag `StownestBackGuard`（`private static final String TAG = "StownestBackGuard"`）下的三类行：

| 类别 | 原文（`[back-guard] ...`） | 级别 | 行为 |
| :--- | :--- | :--- | :--- |
| 放行 | `can-leave=true -> finish` | `Log.i` | 前端判定当前无脏位、无浮层 → `setEnabled(false)` + `finish()` |
| 交前端确认 | `can-leave=false -> ask front-end to confirm` | `Log.i` | **不** finish，紧接着 `evaluateJavascript` 调 `__stownestRequestClose()` 弹「放弃修改？」 |
| 保守不放行（三类失败路径） | `js-unavailable (timeout 300ms) -> keep app alive`、`js-unavailable (<异常>) -> keep app alive`、`js-contract-missing -> keep app alive` | `Log.w` | **不** finish，App 存活（`js-contract-missing` = JS 契约没装上） |
| 例外（不是失败路径） | `webview-null -> finish` | `Log.w` | WebView 还没起来 → 直接 `leave()`；没有页面就谈不上「未保存内容」 |

#### 排查：贴命令就能查

`adb` 不在 PATH，用绝对路径（下面的 `$adb` 是 PowerShell 写法；bash / CI 直接用 `adb`）：

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"

# 0) 先确认设备在线：必须看到 "<serial>  device"（例：emulator-5554  device）
& $adb devices

# 1) 只看守卫（前台跟随，Ctrl+C 结束）
& $adb logcat -s StownestBackGuard

# 2) 带上下文抓取：守卫行 + 崩溃栈，取最近 200 行（复现一次后退出来看）
& $adb logcat -s StownestBackGuard:* AndroidRuntime:E | tail -n 200

# 3) 事后回看（不跟随）：把已发生的守卫行倒出来
& $adb logcat -d -s StownestBackGuard | tail -n 100
```

#### 现象 → 该看哪一行 → 说明什么

| 现象 | 该看的日志行 | 说明什么 |
| :--- | :--- | :--- |
| 按返回键 App 直接退出 | `can-leave=true -> finish` | 前端判定「无脏位、无浮层」，放行正确。**这不是 bug 的判据**：退出前必须有这一行；看到它再退出就是设计行为，退出去却没这行才说明有别的 finish 路径绕过守卫（那时才需要查） |
| 按返回键**没反应、也不弹框** | `js-unavailable (timeout 300ms) -> keep app alive` / `js-unavailable (<异常>) -> keep app alive` / `js-contract-missing -> keep app alive` | 三条失败路径，App **刻意不退出**。**这不是 bug 的判据**：`js-unavailable (timeout 300ms)` 说明 JS 判定没在 300ms 内返回，App 宁可让用户多按一次也不静默丢数据；排查方向是 **JS 主线程是否被长任务堵住 / WebView 是否还没装配契约**，不要去改 finish 逻辑。`js-contract-missing` = 回调给 `null`（契约没装上），查 `main.ts` 是否执行到 `installBackGuard()`、全局函数是否被 DEV 门控或 `dev/e2eStateOverrides.ts` 挪走（见 §10.1） |
| 按返回键弹了「放弃修改？」 | `can-leave=false -> ask front-end to confirm` | 前端判定有脏位或浮层 → 交给前端确认，App 存活。**这不是 bug 的判据**：弹确认正是 D1 的修法本体（「宁可多按一次，不静默丢数据」） |
| 返回键直接放行、没弹框、页面像「还没加载」 | `webview-null -> finish` | WebView 还没起来（`getBridge()`/`getWebView()` 为 null）→ 按原行为 `leave()`。**这不是 bug 的判据**：没有页面就谈不上「未保存内容」，这是唯一的「非 `true` 也 finish」分支 |

判读口诀：**有 `can-leave=true` 才该退出；`can-leave=false` 弹确认是正常；`js-*` 与 `webview-null` 都是刻意分支，先查前端/装配，别改 native 的 finish 逻辑。**

> 实测范围（本机记录）：上面三条命令在 `emulator-5554`（Android 16，`com.stownest.app` 在跑）上跑通、
> 语法与过滤生效，但该次未触发返回键，故输出为空；表里的**日志行原文**取自 PR #54 的端侧实跑记录
> （`docs/qa/18-b-group-keyboard-and-safe-area.md` §9.2 的 logcat 引用）与 `MainActivity` 源码字面量。
> 在没有设备 / 没有 `adb` 的机器上，这几条命令**未实测**，按「来源 = 端侧 spec + 源码字面量」引用，不要当成已验证。

### 10.3 已记 backlog：`value.contains("true")` 的文本匹配（**本次不改**）

`MainActivity.installBackGuard()` 的放行判定是 `if (value != null && value.contains("true"))`，
依赖 `evaluateJavascript` 回调给的是 **JSON 文本**、且「文本里出现 `true`」就等于「允许放行」。
这是**技术债**：当前契约只回一个 boolean，形状稳定，所以可接受；但**返回结构一变就误判**——
例如将来回调改成 `{"canLeave":"false","note":"contains true"}`，`contains("true")` 会判成放行，直接丢数据。

将来改它时**必须连带一条「返回结构变更」契约测试**，不能只换解析代码；这条测试至少要钉住下面这张判定表
（原生侧解析函数对这四种输入的行为）：

| `evaluateJavascript` 回调输入 | 期望行为 | 期望日志 |
| :--- | :--- | :--- |
| `true`（JSON 文本 `"true"`） | 放行：`setEnabled(false)` + `finish()` | `can-leave=true -> finish` |
| `false`（JSON 文本 `"false"`） | **不** finish，调 `window.__stownestRequestClose()` | `can-leave=false -> ask front-end to confirm` |
| `null`（`"null"` / 无返回 / 契约未装） | **不** finish（保守，方向同上） | `js-contract-missing -> keep app alive` |
| 抛异常（`evaluateJavascript` throw）或 300ms 超时 | **不** finish（保守） | `js-unavailable (...) -> keep app alive` |

没有这张表，修法本身就会变成新的脆弱点（只是把一种误判形状换成另一种）。
**本次不做，已记 backlog。**
