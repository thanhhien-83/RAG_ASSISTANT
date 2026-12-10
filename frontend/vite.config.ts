import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const gpt6LunaHostPlugin = () => ({
  name: 'gpt6luna-direct-chat-host-rewrite',
  configureServer(server: any) {
    server.middlewares.use((req: any, _res: any, next: any) => {
      const host = String(req.headers?.host || '').toLowerCase();
      if (
        host.startsWith('gpt6luna.') &&
        (req.url === '/' || req.url === '/index.html' || req.url?.startsWith('/?'))
      ) {
        req.url = '/direct-chat';
      }
      next();
    });
  },
});

export default defineConfig({
  plugins: [react(), gpt6LunaHostPlugin()],
  server: {
    host: '0.0.0.0',
    port: 80,
    strictPort: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    },
    // Cho phép truy cập từ mọi tên miền, IP LAN hoặc Cloudflare Tunnel của máy khách
    allowedHosts: true,
    proxy: {
      '/api/llm': {
        target: 'http://ai-engine:8000',
        changeOrigin: true,
        secure: false,
      },
      '/direct-chat': {
        target: 'http://ai-engine:8000',
        changeOrigin: true,
        secure: false,
      },
      '/api': {
        target: 'http://backend:3000',
        changeOrigin: true,
        secure: false,
      },
    },
    watch: {
      usePolling: true,
    },
  } as any,
});
