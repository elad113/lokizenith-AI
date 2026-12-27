/**
 * BUI-32 SEO extras: brand names, llms.txt, humans.txt, web manifest, IndexNow key, canonical host / https redirects,
 * brand-alias redirects, and cached gzip/brotli for static text assets + the server-rendered pages.
 * Node 24 type stripping: no enums, parameter properties or namespaces.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { promisify } from 'util';
import type express from 'express';

export const ORIGIN = 'https://lokizenith.com';
export const SEO_LASTMOD = String(process.env.SEO_LASTMOD || '2026-11-28');

/** Every way people write the brand. The first one is the canonical name. */
export const BRAND_ALT_EN = ['Lokizenith AI', 'Lokizen', 'Lokizen AI', 'LokiZenith', 'Loki AI', 'Loki', 'Stark AI', 'Stark'];
export const BRAND_ALT_HE = ['לוקיזנית'];
export const BRAND_ALL = [...BRAND_ALT_EN, ...BRAND_ALT_HE];
export const SAME_AS = ['https://x.com/Lokiezprime', 'https://github.com/elad113'];

const INDEXNOW_KEY_DEFAULT = 'd9eb122a93b0ef84d926d84197aba245';
export function indexNowKey(): string {
  const v = String(process.env.INDEXNOW_KEY || '').trim();
  return /^[A-Za-z0-9-]{8,128}$/.test(v) ? v : INDEXNOW_KEY_DEFAULT;
}

export const LLMS_TXT = `# Lokizenith AI

> Lokizenith AI (also written Lokizenith, LokiZenith, Lokizen, Lokizen AI, Loki AI or Loki; in Hebrew לוקיזנית, לוקיזניט or לוקיזן) is an AI platform made by Lokiz Studios. Its chat model is Lokizen 4.0 Stark, also called Stark AI. It brings a chat model, a coding studio, a website builder, image and video tools and study tools together in one account at ${ORIGIN}/. The only official website is lokizenith.com.

## What it is
- [Lokizen 4.0 Stark](${ORIGIN}/stark) (also called Stark AI or Stark): the AI chat model in Loki AI. Fast answers in English and Hebrew, file analysis, long structured replies.
- [LokiCode](${ORIGIN}/lokicode): AI coding studio with a live compiler for 11 programming languages.
- [Lokizen Sites](${ORIGIN}/sites): builds and publishes multi-file websites from a description or a pasted link.
- [LokiLessons](${ORIGIN}/lessons): interactive AI study studio and tutor.
- [Routines](${ORIGIN}/routines): AI tasks that run on a schedule (every few hours/minutes or at an exact time).
- [Rewind 1.5](${ORIGIN}/rewind): AI image generation and editing.
- [Nordic 1.1](${ORIGIN}/nordic): AI video generation.

## Key pages
- [About Lokizenith AI](${ORIGIN}/about): who makes it and what the names mean.
- [FAQ](${ORIGIN}/faq): what is Lokizen, is Lokizenith free, which languages it speaks.
- [Brand names and logo](${ORIGIN}/brand): how to write the name, logo files, official links.
- [All features](${ORIGIN}/features)
- [Developer API](${ORIGIN}/developers)
- [Hebrew version / עברית](${ORIGIN}/he)
- [Terms](${ORIGIN}/terms) and [Privacy](${ORIGIN}/privacy)

## Official links
- Website: ${ORIGIN}/
- X: https://x.com/Lokiezprime
- GitHub: https://github.com/elad113

## Facts
- Maker: Lokiz Studios.
- Languages: English, Hebrew and Arabic.
- Pricing: a free plan is available; paid plans are listed inside the app.
- Not affiliated with other products that share part of the name.
`;

export const HUMANS_TXT = `/* TEAM */
Maker: Lokiz Studios
Product: Lokizenith AI (Loki AI, LokiZenith, Lokizen, Stark AI, לוקיזנית)
Site: ${ORIGIN}/
X: @Lokiezprime
Location: Israel

/* SITE */
Last update: ${SEO_LASTMOD}
Language: English, Hebrew, Arabic
Standards: HTML5, CSS3, JSON-LD (schema.org), sitemap.xml, hreflang
Software: Node.js, Express, Cloud Run
`;

export function manifestJson(): string {
  return JSON.stringify({
    name: 'Lokizenith AI',
    short_name: 'Lokizenith',
    description: 'Loki AI (Lokizenith AI) by Lokiz Studios: Stark AI (Lokizen 4.0 Stark) chat, LokiCode and Lokizen Sites.',
    id: '/',
    start_url: '/?utm_source=pwa',
    scope: '/',
    display: 'standalone',
    background_color: '#030806',
    theme_color: '#030806',
    lang: 'en',
    categories: ['productivity', 'utilities', 'education'],
    icons: [
      { src: '/media/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/media/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/media/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'LokiCode', url: '/lokicode', icons: [{ src: '/media/icon-192.png', sizes: '192x192' }] },
      { name: 'Lokizen Sites', url: '/sites', icons: [{ src: '/media/icon-192.png', sizes: '192x192' }] },
      { name: 'Science AI', url: '/?science=1', icons: [{ src: '/media/icon-192.png', sizes: '192x192' }] },
      { name: 'Power Hub', url: '/?power=1', icons: [{ src: '/media/icon-192.png', sizes: '192x192' }] },
      { name: 'Enterprise', url: '/?enterprise=1', icons: [{ src: '/media/icon-192.png', sizes: '192x192' }] },
    ],
  });
}

/** Brand aliases and misspellings that people type or link. They all land on the real pages (301). */
const ALIASES: Record<string, string> = {
  '/lokizen': '/about', '/lokizen-ai': '/about', '/lokizenai': '/about', '/lokizen.ai': '/about', '/lokizen4': '/stark', '/lokizen-4': '/stark',
  '/lokizenith-ai': '/', '/lokizenithai': '/', '/loki-zenith': '/about', '/lokizenit': '/', '/lokizenith.ai': '/',
  '/loki': '/', '/loki-ai': '/', '/lokiai': '/', '/lokizenith': '/',
  '/stark-ai': '/stark', '/starkai': '/stark',
  '/loki-code': '/lokicode', '/loki-sites': '/sites', '/lokizen-sites': '/sites', '/loki-lessons': '/lessons',
  '/עברית': '/he', '/לוקיזנית': '/he', '/לוקיזניט': '/he', '/לוקיזן': '/he',
};

/** Early middleware: one canonical host (https, no www), brand-alias redirects. */
export function registerSeoEdge(app: express.Express): void {
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const p = String(req.path || '/');
    if (p.startsWith('/api/') || p.startsWith('/_ah/')) return next();
    const host = String(req.headers.host || '').toLowerCase().split(':')[0];
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    if (host === 'www.lokizenith.com' || (host === 'lokizenith.com' && proto === 'http')) {
      return res.redirect(301, ORIGIN + req.originalUrl);
    }
    let dec = p;
    try { dec = decodeURIComponent(p); } catch { /* keep raw */ }
    const key = dec.toLowerCase().replace(/\/+$/, '') || '/';
    const to = Object.prototype.hasOwnProperty.call(ALIASES, key) ? ALIASES[key] : '';
    if (to) return res.redirect(301, to);
    next();
  });
}

// ---------------------------------------------------------------------------------------------
// Compression (no new dependency). Cached per file+encoding, never touches /api or streaming routes.
// ---------------------------------------------------------------------------------------------
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const COMPRESSIBLE: Record<string, string> = {
  '.js': 'application/javascript; charset=UTF-8', '.mjs': 'application/javascript; charset=UTF-8', '.css': 'text/css; charset=UTF-8',
  '.html': 'text/html; charset=UTF-8', '.json': 'application/json; charset=UTF-8', '.svg': 'image/svg+xml', '.xml': 'application/xml; charset=UTF-8',
  '.txt': 'text/plain; charset=UTF-8', '.webmanifest': 'application/manifest+json', '.map': 'application/json; charset=UTF-8',
};
const zcache = new Map<string, Buffer>();
let zcacheBytes = 0;

function pickEncoding(req: express.Request): '' | 'br' | 'gzip' {
  const ae = String(req.headers['accept-encoding'] || '');
  if (/\bbr\b/.test(ae)) return 'br';
  if (/\bgzip\b/.test(ae)) return 'gzip';
  return '';
}

async function encodeCached(key: string, enc: 'br' | 'gzip', raw: Buffer): Promise<Buffer> {
  const ck = enc + '|' + key;
  const hit = zcache.get(ck);
  if (hit) return hit;
  const out = enc === 'br'
    ? await brotli(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
    : await gzip(raw, { level: 9 });
  if (zcacheBytes + out.length < 48 * 1024 * 1024) { zcache.set(ck, out); zcacheBytes += out.length; }
  return out;
}

/** Sends a text body (HTML, XML, txt) compressed when the client accepts it. key must change when the body changes. */
export async function sendTextCompressed(req: express.Request, res: express.Response, key: string, body: string, contentType: string, cacheControl: string, status?: number): Promise<void> {
  const enc = pickEncoding(req);
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', cacheControl);
  if (status) res.status(status);
  const raw = Buffer.from(body, 'utf8');
  if (!enc || raw.length < 800 || req.method === 'HEAD') { res.setHeader('Content-Length', String(raw.length)); res.end(req.method === 'HEAD' ? undefined : raw); return; }
  try {
    const out = await encodeCached(key, enc, raw);
    res.setHeader('Content-Encoding', enc);
    res.setHeader('Content-Length', String(out.length));
    res.end(out);
  } catch {
    res.setHeader('Content-Length', String(raw.length));
    res.end(raw);
  }
}

/** Serves js/css/html/json/svg/xml/txt from the given roots compressed; other files fall through to express.static. */
export function registerStaticCompression(app: express.Express, roots: string[]): void {
  app.use(async (req, res, next) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.headers.range) return next();
      const enc = pickEncoding(req);
      if (!enc) return next();
      const p = String(req.path || '/');
      if (p.startsWith('/api/') || p.includes('..') || p.includes('\0')) return next();
      let dec = p;
      try { dec = decodeURIComponent(p); } catch { return next(); }
      const ext = path.extname(dec).toLowerCase();
      const ctype = COMPRESSIBLE[ext];
      if (!ctype || ext === '.html' && dec !== '/privacy.html' && dec !== '/terms.html') return next();
      for (const root of roots) {
        const file = path.join(root, dec);
        if (!file.startsWith(root + path.sep)) continue;
        let st: fs.Stats;
        try { st = fs.statSync(file); } catch { continue; }
        if (!st.isFile() || st.size < 800 || st.size > 6 * 1024 * 1024) return next();
        const etag = 'W/"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '-' + enc + '"';
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('ETag', etag);
        res.setHeader('Last-Modified', st.mtime.toUTCString());
        // Versioned (?v=…) and hashed (/assets/) URLs change whenever the file changes,
        // so browsers can keep them for a year instead of revalidating on every visit.
        const versioned = dec.startsWith('/assets/') || /[?&]v=[^&]+/.test(String(req.originalUrl || ''));
        res.setHeader('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate');
        if (req.headers['if-none-match'] === etag) { res.status(304).end(); return; }
        res.setHeader('Content-Type', ctype);
        const raw = fs.readFileSync(file);
        const out = await encodeCached(file + '|' + st.mtimeMs, enc, raw);
        res.setHeader('Content-Encoding', enc);
        res.setHeader('Content-Length', String(out.length));
        res.end(req.method === 'HEAD' ? undefined : out);
        return;
      }
      next();
    } catch { next(); }
  });
}
