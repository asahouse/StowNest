# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# ---------------------------------------------------------------------------
# Capacitor 9（release 开启 R8）
# 插件由 app/src/main/assets/capacitor.plugins.json 里的**类名字符串**反射实例化，
# 因此不能被 R8 改名或裁剪，否则 release 包启动即崩（ClassNotFoundException）。
# ---------------------------------------------------------------------------
-keep public class * extends com.getcapacitor.Plugin { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep class com.getcapacitor.BridgeActivity { *; }
-keep class com.stownest.app.MainActivity { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod public <methods>;
}
