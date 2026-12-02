import { LANES, RUN } from '../config.js';

/**
 * Pure movement logic for the runner: lane index, lateral easing, jump arc and slide timing.
 * It does not touch Three.js objects; Player reads its outputs every frame.
 *
 * Game feel:
 *  - lane changes are a critically damped spring (fast start, no overshoot, no teleport)
 *  - jump/slide presses are buffered for a short time, so pressing slightly early still works
 *  - sliding while airborne fast-falls into the slide; jumping while sliding cancels the slide
 */
export class CharacterController {
  constructor(input) {
    this.input = input;
    this.enabled = false;
    this.reset();

    input.on('left', () => this.changeLane(-1));
    input.on('right', () => this.changeLane(1));
    input.on('up', () => this.jump());
    input.on('down', () => this.slide());
  }

  reset() {
    this.lane = 1;
    this.x = LANES.positions[1];
    this.y = 0;
    this.vy = 0;
    this.lateralVelocity = 0;
    this.airborne = false;
    this.airTime = 0;
    this.slideTime = -1; // <0 when not sliding
    this.bufferedJump = -1;
    this.bufferedSlide = -1;
    this.events = []; // 'jump' | 'slide' | 'land' | 'lane'
  }

  /** Gravity derived from the configured apex height and airtime. */
  static get gravity() {
    return (8 * RUN.jumpHeight) / (RUN.jumpDuration * RUN.jumpDuration);
  }

  get grounded() {
    return !this.airborne;
  }

  get sliding() {
    return this.slideTime >= 0;
  }

  /** Seconds since take-off (used for procedural jump posing). */
  get jumpTime() {
    return this.airborne ? this.airTime : -1;
  }

  /** Vertical extent of the player's hitbox (metres above the deck). */
  get hitTop() {
    return this.y + (this.sliding ? 0.8 : 1.6);
  }

  changeLane(dir) {
    if (!this.enabled) return;
    const next = Math.max(0, Math.min(LANES.count - 1, this.lane + dir));
    if (next === this.lane) {
      this.events.push('bump');
      return;
    }
    this.lane = next;
    this.events.push('lane');
  }

  jump() {
    if (!this.enabled) return;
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
    this.vy = (4 * RUN.jumpHeight) / RUN.jumpDuration;
    this.bufferedJump = -1;
    this.events.push('jump');
  }

  slide() {
    if (!this.enabled) return;
    if (this.airborne) {
      // fast-fall: slam down and slide on landing
      this.vy = Math.min(this.vy, -9);
      this.bufferedSlide = 0.5;
      return;
    }
    this._doSlide();
  }

  _doSlide() {
    this.bufferedSlide = -1;
    this.slideTime = 0;
    this.events.push('slide');
  }

  update(dt) {
    // Lateral: critically damped spring toward the lane centre.
    const target = LANES.positions[this.lane];
    const omega = 2 / RUN.laneChangeTime;
    const diff = this.x - target;
    const temp = (this.lateralVelocity + omega * diff) * dt;
    this.lateralVelocity = (this.lateralVelocity - omega * temp) * Math.exp(-omega * dt);
    this.x = target + (diff + temp) * Math.exp(-omega * dt);

    // Vertical: ballistic jump.
    if (this.airborne) {
      this.airTime += dt;
      this.vy -= CharacterController.gravity * dt;
      this.y += this.vy * dt;
      if (this.y <= 0) {
        this.y = 0;
        this.vy = 0;
        this.airborne = false;
        this.events.push('land');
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
        this.events.push('slideEnd');
      }
    }
  }

  /** Consume queued movement events (for animation / audio reactions). */
  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}
