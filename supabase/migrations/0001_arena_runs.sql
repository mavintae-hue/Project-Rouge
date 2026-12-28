-- Project-Rouge optional cloud leaderboard & run history table
-- Run via Supabase CLI: supabase db push

create table if not exists public.arena_runs (
  id uuid primary key default gen_random_uuid(),
  run_seed text not null,
  class_id text not null check (class_id in ('fighter', 'rogue', 'wizard')),
  highest_floor integer not null default 1 check (highest_floor >= 1),
  enemies_defeated integer not null default 0 check (enemies_defeated >= 0),
  created_at timestamptz not null default now()
);

create index if not exists arena_runs_leaderboard_idx
  on public.arena_runs (highest_floor desc, enemies_defeated desc, created_at asc);

alter table public.arena_runs enable row level security;

create policy "Anyone can read arena leaderboard"
  on public.arena_runs
  for select
  using (true);

create policy "Anyone can submit a run score"
  on public.arena_runs
  for insert
  with check (
    highest_floor >= 1
    and highest_floor <= 999
    and enemies_defeated >= 0
    and char_length(run_seed) <= 32
  );
