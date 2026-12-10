/**
 * A10 sanity（非白屏 / 无 WebGL context lost / 首屏元素存在）。
 *
 * 明确**不做像素比对**：这是端侧冒烟，像素契约由 `tests/e2e` 的 Golden Screenshots 负责。
 * 3D 视口收敛用「连续画面帧 hash 相同」判定（引擎没有对外 idle API，见 src/flows.ts 说明），
 * 并把当时实测 rAF 帧率一起打进证据，避免用「多睡几秒」糊过去。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import {
  dismissSplash,
  loginAs,
  measureRafFps,
  resetToAuthPanel,
  stabilizeForeground,
  waitForViewportIdle,
  webglContextAlive
} from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

test.describe('A10 sanity', () => {
  test('首屏非白屏、无 WebGL context lost、关键元素齐备', async ({ device, api, ui }) => {
    const qa = await createOwnerHousehold(api, 'a10');
    device.logcatClear();

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
    await dismissSplash(ui);

    const fps = await measureRafFps(ui, 1_000);
    const idle = await waitForViewportIdle(ui);
    const gl = await webglContextAlive(ui);
    const snapshot = await ui.page.evaluate(() => ({
      textLength: document.body.innerText.trim().length,
      viewport: `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`,
      hasCanvas: !!document.querySelector('[data-testid="space-canvas"]'),
      hasSwitcher: !!document.querySelector('[data-testid="household-switcher"]'),
      hasSearch: !!document.querySelector('[data-testid="search-toggle-btn"]'),
      hasTabs: ['tab-space', 'tab-search', 'tab-inventory', 'tab-family'].every((id) => !!document.querySelector(`[data-testid="${id}"]`)),
      roomLabels: document.querySelectorAll('[data-testid^="room-label-"]').length,
      pins: document.querySelectorAll('[data-testid^="pin-"]').length
    }));
    console.log(`[A10] 视口=${snapshot.viewport} rAF fps≈${fps} 收敛=${idle.elapsedMs}ms（采样 ${idle.samples} 次，连续相同帧 ${idle.stableFrames}）`);
    console.log(`[A10] 首屏元素：canvas=${snapshot.hasCanvas} switcher=${snapshot.hasSwitcher} search=${snapshot.hasSearch} tabs=${snapshot.hasTabs} roomLabels=${snapshot.roomLabels} pins=${snapshot.pins}`);
    console.log(`[A10] WebGL canvases=${gl.canvases} alive=${gl.alive} lost=${gl.lost}；body 文本长度=${snapshot.textLength}`);

    expect(snapshot.textLength, '非白屏').toBeGreaterThan(50);
    expect(snapshot.hasCanvas).toBe(true);
    expect(snapshot.hasSwitcher).toBe(true);
    expect(snapshot.hasTabs).toBe(true);
    expect(snapshot.roomLabels).toBeGreaterThan(0);
    expect(gl.canvases).toBeGreaterThan(0);
    expect(gl.lost, 'WebGL context lost 数量').toBe(0);

    const errors = device.logcatErrors();
    console.log(`[A10] logcat：FATAL=${errors.fatal} AndroidRuntime=${errors.androidRuntime} E chromium=${errors.chromiumError}`);
    if (errors.excerpt) console.log(`[A10] logcat 片段：\n${errors.excerpt.split('\n').slice(0, 10).join('\n')}`);
    expect(errors.fatal).toBe(0);
    const contextLost = errors.excerpt.split('\n').filter((l) => /context.?lost/i.test(l));
    expect(contextLost.length, 'logcat 中 WebGL context lost 行数').toBe(0);

    await stabilizeForeground(ui, device);
    await ui.screenshot('A10-01-sanity');
    device.screencap('A10-02-sanity-device');
  });
});
