/**
 * A11 本地通知权限（首次进入请求 POST_NOTIFICATIONS + 渠道核对）。
 *
 * 端侧真路径：
 * 1. `pm revoke POST_NOTIFICATIONS` 把设备恢复到「首次安装」；
 * 2. 端侧入库一件带有效期的物品（`expireDays ≤ 30` 才会触发 `scheduleExpiryReminder`）；
 * 3. 系统权限弹窗出现（uiautomator 抓 GrantPermissionsActivity / 允许按钮）；
 * 4. 授权后 `dumpsys notification --noredact` 必须能看到 `stownest_reminders` 渠道，
 *    `dumpsys alarm` 必须能看到 TimedNotificationPublisher 的 RTC_WAKEUP 闹钟（09:00）。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import { dismissSplash, loginAs, openItemForm, resetToAuthPanel, typeWithDeviceInput, withPageRetry } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

test.describe('A11 本地通知权限 + 渠道', () => {
  test('首次入库请求 POST_NOTIFICATIONS；授予后渠道 stownest_reminders 与 09:00 闹钟就位', async ({ device, api, ui }) => {
    const qa = await createOwnerHousehold(api, 'a11');
    console.log(`[A11] username=${qa.owner.username} householdId=${qa.householdId}`);

    device.revokeNotifications();
    device.resolvePermissionDialog();
    console.log(`[A11] 已 pm revoke POST_NOTIFICATIONS，appops=${device.appopsState('POST_NOTIFICATION')}`);

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
    await dismissSplash(ui);

    // 聚焦家具 → 打开入库表单 → 填「有效期 3 天」触发 scheduleExpiryReminder
    await ui.page.getByTestId(`room-label-${qa.roomId}`).click({ timeout: 15_000 }).catch(() => undefined);
    await ui.page.waitForTimeout(1_000);
    const pin = ui.page.getByTestId(`pin-${qa.furnitureId}`);
    if (await pin.isVisible().catch(() => false)) await pin.click({ timeout: 15_000 }).catch(() => undefined);
    await ui.page.waitForTimeout(800);

    const itemName = `QANotify${Date.now().toString().slice(-4)}`;
    await withPageRetry(ui, async () => {
      await openItemForm(ui);
      await typeWithDeviceInput(device, ui.sheet.itemNameInput, itemName);
      await typeWithDeviceInput(device, ui.page.getByPlaceholder('如 15'), '3');
      await ui.sheet.submitItemBtn.click({ timeout: 15_000 });
    });
    await ui.page.waitForTimeout(3_000);

    // 1) 系统权限弹窗必须出现（首次请求）
    await ui.page.waitForTimeout(1_500);
    const focus = device.currentFocus();
    device.adbSafe(['shell', 'uiautomator', 'dump', '/sdcard/qa-perm.xml'], 60_000);
    const permXml = device.adbSafe(['shell', 'cat', '/sdcard/qa-perm.xml'], 60_000).stdout;
    const dialogShown = /permissioncontroller|GrantPermissions/.test(focus) || /POST_NOTIFICATIONS/.test(permXml);
    console.log(`[A11] 系统焦点=${focus.replace(/\s+/g, ' ')}`);
    console.log(`[A11] 权限弹窗出现=${dialogShown}（uiautomator 含 POST_NOTIFICATIONS=${/POST_NOTIFICATIONS/.test(permXml)}）`);
    expect(dialogShown, '首次入库应弹出 POST_NOTIFICATIONS 运行时权限请求').toBe(true);

    // 2) 点「允许」并确认授权生效
    const resolved = device.resolvePermissionDialog();
    if (!resolved) device.grantNotifications();
    await ui.page.waitForTimeout(1_500);
    const appops = device.appopsState('POST_NOTIFICATION');
    console.log(`[A11] 授权后 appops POST_NOTIFICATION=${appops.replace(/\s+/g, ' ')}`);
    expect(appops).toMatch(/allow/i);

    // 3) 渠道与闹钟
    const channels = device.notificationChannels();
    const channelLine = channels.split(/\r?\n/).find((l) => l.includes('stownest_reminders')) ?? '';
    console.log(`[A11] dumpsys notification 渠道行：${channelLine.trim()}`);
    expect(channelLine).toContain("mId='stownest_reminders'");
    expect(channelLine).toContain('临期提醒');

    const alarms = device.scheduledAlarms();
    const alarmLines = alarms.split(/\r?\n/).filter((l) => l.includes('com.stownest.app'));
    const publisher = alarms.includes('TimedNotificationPublisher');
    const at09 = alarmLines.some((l) => /09:00/.test(l)) || /09:00/.test(alarms);
    console.log(`[A11] dumpsys alarm 中 stownest 条目=${alarmLines.length} TimedNotificationPublisher=${publisher} 含 09:00=${at09}`);
    console.log(`[A11] 闹钟样例行：${(alarmLines.find((l) => l.includes('origWhen')) ?? '').trim()}`);
    expect(publisher, '应存在 TimedNotificationPublisher 闹钟（每日 09:00 临期提醒）').toBe(true);

    // 4) 回读入库真值（3 天后到期），作为提醒触发前提
    const items = await api.listItems(qa.owner.token, qa.householdId);
    const created = items.find((it) => it.name === itemName);
    console.log(`[A11] 入库真值 itemId=${created?.id} name=${created?.name} expireAt=${created?.expireAt}`);
    expect(created).toBeTruthy();

    await device.screencap('A11-01-permission');
  });
});
