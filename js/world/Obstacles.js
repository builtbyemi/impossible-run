import * as THREE from 'three';
import { LANES, DIFFICULTY, RUN } from '../config.js';
import { OBSTACLE_DEFS, pitTexture } from './ObstacleModels.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const _c = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

const PLAYER_HALF_W = 0.3;
const PLAYER_HALF_D = 0.3;
const JUMPABLES = ['roadblock', 'concrete', 'construction', 'debris'];

/** Expected run speed at a given distance (same curve Game uses). */
export function speedAt(distance) {
  return RUN.startSpeed + (RUN.maxSpeed - RUN.startSpeed) * (1 - Math.exp(-distance / RUN.speedRampDistance));
}

/** Difficulty 0..1 from distance travelled. */
export function difficultyAt(distance) {
  return 1 - Math.exp(-distance / DIFFICULTY.rampDistance);
}

/**
 * Row templates. Cells per lane: '' empty, c car, b bus, j jumpable, o hanging sign, p pit.
 * `full` rows span all lanes. `then` makes a two-row combo placed `comboGap` seconds apart.
 * Every template leaves at least one lane that can be passed by running, jumping or sliding —
 * a row made only of dodge-only obstacles (cars / buses) is never produced (validated below).
 */
const TEMPLATES = [
  { w: 2.2, d: 0.0, cells: ['c', '', ''] },
  { w: 2.2, d: 0.0, cells: ['j', '', ''] },
  { w: 1.8, d: 0.0, cells: ['o', '', ''] },
  { w: 2.4, d: 0.04, cells: ['c', 'c', ''] },
  { w: 1.4, d: 0.08, cells: ['b', '', ''] },
  { w: 1.3, d: 0.1, cells: ['p', '', ''] },
  { w: 1.2, d: 0.12, full: 'jump' },
  { w: 1.2, d: 0.14, full: 'beam' },
  { w: 1.5, d: 0.25, cells: ['c', 'j', 'o'] },
  { w: 1.4, d: 0.28, cells: ['b', 'c', ''] },
  { w: 1.0, d: 0.3, cells: ['p', 'p', 'c'] },
  { w: 1.0, d: 0.32, cells: ['c', 'j', 'c'] },
  { w: 1.0, d: 0.35, cells: ['c', 'o', 'c'] },
  { w: 0.8, d: 0.38, full: 'pit' },
  { w: 1.0, d: 0.42, full: 'beam', then: { full: 'jump' } },
  { w: 1.0, d: 0.45, cells: ['c', 'c', ''], then: { cells: ['', 'c', 'c'], noShuffle: true } },
  { w: 0.9, d: 0.5, cells: ['o', 'o', 'b'], then: { cells: ['j', 'p', 'j'] } },
  { w: 0.9, d: 0.55, full: 'jump', then: { full: 'beam' } },
];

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
    if (name === 'pit') {
      const g = new THREE.PlaneGeometry(def.w, def.len);
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0.02, 0);
      add(g, materials.pit, false);
    }
    if (def.lights) add(def.lights(), materials.lights, false);
  }

  alloc() {
    return this.free.length ? this.free.pop() : -1;
  }

  set(i, x, z, tint, flip) {
    _e.set(0, flip ? Math.PI : 0, 0);
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, 0, z), _q, _s.set(1, 1, 1));
    _c.set(tint);
    for (const m of this.meshes) {
      m.setMatrixAt(i, _m);
      if (m.material.vertexColors && m.instanceColor) m.setColorAt(i, m === this.meshes[0] ? _c : _c.set('#ffffff'));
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
 * Procedural obstacle + coin spawner with pooling, fair pattern generation and swept collision.
 *
 * Coordinates: every obstacle stores `dist`, its centre measured along the track from the run's
 * start. All obstacles live in one group translated by the distance travelled, so moving
 * thousands of metres costs a single group transform; instance matrices only change on
 * spawn / recycle. The runner sits at z = 0, an obstacle's z relative to the runner is
 * `distance - dist` (positive = behind).
 */
export class Obstacles {
  constructor(scene, quality) {
    this.group = new THREE.Group();
    this.group.name = 'Obstacles';
    scene.add(this.group);

    const materials = {
      body: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 }),
      lights: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      pit: new THREE.MeshBasicMaterial({ map: pitTexture(), polygonOffset: true, polygonOffsetFactor: -2 }),
    };
    this.materials = materials;
    const shadows = quality.shadows;
    this.pools = {};
    const cap = { car: 14, bus: 6, roadblock: 10, concrete: 10, construction: 10, debris: 8, sign: 10, beam: 6, pit: 12 };
    for (const [name, def] of Object.entries(OBSTACLE_DEFS)) {
      this.pools[name] = new Pool(name, def, cap[name], materials, this.group, shadows);
    }

    // Coins: one instanced mesh, spun every frame.
    this.coinCap = 90;
    const coinGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.08, 20);
    coinGeo.rotateX(Math.PI / 2);
    this.coinMat = new THREE.MeshStandardMaterial({
      color: '#ffcf3a', metalness: 0.9, roughness: 0.25, emissive: new THREE.Color('#ff9d00'), emissiveIntensity: 0.35,
    });
    this.coinMesh = new THREE.InstancedMesh(coinGeo, this.coinMat, this.coinCap);
    this.coinMesh.frustumCulled = false;
    for (let i = 0; i < this.coinCap; i++) this.coinMesh.setMatrixAt(i, ZERO);
    this.group.add(this.coinMesh);

    this.reset();
  }

  reset() {
    for (const o of this.active || []) this.pools[o.type].release(o.index);
    this.active = [];
    for (let i = 0; i < this.coinCap; i++) this.coinMesh.setMatrixAt(i, ZERO);
    this.coinMesh.instanceMatrix.needsUpdate = true;
    this.coins = [];
    this.coinFree = [];
    for (let i = this.coinCap - 1; i >= 0; i--) this.coinFree.push(i);
    this.nextRowDist = DIFFICULTY.firstObstacleDistance;
    this.lastRowEnd = 0;
    this.lastSafeLane = 1;
    this.spawnedCount = 0;
    this.stats = {}; // spawn counts per type (verification)
    this.group.position.z = 0;
  }

  // ------------------------------------------------------------------ spawning
  _pickTemplate(d) {
    const list = TEMPLATES.filter((t) => t.d <= d + 1e-6);
    let total = 0;
    for (const t of list) total += t.w * (t.full || t.then ? 0.6 + d : 1);
    let r = Math.random() * total;
    for (const t of list) {
      r -= t.w * (t.full || t.then ? 0.6 + d : 1);
      if (r <= 0) return t;
    }
    return list[0];
  }

  _expandCells(row) {
    if (row.full === 'jump') {
      const t = JUMPABLES[(Math.random() * 3) | 0]; // same barrier across the road reads clearly
      return [t, t, t].map((x) => 'J:' + x);
    }
    if (row.full === 'pit') return ['p', 'p', 'p'];
    if (row.full === 'beam') return ['beam'];
    const cells = [...row.cells];
    if (!row.noShuffle) {
      for (let i = cells.length - 1; i > 0; i--) {
        const k = (Math.random() * (i + 1)) | 0;
        [cells[i], cells[k]] = [cells[k], cells[i]];
      }
    } else if (Math.random() < 0.5) cells.reverse();
    return cells;
  }

  /** Places one row whose nearest edge is at `start`; returns the far edge. */
  _placeRow(cells, start) {
    const typeOf = (cell) => {
      if (cell === 'c') return 'car';
      if (cell === 'b') return 'bus';
      if (cell === 'o') return 'sign';
      if (cell === 'p') return 'pit';
      if (cell === 'j') return JUMPABLES[(Math.random() * JUMPABLES.length) | 0];
      if (cell.startsWith?.('J:')) return cell.slice(2);
      return cell;
    };
    // validation: at least one lane must be passable without a lane change into a wall
    if (cells.length === 3 && cells.every((c) => c === 'c' || c === 'b')) cells[(Math.random() * 3) | 0] = '';

    let maxLen = 0;
    const safe = [];
    if (cells.length === 1) {
      const type = typeOf(cells[0]);
      this._spawn(type, -1, start + OBSTACLE_DEFS[type].len / 2);
      maxLen = OBSTACLE_DEFS[type].len;
      safe.push(0, 1, 2);
    } else {
      cells.forEach((cell, lane) => {
        if (!cell) {
          safe.push(lane);
          return;
        }
        const type = typeOf(cell);
        const def = OBSTACLE_DEFS[type];
        this._spawn(type, lane, start + def.len / 2);
        maxLen = Math.max(maxLen, def.len);
        if (def.kind !== 'dodge') safe.push(lane);
      });
    }
    return { end: start + maxLen, emptyLanes: cells.length === 3 ? cells.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0) : [], safe };
  }

  _spawn(type, lane, dist) {
    const pool = this.pools[type];
    const index = pool.alloc();
    if (index < 0) return; // pool exhausted: skip rather than allocate (never happens with the caps above)
    const def = pool.def;
    const x = lane < 0 ? 0 : LANES.positions[lane];
    const tint = def.tints[(Math.random() * def.tints.length) | 0];
    // parked cars mostly face away; a few face the runner
    const flip = (type === 'car' || type === 'bus') && Math.random() < 0.25;
    pool.set(index, x, -dist, tint, flip);
    this.active.push({ type, lane, x, dist, def, index, passed: false });
    this.stats[type] = (this.stats[type] || 0) + 1;
  }

  _spawnCoins(lane, from, to) {
    const spacing = 2.6;
    for (let z = from; z <= to; z += spacing) {
      const i = this.coinFree.pop();
      if (i === undefined) return;
      this.coins.push({ i, x: LANES.positions[lane], dist: z, y: 1.0 });
    }
  }

  _spawnAhead(distance) {
    while (this.nextRowDist < distance + DIFFICULTY.spawnAhead) {
      const d = difficultyAt(this.nextRowDist);
      const v = speedAt(this.nextRowDist);
      const tpl = this._pickTemplate(d);
      const rowStart = this.nextRowDist;

      const cells = this._expandCells(tpl);
      const placed = this._placeRow(cells, rowStart);

      // coin trail leading into an open lane of this row (guides the player to safety)
      if (placed.emptyLanes.length && Math.random() < DIFFICULTY.coinChance) {
        const lane = placed.emptyLanes[(Math.random() * placed.emptyLanes.length) | 0];
        const from = Math.max(this.lastRowEnd + 4, rowStart - 26);
        if (rowStart - from > 6) this._spawnCoins(lane, from, rowStart + 4);
      }

      let end = placed.end;
      if (tpl.then) {
        const gap = DIFFICULTY.comboGap * v;
        const second = this._placeRow(this._expandCells(tpl.then), end + gap);
        end = second.end;
      }

      const gapSeconds = THREE.MathUtils.lerp(DIFFICULTY.rowGapStart, DIFFICULTY.rowGapEnd, d) * (0.85 + Math.random() * 0.3);
      const gap = Math.max(DIFFICULTY.minRowGap, gapSeconds) * v;
      this.lastRowEnd = end;
      this.nextRowDist = end + gap;
      this.spawnedCount++;
    }
  }

  // ------------------------------------------------------------------ update
  /**
   * @returns {{ hit: object|null, coins: number, nearMiss: number }}
   */
  update(dt, distance, dz, controller, elapsed, collide = true) {
    this._spawnAhead(distance);
    this.group.position.z = distance;

    const px = controller.x;
    const feet = controller.y;
    const top = controller.hitTop;
    let hit = null;
    let nearMiss = 0;

    for (let k = this.active.length - 1; k >= 0; k--) {
      const o = this.active[k];
      const zc = distance - o.dist; // obstacle centre relative to the runner (+ = behind)
      const half = o.def.len / 2;

      if (collide && !hit && zc + half >= -PLAYER_HALF_D - 0.1 && zc - dz - half <= PLAYER_HALF_D) {
        const def = o.def;
        const halfW = def.full ? def.w / 2 : def.w / 2;
        const dx = Math.abs(px - o.x);
        if (def.kind === 'pit') {
          // fall only if the runner is grounded and mostly over the hole (forgiving edges)
          const inner = half - 0.45;
          if (feet < 0.05 && dx < halfW - 0.35 && zc + inner >= -0.1 && zc - dz - inner <= 0.1) hit = { kind: 'pit', o };
        } else if (dx < halfW + PLAYER_HALF_W - 0.08) {
          const tol = 0.06;
          if (feet < def.yMax - tol && top > def.yMin + tol) hit = { kind: 'wall', o };
        }
      }

      // near miss: a car/bus passing in the adjacent lane right next to the runner
      if (!o.passed && zc - half > PLAYER_HALF_D) {
        o.passed = true;
        if (o.def.kind === 'dodge' && Math.abs(px - o.x) < 2.7 && Math.abs(px - o.x) > 1.3) nearMiss++;
      }

      if (zc - half > 14) {
        this.pools[o.type].release(o.index);
        this.active.splice(k, 1);
      }
    }

    // coins: spin, collect, recycle
    let collected = 0;
    const spin = elapsed * 4;
    _q.setFromEuler(_e.set(0, spin, 0));
    for (let k = this.coins.length - 1; k >= 0; k--) {
      const c = this.coins[k];
      const zc = distance - c.dist;
      if (collide && Math.abs(zc) < 0.8 + dz && Math.abs(px - c.x) < 0.8 && c.y > feet - 0.3 && c.y < top + 0.4) {
        collected++;
        this.coinMesh.setMatrixAt(c.i, ZERO);
        this.coinFree.push(c.i);
        this.coins.splice(k, 1);
        continue;
      }
      if (zc > 14) {
        this.coinMesh.setMatrixAt(c.i, ZERO);
        this.coinFree.push(c.i);
        this.coins.splice(k, 1);
        continue;
      }
      _m.compose(_p.set(c.x, c.y + Math.sin(elapsed * 3 + c.dist) * 0.08, -c.dist), _q, _s.set(1, 1, 1));
      this.coinMesh.setMatrixAt(c.i, _m);
    }
    this.coinMesh.instanceMatrix.needsUpdate = true;

    return { hit, coins: collected, nearMiss };
  }

  /** Lights glow more at night so obstacles stay readable in the dark. */
  setNight(n) {
    this.coinMat.emissiveIntensity = 0.3 + 0.5 * n;
  }
}
