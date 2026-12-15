-- CombatPro — what each account is assigned to.
--
-- A promoter is assigned to promotions, a coach or gym owner to gyms, and
-- commission / sanctioning-body staff to the bodies they work for. Outside of
-- CombatPro staff, people only see what they are assigned to (plus whatever
-- the events they are on bring with them). Staff manage this in Admin → Users.

create table if not exists public.user_assignments (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('promotion', 'gym', 'commission', 'sanctioning_body')),
  target_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  unique (user_id, kind, target_id)
);

create index if not exists user_assignments_user_idx on public.user_assignments(user_id);
create index if not exists user_assignments_target_idx on public.user_assignments(kind, target_id);

-- No public access: the app reads and writes it on the server.
alter table public.user_assignments enable row level security;

-- Carry over what is already known: the gym picked at signup, and the
-- account of each promotion's point of contact.
insert into public.user_assignments (user_id, kind, target_id)
select g.user_id, 'gym', g.gym_id
from public.user_role_grants g
where g.gym_id is not null and g.status = 'approved'
on conflict do nothing;

insert into public.user_assignments (user_id, kind, target_id)
select pe.auth_user_id, 'promotion', pr.id
from public.promotions pr
join public.persons pe on pe.id = pr.contact_person_id
join public.profiles pf on pf.id = pe.auth_user_id
on conflict do nothing;
