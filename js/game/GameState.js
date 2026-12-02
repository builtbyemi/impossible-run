/** Explicit game states and a tiny guarded state machine. */
export const State = Object.freeze({
  LOADING: 'LOADING',
  READY: 'READY',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  GAME_OVER: 'GAME_OVER',
});

const TRANSITIONS = {
  [State.LOADING]: [State.READY],
  [State.READY]: [State.PLAYING],
  [State.PLAYING]: [State.PAUSED, State.GAME_OVER],
  [State.PAUSED]: [State.PLAYING, State.READY],
  [State.GAME_OVER]: [State.READY],
};

export class GameState {
  constructor() {
    this.current = State.LOADING;
    this.previous = null;
    this.timeInState = 0;
    this._listeners = new Set();
  }

  is(state) {
    return this.current === state;
  }

  can(next) {
    return TRANSITIONS[this.current]?.includes(next) ?? false;
  }

  set(next) {
    if (next === this.current) return false;
    if (!this.can(next)) {
      console.warn(`[GameState] Ignored invalid transition ${this.current} -> ${next}`);
      return false;
    }
    this.previous = this.current;
    this.current = next;
    this.timeInState = 0;
    for (const fn of this._listeners) fn(next, this.previous);
    return true;
  }

  update(dt) {
    this.timeInState += dt;
  }

  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }
}
