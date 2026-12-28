import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { backend, cache } from '../lib/config';
import { openState } from '../lib/hours';
import { openInMapsUrl, safeHttpUrl } from '../lib/maps';
import { placeCats, placeMeta, type SharedRec, type SharedRecs } from '../lib/types';
import { ExampleBanner, Icon, Segmented } from '../ui';
import { CatBadges, shortArea } from './Places';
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

  const pins = useMemo<Pin[]>(() => (data?.places ?? []).filter((p) => p.lat != null && p.lng != null)
    .map((p) => ({ id: p.id, lat: p.lat!, lng: p.lng!, emoji: placeMeta(p).emoji, label: p.name })), [data]);

  if (state === 'missing' && !data) {
    return <div className="center-screen"><div className="card narrow"><h2>Link not available</h2><p className="muted">This recs link has been switched off or replaced. Ask for a new one.</p></div></div>;
  }
  if (!data) return <div className="center-screen"><div className="spinner" /></div>;

  const top = data.places.filter((p) => p.rec_top);
  const rest = data.places.filter((p) => !p.rec_top);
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
          <p className="muted">Places we went to and would send a friend to, with what to order. Tap Map to open one in Google Maps.</p>
        </div>
        {data.places.length === 0 ? (
          <p className="muted">No recommendations yet. Check back soon.</p>
        ) : (
          <>
            <Segmented value={view} onChange={(v) => { setView(v); setSelected(null); }}
              options={[{ value: 'list', label: `List ${data.places.length}` }, { value: 'map', label: 'Map' }]} />
            {view === 'map' ? (
              <div className={picked ? 'map-shell has-banner' : 'map-shell'}>
                <Suspense fallback={<div className="map-wrap"><div className="map map-loading">Loading map…</div></div>}>
                  <PlacesMap pins={pins} selected={selected} onSelect={setSelected} />
                </Suspense>
                {picked && (
                  <div className="map-banner recs-banner">
                    <span className="place-thumb large emoji">{placeMeta(picked).emoji}</span>
                    <div className="map-banner-main">
                      <div className="map-banner-title">{picked.name}{picked.rec_top ? ' ★' : ''}</div>
                      {picked.rec_note && <div className="map-banner-note">{picked.rec_note}</div>}
                      <div className="map-banner-links"><RecLinks p={picked} /></div>
                    </div>
                    <button type="button" className="map-banner-x" aria-label="Close" onClick={() => setSelected(null)}><Icon name="x" size={14} /></button>
                  </div>
                )}
              </div>
            ) : (
              <>
                {top.length > 0 && (
                  <section className="recs-section">
                    <h2 className="section-title">Top picks</h2>
                    <div className="place-grid">{top.map((p) => <RecCard key={p.id} p={p} />)}</div>
                  </section>
                )}
                {rest.length > 0 && (
                  <section className="recs-section">
                    {top.length > 0 && <h2 className="section-title">Also good</h2>}
                    <div className="place-grid">{rest.map((p) => <RecCard key={p.id} p={p} />)}</div>
                  </section>
                )}
              </>
            )}
          </>
        )}
        <p className="credit">Shared from Trip HQ</p>
      </main>
    </div>
  );
}

function RecCard({ p }: { p: SharedRec }) {
  const open = openState(p.hours, new Date());
  const area = shortArea(p.address);
  return (
    <article className="card rec-card">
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
        <div className="item-foot"><RecLinks p={p} /></div>
      </div>
    </article>
  );
}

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
