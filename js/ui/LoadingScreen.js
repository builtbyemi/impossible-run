/** Loading overlay with progress bar and readable asset errors. */
export class LoadingScreen {
  constructor() {
    this.el = document.getElementById('loading');
    this.bar = document.getElementById('loading-bar');
    this.text = document.getElementById('loading-text');
    this.error = document.getElementById('loading-error');
    this._shown = 0;
  }

  setProgress(fraction, label) {
    const pct = Math.max(this._shown, Math.round(Math.min(1, fraction) * 100));
    this._shown = pct;
    this.bar.style.width = `${pct}%`;
    if (label) this.text.textContent = label;
  }

  setStatus(label) {
    this.text.textContent = label;
  }

  showError(err) {
    this.error.classList.remove('hidden');
    this.error.innerHTML = '';
    const title = document.createElement('b');
    title.textContent = 'Could not start IMPOSSIBLE RUN';
    const msg = document.createElement('div');
    msg.style.marginTop = '6px';
    msg.textContent = err?.message || String(err);
    const hint = document.createElement('div');
    hint.style.marginTop = '8px';
    hint.style.opacity = '0.75';
    hint.textContent = 'Check the browser console for details. The game must be served over http (npm run dev), not opened as a file.';
    this.error.append(title, msg, hint);
    this.text.textContent = 'Load failed';
  }

  hide() {
    this.el.classList.add('fade');
    setTimeout(() => this.el.classList.add('hidden'), 900);
  }
}
