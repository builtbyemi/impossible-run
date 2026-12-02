import { route, send, queryParams, HttpError } from '../server/lib/http.js';
import { sql } from '../server/lib/db.js';
import { UUID_RE } from '../server/lib/security.js';
import { requirePlayer } from '../server/lib/players.js';
import {
  featuredCompetition, getCompetition, listCompetitions, standings, playerStanding, publicCompetition,
} from '../server/lib/competitions.js';

const PUBLIC_CACHE = { 'Cache-Control': 'public, max-age=0, s-maxage=10, stale-while-revalidate=30' };

/**
 * Public leaderboards. VERIFIED runs only; contact details are never included.
 *   ?view=competition              featured competition (state + server time) + its top 10
 *   ?view=weekly&id=<uuid>         top 10 of a given competition (live, or frozen final if finished)
 *   ?view=alltime                  top 10 single runs across everything (best per player)
 *   ?view=history                  every past competition with its final top 3
 *   ?view=me          (Bearer)     personal best, current competition standing, competition history
 */
export default route(['GET'], async (req, res) => {
  const q = queryParams(req);
  const view = q.view || 'alltime';

  if (view === 'competition') {
    const c = await featuredCompetition();
    const top = c && c.state !== 'UPCOMING' ? await standings(c.id, 10) : [];
    const serverNow = (await sql('select now() as now'))[0].now;
    return send(res, 200, { competition: publicCompetition(c), top, serverNow }, PUBLIC_CACHE);
  }

  if (view === 'weekly') {
    if (!UUID_RE.test(String(q.id))) throw new HttpError(400, 'Invalid competition id.');
    const c = await getCompetition(q.id);
    if (!c) throw new HttpError(404, 'Competition not found.');
    const entries = c.state === 'UPCOMING' ? [] : await standings(c.id, 10);
    return send(res, 200, { competition: publicCompetition(c), entries }, PUBLIC_CACHE);
  }

  if (view === 'alltime') {
    const rows = await sql(
      `select player_id, name, score, distance, submitted_at from leaderboard
        order by score desc, submitted_at asc, run_id asc limit 10`,
    );
    const entries = rows.map((r, i) => ({ rank: i + 1, playerId: r.player_id, name: r.name, score: Number(r.score), distance: Number(r.distance), at: r.submitted_at }));
    return send(res, 200, { entries }, PUBLIC_CACHE);
  }

  if (view === 'history') {
    const all = await listCompetitions();
    const out = [];
    for (const c of all) {
      if (c.state === 'UPCOMING' || c.state === 'ACTIVE') continue;
      out.push({ ...publicCompetition(c), top: (await standings(c.id, 3)).map(({ rank, name, score, distance }) => ({ rank, name, score, distance })) });
    }
    return send(res, 200, { competitions: out }, PUBLIC_CACHE);
  }

  if (view === 'me') {
    const p = await requirePlayer(req);
    const best = await sql(
      `select score, distance, submitted_at from runs where player_id = $1 and status = 'verified'
        order by score desc, submitted_at asc limit 1`,
      [p.id],
    );
    const counts = await sql(
      `select count(*)::int as runs,
              count(*) filter (where status = 'verified')::int as verified,
              count(*) filter (where status = 'flagged')::int as flagged,
              count(*) filter (where status = 'rejected')::int as rejected,
              count(*) filter (where status in ('started','processing'))::int as pending
         from runs where player_id = $1`,
      [p.id],
    );
    let allTimeRank = null;
    if (best[0]) {
      const r = await sql(`select count(*)::int + 1 as rank from leaderboard where score > $1`, [best[0].score]);
      allTimeRank = r[0].rank;
    }
    const featured = await featuredCompetition();
    const current = featured ? { ...publicCompetition(featured), standing: await playerStanding(featured.id, p.id) } : null;
    const history = [];
    for (const c of await listCompetitions()) {
      if (c.state === 'UPCOMING' || c.state === 'ACTIVE') continue;
      const st = await playerStanding(c.id, p.id);
      if (st) history.push({ id: c.id, name: c.name, prize: c.prize_label, endsAt: c.ends_at, rank: st.rank, score: st.score, distance: st.distance });
    }
    return send(res, 200, {
      player: { id: p.id, name: p.name },
      personalBest: best[0] ? { score: Number(best[0].score), distance: Number(best[0].distance), at: best[0].submitted_at, allTimeRank } : null,
      attempts: counts[0],
      current,
      history,
    });
  }

  throw new HttpError(400, 'Unknown view.');
});
