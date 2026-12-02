import { WEATHER } from '../config.js';

const LABELS = { sunny: 'Sunny', windy: 'Windy', rain: 'Rain' };

/**
 * Weather controller. Completely independent from TimeOfDay: it only produces intensities
 * (rain, wind, clouds, gloom, wetness) that the World combines with the time-of-day lighting.
 *
 * - Events come from a configured sequence or a weighted random schedule (see config.WEATHER).
 * - Every intensity eases toward the active event's targets over `transitionDuration`.
 * - Wetness lags rain: the track gets wet while it rains and dries slowly afterwards.
 */
export class WeatherSystem {
  constructor(config = WEATHER) {
    this.config = config;
    this.speed = 1; // schedule speed multiplier (debug key T)
    this.state = {
      type: config.initial,
      label: LABELS[config.initial],
      rain: 0, wind: 0, clouds: 0, gloom: 0, wetness: 0, gust: 0,
      windDirection: 1, // +1 blows toward +x, -1 toward -x
    };
    this.reset();
  }

  reset() {
    this.clock = 0;
    this.index = -1;
    this.eventTime = 0;
    this.override = null;
    this.autoEnabled = true;
    this._setEvent({ type: this.config.initial, duration: this.config.sequence?.[0]?.duration ?? 20 });
    if (this.config.mode === 'sequence') this.index = 0;
    const t = this.config.states[this.state.type];
    Object.assign(this.state, { rain: t.rain, wind: t.wind, clouds: t.clouds, gloom: t.gloom, wetness: 0 });
  }

  /** Force a weather type (debug / future gameplay hooks). Disables the automatic schedule. */
  force(type, instant = false) {
    if (!this.config.states[type]) return;
    this.autoEnabled = false;
    this._setEvent({ type, duration: Infinity });
    if (instant) {
      const t = this.config.states[type];
      Object.assign(this.state, { rain: t.rain * this.config.rainIntensity, wind: t.wind * this.config.windIntensity, clouds: t.clouds, gloom: t.gloom, wetness: t.rain });
    }
  }

  resumeAuto() {
    this.autoEnabled = true;
    this._advance();
  }

  _setEvent(ev) {
    this.event = ev;
    this.eventTime = 0;
    this.state.type = ev.type;
    this.state.label = LABELS[ev.type] ?? ev.type;
    if (ev.type === 'windy' || Math.random() < 0.3) this.state.windDirection = Math.random() < 0.5 ? -1 : 1;
  }

  _advance() {
    const c = this.config;
    if (c.mode === 'random') {
      const events = c.random.events;
      const total = events.reduce((s, e) => s + e.weight, 0);
      let r = Math.random() * total;
      let pick = events[0];
      for (const e of events) {
        if ((r -= e.weight) <= 0) { pick = e; break; }
      }
      // avoid immediately repeating the same event type when possible
      if (pick.type === this.state.type && events.length > 1) pick = events[(events.indexOf(pick) + 1) % events.length];
      const duration = pick.minDuration + Math.random() * (pick.maxDuration - pick.minDuration);
      this._setEvent({ type: pick.type, duration });
    } else {
      this.index = (this.index + 1) % c.sequence.length;
      this._setEvent({ ...c.sequence[this.index] });
    }
  }

  /**
   * @param dt frame delta
   * @param advanceSchedule whether the schedule clock runs (only while PLAYING)
   */
  update(dt, advanceSchedule, elapsed) {
    const c = this.config;
    const s = this.state;

    if (advanceSchedule) {
      this.clock += dt * this.speed;
      this.eventTime += dt * this.speed;
      if (this.autoEnabled && this.eventTime >= this.event.duration) this._advance();
    }

    const target = c.states[s.type];
    // exponential ease that reaches ~95% of the target in transitionDuration seconds
    const k = 1 - Math.exp((-3 * dt) / Math.max(0.1, c.transitionDuration));

    // Rain intensity breathes while it is raining so showers feel organic.
    const v = c.rainVariation;
    const breathe = v.min + (v.max - v.min) * (0.5 + 0.5 * Math.sin((elapsed / v.period) * Math.PI * 2));
    const rainTarget = target.rain * c.rainIntensity * (target.rain > 0 ? breathe : 1);

    s.rain += (rainTarget - s.rain) * k;
    s.wind += (target.wind * c.windIntensity - s.wind) * k;
    s.clouds += (target.clouds - s.clouds) * k;
    s.gloom += (target.gloom - s.gloom) * k;

    // Gusts: layered sines give an irregular but smooth wind envelope.
    const g = 0.5 + 0.25 * Math.sin(elapsed * 0.9) + 0.25 * Math.sin(elapsed * 2.3 + 1.7);
    s.gust = s.wind * (0.55 + 0.45 * g);

    // Wetness: gets wet quickly under rain, dries slowly.
    if (s.rain > s.wetness) s.wetness += (s.rain - s.wetness) * (1 - Math.exp(-dt * 0.6));
    else s.wetness = Math.max(s.rain, s.wetness - dt / Math.max(1, c.wetnessDryTime));

    return s;
  }
}
