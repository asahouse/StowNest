import type { CapacitorConfig } from '@capacitor/cli';
import type { KeyboardResize, KeyboardStyle } from '@capacitor/keyboard';

// 本文件由 Capacitor CLI（Node）执行，但 apps/mobile 的 tsconfig 不含 @types/node。
// 只为用到的那一个字段声明类型：不引整个 @types/node，避免把 Node 全局类型带进 Vue 前端工程的类型检查。
declare const process: { env: Record<string, string | undefined> };

/**
 * debug-only 混合内容放行（issue #22 / QA-BUG-010）。
 *
 * 背景：页面源是 `https://localhost`（下面的 server.androidScheme = 'https'），而 debug 包的
 * API 是 `http://10.0.2.2:8080/api/v1`。Chromium 的混合内容策略会在**渲染进程内**拦掉这个请求
 * （`page.route()` 都拦不到），层 2 端侧验收只能额外架一台 8443 自签 TLS 反代来绕。
 *
 * 决定（PO，issue #22）：只让 **debug 构建**放行混合内容，release 一个字都不动：
 *   - 开关只由构建脚本 `scripts/android-build.mjs` 按 variant 注入：debug 注入 '1'，
 *     release 显式清空该变量（并用断言守住产物里的 capacitor.config.json）；
 *   - 默认值恒为 false —— 手动 `npx cap sync` / 直接 gradlew 组包都不会意外打开；
 *   - `androidScheme` 保持 'https'：改它会同时改掉 release 的 origin 与 CORS 白名单，
 *     风险远大于收益（见 issue 正文第 3 条）。
 */
const allowMixedContent = process.env.STOWNEST_ANDROID_ALLOW_MIXED_CONTENT === '1';

const config: CapacitorConfig = {
  appId: 'com.stownest.app',
  appName: '屋企 3D',
  webDir: 'dist',
  server: {
    androidScheme: 'https'
  },
  android: {
    // 显式写出 false（而不是省略）—— 让 release 产物里的开关是「可 grep 的 false」，
    // 审计时不必靠「字段不存在」来推断。
    allowMixedContent
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_stownest',
      iconColor: '#D46B43'
    },
    /**
     * issue #41 §1.6 / B 组 B1：键盘 / IME 避让。
     *
     * `resize: 'none'` 是**硬要求**：`resize: 'body'` 会在键盘动画期间反复改 `vh`，
     * 面板高度跟着抖。这里让 WebView 自身不 resize，键盘占多少由
     * `services/keyboardInset.ts` 从真实的 `keyboardWillShow/DidShow/WillHide/DidHide`
     * 事件写进 `html[data-kb="open"]` + `--kb-h`，再由 CSS 决定 5-Tab 隐藏 / 面板与保存条避让。
     *
     * `resizeOnFullScreen: false`：插件在 Android 上的「全屏下也帮你们 resize WebView」
     * workaround 会和 `--kb-h` 形成**双重避让**（面板既被顶起、又被压矮，键盘上方直接空出 2×键盘高）。
     * 本应用的避让只认一个机制（`--kb-h`），所以显式关掉它；
     * 同时 `AndroidManifest.xml` 的 MainActivity 写 `windowSoftInputMode="adjustNothing"`，
     * 两处必须同向修改，否则 Android 上窗口级 `adjustResize` 会再缩一次。
     *
     * `style: 'light'` 跟暖白底一致（插件只接受 DARK/LIGHT/DEFAULT，且该字段只对 iOS 生效）。
     */
    Keyboard: {
      resize: 'none' as KeyboardResize,
      style: 'LIGHT' as KeyboardStyle,
      resizeOnFullScreen: false
    }
  }
};

export default config;
