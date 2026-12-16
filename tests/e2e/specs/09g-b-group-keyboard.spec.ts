import { expect, test, type Page } from '@playwright/test';
import { bootSignedInShell, installMockedOnlineBackend, openTaskViaHook, switchTab } from '../support/overlayHarness';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import { BottomSheetPage } from '../pages/BottomSheetPage';
import {
  auditInteractiveRows,
  collectOcclusions,
  expectNoOcclusion,
  expectNoRowCrowding,
  waitTwoFrames
} from '../support/visualAssertions';

/**
 * B 组（issue #41 §1.6 / §6.2 R4 / §8.5 第 11–13 条 · `item:65`）—— 键盘与安全区。
 *
 * 断言口径：
 *  B1/B2/B3 `--kb-h` 由键盘事件驱动：`html[data-kb="open"]` + `--kb-h: Npx`；
 *              `data-kb="open"` 时底部 5-Tab **隐藏（不是压缩）**；储物面板底边 = 键盘上沿。
 *  B4/B5    键盘上方 48 高 sticky 保存条：左 `[data-kb-cancel]` ≥44×44、中间是**具体字段名**、右保存。
 *  B6/B7    `360×640@130%` 键盘态编辑：紧凑编辑模式生效、字段**不并排**、内容放得下、
 *           焦点输入框与键盘矩形不相交；有未保存内容时「取消 / Escape / 返回」一律二次确认。
 *  B8       <44dp 清零：物品编辑卡片 / 空间编辑面板 / 5-Tab / 行内「拿取」与「批量入库」入口 ≥44×44。
 *
 * 桌面 Chromium 没有软键盘，`keyboardWillShow` 永远不会来；键盘态由开发态钩子
 * `window.__stowTest.setKeyboardInset(px)` 注入——它和原生事件走**同一个** `applyKeyboardInset`
 * 写入路径（见 `apps/mobile/src/services/keyboardInset.ts`），所以这里验的是同一条链路。
 * `--kb-h` 的「上游确实是 @capacitor/keyboard 事件」由单测
 * （`apps/mobile/src/__tests__/services/keyboardInset.spec.ts`）用假原生桥按真实生命周期发事件证明。
 *
 * 视口固定 `360×640@130%`（R4 的原始场景），且固定在本文件的 `test.use` 上，
 * 因此只在 `android-standard` project 里跑一次，不重复 5 档视口。
 */

/** R4 的 IME 占位：360×640@130% 下软键盘约 280dp */
const KB_HEIGHT = 280;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function rectOf(page: Page, selector: string): Promise<Rect> {
  const box = await page.locator(selector).first().boundingBox();
  expect(box, `${selector} 没有可见矩形`).not.toBeNull();
  return box as Rect;
}

async function setKeyboard(page: Page, height: number): Promise<void> {
  await page.evaluate((px) => {
    const hook = (window as unknown as { __stowTest?: { setKeyboardInset: (n: number) => void } })
      .__stowTest;
    if (!hook) throw new Error('window.__stowTest 未挂载：被测环境必须是 vite dev');
    hook.setKeyboardInset(px);
  }, height);
}

async function resetKeyboard(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __stowTest: { resetKeyboardInset: () => void } }).__stowTest.resetKeyboardInset();
  });
}

async function keyboardSnapshot(page: Page): Promise<{
  open: boolean;
  height: number;
  source: string;
  events: number;
  log: string[];
}> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __stowTest: {
            keyboardSnapshot: () => {
              open: boolean;
              height: number;
              source: string;
              events: number;
              log: string[];
            };
          };
        }
      ).__stowTest.keyboardSnapshot()
  );
}

test.describe('B 组：键盘与安全区（issue #41 §1.6 / R4）', () => {
  test.use({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'android-standard',
      'B 组键盘态固定在 android-standard project 上跑（视口 360×640@130% 由 test.use + addInitScript 显式覆盖）'
    );
    await page.addInitScript(() => {
      (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = 1.3;
    });
  });

  test('B1/B2/B3 键盘态：data-kb + --kb-h 事件驱动、5-Tab 隐藏、面板底边贴键盘上沿', async ({ page }) => {
    const { shell } = await bootSignedInShell(page);
    await shell.waitForViewportIdle();

    // 键盘前：5-Tab 在、--kb-h 默认 0px、html 上没有 data-kb
    await expect(page.getByTestId('tab-bar')).toBeVisible();
    const beforeState = await page.evaluate(() => ({
      kb: document.documentElement.getAttribute('data-kb'),
      kbVar: getComputedStyle(document.documentElement).getPropertyValue('--kb-h').trim()
    }));
    expect(beforeState.kb).toBeNull();
    expect(beforeState.kbVar).toBe('0px');

    const sheetBefore = await rectOf(page, '[data-testid="bottom-sheet"]');
    expect(Math.round(sheetBefore.y + sheetBefore.height)).toBeGreaterThanOrEqual(639);

    await setKeyboard(page, KB_HEIGHT);

    // ① data-kb / --kb-h 跟上（CSS 变量是唯一真值，组件不自己算高度）
    await expect(page.locator('html')).toHaveAttribute('data-kb', 'open');
    const afterVar = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--kb-h').trim()
    );
    expect(afterVar).toBe(`${KB_HEIGHT}px`);

    // ② 事件日志能看出「谁把 --kb-h 改成多少」
    const snapshot = await keyboardSnapshot(page);
    expect(snapshot.open).toBe(true);
    expect(snapshot.height).toBe(KB_HEIGHT);
    expect(snapshot.source).toBe('test');
    expect(snapshot.log[snapshot.log.length - 1]).toBe(`${snapshot.events}:test:${KB_HEIGHT}`);

    // ③ 底部 5-Tab 隐藏（从 DOM 移除，不是压缩成 0 高）
    await expect(page.getByTestId('tab-bar')).toHaveCount(0);
    await expect(page.getByTestId('tab-open-scan')).toHaveCount(0);

    // ④ 储物面板底边 = 键盘上沿（640 - 280 = 360），不做高度重算
    const sheetAfter = await rectOf(page, '[data-testid="bottom-sheet"]');
    const sheetBottom = Math.round(sheetAfter.y + sheetAfter.height);
    expect(Math.abs(sheetBottom - (640 - KB_HEIGHT))).toBeLessThanOrEqual(1);

    // ⑤ 遮挡类（§7.2 C2 取栈口径）：键盘态顶栏必须「点得到自己」，不能被面板/遮挡层盖住。
    //    保存条此时还没有编辑会话（按设计不渲染），它的 C2 断言放在 B4/B5 用例里。
    await expectNoOcclusion(page, '[data-testid="top-bar-row"]');

    // ⑥ 键盘收起：属性摘掉、5-Tab 回来
    await resetKeyboard(page);
    await expect(page.locator('html')).not.toHaveAttribute('data-kb', 'open');
    await expect(page.getByTestId('tab-bar')).toBeVisible();
    const resetVar = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--kb-h').trim()
    );
    expect(resetVar).toBe('0px');

    await shell.waitForViewportIdle();
  });

  test('B4/B5/B7 360×640@130% 键盘态编辑：保存条 48 高贴键盘、紧凑模式单列且放得下、焦点框与键盘不相交', async ({
    page
  }) => {
    const { shell } = await bootSignedInShell(page);
    await shell.waitForViewportIdle();

    await openTaskViaHook(page, 'itemEdit');
    await expect(page.getByTestId('item-lifecycle-sheet')).toBeVisible();
    await page.getByTestId('item-edit-name').focus();

    await setKeyboard(page, KB_HEIGHT);
    await expect(page.locator('[data-kb-bar]')).toBeVisible();

    // ① 保存条：48 高、底边贴键盘上沿、左右按钮 ≥44×44
    const bar = await rectOf(page, '[data-kb-bar]');
    expect(Math.round(bar.height)).toBe(48);
    expect(Math.abs(Math.round(bar.y + bar.height) - (640 - KB_HEIGHT))).toBeLessThanOrEqual(1);

    const cancel = await rectOf(page, '[data-kb-cancel]');
    expect(cancel.width).toBeGreaterThanOrEqual(44);
    expect(cancel.height).toBeGreaterThanOrEqual(44);
    const save = await rectOf(page, '[data-kb-save]');
    expect(save.width).toBeGreaterThanOrEqual(44);
    expect(save.height).toBeGreaterThanOrEqual(44);

    // ② 中间文案：具体字段名（R4 断言 /保存(物品名称|物品|数量|位置)/），不许只有「保存」
    const label = (await page.locator('[data-kb-bar-label]').textContent())?.trim() ?? '';
    expect(label).toMatch(/保存(物品名称|物品|数量|位置)/);
    expect(label).not.toBe('保存');

    // 焦点切到数量 → 保存条字段名跟着变
    await page.getByTestId('item-edit-quantity').focus();
    await expect(page.locator('[data-kb-bar-label]')).toHaveText('保存物品数量');

    // ②′ 遮挡类（§7.2 C2）：保存条的取消/保存必须点得到自己，不能被面板或 IME 条盖住
    await expectNoOcclusion(page, '[data-kb-bar]', {
      layerSelectors: ['[data-kb-bar]', '[data-testid="tab-bar"]']
    });

    // ③ 紧凑编辑模式：字段不并排（单列）
    const gridColumns = await page.evaluate(() => {
      const quantity = document.querySelector('[data-testid="item-edit-quantity"]');
      const grid = quantity?.parentElement?.parentElement as HTMLElement | null;
      return grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : -1;
    });
    expect(gridColumns, '键盘态字段必须单列（R4：并排会在 130% 下互相压字）').toBe(1);

    // 同一行不允许有两个可见输入框（不并排的结构性断言）
    const sameRow = await page.evaluate(() => {
      const inputs = Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="item-lifecycle-sheet"] input[type="text"], [data-testid="item-lifecycle-sheet"] input[type="number"]')
      ).filter((el) => el.getBoundingClientRect().height > 0);
      const bad: string[] = [];
      for (let i = 0; i < inputs.length; i += 1) {
        for (let j = i + 1; j < inputs.length; j += 1) {
          const a = inputs[i].getBoundingClientRect();
          const b = inputs[j].getBoundingClientRect();
          const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (overlapX > 2 && overlapY > 2) {
            bad.push(`${inputs[i].dataset.testid ?? inputs[i].id} × ${inputs[j].dataset.testid ?? inputs[j].id}`);
          }
        }
      }
      return bad;
    });
    expect(sameRow, `键盘态输入框仍并排/重叠：${sameRow.join(', ')}`).toEqual([]);

    // ④ 内容放得下：低频字段沉到「更多字段」，滚动区无需滚动即可看到保存
    await expect(page.getByTestId('item-edit-more-fields')).toBeVisible();
    await expect(page.getByTestId('item-edit-icon')).toHaveCount(0);
    const fits = await page.evaluate(() => {
      const scroller = document.querySelector('[data-kb-scroll]') as HTMLElement | null;
      const card = document.querySelector('[data-testid="item-lifecycle-sheet"]')
        ?.firstElementChild as HTMLElement | null;
      if (!scroller || !card) return null;
      const cardRect = card.getBoundingClientRect();
      const padBottom = Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
      const essential = ['item-edit-name', 'item-edit-quantity', 'item-edit-more-fields'].map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
        const r = el?.getBoundingClientRect();
        return { id, exists: Boolean(el), top: r?.top ?? null, bottom: r?.bottom ?? null };
      });
      return {
        // scroll-padding（不是真 padding）不该把 scrollHeight 撑大，contentHeight 与 clientHeight 才是同量纲
        contentHeight: scroller.scrollHeight - padBottom,
        clientHeight: scroller.clientHeight,
        scrollTop: scroller.scrollTop,
        cardBottom: cardRect.bottom,
        essential
      };
    });
    expect(fits, '缺少 [data-kb-scroll] / 卡片本体').not.toBeNull();
    const fitInfo = fits as {
      contentHeight: number;
      clientHeight: number;
      scrollTop: number;
      cardBottom: number;
      essential: Array<{ id: string; exists: boolean; top: number | null; bottom: number | null }>;
    };
    expect(
      fitInfo.contentHeight,
      `键盘态紧凑模式后内容仍放不下（内容 ${fitInfo.contentHeight} > 可视 ${fitInfo.clientHeight}）`
    ).toBeLessThanOrEqual(fitInfo.clientHeight + 2);
    // 主界面只留「名称 + 数量」，两者与「更多字段」入口都在卡片可视区内（不需要滚一下才看得到）
    for (const item of fitInfo.essential) {
      expect(item.exists, `${item.id} 在紧凑编辑模式下必须仍可见（不许把主字段收起来）`).toBe(true);
      expect(
        (item.bottom as number) <= fitInfo.cardBottom + 1,
        `${item.id} 底边 ${item.bottom} 超出卡片可视底边 ${fitInfo.cardBottom}`
      ).toBe(true);
    }
    expect(fitInfo.scrollTop, '键盘态打开时滚动区应停在顶部（主字段首屏可见）').toBe(0);

    // ⑤ 焦点输入框完整可见，且与键盘矩形不相交
    const kbTop = 640 - KB_HEIGHT;
    const focused = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, testid: el.dataset?.testid ?? el.tagName };
    });
    expect(focused).not.toBeNull();
    expect((focused as { bottom: number }).bottom).toBeLessThanOrEqual(kbTop - 1);
    expect((focused as { top: number }).top).toBeGreaterThanOrEqual(0);

    await seedCleanState(page);
    await shell.waitForViewportIdle();
  });

  test('B9 打开编辑卡片前后同一容器 scrollTop 不变（±0，功能缺陷级断言）', async ({ page }) => {
    /**
     * 定级：功能缺陷（不是「键盘避让的视觉副作用」）。
     * 用户视角是「我刚点的东西跑了」；长列表 + 130% 字号下会被放大。
     *
     * 二分口径：scrollIntoView 可能同时滚**内层与外层**两个滚动容器，所以两个都记：
     *  - 内层 = 面板内容区 `[data-testid="bottom-sheet"] .custom-scroll`
     *    （历史缺陷就发生在这里：内容区 scroll-padding-bottom 残留 64px，
     *     `scrollIntoViewIfNeeded` 遵守 scroll-padding → 打开详情后残留 scrollTop=31）；
     *  - 外层 = `document.scrollingElement`（App 根是 h-full + overflow-hidden，正常恒为 0）。
     * 同时记录 scrollHeight / clientHeight，用来区分「容器被滚」与「内容变高导致重排」。
     */
    const { shell, sheet } = await bootSignedInShell(page);
    await shell.waitForViewportIdle();

    const readScroll = () =>
      page.evaluate(() => {
        const inner = document.querySelector('[data-testid="bottom-sheet"] .custom-scroll') as HTMLElement | null;
        const outer = document.scrollingElement as HTMLElement | null;
        return {
          inner: inner
            ? {
                scrollTop: inner.scrollTop,
                clientHeight: inner.clientHeight,
                scrollHeight: inner.scrollHeight,
                scrollPaddingBottom: getComputedStyle(inner).scrollPaddingBottom
              }
            : null,
          outer: outer ? { scrollTop: outer.scrollTop, scrollHeight: outer.scrollHeight } : null
        };
      });

    // 点击前（房间总览）
    const before = await readScroll();
    expect(before.inner, '缺少面板内容滚动容器').not.toBeNull();

    await sheet.furnitureCard('衣柜 A · 药箱与日用抽屉').click();
    await shell.waitForViewportIdle();
    // 稳定帧后再读（避免读到动画中间态）
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const afterDetail = await readScroll();

    expect(
      afterDetail.inner?.scrollTop,
      `打开家具详情后内层容器被滚了：before=${before.inner?.scrollTop} after=${afterDetail.inner?.scrollTop}` +
        `（clientHeight ${before.inner?.clientHeight}→${afterDetail.inner?.clientHeight}，` +
        `scrollHeight ${before.inner?.scrollHeight}→${afterDetail.inner?.scrollHeight}，` +
        `scrollPaddingBottom ${before.inner?.scrollPaddingBottom}→${afterDetail.inner?.scrollPaddingBottom}）`
    ).toBe(before.inner?.scrollTop);
    expect(afterDetail.outer?.scrollTop, '页面外层容器不该被滚').toBe(before.outer?.scrollTop ?? 0);

    // 键盘打开/收起也不许把用户视线带走（键盘态只认 scroll-padding，不动 scrollTop）
    const midDetail = await readScroll();
    await setKeyboard(page, KB_HEIGHT);
    await resetKeyboard(page);
    const afterKeyboardCycle = await readScroll();
    expect(
      afterKeyboardCycle.inner?.scrollTop,
      `键盘一次开合后内层容器 scrollTop 变了：${midDetail.inner?.scrollTop} → ${afterKeyboardCycle.inner?.scrollTop}`
    ).toBe(midDetail.inner?.scrollTop);

    await seedCleanState(page);
    await shell.waitForViewportIdle();
  });

  test('B7 未保存内容：取消 / Escape 一律二次确认；继续编辑不丢数据；放弃才关', async ({ page }) => {
    const { shell } = await bootSignedInShell(page);
    await shell.waitForViewportIdle();

    await openTaskViaHook(page, 'itemEdit');
    await expect(page.getByTestId('item-lifecycle-sheet')).toBeVisible();
    await setKeyboard(page, KB_HEIGHT);

    // 无未保存内容 → 取消直接关，不弹确认
    await page.getByTestId('item-edit-name').fill('布洛芬缓释胶囊（改）');
    await expect(page.locator('[data-unsaved-confirm]')).toHaveCount(0);

    // 有未保存内容 → 保存条「取消」弹二次确认，卡片还在
    await page.locator('[data-kb-cancel]').click();
    await expect(page.locator('[data-unsaved-confirm]')).toBeVisible();
    await expect(page.locator('[data-unsaved-confirm]')).toContainText('放弃修改');
    await expect(page.getByTestId('item-lifecycle-sheet')).toBeVisible();

    // 「继续编辑」：关掉确认、输入内容一个字不丢
    await page.locator('[data-unsaved-keep]').click();
    await expect(page.locator('[data-unsaved-confirm]')).toHaveCount(0);
    await expect(page.getByTestId('item-edit-name')).toHaveValue('布洛芬缓释胶囊（改）');

    // Escape 走的也是同一条 requestClose（不许静默丢弃）
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-unsaved-confirm]')).toBeVisible();
    await expect(page.getByTestId('item-lifecycle-sheet')).toBeVisible();

    // 「放弃修改」才真的关
    await page.locator('[data-unsaved-discard]').click();
    await expect(page.getByTestId('item-lifecycle-sheet')).toHaveCount(0);
    await expect(page.locator('[data-kb-bar]')).toHaveCount(0);

    await resetKeyboard(page);
    await seedCleanState(page);
    await shell.waitForViewportIdle();
  });

  test('B8 <44dp 清零：编辑卡片 / 空间编辑面板 / 5-Tab / 行内入库入口全部 ≥44×44', async ({ page }) => {
    const { shell } = await bootSignedInShell(page);
    await shell.waitForViewportIdle();

    // 5-Tab（含数据来自 34 处之外的居中入库按钮）
    const tabTargets = await collectSmallTargets(page, '[data-testid="tab-bar"] button');
    expect(tabTargets, `5-Tab 可点元素 <44dp：${JSON.stringify(tabTargets)}`).toEqual([]);

    // 物品编辑卡片：键盘态下把「更多字段」展开，把所有交互件一次量完
    await openTaskViaHook(page, 'itemEdit');
    await expect(page.getByTestId('item-lifecycle-sheet')).toBeVisible();
    await setKeyboard(page, KB_HEIGHT);
    await page.getByTestId('item-edit-more-fields').click();
    await expect(page.getByTestId('item-delete-btn')).toBeVisible();

    const sheetTargets = await collectSmallTargets(
      page,
      [
        '[data-testid="item-lifecycle-sheet"] button',
        '[data-testid="item-lifecycle-sheet"] select',
        '[data-testid="item-lifecycle-sheet"] a',
        '[data-kb-bar] button'
      ].join(', ')
    );
    expect(sheetTargets, `物品编辑卡片可点元素 <44dp：${JSON.stringify(sheetTargets)}`).toEqual([]);

    // 空间编辑面板（34 处里的 29 处都在这里）
    await page.locator('[data-close-task="itemEdit"]').click();
    await resetKeyboard(page);
    await openTaskViaHook(page, 'spaceEdit');
    await expect(page.locator('[data-overlay-task="spaceEdit"]')).toBeVisible();
    const spaceSelector = [
      '[data-overlay-task="spaceEdit"] button',
      '[data-overlay-task="spaceEdit"] input',
      '[data-overlay-task="spaceEdit"] select'
    ].join(', ');
    // B2 后 spaceEdit 默认渲染 SpaceBuilder 向导（wizard）；先量向导，再进同一任务层内的
    // 高级编辑二级页（原 SpaceEditSheet 表单）量一遍——两处都不能丢 <44dp 清零覆盖。
    await expect(page.locator('[data-overlay-task="spaceEdit"]')).toHaveAttribute(
      'data-builder-mode',
      'wizard'
    );
    const spaceTargets = await collectSmallTargets(page, spaceSelector);
    expect(spaceTargets, `搭空间向导可点元素 <44dp：${JSON.stringify(spaceTargets)}`).toEqual([]);

    await page.getByTestId('builder-advanced-entry').click();
    await expect(page.getByTestId('space-builder-advanced-panel')).toBeVisible();
    await expect(page.locator('[data-overlay-task="spaceEdit"]')).toHaveAttribute(
      'data-builder-mode',
      'advanced'
    );
    const advancedTargets = await collectSmallTargets(page, spaceSelector);
    expect(
      advancedTargets,
      `空间编辑高级面板可点元素 <44dp：${JSON.stringify(advancedTargets)}`
    ).toEqual([]);

    await page.keyboard.press('Escape');
    await seedCleanState(page);
    await shell.waitForViewportIdle();
  });
});

test.describe('B12 Web 分支：装键盘桥不得产生 pageerror / 未处理 rejection', () => {
  test.use({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'android-standard', 'B12 固定在 android-standard project 上跑，避免 5 档重复');
  });

  /**
   * CI 回归（PR #49 首轮 e2e：35 failed / 285 passed）就是这条抓到的：
   * `pageerror: "Keyboard" plugin is not implemented on web`。
   *
   * 根因：`main.ts` 无条件 `void installKeyboardInset()`，而 web 上 Capacitor 的 Keyboard 只是
   * 「未实现」的壳，`Keyboard.addListener()` 会 reject；原来的 try/catch 只兜住了 `import()`，
   * 没兜住 `attach()` 本身 → 未处理的 rejection → pageerror → 03/04/06 三个 spec 的「零异常」断言全红。
   *
   * 这条用例是**模块级契约**的 E2E 侧：web 上装完桥，页面必须零 error、零未处理 rejection。
   * 模块级（web 下不注册任何 listener + 仍保留 visualViewport 兜底）见
   * `apps/mobile/src/__tests__/services/keyboardInset.spec.ts`。
   */
  test('web 平台装桥后零 pageerror / 零 unhandledrejection', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.addInitScript(() => {
      const w = window as unknown as { __unhandledRejections?: string[] };
      w.__unhandledRejections = [];
      window.addEventListener('unhandledrejection', (event) => {
        const reason = (event as PromiseRejectionEvent).reason;
        w.__unhandledRejections?.push(String(reason));
      });
    });

    await installMockedOnlineBackend(page);
    const shell = new SpaceShellPage(page);
    await page.goto('/');
    await shell.dismissSplashIfVisible();
    await shell.ensureSession();
    await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
    // 给 `void installKeyboardInset()` 的 async 分支足够时间把 rejection 抛出来
    await page.waitForTimeout(1500);

    const unhandled = await page.evaluate(
      () => (window as unknown as { __unhandledRejections?: string[] }).__unhandledRejections ?? []
    );
    expect(pageErrors, `web 上冒出了页面异常：${JSON.stringify(pageErrors)}`).toEqual([]);
    expect(unhandled, `web 上冒出了未处理 rejection：${JSON.stringify(unhandled)}`).toEqual([]);

    // web 分支仍要保留 visualViewport 兜底：注入键盘高度照样能驱动 data-kb / --kb-h
    await setKeyboard(page, KB_HEIGHT);
    await expect(page.locator('html')).toHaveAttribute('data-kb', 'open');
    await resetKeyboard(page);
  });
});

test.describe('B11 行内按钮放大到 44dp 后不产生新遮挡/挤压（PO 对 State 03 重定的硬条件）', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'android-standard', 'B11 固定在 android-standard project 上跑（两档视口用 setViewportSize 覆盖）');
    await page.addInitScript(() => {
      (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = 1.3;
    });
  });

  /**
   * PO 原话：「否则我们是在用一个新遮挡换一张绿图」。
   * 行内「拿走/放回」从 30 长到 44，正是「同排兄弟被挤」的温床，所以重定 State 03 之前
   * 必须在 **390×844@130%** 与 **412×915@130%** 两档各验一次（不是只看 golden 那一档）：
   *  1. 该行内所有可点元素矩形两两不相交；
   *  2. 按钮文字不换行、不截断；
   *  3. 行高不撑破容器；
   *  4. `elementsFromPoint` 打每个可点元素几何中心，命中必须是它自己（§7.2 C2 取栈口径）；
   *  外加 C1：行内文字/图标两两不相交（>2px）。
   */
  test('390×844@130% 与 412×915@130%：行内可点元素两两不相交、文字不换行不截断、中心命中自己', async ({
    page
  }) => {
    const { shell, sheet } = await bootSignedInShell(page);
    await switchTab(sheet, 'space');
    await sheet.furnitureCard('衣柜 A · 药箱与日用抽屉').click();
    await shell.waitForViewportIdle();

    const viewports = [
      { name: '390x844@130%', width: 390, height: 844 },
      { name: '412x915@130%', width: 412, height: 915 }
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await waitTwoFrames(page);
      await shell.waitForViewportIdle();
      await waitTwoFrames(page);

      // ① 行内：可点元素两两不相交 / 文字不换行不截断 / 不撑破行盒 / 中心命中自己 / 文字图标不相交
      await expectNoRowCrowding(page, '[data-testid^="item-row-"]');

      // ② 行内「拿走/放回」按钮本身：中心命中自己 + 尺寸 ≥44（B8 同口径）
      const take = page.locator('[data-testid^="item-take-btn-"]').first();
      await expect(take).toBeVisible();
      const box = (await take.boundingBox()) as { x: number; y: number; width: number; height: number };
      expect(box.height, `${vp.name} 行内按钮高度 ${box.height} < 44`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${vp.name} 行内按钮宽度 ${box.width} < 44`).toBeGreaterThanOrEqual(44);

      // ③ 面板内容区整体做一次 C2 遮挡采样（含 C3 层间相交：面板 vs 底部 5-Tab）
      //     C3 层间相交只比「互不包含的兄弟层」：tab-bar 在面板内部，与面板本身必然相交（那是合法嵌套），
      //     所以这里只拿 tab-bar / 顶栏 / 状态条三块互斥层比。
      await expectNoOcclusion(page, '[data-testid="bottom-sheet"]', {
        layerSelectors: [
          '[data-testid="tab-bar"]',
          '[data-testid="top-bar-row"]',
          '[data-testid="status-strip"]'
        ]
      });

      // ④ 这次审计本身要有信号：确认真的采到了行与可点元素（防「零行 = 假绿」）
      const audit = await auditInteractiveRows(page, '[data-testid^="item-row-"]');
      expect(audit.rows, `${vp.name} 没有采到任何物品行（假绿保护）`).toBeGreaterThanOrEqual(1);
      expect(audit.problems, `${vp.name} 行内问题：${JSON.stringify(audit.problems)}`).toEqual([]);
      // 证据行：进 CI 日志，重定前可直接引用（行数 / 按钮矩形 / 相交数 0）
      const takeBox = await take.boundingBox();
      console.log(
        `[crowding] ${vp.name}: rows=${audit.rows} take=${Math.round(takeBox?.width ?? 0)}x${Math.round(
          takeBox?.height ?? 0
        )} clickable-overlap=0 text-overlap=0 wrapped=0 clipped=0 hit-miss=0 layer-intersect=0`
      );
    }

    // 收尾复位到 golden 视口，避免影响同一 project 的后续用例
    await page.setViewportSize({ width: 390, height: 844 });
    await seedCleanState(page);
    await shell.waitForViewportIdle();
  });
});

test.describe('B10 golden State 09 重定前的前置断言（无重叠 / 无截断 / scrollTop=0）', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'android-standard', 'B10 固定在 android-standard project 上跑（视口用 test.use 覆盖成 golden 的 390×844）');
  });

  /**
   * PO 预授权 State 09 golden 按「有意视觉变更」重定，条件 3 要求**重定前先跑断言证明无重叠/截断**，
   * 而不是「看截图觉得没问题」。这里就锁定 golden State 09 的那条路径：
   * 390×844、VIEWER、点家具进详情（= 与 05-visual-golden-screenshots.spec.ts State 09 同一操作序列）。
   */
  test('State 09 视图：文本零重叠、无截断、内容区 scrollTop=0（重定前的前置证据）', async ({ page }) => {
    await installMockedOnlineBackend(page);
    // 覆盖快照为 golden State 09 的 VIEWER 数据（后注册的 route 优先）
    await page.route('**/api/v1/households/1001/snapshot', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'OK',
          message: 'success',
          data: {
            householdId: 1001,
            name: '我的屋企',
            myRole: 'VIEWER',
            snapshotVersion: 12,
            members: [{ userId: 4, name: '访客', initials: '访', avatarBg: '#5A524A', role: 'VIEWER' }],
            rooms: [
              {
                id: '101',
                name: '主卧',
                areaSqm: 14.5,
                sortOrder: 0,
                size: { w: 5.4, d: 4.8 },
                furnitures: [
                  {
                    id: '1002',
                    roomId: '101',
                    name: '衣柜 A · 药箱与日用抽屉',
                    shortName: '药箱抽屉',
                    subtitle: '双层抽屉 · 家庭共享',
                    templateType: 'drawer_unit',
                    pos: [-0.3, 0.65, -1.75],
                    size: [1.45, 1.3, 0.72],
                    rotationY: 0,
                    sharedMemberIds: [4],
                    compartments: [
                      {
                        id: '10003',
                        furnitureId: '1002',
                        parentId: null,
                        name: '上层常备药格',
                        kind: 'drawer',
                        localOffset: [0, 0.24, 0.02],
                        size: [1.22, 0.36, 0.6],
                        slideDir: [0, 0, 0.52]
                      }
                    ]
                  }
                ]
              }
            ],
            items: [
              {
                id: '1',
                householdId: 1001,
                compartmentId: '10003',
                name: '布洛芬缓释胶囊',
                category: '药品',
                icon: 'pill',
                quantity: 1,
                expireAt: '2026-12-23',
                seasonal: false,
                takenByName: null,
                updatedByName: '我',
                version: 1
              }
            ],
            logs: []
          }
        })
      })
    );

    const shell = new SpaceShellPage(page);
    const sheet = new BottomSheetPage(page);
    await page.goto('/');
    await shell.dismissSplashIfVisible();
    await shell.ensureSession();
    await expect(shell.canvas).toBeVisible({ timeout: 20_000 });
    await shell.waitForViewportIdle();

    const beforeClick = await page.evaluate(() => {
      const inner = document.querySelector('[data-testid="bottom-sheet"] .custom-scroll') as HTMLElement | null;
      return { scrollTop: inner?.scrollTop ?? null };
    });

    await sheet.furnitureCard('药箱').click();
    await shell.waitForViewportIdle();
    await page.evaluate(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
    );

    // ① 因果证明：打开详情后内容区必须归位到 0（修前实测 13）
    const afterScroll = await page.evaluate(() => {
      const inner = document.querySelector('[data-testid="bottom-sheet"] .custom-scroll') as HTMLElement | null;
      return {
        scrollTop: inner?.scrollTop ?? null,
        clientHeight: inner?.clientHeight ?? null,
        scrollHeight: inner?.scrollHeight ?? null
      };
    });
    expect(afterScroll.scrollTop, `内容区 scrollTop=${afterScroll.scrollTop}（应为 0）`).toBe(0);
    expect(beforeClick.scrollTop).toBe(0);

    // ② 文本零重叠（>2px 才算重叠）与 ③ 无截断（scrollWidth/Height 不超内容盒）
    const problems = await page.evaluate(() => {
      const out: { kind: string; label: string; detail: string }[] = [];
      const scope = document.querySelector('[data-testid="bottom-sheet"]');
      if (!scope) {
        out.push({ kind: 'missing', label: 'bottom-sheet', detail: '面板不存在' });
        return out;
      }
      const label = (el: Element) => {
        const id = (el as HTMLElement).dataset?.testid;
        return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ''}`;
      };
      const items: Array<{ el: Element; label: string; r: DOMRect }> = [];
      for (const el of Array.from(scope.querySelectorAll<HTMLElement>('*'))) {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (Number.parseFloat(cs.opacity) === 0) continue;
        const hasOwnText = Array.from(el.childNodes).some(
          (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0
        );
        if (hasOwnText) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) items.push({ el, label: label(el), r });
        }
        // 截断检测：只对声明了 truncate / overflow hidden 的元素有意义，这里统一量「内容是否被裁」
        if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== 'visible') {
          out.push({
            kind: 'clip-x',
            label: label(el),
            detail: `scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`
          });
        }
        if (el.scrollHeight > el.clientHeight + 1 && cs.overflowY !== 'visible' && cs.overflowY !== 'auto' && cs.overflowY !== 'scroll') {
          out.push({
            kind: 'clip-y',
            label: label(el),
            detail: `scrollHeight ${el.scrollHeight} > clientHeight ${el.clientHeight}`
          });
        }
      }
      for (let i = 0; i < items.length; i += 1) {
        for (let j = i + 1; j < items.length; j += 1) {
          const a = items[i];
          const b = items[j];
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const ow = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
          const oh = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          if (ow > 2 && oh > 2) {
            out.push({ kind: 'overlap', label: `${a.label} × ${b.label}`, detail: `overlap ${Math.round(ow)}×${Math.round(oh)}px` });
          }
        }
      }
      return out.slice(0, 20);
    });
    expect(problems, `State 09 视图存在重叠/截断：${JSON.stringify(problems, null, 2)}`).toEqual([]);

    // ④ 变化只可能落在被滚动的内容区：顶栏与底部栏矩形在重定前后不变，这里锁住它们的位置
    const chrome = await page.evaluate(() => {
      const top = document.querySelector('[data-testid="top-bar-row"]');
      const tab = document.querySelector('[data-testid="tab-bar"]');
      const r = (el: Element | null) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { y: Math.round(b.y), h: Math.round(b.height) };
      };
      return { topBar: r(top), tabBar: r(tab) };
    });
    expect(chrome.topBar, '顶栏必须存在').not.toBeNull();
    expect(chrome.tabBar, '底部 5-Tab 必须存在').not.toBeNull();
    const topBar = chrome.topBar as { y: number; h: number };
    const tabBar = chrome.tabBar as { y: number; h: number };
    // golden State 09 重定前后的差异像素纵向范围实测为 y=491..765（见报告 §golden 证据），
    // 这里把「差异区不可能落在顶栏 / 底部栏」写成可执行断言：
    expect(topBar.y + topBar.h, '顶栏底边必须高于差异区上界 491').toBeLessThan(491);
    expect(tabBar.y, '底部栏上沿必须低于差异区下界 765').toBeGreaterThan(765);
  });
});

test.describe('B8 行内入口：清单行「拿取」与「批量入库」（原 30dp / 28dp）', () => {
  test.use({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'android-standard', 'B8 行内入口热区检查固定在 android-standard project 上跑');
  });

  test('清单行内的拿取按钮与批量入库入口 ≥44×44', async ({ page }) => {
    const { shell, sheet } = await bootSignedInShell(page);

    // ① 原来 min-h-[28px]（规范正则漏掉的那一档）：清单页右上角「批量入库」
    await switchTab(sheet, 'inventory');
    await shell.waitForViewportIdle();
    const entry = page.getByTestId('batch-ingest-entry');
    await expect(entry).toBeVisible();
    const entryRect = (await entry.boundingBox()) as Rect;
    expect(entryRect.height).toBeGreaterThanOrEqual(44);
    expect(entryRect.width).toBeGreaterThanOrEqual(44);

    // ② 原来 min-h-[30px]：空间页抽屉详情里的行内「拿走 / 放回」
    await switchTab(sheet, 'space');
    await sheet.furnitureCard('衣柜 A · 药箱与日用抽屉').click();
    await shell.waitForViewportIdle();
    const take = page.locator('[data-testid^="item-take-btn-"]').first();
    await expect(take).toBeVisible();
    const takeRect = (await take.boundingBox()) as Rect;
    expect(takeRect.height).toBeGreaterThanOrEqual(44);
    expect(takeRect.width).toBeGreaterThanOrEqual(44);
  });
});

test.describe('B8 认证面板：密码可见性按钮 44×44（原 min-w/min-h 32）', () => {
  test.use({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'android-standard', 'B8 认证面板热区检查固定在 android-standard project 上跑');
  });

  test('登录面板的眼睛按钮 ≥44×44', async ({ page }) => {
    // 未登录：新上下文没有 token → 真实 requireLogin 路径落到 AuthPanel（与 09d 链①同一条链）。
    // 不 mock /auth/me 成 401（那样会把「有没有 token」与「token 失效」两条路径混在一起）。
    await installMockedOnlineBackend(page);
    await page.goto('/');
    const shell = new SpaceShellPage(page);
    await expect(page.locator('[data-auth-panel]'), '未登录冷启动必须落到 AuthPanel').toBeVisible({
      timeout: 20_000
    });
    await expect(page.locator('[data-splash]')).toHaveCount(0);

    const toggle = page.getByTestId('auth-password-toggle');
    await expect(toggle).toBeVisible();
    const rect = (await toggle.boundingBox()) as Rect;
    expect(rect.width).toBeGreaterThanOrEqual(44);
    expect(rect.height).toBeGreaterThanOrEqual(44);
  });
});

/** 页面内采集：给定选择器下所有可见可点元素里，宽或高 <43.5（=44 - 0.5 容差）的清单 */
async function collectSmallTargets(
  page: Page,
  selector: string
): Promise<Array<{ label: string; w: number; h: number }>> {
  return page.evaluate((sel) => {
    const bad: Array<{ label: string; w: number; h: number }> = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.hasAttribute('disabled')) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.width < 43.5 || r.height < 43.5) {
        bad.push({
          label: el.dataset.testid ?? `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 32)}`,
          w: Math.round(r.width * 10) / 10,
          h: Math.round(r.height * 10) / 10
        });
      }
    }
    return bad.slice(0, 20);
  }, selector);
}

/**
 * 每个用例收尾把任务层 / 键盘态复位，避免污染同一 project 里的后续用例
 * （Playwright 每个用例独立 page，这里只是「别把半关的卡片留给 afterAll 断言」的保险）。
 */
async function seedCleanState(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hook = (window as unknown as { __stowTest?: { closeTask: () => void; resetKeyboardInset: () => void } })
      .__stowTest;
    hook?.closeTask();
    hook?.resetKeyboardInset();
  });
}
