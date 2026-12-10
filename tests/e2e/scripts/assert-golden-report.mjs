// 防假绿守卫（PR #1 方案 A）：Golden Screenshots 在 windows-latest 的独立 job 执行。
//
// specs/05-visual-golden-screenshots.spec.ts 内部已对「截图实际执行张数」做了硬断言
// （每个 Golden 视口 9 张、跨视口汇总 18 张）。本脚本再对 Playwright JSON reporter 的落盘结果
// 做一次等值断言，覆盖 spec 内断言够不到的两类假绿：
//   1. CI job 的 --project 过滤器被改成只跑单档视口（5 tests / 9 张）时，
//      「最后一个 project 收尾汇总 18 张」的断言不会触发；
//   2. 剧本被 skip / only / 提前失败吞掉时，日志里的 passed 数仍然可能是绿的。
//
// 期望值全部来自源码约定（5 个剧本 × 2 档 win32 Golden 视口 = 10 个用例，0 skip）：
//   - tests/e2e/specs/05-visual-golden-screenshots.spec.ts 中 5 个 test(...)
//   - playwright.config.ts 中 android-golden / desktop-preview 两档视口
// 任一项不满足即 exit 1，并打印期望 / 实际。
import { existsSync, readFileSync } from 'node:fs';

const GOLDEN_PROJECTS = ['android-golden', 'desktop-preview'];
const GOLDEN_TESTS_PER_PROJECT = 5;
const GOLDEN_SNAPSHOTS_PER_PROJECT = 9;
const EXPECTED_TESTS = GOLDEN_TESTS_PER_PROJECT * GOLDEN_PROJECTS.length;
const EXPECTED_SNAPSHOTS = GOLDEN_SNAPSHOTS_PER_PROJECT * GOLDEN_PROJECTS.length;

const reportPath = process.argv[2] ?? 'test-results/golden-report.json';

function die(title, detail) {
  console.error(`::error title=${title}::${detail}`);
  process.exit(1);
}

if (!existsSync(reportPath)) {
  die('Golden JSON report missing', `${reportPath} not found — the golden spec did not produce a JSON report.`);
}

let report;
try {
  report = JSON.parse(readFileSync(reportPath, 'utf8'));
} catch (error) {
  die('Golden JSON report unreadable', `${reportPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
}

const perProject = new Map();

function walk(suites) {
  for (const suite of suites ?? []) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const project = test.projectName ?? '(unknown project)';
        if (!perProject.has(project)) perProject.set(project, { tests: 0, statuses: [] });
        const entry = perProject.get(project);
        entry.tests += 1;
        entry.statuses.push(test.status ?? '(unknown status)');
      }
    }
    walk(suite.suites);
  }
}

walk(report.suites);
const stats = report.stats ?? {};
const expected = stats.expected ?? 0;
const skipped = stats.skipped ?? 0;
const unexpected = stats.unexpected ?? 0;
const flaky = stats.flaky ?? 0;

console.log(`golden projects=${GOLDEN_PROJECTS.join('+')} expectedSnapshots=${EXPECTED_SNAPSHOTS}`);
for (const project of GOLDEN_PROJECTS) {
  const entry = perProject.get(project);
  console.log(
    `  ${project}: tests=${entry?.tests ?? 0}/${GOLDEN_TESTS_PER_PROJECT} statuses=${entry?.statuses.join(',') ?? '(none)'}`
  );
}
console.log(`  stats: expected=${expected} skipped=${skipped} unexpected=${unexpected} flaky=${flaky}`);

if (expected !== EXPECTED_TESTS) {
  die(
    'Golden test count mismatch',
    `expected=${expected}, want ${EXPECTED_TESTS} (5 specs × ${GOLDEN_PROJECTS.length} win32 golden viewports) — refusing fake green.`
  );
}
if (skipped !== 0) {
  die('Golden tests skipped', `expected skipped=0, actual skipped=${skipped} — refusing fake green.`);
}
if (unexpected !== 0 || flaky !== 0) {
  die(
    'Golden tests not cleanly green',
    `expected unexpected=0 and flaky=0, actual unexpected=${unexpected} flaky=${flaky} — refusing fake green.`
  );
}

const recordedProjects = [...perProject.keys()].sort();
const wantedProjects = [...GOLDEN_PROJECTS].sort();
if (recordedProjects.join(',') !== wantedProjects.join(',')) {
  die(
    'Golden viewport matrix mismatch',
    `reported projects=[${recordedProjects.join(',')}], want [${wantedProjects.join(',')}] — refusing fake green.`
  );
}
for (const project of GOLDEN_PROJECTS) {
  const entry = perProject.get(project);
  if (!entry || entry.tests !== GOLDEN_TESTS_PER_PROJECT) {
    die(
      'Golden viewport test count mismatch',
      `${project}: tests=${entry?.tests ?? 0}, want ${GOLDEN_TESTS_PER_PROJECT} — refusing fake green.`
    );
  }
}

console.log(
  `OK: ${expected} golden tests / ${EXPECTED_SNAPSHOTS} win32 baselines executed across ${GOLDEN_PROJECTS.join(' + ')}, 0 skipped.`
);
