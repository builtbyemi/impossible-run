import * as THREE from 'three';
import { LANES, TRACK } from '../config.js';
import { Treadmill, instanced } from './Treadmill.js';
import { radialTexture, stripTexture } from '../rendering/textures.js';
import { withLampLighting, updateLampLighting } from '../rendering/lampLighting.js';

const LENGTH = TRACK.visibleLength + TRACK.behindLength;
const CENTER_Z = -LENGTH / 2 + TRACK.behindLength;
const HALF = TRACK.width / 2;

/**
 * The futuristic three-lane track:
 *  - PBR asphalt deck (scrolling textures) that turns glossy and reflective when wet
 *  - glowing lane dividers (dashed) and energy edge strips
 *  - armoured side barriers with neon top rails
 *  - pedestrian walkways, gantry arches and street lamps with light pools
 * All repeated props use Treadmill groups so forward motion is cheap.
 */
export class Track {
  constructor(textures, quality) {
    this.group = new THREE.Group();
    this.group.name = 'Track';
    this.treadmills = [];
    this.scrollTextures = []; // { tex, tile } scrolled along the length
    this.neonMaterials = []; // { mat, base: Color, scale }
    this.quality = quality;

    this._buildDeck(textures);
    this._buildLaneMarkings();
    this._buildBarriers(textures);
    this._buildWalkways(textures);
    this._buildArches(textures);
    this._buildLamps();
  }

  // ---------------------------------------------------------------- deck
  _buildDeck(tx) {
    const tile = 8; // metres per texture repeat along the track
    const prep = (t, srgb) => {
      if (!t) return null;
      const c = t.clone();
      c.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      c.wrapS = c.wrapT = THREE.RepeatWrapping;
      c.repeat.set(TRACK.width / tile, LENGTH / tile);
      c.needsUpdate = true;
      this.scrollTextures.push({ tex: c, tile: tile });
      return c;
    };
    this.deckMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#5d636e'),
      map: prep(tx.asphaltColor, true),
      normalMap: prep(tx.asphaltNormal, false),
      roughnessMap: prep(tx.asphaltRoughness, false),
      roughness: 1,
      metalness: 0.05,
      normalScale: new THREE.Vector2(0.55, 0.55),
    });
    this.deckBaseColor = this.deckMaterial.color.clone();
    // Wetness model: dry asphalt is uniformly rough; as it gets wet, the smoother areas of the
    // roughness texture turn into mirror-like puddles while the rest becomes glossy.
    this.wetUniform = { value: 0 };
    this.deckMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uWet = this.wetUniform;
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uWet;
          float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vnoise(vec2 p) {
            vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
          }`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `float roughnessFactor = 0.93;
          #ifdef USE_ROUGHNESSMAP
            float rTex = texture2D(roughnessMap, vRoughnessMapUv).g;
            // low-frequency puddle mask (UV space, so puddles travel with the scrolling deck)
            vec2 pq = vRoughnessMapUv * vec2(1.4, 0.9);
            float n = vnoise(pq) * 0.65 + vnoise(pq * 2.7 + 7.3) * 0.35;
            float puddle = smoothstep(0.55, 0.68, n + (0.45 - rTex) * 0.6);
            float wetR = mix(0.22 + rTex * 0.25, 0.025, puddle);
            roughnessFactor = mix(0.93, wetR, uWet);
          #else
            roughnessFactor = mix(0.93, 0.15, uWet);
          #endif`,
        );
    };
    withLampLighting(this.deckMaterial, { strength: 3.2 }); // street lamps light the road with real falloff (chains the wet patch)
    const deck = new THREE.Mesh(new THREE.PlaneGeometry(TRACK.width, LENGTH), this.deckMaterial);
    deck.rotation.x = -Math.PI / 2;
    deck.position.set(0, 0, CENTER_Z);
    deck.receiveShadow = true;
    this.group.add(deck);

    // Structural skirt below the deck edge (visible from the walkways).
    const skirtMat = new THREE.MeshStandardMaterial({ color: '#1d222b', roughness: 0.7, metalness: 0.4 });
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(TRACK.width + 0.2, 0.5, LENGTH), skirtMat);
    skirt.position.set(0, -0.26, CENTER_Z);
    this.group.add(skirt);
  }

  // ------------------------------------------------------- lane markings
  _buildLaneMarkings() {
    // Dashed glowing dividers between lanes.
    const dashLen = 3.2;
    const spacing = 7;
    const tm = new Treadmill({ spacing, count: Math.ceil(LENGTH / spacing) + 1, startZ: TRACK.behindLength });
    const dividers = [];
    for (let i = 0; i < LANES.count - 1; i++) dividers.push((LANES.positions[i] + LANES.positions[i + 1]) / 2);
    const transforms = [];
    for (const z of tm.positions()) for (const x of dividers) transforms.push({ x, y: 0.012, z, rx: -Math.PI / 2 });
    const dashMat = new THREE.MeshStandardMaterial({
      color: '#e6f4ff', emissive: new THREE.Color('#5cecff'), emissiveIntensity: 0.4,
      roughness: 0.35, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1,
    });
    this.neonMaterials.push({ mat: dashMat, min: 0.2, max: 2.6 });
    tm.group.add(instanced(new THREE.PlaneGeometry(0.16, dashLen), dashMat, transforms, {}));

    // Retro-reflective road studs ("cat's eyes") between the dashes: tiny, cheap (one instanced
    // draw call) and visible from far away at night, so all three lanes read clearly in the dark.
    const studs = [];
    for (const z of tm.positions()) for (const x of dividers) studs.push({ x, y: 0.03, z: z - spacing / 2 });
    this.studMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, fog: true });
    tm.group.add(instanced(new THREE.BoxGeometry(0.11, 0.035, 0.07), this.studMat, studs, {}));
    this.group.add(tm.group);
    this.treadmills.push(tm);

    // Solid white road-edge lines (lane boundaries), lit by the lamps like real paint.
    const edgeMat = new THREE.MeshStandardMaterial({
      color: '#f2f4f7', emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.05,
      roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -1,
    });
    withLampLighting(edgeMat);
    this.edgeMat = edgeMat;
    for (const side of [-1, 1]) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.13, LENGTH), edgeMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(side * (HALF - 0.62), 0.011, CENTER_Z);
      this.group.add(line);
    }

    // Continuous energy strips near each edge, with a scrolling pulse pattern.
    const pulse = stripTexture();
    pulse.repeat.set(1, LENGTH / 12);
    this.scrollTextures.push({ tex: pulse, tile: 12 });
    const stripMat = new THREE.MeshStandardMaterial({
      color: '#0b1a22', emissive: new THREE.Color('#2ee6ff'), emissiveMap: pulse, emissiveIntensity: 0.6,
      roughness: 0.3, polygonOffset: true, polygonOffsetFactor: -1,
    });
    this.neonMaterials.push({ mat: stripMat, min: 0.25, max: 3.0 });
    for (const side of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.14, LENGTH), stripMat);
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(side * (HALF - 0.32), 0.012, CENTER_Z);
      this.group.add(strip);
    }
  }

  // ------------------------------------------------------------ barriers
  _buildBarriers(tx) {
    const metal = new THREE.MeshStandardMaterial({
      color: '#a9b3c2',
      map: tx.metalColor || null,
      normalMap: tx.metalNormal || null,
      roughnessMap: tx.metalRoughness || null,
      metalnessMap: tx.metalMetalness || null,
      metalness: 0.85,
      roughness: 0.9,
    });
    withLampLighting(metal);
    if (metal.map) {
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) {
        if (!metal[k]) continue;
        metal[k] = metal[k].clone();
        metal[k].repeat.set(LENGTH / 3, 0.25);
        metal[k].needsUpdate = true;
        this.scrollTextures.push({ tex: metal[k], tile: 3, axis: 'x' });
      }
    }
    const railMat = new THREE.MeshStandardMaterial({
      color: '#13161c', emissive: new THREE.Color('#ff3fa4'), emissiveIntensity: 0.5, roughness: 0.4,
    });
    this.neonMaterials.push({ mat: railMat, min: 0.2, max: 2.6 });

    for (const side of [-1, 1]) {
      const wallGeo = new THREE.BoxGeometry(0.28, 0.62, LENGTH);
      // rotate UVs so the metal texture runs along the wall length
      const wall = new THREE.Mesh(wallGeo, metal);
      wall.position.set(side * (HALF + 0.14), 0.31, CENTER_Z);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.group.add(wall);

      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, LENGTH), railMat);
      rail.position.set(side * (HALF + 0.14), 0.645, CENTER_Z);
      this.group.add(rail);
    }
  }

  // ----------------------------------------------------------- walkways
  _buildWalkways(tx) {
    const width = 3.2;
    const tile = 3;
    const prep = (t, srgb) => {
      if (!t) return null;
      const c = t.clone();
      c.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      c.repeat.set(width / tile, LENGTH / tile);
      c.needsUpdate = true;
      this.scrollTextures.push({ tex: c, tile });
      return c;
    };
    this.walkMaterial = new THREE.MeshStandardMaterial({
      color: '#b4b0a8',
      map: prep(tx.pavingColor, true),
      normalMap: prep(tx.pavingNormal, false),
      roughnessMap: prep(tx.pavingRoughness, false),
      roughness: 1,
    });
    this.walkBaseColor = this.walkMaterial.color.clone();
    withLampLighting(this.walkMaterial, { strength: 0.55 });
    const curbMat = new THREE.MeshStandardMaterial({ color: '#5b616c', roughness: 0.8 });
    for (const side of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(width, 0.18, LENGTH), this.walkMaterial);
      w.position.set(side * (HALF + 0.28 + width / 2), 0.09 - 0.1, CENTER_Z);
      w.receiveShadow = true;
      // only the top face matters for the texture: fix side UV stretching by using groups is not needed
      this.group.add(w);

      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.24, LENGTH), curbMat);
      curb.position.set(side * (HALF + 0.28 + width + 0.12), 0.02, CENTER_Z);
      curb.receiveShadow = false;
      this.group.add(curb);
    }
    this.walkwayOuter = HALF + 0.28 + width + 0.25;
  }

  // -------------------------------------------------------------- arches
  _buildArches() {
    const spacing = 56;
    const tm = new Treadmill({ spacing, count: Math.ceil(LENGTH / spacing) + 1, startZ: -20 });
    const zs = tm.positions();
    const span = HALF + 1.3;
    const height = 7.4;

    const frameMat = new THREE.MeshStandardMaterial({ color: '#2a303b', roughness: 0.45, metalness: 0.8 });
    const neonMat = new THREE.MeshStandardMaterial({
      color: '#0a0f14', emissive: new THREE.Color('#33e9ff'), emissiveIntensity: 1, roughness: 0.3,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: '#0a0f14', emissive: new THREE.Color('#ff3fa4'), emissiveIntensity: 1, roughness: 0.3,
    });
    this.neonMaterials.push({ mat: neonMat, min: 0.35, max: 3.2 });
    this.neonMaterials.push({ mat: accentMat, min: 0.25, max: 2.6 });

    const pillars = [];
    const beams = [];
    const neonV = [];
    const neonH = [];
    const caps = [];
    for (const z of zs) {
      for (const s of [-1, 1]) {
        pillars.push({ x: s * span, y: height / 2, z, sx: 1, sy: 1, sz: 1 });
        neonV.push({ x: s * (span - 0.36), y: height / 2, z });
        caps.push({ x: s * span, y: 0.25, z });
      }
      beams.push({ x: 0, y: height, z });
      neonH.push({ x: 0, y: height - 0.42, z });
    }
    const pillarGeo = new THREE.BoxGeometry(0.6, height, 0.9);
    const beamGeo = new THREE.BoxGeometry(span * 2 + 0.6, 0.75, 1.1);
    const neonVGeo = new THREE.BoxGeometry(0.08, height - 0.8, 0.3);
    const neonHGeo = new THREE.BoxGeometry(span * 2 - 0.8, 0.08, 0.3);
    const capGeo = new THREE.BoxGeometry(0.9, 0.5, 1.2);

    tm.group.add(instanced(pillarGeo, frameMat, pillars, { castShadow: true }));
    tm.group.add(instanced(beamGeo, frameMat, beams, { castShadow: true }));
    tm.group.add(instanced(capGeo, frameMat, caps, {}));
    tm.group.add(instanced(neonVGeo, neonMat, neonV));
    tm.group.add(instanced(neonHGeo, accentMat, neonH));
    this.group.add(tm.group);
    this.treadmills.push(tm);
  }

  // --------------------------------------------------------------- lamps
  _buildLamps() {
    const spacing = 28;
    const tm = new Treadmill({ spacing, count: Math.ceil(LENGTH / spacing) + 1, startZ: -6 });
    const poleX = HALF + 2.6;
    const h = 6.2;
    const reach = 2.2;
    const poles = [];
    const arms = [];
    const heads = [];
    const pools = [];
    const streaks = [];
    tm.positions().forEach((z, i) => {
      for (const s of [-1, 1]) {
        const zz = z + (s > 0 ? spacing / 2 : 0); // staggered both sides
        poles.push({ x: s * poleX, y: h / 2, z: zz });
        arms.push({ x: s * (poleX - reach / 2), y: h, z: zz });
        heads.push({ x: s * (poleX - reach), y: h - 0.12, z: zz });
        pools.push({ x: s * (poleX - reach - 1.1), y: 0.02, z: zz, rx: -Math.PI / 2 });
        streaks.push({ x: s * (poleX - reach - 0.2), y: 0.025, z: zz + 4.5, rx: -Math.PI / 2 });
      }
    });

    const poleMat = new THREE.MeshStandardMaterial({ color: '#30353f', metalness: 0.7, roughness: 0.4 });
    this.lampHeadMat = new THREE.MeshStandardMaterial({
      color: '#202020', emissive: new THREE.Color('#ffd9a0'), emissiveIntensity: 0, roughness: 0.3,
    });
    tm.group.add(instanced(new THREE.CylinderGeometry(0.07, 0.11, h, 8), poleMat, poles, { castShadow: true }));
    tm.group.add(instanced(new THREE.BoxGeometry(reach, 0.08, 0.12), poleMat, arms, { castShadow: true }));
    tm.group.add(instanced(new THREE.BoxGeometry(0.75, 0.1, 0.32), this.lampHeadMat, heads));

    // Additive light pools fake the lamps' illumination on the ground (no real lights needed).
    this.poolMat = new THREE.MeshBasicMaterial({
      map: radialTexture(128, [[0, 'rgba(255,214,160,1)'], [0.4, 'rgba(255,190,120,0.45)'], [1, 'rgba(255,170,90,0)']]),
      transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: true,
    });
    const pools3 = instanced(new THREE.PlaneGeometry(7.5, 7.5), this.poolMat, pools);
    pools3.renderOrder = 1;
    tm.group.add(pools3);

    // Elongated reflections of the lamp heads on the wet deck (only visible in rain at night).
    this.streakMat = new THREE.MeshBasicMaterial({
      map: radialTexture(128, [[0, 'rgba(255,220,170,1)'], [0.5, 'rgba(255,200,140,0.35)'], [1, 'rgba(255,180,120,0)']]),
      transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const streak3 = instanced(new THREE.PlaneGeometry(0.9, 11), this.streakMat, streaks);
    streak3.renderOrder = 1;
    tm.group.add(streak3);

    this.group.add(tm.group);
    this.treadmills.push(tm);

    // Two real point lights "ride" the nearest lamp on each side: they fade in ahead of the
    // runner, peak just in front and fade out behind, so lamplight sweeps over the character
    // and the deck at night for the cost of only two lights.
    this.lampSpacing = spacing;
    this.lampLights = [-1, 1].map((s) => {
      const l = new THREE.PointLight('#ffc98a', 0, 24, 1.5);
      l.position.set(s * (poleX - reach), h - 0.35, 0);
      l.userData.z0 = s < 0 ? -6 : -6 + spacing / 2;
      this.group.add(l);
      return l;
    });
  }

  /**
   * @param scroll distance travelled (m)
   * @param env    combined environment state { neon, lamps, wetness, time }
   */
  update(scroll, env) {
    for (const t of this.treadmills) t.update(scroll);
    for (const s of this.scrollTextures) {
      const v = (scroll / s.tile) % 1;
      if (s.axis === 'x') s.tex.offset.x = -v;
      else s.tex.offset.y = v;
    }

    // Neon: dim by day, bright at night, gentle breathing.
    const breathe = 0.92 + 0.08 * Math.sin(env.time * 2.1);
    for (const n of this.neonMaterials) n.mat.emissiveIntensity = (n.min + (n.max - n.min) * env.neon) * breathe;

    this.lampHeadMat.emissiveIntensity = env.lamps * 9;
    updateLampLighting(scroll, env.lamps, this.lampSpacing, -6);
    // studs glow brighter as it gets dark (retro-reflectors catching headlights)
    this.studMat.color.setScalar(0.7 + 0.9 * env.lamps);
    this.edgeMat.emissiveIntensity = 0.05 + 0.35 * env.lamps;
    const sp = this.lampSpacing;
    for (const l of this.lampLights) {
      const z0 = l.userData.z0 + (scroll % sp);
      const z = ((((z0 + 20) % sp) + sp) % sp) - 20; // nearest lamp in the window [-20, sp-20)
      const t = (z + 20) / sp;
      l.position.z = z;
      l.intensity = env.lamps * 90 * Math.pow(Math.sin(Math.PI * t), 1.5);
    }
    // the analytic lamp lighting now does the real work; the additive pools only add a soft glow
    this.poolMat.opacity = env.lamps * (0.28 + 0.3 * env.wetness);
    this.streakMat.opacity = env.lamps * env.wetness * 0.55;

    // Wet track: darker albedo, much lower roughness, stronger environment reflections.
    const w = env.wetness;
    this.deckMaterial.color.copy(this.deckBaseColor).multiplyScalar(1 - 0.45 * w);
    this.wetUniform.value = w;
    this.deckMaterial.metalness = 0.0 + 0.3 * w;
    this.deckMaterial.envMapIntensity = 0.35 + 1.9 * w;
    this.walkMaterial.color.copy(this.walkBaseColor).multiplyScalar(1 - 0.35 * w);
    this.walkMaterial.roughness = 1 - 0.55 * w;
  }
}
