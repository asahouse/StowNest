import { Capacitor } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';

/**
 * 原生硬件桥接层：在 Android / iOS 真机调用 Capacitor 插件，在桌面浏览器自动安全降级。
 */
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

  async scheduleExpiryReminder(itemId: string, itemName: string, daysLeft: number): Promise<void> {
    if (!Capacitor.isNativePlatform() || daysLeft > 30 || daysLeft < 0) {
      return;
    }
    try {
      const perm = await LocalNotifications.requestPermissions();
      if (perm.display !== 'granted') return;
      const numericId = Math.abs(
        itemId.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)
      ) % 2147483647;
      await LocalNotifications.schedule({
        notifications: [
          {
            id: numericId,
            title: '屋企 3D 临期提醒',
            body: `「${itemName}」将在 ${daysLeft} 天内过期，请及时查看处理`,
            schedule: { at: new Date(Date.now() + 5000) }
          }
        ]
      });
    } catch {
      // ignore if user denied or plugin unavailable
    }
  }
};
