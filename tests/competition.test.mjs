// Competition lifecycle tests against a running dev server:  npm run dev  then  node tests/competition.test.mjs
// Creates a short test competition (opens now, closes in ~45 s, no grace) and walks it through
// ACTIVE -> COMPLETED: registration + contact privacy, best-score-per-player, tie-breaks,
// deadline enforcement, freezing, history, recovery codes and the admin winner workflow.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RunSim } from '../js/sim/RunSim.js';
import { createRng, SIM_VERSION } from '../js/sim/determinism.js';
import { botDecide } from './bot.js';

const BASE = process.env.BASE || 'http://localhost:5173';
const env = Object.fromEntries(readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const NET = `10.${Math.floor(Math.random() * 200) + 20}.${Math.floor(Math.random() * 200)}`;
const uniq = Date.now().toString(36).slice(-5);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, { method = 'GET', body, token, cookie, ip } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': ip || `${NET}.1` };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null), headers: res.headers };
}

let failures = 0;
const test = async (name, fn) => {
  try {
    await fn();
    console.log('  ok  ', name);
  } catch (e) {
    failures++;
    console.log('  FAIL', name, '\n      ', e.message);
  }
};

function play(seed, seconds, jitter = 0.3) {
  const sim = new RunSim(seed);
  const rand = createRng(seed ^ 0x77);
  while (!sim.crash && sim.tick < seconds * 120) {
    const a = botDecide(sim, rand, jitter);
    if (a) sim.queue(a);
    sim.step();
  }
  return { sim, payload: { simVersion: SIM_VERSION, endReason: sim.crash ? 'crash' : 'quit', inputs: sim.inputs, summary: sim.summary() } };
}

/** Start a run, play it locally for `seconds`, wait real time, submit. */
async function ranked(token, seconds) {
  const s = await call('/api/run?action=start', { method: 'POST', token, body: {} });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  const { sim, payload } = play(s.data.seed, seconds);
  await sleep(sim.seconds * 1000 + 200);
  const r = await call('/api/run?action=submit', { method: 'POST', token, body: { runId: s.data.runId, ...payload } });
  return { start: s.data, res: r.data, score: payload.summary.score };
}

// ---- admin + test competition
const login = await call('/api/admin?action=login', { method: 'POST', body: { password: env.ADMIN_PASSWORD }, ip: `${NET}.200` });
const cookie = login.headers.get('set-cookie')?.split(';')[0];
const startsAt = new Date(Date.now() - 5000).toISOString();
const endsAt = new Date(Date.now() + 45000).toISOString();
let compId;

await test('admin can schedule a competition; overlapping ones are refused', async () => {
  const r = await call('/api/admin?action=create-competition', { method: 'POST', cookie, body: { name: `Test Cup ${uniq}`, prizeLabel: '₦5,000', prizeAmount: 5000, startsAt, endsAt, graceSeconds: 0 } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  compId = r.data.id;
  const dup = await call('/api/admin?action=create-competition', { method: 'POST', cookie, body: { name: 'Overlap', prizeLabel: 'x', prizeAmount: 1, startsAt, endsAt } });
  assert.equal(dup.status, 409);
  const anon = await call('/api/admin?action=create-competition', { method: 'POST', body: { name: 'Nope', prizeLabel: 'x', prizeAmount: 1, startsAt, endsAt } });
  assert.equal(anon.status, 401);
});

await test('the seeded ₦5,000 challenge has the exact WAT schedule', async () => {
  const r = await call('/api/admin?action=competitions', { cookie });
  const c = r.data.competitions.find((x) => x.slug === 'weekly-2026-12-03');
  assert.ok(c, 'seeded competition missing');
  assert.equal(c.name, 'IMPOSSIBLE RUN ₦5,000 CHALLENGE');
  assert.equal(c.prize, '₦5,000');
  assert.equal(new Date(c.startsAt).toISOString(), '2026-12-02T23:00:00.000Z'); // 3 Dec 00:00 WAT
  assert.equal(new Date(c.endsAt).toISOString(), '2026-12-10T11:00:00.000Z'); // 10 Dec 12:00 WAT
});

const A = {};
const B = {};
await test('registration requires a contact method; usernames are unique (case-insensitive)', async () => {
  const none = await call('/api/player', { method: 'POST', body: { name: `Alpha ${uniq}` } });
  assert.equal(none.status, 400);
  const badWa = await call('/api/player', { method: 'POST', body: { name: `Alpha ${uniq}`, whatsapp: 'call me' } });
  assert.equal(badWa.status, 400);
  const a = await call('/api/player', { method: 'POST', body: { name: `Alpha ${uniq}`, whatsapp: '0801 234 5678', telegram: '@alpha_runner' } });
  assert.equal(a.status, 201, JSON.stringify(a.data));
  assert.match(a.data.recoveryCode, /^IR-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  Object.assign(A, { token: a.data.token, id: a.data.player.id, code: a.data.recoveryCode, name: a.data.player.name });
  const dup = await call('/api/player', { method: 'POST', body: { name: `ALPHA ${uniq}`, telegram: '@someone_else' }, ip: `${NET}.2` });
  assert.equal(dup.status, 409);
  const b = await call('/api/player', { method: 'POST', body: { name: `Bravo ${uniq}`, telegram: 't.me/bravo_runner' }, ip: `${NET}.3` });
  assert.equal(b.status, 201);
  Object.assign(B, { token: b.data.token, id: b.data.player.id });
  const me = await call('/api/player', { token: A.token });
  assert.equal(me.data.player.contact.whatsapp, '+2348012345678'); // normalised (0 -> +234)
});

await test('runs started now belong to the active competition (server clock)', async () => {
  const s = await call('/api/run?action=start', { method: 'POST', token: A.token, body: {} });
  assert.equal(s.data.competitionId, compId);
});

await test('verified runs enter the weekly leaderboard; best single run counts, no duplicates', async () => {
  const a1 = await ranked(A.token, 6);
  assert.equal(a1.res.status, 'verified', JSON.stringify(a1.res));
  assert.equal(a1.res.competition.counted, true);
  const b1 = await ranked(B.token, 4);
  const b2 = await ranked(B.token, 9);
  assert.equal(b2.res.status, 'verified');
  const lb = await call(`/api/leaderboard?view=weekly&id=${compId}`);
  const rowsB = lb.data.entries.filter((e) => e.playerId === B.id);
  assert.equal(rowsB.length, 1, 'one entry per player');
  assert.equal(rowsB[0].score, Math.max(b1.score, b2.score), 'highest single run, not a sum');
  const rowsA = lb.data.entries.filter((e) => e.playerId === A.id);
  assert.equal(rowsA[0].score, a1.score);
  // ranking order is score desc
  for (let i = 1; i < lb.data.entries.length; i++) assert.ok(lb.data.entries[i - 1].score >= lb.data.entries[i].score);
});

await test('public leaderboards never expose contact details', async () => {
  for (const v of ['competition', `weekly&id=${compId}`, 'alltime', 'history']) {
    const r = await call(`/api/leaderboard?view=${v}`);
    const s = JSON.stringify(r.data);
    assert.ok(!/whatsapp|telegram|other_contact|\+234|@alpha_runner|bravo_runner/i.test(s), `${v} leaks contact`);
  }
});

await test('featured competition shows ACTIVE state with server time', async () => {
  const r = await call('/api/leaderboard?view=competition');
  assert.equal(r.data.competition.id, compId);
  assert.equal(r.data.competition.state, 'ACTIVE');
  assert.ok(r.data.serverNow);
  assert.ok(r.data.top.length >= 2);
});

await test('my records: personal best, current standing', async () => {
  const r = await call('/api/leaderboard?view=me', { token: B.token });
  assert.equal(r.status, 200);
  assert.ok(r.data.personalBest.score > 0);
  assert.equal(r.data.current.id, compId);
  assert.ok(r.data.current.standing.rank >= 1);
  const anon = await call('/api/leaderboard?view=me');
  assert.equal(anon.status, 401);
});

await test('recovery code restores the identity and rotates secrets', async () => {
  const wrong = await call('/api/player', { method: 'POST', body: { action: 'recover', name: A.name, recoveryCode: 'IR-AAAA-BBBB-CCCC' }, ip: `${NET}.40` });
  assert.equal(wrong.status, 401);
  const r = await call('/api/player', { method: 'POST', body: { action: 'recover', name: A.name.toUpperCase(), recoveryCode: A.code.toLowerCase() }, ip: `${NET}.41` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.player.id, A.id, 'same permanent player id');
  const old = await call('/api/player', { token: A.token });
  assert.equal(old.status, 401, 'old device token is revoked');
  const reuse = await call('/api/player', { method: 'POST', body: { action: 'recover', name: A.name, recoveryCode: A.code }, ip: `${NET}.42` });
  assert.equal(reuse.status, 401, 'used code cannot be replayed');
  A.token = r.data.token;
});

let lateStart;
await test('deadline: after closing, new runs are not in the competition and late submissions do not count', async () => {
  lateStart = await call('/api/run?action=start', { method: 'POST', token: A.token, body: {} }); // started before the end...
  const wait = new Date(endsAt).getTime() - Date.now() + 1500;
  if (wait > 0) await sleep(wait);
  const after = await call('/api/run?action=start', { method: 'POST', token: B.token, body: {} });
  assert.equal(after.data.competitionId, null, 'no competition after the deadline');
  // ...but submitted after it (grace 0): still verified for all-time, not counted for the competition
  const { payload } = play(lateStart.data.seed, 40);
  const r = await call('/api/run?action=submit', { method: 'POST', token: A.token, body: { runId: lateStart.data.runId, ...payload } });
  assert.equal(r.data.competition.counted, false, JSON.stringify(r.data));
});

await test('competition completes and is frozen automatically; appears in history', async () => {
  const r = await call(`/api/leaderboard?view=weekly&id=${compId}`);
  assert.equal(r.data.competition.state, 'COMPLETED');
  assert.equal(r.data.competition.finalized, true);
  const h = await call('/api/leaderboard?view=history');
  const c = h.data.competitions.find((x) => x.id === compId);
  assert.ok(c && c.top.length >= 1, 'in history with its top 3');
});

await test('admin sees winner contact, confirms the winner and marks the prize paid (with audit)', async () => {
  const r = await call('/api/admin?action=competitions', { cookie });
  const c = r.data.competitions.find((x) => x.id === compId);
  assert.ok(c.finalTop?.length >= 1, 'final snapshot stored');
  assert.ok(c.winner && (c.winner.whatsapp || c.winner.telegram), 'winner contact visible to admin');
  const paidEarly = await call('/api/admin?action=winner', { method: 'POST', cookie, body: { competitionId: compId, action: 'paid' } });
  assert.equal(paidEarly.status, 409, 'cannot pay before confirming');
  const v = await call('/api/admin?action=winner', { method: 'POST', cookie, body: { competitionId: compId, action: 'verify', note: 'checked replay + WhatsApp' } });
  assert.equal(v.status, 200, JSON.stringify(v.data));
  const p = await call('/api/admin?action=winner', { method: 'POST', cookie, body: { competitionId: compId, action: 'paid', note: 'paid via transfer ref TEST' } });
  assert.equal(p.status, 200);
  const r2 = await call('/api/admin?action=competitions', { cookie });
  const c2 = r2.data.competitions.find((x) => x.id === compId);
  assert.ok(c2.winnerVerifiedAt && c2.prizePaidAt);
  const players = await call('/api/admin?action=players', { cookie });
  assert.ok(players.data.rows.some((x) => x.whatsapp === '+2348012345678'), 'admin player list includes contact');
});

await test('rejecting the winning run removes it from the standings', async () => {
  const lb = await call(`/api/leaderboard?view=weekly&id=${compId}`);
  const top = lb.data.entries[0];
  const rej = await call('/api/admin?action=review', { method: 'POST', cookie, body: { runId: top.runId, status: 'rejected', note: 'test' } });
  assert.equal(rej.status, 200);
  const lb2 = await call(`/api/leaderboard?view=weekly&id=${compId}`);
  const again = lb2.data.entries.find((e) => e.playerId === top.playerId);
  assert.ok(!again || again.runId !== top.runId, 'rejected run no longer counts');
});

console.log(failures ? `\n${failures} test(s) failed` : '\nall competition tests passed');
process.exit(failures ? 1 : 0);
