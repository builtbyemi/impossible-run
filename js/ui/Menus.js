import { validateName, validateContact } from '../shared/validation.js';

const fmt = (n) => Number(n).toLocaleString('en-US');

/**
 * Main menu, pause menu, game-over screen, settings, registration/recovery, leaderboards and the
 * weekly competition card. Pure DOM: the Game passes in callbacks; every button is wired to real
 * actions. All player-provided text is written with textContent (never innerHTML).
 */
export class Menus {
  constructor(opts) {
    const { onPlay, onResume, onRestart, onMainMenu, onLeaderboardView, audio } = opts;
    const $ = (id) => document.getElementById(id);
    this.$ = $;
    this.audio = audio;
    this.opts = opts;
    this.screens = {
      menu: $('menu'),
      pause: $('pause-menu'),
      over: $('gameover'),
      settings: $('settings'),
      name: $('name-entry'),
      recovery: $('recovery'),
      leaderboard: $('leaderboard'),
    };
    this.el = {
      menuBestScore: $('menu-best-score'),
      menuBestDist: $('menu-best-dist'),
      menuPlayer: $('menu-player-name'),
      playerDot: $('player-dot'),
      netNote: $('menu-net-note'),
      goScore: $('go-score'),
      goDist: $('go-dist'),
      goCoins: $('go-coins'),
      goBest: $('go-best'),
      goNewBest: $('go-newbest'),
      goCause: $('go-cause'),
      goSubmit: $('go-submit'),
      music: $('set-music'),
      sfx: $('set-sfx'),
      mute: $('set-mute'),
      nameForm: $('name-form'),
      nameInput: $('name-input'),
      nameError: $('name-error'),
      nameTitle: $('name-title'),
      nameHelp: $('name-help'),
      fieldName: $('field-name'),
      contactFields: $('contact-fields'),
      cWhatsapp: $('contact-whatsapp'),
      cTelegram: $('contact-telegram'),
      cOther: $('contact-other'),
      nameSave: $('btn-name-save'),
      nameCancel: $('btn-name-cancel'),
      showRecover: $('btn-show-recover'),
      recoveryShow: $('recovery-show'),
      recoveryCode: $('recovery-code'),
      recoverForm: $('recover-form'),
      recoverName: $('recover-name'),
      recoverCode: $('recover-code'),
      recoverError: $('recover-error'),
      lbBody: $('lb-body'),
      lbTable: $('lb-table'),
      lbRecords: $('lb-records'),
      lbState: $('lb-state'),
      lbSub: $('lb-sub'),
      compCard: $('comp-card'),
      compTag: $('comp-tag'),
      compTimer: $('comp-timer'),
      compName: $('comp-name'),
      compPrize: $('comp-prize'),
      compBest: $('comp-best'),
      compRank: $('comp-rank'),
      compNote: $('comp-note'),
    };
    this.current = null;
    this.formMode = 'register';

    if (navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');

    const bind = (id, fn) => {
      const b = $(id);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        b.blur(); // so Space (jump) can never re-trigger a focused button
        audio.unlock();
        audio.sfx('click');
        fn();
      });
    };
    bind('btn-play', onPlay);
    bind('btn-resume', onResume);
    bind('btn-restart', onRestart);
    bind('btn-pause-menu', onMainMenu);
    bind('btn-retry', onRestart);
    bind('btn-go-menu', onMainMenu);
    bind('btn-settings', () => this.openSettings());
    bind('btn-pause-settings', () => this.openSettings());
    bind('btn-settings-close', () => this.closeSettings());
    bind('btn-change-name', () => this.openProfileForm(opts.isRegistered() ? 'rename' : 'register'));
    bind('btn-name-cancel', () => this.closeNameEntry());
    bind('btn-show-recover', () => this.openRecover());
    bind('btn-recover-cancel', () => this.closeRecovery(true));
    bind('btn-recovery-done', () => this.closeRecovery(false));
    bind('btn-copy-code', () => {
      navigator.clipboard?.writeText(this.el.recoveryCode.textContent).then(
        () => ($('btn-copy-code').textContent = 'COPIED ✓'),
        () => ($('btn-copy-code').textContent = 'SELECT & COPY MANUALLY'),
      );
    });
    bind('btn-leaderboard', () => this.openLeaderboard('weekly'));
    bind('btn-go-leaderboard', () => this.openLeaderboard('weekly'));
    bind('btn-lb-close', () => this.closeLeaderboard());
    this.el.compCard.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.unlock();
      audio.sfx('click');
      this.openLeaderboard('weekly');
    });
    for (const tab of document.querySelectorAll('.lb-tab')) {
      tab.addEventListener('click', (e) => {
        e.stopPropagation();
        audio.sfx('click');
        this.openLeaderboard(tab.dataset.view);
      });
    }

    this.el.nameForm.addEventListener('submit', (e) => {
      e.preventDefault();
      audio.unlock();
      this._submitProfile();
    });
    this.el.recoverForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this._submitRecover();
    });
    for (const input of document.querySelectorAll('#name-entry input, #recovery input')) {
      input.addEventListener('input', () => {
        this.el.nameError.textContent = '';
        this.el.recoverError.textContent = '';
      });
      // typing must not steer the runner / trigger shortcuts
      input.addEventListener('keydown', (e) => e.stopPropagation());
    }

    this.el.music.value = Math.round(audio.musicVolume * 100);
    this.el.sfx.value = Math.round(audio.sfxVolume * 100);
    this.el.mute.checked = audio.muted;
    this.el.music.addEventListener('input', () => audio.setMusicVolume(this.el.music.value / 100));
    this.el.sfx.addEventListener('input', () => audio.setSfxVolume(this.el.sfx.value / 100));
    this.el.sfx.addEventListener('change', () => audio.sfx('coin'));
    this.el.mute.addEventListener('change', () => audio.setMuted(this.el.mute.checked));

    for (const s of Object.values(this.screens)) {
      for (const ev of ['mousedown', 'touchstart', 'touchmove', 'touchend']) s.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    }
  }

  // ------------------------------------------------------------------ overlays
  get settingsOpen() {
    return !this.screens.settings.classList.contains('hidden');
  }

  get nameOpen() {
    return !this.screens.name.classList.contains('hidden') || !this.screens.recovery.classList.contains('hidden');
  }

  get leaderboardOpen() {
    return !this.screens.leaderboard.classList.contains('hidden');
  }

  get overlayOpen() {
    return this.settingsOpen || this.nameOpen || this.leaderboardOpen;
  }

  show(name) {
    for (const k of ['menu', 'pause', 'over']) this.screens[k].classList.toggle('hidden', k !== name);
    this.current = name;
  }

  hideAll() {
    this.show(null);
    this.closeSettings();
    this.closeLeaderboard();
  }

  openSettings() {
    this.el.mute.checked = this.audio.muted;
    this.screens.settings.classList.remove('hidden');
  }

  closeSettings() {
    this.screens.settings.classList.add('hidden');
  }

  // ------------------------------------------------------------------ registration / profile
  /**
   * mode: 'register' (username + contact), 'rename' (username only), 'contact' (contact only)
   */
  openProfileForm(mode = 'register', { name = '', contact = null, canCancel = mode !== 'register' } = {}) {
    this.formMode = mode;
    const el = this.el;
    el.nameTitle.textContent = mode === 'register' ? 'CREATE YOUR RUNNER' : mode === 'rename' ? 'CHANGE USERNAME' : 'CONTACT DETAILS';
    el.nameHelp.textContent =
      mode === 'rename'
        ? 'Usernames are unique (not case-sensitive). Your scores stay with you.'
        : mode === 'contact'
          ? 'Prize winners are contacted here, so please add a WhatsApp number or Telegram username. These details are private: only the organiser can see them.'
          : 'Your username appears on the public leaderboard. Your contact details are private — only the organiser can see them, to reach you if you win.';
    el.fieldName.classList.toggle('hidden', mode === 'contact');
    el.contactFields.classList.toggle('hidden', mode === 'rename');
    el.showRecover.classList.toggle('hidden', mode !== 'register');
    el.nameCancel.classList.toggle('hidden', !canCancel);
    el.nameInput.value = name || this._currentName || '';
    el.cWhatsapp.value = contact?.whatsapp || '';
    el.cTelegram.value = contact?.telegram || '';
    el.cOther.value = contact?.other || '';
    el.nameError.textContent = '';
    el.nameSave.textContent = 'CONTINUE';
    this.screens.name.classList.remove('hidden');
    setTimeout(() => (mode === 'contact' ? el.cWhatsapp : el.nameInput).focus(), 50);
  }

  closeNameEntry() {
    this.screens.name.classList.add('hidden');
    document.activeElement?.blur?.();
  }

  async _submitProfile() {
    const el = this.el;
    const mode = this.formMode;
    let name = null;
    let contact = null;
    if (mode !== 'contact') {
      const v = validateName(el.nameInput.value);
      if (!v.ok) return (el.nameError.textContent = v.error);
      name = v.name;
    }
    if (mode !== 'rename') {
      const c = validateContact({ whatsapp: el.cWhatsapp.value, telegram: el.cTelegram.value, other: el.cOther.value });
      if (!c.ok) return (el.nameError.textContent = c.error);
      contact = c.value;
    }
    el.nameSave.disabled = true;
    el.nameSave.textContent = 'SAVING…';
    const res = await this.opts.onSaveProfile(mode, name, contact);
    el.nameSave.disabled = false;
    el.nameSave.textContent = 'CONTINUE';
    if (res?.error) {
      el.nameError.textContent = res.error;
      return;
    }
    this.closeNameEntry();
    if (res?.recoveryCode) this.showRecoveryCode(res.recoveryCode);
  }

  showRecoveryCode(code) {
    this.el.recoveryCode.textContent = code;
    this.$('btn-copy-code').textContent = 'COPY CODE';
    this.el.recoveryShow.classList.remove('hidden');
    this.el.recoverForm.classList.add('hidden');
    this.screens.recovery.classList.remove('hidden');
  }

  openRecover() {
    this.closeNameEntry();
    this.el.recoveryShow.classList.add('hidden');
    this.el.recoverForm.classList.remove('hidden');
    this.el.recoverError.textContent = '';
    this.screens.recovery.classList.remove('hidden');
    setTimeout(() => this.el.recoverName.focus(), 50);
  }

  closeRecovery(backToRegister) {
    this.screens.recovery.classList.add('hidden');
    if (backToRegister && !this.opts.isRegistered()) this.openProfileForm('register');
  }

  async _submitRecover() {
    const el = this.el;
    const btn = this.$('btn-recover');
    btn.disabled = true;
    btn.textContent = 'RESTORING…';
    const res = await this.opts.onRecover(el.recoverName.value, el.recoverCode.value);
    btn.disabled = false;
    btn.textContent = 'RESTORE';
    if (res?.error) {
      el.recoverError.textContent = res.error;
      return;
    }
    this.showRecoveryCode(res.recoveryCode); // the old code was used up; give them the new one
  }

  setPlayer(name, online) {
    this._currentName = name || '';
    this.el.menuPlayer.textContent = name || '—';
    this.el.playerDot.className = 'player-dot ' + (online ? 'online' : 'offline');
  }

  setNetNote(text) {
    this.el.netNote.textContent = text || '';
    this.el.netNote.classList.toggle('hidden', !text);
  }

  // ------------------------------------------------------------------ competition card
  /**
   * @param c   public competition (or null)  @param standing {score, rank} | null  @param remaining ms
   */
  renderCompetition(c, standing, remainingText, endedNotice) {
    const el = this.el;
    if (!c || c.state === 'ARCHIVED') {
      el.compCard.classList.add('hidden');
      return;
    }
    el.compCard.classList.remove('hidden');
    el.compCard.classList.toggle('ended', c.state === 'COMPLETED');
    el.compTag.textContent = c.state === 'UPCOMING' ? 'STARTS SOON' : c.state === 'ACTIVE' ? 'WEEKLY CHALLENGE · LIVE' : 'CHALLENGE ENDED';
    el.compTimer.textContent = remainingText;
    el.compName.textContent = c.name;
    el.compPrize.textContent = c.prize;
    el.compBest.textContent = standing ? fmt(standing.score) : '—';
    el.compRank.textContent = standing ? `#${standing.rank}` : '—';
    el.compNote.textContent =
      endedNotice ||
      (c.state === 'UPCOMING'
        ? 'Free entry · unlimited attempts · highest verified single run wins.'
        : c.state === 'ACTIVE'
          ? 'Free entry · unlimited attempts · your best verified run counts. Tap for the Top 10.'
          : 'Submissions are closed. Tap to see the final results.');
  }

  // ------------------------------------------------------------------ leaderboards
  async openLeaderboard(view) {
    for (const t of document.querySelectorAll('.lb-tab')) t.classList.toggle('active', t.dataset.view === view);
    this.el.lbBody.textContent = '';
    this.el.lbRecords.textContent = '';
    this.el.lbTable.classList.toggle('hidden', view === 'me' || view === 'history');
    this.el.lbRecords.classList.toggle('hidden', !(view === 'me' || view === 'history'));
    this.el.lbState.textContent = 'Loading…';
    this.screens.leaderboard.classList.remove('hidden');
    this._lbView = view;
    const r = await this.opts.onLeaderboardView(view);
    if (this._lbView !== view) return;
    if (!r.ok) {
      this.el.lbState.textContent = r.status === 401 ? 'Create your runner to see your records.' : `Couldn't load: ${r.error}`;
      return;
    }
    this.el.lbState.textContent = '';
    if (view === 'weekly') this._renderWeekly(r.data);
    else if (view === 'alltime') this._renderTable(r.data.entries, 'All-time · best verified single run per player');
    else if (view === 'me') this._renderMe(r.data);
    else this._renderHistory(r.data);
  }

  closeLeaderboard() {
    this.screens.leaderboard.classList.add('hidden');
  }

  _renderWeekly(data) {
    const c = data.competition;
    if (!c) {
      this.el.lbSub.textContent = 'No competition is running right now.';
      this.el.lbState.textContent = 'Check back soon — and see HISTORY for past results.';
      return;
    }
    const label = c.state === 'ACTIVE' ? 'LIVE' : c.state === 'UPCOMING' ? 'NOT STARTED' : 'FINAL';
    this._renderTable(data.entries || data.top || [], `${c.name} · ${c.prize} · ${label}`, label);
    if (c.state === 'UPCOMING') this.el.lbState.textContent = 'The competition has not started yet.';
  }

  _renderTable(rows, sub, statusLabel = 'VERIFIED') {
    const body = this.el.lbBody;
    body.textContent = '';
    this.el.lbSub.textContent = sub;
    if (!rows.length && !this.el.lbState.textContent) this.el.lbState.textContent = 'No verified runs yet. Be the first!';
    const myId = this.opts.myId();
    for (const r of rows) {
      const tr = document.createElement('tr');
      if (r.rank <= 3) tr.className = `top${r.rank}`;
      if (myId && r.playerId === myId) tr.classList.add('me');
      const cell = (text, cls) => {
        const td = document.createElement('td');
        td.textContent = text;
        if (cls) td.className = cls;
        tr.appendChild(td);
      };
      cell(String(r.rank), 'rank');
      cell(r.name, 'name');
      cell(fmt(r.score), 'num score');
      cell(`${fmt(r.distance)} m`, 'num');
      body.appendChild(tr);
    }
    if (rows.length) this.el.lbSub.textContent = `${sub} · ${statusLabel === 'VERIFIED' ? 'verified runs only' : 'verified runs only'}`;
  }

  _card(label, value, small) {
    const d = document.createElement('div');
    d.className = 'rec-card';
    const l = document.createElement('label');
    l.textContent = label;
    const b = document.createElement('b');
    b.textContent = value;
    d.append(l, b);
    if (small) {
      const s = document.createElement('small');
      s.textContent = small;
      d.append(s);
    }
    return d;
  }

  _renderMe(d) {
    const box = this.el.lbRecords;
    box.textContent = '';
    this.el.lbSub.textContent = `${d.player.name} · your verified results`;
    const pb = d.personalBest;
    const grid = document.createElement('div');
    grid.className = 'rec-grid';
    grid.append(
      this._card('PERSONAL BEST', pb ? fmt(pb.score) : '—', pb ? `${fmt(pb.distance)} m` : ''),
      this._card('ALL-TIME RANK', pb?.allTimeRank ? `#${pb.allTimeRank}` : '—'),
      this._card(d.current ? `${d.current.state === 'ACTIVE' ? 'THIS WEEK' : 'LATEST WEEK'}` : 'THIS WEEK', d.current?.standing ? fmt(d.current.standing.score) : '—', d.current?.standing ? `rank #${d.current.standing.rank}` : 'no verified run yet'),
      this._card('ATTEMPTS', fmt(d.attempts.runs), `${d.attempts.verified} verified · ${d.attempts.flagged} flagged · ${d.attempts.rejected} rejected`),
    );
    box.append(grid);
    const h = document.createElement('div');
    h.className = 'rec-card';
    const hl = document.createElement('label');
    hl.textContent = 'PAST COMPETITIONS';
    h.append(hl);
    if (!d.history.length) {
      const p = document.createElement('div');
      p.className = 'hist-meta';
      p.textContent = 'No finished competitions yet.';
      h.append(p);
    }
    for (const c of d.history) h.append(this._histRow(c.name, `#${c.rank} · ${fmt(c.score)} pts · ${fmt(c.distance)} m`, new Date(c.endsAt).toLocaleDateString()));
    box.append(h);
  }

  _histRow(name, meta, right) {
    const row = document.createElement('div');
    row.className = 'hist-item';
    const left = document.createElement('div');
    const n = document.createElement('div');
    n.className = 'hist-name';
    n.textContent = name;
    const m = document.createElement('div');
    m.className = 'hist-meta';
    m.textContent = meta;
    left.append(n, m);
    const r = document.createElement('div');
    r.className = 'hist-meta';
    r.textContent = right;
    row.append(left, r);
    return row;
  }

  _renderHistory(d) {
    const box = this.el.lbRecords;
    box.textContent = '';
    this.el.lbSub.textContent = 'Finished competitions · final verified results';
    if (!d.competitions.length) {
      this.el.lbState.textContent = 'No competition has finished yet.';
      return;
    }
    for (const c of d.competitions) {
      const card = document.createElement('div');
      card.className = 'rec-card';
      const l = document.createElement('label');
      l.textContent = `${c.prize} · ended ${new Date(c.endsAt).toLocaleString()}`;
      card.append(l, this._histRow(c.name, c.top.length ? `Winner: ${c.top[0].name} · ${fmt(c.top[0].score)} pts` : 'No verified entries', ''));
      for (const t of c.top.slice(1)) card.append(this._histRow(`#${t.rank} ${t.name}`, `${fmt(t.score)} pts · ${fmt(t.distance)} m`, ''));
      box.append(card);
    }
  }

  // ------------------------------------------------------------------ menu / results
  showMenu(bestScore, bestDistance) {
    this.el.menuBestScore.textContent = Math.floor(bestScore).toLocaleString();
    this.el.menuBestDist.textContent = `${Math.floor(bestDistance).toLocaleString()} m`;
    this.show('menu');
  }

  showGameOver({ score, distance, coins, best, newBest, cause }) {
    this.el.goScore.textContent = Math.floor(score).toLocaleString();
    this.el.goDist.textContent = `${Math.floor(distance).toLocaleString()} m`;
    this.el.goCoins.textContent = String(coins);
    this.el.goBest.textContent = Math.floor(best).toLocaleString();
    this.el.goNewBest.classList.toggle('hidden', !newBest);
    this.el.goCause.textContent = cause || '';
    this.show('over');
  }

  /** state: 'pending' | 'verified' | 'flagged' | 'rejected' | 'offline' | 'idle' */
  setSubmitStatus(state, text) {
    const el = this.el.goSubmit;
    el.dataset.state = state;
    el.textContent = text || '';
  }
}
