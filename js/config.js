/**
 * Central tuning file for IMPOSSIBLE RUN.
 * Everything here is a demonstration default and is expected to be re-balanced in later stages.
 */

export const LANES = {
  count: 3,
  width: 2.4, // metres between lane centres
  /** World-space X for each lane index (0 = left, 1 = centre, 2 = right). */
  positions: [-2.4, 0, 2.4],
};

export const TRACK = {
  width: 8.6, // drivable deck width
  shoulder: 1.4,
  visibleLength: 420, // how far ahead geometry is generated
  behindLength: 60,
};

export const RUN = {
  startSpeed: 14, // m/s at the start of a run (before easing up to the curve below)
  /**
   * Running speed by DISTANCE travelled: [metres, m/s] points, linearly interpolated.
   * After the last point speed keeps rising by `speedPerKmAfter` up to `maxSpeed`.
   *   0–500 m manageable · 500–2,000 faster · 2,000–5,000 demanding · 5,000–10,000 advanced · 10,000+ extreme
   */
  speedCurve: [
    [0, 14],
    [500, 16.5],
    [2000, 21],
    [5000, 26],
    [10000, 31],
    [20000, 35],
  ],
  speedPerKmAfter: 0.25,
  maxSpeed: 40,
  laneChangeTime: 0.16, // seconds to move between lanes
  jumpHeight: 1.45,
  jumpDuration: 0.7,
  slideDuration: 0.75,
  inputBuffer: 0.15, // a jump/slide pressed this long before landing still fires
};

/**
 * Obstacle / difficulty tuning (all driven by distance travelled, never by elapsed time).
 * Row spacing is expressed in seconds of running so it stays fair at every speed.
 */
export const DIFFICULTY = {
  /**
   * Pattern difficulty 0..1 by distance ([metres, d] points, linearly interpolated, capped at 1).
   * d unlocks harder row templates and shrinks the gap between rows (rowGapStart -> rowGapEnd).
   */
  curve: [
    [0, 0],
    [500, 0.12],
    [2000, 0.38],
    [5000, 0.62],
    [10000, 0.85],
    [20000, 1],
  ],
  firstObstacleDistance: 80, // metres of empty track at the start of a run
  spawnAhead: 240, // obstacles are created this far ahead (well inside the fog/visible range)
  rowGapStart: 1.85, // seconds between obstacle rows at d = 0
  rowGapEnd: 0.95, // seconds between rows at d = 1
  minRowGap: 0.78, // never closer than this (2 lane changes + reaction)
  comboGap: 0.95, // seconds between the two halves of a combo (slide then jump, etc.)
  coinChance: 0.6, // chance a gap gets a line of coins
};

export const SCORE = {
  perMetre: 1,
  perCoin: 25,
  multiplierStep: 500, // +1 score multiplier every N metres (x1, x2, x3 ...)
  maxMultiplier: 5,
};

/**
 * Time-of-day schedule, driven by survival time (seconds).
 * Each key holds a named preset (see TimeOfDay.js PRESETS). Between keys the system
 * interpolates every lighting/sky/fog parameter with a smooth ease.
 * After the last key the final preset is held (night).
 */
export const TIME_OF_DAY = {
  /**
   * Continuous, repeating cycle (seconds of game time). Each phase holds for `hold` seconds, then
   * blends into the next one over `blend` seconds; after dawn it wraps back to morning forever.
   * Night is deliberately the longest phase. The clock keeps running across runs (it is NOT reset
   * when a new run starts) and stops only while the game is paused.
   */
  cycle: [
    { preset: 'morning', hold: 25, blend: 12 },
    { preset: 'day', hold: 40, blend: 15 },
    { preset: 'afternoon', hold: 30, blend: 14 },
    { preset: 'sunset', hold: 22, blend: 10 },
    { preset: 'dusk', hold: 8, blend: 10 },
    { preset: 'night', hold: 75, blend: 12 },
    { preset: 'dawn', hold: 14, blend: 12 },
  ],
  /** Clock multiplier (debug key T toggles x8 for quick demos). */
  speed: 1,
};

/**
 * Weather controller configuration. Weather is completely independent of time of day.
 * mode 'sequence' plays `sequence` in order (looping), mode 'random' picks weighted events.
 */
export const WEATHER = {
  mode: 'sequence',
  initial: 'sunny',
  transitionDuration: 8, // seconds to blend between weather states
  wetnessDryTime: 25, // seconds for the track to dry after rain stops
  rainIntensity: 0.8, // 0..1 multiplier applied to the rain state (kept below 1 so heavy rain stays readable)
  windIntensity: 1.0, // 0..1 multiplier applied to wind
  /** Demo sequence: durations in seconds of survival time. */
  sequence: [
    { type: 'sunny', duration: 25 },
    { type: 'windy', duration: 22 },
    { type: 'sunny', duration: 15 },
    { type: 'rain', duration: 30 },
    { type: 'windy', duration: 18 },
    { type: 'sunny', duration: 20 },
    { type: 'rain', duration: 35 },
  ],
  /** Used in 'random' mode. weight = relative frequency. */
  random: {
    events: [
      { type: 'sunny', weight: 4, minDuration: 18, maxDuration: 40 },
      { type: 'windy', weight: 2, minDuration: 14, maxDuration: 28 },
      { type: 'rain', weight: 2.5, minDuration: 20, maxDuration: 45 },
    ],
  },
  /** Per-state targets. Intensity values are 0..1. */
  states: {
    sunny: { rain: 0, wind: 0.08, clouds: 0.18, gloom: 0 },
    windy: { rain: 0, wind: 1, clouds: 0.45, gloom: 0.12 },
    rain: { rain: 1, wind: 0.35, clouds: 0.95, gloom: 0.55 },
  },
  /** Rain intensity breathes between these factors while raining. */
  rainVariation: { min: 0.55, max: 1.0, period: 11 },
};

/** Rendering quality presets. PerformanceManager picks one and can step down at runtime. */
export const QUALITY = {
  high: {
    name: 'high',
    maxPixelRatio: 2,
    shadows: true,
    shadowMapSize: 2048,
    bloom: true,
    rainDrops: 9000,
    windParticles: 2400,
    buildingCount: 140,
    treeCount: 64,
    antialias: true,
    envMapSize: 256,
  },
  medium: {
    name: 'medium',
    maxPixelRatio: 1.5,
    shadows: true,
    shadowMapSize: 1024,
    bloom: false,
    rainDrops: 5000,
    windParticles: 1600,
    buildingCount: 90,
    treeCount: 48,
    antialias: true,
    envMapSize: 128,
  },
  low: {
    name: 'low',
    maxPixelRatio: 1,
    shadows: false,
    shadowMapSize: 512,
    bloom: false,
    rainDrops: 2600,
    windParticles: 800,
    buildingCount: 80,
    treeCount: 30,
    antialias: false,
    envMapSize: 64,
  },
};

export const ASSETS = {
  character: 'assets/models/runner.glb',
};
