import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Golden 截图计数的「落盘累加」实现（防假绿守卫的持久化底座）。
 *
 * 为什么不能用模块级计数器：Playwright 在某个用例失败后会重启 worker（retries），
 * 模块被重新求值 → 进程内计数器归零，`afterAll` 的「每档 9 张」守卫就把「重试后未执行」
 * 误报成「少执行」，1 个真失败被放大成多个红点。
 *
 * 因此每拍一张（或每判定一个 state 失败/跳过）就追加一行 JSON 到
 * `tests/e2e/test-results/golden-counts/<project>.jsonl`：
 *   {state, testTitle, project, status, at}
 * - `appendFileSync` 追加单行 JSON，多 worker / 多次 attempt 并发写不会互相覆盖（每行独立）；
 * - 读取时按 `state` 去重，取**最后一条**记录的状态（重试成功即可覆盖上一次 failed）；
 * - `globalSetup` 每次运行前清空该目录，避免上一次运行的残留造成误判。
 *
 * 状态语义分三类（PO 要求分清，不能把 failed 计成 missing）：
 * - `captured`：该 state 的 baseline 确实做过像素比对；
 * - `failed`  ：该 state 的用例失败（可能一张都没拍），**不是**「未执行」；
 * - `missing` ：该 state 从没被任何 attempt 记录过（真·未执行）。
 * 另有 `skipped`（用例被显式 skip），期望恒为 0。
 */

/** 两档冻结 Golden 视口，顺序即跑批顺序（与 playwright.config.ts 的 project 名一致） */
export const GOLDEN_PROJECT_ORDER = ['android-golden', 'desktop-preview'] as const;
export type GoldenProjectName = (typeof GOLDEN_PROJECT_ORDER)[number];

export function isGoldenProject(name: string): name is GoldenProjectName {
  return (GOLDEN_PROJECT_ORDER as readonly string[]).includes(name);
}

/**
 * 每个 Golden 视口 12 个 state（5 张核心 + 4 张既有补充状态 + 3 张搭空间 Phase B-3 新增状态）。
 * id 就是基线文件名去掉 `.png`，与 `specs/05-visual-golden-screenshots.spec.ts` 的命名一一对应。
 */
export const GOLDEN_STATE_IDS = [
  '01-splash-screen',
  '02-bedroom-overview',
  '03-medicine-focused',
  '04-expiry-lens-xray',
  '05-photo-scan-modal',
  '06-state-empty-room',
  '07-state-empty-drawer',
  '08-state-offline-banner',
  '09-state-viewer-readonly',
  '10-space-builder-step1',
  '11-space-builder-step2',
  '12-space-builder-step3'
] as const;
export type GoldenStateId = (typeof GOLDEN_STATE_IDS)[number];
export type GoldenState = string;

export const GOLDEN_SCREENSHOTS_PER_PROJECT = GOLDEN_STATE_IDS.length;
export const GOLDEN_SCREENSHOTS_TOTAL = GOLDEN_SCREENSHOTS_PER_PROJECT * GOLDEN_PROJECT_ORDER.length;

export type GoldenCountStatus = 'captured' | 'failed' | 'skipped';

export interface GoldenCountRecord {
  state: GoldenState;
  testTitle: string;
  project: string;
  status: GoldenCountStatus;
  /** ISO-8601 时间戳，仅用于审计「什么时候记的」，不参与判定 */
  at: string;
}

/** `tests/e2e/test-results/golden-counts`（cwd 即 tests/e2e，与 Playwright 的 outputDir 一致） */
export function goldenCountsDir(): string {
  return resolve(process.cwd(), 'test-results', 'golden-counts');
}

export function goldenCountFile(project: string): string {
  return resolve(goldenCountsDir(), `${project}.jsonl`);
}

/** globalSetup 调用：清空上一次运行的残留记录 */
export function resetGoldenCounts(): string {
  const dir = goldenCountsDir();
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** 追加一条记录（一行独立 JSON，多进程并发安全） */
export function appendGoldenCount(record: GoldenCountRecord): void {
  mkdirSync(goldenCountsDir(), { recursive: true });
  appendFileSync(goldenCountFile(record.project), `${JSON.stringify(record)}\n`, 'utf8');
}

/** 读取单个 project 的最终状态：同一 state 以最后一条记录为准 */
export function readGoldenCounts(project: string): Map<GoldenState, GoldenCountStatus> {
  const statuses = new Map<GoldenState, GoldenCountStatus>();
  const file = goldenCountFile(project);
  if (!existsSync(file)) return statuses;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let record: Partial<GoldenCountRecord>;
    try {
      record = JSON.parse(trimmed) as Partial<GoldenCountRecord>;
    } catch {
      // 被中断的进程可能留下半行（非法 JSON）：不作为任何 state 的证据
      continue;
    }
    if (typeof record.state !== 'string' || typeof record.status !== 'string') continue;
    if (!(GOLDEN_STATE_IDS as readonly string[]).includes(record.state)) continue;
    statuses.set(record.state, record.status as GoldenCountStatus);
  }
  return statuses;
}

export interface GoldenProjectSummary {
  project: string;
  captured: GoldenState[];
  failed: GoldenState[];
  missing: GoldenState[];
  skipped: GoldenState[];
}

/** 按固定 state 顺序汇总单个 project 的三类状态 */
export function summarizeGoldenProject(project: string): GoldenProjectSummary {
  const statuses = readGoldenCounts(project);
  const summary: GoldenProjectSummary = { project, captured: [], failed: [], missing: [], skipped: [] };
  for (const state of GOLDEN_STATE_IDS) {
    const status = statuses.get(state);
    if (status === 'captured') summary.captured.push(state);
    else if (status === 'failed') summary.failed.push(state);
    else if (status === 'skipped') summary.skipped.push(state);
    else summary.missing.push(state);
  }
  return summary;
}

export interface GoldenRunSummary {
  projects: GoldenProjectSummary[];
  captured: number;
  failed: number;
  missing: number;
  skipped: number;
}

export function summarizeGoldenRun(): GoldenRunSummary {
  const projects = GOLDEN_PROJECT_ORDER.map((project) => summarizeGoldenProject(project));
  return {
    projects,
    captured: projects.reduce((sum, entry) => sum + entry.captured.length, 0),
    failed: projects.reduce((sum, entry) => sum + entry.failed.length, 0),
    missing: projects.reduce((sum, entry) => sum + entry.missing.length, 0),
    skipped: projects.reduce((sum, entry) => sum + entry.skipped.length, 0)
  };
}

/** `03-medicine-focused` → `03`（失败文案里「未执行 state」按两位编号简写） */
export function goldenStateCode(state: GoldenState): string {
  return state.slice(0, 2);
}

/**
 * 一眼可区分的单档汇总行：
 *   `[golden-counts] android-golden: captured=8 failed=1 missing=0 skipped=0 → 失败 state: 03-medicine-focused（该 state 用例失败）`
 *   `[golden-counts] desktop-preview: captured=7 failed=0 missing=2 skipped=0 → 未执行 state: 06,07`
 */
export function formatGoldenProjectHead(summary: GoldenProjectSummary): string {
  return (
    `[golden-counts] ${summary.project}: captured=${summary.captured.length} failed=${summary.failed.length} ` +
    `missing=${summary.missing.length} skipped=${summary.skipped.length}`
  );
}

export function formatGoldenProjectSummary(summary: GoldenProjectSummary): string {
  const head = formatGoldenProjectHead(summary);
  const notes: string[] = [];
  if (summary.failed.length > 0) {
    notes.push(`失败 state: ${summary.failed.join(',')}（该 state 用例失败）`);
  }
  if (summary.missing.length > 0) {
    notes.push(`未执行 state: ${summary.missing.map(goldenStateCode).join(',')}`);
  }
  if (summary.skipped.length > 0) {
    notes.push(`跳过 state: ${summary.skipped.map(goldenStateCode).join(',')}`);
  }
  return notes.length > 0 ? `${head} → ${notes.join(' | ')}` : head;
}

export function formatGoldenRunSummary(run: GoldenRunSummary): string {
  return (
    `[golden-counts] aggregate captured=${run.captured}/${GOLDEN_SCREENSHOTS_TOTAL} ` +
    `failed=${run.failed} missing=${run.missing} skipped=${run.skipped}`
  );
}
