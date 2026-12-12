-- Live chat beside the video on the CombatPro Stream site.
-- Safe to run more than once.

-- Chat can be switched off per broadcast from the control room.
alter table public.streams
  add column if not exists chat_enabled boolean not null default true;

-- One row per chat message. Viewers don't sign in: `sender` is a scrambled
-- per-browser id, used only to slow down spam and to block someone.
create table if not exists public.stream_messages (
  id uuid primary key default gen_random_uuid(),
  stream_id uuid not null references public.streams(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24),
  body text not null check (char_length(body) between 1 and 300),
  sender text not null,
  created_at timestamptz not null default now()
);

create index if not exists stream_messages_stream_idx
  on public.stream_messages (stream_id, created_at desc);
create index if not exists stream_messages_sender_idx
  on public.stream_messages (sender, created_at desc);

-- Anyone may read chat (it is public on the stream site), but never the
-- `sender` column, and nobody writes except the stream site's server.
alter table public.stream_messages enable row level security;
drop policy if exists "chat is public to read" on public.stream_messages;
create policy "chat is public to read" on public.stream_messages
  for select to anon, authenticated using (true);
revoke all on public.stream_messages from anon, authenticated;
grant select (id, stream_id, name, body, created_at)
  on public.stream_messages to anon, authenticated;

-- People blocked from chatting, by the same scrambled id.
create table if not exists public.stream_chat_blocks (
  sender text primary key,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);
alter table public.stream_chat_blocks enable row level security;
revoke all on public.stream_chat_blocks from anon, authenticated;

-- New and removed messages reach viewers instantly.
do $$
begin
  alter publication supabase_realtime add table public.stream_messages;
exception when duplicate_object then null;
end $$;
