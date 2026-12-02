import { defineConfig, loadEnv } from 'vite';
import { cpSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { apiDevServer } from './server/vite-api-plugin.js';

const root = import.meta.dirname;

/**
 * Runtime assets (models / textures / audio) are loaded by URL from ./assets, so they are
 * served as-is in dev and copied verbatim into dist/assets on build.
 */
function copyRuntimeAssets() {
  return {
    name: 'copy-runtime-assets',
    apply: 'build',
    closeBundle() {
      const from = resolve(root, 'assets');
      const to = resolve(root, 'dist/assets');
      if (existsSync(from)) cpSync(from, to, { recursive: true });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Server-side secrets for the local API (never exposed to the browser: no VITE_ prefix).
  const env = loadEnv(mode, root, '');
  for (const k of ['DATABASE_URL', 'ADMIN_PASSWORD', 'ADMIN_SESSION_SECRET', 'IP_HASH_SALT', 'LOCAL_DB_DIR']) {
    if (env[k] && !process.env[k]) process.env[k] = env[k];
  }
  return {
    base: './',
    publicDir: false,
    server: {
      host: true, // expose on LAN so the game can be opened on a phone for mobile testing
      port: 5173,
      watch: { ignored: ['**/.data/**'] },
    },
    build: {
      target: 'es2020',
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        input: {
          main: resolve(root, 'index.html'),
          admin: resolve(root, 'admin.html'),
        },
      },
    },
    plugins: [copyRuntimeAssets(), apiDevServer(root)],
  };
});
