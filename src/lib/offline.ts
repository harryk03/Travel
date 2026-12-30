// "Download for offline" for the public recs page.
// Saves everything the page needs into its own caches, which the service worker (public/sw.js) reads from
// and never trims: the app's files, the recs data, every place's photos, and the map (both styles, sprites,
// fonts and the tiles around the recommended places). A small manifest lists every saved item, so the page
// can check on each visit that it's all still there, and only then show the tick.
import { STYLE_URLS } from './mapStyle';
import type { SharedRecs } from './types';

// Keep these names in step with public/sw.js, which keeps exactly these and clears older ones.
export const OFFLINE_APP = 'trip-hq-offline-app-v2';
export const OFFLINE_RECS = 'trip-hq-offline-recs-v2';
export const OFFLINE_MAP = 'trip-hq-offline-map-v2';
/** The service worker's browsing cache for map files (trimmed as you browse); downloaded copies are moved out of it. */
const BROWSE_TILES = 'trip-hq-tiles-v1';
const MAX_ZOOM = 14;
const PARALLEL = 6;

/* ---------- Pure helpers (unit tested) ---------- */

export interface Box { s: number; w: number; n: number; e: number }

const clampTile = (v: number, z: number) => Math.min(2 ** z - 1, Math.max(0, v));
export const lngToX = (lng: number, z: number) => clampTile(Math.floor(((lng + 180) / 360) * 2 ** z), z);
export function latToY(lat: number, z: number): number {
  const r = (lat * Math.PI) / 180;
  return clampTile(Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z), z);
}

export function tilesInBox(b: Box, z: number): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  for (let x = lngToX(b.w, z); x <= lngToX(b.e, z); x++) for (let y = latToY(b.n, z); y <= latToY(b.s, z); y++) out.push([z, x, y]);
  return out;
}

/** The whole island, for the zoomed-out views. */
export const BALI: Box = { s: -8.86, w: 114.43, n: -8.06, e: 115.72 };

export function boxOf(points: Array<{ lat: number; lng: number }>, pad = 0.02): Box | null {
  if (!points.length) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  return { s: Math.min(...lats) - pad, n: Math.max(...lats) + pad, w: Math.min(...lngs) - pad, e: Math.max(...lngs) + pad };
}

/** Tiles to save: the island up to zoom 11, then the area the places cover down to street level.
 *  When places are spread far apart, the close zooms keep to the streets around each place. */
export function tilePlan(points: Array<{ lat: number; lng: number }>, minZoom = 0, maxZoom = MAX_ZOOM): Array<[number, number, number]> {
  const out = new Map<string, [number, number, number]>();
  const add = (t: [number, number, number]) => out.set(t.join('/'), t);
  const top = Math.min(maxZoom, MAX_ZOOM);
  for (let z = Math.max(0, minZoom); z <= Math.min(top, 11); z++) tilesInBox(BALI, z).forEach(add);
  const box = boxOf(points);
  if (box) {
    for (let z = Math.max(0, minZoom); z <= top; z++) {
      const area = tilesInBox(box, z);
      if (z >= 12 && area.length > 400) {
        for (const p of points) {
          const x = lngToX(p.lng, z);
          const y = latToY(p.lat, z);
          for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) add([z, clampTile(x + dx, z), clampTile(y + dy, z)]);
        }
      } else area.forEach(add);
    }
  }
  return [...out.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}

export const expandTemplate = (t: string, [z, x, y]: [number, number, number]) =>
  t.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));

/** Build files a page, script or stylesheet refers to (Vite puts them all under /assets/). */
export function assetRefs(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:^|[^A-Za-z0-9_.-])\/?(assets\/[A-Za-z0-9_.@-]+?\.(?:js|css|woff2?|ttf|png|svg|webp|jpe?g))(?![A-Za-z0-9_.-])/g)) out.add('/' + m[1]);
  return [...out];
}

interface StyleJson {
  sprite?: string | Array<{ id: string; url: string }>;
  glyphs?: string;
  sources?: Record<string, { type?: string; url?: string; tiles?: string[]; minzoom?: number; maxzoom?: number }>;
  layers?: Array<{ layout?: Record<string, unknown> }>;
}

/** Font files the style's labels use, for Latin text and punctuation. */
export function glyphUrls(style: StyleJson): string[] {
  if (!style.glyphs) return [];
  const stacks = new Set<string>();
  for (const l of style.layers ?? []) {
    let f = l.layout?.['text-font'];
    if (Array.isArray(f) && f[0] === 'literal' && Array.isArray(f[1])) f = f[1];
    if (Array.isArray(f) && f.length && f.every((x) => typeof x === 'string')) stacks.add((f as string[]).join(','));
  }
  const out: string[] = [];
  for (const s of stacks) for (const r of ['0-255', '256-511', '8192-8447']) out.push(style.glyphs.replace('{fontstack}', s).replace('{range}', r));
  return out;
}

/** The style's icon sheets, at normal and high resolution. */
export function spriteUrls(style: StyleJson): string[] {
  const bases = typeof style.sprite === 'string' ? [style.sprite] : Array.isArray(style.sprite) ? style.sprite.map((s) => s.url) : [];
  return bases.flatMap((b) => [`${b}.json`, `${b}.png`, `${b}@2x.json`, `${b}@2x.png`]);
}

/* ---------- Storage ---------- */

export const offlineSupported = () =>
  typeof window !== 'undefined' && 'caches' in window && 'serviceWorker' in navigator && window.isSecureContext;

/** One spelling per address (spaces in map font names become %20), as the browser stores it. */
const abs = (p: string) => new URL(p, location.origin).href;
const base = (token: string) => `/__offline/recs/${token}`;
const dataKey = (token: string) => abs(`${base(token)}/data.json`);
const photoKey = (token: string, id: string) => abs(`${base(token)}/photos/${id}.json`);
const manifestKey = (token: string) => abs(`${base(token)}/manifest.json`);

export interface Manifest {
  v: 1;
  build: string;
  savedAt: string;
  app: string[];
  map: string[];
  recs: string[];
  photoCounts: Record<string, number>;
  /** Tile address patterns and where they came from, to notice when the map moves to new tiles. */
  tileSources: Array<{ tilejson: string; template: string }>;
  /** Tiles saved (some planned ones are empty sea and have nothing to save). */
  tileKeys: string[];
  /** Every tile planned for the area, saved or empty, to notice when new places widen the area. */
  tilePlanned: string[];
  /** The recommended places this saved copy holds, to spot recommendations added since. Missing in copies saved before Dec 30. */
  recIds?: string[];
}

export interface SavedRecs {
  savedAt: string;
  data: SharedRecs;
  /** Recommended places as they were before this page was first opened with the new-recs check, carried over from
   *  visit to visit. Only used for copies downloaded before the manifest listed its recommendations. */
  baseRecIds?: string[];
}

export const recIdsOf = (data: SharedRecs) => data.places.filter((p) => p.recommended).map((p) => p.id);

/** What the saved copy is known to hold: its own list, or for older copies what the phone last saw. */
export const baselineRecIds = (m: Manifest | null | undefined, saved: SavedRecs | null | undefined): string[] | null =>
  m?.recIds ?? saved?.baseRecIds ?? (Array.isArray(saved?.data?.places) ? recIdsOf(saved!.data) : null);

/** Recommendations on the live page that the saved copy doesn't hold yet. Nothing when we can't tell. */
export function newRecsSince(base: string[] | null, data: SharedRecs): SharedRecs['places'] {
  if (!base) return [];
  const had = new Set(base);
  return data.places.filter((p) => p.recommended && !had.has(p.id));
}

const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });

async function readJson<T>(cacheName: string, key: string): Promise<T | null> {
  try {
    const r = await (await caches.open(cacheName)).match(key);
    return r ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

/** The build this page runs: its main script's hashed name. */
export function currentBuild(): string {
  const s = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return s?.getAttribute('src') ?? 'dev';
}

/** The latest recs data, kept whenever the page loads with signal (cheap, so done for everyone).
 *  Keeps the list of recommendations the phone had seen before, so new ones can still be spotted for older downloads. */
export async function saveRecsData(token: string, data: SharedRecs): Promise<void> {
  if (!offlineSupported()) return;
  try {
    const prev = await readJson<SavedRecs>(OFFLINE_RECS, dataKey(token));
    const baseRecIds = prev?.baseRecIds ?? (Array.isArray(prev?.data?.places) ? recIdsOf(prev!.data) : undefined);
    const rec: SavedRecs = { savedAt: new Date().toISOString(), data, ...(baseRecIds ? { baseRecIds } : {}) };
    await (await caches.open(OFFLINE_RECS)).put(dataKey(token), json(rec));
  } catch {
    /* storage full or blocked */
  }
}

export async function readRecsData(token: string): Promise<SavedRecs | null> {
  if (!offlineSupported()) return null;
  return readJson<SavedRecs>(OFFLINE_RECS, dataKey(token));
}

export type Photo = { id: string; mime: string; data: string };

export async function savePhotos(token: string, placeId: string, photos: Photo[]): Promise<void> {
  if (!offlineSupported()) return;
  try {
    await (await caches.open(OFFLINE_RECS)).put(photoKey(token, placeId), json(photos));
  } catch {
    /* not saved */
  }
}

export async function readPhotos(token: string, placeId: string): Promise<Photo[] | null> {
  if (!offlineSupported()) return null;
  return readJson<Photo[]>(OFFLINE_RECS, photoKey(token, placeId));
}

export const readManifest = (token: string) => readJson<Manifest>(OFFLINE_RECS, manifestKey(token));

/* ---------- Download ---------- */

export interface Progress { done: number; total: number }

async function fetchOk(url: string, init?: RequestInit, emptyOk = false): Promise<Response | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (emptyOk && (r.status === 204 || r.status === 404)) return null;
    if (!r.ok) throw new Error(`${r.status} for ${url}`);
    // Read the whole body now, so a dropped connection fails here rather than leaving a broken saved copy.
    const body = await r.arrayBuffer();
    if (body.byteLength === 0) {
      if (emptyOk) return null;
      throw new Error(`empty ${url}`);
    }
    // Only the type is kept: the size and compression headers describe the network copy, not this one,
    // and a wrong size would cut the saved file short.
    const type = r.headers.get('content-type');
    return new Response(body, { status: 200, headers: type ? { 'content-type': type } : {} });
  } finally {
    clearTimeout(t);
  }
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

/** have: already saved and unchanged (kept as it is). run: save it; false when there's nothing there to save. */
interface Item { cache: string; key: string; have: (c: Cache) => Promise<boolean | 'empty'>; run: (c: Cache) => Promise<boolean> }

const pointsOf = (data: SharedRecs) => data.places.flatMap((p) => [
  ...(p.lat != null && p.lng != null ? [{ lat: p.lat, lng: p.lng }] : []),
  ...(Array.isArray(p.branches) ? p.branches : []).flatMap((b) => (b.lat != null && b.lng != null ? [{ lat: b.lat, lng: b.lng }] : [])),
]);

export interface PackResult { ok: boolean; failed: number; error?: string }
/** Short reason for the last failure, shown in small print to help when a download won't finish. */
let lastError = '';
export const lastFailure = () => lastError;

/** Saves the page for offline. Items already saved and unchanged are kept, so a repeat run only fetches what's new,
 *  and the progress counts only those new parts. */
export async function downloadRecs(token: string, data: SharedRecs, getPhotos: (placeId: string) => Promise<Photo[]>,
  onProgress: (p: Progress) => void): Promise<PackResult> {
  if (!offlineSupported()) return { ok: false, failed: 0, error: 'unsupported' };
  lastError = '';
  // Ask the browser to keep this site's storage, so it isn't cleared to free space.
  void requestPersist();
  const prev = await readManifest(token);
  const [app, map, recs, browse] = await Promise.all([OFFLINE_APP, OFFLINE_MAP, OFFLINE_RECS, BROWSE_TILES].map((n) => caches.open(n)));
  onProgress({ done: 0, total: 0 });

  // 1. Plan: the app's own files (the page and everything it loads), and the map's files.
  const appKeys: string[] = [];
  const idx = await fetchOk('/index.html', { cache: 'no-store' });
  if (!idx) throw new Error('page not found');
  const html = await idx.clone().text();
  await app.put(abs('/index.html'), idx);
  appKeys.push(abs('/index.html'));
  const extras = [...html.matchAll(/(?:href|src)="(\/[^"/][^"]*\.(?:png|webmanifest|svg|ico|js))"/g)].map((m) => m[1]);
  const queue = [...assetRefs(html), ...extras];
  const seen = new Set<string>();
  while (queue.length) {
    const p = queue.shift()!;
    if (seen.has(p)) continue;
    seen.add(p);
    let r = (await app.match(abs(p))) ?? null;
    if (!r) {
      r = await fetchOk(p, undefined, true);
      if (!r) continue; // not a real file (a name inside a library's code)
      await app.put(abs(p), r.clone());
    }
    appKeys.push(abs(p));
    if (/\.(js|css)$/.test(p)) queue.push(...assetRefs(await r.text()));
  }

  const mapKeys: string[] = [];
  const tileSources: Manifest['tileSources'] = [];
  const mapFiles = new Set<string>();
  const tileUrls = new Set<string>();
  const points = pointsOf(data);
  for (const url of STYLE_URLS) {
    const r = await fetchOk(url, { mode: 'cors' });
    const style = (await r!.clone().json()) as StyleJson;
    await map.put(url, r!);
    mapKeys.push(abs(url));
    spriteUrls(style).forEach((u) => mapFiles.add(abs(u)));
    glyphUrls(style).forEach((u) => mapFiles.add(abs(u)));
    for (const src of Object.values(style.sources ?? {})) {
      if (src.type && src.type !== 'vector' && src.type !== 'raster') continue;
      let templates = src.tiles ?? [];
      let minz = src.minzoom ?? 0;
      let maxz = src.maxzoom ?? MAX_ZOOM;
      if (src.url && !tileSources.some((t) => t.tilejson === src.url)) {
        const tr = await fetchOk(src.url, { mode: 'cors' });
        const tj = (await tr!.clone().json()) as { tiles?: string[]; minzoom?: number; maxzoom?: number };
        await map.put(src.url, tr!);
        mapKeys.push(abs(src.url));
        templates = tj.tiles ?? [];
        minz = tj.minzoom ?? minz;
        maxz = tj.maxzoom ?? maxz;
        if (templates[0]) tileSources.push({ tilejson: src.url, template: templates[0] });
      }
      const t = templates[0];
      if (t && /\{z\}.*\{x\}.*\{y\}/.test(t)) for (const tile of tilePlan(points, minz, maxz)) tileUrls.add(abs(expandTemplate(t, tile)));
    }
  }

  // 2. Items: recs data, photos, map files and tiles. Unchanged ones already saved are kept as they are.
  const items: Item[] = [];
  const recIds = recIdsOf(data);
  items.push({ cache: OFFLINE_RECS, key: dataKey(token), have: async () => false, run: async (c) => {
    const rec: SavedRecs = { savedAt: new Date().toISOString(), data, baseRecIds: recIds };
    await c.put(dataKey(token), json(rec));
    return true;
  } });
  const photoCounts: Record<string, number> = {};
  for (const p of data.places) {
    if (!p.photo_count) continue;
    photoCounts[p.id] = p.photo_count;
    const key = photoKey(token, p.id);
    items.push({ cache: OFFLINE_RECS, key, have: async (c) => prev?.photoCounts[p.id] === p.photo_count && Boolean(await c.match(key)), run: async (c) => {
      await c.put(key, json(await getPhotos(p.id)));
      return true;
    } });
  }
  // Tiles the last download found empty (open sea) aren't asked for again.
  const knownEmpty = new Set(prev?.tilePlanned ?? []);
  for (const k of prev?.tileKeys ?? []) knownEmpty.delete(k);
  for (const url of [...mapFiles, ...tileUrls]) {
    items.push({ cache: OFFLINE_MAP, key: url, have: async (c) => (await c.match(url)) ? true : knownEmpty.has(url) ? 'empty' : false, run: async (c) => {
      const r = await fetchOk(url, { mode: 'cors' }, true);
      if (!r) return false; // nothing there (open sea): the map draws it empty anyway
      await c.put(url, r);
      void browse.delete(url, { ignoreVary: true });
      return true;
    } });
  }

  const caches_ = { [OFFLINE_RECS]: recs, [OFFLINE_MAP]: map } as Record<string, Cache>;
  // 3. Only what isn't saved yet is fetched and counted, so adding one place doesn't look like a full download.
  const savedKeys: Item[] = [];
  const todo: Item[] = [];
  await pool(items, 24, async (it) => {
    const h = await it.have(caches_[it.cache]).catch(() => false);
    if (h === true) savedKeys.push(it);
    else if (h === false) todo.push(it);
  });
  const total = todo.length;
  let done = 0;
  let failed = 0;
  onProgress({ done, total });
  await pool(todo, PARALLEL, async (it) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (await it.run(caches_[it.cache])) savedKeys.push(it);
        done++;
        onProgress({ done, total });
        return;
      } catch (e) {
        lastError = `${(e as Error).message || e}`.slice(0, 160);
      }
    }
    failed++;
  });
  if (failed) return { ok: false, failed, error: lastError };

  // 4. The manifest goes last, so it only ever lists what's really saved.
  const manifest: Manifest = {
    v: 1, build: currentBuild(), savedAt: new Date().toISOString(), app: appKeys, map: mapKeys,
    recs: savedKeys.filter((k) => k.cache === OFFLINE_RECS).map((k) => k.key), photoCounts, tileSources,
    tileKeys: savedKeys.filter((k) => k.cache === OFFLINE_MAP).map((k) => k.key),
    tilePlanned: [...tileUrls], recIds,
  };
  await recs.put(manifestKey(token), json(manifest));
  await tidy();
  return { ok: true, failed: 0 };
}

/** Drops saved files no saved page needs any more (an older build's scripts, old map tiles, removed photos). */
async function tidy() {
  try {
    const recs = await caches.open(OFFLINE_RECS);
    const manifests = (await Promise.all((await recs.keys()).filter((k) => k.url.endsWith('/manifest.json'))
      .map((k) => recs.match(k).then((r) => r?.json() as Promise<Manifest>)))).filter(Boolean);
    const keep = new Set(manifests.flatMap((m) => [...m.app, ...m.map, ...m.recs, ...m.tileKeys]));
    for (const name of [OFFLINE_APP, OFFLINE_MAP]) {
      const c = await caches.open(name);
      for (const k of await c.keys()) if (!keep.has(k.url)) await c.delete(k);
    }
    for (const k of await recs.keys()) {
      if (k.url.includes('/photos/') && !keep.has(k.url)) await recs.delete(k);
    }
  } catch {
    /* tidying is optional */
  }
}

/* ---------- Checking what's saved ---------- */

export async function requestPersist(): Promise<boolean | null> {
  try {
    if (!navigator.storage?.persist) return null;
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch {
    return null;
  }
}

export interface PackStatus {
  state: 'none' | 'ok' | 'partial';
  items: number;
  missing: number;
  savedAt?: string;
  manifest?: Manifest;
  persisted: boolean | null;
  bytes: number | null;
  /** The offline helper (service worker) that opens the page with no signal is installed. */
  helper: boolean;
}

/** Checks every listed item is still stored. With deep, also reads each one back. */
export async function checkRecs(token: string, deep = false): Promise<PackStatus> {
  const persisted = await navigator.storage?.persisted?.().catch(() => null) ?? null;
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const bytes = est?.usage ?? null;
  const manifest = await readManifest(token);
  if (!manifest) return { state: 'none', items: 0, missing: 0, persisted, bytes, helper: false };
  let helper = false;
  try {
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), deep ? 20000 : 8000))]);
    helper = Boolean(reg?.active);
  } catch {
    helper = false;
  }
  const groups: Array<[string, string[]]> = [[OFFLINE_APP, manifest.app], [OFFLINE_MAP, [...manifest.map, ...manifest.tileKeys]], [OFFLINE_RECS, manifest.recs]];
  let items = 0;
  let missing = 0;
  for (const [name, keys] of groups) {
    const c = await caches.open(name);
    const have = new Set((await c.keys()).map((k) => k.url));
    for (const k of keys) {
      items++;
      if (!have.has(k)) {
        missing++;
        continue;
      }
      if (deep) {
        const r = await c.match(k);
        const size = r ? (await r.blob()).size : 0;
        if (!size) missing++;
      }
    }
  }
  const data = await readRecsData(token);
  if (!data || !Array.isArray(data.data?.places)) missing++;
  if (!helper) missing++;
  return { state: missing ? 'partial' : 'ok', items, missing, savedAt: manifest.savedAt, manifest, persisted, bytes, helper };
}

/** With signal: whether the saved copy is behind the live page (new build, new places or photos, new map tiles). */
export async function isStale(m: Manifest, data: SharedRecs): Promise<boolean> {
  if (m.build !== currentBuild()) return true;
  for (const p of data.places) if (p.photo_count && m.photoCounts[p.id] !== p.photo_count) return true;
  const tiles = tilePlan(pointsOf(data));
  for (const s of m.tileSources) {
    try {
      const r = await fetch(s.tilejson, { mode: 'cors', cache: 'no-store' });
      const tj = (await r.json()) as { tiles?: string[] };
      if (tj.tiles?.[0] && tj.tiles[0] !== s.template) return true;
    } catch {
      /* can't tell: keep what's saved */
    }
    const planned = new Set(m.tilePlanned ?? []);
    if (tiles.some((t) => !planned.has(abs(expandTemplate(s.template, t))))) return true;
  }
  return false;
}
