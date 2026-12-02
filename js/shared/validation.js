/**
 * Validation rules shared by the browser (instant feedback) and the API (authoritative).
 */
export const NAME_MIN = 3;
export const NAME_MAX = 16;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]*[A-Za-z0-9]$/;
const RESERVED = ['admin', 'administrator', 'moderator', 'mod', 'system', 'impossiblerun', 'official', 'staff', 'support'];

/** Collapse whitespace and trim. Returns '' for non-strings. */
export function normalizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

/** Case-insensitive key used for uniqueness (so "Emma" and "emma " can't both exist). */
export function nameKey(name) {
  return normalizeName(name).toLowerCase().replace(/[ _.-]/g, '');
}

/** @returns {{ ok: boolean, name?: string, error?: string }} */
export function validateName(raw) {
  const name = normalizeName(raw);
  if (name.length < NAME_MIN) return { ok: false, error: `Use at least ${NAME_MIN} characters.` };
  if (name.length > NAME_MAX) return { ok: false, error: `Use at most ${NAME_MAX} characters.` };
  if (!NAME_RE.test(name)) return { ok: false, error: 'Letters, numbers, spaces, dots, dashes and underscores only (start and end with a letter or number).' };
  if (RESERVED.includes(nameKey(name))) return { ok: false, error: 'That name is reserved. Please choose another.' };
  return { ok: true, name };
}

/**
 * Contact details (private: admin-only). At least WhatsApp or Telegram is required so the
 * organiser can reach a winner. Returns normalised values.
 *   whatsapp: international number (+234…) or a wa.me link   -> stored as digits with leading +
 *   telegram: @username or t.me link                          -> stored as @username
 *   other:    optional https:// link (Instagram, X, Facebook…)
 */
export function validateContact({ whatsapp = '', telegram = '', other = '' } = {}) {
  const out = { whatsapp: null, telegram: null, other: null };
  const w = String(whatsapp || '').trim();
  const t = String(telegram || '').trim();
  const o = String(other || '').trim();
  if (w) {
    const m = /^(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com\/send\?phone=)\/?(\+?\d{7,15})/i.exec(w);
    const digits = (m ? m[1] : w).replace(/[\s()-]/g, '');
    if (!/^\+?\d{7,15}$/.test(digits)) return { ok: false, error: 'WhatsApp: enter a phone number like +2348012345678 or a wa.me link.' };
    out.whatsapp = digits.startsWith('+') ? digits : digits.startsWith('0') ? '+234' + digits.slice(1) : '+' + digits;
  }
  if (t) {
    const m = /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{5,32})\/?$/i.exec(t) || /^@?([A-Za-z0-9_]{5,32})$/.exec(t);
    if (!m) return { ok: false, error: 'Telegram: enter @username or a t.me link.' };
    out.telegram = '@' + m[1];
  }
  if (o) {
    if (o.length > 200 || !/^https:\/\/[^\s<>"']+\.[^\s<>"']+$/i.test(o)) return { ok: false, error: 'Other contact: enter a full https:// link (max 200 characters).' };
    out.other = o;
  }
  if (!out.whatsapp && !out.telegram) return { ok: false, error: 'Add a WhatsApp number or Telegram username so the organiser can reach you if you win.' };
  return { ok: true, value: out };
}

/** Legacy score milestone (still flagged for manual review on the server). */
export const CHALLENGE = {
  targetScore: 500000,
  prize: '₦2,000',
};
