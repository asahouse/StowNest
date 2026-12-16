# StowNest v0.2.0-m2.2 正式签名 Release APK — 层 1 / 层 2 独立验收证据（最终基线 f39ce68）

- 固定发版基线：`f39ce6827b7bd5a4870c899e543739ff09d519d9`（origin/master，PR #68 `ed23853` E0-A 修复 merge；旧基线 a85997f 及证据作废）
- 设备：AVD `Medium_Phone_API_37.0`（`sdk_gphone64_x86_64`，Android 17 / SDK 37，1080×2400，density 420，WebView `com.google.android.webview 145.0.7632.218`）
- 口径：**release 由人工冒烟覆盖、自动化覆盖在 debug 包**（B3 Android 层 2 自动化 spec 19 7/7 + 15-space-edit）。
- **结论：Go（层 1 四闸门全 PASS；层 2 全部项 PASS，含 E0-A 转绿）**。

## 1. APK / 签名 / SHA256SUMS

| 包 | 文件名 | 字节数 | SHA-256 |
| :--- | :--- | ---: | :--- |
| 正式发布包 | `StowNest-v0.2.0-m2.2-android-release.apk` | 4,298,354 | `fb2779870753457b36c4792a111c0f38f173405de82c8d9a9d44e5fa50cab1ad` |
| 运行时冒烟包（同基线/同签名，仅构建期 API base 临时 HTTPS 隧道） | `StowNest-v0.2.0-m2.2-android-release-smoke-tunnel.apk` | 4,298,374 | `a513d3b1a23918196f81fb4acc06ce864f2396c58bbc8f7e5a21c038d478db22` |

- `SHA256SUMS.txt`（107 B，UTF-8 无 BOM / LF / 纯文件名+哈希）：`fb2779870753457b36c4792a111c0f38f173405de82c8d9a9d44e5fa50cab1ad  StowNest-v0.2.0-m2.2-android-release.apk`
- `SHA256SUMS.txt` 自身 SHA-256：`9067cbcc7201cec0e44397ff4bb1339ae4fceed2c600909511da88ff39219d41`
- 证书：DN `CN=StowNest Release, OU=Mobile, O=StowNest, C=CN`；SHA-256 `900e5db8cea455ffca9394afb34f41d2c648dccb7ec5725e980aaa5ecc44c8cf`；SHA-1 `05f187bdd4457ff3a0aff517548edbabe181c0ac`

## 2. 层 1 闸门四实测
1) apksigner：`Verifies` PASS；v2=true；v1/v3/v3.1/v4=false；证书指纹 `900e5db8…` 匹配（`logs/01-apksigner-and-static-security.txt`）。
2) aapt2/config 静态安全：`com.stownest.app`、versionCode 3、versionName 0.2.0-m2.2、minSdk 29、targetSdk 35、compileSdk 37；manifest `debuggable`/`usesCleartextTraffic` 命中 0；`allowMixedContent=false`、`androidScheme=https`（`logs/01-*`）。
3) API37（≥29）冷启动（正式包）：`Status: ok`、Activity 正确、TotalTime 688ms、pid 6144 存活、logcat `FATAL` 0、`webview_devtools_remote` 0、WebView 挂载（libwebviewchromium + sandboxed_process0）、截图 1080×2400 非单色 976 colors（`logs/07-layer1-final-official-cold-start.txt`、`logs/06-*`）。
4) 同签名覆盖升级：GitHub Release `StowNest-v0.2.0-m2.1-android-release.apk`（4,277,053 B，sha256 `e43cf93d…`，同证书）install Success → cold launch Status ok、FATAL 0、devtools 0；不卸载 `adb install -r` 新 m2.2 正式包 → **Success**，versionCode 2→3 / 0.2.0-m2.1→0.2.0-m2.2，`firstInstallTime=2026-12-15 23:47:46` 不变、`lastUpdateTime=23:47:55` 更新，升级后冷启动 Status ok、pid 3466、FATAL 0、devtools 0；最终重装 -r 后 firstInstallTime 仍 23:47:46（数据保留）。证据 `logs/06-layer1-runtime-and-upgrade.txt`、`logs/05-install-m2.2-upgrade.txt`。

## 3. 层 2 Release 人工端侧冒烟（smoke build，真后端，adb+uiautomator+API真值）
| 项 | 结果 | 证据 |
| :--- | :--- | :--- |
| A1 冷启动 | **PASS**：Status ok / TotalTime 496–666ms 登录面板渲染；FATAL0/devtools0 | `screens/layer2-main-01-login-panel.png`、`logs/02-*` |
| A2 登录 | **PASS**：新账号 `qa4main87350`（household 1032）UI 登录成功进入 E0-B；force-stop 重启仍登录 | `logs/02-*`、`screens/layer2-main-11-restart-persisted.png` |
| E0-B | **PASS**：「这个家还是空的」+ CTA → Step1；标尺 5.00×4.50 | `screens/layer2-main-02-e0b-empty.png`、`03-step1.png` |
| E0-C | **PASS**：`qa4e0c00325`（household 1033，E0C房 5.0×4.5 无家具）显示「房间已就绪，放点家具吧」→ CTA → Step2；快照 rooms=1 furn=0 | `screens/layer2-e0c-02-empty-room.png`、`layer2-e0c-03-step2.png`、`logs/03-*` |
| E0-A | **PASS（B4-F1 修复已转绿）**：`qa4e0a87969` 解散唯一屋企（household 1035；API login households=[] default=null）后登录：E0-A 卡可见且「新建屋企并开始搭空间」`enabled=true clickable=true` → 点击进入 Step0 内联输入 MyHome → 创建成功进入 Step1（主卧预设可见），API 登录回读 households=[(1036,'MyHome')] default=1036；**建成后无「重连中/当前离线」**（has_reconnecting=false / has_offline=false） | `screens/layer2-e0a-02-no-household.png`、`layer2-e0a-03-created-step1.png`、`logs/05-layer2-e0a-green-console.txt` |
| 示例家 | **PASS**：`qa4sample38951`（household 1034）点「一键加载示例家」→ 示例客厅 5.0×4.5、2 家具（drawer_unit/wardrobe_tall 各 1 格）、2 物品（备用充电线/常备药盒）；入口消失 | `screens/layer2-sample-02-loaded.png`、`logs/04-*` |
| Step 1~3 | **PASS**：`qa4main87350`：预设主卧 4.2×3.6 落库 → 多层抽屉柜（drawer_unit，1 格）→ 管理收纳格 → +1 格（2 格）→ 胶囊命名「常备药」（最终 [常备药, 第 2 格]）→ 一键均分（高度均 0.58）→ 完成搭建（「空间已搭好」卡）；重启后登录态+数据保留；FATAL0/devtools0 | `screens/layer2-main-03..10*.png`、`logs/02-*` |
| 升级保留状态 | **PASS**：见 §2.4（同签名 `install -r` Success、firstInstallTime 不变、升级后冷启动存活；m2.1 占位端点无登录态，数据保留由安装时戳/数据目录延续 + smoke 登录重启持久化证明） | `logs/06-*` |

## 4. 说明与遗留
- B4-F1（E0-A 无屋企登录 SSE reconnect loop → CTA disabled）由 PR #68（`ed23853`，最终基线 `f39ce68`）修复并已实测转绿；旧基线 `a85997f` 的 APK/证据作废并已移出本目录（本地归档名 `b4-release-obsolete-a85997f`）。
- 证据目录无 APK/keystore/口令/本机绝对路径；APK 工件仅本地保留。`screens/` 20 张、`logs/` 13 份。
