import * as THREE from 'three';
import { AnimationController } from './AnimationController.js';
import { RunnerController } from '../sim/RunnerController.js';
import { radialTexture } from '../rendering/textures.js';
import { RUN } from '../config.js';

const TARGET_HEIGHT = 1.78; // metres

/**
 * The runner: a rigged GLTF character driven by AnimationController (clips) and
 * the simulation's RunnerController (lanes / jump / slide). Adds procedural secondary motion on top of the
 * clips (lean into lane changes, slight yaw) and a soft contact shadow for ground contact.
 */
export class Player {
  constructor(gltf) {
    this.root = new THREE.Group();
    this.root.name = 'Player';

    // The visual pivot lets us lean/yaw the character without fighting the animation.
    this.pivot = new THREE.Group();
    this.root.add(this.pivot);

    const model = gltf.scene;
    this.model = model;

    // Normalise scale so any character ends up ~1.78 m tall with feet at y = 0.
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model, true);
    const h = Math.max(0.01, box.max.y - box.min.y);
    const s = TARGET_HEIGHT / h;
    model.scale.multiplyScalar(s);
    model.updateMatrixWorld(true);
    box.setFromObject(model, true);
    model.position.y -= box.min.y;
    model.position.x -= (box.min.x + box.max.x) / 2;
    model.position.z -= (box.min.z + box.max.z) / 2;

    // glTF characters face +Z; the runner travels toward -Z.
    model.rotation.y = Math.PI;
    this.pivot.add(model);

    this.rimUniforms = {
      rimColor: { value: new THREE.Color('#5fe9ff') },
      rimStrength: { value: 0.0 },
    };

    let rootBone = null;
    model.traverse((o) => {
      if (o.isBone && !rootBone) rootBone = o;
      if (o.isMesh || o.isSkinnedMesh) {
        o.castShadow = true;
        o.receiveShadow = false; // self-shadowing on a low-poly runner mostly adds acne
        o.frustumCulled = false; // skinned bounds don't follow animation
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => this._upgradeMaterial(m));
      }
    });
    // Hips are usually the first animated bone under the armature.
    const hips = model.getObjectByName('Hips') || model.getObjectByName('mixamorigHips') || rootBone;

    this.anim = new AnimationController(model, gltf.animations, { rootBoneName: hips?.name });
    // Idle controller for the menu; during a run Game hands over the simulation's controller.
    this.idleController = new RunnerController();
    this.controller = this.idleController;

    // Soft contact shadow – keeps the feet grounded even on tiers without shadow maps.
    const blob = new THREE.Mesh(
      new THREE.PlaneGeometry(1.3, 1.3),
      new THREE.MeshBasicMaterial({
        map: radialTexture(128, [
          [0, 'rgba(0,0,0,0.55)'],
          [0.45, 'rgba(0,0,0,0.25)'],
          [1, 'rgba(0,0,0,0)'],
        ]),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.015;
    blob.renderOrder = 2;
    this.blob = blob;
    this.root.add(blob);

    this.lean = 0;
    this.yaw = 0;
    this.dead = false;
    this._stepPhase = 0;
    this.onStep = null;
    this.pitch = 0;
    this.landSquash = 0;
    this.anim.setBase('idle', 0);
  }

  _upgradeMaterial(m) {
    if (!m || !m.isMeshStandardMaterial) return;
    m.envMapIntensity = 0.8;
    m.roughness = Math.max(m.roughness, 0.45);
    // Subtle fresnel rim light so the runner reads clearly against busy/dark backgrounds.
    const u = this.rimUniforms;
    m.onBeforeCompile = (shader) => {
      shader.uniforms.rimColor = u.rimColor;
      shader.uniforms.rimStrength = u.rimStrength;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 rimColor;\nuniform float rimStrength;')
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           float rimF = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
           totalEmissiveRadiance += rimColor * rimF * rimStrength;`,
        );
    };
    m.customProgramCacheKey = () => 'runner-rim';
    m.needsUpdate = true;
  }

  get position() {
    return this.root.position;
  }

  reset() {
    this.controller.reset();
    this.controller.enabled = false;
    this.dead = false;
    this.lean = 0;
    this.yaw = 0;
    this.root.position.set(this.controller.x, 0, 0);
    this.deathKind = null;
    this.deadVy = 0;
    this.knockback = 0;
    this.pivot.rotation.set(0, 0, 0);
    this.pivot.scale.set(1, 1, 1);
    this.pitch = 0;
    this.landSquash = 0;
    this.anim.stopAll();
    this.anim.setBase('idle', 0);
    this.anim.play('idle', 0, { force: true });
  }

  /** Drive the visuals from a simulation controller (or back to the idle one with null). */
  setController(c) {
    this.controller = c || this.idleController;
  }

  startRunning() {
    this.anim.setBase('run', 0.35);
  }

  /**
   * Crash reaction.
   *  'wall' – ran into something: Death clip (falls backwards) + knock-back away from the obstacle
   *  'pit'  – missed a jump: hit-react clip while dropping through the deck into the gap
   * The animation controller never auto-returns from these, so running can't interrupt them.
   */
  die(kind = 'wall') {
    if (this.dead) return;
    this.dead = true;
    this.deathKind = kind;
    this.controller.enabled = false;
    this.controller.slideTime = -1;
    this.anim.locked = true;
    this.deadVy = kind === 'pit' ? -1 : Math.max(0, this.controller.vy * 0.3);
    this.knockback = kind === 'pit' ? 1.5 : 5.5;
    if (kind === 'pit') {
      if (!this.anim.play('hit', 0.08, { force: true })) this.anim.play('death', 0.1, { force: true });
    } else if (!this.anim.play('death', 0.08, { force: true })) {
      this.anim.play('hit', 0.08, { force: true });
    }
  }

  setNightFactor(n) {
    this.rimUniforms.rimStrength.value = 0.04 + 0.28 * n;
  }

  /**
   * @param view optional interpolated {x, y} between simulation ticks (smooth on any refresh rate)
   */
  update(dt, speed, view = null) {
    const c = this.controller;
    if (this.dead) this._updateDead(dt);

    for (const e of c.drainEvents()) {
      this.onEvent?.(e);
      if (this.dead) continue;
      if (e === 'jump') {
        if (this.anim.has('jump')) this.anim.play('jump', 0.08, { force: true, timeScale: this._fit('jump', RUN.jumpDuration) });
        else if (this.anim.current !== this.anim.base) this.anim.play(this.anim.base, 0.1, { force: true });
      } else if (e === 'slide') {
        this.anim.play('slide', 0.08, { force: true, timeScale: this._fit('slide', RUN.slideDuration) });
      } else if (e === 'slideEnd') {
        if (this.anim.current === 'slide') this.anim.play(this.anim.base, 0.12);
      } else if (e === 'land') {
        if (this.anim.current === 'jump') this.anim.play(this.anim.base, 0.15);
        if (this.anim.has('land')) this.anim.play('land', 0.08, { force: true });
        this.landSquash = 1;
      }
    }

    // Cadence matches ground speed (clip authored for ~5–6 m/s; clamp keeps it natural).
    // The current character has no jump clip, so while airborne the stride is slowed into a
    // long leap and the body tucks forward (procedural layer on top of the run clip).
    const air = !c.grounded && !this.anim.has('jump');
    const cadence = THREE.MathUtils.clamp(0.75 + speed * 0.028, 0.9, 1.5);
    this.anim.setRunSpeed(air ? cadence * 0.35 : cadence);
    const targetPitch = air && !this.dead ? -0.2 * Math.sin(Math.PI * Math.min(1, c.jumpTime / RUN.jumpDuration)) : 0;
    this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-dt * 14));
    this.pivot.rotation.x = this.pitch;
    this.landSquash = Math.max(0, this.landSquash - dt * 6);
    this.pivot.scale.set(1 + this.landSquash * 0.04, 1 - this.landSquash * 0.06, 1 + this.landSquash * 0.04);

    // Secondary motion: lean into lateral velocity and look slightly toward the target lane.
    const targetLean = this.dead ? 0 : THREE.MathUtils.clamp(-c.lateralVelocity * 0.045, -0.3, 0.3);
    this.lean += (targetLean - this.lean) * (1 - Math.exp(-dt * 12));
    const targetYaw = this.dead ? 0 : THREE.MathUtils.clamp(-c.lateralVelocity * 0.03, -0.25, 0.25);
    this.yaw += (targetYaw - this.yaw) * (1 - Math.exp(-dt * 10));
    this.pivot.rotation.z = this.lean;
    this.pivot.rotation.y = this.yaw;

    this.root.position.x = !this.dead && view ? view.x : c.x;
    this.pivot.position.y = !this.dead && view ? view.y : c.y;
    this.blob.visible = c.y > -0.05;

    // Contact shadow shrinks and fades with height.
    const k = 1 / (1 + c.y * 0.9);
    this.blob.scale.setScalar(k);
    this.blob.material.opacity = k;

    this.anim.update(dt);

    // Footstep events: the run cycle has two foot contacts, at ~0 and ~0.5 of the clip.
    const run = this.anim.actions.run;
    if (run && this.anim.current === 'run' && c.grounded && !this.dead && dt > 0) {
      const phase = Math.floor((run.time / run.getClip().duration) * 2);
      if (phase !== this._stepPhase) {
        this._stepPhase = phase;
        this.onStep?.();
      }
    }
  }

  _updateDead(dt) {
    const c = this.controller;
    // gravity toward the floor (deck, or the bottom of the pit)
    const floor = this.deathKind === 'pit' ? -6 : 0;
    this.deadVy -= 30 * dt;
    c.y = Math.max(floor, c.y + this.deadVy * dt);
    if (c.y === floor) this.deadVy = 0;
    // knock-back slides the body away from the obstacle and settles
    this.root.position.z += this.knockback * dt;
    this.knockback *= Math.exp(-dt * 3.5);
    c.lateralVelocity *= Math.exp(-dt * 8);
  }

  /** Time scale that fits a clip into the gameplay duration of the move. */
  _fit(state, seconds) {
    const d = this.anim.duration(state);
    return d > 0 ? THREE.MathUtils.clamp(d / seconds, 0.6, 2.5) : 1;
  }

  dispose() {
    this.anim.dispose();
    this.model.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      }
    });
  }
}
