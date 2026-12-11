# D1 修复与端侧复验（硬件返回键不弹「放弃修改？」）— 2026-12-11

- 定性：**P1 数据丢失**（R4「禁止静默丢弃未保存内容」）
- 修法：**方案 B —— 纯原生拦截 + 同步 JS 判定**，不加依赖、不改 gradle
- 被验包：`a1cb638` 之上叠加本修复 → debug APK（`node scripts/android-build.mjs --variant debug`）
- 设备：`emulator-5554` / Android 16（API 36）/ 1080×2400@420 → CSS 412×867@dpr2.625 / Gboard
- 点按一律 `adb shell input tap` 真实触摸；返回键 `adb shell input keyevent 4`

## 0. 改动摘要（diff 摘要）

| 文件 | 改动 |
| :--- | :--- |
| `apps/mobile/android/app/src/main/java/com/stownest/app/MainActivity.java` | 新增 `installBackGuard()`：`getOnBackPressedDispatcher().addCallback(this, OnBackPressedCallback(true))`；回调里 `evaluateJavascript("(function(){try{return (window.__stownestCanLeave?window.__stownestCanLeave():null);}catch(e){return null;}})()")`，`"true"` → `setEnabled(false)+finish()`；否则 → `evaluateJavascript("window.__stownestRequestClose&&window.__stownestRequestClose()")`；300ms 超时 / 抛错 / `null` → **不 finish** 并打 `[back-guard] js-unavailable`（tag `StowNestBackGuard`） |
| `apps/mobile/src/services/backGuard.ts` | 新增：`installBackGuard()` 暴露 `window.__stownestCanLeave()`（**同步** boolean）与 `window.__stownestRequestClose()`；层级顺序 = 脏位编辑会话 → 二次确认 / 任务层 → `closeTask()` / 气泡 → `closePopover()` / 都没有 → 允许退出 |
| `apps/mobile/src/main.ts` | 一行 `installBackGuard()`（**不加 DEV 门控**：这是原生契约，生产包必须有） |
| `apps/mobile/src/__tests__/services/backGuard.spec.ts` | 新增 8 条契约单测（脏位优先 / 任务层 / 气泡 / 无浮层 / 幂等 / 同步返回） |

不改 `App.vue` 的 Escape 分发（返回键与 Escape 共用同一套 `requestCloseActiveEditSession` 语义，避免两套逻辑）。
函数名不含 `guard:prod-probes` 禁的 `__stownet` 子串；生产包内 `__stownestCanLeave` 命中 1 次（契约本体），
`__stownet` / `__STOWNEST_E2E` / `state=offline` 命中 0。

**体积**：主 chunk `160016 → 160388`（**+372 B**）；首屏 eager 闭包 `834987 → 835359`（**+372 B**），仍 6 文件。
（远低于 8 KB 停止线；`225280` / `chunkSizeWarningLimit` / golden 容差未动。）

## 1. PO 五条验收逐条结果

### 1) 有未保存内容 → 弹「继续编辑 / 放弃修改」；继续编辑不退且内容仍在；放弃才退出

| 步骤 | 结果 | 数值 / 证据 |
| :--- | :--- | :--- |
| 卡片打开 + 改名 | `overlayTask=itemEdit`、`history.length=2`、`history.state={"stownestUnsavedGuard":true}` | `logs/d1-scenario1.json` |
| 单次 BACK | **弹出确认层**（`unsavedConfirm=true`），App 存活 | 卡片 `y=360.8 h=145.5`；`继续编辑`=139.2×44、`放弃修改`=139.2×44；logcat `I/StowNestBackGuard: [back-guard] can-leave=false -> ask front-end to confirm`；截图 `d1-01-confirm-shown.png` |
| 点「继续编辑」 | 确认层消失、卡片仍在、输入值仍在（`端侧-返回键-放弃路径`）、App 存活 | 截图 `d1-02-after-keep.png` |
| 再 BACK → 点「放弃修改」 | 卡片关闭（`overlayTask=null`）、未退出 App | 截图 `d1-04-after-discard.png` |
| 放弃后重开同一条 | 名称 = 原值 `布洛芬缓释胶囊`（**未写回**） | `originalName == reopenedName`；截图 `d1-05-discard-does-not-persist.png` |

> mock 口径说明：本包走「真实登录 + 真实 HTTP」版本时用自建 mock API；后续多数场景用 `VITE_USE_MOCK=true`
> **演示模式（mock）** 构建。**不受 mock 影响**的结论：IME 事件高度、`--kb-h`、保存条位置、`data-kb`、
> 5-Tab 移除、返回键守卫的层级与拦截（全部是原生事件 + 几何 + 会话脏位）。
> **受 mock 影响**：只在「库内是否真的有这条」——mock 下等价断言改成「重开同一条名称仍为原值（未写回）」。

### 2) 无未保存内容 → 返回走原语义，不许无脑弹框

| 步骤 | 结果 | 证据 |
| :--- | :--- | :--- |
| 卡片打开、未改内容 → BACK | **不弹框**，只关闭卡片（`overlayTask: itemEdit → None`），App 存活 | logcat `can-leave=false`（层级 2）；截图 `d1-06-nodirty-back-closes-card.png` |
| 再无浮层 → BACK | 允许退出（`alive=false`，回桌面） | 截图 `d1-07-nodirty-second-back-exits.png` |

### 3) 多层面板 → 返回先关最上层，不退出 Activity

| 层 | 打开后 | BACK 后 | App 存活 |
| :--- | :--- | :--- | :--- |
| 批量入库（任务层 `bulkImport`） | `bulkImport` | **`None`** | 是 |
| 家庭下拉（气泡 `householdMenu`） | 菜单可见 | **不可见** | 是 |
| 搜索面板（任务层 `search`） | `search` | BACK#1 只收 IME（搜索框自动聚焦）→ BACK#2 **`None`** | 是 |

截图 `d1-08-batch-layer-back-closes-layer.png` / `d1-09-popover-back-closes-popover.png` / `d1-10-search-layer-back-closes-layer.png`。

### 4) 130% 字号下确认弹窗不被键盘/安全区遮挡

- 视口 `360×640` CSS（`wm size 360x688` + `density 160` + `font_scale 1.3`）。
- 键盘态：`--kb-h=299`、`kbTop=341`。
- BACK#1（IME 打开中）→ 只收 IME：`--kb-h=0`、无确认层（截图 `d1-11-130-ime-up-back1-ime-closed.png`）。
- BACK#2 → 确认层出现：卡片 `x=24 y=240 w=312 h=160 bottom=400`；`继续编辑`/`放弃修改` 各 `135×44`
  （y 339..383）；此时 `--kb-h=0`（键盘已收）→ **不与键盘矩形相交**，安全区（`--safe-top/bottom` 由系统栏 insets 提供）内完整可见。
  截图 `d1-12-130-ime-closed-confirm.png`。
- **键盘打开态下拿不到确认层**：两条入口（返回键 / 保存条「取消」）在弹确认前都会先让输入框失焦 → Android 先收 IME。
  实测 tap「取消」瞬间 `--kb-h` 由 299 → 0（截图 `d1-13-130-confirm-with-ime-up.png` 可见无键盘）。
  **潜在风险（不是当前缺陷）**：若将来出现「IME 仍开着就弹确认」的路径，按本次数值
  `kbTop=341 < 按钮 bottom=383`，按钮会被键盘盖住 42px。建议届时给确认层加 `bottom: var(--kb-h)` 或 `max-h: calc(100dvh - var(--kb-h))`。已报 PM。

### 5) 回归用例必须是端侧 spec

见 `tests/e2e-android/specs/17-b-group-backkey-guard.spec.ts`（新文件，走 `ui` fixture 的 CDP + `device` 真实按键；
不用 Web 端 Escape 代替）。

## 2. 360×592 档三条硬约束（`wm size 360x640` + `density 160` + `font_scale 1.3`）

滚到内容底部时实测（`logs/d1-592-constraints.json`，截图 `d1-14-592-scrolled-to-bottom-bar-visible.png`）：

| 约束 | 实测 | 判定 |
| :--- | :--- | :--- |
| sticky 保存条始终可见（滚到底也不被滚走、不被键盘盖住） | `bar: y=245 h=48 bottom=293`；`position: fixed`；`barInsideScroller=false`（不在滚动容器内）；`kbTop=293` → **误差 0px** | ✅ |
| 聚焦/可见输入框不与键盘矩形相交 | `数量` 输入框 `y=134 bottom=178`，`kbTop=293` → 余量 **115px** | ✅ |
| 禁止横向滚动 | 滚动容器 `scrollWidth 329 = clientWidth 329`；卡片 `334 = 334`；`documentElement 360 = 360` | ✅ |

## 3. 复原与清理

```text
$ adb shell wm size           → Physical size: 1080x2400      （已 reset）
$ adb shell wm density        → Physical density: 420         （已 reset）
$ adb shell settings get system font_scale → 1.0              （已复原）
App 重开后实测：412×867、data-fs-scale=100、--kb-h=0px、data-kb 不存在、5-Tab 计数 1
```

dev server（5173/5174）已停、`adb forward` 已清、gradle daemon 已 `--stop`、临时 mock API 与探针脚本已停/删除（均不入库）。

## 4. 端侧回归 spec 实跑结果（PO 第 5 条）

`tests/e2e-android/specs/17-b-group-backkey-guard.spec.ts`（4 条，全部用真实 `adb shell input keyevent 4`，
不合成 DOM 事件、不用 Web 端 Escape 代替），通过真机壳 harness（`connectOverCDP` + `DeviceController`）实跑：

```text
$ cd tests/e2e-android && node ./node_modules/@playwright/test/cli.js test specs/17-b-group-backkey-guard.spec.ts
ok 1 有未保存 → 弹确认；继续编辑不退；放弃才关且不写回        (11.1s)
ok 2 无未保存 → 返回只关卡片，不弹框                          (5.2s)
ok 3 多层面板 → 返回先关最上层（批量入库 / 家庭下拉）          (13.5s)
ok 4 原生侧确实在判定（logcat 有 [back-guard]）                (5.1s)
4 passed (59.6s)
```
