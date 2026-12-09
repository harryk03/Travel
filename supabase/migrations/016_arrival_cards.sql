-- 016: a private place for each member to keep a copy of their own All Indonesia Arrival Card.
-- Only the person who uploaded a card can see, add or remove it: not other members, not the helper,
-- and never the share link (get_shared_trip is unchanged). Up to 4 files per person per trip.
-- Additive only: nothing existing changes. Safe to run twice.

create table if not exists public.arrival_cards (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (length(name) between 1 and 120),
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  data text not null check (length(data) between 100 and 4200000),   -- base64, about 3 MB max
  created_at timestamptz not null default now()
);
create index if not exists arrival_cards_owner on public.arrival_cards (trip_id, user_id, created_at);
alter table public.arrival_cards enable row level security;

drop policy if exists arrival_cards_select on public.arrival_cards;
drop policy if exists arrival_cards_insert on public.arrival_cards;
drop policy if exists arrival_cards_delete on public.arrival_cards;
create policy arrival_cards_select on public.arrival_cards for select to authenticated
  using (user_id = auth.uid() and public.is_member(trip_id));
create policy arrival_cards_insert on public.arrival_cards for insert to authenticated with check (
  user_id = auth.uid() and public.is_member(trip_id)
  and (select count(*) from public.arrival_cards a where a.trip_id = arrival_cards.trip_id and a.user_id = auth.uid()) < 4);
create policy arrival_cards_delete on public.arrival_cards for delete to authenticated
  using (user_id = auth.uid() and public.is_member(trip_id));
revoke all on public.arrival_cards from anon;
revoke update on public.arrival_cards from authenticated;
