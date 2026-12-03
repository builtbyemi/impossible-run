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
  startSpeed: 15, // m/s at the start of a run (before easing up to the curve below)
  /**
   * Running speed by DISTANCE travelled: [metres, m/s] points, linearly interpolated (no steps,
   * so the speed-up is always gradual). After the last point speed keeps rising by
   * `speedPerKmAfter` up to `maxSpeed`, so a run never stops getting faster.
   *   EARLY 0–1.5 km · INTERMEDIATE 1.5–4 km · ADVANCED 4–9 km · EXTREME 9 km+
   */
  speedCurve: [
    [0, 15],
    [400, 16.5],
    [1500, 19.5],
    [4000, 24.5],
    [9000, 30.5],
    [15000, 35],
    [22000, 38.5],
    [30000, 40.5],
  ],
  speedPerKmAfter: 0.1,
  maxSpeed: 44,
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
   * d unlocks harder row templates and weights the pick toward multi-row sequences.
   */
  curve: [
    [0, 0],
    [400, 0.1],
    [1500, 0.3],
    [4000, 0.55],
    [9000, 0.8],
    [15000, 0.94],
    [20000, 1],
  ],
  firstObstacleDistance: 80, // metres of empty track at the start of a run
  spawnAhead: 240, // obstacles are created this far ahead (well inside the fog/visible range)
  /** Seconds of running between obstacle rows, by distance (randomised ±15%). Keeps shrinking to 40 km. */
  rowGapCurve: [
    [0, 1.9],
    [400, 1.75],
    [1500, 1.5],
    [4000, 1.22],
    [9000, 1.02],
    [15000, 0.92],
    [22000, 0.86],
    [30000, 0.82],
    [40000, 0.8],
  ],
  minRowGap: 0.78, // never closer than this (2 lane changes + reaction), at any speed
  /** Seconds between the rows of a multi-row sequence (slide then jump, slaloms...). */
  comboGapCurve: [
    [0, 1.1],
    [4000, 1.0],
    [9000, 0.92],
    [20000, 0.86],
  ],
  minComboGap: 0.82,
  /** Extra breathing room after a multi-row sequence; shrinks as the run gets longer. */
  recoveryCurve: [
    [0, 0.75],
    [4000, 0.45],
    [9000, 0.25],
    [20000, 0.12],
    [30000, 0.05],
  ],
  coinChance: 0.6, // chance a gap gets a line of coins
  /** Named stages (HUD announcements). Purely informational: every value above is continuous. */
  stages: [
    { name: 'EARLY', from: 0 },
    { name: 'INTERMEDIATE', from: 1500 },
    { name: 'ADVANCED', from: 4000 },
    { name: 'EXTREME', from: 9000 },
    { name: 'EXTREME II', from: 15000 },
    { name: 'EXTREME III', from: 22000 },
    { name: 'IMPOSSIBLE', from: 30000 },
  ],
};

/**
 * Oncoming traffic. Cars and buses drive TOWARD the runner. Their motion is a pure function of
 * the runner's distance, designed so every vehicle reaches its "meeting point" exactly when a
 * parked vehicle would have: reaction time and fairness are unchanged, the vehicle just closes
 * in faster (it is visible farther away at first). See vehicleOffset() in js/sim/ObstacleField.js.
 */
export const VEHICLES = {
  maxAdvance: 32, // metres a vehicle may start ahead of its meeting point
  rampLength: 20, // a vehicle with little room drives proportionally slower (no sudden lurch)
  margin: 4, // never drives into the next row of obstacles
  carSpeed: [0.32, 0.6], // fraction of the runner's speed at the meeting point, at difficulty 0 / 1
  busSpeed: [0.2, 0.36],
  jitter: 0.08,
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
