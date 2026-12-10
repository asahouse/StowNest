/**
 * A4 建空间 / 储物格（端侧真后端 + 3D 视口）。
 *
 * 同样地：App 端没有「新建房间 / 摆放家具」的 UI 入口，房间与家具走真后端接口创建
 * （`POST /households/{id}/rooms`、`.../rooms/{roomId}/furnitures`，家具模板会自动生成储物格）。
 * 端侧要证明的是：新增空间能在 WebView 的 3D 视口里被渲染出来，且没有 WebGL context lost。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import { loginAs, reloadWebView, resetToAuthPanel, waitForViewportIdle, webglContextAlive } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

test.describe('A4 建空间 / 储物格 → 3D 视口渲染 → 无 WebGL context lost', () => {
  test('新建房间 + 家具（自动储物格）后，端侧 3D 视口出现该空间且上下文未丢失', async ({ device, api, ui }) => {
    const qa = await createOwnerHousehold(api, 'a4');
    console.log(
      `[A4] OWNER username=${qa.owner.username} householdId=${qa.householdId} room=${qa.roomId} furniture=${qa.furnitureId} compartment=${qa.compartmentId}`
    );

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
    const idleBefore = await waitForViewportIdle(ui);
    const before = await webglContextAlive(ui);
    console.log(
      `[A4] 建空间前 canvases=${before.canvases} alive=${before.alive} 收敛耗时=${idleBefore.elapsedMs}ms fps≈${idleBefore.fps} 采样=${idleBefore.samples}`
    );

    device.logcatClear();

    // 端侧再声明一个房间 + 家具（真后端写入）
    const room = await api.createRoom(qa.owner.token, qa.householdId, {
      name: '露台储藏角',
      widthM: 3.2,
      depthM: 2.4
    });
    const furniture = await api.createFurniture(qa.owner.token, qa.householdId, String(room.id), {
      name: '露台收纳柜',
      shortName: '露台柜',
      templateType: 'cabinet',
      pos: [0.2, 0.5, -0.8],
      size: [1.1, 1.2, 0.5]
    });
    console.log(`[A4] 新建 roomId=${room.id} furnitureId=${furniture.id}`);

    await reloadWebView(ui);
    await expect(ui.shell.householdSwitcher).toBeVisible({ timeout: 30_000 });
    await expect(ui.shell.canvas).toBeVisible({ timeout: 30_000 });

    // 新空间必须出现在 3D 视口（房间标签按 roomId 生成 data-testid）
    await expect(ui.page.getByTestId(`room-label-${room.id}`)).toBeVisible({ timeout: 30_000 });
    const idleAfter = await waitForViewportIdle(ui);
    const roomLabels = await ui.page.locator('[data-testid^="room-label-"]').count();
    const pins = await ui.page.locator('[data-testid^="pin-"]').count();
    console.log(
      `[A4] 端侧 room-label=${roomLabels} pin=${pins} 新房间标签可见；收敛耗时=${idleAfter.elapsedMs}ms fps≈${idleAfter.fps} 采样=${idleAfter.samples}`
    );
    expect(roomLabels).toBeGreaterThanOrEqual(2);

    const after = await webglContextAlive(ui);
    console.log(`[A4] 建空间后 canvases=${after.canvases} alive=${after.alive} lost=${after.lost}`);
    expect(after.canvases).toBeGreaterThan(0);
    expect(after.lost, 'WebGL context lost 数量').toBe(0);

    const errors = device.logcatErrors();
    console.log(`[A4] logcat chromiumError=${errors.chromiumError} fatal=${errors.fatal}`);
    expect(errors.fatal).toBe(0);
    const contextLostLines = errors.excerpt
      .split('\n')
      .filter((l) => /context.?lost/i.test(l));
    if (contextLostLines.length > 0) {
      console.log(`[A4] logcat context lost 片段:\n${contextLostLines.join('\n')}`);
    }
    expect(contextLostLines.length, 'logcat 中 WebGL context lost 行数').toBe(0);

    await ui.screenshot('A4-01-new-space');
  });
});
