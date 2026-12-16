# 「搭空间」（SpaceBuilder）Phase B 测试工程准备（只读）

- **产出角色**：`StowNest-资深测试工程师`
- **日期**：2026-12-15（只读准备；正式 B3 派单待 B1/B2 合入后下发）
- **目标版本**：`v0.2.0-m2.2`
- **判据来源（只读）**：
  - PRD（53 AC）：`C:\Users\Benjamin\.orca\bots\3d-2\memory\space-builder-prd-2026-12-15.md`
  - 交互/视觉规范：`C:\Users\Benjamin\.orca\bots\3d-5\memory\space-builder-interaction-spec-2026-12-15.md`
  - 可用性红线：`C:\Users\Benjamin\.orca\bots\3d-5\memory\issue41-usability-spec.md`（v1.3.1）
  - B1 在途：`asahouse/StowNest` 分支 `asahouse/space-builder-backend` @ `0bdaecd`（父 `71ed243`）
  - B2 在途：worktree `C:\Users\Benjamin\orca\workspaces\StowNest\space-builder-frontend`（HEAD `71ed243` + 未提交 13 改 / 7 新）
- **纪律**：本次只读扫描，未改仓库任何文件、未写 PO 主工作区。

---

## 1. 受影响既有用例清点（全量扫描 `tests/e2e` + `apps/server` 测试）

扫描范围：`tests/e2e/specs|pages|support|scripts`（23 个 web spec + 14 个 support/page/script）、`tests/e2e-android/specs|src`（17 个端侧 spec）、`apps/server/**/src/test/**`（surefire 17 个测试类 + failsafe 13 个 IT 类；`71ed243` 基线源码反推 IT `@Test` = 61 条）。

### 1.1 直接依赖「注册自动建默认屋企 + 主卧 + drawer_unit + 抽屉」（B1 Q1 变更）

B1 `0bdaecd` 把 `AuthDomainService.register` 改为**只建空白屋企 + OWNER 成员关系**；注册响应 `defaultHouseholdId` / `households[0]` 仍返回。扫描结论：**依赖注册自动建房间/家具的用例集中在 `tests/e2e-android`，web e2e 侧没有任何用例走真注册后断言空间内容**。

| 文件:行 | 依赖形态 | B1 后影响 | 最小前置适配（不改断言口径） |
| --- | --- | --- | --- |
| `tests/e2e-android/src/qa-data.ts:34-35`（注释）、`:36` | 注释称「注册时后端会自动建一个起始屋企（含主卧 + 起始抽屉）」；代码用 `owner.defaultHouseholdId ?? owner.households[0]` | 屋企仍存在（空白），`defaultHouseholdId` 仍返回；注释与实际不符 | 只改注释；保留 `defaultHouseholdId` 取屋企（注册响应契约未变） |
| `tests/e2e-android/src/qa-data.ts:42-49` | 自己已用 `POST /rooms` + `POST /furnitures` 在默认屋企造「验收房间 + QA 验收柜」 | 无需前置适配（B1 后该屋企不再同时有「主卧」） | 保留；建议日志记录初始 rooms 数，便于核对 |
| `tests/e2e-android/specs/04-space-a4.spec.ts:49-57` | 期望 `roomLabels >= 2`（qa 造 1 间 + A4 新造 1 间；B1 前实际 3 间） | B1 后恰好 2 间，仍 ≥2 但余量从 1 缩到 0；若 qa 夹具改名/失败会假红 | 保持夹具「先建最小房间+家具」；断言不删减；建议日志打印 roomLabels |
| `tests/e2e-android/specs/05-item-a5.spec.ts:36-42` | 注释称「端侧默认进入 starter 屋企的主卧，因此按房间标签切到验收房间」 | B1 后默认房间就是「验收房间」，点击仍可用但注释失真；若 App 空态/默认选房间逻辑变化，依赖隐式 activeRoom | 改注释；显式点 `room-label-${qa.roomId}`（已有），失败时断言房间存在而非静默 `.catch(() => undefined)` |
| `tests/e2e-android/specs/08-rbac-a9.spec.ts:48-51`、`:70-73` | 新注册 VIEWER 依赖「有自己起始屋企」后切到 OWNER 屋企；`:70` 注释「注册时后端给了它自己的起始屋企」 | 仍然成立（空白屋企），切换仍按 `household-option-${qa.householdId}` 存在 | 仅注释；可加断言 VIEWER 自身屋企 `rooms=0` 不再意外展示旧模板 |
| `tests/e2e-android/specs/11-viewer-readonly.spec.ts:38-45` | 同上：登录后切到 OWNER 屋企 | 仍成立 | 仅注释；实跑确认切换前空态（E0-B）不遮挡 `household-switcher` |
| `tests/e2e-android/specs/15-space-edit.spec.ts:79`、`:101-123`、`:381` | 依赖快照 rooms 顺序/数量（B1 前含 2 间：主卧 + 验收房间；B1 后 1 间 + 新建 1 间） | 顺序断言按 `snap.rooms` 动态计算，预计仍过；但 `room-up` 边界（从末尾上移 1 位）可用 | 实跑核对；如需稳定，先 `POST /rooms` 建第二个房间再断言排序 |
| `tests/e2e-android/specs/03-household-a3.spec.ts:33-52` | API 新建第二个屋企（空白）后切过去，只断言切换器标题与条目数 | B1+B2 后该新屋企落入 E0-B 空态（空态卡 + coach）；切换器仍应可见 | 实跑核对；若空态重构影响切换器，按缺陷记 |
| `tests/e2e-android/specs/10-sanity-a10.spec.ts:39-51` | 期望首屏 `roomLabels > 0` | qa 已建 1 间 → 仍成立 | 无需改 |
| `tests/e2e-android/specs/14-scan-flow.spec.ts:158-165`、`13-notification-live.spec.ts:25` | 只取 snap 中任一含家具房间（现仅 QA 房间） | 仍成立，且从多房间取第一个变成取唯一房间 | 无需改；日志保留 roomId |
| `tests/e2e-android/specs/02-auth-a2.spec.ts:10-15` | `createOwnerHousehold` 后登录，断言 3D 视口/切换器 | qa 已先建房+家具，不依赖注册模板 | 无需改 |

**web `tests/e2e` 侧（依赖注册默认模板的用例 = 0）**：
- `tests/e2e/specs/07-auth-login-panel.spec.ts:84-99`：只验证注册表单字段与按钮启用，**未提交注册**，不触达 B1。
- `tests/e2e/specs/08-household-manage.spec.ts:24-60,92-105`：用 `demo` 登录 + `POST /households` 建新屋企（新屋企无房间）；未断言旧空态文案，B2 空态改造后需实跑确认 tab/管理入口不受影响。
- `tests/e2e/specs/02/03/04/05/06/09*/`：全部走 `page.route` 打桩或本地演示模式，快照里的 `主卧/drawer_unit/furnitures` 是硬编码夹具（`support/overlayHarness.ts:84-120`、`support/mockSseBackend.ts:194-220`、`speps 04/05/06/09g` 内联），**不依赖后端注册**。

### 1.2 `apps/server` 测试中受 B1 改动影响（分支 `0bdaecd` 已改，合入后需复核）

| 文件:行（master `71ed243`） | 依赖/受改点 | B1 处理 |
| --- | --- | --- |
| `apps/server/stownest-domain/src/test/java/com/stownest/domain/service/AuthDomainServiceTest.java:57-70` | `new AuthDomainService(...)` 传入 `RoomMapper/FurnitureMapper/CompartmentMapper` mock（B1 构造器已移除这 3 参） | 已更新构造器；新增 `registerCreatesEmptyHouseholdWithOwnerMembershipOnly`（断言只插 user/household/member，无房间/家具/抽屉） |
| `.../api/BaselineDefectRegressionTest.java:219-228` | 同上，构造 `AuthDomainService` | 已去掉 3 个 Mapper mock |
| `.../api/HouseholdRbacSecurityTest.java:242` | 调 `spaceService.createFurniture(1001L,201L,"柜子",null,null,null,null)` 7 参（B1 增加 `layoutSource` 第 8 参） | 已补 `null` |
| `.../domain/service/SpaceEditDomainServiceTest.java:110,121,128,133` 及 `createFurniture` 调用 | `updateRoom/createFurniture` 签名加 `layoutSource` | 已补参；新增 Q10 `layoutSource` 默认/显式/非法 400、手工 PATCH 回 MANUAL、Q13 `wall_cabinet` y=1.75 等用例 |
| `.../api/it/HouseholdLifecycleIT.java:139-156` | 注释称 Testcontainers 无 `stringtype=unspecified`；SQL 夹具自造房+家具+格（不依赖注册模板） | 只改注释；夹具保留 |
| `.../api/it/AbstractStownestIT.java:65-78` | 数据源 URL 补 `stringtype=unspecified`（支持 HTTP 写 jsonb 的 IT） | 已改 |
| 其余 11 个 IT 类（`ItemCreate*`、`ItemLifecycle*`、`Password*`、`PhotoScanAiIT`、`SecurityRbacArgon2AndRateLimitIT`、`MediaLifecycle*`、`LegacySeed*`、`FlywayHnswEmbeddingIT`） | 全部依赖 **dev 种子 household 1001/1002 / SQL 夹具**，B1 未动 devdata V2 与演示家庭 | 无需改；B3 实跑复核 61+5=66 条 `@Test` 派生计数全绿、0 skipped |
| 新增 `.../api/it/SpaceBuilderPhaseB1IT.java`（5 个 `@Test`） | Q1 注册空屋企 + Q10 V10 layoutSource + Q13 吊柜 y=1.75 | B3 独立复核（见 §3 Gate 1） |

> 计数说明：master `71ed243` 源码按 CI 同款正则反推 IT `@Test` = **61**（12 类）；B1 新增 `SpaceBuilderPhaseB1IT` 5 条 → 合入后预期 **66**（13 类），与 B1 提交说明「IT 66 passed / 0 skipped」一致。

### 1.3 B2 前端变更影响既有用例（非 B1，但 B3 必须一并适配/核对）

| 文件:行 | 影响 | 处置建议 |
| --- | --- | --- |
| `tests/e2e/specs/05-visual-golden-screenshots.spec.ts:430-456`（State 06 空房间） | 旧静态文案「这间屋企还空着」被可点「开始搭空间」CTA + E0-C 引导条替换；B2 工作区已改 2 张 `06-state-empty-room-*-win32.png` | 按 PO 规则独立复核：三图 + ratio 归因 + 全量 update 对账（仅 06 两张变，其余 16 张 0 像素），容差 0.015 不动 |
| `tests/e2e/specs/09g-b-group-keyboard.spec.ts:393-433`（B8 44dp） | `openTaskViaHook('spaceEdit')` 现在默认打开 **SpaceBuilder 向导**（`data-builder-mode="wizard"`），原 `SpaceEditSheet` 退到向导内「更多编辑」二级页（`builder-advanced-entry`） | 必须补测高级编辑路径（打开 advanced 后再量 <44dp），否则原 29 处覆盖静默丢失 |
| `tests/e2e/specs/09-overlay-exclusivity.spec.ts:253-273`（A9 Pin 例外） | 顶栏 `[data-open-task="spaceEdit"]` 入口保留（文案改「搭空间」），A9 断言 Pin opacity/pointer-events 仍走 `spaceEdit` | 实跑；核对关闭路径 `[data-close-task]` 在新组件保留（`SpaceBuilderSheet.vue:744` 有） |
| `tests/e2e/specs/09-overlay-exclusivity.spec.ts:362-370` | `411x914-fs130-06-space-edit.png` 截图产物变为向导形态 | 非冻结 golden，更新产物说明即可 |
| `tests/e2e-android/specs/15-space-edit.spec.ts:48-50,92-104,126,175,239-240,316-317,357-364` | 整条 PKG-03 端侧 spec 使用旧 `SpaceEditSheet` 的 `space-edit-tab-furniture/compartments`、`space-edit-minimize`、`space-edit-done` 等选择器；B2 默认入口改为向导 | B3 在 `space-edit-entry` 后显式点 `builder-advanced-entry` 进入高级编辑（或按 PO 口径改写为新向导），断言只加不减 |
| `tests/e2e-android/specs/02-api` 等 | 见 §1.1 | 同上 |
| `apps/mobile/src/__tests__/components/SpaceEditSheet.spec.ts:10-22` 等 | `SpaceEditSheet` 新增 `embedded` prop；`data-testid="space-edit-sheet"` 在高级模式内嵌时与 `SpaceBuilderSheet.vue:701` **重复** | B2/B3 必须去重（见风险 R4） |
| `tests/e2e/specs/08-household-manage.spec.ts:92-105` | 新建空白屋企 → 落入 E0-B 空态；`BottomSheetPage.tab('family')` 需仍可点 | 实跑确认 |

---

## 2. B3 测试工程方案

### 2.1 现状盘点（B2 工作区只读）

- 新增前端单测：`apps/mobile/src/__tests__/engine/spaceBuilder.spec.ts`（22 `it`，纯函数：权限/入口步/边界吸附/标尺/名称/碰撞贴墙/吊柜 1.75/均分几何/layoutSource 缺省）；
  `apps/mobile/src/__tests__/stores/useSpaceStore.spaceBuilder.spec.ts`（12 `it`：权限/入口步/Step1 草稿与提交/Step2 放不下与吊柜/Step3 均分与删最后格/返回确认/409/403/离线/E0-A/示例家）。
- 新增 web E2E：`tests/e2e/specs/10-space-builder.spec.ts`（4 `test`，仅 `android-standard` 412×915、全 `page.route` 打桩）：
  E0-B→Step1（4+4 手柄命中盒 ≥44×44、预设不写库、下一步 POST）→Step2 六款托盘（无 P1 三款）→Step3 完成引导同帧切层；E0-C→Step2；MEMBER 只读 CTA 原生 disabled + aria-disabled + 中文提示 + 顶栏入口不渲染；离线 CTA 禁用零写请求。
- 静态守卫现状（`apps/mobile/package.json` + `.github/workflows/ci-mobile.yml`）：`guard:icon-keys`、`guard:z-index`、`guard:text-tokens`、`guard:text-token-ancestors`、`guard:touch-targets`、`guard:prod-probes`，主 chunk 门禁 225,280 B，另有 `scripts/ci/guard-commit-markers.mjs`（e2e workflow）。
- 端侧：`tests/e2e-android/`（层 2 现成 harness：`src/api.ts`、`src/qa-data.ts`、CDP 启动、设备控制、截图/日志工具）。

### 2.2 新增/扩充搭空间端侧 spec 对 PRD 53 AC 的映射

> 口径：PRD 每条 AC = 不变式 + 门槛；**不枚举清单、不放宽容差**。分四层落地：静态守卫 / Vitest / Playwright / Android 层 2。

| AC 组（条数） | 落点 spec | 必测断言要点 | 现状缺口（B3 需补） |
| --- | --- | --- | --- |
| ENT-01~07（7） | 新增 `tests/e2e/specs/11-space-builder-ac.spec.ts` + 静态守卫 + 端侧 `tests/e2e-android/specs/18-space-builder.spec.ts` | 入口→唯一 `overlayTask==='spaceEdit'`；E0-A/B/C 路径步位；一次性 coach 不自动弹层、关闭写 `(householdId,userId)` 标记；E0-A 内联建屋企（1–32 字、非法零写请求、成功落 Step1）；`canEditSpace ∈ {OWNER,ADMIN}`、MEMBER/VIEWER 入口 0 可点 + 中文副文（不出现英文角色）；降权 ≤3s 退出只读零写请求；`[data-overlay-task="spaceEdit"]` 定义/可见数恒 1 | E0-A 建屋企未测；ENT-05 失败/非法分支未测；ENT-07 降权/被移出未测；VIEWER 未测；web spec 仅 4 条 |
| RM-01~08（8） | `11-space-builder-ac.spec.ts`（Playwright 手势 + 单测补充） | 8 手柄计数 4/4 + 命中盒 ≥44dp；拖拽期间相机 yaw/pitch/zoom 变化 ≤0.001；w/d ∈[1.50,12.00]、0.05 整数倍、两位小数、`areaSqm===round(w*d,2)`；标尺正则 `^\d+\.\d{2} m × \d+\.\d{2} m · \d+\.\d{2} ㎡$` 同帧一致；非法输入 `role="alert"` + 提交原生 disabled + 零写请求；缩小阻挡出界家具（快照 diff=0）；5 预设命中 ≥44dp + 预设点击零写请求；单手势 PATCH ≤1、并发写 ≤1 | 拖拽/相机锁/非法输入/缩小阻断/手写串行均未在 E2E 测（仅单测）；360dp/3 档字号未测 |
| FR-01~08（8） | `11-space-builder-ac.spec.ts` + 端侧 | 托盘模板数 = 6 且单行不换行、`scrollWidth > clientWidth` 时右侧渐隐/半截存在、命中 ≥44×44dp；新增家具在房间内且 AABB 重叠 ≤0.001㎡、放不下零创建 + 中文 toast；`wall_cabinet` y≥1.45（默认 1.75）、落地 y=h/2；拖拽落位 0.05 倍数、距墙 ≤0.28 贴墙误差 ≤0.001；旋转只 0/90/180/270、非法拒绝快照 diff=0；尺寸 w/h/d∈[0.1,12] 0.05 步进、改高 y=newH/2、吊柜 y−h/2≥0；删除家具二次确认（含物品件数）取消零 DELETE、确认无孤儿 `items.compartmentId`；操作条命中 ≥44dp、同屏 `[data-selected="true"]` ≤1 | 旋转/尺寸微调/越界重叠回弹/删除确认/操作条 44dp/选中唯一性/托盘横向滚动未测 |
| CP-01~06（6） | `11-space-builder-ac.spec.ts` + 端侧 | 格数 N∈[1,floor((h−0.12)/0.12)]、几何在包围盒内、相邻间隙 ≥0.02、均分高度差 ≤0.01、kind ∈{drawer,shelf,box}；删最后一格阻止零 DELETE + 提示；达上限「+」原生 disabled 零 POST；含物品格确认层件数=快照、取消零 DELETE、确认级联；名称 1–16 字、快捷标签生效、非法零写；3D 高亮 `data-highlighted-compartment` 恒 ≤1 且与列表一致；完成卡双 CTA ≥44dp、同帧任务层 ≤1、目标格 = 最后操作格 | 增减/均分 UI 交互、删除含物品确认、快捷命名、高亮、完成跳转目标格一致性未在 E2E 测（store 单测有部分） |
| ST-01~10（10） | `11-space-builder-ac.spec.ts` + `13-space-builder-states.spec.ts` + 端侧 | 离线写请求 0 + 草稿恢复不丢；403 提示中文无黑话、控件只读、零白屏；409 提示 `[data-testid="space-builder-conflict"]` + `snapshotVersion` 追平 + 草稿保留 + 无静默覆盖（双端并发端侧）；写失败 busy 复位 + 回滚无幽灵节点；dirty 时返回/Escape/手势弹 `[data-unsaved-confirm]` 两按钮 ≥44dp、clean 不弹、放弃零写请求；键盘态 `data-kb="open"`、5-Tab 不可见、KeyboardBar 底边贴 `--kb-h` 上沿 ≤2px、左右 ≥44×44、中间文案 `/保存(房间名\|房间尺寸\|家具名\|收纳格名)/` 非仅「保存」、焦点框与键盘矩形相交面积 0；in-flight 重复写按钮原生 disabled、并发写 ≤1；WebGL 不可用出 `[data-testid="space-builder-2d-fallback"]` 且 2D 完成三步落库；加载忙碌态无「可点无响应」；401 提示 + 零写请求 + 无残留任务层 | 409/403/401/500/400 故障注入、未保存确认（含 `data-unsaved-confirm` + 取消保留草稿）、键盘条/紧凑模式、2D 降级（`SpaceCanvas.vue:673-674` 目前只渲染提示元素，需验证 2D 表单可完成三步）、忙碌态均未测 |
| UX-01~09（9） | 静态守卫增强 + `12-space-builder-responsive.spec.ts`（360×640/360×800/411×914 × 100/115/130%）+ 端侧截图 | `guard:touch-targets` 全量 <44 命中 0（含新组件 + Playwright 运行时实测所有可交互元素命中盒 ≥44×44dp，含手柄热区、托盘卡、步进器、胶囊、步骤条、保存条）；字号 7 token、无 `text-[Npx]`、无半像素、`.text-body` 三档实测 14/16/18、首屏未 token 化叶子文本 0；z 仅 9 token；可见任务层 ≤1（30+6 矩阵 + builder→入库/扫描）；store 无第 7 个散装 overlay 布尔；顶栏胶囊 ≤2、`[data-status-strip]` 文档流不相交；Pin ≤3（<390 ≤2）、spaceEdit 下 Pin opacity ≤0.3 + pointer-events:none；360 宽无横向溢出 `scrollWidth ≤ clientWidth+1`、无遮挡、3D 可操作视口 ≥96px；长文本 `min-w-0 truncate` + 溢出有 title/aria-label/展开、无 <11px | B2 只跑了 412×915 单视口；6 组合响应式矩阵、遮挡/溢出/胶囊/Pin/长文本 E2E 均缺；`guard:touch-targets` 仅扫显式 `h/w-[Npx]`，需补运行时 44dp 断言 |
| SC-01~05（5） | 单测 + 静态守卫 + 契约检查 | `layoutDraft` 字段 1:1 映射无丢弃、无第二套空间表/实体；`layoutSource ∈ {MANUAL,ESTIMATED,SCANNED}` 缺省/回读一致（房间/家具 DTO+快照+写接口）；预填进同一向导；覆盖确认层未确认零写请求、取消 diff=0；无第三方 AR SDK/域名 | SC-03/04 为 M3/M4 接入时全量验证，本期按 PO 口径只验映射纯函数/契约字段/静态依赖检查；B1 已落 V10 + DTO，B2 已落 `layoutSourceLabel` 徽标占位 |

### 2.3 静态守卫增强清单

| 守卫 | 新增/增强内容 | 失败门槛 |
| --- | --- | --- |
| `guard:touch-targets`（已有） | 保持全量扫描新增 `SpaceBuilderSheet.vue`/`SpaceCanvas.vue`/`BottomSheetPanel.vue`；补扫描内联 `style` 宽高、`min-h-[calc(...)]` 无法确认值的情况（报人工复核），禁止新增白名单行号 | <44px 命中的可交互元素 = 0 |
| 新增 `guard:overlay-singleton`（建议 `scripts/guard-space-builder.mjs`） | ① `TaskLayer` 联合仍为 6 值且含 `spaceEdit`；store 新增 overlay 布尔量 = 0；② `data-overlay-task="spaceEdit"` 在 `apps/mobile/src` 源码定义处 = 1（当前 B2 为 2：`SpaceBuilderSheet.vue:692` + `SpaceEditSheet.vue:188`，**必须先修**）；③ 禁止「捏空间」、禁止 P1 模板关键词（冰箱/置物架/叠放箱）进入托盘模板清单；④ 禁止 `.glb`/新增第三方 AR SDK/域名（依赖与 `network_security_config`/CSP 清单）；⑤ `layoutSource` 枚举三端（前端类型、DTO、V10 CHECK）一致 | 任一命中即失败（无白名单） |
| 新增 `guard:space-builder-entries` | 空态 CTA 与顶栏入口都调同一 `openTask('spaceEdit')`；旧入口文案「编辑空间布局」在源码 = 0；`data-open-task="spaceEdit"` 入口定义 = 1 | 命中 = 0 |
| `guard:z-index` / `guard:text-tokens` / `guard:text-token-ancestors` / `guard:prod-probes` / `guard:icon-keys`（已有） | 覆盖新增文件与异步 chunk；确认生产包不含 `__stowTest`、`state=offline`、`stownest123` 等探针 | 既有口径不变 |
| CI 防假绿守卫（已有，`.github/workflows/ci-server.yml`） | IT 类清单与 `@Test` 数继续由源码反推 + 等值 + `skipped==0`；不写死类名/数字（B1 合入后预期 13 类 66 条，由脚本自算） | completed == expected_sum 且 skipped == 0 |

### 2.4 Golden 影响与新增基线清单 + PO 规则

**既有 18 张（9 态 × 2 视口：android-golden 390×844、desktop-preview 1440×900，win32 冻结）影响**：
- **唯一有意变更**：`06-state-empty-room-android-golden-win32.png`、`06-state-empty-room-desktop-preview-win32.png`（`05-visual-golden-screenshots.spec.ts:430-456`，E0-C 空房间新增「开始搭空间」CTA + 引导条，替换旧静态文案）。B2 工作区已更新这两张，并留有 3 图证据目录 `docs/qa/artifacts/20261216-space-builder-golden/{android-golden,desktop-preview}/06-state-empty-room-{expected,actual,diff}.png`。
- 其余 16 张（01/02/03/04/05/07/08/09 × 2）：**预期 0 像素变化**。其中 09 VIEWER 只读态需特别核对（B2 改了权限口径与空态，但 State 09 夹具房间非空，不应变）；07 空抽屉夹具房间含家具，不应变。
- **B3 必须按 PO 规则独立复核并落报告**：
  1. **三图**：每张有意变更基线保留 expected / actual / diff 三图（win32 实跑生成，不手改）；
  2. **ratio 归因**：记录实际 `maxDiffPixelRatio` / 差异像素数与归因（本次 = E0-C 空房间区域新增 CTA/引导条，差异应局限于底部面板/空态卡区域；任何超出该区域的像素差异视为未解释 = 阻断）；
  3. **全量 update 对账**：在 win32 口径跑一次全量 `test:visual:update` 对账（或在干净同 commit 上重跑后 `git status` 核对），必须证明只有 06 两张变化、其余 16 张与 HEAD 字节一致；`assert:golden-report` 仍为 10 tests / 18 expectedSnapshots / 0 skipped；
  4. **容差不动**：`maxDiffPixelRatio: 0.015`、`ignoreSnapshots`、`animations:'disabled'` 等不得放宽或删除；不通过重试/提容差换绿。
- **新增基线清单（待 PO 拍板后执行，不擅自加）**：建议新增搭空间核心态（每个新态 × 2 视口）：
  - `10-space-builder-step1`（Step 1 拉房间 + 手柄/标尺/预设）
  - `11-space-builder-step2`（Step 2 六款托盘/选中操作条）
  - `12-space-builder-step3`（Step 3 收纳格列表 + 3D 高亮/完成引导）
  - 若新增：须同步更新 `tests/e2e/support/golden-counts.ts:43` 状态清单与计数断言（18 → 24 张）、`scripts/assert-golden-report.mjs` 期望值、B2/B3 文档；截图前等待引擎 idle + 两帧画面一致 + coach 本地标记已写（避免一次性 coach 造成 flaky）。
- 新增 golden 夹具注意：`06` 现有 coach 可见性依赖 `localStorage`，`expectGolden` 需确保 coach 稳定态（不闪烁/不自动收起）。

### 2.5 验证命令与 CI 证据要求

**A. 后端（B1）**
```powershell
cd apps/server
./mvnw.cmd -B test                                   # surefire 单测（记录 Tests Run/Failures/Errors/Skipped）
./mvnw.cmd -B -pl stownest-api -am verify            # Testcontainers IT（需 Docker；观察 failsafe-summary.xml）
```
证据：surefire/failsafe 原始计数（含 skipped=0）、`SpaceBuilderPhaseB1IT` 5 条逐条通过、Flyway `V10__space_layout_source.sql` 在全新库 + legacy seed 升级路径落库（rooms/furnitures `layout_source` 列、CHECK 约束、历史 NULL 归一 MANUAL）、`docs/02/03/04` 契约与实测一致。

**B. 移动端单测/静态门禁**
```powershell
cd apps/mobile
pnpm type-check
pnpm test
pnpm guard:icon-keys && pnpm guard:z-index && pnpm guard:text-tokens && pnpm guard:text-token-ancestors && pnpm guard:touch-targets
pnpm build
# 主 chunk 字节数 <= 225280（记录文件与字节数）
pnpm guard:prod-probes
```

**C. Web E2E（`tests/e2e`）**
- 后端必须按 README 可信后端三判据起：建议 `SERVER_PORT=18080`（不用共享 8080）、`SPRING_PROFILES_ACTIVE=dev`、`STOWNEST_LOGIN_IP_LIMIT=400`、`STOWNEST_PASSWORD_FORGOT_PER_IP=400`、`STOWNEST_PASSWORD_FORGOT_PER_ACCOUNT=400`、`STOWNEST_INVITE_JOIN_PER_USER=400`；`/actuator/health` = UP；日志出现 `SSE heartbeat configured heartbeat=25000ms`；`STOWNEST_E2E_API_BASE=http://127.0.0.1:18080`。
- 运行：`cd tests/e2e; node ./node_modules/@playwright/test/cli.js test --grep-invert "Lane D Visual QA"`，并以 `E2E_REQUIRE_BACKEND=1` 运行（不得 SKIP）。
- **证据硬要求**：
  1. 输出必须含 `[backend-contract] OK 后端契约标识齐全且一致`（当前真实仓库为“无 build SHA → SSE connected 契约判别”形态，`support/backend-contract.ts:583`）；
  2. 实跑条数 + 耗时口径：打印 `N passed / M skipped / F failed` 与总耗时；新增 spec 实跑条数单列；不得只写「E2E 全绿」；
  3. Golden job（windows-latest 口径）必须输出 `expectedSnapshots=18` 且 `0 skipped`、`assert:golden-report` 通过；说明 golden 只在 `e2e-visual-golden` job 跑（ubuntu e2e 用 grep-invert 排除）；
  4. 新增/修改用例不能减少既有通过数（与合入前基线逐条对账：当前历史基线为 E2E 75 passed / 15 预期 skip + golden 10 tests / 18 图，以 B3 实测当前 HEAD 为准并记录）。

**D. Android 层 2（模拟器 + debug APK）**
- 复用 `tests/e2e-android` harness；真后端指向宿主机（`10.0.2.2:8080`，需确认 issue #22 debug 混合内容修复已落地；否则按既有 8443 自签反代方案作对照并记录）。
- 新增 `18-space-builder.spec.ts`：E0-B→Step1→Step2→Step3→完成引导；真机 `adb shell input text` 输入房间名；硬件返回键 `adb shell input keyevent 4`（dirty 弹确认 / clean 逐层退）；`wm size 360x640`/`360x800` + 三档 fontScale（100/115/130）截图；3D 手柄/家具拖拽/旋转（CDP pointer 路径）与快照断言；`data-kb="open"` 真实 IME 避让；所有关键操作落 logcat 业务日志与截图。
- 证据：`docs/qa/artifacts/<日期>-<commit>/` 含 report.md、devices.txt、APK.txt、APK.sha256、screens/、logcat 摘要（FATAL = 0、`E chromium:` 仅允许已知良性行并逐条说明）。

### 2.6 CI 覆盖缺口（B3 需提 PO/开发）
- `ci-e2e-security.yml` 的 ubuntu `e2e` 只跑 `tests/e2e`（web）；`tests/e2e-android` 层 2 仍为人工/本地执行，不入 CI（与既有 PKG 一致）。B3 报告需明确标注端侧证据为本地模拟器实跑。
- `ci-mobile.yml` 路径过滤 `apps/mobile/**`；B3 新增 `tests/e2e/specs/10/11/12` 由 `ci-e2e-security.yml` 全量 PR 触发覆盖，无需改 workflow（除非加静态守卫脚本，需同步 `ci-mobile.yml` 调用）。

---

## 3. 独立复验 Go / No-Go 检查表

### Gate 0 · 起跑前置
- [ ] 复验在独立 worktree（基于最新 `origin/master`），不碰 PO 主工作区；`git log --oneline HEAD..origin/master` 为空（避免落后基线假红/假绿）。
- [ ] 后端不是共享 8080 旧 jar：`/actuator/health` UP + `SSE heartbeat configured heartbeat=25000ms`；e2e 日志含 `[backend-contract] OK`。
- [ ] 被测 SHA/分支/PR 链接、执行环境（日期、OS、Node/JDK、AVD 名）写进报告。

### Gate 1 · B1 后端（PR #63，branch `asahouse/space-builder-backend` @ `0bdaecd`）
- [ ] `mvnw -B test` 与 `mvnw -B -pl stownest-api -am verify` 全绿；记录 surefire/failsafe 计数，IT skipped = 0，源码反推 13 类 66 条与 failsafe-summary completed 等值。
- [ ] Q1：新注册账户 → 快照 `rooms=[]`、无家具/无抽屉；`defaultHouseholdId` 与 `households[0]` 仍返回、角色 OWNER；`SpaceBuilderPhaseB1IT` 断言落库表计数为零（不信注释，抽查 SQL/响应）。
- [ ] Q10：V10 迁移（跳过 V9，留给 PKG-06）；`layout_source` 可空默认 MANUAL + CHECK 枚举；缺省写 = MANUAL；显式 ESTIMATED/SCANNED 回读一致；非法值（含空白/小写）400 统一错误信封且零落库；手工 PATCH 未传 → 回 MANUAL；快照历史 NULL 归一 MANUAL；`docs/02/03/04` 与实测零差异。
- [ ] Q13：`wall_cabinet` 缺省 `pos.y = 1.75`（且 `y - h/2 ≥ 0`）、落地家具默认 `y = h/2`；前后端校验一致。
- [ ] 兼容性：dev 种子 household 1001/1002 与演示数据未变（既有 E2E/golden/IT 依赖）；既有客户端不传新字段仍 200；旧库升级路径（已有 rooms/furnitures 行）迁移后 `layout_source` 值符合预期（MANUAL/NULL 归一）。
- [ ] 独立反证/抽查：`SpaceBuilderPhaseB1IT` 未通过改宽松断言/删校验换绿（diff 审阅测试文件）；`AbstractStownestIT` 数据源 URL 修正未削弱原有断言。

### Gate 2 · B2 前端（SpaceBuilder 向导 + 权限收口 + 入口收编 + 示例家）
- [ ] 静态门禁全绿：type-check、vitest（记录新增单测数：engine 22 + store 12）、6+ 个 guard、主 chunk ≤225,280 B（记录实际字节）、prod probes 0 命中。
- [ ] 修复/验证：`data-overlay-task="spaceEdit"` 定义处唯一（当前 2 处 = 违反 AC-ENT-01）；`data-testid="space-edit-sheet"` 高级模式不重复；无第 7 个 overlay 布尔；z 仅 9 token。
- [ ] 权限：OWNER/ADMIN 可编辑；MEMBER/VIEWER 入口不渲染或原生 disabled + aria-disabled + 中文提示（无 OWNER/MEMBER/VIEWER 字面）；直接调写接口仍 403；被降权 ≤3s 退出只读零写请求。
- [ ] 入口/空态：E0-A/B/C 三类空态 CTA 可点且文案含「搭空间」/「新建屋企」；旧静态文案节点 = 0；路径步位 E0-B/A→Step1、E0-C/顶栏→Step2；coach 不自动弹任务层、关闭持久化、空态 CTA 不受影响。
- [ ] Step 1~3 与状态矩阵：按 §2.2 RM/FR/CP/ST 逐条实跑（手柄 4+4 + ≥44dp、相机锁、标尺同帧、边界/非法、缩小阻挡、6 模板单行托盘、碰撞/贴墙/旋转/尺寸、吊柜 1.75、删除确认含件数、均分几何不变式、快捷命名、3D 高亮唯一、完成双 CTA 同帧切层 + 目标格一致）；409/403/401/500/400、离线、返回确认 `[data-unsaved-confirm]`、键盘 `data-kb="open"` + KeyboardBar、2D fallback、忙碌态。
- [ ] UX 红线：运行时 44dp 实测 = 0 违规；360×640/360×800/411×914 × 100/115/130% 六组合无横向溢出、无遮挡、3D 可操作视口 ≥96px；`.text-body` 实测 14/16/18；Pin 规则与 status strip 规则不退化。
- [ ] 既有用例回归：`09` 浮层矩阵/入口契约/A9 例外、`09g B8`（补 advanced 路径）、`08-household-manage`、`05` golden。

### Gate 3 · Web E2E + Golden（PO 规则）
- [ ] e2e（ubuntu 口径，18080 真后端，`E2E_REQUIRE_BACKEND=1`）：`[backend-contract] OK` 在日志；passed/skipped/failed 实数与耗时记录；既有通过数不降；新增 spec 全部通过；无 flaky 重跑掩盖。
- [ ] Golden（windows-latest 口径）：10 tests / 18 expectedSnapshots / 0 skipped；仅 `06-state-empty-room` 两视口变更，其余 16 张 0 像素；三图齐全 + ratio 归因；全量 update 对账 `git status` 只显示 2 张 png；容差 0.015 未改；`assert:golden-report` 通过；若 PO 批新增基线（Step1/2/3）则清单/计数/文档同步且实跑一致。
- [ ] 新增 spec 断言复核：未被 `test.skip`/`fixme`/`test.fail()` 掩盖；mock 与真后端契约字段一致（`layoutSource` 等新增字段）。

### Gate 4 · Android 端侧（层 1 闸门 + 层 2 抽查）
**层 1 闸门（PO 既定口径，逐项亲查不复用开发自报）**：
- [ ] release APK：安装到 AVD `Medium_Phone_API_37.0`；`dumpsys package` 与 `APK.txt` 一致；logcat `FATAL` = 0、`E chromium:` 仅允许良性已知行（`variations_seed_loader.cc`）且逐条说明；清数据重装冷启动 + 抓首屏截图（自抓，不复用对方证据）。
- [ ] 归档完整性审计：`app-release.apk` / `APK.txt` / `APK.sha256`（本地重算一致）/ `report.md` / `screens/` / `devices.txt` 齐全；`*.apk`/`*.keystore`/`*.jks` 未入 git；keystore 无泄漏（`APK.txt` 口令已占位，如含路径记为残余风险）。
- [ ] release 包**无远程调试三证**：`/proc/net/unix` 无 `webview_devtools`；CDP attach 必败；源码 `BuildConfig.DEBUG` 与缺签名 `GradleException` 检查。
- [ ] 签名：`apksigner verify -v`（记录 v2/v3 等结果；v3 缺失按既有 R4 残余不阻断但记录）。

**层 2 抽查（debug APK + CDP + 真后端）**：
- [ ] 通路：debug APK sha256 记录；CDP `connectOverCDP` 取得页面；后端 `10.0.2.2:8080`（#22 修复后明文直连；否则 8443 反代对照并注明）；SSE 连接正常。
- [ ] 搭空间主链路端侧实跑：E0-B（空白屋企）→ Step 1 拖手柄/预设 → Step 2 点模板/直拖/旋转 → Step 3 增格/均分/命名 → 完成引导 → 跳转入库任务层同帧切层；每步回读快照真值与 UI 一致。
- [ ] 端侧交互专项：`adb shell input text` 真机输入房间名/格名（空值与 `0` 天类边界按既有口径）；`adb shell input keyevent 4` 硬件返回 dirty 弹确认 / clean 逐层退 / 不退出 Activity；真实 IME `data-kb="open"` 5-Tab 隐藏 + 48dp sticky 保存条；`wm size 360x640`/`360x800` + fontScale 100/115/130 截图存档（无横向溢出/遮挡）；VIEWER 只读态 44dp/入口/副文。
- [ ] 既有端侧回归：`15-space-edit`（经 `builder-advanced-entry` 进高级编辑后全链通过）、`17-b-group-backkey-guard`、`05-item-a5`、`04-space-a4`、`03-household-a3`（E0-B 空态切换）、`08/11`（VIEWER 空屋企切换）。
- [ ] logcat/截图/报告归档 `docs/qa/artifacts/<日期>-<commit>/`；报告写明测试数据（username / householdId / roomId / itemId）可复现。

### Gate 5 · `v0.2.0-m2.2` 发版前检查项
- [ ] 版本号：`apps/mobile` 版本 `0.2.0-m2.2` + Android `versionCode` 递增（记录，当前 m2.1 versionCode 2）；`package.json`/构建产物/APK `dumpsys` 一致。
- [ ] 发布说明：Q1 行为变更（新注册 = 空白屋企，不再预置主卧/抽屉柜）显式告知；已有用户数据不受影响；示例家入口说明。
- [ ] 数据库：V10 迁移 forward-only 说明 + 备份/回滚演练确认（`docs/ops` 口径，迁移前 `pg_dump`）；V9 留给 PKG-06 未被占用。
- [ ] 签名 release APK 已在模拟器冷启动验证并归档（sha256、签名、无 webview 调试），归档路径写入发布检查单。
- [ ] 发布门禁全绿：server unit/IT、mobile type-check/test/guards/build/主包体、web e2e（`[backend-contract] OK`）、golden win32（18/18 或 PO 批准的新清单）、`sse-long-silence` 手动 workflow 若被本次改动触及需提供 run 链接（否则记录未触及理由）。
- [ ] 契约文档同步：`docs/02-spatial-schema.md`、`docs/03-database-and-rbac.md`、`docs/04-api-contract.md` 与实测一致（V10、layoutSource 枚举/缺省/400、注册响应与空屋企语义）。
- [ ] 无新增第三方 AR SDK/域名、无 `.glb`、`NoToneMapping + SRGBColorSpace` 渲染基线未变；残余 P2/P3 缺陷清单 + PO 签字。

### Go / No-Go 判据
- **No-Go**：任一 P0/P1 未闭环且无 PO 书面接受；golden 被放宽容差/删校验换绿；e2e 缺 `[backend-contract] OK` 或实跑计数不降反降；IT 有 skipped；release APK 带远程调试；数据迁移破坏既有演示数据/不可回滚；44dp/3 档字号/360dp 出现系统性违规。
- **Go（可带残余）**：全部阻断项通过；残余 P2/P3 有 issue/跟踪项且经 PO 确认不阻断，报告中逐条列明含实测证据与复现步骤。

---

## 4. 风险与待确认点

| 编号 | 风险 / 待确认 | 影响 | 建议 / 需谁确认 |
| --- | --- | --- | --- |
| R1 | **B2 改了 2 张冻结 golden 基线（06）但证据目录只有 3 图，无 ratio 归因文字**；且 `docs/qa/artifacts/...` 为未提交新目录 | 不符合 PO「三图 + ratio 归因 + 全量 update 对账」证据格式 | B3 独立重跑 win32 golden 全量对账并补 ratio/像素数/区域归因报告；确认仅 06 变、其余 16 张 0 像素 |
| R2 | **`data-overlay-task="spaceEdit"` 源码出现 2 处**（`SpaceBuilderSheet.vue:692` + `SpaceEditSheet.vue:188` 内嵌未去属性），且高级模式 `data-testid="space-edit-sheet"` 重复（`SpaceBuilderSheet.vue:701` + `SpaceEditSheet.vue:198`） | 违反 AC-ENT-01「定义处数 = 1」；Playwright strict mode 可能命中 2 节点；09 浮层矩阵计数风险 | B2 修：内嵌 `SpaceEditSheet` 时去掉 `data-overlay-task`/重复 testid；B3 静态守卫 + Playwright 断言双查 |
| R3 | **既有端侧 `15-space-edit.spec.ts` 依赖旧 `SpaceEditSheet` 选择器**（tab-furniture/compartments 等），B2 默认入口变向导 | 若不适配，整条 PKG-03 端侧回归会红或覆盖丢失 | B3 先点 `builder-advanced-entry` 再走原断言（或按 PO 口径改写）；同时补 `09g B8` 高级路径 44dp 扫描（原 29 处覆盖不能丢） |
| R4 | **B1 Q1 改动后 e2e-android 多处注释/数量假设依赖「主卧 + 起始抽屉」**（04:57 余量从 1 缩到 0；05:36；08/11 注释；15 顺序） | 主要是注释失真 + 04 计数贴边；若夹具变化会假红 | B3 最小适配（注释 + 显式房间断言 + 日志），断言只加不减 |
| R5 | **B2 新 spec `10-space-builder.spec.ts` 仅 4 条、固定 412×915 单视口、全 mock**，与 53 AC 差距大 | 大量 AC（E0-A、RM 手势、FR 旋转/尺寸/删除、CP 增删均分/高亮、ST 状态矩阵、UX 6 组合、SC 契约）无自动化证据 | B3 按 §2.2 补 `11/12/13` 系列 + 端侧 `18`；mock 之外用真后端补契约（layoutSource 等） |
| R6 | **WebGL 2D 降级是否真能完成三步**：`SpaceCanvas.vue:673-674` 目前仅见 `space-builder-2d-fallback` 容器元素，未见 2D 表单实现（只读初查）；`SpaceBuilderSheet` 可能仍依赖 3D 手柄 | AC-ST-08「降级下三步完成率 100%」可能无法通过 | B3 实测禁用 WebGL；若缺失记 P1 并报 PO/开发 |
| R7 | **「示例家」（`loadDemoHousehold`，`useSpaceStore.ts:2976-3161`，`SpaceCanvas.vue:765-770`）不在 PRD 53 AC 内** | 验收口径空白：只读查实现含「仅空白屋企可用/幂等/OWNER-ADMIN/≤6 次写」，但房间/家具/格数量、命名、离线与失败回滚无冻结判据 | 请 PO 补口径（示例家内容清单/写请求上限/离线策略），B3 按口径测试 |
| R8 | **键盘/IME 契约**：B2 通过 `editSession`（`SpaceBuilderSheet.vue:559-588`）复用全局 KeyboardBar，字段标签「保存房间名/保存房间尺寸/保存收纳格名称」；PRD ST-06 示例含「家具名」但向导未见家具重命名字段 | 需确认本期是否要求家具改名及保存条文案全覆盖；标签正则 `/保存(房间名\|房间尺寸\|家具名\|收纳格名)/` 可匹配现有三类 | B3 用 360×640@130% + `setKeyboard(280)` 实测 rect/文案；「家具名」范围请 PO/需求确认 |
| R9 | **layoutSource AC-SC-02 UI 徽标**：B2 已放 `builder-room-layout-source`/`builder-furniture-layout-source` 等，但快照回读、历史 NULL→MANUAL、手动改几何回 MANUAL 需前后端联调证 | 仅单测/IT 各自覆盖，缺端到端一致性 | B3 真后端建房间/家具显式传 ESTIMATED/SCANNED → 快照回读 + UI 徽标文本核对；手工改尺寸后变 MANUAL |
| R10 | **AC-SC-03/04/05（M3/M4 接缝）本期范围**：PRD 写明 M3/M4 接入时全量验；本期仅能验映射纯函数/字段契约/无第三方 AR 依赖 | 若 PO 要求本期验「覆盖确认层」等 UI，将超出当前 B2 实现（无该 UI） | 请 PO 确认 M2.2 的 SC 验收边界（建议：SC-01/02/05 本期，SC-03/04 仅契约 + 缺口记录） |
| R11 | **Android 层 2 明文后端依赖 issue #22（debug 混合内容放行）**；若未落地需退回 8443 自签反代 | 影响层 2 验收路径与「真后端 8080 直跑」判据 | B3 起跑前核对 #22 状态；报告注明实际链路 |
| R12 | **e2e-android 误点/环境陷阱复现**：共享 8080 旧 jar、`STOWNEST_LOGIN_IP_LIMIT=400` 未设、Windows 下 Playwright 调用方式/平台 golden 口径 | 假红/假绿历史已多次发生 | 按 README 三判据起 18080；e2e 只用 `node ./node_modules/@playwright/test/cli.js`；报告记录 env 与 run/commit |
| R13 | **端侧 spec 16/17 等既有层 2 是否受 B2 空态影响未全量实跑**（本准备只读静态扫描） | 可能新增失败点 | B3 全量回归层 2（或至少 02/03/04/05/08/10/11/14/15/17）并记录 |

---

## 5. 交付与进度

- 本文件：`C:\Users\Benjamin\.orca\bots\3d-4\memory\space-builder-test-plan-2026-12-15.md`
- 心跳日志：`C:\Users\Benjamin\.orca\bots\3d-4\memory\progress-space-builder-test.log`
- 本次只读：未修改 `C:\Users\Benjamin\orca\projects\StowNest` 或 B2 worktree 任何文件；扫描基线 `71ed243`、B1 `0bdaecd`、B2 工作区只读 diff。
