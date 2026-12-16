# 「搭空间」（SpaceBuilder）Phase B 只读架构评审报告

- **评审人**：`StowNest-资深架构师`
- **日期**：2026-12-15
- **评审性质**：只读架构评审（未修改 `apps/**`、`tests/**` 及 PO 主工作区）
- **评审依据**：
  - PRD（53 AC，含 §9 扫空间同构契约）：`C:\Users\Benjamin\.orca\bots\3d-2\memory\space-builder-prd-2026-12-15.md`
  - 美术交互与视觉规范：`C:\Users\Benjamin\.orca\bots\3d-5\memory\space-builder-interaction-spec-2026-12-15.md`
  - 可用性红线：`C:\Users\Benjamin\.orca\bots\3d-5\memory\issue41-usability-spec.md`
  - 终审拍板口径：Q1 注册空屋企 + 前端一键示例家；Q10 `rooms/furnitures` 可空 `layout_source`（`MANUAL/ESTIMATED/SCANNED`，默认 `MANUAL`）+ `V10__space_layout_source.sql`（`V9` 保留 PKG-06，物品别名顺延 `V11`）；Q13 `wall_cabinet` 默认 `y=1.75`；`OWNER/ADMIN` 可编辑、`MEMBER/VIEWER` 只读原生 disabled；复用 `overlayTask === 'spaceEdit'`（不新增第 7 层/散装布尔）；编辑态 Pin 保留 `0.25`；不做复制家具；主包体门禁 `225,280 B`。

---

## 一、总体结论与合入判定表（最终 head 复核更新）

| 评审对象 | 分支 / Commit / 位置 | 合入判定 | 阻塞与必改统计 | 复核说明 |
| :--- | :--- | :--- | :--- | :--- |
| **B1 后端 PR #63** | `asahouse/space-builder-backend` (`0db7afcefd313f1c475d80f8d07c7ae492793222`) | **可合** | **blocker=0 / must-fix=0**（已清零） | 已补齐 `POST /rooms/{roomId}/furnitures` 可选 `rotationY`（缺省 `0`、`{0,90,180,270}`、非法 `400` + IT `Q14`）及 `wall_cabinet` 默认尺寸 `[2.30, 0.88, 0.55]`；迁移已按裁定改为 `V9__space_layout_source.sql` 并同步 `docs/02·03·04·06`（PKG-06 顺延 `V10`、别名 `V11`）。Unit/IT/golden/security 4/5 绿，`e2e` 运行中。 |
| **B2 前端 PR #64** | `asahouse/space-builder-frontend` (`8e5cf79508825b4affb298a33a3f27b10b9f93f7`) | **可合** | **blocker=0 / must-fix=0**（已清零） | 3 项架构 must-fix（`onFurnitureDragCancel` 清 `dragGhost`、收起态 `完成` 走 `onCloseClick` + `90°` 禁用态、`loadDemoHousehold` 失败 `deleteRoom` 回滚）及 nice-to-have（手柄 `pointerId`、`embedded` testid 去重）均已修复；主 chunk `205.69 kB`（`< 225,280 B`），`SpaceBuilderSheet` 异步 chunk `67.69 kB`；4/4 CI checks 全绿（`e2e`/`golden`/`lint-test-build`/`security`）。 |
| **B2 缺陷修复 PR #67** | `d4834c2aaf3f3867d27cab99d731c5eeb4c69855`（基于 master `ec3c0a1`） | **可合** | **blocker=0 / must-fix=0**（已清零） | ① `SpaceBuilderSheet` 仅在 `overlayTask==='spaceEdit'` 挂载 `<KeyboardBar>`，与 `ItemLifecycleSheet` 互斥无重复，补齐 5 类字段会话与 `[data-kb-bar]` pointerdown 放行；② `SpaceCanvas` `builder-top-stack` 将 coach 与空态卡放入同一 `z-[var(--z-hint)]` 文档流列，不新增 z 层，360×640/800×3 字号 6 组合无重叠且保留 E0-C/golden；③ `useSpaceStore.withRefreshGate` 保留合并补跑语义并通过 `refreshWaiters` 在 `finally` 统一释放，无死锁/回归，解决新家具自动选中竞态。待 CI checks 全绿即可合入。 |
| **E0-A 修复 PR #68** | `ed238534d4020be8e0b3aa5871f3781408a445a2`（基于 master `a85997f`） | **可合** | **blocker=0 / must-fix=0**（已清零） | ① `isValidHouseholdId` / `hasValidSseHousehold` 正整数守卫阻断 `attachSse(0)` 并 `detachSse()`，无屋企态下 `runHealthCheck`/`handleBrowserOnline`/`handleSseLinkEvent` 不进入 `reconnecting` 锁死，保留真实 offline 语义；② `handleHouseholdInaccessible` 安全处理 403/404 末屋企退回 E0-A 与多屋企切换；③ `createHousehold` 成功后干净挂载 `attachSse(newId)`，补 `onScopeDispose` 清理监听；④ 单测 5 条 + Playwright `specs/11` 覆盖完整，4/4 CI checks 全绿。 |
| **§9 扫空间接缝** | `LayoutDraft` 同构契约与 `layoutSource` 规则 | **可承接 M3/M4** | **接缝缺口=0（结构性）**，2 项待 M3 前补齐 | 数据库与快照 DTO 已闭环；前端 `apiClient` 写请求入参预留与 `layoutDraftToBuilderState/ApiPayloads` 纯函数可在 M3 启动时补齐，不阻塞 M2.2。 |

---

## 一之二、两个跨层 P0 架构裁定（2026-12-15 追加）

### 裁定 1：Flyway `V9` 预留 vs `V10` 先合入的 out-of-order 风险（2026-12-15 补充终裁）

- **事实核查**：`application.yml` / `application-dev.yml` / `application-staging.yml` / `application-prod.yml` 均未配置 `spring.flyway.out-of-order`（默认 `false`）。且 PR #63 尚未合入 `master`，同时本就需因 `rotationY` 推新提交。
- **架构裁定：推荐候选 A —— B1 直接占 `V9`（`V10__space_layout_source.sql` 改名为 `V9__space_layout_source.sql`），PKG-06 单柜隐私顺延 `V10`、物品别名顺延 `V11`，不动 Flyway 配置**。
- **候选对比与理由**：
  - **候选 A（推荐）**：趁 PR #63 尚未合入且需推新提交，直接连续占号 `V9`，彻底消除历史空号，回归「按合入顺序连续分配、谁先合入谁占号」原则；保持 `spring.flyway.out-of-order=false` 严格线性校验。
  - **候选 B（次选）**：若 PR #63 已合入才采用「V9 留空、PKG-06 用 V11」，目前未合入无需留永久空号。
  - **候选 C（不推荐）**：开启 `out-of-order=true` 会削弱生产迁移顺序保障，增加多分支并行迁移错乱风险。
- **影响面清单（候选 A）**：
  1. **B1 PR #63 改动**：`V10__space_layout_source.sql` 改名为 `V9__space_layout_source.sql`（同步注释）；`SpaceBuilderPhaseB1IT.java:392-398,474` 断言由 `10` 改为 `9`；`docs/02`、`docs/03` §3.2、`docs/04` §4.1 同步改为 `V9`（标注 PKG-06 顺延 `V10`、别名 `V11`）。
  2. **既有文档引用 `V9` 处**：`docs/06-privacy-visibility-miniform.md`（第 3、23、25、50、166 行等处 `V9` → `V10`，别名 `V11`）及团队 Wiki 迁移号表需同步更新（待 PO/负责人确认后随本 PR 或独立文档单同步）。
  3. **CI / IT / 部署与本地库**：CI IT 与生产/Staging 零影响（`V10` 从未合入 `master`）；`docs/dev-db-migration-note.md` 无需修改；仅在本地持久卷提前跑过 PR #63 旧提交的 dev 环境，需要清理 `flyway_schema_history` 中 `version='10'` 或重建 dev 卷。

### 裁定 2：`POST /rooms/{roomId}/furnitures` 创建家具 `rotationY` 跨层契约

- **问题**：B2 前端 `apiClient.ts:184` 与 `useSpaceStore.ts:2132` 已发送可选 `rotationY`（`findPlacementForTemplate` 在空间紧凑时会返回 `90/180/270`），但 B1 `SpaceController.CreateFurnitureRequest` 无此字段且 `SpaceDomainService.createFurnitureWithVersion` 硬编码 `fur.setRotationY(0)`，导致旋转角度被 Jackson 静默忽略并引起快照朝向跳变/越界。
- **裁定**：列为 **B1 PR #63 must-fix #1**。要求 B1 补齐：`CreateFurnitureRequest` 增加可选 `Integer rotationY`（缺省 `0`，仅允许 `{0, 90, 180, 270}`，非法值返回 `400 BAD_REQUEST` 走统一错误信封）、Service 透传持久化、`docs/04-api-contract.md` 同步、单测与 IT 覆盖（不传 `0` / `90` 回读 / `45→400`），推新 head 后复核。

---

## 二、分级问题清单（blocker / must-fix / nice-to-have）

### 2.1 Blocker（阻断合入）

- **B1（PR #63）**：`0` 条。
- **B2（前端分支）**：`0` 条。

### 2.2 Must-fix（合入前必改）

0. **[B1] `POST /rooms/{roomId}/furnitures` 缺失可选 `rotationY` 入参（跨层 P0）**
   - **位置**：`apps/server/stownest-api/src/main/java/com/stownest/api/controller/SpaceController.java:53-59` 与 `apps/server/stownest-domain/src/main/java/com/stownest/domain/service/SpaceDomainService.java:346`（PR #63 diff 第 945 行 `fur.setRotationY(0)`）
   - **问题**：B2 前端 `findPlacementForTemplate` 会传 `rotationY`（`90/180/270`），后端未接收且硬编码 `0`，导致旋转落位丢失。
   - **建议改法**：`CreateFurnitureRequest` 增加可选 `Integer rotationY`（缺省 `0`，仅允许 `{0,90,180,270}`，非法 400 `BAD_REQUEST`），Service 透传持久化，同步 `docs/04-api-contract.md` 并补单测/IT。

1. **[B2] 家具拖拽被第二指（pinch）或 `pointercancel` 中断时，`dragGhost` 提示条残留不消失**
   - **位置**：`apps/mobile/src/engine/SpaceViewportEngine.ts:1175-1182` 与 `apps/mobile/src/components/SpaceCanvas.vue:218-228`（worktree 相对路径；对应 `SpaceCanvas.vue` `onMounted` 回调注册处）
   - **问题**：`SpaceViewportEngine.cancelFurnitureDrag()` 在多指捏合或 `pointercancel` 时会把 Three.js 物体恢复到 `dragOriginPos`，但未触发任何取消回调通知 `SpaceCanvas.vue`，导致此前 `onFurnitureDragMove` 设定的 `dragGhost.value` 一直停留在视口底部直到下次拖拽。
   - **建议改法**：在 `ViewportCallbacks` 新增 `onFurnitureDragCancel?: (furnitureId: string) => void`，在 `cancelFurnitureDrag()` 中触发；`SpaceCanvas.vue` 收到回调后执行 `dragGhost.value = null`。

2. **[B2] 收起态悬浮条点击「完成」绕过未保存草稿确认，且「90° 旋转」按钮缺统一禁用态**
   - **位置**：`apps/mobile/src/components/SpaceBuilderSheet.vue:1597-1617`
   - **问题**：
     1. `data-testid="space-edit-done"` 直接调用 `store.closeSpaceEditor()`，若用户在 Step 1 改了房间尺寸（`spaceBuilderDirty === true`）后点最小化再点「完成」，会直接关闭任务层并丢弃草稿，未触发 `[data-unsaved-confirm]` 二次确认（违背 AC-ST-09 / issue #41 §5.3）。
     2. `data-testid="space-edit-min-rotate"` 未绑定 `:disabled="writesBlocked"`（离线/403/保存中仍视觉可点，仅靠 store 内 toast 拦截）。
   - **建议改法**：`space-edit-done` 改为 `@click="onCloseClick"`（或 `onCloseClick` 内处理）；`space-edit-min-rotate` 补 `:disabled="writesBlocked"` 与 `:aria-disabled="writesBlocked ? 'true' : undefined"`。

3. **[B2] 「一键加载示例家」中途失败时缺少已建空房回滚，会导致半套数据且入口消失**
   - **位置**：`apps/mobile/src/stores/useSpaceStore.ts:1063-1116`（diff 对应 `loadDemoHousehold` 在线分支）
   - **问题**：在线模式依次执行 `createRoom` → `createFurniture ×2` → `getSnapshot` → `createItem ×2`。若 `createRoom` 成功后某次 `createFurniture` 失败，`catch` 仅调用 `refreshActiveSnapshot()`，未清理已创建的空房间 `示例客厅`。此时 `household.rooms.length > 0`，E0-B 空态卡与「一键加载示例家」按钮会消失，用户被留在半套数据的空房中。
   - **建议改法**：记录 `createdRoomId`，若在完成家具创建前抛错，在 `catch` 中 best-effort 调用 `await apiClient.deleteRoom(hid, createdRoomId).catch(() => undefined)` 后再 `refreshActiveSnapshot()`，确保失败后仍回到 `rooms.length === 0` 可重试。

### 2.3 Nice-to-have（建议优化，不阻断合入）

1. **[B1] `SpaceDomainService.createFurnitureWithVersion` 未传 `size` 时 `wall_cabinet` 尺寸回退仍为 `drawer_unit` 默认值**
   - **位置**：`apps/server/stownest-domain/src/main/java/com/stownest/domain/service/SpaceDomainService.java:318`（PR #63 diff 第 934 行）
   - **问题**：`pos` 已对 `wall_cabinet` 区分 `[0.0, 1.75, -1.5]`，但 `targetSize` 未传时统一回退 `[1.4, 1.3, 0.72]`（`wall_cabinet` 标准尺寸为 `[2.30, 0.88, 0.55]`）。前端目前始终传 `size`，实际不影响业务。
   - **建议**：若后续有 API 直调创建吊柜，可按模板区分默认 `size`。

2. **[B1] `PATCH /rooms/{id}` / `PATCH /furnitures/{id}` 仅改名（未传几何字段）且未传 `layoutSource` 时会重置为 `MANUAL`**
   - **位置**：`apps/server/stownest-domain/src/main/java/com/stownest/domain/service/SpaceDomainService.java:360-369, 452-463`（PR #63 diff 第 960、982 行）
   - **说明**：当前设计把 `layoutSource` 定义为「本次写入来源」，且文档 `docs/04-api-contract.md` §4.1 已明确记录该语义。若 M3/M4 希望「只改名不改几何时保留 `ESTIMATED/SCANNED`」，前端调用方只需在改名 PATCH 时显式带上当前 `layoutSource`，或由后端判断几何字段未变更时保留原值。

3. **[B2] `SpaceCanvas.vue` 房间手柄拖拽的监听清理与 `pointerId` 隔离**
   - **位置**：`apps/mobile/src/components/SpaceCanvas.vue:95-155, 613-624`
   - **问题**：`onRoomHandlePointerDown` 向 `window` 挂载了 `pointermove/pointerup/pointercancel`，但 `onUnmounted` 未兜底移除；且未记录 `pointerId`，多指同时触控时第二指的 `pointerup` 可能提前结束手柄拖拽。
   - **建议**：记录 `activeHandlePointerId`，在 `onRoomHandlePointerMove/Up` 校验 `event.pointerId === activeHandlePointerId`，并在 `onUnmounted` 调用 `onRoomHandlePointerUp()` 兜底释放监听与相机锁。

4. **[B2] 二级页重复 `data-testid="space-edit-sheet"` 及 Step 1 误触家具拖拽**
   - **位置**：`apps/mobile/src/components/SpaceBuilderSheet.vue:701` 与 `apps/mobile/src/components/SpaceEditSheet.vue:198`；`apps/mobile/src/components/SpaceCanvas.vue:481`
   - **问题**：`SpaceEditSheet` 在 `embedded` 模式下仍保留 `data-testid="space-edit-sheet"`，与外层 `SpaceBuilderSheet` 重复；另外 `SpaceCanvas` 传给引擎的 `editMode: store.spaceEditOpen` 在 Step 1（拉房间）也允许拖拽家具。
   - **建议**：`SpaceEditSheet` 在 `props.embedded` 时去掉或改用 `space-edit-sheet-embedded`；`SpaceCanvas` 可在 `spaceBuilderStep === 1` 时仅允许手柄与轨道镜头或保持现状并在 UX 走查确认。

---

## 三、B1 后端 PR #63 专项评审（head `0bdaecd`）

- **结论**：**可合（blocker=0 / must-fix=0）**。
- **逐项核查**：
  1. **迁移 `V10__space_layout_source.sql`**：
     - `rooms`、`furnitures` 新增可空 `VARCHAR(16) DEFAULT 'MANUAL'`，加 `CHECK (layout_source IS NULL OR layout_source IN ('MANUAL', 'ESTIMATED', 'SCANNED'))`；
     - 历史行回填 `WHERE layout_source IS NULL`；使用 `ADD COLUMN IF NOT EXISTS` 与 `pg_constraint` 存在性判断保证幂等可重入；
     - 正确跳过 `V9`（保留给 PKG-06 单柜隐私），不改 V1、V3~V8，不动 `items`/`compartments`。
  2. **实体 / DTO / Service / Controller / 契约**：
     - `RoomEntity`、`FurnitureEntity`、`RoomDto`、`FurnitureDto` 同步增加 `layoutSource`；`getSnapshot` 通过 `readLayoutSource` 将历史 `NULL` 归一为 `MANUAL`；
     - `POST/PATCH /rooms` 与 `POST/PATCH /furnitures` 先执行 `resolveLayoutSource()`，非法枚举（含空白/大小写不符）直接抛出 `BizException(ErrorCode.BAD_REQUEST)` 返回 400 统一错误信封，不落库不半写入；
     - `docs/02-spatial-schema.md`、`docs/03-database-and-rbac.md`、`docs/04-api-contract.md` §4.1 同步完整，未误改 `docs/06`。
  3. **Q1 `AuthDomainService.register` 与演示数据**：
     - `@Transactional` 内仅创建 `UserEntity` + 空白 `HouseholdEntity` + `HouseholdMemberEntity(OWNER)`，构造器已移除 `RoomMapper`/`FurnitureMapper`/`CompartmentMapper` 依赖；
     - 登录/注册返回体与会话结构不变（`defaultHouseholdId` + `households[0].role=OWNER`）；`V2__seed_demo_data.sql`（1001/1002）零改动；
     - 「一键加载示例家」完全走现有 `POST /rooms`、`POST /furnitures`、`POST /items` CRUD，后端无需新增专用接口。
  4. **Q13 `wall_cabinet` 悬空高度**：
     - 后端通用向量校验允许 `y = 1.75`（`|分量| <= 12`），未传 `pos` 时 `wall_cabinet` 回退 `[0.0, 1.75, -1.5]`，落地模板保持 `0.65`。
  5. **测试验证**：`./mvnw -B test` 138 passed、IT `./mvnw -B -pl stownest-api -am verify` 66 passed（含 `SpaceBuilderPhaseB1IT` 5 条真库用例），PR CI 的 `Unit & architecture tests`、`Testcontainers IT`、`e2e-visual-golden`、`security` 均已通过（`e2e` 运行中）。

---

## 四、B2 前端分支架构边界评审（worktree `space-builder-frontend`）

- **结论**：**需改（blocker=0 / must-fix=3，见 §2.2）**。
- **架构边界核查**：
  1. **浮层单例与 30+6 矩阵**：完全复用 `overlayTask === 'spaceEdit'`（根节点 `data-overlay-task="spaceEdit"`），未新增第 7 个任务层或独立 `spaceBuilderOpen` 布尔真值；原 `SpaceEditSheet` 通过 `embedded` prop 收编为同面板内二级页；Pin 保留 `0.25` 与「不做复制家具」口径一致；`backGuard.ts` 与 `App.vue` 通过 `builderSession.ts` 对接 `spaceBuilderDirty/ConfirmOpen` 拦截硬件返回键与 `Escape`。
  2. **3D 引擎扩展（`SpaceViewportEngine.ts`）**：
     - 新增 `setCameraLocked(locked)` 在拖动房间 4 角点 + 4 墙边手柄期间锁死 `yaw/pitch/zoom/wheel/pinch`；
     - `projectWorldPoint` / `clientToFloor` 投影与房间中心原点映射正确（`dxWorld * sx * 2`）；
     - `forceRebuild()` 在家具拖拽非法（重叠/越界）时将 3D 模型重建回滚至最后合法快照，无幽灵节点；
     - `clearRoomGeometry()` 遍历 `roomGroup` 统一 `dispose()` 所有几何体与材质，`dispose()` 卸载全部 `canvas`/`window` 监听器，无新显存/事件泄漏。
  3. **收纳格均分与几何不变式（`spaceBuilder.ts`）**：
     - `equalizeCompartmentLayout` 与 `validateCompartmentLayout` 严格保证单层高度 `>= 0.12 m`、相邻间隙 `>= 0.02 m`、全部落于家具包围盒内（宽 `0.84w`、深 `0.82d`、上下各留 `0.06 m`）；至少保留 1 格且上限由 `floor(usableH / 0.12)` 计算，与既有 `compartments` API 一致。
  4. **主 Chunk 门禁与守卫实测**（本次评审在 `apps/mobile` 实测执行）：
     - `pnpm type-check`：通过（0 错误）；
     - `pnpm guard:touch-targets`：全量扫描 `<44px` 可交互元素命中 = `0`；
     - `pnpm guard:text-tokens` / `pnpm guard:z-index`：通过；
     - `pnpm build`：`SpaceBuilderSheet` 通过 `defineAsyncComponent` 拆出独立异步 chunk（`66.54 kB`，gzip `14.62 kB`）；主 chunk `dist/assets/index-C2g4pflr.js` 为 **`203.68 kB`（203,680 B，gzip `62.60 kB`）**，低于 `225,280 B` 门禁（剩余约 `21.6 KB`）。
  5. **数据模型单一性**：`Room` / `Furniture` 仅做可选 `layoutSource?: LayoutSource` 加法扩展，未引入第二套空间实体或存储。

---

## 五、「扫空间」接缝评审（PRD §9）

- **结构同构性**：B1 已落库 `rooms.layout_source`、`furnitures.layout_source` 与快照 DTO 同步；B2 已定义 `LayoutSource` 类型、`normalizeLayoutSource` 与 Step 1/2/3 来源徽标（`手动`/`估算`/`扫描`）。两层结构均与 PRD §9.2 `LayoutDraft` 一一对应，M3/M4 无需改表或重建实体。
- **M3 启动前需补齐的接缝点（不阻塞 M2.2）**：
  1. `apps/mobile/src/services/apiClient.ts:165-193`：`CreateRoomPayloadDto`、`UpdateRoomPayloadDto`、`CreateFurniturePayloadDto`、`UpdateFurniturePayloadDto` 尚未声明可选字段 `layoutSource?: LayoutSource`（当前 B1 缺省写 `MANUAL` 可兼容 M2.2 手工流，但 M3/M4 写入 `ESTIMATED`/`SCANNED` 时必须补上该字段并在 `useSpaceStore` 透传）。
  2. `LayoutDraft` 类型及纯函数 `layoutDraftToBuilderState()`、`layoutDraftToApiPayloads()`（AC-SC-01 / AC-SC-03）及「覆盖已有布局确认层」（AC-SC-04）需在 M3 接入时于 `spaceBuilder.ts` 与 `SpaceBuilderSheet.vue` 落地，并注意「若用户在向导内仅改房间名而未改几何，前端调用 `PATCH` 时应显式透传原 `layoutSource`（或后端区分几何变更）」，避免误将 `SCANNED` 覆盖为 `MANUAL`。

---

## 六、待确认点

1. **B2 三个 must-fix 修复后**：请在 B2 正式开启 PR 时将 PR 链接与最终 head SHA 发我复核，以便更新上方合入判定表为「可合（blocker=0 / must-fix=0）」。
2. **M3 改名语义**：确认「仅修改房间/家具名称但不改尺寸/坐标」时是否保留 `ESTIMATED/SCANNED` 来源（如保留，建议 M3 阶段由前端在只改名 `PATCH` 时显式透传原 `layoutSource`）。
