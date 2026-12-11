package com.stownest.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends BridgeActivity {

    /** 与 nativeBridge.scheduleExpiryReminder 的 channelId、strings.xml 的通道名保持一致。 */
    public static final String REMINDER_CHANNEL_ID = "stownest_reminders";

    /** 返回键守卫日志 tag（`adb logcat -s StowNestBackGuard` 可直接过滤）。 */
    private static final String TAG = "StowNestBackGuard";

    /** JS 侧判定超时（ms）：超时按「不可离开」处理，宁可让用户多点一次也不静默丢数据。 */
    private static final long BACK_GUARD_JS_TIMEOUT_MS = 300L;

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
        configureFontScaleBridge();
        installBackGuard();
    }

    /**
     * issue #41 §2.1 / C7：系统字号档只读桥。
     *
     * 1) 强制 textZoom = 100：Android WebView 的 textZoom 只放大文字、不重排布局，
     *    14px 会被拉成 18.2px 而容器宽度不变，直接产生重叠；字号一律由前端 token 决定。
     * 2) 把 Configuration.fontScale 暴露给前端，由 services/fontScale.ts clamp 到 100/115/130，
     *    写 html[data-fs-scale]。桥只读，不接受任何来自 WebView 的写入。
     */
    private void configureFontScaleBridge() {
        WebView webView = getBridge().getWebView();
        if (webView == null) {
            return;
        }
        webView.getSettings().setTextZoom(100);
        webView.addJavascriptInterface(new FontScaleBridge(), "StowNestNative");
    }

    /** 只读：返回 0.85 / 1.0 / 1.15 / 1.3 / 1.5 这类系统 fontScale（前端负责 clamp）。 */
    private final class FontScaleBridge {
        @JavascriptInterface
        public float getFontScale() {
            return getResources().getConfiguration().fontScale;
        }
    }

    /**
     * issue #41 §6.2 R4 追加项 ⓶ / 缺陷 D1：硬件返回键守卫。
     *
     * <p>端侧实测（`docs/qa/18-b-group-keyboard-and-safe-area.md` §8.1）：Android 13+ 的返回键走
     * `OnBackInvokedCallback`，Capacitor 的 `BridgeActivity` 在「WebView 无可后退历史」时直接 finish。
     * 编辑卡片用 `history.pushState('')` 压的哨兵是**同 URL** 条目，WebView 的 `canGoBack()`
     * 对这种条目判 false，`popstate` 永远不来 —— 于是「有未保存内容 + 按返回键」等于**静默丢数据**。
     *
     * <p>修法：注册一个**常驻**的 {@link OnBackPressedCallback}，在回调里同步问前端
     * `window.__stownestCanLeave()`（JS 侧读编辑会话脏位，同步返回 boolean）：
     * <ul>
     *   <li>`true` → 放行：先 `setEnabled(false)` 再 `finish()`（不 re-enter 本回调）；</li>
     *   <li>`false` → **不** finish，紧接着调 `window.__stownestRequestClose()`，
     *       由前端走既有的 `requestCloseActiveEditSession()` 弹「放弃修改？」；</li>
     *   <li>`evaluateJavascript` 抛错 / 返回值不可解析 / 300ms 内没回调 → **默认不 finish**
     *       并打 `[back-guard] js-unavailable`，方向与「禁止静默丢数据」一致。</li>
     * </ul>
     *
     * <p>不引入 `@capacitor/app`、不动 gradle 与依赖表：`androidx.activity` 的
     * `OnBackPressedCallback` 在 Android 13+ 已由 AndroidX 兼容预测性返回，不需要另接
     * `OnBackInvokedCallback`。
     */
    private void installBackGuard() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() == null ? null : getBridge().getWebView();
                if (webView == null) {
                    // 页面还没起来：没有「未保存内容」可言，按原行为放行。
                    Log.w(TAG, "[back-guard] webview-null -> finish");
                    leave();
                    return;
                }

                final AtomicBoolean settled = new AtomicBoolean(false);
                final Handler handler = new Handler(Looper.getMainLooper());

                handler.postDelayed(() -> {
                    if (settled.compareAndSet(false, true)) {
                        Log.w(TAG, "[back-guard] js-unavailable (timeout " + BACK_GUARD_JS_TIMEOUT_MS + "ms) -> keep app alive");
                    }
                }, BACK_GUARD_JS_TIMEOUT_MS);

                try {
                    webView.evaluateJavascript(
                        "(function(){try{return (window.__stownestCanLeave?window.__stownestCanLeave():null);}catch(e){return null;}})()",
                        value -> {
                            if (!settled.compareAndSet(false, true)) {
                                return; // 已超时：保持「不 finish」
                            }
                            handler.removeCallbacksAndMessages(null);
                            if (value != null && value.contains("true")) {
                                Log.i(TAG, "[back-guard] can-leave=true -> finish");
                                leave();
                                return;
                            }
                            if (value == null || "null".equals(value)) {
                                // JS 契约没装上（正常不会发生）：保守不 finish，留日志便于排查。
                                Log.w(TAG, "[back-guard] js-contract-missing -> keep app alive");
                                return;
                            }
                            Log.i(TAG, "[back-guard] can-leave=false -> ask front-end to confirm");
                            webView.evaluateJavascript(
                                "window.__stownestRequestClose&&window.__stownestRequestClose()", null);
                        });
                } catch (Throwable error) {
                    handler.removeCallbacksAndMessages(null);
                    settled.set(true);
                    Log.w(TAG, "[back-guard] js-unavailable (" + error + ") -> keep app alive");
                }
            }

            /** 放行：先关掉自己再 finish，避免 onBackPressed 再次进本回调形成死循环。 */
            private void leave() {
                setEnabled(false);
                finish();
            }
        });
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
