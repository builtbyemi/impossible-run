-- IMPOSSIBLE RUN — competitive backend schema (PostgreSQL / Supabase)
--
-- Run this once in the Supabase SQL editor (Dashboard -> SQL -> New query -> paste -> Run).
-- It is idempotent: running it again is safe.
--
-- Access model
--   * The browser NEVER talks to the database. All reads/writes go through the Vercel API routes
--     (/api/*), which connect with the server-only DATABASE_URL.
--   * Row Level Security is enabled on every table with NO policies, and all privileges are revoked
--     from Supabase's `anon` / `authenticated` roles, so the public Supabase REST/GraphQL APIs
--     expose nothing even if someone finds your project URL and anon key.

-- gen_random_uuid() is built into PostgreSQL 13+ (Supabase runs 15+), no extension needed.

-- ------------------------------------------------------------------ players
create table if not exists players (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 3 and 16),
  name_key    text not null unique,            -- normalised lower-case name, prevents look-alike duplicates
  token_hash  text not null unique,            -- sha256 of the player's secret device token (token itself is never stored)
  ip_hash     text,                            -- salted hash, never the raw IP
  banned      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ------------------------------------------------------------------ runs (every attempt + its score)
create table if not exists runs (
  id             uuid primary key default gen_random_uuid(),   -- server-generated run id
  player_id      uuid not null references players(id) on delete cascade,
  player_name    text not null,                                -- name at the time of the run
  seed           bigint not null,                              -- server-generated random seed
  sim_version    integer not null,
  status         text not null default 'started'
                 check (status in ('started', 'processing', 'verified', 'flagged', 'rejected')),
  started_at     timestamptz not null default now(),
  submitted_at   timestamptz,
  ip_hash        text,
  end_reason     text check (end_reason in ('crash', 'quit')),
  ticks          integer,
  sim_seconds    numeric(10, 3),
  wall_seconds   numeric(10, 3),
  score          bigint,          -- authoritative: computed by the server replay, not the browser
  distance       integer,
  coins          integer,
  multiplier     integer,
  near_misses    integer,
  crash          jsonb,
  obstacle_stats jsonb,
  claimed        jsonb,           -- what the browser claimed (audit only, never trusted)
  inputs         jsonb,           -- recorded [[tick, action], ...] used for the replay
  input_count    integer,
  flags          text[] not null default '{}',
  verification   jsonb,           -- replay + heuristic details for the admin
  prize_status   text not null default 'none'
                 check (prize_status in ('none', 'pending_review', 'approved', 'denied', 'paid')),
  admin_note     text,
  reviewed_at    timestamptz
);

create index if not exists runs_player_idx       on runs (player_id);
create index if not exists runs_status_score_idx on runs (status, score desc);
create index if not exists runs_started_idx      on runs (started_at desc);
create index if not exists runs_ip_started_idx   on runs (ip_hash, started_at desc);
create index if not exists runs_prize_idx        on runs (prize_status) where prize_status <> 'none';

-- ------------------------------------------------------------------ rate limiting
create table if not exists rate_events (
  id          bigserial primary key,
  key         text not null,
  created_at  timestamptz not null default now()
);
create index if not exists rate_events_key_idx on rate_events (key, created_at desc);

-- ------------------------------------------------------------------ admin audit trail
create table if not exists admin_audit (
  id          bigserial primary key,
  action      text not null,
  run_id      uuid,
  player_id   uuid,
  detail      jsonb,
  ip_hash     text,
  created_at  timestamptz not null default now()
);

-- ------------------------------------------------------------------ v2: contact details + account recovery
-- Private: only ever returned to the authenticated admin (and to the player themself).
alter table players add column if not exists whatsapp      text;
alter table players add column if not exists telegram      text;
alter table players add column if not exists other_contact text;
alter table players add column if not exists recovery_hash text;   -- sha256 of the one-time-shown recovery code

-- ------------------------------------------------------------------ v2: competitions
-- Schedule is defined here (server side); clients never decide when a competition is open.
-- State is derived from the database clock:
--   UPCOMING  now <  starts_at
--   ACTIVE    starts_at <= now < ends_at
--   COMPLETED ends_at <= now < ends_at + 24h     (final results visible as "just ended")
--   ARCHIVED  now >= ends_at + 24h               (kept forever in history, never deleted)
create table if not exists competitions (
  id                 uuid primary key default gen_random_uuid(),
  slug               text not null unique,
  name               text not null,
  prize_label        text not null,
  prize_amount       integer not null,
  currency           text not null default 'NGN',
  starts_at          timestamptz not null,
  ends_at            timestamptz not null,
  submission_grace   interval not null default interval '5 minutes',  -- runs started before ends_at may still be submitted this long after
  final_snapshot     jsonb,          -- frozen top 10 written automatically on first access after ends_at
  finalized_at       timestamptz,
  winner_player_id   uuid references players(id),
  winner_run_id      uuid,
  winner_verified_at timestamptz,    -- admin confirmed the winning run + identity
  winner_note        text,
  prize_paid_at      timestamptz,
  created_at         timestamptz not null default now(),
  check (ends_at > starts_at)
);

-- First tournament: 3 Dec 2026 00:00 WAT -> 10 Dec 2026 12:00 WAT (WAT = UTC+01:00).
insert into competitions (slug, name, prize_label, prize_amount, starts_at, ends_at)
values ('weekly-2026-12-03', 'IMPOSSIBLE RUN ₦5,000 CHALLENGE', '₦5,000', 5000,
        '2026-12-03 00:00:00+01', '2026-12-10 12:00:00+01')
on conflict (slug) do nothing;

alter table runs add column if not exists competition_id uuid references competitions(id);
create index if not exists runs_competition_idx on runs (competition_id, status, score desc);

-- Best verified run per player per competition. One row per player (primary key) = no duplicate entries.
-- Ranking: score DESC, then achieved_at ASC (whoever reached the score first, by server time), then run_id.
create table if not exists competition_entries (
  competition_id uuid not null references competitions(id) on delete cascade,
  player_id      uuid not null references players(id) on delete cascade,
  run_id         uuid not null references runs(id) on delete cascade,
  score          bigint not null,
  distance       integer not null,
  achieved_at    timestamptz not null,
  primary key (competition_id, player_id)
);
create index if not exists competition_entries_rank_idx on competition_entries (competition_id, score desc, achieved_at asc);

-- ------------------------------------------------------------------ public leaderboard (verified only)
-- Best verified run per non-banned player. Flagged / rejected runs never appear here.
create or replace view leaderboard with (security_invoker = true) as
select distinct on (r.player_id)
  r.player_id,
  p.name,
  r.id          as run_id,
  r.score,
  r.distance,
  r.submitted_at
from runs r
join players p on p.id = r.player_id
where r.status = 'verified' and p.banned = false
order by r.player_id, r.score desc, r.submitted_at asc;

-- ------------------------------------------------------------------ lock everything down
alter table players     enable row level security;
alter table runs        enable row level security;
alter table rate_events enable row level security;
alter table admin_audit enable row level security;
alter table competitions enable row level security;
alter table competition_entries enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table players, runs, rate_events, admin_audit, leaderboard, competitions, competition_entries from anon, authenticated';
    execute 'revoke all on all sequences in schema public from anon, authenticated';
  end if;
end $$;
