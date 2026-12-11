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
