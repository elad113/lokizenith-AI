/**
 * BUI-22 — Lokizen Sites studio helpers: design directions, verified photo library, quality bar,
 * SSRF-safe fetching, headless QA rendering, website capture for "clone this site", and idea suggestions.
 *
 * Node 24 type stripping: no enums, no parameter properties, no namespaces in this file.
 */
import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { withSharedBrowser } from './searchAgent.ts';

// ---------------------------------------------------------------------------
// Photo library (every id below was verified to load from images.unsplash.com on 2026-11-26)
// ---------------------------------------------------------------------------

export const PHOTO_POOL: Record<string, string[]> = {
  restaurant: ['1517248135467-4c7edcad34c4', '1414235077428-338989a2e8c0', '1555396273-367ea4eb4db5', '1559339352-11d035aa65de', '1424847651672-bf20a4b0982b', '1551218808-94e220e084d2', '1600891964092-4316c288032e', '1504674900247-0877df9cc836', '1540189549336-e6e99c3679fe'],
  food: ['1504674900247-0877df9cc836', '1540189549336-e6e99c3679fe', '1512621776951-a57141f2eefd', '1565299624946-b28f40a0ae38', '1546069901-ba9599a7e63c', '1414235077428-338989a2e8c0', '1600891964092-4316c288032e'],
  drinks: ['1470337458703-46ad1756a187', '1514362545857-3bc16c4c7d1b', '1495474472287-4d71bcdd2085', '1509042239860-f550ce710b93', '1501339847302-ac426a4a7cbb'],
  coffee: ['1495474472287-4d71bcdd2085', '1509042239860-f550ce710b93', '1501339847302-ac426a4a7cbb'],
  tech: ['1460925895917-afdab827c52f', '1498050108023-c5249f4df085', '1531297484001-80022131f5a1', '1518770660439-4636190af475', '1451187580459-43490279c0fa', '1550751827-4bd374c3f58b', '1486312338219-ce68d2c6f44d'],
  team: ['1551434678-e076c223a692', '1519389950473-47ba0277781c', '1600880292203-757bb62b4baf', '1522071820081-009f0129c71c', '1553877522-43269d4ea984', '1504384308090-c894fdcc538d', '1497366216548-37526070297c'],
  products: ['1523275335684-37898b6baf30', '1505740420928-5e560c06d30e', '1542291026-7eec264c27ff', '1572635196237-14b3f281503f', '1526170375885-4d8ecf77b99f', '1560343090-f0409e92791a', '1491553895911-0055eca6402d', '1503602642458-232111445657', '1585386959984-a4155224a1ad', '1608043152269-423dbba4e7e1'],
  fashion: ['1441986300917-64674bd600d8', '1434389677669-e08b4cac3105', '1483985988355-763728e1935b', '1556742049-0cfed4f6a45d', '1572635196237-14b3f281503f'],
  people: ['1494790108377-be9c29b29330', '1507003211169-0a1dd7228f2d', '1438761681033-6461ffad8d80', '1500648767791-00dcc994a43e', '1534528741775-53994a69daeb', '1506794778202-cad84cf45f1d', '1544005313-94ddf0286df2', '1472099645785-5658abf4ff4e'],
  home: ['1600596542815-ffad4c1539a9', '1600585154340-be6161a56a0c', '1564013799919-ab600027ffc6', '1512917774080-9991f1c4c750'],
  hotel: ['1566073771259-6a8506099945', '1542314831-068cd1dbfeeb', '1582719478250-c89cae4dc85b', '1512917774080-9991f1c4c750'],
  nature: ['1506905925346-21bda4d32df4', '1507525428034-b723cf961d3e', '1469474968028-56623f02e42e', '1476514525535-07fb3b4ae5f1', '1501785888041-af3ef285b470'],
  fitness: ['1534438327276-14e5300c3a48', '1517836357463-d25dfeac3438', '1544367567-0f2fcb009e0b', '1571019613454-1cb2f99b2d8b'],
  abstract: ['1557683316-973673baf926', '1579546929518-9e396f3cc809', '1618005182384-a83a8bd57fbe', '1550684376-efcbd6e3f031', '1635776062127-d379bfcba9f8'],
};
export const KNOWN_PHOTO_IDS = new Set(Object.values(PHOTO_POOL).flat());

const CATEGORY_RULES: Array<[string, RegExp]> = [
  ['restaurant', /restaurant|bistro|dining|chef|menu|steak|sushi|trattoria|brasserie|eatery|מסעד/i],
  ['food', /food|bakery|pizza|burger|kitchen|recipe|catering|vegan|salad|meal|grocery|מאפ|אוכל/i],
  ['drinks', /bar\b|cocktail|wine|brew|pub|lounge|club|nightlife|drinks/i],
  ['coffee', /coffee|caf[eé]|roaster|espresso|tea\b|קפה/i],
  ['tech', /saas|software|app\b|ai\b|startup|platform|api|developer|cloud|data|analytics|crypto|cyber|dashboard|tech/i],
  ['team', /agency|consult|business|company|corporate|law|finance|startup|studio|marketing|saas/i],
  ['products', /shop|store|e-?commerce|product|gadget|headphone|watch|sneaker|electronics|furniture|cart|חנות/i],
  ['fashion', /fashion|clothing|apparel|boutique|wear|jewel|beauty|cosmetic|perfume/i],
  ['home', /real estate|property|realtor|architect|interior|home|apartment|house|נדל/i],
  ['hotel', /hotel|resort|villa|stay|airbnb|hospitality|spa|retreat/i],
  ['nature', /travel|tour|adventure|outdoor|hiking|beach|nature|eco|garden|flower|florist|camp/i],
  ['fitness', /gym|fitness|yoga|trainer|wellness|pilates|sport|crossfit|health/i],
];

export function photoCategories(prompt: string): string[] {
  const hits = CATEGORY_RULES.filter(([, re]) => re.test(prompt)).map(([k]) => k);
  const out = [...new Set(hits)].slice(0, 3);
  if (!out.length) out.push('abstract', 'team');
  if (!out.includes('people')) out.push('people');
  return out;
}
export function photoUrl(id: string, w = 1600, h = 0): string {
  return `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}${h ? `&h=${h}` : ''}&q=80`;
}
export function photoBlock(prompt: string): string {
  const cats = photoCategories(prompt);
  const lines = cats.map((c) => `${c}: ${PHOTO_POOL[c].map((id) => photoUrl(id, 1600)).join(' ')}`);
  return `REAL PHOTOS YOU MAY USE (verified, hotlink-safe; change only the w=/h= numbers; never invent other unsplash ids):\n${lines.join('\n')}\nIf you need more images, reuse these or use https://picsum.photos/seed/<word>/<w>/<h>.`;
}
/** Replaces a broken or unknown image URL with a verified photo of the right topic (deterministic per URL). */
export function replacementPhoto(prompt: string, seed: string, w = 1600): string {
  const cats = photoCategories(prompt);
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const pool = cats.flatMap((c) => PHOTO_POOL[c]);
  return photoUrl(pool[h % pool.length], w);
}

// ---------------------------------------------------------------------------
// Design directions + the quality bar every build is held to
// ---------------------------------------------------------------------------

interface Direction { name: string; match: RegExp; brief: string }
const DIRECTIONS: Direction[] = [
  { name: 'Editorial luxury', match: /luxury|fine dining|restaurant|hotel|wine|jewel|spa|boutique|perfume|villa|michelin/i,
    brief: 'Dark or warm ivory canvas, serif display headings (e.g. Playfair Display / Cormorant Garamond) with a refined sans body (Inter / Manrope), gold or champagne accent, generous whitespace, full-bleed photography with gradient overlays, thin rules, small-caps eyebrows, slow fade/slide reveals.' },
  { name: 'Modern SaaS', match: /saas|software|app\b|ai\b|startup|platform|api|developer|dashboard|analytics|crypto|tool/i,
    brief: 'Deep navy/near-black or crisp white canvas, geometric sans (Inter / Plus Jakarta Sans / Sora), vivid gradient accent (indigo→violet→cyan), glassmorphism cards, a product mockup built in HTML/CSS (fake dashboard with charts made of divs/SVG), logo cloud, bento feature grid, pricing toggle monthly/yearly, FAQ accordion, glow and subtle grid backgrounds.' },
  { name: 'Bold commerce', match: /shop|store|e-?commerce|product|fashion|sneaker|gadget|merch|cart|clothing/i,
    brief: 'Clean white or soft neutral canvas with one bold brand color, strong sans (DM Sans / Outfit / Space Grotesk), large product cards with hover zoom and quick-add, sticky header with cart count, filter chips, slide-in cart drawer with quantities and totals saved to localStorage, promo marquee, reviews with stars.' },
  { name: 'Warm local', match: /bakery|cafe|coffee|florist|flower|salon|barber|yoga|studio|family|local|pet|garden/i,
    brief: 'Warm cream/sand canvas, friendly serif or rounded sans headings (Fraunces / DM Serif Display + Nunito), earthy accent colors, organic blob shapes, rounded cards, hand-drawn style SVG dividers, opening hours card, map embed placeholder made in CSS, testimonials carousel.' },
  { name: 'Creative portfolio', match: /portfolio|artist|designer|photograph|agency|studio|creative|architect|music|band/i,
    brief: 'High-contrast monochrome canvas with one electric accent, oversized display type (Syne / Clash-like via Space Grotesk / Unbounded), asymmetric grids, image hover reveals, filterable masonry gallery with lightbox, marquee text, cursor-following accent, case study cards.' },
];
export function designDirection(prompt: string): { name: string; brief: string } {
  const d = DIRECTIONS.find((x) => x.match.test(prompt));
  if (d) return { name: d.name, brief: d.brief };
  return { name: 'Contemporary premium', brief: 'Choose a distinctive palette (not generic blue), a characterful Google Font pairing, a strong hero with real photography, alternating section rhythms, cards with depth, and tasteful motion.' };
}

export const QUALITY_BAR = `QUALITY BAR (the site is reviewed against this list):
- Design system first: CSS custom properties for colors (bg, surface, text, muted, accent, accent-2, border), a modular type scale with clamp() (hero 3-5rem), 8px spacing scale, radius and shadow tokens, light AND dark theme (prefers-color-scheme + a working theme toggle saved in localStorage).
- Layout: max-width container, generous section padding (clamp(64px,10vw,128px)), CSS grid/flex, alternating section layouts, nothing touches the screen edge on mobile, zero horizontal overflow at 360px.
- Hero: big headline with a gradient or highlighted word, supporting text, 2 CTAs, real photo or a rich HTML/SVG visual, subtle animated background (gradient/blobs/grid).
- Real content: specific copy, names, prices, numbers, testimonials with names/roles and photos; no lorem ipsum, no "Feature 1".
- Motion: IntersectionObserver reveal-on-scroll, hover lift/zoom on cards and buttons, smooth scrolling, a sticky header that changes on scroll, prefers-reduced-motion respected.
- Working features: mobile hamburger menu, active nav state, forms with inline validation and a success state, tabs/accordions/carousels/modals that really work with keyboard (Esc closes), counters, filters, cart or booking logic where it fits, persisted in localStorage.
- Accessibility: semantic landmarks, alt text, labels, focus-visible styles, color contrast AA, buttons are <button>.
- Every image uses loading="lazy" (except the hero), width/height or aspect-ratio, object-fit: cover.`;

// ---------------------------------------------------------------------------
// SSRF-safe fetch (public http/https only; private, loopback, link-local and metadata blocked at every hop)
// ---------------------------------------------------------------------------

/** Local dev boxes behind a fake-IP DNS proxy answer 198.18.x.x for every host; never set this in production. */
const ALLOW_FAKE_IP_DNS = String(process.env.LZ_ALLOW_FAKEIP_DNS || '') === '1' && !process.env.K_SERVICE;
export function isPrivateIp(ip: string): boolean {
  const l = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(l)) {
    const [a, b] = l.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19) && !ALLOW_FAKE_IP_DNS) || a >= 224;
  }
  if (net.isIPv6(l)) {
    if (l === '::' || l === '::1') return true;
    const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(l)) return true; // hex-mapped IPv4: refuse
    return /^(fc|fd|fe8|fe9|fea|feb|ff|64:ff9b|2001:db8|100::)/.test(l);
  }
  return true;
}
const BAD_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|metadata|metadata\.google\.internal|.*\.home\.arpa)$/i;

function checkUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('That link is not a valid web address.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http and https links can be used.');
  if (u.username || u.password) throw new Error('Links with passwords are not allowed.');
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (!h || BAD_HOST.test(h)) throw new Error('That address is not allowed.');
  if (net.isIP(h) && isPrivateIp(h)) throw new Error('That address is not allowed.');
  if (u.port && !['80', '443', '8080', '8443'].includes(u.port)) throw new Error('That port is not allowed.');
  return u;
}

/** dns.lookup replacement that refuses private answers, so the socket connects only to the validated address. */
function safeLookup(hostname: string, options: any, cb: any) {
  dns.lookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(err);
    const list = (addrs as any[]) || [];
    if (!list.length || list.some((a) => isPrivateIp(a.address))) return cb(new Error('That address is not allowed.'));
    if (options && options.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

const hostVerdict = new Map<string, { ok: boolean; at: number }>();
/** True for public http(s) URLs whose host resolves only to public addresses (cached 10 min). */
export async function isPublicHttpUrl(raw: string): Promise<boolean> {
  let u: URL;
  try { u = checkUrl(raw); } catch { return false; }
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(h)) return !isPrivateIp(h);
  const c = hostVerdict.get(h);
  if (c && Date.now() - c.at < 600_000) return c.ok;
  const ok = await new Promise<boolean>((res) => dns.lookup(h, { all: true }, (e, a) => res(!e && !!a?.length && !(a as any[]).some((x) => isPrivateIp(x.address)))));
  hostVerdict.set(h, { ok, at: Date.now() });
  if (hostVerdict.size > 2000) hostVerdict.clear();
  return ok;
}

export interface SafeFetchResult { url: string; status: number; contentType: string; body: Buffer }
export async function safeFetch(raw: string, o: { maxBytes?: number; timeoutMs?: number; maxRedirects?: number } = {}): Promise<SafeFetchResult> {
  const maxBytes = o.maxBytes || 3_000_000;
  const deadline = Date.now() + (o.timeoutMs || 12_000);
  let url = checkUrl(raw).toString();
  for (let hop = 0; hop <= (o.maxRedirects ?? 5); hop++) {
    const u = checkUrl(url);
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('The site took too long to answer.');
    const res = await new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.request(u, {
        method: 'GET', lookup: safeLookup as any, timeout: left,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 LokizenSites/1.0', Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Encoding': 'gzip, deflate, br', 'Accept-Language': 'en-US,en;q=0.9' },
      }, (r) => {
        const status = r.statusCode || 0;
        if (status >= 300 && status < 400) { r.resume(); resolve({ status, headers: r.headers, body: Buffer.alloc(0) }); return; }
        const enc = String(r.headers['content-encoding'] || '').toLowerCase();
        const stream: NodeJS.ReadableStream = enc.includes('br') ? r.pipe(zlib.createBrotliDecompress()) : enc.includes('gzip') ? r.pipe(zlib.createGunzip()) : enc.includes('deflate') ? r.pipe(zlib.createInflate()) : r;
        const chunks: Buffer[] = [];
        let n = 0;
        stream.on('data', (c: Buffer) => { n += c.length; if (n > maxBytes) { req.destroy(); resolve({ status, headers: r.headers, body: Buffer.concat(chunks) }); return; } chunks.push(c); });
        stream.on('end', () => resolve({ status, headers: r.headers, body: Buffer.concat(chunks) }));
        stream.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('The site took too long to answer.')));
      req.on('error', reject);
      req.end();
    });
    if (res.status >= 300 && res.status < 400 && res.headers.location) { url = new URL(String(res.headers.location), u).toString(); continue; }
    return { url: u.toString(), status: res.status, contentType: String(res.headers['content-type'] || ''), body: res.body };
  }
  throw new Error('Too many redirects.');
}

// ---------------------------------------------------------------------------
// Headless helpers
// ---------------------------------------------------------------------------

const QA_ORIGIN = 'https://site.lokizen.test';
const MIME: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', webmanifest: 'application/manifest+json', txt: 'text/plain', xml: 'application/xml' };

async function guardRoutes(ctx: any, files?: Map<string, string>, broken?: Set<string>) {
  await ctx.route('**/*', async (route: any) => {
    const u = String(route.request().url());
    if (/^(data|blob|about):/.test(u)) return route.continue();
    if (files && u.startsWith(QA_ORIGIN + '/')) {
      let p = decodeURIComponent(new URL(u).pathname.slice(1));
      if (!p || p.endsWith('/')) p += 'index.html';
      const c = files.get(p) ?? files.get(p + '.html');
      if (c === undefined) { broken?.add(p); return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }); }
      const ext = (p.split('.').pop() || '').toLowerCase();
      return route.fulfill({ status: 200, contentType: MIME[ext] || 'text/plain', body: c });
    }
    if (await isPublicHttpUrl(u)) return route.continue();
    return route.abort('blockedbyclient');
  });
}

export interface QaIssue { file: string; kind: string; message: string }
export interface QaReport { ok: boolean; available: boolean; issues: QaIssue[]; pages: Array<{ path: string; consoleErrors: number; overflowPx: number; brokenImages: number; sections: number; ms: number }>; brokenImageUrls: string[]; thumb?: Buffer; mobileShot?: Buffer; ms: number }

const PAGE_PROBE = `(() => {
  const vw = window.innerWidth;
  const sw = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
  const imgs = Array.from(document.images).filter((i) => i.complete && i.naturalWidth === 0 && (i.currentSrc || i.src)).map((i) => i.currentSrc || i.src).slice(0, 30);
  const offenders = [];
  if (sw > vw + 2) {
    for (const el of Array.from(document.querySelectorAll('body *')).slice(0, 4000)) {
      const r = el.getBoundingClientRect();
      if (r.right > vw + 2 && r.width > 0 && getComputedStyle(el).position !== 'fixed') { offenders.push((el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : ''))); if (offenders.length >= 6) break; }
    }
  }
  const links = Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') || '');
  const hashes = links.filter((h) => h.startsWith('#') && h.length > 1).filter((h) => { try { return !document.querySelector(h); } catch (e) { return true; } }).slice(0, 10);
  const sections = document.querySelectorAll('section, header, footer, main > div').length;
  const emptyButtons = Array.from(document.querySelectorAll('button, a')).filter((b) => !b.textContent.trim() && !b.getAttribute('aria-label') && !b.querySelector('svg,img')).length;
  return { vw, sw, imgs, offenders, hashes, sections, emptyButtons, title: document.title, h1: document.querySelectorAll('h1').length, bodyText: (document.body ? document.body.innerText : '').length };
})()`;

/** Renders the project headless (files served from memory) on desktop and phone; reports real runtime problems. */
export async function qaRender(files: Map<string, string>, o: { thumb?: boolean; maxPages?: number; signal?: AbortSignal } = {}): Promise<QaReport> {
  const t0 = Date.now();
  const empty: QaReport = { ok: true, available: false, issues: [], pages: [], brokenImageUrls: [], ms: 0 };
  if (!files.has('index.html')) return empty;
  try {
    return await withSharedBrowser(async (browser: any) => {
      const issues: QaIssue[] = [];
      const pages: QaReport['pages'] = [];
      const brokenImgs = new Set<string>();
      const missing = new Set<string>();
      const htmlPages = [...files.keys()].filter((p) => p.endsWith('.html')).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a.localeCompare(b))).slice(0, o.maxPages || 6);
      let thumb: Buffer | undefined;
      let mobileShot: Buffer | undefined;
      for (const vp of [{ w: 1366, h: 860, mobile: false }, { w: 390, h: 844, mobile: true }]) {
        const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 1, isMobile: vp.mobile, hasTouch: vp.mobile, reducedMotion: 'reduce' });
        try {
          await guardRoutes(ctx, files, missing);
          for (const p of (vp.mobile ? htmlPages.slice(0, 3) : htmlPages)) {
            if (o.signal?.aborted) break;
            const page = await ctx.newPage();
            const errs: string[] = [];
            page.on('pageerror', (e: any) => errs.push(String(e?.message || e).slice(0, 240)));
            page.on('console', (m: any) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon/i.test(m.text())) errs.push(m.text().slice(0, 240)); });
            page.on('response', (r: any) => { try { if (r.status() >= 400 && r.request().resourceType() === 'image') brokenImgs.add(r.url()); } catch {} });
            page.on('requestfailed', (r: any) => { try { if (r.resourceType() === 'image') brokenImgs.add(r.url()); } catch {} });
            const ps = Date.now();
            try {
              await page.goto(`${QA_ORIGIN}/${p}`, { waitUntil: 'load', timeout: 15_000 });
              await page.evaluate('window.scrollTo(0, document.body.scrollHeight)').catch(() => {});
              await page.waitForTimeout(700);
              await page.evaluate('window.scrollTo(0, 0)').catch(() => {});
              await page.waitForTimeout(300);
              const r: any = await page.evaluate(PAGE_PROBE);
              for (const u of r.imgs || []) brokenImgs.add(u);
              const overflow = Math.max(0, (r.sw || 0) - (r.vw || 0));
              if (!vp.mobile) for (const e of errs.slice(0, 4)) issues.push({ file: p, kind: 'runtime', message: `JavaScript error on ${p}: ${e}` });
              if (overflow > 2) issues.push({ file: p, kind: 'overflow', message: `${p} scrolls sideways by ${overflow}px at ${vp.w}px wide${r.offenders?.length ? ' (wide elements: ' + r.offenders.join(', ') + ')' : ''}` });
              if (!vp.mobile && r.hashes?.length) issues.push({ file: p, kind: 'anchor', message: `${p} links to missing in-page targets: ${r.hashes.join(' ')}` });
              if (!vp.mobile && !r.h1) issues.push({ file: p, kind: 'a11y', message: `${p} has no <h1>` });
              if (!vp.mobile && r.bodyText < 400) issues.push({ file: p, kind: 'blank', message: `${p} renders almost no visible text (${r.bodyText} chars) — content or scripts may be broken` });
              pages.push({ path: p, consoleErrors: errs.length, overflowPx: overflow, brokenImages: (r.imgs || []).length, sections: r.sections || 0, ms: Date.now() - ps });
              if (p === 'index.html' && o.thumb !== false) {
                if (!vp.mobile) thumb = await page.screenshot({ type: 'jpeg', quality: 62 }).catch(() => undefined);
                else mobileShot = await page.screenshot({ type: 'jpeg', quality: 60 }).catch(() => undefined);
              }
            } catch (e: any) {
              issues.push({ file: p, kind: 'load', message: `${p} failed to load in the browser: ${String(e?.message || e).slice(0, 160)}` });
            } finally { await page.close().catch(() => {}); }
          }
        } finally { await ctx.close().catch(() => {}); }
      }
      for (const m of missing) if (!/favicon|apple-touch|\.(png|jpe?g|webp|gif|ico|woff2?|mp4)$/i.test(m)) issues.push({ file: 'index.html', kind: 'missing', message: `A page requests ${m}, which does not exist` });
      const brokenImageUrls = [...brokenImgs].slice(0, 40);
      if (brokenImageUrls.length) issues.push({ file: '*', kind: 'image', message: `${brokenImageUrls.length} image(s) failed to load` });
      return { ok: !issues.length, available: true, issues, pages, brokenImageUrls, thumb, mobileShot, ms: Date.now() - t0 };
    });
  } catch (e: any) {
    console.warn('[sites] qa render unavailable:', String(e?.message || e).slice(0, 160));
    return { ...empty, ms: Date.now() - t0 };
  }
}

// ---------------------------------------------------------------------------
// Website capture for "clone this site"
// ---------------------------------------------------------------------------

export interface SiteCapture {
  url: string; finalUrl: string; title: string; description: string; lang: string; rendered: boolean;
  colors: string[]; fonts: string[]; nav: string[]; sections: Array<{ tag: string; heading: string; text: string; buttons: string[]; images: string[]; bg: string; layout: string }>;
  images: Array<{ src: string; alt: string; w: number; h: number }>; logo: string; footer: string; shot?: Buffer; ms: number;
}

const EXTRACT = `(() => {
  const abs = (u) => { try { return new URL(u, location.href).href; } catch (e) { return ''; } };
  const clean = (s, n) => String(s || '').replace(/\\s+/g, ' ').trim().slice(0, n);
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 4 && r.height > 4 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'; };
  const colorCount = new Map(); const fontCount = new Map();
  const add = (m, k, w) => { if (!k || k === 'rgba(0, 0, 0, 0)' || k === 'transparent') return; m.set(k, (m.get(k) || 0) + w); };
  const all = Array.from(document.querySelectorAll('body *')).slice(0, 5000);
  for (const el of all) {
    if (!vis(el)) continue;
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); const area = Math.min(r.width * r.height, 2e6) / 1e4;
    add(colorCount, cs.backgroundColor, area); add(colorCount, cs.color, (el.textContent || '').trim().length > 0 && el.children.length === 0 ? 3 : 0);
    if (/^(H1|H2|H3|P|A|BUTTON|SPAN|LI)$/.test(el.tagName)) add(fontCount, cs.fontFamily.split(',')[0].replace(/["']/g, '').trim() + ' (' + el.tagName.toLowerCase() + ' ' + cs.fontWeight + ')', 1);
  }
  add(colorCount, getComputedStyle(document.body).backgroundColor, 500);
  const top = (m, n) => Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, n).map((x) => x[0]);
  const nav = Array.from(document.querySelectorAll('header a, nav a')).filter(vis).map((a) => clean(a.textContent, 40)).filter(Boolean).slice(0, 16);
  let blocks = Array.from(document.querySelectorAll('header, section, main > *, [class*="section"], [class*="hero"], footer')).filter(vis);
  const big = (el) => Array.from(el.children).filter((c) => vis(c) && c.getBoundingClientRect().height >= 80 && c.getBoundingClientRect().width >= window.innerWidth * 0.6);
  let root = document.body; let level = big(root); let guard = 0;
  while (level.length < 3 && guard++ < 8) { const next = level.length === 1 ? level[0] : (document.querySelector('main') && root !== document.querySelector('main') ? document.querySelector('main') : null); if (!next) break; root = next; level = big(root); }
  blocks = blocks.filter((b) => blocks.filter((o) => o !== b && b.contains(o)).length < 2);
  if (level.length >= 4 && level.length > blocks.filter((b) => b.getBoundingClientRect().height >= 80).length) blocks = level;
  const seen = new Set(); const sections = [];
  for (const b of blocks) {
    if (sections.length >= 22) break;
    if (Array.from(seen).some((s) => s.contains(b))) continue;
    const r = b.getBoundingClientRect(); if (r.height < 80) continue;
    seen.add(b);
    const h = b.querySelector('h1, h2, h3');
    const cs = getComputedStyle(b);
    const cols = (() => { const kids = Array.from(b.querySelectorAll(':scope > * > *, :scope > *')).filter(vis); const tops = new Map(); for (const k of kids) { const t = Math.round(k.getBoundingClientRect().top / 10); tops.set(t, (tops.get(t) || 0) + 1); } return Math.max(1, ...Array.from(tops.values())); })();
    sections.push({ tag: b.tagName.toLowerCase(), heading: clean(h && h.textContent, 120), text: clean(b.innerText, 700), buttons: Array.from(b.querySelectorAll('a[class*="btn"], a[class*="button"], button')).filter(vis).map((x) => clean(x.textContent, 30)).filter(Boolean).slice(0, 5),
      images: Array.from(b.querySelectorAll('img')).filter(vis).map((i) => abs(i.currentSrc || i.src)).filter((u) => /^https?:/.test(u)).slice(0, 6), bg: cs.backgroundImage !== 'none' ? 'image/gradient' : cs.backgroundColor, layout: Math.round(r.height) + 'px tall, ~' + Math.min(cols, 6) + ' items per row' });
  }
  const images = Array.from(document.images).filter(vis).map((i) => ({ src: abs(i.currentSrc || i.src), alt: clean(i.alt, 80), w: Math.round(i.getBoundingClientRect().width), h: Math.round(i.getBoundingClientRect().height) })).filter((i) => /^https?:/.test(i.src) && i.w >= 40).slice(0, 40);
  const logoEl = document.querySelector('header img, [class*="logo"] img, a[class*="logo"] svg, header svg');
  const logo = logoEl ? (logoEl.tagName === 'IMG' ? abs(logoEl.currentSrc || logoEl.src) : (logoEl.outerHTML.length < 6000 ? logoEl.outerHTML : '')) : '';
  const f = document.querySelector('footer');
  return { title: document.title, description: (document.querySelector('meta[name="description"]') || {}).content || '', lang: document.documentElement.lang || '', colors: top(colorCount, 10), fonts: top(fontCount, 8), nav, sections, images, logo, footer: clean(f && f.innerText, 600) };
})()`;

function staticExtract(html: string, base: string): Omit<SiteCapture, 'url' | 'finalUrl' | 'rendered' | 'ms'> {
  const abs = (u: string) => { try { return new URL(u, base).href; } catch { return ''; } };
  const txt = (s: string) => s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const title = txt((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '');
  const description = (/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i.exec(html) || [])[1] || '';
  const colors = [...new Set((html.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^)]+\)/gi) || []).map((c) => c.toLowerCase()))].slice(0, 10);
  const fonts = [...new Set([...html.matchAll(/font-family\s*:\s*([^;"}]+)/gi)].map((m) => m[1].split(',')[0].replace(/["']/g, '').trim()))].slice(0, 6);
  const nav = [...(/<nav[\s\S]*?<\/nav>/i.exec(html)?.[0] || '').matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => txt(m[1])).filter(Boolean).slice(0, 14);
  const sections = [...html.matchAll(/<(section|header|footer)[^>]*>([\s\S]*?)<\/\1>/gi)].slice(0, 18).map((m) => ({ tag: m[1].toLowerCase(), heading: txt((/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(m[2]) || [])[1] || '').slice(0, 120), text: txt(m[2]).slice(0, 600), buttons: [], images: [...m[2].matchAll(/<img[^>]+src=["']([^"']+)/gi)].map((x) => abs(x[1])).slice(0, 5), bg: '', layout: '' }));
  const images = [...html.matchAll(/<img[^>]+src=["']([^"']+)["'][^>]*>/gi)].map((m) => ({ src: abs(m[1]), alt: (/alt=["']([^"']*)/i.exec(m[0]) || [])[1] || '', w: 0, h: 0 })).filter((i) => /^https?:/.test(i.src)).slice(0, 30);
  return { title, description, lang: (/<html[^>]+lang=["']([^"']+)/i.exec(html) || [])[1] || '', colors, fonts, nav, sections, images, logo: '', footer: txt((/<footer[\s\S]*?<\/footer>/i.exec(html) || [''])[0]).slice(0, 500) };
}

/** Captures a public page for cloning: headless render (JS-heavy sites) with a static-fetch fallback. */
export async function captureSite(rawUrl: string, signal?: AbortSignal): Promise<SiteCapture> {
  const t0 = Date.now();
  const u = checkUrl(/^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://' + rawUrl).toString();
  if (!(await isPublicHttpUrl(u))) throw new Error('That address is not allowed.');
  try {
    const r = await withSharedBrowser(async (browser: any) => {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, deviceScaleFactor: 1, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', locale: 'en-US' });
      try {
        await guardRoutes(ctx);
        const page = await ctx.newPage();
        const resp = await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 25_000 });
        if (signal?.aborted) throw new Error('stopped');
        await page.waitForLoadState('load', { timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(1500);
        for (let i = 1; i <= 6; i++) { await page.evaluate(`window.scrollTo(0, document.body.scrollHeight * ${i / 6})`).catch(() => {}); await page.waitForTimeout(250); }
        await page.evaluate('window.scrollTo(0, 0)').catch(() => {});
        await page.waitForTimeout(500);
        const data: any = await page.evaluate(EXTRACT);
        const shot = await page.screenshot({ type: 'jpeg', quality: 55 }).catch(() => undefined);
        return { data, shot, finalUrl: page.url(), status: resp?.status() || 0 };
      } finally { await ctx.close().catch(() => {}); }
    });
    if (r.data && (r.data.sections?.length || r.data.title)) {
      if (!(await isPublicHttpUrl(r.finalUrl))) throw new Error('That address is not allowed.');
      return { url: u, finalUrl: r.finalUrl, rendered: true, ...r.data, shot: r.shot, ms: Date.now() - t0 };
    }
  } catch (e: any) {
    if (signal?.aborted || /not allowed/.test(String(e?.message))) throw e;
    console.warn('[sites] headless capture failed, using static fetch:', String(e?.message || e).slice(0, 160));
  }
  const f = await safeFetch(u, { maxBytes: 3_000_000, timeoutMs: 15_000 });
  if (f.status >= 400) throw new Error(`The site answered with HTTP ${f.status}.`);
  if (!/html|xml|text/i.test(f.contentType)) throw new Error('That link is not a web page.');
  return { url: u, finalUrl: f.url, rendered: false, ...staticExtract(f.body.toString('utf8'), f.url), ms: Date.now() - t0 };
}

/** Compact, model-friendly brief of a capture (~10-14k chars). */
export function cloneBrief(c: SiteCapture): string {
  const lines: string[] = [];
  lines.push(`CLONE REFERENCE — ${c.finalUrl} (${c.rendered ? 'rendered in a real browser' : 'static HTML'})`);
  lines.push(`Title: ${c.title}`);
  if (c.description) lines.push(`Description: ${c.description}`);
  if (c.lang) lines.push(`Language: ${c.lang}`);
  lines.push(`Dominant colors (most used first): ${c.colors.join(', ')}`);
  lines.push(`Fonts in use: ${c.fonts.join(' | ')}`);
  if (c.nav.length) lines.push(`Navigation: ${c.nav.join(' · ')}`);
  if (c.logo) lines.push(`Logo: ${c.logo.startsWith('<') ? 'inline SVG: ' + c.logo.slice(0, 2500) : c.logo}`);
  lines.push('SECTIONS IN ORDER:');
  c.sections.forEach((s, i) => {
    lines.push(`${i + 1}. <${s.tag}> ${s.heading ? '"' + s.heading + '"' : ''} [${s.layout}; background ${s.bg}]`);
    if (s.text) lines.push(`   text: ${s.text}`);
    if (s.buttons.length) lines.push(`   buttons: ${s.buttons.join(' | ')}`);
    if (s.images.length) lines.push(`   images: ${s.images.join(' ')}`);
  });
  if (c.images.length) lines.push(`ALL IMAGES (absolute URLs, reuse them): ${c.images.map((i) => `${i.src}${i.alt ? ' (' + i.alt + ')' : ''}`).join(' ').slice(0, 3500)}`);
  if (c.footer) lines.push(`Footer text: ${c.footer}`);
  return lines.join('\n').slice(0, 14_000);
}

const URL_RE = /\bhttps?:\/\/[^\s<>"')]+|\b(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|io|app|dev|co|net|org|ai|so|design|studio|il|co\.il|uk|de|fr)(?:\/[^\s<>"')]*)?/i;
const CLONE_RE = /\b(copy|clone|replicate|recreate|rebuild|duplicate|mirror|same as|just like|look like|looks like|like this|based on|inspired by|make it like|exactly like|\blike)\b|העתק|תעתיק|שכפל|תשכפל|כמו האתר|כמו של|בסגנון/i;
/** Returns the URL to clone when the prompt asks to copy/clone a site, else ''. */
export function detectCloneUrl(prompt: string): string {
  const m = URL_RE.exec(prompt || '');
  if (!m || !CLONE_RE.test(prompt)) return '';
  const raw = m[0].replace(/[.,;:!?]+$/, '');
  return /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
}

// ---------------------------------------------------------------------------
// Idea suggestions (local pool; the route can refresh it with AI)
// ---------------------------------------------------------------------------

export interface Idea { emoji: string; title: string; prompt: string }
export const IDEA_POOL: Idea[] = [
  { emoji: '🍷', title: 'Luxury tasting-menu restaurant', prompt: 'A luxury fine-dining restaurant website: cinematic hero, seasonal tasting menu with wine pairings, chef story, private dining, gallery, reservation form with date/time/party size and confirmation.' },
  { emoji: '🚀', title: 'AI SaaS landing page', prompt: 'A SaaS landing page for an AI meeting assistant: hero with a live HTML product mockup, logo cloud, bento features, integrations, pricing with monthly/yearly toggle, testimonials, FAQ accordion, signup form.' },
  { emoji: '👟', title: 'Sneaker store with cart', prompt: 'An e-commerce store for limited-edition sneakers: product grid with filters and sorting, product quick view modal, size picker, slide-in cart with quantities and totals saved in localStorage, checkout form.' },
  { emoji: '☕', title: 'Specialty coffee roastery', prompt: 'A specialty coffee roastery: origin stories, coffee subscription builder with live price, brew guides with tabs, cafe locations with opening hours, newsletter signup.' },
  { emoji: '🏡', title: 'Real-estate agency', prompt: 'A boutique real-estate agency: property search with filters (price, rooms, area), listing cards, property detail modal with photo carousel, mortgage calculator, agent team, contact form.' },
  { emoji: '🧘', title: 'Yoga studio with booking', prompt: 'A yoga and pilates studio: weekly class timetable with filters, class booking modal, instructor profiles, membership plans, first-class-free offer form.' },
  { emoji: '📸', title: 'Photographer portfolio', prompt: 'A photographer portfolio: masonry gallery with category filters and a keyboard-friendly lightbox, case studies, pricing packages, testimonials, booking inquiry form.' },
  { emoji: '🏋️', title: 'Fitness coach', prompt: 'A personal fitness coach site: transformation stories, program cards, BMI and calorie calculator, 7-day plan preview, pricing, application form with validation.' },
  { emoji: '🏨', title: 'Boutique hotel', prompt: 'A boutique seaside hotel: rooms and suites with photo carousels, amenities, availability checker with date pickers and nightly price total, spa, local guide, booking form.' },
  { emoji: '💻', title: 'Developer API platform', prompt: 'A developer API platform: code-snippet hero with language tabs, live status badges, docs preview, usage-based pricing calculator, changelog timeline, sign-up.' },
  { emoji: '🎧', title: 'Headphones product launch', prompt: 'A product launch page for premium noise-cancelling headphones: scroll-driven feature reveals, color picker that swaps the product image, specs comparison table, reviews, pre-order with cart.' },
  { emoji: '🌸', title: 'Florist with same-day delivery', prompt: 'A florist with same-day delivery: bouquet shop with add-to-cart, occasion filters, delivery date picker and postcode checker, care tips, subscription bouquets.' },
  { emoji: '🎓', title: 'Online course academy', prompt: 'An online course academy: course catalog with search and level filters, curriculum accordion, instructor bios, progress demo, student reviews, enrollment checkout.' },
  { emoji: '🦷', title: 'Modern dental clinic', prompt: 'A modern dental clinic: treatments with transparent prices, before/after slider, team, insurance info, appointment booking with time slots, FAQ.' },
  { emoji: '🎵', title: 'Music festival', prompt: 'A 3-day electronic music festival: countdown timer, lineup by day with tabs, stage map, ticket tiers with quantity selector and cart, FAQ, newsletter.' },
  { emoji: '🍕', title: 'Pizzeria ordering site', prompt: 'A Neapolitan pizzeria: menu with categories, build-your-own pizza with live price, cart and pickup/delivery order form, opening hours, reviews.' },
  { emoji: '⚖️', title: 'Law firm', prompt: 'A premium law firm: practice areas, partner profiles, case results with counters, insights blog, free consultation form with validation.' },
  { emoji: '🐾', title: 'Pet grooming & daycare', prompt: 'A pet grooming and daycare: services with prices, booking form with pet details, photo gallery, membership packs, happy-pet reviews.' },
  { emoji: '🌱', title: 'Climate-tech startup', prompt: 'A climate-tech startup: impact counters, how-it-works steps, interactive carbon calculator, investors and press, careers with job filters.' },
  { emoji: '🛋️', title: 'Furniture brand store', prompt: 'A Scandinavian furniture brand: room-based collections, product pages with material swatches, wishlist and cart in localStorage, showroom locator, design journal.' },
  { emoji: '🧁', title: 'Bakery & custom cakes', prompt: 'An artisan bakery: daily bread menu, custom cake builder (size, flavor, decoration) with live price, pre-order form, story, gallery.' },
  { emoji: '🎮', title: 'Indie game studio', prompt: 'An indie game studio: game showcase with trailer modals, dev blog, press kit, newsletter, careers, animated pixel-art accents.' },
  { emoji: '🚗', title: 'EV car configurator', prompt: 'An electric car brand: model lineup, configurator (color, wheels, battery) with live price and image swap, range calculator, test-drive booking.' },
  { emoji: '💍', title: 'Wedding planner', prompt: 'A luxury wedding planner: portfolio of real weddings, services and packages, planning timeline, testimonials, inquiry form with date and budget.' },
  { emoji: '🏔️', title: 'Adventure travel agency', prompt: 'An adventure travel agency: trip finder with filters (region, difficulty, length), itinerary tabs, guides, reviews, booking request form.' },
  { emoji: '💼', title: 'Creative agency', prompt: 'A bold creative agency: oversized type hero, selected work grid with hover reveals, services, process, clients marquee, contact form.' },
  { emoji: '🧪', title: 'Skincare brand', prompt: 'A clean skincare brand: product shop with skin-type quiz that recommends products, ingredients glossary, reviews, cart drawer, subscribe & save.' },
  { emoji: '🏀', title: 'Sports club', prompt: 'A youth basketball club: teams and schedules, fixtures and results table, coaches, membership sign-up, gallery, sponsors.' },
  { emoji: '🍣', title: 'Omakase sushi bar', prompt: 'An omakase sushi bar: minimalist dark design, seasonal courses, chef counter booking with seat selection, sake list, gallery.' },
  { emoji: '📈', title: 'Fintech app', prompt: 'A personal-finance app: hero with an HTML phone mockup, budgeting features, savings goal calculator, security section, pricing, app-store CTAs.' },
];
export function randomIdeas(n: number, exclude: string[] = []): Idea[] {
  const ex = new Set(exclude.map((x) => x.toLowerCase()));
  const pool = IDEA_POOL.filter((i) => !ex.has(i.title.toLowerCase()));
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, n);
}
