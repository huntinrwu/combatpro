-- CombatPro — how bouts on an event are scored, set once on the event.
-- Every new bout starts with it. A single bout can still differ (an
-- exhibition on an otherwise scored card), because bouts.scoring_mode stays
-- the value that counts for the bout.
--
-- 'non_scoring' is new: no judges' scorecards are kept. bouts.scoring_mode is
-- free text, so bouts need no change to hold it.
alter table public.events
  add column if not exists scoring_mode text;

do $$ begin
  alter table public.events
    add constraint events_scoring_mode_check
    check (scoring_mode is null or scoring_mode in ('10_point_must','points_based','non_scoring'));
exception when duplicate_object then null; end $$;
