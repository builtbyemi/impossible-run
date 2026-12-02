import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Optional post-processing. Only a restrained, high-threshold bloom is used (neon strips, lamps,
 * windows at night) and only on the high quality tier; other tiers render directly.
 */
export class Effects {
  constructor(renderer, scene, camera, quality) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.enabled = quality.bloom;
    this.bloomStrength = 0.35;

    if (!this.enabled) return;

    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: quality.antialias ? 4 : 0,
      stencilBuffer: true, // 3D pits use the stencil buffer
    });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    // Bloom runs on the linear HDR buffer, so a threshold above 1 limits it to genuinely bright
    // emitters (neon strips, lamp heads) instead of hazing the whole frame.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.1, 0.3, 1.6);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  /** Night makes emissive neon matter more; day keeps bloom almost off. */
  setNightFactor(n) {
    if (!this.bloom) return;
    this.bloom.strength = 0.05 + 0.22 * n;
    this.bloom.threshold = 1.8 - 0.5 * n;
  }

  setSize(w, h, pr) {
    if (!this.composer) return;
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
  }

  render(dt) {
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.composer?.dispose();
  }
}
