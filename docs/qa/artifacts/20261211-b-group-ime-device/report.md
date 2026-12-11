# B 组 IME 端侧补证（模拟器 emulator-5554）— 2026-12-11

- 被验提交：**`a1cb638`**（= PR #49 head；已合入 master 为 `b3c8a5f`）
- 设备：`emulator-5554` / `sdk_gphone64_x86_64` / Android **16（API 36）** / `wm size 1080x2400` / `wm density 420`
  → WebView CSS 视口 **412×867 @ dpr 2.625**；输入法 = Gboard（`GoogleInputMethodService`）
- APK：`app-debug.apk` 18,793,497 B，`node scripts/android-build.mjs --variant debug`（BUILD SUCCESSFUL 1m5s）
  - **构建期附加 `VITE_USE_MOCK=true`**：宿主机 `:8080` 后端在本轮已下线（`/api/v1/health` = 000），
    为不改代码进入主界面，改用演示模式数据。键盘/IME 行为与后端无关（全部是原生事件 + CSS 变量 + 几何），
    故不影响本补证的效力；如需「真实后端 + 真实数据」版本，待后端恢复后重跑本目录 tools 脚本即可。
- 连接方式：`adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>` +
  `chromium.connectOverCDP(url, { noDefaults: true })`（与 `tests/e2e-android` 同一路数）；
  所有「点按」都是 **`adb shell input tap`（真实触摸）**，不是 CDP 合成点击。
  触摸坐标 = `css * dpr + WebView.screenY`（screenY 由 devtools 的 `description.screenY` 取，本次 63 / 24；
  `window.screenY` 在 WebView 里恒 0，不能用）。
- 取证脚本：`tools/measure-keyboard-rt.mjs`（读矩形/变量 + adb tap + screencap，原始 JSON 在 `logs/`）

## 1. 六项验收逐条结果

| # | 验收项 | 结果 | 数值 / 证据 |
| :-- | :--- | :--- | :--- |
| 1 | `keyboardWillShow`/`keyboardDidShow` 高度非 0 | **通过** | logcat：`[kb-inset] 1:keyboardWillShow:336` / `2:keyboardDidShow:336` / `recheck+250ms height=336`；收起 `3:keyboardWillHide:0` / `4:keyboardDidHide:0`（原文见 §2） |
| 2 | 保存条底边与键盘上沿 ≤2px | **通过（0.00px）** | bar `y=483 h=48 bottom=531`；`innerHeight 867 − --kb-h 336 = kbTop 531` → **差 0.00px**；`data-kb="open"`、`--kb-h=336px`；`[data-testid="tab-bar"]` **DOM 计数 0**（移除而非压缩） |
| 3 | 焦点输入框与键盘矩形不相交 | **通过** | input `y=59.8 bottom=103.8`，`kbTop=531` → 余量 **427.2px**；`keyboardDidShow+250ms` 再量：kbH 仍 336、余量仍 427.2、`inputIntersectsKeyboard=false` |
| 4 | 取消键收起键盘且不丢数据 | **通过** | 真实 tap 取消 → logcat `keyboardWillHide:0` + `keyboardDidHide:0`、`--kb-h=0px`、`data-kb` 移除、5-Tab 回 DOM（计数 1）；有未保存内容时弹出 `[data-unsaved-confirm]`（截图 02），「继续编辑」后输入值仍在 |
| 5 | 返回键 + 未保存 → 二次确认 | **不通过（缺陷 D1）** | 见 §3：第 1 次 BACK 只收 IME，第 2 次 BACK **直接结束 Activity 回桌面**，全程无 `[data-unsaved-confirm]`；IME 已收起时**单次 BACK 即退出** |
| 6 | 130% × 360×640 紧凑编辑 | **通过（含 2 项备注）** | 精确 360×640 CSS：`gridCols` 单列 = `297px`、`hasIconField/hasMoveSubmit/hasDeleteBtn/hasInCardSave` 全 false、`hasMoreFields=true`、`TabBar=0`、`barVsKb=0.00`、`inputAboveKb=193`；内容 212 vs 可视 210（差 2px ≈ 放得下）。备注见 §4 |

## 2. logcat 原文（真机 IME 事件）

fs=1.0、412×867、焦点 `item-edit-name`（真实 tap 拉起 Gboard）：

```text
12-11 04:45:25.219 I/Capacitor/Console( 3856): File: https://localhost/assets/index-BqNYzvEU.js - Line 121 - Msg: [kb-inset] 1:keyboardWillShow:336
12-11 04:45:25.649 I/Capacitor/Console( 3856): File: https://localhost/assets/index-BqNYzvEU.js - Line 121 - Msg: [kb-inset] 2:keyboardDidShow:336
12-11 04:45:25.936 I/Capacitor/Console( 3856): File: https://localhost/assets/index-BqNYzvEU.js - Line 121 - Msg: [kb-inset] recheck+250ms height=336
```

真实 tap「取消」后：

```text
12-11 04:48:01.079 I/Capacitor/Console( 3856): ... Msg: [kb-inset] 7:keyboardWillHide:0
12-11 04:48:01.423 I/Capacitor/Console( 3856): ... Msg: [kb-inset] 8:keyboardDidHide:0
```

四个事件全部来自 `@capacitor/keyboard` 的 `keyboardWillShow/DidShow/WillHide/DidHide`，
高度 336 = Android `WindowInsetsCompat.Type.ime()` 上报值（`adjustNothing` 下 WebView 不 resize，
`visualViewport` 保持不变 → 也验证了「取原生高度」这条设计）。

## 3. 缺陷 D1（端侧专属，网页 e2e 测不到）：硬件返回键不弹「放弃修改？」

**现象**：物品编辑卡片有未保存内容时按 Android 返回键（手势/按键），**不出现** `[data-unsaved-confirm]`，
而是直接把 Activity 结束、回到桌面 → 未保存内容被静默丢弃（正是 R4「禁止静默丢弃」要拦的形态）。

**两次独立复现（fs=1.0，412×867）**：

| 场景 | 第 1 次 BACK | 第 2 次 BACK |
| :--- | :--- | :--- |
| IME 打开中（键盘态） | 只收 IME：`keyboardWillHide:0`/`DidHide:0`，`--kb-h→0`，卡片仍在，`history.length=2`、`history.state={"stownestUnsavedGuard":true}` 仍在 | **退出 App 回桌面**，无确认层（截图 `07-back-2press-exited-to-launcher.png`） |
| IME 已收起（点分类框改内容、不聚焦） | —— | **单次 BACK 即退出 App**（截图 `08-back-single-press-ime-closed-exited-to-launcher.png`） |

**关键 logcat**（单次 BACK，IME 已收起、有未保存）：

```text
D/AutofillManagerService( 706): onBackKeyPressed()
D/Capacitor( 4972): App paused
D/Capacitor( 4972): App stopped
D/AutofillManager( 4972): onActivityFinished(): calling cancelLocked()
D/Capacitor( 4972): App destroyed
D/WindowOnBackDispatcher( 4972): sendCancelIfRunning: isInProgress=false ...
D/CoreBackPreview( 706): Window{... com.stownest.app/.MainActivity}: Setting back callback null
```

即：返回键走的是 **Activity 级 finish**，`popstate` 根本没到 Web 层（哨兵历史记录存在于
`history.length=2` + `history.state.stownestUnsavedGuard`，但没有被使用）。

**根因方向（未改代码，仅给判断）**：Android 13+ 走 `OnBackInvokedCallback`/`OnBackPressedDispatcher`
预测性返回；`BridgeActivity` 在「WebView 无可后退历史」时直接 finish。我们压的是
`history.pushState('')` 的**同 URL** 条目，WebView 的 `canGoBack()` 对同 URL 条目可能返回 false，
于是 Capacitor 判定「无历史可退」→ finish Activity。要修需要在原生侧注册返回键回调
（`@capacitor/app` 的 `backButton` 事件，或 `BridgeActivity` 里用
`OnBackPressedCallback` 包一层再 `evaluateJavascript` 问前端）并把「有未保存 → 取消这次返回」回传。
—— 具体修法请 PM/PO 定，我不擅自改。

**影响面**：仅硬件返回键/返回手势；应用内「取消 / X / 点遮罩」三条路径**都正常弹确认**（截图 02 为证），
所以不是 `[data-unsaved-confirm]` 组件本身的问题。09g B7 用 `Escape` 覆盖的是键盘/应用内路径，
测不到这条——这正是本次端侧补证的价值。

## 4. 130% × 360×640 紧凑编辑（两档视口都量了）

| 视口 | `--kb-h` | 保存条底 vs 键盘上沿 | 输入框余量 | 单列 | 低频字段 | 内容 vs 可视 |
| :--- | ---: | ---: | ---: | :--- | :--- | :--- |
| CSS **360×592**（`wm size 360x640` + `density 160`，系统状态/导航栏占 48） | 299 | `bottom=293` / `kbTop=293` → **0.00px** | 189px | `297px`（1 列） | icon/move/delete/卡内保存 全 false，`更多字段` true | **212 vs 162**（需 50px 内部滚动） |
| CSS **360×640**（`wm size 360x688` 补偿系统栏） | 299 | `bottom=341` / `kbTop=341` → **0.00px** | 193px | `297px`（1 列） | 同上 | **212 vs 210**（差 2px ≈ 放得下） |

截图：`11-compact-130-360x640-sheet.png`（360×592 卡片态）、`12-compact-130-360x640-keyboard.png`（键盘态）、
`13-compact-130-360x640-more-fields.png`（展开「更多字段」后 icon/删除 回来）、
`11b/12b-compact-130-640css-*.png`（精确 640 CSS 档）。

**备注 1（非缺陷，按 R4 口径属正常）**：`wm size 360x640` 是**物理**尺寸，Android 状态栏 + 导航栏吃掉 48px，
真实 CSS 视口是 360×**592**；此时紧凑卡片内容 212 > 可视 162，需要 50px 内部滚动才能看全「名称 + 数量」。
在 R4 的原始口径（CSS 640 高）下为 212 vs 210，等价于「刚好放得下」。若 PO 要求「592 CSS 也要一屏放下」，
需要再砍一层（例如把「更多字段」入口移进保存条右侧菜单），属改层级决定，等定。

**备注 2**：键盘态下截图 `12b` 可见卡片底边有一段被键盘盖住的其它内容——那是被编辑卡片遮住的面板本体
（`adjustNothing`：键盘浮在 WebView 之上，WebView 不 resize），不是布局溢出。

## 5. 三档 font_scale 实测（含一条口径纠正）

| `settings font_scale` | `html[data-fs-scale]` | `.text-body` 计算字号 | `document.body` 计算字号 |
| :--- | :--- | ---: | ---: |
| 1.0 | `100` | 14px | **16px** |
| 1.15 | `115` | 16px | **16px** |
| 1.3 | `130` | 18px | **16px** |

`document.body` 三档恒 16px —— 与规范 §7.2 **F3** 一致：`html/body/#app` 未声明 `font-size`，
**body 的 fontSize 不能作字号探针**（C7 曾错用，v1.3.1 已纠错）。本表同时给出 `.text-body` 的实测值作为有效证据。
每档都 `am force-stop` 后重开（让原生重新注入 `fontScale`），截图 `09a/09b/09c-fs{1_0,1_15,1_3}-default-size.png`。

## 6. 复原确认（已复原）

```text
$ adb shell wm size
Physical size: 1080x2400          # reset 后
$ adb shell wm density
Physical density: 420             # reset 后
$ adb shell settings get system font_scale
1.0                               # 已改回
```

App 重开后实测：`412×867 @ dpr 2.625`、`data-fs-scale=100`、`.text-body=14px`、
`--kb-h=0px`、`data-kb` 不存在、5-Tab 计数 1（截图 `14b-restored-fs100-default.png`）。
