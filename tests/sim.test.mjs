// Determinism tests for the shared gameplay simulation:  node tests/sim.test.mjs
import assert from 'node:assert/strict';
import { RunSim, replay } from '../js/sim/RunSim.js';
import { dexp, createRng } from '../js/sim/determinism.js';
import { botDecide } from './bot.js';

let failures = 0;
const test = (name, fn) => {
  try {
    fn();
    console.log('  ok  ', name);
  } catch (e) {
    failures++;
    console.log('  FAIL', name, '\n      ', e.message);
  }
};

test('dexp matches Math.exp to 1e-14 relative', () => {
  for (const x of [-60, -12.3, -2, -0.5, -1e-6, 0.3, 1, 5, 20]) {
    const rel = Math.abs(dexp(x) - Math.exp(x)) / Math.exp(x);
    assert.ok(rel < 1e-14, `x=${x} rel=${rel}`);
  }
});

test('same seed => identical obstacle layout', () => {
  const a = new RunSim(12345);
  const b = new RunSim(12345);
  for (let i = 0; i < 3000; i++) {
    a.step();
    b.step();
  }
  assert.deepEqual(a.field.stats, b.field.stats);
  assert.equal(a.field.nextRowDist, b.field.nextRowDist);
});

test('different seeds => different layouts', () => {
  const a = new RunSim(1);
  const b = new RunSim(2);
  a.field.spawnAhead(2000);
  b.field.spawnAhead(2000);
  assert.notEqual(JSON.stringify(a.field.active.map((o) => o.type)), JSON.stringify(b.field.active.map((o) => o.type)));
});

test('a run with no input crashes early (game stays hard)', () => {
  const s = new RunSim(777);
  while (!s.crash && s.tick < 120 * 60) s.step();
  assert.ok(s.crash, 'expected a crash');
  assert.ok(s.distance < 600, `distance ${s.distance}`);
});

const playRun = (seed, maxTicks, jitter) => {
  const rand = createRng(seed ^ 0xabcdef);
  const s = new RunSim(seed);
  while (!s.crash && s.tick < maxTicks) {
    const a = botDecide(s, rand, jitter);
    if (a) s.queue(a);
    s.step();
  }
  return s;
};

test('bot run replays to the exact same result (bit-identical score)', () => {
  for (const seed of [42, 9001, 31337]) {
    const s = playRun(seed, 120 * 90, 0.06);
    const sum = s.summary();
    const r = replay(seed, s.inputs, s.tick, 10_000_000).sim.summary();
    assert.deepEqual(r, sum, `seed ${seed}`);
    assert.equal(replay(seed, s.inputs, s.tick, 1e9).sim.score, s.score);
  }
});

test('tampered inputs change the outcome', () => {
  const s = playRun(4242, 120 * 60, 0.05);
  const tampered = s.inputs.filter((_, i) => i % 3 !== 0);
  const r = replay(4242, tampered, s.tick, 1e9).sim.summary();
  assert.notDeepEqual(r, s.summary());
});

test('replay performance: 20 minutes of play verifies quickly', () => {
  const t0 = performance.now();
  const s = new RunSim(5);
  // no crash path: drive with the bot for up to 20 min of simulated time
  const rand = createRng(5);
  let ticks = 0;
  while (!s.crash && ticks < 120 * 60 * 20) {
    const a = botDecide(s, rand, 0);
    if (a) s.queue(a);
    s.step();
    ticks++;
  }
  const playMs = performance.now() - t0;
  const t1 = performance.now();
  replay(5, s.inputs, s.tick, 1e9);
  const ms = performance.now() - t1;
  console.log(`        simulated ${(s.tick / 120).toFixed(0)} s (${s.distance.toFixed(0)} m, score ${Math.floor(s.score)}) — replay took ${ms.toFixed(0)} ms (bot run ${playMs.toFixed(0)} ms)`);
  assert.ok(ms < 5000);
});

console.log(failures ? `\n${failures} test(s) failed` : '\nall simulation tests passed');
process.exit(failures ? 1 : 0);
