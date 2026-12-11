import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { initFrontendTelemetry } from '@/services/telemetry';
import { installFontScale } from '@/services/fontScale';
import './style.css';

// C 组 C7：原生 fontScale → clamp 100/115/130 → html[data-fs-scale]，必须在 mount 前写入，
// 否则首帧会先用 100% token 渲染再跳档。
installFontScale();

const app = createApp(App);
app.use(createPinia());
initFrontendTelemetry(app);
app.mount('#app');
