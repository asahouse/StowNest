# 主包拆分方案（C 组开工前置 / 只出方案与测量，不动业务代码）

- 日期：2026-12-11
- 基线 commit：`5274a25`（A 组浮层互斥 PR #44 合入后的 master；本方案所在分支 `asahouse/bundle-split-plan` 已 rebase 到该 commit，工作区干净）
- 对照基线 commit：`e6a21b2`（PR #44 之前的 master，即「前一版 214422 B」那棵树）
- 工具链实测：Node 24.12.0 / pnpm 11.28.5 / `vite@8.4.2`（底层 `rolldown@1.4.0`）
- 交付物：本文件。**不实施拆分、不开 PR、不合并、不改任何生产代码逻辑、不动 `.github/workflows/ci-mobile.yml` 的 225280。**

---

## 0. 结论摘要（TL;DR）

| 指标 | 现状（5274a25） | 推荐拆分后（P1 全做 + 相机懒加载） |
| --- | --- | --- |
| 受 CI 门禁的主 chunk `dist/assets/index-*.js` | **220 807 B** | **150 397 B**（−70 410 B） |
| CI 门禁上限 | 225 280 B | 225 280 B（不变） |
| 主 chunk 余量 | **4 473 B** | **74 883 B** |
| 首屏 JS 总量（index.html + modulepreload 闭包） | 895 719 B | 825 309 B（−70 410 B） |

- 前三位拆分点（均为**实测**字节数，不是估算，限推荐落地集）：① `SpaceEditSheet` 改异步组件 **−26 138 B**；② `HouseholdManageSheet` 改异步 **−15 300 B**；③ `PhotoScanModal` 改异步 **−13 521 B**。（另有 `BottomSheetPanel` 异步实测 **−28 288 B**、3D 视口惰性化 **−28 194 B（首屏 −565 007 B）**，两者因影响首屏/首帧被排除在推荐集外，见 §2.8。）
- 推荐执行的 5 个拆分点合计（实测组合构建）**−61 016 B**；再加「`@capacitor/camera` 调用点动态 import」**−9 402 B**，落到 **150 397 B**，给 C 组留 **74 883 B**。
- 任务书里点名的「`manualChunks` 从 vendor 级扩到 6 个任务层根级」**经实测不成立**（§2.8③）：在静态 import 下它只是把字节从受门禁的 `index-*.js` 挪到同样被 `modulepreload` 的 chunk 里（门禁数字 −123 868 B，首屏总量仅 −34 376 B，且比真拆分**多 26 640 B**）；在动态 import 下它连门禁数字都只再降一点、首屏反而**多 14 681 B**。结论：任务层边界用 `defineAsyncComponent` 真拆，**不要**用 codeSplitting 组来凑门禁。
- 36 键图标/标签词典按需加载**实测收益 0 B**（§2.8①）：整份 `itemIconRegistry.ts` 只有 3 340 B（含 20 个内联 SVG），标签词典本体 minify 后约 800 B，且主 chunk 里 `BottomSheetPanel` 需要 `resolveItemBadgeVisual` 的热路径；拆出去只会多一次请求。
- 备选「上调门禁」方案见 §4.3，**须 PO 批复**，本方案不实施。

---

## 1. 现状测量

### 1.1 测量命令与环境

```sh
cd apps/mobile
pnpm install --frozen-lockfile      # 依赖与 CI 同版本
pnpm build                          # vite 8.4.2 / rolldown 1.4.0
ls -l dist/assets/*.js
wc -c dist/assets/index-*.js        # 与 CI 第 64 行同一口径
```

### 1.2 现状全量 chunk 列表（`pnpm build` @ 5274a25，实测字节）

```
-rw-r--r--  6623  dist/assets/BatchIngestSheet-BpxcsooA.js
-rw-r--r--  8125  dist/assets/ItemLifecycleSheet-CwvfYw4p.js
-rw-r--r--  220807 dist/assets/index-_s8wkLg9.js          ← CI 门禁对象
-rw-r--r--  3128  dist/assets/itemLifecycleActions-D3KlssV9.js
-rw-r--r--  13859 dist/assets/spatial-DgTtkq1D.js
-rw-r--r--  11122 dist/assets/vendor-icons-BZgYhxhm.js
-rw-r--r--  35285 dist/assets/vendor-telemetry-DVD84GLT.js
-rw-r--r--  536813 dist/assets/vendor-three-D_JvbaZ4.js
-rw-r--r--  77833 dist/assets/vendor-vue-wmcp9rAJ.js
-rw-r--r--  4438  dist/assets/web-CIQb1FYT.js
-rw-r--r--  894   dist/assets/web-j8Z91VbU.js
------------------------------------------------------------------------
JS 合计 918 927 B（11 个 chunk）；CSS 42 640 B（gzip 9.08 kB）
```

首屏 eager 闭包（`index.html` 的 `<script src>` + 5 条 `modulepreload` + 它们的传递静态 import）：

```
220807 index-_s8wkLg9.js
 13859 spatial-DgTtkq1D.js
 11122 vendor-icons-BZgYhxhm.js
 35285 vendor-telemetry-DVD84GLT.js
536813 vendor-three-D_JvbaZ4.js
 77833 vendor-vue-wmcp9rAJ.js
----- 895 719 B / 6 个文件（另有 1 个 CSS 42 640 B）
```

要点：`vendor-three`（536 813 B）虽然已经是独立 chunk，但它是 `modulepreload`，**今天就在首屏下载**。所以「主 chunk 门禁」与「用户首屏下载量」是两个数，本方案对两者分开给出实测值。

### 1.3 门禁余量（按 CI 实际口径重算）

`225 280 − 220 807 = 4 473 B`（余量占门禁 **1.99%**）。任务书写的「4254 B（1.89%）」对应上限 225 061 B，与 workflow 第 64 行的 225 280 不一致；以 workflow 实测为准：**4 473 B**。

### 1.4 前一版基线 → 现状的 +6 385 B 归因

对 `e6a21b2` 与 `5274a25` 各做一次 `pnpm build --sourcemap`，再用 sourcemap 逐段把生成字节归属到源模块（脚本见附录 A），两次归属相减即为增量来源：

| 源模块 | 214 422 B 版 | 220 807 B 版 | Δ |
| --- | ---: | ---: | ---: |
| `src/constants/itemIconRegistry.ts` | 3 340 | 3 340 | 0 |
| `src/components/SearchPanel.vue`（**新增**） | 0 | 2 905 | **+2 905** |
| `src/stores/useSpaceStore.ts`（+178 行：浮层互斥状态机） | 26 344 | 27 669 | **+1 325** |
| `src/components/SpaceCanvas.vue`（接管 `?state` 探针口径） | 3 863 | 5 084 | **+1 221** |
| 无源归属段（rolldown 运行时/提升的小工具） | 29 228 | 30 419 | **+1 191** |
| `src/components/HouseholdManageSheet.vue` | 11 777 | 12 679 | **+902** |
| `src/components/StatusStrip.vue`（**新增**） | 0 | 562 | **+562** |
| `src/App.vue`（新增 StatusStrip/SearchPanel 装配） | 1 875 | 2 070 | **+195** |
| `src/components/RoomScrubber.vue` | 3 032 | 3 171 | **+139** |
| `src/components/PhotoScanModal.vue` | 9 781 | 9 877 | +96 |
| `src/components/SpaceEditSheet.vue` | 19 929 | 20 008 | +79 |
| `src/components/SplashScreen.vue` | 978 | 991 | +13 |
| `src/engine/SpaceViewportEngine.ts` | 20 705 | 20 717 | +2 |
| `src/components/AuthPanel.vue` | 7 343 | 7 345 | +2 |
| `src/components/TopOverlayBar.vue`（搜索面板搬出去） | 7 149 | 5 070 | **−2 079** |
| `src/components/BottomSheetPanel.vue` | 18 404 | 18 227 | −177 |
| 其余模块（未列出者）净变动 | — | — | +10 |
| **合计** | **214 422** | **220 807** | **+6 385** |

一句话归因：**A 组新增的 `SearchPanel` + `StatusStrip` + 浮层状态机（store/SpaceCanvas/HouseholdManageSheet）共 +6 385 B，其中 `TopOverlayBar` 因搜索面板外移回吐 2 079 B。**
（`apps/mobile/src/dev/e2eStateOverrides.ts` 与 `src/dev/` 没有被计入：`DEV_HARNESS_ENABLED` 在生产构建被折叠为 `false`，动态 import 连 chunk 都不产出，见 §1.5。）

### 1.5 红线复核（现状包，实测）

```
$ node scripts/guard-prod-bundle-probes.mjs
[prod-probes] 扫描 dist：13 个文本产物文件
  state=offline → 0 命中 ✓       __stownet → 0 命中 ✓
  __STOWNEST_E2E → 0 命中 ✓      stownest123 → 0 命中 ✓
  allowMixedContent → 0 命中 ✓   __stowTest → 0 命中 ✓
  e2eStateOverrides → 0 命中 ✓   未生成任何 dev/e2e 专用 chunk ✓
GUARD_EXIT=0
```

`git diff 5274a25 -- .github/workflows/ci-mobile.yml` 为空，门禁数字未被改动。

---

## 2. 拆分点清单（按实测收益排序）

### 2.0 测量方法与判据

每个数字都来自**真实构建变体**：在 `5274a25` 的临时副本（`apps/mobile`，`pnpm install --frozen-lockfile` 同锁文件）里只改一处 import 边界，`rm -rf dist && pnpm build`，取 `wc -c dist/assets/index-*.js`；并对关键变体再跑一遍「首屏 eager 闭包」求和，区分**真拆**与**只是挪出门禁文件**。全表见附录 B。

两个判据必须同时看：

- `Δ门禁`：受 CI 门禁的 `index-*.js` 变化（C 组真正的预算口径）。
- `Δ首屏`：`index.html` 里所有 eager chunk 之和（用户真正下载的量）。**门禁降了而首屏没降 = 数字游戏，不算拆分。**

### 2.1 P1 · `SpaceEditSheet` → `defineAsyncComponent`（实测 Δ门禁 −26 138 B，首屏同步 −26 138 B）

- 拆什么：`apps/mobile/src/App.vue:19` 的静态 `import SpaceEditSheet from '@/components/SpaceEditSheet.vue'`（组件本体 20 008 B + 其独占依赖）。
- 怎么拆：与 `ItemLifecycleSheet` / `BatchIngestSheet` 同一写法（文件里已有先例，`App.vue:17-18`）：
  ```ts
  const SpaceEditSheet = defineAsyncComponent(() => import('@/components/SpaceEditSheet.vue'));
  ```
- 实测：`220 807 → 194 669`（−26 138）；新 chunk `SpaceEditSheet-*.js = 26 570 B`，首次打开才请求。
- 依据：变体 V3；chunk 列表显示新增一个 26 570 B 的懒 chunk，`spatial` 共享 chunk 仍是 13 859 B 未被拆散。
- 风险：首次点「编辑空间」多一次 26.5 kB 请求（3G 约 200–400 ms）。缓解：`pointerenter`/`requestIdleCallback` 预热 `import()`；面板打开有既有 sheet 动效遮住。

### 2.2 P1 · `HouseholdManageSheet` → `defineAsyncComponent`（实测 −15 300 B）

- 拆什么：`App.vue:12` 静态 import（12 679 B + 独占依赖）。
- 怎么拆：同上 `defineAsyncComponent`。
- 实测：`220 807 → 205 507`（−15 300）；新 chunk 15 766 B。
- 依据：变体 V4。
- 风险：家庭管理面板是低频入口（顶栏菜单 → 家庭），首开延迟可接受；`invites` 推送相关逻辑在 store 里，不在组件里，拆出去不影响推送处理。

### 2.3 P1 · 相机调用点动态化（`@capacitor/camera`，实测 −9 402 B）

- 拆什么：`src/services/nativeBridge.ts:2` 的静态 `import { Camera, CameraResultType, CameraSource } from '@capacitor/camera'` —— 它让 `@capacitor/camera` 的 web 实现（8 127 B）+ definitions（1 453 B）常驻主 chunk，而唯一调用点是 `captureCompartmentPhoto()`（只有 `PhotoScanModal` 调）。
- 怎么拆：把 import 挪进函数体：
  ```ts
  async captureCompartmentPhoto(): Promise<string | null> {
    if (!Capacitor.isNativePlatform()) return null;
    const { Camera, CameraResultType, CameraSource } = await import('@capacitor/camera');
    ...
  }
  ```
- 实测：`220 807 → 211 405`（−9 402）；相机实现落到懒 chunk `esm-*.js = 9 709 B`。
- 依据：变体 V17；组合进 P1 后合计 V14 = `150 397`（−70 410），首屏同步 −70 410。
- 风险：极低（调用点在用户点击后，权限弹窗本来就有延迟）；`isNative()` 判定不依赖 camera 插件。

### 2.4 P1 · `PhotoScanModal` → `defineAsyncComponent`（实测 −13 521 B）

- 拆什么：`App.vue:13` 静态 import（组件 9 877 B + 独占依赖）。
- 怎么拆：`const PhotoScanModal = defineAsyncComponent(() => import('@/components/PhotoScanModal.vue'));`
- 实测：`220 807 → 207 286`（−13 521）；新 chunk `PhotoScanModal-*.js = 14 042 B`（与 P1-2.3 合并后更大，因为相机实现也进来）。
- 依据：变体 V1。
- 风险：扫码面板首开延迟；`import.meta.env.DEV` 之间的探针逻辑在该组件内已被守卫，动态化不改变产物内容（§1.5 已验）。

### 2.5 P1 · `SearchPanel` → `defineAsyncComponent`（实测 −5 215 B）

- 拆什么：`App.vue:8` 静态 import（2 905 B + `illu-empty-search.svg` 等）。
- 怎么拆：`defineAsyncComponent`；**建议同时加预热**：顶栏搜索按钮 `pointerdown` 时 `void import('@/components/SearchPanel.vue')`，因为搜索是「点开就要立刻能打字」的入口，焦点/输入不应等网络。
- 实测：`220 807 → 215 592`（−5 215）；新 chunk 5 588 B。
- 依据：变体 V5。
- 风险：搜索首字输入前的焦点竞态（`SearchPanel` 内部 `nextTick` 聚焦）。**必须**在 e2e 09 组合矩阵里确认「搜索打开即可输入」；建议预热 + `Suspense` 兜底。

### 2.6 P1 合计（实测组合构建，不是简单相加）

| 组合 | 主 chunk | Δ门禁 | 首屏总量 | Δ首屏 |
| --- | ---: | ---: | ---: | ---: |
| 现状 | 220 807 | — | 895 719 | — |
| P1 五项（2.1/2.2/2.4/2.5 + 标签词典抽模块，后者实测 0 B） | 159 791 | −61 016 | 834 703 | −61 016 |
| **P1 五项 + 相机动态化（推荐落地集）** | **150 397** | **−70 410** | **825 309** | **−70 410** |
| 再加 2.7（mock 数据按需） | 131 760 | −89 047 | 813 070 | −82 649 |

（单项相加 −60 176，组合实测 −61 016：多出 840 B 来自共享 chunk 重排，属正常非可加性。）

### 2.7 P2 · `mockHousehold` 演示数据按需加载（实测 Δ门禁 −18 544 B / Δ首屏 −12 311 B，需 store 重构）

- 拆什么：`src/stores/useSpaceStore.ts:3` 静态 import 的 `MOCK_HOUSEHOLDS`（**12 565 B**，生产包也常驻），并用作 `const households = ref(structuredClone(MOCK_HOUSEHOLDS))` 的初值（`useSpaceStore.ts:106`）。
- 怎么拆：初值改 `ref<HouseholdSnapshot[]>([])`，`enterDemoMode()` 里 `const { MOCK_HOUSEHOLDS } = await import('@/data/mockHousehold')`；`enterDemoMode` 由同步变 `async`（调用方在 `AuthPanel`/演示入口，需 `await` 或 `.then`）。演示路径 `VITE_USE_MOCK` / 开发态按钮不经过首屏关键路径。
- 实测：变体 V8 `220 807 → 202 263`（−18 544）。但其中只有 **12 311 B 是真省**（V10 首屏 834 703 → V12 首屏 822 392），剩余 6 233 B 是 `apiClient`（12 300 B）与 `dist`（7 771 B）被挪成**仍被 modulepreload** 的独立 chunk —— 门禁数字好看、首屏没变。
- 依据：变体 V8 / V12 的 `index.html` + eager 闭包对比。
- 风险：中。改的是 store 初始化契约与 `enterDemoMode` 的同步性，会碰到 `__tests__/stores/*` 与演示模式 e2e；收益 12 kB。**建议 P1 落地后按需再做，不必抢在 C 组开工前。**

### 2.8 三个「不建议做」的候选（含任务书必查三处的实测结论）

#### ① 36 键图标/标签词典按需加载 —— 实测 **0 B**，不做

- 事实：`src/constants/itemIconRegistry.ts` 全量只有 **3 340 B**（20 个 `?raw` SVG 内联其中）；37 键标签词典 + 17 键扩展色板 minify 后约 **800 B**（变体 V10 里 `itemIconLabels-*.js = 800 B`）。
- 实测：把 `ITEM_ICON_LABELS` 抽成独立模块、两个消费方（`ItemLifecycleSheet` / `PhotoScanModal`，都已是懒 chunk）改从新模块 import，主 chunk **仍是 220 807 B（0 变化）**（变体 V7）。原因：`itemIconRegistry` 被主 chunk 里的 `BottomSheetPanel` 通过 `resolveItemBadgeVisual()` 热路径引用，从它再导出标签会把词典拉回主 chunk；抽干整份 registry 又会把 20 个 SVG 挪进懒 chunk，导致物品列表首屏图标闪烁。
- 结论：**不拆**。收益 ≤800 B，换一次请求与图标闪烁风险，不划算。文档里保留结论即可。

#### ② Three.js 3D 主体按任务层动态 import —— 首屏可省 **565 007 B**，但属产品决策（P3，非本方案默认动作）

- 事实：Three.js 本体 536 813 B 已在 `vendor-three` chunk，但它今天被 `index.html` `modulepreload`（引擎 `SpaceViewportEngine` 被 `SpaceCanvas` 静态 import），**首屏必下**。
- 实测：把 `SpaceCanvas` 改 `defineAsyncComponent`（引擎随之惰性，变体 V2）→ 主 chunk `220 807 → 192 613`（−28 194），**首屏总量 `895 719 → 330 712`（−565 007 B）**，`vendor-three` 从 `modulepreload` 列表消失。
- 代价：3D 视口是主界面（`App.vue:117`），惰性化后首帧是占位骨架。这会动首帧体验与 `tests/e2e/specs/05-visual-golden-screenshots.spec.ts` 的 18 张 golden（截图必须在 canvas ready 之后；**本方案不涉及改 golden**）。
- 结论：单看字节是最大杠杆（首屏 −63%），**但不能由工程单方面改**：要产品确认「首帧占位 + 首帧后预取」方案，并在实施时让 e2e 等 `[data-space-canvas]` ready 再截图。列入 §4.3 备选。
- 注意：任务书里「PhotoScan(AI) 面板按任务层动态 import」= §2.4，已列入 P1；`PhotoScanModal` 与 `three` 无依赖关系（相机走 Capacitor），两块要分开看。

#### ③ `manualChunks` 从 vendor 级扩到「6 个任务层根」级 —— **实测反效果，不做**

先纠正一个 API 事实：本项目 `vite@8.4.2` 走 rolldown，`vite.config.ts` 里用的是 `build.rolldownOptions.output.codeSplitting.groups`（现有 4 个 vendor 组），**不是 rollup 的 `manualChunks`**。两种做法都实测了：

| 变体 | 配置 | 主 chunk（门禁） | 首屏总量 | 判读 |
| --- | --- | ---: | ---: | --- |
| V0 | 现状 | 220 807 | 895 719 | — |
| V10 | P1 真拆（无组规则） | 159 791 | 834 703 | 真省 61 016 |
| V9 | 组规则（priority 50）拆 `SpaceEditSheet`/`HouseholdManageSheet`，**静态 import 不变** | 116 280 | — | 门禁暴跌 104 527 |
| V11 | 组规则（priority 5）+ P1 真拆 | 96 939 | 861 343 | 门禁 −123 868，首屏只 −34 376，**比 V10 多 26 640 B** |
| V13 | 6 个任务层根组 + P1 真拆 | 86 493 | 849 384 | 门禁 −134 314，首屏 **比 V10 多 14 681 B** |

- 机制（sourcemap 归属实测）：一个高优先级组会把**共享模块**（`useSpaceStore` 27 621 B、`mockHousehold` 12 565 B、`apiClient` 11 350 B、`@capacitor/core` 7 765 B、相机 web 8 118 B）一起吸进组 chunk；静态 import 时该 chunk 仍出现在 `index.html` 的 `modulepreload` 里（V11 实测 `task-spaceEdit-*.js = 103 351 B` 被 preload），所以门禁数字变小而首屏不变；同时原有共享 `spatial` chunk（13 859 B）被打散重复内联，首屏净增 26 640 B。V13 里 `task-search-*.js` 更大到 82 208 B 且被 preload。
- 结论：**任务层边界一律用 `defineAsyncComponent`（真懒加载），不使用组规则来降低门禁数字。** 现有 4 个 vendor 组保持不动（它们切的是第三方库，与任务层无关）。任何后续 PR 若出现「门禁降了很多、首屏没降」的拆分，按数字游戏退回。

#### 其他不建议项

- `BottomSheetPanel` 改异步（实测 −28 288 B）：它是主界面底部面板（房间/家具/隔层/物品列表），首屏即用，惰性化等于首屏空一块 → 不做。
- 拆 `vendor-three` 或 `lucide-vue-next` 图标：`vendor-icons` 只有 11 122 B，`three` 已隔离；拆细只会增加请求数。

---

## 3. 执行顺序与风险

### 3.1 建议顺序（每一步单独提交、单独验门禁，失败即回退）

| 步 | 动作 | 预期主 chunk | 风险级别 | 备注 |
| --- | --- | ---: | --- | --- |
| 0 | `pnpm build` + `wc -c dist/assets/index-*.js` 留基线（应为 220 807） | 220 807 | — | 任何偏差先查 lockfile/Node 版本 |
| 1 | `SpaceEditSheet` → `defineAsyncComponent` | 194 669 | 低 | 收益最大、入口低频；先做这步先拿 26 kB |
| 2 | `HouseholdManageSheet` → `defineAsyncComponent` | 179 369* | 低 | 低频入口 |
| 3 | `@capacitor/camera` 调用点动态 import | 169 967* | 低 | 与步 2 无耦合 |
| 4 | `PhotoScanModal` → `defineAsyncComponent` | 156 446* | 低–中 | 与步 3 一起把相机实现推入懒 chunk |
| 5 | `SearchPanel` → `defineAsyncComponent` + `pointerdown` 预热 | 150 397（实测组合值；单项累加为 151 231） | 中 | 首字输入焦点竞态，必须过 09 组合矩阵 |
| 6（可选） | `mockHousehold` 按需 + `enterDemoMode` 异步化 | 131 760 | 中 | 只省 12 311 B 真字节，可与 C 组并行，不阻塞 |
| 7（需 PO） | 3D 视口惰性化 + 首帧占位 + 首帧后预取 | 122 203* | 高（产品面） | 首屏 −565 007 B，但改首帧体验 |

\* 分步数字为「按单项实测收益累加」的推算值，仅用于排期参考；**验收一律以该步构建后的实测 `wc -c` 为准**（组合存在共享 chunk 重排，§2.6 已示例非可加性）。

### 3.2 每步如何验证不回归

```sh
cd apps/mobile
pnpm type-check                       # 动态化后 props/emit 类型仍须过
pnpm test                             # 单测（含 stores/overlay 互斥用例）
pnpm guard:icon-keys                  # 图标键跨端同源
pnpm guard:z-index                    # A 组 z-index token
pnpm build && wc -c dist/assets/index-_*.js   # 门禁字节对比（本步前后各一次）
pnpm guard:prod-probes                # 红线 1：探针 0 命中
```

UI 回归（与 C 组共用同一套验收，**不得 `--update-snapshots`、不得重刷基线**）：

1. `tests/e2e/specs/05-visual-golden-screenshots.spec.ts` —— **18 张 golden**（9 场景 × android/desktop-preview）。拆分点是懒加载，截图前必须已渲染目标面板：沿用既有「打开面板后 `waitFor` 可见」的方式，**不新增等待即改动 golden 视为回归**。
2. `tests/e2e/specs/09-overlay-exclusivity.spec.ts` —— 浮层互斥主剧本（A 组红线：`data-overlay-task` / `data-close-task` / Escape / 顶栏降级）。
3. `tests/e2e/specs/09b-overlay-matrix.spec.ts` —— 组合矩阵（搜索→编辑、家庭+邀请推送等）。**异步化最可能破在这里**：面板首开是 Promise，矩阵里连续两步操作要等 `data-overlay-task` 出现再断言。
4. `tests/e2e/specs/09c-prod-probe-absence.spec.ts` —— 生产包无探针（配合 `pnpm guard:prod-probes`）。
5. 首屏请求数核对：`dist/index.html` 的 `modulepreload` 条数。**P1 落地后仍应是 5 条**（vue/icons/spatial/three/telemetry）；若新增，说明有 chunk 被静态拉回，按回退处理。

### 3.3 明确不做（红线）

- 不改 `.github/workflows/ci-mobile.yml` 的 225280，不动 `chunkSizeWarningLimit` 当遮羞布（它不动门禁，但别用它掩盖新超限）。
- 不删跳安全扫描（`guard:prod-probes` / `guard:z-index` / `guard:icon-keys`），不放宽 golden 容差，不 `--update-snapshots`，不重刷基线。
- 不引入 `?state=offline` / `__STOWNEST_E2E` / `allowMixedContent` 之类探针进生产包；动态 import 不能成为把 E2E 钩子带进产物的通道（`DEV_HARNESS_ENABLED` 守卫保持原样）。
- 不用 codeSplitting 组规则把字节「挪出」`index-*.js` 来凑门禁（§2.8③）。

---

## 4. 给 C 组的体积预算

### 4.1 预算表（全部实测）

| 方案 | 主 chunk | 门禁余量（225 280 − 主 chunk） | 首屏 JS 总量 |
| --- | ---: | ---: | ---: |
| 现状（未拆） | 220 807 | **4 473 B** | 895 719 |
| P1（§2.1/2.2/2.4/2.5 + 词典抽模块，实测 V10） | 159 791 | 65 489 B | 834 703 |
| **P1 + 相机动态化（推荐落地集，实测 V14）** | **150 397** | **74 883 B** | **825 309** |
| P1 + 相机 + mock 按需（实测 V16） | 131 760 | 93 520 B | 813 070 |
| （需 PO）再加 3D 惰性化 | ≈122 203 | ≈103 077 B | 330 712 |

### 4.2 结论：C 组可用余量

- 若按推荐落地集（P1 + 相机动态化）：主 chunk **150 397 B**，C 组可用 **74 883 B**（占门禁 33.2%），首屏同时 −70 410 B。
- 即使只做 P1 五项不做相机：余量 **65 489 B**。
- 参照：C 组要清的 `text-[Npx]` 在 `apps/mobile` 里实测 **157 处**（`text-[11px]` 66 / `text-[10px]` 46 / `text-[10.5px]` 37 / `text-[11.5px]` 6 / `text-[9px]` 1 / `text-[9.5px]` 1），任务书写的 136 与实测不符，以 `grep -ro "text-\[[0-9.]*px\]" apps/mobile/src | wc -l` 为准。这类改造主要落在 `style.css`（42.6 kB，**不受 JS 门禁约束**）与模板 class 字符串上，JS 侧通常是**净减**（token 名比任意值短），因此 74 883 B 余量对 C 组是充裕的；建议 C 组在动手前把这 157 处按组件统计进任务单，落地后逐组件对比主 chunk 字节。

### 4.3 备选：「上调门禁」方案（**须 PO 批复，本方案不实施**）

仅当 C 组落地后实测仍越线（或 PO 决定不做 3D 惰性化且 C 组改造超预算）才拿上台面。

- 现状 vs 提案（门禁数字，不改变用户下载量）：

| 项 | 旧 | 新（提案） |
| --- | ---: | ---: |
| `ci-mobile.yml` 上限 | 225 280 B（220 KiB） | 245 760 B（240 KiB）或按实测上浮 10% |
| 主 chunk | 220 807 B | C 组改造后（需实测） |
| 首屏 JS 总量 | 895 719 B（3D 惰性化后 330 712 B） | 同左 |

- 增量归因（用于批复材料，现状已实测）：`+6 385 B` 全部来自 A 组（§1.4），其中新增 `SearchPanel` 2 905 B、浮层状态机 1 325 B、`SpaceCanvas` 探针口径 1 221 B、`StatusStrip` 562 B、无源归属 1 191 B、`HouseholdManageSheet` 902 B。
- 必须先走完的顺序（不允许跳过直接上调）：① P1 五项落地并实测；② 相机动态化；③ mock 按需（若仍不够）；④ 3D 惰性化（产品面）；⑤ 仅当以上都不够，且 PO 明确接受「入口 chunk 预算从 220 KiB 提到 240 KiB」时才改 workflow。
- 批复要点：门禁只约束 `index-*.js`，用户实际下载量由 §1.2 的 eager 闭包决定（今日 895 719 B，其中 three 536 813 B）。**上调门禁本身对用户体验零改善**，只是给 C 组腾预算；所以批复必须同时包含「首屏总量不得上涨」的硬约束（建议在 CI 里把 eager 闭包总量作为附加输出，超 900 000 B 报警，但本方案不修改 workflow）。
- 标注：**该备选须 PO 批复；工程侧不得自行修改 225280。**

---

## 5. 复现方式

```sh
# 现状 / 基线对照
git checkout 5274a25        # 现状
cd apps/mobile && pnpm install --frozen-lockfile && pnpm build
ls -l dist/assets/*.js && wc -c dist/assets/index-*.js     # 220807

# 基线（前一版）
git archive e6a21b2 | tar -x -C /tmp/base
cd /tmp/base/apps/mobile && pnpm install --frozen-lockfile && pnpm build
wc -c dist/assets/index-*.js                                # 214422

# 单点拆分测量：改一处 import 边界 → build → wc -c
# 首屏闭包：解析 dist/index.html 的 script src + modulepreload，再递归静态 import（附录 C）
```

## 附录 A：主 chunk 逐模块字节归属脚本（sourcemap 依据）

```js
// node attrib.mjs <chunk.js> <chunk.js.map>
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/package.json');
const { decodedMappings, TraceMap } = require('@jridgewell/trace-mapping');
const [chunkPath, mapPath] = process.argv.slice(2);
const code = readFileSync(chunkPath, 'utf8');
const map = JSON.parse(readFileSync(mapPath, 'utf8'));
const lines = code.split('\n');
const decoded = decodedMappings(new TraceMap(map));
const bytes = new Map();
for (let li = 0; li < decoded.length; li++) {
  const segs = decoded[li] || [];
  for (let i = 0; i < segs.length; i++) {
    const start = segs[i][0];
    const end = i + 1 < segs.length ? segs[i + 1][0] : lines[li].length;
    const src = segs[i][1] >= 0 ? map.sources[segs[i][1]] : '(no-source)';
    bytes.set(src, (bytes.get(src) || 0) + Buffer.byteLength(lines[li].slice(start, end), 'utf8'));
  }
}
[...bytes.entries()].sort((a, b) => b[1] - a[1]).forEach(([s, b]) => console.log(b, s));
```

注：`--sourcemap` 构建会在 `index-*.js` 末尾追加 43 B 的 `//# sourceMappingURL=...` 注释，故带 map 的构建为 220 850 B；§1.4 的增量是用两次**同为 sourcemap 构建**相减得出，增量本身不受该 43 B 影响。

## 附录 B：实测变体全表（每个都是一次真实 `pnpm build`）

| 变体 | 改动 | 主 chunk | Δ门禁 | 首屏总量 | Δ首屏 |
| --- | --- | ---: | ---: | ---: | ---: |
| V0 | 现状 5274a25 | 220 807 | — | 895 719 | — |
| V1 | `PhotoScanModal` 异步 | 207 286 | −13 521 | — | — |
| V17 | 相机调用点动态 import | 211 405 | −9 402 | — | — |
| V3 | `SpaceEditSheet` 异步 | 194 669 | −26 138 | — | — |
| V4 | `HouseholdManageSheet` 异步 | 205 507 | −15 300 | — | — |
| V5 | `SearchPanel` 异步 | 215 592 | −5 215 | — | — |
| V7 | 标签词典抽独立模块 | 220 807 | **0** | 895 719 | 0 |
| V6 | `BottomSheetPanel` 异步（不建议） | 192 519 | −28 288 | — | — |
| V2 | `SpaceCanvas`(+three) 异步（产品决策） | 192 613 | −28 194 | 330 712 | **−565 007** |
| V8 | `mockHousehold` 按需（需重构） | 202 263 | −18 544 | —（V12：822 392） | −12 311 |
| V10 | P1 五项组合 | 159 791 | −61 016 | 834 703 | −61 016 |
| V14 | P1 + 相机 | 150 397 | −70 410 | 825 309 | −70 410 |
| V12 | P1 + mock | 141 268 | −79 539 | 822 392 | −73 327 |
| V16 | P1 + 相机 + mock | 131 760 | −89 047 | 813 070 | −82 649 |
| V9 | 组规则 priority 50（静态） | 116 280 | −104 527 | — | — |
| V11 | 组规则 + P1（静态 import） | 96 939 | −123 868 | 861 343 | −34 376 |
| V13 | 6 个任务层根组 + P1 | 86 493 | −134 314 | 849 384 | −46 335 |

（"—" 表示该变体未单独求首屏闭包；凡是「门禁大降」的组规则变体都求了首屏总量，用来证明它不是真省。）

## 附录 C：首屏 eager 闭包统计

从 `dist/index.html` 取 `<script src>` 与 `<link rel=modulepreload>`，再对每个 chunk 递归解析 `from"./x.js"` / `import"./x.js"` 的**静态**依赖（不跟 `import()` 动态依赖），求和。用于区分「真拆」与「挪出门禁文件」。

---

## 6. 实施记录（PR：`asahouse/bundle-split-impl-v2`，PO 已批范围落地）

- rebase 基线：`fafe927`（master，含 PR #45 / 09d 首屏可见性；比 `5274a25` **+302 B**，主 chunk 221109 B）
- 最终主 chunk：**151587 B**；门禁 225280 余量 **73693 B**；首屏 eager 闭包 826499 B / 6 文件（基线 896021 B，−69522 B）
- 逐步实测、每步验证结论、运行时证据：`docs/qa/artifacts/20261213-bundle-split/runtime-lazy-load-and-bytes.txt`

| 步 | 动作 | before → after | delta | 结论 |
| --- | --- | --- | ---: | --- |
| 1 | `SpaceEditSheet` → `defineAsyncComponent` | 221109 → 194969 | −26140 | 落地（偏差 0 B） |
| 2 | `HouseholdManageSheet` → `defineAsyncComponent` | 194969 → 179656 | −15313 | 落地（偏差 15 B） |
| 3 | `@capacitor/camera` 调用点动态 import | 179656 → 170273 | −9383 | 落地，相机实现落 `esm-*.js = 9709 B` |
| 4 | `PhotoScanModal` → `defineAsyncComponent` | 170273 → 156702 | −13571 | 落地（偏差 46 B） |
| 5 | `SearchPanel` → `defineAsyncComponent` + `pointerdown` 预热 | 156702 → 151587 | −5115 | 落地；首字焦点经 09/09b/01 Baseline 3/09d 与生产产物实测无丢失 |
| 6 | 「词典抽模块」（`ITEM_ICON_LABELS` 独立模块） | 151587 → 150838（试验） | −749 | **评估后不做并已回退**：收益 749 B < §2.8① 预估的 ≤800 B，代价是 ItemLifecycleSheet/PhotoScanModal 各多 1 次 800 B 请求 → 按 PO 口径（收益 <5 KB 不拆）不做 |
| 7（可选） | `mockHousehold` 按需加载 | 未实施 | —（§2.7 估算 −18544 门禁 / −12311 首屏） | **不做**：需改 store 初始化契约与 `enterDemoMode` 同步性（含演示态单测/e2e），当前余量 73693 B 已远超 24 KiB 门槛，按 PO 口径不抢 |
| 8（需 PO） | 3D 视口惰性化 | 未实施 | —（§2.8② 首屏 −565007） | **M2 不批**，记 M3 候选（条件：首屏 ≤1.5s + 占位明确表达「3D 加载中」+ 占位到可交互 ≤500ms）；未引入任何首帧骨架屏 |
| — | `manualChunks` 扩到 6 个任务层根 | 未实施 | — | 按 §2.8③ 否决（数字游戏），未动 `vite.config.ts` 的 codeSplitting 组 |

### 6.1 对 §2.1/§2.2/§2.4/§2.5「首次打开才请求」措辞的更正（运行时实测）

Vue `defineAsyncComponent` 的加载时机是**组件挂载**，而这些面板挂在 `App.vue` 的 `<template v-if="showMainShell">` 里，
所以 P1 落地后的真实边界是：**未登录首屏一个懒 chunk 都不拉（只有入口 + 5 条 modulepreload）；登录后壳挂载时 6 个懒 chunk 作为独立异步请求并行预取**。
实测：打开 search / scan / spaceEdit / household 四次动作**前后 JS 请求数恒为 12**（打开本身不产生网络请求）。

要让措辞严格成立需给每个异步壳加 `v-if="open"` 门控，本文实测评估后**不加**：

- 收益：主 chunk **0 B**；
- 代价：搜索层会**重新引入 A 组已修掉的首字输入焦点竞态**（挂载前敲的键会丢），且首开会多一次网络往返（3G 上 5.6 kB≈100–200 ms）。

现状的「壳挂载后预取」反而消除了首开延迟与焦点竞态，首帧体验不退化，符合 PO 收口口径。

### 6.2 收口判据

- 余量 73693 B ≥ 24 KiB（24576 B）门槛 ✓
- 首屏 eager 闭包 826499 B ≤ 基线 896021 B（未上涨）✓
- 未改 `.github/workflows/ci-mobile.yml` 的 225280、未动 `chunkSizeWarningLimit`、未放宽 golden 容差、未 `--update-snapshots` ✓
