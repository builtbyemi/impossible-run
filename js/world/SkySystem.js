import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { radialTexture } from '../rendering/textures.js';

const tmpV = new THREE.Vector3();

export function directionFromAngles(elevationDeg, azimuthDeg, out = new THREE.Vector3()) {
  const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
  const theta = THREE.MathUtils.degToRad(azimuthDeg);
  return out.setFromSphericalCoords(1, phi, theta);
}

/**
 * Physically based sky (Preetham scattering with built-in procedural clouds) plus an atmosphere
 * tint dome for blue hour / night / overcast grading.
 *
 * Performance: evaluating the scattering + cloud noise for every sky pixel each frame is one of the
 * most expensive things on integrated GPUs. Instead the sky is rendered into a cube map a few
 * times per second (it changes slowly) and used as the scene background. The same cube feeds the
 * PMREM environment map that drives PBR reflections (e.g. the wet track reflecting the sky).
 *
 * Stars and the moon stay in the main scene so they remain crisp.
 */
export class SkySystem {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.group = new THREE.Group(); // main-scene objects (stars, moon) – follows the camera
    this.group.name = 'Sky';

    // ---- sky scene rendered into the cube map
    this.skyScene = new THREE.Scene();
    this.sky = new Sky();
    this.sky.scale.setScalar(4500);
    this.sky.frustumCulled = false;
    this.skyScene.add(this.sky);
    this.uniforms = this.sky.material.uniforms;
    this.uniforms.cloudScale.value = 0.00018;
    this.uniforms.cloudElevation.value = 0.6;

    this.overlayMat = new THREE.ShaderMaterial({
      uniforms: {
        horizon: { value: new THREE.Color() },
        zenith: { value: new THREE.Color() },
        alpha: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 horizon;
        uniform vec3 zenith;
        uniform float alpha;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, 0.0, 1.0);
          vec3 col = mix(horizon, zenith, pow(h, 0.45));
          gl_FragColor = vec4(col, alpha);
        }`,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.BackSide,
    });
    this.overlay = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), this.overlayMat);
    this.overlay.frustumCulled = false;
    this.overlay.renderOrder = 1;
    this.skyScene.add(this.overlay);

    const size = quality.name === 'high' ? 512 : quality.name === 'medium' ? 384 : 256;
    this.cubeTarget = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.cubeCamera = new THREE.CubeCamera(1, 6000, this.cubeTarget);
    this.skyScene.add(this.cubeCamera);
    this.background = this.cubeTarget.texture;
    this._cubeTimer = 0;
    this.cubeInterval = quality.name === 'low' ? 0.5 : 0.25;

    // ---- stars: a fixed random hemisphere, additive, faded by night & cloud cover
    const starCount = quality.name === 'low' ? 900 : 1800;
    const pos = new Float32Array(starCount * 3);
    const col = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const y = Math.random() * 0.92 + 0.06; // keep above the horizon
      const r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(theta) * r * 900, y * 900, Math.sin(theta) * r * 900], i * 3);
      const b = 0.4 + Math.random() * 0.6;
      col.set([b * (Math.random() < 0.2 ? 1 : 0.85), b * 0.92, b], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.starMat = new THREE.PointsMaterial({
      size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.stars = new THREE.Points(sg, this.starMat);
    this.stars.renderOrder = -8;
    this.stars.frustumCulled = false;
    this.group.add(this.stars);

    // ---- moon
    this.moonMat = new THREE.SpriteMaterial({
      map: radialTexture(128, [
        [0, 'rgba(255,255,255,1)'], [0.22, 'rgba(235,242,255,1)'], [0.26, 'rgba(190,210,255,0.35)'],
        [0.55, 'rgba(120,150,255,0.08)'], [1, 'rgba(90,120,255,0)'],
      ]),
      transparent: true, opacity: 0, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    });
    this.moon = new THREE.Sprite(this.moonMat);
    this.moon.scale.setScalar(150);
    this.moon.renderOrder = -7;
    this.group.add(this.moon);

    // ---- environment map (PMREM of the sky cube)
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envTarget = null;
    this._envTimer = 0;
    this._lastEnvKey = '';
    this.envInterval = quality.name === 'low' ? 3 : 1.2;

    this.sunDirection = new THREE.Vector3();
  }

  /** Follow the camera so stars and moon behave as if infinitely far away. */
  followCamera(camera) {
    this.group.position.copy(camera.position);
  }

  /** @param s combined atmosphere state (time of day + weather) */
  update(dt, s, elapsed) {
    const u = this.uniforms;
    directionFromAngles(s.sunElevation, s.sunAzimuth, this.sunDirection);
    u.sunPosition.value.copy(this.sunDirection);
    u.turbidity.value = s.turbidity;
    u.rayleigh.value = s.rayleigh;
    u.mieCoefficient.value = s.mieCoefficient;
    u.mieDirectionalG.value = s.mieDirectionalG;
    u.cloudCoverage.value = s.clouds;
    u.cloudDensity.value = 0.35 + 0.6 * s.clouds;
    u.cloudSpeed.value = 0.00002 + 0.00012 * s.wind;
    u.time.value = elapsed * 40;

    this.overlayMat.uniforms.horizon.value.copy(s.overlayHorizon);
    this.overlayMat.uniforms.zenith.value.copy(s.overlayZenith);
    this.overlayMat.uniforms.alpha.value = s.overlayAlpha;

    const clear = 1 - Math.min(1, s.clouds * 1.1);
    this.starMat.opacity = s.stars * clear;
    this.moonMat.opacity = s.stars * (0.35 + 0.65 * clear);
    directionFromAngles(s.keyElevation, s.keyAzimuth, tmpV).multiplyScalar(850);
    this.moon.position.copy(tmpV);
    this.stars.rotation.y = elapsed * 0.004;

    // Re-render the sky cube a few times per second.
    this._cubeTimer -= dt;
    if (this._cubeTimer <= 0 || this._forceCube) {
      this._cubeTimer = this.cubeInterval;
      this._forceCube = false;
      this.cubeCamera.update(this.renderer, this.skyScene);
    }

    // Rebuild the environment map when the sky changed noticeably (throttled).
    this._envTimer -= dt;
    const key = [s.sunElevation, s.overlayAlpha, s.clouds, s.turbidity].map((v) => v.toFixed(2)).join('|');
    if ((this._envTimer <= 0 && key !== this._lastEnvKey) || !this.envTarget) {
      this._envTimer = this.envInterval;
      this._lastEnvKey = key;
      if (!this.envTarget) this.cubeCamera.update(this.renderer, this.skyScene);
      this._regenerateEnv();
    }
  }

  /** Force an immediate sky refresh (e.g. after snapping to a preset). */
  invalidate() {
    this._forceCube = true;
    this._lastEnvKey = '';
    this._envTimer = 0;
  }

  _regenerateEnv() {
    const prev = this.envTarget;
    this.envTarget = this.pmrem.fromCubemap(this.cubeTarget.texture);
    this.onEnvironment?.(this.envTarget.texture);
    prev?.dispose();
  }

  dispose() {
    this.envTarget?.dispose();
    this.cubeTarget.dispose();
    this.pmrem.dispose();
  }
}
