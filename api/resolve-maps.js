// Vercel serverless function: expands a Google Maps short link (maps.app.goo.gl) to its full URL
// so the app can read the place name and coordinates. Only follows redirects between Google hosts.
// Exact Google hosts only (google.com, google.co.xx, google.com.xx, google.xx); never arbitrary domains.
const GOOGLE = 'google\\.(?:com|co\\.[a-z]{2}|com\\.[a-z]{2}|[a-z]{2})';
const ALLOWED = new RegExp(`^(?:maps\\.app\\.goo\\.gl|goo\\.gl|g\\.co|(?:www\\.|maps\\.|consent\\.)?${GOOGLE})$`, 'i');

const COORD = '(-?\\d{1,2}\\.\\d{3,})';
const LNG = '(-?\\d{1,3}\\.\\d{3,})';
function hasCoords(url) {
  return /!3d-?\d+(\.\d+)?!4d-?\d+/.test(url) || /\/@-?\d+(\.\d+)?,-?\d+(\.\d+)?/.test(url)
    || /[?&](q|query|ll)=-?\d+(\.\d+)?(,|%2C)-?\d+(\.\d+)?(&|$)/i.test(url);
}
// Off: Google's page answered with the server's own location for some links, not the place's.
const PAGE_PINS = false;
const ok = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

/** The place's pin, read from its Google Maps page: the preview image centre, else the page's initial view. */
async function pinFromPage(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !ALLOWED.test(u.hostname)) return null;
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', 'accept-language': 'en' } });
  if (!r.ok || !ALLOWED.test(new URL(r.url).hostname)) return null;
  const html = (await r.text()).slice(0, 2_000_000);
  const tries = [
    [new RegExp(`center=${COORD}(?:%2C|,)${LNG}`), 1, 2],                                   // og:image static map
    [new RegExp(`!3d${COORD}!4d${LNG}`), 1, 2],                                              // place data in the page
    [new RegExp(`APP_INITIALIZATION_STATE=\\[\\[\\[[\\d.]+,${LNG},${COORD}\\]`), 2, 1],  // initial view: [zoom, lng, lat]
  ];
  for (const [re, a, b] of tries) {
    const m = html.match(re);
    if (m && ok(parseFloat(m[a]), parseFloat(m[b]))) return { lat: parseFloat(m[a]), lng: parseFloat(m[b]) };
  }
  return null;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();
  let url = String(req.query.url || '');
  if (url.length > 500) return res.status(400).json({ error: 'link too long' });
  try {
    for (let i = 0; i < 6; i++) {
      const u = new URL(url);
      if (u.protocol !== 'https:' || !ALLOWED.test(u.hostname)) return res.status(400).json({ error: 'not a Google Maps link' });
      if (u.hostname.startsWith('consent.') && u.searchParams.get('continue')) { url = u.searchParams.get('continue'); continue; }
      if (!/goo\.gl$|g\.co$/i.test(u.hostname)) break;
      const r = await fetch(url, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0' } });
      const next = r.headers.get('location');
      if (!next) break;
      url = new URL(next, url).toString();
    }
    // Links shared from a phone often expand to "?q=Name, address&ftid=…" with no coordinates. Then read the
    // pin from the Google Maps page itself (same Google-only host rule), so the place still lands on the map.
    let pin = null;
    if (!hasCoords(url) && PAGE_PINS) pin = await pinFromPage(url).catch(() => null);
    res.setHeader('cache-control', 's-maxage=86400');
    return res.status(200).json({ url, ...(pin ?? {}) });
  } catch {
    return res.status(400).json({ error: 'could not resolve link' });
  }
}
