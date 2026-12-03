import { MusicSystem } from './MusicSystem.js';
import { Storage } from './Storage.js';

/**
 * All game audio, synthesised with the Web Audio API (no audio files to load or license).
 *
 * Mix:  sfxBus (ambience + effects) ----------------+
 *       musicBus -> musicFilter (menu/pause muffle) -+-> master -> limiter -> speakers
 *
 * Ambience: rain / wind noise beds, air rush, city hum, footsteps on the run clip's foot contacts.
 * Effects:  jump, land, slide, lane, bump, coin, near miss, impact, fall, game over, UI clicks.
 * Music:    MusicSystem, an original procedural synthwave track (see MusicSystem.js).
 *
 * The AudioContext is created on the first user gesture (browser autoplay policy).
 * Music volume, effects volume and mute are persisted in LocalStorage.
 */
export class AudioManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    const saved = Storage.get('audio', {});
    this.muted = !!saved.muted;
    this.musicVolume = saved.music ?? 0.7;
    this.sfxVolume = saved.sfx ?? 0.8;
    this.music = null;
    this._mode = 'menu';
  }

  _save() {
    Storage.set('audio', { muted: this.muted, music: this.musicVolume, sfx: this.sfxVolume });
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      // 'playback' asks the browser for larger audio buffers: slightly more latency (irrelevant for
      // music/effects) but far fewer buffer underruns — the main cause of crackling on low-end
      // laptops and Android phones while the GPU/main thread is busy.
      this.ctx = new AC({ latencyHint: 'playback' });
    } catch {
      try {
        this.ctx = new AC();
      } catch {
        return;
      }
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 8;
    limiter.ratio.value = 4;
    limiter.attack.value = 0.006;
    limiter.release.value = 0.25;
    this.master.connect(limiter).connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.sfxVolume;
    this.sfxBus.connect(this.master);

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.musicVolume * 0.55;
    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 20000;
    this.musicBus.connect(this.musicFilter).connect(this.master);
    this.music = new MusicSystem(ctx, this.musicBus);
    this.music.start();
    this.setMusicMode(this._mode);

    const noise = this._noiseBuffer(3);

    // Rain bed.
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    const rainSrc = this._loop(noise);
    const rainBp = ctx.createBiquadFilter();
    rainBp.type = 'bandpass';
    rainBp.frequency.value = 2600;
    rainBp.Q.value = 0.4;
    const rainHs = ctx.createBiquadFilter();
    rainHs.type = 'highshelf';
    rainHs.frequency.value = 6000;
    rainHs.gain.value = 4;
    rainSrc.connect(rainBp).connect(rainHs).connect(this.rainGain).connect(this.sfxBus);

    // Wind bed.
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    const windSrc = this._loop(noise, 0.7);
    this.windLp = ctx.createBiquadFilter();
    this.windLp.type = 'lowpass';
    this.windLp.frequency.value = 400;
    this.windLp.Q.value = 6;
    windSrc.connect(this.windLp).connect(this.windGain).connect(this.sfxBus);

    // Air rush from running.
    this.rushGain = ctx.createGain();
    this.rushGain.gain.value = 0;
    const rushSrc = this._loop(noise, 1.3);
    const rushLp = ctx.createBiquadFilter();
    rushLp.type = 'lowpass';
    rushLp.frequency.value = 900;
    rushSrc.connect(rushLp).connect(this.rushGain).connect(this.sfxBus);

    // City hum.
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    for (const f of [55, 110.5, 164]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = f === 55 ? 0.6 : 0.2;
      o.connect(g).connect(this.humGain);
      o.start();
    }
    this.humGain.connect(this.sfxBus);

    this.stepBuffer = this._noiseBuffer(0.08, true);
    this.sfxNoise = this._noiseBuffer(1.5);
  }

  _noiseBuffer(seconds, decay = false) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      const v = white * 0.6 + last * 3.5;
      d[i] = decay ? v * Math.pow(1 - i / len, 6) : v * 0.5;
    }
    return buf;
  }

  _loop(buffer, rate = 1) {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rate;
    src.start(0, Math.random() * buffer.duration);
    return src;
  }

  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  footstep(volume) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.stepBuffer;
    src.playbackRate.value = 0.8 + Math.random() * 0.3;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 700;
    const g = ctx.createGain();
    g.gain.value = volume;
    src.connect(f).connect(g).connect(this.sfxBus);
    src.start();
  }

  // ------------------------------------------------------------------ settings
  setMuted(m) {
    this.muted = m;
    this._save();
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  setMusicVolume(v) {
    this.musicVolume = v;
    this._save();
    if (this.musicBus) this.musicBus.gain.setTargetAtTime(v * 0.55, this.ctx.currentTime, 0.05);
  }

  setSfxVolume(v) {
    this.sfxVolume = v;
    this._save();
    if (this.sfxBus) this.sfxBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** 'menu' | 'run' | 'paused' | 'over' — changes the arrangement and muffling of the music. */
  setMusicMode(mode) {
    this._mode = mode;
    if (!this.ctx) return;
    this.music.setMode(mode);
    const cutoff = mode === 'paused' ? 500 : mode === 'over' ? 800 : mode === 'menu' ? 3000 : 20000;
    this.musicFilter.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, 0.2);
  }

  /** 0..1 run difficulty: adds musical layers as the run gets harder. */
  setIntensity(x) {
    this.music?.setIntensity(x);
  }

  suspend() {
    this.ctx?.suspend();
  }

  resume() {
    this.ctx?.resume();
  }

  // ------------------------------------------------------------------ sound effects
  _osc(type, f0, f1, dur, vol, { attack = 0.005, delay = 0, filter = 0 } = {}) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = o.connect(g);
    if (filter) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filter;
      node = node.connect(f);
    }
    node.connect(this.sfxBus);
    o.start(t);
    o.stop(t + dur + 0.05);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
  }

  _noise(dur, vol, { type = 'bandpass', f0 = 1200, f1 = f0, q = 0.8, delay = 0 } = {}) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.sfxNoise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.sfxBus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
    src.onended = () => {
      src.disconnect();
      f.disconnect();
      g.disconnect();
    };
  }

  sfx(name) {
    if (!this.ready) return;
    this.lastSfx = name; // exposed for automated verification
    switch (name) {
      case 'jump':
        this._osc('triangle', 300, 760, 0.18, 0.22);
        this._noise(0.16, 0.1, { f0: 900, f1: 3000 });
        break;
      case 'land':
        this._noise(0.09, 0.16, { type: 'lowpass', f0: 500, f1: 120 });
        break;
      case 'slide':
        this._noise(0.42, 0.22, { f0: 2600, f1: 500, q: 1.2 });
        break;
      case 'lane':
        this._noise(0.12, 0.08, { f0: 1600, f1: 3400, q: 2 });
        break;
      case 'bump':
        this._osc('square', 140, 90, 0.08, 0.07, { filter: 900 });
        break;
      case 'coin':
        this._osc('square', 1318.5, 1318.5, 0.07, 0.06, { filter: 6000 });
        this._osc('square', 1975.5, 1975.5, 0.2, 0.06, { delay: 0.06, filter: 6000 });
        break;
      case 'horn': // car horn: two slightly detuned tones, short double blast
        for (const d of [0, 0.2]) {
          this._osc('square', 415, 405, 0.16, 0.05, { delay: d, filter: 1800 });
          this._osc('square', 523, 515, 0.16, 0.04, { delay: d, filter: 1800 });
        }
        break;
      case 'hornBus': // deeper, longer air horn
        this._osc('sawtooth', 196, 190, 0.5, 0.06, { filter: 1200 });
        this._osc('sawtooth', 247, 240, 0.5, 0.05, { filter: 1200 });
        break;
      case 'nearMiss':
        this._noise(0.35, 0.15, { f0: 600, f1: 2400, q: 1.5 });
        break;
      case 'impact':
        this._osc('sine', 160, 38, 0.45, 0.9);
        this._noise(0.5, 0.55, { type: 'lowpass', f0: 3000, f1: 200 });
        this._osc('sawtooth', 90, 40, 0.3, 0.25, { filter: 600 });
        break;
      case 'fall':
        this._osc('triangle', 600, 80, 0.9, 0.25);
        this._noise(0.6, 0.2, { f0: 1500, f1: 200 });
        break;
      case 'gameOver':
        [523.25, 392, 329.63, 261.63].forEach((f, i) => this._osc('triangle', f, f, 0.32, 0.16, { delay: 0.5 + i * 0.16 }));
        break;
      case 'newBest':
        [659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => this._osc('triangle', f, f, 0.25, 0.13, { delay: 1.2 + i * 0.1 }));
        break;
      case 'click':
        this._osc('sine', 880, 1320, 0.06, 0.12);
        break;
      case 'start':
        [392, 523.25, 659.25, 783.99].forEach((f, i) => this._osc('square', f, f, 0.12, 0.06, { delay: i * 0.06, filter: 4000 }));
        break;
      default:
        break;
    }
  }

  update(dt, { rain, gust, nightFactor, speed, running }) {
    if (!this.ready) return;
    // Ambience parameters change slowly: update them 10x per second instead of every frame.
    // (Scheduling a new automation event on five AudioParams every frame was wasteful and could
    // cause zipper noise.)
    this._ambT = (this._ambT || 0) + dt;
    if (this._ambT < 0.1) return;
    this._ambT = 0;
    const t = this.ctx.currentTime;
    this.rainGain.gain.setTargetAtTime(rain * 0.5, t, 0.3);
    this.windGain.gain.setTargetAtTime(gust * 0.45, t, 0.3);
    this.windLp.frequency.setTargetAtTime(250 + gust * 900, t, 0.4);
    this.rushGain.gain.setTargetAtTime(running ? Math.min(0.1, speed * 0.004) : 0, t, 0.5);
    this.humGain.gain.setTargetAtTime(0.012 + nightFactor * 0.02, t, 1);
  }
}
