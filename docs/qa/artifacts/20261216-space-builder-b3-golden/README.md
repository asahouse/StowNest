# SpaceBuilder（搭空间）Phase B-3 Golden 对账与新增基线

- 日期：2026-12-16（本地验证）
- 基线平台：`win32`（本机 Windows，Playwright 1.65.2 + Chromium，`animations: 'disabled'`）
- 基准：`origin/master` = `ec3c0a107318d10478bd81b2a4247ee6f1c3c3b5`（含 B1 PR #63 + B2 PR #64）
- 容差：`maxDiffPixelRatio = 0.015` **未改**；`ignoreSnapshots`/`retries`/截图数量断言未放宽
- 命令：`tests/e2e` 下 `STOWNEST_E2E_URL=http://127.0.0.1:5173 node ./node_modules/@playwright/test/cli.js test specs/05-visual-golden-screenshots.spec.ts --project=android-golden --project=desktop-preview --reporter=list,json`（`PLAYWRIGHT_JSON_OUTPUT_NAME=test-results/golden-report.json`）

## 1. 对账结果（16 tests / 24 baselines / 0 skipped）

| 类别 | 数量 | 结果 |
| :--- | :---: | :--- |
| 既有基线（01~09 × 2 视口） | 18 | **0 修改 / 0 像素变化**：`--update-snapshots` 全量对账前后 sha256 完全一致（见 `SHA256SUMS.txt` 与 B3 报告） |
| B2 重定的 `06-state-empty-room` × 2 | 2 | 与 `origin/master` 现有文件一致（本 PR 未再改） |
| B-3 新增基线（10/11/12 × 2 视口） | 6 | 新增并冻结；第二次完整回归 16/16 通过、`assert-golden-report` 输出 `OK: 16 golden tests / 24 win32 baselines executed across android-golden + desktop-preview, 0 skipped.` |
| 合计 | 24 | `expectedSnapshots=24`、`expected=16 / skipped=0 / unexpected=0 / flaky=0` |

## 2. 新增 3 个搭空间状态（新基线，无旧基线可比）

| state | 视口 | 尺寸 | 基线 sha256 | 说明 |
| :--- | :--- | :---: | :--- | :--- |
| `10-space-builder-step1` | android-golden | 390×844 | `48391940e969785aea51fc01a393fd68190bbcb1659fd46a7157e75c5c0eeca2` | E0-B 空家 → Step 1 拉房间：4 角 + 4 墙边手柄、主卧预设（4.20×3.60 · 15.12 ㎡）、实时标尺（coach 已按本地标记关闭，固定不进入基线） |
| `11-space-builder-step2` | android-golden | 390×844 | `235fa9ed80ea1629c6b3fd4d0589e51f8af3348db80ddb1a875142d68b0b252f` | E0-C 有房无家具 → Step 2：6 款家具托盘（单行）/ 房间摘要 / 手动来源徽标 |
| `12-space-builder-step3` | android-golden | 390×844 | `2b3fdd476fda50b3fce5b34fe3960b0dcd71b4cf1ea6b3aa3a728cf1453adaec` | 有家具 → Step 3 收纳格列表（2 格）、选中行与 3D 高亮 `data-highlighted-compartment`、增/均分/完成按钮 |
| `10-space-builder-step1` | desktop-preview | 1440×900 | `fcaa667fb3aca9114e68398a46cb84718cb72ebd13c662564b6e2b55af3df351` | 同上（宽屏版式） |
| `11-space-builder-step2` | desktop-preview | 1440×900 | `55cab79e01204c7f02943f2df9e174d4163bfdf761c3228d85b79b0711e8c039` | 同上（宽屏版式） |
| `12-space-builder-step3` | desktop-preview | 1440×900 | `6921fb441dc452bc0613318db72d95594f1e4c42df2ca700f50434037fc4cfcd` | 同上（宽屏版式） |

**ratio 归因**：新增 3 个状态均为 Phase B-3 搭空间核心界面（Step 1/2/3），首次写入基线；第二轮完整回归与基线比对 **0 像素差异（ratio 0.000%）**，expected 与 actual sha256 一致；diff 图为零差异透明图（仅用于三图留档，不含差异像素）。差异完全来自新增的搭空间向导 UI，不涉及 3D 渲染基线（`THREE.NoToneMapping` + `SRGBColorSpace` 未动）。

## 3. 三图（expected / actual / diff）

每个 `<project>/<state>-expected.png`（冻结基线）、`<state>-actual.png`（第二轮完整回归同 sha256 渲染）、`<state>-diff.png`（0 差异透明图）均在本目录对应视口子目录；全部 24 张当前基线 sha256 见 `SHA256SUMS.txt`。
