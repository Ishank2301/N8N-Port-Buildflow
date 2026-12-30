import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createApi } from './api.mjs';

export default defineConfig(({ mode }) => {
  const attach = (server: import('vite').ViteDevServer | import('vite').PreviewServer) => {
    server.middlewares.use(createApi(loadEnv(mode, process.cwd(), 'GEMINI_')));
  };
  return {
    base: './',
    server: { port: 3000, host: '127.0.0.1', cors: false, fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.data/**', '**/*.sqlite*'] } },
    preview: { host: '127.0.0.1', cors: false },
    plugins: [react(), tailwindcss(), {
      name: 'lumina-local-api',
      configureServer: attach,
      configurePreviewServer: attach,
    }],
  };
});
