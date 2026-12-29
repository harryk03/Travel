import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { backend, cache } from '../lib/config';
import { openState } from '../lib/hours';
import { openInMapsUrl, safeHttpUrl } from '../lib/maps';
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

  const refresh = useCallback(async () => {
    try {
      const d = await backend.getRecs(token);
      if (!d) {
        setState('missing');
        return;
      }
      setData(d);
      cache.saveRecs(token, d);
      setState('ok');
    } catch {
      setState((s) => (s === 'ok' || cache.recs(token) ? 'offline' : 'missing'));
    }
  }, [token]);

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
    return <div className="center-screen"><div className="card narrow"><h2>Link not available</h2><p className="muted">This recs link has been switched off or replaced. Ask for a new one.</p></div></div>;
  }
  if (!data) return <div className="center-screen"><div className="spinner" /></div>;

  const qq = fold(query.trim());
  const match = (p: SharedRec) => (!cat || placeCats(p).some((c) => c.key === cat)) && (!qq || fold(p.name).includes(qq));
  // The area filter is for the list only: the map already shows where things are.
  const inArea = (p: SharedRec) => view !== 'list' || !area || areasOf(p).includes(area);
  const allRecs = data.places.filter((p) => p.recommended);
  const allOthers = data.places.filter((p) => !p.recommended);
  const recs = allRecs.filter((p) => match(p) && inArea(p));
  const top = recs.filter((p) => p.rec_top);
  const rest = recs.filter((p) => !p.rec_top);
  const others = allOthers.filter((p) => match(p) && inArea(p));
  const areaCounts = new Map<string, number>();
  for (const p of data.places) for (const a of areasOf(p)) areaCounts.set(a, (areaCounts.get(a) ?? 0) + 1);
  const areas = AREAS.filter((a) => areaCounts.has(a));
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
  const picked = data.places.find((p) => p.id === selected);
  return (
    <div className="share-page">
      <header className="share-head">
        <div className="share-head-inner">
          <span className="wordmark"><span className="mark"><Icon name="directions" size={12} /></span>Trip HQ</span>
          <span className="live">{state === 'offline' ? 'Offline, showing the last loaded version' : 'Recommendations · read-only'}</span>
        </div>
      </header>
      <main className="share-main recs-main">
        {data.trip.is_example && <ExampleBanner />}
        <div className="recs-intro">
          <h1>{where ? `${where} recs` : 'Our recs'}</h1>
          <p className="muted">Where we ate, trained and went out, plus everything else we saved. New here? Start with the Guide.</p>
        </div>
        {data.places.length === 0 ? (
          <p className="muted">No recommendations yet. Check back soon.</p>
        ) : (
          <>
            <Segmented value={view} onChange={(v) => { setView(v); setSelected(null); }}
              options={[{ value: 'guide', label: 'Guide' }, { value: 'list', label: 'List' }, { value: 'map', label: 'Map' }]} />
            {view === 'guide' ? (
              <Guide recs={allRecs.length} others={allOthers.length} chips={chips.slice(0, 4).map(([, g]) => `${g.emoji} ${g.label}`)}
                onList={() => setView('list')} onMap={() => setView('map')} />
            ) : view === 'map' ? (
              <>
              {chipRow}
              <div className={picked ? 'map-shell has-banner' : 'map-shell'}>
                <Suspense fallback={<div className="map-wrap"><div className="map map-loading">Loading map…</div></div>}>
                  <PlacesMap pins={pins} selected={selected} onSelect={setSelected} />
                </Suspense>
                <p className="recs-legend"><span className="legend-dot rec" />Recommended {recs.length}<span className="legend-dot plain" />Saved, not tried yet {others.length}</p>
                {picked && (
                  <div className="map-banner recs-banner" role="button" tabIndex={0} onClick={() => setOpenId(picked.id)}
                    onKeyDown={(e) => e.key === 'Enter' && setOpenId(picked.id)} aria-label={`${picked.name}, open details`}>
                    <span className="place-thumb large emoji">{placeMeta(picked).emoji}</span>
                    <div className="map-banner-main">
                      <div className="map-banner-title">{picked.name}{picked.rec_top ? ' ★' : ''}</div>
                      <div className="map-banner-sub">{[picked.recommended ? (picked.rec_top ? 'Top pick' : 'Recommended') : 'Saved, not tried yet', shortArea(picked.address)].filter(Boolean).join(' · ')}</div>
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
                {recs.length === 0 && others.length === 0 && <p className="muted small">No places match. <button className="link-btn" onClick={() => { setCat(null); setQuery(''); setArea(null); }}>Show all</button></p>}
                {top.length > 0 && (
                  <section className="recs-section">
                    <h2 className="section-title">Top picks</h2>
                    <div className="place-grid">{top.map((p) => <RecCard key={p.id} p={p} onOpen={() => setOpenId(p.id)} onNote={() => setNoteFor(p)} />)}</div>
                  </section>
                )}
                {rest.length > 0 && (
                  <section className="recs-section">
                    {top.length > 0 && <h2 className="section-title">Also recommended</h2>}
                    <div className="place-grid">{rest.map((p) => <RecCard key={p.id} p={p} onOpen={() => setOpenId(p.id)} onNote={() => setNoteFor(p)} />)}</div>
                  </section>
                )}
                {others.length > 0 && (
                  <section className="recs-section">
                    <h2 className="section-title">Saved, not tried yet <span className="section-meta">{others.length}</span></h2>
                    <p className="muted small">On our list, but we haven’t been or written them up. Been to one? Tap Note to tell us about it.</p>
                    <ul className="saved-list">{others.map((p) => <SavedRow key={p.id} p={p} onOpen={() => setOpenId(p.id)} onNote={() => setNoteFor(p)} />)}</ul>
                  </section>
                )}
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
        {(area || open) && (
          <div className="item-sub">
            {area}{area && open ? ' · ' : ''}
            {open && <span className={`hours-badge ${open.open ? 'open' : 'closed'}`}>{open.open ? 'Open now' : 'Closed now'}</span>}
          </div>
        )}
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
        <span className="saved-sub">{[placeCats(p).map((c) => c.label).join(', '), area].filter(Boolean).join(' · ')}</span>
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
    backend.getRecsPhotos(token, p.id).then((r) => live && setPhotos(r)).catch(() => live && setPhotos([]));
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
function Guide({ recs, others, chips, onList, onMap }: { recs: number; others: number; chips: string[]; onList: () => void; onMap: () => void }) {
  return (
    <section className="card recs-guide">
      <h2>How this works</h2>
      <ol>
        <li><strong>Recommended places come first.</strong> These {recs} are places we actually went to and loved. Each has why we liked it, what to get and what to skip. Top picks have a ★.</li>
        <li><strong>Everything else is saved, not tried yet.</strong> The other {others} are places on our list that we haven’t been to or written up.</li>
        <li><strong>List</strong> shows them all. Filter by area (Canggu, Uluwatu, Seminyak and so on) and by type{chips.length ? ` (${chips.join(', ')} and more)` : ''}, or search by name. Tap any place for photos, opening hours and other locations. Every place has an Open in Google Maps button for directions.</li>
        <li><strong>Map</strong> shows where everything is. <span className="guide-pin rec" /> Coloured pins are our recommendations. <span className="guide-pin plain" /> Grey pins are saved but not tried. Tap a pin, then tap its card for details.</li>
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
