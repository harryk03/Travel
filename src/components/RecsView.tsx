import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { backend, cache } from '../lib/config';
import { openState } from '../lib/hours';
import { openInMapsUrl, safeHttpUrl } from '../lib/maps';
import { baselineRecIds, checkRecs, downloadRecs, lastFailure, isStale, newRecsSince, offlineSupported, readManifest, readPhotos, readRecsData, savePhotos, saveRecsData, type PackStatus, type Progress } from '../lib/offline';
import { placeCats, placeMeta, type SharedRec, type SharedRecs } from '../lib/types';
import { ExampleBanner, Field, Icon, Segmented, Sheet } from '../ui';
import { CatBadges, HoursBlock, shortArea } from './Places';
import type { Pin } from './PlacesMap';

const PlacesMap = lazy(() => import('./PlacesMap'));

/** Public, read-only recommendations for friends. No account needed. Data comes only from get_shared_recs(). */
export function RecsView({ token }: { token: string }) {
  const [data, setData] = useState<SharedRecs | null>(() => cache.recs(token));
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'offline'>(data ? 'ok' : 'loading');
  const [view, setView] = useState<'guide' | 'list' | 'map'>('guide');
  const [selected, setSelected] = useState<string | null>(null);
  // True once this visit has loaded the page with signal (not just the copy saved on this phone).
  const [fresh, setFresh] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const d = await backend.getRecs(token);
      if (!d) {
        setState('missing');
        return;
      }
      setData(d);
      cache.saveRecs(token, d);
      void saveRecsData(token, d);
      setState('ok');
      setFresh(true);
    } catch {
      // No signal: use the copy saved on this phone (browser storage first, then the offline download).
      const saved = cache.recs(token) ?? (await readRecsData(token))?.data ?? null;
      if (saved) setData((d) => d ?? saved);
      setState((s) => (s === 'ok' || saved ? 'offline' : 'missing'));
    }
  }, [token]);
  const pack = useOfflinePack(token, data, fresh, state === 'offline');

  useEffect(() => {
    void refresh();
    const onFocus = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [refresh]);

  // "Bali, Indonesia" reads as "Bali recs".
  const where = data?.trip.destination?.split(',')[0].trim() || '';
  useEffect(() => {
    document.title = where ? `${where} recs` : 'Recs';
  }, [where]);

  const [cat, setCat] = useState<string | null>(null);
  // Recommended places last so their pins sit on top of the rest. The category filter applies to the map too.
  const pins = useMemo<Pin[]>(() => (data?.places ?? []).filter((p) => p.lat != null && p.lng != null && (!cat || placeCats(p).some((c) => c.key === cat)))
    .sort((a, b) => Number(Boolean(a.recommended)) - Number(Boolean(b.recommended)))
    .map((p) => ({ id: p.id, lat: p.lat!, lng: p.lng!, emoji: placeMeta(p).emoji, label: p.name, tone: p.recommended ? 'rec' as const : 'plain' as const })), [data, cat]);
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<string | null>(null);
  const [noteFor, setNoteFor] = useState<SharedRec | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  if (state === 'missing' && !data) {
    return <div className="center-screen"><div className="card narrow">{navigator.onLine
      ? <><h2>Link not available</h2><p className="muted">This recs link has been switched off or replaced. Ask for a new one.</p></>
      : <><h2>No signal</h2><p className="muted">This page hasn’t been saved on this phone yet. Open it again with signal and tap Download for offline.</p></>}</div></div>;
  }
  if (!data) return <div className="center-screen"><div className="spinner" /></div>;

  const qq = fold(query.trim());
  const match = (p: SharedRec) => (!cat || placeCats(p).some((c) => c.key === cat)) && (!qq || fold(p.name).includes(qq));
  // The area filter is for the list only: the map already shows where things are.
  const inArea = (p: SharedRec) => view !== 'list' || !area || areasOf(p).includes(area);
  const shown = data.places.filter((p) => match(p) && inArea(p));
  const areaCounts = new Map<string, number>();
  for (const p of data.places) for (const a of areasOf(p)) areaCounts.set(a, (areaCounts.get(a) ?? 0) + 1);
  // Areas with the most places first, so it's easy to see where most of the recs are. "Other" stays last.
  const areas = AREAS.filter((a) => areaCounts.has(a))
    .sort((a, b) => Number(a === 'Other') - Number(b === 'Other') || (areaCounts.get(b) ?? 0) - (areaCounts.get(a) ?? 0) || AREAS.indexOf(a) - AREAS.indexOf(b));
  // Category chips across every place on the page, biggest first.
  const groups = new Map<string, { emoji: string; label: string; count: number }>();
  for (const p of data.places) for (const c of placeCats(p)) {
    const g = groups.get(c.key) ?? { emoji: c.emoji, label: c.label, count: 0 };
    g.count++;
    groups.set(c.key, g);
  }
  const chips = [...groups.entries()].sort((a, b) => b[1].count - a[1].count);
  const chipRow = (
    <div className="chips" role="group" aria-label="Filter by type of place">
      <button className={!cat ? 'chip on' : 'chip'} aria-pressed={!cat} onClick={() => { setCat(null); setSelected(null); }}>All {data.places.length}</button>
      {chips.map(([key, g]) => (
        <button key={key} className={cat === key ? 'chip on' : 'chip'} aria-pressed={cat === key} onClick={() => { setCat(cat === key ? null : key); setSelected(null); }}>{g.emoji} {g.label} {g.count}</button>
      ))}
    </div>
  );
  // The list is grouped by type (each place under its main type, or under the chosen type when one is picked).
  // Within a type: top picks, then other recommendations, then places only noted.
  const order = new Map(chips.map(([key], i) => [key, i]));
  const sections = new Map<string, { emoji: string; label: string; recs: SharedRec[]; noted: SharedRec[] }>();
  for (const p of shown) {
    const c = (cat && placeCats(p).find((x) => x.key === cat)) || placeCats(p)[0];
    const s = sections.get(c.key) ?? { emoji: c.emoji, label: c.label, recs: [], noted: [] };
    (p.recommended ? s.recs : s.noted).push(p);
    sections.set(c.key, s);
  }
  const sectionList = [...sections.entries()].sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99))
    .map(([key, s]) => ({ key, ...s, recs: [...s.recs].sort((a, b) => Number(Boolean(b.rec_top)) - Number(Boolean(a.rec_top))) }));
  const picked = data.places.find((p) => p.id === selected);
  return (
    <div className="share-page">
      <header className="share-head">
        <div className="share-head-inner">
          <span className="wordmark"><span className="mark"><Icon name="directions" size={12} /></span>Trip HQ</span>
          <span className="live">{state === 'offline'
            ? (pack.status?.state === 'ok' ? 'No signal · using the copy saved on this phone' : 'No signal · showing the last loaded version')
            : pack.status?.state === 'ok' && pack.st.kind === 'saved' && !pack.newRecs.length ? 'Recommendations · saved for offline ✓' : 'Recommendations · read-only'}</span>
        </div>
      </header>
      {pack.offerNew && state !== 'offline' && <NewRecsSheet pack={pack} />}
      <main className="share-main recs-main">
        {data.trip.is_example && <ExampleBanner />}
        <div className="recs-intro">
          <h1>{where ? `${where} recs` : 'Our recs'}</h1>
          <p className="muted">Where we ate, trained and went out, sorted by type. New here? Start with the Guide.</p>
        </div>
        {data.places.length === 0 ? (
          <p className="muted">No recommendations yet. Check back soon.</p>
        ) : (
          <>
            <Segmented value={view} onChange={(v) => { setView(v); setSelected(null); }}
              options={[{ value: 'guide', label: 'Guide' }, { value: 'list', label: 'List' }, { value: 'map', label: 'Map' }]} />
            {view === 'guide' ? (
              <>
                <OfflineCard pack={pack} offline={state === 'offline'} />
                <Guide chips={chips.slice(0, 4).map(([, g]) => `${g.emoji} ${g.label}`)}
                  onList={() => setView('list')} onMap={() => setView('map')} />
              </>
            ) : view === 'map' ? (
              <>
              {chipRow}
              <div className={picked ? 'map-shell has-banner' : 'map-shell'}>
                <MapGuard>
                  <Suspense fallback={<div className="map-wrap"><div className="map map-loading">Loading map…</div></div>}>
                    <PlacesMap pins={pins} selected={selected} onSelect={setSelected} />
                  </Suspense>
                </MapGuard>
                <p className="recs-legend"><span className="legend-dot rec" />Recommended<span className="legend-dot plain" />Noted, not tried yet</p>
                {picked && (
                  <div className="map-banner recs-banner" role="button" tabIndex={0} onClick={() => setOpenId(picked.id)}
                    onKeyDown={(e) => e.key === 'Enter' && setOpenId(picked.id)} aria-label={`${picked.name}, open details`}>
                    <span className="place-thumb large emoji">{placeMeta(picked).emoji}</span>
                    <div className="map-banner-main">
                      <div className="map-banner-title">{picked.name}{picked.rec_top ? ' ★' : ''}</div>
                      <div className="map-banner-sub">{[picked.recommended ? (picked.rec_top ? 'Top pick' : 'Recommended') : 'Noted, not tried yet', shortArea(picked.address)].filter(Boolean).join(' · ')}</div>
                      {picked.rec_note && <div className="map-banner-note">{picked.rec_note}</div>}
                      <div className="map-banner-links" onClick={(e) => e.stopPropagation()}><RecLinks p={picked} /><button type="button" className="link-btn" onClick={() => setNoteFor(picked)}>Add a note</button></div>
                    </div>
                    <button type="button" className="map-banner-x" aria-label="Close" onClick={(e) => { e.stopPropagation(); setSelected(null); }}><Icon name="x" size={14} /></button>
                  </div>
                )}
              </div>
              </>
            ) : (
              <>
                <div className="place-search" role="search">
                  <Icon name="search" size={18} />
                  <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search places…" aria-label="Search places by name" autoComplete="off" />
                </div>
                <div className="chips area-chips" role="group" aria-label="Filter by area">
                  <button className={!area ? 'chip on' : 'chip'} aria-pressed={!area} onClick={() => setArea(null)}>📍 All areas</button>
                  {areas.map((a) => (
                    <button key={a} className={area === a ? 'chip on' : 'chip'} aria-pressed={area === a} onClick={() => setArea(area === a ? null : a)}>{a} {areaCounts.get(a)}</button>
                  ))}
                </div>
                {chipRow}
                {shown.length === 0 && <p className="muted small">No places match. <button className="link-btn" onClick={() => { setCat(null); setQuery(''); setArea(null); }}>Show all</button></p>}
                {sectionList.map((sec) => (
                  <section key={sec.key} className="recs-section">
                    <h2 className="section-title">{sec.emoji} {sec.label}</h2>
                    {sec.recs.length > 0 && <div className="place-grid">{sec.recs.map((p) => <RecCard key={p.id} p={p} onOpen={() => setOpenId(p.id)} onNote={() => setNoteFor(p)} />)}</div>}
                    {sec.noted.length > 0 && (
                      <>
                        {sec.recs.length > 0 && <p className="muted small noted-label">Noted, not tried yet</p>}
                        <ul className="saved-list">{sec.noted.map((p) => <SavedRow key={p.id} p={p} onOpen={() => setOpenId(p.id)} onNote={() => setNoteFor(p)} />)}</ul>
                      </>
                    )}
                  </section>
                ))}
              </>
            )}
          </>
        )}
        <p className="credit">Shared from Trip HQ</p>
        {openId && !noteFor && data.places.some((p) => p.id === openId) && (
          <RecDetail token={token} p={data.places.find((p) => p.id === openId)!} onClose={() => setOpenId(null)} onNote={() => setNoteFor(data.places.find((p) => p.id === openId)!)} />
        )}
        {noteFor && <NoteSheet token={token} place={noteFor} onClose={() => setNoteFor(null)} />}
      </main>
    </div>
  );
}

function RecCard({ p, onOpen, onNote }: { p: SharedRec; onOpen: () => void; onNote: () => void }) {
  const open = openState(p.hours, new Date());
  const area = shortArea(p.address);
  return (
    <article className="card rec-card" role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === 'Enter' && onOpen()} aria-label={`${p.name}, open details`}>
      <span className="place-thumb emoji">{placeMeta(p).emoji}</span>
      <div className="place-main">
        <h3 className="item-title">{p.name}{p.rec_top && <span className="rec-star" aria-label="Top pick"> ★</span>}</h3>
        <CatBadges cats={placeCats(p)} />
        <div className="item-sub">
          <span className="rec-tag">{p.rec_top ? 'Top pick' : 'Recommended'}</span>
          {area && ` · ${area}`}{open && ' · '}
          {open && <span className={`hours-badge ${open.open ? 'open' : 'closed'}`}>{open.open ? 'Open now' : 'Closed now'}</span>}
        </div>
        {p.rec_note && <p className="rec-note">{p.rec_note}</p>}
        {p.rec_order && <p className="rec-line"><span className="rec-label get">Get</span>{p.rec_order}</p>}
        {p.rec_skip && <p className="rec-line"><span className="rec-label skip">Skip</span>{p.rec_skip}</p>}
        <div className="item-foot" onClick={(e) => e.stopPropagation()}><RecLinks p={p} /><button type="button" className="link-btn" onClick={onNote}>Add a note</button></div>
      </div>
    </article>
  );
}

/** A saved place we haven't recommended: one compact row. */
function SavedRow({ p, onOpen, onNote }: { p: SharedRec; onOpen: () => void; onNote: () => void }) {
  const map = openInMapsUrl(p);
  const area = shortArea(p.address);
  return (
    <li className="saved-row" role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === 'Enter' && onOpen()} aria-label={`${p.name}, open details`}>
      <span className="saved-emoji" aria-hidden="true">{placeMeta(p).emoji}</span>
      <span className="saved-main">
        <span className="saved-name">{p.name}</span>
        <span className="saved-sub">{['Noted', area].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="saved-actions" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="link-btn saved-note" onClick={onNote} aria-label={`Add a note about ${p.name}`}><Icon name="message" size={16} />Note</button>
        {map && <a className="saved-map" href={map} target="_blank" rel="noreferrer" aria-label={`${p.name} in Google Maps`}><Icon name="map" size={16} />Google Maps</a>}
      </span>
    </li>
  );
}

/** Lower-case without accents, for search. */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function RecLinks({ p }: { p: SharedRec }) {
  const map = openInMapsUrl(p);
  const site = safeHttpUrl(p.website);
  return (
    <span className="map-links">
      {map && <a href={map} target="_blank" rel="noreferrer"><Icon name="map" size={16} />Google Maps</a>}
      {site && <a href={site} target="_blank" rel="noreferrer"><Icon name="external" size={16} />Website</a>}
    </span>
  );
}

const NAME_KEY = 'triphq-recs-name';

/** A friend's note on a place. Goes only to the trip owner, never onto this page. */
function NoteSheet({ token, place, onClose }: { token: string; place: SharedRec; onClose: () => void }) {
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem(NAME_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');
  const send = async () => {
    if (!name.trim()) return setError('Add your name');
    if (!note.trim()) return setError('Write a note');
    setState('sending');
    setError('');
    try {
      await backend.addFriendNote(token, place.id, name.trim(), note.trim());
      try {
        localStorage.setItem(NAME_KEY, name.trim());
      } catch {
        /* not saved */
      }
      setState('sent');
    } catch (e) {
      setState('idle');
      setError(navigator.onLine ? (e as Error).message : 'You’re offline. Try again with signal.');
    }
  };
  return (
    <Sheet title={`Note on ${place.name}`} onClose={onClose}
      footer={state === 'sent' ? <button className="btn btn-primary" onClick={onClose}>Done</button>
        : <button className="btn btn-primary" disabled={state === 'sending'} onClick={() => void send()}>{state === 'sending' ? 'Sending…' : 'Send note'}</button>}>
      {state === 'sent' ? (
        <p>Thanks, your note’s been sent. It goes straight to whoever shared this page.</p>
      ) : (
        <>
          <p className="muted small">Been here? Say what you thought, what to order or what to skip. Only whoever shared this page sees your note. It isn’t posted on the page.</p>
          <Field label="Your name"><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoComplete="given-name" /></Field>
          <Field label="Your note"><textarea rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Get the tuna tostadas, skip the cocktails" /></Field>
          {error && <p className="warn" role="alert">{error}</p>}
        </>
      )}
    </Sheet>
  );
}

/** The pop-up when a place is tapped: photos, recs notes, address, the week's hours, links and other locations. */
function RecDetail({ token, p, onClose, onNote }: { token: string; p: SharedRec; onClose: () => void; onNote: () => void }) {
  const [photos, setPhotos] = useState<Array<{ id: string; mime: string; data: string }> | null>(p.photo_count ? null : []);
  useEffect(() => {
    if (!p.photo_count) return;
    let live = true;
    let gotNet = false;
    // Show the copy saved on this phone straight away, then the live photos when there's signal (and save those).
    void readPhotos(token, p.id).then((saved) => { if (live && !gotNet && saved?.length) setPhotos(saved); });
    backend.getRecsPhotos(token, p.id).then((r) => {
      gotNet = true;
      if (live) setPhotos(r);
      void savePhotos(token, p.id, r);
    }).catch(async () => {
      const saved = await readPhotos(token, p.id);
      if (live) setPhotos((cur) => (cur && cur.length ? cur : saved ?? []));
    });
    return () => { live = false; };
  }, [token, p.id, p.photo_count]);
  const branches = Array.isArray(p.branches) ? p.branches : [];
  return (
    <Sheet title={p.name} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onNote}><Icon name="message" size={16} />Add a note</button>
        <span className="spacer" />
        {openInMapsUrl(p) && <a className="btn btn-primary" href={openInMapsUrl(p)!} target="_blank" rel="noreferrer"><Icon name="map" size={16} />Open in Google Maps</a>}
      </>}>
      {(photos === null || photos.length > 0) && (
        <div className="photo-strip">
          {photos === null ? <div className="photo-slot loading" /> : photos.map((ph) => (
            <figure key={ph.id} className="photo-slot"><img src={`data:${ph.mime};base64,${ph.data}`} alt="" /></figure>
          ))}
        </div>
      )}
      <CatBadges cats={placeCats(p)} />
      {p.recommended && (
        <div className="recs-fields">
          <span className="rec-flag">★ {p.rec_top ? 'Top pick' : 'Recommended'}</span>
          {p.rec_note && <p className="rec-note">{p.rec_note}</p>}
          {p.rec_order && <p className="rec-line"><span className="rec-label get">Get</span>{p.rec_order}</p>}
          {p.rec_skip && <p className="rec-line"><span className="rec-label skip">Skip</span>{p.rec_skip}</p>}
        </div>
      )}
      {p.address && <p className="detail-meta">{p.address}</p>}
      {p.hours && <HoursBlock hours={p.hours} />}
      <div className="item-foot detail-links"><RecLinks p={p} /></div>
      {branches.length > 0 && (
        <div className="locations">
          <p className="locations-head">{branches.length + 1} locations</p>
          {[{ label: shortArea(p.address) || 'Main', lat: p.lat, lng: p.lng, maps_url: p.maps_url, address: p.address }, ...branches].map((b, n) => {
            const url = openInMapsUrl({ ...b, name: `${p.name} ${b.label}` });
            return (
              <div key={n} className="location-row">
                <span className="location-name">{b.label}</span>
                {b.address && <span className="location-sub">{b.address}</span>}
                {url && <span className="map-links"><a href={url} target="_blank" rel="noreferrer"><Icon name="map" size={16} />Map</a></span>}
              </div>
            );
          })}
        </div>
      )}
      {!p.recommended && <p className="muted small">On our list but not tried yet. Been? Tap Add a note to tell us.</p>}
    </Sheet>
  );
}

/** The first thing friends see: how to use the page, in a few short points. */
function Guide({ chips, onList, onMap }: { chips: string[]; onList: () => void; onMap: () => void }) {
  return (
    <section className="card recs-guide">
      <h2>How this works</h2>
      <ol>
        <li><strong>Places are grouped by type</strong>, like cafés, restaurants and gyms. In each group, recommended places come first: we went and liked them, with why, what to get and what to skip. Top picks have a ★.</li>
        <li><strong>Noted places come after them in the same group.</strong> They’re on our list but we haven’t been or written them up yet.</li>
        <li><strong>List</strong> shows them all. Filter by area (Canggu, Uluwatu, Seminyak and so on) and by type{chips.length ? ` (${chips.join(', ')} and more)` : ''}, or search by name. Tap any place for photos, opening hours and other locations. Every place has an Open in Google Maps button for directions.</li>
        <li><strong>Map</strong> shows where everything is. <span className="guide-pin rec" /> Coloured pins are our recommendations. <span className="guide-pin plain" /> Grey pins are noted but not tried. Tap a pin, then tap its card for details.</li>
        <li><strong>Been somewhere?</strong> If you go to a place we haven’t recommended, or you disagree with us, tap <strong>Add a note</strong> on it and tell us what you thought. Only we see your note, and it helps us keep this list good.</li>
      </ol>
      <div className="btn-row">
        <button className="btn btn-primary" onClick={onList}>Open the list</button>
        <button className="btn" onClick={onMap}>Open the map</button>
      </div>
    </section>
  );
}

/** Areas for the list filter, in order. A place counts in every area it has a location in. */
const AREAS = ['Uluwatu & Bukit', 'Nusa Dua', 'Kuta', 'Seminyak', 'Canggu', 'Pererenan & Seseh', 'Tabanan', 'Ubud', 'Other'];

/** Which area a pin is in, roughly, by where it sits on the map. */
function areaAt(lat: number, lng: number): string {
  if (lat > -8.56) return 'Ubud';
  if (lat < -8.76) return lng > 115.2 ? 'Nusa Dua' : 'Uluwatu & Bukit';
  if (lat < -8.7) return 'Kuta';
  if (lat < -8.668) return 'Seminyak';
  if (lng < 115.105) return 'Tabanan';
  if (lng < 115.128) return 'Pererenan & Seseh';
  return 'Canggu';
}

/** An area from words in an address or label, for a location with no pin. */
function areaFromText(t: string): string | null {
  const s = t.toLowerCase();
  if (/uluwatu|pecatu|bingin|ungasan|padang|jimbaran|melasti|balangan/.test(s)) return 'Uluwatu & Bukit';
  if (/nusa dua/.test(s)) return 'Nusa Dua';
  if (/seminyak|petitenget|kerobokan/.test(s)) return 'Seminyak';
  if (/pererenan|seseh|cemagi|munggu/.test(s)) return 'Pererenan & Seseh';
  if (/canggu|berawa|batu bolong|tibubeneng/.test(s)) return 'Canggu';
  if (/kuta|legian/.test(s)) return 'Kuta';
  if (/ubud/.test(s)) return 'Ubud';
  if (/tabanan/.test(s)) return 'Tabanan';
  return null;
}

function areasOf(p: SharedRec): string[] {
  const out = new Set<string>();
  const add = (lat: number | null | undefined, lng: number | null | undefined, text: string) => {
    const a = lat != null && lng != null ? areaAt(lat, lng) : areaFromText(text);
    if (a) out.add(a);
  };
  add(p.lat, p.lng, `${p.address ?? ''} ${p.name}`);
  for (const b of Array.isArray(p.branches) ? p.branches : []) add(b.lat, b.lng, `${b.label} ${b.address ?? ''}`);
  if (out.size === 0) out.add('Other');
  return [...out];
}

/* ---------- Offline download ---------- */

type PackUi =
  | { kind: 'unsupported' }
  | { kind: 'checking' }
  | { kind: 'none' }
  | { kind: 'saving'; progress: Progress; background: boolean; newOnly: boolean }
  | { kind: 'saved' }
  | { kind: 'partial' }
  | { kind: 'failed'; failed: number; why: string };

interface Pack {
  st: PackUi;
  status: PackStatus | null;
  download: () => void;
  /** Recommendations added since this phone's copy was saved (empty when nothing was saved, or nothing is new). */
  newRecs: SharedRec[];
  /** The pop-up offering to save the new recommendations is showing. */
  offerNew: boolean;
  /** What happened to the last "save the new ones": shown in the pop-up. */
  newResult: 'idle' | 'done' | 'failed';
  saveNew: () => void;
  closeNew: () => void;
}

/** The offline copy of this page: what's saved, and the download. Re-checks on every visit. With signal and a copy
 *  saved before: when recommendations were added since, a pop-up offers to save just the new parts (and nothing
 *  updates by itself until then); otherwise it brings the copy up to date by itself, only fetching what changed. */
function useOfflinePack(token: string, data: SharedRecs | null, fresh: boolean, offline: boolean): Pack {
  const [st, setSt] = useState<PackUi>(() => (offlineSupported() ? { kind: 'checking' } : { kind: 'unsupported' }));
  const [status, setStatus] = useState<PackStatus | null>(null);
  const [newRecs, setNewRecs] = useState<SharedRec[]>([]);
  const [offerNew, setOfferNew] = useState(false);
  const [newResult, setNewResult] = useState<'idle' | 'done' | 'failed'>('idle');
  const busy = useRef(false);
  const failReason = useRef('');
  const dataRef = useRef(data);
  dataRef.current = data;

  /** New recommendations: on the page now, not in what this phone's saved copy holds. Only once something was saved. */
  const findNew = useCallback(async (d: SharedRecs | null): Promise<SharedRec[]> => {
    if (!d || !offlineSupported()) return [];
    const m = await readManifest(token);
    if (!m) return [];
    let base = baselineRecIds(m, await readRecsData(token));
    // PREVIEW ONLY (not merged): ?try-new pretends AVLI wasn't in the saved copy, once, so the pop-up can be tried.
    if (base && /[?&]try-new/.test(location.search) && !sessionStorage.getItem('try-new-done')) {
      const avli = d.places.find((p) => p.recommended && /^avli/i.test(p.name));
      if (avli) base = base.filter((id) => id !== avli.id);
    }
    return newRecsSince(base, d);
  }, [token]);

  const run = useCallback(async (background: boolean, newOnly = false) => {
    const d = dataRef.current;
    if (!d || busy.current || !offlineSupported()) return;
    busy.current = true;
    setSt({ kind: 'saving', progress: { done: 0, total: 0 }, background, newOnly });
    let failed = 0;
    failReason.current = '';
    try {
      const r = await downloadRecs(token, d, (id) => backend.getRecsPhotos(token, id), (progress) => setSt({ kind: 'saving', progress, background, newOnly }));
      failed = r.ok ? 0 : Math.max(1, r.failed);
    } catch (e) {
      failed = 1;
      if (!lastFailure()) console.warn('offline download', e);
      failReason.current = `${(e as Error).message || e}`.slice(0, 160);
    }
    // The tick only comes from reading back what's actually stored, never from the download finishing.
    const s = await checkRecs(token, true);
    // And the new recommendations only count as saved once the saved copy itself lists them.
    const left = await findNew(d);
    setStatus(s);
    setNewRecs(left);
    if (newOnly && s.state === 'ok' && !failed) sessionStorage.setItem('try-new-done', '1'); // PREVIEW ONLY
    const leftNow = newOnly && s.state === 'ok' && !failed ? await findNew(d) : left;
    setNewRecs(leftNow);
    if (newOnly) setNewResult(s.state === 'ok' && !failed && !leftNow.length ? 'done' : 'failed');
    setSt(s.state === 'ok' && !failed ? { kind: 'saved' } : s.state === 'none' || !background ? { kind: 'failed', failed, why: failReason.current || lastFailure() || (s.helper ? (s.missing ? `${s.missing} of ${s.items} parts didn’t check out` : '') : 'offline helper not ready') } : { kind: 'partial' });
    busy.current = false;
  }, [token, findNew]);

  const checked = useRef(false);
  useEffect(() => {
    if (!offlineSupported() || checked.current || !(fresh || offline)) return;
    checked.current = true;
    void (async () => {
      const s = await checkRecs(token);
      setStatus(s);
      setSt(s.state === 'none' ? { kind: 'none' } : s.state === 'ok' ? { kind: 'saved' } : { kind: 'partial' });
      const added = await findNew(dataRef.current);
      setNewRecs(added);
      if (s.state === 'none' || !fresh || !navigator.onLine || !dataRef.current) return;
      // New recommendations: ask first, and leave the saved copy as it is until they say yes.
      if (added.length) setOfferNew(true);
      else if (s.state === 'partial' || (s.manifest && (await isStale(s.manifest, dataRef.current)))) void run(true);
    })();
  }, [token, fresh, offline, run, findNew]);

  // The page refreshes when it's opened again: look again for recommendations added since.
  useEffect(() => {
    if (!checked.current || busy.current) return;
    void findNew(data).then((added) => {
      setNewRecs(added);
      if (added.length && fresh && navigator.onLine) setNewResult((r) => (r === 'done' ? 'idle' : r));
    });
  }, [data, fresh, findNew]);

  return {
    st, status, newRecs, offerNew, newResult,
    download: () => void run(false),
    saveNew: () => { setOfferNew(true); setNewResult('idle'); void run(false, true); },
    closeNew: () => setOfferNew(false),
  };
}

/** The first sentence of the note, as a one-line reason. */
const recLine = (p: SharedRec) => {
  const t = (p.rec_note ?? '').trim();
  const m = t.match(/^[\s\S]*?[.!?](?=\s|$)/);
  return (m ? m[0] : t).slice(0, 140);
};

/** The pop-up when recommendations were added after this phone saved the page. */
function NewRecsSheet({ pack }: { pack: Pack }) {
  const { st, newResult } = pack;
  // Keep naming the places once they're saved (the live list of new ones is empty by then).
  const last = useRef(pack.newRecs);
  if (pack.newRecs.length) last.current = pack.newRecs;
  const newRecs = last.current;
  const saving = st.kind === 'saving';
  const many = newRecs.length > 1;
  const title = newResult === 'done' ? 'Saved for offline' : many ? 'New recommendations' : 'New recommendation';
  if (newResult === 'done') {
    return (
      <Sheet title={title} onClose={pack.closeNew} footer={<button className="btn btn-primary" onClick={pack.closeNew}>Done</button>}>
        <div className="offline-row">
          <span className="offline-tick" aria-hidden="true"><Icon name="check" size={20} /></span>
          <p className="muted small">Checked on this phone just now. The new {many ? 'places open' : 'place opens'} with no signal, along with everything you saved before.</p>
        </div>
      </Sheet>
    );
  }
  const shown = newRecs;
  return (
    <Sheet title={title} onClose={pack.closeNew}
      footer={saving ? undefined : (
        <>
          <button className="btn btn-primary" onClick={pack.saveNew}><Icon name="download" size={18} />{newResult === 'failed' ? 'Try again' : 'Save offline'}</button>
          <button className="btn" onClick={pack.closeNew}>Not now</button>
        </>
      )}>
      <p className="muted small new-recs-lead">Added since you saved this page for offline:</p>
      <ul className="new-recs">
        {shown.map((p) => (
          <li key={p.id}>
            <span className="new-recs-emoji" aria-hidden="true">{placeMeta(p).emoji}</span>
            <div><strong>{p.name}</strong>{recLine(p) && <p className="muted small">{recLine(p)}</p>}</div>
          </li>
        ))}
      </ul>
      {saving ? (
        <SaveProgress st={st} />
      ) : newResult === 'failed' ? (
        <p className="muted small">That didn’t finish, so the copy on this phone is as it was. Check your signal and try again.</p>
      ) : (
        <p className="muted small">Save {many ? 'them' : 'it'} so {many ? 'they open' : 'it opens'} with no signal too. Only the new parts download, not the whole page again.</p>
      )}
    </Sheet>
  );
}

function SaveProgress({ st }: { st: Extract<PackUi, { kind: 'saving' }> }) {
  const { done, total } = st.progress;
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="offline-progress" aria-live="polite">
      <div className="offline-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={done}>
        <span style={{ width: total ? `${pct}%` : '4%' }} />
      </div>
      <p className="muted small">{total ? `${done} of ${total} saved (${pct}%)` : 'Getting ready…'} Keep this page open until the tick shows.</p>
    </div>
  );
}

function OfflineCard({ pack, offline }: { pack: Pack; offline: boolean }) {
  const { st, status, newRecs } = pack;
  if (st.kind === 'unsupported') {
    return <section className="card offline-card"><p className="muted small">This browser can’t save the page for offline use. Open the link in Safari or Chrome to save it.</p></section>;
  }
  const mb = status?.bytes ? Math.max(1, Math.round(status.bytes / 1e6)) : null;
  const when = status?.savedAt ? new Date(status.savedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  if (st.kind === 'saved' && newRecs.length) {
    const names = newRecs.map((p) => p.name).join(', ');
    return (
      <section className="card offline-card" aria-live="polite">
        <h2>{newRecs.length > 1 ? 'New recommendations to save' : 'New recommendation to save'}</h2>
        <p className="muted small">Added since you saved this page: {names}. Everything else is saved on this phone{when ? ` (saved ${when})` : ''}.</p>
        {offline
          ? <p className="muted small">{newRecs.length > 1 ? 'These aren’t' : 'This isn’t'} fully saved yet, so photos may not show. Save {newRecs.length > 1 ? 'them' : 'it'} next time you have signal.</p>
          : <button className="btn btn-primary offline-btn" onClick={pack.saveNew}><Icon name="download" size={18} />Save {newRecs.length > 1 ? 'them' : 'it'} offline</button>}
      </section>
    );
  }
  if (st.kind === 'saved') {
    return (
      <section className="card offline-card done" aria-live="polite">
        <div className="offline-row">
          <span className="offline-tick" aria-hidden="true"><Icon name="check" size={20} /></span>
          <div className="offline-main">
            <h2>Saved for offline</h2>
            <p className="muted small">Checked on this phone just now: all {status?.items ?? ''} parts are there{mb ? `, about ${mb} MB` : ''}. Saved {when}. The list, map, photos and hours open with no signal. Open this same link in this browser.</p>
            <p className="muted small">{status?.persisted
              ? 'Your browser has agreed to keep it.'
              : 'Your browser may clear it if the phone runs low on space or the site goes unused for a while (on iPhone, open it about once a week). This page checks each time and says if anything’s gone.'}</p>
          </div>
        </div>
        {!offline && <button className="link-btn" onClick={pack.download}>Download again</button>}
      </section>
    );
  }
  if (st.kind === 'saving') {
    return (
      <section className="card offline-card" aria-live="polite">
        <h2>{st.newOnly ? (newRecs.length > 1 ? 'Saving the new recommendations…' : 'Saving the new recommendation…') : st.background ? 'Updating your offline copy…' : 'Saving for offline…'}</h2>
        <SaveProgress st={st} />
      </section>
    );
  }
  const title = st.kind === 'partial' ? 'Part of the offline copy is missing'
    : st.kind === 'failed' ? 'The download didn’t finish' : 'Going somewhere with no signal?';
  const text = st.kind === 'partial'
    ? (offline ? 'Some of what was saved on this phone is gone. Download again next time you have signal.' : 'Some of what was saved on this phone is gone. Download again to put it back.')
    : st.kind === 'failed'
      ? `${st.failed > 1 ? `${st.failed} parts` : 'Part of it'} couldn’t be saved. Check your signal (Wi‑Fi is best) and try again.`
      : 'Download this page while you have signal, Wi‑Fi is best. The list, the map of the area, photos and opening hours are saved on this phone, so the page opens even with no signal.';
  return (
    <section className="card offline-card">
      <h2>{title}</h2>
      <p className="muted small">{text}</p>
      {st.kind === 'failed' && st.why && <p className="muted small offline-why">Details: {st.why}</p>}
      <button className="btn btn-primary offline-btn" disabled={offline || st.kind === 'checking'} onClick={pack.download}>
        <Icon name="download" size={18} />{st.kind === 'none' || st.kind === 'checking' ? 'Download for offline' : 'Download again'}
      </button>
    </section>
  );
}

/** Keeps the rest of the page working if the map can't load (no signal before it was ever opened, or a blocked map server). */
class MapGuard extends Component<{ children: React.ReactNode }, { failed: string | null }> {
  state = { failed: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    const msg = String((e as Error)?.message || e);
    // Phones draw maps with WebGL; a browser with it switched off can't show the map at all.
    return { failed: /webgl|requestedAttributes/i.test(msg) ? 'This browser can’t draw maps (WebGL is off). The list still works.' : msg.slice(0, 140) };
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="map-wrap"><div className="map map-loading">
          <span>The map couldn’t load. {navigator.onLine ? 'Reload the page to try again.' : 'Try again with signal.'}<br /><small className="muted">{this.state.failed}</small></span>
        </div></div>
      );
    }
    return this.props.children;
  }
}
