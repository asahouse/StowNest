# 18 · B 组 键盘与安全区（`item:65` / issue #41 B）

- 分支：`asahouse/b-group-keyboard-safe-area`，base = `master@4dce020`（= PR #46 `ff05cb2` + PR #47 `4dce020` 均已合入后的 master，起点无 pending）
- 规范：`issue41-usability-spec.md` v1.2 —— §1.6 键盘 / IME 避让、§6.2 R4、§8.5 第 11–14 条、§8.6 第 15 条
- 证据目录：`docs/qa/artifacts/20261215-b-group-keyboard/`（`progress.log` = 逐条命令与输出）
- 过程日志：仓库根 `progress.log`（>2 分钟命令的预告 / 结果心跳行）

## 0. 结论摘要

| 项 | 结果 |
| :--- | :--- |
| B8 热区 <44dp | **36 处清零**（任务书口径 34 = 38×24+40×8+32×1+30×1，另有规范正则漏掉的 36×1 与 28×1）；全量扫 `min-h-[Npx]` 后 **<44 命中 = 0** |
| B8 其它可点元素 | 空间编辑面板 17 处（`w-8/w-9/h-8/h-9` → 44）、物品编辑卡片关闭按钮 28→44、认证面板眼睛按钮 32→44；09g 运行时逐条量矩形 |
| B1/B2/B3 键盘态 | `@capacitor/keyboard` 真实事件 → `html[data-kb="open"]` + `--kb-h`；`data-kb="open"` 时 5-Tab **隐藏**（从 DOM 移除）、面板底边 = 键盘上沿（640−280=360±1） |
| B4/B5 保存条 | 48 高、`bottom: var(--kb-h)`、左 `[data-kb-cancel]` ≥44×44、中间「具体字段名 · 模式」匹配 `/保存(物品名称|物品|数量|位置)/`、右保存 ≥44×44 |
| B6/B7 紧凑编辑 | 360×640@130% 键盘态：字段单列（`grid-template-columns` = 1 列）、低频字段沉到「更多字段」、内容高度 ≤ 可视高度、焦点框与键盘矩形不相交 |
| B7 未保存二次确认 | 取消 / Escape / Android 返回键（哨兵 history）统一走 `requestClose`；`[data-unsaved-confirm]`「放弃修改？」继续编辑不丢数据、放弃才关 |
| B9（回归发现，功能缺陷） | 打开家具详情后内容区 `scrollTop` 修前 **13**（390×844）/ **160**（360×640）→ 修后 **0**；09g B9 断言 ±0 |
| 体积 | 主 chunk 155738 → **158397 B（+2659）**；首屏 eager 闭包 830650 → **833360 B（+2710），仍 6 文件** |
| 回归 | 01+09+09b = **160 passed / 560 skipped / 0 failed**；09c+09d+09e+09f+09g = **75 passed / 385 skipped / 0 failed**（09g 加 B10 后单独复跑 **8 passed**）；vitest **176 passed**；四条守卫全绿 |
| golden | 18 张里 **17 张通过**：09 已按 PO 预授权「有意视觉变更」重定（本 PR 内）；**03 的材料已备但未重定**，等 PO 对「B8 强制尺寸变化」这一类单独批（见 §5） |

## 1. 起点基线（第一件事）

```text
$ git rev-parse --short HEAD
4dce020            # = origin/master；任务书要求「4dce020 之后」，本分支即以此为 base，无需 rebase
$ git status --porcelain
（干净）
$ wc -c dist/assets/index-*.js
155738 dist/assets/index-HZJIcTtY.js
$ node -e "<index.html script + modulepreload 汇总>"
files 6 total 830650
```

首屏 eager 闭包口径与 `docs/qa/artifacts/20261214-c-group-5x3/logs/bundle-bytes.txt` 一致
（`dist/index.html` 的 1 条 `<script type=module>` + 5 条 `modulepreload`，6 个 JS 按字节求和）。

### 计数实测（`4dce020` 当场，命令 + 输出）

```text
$ git grep -o 'min-h-\[\(38\|40\|32\|30\)px\]' HEAD -- 'apps/mobile/src' | wc -l
34
$ git grep -oh 'min-h-\[[0-9]*px\]' HEAD -- 'apps/mobile/src' | sort | uniq -c | sort -rn
     48 min-h-[44px]      # 含 __tests__ 2 处；生产 .vue 46
     24 min-h-[38px]
      8 min-h-[40px]
      1 min-h-[36px]
      1 min-h-[32px]
      1 min-h-[30px]
      1 min-h-[28px]
$ git grep -c 'min-h-\[\(38\|40\|32\|30\)px\]' HEAD -- 'apps/mobile/src'
AuthPanel.vue 1 / BottomSheetPanel.vue 1 / ItemLifecycleSheet.vue 3 / SpaceEditSheet.vue 29
```

结论：任务书口径 34 = 38×24 + 40×8 + 32×1 + 30×1；**规范正则漏了 36×1（`BatchIngestSheet.vue:228`）
与 28×1（`BottomSheetPanel.vue:636`）**，两者同为 <44dp，本组一并清零。改前/改后逐行清单见
`logs/touch-targets-before.txt` / `logs/touch-targets-after.txt`。

## 2. 逐项落地

### 2.1 B8 —— <44dp 全量清零 + CI 门禁

- 5 个文件 36 处 `min-h-[38|40|36|32|30|28px]` → `min-h-[44px]`；`AuthPanel` 眼睛按钮另加 `min-w-[32px] → 44`。
- 09g 运行时发现三处「不在 34 处里、但同样 <44」的可点元素，一并收口（都是 B 组自己的文件）：
  `ItemLifecycleSheet` 关闭按钮 28×28 → 44×44；`SpaceEditSheet` `w-8/w-9/h-8/h-9` 共 17 处 → `w-11 h-11`（44）。
- 新增 `apps/mobile/scripts/guard-touch-targets.mjs` 并接入 `ci-mobile.yml`：

```text
$ node apps/mobile/scripts/guard-touch-targets.mjs
[touch-targets] 允许的最小可点热区 = 44dp（min-h-[44px] 及以上）
[touch-targets] 命中统计：min-h-[44px] 97      # 含 __tests__ 2 处
[touch-targets] <44dp 的命中 = 0
[touch-targets] 全仓 min-h 已收敛到 ≥44dp，<44 命中 = 0 ✓
```

**反证（守卫不是空转）**：注入 `min-h-[38px]` → `exit=1` 且打印 `src\__guard_probe__.vue:1 → 38dp < 44dp`；删除后回到 `exit=0`。

守卫按**全量数值**扫（不是只扫 38/40/32/30 四个值），下一次写 `min-h-[42px]` 同样会被挡住。
`h-8/h-9` 这类显式高度不在静态守卫口径内，改由 09g 的运行时矩形断言守（见 §4.5）。

### 2.2 B1/B2/B3 —— `--kb-h` 由真实键盘事件驱动

| 环节 | 落点 |
| :--- | :--- |
| 依赖 | `@capacitor/keyboard@9.0.0`（`pnpm add`，lockfile 已更） |
| 配置 | `capacitor.config.ts`：`Keyboard: { resize: 'none', style: 'LIGHT', resizeOnFullScreen: false }`；`android:windowSoftInputMode="adjustNothing"` |
| 桥 | `src/services/keyboardInset.ts`：`keyboardWillShow/DidShow/WillHide/DidHide` → `html[data-kb="open"]` + `html{--kb-h:Npx}` |
| 取值 | `max(原生 keyboardHeight, visualViewport 收缩量)`，<1px 归 0（避免亚像素抖动把 `data-kb` 来回翻） |
| 二次校正 | `keyboardDidShow` +250ms 对焦点字段再 `scrollIntoView({ block:'center' })`（R4） |
| 体积 | `@capacitor/keyboard` 走**动态 import**，不进主 chunk（新增 lazy chunk `esm-*.js` 0.29 kB） |

**为什么 `resizeOnFullScreen: false` + `adjustNothing` 必须同时改**：Android 上窗口级 `adjustResize`
与插件的「全屏下也帮你 resize WebView」workaround 都会缩一次容器，再叠加 `--kb-h` 就是**双重避让**
（面板既被顶起、又被压短，键盘上方空出 2× 键盘高）。本组只认一个机制：`--kb-h`。

**事件日志（单测用假原生桥按真实生命周期发事件，验的是同一段 handler）**：

```text
$ npx vitest run src/__tests__/services/keyboardInset.spec.ts
Test Files  1 passed (1) / Tests  12 passed (12)
# 断言内容：四个事件全部注册；日志序列 `1:keyboardWillShow:280 → 2:keyboardDidShow:280 → 3:keyboardWillHide:0 → 4:keyboardDidHide:0`；
#          取较大值 240/280/280/280；亚像素 0.4/0.2 → 0；DidShow+250ms 恰好再校正 1 次；WillHide 取消 pending 定时器
```

浏览器侧同一条链路（`__stowTest.setKeyboardInset` 与原生事件共用 `applyKeyboardInset`）：

```text
09g 用例 1 读取 window.__stowTest.keyboardSnapshot()
→ { open: true, height: 280, source: 'test', log: [..., '<n>:test:280'] }
→ html[data-kb="open"]、--kb-h = 280px、[data-testid="tab-bar"] 从 DOM 移除、面板底边 = 360±1
```

### 2.3 B4/B5 —— 键盘上方 48 高 sticky 保存条

`src/components/KeyboardBar.vue`：`position: fixed; bottom: var(--kb-h); height: var(--kb-bar-h)(48px)`；
左 `[data-kb-cancel]`（`min-h-[44px] min-w-[44px]`）、中「保存物品名称 · 编辑模式（· 未保存）」、右 `[data-kb-save]`（≥44×44）。
只在 `data-kb="open"` 且有编辑会话时渲染（`src/services/editSession.ts` 登记全局唯一会话）。

### 2.4 B6/B7 —— 紧凑编辑模式 + 未保存二次确认

- **字段不并排**：键盘态 `grid-cols-2` → `grid-cols-1`（130% 下双列会互相压字）。
- **短屏改层级**：`kbOpen && innerHeight ≤ 700` 时把 归类/图标/过期天数/换季/跨格移动/删除 沉到
  `[data-testid="item-edit-more-fields"]`（44 高），主界面只留 名称 + 数量 + 位置（R4 改层级口径）；
  高屏（>700，含真机 411×914）不收起，避免真机上凭白多一次点击（也保护 `e2e-android/specs/16`）。
- **退出口**：`[data-kb-cancel]` / 卡片 X / 点遮罩 / Escape / Android 返回键 全部走同一个 `requestClose()`；
  有脏位 → `[data-unsaved-confirm]`「放弃修改？」（`[data-unsaved-keep]` 继续编辑 / `[data-unsaved-discard]` 放弃修改），
  无脏位 → 直接关。**不会静默丢弃**。
- **Android 返回键**：卡片打开时压一条哨兵 `history.pushState`，`popstate` 先吃掉这次后退再决定「确认/关闭」，
  所以无未保存时返回键能真的关卡片，而不是把用户弹出应用。

### 2.5 B9 —— 面板内容区 `scrollTop` 归位（回归发现的存量功能缺陷）

- **现象**：360×640 从「房间总览」点进「家具详情」后，内容区 `scrollTop` 从 0 变 **160**（390×844 为 **13**）。
  用户视角是「我刚点的东西跑了」；130% + 长列表会放大。
- **二分**：`scrollIntoView` 会同时考虑内外两层，所以两层分开量：

| 层 | 选择器 | 修前 | 修后 |
| :--- | :--- | :--- | :--- |
| 内层（被滚的就是它） | `[data-testid="bottom-sheet"] .custom-scroll` | 13（390×844）/ 160（360×640） | **0 / 0** |
| 外层 | `document.scrollingElement`（App 根 `h-full overflow-hidden`） | 0 | 0（恒 0，不可滚） |

- **定级**：功能缺陷。用 `4dce020` 基线源码复跑 09g B9 → 同样 `0 → 160`，**确认为存量缺陷、非本组引入**。
- **修法（只动 `BottomSheetPanel`，不引入全局滚动逻辑）**：`viewIdentity = activeTab | 总览↔详情` 变化后
  `await nextTick()` 再把 `panelScroller.scrollTop` 归 0。
  - **不**包含 `selectedCompartmentId`：同一家具里切抽屉胶囊不该把列表拽回顶部；
  - **不**包含 `sheetSnap`：上拉/下拉只改高度，不抢用户当前滚动位置；
  - 其它面板（SpaceEdit / 搜索 / 物品编辑）不共享这个 watcher，行为不变。
- **顺带修掉的第二处滚动副作用**：内容区的 `pb` 与 `scroll-padding-bottom` 原来无条件生效，
  键盘关闭时残留 64px `scroll-padding`，`scrollIntoViewIfNeeded` 会遵守它 → 打开详情后残留 `scrollTop=31`
  （golden State 07/09 因此变红）。现在这两个值只在 `data-kb="open"` 时生效，键盘关闭时与基线逐像素一致。

## 3. 体积台账

| 步 | 动作 | 主 chunk | Δ | 首屏 eager 闭包 | Δ |
| :-- | :--- | ---: | ---: | ---: | ---: |
| 0 | 基线 `4dce020` | 155738 | — | 830650 | — |
| 1 | B8 36 处 → 44dp + 守卫脚本 | 155738 | 0 | 830650 | 0 |
| 2 | B1–B3 键盘桥 + token + 单测 | 157764 | +2026 | 832676 | +2026 |
| 3 | B4–B7 保存条 / 5-Tab / 紧凑编辑 / 二次确认 | 158145 | +381 | 833108 | +432 |
| 4 | B9 scrollTop 归位 + 空间编辑面板热区 + 09g | 158397 | +252 | 833360 | +252 |
| — | **合计** | **158397** | **+2659** | **833360** | **+2710** |

- 门禁 225280 余量 **66883 B**；任务书 8 KB 停止线内（+2710 ≪ 8192），无需减重方案。
- `225280` / `chunkSizeWarningLimit` / golden 容差（`maxDiffPixelRatio: 0.015`）**一个字没动**。
- 首屏文件数仍 **6**（没有把任何 lazy chunk 拉回首屏）；`@capacitor/keyboard` 是新增的 **lazy** chunk（0.29 kB）。
- 第 3 步 eager 增量（+432）比主 chunk 增量（+381）多 51 B：`vendor-vue` 因模块顺序变化 +51 B（`vendor-icons` / `spatial` / `three` / `telemetry` 字节未变）。

## 4. 验收证据（逐条）

### 4.1 <44dp 清零

见 §2.1 的守卫输出与反证；改前/改后逐行清单在 `logs/touch-targets-before.txt` / `logs/touch-targets-after.txt`（各 85 行）。

### 4.2 键盘态（5-Tab 隐藏 / sticky 48 条 / `--kb-h` 事件驱动）

09g 用例 1、2 全部通过（`--project=android-standard`，视口 360×640@130%）：

```text
ok 1 B1/B2/B3 键盘态：data-kb + --kb-h 事件驱动、5-Tab 隐藏、面板底边贴键盘上沿
ok 2 B4/B5/B7 360×640@130% 键盘态编辑：保存条 48 高贴键盘、紧凑模式单列且放得下、焦点框与键盘不相交
```

### 4.3 360×640@130% 键盘态编辑

- `grid-template-columns` 解析后 **1 列**；同一行不存在两个可见输入框（矩形相交检测）；
- 内容高度 `scrollHeight − paddingBottom` ≤ `clientHeight`（滚动区无需滚动即可看全主字段）；
- 名称 / 数量 / 更多字段入口的底边都在卡片可视底边内；
- 焦点框 `bottom ≤ 键盘上沿 − 1` 且 `top ≥ 0`（与键盘矩形不相交）。

### 4.4 未保存二次确认 / 取消不丢数据

```text
ok 4 B7 未保存内容：取消 / Escape 一律二次确认；继续编辑不丢数据；放弃才关
```
（同口径单测 `src/__tests__/components/KeyboardBar.spec.ts` 7 条：无脏直接关、有脏弹确认、继续编辑保留输入、放弃不写回、会话关闭后清空。）

### 4.5 B8 运行时热区（四类面）

```text
ok 5 B8 <44dp 清零：编辑卡片 / 空间编辑面板 / 5-Tab / 行内入库入口全部 ≥44×44
ok 6 B8 行内入口：清单行「拿取」（原 30dp）与「批量入库」（原 28dp）≥44×44
ok 8 B8 认证面板：密码可见性按钮 44×44（原 min-w/min-h 32）
```
判定口径：可见、未 disabled 的元素 `width ≥ 43.5 && height ≥ 43.5`（0.5px 亚像素容差）。

### 4.6 回归

| 套件 | 结果 |
| :--- | :--- |
| `01-splash-and-baselines` + `09-overlay-exclusivity` + `09b-overlay-matrix`（全 5 档视口） | **160 passed / 560 skipped / 0 failed** |
| `09c` + `09d` + `09e` + `09f` + `09g` | **75 passed / 385 skipped / 0 failed** |
| `09g`（加 B10 后单独复跑） | **8 passed / 0 failed** |
| vitest | **176 passed**（基线 157 + 键盘桥 12 + 保存条/卡片 7） |
| `pnpm type-check` | 通过 |
| `guard:z-index` / `guard:text-tokens` / `guard:touch-targets` / `guard:icon-keys` | 全绿 |
| `guard:prod-probes` | 生产包无任何 dev/E2E 探针 ✓ |

skipped 全部来自「用例按 project 门控」的既有写法（如 C 组矩阵固定 `android-standard`、golden 固定两档视口），与本次改动无关。

## 5. golden：18 张的逐张结论

### 5.1 逐张清单（android-golden 390×844 / desktop-preview 1440×900）

| # | state | 结论 | 差异像素 / ratio |
| :-- | :--- | :--- | :--- |
| 01 | splash-screen | 通过 | 0（字节相同） |
| 02 | bedroom-overview | 通过 | 0（字节相同） |
| 03 | medicine-focused | **待批（本 PR 不重定）** | 14006 px / **ratio 0.05** |
| 04 | expiry-lens-xray | 通过（容差内） | < 0.015（Playwright 单独比对通过；原始字节不同，属 SwiftShader 栅格噪声 + 行高微移） |
| 05 | photo-scan-modal | 通过 | 0（字节相同） |
| 06 | state-empty-room | 通过 | 0 |
| 07 | state-empty-drawer | 通过 | 0 |
| 08 | state-offline-banner | 通过 | 0 |
| 09 | state-viewer-readonly | **已按 PO 预授权重定** | 重定前 11085 px / ratio 0.04 |
| 10–18 | desktop-preview 全部 9 张 | 通过 | 9/9 |

### 5.2 State 09 重定（PO 预授权六条逐条对应）

1. **逐张清单**：见 §5.1；18 张里只有 09 本次重定（03 待批）。
2. **三图**：`golden/09-state-viewer-readonly-1-before-fix.png`（修前）/ `-2-after-fix.png`（修后）/ `-3-diff.png`（Playwright diff）。
3. **重定前的前置断言**（不靠肉眼）：`09g` B10 在**同一操作序列**（390×844、VIEWER、点家具进详情）上断言
   文本矩形零重叠（>2px 才算）、无 `clip-x/clip-y` 截断、内容区 `scrollTop = 0` → **8 passed**。
4. **18/18 且 skipped=0**：见下方「未达成项」——03 未获批前无法达到。
5. **容差不动**：`maxDiffPixelRatio: 0.015` 与 `playwright.config.ts` 未改（`git diff` 可核）。
6. **因果证明**：修前 `scrollTop` 13（390×844）→ 修后 **0**；差异像素阈值化后的外接矩形
   （`threshold>40`，过滤 1–2 LSB 栅格噪声）为 **y=491..765**，完全落在面板内容区：
   顶栏底边 < 491、底部 5-Tab 上沿 > 765 —— 顶栏与底部栏**没有任何差异像素**（B10 把这两条写成了断言）。

### 5.3 未达成项：State 03 待 PO 决定

03 的差异是两件事叠加，都可解释：

| 原因 | 证据 |
| :--- | :--- |
| 行内「拿走/放回」按钮 `min-h-[30px] → 44px`（B8 强制，§8.6 第 15 条要求 `min-h-[30px]` 出现即失败） | 只把这一处改回 30px 复跑 Core-5 → **01–05 全部 captured、failed=0**；改回 44px → 03 失败。二分闭环 |
| 打开详情后 `scrollTop` 13 → 0（B9 功能修复） | 与 State 09 同一条因果链（同一个点击动作） |

材料齐（三图 `golden/03-medicine-focused-{1,2,3}-*.png`、ratio 0.05 / 14006 px、
阈值化差异区 y=503..784 仍在内容区内、修前修后各跑一次），**按任务书「未获批不得入库」留在 PR 外**。
获批后执行 `--update-snapshots` 单张重定即可拿到 18/18。

## 6. 必须保留项 —— 点名核对

| 必须保留 | 状态 |
| :--- | :--- |
| `data-overlay-task` / `data-open-task` / `data-pin[data-state=editing]` / `[data-close-task]` | 全部保留，未改名。`data-close-task="itemEdit"` 与 `data-close-task="spaceEdit"` 仍在；`data-open-task="scan"` / `="bulkImport"` 未动。09/09b（160 passed）逐条覆盖 |
| `?state=offline` | 未动；`src/dev/e2eStateOverrides.ts` 只**新增**键盘注入三个方法，离线和 `__stowTest` 原字段不变；09c 生产包探针守卫仍 0 命中 |
| `guard:z-index`（允许集 0/10/20/25/30/50/60/80/100） | 未放宽。新增 `KeyboardBar` / 二次确认层只用 `z-[var(--z-task)]` |
| `guard:text-tokens`（`text-[Npx]` 保持 0） | 未放宽、未临时写任意字号；新组件只用 `text-caption/text-micro/text-body` |
| `SplashScreen → AuthPanel` DOM 顺序、`[data-splash]` 数量=0 | 未触碰 `App.vue` 的模板顺序；`App.vue` 只改了 Escape 的分发（先交给编辑会话）；01 + 09d 全绿 |
| `elementFromPoint` 加严可见性口径 | 未动 09d 的判据实现 |

## 7. 遗留 / 风险

1. **State 03 golden 待 PO 批**（§5.3）。未批则 golden 为 17/18。
2. **真机未验**：本机没有 AVD 在线，`@capacitor/keyboard` 的真实 IME 事件只在单测（假原生桥）与
   浏览器注入路径上验过。层 2 建议补一条：真机输入聚焦 → `adb logcat | grep "\[kb-inset\]"` 应看到
   `keyboardWillShow/DidShow` 两条带非 0 高度，且 `[data-testid="tab-bar"]` 消失。
3. **`adjustNothing` 与全屏壳的耦合**：若后续接 `@capacitor/status-bar`（overlay 模式），
   需复核 `resizeOnFullScreen` 仍为 `false`，否则会回到双重避让。
4. **`h-8/h-9` 这类显式高度不在静态守卫口径内**（只挡 `min-h-[Npx]`）。当前由 09g 的运行时矩形断言兜住；
   若要把「代码形状」也挡住，下一轮可给守卫补一条「`<button>` 自身类里出现 `h-7/h-8/h-9` 即失败」的规则（需先排除图标行）。
