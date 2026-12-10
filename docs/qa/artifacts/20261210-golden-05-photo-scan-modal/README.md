# Golden `05-photo-scan-modal` 变更取证（P0-1 扫描结果落库 / PR #32）

本目录是 golden 基线重定的**可复核证据包**：该 state 的三张图（actual / expected / diff）、区域差异统计、
生成脚本与数字口径。回答两个问题：**为什么这一屏变了**、**变化落在哪里**。

| 项目 | 值 |
| --- | --- |
| Golden state | `05-photo-scan-modal.png`（`tests/e2e/specs/05-visual-golden-screenshots.spec.ts` → `Core 5 Golden Screenshots`） |
| 视口 / project | `android-golden`（390×844，dpr 2）/ `desktop-preview`（1440×900） |
| 旧基线（expected） | `8e88f66`（PR #32 分支点 master 上的快照） |
| 新基线（actual） | `00f1ab3`（重定提交，文件内容与当前 head 一致） |
| 触发变更 | `PhotoScanModal` 新增「数量」输入 + 20 键图标选择器（扫描结果 icon/quantity 落库的可编辑入口） |
| 首次失败的 CI | run `48650260863` / job `e2e-visual-golden`（attempt 1 head `236212c`） |
| 阈值 | `maxDiffPixelRatio = 0.015`（**未放宽**），`maxDiffPixels` 未设置 |

---

## 1. 三张图（canonical pair：旧基线 → 已提交的新基线）

| 文件 | 内容 |
| --- | --- |
| `android-golden-expected.png` | 旧基线（`8e88f66` 的 `05-photo-scan-modal-android-golden-win32.png`）：模态里没有「数量」/「图标」 |
| `android-golden-actual.png` | 新基线（`00f1ab3`）：模态多出「数量（可选，默认 1）」与 20 个图标按钮，整体更高 |
| `android-golden-diff.png` | 像素差可视化：底图为 expected 的灰度淡化版，越阈值像素涂 **纯红** |
| `desktop-preview-expected.png` | 同上（1440×900 旧基线） |
| `desktop-preview-actual.png` | 同上（1440×900 新基线） |
| `desktop-preview-diff.png` | 同上（像素差可视化） |

补充对照（Playwright 自己在失败时写出的那一对，即 CI 报错里 `Received:` / `Diff:` 指向的文件）：

| 文件 | 内容 |
| --- | --- |
| `*-playwright-actual.png` | `toHaveScreenshot` 当时的实际渲染（`android-golden` 这张里多了一个瞬时 toast，见 §4） |
| `*-playwright-diff.png` | Playwright/pixelmatch 生成的 diff（暗底 + 高亮差异像素） |
| `toast-evidence-top-band.png` | 顶栏对照：左 expected / 右 actual。第 1 行 `android-golden`（右图多了「已切换回暖木实体质感」toast）、第 2 行 `desktop-preview`（两图都没有 toast） |

### 生成命令（在仓库根目录执行，需 Python 3 + Pillow）

```bash
# 1) 取旧基线（expected）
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

`*-playwright-actual.png` / `*-playwright-diff.png` 的来历（把旧基线临时放回工作区，让 Playwright 重新判红）：

```bash
cp docs/qa/artifacts/20261210-golden-05-photo-scan-modal/*-expected.png \
   tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/  # 需按目标文件名改名
cd tests/e2e && STOWNEST_E2E_URL=http://localhost:<本分支 vite 端口> \
  npx playwright test specs/05-visual-golden-screenshots.spec.ts --project=android-golden --project=desktop-preview
# 产物：tests/e2e/test-results/05-visual-golden-screensho-*-05-photo-scan-modal--<project>/
#       05-photo-scan-modal-actual.png / -expected.png / -diff.png
```

> 注意：本机跑 golden 必须指向**本分支**的 Vite dev server（`STOWNEST_E2E_URL`）。本机默认的 5173 端口
> 可能被其它 worktree 的 dev server 占用，指向错了就会得到「另一份代码」的截图。

---

## 2. 两套数字口径（**不要混着说**）

| 口径 | 判定函数 | 分母 | 用途 |
| --- | --- | --- | --- |
| Playwright / pixelmatch | 默认 `threshold=0.2`（YIQ 归一化阈值）+ anti-alias 检测 | 视口总像素 | 门禁：`ratio > maxDiffPixelRatio(0.015)` 判红 |
| 本目录区域统计 | `\|ΔR\|+\|ΔG\|+\|ΔB\| > 60`（逐像素 RGB 绝对差之和） | 视口总像素 | 回答「变化落在哪」，不计入门禁 |

两套阈值函数不同，所以同一对图像的数字不相等（例如 `desktop-preview`：pixelmatch 0.08~0.09 vs 区域统计 0.0968）。
报告里引用时要带口径名。

### 2.1 Playwright/pixelmatch 实测（CI 与本地）

| 运行 | project | diff 像素 | ratio（分母=视口像素） | 备注 |
| --- | --- | ---: | ---: | --- |
| CI run `48650260863` attempt 1 | `android-golden` | 66,581 | 0.21 | 抓图时**无** toast |
| CI run `48650260863` attempt 2（retry） | `android-golden` | 70,960 | 0.22 | 抓图时**有** toast |
| CI run `48650260863` attempt 1 | `desktop-preview` | 99,439 | 0.08 | 无 toast |
| CI run `48650260863` attempt 2（retry） | `desktop-preview` | 103,823 | 0.09 | 无 toast（差异来自重跑渲染抖动） |
| 本地（head `6fc1f71`，旧基线放回后重跑） | `android-golden` | 70,960 | 0.22 | 有 toast |
| 本地（同上） | `desktop-preview` | 103,823 | 0.09 | — |

attempt 1 与 retry 的差值（`70,960-66,581=4,379`、`103,823-99,439=4,384`）正好是 §4 那个瞬时 toast 的面积量级。

### 2.2 区域统计（canonical pair：旧基线 → 已提交新基线）

原始输出：`region-diff-stats.txt`。

| project | 变化像素 / 总像素 | ratio | 包围盒 |
| --- | ---: | ---: | --- |
| `android-golden` | 93,063 / 329,160 | 0.2827 | x 0~389 / y 20~726 |
| `desktop-preview` | 125,512 / 1,296,000 | 0.0968 | x 496~943 / y 114~785 |

| project | 关注区域 | 变化像素 |
| --- | --- | ---: |
| `desktop-preview` | 3D 画布 / 左栏（x < 480） | **0** |
| `desktop-preview` | 模态列（x 453~987） | 125,512 |
| `desktop-preview` | 右栏（x > 1050） | **0** |
| `desktop-preview` | 顶栏（y < 100） | **0** |
| `desktop-preview` | 底部（y ≥ 800） | **0** |
| `desktop-preview` | 正中模态区（x 453~987 且 y 100~799） | 125,512 |
| `android-golden` | 顶栏（y < 160） | 5,119（**全部是瞬时 toast**，见 §4） |
| `android-golden` | 模态区（y 160~758） | 87,944 |
| `android-golden` | 底部导航（y ≥ 759） | **0** |

---

## 3. 与 PM 复核结论的逐条对照

| # | PM 复核结论 | 本次复核（本文口径） | 结论 |
| :-: | --- | --- | :--- |
| 1 | `desktop-preview` 变化集中在 x 453–987 / y 100–799 | 包围盒 x 496–943 / y 114–785，模态列（x 453–987）覆盖全部 125,512 个变化像素 | ✅ 一致（实测包围盒是复核区间的子集） |
| 2 | `desktop-preview` 右栏 x>1050 变化 0 | 0 | ✅ 一致 |
| 3 | `desktop-preview` 3D 画布区 x<480 变化 0 | 0 | ✅ 一致 |
| 4 | `desktop-preview` y<100 与 y≥800 变化 0 | y<100 = 0；y≥800 = 0 | ✅ 一致 |
| 5 | `android-golden` 变化仅 y 160–759（模态区） | 模态区 y 160–758 = 87,944，但 **y<160 还有 5,119** | ⚠️ 不一致：多出的 5,119 是瞬时 toast，不在模态里（见 §4）；**模态区本身与结论一致** |
| 6 | `android-golden` 顶栏 y<160 / 底部导航 y≥759 变化 0 | 底部 y≥759 = 0 ✅；顶栏 y<160 = 5,119 ❌（toast） | ⚠️ 底部一致，顶栏不一致（同上） |

差异原因是**成对图像的取法不同**：PM 复核时 `android-golden` 用的那一对没有抓到 toast；而本 PR 提交的
`android-golden` 新基线（`00f1ab3`）**恰好抓到了** toast，所以「旧基线 → 新基线」这一对在顶栏多了 5,119 像素。
`desktop-preview` 的新基线没有 toast，因此四条全部对上。

---

## 4. 需要记录的风险：`android-golden` 新基线里含一个瞬时 toast

- 证据：`toast-evidence-top-band.png` 第 1 行右图 —— 顶栏居中多出深色药丸「已切换回暖木实体质感」；
  这是 golden 用例流程里点 X-Ray / 切镜头触发的**瞬时 toast**（约 2~3 秒自动消失），与模态本身无关。
- 它出现在基线里的原因是抓图时机：新模态更高 → `waitForViewportIdle()` 收敛帧数变化，某次恰好在 toast 消失前截了图。
- 影响量化（pixelmatch 口径）：toast 面积 ≈ 4,38x 像素 ≈ **0.0133（1.33%）**：
  - `android-golden` 分母 329,160 → 1.33%（**距 1.5% 阈值只剩约 0.17pp**）；
  - `desktop-preview` 分母 1,296,000 → 0.34%（余量充足）。
- 结论：门禁不会因为 toast 的存在/缺失而误判（两种抓图都 < 1.5%），但 `android-golden` 余量很薄。
  若后续该 state 偶发判红，**先看 diff 是否只集中在顶栏药丸区域**（`toast-evidence-top-band.png` 可作为对照），
  而不是 UI 又变了。
- 彻底消除需要改 golden 用例（等 toast 消失后再截图，或对 toast 区域加 `mask`），属于测试策略变更，
  **本次未做**（前置要求禁止动其它基线与用例）；如需要，建议单开一条 ticket。

---

## 5. 目录清单

```
android-golden-expected.png              旧基线（8e88f66）
android-golden-actual.png                新基线（00f1ab3）
android-golden-diff.png                  像素差可视化（本目录口径）
android-golden-playwright-actual.png     Playwright 失败时的实际渲染（含 toast）
android-golden-playwright-diff.png       Playwright/pixelmatch diff（含 toast）
desktop-preview-expected.png             旧基线
desktop-preview-actual.png               新基线
desktop-preview-diff.png                 像素差可视化
desktop-preview-playwright-actual.png    Playwright 实际渲染
desktop-preview-playwright-diff.png      Playwright/pixelmatch diff
toast-evidence-top-band.png              toast 取证（两档视口顶栏 expected/actual 对照）
region-diff-stats.txt                    区域统计原始输出
region-diff-stats.py                     区域统计脚本（阈值 60）
make-diff.py                             diff 图生成脚本（阈值 60）
README.md                                本文件
```

相关报告：`docs/qa/11-p0-1-scan-result-fields-impl-verify.md` §5.1（golden 重定说明 + 区域统计）。
