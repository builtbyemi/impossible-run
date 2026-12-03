/**
 * Cross-engine deterministic helpers for the gameplay simulation.
 *
 * The simulation must produce bit-identical results in every browser (V8, SpiderMonkey,
 * JavaScriptCore) AND in Node on the server, so a submitted run can be replayed and verified.
 * IEEE-754 + - * / and Math.floor/round/abs/min/max are exact and identical everywhere, but
 * Math.exp / sin / pow are NOT specified to the last bit, so they must never be used inside the
 * simulation. `dexp` below uses only basic arithmetic.
 *
 * Bump SIM_VERSION whenever anything that affects simulation results changes; the server refuses
 * runs from a different simulation version.
 */
export const SIM_VERSION = 3; // v3: oncoming traffic, sequence patterns, continuous difficulty (v2: distance-based curve)

/** Fixed simulation rate. Inputs are applied on tick boundaries. */
export const TICK_RATE = 120;
export const TICK = 1 / TICK_RATE;

const LN2 = 0.6931471805599453;

/** Deterministic e^x (relative error ~1e-16) using only + - * / and Math.round. */
export function dexp(x) {
  if (x === 0) return 1;
  if (x < -700) return 0;
  if (x > 700) return Infinity;
  const k = Math.round(x / LN2);
  const r = x - k * LN2; // |r| <= ~0.347
  let term = 1;
  let sum = 1;
  for (let i = 1; i <= 22; i++) {
    term = (term * r) / i;
    sum += term;
  }
  if (k > 0) for (let i = 0; i < k; i++) sum *= 2;
  else for (let i = 0; i < -k; i++) sum *= 0.5;
  return sum;
}

/** Seeded PRNG (mulberry32): 32-bit integer ops only, identical on every engine. */
export function createRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
