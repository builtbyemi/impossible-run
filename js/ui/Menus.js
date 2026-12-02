/**
 * Main menu, pause menu, game-over screen and settings panel.
 * Pure DOM: the Game passes in callbacks; every button is wired to real game actions.
 */
export class Menus {
  constructor({ onPlay, onResume, onRestart, onMainMenu, audio }) {
    const $ = (id) => document.getElementById(id);
    this.audio = audio;
    this.screens = {
      menu: $('menu'),
      pause: $('pause-menu'),
      over: $('gameover'),
      settings: $('settings'),
    };
    this.el = {
      menuBestScore: $('menu-best-score'),
      menuBestDist: $('menu-best-dist'),
      goScore: $('go-score'),
      goDist: $('go-dist'),
      goCoins: $('go-coins'),
      goBest: $('go-best'),
      goNewBest: $('go-newbest'),
      goCause: $('go-cause'),
      music: $('set-music'),
      sfx: $('set-sfx'),
      mute: $('set-mute'),
    };
    this.current = null;

    if (navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');

    const bind = (id, fn) => {
      const b = $(id);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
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

    // settings controls
    this.el.music.value = Math.round(audio.musicVolume * 100);
    this.el.sfx.value = Math.round(audio.sfxVolume * 100);
    this.el.mute.checked = audio.muted;
    this.el.music.addEventListener('input', () => audio.setMusicVolume(this.el.music.value / 100));
    this.el.sfx.addEventListener('input', () => {
      audio.setSfxVolume(this.el.sfx.value / 100);
    });
    this.el.sfx.addEventListener('change', () => audio.sfx('coin'));
    this.el.mute.addEventListener('change', () => audio.setMuted(this.el.mute.checked));

    // keep UI taps from reaching the game canvas / gesture handlers
    for (const s of Object.values(this.screens)) {
      for (const ev of ['mousedown', 'touchstart', 'touchmove', 'touchend']) s.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    }
  }

  get settingsOpen() {
    return !this.screens.settings.classList.contains('hidden');
  }

  show(name) {
    for (const [k, s] of Object.entries(this.screens)) if (k !== 'settings') s.classList.toggle('hidden', k !== name);
    this.current = name;
  }

  hideAll() {
    this.show(null);
    this.closeSettings();
  }

  openSettings() {
    this.el.mute.checked = this.audio.muted;
    this.screens.settings.classList.remove('hidden');
  }

  closeSettings() {
    this.screens.settings.classList.add('hidden');
  }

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
}
