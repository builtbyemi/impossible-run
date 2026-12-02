import { route, send, readJson, clientIp, HttpError } from '../server/lib/http.js';
import { sql } from '../server/lib/db.js';
import { newToken, sha256, ipHash } from '../server/lib/security.js';
import { rateLimit } from '../server/lib/rateLimit.js';
import { requirePlayer } from '../server/lib/players.js';
import { validateName, nameKey, validateContact } from '../js/shared/validation.js';
import crypto from 'node:crypto';

/** Human-friendly one-time recovery code, e.g. IR-7KQ2-M9XD-4TPA (no 0/O/1/I confusion). */
function newRecoveryCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(12);
  let s = '';
  for (let i = 0; i < 12; i++) s += alphabet[bytes[i] % alphabet.length];
  return `IR-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Player identity.
 *   POST { name, whatsapp?, telegram?, other? }                 register -> { player, token, recoveryCode } (shown once)
 *   POST { action: 'rename', name }                  (Bearer)   change username
 *   POST { action: 'contact', whatsapp, telegram, other } (Bearer) update private contact details
 *   POST { action: 'recover', name, recoveryCode }              restore an identity on a new device -> new token + new code
 *   GET                                              (Bearer)   own profile (incl. own contact details)
 * Contact details are never returned by any public endpoint.
 */
export default route(['GET', 'POST'], async (req, res) => {
  if (req.method === 'GET') {
    const p = await requirePlayer(req);
    const rows = await sql(`select id, name, whatsapp, telegram, other_contact, created_at from players where id = $1`, [p.id]);
    const r = rows[0];
    return send(res, 200, { player: { id: r.id, name: r.name, createdAt: r.created_at, contact: { whatsapp: r.whatsapp, telegram: r.telegram, other: r.other_contact } } });
  }

  const body = await readJson(req);
  const ip = ipHash(clientIp(req));

  if (body.action === 'contact') {
    const p = await requirePlayer(req);
    const c = validateContact(body);
    if (!c.ok) throw new HttpError(400, c.error);
    await rateLimit(`contact:${p.id}`, 10, 24 * 3600, 'You can update your contact details 10 times per day.');
    await sql(`update players set whatsapp = $2, telegram = $3, other_contact = $4, updated_at = now() where id = $1`, [p.id, c.value.whatsapp, c.value.telegram, c.value.other]);
    return send(res, 200, { ok: true });
  }

  if (body.action === 'recover') {
    await rateLimit(`recover:${ip}`, 6, 3600, 'Too many recovery attempts from this network. Try again in an hour.');
    const v = validateName(body.name);
    if (!v.ok) throw new HttpError(400, 'Enter your exact username.');
    const code = normCode(body.recoveryCode);
    if (code.length !== 14) throw new HttpError(400, 'Recovery codes look like IR-XXXX-XXXX-XXXX.');
    const rows = await sql(`select id, name, recovery_hash, banned from players where name_key = $1`, [nameKey(v.name)]);
    const p = rows[0];
    if (!p || !p.recovery_hash || p.recovery_hash !== sha256(code)) {
      if (p) await rateLimit(`recover-player:${p.id}`, 10, 24 * 3600, 'Too many recovery attempts for this player. Contact the organiser.');
      throw new HttpError(401, 'Username or recovery code is incorrect.');
    }
    if (p.banned) throw new HttpError(403, 'This player has been suspended from the competition.');
    // rotate both secrets: old devices are signed out, the used code can't be replayed
    const token = newToken();
    const recoveryCode = newRecoveryCode();
    await sql(`update players set token_hash = $2, recovery_hash = $3, updated_at = now() where id = $1`, [p.id, sha256(token), sha256(normCode(recoveryCode))]);
    return send(res, 200, { player: { id: p.id, name: p.name }, token, recoveryCode });
  }

  const v = validateName(body.name);
  if (!v.ok) throw new HttpError(400, v.error);
  const key = nameKey(v.name);

  if (body.action === 'rename') {
    const p = await requirePlayer(req);
    await rateLimit(`rename:${p.id}`, 5, 24 * 3600, 'You can change your name 5 times per day.');
    const taken = await sql(`select id from players where name_key = $1 and id <> $2`, [key, p.id]);
    if (taken.length) throw new HttpError(409, 'That username is already taken.');
    const rows = await sql(`update players set name = $1, name_key = $2, updated_at = now() where id = $3 returning id, name`, [v.name, key, p.id]);
    return send(res, 200, { player: rows[0] });
  }

  // registration
  const c = validateContact(body);
  if (!c.ok) throw new HttpError(400, c.error);
  const taken = await sql(`select 1 from players where name_key = $1`, [key]);
  if (taken.length) throw new HttpError(409, 'That username is already taken. If it is yours, use "Restore my account".');
  await rateLimit(`player-create:${ip}`, 5, 3600, 'Too many new players from this network. Try again later.');
  const token = newToken();
  const recoveryCode = newRecoveryCode();
  try {
    const rows = await sql(
      `insert into players (name, name_key, token_hash, recovery_hash, ip_hash, whatsapp, telegram, other_contact)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id, name`,
      [v.name, key, sha256(token), sha256(normCode(recoveryCode)), ip, c.value.whatsapp, c.value.telegram, c.value.other],
    );
    return send(res, 201, { player: rows[0], token, recoveryCode });
  } catch (e) {
    if (String(e.code) === '23505' || /unique|duplicate/i.test(e.message)) throw new HttpError(409, 'That username is already taken.');
    throw e;
  }
});
