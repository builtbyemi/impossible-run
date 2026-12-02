// Day/night cycle + weather longevity tests:  node tests/env.test.mjs
import assert from 'node:assert/strict';
import { TimeOfDay } from '../js/world/TimeOfDay.js';
import { WeatherSystem } from '../js/world/WeatherSystem.js';
import { TIME_OF_DAY } from '../js/config.js';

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

test('cycle order is morning > day > afternoon > sunset > (dusk) > night > dawn > morning', () => {
  const order = TIME_OF_DAY.cycle.map((p) => p.preset);
  assert.deepEqual(order, ['morning', 'day', 'afternoon', 'sunset', 'dusk', 'night', 'dawn']);
});

test('night is the longest phase', () => {
  const night = TIME_OF_DAY.cycle.find((p) => p.preset === 'night');
  for (const p of TIME_OF_DAY.cycle) if (p !== night) assert.ok(night.hold + night.blend > p.hold + p.blend, p.preset);
});

test('the cycle repeats indefinitely (no getting stuck): 3 hours of play visits every phase repeatedly', () => {
  const tod = new TimeOfDay();
  const seen = new Map();
  const labels = [];
  let last = '';
  for (let t = 0; t < 3 * 3600; t += 1) {
    const s = tod.update(1, true);
    if (s.label !== last) {
      labels.push(s.label);
      last = s.label;
    }
    seen.set(s.label, (seen.get(s.label) || 0) + 1);
  }
  for (const l of ['Morning', 'Day', 'Afternoon', 'Sunset', 'Night', 'Dawn']) assert.ok(seen.get(l) > 0, `never reached ${l}`);
  const cycles = labels.filter((l) => l === 'Night').length;
  assert.ok(cycles >= 20, `night reached ${cycles} times in 3 h`);
});

test('transitions are smooth (sun never moves more than 1 degree in 0.1 s; no snapping)', () => {
  const tod = new TimeOfDay();
  tod.snap();
  let prev = tod.update(0.1, true).sunElevation;
  for (let i = 0; i < 20000; i++) {
    const e = tod.update(0.1, true).sunElevation;
    assert.ok(Math.abs(e - prev) < 1, `jump ${prev} -> ${e} at step ${i}`);
    prev = e;
  }
});

test('pausing (no clock advance) freezes the cycle; reset() no longer restarts it', () => {
  const tod = new TimeOfDay();
  for (let i = 0; i < 100; i++) tod.update(1, true);
  const clock = tod.clock;
  for (let i = 0; i < 100; i++) tod.update(1, false);
  assert.equal(tod.clock, clock);
  tod.reset();
  assert.equal(tod.clock, clock);
});

test('weather keeps changing during a 2-hour session', () => {
  const w = new WeatherSystem();
  const types = new Set();
  let changes = 0;
  let last = w.state.type;
  for (let t = 0; t < 7200; t += 0.5) {
    w.update(0.5, true, t);
    if (w.state.type !== last) {
      changes++;
      last = w.state.type;
    }
    types.add(w.state.type);
  }
  assert.ok(types.has('rain') && types.has('windy') && types.has('sunny'));
  assert.ok(changes > 50, `only ${changes} weather changes`);
  assert.ok(w.state.rain <= 0.81, 'rain intensity capped for readability');
});

console.log(failures ? `\n${failures} test(s) failed` : '\nall environment tests passed');
process.exit(failures ? 1 : 0);
