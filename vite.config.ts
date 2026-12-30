import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createApi } from './api.mjs';
import { postgresWorkspace } from './postgres.mjs';

export default defineConfig(({ mode }) => {
  const attach = (server: import('vite').ViteDevServer | import('vite').PreviewServer) => {
    const env = loadEnv(mode, process.cwd(), ['GEMINI_', 'DATABASE_URL', 'LUMINA_ACCESS_KEY', 'APP_ORIGIN']);
    if (env.DATABASE_URL) {
      if (env.APP_ORIGIN !== 'http://127.0.0.1:3000') throw Error('Use the isolated development environment on port 3000');
      server.middlewares.use(createApi(env, undefined, postgresWorkspace(env, true)));
    } else {
      server.middlewares.use(createApi(loadEnv(mode, process.cwd(), 'GEMINI_')));
    }
  };
  return {
    base: './',
    server: { port: 3000, strictPort: true, host: '127.0.0.1', cors: false, fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.data/**', '**/*.sqlite*'] } },
    preview: { port: 3000, strictPort: true, host: '127.0.0.1', cors: false },
    plugins: [react(), tailwindcss(), {
      name: 'lumina-local-api',
      configureServer: attach,
      configurePreviewServer: attach,
    }],
  };
});
