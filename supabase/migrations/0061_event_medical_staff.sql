-- CombatPro — medical staff for an event.
--
-- The health people working the show: fight doctor, EMTs, paramedics, the
-- ambulance crew. They are typed in per event (name, what they do, a phone
-- number) rather than picked from the officials registry, since most of them
-- are hired for the night. Listed on the event's Officials tab.

create table if not exists public.event_medical_staff (
  id uuid primary key default uuid_generate_v4(),
  event_id uuid not null references public.events(id) on delete cascade,
  full_name text not null,
  role text not null,
  phone text,
  notes text,
  created_at timestamptz not null default now(),
  added_by uuid references public.profiles(id) on delete set null
);

create index if not exists event_medical_staff_event_idx
  on public.event_medical_staff(event_id);

-- No public access: the app reads and writes it on the server.
alter table public.event_medical_staff enable row level security;

-- Removing one can be undone like fighters and officials (see 0060).
alter table public.event_removals drop constraint if exists event_removals_kind_check;
alter table public.event_removals
  add constraint event_removals_kind_check check (kind in ('fighter', 'official', 'medical'));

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
  elsif tg_table_name = 'event_officials' then
    v_kind := 'official';
    select full_name into v_name from officials where id = old.official_id;
  else
    v_kind := 'medical';
    v_name := old.full_name;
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

drop trigger if exists keep_removed_event_medical_staff on public.event_medical_staff;
create trigger keep_removed_event_medical_staff
  before delete on public.event_medical_staff
  for each row execute function public.keep_event_removal();
