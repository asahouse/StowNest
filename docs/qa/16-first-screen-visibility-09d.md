# 16 · 首屏可见性验收（`item:71` / 09d）：启动页不得掩盖登录入口

> 分支：`asahouse/a-group-09d`（base `master` @ `5274a25`，即 A 组 #44 合入点）
> 用例：`tests/e2e/specs/09d-auth-first-screen.spec.ts`（两视口 × 两链，共 4 条）
> 结论：**修复后 4/4 绿；两条反证均红（含“常驻但在下方”那条）**；golden 18/18 用**原基线**通过，未刷图、未改容差。

---

## 1. 缺陷与产品口径

### 1.1 缺陷（现象）

`App.vue` 里 `AuthPanel`（`v-if="showAuthPanel"`）排在 `SplashScreen` 之前，两者同为 `--z-blocker(100)`：
同级 z 由 DOM 顺序决胜，**后者压前者**。冷启动未登录时启动页常驻在登录面板之上，
用户点不到也聚焦不到登录输入；启动页 2300ms 自动淡出后才“突然”可以登录。
该问题 `toBeVisible()` 完全抓不到——登录面板 `visible=true`，只是被同 z 的后者覆盖。

现场取证（反证 1 状态下打到登录输入框**几何中心**）：

```text
elementFromPoint(192, 302.4) → <H1> 屋企 3D        # 启动页里的标题，不是 INPUT
  hitInsideSplash=true, hitInsideAuthPanel=false, hitIsAccountInput=false
真实 click（无 force，timeout=1000ms）→ CLICK_BLOCKED after 1015ms
  - <h1 class="text-2xl font-semibold tracking-wider">屋企 3D</h1>
    from <div data-splash data-testid="splash-overlay" class="fixed inset-0 z-[var(--z-blocker)] …">
    subtree intercepts pointer events
真实 click（timeout=5000ms）→ CLICK_OK after waiting 1492ms   # 启动页 2.3s 淡出后才点得进去
```

证据文件：`docs/qa/artifacts/20261212-first-screen-09d/reproof1-cover-elementfrompoint.txt`、`reproof1-cover-360x640.png`。

### 1.2 产品口径（PO 于派发期间收紧，覆盖“改层级/调 DOM 顺序”那条路）

1. 启动页职责只有一件事：**“还在判定登录状态”的那一小段时间**。一旦有结论
   （未登录 → `AuthPanel`；已登录 → 主界面；不可达 → `boot-error-panel`），启动页**必须从 DOM 移除**；
   **不接受**“两者都在 DOM 里，靠 z / DOM 顺序决定谁盖谁”。
2. 硬断言：`authState === 'unauthenticated'` 且判定完成时，`document.querySelectorAll('[data-splash]').length === 0`。
   “常驻但在下方”**不合格**——断言不是“不能遮”，而是“必须不存在”。

---

## 2. 实现（状态驱动显隐，不靠 z / 顺序）

| 文件 | 改动 | 说明 |
| :--- | :--- | :--- |
| `apps/mobile/src/stores/useSpaceStore.ts` | 新增 `authBooting` / `splashReplayMounted` / `replaySplash()`；`bootstrap()` 用 `try/finally` 开关判定窗口；`resetSessionState()` 归零两个启动页开关 | 判定窗口 = `bootstrap()` 执行期；多条 `return` 分支（未登录 / error / 演示模式）全部落在 `finally`，不会漏关 |
| `apps/mobile/src/App.vue` | `showSplash = authBooting \|\| (splashReplayMounted && showMainShell)` → `<SplashScreen v-if="showSplash" />`；重写模板末尾注释 | 登录面板 / 错误面板可见时启动页**整棵子树不在 DOM** |
| `apps/mobile/src/components/SplashScreen.vue` | 根节点加 `data-splash`（纯属性，无行为） | 供“数量=0”硬断言 |
| `apps/mobile/src/components/AuthPanel.vue` | 根节点加 `data-auth-panel` | 供“命中元素落在目标面板内”判定 |
| `apps/mobile/src/components/TopOverlayBar.vue` | 重播启动页改走 `store.replaySplash()` | 回放只挂视觉层 + 粘滞挂载位，**不重开判定窗口** |

### 2.1 Splash / AuthPanel 最终层级与理由

- 两者**仍各自**是 `z-[var(--z-blocker)]`，**没有新增 token、没有改任何 `--z-*` 值**（`guard:z-index` 允许集与 CI 输出完全未变）。
  理由：既然两者被状态机约束为**互斥存在**，就不需要再靠层级差表达优先级；层级表保持 9 个值不变，
  下一个加浮层的人面对的仍是同一张收敛后的表，而不是“又多了一个介于 80 与 100 之间的特例”。
- 真正决定“谁在上面”的**不再是 z 也不是 DOM 顺序**，而是 `authBooting`：
  判定一结束启动页就从 DOM 消失，阻断层永远只有一个可交互层。
- `App.vue` 原注释（“Splash 必须排在 AuthPanel 之后，否则启动页会被登录面板盖住”）按新口径是**反向**的，
  已改为“启动页由 `authBooting` 状态决定是否存在，不参与 z / DOM 顺序竞争”。

### 2.2 既有能力的处置（不删断言、不降覆盖）

| 既有行为 | 处置 |
| :--- | :--- |
| 启动页 2300ms 自动淡出 / 点“进入我的屋企”提前进入 | 保留（只在判定窗口内生效；判定结束后元素根本不存在） |
| 登录后顶栏“重播启动页”品牌回放 | 保留：`replaySplash()` 置 `splashReplayMounted`（粘滞挂载位）+ `splashVisible`，回放 2300ms 后仍留在 DOM 保持 `pointer-events-none`（`01-splash-and-baselines` Baseline 1 的既有断言不变） |
| 登出/会话失效 | `resetSessionState()` 把两个开关一起归零 → 登录面板出现时不可能残留 `[data-splash]` |

---

## 3. 断言手法（缺一不可）

每条链固定顺序：**先断前一层让位（旧层不可命中 / 已从 DOM 移除），再断新层可用**。
反序会假绿（新层上屏与旧层消失各自“通过”，但用户看到的仍是旧层）。

1. `document.elementFromPoint()` 打目标控件**几何中心**（坐标在页面内算，不用外部推算），
   读回命中元素的 `tag / data-testid / class` 与归属：
   - `hitInsideSplash === false`（不是启动页）；
   - `hitInsideTargetPanel === true`（落在登录面板 / 顶栏内）；
   - `hitInsideTarget === true`（命中控件本身或其子节点，按钮里的 `<span>/<svg>` 也算）。
2. `focus()` 后 `document.activeElement.dataset.testid` 必须等于该控件（被覆盖的元素拿不到焦点）。
3. 真实 `fill()` 后 `input.value` 变化；**全程无 `force`**（`force` 会跳过可交互性检查，等于自证清白）。
4. 数量硬断言：`document.querySelectorAll('[data-splash]').length === 0`（登录面板可见时）。

### 3.1 两条链

| 链 | 路径 | 关键点 |
| :--- | :--- | :--- |
| ① 未登录冷启动 | `/health` 挂住（=判定中）→ 断启动页`[data-splash]` 可见 + 进度条上屏 + 登录面板 0 个 → 放行 `health` → `requireLogin()` → `AuthPanel` | 判定中只有启动页；判定完成 `[data-splash]=0`，账号/密码/提交按钮三处 `elementFromPoint` 全落在登录面板内；焦点 + 真实输入；填完表单后再打一次提交按钮中心 |
| ② 登录成功 | 登录面板可用（真实点击提交）→ 记录提交按钮几何中心 → `AuthPanel` 从 DOM 移除 → **同一几何点**不再命中旧层/启动页 → 顶栏搜索按钮可命中 → 真实点击打开搜索层 → 焦点 + 真实输入 | 反向验证“旧层让位、新层可用” |

### 3.2 视口外置参数化

`FIRST_SCREEN_VIEWPORTS`（spec 顶部常量矩阵）：C 组只加行，断言体不动。

| 行 | 视口 | 字号档 |
| :--- | :--- | :--- |
| `360x640-fs130` | 360×640 | 130%（**必跑**） |
| `1080x2400-fs100` | 1080×2400 | 100%（**必跑**） |

字号档沿用 09/09b 的 A 组口径：`data-fs-scale` 标注档位，字号 token 真正生效属 C 组范围
（本笔不断言字号像素，只保证几何命中与输入在两种极端视口下成立）。

---

## 4. 结果

| 命令（`STOWNEST_E2E_URL=http://127.0.0.1:5199`，vite dev） | 结果 | 耗时 |
| :--- | :--- | :--- |
| `playwright test specs/09d-auth-first-screen.spec.ts --project=android-standard` | **4 passed / 0 failed** | 9.1s |
| `playwright test specs/01-splash-and-baselines.spec.ts --project=android-standard` | 4 passed / 0 failed | 1.0m |
| `playwright test specs/09… 09b…`（50 + 90 条） | 140 passed / 0 failed | 5.5m |
| `playwright test specs/05-visual-golden-screenshots.spec.ts --project=android-golden --project=desktop-preview` | 10 tests / **18 张 captured、failed=0** | 1.4m |
| `STOWNEST_E2E_PROD_URL=http://127.0.0.1:4173 playwright test specs/09c-prod-probe-absence.spec.ts` | 1 passed | 5.9s |
| `pnpm test`（apps/mobile） | **147 passed**（新增 `useSpaceStore.firstScreen.spec.ts` 7 条） | 5.7s |
| `pnpm type-check` / `tests/e2e tsc --noEmit` | 无输出（通过） | — |
| `pnpm guard:z-index` | 允许集 `0/10/20/25/30/50/60/80/100` + 9 个 token 全绿（**未新增 token**） | — |
| `pnpm guard:icon-keys` | 全绿 | — |
| `pnpm build` + 主入口门禁 | `dist/assets/index-DwLzqxj_.js` = **221109 B < 225280**（基线 220807，+302 B） | 0.9s |
| `pnpm guard:prod-probes` | 五关键字 + `__stowTest` / `e2eStateOverrides` 全 **0 命中** | — |

### 4.1 两视口 × 两链明细

| 视口 | 链① 未登录冷启动（启动页销毁 + 登录可命中/可聚焦/可输入） | 链② 登录成功（AuthPanel 让位 + 主壳可命中/可聚焦/可输入） |
| :--- | :--- | :--- |
| 360×640 @130% | ✅（1.0s） | ✅（2.3s） |
| 1080×2400 @100% | ✅（1.7s） | ✅（4.5s） |

---

## 5. 反证（两条都必须红，且区分“遮不遮”和“在不在”）

### 反证 1：启动页改回“判定完成后仍常驻**并覆盖**” → 红 ✅

改法：`App.vue` 临时 `<SplashScreen />`（无 `v-if`）+ `bootstrap()` 的 `finally` 不复位 `splashVisible`（即旧行为）。

- `09d`：**4 failed / 0 passed**（每条链首句数量断言即红：`Expected: 0, Received: 1`）。
- 几何独立证据：`elementFromPoint` 打登录输入框中心 → 命中 `<H1>`（`hitInsideSplash=true`）；
  真实 click 被 `subtree intercepts pointer events` 挡 1015ms，1.5s 后启动页淡出才点得进去。
- 原始输出：`docs/qa/artifacts/20261212-first-screen-09d/reproof1-cover-09d-run.txt`、`reproof1-cover-elementfrompoint.txt`。

### 反证 2：启动页改成“常驻**但在下方**（不在遮挡层、仍存在于 DOM）” → 也红 ✅

改法：反证 1 的基础上把 `SplashScreen` 根节点 z 降到 `--z-scene(0)`（可见但不在遮挡层）。

- `elementFromPoint` 打登录输入框中心 → **命中 INPUT 本身**（`hitInsideAuthPanel=true`, `hitInsideSplash=false`）：
  **几何三件套这时是绿的**——如果断言只写成“不能遮”，这条就会假绿放过。
- `09d`：**4 failed**，全部红在数量断言 `[data-splash] === 0`（`Expected: 0, Received: 1`）。
- 原始输出：`reproof2-below-09d-run.txt`、`reproof2-below-elementfrompoint.txt`。

> 反证后三处改动均已还原（`git diff` 里只剩交付改动），并复跑 09d 拿到 4/4 绿。

---

## 6. golden / 红线自查

| 红线 | 结论 |
| :--- | :--- |
| 不刷 golden、不 `--update-snapshots`、不放宽容差 | ✅ 18 张全部用仓库内**原 win32 基线**通过（`maxDiffPixelRatio` 仍 0.015）。`git diff --name-only` 里没有任何 `*.png` 快照 |
| 层级修正导致 golden 合法变化 → 停下来报 PM | 不适用：启动页根节点 `studio-grid` 为不透明底（`background-color: var(--bg-studio)`），抓图时它下面有没有内容都不可见。唯一改动是**抓图时点**（把 `/health` 挂住 = 判定中，截完再放行），像素零差异，故**无需重定基线**，PO 预授权的“四条件重定 01-splash”未动用 |
| 不删/跳过安全扫描与两个新守卫 | ✅ `guard:z-index`、`guard:prod-probes` 保留且全绿；本笔**未新增 token**，允许集与 CI 输出不变 |
| 探针不进生产包 | ✅ `pnpm build` 后 `guard:prod-probes` 五关键字 + 两个开发面全 0 命中；`09c` 在 preview(4173) 上复跑 1 passed |
| 主入口包体 ≤ 225280 B | ✅ 221109 B（+302 B，未上调预算） |
| `progress.log` 每 10 分钟具体步骤 + >2 分钟命令预告心跳 | ✅ 见 `progress.log`（每条长命令前一行“即将运行”，结束后第一时间补结果行） |
| 只在本工作区改、不 push master、不开外部 PR | ✅ 分支 `asahouse/a-group-09d`，PR base `master` |

---

## 7. attempt 台账

| # | 动作 | attempt | 结果 | 备注 |
| :--- | :--- | :---: | :--- | :--- |
| 1 | 09d 首跑（修复后，vite 5199） | 1 | 4 passed | 无重跑 |
| 2 | 09d 反证 1（常驻并覆盖） | 1 | 4 failed（**预期红**） | 原始输出已存档 |
| 3 | 09d 反证 2（常驻但在下方） | 1 | 4 failed（**预期红**） | 数量断言抓住，几何三件套此时是绿的 |
| 4 | 09d 还原后复跑 | 1 | 4 passed | — |
| 5 | `01-splash-and-baselines` Baseline 1 单条 | 1 | 1 passed | 改为“判定中抓启动页”后不再与服务端竞速 |
| 6 | golden 全量首轮 | 1 | 10 tests / 18 captured / 0 failed | 原基线 |
| 7 | `01` 全量 + `09`/`09b` 回归 | 1 | 4 + 140 passed | — |
| 8 | 收口补强（回放挂载位需主界面 + 登出归零）后复跑 09d + 01 | 1 | 8 passed | — |
| 9 | golden 全量复跑（补强后） | 1 | 18/18 captured / 0 failed | — |
| 10 | `pnpm build` + 两个 guard + 09c（preview 4173） | 1 | 221109 B / 0 命中 / 1 passed | — |

本笔本地全部首跑通过，**没有一次是靠重跑变绿**；两次“红”都是主动构造的反证。

---

## 8. CI

PR 首跑即贴原始结论（`gh pr checks`）：`lint-test-build`、`security`、`e2e`、`e2e-visual-golden` 四个 check 的 attempt 数与日志链接见 PR 描述/评论。
若首跑失败，先区分“真失败 / 429 / Ryuk / 基础设施”再决定是否重跑（本笔 e2e 全量含新增 4 条）。
