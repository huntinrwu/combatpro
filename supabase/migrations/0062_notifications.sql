-- CombatPro — bell notifications.
--
-- One row per person per thing that happened to them: put on an event,
-- matched for a bout, assigned as an official, a fighter signing up for their
-- event, and so on. The app writes these from lib/notify.ts and shows them
-- under the bell in the sidebar.
--
-- `count` lets repeats fold into one line ("4 fighters have signed up")
-- instead of stacking up while unread. `emailed_at` is for the email step
-- that comes later: it will send whatever has not been emailed yet.

create table if not exists public.notifications (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  href text,
  event_id uuid references public.events(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  count integer not null default 1,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  emailed_at timestamptz
);

create index if not exists notifications_user_idx
  on public.notifications(user_id, created_at desc);

create index if not exists notifications_unread_idx
  on public.notifications(user_id) where read_at is null;

-- No public access: the app reads and writes it on the server.
alter table public.notifications enable row level security;
