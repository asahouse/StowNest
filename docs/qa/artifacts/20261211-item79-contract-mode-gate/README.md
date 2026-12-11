# item 79 —— 契约探针「模式判据」证据包

一句话：**能不能 SKIP 不再由探测结果决定，而由 job 自己声明的模式决定。**
`E2E_REQUIRE_BACKEND=1`（只有 `e2e` job 设）→ 前端/后端探测失败一律 **FAIL**；未设（`e2e-visual-golden`）→ **SKIP** 且必须打印「本 job 无后端为设计意图」。

## 文件

| 文件 | 内容 |
| --- | --- |
| `01-e2e-job-FAIL-run48786754913.txt` | **反证 ①**：e2e 模式 + 后端不可达 → FAIL（真实 CI job 日志，含 `E2E_REQUIRE_BACKEND: 1` env 回显、FAIL 行、探测 URL、HTTP 502） |
| `02-golden-job-SKIP-run48787774841.txt` | **反证 ②**：golden 模式（未设变量）+ 后端不可达 → SKIP（真实 CI job 日志，含「本 job 无后端为设计意图 / 这不是静默退化」） |
| `03-e2e-job-OK-run48787774841.txt` | **反证 ③**：e2e 模式 + 后端正常 → OK + 325 passed（真实 CI job 日志；另附 #51 行合入那次 315 passed 的 run 号与行号） |
| `04-local-mode-matrix.txt` | 本地桩服务 + 真实探针的模式矩阵（FAIL / SKIP / 开关值解析；仅速查，不算 CI 证据） |
| `05-bundle-bytes.txt` | 体积口径新旧并列：主 chunk 160016 B（0 变化）、首屏 eager 闭包 834987 B / 6 文件（0 变化），含两次测量命令与输出 |
| `06-dist-grep.txt` | `git grep --no-index` 对 `dist/` 查探针关键字：**0 命中**（含本次新增的 `E2E_REQUIRE_BACKEND`），外加 `pnpm guard:prod-probes` 输出 |

## 二次核对（命令）

```bash
gh run view 48786754913 --log --job=149988998458 | grep backend-contract   # ① FAIL（commit 663b934，EVIDENCE-ONLY）
gh run view 48787774841 --log --job=149992505559 | grep backend-contract   # ② SKIP（golden，未设变量）
gh run view 48787774841 --log --job=149992505495 | grep backend-contract   # ③ OK  （e2e，E2E_REQUIRE_BACKEND=1）
```

## 取证用的临时失败是怎么制造的

`663b934`（`[EVIDENCE-ONLY]`）在 e2e job 跑 Playwright 之前 `kill "$(cat /tmp/stownest-api.pid)"` + `sleep 3`，
于是 `http://127.0.0.1:5173/api/v1/health`（vite 代理 → 后端）拿不到 200，`E2E_REQUIRE_BACKEND=1` 模式下探针必须 FAIL。
该改动由紧随其后的 `1f6de0f` **revert 复原**（普通 revert commit，未 force-push，红 run 保留为证据）。
临时改动只碰 e2e job 的 Playwright step，不涉及判据、断言、基线、`maxDiffPixelRatio`、门禁数字。

> 上面那两行是**当时的做法**。事后 PO 裁定（item 80）：取证提交不该进 PR 分支——
> 见下一节「⛔ 取证提交标记：禁止 cherry-pick / bisect 必须跳过」。新做法是一律走一次性分支。

## ⛔ 取证提交标记：禁止 cherry-pick / bisect 必须跳过（item 80）

`663b934` 与 `1f6de0f` 是 **item 79 的取证提交与其 revert**（已在 master 历史里，PR #53 合入的 merge 是 `fffddd3`）。

- **禁止 cherry-pick** 这两个提交（尤其 `663b934`）：它的内容是在 e2e job 里 kill 掉后端。
  单独摘出来用，就等于把「后端没起」当成正常状态，与 item 79 要消灭的假象完全一致。
- **`git bisect` 落到 `663b934` 时必须跳过**（`git bisect skip 663b934`）：落到它会得到「CI 绿、但被测后端根本没起」的假象；
  bisect 一旦把这种 commit 当作 good/bad 的采样点，结论就不可信。`1f6de0f` 是它的 revert，只是把上面那段删掉，同样不携带任何功能改动。
- **正确取证姿势**：一次性分支 `asahouse/ci-require-backend-proof`（**永不合并**，用完即弃）——
  该方法已经跑通，但該分支与其草稿 PR #57 已完成使命、已从远端删除（#57 显示 merged 只是因为 `663b934`
  本身已在 master 历史里，属**空操作**：master 上的 `.github/workflows/ci-e2e-security.yml` 不含任何取证注入，
  可用 `git grep -n "stownest-api.pid" origin/master -- .github/workflows/ci-e2e-security.yml` 复核，
  只剩既有的「启动后端」与「收尾 kill」两处）。**证据以 run 日志为准（永久可达）**：
  - 真实 FAIL 日志：run [48797472488](https://github.com/asahouse/StowNest/actions/runs/48797472488) / job `e2e`（[150026358628](https://github.com/asahouse/StowNest/actions/runs/48797472488/job/150026358628)）——`探测 URL : http://127.0.0.1:5173/api/v1/health`、`探测结果 : HTTP 502`；
  - 同一 run 的 golden job（[150026357960](https://github.com/asahouse/StowNest/actions/runs/48797472488/job/150026357960)）给出 SKIP + 「本 job 无后端为设计意图」。
  将来再取证就重新开一条新的一次性分支（同类型，名子自取），不要复活 `663b934`。
- **门禁兜底**：`scripts/ci/guard-commit-markers.mjs`（CI 步骤 `Commit marker guard (item 80)`）会对 PR 引入的提交标题
  扫描 `EVIDENCE-ONLY` / `NO-MERGE` / `[TEMP]` / `[WIP]` / `[SKIP-CI]`，命中即 FAIL 并打印 `提交 SHA:标题`，无白名单。
  非 PR 事件跳过（历史里已有的取证提交不追溯，否则 master 会永远红）。

