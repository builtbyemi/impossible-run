import { validateName, CHALLENGE } from '../shared/validation.js';

/**
 * Main menu, pause menu, game-over screen, settings, name entry and leaderboard.
 * Pure DOM: the Game passes in callbacks; every button is wired to real game actions.
 * All player-provided text is written with textContent (never innerHTML).
 */
export class Menus {
  constructor({ onPlay, onResume, onRestart, onMainMenu, onSaveName, onOpenLeaderboard, audio }) {
    const $ = (id) => document.getElementById(id);
    this.audio = audio;
    this.onSaveName = onSaveName;
    this.screens = {
      menu: $('menu'),
      pause: $('pause-menu'),
      over: $('gameover'),
      settings: $('settings'),
      name: $('name-entry'),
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
      nameSave: $('btn-name-save'),
      nameCancel: $('btn-name-cancel'),
      lbBody: $('lb-body'),
      lbState: $('lb-state'),
    };
    this.current = null;
    $('challenge-target').textContent = CHALLENGE.targetScore.toLocaleString('en-US');
    $('challenge-prize').textContent = CHALLENGE.prize;
    $('lb-challenge').textContent = `reach ${CHALLENGE.targetScore.toLocaleString('en-US')} for the ${CHALLENGE.prize} challenge`;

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
    bind('btn-change-name', () => this.openNameEntry(true));
    bind('btn-name-cancel', () => this.closeNameEntry());
    bind('btn-leaderboard', () => onOpenLeaderboard());
    bind('btn-go-leaderboard', () => onOpenLeaderboard());
    bind('btn-lb-close', () => this.closeLeaderboard());

    this.el.nameForm.addEventListener('submit', (e) => {
      e.preventDefault();
      audio.unlock();
      this._submitName();
    });
    this.el.nameInput.addEventListener('input', () => {
      this.el.nameError.textContent = '';
    });
    // typing in the name box must not steer the runner / trigger shortcuts
    this.el.nameInput.addEventListener('keydown', (e) => e.stopPropagation());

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

  get overlayOpen() {
    return this.settingsOpen || this.nameOpen || this.leaderboardOpen;
  }

  get nameOpen() {
    return !this.screens.name.classList.contains('hidden');
  }

  get leaderboardOpen() {
    return !this.screens.leaderboard.classList.contains('hidden');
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

  // ------------------------------------------------------------------ name entry
  openNameEntry(changing = false, current = '') {
    this.el.nameTitle.textContent = changing ? 'CHANGE YOUR NAME' : 'ENTER YOUR NAME';
    this.el.nameCancel.classList.toggle('hidden', !changing);
    this.el.nameInput.value = current || this._currentName || '';
    this.el.nameError.textContent = '';
    this.screens.name.classList.remove('hidden');
    setTimeout(() => this.el.nameInput.focus(), 50);
  }

  closeNameEntry() {
    this.screens.name.classList.add('hidden');
    this.el.nameInput.blur();
  }

  async _submitName() {
    const v = validateName(this.el.nameInput.value);
    if (!v.ok) {
      this.el.nameError.textContent = v.error;
      return;
    }
    this.el.nameSave.disabled = true;
    this.el.nameSave.textContent = 'SAVING…';
    const err = await this.onSaveName(v.name);
    this.el.nameSave.disabled = false;
    this.el.nameSave.textContent = 'CONTINUE';
    if (err) this.el.nameError.textContent = err;
    else this.closeNameEntry();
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

  // ------------------------------------------------------------------ leaderboard
  openLeaderboard() {
    this.el.lbBody.textContent = '';
    this.el.lbState.textContent = 'Loading…';
    this.screens.leaderboard.classList.remove('hidden');
  }

  closeLeaderboard() {
    this.screens.leaderboard.classList.add('hidden');
  }

  renderLeaderboard(result, myId) {
    const body = this.el.lbBody;
    body.textContent = '';
    if (!result.ok) {
      this.el.lbState.textContent = `Couldn't load the leaderboard: ${result.error}`;
      return;
    }
    const rows = result.data.entries || [];
    this.el.lbState.textContent = rows.length ? '' : 'No verified runs yet. Be the first!';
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
      cell(Number(r.score).toLocaleString('en-US'), 'num score');
      cell(`${Number(r.distance).toLocaleString('en-US')} m`, 'num');
      body.appendChild(tr);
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
