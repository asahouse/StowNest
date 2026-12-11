# C7 端侧（Android WebView）字号档验证 · 20261211

> PO 判定：C 组 C7 只做了 `compileDebugJavaWithJavac` + e2e 注入，**不是空白，是没试**。
> 本目录是**原生路径**（真机/模拟器 `Configuration.fontScale` → 桥 → clamp → `html[data-fs-scale]`）的实测证据。
> 第一轮只加验证（`apps/` 零改动）；第二轮按 PO 定口径修 F1（`style.css` + `TopOverlayBar.vue` 各一处），golden 基线 / `maxDiffPixelRatio` / `ci-mobile.yml` 225280 仍一字未动。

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
| A6 | `1.5` 档逐屏不崩版 | 修前 **FAIL @ 1080×2400**（CSS 412 宽）：顶栏 `household-switcher` 压到 `alert-toggle-btn`，角色徽章被盖掉 → **已按方案 A 修复，修后 PASS**（见 §5.1） | 修前 §3 + `screens/defect-top-bar-*.png`；修后 `screens-postfix/` + `logs-postfix/` |
| A7 | `textZoom=100` 生效（无「字涨布局不涨」错位） | **PASS** | §5 |

**一句话**：C7 的 clamp 在原生路径上**真的生效**（1.3 与 1.5 在状态栏以外**逐像素完全相同**）；130% 在 **412 CSS 宽**顶栏的崩版（F1）已按 PO 方案 A 修复并在真机复测通过；`document.body` 不承载字号 token，运行时兜底因 golden 门禁未过未入本次变更（§5.1.2）。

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

## 5.1 第二轮（PO 定口径后）：F1 修复 + 回归 + golden 闸门

### 5.1.1 F1 修复（方案 A：130% = 品牌文字隐藏档）

- 改动：`style.css` 加 `html[data-fs-scale="130"] [data-testid="brand-label"]{display:none}`；`TopOverlayBar.vue` 给
  `household-switcher` 补 `aria-label="切换屋企：<屋企名>，当前角色<角色>"`。
- 先红后绿：`logs/f1-red-before-fix.txt`（修前，412×130% 切换器∩信息按钮 36×36、徽章被 `elementFromPoint` 打到信息按钮）
  → `logs/f1-green-after-fix.txt`（修后，`overflow/intersects/occluded` 全空 + 几何数值）。
- 用例：`tests/e2e/specs/09e-c-group-5x3.spec.ts` 新增「C7/F1 顶栏遮挡 412×130% / 360×130%」，
  溢出类（`scrollWidth ≤ clientWidth`）与遮挡类（矩形相交 + 三点 `elementFromPoint`）**分开断言**。
- `09e` 全量 30 passed（`logs/f1-fix-09e-full.txt`）；回归 01+09+09b+09d = **196 passed / 0 failed / 704 skipped**（`logs/f1-fix-regression.txt`）。

### 5.1.2 golden 闸门（PO：任何像素变化就停手）

| 变更 | 结果 | 文件 |
| :--- | :--- | :--- |
| F1 修复 | **18/18、failed=0、skipped=0**，10 passed | `logs/golden-gate-f1only.txt` |
| `body/#app { font-size: var(--fs-body) }` 运行时兜底 | **红**：`09-state-viewer-readonly` 5940 px / ratio 0.02 > 0.015，汇总 17/18 → **未入本次变更** | `logs/golden-gate.txt`、`golden-gate/*.png` |

- 归因：pristine 下该 state `failed=0`；只贴 `body/#app` 那 4 行即复现 5940 px ⇒ 差异 100% 来自兜底，F1 贡献 0。
- 机制：VIEWER 只读态提示条没有 token 类，兜底后 16px→14px，提示条变矮导致下方列表整体上移（diff 图从该行往下全红）。
- 三个可选出路（等 PO 定）：① 批准只重定这 1 张；② 先给该提示条补 token 类（基线仍需重定一次）；③ 放弃兜底，改静态门禁。
- 为什么**连 `html` 都不能写**：Tailwind `--spacing: .25rem`、`.p-3{padding:calc(var(--spacing)*3)}`，
  改 root 字号会把所有间距/尺寸按比例缩放（root 14px ⇒ p-3 由 12px 变 10.5px）。

### 5.1.3 修后端侧重跑（emulator-5554，4 档 × 2 屏）

`screens-postfix/` + `logs-postfix/`：130%（1.3 与 1.5）下切换器右缘 293 vs 信息按钮左缘 304 ⇒ **间隙 +11px、相交 0**，
角色徽章完整可见（右缘 265）、`elementFromPoint` 命中徽章；360 宽四档均 gap 74。残留：115% 档 `⌄` 箭头仍被信息按钮圆面盖住（≈28px），待 PO 定是否扩到 115%。

## 5.2 第三轮（PO 2026-12-12）：品牌文字显隐改成规则式实测

- 删除枚举：`html[data-fs-scale="130"] [data-testid="brand-label"]` 与品牌文字的 `hidden min-[400px]:inline`。
- 新判据（唯一一条）：把品牌文字渲染出来，顶栏这一行放得下就显示、放不下就隐藏。
  实现：`TopOverlayBar.vue` 的 `decideBrandCompact()`（`data-brand-measure` 测量态 + `ResizeObserver` + rAF 去抖），
  CSS 侧 `[data-brand-compact="true"]` 隐藏 / `[data-brand-measure="true"]` 强制显示。
- 四格回归（先红后绿）：412×115 / 412×130 / 390×115 / 390×130。
  - 红（源码换成枚举版 a24157b 后重跑）：`logs/f1b-red-before-rulefix.txt`（1 failed / 3 passed，412×115 相交 35.4×36、徽章取样点命中信息按钮）
  - 绿：`logs/f1b-green-after-rulefix.txt`（4 passed；溢出 47/67px ⇒ 隐藏，溢出 0 ⇒ 显示）
  - 09e 全量：`logs/f1b-09e-full.txt`（32 passed）
- golden：`logs/golden-gate-rulefix.txt`（18/18 captured、failed=0、skipped=0，`maxDiffPixelRatio` 0.015 未动）。
  注意 390 宽下品牌文字现在由规则显示（旧枚举是隐藏），像素差低于 0.015 容差，故 gate 绿而非零变化。
- 真机复测（规则式，4 档 × 2 屏）：`screens-rulefix/` + `logs-rulefix/`；115% 的 ⌄ 遮挡消除（间隙 27px），
  360 宽品牌文字正常显示（间隙 22/15/8px），全部 0 相交。

## 5.3 第四轮（PO 2026-12-12 定论）：运行时兜底放弃，改静态守卫

- **不实现** `font-size` 兜底（最终形态；此前 `golden-gate/` 三张图保留作决策证据）。
- 新增静态守卫 `pnpm guard:text-token-ancestors`（CI 紧跟 `guard:text-tokens`）：
  模板里任何叶子文本必须有 token 祖先，输出 `文件:行号 → 选择器 → 文本`，无白名单。
  反证两段（合成违规变红指 230 行 → 还原复绿）：`logs/guard-token-ancestors-reproof.txt`。
- 实测纠正：VIEWER 只读提示条**本来就有** `text-caption`（`BottomSheetPanel.vue:227`），
  守卫跑真实代码 0 违规；因此「补 token 类」是空操作。
- 那次兜底造成的 5940px 差异，真正机制是**没有 token 类的容器**的 line-box strut（1.5 × 容器字号）
  从 24px 变 21px（例：`div.pb-4.border-b` 139→136、内层 52→49），累积整列上移。
- 因此**不重定** `09-state-viewer-readonly`：本次没有任何会改该 state 的改动，golden 在 head `d26c118`
  仍是 18/18 failed=0（`logs/golden-gate-rulefix.txt`），基线字节未动。

## 5.4 第五轮（PO 2026-12-12）：守卫生效边界 + 行盒 strut 论据（纯文档 + 一条实测日志）

- §7.1.13 补「它能抓什么 / 抓不到什么」两句对照：真实代码 14 个 `.vue` / 415 处叶子 / **0 违规**
  （VIEWER 提示条本就有 `text-caption`），所以它是**防以后再出现无 token 叶子**，不是「修了这次的问题」；
  它**不覆盖行盒 strut 这类容器级位移**（本次 5940px 它一处都没报，问题在容器不在叶子）。
- 新增 `logs/fontsize-fallback-strut-impact.txt`：把「为什么不许改 root 字号」从断言变成实测——`
  body/#app=14px` 时 148 个元素里 font-size 变 90 个、**几何变 30 个**（`div.pb-4.border-b` 139→136、内层 52→49，
  文本自身 font-size 前后一致）；`html=14px` 时 `--spacing:0.25rem` 解析值缩小（`px-3` 12→10.5px、`py-2` 8→7px、tab-bar 59→56）。
- `docs/qa/17-c-group-5x3.md` 新增 §7.1.14（行盒 strut 论据）与文末「附：issue #41 C7 条目补充文本」（可直接粘贴）。

## 6. 目录

```
20261211-c7-fontscale/
├── README.md                     # 本文件
├── fontscale-matrix.json         # 8 格机器可读矩阵（body fontSize / data-fs-scale / token / 截图名 / 断言 / 像素差分 / 顶栏 rect）
├── screens/                                  # 修前 8 张 + 缺陷放大图
│   ├── fs{1.0,1.15,1.3,1.5}-360x640.png      # 4 张
│   ├── fs{1.0,1.15,1.3,1.5}-1080x2400.png    # 4 张
│   └── defect-top-bar-fs{1.0,1.15,1.3}-1080x2400-crop.png   # 缺陷放大图（附加证据）
├── screens-rulefix/                         # 规则式版真机 8 张 + 顶栏放大图
│   ├── fs{1.0,1.15,1.3,1.5}-{360x640,1080x2400}.png
│   ├── rulefix-top-bar-fs1.15-1080x2400-crop.png   # 修后：⌄ 在、间隙 27px
│   └── rulefix-top-bar-fs1.0-360x640-crop.png      # 360 宽：品牌文字按规则显示
├── screens-postfix/                          # 修后 8 张 + 对照图
│   ├── fs{1.0,1.15,1.3,1.5}-{360x640,1080x2400}.png
│   ├── defect-fixed-top-bar-fs1.3-1080x2400-crop.png        # 修后顶栏（徽章完整、箭头在）
│   └── residual-top-bar-fs1.15-1080x2400-crop.png          # 115% 残留（⌄ 被盖）
├── golden-gate/                              # golden 闸门 before/after/diff（VIEWER 只读态）
│   ├── 09-state-viewer-readonly-android-golden-expected.png
│   ├── 09-state-viewer-readonly-actual-with-fontsize-fallback.png
│   └── 09-state-viewer-readonly-diff-with-fontsize-fallback.png
└── logs/
    ├── commands.txt              # 完整命令台账（含复原与复原读回）
    ├── adb-matrix.txt            # 8 格逐条 adb 命令 + 原始输出 + 就绪门禁读数
    ├── cdp-fs{1.0,1.15,1.3,1.5}-{360x640,1080x2400}.json   # CDP Runtime.evaluate 原文（8 份）
    ├── cdp-summary.txt           # 上面 8 份压成的一行一格式摘要
    ├── top-bar-overlap.txt       # 顶栏遮挡专项（命令 + 逐个控件 rect + 相交 + elementFromPoint）
    ├── top-bar-<screen>-fs<x>.json  # 上面用到的 CDP 原文（8 份）
    ├── pixel-diff.txt            # 噪声基线与跨档像素差分原始输出
    ├── f1-red-before-fix.txt     # 先红：未修代码上跑新用例的原始输出
    ├── f1-green-after-fix.txt    # 后绿：修后 + STOWNEST_TOPBAR_DIAG=1 的几何数值
    ├── f1-fix-09e-full.txt       # 09e 全量 30 passed
    ├── f1-fix-regression.txt     # 01+09+09b+09d = 196 passed / 0 failed
    ├── golden-gate.txt           # golden（含 font-size 兜底的红：5940px/ratio 0.02）
    ├── golden-gate-f1only.txt    # golden（F1 单独）：18/18 failed=0
    ├── f1b-red-before-rulefix.txt   # 四格红（源码换回枚举版 a24157b 后重跑，首行标了状态）
    ├── f1b-green-after-rulefix.txt  # 四格绿（含 STOWNEST_TOPBAR_DIAG 的几何与溢出量）
    ├── f1b-09e-full.txt             # 09e 全量 32 passed
    ├── golden-gate-rulefix.txt      # 规则式版的 golden：18/18 failed=0
    ├── guard-token-ancestors-reproof.txt  # 新守卫的反证两段（合成违规变红 → 还原复绿）
    └── fontsize-fallback-strut-impact.txt # 行盒 strut / root 字号的布局后果实测（A: body/#app=14px；B: html=14px）
├── logs-postfix/                 # 修后同一套黑板：adb-matrix / top-bar-overlap / top-bar-*.json
└── logs-rulefix/                 # 规则式版真机黑板：同上三类
```

## 7. 设备复原

跑完立即执行并读回验证：`settings put system font_scale 1.0`、`wm size reset`、`wm density reset`、`am force-stop com.stownest.app`、`adb forward --remove-all`；
读回 `1.0 / Physical size: 1080x2400 / Physical density: 420`，与上手前一致（日志见 `logs/commands.txt` §6）。

## 8. 红灯自查

- 未动 golden 基线、未动 `maxDiffPixelRatio`、未动 `ci-mobile.yml` 的 225280 —— `git status --porcelain` 只有本目录一条 `??`。
- 探针（`cdp-eval.mjs` / `probe.js` / `probe-topbar.js` / `count.mjs` / `diff-raw.mjs` / `crop.mjs` / 两个 runner）全部落在 `.qa-tmp/`（已 gitignore），**不入库**。
- 未占用 5173/5174/5175/4173，未起 vite/Playwright，未动宿主 8080（只读过 `/api/v1/health` 判断后端在线）。
