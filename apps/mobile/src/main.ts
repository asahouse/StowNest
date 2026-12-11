import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { initFrontendTelemetry } from '@/services/telemetry';
import { installFontScale } from '@/services/fontScale';
import { installKeyboardInset } from '@/services/keyboardInset';
import './style.css';

// C 组 C7：原生 fontScale → clamp 100/115/130 → html[data-fs-scale]，必须在 mount 前写入，
// 否则首帧会先用 100% token 渲染再跳档。
installFontScale();

// B 组 B1–B3：键盘 / IME 避让桥。原生平台里动态 import `@capacitor/keyboard`（不进主 chunk），
// 把真实的 keyboardWillShow/DidShow/WillHide/DidHide 写进 html[data-kb] + --kb-h；
// Web 预览里退回 visualViewport。启动不阻塞：拿到事件前 `--kb-h` 恒为 0px。
void installKeyboardInset();

const app = createApp(App);
app.use(createPinia());
initFrontendTelemetry(app);
app.mount('#app');
