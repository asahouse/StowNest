package com.stownest.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** 与 nativeBridge.scheduleExpiryReminder 的 channelId、strings.xml 的通道名保持一致。 */
    public static final String REMINDER_CHANNEL_ID = "stownest_reminders";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // SECURITY RED LINE: WebView 远程调试只允许在 debug 构建开启。
        // BuildConfig.DEBUG 在 release 构建下恒为 false，因此 chrome://inspect / adb devtools socket
        // 永远不会对生产包暴露（开启即等于把用户 WebView 里的会话与页面任人调试）。
        // 禁止改成硬编码 true —— 该断言由 docs/qa/artifacts 的层 1 闸门与本行注释共同守护。
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);

        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        createReminderChannel();
    }

    /**
     * Android 8.0+（API 26）起通知必须归属一条通道。提前建好「临期提醒」通道，
     * 避免 Capacitor 插件在首次调度时才用默认重要级别隐式创建，导致用户无法单独调节。
     */
    private void createReminderChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager notificationManager = getSystemService(NotificationManager.class);
        if (notificationManager == null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
            REMINDER_CHANNEL_ID,
            getString(R.string.notification_channel_reminders),
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription(getString(R.string.notification_channel_reminders_desc));
        channel.setShowBadge(true);
        notificationManager.createNotificationChannel(channel);
    }
}
