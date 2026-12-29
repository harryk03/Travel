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
  const [view, setView] = useState<'list' | 'map'>('list');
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

  // Recommended places last so their pins sit on top of the rest.
  const pins = useMemo<Pin[]>(() => (data?.places ?? []).filter((p) => p.lat != null && p.lng != null)
    .sort((a, b) => Number(Boolean(a.recommended)) - Number(Boolean(b.recommended)))
    .map((p) => ({ id: p.id, lat: p.lat!, lng: p.lng!, emoji: placeMeta(p).emoji, label: p.name, tone: p.recommended ? 'rec' as const : 'plain' as const })), [data]);
  const [cat, setCat] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [noteFor, setNoteFor] = useState<SharedRec | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  if (state === 'missing' && !data) {
    return <div className="center-screen"><div className="card narrow"><h2>Link not available</h2><p className="muted">This recs link has been switched off or replaced. Ask for a new one.</p></div></div>;
  }
  if (!data) return <div className="center-screen"><div className="spinner" /></div>;

  const recs = data.places.filter((p) => p.recommended);
  const top = recs.filter((p) => p.rec_top);
  const rest = recs.filter((p) => !p.rec_top);
  const others = data.places.filter((p) => !p.recommended);
  // Category chips for the other saved places, biggest first.
  const groups = new Map<string, { emoji: string; label: string; count: number }>();
  for (const p of others) for (const c of placeCats(p)) {
    const g = groups.get(c.key) ?? { emoji: c.emoji, label: c.label, count: 0 };
    g.count++;
    groups.set(c.key, g);
  }
  const chips = [...groups.entries()].sort((a, b) => b[1].count - a[1].count);
  const qq = fold(query.trim());
  const shownOthers = others.filter((p) => (!cat || placeCats(p).some((c) => c.key === cat)) && (!qq || fold(p.name).includes(qq)));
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
          <p className="muted">Our favourites come first, with what to order. After them is everything else we saved for the trip. Tap Google Maps to open one.</p>
        </div>
        {data.places.length === 0 ? (
          <p className="muted">No recommendations yet. Check back soon.</p>
        ) : (
          <>
            <Segmented value={view} onChange={(v) => { setView(v); setSelected(null); }}
              options={[{ value: 'list', label: 'List' }, { value: 'map', label: 'Map' }]} />
            {view === 'map' ? (
              <div className={picked ? 'map-shell has-banner' : 'map-shell'}>
                <Suspense fallback={<div className="map-wrap"><div className="map map-loading">Loading map…</div></div>}>
                  <PlacesMap pins={pins} selected={selected} onSelect={setSelected} />
                </Suspense>
                <p className="recs-legend"><span className="legend-dot rec" />Recommended {recs.length}<span className="legend-dot plain" />Also saved {others.length}</p>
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
            ) : (
              <>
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
                    <h2 className="section-title">Everything else we saved <span className="section-meta">{others.length}</span></h2>
                    <p className="muted small">Places on our list that we haven’t tried or written up yet. Been to one? Tap Note to tell us about it.</p>
                    <div className="place-search" role="search">
                      <Icon name="search" size={18} />
                      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search places…" aria-label="Search saved places by name" autoComplete="off" />
                    </div>
                    <div className="chips" role="group" aria-label="Filter by category">
                      <button className={!cat ? 'chip on' : 'chip'} aria-pressed={!cat} onClick={() => setCat(null)}>All {others.length}</button>
                      {chips.map(([key, g]) => (
                        <button key={key} className={cat === key ? 'chip on' : 'chip'} aria-pressed={cat === key} onClick={() => setCat(cat === key ? null : key)}>{g.emoji} {g.label} {g.count}</button>
                      ))}
                    </div>
                    {shownOthers.length === 0 ? <p className="muted small">No saved places match.</p> : (
                      <ul className="saved-list">{shownOthers.map((p) => <SavedRow key={p.id} p={p} onOpen={() => setOpenId(p.id)} onNote={() => setNoteFor(p)} />)}</ul>
                    )}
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
        {map && <a className="saved-map" href={map} target="_blank" rel="noreferrer" aria-label={`${p.name} in Google Maps`}><Icon name="map" size={16} />Maps</a>}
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
      footer={<><span className="spacer" /><button className="btn btn-primary" onClick={onNote}><Icon name="message" size={16} />Add a note</button></>}>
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
