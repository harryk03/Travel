-- 023: tap a place on the recs page to see its details: other locations, the full week's hours and its photos.
-- get_shared_recs adds each place's other locations (branches) and how many photos it has. Photos load one place at
-- a time through get_recs_photos(), only for a place that is on the page (link on, not a stay).
-- Still never shown: the group's own notes, phone numbers, posts, plans, expenses or friends' notes.
-- Also adds places.recs_hidden: keep a place off the recs page while it stays in the trip's own list (Edit place).
-- Safe to run twice.

alter table public.places add column if not exists recs_hidden boolean not null default false;

-- Which places friends see. Never stays or hidden places. Shops and spas (by main category) only when recommended,
-- because they're down to personal taste.
create or replace function public.on_recs_page(p public.places) returns boolean
language sql stable set search_path = public as $$
  select not p.recs_hidden
    and p.category <> 'stay' and not coalesce(p.categories, '[]'::jsonb) @> '[{"id":"stay"}]'::jsonb
    and (p.recommended or not (p.category = 'spa'
      or (p.category = 'custom' and lower(coalesce(p.custom_label, '')) in ('shopping', 'custom leather goods'))));
$$;

create or replace function public.get_shared_recs(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'trip', jsonb_build_object('destination', t.destination, 'is_example', t.is_example),
    'places', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'category', p.category, 'custom_emoji', p.custom_emoji, 'custom_label', p.custom_label,
        'categories', p.categories, 'address', p.address, 'maps_url', p.maps_url, 'website', p.website,
        'lat', p.lat, 'lng', p.lng, 'hours', p.hours, 'branches', p.branches, 'recommended', p.recommended,
        'photo_count', (select count(*) from place_photos f where f.place_id = p.id),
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
  join place_photos f on f.place_id = p.id
  where t.recs_token = p_token and t.recs_enabled;
$$;
revoke all on function public.get_recs_photos(uuid, uuid) from public;
grant execute on function public.get_recs_photos(uuid, uuid) to anon, authenticated;

-- Friends can only leave notes on places that are on the page.
create or replace function public.add_friend_note(p_token uuid, p_place uuid, p_author text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare tid uuid; a text := left(btrim(coalesce(p_author, '')), 60); n text := left(btrim(coalesce(p_note, '')), 1000);
begin
  select id into tid from trips where recs_token = p_token and recs_enabled;
  if tid is null then raise exception 'This recs link is switched off or has changed'; end if;
  if not exists (select 1 from places p where p.id = p_place and p.trip_id = tid and public.on_recs_page(p)) then
    raise exception 'That place isn''t on this page';
  end if;
  if a = '' then raise exception 'Add your name'; end if;
  if n = '' then raise exception 'Write a note'; end if;
  perform pg_advisory_xact_lock(hashtextextended(tid::text, 22));
  if (select count(*) from friend_notes where trip_id = tid and created_at > now() - interval '1 hour') >= 30
     or (select count(*) from friend_notes where trip_id = tid and created_at > now() - interval '1 day') >= 100 then
    raise exception 'Lots of notes have come in. Try again a bit later';
  end if;
  if exists (select 1 from friend_notes where place_id = p_place and lower(author) = lower(a) and note = n) then
    return;
  end if;
  insert into friend_notes (trip_id, place_id, author, note) values (tid, p_place, a, n);
end $$;
revoke all on function public.add_friend_note(uuid, uuid, text, text) from public;
grant execute on function public.add_friend_note(uuid, uuid, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
