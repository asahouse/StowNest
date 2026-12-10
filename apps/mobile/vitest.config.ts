import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  test: {
    environment: 'happy-dom',
    globals: false,
    setupFiles: ['./src/__tests__/setup/vitest.setup.ts'],
    include: ['src/__tests__/**/*.spec.ts'],
    env: {
      TZ: 'Asia/Shanghai'
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/types/**', 'src/stores/**', 'src/components/**', 'src/engine/**']
    }
  }
});
