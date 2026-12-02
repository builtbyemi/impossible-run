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
  startSpeed: 14, // m/s at the start of a run
  maxSpeed: 30, // m/s cap
  speedRampDistance: 2600, // metres over which speed eases toward maxSpeed (1 - e^-d/ramp)
  laneChangeTime: 0.16, // seconds to move between lanes
  jumpHeight: 1.45,
  jumpDuration: 0.7,
  slideDuration: 0.75,
  inputBuffer: 0.15, // a jump/slide pressed this long before landing still fires
};

/**
 * Obstacle / difficulty tuning. `d` is the difficulty 0..1 = 1 - e^(-distance / rampDistance).
 * Row spacing is expressed in seconds of running so it stays fair at every speed.
 */
export const DIFFICULTY = {
  rampDistance: 2200,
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
  schedule: [
    { t: 0, preset: 'day' },
    { t: 30, preset: 'day' },
    { t: 60, preset: 'afternoon' },
    { t: 76, preset: 'sunset' },
    { t: 90, preset: 'sunset' },
    { t: 106, preset: 'dusk' },
    { t: 120, preset: 'night' },
  ],
  /** Survival-time multiplier (debug key T toggles x8 for quick demos). */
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
  rainIntensity: 1.0, // 0..1 multiplier applied to the rain state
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
