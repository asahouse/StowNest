# 「搭空间」（SpaceBuilder）Phase B-3 测试工程与独立复验报告

- **角色**：`StowNest-资深测试工程师`
- **日期**：2026-12-15 / 2026-12-16
- **被测基线**：`origin/master` = `cad31496368cab179ac79d80f3003b50c5edc37b`（B1 PR #63 `0db7afc` + B2 PR #64 `8e5cf79` + 修复 PR #67 `d4834c2`）
- **B3 分支 / head**：`asahouse/space-builder-b3-tests`（PR #66；基于 `cad3149` merge 后复验，最终 head SHA 见 PR #66 checks）
- **关联修复 PR**：`#67`（head `d4834c2`，merge `cad3149`，修复 B3-F1/F2/F3；4/4 checks 绿：e2e 25m9s、golden 2m59s、lint-test-build 45s、security 17s）
- **判据（只读）**：
  - PRD 53 AC：`C:\Users\Benjamin\.orca\bots\3d-2\memory\space-builder-prd-2026-12-15.md`
  - 美术交互/视觉规范：`C:\Users\Benjamin\.orca\bots\3d-5\memory\space-builder-interaction-spec-2026-12-15.md`
  - 可用性红线：`C:\Users\Benjamin\.orca\bots\3d-5\memory\issue41-usability-spec.md`（v1.3.1）
  - 架构评审：`C:\Users\Benjamin\.orca\bots\3d-3\memory\arch-review-space-builder-2026-12-15.md`
  - 前置准备：`C:\Users\Benjamin\.orca\bots\3d-4\memory\space-builder-test-plan-2026-12-15.md`
- **范围纪律**：本分支仅改 `tests/**`、`docs/qa/**`；未修改 `apps/mobile/src/**`、`apps/server/**` 产品代码。发现的产品缺陷回报 PM，由开发线独立修复 PR 合入后再复验转绿。

---

## 0. Go / No-Go 结论

**独立复验结论：Go（阻断项 = 0）** —— 在 `cad3149`（B1 PR #63 + B2 PR #64 + 修复 PR #67 `d4834c2`）上复跑：
- 3 个实测产品缺陷（B3-F1 KeyboardBar / B3-F2 360dp coach 遮挡 / B3-F3 新家具自动选中竞态）已由 PR #67 修复并**全部转绿**（假红前后证据见 §4 与 `docs/qa/artifacts/20261216-space-builder-b3/defects-and-fix-evidence.md`）；
- 静态守卫（含反证）、golden 16 tests / 24 baselines 全量对账、mobile vitest 259 + type-check + guards + 主 chunk 206,536 B、CSP/探针；Android 层 2 spec 19 7/7 + 15-space-edit；
- Web 全量本地跑：**388 passed / 1 failed / 1261 skipped（34.5m）**，唯一失败为既有 `specs/03-offline-fallback.spec.ts`「半死 (a)」本机 120s 用例超时（与本次改动无关；孤立重跑 14.8s 通过；同一套件在修复 PR #67 的 CI e2e 25m9s 全绿）；PR #66 最终 CI checks 结果见 PR 页/PM 回报。

**遗留**：本机全量出现的 spec03 半死(a) 超时 flake 已记录（非本次改动引入）；层 1 签名 APK/发版检查（B4）与其余 Android 既有 specs 全量回归列为后续。详见 §5。

---

## 1. B3 测试工程交付清单（仅 tests/** + docs/qa/**）

### 1.1 既有用例最小前置适配（B1 注册空屋企 / B2 入口收编）
| 文件 | 变更 | 说明 |
| :--- | :--- | :--- |
| `tests/e2e-android/src/qa-data.ts` | 注释更新（B1 后注册只建空白屋企）；仍用 `defaultHouseholdId` 随后经 API 建最小房间+家具 | 夹具本身无需改，断言只加不减 |
| `tests/e2e-android/specs/05-item-a5.spec.ts` | 注释更新；保持显式点目标房间标签再点 pin | 不依赖 starter 主卧 |
| `tests/e2e-android/specs/15-space-edit.spec.ts` | `openSpaceEditor` 经同一任务层内 `builder-advanced-entry` 进高级编辑二级页，断言 `data-builder-mode="wizard"→"advanced"` 与 `space-builder-advanced-panel` | 保留全部原 PKG-03 业务断言（房间/家具/抽屉 CRUD、拖拽吸附、90° 旋转、杀 App 重启一致） |
| `tests/e2e/specs/09g-b-group-keyboard.spec.ts` | B8 44dp 扫描：先量 `spaceEdit` 向导（wizard），再进高级编辑二级页（advanced）量一遍 | 两处 <44dp 覆盖都不丢 |
| `tests/e2e-android/specs/02-auth-a2.spec.ts` | 替换已移除的 `waitForViewportSettled(600)` → `waitForViewportIdle(ui)` | 修复 master 上既有 TS 类型错误（e2e-android type-check 恢复 0 错误） |

### 1.2 新增测试
| 文件 | 内容 |
| :--- | :--- |
| `tests/e2e-android/specs/19-space-builder.spec.ts` | 端侧层 2（Android 模拟器 + debug APK + 真后端 18080，`workers=1`）7 条：<br>① OWNER 空白家 E0-B→Step1（4+4 手柄 ≥44dp、预设不写库、标尺同帧、下一步 POST 落库 4.2×3.6）→Step2（6 款托盘、放家具、尺寸 +0.05 回读）→Step3（增格、快命名「常备药」、一键均分高度差 ≤0.011、完成引导双 CTA ≥44dp、回读快照）；<br>② CP-02/03 收纳格删除：含物品确认层展示件数=1、取消零删除、确认级联清物品、最后一格删除被阻止且快照仍 1 格；<br>③ PRD §4.1 新家具自动选中（修复后转绿）；<br>④ E0-C 有房无家具旧文案消失 + CTA 直达 Step 2；<br>⑤ 一键加载示例家（空白屋企可见可用 → 1 房「示例客厅」5.0×4.5 + 2 家具 drawer_unit/wardrobe_tall + 2 物品，入口随后消失）；<br>⑥ VIEWER 只读（E0-C CTA 原生 disabled + aria-disabled + 中文提示、顶栏无入口）；<br>⑦ ST-05 硬件返回键（`adb input keyevent 4`）+ dirty 弹 `[data-unsaved-confirm]`（取消保留草稿/放弃零写请求）。 |
| `tests/e2e/specs/11-space-builder-states.spec.ts` | Web 状态/可用性补测（`android-standard` 固定 project）：<br>① 静态守卫 `guard:space-builder`；② AC-ENT-05 E0-A 无屋企内联新建（非法名禁用零写请求 → 成功直达 Step 1）；③ AC-ST-03 409 冲突提示条 + 无幽灵家具；④ AC-ST-08 WebGL 不可用 2D fallback 可见 + 面板可改尺寸并提交；⑤ AC-ST-06 键盘态 `data-kb=open` + 48dp KeyboardBar（修复后转绿）；⑥ AC-UX-08 360×640/360×800 × 100/115/130% 无横向溢出、overlay 可点控件 ≥44dp、`.text-body` 实测 14/16/18、3D 标尺可见；⑦ 360dp coach 遮挡 6 组合（修复后 overlap=0 转绿）。 |
| `tests/e2e/scripts/guard-space-builder.mjs` | 新静态守卫：TaskLayer 6 任务层+none、每个 `data-overlay-task="<task>"` 在 `.vue` 恰 1 处、`data-testid="space-edit-sheet"` 恰 1 处、无 `spaceBuilderOpen`/`activeOverlay` 散装布尔、无「捏空间」、`FURNITURE_TEMPLATES` 恰 6 款、`layoutSource` 三端一致（前端类型/V9 迁移 CHECK/docs 04）、零 `.glb`。违规逐条 `文件:行号` 输出，无白名单。 |
| Golden 新增 3 状态 | `05-visual-golden-screenshots.spec.ts` 增补 State 10/11/12（`10-space-builder-step1` / `11-space-builder-step2` / `12-space-builder-step3`），同步 `support/golden-counts.ts`、`scripts/assert-golden-report.mjs` 与 `tests/e2e/README.md`（24 基线 / 16 用例）；6 张 win32 新基线 + 三图/ sha256 / 对账证据目录 `docs/qa/artifacts/20261216-space-builder-b3-golden/`。 |

### 1.3 静态守卫反证（违规 → 红并指行号 → 还原 → 绿）
- `guard:space-builder`：在 `apps/mobile/src/components/SpaceBuilderSheet.vue` 临时复制 `data-overlay-task="spaceEdit"` 到 `data-testid="space-edit-sheet"` 节点 → **exit 1**，输出 `SpaceBuilderSheet.vue:777, SpaceBuilderSheet.vue:785 [overlay-root-unique] data-overlay-task="spaceEdit" 在 .vue 应恰 1 处，实际 2 处`；还原后 exit 0 `[guard:space-builder] OK 全部命中 = 0`。
- `guard:touch-targets`（新增组件被覆盖）：把 `builder-step1-next` 的 `min-h-[48px]` 临时改为 `min-h-[30px]` → **exit 1**，输出 `src\components\SpaceBuilderSheet.vue:1123 <button[data-testid="builder-step1-next"]> min-h=30px <44`；还原后 exit 0「全量扫描 <44 命中 = 0 ✓」。

---

## 2. PRD 53 AC 覆盖映射（B3 实测口径）

| AC 组 | 覆盖情况（B3 自动化/实测） | 证据/备注 |
| :--- | :--- | :--- |
| ENT-01~07（7） | ENT-01 静态守卫 overlay 唯一根 + 09 矩阵回归；ENT-02 E0-B/E0-C/顶栏入口步（Android 19 + web 10）；ENT-03 E0-A/B/C CTA（Android 19/20 + web 10/11）；ENT-04 coach 不自动弹层/关闭标记（web 10）+ 遮挡断言（web 11，修复后转绿）；ENT-05 E0-A 内联建屋企（web 11）；ENT-06 权限 OWNER/ADMIN vs MEMBER/VIEWER（web 10 + Android 19 VIEWER）；ENT-07 降权/403 由 store 单测 + web 409/403 补测（见 §3）覆盖 | 已转绿（PR #67；6 组合 overlap=0.0px² / hitDismiss=true） |
| RM-01~08（8） | 引擎纯函数单测（边界 1.50–12.00、0.10/0.05 吸附、标尺、缩房出界阻断、5 预设）；Android 19 实测 4 角+4 边手柄计数与 ≥44dp、预设标尺同帧、下一步才 POST 落库；web 11 360dp 标尺可见 | 拖拽锁相机/单手势 PATCH ≤1 由引擎/store 单测；未在端侧做拖手柄手势（受模拟器 3D 合成限制） |
| FR-01~08（8） | 托盘 6 款无 P1 三款 + 单行（web 10 + Android 19 文本断言 + 单测）；模板放置/尺寸微调 +0.05 真值回读（Android 19）；新家具自动选中（Android 19，修复后转绿）；碰撞/贴墙/旋转/吊柜 y=1.75 由 `spaceBuilder.spec.ts` 单测；删除确认/操作条 44dp 见单测+既有 09g B8 | 已转绿（PR #67；真机 7/7 passed） |
| CP-01~06（6） | 单测覆盖均分几何/最大格数/删最后一格/名称校验/快捷标签；Android 19 实测增格、快捷命名「常备药」、一键均分高度差 ≤0.011、完成引导双 CTA ≥44dp、3D 高亮 `data-highlighted-compartment` 计数=1；**B3 新增端侧 CP-02/03**：含物品删格确认层展示「1 件物品」、取消零删除、确认级联清物品（/items 与快照均消失）、删最后一格被阻止（toast「至少保留一格收纳空间」+ 快照仍 1 格） | 均分几何细节/最大格数边界仍以纯函数单测为主 |
| ST-01~10（10） | 离线阻断（web 10）；409 冲突保留草稿/无幽灵（web 11 + store 单测）；401/403 由 store 单测（web 11 另补 401/403 用例，见 §3）；500 回滚（store 单测）；ST-05 未保存确认（web 单测 + Android 19 硬件返回键）；ST-06 键盘态（web 11，修复后转绿）；ST-07 串行/disabled（store 单测）；ST-08 2D fallback（web 11）；ST-09/10 忙碌/401 由单测 + 补测 | 已转绿（PR #67；spec 11 9/9 passed） |
| UX-01~09（9） | 静态守卫 touch-targets/text-tokens/text-token-ancestors/z-index/guard:space-builder 全绿（含反证）；运行时 web 11 实测 360×640/360×800 × 100/115/130% 无横向溢出、overlay 控件 ≥44dp、`.text-body` 14/16/18；既有 09 矩阵（6 层有序切换/重入）+ 09g B8（向导+高级两处 44dp）；Pin/status strip 由既有 09 套件回归 | 360dp coach 遮挡已转绿（6 组合 overlap=0.0px²、≥44dp） |
| SC-01~05（5） | SC-01/02：`layoutSource` 三端枚举一致（静态守卫）+ 前端 `normalizeLayoutSource/layoutSourceLabel` 单测 + B1 IT（V9 迁移/缺省 MANUAL/非法 400/显式 ESTIMATED/SCANNED 回读）；SC-03/04 为 M3/M4 接入时接口（本期仅契约/字段/架构评审确认）；SC-05 静态守卫零 `.glb`、无新增 AR SDK/域名（依赖/配置复核） | SC-03/04 本期不要求全量 UI（架构评审 §5 口径） |

---

## 3. 执行结果与证据

### 3.1 后端（B1 已合入 `origin/master`）
- 环境：Windows / JDK 25（`C:\Program Files\Microsoft\jdk-25.0.1.8-hotspot`，Maven release 21）/ Docker 真 Testcontainers（PG17 pgvector + Redis 7）；新库 `stownest_b3` Flyway 成功 V1→V9（含 `V9__space_layout_source.sql`）。
- `./mvnw.cmd -B test`：**BUILD SUCCESS**；surefire **22 suites / 139 tests / 0 errors / 0 skipped / 0 failures**。
- `./mvnw.cmd -B -pl stownest-api -am verify`：**BUILD SUCCESS**（2 min 48 s；合并 `cad3149` 后最终复跑再次 BUILD SUCCESS）；failsafe **13 类 / 67 tests / 0 errors / 0 skipped / 0 failures**，含 `SpaceBuilderPhaseB1IT` 6 条（注册空屋企、V9 layoutSource、rotationY 契约、吊柜 y=1.75 等）与 `HouseholdLifecycleIT` 11 条等；`failsafe-summary.xml: completed=67 skipped=0`。
- 契约文档核对：`docs/02/03/04` 与 B1 实现一致（V9、layoutSource 三枚举/缺省/400、rotationY、注册空屋企）。

### 3.2 移动端（B2 已合入）
- `pnpm type-check`：exit 0。
- `pnpm test`：**27 test files / 259 tests passed**（B2 22+12，PR #67 追加 3 条竞态/键盘/避让测试）。
- 静态守卫（全绿）：`guard:icon-keys`、`guard:z-index`、`guard:text-tokens`、`guard:text-token-ancestors`、`guard:touch-targets`（<44 命中 0）；新 `guard:space-builder` 全绿 + 反证见 §1.3。
- `pnpm build`：主 chunk `dist/assets/index-BBBVFsER.js` = **206,536 B**（≤ 225,280 B 门禁；未改门禁）；`guard:prod-probes` 通过（`__stowTest`/`e2eStateOverrides` 0 命中、无 dev/e2e chunk）；`guard:space-builder` OK。

### 3.3 Golden 治理（独立复核 B2 06 重定 + 新增 3 态）
- 环境：Windows（win32 基线平台）、Playwright 1.65.2、Vite 5173，无后端；`--project=android-golden --project=desktop-preview`。
- 全量 `--update-snapshots` 对账（merge `cad3149` 后再次复跑）：全部 24 张基线 **sha256 逐个一致（diff 行数 = 0，0 修改 / 0 像素变化）**；既有 18 张与新增 6 张（State 10/11/12 × 2 视口）均稳定。
- 正常回归（不带 update，最终 merge 后）：**16 passed（2.0 min）**，`aggregate captured=24/24 failed=0 missing=0 skipped=0`；CI PR #66 的 `e2e-visual-golden` job 亦通过（3m48s，24 baselines）。
- `assert-golden-report.mjs` 输出：`golden projects=android-golden+desktop-preview expectedSnapshots=24`、`android-golden tests=8/8`、`desktop-preview tests=8/8`、`stats: expected=16 skipped=0 unexpected=0 flaky=0`、`OK: 16 golden tests / 24 win32 baselines executed across android-golden + desktop-preview, 0 skipped.`
- 容差 `maxDiffPixelRatio=0.015` 未改；未用 `ignoreSnapshots`/skip/删步骤换绿。
- 证据：`docs/qa/artifacts/20261216-space-builder-b3-golden/`（README、`SHA256SUMS.txt`、每状态每视口 expected/actual/diff 三图）；B2 06 重定证据保留在 `docs/qa/artifacts/20261216-space-builder-golden/README.md`。

### 3.4 Web E2E（`tests/e2e`，真后端 18080 + Vite 5173，`E2E_REQUIRE_BACKEND=1`）
- 启动环境：`SERVER_PORT=18080` + 新库 `stownest_b3`（Vite proxy 8080 经临时 TCP 转发→18080，避免共享旧 jar）；`/actuator/health` UP、日志 `SSE heartbeat configured heartbeat=25000ms`；4 个限流 env=400。
- 起跑契约：日志含 `[backend-contract] OK 后端契约标识齐全且一致（/actuator/info 无 build SHA → 走 SSE connected 契约判别）`、`heartbeatMs=25000（期望 25000）`、前端消费逻辑命中。
- **最终本地全量**（合并 `cad3149` 后，fresh DB `stownest_b3`，Vite 5173 + 压钟 Vite 5175 + MockSse 8123，emulator 已停以避免资源抖动）：
  - 命令：`STOWNEST_E2E_URL=http://127.0.0.1:5173 STOWNEST_E2E_API_BASE=http://127.0.0.1:18080 STOWNEST_E2E_COMPRESSED_URL=http://127.0.0.1:5175 STOWNEST_E2E_MOCK_ORIGIN=http://127.0.0.1:8123 E2E_REQUIRE_BACKEND=1 node ./node_modules/@playwright/test/cli.js test --grep-invert "Lane D Visual QA" --reporter=list,json`
  - 起跑契约：日志含 `[backend-contract] OK 后端契约标识齐全且一致（/actuator/info 无 build SHA → 走 SSE connected 契约判别）`、`heartbeatMs=25000`、前端消费命中。
  - 结果：**388 passed / 1 failed / 1261 skipped（34.5 min）**；唯一失败为既有 `specs/03-offline-fallback.spec.ts:212`「半死 (a)」在本机全量下 120s 用例超时（快照停在重连中；孤立重跑 14.8s passed，同一套件在 PR #67 CI `e2e` job 25m9s passed），非本次 B3 改动引入的逻辑失败；其余 spec 零 red。
  - 新增/修改 spec（均通过）：`10-space-builder.spec.ts` **5 passed**（B2 原 4 + PR #67 增 360dp coach 避让）；`11-space-builder-states.spec.ts` **9 passed**（含 AC-ST-06 KeyboardBar、AC-ENT-04/UX-08 6 组合 overlap=0.0px²/hitDismiss=true/dismiss 44x44、E0-A、409、2D fallback、403、401、360dp×3 档字号）；`09g` B8 3 passed（wizard+advanced）；`02-sse` 1 passed（补「等账号切换完成」后稳定）。
  - 注：`tests/e2e` 全量跑会改写历史取证 `docs/qa/artifacts/20261212-a-group-overlay/screens/*.png`，已按既有约定 `git checkout HEAD --` 还原不纳入本 PR。

### 3.5 Android 端侧层 2（模拟器 + debug APK + 真后端 18080）
- 设备/构建信息（最终 `cad3149` 构建；证据 `docs/qa/artifacts/20261216-space-builder-b3/android-summary.txt`）：
  - AVD：`Medium_Phone_API_37.0`（`sdk_gphone64_x86_64`，Android 17 / SDK 37，1080×2400，density 420，WebView `com.google.android.webview 145.0.7632.218`）；
  - debug APK：`apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`，size **18,835,697 B**，**sha256 `a957d24210393a93ba871f46b37ef09e408f96e06bf556a3cabba6865ae56279`**；构建时 `android.allowMixedContent=true (debug)`（issue #22），`VITE_API_BASE_URL=http://10.0.2.2:18080/api/v1`、`VITE_E2E_HOOKS=true`；直连宿主机 18080（不使用 8443 反代）。
- `tests/e2e-android` type-check：0 错误（修复既有 02-auth-a2 的 `waitForViewportSettled` 失效调用）。
- `19-space-builder.spec.ts`（7 条）：**7 passed（45.2 s）**（最终 merge 后复跑；修复前为 6 passed + 1 failed）：
  - OWNER 空白家主链路（11.8 s；room 203 `主卧` 4.2×3.6，furniture 2004，compartments `20004:默认储物格,20005:常备药`，logcat fatal=0 / chromiumError=0 / androidRuntime=0；无临时点行绕过，新家具自动选中）；CP-02/03 删格含物品确认与最后一格阻止（8.0 s）；PRD §4.1 自动选中（4.4 s）；E0-C（4.1 s）；示例家（6.7 s，room 207 `示例客厅`、家具 2007/2008、物品 26/27）；VIEWER 只读（4.3 s）；ST-05 硬件返回 dirty 确认（4.9 s）。
  - 修复前 F3 证据：row `data-selected="false"`、`builder-furniture-actions` 不存在（见 §4 B3-F3）。
- `15-space-edit.spec.ts`（适配经 `builder-advanced-entry` 进高级编辑）：**PASS（29.8 s）**，整链真值一致（房间顺序/尺寸/旋转 90°/抽屉级联删/拖拽吸附 0.05 网格/杀 App 重启一致；logcat fatal=0、contextLost=0；`chromiumError=1` 为既有良性日志/未在断言内）。
- 说明：层 1 签名 release APK 闸门与 v0.2.0-m2.2 发版前检查由 B4 承接（尚未签核）。

---

## 4. 缺陷记录与修复复验（B3 实测发现 → PR #67 修复 → 转绿）

### B3-F1（P1，阻断 AC-ST-06）搭空间键盘态缺 48dp sticky KeyboardBar
- **复现**：`tests/e2e/specs/11-space-builder-states.spec.ts`「AC-ST-06 键盘态」（Vite dev + Android-standard 412×915）。打开 Step 1 → `__stowTest.setKeyboardInset(280)` → 聚焦 `builder-room-name`；断言 `html[data-kb="open"]` 成立，但 `[data-kb-bar]` element(s) not found（10 s timeout）。
- **根因（只读源码）**：`KeyboardBar.vue` 仅在 `ItemLifecycleSheet.vue:509` 挂载；`SpaceBuilderSheet.vue:608` 只做 `registerEditSession`，模板内无 `<KeyboardBar />`。
- **期望**：48dp 高保存条贴键盘上沿，左「取消」/中具体字段名（保存房间名 / 保存房间尺寸 / 保存收纳格名称，不得仅「保存」）/右「保存」，左右按钮 ≥44×44，5-Tab 隐藏，输入框与键盘矩形不相交。
- **修复与复验**：PR #67（`d4834c2` / merge `cad3149`）在 `SpaceBuilderSheet.vue` 挂载 `<KeyboardBar v-if="store.overlayTask === 'spaceEdit'" />` 并补齐字段标签；merge 后 `specs/11-space-builder-states.spec.ts` **9/9 passed**，AC-ST-06 断言（data-kb=open、48dp 高度、贴键盘上沿 915-280+2、label=保存房间名/非仅「保存」、取消/保存可见、5-Tab hidden）全部通过。**已转绿**。

### B3-F2（P1，阻断 AC-ENT-04 / AC-UX-08）360dp 下 E0-B 空态卡与 coach 关闭按钮矩形相交/拦截点击
- **复现**：`tests/e2e/specs/11-space-builder-states.spec.ts`「AC-ENT-04/AC-UX-08 360dp：E0-B 空态卡不得遮挡 coach 关闭按钮」。断言口径：dismiss 矩形与 `empty-household-no-room` 相交面积 = 0、`elementsFromPoint(中心)` 命中 dismiss 自身、dismiss 宽高 ≥44dp；覆盖 360×640 / 360×800 × 100/115/130%。
- **修复前实测**（全部 6 组合 overlap>0）：
  - 360×640@100%：overlap=1936px²，dismiss(287,93,44×44)，card(y≈76.8,h=192)，topmost=`empty-household-no-room`；
  - 360×640@115%：overlap=1936px²，topmost=空态卡；
  - 360×640@130%：overlap=1936px²，card(y≈61.8,h=222)，topmost=`<p>`（空态卡内）；
  - 360×800@100%：overlap=748px²，topmost=dismiss；@115% overlap=836px²；@130% overlap=1408px²，topmost=空态卡。
- **修复与复验**：PR #67 在 `SpaceCanvas.vue` 改为 coach 与空态卡同列堆叠（E0-C 仅 coach 形态位置不变，golden 06 不变）；merge 后实测 6 组合全部 **overlap=0.0px²、hitDismiss=true、dismiss 44x44**（`[coach-overlap]` 日志见 `defects-and-fix-evidence.md`），断言通过。**已转绿**。

### B3-F3（P1，阻断 PRD §4.1）真机真后端新放家具不自动选中、操作条不出现
- **复现**：`tests/e2e-android/specs/19-space-builder.spec.ts`「PRD §4.1 新家具自动选中」。真机+真后端（新库 18080）在 Step 2 点 `builder-template-drawer_unit`：家具已落库（快照 furnitures=1，row 可见），但 `data-selected="false"`、`builder-furniture-actions` 不出现；手动点行可选中。
- **根因（只读源码）**：后端先 broadcast SSE `space-changed` 再返回响应（`SpaceController.createFurniture`）；SSE handler 先进入 `withRefreshGate` 的 `refreshActiveSnapshot`；随后 `createFurniture`（`useSpaceStore.ts:2172-2191`）内 `await refreshActiveSnapshot()` 遇 gate busy 走 coalesce **立即 return（不等待 drained，`useSpaceStore.ts:817-834`）** → `selectFurnitureForEdit(String(created.id))` 在尚未刷新出新家具的 rooms 里 `findFurniturePath` 返 null → 自动选中失效。日志证据：`[store] refresh gate busy → coalesce (snapshot-refresh)` → `[space-edit] furniture created id=2269` 后旧选中仍停留在上一件。
- **期望修复**：coalesce 路径可等待（返回 drained promise）或创建后基于响应 id 乐观选中/重试查找；修复后保持「点模板 → 新家具 `data-selected=true` + `builder-furniture-actions` 可见」为验收断言，并验证「SSE 先到触发 refresh gate busy」竞态时序（真机真后端或 store 单测）。主链路临时点行绕过路径届时移除。
- **修复与复验**：PR #67 让 `withRefreshGate` coalesce 路径可等待 drain 完成（保留补跑合并语义）；merge 后真机+真后端 `19-space-builder.spec.ts` **7/7 passed**（自动选中 4.4 s；主链路日志无 KNOWN-DEFECT、无临时点行）。**已转绿**。

---

## 5. 遗留与后续
- **B3-F1/F2/F3 复验完成**：PR #67（`cad3149`）合入后已 merge 并复跑：web spec 11 9/9、Android spec 19 7/7、spec 10 5/5、golden 16/24、mobile 259、guards/build 全绿；PR #66 最终 CI checks 见 PR 页（e2e / golden / security）。
- **本机全量 e2e 1 条既有 flake**：`specs/03-offline-fallback.spec.ts`「半死 (a)」在本地全量（34.5m）下 120s 用例超时（快照重连中），孤立重跑 14.8s 通过且同一套件在 PR #67 CI e2e 25m9s 全绿；未改该既有用例（不删/不放宽）。建议后续观察 CI 稳定性，不阻断 B3。
- **层 1 / 发版（B4 承接）**：v0.2.0-m2.2 版本号递增（PR #65 待验收）、签名 release APK 独立安装/签名/无远程调试三证/归档完整性、V9 迁移备份说明、发布检查单与 run 链接。
- **未在 B3 端侧全量执行的既有 17 个 Android specs**：本轮实跑 19（新）、15（适配）；其余按既有基线未全跑，列为 B4/后续回归注意项（尤其 02/03/04/05/08/11/17）。
- **AC 覆盖口径局限**：RM 手势拖拽/相机锁、FR 3D 拖拽碰撞/旋转回弹、CP 含物品删格 UI 确认层等主要由纯函数/store 单测覆盖，未在模拟器逐项手势复测；SC-03/04（M3/M4 覆盖导入/确认层）按架构评审属 M3 前补齐项，本期只验同构字段与 `layoutSource` 契约。
- **环境注记**：本机共享 8080 无服务，Vite proxy 经临时 TCP 转发到 18080；e2e 使用独立新库 `stownest_b3`（避免旧库测试脏数据污染，Flyway V1→V9 + dev 种子全新）；CI 使用 `docker compose down -v` 同口径。
- **静态守卫接入 CI**：新 `guard:space-builder` 当前由 `11-space-builder-states.spec.ts`（`android-standard`，CI `e2e` job 会执行）与 `tests/e2e/package.json` script 执行；未改 `.github/workflows`（不在允许改动路径），如需独立 `ci-mobile` step 由后续/PM 安排。
