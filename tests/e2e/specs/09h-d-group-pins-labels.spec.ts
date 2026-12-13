import { expect, test, type Page } from '@playwright/test';
import { SpaceShellPage } from '../pages/SpaceShellPage';
import {
  bootDGroup,
  buildDSnapshot,
  collectFontViolations,
  readPinLayer,
  waitPinLayoutSettled
} from '../support/dGroupFixture';

/**
 * D 组（issue #41 D1~D9）—— 文本与标签：Pin 抽稀 / 胶囊 ≤2 / 状态条 / 字号下限。
 *
 * 视口档（逐档列名，不写「6 档」这类无法核对的说法）：
 *  1. `360×640@130`  dpr 2    —— S0 小屏（D1 的「S0 <390 为 ≤2」判定档）
 *  2. `390×844@100`  dpr 2    —— S1 下界（Pin 宽度档 160 的起点）
 *  3. `1080×2400@100` dpr 1   —— 物理分辨率直用（任务书指定的第二档）
 *  4. `1440×900@100` dpr 1    —— 桌面（Pin 宽度档 200、顶栏「更多」胶囊的判定档）
 *
 * 固定落在 `android-standard` project 上跑（与 C 组 09e 同口径）：视口 / DPR / 字号由
 * `test.use` + `addInitScript` 逐档覆盖，避免在 5 个 project 上重复跑 4 档矩阵。
 */

interface DTier {
  name: string;
  viewport: { width: number; height: number };
  dpr: number;
  scale: 100 | 130;
  /** D1 期望上限 */
  pinLimit: number;
  /** D8 期望宽度上限 */
  pinMaxWidth: number;
  /**
   * D2 的「候选 Pin 个数」下限：顺序 / 稳定排序只有在 ≥2 个候选时才有验证力。
   * 360 / 390 / 1440 三档必须 ≥2；1080×2400 只能是 1（正交相机横轴 7.8×aspect ≈ 2.15m，
   * 见下面 D2 用例里的运行时推导），它是**唯一**允许为 1 的档。
   */
  minCandidates: number;
}

const D_TIERS: readonly DTier[] = [
  { name: '360x640@130', viewport: { width: 360, height: 640 }, dpr: 2, scale: 130, pinLimit: 2, pinMaxWidth: 120, minCandidates: 2 },
  { name: '390x844@100', viewport: { width: 390, height: 844 }, dpr: 2, scale: 100, pinLimit: 3, pinMaxWidth: 160, minCandidates: 2 },
  { name: '1080x2400@100', viewport: { width: 1080, height: 2400 }, dpr: 1, scale: 100, pinLimit: 3, pinMaxWidth: 200, minCandidates: 1 },
  { name: '1440x900@100', viewport: { width: 1440, height: 900 }, dpr: 1, scale: 100, pinLimit: 3, pinMaxWidth: 200, minCandidates: 2 }
];

/**
 * D2 各档「候选 Pin 个数」的实测记录（跨档守卫用）。
 * 键 = tier.name；值 = 该档 D2 用例里 `[data-pin]` 节点数（含被抽稀隐藏的）。
 */
const d2CandidateCounts = new Map<string, number>();

/** 与真实 `mockHousehold` 主卧同一组家具坐标（4 件，Pin 之间天然有挤有离） */
const BEDROOM_FURNITURES = [
  { id: 'd_wardrobe_b', name: '衣柜 B · 换季顶柜', shortName: '衣柜 B', pos: [1.35, 1.15, -1.75] as [number, number, number], itemCount: 4, expiringCount: 0 },
  { id: 'd_medicine', name: '衣柜 A · 药箱与日用抽屉', shortName: '药箱抽屉', pos: [-0.3, 0.65, -1.75] as [number, number, number], itemCount: 3, expiringCount: 2 },
  { id: 'd_under_box', name: '床底储物抽屉', shortName: '床底箱', pos: [-1.15, 0.28, 0.65] as [number, number, number], itemCount: 1, expiringCount: 0 },
  { id: 'd_desk', name: '原木书桌抽屉', shortName: '书桌抽屉', pos: [1.6, 0.42, 0.95] as [number, number, number], itemCount: 1, expiringCount: 0 }
];

/** 超长名字：用于 D6（省略 + 展开入口）与 D8（宽度上限） */
const LONG_NAME_FURNITURE = [
  {
    id: 'd_long_name',
    name: '衣柜 A · 药箱与日用抽屉（超长名字用于省略验证）',
    shortName: '超长名字的家具标签内容十八个字以上',
    pos: [-0.3, 0.65, -1.75] as [number, number, number],
    itemCount: 2,
    expiringCount: 1
  }
];

async function bootBedroom(page: Page, tier: DTier, options: { query?: string; role?: 'OWNER' | 'VIEWER' } = {}) {
  await page.addInitScript((value) => {
    (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = value;
  }, tier.scale / 100);
  const { snapshot } = buildDSnapshot({
    myRole: options.role ?? 'OWNER',
    furnitures: BEDROOM_FURNITURES
  });
  await bootDGroup(page, {
    snapshot,
    query: options.query,
    myRole: options.role ?? 'OWNER'
  });
  const shell = new SpaceShellPage(page);
  await shell.waitForViewportIdle();
  await waitPinLayoutSettled(page);
  return shell;
}

/** 从 Pin 的 title（`药箱抽屉 · 3 件 · 2 件临期`）还原优先级三元组，用于 D2 的顺序断言 */
function priorityFromTitle(title: string): [number, number, number] {
  const expiring = /(\d+)\s*件临期/.exec(title);
  const count = /(\d+)\s*件(?!临期)/.exec(title);
  return [expiring ? 1 : 0, expiring ? Number(expiring[1]) : 0, count ? Number(count[1]) : 0];
}

for (const tier of D_TIERS) {
  test.describe(`D 组 ${tier.name}`, () => {
    test.use({
      viewport: tier.viewport,
      deviceScaleFactor: tier.dpr,
      isMobile: tier.viewport.width < 800,
      hasTouch: tier.viewport.width < 800
    });
    test.describe.configure({ timeout: 120_000 });

    test.beforeEach(async ({}, testInfo) => {
      test.skip(
        testInfo.project.name !== 'android-standard',
        'D 组视口矩阵固定在 android-standard project 上跑（视口/DPR/字号由 test.use + addInitScript 覆盖）'
      );
    });

    // ────────────────────────────────────────────────────────────────────────
    // D1：Pin ≤3（S0 <390 为 ≤2）+ 两两间距 ≥8px
    // ────────────────────────────────────────────────────────────────────────
    test('D1 Pin 数量上限 + 间距 ≥8px', async ({ page }) => {
      await bootBedroom(page, tier);
      const report = await readPinLayer(page);

      expect(report.limit, `${tier.name} 的 Pin 上限必须是 ${tier.pinLimit}`).toBe(tier.pinLimit);
      expect(
        report.visible.length,
        `${tier.name} 可见 Pin ${report.visible.length} 个 > 上限 ${tier.pinLimit}（ids=${report.visible.map((p) => p.id).join(',')}）`
      ).toBeLessThanOrEqual(tier.pinLimit);
      // 4 个候选里至少应留下 1 个，否则抽稀把标签抽空了（其余走 +N）
      expect(report.visible.length).toBeGreaterThanOrEqual(1);

      for (const gap of report.gaps) {
        expect(
          gap.gap,
          `${tier.name} Pin「${gap.a}」与「${gap.b}」间距 ${gap.gap.toFixed(2)}px < 8px`
        ).toBeGreaterThanOrEqual(8 - 0.5);
      }
      // 溢出数与可见数之和 = 候选总数（D3 的「不丢标签」前提）
      expect(report.visible.length + report.overflowCount).toBe(report.allIdsInDomOrder.length);
    });

    test('D1 可见数少于上限时必须由「实测间距 <8px」解释（不是静默少画）', async ({ page }) => {
      await bootBedroom(page, tier);
      const report = await readPinLayer(page);
      const candidates = report.allIdsInDomOrder.length;
      if (report.visible.length === Math.min(tier.pinLimit, candidates)) {
        // 吃满上限：无需解释（此时仍可能有「补位前的间距挤掉」，见 gapDrops，属正常）
        return;
      }
      expect(
        report.gapDrops,
        `${tier.name} 可见 ${report.visible.length} < min(上限 ${tier.pinLimit}, 候选 ${candidates})，但 gapDrops=0：少画的 Pin 无法由实测间距解释`
      ).toBeGreaterThan(0);
      // 每一个「间距挤掉」的 Pin 都必须在 +N 里（D3：不丢标签）
      expect(report.visible.length + report.overflowCount).toBe(candidates);
    });

    // ────────────────────────────────────────────────────────────────────────
    // D2：优先级 + 稳定排序（DOM 顺序 = 优先级顺序；重渲染后顺序不变）
    // ────────────────────────────────────────────────────────────────────────
    test('D2 优先级顺序 = 选中/临期/件数，且两次渲染顺序一致', async ({ page }) => {
      const shell = await bootBedroom(page, tier);
      const first = await readPinLayer(page);
      d2CandidateCounts.set(tier.name, first.allPins.length);
      expect(
        first.allPins.length,
        `${tier.name} 候选 Pin ${first.allPins.length} < 该档下限 ${tier.minCandidates}`
      ).toBeGreaterThanOrEqual(tier.minCandidates);

      if (tier.name === '1080x2400@100') {
        // 1080×2400 只有 1 个候选 = **可复核的几何结果**，不是碰巧：
        //   引擎用 OrthographicCamera，垂直 frustum 固定 7.8、横轴 = 7.8 × (w/h)（SpaceViewportEngine.ts L161-169）；
        //   该档舞台 = 660×2400（桌面分栏后左栏），横轴只有 7.8 × 660/2400 ≈ 2.145m；
        //   本用例的 4 件家具 x ∈ [-1.15, 1.6]（跨度 2.75m）超出这个窗口，屏幕外裁剪后只剩 x=-0.3 那件。
        const stage = await page.locator('[data-scene-viewport]').boundingBox();
        const horizontalWorldSpan = 7.8 * (stage!.width / stage!.height);
        const furnitureXSpan =
          Math.max(...BEDROOM_FURNITURES.map((f) => f.pos[0])) - Math.min(...BEDROOM_FURNITURES.map((f) => f.pos[0]));
        expect(horizontalWorldSpan, '该档正交相机横轴应远小于家具 x 跨度（这是只剩 1 个候选的原因）').toBeLessThan(
          furnitureXSpan
        );
        expect(horizontalWorldSpan).toBeGreaterThan(2.0);
        expect(horizontalWorldSpan).toBeLessThan(2.4);
        expect(first.allPins.length, '按上述几何，1080×2400 只应剩 1 个候选').toBe(1);
      }

      // ① DOM 顺序必须按优先级单调不增（比较键与 pinLayout.comparePins 一致：临期 > 临期数 > 件数）；
      //    含被抽稀隐藏的 Pin —— 候选整体有序，隐藏只是尾部截断/间距让位，不会打乱顺序。
      const priorities = first.allPins.map((pin) => priorityFromTitle(pin.title));
      for (let i = 1; i < priorities.length; i += 1) {
        const prev = priorities[i - 1];
        const curr = priorities[i];
        const ordered =
          prev[0] !== curr[0] ? prev[0] > curr[0] : prev[1] !== curr[1] ? prev[1] > curr[1] : prev[2] >= curr[2];
        expect(
          ordered,
          `${tier.name} 第 ${i} 个 Pin 违反优先级：${JSON.stringify(first.allPins.map((p) => p.title))}`
        ).toBe(true);
      }

      // ② 同一数据再渲染一次（切一次滤镜再切回 → syncState → 引擎重新 emitPins），顺序必须完全一致。
      //    不用点击 Pin：那会进入 focusedMode（引擎按设计只发选中那一件），不是「同一数据」了。
      await shell.selectLens('expiry');
      await shell.selectLens('normal');
      await shell.waitForViewportIdle();
      await waitPinLayoutSettled(page);
      const second = await readPinLayer(page);
      expect(
        second.allIdsInDomOrder,
        `${tier.name} 同一数据两次渲染的 Pin 顺序不一致：${first.allIdsInDomOrder} vs ${second.allIdsInDomOrder}`
      ).toEqual(first.allIdsInDomOrder);
    });

    // ────────────────────────────────────────────────────────────────────────
    // D3：溢出聚合 +N，点开能看到被聚合项，点项可定位
    // ────────────────────────────────────────────────────────────────────────
    test('D3 溢出聚合 +N 可展开、可定位', async ({ page }) => {
      const shell = await bootBedroom(page, tier);
      const before = await readPinLayer(page);
      const chip = page.getByTestId('pin-overflow-chip');
      if (before.overflowCount === 0) {
        // 该档引擎只投影出 ≤ 上限个 Pin（1080×2400 的窄舞台会裁掉边缘家具）：
        // 没有溢出就不该有 +N 芯片——这条分支本身就是「+N 只在真有聚合时出现」的断言。
        await expect(chip).toHaveCount(0);
        expect(before.visible.length).toBeLessThanOrEqual(tier.pinLimit);
        return;
      }

      await expect(chip).toBeVisible();
      await expect(chip).toContainText(`+${before.overflowCount}`);
      expect(before.chipText).toBe(`+${before.overflowCount}`);

      await chip.click();
      const panel = page.getByTestId('pin-overflow-panel');
      await expect(panel).toBeVisible();
      const items = panel.locator('[data-testid^="pin-overflow-item-"]');
      await expect(items).toHaveCount(before.overflowCount);
      // 每一行都是被聚合的 Pin（id 来自 overflow 集合），且热区 ≥44
      const shownIds = await items.evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
      const hiddenIds = before.allIdsInDomOrder.filter((id) => !before.visible.some((pin) => pin.id === id));
      for (const id of hiddenIds) {
        expect(shownIds, `被聚合的 ${id} 没有出现在 +N 面板里`).toContain(`pin-overflow-item-${id}`);
      }
      for (const box of await items.evaluateAll((els) =>
        els.map((el) => ({ h: el.getBoundingClientRect().height }))
      )) {
        expect(box.h, '被聚合项每行热区必须 ≥44').toBeGreaterThanOrEqual(43.5);
      }

      // 点第一行 → 该家具被聚焦（面板收起、Pin 变为 selected）
      const firstItem = items.first();
      const targetId = (await firstItem.getAttribute('data-testid'))!.replace('pin-overflow-item-', '');
      await firstItem.click();
      await shell.waitForViewportIdle();
      await expect(panel).toBeHidden();
      await expect(page.locator(`[data-pin="${targetId}"][data-state="selected"]`)).toBeVisible();
    });

    // ────────────────────────────────────────────────────────────────────────
    // D4：面板 / 键盘 / 任务态 Pin 全隐；编辑态唯一例外
    // ────────────────────────────────────────────────────────────────────────
    test('D4 面板 expanded / 键盘态 / 任务层 Pin 全隐，编辑态只留 1 个', async ({ page }) => {
      const shell = await bootBedroom(page, tier);

      // ① 面板 expanded（无选中目标）→ 全隐。
      //    ≥768（md）的面板是固定侧栏、拖动把手 `md:hidden`，expanded 只在移动端成立：
      //    桌面档跳过这一步（D4 的「面板」子句由 360/390 两档覆盖），但仍断言抽屉把手不存在。
      const dragHandle = page.getByTestId('sheet-drag-handle');
      if (tier.viewport.width < 768) {
        await dragHandle.click();
        await expect
          .poll(async () => (await page.getByTestId('bottom-sheet').boundingBox())!.height, { timeout: 5_000 })
          .toBeGreaterThan(tier.viewport.height * 0.5);
        await shell.waitForViewportIdle();
        expect((await readPinLayer(page)).visible.length, 'expanded 后 Pin 必须全隐').toBe(0);
        await dragHandle.click();
        await shell.waitForViewportIdle();
        expect((await readPinLayer(page)).visible.length, '收回到 half 后 Pin 恢复').toBeGreaterThan(0);
      } else {
        await expect(dragHandle, '宽屏面板是固定侧栏，没有拖动把手').toBeHidden();
        expect((await readPinLayer(page)).visible.length, '宽屏默认面板态 Pin 仍在').toBeGreaterThan(0);
      }

      // ② 键盘态（B 组契约 `html[data-kb="open"]`）→ 全隐；键盘收起恢复
      await page.evaluate(() => document.documentElement.setAttribute('data-kb', 'open'));
      await expect.poll(async () => (await readPinLayer(page)).mode).toBe('hidden');
      expect((await readPinLayer(page)).visible.length, '键盘态 Pin 必须全隐').toBe(0);
      await page.evaluate(() => document.documentElement.removeAttribute('data-kb'));
      await expect.poll(async () => (await readPinLayer(page)).mode).toBe('all');
      expect((await readPinLayer(page)).visible.length).toBeGreaterThan(0);

      // ③ 任务层（搜索）→ 全隐
      await page.locator('[data-open-task="search"]').first().click();
      await expect(page.locator('[data-overlay-task="search"]')).toBeVisible();
      expect((await readPinLayer(page)).visible.length, '任务层打开时 Pin 必须全隐').toBe(0);
      await page.locator('[data-overlay-task="search"] [data-close-task]').first().click();
      await expect(page.locator('[data-overlay-task="search"]')).toHaveCount(0);

      // ④ 编辑态是唯一例外：`[data-pin][data-state=editing]` 恰 1 个
      const opened = await page.evaluate(() => {
        const hook = (window as unknown as { __stowTest?: { openTask: (kind: string) => void } }).__stowTest;
        if (!hook) return false;
        hook.openTask('itemEdit');
        return true;
      });
      expect(opened, '__stowTest 钩子缺失：必须在 vite dev 下跑').toBe(true);
      await expect(page.locator('[data-overlay-task="itemEdit"]')).toBeVisible();
      await expect(page.locator('[data-pin][data-state="editing"]')).toHaveCount(1);
      await expect(page.locator('[data-pin]:visible')).toHaveCount(1);
      await page.locator('[data-overlay-task="itemEdit"] [data-close-task]').first().click();
      await expect(page.locator('[data-overlay-task="itemEdit"]')).toHaveCount(0);
    });

    // ────────────────────────────────────────────────────────────────────────
    // D5：顶栏胶囊 ≤2 + 「更多」
    // ────────────────────────────────────────────────────────────────────────
    test('D5 顶栏胶囊 ≤2，超出收进「更多」', async ({ page }) => {
      const shell = await bootBedroom(page, tier);
      const capsules = page.locator('[data-top-capsule]');
      const visibleCapsules = async () =>
        (await capsules.evaluateAll((els) =>
          els.filter((el) => {
            const style = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0;
          }).length
        ));
      expect(await visibleCapsules(), `${tier.name} 常规态顶栏胶囊 >2`).toBeLessThanOrEqual(2);

      // focused 态会多出「返回区间大视野」这个第 3 个候选胶囊
      await page.locator('[data-pin]:visible').first().click();
      await shell.waitForViewportIdle();
      expect(await visibleCapsules(), `${tier.name} focused 态顶栏胶囊 >2`).toBeLessThanOrEqual(2);

      const moreBtn = page.getByTestId('top-more-btn');
      const moreVisible = await moreBtn.isVisible().catch(() => false);
      if (tier.viewport.width >= 640) {
        await expect(moreBtn, `${tier.name} focused 态应出现「更多」`).toBeVisible();
        await expect(moreBtn).toHaveAttribute('data-top-capsule-overflow-count', '1');
        await moreBtn.click();
        const panel = page.getByTestId('top-more-panel');
        await expect(panel).toBeVisible();
        const returnItem = page.getByTestId('top-more-item-return');
        await expect(returnItem).toBeVisible();
        const box = await returnItem.boundingBox();
        expect(box!.height, '「更多」面板项热区 ≥44').toBeGreaterThanOrEqual(43.5);
        await returnItem.click();
        await expect(panel).toBeHidden();
        await shell.waitForViewportIdle();
        // 返回大视野后 focused 态结束：候选胶囊回到 2 个，没有溢出
        await expect(moreBtn).toHaveCount(0);
      } else {
        // <sm 时第 3 个胶囊（返回大视野）本就不渲染（主入口在面板里），溢出容器也隐藏
        expect(moreVisible, `${tier.name} 不应出现「更多」`).toBe(false);
      }
    });

    // ────────────────────────────────────────────────────────────────────────
    // D6：长文本省略 + 展开入口（省略不吃点击区）
    // ────────────────────────────────────────────────────────────────────────
    test('D6 长文本省略 + 展开入口 + 省略不吃点击区', async ({ page }) => {
      await page.addInitScript((value) => {
        (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = value;
      }, tier.scale / 100);
      const longHousehold = '这是一个很长很长的屋企名字用于验证顶栏省略与展开入口';
      const { snapshot } = buildDSnapshot({ householdName: longHousehold, furnitures: LONG_NAME_FURNITURE });
      await bootDGroup(page, { snapshot, householdName: longHousehold });
      const shell = new SpaceShellPage(page);
      await shell.waitForViewportIdle();
      // 从面板家具卡进入 focused（真实交互）。这样不依赖相机初始取景是否把这件家具投进视口
      // （1080×2400 的窄舞台会裁掉边缘家具的 Pin）。
      await page
        .locator('[data-testid="bottom-sheet"] button', { hasText: '超长名字用于省略验证' })
        .first()
        .click();
      await shell.waitForViewportIdle();
      await waitPinLayoutSettled(page);

      // ① Pin 文本被省略（D6）且仍保留了完整名字（title / aria-label）
      const report = await readPinLayer(page);
      const pin = report.visible[0];
      expect(pin, '长名字 Pin 不可见').toBeTruthy();
      expect(pin.truncated, '长名字 Pin 必须标记 data-pin-truncated').toBe(true);
      await expect(page.locator(`[data-pin="${pin.id}"] [data-pin-label]`)).toHaveCSS('text-overflow', 'ellipsis');
      expect(pin.title, '省略后必须有完整文本入口（title）').toContain('超长名字的家具标签内容');

      // ② 省略不吃点击区：文字中心点命中的仍是这个 Pin
      const labelBox = await page.locator(`[data-pin="${pin.id}"] [data-pin-label]`).boundingBox();
      const hitInside = await page.evaluate(
        ({ x, y, id }) => document.elementFromPoint(x, y)?.closest(`[data-pin="${id}"]`) !== null,
        { x: labelBox!.x + labelBox!.width / 2, y: labelBox!.y + labelBox!.height / 2, id: pin.id }
      );
      expect(hitInside, 'Pin 文字中心命中的不是该 Pin（省略把点击区吃掉了）').toBe(true);

      // ③ 展开入口：点 Pin 会聚焦该家具，面板标题给出全名（省略的文本有地方看全）
      await page.locator(`[data-pin="${pin.id}"]`).click();
      await shell.waitForViewportIdle();
      await expect(
        page.locator('[data-testid="bottom-sheet"] h2', { hasText: '超长名字用于省略验证' })
      ).toBeVisible();

      // ④ 顶栏屋企名省略 → 菜单首行给全名（展开入口）
      const nameSpan = page.locator('[data-household-name]');
      const truncated = await nameSpan.evaluate((el) => el.scrollWidth - el.clientWidth > 1);
      if (truncated) {
        await page.getByTestId('household-switcher').click();
        const full = page.getByTestId('household-menu-current-name');
        await expect(full).toBeVisible();
        await expect(full).toHaveText(longHousehold);
        await page.getByTestId('household-switcher').click();
      } else {
        // 视口够宽时不需要省略（规则式，不按宽度枚举）；此时仍要求全名入口存在
        await page.getByTestId('household-switcher').click();
        await expect(page.getByTestId('household-menu-current-name')).toHaveText(longHousehold);
        await page.getByTestId('household-switcher').click();
      }
    });

    // ────────────────────────────────────────────────────────────────────────
    // D8：Pin 宽度上限 120/160/200（按视口档）+ 超长走省略
    // ────────────────────────────────────────────────────────────────────────
    test('D8 Pin 宽度上限按视口档收口，超长只省略不撑宽', async ({ page }) => {
      await page.addInitScript((value) => {
        (window as unknown as { __STOWNEST_FONT_SCALE__?: number }).__STOWNEST_FONT_SCALE__ = value;
      }, tier.scale / 100);
      const { snapshot } = buildDSnapshot({ furnitures: LONG_NAME_FURNITURE });
      await bootDGroup(page, { snapshot });
      const shell = new SpaceShellPage(page);
      await shell.waitForViewportIdle();
      // 同 D6：用面板家具卡进入 focused，保证目标 Pin 一定在视口内
      await page
        .locator('[data-testid="bottom-sheet"] button', { hasText: '超长名字用于省略验证' })
        .first()
        .click();
      await shell.waitForViewportIdle();
      await waitPinLayoutSettled(page);

      const report = await readPinLayer(page);
      expect(report.maxWidth, `${tier.name} Pin 宽度档应为 ${tier.pinMaxWidth}`).toBe(tier.pinMaxWidth);
      const pin = report.visible[0];
      expect(pin).toBeTruthy();
      expect(pin.width, `${tier.name} Pin 实测宽度 ${pin.width} > 上限 ${tier.pinMaxWidth}`).toBeLessThanOrEqual(
        tier.pinMaxWidth + 0.5
      );
      expect(pin.truncated, '超长文本必须走省略（否则会撑破宽度上限）').toBe(true);
      // 宽度上限来自 token（不是组件里硬编码 px）：计算样式必须等于 token 值
      const maxWidthCss = await page
        .locator(`[data-pin="${pin.id}"]`)
        .evaluate((el) => getComputedStyle(el).maxWidth);
      expect(maxWidthCss).toBe(`${tier.pinMaxWidth}px`);
    });

    // ────────────────────────────────────────────────────────────────────────
    // D7：状态条与 canvas 不相交 + 同屏 ≤2 条
    // ────────────────────────────────────────────────────────────────────────
    test('D7 状态条不压 canvas，同屏 ≤2 条（断网 + 只读双行）', async ({ page }) => {
      // 断网注入（`?state=offline`）+ VIEWER 只读 ⇒ 两条状态同时成立（D7 的上限用例）
      await bootBedroom(page, tier, { query: 'state=offline', role: 'VIEWER' });
      const rows = page.locator('[data-status-row]');
      await expect.poll(async () => rows.count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
      const rowCount = await rows.count();
      expect(rowCount, `${tier.name} 同屏状态条 ${rowCount} 条 > 2`).toBeLessThanOrEqual(2);

      const ids = await rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-status-row-id')));
      expect(ids).toContain('connection');
      expect(ids).toContain('viewer');
      // 断网行的选择器契约不变（#21 剧本沿用）
      await expect(page.locator('[data-status-strip] [data-testid="offline-banner"][data-state="offline"]')).toBeVisible();

      const strip = await page.locator('[data-status-strip]').boundingBox();
      const scene = await page.locator('[data-scene-viewport]').boundingBox();
      expect(strip!.y + strip!.height, `状态条底 ${strip!.y + strip!.height} 压到 canvas 顶 ${scene!.y}`).toBeLessThanOrEqual(
        scene!.y + 0.5
      );
      // 状态条在文档流里（static/relative），不是 absolute 叠在 canvas 上（A5 口径）
      const position = await page.locator('[data-status-strip]').evaluate((el) => getComputedStyle(el).position);
      expect(['static', 'relative']).toContain(position);
      // 两条行高合计 = 2 × --status-strip-h + gap（不是把两行压成一行）
      const stripHeight = await page.locator('[data-status-strip]').evaluate((el) => el.getBoundingClientRect().height);
      expect(stripHeight).toBeGreaterThanOrEqual(72);
    });

    // ────────────────────────────────────────────────────────────────────────
    // D9：字号下限（无 <11px / 无半像素字号）
    // ────────────────────────────────────────────────────────────────────────
    test('D9 字号无 <11px、无半像素、无任意 text-[Npx]', async ({ page }) => {
      const shell = await bootBedroom(page, tier);
      const overview = await collectFontViolations(page);
      expect(overview, `${tier.name} overview 字号违规：${JSON.stringify(overview)}`).toEqual([]);

      // 任务层 / 面板 / Pin 溢出面板三种文本都扫一遍（避免只在首屏干净）
      await page.locator('[data-pin]:visible').first().click();
      await shell.waitForViewportIdle();
      const focused = await collectFontViolations(page);
      expect(focused, `${tier.name} focused 字号违规：${JSON.stringify(focused)}`).toEqual([]);

      const chip = page.getByTestId('pin-overflow-chip');
      if (await chip.isVisible().catch(() => false)) {
        await chip.click();
        await expect(page.getByTestId('pin-overflow-panel')).toBeVisible();
        const overflow = await collectFontViolations(page);
        expect(overflow, `${tier.name} +N 面板字号违规：${JSON.stringify(overflow)}`).toEqual([]);
      }
    });
  });
}

/**
 * D2 跨档守卫（协调者 12:57Z 要求）：放宽 1080 档到 ≥1 候选，必须配一条「放宽没有变成空洞」的守卫。
 *
 * 断言三件事：
 *  1. 四档 D2 用例都真的跑过（少一项 = 没跑全量，不能算绿）；
 *  2. 每一档都达到该档下限，且**除 1080×2400 外每档都 ≥2**（1080 的 1 个候选由上面那条几何断言解释）；
 *  3. 至少有一档 ≥2 个候选——一旦某次改动让所有档都只剩 1 个，D2 的顺序/稳定性断言就实际失效，
 *     这条会直接 fail，而不是静默通过。
 */
test.describe('D 组跨档守卫（D2 候选数）', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  test.describe.configure({ timeout: 30_000 });

  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'android-standard', '跨档守卫固定跑在 android-standard project');
  });

  test('D2 跨档守卫：除 1080×2400 外每档 ≥2 个候选，且至少一档 ≥2', async () => {
    expect(
      [...d2CandidateCounts.keys()].sort(),
      'D2 各档用例没有全部执行（请勿用 --grep 只跑单档来判定这条守卫）'
    ).toEqual(D_TIERS.map((tier) => tier.name).sort());

    for (const tier of D_TIERS) {
      const count = d2CandidateCounts.get(tier.name) ?? 0;
      expect(count, `${tier.name} 候选 Pin ${count} 个 < 该档下限 ${tier.minCandidates}`).toBeGreaterThanOrEqual(
        tier.minCandidates
      );
      if (tier.name === '1080x2400@100') continue;
      expect(count, `${tier.name} 候选 Pin 只有 ${count} 个：相机裁剪过多，用户看不到标签（真问题，不是放宽对象）`).toBeGreaterThanOrEqual(2);
    }

    const provingTiers = D_TIERS.filter((tier) => (d2CandidateCounts.get(tier.name) ?? 0) >= 2).map((tier) => tier.name);
    expect(
      provingTiers.length,
      `没有任何一档有 ≥2 个候选 Pin（实测 ${JSON.stringify(Object.fromEntries(d2CandidateCounts))}）：D2 顺序与稳定排序断言实际失效`
    ).toBeGreaterThanOrEqual(1);
    console.log(
      `[D2-cross-tier] candidates=${JSON.stringify(Object.fromEntries(d2CandidateCounts))} proving=${provingTiers.join(',')}`
    );
  });
});

/**
 * 交叉确认（PR #56 启动页生命周期 × D 组的「字体就绪后再判 compact」）与 a11y 补项。
 *
 * 这些用例放在 D 组 spec 里，是因为它们守的是**本次改动**引入/修复的两处时序：
 *  1. `data-brand-compact` 只在启动页已从 DOM 移除之后才被读取/重算（顺序方向）；
 *  2. `document.fonts.ready` 的重算只是挂一个 `then`，**不阻塞**渲染，字体事件永不来也不会把
 *     启动页或 `authBooting` 的 15s 上限绕过去（反方向）；
 *  3. `prefers-reduced-motion: reduce` 下启动页两条 infinite 动画停转，但文字等待提示仍在。
 */

async function readBrandState(page: Page): Promise<{
  compact: string | null;
  splashCount: number;
  brandVisible: boolean | null;
  overflowWhenRendered: number | null;
}> {
  return page.evaluate(() => {
    const row = document.querySelector<HTMLElement>('[data-testid="top-bar-row"]');
    const left = row?.querySelector<HTMLElement>('[data-top-bar-left]');
    let overflowWhenRendered: number | null = null;
    if (row && left) {
      row.dataset.brandMeasure = 'true';
      // 读一次强制布局（同一任务内完成，不进入绘制帧）
      overflowWhenRendered = left.scrollWidth - left.clientWidth;
      delete row.dataset.brandMeasure;
    }
    const label = document.querySelector<HTMLElement>('[data-testid="brand-label"]');
    return {
      compact: row?.dataset.brandCompact ?? null,
      splashCount: document.querySelectorAll('[data-splash]').length,
      brandVisible: label ? getComputedStyle(label).display !== 'none' : null,
      overflowWhenRendered
    };
  });
}

/** 等字体就绪 + 两帧（品牌重判走 `document.fonts.ready.then` + rAF） */
async function waitFontsAndFrames(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts?.ready) await fonts.ready.catch(() => undefined);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

/**
 * D7 × 05（扫描弹窗）的命中测试：状态条不得压住弹窗**内容**。
 *
 * 扫描弹窗是全屏 task 层（z-task 60 > z-chrome 20），PO 口径里属于「沉浸式全屏」例外：
 * 状态条仍在文档流里（它下面的 3D 视口让位），但会被弹窗的遮罩盖住，无法被命中；
 * 必须证明的是「状态条不与弹窗**内容卡片**重叠」——命中状态条中心点时命中的是弹窗遮罩，
 * 而不是弹窗内容；且状态条矩形与内容卡片矩形零相交。
 */
test.describe('D7 × 05：状态条不与扫描弹窗内容重叠（命中测试）', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  test.describe.configure({ timeout: 120_000 });

  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'android-standard', '该用例固定跑在 android-standard project');
  });

  test('demo 态打开扫描弹窗：状态条与弹窗内容零相交，命中中心点是遮罩不是内容', async ({ page }) => {
    // demo 模式（health 不可达 → 进入演示模式）才有「离线预览」状态行
    await page.route('**/api/v1/health', (route) => route.abort('failed'));
    const shell = new SpaceShellPage(page);
    await page.goto('/');
    await page.waitForTimeout(1200);
    const enter = page.locator('[data-testid="splash-enter-btn"]');
    if (await enter.isVisible().catch(() => false)) await enter.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const demo = page.getByTestId('enter-demo-mode-btn');
    if (await demo.isVisible().catch(() => false)) await demo.click();
    await expect(page.locator('[data-scene-viewport]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-status-row]')).toHaveCount(1);
    await page.getByTestId('tab-add-btn').click();
    await expect(page.locator('[data-overlay-task="scan"]')).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(600);

    const readout = await page.evaluate(() => {
      const rect = (el: Element | null) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height, bottom: b.bottom };
      };
      const strip = document.querySelector('[data-status-row]');
      const modal = document.querySelector('[data-overlay-task="scan"]');
      // 弹窗内容卡片 = overlay 里第一个带白底的子节点（不是遮罩本身）
      const card = modal?.querySelector<HTMLElement>('.bg-white');
      const stripRect = rect(strip);
      const point = stripRect ? { x: stripRect.x + stripRect.w / 2, y: stripRect.y + stripRect.h / 2 } : null;
      const hit = point ? document.elementFromPoint(point.x, point.y) : null;
      return {
        strip: stripRect,
        card: rect(card ?? null),
        modal: rect(modal),
        hitInStrip: hit ? hit.closest('[data-status-strip]') !== null : false,
        hitInModal: hit ? hit.closest('[data-overlay-task]') !== null : false,
        hitInCard: hit && card ? card.contains(hit) : false,
        hitClass: hit ? String((hit as HTMLElement).className).slice(0, 60) : null
      };
    });

    expect(readout.strip, '状态条必须存在').not.toBeNull();
    expect(readout.card, '弹窗内容卡片必须存在').not.toBeNull();
    // 零相交：状态条底边必须在内容卡片顶边之上
    expect(readout.strip!.bottom, `状态条底 ${readout.strip!.bottom} 与弹窗内容顶 ${readout.card!.y} 相交`).toBeLessThanOrEqual(
      readout.card!.y + 0.5
    );
    // 命中测试：状态条中心被弹窗遮罩接住，但不在弹窗内容里（全屏 task 层是 PO 口径的例外）
    expect(readout.hitInModal, '全屏扫描弹窗应覆盖状态条区域（#z-task 60 > #z-chrome 20）').toBe(true);
    expect(readout.hitInCard, '状态条中心点不得落在弹窗内容卡片里').toBe(false);
    expect(readout.hitInStrip, '状态条在弹窗下方不可命中（沉浸式全屏例外）').toBe(false);
    // 关掉弹窗后状态条仍在那里（没有把状态条随弹窗一起收掉）
    await page.locator('[data-overlay-task="scan"] [data-close-task]').first().click();
    await expect(page.locator('[data-overlay-task="scan"]')).toHaveCount(0);
    await expect(page.locator('[data-status-row]')).toHaveCount(1);
    await shell.waitForViewportIdle();
  });
});

test.describe('D 组交叉确认：启动页生命周期 × 品牌 compact 判定', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  test.describe.configure({ timeout: 120_000 });

  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'android-standard', '交叉确认固定跑在 android-standard project');
  });

  test('正常网络：读 compact 时 [data-splash] 必须为 0，且字体就绪前后判定一致', async ({ page }) => {
    const { snapshot } = buildDSnapshot({ furnitures: BEDROOM_FURNITURES });
    await bootDGroup(page, { snapshot });
    const shell = new SpaceShellPage(page);
    await shell.waitForViewportIdle();

    const beforeFonts = await readBrandState(page);
    expect(beforeFonts.splashCount, '读 compact 时启动页必须已从 DOM 移除（#56 的 authBooting 驱动）').toBe(0);

    await waitFontsAndFrames(page);
    const afterFonts = await readBrandState(page);
    expect(afterFonts.splashCount, '字体就绪后启动页仍应为 0').toBe(0);
    expect(afterFonts.compact, '字体就绪后 compact 判定不得翻转（首帧决定必须可被字体就绪重算收敛到同一值）').toBe(
      beforeFonts.compact
    );
    // 判定与「规则式」判据一致：渲染出来放得下（overflow ≤ 1px）就不该 compact
    if (afterFonts.overflowWhenRendered !== null) {
      const shouldCompact = afterFonts.overflowWhenRendered > 1;
      expect(afterFonts.compact === 'true', `overflow=${afterFonts.overflowWhenRendered} 与 compact=${afterFonts.compact} 不一致`).toBe(
        shouldCompact
      );
    }
  });

  test('慢网 >3s：启动页移除仍先于 compact 判定，判定稳定不翻转', async ({ page }) => {
    const { snapshot } = buildDSnapshot({ furnitures: BEDROOM_FURNITURES });
    const bootStartedAt = Date.now();
    // 所有 mock 接口统一 +3.5s（>3s 档），覆盖「启动页停留更久」的时序
    await bootDGroup(page, { snapshot, delayMs: 3500 });
    const shell = new SpaceShellPage(page);
    await shell.waitForViewportIdle();
    const bootMs = Date.now() - bootStartedAt;

    const first = await readBrandState(page);
    expect(first.splashCount, '慢网下启动页移除仍必须早于 compact 判定').toBe(0);
    await waitFontsAndFrames(page);
    const second = await readBrandState(page);
    expect(second.compact, '慢网下字体就绪后 compact 仍不得翻转').toBe(first.compact);
    // 慢网档的可核验读数（报告里引用；>3s 是档位定义，不是断言阈值）
    expect(bootMs, '慢网档应确实慢于 3s（否则这条不算慢网证据）').toBeGreaterThan(3_000);
  });

  test('反方向：document.fonts.ready 永不来时，启动页仍移除、不绕过 15s 上限', async ({ page }) => {
    // 让字体就绪事件永远不来：只覆盖 `document.fonts.ready`，不碰 FontFaceSet 其它能力
    await page.addInitScript(() => {
      const stuck = new Promise<never>(() => {});
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        get: () => ({ ready: stuck })
      });
    });
    const { snapshot } = buildDSnapshot({ furnitures: BEDROOM_FURNITURES });
    const startedAt = Date.now();
    await bootDGroup(page, { snapshot });
    const shell = new SpaceShellPage(page);
    await shell.waitForViewportIdle();
    const elapsed = Date.now() - startedAt;

    const state = await readBrandState(page);
    expect(state.splashCount, '字体事件缺失时启动页仍必须已被移除（不能把 authBooting 挂住）').toBe(0);
    // 判定可以保留首帧结论（不重算），但必须有确定值/缺省，不能抛错或空转
    expect([null, 'true']).toContain(state.compact);
    expect(typeof state.brandVisible).toBe('boolean');
    expect(elapsed, '不等待字体：整个启动过程仍应在 15s deadline 内完成并渲染主壳').toBeLessThan(15_000);
  });
});

test.describe('D 组 a11y：prefers-reduced-motion 下启动页动画停转但等待提示仍在', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce'
  });
  test.describe.configure({ timeout: 120_000 });

  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'android-standard', 'a11y reduce 用例固定跑在 android-standard project');
  });

  test('reduce 档：不定态条与旋转弧 animation=none，文字提示仍在，判定结束即移除启动页', async ({ page }) => {
    // 挂住 /health 让启动页停在「判定中」窗口，量 reduce 下的样式
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/health', async (route) => {
      await gate;
      await route.abort('failed');
    });
    const shell = new SpaceShellPage(page);
    await page.goto('/');
    await expect(page.locator('[data-splash]')).toBeVisible();
    await expect(page.locator('[data-testid="splash-caption"]')).toContainText('正在连接服务端');

    const styles = await page.evaluate(() => {
      const indeterminate = document.querySelector<HTMLElement>('.splash-progress-indeterminate');
      const spinner = document.querySelector<HTMLElement>('.splash-spinner');
      const track = document.querySelector<HTMLElement>('[data-testid="splash-progress"]');
      const cs = (el: HTMLElement | null) => (el ? getComputedStyle(el) : null);
      return {
        indeterminateAnimation: cs(indeterminate)?.animationName ?? null,
        spinnerAnimation: cs(spinner)?.animationName ?? null,
        indeterminateDisplay: cs(indeterminate)?.display ?? null,
        indeterminateWidth: indeterminate ? indeterminate.getBoundingClientRect().width : 0,
        trackWidth: track ? track.getBoundingClientRect().width : 0,
        reduceMatched: window.matchMedia('(prefers-reduced-motion: reduce)').matches
      };
    });
    expect(styles.reduceMatched, 'Chromium 必须真的开启了 reduce（否则这条是假绿）').toBe(true);
    expect(styles.indeterminateAnimation, 'reduce 下不定态条必须 animation:none').toBe('none');
    expect(styles.spinnerAnimation, 'reduce 下旋转弧必须 animation:none').toBe('none');
    expect(styles.indeterminateDisplay, '静止时不能 display:none（要保留可见的 40% 条）').not.toBe('none');
    expect(styles.indeterminateWidth / styles.trackWidth, '静止时保持原 40% 宽度').toBeCloseTo(0.4, 1);
    await expect(page.locator('[data-testid="splash-caption"]')).toBeVisible();
    await expect(page.locator('[data-testid="splash-caption"]')).toHaveText('正在连接服务端…');

    // 判定给出结论 → 启动页整棵子树移除（reduce 不会把启动页留住）
    release();
    await expect(page.locator('[data-splash]')).toHaveCount(0, { timeout: 15_000 });
    await expect(shell.bootErrorPanel).toBeVisible();
  });
});
