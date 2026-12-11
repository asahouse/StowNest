import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';

/**
 * 原生硬件桥接层：在 Android / iOS 真机调用 Capacitor 插件，在桌面浏览器自动安全降级。
 */

/** 与 android/app/src/main/java/com/stownest/app/MainActivity.java 的通道常量保持一致。 */
export const REMINDER_CHANNEL_ID = 'stownest_reminders';

/** 每日临期提醒的发送时刻（本地时区，24 小时制）。 */
export const DAILY_REMINDER_HOUR = 9;

/** 计算下一次 09:00（用于调度日志与测试，不直接决定 Android 侧定时器）。 */
export function nextDailyReminderAt(now: Date = new Date()): Date {
  const next = new Date(now.getTime());
  next.setHours(DAILY_REMINDER_HOUR, 0, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next;
}

export const nativeBridge = {
  isNative(): boolean {
    return Capacitor.isNativePlatform();
  },

  async triggerDetentHaptic(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      return;
    }
    try {
      await Haptics.impact({ style: ImpactStyle.Light });
    } catch {
      // ignore on unsupported devices
    }
  },

  async captureCompartmentPhoto(): Promise<string | null> {
    if (!Capacitor.isNativePlatform()) {
      return null;
    }
    try {
      // C 组主包拆分 §2.3：`@capacitor/camera` 常驻主 chunk 会白白吃掉约 9.4 kB，
      // 而它唯一的调用点就是这里（仅 PhotoScanModal 的拍照路径），
      // 所以把 import 挪进函数体，首次拍照才拉相机实现 chunk。
      // `isNative()` 判定不依赖 camera 插件，上面的提前返回保持同步、零请求。
      const { Camera, CameraResultType, CameraSource } = await import('@capacitor/camera');
      const photo = await Camera.getPhoto({
        quality: 75,
        width: 1280,
        allowEditing: false,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Prompt
      });
      return photo.dataUrl ?? null;
    } catch {
      return null;
    }
  },

  /**
   * 安排「每日 09:00」的临期提醒。
   *
   * 返回 null 表示已成功排入系统闹钟；返回字符串表示**给用户看的可读提示**
   * （权限被拒 / 精确闹钟被系统关闭 / 插件异常），调用方用 toast 呈现。
   */
  async scheduleExpiryReminder(
    itemId: string,
    itemName: string,
    daysLeft: number
  ): Promise<string | null> {
    if (!Capacitor.isNativePlatform() || daysLeft > 30 || daysLeft < 0) {
      return null;
    }
    try {
      // targetSdk 33+ 起 POST_NOTIFICATIONS 是运行时权限：被拒时通知会被静默丢弃，必须提示用户。
      const perm = await LocalNotifications.requestPermissions();
      if (perm.display !== 'granted') {
        return '未获得通知权限，临期提醒不会送达；可在系统设置 → 应用 → 屋企 3D → 通知中开启。';
      }
      const numericId = Math.abs(
        itemId.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)
      ) % 2147483647;
      await LocalNotifications.schedule({
        notifications: [
          {
            id: numericId,
            title: '屋企 3D 临期提醒',
            body: `「${itemName}」将在 ${daysLeft} 天内过期，请及时查看处理`,
            channelId: REMINDER_CHANNEL_ID,
            schedule: {
              // Android 侧用 AlarmManager 按本地时区每天 09:00 重复；allowWhileIdle 让 Doze 下也能送达。
              on: { hour: DAILY_REMINDER_HOUR, minute: 0 },
              repeats: true,
              allowWhileIdle: true
            }
          }
        ]
      });
      return null;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/exact|alarm|SCHEDULE_EXACT/i.test(message)) {
        return '系统未允许精确闹钟，09:00 的临期提醒可能延后；可在系统设置 → 应用 → 屋企 3D → 闹钟和提醒中允许。';
      }
      return `临期提醒创建失败：${message}`;
    }
  }
};
