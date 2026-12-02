import { RUN, SCORE } from '../config.js';
import { SIM_VERSION, TICK, TICK_RATE, createRng, dexp } from './determinism.js';
import { RunnerController } from './RunnerController.js';
import { ObstacleField, speedAt, difficultyAt } from './ObstacleField.js';

const SPEED_EASE = 1 - dexp(-TICK * 2);

/** Input actions are recorded as single characters: compact and trivially validated. */
export const ACTION_CODES = { left: 'L', right: 'R', up: 'U', down: 'D' };
export const CODE_ACTIONS = { L: 'left', R: 'right', U: 'up', D: 'down' };

/**
 * The authoritative, deterministic gameplay simulation of one run.
 *
 *   seed (from the server) + the list of [tick, action] inputs  ==>  exact same run.
 *
 * Everything that decides the outcome lives here: speed curve, runner movement, obstacle layout,
 * collisions, coins, near misses, multiplier and score. It runs at a fixed TICK_RATE in the
 * browser (rendering interpolates between ticks) and is re-executed on the server to verify a
 * submitted run. No DOM / Three.js / Math.random / Math.exp is used anywhere in the simulation.
 */
export class RunSim {
  constructor(seed, { recordEvents = true } = {}) {
    this.version = SIM_VERSION;
    this.seed = seed >>> 0;
    this.controller = new RunnerController();
    this.controller.recordEvents = recordEvents;
    this.field = new ObstacleField(createRng(this.seed));
    this.reset();
  }

  reset() {
    this.controller.reset();
    this.controller.enabled = true;
    this.field.reset(createRng(this.seed));
    this.tick = 0;
    this.distance = 0;
    this.speed = RUN.startSpeed * 0.45;
    this.score = 0;
    this.coins = 0;
    this.nearMisses = 0;
    this.multiplier = 1;
    this.crash = null;
    this.inputs = []; // [tick, code]
    this.pending = [];
    this.tickEvents = { coins: 0, nearMiss: 0, multiplier: 0 };
    this.field.spawnAhead(0);
  }

  get over() {
    return !!this.crash;
  }

  get seconds() {
    return this.tick / TICK_RATE;
  }

  get difficulty() {
    return difficultyAt(this.distance);
  }

  /** Queue an action; it is applied (and recorded) at the start of the next tick. */
  queue(action) {
    if (!this.crash && ACTION_CODES[action]) this.pending.push(action);
  }

  /** Advance exactly one fixed tick. Returns per-tick events for audio/visual feedback. */
  step() {
    const ev = this.tickEvents;
    ev.coins = 0;
    ev.nearMiss = 0;
    ev.multiplier = 0;
    if (this.crash) return ev;

    for (const a of this.pending) {
      this.inputs.push([this.tick, ACTION_CODES[a]]);
      this.controller.apply(a);
    }
    this.pending.length = 0;

    const target = speedAt(this.distance);
    this.speed += (target - this.speed) * SPEED_EASE;
    this.controller.step();
    const dz = this.speed * TICK;
    this.distance += dz;
    this.tick++;

    this.field.spawnAhead(this.distance);
    const res = this.field.collide(this.distance, dz, this.controller);

    if (res.coins) {
      this.coins += res.coins;
      this.score += res.coins * SCORE.perCoin * this.multiplier;
      ev.coins = res.coins;
    }
    if (res.nearMiss) {
      this.nearMisses += res.nearMiss;
      this.score += 10 * this.multiplier * res.nearMiss;
      ev.nearMiss = res.nearMiss;
    }
    const mult = Math.min(SCORE.maxMultiplier, 1 + Math.floor(this.distance / SCORE.multiplierStep));
    if (mult > this.multiplier) {
      this.multiplier = mult;
      ev.multiplier = mult;
    }
    this.score += dz * SCORE.perMetre * this.multiplier;

    // `invulnerable` is a local testing aid (?god); such runs are never ranked, and the server's
    // replay never sets it, so it cannot be used to fake a verified score.
    if (res.hit && !this.invulnerable) {
      this.crash = { kind: res.hit.kind, type: res.hit.o.type, tick: this.tick, distance: this.distance };
      this.controller.enabled = false;
    }
    return ev;
  }

  /** Final, integer results (what gets submitted and compared on the server). */
  summary() {
    return {
      simVersion: this.version,
      seed: this.seed,
      ticks: this.tick,
      seconds: Math.round(this.seconds * 1000) / 1000,
      score: Math.floor(this.score),
      distance: Math.floor(this.distance),
      coins: this.coins,
      nearMisses: this.nearMisses,
      multiplier: this.multiplier,
      crash: this.crash ? { kind: this.crash.kind, type: this.crash.type, tick: this.crash.tick } : null,
      obstacleStats: { ...this.field.stats },
    };
  }
}

/**
 * Re-run a recorded run (server-side verification and tests).
 * @param {number} seed
 * @param {Array<[number,string]>} inputs  sorted [tick, code] pairs
 * @param {number} endTick   tick at which the client says the run ended
 * @param {number} maxTicks  hard cap to bound server CPU
 */
export function replay(seed, inputs, endTick, maxTicks) {
  const sim = new RunSim(seed, { recordEvents: false });
  let i = 0;
  const limit = Math.min(maxTicks, endTick);
  while (sim.tick < limit && !sim.crash) {
    while (i < inputs.length && inputs[i][0] === sim.tick) {
      sim.queue(CODE_ACTIONS[inputs[i][1]]);
      i++;
    }
    sim.step();
  }
  return { sim, consumedInputs: i };
}
