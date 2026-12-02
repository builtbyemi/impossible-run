import { Game } from './game/Game.js';

const canvas = document.getElementById('game-canvas');
const game = new Game(canvas);

game.init().catch((err) => {
  console.error('[IMPOSSIBLE RUN] Startup failed:', err);
  game.loading.showError(err);
});

// Handy for manual inspection in the browser console: __game.debugSnapshot()
window.__game = game;

if (import.meta.hot) {
  import.meta.hot.dispose(() => game.dispose());
}
