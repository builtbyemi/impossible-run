import * as THREE from 'three';
import { OBSTACLE_DEFS } from './ObstacleModels.js';
import { createPitKit, createPitMesh } from './PitModels.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const _c = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/** One instanced mesh set + free list for an obstacle type. */
class Pool {
  constructor(name, def, capacity, materials, parent, castShadow) {
    this.name = name;
    this.def = def;
    this.capacity = capacity;
    this.free = [];
    for (let i = capacity - 1; i >= 0; i--) this.free.push(i);
    this.meshes = [];
    const add = (geo, mat, shadow) => {
      const m = new THREE.InstancedMesh(geo, mat, capacity);
      m.frustumCulled = false;
      m.castShadow = shadow;
      for (let i = 0; i < capacity; i++) {
        m.setMatrixAt(i, ZERO);
        m.setColorAt(i, _c.set('#ffffff'));
      }
      parent.add(m);
      this.meshes.push(m);
    };
    if (def.body) add(def.body(), materials.body, castShadow);
    if (def.lights) add(def.lights(), materials.lights, false);
  }

  alloc() {
    return this.free.length ? this.free.pop() : -1;
  }

  set(i, x, z, tint, flip) {
    _e.set(0, flip ? Math.PI : 0, 0);
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, 0, z), _q, _s.set(1, 1, 1));
    for (const m of this.meshes) {
      m.setMatrixAt(i, _m);
      if (m.material.vertexColors && m.instanceColor) m.setColorAt(i, _c.set(m === this.meshes[0] ? tint : '#ffffff'));
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  release(i) {
    for (const m of this.meshes) {
      m.setMatrixAt(i, ZERO);
      m.instanceMatrix.needsUpdate = true;
    }
    this.free.push(i);
  }
}

/**
 * Renderer for the simulation's obstacle field (js/sim/ObstacleField.js).
 *
 * Gameplay (layout, collisions, coins) is decided only by the deterministic simulation; this class
 * just mirrors it with pooled instanced meshes. Cosmetic choices (paint colour, which way a car
 * faces) use Math.random here because they never affect gameplay or verification.
 *
 * All obstacles live in one group translated by the distance travelled, so instance matrices only
 * change on spawn / removal.
 */
export class Obstacles {
  constructor(scene, quality) {
    this.group = new THREE.Group();
    this.group.name = 'Obstacles';
    scene.add(this.group);

    const materials = {
      body: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 }),
      lights: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    };
    this.materials = materials;
    this.pools = {};
    // capacities exceed the most obstacles that can be alive inside the spawn window
    const cap = { car: 18, bus: 8, roadblock: 12, concrete: 12, construction: 12, debris: 10, sign: 12, beam: 8, pit: 14 };
    for (const [name, def] of Object.entries(OBSTACLE_DEFS)) {
      this.pools[name] = new Pool(name, def, cap[name], materials, this.group, quality.shadows);
    }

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

    this.instances = new Map(); // obstacle id -> { pool, index }
    this.coinInstances = new Map(); // coin id -> { index, coin }
    this.field = null;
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
    const pool = this.pools[o.type];
    const index = pool.alloc();
    if (index < 0) {
      console.warn('[Obstacles] render pool exhausted for', o.type);
      return;
    }
    const def = pool.def;
    const tint = def.tints[(Math.random() * def.tints.length) | 0];
    const flip = (o.type === 'car' || o.type === 'bus') && Math.random() < 0.25;
    pool.set(index, o.x, -o.dist, tint, flip);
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

  /** Per frame: follow the (interpolated) run distance and spin the coins. */
  update(distance, elapsed) {
    this.group.position.z = distance;
    if (!this.coinInstances.size) return;
    _q.setFromEuler(_e.set(0, elapsed * 4, 0));
    for (const { index, coin } of this.coinInstances.values()) {
      _m.compose(_p.set(coin.x, coin.y + Math.sin(elapsed * 3 + coin.dist) * 0.08, -coin.dist), _q, _s.set(1, 1, 1));
      this.coinMesh.setMatrixAt(index, _m);
    }
    this.coinMesh.instanceMatrix.needsUpdate = true;
  }

  setNight(n) {
    this.coinMat.emissiveIntensity = 0.3 + 0.5 * n;
  }
}
