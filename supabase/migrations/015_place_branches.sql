-- 015: one place, several locations (e.g. a café chain with three spots).
-- Adds places.branches: a list of extra locations, each { label, lat, lng, maps_url, address }.
-- The place's own address / pin stay its main location. The list view shows the place once; the map shows a pin
-- for the main location and one for every branch, all opening the same place. Places are never on the share link.
-- Additive only: existing places get an empty list and nothing else changes. Safe to run twice.

create or replace function public.valid_branches(b jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(b) = 'array' and jsonb_array_length(b) <= 12 and not exists (
    select 1 from jsonb_array_elements(b) e
    where jsonb_typeof(e) <> 'object'
       or length(coalesce(e->>'label', '')) not between 1 and 60
       or (e ? 'lat' and jsonb_typeof(e->'lat') not in ('number', 'null'))
       or (e ? 'lng' and jsonb_typeof(e->'lng') not in ('number', 'null'))
       or (jsonb_typeof(e->'lat') = 'number' and abs((e->>'lat')::float8) > 90)
       or (jsonb_typeof(e->'lng') = 'number' and abs((e->>'lng')::float8) > 180)
       or (jsonb_typeof(e->'maps_url') = 'string' and e->>'maps_url' !~* '^https?://')
       or length(coalesce(e->>'maps_url', '')) > 2048
       or length(coalesce(e->>'address', '')) > 300
  );
$$;

alter table public.places add column if not exists branches jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'places_branches_ok') then
    alter table public.places add constraint places_branches_ok check (public.valid_branches(branches));
  end if;
end $$;

-- The helper may set the locations of a place it added, or of any place that has none yet. It never touches
-- the place's name, main pin or anything else.
create or replace function public.helper_set_branches(p_trip uuid, p_token text, p_place uuid, p_branches jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare p places;
begin
  perform helper_check(p_trip, p_token);
  select * into p from places where id = p_place and trip_id = p_trip for update;
  if p.id is null then raise exception 'place not found'; end if;
  if not coalesce(p.helper_added, false) and jsonb_array_length(p.branches) > 0 then
    raise exception 'that place already has locations you added';
  end if;
  if not public.valid_branches(p_branches) then raise exception 'locations must be a list of up to 12 { label, lat, lng, maps_url }'; end if;
  update places set branches = p_branches where id = p.id;
end $$;
revoke all on function public.helper_set_branches(uuid, text, uuid, jsonb) from public;
grant execute on function public.helper_set_branches(uuid, text, uuid, jsonb) to anon, authenticated;

-- The helper's read also says how many extra locations each place has.
create or replace function public.helper_inbox(p_trip uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform helper_check(p_trip, p_token);
  return jsonb_build_object(
    'trip', (select jsonb_build_object('name', name, 'destination', destination) from trips where id = p_trip),
    'inbox', coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'url', i.url, 'source', i.source, 'note', i.note, 'caption', i.caption,
        'name', i.name, 'address', i.address, 'phone', i.phone, 'maps_url', i.maps_url,
        'details', i.details, 'needs', i.needs, 'created_at', i.created_at,
        'files', (select count(*) from inbox_files f where f.inbox_id = i.id)) order by i.created_at)
      from inbox_items i where i.trip_id = p_trip and i.status = 'new'), '[]'::jsonb),
    'places', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'category', p.category,
        'helper_added', p.helper_added, 'address', p.address, 'lat', p.lat, 'lng', p.lng, 'phone', p.phone,
        'website', p.website, 'maps_url', p.maps_url, 'has_notes', nullif(trim(p.notes), '') is not null,
        'branches', jsonb_array_length(p.branches)) order by p.name)
      from places p where p.trip_id = p_trip), '[]'::jsonb));
end $$;

notify pgrst, 'reload schema';
