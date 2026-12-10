#!/usr/bin/env bash
# PR #12 "层 1 复跑命令" 原样抄录（QA 3.9 可执行性判定用，未做任何修改）
SDK="$LOCALAPPDATA/Android/Sdk"
ADB="$SDK/platform-tools/adb.exe"
EMU="$SDK/emulator/emulator.exe"
ART="docs/qa/artifacts/20261210-e931c0b"

# 0) APK 校验（应等于 APK.sha256 内容）
sha256sum "$ART/app-release.apk"

# 1) 启动模拟器（不保存快照、软件渲染、跳过开机动画）
"$EMU" -avd Medium_Phone_API_37.0 -no-snapshot-save -gpu swiftshader_indirect -no-boot-anim &
"$ADB" -s emulator-5554 wait-for-device
#   轮询开机完成，最多 180 秒
for i in $(seq 1 60); do [ "$("$ADB" -s emulator-5554 shell getprop sys.boot_completed | tr -d '\r')" = "1" ] && break; sleep 3; done

# 2) 安装签名 release APK
"$ADB" -s emulator-5554 install -r "$ART/app-release.apk"
#   期望：Performing Streamed Install → Success

# 3) 拉起 MainActivity，等待 5 秒让首帧渲染
"$ADB" -s emulator-5554 shell am start -n com.stownest.app/.MainActivity
sleep 5
"$ADB" -s emulator-5554 shell pidof com.stownest.app

# 4) logcat 断言（采样窗口 = 启动后 5 秒内的一次 -d 全量 dump；本次 1422 行）
"$ADB" -s emulator-5554 logcat -d | grep -c "FATAL EXCEPTION"    # 期望 0
"$ADB" -s emulator-5554 logcat -d | grep -c "chromium: ERROR"     # 期望 0

# 5) 首帧截图
"$ADB" -s emulator-5554 exec-out screencap -p > /tmp/01-first-frame.png

# 6) UI 树
"$ADB" -s emulator-5554 shell uiautomator dump /sdcard/ui.xml
"$ADB" -s emulator-5554 pull /sdcard/ui.xml /tmp/ui.xml

# 7) release 无远程调试硬门禁（期望 0）
"$ADB" -s emulator-5554 shell cat /proc/net/unix | grep -c webview_devtools

# 8) 收尾
"$ADB" -s emulator-5554 emu kill
"$ADB" devices   # 期望只剩表头
