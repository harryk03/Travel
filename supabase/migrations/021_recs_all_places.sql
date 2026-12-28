-- 021: the recs page also lists every other saved place (after the recommended ones), with a flag for which are
-- recommended. Same whitelist of fields as 020; stays still never appear. Only the function changes. Safe to run twice.

create or replace function public.get_shared_recs(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'trip', jsonb_build_object('destination', t.destination, 'is_example', t.is_example),
    'places', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'category', p.category, 'custom_emoji', p.custom_emoji, 'custom_label', p.custom_label,
        'categories', p.categories, 'address', p.address, 'maps_url', p.maps_url, 'website', p.website,
        'lat', p.lat, 'lng', p.lng, 'hours', p.hours, 'recommended', p.recommended,
        'rec_top', p.recommended and p.rec_top,
        'rec_note', case when p.recommended then p.rec_note end,
        'rec_order', case when p.recommended then p.rec_order end,
        'rec_skip', case when p.recommended then p.rec_skip end)
        order by p.recommended desc, p.rec_top desc, p.name)
      from places p
      where p.trip_id = t.id
        and p.category <> 'stay' and not coalesce(p.categories, '[]'::jsonb) @> '[{"id":"stay"}]'::jsonb), '[]'::jsonb)
  )
  from trips t
  where t.recs_token = p_token and t.recs_enabled;
$$;
revoke all on function public.get_shared_recs(uuid) from public;
grant execute on function public.get_shared_recs(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
