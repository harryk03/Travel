-- 025: keep a photo off the recs page (logos, menus, event and holiday promos, link-in-bio cards, blank images)
-- while it stays on the place in Trip HQ. Adds place_photos.recs_hidden; the photo count and photo loader skip those.
-- Safe to run twice.

alter table public.place_photos add column if not exists recs_hidden boolean not null default false;

create or replace function public.get_shared_recs(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'trip', jsonb_build_object('destination', t.destination, 'is_example', t.is_example),
    'places', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'category', p.category, 'custom_emoji', p.custom_emoji, 'custom_label', p.custom_label,
        'categories', p.categories, 'address', p.address, 'maps_url', p.maps_url, 'website', p.website,
        'lat', p.lat, 'lng', p.lng, 'hours', p.hours, 'branches', p.branches, 'recommended', p.recommended,
        'photo_count', (select count(*) from place_photos f where f.place_id = p.id and not f.recs_hidden),
        'rec_top', p.recommended and p.rec_top,
        'rec_note', case when p.recommended then p.rec_note end,
        'rec_order', case when p.recommended then p.rec_order end,
        'rec_skip', case when p.recommended then p.rec_skip end)
        order by p.recommended desc, p.rec_top desc, p.name)
      from places p
      where p.trip_id = t.id and public.on_recs_page(p)), '[]'::jsonb)
  )
  from trips t
  where t.recs_token = p_token and t.recs_enabled;
$$;
revoke all on function public.get_shared_recs(uuid) from public;
grant execute on function public.get_shared_recs(uuid) to anon, authenticated;

create or replace function public.get_recs_photos(p_token uuid, p_place uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'mime', f.mime, 'data', f.data) order by f.created_at), '[]'::jsonb)
  from trips t
  join places p on p.trip_id = t.id and p.id = p_place and public.on_recs_page(p)
  join place_photos f on f.place_id = p.id and not f.recs_hidden
  where t.recs_token = p_token and t.recs_enabled;
$$;
revoke all on function public.get_recs_photos(uuid, uuid) from public;
grant execute on function public.get_recs_photos(uuid, uuid) to anon, authenticated;

notify pgrst, 'reload schema';
