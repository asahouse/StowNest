# D 组（issue #41 D1~D9）实施与验收报告 —— 文本与标签：Pin 抽稀 / 胶囊 ≤2 / 状态条 / 字号下限

> **基于 `c212ca9`（含 #54/#56）取证；此前基于 `fffddd3` 的全部作废。**
> `git rev-parse origin/master` 实测：`c212ca9dbc9e8f2341d1676ce8372eab3e602c0a`
> 本轮 head：`4b723fb949f6eedd8f6faecc91d5af4061abe40c`（分支 `asahouse/d1-d9-pin-labels-rb`）
> 取证环境：Windows 11 + Chromium（SwiftShader）+ `vite dev`；D 组 E2E 全部打桩（不依赖 docker / 真库）。

---

## 0. 结论（逐条 D1~D9）

| 验收 | 结论 | 实现位置 | 断言 / 证据 |
| :--- | :--: | :--- | :--- |
| D1 Pin ≤3（S0<390 ≤2）+ 间距 ≥8px | ✅ | `engine/pinLayout.ts`（`pinLimitForViewport` / `selectVisiblePins`）+ `SpaceCanvas.vue` 量真实矩形 | `09h` 每档 D1 两条；单测 14 条；实测 `data-pin-limit` 2/3/3/3 |
| D2 优先级 + 稳定排序 | ✅ | `pinLayout.comparePins()`：选中 > 临期 > 件数 > `furnitureId` 码元序 | `09h` D2 四档 + 跨档守卫（`candidates=4/4/1/4`）；单测含 100 次洗牌与 `Map.values()` 注入 |
| D3 溢出 `+N` + 点开可见被聚合项 | ✅ | `SpaceCanvas` 的 `pin-overflow-chip` / `pin-overflow-panel` | `09h` D3：芯片文案 `+N`、面板行数=N、每行 ≥44、点行可定位（`data-state=selected`） |
| D4 面板/键盘/任务态全隐，编辑态唯一例外 | ✅ | `SpaceCanvas.pinMode`（含 `html[data-kb=open]` 观察器）；引擎 `emphasisFurnitureId` 保证编辑目标不被裁掉 | `09h` D4（expanded / 键盘 / 搜索层 / itemEdit 各一条）；`09` A8/A9 原样通过 |
| D5 顶栏胶囊 ≤2 + 「更多」 | ✅ | `TopOverlayBar`：`data-top-capsule` 注册表，前 2 个可见，第 3 个进 `top-more-panel` | `09h` D5 四档；桌面 focused 出现「更多」、点开可回大视野；`09e` F1 遮挡矩阵 32 条全绿 |
| D6 长文本省略 + 展开入口（不吃点击区） | ✅ | Pin：`data-pin-label` + `truncate` + `title/aria-label` + 点 Pin 展开全名；屋企名：菜单首行全名 | `09h` D6：`data-pin-truncated=true`、`text-overflow:ellipsis`、文字中心 `elementFromPoint` 命中本 Pin、面板标题给全名 |
| D7 状态条与 canvas 不相交 + 同屏 ≤2 | ✅ | `useSpaceStore.statusRows`（优先级 connection>viewer>preview，截断 2）+ `StatusStrip` 文档流多行 + `SpaceCanvas` 让位 | `09h` D7：断网+只读双行、`strip.bottom ≤ stage.top`、`position ∈ {static,relative}`、行高 ≥72 |
| D8 Pin 宽度上限 120/160/200 | ✅ | `style.css --pin-max-w`（390/1024 断点）+ Pin 根 `max-width` | `09h` D8 四档：`data-pin-max-w`=120/160/200，实测宽度 ≤ 上限 +0.5，超长必省略 |
| D9 无 <11px / 无半像素字号 | ✅ | 复用既有 7 个 token 类；新增文本全部用 `text-caption/micro` | `guard:text-tokens`、`guard:text-token-ancestors`；`09h` D9 四档运行时扫描（首屏/focused/+N 面板） |

硬约束核对：

1. 五个入口未改：`?state=offline`、`data-overlay-task`、`data-open-task`、`data-pin[data-state=editing]`、`[data-close-task]` —— `09` 的入口契约 6 条 + A5/A8/A9 全部原样通过。
2. 新样式没有引入新 z 值：`guard:z-index` 允许集仍为 `0/10/20/25/30/50/60/80/100`，全仓 0 违规。
3. `SplashScreen` → `AuthPanel` 的 DOM 顺序未回退（本轮没有重排根节点；`01`/`09d` 原样通过）。
4. `min-h-[Npx]` 未新增低于 44dp 的可交互元素：`guard:touch-targets`（#49 合入后）`<44 命中 = 0`；字号无 root/html 兜底，`guard:text-token-ancestors` 全绿。
5. `ci-mobile.yml` 的 `SIZE_BYTES > 225280` 未动；golden 容差 `maxDiffPixelRatio: 0.015` 未动；安全扫描未删。
6. 主 chunk 字节（`pnpm build`，同路径对比 `origin/master`）：

| 项 | origin/master（c212ca9） | 本轮 4b723fb | 增量 |
| :--- | ---: | ---: | ---: |
| 主入口 `assets/index-*.js` | 160 016 B | **170 585 B** | **+10 569 B** |
| 首屏 eager 闭包（index + vendor-icons + vendor-telemetry + vendor-three + vendor-vue） | 821 128 B | 831 697 B | +10 569 B |
| dist 全部 JS | 936 109 B | 946 678 B | +10 569 B |

预算 225 280 B，余量 54 695 B；`guard:prod-probes` 6 个关键字 0 命中、无 dev chunk。

**+10 569 B 的逐项归因**（在 head 上逐文件回退到 origin/master 后重新 `pnpm build` 的实测差值；CSS 在独立文件）：

| 改动 | 主 chunk 增量 |
| :--- | ---: |
| Pin 抽稀/排序/间距/`+N`/宽度 token（`SpaceCanvas` + `pinLayout.ts` + 引擎 `emphasis`） | **+6 674 B** |
| `TopOverlayBar`（胶囊注册表/更多面板/`fonts.ready` 重判） | **+1 929 B** |
| `StatusStrip` 多行状态条 | **+660 B** |
| `useSpaceStore.statusRows`（+优先级/截断） | **+393 B** |
| `BottomSheetPanel` 删除两条横幅（净减少） | **−634 B** |
| 交互/压缩非可加残差（逐文件回退互相影响） | +1 547 B |
| **合计（JS）** | **+10 569 B** |
| `index-*.css`（`--pin-max-w`/`--status-row-gap` + reduce-motion 块） | +1 034 B（47 902 → 48 936 B） |

**能否拆出首屏**：评估过，**无安全拆分点**。最大项是 Pin 抽稀/排序（6.7 KB），它是首屏 3D 标签直接要用的纯逻辑，
不能异步；「更多」面板与 `+N` 面板都是小段模板（同文件内），拆成异步组件要新增 `Suspense` 边界与打开时的
焦点/关闭时序（A4 的唯一气泡互斥会变复杂），收益 < 1 KB 且引入新的异步面，放弃并记录该评估结论。

---

## 1. 改动清单

| 文件 | 改动 |
| :--- | :--- |
| `apps/mobile/src/engine/pinLayout.ts`（新增） | 纯函数：上限分档、优先级比较器、上限+间距一次贪心（含 `limit/gap/unmeasured` 原因）、`+N` 锚点与夹取、宽度分档 |
| `apps/mobile/src/engine/SpaceViewportEngine.ts` | 删除 76×28 的「投影近似避让」（由真实矩形排版替代）；新增 `emphasisFurnitureId`（编辑/expanded 目标跳过屏幕外裁剪，保证 A8/D4 在 1080×2400 也有 1 个 editing Pin） |
| `apps/mobile/src/components/SpaceCanvas.vue` | Pin 抽稀/隐藏（`visibility` 保留可测矩形 + `data-pin-hidden`）、`+N` 胶囊与面板、`data-pin-truncated`、`--pin-max-w`、键盘态观察器、`statusRows` 让位 |
| `apps/mobile/src/components/TopOverlayBar.vue` | 胶囊注册表（`data-top-capsule`）+ 前 2 可见 + `top-more-btn/panel`；屋企全名入口（`household-menu-current-name`）；**品牌 compact 在 `document.fonts.ready` 后重判**（确定性修复，见 §5） |
| `apps/mobile/src/components/StatusStrip.vue` | 多行状态条：`statusRows` 驱动、`data-status-row[-id]`、保留 `offline-banner`/`data-state` 契约、行高/行距 token |
| `apps/mobile/src/components/BottomSheetPanel.vue` | 删除滚动流里的「离线预览」「访客只读」两条（收口到 StatusStrip） |
| `apps/mobile/src/stores/useSpaceStore.ts` | 新增 `StatusRow`、`STATUS_ROW_LIMIT=2`、`statusRows`（优先级 + 截断） |
| `apps/mobile/src/style.css` | `--pin-max-w`（120/160/200）、`--status-row-gap`；`@media (prefers-reduced-motion: reduce)` 停掉 splash 两条 infinite 动画（保留 40% 静止条与 `splash-caption` 文案） |
| `tests/e2e/support/dGroupFixture.ts`（新增） | 可参数化 snapshot（家具/件数/临期/屋企名）、`bootDGroup`（可 delay）、Pin 层报告、字体违规扫描 |
| `tests/e2e/specs/09h-d-group-pins-labels.spec.ts`（新增） | 四档视口（360×640@130 / 390×844@100 / 1080×2400@100 / 1440×900@100）× D1~D9 + 跨档守卫 + 交叉确认 + reduce-motion，**45 条** |

---

## 2. 视口档（逐档列名）

1. `360×640 @130%`（dpr 2）—— S0，D1 的「≤2」判定档
2. `390×844 @100%`（dpr 2）—— S1 下界，D8=160 的起点
3. `1080×2400 @100%`（dpr 1）—— 任务书指定的物理分辨率直用档
4. `1440×900 @100%`（dpr 1）—— 桌面，D5「更多」与 D8=200 的判定档

D2 的候选数实测：`{"360x640@130":4,"390x844@100":4,"1080x2400@100":1,"1440x900@100":4}`。
1080×2400 只有 1 个候选是**几何结果**：正交相机横轴 = 7.8 × 660/2400 ≈ 2.145m，而 4 件家具 x∈[-1.15,1.6]（跨度 2.75m），
屏幕外裁剪后只剩 x=-0.3 那件；用例里用运行时断言固定了这个推导。跨档守卫另断言「除 1080 外每档 ≥2，且至少一档 ≥2」，
一旦所有档都只剩 1 个会直接 fail（不会退化成空洞断言）。

---

## 3. Golden：声明清单 → 同一次全量 → 对账

- **13 张 = 声明 7 张 + D7 波及 6 张（`03`/`04`/`05` 各两档）**；先前基于 `fffddd3` 的比例作废，取证基 `c212ca9`。
- **声明清单（13 个文件 / 10 屏档）**：
  `02-bedroom-overview`（android+desktop）、`03-medicine-focused`（两者）、`04-expiry-lens-xray`（两者）、
  `05-photo-scan-modal`（两者）、`07-state-empty-drawer`（仅 desktop）、`08-state-offline-banner`（两者）、
  `09-state-viewer-readonly`（两者）。
- **同一次全量**：`npx playwright test specs/05-visual-golden-screenshots.spec.ts --project=android-golden --project=desktop-preview --update-snapshots`
  → `android-golden: captured=9 failed=0 missing=0 skipped=0`、`desktop-preview` 同、`aggregate captured=18/18`，**10 passed**。
  容差 `maxDiffPixelRatio: 0.015` 与 `SIZE_BYTES > 225280` 均未动。
- **对账**：`git diff --name-only origin/master -- tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots | wc -l` = **13**，逐条等于声明清单。
- 三图 + ratio + 区域表：`docs/qa/artifacts/20261213-d-group/golden/`（`--1-before` 来自 `git show origin/master:<png>`、`--2-after`、`--3-diff`；`region-table.md` / `region-table.json`、`../geometry.md`）。
- 逐张区域表（`region-table.md`）：状态条带 bbox、其下方区域 bbox、顶栏带/胶囊区/品牌文字区像素、5-Tab+安全区像素。
  **移动档 5-Tab+安全区 5 张全为 0**；桌面档非 0 是既有基线陈旧（841 vs 836），单独标注。

**03/04 拆因实验**（把 `TopOverlayBar.vue` 临时还原成 master = 去掉 D5 与品牌重判，同一 dev server 只跑 Core-5 测量，不写基线）：

| 变体 | 03 android | 03 desktop |
| :--- | ---: | ---: |
| 完整分支（D7+D5+品牌确定化+Pin 抽稀） | 0.17 | 0.10 |
| 去掉 TopOverlayBar 改动（= D7 + Pin 抽稀） | **0.17** | **0.10** |

结论：**0.17/0.10 全部来自 D7（状态条入流 + canvas 让位重新取景 + 面板内容上移）与 Pin 抽稀**；
D5 只占胶囊区 5963–6600 px（≈0.4%，android 0 px），品牌确定化只占 806 px（05 为 1485 px），二者都不改变 ratio 分级。

**05 命中测试**（`09h` 用例「D7 × 05」）：状态条 y 58–94、弹窗内容卡片 y=101，`strip.bottom 94 ≤ 101` 零相交；
状态条中心 `elementFromPoint` 命中弹窗**遮罩**（`hitInModal=true / hitInCard=false / hitInStrip=false`）——
全屏扫描弹窗属 PO 口径的沉浸式例外；关闭弹窗后状态条仍在。

### 3.1 逐张因果（非概括）

| 图 | ratio（android/desktop） | 因果 |
| :--- | :--- | :--- |
| `02-bedroom-overview` | 0.15 / 0.11 | **D7**：demo 态「离线预览」从面板收进 StatusStrip（+1 行、canvas 让位并重新取景、面板内容上移）；**D1~D3**：Pin 抽稀到 3/2 个 + `+N` 芯片 |
| `03-medicine-focused` | 0.17 / 0.10 | **D7** 同上；desktop 另有 **D5**（focused 态第 3 个胶囊「返回区间大视野」→「更多」）；android 另有 **品牌 compact 确定性修复**（见 §5） |
| `04-expiry-lens-xray` | 0.17 / 0.10 | 同 03（D7 + desktop D5 + android 品牌确定化） |
| `05-photo-scan-modal` | 0.05 / 0.06 | **D7**（弹窗上方的状态条带与 canvas 让位）；desktop 另有 **D5**（Core-5 顺序执行，05 仍处于 focused 态 → 「更多」） |
| `07-state-empty-drawer`（desktop） | — / 0.02 | **D5**：focused 态胶囊 ≤2，返回胶囊进「更多」；其余为玻璃胶囊背后 3D 场景消失的像素差（D7 在 demo 态的老问题不适用，此图是 online stub，无新增状态行） |
| `08-state-offline-banner` | 0.17 / 0.12 | **D7**（preview 行入条）+ **D1~D3**（Pin 抽稀/聚合） |
| `09-state-viewer-readonly` | 0.17 / 0.10 | **D7**（viewer 行入条）+ **D5**（desktop focused 态「更多」） |

### 3.2 区域证据（`geometry.md` 全文 + `region-table.json`）

- 移动档 **5-Tab 与安全区 0 变化**（`nav+safe=0`，13 张里 6 张移动图全部如此）。
- 桌面档 `nav+safe` 有 2.5k–9.6k 像素差：这是**一条既有的 5px 基线陈旧**——`origin/master` 的干净 checkout 实测
  nav 顶边 841/高 59，而基线图里是 836（master 自己渲染也是 841；它绿是因为这 5px 只占 0.2% < 1.5%）。
  与 D 组改动无关，已在 PR 里单独标注（见 §6 待裁定 ④）。
- D7 的真实区域效果**不是纯 36px 下移**：`SpaceCanvas` 在有状态行时让位（`relative flex-1`），
  03 场景 390 宽实测 stage `top 0→94 / height 455.8→361.8`，正交相机 `left/right ±3.763→±4.74`
  （`top/bottom ±4.4` 与 `zoom 1.85` 不变）= **按新容器高度重新取景**；顶栏带因此有 37.8% 像素变化
  （玻璃胶囊失去 3D 背景），bbox `(0,0)-(272,57)`。见 §6 待裁定 ③。

---

## 4. 交叉确认：启动页生命周期（#56）× 品牌 compact 判定

三条用例（`09h` 末尾）：

1. **正常网络**：读 `compact` 时 `[data-splash]` 数量必须为 0；`document.fonts.ready` + 两帧后再读，
   `compact` 不得翻转，且与「overflowWhenRendered ≤ 1px」规则一致。
2. **慢网 >3s**（所有 mock 接口统一 +3.5s）：启动页移除仍早于 `compact` 判定，判定稳定不翻转；
   用例实测启动耗时 >3s（慢网档自证）。
3. **反方向（fonts.ready 永不来）**：`addInitScript` 把 `document.fonts.ready` 换成永不 resolve 的 Promise →
   主壳仍在 15s 内渲染、`[data-splash]` 为 0、`compact` 有确定值。字体重判只是挂 `then`，**不阻塞**渲染，
   不会绕过 `authBooting` 的 15s 上限。

`prefers-reduced-motion: reduce`：`.splash-progress-indeterminate` / `.splash-spinner` 的 `animation-name` 为 `none`，
不定态条仍保留 **40% 宽度可见**，`[data-testid="splash-caption"]` 文案「正在连接服务端…」仍在；
判定出结论后启动页整棵子树移除（不把「加载中」变成静止无反馈）。

---

## 5. ⑤ 品牌 compact 的确定性修复（单独一条因果）

`TopOverlayBar.decideBrandCompact()` 只在 mount 时判一次；首帧字体未就绪时量到的是 fallback 字形宽度，
会把「其实放得下」判成放不下并**锁死**（只有宽度变化才重判）。本轮在 `document.fonts.ready` 后再判一次 +
下一帧重判。修后 390 宽的品牌文字是**确定值 = 可见**（`overflowWhenRendered=0`），不再是时序抖动。
这与 D7 分开计因果，`region-table.json` 中也把它记作「确定性变化」。

---

## 6. 守卫 / 体积 / 测试实跑

| 检查 | 结果 |
| :--- | :--- |
| `pnpm type-check` | 通过 |
| `pnpm test`（vitest） | **21 文件 / 194 passed** |
| `guard:z-index` / `guard:text-tokens` / `guard:text-token-ancestors` | 全绿（允许集不变） |
| `guard:touch-targets`（#49） | `<44 命中 = 0`（仅打印 3 条装饰元素豁免：RoomScrubber 拇指、Pin 圆点） |
| `guard:icon-keys` / `guard:prod-probes` | 全绿；6 个探针关键字 0 命中、无 dev chunk |
| `09h`（D1~D9 + 交叉确认 + reduce + D7×05 命中测试） | **46 passed / 0 failed / 4.9m**，逐条耗时见 `logs/09h-durations.md` |
| 回归 `09` + `09d` + `01` + `09e`（android-standard） | **122 passed / 0 failed / 8.0m** |
| golden（两 project 全量） | **18/18 captured、skipped=0、10 passed**（同一次 `--update-snapshots`） |

原始输出：`logs/09h-run.txt`、`logs/regression-09-09d-01-09e.txt`、`logs/golden-final-update-18of18.txt`、
`logs/build-master.txt` / `build-branch.txt`、`logs/geometry-probe.json`。

---

## 7. 待 PO 裁定的两处（已上报，未自行吸收）

- ③ D7 的构图变化（canvas 让位 + 相机重新取景 + 顶栏失去 3D 背景）超出「状态条带 + 整体下移」的原始描述，
  是否按 D7 接收（新基线记录真实渲染），还是改覆盖式实现后作废这 13 张重跑。
- ④ 桌面 5-Tab 的 5px 是**既有基线陈旧**（master 代码本来就渲染 841，基线是 836，只占 0.2% 容差内）。
  是接受新基线，还是先在 master 上单独刷新这批桌面基线再重跑 D 组 13 张。
