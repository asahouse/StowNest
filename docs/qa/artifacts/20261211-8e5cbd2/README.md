# 进度归档：desktop 04 延时 toast 转「可追踪的债」（commit `8e5cbd2` / PR #36）

本目录是 **`scan-result-fields` 工作区最后一次任务的收口归档**：把 PO 已接受「本轮不处理」的
`desktop-preview / 04-expiry-lens-xray` 延时 toast 时序残留，从「口头已知」变成**有 issue、有四要素、有 CI 证据**的债。
归档对象是**已合入 master 的提交 `8e5cbd2`**（不是本归档提交自己）。

## 1. 一句话结论

文档已落地并合入 master（`bd77a0b`），PR #36 三条必过 check 全绿，债已挂在 **issue #35（OPEN）**；
本轮**没有**放开 `maxDiffPixelRatio`、**没有**加 `mask`，门禁照旧 1.5% / 18 张计数不变。

## 2. 归档对象

| 项目 | 值 |
| :--- | :--- |
| 任务来源 | PR #32（`9e2867f`）合并后，PO 复检接受 `desktop 04` 延时 toast「先不处理」，要求变成可追踪的债 |
| 债单 | [#35](https://github.com/asahouse/StowNest/issues/35) `[OPEN]` · label `qa` |
| 分支 | `asahouse/golden-04-late-toast-debt`（已合并，远端已删除） |
| 交付提交 | `8e5cbd2` docs(qa): 11 §5.4 把 desktop 04 延时 toast 登记为可追踪的债（issue #35） |
| 变更规模 | 1 个文件 `docs/qa/11-p0-1-scan-result-fields-impl-verify.md`，`+14 / -2` |
| PR | [#36](https://github.com/asahouse/StowNest/pull/36) `MERGED` @ `2026-12-11T00:48:35Z`，merge commit `bd77a0b` |
| 归档日期 | 2026-12-11 |

## 3. 时间线

| 时间（UTC） | 事件 |
| :--- | :--- |
| 2026-12-10 | PR #32 合入 master（`9e2867f`）：golden 统一等待 + 稳定性证据（`a1f268d`、`stability-3-runs.log` 入库） |
| 2026-12-10 | PO 复检结论：`desktop 04` 延时 toast 先不处理，但须为可追踪的债 → 建 issue #35 |
| 2026-12-11T00:48:35Z | PR #36 合并（`bd77a0b`），`8e5cbd2` 进 master |
| 2026-12-11T01:16:45Z | 后续 PR #37 合并（`2c98fca`，与本笔无关，仅说明 master 已前进） |

## 4. 交付内容（`docs/qa/11` §5.4 结论第 3 条，四要素）

| 要素 | 入档内容 |
| :--- | :--- |
| ① 已知时序残留 | `desktop-preview` / `04-expiry-lens-xray` 的 X-Ray toast「已开启轻透视模式，可查看柜内轮廓」**有时晚于静默窗口才上屏**，被截进该 state；现行基线不含它，故出现一块 toast 药丸差异。门禁不红（0.51% < 1.5%），性质是时序残留，不是稳定 UI 差异 |
| ② 幅度 | **6,575 px / 1,296,000 = 0.51%**（pixelmatch 口径，`ratio 0.01`）；同一次现象在审计口径（单像素 `|ΔR|+|ΔG|+|ΔB| > 60`）为 **8,342 px**；区域仅 toast 药丸矩形 `x 608~831 / y 20~62`，矩形外 0 变化 |
| ③ 复现条件 | **两档同跑**（`--project=android-golden --project=desktop-preview`）反复出现；**单跑 `desktop-preview` 不出现**。同代码同基线只差运行编排 → 时序问题 |
| ④ 若真 flake 的首选手法 | 先等 toast 出现 → 再等它退净的**确定性触发**；**禁止 `mask` 遮 toast 区域**（永久失去该区域回归覆盖）；**禁止放宽 `maxDiffPixelRatio`**（为绿放宽门槛） |

现行兜底（已在 `a1f268d` / PR #32 落地）：`waitForToastGone()` 进共享入口 `expectGolden()`，并加 350ms 静默窗口双重确认；
它覆盖 350ms 内的迟到提示，**覆盖不了更晚出现的**——这正是 #35 的待办范围。

## 5. 门禁证据（PR #36，run `48680932073`）

| check | 结果 | 耗时 | job |
| :--- | :-: | ---: | :--- |
| `e2e` | pass | 19m19s | 149631266065 |
| `e2e-visual-golden` | pass | 4m14s | 149631266537 |
| `security` | pass | 19s | 149631266465 |

复核命令：

```sh
gh pr view 36 --json state,mergedAt,mergeCommit,changedFiles,additions,deletions
gh pr checks 36
gh issue view 35 --json number,state,title
git log --oneline -1 8e5cbd2 && git show --stat 8e5cbd2
```

三连跑原始输出（stable gate 侧证据，属本笔的上游输入）：
`docs/qa/artifacts/20261210-golden-05-photo-scan-modal/stability-3-runs.log`。

## 6. 遗留 / 下一步

1. **issue #35 仍 OPEN**：等真正需要处理延时 toast 时，按四要素里的「④ 首选手法」做确定性触发，不要 mask、不要放宽阈值。
2. `desktop 05` 在 §5.4 表中「口径 B 未单独测得（受 04 时序影响）」，仅给了口径 A 5,990 px；如需并入同一张债单，属 #35 的可选补充，不影响本轮合入结论。
3. 本工作区分支已合并且远端删除；后续若要继续这条线，从 `origin/master` 重新起分支。

## 7. 收口时的环境备注（便于复核，不是结论）

本轮末次 CI 轮询被进程终止打断，恢复时该工作区工作树缺了 `docs/`、`tests/` 等已跟踪文件（`git status` 报 383 个 `D`）。
已用 `git checkout -- .` 复原并确认 `git status` 干净、HEAD = `8e5cbd2`，**未丢失任何提交**；上面的门禁证据是用
`gh pr view/checks 36` 复核出来的，不是凭记忆填写。
