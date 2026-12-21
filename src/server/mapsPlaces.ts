/** BUI-50 (2026-12-04): optional Google Places proxy for the in-chat place cards (public/places.js).
 *  GET /api/maps/status                         -> {places:boolean}
 *  GET /api/maps/places?q=&lat=&lon=&radius=&minRating=&lang=&count=  -> {places:[...]} (503 {available:false} without a key)
 *  GET /api/maps/photo?name=places/../photos/..  -> image bytes (key never leaves the server)
 *  Uses env GOOGLE_PLACES_API_KEY (or GOOGLE_MAPS_API_KEY). With no key the client falls back to free OpenStreetMap data. */
import type express from 'express';

const placesKey = (): string => String(process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '').trim();
const cache = new Map<string, { at: number; v: any }>();
const hits = new Map<string, number[]>();
function rateOk(ip: string, limit: number): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  if (arr.length >= limit) { hits.set(ip, arr); return false; }
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}
const PRICE: Record<string, string> = { PRICE_LEVEL_FREE: 'Free', PRICE_LEVEL_INEXPENSIVE: '₪', PRICE_LEVEL_MODERATE: '₪₪', PRICE_LEVEL_EXPENSIVE: '₪₪₪', PRICE_LEVEL_VERY_EXPENSIVE: '₪₪₪₪' };
const FIELDS = ['id', 'displayName', 'formattedAddress', 'shortFormattedAddress', 'location', 'rating', 'userRatingCount', 'priceLevel', 'photos', 'currentOpeningHours', 'regularOpeningHours', 'nationalPhoneNumber', 'websiteUri', 'googleMapsUri', 'primaryTypeDisplayName', 'editorialSummary'].map((f) => 'places.' + f).join(',');

export function registerMapsRoutes(app: express.Express): void {
  app.get('/api/maps/status', (_req, res) => { res.json({ places: !!placesKey() }); });

  app.get('/api/maps/places', async (req, res) => {
    const key = placesKey();
    if (!key) { res.status(503).json({ available: false }); return; }
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (!rateOk(ip, 20)) { res.status(429).json({ error: 'slow down' }); return; }
    const q = String(req.query.q || '').slice(0, 120).trim();
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!q || !Number.isFinite(lat) || !Number.isFinite(lon)) { res.status(400).json({ error: 'q, lat, lon required' }); return; }
    const radius = Math.max(200, Math.min(Number(req.query.radius) || 1500, 50000));
    const minRating = Math.max(0, Math.min(Number(req.query.minRating) || 0, 5));
    const lang = /^[a-z]{2}$/.test(String(req.query.lang || '')) ? String(req.query.lang) : 'en';
    const count = Math.max(1, Math.min(Number(req.query.count) || 8, 12));
    const ck = [q, lat.toFixed(3), lon.toFixed(3), radius, minRating, lang, count].join('|');
    const c = cache.get(ck);
    if (c && Date.now() - c.at < 30 * 60_000) { res.json(c.v); return; }
    try {
      const body: any = { textQuery: q, languageCode: lang, maxResultCount: count, locationBias: { circle: { center: { latitude: lat, longitude: lon }, radius } } };
      if (minRating) body.minRating = Math.floor(minRating * 2) / 2;
      const r = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': FIELDS },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(9000),
      });
      if (!r.ok) { res.status(502).json({ error: 'places ' + r.status }); return; }
      const j: any = await r.json();
      const places = (j.places || []).map((p: any) => ({
        id: p.id,
        name: p.displayName?.text || '',
        lat: p.location?.latitude, lon: p.location?.longitude,
        rating: p.rating || 0, reviews: p.userRatingCount || 0,
        price: PRICE[p.priceLevel] || '',
        type: p.primaryTypeDisplayName?.text || '',
        address: p.shortFormattedAddress || p.formattedAddress || '',
        openNow: p.currentOpeningHours?.openNow ?? null,
        hoursList: p.regularOpeningHours?.weekdayDescriptions || [],
        phone: p.nationalPhoneNumber || '', website: p.websiteUri || '', googleUrl: p.googleMapsUri || '',
        why: p.editorialSummary?.text || '',
        photos: (p.photos || []).slice(0, 3).map((ph: any) => '/api/maps/photo?name=' + encodeURIComponent(ph.name)),
      })).filter((p: any) => p.name && Number.isFinite(p.lat));
      const v = { places, src: 'google' };
      cache.set(ck, { at: Date.now(), v }); if (cache.size > 2000) cache.clear();
      res.json(v);
    } catch (e: any) { res.status(502).json({ error: 'places unavailable' }); }
  });

  // Free photo fallback for map places without their own photo: web image search for "<name> <city>".
  // Returns image-search thumbnails (reliable hotlinks), never the key path above.
  app.get('/api/maps/photo-search', async (req, res) => {
    const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    const n = Math.max(1, Math.min(Number(req.query.n) || 3, 4));
    // the place's own name must appear in the image's title/page, so a common word never brings an unrelated photo
    const name = String(req.query.name || '').toLowerCase().replace(/["'`׳״]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (q.length < 3 || name.length < 3) { res.json({ photos: [] }); return; }
    const nameKeys = [name, name.replace(/\s+/g, '-'), name.replace(/\s+/g, '_'), name.replace(/\s+/g, '')];
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (!rateOk('ps:' + ip, 60)) { res.json({ photos: [] }); return; }
    const ck = 'ps|' + q.toLowerCase() + '|' + name + '|' + n;
    const c = cache.get(ck);
    if (c && Date.now() - c.at < 12 * 3600_000) { res.json(c.v); return; }
    try {
      const r = await fetch('https://www.bing.com/images/search?form=HDRSC2&first=1&safeSearch=Strict&q=' + encodeURIComponent(q), {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.8,he;q=0.6' },
        signal: AbortSignal.timeout(6000),
      });
      const html = r.ok ? await r.text() : '';
      const out: string[] = [];
      for (const m of html.matchAll(/\sm="(\{[^"]+\})"/g)) {
        try {
          const j = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
          const page = String(j.purl || ''), full = String(j.murl || ''), th = String(j.turl || '');
          if (!/^https:\/\/[\w.-]+\.mm\.bing\.net\/th/.test(th)) continue;
          if (/youtube|ytimg|streetsign|logo|icon|map|menu/i.test(full + ' ' + page)) continue;
          let hay = (String(j.t || '') + ' ' + String(j.desc || '') + ' ' + page + ' ' + full).toLowerCase();
          try { hay += ' ' + decodeURIComponent(page + ' ' + full).toLowerCase(); } catch { /* keep raw */ }
          if (!nameKeys.some((k) => hay.includes(k))) continue;
          out.push(th + '&w=480&h=330&c=7&rs=1');
          if (out.length >= n) break;
        } catch { /* skip */ }
      }
      const v = { photos: out };
      cache.set(ck, { at: Date.now(), v }); if (cache.size > 2000) cache.clear();
      res.json(v);
    } catch { res.json({ photos: [] }); }
  });

  app.get('/api/maps/photo', async (req, res) => {
    const key = placesKey();
    const name = String(req.query.name || '');
    if (!key || !/^places\/[\w-]+\/photos\/[\w-]+$/.test(name)) { res.status(404).end(); return; }
    try {
      const r = await fetch(`https://places.googleapis.com/v1/${name}/media?maxWidthPx=640&skipHttpRedirect=true`, { headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) { res.status(404).end(); return; }
      const j: any = await r.json();
      if (!j.photoUri || !/^https:\/\//.test(j.photoUri)) { res.status(404).end(); return; }
      res.set('Cache-Control', 'public, max-age=86400');
      res.redirect(302, j.photoUri);   // photoUri is a short-lived googleusercontent URL without the key
    } catch { res.status(404).end(); }
  });
}
