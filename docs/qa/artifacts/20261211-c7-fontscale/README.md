# C7 端侧（Android WebView）字号档验证 · 20261211

> PO 判定：C 组 C7 只做了 `compileDebugJavaWithJavac` + e2e 注入，**不是空白，是没试**。
> 本目录是**原生路径**（真机/模拟器 `Configuration.fontScale` → 桥 → clamp → `html[data-fs-scale]`）的实测证据。
> 只加验证：`apps/` `tests/` `.github/` 零改动，golden / `maxDiffPixelRatio` / `ci-mobile.yml` 225280 一字未动。

- 仓库 / base：`asahouse/c7-fontscale-verify` @ `4dce020`（= origin/master，PR #47 合入后）
- 设备：`emulator-5554`（AVD `StowNest_API36_google`，Android API 36，物理 1080×2400 @ density 420）
- 包：debug APK（`node apps/mobile/scripts/android-build.mjs --variant debug`，`allowMixedContent=true`）
- 命令台账：`logs/commands.txt`；adb 全量命令与读回：`logs/adb-matrix.txt`

## 1. 结论

| # | PO 断言 | 结论 | 证据 |
| :-: | :--- | :--- | :--- |
| A1 | `font_scale` 各档 → `data-fs-scale` 与 `clamp(100, native, 130)` 一致 | **PASS** 8/8 格 | `fontscale-matrix.json` `rows[].clampOk` |
| A2 | 字号 token 逐档 14/16/18（body）、13/15/17（label）、12/14/16（caption）、11/13/14（micro） | **PASS** 8/8 格 | `rows[].tokensMatchTable` |
| A3 | `1.0→14px` / `1.15→16px` / `1.3→18px` / **`1.5→18px`（clamp 生效）** | **PASS**（读 `.text-body` 实测） | `rows[].textBodyComputed` |
| A4 | `getComputedStyle(document.body).fontSize` 同上 | **FAIL（口径问题，非 clamp 失效）**：`body` 恒为 `16px`，见 §4 | `rows[].bodyFontSize` |
| A5 | `1.5` 与 `1.3` 渲染一致（不继续放大） | **PASS**，且是**逐像素**级别 | `logs/pixel-diff.txt` |
| A6 | `1.5` 档逐屏不崩版 | **FAIL @ 1080×2400**（CSS 412 宽）：顶栏 `household-switcher` 压到 `alert-toggle-btn`，角色徽章被盖掉 | 见 §3 + `screens/defect-top-bar-*.png` |
| A7 | `textZoom=100` 生效（无「字涨布局不涨」错位） | **PASS** | §5 |

**一句话**：C7 的 clamp 在原生路径上**真的生效**（1.3 与 1.5 在状态栏以外**逐像素完全相同**），但 130% 在 **412 CSS 宽**的顶栏上会崩版，且 `document.body` 本身并不承载字号 token。

## 2. 四档 × 两屏实测值

屏幕 A：`wm size 360x640` + `wm density 160` ⇒ CSS 视口 **360×592**，dpr 1.0
屏幕 B：`wm size 1080x2400` + `wm density 420` ⇒ CSS 视口 **412×867**，dpr 2.625

| font_scale | 原生桥回读 | `data-fs-scale` | `--fs-body` | `.text-body` 实测 | `document.body` | 截图 |
| :-: | ---: | :-: | :-: | :-: | :-: | :--- |
| 1.0 | 1.0 | `100` | 14px | **14px** | 16px | `screens/fs1.0-360x640.png` / `fs1.0-1080x2400.png` |
| 1.15 | 1.15 | `115` | 16px | **16px** | 16px | `screens/fs1.15-*.png` |
| 1.3 | 1.3 | `130` | 18px | **18px** | 16px | `screens/fs1.3-*.png` |
| 1.5 | 1.5 | `130` | 18px | **18px** | 16px | `screens/fs1.5-*.png` |

两档屏幕数值完全一致（差异只在 CSS 视口与 dpr）。逐格明细（含 leaf 文本字号直方图、溢出/遮挡计数、顶栏 rect）见 `fontscale-matrix.json`。

## 3. 缺陷：130% 在 412 CSS 宽的顶栏遮挡（真缺陷，未修）

`font_scale=1.3`（以及被 clamp 到同一档的 `1.5`）在 **1080×2400 / density 420 ⇒ CSS 412 宽** 下：

| 量 | 1.0 | 1.15 | **1.3** | 1.5 |
| :--- | ---: | ---: | ---: | ---: |
| `household-switcher` 右缘 | 307 | 336 | **359** | 359 |
| `alert-toggle-btn` 左缘 | 304 | 304 | **304** | 304 |
| 两者相交 | 3px | 32px | **44px（整个按钮宽）** | 44px |
| 与 `search-toggle-btn` 相交 | 0 | 0 | **7px** | 7px |
| `household-role-badge` 被 `alert-toggle-btn` 压住 | 0 | 3px | **27px** | 27px |
| 徽章右缘 10% 处 `elementFromPoint` 命中 | `household-role-badge` | `household-role-badge` | **`alert-toggle-btn`** | `alert-toggle-btn` |

- 视觉表现：`主理人` 徽章被 `(!)` 按钮切成 `主理`，`⌄` 箭头整个消失；`QA-pkg03的…` 胶囊底色钻到两个圆形按钮下面（见 `screens/defect-top-bar-fs1.{0,15,1.3}-1080x2400-crop.png`）。
- 顶栏左侧集群容器（`div.flex.items-center.gap-2.min-w-0`）`scrollWidth` 100% 时 291 / 130% 时 **343**（`clientWidth` 280）——即 130% 溢出 63px。
- 360 CSS 宽（`<400`）不触发：品牌文字和角色徽章都被 C3 降级隐藏，`household-switcher` 右缘 182 远在 256 之前。
- **根因线索（未改动，仅记录）**：C3 只在 `w<400` 做降级，而 412 宽既显示品牌文字又显示角色徽章；`130%` 后左侧集群固定内容宽度超过可用宽度，且 C3 的断言口径是 `scrollWidth ≤ clientWidth`（**只查溢出、查不到绝对定位兄弟的相互遮挡**），所以 e2e 18 档全绿而真机 130% 视觉已崩。
- 复现：`settings put system font_scale 1.3` → `wm size 1080x2400` → `wm density 420` → 强杀重开 App → 看顶栏。
- 按任务书要求**先停手**：未改布局、未动 `TopOverlayBar.vue`，等 PO/协调者确认后再修。

## 4. A4 口径说明：`document.body` 恒为 16px

`apps/mobile/src/style.css` 的 `html, body, #app` 规则里**没有 `font-size`**，所以 `document.body` 的 computed font-size 就是浏览器默认值 16px，四档都不变。
字号阶梯只存在于 `--fs-*` token 与 7 个工具类（`.text-body` 等）上，实测 `.text-body` = 14/16/18/18，符合 PO 的意图。

- 首屏 147 个元素的**叶子文本全部带有 token 类**（`untokenizedCount=0`，8 格都一样），所以当前首屏没有「漏网 16px」。
- 风险提示（不阻塞）：将来若有文本节点忘记加 token 类，它会落在 `body` 的 16px 上且**完全不跟随系统字号**。若要彻底封死，可给 `body` 补 `font-size: var(--fs-body)`（属产品改动，本次未做）。

## 5. `textZoom=100` 生效证据

1. 源码：`MainActivity.configureFontScaleBridge()` 里 `webView.getSettings().setTextZoom(100)`，且 `WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)` 只对 debug。
2. **逐像素**：同一状态连拍两张 = **byte-identical**（噪声基线 0 差分像素）；`font_scale=1.3` 与 `1.5` 两帧的差异**全部落在状态栏**（bbox y 2–21 @360 / 5–56 @1080，就是时钟数字切换），**状态栏以下 0 个像素不同**。若 `textZoom` 跟着系统 1.5 放大，1.5 帧的文字会比 1.3 帧大约 15%，不可能像素全等。
3. computed font-size 全档位都是整数（14/16/18、13/15/17…），没有出现 `textZoom` 二次缩放常见的 21.7px 之类小数。
4. `1.0 → 1.15` 有 11.7%（360 屏）/ 9.5%（1080 屏）像素变化、`1.15 → 1.3` 有 12.4% 变化 —— 证明「该放大时确实放大」，不是开关没接上。

## 6. 目录

```
20261211-c7-fontscale/
├── README.md                     # 本文件
├── fontscale-matrix.json         # 8 格机器可读矩阵（body fontSize / data-fs-scale / token / 截图名 / 断言 / 像素差分 / 顶栏 rect）
├── screens/
│   ├── fs{1.0,1.15,1.3,1.5}-360x640.png      # 4 张
│   ├── fs{1.0,1.15,1.3,1.5}-1080x2400.png    # 4 张
│   └── defect-top-bar-fs{1.0,1.15,1.3}-1080x2400-crop.png   # 缺陷放大图（附加证据）
└── logs/
    ├── commands.txt              # 完整命令台账（含复原与复原读回）
    ├── adb-matrix.txt            # 8 格逐条 adb 命令 + 原始输出 + 就绪门禁读数
    ├── cdp-fs{1.0,1.15,1.3,1.5}-{360x640,1080x2400}.json   # CDP Runtime.evaluate 原文（8 份）
    ├── cdp-summary.txt           # 上面 8 份压成的一行一格式摘要
    ├── top-bar-overlap.txt       # 顶栏遮挡专项（命令 + 逐个控件 rect + 相交 + elementFromPoint）
    ├── top-bar-<screen>-fs<x>.json  # 上面用到的 CDP 原文（8 份）
    └── pixel-diff.txt            # 噪声基线与跨档像素差分原始输出
```

## 7. 设备复原

跑完立即执行并读回验证：`settings put system font_scale 1.0`、`wm size reset`、`wm density reset`、`am force-stop com.stownest.app`、`adb forward --remove-all`；
读回 `1.0 / Physical size: 1080x2400 / Physical density: 420`，与上手前一致（日志见 `logs/commands.txt` §6）。

## 8. 红灯自查

- 未动 golden 基线、未动 `maxDiffPixelRatio`、未动 `ci-mobile.yml` 的 225280 —— `git status --porcelain` 只有本目录一条 `??`。
- 探针（`cdp-eval.mjs` / `probe.js` / `probe-topbar.js` / `count.mjs` / `diff-raw.mjs` / `crop.mjs` / 两个 runner）全部落在 `.qa-tmp/`（已 gitignore），**不入库**。
- 未占用 5173/5174/5175/4173，未起 vite/Playwright，未动宿主 8080（只读过 `/api/v1/health` 判断后端在线）。
