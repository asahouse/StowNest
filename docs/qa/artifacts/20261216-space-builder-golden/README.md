# SpaceBuilder（搭空间）Phase B-2 Golden 重定证据

- 日期：2026-12-16（本地验证快照 2026-12-15 18:45 -08:00）
- 基线：`origin/master` = `71ed2435285edaa243c9ef982681156bb35bb59b`
- 对应变更：`apps/mobile` 搭空间 Phase B-2（空态 E0-C 重排 + 一次性 coach + 空态 CTA）
- 容差：`maxDiffPixelRatio = 0.015` **未改**；不修改任何 golden 断言或宽高。

## 1. 有意变更的 2 张快照（仅 `06-state-empty-room`）

| 快照文件 | 视口 | 旧基线 sha256 | 变更后 sha256 | 像素差异（旧基线 vs 变更后） |
| :--- | :--- | :--- | :--- | :--- |
| `tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/06-state-empty-room-android-golden-win32.png` | android-golden 390×844 | `c904c1a58b8f3ad0b9339dc29910b5f36942d623b999d9141876c5c6b0acf157` | 见工作区文件（`git status` 中该文件） | **67,004 / 329,160 = 20.36%**（逐像素比较，旧基线 vs 新基线） |
| `tests/e2e/specs/05-visual-golden-screenshots.spec.ts-snapshots/06-state-empty-room-desktop-preview-win32.png` | desktop-preview 1440×900 | `bc34a9789770e39c882ab7105910cbc261d32afc95eec85d41a1063db424e9b7` | 见工作区文件（`git status` 中该文件） | **122,618 / 1,296,000 = 9.46%**（逐像素比较，旧基线 vs 新基线） |

**归因文字**：差异全部来自 E0-C「房间内无家具」空态 BottomSheet 区重排——旧静态文案「这间屋企还空着」替换为可点主 CTA「房间已就绪，放点家具吧」+「开始搭空间」按钮（48dp 高），并新增 3D 视口顶部一次性 coach 卡（有数据缺口时出现、不自动弹任务层，关闭写本地标记）；无 3D 画布渲染基线变更（`NoToneMapping + SRGBColorSpace` 未动）。两张新基线为**有意重定**，不是放宽容差。

## 2. 三图文件（expected / actual / diff）

- `android-golden/06-state-empty-room-expected.png`（旧基线，sha256 同旧基线 `c904c1a5…`）
- `android-golden/06-state-empty-room-actual.png`（新渲染，像素与新基线 0 差异）
- `android-golden/06-state-empty-room-diff.png`（Playwright/pixelmatch 差异图，67,004 像素）
- `desktop-preview/06-state-empty-room-expected.png`（旧基线 `bc34a978…`）
- `desktop-preview/06-state-empty-room-actual.png`（新渲染，像素与新基线 0 差异）
- `desktop-preview/06-state-empty-room-diff.png`（差异图，122,618 像素）

## 3. 全量对账结果（命令与输出）

命令：

```bash
# 1) 正常回归（不更新快照）
node ./node_modules/@playwright/test/cli.js test specs/05-visual-golden-screenshots.spec.ts \
  --project=android-golden --project=desktop-preview --reporter=list
# → 10 passed (18 snapshots captured, 0 failed / 0 skipped / 0 missing)

# 2) 全量 --update-snapshots 对账
node ./node_modules/@playwright/test/cli.js test specs/05-visual-golden-screenshots.spec.ts \
  --project=android-golden --project=desktop-preview --update-snapshots --reporter=list
# → 10 passed
git status --short | grep '\.png$'
```

`--update-snapshots` 后 `git diff --name-only` 中 golden 快照恰好为上述 2 个文件；其余 **16 张快照字节一致 / 0 像素变化**（未被改写）。运行 09 矩阵时测试脚本对历史取证目录 `docs/qa/artifacts/20261212-a-group-overlay/screens/*.png` 的覆盖已按规则 `git checkout origin/master -- <file>` 还原，不纳入本 PR。
