/**
 * 三项新增 #2：宽屏 / 平板（`wm size` 覆盖）。
 *
 * 每档视口都跑一遍「A2 登录 + VIEWER 只读态」，验证：
 * - 布局重排（viewport 变化 + 关键元素在 DOM/可见）；
 * - 只读态在宽屏下是否同样收口（按钮 disabled + 只读横幅在）；
 * - 3D 视口不出现 WebGL context lost。
 * 结束后必须 `wm size reset` 还原（即使断言失败也还原，见 finally）。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import { dismissSplash, loginAs, reattach, resetToAuthPanel, stabilizeForeground, webglContextAlive } from '../src/flows';
import { buildQaContext } from '../src/qa-data';

const PROFILES: Array<{ label: string; size: string; expectLandscape: boolean }> = [
  { label: '平板竖屏', size: '1600x2560', expectLandscape: false },
  { label: '平板横屏', size: '2560x1600', expectLandscape: true }
];

for (const profile of PROFILES) {
  test.describe(`新增 #2 宽屏/平板 · ${profile.label} (${profile.size})`, () => {
    test('A2 登录 + VIEWER 只读态在宽屏下重排且写入口仍禁用', async ({ device, api, ui }) => {
      const qa = await buildQaContext(api, `ws${profile.expectLandscape ? 'l' : 'p'}`);
      const original = device.wmSizeCurrent();
      console.log(`[宽屏/${profile.label}] 原始 wm size=${original.replace(/\s+/g, ' ')}`);
      try {
        device.wmSize(profile.size);
        device.stopApp();
        await device.startApp();
        // 改分辨率 + 重启 App 会让旧 WebView target 失效：重新接管而不是继续用死句柄
        await ui.page.waitForTimeout(3_000).catch(() => undefined);
        await reattach(ui);
        await ui.page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
        await ui.page.waitForTimeout(2_000);

        // A2 登录
        await resetToAuthPanel(ui);
        await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
        await dismissSplash(ui);
        const ownerProbe = await ui.page.evaluate(() => ({
          viewport: `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`,
          landscape: window.innerWidth > window.innerHeight,
          canvas: !!document.querySelector('[data-testid="space-canvas"]'),
          switcher: !!document.querySelector('[data-testid="household-switcher"]')
        }));
        console.log(`[宽屏/${profile.label}] OWNER 登录后视口=${ownerProbe.viewport} landscape=${ownerProbe.landscape} canvas=${ownerProbe.canvas}`);
        expect(ownerProbe.canvas).toBe(true);
        expect(ownerProbe.landscape).toBe(profile.expectLandscape);
        const glOwner = await webglContextAlive(ui);
        expect(glOwner.lost).toBe(0);
        await stabilizeForeground(ui, device);
        await ui.screenshot(`WIDE-${profile.size}-01-login`);

        // VIEWER 只读态
        await resetToAuthPanel(ui);
        await loginAs(ui, qa.viewer.username, QA_PASSWORD_VALUE);
        await dismissSplash(ui);
        await ui.shell.householdSwitcher.click();
        await expect(ui.page.getByTestId(`household-option-${qa.householdId}`)).toBeVisible({ timeout: 20_000 });
        await ui.page.getByTestId(`household-option-${qa.householdId}`).click();
        await ui.page.waitForTimeout(2_000);

        const viewerProbe = await ui.page.evaluate(() => {
          const add = document.querySelector('[data-testid="tab-add-btn"]') as HTMLButtonElement | null;
          const body = document.body.innerText;
          const cs = add ? getComputedStyle(add) : null;
          return {
            viewport: `${window.innerWidth}x${window.innerHeight}`,
            banner: body.includes('只读身份'),
            addDisabled: add?.disabled ?? null,
            addTitle: add?.getAttribute('title') ?? null,
            addCursor: cs?.cursor ?? null,
            addOpacity: cs?.opacity ?? null,
            addSize: add ? `${Math.round(add.getBoundingClientRect().width)}x${Math.round(add.getBoundingClientRect().height)}` : null
          };
        });
        console.log(
          `[宽屏/${profile.label}] VIEWER 视口=${viewerProbe.viewport} 只读横幅=${viewerProbe.banner} 入库按钮 disabled=${viewerProbe.addDisabled} title=${viewerProbe.addTitle} cursor=${viewerProbe.addCursor} opacity=${viewerProbe.addOpacity} 尺寸=${viewerProbe.addSize}`
        );
        expect(viewerProbe.banner).toBe(true);
        // 只读收口口径：非原生 disabled（opacity/cursor/title + 点击 early-return），因此按行为断言
        expect(viewerProbe.addTitle ?? '').toContain('访客仅可查看');
        await ui.page.getByTestId('tab-add-btn').click({ timeout: 10_000 });
        await ui.page.waitForTimeout(1_200);
        const wideModalOpened = await ui.sheet.photoScanModal.isVisible().catch(() => false);
        console.log(`[宽屏/${profile.label}] VIEWER 点「+」后入库弹窗打开=${wideModalOpened}（期望 false）`);
        expect(wideModalOpened).toBe(false);
        const glViewer = await webglContextAlive(ui);
        expect(glViewer.lost).toBe(0);
        await stabilizeForeground(ui, device);
        await ui.screenshot(`WIDE-${profile.size}-02-viewer`);
      } finally {
        device.wmSize('reset');
        const restored = device.wmSizeCurrent();
        console.log(`[宽屏/${profile.label}] 已还原 wm size：${restored.replace(/\s+/g, ' ')}`);
        device.stopApp();
        await device.startApp();
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        await reattach(ui).catch(() => undefined);
      }
    });
  });
}
