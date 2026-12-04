-- CombatPro — "Additional info" on a public sign-up: anything the fighter or
-- their coach wants the promoter to know (training experience, fights not in
-- their record, and so on). Copied to the roster entry's note when accepted.
alter table public.event_registrations
  add column if not exists additional_info text;
