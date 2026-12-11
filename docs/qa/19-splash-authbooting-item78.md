# 19 · 启动页在 `authBooting` 期间不许被 wall-clock 定时器隐藏（item:78 / P1 · M2 可用性收口）

> 分支：`asahouse/splash-authbooting-78`（base `origin/master` @ `f3b2a8c`）
> 新用例：`tests/e2e/specs/09h-splash-authbooting.spec.ts`（2 视口 × 2 档 = 4 条）
> 结论：**根因已改（wall-clock 兜底删除、判定完成驱动 + 15s 上限落错误态）；web 两档 + 端侧两档证据齐；09d 的 `[data-splash]=0` 硬口径 40 条回归全绿；golden 基线一个字没改、01-splash 差异 3130 px（android-golden ratio 0.0095 / desktop-preview 0.0024，门禁 0.015）。**

---

## 1. 缺陷与根因

### 1.1 现象（两档）

`apps/mobile/src/components/SplashScreen.vue` 的 `scheduleAutoDismiss()` 是纯墙钟：

```ts
timer = window.setTimeout(() => { store.splashVisible = false; }, 2300);
```

到点无条件把启动页 `opacity 1→0`，**与 `authBooting` 有没有结论无关**。
`/health` 慢于 2.3s 时：启动页元素仍在 DOM（`toBeVisible()` 仍为真 → 所有可见性断言集体假绿），
但屏幕上只剩 `--bg-studio` 的奶油色底 → **无内容的空白页**。
证据：PR #51 失败产物 `01-splash-screen-actual.png` 2743 B（纯奶油底）对比基线 13956 B。

同一处代码的另一个方向（启动页压住登录面板）已由 09d 修复并合入 master，本单必须两边都不破。

### 1.2 根因

启动页的**存在**在 09d 之后已经由 `store.authBooting` 驱动（`App.vue` 的 `showSplash` + `v-if`），
但启动页的**视觉状态**（`splashVisible`）仍留了一条与判定无关的墙钟路径。
于是状态机是「判定驱动」，像素是「墙钟驱动」——两者一打架，用户就得到一块奶油底。

**修法**（根因修法，不是把 2300 调大）：

| 位置 | 改动 |
| :--- | :--- |
| `SplashScreen.vue` | 删除 `scheduleAutoDismiss()`；`splashVisible` 只由两种事件改变：判定完成（store 的 `finally`）、回放态的 `REPLAY_AUTO_DISMISS_MS`（2300ms，**只服务登录后的品牌回放**）。判定窗口内一律不启动定时器；判定窗口重新打开（重试）会撤销在跑的回放定时器。判定中显示「正在连接服务端…」+ 不定态进度条 + CTA 图标位的旋转弧；`进入我的屋企` 在判定窗口内 `disabled`（旧的「提前进入」只会把启动页隐掉 → 空白）。 |
| `useSpaceStore.ts` | 新增 `BOOT_DEADLINE_MS = 15_000` 与判定序号/`timedOut` 作废机制：`bootstrap()` = `Promise.race(判定, 15s)`，到点落成 **`authState='error'` + 可重试文案**（`boot-error-panel` 既有重试入口），不是隐藏启动页。每个 `await` 之后检查「是否已被超时/重试作废」，晚到的结论不许翻掉用户正在看的界面。 |
| `style.css` | 新增 `progressIndeterminate`（不定态进度条）与 `spinQuarter`（CTA 图标位旋转弧），都是 infinite 动画（截图时 `animations:'disabled'` 会取消到初始态，基线仍是确定的）。 |

### 1.3 为什么 15s 上限必须落成「错误态」

`apiClient.health()` 的 fetch 没有自己的超时。服务端挂住（TCP 连上但不回包）时判定**永远**出不了结论：
- 不加上限 → 启动页永久转圈（用户不知道要等多久、也没有出路）；
- 加上限但用来「隐藏启动页」→ 回到本单要消灭的空白底片。

所以上限只能落在「可行动的失败」：明确文案 + 重试入口（+ 开发态演示模式入口）。
15s 是 PO 口径给的档位；文案逐字包含「网络或服务端异常」「超过 15 秒」「请检查网络后点「重试连接」」。

---

## 2. 逐条对号（PO 口径 → 实现的哪一段 → 哪份证据）

| # | 口径 | 实现 | 证据 |
| :--- | :--- | :--- | :--- |
| 1 | 任何时候不许出现「无内容的奶油底」；判定未出结论时启动页继续显示并给出可感知等待信号 | 判定窗口内没有任何 wall-clock 能把 `splashVisible` 打成 false；文案「正在连接服务端…」+ 不定态进度条 + CTA 旋转弧 | `web-360x640-dpr2-health3500ms-wait-signal.png`、`web-1080x2400-health3500ms-wait-signal.png`；09h 断言 `opacity===1` + 铺满视口 + 中心 `elementFromPoint` 命中启动页 + `splash-caption` 文本 + 进度条可见宽度 > 1 + spinner 可见 |
| 2 | 允许有上限，但上限必须是「可行动的失败」：明确错误态 + 重试入口，文案说清网络/服务端异常 | `BOOT_DEADLINE_MS=15_000` → `authState='error'` + `boot-error-panel`（既有「重试连接」） | `web-*-health25000ms-error-retry.png`、`android-...-health-hung-error-retry.png`；09h 断言错误面板可见/文案含「网络或服务端异常」「15 秒」/重试按钮 enabled 且几何中心命中按钮本身/点下去启动页重新挂载 |
| 3 | 不破 09d：判定完成（未登录/已登录）时启动页从 DOM 移除、`[data-splash]` 数量 = 0 | `App.vue` 的 `showSplash` 未动；09h 在判定完成后断言 `count===0` 且登录输入可命中 | 09d 36 条 + 01 Baseline 1-4 共 **40 passed / 0 failed**；09h 每档都带一次 `[data-splash]=0` 断言 |
| 4 | 两档延迟各一张图（web + 端侧），都不得是空白底片 | `/health` 由闸门/桩服务制造延迟 | 见 §3；端侧两档另有 CDP 读数（`android-verify-slow.txt`、`android-verify-hung.txt`） |
| 5 | 测试/调试钩子走 DEV/E2E 门控，`dist` 关键字 0 命中 | 本单没有新增任何钩子；`RED_PROOF` 只存在于 spec 里（E2E 侧，不进 `apps/mobile/src`） | `dist-keywords.txt`（8 个关键字逐条 0 命中） |

---

## 3. 验收证据（全部在本目录）

### 3.1 web 两档（`android-standard` project，Viewport 按行覆盖）

| 档 | 截图 | 关键读数（09h 断言） |
| :--- | :--- | :--- |
| `/health` 挂 3500ms（>3s，越过旧 2300ms 墙钟） | `web-360x640-dpr2-health3500ms-wait-signal.png`、`web-1080x2400-health3500ms-wait-signal.png` | `opacity=1`、`coversViewport=true`、`mode=booting`、`caption=正在连接服务端…`、`enterDisabled=true`、视口中心 `elementFromPoint` 命中 `[data-splash]` |
| `/health` 挂住 25s（>20s 不回包） | `web-360x640-dpr2-health25000ms-error-retry.png`、`web-1080x2400-health25000ms-error-retry.png` | 错误面板可见（15s 上限附近）、`[data-splash]=0`、文案含「网络或服务端异常」「15 秒」、「重试连接」enabled 且几何中心命中、点后启动页重新挂载 |

跑法（Playwright 的 `page.route` 闸门，不依赖真后端）：

```bash
cd tests/e2e
STOWNEST_E2E_URL=http://localhost:5210 npx playwright test specs/09h-splash-authbooting.spec.ts --project=android-standard
# → 4 passed (55.5s)，完整输出见 e2e-09h-run.txt
```

### 3.2 端侧两档（`emulator-5554` / AVD `StowNest_API36_google` / 412×867 WebView）

端侧不能再用 `page.route`：模拟器里的 app 是 `vite build --mode android` 的生产产物，
直连 `http://10.0.2.2:8080/api/v1`。所以用一个真 HTTP 桩造延迟
（`tests/e2e/scripts/mock-backend-delayed-health.mjs`），再用 WebView 的 DevTools 直连读 DOM / 截图
（`tests/e2e/scripts/android-splash-verify.mjs`；Android WebView 是页面级 CDP，`connectOverCDP` 不可用）。

| 档 | 截图 | 读数（原始） |
| :--- | :--- | :--- |
| `HEALTH_DELAY_MS=6000`（>3s 档） | `android-emulator-5554-health-slow-wait-signal.png`、`android-emulator-5554-health-slow-decided-auth-panel.png` | 启动页可见后 2734ms：`splashCount=1 / splashMode=booting / splashOpacity=1 / coversViewport=true / caption=正在连接服务端… / spinnerPresent=true / enterDisabled=true / centerHitInsideSplash=true`；判定完成后 `splashCount=0 / authPanelPresent=true / centerHitTag=INPUT` |
| `HEALTH_DELAY_MS=30000`（>20s 档） | `android-emulator-5554-health-hung-error-retry.png`、`android-emulator-5554-health-hung-after-retry-splash-back.png` | 3.1s：启动页仍在判定中；**15025ms after 启动页可见**：`errorPanelPresent=true / splashCount=0 / centerHitInsideError=true / retryEnabled=true`，文案=`网络或服务端异常：等待服务端响应超过 15 秒，已停止等待。请检查网络后点「重试连接」…`；点重试后 `splashCount=1 / mode=booting` |

原始日志：`android-verify-slow.txt`、`android-verify-hung.txt`。

### 3.3 09d 回归（`[data-splash]` 数量 = 0）

```bash
cd tests/e2e
STOWNEST_E2E_URL=http://localhost:5210 npx playwright test specs/09d-auth-first-screen.spec.ts specs/01-splash-and-baselines.spec.ts --project=android-standard
# → 40 passed (5.8m)   （09d 6 视口 × 3 字号 × 2 链 = 36，01 Baseline 1-4 = 4）
```

`regression-09d-01.txt` 记了结论。09d 的 36 条里每条都带
「登录面板可见时 `[data-splash]` 数量必须为 0」+ 几何命中 + 真实输入。

### 3.4 golden：基线未改、容差未改

**没有跑 `--update-snapshots`，没有改 `05-visual-golden-screenshots.spec.ts` 一行，没有改 18 张基线。**
`Core 5` 五张 state 在两个 golden project 上 `captured=5 failed=0`。

余量用一次性探针（用完即删，未入库）测出来：

| project | viewport | 视口像素 | 差异像素 | ratio | 门禁 |
| :--- | :--- | ---: | ---: | ---: | ---: |
| android-golden | 390×844 | 329160 | 3130 | **0.0095** | 0.015 ✅ |
| desktop-preview | 1440×900 | 1296000 | 3130 | **0.0024** | 0.015 ✅ |

三图（基线 / 修复后 / Playwright diff）：
`golden-01-splash-<project>-1-baseline.png`、`-2-after-fix.png`、`-3-diff.png`；
口径与原始数字见 `golden-01-splash-ratio.txt`。

差异只有一处矩形：进度条（填充态 → 不定态初始 40%）、CTA 图标位（箭头 → 旋转弧）、
等待文案（屋企摘要 → 「正在连接服务端…」）。**没有**任何布局位移（差异 bbox 不覆盖标题/副标题/按钮框体）。

### 3.5 `dist` 关键字 0 命中

`dist-keywords.txt`：`state=offline` / `__stownet` / `__STOWNEST_E2E` / `stownest123` /
`allowMixedContent` / `__stowTest` / `e2eStateOverrides` / `RED_PROOF` 逐条 `git grep --no-index` = 0 个文件命中；
`pnpm guard:prod-probes` 同样 8 项全 0（并确认没有 dev/e2e 专用 chunk）。
同文件里附了正证：本次新增的两句产品文案确实在 `index-*.js` 里（说明中文那条 0 命中是 Windows 下
`git grep` 匹配中文的编码问题，不是没打进去）。

### 3.6 体积（门禁 225280 B 未改）

见 `bundle-size.txt`：

| 项 | before（origin/master f3b2a8c） | after | 差 |
| :--- | ---: | ---: | ---: |
| 主 chunk `index-*.js` | 156797 B | 157982 B | **+1185 B** |
| 首屏 eager 闭包（script + 全部 modulepreload） | 831721 B | 832906 B | **+1185 B** |
| 距门线 | — | 225280 − 157982 = **67298 B** | — |

before 的测法：`git stash push apps/mobile/src` → `pnpm build` → 记录 → `git stash pop`（同机同 lockfile）。
本单没有新增懒加载：差值 100% 落在主 chunk（两句文案 + 15s 上限/作废逻辑 + 两段 CSS 关键帧）。

### 3.7 反证（造「启动页被定时器隐藏」变红）

`09h` 支持 `RED_PROOF=1`：在页面初始化时注入「2300ms 后把启动页 `opacity` 打到 0」的旧行为
（只在本 spec 里，产品代码零改动）。结果：

```bash
cd tests/e2e
RED_PROOF=1 STOWNEST_E2E_URL=http://localhost:5210 \
  npx playwright test specs/09h-splash-authbooting.spec.ts --project=android-standard --grep 档①
# → 1 failed：启动页 opacity 必须为 1（>2.3s 之后旧墙钟会把它打到 0…）
#   {"opacity":0,"pointerEvents":"auto","coversViewport":true,"mode":"booting"}
```

全文 `red-proof-old-wallclock.txt`，当时的屏幕 `red-proof-cream-blank-at-2.6s.png`（正是 PR #51 那张奶油底）。
注意这条反证同时说明了「为什么旧断言抓不到」：`mode=booting`、元素在、`coversViewport=true`，
**只有 opacity 归零**。

---

## 4. 对既有用例的语义变更（唯一的「改测试」说明）

`tests/e2e/specs/01-splash-and-baselines.spec.ts` 的 Baseline 1 原本在判定窗口内点
`进入我的屋企` 并断言启动页立刻 `pointer-events-none`。**这条行为本身就是要消灭的空白底片**：
判定没结论时点进去，底下什么都没有（旧实现正好靠它把启动页隐掉）。
修后：判定窗口内 CTA 是 `disabled`，Baseline 1 改为

- 越过旧 2300ms 墙钟后断言启动页**仍不透明**（`opacity===1`）+ `splash-caption = 正在连接服务端…` + CTA `disabled`；
- 放行判定 → `[data-splash]` 数量 0 + 落到登录面板；
- 回放态仍断言 2300ms 自动淡出（`pointer-events-none`）——这条定时器保留，只服务品牌回放。

`tests/e2e/pages/SpaceShellPage.ts` 的 `dismissSplash()` 与
`tests/e2e/support/overlayHarness.ts` 的 `bootSignedInShell()` 随之改成「先问 `isEnabled()` 再点；
等 `pointer-events-none` 或从 DOM 卸载二者之一」（判定窗口内按钮不可点，硬点只会白等 1.5s）。

**没有改**：`05-visual-golden-screenshots.spec.ts`、`support/backend-contract.ts`、`tests/e2e/README.md`、
`scripts/contract-guard-repro.mjs`、`ci-mobile.yml`、`TopOverlayBar.vue`、`SpaceCanvas.vue`、任何 golden 基线。

---

## 5. 过程踩坑（写下来省下一次）

1. **旋转图标不能带 `data-testid`**：`SpaceShellPage.waitForViewportIdle()` 的判据 3 会采样所有
   `[data-testid]` 节点的 `getBoundingClientRect()` 连续两帧比对；旋转方块的**外接矩形**每帧都在变
   （3.5→4.95），于是 idle 永远判「没静止」（实测 `frameDiff=16.7%` = 6 个节点里变了 1 个），
   连带 05 golden 的抓图前置直接抛错。修法：spinner 只用类名 `.splash-spinner`，E2E 用类名定位。
2. **09h 的时序不能写成「从 `page.goto` 起算的固定 sleep」**：冷启动时 Vite 首次依赖预打包会强制整页
   reload，固定墙钟实测踩到过一次假红。现在 `/health` 由闸门挂住、以「启动页首次可见」为计时起点，
   断言仍然是「判定持续 >2.3s 时启动页必须不透明」。
3. **共享模拟器会被别的分支装包覆盖**：端侧脚本加了「运行包识别」（`data-splash-mode` 必须是 `booting`
   + 打印实际加载的入口 chunk），识别不到就当场失败，避免把别人的包读数当成本单证据。
4. 端侧必须在 `am start` 前 `pm clear`：不清数据会直接进上一次的离线预览主壳（首屏根本没有启动页）。
