import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { decodeEntities } from '../../api/_inbox-extract.js';
import { fmtDay, fmtRange } from '../lib/dates';
import { DAY_NAMES, fmtHoursDay, hasDays, localNow, openState, zoneLabel } from '../lib/hours';
import { fmtPhone, makeThumb, shrinkImage, validPhone, waDigits } from '../lib/images';
import { extractUrl, isGoogleMapsUrl, parseMapsUrl, resolveShortLink, safeHttpUrl } from '../lib/maps';
import { CATEGORY_META, catInfo, catKey, placeCats, placeKeys, placeMeta, type CatInfo, type PlaceCat, type InboxFile, type InboxItem, type Item, type Place, type PlaceBranch, type PlaceCategory, type PlaceHours, type PlacePhoto } from '../lib/types';
import { Empty, Field, Icon, Segmented, Sheet, useTrip } from '../ui';
import type { Pin } from './PlacesMap';
import { BookingLinks, MapLinks } from './ItemCard';
import { RecsShareSheet } from './Settings';
import { recsReady } from '../lib/itinerary';

// Built-in categories you can pick (custom ones come from your own places). Spa needs migration 010;
// Wellness club needs migration 018 (several categories per place).
const CATS = (Object.keys(CATEGORY_META) as PlaceCategory[]).filter((c) => c !== 'custom');
const pickable = (extras: boolean, multi: boolean) => CATS.filter((c) => (extras || c !== 'spa') && (multi || c !== 'wellness_club'));
/** Several categories per place: on once migration 018 has run (or in the demo). */
const multiOn = (mode: string, places: Place[]) => mode === 'demo' || places.some((p) => Array.isArray(p.categories));
const FILTER_KEY = 'triphq-places-filters';
/** Lower-case without accents, for search. */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function savedFilters(): string[] {
  try { const v = JSON.parse(localStorage.getItem(FILTER_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
}
const QUICK_EMOJI = ['🎾', '🧘', '🏄', '🛍️', '🍹', '🎵', '📸', '🛵', '🍦', '🌅'];
// Leaflet and the map styles only download when someone opens the map.
const PlacesMap = lazy(() => import('./PlacesMap'));
const VIEW_KEY = 'triphq-places-view';
/** Our villas' marker on the map. */
const VILLA_EMOJI = '🏯';
const hasPin = (x: { lat: number | null; lng: number | null }) => x.lat != null && x.lng != null;
/** Extra locations (migration 015), if any. */
const branchesOf = (p: Place): PlaceBranch[] => (Array.isArray(p.branches) ? p.branches : []);
/** On the map at all: the main pin or any of its other locations. */
const onMap = (p: Place) => hasPin(p) || branchesOf(p).some(hasPin);
/** Belongs in the "no map pin" list: not on the map, and not marked as not needing a pin. */
const needsPin = (p: Place) => !onMap(p) && !p.no_pin;
/** "8–13 Dec" or "30 Dec – 2 Jan": short dates for a villa's map label. */
function stayDates(i: Item): string {
  const d = (x: string, o: Intl.DateTimeFormatOptions) => fmtDay(x, o);
  if (!i.end_day) return d(i.day, { day: 'numeric', month: 'short' });
  return i.day.slice(5, 7) === i.end_day.slice(5, 7)
    ? `${d(i.day, { day: 'numeric' })}–${d(i.end_day, { day: 'numeric', month: 'short' })}`
    : `${d(i.day, { day: 'numeric', month: 'short' })} – ${d(i.end_day, { day: 'numeric', month: 'short' })}`;
}
/** Map pins for other locations are "<place id>~<n>", so tapping one selects the same place. */
const placeIdOf = (pinId: string | null) => (pinId ? pinId.split('~')[0] : null);
function savedView(): 'list' | 'map' {
  try { return localStorage.getItem(VIEW_KEY) === 'map' ? 'map' : 'list'; } catch { return 'list'; }
}

function guessCategory(name: string, extras = false): PlaceCategory {
  const n = name.toLowerCase();
  if (/gym|fitness|crossfit|yoga/.test(n)) return 'gym';
  if (extras && /\bspa\b|massage|sauna|reflexology|facial|wellness/.test(n)) return 'spa';
  if (/caf[eé]|coffee|espresso|roast/.test(n)) return 'cafe';
  if (/beach club|beachclub/.test(n)) return 'beach_club';
  if (/bar|club|lounge|pub/.test(n)) return 'nightlife';
  if (/villa|hotel|resort|hostel|guesthouse|airbnb/.test(n)) return 'stay';
  if (/restaurant|warung|kitchen|grill|eat|bistro|pizza|sushi/.test(n)) return 'restaurant';
  if (/temple|waterfall|trek|surf|tour|park|rice|dive/.test(n)) return 'activity';
  return 'other';
}

export function Places() {
  const { data, editItem, offline, backend, act } = useTrip();
  // Category filters: none = All. Several = places in ANY of them. "villas" shows our booked stays instead.
  // Kept when switching List / Map, and on this device between visits.
  const [filters, setFiltersState] = useState<string[]>(savedFilters);
  const setFilters = (v: string[]) => { setFiltersState(v); try { localStorage.setItem(FILTER_KEY, JSON.stringify(v)); } catch { /* not saved */ } };
  const villasOn = filters.includes('villas');
  // Name search: instant, ignores case and accents ("cafe" finds "Café"), on top of the category filters.
  const [query, setQuery] = useState('');
  const q = fold(query.trim());
  const nameMatch = (name: string) => !q || fold(name).includes(q);
  const toggleFilter = (key: string) => {
    if (key === 'villas') return setFilters(villasOn ? [] : ['villas']);
    const rest = filters.filter((k) => k !== 'villas');
    setFilters(rest.includes(key) ? rest.filter((k) => k !== key) : [...rest, key]);
  };
  const [paste, setPaste] = useState('');
  const [recsOpen, setRecsOpen] = useState(false);
  const friendCount = (id: string) => (data.friendNotes ?? []).filter((n) => n.place_id === id).length;
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState('');
  const [form, setForm] = useState<Partial<Place> | null>(null);
  const [fromInbox, setFromInbox] = useState<string | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  const [view, setViewState] = useState<'list' | 'map'>(savedView);
  const setView = (v: 'list' | 'map') => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* not saved */ } };
  const [selected, setSelected] = useState<string | null>(null);
  const [pinFor, setPinFor] = useState<Place | null>(null);
  // The full listing of a place (read view). Kept by id so it shows fresh data after edits and realtime updates.
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = data.places.find((p) => p.id === detailId) ?? null;
  const thumbs = useMemo(() => {
    const m = new Map<string, PlacePhoto>();
    for (const ph of data.placePhotos ?? []) if (!m.has(ph.place_id)) m.set(ph.place_id, ph);
    return m;
  }, [data.placePhotos]);
  const inbox = data.inbox;
  const fresh = inbox?.filter((x) => x.status === 'new') ?? [];
  const dismissed = inbox?.filter((x) => x.status === 'dismissed') ?? [];
  const [detailsFor, setDetailsFor] = useState<InboxItem | null>(null);
  // Screenshots and details need migration 008; until it has run these stay hidden.
  const hasDetails = data.inboxFiles !== undefined;
  const fileCount = (id: string) => data.inboxFiles?.filter((f) => f.inbox_id === id).length ?? 0;
  const addFromInbox = async (x: InboxItem) => {
    const name = x.name ?? x.note ?? '';
    const isMapShare = Boolean(x.maps_url && x.maps_url === x.url);
    let parsed = x.maps_url ? parseMapsUrl(x.maps_url) : null;
    if (parsed && parsed.lat == null && backend.mode === 'cloud') {
      const full = await resolveShortLink(x.maps_url!);
      if (full) parsed = { ...(parseMapsUrl(full) ?? parsed), url: x.maps_url!, isShortLink: false };
    }
    setFromInbox(x.id);
    setForm({
      name: name || parsed?.name || '',
      category: guessCategory(`${name} ${x.note ?? ''} ${x.caption ?? ''} ${x.details ?? ''}`, Boolean(data.placeExtras)),
      address: x.address ?? null, phone: x.phone ?? null, maps_url: x.maps_url ?? null,
      lat: parsed?.lat ?? null, lng: parsed?.lng ?? null,
      notes: x.name && x.note && x.note !== x.name ? x.note : null,
      source_url: isMapShare ? null : x.url,
    });
  };
  const setStatus = (x: InboxItem, status: InboxItem['status']) =>
    act(() => backend.updateInbox(x.id, { status }), status === 'dismissed' ? 'Dismissed' : 'Back in the inbox');

  // One chip per category in use: built-ins in their usual order, then your custom ones. A place in several
  // categories counts once in each of them (All counts each place once).
  const groups = useMemo(() => {
    const m = new Map<string, { emoji: string; label: string; count: number }>();
    for (const c of CATS) m.set(c, { ...CATEGORY_META[c], count: 0 });
    for (const p of data.places) {
      for (const c of placeCats(p)) {
        const g = m.get(c.key) ?? { emoji: c.emoji, label: c.label, count: 0 };
        g.count += 1;
        m.set(c.key, g);
      }
    }
    return [...m.entries()].filter(([, g]) => g.count > 0);
  }, [data.places]);
  // A saved filter for a category no place has any more is dropped, so nothing filters invisibly.
  const activeFilters = filters.filter((k) => k === 'villas' || groups.some(([key]) => key === k));
  // Repair: villas and places that have a Google Maps link but no pin (e.g. a phone share link saved before
  // links were expanded). Fill in just the missing pin, once per item per visit; nothing else changes.
  const tried = useRef(new Set<string>());
  useEffect(() => {
    if (offline || backend.mode !== 'cloud') return;
    const todo = [
      ...data.items.filter((i) => i.kind === 'stay' && i.maps_url && i.lat == null).map((i) => ({ table: 'items' as const, row: i })),
      ...data.places.filter((p) => p.maps_url && p.lat == null && !p.no_pin).map((p) => ({ table: 'places' as const, row: p })),
    ].filter((x) => !tried.current.has(x.row.id)).slice(0, 12);
    if (!todo.length) return;
    todo.forEach((x) => tried.current.add(x.row.id));
    void (async () => {
      let pinned = 0;
      for (const { table, row } of todo) {
        const full = await resolveShortLink(row.maps_url!);
        const pin = full ? parseMapsUrl(full) : null;
        if (pin?.lat == null || pin.lng == null) continue;
        try { await backend.save(table, { ...row, lat: pin.lat, lng: pin.lng } as never); pinned++; } catch { /* leave it unpinned */ }
      }
      if (pinned) await act(async () => undefined, `${pinned} ${pinned === 1 ? 'pin' : 'pins'} added from Google Maps links`);
    })();
  }, [data.items, data.places, offline, backend, act]);

  // "Villa stays": our booked stays from the itinerary (not saved places), as cards and as the only map pins.
  const villas = useMemo(() => data.items.filter((i) => i.kind === 'stay').sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)), [data.items]);
  const catFilters = activeFilters.filter((k) => k !== 'villas');
  const inCats = villasOn ? [] : catFilters.length === 0 ? data.places : data.places.filter((p) => placeKeys(p).some((k) => catFilters.includes(k)));
  const shown = inCats.filter((p) => nameMatch(p.name));
  const shownVillas = villas.filter((v) => nameMatch(v.title));

  const fromLink = async () => {
    const url = extractUrl(paste);
    if (!url) return setHint('That doesn’t look like a link. You can add the place manually instead.');
    setBusy(true);
    setHint('');
    let parsed = parseMapsUrl(url);
    if (parsed && parsed.lat == null && backend.mode === 'cloud') {
      const full = await resolveShortLink(url);
      if (full) parsed = { ...(parseMapsUrl(full) ?? parsed), url, isShortLink: false };
    }
    setBusy(false);
    const name = parsed?.name ?? '';
    if (!isGoogleMapsUrl(url)) setHint('Not a Google Maps link, but you can still save it.');
    else if (!name && parsed?.lat == null) setHint('Couldn’t read details from that link. Fill in the name below.');
    setForm({ name, maps_url: url, lat: parsed?.lat ?? null, lng: parsed?.lng ?? null, category: guessCategory(name, Boolean(data.placeExtras)) });
    setPaste('');
  };

  const addToItinerary = (p: Place) =>
    editItem({
      title: p.name, kind: placeMeta(p).kind, location_name: p.name, address: p.address,
      maps_url: p.maps_url, lat: p.lat, lng: p.lng, place_id: p.id,
    });

  return (
    <div className="page">
      <div className="page-head">
        <h1>Saved places</h1>
        {recsReady(backend.mode, data) && (
          <button className="btn btn-ghost" onClick={() => setRecsOpen(true)}><Icon name="share" size={16} />Share recs</button>
        )}
      </div>

      <div className="place-search" role="search">
        <Icon name="search" size={18} />
        <input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setSelected(null); }} placeholder="Search places…"
          aria-label="Search places by name" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search"
          onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
        {query && <button type="button" className="icon-btn sm" aria-label="Clear search" onClick={() => setQuery('')}><Icon name="x" size={16} /></button>}
      </div>

      {q && inbox && fresh.length > 0 && (
        <p className="filter-note">Inbox ({fresh.length} new) is tucked away while you search · <button type="button" className="link-btn" onClick={() => setQuery('')}>Clear search</button></p>
      )}
      {!q && inbox && (fresh.length > 0 || (showDismissed && dismissed.length > 0)) && (
        <section className="inbox" aria-label="Inbox">
          <div className="section-head">
            <h2 className="section-title">Inbox</h2>
            <span className="section-meta">{fresh.length} new</span>
          </div>
          <div className="inbox-list">
            {fresh.map((x) => <InboxRow key={x.id} x={x} offline={offline} files={fileCount(x.id)} onAdd={() => void addFromInbox(x)}
              onDetails={hasDetails ? () => setDetailsFor(x) : undefined} onDismiss={() => setStatus(x, 'dismissed')} />)}
            {showDismissed && dismissed.map((x) => <InboxRow key={x.id} x={x} offline={offline} files={fileCount(x.id)} onRestore={() => setStatus(x, 'new')} />)}
          </div>
        </section>
      )}
      {!q && inbox && dismissed.length > 0 && (
        <button className="link-btn inbox-toggle" onClick={() => setShowDismissed(!showDismissed)}>
          {showDismissed ? 'Hide dismissed' : `Show dismissed (${dismissed.length})`}
        </button>
      )}

      <div className="view-row">
        <Segmented value={view} onChange={(v) => { setView(v); setSelected(null); }}
          options={[{ value: 'list', label: 'List' }, { value: 'map', label: 'Map' }]} />
      </div>

      <div className="chips" role="group" aria-label="Filter by category">
        <button className={activeFilters.length === 0 ? 'chip on' : 'chip'} aria-pressed={activeFilters.length === 0} onClick={() => { setFilters([]); setSelected(null); }}>All {data.places.length}</button>
        {villas.length > 0 && (
          <button className={villasOn ? 'chip on' : 'chip'} aria-pressed={villasOn} onClick={() => { toggleFilter('villas'); setSelected(null); }}>{VILLA_EMOJI} Villa stays {villas.length}</button>
        )}
        {groups.map(([key, g]) => (
          <button key={key} className={catFilters.includes(key) ? 'chip on' : 'chip'} aria-pressed={catFilters.includes(key)} onClick={() => { toggleFilter(key); setSelected(null); }}>
            {g.emoji} {g.label} {g.count}
          </button>
        ))}
      </div>
      {(catFilters.length > 0 || q) && !villasOn && (
        <p className="filter-note" aria-live="polite">
          {shown.length} {shown.length === 1 ? 'place' : 'places'}
          {q ? ` matching “${query.trim()}”` : ''}
          {catFilters.length > 0 ? ` in ${catFilters.length === 1 ? 'this category' : `any of these ${catFilters.length} categories`}` : ''}
          {catFilters.length > 0 && <>{' · '}<button type="button" className="link-btn" onClick={() => setFilters([])}>Clear filters</button></>}
        </p>
      )}

      {view === 'map' ? (
        <MapView places={shown} stays={shownVillas} filterKeys={catFilters}
          selected={selected} onSelect={setSelected} onOpen={(p) => setDetailId(p.id)} onPin={offline ? undefined : setPinFor} thumbs={thumbs} />
      ) : villasOn && q && shownVillas.length === 0 ? (
        <Empty emoji="🔍" title={`No villa stays match “${query.trim()}”`}><button className="link-btn" onClick={() => setQuery('')}>Clear search</button></Empty>
      ) : villasOn ? (
        <div className="place-grid">
          {shownVillas.map((v) => (
            <div key={v.id} className="card place-card villa-card" role={offline ? undefined : 'button'} tabIndex={offline ? undefined : 0}
              onClick={offline ? undefined : () => editItem(v)} onKeyDown={(e) => !offline && e.key === 'Enter' && editItem(v)}>
              <span className="place-thumb emoji">{VILLA_EMOJI}</span>
              <div className="place-main">
                <div className="item-title">{v.title}</div>
                <div className="item-sub">{fmtRange(v.day, v.end_day)}{v.location_name ? ` · ${v.location_name}` : ''}</div>
                <div className="item-notes">{v.status === 'confirmed' ? 'Booked' : 'To book'}{hasPin(v) ? '' : ' · not on the map yet: add its Google Maps link'}</div>
                <div className="item-foot" onClick={(e) => e.stopPropagation()}>
                  <MapLinks p={v} />
                  <BookingLinks item={v} />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : shown.length === 0 && q ? (
        <Empty emoji="🔍" title={`No places match “${query.trim()}”`}>
          <p className="muted small">{catFilters.length > 0 && inCats.length < data.places.length ? 'Only the selected categories were searched.' : 'Try part of the name, e.g. “bingin” or “cafe”.'}</p>
          <div className="btn-row center">
            <button className="btn btn-sm" onClick={() => setQuery('')}>Clear search</button>
            {catFilters.length > 0 && <button className="btn btn-sm" onClick={() => setFilters([])}>Search all categories</button>}
          </div>
        </Empty>
      ) : shown.length === 0 && catFilters.length > 0 ? (
        <Empty emoji="📍" title="No places in these categories"><button className="link-btn" onClick={() => setFilters([])}>Show all places</button></Empty>
      ) : shown.length === 0 ? (
        <Empty emoji="📍" title="No places saved yet">
          <p className="muted small">In Google Maps tap Share → Copy link, then paste it below.</p>
        </Empty>
      ) : (
        <div className="place-grid">
          {shown.map((p) => (
            <div key={p.id} className="card place-card" onClick={() => setDetailId(p.id)} role="button" tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && setDetailId(p.id)}>
              <PlaceThumb place={p} photo={thumbs.get(p.id)} />
              <div className="place-main">
                <div className="item-title">{p.name}</div>
                <CatBadges cats={placeCats(p)} />
                {(p.address || branchesOf(p).length > 0) && (
                  <div className="item-sub">{branchesOf(p).length > 0 ? `${branchesOf(p).length + 1} locations · ${[shortArea(p.address) || 'Main', ...branchesOf(p).map((b) => b.label)].join(', ')}` : p.address}</div>
                )}
                {p.recommended && <div className="rec-flag">★ {p.rec_top ? 'Top pick' : 'Recommended'}</div>}
                {friendCount(p.id) > 0 && <div className="rec-flag">💬 {friendCount(p.id) === 1 ? '1 note' : `${friendCount(p.id)} notes`} from friends</div>}
                {p.notes && <div className="item-notes">{p.notes}</div>}
                {p.helper_added && <div className="helper-meta">Added by Claude</div>}
                <div className="item-foot" onClick={(e) => e.stopPropagation()}>
                  <MapLinks p={p} />
                  <SiteLink url={p.website} />
                  <PhoneLinks phone={p.phone} />
                  {safeHttpUrl(p.source_url) && (
                    <a className="post-link" href={safeHttpUrl(p.source_url)!} target="_blank" rel="noreferrer"><Icon name="external" size={16} />Post</a>
                  )}
                  {!offline && <button className="link-btn" onClick={() => addToItinerary(p)}>+ Itinerary</button>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {!offline && (
        <div className="card paste-card paste-bottom">
          <form onSubmit={(e) => { e.preventDefault(); void fromLink(); }}>
            <label className="field-label" htmlFor="paste">Paste a Google Maps link</label>
            <div className="paste-row">
              <input id="paste" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="https://maps.app.goo.gl/…" inputMode="url" />
              <button className="btn btn-primary" disabled={!paste.trim() || busy}>{busy ? '…' : 'Add'}</button>
            </div>
          </form>
          {hint && <p className="field-hint">{hint}</p>}
          <button className="link-btn" onClick={() => setForm({ category: 'other' })}>or add a place manually</button>
        </div>
      )}


      {recsOpen && <RecsShareSheet onClose={() => setRecsOpen(false)} />}
      {pinFor && <PinSheet place={pinFor} onClose={() => setPinFor(null)} />}
      {detail && !form && !pinFor && (
        <PlaceDetail place={detail} onClose={() => setDetailId(null)}
          onEdit={offline ? undefined : () => setForm(detail)} onPin={offline ? undefined : () => setPinFor(detail)}
          onItinerary={offline ? undefined : () => { setDetailId(null); addToItinerary(detail); }} />
      )}
      {detailsFor && <DetailsSheet x={detailsFor} onClose={() => setDetailsFor(null)} />}
      {form && <PlaceForm initial={form} inboxId={fromInbox} onClose={() => { setForm(null); setFromInbox(null); }} onSaved={() => { setForm(null); setFromInbox(null); }}
        onRemove={form.id ? () => act(() => backend.remove('places', form.id!), 'Place removed').then((ok) => ok && setForm(null)) : undefined} />}
    </div>
  );
}

/** Every category of a place, as small labelled badges (main one first). */
export function CatBadges({ cats, max }: { cats: CatInfo[]; max?: number }) {
  const shown = max && cats.length > max ? cats.slice(0, max - 1) : cats;
  const more = cats.length - shown.length;
  return (
    <div className={max ? 'cat-badges one-line' : 'cat-badges'} aria-label={`Categories: ${cats.map((c) => c.label).join(', ')}`}>
      {shown.map((c) => <span key={c.key} className="cat-badge"><span aria-hidden="true">{c.emoji}</span>{c.label}</span>)}
      {more > 0 && <span className="cat-badge more" title={cats.slice(shown.length).map((c) => c.label).join(', ')}>+{more}</span>}
    </div>
  );
}

/** A pin's emoji: the first of the place's categories being filtered on, else its main category. */
function pinEmoji(p: Place, filterKeys: string[]): string {
  const cats = placeCats(p);
  return (cats.find((c) => filterKeys.includes(c.key)) ?? cats[0]).emoji;
}

function MapView({ places, stays, filterKeys = [], selected, onSelect, onOpen, onPin, thumbs }: {
  places: Place[]; stays: Item[]; filterKeys?: string[]; selected: string | null; onSelect: (id: string | null) => void;
  onOpen: (p: Place) => void; onPin?: (p: Place) => void; thumbs: Map<string, PlacePhoto>;
}) {
  const { toast } = useTrip();
  const pins = useMemo<Pin[]>(() => [
    // One pin per physical location (main spot + any other locations), whatever categories the place is in.
    // Its emoji is the category being filtered on when it matches one, else its main category.
    ...places.filter(hasPin).map((p) => ({ id: p.id, lat: p.lat!, lng: p.lng!, emoji: pinEmoji(p, filterKeys), label: p.name })),
    ...places.flatMap((p) => branchesOf(p).map((b, n) => ({ b, n })).filter(({ b }) => hasPin(b))
      .map(({ b, n }) => ({ id: `${p.id}~${n}`, lat: b.lat!, lng: b.lng!, emoji: pinEmoji(p, filterKeys), label: `${p.name} · ${b.label}` }))),
    // Our villas: main markers, always shown whatever the filter, labelled with their dates.
    ...stays.filter(hasPin).map((i) => ({ id: `stay:${i.id}`, lat: i.lat!, lng: i.lng!, emoji: VILLA_EMOJI, key: true,
      label: `${i.location_name ? (i.location_name.split(',').pop() || i.location_name).trim() : i.title} · ${stayDates(i)}` })),
  ], [places, stays, filterKeys]);
  const unpinned = places.filter(needsPin);
  const unpinnedStays = stays.filter((i) => !hasPin(i));
  const { editItem, offline } = useTrip();
  const place = places.find((p) => p.id === placeIdOf(selected));
  // Which location's pin was tapped: a branch label, or the main area when the place has other locations.
  const branch = selected?.includes('~') ? branchesOf(place ?? ({} as Place))[Number(selected.split('~')[1])] : undefined;
  const where = branch ? branch.label : place && branchesOf(place).length ? shortArea(place.address) || 'Main' : shortArea(place?.address);
  const stay = stays.find((i) => `stay:${i.id}` === selected);
  return (
    <>
      <div className={place || stay ? 'map-shell has-banner' : 'map-shell'}>
        <Suspense fallback={<div className="map-wrap"><div className="map map-loading">Loading map…</div></div>}>
          <PlacesMap pins={pins} selected={selected} onSelect={onSelect} onLocateError={toast} />
        </Suspense>
        {place && (
          // First tap on a pin: this banner. Tapping the banner opens the full listing.
          <div className="map-banner" role="button" tabIndex={0} onClick={() => onOpen(place)} onKeyDown={(e) => e.key === 'Enter' && onOpen(place)}
            aria-label={`${place.name}, open details`}>
            <PlaceThumb place={place} photo={thumbs.get(place.id)} large />
            <div className="map-banner-main">
              <div className="map-banner-title">{place.name}</div>
              <CatBadges cats={placeCats(place)} />
              <div className="map-banner-sub">{[where, branchesOf(place).length ? `${branchesOf(place).length + 1} locations` : ''].filter(Boolean).join(' · ')}</div>
              {place.notes && <div className="map-banner-note">{place.notes.split('\n')[0]}</div>}
            </div>
            <span className="map-banner-go" aria-hidden="true"><Icon name="right" size={18} /></span>
            <button type="button" className="map-banner-x" aria-label="Close" onClick={(e) => { e.stopPropagation(); onSelect(null); }}><Icon name="x" size={14} /></button>
          </div>
        )}
        {stay && (
          <div className="map-banner">
            <span className="place-thumb large emoji">{VILLA_EMOJI}</span>
            <div className="map-banner-main">
              <div className="map-banner-title">{stay.title}</div>
              <div className="map-banner-sub">{fmtRange(stay.day, stay.end_day)}{stay.location_name && stay.location_name !== stay.title ? ` · ${stay.location_name}` : ''}</div>
              <div className="map-banner-links"><MapLinks p={stay} /></div>
            </div>
            <button type="button" className="map-banner-x" aria-label="Close" onClick={() => onSelect(null)}><Icon name="x" size={14} /></button>
          </div>
        )}
      </div>
      {unpinnedStays.length > 0 && (
        <p className="field-hint unpinned-stays">
          {unpinnedStays.length === 1 ? '1 stay isn’t' : `${unpinnedStays.length} stays aren’t`} on the map yet: {unpinnedStays.map((i, n) => (
            <span key={i.id}>{n > 0 && ', '}{offline ? i.title : <button type="button" className="link-btn" onClick={() => editItem(i)}>{i.title}</button>}</span>
          ))}. Add the villa’s Google Maps link to pin it.
        </p>
      )}
      {unpinned.length > 0 && (
        // Kept small and closed: most places get a pin automatically; this is only for the odd one out.
        <details className="unpinned">
          <summary><Icon name="places" size={14} />{unpinned.length === 1 ? '1 place here has' : `${unpinned.length} places here have`} no map pin (no coordinates)</summary>
          <p className="muted small unpinned-why">This map needs an exact pin. Paste the place’s Google Maps link to add one.</p>
          <div className="unpinned-list">
            {unpinned.map((p) => (
              <div key={p.id} className="unpinned-row">
                <span className="unpinned-emoji">{placeMeta(p).emoji}</span>
                <span className="unpinned-name">{p.name}</span>
                {onPin && <button className="btn btn-sm" onClick={() => onPin(p)}>Add pin</button>}
              </div>
            ))}
          </div>
        </details>
      )}
    </>
  );
}

/** "Jl. Pantai Pererenan No.84, Pererenan (at Further hotel)" → "Pererenan": the last meaningful part of an address. */
export function shortArea(address?: string | null): string {
  if (!address) return '';
  const parts = address.split(',').map((x) => x.replace(/\(.*?\)/g, '').trim()).filter((x) => x && !/^\d{5}$/.test(x) && !/^(bali|indonesia|badung|kabupaten|kec\.|kuta (utara|selatan)$)/i.test(x));
  const area = parts.find((x, i) => i > 0 && !/^(jl|jalan|gg|gang)\b/i.test(x)) ?? parts[0] ?? '';
  return area.replace(/\s*\d{5}$/, '').slice(0, 40);
}

/** Cover photo thumbnail if the place has one, otherwise its category emoji. */
function PlaceThumb({ place, photo, large }: { place: Place; photo?: PlacePhoto; large?: boolean }) {
  return photo
    ? <img className={large ? 'place-thumb large' : 'place-thumb'} src={`data:image/jpeg;base64,${photo.thumb}`} alt="" />
    : <span className={large ? 'place-thumb large emoji' : 'place-thumb emoji'}>{placeMeta(place).emoji}</span>;
}

/** The full listing: photos, everything we know, and the actions. Edit lives here. */
function PlaceDetail({ place, onClose, onEdit, onPin, onItinerary }: {
  place: Place; onClose: () => void; onEdit?: () => void; onPin?: () => void; onItinerary?: () => void;
}) {
  const { data, act, backend, toast, offline } = useTrip();
  const photosOn = data.placePhotos !== undefined;
  const ids = (data.placePhotos ?? []).filter((x) => x.place_id === place.id).map((x) => x.id).join(',');
  const [photos, setPhotos] = useState<PlacePhoto[] | null>(null);
  const [busy, setBusy] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!photosOn || !ids) { setPhotos([]); return; }
    let live = true;
    backend.listPlacePhotos(place.id).then((r) => live && setPhotos(r)).catch(() => live && setPhotos([]));
    return () => { live = false; };
  }, [place.id, ids, photosOn, backend]);
  const count = ids ? ids.split(',').length : 0;
  const cats = placeCats(place);
  const source = safeHttpUrl(place.website) ?? safeHttpUrl(place.source_url);
  // Notes friends left from the recs page (migration 022). Only the owner gets them.
  const fromFriends = (data.friendNotes ?? []).filter((n) => n.place_id === place.id);

  const save = async (blob: Blob, sourceUrl: string | null) => {
    const [img, thumb] = await Promise.all([shrinkImage(blob), makeThumb(blob)]);
    await backend.addPlacePhoto({ trip_id: data.trip.id, place_id: place.id, ...img, thumb, source_url: sourceUrl && safeHttpUrl(sourceUrl) });
  };
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    const room = 6 - count;
    if (list.length > room) toast(room > 0 ? `Only ${room} more photo${room === 1 ? '' : 's'} fit (6 per place)` : 'This place already has 6 photos');
    setBusy('Adding…');
    for (const file of [...list].slice(0, Math.max(0, room))) {
      try { await save(file, null); } catch (e) { toast(e instanceof Error ? e.message : 'Could not add that photo'); }
    }
    if (picker.current) picker.current.value = '';
    setBusy('');
  };
  const fetchPhoto = async () => {
    if (!source) return;
    setBusy('Getting photo…');
    await act(async () => {
      const { blob, source: from } = await backend.findPhoto(source);
      await save(blob, from ?? source);
    }, 'Photo added');
    setBusy('');
  };
  const remove = (ph: PlacePhoto) => confirm('Remove this photo?') && act(() => backend.removePlacePhoto(ph.id), 'Photo removed');

  return (
    <Sheet title={place.name} onClose={onClose}
      footer={<>
        {onItinerary && <button className="btn" onClick={onItinerary}>+ Itinerary</button>}
        <span className="spacer" />
        {onEdit && <button className="btn btn-primary" onClick={onEdit}>Edit</button>}
      </>}>
      {photosOn && (count > 0 || !offline) && (
        <div className="photo-strip">
          {count > 0 && photos === null && <div className="photo-slot loading" />}
          {photos?.map((ph) => (
            <figure key={ph.id} className="photo-slot">
              <img src={`data:${ph.mime};base64,${ph.data}`} alt="" />
              {!offline && <button type="button" className="shot-remove" aria-label="Remove photo" onClick={() => void remove(ph)}><Icon name="x" size={14} /></button>}
            </figure>
          ))}
          {!offline && count < 6 && (
            <div className="photo-add">
              {count === 0 && source && backend.mode === 'cloud' && (
                <button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={() => void fetchPhoto()}>
                  <Icon name="image" size={16} />{busy === 'Getting photo…' ? busy : `Get photo from ${place.website ? 'website' : 'post'}`}
                </button>
              )}
              <button type="button" className="link-btn" disabled={Boolean(busy)} onClick={() => picker.current?.click()}>
                {busy === 'Adding…' ? busy : count ? 'Add more photos' : 'Add your own photos'}
              </button>
              <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => void upload(e.target.files)} />
            </div>
          )}
        </div>
      )}
      <CatBadges cats={cats} />
      {place.address && <p className="detail-meta">{place.address}</p>}
      {place.hours && <HoursBlock hours={place.hours} />}
      <div className="item-foot detail-links">
        <MapLinks p={place} />
        <SiteLink url={place.website} />
        <PhoneLinks phone={place.phone} />
        {safeHttpUrl(place.source_url) && (
          <a className="post-link" href={safeHttpUrl(place.source_url)!} target="_blank" rel="noreferrer"><Icon name="external" size={16} />Post</a>
        )}
      </div>
      {branchesOf(place).length > 0 && (
        <div className="locations">
          <p className="locations-head">{branchesOf(place).length + 1} locations</p>
          {[{ label: shortArea(place.address) || 'Main', lat: place.lat, lng: place.lng, maps_url: place.maps_url, address: place.address }, ...branchesOf(place)].map((b, n) => (
            <div key={n} className="location-row">
              <span className="location-name">{b.label}</span>
              {b.address && <span className="location-sub">{b.address}</span>}
              <MapLinks p={{ ...b, name: `${place.name} ${b.label}` }} />
            </div>
          ))}
        </div>
      )}
      {!hasPin(place) && place.no_pin && <p className="field-hint">No map pin needed</p>}
      {!hasPin(place) && !place.no_pin && onPin && <p className="field-hint">Not on the map yet · <button className="link-btn" onClick={onPin}>Add pin</button></p>}
      {place.notes && <div className="detail-notes">{place.notes}</div>}
      {fromFriends.length > 0 && (
        <div className="friend-notes">
          <span className="rec-flag">💬 From friends on the recs link · only you see these</span>
          {fromFriends.map((n) => (
            <div key={n.id}>
              <div className="friend-note">{n.note}</div>
              <div className="friend-note-meta">
                <span>{n.author} · {fmtDay(n.created_at.slice(0, 10))}</span>
                {!offline && <button className="link-btn" onClick={() => confirm('Delete this note?') && void act(() => backend.removeFriendNote(n.id), 'Note deleted')}>Delete</button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {place.recs_hidden && <p className="field-hint">Kept off the recs link</p>}
      {place.recommended && !place.recs_hidden && (
        <div className="recs-fields">
          <span className="rec-flag">★ {place.rec_top ? 'Top pick' : 'Recommended'} · on the recs link</span>
          {place.rec_note && <p className="rec-note">{place.rec_note}</p>}
          {place.rec_order && <p className="rec-line"><span className="rec-label get">Get</span>{place.rec_order}</p>}
          {place.rec_skip && <p className="rec-line"><span className="rec-label skip">Skip</span>{place.rec_skip}</p>}
        </div>
      )}
      {place.helper_added && <div className="helper-meta">Added by Claude</div>}
    </Sheet>
  );
}

/** Opening hours on a place (migration 017): today's hours up top with an open / closed badge in the place's own
 *  time zone, and the whole week a tap away. */
export function HoursBlock({ hours }: { hours: PlaceHours }) {
  const [now, setNow] = useState(() => new Date());
  const [week, setWeek] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const state = openState(hours, now);
  const days = hasDays(hours) ? hours.days : null;
  const today = localNow(now, hours.tz).day;
  let deviceTz = '';
  try { deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* ignore */ }
  const otherZone = Boolean(hours.tz && deviceTz && deviceTz !== hours.tz);
  const checked = hours.checked ? fmtDay(hours.checked, { day: 'numeric', month: 'short' }) : '';
  const source = [hours.source, checked && `checked ${checked}`].filter(Boolean).join(', ');
  return (
    <div className="hours">
      {state && (
        <div className="hours-now">
          <Icon name="clock" size={18} />
          <span className={`hours-badge ${state.open ? 'open' : 'closed'}`}>{state.open ? 'Open now' : hours.status ? state.text : 'Closed now'}</span>
          {!hours.status && <span className="hours-next">{state.text}</span>}
        </div>
      )}
      {days && (
        <>
          <div className="hours-today"><span className="hours-day">Today</span><span className="hours-times">{fmtHoursDay(days[today])}</span></div>
          {week && (
            <div className="hours-week">
              {DAY_NAMES.map((name, d) => (
                <div key={name} className={`hours-row${d === today ? ' is-today' : ''}`}>
                  <span className="hours-day">{name}</span><span className="hours-times">{fmtHoursDay(days[d])}</span>
                </div>
              ))}
            </div>
          )}
          <button type="button" className="link-btn hours-toggle" onClick={() => setWeek((w) => !w)}>{week ? 'Hide week' : 'All week'}</button>
        </>
      )}
      {hours.note && <p className="hours-note">{hours.note}</p>}
      {(source || otherZone) && <p className="hours-src">{[source, otherZone && `${zoneLabel(hours.tz)} time`].filter(Boolean).join(' · ')}</p>}
    </div>
  );
}

/** Pin a place from a Google Maps link: open the search, copy the place's link, paste it here. */
function PinSheet({ place, onClose }: { place: Place; onClose: () => void }) {
  const { act, backend } = useTrip();
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState('');
  const search = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([place.name, place.address].filter(Boolean).join(', '))}`;
  const save = async () => {
    const url = extractUrl(link);
    if (!url) return setHint('Paste the link you copied from Google Maps.');
    setBusy(true);
    setHint('');
    let parsed = parseMapsUrl(url);
    if (parsed && parsed.lat == null && backend.mode === 'cloud') {
      const full = await resolveShortLink(url);
      if (full) parsed = { ...(parseMapsUrl(full) ?? parsed), url, isShortLink: false };
    }
    setBusy(false);
    if (parsed?.lat == null || parsed.lng == null) return setHint('Couldn’t read a pin from that link. In Google Maps, open the place itself (not the search list), then Share → Copy link.');
    if (await act(() => backend.save('places', { ...place, maps_url: url, lat: parsed!.lat, lng: parsed!.lng }), 'Pin added')) onClose();
  };
  return (
    <Sheet title="Add a pin" onClose={onClose}
      footer={<><span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!link.trim() || busy} onClick={save}>{busy ? '…' : 'Save pin'}</button></>}>
      <p className="details-for">{place.name}</p>
      <ol className="pin-steps">
        <li><a href={search} target="_blank" rel="noreferrer">Find it in Google Maps <Icon name="external" size={14} /></a> and open the right place</li>
        <li>Tap Share, then Copy link</li>
        <li>Come back and paste it here</li>
      </ol>
      <Field label="Google Maps link"><input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://maps.app.goo.gl/…" inputMode="url" /></Field>
      {hint && <p className="field-hint">{hint}</p>}
    </Sheet>
  );
}

/** The place's own website, shown as its domain. */
function SiteLink({ url }: { url?: string | null }) {
  const safe = safeHttpUrl(url);
  if (!safe) return null;
  return (
    <span className="map-links" onClick={(e) => e.stopPropagation()}>
      <a href={safe} target="_blank" rel="noreferrer"><Icon name="link" size={16} />Website</a>
    </span>
  );
}

/** "bendbali.com" → "https://bendbali.com/". Null if it can't be a web address. */
function normalizeWebsite(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  const safe = safeHttpUrl(withScheme);
  try {
    return safe && new URL(safe).hostname.includes('.') ? safe : null;
  } catch {
    return null;
  }
}

/** The database allows 1–16 characters; anything from the emoji keyboard fits. No stricter check, so iPad
 *  and Android emoji (skin tones, flags, joined emoji) are never refused. */
function validEmoji(e: string): boolean {
  const t = e.trim();
  return t.length >= 1 && t.length <= 16;
}

function PhoneLinks({ phone }: { phone?: string | null }) {
  if (!phone) return null;
  const wa = waDigits(phone);
  const tel = phone.replace(/[^\d+]/g, '');
  return (
    <span className="map-links" onClick={(e) => e.stopPropagation()}>
      {tel && <a href={`tel:${tel}`}><Icon name="phone" size={16} />Call</a>}
      {wa && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer"><Icon name="message" size={16} />WhatsApp</a>}
    </span>
  );
}

function InboxRow({ x: raw, offline, files, onAdd, onDetails, onDismiss, onRestore }: {
  x: InboxItem; offline: boolean; files: number; onAdd?: () => void; onDetails?: () => void; onDismiss?: () => void; onRestore?: () => void;
}) {
  // Items saved before the endpoint decoded captions still hold codes like &#x1f62e;.
  const x = { ...raw, caption: raw.caption ? decodeEntities(raw.caption) : raw.caption };
  const url = safeHttpUrl(x.url);
  const short = url ? url.replace(/^https?:\/\/(www\.)?/, '') : x.url;
  const title = x.name || x.note || x.caption || short;
  const sub = x.caption && title !== x.caption ? x.caption : x.name && x.note && x.note !== x.name ? x.note : null;
  const found = [x.address, x.phone && fmtPhone(x.phone)].filter(Boolean).join(' · ');
  const yours = [x.details, files > 0 && `${files} screenshot${files === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
  const site = x.source === 'instagram' ? 'Instagram' : x.source === 'tiktok' ? 'TikTok' : x.maps_url === x.url ? 'Maps' : short.split('/')[0];
  return (
    <div className={`inbox-row ${x.status}`}>
      <span className="inbox-icon"><Icon name={x.source !== 'other' ? x.source : x.maps_url === x.url ? 'places' : 'link'} size={16} /></span>
      <div className="inbox-main">
        <p className="inbox-title">{title}</p>
        {sub && <p className="inbox-caption">{sub}</p>}
        {found && <p className="inbox-found">{found}</p>}
        {x.status === 'new' && x.needs && <p className="inbox-needs">Needs: {x.needs}</p>}
        {yours && <p className="inbox-yours">You added: {yours}</p>}
        <p className="inbox-meta">{site} · {fmtDay(x.created_at.slice(0, 10))}{x.status === 'dismissed' ? ' · dismissed' : ''}</p>
        <div className="inbox-actions">
          {url && <a href={url} target="_blank" rel="noreferrer"><Icon name="external" size={16} />Open</a>}
          {!offline && onAdd && <button className="btn btn-sm" onClick={onAdd}>Add as place</button>}
          {!offline && onDetails && <button className="link-btn" onClick={onDetails}>Add details</button>}
          {!offline && onDismiss && <button className="link-btn" onClick={onDismiss}>Dismiss</button>}
          {!offline && onRestore && <button className="link-btn" onClick={onRestore}>Restore</button>}
        </div>
      </div>
    </div>
  );
}

/** What you found for an inbox item: free text plus up to 6 screenshots, for Claude (or you) to finish the place. */
function DetailsSheet({ x, onClose }: { x: InboxItem; onClose: () => void }) {
  const { data, act, backend, toast } = useTrip();
  const [text, setText] = useState(x.details ?? '');
  const [files, setFiles] = useState<InboxFile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const reload = () => backend.listInboxFiles(x.id).then(setFiles).catch(() => setFiles([]));
  useEffect(() => { void reload(); }, [x.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    const room = 6 - (files?.length ?? 0);
    const picked = [...list].slice(0, Math.max(0, room));
    if (list.length > room) toast(room > 0 ? `Only ${room} more screenshot${room === 1 ? '' : 's'} fit (6 per item)` : 'This item already has 6 screenshots');
    setBusy(true);
    for (const file of picked) {
      try {
        const img = await shrinkImage(file);
        await backend.addInboxFile({ trip_id: data.trip.id, inbox_id: x.id, ...img });
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Could not add that screenshot');
      }
    }
    if (picker.current) picker.current.value = '';
    await reload();
    setBusy(false);
  };
  const remove = async (f: InboxFile) => {
    if (await act(() => backend.removeInboxFile(f.id), 'Screenshot removed')) await reload();
  };
  const save = async () => {
    if (await act(() => backend.updateInbox(x.id, { details: text.trim() || null }), 'Details saved')) onClose();
  };
  return (
    <Sheet title="Add details" onClose={onClose}
      footer={<><span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy} onClick={save}>Save</button></>}>
      <p className="field-hint details-for">{x.name || x.note || x.caption || x.url}</p>
      {x.needs && <p className="inbox-needs">Needs: {x.needs}</p>}
      <Field label="What you found" hint="Name, address, opening hours, prices, a Google Maps link, anything useful">
        <textarea rows={4} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} placeholder="e.g. It's called Sprout, on Jl. Raya Canggu, open 7am to 4pm" />
      </Field>
      <div className="field">
        <span className="field-label">Screenshots</span>
        <div className="shots">
          {files === null && <p className="muted small">Loading…</p>}
          {files?.map((f) => (
            <figure key={f.id} className="shot">
              <img src={`data:${f.mime};base64,${f.data}`} alt="Screenshot" />
              <button type="button" className="shot-remove" aria-label="Remove screenshot" onClick={() => void remove(f)}><Icon name="x" size={14} /></button>
            </figure>
          ))}
          {files !== null && files.length < 6 && (
            <button type="button" className="shot-add" disabled={busy} onClick={() => picker.current?.click()}>
              <Icon name="image" size={20} />{busy ? 'Adding…' : 'Add'}
            </button>
          )}
        </div>
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => void add(e.target.files)} />
        <span className="field-hint">Up to 6. They're shrunk on your phone first and only trip members can see them.</span>
      </div>
    </Sheet>
  );
}

function PlaceForm({ initial, inboxId, onClose, onSaved, onRemove }: { initial: Partial<Place>; inboxId?: string | null; onClose: () => void; onSaved: () => void; onRemove?: () => void }) {
  const { data, act, backend, toast } = useTrip();
  const [tried, setTried] = useState(false);
  const [f, setF] = useState({
    name: initial.name ?? '', address: initial.address ?? '',
    maps_url: initial.maps_url ?? '', notes: initial.notes ?? '', phone: initial.phone ? fmtPhone(initial.phone) : '',
    website: initial.website ?? '', source_url: initial.source_url ?? '',
  });
  // Categories (migration 018: several per place; before it, one). The first one is the main category,
  // used for the map pin and when adding the place to the itinerary.
  const multi = multiOn(backend.mode, data.places);
  const [cats, setCats] = useState<PlaceCat[]>(() => (initial.category ? placeCats(initial as Place).map((c) => c.cat) : []));
  const picked = (c: PlaceCat) => cats.some((x) => catKey(x) === catKey(c));
  const toggleCat = (c: PlaceCat) => setCats(picked(c) ? cats.filter((x) => catKey(x) !== catKey(c)) : multi ? [...cats, c] : [c]);
  const [newCustom, setNewCustom] = useState<{ emoji: string; label: string } | null>(null);
  const addCustom = () => {
    if (!newCustom || !validEmoji(newCustom.emoji) || !newCustom.label.trim()) return;
    const c: PlaceCat = { id: 'custom', emoji: newCustom.emoji.trim(), label: newCustom.label.trim().slice(0, 40) };
    if (!picked(c)) setCats(multi ? [...cats, c] : [c]);
    setNewCustom(null);
  };
  // Other locations (migration 015). `orig` is the link it was saved with, so an unchanged link keeps its pin.
  const branchesOn = backend.mode === 'demo' || data.places.some((p) => p.branches !== undefined) || initial.branches !== undefined;
  const [rows, setRows] = useState(() => (initial.branches ?? []).map((b) => ({ ...b, maps_url: b.maps_url ?? '', address: b.address ?? '', orig: b.maps_url ?? '' })));
  const setRow = (n: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, i) => (i === n ? { ...r, ...patch } : r)));
  const usedRows = rows.filter((r) => r.label.trim() || r.maps_url.trim());
  const phoneOk = !f.phone.trim() || validPhone(f.phone);
  // Websites, Spa and custom categories need migration 010; hidden until it has run.
  const extras = Boolean(data.placeExtras);
  const website = normalizeWebsite(f.website);
  const websiteOk = !f.website.trim() || Boolean(website);
  // Post link (migration 007): the Instagram/TikTok post the place came from. Editable, so a dead post can be
  // swapped for a new one. Pasted share text works too: the first link in it is used.
  const sourceOn = backend.mode === 'demo' || data.places.some((p) => p.source_url !== undefined) || initial.source_url != null;
  const sourceUrl = f.source_url.trim() ? safeHttpUrl(extractUrl(f.source_url) ?? f.source_url) : null;
  const sourceOk = !f.source_url.trim() || Boolean(sourceUrl);
  // Save stays tappable; if something needs fixing it says what, instead of a grey button with no reason.
  const problems = [
    !f.name.trim() && 'Add a name',
    !phoneOk && 'Check the phone number: digits only, e.g. +62 821 3573 2415',
    !websiteOk && 'Check the website, e.g. bendbali.com',
    !sourceOk && 'Check the post link: paste the whole link, e.g. https://vt.tiktok.com/…',
    cats.length === 0 && 'Pick at least one category',
    newCustom && (newCustom.emoji.trim() || newCustom.label.trim()) && 'Tap Add to finish the custom category, or cancel it',
    usedRows.some((r) => !r.label.trim()) && 'Name each other location, e.g. Seseh',
  ].filter(Boolean) as string[];
  // Custom categories already used in this trip (and any just added here), so they can be picked with one tap.
  const customs = useMemo(() => {
    const seen = new Map<string, PlaceCat>();
    for (const p of data.places) for (const c of placeCats(p)) if (c.cat.id === 'custom') seen.set(c.key, c.cat);
    for (const c of cats) if (c.id === 'custom' && !seen.has(catKey(c))) seen.set(catKey(c), c);
    return [...seen.values()];
  }, [data.places, cats]);
  // The phone column arrives with migration 008 (inboxFiles is only loaded once it exists).
  const hasPhone = data.inboxFiles !== undefined || Boolean(initial.phone);
  // "Doesn't need a map pin" (migration 019): shown once the column exists, or in the demo.
  const noPinOn = backend.mode === 'demo' || data.places.some((p) => typeof p.no_pin === 'boolean');
  const [noPin, setNoPin] = useState(Boolean(initial.no_pin));
  // Recommend to friends (migration 020): shown once the columns exist, or in the demo.
  const recsOn = recsReady(backend.mode, data);
  const hideOn = backend.mode === 'demo' || data.places.some((p) => typeof p.recs_hidden === 'boolean');
  const [rec, setRec] = useState({ hidden: Boolean(initial.recs_hidden), on: Boolean(initial.recommended), top: Boolean(initial.rec_top),
    note: initial.rec_note ?? '', order: initial.rec_order ?? '', skip: initial.rec_skip ?? '' });
  const isStay = cats.some((c) => c.id === 'stay');
  const save = async () => {
    if (problems.length) {
      setTried(true);
      toast(problems[0]);
      return;
    }
    const main = cats[0];
    let parsed = f.maps_url && f.maps_url !== initial.maps_url ? parseMapsUrl(f.maps_url) : null;
    if (parsed && parsed.lat == null && backend.mode === 'cloud') {
      const full = await resolveShortLink(f.maps_url.trim());
      if (full) parsed = { ...(parseMapsUrl(full) ?? parsed), isShortLink: false };
    }
    // Each other location: a new or changed link with coordinates sets its pin; otherwise its pin is kept.
    const branches: PlaceBranch[] = [];
    for (const r of usedRows) {
      const url = extractUrl(r.maps_url) ?? r.maps_url.trim();
      let pin = url && url !== r.orig ? parseMapsUrl(url) : null;
      if (pin && pin.lat == null && backend.mode === 'cloud') {
        const full = await resolveShortLink(url);
        if (full) pin = { ...(parseMapsUrl(full) ?? pin), isShortLink: false };
      }
      const moved = pin?.lat != null && pin.lng != null;
      branches.push({ label: r.label.trim().slice(0, 60), lat: moved ? pin!.lat : r.lat ?? null, lng: moved ? pin!.lng : r.lng ?? null,
        maps_url: safeHttpUrl(url) ?? null, address: r.address.trim() || null });
    }
    const row = {
      ...(initial.id ? { id: initial.id } : {}), trip_id: data.trip.id, name: f.name.trim(), category: main.id,
      address: f.address.trim() || null, maps_url: f.maps_url.trim() || null, notes: f.notes.trim() || null,
      // A new link with coordinates moves the pin; one without (a search or place-ID link) keeps the old pin.
      lat: parsed?.lat != null ? parsed.lat : initial.lat ?? null, lng: parsed?.lat != null ? parsed.lng : initial.lng ?? null,
      // Only sent when used, so saving still works before migration 007 has run.
      ...(sourceOn && (sourceUrl || initial.source_url) ? { source_url: sourceUrl } : {}),
      // Same for phone (migration 008): only sent when there is one, or to clear one.
      ...(f.phone.trim() || initial.phone ? { phone: f.phone.trim() || null } : {}),
      // Same for the migration 010 fields.
      ...(website || initial.website ? { website } : {}),
      // Migration 015: only sent when there are locations, or to clear them.
      ...(branchesOn && (branches.length || initial.branches?.length) ? { branches } : {}),
      ...(main.id === 'custom' || initial.custom_emoji ? { custom_emoji: main.id === 'custom' ? main.emoji : null, custom_label: main.id === 'custom' ? main.label : null } : {}),
      // Migration 019: only sent when it's on, or to turn it off.
      ...(noPinOn && (noPin || initial.no_pin) ? { no_pin: noPin } : {}),
      // Migration 020: the recs page fields. A stay is never recommended (the database also keeps stays off the page).
      ...(recsOn ? {
        ...(hideOn ? { recs_hidden: rec.hidden } : {}),
        recommended: rec.on && !isStay, rec_top: rec.on && rec.top && !isStay,
        rec_note: rec.note.trim().slice(0, 1000) || null, rec_order: rec.order.trim().slice(0, 500) || null, rec_skip: rec.skip.trim().slice(0, 500) || null,
      } : {}),
      // Migration 018: the full list (the database keeps the main-category columns in step with its first entry).
      ...(multi ? { categories: cats.map((c) => (c.id === 'custom' ? { id: c.id, emoji: c.emoji, label: c.label } : { id: c.id })) } : {}),
    };
    const ok = await act(async () => {
      const placeId = await backend.save('places', row);
      if (inboxId) await backend.updateInbox(inboxId, { status: 'added', place_id: placeId });
    }, initial.id ? 'Saved' : inboxId ? 'Place saved from the inbox' : 'Place saved');
    if (ok) onSaved();
  };
  return (
    <Sheet title={initial.id ? 'Edit place' : 'Save place'} onClose={onClose}
      footer={<>
        {onRemove && <button className="btn btn-danger-ghost" onClick={() => confirm('Remove this place?') && onRemove()}>Remove</button>}
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save}>Save</button>
      </>}>
      {inboxId && (initial.source_url ? (
        <p className="field-hint from-post">From a saved post · <a href={safeHttpUrl(initial.source_url) ?? undefined} target="_blank" rel="noreferrer">open it</a> to check the details{initial.maps_url ? '' : ', then paste the Google Maps link below'}</p>
      ) : (
        <p className="field-hint from-post">From your inbox · check the details, then save</p>
      ))}
      <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus={!f.name} placeholder="e.g. La Brisa" /></Field>
      <Field label={multi ? 'Categories' : 'Category'} group hint={multi ? (cats.length > 1 ? `Main: ${catInfo(cats[0]).label} (its map pin). Tap to add or remove; the first one picked is the main one.` : 'Tap every category that fits. The first one picked is the main one.') : undefined}>
        <div className="kind-picker" role="group" aria-label="Categories">
          {pickable(extras, multi).map((c) => (
            <button key={c} type="button" className={picked({ id: c }) ? 'on' : ''} aria-pressed={picked({ id: c })} onClick={() => toggleCat({ id: c })}>
              <span aria-hidden="true">{CATEGORY_META[c].emoji}</span>{CATEGORY_META[c].label}
            </button>
          ))}
          {extras && customs.map((c) => (
            <button key={catKey(c)} type="button" className={picked(c) ? 'on' : ''} aria-pressed={picked(c)} onClick={() => toggleCat(c)}>
              <span aria-hidden="true">{c.emoji}</span>{c.label}
            </button>
          ))}
          {extras && (
            <button type="button" className={newCustom ? 'on' : ''} aria-expanded={Boolean(newCustom)} onClick={() => setNewCustom(newCustom ? null : { emoji: '', label: '' })}>
              <span aria-hidden="true">＋</span>New custom
            </button>
          )}
        </div>
      </Field>
      {newCustom && (
        <div className="custom-cat">
          <Field label="Emoji" hint={tried && !validEmoji(newCustom.emoji) ? 'Pick an emoji' : undefined}>
            <input className="emoji-input" value={newCustom.emoji} maxLength={16} onChange={(e) => setNewCustom({ ...newCustom, emoji: e.target.value.trim() })} placeholder="🎾" aria-describedby="quick-emoji" />
          </Field>
          <Field label="Category name"><input value={newCustom.label} maxLength={40} onChange={(e) => setNewCustom({ ...newCustom, label: e.target.value })} placeholder="e.g. Padel" /></Field>
          <div className="quick-emoji" id="quick-emoji" role="group" aria-label="Quick emoji">
            {QUICK_EMOJI.map((e) => (
              <button key={e} type="button" className={newCustom.emoji === e ? 'on' : ''} onClick={() => setNewCustom({ ...newCustom, emoji: e })} aria-label={`Use ${e}`}>{e}</button>
            ))}
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-sm btn-primary" disabled={!validEmoji(newCustom.emoji) || !newCustom.label.trim()} onClick={addCustom}>Add category</button>
            <button type="button" className="btn btn-sm" onClick={() => setNewCustom(null)}>Cancel</button>
          </div>
        </div>
      )}
      <Field label="Area or address (optional)"><input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="e.g. Canggu" /></Field>
      <Field label="Google Maps link (optional)"><input value={f.maps_url} onChange={(e) => setF({ ...f, maps_url: e.target.value })} inputMode="url" /></Field>
      {initial.lat != null && <p className="field-hint">Pin found: {initial.lat?.toFixed(5)}, {initial.lng?.toFixed(5)}</p>}
      {noPinOn && initial.lat == null && (
        <label className="check no-pin">
          <input type="checkbox" checked={noPin} onChange={(e) => setNoPin(e.target.checked)} />
          <span>Doesn’t need a map pin (e.g. comes to you)</span>
        </label>
      )}
      {branchesOn && (
        <div className="field branch-field">
          <span className="field-label">Other locations (optional)</span>
          {rows.map((r, n) => (
            <div key={n} className="branch-row">
              <input value={r.label} maxLength={60} onChange={(e) => setRow(n, { label: e.target.value })} placeholder="Area, e.g. Seseh" aria-label={`Location ${n + 2} name`} />
              <input value={r.maps_url} onChange={(e) => setRow(n, { maps_url: e.target.value })} inputMode="url" placeholder="Google Maps link" aria-label={`Location ${n + 2} Google Maps link`} />
              <button type="button" className="icon-btn sm" aria-label={`Remove location ${n + 2}`} onClick={() => setRows(rows.filter((_, i) => i !== n))}><Icon name="x" size={16} /></button>
              {r.lat != null && r.maps_url === r.orig && <span className="field-hint branch-pin">Pinned</span>}
            </div>
          ))}
          {rows.length < 12 && (
            <button type="button" className="link-btn" onClick={() => setRows([...rows, { label: '', maps_url: '', address: '', lat: null, lng: null, orig: '' }])}>
              <Icon name="plus" size={14} />{rows.length ? 'Add another location' : 'Add another location of this place'}
            </button>
          )}
          <span className="field-hint">For a place with several spots. It stays one place in the list, with a pin for each spot on the map.</span>
        </div>
      )}
      {hasPhone && (
        <Field label="Phone or WhatsApp (optional)" hint={phoneOk ? undefined : 'Numbers only, e.g. +62 821 3573 2415'}>
          <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" placeholder="+62 …" />
        </Field>
      )}
      {(extras || initial.website) && (
        <Field label="Website (optional)" hint={websiteOk ? undefined : 'A web address, e.g. bendbali.com'}>
          <input value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} inputMode="url" placeholder="e.g. bendbali.com" autoCapitalize="off" autoCorrect="off" />
        </Field>
      )}
      {sourceOn && (
        <Field label="Post link (optional)" hint={sourceOk ? 'The Instagram or TikTok post about this place. If the post is gone, paste a new link here.' : 'Paste the whole link, e.g. https://vt.tiktok.com/…'}>
          <input value={f.source_url} onChange={(e) => setF({ ...f, source_url: e.target.value })} inputMode="url" placeholder="https://www.tiktok.com/… or instagram.com/…" autoCapitalize="off" autoCorrect="off" />
        </Field>
      )}
      <Field label="Notes (optional)" hint={recsOn ? 'Only the group sees these.' : undefined}><textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      {recsOn && !isStay && (
        <div className="recs-fields">
          {hideOn && (
            <label className="check">
              <input type="checkbox" checked={rec.hidden} onChange={(e) => setRec({ ...rec, hidden: e.target.checked })} />
              <span>Keep off the recs link (stays in your list)</span>
            </label>
          )}
          {!rec.hidden && (
            <label className="check">
              <input type="checkbox" checked={rec.on} onChange={(e) => setRec({ ...rec, on: e.target.checked })} />
              <span>Recommend to friends (top of the recs link)</span>
            </label>
          )}
          {!rec.hidden && !rec.on && <span className="field-hint">Shops and spas only go on the recs link when you recommend them. Every place there needs a Google Maps link.</span>}
          {rec.on && !rec.hidden && (
            <>
              <label className="check">
                <input type="checkbox" checked={rec.top} onChange={(e) => setRec({ ...rec, top: e.target.checked })} />
                <span>Top pick</span>
              </label>
              <Field label="Why you liked it"><textarea rows={2} maxLength={1000} value={rec.note} onChange={(e) => setRec({ ...rec, note: e.target.value })} placeholder="e.g. Great service and a great vibe" /></Field>
              <Field label="What to get (optional)"><input maxLength={500} value={rec.order} onChange={(e) => setRec({ ...rec, order: e.target.value })} placeholder="e.g. The burrata ravioli" /></Field>
              <Field label="What to skip (optional)"><input maxLength={500} value={rec.skip} onChange={(e) => setRec({ ...rec, skip: e.target.value })} /></Field>
              <span className="field-hint">Friends see the name, these notes, opening hours and a Google Maps link. Nothing else.</span>
            </>
          )}
        </div>
      )}
      {tried && problems.length > 0 && (
        <div className="form-problems" role="alert">
          <p>Before saving:</p>
          <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
    </Sheet>
  );
}
