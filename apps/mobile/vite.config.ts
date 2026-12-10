import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  build: {
    chunkSizeWarningLimit: 500,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-three',
              test: /[\\/]node_modules[\\/]three[\\/]/,
              priority: 40
            },
            {
              name: 'vendor-vue',
              test: /[\\/]node_modules[\\/](vue|@vue|pinia)[\\/]/,
              priority: 30
            },
            {
              name: 'vendor-telemetry',
              test: /[\\/]node_modules[\\/]skywalking-client-js[\\/]/,
              priority: 20
            },
            {
              name: 'vendor-icons',
              test: /[\\/]node_modules[\\/]lucide-vue-next[\\/]/,
              priority: 10
            }
          ]
        }
      }
    }
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true
      },
      '/browser': {
        target: 'http://localhost:12800',
        changeOrigin: true
      }
    }
  }
});
