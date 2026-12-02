/**
 * Organiser dashboard. Holds no secrets: the password is sent once to /api/admin?action=login,
 * the server answers with an HttpOnly session cookie, and every data call is authorised server
 * side. All values from the database are rendered with textContent (no HTML injection).
 */
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-US'));
const when = (t) => (t ? new Date(t).toLocaleString() : '—');
const secs = (s) => {
  if (s === null || s === undefined) return '—';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

async function api(action, { method = 'GET', params = {}, body } = {}) {
  const qs = new URLSearchParams({ action, ...params });
  try {
    const res = await fetch(`/api/admin?${qs}`, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && action !== 'login') showLogin();
    return { ok: res.ok, status: res.status, data, error: data.error || `Error ${res.status}` };
  } catch {
    return { ok: false, status: 0, data: {}, error: 'Network error.' };
  }
}

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c !== null && c !== undefined) e.append(c instanceof Node ? c : String(c));
  return e;
}
const badge = (s) => el('span', { class: `badge ${s}` }, String(s).replace('_', ' '));

// ------------------------------------------------------------------ auth
function showLogin() {
  $('app').classList.add('hidden');
  $('drawer').classList.add('hidden');
  $('login').classList.remove('hidden');
  $('login-password').focus();
}

async function showApp() {
  $('login').classList.add('hidden');
  $('app').classList.remove('hidden');
  await Promise.all([loadStats(), loadRuns()]);
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').textContent = '';
  const r = await api('login', { method: 'POST', body: { password: $('login-password').value } });
  $('login-password').value = '';
  if (r.ok) showApp();
  else $('login-error').textContent = r.error;
});

$('logout').addEventListener('click', async () => {
  await api('logout', { method: 'POST' });
  showLogin();
});

// ------------------------------------------------------------------ stats
async function loadStats() {
  const r = await api('stats');
  if (!r.ok) return;
  const s = r.data;
  const box = $('stats');
  box.textContent = '';
  const items = [
    ['Players', s.players], ['Runs', s.runs], ['Verified', s.verified], ['Flagged', s.flagged],
    ['Rejected', s.rejected], ['Unfinished', s.unfinished], ['Prize reviews', s.prize_pending], ['Top verified', s.top_verified],
  ];
  for (const [k, v] of items) box.append(el('div', { class: 'stat' }, el('label', {}, k), el('b', {}, fmt(v))));
}

// ------------------------------------------------------------------ runs
const PAGE = 50;
let offset = 0;

async function loadRuns() {
  const params = { sort: $('f-sort').value, limit: PAGE, offset };
  if ($('f-q').value.trim()) params.q = $('f-q').value.trim();
  if ($('f-status').value) params.status = $('f-status').value;
  if ($('f-suspicious').checked) params.suspicious = '1';
  const r = await api('runs', { params });
  const body = $('runs-body');
  body.textContent = '';
  if (!r.ok) {
    body.append(el('tr', {}, el('td', { colspan: 9, class: 'empty' }, r.error)));
    return;
  }
  if (!r.data.rows.length) body.append(el('tr', {}, el('td', { colspan: 9, class: 'empty' }, 'No runs match.')));
  for (const run of r.data.rows) {
    body.append(
      el('tr', { onclick: () => openRun(run.id) },
        el('td', {}, run.player_name),
        el('td', {}, badge(run.status)),
        el('td', { class: 'num' }, fmt(run.score)),
        el('td', { class: 'num' }, run.distance === null ? '—' : `${fmt(run.distance)} m`),
        el('td', { class: 'num' }, fmt(run.coins)),
        el('td', { class: 'num' }, secs(run.sim_seconds)),
        el('td', {}, when(run.submitted_at || run.started_at)),
        el('td', { class: 'flags', title: (run.flags || []).join('\n') }, (run.flags || []).length ? `${run.flags.length}: ${run.flags[0]}` : ''),
        el('td', {}, run.prize_status !== 'none' ? badge(run.prize_status) : ''),
      ),
    );
  }
  $('page-info').textContent = `${offset + 1}–${Math.min(offset + PAGE, r.data.total)} of ${r.data.total}`;
  $('prev').disabled = offset === 0;
  $('next').disabled = offset + PAGE >= r.data.total;
}

let searchTimer = 0;
$('f-q').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => ((offset = 0), loadRuns()), 300);
});
for (const id of ['f-status', 'f-sort', 'f-suspicious']) $(id).addEventListener('change', () => ((offset = 0), loadRuns()));
$('f-refresh').addEventListener('click', () => (loadStats(), loadRuns()));
$('prev').addEventListener('click', () => ((offset = Math.max(0, offset - PAGE)), loadRuns()));
$('next').addEventListener('click', () => ((offset += PAGE), loadRuns()));

// ------------------------------------------------------------------ prize review
async function loadPrize() {
  const r = await api('runs', { params: { sort: 'score', limit: 200, suspicious: '0' } });
  const body = $('prize-body');
  body.textContent = '';
  const rows = r.ok ? r.data.rows.filter((x) => x.prize_status !== 'none') : [];
  if (!rows.length) body.append(el('tr', {}, el('td', { colspan: 6, class: 'empty' }, r.ok ? 'No run has reached the challenge target yet.' : r.error)));
  for (const run of rows) {
    body.append(
      el('tr', { onclick: () => openRun(run.id) },
        el('td', {}, run.player_name), el('td', {}, badge(run.status)), el('td', { class: 'num' }, fmt(run.score)),
        el('td', { class: 'num' }, `${fmt(run.distance)} m`), el('td', {}, when(run.submitted_at)), el('td', {}, badge(run.prize_status)),
      ),
    );
  }
}

// ------------------------------------------------------------------ players
async function loadPlayers() {
  const params = { sort: $('p-sort').value };
  if ($('p-q').value.trim()) params.q = $('p-q').value.trim();
  const r = await api('players', { params });
  const body = $('players-body');
  body.textContent = '';
  if (!r.ok || !r.data.rows.length) body.append(el('tr', {}, el('td', { colspan: 8, class: 'empty' }, r.ok ? 'No players.' : r.error)));
  for (const p of r.ok ? r.data.rows : []) {
    const banBtn = el('button', {
      class: `btn small ${p.banned ? '' : 'bad'}`,
      onclick: async (e) => {
        e.stopPropagation();
        if (!confirm(`${p.banned ? 'Unban' : 'Ban'} ${p.name}?`)) return;
        await api('ban', { method: 'POST', body: { playerId: p.id, banned: !p.banned } });
        loadPlayers();
      },
    }, p.banned ? 'Unban' : 'Ban');
    body.append(
      el('tr', { onclick: () => { switchTab('runs'); $('f-q').value = p.name; offset = 0; loadRuns(); } },
        el('td', {}, p.name, p.banned ? ' ' : '', p.banned ? badge('rejected') : ''),
        el('td', { class: 'num' }, fmt(p.best)), el('td', { class: 'num' }, fmt(p.runs)), el('td', { class: 'num' }, fmt(p.verified)),
        el('td', { class: 'num' }, fmt(p.flagged)), el('td', { class: 'num' }, fmt(p.rejected)), el('td', {}, when(p.created_at)),
        el('td', {}, banBtn),
      ),
    );
  }
}
let pTimer = 0;
$('p-q').addEventListener('input', () => {
  clearTimeout(pTimer);
  pTimer = setTimeout(loadPlayers, 300);
});
$('p-sort').addEventListener('change', loadPlayers);

// ------------------------------------------------------------------ run detail
async function openRun(id) {
  const box = $('drawer-content');
  box.textContent = 'Loading…';
  $('drawer').classList.remove('hidden');
  const r = await api('run', { params: { id } });
  box.textContent = '';
  if (!r.ok) {
    box.append(el('p', { class: 'error' }, r.error));
    return;
  }
  const { run, player, audits, inputsPreview } = r.data;
  const v = run.verification || {};
  const kv = (pairs) => {
    const dl = el('dl', { class: 'kv' });
    for (const [k, val] of pairs) dl.append(el('dt', {}, k), el('dd', {}, val ?? '—'));
    return dl;
  };
  box.append(
    el('h2', {}, run.player_name),
    el('div', {}, badge(run.status), ' ', run.prize_status !== 'none' ? badge(run.prize_status) : ''),
    el('h3', {}, 'Result (server replay)'),
    kv([
      ['Score', fmt(run.score)], ['Distance', run.distance === null ? '—' : `${fmt(run.distance)} m`], ['Coins', fmt(run.coins)],
      ['Multiplier', run.multiplier ? `×${run.multiplier}` : '—'], ['Near misses', fmt(run.near_misses)],
      ['Run time (game)', secs(run.sim_seconds)], ['Start → submit (wall)', secs(run.wall_seconds)],
      ['Ended by', run.end_reason ? `${run.end_reason}${run.crash ? ` · ${run.crash.type}` : ''}` : '—'],
      ['Inputs recorded', fmt(run.input_count)], ['Started', when(run.started_at)], ['Submitted', when(run.submitted_at)],
    ]),
  );
  if (v.reasons?.length) box.append(el('h3', {}, 'Rejection reasons'), el('ul', { class: 'list bad' }, ...v.reasons.map((x) => el('li', {}, x))));
  if (v.flags?.length) box.append(el('h3', {}, 'Flags'), el('ul', { class: 'list warn' }, ...v.flags.map((x) => el('li', {}, x))));
  box.append(
    el('h3', {}, 'Verification'),
    kv([
      ['Method', v.method || '—'],
      ['Claimed by browser', run.claimed ? `score ${fmt(run.claimed.score)} · ${fmt(run.claimed.distance)} m · ${fmt(run.claimed.coins)} coins` : '—'],
      ['Replay end', v.replayEnd ? JSON.stringify(v.replayEnd) : '—'],
      ['Max actions / s', fmt(v.maxActionsPerSecond)],
      ['Reaction timing', v.reaction ? `n=${v.reaction.n}, mean ${v.reaction.mean.toFixed(3)} s, sd ${v.reaction.sd.toFixed(3)} s, median ${v.reaction.median.toFixed(3)} s` : 'not enough data'],
      ['Seed', String(run.seed)], ['Sim version', String(run.sim_version)],
    ]),
    el('p', { class: 'notice' }, 'A verified run is exactly reproducible from the server seed and the recorded inputs. That proves the score was really achieved under the game rules, but it cannot prove a human (rather than a script) produced the inputs. Use the flags, the reaction statistics and the player history before approving a prize.'),
    el('h3', {}, 'Player'),
    kv([
      ['Current name', run.current_name], ['Player id', run.player_id], ['Banned', run.banned ? 'yes' : 'no'],
      ['Runs / verified', `${fmt(player.runs)} / ${fmt(player.verified)}`], ['Best verified', fmt(player.best)],
      ['Players on same network', fmt(player.playersOnSameNetwork)], ['Joined', when(run.player_created)],
    ]),
    el('h3', {}, 'Obstacles encountered'),
    el('pre', {}, run.obstacle_stats ? JSON.stringify(run.obstacle_stats) : '—'),
    el('h3', {}, `Input log (first ${inputsPreview.length})`),
    el('pre', {}, inputsPreview.map(([t, a]) => `${(t / 120).toFixed(2)}s ${a}`).join('  ') || '—'),
  );

  if (!['started', 'processing'].includes(run.status)) {
    const note = el('textarea', { placeholder: 'Review note (kept in the audit log)…' });
    note.value = run.admin_note || '';
    const act = (label, cls, body, confirmText) =>
      el('button', {
        class: `btn small ${cls}`,
        onclick: async () => {
          if (confirmText && !confirm(confirmText)) return;
          const res = await api('review', { method: 'POST', body: { runId: run.id, note: note.value, ...body } });
          if (!res.ok) return alert(res.error);
          openRun(run.id);
          loadStats();
          loadRuns();
          if (!$('tab-prize').classList.contains('hidden')) loadPrize();
        },
      }, label);
    box.append(
      el('h3', {}, 'Review'),
      note,
      el('div', { class: 'actions' },
        act('Mark verified', 'ok', { status: 'verified' }),
        act('Mark flagged', '', { status: 'flagged' }),
        act('Reject run', 'bad', { status: 'rejected' }, 'Reject this run? It will be removed from the leaderboard.'),
        act('Save note', '', {}),
      ),
    );
    if (run.prize_status !== 'none' || (run.score ?? 0) > 0) {
      box.append(
        el('div', { class: 'actions' },
          act('Approve prize', 'ok', { prizeStatus: 'approved' }, `Approve the prize for ${run.player_name}? (Payment is still made manually.)`),
          act('Deny prize', 'bad', { prizeStatus: 'denied' }),
          act('Mark prize paid', '', { prizeStatus: 'paid' }, 'Mark this prize as paid?'),
        ),
      );
    }
  }
  if (audits.length) {
    box.append(el('h3', {}, 'Audit trail'), el('ul', { class: 'list' }, ...audits.map((a) => el('li', {}, `${when(a.created_at)} · ${a.action} ${a.detail ? JSON.stringify(a.detail) : ''}`))));
  }
}
$('drawer-close').addEventListener('click', () => $('drawer').classList.add('hidden'));
$('drawer').addEventListener('click', (e) => {
  if (e.target === $('drawer')) $('drawer').classList.add('hidden');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('drawer').classList.add('hidden');
});

// ------------------------------------------------------------------ tabs
function switchTab(name) {
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.tab === name);
  for (const t of ['runs', 'prize', 'players']) $(`tab-${t}`).classList.toggle('hidden', t !== name);
  if (name === 'prize') loadPrize();
  if (name === 'players') loadPlayers();
  if (name === 'runs') loadRuns();
}
for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => switchTab(b.dataset.tab));

// ------------------------------------------------------------------ boot
(async () => {
  const r = await api('session');
  if (r.ok && r.data.authenticated) showApp();
  else showLogin();
})();
