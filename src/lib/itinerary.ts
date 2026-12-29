import { addDays, dayRange, todayISO } from './dates';
import type { Item, Place, SharedItem, SharedRecs, SharedTrip, Traveller, Trip, TripData } from './types';
import { placeKeys } from './types';

type AnyItem = Item | SharedItem;

export function sortItems<T extends AnyItem>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.position - b.position));
}

/**
 * Move a plan one step up (-1) or down (1) among the plans on its own day. Returns the two plans with their new
 * positions to save, or null at either end. Ties are broken so the order always changes.
 */
export function swapWithNeighbour<T extends AnyItem>(all: T[], item: T, dir: -1 | 1): [T, T] | null {
  const day = sortItems(all.filter((i) => i.day === item.day));
  const idx = day.findIndex((i) => i.id === item.id);
  const other = day[idx + dir];
  if (idx < 0 || !other) return null;
  const a = other.position === item.position ? item.position + dir : other.position;
  return [{ ...item, position: a }, { ...other, position: item.position }];
}

/** Last night of a stay (check-out day minus one, or the check-in day if no check-out set). */
export function lastNight(s: AnyItem): string {
  return s.end_day && s.end_day > s.day ? addDays(s.end_day, -1) : s.day;
}

export function staysOn<T extends AnyItem>(items: T[], day: string): T[] {
  return items.filter((i) => i.kind === 'stay' && i.day <= day && day <= lastNight(i));
}

export function currentAndUpcomingStays<T extends AnyItem>(items: T[], today = todayISO()): { current: T[]; upcoming: T[] } {
  const stays = sortItems(items.filter((i) => i.kind === 'stay'));
  return {
    current: stays.filter((s) => s.day <= today && today <= lastNight(s)),
    upcoming: stays.filter((s) => s.day > today),
  };
}

/** Days to show: the trip range plus any day that has items outside it. */
export function tripDays(start: string | null, end: string | null, items: AnyItem[]): string[] {
  const set = new Set<string>(start ? dayRange(start, end ?? start) : []);
  for (const i of items) set.add(i.day);
  if (set.size === 0) set.add(todayISO());
  return [...set].sort();
}

/** Position for a new item: slotted by start time among that day's timed items, otherwise at the end. */
export function newPosition(dayItems: AnyItem[], startTime: string | null): number {
  const sorted = [...dayItems].sort((a, b) => a.position - b.position);
  if (sorted.length === 0) return 1;
  if (startTime) {
    const idx = sorted.findIndex((i) => i.start_time && i.start_time > startTime);
    if (idx === 0) return sorted[0].position - 1;
    if (idx > 0) return (sorted[idx - 1].position + sorted[idx].position) / 2;
  }
  return sorted[sorted.length - 1].position + 1;
}

/**
 * Client-side mirror of get_shared_trip() for demo mode only.
 * In cloud mode the database function is the enforcement point.
 */
export function toShared(data: TripData): SharedTrip {
  const { name, destination, start_date, end_date, is_example } = data.trip;
  return {
    trip: { name, destination, start_date, end_date, is_example },
    items: sortItems(data.items.filter((i) => !i.visible_to)).map((i) => ({
      id: i.id, day: i.day, end_day: i.end_day, kind: i.kind, title: i.title,
      start_time: i.start_time, end_time: i.end_time, status: i.status,
      location_name: i.location_name, address: i.address, maps_url: i.maps_url,
      lat: i.lat, lng: i.lng, notes: i.notes, position: i.position,
    })),
  };
}

/** True once migration 020 has run (or in the demo): places can be recommended and the trip has a recs link. */
export function recsReady(mode: 'cloud' | 'demo', data: { trip: { recs_token?: string }; places: Array<{ recommended?: boolean }> }): boolean {
  return mode === 'demo' || typeof data.trip.recs_token === 'string' || data.places.some((p) => typeof p.recommended === 'boolean');
}

/** True for a Google Maps link (migration 024: the recs page only lists places that have one). */
export function isGoogleMaps(url: string | null | undefined): boolean {
  return Boolean(url && /^https?:\/\/([a-z0-9-]+\.)*(google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|goo\.gl|maps\.app\.goo\.gl)/i.test(url));
}

/** Mirror of on_recs_page() (migration 023): never stays or hidden places; shops and spas only when recommended. */
export function onRecsPage(p: Place): boolean {
  if (p.recs_hidden || placeKeys(p).includes('stay') || !isGoogleMaps(p.maps_url)) return false;
  const shop = p.category === 'custom' && ['shopping', 'custom leather goods'].includes((p.custom_label ?? '').toLowerCase());
  return Boolean(p.recommended) || !(p.category === 'spa' || shop);
}

/**
 * Client-side mirror of get_shared_recs() for demo mode only (and the count in Share recs).
 * Every saved place except stays: recommended ones first (top picks first), then the rest, by name.
 * Only the whitelisted fields; the recs notes only on recommended places.
 */
export function toRecs(data: TripData): SharedRecs {
  const { destination, is_example } = data.trip;
  const places = data.places
    .filter(onRecsPage)
    .sort((a, b) => Number(Boolean(b.recommended)) - Number(Boolean(a.recommended))
      || Number(Boolean(b.recommended && b.rec_top)) - Number(Boolean(a.recommended && a.rec_top)) || a.name.localeCompare(b.name))
    .map((p) => {
      const rec = Boolean(p.recommended);
      return {
        id: p.id, name: p.name, category: p.category, custom_emoji: p.custom_emoji ?? null, custom_label: p.custom_label ?? null,
        categories: p.categories, address: p.address, maps_url: p.maps_url, website: p.website ?? null,
        lat: p.lat, lng: p.lng, hours: p.hours ?? null, branches: p.branches ?? [], recommended: rec,
        photo_count: (data.placePhotos ?? []).filter((ph) => ph.place_id === p.id).length,
        rec_top: rec && Boolean(p.rec_top), rec_note: rec ? p.rec_note ?? null : null,
        rec_order: rec ? p.rec_order ?? null : null, rec_skip: rec ? p.rec_skip ?? null : null,
      };
    });
  return { trip: { destination, is_example }, places };
}

/** A traveller's own dates, falling back to the trip's. */
export function personalRange(trip: Pick<Trip, 'start_date' | 'end_date'>, t?: Pick<Traveller, 'arrive_on' | 'leave_on'> | null) {
  const start = t?.arrive_on || trip.start_date;
  const end = t?.leave_on || trip.end_date;
  return { start, end, custom: !!(t && ((t.arrive_on && t.arrive_on !== trip.start_date) || (t.leave_on && t.leave_on !== trip.end_date))) };
}

/** Plans that touch the given dates. A stay counts if any of its nights falls inside. */
export function itemsInRange<T extends Item | SharedItem>(items: T[], start: string | null, end: string | null): T[] {
  if (!start && !end) return items;
  return items.filter((i) => {
    const last = i.kind === 'stay' ? lastNight(i) : i.end_day ?? i.day;
    return (!start || last >= start) && (!end || i.day <= end);
  });
}
