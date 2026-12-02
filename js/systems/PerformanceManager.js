import { QUALITY } from '../config.js';
import { Storage } from './Storage.js';

/**
 * Picks an initial quality tier from device heuristics and adapts the render resolution at runtime.
 * Adaptive resolution: if the smoothed frame time stays above budget the pixel ratio is lowered in
 * small steps (never below 0.6); if there is headroom it slowly climbs back toward the tier maximum.
 */
export class PerformanceManager {
  constructor() {
    this.isMobile = PerformanceManager.detectMobile();
    const forced = new URLSearchParams(location.search).get('quality') || Storage.get('quality');
    this.tierName = QUALITY[forced] ? forced : this._guessTier();
    this.quality = QUALITY[this.tierName];

    this.devicePixelRatio = Math.min(window.devicePixelRatio || 1, 3);
    this.maxPixelRatio = Math.min(this.devicePixelRatio, this.quality.maxPixelRatio);
    this.pixelRatio = this.maxPixelRatio;
    this.minPixelRatio = Math.min(0.65, this.maxPixelRatio);

    this.avgFrameMs = 16.7;
    this.fps = 60;
    this._overBudgetTime = 0;
    this._underBudgetTime = 0;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this.onPixelRatioChange = null;
    this.onDegrade = null; // called once if even the minimum resolution can't hold the budget
    this._floorTime = 0;
    this._degraded = false;
  }

  static detectMobile() {
    const ua = navigator.userAgent || '';
    const touch = navigator.maxTouchPoints > 1;
    return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (touch && Math.min(screen.width, screen.height) < 900);
  }

  _guessTier() {
    if (this.isMobile) {
      const mem = navigator.deviceMemory || 4;
      return mem <= 3 ? 'low' : 'medium';
    }
    const cores = navigator.hardwareConcurrency || 4;
    return cores >= 8 ? 'high' : 'medium';
  }

  /** Called once per frame with the raw (unclamped) frame delta. */
  sample(rawDt) {
    const ms = rawDt * 1000;
    if (ms <= 0 || ms > 250) return; // ignore pauses / tab switches
    this.avgFrameMs += (ms - this.avgFrameMs) * 0.05;

    this._fpsAccum += rawDt;
    this._fpsFrames++;
    if (this._fpsAccum >= 0.5) {
      this.fps = this._fpsFrames / this._fpsAccum;
      this._fpsAccum = 0;
      this._fpsFrames = 0;
    }

    const budget = 1000 / 50; // aim to hold at least ~50 fps
    if (this.avgFrameMs > budget) {
      this._overBudgetTime += rawDt;
      this._underBudgetTime = 0;
    } else if (this.avgFrameMs < 1000 / 58) {
      this._underBudgetTime += rawDt;
      this._overBudgetTime = 0;
    }

    // Last resort: at the resolution floor and still slow for a while -> drop expensive features.
    if (!this._degraded && this.pixelRatio <= this.minPixelRatio && this.avgFrameMs > 1000 / 40) {
      this._floorTime += rawDt;
      if (this._floorTime > 5) {
        this._degraded = true;
        this.onDegrade?.();
      }
    } else {
      this._floorTime = 0;
    }

    if (this._overBudgetTime > 1.5 && this.pixelRatio > this.minPixelRatio) {
      this._setPixelRatio(this.pixelRatio - 0.15);
      this._overBudgetTime = 0;
    } else if (this._underBudgetTime > 6 && this.pixelRatio < this.maxPixelRatio) {
      this._setPixelRatio(this.pixelRatio + 0.1);
      this._underBudgetTime = 0;
    }
  }

  _setPixelRatio(v) {
    const next = Math.max(this.minPixelRatio, Math.min(this.maxPixelRatio, Math.round(v * 100) / 100));
    if (next === this.pixelRatio) return;
    this.pixelRatio = next;
    this.onPixelRatioChange?.(next);
  }
}
