import * as THREE from 'three';
import { ASSETS, RUN, SCORE } from '../config.js';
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
import { Obstacles, speedAt, difficultyAt } from '../world/Obstacles.js';
import { Player } from '../player/Player.js';
import { CameraController } from '../camera/CameraController.js';
import { HUD } from '../ui/HUD.js';
import { Menus } from '../ui/Menus.js';
import { LoadingScreen } from '../ui/LoadingScreen.js';

const TEX = 'assets/textures/';
const GAME_OVER_SCREEN_DELAY = 1.35; // seconds of crash animation before the results appear

/**
 * Top-level orchestrator: loading, state machine, gameplay rules (speed, scoring, collisions),
 * per-frame update order and rendering.
 *
 * States: READY (main menu, live 3D scene) -> PLAYING <-> PAUSED, PLAYING -> GAME_OVER -> READY.
 * Restart = READY + PLAYING in the same frame: the world, obstacles and runner are reset in
 * place, no page reload.
 *
 * Update order per frame:
 *   player (input, controller, animation) -> world (scroll, time of day, weather)
 *   -> obstacles (spawn, collide, coins) -> scoring -> camera -> audio -> HUD, then render.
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

    const params = new URLSearchParams(location.search);
    this.showFps = params.has('fps');
    this.god = params.has('god'); // verification aid: no collisions
    this.warp = Number(params.get('warp')) || 0; // verification aid: start a run N metres in (late-game difficulty)

    this.speed = 0;
    this.survival = 0;
    this.score = 0;
    this.coins = 0;
    this.multiplier = 1;
    this.bestScore = Storage.get('bestScore', 0);
    this.bestDistance = Storage.get('bestDistance', 0);
    this.crash = null;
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

    this.input = new Input(this.canvas);
    this.player = new Player(character, this.input);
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

    // ---- precompile shaders (obstacles are spawned once so their programs compile too)
    this.loading.setProgress(0.96, 'Compiling shaders…');
    this.world.update(0, 0, false, 0, this.cameraCtl.camera, r, this.player.position);
    this.obstacles.update(0, 400, 0, this.player.controller, 0, false);
    await r.compileAsync(this.scene, this.cameraCtl.camera).catch(() => {});
    this.obstacles.reset();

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

    // Optional start overrides for demos / verification: ?tod=night&weather=rain
    const params = new URLSearchParams(location.search);
    if (params.get('tod')) this.world.timeOfDay.setOverride(params.get('tod'), true);
    if (params.get('weather')) this.world.weather.force(params.get('weather'), true);
    this.world.sky.invalidate();
    this.loading.hide();
    this.loop.start();
  }

  // ------------------------------------------------------------- input
  _bindInput() {
    this.input.on('start', (e) => {
      this.audio.unlock();
      if (this.menus.settingsOpen || this.state.timeInState < 0.25) return;
      if (this.state.is(State.READY)) {
        e?.preventDefault?.();
        this.startRun();
      } else if (this.state.is(State.GAME_OVER) && this.state.timeInState > GAME_OVER_SCREEN_DELAY + 0.3) {
        this.restart();
      }
    });
    this.input.on('pause', () => {
      if (this.menus.settingsOpen) return this.menus.closeSettings();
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

    // Demonstration / verification keys.
    const tod = this.world.timeOfDay;
    const weather = this.world.weather;
    this.input.on('key', (e) => {
      switch (e.code) {
        case 'Digit1': tod.setOverride('day'); break;
        case 'Digit2': tod.setOverride('afternoon'); break;
        case 'Digit3': tod.setOverride('sunset'); break;
        case 'Digit4': tod.setOverride('night'); break;
        case 'Digit0': tod.setOverride(null); break;
        case 'KeyR': weather.force('rain'); break;
        case 'KeyG': weather.force('windy'); break;
        case 'KeyC': weather.force('sunny'); break;
        case 'KeyX': weather.resumeAuto(); break;
        case 'KeyT': tod.speed = weather.speed = tod.speed === 1 ? 8 : 1; break;
        case 'KeyF': this.showFps = !this.showFps; break;
        case 'KeyM': this.audio.setMuted(!this.audio.muted); break;
        case 'KeyK': if (this.state.is(State.PLAYING)) this._crash('wall', null); break;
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

  // ------------------------------------------------------------- flow
  startRun() {
    if (!this.state.is(State.READY)) return;
    this.audio.unlock();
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
    this.state.set(State.READY);
    this.state.set(State.PLAYING);
  }

  toMainMenu() {
    if (this.state.is(State.PAUSED) || this.state.is(State.GAME_OVER)) this.state.set(State.READY);
  }

  _onStateChange(s, prev) {
    switch (s) {
      case State.READY:
        this.speed = 0;
        this.survival = 0;
        this.score = 0;
        this.coins = 0;
        this.multiplier = 1;
        this.crash = null;
        this._gameOverShown = false;
        this.world.reset();
        this.obstacles.reset();
        this.player.reset();
        this.cameraCtl.setMode('showcase');
        this.hud.setVisible(false);
        this.menus.showMenu(this.bestScore, this.bestDistance);
        this.audio.setMusicMode('menu');
        break;
      case State.PLAYING:
        if (prev === State.READY) {
          if (this.warp) {
            this.world.distance = this.warp;
            this.obstacles.reset();
            this.obstacles.nextRowDist = this.warp + 80;
          }
          this.speed = this.warp ? speedAt(this.warp) : RUN.startSpeed * 0.45;
          this.player.startRunning();
          this.cameraCtl.setMode('follow');
          this.audio.sfx('start');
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

  _crash(kind, obstacle) {
    if (!this.state.is(State.PLAYING)) return;
    this.crash = { kind, type: obstacle?.type ?? 'debug', at: this.world.distance };
    this.player.die(kind);
    this.cameraCtl.shake(kind === 'pit' ? 0.5 : 0.95);
    this.hud.flash();
    this.audio.sfx(kind === 'pit' ? 'fall' : 'impact');
    this.audio.sfx('gameOver');

    const distance = Math.floor(this.world.distance);
    const score = Math.floor(this.score);
    this.newBest = score > this.bestScore;
    if (this.newBest) {
      this.bestScore = score;
      Storage.set('bestScore', score);
      this.audio.sfx('newBest');
    }
    if (distance > this.bestDistance) {
      this.bestDistance = distance;
      Storage.set('bestDistance', distance);
    }
    this.state.set(State.GAME_OVER);
  }

  _showGameOver() {
    this._gameOverShown = true;
    const names = {
      car: 'Hit a parked car', bus: 'Crashed into an abandoned bus', roadblock: 'Tripped on a roadblock',
      concrete: 'Hit a concrete barrier', construction: 'Hit a construction barrier', debris: 'Tripped on debris',
      sign: 'Hit a hanging sign', beam: 'Hit a construction beam', pit: 'Fell into a pit', debug: 'Run ended',
    };
    this.menus.showGameOver({
      score: this.score,
      distance: this.world.distance,
      coins: this.coins,
      best: this.bestScore,
      newBest: this.newBest,
      cause: names[this.crash?.type] || '',
    });
  }

  // ------------------------------------------------------------- frame
  update(dt, rawDt) {
    const info = this.renderer.renderer.info.render;
    this.lastFrameStats = { calls: info.calls, triangles: info.triangles };
    this.renderer.renderer.info.reset();
    this.perf.sample(rawDt);
    this.state.update(dt);
    const playing = this.state.is(State.PLAYING);
    const paused = this.state.is(State.PAUSED);
    const over = this.state.is(State.GAME_OVER);

    if (playing) {
      this.survival += dt;
      const target = speedAt(this.world.distance);
      this.speed += (target - this.speed) * (1 - Math.exp(-dt * 2));
    } else if (over) {
      // wall: the world stops almost at once; pit: it keeps drifting while the runner drops
      this.speed *= Math.exp(-dt * (this.crash?.kind === 'pit' ? 2.5 : 14));
      if (!this._gameOverShown && this.state.timeInState > GAME_OVER_SCREEN_DELAY) this._showGameOver();
    } else if (!paused) {
      this.speed = 0; // menu: runner idles (paused keeps its speed for a seamless resume)
    }

    const simDt = paused ? 0 : dt;
    this._simTime = (this._simTime || 0) + simDt;
    this.player.update(simDt, this.speed);

    const prevDistance = this.world.distance;
    const atmos = this.world.update(simDt, this.speed, playing, this._simTime, this.cameraCtl.camera, this.renderer.renderer, this.player.position);
    const dz = this.world.distance - prevDistance;

    // obstacles, collisions and coins
    const res = this.obstacles.update(simDt, this.world.distance, dz, this.player.controller, this._simTime, playing && !this.god);
    if (playing) {
      if (res.coins) {
        this.coins += res.coins;
        this.score += res.coins * SCORE.perCoin * this.multiplier;
        this.audio.sfx('coin');
      }
      if (res.nearMiss) {
        this.score += 10 * this.multiplier;
        this.audio.sfx('nearMiss');
      }
      const mult = Math.min(SCORE.maxMultiplier, 1 + Math.floor(this.world.distance / SCORE.multiplierStep));
      if (mult > this.multiplier) {
        this.multiplier = mult;
        this.hud.toast(`MULTIPLIER ×${mult}`);
      }
      this.score += dz * SCORE.perMetre * this.multiplier;
      if (res.hit) this._crash(res.hit.kind, res.hit.o);
    }

    this.player.setNightFactor(atmos.lamps);
    this.effects.setNightFactor(atmos.lamps);
    this.obstacles.setNight(atmos.lamps);
    this.cameraCtl.update(simDt, this.player, this.speed, this._simTime);

    const difficulty = difficultyAt(this.world.distance);
    this.audio.setIntensity(difficulty);
    this.audio.update(dt, {
      rain: paused ? 0 : atmos.rain,
      gust: paused ? 0 : atmos.gust,
      nightFactor: atmos.lamps,
      speed: this.speed,
      running: playing,
    });

    this.hud.update({
      score: this.score,
      multiplier: this.multiplier,
      distance: this.world.distance,
      coins: this.coins,
      best: Math.max(this.bestScore, this.score),
      todLabel: atmos.label,
      weatherLabel: this.world.weather.state.label,
    });
    if (this.showFps || this.loop.frame % 30 === 0) {
      const st = this.lastFrameStats;
      this.hud.setFps(
        this.showFps,
        `${this.perf.fps.toFixed(0)} fps · ${this.perf.tierName} · pr ${this.perf.pixelRatio.toFixed(2)}\n${st.calls} calls · ${(st.triangles / 1000).toFixed(0)}k tris · ${this.obstacles.active.length} obst`,
      );
    }
  }

  render(dt) {
    this.effects.render(dt);
  }

  /** Exposed for automated verification (see README). */
  debugSnapshot() {
    return {
      state: this.state.current,
      distance: this.world.distance,
      survival: this.survival,
      speed: this.speed,
      difficulty: difficultyAt(this.world.distance),
      score: this.score,
      coins: this.coins,
      multiplier: this.multiplier,
      bestScore: this.bestScore,
      bestDistance: this.bestDistance,
      crash: this.crash,
      lane: this.player.controller.lane,
      x: this.player.controller.x,
      y: this.player.controller.y,
      sliding: this.player.controller.sliding,
      obstacleStats: { ...this.obstacles.stats },
      activeObstacles: this.obstacles.active.length,
      activeCoins: this.obstacles.coins.length,
      timeOfDay: this.world.timeOfDay.state.label,
      weather: { ...this.world.weather.state },
      animation: this.player.anim.current,
      clips: this.player.anim.clipNames,
      lastSfx: this.audio.lastSfx,
      audioState: this.audio.ctx?.state ?? 'locked',
      musicStep: this.audio.music?.step ?? -1,
      musicMode: this.audio.music?.mode ?? null,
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
