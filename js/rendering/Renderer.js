import * as THREE from 'three';

/** Owns the WebGLRenderer: colour management, tone mapping, shadows and resize handling. */
export class Renderer {
  constructor(canvas, perf) {
    this.perf = perf;
    const q = perf.quality;

    // stencil buffer is required for the 3D pits (holes "cut" into the road)
    const gl = canvas.getContext('webgl2', { antialias: q.antialias, powerPreference: 'high-performance', stencil: true });
    if (!gl) {
      throw new Error('WebGL2 is not available in this browser. Please use an up-to-date Chrome, Edge, Firefox or Safari.');
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl,
      antialias: q.antialias,
      powerPreference: 'high-performance',
      stencil: true,
    });
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = q.shadows;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.info.autoReset = false; // reset once per frame so stats include every pass (shadows, cube, bloom)
    r.setPixelRatio(perf.pixelRatio);
    r.setSize(window.innerWidth, window.innerHeight, false);

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this._resizeListeners = new Set();

    this._onResize = this._onResize.bind(this);
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onResize);

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      console.error('[Renderer] WebGL context lost');
    });

    perf.onPixelRatioChange = (pr) => {
      r.setPixelRatio(pr);
      this._emitResize();
    };
  }

  get domElement() {
    return this.renderer.domElement;
  }

  onResize(fn) {
    this._resizeListeners.add(fn);
  }

  _onResize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.renderer.setSize(this.width, this.height, false);
    this._emitResize();
  }

  _emitResize() {
    for (const fn of this._resizeListeners) fn(this.width, this.height, this.renderer.getPixelRatio());
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('orientationchange', this._onResize);
    this.renderer.dispose();
  }
}
