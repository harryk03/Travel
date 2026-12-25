-- 019: some places don't need a map pin (a massage that comes to you, a gym whose spot isn't known yet).
-- places.no_pin keeps them out of the "no map pin" list under the map. Editable in Edit place.
-- Additive: one new column, default false; nothing else changes. Row-level security is unchanged. Safe to run twice.

alter table public.places add column if not exists no_pin boolean not null default false;

-- Mark the two places asked for (matched by id and name, in the Bali NYE trip only).
update public.places set no_pin = true
where trip_id = 'a0bc70d9-1853-45ee-99a6-7a94b8d6f591'
  and ((id = '1dd4bb99-5722-4955-963c-5fb94fe44372' and name ilike 'Blissful Massage%')
    or (id = '10ee36df-e890-4ecf-bd44-57133108f8f5' and name ilike 'Bayu Gym%'))
returning name, no_pin;

notify pgrst, 'reload schema';
