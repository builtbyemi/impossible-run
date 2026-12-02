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

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table players, runs, rate_events, admin_audit, leaderboard from anon, authenticated';
    execute 'revoke all on all sequences in schema public from anon, authenticated';
  end if;
end $$;
