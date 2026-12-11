# 17 · C 组 5×3 分辨率 × 字号适配（item:66 / issue #41 C）

- 分支：`asahouse/c-group-5x3`，base = `master@ff05cb2`（含 PR #45 首屏可见性 + PR #46 主包拆分）
- 规范：`issue41-usability-spec.md` v1.2 §C（§1.1–1.3、§1.5、§2.3、§6.1、§6.2 R1/R2/R3、§8.1）
- 口径纠正（PO 2026-12-11）：C9 基线按**实测 157 处**（不是正文的 136）；C1 按**本文件逐档列出的 6 档视口**（不是笼统「6 档」）。
- 证据目录：`docs/qa/artifacts/20261214-c-group-5x3/`

## 0. 结论摘要

| 项 | 结果 |
| :--- | :--- |
| C1 矩阵 | 6 视口 × 3 字号 = 18 条全绿；另加 C4/C5 3 条、C7 6 条、C8 1 条 → **09e 28 passed / 0 failed** |
| C2 字号 token | body 14/16/18、label 13/15/17、caption 12/14/16、micro 11/13/14，全整数；09e 逐档读 CSS 变量 + computed style 双证 |
| C3 顶栏 130% 单行 | 18 档全部 `top-bar-row` 高度 = 44/48/52（±1）且 `scrollWidth ≤ clientWidth`；w<400 品牌文字隐藏、`aria-label` 在、角色入菜单一次点击可见 |
| C4 S0 expanded | 360×640@130% expanded 后 `[data-scene-viewport]` ≥96px，选中目标 `[data-pin][data-state=selected]` 可见、outline ≥2px、矩形在视口内 |
| C5 抽屉胶囊 | ≤4：`nowrap` + `overflow-x:auto` + 溢出时「左右滑动」提示；>4：下拉标题「共 N 个」、每行 ≥44；09e 用真实 6 格快照验证 |
| C6 1080×2400 两密度 | dpr 2.625（411×914）与 dpr 3.0（360×800）同矩阵全绿，无横向溢出；两张 expanded 密度对照图见 screens/ |
| C7 data-fs-scale | 原生 `fontScale` → clamp 100/115/130：0.85→100、1.0→100、1.15→115、1.3→130、1.5/2.0→130；单测 10 条 + e2e 6 条 |
| C8 320 | 矩阵断言所有宽度 ≥360；320 不入矩阵（不支持范围） |
| C9 text-[Npx] | 基线 157 → **0**（复量输出见 logs/text-tokens-zero.txt） |
| 体积 | 主 chunk 151587 → **155738 B（+4151）**；首屏 eager 闭包 826499 → **830650 B（+4151，仍 6 文件）** |
| 回归 | 09e/09d/01 = 68 passed；09+09b = 140 passed；golden 18/18 captured、failed=0、skipped=0；vitest 157 passed |

## 1. 基线三值与落地三值

| 指标 | 基线 `ff05cb2` | 落地（本分支） | 增量 |
| :--- | ---: | ---: | ---: |
| HEAD | `ff05cb2` | 工作区提交（见 PR head） | — |
| 主 chunk | 151587 B（`index-CJ95YM7H.js`） | 155738 B（`index-HZJIcTtY.js`） | **+4151 B** |
| 首屏 eager 闭包 | 826499 B / 6 文件 | 830650 B / 6 文件 | **+4151 B** |

逐步台账（每步独立 `rm -rf dist && pnpm build` 实测）：

| 步 | 动作 | 主 chunk | Δ | eager 闭包 |
| :-- | :--- | ---: | ---: | ---: |
| 0 | 基线 ff05cb2 | 151587 | — | 826499 |
| 1 | 字号 3 档 token + 栅格/纵向 token + 157 处清零 | 151741 | +154 | 826653 |
| 2 | 顶栏 C3/R1（品牌文字隐藏、徽章 shrink-0、行高 token） | 152084 | +343 | 826996 |
| 3 | 面板 C4/C5（expanded 96px 公式、胶囊单行/下拉、选中 Pin 例外） | 154828 | +2744 | 829740 |
| 4 | C7 fontScale 桥 + clamp + Android textZoom=100 | 155738 | +910 | 830650 |

- 增量 +4151 B < 任务书 8 KB 停止线；225280 门禁余量 **69542 B**。
- eager 闭包 6 个文件未变（vendor-vue/icons/spatial/three/telemetry 字节不变），**没有把任何懒 chunk 拉回首屏**。
- 未改 `ci-mobile.yml` 的 225280、未动 `chunkSizeWarningLimit`、未放宽 golden 容差。
- 完整命令与原始输出：`logs/bundle-bytes.txt`。

## 2. 代码落点

| 文件 | 改动 |
| :--- | :--- |
| `apps/mobile/src/style.css` | 7 个字号 + 7 个行高 token（3 档覆盖）；栅格/纵向 token（gutter、gutter-x、block-gap、content-max-w、top-bar-h、tab-bar-h、row-h、capsule-h、pin-h、status-strip-h）；`--sheet-expanded-h = min(82vh, 100dvh − 顶栏 − 状态条 − 96px)`；7 个字号工具类 + `.hot-44`/`.truncate-1`/`.clamp-2`/`.scroll-x-single` |
| `TopOverlayBar.vue` | inner row nowrap + `min-h-[var(--top-bar-h)]`；品牌文字 `w<400` 隐藏但保留 `aria-label`；角色徽章 `shrink-0 whitespace-nowrap` 且 w<400 移入菜单首行（`data-testid="household-menu-role"`） |
| `BottomSheetPanel.vue` | expanded 使用 `--sheet-expanded-h`；抽屉胶囊 ≤4 单行横滚 + 溢出提示、>4 下拉「共 N 个」；列表行 `min-h-[var(--row-h)]`；5-Tab `min-h-[var(--tab-bar-h)]`、每项 ≥44 |
| `SpaceCanvas.vue` | expanded 且存在选中/编辑目标时 `selectedOnly`（R2 例外）：只留目标 Pin + 2px 描边；其余 expanded 仍全隐 |
| `services/fontScale.ts` + `main.ts` | 原生 `fontScale` → clamp `[1.0,1.3]` → 100/115/130 → `html[data-fs-scale]`，mount 前注入，`visibilitychange/focus` 重读 |
| `MainActivity.java` | `textZoom=100`（禁止系统二次缩放）+ 只读 `StowNestNative.getFontScale()` JS 接口 |
| `scripts/guard-text-tokens.mjs` + CI | 构建前静态门禁：任意 `text-[Npx]`、半像素、<11px、token 缺档/行高<字号 一律红 |
| `tests/e2e/specs/09e` + `support/cGroupMatrix` + `09f` | 6×3 断言矩阵、C4/C5/C7/C8 专项、证据截图剧本（`C_GROUP_CAPTURE=1` 才执行） |
| `tests/e2e/specs/09d` | 只把 `FIRST_SCREEN_VIEWPORTS` 扩成 6 视口 × 3 字号（断言体一行未改） |

## 3. C1 的 6 档视口（逐档列名）

| # | CSS 视口 | dpr | 物理分辨率 | 分类 |
| :-: | :--- | :-: | :--- | :--- |
| 1 | 360×640 | 2.0 | 720×1280 | S0 小屏 |
| 2 | 411×914 | 2.625 | 1080×2400 | S1 基准 |
| 3 | 360×800 | 3.0 | 1080×2400 | S1″ 高危变体 |
| 4 | 800×1280 | 2.0 | 1600×2560 | S2 平板竖 |
| 5 | 1280×800 | 2.0 | 2560×1600 | S3 平板横 |
| 6 | 1080×2400 | 1.0 | 1080×2400 | 物理分辨率直用（与 09d 同口径，覆盖超宽桌面几何） |

每档 × 100/115/130% = 18 条。`09e` 原始输出：`logs/final-09e.txt`（28 passed）。

## 4. C1–C9 逐条验收结论

| 项 | 结论 | 证据 |
| :-- | :--- | :--- |
| **C1** | 6×3 全跑 §7.2 #1/#2/#6 + C 专属断言，18 条全绿；另 09d 6×3×2 链 = 36 条全绿 | `logs/final-09e.txt`、`logs/final-09e-09d-01.txt` |
| **C2** | body 14/16/18、label 13/15/17、caption 12/14/16、micro 11/13/14；无 .5px（静态门禁 + 运行时 computed 双证） | 09e C2 断言；`logs/text-tokens-zero.txt` |
| **C3** | 130% 顶栏单行：row 高度 = 52（±1）且不横向溢出；360/390 宽品牌文字隐藏、`aria-label="屋企 3D 收纳…"`、角色菜单首行一次点击可见 | 09e 18 档断言；截图 `screens/*360x640-dpr2-fs130.png` |
| **C4** | 360×640@130% expanded：3D 视口 ≥96px（实测断言 `>=95` 容差），选中 Pin 可见 + outline ≥2px + 在视口矩形内 | 09e C4 专项；`screens/density-1080x2400-*` |
| **C5** | ≤4 单行横滚（nowrap + overflow-x auto + 「左右滑动」提示 + 胶囊 ≥44）；>4 下拉「共 6 个」、6 行每行 ≥44、选中后标题更新 | 09e C5 两条专项 |
| **C6** | 1080×2400 @2.625 与 @3.0 同矩阵全绿、无横向溢出；两密度 expanded 截图各 1 张 | 09e 矩阵 + `screens/density-1080x2400-dpr{2.625,3.0}-expanded.png` |
| **C7** | `data-fs-scale` 注入 clamp 100–130%：0.85→100 / 1.0→100 / 1.15→115 / 1.3→130 / 1.5→130 / 2.0→130；130% 以上不再放大 | 09e C7 6 条 + vitest 10 条（`fontScale.spec.ts`） |
| **C8** | 矩阵断言所有视口宽度 ≥360；320 不入矩阵 | 09e C8 |
| **C9** | `text-[Npx]` 157 → 0，CI `pnpm guard:text-tokens` 通过 | `logs/text-tokens-zero.txt` |

**范围说明（不要误读成漏项）：**

- §7.2 #3「所有可点元素 ≥44」全量由 **B 组 B8** 负责（规范 §8.3 7b 点名 `SpaceEditSheet` 24 处 38px、5 处 40px 等共 34 处）。C 组只对自己触碰的顶栏 / 5-Tab 断言 ≥44，已加入 09e 并通过；未提前改 B 组文件，避免与 B 组冲突。
- §7.2 #4/#5/#9/#10/#11/#12 已有 A/D 组专项（09/09b/09c）。C 组不重复实现。
- **R2 与 D4 的边界**：D4 规定 expanded 时 Pin 全隐；R2（PO 追加）要求 expanded 的 96px 内仍能看到被选中/编辑目标。本 PR 实现为「expanded 且存在选中/编辑目标 → 只保留目标并高亮，其余全隐；无目标时仍全隐」。D 组落地时需按此例外处理，不能把目标也隐藏。
- **C7 真机**：本机无 Android 设备，端侧 `Configuration.fontScale` 只做了 `:app:compileDebugJavaWithJavac` 编译验证（EXIT=0），运行时 clamp 由 e2e 注入 `__STOWNEST_FONT_SCALE__` + vitest 覆盖；真机安装包验收按 §7.1 端侧矩阵另跑。

## 5. C9 复量输出（157 → 0）

```
$ git grep -o "text-\[[0-9.]*px\]" -- apps/mobile/src | wc -l
0

$ git grep -oh "text-\[[0-9.]*px\]" -- apps/mobile/src | sort | uniq -c
（无输出）

$ pnpm guard:text-tokens
[text-tokens] 全仓字号已收敛到 3 档 token，无任意 px / 半像素 / 低于 11px ✓
```

完整输出：`logs/text-tokens-zero.txt`。映射口径（规范 §2.2）：9/9.5/10/10.5 → `text-micro`；11 → `text-caption`；11.5/12 → `text-label`；13 → `text-body`；同时把 Tailwind 固定字号收敛为 token（text-xs→caption、text-sm→body、text-base→h2、text-lg→h1、text-2xl→display），否则 130% 不会生效。

## 6. golden 重定（PO 5 条件逐条）

PO 2026-12-11 预授权：C 组目标就是改字号与栅格，基线必然变，不算「为绿改基线」。

1. **逐张清单**（pixelmatch threshold 0.2，与 Playwright 官方计数逐位一致）：

| project | state | diff px | ratio | 超 1.5% |
| :--- | :--- | ---: | ---: | :---: |
| android-golden | 02-bedroom-overview | 12443 | 0.03780 | 是 |
| android-golden | 03-medicine-focused | 15256 | 0.04635 | 是 |
| android-golden | 04-expiry-lens-xray | 14779 | 0.04490 | 是 |
| android-golden | 05-photo-scan-modal | 11327 | 0.03441 | 是 |
| android-golden | 06-state-empty-room | 6344 | 0.01927 | 是 |
| android-golden | 07-state-empty-drawer | 12675 | 0.03851 | 是 |
| android-golden | 08-state-offline-banner | 13076 | 0.03973 | 是 |
| android-golden | 09-state-viewer-readonly | 18579 | 0.05644 | 是 |
| desktop-preview | 04-expiry-lens-xray | 24709 | 0.01907 | 是 |
| desktop-preview | 08-state-offline-banner | 26630 | 0.02055 | 是 |

零变化（未重定、文件字节不变）：01-splash（两档）、desktop 02/03/05/06/07/09。
2. **三图齐**：每个变更 state 的 `expected.png / actual.png / diff.png` 在 `artifacts/golden/<project>__<state>/`；机器可读清单 `artifacts/golden/golden-rebaseline.json`。PR 描述写明「有意视觉变更：字号 token / 栅格 / 纵向基线」。
3. **不是挤坏**：golden 两档视口 390×844、1440×900 先跑独立探针，`fonts=[] overlaps=[] horizontalOverflow=false`（`artifacts/golden-viewport-probe-*.json`）；6×3 矩阵 09e 断言无文本互压 / 无文本压图标 / 无 <11px / 顶栏单行；人工复核 diff 图只见字形变大与行高/栏高变化，无截断、无溢出容器、无 <44dp 点击区（C 组只把 30/40/64 提到 44/56）。
4. **重定后**：`18/18 captured、failed=0、missing=0、skipped=0`；`maxDiffPixelRatio: 0.015` 未动；`git diff --name-only` 的 golden 文件恰好等于上表 10 张（见第 7 节）。
5. **先跑断言再重定**：重定前已跑 09e（28）/09d（36）/01（4），全绿后才执行 `--update-snapshots`；重定后复核仍 18/18（`logs/golden-rerun.txt`）。

## 7. 红线守护（原样保留）

- `?state=offline` 与四个 `data-*` 入口（`data-overlay-task` / `data-open-task` / `data-pin` / `data-close-task`）**未删、未改名**：`git diff -U0 ff05cb2 -- apps/mobile/src` 的删除行命中为空，当前源码 `git grep` 全部仍在（`logs/redline-data-attrs.txt`）。
- A7 静态守卫允许集未放宽：`pnpm guard:z-index` 绿，9 个 token 值未变。
- `guard:prod-probes` 绿：生产包无 `__stowTest` / `state=offline` / 开发面关键字，且未生成 dev/e2e chunk。
- 启动页 DOM 顺序修复：09d 扩成 6×3×2 链 = 36 passed，`[data-splash] count=0` 硬断言与 `elementFromPoint + focus + 真实 fill` 三件套原样保留；360×640@130% 两链均绿。

## 7.1 C7 端侧（Android WebView）字号档验证 —— 20261211 补测

> 触发：PO 判定 §4 末尾「本机无 Android 设备」那句等于「没试」。本节在 `emulator-5554`（AVD `StowNest_API36_google`，API 36）上把原生路径补齐。
> 本节为**追加**，不改上文任何结论；§4「C7 真机」那段的验证范围以本节为准。
> 证据目录：`docs/qa/artifacts/20261211-c7-fontscale/`（8 张截图 + `fontscale-matrix.json` + `logs/`）。
> 口径：只加验证，`apps/` `tests/` `.github/` **零改动**（`git status --porcelain` 仅本证据目录一条 `??`）。

### 7.1.1 做法

1. debug APK 走官方脚本 `node apps/mobile/scripts/android-build.mjs --variant debug`（只有它会注入 `allowMixedContent=1`，否则 `https://localhost` 页面里的 `http://10.0.2.2:8080` 会被混合内容策略拦死，App 停在「无法连接服务端」错误页，拍到的就不是首屏）。
2. 每格：`settings put system font_scale <x>` → `wm size` / `wm density` → `am force-stop` → `am start`（原生进程重读 `Configuration.fontScale`）。
3. 就绪门禁：`body` 元素数 ≥120 **且** `[data-splash]` 已卸完才截图（第一轮没这道门禁，1.3 那一格拍到了启动页，已重跑修正；过程留在 `logs/adb-matrix.txt`）。
4. 读数：`adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>` + CDP `Runtime.evaluate`，一次读 `data-fs-scale`、`document.body` 字号、`--fs-*` token、`.text-body` 实际字号、`StowNestNative.getFontScale()` 原生回读。
5. 两档屏幕：A `wm size 360x640` + `wm density 160` ⇒ CSS 360×592 / dpr 1.0；B `wm size 1080x2400` + `wm density 420` ⇒ CSS 412×867 / dpr 2.625。

### 7.1.2 逐条断言

| # | PO 断言 | 结果 | 实测 |
| :-: | :--- | :--- | :--- |
| A1 | `data-fs-scale` = `clamp(100, native, 130)` | **PASS** 8/8 | 1.0→100、1.15→115、1.3→130、**1.5→130**（原生回读 1.0 / 1.15 / 1.3 / 1.5） |
| A2 | 3 档 token 阶梯 | **PASS** 8/8 | body 14/16/18、label 13/15/17、caption 12/14/16、micro 11/13/14、h2 16/18/21、h1 20/23/26、display 22/25/29 |
| A3 | `1.0→14` / `1.15→16` / `1.3→18` / **`1.5→18`（clamp）** | **PASS**（`.text-body` 实测 14/16/18/18） | 两档屏幕完全一致 |
| A4 | `getComputedStyle(document.body).fontSize` 同 A3 | **FAIL（口径，不是 clamp 失效）** | `document.body` 四档恒为 `16px`：`style.css` 的 `html, body, #app` 没有 `font-size` 声明，正文阶梯只在 `--fs-*` / `.text-body` 上 |
| A5 | `1.5` 与 `1.3` 渲染一致 | **PASS（逐像素）** | 同状态连拍噪声基线 = **0 差分像素**；1.3 vs 1.5 差异**全部在状态栏**（bbox y 2–21 @360 / 5–56 @1080），**状态栏以下 0 像素不同** |
| A6 | `1.5` 逐屏不崩版 | **360×640 PASS / 1080×2400（CSS 412）FAIL** | 见 7.1.3 |
| A7 | `textZoom=100` 生效 | **PASS** | 1.3/1.5 逐像素相同（若二次缩放，1.5 必然比 1.3 大 15%）；computed 全为整数 px；`1.0→1.15` 有 11.7%(360)/9.5%(1080) 像素变化，`1.15→1.3` 有 12.4% |

### 7.1.3 真缺陷（已停手，未修布局）：130% 在 412 CSS 宽的顶栏遮挡

`font_scale=1.3`（及被 clamp 到同档的 `1.5`）在 **1080×2400 / density 420 ⇒ CSS 412 宽** 下：

| 量 | 1.0 | 1.15 | **1.3 / 1.5** |
| :--- | ---: | ---: | ---: |
| `household-switcher` 与 `alert-toggle-btn` 相交 | 3px | 32px | **44px（整个按钮宽）** |
| `household-switcher` 与 `search-toggle-btn` 相交 | 0 | 0 | **7px** |
| `household-role-badge` 被 `alert-toggle-btn` 压住 | 0 | 3px | **27px** |
| 徽章右缘 10% 处 `elementFromPoint` | 命中徽章 | 命中徽章 | **命中 `alert-toggle-btn`** |
| 左侧集群容器 `scrollWidth/clientWidth` | 291/280 | 320/280 | **343/280（溢出 63px）** |

视觉表现：`主理人` 被切成 `主理`、`⌄` 箭头整块消失、`QA-pkg03的…` 胶囊底色钻到两个圆形按钮下面（`screens/defect-top-bar-fs1.3-1080x2400-crop.png`）。**360 CSS 宽不触发**（品牌文字与角色徽章都被 C3 的 `w<400` 降级隐藏）。

- 为什么 09e 18 档全绿却没抓到：C3 的断言口径是 `scrollWidth ≤ clientWidth` + 行高，**只查自身溢出，查不到绝对定位兄弟之间的相互遮挡**。这是矩阵断言的一个盲点，不是重定基线能解决的问题。
- 复现：`settings put system font_scale 1.3` → `wm size 1080x2400` → `wm density 420` → 强杀重开 → 看顶栏。
- 修法未定（需要 PO 定口径：412 是否也算「品牌文字可显示」的宽度档、130% 时角色徽章是否该再降级）。按任务书**先停手**，未动 `TopOverlayBar.vue`。

### 7.1.4 非阻塞观察

1. `document.body` 不承载字号（A4）。首屏 147 个元素的**叶子文本全部带 token 类**（8 格 `untokenizedCount=0`），当前无实害；但将来漏加 token 类的文本会落在 `body` 的 16px 上且完全不跟随系统字号。要彻底封死需给 `body` 补 `font-size: var(--fs-body)`（产品改动，本次未做）。
2. 3D 场景水印文字（`SpaceCanvas` 里的 `主卧 / PKG03 空间编辑 53144 / 验收房间` 淡化标签）在 130% 下多出 3 处 2px 级裁切（100% 已有 3 处）。属 canvas 层装饰、不遮挡控件，A6 未计为崩版。
3. `.truncate` 胶囊（`max-w-[72px]`）在 130% 下 `scrollWidth 122 / clientWidth 72`，是**设计内的省略号截断**，不计缺陷。

### 7.1.5 设备复原

跑完立即 `settings put system font_scale 1.0` + `wm size reset` + `wm density reset` + `am force-stop` + `adb forward --remove-all`；读回 `1.0 / Physical size: 1080x2400 / Physical density: 420`，与上手前一致。

### 7.1.6 探针口径纠错（PO 要求落到文档，不只留在对话里）

**C7 的实测探针 = `.text-body` 的 computed fontSize（130% 档 18px）+ 首屏 untokenized 叶子文本计数（当前 = 0）。**

- `html` / `body` / `#app` 在 `style.css` 里**没有 font-size 声明**，所以 `getComputedStyle(document.body).fontSize`
  四档实测恒为 **16px（16/16/16/16）**，量它**没有验收意义**——它既不随 `data-fs-scale` 变，也不代表任何一段正文。
  上一轮 `§7.1.2` 的 A4 就是这个坑，结论是「口径问题，不是 clamp 失效」。
- 真正承载字号阶梯的是 `--fs-*` token 与 7 个工具类：`.text-body` 实测 14 / 16 / 18 / **18**（1.0 / 1.15 / 1.3 / 1.5），
  `.text-h2` 16 / 18 / 21 / 21，`.text-label` 13 / 15 / 17 / 17。
- **untokenized 叶子文本计数**：扫「自身直接持有文本节点、可见」的元素，判断它或祖先是否有 7 个 token 类之一；
  首屏 147 个元素、8 格全部为 **0**（`fontscale-matrix.json` 的 `rows[].untokenizedLeafTexts`）。这才是「有没有漏网 16px」的判据。
- 为什么**不能**给 `html` 补 `font-size`：Tailwind 的间距全走 rem（`--spacing: .25rem`、`.p-3{padding:calc(var(--spacing)*3)}`），
  改 root 字号会把**所有间距/尺寸**按比例缩放（root 14px ⇒ p-3 由 12px 变 10.5px，整页缩 12.5%）。
  给 `body`/`#app` 兜底的后果见 7.1.8（golden 门禁未过，未入本次变更）。

**证据路径索引（全部在 `docs/qa/artifacts/20261211-c7-fontscale/`）**

| 类别 | 文件 |
| :--- | :--- |
| 8 张截图（4 档 × 2 屏） | `screens/fs{1.0,1.15,1.3,1.5}-360x640.png`、`screens/fs{1.0,1.15,1.3,1.5}-1080x2400.png` |
| 缺陷放大图（附加） | `screens/defect-top-bar-fs{1.0,1.15,1.3}-1080x2400-crop.png` |
| 机器可读矩阵 | `fontscale-matrix.json`（每格 body/token/.text-body/data-fs-scale/截图名/断言/像素差分/顶栏 rect） |
| CDP 原文（8 格） | `logs/cdp-fs<档>-<屏>.json`，摘要 `logs/cdp-summary.txt` |
| 命令原文 | `logs/commands.txt`（含复原与复原读回）、`logs/adb-matrix.txt`（逐条 adb 命令 + 原始输出 + 就绪门禁读数） |
| 顶栏遮挡专项 | `logs/top-bar-overlap.txt` + `logs/top-bar-<屏>-fs<档>.json`（rect / 相交 / elementFromPoint 原文） |
| 像素差分 | `logs/pixel-diff.txt`（同状态连拍噪声 0；1.3 vs 1.5 状态栏以外 0 像素） |
| 本轮 F1 回归 | `logs/f1-red-before-fix.txt`、`logs/f1-green-after-fix.txt`、`logs/f1-fix-09e-full.txt`、`logs/f1-fix-regression.txt` |
| golden 门禁 | `logs/golden-gate.txt`（含 font-size 兜底的红）、`logs/golden-gate-f1only.txt`（F1 单独 18/18）、`golden-gate/*.png`（expected / actual / diff） |

### 7.1.7 F1 修复（PO 方案 A：130% = 品牌文字隐藏档）

> **本节已被 §7.1.10 取代**：`html[data-fs-scale="130"]` 那条**档位枚举**判据已删除，改成规则式实测。
> 下面保留的是当时的取证与修前/修后几何，作为历史对照。

**改动**（只碰顶栏与一档 CSS，不动布局骨架）：

| 文件 | 改动 |
| :--- | :--- |
| `apps/mobile/src/style.css` | 新增 `html[data-fs-scale="130"] [data-testid="brand-label"] { display: none; }`——130% 档品牌文字整体隐藏，按钮保留 logo 图标与 `aria-label="屋企 3D 收纳（重播启动页）"` |
| `TopOverlayBar.vue` | `household-switcher` 补 `aria-label="切换屋企：<屋企名>，当前角色<角色>"`（原来只有文本内容，读屏念不出「切换屋企」） |
| `tests/e2e/specs/09e-c-group-5x3.spec.ts` | 新增「C7/F1 顶栏遮挡 412×130% / 360×130%」两条用例；把 C3 的品牌可见性判据改成「w<400 **或** scale=130」；**溢出类与遮挡类断言分开写** |

**先红后绿（PO 硬要求）**：先在未修的代码上跑新用例，红；再上修复，绿。红的那次输出原文在 `logs/f1-red-before-fix.txt`：

```
1) C7/F1 顶栏遮挡 412×130%  →  Error: 顶栏可见绘制面相交（遮挡类 A，矩形相交）
   brand    [16.0, 135.3]   switcher [143.3, 363.3]   alert [308, 344]   search [356, 392]
   intersects: switcher∩alert = 36×36 px（整个可见圆面）, switcher∩search = 7.3×36 px
   occluded : switcher 中心 (319,40) 命中 alert 的 <circle>
              role-badge 右缘两点 (307,40) / (323,40) 命中 alert 的 glass-pill 与 <svg>
   左侧集群 scrollWidth 347 / clientWidth 280（溢出 67px）
2) C7/F1 顶栏遮挡 360×130%  →  红在「切换器 aria-label 缺失」（该宽度下切换器/信息按钮本就不相交）
```

**修后实测**（`logs/f1-green-after-fix.txt`，`STOWNEST_TOPBAR_DIAG=1`）：

| 视口 | brand | switcher | alert | search | 间隙 | 角色徽章 | overflow / intersects / occluded |
| :--- | :--- | :--- | :--- | :--- | ---: | :--- | :--- |
| 412×130% | [16, 66]（仅图标） | [74, 294] | [308, 344] | [356, 392] | **14px** | 可见，右缘 265 ≤ 294 | `[] / [] / []` |
| 360×130% | [12, 62]（仅图标） | [70, 182] | [260, 296] | [308, 344] | **78px** | 入菜单（`null`，R1 不变） | `[] / [] / []` |

对照真机（1080×2400@2.625 = 同一 412 CSS 宽）：修前切换器右缘 359 vs 信息按钮左缘 304（相交 44px）、徽章被盖 27px，
`elementFromPoint` 命中信息按钮；按本节计算的修后几何（切换器右缘 294）与真机同一口径，**端侧需要重跑一轮确认（见 7.1.9）**。

**新增用例的判定口径**（与 C3 原断言严格分开）：

| 类别 | 判据 | 为什么必须分开 |
| :--- | :--- | :--- |
| 溢出类 | `scrollWidth ≤ clientWidth + 1`（顶栏行 + 行内直接子元素） | 只发现「内容溢出自己的盒子」 |
| 遮挡类 A | 可见绘制面两两矩形相交 ≤1.5px（44dp 按钮盒换成可见圆面比，避免透明盒边距误判） | 能发现绝对定位/兄弟压过来 |
| 遮挡类 B | 每个绘制面与角色徽章/品牌文字的「中心 + 20% + 80%」三点 `elementFromPoint` 必须命中的是自己或后代 | 矩形不相交也可能被透明层盖住 |
| 热区 | 顶栏所有可见 button `min(w,h) ≥ 43.5` | 隐藏文字不能牺牲可点目标 |
| 无障碍 | 品牌按钮 `aria-label` 含「屋企」；切换器 `aria-label` 含「切换屋企」 | 隐藏文字后不能变成空按钮 |

`09e` 全量：**30 passed**（原 28 + 新 2，`logs/f1-fix-09e-full.txt`）。

### 7.1.8 运行时兜底（`body/#app` 补 `font-size: var(--fs-body)`）：golden 门禁未过，本次未入

按 PO 的闸门先跑 golden 再决定，结果**不是零变化**，因此**停手**（没有 `--update-snapshots`，基线一个字节没动）：

| 变更 | golden（android-golden + desktop-preview，18 张） | 结论 |
| :--- | :--- | :--- |
| F1 修复（品牌文字隐藏 + aria-label） | `aggregate captured=18/18 failed=0 missing=0 skipped=0`，10 passed | 零像素变化，**入** |
| `body/#app { font-size: var(--fs-body) }` | `android-golden: captured=8 failed=1` → `09-state-viewer-readonly` **5940 px 差异（ratio 0.02 > maxDiffPixelRatio 0.015）**；汇总 17/18 | **红，不入** |

- 归因双向验证：把 `apps/mobile` 的改动 stash 掉跑同一条用例 —— pristine 下该 state **failed=0**（只有「覆盖不降 1/9」的聚合守卫报错）；
  再只贴 `body/#app` 那 4 行 —— 复现 **5940 px / ratio 0.02**，与整包改动同一数字。即：**5940 px 全部来自 font-size 兜底，F1 贡献 0**。
- 机制（**2026-12-12 用 DOM 逐元素比对修正过一次**）：不是「提示条没有 token 类」——那条提示条的外层
  `div` 本来就带 `text-caption`（`BottomSheetPanel.vue:227`），不受兜底影响。真正变的是若干**没有 token 类的容器**
  （例：`div.pb-4.border-b` 高 139→136、其内层容器 52→49）：容器的行盒（line-box strut）按自身 font-size × 1.5
  计算，16→14 让 strut 从 24 变 21，每个这样的容器矮 3px，累积成整列上移 ⇒ diff 图上从该行往下**全红**。
- 正反证据：`golden-gate/09-state-viewer-readonly-android-golden-expected.png`（基线）、
  `...-actual-with-fontsize-fallback.png`（加了兜底）、`...-diff-with-fontsize-fallback.png`（全红分布）；
  原始输出 `logs/golden-gate.txt`。
- 三个可选出路（等 PO 定，本次一个都没做）：① 批准只重定该 1 张基线（`09-state-viewer-readonly`，win32 两档里只有 android-golden 变）；
  ② 先给该提示条补 token 类（例如 `text-body`，则与兜底后同样是 14px，基线仍需重定一次）；
  ③ 放弃运行时兜底，改为静态门禁（`guard:text-tokens` 已禁止任意 px，可再加一条「叶子文本必须有 token 祖先」的守卫）。

### 7.1.9 修后端侧重跑（emulator-5554，4 档 × 2 屏）

修后重新组包（`node apps/mobile/scripts/android-build.mjs --variant debug`）→ `adb install -r` → 同一套黑板重跑。
证据：`screens-postfix/`（8 张）+ `logs-postfix/adb-matrix.txt`、`logs-postfix/top-bar-overlap.txt` + `logs-postfix/top-bar-*.json`。

| 屏 | font_scale | 品牌文字宽 | 切换器右缘 | 信息按钮左缘 | 间隙 | 相交 | 徽章被盖 | `elementFromPoint` |
| :--- | :-: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| 1080×2400（412 CSS） | 1.0 | 44 | 307 | 304 | −3（按钮盒） | 3（按钮盒） | 0 | 命中徽章 ✓ |
| 1080×2400（412 CSS） | 1.15 | 51 | 336 | 304 | −32（按钮盒） | 32（按钮盒） | 3 | 命中徽章 ✓ |
| 1080×2400（412 CSS） | **1.3** | **0（已隐藏）** | **293** | 304 | **+11** | **0** | **0** | **命中徽章 ✓** |
| 1080×2400（412 CSS） | **1.5** | **0（已隐藏）** | **293** | 304 | **+11** | **0** | **0** | **命中徽章 ✓** |
| 360×640 | 1.0 / 1.15 / 1.3 / 1.5 | 0 | 182 | 256 | +74 | 0 | 0 | 徽章按 R1 在菜单里 |

- 修后 130%（= clamp 天花板，1.3 与 1.5 同一渲染）在真机上 **切换器与信息按钮不再相交**（间隙 11px），
  **角色徽章「主理人」完整可见**且右缘 265 < 切换器右缘 293，`elementFromPoint` 命中徽章本身；`⌄` 箭头也回来了。
- 修前/修后对照图：`screens/defect-top-bar-fs1.3-1080x2400-crop.png`（修前：`主理人` 被切成 `主理`、箭头消失）
  ↔ `screens-postfix/defect-fixed-top-bar-fs1.3-1080x2400-crop.png`（修后：徽章完整、箭头在、两个图标按钮留出空隙）。
- 100% / 115% 那两行的「相交 3px / 32px」是 **44dp 按钮盒**（`w-11 h-11`）与切换器盒的相交，
  可见圆面是 `w-9 h-9`（盒内缩 4px），所以 100% 档视觉无重叠；e2e 用例比的是**可见圆面**，100%/115% 不报警。
- ~~残留：115% 档 `⌄` 箭头仍被信息按钮圆面盖住 ≈28px~~ → **二轮已消除**（见 §7.1.10）：
  115% 不再靠「档位枚举」而是走同一条规则式实测（412 宽 115% 强制渲染溢出 47px ⇒ 隐藏品牌文字 ⇒
  切换器右缘 281.8、间隙 26.2px、箭头与徽章都完整）。修前证据仍保留在
  `screens-postfix/residual-top-bar-fs1.15-1080x2400-crop.png` 作为对照。

**设备复原**：本轮同样跑完即 `settings put system font_scale 1.0` + `wm size reset` + `wm density reset` + `am force-stop` +
`adb forward --remove-all`，读回 `1.0 / Physical size: 1080x2400 / Physical density: 420`。

### 7.1.10 二轮：把品牌文字显隐从「档位枚举」改成「规则式实测」（PO 2026-12-12）

**为什么改**：`w<400` 与 `data-fs-scale="130"` 都是枚举。130% 那一版直接漏掉了 115%——真机 412 宽 115% 时
切换器胶囊右缘 336 已经压到信息按钮可见圆面（左缘 308）上，`⌄` 箭头整块被盖住（`主理人` 徽章边缘也被盖 6.4px），
而当时的断言只覆盖 130%，所以全绿。枚举法永远会有下一个未枚举到的组合（宽度 × 字号 × 屋企名长度）。

**新判据（只有一条）**：把品牌文字渲染出来，顶栏这一行放得下就显示、放不下就隐藏（按钮保留 logo 图标与 `aria-label`）。

| 落点 | 内容 |
| :--- | :--- |
| `TopOverlayBar.vue` | `decideBrandCompact()`：给行挂 `data-brand-measure="true"` → 量左集群 `scrollWidth − clientWidth` → 溢出 >1px 就挂 `data-brand-compact="true"`；`ResizeObserver` 观察行 / 左集群 / 右集群 + `window resize`，rAF 去抖 |
| `style.css` | `[data-brand-compact="true"] [data-testid="brand-label"]{display:none}` + 测量态 `[data-brand-measure="true"] …{display:inline !important}` |
| 为什么先「强制渲染」再量 | 直接量当前状态的话，一旦隐藏必然「又放得下」→ 显示/隐藏来回横跳；把测量固定成「文字可见」这一种状态，判据单调。测量态只在同一个 JS 任务里存在，不进绘制帧，无闪烁 |
| `09e` 矩阵（C3） | 删掉 `if (width < 400 \|\| scale === 130)` 的期望表，改成断言**规则本身**（双向）+ 遮挡为零 |

**旧判据删除作证（命令原样 + 输出原样）**

```
### A) 品牌文字的档位选择器：源码 0 命中
$ git grep -n 'data-fs-scale="130"\] \[data-testid="brand-label"\]' -- apps/
（无输出，exit=1）

### B) data-fs-scale="130" 在源码里只剩「字号 token 覆盖」，不再关联品牌文字
$ git grep -n 'data-fs-scale="130"' -- apps/mobile/src
apps/mobile/src/style.css:181:html[data-fs-scale="130"] {

### C) 品牌文字元素现在只受规则式属性控制（无 hidden / min-[400px]）
$ git grep -n 'data-testid="brand-label"' -- apps/mobile/src
apps/mobile/src/components/TopOverlayBar.vue:184:          <span data-testid="brand-label" class="text-caption font-semibold tracking-wide text-[#2B2825]">屋企 3D</span>
apps/mobile/src/style.css:212:[data-brand-compact="true"] [data-testid="brand-label"] {
apps/mobile/src/style.css:220:[data-brand-measure="true"] [data-testid="brand-label"] {

### D) 旧枚举类的精确查找（`hidden min-[400px]:inline"` 这一组合）：0 命中
$ git grep -n 'hidden min-\[400px\]:inline"' -- apps/mobile/src
（无输出，exit=1）
```

**宽度阈值口径（避免误读成「新旧并存」）**

| 遗留的 `min-[400px]` / 阈值 | 是不是判据 | 说明 |
| :--- | :--- | :--- |
| `BRAND_FIT_TOLERANCE_PX = 1`（`TopOverlayBar.vue:41`） | **测量阈值，不是档位判据** | 「左集群溢出量 > 1px 才算放不下」的亚像素余量；判据本身是「渲染出来是否溢出」这个实测值 |
| `min-[400px]:inline-flex`（`TopOverlayBar.vue:200`） | 不是品牌文字判据 | 角色徽章 R1（<400 收进菜单），PO 未要求变更，本 PR 不动 |
| `min-[400px]:max-w-[120px]`（`TopOverlayBar.vue:196`） | 不是品牌文字判据 | 屋企名 truncate 的最大宽度（既有设计），与品牌文字显隐无关 |

角色徽章仍按 R1（`min-[400px]`）决定「顶栏显示 / 收进菜单」，这是 PO 未要求变更的部分，本 PR 未动。

**四条回归格（先红后绿）**：412×115% / 412×130% / 390×115% / 390×130%

| 格 | 修前（枚举版 `html[data-fs-scale="130"]`） | 修后（规则式） |
| :--- | :--- | :--- |
| 412×115% | **红**：切换器 [135.6, 343.4] ∩ 信息按钮圆面 [308, 344] = 35.4×36；徽章 80% 取样点 (304,38) `elementFromPoint` 命中 `alert-toggle-btn` | 绿：切换器右缘 281.8、间隙 26.2px；强制渲染溢出 47px ⇒ 品牌文字隐藏；`intersects/occluded/overflow` 全空 |
| 412×130% | 绿但**靠的是档位枚举**（`scale=130` 直接硬隐藏，并非实测） | 绿：切换器右缘 294、间隙 14px；溢出 67px ⇒ 隐藏 |
| 390×115% | 绿（`w<400` 把品牌文字藏了，属枚举） | 绿：切换器右缘 247.6、间隙 38.4px；溢出 0px ⇒ **品牌文字正常显示**（不再被无谓隐藏） |
| 390×130% | 同上 | 绿：切换器右缘 255.3、间隙 30.7px；溢出 0px ⇒ 显示 |

**两条反证（规则双向）**——`logs/f1b-green-after-rulefix.txt` 里的原始 diag：

```
[topbar-diag] 412×115% {"brandLabelVisible":false,"brandRule":{"overflowWhenRendered":47,"tolerance":1}, "intersects":[], "occluded":[]}
[topbar-diag] 412×130% {"brandLabelVisible":false,"brandRule":{"overflowWhenRendered":67,"tolerance":1}, "intersects":[], "occluded":[]}
[topbar-diag] 390×115%  {"brandLabelVisible":true, "brandRule":{"overflowWhenRendered":0,  "tolerance":1}, "intersects":[], "occluded":[]}
[topbar-diag] 390×130%  {"brandLabelVisible":true, "brandRule":{"overflowWhenRendered":0,  "tolerance":1}, "intersects":[], "occluded":[]}
```

⇒ 窄了必隐（47/67px 溢出 ⇒ `data-brand-compact="true"`）、宽了必不隐（0px 溢出 ⇒ 不挂属性、品牌文字可见）。

**计数**：`09e` 全量 **32 passed**（原 30 + 四格替换两格 = 32，`logs/f1b-09e-full.txt`）；
golden **18/18 captured、failed=0、skipped=0**、`maxDiffPixelRatio` 仍 0.015（`logs/golden-gate-rulefix.txt`）。
注意：390 宽下品牌文字现在由规则**显示**出来了（旧枚举 `w<400` 是隐藏的），与基线的像素差**低于 0.015 容差**，
所以 gate 是绿而不是零变化——若要精确对齐，需要重定 android-golden 的 9 张（未做，等 PO 定）。

**真机复测**见 7.1.9（同一套黑板，修后 4 档 × 2 屏）。

### 7.1.11 规则式版真机复测（emulator-5554，4 档 × 2 屏）

修后重新组包（`node apps/mobile/scripts/android-build.mjs --variant debug`）→ `adb install -r` → 同一套黑板重跑。
证据：`screens-rulefix/`（8 张 + 顶栏放大图）、`logs-rulefix/adb-matrix.txt`、`logs-rulefix/top-bar-overlap.txt`、`logs-rulefix/top-bar-*.json`。
（真机上的屋企名是真实数据 `QA-pkg03的屋企`，正好落在「长名」分支。）

| 屏（CSS 宽） | font_scale | 品牌文字宽 | 切换器右缘 | 信息按钮左缘 | 间隙 | 相交 | 徽章右缘 | `elementFromPoint` |
| :--- | :-: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| 1080×2400（412） | 1.0 | **0（隐藏）** | 256 | 304 | 48 | 0 | 227 | 命中徽章 ✓ |
| 1080×2400（412） | **1.15** | **0（隐藏）** | 277 | 304 | **27** | **0** | 248 | 命中徽章 ✓ |
| 1080×2400（412） | 1.3 | 0（隐藏） | 293 | 304 | 11 | 0 | 264 | 命中徽章 ✓ |
| 1080×2400（412） | 1.5 | 0（隐藏） | 293 | 304 | 11 | 0 | 264 | 命中徽章 ✓ |
| 360×640（360） | 1.0 | **44（显示）** | 234 | 256 | 22 | 0 | 0（R1 入菜单） | — |
| 360×640（360） | 1.15 | 51（显示） | 241 | 256 | 15 | 0 | 0 | — |
| 360×640（360） | 1.3 | 58（显示） | 248 | 256 | 8 | 0 | 0 | — |
| 360×640（360） | 1.5 | 58（显示） | 248 | 256 | 8 | 0 | 0 | — |

- **115% 的 ⌄ 遮挡已消除**：上一版（枚举 130）真机 115% 时切换器右缘 336 vs 信息按钮可见圆面左缘 308 ⇒ 压 28px、箭头被盖；
  规则式版 115% 强制渲染溢出 47px ⇒ 隐藏品牌文字 ⇒ 右缘 277、间隙 27px，箭头与 `主理人` 都完整。
- **360 宽反而更合理**：旧枚举 `w<400` 无条件隐藏品牌文字；规则式实测放得下（间隙 22/15/8px）⇒ 品牌文字正常显示，
  仍是 0 相交。这正是「判据换成实测」的收益：不是笼统地藏，而是放得下就显示。
- 修前/修后对照：`screens-postfix/residual-top-bar-fs1.15-1080x2400-crop.png`（修前：⌄ 被盖）
  ↔ `screens-rulefix/rulefix-top-bar-fs1.15-1080x2400-crop.png`（修后：⌄ 在、间隙 27px）；
  360 显示品牌文字见 `screens-rulefix/rulefix-top-bar-fs1.0-360x640-crop.png`。
- 设备复原：跑完即 `settings put system font_scale 1.0` + `wm size reset` + `wm density reset` + `am force-stop` +
  `adb forward --remove-all`，读回 `1.0 / Physical size: 1080x2400 / Physical density 420`。

### 7.1.12 可复用的不变式断言（C/D 组可直接套）

`09e` 里这条不用「某视口必须显示 / 必须隐藏」的期望表，而是把判据本身变成不变式：

```ts
// 契约：组件在行元素上提供两个钩子——
//   [data-top-bar-left]   参与「塞不塞得下」判定的容器
//   data-brand-measure    「把品牌文字强制渲染出来」的测量态（组件自己也用它）
const row  = document.querySelector('[data-testid="top-bar-row"]');
const left = row.querySelector('[data-top-bar-left]');

row.dataset.brandMeasure = 'true';                          // 进入测量态
const overflow = left.scrollWidth - left.clientWidth;        // 渲染后还溢出多少
delete row.dataset.brandMeasure;                             // 立刻退出（同一任务，不出绘制帧）

const visible = getComputedStyle(label).display !== 'none' && label.getBoundingClientRect().width > 0;
expect(visible).toBe(overflow <= 1);                         // 可见 ⟺ 放得下
```

为什么可复用：

1. **不含视口/档位常量**：断言里没有任何 412/390/115/130，新增视口或字号档不用改用例，规避「枚举漏档」重演。
2. **双向**：只断「放不下时必须隐藏」会漏掉「永远隐藏」这种退化解；`toBe` 的等价关系同时锁住另一侧。
3. **可迁移**：任何按「先渲染出最宽形态、再量是否溢出」做决策的组件（例如 backlog 里 `min-[400px]:` 那 3 处 R1 角色徽章），
   都可以照抄这条形状，只要它同样对外暴露「测量态」属性即可（本 PR 的 `data-brand-measure` 就是那个契约）。
4. **失败信息自带证据**：用例在断言失败时把几何快照（`surfaces` / `roleBadge` / `brandRule` / `intersects` / `occluded`）整段打进 message。

**不在本 PR 范围**：R1 角色徽章的 `min-[400px]:`（3 处）本身也是枚举，400px 与真实碰撞点未必对齐；
按 PO 指示不动，已进 backlog，后续按同一套 `decideXxxCompact()` 思路改成实测判据。

### 7.1.13 静态守卫 `guard:text-token-ancestors`（替代被放弃的运行时兜底）

PO 定论（2026-12-12）：运行时 `font-size` 兜底**放弃**（全局副作用换静态漏检；`html` 上写 font-size 还会经
Tailwind `--spacing:.25rem` 把整页间距按 root 字号比例缩放 12.5%）。改为静态守卫。

**守卫口径**（`apps/mobile/scripts/guard-text-token-ancestors.mjs`，`pnpm guard:text-token-ancestors`，
CI 里紧跟 `guard:text-tokens` 执行）：用 `vue/compiler-sfc` 解析每个 `.vue` 模板，
**任何叶子文本（文本节点 / `{{ }}` 插值）都必须有祖先元素声明 7 个字号 token 类之一**；
违规输出 `文件:行号 → 选择器 → 文本片段`，>0 即 exit 1。**无文件/行号白名单**（白名单会让守卫变摆设）。

**反证两段（原始输出 `logs/guard-token-ancestors-reproof.txt`）**

```
### 第 0 步：真实代码（绿）
$ DEBUG_GUARD=1 pnpm guard:text-token-ancestors
[text-token-ancestors][debug] 扫描 14 个 .vue；叶子文本 415 处；其中有 token 祖先 415 处
[text-token-ancestors] 全部叶子文本都有 token 祖先 ✓        [exit=0]

### 第 1 步：注入 1 处合成违规（摘掉 VIEWER 只读提示条外层 div 的 text-caption）
-        class="mb-3 px-3 py-2 rounded-xl bg-[#EAE6DE]/75 border border-[#DCD6CB] flex items-center gap-2 text-caption text-[#5E5850]"
+        class="mb-3 px-3 py-2 rounded-xl bg-[#EAE6DE]/75 border border-[#DCD6CB] flex items-center gap-2 text-[#5E5850]"

$ pnpm guard:text-token-ancestors
[text-token-ancestors] 违规 1 处：
  src\components\BottomSheetPanel.vue:230 → span → "访客 · 只读身份：仅支持查看空间与搜物，无权拿取或修改"
[exit=1]

### 第 2 步：还原（复绿）
$ git checkout -- apps/mobile/src/components/BottomSheetPanel.vue && DEBUG_GUARD=1 pnpm guard:text-token-ancestors
[text-token-ancestors][debug] 扫描 14 个 .vue；叶子文本 415 处；其中有 token 祖先 415 处
[text-token-ancestors] 全部叶子文本都有 token 祖先 ✓        [exit=0]
```

**PO 原计划的 ②「给 VIEWER 只读提示条补 token 类」= 空操作**：那条提示条的两层都有 token 类
（外层 `div` `BottomSheetPanel.vue:227` 带 `text-caption`，内层 `span:230` 继承），守卫跑真实代码 **0 违规**。
上面第 1 步的「红」是把它的 `text-caption` 人为摘掉造出来的**反证**，不是现状缺陷。

**PO 原计划的 ③「重定 09-state-viewer-readonly」= 不需要**：本次不落地任何会改变该 state 的改动
（兜底放弃、提示条本来就合规），golden 在 head `d26c118` 上仍是
`18/18 captured、failed=0、skipped=0`（`logs/golden-gate-rulefix.txt`）。按红线「不自行重定」，
**没有跑 `--update-snapshots`**，基线一个字节未动。若仍要重定，需要 PO 明确一句「为哪一处改动重定」，否则就是无因重定。

**守卫生效边界（PO 2026-12-12 要求写成两句对照，避免被当成「这次问题的修复」）**

- **它能抓什么**：模板里**叶子文本**没有 token 祖先 —— 文本节点或 `{{ }}` 直接落在一个没有任何 token 类的元素下，
  也就是「这段字吃的是浏览器默认 16px、不在 3 档里、也不跟随系统字号」。这正是它存在的理由：
  它是**防止以后再出现无 token 的叶子**的静态闸门，**不是「修了这次的问题」**——
  真实代码上它 14 个 `.vue` / 415 处叶子 / **0 违规**，因为 VIEWER 提示条本来就有 `text-caption`
  （`BottomSheetPanel.vue:227`）。它今天的价值是「以后有人加一个裸 `<span>` 会红」，不是「今天红了才发现问题」。
- **它抓不到什么**：**容器自身的行盒 strut**（行盒高度由容器自己的 font-size 决定）造成的**整列位移**——
  这类问题在**容器**不在**叶子**，本次 5940 px 的 golden 差异它**一处都没报**。
  详见 §7.1.14；要覆盖这一类需要另一套判据（「谁会形成行盒」），不是本守卫的职责。

### 7.1.14 行盒 strut：为什么「不许在 root/html 写 font-size」——最硬的一条论据

（PO 2026-12-12：这条比原先「会把文本压成 14px」的判断更准，给了「不许改 root 字号」硬依据；
可直接粘贴到 issue 的版本见文末「附：issue #41 C7 条目补充文本」。）

**机制**：一个**没有声明字号**的容器，它的行盒高度由**自己的 font-size × 行高系数**决定（Tailwind preflight 是 `line-height: 1.5`）。
所以全局字号一变，**行盒就跟着走**：`1.5 × 16 = 24px` → `1.5 × 14 = 21px`，每个这样的容器矮 **3px**；
容器套容器时**逐层累积**，最后表现为「整列内容上移」。它改的不是字重，是**布局**。

**实测**（`logs/fontsize-fallback-strut-impact.txt`，VIEWER 只读态 390×844 dpr2，页内运行时改字号，跑完立即还原）

```
[A] body/#app = 14px（= 被放弃的 runtime fallback）
    elements 148；font-size 变化 90 个；**几何（高度/位置）变化 30 个**
    div.pb-4.border-b            fontSize 16px → 14px   height 139 → 136   top 548.8 → 548.8
    div.flex.items-center.justify-between  fontSize 16px → 14px   height  52 →  49   top 548.8 → 548.8
    div（无 class）               fontSize 16px → 14px   height  52 →  49   top 548.8 → 548.8
```

- 这三处**没有一处是「文本变细变粗」**：`区间大视野`、`主卧空间概览`、`14.5 m²` 这些文本自己的 computed font-size
  在改动前后**完全一致**（都是 `text-caption` / `text-h1` 等 token 类），变的只是**包着它们的无 token 容器的行盒**。
- 30 个几何变化元素里，位移会**向下累积**：`top` 相同的容器逐个变矮 3px，下面所有兄弟元素一起上移
  ⇒ 在 golden 上就是「从这一行往下全红」（本次 `09-state-viewer-readonly` 5940 px / ratio 0.02，
  diff 图 `golden-gate/09-state-viewer-readonly-diff-with-fontsize-fallback.png`）。

**叠加的第二重后果**：`html` 上的 font-size 还会经 Tailwind 的间距 token 放大到整页——
`--spacing: 0.25rem` 是**基于 root em** 的，`.p-3{padding:calc(var(--spacing)*3)}`：

```
[B] document.documentElement = 14px（= 在 root 上写 font-size）
    --spacing 仍是 0.25rem，但解析值缩了：px-3 padding-left 12px → 10.5px；py-2 padding-top 8px → 7px
    tab-bar 高度 59 → 56
```

即：**在 `html` 上写 font-size 等于改全局间距尺度**（16 → 14 就是整页缩 12.5%），它不是「字号兜底开关」。

**结论（也是排查口径）**

1. root（`html`）**不是**兜底开关；`body` / `#app` 也不是——只要库里有基于 em/rem 的间距，写下去就会改布局尺度。
2. 定位这类回归要**先查「哪个容器没声明字号」**（容器级行盒），而不是一上来归因到文本节点；
   文本节点自己的 font-size 往往是好的（本次 90 个 font-size 变化里，30 个变了布局，且都不是文本节点自身的问题）。
3. 正解是**让容器也带上 token 类**（或显式 `line-height`），并用 §7.1.12 的不变式断言 + 真机截图把它钉住；
   `guard:text-token-ancestors`（§7.1.13）只能防「叶子缺 token」，防不了这一类（它这次 0 报告就是证明）。

## 8. 验证命令与计数（原始输出在 `logs/`）

| 命令 | 结果 |
| :--- | :--- |
| `cd apps/mobile && pnpm type-check` | 0 错 |
| `pnpm test` | 157 passed（147 + fontScale 10） |
| `pnpm guard:icon-keys` / `guard:z-index` / `guard:text-tokens` | 全绿 |
| `pnpm build` + `wc -c` | 155738 B < 225280 |
| `pnpm guard:prod-probes` | 0 命中 |
| 09e（6×3 + C4/C5/C7/C8） | 28 passed（`logs/final-09e.txt`） |
| 09d（6×3×2 链） | 36 passed |
| 01 + 09 + 09b | 4 + 50 + 90 = 144 passed（`logs/final-09-09b.txt`） |
| golden（android-golden + desktop-preview） | 18/18 captured、0 failed、0 skipped（`logs/golden-rerun.txt`） |
| `android :app:compileDebugJavaWithJavac --offline` | EXIT=0（C7 桥接可编译） |

09 剧本会重写 A 组 `docs/qa/artifacts/20261212-a-group-overlay/screens/` 下的证据图；跑完已 `git checkout --` 还原，本 PR 不含这些二进制的改动。

## 9. 证据文件索引（`docs/qa/artifacts/20261214-c-group-5x3/`）

- `screens/`：18 张（6 视口 × 3 字号）+ 2 张密度对照（dpr 2.625 / 3.0，expanded + 选中 Pin）= 20 张
- `golden/<project>__<state>/{expected,actual,diff}.png` + `golden/golden-rebaseline.json`
- `golden-viewport-probe-android-golden.json`、`golden-viewport-probe-desktop-preview.json`
- `logs/bundle-bytes.txt`、`text-tokens-zero.txt`、`redline-data-attrs.txt`、`final-09e.txt`、`final-09e-09d-01.txt`、`final-09-09b.txt`、`golden-rerun.txt`

## 附：issue #41 C7 条目补充文本（PO 可直接粘贴）

> 以下为 C7 收口的两条补充（2026-12-12），供 issue #41 的 C7 条目增补。

### C7 补充一：静态守卫 `guard:text-token-ancestors`（替代运行时 font-size 兜底）

**决定**：不做 `font-size` 运行时兜底，改为构建前静态守卫。

**理由**：运行时兜底是「用全局副作用换静态漏检」——它把所有漏网文本静默压成同一档，把「哪一处没打 token」这个事实藏起来；
而静态守卫直接把违规点报成 `文件:行号 → 选择器 → 文本`，改哪一处一目了然。

**实现**：`apps/mobile/scripts/guard-text-token-ancestors.mjs`（`pnpm guard:text-token-ancestors`，CI 里紧跟 `guard:text-tokens` 执行）。
用 `vue/compiler-sfc` 解析每个 `.vue` 模板：**任何叶子文本（文本节点或 `{{ }}` 插值）必须有祖先元素声明 7 个字号 token 类之一**；
违规即 exit 1，输出 `文件:行号 → 选择器 → 文本片段`；**不设文件/行号白名单**（白名单会让守卫变摆设）。

**边界（必须一起读）**：

- **能抓**：叶子文本没有 token 祖先（这段字吃浏览器默认 16px，不在 3 档里、也不跟随系统字号）。
  当前真实代码 **14 个 `.vue` / 415 处叶子 / 0 违规**——它是「防止以后再出现」，**不是**「修了某次线上问题」。
- **抓不到**：容器自身的**行盒 strut** 造成的整列位移（见补充二）。这类问题在容器不在叶子，本守卫这次一处都没报。

### C7 补充二：行盒 strut —— 为什么「不许在 root/html 写 font-size」

**机制**：没有声明字号的容器，其行盒高度 = **自身 font-size × 行高系数**（preflight 是 `line-height: 1.5`）。
全局字号一变，行盒跟着走：`1.5 × 16 = 24px` → `1.5 × 14 = 21px`，每个这样的容器矮 3px；容器套容器时**逐层累积**，
表现为「整列内容上移」。**它动的是布局，不是字重** —— 所以比「把文本压成 14px」严重得多。

**实测（VIEWER 只读态 390×844 dpr2，页内改字号）**：

| 变更 | 结果 |
| :--- | :--- |
| `body` / `#app` = 14px（等价于运行时兜底） | 148 个元素里 font-size 变 90 个、**几何变 30 个**；`div.pb-4.border-b` 高 **139 → 136**、其内层容器 **52 → 49**，而这些文本自身的 computed font-size **前后一致**（都是 token 类） |
| `html` = 14px（等价于在 root 上写 font-size） | `--spacing: 0.25rem` 解析值缩小：`px-3` 的 padding-left **12px → 10.5px**、`py-2` 的 padding-top **8px → 7px**、tab-bar 高 **59 → 56**（整页间距缩 12.5%） |

**结论**：

1. root 字号（`html`）**不是兜底开关**；`body` / `#app` 同样不是——只要有基于 em/rem 的间距，写下去就改布局尺度。
2. 定位这类回归**先查「哪个容器没声明字号」**，不要一上来归因到文本节点；
   本次 90 个 font-size 变化里 30 个改了布局，且没有一个是文本节点自身的问题。
3. 正解是让容器也带 token 类（或显式 `line-height`），并用「实测判据的不变式断言 + 真机截图」钉住。

**证据路径**：`docs/qa/artifacts/20261211-c7-fontscale/`
（`logs/fontsize-fallback-strut-impact.txt`、`golden-gate/09-state-viewer-readonly-{expected,actual-with-fontsize-fallback,diff-with-fontsize-fallback}.png`、
`logs/golden-gate.txt`、`logs/guard-token-ancestors-reproof.txt`、`docs/qa/17-c-group-5x3.md` §7.1.8 / §7.1.13 / §7.1.14）。
