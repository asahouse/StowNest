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
