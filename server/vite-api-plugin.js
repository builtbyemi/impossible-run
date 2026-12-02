/**
 * Local development only: serves the Vercel functions in /api through Vite's dev server, so
 * `npm run dev` runs the full game + backend (with an embedded PostgreSQL unless DATABASE_URL is
 * set). On Vercel the same files run as Serverless Functions; this plugin is not used there.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function apiDevServer(root) {
  return {
    name: 'impossible-run-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost');
        const m = /^\/api\/([a-z-]+)$/.exec(url.pathname);
        if (!m) return next();
        try {
          const file = path.join(root, 'api', `${m[1]}.js`);
          // native import (not Vite SSR) so the embedded database is a single shared instance;
          // restart `npm run dev` after editing API code
          const mod = await import(pathToFileURL(file).href).catch((e) => {
            if (e.code !== 'ERR_MODULE_NOT_FOUND') console.error('[api-dev]', e);
            return null;
          });
          if (!mod?.default) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ error: 'Not found.' }));
          }
          req.query = Object.fromEntries(url.searchParams.entries());
          await mod.default(req, res);
        } catch (e) {
          console.error('[api-dev]', e);
          res.statusCode = 500;
          res.end(JSON.stringify({ error: 'Internal server error.' }));
        }
      });
    },
  };
}
