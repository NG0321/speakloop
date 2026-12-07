import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Local development keeps the browser on one origin and forwards /api/* to the
// FastAPI backend described in api.md. No CORS preflight needed in dev.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
});
