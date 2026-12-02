import * as THREE from 'three';
import { TIME_OF_DAY } from '../config.js';

/**
 * Time-of-day presets. Every value is interpolated between keys of the schedule, so the sky,
 * key light, ambient light, fog, exposure, neon and lamp emission all move together.
 *
 *  sun*      – drives the physical Sky shader (elevation/azimuth in degrees)
 *  key*      – the shadow-casting directional light (sun by day, moon by night)
 *  overlay*  – tint dome drawn over the physical sky (used for blue hour / night colour)
 *  neon      – emissive multiplier for track strips, arches and signage (0..1)
 *  lamps     – street-lamp emission and light-pool strength (0..1)
 *  windows   – building window emission (0..1)
 */
export const PRESETS = {
  day: {
    label: 'Day',
    sunElevation: 50, sunAzimuth: 232,
    turbidity: 2.2, rayleigh: 1.1, mieCoefficient: 0.004, mieDirectionalG: 0.8,
    keyElevation: 50, keyAzimuth: 232, keyColor: '#fff1dc', keyIntensity: 3.2,
    hemiSky: '#bcd8ff', hemiGround: '#6b6a55', hemiIntensity: 0.75,
    fogColor: '#b9d2ea', fogDensity: 0.0026,
    overlayHorizon: '#b9d2ea', overlayZenith: '#5f8fd0', overlayAlpha: 0.0,
    stars: 0, exposure: 0.6, envIntensity: 0.5,
    neon: 0.08, lamps: 0, windows: 0.05,
  },
  afternoon: {
    label: 'Afternoon',
    sunElevation: 24, sunAzimuth: 205,
    turbidity: 4.5, rayleigh: 1.6, mieCoefficient: 0.006, mieDirectionalG: 0.84,
    keyElevation: 24, keyAzimuth: 205, keyColor: '#ffd9a8', keyIntensity: 2.8,
    hemiSky: '#c8d6ef', hemiGround: '#6a5c48', hemiIntensity: 0.65,
    fogColor: '#d8cdb8', fogDensity: 0.0032,
    overlayHorizon: '#f0c896', overlayZenith: '#6f8fc4', overlayAlpha: 0.0,
    stars: 0, exposure: 0.58, envIntensity: 0.5,
    neon: 0.18, lamps: 0, windows: 0.1,
  },
  sunset: {
    label: 'Sunset',
    sunElevation: 2.5, sunAzimuth: 172,
    turbidity: 8, rayleigh: 2.6, mieCoefficient: 0.009, mieDirectionalG: 0.9,
    keyElevation: 6, keyAzimuth: 172, keyColor: '#ff8a4a', keyIntensity: 2.0,
    hemiSky: '#ffb488', hemiGround: '#3c2a30', hemiIntensity: 0.7,
    fogColor: '#e48a5c', fogDensity: 0.0038,
    overlayHorizon: '#ff8a50', overlayZenith: '#3a3b70', overlayAlpha: 0.12,
    stars: 0, exposure: 0.62, envIntensity: 0.7,
    neon: 0.6, lamps: 0.55, windows: 0.5,
  },
  dusk: {
    label: 'Dusk',
    sunElevation: -4, sunAzimuth: 168,
    turbidity: 6, rayleigh: 3, mieCoefficient: 0.006, mieDirectionalG: 0.85,
    keyElevation: 22, keyAzimuth: 150, keyColor: '#6a6ec8', keyIntensity: 0.12,
    hemiSky: '#5a5c9c', hemiGround: '#1b1726', hemiIntensity: 0.8,
    fogColor: '#3c3a66', fogDensity: 0.0042,
    overlayHorizon: '#5a4b7c', overlayZenith: '#141a3c', overlayAlpha: 0.72,
    stars: 0.35, exposure: 0.75, envIntensity: 0.55,
    neon: 0.9, lamps: 0.9, windows: 0.85,
  },
  night: {
    label: 'Night',
    sunElevation: -18, sunAzimuth: 160,
    turbidity: 2, rayleigh: 1, mieCoefficient: 0.003, mieDirectionalG: 0.8,
    keyElevation: 38, keyAzimuth: 140, keyColor: '#9db4ff', keyIntensity: 0.9,
    hemiSky: '#3e5296', hemiGround: '#1c1f34', hemiIntensity: 1.15,
    fogColor: '#0f1428', fogDensity: 0.0045,
    overlayHorizon: '#1d2546', overlayZenith: '#03050d', overlayAlpha: 0.96,
    stars: 1, exposure: 1.0, envIntensity: 0.6,
    neon: 1, lamps: 1, windows: 1,
  },
};

// Sunrise phases (east = behind-left of the runner, so the morning light rakes across the track)
PRESETS.morning = {
  label: 'Morning',
  sunElevation: 12, sunAzimuth: 300,
  turbidity: 5, rayleigh: 2.2, mieCoefficient: 0.007, mieDirectionalG: 0.86,
  keyElevation: 14, keyAzimuth: 300, keyColor: '#ffd7a8', keyIntensity: 2.3,
  hemiSky: '#c6d4f0', hemiGround: '#5f5a4e', hemiIntensity: 0.65,
  fogColor: '#e3d6c6', fogDensity: 0.0034,
  overlayHorizon: '#f3c9a0', overlayZenith: '#7b97c9', overlayAlpha: 0.0,
  stars: 0, exposure: 0.62, envIntensity: 0.5,
  neon: 0.2, lamps: 0.12, windows: 0.25,
};
PRESETS.dawn = {
  label: 'Dawn',
  sunElevation: -3, sunAzimuth: 300,
  turbidity: 6, rayleigh: 3, mieCoefficient: 0.006, mieDirectionalG: 0.85,
  keyElevation: 18, keyAzimuth: 320, keyColor: '#b9a2d8', keyIntensity: 0.35,
  hemiSky: '#7a78b4', hemiGround: '#26202e', hemiIntensity: 0.8,
  fogColor: '#6b5f86', fogDensity: 0.004,
  overlayHorizon: '#e39a8a', overlayZenith: '#25305e', overlayAlpha: 0.55,
  stars: 0.15, exposure: 0.8, envIntensity: 0.55,
  neon: 0.75, lamps: 0.7, windows: 0.65,
};

const COLOR_KEYS = ['keyColor', 'hemiSky', 'hemiGround', 'fogColor', 'overlayHorizon', 'overlayZenith'];
const NUM_KEYS = [
  'sunElevation', 'sunAzimuth', 'turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG',
  'keyElevation', 'keyAzimuth', 'keyIntensity', 'hemiIntensity', 'fogDensity', 'overlayAlpha',
  'stars', 'exposure', 'envIntensity', 'neon', 'lamps', 'windows',
];

// Pre-parse preset colours once (linear working space).
const PARSED = {};
for (const [name, p] of Object.entries(PRESETS)) {
  PARSED[name] = { ...p };
  for (const k of COLOR_KEYS) PARSED[name][k] = new THREE.Color(p[k]);
}

const smooth = (x) => x * x * (3 - 2 * x);

/**
 * Evaluates the repeating day/night cycle at the current game time and produces a blended state.
 *
 * Previous behaviour (fixed): the old schedule ended on 'night' and held it forever, and every new
 * run reset the clock to 0 — so short runs were always daytime and long runs were stuck at night.
 * Now the cycle wraps (morning -> … -> night -> dawn -> morning) and the clock is never reset.
 * A manual override (debug keys 1-4) eases toward a fixed preset instead of following the clock.
 */
export class TimeOfDay {
  constructor(cycle = TIME_OF_DAY.cycle) {
    this.cycle = cycle;
    this.cycleLength = cycle.reduce((s, p) => s + p.hold + p.blend, 0);
    this.clock = 0; // game seconds that drive the cycle (never reset between runs)
    this.speed = TIME_OF_DAY.speed;
    this.override = null; // preset name or null
    this._overrideBlend = 0;

    this.state = {};
    for (const k of NUM_KEYS) this.state[k] = 0;
    for (const k of COLOR_KEYS) this.state[k] = new THREE.Color();
    this.state.label = 'Day';
    this.state.nightFactor = 0;
    this._scheduled = { ...this.state };
    for (const k of COLOR_KEYS) this._scheduled[k] = new THREE.Color();
    this._evaluate(this.clock, this.state);
  }

  /** Kept for API compatibility: the cycle intentionally continues across runs. */
  reset() {}

  setOverride(name, snap = false) {
    this.override = PRESETS[name] ? name : null;
    if (snap && this.override) {
      this._copyPreset(this.state, PARSED[this.override]);
      this.state.nightFactor = this.state.lamps;
    }
  }

  /** Advance the clock (callers stop it while paused) and blend the environment. */
  update(dt, advanceClock) {
    if (advanceClock) this.clock += dt * this.speed;

    this._evaluate(this.clock, this._scheduled);

    if (this.override) {
      // Ease from the current state toward the override preset (smooth, never a hard cut).
      const k = 1 - Math.exp(-dt * 0.9);
      this._lerpInto(this.state, this.state, PARSED[this.override], k);
      this.state.label = PRESETS[this.override].label;
    } else {
      const k = 1 - Math.exp(-dt * 2.5);
      this._lerpInto(this.state, this.state, this._scheduled, k);
      this.state.label = this._scheduled.label;
    }
    // 0 at full daylight, 1 at full night – used by effects, audio, HUD.
    this.state.nightFactor = THREE.MathUtils.clamp(this.state.lamps, 0, 1);
    return this.state;
  }

  /** Snap immediately to the cycle (no easing). */
  snap() {
    if (this.override) this._copyPreset(this.state, PARSED[this.override]);
    else this._evaluate(this.clock, this.state);
  }

  /** Phase at a given clock time: { preset, next, t } where t is the blend progress (0 while holding). */
  phaseAt(time) {
    const c = this.cycle;
    let x = ((time % this.cycleLength) + this.cycleLength) % this.cycleLength;
    for (let i = 0; i < c.length; i++) {
      const p = c[i];
      const next = c[(i + 1) % c.length];
      if (x < p.hold) return { preset: p.preset, next: next.preset, t: 0 };
      x -= p.hold;
      if (x < p.blend) return { preset: p.preset, next: next.preset, t: smooth(x / p.blend) };
      x -= p.blend;
    }
    return { preset: c[0].preset, next: c[1].preset, t: 0 };
  }

  _evaluate(time, out) {
    const ph = this.phaseAt(time);
    if (ph.t === 0) return this._copyPreset(out, PARSED[ph.preset]);
    this._lerpInto(out, PARSED[ph.preset], PARSED[ph.next], ph.t);
    out.label = ph.t < 0.5 ? PRESETS[ph.preset].label : PRESETS[ph.next].label;
    return out;
  }

  _copyPreset(out, p) {
    for (const k of NUM_KEYS) out[k] = p[k];
    for (const k of COLOR_KEYS) out[k].copy(p[k]);
    out.label = p.label;
    return out;
  }

  _lerpInto(out, a, b, t) {
    for (const k of NUM_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
    for (const k of COLOR_KEYS) out[k].copy(a[k]).lerp(b[k], t);
    return out;
  }
}
