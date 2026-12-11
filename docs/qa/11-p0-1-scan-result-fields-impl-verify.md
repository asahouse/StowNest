# 扫描结果落库口径补齐（P0-1 OBS-1 / OBS-2）· 实现与验证记录

| 项目 | 值 |
| --- | --- |
| 角色 | StowNest 实现 worker（补齐产品定义要求：识别结果落到物品 + 看得见） |
| 基线 | `origin/master 8e88f66`（含 PR #27/#28/#29） |
| 交付分支 | `asahouse/scan-result-fields` |
| 来源 | `docs/qa/10-stage3-scan-flow-android-verify.md` §2/§3 的 OBS-1 / OBS-2 |
| PO 判定 | 产品定义要求（icon/bbox/数量/过期落库），**只要求「落下去 + 看得见」，不追识别精度** |
| 结论 | 后端契约 + 前端带值 + 候选 bbox 框选呈现 + 端侧强断言全部实现，本地全量绿，AVD 上 spec 实跑 **连续 2 轮 1 passed**（APK `sha256=17c7211d…1cce` 两次构建字节相同） |

---

## 1. 改了什么（口径一句话：候选的 `icon`/`quantity` 现在会跟着入库请求落库，候选 `bbox` 在候选缩略图上以 DOM 框呈现）

### 1.1 后端（`stownest-api` / `stownest-domain`）

| 文件 | 变更 |
| --- | --- |
| `api/controller/ItemController.java` | `CreateItemRequest` 追加可选 `iconKey`、`quantity`（`@Min(1) @Max(999)` 走既有 `BAD_REQUEST` 400），并透传给领域服务；既有 6 参构造器保留 |
| `domain/util/ItemIconKeys.java`（新增） | 图标键白名单**服务端唯一真源**：核心 20 键（`ITEM_ICON_WHITELIST`）+ 扩展 17 键（`EXTENDED_ICON_PALETTE`）= **37 键**；`normalize()` 只放行白名单内键，其余返回 `null` |
| `domain/service/ItemDomainService.java` | 新增 11 参 `createItem(...)`；`icon = 白名单命中 ? 候选值 : (expireAt != null ? 'sparkles' : 'package')`，`quantity = clamp(候选值 ?? 1, 1, 999)`；8/9 参旧签名全部委托到新签名（旧调用点零改动） |

**零 DDL**：`items.icon VARCHAR(32) NOT NULL DEFAULT 'package'`、`items.quantity INT NOT NULL DEFAULT 1` 在 `V1__init_schema.sql` 已存在，`ai_bbox_json` 列也已在库（本期不写入），因此**迁移号不动**（当前最高仍为 `V7__activity_logs_audit_retention.sql`）。

### 1.2 前端（`apps/mobile`）

| 文件 | 变更 |
| --- | --- |
| `services/apiClient.ts` | `createItem` 载荷追加可选 `iconKey` / `quantity`（文档化缺省语义） |
| `stores/useSpaceStore.ts` | `addItem` 载荷追加 `iconKey?` / `quantity?`；online 路径只在有值时透传（`undefined` 被 `JSON.stringify` 丢弃 → 旧路径请求体逐字节不变）；mock/offline 路径用候选值落内存模型，缺省仍 `expireAt ? 'sparkles' : 'package'` / `1` |
| `constants/itemIconRegistry.ts` | 新增 `ITEM_ICON_EXTENDED_KEYS` / `ITEM_ICON_ACCEPTED_KEYS`（37 键）/ `isAcceptedItemIconKey()`；`resolveItemIconKey` 等既有导出**未改语义** |
| `components/PhotoScanModal.vue` | ① 真候选列表（`ai-candidate-<i>`）：缩略图 + **DOM 层 bbox 框选高亮**（绝对定位百分比，零 WebGL，不可点击编辑）；`bbox` 缺失/长度≠4/越界/零面积 → **不渲染任何框**；② 表单新增「数量」输入（`quantity-input`）与图标选择器（`icon-option-<key>`，20 核心键）；③ 点选候选一次性回填名称/分类/过期天数/换季/图标/数量，用户改后**以输入为准**；④ 未选图标/数量则**不传**这两个字段（旧路径零回归）；⑤ 无真候选时回退原有静态预设，行为不变 |

### 1.3 契约与端侧

| 文件 | 变更 |
| --- | --- |
| `docs/04-api-contract.md` | 新增 §5.2「入库请求体 `CreateItemRequest`」字段表（类型/必填/缺省值/校验与落库口径）、白名单口径、`bbox` 不入库说明、零回归说明；§6 候选字段补 `icon` 与「bbox 仅前端渲染」 |
| `tests/e2e-android/specs/14-scan-flow.spec.ts` | OBS-1/OBS-2 从「按产品现状断言」改为**强断言**（详见 §4） |
| `tests/e2e-android/README.md` | 新增 §6：AVD 上如何验证（前置、一条命令、期望日志、三条真值链路、强断言清单） |

---

## 2. 后端证据（`apps/server`）

```console
$ ./mvnw.cmd -pl stownest-api -am verify
[INFO] Building StowNest Server 0.1.0-SNAPSHOT                            [1/7]
...
[INFO] Building StowNest API 0.1.0-SNAPSHOT                               [7/7]
[INFO] Results:  Tests run: 46, Failures: 0, Errors: 0, Skipped: 0        # stownest-api 单测
[INFO] Running com.stownest.domain.util.ItemIconKeysTest
[INFO] Tests run: 3, Failures: 0, Errors: 0, Skipped: 0
[INFO] Running com.stownest.domain.service.ItemCreateIconQuantityTest
[INFO] Tests run: 5, Failures: 0, Errors: 0, Skipped: 0
[INFO] Tests run: 61, Failures: 0, Errors: 0, Skipped: 0                  # stownest-domain 单测
[INFO] Tests run: 5, Failures: 0, Errors: 0, Skipped: 0 -- in com.stownest.api.it.ItemCreateIconQuantityContractIT
[INFO] Tests run: 5, Failures: 0, Errors: 0, Skipped: 0 -- in com.stownest.api.it.ItemCreateSeasonalContractIT   # 既有契约用例仍绿
[INFO] Tests run: 11, Failures: 0, Errors: 0, Skipped: 0 -- in com.stownest.api.it.PhotoScanAiIT
[INFO] Results:  Tests run: 55, Failures: 0, Errors: 0, Skipped: 0        # 全部 IT（Testcontainers: PG17+pgvector / Redis7）
[INFO] BUILD SUCCESS
[INFO] Total time:  01:09 min
```

新增用例覆盖：

- `ItemIconKeysTest`：白名单规模（20+17=37、无重叠、kebab-case）、`normalize` 边界（空白/大小写/未收录/超长 200 字符 → `null`）、**与前端 `itemIconRegistry.ts` 同源校验**（核心键顺序一致、扩展键集合一致，前端文件不在时 `assumeTrue` 跳过）。
- `ItemCreateIconQuantityTest`：白名单命中 → 原样落库并在 DTO 回显；非法 iconKey → 回退派生且不抛错；`quantity` 缺省/0/负数/1000 → 夹到 `[1, 999]`；**8/9 参旧签名 → `icon` 派生 + `quantity=1`（零回归）**。
- `ItemCreateIconQuantityContractIT`（真 HTTP + 真 PG）：落库值 / `GET /items` 回读 / `POST` 响应三处一致；不传新字段 → `package|sparkles` + `1`；非法 iconKey（未收录/`PILL`/空串/空白/200 字符/数字/布尔）→ **200 回退，不 500**；`quantity` ∈ {0, -1, 1000, 99999, "abc"} → **400 `BAD_REQUEST` 且不落库**；边界 1/999 → 200 且回读一致。

## 3. 前端证据（`apps/mobile`）

```console
$ pnpm type-check        # vue-tsc --noEmit
$ pnpm build             # dist/assets/index-*.js = 168.45 kB（预算 220 KiB 以内）
$ npx vitest run
 Test Files  8 passed (8)
      Tests  79 passed (79)
```

新增/加强用例：

- `__tests__/components/PhotoScanModal.spec.ts`（11 passed，**原有 5 条一字未改仍绿**）：候选 icon/quantity 回填并随入库提交；用户改数量/换图标后以输入为准；未选时不带 `iconKey`/`quantity`（`JSON.stringify(payload)` 里根本不出现）；bbox 框渲染且百分比 = `[0.18,0.22,0.44,0.51] → 18/22/26/29`（且无 `canvas`）；无 bbox/零面积/越界 → **一个框都不渲染**；候选图标键不在白名单 → 不传 `iconKey`。
- `__tests__/stores/useSpaceStore.spec.ts`（21 passed）：online 透传 `iconKey`/`quantity`；offline 缺省仍 `sparkles`/`1`；offline 带候选值则落 `pill`/`4`。
- `__tests__/constants/itemIconRegistry.spec.ts`（新增，4 passed）：37 键规模、核心键均有 `<svg>` 与配色、`isAcceptedItemIconKey` 边界、渲染回退口径不变。

## 4. 端侧证据（AVD `Medium_Phone_API_37.0`，真机壳 + 真后端 `STOWNEST_AI_MODE=mock`）

```console
$ cd tests/e2e-android
$ node ../e2e/node_modules/.pnpm/@playwright+test@1.65.2/node_modules/playwright/cli.js \
      test specs/14-scan-flow.spec.ts --reporter=list
[SCAN] APK=...\app-debug.apk sha256=17c7211d65ea2ee814d538dbf23200082a7786524d1cf01db89f5e14ba181cce AVD=Medium_Phone_API_37.0
[SCAN] photo-scan：status=200 provider=mock-agentscope-user candidates=2
       [0]={name=日式退烧贴 (6片),category=药品,icon=pill,qty=1,expireDays=28,seasonal=false,confidence=0.96,bbox=[0.18,0.22,0.44,0.51]}
[SCAN] 候选卡片 bbox 渲染：left=18% top=22% width=26% height=29%；缩略图=177x133 框=46x38（接口 bbox=[0.18,0.22,0.44,0.51]）
[SCAN] UI 回填：name="日式退烧贴 (6片)" expireDays="28" seasonal=false icon=pill quantity=1
[SCAN] 入库请求体={"compartmentId":20239,"name":"日式退烧贴 (6片)","category":"药品","expireDays":28,"seasonal":false,"iconKey":"pill","quantity":1}
[SCAN] 回读真值 itemId=40115 compartmentId=20239 category=药品 expireAt=2027-01-07（期望 2027-01-07） icon=pill quantity=1 seasonal=false
[SCAN][OBS-2] icon=pill quantity=1 与候选一致（落库 + 回读 + 响应三处一致）
[SCAN] 3D 定位：pin 选中=true 胶囊="默认储物格 (1)" 选中=true itemRow=40115
[SCAN] WebGL canvases=1 alive=1 lost=0；logcat FATAL=0
  ok 1 specs\14-scan-flow.spec.ts › P0-1 扫描闭环（端侧：扫描 → 识别 → 入库 → 3D 定位） (1.0m)
  1 passed (1.0m)
```

OBS-1 / OBS-2 的强断言（原「按产品现状断言」已删除）：

| # | 强断言 | 取证 |
| :-: | :--- | :--- |
| OBS-1-a | 候选缩略图上**必须**存在 `[data-testid="ai-candidate-0-bbox"]` 且可见 | `expect(...).toBeVisible()` |
| OBS-1-b | 框 inline `left/top/width/height` = 接口 bbox×100（±0.5pp），且框/缩略图实际占位比 ≈ bbox 宽高 | `177x133` 缩略图内 `46x38` 的框（0.26×177≈46，0.29×133≈39） |
| OBS-2-a | 表单 `quantity-input` = 候选 `quantity`，`icon-option-<candidate.icon>` 为选中态 | UI 回填日志 |
| OBS-2-b | `POST /items` 请求体 `iconKey`/`quantity` = 候选值 | 入库请求体日志 |
| OBS-2-c | `GET /items` 回读 `icon`/`quantity` = 候选值，且 `POST` 响应回显一致 | 回读真值日志 |

证据截图（不入库，本地 `.qa-artifacts/layer2/`）：`SCAN-01-scan-entry.png`、`SCAN-02-ai-candidates.png`（两枚候选卡片各带框选高亮 + 数量/图标选择器）、`SCAN-03-3d-focus.png`、`SCAN-04-inventory-after-reload.png`、`SCAN-05-3d-locate-after-reload.png`、`SCAN-06-device-screencap.png`。

---

## 5. 硬约束自检

| 约束 | 结果 |
| --- | --- |
| 既有行为零回归 | 旧客户端不传新字段 → 后端派生 `package/sparkles` + `1`（`ItemCreateIconQuantityContractIT.omittedFieldsKeepHistoricalDerivation` + `legacySignatureKeepsHistoricalDefaults`）；前端旧路径请求体不含新字段（`PhotoScanModal.spec.ts` 断言 `JSON.stringify` 不含 `iconKey`/`quantity`）；既有 5 条弹窗用例与 `ItemCreateSeasonalContractIT` 未改仍绿 |
| 不改识别精度 / 不动 AI SPI | `stownest-ai-spi`、`MockVisionScanAdapter` 一行未改 |
| 不动 `HouseholdEventBroker` / SSE（#21） | `api/sse/HouseholdEventBroker.java`、`HouseholdEventController.java` 未触碰；`ItemController` 只改请求体与 `createItem` 调用行 |
| golden 基线 | **仅重定 `05-photo-scan-modal` 一个 state**（android-golden + desktop-preview 两档 win32），原因见 §5.1；其余 16 张快照逐像素未变，`maxDiffPixelRatio` 阈值未放宽（仍 0.015），`vitest` 无快照变更 |
| 不跳安全扫描 | 无新增依赖、无 `--no-verify`、无 CI 跳过开关 |
| 迁移号连续 | 本次无 DDL 变更，迁移文件集合不变（最高仍 V7） |

### 5.1 关于 golden 基线的一处重定（必须显式说明）

「不动 golden 基线」在本 PR 里**有一处例外**：`05-photo-scan-modal`。原因是产品要求本身改变了这一屏的 UI——
`PhotoScanModal` 新增了「数量」输入与 20 键图标选择器（扫描结果落库的可编辑入口），像素必然变化：

```
[e2e-visual-golden] 05-photo-scan-modal: 66581 pixels (ratio 0.21 of all image pixels) are different.
```

处理方式（最小化重定，不放宽门槛）：

- 用 `--update-snapshots` 本地重跑，`git status` 确认**只有** `05-photo-scan-modal-{android-golden,desktop-preview}-win32.png` 两个文件被重写；
- 其余 16 张快照（01~04、06~09 × 两档）逐像素未变，未做任何「顺手刷新」；
- 未改 `maxDiffPixelRatio`（仍 `0.015`）、未改 golden 用例、未改 `assert:golden-report` 的 10 tests / 18 snapshots 门槛；
- 本地非 update 模式复跑：`10 passed`、`[golden-counts] aggregate captured=18/18 failed=0 missing=0`；
  CI `e2e-visual-golden` 随后 **pass（3m57s）**。

**三图 + 区域统计（前置 1 / 前置 3 要求的取证，已入库可复核）**：
`docs/qa/artifacts/20261210-golden-05-photo-scan-modal/`
（`<project>-expected.png` 旧基线 / `<project>-actual.png` 最终新基线 / `<project>-diff.png` 像素差可视化，
外加 Playwright 自己的 `*-playwright-diff.png`、统计脚本与原始输出 `region-diff-stats.txt`、`README.md`）。

本轮（最终 UI 定稿）已重做三图与统计；两套口径（**不要混着说**）：

| 口径 | 判定函数 | 本次数字 |
| --- | --- | --- |
| Playwright / pixelmatch（门禁口径，`maxDiffPixelRatio=0.015`） | `threshold=0.2`（YIQ）+ anti-alias 检测，分母=视口像素 | 旧基线 vs 最终渲染：`android-golden` 109,313（0.34）、`desktop-preview` 148,959（0.12）；最终基线 vs 重渲染：**0（两档都是 0）** |
| 区域统计（回答「变化落在哪」，不计入门禁） | 单像素 `\|ΔR\|+\|ΔG\|+\|ΔB\| > 60`，分母同上 | `android-golden` 136,137 / 329,160 = **0.4136**；`desktop-preview` 178,834 / 1,296,000 = **0.1380** |

区域统计（canonical pair = 旧基线 `8e88f66` → 最终新基线）：

| project | 区域 | 变化像素 |
| --- | --- | ---: |
| `desktop-preview` (1440×900) | 3D 画布 / 左栏（x < 480） | **0** |
| `desktop-preview` | 右栏（x > 1050） | **0** |
| `desktop-preview` | 模态列（x 453~987） | 178,834（= 全部变化） |
| `desktop-preview` | 顶栏（y < 100） | 20,039（全都在模态列 x 496~943 内；列外 0） |
| `desktop-preview` | 底部（y ≥ 800） | 20,605（同上；列外 0） |
| `desktop-preview` | **模态矩形外（x 496~943 / y 54~859 之外）** | **0** |
| `android-golden` (390×844) | 顶栏（y < 160） | 22,373（模态自身上移覆盖） |
| `android-golden` | 模态区（y 160~758） | 97,866 |
| `android-golden` | 底部导航（y ≥ 759） | 15,898（模态自身下探覆盖） |
| `android-golden` | **模态矩形外（x 0~389 / y 101~842 之外）** | **0** |

判读方式（比上一轮更准）：最终 UI 的模态变高了（`android-golden` 旧模态 y≈160~758 → 新 y 101~842；
`desktop-preview` 旧 y 114~785 → 新 y 54~859），所以「顶栏带 / 底部带」里出现的变化全部是模态本体覆盖上去的，
不是顶栏或底部导航被改——证据是两档的**模态矩形外变化都是 0**，且 `android-golden` 的变化行集恰好是 `y 101~842`
（`y<101`、`y>842` 均为 0）、`desktop-preview` 顶栏/底部带内**模态列以外**的变化也都是 0。
上一轮报告里「顶栏 y<100 = 0 / 底部 y≥800 = 0」的判断只对上一版（更矮的）基线成立，本轮已按「模态矩形外 = 0」口径改写。

**本轮同时修掉了上一轮暴露的 future flake（工程决策，已不再是「已知风险」）**：上一版 `android-golden` 基线把 lens 切换的
瞬时 toast「已切换回暖木实体质感」烤进了图里（≈ viewport 1.33%，距离 1.5% 阈值只剩 0.17pp，等于自己造偶发红）。
修法是给 golden 加**共享稳定条件** `waitForToastGone()`（等 toast 文案清空且 `opacity=0` 再截图），并且**放进
共享截图入口 `expectGolden()` 的 `try` 内统一调用**（不是某个 state 自己调）：所有 state 都经过它，无 toast 时是快速直通，
所以「下一个带 toast 的 state」不会靠人记得去补；口径与理由写在
`tests/e2e/specs/05-visual-golden-screenshots.spec.ts` 的注释里，**不改 `maxDiffPixelRatio`、不减断言、不改 state 覆盖**；
`apps/mobile/src/App.vue` 的 toast 容器补了 `data-testid="toast"`（不改渲染）。
修复后实测：重渲染 actual 与提交基线**差 0 像素**、顶栏带（y<60）变化 0，基线只含稳定 UI。

统一调用立刻暴露了另一张漏网基线（`04-expiry-lens-xray` 的 `android-golden`），见 §5.2。


### 5.2 `04-expiry-lens-xray`（android-golden）基线里也烤进了瞬时 toast（统一等待后暴露，经 PM 批准重定）

| 项目 | 值 |
| --- | --- |
| 现象 | `origin/master` 冻结的 `04-expiry-lens-xray-android-golden-win32.png` 顶栏中部就横着 X-Ray 开关的 2.6s 瞬时 toast「已开启轻透视模式，可查看柜内轮廓」；加统一 `waitForToastGone()` 后，该 state 稳定判红 |
| 影响面 | **只有这一档**：`desktop-preview` 的 04 基线不含 toast（本轮照常 pass）；`06~09` 两档全 pass；`05` 两张本轮已是不含 toast 的最终基线 |
| 处置 | 与 `05` 同源（一次性状态不该进基线），**只重定这一个文件**；`desktop-preview` 的 04、06~09、05 两张全部未动，`maxDiffPixelRatio` 仍 `0.015`、断言未减、总覆盖仍 18 张 `skipped=0` |
| 数字（pixelmatch，门禁口径） | 旧基线 vs 新渲染：**7,835 px，ratio 0.03**（`7835/329160 = 0.0238`）→ 阈值 0.015 下判红 |
| 数字（区域统计，`\|ΔR\|+\|ΔG\|+\|ΔB\| > 60`） | **9,145 px / 329,160 = 0.0278**，包围盒 x 97~292 / y 20~71；**toast 药丸矩形内 9,145 = 全部变化，矩形外 0** |
| 证据 | `docs/qa/artifacts/20261210-golden-04-expiry-lens-xray/`（`android-golden-{expected,actual,diff}.png` + `android-golden-playwright-diff.png` + `region-diff-stats.txt` + 两个可复现脚本 + README） |

> 判红原文（把旧基线放回工作区跑 golden）：
> `Error: expect(page).toHaveScreenshot(expected) failed / 7835 pixels (ratio 0.03 of all image pixels) are different. / Snapshot: 04-expiry-lens-xray.png`

### 5.3 稳定性证据（连续 3 次非 update 复跑，证明「toast 不再进来」而不是「这次没抓到」）

命令（本机，`STOWNEST_E2E_URL` 指向本分支 Vite dev server）：

```bash
for run in 1 2 3; do
  npx playwright test specs/05-visual-golden-screenshots.spec.ts \
    --project=android-golden --project=desktop-preview
done
```

输出原文见 `docs/qa/artifacts/20261210-golden-05-photo-scan-modal/stability-3-runs.log`（含每次完整 `list` 报告），三次结果一致：

```
===== RUN 1 =====  [golden-counts] aggregate captured=18/18 failed=0 missing=0 skipped=0   10 passed (1.9m)   exit=0
===== RUN 2 =====  [golden-counts] aggregate captured=18/18 failed=0 missing=0 skipped=0   10 passed (1.9m)   exit=0
===== RUN 3 =====  [golden-counts] aggregate captured=18/18 failed=0 missing=0 skipped=0   10 passed (1.9m)   exit=0
```

每次 run 里 `04-expiry-lens-xray` 与 `05-photo-scan-modal` 都有独立的 `[golden] captured …` 记录，说明这两张是在
「toast 已退净」的稳定状态下被比对通过的，而不是靠某次抓图运气。

> 为什么不用 `--repeat-each=2`：golden 的防假绿守卫要求「一次运行里每个视口的 9 个 state 恰好各 captured 1 次、
> 汇总恰好 18 张」；`--repeat-each=2` 会把同一 state 记录两次（36 条），守卫会按设计判红。所以采用「连续 3 次
> 非 update 复跑」，语义等价且不改守卫。

---

### 5.4 18 个 state 全量清查（统一等待后：哪些 state 因此变化 / 变化区域 / 两套 ratio）

做法：临时给 `expectGolden()` 加一个**只出图、不比对的审计分支**（未入库），在同一次运行里按「**不**等 toast」的方式抓下 18 张渲染，然后与仓库里**统一等待后**的现行基线逐张比对。这样得到的就是「统一等待这个改动，对每个 state 到底有什么影响」。

口径：口径 A = 单像素 `\|ΔR\|+\|ΔG\|+\|ΔB\| > 60`（回答「变化落在哪」）；口径 B = Playwright/pixelmatch（把不等待的渲染临时装成基线、`maxDiffPixelRatio` 压到 ~0 跑出来的打印值，即 `threshold=0.2` 的判红口径）。「0（门禁）」= 用正式门禁口径（`toHaveScreenshot` 自带稳定重试）跑下来与基线 0 差异。

#### android-golden（390×844，329,160 px）

| state | 因统一等待而变？ | 变化区域（不等待渲染 vs 现行基线） | 口径 A ratio | 口径 B（pixelmatch） | 分类 |
| :--- | :-: | :--- | ---: | ---: | :--- |
| 01-splash-screen | 否 | — | 0 | 0 | — |
| 02-bedroom-overview | 否 | — | 0 | 0 | — |
| 03-medicine-focused | 否 | 全宽 y 0~455（3D 抽屉高亮/线稿边缘） | 0.0184（raw）/ **0（门禁）** | 0 | 非 toast：raw 抓图未收敛 |
| **04-expiry-lens-xray** | **是** | x 97~292 / y 20~71（toast 药丸） | **0.0278** | **7,835 / 0.03** | **toast** |
| **05-photo-scan-modal** | **是** | x 119~270 / y 20~55（toast 药丸） | **0.0156** | **4,379 / 0.02** | **toast** |
| 06-state-empty-room | 否 | — | 0 | 0 | — |
| 07-state-empty-drawer | 否 | 全宽 y 0~455（3D 抽屉/面板绘制） | 0.0112（raw）/ **0（门禁）** | 0 | 非 toast：raw 抓图未收敛 |
| 08-state-offline-banner | 否 | — | 0 | 0 | — |
| 09-state-viewer-readonly | 否 | x 292~297 / y 708~715（27 px 圆点残影） | 0.0001（raw）/ **0（门禁）** | 0 | 非 toast：动画残影（27 px） |

#### desktop-preview（1440×900，1,296,000 px）

| state | 因统一等待而变？ | 变化区域 | 口径 A ratio | 口径 B（pixelmatch） | 分类 |
| :--- | :-: | :--- | ---: | ---: | :--- |
| 01-splash-screen | 否 | — | 0 | 0 | — |
| 02-bedroom-overview | 否 | — | 0 | 0 | — |
| 03-medicine-focused | 否 | — | 0 | 0 | — |
| 04-expiry-lens-xray | 否（基线未变） | 偶尔出现 x 608~831 / y 20~62 的 toast 药丸 | 0.0064（含该次 toast） | 6,575 / 0.01 | **延时 toast 时序残留（见 §5.4 结论 3 / [issue #35](https://github.com/asahouse/StowNest/issues/35)）** |
| **05-photo-scan-modal** | **是** | x 644~795 / y 20~63（toast 药丸） | **0.0046** | 未单独测得（受 04 时序影响），口径 A 5,990 px | **toast** |
| 06-state-empty-room | 否 | — | 0 | 0 | — |
| 07-state-empty-drawer | 否 | x 4~1,019 / y 0~899（面板/3D 绘制） | 0.0100（raw）/ **0（门禁）** | 0 | 非 toast：raw 抓图未收敛 |
| 08-state-offline-banner | 否 | x 1,041~1,419 / y 86~667（右栏文本 AA） | 0.0249（raw）/ **0（门禁）** | 0 | 非 toast：文本渲染时序 |
| 09-state-viewer-readonly | 否 | x 1,342~1,347 / y 240~247（27 px） | 0.0001（raw）/ **0（门禁）** | 0 | 非 toast：动画残影（27 px） |

#### 总体结论

1. **剩余 18 张基线不含 toast**：只有 `android 04`、`android 05`、`desktop 05` 三个 state 会因统一等待而变化，且都已被重定后的基线吸收；其余 15 个 state 的 toast 药丸区域与基线 0 差异。
2. **非 toast 类瞬态 5 处**（03/07/08/09 的 raw 抓图差异 + desktop 07）：都只出现在「绕过 `toHaveScreenshot` 稳定重试」的审计抓图里，正式门禁口径下 0 差异（连续 3 次复跑 + CI 均绿）。性质是 3D 相机/高亮未收敛、面板绘制、右栏文本 AA、27 px 动画残影，**不是基线里的稳定内容**。
3. **1 处时序残留（延时 toast）——已登记为可追踪的债：[issue #35](https://github.com/asahouse/StowNest/issues/35)**
   （PO 决策：本轮先不处理，但不留作「口头已知」，按下面四要素入档。）

   | 要素 | 内容 |
   | :--- | :--- |
   | **① 已知时序残留** | `desktop-preview` 的 `04-expiry-lens-xray`：X-Ray 开关的 toast「已开启轻透视模式，可查看柜内轮廓」**有时会在静默窗口之后才上屏**，被截进该 state 的渲染里；现行基线不含它，因此渲染与基线之间会出现一块 toast 药丸差异。**门禁不红**（0.51% < 1.5% 阈值），属于「已知、可接受、但需追踪」的时序残留，不是稳定 UI 差异。 |
   | **② 幅度** | **6,575 px / 1,296,000 = 0.51%**（Playwright/pixelmatch 口径，`ratio 0.01`）；同一现象在审计口径（单像素 `\|ΔR\|+\|ΔG\|+\|ΔB\| > 60`）为 **8,342 px**。区域就是 toast 药丸矩形 x 608~831 / y 20~62，矩形外 0 变化。 |
   | **③ 复现条件** | **两档同跑（`--project=android-golden --project=desktop-preview`）时反复出现；只跑单档（`--project=desktop-preview`）时未出现**。同样的代码、同样的基线，只差运行编排 → 说明是**时序问题**（toast 上屏晚于截图静默窗口），不是「基线里多了稳定内容」。 |
   | **④ 若真 flake 的首选手法** | **先等 toast 出现 → 再等消失**的**确定性触发**（在触发动作后显式等待该提示出现并退净，把「可能出现也可能不出现」变成「必然出现且必然退净」）。**禁止用 `mask` 遮住 toast 区域**（会让该区域永久失去回归覆盖，等于把门禁挖一个洞），**禁止放宽 `maxDiffPixelRatio`**（那是为绿放宽门槛）。 |

   当前兜底（已随 golden 改动落地在 `a1f268d` / PR #32）：`waitForToastGone()` 已进共享入口 `expectGolden()`，并加了**静默窗口 350ms 双重确认**
   （避免 `toHaveText('')` 命中「刚点完按钮、提示还没渲染出来」的同一帧）。它覆盖 350ms 内的迟到提示，
   **覆盖不了更晚出现的**——这正是 #35 要处理的部分。
4. 未用 `--repeat-each=2` 的原因同 §5.3（防假绿守卫要求一次运行恰好 18 张）。

## 6. 已知问题（均与本改动无关，如实记录）

1. `tests/e2e-android` 的 `tsc --noEmit` 在 master 上已有 **2 处历史报错**（`specs/02-auth-a2.spec.ts` 调用了已改名的 `waitForViewportSettled`，应为 `waitForViewportIdle`）；本次未触碰该文件，`specs/14-scan-flow.spec.ts` 自身类型干净。
2. `npx playwright test` 在本机因 `@playwright/test` 双实例（`tests/e2e` 的 pnpm 布局把 `playwright` 同时挂在
   `@playwright+test@…/node_modules/playwright` 与 `playwright@…/node_modules/playwright`）会报
   `did not expect test.describe() to be called here`；绕过方式是直接用同一实例的 CLI：
   `node ../e2e/node_modules/.pnpm/@playwright+test@1.65.2/node_modules/playwright/cli.js test specs/14-scan-flow.spec.ts`。
   该坑与用例代码无关，已在本文件与 README §6.2 写明。
3. 候选 `bbox` 目前只用于候选缩略图叠加（按候选图像素比例约束缩略图，保证归一化坐标如实映射）；
   大图预览保持原 `object-cover` 布局未动，避免改动既有视觉基线。

---

## 7. 「可用」门槛与无障碍（项目负责人 A 项）

| # | 要求 | 实现 | 证据 |
| :-: | :--- | :--- | :--- |
| A1 | 触控 ≥44dp | 图标选择器 `grid-cols-5` + 单格 `min-h-[44px] min-w-[44px]`；数量输入 `min-h-[44px]`；「恢复默认」按钮 `min-h-[44px]` | `PhotoScanModal.vue`；vitest 断言 class 含 `min-h-[44px]/min-w-[44px]` 与 `grid-cols-5`；端侧 spec 用 `boundingBox()` 实测每个按钮 w/h ≥44 与数量输入 h ≥44 |
| A2 | 数量输入 `type=number` + `inputmode=numeric` + 可见「1–999」 | `<input type="number" inputmode="numeric" min=1 max=999 aria-describedby="quantity-hint">`，下方常驻 `data-testid="quantity-hint"`「可填 1–999，留空按 1 件入库」 | vitest 断言 type/inputmode/min/max/hint 文案与 `aria-describedby`；端侧 spec 在真机 WebView 里读同一组属性并要求提示可见 |
| A3 | 选中项可辨识 + 无障碍 | 新增 `ITEM_ICON_LABELS`（37 键中文名）；按钮 `aria-label="药品"`、`aria-pressed`；容器 `role="group" aria-label="图标选择"`；选择器下方 `data-testid="icon-selected-label"`「已选：药品」（含 `aria-live="polite"`） | vitest：组名/aria-label 非空且为中文/aria-pressed 切换/「已选：药品」；端侧 spec 在真机读 `aria-label`=「药品」、`aria-pressed`=true、可见文案「已选：药品」 |

端侧实机日志（AVD `Medium_Phone_API_37.0`，debug APK `sha256=f619e8f7…6f24`）：

```
[SCAN] 图标选择器：20 个按钮（= RENDERABLE_ICON_KEYS.length） 组名="图标选择" 选中「药品」aria-pressed=true
       数量输入 inputmode=numeric 提示="可填 1–999，留空按 1 件入库"
[SCAN] UI 回填：name="日式退烧贴 (6片)" expireDays="28" seasonal=false icon=pill quantity=1
  ok 1 specs\14-scan-flow.spec.ts › P0-1 扫描闭环 (1.1m)   1 passed (1.1m)
```

## 8. 标签守卫（项目负责人 B 项：做成不靠人记得）

| 要求 | 落点 | 失败时的表现 |
| :--- | :--- | :--- |
| `ITEM_ICON_LABELS` 覆盖服务端白名单全部 37 键 | `ITEM_ICON_LABELS: Record<ItemIconAnyKey, string>`（**Record 类型在编译期就卡住缺键**）+ vitest 守卫 ①（键集 == `ITEM_ICON_ACCEPTED_KEYS`，值非空、不等于键名、含中文字符） | `pnpm type-check` 或 `pnpm test` 直接红 |
| 渲染集合常量化 | `RENDERABLE_ICON_KEYS = ITEM_ICON_WHITELIST`（当前 = 有独立 SVG 的核心 20 键；扩展 17 键渲出会同形误导用户，先不渲染） | — |
| 守卫 ②（组件级） | vitest：`RENDERABLE_ICON_KEYS ⊆` 标签表；渲染按钮数 == 常量长度；每个按钮 `aria-label` 非空且为中文；`grid-cols-5` | `pnpm test` 红 |
| 守卫 ③（跨端，Node 脚本） | `apps/mobile/scripts/guard-item-icon-keys.mjs`：解析前端 `ITEM_ICON_WHITELIST` / `EXTENDED_ICON_PALETTE` / `RENDERABLE_ICON_KEYS` / `ITEM_ICON_LABELS` 与 Java `ItemIconKeys.CORE/EXTENDED`，双向比集合 + 规模（20/17/37）+ 可渲染 ⊆ 白名单 + 标签全覆盖 | CI `lint-test-build` 的 `Icon key parity guard` 步骤红（`apps/mobile/package.json` 的 `pnpm guard:icon-keys`） |

守卫 ③ 的反向验证（确认真能红）：临时给前端白名单塞一个 `fake-bug-key` →

```
[icon-keys] 图标键集漂移：
  - 核心键：前端 ITEM_ICON_WHITELIST 多出 fake-bug-key（服务端 ItemIconKeys.CORE 没有这些键）
  - 核心键数量：前端 21 ≠ 期望 20
  - 前端可接受键去重后 38 ≠ 37（核心/扩展有重叠）
  - ITEM_ICON_LABELS 缺少中文名：fake-bug-key
exit=1
```

移除后恢复 `exit=0`（`[icon-keys] 核心键：20 键一致 ✓ / 扩展键：17 键一致 ✓ / 可渲染集合：20 键 ⊆ 核心 20 键 ✓ / 标签表：37 键全覆盖 ✓`）。

## 9. 端侧断言补强（项目负责人 E 项）

`tests/e2e-android/specs/14-scan-flow.spec.ts` 新增（真机 WebView 内断言，不是单测）：

| 断言 | 方式 |
| :--- | :--- |
| 数量输入 `type=number` / `inputmode=numeric` / `min=1` / `max=999` | 读 DOM 属性 |
| 「1–999」提示存在且可见 | `[data-testid="quantity-hint"]` 可见 + `toContainText('1–999')` |
| 数量输入触控高度 ≥44dp | `boundingBox().height ≥ 44` |
| 选择器 `role="group"` + `aria-label="图标选择"` | 读 DOM 属性 |
| 按钮数 == `RENDERABLE_ICON_KEYS.length` | 用例在 Node 侧解析 `itemIconRegistry.ts` 取该常量长度（内联字面量或别名到核心白名单两种写法都支持），再 `toHaveCount()` |
| 每个按钮 `aria-label` 为非空中文、触控 w/h ≥44dp | 逐按钮 `getAttribute('aria-label')` + `boundingBox()` |
| 候选 icon 对应按钮 `aria-label="药品"`、`aria-pressed="true"`，另有 `aria-pressed="false"` 的未选中项 | 读 DOM 属性 |
| 选择器下方可见「已选：药品」 | `[data-testid="icon-selected-label"]` 文案 |
