# Golden `05-photo-scan-modal` 变更取证（P0-1 扫描结果落库 / PR #32，最终 UI）

本目录是 golden 基线重定的**可复核证据包**：该 state 的三张图（actual / expected / diff）、区域差异统计、
生成脚本与数字口径。回答两个问题：**为什么这一屏变了**、**变化落在哪里**。

| 项目 | 值 |
| --- | --- |
| Golden state | `05-photo-scan-modal.png`（`tests/e2e/specs/05-visual-golden-screenshots.spec.ts` → `Core 5 Golden Screenshots`） |
| 视口 / project | `android-golden`（390×844，dpr 2）/ `desktop-preview`（1440×900） |
| 旧基线（expected） | `8e88f66`（PR #32 分支点 master 上的快照） |
| 新基线（actual） | 最终 UI 的两张 win32 基线（含触控 44dp / 5 列图标选择器 / 中文标签 / `1–999` 可见提示） |
| 触发变更 | `PhotoScanModal` 新增「数量」输入 + 图标选择器（扫描结果 icon/quantity 落库的可编辑入口），并按「可用」门槛调大触控目标、补无障碍标签 |
| 阈值 | `maxDiffPixelRatio = 0.015`（**未放宽**），`maxDiffPixels` 未设置 |

> **本轮已去掉瞬态输入（统一入口，不是逐 state 补）**：`android-golden` 的上一版基线把 lens 切换的瞬时 toast
> 「已切换回暖木实体质感」烤进了图里（占 viewport 1.33%，而阈值 1.5%，余量只剩 0.17pp）。稳定条件
> `waitForToastGone()`（等 toast 文案清空且 `opacity=0` 再截图）放在**共享截图入口 `expectGolden()`** 的 `try` 里，
> 所有 state 统一经过（无 toast 时快速直通），不会再有「下一个带 toast 的 state 靠人记得补」的问题。
> 因此**本目录的 actual 不含 toast**，且 Playwright 重渲染的 actual 与提交基线**逐像素一致（0 差异）**。
>
> 统一调用还暴露了另一张漏网基线：`04-expiry-lens-xray` 的 `android-golden` 冻结基线里也烤着
> 「已开启轻透视模式，可查看柜内轮廓」（pixelmatch 7,835 px / ratio 0.03；区域统计 9,145 px，
> 100% 落在 toast 药丸矩形 x 97~292 / y 20~71，矩形外 0）。经 PM 批准**只重定那一个文件**，
> 证据与三图见 `../20261210-golden-04-expiry-lens-xray/`。

---

## 1. 三张图（canonical pair：旧基线 → 最终新基线）

| 文件 | 内容 |
| --- | --- |
| `android-golden-expected.png` | 旧基线（`8e88f66`）：模态里没有「数量」/「图标」，图标区不存在 |
| `android-golden-actual.png` | 最终新基线：5 列 × 44dp 图标选择器、数量输入 + `1–999` 提示、「已选：…」文案 |
| `android-golden-diff.png` | 像素差可视化：底图为 expected 的灰度淡化版，越阈值像素涂 **纯红** |
| `desktop-preview-expected.png` | 同上（1440×900 旧基线） |
| `desktop-preview-actual.png` | 同上（1440×900 最终新基线） |
| `desktop-preview-diff.png` | 同上（像素差可视化） |
| `*-playwright-diff.png` | Playwright/pixelmatch 自己生成的 diff（CI 报错里 `Diff:` 指向的同类文件），用于和 §2.1 的数字对照 |

Playwright 判红时的 `05-photo-scan-modal-actual.png` 与 `*-actual.png` **逐像素相同**（本机实测差 0 像素），
因此不再单独入库以免重复；需要复现时按 §1 的命令重跑即可拿到。

### 生成命令（仓库根目录，需 Python 3 + Pillow）

```bash
# 1) 取旧基线（expected）：PR 分支点的 master
git show 8e88f66:tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/05-photo-scan-modal-android-golden-win32.png \
  > docs/qa/artifacts/20261210-golden-05-photo-scan-modal/android-golden-expected.png
git show 8e88f66:tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/05-photo-scan-modal-desktop-preview-win32.png \
  > docs/qa/artifacts/20261210-golden-05-photo-scan-modal/desktop-preview-expected.png

# 2) 取新基线（actual）
cp tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/05-photo-scan-modal-android-golden-win32.png \
  docs/qa/artifacts/20261210-golden-05-photo-scan-modal/android-golden-actual.png
cp tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/05-photo-scan-modal-desktop-preview-win32.png \
  docs/qa/artifacts/20261210-golden-05-photo-scan-modal/desktop-preview-actual.png

# 3) 生成 diff（纯红高亮，阈值与统计脚本同口径）
python docs/qa/artifacts/20261210-golden-05-photo-scan-modal/make-diff.py

# 4) 区域统计（结果见 region-diff-stats.txt）
python docs/qa/artifacts/20261210-golden-05-photo-scan-modal/region-diff-stats.py
```

`*-playwright-diff.png` 的来历（把旧基线临时放回工作区，让 Playwright 重新判红）：

```bash
cp docs/qa/artifacts/20261210-golden-05-photo-scan-modal/android-golden-expected.png \
   tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/05-photo-scan-modal-android-golden-win32.png
cp docs/qa/artifacts/20261210-golden-05-photo-scan-modal/desktop-preview-expected.png \
   tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/05-photo-scan-modal-desktop-preview-win32.png
cd tests/e2e && STOWNEST_E2E_URL=http://localhost:<本分支 vite 端口> \
  npx playwright test specs/05-visual-golden-screenshots.spec.ts --project=android-golden --project=desktop-preview
# 产物：tests/e2e/test-results/05-visual-golden-screensho-*-05-photo-scan-modal--<project>/05-photo-scan-modal-diff.png
```

> 本机跑 golden 必须指向**本分支**的 Vite dev server（`STOWNEST_E2E_URL`）：默认 5173 端口常被其它 worktree 的
> dev server 占用，指错了就会得到「另一份代码」的截图。

---

## 2. 两套数字口径（**不要混着说**）

| 口径 | 判定函数 | 分母 | 用途 |
| --- | --- | --- | --- |
| Playwright / pixelmatch | `threshold=0.2`（YIQ 归一化）+ anti-alias 检测 | 视口总像素 | 门禁：`ratio > maxDiffPixelRatio(0.015)` 判红 |
| 本目录区域统计 | `\|ΔR\|+\|ΔG\|+\|ΔB\| > 60`（逐像素 RGB 绝对差之和） | 视口总像素 | 回答「变化落在哪」，不计入门禁 |

阈值函数不同，同一对图像的两套数字必然不相等（例如 `desktop-preview`：pixelmatch 0.12 vs 区域统计 0.1380）。

### 2.1 Playwright/pixelmatch 实测（最终 UI，旧基线 vs 新渲染）

| 运行 | project | diff 像素 | ratio | 备注 |
| --- | --- | ---: | ---: | --- |
| 本地（旧基线放回后重跑，final UI） | `android-golden` | 109,313 | 0.34 | 不含 toast（已加稳定条件） |
| 本地（同上） | `desktop-preview` | 148,959 | 0.12 | 不含 toast |
| 本地（新基线 vs 新渲染） | 两档 | **0** | 0 | 重渲染与提交基线逐像素一致 → 基线可复现 |

### 2.2 区域统计（canonical pair：`8e88f66` → 最终新基线）

原始输出：`region-diff-stats.txt`。

| project | 变化像素 / 总像素 | ratio | 包围盒（= 模态外框） |
| --- | ---: | ---: | --- |
| `android-golden` | 136,137 / 329,160 | 0.4136 | x 0~389 / y 101~842 |
| `desktop-preview` | 178,834 / 1,296,000 | 0.1380 | x 496~943 / y 54~859 |

| project | 关注区域 | 变化像素 |
| --- | --- | ---: |
| `desktop-preview` | 3D 画布 / 左栏（x < 480） | **0** |
| `desktop-preview` | 模态列（x 453~987） | 178,834（= 全部变化） |
| `desktop-preview` | 右栏（x > 1050） | **0** |
| `desktop-preview` | 顶栏（y < 100） | 20,039（全部落在模态列 x 496~943 内，见下） |
| `desktop-preview` | 底部（y ≥ 800） | 20,605（同上） |
| `desktop-preview` | **模态矩形外（x 496~943 / y 54~859 之外）** | **0** |
| `android-golden` | 顶栏（y < 160） | 22,373（模态自身上移覆盖，见下） |
| `android-golden` | 模态区（y 160~758） | 97,866 |
| `android-golden` | 底部导航（y ≥ 759） | 15,898（模态自身下探覆盖） |
| `android-golden` | **模态矩形外（x 0~389 / y 101~842 之外）** | **0** |

**怎么读这张表**：最终 UI 的模态比旧基线更高（`android-golden` 旧模态约 y 160~758 → 新模态 y 101~842；
`desktop-preview` 旧模态 y 114~785 → 新模态 y 54~859），所以「顶栏带 / 底部带」里出现的变化全部是
**模态自己变高后覆盖上去**造成的，不是顶栏或底部导航被改：

- `desktop-preview`：`y<100` 与 `y≥800` 带区内、**模态列以外**（x<496 或 x>943）的变化像素都是 **0**；
- `android-golden`：变化行集恰好是 `y 101~842`，`y<101` 与 `y>842` 都是 **0**（全宽底部抽屉，横向无法再切分）；
- 两档「模态矩形外变化」都是 **0**：这次像素变化 100% 发生在弹窗本体上。

与上一轮复核（旧的一版基线）的差异：上一轮 `desktop-preview` 的 `x<480 / x>1050 / y<100 / y≥800` 都是 0，
本轮因为模态变高，`y<100` 与 `y≥800` 不再是 0——**判定口径随之改为「模态矩形外是否为 0」**，比固定带区更准确。

---

## 3. 本轮同时修掉的 future flake（瞬态 toast 不进基线）

上一版 `android-golden` 基线里烤进了 lens 切换的瞬时 toast「已切换回暖木实体质感」（顶栏居中，约 152×38 CSS px）。
它是否出现在图里取决于抓图时机（2.6s 自动消失），实测在 pixelmatch 口径下贡献约 4.38k 像素：

| 分档 | toast 像素 / 视口像素 | 与 1.5% 阈值的余量 |
| --- | ---: | --- |
| `android-golden` | 4,38x / 329,160 ≈ **1.33%** | 仅 0.17pp |
| `desktop-preview` | 4,38x / 1,296,000 ≈ 0.34% | 充足 |

修复方式（工程决策，不是「为绿而改」）：在 golden 用例里对该 state 加稳定条件 `waitForToastGone()`
——等 toast 文案清空且 `opacity=0` 后再截图（`apps/mobile/src/App.vue` 的 toast 容器补了 `data-testid="toast"`，
不改变任何渲染）。只影响这一张的**截图时机**，不改其它 state、不改 `maxDiffPixelRatio`、不减断言。
修复后实测：重渲染的 actual 与提交基线**差 0 像素**，顶栏带（y<60）变化 0。

---

## 3.1 稳定性证据（连续 3 次非 update 复跑，原始输出**已入库**）

> 说明：本仓库 `.gitignore` 默认忽略 `*.log`，本目录的 `stability-3-runs.log` 通过
> `!docs/qa/artifacts/**/stability-*.log` 例外入库（否则证据只存在于执行者本机，无法复核）。

18 个 state 的全量清查（哪些 state 因统一等待而变、变化区域、两套 ratio、非 toast 类瞬态清单）
见 `docs/qa/11-p0-1-scan-result-fields-impl-verify.md` §5.4；结论：剩余 18 张基线不含 toast，
另有 1 处「延时 toast」时序风险（desktop `04-expiry-lens-xray`，0.51%，阈值内）与 5 处 raw 抓图未收敛噪声（门禁口径 0）。

```bash
for run in 1 2 3; do
  npx playwright test specs/05-visual-golden-screenshots.spec.ts \
    --project=android-golden --project=desktop-preview
done
```

原始输出（含每次完整 list 报告）见同目录 `stability-3-runs.log`；三次结果一致：

```
RUN 1  [golden-counts] aggregate captured=18/18 failed=0 missing=0 skipped=0   10 passed (1.9m)   exit=0
RUN 2  [golden-counts] aggregate captured=18/18 failed=0 missing=0 skipped=0   10 passed (1.9m)   exit=0
RUN 3  [golden-counts] aggregate captured=18/18 failed=0 missing=0 skipped=0   10 passed (1.9m)   exit=0
```

每次 run 里 `04-expiry-lens-xray` 与 `05-photo-scan-modal` 都有独立 `[golden] captured …` 记录 → 这两张是在
「toast 已退净」的稳定状态下比对通过的，不是靠某次抓图运气。未用 `--repeat-each=2` 的原因：golden 的防假绿守卫
要求一次运行里每个视口恰好 9 个 state / 汇总 18 张，`--repeat-each=2` 会把同一 state 记两次（36 条）而按设计判红。

## 4. 目录清单

```
android-golden-expected.png        旧基线（8e88f66）
android-golden-actual.png          最终新基线（本轮重定）
android-golden-diff.png            像素差可视化（阈值 60，与 region-diff-stats.py 同口径）
android-golden-playwright-diff.png Playwright/pixelmatch 的 diff（CI 报错同类产物）
desktop-preview-expected.png       旧基线
desktop-preview-actual.png         最终新基线
desktop-preview-diff.png           像素差可视化
desktop-preview-playwright-diff.png Playwright/pixelmatch 的 diff
stability-3-runs.log               连续 3 次非 update 复跑的原始输出（10 passed × 3、18/18 × 3）
region-diff-stats.txt              区域统计原始输出
region-diff-stats.py               区域统计脚本（阈值 60 + 模态矩形内/外）
make-diff.py                       diff 图生成脚本（阈值 60）
README.md                          本文件
```

相关报告：`docs/qa/11-p0-1-scan-result-fields-impl-verify.md` §5.1（golden 重定说明 + 区域统计 + 稳定条件）。
