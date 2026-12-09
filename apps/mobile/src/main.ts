import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { initFrontendTelemetry } from '@/services/telemetry';
import './style.css';

const app = createApp(App);
app.use(createPinia());
initFrontendTelemetry(app);
app.mount('#app');
