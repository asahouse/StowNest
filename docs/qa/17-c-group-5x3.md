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
