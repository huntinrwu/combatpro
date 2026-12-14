-- CombatPro — bouts with no winner or loser (smokers, exhibitions).
-- The fighters still fought, so the bout goes in each fighter's history and
-- counts toward their experience, without touching their win-loss-draw record.
--
-- bouts.result and bouts.method are free text and need no change.

-- A fighter's history row for such a bout.
alter type fight_outcome add value if not exists 'exhibition';

-- How many of them a fighter has had. Kept beside the W-L-D counters and
-- moved the same way when a result is declared or cleared.
alter table public.fighters
  add column if not exists exhibitions integer not null default 0;
