-- 024: a place is on the recs page only if it has a Google Maps link (so every place opens in Google Maps).
-- Same rules as 023 otherwise. Only the rule function changes. Safe to run twice.

create or replace function public.on_recs_page(p public.places) returns boolean
language sql stable set search_path = public as $$
  select not p.recs_hidden
    and p.maps_url is not null and p.maps_url ~* '^https?://([a-z0-9-]+\.)*(google\.[a-z.]+/maps|maps\.google\.[a-z.]+|goo\.gl|maps\.app\.goo\.gl)'
    and p.category <> 'stay' and not coalesce(p.categories, '[]'::jsonb) @> '[{"id":"stay"}]'::jsonb
    and (p.recommended or not (p.category = 'spa'
      or (p.category = 'custom' and lower(coalesce(p.custom_label, '')) in ('shopping', 'custom leather goods'))));
$$;
