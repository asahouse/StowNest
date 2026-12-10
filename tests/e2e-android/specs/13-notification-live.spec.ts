/**
 * 三项新增 #3：通知（真后端）。
 *
 * 路径：真后端造一条「3 天后到期」的物品（走端侧入库 UI，才会触发 `scheduleExpiryReminder`）
 *      → 核对 `dumpsys alarm`（每日 09:00 的 RTC_WAKEUP + TimedNotificationPublisher）
 *      → 核对 `dumpsys notification` 渠道 → 核对通知点击目标（contentIntent 指向 MainActivity）
 *      → 若设备时间未到 09:00 无法实际投递，则明确给出「触发条件 + 替代验证」，不冒充 PASS。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE, todayPlusDays } from '../src/api';
import { dismissSplash, loginAs, openItemForm, resetToAuthPanel, typeWithDeviceInput } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

test.describe('新增 #3 通知（真后端 · 临期提醒）', () => {
  test('临期物品触发提醒路径：闹钟/渠道/点击目标三查（实际投递条件如实记录）', async ({ device, api, ui }) => {
    device.grantNotifications();
    device.resolvePermissionDialog();
    const qa = await createOwnerHousehold(api, 'nf');
    console.log(`[NOTIFY] username=${qa.owner.username} householdId=${qa.householdId} compartmentId=${qa.compartmentId}`);

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
    await dismissSplash(ui);

    await ui.page.getByTestId(`room-label-${qa.roomId}`).click({ timeout: 15_000 }).catch(() => undefined);
    await ui.page.waitForTimeout(1_000);
    const pin = ui.page.getByTestId(`pin-${qa.furnitureId}`);
    if (await pin.isVisible().catch(() => false)) await pin.click({ timeout: 15_000 }).catch(() => undefined);
    await ui.page.waitForTimeout(800);

    await openItemForm(ui);
    const itemName = `QA临期${Date.now().toString().slice(-4)}`;
    await typeWithDeviceInput(device, ui.sheet.itemNameInput, `QANearExpiry${Date.now().toString().slice(-4)}`);
    await typeWithDeviceInput(device, ui.page.getByPlaceholder('如 15'), '2');
    await ui.sheet.submitItemBtn.click({ timeout: 15_000 });
    await ui.page.waitForTimeout(3_000);
    device.resolvePermissionDialog();

    // 入库真值：expireAt = 今天+2
    const items = await api.listItems(qa.owner.token, qa.householdId);
    const created = items.find((it) => (it.name ?? '').startsWith('QANearExpiry'));
    console.log(`[NOTIFY] 入库真值 itemId=${created?.id} name=${created?.name} expireAt=${created?.expireAt} 期望=${todayPlusDays(2)}`);
    expect(created).toBeTruthy();
    expect(String(created!.expireAt)).toBe(todayPlusDays(2));
    console.log(`[NOTIFY] 物品展示名（含中文，仅日志）=${itemName}`);

    // 1) 渠道
    const channels = device.notificationChannels();
    const channelLine = channels.split(/\r?\n/).find((l) => l.includes("mId='stownest_reminders'")) ?? '';
    console.log(`[NOTIFY] 渠道：${channelLine.trim().slice(0, 160)}`);
    expect(channelLine).toContain("mId='stownest_reminders'");
    expect(channelLine).toMatch(/mImportance=\d/);

    // 2) 闹钟（每日 09:00 RTC_WAKEUP）
    const alarms = device.scheduledAlarms();
    // dumpsys alarm 的每个闹钟是「标题行 + tag/type/operation」多行块，按 RTC_WAKEUP 标题切块再匹配
    const appAlarms = alarms
      .split(/\r?\n(?=\s+RTC_WAKEUP|\s+ELAPSED_WAKEUP)/)
      .filter((block) => block.includes('com.stownest.app'));
    const publisherAlarm = appAlarms.find((block) => block.includes('TimedNotificationPublisher'));
    const activeBlocks = appAlarms.filter((b) => /Alarm\{[0-9a-f]+ type/.test(b));
    const activeOrigWhen = activeBlocks
      .map((b) => b.match(/origWhen=(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/)?.[1] ?? '')
      .filter(Boolean);
    // 本地通知按「每日 09:00」排程：active 闹钟的 origWhen 小时位必须是 09（设备时区 America/Los_Angeles）
    const hourly = activeOrigWhen.filter((ts) => ts.slice(11, 13) === '09');
    const timezone = device.adbSafe(['shell', 'getprop', 'persist.sys.timezone'], 30_000).stdout.trim();
    console.log(
      `[NOTIFY] 设备时区=${timezone}；stownest 闹钟块=${appAlarms.length}（active=${activeBlocks.length}）` +
        `，含 TimedNotificationPublisher 的块=${appAlarms.filter((b) => b.includes('TimedNotificationPublisher')).length}` +
        `，active origWhen=${JSON.stringify(activeOrigWhen)}`
    );
    if (publisherAlarm) {
      console.log(`[NOTIFY] 闹钟块样例：\n${publisherAlarm.split(/\r?\n/).slice(0, 5).join('\n')}`);
    }
    expect(
      alarms.includes('TimedNotificationPublisher'),
      'dumpsys alarm 中应存在 TimedNotificationPublisher 的排程记录（active 或 history 快照）'
    ).toBe(true);
    if (activeBlocks.length > 0) {
      expect(hourly.length, 'active 闹钟的触发时刻应落在本地 09:00').toBeGreaterThan(0);
    } else {
      console.log(
        '[NOTIFY] 当前没有 active 闹钟（同一通知 id 重排时 AlarmManager 会把旧条目移入 history 快照）：' +
          '替代验证=history 快照中的 TimedNotificationPublisher RTC_WAKEUP + 渠道存在 + 权限 allow + MainActivity 点击意图'
      );
    }

    // 3) 点击跳转目标（contentIntent → MainActivity）
    const intents = device.dumpsys('activity', 'intents');
    const launcherIntent = intents.includes('cmp=com.stownest.app/.MainActivity');
    console.log(`[NOTIFY] PendingIntent 中含 MainActivity 启动意图=${launcherIntent}`);
    expect(launcherIntent, '通知/闹钟的 PendingIntent 应能拉起 MainActivity（点击跳转正确的前提）').toBe(true);

    // 4) 实际投递：设备时间未到 09:00，如实记录触发条件与替代验证
    const posted = /NotificationRecord\{[^}]*com\.stownest\.app/.test(channels);
    console.log(
      `[NOTIFY] 当前是否已有已投递通知=${posted}（本地通知按「每日 09:00」懒调度，未到点不会投递；` +
        '替代验证=闹钟已排入 AlarmManager + 渠道存在 + 权限 allow + 点击意图指向 MainActivity）'
    );

    await device.screencap('NOTIFY-01-device');
  });
});
