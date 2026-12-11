# item 80 —— 取证/临时标记守卫（`guard:commit-markers`）+ marker 文档

一句话：**PR 引入的提交，标题里带 `EVIDENCE-ONLY` / `[TEMP]` / `[SKIP-CI]` 等标记 → CI 直接失败**，取证请走一次性分支。

## 为什么

item 79 取证「e2e job 后端不可达必须 FAIL」时，曾在 PR 分支留过两个提交：

| 提交 | 标题 | 内容 |
| --- | --- | --- |
| `663b934` | `ci(e2e): [EVIDENCE-ONLY] 临时掐掉后端，制造一次真实的 e2e job FAIL（item 79 反证 ①）` | e2e job 跑 Playwright 前 `kill "$(cat /tmp/stownest-api.pid)"` |
| `1f6de0f` | `Revert "ci(e2e): [EVIDENCE-ONLY] …"` | 把上面那段删掉（不带任何功能改动） |

revert 之后 CI 是绿的，但 `663b934` 仍在历史里：`git bisect` 落到它会得到一个「CI 绿、但被测后端根本没起」的假象，
`cherry-pick` 同理。这正是 item 79 要消灭的东西，所以把规矩做成门禁，而不是靠人记得。

## 判据（`scripts/ci/guard-commit-markers.mjs`）

- 扫描对象：**PR 引入的提交**（`pull_request.base.sha..HEAD`），只看**标题**（subject 第一行），大小写不敏感。
- 标记集（命中即 FAIL，**无白名单**），按类型给**不同的可行动处置**：
  | 类型 | 标记 | 失败提示 |
  | --- | --- | --- |
  | 取证类 | `EVIDENCE-ONLY`（裸词；正当标题里不会出现）、`NO-MERGE` / `DO-NOT-MERGE` | 请走一次性分支（例 `asahouse/ci-require-backend-proof`，永不合并），不要进 PR |
  | 临时/在途类 | `[TEMP]` / `[WIP]` / `[SKIP-CI]`（必须带方括号：`fix: temporary file cleanup` 这类正当标题不该被打红） | 请在合入前 squash 或改写提交标题；若确属取证用途，走一次性分支 |
- 输出：命中逐条打印 `提交 SHA:标题`（并标注属于哪一类）→ 完整 SHA 清单 → **按类分别打印处置 + 受影响的短 SHA** → `::error` → `exit 1`。
- 范围语义：
  - PR 事件 → `base.sha..HEAD`；取不到基线**失败**（「判不了」不等于「没问题」，不拿跳过换绿）；
  - 非 PR 事件（push/schedule/workflow_dispatch）→ 打印「跳过」并 exit 0（历史里已有的取证提交不追溯，否则 master 会永远红）；
  - 本地 → `--base <ref>` 或 `COMMIT_MARKER_BASE=<ref>`，默认 `origin/master`。
- CI 位置：`.github/workflows/ci-e2e-security.yml` 的 `e2e` job **第一步**（构建之前，和 `guard:icon-keys` / `guard:z-index` /
  `guard:text-token-*` 同一层：命中即失败）。该 workflow 对每个 PR 触发、无路径过滤；`ci-mobile.yml` 只在 `apps/mobile/**`
  变化时触发，而 item 79 的取证提交改的是 `ci-e2e-security.yml`（+ `tests/e2e/**`），恰好绕过它。
- 为了让默认 `fetch-depth: 1` 的 checkout 能拿到 PR 的提交，`e2e` job 的 `actions/checkout@v4` 加了 `fetch-depth: 0`
  （只为扫历史，不影响构建产物）。

## 反证（原始输出见 `01-guard-counter-proofs.txt`）

| # | 场景 | 结果 |
| --- | --- | --- |
| A | 本 PR 分支（`origin/master..HEAD`） | `0 命中 ✓`，exit 0 |
| B | 造一个 `[EVIDENCE-ONLY]` 标题的提交（本地 `tmp-proof-marker`，从不 push） | 命中并打印 `b800d4a:[EVIDENCE-ONLY] …（取证类）` + 处置「走一次性分支」，**exit 1** |
| B2 | 再造一个 `[WIP]` 标题的提交（同一临时分支） | 命中并标注「临时/在途类」+ 处置「squash 或改写标题；确属取证再走一次性分支」，**exit 1**（与 B 的提示不同） |
| C | 删掉该分支（`git branch -D tmp-proof-marker`） | 复绿，exit 0 |
| D | **真实提交** `663b934`（一次性分支 `asahouse/ci-require-backend-proof`，基线 `--base 64c02ed`） | 命中并打印 `663b934:ci(e2e): [EVIDENCE-ONLY] …`，**exit 1** |
| E | 非 PR 事件（`GITHUB_EVENT_NAME=push`） | 打印「跳过」并 exit 0（不追溯历史） |
| F | 基线解析不出来（`--base does-not-exist`） | **exit 1**（不拿跳过换绿） |

## 干净的取证姿势（marker 文档同步写在 item 79 证据包里）

一次性分支 `asahouse/ci-require-backend-proof`（**永不合并**，用完即弃）——item 79 的真实日志就来自它。
该分支与其草稿 PR #57 已完成使命并从远端删除（#57 显示 merged 只因 `663b934` 已在 master 历史里，属**空操作**；
master 工作流不含任何取证注入）。**证据以 run 日志为准（永久可达）**：

- run [48797472488](https://github.com/asahouse/StowNest/actions/runs/48797472488) / job `e2e`
  （[150026358628](https://github.com/asahouse/StowNest/actions/runs/48797472488/job/150026358628)）：
  `[backend-contract] FAIL 后端不可达…` + `探测 URL : http://127.0.0.1:5173/api/v1/health` + `探测结果 : HTTP 502`
- 同一 run 的 golden job（[150026357960](https://github.com/asahouse/StowNest/actions/runs/48797472488/job/150026357960)）：
  `SKIP 后端不可达（…：HTTP 502）—— 本 job 无后端为设计意图`

禁 cherry-pick / bisect 必须跳过 `663b934` 的说明见
`docs/qa/artifacts/20261211-item79-contract-mode-gate/README.md`「⛔ 取证提交标记」一节。
