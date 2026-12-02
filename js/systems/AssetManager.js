import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Loads and caches GLTF models and textures with aggregated progress reporting.
 * Failed loads reject with a descriptive error so the loading screen can show it;
 * optional assets can be requested with { optional: true } and resolve to null instead.
 */
export class AssetManager {
  constructor() {
    this.manager = new THREE.LoadingManager();
    this.gltfLoader = new GLTFLoader(this.manager);
    this.textureLoader = new THREE.TextureLoader(this.manager);
    this.cache = new Map();
    this.errors = [];
    this.onProgress = null;

    this.manager.onProgress = (url, loaded, total) => {
      this.onProgress?.(loaded / Math.max(total, 1), url);
    };
  }

  loadGLTF(url, { optional = false } = {}) {
    if (this.cache.has(url)) return this.cache.get(url);
    const p = new Promise((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => resolve(gltf),
        undefined,
        (err) => {
          const e = new Error(`Failed to load model "${url}": ${err?.message || err}`);
          this.errors.push(e);
          if (optional) {
            console.warn(e.message);
            resolve(null);
          } else reject(e);
        },
      );
    });
    this.cache.set(url, p);
    return p;
  }

  loadTexture(url, { srgb = false, repeat = null, optional = true, anisotropy = 4 } = {}) {
    const key = `${url}|${srgb}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const p = new Promise((resolve, reject) => {
      this.textureLoader.load(
        url,
        (tex) => {
          if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
          tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
          tex.anisotropy = anisotropy;
          if (repeat) tex.repeat.set(repeat[0], repeat[1]);
          resolve(tex);
        },
        undefined,
        (err) => {
          const e = new Error(`Failed to load texture "${url}"`);
          this.errors.push(e);
          if (optional) {
            console.warn(e.message, err);
            resolve(null);
          } else reject(e);
        },
      );
    });
    this.cache.set(key, p);
    return p;
  }
}
