import crypto from 'node:crypto';

export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** 256-bit random token, base64url. Given to the player once; only its hash is stored. */
export const newToken = () => crypto.randomBytes(32).toString('base64url');

/** Random 32-bit seed for a run (server-generated, unpredictable). */
export const newSeed = () => crypto.randomBytes(4).readUInt32BE(0);

export function timingSafeEqualStr(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Salted IP hash: lets us rate-limit and spot multi-accounting without storing raw IPs. */
export function ipHash(ip) {
  const salt = process.env.IP_HASH_SALT || process.env.ADMIN_SESSION_SECRET || 'impossible-run-dev-salt';
  return sha256(`${salt}:${ip}`).slice(0, 32);
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ------------------------------------------------------------------ admin sessions
const SESSION_TTL_S = 8 * 60 * 60;

function sessionSecret() {
  const s = process.env.ADMIN_SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('ADMIN_SESSION_SECRET must be set (at least 32 characters)');
  return s;
}

/** Stateless signed session: base64url(json).hmac — cannot be forged without the secret. */
export function signSession() {
  const payload = Buffer.from(JSON.stringify({ sub: 'admin', exp: Math.floor(Date.now() / 1000) + SESSION_TTL_S })).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  return { value: `${payload}.${sig}`, maxAge: SESSION_TTL_S };
}

export function verifySession(value) {
  if (typeof value !== 'string' || value.length > 512) return false;
  const [payload, sig] = value.split('.');
  if (!payload || !sig) return false;
  let expected;
  try {
    expected = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  } catch {
    return false;
  }
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.sub === 'admin' && data.exp > Date.now() / 1000;
  } catch {
    return false;
  }
}
