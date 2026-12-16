# 「搭空间」Phase B 开发线只读准备：B4 版本递增 + 实现预审清单

- **作者**：StowNest-资深软件开发工程师（3d-6）
- **日期**：2026-12-15（评审快照 18:31 -08:00）
- **性质**：只读准备（未改代码、未写主工作区、未动任何 PR/分支）
- **依据**：
  - PRD：`C:\Users\Benjamin\.orca\bots\3d-2\memory\space-builder-prd-2026-12-15.md`
  - 美术交互规范：`C:\Users\Benjamin\.orca\bots\3d-5\memory\space-builder-interaction-spec-2026-12-15.md`
  - 可用性红线：`C:\Users\Benjamin\.orca\bots\3d-5\memory\issue41-usability-spec.md`
  - 发版硬规：`C:\Users\Benjamin\.orca\bots\3d\memory\release-apk-policy-2026-12-12.md`
  - 架构评审（已出，18:28）：`C:\Users\Benjamin\.orca\bots\3d-3\memory\arch-review-space-builder-2026-12-15.md`
  - B1：PR #63（`asahouse/StowNest`，head `0bdaecdb`，base `master 71ed243`）
  - B2：worktree `C:\Users\Benjamin\orca\workspaces\StowNest\space-builder-frontend`（分支 `asahouse/space-builder-frontend`，HEAD `71ed243` + 未提交工作区改动）
- **重要说明**：B2 worker 仍在活跃改文件（评审期间 18:26→18:31 已多次变更：`SpaceEditSheet` testid 已改为 `space-builder-advanced-panel`、架构师 3 条 must-fix 已在工作区出现修复）。下文行号与状态以 18:31 快照为准，派单时需按最新 worktree 复核。

---

## 0. 最高优先结论（给 PM/架构师/PO 先看的 8 条）

1. **合入顺序风险（P0）**：B1 PR #63 单独合入会把真实新注册账号变成「空屋企」，而当前 `master` 前端 `activeRoom` 在 0 房间时返回 `undefined`（`SpaceCanvas.vue:392`、`BottomSheetPanel.vue:165/524` 直接读 `.furnitures`/`.id`），会白屏/抛错。**必须先合 B2（或 B1+B2 同窗口落地）**，或 B1 附带最小前端空值保护；B1 的 e2e 未真正提交注册所以 CI 查不出。
2. **Flyway V10 跳号（P0 部署风险）**：V10 先被应用后，按 PO 约定将来再加入 `V9` 时，当前 `application*.yml` 未设 `out-of-order: true`（默认 false），dev/staging/prod 启动会因「resolved migration not applied」失败。需架构师/PO 在 B4 前定：开 out-of-order 或调整编号策略（并同步 B1 IT 的 `doesNotContain("9")` 断言）。
3. **`POST /furnitures` 的 `rotationY` 契约不一致（P0）**：B2 前端固定发送 `rotationY`（`useSpaceStore.ts:2133`、`apiClient.ts:184`），B1 后端 `CreateFurnitureRequest` 无此字段（PR #63 只 `pos/size/layoutSource`，服务层写死 0）。Jackson 静默忽略 → 拥挤房间 `findPlacementForTemplate` 选到 90/180/270 时落库仍为 0，刷新后与前端预期不一致，可能越界/重叠。建议 B1 修订补可选 `rotationY ∈ {0,90,180,270}`，或在 B4 修复。
4. **收纳格上移/下移方向反了（P0 功能 bug，B2）**：`SpaceBuilderSheet.vue:1411/1421` 上移传 `-1`、下移传 `+1`；而 `useSpaceStore.ts:2813-2830` 的内部排序是按 y 升序（底部为 index 0），`target = idx + direction` → 上移实际下移。另 UI 的 `orderedCompartments` 是 y 降序（顶部 index 0），两套索引方向相反。
5. **E0-A/E0-B 假房间渲染（P1）**：`useSpaceStore.ts:446-459` 用 5.0×4.5 的 `EMPTY_ROOM` 兜底，`SpaceCanvas.vue:483` 无条件喂给引擎；`SpaceViewportEngine.buildRoom` 不看 `room.id` 是否为空就建地板/墙/地毯/标线 → 空屋企/无屋企在空态卡背后仍渲染一整间 5×4.5 房间，违背 PRD §2.1 E0-A/E0-B 视觉（点阵/虚线网格）。应让引擎在 `rooms.length === 0 && 非 Step 1 预览` 时不建房间。
6. **新建屋企后未重挂 SSE（P1，B2）**：`createHousehold`（`useSpaceStore.ts:2911-2975`）成功并切到新 `activeHouseholdId` 后没有 `attachSse(newId)`（对照 `switchHousehold` 在 `:1189` 有调用）→ 新家收不到成员/角色/快照事件，AC-ENT-07「编辑中被降权 ≤3s」在新家不成立。附带建议成功后刷新 `households` 摘要列表。
7. **Step 1 对已有房间「未修改也会 PATCH」+ 语义冲突（P1）**：`SpaceBuilderSheet.vue:596 commitFocusedField('roomSize')` 在 blur 后无条件 `commitRoomDraft()`；`commitRoomDraft`（`:2496`）existing 分支无变更判断直接 PATCH；后端 B1 `PATCH` 未带 `layoutSource` 一律重置 `MANUAL`。后果：只聚焦后失焦/只改名/直接点「下一步」都发写请求并把 `ESTIMATED/SCANNED` 洗成 `MANUAL`。PRD §9.3 的语义是「手动改**几何**才变 MANUAL」；需前端跳过无变更提交，并和架构师确认「仅改名保留来源」由后端还是调用方显式透传（架构评审 §六已列为待确认）。
8. **家具尺寸微调（P1，AC-FR-06）**：`onFurnitureSizeInput`（`SpaceBuilderSheet.vue:389-405`）每次 `@input` 就写库（非 0.05 步进提交、输入中途多个 PATCH/被 busy 吞掉丢键入）；`builderResizeFurniture`（`useSpaceStore.ts:2668-2686`）只校验范围 [0.1,12] 不校验 0.05 整数倍；`checkFurniturePlacement`/`resolveFurnitureCandidate`（`spaceBuilder.ts:308/403`）只校验 XZ 边界与重叠，未校验吊柜 `y - h/2 ≥ 0`（把吊柜高改成 >3.5 也通过）。

---

## 1. B4 版本号递增 PR 清单

### 1.1 目标值

- `versionCode`: `2` → **`3`**（严格单调递增，`v0.2.0-m2.2`）
- `versionName`: `"0.2.0-m2.1"` → **`"0.2.0-m2.2"`**
- `apps/mobile/package.json` `version`: `"0.2.0-m2.1"` → **`"0.2.0-m2.2"`**
- Git Tag（由 PO 打）：`v0.2.0-m2.2`，与 versionName 对应。

### 1.2 需要改的文件（对照 m2.1 提交 `54d3864`，共 2 个文件）

| 文件 | 当前值（最新基线） | 目标值 | 核对点 |
| :--- | :--- | :--- | :--- |
| `apps/mobile/android/app/build.gradle` | L65 `versionCode 2`；L66 `versionName "0.2.0-m2.1"` | `versionCode 3` / `versionName "0.2.0-m2.2"` | 只改 `defaultConfig` 两行；**不要**动 `capacitor-cordova-android-plugins/build.gradle`（插件模板自有 1/1.0）、不要动 `signingConfigs/buildTypes/minSdk/targetSdk`、不要动 `applicationId` |
| `apps/mobile/package.json` | L3 `"version": "0.2.0-m2.1"` | `"0.2.0-m2.2"` | 保持 `private: true`；不改依赖版本 |

**确认不需要改的文件/位置**（本轮只读检索结果）：

- `apps/mobile/pnpm-lock.yaml` 无 root 包 version 字段（无需 lock 变更；若 CI `--frozen-lockfile` 通过即可）。
- `apps/mobile/android/app/src/main/res/values/strings.xml` 仅 `app_name`，无版本字符串。
- `apps/mobile/android/app/build/...`、`docs/qa/08~12*.md`、`docs/qa/artifacts/*` 是历史构建/历史报告产物（旧 `0.1.0/1`），**不得**为凑版本号去改。
- 现无任何单测/守卫/脚本断言 `versionCode/versionName/0.2.0-m2.1`（已全仓 grep 排除 node_modules/dist）。
- 建议顺手（PR 描述里列出即可，不入代码）：`git tag`/GitHub Release 由 PO 执行，版本说明按 5 段式。

### 1.3 B4 分支与 PR 纪律

- 基线与工作区：等 B1/B2/B3 合入后基于最新 `master` 开 `new-child` worktree（分支建议 `asahouse/release-v0.2.0-m2.2-version-bump`，沿用 m2.1 命名习惯）。
- Commit 仅 1 个：`chore(release): bump mobile version to 0.2.0-m2.2 (versionCode 3)`；`node scripts/ci/guard-commit-markers.mjs` 0 命中；不 push、不直改 master；PR 只含上述 2 文件。
- PR 描述必须写：对应基线 `master` SHA、`versionCode 2→3`、`versionName 0.2.0-m2.1→0.2.0-m2.2`、验证命令清单及结果；不含 worker/dispatch/session ID（release notes 同样）。
- 提交前在 `apps/mobile` 复跑 CI 同口径：
  - `pnpm type-check`
  - `pnpm test`
  - `pnpm guard:icon-keys` / `guard:z-index` / `guard:text-tokens` / `guard:text-token-ancestors` / `guard:touch-targets`
  - `pnpm build`（并核对主 chunk ≤ `225,280 B` 门禁；架构师 18:28 实测 B2 主 chunk `203.68 kB`，余量约 21.6 KB）
  - `pnpm guard:prod-probes`（在 build 之后按 CI 顺序）
  - Gradle 侧不需要签名即可验证版本：`apps/mobile/android/gradlew.bat :app:processDebugManifest` 或 `:app:processReleaseManifest` 失败但 manifest 任务不触发 release packaging 时可跑；最终以签名 release 包 `aapt dump badging`/`dumpsys package` 核对（见 1.4）。

### 1.4 发版前置（按 `release-apk-policy-2026-12-12.md`；打包/发布由 PM 组织、PO 执行 Tag/Release）

1. **正式签名四件套**（缺任一项 Gradle 显式 `GradleException`，不回落 debug key）：
   - `STOWNEST_KEYSTORE_FILE` / `STOWNEST_KEYSTORE_PASSWORD` / `STOWNEST_KEYSTORE_ALIAS` / `STOWNEST_KEYSTORE_ALIAS_PASSWORD`，经环境变量或 `~/.gradle/gradle.properties` 提供；口令/keystore 不入库。
   - 必须与 `v0.2.0-m2.1`（及首个阶段包）同一套正式 key，保证同签名覆盖安装升级。
2. **构建入口**：`cd apps/mobile && pnpm android:assemble:release`（`scripts/android-build.mjs`：vite `android-release` → `cap sync` → 断言 `capacitor.config.json` 混合内容策略 release 为空、debug 才注入 → gradlew）。产物 `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`。
3. **层 1 端侧闸门（发布前全部实测通过，证据归档 `docs/qa/artifacts/<date-sha>/`）**：
   - `apksigner verify --verbose --print-certs app-release.apk` 通过，证书指纹与 m2.1 一致（`build-tools 36.0.0` 的 `apksigner`）；
   - release 关闭 WebView 远程调试（`BuildConfig.DEBUG=false`，无 `webview_devtools_remote` socket）且禁止明文混合内容（`assertMixedContentPolicy`）；
   - Android 10（API 29）+ 模拟器冷启动正常（FATAL=0、首帧渲染；`E chromium` 也要如实计数，按 QA 08 报告 R2 收严口径）；
   - 同签名覆盖安装：保留 m2.1 安装 → 安装 m2.2 release → `versionCode=3 / versionName=0.2.0-m2.2`、数据不丢、可启动。
4. **产物与安全红线**：附附件白名单仅 `StowNest-v0.2.0-m2.2-android-release.apk`（建议命名）+ `SHA256SUMS.txt`；严禁 debug APK、keystore、口令、测试账号密码、API key、本机绝对路径。
5. **中文 Release Notes 5 段式**（①版本定位/适用范围/基线 SHA ②新增功能 ③体验优化与修复 ④已知限制 ⑤安装与校验含完整 SHA-256 与 Compare 链接），禁止出现 worker/dispatch/session ID。
6. **分工**：PM 组织版本号 PR、打包、层 1 证据、SHA256SUMS、Release Notes 草稿并交 PO 审定；PO 执行 GitHub Tag `v0.2.0-m2.2` 与 `gh release create`（Pre-release）。**视觉基冻结红线**：版本号 PR 不得改任何 `apps/mobile` 渲染/逻辑代码。

---

## 2. 对 B1 PR #63（后端）的只读实现预审

PR #63 `feat(space): register empty household + layoutSource`（head `0bdaecd`，18 文件 +868/-102；CI：Unit/IT/security/e2e-visual-golden 已 pass，`e2e` 18:31 仍 pending）。

### 2.1 合规与已验证亮点（架构师报告一致）

- **Q1 注册空屋企**：`AuthDomainService.register` 构造器已移除 Room/Furniture/Compartment Mapper，物理上无法写三表；仍返回 `defaultHouseholdId` + `households[0].role=OWNER`；`db/devdata/V2__seed_demo_data.sql` 未动；`AuthDomainServiceTest` 结构自证 + `SpaceBuilderPhaseB1IT` 真库计数（0/0/0、快照 rooms/items 空、members 1）完整。
- **Q10 V10 迁移**：`V10__space_layout_source.sql` 仅加法可空列 + `DEFAULT 'MANUAL'` + `CHECK (layout_source IS NULL OR ... IN 3 枚举)` + `WHERE layout_source IS NULL` 回填；`IF NOT EXISTS` + `pg_constraint` 幂等；未碰 V1/V3~V8、未碰 items/compartments；IT 覆盖列默认、NULL 合法、非法枚举被 DB 拒、二次 Flyway migrate 0 迁移。
- **写接口/回读**：`resolveLayoutSource` 在落库前校验（非法/空白/大小写不符 400 `BAD_REQUEST`，统一信封，不半写入）；快照 `readLayoutSource` 把 NULL 归一 `MANUAL`；`SpaceController` 四个写端点均透传；`wall_cabinet` 缺省 `[0.0,1.75,-1.5]`，通用向量校验允许 y=1.75（|分量|≤12）。
- 文档 `docs/02/03/04` 契约同步完整（含 V9 保留说明与 §4.1）。

### 2.2 B1 问题/风险与建议（不改代码，供 PO/架构师/PM 决定归属）

| # | 级别 | 位置 | 问题 | 建议 |
| :--- | :--- | :--- | :--- | :--- |
| B1-1 | **P0 部署** | `V10__space_layout_source.sql` + `apps/server/stownest-api/src/main/resources/application*.yml`（`flyway` 仅 `locations`，无 `out-of-order`） | 本次先应用 V10，将来 PKG-06 按约定补 V9 时 Flyway 默认 out-of-order=false 会拒绝启动（历史库已应用 V10）。IT 还硬断言 `doesNotContain("9","11")`。 | 架构师/PO 决策：a) dev/staging/prod 明确配置 `spring.flyway.out-of-order: true`（或 b) 改编号策略并在文档统一）；同步更新 IT 断言与 `docs/03 §3.2`。建议 B4 或迁移治理 PR 落地，避免 PKG-06 卡死。 |
| B1-2 | **P0 契约** | `SpaceController.CreateFurnitureRequest`（PR diff L84-92）vs B2 `apiClient.ts:184` / `useSpaceStore.ts:2133` | 前后端 `POST /furnitures` 字段不一致：前端发 `rotationY`，后端无此字段且服务层固定 `rotationY=0`。前端模板落位在拥挤房间会选 90/180/270，落库后旋转丢失，footprint 与 pos 不匹配 → 刷新后可能越界/重叠。 | 推荐 B1 follow-up（或 B4）在后端补可选 `rotationY` 并按 `{0,90,180,270}` 校验写入；若 B1 不合入前修，则前端 B2 必须改成「POST 后立即 PATCH rotationY」或只允许 rotation 0 落位（会多一次写请求，不推荐）。需架构师/PM 定归属。 |
| B1-3 | P1 语义 | `SpaceDomainService.updateRoom/updateFurniture`（PR diff L960/L982） | PATCH 未传 `layoutSource` 一律重置 `MANUAL`；与 PRD §9.3「手动改**几何**才变 MANUAL」存在解释差；只改名/只旋转 90° 也会洗掉 `ESTIMATED/SCANNED`；当前 B2 又在无变更时发 PATCH（见 B2-5），放大为额外写请求。 | 架构师 §六已列为待确认。建议：后端按「本次 PATCH 是否包含几何字段」决定是否重置，或前端仅几何变更 PATCH 且改名时显式透传原 `layoutSource`。M2.2 全 MANUAL 无用户可见影响，但 M3/M4 前必须定。 |
| B1-4 | P2 | `SpaceDomainService.createFurnitureWithVersion` | 未传 `size` 时 `wall_cabinet` 仍回退 `drawer_unit` 尺寸 `[1.4,1.3,0.72]`（架构师 nice-to-have #1）；前端始终传 size，实际无影响。 | 顺手补模板默认 size 映射（`[2.30,0.88,0.55]`）。 |
| B1-5 | P1 合入顺序 | `AuthDomainService.register` + 当前 `master` 前端 | 见 §0.1：B1 单独合入后新注册真实用户 0 房间，旧前端 `activeRoom` 为 `undefined` 会崩（`SpaceCanvas.vue:392` 等）。CI 未真正注册（07 spec 只校验表单）所以不红。 | **合入顺序**：B2 先合，或 B1+B2 同窗口合并；B1 不合入前不改 `apps/mobile` 的约束下，建议 PM 明确「B1 等 B2 PR 可合一起放行」。 |
| B1-6 | 观察 | `SpaceBuilderPhaseB1IT` | IT 直接改 `AbstractStownestIT` datasource 加 `stringtype=unspecified`，使 HTTP 写 jsonb 列 IT 真正覆盖（正向改进）；注意与 dev/prod JDBC URL 参数一致性保持。 | 无需改；合入后关注 `e2e` 最终结果（18:31 pending）。 |

---

## 3. 对 B2 分支（前端未提交工作区）的只读实现预审

快照：`asahouse/space-builder-frontend` @ `71ed243` + 未提交改动（18:31）。核心合规项（架构师已核）：`overlayTask === 'spaceEdit'` 单实例（`data-overlay-task="spaceEdit"` 全仓仅 1 处，`SpaceBuilderSheet.vue:693`）、不新增第 7 层/散装布尔；`SpaceEditSheet` 以 `embedded` 二级页收编（embedded 时 testid 改 `space-builder-advanced-panel`，已无重复 `space-edit-sheet`）；主 chunk 实测 203.68 kB < 225,280 B；`SpaceBuilderSheet` 异步分包；44dp/字号/z-index 守卫已通过；3D 手柄锁相机与解锁正常；收纳格均分不变式单测锁定。

### 3.1 架构评审 must-fix（3 条）现状

| 架构师 must-fix | 18:31 工作区状态 | 备注 |
| :--- | :--- | :--- |
| 1. 家具拖拽被 pinch/pointercancel 中断时 `dragGhost` 残留 | **已见修复**：`SpaceViewportEngine.ts:103/1177-1185` 新增 `onFurnitureDragCancel`，`SpaceCanvas.vue:540` 清 `dragGhost` | 需补/核对 `SpaceViewportEngine.spec.ts` 断言；等架构师复核 |
| 2. 收起条「完成」绕过未保存确认 + 「90° 旋转」缺 disabled | **已见修复**：`SpaceBuilderSheet.vue:1602-1606` 补 `writesBlocked` disabled/aria；`:1620-1622` `space-edit-done` 改 `onCloseClick` | `onCloseClick` 在 dirty 时走 `requestBuilderExit` 弹确认；需单测覆盖 |
| 3. 一键示例家中途失败缺已建空房回滚 | **已见修复**：`useSpaceStore.ts:2979` 起跟踪 `createdDemoRoomId/demoHouseholdId`，catch 里 `apiClient.deleteRoom(...)` best-effort 后刷新 | 需确认「创建房间后、家具前失败」与「items 阶段失败」都会删房（删房级联清家具/抽屉/物品，覆盖） |

### 3.2 新发现的潜在 bug / 契约不一致 / 冲突点（按优先级）

| # | 级别 | 位置（18:31 快照） | 问题与影响 | 建议修复 |
| :--- | :--- | :--- | :--- | :--- |
| B2-1 | **P0 契约** | `useSpaceStore.ts:2133/2157`、`apiClient.ts:184` vs B1 `CreateFurnitureRequest` | 见 B1-2：前端 POST 家具带 `rotationY`，后端忽略。 | 后端补字段（首选）或前端降级为 POST+PATCH；契约测试锁字段。 |
| B2-2 | **P0 功能** | `SpaceBuilderSheet.vue:1411/1421` 与 `useSpaceStore.ts:2813-2830` | 收纳格上移/下移方向反转：Sheet 的 `orderedCompartments` 为 y 降序（顶部 index 0），但 store `ordered` 按 y 升序计算 `target=idx+direction`；「上移」会移到更低槽位。 | 统一方向：store 侧 `direction` 语义改为 +1=向上（或用降序数组算 target），并补单测断言交换后 y 大小关系与 `reorderCompartments` 顺序。 |
| B2-3 | **P1 视觉/AC** | `useSpaceStore.ts:446-459`、`SpaceCanvas.vue:483`、`SpaceViewportEngine.ts:575` | 空屋企/无屋企时 `EMPTY_ROOM`(5×4.5) 仍被引擎渲染成整间房（地板/墙/地毯/尺寸线），与 E0-A/E0-B「点阵画布/虚线网格」不符；且 `openSpaceEditor` 的 `if (!activeRoom.value) return` 变死分支。 | 引擎/Canvas 增加 `hasRoom` 判断：`rooms.length===0 && !spaceBuilderPreviewRoom` 时不 `buildRoom`（清空 roomGroup）；或 `EMPTY_ROOM` 不作为渲染输入，仅作类型兜底。补 E2E 断言 E0-A/E0-B 无房间几何/无 dimension 线。 |
| B2-4 | **P1 实时性** | `useSpaceStore.ts:2911-2975`（`createHousehold`） | 成功后未 `attachSse(newId)`；SSE 仍挂旧/0 household，新家收不到 `space-changed`/成员角色事件；E0-A 建家后被降权/被邀请事件失效（AC-ENT-07）。 | 成功后 `attachSse(newId)`（在线模式）；同时更新 `households` 摘要或重新 `listHouseholds` 并归一；补 store 单测。 |
| B2-5 | **P1 写请求/来源语义** | `SpaceBuilderSheet.vue:596-625`（`commitFocusedField('roomSize')`）、`useSpaceStore.ts:2496`（`commitRoomDraft`） | 已有房间：`@change` blur 无条件 `commitRoomDraft`；`commitRoomDraft` 不比较草稿与原值直接 PATCH。点 `-/+` 步进、点「下一步」也会对未改房间发 PATCH；每次 PATCH 后端重置 `layoutSource=MANUAL`（只改名/未改也洗来源）。 | 前端记录基线并在无变化时不提交（`updateRoomDraft` 返回 changed 或比较 `draft` 与 `activeHousehold` 当前值），改名不等于几何变更；`builderGoNext` 对已有房且未改直接进 Step 2 不发请求。联动 B1-3。 |
| B2-6 | **P1 AC-FR-06** | `SpaceBuilderSheet.vue:373-405`（`applyFurnitureSize`/`onFurnitureSizeInput`）、`useSpaceStore.ts:2668-2686`（`builderResizeFurniture`）、`spaceBuilder.ts:308/403` | ① `@input` 每击键触发一次 PATCH（无 0.05 步进校验、中途值被 busy 吞掉、非 0.05 整数倍也会落库）；② 未校验吊柜 `pos.y - size[1]/2 >= 0`（only XZ bounds），把 wall_cabinet 高度拉到 >3.5m 仍判合法；③ 家具尺寸变更后未做 floor y 重算的 wall_cabinet 特判。 | 输入改为 `@change`/失焦或显式保存提交；统一 `isFurnitureSizeOnGrid`（0.05 整数倍）+ 吊柜 `y - h/2 ≥ 0` 校验；补单测（AC-FR-06）。 |
| B2-7 | P1 AC-ST-05 | `SpaceBuilderSheet.vue:565-590`（`beginFieldSession` dirty 只读 `spaceBuilderDirty`）、`backGuard.ts:56-66`、`App.vue:57-60` | `spaceBuilderDirty` 仅在 Step 1 房间草稿变化时置 true；Step 2 尺寸输入、Step 3 收纳格改名草稿（`compNameDrafts`）未提交时不 dirty。Android 返回键：`resolveTopLayer` 先看 `activeEditSession.dirty()`（false）→ 直接走 builder 退层，跳过字段取消，未提交名称静默丢弃；Escape 则先走 `requestCloseActiveEditSession` 取消字段，两条路径不一致。 | 将字段级未提交（房间名/尺寸、家具尺寸、收纳格名）纳入 dirty/getter（如 `hasBuilderFieldDraft()`），或 backGuard 在 `spaceEdit` 且有活跃 builder 字段会话时优先 `requestCloseActiveEditSession`；补返回键/ST-05 单测。 |
| B2-8 | P2 一致性 | `SpaceBuilderSheet.vue:1140-1200`（完成摘要 `builder-complete-card`）、`:1350-1370` 区域 | 完成摘要未展示 `layoutSource` 徽标（PRD §9.3「完成摘要同样展示」）；Step 3 无「0 收纳格（E0-D）」空态说明/CTA（PRD §2.1 E0-D 要求「这件家具还没有收纳格」+「加一格抽屉/隔层」，现仅通用列表 + 按钮）。 | 补齐完成摘要来源徽标与 E0-D 空态文案（不阻断主链路，属 AC/PRD 对齐项）。 |
| B2-9 | P2 权限/离线 | `SpaceEditSheet.vue`(embedded 二级页)、`SpaceBuilderSheet.vue:1602-1623` 收起条 | 二级页（高级编辑）内部写按钮未统一绑定 `writesBlocked`（离线/403 主要靠 `guardSpaceWrite` toast 拦截，非原生 disabled），AC-ST-01/02「builder 写控件原生 disabled」在二级页可能被静态/端侧扫描判违反；`loadDemoHousehold` 未走 `withSpaceWrite`，403 不会设 `spaceBuilderForbidden`（只在 catch toast+refresh）。 | 进阶页关键写按钮补 disabled 绑定（或显式在 embedded 时用 `store.spaceBuilderWritesBlocked`）；示例家 4 个写请求统一包进 `withSpaceWrite`（或至少 403 时设 forbidden 并禁用按钮）。 |
| B2-10 | P2 局部状态 | `SpaceBuilderSheet.vue:494-520`（`compNameDrafts` watch）、`:620-640`（discardSeq 清空） | `watch(orderedCompartments)` 只补缺失 key；discard 清空 drafts 后若列表未变不会回填，输入框回退到 `comp.name`（可用但 drafts 与显示不同步）；`requestBuilderExit` 在 dirty 时「放弃」经 `discardBuilderDraft` 直接 `closeSpaceEditor()`（PRD ST-05 写「回上一合法状态」）。 | discard 时同步重新填充 `compNameDrafts`；确认「放弃」是否应关闭整层还是退到上一步（按 PRD 字面宜回上一合法状态，但关闭也可解释，提交 PM/PO 口径）。 |
| B2-11 | 回归风险 | 既有单测/E2E/golden | ① `canEditSpace` 口径收严为 OWNER/ADMIN：既有 `useSpaceStore.spaceEdit.spec.ts` 只测 VIEWER 所以不炸，但任何隐含 MEMBER 可写的 E2E/文档需复核；② `deleteCompartment` 新增「至少保留 1 格」限制；③ 空态/顶栏文案、`BottomSheetPanel` 空房结构改动 → 05 golden 已改 06-state-empty-room 两张，其余状态需重新跑 golden 核对；④ 10-space-builder 新 spec 仅打桩 route，需与真实后端契约（rotationY/layoutSource/空屋企）联调一次。 | B2 PR 前必须跑齐：`pnpm type-check`、`pnpm test`、5 个 guard、`pnpm build` + `guard:prod-probes`、Playwright e2e（含 05 golden、09 浮层矩阵、10 新 spec）；建议补一条真实后端注册空屋企→登录→E0-B→建房的联调/IT 证据。 |
| B2-12 | 观察 | `SpaceCanvas.vue:95-155`（手柄拖拽） | 架构师 nice-to-have #3：window 监听未在 `onUnmounted` 卸载、未按 `pointerId` 隔离多指；另外 Step 1 已改为 `editMode` 排除（nice #4 后半点已修）。 | 记录 `activeHandlePointerId` 并 `onUnmounted` 兜底释放监听与 `setCameraLocked(false)`；补引擎/组件单测。 |

---

## 4. 预计架构评审 must-fix 落地计划（按模块/文件）

> 执行纪律：正式 B4 派单待 B1/B2 合入后下发；一律 `new-child` worktree、不直改 master、不 push；收工清理残留 vite/java 进程。若架构师/PM 允许 B2 在 PR 前继续吸收 must-fix，则 M1~M3 属 B2 worker，M4/B4 属我；否则 following 在 B4 按模块落地。

### M1 · 3D 交互与引擎（`apps/mobile/src/engine/SpaceViewportEngine.ts`、`apps/mobile/src/components/SpaceCanvas.vue`）

- [已完成待复核] `onFurnitureDragCancel` 回调 + `SpaceCanvas` 清 `dragGhost`；`forceRebuild()` 回弹；`cancelFurnitureDrag` 触发回调。
- [B4/B2] 手柄拖拽：`activeHandlePointerId` 隔离、`onUnmounted` 释放 window 监听与相机锁；`editMode` Step 1 排除（已见修复）。
- [B4] E0-A/E0-B 场景：`syncEngine`/`buildRoom` 在 `activeHousehold.rooms.length === 0 && !spaceBuilderPreviewRoom` 时不渲染房间几何（清空 `roomGroup`、只保留点阵/空态），与 E0-B 虚线网格规范对齐（可用轻量 grid 线，不建墙/地板）。
- 验证：`SpaceViewportEngine.spec.ts` 增用例（pinch/cancel/锁相机/空房间不建几何）；`SpaceCanvasBuilder.spec.ts`；E2E 空态断言。

### M2 · 向导面板 / 退出拦截 / 键盘（`apps/mobile/src/components/SpaceBuilderSheet.vue`、`SpaceEditSheet.vue`、`services/builderSession.ts`、`services/editSession.ts`、`components/backGuard.ts`、`App.vue`）

- [已完成待复核] 收起条：`space-edit-done` → `onCloseClick`（dirty 弹 `[data-unsaved-confirm]`）；`space-edit-min-rotate` 加 `:disabled="writesBlocked"` + aria。
- [B4/B2] 字段 dirty 纳管：`compNameDrafts`/家具尺寸未提交纳入 dirty；`backGuard` 与 Escape 路径统一（字段会话优先取消/确认）。
- [B4/B2] Step 2 尺寸输入改 `@change`/失焦提交 + 0.05 步进校验 + 吊柜 `y-h/2≥0`；给 `builderResizeFurniture` 与 `resolveFurnitureCandidate` 加同类校验与单测。
- [B4/B2] Step 3 上/下移方向修正（与 store 对齐）+ 单测；补 E0-D 空态文案；完成摘要补来源徽标。
- [B4] 高级编辑二级页写控件统一 `writesBlocked` disabled；`SpaceEditSheet` embedded 不重复 testid（已改 `space-builder-advanced-panel`，复核单测）。
- 验证：`SpaceBuilderSheet.spec.ts`（退层/确认/字段 dirty/键盘标签「保存房间名/保存房间尺寸/保存收纳格名称」）、`backGuard` 单测、E2E ST-05/ST-06。

### M3 · Store / 数据一致性 / 权限（`apps/mobile/src/stores/useSpaceStore.ts`、`services/apiClient.ts`、`engine/spaceBuilder.ts`、`types/spatial.ts`）

- [已完成待复核] `loadDemoHousehold` 失败回滚删已建房间（确认 `createdDemoRoomId` 在所有失败点均清理、回到 `rooms.length===0` 可重试、加单测）。
- [B4/B2] `createHousehold` 成功后 `attachSse(newId)` + 刷新 summaries；补 store 单测（断言 `attachSse` 被调用/租约）。
- [B4/B2] `commitRoomDraft` 增「无变更不写」；与架构师/后端确认改名保留 `layoutSource` 的实现方式（前端显式透传原值或后端判定几何字段）；补单测（blur/下一步对已有房零多余 PATCH）。
- [B4/B2] 示例家写请求统一 403 收敛（`withSpaceWrite` 或显式 forbidden）并补 403/500 单测。
- [B4] 后端 B1 follow-up（若架构师/PM 判归 B4）：`SpaceController.CreateFurnitureRequest` 补 `rotationY` + `SpaceDomainService.createFurnitureWithVersion` 校验/写入 `{0,90,180,270}` 及吊柜默认 size；`V9/V10` Flyway out-of-order 方案落地（若定）；`PATCH` 几何来源保留（若定）。
- 验证：`./mvnw -B test`（后端）、`./mvnw -B -pl stownest-api -am verify`（Testcontainers，新增/更新 IT）、前端 `pnpm test`；真实后端联调脚本（注册空屋企→E0-B→建房→放家具→收纳格→示例家）。

### M4 · 测试/守卫/回归（与测试工程师 B3 协同，不抢其活）

- 复跑全部 CI 同口径：type-check、vitest、5 个 guard、build 主 chunk ≤225,280 B、prod-probes、e2e（05 golden 全量、07 auth、09 矩阵、10-space-builder）、后端 unit/IT。
- 记录 B2 修复前后对比证据到对应 PR/Item（不写主工作区）。

### M5 · B4 版本递增 PR（见 §1）

- 在 B1/B2/B3 合入后：开 `new-child` worktree（`release-v0.2.0-m2.2-version-bump`），只改 2 文件，跑 mobile CI 同口径，提 PR 交 PM/PO；随后打包/层 1 闸门由 PM 组织、PO 发 Tag/Release（B4 只负责代码侧版本 PR 与必需缺陷修复，不直接发 Release）。

---

## 5. 待命与阻塞项

1. **等待正式 B4 派单**：按 PM 要求，B4 在 B1/B2 合入后下发；当前保持只读，不新开 worktree、不改主工作区。
2. **B1 PR #63**：CI `e2e` 18:31 仍 pending；架构师判「可合（blocker 0/must-fix 0）」。合入前请 PM/PO 注意 §0.1 合入顺序（不要早于 B2 单独合入，否则真实新注册用户旧前端崩溃）以及 B1-2（rotationY 契约）与 B1-1（V9/V10 Flyway）两个决策。
3. **B2 PR 未开**：worktree 仍有大量未提交改动；架构师要求修复 3 条 must-fix 后开 PR 并把 PR 链接 + 最终 head SHA 发架构师复核。我审到的新发现（B2-1~B2-12）建议优先在 B2 PR 前处理 B2-1/P0、B2-2/P0、B2-3/P0~P1、B2-4/P1、B2-5/P1、B2-6/P1，其余可在 B4 收口。
4. **待架构师/PO 决策（阻塞项，非我可定）**：
   - V9/V10 Flyway out-of-order 策略（影响 dev/staging/prod 后续启动）；
   - `POST /furnitures` 创建时 `rotationY` 归属（B1 修订还是 B4 补后端）；
   - `PATCH` 仅改名时 `layoutSource` 保留语义（PRD §9.3 vs B1 §4.1 现有「未传即 MANUAL」）；
   - `requestBuilderExit` 「放弃」是关闭整层还是退一层（PRD ST-05 字面）。
5. **发版前置待确认**：本机/CI 是否具备正式签名四件套（`STOWNEST_KEYSTORE_*`）与 Android 10 API 29+ 模拟器；若四件套只在 PO/PM 环境，B4 只验版本号 diff + debug manifest 解析，release 包与层 1 闸门由 PM 组织实测。旧四件套 `APK.txt` 记录 keystore 路径 `C:/Users/Benjamin/.gradle/keys/stownest-release.jks`（口令不入库，仅确认存在性即可）。
6. **无其他阻塞**：本次只读准备未触碰任何仓库/PR/Issue；心跳见 `memory/progress-space-builder-dev.log`。
