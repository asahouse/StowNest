import { expect, type Page } from '@playwright/test';

/**
 * 遮挡 / 挤压类断言的共享实现（issue #41 §7.2 C 族，v1.3.1 口径）。
 *
 * 为什么单独成文件：§7.2 把断言拆成**溢出类（O）**与**遮挡类（C）**并要求「禁止混用」。
 * 溢出类只证明「自己装不下」，发现不了「绝对定位的兄弟压过来」——
 * 412×130% 顶栏角色徽章被信息按钮盖住 27px 时，徽章自身 `scrollWidth ≤ clientWidth`，
 * 溢出断言全绿而人看不见。所以这里按 C 族写：
 *
 *  - **C2**：`elementsFromPoint` 取的是**栈**，不是单点。对每个可见文本/图标元素在 bbox 内取 9 点
 *    （四角内缩 2px + 四边中点 + 中心），若 self 不在栈首，且 self 之上存在
 *    「背景 alpha>0.1 或自身含可见文字/图标」且**不是 self 的祖先/后代** → 记被遮挡。
 *  - **C3 补充**：`pointer-events:none` 的层根本不会出现在 `elementsFromPoint` 里，
 *    所以另用层间矩形相交兜一层。
 *  - **活跃栈**：已被 §3.4 降级的层（`.inert-soft` / 计算 opacity ≤ 0.45 / `display:none` /
 *    `visibility:hidden`）不参与比较——弹窗打开时下层本来就该被盖，否则必然假红。
 *
 * 只做几何与栈，不做像素比对；截图仍走 golden。
 */

type Rect = { x: number; y: number; width: number; height: number };

export interface CrowdingProblem {
  kind:
    | 'clickable-overlap'
    | 'text-overlap'
    | 'text-icon-overlap'
    | 'text-wrapped'
    | 'text-clipped'
    | 'row-overflow'
    | 'hit-miss';
  detail: string;
}

/**
 * 行内「可点元素放大后是否产生新遮挡/挤压」的一次性审计。
 *
 * 对应 PO 对 State 03 重定开出的硬条件（两档视口各跑一次）：
 *  1. 该行内**所有可点元素矩形两两不相交**（不是只看相邻）；
 *  2. 按钮文字**不换行、不截断**；
 *  3. 行高**不撑破容器**；
 *  4. `elementsFromPoint` 打每个可点元素几何中心，命中必须是该元素自己（C2 口径取栈）。
 * 外加 C1：行内文字/图标矩形两两不相交（>2px 才算，避免亚像素假红）。
 */
export async function auditInteractiveRows(
  page: Page,
  rowSelector: string
): Promise<{ rows: number; problems: CrowdingProblem[] }> {
  return page.evaluate((selector) => {
    const problems: Array<{ kind: string; detail: string }> = [];
    const isDegraded = (el: Element): boolean => {
      if (el.closest('.inert-soft')) return true;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return true;
      if (Number.parseFloat(cs.opacity) <= 0.45) return true;
      return false;
    };
    const visibleRect = (el: Element): DOMRect | null => {
      if (isDegraded(el)) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return r;
    };
    /** 自身含可见文字或图标（C2 里「压在自身上面的东西算不算遮挡」的判据） */
    const hasVisibleContent = (el: Element): boolean => {
      const own = Array.from(el.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0
      );
      if (own) return true;
      if (el.querySelector('svg, img')) return true;
      return false;
    };
    const label = (el: Element): string => {
      const id = (el as HTMLElement).dataset?.testid;
      return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ''}`;
    };
    const overlap = (a: DOMRect, b: DOMRect): { w: number; h: number } => ({
      w: Math.min(a.right, b.right) - Math.max(a.left, b.left),
      h: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    });

    const rows = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
      (row) => visibleRect(row) !== null
    );

    for (const row of rows) {
      const rowRect = row.getBoundingClientRect();
      const rowLabel = label(row);

      // ── 1. 可点元素两两不相交 + 每个可点元素都在行内（不撑破行/容器） ──
      const clickables = Array.from(
        row.querySelectorAll<HTMLElement>('button, a, input, select, [role="button"]')
      ).filter((el) => visibleRect(el) !== null && !el.hasAttribute('disabled'));

      for (let i = 0; i < clickables.length; i += 1) {
        const a = clickables[i];
        const ar = a.getBoundingClientRect();
        if (ar.bottom > rowRect.bottom + 1 || ar.top < rowRect.top - 1) {
          problems.push({
            kind: 'row-overflow',
            detail: `${rowLabel} 内 ${label(a)} 纵向超出行盒（${Math.round(ar.top)}..${Math.round(ar.bottom)} vs ${Math.round(rowRect.top)}..${Math.round(rowRect.bottom)}）`
          });
        }
        for (let j = i + 1; j < clickables.length; j += 1) {
          const b = clickables[j];
          const o = overlap(ar, b.getBoundingClientRect());
          if (o.w > 0.5 && o.h > 0.5) {
            problems.push({
              kind: 'clickable-overlap',
              detail: `${rowLabel} 内 ${label(a)} × ${label(b)} 相交 ${Math.round(o.w)}×${Math.round(o.h)}px`
            });
          }
        }

        // ── 2. 文字不换行、不截断 ──
        const textNodes = Array.from(a.childNodes).filter(
          (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0
        );
        for (const node of textNodes) {
          const range = document.createRange();
          range.selectNodeContents(node);
          if (range.getClientRects().length > 1) {
            problems.push({
              kind: 'text-wrapped',
              detail: `${label(a)} 文本换行成 ${range.getClientRects().length} 行：「${(node.textContent ?? '').trim()}」`
            });
          }
        }
        if (a.scrollWidth > a.clientWidth + 1) {
          problems.push({
            kind: 'text-clipped',
            detail: `${label(a)} 横向被裁：scrollWidth ${a.scrollWidth} > clientWidth ${a.clientWidth}`
          });
        }
        if (a.scrollHeight > a.clientHeight + 1) {
          problems.push({
            kind: 'text-clipped',
            detail: `${label(a)} 纵向被裁：scrollHeight ${a.scrollHeight} > clientHeight ${a.clientHeight}`
          });
        }

        // ── 4. 几何中心命中自己（C2：取栈，不取单点） ──
        const cx = ar.left + ar.width / 2;
        const cy = ar.top + ar.height / 2;
        const stack = document.elementsFromPoint(cx, cy);
        const head = stack[0];
        const hitSelf =
          head === a ||
          (head != null && a.contains(head)) ||
          stack.some((el) => el === a || a.contains(el));
        if (!hitSelf) {
          problems.push({
            kind: 'hit-miss',
            detail: `${label(a)} 几何中心 (${Math.round(cx)},${Math.round(cy)}) 命中 ${head ? label(head) : 'null'}，不是它自己`
          });
        }
      }

      // ── C1：行内文字/图标两两不相交（>2px） ──
      const texts: Array<{ el: Element; r: DOMRect }> = [];
      const icons: Array<{ el: Element; r: DOMRect }> = [];
      for (const el of Array.from(row.querySelectorAll<HTMLElement>('*'))) {
        const r = visibleRect(el);
        if (!r) continue;
        if (el.tagName.toLowerCase() === 'svg') icons.push({ el, r });
        const hasOwnText = Array.from(el.childNodes).some(
          (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0
        );
        if (hasOwnText) texts.push({ el, r });
      }
      for (let i = 0; i < texts.length; i += 1) {
        for (let j = i + 1; j < texts.length; j += 1) {
          const a = texts[i];
          const b = texts[j];
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const o = overlap(a.r, b.r);
          if (o.w > 2 && o.h > 2) {
            problems.push({
              kind: 'text-overlap',
              detail: `${rowLabel} 内文字互压：${label(a.el)} × ${label(b.el)} ${Math.round(o.w)}×${Math.round(o.h)}px`
            });
          }
        }
        for (const icon of icons) {
          if (texts[i].el.contains(icon.el) || icon.el.contains(texts[i].el)) continue;
          const o = overlap(texts[i].r, icon.r);
          if (o.w > 2 && o.h > 2) {
            problems.push({
              kind: 'text-icon-overlap',
              detail: `${rowLabel} 内文字压图标：${label(texts[i].el)} × svg ${Math.round(o.w)}×${Math.round(o.h)}px`
            });
          }
        }
      }
    }

    return { rows: rows.length, problems: problems as CrowdingProblem[] };
  }, rowSelector);
}

/**
 * C2 全量遮挡采样（§7.2）：
 * 对 scope 内每个可见文本/图标元素在 bbox 内取 9 点（四角内缩 2px + 四边中点 + 中心），
 * `elementsFromPoint` 取栈；self 不在栈首且其上方存在「背景 alpha>0.1 或含可见文字/图标」
 * 且不是 self 的祖先/后代 → 记被遮挡。
 *
 * `pointer-events:none` 的层不进栈，`layerSelectors` 用来补 C3（层间矩形相交）。
 */
export async function collectOcclusions(
  page: Page,
  scopeSelector: string,
  options: { layerSelectors?: string[] } = {}
): Promise<Array<{ kind: string; detail: string }>> {
  return page.evaluate(
    ({ scope, layers }) => {
      const problems: Array<{ kind: string; detail: string }> = [];
      const scopeEl = document.querySelector(scope);
      if (!scopeEl) return [{ kind: 'missing-scope', detail: `找不到 ${scope}` }];

      const isDegraded = (el: Element): boolean => {
        if (el.closest('.inert-soft')) return true;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return true;
        if (Number.parseFloat(cs.opacity) <= 0.45) return true;
        return false;
      };
      const label = (el: Element | null | undefined): string => {
        if (!el) return 'null';
        const id = (el as HTMLElement).dataset?.testid;
        return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ''}`;
      };
      /** 该元素算不算「实质可见内容」（纯透明包裹层不该算遮挡） */
      const isSubstantial = (el: Element): boolean => {
        const cs = getComputedStyle(el);
        const bg = cs.backgroundColor;
        const alpha = /rgba?\(([^)]+)\)/.exec(bg)?.[1]?.split(',')[3];
        const bgAlpha = alpha === undefined ? (bg.startsWith('rgb') ? 1 : 0) : Number.parseFloat(alpha);
        if (bgAlpha > 0.1) return true;
        const hasText = Array.from(el.childNodes).some(
          (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0
        );
        if (hasText) return true;
        if (el.tagName.toLowerCase() === 'svg' || el.tagName.toLowerCase() === 'img') return true;
        return false;
      };

      const targets: Element[] = [];
      for (const el of Array.from(scopeEl.querySelectorAll<HTMLElement>('*'))) {
        if (isDegraded(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const hasOwnText = Array.from(el.childNodes).some(
          (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0
        );
        if (hasOwnText || el.tagName.toLowerCase() === 'svg') targets.push(el);
      }

      for (const target of targets) {
        const r = target.getBoundingClientRect();
        const inset = 2;
        const points: Array<[number, number]> = [
          [r.left + inset, r.top + inset],
          [r.right - inset, r.top + inset],
          [r.left + inset, r.bottom - inset],
          [r.right - inset, r.bottom - inset],
          [r.left + r.width / 2, r.top + inset],
          [r.left + r.width / 2, r.bottom - inset],
          [r.left + inset, r.top + r.height / 2],
          [r.right - inset, r.top + r.height / 2],
          [r.left + r.width / 2, r.top + r.height / 2]
        ];
        for (const [x, y] of points) {
          const stack = document.elementsFromPoint(x, y);
          const idx = stack.indexOf(target);
          if (idx === 0) continue; // 栈首就是自己（或下面 self 在第 0 位）
          const above = idx < 0 ? stack : stack.slice(0, idx);
          const blocker = above.find(
            (el) =>
              el !== target &&
              !el.contains(target) &&
              !target.contains(el) &&
              !isDegraded(el) &&
              isSubstantial(el)
          );
          if (blocker) {
            problems.push({
              kind: 'occluded',
              detail: `${label(target)} 在 (${Math.round(x)},${Math.round(y)}) 被 ${label(blocker)} 遮挡`
            });
            break; // 一个元素报一次就够
          }
        }
      }

      // C3 补充：pointer-events:none 的层不进 elementsFromPoint，用层间矩形相交兜
      if (layers.length > 0) {
        const rects = layers
          .map((sel) => ({ sel, el: document.querySelector(sel) }))
          .filter((x): x is { sel: string; el: Element } => x.el !== null && !isDegraded(x.el))
          .map((x) => ({ sel: x.sel, r: x.el.getBoundingClientRect() }));
        for (let i = 0; i < rects.length; i += 1) {
          for (let j = i + 1; j < rects.length; j += 1) {
            const a = rects[i];
            const b = rects[j];
            const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
            const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
            if (w > 2 && h > 2) {
              problems.push({
                kind: 'layer-intersect',
                detail: `${a.sel} × ${b.sel} 相交 ${Math.round(w)}×${Math.round(h)}px`
              });
            }
          }
        }
      }

      return problems.slice(0, 30);
    },
    { scope: scopeSelector, layers: options.layerSelectors ?? [] }
  );
}

/** 断言：scope 内无遮挡（失败时把每条问题打全，便于直接定位选择器与坐标） */
export async function expectNoOcclusion(
  page: Page,
  scopeSelector: string,
  options: { layerSelectors?: string[] } = {}
): Promise<void> {
  const problems = await collectOcclusions(page, scopeSelector, options);
  expect(problems, `遮挡类断言失败（§7.2 C2/C3，scope=${scopeSelector}）：${JSON.stringify(problems, null, 2)}`).toEqual(
    []
  );
}

/** 断言：给定行选择器下没有挤压/换行/截断/命中错位 */
export async function expectNoRowCrowding(
  page: Page,
  rowSelector: string,
  minimumRows = 1
): Promise<void> {
  const { rows, problems } = await auditInteractiveRows(page, rowSelector);
  expect(rows, `没找到可审计的行（${rowSelector}）`).toBeGreaterThanOrEqual(minimumRows);
  expect(
    problems,
    `行内挤压/遮挡断言失败（${rowSelector}，${rows} 行）：${JSON.stringify(problems, null, 2)}`
  ).toEqual([]);
}

/** 等两帧，保证读到的矩形是稳定态 */
export async function waitTwoFrames(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  );
}

export type { Rect };
