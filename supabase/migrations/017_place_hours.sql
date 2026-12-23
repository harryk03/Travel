-- 017: opening hours on places.
-- Adds places.hours (jsonb, null = unknown):
--   { "days": [ [[open, close], ...] x 7, Monday first ], "tz": "Asia/Makassar",
--     "source": "Google Maps", "checked": "YYYY-MM-DD", "note": "optional" }
-- Times are "HH:MM" 24-hour. A close at or before the open means it runs past midnight ("22:00"-"04:00");
-- "00:00"-"24:00" is open all day; [] is closed that day. Instead of days, "status" can say
-- "temporarily_closed" or "permanently_closed".
-- Additive only: existing places get null and nothing else changes. Safe to run twice.

create or replace function public.valid_hours(h jsonb) returns boolean
language sql immutable as $$
  select h is null or (
    jsonb_typeof(h) = 'object'
    and length(h::text) <= 4000
    and (not h ? 'status' or h->>'status' in ('temporarily_closed', 'permanently_closed'))
    and (not h ? 'days' or (
      jsonb_typeof(h->'days') = 'array' and jsonb_array_length(h->'days') = 7
      and not exists (
        select 1 from jsonb_array_elements(h->'days') as d(v)
        where jsonb_typeof(d.v) <> 'array' or jsonb_array_length(d.v) > 4 or exists (
          select 1 from jsonb_array_elements(d.v) as r(v)
          where jsonb_typeof(r.v) <> 'array' or jsonb_array_length(r.v) <> 2
             or coalesce(r.v->>0, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
             or coalesce(r.v->>1, '') !~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$'))))
    and (not h ? 'tz' or (jsonb_typeof(h->'tz') = 'string' and length(h->>'tz') <= 64))
    and (not h ? 'note' or (jsonb_typeof(h->'note') = 'string' and length(h->>'note') <= 200))
  );
$$;

alter table public.places add column if not exists hours jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'places_hours_ok') then
    alter table public.places add constraint places_hours_ok check (public.valid_hours(hours));
  end if;
end $$;

notify pgrst, 'reload schema';
