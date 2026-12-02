// End-to-end API tests against a running dev server:  npm run dev  then  node tests/api.test.mjs
// (uses ADMIN_PASSWORD from .env.local; BASE defaults to http://localhost:5173)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RunSim } from '../js/sim/RunSim.js';
import { createRng, SIM_VERSION } from '../js/sim/determinism.js';
import { botDecide } from './bot.js';

const BASE = process.env.BASE || 'http://localhost:5173';
const env = Object.fromEntries(
  readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || env.ADMIN_PASSWORD;
const uniq = Date.now().toString(36).slice(-5);
// unique fake client IPs per test run so per-network rate limits from earlier runs don't interfere
const NET = `10.${Math.floor(Math.random() * 200) + 20}`;

async function call(path, { method = 'GET', body, token, cookie, origin, ip } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': ip || `${NET}.0.1` };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  if (origin) headers.Origin = origin;
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, headers: res.headers };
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

/** Plays a run locally with the bot (human-like jitter) and builds the submission payload. */
function playLocally(seed, maxSeconds, jitter = 0.3, preferActions = false) {
  const sim = new RunSim(seed);
  const rand = createRng(seed ^ 0x55);
  while (!sim.crash && sim.tick < maxSeconds * 120) {
    const a = botDecide(sim, rand, jitter, preferActions);
    if (a) sim.queue(a);
    sim.step();
  }
  return {
    sim,
    payload: { simVersion: SIM_VERSION, endReason: sim.crash ? 'crash' : 'quit', inputs: sim.inputs, summary: sim.summary() },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const player = {};

await test('name validation rejects bad names', async () => {
  for (const name of ['ab', 'x'.repeat(17), '<script>', 'admin', '   ', 'bad"quote', 'a;DROP TABLE']) {
    const r = await call('/api/player', { method: 'POST', body: { name } });
    assert.equal(r.status, 400, `${JSON.stringify(name)} -> ${r.status}`);
  }
});

await test('create player returns a token once; duplicate names refused', async () => {
  const r = await call('/api/player', { method: 'POST', body: { whatsapp: '+2348012345678', name: `Tester ${uniq}` } });
  assert.equal(r.status, 201);
  assert.ok(r.data.token && r.data.player.id);
  Object.assign(player, { token: r.data.token, id: r.data.player.id });
  const dup = await call('/api/player', { method: 'POST', body: { whatsapp: '+2348012345678', name: `tester_${uniq}` }, ip: `${NET}.0.0.2` });
  assert.equal(dup.status, 409, 'look-alike name must be refused');
});

await test('rename works with token, fails without', async () => {
  const bad = await call('/api/player', { method: 'POST', body: { action: 'rename', name: `Hack ${uniq}` } });
  assert.equal(bad.status, 401);
  const ok = await call('/api/player', { method: 'POST', token: player.token, body: { action: 'rename', name: `Runner ${uniq}` } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.player.name, `Runner ${uniq}`);
});

await test('SQL injection attempts are inert', async () => {
  const r = await call(`/api/leaderboard?limit=1;drop%20table%20runs`);
  assert.equal(r.status, 200);
  const t = await call('/api/run?action=start', { method: 'POST', token: "x' or '1'='1-xxxxxxxxxxxxxx", body: {} });
  assert.equal(t.status, 401);
});

let legit;
await test('start run -> server seed; honest submission is verified and ranked', async () => {
  const s = await call('/api/run?action=start', { method: 'POST', token: player.token, body: {} });
  assert.equal(s.status, 201);
  assert.ok(s.data.runId && Number.isInteger(s.data.seed));
  const { payload, sim } = playLocally(s.data.seed, 25);
  await sleep(Math.max(0, sim.seconds * 1000 - 2500)); // honest players can't submit before the run could end
  legit = { runId: s.data.runId, payload };
  const r = await call('/api/run?action=submit', { method: 'POST', token: player.token, body: { runId: s.data.runId, ...payload } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'verified', JSON.stringify(r.data));
  assert.equal(r.data.score, payload.summary.score);
  assert.ok(r.data.rank >= 1);
});

await test('duplicate submission of the same run is refused', async () => {
  const r = await call('/api/run?action=submit', { method: 'POST', token: player.token, body: { runId: legit.runId, ...legit.payload } });
  assert.equal(r.status, 409);
});

await test('leaderboard shows the verified run', async () => {
  const r = await call('/api/leaderboard?limit=100');
  assert.equal(r.status, 200);
  assert.ok(r.data.entries.some((e) => e.playerId === player.id && e.score === legit.payload.summary.score));
});

await test('inflated score is rejected (replay mismatch)', async () => {
  const s = await call('/api/run?action=start', { method: 'POST', token: player.token, body: {} });
  const { payload, sim } = playLocally(s.data.seed, 8);
  await sleep(sim.seconds * 1000);
  payload.summary.score = 499_999;
  const r = await call('/api/run?action=submit', { method: 'POST', token: player.token, body: { runId: s.data.runId, ...payload } });
  assert.equal(r.data.status, 'rejected', JSON.stringify(r.data));
  assert.match(r.data.reasons.join(' '), /does not match/);
});

await test('fabricated input log (wrong seed) is rejected', async () => {
  const s = await call('/api/run?action=start', { method: 'POST', token: player.token, body: {} });
  // a long, valid-looking run played on a DIFFERENT seed (e.g. a pre-computed "perfect" run)
  let fake;
  for (let k = 1; k < 50; k++) {
    fake = playLocally((s.data.seed + k) >>> 0, 12, 0.3);
    if (fake.sim.distance > 150) break;
  }
  const { payload, sim } = fake;
  await sleep(sim.seconds * 1000);
  const r = await call('/api/run?action=submit', { method: 'POST', token: player.token, body: { runId: s.data.runId, ...payload } });
  assert.equal(r.data.status, 'rejected', JSON.stringify(r.data));
});

await test('submitting faster than real time is rejected', async () => {
  const s = await call('/api/run?action=start', { method: 'POST', token: player.token, body: {} });
  const { payload } = playLocally(s.data.seed, 30);
  const r = await call('/api/run?action=submit', { method: 'POST', token: player.token, body: { runId: s.data.runId, ...payload } });
  assert.equal(r.data.status, 'rejected', JSON.stringify(r.data));
  assert.match(r.data.reasons.join(' '), /faster than the run could have been played/);
});

await test('malformed payloads are rejected without crashing', async () => {
  const s = await call('/api/run?action=start', { method: 'POST', token: player.token, body: {} });
  const r = await call('/api/run?action=submit', { method: 'POST', token: player.token, body: { runId: s.data.runId, simVersion: SIM_VERSION, endReason: 'crash', inputs: [[5, 'X']], summary: { ticks: 10, score: 1, distance: 1, coins: 0 } } });
  assert.equal(r.data.status, 'rejected');
  const bad = await call('/api/run?action=submit', { method: 'POST', token: player.token, body: { runId: 'not-a-uuid' } });
  assert.equal(bad.status, 400);
});

await test("cannot submit another player's run", async () => {
  const other = await call('/api/player', { method: 'POST', body: { whatsapp: '+2348012345678', name: `Other ${uniq}` }, ip: `${NET}.0.0.9` });
  const s = await call('/api/run?action=start', { method: 'POST', token: player.token, body: {} });
  const r = await call('/api/run?action=submit', { method: 'POST', token: other.data.token, body: { runId: s.data.runId, ...legit.payload } });
  assert.equal(r.status, 404);
});

await test('bot-like perfectly regular timing is flagged, not verified', async () => {
  // zero jitter = a script reacting at exactly the same distance every time; retry until the
  // script survives long enough to produce a meaningful sample of reactions
  let s;
  let played;
  for (let k = 0; k < 30; k++) {
    s = await call('/api/run?action=start', { method: 'POST', token: player.token, body: {} });
    played = playLocally(s.data.seed, 90, 0, true);
    const n = (c) => played.payload.inputs.filter((i) => i[1] === c).length;
    if (played.sim.seconds > 40 && (n('D') >= 10 || n('U') >= 14)) break;
  }
  const { payload, sim } = played;
  await sleep(sim.seconds * 1000);
  const r = await call('/api/run?action=submit', { method: 'POST', token: player.token, body: { runId: s.data.runId, ...payload } });
  assert.equal(r.data.status, 'flagged', JSON.stringify(r.data));
});

await test('cross-site POST is blocked', async () => {
  const r = await call('/api/run?action=start', { method: 'POST', token: player.token, body: {}, origin: 'https://evil.example' });
  assert.equal(r.status, 403);
});

await test('admin endpoints require authentication', async () => {
  for (const a of ['stats', 'runs', 'players', 'run&id=' + legit.runId]) {
    const r = await call(`/api/admin?action=${a}`);
    assert.equal(r.status, 401, a);
  }
  const forged = await call('/api/admin?action=runs', { cookie: 'ir_admin=eyJzdWIiOiJhZG1pbiIsImV4cCI6OTk5OTk5OTk5OX0.forged' });
  assert.equal(forged.status, 401);
  const rev = await call('/api/admin?action=review', { method: 'POST', body: { runId: legit.runId, status: 'rejected' } });
  assert.equal(rev.status, 401);
});

let cookie;
await test('admin login: wrong password refused, right password works', async () => {
  const bad = await call('/api/admin?action=login', { method: 'POST', body: { password: 'nope' }, ip: `${NET}.9.9.9` });
  assert.equal(bad.status, 401);
  const ok = await call('/api/admin?action=login', { method: 'POST', body: { password: ADMIN_PASSWORD }, ip: `${NET}.9.9.8` });
  assert.equal(ok.status, 200);
  const sc = ok.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /SameSite=Strict/);
  cookie = sc.split(';')[0];
});

await test('admin can list, filter, search, inspect and review runs', async () => {
  const runs = await call(`/api/admin?action=runs&sort=score&status=verified&q=${encodeURIComponent(`Runner ${uniq}`)}`, { cookie });
  assert.equal(runs.status, 200);
  assert.ok(runs.data.rows.length >= 1);
  const sus = await call('/api/admin?action=runs&suspicious=1', { cookie });
  assert.ok(sus.data.rows.some((x) => x.status === 'rejected'));
  const detail = await call(`/api/admin?action=run&id=${legit.runId}`, { cookie });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.run.score, legit.payload.summary.score);
  const rv = await call('/api/admin?action=review', { method: 'POST', cookie, body: { runId: legit.runId, prizeStatus: 'denied', note: 'test review' } });
  assert.equal(rv.status, 200);
  assert.equal(rv.data.run.prize_status, 'denied');
  const players = await call('/api/admin?action=players&sort=best', { cookie });
  assert.ok(players.data.rows.length >= 1);
});

await test('admin login is rate limited', async () => {
  let last;
  for (let i = 0; i < 7; i++) last = await call('/api/admin?action=login', { method: 'POST', body: { password: 'wrong' }, ip: `${NET}.7.7.7` });
  assert.equal(last.status, 429);
});

await test('player creation is rate limited per network', async () => {
  let last;
  for (let i = 0; i < 7; i++) last = await call('/api/player', { method: 'POST', body: { whatsapp: '+2348012345678', name: `Spam${uniq}${i}` }, ip: `${NET}.6.6.6` });
  assert.equal(last.status, 429);
});

console.log(failures ? `\n${failures} test(s) failed` : '\nall API tests passed');
process.exit(failures ? 1 : 0);
