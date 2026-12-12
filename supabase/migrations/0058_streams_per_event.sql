-- Each event gets its own page on the stream site, so several events can
-- stream at the same time. Safe to run more than once.
--
-- Before: at most one live stream in total.
-- After: at most one live stream per event.

drop index if exists public.streams_one_live;

create unique index if not exists streams_one_live_per_event
  on public.streams (event_id) where is_live;
