import { defineConfig } from 'vite';
import { cpSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Runtime assets (models / textures / audio) are loaded by URL from ./assets, so they are
 * served as-is in dev and copied verbatim into dist/assets on build.
 */
function copyRuntimeAssets() {
  return {
    name: 'copy-runtime-assets',
    apply: 'build',
    closeBundle() {
      const from = resolve(import.meta.dirname, 'assets');
      const to = resolve(import.meta.dirname, 'dist/assets');
      if (existsSync(from)) cpSync(from, to, { recursive: true });
    },
  };
}

export default defineConfig({
  base: './',
  publicDir: false,
  server: {
    host: true, // expose on LAN so the game can be opened on a phone for mobile testing
    port: 5173,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
  plugins: [copyRuntimeAssets()],
});
