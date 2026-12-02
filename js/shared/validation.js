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

/** Prize challenge shown in the game and enforced (as "needs review") on the server. */
export const CHALLENGE = {
  targetScore: 500000,
  prize: '₦2,000',
};
