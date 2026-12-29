export type Role = 'owner' | 'member';
export type Status = 'confirmed' | 'tentative';
export type ItemKind = 'flight' | 'stay' | 'activity' | 'event' | 'food' | 'transport' | 'other';
export type PlaceCategory = 'gym' | 'cafe' | 'restaurant' | 'stay' | 'beach_club' | 'nightlife' | 'activity' | 'spa' | 'wellness_club' | 'other' | 'custom';

/** One category a place belongs to (migration 018). A custom one carries its own emoji and name. */
export interface PlaceCat {
  id: PlaceCategory;
  emoji?: string;
  label?: string;
}
export type Currency = 'AUD' | 'IDR';

export interface Trip {
  id: string;
  name: string;
  destination: string | null;
  start_date: string | null; // YYYY-MM-DD
  end_date: string | null;
  is_example: boolean;
  invite_code: string;
  share_token: string;
  share_enabled: boolean;
  /** Migration 020: the recs link for friends (separate from the itinerary share link). Undefined until it has run. */
  recs_token?: string;
  recs_enabled?: boolean;
}

export interface Member {
  trip_id: string;
  user_id: string;
  role: Role;
  display_name: string;
}

export interface Traveller {
  id: string;
  trip_id: string;
  name: string;
  user_id: string | null;
  /** Personal dates; null means the trip's own dates. */
  arrive_on?: string | null;
  leave_on?: string | null;
}

export interface Place {
  id: string;
  trip_id: string;
  name: string;
  category: PlaceCategory;
  address: string | null;
  maps_url: string | null;
  lat: number | null;
  lng: number | null;
  notes: string | null;
  /** The Instagram/TikTok post this place came from. Members only. */
  source_url?: string | null;
  /** Phone or WhatsApp number (migration 008). Members only. */
  phone?: string | null;
  /** Added by the Claude helper rather than a person (migration 008). */
  helper_added?: boolean;
  /** Migration 010: the place's own website, and a custom category (category 'custom'). */
  website?: string | null;
  custom_emoji?: string | null;
  custom_label?: string | null;
  /** Migration 015: extra locations of the same place (e.g. a café with three spots). The address and pin above
   *  stay the main one. Undefined until the migration has run. */
  branches?: PlaceBranch[];
  /** Migration 018: every category the place belongs to, main one first. Undefined until the migration has run;
   *  category / custom_* above always match the first entry. */
  categories?: PlaceCat[];
  /** Migration 019: doesn't need a map pin (comes to you, or the spot isn't known). Kept out of the no-pin list. */
  no_pin?: boolean;
  /** Migration 017: opening hours, null when unknown. Undefined until the migration has run. */
  hours?: PlaceHours | null;
  /** Migration 020: shown on the public recs page, with the notes below. Undefined until the migration has run. */
  recommended?: boolean;
  rec_top?: boolean;
  /** Why it's worth going (shown to friends; separate from the members-only notes). */
  rec_note?: string | null;
  /** What to order / do. */
  rec_order?: string | null;
  /** What to skip. */
  rec_skip?: string | null;
  /** Migration 023: kept off the recs page (still in the trip's own list). */
  recs_hidden?: boolean;
}

/** Opening hours (migration 017). `days` is Monday first; each day is a list of [open, close] in "HH:MM",
 *  [] when closed. A close at or before the open runs past midnight; ["00:00", "24:00"] is open all day. */
export interface PlaceHours {
  days?: [string, string][][];
  status?: 'temporarily_closed' | 'permanently_closed';
  /** IANA time zone the times are in, e.g. "Asia/Makassar" for Bali. */
  tz?: string;
  source?: string;
  /** YYYY-MM-DD the hours were last checked. */
  checked?: string;
  note?: string;
}

/** One more location of a place: its own pin on the map, same place everywhere else. */
export interface PlaceBranch {
  label: string;
  lat: number | null;
  lng: number | null;
  maps_url?: string | null;
  address?: string | null;
}

/** A member's own copy of their arrival card (migration 016). Only they can see it. */
export interface ArrivalCard {
  id: string;
  name: string;
  mime: string;
  created_at: string;
  data?: string;
}

export interface Item {
  id: string;
  trip_id: string;
  day: string;
  end_day: string | null;
  kind: ItemKind;
  title: string;
  start_time: string | null; // HH:MM[:SS]
  end_time: string | null;
  status: Status;
  location_name: string | null;
  address: string | null;
  maps_url: string | null;
  lat: number | null;
  lng: number | null;
  place_id: string | null;
  notes: string | null;
  private_notes: string | null;
  booking_ref: string | null;
  position: number;
  /** Traveller ids who can see this plan; null = everyone in the trip. Enforced by the database. */
  visible_to?: string[] | null;
  /** Public listing page (Airbnb, Booking.com…) and the reservation page. Members only. */
  listing_url?: string | null;
  booking_url?: string | null;
}

export interface Share {
  traveller_id: string;
  amount: number;
}

export interface Expense {
  id: string;
  trip_id: string;
  kind: 'expense' | 'repayment';
  description: string;
  amount: number;
  currency: Currency;
  paid_by: string;
  split_type: 'equal' | 'custom';
  shares: Share[];
  spent_on: string;
  created_at?: string;
  /** Only the payer and the people it's split between can see it; left out of group totals. Enforced by the database. */
  is_private?: boolean;
}

export interface InboxItem {
  id: string;
  trip_id: string;
  url: string;
  source: 'instagram' | 'tiktok' | 'other';
  note: string | null;
  caption: string | null;
  status: 'new' | 'added' | 'dismissed';
  place_id: string | null;
  created_at: string;
  // Migration 008: details pulled from what was shared, what you found, and what the helper still needs.
  name?: string | null;
  address?: string | null;
  phone?: string | null;
  maps_url?: string | null;
  details?: string | null;
  needs?: string | null;
}

/** A photo on a saved place (migration 012). `thumb` is a small preview; `data` is loaded only when needed. */
export interface PlacePhoto {
  id: string;
  place_id: string;
  mime: string;
  thumb: string;
  data?: string;
  source_url?: string | null;
}

/** A screenshot attached to an inbox item. `data` is base64, loaded only when needed. */
export interface InboxFile {
  id: string;
  inbox_id: string;
  mime: string;
  data?: string;
}

/** A note a friend left on a place from the recs page (migration 022). Only the trip owner can read it. */
export interface FriendNote {
  id: string;
  place_id: string;
  author: string;
  note: string;
  created_at: string;
}

export interface TripData {
  trip: Trip;
  members: Member[];
  travellers: Traveller[];
  places: Place[];
  items: Item[];
  expenses: Expense[];
  /** Shared-post inbox. Undefined when the database doesn't have it yet (migration 007). */
  inbox?: InboxItem[];
  /** Screenshot ids per inbox item. Undefined until migration 008 has run (hides the details features). */
  inboxFiles?: InboxFile[];
  /** True once migration 010 has run: websites, the Spa category and custom categories can be saved. */
  placeExtras?: boolean;
  /** Photo thumbnails per place. Undefined until migration 012 has run (hides the photo features). */
  placePhotos?: PlacePhoto[];
  /** Notes friends left on the recs page. Owner only; undefined until migration 022 has run. */
  friendNotes?: FriendNote[];
}

/** What external friends see. Mirrors get_shared_trip() in supabase/schema.sql. */
export type SharedItem = Pick<Item, 'id' | 'day' | 'end_day' | 'kind' | 'title' | 'start_time' | 'end_time' | 'status' |
  'location_name' | 'address' | 'maps_url' | 'lat' | 'lng' | 'notes' | 'position'>;
export interface SharedTrip {
  trip: Pick<Trip, 'name' | 'destination' | 'start_date' | 'end_date' | 'is_example'>;
  items: SharedItem[];
}

/** What friends see on the recs page. Mirrors get_shared_recs() in supabase/migrations/020_recs.sql. */
export type SharedRec = Pick<Place, 'id' | 'name' | 'category' | 'custom_emoji' | 'custom_label' | 'categories' | 'address' |
  'maps_url' | 'website' | 'lat' | 'lng' | 'hours' | 'branches' | 'recommended' | 'rec_top' | 'rec_note' | 'rec_order' | 'rec_skip'> & {
  /** Migration 023: how many photos the place has (they load when it's opened). */
  photo_count?: number;
};
export interface SharedRecs {
  trip: Pick<Trip, 'destination' | 'is_example'>;
  places: SharedRec[];
}

export type EditableTable = 'items' | 'places' | 'expenses' | 'travellers';

export interface User {
  id: string;
  email: string;
  name: string;
}

export const KIND_META: Record<ItemKind, { emoji: string; label: string }> = {
  flight: { emoji: '✈️', label: 'Flight' },
  stay: { emoji: '🏨', label: 'Accommodation' },
  activity: { emoji: '🌋', label: 'Activity' },
  event: { emoji: '🎉', label: 'Event' },
  food: { emoji: '🍽️', label: 'Food & drink' },
  transport: { emoji: '🛵', label: 'Transport' },
  other: { emoji: '📌', label: 'Other' },
};

export const CATEGORY_META: Record<PlaceCategory, { emoji: string; label: string; kind: ItemKind }> = {
  cafe: { emoji: '☕', label: 'Cafés', kind: 'food' },
  restaurant: { emoji: '🍽️', label: 'Restaurants', kind: 'food' },
  beach_club: { emoji: '🏖️', label: 'Beach clubs', kind: 'activity' },
  nightlife: { emoji: '🍸', label: 'Nightlife', kind: 'event' },
  activity: { emoji: '🌋', label: 'Activities', kind: 'activity' },
  gym: { emoji: '🏋️', label: 'Gyms', kind: 'activity' },
  spa: { emoji: '💆', label: 'Spas', kind: 'activity' },
  wellness_club: { emoji: '🧖', label: 'Wellness clubs', kind: 'activity' },
  stay: { emoji: '🏨', label: 'Accommodation', kind: 'stay' },
  other: { emoji: '📍', label: 'Other', kind: 'other' },
  custom: { emoji: '⭐', label: 'Custom', kind: 'activity' },
};

/** One category, ready to show: its filter key, emoji, name and itinerary kind. */
export interface CatInfo { key: string; emoji: string; label: string; kind: ItemKind; cat: PlaceCat }

/** Filter key: the built-in id, or "custom:<name>" for a custom category (names compared without case). */
export function catKey(c: PlaceCat): string {
  return c.id === 'custom' && c.label ? `custom:${c.label.trim().toLowerCase()}` : c.id;
}

export function catInfo(c: PlaceCat): CatInfo {
  if (c.id === 'custom' && c.emoji && c.label) return { key: catKey(c), emoji: c.emoji, label: c.label.trim(), kind: 'activity', cat: c };
  const m = CATEGORY_META[c.id] ?? CATEGORY_META.other;
  return { key: catKey(c), ...m, cat: c };
}

type Catted = Pick<Place, 'category' | 'custom_emoji' | 'custom_label'> & { categories?: PlaceCat[] };

/** Every category of a place, main one first: its list (migration 018), or else its single category. No repeats. */
export function placeCats(p: Catted): CatInfo[] {
  const list: PlaceCat[] = Array.isArray(p.categories) && p.categories.length
    ? p.categories
    : [p.category === 'custom' && p.custom_emoji && p.custom_label ? { id: 'custom', emoji: p.custom_emoji, label: p.custom_label } : { id: p.category }];
  const seen = new Set<string>();
  return list.map(catInfo).filter((c) => (seen.has(c.key) ? false : (seen.add(c.key), true)));
}

/** Emoji, name and itinerary kind for a place: its main category. */
export function placeMeta(p: Catted): { emoji: string; label: string; kind: ItemKind } {
  return placeCats(p)[0];
}

/** The filter keys of every category the place belongs to. */
export function placeKeys(p: Catted): string[] {
  return placeCats(p).map((c) => c.key);
}
