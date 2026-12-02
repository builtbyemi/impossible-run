/**
 * Keyboard + touch-swipe input mapped to abstract actions:
 *   left, right, up, down, start (tap / space / enter), pause, and raw debug keys.
 */
const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up', Space: 'up',
  ArrowDown: 'down', KeyS: 'down',
  Escape: 'pause', KeyP: 'pause',
};

export class Input {
  constructor(target) {
    this.target = target;
    this._handlers = new Map();
    this._touch = null;

    this._onKey = (e) => {
      if (e.repeat) return;
      const action = KEYMAP[e.code];
      if (action) {
        e.preventDefault();
        this.emit(action, e);
      }
      if (e.code === 'Space' || e.code === 'Enter') this.emit('start', e);
      this.emit('key', e);
    };

    this._onTouchStart = (e) => {
      const t = e.changedTouches[0];
      this._touch = { x: t.clientX, y: t.clientY, time: performance.now() };
    };
    // Swipes fire as soon as the finger passes the threshold (no waiting for touchend), and the
    // origin re-arms so different swipes can be chained in one touch (e.g. left then up).
    this._onTouchMove = (e) => {
      if (e.cancelable) e.preventDefault(); // never scroll / zoom / pull-to-refresh during play
      if (!this._touch) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - this._touch.x;
      const dy = t.clientY - this._touch.y;
      const min = Math.max(24, Math.min(window.innerWidth, window.innerHeight) * 0.05);
      if (Math.abs(dx) < min && Math.abs(dy) < min) return;
      const dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
      // re-arm from here; a long swipe in the same direction still counts once per touch
      this._touch = { x: t.clientX, y: t.clientY, time: performance.now(), last: dir, fired: this._touch.fired };
      if (this._touch.fired && this._touch.fired.includes(dir)) return;
      this._touch.fired = (this._touch.fired || '') + dir;
      this.emit(dir, e);
    };
    this._onTouchEnd = () => {
      this._touch = null;
    };

    window.addEventListener('keydown', this._onKey);
    target.addEventListener('touchstart', this._onTouchStart, { passive: true });
    target.addEventListener('touchmove', this._onTouchMove, { passive: false });
    target.addEventListener('touchend', this._onTouchEnd, { passive: true });
    target.addEventListener('touchcancel', this._onTouchEnd, { passive: true });
  }

  on(action, fn) {
    if (!this._handlers.has(action)) this._handlers.set(action, new Set());
    this._handlers.get(action).add(fn);
  }

  emit(action, e) {
    const set = this._handlers.get(action);
    if (set) for (const fn of set) fn(e);
  }

  dispose() {
    window.removeEventListener('keydown', this._onKey);
    this.target.removeEventListener('touchstart', this._onTouchStart);
    this.target.removeEventListener('touchmove', this._onTouchMove);
    this.target.removeEventListener('touchend', this._onTouchEnd);
    this.target.removeEventListener('touchcancel', this._onTouchEnd);
  }
}
