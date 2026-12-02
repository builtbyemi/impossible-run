/**
 * requestAnimationFrame driver with delta-time clamping and separate update/render callbacks.
 * - dt is clamped so a long frame (tab switch, GC pause, debugger) never teleports the world.
 * - When the tab is hidden the loop stops completely and resumes cleanly with a fresh timestamp.
 */
export class GameLoop {
  constructor({ update, render, maxDelta = 1 / 20 }) {
    this.update = update;
    this.render = render;
    this.maxDelta = maxDelta;
    this.running = false;
    this._raf = 0;
    this._last = 0;
    this.elapsed = 0;
    this.frame = 0;
    this._tick = this._tick.bind(this);
    this._onVisibility = this._onVisibility.bind(this);
    this.onHidden = null;
    document.addEventListener('visibilitychange', this._onVisibility);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this._raf);
  }

  _onVisibility() {
    if (document.hidden) {
      this.onHidden?.();
      cancelAnimationFrame(this._raf);
    } else if (this.running) {
      this._last = performance.now();
      this._raf = requestAnimationFrame(this._tick);
    }
  }

  _tick(now) {
    if (!this.running) return;
    this._raf = requestAnimationFrame(this._tick);
    const rawDt = Math.max(0, (now - this._last) / 1000);
    this._last = now;
    const dt = Math.min(rawDt, this.maxDelta);
    this.elapsed += dt;
    this.frame++;
    this.update(dt, rawDt);
    this.render(dt);
  }

  dispose() {
    this.stop();
    document.removeEventListener('visibilitychange', this._onVisibility);
  }
}
