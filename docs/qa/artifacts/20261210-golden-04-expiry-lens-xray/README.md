# Golden `04-expiry-lens-xray`（android-golden）基线重定取证

**一句话**：这张冻结基线（`origin/master` 上的 `04-expiry-lens-xray-android-golden-win32.png`）里本来就烤进了
X-Ray 开关的 **2.6s 瞬时 toast**「已开启轻透视模式，可查看柜内轮廓」；本轮把「等瞬时提示退净」做成 golden 截图前的
**统一稳定条件**（`expectGolden()` 里调用 `waitForToastGone()`）后，它必然判红。因此只重定**这一个文件**，
与 `05-photo-scan-modal` 同源——不是「为绿放宽」，而是把「一次性状态不该进基线」这条原则补到最后一个漏网基线。

| 项目 | 值 |
| --- | --- |
| Golden state | `04-expiry-lens-xray.png`（`Core 5 Golden Screenshots` 第 4 张） |
| 视口 / project | `android-golden`（390×844，dpr 2）——**只有这一档**的基线含 toast；`desktop-preview` 的 04 不含 toast，本轮未动 |
| 旧基线（expected） | `origin/master` 冻结点：`git show origin/master:tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/04-expiry-lens-xray-android-golden-win32.png` |
| 新基线（actual） | 统一等待 toast 退净后的渲染（本轮重定，`git status` 确认**只改这一个文件**） |
| 触发原因 | golden 截图前统一加 `waitForToastGone()`（toast 文案清空 + `opacity=0`）→ 基线里的 toast 不再出现 |
| 门禁 | `maxDiffPixelRatio = 0.015`（**未放宽**）、`maxDiffPixels` 未设置、断言未减、总覆盖仍 18 张 `skipped=0` |

---

## 1. 数字（两套口径都写，**别混着说**）

| 口径 | 判定函数 | 旧基线 vs 新渲染 |
| --- | --- | --- |
| Playwright / pixelmatch（门禁口径） | `threshold=0.2`（YIQ）+ anti-alias 检测，分母=视口像素 | **7,835 px，ratio 0.03**（`7835/329160 = 0.0238`）→ 0.015 阈值下判红 |
| 区域统计（回答「变化落在哪」，不计入门禁） | 单像素 `\|ΔR\|+\|ΔG\|+\|ΔB\| > 60` | **9,145 px / 329,160 = 0.0278** |

区域统计（原始输出见 `region-diff-stats.txt`）：

| 区域 | 变化像素 |
| --- | ---: |
| 包围盒 | x 97~292 / y 20~71（196 × 52 px 的药丸区域） |
| **toast 药丸矩形（x 97~292 / y 20~71）内** | **9,145（= 全部变化）** |
| **toast 药丸矩形外** | **0** |

也就是说：**变化 100% 落在 toast 药丸那一小块矩形里**，3D 画布、右栏、抽屉面板、底部导航等其余区域一个像素都没变。

## 2. 三张图

| 文件 | 内容 |
| --- | --- |
| `android-golden-expected.png` | 旧基线（master 冻结版，**含 toast 药丸**） |
| `android-golden-actual.png` | 新基线（统一等待后，**无 toast**） |
| `android-golden-diff.png` | 像素差可视化：expected 的灰度淡化底图 + 越阈值像素涂纯红（阈值 60，与统计脚本同口径） |
| `android-golden-playwright-diff.png` | Playwright/pixelmatch 自己生成的 diff（判红那次的 `Diff:` 产物） |

## 3. 复现命令（仓库根目录）

```bash
# 旧基线（含 toast）
git show origin/master:tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/04-expiry-lens-xray-android-golden-win32.png \
  > docs/qa/artifacts/20261210-golden-04-expiry-lens-xray/android-golden-expected.png
# 新基线（当前工作区）
cp tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/04-expiry-lens-xray-android-golden-win32.png \
  docs/qa/artifacts/20261210-golden-04-expiry-lens-xray/android-golden-actual.png
# diff 与统计
python docs/qa/artifacts/20261210-golden-04-expiry-lens-xray/make-diff.py
python docs/qa/artifacts/20261210-golden-04-expiry-lens-xray/region-diff-stats.py
```

判红原文（把旧基线放回工作区后跑 golden，统一等待生效 → 该 state 必然红）：

```
  x   1 [android-golden] › specs\05-visual-golden-screenshots.spec.ts:251:3 › Lane D Visual QA & Golden Screenshots Gate › Core 5 Golden Screenshots (01-splash ~ 05-photo-scan-modal)
    Error: expect(page).toHaveScreenshot(expected) failed
      7835 pixels (ratio 0.03 of all image pixels) are different.
      Snapshot: 04-expiry-lens-xray.png
```

> 本机跑 golden 必须指向**本分支**的 Vite dev server（`STOWNEST_E2E_URL`）；默认 5173 端口常被其它 worktree 占用。

## 4. 边界（本次改动的红线）

- 只重定 `04-expiry-lens-xray-android-golden-win32.png` 一个文件（`git status` 可验）；
- `desktop-preview` 的 04、`06~09` 两档、`05-photo-scan-modal` 两张**全部未动**；
- `maxDiffPixelRatio` 仍 `0.015`、`maxDiffPixels` 未设置、断言未减、总覆盖仍 18 张 `skipped=0`；
- 稳定性证据（连续 3 次非 update 复跑，每次 10 passed / `captured=18/18 failed=0 missing=0`）见
  `../20261210-golden-05-photo-scan-modal/stability-3-runs.log`。

相关报告：`docs/qa/11-p0-1-scan-result-fields-impl-verify.md` §5.2（本条）与 §5.1（05 的重定与统一等待）。
