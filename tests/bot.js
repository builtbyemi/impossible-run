/**
 * Simple autopilot used by the tests: reads the obstacle field and decides an action.
 * It is NOT part of the game; it exists to produce realistic input logs for verification tests.
 * `jitter` adds human-like timing variation (seconds).
 */
export function botDecide(sim, rand = Math.random, jitter = 0, preferActions = false) {
  const c = sim.controller;
  const dist = sim.distance;
  const v = Math.max(sim.speed, 5);
  const need = [null, null, null];
  for (const o of sim.field.active) {
    // oncoming vehicles are judged by their meeting point (what a player reads from closing speed)
    const at = o.at ?? o.dist;
    const a = at - o.def.len / 2 - dist;
    const back = Math.max(at, o.dist) + o.def.len / 2 - dist;
    if (back < -0.5 || a > v * 1.6) continue;
    const lanes = o.def.full || o.lane < 0 ? [0, 1, 2] : [o.lane];
    for (const l of lanes) if (!need[l] || a < need[l].a) need[l] = { kind: o.def.kind, a, back };
  }
  const cost = (l) => {
    const n = need[l];
    if (!n) return 0;
    if (n.kind === 'dodge') return n.a < 1 ? 1000 : 100 - Math.min(n.a, 60) * 0.5;
    return preferActions ? 0 : 5;
  };
  let best = c.lane;
  let bestCost = cost(c.lane);
  for (const l of [0, 1, 2]) {
    const k = cost(l) + Math.abs(l - c.lane) * 1.5;
    if (k < bestCost - 0.01) {
      best = l;
      bestCost = k;
    }
  }
  if (best !== c.lane) {
    const step = c.lane + Math.sign(best - c.lane);
    const n = need[step];
    // never cut across a lane whose vehicle is about to arrive
    // (or across a jump/slide obstacle so close there is no time to react to it mid-switch)
    const blocked = n && n.back > -0.5 && (n.kind === 'dodge' ? n.a < Math.max(2, v * 0.45) : n.a < v * 0.3 && n.a > -0.5);
    if (!blocked) return best < c.lane ? 'left' : 'right';
  }
  const cur = need[Math.round((c.x + 2.4) / 2.4)];
  const j = jitter ? (rand() - 0.5) * jitter * v : 0;
  if (cur) {
    if (cur.kind === 'jump' && cur.a < v * 0.2 + j && cur.a > -0.3 && c.grounded) return 'up';
    if (cur.kind === 'pit' && cur.a < v * 0.09 + 0.5 + j * 0.3 && cur.a > -1 && c.grounded) return 'up';
    if (cur.kind === 'slide' && cur.a < v * 0.3 + j && !c.sliding && c.grounded) return 'down';
  }
  return null;
}
