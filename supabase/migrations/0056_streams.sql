-- Which YouTube broadcast the CombatPro Stream site is showing.
-- Already applied 2026-12-12. Safe to run more than once.
--
-- One row per broadcast, tied to the event it was started from. At most one
-- row can be live at a time: the stream site shows exactly one broadcast.

create table if not exists public.streams (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  youtube_video_id text not null,
  event_id uuid references public.events(id) on delete set null,
  is_live boolean not null default true,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_by uuid references auth.users(id) on delete set null
);

create unique index if not exists streams_one_live
  on public.streams ((true)) where is_live;

-- No policies on purpose: both apps read and write through their servers only.
alter table public.streams enable row level security;
revoke all on public.streams from anon, authenticated;
