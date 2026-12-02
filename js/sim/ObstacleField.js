import { LANES, DIFFICULTY, RUN } from '../config.js';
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

/**
 * Row templates. Cells per lane: '' empty, c car, b bus, j jumpable, o hanging sign, p pit.
 * `full` rows span all lanes. `then` makes a two-row combo placed `comboGap` seconds apart.
 * Every template leaves at least one lane that can be passed by running, jumping or sliding.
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
  // 5,000 m+ : consecutive mixed sequences
  { w: 1.0, d: 0.66, cells: ['c', 'j', 'b'], then: { cells: ['o', 'c', 'c'] } },
  { w: 0.9, d: 0.72, full: 'pit', then: { full: 'beam' } },
  { w: 0.9, d: 0.78, cells: ['p', 'o', 'c'], then: { cells: ['c', 'j', 'p'] } },
  // 10,000 m+ : extreme (still always passable: every row keeps a jump/slide/empty lane)
  { w: 1.0, d: 0.86, cells: ['b', 'c', ''], then: { cells: ['', 'b', 'c'], noShuffle: true } },
  { w: 0.9, d: 0.9, full: 'beam', then: { cells: ['p', 'p', 'j'] } },
];

/**
 * Deterministic obstacle & coin field: procedural pattern generation (seeded), recycling,
 * swept collision and coin pickup. Pure logic shared by the browser and the server verifier.
 *
 * The layout is a function of the seed and distance only (rows are placed by distance, and the
 * spacing uses the speed curve as a function of distance), so it never depends on frame timing.
 * Rendering subscribes through `onSpawn / onRemove / onCoinSpawn / onCoinRemove`.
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
    this.nextId = 1;
    this.stats = {};
  }

  // ------------------------------------------------------------------ generation
  _pickTemplate(d) {
    const list = TEMPLATES.filter((t) => t.d <= d + 1e-6);
    let total = 0;
    for (const t of list) total += t.w * (t.full || t.then ? 0.6 + d : 1);
    let r = this.rng() * total;
    for (const t of list) {
      r -= t.w * (t.full || t.then ? 0.6 + d : 1);
      if (r <= 0) return t;
    }
    return list[0];
  }

  _expandCells(row) {
    const rng = this.rng;
    if (row.full === 'jump') {
      const t = JUMPABLES[(rng() * 3) | 0];
      return [t, t, t].map((x) => 'J:' + x);
    }
    if (row.full === 'pit') return ['p', 'p', 'p'];
    if (row.full === 'beam') return ['beam'];
    const cells = [...row.cells];
    if (!row.noShuffle) {
      for (let i = cells.length - 1; i > 0; i--) {
        const k = (rng() * (i + 1)) | 0;
        [cells[i], cells[k]] = [cells[k], cells[i]];
      }
    } else if (rng() < 0.5) cells.reverse();
    return cells;
  }

  _placeRow(cells, start) {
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
    if (cells.length === 1) {
      const type = typeOf(cells[0]);
      this._spawn(type, -1, start + OBSTACLE_TYPES[type].len / 2);
      maxLen = OBSTACLE_TYPES[type].len;
    } else {
      cells.forEach((cell, lane) => {
        if (!cell) return;
        const type = typeOf(cell);
        const def = OBSTACLE_TYPES[type];
        this._spawn(type, lane, start + def.len / 2);
        maxLen = Math.max(maxLen, def.len);
      });
    }
    const emptyLanes = cells.length === 3 ? cells.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0) : [];
    return { end: start + maxLen, emptyLanes };
  }

  _spawn(type, lane, dist) {
    const def = OBSTACLE_TYPES[type];
    const o = { id: this.nextId++, type, lane, x: lane < 0 ? 0 : LANES.positions[lane], dist, def, passed: false };
    this.active.push(o);
    this.stats[type] = (this.stats[type] || 0) + 1;
    this.onSpawn?.(o);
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
    while (this.nextRowDist < distance + DIFFICULTY.spawnAhead) {
      const d = difficultyAt(this.nextRowDist);
      const v = speedAt(this.nextRowDist);
      const tpl = this._pickTemplate(d);
      const rowStart = this.nextRowDist;
      const placed = this._placeRow(this._expandCells(tpl), rowStart);

      if (placed.emptyLanes.length && rng() < DIFFICULTY.coinChance) {
        const lane = placed.emptyLanes[(rng() * placed.emptyLanes.length) | 0];
        const from = Math.max(this.lastRowEnd + 4, rowStart - 26);
        if (rowStart - from > 6) this._spawnCoins(lane, from, rowStart + 4);
      }

      let end = placed.end;
      if (tpl.then) end = this._placeRow(this._expandCells(tpl.then), end + DIFFICULTY.comboGap * v).end;

      const base = DIFFICULTY.rowGapStart + (DIFFICULTY.rowGapEnd - DIFFICULTY.rowGapStart) * d;
      const gapSeconds = base * (0.85 + rng() * 0.3);
      this.lastRowEnd = end;
      this.nextRowDist = end + Math.max(DIFFICULTY.minRowGap, gapSeconds) * v;
    }
  }

  // ------------------------------------------------------------------ collision
  /**
   * Swept test of the runner against everything near it after moving `dz` this tick.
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
      const zc = distance - o.dist;
      const half = o.def.len / 2;

      if (!hit && zc + half >= -PLAYER_HALF_D - 0.1 && zc - dz - half <= PLAYER_HALF_D) {
        const def = o.def;
        const halfW = def.w / 2;
        const dx = Math.abs(px - o.x);
        if (def.kind === 'pit') {
          const inner = half - 0.45;
          if (feet < 0.05 && dx < halfW - 0.35 && zc + inner >= -0.1 && zc - dz - inner <= 0.1) hit = { kind: 'pit', o };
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
