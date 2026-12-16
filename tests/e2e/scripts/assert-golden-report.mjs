// 防假绿守卫（PR #1 方案 A）：Golden Screenshots 在 windows-latest 的独立 job 执行。
//
// specs/05-visual-golden-screenshots.spec.ts 内部已对「截图实际执行张数」做了硬断言
// （每个 Golden 视口 9 张、跨视口汇总 18 张）。本脚本再对 Playwright JSON reporter 的落盘结果
// 做一次等值断言，覆盖 spec 内断言够不到的两类假绿：
//   1. CI job 的 --project 过滤器被改成只跑单档视口（5 tests / 9 张）时，
//      「最后一个 project 收尾汇总 18 张」的断言不会触发；
//   2. 剧本被 skip / only / 提前失败吞掉时，日志里的 passed 数仍然可能是绿的。
//
// 期望值全部来自源码约定（8 个剧本 × 2 档 win32 Golden 视口 = 16 个用例，0 skip）：
//   - tests/e2e/specs/05-visual-golden-screenshots.spec.ts 中 8 个 test(...)
//     （Core 5 共 1 个 + 11 个补充状态各 1 个 = 12 张/视口；B-3 新增 10/11/12 三个搭空间状态）
//   - playwright.config.ts 中 android-golden / desktop-preview 两档视口
// 任一项不满足即 exit 1，并打印期望 / 实际。
//
// 基础设施失败 vs 视觉/用例失败（PO 硬要求）：
//   - 报告文件不存在 → job 未执行任何用例（基础设施失败），不是视觉回归；
//   - 报告存在但 stats.expected === 0 → 同上，一个用例都没跑，不是视觉回归；
//   - 其余计数不匹配（例如只跑了单档视口 5 个用例）→ 属于用例/配置层面的失败。
// 这两类「零用例执行」分支统一以 exit 1 结束，但错误文案固定包含
// "no tests executed / infrastructure failure"，便于日志检索与误导排查。
import { existsSync, readFileSync } from 'node:fs';

const GOLDEN_PROJECTS = ['android-golden', 'desktop-preview'];
const GOLDEN_TESTS_PER_PROJECT = 8;
const GOLDEN_SNAPSHOTS_PER_PROJECT = 12;
const EXPECTED_TESTS = GOLDEN_TESTS_PER_PROJECT * GOLDEN_PROJECTS.length;
const EXPECTED_SNAPSHOTS = GOLDEN_SNAPSHOTS_PER_PROJECT * GOLDEN_PROJECTS.length;

const reportPath = process.argv[2] ?? 'test-results/golden-report.json';

function die(title, detail) {
  console.error(`::error title=${title}::${detail}`);
  process.exit(1);
}

if (!existsSync(reportPath)) {
  die(
    'Golden report missing (infrastructure failure)',
    `${reportPath} not found — job 未执行任何用例（基础设施失败）: no tests executed / infrastructure failure. ` +
      'The golden spec never produced a JSON report (Playwright CLI did not start, dependency install or dev-server startup failed). ' +
      'This is NOT a visual regression.'
  );
}

let report;
try {
  report = JSON.parse(readFileSync(reportPath, 'utf8'));
} catch (error) {
  die(
    'Golden JSON report unreadable (infrastructure failure)',
    `${reportPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)} — ` +
      'job 未产出可用报告（基础设施失败）: no tests executed / infrastructure failure. This is NOT a visual regression.'
  );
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

// 零用例执行 = 基础设施失败（不是视觉回归）。必须在其它计数断言之前判定，
// 否则 expected=0 会被报成「用例数不匹配」，误导为人去看 visual golden。
if (expected === 0) {
  die(
    'Golden job executed zero tests (infrastructure failure)',
    `${reportPath} reports expected=0 — job 未执行任何用例（基础设施失败）: no tests executed / infrastructure failure ` +
      `(skipped=${skipped}, unexpected=${unexpected}, flaky=${flaky}). ` +
      'Playwright CLI started but ran no test (entry/filter/project mismatch or spec collection failure). This is NOT a visual regression.'
  );
}

if (expected !== EXPECTED_TESTS) {
  die(
    'Golden test count mismatch',
    `expected=${expected}, want ${EXPECTED_TESTS} (${GOLDEN_TESTS_PER_PROJECT} specs × ${GOLDEN_PROJECTS.length} win32 golden viewports) — refusing fake green.`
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
