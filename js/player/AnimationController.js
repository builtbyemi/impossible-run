import * as THREE from 'three';

/**
 * Wraps THREE.AnimationMixer with named logical states and cross-fading.
 *
 * Logical states are resolved from the model's clip names via patterns, so a different rigged
 * character (Mixamo, Quaternius, etc.) can be dropped in without code changes:
 *   idle, run, jump, slide, land, hit, death
 *
 * Looping states (idle, run) are "base" states. One-shot states (jump, slide, hit, land) play once
 * and automatically fade back to the current base state. `death` clamps on its last frame.
 */
const PATTERNS = {
  idle: [/idle_neutral$/i, /(^|[|_])idle$/i, /idle/i],
  run: [/(^|[|_])run$/i, /running$/i, /(^|[|_])run(?!.*(gun|shoot|jump))/i],
  jump: [/runningjump/i, /(^|[|_])jump$/i, /jump(?!_idle|_land)/i],
  slide: [/slide/i, /roll/i, /duck/i],
  land: [/jump_?land/i, /land/i],
  hit: [/hitreact/i, /recievehit$/i, /receivehit$/i, /hit/i],
  death: [/death/i, /die/i],
  walk: [/(^|[|_])walk$/i, /walking$/i],
};

const ONE_SHOT = new Set(['jump', 'slide', 'hit', 'land', 'death']);

export class AnimationController {
  constructor(root, clips, { rootBoneName = null } = {}) {
    this.mixer = new THREE.AnimationMixer(root);
    this.clips = clips;
    this.actions = {};
    this.clipNames = {};
    this.base = 'idle';
    this.current = null;
    this.runSpeedScale = 1;

    // Prefer clips that carry the armature prefix duplicates only once (some exports duplicate clips).
    const unique = new Map();
    for (const c of clips) if (!unique.has(c.name)) unique.set(c.name, c);
    const list = [...unique.values()];

    for (const [state, patterns] of Object.entries(PATTERNS)) {
      let clip = null;
      for (const re of patterns) {
        clip = list.find((c) => re.test(c.name));
        if (clip) break;
      }
      if (!clip) continue;
      clip = clip.clone();
      if (rootBoneName && state !== 'death' && state !== 'hit') AnimationController.stripRootMotion(clip, rootBoneName);
      const action = this.mixer.clipAction(clip);
      if (ONE_SHOT.has(state)) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions[state] = action;
      this.clipNames[state] = clip.name;
    }

    this.mixer.addEventListener('finished', (e) => {
      const finishedState = Object.keys(this.actions).find((k) => this.actions[k] === e.action);
      // `locked` (set on crash) keeps hit/death reactions from being replaced by the run cycle
      if (finishedState && finishedState !== 'death' && !this.locked && this.current === finishedState) {
        this.play(this.base, 0.18);
      }
    });
  }

  /**
   * Remove horizontal root translation (keep vertical bob) so the runner stays on the treadmill.
   */
  static stripRootMotion(clip, rootBoneName) {
    for (const track of clip.tracks) {
      if (!track.name.endsWith('.position')) continue;
      const node = track.name.slice(0, -'.position'.length);
      if (node !== rootBoneName) continue;
      const v = track.values;
      const x0 = v[0];
      const z0 = v[2];
      for (let i = 0; i < v.length; i += 3) {
        v[i] = x0;
        v[i + 2] = z0;
      }
    }
  }

  has(state) {
    return !!this.actions[state];
  }

  setBase(state, fade = 0.3) {
    if (!this.actions[state]) return;
    this.base = state;
    if (!this.current || !ONE_SHOT.has(this.current) || this.current === 'death') this.play(state, fade);
  }

  play(state, fade = 0.25, { timeScale = 1, force = false } = {}) {
    const next = this.actions[state];
    if (!next) return false;
    const prev = this.current ? this.actions[this.current] : null;
    if (prev === next && !force) return true;

    next.reset();
    next.enabled = true;
    next.setEffectiveTimeScale(state === 'run' ? this.runSpeedScale : timeScale);
    next.setEffectiveWeight(1);
    if (prev && prev !== next) next.crossFadeFrom(prev, fade, true);
    next.play();
    this.current = state;
    return true;
  }

  /** Sync run cadence with ground speed so feet do not skate. */
  setRunSpeed(scale) {
    this.runSpeedScale = scale;
    if (this.current === 'run') this.actions.run.setEffectiveTimeScale(scale);
  }

  duration(state) {
    return this.actions[state]?.getClip().duration ?? 0;
  }

  update(dt) {
    this.mixer.update(dt);
  }

  stopAll() {
    this.mixer.stopAllAction();
    this.locked = false;
    this.current = null;
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
  }
}
