-- 022: friends can leave a note on any place on the recs page, without an account.
-- Notes go to friend_notes, which only the trip owner can read or delete (in Trip HQ, on that place).
-- They are never shown on the recs page or the share link. Friends write only through add_friend_note(), which
-- checks the recs link is on, the place is on the page (not a stay), the lengths, and a rate limit.
-- Additive only: a new table and a new function. Safe to run twice.

create table if not exists public.friend_notes (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips on delete cascade,
  place_id uuid not null references public.places on delete cascade,
  author text not null check (length(author) between 1 and 60),
  note text not null check (length(note) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists friend_notes_trip_idx on public.friend_notes (trip_id, created_at);

alter table public.friend_notes enable row level security;
revoke all on public.friend_notes from public, anon, authenticated;
grant select, delete on public.friend_notes to authenticated;
drop policy if exists friend_notes_owner_select on public.friend_notes;
create policy friend_notes_owner_select on public.friend_notes for select to authenticated using (public.is_owner(trip_id));
drop policy if exists friend_notes_owner_delete on public.friend_notes;
create policy friend_notes_owner_delete on public.friend_notes for delete to authenticated using (public.is_owner(trip_id));

create or replace function public.add_friend_note(p_token uuid, p_place uuid, p_author text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare tid uuid; a text := left(btrim(coalesce(p_author, '')), 60); n text := left(btrim(coalesce(p_note, '')), 1000);
begin
  select id into tid from trips where recs_token = p_token and recs_enabled;
  if tid is null then raise exception 'This recs link is switched off or has changed'; end if;
  if not exists (select 1 from places p where p.id = p_place and p.trip_id = tid
      and p.category <> 'stay' and not coalesce(p.categories, '[]'::jsonb) @> '[{"id":"stay"}]'::jsonb) then
    raise exception 'That place isn''t on this page';
  end if;
  if a = '' then raise exception 'Add your name'; end if;
  if n = '' then raise exception 'Write a note'; end if;
  -- Rate limits: the form is open to anyone with the link.
  perform pg_advisory_xact_lock(hashtextextended(tid::text, 22));
  if (select count(*) from friend_notes where trip_id = tid and created_at > now() - interval '1 hour') >= 30
     or (select count(*) from friend_notes where trip_id = tid and created_at > now() - interval '1 day') >= 100 then
    raise exception 'Lots of notes have come in. Try again a bit later';
  end if;
  if exists (select 1 from friend_notes where place_id = p_place and lower(author) = lower(a) and note = n) then
    return; -- the same note sent twice
  end if;
  insert into friend_notes (trip_id, place_id, author, note) values (tid, p_place, a, n);
end $$;
revoke all on function public.add_friend_note(uuid, uuid, text, text) from public;
grant execute on function public.add_friend_note(uuid, uuid, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
