# PKG-09 端侧独立复验报告（Android 外壳 + 签名 APK 层 1 闸门 + APK 留档）

- **复验基线**：`master` @ `839905b`（`Merge pull request #12 from asahouse/asahouse/stage3-pkg-09-android`）
- **被测二进制**：`artifacts/pkg09/app-release.apk`（原始二进制，**非重建**），4,233,485 bytes
- **被审归档**：`docs/qa/artifacts/20261210-e931c0b/`（8 个入库文件）
- **复验执行**：QA worker（独立 worktree / 独立 AVD 冷启动 / 独立截图与 logcat）
- **复验时间**：2026-12-10 17:17Z ~ 17:25Z（设备本地 09:17~09:25）
- **QA 证据目录**：`docs/qa/artifacts/20261210-839905b/`
- **是否改用开发方结论**：否。3.1~3.7 全部命令自跑，截图/UI 树/logcat 全部自采；开发方 `01-first-frame.png` **未打开、未比对**（任务要求）。

---

## 0. 结论（给 PO）

### 判定：**Go**（阻断项 0；附 3 项非阻断整改，其中 1 项必须在下次闸门前完成）

| 维度 | 判定 | 一句话 |
| :--- | :-: | :--- |
| 二进制完整性（3.1） | **PASS** | 自算 SHA-256 与归档逐字节一致；签名 `CN=StowNest QA` |
| 装包与元数据（3.2） | **PASS** | versionName/versionCode/minSdk/targetSdk/package 与 `APK.txt` 全一致 |
| 层 1 闸门复跑（3.3） | **PASS**（口径需收严） | FATAL=0、E/AndroidRuntime=0、首帧正常；但 `E chromium` 实为 **1** 条良性行，开发方口径漏检 |
| 清数据二次冷启动（3.4） | **PASS** | 两项致命计数与 chromium 严格口径全 0，首屏仍正常 |
| release 无远程调试（3.5） | **PASS** | devtools socket=0；CDP 反向证明失败；源码由 `BuildConfig.DEBUG` 硬门控；缺签名 `GradleException` 中止 |
| APK 留档完整性（3.6） | **PASS**（审计口径与事实不符） | 8 文件齐、无 APK 入库、ignore 全命中；但 `.gitignore` 是**新增 5 行且与 apk/keystore 无关**（那 4 条是基线自带） |
| 通知通道与权限（3.7） | **PASS** | channel importance=3 与代码一致；`USE_EXACT_ALARM` 未声明；09:00 逻辑在源码**与出货 bundle 内**均确认 |
| `android/README.md` 偏离（3.8） | **PASS** | 四条 PO 追问项**全部有原文**（逐条引用见 §3.8） |
| PR #12 复跑命令可执行性（3.9） | **NEEDS-FIX** | **不能原样照抄**：3 处硬缺陷（含 1 处会造成「假绿」），最小修正见 §3.9 |
| VIEWER 只读态（3.10） | **无法验证** | 无后端，release 包停在降级面板，VIEWER 不可达；外壳在竖屏/宽屏均未见异常 |

> **为什么仍然是 Go**：阻断项（安全红线、二进制不可信、装包失败、首屏不可渲染、留档泄漏密钥）**一条都没有触发**。3.9 与 3.3 的问题都在**复跑脚本与验收口径**上，不在产品产物上；仓库里没有错误的产品代码需要返工。
>
> **但 3.9 必须在下次闸门前修掉**，因为它现在会给出**假绿**：`install` 失败后脚本继续跑，拿设备上**旧的安装实例**去做闸门断言并输出 0。

---

## 1. 复验环境

| 项 | 值 |
| :--- | :--- |
| SDK | `C:\Users\Benjamin\AppData\Local\Android\Sdk`（`adb` 不在 PATH，用全路径） |
| adb | `Android Debug Bridge version 1.0.41 / 37.0.3-16887417` |
| build-tools | `36.0.0`（`apksigner` / `aapt2`） |
| AVD | `Medium_Phone_API_37.0`（`emulator -list-avds` 唯一） |
| 系统镜像 | API 37 / `ro.build.version.sdk=37` / `sdk_gphone64_x86_64` |
| 屏幕 | `wm size` → `Physical size: 1080x2400`；`wm density` → `420` |
| 冷启动参数 | `-no-snapshot-save -gpu swiftshader_indirect -no-boot-anim` |
| 开机耗时 | `adb wait-for-device` + 轮询，**约 20 秒**（第 2 轮轮询命中，远低于 180s 上限） |

---

## 2. 逐项复验

### 3.1 二进制与哈希

#### 3.1.1 先自己算，再比对（顺序不可逆）

```
$ sha256sum app-release.apk
e623f4d7e41da342417f3a6a0dcf366824c4c128364889714052cc4cbd9e9d4f *C:/.../artifacts/pkg09/app-release.apk

$ Get-FileHash -Algorithm SHA256 app-release.apk     # PowerShell 交叉校验
e623f4d7e41da342417f3a6a0dcf366824c4c128364889714052cc4cbd9e9d4f

$ stat -c %s app-release.apk
4233485

--- 以上为「先算」，以下才是「比对」---
$ cat docs/qa/artifacts/20261210-e931c0b/APK.sha256
e623f4d7e41da342417f3a6a0dcf366824c4c128364889714052cc4cbd9e9d4f  app-release.apk
```

| 校验 | QA 实测 | 归档记录 | 判定 |
| :--- | :--- | :--- | :-: |
| SHA-256 | `e623f4d7…9d4f` | `e623f4d7…9d4f` | **MATCH** |
| 字节数 | `4233485` | `4,233,485`（`APK.txt`） | **MATCH** |

证据：`docs/qa/artifacts/20261210-839905b/APK.sha256.qa.txt`

#### 3.1.2 `APK.txt` 逐项读出（供 3.2 对照）

| 字段 | `APK.txt` 记录 |
| :--- | :--- |
| package | `com.stownest.app` |
| versionName | `0.1.0` |
| versionCode | `1` |
| minSdkVersion | `29` |
| targetSdkVersion | `35` |
| compileSdkVersion | `37` |
| 分支 | `asahouse/stage3-pkg-09-android` |
| 提交 | `e931c0b`（feat(android): daily 09:00 reminder channel and POST_NOTIFICATIONS handling） |
| 构建命令 | `node scripts/android-build.mjs --variant release`（等价 `vite build --mode android-release && npx cap sync android && cd android && ./gradlew.bat :app:clean :app:assembleRelease`） |
| SHA-256 | `e623f4d7…9d4f` |
| keystore | `C:/Users/Benjamin/.gradle/keys/stownest-release.jks`（不入库，口令仅环境变量） |

#### 3.1.3 签名信息

```
$ apksigner verify --print-certs app-release.apk
Signer #1 certificate DN: CN=StowNest QA, OU=QA, O=StowNest, L=Shanghai, ST=Shanghai, C=CN
Signer #1 certificate SHA-256 digest: e3c1d0f8aee9829b4ae99fc8970ebbe806e4054ccb9873c880d1cbd620907cd0
Signer #1 certificate SHA-1 digest: 2d3423c07d1a727377f0247b9635fd510095bb24
Signer #1 certificate MD5 digest: 502af7a61891072240496d31b21b83d5

$ apksigner verify --verbose app-release.apk
Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): false
Verified using v3.1 scheme (APK Signature Scheme v3.1): false
Verified using v4 scheme (APK Signature Scheme v4): false
Number of signers: 1
```

| 项 | 期望 | 实测 | 判定 |
| :--- | :--- | :--- | :-: |
| 证书 DN | `CN=StowNest QA` | `CN=StowNest QA, OU=QA, O=StowNest, …` | **PASS** |
| 证书 SHA-256 | 与 `APK.txt` 一致 | `e3c1d0f8…907cd0` 一致 | **PASS** |
| v1 (JAR) | — | `false` | 见下注 |
| v2 | `true` | `true` | **PASS** |
| v3 / v3.1 | 期望 `true` | **`false`** | **非阻断偏差** |
| v4 | — | `false` | 无关（需 `.idsig` 旁挂文件） |

**关于 v1/v3 = false（非阻断，但建议整改）**
- `v1=false` 是**正常**的：`minSdk 29 ≥ 24`，AGP 按惯例跳过 JAR 签名，不影响 29+ 安装。
- `v3=false` 值得记录：v3 scheme 提供**密钥轮换（rotation）**能力。当前只有 v2，意味着未来若需更换签名密钥，无法用 v3 lineage 平滑轮换，只能换包名/要求用户重装。建议在 `signingConfigs.release` 显式打开 `enableV3Signing true`（不改任何产品逻辑，只是签名能力）。**不阻断本次合入。**

证据：`logs/apksigner-verify.txt`

---

### 3.2 装包与元数据对照

```
$ adb install -r app-release.apk
Performing Streamed Install
Success

$ adb shell pm list packages | grep stownest
package:com.stownest.app

$ adb shell dumpsys package com.stownest.app | grep -E 'versionName|versionCode|firstInstallTime'
    versionCode=1 minSdk=29 targetSdk=35
    versionName=0.1.0
    lastUpdateTime=2026-12-10 09:20:25
      firstInstallTime=2026-12-10 08:18:11

$ adb shell cmd package resolve-activity --brief com.stownest.app
com.stownest.app/.MainActivity
```

| 字段 | `APK.txt` | 设备实测 | 判定 |
| :--- | :--- | :--- | :-: |
| package | `com.stownest.app` | `com.stownest.app` | **MATCH** |
| versionName | `0.1.0` | `0.1.0` | **MATCH** |
| versionCode | `1` | `1` | **MATCH** |
| minSdk | `29` | `29` | **MATCH** |
| targetSdk | `35` | `35` | **MATCH** |
| compileSdk | `37` | `37`（`aapt2 dump badging`） | **MATCH** |
| Activity | `.MainActivity` | `com.stownest.app/.MainActivity`（`resolve-activity` 查实） | **MATCH** |

**观察（非阻断）**：`firstInstallTime=08:18:11` 早于本次 `install`（`lastUpdateTime=09:20:25`），说明该 AVD 上**已有开发方 08:18 的安装实例**，本次走的是 update 路径而非全新安装。为消除「残留数据影响闸门」的可能，§3.4 用 `pm clear` + 二次冷启动覆盖干净态，§3.9 RUN B 前又 `emu kill` 重开模拟器重装一次，两次结论一致。

证据：`logs/device-metadata.txt`、`logs/aapt2-badging.txt`

---

### 3.3 层 1 闸门独立重跑（第一遍）

```
$ adb logcat -c
$ adb shell am start -W -n com.stownest.app/.MainActivity
Starting: Intent { cmp=com.stownest.app/.MainActivity }
Status: ok
LaunchState: COLD
Activity: com.stownest.app/.MainActivity
TotalTime: 1197
WaitTime: 1206
Complete
# 停留 9 秒后
$ adb logcat -d > logs/pass1-logcat.txt        # 1215 行
```

| # | 断言 | 命令 | 实测 | 判定 |
| :-: | :--- | :--- | :--- | :-: |
| 1 | `FATAL EXCEPTION` | `grep -c 'FATAL EXCEPTION'` | **0** | **PASS** |
| 2 | `E/AndroidRuntime` | `grep -c 'E/AndroidRuntime'` | **0** | **PASS** |
| 3 | `chromium: ERROR`（开发方口径，字面串） | `grep -c 'chromium: ERROR'` | **0** | PASS（但口径不足，见下） |
| 4 | `chromium` 的 **E 级 tag**（严格口径） | `grep -c 'E chromium'` | **1** | **命中 1 条良性行** |
| 5 | 启动状态 | `am start -W` | `LaunchState: COLD`，`TotalTime 1197ms` | **PASS** |

#### 关于第 4 项那个「1」（这是本次复验最重要的方法论发现）

```
12-10 09:20:35.029  3369  3394 E chromium: [1210/092035.027198:ERROR:android_webview/browser/
                     variations/variations_seed_loader.cc:39] Seed missing signature.
```

- 这是 **WebView 自身的 variations seed 校验**日志：模拟器镜像里没有服务端签名的 seed 文件，WebView 打一条 `ERROR: Seed missing signature` 后**继续正常加载页面**。与本应用代码无关，真机/Play 版 WebView 一般不会出现，属于环境噪音。
- **但它暴露了验收口径的漏洞**：开发方闸门第 4 步用的是 `grep -c "chromium: ERROR"`（字面串，要求 `chromium` 冒号后紧跟空格和 `ERROR`）。而 chromium 的实际日志格式是 **级别在 tag 前面**（`E chromium: [...ERROR:...]`），所以这条字面串匹配**永远抓不到 E 级 chromium 错误**——它只能抓到 `I chromium: ...` 里带 `ERROR:` 字样的情况。
- 后果：**开发方报告里「`chromium: ERROR` = 0」是真的，但这个命令对「chromium 报错」没有检出能力**。本次若不是我改用 `grep -c 'E chromium'`，这条永远看不见。
- **判定：层 1 通过（首帧正常渲染，无致命异常），但闸门口径必须收严**，否则将来真出现 `E chromium` 页面加载错误也会被判 0。最小修法见 §5 整改项 R2。

#### 首屏截图（QA 自采，未看开发方那张）

```
$ adb exec-out screencap -p > screens/pass1-first-frame.png
# 84,245 bytes / 1080x2400（wm size: Physical size: 1080x2400）
```

QA 目视：整屏渲染完整——暖色点阵背景 + 「屋企 3D」品牌首屏 + 居中降级卡片「暂时无法连接服务端 / 无法连接服务端：Failed to fetch / ↻ 重试连接」。**无白屏、无缺块、无布局塌陷。** 这是 release 包指向占位 API、本轮未起后端时的**预期**降级面板。

#### UI 树（首屏关键元素）

```
$ adb shell uiautomator dump /sdcard/ui.xml      # 8,073 bytes
```

| 元素文本 | class | bounds |
| :--- | :--- | :--- |
| `屋企 3D 收纳 — 日式极简暖木空间` | `android.webkit.WebView` | `[0,0][1080,2400]` |
| `屋企 3D` | `android.widget.TextView` | `[414,1118][664,1207]` |
| `进入我的屋企` | `android.widget.Button` | `[343,1422][735,1522]` |
| `主卧 · 客厅 · 厨房 · 已同步 3 位家庭成员` | `android.widget.TextView` | `[275,1551][803,1593]` |
| `暂时无法连接服务端` | `android.widget.TextView` | `[115,1128][963,1194]` |
| `重试连接` | `android.widget.Button` | `[115,1299][963,1417]` |

**可判定选择器（≥1 条已满足，实际给出 3 条）**：
1. `android.webkit.WebView` 节点存在且 bounds = `[0,0][1080,2400]`（证 WebView 真的渲染并占满屏，而非空白壳）；
2. 文本 `进入我的屋企` 存在（Button，可点击）；
3. 文本 `屋企 3D` 存在。

> 这也反证了开发方那份 `ui.xml` 的判定思路是对的：WebView 若未渲染，a11y 树里不会出现这些 DOM 派生的 TextView/Button。

证据：`screens/pass1-first-frame.png`、`screens/pass1-ui.xml`、`logs/pass1-logcat.txt`

---

### 3.4 清数据重装后冷启动（第二遍）

```
$ adb shell pm clear com.stownest.app
Success
$ adb logcat -c
$ adb shell am start -W -n com.stownest.app/.MainActivity
Status: ok
LaunchState: COLD
TotalTime: 903
$ adb logcat -d > logs/pass2-logcat.txt        # 429 行
```

| 断言 | 第一遍 | 第二遍（清数据后） | 判定 |
| :--- | :-: | :-: | :-: |
| `FATAL EXCEPTION` | **0** | **0** | **PASS** |
| `E/AndroidRuntime` | **0** | **0** | **PASS** |
| `E chromium`（严格口径） | 1（variations seed，良性） | **0** | **PASS** |
| `chromium: ERROR`（开发方口径） | 0 | 0 | PASS |
| 启动 | COLD 1197ms | COLD 903ms | **PASS** |
| 首屏 | 正常（降级卡片） | 正常（降级卡片） | **PASS** |

第二遍首屏：`screens/pass2-first-frame.png`（83,555 bytes，1080x2400），UI 树 `screens/pass2-ui.xml`（8,073 bytes）文本节点与第一遍**完全一致**。

> 有意思的是第二遍 `E chromium` = 0，进一步说明那条 `Seed missing signature` 是**首次启动**才有的 seed 拉取尝试，属噪声。

**⚠️ 采集中发现的一个闸门稳定性问题（非阻断，但影响判读）**：第二遍**第一次** `uiautomator dump`（t+9s）拿到的是 **2,640 bytes 的空树**（只有壳，没有 WebView 内容），t+12s 再 dump 才是 8,073 bytes 的完整树。也就是说 **WebView 可访问性树就绪时间不确定**，PR #12 命令块里固定 `sleep 5` 再 dump，有概率拿到空树。空树若只按「文件存在」判就会**假绿**；按开发方自己的判定口径（「UI 树应含『进入我的屋企』等节点，若为空说明 WebView 未渲染」）则会**假红**。整改项 R3。

证据：`screens/pass2-first-frame.png`、`screens/pass2-ui.xml`、`logs/pass2-logcat.txt`

---

### 3.5 release 包无远程调试（**硬门禁**）

#### 正向：devtools socket 计数

```
$ adb shell cat /proc/net/unix | grep -ci webview_devtools
0
$ adb shell cat /proc/net/unix | grep -ci devtools
0
# 共检查 425 个 unix socket，无一匹配
```

#### 反向：CDP attach 必须失败

```
$ adb forward tcp:9222 localabstract:webview_devtools_remote
9222                                    # forward 注册成功（local 端口注册是惰性的）

$ curl -sv -m 6 http://127.0.0.1:9222/json/version
* Established connection to 127.0.0.1 (127.0.0.1 port 9222)
> GET /json/version HTTP/1.1
* Request completely sent off
* Empty reply from server                  # ← 设备侧 abstract socket 不存在
* shutting down connection #0
--- curl exit: 52 ---

$ curl -sv -m 6 http://127.0.0.1:9222/json/list
* Empty reply from server
# curl exit 52（原本应返回 DevTools 的 target 列表 JSON）
```

> 说明：`adb forward` 返回 0 只代表**本地端口注册成功**，它只在有数据时才去连设备侧 abstract socket。真正的失败体现在 curl：`exit 52 = Empty reply from server` —— 设备上没有 `webview_devtools_remote_*` socket 可连，CDP 握手拿不到任何响应。三处（9222 通用名 / 9223 pid 后缀名 / `/json/list`）**全部失败**。
> 采集后已 `adb forward --remove-all`，`forward --list` 为空。

#### 源码交叉核对

| 断言 | 位置 | 原文 | 判定 |
| :--- | :--- | :--- | :-: |
| 调试开关由 `BuildConfig.DEBUG` 决定 | `apps/mobile/android/app/src/main/java/com/stownest/app/MainActivity.java:22` | `WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);` | **PASS** |
| `buildConfig` 特性已开启 | `apps/mobile/android/app/build.gradle:74-77` | `buildFeatures { buildConfig = true }` | **PASS** |
| release 下 `BuildConfig.DEBUG=false` | AGP 语义（`BuildConfig.DEBUG` 由当前构建类型决定，`release` 恒 `false`） | 无硬编码 `true`；红线注释钉在 `MainActivity.java:18-21` | **PASS** |

`MainActivity.java:18-21` 的红线注释原文：
```java
// SECURITY RED LINE: WebView 远程调试只允许在 debug 构建开启。
// BuildConfig.DEBUG 在 release 构建下恒为 false，因此 chrome://inspect / adb devtools socket
// 永远不会对生产包暴露（开启即等于把用户 WebView 里的会话与页面任人调试）。
// 禁止改成硬编码 true —— 该断言由 docs/qa/artifacts 的层 1 闸门与本行注释共同守护。
```

运行期实证闭环：`BuildConfig.DEBUG=false` → `setWebContentsDebuggingEnabled(false)` → 设备无 devtools abstract socket（计数 0）→ CDP 空响应。**四段一致，安全红线成立。**

#### 缺签名是否中止（不回落 debug key）

| 断言 | 位置 | 原文 | 判定 |
| :--- | :--- | :--- | :-: |
| 缺键时抛 `GradleException` | `apps/mobile/android/app/build.gradle:40-45` | `throw new GradleException("release 构建缺少签名配置，已中止（不会回落 debug key）。缺少: ${missingSigningKeys.join(', ')}。" …)` | **PASS** |
| 守卫挂在打包任务图就绪时 | `build.gradle:32` | `gradle.taskGraph.whenReady { graph -> … }` | **PASS** |
| 只对 release 打包类任务生效 | `build.gradle:33-38` | 任务名含 `release` 且以 `assemble/bundle/package/install` 开头 | **PASS** |
| 无签名时**不配置** release signingConfig | `build.gradle:78-96` | `signingConfigs { if (hasReleaseSigning) { release { … } } }`；`release { if (hasReleaseSigning) { signingConfig signingConfigs.release } }` | **PASS** |

结论：**无签名 → 打包任务在 taskGraph 阶段直接中止，且 `signingConfig` 根本没被赋给 release 变体，结构上不存在回落到 debug key 的路径。** 逻辑成立（本次未实际跑无签名构建，属静态核实；任务允许「不必真跑 release 变体」）。

证据：`logs/pass1-proc-net-unix.txt`、`logs/cdp-negative-proof.txt`

---

### 3.6 APK 留档完整性审计

#### 6-1 归档 8 文件齐

```
$ git ls-files docs/qa/artifacts/20261210-e931c0b
docs/qa/artifacts/20261210-e931c0b/APK.sha256
docs/qa/artifacts/20261210-e931c0b/APK.txt
docs/qa/artifacts/20261210-e931c0b/devices.txt
docs/qa/artifacts/20261210-e931c0b/logs/logcat-head.txt
docs/qa/artifacts/20261210-e931c0b/logs/notification-channel.txt
docs/qa/artifacts/20261210-e931c0b/report.md
docs/qa/artifacts/20261210-e931c0b/screens/01-first-frame.png
docs/qa/artifacts/20261210-e931c0b/screens/ui.xml
$ git ls-files docs/qa/artifacts/20261210-e931c0b | wc -l
8
```

8/8 齐，与任务清单逐名一致 → **PASS**

#### 6-2 APK 未入库 + ignore 命中

```
$ git ls-files docs/qa/artifacts/20261210-e931c0b | grep -i '\.apk$'
(空，exit 1)                              → PASS

$ git check-ignore -v app-release.apk
.gitignore:47:*.apk	app-release.apk
$ git check-ignore -v android/app/app-release.apk
.gitignore:47:*.apk	android/app/app-release.apk
$ git check-ignore -v stownest-release.jks
.gitignore:21:*.jks	stownest-release.jks
$ git check-ignore -v android/keystore.properties
.gitignore:26:keystore.properties	android/keystore.properties
```

另：`git log --all -- 'docs/qa/artifacts/20261210-e931c0b/app-release.apk'` **为空**，说明 APK 历史上从未进过 git（不是「提交后又删掉」）。→ **PASS**

#### 6-3 `.gitignore` 相对 master 基线的 diff —— **审计口径与事实不符，须更正**

任务书要求「只新增 4 行且包含 `*.apk`/`*.keystore`/`*.jks`/`keystore.properties`」。实测：

```
$ git diff bdf47ef..839905b -- .gitignore
diff --git a/.gitignore b/.gitignore
index 34cfdbd..bcfb494 100644
--- a/.gitignore
+++ b/.gitignore
@@ -15,6 +15,8 @@ desktop.ini
 !apps/mobile/.env.development
 !apps/mobile/.env.staging
 !apps/mobile/.env.production
+!apps/mobile/.env.android
+!apps/mobile/.env.android-release
 *.keystore
 *.jks
 *.p12
@@ -51,6 +53,9 @@ apps/server/**/target/
 apps/server/target/
 *.log
 logs/
+# Android 层 1 闸门证据：logs/ 里的「裁剪后片段」要入库（完整 logcat 仍不入库）
+!docs/qa/artifacts/**/logs/
+!docs/qa/artifacts/**/logs/**
 *.hprof
 hs_err_pid*
 replay_pid*
```

| 事实 | 值 |
| :--- | :--- |
| 新增行数 | **5 行**（任务书说 4 行） |
| 新增内容 | 2 行 `.env` 例外 + 3 行归档 `logs/` 入库例外 |
| 是否新增了 `*.apk`/`*.keystore`/`*.jks`/`keystore.properties` | **否，一条都没新增** |

**那 4 条规则在 PR 之前就已存在**（PR 基点 `bdf47ef` 的 `.gitignore`）：

```
$ git show bdf47ef:.gitignore | grep -n 'apk\|keystore\|jks\|keystore.properties\|local.properties'
18:*.keystore
19:*.jks
24:keystore.properties
25:local.properties
41:apps/mobile/android/local.properties
45:*.apk
```

判定：
- **「APK 不入库、密钥不入库」这个实质要求 → 满足（PASS）**，靠的是基线既有规则；
- **「PR #12 新增 4 行含这 4 条规则」这个审计断言 → 不成立**。PR #12 描述里开发方自己也写了「`*.apk`/`*.keystore`/`*.jks`/`keystore.properties` 规则**原样未动**」——即开发方从未声称新增过它们。
- 结论：**这是一处任务书（审计口径）与仓库事实不符，不是开发方缺陷**。建议更正审计口径为「`.gitignore` 相对基线新增 5 行均为 `.env` 例外与归档 `logs/` 例外；apk/keystore 忽略规则沿用基线」。
- 风险提示：PR 新增的 `!docs/qa/artifacts/**/logs/` 是**放宽** ignore（让归档 logs 入库），本身合理（已核查 `docs/qa/artifacts/**` 不在任何测试扫描路径内），但这类「负向规则」日后若被复制到别的目录，可能意外放开 apk/keystore，建议在 `docs/qa/README.md` 里注明该例外的边界。

#### 6-4 无密钥/口令泄漏

```
$ git grep -I -i 'storePassword\|keyPassword' -- docs/qa android
(空，exit 1)                              → PASS
```

更宽的 `keystore|.jks` 检索只命中 `APK.txt` 的**路径与占位符**，无真实口令：

```
docs/qa/artifacts/20261210-e931c0b/APK.txt:18:export STOWNEST_KEYSTORE_PASSWORD="<local only>"
docs/qa/artifacts/20261210-e931c0b/APK.txt:20:export STOWNEST_KEYSTORE_ALIAS_PASSWORD="<local only>"
docs/qa/artifacts/20261210-e931c0b/APK.txt:34:C:/Users/Benjamin/.gradle/keys/stownest-release.jks（alias=stownest, RSA 4096, validity 10000 天）
```

| 检查 | 结果 | 判定 |
| :--- | :--- | :-: |
| `storePassword` / `keyPassword` 明文 | 无 | **PASS** |
| keystore 二进制（`.jks`/`.keystore`）入库 | 无 | **PASS** |
| 口令 | 只有 `<local only>` 占位符 | **PASS** |
| `local.properties` 入库 | 无（`.gitignore:27` + `:43` 命中） | **PASS** |
| 可见风险 | `APK.txt` 暴露了开发者**本机 keystore 绝对路径**（`C:/Users/Benjamin/.gradle/keys/…`）与 alias。这是个人路径信息，不含密钥本身。 | 极低，建议后续换成 `<your-keystore>.jks` |

---

### 3.7 通知通道与权限声明

#### 7-1 通道与真机核对

```
$ adb shell dumpsys notification --noredact | grep -A5 stownest_reminders
NotificationChannel{mId='stownest_reminders', mName=临期提醒, mDescription=hasDescription ,
  mImportance=3, mBypassDnd=false, …, mShowBadge=true, mDeleted=false, …,
  mOriginalImp=3, …}
```

| 项 | 代码声明 | 设备实测 | 判定 |
| :--- | :--- | :--- | :-: |
| channelId | `stownest_reminders`（`MainActivity.java:14`、`nativeBridge.ts:11`） | `stownest_reminders` | **MATCH** |
| 通道名 | `R.string.notification_channel_reminders` | `临期提醒` | **MATCH** |
| importance | `NotificationManager.IMPORTANCE_DEFAULT`（`MainActivity.java:44`）= **3** | `mImportance=3` | **MATCH** |
| showBadge | `channel.setShowBadge(true)`（`:47`） | `mShowBadge=true` | **MATCH** |
| 描述 | `notification_channel_reminders_desc` = 「每日 09:00 汇总即将过期物品的本地提醒」（`strings.xml:10`） | `mDescription=hasDescription` | **MATCH** |

交叉核对：QA 抓到的 channel 行与开发方归档 `logs/notification-channel.txt` **逐字一致**（同一条 `mImportance=3` 记录），说明归档文件未编造。

#### 7-2 每日 09:00 调度

| 断言 | 位置 | 原文 | 判定 |
| :--- | :--- | :--- | :-: |
| 09:00 常量 | `apps/mobile/src/services/nativeBridge.ts:14` | `export const DAILY_REMINDER_HOUR = 9;` | **PASS** |
| 每分钟 0 分 | `nativeBridge.ts:92` | `on: { hour: DAILY_REMINDER_HOUR, minute: 0 },` | **PASS** |
| 每日重复 | `nativeBridge.ts:93` | `repeats: true,` | **PASS** |
| Doze 下也送达 | `nativeBridge.ts:94` | `allowWhileIdle: true` | **PASS** |
| 通道绑定 | `nativeBridge.ts:89` | `channelId: REMINDER_CHANNEL_ID,` | **PASS** |
| 下次触发时刻计算 | `nativeBridge.ts:17-24` | `nextDailyReminderAt()`（`setHours(DAILY_REMINDER_HOUR,0,0,0)`，已过则 +1 天） | **PASS** |

**关于 `setExactAndAllowWhileIdle` / `AlarmManager` / `WorkManager` 的说明（重要，避免误判）**：
- 应用代码里**没有**直接出现 `setExactAndAllowWhileIdle` / `AlarmManager` 调用，也**没有用 WorkManager**。它是通过 `@capacitor/local-notifications` 的 `LocalNotifications.schedule({ …, allowWhileIdle: true })` **委托**给插件实现，插件在原生层用 `AlarmManager` 的 `setExactAndAllowWhileIdle`（这正是 `allowWhileIdle: true` 的语义）。
- 本 worktree **无 `node_modules`**（`apps/mobile/node_modules` 不存在），因此**无法在本环境核实插件 AAR 内的 `setExactAndAllowWhileIdle` 调用点**。这是本次「因缺条件无法验证」的一项，已记入 §6。
- 但**出货产物里逻辑确实在**——我直接解包 APK 的 `assets/public/assets/index-RRhf7vyn.js`：

```
$ unzip -o app-release.apk assets/public/assets/index-RRhf7vyn.js
$ grep -o 'hour:9,minute:0}' …    → hour:9,minute:0}
$ grep -o 'allowWhileIdle:!0' …   → allowWhileIdle:!0
$ grep -o 'repeats:!0' …          → repeats:!0
$ grep -o 'stownest_reminders' …  → stownest_reminders
```

即 **09:00 + repeats + allowWhileIdle + channelId 已编译进被测 release APK 的 JS bundle**，不是只在源码里。→ 端侧证据强于纯源码核对。

#### 7-3 `dumpsys alarm` 为空（允许，需说明原因）

```
$ adb shell dumpsys alarm | grep -i -c stownest
0
```

原因：`scheduleExpiryReminder` 是**用户触发的懒调度**（`nativeBridge.ts:66`，在物品临期时由 store 调用），全新安装后**没有任何物品被创建、没有任何提醒被排期**，所以系统闹钟表里自然没有 `com.stownest.app` 的条目。同时 `POST_NOTIFICATIONS` 当前 `granted=false`（全新态未授权），即便调用也会在权限检查处提前返回可读提示（`nativeBridge.ts:77-79`），不会落闹钟。**空是正确状态，不是缺陷。**

#### 7-4 `AndroidManifest.xml` 逐项

| 项 | 期望 | 实测 | 判定 |
| :--- | :--- | :--- | :-: |
| `POST_NOTIFICATIONS` | 声明 | `AndroidManifest.xml:51` ✓ | **PASS** |
| `SCHEDULE_EXACT_ALARM` | 声明 | `AndroidManifest.xml:52` ✓ | **PASS** |
| `USE_EXACT_ALARM` | **不得声明**（Play 政策） | **未声明**（源码 0 处；`aapt2 dump badging` 权限清单里 0 处） | **PASS** |
| `targetSdk` | 35 | `35`（源码 `build.gradle:64` → `rootProject.ext.targetSdkVersion`；产物 `aapt2` 读到 `targetSdkVersion:'35'`） | **PASS** |
| `compileSdk` | 37 | `37`（产物 `compileSdkVersion='37'`） | **PASS** |
| `debuggable` | 不得为 true | `aapt2 dump badging` 无 `application-debuggable` 行 | **PASS** |

`aapt2 dump badging` 的全部权限（与 `APK.txt` 记录 6 条一致，另多 1 条系统自动生成的动态接收器权限）：

```
uses-permission: android.permission.INTERNET
uses-permission: android.permission.POST_NOTIFICATIONS
uses-permission: android.permission.SCHEDULE_EXACT_ALARM
uses-permission: android.permission.VIBRATE
uses-permission: android.permission.RECEIVE_BOOT_COMPLETED
uses-permission: android.permission.WAKE_LOCK
uses-permission: com.stownest.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION   ← androidx 自动生成，正常
```

> 说明：`VIBRATE` / `RECEIVE_BOOT_COMPLETED` / `WAKE_LOCK` 在**应用自身的 `AndroidManifest.xml` 里没有手写**（该文件只写了 INTERNET / POST_NOTIFICATIONS / SCHEDULE_EXACT_ALARM），它们来自 Capacitor 插件 AAR 的 manifest merge（`local-notifications` 需要后两者）。`APK.txt` 记录的是**合并后的产物权限**，故一致。

`AndroidManifest.xml:43-50` 的政策注释原文（写明为何不声明 `USE_EXACT_ALARM`）：
```
- USE_EXACT_ALARM 不声明：它只对闹钟/计时器/日历类应用开放（Google Play 政策限制），
  本应用是家居收纳提醒，不应滥用该权限。
```

证据：`logs/dumpsys-notification.txt`、`logs/dumpsys-alarm.txt`、`logs/aapt2-badging.txt`

---

### 3.8 `android/README.md` 偏离说明（PO 拍板条件）

文件：`apps/mobile/android/README.md`（12,015 bytes）

| # | PO 追问项 | 有/无 | 原文引用（`README.md` 行号） |
| :-: | :--- | :-: | :--- |
| 1 | 写明 **`compileSdk 37` 的理由** | **有** | §2 标题即 `### 2. 为什么 compileSdk = 37（偏离 issue 要求的 35）`（:18）；正文（:20-32）：「实测把 `compileSdk` 设成 35 时，Capacitor 9 依赖链直接拒绝构建」，并粘出真实报错 `Dependency 'androidx.core:core:1.19.1' requires … compile against version 36 or later … :app is currently compiled against android-35`，结论「即 `compileSdk` 不是产品基线而是**编译期 API 面**：Capacitor 9 / androidx 已要求 ≥ 36」。版本表里也标注（:13）「`compileSdkVersion` \| `37` \| **偏离** issue 里写的 35，原因见 §2」。 |
| 2 | 写明 **JDK 25 toolchain 的理由** | **有** | §3 `### 3. JDK 工具链`（:42）；正文（:44-48）：「Capacitor 9 的插件模块（…`capacitor-local-notifications`）在各自 `build.gradle` 里声明 `java toolchain = 21`。本机只有 JDK 25（`C:\Program Files\Microsoft\jdk-25.0.1.8-hotspot`）与 Android Studio 自带 JBR（同为 25），且**不额外下载 JDK**，所以根 `build.gradle` 把子工程 toolchain 统一钉到「当前运行 Gradle 的 JDK」」，并附了 toolchain 改写代码块与「团队装上 JDK 21 后删掉该段即可回到上游默认行为」（:60）。 |
| 3 | 写明「升级 `targetSdk` 前先确认依赖的 `compileSdk` 下限」 | **有** | §2 引用块（:36-40）原文：「> **升级 `targetSdk` 前必须先确认 Capacitor 依赖链的 `compileSdk` 下限。** > `compileSdk` 不是冻结值，它只为编译期 API 存在，会随 Capacitor / androidx 升级被抬高（上面 1.19.1 的报错就是一次抬高）；> 真正冻结业务行为的是 `targetSdk`（当前 **35**）。所以往上抬 `targetSdk` 时，先跑一遍 `./gradlew.bat :app:assembleDebug` 确认依赖链仍接受当前 `compileSdk`，再把 `targetSdk` 的行为变更（权限、后台限制、通知）单独过一遍；两件事不要合并成一次改动。」 |
| 4 | 写明「CI 加 Android 构建必须钉 JDK 版本并注明 issue #15」 | **有** | §3 引用块（:62-67）原文：「> **若后续 CI 增加 Android 构建，必须显式钉 JDK 版本**，不要依赖 runner 默认 JDK。> 上面那段 toolchain 改写取的是「当前运行 Gradle 的 JDK」，runner 默认 JDK 一升级，字节码级别、> AGP 校验和 `keytool`/`apksigner` 行为就跟着漂，构建结果不可复现。> 对应 issue **#15**（CI 增加 Android 回归）：`assembleDebug` 断言无签名也能构建 + `aapt dump badging` > 断言 `sdkVersion=29` / `targetSdkVersion=35`；届时用 `actions/setup-java` 显式指定 `java-version` > （或在构建前 `java -version` 断言）把 JDK 钉死。」 |

**四条全部有，且都给出了「理由 + 证据 + 后续动作」，不是一句敷衍。→ PASS（PO 拍板条件满足）**

---

### 3.9 层 1 复跑命令可执行性（PR #12 描述里的命令块）

#### 判定：**需微调（不可原样照抄）** —— 共 3 处硬缺陷 + 2 处口径/稳定性问题

我按 PR #12 描述里的「层 1 复跑命令（QA 独立重跑用，原样可执行）」逐字抄录成 `logs/pr12-block-verbatim.sh`，在仓库根目录**原样执行**（`bash -x`，含真实的「模拟器已在运行」条件）：

**RUN A 原样执行的真实输出**（节选，完整见 `logs/pr12-block-runA.txt`）：

```
+ sha256sum docs/qa/artifacts/20261210-e931c0b/app-release.apk
sha256sum: docs/qa/artifacts/20261210-e931c0b/app-release.apk: No such file or directory   ← 缺陷 D1
+ emulator.exe -avd Medium_Phone_API_37.0 -no-snapshot-save -gpu swiftshader_indirect -no-boot-anim
FATAL | Running multiple emulators with the same AVD is an experimental feature.
        Please use -read-only flag to enable this feature.                                   ← 缺陷 D2
+ adb.exe -s emulator-5554 install -r docs/qa/artifacts/20261210-e931c0b/app-release.apk
Performing Streamed Install
adb.exe: failed to stat …app-release.apk: No such file or directory                          ← 缺陷 D1（install 失败）
+ adb.exe -s emulator-5554 shell am start -n com.stownest.app/.MainActivity                  ← 但脚本继续往下跑！
+ grep -c 'FATAL EXCEPTION'
0
+ grep -c 'chromium: ERROR'
0
+ adb.exe -s emulator-5554 pull /sdcard/ui.xml /tmp/ui.xml
adb: error: failed to stat remote object 'C:/Program Files/Git/sdcard/ui.xml': No such file or directory  ← 缺陷 D3
+ adb.exe -s emulator-5554 shell cat /proc/net/unix | grep -c webview_devtools
0
+ adb.exe -s emulator-5554 emu kill
OK: killing emulator, bye bye
$ echo $?
0                                                                                             ← 缺陷 D1 的后果：全程报错，退出码 0
```

#### 缺陷清单

| ID | 严重度 | 问题 | 证据 | 最小修法（具体到行） |
| :-: | :--- | :--- | :--- | :--- |
| **D1** | **高（会假绿）** | `ART="docs/qa/artifacts/20261210-e931c0b"` 下**没有 `app-release.apk`**（该 APK 依设计不入库，且 `git log` 证明从未进过历史）。于是步骤 0 `sha256sum` 与步骤 2 `install` **双双失败**，但脚本**没有 `set -e`**，会继续用设备上**上一次的旧安装**跑完步骤 3~7 并输出 `0`，最后 `exit 0`。**独立 QA 在干净机器上照抄，会拿到一个假 PASS。** | RUN A 首两行；`git log --all -- …/app-release.apk` 为空 | ① 把 `ART=` 那一行改成指向**你自己持有 APK 的目录**，例如 `ART_APK="${APK_PATH:?请指定 app-release.apk 路径}"`；② 脚本首行插入 `set -euo pipefail`。PR 描述里「APK 取自 `docs/qa/artifacts/20261210-e931c0b/app-release.apk`」这句也要改成「取自签发方提供的本地留档（不入库）」 |
| **D2** | 中 | 步骤 1 无条件启动模拟器。若宿主已有一个用同一 AVD 的实例，`emulator` 直接 `FATAL: Running multiple emulators with the same AVD`；而紧接着的 `adb wait-for-device` 会**attch 到已存在的那个实例**，于是「启动模拟器」这步**假成功**（RUN A 就是这样混过去的）。 | RUN A 的 `FATAL \| Running multiple emulators` | 步骤 1 前面加可跳过的判空：`adb devices \| grep -q emulator-5554 \|\| { "$EMU" -avd … & "$ADB" -s emulator-5554 wait-for-device; }` |
| **D3** | 中（Git Bash / Windows 专有） | 步骤 6 `adb pull /sdcard/ui.xml /tmp/ui.xml` —— MSYS 把**设备侧**参数 `/sdcard/ui.xml` 改写成本地路径 `C:/Program Files/Git/sdcard/ui.xml`，pull 必然失败。（同一问题也影响 `uiautomator dump` 带路径参数时：实测会 dump 到设备上的 `/Files/Git/sdcard/…`。） | RUN A 的 `failed to stat remote object 'C:/Program Files/Git/sdcard/ui.xml'` | 步骤 6 改成两行：`export MSYS_NO_PATHCONV=1` 放在脚本开头；并用 `exec-out` 取回：`"$ADB" -s emulator-5554 exec-out cat /sdcard/ui.xml > ui.xml`（**注意**：开了 `MSYS_NO_PATHCONV=1` 后，`adb pull` 的**本地**目标参数也必须是 Windows 风格路径如 `C:/tmp/ui.xml`，用 `/tmp/…` 会落到意想不到的位置——RUN B 实测踩到） |
| **D4** | 中（口径） | 步骤 4 的 `grep -c "chromium: ERROR"` **对 chromium 报错无检出能力**：chromium 日志是「级别在前」，实际形态 `E chromium: [...ERROR:...]`。该字面串只会命中 `I chromium: …ERROR:…`。 | §3.3 第 4 项；本次严格口径 `grep -c 'E chromium'` 得到 **1** | 步骤 4 增加一行并改判定口径：`"$ADB" -s emulator-5554 logcat -d \| grep -c 'E chromium'`，期望 0；若已知允许 `variations_seed_loader.cc:39 Seed missing signature`，则写 `grep 'E chromium' \| grep -v 'Seed missing signature' \| wc -l` |
| **D5** | 低 | 步骤 3 `sleep 5` 后取 UI 树。实测 WebView a11y 树就绪时间不确定：第二遍 **t+9s 仍拿到 2,640 bytes 空树**，t+12s 才是 8,073 bytes 完整树。`sleep 5` 有概率判红（树上没节点）或判绿（只查文件存在）。 | §3.4 的 2640 vs 8073；RUN B 步骤 6 拉到的也是 2,640 bytes | 把「一次 sleep」换成「轮询到非空」：`for i in $(seq 1 10); do "$ADB" … exec-out cat /sdcard/ui.xml > ui.xml; grep -q '进入我的屋企' ui.xml && break; sleep 2; done`，并断言**内容**而非文件大小 |

#### 用最小修正后能否跑通？—— 能

我按上表 D1/D3/D5 + 口径补充写成 `logs/pr12-block-minimal-fix.sh`，从**全新冷启动**（先 `emu kill`，`adb devices` 为空）跑一整轮：

```
== step0 sha256 ==
e623f4d7e41da342417f3a6a0dcf366824c4c128364889714052cc4cbd9e9d4f *…/artifacts/pkg09/app-release.apk
== step1 emulator ==   boot_completed=1
== step2 install ==    Performing Streamed Install / Success
== step3 launch ==     Status: ok / pid=2418
== step4 logcat ==     FATAL EXCEPTION = 0
                      E/AndroidRuntime = 0
                      chromium: ERROR  = 0
                      E chromium (tag) = 1
== step5 screencap ==  png_bytes=84118
== step6 uiautomator ==  1 file pulled, 0 skipped
== step7 devtools ==   webview_devtools = 0
== step8 teardown ==   OK: killing emulator, bye bye   /  List of devices attached  (空)
```

即：**修正后整块可执行、结论可复现、退出码可信**（见 `logs/pr12-block-runB.txt`）。RUN B 里 `stat: cannot stat '/tmp/ui.xml'` 那条正是 D3 的注意事项（开了 `MSYS_NO_PATHCONV=1` 后本地目标要用 Windows 路径），已在修法里写清。

> 不涉及重建 APK 的部分：**本轮未执行重建**（`node scripts/android-build.mjs --variant release`）。原因：重建需要 `STOWNEST_KEYSTORE_PASSWORD` / `…_ALIAS_PASSWORD`（`APK.txt` 明确写「口令仅在本机环境变量中」，按「<local only>」处理即**不可得**），且本 worktree 无 `apps/mobile/node_modules`。任务允许「涉及重建 APK 的部分若需签名密钥则跳过并说明」——此处跳过并说明。

---

### 3.10 VIEWER 只读态（端侧）

#### 判定：**端侧无法验证（缺条件）** —— 但外壳渲染「未见异常」

**为什么无法验证**：VIEWER 是应用内的只读浏览态，必须拿到后端数据才能进入。而：
1. 被测 release 包按设计指向**占位 API 地址**（`.env.android-release`，PR #12 已说明「本轮未启动后端」）；
2. 宿主 `netstat` 检查 **8080 无监听**（`grep ':8080 .*LISTEN'` 为空），本环境无可用后端；
3. 我尝试绕过降级面板进入主界面：点击 UI 树里的 `进入我的屋企`（bounds `[343,1422][735,1522]`，center ≈ `(539,1472)`），**4 秒后 UI 树完全不变**（仍 22 个节点、同一组文本），错误遮罩拦截了导航 —— VIEWER 不可达。

```
$ adb shell input tap 539 1472
$ # 4s 后重新 dump
nodes: 22                      ← 与点击前完全一致
'暂时无法连接服务端' / '重试连接'  ← 遮罩仍在
```

#### 能验证的部分：外壳在两档视口下均未见异常

| 视口 | 结果 | 证据 |
| :--- | :--- | :--- |
| 竖屏 `1080x2400`（原生） | WebView `[0,0][1080,2400]` 满屏；卡片居中完整；无白屏/缺块/文字溢出 | `screens/pass1-first-frame.png`、`screens/pass2-first-frame.png` |
| 宽屏 `2400x1080`（`wm size` 覆盖，等效横屏） | WebView `[0,0][2400,1080]` 满屏；卡片**随视口居中重排**（`暂时无法连接服务端` → `[748,469][1651,535]`），`重试连接` 按钮正常拉伸；**无裁切、无错位、无空白块** | `screens/wide-2400x1080.png`、`screens/wide-ui.xml` |

```
$ adb shell wm size 2400x1080     # 覆盖为宽屏
$ adb exec-out screencap -p > screens/wide-2400x1080.png     # 75,828 bytes, 2400x1080
$ adb shell wm size reset         # 已还原 1080x2400
```

**结论：就端侧能观察到的渲染质量而言，未见异常；但 VIEWER 只读态本身未能在端侧复现，issue #13（`e2e-visual-golden` State 09）的端侧同源性问题本轮无法给出结论。** 这一项按任务书「不在本单判 No-Go 的理由」处理，**不影响 Go**，但建议在下次闸门补一台带后端的环境专门验它。

---

## 4. 逐条结论汇总表

| 章节 | 复验项 | 关键计数 / 原值 | 判定 |
| :--- | :--- | :--- | :-: |
| 3.1.1 | 自算 SHA-256 | `e623f4d7e41da342417f3a6a0dcf366824c4c128364889714052cc4cbd9e9d4f` | **MATCH** |
| 3.1.1 | 字节数 | `4233485` = `4,233,485` | **MATCH** |
| 3.1.3 | 证书 DN | `CN=StowNest QA, OU=QA, O=StowNest, L=Shanghai, ST=Shanghai, C=CN` | **PASS** |
| 3.1.3 | 签名 scheme | v1 `false` / v2 **`true`** / v3 `false` / v3.1 `false` / v4 `false` | v2 PASS，v3 缺（非阻断） |
| 3.2 | 元数据 | `0.1.0` / `1` / `29` / `35` / `37` / `com.stownest.app` | **全 MATCH** |
| 3.3 | `FATAL EXCEPTION` | **0** | **PASS** |
| 3.3 | `E/AndroidRuntime` | **0** | **PASS** |
| 3.3 | `chromium: ERROR`（宽松口径） | 0 | PASS（口径不足） |
| 3.3 | `E chromium`（严格口径） | **1**（`Seed missing signature`，良性） | 见 D4 |
| 3.3 | 启动 | `COLD` / `TotalTime 1197ms` | **PASS** |
| 3.3 | 首帧截图 | `pass1-first-frame.png` 84,245 B / 1080x2400 | **PASS** |
| 3.3 | UI 树关键元素 | WebView `[0,0][1080,2400]`、`进入我的屋企`、`屋企 3D` | **PASS** |
| 3.4 | 清数据后 `FATAL` / `E/AndroidRuntime` / `E chromium` | **0 / 0 / 0** | **PASS** |
| 3.4 | 二次首帧 | `pass2-first-frame.png` 83,555 B | **PASS** |
| 3.5 | `webview_devtools` socket | **0**（425 个 socket 全扫） | **PASS** |
| 3.5 | CDP attach 反向证明 | curl `exit 52` `Empty reply from server`（3 处全失败） | **PASS** |
| 3.5 | 源码门控 | `MainActivity.java:22` + `build.gradle:74-77` | **PASS** |
| 3.5 | 缺签名中止 | `build.gradle:32-47` `GradleException`；`:78-96` 无回落路径 | **PASS** |
| 3.6 | 归档文件数 | **8 / 8** | **PASS** |
| 3.6 | APK 入库 | `git ls-files … grep .apk` 空；历史为空 | **PASS** |
| 3.6 | ignore 命中 | `*.apk`(.gitignore:47) / `*.jks`(:21) / `keystore.properties`(:26) | **PASS** |
| 3.6 | `.gitignore` diff | 新增 **5** 行（2 `.env` + 3 归档 `logs/`）；4 条忽略规则**基线已有** | 口径不符，事实满足 |
| 3.6 | 口令泄漏 | `storePassword\|keyPassword` 检索空 | **PASS** |
| 3.7 | channel importance | `stownest_reminders` / `临期提醒` / `mImportance=3` | **MATCH** |
| 3.7 | `dumpsys alarm` | 0（懒调度，未排期，正确） | **PASS** |
| 3.7 | `POST_NOTIFICATIONS` / `SCHEDULE_EXACT_ALARM` | 均声明 | **PASS** |
| 3.7 | `USE_EXACT_ALARM` | **未声明** | **PASS** |
| 3.7 | `targetSdk` / `compileSdk` | `35` / `37` | **PASS** |
| 3.8 | README 四条偏离说明 | 1 有 / 2 有 / 3 有 / 4 有 | **PASS** |
| 3.9 | PR 命令块可执行性 | RUN A 3 处硬失败仍 `exit 0` | **需微调** |
| 3.10 | VIEWER 只读态 | 端侧不可达；外壳竖屏+宽屏未见异常 | **无法验证** |

---

## 5. 阻断项与非阻断遗留

### 阻断项（No-Go 级）：**0 条**

安全红线（无远程调试）、二进制可信（哈希一致）、装包成功、首屏可渲染、留档不含密钥 —— **无一触发**。

### 非阻断整改（建议在下次闸门前完成）

| ID | 整改项 | 归属 | 最小修法 |
| :-: | :--- | :--- | :--- |
| **R1** | **PR #12 复跑命令块不可原样执行，且失败会被掩成 `exit 0`（假绿风险）** | 文档 / PR 描述（**非产品代码，本 worker 无权代改**） | 见 §3.9 D1/D2/D3。优先级最高：这是唯一会让**后续独立 QA 得出错误结论**的项 |
| **R2** | 闸门第 4 步 `grep -c "chromium: ERROR"` 对 chromium 报错无检出能力 | 文档 / 验收口径 | 增加 `grep -c 'E chromium'`（期望 0），或对 `variations_seed_loader.cc:39 Seed missing signature` 显式白名单 |
| **R3** | `uiautomator dump` 时序不稳定（t+9s 可能仍是 2,640 B 空树） | 文档 / 验收口径 | 改为「轮询到 UI 树含 `进入我的屋企` 为止（上限 10 次 × 2s）」，并断言**内容**而非文件存在/大小 |
| R4 | 签名仅 v2，无 v3（无法做密钥轮换） | 产品配置（**本 worker 无权代改**） | `signingConfigs.release { enableV3Signing true }`；不改变任何运行时行为 |
| R5 | `APK.txt` 暴露开发者本机 keystore 绝对路径与 alias | 文档 | 换成 `<your-keystore>.jks` 占位符 |

### 其他观察（无需动作）

- `APK.txt` 记录的权限是「合并后产物权限」，含 3 条插件 AAR 带来的权限（`VIBRATE`/`RECEIVE_BOOT_COMPLETED`/`WAKE_LOCK`），应用自身 manifest 未手写 —— **正常**，但建议 `APK.txt` 里注明来源，避免读者以为手写漏了。
- 该 AVD 上存在开发方 08:18 的旧安装（`firstInstallTime=08:18:11`），本次 `install -r` 走 update 路径；已用 `pm clear` + 重新冷启动覆盖（§3.4、§3.9 RUN B），两次结论一致。

---

## 6. 因缺条件无法验证的项（明确列出）

| 项 | 原因 | 影响 |
| :--- | :--- | :--- |
| **VIEWER 只读态端侧渲染（3.10 本体）** | 无可用后端（8080 无监听），release 包指向占位 API，降级遮罩拦截导航（点击 `进入我的屋企` 后 UI 树不变） | issue #13 的端侧同源性结论**本轮缺失**；不影响 Go（任务书明确 excluded） |
| **真机宽屏 / 平板 / 折叠屏** | 环境只有模拟器 `Medium_Phone_API_37.0` | 仅以 `wm size 2400x1080` 覆盖近似（已做，未见异常），非真机 |
| **@capacitor/local-notifications 原生层 `setExactAndAllowWhileIdle` 调用点** | worktree 无 `apps/mobile/node_modules`，无法读插件 AAR 源码 | 已用「解包 APK 内 JS bundle 确认 `hour:9,minute:0` + `allowWhileIdle:!0`」替代，端侧证据成立 |
| **APK 重建与「无签名时 GradleException 实测」** | 需 `STOWNEST_KEYSTORE_*` 口令（`<local only>` 不可得），且无 `node_modules` | 属静态核实（`build.gradle:32-47`），任务允许不真跑 |
| **`dumpsys alarm` 中有实际登记项** | 新装未创建任何物品 / 未授权通知，属懒调度 | 已说明为正确状态 |
| **v4 签名 scheme** | 需 `.idsig` 旁挂文件，非本闸门要求 | 无影响 |

---

## 7. 收工确认

```
$ adb -s emulator-5554 emu kill
OK: killing emulator, bye bye

$ taskkill //F //PID 22112    # RUN A 遗留的两个 emulator.exe 启动器进程
成功: 已终止 PID 为 22112 的进程。
$ taskkill //F //PID 43968
成功: 已终止 PID 为 43968 的进程。

$ tasklist | grep -i 'emulator\|qemu'
(空)

$ netstat -ano | grep -E ':(5554|5555|5556) '
127.0.0.1:5554 ... TIME_WAIT     # 仅 TIME_WAIT，无 LISTEN
127.0.0.1:5555 ... SYN_SENT      # 无 LISTEN

$ adb devices
List of devices attached
(空)
```

**无残留 emulator 进程，5554/5555 无 LISTEN 监听，`adb devices` 为空。** `adb forward` 已在 §3.5 采证后 `--remove-all` 清空。

---

## 8. 证据清单（`docs/qa/artifacts/20261210-839905b/`）

| 文件 | 大小 | 说明 |
| :--- | ---: | :--- |
| `APK.sha256.qa.txt` | 970 B | 自算哈希 → 再比对的完整两段输出 |
| `logs/apksigner-verify.txt` | 778 B | `--print-certs` + `--verbose`（scheme 状态） |
| `logs/aapt2-badging.txt` | 757 B | 产物 package/sdk/权限/launchable-activity |
| `logs/device-metadata.txt` | 1,137 B | AVD、wm size/density、install、dumpsys package |
| `logs/pass1-logcat.txt` | 169 KB | 第一遍完整 logcat（1215 行） |
| `logs/pass2-logcat.txt` | 67 KB | 清数据后第二遍完整 logcat（429 行） |
| `logs/pass1-proc-net-unix.txt` | 27 KB | 425 个 unix socket 全量（证明无 devtools） |
| `logs/cdp-negative-proof.txt` | 938 B | `adb forward` + `curl -sv` 失败全过程 |
| `logs/dumpsys-notification.txt` | 162 KB | channel `mImportance=3` 原始行 |
| `logs/dumpsys-alarm.txt` | 42 KB | `stownest` 计数 0 |
| `logs/pr12-block-verbatim.sh` | 1.7 KB | PR #12 命令块**逐字抄录** |
| `logs/pr12-block-runA.txt` | 5.9 KB | **原样执行**的真实输出（3 处硬失败仍 exit 0） |
| `logs/pr12-block-minimal-fix.sh` | 2.8 KB | 应用 §3.9 最小修正后的脚本 |
| `logs/pr12-block-runB.txt` | 916 B | 修正后整块跑通（全新冷启动） |
| `screens/pass1-first-frame.png` | 84 KB | **QA 自采**首屏（1080x2400） |
| `screens/pass1-ui.xml` | 8.1 KB | 第一遍 UI 树（含 WebView + `进入我的屋企`） |
| `screens/pass2-first-frame.png` | 84 KB | 清数据后二次首屏 |
| `screens/pass2-ui.xml` | 8.1 KB | 第二遍 UI 树（完整态） |
| `screens/pass2-after-tap-ui.xml` | 8.1 KB | 点击 `进入我的屋企` 后不变（VIEWER 不可达证据） |
| `screens/wide-2400x1080.png` | 76 KB | `wm size 2400x1080` 宽屏渲染 |
| `screens/wide-ui.xml` | 8.1 KB | 宽屏 UI 树（重排后 bounds） |

> **APK 本身未入库**（依 `*.apk` 规则），本目录只有 `APK.sha256.qa.txt` 记录其哈希与字节数。所有单文件 **< 2 MB**（最大 169 KB）。
