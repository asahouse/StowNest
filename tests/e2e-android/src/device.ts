/**
 * 设备连接层：把「真机壳 / 模拟器」的全部操作收敛到一个可复用的控制器上。
 *
 * 设计要点：
 * - 只用全路径 adb（任务环境 PATH 里没有 adb/emulator）；
 * - 每个动作都有显式超时，避免挂死（开机轮询硬上限 180s，禁用长 sleep 循环）；
 * - 所有 adb 调用都走 `execFileSync` 并带 `timeout`，超时直接抛错由用例层收口。
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import {
  ADB,
  APK_PATH,
  APP_ACTIVITY,
  APP_ID,
  assertSdkPresent,
  CDP_PORT,
  EVIDENCE_DIR
} from './env';

/** 同步 sleep（开机轮询用，避免 shell sleep 循环把命令拖长）。 */
function sleepSync(ms: number): void {
  const shared = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(shared), 0, 0, ms);
}

export interface AdbResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

export class DeviceController {
  readonly serial: string;

  constructor(serial = process.env.STOWNEST_DEVICE_SERIAL ?? '') {
    assertSdkPresent();
    if (!serial) {
      const list = this.rawAdb(['devices']);
      const line = list.stdout
        .split(/\r?\n/)
        .find((l) => /\tdevice$/.test(l.trim()));
      if (!line) {
        throw new Error('没有已连接的设备，请先启动 AVD（emulator -avd Medium_Phone_API_37.0）');
      }
      serial = line.split('\t')[0].trim();
    }
    this.serial = serial;
  }

  private rawAdb(args: string[], timeoutMs = 60_000): AdbResult {
    const res = spawnSync(ADB, ['-s', this.serial, ...args], {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024
    });
    return {
      ok: res.status === 0,
      stdout: res.stdout ?? '',
      stderr: res.stderr ?? ''
    };
  }

  adb(args: string[], timeoutMs = 60_000): string {
    const res = this.rawAdb(args, timeoutMs);
    if (!res.ok) {
      throw new Error(`adb ${args.join(' ')} 失败: ${res.stderr || res.stdout}`);
    }
    return res.stdout;
  }

  adbSafe(args: string[], timeoutMs = 60_000): AdbResult {
    return this.rawAdb(args, timeoutMs);
  }

  /** 开机轮询：最多 180s（硬上限），每 5s 一次，返回实际耗时毫秒。 */
  waitForBoot(limitMs = 180_000): number {
    const started = Date.now();
    while (Date.now() - started < limitMs) {
      const probe = this.rawAdb(['shell', 'getprop', 'sys.boot_completed'], 15_000);
      if (probe.stdout.trim() === '1') {
        return Date.now() - started;
      }
      sleepSync(5_000);
    }
    throw new Error(`等待 sys.boot_completed=1 超过 ${limitMs}ms`);
  }

  installApk(apkPath = APK_PATH): string {
    return this.adb(['install', '-r', apkPath], 300_000).trim();
  }

  uninstall(): string {
    return this.adb(['uninstall', APP_ID], 120_000).trim();
  }

  /** 拉起 MainActivity 并轮询等到进程 pid（最多 15s，轮询而不是死等）。 */
  startApp(): number {
    this.adbSafe(['shell', 'am', 'start', '-n', APP_ACTIVITY], 60_000);
    for (let i = 0; i < 15; i += 1) {
      const pid = this.pid();
      if (pid > 0) return pid;
      sleepSync(1_000);
    }
    return 0;
  }

  stopApp(): void {
    this.adbSafe(['shell', 'am', 'force-stop', APP_ID], 60_000);
  }

  pid(): number {
    // `pidof` 在进程不存在时退出码非 0，这里按「查不到=0」处理，让调用方自己决定是否等
    const out = this.adbSafe(['shell', 'pidof', APP_ID], 30_000).stdout.trim();
    return Number(out.split(/\s+/)[0] ?? 0) || 0;
  }

  /** WebView devtools socket 名（debug 包才存在；release 包应恒为空）。 */
  devtoolsSocket(): string {
    const out = this.adbSafe(['shell', 'cat /proc/net/unix'], 30_000).stdout;
    const match = out.match(/webview_devtools_remote_(\d+)/);
    return match ? `webview_devtools_remote_${match[1]}` : '';
  }

  /** `adb forward tcp:<port> localabstract:webview_devtools_remote_<pid>` */
  forwardDevtools(port = CDP_PORT): { socket: string; endpoint: string } {
    const socket = this.devtoolsSocket();
    if (!socket) {
      throw new Error('设备上没有 webview_devtools_remote_* socket：debug 包的 WebView 调试未开启？');
    }
    this.adb(['forward', `tcp:${port}`, `localabstract:${socket}`], 30_000);
    return { socket, endpoint: `http://127.0.0.1:${port}` };
  }

  removeForwards(): void {
    this.adbSafe(['forward', '--remove-all'], 30_000);
  }

  /**
   * 真机输入路径：`adb shell input text`。
   * 注意：Android 的 input text 只支持 ASCII（空格需转义成 %s），中文会静默失败——
   * 中文场景必须走替代路径（见 specs 里 A6 的说明）。
   */
  inputText(text: string): void {
    const escaped = text.replace(/ /g, '%s');
    this.adb(['shell', 'input', 'text', escaped], 30_000);
  }

  inputKeyevent(code: string | number): void {
    this.adb(['shell', 'input', 'keyevent', String(code)], 30_000);
  }

  tap(x: number, y: number): void {
    this.adb(['shell', 'input', 'tap', String(x), String(y)], 30_000);
  }

  /** 覆盖显示密度分辨率（宽屏/平板验证），传 'reset' 还原。 */
  wmSize(value: string): string {
    const args = value === 'reset' ? ['shell', 'wm', 'size', 'reset'] : ['shell', 'wm', 'size', value];
    return this.adb(args, 30_000).trim();
  }

  wmSizeCurrent(): string {
    return this.adb(['shell', 'wm', 'size'], 30_000).trim();
  }

  screenSize(): { width: number; height: number } {
    const out = this.adb(['shell', 'wm', 'size'], 30_000);
    const override = out.match(/Override size:\s*(\d+)x(\d+)/);
    if (override) return { width: Number(override[1]), height: Number(override[2]) };
    const physical = out.match(/Physical size:\s*(\d+)x(\d+)/);
    if (!physical) throw new Error(`无法解析 wm size 输出: ${out}`);
    return { width: Number(physical[1]), height: Number(physical[2]) };
  }

  logcatClear(): void {
    this.adbSafe(['logcat', '-c'], 30_000);
  }

  logcatDump(): string {
    return this.adbSafe(['logcat', '-d'], 120_000).stdout;
  }

  /** 失败三件套之一：logcat 相关片段（注意 Android 日志形态是 `E chromium:`）。 */
  logcatErrors(): { fatal: number; chromiumError: number; androidRuntime: number; excerpt: string } {
    const dump = this.logcatDump();
    const lines = dump.split(/\r?\n/);
    const excerpt = lines
      .filter((l) => /E chromium|FATAL|AndroidRuntime/.test(l))
      .slice(0, 80)
      .join('\n');
    return {
      fatal: lines.filter((l) => l.includes('FATAL EXCEPTION')).length,
      chromiumError: lines.filter((l) => / E chromium\s*:/.test(l)).length,
      androidRuntime: lines.filter((l) => l.includes('AndroidRuntime')).length,
      excerpt
    };
  }

  /** 失败三件套之二：`adb exec-out screencap -p`。 */
  screencap(name: string): string {
    const target = `${EVIDENCE_DIR}/${name}.png`;
    mkdirSync(dirname(target), { recursive: true });
    const res = spawnSync(ADB, ['-s', this.serial, 'exec-out', 'screencap', '-p'], {
      encoding: 'buffer',
      timeout: 120_000,
      maxBuffer: 64 * 1024 * 1024
    });
    if (res.status !== 0 || !res.stdout?.length) {
      throw new Error(`screencap 失败: ${res.stderr?.toString() ?? 'no data'}`);
    }
    writeFileSync(target, res.stdout);
    return target;
  }

  dumpsys(...args: string[]): string {
    return this.adbSafe(['shell', 'dumpsys', ...args], 60_000).stdout;
  }

  /** 通知渠道核对（层 2 A11 / 通知真后端用例）。 */
  notificationChannels(): string {
    return this.dumpsys('notification', '--noredact');
  }

  /** 已排入系统的 AlarmManager 计划（临期提醒是每日 09:00 重复闹钟）。 */
  scheduledAlarms(): string {
    return this.dumpsys('alarm');
  }

  appopsState(op: string): string {
    return this.adbSafe(['shell', 'appops', 'get', APP_ID, op], 30_000).stdout.trim();
  }

  grantNotifications(): void {
    this.adbSafe(['shell', 'pm', 'grant', APP_ID, 'android.permission.POST_NOTIFICATIONS'], 30_000);
  }
  revokeNotifications(): void {
    this.adbSafe(['shell', 'pm', 'revoke', APP_ID, 'android.permission.POST_NOTIFICATIONS'], 30_000);
  }

  /**
   * 系统权限弹窗（GrantPermissionsActivity）抢焦点时，adb 按键/文本会全部打到弹窗上，
   * WebView 里的输入一个字都进不去（层 2 实测：A5 第 2、3 个用例因此「输入为空」）。
   * 这里用 uiautomator 找到「允许」并点掉，返回是否处理过弹窗。
   */
  resolvePermissionDialog(): boolean {
    const focus = this.currentFocus();
    if (!/permissioncontroller|GrantPermissions|settings/i.test(focus)) return false;
    this.adbSafe(['shell', 'uiautomator', 'dump', '/sdcard/qa-ui.xml'], 60_000);
    const xml = this.adbSafe(['shell', 'cat', '/sdcard/qa-ui.xml'], 60_000).stdout;
    const match = xml.match(/text="(允许|Allow|仅在使用中允许|允许所有)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (match) {
      const [, label, x1, y1, x2, y2] = match;
      const cx = Math.round((Number(x1) + Number(x2)) / 2);
      const cy = Math.round((Number(y1) + Number(y2)) / 2);
      this.tap(cx, cy);
      return true;
    }
    return false;
  }

  /** 把 app 拉回前台（对齐 AVD 状态，避免系统弹窗占焦点）。 */
  ensureAppForeground(): void {
    const focus = this.currentFocus();
    if (focus.includes(APP_ID)) return;
    this.adbSafe(['shell', 'am', 'start', '-n', APP_ACTIVITY], 60_000);
  }

  /**
   * Android 12+ 的 `SCHEDULE_EXACT_ALARM` 默认是「拒绝」：入库带 `expireDays<=30` 的物品会排每日 09:00
   * 临期提醒，`@capacitor/local-notifications` 在精确闹钟未授权时会**跳到系统「闹钟和提醒」设置页**
   * （`com.android.settings/.spa.SpaActivity`）——那会抢焦点、让 WebView 停止合成，CDP 截图直接挂死。
   * 这里用 appops 预授权（等价用户在系统设置里打开开关），是设备环境准备，不改产品代码。
   */
  grantExactAlarms(): string {
    const set = this.adbSafe(
      ['shell', 'appops', 'set', APP_ID, 'SCHEDULE_EXACT_ALARM', 'allow'],
      30_000
    );
    return `${set.stdout.trim()}${set.stderr.trim()}`.trim();
  }

  exactAlarmsState(): string {
    return this.adbSafe(['shell', 'appops', 'get', APP_ID, 'SCHEDULE_EXACT_ALARM'], 30_000).stdout.trim();
  }

  /**
   * 系统设置页/权限页抢到前台时按返回键退回 App（幂等）。
   * 说明：`ensureAppForeground()` 只是重新拉起 MainActivity，遇到「设置页在前台同进程栈」时
   * 仍可能被设置页盖住，所以先 BACK 再检查一次前台 Activity。
   */
  dismissSettingsPage(): boolean {
    const focus = this.currentFocus();
    if (!/com\.android\.settings|permissioncontroller|GrantPermissions/i.test(focus)) return false;
    this.adbSafe(['shell', 'input', 'keyevent', '4'], 30_000);
    sleepSync(600);
    this.ensureAppForeground();
    return true;
  }

  /** 断网/恢复：飞行模式开关（模拟器上比 svc wifi/data 更彻底）。 */
  setAirplaneMode(on: boolean): AdbResult {
    return this.adbSafe(['shell', 'cmd', 'connectivity', 'airplane-mode', on ? 'enable' : 'disable'], 30_000);
  }

  setWifiData(enabled: boolean): AdbResult {
    const state = enabled ? 'enable' : 'disable';
    const wifi = this.adbSafe(['shell', 'svc', 'wifi', state], 30_000);
    const data = this.adbSafe(['shell', 'svc', 'data', state], 30_000);
    return { ok: wifi.ok && data.ok, stdout: `${wifi.stdout}${data.stdout}`, stderr: `${wifi.stderr}${data.stderr}` };
  }

  shutdown(): string {
    return this.adbSafe(['emu', 'kill'], 60_000).stdout.trim();
  }

  /** 当前 Activity 栈关键行（验证 shell 仍在 App 内，而不是掉到浏览器/系统页）。 */
  currentFocus(): string {
    const out = this.dumpsys('activity', 'activities');
    const line = out.split(/\r?\n/).find((l) => l.includes('mResumedActivity') || l.includes('topResumedActivity'));
    return line?.trim() ?? '';
  }
}
