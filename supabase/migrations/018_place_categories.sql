-- 018: a place can belong to several categories (e.g. Café + Restaurant, Padel + Gym + Wellness club).
--
-- places.categories is the list, in order, each one { "id": <category> } or, for a custom category,
-- { "id": "custom", "emoji": "🎾", "label": "Padel" }. The first one is the place's main category.
-- The existing category / custom_emoji / custom_label columns stay, always matching the first entry, so
-- the helper, older app versions and anything else that reads them keep working unchanged.
--
-- Additive only: no place is added, removed or duplicated, and no other column changes. Every existing
-- place gets a one-item list made from its current category. Adds the "wellness_club" category.
-- Row-level security is unchanged (same table, same policies). Safe to run twice.

-- 1. Allow the new built-in category in the main-category column.
alter table public.places drop constraint if exists places_category_check;
alter table public.places add constraint places_category_check check (category in
  ('gym', 'cafe', 'restaurant', 'stay', 'beach_club', 'nightlife', 'activity', 'spa', 'wellness_club', 'other', 'custom'));

-- 2. What a valid list looks like: 1 to 12 entries, known categories, customs with an emoji and a name, no repeats.
create or replace function public.valid_place_categories(c jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(c) = 'array' and jsonb_array_length(c) between 1 and 12
    and not exists (
      select 1 from jsonb_array_elements(c) e
      where jsonb_typeof(e) <> 'object'
         or coalesce(e->>'id', '') not in ('gym', 'cafe', 'restaurant', 'stay', 'beach_club', 'nightlife', 'activity', 'spa', 'wellness_club', 'other', 'custom')
         or (e->>'id' = 'custom' and (length(coalesce(e->>'emoji', '')) not between 1 and 16 or length(btrim(coalesce(e->>'label', ''))) not between 1 and 40))
         or (e->>'id' <> 'custom' and (e ? 'emoji' or e ? 'label')))
    and (select count(*) from jsonb_array_elements(c)) = (select count(distinct case when e->>'id' = 'custom'
          then 'custom:' || lower(btrim(e->>'label')) else e->>'id' end) from jsonb_array_elements(c) e);
$$;

-- The one-entry list for a place's current single category.
create or replace function public.place_primary_category(cat text, emoji text, label text) returns jsonb
language sql immutable as $$
  select case when cat = 'custom' then jsonb_build_object('id', 'custom', 'emoji', emoji, 'label', btrim(label))
              else jsonb_build_object('id', cat) end;
$$;

-- 3. The column, filled for every existing place from its current category (nothing else is touched).
alter table public.places add column if not exists categories jsonb;
update public.places set categories = jsonb_build_array(public.place_primary_category(category, custom_emoji, custom_label))
where categories is null or categories = '[]'::jsonb;
alter table public.places alter column categories set default '[]'::jsonb;
alter table public.places alter column categories set not null;

-- 4. Keep the list and the main-category columns in step, whoever writes the place:
--    - a write that sets the list (the app) sets the main category from its first entry;
--    - a write that only sets the main category (the helper, or an older app) puts it first in the list,
--      keeping any other categories the place already had.
create or replace function public.places_sync_categories() returns trigger
language plpgsql as $$
declare first jsonb; prim jsonb;
begin
  prim := public.place_primary_category(new.category, new.custom_emoji, new.custom_label);
  if tg_op = 'UPDATE' and new.categories is not distinct from old.categories
     and (new.category, new.custom_emoji, new.custom_label) is distinct from (old.category, old.custom_emoji, old.custom_label) then
    -- main category changed on its own: it becomes the first entry, the rest stay (without repeating it)
    new.categories := jsonb_build_array(prim) || coalesce((
      select jsonb_agg(e order by n) from jsonb_array_elements(old.categories) with ordinality as t(e, n)
      where n > 1 and e <> prim), '[]'::jsonb);
  elsif new.categories is null or new.categories = '[]'::jsonb then
    new.categories := jsonb_build_array(prim);
  else
    first := new.categories -> 0;
    new.category := first->>'id';
    new.custom_emoji := case when first->>'id' = 'custom' then first->>'emoji' else null end;
    new.custom_label := case when first->>'id' = 'custom' then btrim(first->>'label') else null end;
  end if;
  return new;
end $$;
drop trigger if exists places_sync_categories on public.places;
create trigger places_sync_categories before insert or update on public.places
  for each row execute function public.places_sync_categories();

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'places_categories_ok') then
    alter table public.places add constraint places_categories_ok check (public.valid_place_categories(categories));
  end if;
end $$;

notify pgrst, 'reload schema';
