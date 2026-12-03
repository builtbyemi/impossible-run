import * as THREE from 'three';

/**
 * Third-person chase camera.
 *  - Critically damped follow of the runner's lane position (partial, so the track stays framed)
 *  - Speed-dependent FOV widening for a sense of velocity (subtle, capped)
 *  - Gentle procedural bob synced to the stride; no roll, to avoid motion sickness
 *  - Trauma-based shake (`shake(amount)`) ready for collision events in later stages
 *  - An orbiting "showcase" framing for the READY state
 */
export class CameraController {
  constructor(aspect) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.1, 2500);
    this.baseFov = 62;
    this.offset = new THREE.Vector3(0, 2.75, 5.6); // behind & above the runner
    this.lookAhead = new THREE.Vector3(0, 1.25, -9);

    this.position = new THREE.Vector3(0, 3.0, 6.4);
    this.target = new THREE.Vector3(0, 1.2, -9);
    this._desiredPos = new THREE.Vector3();
    this._desiredTarget = new THREE.Vector3();
    this._showPos = new THREE.Vector3();
    this._showTarget = new THREE.Vector3();

    this.followX = 0.55;
    this.trauma = 0;
    this.mode = 'showcase'; // 'showcase' | 'follow'
    this._showcaseT = 0;
    this._blend = 0; // 0 = showcase framing, 1 = follow framing
    this.camera.position.copy(this.position);
  }

  setAspect(aspect) {
    this.camera.aspect = aspect;
    // On portrait screens pull back and widen so all three lanes stay visible.
    const portrait = aspect < 1;
    this.baseFov = portrait ? 72 : 62;
    this.offset.set(0, portrait ? 4.1 : 2.75, portrait ? 8.4 : 5.6);
    // narrow screens track the runner's lane more tightly so side lanes stay in frame
    this.followX = portrait ? 0.85 : 0.55;
    this.camera.updateProjectionMatrix();
  }

  setMode(mode) {
    this.mode = mode;
  }

  /** Add camera shake (0..1). Shake strength is trauma², which decays over time. */
  shake(amount) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  update(dt, player, speed, elapsed) {
    const px = player.position.x;
    const py = player.controller.y;

    // Speed feel: 0 at the opening pace, 1 near top speed. The camera drops slightly lower and
    // closer at speed (more ground rushing past) — smoothed, never a jump.
    const sf = this.mode === 'follow' ? Math.min(1, Math.max(0, (speed - 16) / 24)) : 0;
    this._speedFeel = (this._speedFeel || 0) + (sf - (this._speedFeel || 0)) * (1 - Math.exp(-dt * 1.5));
    const f = this._speedFeel;

    // Follow framing.
    this._desiredPos.set(px * this.followX + this.offset.x, this.offset.y + py * 0.35 - 0.28 * f, this.offset.z - 0.45 * f);
    this._desiredTarget.set(px * Math.min(1, this.followX + 0.2), this.lookAhead.y + py * 0.5, this.lookAhead.z);

    // Showcase framing: low 3/4 front view slowly orbiting, used before the run starts.
    this._showcaseT += dt;
    const a = Math.sin(this._showcaseT * 0.22) * 0.28 + 0.5; // 3/4 front view, slow sway
    const sx = Math.sin(a) * 4.2 + px;
    const sz = -Math.cos(a) * 4.2;
    const blendTarget = this.mode === 'follow' ? 1 : 0;
    this._blend += (blendTarget - this._blend) * (1 - Math.exp(-dt * 2.2));
    const b = this._blend * this._blend * (3 - 2 * this._blend);

    // portrait: frame the runner in the upper half so the menu panel below doesn't cover them
    const portrait = this.camera.aspect < 1;
    const showPos = this._showPos.set(sx, portrait ? 1.0 : 1.55, sz);
    const showTarget = this._showTarget.set(px - (portrait ? 0 : 0.6), portrait ? 0.15 : 1.0, 0);
    this._desiredPos.lerpVectors(showPos, this._desiredPos, b);
    this._desiredTarget.lerpVectors(showTarget, this._desiredTarget, b);

    // Exponential smoothing (frame-rate independent).
    const kp = 1 - Math.exp(-dt * 7);
    const kt = 1 - Math.exp(-dt * 9);
    this.position.lerp(this._desiredPos, kp);
    this.target.lerp(this._desiredTarget, kt);

    // Stride bob: tiny vertical motion while running.
    const run = this.mode === 'follow' ? Math.min(1, speed / 15) : 0;
    const bob = Math.sin(elapsed * 9.5) * 0.035 * run;

    // Shake.
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    const s = this.trauma * this.trauma;
    const n = (f, o) => Math.sin(elapsed * f + o) * 0.6 + Math.sin(elapsed * f * 2.3 + o * 1.7) * 0.4;
    // + a very small high-frequency road vibration at high speed (a few millimetres)
    const shakeX = s * 0.35 * n(31, 1.1) + f * 0.004 * n(47, 2.3);
    const shakeY = s * 0.3 * n(27, 4.2) + f * 0.007 * n(53, 0.4);

    this.camera.position.set(this.position.x + shakeX, this.position.y + bob + shakeY, this.position.z);
    this.camera.lookAt(this.target.x + shakeX * 0.5, this.target.y + shakeY * 0.5, this.target.z);

    // FOV widens progressively with speed (up to +11°) — the main "it's getting faster" cue.
    const fov = this.baseFov + (this.mode === 'follow' ? 2 + 9 * f : -6);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-dt * 2));
      this.camera.updateProjectionMatrix();
    }
  }
}
