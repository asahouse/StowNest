# 20 · item 82 确认层 × 键盘态：**终态 + 200ms 时限**断言（禁止防御样式）

> 一句话：确认层出现后 **200ms 内**两个按钮必须「可点 + 未被键盘覆盖」，且终态保持；
> 不断言插入瞬间的 `--kb-h`（IME 收起有动画，瞬间 336px 是正常过程）。
> 本条把「键盘在收、按钮没被盖住」钉成端侧 CI 的红灯条件，而**不是**给确认层加
> `bottom: var(--kb-h)` 之类的防御样式。本单**零产品代码改动**（见 §7）。

## 0. 结论摘要（对应 PO 的四条）

| # | 要求 | 落地 | 结果 |
| :-- | :--- | :--- | :--- |
| 1 | **主断言**：确认层出现后 200ms 内两按钮「可点 + 未被键盘覆盖」 | `assertSettledWithin()`：按时序逐条判 `hitIndex ≥ 0` + `coverers=[]` + 按钮矩形与**该时刻**键盘矩形不相交（`top = innerHeight − --kb-h`），并要求终态仍满足 | ✅ 两个入口都通过 |
| 2 | **诊断**：记 `--kb-h` / `data-kb` 时间序列（不作失败条件） | 挂载那一刻起每 ~10ms 采一条（`0ms:336px/open → 67ms:0px/null`），逐条留在 `record.series`，日志里打印状态变化视图 | ✅ 见 §4 原始读数 |
| 3 | **反证**：① 键盘完全展开且不移位 → 主断言必红；② 正常路径 → 绿 | ① 360×592 下调用 `window.__stownestRequestClose()`（不失焦 → IME 不收）→ **红**；② 同屏 + 默认屏真实入口 → **绿**。反证文件跑完即删，不入库 | ✅ §5 |
| 4 | **两个入口都测** | 硬件返回键（mount 瞬间 `0px`）+ 键盘上方保存条「取消」（mount 瞬间 `336px`，67–91ms 归零） | ✅ 2 passed |

矩阵一览（`specs/18-item82-confirm-layer-kb.spec.ts`，同一份断言代码）：

| 入口 | 视口 | mount 瞬间 `--kb-h` | 按钮与键盘矩形 | 首次就位 `settledMs` | 200ms 主断言 |
| :--- | :--- | :-- | :-- | :-- | :-- |
| 硬件返回键（BACK#1 收 IME → BACK#2 弹层） | 412×867 | `0px` / `data-kb=null` | 不相交（`kbTop=867`） | **0–8ms** | ✅ |
| 键盘条「取消」 | 412×867 | `336px` / `open` | 不相交（`kbTop=531`，按钮 446..490） | **0–3ms** | ✅ |
| 硬件返回键 | 360×592 | `0px` / `null` | 不相交（`kbTop=592`） | **0–15ms** | ✅ |
| 键盘条「取消」 | 360×592 | `299px` / `open` | **相交**（`kbTop=293`，按钮压 42px） | **75 / 76 / 80 / 91ms** | ✅（余量 2.2×） |

> 360×592 那两行说明这条口径为什么成立：短屏上「取消」入口确实有约 42px 的瞬时重叠，
> 但 IME 在 75–91ms 内收完，重叠随之消失，终态干净。**瞬间值断言会把这个正常过程判成缺陷**，
> 而「终态 + 200ms」既放过了动画，又挡住了「键盘不收」的真问题（§5 ①）。

## 1. 为什么用断言，而不是防御样式

PO 已明确否决「键盘打开时把按钮顶上去」的防御写法（`bottom: var(--kb-h)` / `padding-bottom`）。
技术上也不需要：

1. **输入源完全可控**：`--kb-h` / `data-kb` 的唯一写入点是
   `apps/mobile/src/services/keyboardInset.ts` 的 `commitKeyboardInset()`，只由
   `@capacitor/keyboard` 的四个原生事件（`keyboardWillShow / DidShow / WillHide / DidHide`）
   与 `visualViewport` 兜底驱动，没有任何「猜一个高度」的分支。
2. **无靶子不动产品代码**：现有实现在两个入口上都能在 200ms 内把键盘收干净（§4），
   加防御样式只是把 `--kb-h` 读取耦合进确认层布局。
3. **断言的收益**：将来若出现「键盘不收 / 收得比 200ms 慢」的路径，CI 立刻红，
   且失败信息里带完整时序 + 每个按钮的命中队列，是**有靶子的改动**。

## 2. 字段名与取值来源（读代码核到的）

| 断言项 | 真实字段 / API | 维护它的代码 | 取值语义 |
| :--- | :--- | :--- | :--- |
| 键盘高度 | `html { --kb-h: Npx }`（常量 `KB_HEIGHT_VAR`） | `apps/mobile/src/services/keyboardInset.ts` → `commitKeyboardInset()`（**唯一写入口**：`root.style.setProperty`）；默认 `--kb-h: 0px` 在 `apps/mobile/src/style.css` `:root` | 原生高度与 `visualViewport` 收缩量取较大值；`<1px` 归 0 |
| 键盘开关 | `html[data-kb="open"]`（`KB_ATTR` / `KB_ATTR_OPEN`） | 同上；键盘不在时**属性整个摘掉**（`removeAttribute`）→ 读到 `null` | 只有 `height > 0` 才写 `open` |
| 副证 | `[data-kb-bar]` DOM 计数 | `apps/mobile/src/components/KeyboardBar.vue`：`visible = session && keyboardInset.open` | 键盘收起时不渲染 → 应为 `0` |
| 确认层 | `[data-unsaved-confirm]`，按钮 `[data-unsaved-keep]` / `[data-unsaved-discard]` | `apps/mobile/src/components/ItemLifecycleSheet.vue`（`showUnsavedConfirm`） | 全屏 `fixed inset-0`，内容居中 |
| 真实入口 | 硬件 BACK → `OnBackPressedCallback` → `window.__stownestRequestClose()` → `requestCloseActiveEditSession()` | `apps/mobile/src/services/backGuard.ts` / `editSession.ts` | 有脏位 → 弹确认层 |
| 真实入口（第二条） | `[data-kb-cancel]` → `session.requestClose()` | `apps/mobile/src/components/KeyboardBar.vue` → `ItemLifecycleSheet.vue` `requestClose()` | 同步置 `showUnsavedConfirm = true`；IME 收起是异步的 |

## 3. 断言实现（`tests/e2e-android/src/confirm-kb-probe.ts`）

1. **挂载时刻**：Vue 把确认层插进 DOM 走 `Node.prototype.insertBefore`；在页面里替换它，
   在**同步调用栈内**开一个 ~10ms 一条的采样器（450ms 窗口），`MutationObserver` 只做交叉校验。
2. **每条采样**记录：`--kb-h` 原值/解析值、`data-kb`、`[data-kb-bar]` 计数、视口尺寸，以及每个按钮的
   - `rect`（CSS px）
   - `elementsFromPoint(几何中心)` 的**整条命中队列**（不是 `elementFromPoint` 单值）→ `hitIndex` + `coverers`
     （排在按钮之前、又不属于确认层的元素 = 真实 DOM 遮挡）
   - `keyboardTop = innerHeight − kbPx`、`intersectsKeyboard = kbPx > 0 && rect.bottom > keyboardTop`
     （IME 是原生窗口，`elementsFromPoint` 看不见它，所以「被键盘覆盖」只能几何算）
   - `settled = 所有按钮都 found && hitIndex ≥ 0 && coverers=[] && !intersectsKeyboard`
3. **主断言** `assertSettledWithin(records, label, 200)`：
   - 时序里必须存在 `settled=true` 的采样，且**第一条**的 `ms ≤ 200`；
   - **终态**（最后一条采样）也必须 `settled=true`；
   - 失败信息里贴 `mount` 态 + 状态变化时序 + 每个按钮的命中队列。
4. 采样器带版本号（`version: 2`）：页面里若还挂着旧实现，`installConfirmKbProbe()` 返回
   `stale-install`，spec 直接报「先重启 App」而不是静默用旧钩子。

## 4. 两个入口的原始读数（同一份 APK，同一份断言）

APK 由**当前 base** 重新构建（`pnpm android:assemble:debug`，`VITE_USE_MOCK=true`，`BUILD SUCCESSFUL`），
装到 `emulator-5554`（Android 16，1080×2400@420 → CSS 412×867）。

### 4.1 硬件返回键入口（412×867）

```text
[item82] 键盘弹起高度 336px（--kb-h），data-kb=open，保存条已渲染
[item82][BACK] mount 瞬间：--kb-h=0px data-kb=null kbBar=0
[item82][BACK] 时序(insertBefore) 0ms:0px/null；首次就位=0ms；采样 37 条，最后一帧 451ms settled=true
[item82][BACK] settledMs=0（时限 200ms）
[item82][BACK] 明细：[insertBefore@…] mount --kb-h=0px data-kb=null kbBar=0 viewport=412x867
  [data-unsaved-keep]{hitIndex:0 hit:button… kbTop:867 intersectsKb:false coverers:[]} …
```

### 4.2 键盘条「取消」入口（412×867）

```text
[item82][CANCEL] mount 瞬间：--kb-h=336px data-kb=open kbBar=1
[item82][CANCEL] 时序(insertBefore) 0ms:336px/open → 67ms:0px/null；首次就位=0ms；采样 33 条，最后一帧 469ms settled=true
[item82][CANCEL] settledMs=0（时限 200ms）
[item82][CANCEL] 明细：… kbTop:531 intersectsKb:false coverers:[]   # 按钮 446..490，在键盘上沿之上
```

> 412×867 上即使键盘满高（336px），确认层按钮也在键盘上沿之上 —— 所以这一档「瞬间值」与「终态」
> 结论相同；真正能区分两条口径的是短屏（4.3）。

### 4.3 短屏 360×592（`wm size 360x640` + `wm density 160`）

```text
[item82][CANCEL] mount 瞬间：--kb-h=299px data-kb=open kbBar=1
[item82][CANCEL] 时序(insertBefore) 1ms:299px/open → 91ms:0px/null；首次就位=91ms；采样 40 条，最后一帧 452ms settled=true
[item82][CANCEL] settledMs=91（时限 200ms）
[item82][CANCEL] 明细：… kbTop:293 intersectsKb:true coverers:[]   # 按钮 339..383，被压 42px
```

同一档连跑 3 次，`settledMs` = **76 / 91 / 75–80ms**，`BACK` 入口 0–15ms，均 2 passed。
即：**短屏上确有 42px 瞬时重叠，但 75–91ms 就消失**，离 200ms 时限还有 2 倍余量。

## 5. 反证（一条红、一条绿，反证代码不入库）

### 5.1 ① 让确认层在「键盘完全展开且不移位」时出现 → **主断言必红**

造路：IME 满高时直接调用原生返回键守卫的同一个前端契约 `window.__stownestRequestClose()`
（= `requestCloseActiveEditSession()` 的等价入口）。与真实入口的关键差别：这条 JS 调用**不让输入框失焦**，
所以 IME 不会开始收起。屏幕取 360×640（真实 CSS 360×592），该档下按钮确实落在键盘矩形内。

```text
$ cd tests/e2e-android && npx playwright test specs/99-zz-item82-counter-proof.spec.ts --reporter=line
[反证] 视口 {"w":360,"h":592} 键盘 --kb-h=299px data-kb=open
[反证] [insertBefore@23793ms] mount --kb-h=299px data-kb=open kbBar=1 viewport=360x592
  [data-unsaved-keep]{hitIndex:0 kbTop:293 intersectsKb:true coverers:[] …}
  [data-unsaved-discard]{hitIndex:0 kbTop:293 intersectsKb:true coverers:[] …}
[反证] 时序(insertBefore) 9ms:299px/open；首次就位=从未就位；采样 45 条，最后一帧 453ms settled=false
[反证] 时序(mutationObserver) 0ms:299px/open；首次就位=从未就位；采样 44 条，最后一帧 453ms settled=false

  1) 【反证】item 82 键盘完全展开且不移位 › IME 满高时弹确认层（360×640）→ 主断言必须红
    Error: 反证·键盘满高不移位：200ms 窗口内两个按钮从未达到「可点 + 未被键盘覆盖」
  1 failed
```

### 5.2 ② 正常路径 → **绿**

删除反证文件后，同一档码、同一 APK 跑正式 spec：

```text
$ rm tests/e2e-android/specs/99-zz-item82-counter-proof.spec.ts
$ npx playwright test specs/18-item82-confirm-layer-kb.spec.ts --reporter=line
  2 passed (13.7s)      # 360×592
  2 passed (21.1s)      # 412×867
```

## 6. 设备侧前置（本单踩过的坑，已写进 README §4）

1. `adb shell settings put secure show_ime_with_hard_keyboard 1`
   —— AVD 带硬件键盘时默认不弹软键盘，`keyboardHeight` 恒 `0`。
2. Gboard 一旦停在**手写/浮动**模式（屏幕只剩一条竖向浮动工具条 + 「Try out your stylus」引导），
   `mInputShown=true` 但 ime inset 恒 `0`，`--kb-h` 永远起不来。`adb reboot` 可复原；
   `pm clear com.google.android.inputmethod.latin` 也能清，但会重新弹 stylus 引导（要一路点 Next 走完）。
3. 点输入框用**真实触摸**（`Input.dispatchTouchEvent`，与 `adb shell input tap` 同源）；
   鼠标输入源会被 IME 当成触控笔，可能把 Gboard 切到上面那个手写模式。
4. 短屏档要用 `wm size 360x640` **加** `wm density 160` 才是文档里的 CSS 360×592；
   只改 size 会得到 137×196（dpr 仍是 2.625）。复原：`wm size reset` + `wm density reset`。

前置不满足时，spec 会红在**前置条件**那一行（`键盘没弹起来：--kb-h 一直是 0`）并给出这套处置提示，
不会把它伪装成断言失败。

## 6.5 真机 ROM 覆盖：M3，且为什么可以不做

**判断（PO 原话）**：不做真机覆盖，理由不是「模拟器够了」，而是「`--kb-h` 与命中测试都取自 WebView 真实值，
模拟器上证明的正是被测对象本身；真机差异属兼容性矩阵，不是本断言的盲区」。

这条断言观测的两样东西都在 WebView 内部，没有一样是「模拟器近似值」：
① `--kb-h` / `data-kb` 由 `@capacitor/keyboard` 的四个原生事件经 `commitKeyboardInset()` 写进 DOM，
读的是 `getComputedStyle(document.documentElement)`；② 按钮可点在 `document.elementsFromPoint()`
的命中队列上判，键盘覆盖用同一时刻的 `--kb-h` 折算出键盘矩形来算。端侧证据本身也不是 web 预览：
`emulator-5554`（Android 16）上跑的是真 debug APK + Gboard 真实 IME，输入走真实触摸/硬件返回键，
`--kb-h=336px / 299px` 都是原生事件上报的真实高度。也就是说：**换一台真机，被测对象是同一个
WebView 里的同一组值**，变的只是宿主 ROM 的 IME 行为。

真机差异（各家 IME 的动画时长、悬浮/手写键盘、全屏手势条高度、ROM 的 `adjustResize` 策略）属于
**兼容性矩阵**问题，不是这条不变式断言的盲区 —— 若某台机器 IME 收得更慢，本断言恰好会在那台机器上
红（200ms 时限是明写的），这正是把它放进 CI 的意义；矩阵层面的覆盖放到 M3 兼容性矩阵里，
对真机 IME 变体（Gboard / 搜狗 / 系统输入法 × 悬浮 / 停靠）再跑一遍同一份 spec 即可，不需要在本单里先做。

## 7. 复跑与改动范围

```powershell
cd tests/e2e;      pnpm install
cd ../e2e-android; pnpm install

# （严谨口径）按当前 base 重建 debug 包
cd ../../apps/mobile
pnpm install --frozen-lockfile
$env:VITE_USE_MOCK = "true"; $env:VITE_API_BASE_URL = "https://10.0.2.2:8443/api/v1"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
pnpm android:assemble:debug
adb -s emulator-5554 install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5554 shell am force-stop com.stownest.app
adb -s emulator-5554 shell am start -n com.stownest.app/.MainActivity

cd ../../tests/e2e-android
npx playwright test specs/18-item82-confirm-layer-kb.spec.ts     # 2 passed
```

改动范围（`git diff --name-only origin/master`）：

```text
docs/qa/18-b-group-keyboard-and-safe-area.md             （§9.2 第 4 行：删掉「加 bottom: var(--kb-h)」旧建议，指向本文件）
docs/qa/20-item82-confirm-layer-no-keyboard-invariant.md （本文件）
tests/e2e-android/README.md                              （§4 增加 IME/Gboard 前置那一行）
tests/e2e-android/package.json                           （test:confirm-kb 脚本）
tests/e2e-android/specs/18-item82-confirm-layer-kb.spec.ts
tests/e2e-android/src/confirm-kb-probe.ts
```

`apps/mobile/src/**` **零改动**。反证文件 `specs/99-zz-item82-counter-proof.spec.ts` 跑完即删，
不在提交里（`git status` 无该文件）。
