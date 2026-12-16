-- CombatPro — undo for people taken off an event.
--
-- Whenever a fighter or official is removed from an event, the row that was
-- deleted is kept here, whole. The event's Fighters and Officials tabs list
-- them under "Removed" with a "Put back" button, which re-inserts the row
-- exactly as it was (same id, so matchmaking pairings line up again).
--
-- It is done with triggers so nothing can slip past it, whichever screen or
-- script does the removing.

create table if not exists public.event_removals (
  id uuid primary key default uuid_generate_v4(),
  event_id uuid not null references public.events(id) on delete cascade,
  kind text not null check (kind in ('fighter', 'official')),
  name text not null,
  row jsonb not null,
  removed_at timestamptz not null default now()
);

create index if not exists event_removals_event_idx
  on public.event_removals(event_id, kind, removed_at desc);

-- No public access: the app reads and writes it on the server.
alter table public.event_removals enable row level security;

create or replace function public.keep_event_removal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
  v_name text;
begin
  if tg_table_name = 'event_fighters' then
    v_kind := 'fighter';
    select full_name into v_name from fighters where id = old.fighter_id;
  else
    v_kind := 'official';
    select full_name into v_name from officials where id = old.official_id;
  end if;

  -- When the event or the person is itself being deleted there is nothing to
  -- put back, so nothing is kept.
  if v_name is null or not exists (select 1 from events where id = old.event_id) then
    return old;
  end if;

  insert into event_removals (event_id, kind, name, row)
  values (old.event_id, v_kind, v_name, to_jsonb(old));
  return old;
end;
$$;

drop trigger if exists keep_removed_event_fighter on public.event_fighters;
create trigger keep_removed_event_fighter
  before delete on public.event_fighters
  for each row execute function public.keep_event_removal();

drop trigger if exists keep_removed_event_official on public.event_officials;
create trigger keep_removed_event_official
  before delete on public.event_officials
  for each row execute function public.keep_event_removal();
