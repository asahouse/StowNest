/**
 * A8 断网与恢复（端侧真后端）。
 *
 * 断网手段实测（按可靠性排序，报告同口径）：
 * 1. `adb shell cmd connectivity airplane-mode enable` —— 模拟器走虚拟以太网（emulated ethernet），
 *    飞行模式对数据链路无效（实测页面无变化），仅记录为「尝试过」；
 * 2. `svc wifi disable && svc data disable` —— 同理无效；
 * 3. **停掉宿主机 8443 的 HTTPS 反代** —— 等价于「服务端不可达」，WebView 侧表现与断网一致
 *    （SSE 请求 `net::ERR_CONNECTION_ABORTED`），因此本用例用它作为可复现的断网注入方式。
 *
 * 本轮实测结论（决定用例结构）：
 * - SSE 断开后前端**没有**任何用户可见的离线提示：`backendMode` 只在「进入演示模式」时变 offline，
 *   `subscribeHouseholdEvents` 的 catch 直接吞掉连接异常，也不做自动重连；
 * - 因此「离线横幅 + SSE 自动重连」这条期望被单列为已知缺陷用例（`test.fail()` 标注），
 *   其余可复现事实（断开 → 失败证据 → 恢复后重载可用、不重复推送）作为正常断言。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import { dismissSplash, loginAs, resetToAuthPanel, stabilizeForeground } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';
import { killApiProxy, startApiProxy } from '../src/proxy';

test.describe('A8 断网与恢复', () => {
  test('断网注入（停反代）后 SSE 断开、页面不崩；恢复后重载可用且不重复推送', async ({ device, api, ui }) => {
    const qa = await createOwnerHousehold(api, 'a8');
    await api.createItem(qa.owner.token, qa.householdId, { compartmentId: qa.compartmentId, name: '断网测试物' });
    console.log(`[A8] username=${qa.owner.username} householdId=${qa.householdId} compartmentId=${qa.compartmentId}`);

    const sseFailed: string[] = [];
    const sseResponses: number[] = [];
    ui.page.on('requestfailed', (req) => {
      if (req.url().includes('/events')) sseFailed.push(req.failure()?.errorText ?? 'unknown');
    });
    ui.page.on('response', (res) => {
      if (res.url().includes('/events')) sseResponses.push(res.status());
    });

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
    await dismissSplash(ui);
    await ui.page.waitForTimeout(1_500);
    console.log(`[A8] 断网前：SSE 响应=${sseResponses.join(',')} 失败=${sseFailed.length}`);

    // 飞行模式尝试（记录结论）
    const airplane = device.setAirplaneMode(true);
    await ui.page.waitForTimeout(2_000);
    const airplaneStillOnline = await ui.page.evaluate(() => !/当前为离线预览/.test(document.body.innerText));
    console.log(`[A8] 飞行模式 enable ok=${airplane.ok}；页面仍在线=${airplaneStillOnline}（模拟器虚拟网卡不受飞行模式影响）`);
    device.setAirplaneMode(false);

    // 真正的断网注入
    killApiProxy();
    await ui.page.waitForTimeout(6_000);
    const offlineBody = await ui.page.evaluate(() => document.body.innerText);
    const banner = /当前为离线预览/.test(offlineBody);
    console.log(`[A8] 断网后：SSE 失败证据=${sseFailed.join(',') || '(无)'} 离线横幅=${banner}`);
    expect(sseFailed.length, '断网后 SSE 长连接应出现失败事件').toBeGreaterThan(0);

    // 页面不崩（仍可交互）
    const bodyAlive = (await ui.page.evaluate(() => document.body.innerText.trim().length)) > 20;
    expect(bodyAlive).toBe(true);
    await stabilizeForeground(ui, device);
    await ui.screenshot('A8-01-offline');

    // 恢复
    startApiProxy();
    await ui.page.waitForTimeout(3_000);
    await ui.page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
    await dismissSplash(ui);
    await expect(ui.shell.authPanel).toBeHidden({ timeout: 30_000 });
    await ui.page.waitForTimeout(2_500);
    const afterBody = await ui.page.evaluate(() => document.body.innerText);
    const stillOffline = /当前为离线预览/.test(afterBody);
    const items = await api.listItems(qa.owner.token, qa.householdId);
    const sameName = items.filter((it) => it.name === '断网测试物').length;
    console.log(
      `[A8] 恢复后：离线横幅=${stillOffline} 后端同名物品数=${sameName}（不重复推送校验）SSE 响应=${sseResponses.join(',')}`
    );
    expect(stillOffline, '恢复后不应停留在离线态').toBe(false);
    expect(sameName, '同一物品不应被重复写入（不重复推送）').toBe(1);
    await stabilizeForeground(ui, device);
    await ui.screenshot('A8-02-recovered');
  });

  test('【已知缺陷 QA-BUG-030】断网应出现离线横幅，恢复后 SSE 应自动重连', async ({ api, ui }) => {
      // 标注为「期望失败」：这条断言的就是产品当前没做到的行为，红了才是缺陷成立。
      test.fail();
      const qa = await createOwnerHousehold(api, 'a8d');
      await resetToAuthPanel(ui);
      await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
      await dismissSplash(ui);
      await ui.page.waitForTimeout(1_500);

      const sseRequests: string[] = [];
      ui.page.on('request', (req) => {
        if (req.url().includes('/events')) sseRequests.push(req.url());
      });
      const before = sseRequests.length;

      killApiProxy();
      await ui.page.waitForTimeout(5_000);
      const banner = await ui.page.evaluate(() => /当前为离线预览/.test(document.body.innerText));
      console.log(`[A8-缺陷] 断网后离线横幅=${banner}（期望 true）`);
      expect(banner, '断网应出现离线横幅（实测无 → 缺陷）').toBe(true);

      startApiProxy();
      await ui.page.waitForTimeout(8_000);
      const after = sseRequests.length;
      console.log(`[A8-缺陷] 恢复后 SSE 重新建连次数=${after - before}（期望 ≥1）`);
      expect(after, '恢复后 SSE 应自动重连（实测不重连 → 缺陷）').toBeGreaterThan(before);
  });
});
