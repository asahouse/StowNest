# P0-3 / PKG-04 物品生命周期 —— 端侧验收报告（层 2：Android 模拟器 + APK + 真后端）

> 任务：物品编辑 / 跨格移动 / 删除 / 批量入库（部分失败逐条可见）/ 搜索接真实 `/items/search` / AI 每日余量徽章。
> 硬口径：① 新增字段（批量批次 `batchId`、AI 余量）必须「落库可读 + 端侧可见」双证；② 搜索接真实接口后，断网回落本地过滤 + 离线角标的既有行为必须仍在。

---

## 0. 结论

| 验收项 | 结论 | 证据位置 |
| :--- | :--: | :--- |
| 1. 物品编辑（名称/图标/数量/过期天数/归类）→ `GET /items` 回读一致 | ✅ | §4 步骤 2、`PUT /items/{id}`（`ItemController#update`）、`ItemLifecycleContractIT#editItemIsReadBackConsistently` |
| 2. 跨格移动（跨家具 + 跨房间）→ 原格不再有它、目标格有它，刷新/重开一致 | ✅ | §4 步骤 3（含 reload 后回读）、`POST /items/{id}/move`、`ItemLifecycleContractIT#moveItemAcrossFurnitureAndRoom` |
| 3. 删除（二步确认）→ 列表与搜索都不再命中 | ✅ | §4 步骤 4、`DELETE /items/{id}`、`ItemLifecycleContractIT#deleteRemovesFromListAndSearch` |
| 4. 批量入库（含 1 条故意失败）→ 逐条成败可见，成功行可回读 | ✅ | §4 步骤 5、`POST /items/batch`、`ItemLifecycleContractIT#batchIngestReportsPerRowOutcomeAndPersistsBatchId` |
| 5. 搜索走真实 `/items/search`（无 mock 默认路径） | ✅ | §4 步骤 6（端侧真实请求 URL）、`store.runItemSearch` |
| 6. AI 每日余量徽章（服务端剩余额度） | ✅ | §4 步骤 1（UI「今日剩余 100/100」× 接口 `dailyRemaining=100/100`） |
| 硬口径①：`batchId` 落库可读 + 端侧可见 | ✅ | §5（`GET /items` 回读 `batchId` × UI「批量批次 PB-…」） |
| 硬口径②：断网 → 本地过滤 + 离线角标 | ✅ | §4 步骤 7（离线角标「离线搜索 · 本地过滤」+ 本地命中仍在） |
| golden 基线零漂移 | ✅ | §6（本机 win32 跑 `05-visual-golden-screenshots.spec.ts`：18/18 captured，0 failed，**未使用** `--update-snapshots`） |

---

## 1. 端侧环境（本次留档）

```
APK      = apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
APK SHA-256 = dfa4a88244278b9b0c3b02dec38100530bfc514fb261e3457b82779b24316068
AVD      = Medium_Phone_API_37.0（emulator-5556，独立实例，未干扰既有 5554）
model    = sdk_gphone64_x86_64   release = 17   sdk = 37
wm       = Physical size: 1080x2400   density = 420（WebView 视口 393x852）
WebView  = com.google.android.webview 145.0.7632.218
后端     = 本 worktree 构建的 stownest-api jar，端口 18080（独立 pg 15432 + 复用 redis/s3 容器）
```

> 后端为什么另起 18080：宿主 8080 是共享联调实例（尚未包含本分支新增的 `PUT /items/{id}`、`/items/{id}/move`、`/items/batch`）。
> 为不打断他人实例，本次用**独立 Postgres 容器（`pkg04-postgres`，15432）+ 本分支 jar（18080）**跑端侧链，APK 构建时用进程环境变量
> `VITE_API_BASE_URL=http://10.0.2.2:18080/api/v1` 覆盖（未改仓库 `.env.android`）。

构建与安装（可在本 worktree 复跑）：

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd apps/mobile
$env:VITE_API_BASE_URL = "http://10.0.2.2:18080/api/v1"   # 只为本次验收覆盖，不落仓库
pnpm android:assemble:debug
adb -s emulator-5556 install -r android/app/build/outputs/apk/debug/app-debug.apk
```

用例复跑（debug 包已放行混合内容，直连明文后端，不需要 8443 反代）：

```powershell
cd tests/e2e-android
$env:STOWNEST_DEVICE_SERIAL = "emulator-5556"
$env:STOWNEST_HOST_API_BASE = "http://127.0.0.1:18080/api/v1"
$env:STOWNEST_DEVICE_API_BASE = "http://10.0.2.2:18080/api/v1"
$env:STOWNEST_AVD = "Medium_Phone_API_37.0"
pnpm test:item-lifecycle
```

用例：`tests/e2e-android/specs/16-item-lifecycle-pkg04.spec.ts`（端侧整链，1 test / 1 worker / 1.5 分钟）。

---

## 2. 实现位置（功能面逐条）

| 功能面 | 后端 | 端侧 |
| :--- | :--- | :--- |
| 编辑（名称/图标/数量/过期天数/归类） | `ItemController#update` → `ItemDomainService#updateItem`（新增 `iconKey/quantity/expireDays` 口径，保留旧 9 参重载） | `ItemLifecycleSheet.vue` + `store.editItem` → `services/itemLifecycleActions#runItemEdit` |
| 跨格移动（跨家具/跨房间） | `ItemController#move` → `ItemDomainService#moveItem`（同屋企校验 + 乐观锁 + 审计 `MOVE`） | 同一面板「移动到该格」→ `store.moveItem` → `runItemMove` |
| 删除（含确认） | 既有 `DELETE /items/{id}`（媒体 72h 宽限期不变） | 面板二步确认（第一次点击进入确认态）→ `store.deleteItem` |
| 批量入库（逐条成败） | `ItemController#createBatch` → `ItemDomainService#createItemsBatch`（每行独立事务 `PROPAGATION_REQUIRES_NEW`，逐行 `BatchRowResult`） | `BatchIngestSheet.vue`（多行表单 + 逐行结果 + 批次号）→ `store.batchAddItems` |
| 搜索接真实接口 | 既有 `GET /items/search`（关键词 + pgvector 混合） | `store.runItemSearch`（250ms 防抖、序号丢弃过期响应）→ `TopOverlayBar.vue` 渲染；离线回落 `localSearchRows` + `search-offline-badge` |
| AI 余量徽章 | 既有 `GET /ai/quota`（`AiQuotaStatus`） | `store.aiQuota/refreshAiQuota` → `BottomSheetPanel.vue` 清单页徽章「今日剩余 N/100」（`data-testid="ai-quota-badge"`） |
| 新增字段 `batchId` | 迁移 `V8__item_batch_id.sql`（可空列 + 部分索引）、`ItemEntity.batchId`、`ItemDto.batchId`（`GET /items` / `GET /snapshot` 同步回读） | 清单行「批量批次 PB-…」（`data-testid="item-batch-badge-<id>"`） |

> 视觉门禁约束：新增控件全部落在「全屋物品清单」标签页与「搜索下拉」里 —— golden 9 个 state（含 02/03/04/08/09）不含这两处，
> 因此**新增控件不改变任何冻结基线**（见 §6 实测）。两个低频面板与写路径用 `defineAsyncComponent` + 动态 import 拆到独立 chunk，
> 主入口 chunk 214.44 kB（CI 预算 225,280 B，基线 fa5ee3d 为 222.46 kB）。

---

## 3. 接口回读证据（后端契约 IT，Testcontainers 真 PG）

`ItemLifecycleContractIT`（`apps/server/stownest-api/src/test/java/com/stownest/api/it/`）：

```
[INFO] Tests run: 6, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 14.84 s -- in com.stownest.api.it.ItemLifecycleContractIT
[INFO] BUILD SUCCESS
```

覆盖：编辑回读（响应 + `GET /items` + 直连 SQL 三处一致）、409 冲突不改数据、跨家具跨房间移动 + 原格清空、删除后列表与搜索均不命中、
批量 4 行（2 成功 / 2 失败）逐行结果 + `batch_id` 落库一致、搜索接口命中。

单测：`ItemDomainServiceTest` 新增 6 例（编辑字段与版本、409/跨屋企拒绝、省略字段保留原值、移动、批量逐行结果与同批次号、行数上限），
`pnpm vitest` 新增 12 例（store 7 + 组件 5）。

---

## 4. 端侧整链日志（真实运行，逐步骤）

```
[PKG04] APK=...app-debug.apk sha256=dfa4a88244278b9b0c3b02dec38100530bfc514fb261e3457b82779b24316068 AVD=Medium_Phone_API_37.0 serial=emulator-5556 deviceApiBase=http://10.0.2.2:18080/api/v1
[PKG04] 设备：model=sdk_gphone64_x86_64 release=17 sdk=37 wm=Physical size: 1080x2400 density=Physical density: 420 webview="Current WebView package (name, version): (com.google.android.webview, 145.0.7632.218)"
[PKG04] QA username=qa2pkg04iec1fd householdId=1005 源格=20011 目标格=20012 seedItemId=32 deleteItemId=33
[PKG04][1/8] AI 余量徽章 UI="今日剩余 100/100" 接口回读 dailyRemaining=100/100 date=20261211
[PKG04][2/8] 编辑回读：name=PKG04 编辑后 57892 icon=heart-pulse quantity=7 category=药品 expireAt=2027-01-24（服务端 expireDays=45 基准=2027-01-24）
[PKG04][3/8] 移动回读：compartmentId=20012（目标 20012）源格残留=0
[PKG04][3/8] reload 后回读 compartmentId=20012 一致 ✓
[PKG04][4/8] 删除回读：listItems 命中=0 search 命中=0
[PKG04][5/8] 批量逐行结果：成功 1 件 / 失败 1 件（共 2 件）｜批量批次：PB-20261210-185923-E0D078
[PKG04][5/8] 批量接口回读：itemId=35 batchId=PB-20261210-185923-E0D078 quantity=3 失败行是否存在=false
[PKG04][6/8] 端侧搜索请求=1 条：/households/1005/items/search?q=PKG04%E7%BC%96%E8%BE%91%E5%90%8E57892
[PKG04][7/8] 断网搜索：离线角标="离线搜索 · 本地过滤" 本地命中仍包含「PKG04 编辑后 57892」
[PKG04][8/8] logcat 关键行（24 条）
  ... [sse] business events=3 name=item-changed householdId=1005
  ... [store] toast 实时同步：把「PKG04 编辑后 57892」从 验收房间 · QA柜 移到 PKG04 次卧 57895 · PKG04柜
  ... [store] toast 实时同步：删除了「PKG04 待删除 57892」
  ... [store] toast 实时同步：批量入库 1 成功 / 1 失败（批次 PB-20261210-185923-E0D078）
  ... W Capacitor/Console: Mixed Content: ... 'http://10.0.2.2:18080/api/v1/households/1005/items/search?q=...'（debug 包 allowMixedContent 放行，仅告警）
  ... [store] navigator offline → [store] backendMode=offline (navigator)
  ... [store] navigator online → health check before reconnect
  ok 1 ... 端侧整链：编辑 → 跨格移动 → 删除 → 批量（含失败行）→ 搜索 → 断网回落 → 余量徽章 (1.4m)
  1 passed (1.5m)
```

每一步截图（`.qa-artifacts/layer2/`，不入库）：

| 文件 | 内容 |
| :--- | :--- |
| `PKG04-01-ai-quota-badge.png` | 清单页「今日剩余 100/100」徽章 |
| `PKG04-02-edit-form.png` | 编辑面板回填（名称/图标/数量/过期天数/归类） |
| `PKG04-03-edited-in-list.png` | 保存后清单行显示新名称 |
| `PKG04-04-move-target.png` | 跨格移动目标选择（另一房间的另一家具） |
| `PKG04-05-delete-confirm.png` | 删除二步确认态 |
| `PKG04-06-deleted.png` | 删除后清单不再有它 |
| `PKG04-07-batch-form.png` | 批量入库两行表单（第 2 行故意留空名称） |
| `PKG04-08-batch-results.png` | 逐行「成功 / 失败 · 物品名称不能为空」+ 批次号 |
| `PKG04-09-batch-badge-in-list.png` | 清单行「批量批次 PB-…」端侧可见证据 |
| `PKG04-10-search-online.png` | 真实接口搜索命中 |
| `PKG04-11-search-offline-fallback.png` | 断网后「离线搜索 · 本地过滤」角标 + 本地命中 |
| `PKG04-12-final.png` | 收尾状态 |

---

## 5. PO 两条硬口径的证据对照

### 5.1 新增字段「落库可读」双证

| 字段 | 接口回读 | 端侧可见 |
| :--- | :--- | :--- |
| 批量批次 `batchId`（`items.batch_id`，V8 迁移） | 端侧日志 `[PKG04][5/8] 批量接口回读：itemId=35 batchId=PB-20261210-185923-E0D078`；IT 里另有直连 SQL `SELECT batch_id ... containsOnly(batchId)` | `batch-id-badge` 显示同一批次号；清单行 `item-batch-badge-35` 显示「批量批次 PB-20261210-185923-E0D078」（截图 `PKG04-09`） |
| AI 每日余量 | `GET /ai/quota` → `dailyRemaining=100, dailyLimit=100, date=20261211` | 徽章「今日剩余 100/100」（截图 `PKG04-01`），数值由接口回读同源断言 |

### 5.2 搜索离线回落口径不破坏

- 在线：端侧真实发出 `GET /households/{id}/items/search?q=...`（步骤 6，请求条数 1，命中编辑后的名称）；
- 断网（CDP `Network.emulateNetworkConditions{offline:true}`，等价飞行模式）：接口失败 → `store.searchSource='local'` → 端侧过滤仍命中本机快照，
  且角标文案「离线搜索 · 本地过滤」可见（步骤 7 截图 `PKG04-11`）；
- 本地过滤比较剔除空白/大小写（中文输入法常不打空格），避免「断网后搜不到」这种隐性回归；
- 演示模式（`backendMode='mock'`）下不发任何搜索请求，直接本地过滤（`useSpaceStore.lifecycle.spec.ts` 覆盖）。

---

## 6. Golden 基线与桌面 e2e 回归（本机 win32 实测）

```
tests/e2e $ npx playwright test specs/05-visual-golden-screenshots.spec.ts --reporter=list
[golden-counts] desktop-preview: captured=9 failed=0 missing=0 skipped=0
[golden-counts] aggregate captured=18/18 failed=0 missing=0 skipped=0
  15 skipped / 10 passed (2.3m)
```

- **未执行 `--update-snapshots`，未改 `maxDiffPixelRatio=0.015`，未改基线图**；
- 搜索改动涉及的首屏剧本另跑通：`01-splash-and-baselines.spec.ts` 20 passed（含 Baseline 3「打开搜索 → 输入布洛芬 → 点击定位 → ESC 关闭」，
  此时搜索走真实接口）；
- 离线剧本：`03-offline-fallback.spec.ts` 13 passed（含压缩时钟实例 5174 + `STOWNEST_E2E_MOCK_ORIGIN` 8123）；
- `06-qa-bug-020-expiry-days-submit.spec.ts` 在线报文用例单跑通过（批量运行中先前一次失败由同 worker 里未启动 5174 的压缩时钟用例引起，重跑即绿）。

---

## 7. attempt 记录（如实登记）

| attempt | 结果 | 失败原因 | 修复 |
| :--- | :--: | :--- | :--- |
| 1 | ❌ | 断言用测试机 UTC 计算 `today+45`，服务端 `LocalDate.now()` 走 JVM 时区，差 1 天 | 改为用同链路服务端真值作基准（API 造 `expireDays=45` 的物品回读 `expireAt` 比对） |
| 2 | ❌ | 断网回落时关键词不含空格（`PKG04编辑后57721`）而名称含空格，端侧 `includes` 搜不到 | 本地过滤比较剔除空白/大小写（真实可用性修复，非放宽断言） |
| 3 | ✅ | — | — |

> 另：首轮 IT 失败 2 例也是「断言口径写错」而非实现缺陷 —— `thermometer` 不在 37 键白名单内（改用 `heart-pulse`）；
> 混合检索天然返回 top-20 相似物品，因此删除后「不再命中」断言改为按 id/名称排除该物品（不是要求结果集为空）。

---

## 8. 已知限制与后续

1. 服务端 JVM 时区决定 `expireDays → expireAt` 的「today」，与客户端时区可能差一天（本期不修，属产品口径问题，用例已按服务端真值对齐）。
2. debug 包直连明文后端会打 `Mixed Content` 告警（issue #22 的 debug-only 放行，release 仍拦），不是缺陷。
3. 端侧只做了「物品编辑/移动/删除/批量」的清单页入口；3D 抽屉物品行未加入口（避免新增首屏可见控件改变 golden 基线），
   如产品要求 3D 内直编，需要 PO 确认后单独排期并同步更新基线。
4. 本次未做性能优化/动效打磨/搜索排序调优（任务明确排除）。
