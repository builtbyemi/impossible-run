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

/*
 * Connection timeout budget (per request, only paid when the instance has no open connection):
 *   attempt 1: CONNECT_TIMEOUT_MS (3.5 s)  + backoff RETRY_BACKOFF_MS (0.25 s)
 *   attempt 2: CONNECT_TIMEOUT_MS (3.5 s)
 *   worst case ≈ 7.25 s, leaving ≥ 2.75 s for queries inside the 10 s limit of
 *   api/leaderboard.js and api/player.js (admin: 15 s, run: 30 s).
 * A healthy handshake from the same region as Supabase takes well under 1 s, so 3.5 s per attempt
 * is generous; the old single 8 s attempt left almost nothing for a retry.
 * Only connection establishment is retried — a query is never re-sent, so writes cannot duplicate.
 */
const CONNECT_TIMEOUT_MS = 3_500;
const CONNECT_ATTEMPTS = 2;
const RETRY_BACKOFF_MS = 250;

/** Safe description of the target: host + port only. Never the URL, user or password. */
function describeTarget(url) {
  try {
    const u = new URL(url);
    return { host: u.hostname, port: Number(u.port || 5432) };
  } catch {
    return { host: '(unparseable DATABASE_URL)', port: 0 };
  }
}

const AUTH_CODES = new Set(['28P01', '28000']); // invalid_password, invalid_authorization_specification

/**
 * Decide which phase a failed connection attempt reached:
 *   dns → tcp → tls → auth → ready.  Logged with timings, never with credentials.
 */
function classifyFailure(phases, err) {
  if (err && AUTH_CODES.has(err.code)) return 'AUTH_REJECTED';
  if (err && /tenant or user not found/i.test(err.message || '')) return 'AUTH_REJECTED';
  if (phases.authOk) return 'FAILED_AFTER_AUTH';
  if (phases.authStart) return 'AUTH_STALLED';
  if (phases.tls) return 'STARTUP_STALLED_AFTER_TLS';
  if (phases.tcp) return 'TLS_HANDSHAKE_FAILED';
  if (err && ['ENOTFOUND', 'EAI_AGAIN', 'ENODATA'].includes(err.code)) return 'DNS_FAILED';
  if (phases.dnsError) return 'DNS_FAILED';
  if (phases.dns == null) return 'DNS_PENDING_NO_TCP'; // lookup itself had not finished
  return 'TCP_CONNECT_FAILED';
}

function errSummary(err) {
  if (!err) return null;
  const cause = err.cause ? ` | cause: ${err.cause.code || ''} ${err.cause.message || ''}` : '';
  return `${err.code || ''} ${err.message || ''}${cause}`.trim();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function createPg() {
  const { default: pg } = await import('pg');
  const dns = await import('node:dns');
  const url = process.env.DATABASE_URL;
  const target = describeTarget(url);

  /** Client that records how far each connection attempt got (DNS / TCP / TLS / auth / ready). */
  class DiagnosticClient extends pg.Client {
    connect(callback) {
      const t0 = Date.now();
      const phases = {};
      const at = (name) => () => {
        if (phases[name] == null) phases[name] = Date.now() - t0;
      };
      // independent DNS probe so a resolution problem is visible even if the socket never opens
      dns.promises
        .lookup(target.host, { all: true })
        .then((a) => {
          phases.dns = Date.now() - t0;
          phases.addresses = a.map((x) => x.address);
        })
        .catch((e) => {
          phases.dnsError = e.code || 'ERR';
        });
      const con = this.connection;
      con.stream.once('connect', at('tcp'));
      con.once('sslconnect', at('tls'));
      con.once('authenticationSASL', at('authStart'));
      con.once('authenticationMD5Password', at('authStart'));
      con.once('authenticationCleartextPassword', at('authStart'));
      con.once('authenticationOk', at('authOk'));
      const done = (err) => {
        const ms = Date.now() - t0;
        if (err) {
          console.error(
            `[db] connect FAILED phase=${classifyFailure(phases, err)} host=${target.host} port=${target.port} ` +
              `after=${ms}ms timings=${JSON.stringify(phases)} error="${errSummary(err)}"`,
          );
        } else {
          console.info(`[db] connect OK host=${target.host} port=${target.port} in=${ms}ms timings=${JSON.stringify(phases)}`);
        }
      };
      if (typeof callback === 'function') {
        return super.connect((err) => {
          done(err);
          callback(err);
        });
      }
      return super.connect().then(
        () => done(null),
        (err) => {
          done(err);
          throw err;
        },
      );
    }
  }

  const pool = new pg.Pool({
    Client: DiagnosticClient,
    connectionString: url,
    // Fluid compute can run several requests on one instance; a small pool stops one slow
    // connection from blocking every concurrent request. The Supabase transaction pooler multiplexes.
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
  });
  // An idle connection dropped by the pooler (or by an instance freeze) emits 'error' on the pool;
  // without a listener that would crash the function.
  pool.on('error', (err) => console.error(`[db] idle connection error: ${errSummary(err)}`));
  console.info(`[db] postgres pool created host=${target.host} port=${target.port} DATABASE_URL=present`);

  async function query(text, params) {
    let client;
    for (let attempt = 1; ; attempt++) {
      try {
        client = await pool.connect();
        break;
      } catch (err) {
        if (attempt >= CONNECT_ATTEMPTS) {
          console.error(`[db] giving up after ${attempt} connection attempts`);
          throw err;
        }
        console.warn(`[db] connection attempt ${attempt} failed, retrying in ${RETRY_BACKOFF_MS}ms`);
        await sleep(RETRY_BACKOFF_MS);
      }
    }
    try {
      return await client.query(text, params);
    } catch (err) {
      // log the error class only: messages/detail can echo parameter values (player data)
      console.error(`[db] query FAILED code=${err.code || 'n/a'} severity=${err.severity || 'n/a'} routine=${err.routine || 'n/a'}`);
      // A PostgreSQL error (5-char SQLSTATE such as 23505) leaves the connection healthy: reuse it.
      // Anything else (ECONNRESET, timeout, ...) means the socket is unusable: destroy it.
      client.release(/^[0-9A-Z]{5}$/.test(err.code || '') ? undefined : err);
      client = null;
      throw err;
    } finally {
      client?.release();
    }
  }

  return { query, kind: 'postgres' };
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
