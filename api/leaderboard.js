import { route, send, queryParams } from '../server/lib/http.js';
import { sql } from '../server/lib/db.js';
import { CHALLENGE } from '../js/shared/validation.js';

/** GET /api/leaderboard?limit=50  — public, verified runs only (best per player). */
export default route(['GET'], async (req, res) => {
  const q = queryParams(req);
  const limit = Math.max(1, Math.min(100, Number.parseInt(q.limit, 10) || 50));
  const rows = await sql(
    `select player_id, name, score, distance, submitted_at
       from leaderboard order by score desc, submitted_at asc limit $1`,
    [limit],
  );
  const entries = rows.map((r, i) => ({
    rank: i + 1,
    playerId: r.player_id,
    name: r.name,
    score: Number(r.score),
    distance: Number(r.distance),
    at: r.submitted_at,
  }));
  return send(
    res,
    200,
    { entries, challenge: { target: CHALLENGE.targetScore, prize: CHALLENGE.prize } },
    { 'Cache-Control': 'public, max-age=0, s-maxage=10, stale-while-revalidate=30' },
  );
});
