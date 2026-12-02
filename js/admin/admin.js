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
const LABEL = { started: 'pending', processing: 'pending' };
const badge = (s) => el('span', { class: `badge ${s}` }, String(LABEL[s] || s).replace('_', ' '));
const remaining = (iso, nowIso) => {
  let ms = Math.max(0, new Date(iso).getTime() - new Date(nowIso).getTime());
  const d = Math.floor(ms / 86400000); ms -= d * 86400000;
  const h = Math.floor(ms / 3600000); ms -= h * 3600000;
  const m = Math.floor(ms / 60000);
  return `${d}d ${h}h ${m}m`;
};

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
  const c = s.competition;
  const items = [
    ['Registered players', fmt(s.players)], ['Total runs', fmt(s.runs)], ['Highest verified', fmt(s.top_verified)],
    ['Verified runs', fmt(s.verified)], ['Flagged runs', fmt(s.flagged)], ['Rejected runs', fmt(s.rejected)],
    ['Pending runs', fmt(s.unfinished)],
  ];
  if (c) {
    items.push(['Competition', c.state], ['Competition attempts', fmt(c.attempts)], ['Prize', c.prize]);
    if (c.state === 'ACTIVE') items.push(['Time remaining', remaining(c.endsAt, c.serverNow)]);
    if (c.state === 'UPCOMING') items.push(['Starts in', remaining(c.startsAt, c.serverNow)]);
  } else items.push(['Competition', 'none scheduled']);
  for (const [k, v] of items) box.append(el('div', { class: 'stat' }, el('label', {}, k), el('b', {}, v)));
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
    body.append(el('tr', {}, el('td', { colspan: 10, class: 'empty' }, r.error)));
    return;
  }
  if (!r.data.rows.length) body.append(el('tr', {}, el('td', { colspan: 10, class: 'empty' }, 'No runs match.')));
  for (const run of r.data.rows) {
    body.append(
      el('tr', { onclick: () => openRun(run.id) },
        el('td', { title: run.id, class: 'mono' }, run.id.slice(0, 8)),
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

// ------------------------------------------------------------------ competition
async function loadCompetition() {
  const box = $('competition-box');
  box.textContent = 'Loading…';
  const r = await api('competitions');
  box.textContent = '';
  if (!r.ok) return box.append(el('p', { class: 'error' }, r.error));

  // schedule the next competition (times entered in WAT, sent with the +01:00 offset)
  const f = {
    name: el('input', { placeholder: 'Name, e.g. IMPOSSIBLE RUN ₦5,000 CHALLENGE' }),
    prize: el('input', { placeholder: 'Prize label, e.g. ₦5,000' }),
    amount: el('input', { type: 'number', min: '0', placeholder: 'Amount (NGN)' }),
    starts: el('input', { type: 'datetime-local' }),
    ends: el('input', { type: 'datetime-local' }),
  };
  const msg = el('div', { class: 'error' });
  box.append(
    el('div', { class: 'card comp' },
      el('h3', {}, 'Schedule a new competition (times in WAT, Africa/Lagos)'),
      el('div', { class: 'filters' }, f.name, f.prize, f.amount),
      el('div', { class: 'filters' }, el('label', { class: 'check' }, 'Opens ', f.starts), el('label', { class: 'check' }, 'Closes ', f.ends),
        el('button', {
          class: 'btn small ok',
          onclick: async () => {
            msg.textContent = '';
            if (!f.starts.value || !f.ends.value) return (msg.textContent = 'Pick both times.');
            const res = await api('create-competition', {
              method: 'POST',
              body: { name: f.name.value, prizeLabel: f.prize.value, prizeAmount: f.amount.value, startsAt: `${f.starts.value}:00+01:00`, endsAt: `${f.ends.value}:00+01:00` },
            });
            if (!res.ok) msg.textContent = res.error;
            else loadCompetition();
          },
        }, 'Create')),
      msg,
    ),
  );
  if (!r.data.competitions.length) return box.append(el('p', { class: 'hint' }, 'No competitions defined.'));
  for (const c of r.data.competitions) {
    const card = el('div', { class: 'card comp' });
    const table = (rows, title) => {
      const t = el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, 'Player'), el('th', { class: 'num' }, 'Score'), el('th', { class: 'num' }, 'Distance'), el('th', {}, 'Reached'))));
      const tb = el('tbody');
      if (!rows || !rows.length) tb.append(el('tr', {}, el('td', { colspan: 5, class: 'empty' }, 'No verified entries.')));
      for (const e of rows || []) tb.append(el('tr', { onclick: () => openRun(e.runId) }, el('td', {}, e.rank), el('td', {}, e.name), el('td', { class: 'num' }, fmt(e.score)), el('td', { class: 'num' }, `${fmt(e.distance)} m`), el('td', {}, when(e.at))));
      t.append(tb);
      return el('div', {}, el('h3', {}, title), el('div', { class: 'table-wrap' }, t));
    };
    const w = c.winner;
    const note = el('textarea', { placeholder: 'Winner verification notes (payment reference, how identity was confirmed)…' });
    note.value = c.winnerNote || '';
    const act = (label, cls, action, confirmText) =>
      el('button', {
        class: `btn small ${cls}`,
        onclick: async () => {
          if (confirmText && !confirm(confirmText)) return;
          const res = await api('winner', { method: 'POST', body: { competitionId: c.id, action, note: note.value } });
          if (!res.ok) return alert(res.error);
          loadCompetition();
          loadStats();
        },
      }, label);
    card.append(
      el('h2', {}, c.name),
      el('div', {}, badge(c.state.toLowerCase()), ' ', c.finalized ? badge('final') : ''),
      el('dl', { class: 'kv' },
        el('dt', {}, 'Starts'), el('dd', {}, when(c.startsAt)),
        el('dt', {}, 'Ends'), el('dd', {}, when(c.endsAt)),
        el('dt', {}, 'Prize'), el('dd', {}, c.prize),
        el('dt', {}, 'Time remaining'), el('dd', {}, c.state === 'ACTIVE' ? remaining(c.endsAt, c.serverNow) : c.state === 'UPCOMING' ? `starts in ${remaining(c.startsAt, c.serverNow)}` : 'ended'),
        el('dt', {}, 'Attempts / players'), el('dd', {}, `${fmt(c.attempts)} / ${fmt(c.players)}`),
      ),
      table(c.liveTop, c.state === 'ACTIVE' ? 'Current leaderboard (live, verified only)' : 'Official standings (verified only, reflects admin reviews)'),
    );
    if (c.finalTop) card.append(table(c.finalTop, `Final leaderboard snapshot (frozen ${when(c.finalizedAt)})`));
    card.append(
      el('h3', {}, 'Winner'),
      w
        ? el('dl', { class: 'kv' },
            el('dt', {}, 'Player'), el('dd', {}, `${w.name}${w.banned ? ' (BANNED)' : ''}`),
            el('dt', {}, 'Player id'), el('dd', {}, w.id),
            el('dt', {}, 'WhatsApp'), el('dd', {}, w.whatsapp || '—'),
            el('dt', {}, 'Telegram'), el('dd', {}, w.telegram || '—'),
            el('dt', {}, 'Other'), el('dd', {}, w.other_contact || '—'),
            el('dt', {}, 'Winning run'), el('dd', {}, c.winnerRunId || '—'),
            el('dt', {}, 'Verified by organiser'), el('dd', {}, c.winnerVerifiedAt ? when(c.winnerVerifiedAt) : 'not yet'),
            el('dt', {}, 'Prize paid'), el('dd', {}, c.prizePaidAt ? when(c.prizePaidAt) : 'not yet'),
          )
        : el('p', { class: 'hint' }, 'No winner yet.'),
      w && c.liveTop?.[0] && c.liveTop[0].playerId !== w.id
        ? el('p', { class: 'error' }, `⚠ The recorded winner (${w.name}) is no longer #1 in the official standings (now ${c.liveTop[0].name}), probably after a review. Undo the confirmation and confirm again.`)
        : '',
      note,
      el('div', { class: 'actions' },
        c.winnerRunId ? el('button', { class: 'btn small', onclick: () => openRun(c.winnerRunId) }, 'Inspect winning run') : '',
        act('Confirm winner (current #1)', 'ok', 'verify', 'Record that you have checked the winning run and the winner\'s identity?'),
        act('Undo confirmation', '', 'unverify'),
        act('Mark prize paid', 'ok', 'paid', `Mark ${c.prize} as paid?`),
        act('Undo paid', '', 'unpaid'),
        act('Save note', '', 'note'),
      ),
      el('p', { class: 'notice' }, 'Payment is never automatic. The winner is the #1 of the official standings at the time you confirm. Reject a run in its detail view if it should not count; standings update immediately.'),
    );
    box.append(card);
  }
}

// ------------------------------------------------------------------ players
async function loadPlayers() {
  const params = { sort: $('p-sort').value };
  if ($('p-q').value.trim()) params.q = $('p-q').value.trim();
  const r = await api('players', { params });
  const body = $('players-body');
  body.textContent = '';
  if (!r.ok || !r.data.rows.length) body.append(el('tr', {}, el('td', { colspan: 10, class: 'empty' }, r.ok ? 'No players.' : r.error)));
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
    const recoverBtn = el('button', {
      class: 'btn small',
      onclick: async (e) => {
        e.stopPropagation();
        if (!confirm(`Issue a NEW recovery code for ${p.name}? Only do this after confirming their identity through the contact details on file. Their old code stops working.`)) return;
        const res = await api('reset-recovery', { method: 'POST', body: { playerId: p.id } });
        if (res.ok) prompt(`New recovery code for ${p.name} (send it privately):`, res.data.recoveryCode);
        else alert(res.error);
      },
    }, 'New code');
    body.append(
      el('tr', { onclick: () => { switchTab('runs'); $('f-q').value = p.name; offset = 0; loadRuns(); } },
        el('td', {}, p.name, p.banned ? ' ' : '', p.banned ? badge('rejected') : ''),
        el('td', { class: 'mono', title: p.id }, p.id.slice(0, 8)),
        el('td', {}, p.whatsapp || '—'), el('td', {}, p.telegram || '—'),
        el('td', { class: 'flags', title: p.other_contact || '' }, p.other_contact || '—'),
        el('td', { class: 'num' }, fmt(p.best)), el('td', { class: 'num' }, fmt(p.runs)),
        el('td', { class: 'num' }, fmt(p.flagged)), el('td', {}, when(p.created_at)),
        el('td', {}, recoverBtn, ' ', banBtn),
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
      ['Run id', run.id], ['Competition', run.competition_name || '— (not in a competition)'],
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
      ['WhatsApp', run.whatsapp || '—'], ['Telegram', run.telegram || '—'], ['Other contact', run.other_contact || '—'],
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
  for (const t of ['runs', 'competition', 'prize', 'players']) $(`tab-${t}`).classList.toggle('hidden', t !== name);
  if (name === 'competition') loadCompetition();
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
