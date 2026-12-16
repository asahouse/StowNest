# B3 缺陷修复前后证据（B3-F1/F2/F3）

## B3-F1 AC-ST-06 键盘态 KeyboardBar
- 修复前（B3 分支 ec3c0a1 + 测试）：specs/11-space-builder-states.spec.ts AC-ST-06 真实红 —— html[data-kb="open"] 成立，[data-kb-bar] element(s) not found（KeyboardBar.vue 仅挂载于 ItemLifecycleSheet）。
- 修复：PR #67（d4834c2，merge cad3149）在 SpaceBuilderSheet.vue 挂载 <KeyboardBar v-if="store.overlayTask === 'spaceEdit'" />，补齐 保存房间名/保存房间尺寸/保存收纳格名称/保存家具名称与尺寸/保存屋企名称 标签。
- 修复后（merge cad3149 后复跑）：specs/11-space-builder-states.spec.ts 9/9 passed；AC-ST-06 断言 data-kb=open + bar 可见/48dp/贴键盘上沿(915-280+2)/label 保存房间名/非仅「保存」/取消+保存可见/5-Tab hidden 全部通过。

## B3-F2 AC-ENT-04/AC-UX-08 360dp coach 与 E0-B 空态卡遮挡（6 组合）
- 修复前实测 overlap：360×640@100%=1936px²、@115%=1936px²、@130%=1936px²；360×800@100%=745.3–748px²、@115%=836px²、@130%=1408px²；4 组合 topmost 为空态卡（点击被拦截）。
- 修复：PR #67 在 SpaceCanvas 采用 coach 与空态卡同列堆叠（stackCoachWithCard），E0-C 仅 coach 形态位置不变（golden 06 不受影响）。
- 修复后实测（merge cad3149 后）：6 组合全部 overlap=0.0px²、hitDismiss=true、dismiss=44x44：
[coach-overlap] 360×640@100% overlap=0.0px² hitDismiss=true dismiss=44x44
[coach-overlap] 360×640@115% overlap=0.0px² hitDismiss=true dismiss=44x44
[coach-overlap] 360×640@130% overlap=0.0px² hitDismiss=true dismiss=44x44
[coach-overlap] 360×800@100% overlap=0.0px² hitDismiss=true dismiss=44x44
[coach-overlap] 360×800@115% overlap=0.0px² hitDismiss=true dismiss=44x44
[coach-overlap] 360×800@130% overlap=0.0px² hitDismiss=true dismiss=44x44

## B3-F3 PRD §4.1 新放家具不自动选中（真机+真后端 SSE refresh gate 竞态）
- 修复前：tests/e2e-android/specs/19-space-builder.spec.ts「PRD §4.1 新家具自动选中」真实红 —— row data-selected=false，builder-furniture-actions 不存在；日志显示 [store] refresh gate busy → coalesce (snapshot-refresh) 后 [space-edit] furniture created id=2269 旧选中仍停留 2268。
- 根因：useSpaceStore withRefreshGate busy 走 coalesce 直接 return（不等待补跑），createFurniture 后 selectFurnitureForEdit(String(created.id)) 在旧快照里 findFurniturePath 失败。
- 修复：PR #67 让 coalesce 等待 drain 完成（refreshInFlight/refreshWaiters），保留并发合并只跑一次语义。
- 修复后（merge cad3149 后，Android 真机+真后端）：spec 19 7/7 passed（见 android-summary.txt），自动选中用例 5.7s passed，主链路不再出现临时点行绕过（日志无 KNOWN-DEFECT，家具自动 data-selected=true + 操作条可见）。
