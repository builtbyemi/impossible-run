import { sql } from './db.js';

/**
 * Competition logic. The schedule lives in the `competitions` table and every state decision
 * uses the DATABASE clock (now()), never the player's device clock. Nothing needs a cron job:
 * state is derived on every request, and the final standings are frozen automatically on the
 * first request after the deadline.
 *
 * Ranking rule (documented for players): highest single verified run; ties are broken by who
 * reached that score first (server time of the verified submission), then by run id.
 */
const STATE_SQL = `
  case when now() < c.starts_at then 'UPCOMING'
       when now() < c.ends_at then 'ACTIVE'
       when now() < c.ends_at + interval '24 hours' then 'COMPLETED'
       else 'ARCHIVED' end`;

const COLS = `c.id, c.slug, c.name, c.prize_label, c.prize_amount, c.currency, c.starts_at, c.ends_at,
  c.finalized_at, c.winner_player_id, c.winner_run_id, c.winner_verified_at, c.winner_note, c.prize_paid_at,
  ${STATE_SQL} as state, now() as server_now`;

export async function listCompetitions() {
  const rows = await sql(`select ${COLS} from competitions c order by c.starts_at desc`);
  for (const c of rows) if (c.state === 'COMPLETED' || c.state === 'ARCHIVED') await finalizeIfNeeded(c);
  return rows;
}

/** Competition to feature in the game: the active one, else the next upcoming, else one that just ended. */
export async function featuredCompetition() {
  const rows = await sql(
    `select ${COLS} from competitions c
      where now() < c.ends_at + interval '24 hours'
      order by case when now() >= c.starts_at and now() < c.ends_at then 0   -- active
                    when now() < c.starts_at then 1                          -- upcoming
                    else 2 end,                                              -- just ended
               case when now() < c.starts_at then c.starts_at end asc nulls last,
               c.ends_at desc
      limit 1`,
  );
  const c = rows[0] || null;
  if (c && c.state === 'COMPLETED') await finalizeIfNeeded(c);
  return c;
}

export async function getCompetition(id) {
  const rows = await sql(`select ${COLS} from competitions c where c.id = $1`, [id]);
  if (rows[0] && rows[0].state !== 'UPCOMING' && rows[0].state !== 'ACTIVE') await finalizeIfNeeded(rows[0]);
  return rows[0] || null;
}

/** Competition open for NEW runs right now (server clock), or null. */
export async function activeCompetitionId() {
  const rows = await sql(`select id from competitions where now() >= starts_at and now() < ends_at order by starts_at limit 1`);
  return rows[0]?.id ?? null;
}

/** Current standings (best verified run per non-banned player). */
export async function standings(competitionId, limit = 10) {
  const rows = await sql(
    `select e.player_id, p.name, e.run_id, e.score, e.distance, e.achieved_at
       from competition_entries e join players p on p.id = e.player_id
      where e.competition_id = $1 and p.banned = false
      order by e.score desc, e.achieved_at asc, e.run_id asc
      limit $2`,
    [competitionId, limit],
  );
  return rows.map((r, i) => ({ rank: i + 1, playerId: r.player_id, name: r.name, runId: r.run_id, score: Number(r.score), distance: Number(r.distance), at: r.achieved_at }));
}

/** A player's entry and rank in a competition (or null). */
export async function playerStanding(competitionId, playerId) {
  const rows = await sql(
    `with ranked as (
       select e.player_id, e.score, e.distance, e.achieved_at,
              row_number() over (order by e.score desc, e.achieved_at asc, e.run_id asc) as rank
         from competition_entries e join players p on p.id = e.player_id
        where e.competition_id = $1 and p.banned = false)
     select * from ranked where player_id = $2`,
    [competitionId, playerId],
  );
  return rows[0] ? { rank: Number(rows[0].rank), score: Number(rows[0].score), distance: Number(rows[0].distance), at: rows[0].achieved_at } : null;
}

/**
 * Recompute a player's entry from their best VERIFIED run that counts for the competition
 * (started inside the window, submitted before ends_at + grace). Called after every verified
 * submission and after any admin status change, so the table can never hold a non-verified score.
 */
export async function recomputeEntry(competitionId, playerId) {
  if (!competitionId) return;
  await sql(`delete from competition_entries where competition_id = $1 and player_id = $2`, [competitionId, playerId]);
  await sql(
    `insert into competition_entries (competition_id, player_id, run_id, score, distance, achieved_at)
     select r.competition_id, r.player_id, r.id, r.score, r.distance, r.submitted_at
       from runs r join competitions c on c.id = r.competition_id
      where r.competition_id = $1 and r.player_id = $2 and r.status = 'verified'
        and r.started_at >= c.starts_at and r.started_at < c.ends_at
        and r.submitted_at <= c.ends_at + c.submission_grace
      order by r.score desc, r.submitted_at asc, r.id asc
      limit 1`,
    [competitionId, playerId],
  );
}

/** Freeze the final top 10 the first time anyone looks after the deadline (idempotent). */
export async function finalizeIfNeeded(c) {
  if (c.finalized_at) return;
  const graceOver = await sql(`select now() >= ends_at + submission_grace as over from competitions where id = $1`, [c.id]);
  if (!graceOver[0]?.over) return;
  const top = await standings(c.id, 10);
  const rows = await sql(
    `update competitions set final_snapshot = $2, finalized_at = now(),
            winner_player_id = coalesce(winner_player_id, $3), winner_run_id = coalesce(winner_run_id, $4)
      where id = $1 and finalized_at is null returning finalized_at, winner_player_id, winner_run_id`,
    [c.id, JSON.stringify(top), top[0]?.playerId ?? null, top[0]?.runId ?? null],
  );
  if (rows[0]) Object.assign(c, rows[0]);
}

export function publicCompetition(c) {
  if (!c) return null;
  return {
    id: c.id,
    slug: c.slug,
    name: c.name,
    prize: c.prize_label,
    prizeAmount: c.prize_amount,
    currency: c.currency,
    startsAt: c.starts_at,
    endsAt: c.ends_at,
    state: c.state,
    serverNow: c.server_now,
    finalized: !!c.finalized_at,
  };
}
