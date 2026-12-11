import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import type { BottomSheetPage } from '../pages/BottomSheetPage';
import {
  LAYERS,
  REQUIRED_PAIRS,
  allOrderedPairs,
  bootSignedInShell,
  closeCurrentTask,
  opacityOf,
  overlapArea,
  openTaskViaHook,
  rectOf,
  switchTab,
  visibleTasks,
  waitTwoFrames,
  type TaskLayer
} from '../support/overlayHarness';

/**
 * issue #41 §A / item:64 —— 浮层互斥（A 组）端侧验收。
 *
 * 口径（派发单硬要求，不是 15 对）：
 *  - **30 个有序组合** `6×5`：A→B 与 B→A 是两条不同路径（关闭顺序 / 焦点回落 / snap 目标不同）；
 *  - **6 个重入**：同一层重复打开不得叠第二层；
 *  - 断言顺序固定：**先断旧层消失，再断新层出现**（反了会假绿）；
 *  - 一律 `:visible`；除 A4 的反向验证外不使用 `force`；opacity 用 `parseFloat` 比较。
 *
 * 本文件固定在 `android-standard` project 上跑、视口显式 411×914、字号档 130%，
 * 其余 project 直接 skip（矩阵抽跑见 `09b-overlay-matrix.spec.ts`）。
 */
test.use({ viewport: { width: 411, height: 914 } });
test.describe.configure({ timeout: 90_000 });

test.beforeEach(({}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'android-standard',
    'A 组浮层互斥矩阵固定在 android-standard project 上跑（视口与字号档由 test.use 显式给出）'
  );
});

/** 截图落盘目录（报告里直接引用这些路径） */
const SCREEN_DIR = path.resolve(process.cwd(), '../../docs/qa/artifacts/20261212-a-group-overlay/screens');

test.beforeEach(async ({ page }) => {
  // 字号档标记：A 组只保证层级/结构，字号 token 生效属于 C 组；这里显式标注 130% 便于审计矩阵
  await page.addInitScript(() => {
    document.documentElement.dataset.fsScale = '130';
  });
});

// ────────────────────────────────────────────────────────────────────────────
// A1：任务层全局单例 —— 30 个有序组合
// ────────────────────────────────────────────────────────────────────────────
test.describe('A1 任务层全局单例（30 个有序组合）', () => {
  for (const [first, second] of allOrderedPairs()) {
    test(`${first} → ${second}：旧层同帧消失，新层唯一`, async ({ page }) => {
      await bootSignedInShell(page);

      await openTaskViaHook(page, first);
      await expect(page.locator(`[data-overlay-task="${first}"]`)).toBeVisible();
      await expect(visibleTasks(page)).toHaveCount(1);

      await openTaskViaHook(page, second);

      // 顺序硬要求：先断旧层消失，再断新层出现
      await expect(page.locator(`[data-overlay-task="${first}"]`)).toHaveCount(0);
      await expect(page.locator(`[data-overlay-task="${second}"]`)).toBeVisible();
      await expect(visibleTasks(page)).toHaveCount(1);

      // 同帧：替换后连续两帧都不允许短暂出现两层
      for (let i = 0; i < 2; i += 1) {
        await waitTwoFrames(page);
        expect(await visibleTasks(page).count()).toBeLessThanOrEqual(1);
      }

      // A2/A3 的伴随断言：只要有一层开着，顶栏就必须降级
      const topBar = page.locator('[data-testid="top-bar"]');
      await expect(topBar).toHaveCSS('pointer-events', 'none');
      expect(await opacityOf(topBar)).toBeLessThanOrEqual(0.45);
    });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// A1′：6 个重入
// ────────────────────────────────────────────────────────────────────────────
test.describe('A1′ 重复打开同一层（6 个重入）', () => {
  for (const kind of LAYERS) {
    test(`重复打开 ${kind} 不叠两层`, async ({ page }) => {
      await bootSignedInShell(page);
      await openTaskViaHook(page, kind);
      await expect(page.locator(`[data-overlay-task="${kind}"]`)).toBeVisible();

      await openTaskViaHook(page, kind);
      await expect(page.locator(`[data-overlay-task="${kind}"]`)).toHaveCount(1);
      await expect(visibleTasks(page)).toHaveCount(1);
    });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// A2 / A3：次层降级与恢复
// ────────────────────────────────────────────────────────────────────────────
test.describe('A2/A3 顶栏与楼层导航的降级/恢复', () => {
  test('打开物品编辑：顶栏 opacity ≤ .45 + pointer-events:none，导航不可见；关闭后全部恢复', async ({
    page
  }) => {
    const { sheet } = await bootSignedInShell(page);
    const topBar = page.locator('[data-testid="top-bar"]');
    const nav = page.locator('[data-testid="floor-nav"]');

    await expect(topBar).toHaveCSS('pointer-events', 'auto');
    expect(await opacityOf(topBar)).toBe(1);
    await expect(nav).toBeVisible();

    await switchTab(sheet, 'inventory');
    await page.locator('[data-open-task="itemEdit"]').first().click();
    await expect(page.locator('[data-overlay-task="itemEdit"]')).toBeVisible();

    await expect(topBar).toHaveCSS('pointer-events', 'none');
    expect(await opacityOf(topBar)).toBeLessThanOrEqual(0.45);
    await expect(nav).toBeHidden();
    // 被降级的顶栏不可聚焦：aria-hidden 同步
    await expect(topBar).toHaveAttribute('aria-hidden', 'true');

    await closeCurrentTask(page);
    await expect(page.locator('[data-overlay-task="itemEdit"]')).toHaveCount(0);
    await expect(topBar).toHaveCSS('pointer-events', 'auto');
    expect(await opacityOf(topBar)).toBe(1);
    await expect(nav).toBeVisible();
    await expect(topBar).not.toHaveAttribute('aria-hidden', 'true');
  });

  test('Escape 也能退出任务层（[data-close-task] 之外的第二条路径）', async ({ page }) => {
    const { sheet } = await bootSignedInShell(page);
    await sheet.tab('space').click();
    await page.locator('[data-open-task="scan"]').click();
    await expect(page.locator('[data-overlay-task="scan"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-overlay-task="scan"]')).toHaveCount(0);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// A4：气泡不得浮在任务层上
// ────────────────────────────────────────────────────────────────────────────
test.describe('A4 锚定气泡与任务层互斥', () => {
  test('气泡先开 → 开 task 必须关气泡；task 打开期间点气泡入口不弹', async ({ page }) => {
    await bootSignedInShell(page);
    const switcher = page.locator('[data-testid="household-switcher"]');

    await switcher.click();
    await expect(page.locator('[data-popover]')).toBeVisible();

    await openTaskViaHook(page, 'search');
    await expect(page.locator('[data-popover]')).toHaveCount(0);
    await expect(visibleTasks(page)).toHaveCount(1);

    // 反向验证：顶栏已被降级，正常点击会被拦；这里 force 触发 handler 证明「即便点进去也不弹」
    await switcher.click({ force: true });
    await expect(page.locator('[data-popover]')).toHaveCount(0);
    await expect(page.locator('[data-overlay-task="search"]')).toBeVisible();
  });
});

// ────────────────────────────────────────────────────────────────────────────
// A5：状态条在文档流，不压 canvas / 列表
// ────────────────────────────────────────────────────────────────────────────
test.describe('A5 状态条（StatusStrip）在文档流', () => {
  test('?state=offline 注入生效：状态条与 canvas、储物面板矩形零相交', async ({ page }) => {
    await bootSignedInShell(page, '?state=offline');

    const strip = page.locator('[data-status-strip]');
    const banner = page.locator('[data-status-strip] [data-testid="offline-banner"]');
    await expect(strip).toBeVisible();
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute('data-state', 'offline');
    await expect(banner).toContainText('当前离线');

    // 文档流判据：不能是 absolute / fixed
    const position = await strip.evaluate((el) => getComputedStyle(el as HTMLElement).position);
    expect(['static', 'relative']).toContain(position);

    // 矩形判据：与 3D 视口、储物面板都不相交
    expect(overlapArea(await rectOf(strip), await rectOf(page.locator('[data-scene-viewport]')))).toBe(0);
    expect(overlapArea(await rectOf(strip), await rectOf(page.locator('[data-testid="bottom-sheet"]')))).toBe(0);

    // 状态条位于顶栏之下：y 坐标单调（顶栏底边 ≤ 状态条顶边）
    const topBar = await rectOf(page.locator('[data-testid="top-bar"]'));
    const stripBox = await rectOf(strip);
    expect(stripBox.y).toBeGreaterThanOrEqual(topBar.y + topBar.height - 1);

    await page.screenshot({ path: path.join(SCREEN_DIR, '411x914-fs130-07-state-strip-offline.png') });
  });
});

// ────────────────────────────────────────────────────────────────────────────
// A6：面板内二级页不新增 z 层
// ────────────────────────────────────────────────────────────────────────────
test.describe('A6 面板内二级页（push）不新增浮层', () => {
  test('家庭管理 → 邀请码管理：全程只有 1 个 [data-overlay-task]，返回箭头可逐层退回', async ({ page }) => {
    const { sheet } = await bootSignedInShell(page);
    await switchTab(sheet, 'family');
    await page.locator('[data-open-task="household"]').click();
    await expect(page.locator('[data-overlay-task="household"]')).toBeVisible();
    expect(await visibleTasks(page).count()).toBe(1);

    await page.locator('[data-overlay-task="household"] [data-page-push]').first().click();
    await expect(page.locator('[data-overlay-task="household"] [data-page="invites"]')).toBeVisible();
    // 仍是同一层：没有第二个 [data-overlay-task]，z 栈没变
    expect(await visibleTasks(page).count()).toBe(1);
    expect(await page.locator('[data-overlay-task]').count()).toBe(1);

    await page.locator('[data-overlay-task="household"] [data-page-back]').first().click();
    await expect(page.locator('[data-overlay-task="household"] [data-page="invites"]')).toHaveCount(0);
    await expect(page.locator('[data-overlay-task="household"]')).toBeVisible();
    expect(await visibleTasks(page).count()).toBe(1);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// A8：编辑态 Pin 单例 + outline ≥ 2px
// ────────────────────────────────────────────────────────────────────────────
test.describe('A8 物品编辑时只保留被编辑那一件 Pin', () => {
  test('编辑卡片打开：editing Pin 恰 1 个、outline ≥ 2px，其余 Pin 不可见', async ({ page }) => {
    const { shell, sheet } = await bootSignedInShell(page);
    await shell.waitForViewportIdle();
    const pinsBefore = await page.locator('[data-pin]:visible').count();
    expect(pinsBefore, '前置条件：常规态至少要有 1 个可见 Pin，否则本用例无意义').toBeGreaterThanOrEqual(1);

    await switchTab(sheet, 'inventory');
    await page.locator('[data-open-task="itemEdit"]').first().click();
    await expect(page.locator('[data-overlay-task="itemEdit"]')).toBeVisible();

    const editing = page.locator('[data-pin][data-state="editing"]');
    await expect(editing).toHaveCount(1);
    await expect(page.locator('[data-pin]:visible')).toHaveCount(1);

    const outlineWidth = await editing.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el as HTMLElement).outlineWidth)
    );
    expect(outlineWidth).toBeGreaterThanOrEqual(2);

    // 编辑态 Pin 不可点（只做定位锚点）
    await expect(editing).toHaveCSS('pointer-events', 'none');
  });
});

// ────────────────────────────────────────────────────────────────────────────
// A9：空间编辑例外（Pin 保留 .25 且不可点）
// ────────────────────────────────────────────────────────────────────────────
test.describe('A9 空间编辑的 Pin 例外层', () => {
  test('空间编辑打开：Pin 保留但 opacity ≤ .3、pointer-events:none；退出恢复', async ({ page }) => {
    const { shell } = await bootSignedInShell(page);
    await shell.waitForViewportIdle();
    const pin = page.locator('[data-pin]').first();
    await expect(pin).toBeVisible();
    expect(await opacityOf(pin)).toBe(1);

    await page.locator('[data-testid="alert-toggle-btn"]').click();
    await page.locator('[data-open-task="spaceEdit"]').click();
    await expect(page.locator('[data-overlay-task="spaceEdit"]')).toBeVisible();

    await expect(pin).toBeVisible();
    // Pin 有 200ms opacity 过渡：用 poll 等到过渡结束，而不是读过渡初值（骨架坑 5 的同类问题）
    await expect.poll(() => opacityOf(pin), { timeout: 5000 }).toBeLessThanOrEqual(0.3);
    await expect(pin).toHaveCSS('pointer-events', 'none');

    await closeCurrentTask(page);
    await expect(page.locator('[data-overlay-task="spaceEdit"]')).toHaveCount(0);
    await expect.poll(() => opacityOf(pin), { timeout: 5000 }).toBe(1);
    await expect(pin).toHaveCSS('pointer-events', 'auto');
  });
});

// ────────────────────────────────────────────────────────────────────────────
// 入口契约（红线 1）：6 个 data-open-task 真实入口逐条验证
// ────────────────────────────────────────────────────────────────────────────
test.describe('入口契约：6 个 data-open-task 真实路径', () => {
  const expectations: Array<{
    kind: TaskLayer;
    prepare: (sheet: BottomSheetPage, page: Page) => Promise<void>;
  }> = [
    { kind: 'search', prepare: async () => {} },
    { kind: 'scan', prepare: async () => {} },
    {
      kind: 'household',
      prepare: async (sheet) => {
        await switchTab(sheet, 'family');
      }
    },
    {
      kind: 'bulkImport',
      prepare: async (sheet) => {
        await switchTab(sheet, 'inventory');
      }
    },
    {
      kind: 'itemEdit',
      prepare: async (sheet) => {
        await switchTab(sheet, 'inventory');
      }
    },
    {
      kind: 'spaceEdit',
      prepare: async (_sheet, page) => {
        await page.locator('[data-testid="alert-toggle-btn"]').click();
      }
    }
  ];

  for (const { kind, prepare } of expectations) {
    test(`[data-open-task="${kind}"] 能打开 [data-overlay-task="${kind}"]`, async ({ page }) => {
      const { sheet } = await bootSignedInShell(page);
      await prepare(sheet, page);

      const entry = page.locator(`[data-open-task="${kind}"]`).first();
      await expect(entry, `缺少真实入口 [data-open-task="${kind}"]`).toBeVisible();
      await entry.click();

      await expect(page.locator(`[data-overlay-task="${kind}"]`)).toBeVisible();
      expect(await visibleTasks(page).count()).toBe(1);
      // 每层都必须有显式关闭入口（没有它 A3 只能按 Escape，恢复断言会抖）
      await expect(page.locator(`[data-overlay-task="${kind}"] [data-close-task]`).first()).toBeVisible();
    });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// 截图：411×914@130% 六态各 1 张 + 组合 2 张
// ────────────────────────────────────────────────────────────────────────────
test.describe('截图证据（411×914 @130%）', () => {
  test('六个任务层各 1 张 + 组合 2 张', async ({ page }) => {
    const { shell, sheet } = await bootSignedInShell(page);
    // 截图前等 3D 视口真正静止：否则第一张可能在首帧渲染前拍下（空网格）
    await shell.waitForViewportIdle();

    const shot = async (name: string) => {
      await page.screenshot({ path: path.join(SCREEN_DIR, name) });
    };

    const openReal = async (kind: TaskLayer) => {
      if (kind === 'search' || kind === 'scan') {
        await sheet.tab('space').click();
      } else if (kind === 'household') {
        await switchTab(sheet, 'family');
      } else if (kind === 'bulkImport' || kind === 'itemEdit') {
        await switchTab(sheet, 'inventory');
      } else {
        await sheet.tab('space').click();
        await page.locator('[data-testid="alert-toggle-btn"]').click();
      }
      await page.locator(`[data-open-task="${kind}"]`).first().click();
      await expect(page.locator(`[data-overlay-task="${kind}"]`)).toBeVisible();
    };

    const order: Array<[TaskLayer, string]> = [
      ['search', '411x914-fs130-01-search.png'],
      ['itemEdit', '411x914-fs130-02-item-edit.png'],
      ['bulkImport', '411x914-fs130-03-bulk-import.png'],
      ['household', '411x914-fs130-04-household.png'],
      ['scan', '411x914-fs130-05-scan.png'],
      ['spaceEdit', '411x914-fs130-06-space-edit.png']
    ];

    for (const [kind, file] of order) {
      await openReal(kind);
      await shot(file);
      await closeCurrentTask(page);
    }

    // 组合 1：搜索 → 物品编辑（真实路径：先开搜索，再用钩子切到编辑，验证旧层同帧消失）
    await openReal('search');
    await openTaskViaHook(page, 'itemEdit');
    await expect(page.locator('[data-overlay-task="search"]')).toHaveCount(0);
    await expect(page.locator('[data-overlay-task="itemEdit"]')).toBeVisible();
    await shot('411x914-fs130-08-combo-search-to-itemEdit.png');
    await closeCurrentTask(page);

    // 组合 2：家庭管理 → 邀请码二级页（同一 z 栈内换内容）
    await openReal('household');
    await page.locator('[data-overlay-task="household"] [data-page-push]').first().click();
    await expect(page.locator('[data-overlay-task="household"] [data-page="invites"]')).toBeVisible();
    await shot('411x914-fs130-09-combo-household-invites-push.png');
  });
});
