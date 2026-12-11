# P0 可用性 A 组 —— 浮层互斥（issue #41 §A / `item:64`）端侧验收报告

> 分支：`asahouse/a-group-overlay` · base `master` @ `e6a21b2`（PKG-04 已合入）
> 规范判据：`issue41-usability-spec.md` v1.2 §2 / §3 / §5.3 / §6.2 R2 / §11-A
> 断言骨架：`issue41-a-group-e2e-skeleton.md`（30 个有序组合 + 6 个重入，不是 15 对）
> 本报告所有数字均为本机实测（Windows 11 + Chromium/SwiftShader，`vite dev` 5173；03 另有 5174 压钟与 5175→18080 独立后端，见 §7）

---

## 0. 结论

| 验收点 | 结论 | 断言位置 | 证据 |
| :--- | :--: | :--- | :--- |
| A1 6 层 **30 个有序组合 + 6 个重入**，任意时刻可见 `[data-overlay-task]` ≤ 1，旧层同帧消失 | ✅ | `09-overlay-exclusivity.spec.ts` A1 / A1′ | 50 passed / 0 failed（3.0m）；store 级 30+6 单测 140/140 |
| A2 开 task：顶栏 `opacity ≤ .45` + `pointer-events:none`；楼层导航不可见 | ✅ | 同上 A2/A3 用例 + A1 每对伴随断言 | `opacityOf(topBar) ≤ 0.45`、`toHaveCSS('pointer-events','none')`、`floor-nav` `toBeHidden()` |
| A3 关 task：顶栏 `opacity=1`、导航恢复、面板 snap 回原值 | ✅ | 同上 + store 单测「关闭后恢复打开前的面板 snap 位」 | `09` A2/A3 用例；`useSpaceStore.overlay.spec.ts` |
| A4 气泡不得浮在任务层上；task 期间点气泡入口不弹 | ✅ | `09` A4 用例 | 气泡先开 → 开 task 后 `[data-popover]` count=0；`force` 反向验证也不弹 |
| A5 状态条在文档流，与 canvas / 列表矩形零相交 | ✅ | `09` A5 用例 | `?state=offline` 注入生效 + 矩形运算 = 0 + `position` ∈ {static, relative}；截图 07 |
| A6 面板内二级页不新增 z 层 | ✅ | `09` A6 用例；`08-household-manage` 同步对齐 | 全程 `[data-overlay-task]` DOM 数 = 1；返回箭头逐层退回 |
| A7 z 值收敛（0/10/20/25/30/50/60/80/100，集中为 token） | ✅ | CI 静态检查 `pnpm guard:z-index`（不进 Playwright） | 全仓 0 违规；反证 `z-index:9999` 变红并打印 `file:line`（§5） |
| A8 编辑卡片打开：其他 Pin 不可见，被编辑那件 outline ≥ 2px | ✅ | `09` A8 用例 | `[data-pin][data-state=editing]` 恰 1；`[data-pin]:visible` = 1；`outlineWidth = 2` |
| A9 空间编辑例外：Pin `.25` 且不可点，退出恢复 | ✅ | `09` A9 用例 | `opacity` poll 到 ≤ 0.3、`pointer-events:none`，关闭后回 1 / auto |
| 红线 1 探针不进生产包 | ✅ | `guard:prod-probes` + `09c` 生产包实证 | 5 关键字 + 2 个开发面 dist 全 0 命中（§3） |
| 红线 3 断言顺序 / `:visible` / 无 `force` / `parseFloat` | ✅ | `09` / `09b` 全量 | §6 覆盖矩阵与五个假绿陷阱的处理 |
| golden 基线零漂移 | ✅ | `05-visual-golden-screenshots.spec.ts` | 18/18 captured、0 failed、`assert-golden-report.mjs` 通过；**未** `--update-snapshots`、**未**放宽容差 |

截图目录：`docs/qa/artifacts/20261212-a-group-overlay/screens/`（`411×914@130%` 六态各 1 张 + 组合 2 张 + 注入态 1 张 + 生产包 1 张，共 10 张）。
原始输出归档：`docs/qa/artifacts/20261212-a-group-overlay/dist-grep.txt`、`z-index-reverse-proof.txt`、`backend-18080-evidence.txt`。

---

## 1. 改动清单

### 1.1 状态机（唯一真值）

`apps/mobile/src/stores/useSpaceStore.ts`

- 新增 `TaskLayer = 'none'|'search'|'itemEdit'|'bulkImport'|'household'|'scan'|'spaceEdit'`、
  `OverlayPopover = 'none'|'householdMenu'|'alert'`；
- `overlayTask` / `overlayPopover` 为**唯一真值**，6 个历史布尔量改为**写穿 computed**投影
  （`get: task===kind`、`set: open/close`），因此 6 个组件的调用点一行未改，但再也无法"两个面板都亮着"；
- `openTask(kind)`：先 `closePopover()` → 若已有旧层则**同一帧**收起并归还旧层附属状态
  （编辑目标 id / 空间编辑收起态）→ 设新层 → 面板 snap 按 §3.3（`itemEdit` 保留 `half`，其余 `collapsed`）；
  重复打开同一层直接 return（不叠第二层）；
- `closeTask()`：恢复打开前的 `sheetSnap`，清理 `body[data-overlay]`；
- `openPopover()` 在 `task !== 'none'` 时**直接忽略**（A4 的根因在这里，不靠 UI 遮挡）；
- `forceOfflineForDiagnostics()` + `devForcedOffline` 粘性标记：开发/E2E 强制离线后，登录成功也不把状态拉回在线；
- `applyAuthSession` 末尾尊重该标记（否则 `?state=offline` 会在登录后被覆盖）。

### 1.2 浮层与层级

| 文件 | 改动 |
| :--- | :--- |
| `components/SearchPanel.vue`（新增） | 搜索面板从顶栏拆出为独立任务层（否则顶栏降级会连搜索面板一起降级）；`data-overlay-task="search"`、`[data-close-task]`、打开即聚焦（两帧校正）、Escape 关闭 |
| `components/StatusStrip.vue`（新增） | `[data-status-strip]`，连接态（`当前离线` / `重连中 · 正在恢复实时同步…`）在顶栏之下、3D 视口之上的**文档流一行**；沿用 `data-testid="offline-banner"` 与 `data-state`，#21 断网剧本选择器不变 |
| `components/TopOverlayBar.vue` | `[data-testid="top-bar"]`；任务层打开时整棵子树 `.inert-soft`（`opacity .45` + 全子树 `pointer-events:none` + `aria-hidden`）；家庭菜单进 store 全局气泡（同一时刻最多 1 个）；`data-open-task="search"` / `"spaceEdit"`；`z-popover` |
| `components/SpaceCanvas.vue` | `[data-scene-viewport]`；`data-pin` / `data-state="editing|selected|idle"`；任务层打开时 Pin 层隐藏（`editingOnly` 只留被编辑那件）；空间编辑 `.25 + pointer-events:none`；编辑态 Pin `outline: 2px solid var(--terracotta)`；连接态出现时画布让位到状态条下方（无连接态时保持 `absolute inset-0`，golden 零漂移） |
| `components/RoomScrubber.vue` | `[data-testid="floor-nav"]`；任务层打开时 `visibility:hidden`（不是只 `opacity:0`，否则 Playwright 仍算 visible，会让 A2 假绿） |
| `components/ItemLifecycleSheet.vue` | `data-overlay-task="itemEdit"` + `[data-close-task]` + `z-task` |
| `components/BatchIngestSheet.vue` | `data-overlay-task="bulkImport"` + `[data-close-task]` + `z-task` |
| `components/HouseholdManageSheet.vue` | `data-overlay-task="household"` + `[data-close-task]` + `z-task`；**面板内二级页**（主页面 → `data-page-push="invites"`，`data-page-back` 返回；同一 `section` 换内容，不新增 z 层） |
| `components/PhotoScanModal.vue` | `data-overlay-task="scan"` + `[data-close-task]`，`z-50 → z-task` |
| `components/SpaceEditSheet.vue` | `data-overlay-task="spaceEdit"` + `[data-close-task]` + `z-task`（含收起悬浮条） |
| `components/BottomSheetPanel.vue` | 6 个真实入口挂 `data-open-task`；删除面板内旧 `offline-banner`（唯一来源＝`StatusStrip`，否则选择器会命中 2 个元素） |
| `components/AuthPanel.vue` / `SplashScreen.vue` / `App.vue` | `z-blocker(100)` / `z-toast(80)` / 启动页与登录面板同为阻断层时由 DOM 顺序决胜（Splash 排在 AuthPanel 之后） |
| `src/dev/e2eStateOverrides.ts`（新增） | 只在 `import.meta.env.DEV || VITE_E2E_HOOKS === 'true'` 分支动态 import；负责 `?state=offline` 与 `window.__stowTest` |
| `src/style.css` | 9 个 `--z-*` token + `--status-strip-h` + `.inert-soft` |
| `scripts/guard-z-index-tokens.mjs`（新增） | A7 CI 静态检查（见 §5） |
| `scripts/guard-prod-bundle-probes.mjs`（新增） | 红线 1 生产包 grep 门禁（见 §3） |
| `.github/workflows/ci-mobile.yml` | `guard:z-index` 挂 build 前；`guard:prod-probes` 挂 build 后 |
| `package.json` | `guard:z-index` / `guard:prod-probes` |

### 1.3 测试

- `apps/mobile/src/__tests__/stores/useSpaceStore.overlay.spec.ts`（新增）：store 级 30+6、布尔量投影、附属状态清理、snap 恢复、气泡互斥、`body[data-overlay]`；
- `tests/e2e/support/overlayHarness.ts`（新增）：打桩后端 + 真实登录路径 + 钩子/真实入口切换 + 矩形/overlap/opacity 工具；
- `tests/e2e/specs/09-overlay-exclusivity.spec.ts`（新增，50 条）；
- `tests/e2e/specs/09b-overlay-matrix.spec.ts`（新增，90 条）；
- `tests/e2e/specs/09c-prod-probe-absence.spec.ts`（新增，1 条，需 `STOWNEST_E2E_PROD_URL`）；
- `apps/mobile/src/__tests__/components/HouseholdManageSheet.spec.ts`、`tests/e2e/specs/08-household-manage.spec.ts`：邀请码断言改为先 push 进二级页（§8 说明为何不是放宽）。

---

## 2. 红线 1：入口清单与「探针不进生产包」

### 2.1 五个必带入口（随本 PR 落地）

| # | 入口 | 落点 |
| :-: | :--- | :--- |
| 1 | `data-overlay-task`（6 个任务层根） | `SearchPanel`(search) / `ItemLifecycleSheet`(itemEdit) / `BatchIngestSheet`(bulkImport) / `HouseholdManageSheet`(household) / `PhotoScanModal`(scan) / `SpaceEditSheet`(spaceEdit) |
| 2 | `data-open-task`（6 个真实入口） | `TopOverlayBar` 搜索按钮(search)、底部 5-Tab 居中 `+`(scan)、`household-manage-entry`(household)、`batch-ingest-entry`(bulkImport)、`item-edit-btn-*`(itemEdit)、提醒气泡内 `space-edit-entry`(spaceEdit) |
| 3 | `data-pin[data-state="editing"]` | `SpaceCanvas`：编辑卡片打开时恰 1 个，`outline: 2px solid var(--terracotta)` |
| 4 | `[data-close-task]` | 6 层各 1 个（搜索 X / 编辑关闭 / 批量关闭 / 家庭关闭 / 扫描关闭 / 空间编辑关闭）；另有 Escape 第二路径 |
| 5 | `?state=offline` 注入 | `src/dev/e2eStateOverrides.ts`，**只在** `import.meta.env.DEV || VITE_E2E_HOOKS==='true'` 分支动态 import；`App.vue` 里条件整体为 `false` 时被常量折叠 + 摇树 |

另：`window.__stowTest`（30+6 矩阵驱动用）同样只存在于该开发模块；`data-*` 属性本身留在产品代码（无行为、无副作用）。

补充说明（为什么矩阵用钩子而不是点真实入口）：6 个真实入口分属 4 个 TAB / 1 个气泡，当"一层已经打开"时其它入口被任务层遮罩挡住，点不到。因此
**30+6 用钩子直接驱动 store 状态机**，另有独立的「入口契约：6 个 data-open-task 真实路径」用例逐条点击真实入口并断言打开正确层 + 关闭按钮存在（6 条，见 `09` 第 44~49 条）。

### 2.2 `pnpm build` 后 dist 逐条 grep（红线指定 5 条 + 本次新增 2 条）

`cd apps/mobile && pnpm build && pnpm guard:prod-probes`，原始输出见
`docs/qa/artifacts/20261212-a-group-overlay/dist-grep.txt`：

| # | 关键字 | dist 命中文件数 |
| :-: | :--- | :---: |
| 1 | `state=offline` | **0** |
| 2 | `__stownet` | **0** |
| 3 | `__STOWNEST_E2E` | **0** |
| 4 | `stownest123` | **0** |
| 5 | `allowMixedContent` | **0** |
| 6 | `__stowTest`（本次新增开发面） | **0** |
| 7 | `e2eStateOverrides`（本次新增模块/chunk） | **0** |

同时确认未生成 dev/e2e 专用 chunk；主入口 chunk **220 807 B**（CI 预算 225 280，余量 4 473 B；基线 master 为 214 422 B，本组 +6 385 B）。

### 2.3 两条证据（不是「应该无效」）

1. **开发/E2E 下注入生效**：`09` A5 用例 `/?state=offline` 断言状态条可见、`data-state="offline"`、与 canvas/面板零相交；
   截图 `screens/411x914-fs130-07-state-strip-offline.png`。
2. **生产构建下注入无效**：`09c-prod-probe-absence.spec.ts` 跑在 `vite preview`（端口 4173）的**生产产物**上，
   用同一套接口打桩正常登录进主界面后断言：
   - `[data-status-strip] [data-testid="offline-banner"]` count = 0（注入无效）；
   - `'__stowTest' in window === false`、`'__STOWNEST_VIEWPORT__' in window === false`（开发/E2E 面不存在）；
   - 页面仍可用（`bottom-sheet`、`[data-pin]` 可见），证明"无效"不是靠白屏换来的。

   实测：`1 passed (9.9s)`（最终 dist 上复跑）；截图 `screens/411x914-prod-state-offline-ineffective.png`。

---

## 3. 红线 2：A7 z 值收敛走 CI 静态检查（不进 Playwright）

- 脚本：`apps/mobile/scripts/guard-z-index-tokens.mjs`（风格照 `guard-item-icon-keys.mjs`）；
- 挂载：`apps/mobile/package.json` → `"guard:z-index"`；`.github/workflows/ci-mobile.yml` → `lint-test-build` 在 `pnpm build` **之前**执行；
- 允许集：`0 / 10 / 20 / 25 / 30 / 50 / 60 / 80 / 100`；
- 检查三类写法：Tailwind arbitrary `z-[...]`（只接受 `z-[var(--z-*)]` 或允许集数字）、Tailwind 预设类 `z-N`（含 `md:`/`hover:` 前缀）、
  内联 `z-index: N` / `zIndex: N`；并校验 `style.css` 里 9 个 `--z-*` 定义齐全、值与规范一致、没有野生 `--z-*`；
- 输出格式（硬要求）：先打印**允许集**与 token 表，再逐条打印 `文件:行号 → 片段 → 原因`。

全仓实测（最终代码）：

```
[z-index] 允许集 = 0, 10, 20, 25, 30, 50, 60, 80, 100
[z-index] token 定义：--z-scene=0 · --z-pin=10 · --z-chrome=20 · --z-hint=25 · --z-sheet=30 · --z-popover=50 · --z-task=60 · --z-toast=80 · --z-blocker=100
[z-index] 全仓 z 值已收敛到允许集，且只引用 --z-* token ✓
EXIT=0
```

反证（原文见 `docs/qa/artifacts/20261212-a-group-overlay/z-index-reverse-proof.txt`）：
向 `src/style.css` 末尾塞 `.probe-bad-layer { z-index: 9999; }` 后：

```
[z-index] 违规 1 处（格式：文件:行号 → 片段 → 原因）：
  src\style.css:242 → z-index: 9999 → 9999 不在允许集 0/10/20/25/30/50/60/80/100
EXIT=1
```

还原（用备份覆盖，**不走 `git checkout`**，避免把本 PR 的 token 新增一起还原掉）后复跑 `EXIT=0`；
`git diff -- src/style.css | grep -c 9999` = `0`，工作区无脏改动。

---

## 4. A2~A9 逐条断言（`09-overlay-exclusivity.spec.ts`）

统一前置：`411×914`、`html[data-fs-scale="130"]`（A 组只保证层级/结构，字号 token 属 C 组）、真实登录表单进入主界面、等 `[data-scene-viewport]` 可见。

| 用例 | 断言（按执行顺序） | 备注 |
| :--- | :--- | :--- |
| A1（30 条） | 开 A → `[data-overlay-task=A]` visible & `:visible` count=1 → 开 B → **先** `[data-overlay-task=A]` count=0 → **再** `[data-overlay-task=B]` visible → `:visible` count=1 → 连续两帧 count ≤ 1 → 顶栏 `pointer-events:none` + `opacity ≤ .45` | 顺序固定；`:visible`；无 `force` |
| A1′（6 条） | 连开同层两次 → 该层 count=1、`:visible` count=1 | 不叠第二层 |
| A2/A3 | 开前：`pointer-events:auto`、`opacity=1`、`floor-nav` visible → 开 `itemEdit`（真实入口）：`pointer-events:none`、`opacity ≤ .45`、`nav` hidden、顶栏 `aria-hidden="true"` → 点 `[data-close-task]`：层 count=0、顶栏 `auto`、`opacity=1`、nav visible、`aria-hidden` 移除 | `opacity` 用 `parseFloat` |
| A2 补充 | `scan` 层 → `Escape` → 层 count=0 | 关闭的第二条路径 |
| A4 | 点家庭胶囊 → `[data-popover]` visible → 开 `search` → `[data-popover]` count=0、`:visible` task=1 → 任务层期间 `force` 点胶囊 → `[data-popover]` 仍 0、`search` 仍 visible | 唯一使用 `force` 的地方（反向验证） |
| A5 | `/?state=offline` → 状态条 visible、`data-state=offline`、文案含「当前离线」→ `position ∈ {static, relative}` → `overlap(strip, scene-viewport)=0`、`overlap(strip, bottom-sheet)=0` → 状态条 `y ≥ 顶栏 y+height−1` | 矩形运算，不是"看起来没压" |
| A6 | 家庭管理（真实入口）→ `:visible` count=1 → 点 `[data-page-push]` → `[data-page="invites"]` visible 且 `[data-overlay-task]` **DOM 数仍为 1** → 点 `[data-page-back]` → 二级页消失、层仍 visible、count=1 | 同一 z 栈换内容 |
| A8 | 前置：常规态 `[data-pin]:visible` ≥ 1 → 清单页点真实编辑入口 → `[data-pin][data-state="editing"]` count=1、`[data-pin]:visible` count=1、`outlineWidth ≥ 2`、`pointer-events:none` | 截图 08 肉眼可见 2px 赤陶描边 |
| A9 | 记录常规 `opacity=1` → 提醒气泡 → `spaceEdit` 真实入口 → 层 visible、Pin visible、`poll(opacity) ≤ 0.3`、`pointer-events:none` → 关闭 → `poll(opacity)=1`、`pointer-events:auto` | Pin 有 200ms 过渡，用 poll 而非瞬时读 |

---

## 5. 红线 3：30+6 覆盖矩阵与断言质量

### 5.1 有序组合（不是 15 对）

`6×5 = 30` 条，文件 `09-overlay-exclusivity.spec.ts`（每条独立用例，标题即 `A → B`）：

| 先开 ↓ / 后开 → | search | itemEdit | bulkImport | household | scan | spaceEdit |
| :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| **search** | —（重入） | ✅ | ✅ | ✅ | ✅ | ✅ |
| **itemEdit** | ✅ | —（重入） | ✅ | ✅ | ✅ | ✅ |
| **bulkImport** | ✅ | ✅ | —（重入） | ✅ | ✅ | ✅ |
| **household** | ✅ | ✅ | ✅ | —（重入） | ✅ | ✅ |
| **scan** | ✅ | ✅ | ✅ | ✅ | —（重入） | ✅ |
| **spaceEdit** | ✅ | ✅ | ✅ | ✅ | ✅ | —（重入） |

重入 6 条：`search / itemEdit / bulkImport / household / scan / spaceEdit` 各连开两次。

### 5.2 视口 × 字号矩阵（`09b-overlay-matrix.spec.ts`）

| 档位 | 视口 | 字号档 | 跑什么 | 结果 |
| :--- | :--- | :---: | :--- | :--- |
| 基准（全量） | 411×914 | 130% | **30 + 6 全跑** + A2~A9 + 入口契约 + 9 张截图 | 50/50（3.0m） |
| 抽跑 | 411×914 | 100% | 抽 1/3（含六个必跑组合）+ 3 重入 | 18/18 |
| 抽跑 | 411×914 | 115% | 同上 | 18/18 |
| 抽跑 | 360×640 | 100% | 同上 | 18/18 |
| 抽跑 | 360×640 | 130% | 同上 | 18/18 |
| 抽跑 | 360×800（1080×2400 @3.0） | 130% | 同上 | 18/18 |

六个必跑组合（每档都跑）：`search→itemEdit`、`itemEdit→scan`、`scan→household`、`household→bulkImport`、`bulkImport→search`、`spaceEdit→itemEdit`。
抽跑取样规则：30 个有序组合每隔 3 个取 1，再并上六个必跑组合（去重），重入按档轮换 3 个。

### 5.3 五个假绿陷阱如何规避

| # | 陷阱 | 本实现的处理 |
| :-: | :--- | :--- |
| 1 | 先断新层出现再断旧层消失 | 每条 A1 用例的断言顺序写死：旧层 `toHaveCount(0)` → 新层 `toBeVisible()`；并额外连续两帧复查 `:visible` count ≤ 1 |
| 2 | 用 `toHaveCount(1)` 但没限定 `:visible`（退场动画残留被算成第二层） | 所有计数走 `visibleTasks(page) = locator('[data-overlay-task]:visible')`；DOM 计数只在 A6 用来证明"没有新层被创建" |
| 3 | 点入口用 `force: true` 绕过遮挡，正好掩盖 A2 降级失败 | 除 A4 的**反向验证**（证明"即便点进去也不弹"）外，全量用例零 `force` |
| 4 | 只等 `domcontentloaded` 就断言（Pin/面板首帧未布局） | `bootSignedInShell` 等 `[data-scene-viewport]` 可见；A8/A9/截图用例再等 `waitForViewportIdle()` |
| 5 | CSS 断言用 `toBe(0)` 比 opacity（浏览器返回字符串 / 过渡中间值） | `opacityOf()` 统一 `parseFloat(getComputedStyle().opacity)`；A9 的 200ms 过渡用 `expect.poll` 等终点 |

本组另外抓到的三个"会假绿/假红"的真问题（都已在实现里修掉，不是靠改断言）：

1. **顶栏根节点基线就是 `pointer-events:none`**（空白区不挡 canvas）——若把 `data-testid="top-bar"` 留在根上，
   A2 的 `toHaveCSS('pointer-events','none')` 在**未降级**时也成立（假绿）。现在 `top-bar` 基线为 `auto`，降级时由 `.inert-soft` 覆盖为 `none`。
2. **楼层导航只写 `opacity:0`** 时 Playwright 仍判 visible（`toBeHidden()` 会失败但"隐藏"语义也没到位）。改为 `visibility:hidden`。
3. **编辑卡片必须有编辑目标**：生产路径由清单行传 `itemId`；矩阵钩子缺省取第一件物品（仅开发模块），否则 `itemEdit` 层根本不会渲染，A1 的 10 条 itemEdit 组合会全部误判。

---

## 6. 状态条（A5）范围与 D 组的分工

- 本 PR 把**连接态**（`当前离线 · 操作未提交…` / `重连中 · 正在恢复实时同步…`）搬进 `StatusStrip`：
  它是唯一会同时压住 canvas 与列表的那一条，也是 A5 的断言对象；出现时 `SpaceCanvas` 让位到状态条下方（`[data-scene-viewport]` 与状态条矩形零相交）。
- 「离线预览」与「访客 · 只读」两条横幅仍在储物面板内容流里：它们本来就在面板滚动流内、不与 canvas 相交；
  且 win32 golden `08-state-offline-banner.png` 拍的就是这条离线预览横幅，把它搬走会改变冻结基线（属"有意的视觉变更"，
  按纪律需另起基线 PR，不能在本组自行刷）。按 §11 文件归属，`StatusStrip` 的三条收口与去重归 D 组（D7），本报告把它记为显式后续项。

---

## 7. `03-offline-fallback` 「默认值守卫」证据链（PO 纠偏要求）

完整原文：`docs/qa/artifacts/20261212-a-group-overlay/backend-18080-evidence.txt`。

1. **独立后端（18080）**：`SERVER_PORT=18080 java -jar apps/server/stownest-api/target/stownest-api-0.1.0-SNAPSHOT.jar --spring.profiles.active=dev`，
   jar 来自 `item-lifecycle` worktree（HEAD `58c5a37` = PR #42 内容，合入后即 `e6a21b2`），文件时间 `Dec 10 18:44`；
2. `/actuator/health` 原文：`{"components":{"db":...,"status":"UP"},"redis":{"version":"7.4.12","status":"UP"},...,"status":"UP"}`；
3. 启动日志：`c.s.api.sse.HouseholdEventBroker - SSE heartbeat configured heartbeat=25000ms (stownest.sse.heartbeat-ms; STOWNEST_SSE_HEARTBEAT_MS 可覆盖)`；
4. SSE 实测：`event:connected` / `data:{"heartbeatMs":25000,"householdId":1001}`，随后持续 `event:heartbeat`；
5. **对照宿主 8080**：PID `50076`，启动于 `2026/12/10 13:11:19`，其 jar 与 `scan-result-fields` worktree 的 `Dec 10 13:05` 构建一致；
   其 `connected` 事件只有 `data:{"householdId":1001}`（**无 `heartbeatMs`**）→ 前端日志 `heartbeat=unknown`，这就是首轮红线的出处；
6. 用 5175 的**临时** vite 配置把 `/api` 代理到 18080（该配置文件验收后已删除，不入库）：
   - 单条：`[sse] config heartbeat=25000ms watchdog=45000ms householdId=1001` → `1 passed (21.6s)`；
   - 整文件（`android-compact`）：**9 passed / 0 failed（2.0m）**，其中压钟自证 `heartbeat=1000ms watchdog=3000ms` 同时在场（阴性对照）。

---

## 8. `08-household-manage` 用例对齐说明（不是放宽）

- **原断言**：`generateInvite()` 直接在主页面 `getByTestId('hm-invite-role-select')` → 与规范 §3.2 冲突：
  「同一 surface 内的二级页（如 **家庭管理 → 邀请成员**）用面板内 push，不是新开浮层、不新增 z 层」；
  本 PR 把邀请码管理实现为该二级页（`data-page-push` / `data-page-back`），入口在主页面。
- **改后断言强度不降**（三段都还在）：
  1. 入口可达：`openInvitesPage()` 断言 `hm-invite-page-entry` 存在并点击，且等 `[data-page="invites"]` 可见（新路径本身被验证）；
  2. 面板内可达：原来的 `hm-invite-role-select` / `hm-invite-generate-btn` / `hm-invite-row-*` / `hm-invite-copy-*` / `hm-invite-revoke-*` 断言原样保留；
  3. 提交结果：生成的邀请码仍被用于 API 侧 `mom` 加入并断言 `householdId`，成员列表/权限收敛/解散链路一条未删。
- 额外新增 A6 断言：整个 push/back 过程中 `[data-overlay-task]` **DOM 数恒为 1**、`:visible` 恒为 1——这正是本组要防的"二级页悄悄叠一层"。
- 同类对齐也发生在单测 `HouseholdManageSheet.spec.ts`（3 条断言前移入二级页）。

---

## 9. attempt 台账

| # | 场景 | 结果 | 原因 / 处置 |
| :-: | :--- | :--- | :--- |
| 1 | `09` 首跑（411×914@130%） | 36 passed / 14 failed | ① `itemEdit` 无编辑目标（矩阵钩子缺省目标）② A9 读到 Pin 过渡初值 `1` ③ A2 顶栏根基线就是 `pointer-events:none`。→ 三条已修（见 §5.3），非放宽断言 |
| 2 | `09` 复跑 | 50 passed / 0 failed（10.7m） | 通过；随后优化 boot（去掉 `dismissSplash` 的双 5s 等待） |
| 3 | `09` 最终代码复跑 | **50 passed / 0 failed（3.0m）** | 定稿数据 |
| 4 | `09b` 首跑 | 90 passed / 0 failed（6.5m） | 通过 |
| 5 | `09b` 最终代码复跑 | **90 passed / 0 failed（3.9m）** | 定稿数据 |
| 6 | `09c` 生产包实证 | 1 passed（9.9s，最终 dist） | `?state=offline` 无效 + 钩子不存在 |
| 7 | golden 首跑 | 16/18 | `01-splash-screen` 差 6%：Splash 与 AuthPanel 同为 `z-blocker(100)` 时 DOM 顺序让登录面板盖住启动页 → 把 `SplashScreen` 移到 `AuthPanel` 之后 |
| 8 | golden 复跑（01-splash 单条） | captured=5 failed=0（`-g` 过滤导致 06~09 未执行，预期） | 确认修复 |
| 9 | golden 全量 | **18/18 captured / 0 failed** + `assert-golden-report.mjs` OK | 未 `--update-snapshots`、未改 `maxDiffPixelRatio` |
| 10 | `01-splash-and-baselines` 首跑 | 3 passed / 1 failed | Baseline 3 `toBeFocused` 失败：搜索入口按钮同帧卸载把 `activeElement` 落回 `body` → `SearchPanel` 改 `watch(flush:'post') + 下一帧校正一次` |
| 11 | `01` 复跑 | **4 passed / 0 failed（52.7s）** | — |
| 12 | `03` 首跑（用 android-standard） | 8 skipped / 1 passed | 选错 project：压钟 SSE 剧本固定在 `android-compact` |
| 13 | `03` 二跑（android-compact，8080） | 4 passed / 5 failed | 4 条因面板内旧 `offline-banner` 未删（`getByTestId` 命中 2 个 → strict mode）；1 条默认值守卫因 8080 旧 jar 缺 `heartbeatMs` |
| 14 | `03` 三跑（删旧横幅后，8080） | 8 passed / 1 failed | 仅剩默认值守卫（`heartbeat=unknown`） |
| 15 | `03` 默认值守卫单条（5175→18080） | 1 passed | `heartbeat=25000ms watchdog=45000ms` |
| 16 | `03` 整文件（5175→18080 + 5174 压钟） | **9 passed / 0 failed（2.0m）** | 定稿数据 |
| 17 | `08` 首跑（8080） | 0 passed / 2 failed | 邀请码改面板内二级页，用例未先 push |
| 18 | `08` 复跑 | **2 passed / 0 failed（34.7s）** | 见 §8 |
| 19 | `02` 首跑（8080） | 1 failed | 旧 jar 缺 `heartbeatMs` / SSE 版本差异 |
| 20 | `02` 复跑（5175→18080） | **1 passed（20.7s）** | 证明是后端版本而非代码 |
| 21 | `04` / `06` / `07` 合并跑 | **11 passed / 0 failed（1.4m）** | — |
| 22 | 单测 + type-check + 两个 guard | 16 文件 / **140 passed**；type-check OK；`guard:z-index` 0 违规；`guard:icon-keys` 一致 | 定稿 |

> CI 首跑若为 attempt=1 失败，会先贴原始证据（429 / Ryuk / 基础设施 vs 真失败）再决定是否重跑；本报告不预写 CI 结果。

---

## 10. 截图清单（`docs/qa/artifacts/20261212-a-group-overlay/screens/`）

| 文件 | 内容 |
| :--- | :--- |
| `411x914-fs130-01-search.png` | 搜索面板（任务层，顶栏已降级，轻遮罩下 3D 可见） |
| `411x914-fs130-02-item-edit.png` | 物品编辑卡片（Pin 只剩被编辑那件 + 2px 赤陶描边） |
| `411x914-fs130-03-bulk-import.png` | 批量入库 |
| `411x914-fs130-04-household.png` | 家庭管理（顶栏降级 + 「邀请码管理」push 入口） |
| `411x914-fs130-05-scan.png` | 扫描弹窗 |
| `411x914-fs130-06-space-edit.png` | 空间编辑（Pin `.25` 低亮可见但不可点） |
| `411x914-fs130-07-state-strip-offline.png` | `?state=offline` 注入生效：状态条在文档流、不压 canvas/列表（A5） |
| `411x914-fs130-08-combo-search-to-itemEdit.png` | 组合 1：搜索 → 物品编辑（旧层消失、新层唯一） |
| `411x914-fs130-09-combo-household-invites-push.png` | 组合 2：家庭管理 → 邀请码二级页（同一 z 栈） |
| `411x914-prod-state-offline-ineffective.png` | 生产构建 `?state=offline` 无效（09c 运行时截图） |

---

## 11. 复跑命令

```bash
# 0) 依赖
pnpm --dir apps/mobile install --frozen-lockfile
pnpm --dir tests/e2e install --frozen-lockfile

# 1) 前端门禁
cd apps/mobile && pnpm type-check && pnpm test && pnpm guard:icon-keys && pnpm guard:z-index && pnpm build && pnpm guard:prod-probes

# 2) Vite dev（E2E 依赖）
pnpm --dir apps/mobile dev -- --host 127.0.0.1 --port 5173

# 3) 基准全量 30+6 + A2~A9 + 入口契约 + 截图（411×914@130%）
cd tests/e2e
STOWNEST_E2E_URL=http://127.0.0.1:5173 node ./node_modules/@playwright/test/cli.js test \
  specs/09-overlay-exclusivity.spec.ts --project=android-standard

# 4) 抽跑矩阵（5 档视口/字号）
STOWNEST_E2E_URL=http://127.0.0.1:5173 node ./node_modules/@playwright/test/cli.js test \
  specs/09b-overlay-matrix.spec.ts --project=android-standard

# 5) 生产包实证（先 build + preview）
pnpm --dir apps/mobile build
pnpm --dir apps/mobile preview -- --host 127.0.0.1 --port 4173
STOWNEST_E2E_URL=http://127.0.0.1:4173 STOWNEST_E2E_PROD_URL=http://127.0.0.1:4173 \
  node ./node_modules/@playwright/test/cli.js test specs/09c-prod-probe-absence.spec.ts --project=android-standard

# 6) golden（win32 基线）
STOWNEST_E2E_URL=http://127.0.0.1:5173 node ./node_modules/@playwright/test/cli.js test \
  specs/05-visual-golden-screenshots.spec.ts --project=android-golden --project=desktop-preview \
  --reporter=list,json
node scripts/assert-golden-report.mjs test-results/golden-report.json
```

---

## 12. 纪律声明

- 未放宽 golden 容差（`maxDiffPixelRatio` 仍为 `0.015`）；
- 未使用 `--update-snapshots`；
- 未删除 / 跳过任何安全扫描（`guard:icon-keys` 仍在，新增两个 guard 只加不减）；
- 为变绿没有重跑掩盖失败：`09`/`09b`/golden 的每一次重跑原因都在 §9 attempt 台账里；
- 只在本工作区（`a-group-overlay`）改文件，未触碰 PO 主工作区与其它 worktree；不 push `master`，只在本分支开 PR。
