import { expect, test, type Page } from '@playwright/test';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import { installMockedOnlineBackend, SNAPSHOT } from '../support/overlayHarness';

/**
 * C 组（issue #41 C / item:66）—— 5×3 分辨率 × 字号适配矩阵。
 *
 * 断言口径来自规范 §7.2（机器判定），按 C 组范围取用：
 *  1. 任意两个可见文本矩形不相交（允许 ≤2px 误差）；
 *  2. 文本矩形不压图标（inline svg 外接矩形）；
 *  6. 无 font-size < 11px；无 .5 结尾的 font-size / line-height；
 *  另外补 C3（130% 顶栏单行 + R1 品牌文字/角色入菜单）、C4（S0 expanded 后 3D ≥96px 且选中 Pin 可见）、
 *  C5（抽屉胶囊单行 + >4 下拉 + 共 N 个）、C7（data-fs-scale clamp 100–130）、C8（320 不入矩阵）。
 *
 * 不属于 C 组、因此不在此文件断言的 §7.2 项：
 *  - #3 「所有可点元素 ≥44」（B 组 B8，34 处 <44dp 由 B 组清零）；
 *  - #4/#5/#9/#10/#11/#12（A/D 组已有专项：09/09b/09c）。
 * 这样分工是为了避免 C PR 把 B/D 的范围提前改掉造成冲突。
 */

import {
  C_GROUP_EXPECTED_TOKENS as EXPECTED_TOKENS,
  C_GROUP_MATRIX,
  C_GROUP_SCALES
} from '../support/cGroupMatrix';

interface TextRect {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface RectViolation {
  a: string;
  b: string;
  overlapW: number;
  overlapH: number;
}

interface FontViolation {
  label: string;
  value: string;
  reason: string;
}

/** 页面内采集：可见、且自身直接持有文本节点的元素（避免父容器包含子元素造成假阳性） */
async function collectFontViolations(page: Page): Promise<FontViolation[]> {
  return page.evaluate(() => {
    const out: FontViolation[] = [];
    const labelOf = (el: Element): string => {
      const testId = (el as HTMLElement).dataset?.testid;
      return `${el.tagName.toLowerCase()}${testId ? `[data-testid="${testId}"]` : ''}.${String(
        el.className ?? ''
      ).slice(0, 48)}`;
    };
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (Number.parseFloat(style.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const hasOwnText = Array.from(el.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0
      );
      if (!hasOwnText) continue;

      const fontSize = Number.parseFloat(style.fontSize);
      const lineHeight = style.lineHeight === 'normal' ? null : Number.parseFloat(style.lineHeight);
      if (fontSize < 11) {
        out.push({ label: labelOf(el), value: `${fontSize}px`, reason: 'font-size < 11px（§2.2 硬下限）' });
      }
      if (Math.abs(fontSize - Math.round(fontSize)) > 0.01) {
        out.push({ label: labelOf(el), value: `${fontSize}px`, reason: 'font-size 半像素' });
      }
      if (lineHeight !== null && Math.abs(lineHeight - Math.round(lineHeight)) > 0.01) {
        out.push({ label: labelOf(el), value: `${lineHeight}px`, reason: 'line-height 半像素' });
      }
      if (lineHeight !== null && lineHeight < fontSize) {
        out.push({
          label: labelOf(el),
          value: `${lineHeight}px < ${fontSize}px`,
          reason: 'line-height 必须 ≥ font-size'
        });
      }
    }
    return out;
  });
}

/** 页面内采集：可见文本矩形两两相交（允许 ≤2px 误差） */
async function collectTextOverlaps(page: Page): Promise<RectViolation[]> {
  return page.evaluate(() => {
const visibleRect = (el: Element): { x: number; y: number; width: number; height: number } | null => {
      const r = el.getBoundingClientRect();
      let x1 = r.left;
      let y1 = r.top;
      let x2 = r.right;
      let y2 = r.bottom;
      for (let parent = el.parentElement; parent; parent = parent.parentElement) {
        const cs = getComputedStyle(parent);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          const pr = parent.getBoundingClientRect();
          x1 = Math.max(x1, pr.left);
          y1 = Math.max(y1, pr.top);
          x2 = Math.min(x2, pr.right);
          y2 = Math.min(y2, pr.bottom);
        }
      }
      if (x2 - x1 <= 0 || y2 - y1 <= 0) return null;
      return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
    };
    const items: Array<{ el: Element; label: string; x: number; y: number; width: number; height: number }> = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (Number.parseFloat(style.opacity) === 0) continue;
      const rect = visibleRect(el);
      if (!rect) continue;
      const hasOwnText = Array.from(el.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0
      );
      if (!hasOwnText) continue;
      const testId = el.dataset?.testid;
      items.push({
        el,
        label: `${el.tagName.toLowerCase()}${testId ? `[${testId}]` : ''}`,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height
      });
    }

    const out: RectViolation[] = [];
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const overlapW = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
        const overlapH = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
        if (overlapW > 2 && overlapH > 2) {
          out.push({ a: a.label, b: b.label, overlapW, overlapH });
        }
      }
    }
    return out.slice(0, 20);
  });
}

/** 页面内采集：文本矩形压 inline svg（图标） */
async function collectIconOverlaps(page: Page): Promise<RectViolation[]> {
  return page.evaluate(() => {
const visibleRect = (el: Element): { x: number; y: number; width: number; height: number } | null => {
      const r = el.getBoundingClientRect();
      let x1 = r.left;
      let y1 = r.top;
      let x2 = r.right;
      let y2 = r.bottom;
      for (let parent = el.parentElement; parent; parent = parent.parentElement) {
        const cs = getComputedStyle(parent);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          const pr = parent.getBoundingClientRect();
          x1 = Math.max(x1, pr.left);
          y1 = Math.max(y1, pr.top);
          x2 = Math.min(x2, pr.right);
          y2 = Math.min(y2, pr.bottom);
        }
      }
      if (x2 - x1 <= 0 || y2 - y1 <= 0) return null;
      return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
    };
    const texts: Array<{ el: Element; label: string; x: number; y: number; width: number; height: number }> = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (Number.parseFloat(style.opacity) === 0) continue;
      const rect = visibleRect(el);
      if (!rect) continue;
      const hasOwnText = Array.from(el.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0
      );
      if (!hasOwnText) continue;
      texts.push({ el, label: el.tagName.toLowerCase(), ...rect });
    }
    const icons: Array<{ el: Element; label: string; x: number; y: number; width: number; height: number }> = [];
    for (const el of Array.from(document.querySelectorAll<SVGElement>('svg'))) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = visibleRect(el);
      if (!rect) continue;
      icons.push({ el, label: 'svg', ...rect });
    }
    const out: RectViolation[] = [];
    for (const text of texts) {
      for (const icon of icons) {
        if (text.el.contains(icon.el) || icon.el.contains(text.el)) continue;
        const overlapW = Math.max(0, Math.min(text.x + text.width, icon.x + icon.width) - Math.max(text.x, icon.x));
        const overlapH = Math.max(0, Math.min(text.y + text.height, icon.y + icon.height) - Math.max(text.y, icon.y));
        if (overlapW > 2 && overlapH > 2) {
          out.push({ a: text.label, b: icon.label, overlapW, overlapH });
        }
      }
    }
    return out.slice(0, 20);
  });
}

/** 登录后的个性化快照：可替换抽屉数量/名称，专门用于 C5 的 >4 与溢出场景 */
function snapshotWithCompartments(compartmentNames: readonly string[]): unknown {
  const base = JSON.parse(JSON.stringify(SNAPSHOT)) as typeof SNAPSHOT;
  const furniture = base.rooms[0].furnitures[0] as unknown as {
    compartments: Array<Record<string, unknown>>;
  };
  furniture.compartments = compartmentNames.map((name, index) => ({
    ...furniture.compartments[0],
    id: `9000${index}`,
    name,
    parentId: null
  }));
  // 物品全部挂到第一格，保证 focusedCompartmentItems 有内容
  for (const item of base.items) {
    (item as unknown as { compartmentId: string }).compartmentId = '90000';
  }
  return base;
}

async function bootWithSnapshot(p: Page, snapshot: unknown): Promise<{ shell: SpaceShellPage }> {
  const json = (data: unknown) => ({ code: 'OK', message: 'success', data });
  await installMockedOnlineBackend(p);
  // 后注册的路由优先：覆盖 harness 的默认 snapshot。
  await p.route('**/api/v1/households/1001/snapshot', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json(snapshot)) })
  );
  const shell = new SpaceShellPage(p);
  await p.goto('/');
  const splash = p.locator('[data-testid="splash-overlay"]');
  if ((await splash.count()) > 0) {
    const enter = p.locator('[data-testid="splash-enter-btn"]');
    if (await enter.isVisible().catch(() => false)) {
      await enter.click({ timeout: 1500 }).catch(() => undefined);
    }
    await expect(splash)
      .toHaveClass(/pointer-events-none/, { timeout: 12_000 })
      .catch(() => undefined);
  }
  await shell.ensureSession();
  await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
  return { shell };
}

for (const row of C_GROUP_MATRIX) {
  for (const scale of C_GROUP_SCALES) {
    test.describe(`C 组 ${row.name} @${scale}%（${row.note}）`, () => {
      test.use({
        viewport: row.viewport,
        deviceScaleFactor: row.deviceScaleFactor,
        isMobile: row.viewport.width < 800,
        hasTouch: row.viewport.width < 800
      });
      test.describe.configure({ timeout: 120_000 });

      test.beforeEach(async ({ page }, testInfo) => {
        test.skip(
          testInfo.project.name !== 'android-standard',
          'C 组 6×3 矩阵固定在 android-standard project 上跑，视口/DPR/字号由 test.use + addInitScript 显式覆盖'
        );
        await page.addInitScript((value) => {
          (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = value;
        }, scale / 100);
      });

      test('C1/C2/C9 §7.2 #1/#2/#6 + 顶栏单行', async ({ page }) => {
        const shell = new SpaceShellPage(page);
        await installMockedOnlineBackend(page);
        await page.goto('/');
        await shell.dismissSplashIfVisible();
        await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
        await shell.waitForViewportIdle();

        // C7 注入：data-fs-scale 必须是 3 档之一，且与注入值一致
        expect(await page.evaluate(() => document.documentElement.dataset.fsScale)).toBe(String(scale));

        // C2：token 值与该档一致（读 CSS 变量 + 实际 computed style 双证）
        const tokens = await page.evaluate(() => {
          const styles = getComputedStyle(document.documentElement);
          const get = (name: string) => styles.getPropertyValue(name).trim();
          const bodyEl = document.querySelector('.text-body') as HTMLElement | null;
          const bodyStyle = bodyEl ? getComputedStyle(bodyEl) : null;
          return {
            body: get('--fs-body'),
            label: get('--fs-label'),
            caption: get('--fs-caption'),
            micro: get('--fs-micro'),
            topBar: get('--top-bar-h'),
            bodyComputed: bodyStyle?.fontSize ?? null,
            bodyLineHeight: bodyStyle?.lineHeight ?? null
          };
        });
        const expected = EXPECTED_TOKENS[scale];
        expect(tokens.body).toBe(`${expected.body}px`);
        expect(tokens.label).toBe(`${expected.label}px`);
        expect(tokens.caption).toBe(`${expected.caption}px`);
        expect(tokens.micro).toBe(`${expected.micro}px`);
        expect(tokens.topBar).toBe(`${expected.topBar}px`);
        if (tokens.bodyComputed) {
          expect(tokens.bodyComputed).toBe(`${expected.body}px`);
          expect(tokens.bodyComputed).toMatch(/^\d+px$/);
        }

        // §7.2 #6：无 <11px / 无半像素
        const fontViolations = await collectFontViolations(page);
        expect(fontViolations, JSON.stringify(fontViolations, null, 2)).toEqual([]);

        // §7.2 #1/#2：文本互压 / 文本压图标
        const textOverlaps = await collectTextOverlaps(page);
        expect(textOverlaps, JSON.stringify(textOverlaps, null, 2)).toEqual([]);
        const iconOverlaps = await collectIconOverlaps(page);
        expect(iconOverlaps, JSON.stringify(iconOverlaps, null, 2)).toEqual([]);

        // C3：顶栏单行 + 不横向溢出 + 1 行高度 = token
        const topBar = page.getByTestId('top-bar-row');
        await expect(topBar).toBeVisible();
        const barMetrics = await topBar.evaluate((el) => ({
          height: el.getBoundingClientRect().height,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth
        }));
        expect(barMetrics.height).toBeLessThanOrEqual(expected.topBar + 1);
        expect(barMetrics.height).toBeGreaterThanOrEqual(expected.topBar - 1);
        expect(barMetrics.scrollWidth).toBeLessThanOrEqual(barMetrics.clientWidth + 1);

        // §7.2 #3 的 C 组子集：本组触碰的顶栏 / 5-Tab 可点元素必须 ≥44（B 组 B8 负责其余 34 处）
        const smallTargets = await page.evaluate(() => {
          const bad: Array<{ label: string; w: number; h: number }> = [];
          const nodes = document.querySelectorAll<HTMLElement>('[data-testid="top-bar"] button, [data-testid="tab-bar"] button');
          for (const el of Array.from(nodes)) {
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;
            if (r.width < 43.5 || r.height < 43.5) {
              bad.push({ label: el.dataset.testid ?? el.className.slice(0, 30), w: r.width, h: r.height });
            }
          }
          return bad;
        });
        expect(smallTargets, `C 组触碰的可点元素 <44dp：${JSON.stringify(smallTargets)}`).toEqual([]);

        // R1：w < 400 品牌文字隐藏但 aria-label 在；角色徽章入菜单且一次点击可达
        const brandLabel = page.getByTestId('brand-label');
        if (row.viewport.width < 400) {
          await expect(brandLabel).toBeHidden();
        } else {
          await expect(brandLabel).toBeVisible();
        }
        await expect(page.getByTestId('replay-splash-btn')).toHaveAttribute('aria-label', /屋企/);

        await page.getByTestId('household-switcher').click();
        const roleRow = page.getByTestId('household-menu-role');
        await expect(roleRow).toBeVisible();
        await expect(roleRow).toContainText('当前角色');
        await expect(roleRow).toContainText(/主理人|管理员|OWNER|成员|访客/);
        await page.getByTestId('household-switcher').click();
        await expect(roleRow).toBeHidden();

        await shell.waitForViewportIdle();
      });
    });
  }
}

test.describe('C4/C5 S0 360×640 @130% 专项', () => {
  test.use({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  test.describe.configure({ timeout: 120_000 });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'android-standard', 'C4/C5 固定在 android-standard project 上跑');
    await page.addInitScript(() => {
      (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = 1.3;
    });
  });

  test('C4 S0 expanded 后 3D ≥96px，且选中目标的高亮 Pin 仍在视口内', async ({ page }) => {
    await installMockedOnlineBackend(page);
    const shell = new SpaceShellPage(page);
    await page.goto('/');
    await shell.dismissSplashIfVisible();
    await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
    await shell.waitForViewportIdle();

    // 用真实 Pin 选中家具（不走 store 直改）
    const pin = page.locator('[data-pin]').first();
    await expect(pin).toBeVisible();
    const pinId = await pin.getAttribute('data-pin');
    await pin.click();
    await shell.waitForViewportIdle();

    // 半屏 → 全屏（真实拖拽手柄 click）
    await page.getByTestId('sheet-drag-handle').click();
    await expect
      .poll(async () => (await page.getByTestId('bottom-sheet').boundingBox())!.height, { timeout: 5_000 })
      .toBeGreaterThan(640 * 0.5);
    await shell.waitForViewportIdle();

    const scene = await page.locator('[data-scene-viewport]').boundingBox();
    expect(scene, '3D 视口必须存在').not.toBeNull();
    expect(scene!.height, `S0@130% expanded 后 3D 视口 ${scene!.height}px < 96px（R2）`).toBeGreaterThanOrEqual(95);

    const selectedPin = page.locator(`[data-pin="${pinId}"][data-state="selected"]`);
    await expect(selectedPin, 'expanded 后必须保留选中目标的高亮 Pin（R2）').toBeVisible();
    const pinBox = await selectedPin.boundingBox();
    expect(pinBox).not.toBeNull();
    const outlineWidth = await selectedPin.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).outlineWidth)
    );
    expect(outlineWidth, '高亮 Pin 必须有 ≥2px 描边').toBeGreaterThanOrEqual(2);
    // Pin 必须落在 96px 的 3D 视口内（允许 1px 舍入）
    expect(pinBox!.y).toBeGreaterThanOrEqual(scene!.y - 1);
    expect(pinBox!.y + pinBox!.height).toBeLessThanOrEqual(scene!.y + scene!.height + 1);
  });

  test('C5 ≤4 个抽屉：胶囊单行横滚、不换行、可感知溢出提示、≥44 热区', async ({ page }) => {
    const longNames = ['上层常备药与创可贴收纳格', '下层日用与备用口罩收纳格', '左侧工具与电池收纳格', '右侧文书与保修卡收纳格'];
    await bootWithSnapshot(page, snapshotWithCompartments(longNames));
    const shell = new SpaceShellPage(page);
    await shell.waitForViewportIdle();
    await page.locator('[data-pin]').first().click();
    await shell.waitForViewportIdle();

    const scroller = page.getByTestId('compartment-scroller');
    await expect(scroller).toBeVisible();
    const layout = await scroller.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        flexWrap: style.flexWrap,
        overflowX: style.overflowX,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth
      };
    });
    expect(layout.flexWrap, '抽屉胶囊必须 nowrap（360@130% 换行会挤掉列表）').toBe('nowrap');
    expect(['auto', 'scroll']).toContain(layout.overflowX);
    if (layout.scrollWidth - layout.clientWidth > 1) {
      await expect(page.getByTestId('compartment-overflow-hint'), '能横向滚动时必须给可感知提示').toBeVisible();
    }
    const chipBoxes = await page.locator('[data-testid^="compartment-chip-"]').evaluateAll((els) =>
      els.map((el) => ({ height: el.getBoundingClientRect().height, top: el.getBoundingClientRect().top }))
    );
    expect(chipBoxes.length).toBe(4);
    for (const box of chipBoxes) expect(box.height).toBeGreaterThanOrEqual(43.5);
    // 单行：所有胶囊 top 相同（不换行）
    const tops = new Set(chipBoxes.map((b) => Math.round(b.top)));
    expect(tops.size, `胶囊出现多行（tops=${[...tops].join(',')}）`).toBe(1);
  });

  test('C5 >4 个抽屉：转下拉、标题含「共 N 个」、每行 ≥44', async ({ page }) => {
    const names = ['上层常备药格', '下层日用格', '左侧工具格', '右侧文书格', '顶层备用格', '底层杂物格'];
    await bootWithSnapshot(page, snapshotWithCompartments(names));
    const shell = new SpaceShellPage(page);
    await shell.waitForViewportIdle();
    await page.locator('[data-pin]').first().click();
    await shell.waitForViewportIdle();

    await expect(page.getByTestId('compartment-scroller')).toHaveCount(0);
    const toggle = page.getByTestId('compartment-select-toggle');
    await expect(toggle).toBeVisible();
    await expect(toggle).toContainText('共 6 个');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const dropdown = page.getByTestId('compartment-dropdown');
    await expect(dropdown).toBeVisible();
    const options = page.locator('[data-testid^="compartment-option-"]');
    await expect(options).toHaveCount(6);
    const heights = await options.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(43.5);

    // 选中第 6 项后菜单关闭、当前标题更新（真实交互）
    await options.nth(5).click();
    await expect(dropdown).toBeHidden();
    await expect(toggle).toContainText('底层杂物格');
  });
});

test.describe('C7 data-fs-scale clamp 100–130% 实测', () => {
  test.use({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  test.describe.configure({ timeout: 120_000 });

  const CASES: Array<{ raw: number; expected: '100' | '115' | '130' }> = [
    { raw: 0.85, expected: '100' },
    { raw: 1.0, expected: '100' },
    { raw: 1.15, expected: '115' },
    { raw: 1.3, expected: '130' },
    { raw: 1.5, expected: '130' },
    { raw: 2.0, expected: '130' }
  ];

  for (const item of CASES) {
    test(`原生 fontScale=${item.raw} → data-fs-scale=${item.expected}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'android-standard', 'C7 固定在 android-standard project 上跑');
      await page.addInitScript((value) => {
        (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = value;
      }, item.raw);
      await installMockedOnlineBackend(page);
      await page.goto('/');
      await expect
        .poll(async () => page.evaluate(() => document.documentElement.dataset.fsScale), { timeout: 5_000 })
        .toBe(item.expected);
      // clamp 的直接证据：body 字号只可能是 14/16/18，130% 以上不再增长
      const bodyFont = await page.evaluate(() => {
        const el = document.querySelector('.text-body');
        return el ? getComputedStyle(el).fontSize : getComputedStyle(document.documentElement).fontSize;
      });
      if (item.expected === '130') expect(bodyFont).toBe('18px');
      if (item.expected === '115') expect(bodyFont).toBe('16px');
    });
  }
});

test.describe('C8 320 宽不入矩阵', () => {
  test('矩阵中所有视口宽度 ≥ 360（320 属不支持范围，重叠不计缺陷）', () => {
    for (const row of C_GROUP_MATRIX) {
      expect(row.viewport.width, `${row.name} 宽度 < 360，不得进入必测矩阵`).toBeGreaterThanOrEqual(360);
    }
  });
});
