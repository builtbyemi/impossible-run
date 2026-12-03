// Determinism tests for the shared gameplay simulation:  node tests/sim.test.mjs
import assert from 'node:assert/strict';
import { RunSim, replay } from '../js/sim/RunSim.js';
import { dexp, createRng } from '../js/sim/determinism.js';
import { botDecide } from './bot.js';
import { speedAt, difficultyAt, rowGapAt, comboGapAt, recoveryAt, stageAt } from '../js/sim/ObstacleField.js';
import { RUN, DIFFICULTY } from '../js/config.js';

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

test('difficulty rises with distance (speed + density) and keeps rising past 10 km', () => {
  const pts = [0, 500, 2000, 5000, 10000, 20000, 40000];
  for (let i = 1; i < pts.length; i++) {
    assert.ok(speedAt(pts[i]) > speedAt(pts[i - 1]), `speed ${pts[i]}`);
    if (pts[i] <= 20000) assert.ok(difficultyAt(pts[i]) > difficultyAt(pts[i - 1]), `difficulty ${pts[i]}`);
  }
  // no sudden jumps: speed changes by < 0.05 m/s per metre anywhere
  for (let d = 0; d < 30000; d += 10) assert.ok(Math.abs(speedAt(d + 10) - speedAt(d)) < 0.5);
});

test('every generated row (0–30 km, 200 seeds) leaves an escape lane', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const s = new RunSim(seed);
    const rows = new Map();
    s.field.onSpawn = (o) => {
      const start = Math.round((o.at - o.def.len / 2) * 1000);
      if (!rows.has(start)) rows.set(start, []);
      rows.get(start).push(o);
    };
    s.field.spawnAhead(30000);
    for (const [start, obs] of rows) {
      const blocked = [false, false, false];
      for (const o of obs) {
        if (o.def.kind !== 'dodge') continue;
        if (o.lane < 0) blocked.fill(true);
        else blocked[o.lane] = true;
      }
      assert.ok(blocked.includes(false), `seed ${seed}: unavoidable row at ${start / 1000} m`);
    }
  }
});

test('the high-speed zone (12 km+) is survivable by the autopilot for a while', () => {
  let best = 0;
  for (const seed of [3, 5, 8, 13]) {
    const s = new RunSim(seed);
    s.distance = 12000;
    s.field.nextRowDist = 12080;
    s.speed = 32;
    const rand = createRng(seed);
    while (!s.crash && s.tick < 120 * 60) {
      const a = botDecide(s, rand, 0.04);
      if (a) s.queue(a);
      s.step();
    }
    best = Math.max(best, s.distance - 12000);
  }
  console.log(`        autopilot covered up to ${best.toFixed(0)} m beyond 12 km`);
  assert.ok(best > 500);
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

// ------------------------------------------------------------------ v3: progression + oncoming traffic
test('speed, row spacing and recovery change smoothly and keep tightening (no plateau)', () => {
  const pts = [0, 1000, 3000, 6000, 10000, 20000, 30000, 40000];
  for (let i = 1; i < pts.length; i++) {
    assert.ok(rowGapAt(pts[i]) < rowGapAt(pts[i - 1]), `row gap ${pts[i]}`);
    assert.ok(recoveryAt(pts[i]) <= recoveryAt(pts[i - 1]), `recovery ${pts[i]}`);
    assert.ok(comboGapAt(pts[i]) <= comboGapAt(pts[i - 1]), `combo gap ${pts[i]}`);
  }
  assert.ok(speedAt(60000) > speedAt(40000) && speedAt(1e6) === RUN.maxSpeed);
  for (let d = 0; d < 60000; d += 5) {
    assert.ok(Math.abs(speedAt(d + 5) - speedAt(d)) < 0.05, `speed jump at ${d}`);
    assert.ok(Math.abs(rowGapAt(d + 5) - rowGapAt(d)) < 0.01, `gap jump at ${d}`);
  }
  // stages are ordered and announced in sequence
  let last = 0;
  for (let d = 0; d < 40000; d += 50) {
    const s = stageAt(d);
    assert.ok(s === last || s === last + 1);
    last = s;
  }
  assert.equal(DIFFICULTY.stages[stageAt(500)].name, 'EARLY');
  assert.equal(DIFFICULTY.stages[stageAt(12000)].name, 'EXTREME');
});

test('reaction time between rows never drops below the safety floor (0–40 km, 60 seeds)', () => {
  let tightest = Infinity;
  for (let seed = 1; seed <= 60; seed++) {
    const s = new RunSim(seed);
    const rows = new Map();
    s.field.onSpawn = (o) => {
      const start = o.at - o.def.len / 2;
      const key = Math.round(start * 1000);
      const r = rows.get(key) || { start, end: start };
      r.end = Math.max(r.end, o.at + o.def.len / 2);
      rows.set(key, r);
    };
    s.field.spawnAhead(40000);
    const list = [...rows.values()].sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++) {
      const secs = (list[i].start - list[i - 1].end) / speedAt(list[i].start);
      tightest = Math.min(tightest, secs);
      assert.ok(secs > Math.min(DIFFICULTY.minRowGap, DIFFICULTY.minComboGap) * 0.96, `seed ${seed}: ${secs.toFixed(3)} s at ${list[i].start.toFixed(0)} m`);
    }
  }
  console.log(`        tightest gap between rows: ${tightest.toFixed(3)} s`);
});

test('oncoming vehicles drive toward the runner and arrive exactly at their meeting point', () => {
  for (const seed of [11, 12, 13]) {
    const s = new RunSim(seed);
    s.invulnerable = true;
    const seen = new Map();
    let moving = 0;
    while (s.distance < 9000) {
      s.step();
      for (const o of s.field.active) {
        if (o.type !== 'car' && o.type !== 'bus') continue;
        const r = seen.get(o.id);
        if (r) {
          assert.ok(o.dist <= r.last + 1e-9, 'vehicles never back away');
          r.last = o.dist;
        } else seen.set(o.id, { last: o.dist });
        if (o.k > 0.05) moving++;
        // at the meeting point the vehicle is where a parked one would be (within one tick of motion)
        if (Math.abs(s.distance - o.at) < s.speed / 120) assert.ok(Math.abs(o.dist - o.at) < 0.6, `meet ${o.dist - o.at}`);
        assert.ok(o.dist - o.at <= o.A + 1e-9, 'never farther than its free road');
      }
    }
    assert.ok(moving > 0, 'some vehicles must actually move');
  }
});

test('a vehicle never drives into another obstacle in its lane', () => {
  for (const seed of [21, 22, 23, 24]) {
    const s = new RunSim(seed);
    s.invulnerable = true;
    while (s.distance < 20000) {
      s.step();
      const act = s.field.active;
      for (const v of act) {
        if (!v.k || v.at <= s.distance) continue; // only before the meeting point (in front of the runner)
        for (const o of act) {
          if (o === v || o.dist <= v.dist) continue;
          if (!(o.lane === v.lane || o.lane < 0)) continue;
          const overlap = v.dist + v.def.len / 2 - (o.dist - o.def.len / 2);
          assert.ok(overlap < 0, `seed ${seed}: ${v.type} overlaps ${o.type} by ${overlap.toFixed(2)} m at ${s.distance.toFixed(0)} m`);
        }
      }
    }
  }
});

test('collision stays reliable at maximum speed (swept against runner + vehicle motion)', () => {
  let crashes = 0;
  for (const seed of [31, 32, 33, 34, 35, 36]) {
    const s = new RunSim(seed);
    s.distance = 70000;
    s.field.nextRowDist = 70080;
    s.speed = speedAt(70000);
    assert.equal(s.speed, RUN.maxSpeed);
    while (!s.crash && s.tick < 120 * 20) s.step();
    assert.ok(s.crash, `seed ${seed}: idle runner at ${RUN.maxSpeed} m/s must crash`);
    crashes++;
    const o = s.field.active.find((x) => x.type === s.crash.type && Math.abs(x.dist - s.distance) < x.def.len / 2 + 2);
    assert.ok(o, `seed ${seed}: crash must happen at the obstacle (no tunnelling, no phantom hits)`);
  }
  assert.equal(crashes, 6);
});

test('the autopilot survives the opening stages (fair early game)', () => {
  let total = 0;
  for (const seed of [101, 102, 103, 104, 105]) {
    const s = playRun(seed, 120 * 150, 0.04);
    total += Math.min(s.distance, 3000);
  }
  console.log(`        average autopilot distance (capped at 3 km): ${(total / 5).toFixed(0)} m`);
  assert.ok(total / 5 > 1500);
});

console.log(failures ? `\n${failures} test(s) failed` : '\nall simulation tests passed');
process.exit(failures ? 1 : 0);
