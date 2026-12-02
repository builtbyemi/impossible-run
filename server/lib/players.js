import { sql } from './db.js';
import { HttpError } from './http.js';
import { sha256 } from './security.js';

/** Authenticate a player by the bearer token issued when they chose their name. */
export async function requirePlayer(req) {
  const h = req.headers.authorization || '';
  const m = /^Bearer ([A-Za-z0-9_-]{20,128})$/.exec(h);
  if (!m) throw new HttpError(401, 'Missing or malformed player token.');
  const rows = await sql(`select id, name, banned, created_at from players where token_hash = $1`, [sha256(m[1])]);
  if (!rows.length) throw new HttpError(401, 'Unknown player token. Please choose your name again.', { code: 'unknown_player' });
  if (rows[0].banned) throw new HttpError(403, 'This player has been suspended from the competition.');
  return rows[0];
}
