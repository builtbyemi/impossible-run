import * as THREE from 'three';
import { TRACK } from '../config.js';
import { windowTexture, facadeTexture } from '../rendering/textures.js';

const RECYCLE_Z = 70; // items behind the camera beyond this are moved to the far end
const SPAN = TRACK.visibleLength + RECYCLE_Z + 40;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const _c = new THREE.Color();

function mulberry(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Scenery around the track:
 *  - textured ground that scrolls with the run
 *  - a recycled city of instanced towers (facade albedo + night window emission + neon crowns)
 *  - a static far skyline that silhouettes against the horizon
 *  - CC0 tree models (instanced) with wind-driven vertex sway
 */
export class Environment {
  constructor(textures, treeGltfs, quality) {
    this.group = new THREE.Group();
    this.group.name = 'Environment';
    this.rand = mulberry(1337);
    this.quality = quality;
    this.windUniforms = {
      uTime: { value: 0 },
      uWind: { value: 0 },
      uWindDir: { value: new THREE.Vector3(1, 0, 0) },
      uTreeHeight: { value: 6 },
    };

    this._buildGround(textures);
    this._buildCity(quality.buildingCount);
    this._buildSkyline();
    const trees = (treeGltfs || []).filter(Boolean);
    this.treeSets = trees.map((g, i) => this._buildTrees(g, Math.round(quality.treeCount / trees.length), 7 + i * 2));
  }

  // -------------------------------------------------------------- ground
  _buildGround(tx) {
    const size = 1800;
    const tile = 6;
    this.groundTextures = [];
    const prep = (t, srgb) => {
      if (!t) return null;
      const c = t.clone();
      c.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      c.repeat.set(size / tile, size / tile);
      c.needsUpdate = true;
      this.groundTextures.push(c);
      return c;
    };
    this.groundTile = tile;
    this.groundMat = new THREE.MeshStandardMaterial({
      color: '#7d8f62',
      map: prep(tx.grassColor, true),
      normalMap: prep(tx.grassNormal, false),
      roughness: 0.95,
    });
    this.groundBase = this.groundMat.color.clone();
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.12, -size / 2 + 200);
    ground.receiveShadow = false; // shadow frustum only covers the track corridor
    this.group.add(ground);

    // Plaza strips of concrete between the walkway and the city blocks.
    const plazaTex = [];
    const prepP = (t, srgb) => {
      if (!t) return null;
      const c = t.clone();
      c.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      c.repeat.set(10 / 5, size / 5);
      c.needsUpdate = true;
      plazaTex.push(c);
      return c;
    };
    this.plazaMat = new THREE.MeshStandardMaterial({
      color: '#a7a7a3', map: prepP(tx.concreteColor, true), normalMap: prepP(tx.concreteNormal, false),
      roughnessMap: prepP(tx.concreteRoughness, false), roughness: 1,
    });
    this.plazaBase = this.plazaMat.color.clone();
    this.plazaTextures = plazaTex;
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(10, size), this.plazaMat);
      p.rotation.x = -Math.PI / 2;
      p.position.set(s * 27, -0.08, -size / 2 + 200);
      p.receiveShadow = false;
      this.group.add(p);
    }
  }

  // ---------------------------------------------------------------- city
  _cityMaterial() {
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: facadeTexture(7),
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: windowTexture(11),
      emissiveIntensity: 0,
      roughness: 0.55,
      metalness: 0.35,
    });
    // Per-instance UV scaling so windows keep real-world size on boxes of any proportion,
    // and roofs get no windows.
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aScale;\nattribute float aSeed;\nvarying float vRoof;')
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
          vec3 sp = position * aScale;
          vec2 fuv = abs(normal.x) > 0.5 ? vec2(sp.z, sp.y) : vec2(sp.x, sp.y);
          fuv = fuv / vec2(16.0, 36.0) + vec2(aSeed, aSeed * 3.17);
          vRoof = abs(normal.y) > 0.5 ? 0.0 : 1.0;
          #ifdef USE_MAP
            vMapUv = fuv;
          #endif
          #ifdef USE_EMISSIVEMAP
            vEmissiveMapUv = fuv;
          #endif`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vRoof;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vRoof;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(0.55, 1.0, vRoof);');
    };
    return mat;
  }

  _buildCity(count) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.translate(0, 0.5, 0);
    this.cityMat = this._cityMaterial();
    const mesh = new THREE.InstancedMesh(geo, this.cityMat, count);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    const aScale = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    const aSeed = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    geo.setAttribute('aScale', aScale);
    geo.setAttribute('aSeed', aSeed);

    // Neon crowns on some towers.
    const crownMat = new THREE.MeshStandardMaterial({ color: '#0a0c10', emissive: '#ffffff', emissiveIntensity: 0.4, roughness: 0.4 });
    const crownGeo = new THREE.BoxGeometry(1, 1, 1);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, count);
    crowns.frustumCulled = false;
    this.crownMat = crownMat;

    this.city = { mesh, crowns, aScale, aSeed, items: [] };
    const palette = ['#d8d2c4', '#9aa6b8', '#e6dccb', '#6f7c92', '#c9b8a2', '#8c95a3', '#f0ede6', '#5d6675', '#b59f88'];
    const neon = ['#29f0ff', '#ff3fa4', '#8f6bff', '#29f0ff', '#ffb43f'];
    for (let i = 0; i < count; i++) {
      const item = { z: -this.rand() * SPAN + RECYCLE_Z, palette, neon };
      this._randomizeBuilding(item, i);
      this.city.items.push(item);
    }
    this.group.add(mesh, crowns);
  }

  _randomizeBuilding(item, i) {
    const r = this.rand;
    const side = r() < 0.5 ? -1 : 1;
    const near = r() < 0.45;
    item.x = side * (near ? 36 + r() * 30 : 66 + r() * 110);
    item.w = 10 + r() * 16;
    item.d = 10 + r() * 16;
    const tall = r();
    item.h = near ? 14 + tall * tall * 70 : 25 + tall * tall * 150;
    item.ry = (r() - 0.5) * 0.15;
    item.color = _c.set(item.palette[(r() * item.palette.length) | 0]).clone();
    item.hasCrown = r() < 0.38;
    item.crownColor = new THREE.Color(item.neon[(r() * item.neon.length) | 0]);
    item.seed = Math.floor(r() * 8) / 8;
    const c = this.city;
    c.aScale.setXYZ(i, item.w, item.h, item.d);
    c.aSeed.setX(i, item.seed);
    c.aScale.needsUpdate = c.aSeed.needsUpdate = true;
    c.mesh.setColorAt(i, item.color);
    c.crowns.setColorAt(i, item.crownColor);
    if (c.mesh.instanceColor) c.mesh.instanceColor.needsUpdate = true;
    if (c.crowns.instanceColor) c.crowns.instanceColor.needsUpdate = true;
  }

  _writeBuilding(i, item) {
    const c = this.city;
    _e.set(0, item.ry, 0);
    _q.setFromEuler(_e);
    _p.set(item.x, 0, item.z);
    _s.set(item.w, item.h, item.d);
    c.mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
    if (item.hasCrown) {
      _p.set(item.x, item.h - 3.5, item.z);
      _s.set(item.w + 0.3, 0.6, item.d + 0.3);
    } else {
      _s.set(0, 0, 0);
    }
    c.crowns.setMatrixAt(i, _m.compose(_p, _q, _s));
  }

  // ------------------------------------------------------------- skyline
  _buildSkyline() {
    const r = mulberry(99);
    const count = 90;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.translate(0, 0.5, 0);
    const aScale = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    const aSeed = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    geo.setAttribute('aScale', aScale);
    geo.setAttribute('aSeed', aSeed);
    const mesh = new THREE.InstancedMesh(geo, this.cityMat, count);
    mesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 1.1 - Math.PI * 0.55; // arc in front of the runner
      const dist = 620 + r() * 240;
      const w = 30 + r() * 50;
      const h = 60 + Math.pow(r(), 2) * 260;
      _p.set(Math.sin(a) * dist, -1, -Math.cos(a) * dist);
      _q.setFromEuler(_e.set(0, -a + (r() - 0.5) * 0.3, 0));
      _s.set(w, h, w * (0.6 + r() * 0.6));
      mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
      aScale.setXYZ(i, _s.x, _s.y, _s.z);
      aSeed.setX(i, r());
      mesh.setColorAt(i, _c.setHSL(0.6, 0.08, 0.45 + r() * 0.2));
    }
    this.skyline = mesh;
    this.group.add(mesh);
  }

  // --------------------------------------------------------------- trees
  _buildTrees(gltf, count, targetHeight) {
    // Bake each mesh of the tree model into an instanced mesh sharing one transform list.
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const height = box.max.y - box.min.y;
    const norm = targetHeight / height;
    this.windUniforms.uTreeHeight.value = 8;

    const parts = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      g.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
      g.scale(norm, norm, norm);
      const mats = (Array.isArray(o.material) ? o.material : [o.material]).map((m) => {
        const mm = m.clone();
        mm.roughness = Math.max(0.6, mm.roughness ?? 1);
        if (mm.map) mm.alphaTest = Math.max(mm.alphaTest, 0.45);
        this._addWindSway(mm);
        return mm;
      });
      const mesh = new THREE.InstancedMesh(g, mats.length === 1 ? mats[0] : mats, count);
      // Trees sit outside the runner-centred shadow frustum, so casting would only cost triangles.
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      parts.push(mesh);
      this.group.add(mesh);
    });

    const items = [];
    for (let i = 0; i < count; i++) {
      const item = { z: -this.rand() * SPAN + RECYCLE_Z };
      this._randomizeTree(item);
      items.push(item);
    }
    return { parts, items };
  }

  _randomizeTree(item) {
    const r = this.rand;
    const side = r() < 0.5 ? -1 : 1;
    // two belts: between walkway and plaza, and beyond the plaza in front of the towers
    item.x = side * (r() < 0.55 ? 10.5 + r() * 9 : 33 + r() * 22);
    item.s = 0.75 + r() * 0.55;
    item.ry = r() * Math.PI * 2;
  }

  _addWindSway(mat) {
    const u = this.windUniforms;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;\nuniform vec3 uWindDir;\nuniform float uTreeHeight;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 wLocal = normalize((vec4(uWindDir, 0.0) * instanceMatrix).xyz + 1e-5);
            float phase = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.21;
          #else
            vec3 wLocal = uWindDir;
            float phase = 0.0;
          #endif
          float hN = clamp(position.y / uTreeHeight, 0.0, 1.0);
          float bend = hN * hN;
          float sway = (0.25 + 0.75 * uWind) * (sin(uTime * (1.3 + uWind * 1.6) + phase) * 0.5 + 0.5 * uWind)
                     + sin(uTime * 4.7 + phase * 3.0 + position.x) * 0.08 * uWind;
          transformed += wLocal * sway * bend * (0.08 + 0.55 * uWind);`,
        );
    };
    mat.customProgramCacheKey = () => 'tree-wind';
  }

  /**
   * @param dz  metres the world moved toward the camera this frame
   * @param scroll total distance travelled
   * @param env combined environment state
   */
  update(dz, scroll, env, elapsed) {
    // Ground texture scroll.
    const v = (scroll / this.groundTile) % 1;
    for (const t of this.groundTextures) t.offset.y = v;
    const vp = (scroll / 5) % 1;
    for (const t of this.plazaTextures) t.offset.y = vp;

    // City recycle.
    const c = this.city;
    for (let i = 0; i < c.items.length; i++) {
      const it = c.items[i];
      it.z += dz;
      if (it.z - it.d > RECYCLE_Z) {
        it.z -= SPAN;
        this._randomizeBuilding(it, i);
      }
      this._writeBuilding(i, it);
    }
    c.mesh.instanceMatrix.needsUpdate = true;
    c.crowns.instanceMatrix.needsUpdate = true;

    // Trees recycle.
    for (const set of this.treeSets) {
      const { parts, items } = set;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        it.z += dz;
        if (it.z > RECYCLE_Z) {
          it.z -= SPAN;
          this._randomizeTree(it);
        }
        _q.setFromEuler(_e.set(0, it.ry, 0));
        _m.compose(_p.set(it.x, 0, it.z), _q, _s.setScalar(it.s));
        for (const p of parts) p.setMatrixAt(i, _m);
      }
      for (const p of parts) p.instanceMatrix.needsUpdate = true;
    }

    // Wind sway uniforms.
    this.windUniforms.uTime.value = elapsed;
    this.windUniforms.uWind.value = env.gust;
    this.windUniforms.uWindDir.value.set(env.windDirection, 0, 0.35).normalize();

    // Night windows & neon crowns; rain darkens surfaces.
    this.cityMat.emissiveIntensity = 0.02 + env.windows * 1.15;
    this.crownMat.emissiveIntensity = 0.3 + env.neon * 3.5;
    const w = env.wetness;
    this.groundMat.color.copy(this.groundBase).multiplyScalar(1 - 0.3 * w);
    this.plazaMat.color.copy(this.plazaBase).multiplyScalar(1 - 0.4 * w);
    this.plazaMat.roughness = 1 - 0.6 * w;
    this.cityMat.roughness = 0.55 - 0.3 * w;
  }
}
