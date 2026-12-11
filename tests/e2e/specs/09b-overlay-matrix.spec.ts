import { expect, test } from '@playwright/test';
import {
  bootSignedInShell,
  openTaskViaHook,
  sampledPairs,
  visibleTasks,
  waitTwoFrames,
  type TaskLayer
} from '../support/overlayHarness';

/**
 * A 组浮层互斥 —— 非基准视口/字号档的**抽跑**矩阵（派发单要求「其余视口抽 1/3」）。
 *
 * 基准（411×914 @130%）的**全量 30+6** 在 `09-overlay-exclusivity.spec.ts`；
 * 这里每档跑 `sampledPairs()`（每 3 个组合取 1，且强制包含六个必跑组合）
 * 加 6 个重入中的 3 个（轮换），用来说明「换视口/字号后单例性质不变」。
 *
 * 视口与字号档来源：规范 §7.1 必测矩阵（S1 基准 411×914、S0 小屏 360×640、
 * S1″ 高危变体 1080×2400@3.0 = 360×800）。
 */

const MATRIX = [
  { name: '411x914-fs100', viewport: { width: 411, height: 914 }, fs: '100', reentryOffset: 0 },
  { name: '411x914-fs115', viewport: { width: 411, height: 914 }, fs: '115', reentryOffset: 1 },
  { name: '360x640-fs100', viewport: { width: 360, height: 640 }, fs: '100', reentryOffset: 2 },
  { name: '360x640-fs130', viewport: { width: 360, height: 640 }, fs: '130', reentryOffset: 3 },
  { name: '360x800-fs130', viewport: { width: 360, height: 800 }, fs: '130', reentryOffset: 4 }
] as const;

const REENTRY: TaskLayer[] = ['search', 'itemEdit', 'bulkImport', 'household', 'scan', 'spaceEdit'];

for (const row of MATRIX) {
  test.describe(`矩阵 ${row.name}（抽 1/3 + 六个必跑组合 + 3 个重入）`, () => {
    test.use({ viewport: row.viewport });
    test.describe.configure({ timeout: 90_000 });

    test.beforeEach(async ({ page }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'android-standard',
        'A 组浮层互斥矩阵固定在 android-standard project 上跑，视口由 test.use 显式覆盖'
      );
      await page.addInitScript((scale) => {
        document.documentElement.dataset.fsScale = scale;
      }, row.fs);
    });

    for (const [first, second] of sampledPairs()) {
      test(`${first} → ${second}`, async ({ page }) => {
        await bootSignedInShell(page);
        await openTaskViaHook(page, first);
        await expect(page.locator(`[data-overlay-task="${first}"]`)).toBeVisible();

        await openTaskViaHook(page, second);
        await expect(page.locator(`[data-overlay-task="${first}"]`)).toHaveCount(0);
        await expect(page.locator(`[data-overlay-task="${second}"]`)).toBeVisible();
        await expect(visibleTasks(page)).toHaveCount(1);
        await waitTwoFrames(page);
        expect(await visibleTasks(page).count()).toBeLessThanOrEqual(1);
      });
    }

    for (let i = 0; i < 3; i += 1) {
      const kind = REENTRY[(row.reentryOffset + i) % REENTRY.length];
      test(`重入 ${kind} 不叠两层`, async ({ page }) => {
        await bootSignedInShell(page);
        await openTaskViaHook(page, kind);
        await openTaskViaHook(page, kind);
        await expect(page.locator(`[data-overlay-task="${kind}"]`)).toHaveCount(1);
        await expect(visibleTasks(page)).toHaveCount(1);
      });
    }
  });
}
