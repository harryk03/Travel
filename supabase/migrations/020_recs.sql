-- 020: a recommendations page for friends.
-- Members can mark a place "recommended" and add a short note, what to order and what to skip. The trip gets its
-- own recs link (separate from the itinerary share link), which anyone can open without an account.
-- Anonymous visitors still read NOTHING from tables: get_shared_recs() returns a fixed whitelist of fields for
-- recommended places only, never stays, private notes, photos, phone numbers, expenses or anyone's details.
-- Additive only: new columns with defaults; the share link (get_shared_trip) is unchanged. Safe to run twice.

alter table public.places add column if not exists recommended boolean not null default false;
alter table public.places add column if not exists rec_top boolean not null default false;
alter table public.places add column if not exists rec_note text;
alter table public.places add column if not exists rec_order text;
alter table public.places add column if not exists rec_skip text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'places_rec_ok') then
    alter table public.places add constraint places_rec_ok check (
      length(coalesce(rec_note, '')) <= 1000 and length(coalesce(rec_order, '')) <= 500 and length(coalesce(rec_skip, '')) <= 500);
  end if;
end $$;

alter table public.trips add column if not exists recs_token uuid not null default gen_random_uuid();
alter table public.trips add column if not exists recs_enabled boolean not null default true;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'trips_recs_token_key') then
    alter table public.trips add constraint trips_recs_token_key unique (recs_token);
  end if;
end $$;

-- Public read-only recs for friends. Whitelisted fields only; stays never appear even if ticked.
create or replace function public.get_shared_recs(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'trip', jsonb_build_object('destination', t.destination, 'is_example', t.is_example),
    'places', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'category', p.category, 'custom_emoji', p.custom_emoji, 'custom_label', p.custom_label,
        'categories', p.categories, 'address', p.address, 'maps_url', p.maps_url, 'website', p.website,
        'lat', p.lat, 'lng', p.lng, 'hours', p.hours,
        'rec_top', p.rec_top, 'rec_note', p.rec_note, 'rec_order', p.rec_order, 'rec_skip', p.rec_skip)
        order by p.rec_top desc, p.name)
      from places p
      where p.trip_id = t.id and p.recommended
        and p.category <> 'stay' and not coalesce(p.categories, '[]'::jsonb) @> '[{"id":"stay"}]'::jsonb), '[]'::jsonb)
  )
  from trips t
  where t.recs_token = p_token and t.recs_enabled;
$$;
revoke all on function public.get_shared_recs(uuid) from public;
grant execute on function public.get_shared_recs(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
