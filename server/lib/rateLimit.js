import { sql } from './db.js';
import { HttpError } from './http.js';

/**
 * Sliding-window rate limit stored in the database (serverless instances share no memory).
 * Counts events for `key` in the last `windowSec` seconds; throws 429 when `limit` is reached,
 * otherwise records the event.
 */
export async function rateLimit(key, limit, windowSec, message = 'Too many requests. Please slow down.') {
  const rows = await sql(
    `select count(*)::int as n from rate_events where key = $1 and created_at > now() - make_interval(secs => $2)`,
    [key, windowSec],
  );
  if (rows[0].n >= limit) throw new HttpError(429, message);
  await sql(`insert into rate_events (key) values ($1)`, [key]);
  // opportunistic cleanup so the table never grows without bound
  if (Math.random() < 0.02) await sql(`delete from rate_events where created_at < now() - interval '2 days'`);
}
