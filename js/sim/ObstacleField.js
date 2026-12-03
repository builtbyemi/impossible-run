import { LANES, DIFFICULTY, RUN, VEHICLES } from '../config.js';
import { OBSTACLE_TYPES } from './obstacleTypes.js';

const PLAYER_HALF_W = 0.3;
const PLAYER_HALF_D = 0.3;
const JUMPABLES = ['roadblock', 'concrete', 'construction', 'debris'];
const MAX_COINS = 90;

/** Piecewise-linear lookup in a sorted [[x, y], ...] table (pure arithmetic: deterministic). */
function curve(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return points[points.length - 1][1];
}

/** Target run speed at a given distance (m/s). Keeps rising past the table, up to RUN.maxSpeed. */
export function speedAt(distance) {
  const pts = RUN.speedCurve;
  const last = pts[pts.length - 1];
  if (distance <= last[0]) return curve(pts, distance);
  return Math.min(RUN.maxSpeed, last[1] + ((distance - last[0]) / 1000) * RUN.speedPerKmAfter);
}

/** Pattern difficulty 0..1 from distance travelled. */
export function difficultyAt(distance) {
  return Math.min(1, curve(DIFFICULTY.curve, distance));
}

/** Seconds of running between obstacle rows (before the ±15% variation and the safety floor). */
export function rowGapAt(distance) {
  return curve(DIFFICULTY.rowGapCurve, distance);
}

/** Seconds between the rows of a multi-row sequence. */
export function comboGapAt(distance) {
  return Math.max(DIFFICULTY.minComboGap, curve(DIFFICULTY.comboGapCurve, distance));
}

/** Extra seconds of breathing room after a multi-row sequence. */
export function recoveryAt(distance) {
  return curve(DIFFICULTY.recoveryCurve, distance);
}

/** Index into DIFFICULTY.stages for a distance (HUD announcements only). */
export function stageAt(distance) {
  const s = DIFFICULTY.stages;
  let i = 0;
  while (i + 1 < s.length && distance >= s[i + 1].from) i++;
  return i;
}

/**
 * Oncoming-vehicle motion: how far ahead of its meeting point `o.at` a vehicle is when the runner
 * has travelled `distance`. Pure arithmetic (deterministic in browser and server replay).
 *
 *   D = o.at - distance  (distance still to run until the meeting point)
 *   D > 0 : offset = kD·A / (A + kD)   -> 0 at the meeting point, never more than A ahead
 *   D <= 0: offset = kD (negative)      -> keeps driving past the runner, behind the camera
 *
 * At the meeting point the vehicle is exactly where a parked one would be, so the moment the
 * runner must have left that lane is unchanged; the vehicle approaches (1 + k·…) times faster and
 * so is seen from farther away. A <= the free road in front of it, so it never drives into the next
 * row of obstacles.
 */
export function vehicleOffset(o, distance) {
  const D = o.at - distance;
  if (!o.k) return 0;
  if (D <= 0) return o.k * D;
  const kD = o.k * D;
  return (kD * o.A) / (o.A + kD);
}

// ------------------------------------------------------------------ row templates
// Cells per lane: '' empty, c car, b bus, j jumpable, o hanging sign, p pit.
// { full } rows span all lanes. Multi-row templates place their rows comboGapAt() seconds apart.
// `seq` templates keep their designed lane order (optionally mirrored) instead of shuffling each
// row, which is how slaloms / staircases are expressed.
// Rule: every row keeps at least one lane that can be passed by running, jumping or sliding, and
// consecutive rows are >= minComboGap s apart (> the 0.32 s needed for a two-lane switch).
const R = (...cells) => ({ cells });
const F = (full) => ({ full });
const T = (w, d, rows, seq = false) => ({ w, d, rows, seq, complex: rows.length > 1 || !!rows[0].full });

const TEMPLATES = [
  // EARLY: single, readable hazards
  T(2.2, 0.0, [R('c', '', '')]),
  T(2.2, 0.0, [R('j', '', '')]),
  T(1.8, 0.0, [R('o', '', '')]),
  T(2.4, 0.04, [R('c', 'c', '')]),
  T(1.4, 0.08, [R('b', '', '')]),
  T(1.3, 0.1, [R('p', '', '')]),
  T(1.2, 0.12, [F('jump')]),
  T(1.2, 0.14, [F('beam')]),
  T(1.2, 0.18, [R('c', '', 'c'), R('', 'c', '')], true), // weave out of the centre
  T(1.0, 0.22, [R('j', 'c', ''), R('', 'o', 'c')]),
  // INTERMEDIATE: mixed actions, alternating lanes
  T(1.5, 0.25, [R('c', 'j', 'o')]),
  T(1.4, 0.28, [R('b', 'c', '')]),
  T(1.0, 0.3, [R('p', 'p', 'c')]),
  T(1.0, 0.32, [R('c', 'j', 'c')]),
  T(1.1, 0.33, [R('c', 'c', ''), R('', 'c', 'c'), R('c', 'c', '')], true), // slalom
  T(1.0, 0.35, [R('c', 'o', 'c')]),
  T(0.8, 0.38, [F('pit')]),
  T(1.0, 0.42, [F('beam'), F('jump')]),
  T(1.0, 0.45, [R('c', 'c', ''), R('', 'c', 'c')], true),
  // ADVANCED: sequences that demand a plan
  T(0.9, 0.5, [R('o', 'o', 'b'), R('j', 'p', 'j')]),
  T(0.9, 0.55, [F('jump'), F('beam')]),
  T(1.0, 0.58, [R('b', '', 'b'), R('c', 'j', 'c'), R('o', 'c', 'o')], true), // centre gauntlet
  T(1.0, 0.62, [R('c', 'j', 'b'), R('o', 'c', 'c')]),
  T(0.8, 0.66, [F('jump'), F('beam'), F('jump')]),
  T(0.9, 0.7, [F('pit'), F('beam')]),
  T(0.9, 0.74, [R('p', 'o', 'c'), R('c', 'j', 'p')]),
  // EXTREME: fast multi-lane switches and mixed-action staircases (still always passable)
  T(1.0, 0.8, [R('b', 'c', ''), R('', 'c', 'b'), R('b', 'c', '')], true), // two-lane slalom
  T(1.0, 0.84, [R('b', 'c', ''), R('', 'b', 'c')], true),
  T(0.9, 0.88, [F('beam'), R('p', 'p', 'j')]),
  T(0.9, 0.92, [R('c', 'o', 'j'), R('j', 'c', 'o'), R('o', 'j', 'c')], true), // staircase
  T(0.8, 0.96, [R('c', 'c', ''), F('beam'), R('', 'c', 'c'), F('jump')], true),
];

/**
 * Deterministic obstacle & coin field: procedural pattern generation (seeded), recycling,
 * swept collision and coin pickup. Pure logic shared by the browser and the server verifier.
 *
 * The layout is a function of the seed and distance only (rows are placed by distance, and the
 * spacing uses the speed curve as a function of distance), so it never depends on frame timing.
 * Every obstacle has `at` (its meeting point); static obstacles have dist === at, vehicles move
 * (see vehicleOffset). Rendering subscribes through `onSpawn / onRemove / onCoinSpawn / onCoinRemove`.
 */
export class ObstacleField {
  constructor(rng) {
    this.rng = rng;
    this.onSpawn = null;
    this.onRemove = null;
    this.onCoinSpawn = null;
    this.onCoinRemove = null;
    this.reset(rng);
  }

  reset(rng = this.rng) {
    if (this.active && this.onRemove) for (const o of this.active) this.onRemove(o);
    if (this.coins && this.onCoinRemove) for (const c of this.coins) this.onCoinRemove(c, false);
    this.rng = rng;
    this.active = [];
    this.coins = [];
    this.nextRowDist = DIFFICULTY.firstObstacleDistance;
    this.lastRowEnd = 0;
    this.laneReach = [0, 0, 0]; // farthest point an earlier vehicle can occupy, per lane
    this.nextId = 1;
    this.stats = {};
    this._distance = 0;
  }

  // ------------------------------------------------------------------ generation
  _pickTemplate(d, at) {
    // past 15 km the mix keeps shifting toward the hardest templates (difficulty never plateaus)
    const late = Math.max(0, Math.min(1, (at - 15000) / 25000));
    const list = TEMPLATES.filter((t) => t.d <= d + 1e-6);
    const weight = (t) => t.w * (t.complex ? 0.6 + d : 1) * (1 + late * t.d * 2);
    let total = 0;
    for (const t of list) total += weight(t);
    let r = this.rng() * total;
    for (const t of list) {
      r -= weight(t);
      if (r <= 0) return t;
    }
    return list[0];
  }

  _expandCells(row, mirror) {
    const rng = this.rng;
    if (row.full === 'jump') {
      const t = JUMPABLES[(rng() * 3) | 0];
      return [t, t, t].map((x) => 'J:' + x);
    }
    if (row.full === 'pit') return ['p', 'p', 'p'];
    if (row.full === 'beam') return ['beam'];
    const cells = [...row.cells];
    if (mirror === undefined) {
      for (let i = cells.length - 1; i > 0; i--) {
        const k = (rng() * (i + 1)) | 0;
        [cells[i], cells[k]] = [cells[k], cells[i]];
      }
    } else if (mirror) cells.reverse();
    return cells;
  }

  _placeRow(cells, start, d) {
    const rng = this.rng;
    const typeOf = (cell) => {
      if (cell === 'c') return 'car';
      if (cell === 'b') return 'bus';
      if (cell === 'o') return 'sign';
      if (cell === 'p') return 'pit';
      if (cell === 'j') return JUMPABLES[(rng() * JUMPABLES.length) | 0];
      if (cell.startsWith('J:')) return cell.slice(2);
      return cell;
    };
    // safety net: a row may never be made only of dodge-only obstacles
    if (cells.length === 3 && cells.every((c) => c === 'c' || c === 'b')) cells[(rng() * 3) | 0] = '';

    let maxLen = 0;
    const vehicles = [];
    if (cells.length === 1) {
      const type = typeOf(cells[0]);
      this._spawn(type, -1, start + OBSTACLE_TYPES[type].len / 2);
      maxLen = OBSTACLE_TYPES[type].len;
    } else {
      cells.forEach((cell, lane) => {
        if (!cell) return;
        const type = typeOf(cell);
        const def = OBSTACLE_TYPES[type];
        const o = this._spawn(type, lane, start + def.len / 2);
        if (type === 'car' || type === 'bus') {
          const [lo, hi] = type === 'car' ? VEHICLES.carSpeed : VEHICLES.busSpeed;
          o.kBase = lo + (hi - lo) * d + (rng() - 0.5) * VEHICLES.jitter;
          vehicles.push(o);
        }
        maxLen = Math.max(maxLen, def.len);
      });
    }
    const emptyLanes = cells.length === 3 ? cells.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0) : [];
    return { end: start + maxLen, emptyLanes, vehicles };
  }

  /** Give a row's vehicles their motion now that the next obstacle row's start is known. */
  _finishVehicles(vehicles, nextStart) {
    for (const o of vehicles) {
      const front = o.at + o.def.len / 2;
      const A = Math.max(0, Math.min(VEHICLES.maxAdvance, nextStart - front - VEHICLES.margin));
      o.A = A;
      o.k = Math.max(0, Math.min(o.kBase, A / VEHICLES.rampLength));
      o.dist = o.at + vehicleOffset(o, this._distance);
      this.laneReach[o.lane] = Math.max(this.laneReach[o.lane], front + A);
    }
  }

  _spawn(type, lane, dist) {
    const def = OBSTACLE_TYPES[type];
    const o = { id: this.nextId++, type, lane, x: lane < 0 ? 0 : LANES.positions[lane], at: dist, dist, def, passed: false, k: 0, A: 0 };
    this.active.push(o);
    this.stats[type] = (this.stats[type] || 0) + 1;
    this.onSpawn?.(o);
    return o;
  }

  _spawnCoins(lane, from, to) {
    for (let z = from; z <= to; z += 2.6) {
      if (this.coins.length >= MAX_COINS) return;
      const c = { id: this.nextId++, x: LANES.positions[lane], dist: z, y: 1.0 };
      this.coins.push(c);
      this.onCoinSpawn?.(c);
    }
  }

  spawnAhead(distance) {
    const rng = this.rng;
    this._distance = distance;
    while (this.nextRowDist < distance + DIFFICULTY.spawnAhead) {
      const at = this.nextRowDist;
      const d = difficultyAt(at);
      const v = speedAt(at);
      const tpl = this._pickTemplate(d, at);
      const mirror = tpl.seq ? rng() < 0.5 : undefined;

      let start = at;
      let end = at;
      let pending = [];
      tpl.rows.forEach((row, i) => {
        if (i > 0) {
          start = end + comboGapAt(at) * v;
          this._finishVehicles(pending, start);
        }
        const placed = this._placeRow(this._expandCells(row, mirror), start, d);
        if (i === 0 && placed.emptyLanes.length && rng() < DIFFICULTY.coinChance) {
          const lane = placed.emptyLanes[(rng() * placed.emptyLanes.length) | 0];
          const from = Math.max(this.lastRowEnd + 4, this.laneReach[lane] + 3, start - 26);
          if (start - from > 6) this._spawnCoins(lane, from, start + 4);
        }
        end = placed.end;
        pending = placed.vehicles;
      });

      let gapSeconds = rowGapAt(at) * (0.85 + rng() * 0.3);
      if (tpl.rows.length > 1) gapSeconds += recoveryAt(at);
      this.lastRowEnd = end;
      this.nextRowDist = end + Math.max(DIFFICULTY.minRowGap, gapSeconds) * v;
      this._finishVehicles(pending, this.nextRowDist);
    }
  }

  // ------------------------------------------------------------------ collision
  /**
   * Swept test of the runner against everything near it after moving `dz` this tick.
   * Vehicles are moved first; the sweep covers the RELATIVE motion (runner + vehicle) during the
   * tick, so nothing can be tunnelled through even at the highest closing speeds.
   * @returns {{ hit: {kind, o}|null, coins: number, nearMiss: number }}
   */
  collide(distance, dz, c) {
    const px = c.x;
    const feet = c.y;
    const top = c.hitTop;
    let hit = null;
    let nearMiss = 0;

    for (let k = this.active.length - 1; k >= 0; k--) {
      const o = this.active[k];
      let zcPrev;
      if (o.k) {
        const before = o.dist;
        o.dist = o.at + vehicleOffset(o, distance);
        zcPrev = distance - dz - before;
      }
      const zc = distance - o.dist;
      if (zcPrev === undefined) zcPrev = zc - dz;
      const half = o.def.len / 2;

      if (!hit && zc + half >= -PLAYER_HALF_D - 0.1 && zcPrev - half <= PLAYER_HALF_D) {
        const def = o.def;
        const halfW = def.w / 2;
        const dx = Math.abs(px - o.x);
        if (def.kind === 'pit') {
          const inner = half - 0.45;
          if (feet < 0.05 && dx < halfW - 0.35 && zc + inner >= -0.1 && zcPrev - inner <= 0.1) hit = { kind: 'pit', o };
        } else if (dx < halfW + PLAYER_HALF_W - 0.08) {
          if (feet < def.yMax - 0.06 && top > def.yMin + 0.06) hit = { kind: 'wall', o };
        }
      }

      if (!o.passed && zc - half > PLAYER_HALF_D) {
        o.passed = true;
        const ax = Math.abs(px - o.x);
        if (o.def.kind === 'dodge' && ax < 2.7 && ax > 1.3) nearMiss++;
      }

      if (zc - half > 14) {
        this.active.splice(k, 1);
        this.onRemove?.(o);
      }
    }

    let coins = 0;
    for (let k = this.coins.length - 1; k >= 0; k--) {
      const cn = this.coins[k];
      const zc = distance - cn.dist;
      if (Math.abs(zc) < 0.8 + dz && Math.abs(px - cn.x) < 0.8 && cn.y > feet - 0.3 && cn.y < top + 0.4) {
        coins++;
        this.coins.splice(k, 1);
        this.onCoinRemove?.(cn, true);
      } else if (zc > 14) {
        this.coins.splice(k, 1);
        this.onCoinRemove?.(cn, false);
      }
    }
    return { hit, coins, nearMiss };
  }
}
