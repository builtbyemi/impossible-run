/**
 * Server-side run verification.
 *
 * 1. Structural validation of the submission (types, sizes, ordering, simulation version).
 * 2. Deterministic replay: the run is re-simulated from the SERVER's seed and the submitted input
 *    log with exactly the same code the browser uses (js/sim/RunSim.js). The score, distance,
 *    coins and end tick come from this replay; the browser's claimed numbers are only compared.
 * 3. Plausibility heuristics that a replay cannot catch on its own (bots / tool-assisted input):
 *    wall-clock vs simulated time, input rate, reaction-time statistics, sudden skill jumps.
 *
 * Outcome: 'rejected' (replay or hard checks failed), 'flagged' (replay matched but something
 * looks non-human or unusual — needs admin review), or 'verified'.
 * "verified" means: the score is exactly reproducible from the server seed and the recorded
 * inputs under the real game rules, and nothing suspicious was detected. It does NOT prove a
 * human produced the inputs.
 */
import { RunSim, CODE_ACTIONS } from '../../js/sim/RunSim.js';
import { SIM_VERSION, TICK_RATE } from '../../js/sim/determinism.js';
import { CHALLENGE } from '../../js/shared/validation.js';

export const MAX_TICKS = TICK_RATE * 60 * 120; // 2 hours of play
export const MAX_INPUTS = 60_000;

/** @returns {{ok:true, value}|{ok:false, error}} */
export function validateSubmission(body) {
  const err = (e) => ({ ok: false, error: e });
  if (body.simVersion !== SIM_VERSION) return err('This run was played on an outdated version of the game. Refresh the page.');
  if (body.endReason !== 'crash' && body.endReason !== 'quit') return err('Invalid end reason.');
  const s = body.summary;
  if (!s || typeof s !== 'object') return err('Missing run summary.');
  const isInt = (v) => Number.isInteger(v) && v >= 0;
  if (!isInt(s.ticks) || s.ticks < 1 || s.ticks > MAX_TICKS) return err('Invalid run length.');
  for (const k of ['score', 'distance', 'coins']) if (!isInt(s[k])) return err(`Invalid ${k}.`);
  const inputs = body.inputs;
  if (!Array.isArray(inputs) || inputs.length > MAX_INPUTS) return err('Invalid input log.');
  let last = -1;
  for (const it of inputs) {
    if (!Array.isArray(it) || it.length !== 2) return err('Invalid input entry.');
    const [tick, code] = it;
    if (!Number.isInteger(tick) || tick < last || tick < 0 || tick >= s.ticks) return err('Input log is out of order or out of range.');
    if (!CODE_ACTIONS[code]) return err('Unknown input action.');
    last = tick;
  }
  return { ok: true, value: { endReason: body.endReason, summary: s, inputs } };
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const stdev = (a) => {
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / a.length);
};

/**
 * Distance-to-obstacle reaction measurement while replaying (for bot detection).
 * Returns { kind, t } where t is seconds until the runner would reach the obstacle.
 */
function leadTime(sim, code) {
  const c = sim.controller;
  const lane = Math.round((c.x + 2.4) / 2.4);
  const want = code === 'U' ? ['jump', 'pit'] : ['slide'];
  let best = Infinity;
  let kind = null;
  for (const o of sim.field.active) {
    if (!want.includes(o.def.kind)) continue;
    if (!(o.def.full || o.lane < 0 || o.lane === lane)) continue;
    const a = o.dist - o.def.len / 2 - sim.distance;
    if (a > -0.3 && a < best) {
      best = a;
      kind = o.def.kind;
    }
  }
  const t = best / Math.max(sim.speed, 1);
  return t < 1.2 ? { kind, t } : null; // only reactions to an obstacle that is actually close
}

/**
 * Replay + checks.
 * @param run     DB row (seed, started_at)
 * @param sub     validated submission
 * @param context { now: Date, playerHistory: { verifiedRuns, bestScore } }
 */
export function verifyRun(run, sub, context) {
  const reasons = [];
  const flags = [];
  const { summary: claim, inputs, endReason } = sub;

  // ---- deterministic replay with instrumentation
  const sim = new RunSim(Number(run.seed), { recordEvents: false });
  const leads = [];
  let i = 0;
  let maxPerSecond = 0;
  const window = [];
  while (sim.tick < claim.ticks && !sim.crash) {
    while (i < inputs.length && inputs[i][0] === sim.tick) {
      const code = inputs[i][1];
      if (code === 'U' || code === 'D') {
        const l = leadTime(sim, code);
        if (l !== null) leads.push(l);
      }
      window.push(sim.tick);
      while (window.length && window[0] <= sim.tick - TICK_RATE) window.shift();
      maxPerSecond = Math.max(maxPerSecond, window.length);
      sim.queue(CODE_ACTIONS[code]);
      i++;
    }
    sim.step();
  }
  const result = sim.summary();

  // ---- hard checks (=> rejected)
  if (endReason === 'crash') {
    if (!sim.crash) reasons.push('the replay did not crash where the run claims to end');
    else if (sim.crash.tick !== claim.ticks) reasons.push('the replay crashed at a different moment');
  } else if (sim.crash) {
    reasons.push('the replay crashed before the run was quit');
  }
  if (i !== inputs.length) reasons.push('inputs were recorded after the run ended');
  if (!reasons.length) {
    if (result.score !== claim.score) reasons.push(`claimed score ${claim.score} does not match replayed score ${result.score}`);
    if (result.distance !== claim.distance) reasons.push('claimed distance does not match the replay');
    if (result.coins !== claim.coins) reasons.push('claimed coins do not match the replay');
  }

  const simSeconds = result.ticks / TICK_RATE;
  const wallSeconds = (context.now.getTime() - new Date(run.started_at).getTime()) / 1000;
  if (wallSeconds + 3 < simSeconds) reasons.push('submitted faster than the run could have been played');
  if (wallSeconds > 24 * 3600) reasons.push('run ticket expired (submitted more than 24 hours after starting)');

  // ---- plausibility heuristics (=> flagged for manual review)
  if (simSeconds >= 20 && inputs.length / simSeconds > 8) flags.push('sustained input rate above 8 actions per second');
  if (maxPerSecond > 16) flags.push('more than 16 actions within one second');
  if (wallSeconds > simSeconds + 30 * 60) flags.push('more than 30 minutes between run start and submission');
  let leadStats = null;
  if (leads.length >= 5) {
    const all = leads.map((l) => l.t);
    const sorted = [...all].sort((a, b) => a - b);
    leadStats = { n: all.length, mean: mean(all), sd: stdev(all), median: sorted[sorted.length >> 1], byKind: {} };
    // humans vary a lot in how early they jump/slide; a script reacting at a fixed distance does not
    for (const kind of ['jump', 'pit', 'slide']) {
      const ts = leads.filter((l) => l.kind === kind).map((l) => l.t);
      if (ts.length < 5) continue;
      const sd = stdev(ts);
      leadStats.byKind[kind] = { n: ts.length, mean: mean(ts), sd };
      if (sd < (ts.length >= 8 ? 0.03 : 0.015)) flags.push(`${kind} reaction timing is unnaturally consistent (bot-like, sd ${(sd * 1000).toFixed(0)} ms)`);
    }
    if (leadStats.median < 0.07) flags.push('reactions consistently faster than humanly plausible');
  }
  const hist = context.playerHistory;
  if (hist && hist.verifiedRuns >= 3 && result.score > 100_000 && result.score > hist.bestScore * 5) {
    flags.push('score is more than 5x the player\'s previous best');
  }
  if (result.score >= CHALLENGE.targetScore) flags.push(`reaches the ${CHALLENGE.targetScore.toLocaleString('en-US')}-point review threshold (manual review required)`);

  const status = reasons.length ? 'rejected' : flags.some((f) => !f.startsWith('reaches the')) ? 'flagged' : 'verified';
  return {
    status,
    reasons,
    flags,
    result,
    simSeconds,
    wallSeconds,
    details: {
      replayEnd: sim.crash ? { kind: sim.crash.kind, type: sim.crash.type, tick: sim.crash.tick } : { tick: sim.tick },
      claimed: { score: claim.score, distance: claim.distance, coins: claim.coins, ticks: claim.ticks },
      inputs: inputs.length,
      maxActionsPerSecond: maxPerSecond,
      reaction: leadStats,
      method: 'deterministic server replay (sim v' + SIM_VERSION + ')',
    },
  };
}
