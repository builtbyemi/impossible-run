import { LANES, RUN } from '../config.js';
import { TICK, dexp } from './determinism.js';

// Per-tick constants (computed once with the deterministic exp).
const OMEGA = 2 / RUN.laneChangeTime;
const SPRING_DECAY = dexp(-OMEGA * TICK);
const GRAVITY = (8 * RUN.jumpHeight) / (RUN.jumpDuration * RUN.jumpDuration);
const JUMP_VELOCITY = (4 * RUN.jumpHeight) / RUN.jumpDuration;

/**
 * Deterministic movement of the runner, stepped at the fixed simulation rate:
 * lane index + critically damped lateral spring, ballistic jump, timed slide, input buffering.
 *
 * Pure logic (no DOM / Three.js) — the same code runs in the browser and in the server-side
 * replay verifier. Actions are applied only through `apply(action)` at tick boundaries.
 */
export class RunnerController {
  constructor() {
    this.enabled = false;
    this.recordEvents = true;
    this.reset();
  }

  reset() {
    this.lane = 1;
    this.x = LANES.positions[1];
    this.y = 0;
    this.vy = 0;
    this.lateralVelocity = 0;
    this.airborne = false;
    this.airTime = 0;
    this.slideTime = -1;
    this.bufferedJump = -1;
    this.bufferedSlide = -1;
    this.events = [];
  }

  static get gravity() {
    return GRAVITY;
  }

  get grounded() {
    return !this.airborne;
  }

  get sliding() {
    return this.slideTime >= 0;
  }

  get jumpTime() {
    return this.airborne ? this.airTime : -1;
  }

  /** Top of the runner's hitbox (metres above the deck). */
  get hitTop() {
    return this.y + (this.sliding ? 0.8 : 1.6);
  }

  _event(e) {
    if (this.recordEvents) this.events.push(e);
  }

  /** 'left' | 'right' | 'up' | 'down' */
  apply(action) {
    if (!this.enabled) return;
    if (action === 'left') this.changeLane(-1);
    else if (action === 'right') this.changeLane(1);
    else if (action === 'up') this.jump();
    else if (action === 'down') this.slide();
  }

  changeLane(dir) {
    const next = Math.max(0, Math.min(LANES.count - 1, this.lane + dir));
    if (next === this.lane) {
      this._event('bump');
      return;
    }
    this.lane = next;
    this._event('lane');
  }

  jump() {
    if (this.airborne) {
      this.bufferedJump = RUN.inputBuffer;
      return;
    }
    this._doJump();
  }

  _doJump() {
    this.slideTime = -1;
    this.airborne = true;
    this.airTime = 0;
    this.vy = JUMP_VELOCITY;
    this.bufferedJump = -1;
    this._event('jump');
  }

  slide() {
    if (this.airborne) {
      this.vy = Math.min(this.vy, -9); // fast-fall, slide on landing
      this.bufferedSlide = 0.5;
      return;
    }
    this._doSlide();
  }

  _doSlide() {
    this.bufferedSlide = -1;
    this.slideTime = 0;
    this._event('slide');
  }

  /** Advance one fixed tick. */
  step() {
    const dt = TICK;
    const target = LANES.positions[this.lane];
    const diff = this.x - target;
    const temp = (this.lateralVelocity + OMEGA * diff) * dt;
    this.lateralVelocity = (this.lateralVelocity - OMEGA * temp) * SPRING_DECAY;
    this.x = target + (diff + temp) * SPRING_DECAY;

    if (this.airborne) {
      this.airTime += dt;
      this.vy -= GRAVITY * dt;
      this.y += this.vy * dt;
      if (this.y <= 0) {
        this.y = 0;
        this.vy = 0;
        this.airborne = false;
        this._event('land');
        if (this.bufferedJump > 0) this._doJump();
        else if (this.bufferedSlide > 0) this._doSlide();
      }
    }
    if (this.bufferedJump > 0) this.bufferedJump -= dt;
    if (this.bufferedSlide > 0) this.bufferedSlide -= dt;

    if (this.slideTime >= 0) {
      this.slideTime += dt;
      if (this.slideTime >= RUN.slideDuration) {
        this.slideTime = -1;
        this._event('slideEnd');
      }
    }
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}
