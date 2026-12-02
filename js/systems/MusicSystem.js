/**
 * Original procedural background music: an energetic synthwave / chase track in A minor at 124 BPM.
 * Everything is synthesised live (no samples), sequenced with a look-ahead scheduler on the
 * AudioContext clock, so the loop is sample-accurate and never has gaps or seams.
 *
 * Arrangement (16-bar cycle, chords Am – F – C – G):
 *   pad, arpeggio, bass, kick, snare/clap, hats; a lead melody in the second half of each cycle.
 * Modes: 'menu' (laid-back: pad + arp + light bass), 'run' (full track, layers grow with
 * intensity), 'paused' (same arrangement, muffled by AudioManager), 'over' (pad only).
 */
const BPM = 124;
const STEP = 60 / BPM / 4; // sixteenth note
// Notes are scheduled this far ahead on the audio clock. A generous window means a slow frame on
// a weak device (main thread busy rendering) can't make notes start late — late starts were one
// source of audible crackle.
const LOOKAHEAD = 0.3;
const SCHEDULER_MS = 50;

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

const CHORDS = [
  { bass: 45, arp: [69, 72, 76, 81], pad: [57, 60, 64] }, // Am
  { bass: 41, arp: [65, 69, 72, 77], pad: [53, 57, 60] }, // F
  { bass: 48, arp: [67, 72, 76, 79], pad: [55, 60, 64] }, // C
  { bass: 43, arp: [67, 71, 74, 79], pad: [55, 59, 62] }, // G
];

// [step, midi, lengthInSteps] per bar, 8 bars
const MELODY = [
  [[0, 76, 3], [3, 74, 1], [4, 72, 2], [6, 74, 2], [8, 76, 4], [12, 79, 4]],
  [[0, 77, 3], [3, 76, 1], [4, 72, 4], [8, 69, 4], [12, 72, 4]],
  [[0, 76, 3], [3, 74, 1], [4, 72, 2], [6, 67, 2], [8, 72, 4], [12, 74, 4]],
  [[0, 74, 6], [6, 71, 2], [8, 67, 4], [12, 71, 4]],
  [[0, 81, 3], [3, 79, 1], [4, 76, 2], [6, 79, 2], [8, 81, 4], [12, 84, 4]],
  [[0, 84, 3], [3, 81, 1], [4, 77, 4], [8, 81, 4], [12, 77, 4]],
  [[0, 79, 3], [3, 76, 1], [4, 72, 2], [6, 76, 2], [8, 79, 4], [12, 76, 4]],
  [[0, 74, 8], [8, 71, 4], [12, 74, 4]],
];
const ARP_ORDER = [0, 1, 2, 3, 2, 1, 2, 3, 0, 2, 1, 3, 2, 3, 1, 2];

export class MusicSystem {
  constructor(ctx, output) {
    this.ctx = ctx;
    this.mode = 'menu';
    this.intensity = 0;
    this.step = 0;
    this.nextTime = 0;
    this._timer = 0;

    // shared buses
    this.out = ctx.createGain();
    this.out.gain.value = 1;
    this.out.connect(output);

    // "sidechain" duck bus for the melodic parts: dips on every kick for that pumping drive
    this.duck = ctx.createGain();
    this.duck.connect(this.out);

    // dotted-eighth delay for arp/lead
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = STEP * 3;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    const delayTone = ctx.createBiquadFilter();
    delayTone.type = 'lowpass';
    delayTone.frequency.value = 2500;
    this.delay.connect(delayTone).connect(fb).connect(this.delay);
    const delayOut = ctx.createGain();
    delayOut.gain.value = 0.35;
    delayTone.connect(delayOut).connect(this.duck);

    // noise for drums
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  start() {
    this.nextTime = this.ctx.currentTime + 0.1;
    this._timer = setInterval(() => this._schedule(), SCHEDULER_MS);
  }

  stop() {
    clearInterval(this._timer);
  }

  setMode(mode) {
    if (mode === this.mode) return;
    // restart the phrase when a run begins so the drop lands with the start of the run
    if (mode === 'run' && (this.mode === 'menu' || this.mode === 'over')) this.step = 0;
    this.mode = mode;
  }

  setIntensity(x) {
    this.intensity = Math.max(0, Math.min(1, x));
  }

  _schedule() {
    const now = this.ctx.currentTime;
    if (this.nextTime < now - 0.25) this.nextTime = now + 0.05; // recovered from a stall: don't burst
    while (this.nextTime < now + LOOKAHEAD) {
      this._playStep(this.step, this.nextTime);
      this.nextTime += STEP;
      this.step = (this.step + 1) % (16 * 16);
    }
  }

  _playStep(step, t) {
    const bar = Math.floor(step / 16);
    const s = step % 16;
    const chord = CHORDS[bar % 4];
    const mode = this.mode;
    const run = mode === 'run' || mode === 'paused';
    const over = mode === 'over';
    const secondHalf = bar >= 8;
    const lastBeatOfPhrase = bar % 8 === 7 && s >= 12;

    if (s === 0) this._pad(chord.pad, t, STEP * 16, over ? 0.05 : 0.035);
    if (over) return;

    // arpeggio
    const arpOn = run || s % 2 === 0;
    if (arpOn) this._arp(mtof(chord.arp[ARP_ORDER[s]]), t, run ? 0.05 : 0.04);

    // bass: pumping eighths with octave pops on the off-beats
    if (s % 2 === 0) {
      const oct = run && (s === 6 || s === 14) ? 12 : 0;
      this._bass(mtof(chord.bass + oct), t, STEP * 1.8, run ? 0.2 : 0.12);
    }

    if (!run) {
      if (s % 4 === 2) this._hat(t, 0.05, 0.05);
      return;
    }

    // drums
    if (s % 4 === 0 && !(lastBeatOfPhrase && s === 12)) this._kick(t);
    if (s === 4 || s === 12) this._snare(t, 0.32);
    if (lastBeatOfPhrase && s >= 13) this._snare(t, 0.12 + (s - 12) * 0.06); // fill into the next phrase
    if (s % 4 === 2) this._hat(t, 0.11, 0.09);
    else if (this.intensity > 0.35 || s % 2 === 0) this._hat(t, 0.035, 0.04);

    // lead melody: second half of the cycle, or always once the run is intense
    if (secondHalf || this.intensity > 0.6) {
      for (const [ms, note, lenSteps] of MELODY[bar % 8]) {
        if (ms === s) this._lead(mtof(note), t, lenSteps * STEP);
      }
    }
  }

  // ---------------------------------------------------------------- instruments
  /** Disconnect finished voices so the audio graph never accumulates dead nodes. */
  _cleanup(src, ...nodes) {
    src.onended = () => {
      src.disconnect();
      for (const n of nodes) n.disconnect();
    };
  }

  _env(g, t, peak, attack, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  _kick(t) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.12);
    const g = ctx.createGain();
    this._env(g, t, 0.85, 0.003, 0.34);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.4);
    this._cleanup(o, g);
    // duck the melodic bus. Smooth curves only: the previous instantaneous gain jump on every
    // kick produced a click (heard as crackling) four times per bar.
    this.duck.gain.setTargetAtTime(0.5, t, 0.006);
    this.duck.gain.setTargetAtTime(1, t + 0.05, 0.07);
  }

  _snare(t, vol) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1900;
    f.Q.value = 0.7;
    const g = ctx.createGain();
    this._env(g, t, vol, 0.002, 0.2);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.25);
    this._cleanup(src, f, g);
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    const g2 = ctx.createGain();
    this._env(g2, t, vol * 0.6, 0.002, 0.1);
    o.connect(g2).connect(this.out);
    o.start(t);
    o.stop(t + 0.12);
    this._cleanup(o, g2);
  }

  _hat(t, vol, dur) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7500;
    const g = ctx.createGain();
    this._env(g, t, vol, 0.001, dur);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.8);
    src.stop(t + dur + 0.02);
    this._cleanup(src, f, g);
  }

  _bass(freq, t, dur, vol) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = freq / 2;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 4;
    f.frequency.setValueAtTime(1500, t);
    f.frequency.exponentialRampToValueAtTime(260, t + dur);
    const g = ctx.createGain();
    this._env(g, t, vol, 0.004, dur);
    o.connect(f);
    sub.connect(f);
    f.connect(g).connect(this.duck);
    o.start(t);
    sub.start(t);
    o.stop(t + dur + 0.02);
    sub.stop(t + dur + 0.02);
    this._cleanup(o, f, g);
    sub.onended = () => sub.disconnect();
  }

  _arp(freq, t, vol) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 2400;
    const g = ctx.createGain();
    this._env(g, t, vol, 0.003, STEP * 0.9);
    o.connect(f).connect(g);
    g.connect(this.duck);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + STEP);
    this._cleanup(o, f, g);
  }

  _lead(freq, t, dur) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.07, t + 0.015);
    g.gain.setValueAtTime(0.07, t + Math.max(0.02, dur - 0.06));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 3200;
    f.connect(g);
    for (const det of [-7, 7]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      o.detune.value = det;
      o.connect(f);
      o.start(t);
      o.stop(t + dur + 0.1);
      o.onended = () => {
        o.disconnect();
        g.disconnect();
      };
    }
    g.connect(this.duck);
    g.connect(this.delay);
  }

  _pad(notes, t, dur, vol) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.35);
    g.gain.setValueAtTime(vol, t + dur - 0.2);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.15);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1100;
    f.connect(g).connect(this.duck);
    for (const n of notes) {
      for (const det of [-9, 9]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = mtof(n);
        o.detune.value = det;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 0.2);
        o.onended = () => {
          o.disconnect();
          g.disconnect();
        };
      }
    }
  }
}
