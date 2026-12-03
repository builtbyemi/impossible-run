import * as THREE from 'three';
import { ASSETS, DIFFICULTY } from '../config.js';
import { State, GameState } from './GameState.js';
import { GameLoop } from './GameLoop.js';
import { Renderer } from '../rendering/Renderer.js';
import { Effects } from '../rendering/Effects.js';
import { AssetManager } from '../systems/AssetManager.js';
import { PerformanceManager } from '../systems/PerformanceManager.js';
import { AudioManager } from '../systems/AudioManager.js';
import { Input } from '../systems/Input.js';
import { Storage } from '../systems/Storage.js';
import { World } from '../world/World.js';
import { Obstacles } from '../world/Obstacles.js';
import { SpeedLines } from '../world/SpeedLines.js';
import { Player } from '../player/Player.js';
import { CameraController } from '../camera/CameraController.js';
import { HUD } from '../ui/HUD.js';
import { Menus } from '../ui/Menus.js';
import { LoadingScreen } from '../ui/LoadingScreen.js';
import { RunSim } from '../sim/RunSim.js';
import { speedAt, stageAt } from '../sim/ObstacleField.js';
import { SIM_VERSION, TICK } from '../sim/determinism.js';
import { Api } from '../net/Api.js';

const TEX = 'assets/textures/';
const GAME_OVER_SCREEN_DELAY = 1.35; // seconds of crash animation before the results appear
const MAX_STEPS_PER_FRAME = 12;

const CAUSES = {
  car: 'Hit a parked car', bus: 'Crashed into an abandoned bus', roadblock: 'Tripped on a roadblock',
  concrete: 'Hit a concrete barrier', construction: 'Hit a construction barrier', debris: 'Tripped on debris',
  sign: 'Hit a hanging sign', beam: 'Hit a construction beam', pit: 'Fell into a pit', debug: 'Run ended', quit: 'Run abandoned',
};

function randomSeed() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0];
}

/**
 * Top-level orchestrator: loading, state machine, run lifecycle, rendering and online play.
 *
 * Gameplay is decided by a deterministic fixed-step simulation (js/sim/RunSim.js) seeded by the
 * server. Each frame the simulation advances in whole ticks; rendering interpolates between the
 * last two ticks. At the end of a ranked run the seed-bound input log is submitted and the server
 * replays it to verify the score.
 *
 * States: READY (main menu) -> PLAYING <-> PAUSED, PLAYING -> GAME_OVER -> READY.
 */
export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.loading = new LoadingScreen();
    this.hud = new HUD();
    this.state = new GameState();
    this.perf = new PerformanceManager();
    this.audio = new AudioManager();
    this.assets = new AssetManager();
    this.api = new Api();

    const params = new URLSearchParams(location.search);
    this.showFps = params.has('fps');
    this.god = params.has('god'); // testing aid: no collisions (never ranked)
    this.warp = Number(params.get('warp')) || 0; // testing aid: start N metres in (never ranked)
    this.debugRun = this.god || this.warp > 0;

    this.sim = null;
    this.run = null; // { ticket, ranked, submitted, result }
    this.speed = 0;
    this.renderDistance = 0;
    this.acc = 0;
    this.prev = { d: 0, x: 0, y: 0 };
    this.view = { x: 0, y: 0 };
    this.bestScore = Storage.get('bestScore', 0);
    this.bestDistance = Storage.get('bestDistance', 0);
    this.crash = null;
    this._starting = false;
  }

  async init() {
    this.loading.setStatus('Initialising renderer…');
    this.renderer = new Renderer(this.canvas, this.perf);
    const r = this.renderer.renderer;

    this.scene = new THREE.Scene();
    this.cameraCtl = new CameraController(window.innerWidth / window.innerHeight);
    this.cameraCtl.setAspect(window.innerWidth / window.innerHeight);
    this.effects = new Effects(r, this.scene, this.cameraCtl.camera, this.perf.quality);

    // ---- assets
    this.assets.onProgress = (f, url) => this.loading.setProgress(f * 0.9, `Loading ${url.split('/').pop()}`);
    const t = (name, srgb) => this.assets.loadTexture(TEX + name, { srgb });
    const [character, treeA, treeB, ...tex] = await Promise.all([
      this.assets.loadGLTF(ASSETS.character),
      this.assets.loadGLTF('assets/models/tree_broadleaf.glb', { optional: true }),
      this.assets.loadGLTF('assets/models/tree_pine.glb', { optional: true }),
      t('asphalt_color.jpg', true), t('asphalt_normal.jpg'), t('asphalt_roughness.jpg'),
      t('grass_color.jpg', true), t('grass_normal.jpg'),
      t('metalplates_color.jpg', true), t('metalplates_normal.jpg'), t('metalplates_roughness.jpg'), t('metalplates_metalness.jpg'),
      t('concrete_color.jpg', true), t('concrete_normal.jpg'), t('concrete_roughness.jpg'),
      t('paving_color.jpg', true), t('paving_normal.jpg'), t('paving_roughness.jpg'),
    ]);
    const textures = {
      asphaltColor: tex[0], asphaltNormal: tex[1], asphaltRoughness: tex[2],
      grassColor: tex[3], grassNormal: tex[4],
      metalColor: tex[5], metalNormal: tex[6], metalRoughness: tex[7], metalMetalness: tex[8],
      concreteColor: tex[9], concreteNormal: tex[10], concreteRoughness: tex[11],
      pavingColor: tex[12], pavingNormal: tex[13], pavingRoughness: tex[14],
    };

    // ---- world, obstacles & player
    this.loading.setProgress(0.92, 'Building world…');
    this.world = new World({ scene: this.scene, renderer: r, quality: this.perf.quality, textures, treeGltfs: [treeA, treeB] });
    this.obstacles = new Obstacles(this.scene, this.perf.quality);
    this.speedLines = new SpeedLines(this.scene, this.perf.quality.name === 'low' ? 32 : 56);

    this.input = new Input(this.canvas);
    this.player = new Player(character);
    this.scene.add(this.player.root);
    this.player.onStep = () => this.audio.footstep(0.1 + this.world.atmosphere.wetness * 0.1);
    this.player.onEvent = (e) => this._onPlayerEvent(e);
    this.player.reset();
    console.info('[Game] Character clips mapped:', this.player.anim.clipNames);

    this.menus = new Menus({
      audio: this.audio,
      onPlay: () => this.startRun(),
      onResume: () => this.resume(),
      onRestart: () => this.restart(),
      onMainMenu: () => this.toMainMenu(),
      onSaveProfile: (mode, name, contact) => this.saveProfile(mode, name, contact),
      onRecover: (name, code) => this.recoverAccount(name, code),
      onLeaderboardView: (view) => this.leaderboardView(view),
      isRegistered: () => this.api.registered,
      myId: () => this.api.profile?.id,
    });

    this._bindInput();
    this._bindResize();
    this.perf.onDegrade = () => {
      if (!r.shadowMap.enabled) return;
      console.info('[Performance] Sustained low frame rate - disabling shadow maps');
      r.shadowMap.enabled = false;
      this.world.lighting.key.castShadow = false;
      this.scene.traverse((o) => {
        if (o.material) [].concat(o.material).forEach((m) => (m.needsUpdate = true));
      });
    };

    // ---- precompile shaders (a throwaway field is shown once so obstacle programs compile too)
    this.loading.setProgress(0.96, 'Compiling shaders…');
    this.world.update(0, 0, false, 0, this.cameraCtl.camera, r, this.player.position);
    const warm = new RunSim(1);
    this.obstacles.attach(warm.field);
    warm.field.spawnAhead(400);
    await r.compileAsync(this.scene, this.cameraCtl.camera).catch(() => {});
    this.obstacles.attach(null);

    this.state.onChange((s, prev) => this._onStateChange(s, prev));
    this.loop = new GameLoop({
      update: (dt, raw) => this.update(dt, raw),
      render: (dt) => this.render(dt),
    });
    this.loop.onHidden = () => {
      if (this.state.is(State.PLAYING)) this.pause();
      this.audio.suspend();
    };
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !this.state.is(State.PLAYING)) this.audio.resume();
    });

    this.update(1 / 60, 1 / 60);
    this.render(1 / 60);

    this.loading.setProgress(1, 'Ready');
    this.state.set(State.READY);

    const params = new URLSearchParams(location.search);
    if (params.get('tod')) this.world.timeOfDay.setOverride(params.get('tod'), true);
    if (params.get('weather')) this.world.weather.force(params.get('weather'), true);
    this.world.sky.invalidate();
    this.loading.hide();
    this.loop.start();

    this._initProfile();
  }

  // ------------------------------------------------------------- player identity / online
  async _initProfile() {
    const p = this.api.profile;
    const pending = Storage.get('pendingRegistration', null);
    if (!this.api.registered && pending) {
      // registered while offline: finish it now
      const r = await this.api.register(pending.name, pending.contact);
      if (r.ok) {
        Storage.set('pendingRegistration', null);
        this.menus.showRecoveryCode(r.data.recoveryCode);
      }
    }
    if (!this.api.registered && !pending) {
      this.menus.setPlayer(p?.name || '', false);
      this.menus.openProfileForm('register', { name: p?.name || '' });
    } else {
      this.menus.setPlayer(this.api.profile?.name || pending?.name, this.api.registered);
    }
    this._refreshNetNote();
    this.refreshCompetition();
    if (!this.api.registered) return;

    const prof = await this.api.fetchProfile();
    if (prof.ok) {
      this.menus.setPlayer(this.api.profile.name, true);
      const c = prof.data.player.contact;
      if (!c.whatsapp && !c.telegram) this.menus.openProfileForm('contact', { contact: c, canCancel: true });
    } else if (prof.status === 401) {
      this.menus.setPlayer(this.api.profile?.name || '', false);
      this.menus.openProfileForm('register', { name: this.api.profile?.name || '' });
    }
    const results = await this.api.flushPending();
    if (results.length) console.info('[Net] Re-submitted pending runs:', results.map((r) => r.data?.status || r.error));
  }

  _refreshNetNote() {
    if (this.debugRun) this.menus.setNetNote('Testing mode (?god / ?warp): runs are not ranked.');
    else if (!this.api.registered) this.menus.setNetNote('Offline: runs will not count for leaderboards until the server can be reached.');
    else this.menus.setNetNote('');
  }

  /** Registration / rename / contact form. Returns { error } or { recoveryCode }. */
  async saveProfile(mode, name, contact) {
    if (mode === 'register') {
      const r = await this.api.register(name, contact);
      if (r.ok) {
        Storage.set('pendingRegistration', null);
        this.menus.setPlayer(this.api.profile.name, true);
        this._refreshNetNote();
        this.refreshCompetition();
        return { recoveryCode: r.data.recoveryCode };
      }
      if (r.status === 0 || r.status >= 500) {
        // server unreachable: play unranked now, finish registration automatically later
        Storage.set('pendingRegistration', { name, contact });
        this.api.setLocalName(name);
        this.menus.setPlayer(name, false);
        this._refreshNetNote();
        return {};
      }
      return { error: r.error };
    }
    if (mode === 'rename') {
      const r = await this.api.rename(name);
      if (r.ok) {
        this.menus.setPlayer(this.api.profile.name, true);
        return {};
      }
      return { error: r.status === 0 ? 'Network unavailable — try again in a moment.' : r.error };
    }
    const r = await this.api.updateContact(contact);
    return r.ok ? {} : { error: r.status === 0 ? 'Network unavailable — try again in a moment.' : r.error };
  }

  async recoverAccount(name, code) {
    const r = await this.api.recover(name, code);
    if (!r.ok) return { error: r.status === 0 ? 'Network unavailable — try again in a moment.' : r.error };
    Storage.set('pendingRegistration', null);
    this.menus.setPlayer(this.api.profile.name, true);
    this._refreshNetNote();
    this.refreshCompetition();
    return { recoveryCode: r.data.recoveryCode };
  }

  leaderboardView(view) {
    if (view === 'weekly') {
      const c = this.competition;
      return c ? this.api.leaderboard('weekly', { id: c.id }) : this.api.leaderboard('competition');
    }
    return this.api.leaderboard(view);
  }

  // ------------------------------------------------------------- weekly competition
  /** Fetch the featured competition (server-scheduled) and this player's standing in it. */
  async refreshCompetition() {
    const r = await this.api.leaderboard('competition');
    if (!r.ok) return;
    const prevState = this.competition?.state;
    this.competition = r.data.competition;
    // server clock offset: countdowns never trust the device clock
    this.serverOffset = new Date(r.data.serverNow).getTime() - Date.now();
    this.compStanding = null;
    if (this.competition && this.api.registered) {
      const me = await this.api.leaderboard('me');
      if (me.ok && me.data.current?.id === this.competition.id) this.compStanding = me.data.current.standing;
    }
    if (prevState === 'ACTIVE' && this.competition?.state !== 'ACTIVE') {
      this.compEndedNotice = 'The challenge has ended. Submissions are closed — tap to see the final results.';
      if (this.state.is(State.READY)) this.hud.toast('CHALLENGE ENDED');
    }
    this._renderCompetition();
  }

  _countdownText() {
    const c = this.competition;
    if (!c) return '';
    const now = Date.now() + (this.serverOffset || 0);
    const target = c.state === 'UPCOMING' ? new Date(c.startsAt).getTime() : new Date(c.endsAt).getTime();
    if (c.state === 'COMPLETED' || c.state === 'ARCHIVED') return 'FINAL';
    let ms = Math.max(0, target - now);
    if (ms === 0 && !this._compRefreshing) {
      // deadline crossed while the game is open: ask the server for the new state
      this._compRefreshing = true;
      setTimeout(() => this.refreshCompetition().finally(() => (this._compRefreshing = false)), 1500);
    }
    const d = Math.floor(ms / 86400000);
    ms -= d * 86400000;
    const h = Math.floor(ms / 3600000);
    ms -= h * 3600000;
    const m = Math.floor(ms / 60000);
    const s = Math.floor((ms - m * 60000) / 1000);
    const label = c.state === 'UPCOMING' ? 'STARTS IN' : 'ENDS IN';
    const body = d > 0 ? `${d}d ${h}h ${m}m` : h > 0 ? `${h}h ${m}m` : `${m}m ${String(s).padStart(2, '0')}s`;
    return `⏱️ ${label} ${body}`;
  }

  _renderCompetition() {
    this.menus.renderCompetition(this.competition, this.compStanding, this._countdownText(), this.compEndedNotice);
  }

  // ------------------------------------------------------------- input
  _bindInput() {
    for (const action of ['left', 'right', 'up', 'down']) {
      this.input.on(action, () => {
        if (this.state.is(State.PLAYING) && this.sim && !this.sim.over) this.sim.queue(action);
      });
    }
    this.input.on('start', (e) => {
      this.audio.unlock();
      if (this.menus.overlayOpen || this.state.timeInState < 0.25) return;
      if (this.state.is(State.READY)) {
        e?.preventDefault?.();
        this.startRun();
      } else if (this.state.is(State.GAME_OVER) && this.state.timeInState > GAME_OVER_SCREEN_DELAY + 0.3) {
        this.restart();
      }
    });
    this.input.on('pause', () => {
      if (this.menus.settingsOpen) return this.menus.closeSettings();
      if (this.menus.leaderboardOpen) return this.menus.closeLeaderboard();
      if (this.state.is(State.PLAYING)) this.pause();
      else if (this.state.is(State.PAUSED)) this.resume();
    });
    this.hud.pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hud.pauseBtn.blur();
      this.audio.sfx('click');
      if (this.state.is(State.PLAYING)) this.pause();
      else if (this.state.is(State.PAUSED)) this.resume();
    });

    // Demonstration keys (cosmetic only: time of day, weather, fps, mute).
    const tod = this.world.timeOfDay;
    const weather = this.world.weather;
    this.input.on('key', (e) => {
      switch (e.code) {
        case 'Digit1': tod.setOverride('day'); break;
        case 'Digit2': tod.setOverride('afternoon'); break;
        case 'Digit3': tod.setOverride('sunset'); break;
        case 'Digit4': tod.setOverride('night'); break;
        case 'Digit5': tod.setOverride('morning'); break;
        case 'Digit6': tod.setOverride('dawn'); break;
        case 'Digit0': tod.setOverride(null); break;
        case 'KeyR': weather.force('rain'); break;
        case 'KeyG': weather.force('windy'); break;
        case 'KeyC': weather.force('sunny'); break;
        case 'KeyX': weather.resumeAuto(); break;
        case 'KeyT': tod.speed = weather.speed = tod.speed === 1 ? 8 : 1; break;
        case 'KeyF': this.showFps = !this.showFps; break;
        case 'KeyM': this.audio.setMuted(!this.audio.muted); break;
        case 'KeyK':
          // forced crash exists only for unranked testing runs
          if (this.state.is(State.PLAYING) && this.sim && !this.run?.ranked) {
            this.sim.crash = { kind: 'wall', type: 'debug', tick: this.sim.tick, distance: this.sim.distance };
          }
          break;
        default: break;
      }
    });
  }

  _bindResize() {
    this.renderer.onResize((w, h, pr) => {
      this.cameraCtl.setAspect(w / h);
      this.effects.setSize(w, h, pr);
    });
  }

  // ------------------------------------------------------------- run lifecycle
  async startRun() {
    if (!this.state.is(State.READY) || this._starting || this.menus.overlayOpen) return;
    if (!this.api.profile?.name) {
      this.menus.openProfileForm('register');
      return;
    }
    this._starting = true;
    this.audio.unlock();
    const playBtn = document.getElementById('btn-play');
    playBtn.textContent = 'CONNECTING…';

    let ticket = null;
    let note = '';
    if (!this.debugRun) {
      if (!this.api.registered) await this._tryRegister(this.api.profile.name);
      if (this.api.registered) {
        const r = await this.api.startRun();
        if (r.ok && r.data?.simVersion === SIM_VERSION) ticket = r.data;
        else if (r.ok) note = 'A new version of the game is available — refresh the page to play ranked runs.';
        else note = r.status === 429 ? r.error : `Unranked run (${r.error})`;
      } else note = 'Unranked run (offline).';
    }
    playBtn.textContent = 'PLAY';
    this._starting = false;
    if (!this.state.is(State.READY)) return;

    this.run = { ticket, ranked: !!ticket, submitted: false, note, startedAt: performance.now() };
    this.sim = new RunSim(ticket ? ticket.seed : randomSeed());
    if (this.god) this.sim.invulnerable = true;
    if (this.warp) {
      this.sim.distance = this.warp;
      this.sim.field.nextRowDist = this.warp + 80;
      this.sim.speed = speedAt(this.warp);
    }
    this._stage = stageAt(this.sim.distance);
    this.obstacles.attach(this.sim.field);
    this.player.setController(this.sim.controller);
    this._syncPrev();
    this.acc = 0;
    this.state.set(State.PLAYING);
  }

  pause() {
    this.state.set(State.PAUSED);
  }

  resume() {
    if (this.state.is(State.PAUSED)) this.state.set(State.PLAYING);
  }

  restart() {
    this.audio.unlock();
    if (this.state.is(State.PLAYING)) return;
    this._abandonActiveRun();
    this.state.set(State.READY);
    this.startRun();
  }

  toMainMenu() {
    if (this.state.is(State.PAUSED) || this.state.is(State.GAME_OVER)) {
      this._abandonActiveRun();
      this.state.set(State.READY);
    }
  }

  /** Leaving a ranked run from the pause menu still records it (as a quit at the current tick). */
  _abandonActiveRun() {
    if (this.state.is(State.PAUSED) && this.run?.ranked && !this.run.submitted && this.sim && !this.sim.over) {
      this._submit('quit');
    }
  }

  _syncPrev() {
    const c = this.sim.controller;
    this.prev.d = this.sim.distance;
    this.prev.x = c.x;
    this.prev.y = c.y;
  }

  _onStateChange(s, prev) {
    switch (s) {
      case State.READY:
        this.speed = 0;
        this.renderDistance = 0;
        this.crash = null;
        this._gameOverShown = false;
        this.sim = null;
        this.obstacles.attach(null);
        this.world.reset();
        this.player.setController(null);
        this.player.reset();
        this.cameraCtl.setMode('showcase');
        this.hud.setVisible(false);
        this.menus.showMenu(this.bestScore, this.bestDistance);
        this.menus.setSubmitStatus('idle', '');
        this.audio.setMusicMode('menu');
        if (prev && performance.now() - (this._compFetchedAt || 0) > 20000) {
          this._compFetchedAt = performance.now();
          this.refreshCompetition();
        } else this._renderCompetition();
        break;
      case State.PLAYING:
        if (prev === State.READY) {
          this.player.startRunning();
          this.cameraCtl.setMode('follow');
          this.audio.sfx('start');
          if (this.run?.note) this.hud.toast(this.run.ranked ? 'RANKED RUN' : 'UNRANKED RUN');
          else if (this.run?.ranked) this.hud.toast('RANKED RUN');
        }
        this.menus.hideAll();
        this.hud.setVisible(true);
        this.audio.resume();
        this.audio.setMusicMode('run');
        break;
      case State.PAUSED:
        this.menus.show('pause');
        this.audio.setMusicMode('paused');
        break;
      case State.GAME_OVER:
        this.audio.setMusicMode('over');
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------- gameplay events
  _onPlayerEvent(e) {
    if (!this.state.is(State.PLAYING)) return;
    if (e === 'jump') this.audio.sfx('jump');
    else if (e === 'slide') this.audio.sfx('slide');
    else if (e === 'lane') this.audio.sfx('lane');
    else if (e === 'land') this.audio.sfx('land');
    else if (e === 'bump') this.audio.sfx('bump');
  }

  _crash() {
    if (!this.state.is(State.PLAYING)) return;
    const sim = this.sim;
    const kind = sim.crash.kind;
    this.crash = { kind, type: sim.crash.type };
    this.speed = sim.speed;
    this.player.die(kind);
    this.cameraCtl.shake(kind === 'pit' ? 0.5 : 0.95);
    this.hud.flash();
    this.audio.sfx(kind === 'pit' ? 'fall' : 'impact');
    this.audio.sfx('gameOver');

    const s = sim.summary();
    this.newBest = s.score > this.bestScore;
    if (this.newBest) {
      this.bestScore = s.score;
      Storage.set('bestScore', s.score);
      this.audio.sfx('newBest');
    }
    if (s.distance > this.bestDistance) {
      this.bestDistance = s.distance;
      Storage.set('bestDistance', s.distance);
    }
    this.state.set(State.GAME_OVER);

    if (this.run?.ranked) this._submit('crash');
    else this.menus.setSubmitStatus('offline', this.run?.note || 'Unranked run — not submitted.');
  }

  /** Send the seed-bound input log for server-side replay verification. */
  async _submit(endReason) {
    const run = this.run;
    if (!run?.ranked || run.submitted) return;
    run.submitted = true;
    const sim = this.sim;
    const payload = {
      runId: run.ticket.runId,
      simVersion: SIM_VERSION,
      endReason,
      inputs: sim.inputs,
      summary: sim.summary(),
      client: { playMs: Math.round(performance.now() - run.startedAt) },
    };
    const visible = endReason === 'crash';
    if (visible) this.menus.setSubmitStatus('pending', 'Submitting your run for verification…');
    const r = await this.api.submitRun(payload);
    run.result = r;
    if (!visible || this.run !== run) return;
    this._showSubmitResult(r);
  }

  _showSubmitResult(r) {
    if (!r.ok) {
      if (r.status === 0) this.menus.setSubmitStatus('offline', "Couldn't reach the server. Your run is saved and will be submitted automatically next time.");
      else this.menus.setSubmitStatus('rejected', `Submission failed: ${r.error}`);
      return;
    }
    const d = r.data;
    const score = Number(d.score).toLocaleString('en-US');
    if (d.status === 'verified') {
      let text = `Score ${score} verified by server replay${d.rank ? ` · leaderboard rank #${d.rank}` : ''}.`;
      if (d.competition?.counted) text += ` Counts for the weekly challenge: your rank #${d.competition.rank}.`;
      else if (d.competition?.best) text += ` Your weekly best is still ${Number(d.competition.best).toLocaleString('en-US')} (rank #${d.competition.rank}).`;
      if (d.challenge?.qualifies) text += ' Very high score: the organiser will review this run.';
      this._compFetchedAt = 0; // refresh the competition card when back on the menu
      this.menus.setSubmitStatus('verified', text);
    } else if (d.status === 'flagged') {
      this.menus.setSubmitStatus('flagged', `Score ${score} recorded but flagged for manual review: ${d.reasons.join('; ')}.`);
    } else {
      this.menus.setSubmitStatus('rejected', `Run rejected: ${d.reasons.join('; ')}.`);
    }
  }

  _showGameOver() {
    this._gameOverShown = true;
    const s = this.sim.summary();
    this.menus.showGameOver({
      score: s.score,
      distance: s.distance,
      coins: s.coins,
      best: this.bestScore,
      newBest: this.newBest,
      cause: CAUSES[this.crash?.type] || '',
    });
  }

  // ------------------------------------------------------------- frame
  _stepSimulation(dt) {
    const sim = this.sim;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= TICK && steps < MAX_STEPS_PER_FRAME && !sim.over) {
      this._syncPrev();
      const ev = sim.step();
      if (ev.coins) this.audio.sfx('coin');
      if (ev.nearMiss) this.audio.sfx('nearMiss');
      if (ev.multiplier) this.hud.toast(`MULTIPLIER ×${ev.multiplier}`);
      this.acc -= TICK;
      steps++;
    }
    if (steps === MAX_STEPS_PER_FRAME) this.acc = 0; // very long frame: drop the backlog (sim time just slows)
    const a = sim.over ? 1 : Math.min(1, this.acc / TICK);
    const c = sim.controller;
    this.renderDistance = this.prev.d + (sim.distance - this.prev.d) * a;
    this.view.x = this.prev.x + (c.x - this.prev.x) * a;
    this.view.y = this.prev.y + (c.y - this.prev.y) * a;
    this.speed = sim.speed;
    this._announceStage(sim);
    this._trafficCues(sim);
    if (sim.over) this._crash();
  }

  /** HUD call-out when the run enters a new difficulty stage (the curves themselves are continuous). */
  _announceStage(sim) {
    const s = stageAt(sim.distance);
    if (s > this._stage) {
      this._stage = s;
      this.hud.toast(`STAGE ${s + 1} · ${DIFFICULTY.stages[s].name}`);
    }
  }

  /** Audio cue: an oncoming vehicle in the runner's lane sounds its horn ~1.2 s before it arrives. */
  _trafficCues(sim) {
    const lane = sim.controller.lane;
    const v = Math.max(sim.speed, 1);
    for (const o of sim.field.active) {
      if (!o.k || o._honked || o.lane !== lane) continue;
      const t = (o.at - sim.distance) / v;
      if (t > 0.6 && t < 1.25) {
        o._honked = true;
        if (this._simTime - (this._lastHorn || -9) > 1.4) {
          this._lastHorn = this._simTime;
          this.audio.sfx(o.type === 'bus' ? 'hornBus' : 'horn');
        }
      }
    }
  }

  update(dt, rawDt) {
    const info = this.renderer.renderer.info.render;
    this.lastFrameStats = { calls: info.calls, triangles: info.triangles };
    this.renderer.renderer.info.reset();
    this.perf.sample(rawDt);
    this.state.update(dt);
    const playing = this.state.is(State.PLAYING);
    const paused = this.state.is(State.PAUSED);
    const over = this.state.is(State.GAME_OVER);

    if (playing && this.sim) {
      this._stepSimulation(dt);
    } else if (over) {
      // visual only: the world coasts to a stop after the crash
      this.speed *= Math.exp(-dt * (this.crash?.kind === 'pit' ? 2.5 : 14));
      this.renderDistance += this.speed * dt;
      if (!this._gameOverShown && this.state.timeInState > GAME_OVER_SCREEN_DELAY) this._showGameOver();
    } else if (!paused) {
      this.speed = 0;
      // live competition countdown on the menu (text only, once per second)
      if (this.state.is(State.READY) && this._simTime - (this._lastCountdown || 0) > 1) {
        this._lastCountdown = this._simTime;
        this._renderCompetition();
      }
    }

    const simDt = paused ? 0 : dt;
    this._simTime = (this._simTime || 0) + simDt;
    this.player.update(simDt, this.speed, playing ? this.view : null);

    const atmos = this.world.update(simDt, this.speed, !paused, this._simTime, this.cameraCtl.camera, this.renderer.renderer, this.player.position, this.renderDistance);
    // after a crash the traffic stops where it was (no car "driving through" the runner)
    this.obstacles.update(this.renderDistance, this._simTime, this.sim?.over ? this.sim.distance : this.renderDistance);

    this.player.setNightFactor(atmos.lamps);
    this.effects.setNightFactor(atmos.lamps);
    this.obstacles.setNight(atmos.lamps);
    this.cameraCtl.update(simDt, this.player, this.speed, this._simTime);
    this.speedLines.update(simDt, playing ? this.speed : 0, this.cameraCtl.camera, atmos.particleLight);

    const sim = this.sim;
    this.audio.setIntensity(sim ? sim.difficulty : 0);
    this.audio.update(dt, {
      rain: paused ? 0 : atmos.rain,
      gust: paused ? 0 : atmos.gust,
      nightFactor: atmos.lamps,
      speed: this.speed,
      running: playing,
    });

    const score = sim ? sim.score : 0;
    this.hud.update({
      score,
      multiplier: sim ? sim.multiplier : 1,
      distance: sim ? sim.distance : 0,
      coins: sim ? sim.coins : 0,
      best: Math.max(this.bestScore, score),
      todLabel: atmos.label,
      weatherLabel: this.world.weather.state.label,
    });
    if (this.showFps || this.loop.frame % 30 === 0) {
      const st = this.lastFrameStats;
      this.hud.setFps(
        this.showFps,
        `${this.perf.fps.toFixed(0)} fps · ${this.perf.tierName} · pr ${this.perf.pixelRatio.toFixed(2)}\n${st.calls} calls · ${(st.triangles / 1000).toFixed(0)}k tris · ${sim ? sim.field.active.length : 0} obst`,
      );
    }
  }

  render(dt) {
    this.effects.render(dt);
  }

  /** Exposed for automated verification (see README). */
  debugSnapshot() {
    const sim = this.sim;
    const c = sim ? sim.controller : this.player.controller;
    return {
      state: this.state.current,
      ranked: !!this.run?.ranked,
      runId: this.run?.ticket?.runId ?? null,
      submit: this.run?.result ? { ok: this.run.result.ok, status: this.run.result.status, data: this.run.result.data } : null,
      distance: sim ? sim.distance : 0,
      ticks: sim ? sim.tick : 0,
      speed: this.speed,
      difficulty: sim ? sim.difficulty : 0,
      score: sim ? sim.score : 0,
      coins: sim ? sim.coins : 0,
      multiplier: sim ? sim.multiplier : 1,
      inputs: sim ? sim.inputs.length : 0,
      bestScore: this.bestScore,
      bestDistance: this.bestDistance,
      crash: this.crash,
      lane: c.lane,
      x: c.x,
      y: c.y,
      sliding: c.sliding,
      obstacleStats: sim ? { ...sim.field.stats } : {},
      activeObstacles: sim ? sim.field.active.length : 0,
      timeOfDay: this.world.timeOfDay.state.label,
      weather: { ...this.world.weather.state },
      animation: this.player.anim.current,
      lastSfx: this.audio.lastSfx,
      audioState: this.audio.ctx?.state ?? 'locked',
      musicMode: this.audio.music?.mode ?? null,
      player: this.api.profile ? { id: this.api.profile.id, name: this.api.profile.name, registered: this.api.registered } : null,
      fps: this.perf.fps,
      tier: this.perf.tierName,
      pixelRatio: this.perf.pixelRatio,
      drawCalls: this.lastFrameStats?.calls ?? 0,
      triangles: this.lastFrameStats?.triangles ?? 0,
    };
  }

  dispose() {
    this.loop?.dispose();
    this.input?.dispose();
    this.player?.dispose();
    this.world?.dispose();
    this.effects?.dispose();
    this.renderer?.dispose();
  }
}
