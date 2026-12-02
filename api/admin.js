import { route, send, readJson, clientIp, queryParams, parseCookies, HttpError } from '../server/lib/http.js';
import { sql } from '../server/lib/db.js';
import { ipHash, signSession, verifySession, timingSafeEqualStr, UUID_RE } from '../server/lib/security.js';
import { rateLimit } from '../server/lib/rateLimit.js';

const COOKIE = 'ir_admin';

/**
 * Private administrator API (all under /api/admin?action=…).
 *   POST login {password}   POST logout   GET session
 *   GET stats   GET runs   GET run&id=   GET players   POST review   POST ban
 *
 * Auth: ADMIN_PASSWORD (server env only) -> HttpOnly, Secure, SameSite=Strict signed session cookie.
 * Login attempts are rate limited per IP. All state-changing calls also require the cookie and
 * pass the same-origin check in route().
 */
export default route(['GET', 'POST'], async (req, res) => {
  const { action } = queryParams(req);
  const ip = ipHash(clientIp(req));

  if (action === 'login') {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
    await rateLimit(`admin-login:${ip}`, 5, 900, 'Too many login attempts. Wait 15 minutes.');
    const body = await readJson(req);
    const expected = process.env.ADMIN_PASSWORD;
    if (!expected || expected.length < 12) throw new HttpError(503, 'Admin access is not configured (ADMIN_PASSWORD missing or shorter than 12 characters).');
    if (typeof body.password !== 'string' || !timingSafeEqualStr(body.password, expected)) {
      await audit('login_failed', null, null, null, ip);
      throw new HttpError(401, 'Wrong password.');
    }
    const s = signSession();
    setCookie(req, res, `${COOKIE}=${s.value}; Max-Age=${s.maxAge}`);
    await audit('login', null, null, null, ip);
    return send(res, 200, { ok: true });
  }

  if (action === 'logout') {
    setCookie(req, res, `${COOKIE}=; Max-Age=0`);
    return send(res, 200, { ok: true });
  }

  const authed = verifySession(parseCookies(req)[COOKIE]);
  if (action === 'session') return send(res, 200, { authenticated: authed });
  if (!authed) throw new HttpError(401, 'Not signed in.');

  switch (action) {
    case 'stats':
      return send(res, 200, await stats());
    case 'runs':
      return send(res, 200, await listRuns(queryParams(req)));
    case 'run':
      return send(res, 200, await runDetail(queryParams(req).id));
    case 'players':
      return send(res, 200, await listPlayers(queryParams(req)));
    case 'review':
      if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
      return send(res, 200, await review(await readJson(req), ip));
    case 'ban':
      if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
      return send(res, 200, await ban(await readJson(req), ip));
    default:
      throw new HttpError(400, 'Unknown action.');
  }
});

function setCookie(req, res, value) {
  const secure = (req.headers['x-forwarded-proto'] || '').includes('https') || process.env.VERCEL === '1';
  res.setHeader('Set-Cookie', `${value}; Path=/api/admin; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`);
}

async function audit(actionName, runId, playerId, detail, ip) {
  await sql(`insert into admin_audit (action, run_id, player_id, detail, ip_hash) values ($1, $2, $3, $4, $5)`, [
    actionName, runId, playerId, detail ? JSON.stringify(detail) : null, ip,
  ]);
}

const likePattern = (q) => `%${String(q).slice(0, 40).replace(/[\\%_]/g, (c) => '\\' + c)}%`;

async function stats() {
  const [r] = await sql(`
    select count(*)::int as runs,
           count(*) filter (where status = 'verified')::int as verified,
           count(*) filter (where status = 'flagged')::int as flagged,
           count(*) filter (where status = 'rejected')::int as rejected,
           count(*) filter (where status in ('started','processing'))::int as unfinished,
           count(*) filter (where prize_status = 'pending_review')::int as prize_pending,
           coalesce(max(score) filter (where status = 'verified'), 0)::bigint as top_verified
      from runs`);
  const [p] = await sql(`select count(*)::int as players, count(*) filter (where banned)::int as banned from players`);
  return { ...r, top_verified: Number(r.top_verified), ...p };
}

const RUN_SORTS = { score: 'r.score', started: 'r.started_at', submitted: 'r.submitted_at', distance: 'r.distance', duration: 'r.sim_seconds' };
const STATUSES = ['started', 'processing', 'verified', 'flagged', 'rejected'];
const PRIZE = ['none', 'pending_review', 'approved', 'denied', 'paid'];

async function listRuns(q) {
  const where = [];
  const params = [];
  const add = (cond, val) => {
    params.push(val);
    where.push(cond.replace('?', `$${params.length}`));
  };
  if (q.q) add(`r.player_name ilike ? escape '\\'`, likePattern(q.q));
  if (q.status && STATUSES.includes(q.status)) add('r.status = ?', q.status);
  if (q.prize && PRIZE.includes(q.prize)) add('r.prize_status = ?', q.prize);
  if (q.player && UUID_RE.test(q.player)) add('r.player_id = ?', q.player);
  if (q.suspicious === '1') where.push(`(r.status in ('flagged','rejected') or cardinality(r.flags) > 0)`);
  const sort = RUN_SORTS[q.sort] || 'r.started_at';
  const dir = q.dir === 'asc' ? 'asc' : 'desc';
  const limit = Math.max(1, Math.min(200, Number.parseInt(q.limit, 10) || 50));
  const offset = Math.max(0, Number.parseInt(q.offset, 10) || 0);
  const w = where.length ? `where ${where.join(' and ')}` : '';
  const rows = await sql(
    `select r.id, r.player_id, r.player_name, r.status, r.score, r.distance, r.coins, r.multiplier,
            r.sim_seconds, r.wall_seconds, r.started_at, r.submitted_at, r.end_reason, r.flags, r.prize_status, r.input_count
       from runs r ${w}
      order by ${sort} ${dir} nulls last, r.started_at desc
      limit ${limit} offset ${offset}`,
    params,
  );
  const [{ total }] = await sql(`select count(*)::int as total from runs r ${w}`, params);
  return { total, rows: rows.map(normRun) };
}

function normRun(r) {
  return { ...r, score: r.score === null ? null : Number(r.score), sim_seconds: r.sim_seconds === null ? null : Number(r.sim_seconds), wall_seconds: r.wall_seconds === null ? null : Number(r.wall_seconds) };
}

async function runDetail(id) {
  if (!UUID_RE.test(String(id))) throw new HttpError(400, 'Invalid run id.');
  const rows = await sql(
    `select r.*, p.name as current_name, p.banned, p.created_at as player_created
       from runs r join players p on p.id = r.player_id where r.id = $1`,
    [id],
  );
  if (!rows.length) throw new HttpError(404, 'Run not found.');
  const r = rows[0];
  const others = await sql(
    `select count(*)::int as runs, count(*) filter (where status='verified')::int as verified,
            coalesce(max(score) filter (where status='verified'),0)::bigint as best
       from runs where player_id = $1`,
    [r.player_id],
  );
  const sameIp = r.ip_hash ? await sql(`select count(distinct player_id)::int as n from runs where ip_hash = $1`, [r.ip_hash]) : [{ n: 0 }];
  const audits = await sql(`select action, detail, created_at from admin_audit where run_id = $1 order by created_at desc limit 20`, [id]);
  const { inputs, ...rest } = r;
  return {
    run: { ...normRun(rest), seed: Number(r.seed) },
    inputsPreview: Array.isArray(inputs) ? inputs.slice(0, 400) : [],
    player: { runs: others[0].runs, verified: others[0].verified, best: Number(others[0].best), playersOnSameNetwork: sameIp[0].n },
    audits,
  };
}

const PLAYER_SORTS = { best: 'best', runs: 'runs', created: 'p.created_at', name: 'p.name' };

async function listPlayers(q) {
  const params = [];
  let w = '';
  if (q.q) {
    params.push(likePattern(q.q));
    w = `where p.name ilike $1 escape '\\'`;
  }
  const sort = PLAYER_SORTS[q.sort] || 'best';
  const limit = Math.max(1, Math.min(200, Number.parseInt(q.limit, 10) || 100));
  const rows = await sql(
    `select p.id, p.name, p.banned, p.created_at,
            count(r.id)::int as runs,
            count(r.id) filter (where r.status = 'verified')::int as verified,
            count(r.id) filter (where r.status = 'flagged')::int as flagged,
            count(r.id) filter (where r.status = 'rejected')::int as rejected,
            coalesce(max(r.score) filter (where r.status = 'verified'), 0)::bigint as best,
            max(r.submitted_at) as last_run
       from players p left join runs r on r.player_id = p.id
       ${w}
      group by p.id
      order by ${sort} desc nulls last
      limit ${limit}`,
    params,
  );
  return { rows: rows.map((r) => ({ ...r, best: Number(r.best) })) };
}

async function review(body, ip) {
  if (!UUID_RE.test(String(body.runId))) throw new HttpError(400, 'Invalid run id.');
  const sets = [];
  const params = [body.runId];
  if (body.status !== undefined) {
    if (!['verified', 'flagged', 'rejected'].includes(body.status)) throw new HttpError(400, 'Invalid status.');
    params.push(body.status);
    sets.push(`status = $${params.length}`);
  }
  if (body.prizeStatus !== undefined) {
    if (!PRIZE.includes(body.prizeStatus)) throw new HttpError(400, 'Invalid prize status.');
    params.push(body.prizeStatus);
    sets.push(`prize_status = $${params.length}`);
  }
  if (body.note !== undefined) {
    params.push(String(body.note).slice(0, 2000));
    sets.push(`admin_note = $${params.length}`);
  }
  if (!sets.length) throw new HttpError(400, 'Nothing to change.');
  const rows = await sql(
    `update runs set ${sets.join(', ')}, reviewed_at = now() where id = $1 and status not in ('started','processing') returning id, status, prize_status, admin_note`,
    params,
  );
  if (!rows.length) throw new HttpError(404, 'Run not found or not yet submitted.');
  await audit('review', body.runId, null, { status: body.status, prizeStatus: body.prizeStatus, note: body.note ? String(body.note).slice(0, 200) : undefined }, ip);
  return { run: rows[0] };
}

async function ban(body, ip) {
  if (!UUID_RE.test(String(body.playerId))) throw new HttpError(400, 'Invalid player id.');
  const rows = await sql(`update players set banned = $2, updated_at = now() where id = $1 returning id, name, banned`, [body.playerId, !!body.banned]);
  if (!rows.length) throw new HttpError(404, 'Player not found.');
  await audit(body.banned ? 'ban' : 'unban', null, body.playerId, null, ip);
  return { player: rows[0] };
}
