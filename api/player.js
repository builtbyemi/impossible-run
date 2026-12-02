import { route, send, readJson, clientIp, HttpError } from '../server/lib/http.js';
import { sql } from '../server/lib/db.js';
import { newToken, sha256, ipHash } from '../server/lib/security.js';
import { rateLimit } from '../server/lib/rateLimit.js';
import { requirePlayer } from '../server/lib/players.js';
import { validateName, nameKey } from '../js/shared/validation.js';

/**
 * POST /api/player                      { name }                -> create a player, returns a secret token (once)
 * POST /api/player  (Bearer token)      { action: 'rename', name } -> change display name
 * GET  /api/player  (Bearer token)                              -> who am I
 */
export default route(['GET', 'POST'], async (req, res) => {
  if (req.method === 'GET') {
    const p = await requirePlayer(req);
    return send(res, 200, { player: { id: p.id, name: p.name } });
  }

  const body = await readJson(req);
  const ip = ipHash(clientIp(req));
  const v = validateName(body.name);
  if (!v.ok) throw new HttpError(400, v.error);
  const key = nameKey(v.name);

  if (body.action === 'rename') {
    const p = await requirePlayer(req);
    await rateLimit(`rename:${p.id}`, 5, 24 * 3600, 'You can change your name 5 times per day.');
    const taken = await sql(`select id from players where name_key = $1 and id <> $2`, [key, p.id]);
    if (taken.length) throw new HttpError(409, 'That name is already taken.');
    const rows = await sql(`update players set name = $1, name_key = $2, updated_at = now() where id = $3 returning id, name`, [v.name, key, p.id]);
    return send(res, 200, { player: rows[0] });
  }

  await rateLimit(`player-create:${ip}`, 5, 3600, 'Too many new players from this network. Try again later.');
  const token = newToken();
  try {
    const rows = await sql(
      `insert into players (name, name_key, token_hash, ip_hash) values ($1, $2, $3, $4) returning id, name`,
      [v.name, key, sha256(token), ip],
    );
    return send(res, 201, { player: rows[0], token });
  } catch (e) {
    if (String(e.code) === '23505' || /unique|duplicate/i.test(e.message)) throw new HttpError(409, 'That name is already taken.');
    throw e;
  }
});
