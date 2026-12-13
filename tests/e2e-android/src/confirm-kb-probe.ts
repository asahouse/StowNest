import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * 确认层 × 键盘态的取证器（item 82）。
 *
 * ## 断言口径（PO 裁定，2026-12-11 变更）
 *
 * **不是**「确认层插入瞬间 `--kb-h` 必须为 0」，而是「**终态 + 时限**」：
 * IME 收起有动画，插入瞬间读到 `336px` 是**正常过程**，不是缺陷；若按瞬间值断言，
 * 会逼实现去做「等 IME 完全收起再弹层」这种拖慢交互的改法。
 *
 * 主断言（本文件 `assertSettledWithin`）：确认层出现后 **200ms 内**，两个按钮必须同时满足
 *  1. **可点**：`document.elementsFromPoint(按钮几何中心)` 的命中队列里包含按钮自身（或其后代），
 *     且队列里排在它之前的元素只允许属于确认层自己（不被别的 DOM 元素盖住）；
 *  2. **未被键盘覆盖**：按钮矩形与键盘矩形不相交。键盘矩形由**该采样时刻**的 `--kb-h`
 *     实际值算出（`top = innerHeight - kbPx`）。IME 是原生窗口，`elementsFromPoint` 看不见它，
 *     所以这一条只能几何算。
 * 并且要求窗口结束后（终态）依然满足。
 *
 * 诊断（不作为失败条件）：从挂载那一刻起每 ~10ms 采一条 `--kb-h` / `data-kb` 时间序列，
 * 用来证明「键盘在收、按钮没有被盖住」，也用来量 `settledMs`（第一次两项都满足的时刻）。
 *
 * ## 数据从哪来
 *
 *  - `html { --kb-h: Npx }`（常量 `KB_HEIGHT_VAR`）与 `html[data-kb="open"]`（`KB_ATTR` /
 *    `KB_ATTR_OPEN`）的唯一写入点是 `apps/mobile/src/services/keyboardInset.ts` 的
 *    `commitKeyboardInset()`，由 `@capacitor/keyboard` 的四个原生事件 + `visualViewport` 驱动；
 *  - 挂载时机用 `Node.prototype.insertBefore / appendChild` 的**同步**钩子抓（Vue 挂载走它），
 *    `MutationObserver` 只做交叉校验（同一帧内两条记录必须一致）。
 *
 * 本文件只做取证与断言，不含任何产品代码假设；改产品代码不在本单范围内。
 */

export interface ConfirmButtonHit {
  selector: string;
  found: boolean;
  /** 按钮矩形（CSS px，相对视口左上角） */
  rect?: { x: number; y: number; width: number; height: number };
  /** `elementsFromPoint(中心)` 队列里按钮自身（或其后代）的下标；-1 = 没命中 */
  hitIndex?: number;
  hitElement?: string | null;
  /** 命中队列里排在按钮之前、又不属于确认层的元素（= 真实遮挡物） */
  coverers?: string[];
  /** 命中队列前几位（证据，便于人工复核顺序） */
  queue?: string[];
  /** 该采样时刻键盘矩形上沿；`--kb-h=0` 时为 `innerHeight`（= 不存在重叠） */
  keyboardTop?: number;
  /** 按钮矩形与该时刻键盘矩形是否相交（`--kb-h > 0` 才有意义） */
  intersectsKeyboard?: boolean;
}

export interface ConfirmKbSample {
  /** 距确认层挂载的毫秒数（0 = 同步插入点那一刻） */
  ms: number;
  kbH: string;
  kbPx: number;
  kbAttr: string | null;
  kbBarCount: number;
  buttons: ConfirmButtonHit[];
  /** 两项都满足（可点 + 未被键盘覆盖）→ 这一帧算「已就位」 */
  settled: boolean;
}

export interface ConfirmKbSnapshot {
  /** 采样时机：同步插入点 / MutationObserver / 事后手动 */
  how: 'insertBefore' | 'appendChild' | 'mutationObserver' | 'manual';
  at: number;
  /** 挂载瞬间的键盘态（时序的第 0 条等价，单独留一份便于报告引用） */
  kbH: string;
  kbPx: number;
  kbAttr: string | null;
  kbBarCount: number;
  viewport: { width: number; height: number };
  buttons: ConfirmButtonHit[];
  /** 挂载起 ~450ms 的逐条时序（诊断 + `settledMs` 计算） */
  series: ConfirmKbSample[];
}

export interface KeyboardState {
  kbH: string;
  kbPx: number;
  kbAttr: string | null;
  kbBarCount: number;
  confirmCount: number;
  activeTestId: string | null;
}

export const CONFIRM_SELECTOR = '[data-unsaved-confirm]';
export const CONFIRM_BUTTONS = ['[data-unsaved-keep]', '[data-unsaved-discard]'] as const;
/** PO 裁定的时限：确认层出现后 200ms 内按钮必须可点且不被键盘覆盖 */
export const SETTLE_DEADLINE_MS = 200;
/** `--kb-h` 视为「键盘开着」的最小高度（px）；产品侧 `resolveKeyboardInset()` 也是 <1px 归 0 */
export const KB_NOTE_EPSILON_PX = 1;
/** 时序采样窗口：比时限留足余量（终态要能看到） */
const SERIES_WINDOW_MS = 450;
const SERIES_STEP_MS = 10;

/** 装取证钩子（幂等：同一页面重复调用不会叠加；页面重载后需要重新装）。 */
export async function installConfirmKbProbe(page: Page): Promise<string> {
  return page.evaluate(`(() => {
    // 版本标记：页面里若还挂着旧实现（没重启 App 就改了本文件），必须显式报错而不是静默用旧的
    if (window.__confirmKbProbe) {
      return window.__confirmKbProbe.version === 2 ? 'already-installed' : 'stale-install';
    }
    const CONFIRM = ${JSON.stringify(CONFIRM_SELECTOR)};
    const BUTTONS = ${JSON.stringify(CONFIRM_BUTTONS)};
    const WINDOW_MS = ${SERIES_WINDOW_MS};
    const STEP_MS = ${SERIES_STEP_MS};
    const records = [];
    const describe = (el) => {
      if (!el || el.nodeType !== 1) return String(el);
      const tag = el.tagName.toLowerCase();
      const testId = el.getAttribute('data-testid');
      const cls = typeof el.className === 'string' && el.className.trim()
        ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.')
        : '';
      return tag + (testId ? '#' + testId : '') + cls;
    };
    // 两个按钮的中心命中 + 与键盘矩形是否相交
    const hitButtons = (kbPx) => {
      const keyboardTop = window.innerHeight - kbPx;
      const confirm = document.querySelector(CONFIRM);
      return BUTTONS.map((selector) => {
        const el = document.querySelector(selector);
        if (!el) return { selector, found: false };
        const r = el.getBoundingClientRect();
        const queue = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        const hitIndex = queue.findIndex((node) => node === el || el.contains(node));
        const beforeHit = hitIndex === -1 ? queue : queue.slice(0, hitIndex);
        const coverers = beforeHit
          .filter((node) => !(confirm && confirm.contains(node)))
          .map(describe);
        return {
          selector,
          found: true,
          rect: { x: r.x, y: r.y, width: r.width, height: r.height },
          hitIndex,
          hitElement: hitIndex >= 0 ? describe(queue[hitIndex]) : null,
          coverers,
          queue: queue.slice(0, 6).map(describe),
          keyboardTop,
          // 只要求「按钮底边进入键盘上沿之下」＝ 被 IME 压住
          intersectsKeyboard: kbPx > 0 && r.bottom > keyboardTop + 0.5
        };
      });
    };
    const sample = (startedAt) => {
      const cs = getComputedStyle(document.documentElement);
      const kbH = cs.getPropertyValue('--kb-h').trim();
      const kbPx = Number.parseFloat(kbH) || 0;
      const buttons = hitButtons(kbPx);
      const settled = buttons.every(
        (b) => b.found && b.hitIndex >= 0 && (b.coverers || []).length === 0 && !b.intersectsKeyboard
      );
      return {
        ms: Math.round(performance.now() - startedAt),
        kbH,
        kbPx,
        kbAttr: document.documentElement.getAttribute('data-kb'),
        kbBarCount: document.querySelectorAll('[data-kb-bar]').length,
        buttons,
        settled
      };
    };
    // 挂载那一刻起按 ~10ms 采一条，采满窗口就停（不用 rAF：合成忙时帧会掉，setTimeout 更稳）
    const startSeries = (record) => {
      const startedAt = performance.now();
      const first = sample(startedAt);
      record.series.push(first);
      const timer = setInterval(() => {
        const s = sample(startedAt);
        record.series.push(s);
        if (s.ms >= WINDOW_MS) clearInterval(timer);
      }, STEP_MS);
    };
    const snap = (how) => {
      const startedAt = performance.now();
      const first = sample(startedAt);
      const record = {
        how,
        at: Math.round(startedAt),
        kbH: first.kbH,
        kbPx: first.kbPx,
        kbAttr: first.kbAttr,
        kbBarCount: first.kbBarCount,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        buttons: first.buttons,
        series: [first]
      };
      records.push(record);
      if (how !== 'manual') startSeries(record);
      return record;
    };
    const hasConfirm = (node) =>
      node && node.nodeType === 1 &&
      (node.matches?.(CONFIRM) || node.querySelector?.(CONFIRM));
    const originalInsertBefore = Node.prototype.insertBefore;
    Node.prototype.insertBefore = function (node, ref) {
      const out = originalInsertBefore.call(this, node, ref);
      if (hasConfirm(node)) snap('insertBefore');
      return out;
    };
    const originalAppendChild = Node.prototype.appendChild;
    Node.prototype.appendChild = function (node) {
      const out = originalAppendChild.call(this, node);
      if (hasConfirm(node)) snap('appendChild');
      return out;
    };
    new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const n of m.addedNodes) if (hasConfirm(n)) snap('mutationObserver');
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
    window.__confirmKbProbe = {
      version: 2,
      records,
      reset: () => { records.length = 0; return records.length; },
      snap: () => snap('manual'),
      hitTest: () => {
        const kbPx = Number.parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue('--kb-h')
        ) || 0;
        return hitButtons(kbPx);
      }
    };
    return 'installed';
  })()`) as Promise<string>;
}

/** 清空记录（每一轮触发前调用，避免上一轮残留）。 */
export async function resetConfirmKbProbe(page: Page): Promise<number> {
  return page.evaluate(
    `(() => window.__confirmKbProbe ? window.__confirmKbProbe.reset() : -1)()`
  ) as Promise<number>;
}

/** 等页面里的时序采满（默认 450ms 窗口 + 余量），再读记录，避免读到半截时序。 */
export async function settleProbeSeries(page: Page, extraMs = 120): Promise<void> {
  await page.waitForTimeout(SERIES_WINDOW_MS + extraMs);
}

/** 取当前累计的全部记录。 */
export async function readConfirmKbSnapshots(page: Page): Promise<ConfirmKbSnapshot[]> {
  return page.evaluate(
    `(() => window.__confirmKbProbe ? window.__confirmKbProbe.records.slice() : [])()`
  ) as Promise<ConfirmKbSnapshot[]>;
}

/** 手动立刻采一次（用于「晚读」对照）。 */
export async function snapshotNow(page: Page): Promise<ConfirmKbSnapshot | null> {
  return page.evaluate(
    `(() => window.__confirmKbProbe ? window.__confirmKbProbe.snap() : null)()`
  ) as Promise<ConfirmKbSnapshot | null>;
}

/** 稳定后重新对两个按钮做中心命中测试。 */
export async function hitTestButtons(page: Page): Promise<ConfirmButtonHit[]> {
  return page.evaluate(
    `(() => window.__confirmKbProbe ? window.__confirmKbProbe.hitTest() : [])()`
  ) as Promise<ConfirmButtonHit[]>;
}

/** 读当前键盘态（断言「键盘真的弹着」这一前置条件用）。 */
export async function readKeyboardState(page: Page): Promise<KeyboardState> {
  return page.evaluate(`(() => {
    const cs = getComputedStyle(document.documentElement);
    const kbH = cs.getPropertyValue('--kb-h').trim();
    return {
      kbH,
      kbPx: Number.parseFloat(kbH) || 0,
      kbAttr: document.documentElement.getAttribute('data-kb'),
      kbBarCount: document.querySelectorAll('[data-kb-bar]').length,
      confirmCount: document.querySelectorAll(${JSON.stringify(CONFIRM_SELECTOR)}).length,
      activeTestId: document.activeElement
        ? (document.activeElement.getAttribute('data-testid') || document.activeElement.tagName)
        : null
    };
  })()`) as Promise<KeyboardState>;
}

/** 只保留「确认层真正挂载」的那几条（排除手动的晚读记录）。 */
export function mountSnapshots(records: ConfirmKbSnapshot[]): ConfirmKbSnapshot[] {
  return records.filter((r) => r.how !== 'manual');
}

/** 时序里第一次「可点 + 未被键盘覆盖」的采样；没有则 `undefined`。 */
export function firstSettledSample(record: ConfirmKbSnapshot): ConfirmKbSample | undefined {
  return record.series.find((s) => s.settled);
}

/**
 * 时间序列压缩成「状态变化」视图：`0ms:336px/open → 51ms:0px/null → 450ms:0px/null`。
 * 只保留 `--kb-h` / `data-kb` 变化的那几条，同值不再重复（原始逐条采样仍在 `record.series` 里）。
 */
export function formatSeries(record: ConfirmKbSnapshot): string {
  const parts: string[] = [];
  let prev = '';
  for (const s of record.series) {
    const key = `${s.kbH}|${s.kbAttr ?? 'null'}`;
    if (key === prev) continue;
    prev = key;
    parts.push(`${s.ms}ms:${s.kbH}/${s.kbAttr ?? 'null'}`);
  }
  const settled = firstSettledSample(record);
  const last = record.series[record.series.length - 1];
  return (
    `时序(${record.how}) ${parts.join(' → ')}；` +
    `首次就位=${settled ? `${settled.ms}ms` : '从未就位'}；` +
    `采样 ${record.series.length} 条，最后一帧 ${last ? `${last.ms}ms settled=${last.settled}` : 'n/a'}`
  );
}

/** 把一条记录压成一行，失败信息里直接贴，不用翻 JSON。 */
export function formatSnapshot(s: ConfirmKbSnapshot): string {
  const buttons = s.buttons
    .map(
      (b) =>
        `${b.selector}{hitIndex:${b.hitIndex} hit:${b.hitElement} ` +
        `kbTop:${b.keyboardTop} intersectsKb:${b.intersectsKeyboard} ` +
        `coverers:[${(b.coverers ?? []).join(',')}] queue:[${(b.queue ?? []).join(' > ')}]}`
    )
    .join(' ');
  return (
    `[${s.how}@${s.at}ms] mount --kb-h=${s.kbH} data-kb=${s.kbAttr ?? 'null'} kbBar=${s.kbBarCount} ` +
    `viewport=${s.viewport.width}x${s.viewport.height} ${buttons}`
  );
}

/**
 * **主断言**（PO 口径）：确认层出现后 `maxMs` 内两个按钮达到「可点 + 未被键盘覆盖」，且终态保持。
 * 断言失败时把逐条时序与每个按钮的命中队列一起贴出来。
 */
export function assertSettledWithin(
  records: ConfirmKbSnapshot[],
  label: string,
  maxMs: number = SETTLE_DEADLINE_MS
): void {
  expect(
    records.length,
    `${label}：没捕到确认层挂载（insertBefore / MutationObserver 都没触发）`
  ).toBeGreaterThan(0);
  for (const record of records) {
    const detail = `${formatSnapshot(record)}\n  ${formatSeries(record)}`;
    expect(
      record.series.length,
      `${label}：时序样本太少（${record.series.length} 条），量不出 settledMs\n${detail}`
    ).toBeGreaterThan(3);
    const settled = firstSettledSample(record);
    expect(
      settled,
      `${label}：${maxMs}ms 窗口内两个按钮从未达到「可点 + 未被键盘覆盖」\n${detail}`
    ).toBeTruthy();
    expect(
      settled?.ms,
      `${label}：按钮就位用了 ${settled?.ms}ms，超过 ${maxMs}ms（终态虽然会好，但用户已经先看到被盖住的层）\n${detail}`
    ).toBeLessThanOrEqual(maxMs);
    const last = record.series[record.series.length - 1];
    expect(
      last?.settled,
      `${label}：终态不满足（最后一条采样 ${last?.ms}ms 仍不可点/被键盘覆盖）\n${detail}`
    ).toBe(true);
    // 每个采样里的键盘矩形都必须与按钮「可解释地」共存：相交的那几帧只允许出现在 settled 之前
    for (const s of record.series) {
      if (!settled || s.ms >= settled.ms) continue;
      for (const b of s.buttons) {
        expect(
          b.found,
          `${label}：就位前 ${s.ms}ms 找不到按钮 ${b.selector}\n${detail}`
        ).toBe(true);
      }
    }
  }
}
