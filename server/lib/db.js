/**
 * Database access. Every query is parameterised ($1, $2 …) — user input is never concatenated
 * into SQL, which rules out SQL injection.
 *
 * Production (Vercel): node-postgres connected to Supabase with the server-only DATABASE_URL
 *   (use the Supabase "Transaction pooler" connection string, port 6543).
 * Local development / tests: when DATABASE_URL is missing and we're not in production, an
 *   embedded PostgreSQL (PGlite) is used, initialised from supabase/schema.sql.
 */
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let dbPromise = null;

function isProduction() {
  return process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
}

async function createPg() {
  const { default: pg } = await import('pg');
  const url = process.env.DATABASE_URL;
  const pool = new pg.Pool({
    connectionString: url,
    max: 1, // one connection per serverless instance; the Supabase pooler multiplexes
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 8_000,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
  });
  return { query: (text, params) => pool.query(text, params), kind: 'postgres' };
}

async function createLocal() {
  // computed specifier so Vercel's bundler never ships the dev-only embedded database
  const spec = ['@electric-sql', 'pglite'].join('/');
  const { PGlite } = await import(spec);
  const dir = process.env.LOCAL_DB_DIR === 'memory' ? undefined : process.env.LOCAL_DB_DIR || path.join(root, '.data', 'pglite');
  if (dir) await mkdir(dir, { recursive: true });
  const db = new PGlite(dir);
  const schema = await readFile(path.join(root, 'supabase', 'schema.sql'), 'utf8');
  await db.exec(schema);
  console.info(`[db] using local embedded PostgreSQL (${dir || 'in-memory'})`);
  return { query: (text, params) => db.query(text, params), kind: 'pglite' };
}

export function getDb() {
  if (!dbPromise) {
    if (process.env.DATABASE_URL) dbPromise = createPg();
    else if (isProduction()) dbPromise = Promise.reject(new Error('DATABASE_URL is not configured'));
    else dbPromise = createLocal();
    dbPromise.catch(() => {
      dbPromise = null; // allow a retry on the next request
    });
  }
  return dbPromise;
}

/** Run a parameterised query and return its rows. */
export async function sql(text, params = []) {
  const db = await getDb();
  const res = await db.query(text, params);
  return res.rows;
}
