import * as THREE from 'three';
import { OBSTACLE_DEFS } from './ObstacleModels.js';
import { createPitKit, createPitMesh } from './PitModels.js';
import { createVehicleModels } from './VehicleModels.js';
import { vehicleOffset } from '../sim/ObstacleField.js';
import { withLampLighting } from '../rendering/lampLighting.js';
import { radialTexture } from '../rendering/textures.js';

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const ONE = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();
const _c = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const SIGN_PIVOT = 7.3; // top of the hanging sign's poles

function makeInstanced(geo, mat, capacity, parent, castShadow = false) {
  const m = new THREE.InstancedMesh(geo, mat, capacity);
  m.frustumCulled = false;
  m.castShadow = castShadow;
  for (let i = 0; i < capacity; i++) {
    m.setMatrixAt(i, ZERO);
    m.setColorAt(i, _c.set('#ffffff'));
  }
  parent.add(m);
  return m;
}

/** Pool of one static obstacle type (instanced body + lights). */
class Pool {
  constructor(name, def, capacity, materials, parent, castShadow) {
    this.name = name;
    this.def = def;
    this.free = [];
    for (let i = capacity - 1; i >= 0; i--) this.free.push(i);
    this.items = new Map(); // instance index -> obstacle
    this.meshes = [];
    this.body = def.body ? makeInstanced(def.body(), materials.body, capacity, parent, castShadow) : null;
    this.lights = def.lights ? makeInstanced(def.lights(), materials.lights, capacity, parent) : null;
    if (this.body) this.meshes.push(this.body);
    if (this.lights) this.meshes.push(this.lights);
  }

  alloc() {
    return this.free.length ? this.free.pop() : -1;
  }

  set(i, o) {
    _m.compose(_p.set(o.x, 0, -o.dist), _q.identity(), ONE);
    for (const m of this.meshes) {
      m.setMatrixAt(i, _m);
      m.instanceMatrix.needsUpdate = true;
    }
    this.items.set(i, o);
  }

  release(i) {
    for (const m of this.meshes) {
      m.setMatrixAt(i, ZERO);
      m.instanceMatrix.needsUpdate = true;
    }
    this.items.delete(i);
    this.free.push(i);
  }
}

/**
 * Pool of one oncoming-vehicle type. Every frame each live vehicle is placed with the same
 * deterministic motion the simulation uses (vehicleOffset), evaluated at the interpolated render
 * distance so it moves smoothly; plus cosmetic suspension bounce and wheels that roll with the
 * vehicle's real ground speed.
 */
class VehiclePool {
  constructor(name, model, capacity, mats, parent, shadows) {
    this.name = name;
    this.model = model;
    this.free = [];
    for (let i = capacity - 1; i >= 0; i--) this.free.push(i);
    this.items = new Map();
    this.paint = makeInstanced(model.paint, mats.paint, capacity, parent, shadows);
    this.trim = makeInstanced(model.trim, mats.trim, capacity, parent, shadows);
    this.glass = makeInstanced(model.glass, mats.glass, capacity, parent);
    this.lights = makeInstanced(model.lights, mats.vehicleLights, capacity, parent);
    this.flares = makeInstanced(flareGeometry(model), mats.flare, capacity, parent);
    this.beams = makeInstanced(beamGeometry(model), mats.beam, capacity, parent);
    this.blob = makeInstanced(blobGeometry(model), mats.blob, capacity, parent);
    this.wheels = makeInstanced(model.wheel, mats.trim, capacity * 4, parent);
    this.body = [this.paint, this.trim, this.glass, this.lights, this.flares];
    this.ground = [this.beams, this.blob];
    this.all = [...this.body, ...this.ground, this.wheels];
    this.flares.renderOrder = 3;
    this.beams.renderOrder = 2;
    this.blob.renderOrder = 1;
  }

  alloc() {
    return this.free.length ? this.free.pop() : -1;
  }

  add(i, o, tint) {
    this.paint.setColorAt(i, _c.set(tint));
    this.paint.instanceColor.needsUpdate = true;
    // cosmetic per-vehicle character (never affects gameplay)
    this.items.set(i, { o, phase: Math.random() * 100, stiff: 0.8 + Math.random() * 0.5 });
  }

  release(i) {
    for (const m of [...this.body, ...this.ground]) m.setMatrixAt(i, ZERO);
    for (let k = 0; k < 4; k++) this.wheels.setMatrixAt(i * 4 + k, ZERO);
    for (const m of this.all) m.instanceMatrix.needsUpdate = true;
    this.items.delete(i);
    this.free.push(i);
  }

  update(distance, t) {
    if (!this.items.size) return;
    const md = this.model;
    for (const [i, it] of this.items) {
      const o = it.o;
      const offset = vehicleOffset(o, distance);
      const z = -(o.at + offset);
      const moving = Math.min(1, o.k * 3);
      // suspension: small, damped-looking bounce + pitch from road texture, stronger when driving
      const f = it.stiff;
      const bob = (Math.sin(t * 13 * f + it.phase) * 0.011 + Math.sin(t * 23 * f + it.phase * 1.7) * 0.006) * (0.4 + moving);
      const pitch = Math.sin(t * 9 * f + it.phase * 0.7) * 0.006 * (0.3 + moving);
      const roll = Math.sin(t * 7 * f + it.phase * 1.3) * 0.004 * moving;
      _q.setFromEuler(_e.set(pitch, 0, roll));
      _m.compose(_p.set(o.x, bob, z), _q, ONE);
      for (const m of this.body) m.setMatrixAt(i, _m);
      _m.compose(_p.set(o.x, 0, z), _q.identity(), ONE);
      for (const m of this.ground) m.setMatrixAt(i, _m);
      // wheels roll with the vehicle's ground travel toward the runner (+z)
      _q.setFromEuler(_e.set(-offset / md.wheelRadius, 0, 0));
      for (let k = 0; k < 4; k++) {
        const w = md.wheels[k];
        _m2.compose(_p.set(o.x + w[0], w[1], z + w[2]), _q, _s);
        this.wheels.setMatrixAt(i * 4 + k, _m2);
      }
    }
    for (const m of this.all) m.instanceMatrix.needsUpdate = true;
  }
}

function flareGeometry(model) {
  const parts = model.headlights.map(([x, y, z]) => {
    const g = new THREE.PlaneGeometry(1.1, 0.75);
    g.translate(x, y, z + 0.04);
    return g;
  });
  const g = mergeSimple(parts);
  return g;
}

function beamGeometry(model) {
  // soft pool of headlight light on the road in front of the vehicle (toward the runner)
  const g = new THREE.PlaneGeometry(model.footprint[0] * 1.05, 12);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0.03, model.front + 6);
  return g;
}

function blobGeometry(model) {
  const g = new THREE.PlaneGeometry(model.footprint[0], model.footprint[1]);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0.018, 0);
  return g;
}

function mergeSimple(parts) {
  // tiny local merge (positions/normals/uvs, all PlaneGeometry)
  const out = new THREE.BufferGeometry();
  for (const key of ['position', 'normal', 'uv']) {
    const arrays = parts.map((p) => p.attributes[key].array);
    const total = arrays.reduce((n, a) => n + a.length, 0);
    const merged = new Float32Array(total);
    let off = 0;
    for (const a of arrays) {
      merged.set(a, off);
      off += a.length;
    }
    out.setAttribute(key, new THREE.BufferAttribute(merged, parts[0].attributes[key].itemSize));
  }
  const idx = [];
  let base = 0;
  for (const p of parts) {
    for (const v of p.index.array) idx.push(v + base);
    base += p.attributes.position.count;
  }
  out.setIndex(idx);
  parts.forEach((p) => p.dispose());
  return out;
}

/**
 * Renderer for the simulation's obstacle field (js/sim/ObstacleField.js).
 *
 * Gameplay (layout, vehicle motion, collisions, coins) is decided only by the deterministic
 * simulation; this class mirrors it with pooled instanced meshes. Cosmetic choices (paint colour,
 * suspension phase, light blink phase) use Math.random because they never affect gameplay.
 *
 * All obstacles live in one group translated by the distance travelled. Static obstacles' matrices
 * change only on spawn / removal; vehicles (and swaying signs) are updated every frame.
 */
export class Obstacles {
  constructor(scene, quality) {
    this.group = new THREE.Group();
    this.group.name = 'Obstacles';
    scene.add(this.group);

    const glowTex = radialTexture(128, [[0, 'rgba(255,255,255,1)'], [0.18, 'rgba(255,246,220,0.85)'], [0.45, 'rgba(255,230,190,0.22)'], [1, 'rgba(255,220,170,0)']]);
    const poolTex = radialTexture(128, [[0, 'rgba(255,240,210,0.9)'], [0.5, 'rgba(255,225,180,0.35)'], [1, 'rgba(255,210,160,0)']]);
    const blobTex = radialTexture(64, [[0, 'rgba(0,0,0,0.85)'], [0.6, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);

    const materials = {
      body: withLampLighting(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 }), { rim: true }),
      lights: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false }),
      paint: withLampLighting(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.55, envMapIntensity: 1.25 }), { rim: true }),
      trim: withLampLighting(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.4 }), { rim: true }),
      glass: withLampLighting(new THREE.MeshStandardMaterial({ vertexColors: true, color: '#22303f', roughness: 0.07, metalness: 0.9, envMapIntensity: 2.2 })),
      vehicleLights: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false }),
      flare: new THREE.MeshBasicMaterial({ map: glowTex, color: '#fff3d8', transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }),
      beam: new THREE.MeshBasicMaterial({ map: poolTex, color: '#ffe7c2', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
      blob: new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    };
    this.materials = materials;

    this.pools = {};
    // capacities exceed the most obstacles that can be alive inside the spawn window
    const cap = { roadblock: 14, concrete: 14, construction: 14, debris: 12, sign: 14, beam: 10, pit: 16 };
    for (const [name, def] of Object.entries(OBSTACLE_DEFS)) {
      this.pools[name] = new Pool(name, def, cap[name], materials, this.group, quality.shadows);
    }
    const vm = createVehicleModels();
    this.vehiclePools = {
      car: new VehiclePool('car', vm.car, 22, materials, this.group, quality.shadows),
      bus: new VehiclePool('bus', vm.bus, 10, materials, this.group, quality.shadows),
    };

    // 3D pits: individual meshes (each needs its own stencil reference), pooled
    const pitDef = OBSTACLE_DEFS.pit;
    this.pitKit = createPitKit(pitDef.w, pitDef.len);
    this.pitMeshes = [];
    this.pitFree = [];
    for (let i = 0; i < cap.pit; i++) {
      const m = createPitMesh(this.pitKit, i + 1);
      this.group.add(m);
      this.pitMeshes.push(m);
      this.pitFree.push(i);
    }
    this.pitInstances = new Map();

    this.coinCap = 96;
    const coinGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.08, 20);
    coinGeo.rotateX(Math.PI / 2);
    this.coinMat = new THREE.MeshStandardMaterial({
      color: '#ffcf3a', metalness: 0.9, roughness: 0.25, emissive: new THREE.Color('#ff9d00'), emissiveIntensity: 0.35,
    });
    this.coinMesh = new THREE.InstancedMesh(coinGeo, this.coinMat, this.coinCap);
    this.coinMesh.frustumCulled = false;
    for (let i = 0; i < this.coinCap; i++) this.coinMesh.setMatrixAt(i, ZERO);
    this.group.add(this.coinMesh);
    this.coinFree = [];
    for (let i = this.coinCap - 1; i >= 0; i--) this.coinFree.push(i);

    this.instances = new Map(); // obstacle id -> { pool, index, vehicle }
    this.coinInstances = new Map(); // coin id -> { index, coin }
    this.field = null;
    this.night = 0;
  }

  /** Mirror a (new) simulation field. Clears whatever was shown before. */
  attach(field) {
    this.clear();
    this.field = field;
    if (!field) return;
    field.onSpawn = (o) => this._spawn(o);
    field.onRemove = (o) => this._remove(o);
    field.onCoinSpawn = (c) => this._coinSpawn(c);
    field.onCoinRemove = (c) => this._coinRemove(c);
    for (const o of field.active) this._spawn(o);
    for (const c of field.coins) this._coinSpawn(c);
  }

  clear() {
    if (this.field) {
      this.field.onSpawn = this.field.onRemove = this.field.onCoinSpawn = this.field.onCoinRemove = null;
    }
    for (const { pool, index } of this.instances.values()) pool.release(index);
    this.instances.clear();
    for (const i of this.pitInstances.values()) {
      this.pitMeshes[i].visible = false;
      this.pitFree.push(i);
    }
    this.pitInstances.clear();
    for (const { index } of this.coinInstances.values()) {
      this.coinMesh.setMatrixAt(index, ZERO);
      this.coinFree.push(index);
    }
    this.coinInstances.clear();
    this.coinMesh.instanceMatrix.needsUpdate = true;
    this.group.position.z = 0;
    this.field = null;
  }

  _spawn(o) {
    const vp = this.vehiclePools[o.type];
    const pool = vp || this.pools[o.type];
    const index = pool.alloc();
    if (index < 0) {
      console.warn('[Obstacles] render pool exhausted for', o.type);
      return;
    }
    if (vp) {
      const tints = vp.model.tints;
      vp.add(index, o, tints[(Math.random() * tints.length) | 0]);
    } else {
      pool.set(index, o);
      o._blink = Math.random() * 6.28; // cosmetic blink phase
    }
    this.instances.set(o.id, { pool, index });
    if (o.type === 'pit' && this.pitFree.length) {
      const pi = this.pitFree.pop();
      const m = this.pitMeshes[pi];
      m.position.set(o.x, 0, -o.dist);
      m.rotation.y = Math.random() < 0.5 ? 0 : Math.PI; // vary the broken edge
      m.visible = true;
      this.pitInstances.set(o.id, pi);
    }
  }

  _remove(o) {
    const inst = this.instances.get(o.id);
    if (!inst) return;
    inst.pool.release(inst.index);
    this.instances.delete(o.id);
    const pi = this.pitInstances.get(o.id);
    if (pi !== undefined) {
      this.pitMeshes[pi].visible = false;
      this.pitFree.push(pi);
      this.pitInstances.delete(o.id);
    }
  }

  _coinSpawn(c) {
    const index = this.coinFree.pop();
    if (index === undefined) return;
    this.coinInstances.set(c.id, { index, coin: c });
  }

  _coinRemove(c) {
    const inst = this.coinInstances.get(c.id);
    if (!inst) return;
    this.coinMesh.setMatrixAt(inst.index, ZERO);
    this.coinMesh.instanceMatrix.needsUpdate = true;
    this.coinFree.push(inst.index);
    this.coinInstances.delete(c.id);
  }

  /**
   * Per frame: follow the (interpolated) run distance, drive the vehicles, animate warning lights
   * and signs, spin the coins.
   * @param distance        interpolated runner distance (group translation)
   * @param elapsed         animation clock (s)
   * @param vehicleDistance distance used for vehicle motion (frozen at the crash point after a crash)
   */
  update(distance, elapsed, vehicleDistance = distance) {
    this.group.position.z = distance;
    for (const vp of Object.values(this.vehiclePools)) vp.update(vehicleDistance, elapsed);
    this._animateStatic(elapsed);
    if (!this.coinInstances.size) return;
    _q.setFromEuler(_e.set(0, elapsed * 4, 0));
    for (const { index, coin } of this.coinInstances.values()) {
      _m.compose(_p.set(coin.x, coin.y + Math.sin(elapsed * 3 + coin.dist) * 0.08, -coin.dist), _q, ONE);
      this.coinMesh.setMatrixAt(index, _m);
    }
    this.coinMesh.instanceMatrix.needsUpdate = true;
  }

  _animateStatic(t) {
    const P = this.pools;
    // flashing barrier lamps (each barrier on its own phase), chasing beam lights, pulsing signs
    const flash = (pool, fn) => {
      if (!pool.lights || !pool.items.size) return;
      for (const [i, o] of pool.items) pool.lights.setColorAt(i, _c.setScalar(fn(o)));
      pool.lights.instanceColor.needsUpdate = true;
    };
    const blink = (o, hz) => (Math.sin(t * hz * 6.283 + o._blink) > 0 ? 1.35 : 0.3);
    flash(P.roadblock, (o) => blink(o, 1.6));
    flash(P.construction, (o) => blink(o, 2.2));
    flash(P.beam, (o) => 0.65 + 0.6 * Math.max(0, Math.sin(t * 7 + o._blink)));
    flash(P.sign, (o) => 0.85 + 0.35 * Math.sin(t * 4 + o._blink));
    flash(P.pit, (o) => 0.6 + 0.5 * Math.max(0, Math.sin(t * 5 + o._blink)));

    // hanging signs swing gently from their gantry (±1°, lateral: the hitbox is unaffected)
    const sign = P.sign;
    if (sign.items.size) {
      for (const [i, o] of sign.items) {
        const a = Math.sin(t * 1.7 + o._blink) * 0.017;
        _m.makeTranslation(o.x, SIGN_PIVOT, -o.dist);
        _m2.makeRotationZ(a);
        _m.multiply(_m2);
        _m2.makeTranslation(0, -SIGN_PIVOT, 0);
        _m.multiply(_m2);
        for (const m of sign.meshes) m.setMatrixAt(i, _m);
      }
      for (const m of sign.meshes) m.instanceMatrix.needsUpdate = true;
    }
  }

  /** 0 = day, 1 = night: headlights and warning lights stand out more in the dark. */
  setNight(n) {
    this.night = n;
    this.coinMat.emissiveIntensity = 0.3 + 0.5 * n;
    const m = this.materials;
    m.lights.color.setScalar(1 + 0.6 * n);
    m.vehicleLights.color.setScalar(1 + 1.1 * n); // > 1 at night: headlights bloom (high tier)
    m.flare.opacity = 0.2 + 0.75 * n;
    m.beam.opacity = 0.62 * n;
    m.blob.opacity = 0.6 - 0.25 * n;
  }
}
