import { route, send, readJson, clientIp, queryParams, HttpError } from '../server/lib/http.js';
import { sql } from '../server/lib/db.js';
import { newSeed, ipHash, UUID_RE } from '../server/lib/security.js';
import { rateLimit } from '../server/lib/rateLimit.js';
import { requirePlayer } from '../server/lib/players.js';
import { validateSubmission, verifyRun } from '../server/lib/verify.js';
import { SIM_VERSION } from '../js/sim/determinism.js';
import { CHALLENGE } from '../js/shared/validation.js';
import { recomputeEntry, playerStanding } from '../server/lib/competitions.js';

/**
 * POST /api/run?action=start   (Bearer token)  -> { runId, seed, simVersion }
 * POST /api/run?action=submit  (Bearer token)  { runId, simVersion, endReason, inputs, summary }
 *        -> { status: verified|flagged|rejected, score, distance, reasons, rank, challenge }
 */
export default route(['POST'], async (req, res) => {
  const { action } = queryParams(req);
  const player = await requirePlayer(req);
  const ip = ipHash(clientIp(req));

  if (action === 'start') {
    await rateLimit(`run-start:p:${player.id}`, 40, 600, 'Too many runs started. Take a short break and try again.');
    await rateLimit(`run-start:ip:${ip}`, 120, 600, 'Too many runs started from this network.');
    const seed = newSeed();
    const rows = await sql(
      // the competition is decided by the DATABASE clock at the moment the run starts
      `insert into runs (player_id, player_name, seed, sim_version, ip_hash, competition_id)
       values ($1, $2, $3, $4, $5, (select id from competitions where now() >= starts_at and now() < ends_at order by starts_at limit 1))
       returning id, started_at, competition_id`,
      [player.id, player.name, seed, SIM_VERSION, ip],
    );
    return send(res, 201, { runId: rows[0].id, seed, simVersion: SIM_VERSION, startedAt: rows[0].started_at, competitionId: rows[0].competition_id });
  }

  if (action !== 'submit') throw new HttpError(400, 'Unknown action.');

  const body = await readJson(req);
  if (typeof body.runId !== 'string' || !UUID_RE.test(body.runId)) throw new HttpError(400, 'Invalid run id.');
  await rateLimit(`run-submit:ip:${ip}`, 120, 600, 'Too many submissions from this network.');

  // Atomically claim the run: only one submission can ever move it out of 'started'.
  const claimed = await sql(
    `update runs set status = 'processing', submitted_at = now()
       where id = $1 and player_id = $2 and status = 'started'
     returning id, seed, started_at, sim_version, competition_id`,
    [body.runId, player.id],
  );
  if (!claimed.length) {
    const existing = await sql(`select status, player_id from runs where id = $1`, [body.runId]);
    if (!existing.length || existing[0].player_id !== player.id) throw new HttpError(404, 'Run not found.');
    throw new HttpError(409, 'This run has already been submitted.', { status: existing[0].status });
  }
  const run = claimed[0];
  try {
    return await processSubmission(res, run, body, player);
  } catch (e) {
    // unexpected failure: release the claim so the player's automatic retry can succeed
    await sql(`update runs set status = 'started', submitted_at = null where id = $1 and status = 'processing'`, [run.id]).catch(() => {});
    throw e;
  }
});

async function processSubmission(res, run, body, player) {
  const now = new Date();

  const v = validateSubmission(body);
  if (!v.ok || run.sim_version !== body.simVersion) {
    const reason = v.ok ? 'simulation version mismatch' : v.error;
    await sql(
      `update runs set status = 'rejected', verification = $2, claimed = $3, flags = $4 where id = $1`,
      [run.id, JSON.stringify({ reasons: [reason], method: 'structural validation' }), JSON.stringify(sanitizeClaim(body)), []],
    );
    return send(res, 200, { status: 'rejected', score: 0, distance: 0, reasons: [reason] });
  }

  const histRows = await sql(
    `select count(*)::int as n, coalesce(max(score), 0)::bigint as best from runs where player_id = $1 and status = 'verified' and id <> $2`,
    [player.id, run.id],
  );
  const out = verifyRun(run, v.value, { now, playerHistory: { verifiedRuns: histRows[0].n, bestScore: Number(histRows[0].best) } });
  const r = out.result;
  const qualifies = out.status !== 'rejected' && r.score >= CHALLENGE.targetScore;

  await sql(
    `update runs set
        status = $2, end_reason = $3, ticks = $4, sim_seconds = $5, wall_seconds = $6,
        score = $7, distance = $8, coins = $9, multiplier = $10, near_misses = $11,
        crash = $12, obstacle_stats = $13, claimed = $14, inputs = $15, input_count = $16,
        flags = $17, verification = $18, prize_status = $19
      where id = $1`,
    [
      run.id, out.status, v.value.endReason, r.ticks, out.simSeconds.toFixed(3), out.wallSeconds.toFixed(3),
      out.status === 'rejected' ? 0 : r.score, r.distance, r.coins, r.multiplier, r.nearMisses,
      JSON.stringify(r.crash), JSON.stringify(r.obstacleStats), JSON.stringify(sanitizeClaim(body)),
      JSON.stringify(v.value.inputs), v.value.inputs.length,
      [...out.reasons, ...out.flags], JSON.stringify({ reasons: out.reasons, flags: out.flags, ...out.details }),
      qualifies ? 'pending_review' : 'none',
    ],
  );

  // competition entry (only VERIFIED runs that started inside the window and were submitted in time count)
  let competition = null;
  if (run.competition_id) {
    await recomputeEntry(run.competition_id, player.id);
    const st = await playerStanding(run.competition_id, player.id);
    competition = { id: run.competition_id, counted: !!st && st.score === r.score && out.status === 'verified', best: st?.score ?? null, rank: st?.rank ?? null };
  }

  let rank = null;
  if (out.status === 'verified') {
    const rr = await sql(
      `select count(*)::int + 1 as rank from leaderboard
        where score > (select score from leaderboard where player_id = $1)`,
      [player.id],
    );
    rank = rr[0]?.rank ?? null;
  }
  return send(res, 200, {
    status: out.status,
    score: out.status === 'rejected' ? 0 : r.score,
    distance: r.distance,
    coins: r.coins,
    reasons: out.status === 'rejected' ? out.reasons : out.flags.filter((f) => !f.startsWith('reaches the')),
    rank,
    challenge: { target: CHALLENGE.targetScore, qualifies },
    competition,
  });
}

/** Keep only the small, typed fields of the browser's claim for the audit trail. */
function sanitizeClaim(body) {
  const s = body?.summary || {};
  const num = (x) => (Number.isFinite(x) ? x : null);
  return {
    simVersion: num(body?.simVersion),
    endReason: typeof body?.endReason === 'string' ? body.endReason.slice(0, 10) : null,
    score: num(s.score),
    distance: num(s.distance),
    coins: num(s.coins),
    ticks: num(s.ticks),
    multiplier: num(s.multiplier),
    clientPlayMs: num(body?.client?.playMs),
  };
}
