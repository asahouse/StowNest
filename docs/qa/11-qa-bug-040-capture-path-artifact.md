# QA-BUG-040 定性：Android WebView 3D 画布「无可见像素」是抓屏路径假象，不是产品缺陷

| 项目 | 值 |
| --- | --- |
| 角色 | 开发侧定性 worker（只做定性 + 工具修正，不改业务代码） |
| 被测基线 | `origin/master 7293a1b` |
| 交付分支 | `asahouse/3d-visibility` |
| 被测包 | debug APK `versionName 0.1.0` / `versionCode 1`，SHA-256 `c176eede…8923`（与 `docs/qa/10-…` 同一包，未重装、未重编） |
| 设备 | AVD `Medium_Phone_API_37.0`（Android 17 / API 37 / x86_64 / 1080×2400 / 420dpi / dpr 2.625），`-gpu host`（Intel Arc 140T） |
| WebView | Chrome/145.0.7632.218 |
| 时间 | 2026-12-10 13:00–13:10（宿主时区 America/Los_Angeles） |
| 证据 | `docs/qa/artifacts/20261210-3d-visibility/`（`logs/` 原始输出 + `screens/` 截图） |
| 工具 | **就地修正** `tests/e2e-android/tools/probe-3d-compositing.mjs`（命令与 `pnpm probe:3d` 不变） |

---

## 0. 一句话结论

**QA-BUG-040 是「测量假象」，不是缺陷：3D 画布在设备屏幕上一直是可见的，用户在 AVD 上能看到主卧/柜体几何；
`diff=0 / 661500` 是 `Page.captureScreenshot fromSurface:true`（即 Playwright `page.screenshot()`）这条抓屏路径
抓不到 WebGL 合成层造成的假阴性。产品代码一行未改。**

判定依据（四条互不依赖的通道，全部打在**页内 / 设备帧缓冲**上，不依赖 screencap 抓 GL）：

| # | 通道 | 读数 | 说明 |
| :-: | :--- | :--- | :--- |
| 1 | 页内 `gl.readPixels`（draw 后 microtask 全缓冲） | 非透明像素 **52.12% / 89.80%**，采样色数 57–87，中心像素 `(139,130,116)`/`(133,126,114,255)`（暖木地板色） | 引擎真的把房间画进了自己的后备缓冲 |
| 2 | 页内 `canvas.toDataURL('image/png')` | **41–57 KB PNG**（`41,257`/`57,623` 字节），逐帧变哈希（`fbe6b818dfeb` / `e19e766e25c1`→`8d9e9f04720d`） | 后备缓冲里确实是一张有内容的图 |
| 3 | 页内 `drawImage(canvas)` → 2D 回读 | 非透明 **52.12%**，采样色数 96，中心像素同 (1) | 第三条独立通道，结论一致 |
| 4 | **设备帧缓冲**（`adb exec-out screencap -p`）「画布可见 vs 隐藏」 | 画布区域 **diff = 593,825 / 1,400,760 = 42.39%**；画布外区域 **0.0139%**（仅状态栏时钟/文本噪声）。多轮实测区间 39%–51%（随相机位姿变化） | 用户真正看到的像素里，画布贡献了近半个屏幕 |
| ✗ | `Page.captureScreenshot fromSurface:true`（原探针用的路径） | 画布区域 diff **0 / 1,404,436**，画布外 **0** | 同一次运行、同一帧，这条通道永远读 0 → 假象来源 |

---

## 1. 先钉死"是不是抓屏路径的锅"：三画布判别器

光有"页内能看到 / 截屏看不到"还不够——那只能说明两者不一致。要证明**不一致来自通道而不是产品**，做如下对照：
在**同一个 WebView、同一个页面**里叠三个 `position:fixed; z-index:2147483647` 的标记画布，其它条件完全相同，只差绘制方式：

| 标记 | 画法 | 页内 `readPixels` | `adb screencap` | CDP `fromSurface:false` | CDP `fromSurface:true`（原探针） |
| :-: | :--- | :--- | :--- | :--- | :--- |
| M1 | **2D canvas** 填蓝 `#0000ff` | `(0,0,255,255)` | **`(0,0,255,255)` ✅** | `(0,0,255,255)` ✅ | `(0,0,255,255)` ✅ |
| M2 | **WebGL** canvas，`alpha:true`，清屏红 | `(255,0,0,255)` | **`(255,0,0,255)` ✅** | `(255,0,0,255)` ✅ | `(0,0,0,255)` ❌ **黑** |
| M3 | **WebGL** canvas，`alpha:false`，清屏绿 | `(0,255,0,255)` | **`(0,255,0,255)` ✅** | `(0,255,0,255)` ✅ | `(0,0,0,255)` ❌ **黑** |

原始输出：`logs/discriminator-markers.json`；截图：`screens/marker-cdpFromSurfaceTrue.png`（红/绿两格是黑的）、
`screens/marker-adbScreencap.png`、`screens/marker-cdpFromSurfaceFalse.png`（三格齐全）。

这张表可以一次排除三类猜测：

1. **不是"模拟器 GPU 画不出 WebGL"**：M2/M3 在设备帧缓冲里颜色分毫不差；
2. **不是 `alpha:true` / 预乘 alpha 的问题**：`alpha:true` 与 `alpha:false` 表现完全一致（两格都只在 `fromSurface:true` 里消失），
   §5.3 里"是否 `alpha:true` + 合成被丢帧"的猜测可以划掉；
3. **不是产品代码的问题**：M1–M3 只是 30 行原生 WebGL，跟 `SpaceCanvas.vue` / `SpaceViewportEngine` 无关，
   而它们照样在**同一条抓屏通道**上消失。**凡是在这条通道上得到 0 的断言都不成立。**

`fromSurface:true` 抓的是浏览器 **surface 的快照**，在 Android WebView 上这条路径**不包含 GPU 合成出来的 WebGL 层**
（DOM/2D 内容照常在里面）。`fromSurface:false` 与 `adb screencap` 走的是合成后的帧，两者像素一致。

---

## 2. 页内像素证据（原始输出）

### 2.1 方法上必须先避开的第二个陷阱：`preserveDrawingBuffer:false`

three.js 的上下文属性（实测）：`{alpha:true, antialias:true, depth:true, premultipliedAlpha:true, preserveDrawingBuffer:false, stencil:false}`。
`preserveDrawingBuffer:false` 意味着**帧提交后后备缓冲会被清空**，因此"随手在 `rAF`/定时器里 `readPixels`"会读到全 0：

| 读法 | 非透明像素 | 采样色数 | 中心像素 | 结论 |
| --- | --- | --- | --- | --- |
| 朴素 `requestAnimationFrame` 里 `readPixels` | **0%** | **1** | `(0,0,0,0)` | ❌ 假"空白" |
| 挂在 `drawElements/drawArrays` 之后 `queueMicrotask` 里读 | **52.12%** | 57 | `(139,130,116,255)` | ✅ 真值 |

也就是说，**"页内 readPixels 也是空的"这条常见反驳不成立**——只要读法正确（在帧提交之前读），画面就在。
`logs/probe-3d-compositing-updated.txt` 里 `inPageEvidence.naiveRafReadPixels` 与
`inPageEvidence.readPixelsAfterDraw` 就是同一帧的两种读法对照（旧字段名 `sample.readPixels` 同义）。

### 2.2 `gl.readPixels` 全缓冲（draw 后 microtask，822×988 = 812,136 px）

```json
{
  "bufferSize": [822, 988],
  "clearColorRGBA": [0, 0, 0, 0],
  "alphaNonZeroPercent": 89.7954,
  "distinctColorsSampled": 87,
  "centerPixel": [133, 126, 114, 255],
  "corners": { "tl": [139, 130, 116, 255], "tr": [139, 130, 116, 255], "bl": [0, 0, 0, 0], "br": [0, 0, 0, 0] },
  "contentBBox": { "minX": 0, "minY": 0, "maxX": 821, "maxY": 904 }
}
```

> 右上/左上角是 `(139,130,116,255)`（墙/地板），左下/右下角 `(0,0,0,0)`——那是**相机视锥外**的透明区域，
> 不是"没画"：它下面透出的是 `.studio-grid` 的 CSS 网格（见 §4 的 `topOfStackAtCenter`）。89.8% 的像素非透明、内容包围盒几乎满屏。

### 2.3 `canvas.toDataURL()`（同一 microtask 内，连拍 5 帧）

```json
[ {"length":76326,"bytes":57245,"sha1_12":"e19e766e25c1"},
  {"length":76326,"bytes":57245,"sha1_12":"e19e766e25c1"},
  {"length":61718,"bytes":46289,"sha1_12":"75bdfb247d07"},
  {"length":63478,"bytes":47609,"sha1_12":"955f30816ed1"},
  {"length":61134,"bytes":45851,"sha1_12":"8d9e9f04720d"} ]
```

PNG 长度 45–57 KB（不是空图那种几百字节），哈希随相机缓动逐帧变化 → 不是静态贴图，是实时渲染。
最新一轮（修正后的 `pnpm probe:3d`）：`{"chars":55034,"approxBytes":41276,"pngBytes":41257,"sha1_12":"fbe6b818dfeb"}`。
落盘图：`screens/canvas-toDataURL.png`（人眼可见主卧 + 柜体）。

### 2.4 `drawImage(canvas)` → 2D 回读（第三条通道）

```json
[ {"nonClearAlphaPercent":89.7954,"distinctColorsSampled":128,"center":[133,126,114,255]},
  {"nonClearAlphaPercent":89.7475,"distinctColorsSampled":118,"center":[133,126,114,255]}, … ]
```

---

## 3. 正确的合成对照（设备帧缓冲 = 用户看到的像素）

原来那条"画布可见 vs `visibility:hidden`"的思路是**对的**，错的只是抓屏通道。换成 `adb exec-out screencap -p` 后重做：

```console
$ cd tests/e2e-android && pnpm probe:3d          # 修正后的探针，命令不变
…
"compositing": {
  "captureChannel": "adb exec-out screencap -p",
  "clip": { "x": 0, "y": 0, "width": 411, "height": 494 },
  "withCanvasHash": "1334ad71a145",
  "withoutCanvasHash": "70e643dfae66",
  "imageSize": [1080, 2400],
  "outsideCanvasRegion": { "total": 1191240, "diff": 166, "diffPercent": 0.0139 },
  "total": 1400760,
  "diff": 593825,
  "diffRatioPercent": 42.393,
  "control": {
    "captureChannel": "CDP Page.captureScreenshot fromSurface:true（Playwright page.screenshot）",
    "imageSize": [1082, 2402],
    "outsideCanvasRegion": { "total": 1194528, "diff": 0, "diffPercent": 0 },
    "total": 1404436,
    "diff": 0,
    "diffRatioPercent": 0
  }
},
"verdict": {
  "userCanSee3d": true,
  "canvasContributesPixels": true,
  "screenshotPathShowsContribution": false
}
```

（完整输出：`logs/probe-3d-compositing-updated.txt`；修正**前**同一台设备的输出见 `logs/probe-3d-compositing-legacy.txt`。）

关键点：

- **画布区域 42.39% 的像素因为隐藏画布而改变** → 画布对屏幕有实质性贡献（不是"有 1 个像素的差异"）；
- **画布外区域只有 0.0139% 变化**（状态栏时钟文本），说明这次对照本身是稳定的、0 差值在这个通道里才是可信的 0；
- 同一次运行里 `fromSurface:true` **画布内外都是 0** —— 这正是原报告 `diff=0/661500` 的复现，
  而且是**一边 42.39% / 一边 0%** 的同一时刻同一帧。

人眼证据（`screens/`）：

| 文件 | 内容 |
| --- | --- |
| `adb-canvas-visible.png` | 设备帧缓冲：主卧地板/墙体/衣柜/红色储物格清晰可见（= 用户在 AVD 上看到的样子） |
| `adb-canvas-hidden.png` | 同一帧、`canvas.style.visibility=hidden` 后：3D 全部消失，只剩 `.studio-grid` 网格 + DOM pin |
| `cdp-fromSurface-true-canvas-visible.png` | **画布明明是可见的，却是纯网格**（原探针的"证据"长相） |
| `cdp-fromSurface-false-canvas-visible.png` | 同 CDP 会话换 `fromSurface:false`：3D 又回来了 |

### 3.1 稳定性（3 轮，无交互，`logs/stability-3rounds.json`）

| 轮 | `adb screencap` 画布区域 | `fromSurface:false` | `fromSurface:true` |
| :-: | :--- | :--- | :--- |
| 0 | 木质像素 73.60% / 网格 24.88% | 73.37% / 25.11% | **2.31% / 94.86%** |
| 1 | 73.60% / 24.88% | 73.37% / 25.10% | **2.31% / 94.81%** |
| 2 | 73.60% / 24.87% | 73.37% / 24.98% | **2.31% / 94.90%** |

三通道各自的读数在 3 轮里完全稳定；差异只出现在「哪条通道」上。

### 3.2 冷启动（页面 reload 后、**零交互**）也可见（`logs/cold-reload-no-interaction.json`）

为了排除"要拖一下才出现"这种可能，新建了一个 QA 专用账号（`qa2d3d36824865`，household `1018`，room `208`，
家具 `2009`），把 token 写进 `localStorage` 后 `page.reload()`，**不碰画布**，只抓设备帧缓冲：

| 时刻 | adb screencap | fromSurface:false | fromSurface:true |
| --- | --- | --- | --- |
| reload + 3 s | **木质 47.03%** / 网格 50.92% | 46.79% / 51.16% | 1.35% / 96.33% |
| reload + 12 s | 47.03% / 50.92% | 46.79% / 51.16% | 1.35% / 96.33% |
| 再 `adb shell input swipe` 后 | 47.38% / 50.53% | 47.14% / 50.77% | 1.35% / 96.33% |

冷启动第一帧就有 3D，交互与否不影响可见性。

---

## 4. 其它被点名的检查项（逐条给读数）

`logs/probe-3d-compositing-updated.txt` → `canvas`（页内实测）：

| 检查项 | 实测 | 判定 |
| --- | --- | --- |
| canvas 属性尺寸 / CSS 尺寸 / rect | `822×988` / `411×494` / `rect {x:0,y:0,w:411,h:494}` | 正常（非 0 宽高，未被压缩） |
| computed style | `display:block; visibility:visible; opacity:1; transform:none; position:static; z-index:auto; background:rgba(0,0,0,0)` | 正常 |
| 是否被 `position:fixed` 兄弟层盖住 | `elementsFromPoint(中心)` 栈顶 = `canvas`，其下才是 `div.absolute.inset-0.z-10`（SpaceCanvas 容器） | **未被遮挡** |
| `SpaceCanvas` 挂载条件 | `onMounted` 里 `if (!canvasRef.value \|\| !stageRef.value) return` —— 画布既已存在且 `contextLost=false`，说明三条 ref 都拿到了 | 正常 |
| WebView 硬件加速 | App 层只有一个 surface（`SurfaceFlinger --list` 里 `com.stownest.app/com.stownest.app.MainActivity`），`gfxinfo` 有 HWUI 帧记录；WebView 渲染走 GPU | 正常 |
| 上下文/渲染器 | `WebGL 2.0 (OpenGL ES 3.0 Chromium)` / `Android Emulator OpenGL ES Translator (Intel Arc 140T)` / `isContextLost()=false` | 正常 |
| 背景来源 | 画布 `background:rgba(0,0,0,0)`，祖层 `.studio-grid` 提供 `rgb(243,241,236)` + 点阵 | 解释"看不见=透出网格"的观感 |

> 也就是说：**DOM pin 可见 + 画布区域全是网格** 这个观感，是"画布被隐藏/被覆盖/尺寸为 0"之外的第四种情况——
> "抓屏通道把它丢了"。以上七项里没有任何一项支持真缺陷。

---

## 5. 与 QA 报告的差异点（如实记录）

1. `docs/qa/10-…` §5.1 的读数（`withCanvasHash == withoutCanvasHash`、`diff=0/661500`）**可 100% 复现**——
   用同一版 `tools/probe-3d-compositing.mjs` 在本次环境下重跑，输出与历史文件逐字段一致
   （`logs/probe-3d-compositing-legacy.txt`：`withCanvasHash=withoutCanvasHash=85ddb92234f6`、`diff=0/661500`、
   `drawCalls=20 / geometries=14 / textures=3`）。**差异不在读数，在解释**：那 0 是通道造成的，不是产品造成的。
2. §5.1 第 3 条"`-gpu swiftshader_indirect` 与 `-gpu host` 读数一致"——两条读数来自**同一条盲通道**，
   因此不构成"与 GPU 后端无关"的证据。本次只在 `-gpu host` 下用正确通道验证（可见）；swiftshader 需要换机重启，
   本次未复测，**若要对 GPU 后端下结论，必须用本工重跑两种模式**。
3. §5.1 末段"`adb exec-out screencap`（设备帧缓冲，绕开 CDP）同样看不到房间/柜体几何"——**本次无法复现**：
   在同一个模拟器实例、同一个 APK 上，`adb screencap` 的画布区域 40–73% 是房间色（§3、§3.1、§3.2），
   冷启动零交互也可见。历史那次设备帧缓冲截图（`SCAN-06-device-screencap.png`）**保留原样，作为未复现的单次观察**记录，
   不据此下"用户看不到"的结论；若再次出现，用 `pnpm probe:3d:visible`（本次新增）按 §6 复现即可定性。
   可疑机制：设备帧缓冲抓取发生在 WebView surface 尚未提交新帧的时刻（例如窗口不可见/被遮挡导致帧节流），
   此时 2D 内容可能已是新帧而 GL 层仍是空帧——**这只是假设，本次没有证据，故不作为结论**。

**给 PM 的口径建议**：QA-BUG-040 从 P1 缺陷栏移出，改为"测试方法缺陷（已修）"；§5 的
「3D 定位的可判定证据只能是状态与投影」这条自我限制可以解除——画布像素本身就能作证（用 `adb screencap`）。

---

## 6. 复跑指引（本次交付的工具）

工具**沿用原路径与原命令**，只把测量方法改对：`tests/e2e-android/tools/probe-3d-compositing.mjs` / `pnpm probe:3d`。

```console
# 前置：AVD 已起、debug 包已装并处于 3D 空间、后端 + 8443 反代在跑
$ adb devices                                     # emulator-5554  device
$ adb forward tcp:9222 localabstract:webview_devtools_remote_<webview pid>

$ cd tests/e2e-android
$ pnpm probe:3d                                   # = node tools/probe-3d-compositing.mjs
# 退出码 0 = 画布对设备帧缓冲有可见贡献；1 = 真的没有（这时才值得怀疑产品渲染）
# 截图落 tests/e2e-android/.probe-3d/（已 gitignore，可用 STOWNEST_PROBE_OUT 改）
```

输出（一份 JSON）包含：

| 键 | 内容 |
| --- | --- |
| `canvas` | 尺寸 / `rect` / `dpr` / computed style / `elementsFromPoint` 遮挡检查 / 上下文属性 / 渲染器 |
| `inPageEvidence.naiveRafReadPixels` | **陷阱对照**：朴素 rAF 读法（`preserveDrawingBuffer:false` → 全 0） |
| `inPageEvidence.readPixelsAfterDraw` | 挂在 draw 后 microtask 的全缓冲统计（非透明像素比例 / 采样色数 / 中心与四角像素） |
| `inPageEvidence.drawImageReadback` | `drawImage(canvas)` → 2D 回读 |
| `inPageEvidence.toDataURL` | PNG 长度 / sha1（PNG 落盘 `canvas-toDataURL.png`） |
| `compositing` | **设备帧缓冲**（`adb screencap`）的「可见 vs 隐藏」差值 + 画布外区域的稳定性对照 |
| `compositing.control` | **假象对照**：`fromSurface:true` 的同口径差值（恒为 0） |
| `verdict.userCanSee3d` | 判据：设备帧缓冲里画布区域差值 > 1% |
| `renderMetrics` | 拖动画布后 `/telemetry/frontend` 上报的 `drawCalls/geometries/frameMs`（未变） |

### 6.1 对原探针的改动（就地，最小）

原文件在 `asahouse/p0-1-scan-flow-android-verify` 合并进 master（PR #29）后，本次**直接修正原文件**，
保留原有的键名口径（`withCanvasHash / withoutCanvasHash / total / diff / diffRatioPercent`）与 telemetry 采集：

| 改动 | 内容 |
| --- | --- |
| 取图通道 | `page.screenshot({clip})` → `adb exec-out screencap -p`（并新增 `captureChannel` 字段写清通道） |
| 新增 | `compositing.control`：同一次运行里用 `fromSurface:true` 再算一遍，把"假象"钉死在输出里 |
| 新增 | `compositing.outsideCanvasRegion`：画布外区域的差值（稳定性对照，应为 0） |
| 新增 | `inPageEvidence.*`：`readPixels`（正确读法 + 陷阱读法）、`drawImage` 回读、`toDataURL` 落盘 |
| 新增 | `verdict` + **退出码**（0/1），便于 CI 或脚本判读 |
| 新增 | `canvas.computedStyle` / `canvas.topOfStackAtCenter`：把"是否被遮挡 / 是否 0 尺寸"变成读数 |
| 不变 | `canvas.*`（尺寸/渲染器/contextLost）、`renderMetrics`（拖拽触发的 telemetry） |

## 7. 代码改动面

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| `tests/e2e-android/tools/probe-3d-compositing.mjs` | 修正 | 合成对照改用设备帧缓冲；补页内三条证据、假象对照、遮挡检查、退出码 |
| `docs/qa/11-qa-bug-040-capture-path-artifact.md` | 新增 | 本报告 |
| `docs/qa/artifacts/20261210-3d-visibility/**` | 新增 | 原始输出 + 截图 |
| `.gitignore` | +1 行 | `tests/e2e-android/.probe-3d/`（探针截图落地目录，不入库） |
| `docs/qa/10-…` | +6 行 | 在 §5 顶部加**更正提示**指向本文（不改动其原始读数与过程记录） |

- **业务代码零改动**：`apps/mobile/src/components/SpaceCanvas.vue`、`SpaceViewportEngine`、`HouseholdEventBroker` / SSE 一行未碰
  （后者另有 worker 在改 `#21`，本次完全避让）；
- **golden 基线零改动**：`git diff --name-only origin/master -- tests/e2e/specs` 为空（见 `logs/change-scope.txt`）。

```console
$ git diff --stat origin/master      # 见 logs/change-scope.txt
 .gitignore                                         |   2 +
 docs/qa/10-stage3-scan-flow-android-verify.md      |   6 +
 docs/qa/11-qa-bug-040-capture-path-artifact.md     | 309 +++++
 docs/qa/artifacts/20261210-3d-visibility/**        | 新增（logs + screens）
 tests/e2e-android/tools/probe-3d-compositing.mjs   | 345 +++++++++---
$ git diff --name-only origin/master -- apps/ tests/e2e/specs
(空 = 业务代码与 golden 基线零改动)
```

## 8. 未覆盖 / 诚实清单

1. **未在真机（层 3）复测**：本次只有 AVD；不过结论只依赖"通道 vs 通道"的对照与页内读回，真机上预期同样成立，
   一旦层 3 通道可用，跑一次 `pnpm probe:3d:visible` 即可确认。
2. **未复测 `-gpu swiftshader_indirect`**（换 GPU 后端要重启模拟器，会打断其他 worker 的运行中会话）。
3. **历史 `SCAN-06` 设备截图"看不到几何"没有复现**，也没有解释（§5 第 3 条）。它是单次观察，
   不足以支撑"用户在设备上看不到 3D"的结论，但也不应被抹掉——保留在 `docs/qa/artifacts/20261210-7293a1b/` 原处。
4. **`fromSurface:true` 为什么在 Android WebView 上不含 WebGL 层**：本次只做了行为验证（三画布判别器），
   没有深挖 Chromium 侧实现（WebView surface 快照 vs 显示合成器输出）。对定性足够，对"能不能修 Chromium"不够。
