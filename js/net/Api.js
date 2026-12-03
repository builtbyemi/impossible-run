import { Storage } from '../systems/Storage.js';

/**
 * Small, failure-tolerant client for the IMPOSSIBLE RUN backend (/api/*).
 * Every call resolves to { ok, status, data?, error? } — it never throws, so a network outage can
 * never crash the game; the game simply runs unranked and retries submissions later.
 */
export class Api {
  constructor(base = '/api') {
    this.base = base;
    this.profile = Storage.get('profile', null); // { id, name, token }
  }

  get registered() {
    return !!(this.profile && this.profile.token);
  }

  async request(path, { method = 'GET', body, auth = false, timeout = 8000 } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const headers = { Accept: 'application/json' };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (auth && this.profile?.token) headers.Authorization = `Bearer ${this.profile.token}`;
      const res = await fetch(this.base + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
        credentials: 'same-origin',
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        /* non-JSON body */
      }
      if (!res.ok) return { ok: false, status: res.status, data, error: data?.error || `Request failed (${res.status})` };
      // a 2xx without a JSON body (proxy page, truncated response) is not a usable answer
      if (data === null) return { ok: false, status: res.status, data, error: 'Unexpected response from the server' };
      return { ok: true, status: res.status, data };
    } catch (e) {
      return { ok: false, status: 0, error: e.name === 'AbortError' ? 'The server took too long to respond.' : 'Network unavailable.' };
    } finally {
      clearTimeout(timer);
    }
  }

  _saveProfile(p) {
    this.profile = p;
    Storage.set('profile', p);
  }

  /** Register a new player (username + private contact). Response includes a one-time recovery code. */
  async register(name, contact = {}) {
    const r = await this.request('/player', { method: 'POST', body: { name, ...contact } });
    if (r.ok) this._saveProfile({ id: r.data.player.id, name: r.data.player.name, token: r.data.token });
    return r;
  }

  /** Restore an identity on a new device with username + recovery code. */
  async recover(name, recoveryCode) {
    const r = await this.request('/player', { method: 'POST', body: { action: 'recover', name, recoveryCode } });
    if (r.ok) this._saveProfile({ id: r.data.player.id, name: r.data.player.name, token: r.data.token });
    return r;
  }

  async updateContact(contact) {
    return this.request('/player', { method: 'POST', body: { action: 'contact', ...contact }, auth: true });
  }

  /** Own profile from the server; drops a token the server no longer knows. */
  async fetchProfile() {
    const r = await this.request('/player', { auth: true });
    if (!r.ok && r.status === 401 && r.data?.code === 'unknown_player') this._saveProfile({ name: this.profile?.name });
    if (r.ok) this._saveProfile({ ...this.profile, id: r.data.player.id, name: r.data.player.name });
    return r;
  }

  async rename(name) {
    const r = await this.request('/player', { method: 'POST', body: { action: 'rename', name }, auth: true });
    if (r.ok) this._saveProfile({ ...this.profile, name: r.data.player.name });
    return r;
  }

  /** Keep a name locally while offline; registration is retried later. */
  setLocalName(name) {
    this._saveProfile({ ...(this.profile || {}), name });
  }

  async startRun() {
    return this.request('/run?action=start', { method: 'POST', body: {}, auth: true, timeout: 5000 });
  }

  async submitRun(payload) {
    const r = await this.request('/run?action=submit', { method: 'POST', body: payload, auth: true, timeout: 20000 });
    if (!r.ok && r.status === 0) this._queuePending(payload); // network failure: retry later
    return r;
  }

  _queuePending(payload) {
    const list = Storage.get('pendingRuns', []).filter((p) => p.runId !== payload.runId);
    list.push(payload);
    Storage.set('pendingRuns', list.slice(-5));
  }

  /** Retry submissions that failed because of the network. */
  async flushPending() {
    const list = Storage.get('pendingRuns', []);
    if (!list.length || !this.registered) return [];
    const remaining = [];
    const results = [];
    for (const p of list) {
      const r = await this.request('/run?action=submit', { method: 'POST', body: p, auth: true, timeout: 20000 });
      if (!r.ok && r.status === 0) remaining.push(p);
      else results.push(r);
    }
    Storage.set('pendingRuns', remaining);
    return results;
  }

  /** view: 'competition' | 'weekly' (needs id) | 'alltime' | 'history' | 'me' */
  async leaderboard(view, params = {}) {
    const qs = new URLSearchParams({ view, ...params });
    return this.request(`/leaderboard?${qs}`, { timeout: 8000, auth: view === 'me' });
  }
}
