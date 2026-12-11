# PKG-03 空间编辑端侧验收报告（Android 模拟器 + debug APK）

- 验收日期：2026-12-10
- 基线：`origin/master` @ `2c98fca`（含 #22 debug 混合内容放行）
- 分支：`asahouse/space-edit`
- 结论：**端侧整链通过**。房间/家具/抽屉 CRUD、3D 拖拽网格+墙体吸附、90° 旋转、房间与抽屉重排均在真后端落库；杀掉 App 重新打开后，UI 与 `GET /snapshot` 真值逐字段一致。

## 1. 端侧证据

| 项 | 值 |
| :--- | :--- |
| APK | `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`（debug，`VITE_E2E_HOOKS=true` + `VITE_API_BASE_URL=http://10.0.2.2:8081/api/v1`） |
| APK SHA-256 | `eb553bc00a407184896d788f469e6ff6ea5c3adb647674141a6950ef51ba9a9c` |
| AVD | `Medium_Phone_API_37.0` |
| 设备型号 / 系统 | `sdk_gphone64_x86_64` / Android 16（API 36） |
| 分辨率 / 密度 | `1080 × 2400` / `420 dpi` |
| WebView | `com.google.android.webview 133.0.6943.137` |
| 后端 | 本 worktree 构建的 `stownest-api-0.1.0-SNAPSHOT.jar`，dev profile，`127.0.0.1:8081`（不污染 8080 联调实例） |
| 用例 | `tests/e2e-android/specs/15-space-edit.spec.ts`（`pnpm test:space-edit`） |
| 证据目录 | `.qa-artifacts/layer2/`（本机临时，不入库） |

### 1.1 截图（每一步）

| 截图 | 内容 |
| :--- | :--- |
| `PKG03-01-room-created.png` | 新建房间「PKG03 空间编辑 53144」，`3.6 × 3.0 m` |
| `PKG03-02-room-reordered.png` | 房间上移重排（`464,466,465`）已落库 |
| `PKG03-03-furniture-added.png` | 放置 `drawer_unit` 家具（自动生成默认抽屉） |
| `PKG03-04-size-changed.png` | 家具尺寸改为 `1.2 × 1.1 × 0.6 m`（贴地 y 同步 0.55） |
| `PKG03-05-rotated-90.png` | 旋转到 `rotationY = 90°` |
| `PKG03-06-compartments.png` | 抽屉 A/B 新建 + 重排 + 删除 A（含级联物品） |
| `PKG03-07-drag-snapped.png` | 3D 视口拖拽后落点 `(1.50, -0.90)`，x/z 均为 0.05m 整数倍 |
| `PKG03-08-after-restart.png` | 杀 App 重启后重新进入房间，家具/抽屉顺序一致 |
| `PKG03-09-final.png` | 重启后最终态 |

### 1.2 最后一次运行的实测日志（节选）

```text
[PKG03] APK=...app-debug.apk sha256=eb553bc00a407184896d788f469e6ff6ea5c3adb647674141a6950ef51ba9a9c AVD=Medium_Phone_API_37.0 deviceApiBase=http://10.0.2.2:8081/api/v1
[PKG03] 设备：model=sdk_gphone64_x86_64 release=16 sdk=36 wm=Physical size: 1080x2400 density=Physical density: 420 webview="Current WebView package (name, version): (com.google.android.webview, 133.0.6943.137)"
[PKG03] QA 账号 username=qa2pkg03ibi921 householdId=1240 起始 roomId=465 furnitureId=2266
[PKG03][1/8] 新建房间 roomId=466 size=3.6x3 sortOrder=2
[PKG03][2/8] 房间顺序已保存 order=464,466,465
[PKG03][3/8] 放置家具 furnitureId=2267 template=drawer_unit pos=0,0.65,-1.14 size=1.45,1.3,0.72 compartments=1
[PKG03][4/8] 改尺寸后 size=1.2,1.1,0.6
[PKG03][5/8] 旋转后 rotationY=90（90° 步进落库）
[PKG03] 抽屉A 内预置物品 itemId=40123（用于验证删除级联）
[PKG03] 删除抽屉后 itemId=40123 已从快照与 /items 消失（DB 外键级联，无孤儿）
[PKG03][6/8] 抽屉增删改后 compartments=20274:默认储物格,20276:抽屉B
[PKG03][7/8] 拖拽吸附 pos 0,0.55,-0.9 → 1.5,0.55,-0.9（x/z 均为 0.05m 整数倍）
[PKG03][8/8] App 强制停止并重新启动，WebView 重新接管成功
[PKG03] 重启后 UI 房间顺序=464,466,465（与重启前一致）
[PKG03] 重启后真值一致 pos=1.5,0.55,-0.9 size=1.2,1.1,0.6 rotationY=90 compartments=20274,20276
[PKG03] logcat fatal=0 chromiumError=1 contextLost=0
```

logcat 业务关键行（`adb logcat -d | grep space-edit`）：

```text
I Capacitor/Console: Msg: [space-edit] room created id=466 name=PKG03 空间编辑 53144
I Capacitor/Console: Msg: [space-edit] room order saved: 464,466,465
I Capacitor/Console: Msg: [space-edit] furniture created id=2267 room=466 template=drawer_unit
I Capacitor/Console: Msg: [space-edit] furniture updated id=2267 rotation=0 pos=0,0.55,-1.2 size=1.2,1.1,0.6
I Capacitor/Console: Msg: [space-edit] furniture updated id=2267 rotation=90 pos=0,0.55,-0.9 size=1.2,1.1,0.6
I Capacitor/Console: Msg: [space-edit] compartment created id=20275 furniture=2267 name=抽屉A
I Capacitor/Console: Msg: [space-edit] compartment created id=20276 furniture=2267 name=抽屉B
I Capacitor/Console: Msg: [space-edit] compartment order saved: 20274,20276,20275
I Capacitor/Console: Msg: [space-edit] compartment deleted id=20275 (cascade items)
I Capacitor/Console: Msg: [space-edit] furniture updated id=2267 rotation=90 pos=1.5,0.55,-0.9 size=1.2,1.1,0.6
I Capacitor/Console: Msg: [space-edit] furniture drag persisted id=2267 pos=1.50,-0.90 (grid 0.05m + wall snap)
```

> `chromiumError=1` 是 Chromium 自身的 `variations_seed_loader.cc(39)] Seed missing signature.`，与本功能无关；
> `fatal=0`、`contextLost=0`。

## 1.3 attempt 1 失败原始证据（基础设施失败，非用例失败）

首轮 CI 的 `CI E2E & Security` 与 `CI Server` 各有 1 个 job 失败；重跑后全绿。为了不只写「rerun 后转绿」，
这里保留 **attempt 1 的原始报错行**与 **只重跑失败 job 的证据**。

| 工作流 | run / attempt 1 失败 job | 失败步骤 | attempt 2 结果 |
| :--- | :--- | :--- | :--- |
| `CI E2E & Security` | [run 48693610365](https://github.com/asahouse/StowNest/actions/runs/48693610365) · [job 149675022059](https://github.com/asahouse/StowNest/actions/runs/48693610365/job/149675022059) | `Build and start StowNest API (dev profile with E2E rate-limit overrides)` | `pass`（18m26s） |
| `CI Server` | [run 48693610394](https://github.com/asahouse/StowNest/actions/runs/48693610394) · [job 149675021683](https://github.com/asahouse/StowNest/actions/runs/48693610394/job/149675021683) | `Run Testcontainers integration tests (failsafe via verify)` | `pass`（1m33s） |

### A. e2e：Maven Central 429（原始行）

```text
2026-12-11T01:52:56.7160040Z [INFO] Downloading from central: https://repo.maven.apache.org/maven2/org/apache/maven/plugins/maven-jar-plugin/3.5.1/maven-jar-plugin-3.5.1.pom
2026-12-11T01:53:27.2848326Z [INFO] BUILD FAILURE
2026-12-11T01:53:27.2854071Z [ERROR] Plugin org.apache.maven.plugins:maven-jar-plugin:3.5.1 or one of its dependencies could not be resolved:
2026-12-11T01:53:27.2856215Z [ERROR] 	The following artifacts could not be resolved: org.apache.maven.plugins:maven-jar-plugin:pom:3.5.1 (absent): Could not transfer artifact org.apache.maven.plugins:maven-jar-plugin:pom:3.5.1 from/to central (https://repo.maven.apache.org/maven2): status code: 429, reason phrase: Too Many Requests (429)
2026-12-11T01:53:27.3094075Z ##[error]Process completed with exit code 1.
```

### B. IT：Testcontainers Ryuk 容器启动失败（原始行）

```text
2026-12-11T01:53:04.4562889Z 01:53:04.439 [main] ERROR tc.testcontainers/ryuk:0.14.0 -- Could not start container
2026-12-11T01:53:04.4564341Z com.github.dockerjava.api.exception.InternalServerErrorException: Status 500: {"message":"failed to set up container networking: driver failed programming external connectivity on endpoint testcontainers-ryuk-eb07a450-09c3-4989-aae6-94558a9d0aeb (916c40495a5f9e1152846bdea12d7c449ad7f6f2d10acc3352e165fc3c6933e9): failed to start userland proxy for port mapping 0.0.0.0:32768:172.17.0.2:8080/tcp: timed out starting the userland proxy"}
2026-12-11T01:53:04.5143284Z [ERROR] Tests run: 11, Failures: 0, Errors: 11, Skipped: 0, Time elapsed: 19.92 s <<< FAILURE! -- in com.stownest.api.it.PhotoScanAiIT
2026-12-11T01:53:04.5159175Z Caused by: org.testcontainers.containers.ContainerLaunchException: Container startup failed for image testcontainers/ryuk:0.14.0
2026-12-11T01:53:04.5228425Z Caused by: org.rnorth.ducttape.RetryCountExceededException: Retry limit hit with exception
2026-12-11T01:53:04.5231799Z Caused by: org.testcontainers.containers.ContainerLaunchException: Could not create/start container
2026-12-11T01:53:05.1988452Z [INFO] BUILD FAILURE
2026-12-11T01:53:05.2424423Z ##[error]Process completed with exit code 1.
```

> 本次实际错误是 **Docker userland proxy 端口映射 30s 连接超时**（没有出现 `port is already allocated`）；
> Ryuk 没起来后，所有 IT 都在 `AbstractStownestIT` 静态初始化阶段报 `ExceptionInInitializerError`，
> 所以 `PhotoScanAiIT` 的 11 条是 `Errors: 11`，不是断言失败（`Failures: 0`）。

### C. 重跑命令与「只重跑失败 job」证据

实际执行（两条都只针对失败 job；没有对已通过 job 重跑，也没有改代码 / 放宽断言 / 重刷基线）：

```powershell
gh run rerun 48693610365 --failed   # CI E2E & Security
gh run rerun 48693610394 --failed   # CI Server
```

attempt 2 的 job 启动时间证明只重启了失败 job（已通过的 security / e2e-visual-golden / Unit & architecture
仍是首轮 `01:52:11Z` 的启动时间，没有被重新执行）：

```text
# CI E2E & Security (attempt 2)
e2e                 2026-12-11T01:57:17Z → 2026-12-11T02:15:43Z  success   ← 首轮失败，重跑
security            2026-12-11T01:52:11Z → 2026-12-11T01:52:30Z  success   ← 首轮通过，未重跑
e2e-visual-golden   2026-12-11T01:52:11Z → 2026-12-11T01:56:33Z  success   ← 首轮通过，未重跑

# CI Server (attempt 2)
Testcontainers integration tests (verify)  2026-12-11T01:57:19Z → 2026-12-11T01:58:52Z  success  ← 首轮失败，重跑
Unit & architecture tests + image build    2026-12-11T01:52:11Z → 2026-12-11T01:53:47Z  success  ← 首轮通过，未重跑
```

### D. 结论

- 两处失败都是**基础设施失败**（Maven Central 限流 429 / Docker userland proxy 建网超时），
  不是用例或断言失败；已按 `#25` 同口径处置：保留原始报错、只重跑失败 job、不修改测试与门禁。
- 重跑后 PR #40 的 6 项 checks 全部通过；golden 18/18、security、lint-test-build、Unit & architecture 首轮即通过。
- 原始日志可用 `gh run view 48693610365 --attempt 1 --log-failed` 与
  `gh run view 48693610394 --attempt 1 --log-failed` 复核。

## 2. 功能面 → 实现位置

| 功能面 | 实现位置 |
| :--- | :--- |
| 房间增 / 删 / 改（名称、宽深、面积重算） | 后端 `SpaceController#createRoom / updateRoom / deleteRoom` + `SpaceDomainService#updateRoom / deleteRoom`；前端 `SpaceEditSheet.vue` 房间 tab + `useSpaceStore#createRoom / updateRoom / deleteRoom` |
| 家具增 / 删 / 改（名称、简称、尺寸） | `SpaceController#createFurniture / updateFurniture / deleteFurniture`；`SpaceDomainService#updateFurniture / deleteFurniture`；`SpaceEditSheet.vue` 家具 tab |
| 抽屉增 / 删 / 改 | `SpaceController#createCompartment / updateCompartment / deleteCompartment`；`SpaceDomainService` 同名方法；`SpaceEditSheet.vue` 抽屉 tab |
| 级联删除（家具/抽屉/物品，不留孤儿） | 依赖 V1 schema 的 `furnitures.room_id`、`compartments.furniture_id/parent_id`、`items.compartment_id` `ON DELETE CASCADE`；业务层只删根节点并 `bumpSnapshotVersion`（`SpaceEditDomainServiceTest` + 端侧 itemId=40122 实测） |
| 3D 拖拽 + 网格/墙体吸附 | `SpaceViewportEngine` 的 `editMode` 分支：射线命中家具后水平面拖拽；`src/engine/spaceLayout.ts#snapFurniturePosition`（0.05m 网格、按旋转后有效占位夹紧、28cm 内贴墙）；松手 `SpaceCanvas#onFurnitureDragEnd → store.commitFurnitureDrag` 落库 |
| 90° 旋转 + 持久化 | `spaceLayout.ts#normalizedRotationY`；`SpaceEditSheet` 的 `90°` / 逆时针按钮 + 收起态 `90°` 按钮；`SpaceDomainService#updateFurniture` 仅接受 `0/90/180/270`（非 90° 倍数返回 400） |
| 重排持久化（房间 / 抽屉） | `PATCH /rooms/reorder` + `PATCH /furnitures/{id}/compartments/reorder`；`SpaceEditSheet` 的 ↑/↓ 按钮；快照按 `sortOrder,id` 返回 |
| 刷新页面 / 重启 App 后一致 | 快照来自服务端 `GET /snapshot`；端侧用例 `am force-stop` + 重启 + 重新接管 WebView 后，UI 房间标签顺序、家具 `90°`/尺寸、抽屉 DOM 顺序与重启前真值逐项相等 |

## 3. 其它自检

| 检查 | 结果 |
| :--- | :--- |
| `pnpm type-check`（apps/mobile） | 通过 |
| `pnpm test`（apps/mobile） | 13 个测试文件 / 120 条通过（新增 spaceLayout 8、store 空间编辑 4、SpaceEditSheet 3） |
| `pnpm build`（apps/mobile） | 通过 |
| `mvn test`（apps/server，单元测试） | BUILD SUCCESS，含新增 `SpaceEditDomainServiceTest` 10 条（含「最后一个房间不可删」） |
| Golden 基线（android-golden + desktop-preview） | 18/18 通过，**未改任何 baseline**（编辑入口收在「空间状态提醒」浮层内，默认首屏无新增可见控件） |
| 红线 | 未放宽 golden 容差、未删除安全扫描、未重刷基线、未 `--update-snapshots`、未改 SSE/隐私/迁移号策略 |

## 4. 已知限制 / 后续

1. 本报告使用 **debug APK + CDP** 取证（release 无 devtools）。release 侧只做了 `pnpm build` 与既有 golden，不包含端侧人工链路。
2. `VITE_E2E_HOOKS=true` 只用于 debug 测试包暴露只读投影探针 `__STOWNEST_VIEWPORT__.getFurnitureScreenPoint`；release 构建不设置该变量，探针不进生产包。
3. Playwright 1.65 连接 Android WebView 需 `connectOverCDP(..., { noDefaults: true })`，否则会因 WebView 不支持 `Browser.setDownloadBehavior` 直接接管失败；已固化在 `tests/e2e-android/src/fixtures.ts`。
4. 新增端点暂未补 API 级 IT（走真实 HTTP + Testcontainers）；当前由 domain 单测 + 端侧真后端证据覆盖。若后续要在 CI 固化，可补 `SpaceEditCascadeIT`。
