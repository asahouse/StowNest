# 18 · B 组 键盘与安全区（`item:65` / issue #41 B）

- 分支：`asahouse/b-group-keyboard-safe-area`，base = `master@4dce020`（= PR #46 `ff05cb2` + PR #47 `4dce020` 均已合入后的 master，起点无 pending）
- 规范：`issue41-usability-spec.md` v1.2 —— §1.6 键盘 / IME 避让、§6.2 R4、§8.5 第 11–14 条、§8.6 第 15 条
- 证据目录：`docs/qa/artifacts/20261215-b-group-keyboard/`（`progress.log` = 逐条命令与输出）
- 过程日志：仓库根 `progress.log`（>2 分钟命令的预告 / 结果心跳行）

## 0. 结论摘要

| 项 | 结果 |
| :--- | :--- |
| B8 触控盒（v1.3 规则口径） | **全量规则扫描 `<44` 命中 = 0**（不再写「34 处清零」）：「可交互元素的触控盒 N<44dp 即违规」，扫 `min-h/min-w/h/w-[Npx]` 四类写法，装饰元素按**元素类型**豁免并逐条打印 |
| B8 其它可点元素 | 空间编辑面板 17 处（`w-8/w-9/h-8/h-9` → 44）、物品编辑卡片关闭按钮 28→44、认证面板眼睛按钮 32→44；09g 运行时逐条量矩形 |
| B1/B2/B3 键盘态 | `@capacitor/keyboard` 真实事件 → `html[data-kb="open"]` + `--kb-h`；`data-kb="open"` 时 5-Tab **隐藏**（从 DOM 移除）、面板底边 = 键盘上沿（640−280=360±1） |
| B4/B5 保存条 | 48 高、`bottom: var(--kb-h)`、左 `[data-kb-cancel]` ≥44×44、中间「具体字段名 · 模式」匹配 `/保存(物品名称|物品|数量|位置)/`、右保存 ≥44×44 |
| B6/B7 紧凑编辑 | 360×640@130% 键盘态：字段单列（`grid-template-columns` = 1 列）、低频字段沉到「更多字段」、内容高度 ≤ 可视高度、焦点框与键盘矩形不相交 |
| B7 未保存二次确认 | 取消 / Escape / Android 返回键（哨兵 history）统一走 `requestClose`；`[data-unsaved-confirm]`「放弃修改？」继续编辑不丢数据、放弃才关 |
| B9（回归发现，功能缺陷） | 打开家具详情后内容区 `scrollTop` 修前 **13**（390×844）/ **160**（360×640）→ 修后 **0**；09g B9 断言 ±0 |
| 体积 | 主 chunk 155738 → **158942 B（+3204）**；首屏 eager 闭包 830650 → **833905 B（+3255），仍 6 文件** |
| 回归 | 01+09+09b = **160 passed / 560 skipped / 0 failed**；09c+09d+09e+09f+09g = **75 passed / 385 skipped / 0 failed**（09g 加 B10 后单独复跑 **8 passed**）；vitest **176 passed**；四条守卫全绿 |
| golden | **18/18 captured、failed=0、missing=0、skipped=0**（同一次全量 `--update-snapshots` 写基线 → 紧接同口径全量验证）；重定 3 张：`03-medicine-focused` / `04-expiry-lens-xray` / `09-state-viewer-readonly`，其余 15 张字节未变（见 §5） |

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

### 2.1 B8 —— 触控盒「规则 + 门槛」+ CI 门禁

v1.3 起判定不再是「把某个历史处数清成 0」，而是**规则扫描命中 0**：任何可交互元素的触控盒 `N < 44dp` 即违规。
历史快照（34 = 38×24+40×8+32×1+30×1，另加规范正则漏掉的 36×1、28×1）只作**现状指向**，不作验收目标。

落地：

- 36 处 `min-h-[38|40|36|32|30|28px]` → `min-h-[44px]`；`AuthPanel` 眼睛按钮 `min-w-[32px]` → 44。
- 09g 运行时发现三处「不在 34 处里、但同样 <44」的可点元素，一并收口：
  `ItemLifecycleSheet` 关闭按钮 28×28 → 44×44；`SpaceEditSheet` `w-8/w-9/h-8/h-9` 共 17 处 → `w-11 h-11`（44）。
- `apps/mobile/scripts/guard-touch-targets.mjs` 重写为规则式，并与 `guard:text-tokens` 同一层、`pnpm build` 之前：

```text
$ node apps/mobile/scripts/guard-touch-targets.mjs
[touch-targets] 规则：可交互元素的触控盒 N < 44dp 即违规（不枚举档位）
[touch-targets] 扫描写法：(?<![a-z-])min-h-[Npx] · min-w-[Npx] · h-[Npx] · w-[Npx]
[touch-targets] 扫描目录 = src（跳过 __tests__ / dist）
[touch-targets] 装饰豁免 5 处（非交互元素，无 click / role=button / tabindex=0）：
  src\components\RoomScrubber.vue:147 <span.tick.major> h=1px <44
  src\components\RoomScrubber.vue:147 <span.tick.major> h=1px <44
  src\components\RoomScrubber.vue:153 <div[data-testid="room-scrubber-thumb"]> w=30px <44
  src\components\SpaceCanvas.vue:293 <div.w-[7px]> h=7px <44
  src\components\SpaceCanvas.vue:293 <div.w-[7px]> w=7px <44
[touch-targets] 全量扫描 <44 命中 = 0 ✓（可交互元素触控盒全部 ≥44dp）
exit=0
```

**反证（守卫不是空转，原文入库）**：临时插入一条 `min-h-[36px]` 按钮、一条 `min-w-[38px] min-h-[38px]` 按钮、
一条 `h-[40px] w-[40px]` 按钮，以及一个 `<span class="min-h-[28px]">计数徽章</span>`：

```text
[touch-targets] 装饰豁免 6 处 … src\__guard_probe__.vue:6 <span.min-h-[28px]> min-h=28px <44
[touch-targets] 违规 5 处（文件:行号 选择器 属性=值）：
  src\__guard_probe__.vue:3 <button.min-h-[36px]> min-h=36px <44
  src\__guard_probe__.vue:4 <button.min-w-[38px]> min-h=38px <44
  src\__guard_probe__.vue:4 <button.min-w-[38px]> min-w=38px <44
  src\__guard_probe__.vue:5 <button.h-[40px]> h=40px <44
  src\__guard_probe__.vue:5 <button.h-[40px]> w=40px <44
exit=1
--- 删除探针后 ---
[touch-targets] 全量扫描 <44 命中 = 0 ✓   exit=0
```

两个实现要点（都被真实假红/假绿打过）：

1. **正则负向锚定** `(?<![a-z-])`：裸 `h-\[[0-9]*px\]` 会把 `min-h-[38px]` 的尾部当成一次独立的
   `h-[38px]`，同一条样式被计两次、选择器还指错。反证里第 4 行的 `min-w-[38px] min-h-[38px]`
   只报 `min-h` + `min-w` 两条、**没有**冒出的 `h-[38px]`，就是这条锚定在生效。
2. **装饰豁免按元素类型判定，不按文件:行号白名单**：行号白名单一改代码就漂，等于把「这次先放过」写死进 CI。
   守卫解析出**持有该 class 的元素**，只有 `button/a/input/select/textarea/summary`，或带
   `@click` / `v-on:click` / `role="button"` / `tabindex="0"` / `data-close-task` / `data-open-task`
   才算可交互；纯展示的 `<span class="min-h-[28px]">计数徽章</span>`、`<img class="h-[84px]">` 插图、
   `h-[1px]` 分隔线属豁免，且**逐条打印成 `[豁免]` 行**，看得见、可审。

`h-8/h-9` 这类**非任意值**的显式高度不在静态口径内，由 09g 的运行时矩形断言兜（§4.5）。

### 2.2 B1/B2/B3 —— `--kb-h` 由真实键盘事件驱动

| 环节 | 落点 |
| :--- | :--- |
| 依赖 | `@capacitor/keyboard@9.0.0`（`pnpm add`，lockfile 已更） |
| 配置 | `capacitor.config.ts`：`Keyboard: { resize: 'none', style: 'LIGHT', resizeOnFullScreen: false }`；`android:windowSoftInputMode="adjustNothing"` |
| 桥 | `src/services/keyboardInset.ts`：`keyboardWillShow/DidShow/WillHide/DidHide` → `html[data-kb="open"]` + `html{--kb-h:Npx}` |
| 取值 | `max(原生 keyboardHeight, visualViewport 收缩量)`，<1px 归 0（避免亚像素抖动把 `data-kb` 来回翻） |
| 二次校正 | `keyboardDidShow` +250ms 对焦点字段再 `scrollIntoView({ block:'center' })`（R4） |
| 体积 | `@capacitor/keyboard` 走**动态 import**，不进主 chunk（新增 lazy chunk `esm-*.js` 0.29 kB） |

### 2.2.1 平台门控（PR #49 首轮 CI 的 35 failed 就是这条没做）

Web 上 Capacitor 的 `Keyboard` 只是「未实现」的壳：`Keyboard.addListener()` 返回 **rejected** Promise
（`"Keyboard" plugin is not implemented on web`）。`main.ts` 是 `void installKeyboardInset()`（不 await），
rejection 没人接 → `unhandledrejection` → `pageerror` → `03/04/06/04` 四个 spec 的「零异常」断言全红
（35 = 7 条用例 × 5 个项目）。

修法三条（`services/keyboardInset.ts`）：

1. **平台判定前置**：`Capacitor.isNativePlatform()`（与 `nativeBridge.ts` 同一判据）为假时
   **连 `import('@capacitor/keyboard')` 都不做、也不 attach**，只留 `visualViewport` 兜底；
   `isNativePlatform` 是唯一闸门，注入的桥在非原生平台也不会被使用。
2. **`attach()` 整体容错 + 逐事件 try/catch**：一个事件注册失败不影响另外三个，也不冒泡到 window；
   失败留 `[kb-inset] 注册 <event> 失败，已跳过该事件：…` 一行可见日志。
3. **模块级契约断言**（比 E2E 便宜且稳定）：`keyboardInset.spec.ts` 新增 4 条 ——
   web 下 `addListener` 调用次数必须为 0；注入抛「not implemented on web」的桥被逐事件兜住（4 条日志）；
   web 分支仍可用同一 commit 路径驱动 `data-kb`；反向反证原生时 4 个事件全注册。
4. E2E 侧另一道闸：`09g` **B12**「web 装桥后零 pageerror / 零 unhandledrejection」。
   **没有改任何 e2e 断言**（`expect(errors/pageErrors).toEqual([])` 一个字未动）——它正是抓到这条缺陷的探针。

体积代价：主 chunk `158397 → 158942`（+545 B），首屏 eager `833360 → 833905`（+545 B）。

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
| — | **合计** | **158942** | **+3204** | **833905** | **+3255** |

- 门禁 225280 余量 **66338 B**；任务书 8 KB 停止线内（+3255 ≪ 8192），无需减重方案。
- `225280` / `chunkSizeWarningLimit` / golden 容差（`maxDiffPixelRatio: 0.015`）**一个字没动**。
- 首屏文件数仍 **6**（没有把任何 lazy chunk 拉回首屏）；`@capacitor/keyboard` 是新增的 **lazy** chunk（0.29 kB）。
- 第 3 步 eager 增量（+432）比主 chunk 增量（+381）多 51 B：`vendor-vue` 因模块顺序变化 +51 B（`vendor-icons` / `spatial` / `three` / `telemetry` 字节未变）。

## 4. 验收证据（逐条）

### 4.1 触控盒规则扫描

见 §2.1 的守卫输出与反证（`全量扫描 <44 命中 = 0` + 注入探针变红的原文）。
历史快照改前/改后逐行清单仍在 `logs/touch-targets-before.txt` / `logs/touch-targets-after.txt`（各 85 行），
仅作现状指向，不作验收目标。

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
| `09g`（加 B10/B11/B12 后单独复跑） | **10 passed / 0 failed** |
| vitest | **180 passed**（基线 157 + 键盘桥 12 + 平台门控契约 4 + 保存条/卡片 7） |
| `pnpm type-check` | 通过 |
| **CI（PR #49 run 48771752661，rebase 到 `c0db0ae` 后）** | **e2e pass：325 passed / 1005 skipped / 0 failed（18.9m）**；e2e-visual-golden pass（3m33s，18/18）；lint-test-build pass；security pass |
| `guard:z-index` / `guard:text-tokens` / `guard:touch-targets` / `guard:icon-keys` | 全绿 |
| `guard:prod-probes` | 生产包无任何 dev/E2E 探针 ✓ |

skipped 全部来自「用例按 project 门控」的既有写法（如 C 组矩阵固定 `android-standard`、golden 固定两档视口），与本次改动无关。

### 4.7 遮挡类断言（§7.2 C 族，v1.3.1）+ B11 行内挤压审计

新增 `tests/e2e/support/visualAssertions.ts`，按 §7.2 的 C 族口径实现（**与溢出类分开，禁止混用**）：

- **C2**：对可见文本/图标元素在 bbox 内取 9 点（四角内缩 2px + 四边中点 + 中心），
  `elementsFromPoint` **取栈**；self 不在栈首且其上方存在「背景 alpha>0.1 或自身含可见文字/图标」
  且非 self 祖先/后代 → 记被遮挡；
- **C3 补充**：`pointer-events:none` 的层不进 `elementsFromPoint`，用**层间矩形相交**兜一层
  （只比互不包含的兄弟层：5-Tab / 顶栏 / 状态条；面板与内部 5-Tab 是合法嵌套，不能互相比）；
- **活跃栈**：`.inert-soft` / 计算 opacity ≤ 0.45 / `display:none` / `visibility:hidden` 的层不参与比较。

接进 09g 三处：

```text
ok 1 B1/B2/B3 …（键盘态顶栏 C2 遮挡断言）
ok 2 B4/B5/B7 …（键盘态保存条 [data-kb-bar] 的取消/保存 C2 遮挡断言）
ok 6 B11 行内按钮放大到 44dp 后不产生新遮挡/挤压
[crowding] 390x844@130%: rows=1 take=54x44 clickable-overlap=0 text-overlap=0 wrapped=0 clipped=0 hit-miss=0 layer-intersect=0
[crowding] 412x915@130%: rows=1 take=54x44 clickable-overlap=0 text-overlap=0 wrapped=0 clipped=0 hit-miss=0 layer-intersect=0
```

B11 就是 PO 对 State 03 重定开出的**硬条件 1**（「否则我们是在用一个新遮挡换一张绿图」）：
两档视口各验一次「行内所有可点元素两两不相交 / 按钮文字不换行不截断 / 行高不撑破容器 /
每个可点元素几何中心命中自己 / 行内文字图标不相交 / C3 层间不相交」，两条都过才允许重定。

## 5. golden：重定 3 张 + 其余 15 张零变化

### 5.1 逐张清单（android-golden 390×844 / desktop-preview 1440×900）

| # | state | 结论 | 差异像素 / ratio | 三图 |
| :-- | :--- | :--- | :--- | :--- |
| 01 | splash-screen | 通过（字节未变） | 0 | — |
| 02 | bedroom-overview | 通过（字节未变） | 0 | — |
| 03 | medicine-focused | **已重定** | 14006 px / ratio **0.0426**（Playwright 报 0.05，四舍五入） | `golden/03-medicine-focused-{1-before-fix,2-after-fix,3-diff}.png` |
| 04 | expiry-lens-xray | **已重定**（与 03 同一帧同一处变化，见 §5.2） | 14006 px / ratio **0.0426** | `golden/04-expiry-lens-xray-{1-before-fix,2-after-fix,3-diff}.png` |
| 05 | photo-scan-modal | 通过（字节未变） | 0 | — |
| 06 | state-empty-room | 通过（字节未变） | 0 | — |
| 07 | state-empty-drawer | 通过（字节未变） | 0 | — |
| 08 | state-offline-banner | 通过（字节未变） | 0 | — |
| 09 | state-viewer-readonly | **已重定**（PO 预授权，scrollTop 复位） | 11085 px / ratio **0.0337** | `golden/09-state-viewer-readonly-{1-before-fix,2-after-fix,3-diff}.png` |
| 10–18 | desktop-preview 全部 9 张 | 通过（字节未变） | 9/9 = 0 | — |

「字节未变」不是肉眼判断：同一次全量 `--update-snapshots` 之后 `git status --short` 只列出 03/04 两个文件
（见 §5.4 原样输出），其余 16 张与 HEAD 逐字节相同。

### 5.2 03 与 04 是「同一帧同一处变化」——三阈值差异区逐字段对照

判定用 1–2 LSB 的栅格化噪声过滤阈值（SwiftShader 软渲染整张图都有 1–2 LSB 抖动，不过滤无法定位变化区）：

| 阈值 | state | changed | ratio | bbox `[x1,y1,x2,y2]`（整数像素） |
| :--- | :--- | ---: | ---: | :--- |
| **>24** | 03 | 33061 | 0.1004 | `[15, 503, 373, 784]` |
| **>24** | 04 | 33061 | 0.1004 | `[15, 503, 373, 784]` |
| **>40** | 03 | 18808 | 0.0571 | `[15, 513, 373, 765]` |
| **>40** | 04 | 18808 | 0.0571 | `[15, 513, 373, 765]` |
| **>80** | 03 | 16006 | 0.0486 | `[16, 514, 373, 761]` |
| **>80** | 04 | 16006 | 0.0486 | `[16, 514, 373, 761]` |

**逐字段比对结论：三个阈值下 `changed` 与 `bbox` 四个坐标全部完全相等 → 04 与 03 为同一帧同一处变化，
非独立视觉变更。** 原因是 golden Core-5 在同一个用例里连拍 01→05，04 只在 03 的视图上多点了
「临期透镜 + X 光」，面板 DOM 几何一个像素没动。

> 该判据是**可复现的机械判据**，不依赖「PO 批过 03」：后续若还有 state 因同一处变化变红，
> 三阈值差异区与 03 逐数字相同才可套用；**不一致一律回到逐张报批**。

### 5.3 因果链（03 = 04 = 09 的同一处变化，两件事叠加）

1. **行内「拿走/放回」按钮 `min-h-[30px]` → 44px**：§8.6 第 15 条强制（`min-h-[30px]` 出现即 CI 失败），
   34 处里唯一一个在列表行里的，行高必然跟着长。
2. **打开详情后内容区 `scrollTop` 13 → 0**（B9 的存量功能缺陷修复）。

二分证据：只把该按钮改回 `min-h-[30px]` → Core-5 `01–05` 全部 captured、failed=0；改回 44px → 03 红。
`scrollTop` 侧：修前 13 / 修后 0（390×844），360×640 为 160 / 0。

差异区落在哪：`threshold>40` 的 bbox 纵向 `y=513..765` 完全在面板内容区内；
**顶栏底边 < 493、底部 5-Tab 上沿 > 785，两块都没有差异像素**（09g B10 把这两条写成断言）。

### 5.4 重定与验证：一次全量写基线 + 同口径全量验证（PO 硬规则 ③ 首选路径）

先 `git checkout` 把 03/04 还原成 HEAD，确认 snapshots 目录干净，再执行**一次全量** `--update-snapshots`
（不加 `-g`，两档视口），紧接同口径全量验证：

```text
$ node ./node_modules/@playwright/test/cli.js test specs/05-visual-golden-screenshots.spec.ts \
    --project=android-golden --project=desktop-preview --update-snapshots
[golden-counts] aggregate captured=18/18 failed=0 missing=0 skipped=0
  10 passed (1.1m)
update exit=0

$ git status --short tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/
 M tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/03-medicine-focused-android-golden-win32.png
 M tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/04-expiry-lens-xray-android-golden-win32.png

$ node ./node_modules/@playwright/test/cli.js test specs/05-visual-golden-screenshots.spec.ts \
    --project=android-golden --project=desktop-preview          # 同口径，不带 --update-snapshots
[golden-counts] android-golden: captured=9 failed=0 missing=0 skipped=0
[golden-counts] desktop-preview: captured=9 failed=0 missing=0 skipped=0
[golden-counts] aggregate captured=18/18 failed=0 missing=0 skipped=0
  10 passed (1.2m)
verify exit=0

$ git status --short tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/
 M …/03-medicine-focused-android-golden-win32.png
 M …/04-expiry-lens-xray-android-golden-win32.png
```

关键点：全量重定**只改写了 03/04 两张**，其余 16 张逐字节不变 —— 既证明「没有夹带别的变化」，
也证明「不是靠放宽容差换来的绿」。

### 5.5 重定前的硬条件（PO 对 03 开的那条）与 C 族断言

见 §4.7（B11）：`390×844@130%` 与 `412×915@130%` 两档都输出
`rows=1 take=54x44 clickable-overlap=0 text-overlap=0 wrapped=0 clipped=0 hit-miss=0 layer-intersect=0`。

### 5.6 容差未动

```text
$ git diff --stat tests/e2e/playwright.config.ts tests/e2e/specs/05-visual-golden-screenshots.spec.ts
（空）
```
`maxDiffPixelRatio: 0.015`、截图参数、state 覆盖全部原样；`--update-snapshots` 只重写基线文件，不碰容差。

### 5.7 过程如实记录（PO 硬规则 ④）

本次收口前曾有一次误操作：`-g "Core 5" --update-snapshots` 在重定 03 时**顺带改写了 04**，
随后用 `git checkout -- .../04-expiry-lens-xray-android-golden-win32.png` 手动还原，再重新走
§5.4 的「一次全量」路径。还原动作留下的证据：还原后全量跑报 `失败 state: 04-expiry-lens-xray`
（14006 px / 0.05），与 03 三阈值逐数字相同 —— 才据这条判据向协调者报批 04。这段历史如实留档，
避免后人看提交历史困惑。

## 6. 必须保留项 —— 点名核对

| 必须保留 | 状态 |
| :--- | :--- |
| `data-overlay-task` / `data-open-task` / `data-pin[data-state=editing]` / `[data-close-task]` | 全部保留，未改名。`data-close-task="itemEdit"` 与 `data-close-task="spaceEdit"` 仍在；`data-open-task="scan"` / `="bulkImport"` 未动。09/09b（160 passed）逐条覆盖 |
| `?state=offline` | 未动；`src/dev/e2eStateOverrides.ts` 只**新增**键盘注入三个方法，离线和 `__stowTest` 原字段不变；09c 生产包探针守卫仍 0 命中 |
| `guard:z-index`（允许集 0/10/20/25/30/50/60/80/100） | 未放宽。新增 `KeyboardBar` / 二次确认层只用 `z-[var(--z-task)]` |
| `guard:text-tokens`（`text-[Npx]` 保持 0） | 未放宽、未临时写任意字号；新组件只用 `text-caption/text-micro/text-body` |
| `SplashScreen → AuthPanel` DOM 顺序、`[data-splash]` 数量=0 | 未触碰 `App.vue` 的模板顺序；`App.vue` 只改了 Escape 的分发（先交给编辑会话）；01 + 09d 全绿 |
| `elementFromPoint` 加严可见性口径 | 未动 09d 的判据实现 |

## 6.5 过程清理

`tests/e2e/probe09.mjs`（B9 取证用的临时探针：自带 mock 快照 + 自起 chromium）已删除，
不再留在 `tests/e2e/` 根目录（结论已进本报告与 `artifacts/`）。新规矩：临时探针要么提交进
`docs/qa/artifacts/<date>-*/tools/` 并在报告里引用，要么在开 PR 前删掉。

## 7. 遗留 / 风险

1. **真机未验**：本机没有 AVD 在线，`@capacitor/keyboard` 的真实 IME 事件只在单测（假原生桥）与
   浏览器注入路径上验过。层 2 建议补一条：真机输入聚焦 → `adb logcat | grep "\[kb-inset\]"` 应看到
   `keyboardWillShow/DidShow` 两条带非 0 高度，且 `[data-testid="tab-bar"]` 消失。
2. **`adjustNothing` 与全屏壳的耦合**：若后续接 `@capacitor/status-bar`（overlay 模式），
   需复核 `resizeOnFullScreen` 仍为 `false`，否则会回到双重避让。
3. **`h-8/h-9` 这类非任意值的显式高度不在静态守卫口径内**（守卫只扫四类 `-[Npx]` 任意值）。当前由 09g 的运行时矩形断言兜住；
   若要把「代码形状」也挡住，下一轮可给守卫补一条「`<button>` 自身类里出现 `h-7/h-8/h-9` 即失败」的规则（需先排除图标行）。


## 8. 端侧补证：真机 / 模拟器 IME（`a1cb638`，2026-12-11）

证据目录 `docs/qa/artifacts/20261211-b-group-ime-device/`（逐项数值 + logcat 原文 + 截图 + 取证脚本）。
设备 `emulator-5554`，Android 16（API 36），1080×2400@420 → CSS 412×867@dpr2.625，Gboard。
APK 由 `a1cb638` 构建（`--variant debug`，构建期附 `VITE_USE_MOCK=true` 以绕开当时已下线的宿主后端；
键盘行为与后端无关）。点按一律 `adb shell input tap` 真实触摸，矩形/变量由 CDP 读取。

| # | 验收项 | 结果 | 关键数值 |
| :-- | :--- | :--- | :--- |
| 1 | 真实 IME 事件高度非 0 | 通过 | logcat `[kb-inset] 1:keyboardWillShow:336` / `2:keyboardDidShow:336` / `recheck+250ms height=336`；收起 `3:WillHide:0` / `4:DidHide:0` |
| 2 | 保存条底边 vs 键盘上沿 ≤2px | 通过 | bar `bottom=531`，`innerH 867 − --kb-h 336 = 531` → **0.00px**；`data-kb="open"`；`tab-bar` DOM 计数 **0** |
| 3 | 输入框与键盘矩形不相交 | 通过 | input `bottom=103.8` vs `kbTop=531` → 余量 **427.2px**；+250ms 复量不变 |
| 4 | 取消 → 收键盘且不丢数据 | 通过 | 真实 tap → `WillHide:0`/`DidHide:0`、`--kb-h=0px`、5-Tab 回 DOM；有脏位弹 `[data-unsaved-confirm]`，继续编辑保留输入 |
| 5 | 返回键 + 未保存 → 二次确认 | **已修并复验通过** | 修后：单次 BACK 弹 `[data-unsaved-confirm]`（App 不退出）；继续编辑不退且内容在；放弃才关且不写回；见 §9 |
| 6 | 130% × 360×640 紧凑编辑 | 通过 | 单列 `297px`；icon/move/delete/卡内保存 全下沉；`更多字段` 在；`barVsKb=0.00`；内容 212 vs 可视 210（精确 640 CSS 档） |
| — | 三档 `font_scale` | 通过 | 1.0/1.15/1.3 → `data-fs-scale` 100/115/130、`.text-body` 14/16/18px；`body` 恒 16px（印证 §7.2 F3：body 不可作探针） |
| — | 复原 | 已复原 | `wm size` = 1080x2400、`wm density` = 420、`font_scale` = 1.0；App 实测 412×867 / fsScale=100 / `--kb-h=0px`（截图 `14b-restored-fs100-default.png`） |

### 8.1 缺陷 D1：硬件返回键不弹「放弃修改？」（端侧专属）

- **形态**：卡片有未保存内容时按返回键 → 不出现 `[data-unsaved-confirm]`，Activity 直接 finish 回桌面
  → 未保存内容被**静默丢弃**（R4 明确禁止）。
- **logcat 关键行**：`onBackKeyPressed()` → `App paused` → `App stopped` → `ActivityFinishing` →
  `App destroyed` → `CoreBackPreview: Setting back callback null`。Web 层的 `popstate` 没被调用
  （按前 `history.length=2`、`history.state={"stownestUnsavedGuard":true}` 确实存在）。
- **根因方向**：Android 13+ 预测性返回走 `OnBackInvokedCallback`；`BridgeActivity` 在
  「WebView 无可后退历史」时 finish。哨兵用的是 `history.pushState('')` **同 URL** 条目，
  WebView `canGoBack()` 对同 URL 条目可能判 false。修法需原生侧注册返回回调
  （`@capacitor/app` 的 `backButton` 或 `OnBackPressedCallback`）再问前端「是否有未保存」。
- **影响面**：仅硬件返回键/手势；应用内「取消 / X / 点遮罩」三条路径**都正常弹确认**（截图 02）。
  网页 e2e（09g B7）用 `Escape` 覆盖的是应用内路径，测不到这条。
- **状态**：**已修并复验通过**（PO 定 P1 数据丢失，方案 B 纯原生拦截 + 同步 JS 判定）。修法 diff 摘要与端侧复验见 §9。

### 8.2 备注：`wm size 360x640` 的真实 CSS 视口是 360×592

`wm size 360x640` 是物理尺寸，系统状态栏 + 导航栏吃掉 48px → CSS 360×592，此时紧凑卡片内容 212 > 可视 162，
需 50px 内部滚动。在 R4 原始口径（CSS 640 高，用 `wm size 360x688` 补偿系统栏验得）为 212 vs 210，
等价于「刚好放得下」。两档数值都在 artifacts 报告里。
## 9. D1 修复（P1 数据丢失）：原生返回键守卫

**定性**：P1 数据丢失（R4「禁止静默丢弃未保存内容」）。**修法**：PO 定方案 B —— 纯原生拦截 + 同步 JS 判定，
不加依赖、不改 gradle。**同一笔 PR #54**。

### 9.1 改动摘要

| 文件 | 改动 |
| :--- | :--- |
| `apps/mobile/android/app/src/main/java/com/stownest/app/MainActivity.java` | 新增 `installBackGuard()`：`getOnBackPressedDispatcher().addCallback(this, OnBackPressedCallback(true))`；回调 `evaluateJavascript` 同步问 `window.__stownestCanLeave()`；`true` → `setEnabled(false)+finish()`；否则 → `window.__stownestRequestClose()`；**300ms 超时 / 抛错 / `null` → 不 finish** 并打 `[back-guard] js-unavailable`（tag `StowNestBackGuard`） |
| `apps/mobile/src/services/backGuard.ts`（新增） | `installBackGuard()` 暴露两个同步全局函数；层级顺序 = 脏位编辑会话 → 二次确认 / 任务层 → `closeTask()` / 气泡 → `closePopover()` / 都没有 → 允许退出（与 `App.vue` 的 Escape 同一套语义） |
| `apps/mobile/src/main.ts` | 一行 `installBackGuard()`（**不加 DEV 门控**：原生契约，生产包必须有） |
| `apps/mobile/src/__tests__/services/backGuard.spec.ts`（新增） | 8 条契约单测（脏位优先 / 任务层 / 气泡 / 无浮层 / 幂等 / 同步返回 boolean） |
| `tests/e2e-android/specs/17-b-group-backkey-guard.spec.ts`（新增） | 4 条**端侧**回归（真实 `keyevent 4`），真机壳 harness 实跑 **4 passed (59.6s)** |

### 9.2 端侧复验（emulator-5554 / Android 16 / 真实按键）

| PO 验收项 | 结果 | 关键数值 / 证据 |
| :--- | :--- | :--- |
| 1 有未保存 → 弹确认；继续编辑不退；放弃才关且不写回 | ✅ | 单次 BACK → `unsavedConfirm=true`、App 存活；`继续编辑`/`放弃修改` 各 139.2×44；继续编辑后输入值仍在；放弃后卡片关闭、重开名称仍为原值（未写回） |
| 2 无未保存 → 返回走原语义，不无脑弹框 | ✅ | 卡片打开未改 → BACK 只关卡片（`overlayTask: itemEdit → None`），不弹框、App 存活；再无浮层 → BACK 才退出 |
| 3 多层面板 → 先关最上层 | ✅ | `bulkImport → None`、家庭气泡 可见→不可见、`search`（BACK#1 只收 IME）→ BACK#2 `None`；三次 App 均存活 |
| 4 130% 确认层不被键盘/安全区遮挡 | ✅（含一条风险备注） | 视口 360×640、键盘 `--kb-h=299 / kbTop=341`；BACK#1 只收 IME（`--kb-h→0`）；BACK#2 确认层 `y=240..400`、按钮 `135×44`（y 339..383），此时键盘已收 → 不相交。~~**键盘仍在时弹确认的路径当前不存在**（两条入口都先失焦收 IME）；若将来出现，按此数值按钮会被盖 42px，届时给确认层加 `bottom: var(--kb-h)` 即可~~ → **本条已被 item 82 修正**：①「加 `bottom: var(--kb-h)`」这类防御样式 **PO 已否决**；②「保存条取消」入口实测确认层挂载那一刻 `--kb-h` 仍为 336px（短屏 360×592 下按钮会被压 42px），但 IME 在 **67–91ms** 内收完，属于正常动画过程而非缺陷；PO 裁定口径为「**终态 + 200ms 时限**」（不断言瞬间值），已在端侧 spec 落实（两个入口都通过，余量 2 倍以上）。详见 `docs/qa/20-item82-confirm-layer-no-keyboard-invariant.md` |
| 5 回归用例必须是端侧 spec | ✅ | `17-b-group-backkey-guard.spec.ts` 4 passed（原文见 artifacts 报告 §4） |

logcat 原文（每次拦截都有）：

```text
I/StowNestBackGuard( 7543): [back-guard] can-leave=false -> ask front-end to confirm
I/StowNestBackGuard( 8434): [back-guard] can-leave=false -> ask front-end to confirm   # bulkImport
I/StowNestBackGuard( 8870): [back-guard] can-leave=false -> ask front-end to confirm   # search 第 2 次 BACK
```

**体积**：主 chunk `160016 → 160388`（**+372 B**）、首屏 eager 闭包 `834987 → 835359`（**+372 B**），仍 6 文件；
`guard:prod-probes` 仍 0 命中（`__stownestCanLeave` 在生产包命中 1 次 = 契约本体，`__stownet` / `@` / `state=offline` 命中 0）；
vitest **188 passed**（21 文件）。

### 9.3 `wm size 360x640`（真实 CSS 360×592）三条硬约束

滚到内容底部时实测（`D1-fix/logs/d1-592-constraints.json`，截图 `d1-14-592-scrolled-to-bottom-bar-visible.png`）：

| 约束 | 实测 | 判定 |
| :--- | :--- | :--- |
| sticky 保存条始终可见（滚到底不被滚走、不被键盘盖住） | `bar y=245 h=48 bottom=293`、`position: fixed`、`barInsideScroller=false`、`kbTop=293` → 误差 **0px** | ✅ |
| 聚焦输入框在可见区且不与键盘矩形相交 | `数量` 输入框 `y=134 bottom=178` vs `kbTop=293` → 余量 **115px** | ✅ |
| 禁止横向滚动 | 滚动容器 `scrollWidth 329 = clientWidth 329`、卡片 `334=334`、`documentElement 360=360` | ✅ |

**口径**：接受 360×592 档内部滚动（内容 212 vs 可视 162），不砍信息层级（PM 定）。

### 9.4 复原与清理

`wm size` = 1080x2400、`wm density` = 420、`font_scale` = 1.0；App 重开实测 412×867 / `data-fs-scale=100` / `--kb-h=0px` / 5-Tab 计数 1。
dev server（5173/5174）已停、`adb forward` 已清、gradle daemon 已 stop、临时 mock API 与探针脚本已停并删除（均不入库）。


## 10. 收尾固化（item 81 / docs-only）：D1 三条**已认可口径**

**背景**：PR #54（D1 原生返回键守卫）已合入 `master@0d40a5f`。以下三条是 PO 明确认可的结论，
写进文档的唯一目的是**避免以后被当成 bug 修掉**。本节是 **docs-only** 收尾（item 81）：
不含产品代码改动、不含基线（golden）变更、不动 `225280` 体积口径。

原生产侧口径同步写在 `apps/mobile/android/README.md` §10（同一套原文，便于从代码目录直接查到）。

### 10.1 原生契约函数**没有** DEV 门控，是故意的

`window.__stownestCanLeave` / `window.__stownestRequestClose` 是 `MainActivity` 的**常驻**
`OnBackPressedCallback` 用 `evaluateJavascript` **直接调用**的**原生契约**，不是 E2E 探针：

- **生产包里必须存在**：页面需要被原生随时调用，「只在 DEV/测试里装」在生产包里等于契约缺失
  （`js-contract-missing`），返回键既不 finish 也不弹确认 —— 等于把 D1 重开一遍。
- 函数名刻意**不含** `guard:prod-probes` 禁的 `__stownet` 子串（`__stownest...` ≠ `__stownet...`），
  所以 `pnpm guard:prod-probes`（`apps/mobile/scripts/guard-prod-bundle-probes.mjs`）通过、
  `__stownet` 仍 0 命中。
- 复核：`cd apps/mobile && pnpm build && node scripts/guard-prod-bundle-probes.mjs`。

> **不要把它们挪进 DEV 门控或 `dev/e2eStateOverrides.ts`。**

### 10.2 「不 finish」是设计取舍，不是卡顿

JS 契约未就绪（回调 `null`）/ 300ms 超时（`BACK_GUARD_JS_TIMEOUT_MS = 300L`）/
`evaluateJavascript` 抛异常 → 一律**不** finish Activity。方向是
**「宁可让用户多按一次，不可静默丢数据」**（D1 定性为 P1 数据丢失，多按一次的代价远小于静默丢内容）。

logcat tag `StownestBackGuard` 的三类行：

| 类别 | 原文（`[back-guard] ...`） | 级别 | 行为 |
| :--- | :--- | :--- | :--- |
| 放行 | `can-leave=true -> finish` | `Log.i` | `setEnabled(false)` + `finish()` |
| 交前端确认 | `can-leave=false -> ask front-end to confirm` | `Log.i` | 不 finish，紧接调 `__stownestRequestClose()` 弹「放弃修改？」 |
| 保守不放行 | `js-unavailable (timeout 300ms) -> keep app alive`、`js-unavailable (<异常>) -> keep app alive`、`js-contract-missing -> keep app alive` | `Log.w` | 不 finish，App 存活 |
| 例外（非失败路径） | `webview-null -> finish` | `Log.w` | WebView 未起 → 按原行为放行（无页面即无未保存内容） |

#### 10.2.1 贴命令就能查

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"

# 0) 先确认设备在线：必须看到 "<serial>  device"（例：emulator-5554  device）
& $adb devices

# 1) 只看守卫（前台跟随，Ctrl+C 结束）
& $adb logcat -s StownestBackGuard

# 2) 带上下文抓取：守卫行 + 崩溃栈，取最近 200 行（复现一次后退出来看）
& $adb logcat -s StownestBackGuard:* AndroidRuntime:E | tail -n 200

# 3) 事后回看（不跟随）
& $adb logcat -d -s StownestBackGuard | tail -n 100
```

#### 10.2.2 现象 → 该看哪一行 → 说明什么

| 现象 | 该看的日志行 | 说明什么 / **这不是 bug 的判据** |
| :--- | :--- | :--- |
| 按返回键 App 退出 | `can-leave=true -> finish` | 前端判「无脏位、无浮层」→ 放行正确。**判据**：退出前必须有这一行；有它才叫设计行为，没有它却退出了才说明存在绕过守卫的 finish 路径，那时才查 |
| 按返回键**没反应、也不弹框** | `js-unavailable (timeout 300ms) -> keep app alive` / `js-unavailable (<异常>) -> keep app alive` / `js-contract-missing -> keep app alive` | **判据**：`js-unavailable (timeout 300ms)` = JS 判定没在 300ms 内返回，App **刻意不退出**（宁可多按一次，不静默丢数据），排查方向是 **JS 主线程是否被长任务堵住 / WebView 是否还没装配契约**，不要改 native 的 finish 逻辑；`js-contract-missing` = 回调给 `null`（契约没装上），查 `main.ts` 是否执行到 `installBackGuard()`、契约是否被挪进 DEV 门控（见 §10.1） |
| 按返回键弹了「放弃修改？」 | `can-leave=false -> ask front-end to confirm` | 前端判有脏位/浮层 → 交前端确认、App 存活。**判据**：弹确认正是 D1 修法本体，不是弹错 |
| 返回键直接放行、页面像没加载 | `webview-null -> finish` | WebView 还没起来 → 按原行为 `leave()`。**判据**：没有页面就没有「未保存内容」，这是唯一「非 `true` 也 finish」的分支 |

判读口诀：**有 `can-leave=true` 才该退出；`can-leave=false` 弹确认是正常；`js-*` 与 `webview-null` 都是刻意分支。**

> 实测范围：三条命令已在 `emulator-5554`（Android 16，`com.stownest.app` 在跑）跑通、过滤生效，
> 但该次未触发返回键，输出为空；日志行**原文**来源 = §9.2 的端侧实跑 logcat 引用 + `MainActivity` 源码字面量。
> 无设备 / 无 `adb` 的环境里这些命令**未实测**，引用时按「来源 = 端侧 spec + 源码」标注，不要写成已验证。

### 10.3 backlog（本次不做，已记 backlog）：`value.contains("true")` 的技术债

`MainActivity.installBackGuard()` 用 `if (value != null && value.contains("true"))` 判放行，
依赖 `evaluateJavascript` 回调的 **JSON 文本匹配**。当前契约只回一个 boolean，形状稳定所以可接受；
但**返回结构一变就误判**：例如改成 `{"canLeave":"false","note":"contains true"}`，`contains("true")`
会判成放行 → 直接丢数据。

将来改它时**必须连带一条「返回结构变更」契约测试**，给出判定表（原生侧解析函数对四种输入的期望行为），
否则修法本身只是换一种脆弱点：

| `evaluateJavascript` 回调输入 | 期望行为 | 期望日志 |
| :--- | :--- | :--- |
| `true`（JSON 文本 `"true"`） | 放行：`setEnabled(false)` + `finish()` | `can-leave=true -> finish` |
| `false`（JSON 文本 `"false"`） | **不** finish，调 `window.__stownestRequestClose()` | `can-leave=false -> ask front-end to confirm` |
| `null`（`"null"` / 无返回 / 契约未装） | **不** finish（保守） | `js-contract-missing -> keep app alive` |
| 抛异常（`evaluateJavascript` throw）或 300ms 超时 | **不** finish（保守） | `js-unavailable (...) -> keep app alive` |

**本次不做，已记 backlog。**

### 10.4 自证（docs-only）

```text
$ git diff --name-only origin/master
apps/mobile/android/README.md
docs/qa/18-b-group-keyboard-and-safe-area.md
tests/e2e/README.md
```

三个文件，全部是 Markdown：`apps/mobile/android/README.md`（§10 原生产侧）、本文件（§10 验收侧）、
`tests/e2e/README.md`（「别给旋转弧加 `data-testid`」那节 —— 这是 item 81 **追加的第四件事**，同属 docs-only，
不是另一笔 PR）。

零产品代码改动：`apps/mobile/src/services/backGuard.ts`、`MainActivity.java`、`apps/mobile/src/main.ts`、
两份 spec（`apps/mobile/src/__tests__/services/backGuard.spec.ts`、`tests/e2e-android/specs/17-b-group-backkey-guard.spec.ts`）
全部 0 改动；不重刷 golden、不动 `225280`、不改 `.github/**`、不加/不改测试。
