# 阶段三 · P0-1 扫描闭环端侧验收（Android WebView + APK）

| 项目 | 值 |
| --- | --- |
| 角色 | StowNest QA 执行 worker（端侧验收，不采信开发方自报数字） |
| 被测基线 | `origin/master 7293a1b`（`git rev-parse HEAD origin/master` 实测相同） |
| 交付分支 | `asahouse/p0-1-scan-flow-android-verify` |
| 被测包 | **debug APK**（`versionName 0.1.0` / `versionCode 1` / `minSdk 29` / `targetSdk 35` / `compileSdk 37`） |
| APK SHA-256 | `c176eede04c4e0d7bc7610f27dbab99030c243d8d239f9ec26f5f623ed808923`（18,733,910 bytes） |
| 设备 | AVD `Medium_Phone_API_37.0`（API 37 / Android 17 / x86_64 / 1080x2400 / 420dpi / dpr 2.625 / 时区 America/Los_Angeles） |
| WebView | Chrome/145.0.7632.218（`dumpsys webviewupdate` 实测） |
| 后端 | 宿主机 8080 真后端（jar sha256 `559984a2…8179c6`），`STOWNEST_AI_MODE=mock` + 4 项限流放开（见 §2.3） |
| 端侧 API 通道 | 宿主机 8443 自签 TLS 反代（`https://10.0.2.2:8443/api/v1`）+ CDP `Security.setIgnoreCertificateErrors` |
| 用例 | `tests/e2e-android/specs/14-scan-flow.spec.ts`（+ `src/camera-stub.ts`、`tools/probe-3d-compositing.mjs`） |
| 证据 | 截图/日志：`docs/qa/artifacts/20261210-7293a1b/`；本机 `.qa-artifacts/scan-final/`、`report.json` |
| 执行时间 | 2026-12-10；单条用例实测 **1.3 min**（连续 3 轮通过） |

---

## 0. 结论摘要

**判定：Go（扫描闭环端侧全链路打通，1 条 spec 全绿、连续 3 次重跑可重复）。**
扫描入口 → 取图 → **真** `POST /ai/photo-scan` → 候选（含 label + bbox）→ 候选回填表单 → 入库 →
`GET /items` 真值回读 → 目标储物格 + 3D 定位（含冷启动后重新定位）全部在真机壳里跑通，6 张证据截图留档。

同时如实记录 3 类问题（**均不由本 spec 引入，也不是扫描闭环的阻断项**）：

| # | 项 | 结论 | 依据 |
| :-: | :--- | :--- | :--- |
| 1 | 扫描入口 / `PhotoScanModal` | **PASS** | 底部面板「+」→ 弹窗标题「AI 拍照识物入库」+ `目标位置：验收房间 · QA柜 · 默认储物格`；截图 `SCAN-01` |
| 2 | 取图（Capacitor 相机通道） | **PASS（测桩）** | `Camera.getPhoto` 调用记录可见；预览 `<img>` `naturalWidth=320`（能解码的真图片）；截图 `SCAN-02` |
| 3 | 真 `photo-scan` 候选（label + bbox） | **PASS** | `200`，`provider=mock-agentscope-user`，2 条候选，`[0]={name=日式退烧贴 (6片), bbox=[0.18,0.22,0.44,0.51], confidence=0.96}`；UI 回填 + toast |
| 4 | 确认入库（请求体 ↔ 回读一致） | **PASS** | 报文 `{compartmentId:20237,name:"日式退烧贴 (6片)",category:"药品",expireDays:28,seasonal:false}`；回读 `itemId=40114 / compartmentId=20237 / expireAt=2027-01-07(=today+28) / seasonal=false` |
| 5 | 端侧 3D 定位 / 高亮 | **PASS（证据边界见 §5）** | 入库后自动 `focusFurniture`：pin 高亮 + 特写模式 + 胶囊 `默认储物格 (1)` 选中 + 抽屉内 `item-row-40114`；重载冷启动后「清单」点行 `locateItemIn3D` 复现同一相机位姿 |
| 6 | 留档（APK / AVD / 截图 / 日志） | **PASS** | 本报告头部 + §10；截图 6 张（要求 ≥4） |
| A | **端侧 3D 画布无可见像素（QA-BUG-040，P1，需开发方确认）** | **发现缺陷** | `drawCalls=20 / geometries=14`，但画布可见 vs 隐藏两张截图 `diff=0/661500`；`-gpu swiftshader_indirect` 与 `-gpu host` 同样；桌面 golden 基线里同场景渲染正常 |
| B | 候选 `icon/quantity` 不落库（OBS-2，低） | **产品现状，按现状断言** | 候选 `icon=pill`，落库 `icon=sparkles`（服务端按 `expireAt` 派生）、`quantity` 恒 1 |
| C | 候选 `bbox` 未在 UI 呈现（OBS-1，低） | **产品现状，记录** | `bbox` 只存在于接口与前端 DTO，UI 无任何框选/标注渲染 |

> 「跑挂」没有被当成测试失败，也没有为变绿放宽断言：本轮 3 次失败全部定位到**环境问题**（§6），
> 修的是环境与 harness（限流放开、精确闹钟预授权、截图超时），产品代码一行未改。

---

## 1. 基线与改动面

```console
$ git rev-parse HEAD origin/master
7293a1bbe1f4796f4c95b27dc4f210d6c35f2e67
7293a1bbe1f4796f4c95b27dc4f210d6c35f2e67
```

改动**全部**落在 `tests/e2e-android/**` 与 `docs/qa/**`：

| 文件 | 说明 |
| --- | --- |
| `specs/14-scan-flow.spec.ts` | 新增：扫描闭环一条用例（本报告 §4 的每一条断言都来自它） |
| `src/camera-stub.ts` | 新增：相机测试桩（确定性 PNG + `Capacitor.nativePromise` 拦截，见 §3.2） |
| `tools/probe-3d-compositing.mjs` | 新增：端侧 3D 合成探针（§5 的读数由它产出，`pnpm probe:3d`） |
| `src/api.ts` | 补 `ItemDto.icon/quantity` 与快照内嵌 `items[]`（后端真实字段，之前类型里缺） |
| `src/device.ts` | 补 `grantExactAlarms` / `exactAlarmsState` / `dismissSettingsPage`（§6.1 的环境陷阱） |
| `src/flows.ts` | `waitForViewportIdle` 的截图加 15s 超时（否则系统页抢焦点时挂到用例超时，见 §6.1） |
| `README.md` / `package.json` | 新增 §6（扫描用例 + 相机桩 + 探针）、`test:scan`、`probe:3d`、2 条新坑 |

未改：`apps/mobile/src/**`、`apps/mobile/android/**`、`apps/server/**`、`.github/workflows/**`、
`tests/e2e/pages/**`（两个 page object 直接复用，没有第二份）。

---

## 2. 被测包与环境

### 2.1 为什么这一轮是 debug 包（与「签名 release 包」的差异，如实说明）

- `MainActivity.java` 里是 `WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)`：
  **release 包没有 `webview_devtools_remote_*` socket**，端侧层 2 的整套 CDP 断言（DOM 状态、网络报文、
  截图）在 release 包上**根本无法 attach**——PKG-09 层 1 已反证过这一点（`docs/qa/08-…`、`09-…` §3.1）；
- 因此本 harness 只能跑 debug 包。签名 release 包的端侧验收需要**层 3**（真机手测/Appium 等不依赖 devtools 的通道），
  不在本轮范围；本条记为 OBS-3，交 PM 决策后续是否补层 3；
- 与 #22（debug 包混合内容）的关系：本轮按层 2 已验证的装置绕过（构建时用**进程环境变量**
  `VITE_API_BASE_URL=https://10.0.2.2:8443/api/v1` 覆盖，不改仓库 `.env.android`；宿主机 8443 自签 TLS 反代；
  CDP 忽略证书错误）。**#22 本身未被修改、未被验收**，仍然是产品侧必修项（层 3 会撞同一堵墙）。

### 2.2 构建与安装

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:VITE_API_BASE_URL = "https://10.0.2.2:8443/api/v1"   # 仅进程环境变量，不改 .env.android
cd apps/mobile
pnpm install --frozen-lockfile
pnpm android:assemble:debug
# 产物：apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
#   size=18,733,910 bytes  sha256=c176eede04c4e0d7bc7610f27dbab99030c243d8d239f9ec26f5f623ed808923

adb -s emulator-5554 install -r android/app/build/outputs/apk/debug/app-debug.apk   # Success
adb -s emulator-5554 shell am start -n com.stownest.app/.MainActivity
```

`aapt2 dump badging`：`com.stownest.app` / `0.1.0` / `minSdk 29` / `targetSdk 35` / `compileSdk 37`；
权限含 `INTERNET`、`POST_NOTIFICATIONS`、`SCHEDULE_EXACT_ALARM`（**未**声明 `USE_EXACT_ALARM`，
按 Play 政策正确）。留档见 `artifacts/…/logs/aapt2-badging.txt`、`APK.sha256`。

### 2.3 后端与端侧通道（照搬层 2 已验证做法）

```powershell
cd apps/server
./mvnw -B package -DskipTests
$env:STOWNEST_LOGIN_IP_LIMIT = "400"
$env:STOWNEST_PASSWORD_FORGOT_PER_IP = "400"
$env:STOWNEST_PASSWORD_FORGOT_PER_ACCOUNT = "400"
$env:STOWNEST_INVITE_JOIN_PER_USER = "400"
$env:STOWNEST_AI_MODE = "mock"          # MockVisionScanAdapter：确定性候选
java -jar stownest-api/target/stownest-api-0.1.0-SNAPSHOT.jar

cd tests/e2e-android
node tools/gen-tls-cert.mjs --out ../../.qa-tmp/stownest-tls.p12
node tools/https-api-proxy.mjs --p12 ../../.qa-tmp/stownest-tls.p12 --port 8443 --target 127.0.0.1:8080
```

- 端侧请求真的从 WebView 里发出：用例断言 `new URL(响应url).host === 10.0.2.2:8443`（不是宿主进程代发）；
- AI 配额是**按 household + 用户**计数（`aiHouseholdPerMinute=10`、`aiUserPerMinute=5`、日 100），
  本轮每轮新建 household 只消耗 1 次（响应头实测 `X-RateLimit-Remaining=4`、`X-RateLimit-Daily-Remaining=99`）。

---

## 3. 方法（为什么这样测）

| 关注点 | 做法 | 理由 |
| --- | --- | --- |
| 真机壳身份 | `installCameraStub` 返回 `Capacitor.isNativePlatform()===true` 才继续 | 桌面浏览器演示模式会静默跳过 `scanPhotoWithAi`（`backendMode!=='online'` 直接返回 null），不校验就可能是假通过 |
| 取图 | **相机测桩**：拦截 `Capacitor.nativePromise('Camera','getPhoto')` 返回确定性 PNG | 真机路径是系统原生「拍照/相册」选择器 → GUI 交互、不可重复、抢焦点。见 §3.2 |
| 识别 | 走**真** `POST /ai/photo-scan`，断言响应 DTO 的 `name/category/bbox/confidence`，并校验 `hintText`、`compartmentId` 报文 | 识别是后端能力，端侧只能证明「链路上传 → 结果回填」；mock 供应商保证确定性 |
| 入库真值 | 抓 `POST /items` 报文 + `GET /items` 回读 + `GET /snapshot` 内嵌 items 三元对账 | 只断弹窗关闭/Toast 不算通过（层 2 既有纪律） |
| 3D 定位 | 入库后引擎 `focusFurniture` 的 DOM 可观测结果（pin 选中态、储物格胶囊选中、`item-row-<id>`）+ 相机帧 hash 变化；**再重载页面**用「清单 → 点行 → `locateItemIn3D`」复现 | 证明定位来自**后端快照**，不是 submit 之后内存里的乐观态 |
| 幂等/可重复 | 每轮新建账号（时间戳后缀）+ 自建 household/房间/家具；开工断言目标储物格 `items=0` | 不依赖上一轮残留，也不污染他人数据 |
| 失败证据 | `page.screenshot` + `adb exec-out screencap` + `logcat`（`FATAL`/`E chromium`） | 见 §4/§5 |

### 3.1 数据（本轮留档的一轮，便于开发方按 ID 复现）

```text
username=qa2scanhzoi32  householdId=1197  room=验收房间(436)  furniture=2237  compartment=20237(默认储物格)
itemId=40114  provider=mock-agentscope-user  candidate=日式退烧贴 (6片)  bbox=[0.18,0.22,0.44,0.51]
```

### 3.2 相机测桩（`src/camera-stub.ts`）——测试装置，不进产物

- 真机路径：`PhotoScanModal.takeRealPhoto()` → `nativeBridge.captureCompartmentPhoto()` →
  `Camera.getPhoto({ source: CameraSource.Prompt })` → Android 弹系统选择器。**不可重复**，故用桩；
- 桩的做法：在当前 WebView 会话内存里包一层 `window.Capacitor.nativePromise`，只把
  `Camera.getPhoto` 换成 `Promise.resolve({dataUrl, format:'png'})`，其它插件（`LocalNotifications` /
  `Haptics` / `SystemBars`）**原样透传**；
- 图片是按字节确定性生成的 320x240 PNG（暖木抽屉 + 两个物件轮廓 + 赤陶标签带），
  sha256 `0adc939fa6f4d6fd14b78820d776c56a748003f1dfd583c4efc597f627d8be42`（1139 bytes，跨轮一致）；
- 红线自查：不写 `VITE_E2E_HOOKS`、不加 `data-testid`、不改 `apps/**`，桩**只存在于运行时**，页面重载即失效；
  相机**原生**路径留给层 3（真机）；
- 桩的生效证据：用例断言 `Camera.getPhoto` 出现在调用记录里，且预览 `<img>.naturalWidth === 320`
  （`data:image/png;base64,…`，能解码的真图片，不是随便一段字符串）。

---

## 4. 逐条断言与实测值

> 完整输出：`docs/qa/artifacts/20261210-7293a1b/logs/spec-14-run.txt`（`npx playwright test specs/14-scan-flow.spec.ts`）。

```text
[SCAN] APK=…app-debug.apk sha256=c176eede…808923 AVD=Medium_Phone_API_37.0 deviceApiBase=https://10.0.2.2:8443/api/v1
[SCAN] 扫描入口截图=…/SCAN-01-scan-entry.png 目标位置=验收房间 · QA柜 · 默认储物格
[SCAN] 相机桩：320x240 bytes=1139 sha256=0adc939f…
[SCAN] photo-scan：status=200 provider=mock-agentscope-user candidates=2 [0]={name=日式退烧贴 (6片),category=药品,icon=pill,qty=1,expireDays=28,seasonal=false,confidence=0.96,bbox=[0.18,0.22,0.44,0.51]}
[SCAN] 请求体={"compartmentId":20237,"hintText":"药箱抽屉"} 剩余配额(分钟/日)=4/99
[SCAN] Capacitor 调用记录=Camera.getPhoto
[SCAN] UI 回填：name="日式退烧贴 (6片)" expireDays="28" seasonal=false
[SCAN] toast="mock-agentscope-user) 识别到「日式退烧贴 (6片)」"
[SCAN] 识别候选截图=…/SCAN-02-ai-candidates.png（图片 naturalWidth=320）
[SCAN] 入库请求体={"compartmentId":20237,"name":"日式退烧贴 (6片)","category":"药品","expireDays":28,"seasonal":false}
[SCAN] 回读真值 itemId=40114（POST 返回=40114） compartmentId=20237 category=药品 expireAt=2027-01-07（期望 2027-01-07） icon=sparkles quantity=1 seasonal=false
[SCAN][OBS-2] 候选 icon=pill 未落库，后端派生 icon=sparkles（产品现状，见报告）
[SCAN] 入库后 3D 收敛：7192ms 稳定帧=3 fps≈33 帧hash 概览=bc4b44cc95d4 聚焦=c33a66182217
[SCAN] 3D 定位：pin 选中=true 胶囊="默认储物格 (1)" 选中=true itemRow=40114
[SCAN] 3D 定位截图=…/SCAN-03-3d-focus.png
[SCAN] 冷启动清单截图=…/SCAN-04-inventory-after-reload.png（条目=40114 验收房间 · QA柜）
[SCAN] 清单点击定位 toast="已定位：验收房间 · QA柜「" 收敛=8512ms fps≈38 帧hash 定位前=bc4b44cc95d4 定位后=c33a66182217
[SCAN] 冷启动定位截图=…/SCAN-05-3d-locate-after-reload.png 设备截图=…/SCAN-06-device-screencap.png
[SCAN] WebGL canvases=1 alive=1 lost=0；logcat FATAL=0 AndroidRuntime=4 E chromium=25
ok 1 … › 扫描入口 → 真 photo-scan → 候选回填 → 入库 → 3D 定位（端侧全链路） (1.3m)
```

### 4.1 扫描入口（`PhotoScanModal`）

- 路径：底部导航居中「+」(`data-testid="tab-add-btn"`) → `[data-testid="photo-scan-modal"]`；
- 断言：弹窗可见、「打开相机拍摄抽屉照」按钮 `visible && enabled`、副标题 `目标位置：验收房间 · QA柜 · 默认储物格`；
- 目标储物格用弹窗里**真实的下拉框**（`select`）显式切到本轮 QA 柜（默认落在「起始抽屉」），
  切完副标题跟随变化——证明扫描目标与后续入库目标是同一个 `compartmentId`；
- 取证：`screens/SCAN-01-scan-entry.png`。

### 4.2 取图 + 识别候选（label + bbox）

- `Camera.getPhoto` 经测桩返回 320x240 PNG；UI 出现 `<img alt="抽屉拍照预览">`，`naturalWidth=320`、
  `src` 前缀 `data:image/png;base64,`；
- 请求：`POST /api/v1/households/1197/ai/photo-scan`，体 `{"compartmentId":20237,"hintText":"药箱抽屉"}`
  （`hintText` 是产品口径：物品名为空时用默认提示词，前端不带 `imageUrl`）；
- 响应：`200 OK`，`provider=mock-agentscope-user`，`candidates=2`；
- 断言：候选非空、`name` 非空（label）、`category` 非空、`bbox` 恰为 4 个 `[0,1]` 数、`confidence∈(0,1]`；
- UI 可见证据：表单回填 `name=日式退烧贴 (6片)`、`expireDays=28`、换季勾选态 `false`（与候选一致）；
  toast `AI (mock-agentscope-user) 识别到「日式退烧贴 (6片)」`；
- 取证：`screens/SCAN-02-ai-candidates.png`（同屏可见：预览图 + 回填后的表单 + toast）。

> **UI 不呈现 `bbox`**（OBS-1）：`bbox` 只存在于接口与 `ScannedItemCandidateDto`，组件里没有任何框选/标注渲染。
> 因此「bbox 有值」是**接口断言**，「识别结果对用户可见」是**回填表单 + toast** 断言，两者分开记，不混为一谈。

### 4.3 确认入库（请求体 ↔ 回读一致）

| 维度 | 报文/回读实测 | 断言 |
| --- | --- | --- |
| 请求体 | `{"compartmentId":20237,"name":"日式退烧贴 (6片)","category":"药品","expireDays":28,"seasonal":false}` | ✅ 逐字段等于候选值 + 目标储物格 |
| `POST /items` 响应 | `200`，`item.id=40114` | ✅ |
| `GET /items` 回读 | `id=40114`、`compartmentId=20237`、`category=药品`、`seasonal=false`、`expireAt=2027-01-07` | ✅ 与请求体一致；`expireAt == today+28` |
| `GET /snapshot` 内嵌 items | 目标储物格内物品清单包含「日式退烧贴 (6片)」 | ✅ 端侧 3D/抽屉列表的数据源已含该物品 |
| `icon` / `quantity` | 落库 `icon=sparkles`（候选是 `pill`）、`quantity=1` | ⚠ 与候选不一致 → OBS-2（服务端 `createItem` 固定：`icon = expireAt?sparkles:package`、`quantity=1`；`CreateItemRequest` 没有这两个字段） |

- 幂等：本轮 household 新建、开工断言目标储物格 `items=0`，入库后为 1；
- `expireDays=28 ≤ 30` 会触发端侧临期提醒排程（A11 覆盖范围），本轮只做权限预授权，不重复验通知。

### 4.4 端侧 3D 定位 / 高亮

入库提交后 `store.addItem` → `refreshActiveSnapshot()` → `focusFurniture(furniture, compartment)`，
端侧可观测的定位结果（全部用既有的 `focusFurniture` / `selectCompartment` 交互与既有 testid，无新增测试钩子）：

| 断言 | 实测 |
| --- | --- |
| 目标家具 pin 存在且为**选中态** | `pin-2237` 内层 `border-[#D46B43]/60`（= `pin.isSelected`） |
| 目标储物格胶囊为**选中态**、计数=1 | 胶囊文本 `默认储物格 (1)`，class 含 `bg-[#D46B43]`（点击它走 `selectCompartment`） |
| 抽屉内出现该物品 | `[data-testid="item-row-40114"]` 可见且含「日式退烧贴 (6片)」 |
| 视口已收敛（相机缓动结束） | `waitForViewportIdle`：稳定帧 3、耗时 7192ms、fps≈33 |
| 画面帧变化（概览 → 聚焦） | 帧 hash `bc4b44cc95d4` → `c33a66182217`（该取样区含 DOM 覆盖层；§5 已证明画布本身无可见像素，所以这个变化来自 pin/房间标签的投影位置与选中态，**不是几何像素证据**） |
| **冷启动复现** | 重载页面（等价冷启动）→「清单」出现 `item-row-40114`（`验收房间 · QA柜`，`余 28 天`）→ 点行 `locateItemIn3D`，toast `已定位：验收房间 · QA柜「…」`，帧 hash `bc4b44cc95d4` → `c33a66182217`（与入库后聚焦**同一相机位姿**，收敛 8512ms / fps≈38） |

取证：`screens/SCAN-03-3d-focus.png`（入库后聚焦：pin 高亮 + 特写模式 + 胶囊选中 + 抽屉内物品）、
`screens/SCAN-04-inventory-after-reload.png`（冷启动清单：共 1 件 + `验收房间 · QA柜` + 余 28 天）、
`screens/SCAN-05-3d-locate-after-reload.png`（清单点行后 3D 定位）、
`screens/SCAN-06-device-screencap.png`（`adb exec-out screencap` 设备帧缓冲交叉取证）。

### 4.5 收尾取证

`WebGL canvases=1 alive=1 lost=0`；`logcat FATAL=0`、`AndroidRuntime` 4 行全是
`ZygoteInit / RuntimeInit / uiautomator` 的正常启动退出行（无堆栈、无 `FATAL EXCEPTION`）；
`E chromium=25` 全部是自签反代握手的 `SSL error code 1, net_error -202`（测试装置噪声，与业务无关）。

---

## 5. ⚠ 端侧 3D 渲染：画布无可见像素（QA-BUG-040，P1，需开发方确认）

> **⚠ 已定性（2026-12-10，见 [`docs/qa/11-qa-bug-040-capture-path-artifact.md`](./11-qa-bug-040-capture-path-artifact.md)）**：
> 本节结论**不成立**，是**抓屏路径假象**——`page.screenshot()` / `Page.captureScreenshot fromSurface:true`
> 在 Android WebView 上不含 GPU 合成的 WebGL 层，2D 内容照常可见，所以「可见 vs 隐藏」必然 `diff=0`。
> 换用设备帧缓冲 `adb exec-out screencap -p` 后，画布区域差值为 **42%（39%–51%）**，画布外仅 0.014%；
> 页内 `gl.readPixels` / `toDataURL` / `drawImage` 三条通道同样证明画布在渲染。**产品代码无需修改**，
> `pnpm probe:3d` 已就地修正（详见 §11 §6）。下面 §5.1–§5.3 保留原始记录，仅作过程留档。

这是本轮**唯一的功能级发现**，也是本报告要重点讲清「3D 定位证据边界」的原因。

### 5.1 读数（`pnpm probe:3d`，可复现）

```console
$ cd tests/e2e-android && pnpm probe:3d
{
  "canvas": { "attrSize": [822,988], "cssSize": [411,494], "dpr": 2.625,
              "glVersion": "WebGL 2.0 (OpenGL ES 3.0 Chromium)",
              "glRenderer": "Android Emulator OpenGL ES Translator (Intel(R) Arc(TM) 140T GPU (48GB))",
              "contextLost": false, "canvasVisible": "visible" },
  "compositing": { "withCanvasHash": "20fe0a15cac9", "withoutCanvasHash": "20fe0a15cac9",
                   "total": 661500, "diff": 0, "diffRatioPercent": 0,
                   "canvasContributesPixels": false },
  "renderMetrics": [ { "frameMs": 0.5, "drawCalls": 20, "geometries": 14, "textures": 3 }, … ]
}
```

三组读数放在一起才说明问题：

1. **引擎确实在画**：`/telemetry/frontend` 上报 `drawCalls=20 / geometries=14 / textures=3`（拖动画布触发 tick 后捕获）；
2. **屏幕上看不见**：同一区域「画布可见」vs「`canvas.style.visibility='hidden'`」两张截图**逐像素相同**
   （`diff=0 / 661500`）——WebGL 画布对屏幕没有可见贡献；
3. **不是 GPU 后端特例**：`-gpu swiftshader_indirect`（层 2 的写法）与 `-gpu host`（Intel Arc 直通）读数一致；
   `adb exec-out screencap`（设备帧缓冲，绕开 CDP）同样看不到房间/柜体几何。

对照：桌面 golden 基线 `tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/02-bedroom-overview-android-golden-win32.png`
里同一场景（主卧 + 衣柜/书桌/床箱）渲染正常 → 说明**不是场景数据问题**，问题落在
「Android WebView（模拟器）合成/GL 路径」这一层。

### 5.2 影响与边界

- **对本轮验收的影响**：3D「定位/高亮」的可判定证据只能是**状态与投影**——
  pin 选中态、特写模式、储物格胶囊、抽屉内 `item-row`、以及相机位姿变化导致的帧 hash 变化
  （pin 位置由引擎相机矩阵投影而来），**不能**用「柜体多边形可见」作证；
- **对本轮结论的影响**：不改变「扫描闭环」判定（§0 Go），但它是**端侧渲染的 P1 缺口**，
  一旦层 3（真机）也不可见，3D 卖点等于没有；建议开发方优先复核；
- **它不由本 spec 引入**：本轮改动只有测试与文档；层 2 报告里 A4/A10 的「3D 渲染 PASS」依据是
  「canvas 存在 + `isContextLost()=false` + logcat 无 `context lost`」，**从未做过像素级断言**，本报告补齐了这个盲区。

### 5.3 最小下一步（交开发方）

1. 在真机（层 3 通道）跑一次同样的探针，确认是否只在模拟器出现；
2. 若真机同样不可见：在 `SpaceViewportEngine` 侧打印一次实际渲染目标（`renderer.getRenderTarget()`、
   `scene.children.length`、`camera.near/far`、`renderer.domElement` 的 `getContextAttributes()`），
   排查是否 `alpha:true` + 清屏/合成被 WebView 丢帧；
3. 复跑命令：`pnpm probe:3d`（输出可直接贴 issue）。

---

## 6. 本轮踩到的环境陷阱（都已写进 README §4 的坑表）

### 6.1 Android 12+ 精确闹钟默认拒绝 → 系统设置页抢焦点 → CDP 截图挂死

- 首轮表现：用例在 `waitForViewportIdle` 卡满 300s 超时；`dumpsys activity` 显示前台是
  `com.android.settings/.spa.SpaActivity`（「闹钟和提醒」设置页）；
- 真因：`expireDays=28 ≤ 30` 会走 `scheduleExpiryReminder`，`SCHEDULE_EXACT_ALARM` 在本包（targetSdk 35）
  上是默认拒绝，`@capacitor/local-notifications` 直接跳到系统设置页；系统页在前台时 WebView 停止合成，
  而 `waitForViewportIdle` 里的 `page.screenshot()` **没有超时** → 一直挂到用例超时；
- 处理：① 用例开头 `appops set com.stownest.app SCHEDULE_EXACT_ALARM allow`（等价用户在设置里打开开关）；
  ② 入库后如仍在系统页则 `BACK` 回 App（`device.dismissSettingsPage()`）；③ `waitForViewportIdle` 的截图加 15s 超时；
- 影响面：不改产品；A11 那轮之所以没撞上，是因为当时设备上的精确闹钟开关是开的。

### 6.2 登录 IP 限流（`429 TOO_MANY_REQUESTS`）

- 复跑第 3 轮时端侧登录失败，宿主侧 `POST /auth/login` 直接返回
  `429 {"code":"TOO_MANY_REQUESTS","message":"登录尝试过于频繁，请稍后再试"}`；
- 真因：当时 8080 上的后端**不是**用 README §2.1 的 4 项放开参数启动的（默认 `loginIpLimit=20/300s`），
  多轮端侧登录把它打满了；
- 处理：按 §2.3 用 5 个环境变量重启后端后复跑通过。**这条已写进复跑指引，属于环境前置，不是产品缺陷。**

### 6.3 Playwright `hasText` 正则不 trim

- 储物格胶囊按钮的 `textContent` 是 `"默认储物格 (1) "`（带尾随空格），用 `^…$` 锚定的正则匹配不到；
- 结论：`filter({ hasText: /…/ })` 里不要用 `$` 锚定，改用特征片段（本轮改成 `默认储物格\s*\(1\)`）。

### 6.4 反代进程生命周期

- `nohup` 起的 8443 反代随宿主 shell 退出会被回收，表现为整批用例 `ensureApiProxy` 报
  「宿主机 HTTPS 反代起不来」；复跑前先确认 `https://127.0.0.1:8443/api/v1/health` 与
  `http://127.0.0.1:8444/`（探针口）都在线。

---

## 7. 缺陷 / 观察清单

| ID | 级别 | 描述 | 复现步骤 | 期望 | 实际 | 证据 |
| --- | --- | --- | --- | --- | --- | --- |
| **QA-BUG-040** | **P1（端侧渲染，待确认）** | Android WebView（AVD API 37）里 3D 画布**无可见像素**：房间/柜体/家具完全不出现，只剩 DOM pin 与文字 | 装 debug 包 → 登录 → 回主界面 → `cd tests/e2e-android && pnpm probe:3d` | 画布对屏幕有可见贡献（`diff > 0`），能看到房间与柜体 | `drawCalls=20` 但 `diff=0/661500`（画布可见/隐藏两张截图逐像素相同）；`-gpu swiftshader_indirect` 与 `-gpu host` 一致；桌面 golden 同场景正常 | `artifacts/…/logs/probe-3d-compositing.txt`；`screens/SCAN-03/-05/-06`（pin、胶囊、物品列表在，几何不在） |
| OBS-1 | 低（产品现状） | 识别候选的 `bbox` 未在 UI 呈现（无框选/标注） | 扫描成功后观察弹窗 | 候选定位框可见（或产品明确不需要） | 只有回填表单 + toast；`bbox` 仅存在于接口/DTO | §4.2 |
| OBS-2 | 低（产品现状） | 候选的 `icon`（`pill`）与 `quantity` 不落库：服务端按 `expireAt` 派生 `sparkles/package`、`quantity` 恒 1 | 扫描 → 入库 → `GET /items` | 落库 icon 与候选一致（或产品明确现状） | `icon=sparkles`（候选 `pill`）、`quantity=1`；`CreateItemRequest` 无这两个字段 | §4.3 日志 `[SCAN][OBS-2]` |
| OBS-3 | 记录（依赖） | 签名 release 包不开 WebView 远程调试（`setWebContentsDebuggingEnabled(BuildConfig.DEBUG)`），端侧 harness 只能跑 debug 包；release 包的端侧验收需层 3 通道 | — | PM 决策是否补层 3 | 本轮按 debug 包执行，差异已写明 | §2.1 |
| ENV-1 | 环境前置 | 后端必须用 4 项限流放开 + `STOWNEST_AI_MODE=mock` 启动，否则多轮端侧登录 429 | 见 §6.2 | — | — | §6.2 |
| ENV-2 | 环境前置 | `SCHEDULE_EXACT_ALARM` 未授权时入库会跳系统设置页抢焦点 | 见 §6.1 | — | — | §6.1 |

---

## 8. 未覆盖（诚实清单）

| # | 项 | 原因 | 后续 |
| :-: | :--- | :--- | :--- |
| 1 | **签名 release 包**端侧验收 | release 无 devtools socket，CDP attach 不了 | 需层 3（真机 + Appium/uiautomator2 等） |
| 2 | 相机**原生**路径（系统拍照/相册选择器） | GUI 交互、不可重复，与本轮「不得依赖人工点击」冲突 | 层 3 手测留档；或给 debug 包加「选择图片」测试入口（需 PM 同意） |
| 3 | AI 配额/限流降级 UI（429 分钟级冷却、日限 100） | 需连打 5~10 次扫描，跨分钟边界易抖，且会污染 household 配额 | 单独立一条 spec（`store.lastAiScanError` 三分支） |
| 4 | 「换季候选」分支（`hintText` 含 围巾/冬/衣 → 单候选、`suggestedExpireDays=null`） | 本轮只跑默认分支（`expireDays=28`，能同时验 `expireAt`） | 加一条数据驱动用例即可 |
| 5 | 3D 场景几何是否可见 | 见 QA-BUG-040，端侧拿不到可见像素 | 交开发方确认（§5.3） |
| 6 | 拍照图片是否真的上传到对象存储 | 当前前端 `photoScan` **不发送** `imageUrl`（只发 `compartmentId + hintText`），后端 `photoObjectKey` 也未参与 | 属产品口径问题，建议 PM 明确「拍照识物是否要留原图」 |

---

## 9. 复跑指引

```powershell
# 1) 后端（5 个环境变量必带，见 §2.3）+ 8443 反代
# 2) 模拟器 + 装包
& "$env:ANDROID_HOME\emulator\emulator.exe" -avd Medium_Phone_API_37.0 -no-snapshot-save -gpu host -no-boot-anim -no-audio
adb -s emulator-5554 install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5554 shell am start -n com.stownest.app/.MainActivity
# 3) 跑用例（约 80s）
cd tests/e2e-android
pnpm install            # 首次；复用 ../e2e 的 @playwright/test
pnpm test:scan
# 4) 诊断（可选）
pnpm probe:3d
```

环境变量：`ANDROID_HOME`、`STOWNEST_AVD`、`STOWNEST_APK`、`STOWNEST_CDP_PORT`、`STOWNEST_HOST_API_BASE`、
`STOWNEST_DEVICE_API_BASE`、`STOWNEST_EVIDENCE_DIR`、`STOWNEST_TLS_P12`（全部有默认值，见 `src/env.ts`）。

**可重复性**：3 轮全绿（household 1188 / 1191 / 1197，itemId 40112 / 40113 / 40114），
候选、`bbox`、入库字段、帧 hash 完全一致；每轮新建账号，无残留依赖。
其间有 1 轮因后端未按放开参数启动而端侧登录 429（见 §6.2），属环境问题，修正后复跑通过——
该轮不计数，也没有把「环境跑挂」当成用例失败去放宽任何断言。

---

## 10. 证据清单

`docs/qa/artifacts/20261210-7293a1b/`

| 文件 | 说明 |
| --- | --- |
| `APK.sha256` | `c176eede…808923 *app-debug.apk`（APK 本体不入库） |
| `devices.txt` | AVD / API 37 / 分辨率 / 密度 / 时区 / WebView 版本 / GPU 模式 / 精确闹钟 appop / 后端与通道 |
| `logs/apk-size.txt` | 18,733,910 bytes |
| `logs/aapt2-badging.txt` | 包名 / 版本 / minSdk / targetSdk / 权限 |
| `logs/backend-jar.sha256` | 后端 jar sha256 `559984a2…8179c6` |
| `logs/spec-14-run.txt` | 用例完整输出（本报告 §4 的原始日志） |
| `logs/probe-3d-compositing.txt` | `pnpm probe:3d` 读数（QA-BUG-040 证据） |
| `screens/SCAN-01-scan-entry.png` | 扫描入口（`PhotoScanModal` + 目标位置 + 相机按钮） |
| `screens/SCAN-02-ai-candidates.png` | 识别候选（预览图 + 回填表单 + toast `AI (mock-agentscope-user) 识别到…`） |
| `screens/SCAN-03-3d-focus.png` | 入库后 3D 定位（pin 高亮 + 特写模式 + 胶囊 `默认储物格 (1)` + 抽屉内物品） |
| `screens/SCAN-04-inventory-after-reload.png` | 冷启动清单（共 1 件、`验收房间 · QA柜`、余 28 天） |
| `screens/SCAN-05-3d-locate-after-reload.png` | 冷启动后从清单定位到 3D |
| `screens/SCAN-06-device-screencap.png` | `adb exec-out screencap` 设备帧缓冲交叉取证 |

本机临时证据（不入库）：`.qa-artifacts/scan-final/*.png`（截图）、`.qa-artifacts/layer2/report.json`（Playwright JSON reporter，路径由 `playwright.config.ts` 固定）。
