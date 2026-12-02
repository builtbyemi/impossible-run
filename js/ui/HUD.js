/** In-game HUD: score, multiplier, distance, coins, best, environment readout, toasts, hit flash. */
export class HUD {
  constructor() {
    this.root = document.getElementById('hud');
    const $ = (id) => document.getElementById(id);
    this.score = $('hud-score');
    this.mult = $('hud-mult');
    this.distance = $('hud-distance');
    this.coins = $('hud-coins');
    this.best = $('hud-best');
    this.tod = $('hud-tod');
    this.weather = $('hud-weather');
    this.fps = $('hud-fps');
    this.toastEl = $('toast');
    this.flashEl = $('flash');
    this.pauseBtn = $('pause-btn');
    this._cache = {};
  }

  setVisible(v) {
    this.root.classList.toggle('hidden', !v);
  }

  _set(el, key, value) {
    if (this._cache[key] === value) return;
    this._cache[key] = value;
    el.textContent = value;
  }

  update({ score, multiplier, distance, coins, best, todLabel, weatherLabel }) {
    this._set(this.score, 's', Math.floor(score).toLocaleString());
    this._set(this.mult, 'm', `×${multiplier}`);
    this._set(this.distance, 'd', Math.floor(distance).toLocaleString());
    this._set(this.coins, 'c', String(coins));
    this._set(this.best, 'b', Math.floor(best).toLocaleString());
    this._set(this.tod, 'tod', todLabel);
    this._set(this.weather, 'w', weatherLabel);
  }

  toast(text) {
    const el = this.toastEl;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  flash() {
    const el = this.flashEl;
    el.classList.remove('hit');
    void el.offsetWidth;
    el.classList.add('hit');
  }

  setFps(visible, text) {
    this.fps.classList.toggle('hidden', !visible);
    if (visible) this._set(this.fps, 'fps', text);
  }
}
