#!/usr/bin/env bash
# PR #12 "层 1 复跑命令" + QA 最小修正（用于证明可执行；修正项见报告 §3.9）
set -euo pipefail                 # [FIX-1] 失败即停，防止「install 失败但闸门照跑」的假绿
export MSYS_NO_PATHCONV=1         # [FIX-2] Git Bash 下禁止把 /sdcard/ui.xml 改写成 C:/Program Files/Git/...

SDK="${LOCALAPPDATA//\\//}/Android/Sdk"     # [FIX-3] LOCALAPPDATA 含反斜杠，转成 Git Bash 可用的正斜杠
ADB="$SDK/platform-tools/adb.exe"
EMU="$SDK/emulator/emulator.exe"
ART="${ART:-$PWD}"                          # [FIX-4] APK 不在仓库归档里：由调用方指定本地 apk 所在目录
APK="$ART/app-release.apk"

# 0) APK 校验（应等于 APK.sha256 内容）
echo "== step0 sha256 =="; sha256sum "$APK"
echo "== step0 expect  =="; cat "$APK.sha256" 2>/dev/null || echo "(APK.sha256 不在 $ART)"

# 1) 启动模拟器
echo "== step1 emulator =="
"$EMU" -avd Medium_Phone_API_37.0 -no-snapshot-save -gpu swiftshader_indirect -no-boot-anim > /tmp/emu-fix.log 2>&1 &
"$ADB" -s emulator-5554 wait-for-device
for i in $(seq 1 60); do [ "$("$ADB" -s emulator-5554 shell getprop sys.boot_completed | tr -d '\r')" = "1" ] && break; sleep 3; done
echo "boot_completed=$("$ADB" -s emulator-5554 shell getprop sys.boot_completed | tr -d '\r')"

# 2) 安装
echo "== step2 install =="
"$ADB" -s emulator-5554 install -r "$APK"

# 3) 拉起
echo "== step3 launch =="
"$ADB" -s emulator-5554 shell am start -n com.stownest.app/.MainActivity
sleep 10                                   # [FIX-5] 5s 不足以让 WebView 可访问性树就绪（实测首轮 dump 为空）
echo "pid=$("$ADB" -s emulator-5554 shell pidof com.stownest.app)"

# 4) logcat 断言
echo "== step4 logcat =="
echo -n "FATAL EXCEPTION = "; "$ADB" -s emulator-5554 logcat -d | grep -c "FATAL EXCEPTION" || true
echo -n "E/AndroidRuntime = "; "$ADB" -s emulator-5554 logcat -d | grep -c "E/AndroidRuntime" || true
echo -n "chromium: ERROR  = "; "$ADB" -s emulator-5554 logcat -d | grep -c "chromium: ERROR" || true
echo -n "E chromium (tag) = "; "$ADB" -s emulator-5554 logcat -d | grep -c "E chromium" || true   # [FIX-6] 补严格口径

# 5) 截图
echo "== step5 screencap =="
"$ADB" -s emulator-5554 exec-out screencap -p > /tmp/01-first-frame.png
echo "png_bytes=$(stat -c '%s' /tmp/01-first-frame.png)"

# 6) UI 树
echo "== step6 uiautomator =="
"$ADB" -s emulator-5554 shell uiautomator dump /sdcard/ui.xml
"$ADB" -s emulator-5554 pull /sdcard/ui.xml /tmp/ui.xml
echo "ui_bytes=$(stat -c '%s' /tmp/ui.xml)"

# 7) 无远程调试硬门禁
echo "== step7 devtools =="
echo -n "webview_devtools = "; "$ADB" -s emulator-5554 shell cat /proc/net/unix | grep -c webview_devtools || true

# 8) 收尾
echo "== step8 teardown =="
"$ADB" -s emulator-5554 emu kill
sleep 3
"$ADB" devices
