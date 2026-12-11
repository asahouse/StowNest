#!/usr/bin/env node
/**
 * 取证/临时标记守卫（item 80）—— PR 分支里不许出现 `[EVIDENCE-ONLY]` 这类提交。
 *
 * 为什么要它：item 79 取证「e2e job 后端不可达必须 FAIL」时，曾在 PR 分支上留过
 * `663b934 [EVIDENCE-ONLY] …`（在 e2e job 跑 Playwright 前 kill 掉后端）和它的 revert `1f6de0f`。
 * 那次 revert 之后 CI 是绿的，但**那个 commit 本身仍在历史里**：将来有人 `git bisect` 落到它，
 * 会得到一个「CI 绿、但被测后端根本没起」的假象——正是 item 79 要消灭的东西；cherry-pick 同理。
 *
 * 所以把规矩变成门禁：**PR 引入的提交，标题里出现取证/临时标记 → CI 直接失败**，
 * 取证请走一次性分支（例：`asahouse/ci-require-backend-proof`，永不合并，用完即弃）。
 *
 * 判据（只扫提交标题 = subject 第一行，且大小写不敏感；扫 body 会把「解释这条规矩」的文字误判）：
 *   - 取证类：`EVIDENCE-ONLY`（裸词；这个词不会出现在正当标题里）、`NO-MERGE` / `DO-NOT-MERGE`
 *     → 处置提示「走一次性分支」；
 *   - 临时/在途类：`[TEMP]` / `[WIP]` / `[SKIP-CI]`（必须带方括号：`fix: temporary file cleanup` 这类正当标题不该被打红）
 *     → 处置提示「合入前 squash 或改写标题；确属取证再走一次性分支」。
 *   两类都 exit 1、都打印 `SHA:标题`，没有白名单。
 *
 * 扫描范围（只扫「本 PR 引入的提交」，不追溯历史——历史里已有的取证提交不该让 master 永远红）：
 *   - PR 事件（`GITHUB_EVENT_NAME=pull_request*`）：`<pull_request.base.sha>..HEAD`，取不到就让本次守卫**失败**
 *     （静默跳过等于把门禁变成装饰，与 item 79 的判据哲学相反）；
 *   - 非 PR 事件（push / schedule / workflow_dispatch）：打印「非 PR 事件，跳过」并退出 0；
 *   - 本地：`--base <ref>` 或 `COMMIT_MARKER_BASE=<ref>` 指定基线，默认 `origin/master`。
 *
 * 没有白名单：命中即 exit 1。要放过某个提交，只能改写历史或换走一次性分支——有意为之。
 *
 * 用法：
 *   node scripts/ci/guard-commit-markers.mjs                       # 本地：origin/master..HEAD
 *   node scripts/ci/guard-commit-markers.mjs --base origin/master  # 显式基线
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

/** 两类标记的处置完全不同：把它们的提示分开，失败信息才「可行动」 */
const REMEDIES = {
  evidence: {
    title: '取证类',
    labels: 'EVIDENCE-ONLY / NO-MERGE / DO-NOT-MERGE',
    action: '请走一次性分支（例 asahouse/ci-require-backend-proof，永不合并），不要进 PR'
  },
  // [WIP] / [TEMP] 更常见的情况是「忘了 squash」而不是取证，直接让人去开一次性分支会误导。
  transient: {
    title: '临时/在途类',
    labels: '[TEMP] / [WIP] / [SKIP-CI]',
    action: '请在合入前 squash 或改写提交标题；若确属取证用途，走一次性分支'
  }
};

const MARKERS = [
  { label: 'EVIDENCE-ONLY', remedy: 'evidence', pattern: /evidence-only/i },
  { label: 'NO-MERGE / DO-NOT-MERGE', remedy: 'evidence', pattern: /(?:^|[^a-z])(?:do-)?no-merge(?:[^a-z]|$)/i },
  { label: '[TEMP]', remedy: 'transient', pattern: /\[\s*temp\s*\]/i },
  { label: '[WIP]', remedy: 'transient', pattern: /\[\s*wip\s*\]/i },
  { label: '[SKIP-CI]', remedy: 'transient', pattern: /\[\s*skip-ci\s*\]/i }
];

const argv = process.argv.slice(2);
function argOf(name) {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function revParse(ref) {
  try {
    return git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  } catch {
    return null;
  }
}

/** 读 GitHub PR 事件里的 base sha（checkout fetch-depth: 0 时该提交一定在本地） */
function baseShaFromEvent() {
  const path = process.env.GITHUB_EVENT_PATH;
  if (!path || !existsSync(path)) return null;
  try {
    const event = JSON.parse(readFileSync(path, 'utf8'));
    const sha = event?.pull_request?.base?.sha;
    return typeof sha === 'string' && sha.length > 0 ? sha : null;
  } catch {
    return null;
  }
}

/**
 * 解析扫描基线。返回 `{ base, source }`，或 `null` 表示「按设计跳过」（非 PR 事件）。
 * 解析不出来时抛错由调用方转成 exit 1 —— 不允许「不知道范围就绿」。
 */
function resolveBase() {
  const explicit = argOf('base') ?? process.env.COMMIT_MARKER_BASE;
  if (explicit) {
    const sha = revParse(explicit);
    if (!sha) throw new Error(`指定的基线 ${explicit} 在本地不存在（先 git fetch）`);
    return { base: sha, label: explicit, source: '--base / COMMIT_MARKER_BASE' };
  }

  const eventName = process.env.GITHUB_EVENT_NAME ?? '';
  const isPullRequest = eventName.startsWith('pull_request');
  if (process.env.GITHUB_ACTIONS === 'true' && !isPullRequest) {
    return null;
  }

  if (isPullRequest) {
    const baseSha = baseShaFromEvent();
    if (baseSha && revParse(baseSha)) {
      return { base: baseSha, label: baseSha.slice(0, 7), source: 'pull_request 事件 base.sha' };
    }
    const baseRef = process.env.GITHUB_BASE_REF;
    if (baseRef) {
      const sha = revParse(`origin/${baseRef}`) ?? revParse(baseRef);
      if (sha) return { base: sha, label: `origin/${baseRef}`, source: 'GITHUB_BASE_REF' };
    }
    throw new Error(
      'PR 事件里取不到 base（base.sha / GITHUB_BASE_REF 都不可用）。' +
        '不是「没问题」，是「判不了」——请给 checkout 加 fetch-depth: 0，不要用跳过换绿。'
    );
  }

  const sha = revParse('origin/master') ?? revParse('master');
  if (sha) return { base: sha, label: 'origin/master', source: '本地默认值' };
  throw new Error('本地取不到 origin/master / master 基线：先 git fetch，或用 --base <ref> 指定');
}

function main() {
  console.log('[commit-markers] 找 PR 引入的提交标题里的取证/临时标记（item 80）');

  let resolved;
  try {
    resolved = resolveBase();
  } catch (error) {
    console.error(`[commit-markers] 判不了扫描范围 ✗ ${error instanceof Error ? error.message : String(error)}`);
    console.error('::error title=Commit marker guard cannot resolve range::见上方错误');
    process.exit(1);
  }

  if (resolved === null) {
    console.log(
      `[commit-markers] 非 PR 事件（GITHUB_EVENT_NAME=${process.env.GITHUB_EVENT_NAME ?? '(未设)'}）：跳过。` +
        '历史里已有的取证提交不追溯（否则 master 会永远红）。'
    );
    return;
  }

  const shas = git(['rev-list', '--no-merges', `${resolved.base}..HEAD`]).split('\n').filter(Boolean);
  console.log(
    `[commit-markers] 扫描范围：${resolved.label}..HEAD（基线来源=${resolved.source}，共 ${shas.length} 个提交）`
  );

  const hits = [];
  for (const sha of shas) {
    const subject = git(['show', '-s', '--format=%s', sha]);
    const matched = MARKERS.filter((marker) => marker.pattern.test(subject));
    if (matched.length > 0) {
      const labels = matched.map((m) => m.label);
      const remedies = [...new Set(matched.map((m) => m.remedy))];
      hits.push({ sha, subject, labels, remedies });
      const kind = remedies.map((r) => REMEDIES[r].title).join(' + ');
      console.log(`  ${sha.slice(0, 7)}:${subject} → 命中标记 ${labels.join(', ')}（${kind}）`);
    }
  }

  if (hits.length > 0) {
    console.error(`[commit-markers] 命中 ${hits.length} 个取证/临时标记提交 ✗`);
    for (const hit of hits) console.error(`  ${hit.sha}:${hit.subject}`);
    // 按标记类型给不同的、可执行的处置：取证类换分支，临时/在途类先改历史（squash / 改写标题）。
    for (const remedy of ['evidence', 'transient']) {
      const affected = hits.filter((hit) => hit.remedies.includes(remedy));
      if (affected.length === 0) continue;
      const { title, labels, action } = REMEDIES[remedy];
      console.error(`[commit-markers] 处置 · ${title}（${labels}）：${action}`);
      console.error(`[commit-markers]   ← ${affected.map((hit) => hit.sha.slice(0, 7)).join(', ')}`);
    }
    console.error(
      '[commit-markers] 为什么不让它进 PR：落到 `[EVIDENCE-ONLY]` 这种 commit 上会得到「CI 绿但被测环境没起」的假象' +
        '（item 79 的 663b934 就是），bisect / cherry-pick 会把它当成正常状态。'
    );
    console.error('::error title=Commit marker found in PR::见上方 SHA:标题 清单与处置');
    process.exit(1);
  }

  console.log('[commit-markers] 0 命中：PR 提交标题里没有取证/临时标记 ✓');
}

main();
