/** BUI-15 (2026-11-26): inline images for AI answers.
 *  POST /api/inline-images/plan  {question, paras:[{i,t}]}  -> {items:[{p,q,alt}]}   (fast LLM pick, <=4, only when it truly helps)
 *  GET  /api/inline-images/find?q=&lang=                    -> {image:{url,thumb,w,h}|null} (server-side web image lookup, cached, timeout)
 *  The chat answer text is never blocked by this: the client calls both after the answer is already on screen. */
import type express from 'express';
import { bingImages, relevantImage } from './bui50Ai.ts';
import { streamKeyedAiChain } from './aiKeyChain.ts';

const UA = 'LokizenithImageFetcher/2.0 (https://lokizenith.com; contact: admin@lokizenith.com)';
const MAX_ITEMS = 4;

type Img = { url: string; thumb: string; w: number; h: number };
const findCache = new Map<string, { at: number; p: Promise<Img | null> }>();
const planCache = new Map<string, { at: number; items: any[] }>();
const hits = new Map<string, number[]>();

function rateOk(ip: string, limit: number): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  if (arr.length >= limit) { hits.set(ip, arr); return false; }
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}

// At most 3 Wikimedia/Commons lookups at a time, with one retry on 429/503.
let wikiActive = 0;
const wikiWait: Array<() => void> = [];
async function wikiSlot(): Promise<void> {
  if (wikiActive >= 3) await new Promise<void>((r) => wikiWait.push(r));
  wikiActive++;
}
function wikiRelease() {
  wikiActive--;
  const n = wikiWait.shift();
  if (n) n();
}

async function fjson(url: string, ms: number): Promise<any | null> {
  await wikiSlot();
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), ms);
      try {
        const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: ctl.signal });
        if (r.ok) return await r.json();
        if ((r.status === 429 || r.status === 503) && attempt === 0) {
          await new Promise((res) => setTimeout(res, 400 + Math.random() * 400));
          continue;
        }
        return null;
      } catch {
        return null;
      } finally {
        clearTimeout(t);
      }
    }
    return null;
  } finally {
    wikiRelease();
  }
}

const BAD_FILE = /(\.svg|\.gif|\.tiff?|\.webm|\.ogv|\.pdf)(\?|$)|(^|[\/_\-\s])(flag|map|logo|icon|symbol|emblem|coat[_ ]of[_ ]arms|diagram|chart|signature|autograph|seal|wordmark|locator|location|blank)([\/_\-\s.]|$)/i;

function pickFromPages(pages: any[], strict: boolean): Img | null {
  const list = pages.slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  for (const pg of list) {
    if (pg.pageprops && 'disambiguation' in pg.pageprops) continue;
    const th = pg.thumbnail;
    if (!th?.source) continue;
    const orig = String(pg.original?.source || th.source);
    if (BAD_FILE.test(decodeURIComponent(orig)) || BAD_FILE.test(decodeURIComponent(th.source))) continue;
    const w = Number(th.width) || 0, h = Number(th.height) || 0;
    if (w < 320 || h < 200) continue;
    if (strict && w / h > 3.2) continue;
    return { url: th.source, thumb: th.source, w, h };
  }
  return null;
}

async function wikiLookup(q: string, lang: string): Promise<Img | null> {
  const host = `https://${lang}.wikipedia.org/w/api.php`;
  const common = 'prop=pageimages|pageprops&piprop=thumbnail|original&pithumbsize=900&format=json&redirects=1&origin=*';
  const qe = encodeURIComponent(q);
  const exact = await fjson(`${host}?action=query&titles=${qe}&${common}`, 2500);
  const ex = exact?.query?.pages ? Object.values(exact.query.pages) as any[] : [];
  const e1 = pickFromPages(ex.filter((p) => !p.missing), true);
  if (e1) return e1;
  const search = await fjson(`${host}?action=query&generator=search&gsrsearch=${qe}&gsrlimit=4&${common}`, 2500);
  const sp = search?.query?.pages ? Object.values(search.query.pages) as any[] : [];
  return pickFromPages(sp, true);
}

async function commonsLookup(q: string): Promise<Img | null> {
  const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&gsrlimit=6&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=900&format=json&origin=*`;
  const j = await fjson(u, 3000);
  const pages = j?.query?.pages ? (Object.values(j.query.pages) as any[]).sort((a, b) => (a.index || 0) - (b.index || 0)) : [];
  for (const pg of pages) {
    const ii = pg.imageinfo?.[0];
    if (!ii || !/^image\/(jpeg|png|webp)$/.test(ii.mime || '')) continue;
    if (BAD_FILE.test(String(pg.title || ''))) continue;
    if ((ii.width || 0) < 600 || (ii.height || 0) < 380) continue;
    const thumb = ii.thumburl || ii.url;
    return { url: thumb, thumb, w: ii.thumbwidth || 900, h: ii.thumbheight || 600 };
  }
  return null;
}

export function findInlineImage(q: string, lang = 'en'): Promise<Img | null> {
  const key = `${lang}|${q.toLowerCase()}`;
  const c = findCache.get(key);
  if (c && Date.now() - c.at < 6 * 3600_000) return c.p;
  const p = (async () => {
    const hl = lang === 'he' || lang === 'ar' ? lang : 'en';
    let img = await wikiLookup(q, 'en');
    if (!img && hl !== 'en') img = await wikiLookup(q, hl);
    if (!img) img = await commonsLookup(q);
    return img;
  })().catch(() => null);
  findCache.set(key, { at: Date.now(), p });
  if (findCache.size > 2000) findCache.clear();
  p.then((v) => { if (!v) setTimeout(() => findCache.delete(key), 120_000); });
  return p;
}

const SYS = `You pick photos to place inside an AI chat answer. You get the user's question and the answer's numbered paragraphs.
Choose AT MOST 4 paragraphs where a real photograph of one specific, named thing would genuinely help the reader understand: a place, city, landmark, building, natural site, animal or plant species, a named product or device, a vehicle, a food or dish, an artwork, an instrument, or a famous public figure the answer is about.
Strict rules:
- Return [] for code, programming, math, science formulas, data/tables, definitions of abstract ideas, advice, opinions, greetings or small talk, translations, writing tasks, health or legal topics, or anything where a photo adds nothing. When unsure return [].
- One image per paragraph, never two images of the same subject, prefer paragraphs spread through the answer. For a short answer about one subject use one image.
- "q" must be the exact English Wikipedia article title of the subject (e.g. "Eiffel Tower", "Snow leopard", "iPhone 15", "Margherita pizza"). Never add words like photo, picture or image. Generic things (a tree, a car, a city street) are not allowed.
- "p" is the paragraph number the image should sit next to (the paragraph that discusses that subject).
- "m" is the subject's name exactly as written in that paragraph (same language and spelling as the answer).
- "alt" is a 2-6 word neutral description in the answer's language.
Reply with ONLY a JSON array like [{"p":2,"q":"Eiffel Tower","m":"Eiffel Tower","alt":"..."}].`;

function parsePlan(text: string, keys: string[], texts: string[]): any[] {
  const maxP = keys.length - 1;
  const m = String(text || '').match(/\[[\s\S]*\]/);
  if (!m) return [];
  try {
    const arr = JSON.parse(m[0]);
    if (!Array.isArray(arr)) return [];
    const seenQ = new Set<string>(), seenP = new Set<number>();
    const out: any[] = [];
    for (const it of arr) {
      const p = Number(it?.p), q = String(it?.q || '').replace(/\s+/g, ' ').trim().slice(0, 90);
      if (!Number.isInteger(p) || p < 0 || p > maxP || !q || q.length < 2) continue;
      // the paragraph must really talk about the subject; otherwise re-anchor to the paragraph that does (LLMs miscount)
      const words = q.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4);
      const mm = String(it?.m || '').trim().toLowerCase().slice(0, 90);
      const mentions = (t: string) => { const l = t.toLowerCase(); return l.includes(q.toLowerCase()) || (mm.length >= 2 && l.includes(mm)) || (words.length > 0 && words.some((w) => l.includes(w.replace(/s$/, '')))); };
      let pp = p;
      if (!mentions(texts[pp] || '')) {
        const pos = (t: string) => { const l = t.toLowerCase(); const a = l.indexOf(q.toLowerCase()); if (a >= 0) return a; const b = mm.length >= 2 ? l.indexOf(mm) : -1; if (b >= 0) return b; const w = words.map((x) => l.indexOf(x.replace(/s$/, ''))).filter((x) => x >= 0); return w.length ? Math.min(...w) : -1; };
        let best = -1, bp = 1e9;
        texts.forEach((t, k) => { const a = pos(t); if (a >= 0 && a < bp - 20) { bp = a; best = k; } }); // earliest mention wins; later paragraphs must be clearly earlier-in-text to beat it
        if (best < 0) continue; pp = best;
      }
      if (/\b(photo|picture|image)\b/i.test(q) || seenQ.has(q.toLowerCase()) || seenP.has(pp)) continue;
      seenQ.add(q.toLowerCase()); seenP.add(pp);
      out.push({ p: keys[pp], q, alt: String(it?.alt || q).slice(0, 80) });
      if (out.length >= MAX_ITEMS) break;
    }
    return out;
  } catch { return []; }
}

// Serialize plan LLM calls (max 3). Starting every request on the Gemini-first
// chain used to abort at 9.5s — before the chain's 12s first-token failover —
// and an abort does not put the provider on cooldown, so concurrent (and then
// later) plans all came back as []. Fast providers first, plus a queue, a retry
// and not caching empty results, avoids that stampede.
let planActive = 0;
const planWait: Array<() => void> = [];
async function withPlanSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (planActive >= 3) await new Promise<void>((r) => planWait.push(r));
  planActive++;
  try { return await fn(); } finally {
    planActive--;
    const n = planWait.shift();
    if (n) n();
  }
}
const planInflight = new Map<string, Promise<any[]>>();

async function runPlanModel(prompt: string): Promise<{ text: string; provider?: string; model?: string; ok: boolean; ms: number }> {
  const t0 = Date.now();
  const call = async (extra: Record<string, unknown>) => {
    let acc = '';
    const r = await streamKeyedAiChain({
      messages: [{ role: 'user', content: prompt }],
      systemInstruction: SYS,
      maxTokens: 500,
      temperature: 0.1,
      purpose: 'fast',
      chainName: 'inline-images',
      totalTimeoutMs: 20_000,
      firstTokenTimeoutMs: 4000,
      onDelta: (d: string) => { acc += d; },
      ...extra,
    } as any).catch(() => null);
    const text = String((r && (r as any).text) || acc || '').trim();
    return { text, provider: r && (r as any).providerId, model: r && (r as any).model, ok: !!(r && (r as any).ok && text), raw: r };
  };
  // Fast hosts first (this is a tiny JSON classify). Gemini is tried only if they all fail,
  // because a hanging Gemini + a 9.5s abort used to kill every concurrent plan.
  let r = await call({ onlyProviders: ['groq', 'nvidia', 'cerebras'] });
  if (!r.text) r = await call({});
  const out = { text: r.text, provider: r.provider, model: r.model, ok: !!r.text, ms: Date.now() - t0 };
  if (!out.ok || process.env.LZ_IMG_DEBUG) {
    console.log('[inline-images]', JSON.stringify({ ok: out.ok, ms: out.ms, p: out.provider, m: out.model, acc: out.text.slice(0, 120) }));
  }
  return out;
}

export function registerInlineImages(app: express.Express) {
  registerQuickImages(app); // BUI-37
  app.post('/api/inline-images/plan', async (req, res) => {
    try {
      const ip = String(req.ip || req.headers['x-forwarded-for'] || 'x');
      if (!rateOk(ip, 24)) return res.json({ items: [] });
      const question = String(req.body?.question || '').slice(0, 500);
      const paras = (Array.isArray(req.body?.paras) ? req.body.paras : []).slice(0, 40)
        .map((x: any) => ({ i: String(x?.i ?? '').slice(0, 12), t: String(x?.t || '').replace(/\s+/g, ' ').trim().slice(0, 260) }))
        .filter((x: any) => /^\d+(\.\d+)?$/.test(x.i) && x.t.length > 25);
      if (!paras.length) return res.json({ items: [] });
      const key = question.slice(0, 120) + '|' + paras.map((p: any) => p.t.slice(0, 40)).join('|');
      const hit = planCache.get(key);
      if (hit && Date.now() - hit.at < 3600_000) return res.json({ items: hit.items });
      const pending = planInflight.get(key);
      if (pending) return res.json({ items: await pending });
      const keys: string[] = paras.map((p: any) => p.i);
      const prompt = `Question: ${question}\n\nAnswer paragraphs:\n${paras.map((p: any, k: number) => `[${k}] ${p.t}`).join('\n')}`;
      const work = (async () => {
        const run = () => withPlanSlot(() => runPlanModel(prompt));
        let result = await run();
        // Retry only a fast miss — a long failover already walked the chain.
        if (!result.text && result.ms < 6000) result = await run();
        const items = result.text ? parsePlan(result.text, keys, paras.map((x: any) => x.t)) : [];
        const lang = /[\u0590-\u05FF]/.test(question) ? 'he' : 'en';
        items.forEach((it) => { void findInlineImage(it.q, lang); });
        // Never cache an empty plan for long — a failed burst used to poison later answers.
        if (items.length) planCache.set(key, { at: Date.now(), items });
        if (planCache.size > 500) planCache.clear();
        return items;
      })();
      planInflight.set(key, work);
      try { res.json({ items: await work }); }
      finally { planInflight.delete(key); }
    } catch { res.json({ items: [] }); }
  });

  app.get('/api/inline-images/find', async (req, res) => {
    try {
      const ip = String(req.ip || req.headers['x-forwarded-for'] || 'x');
      if (!rateOk('f' + ip, 90)) return res.json({ image: null });
      const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 90);
      if (!q) return res.json({ image: null });
      const image = await Promise.race([findInlineImage(q, String(req.query.lang || 'en')), new Promise<null>((r) => setTimeout(() => r(null), 5000))]);
      res.setHeader('Cache-Control', image ? 'public, max-age=3600' : 'no-store');
      res.json({ image });
    } catch { res.json({ image: null }); }
  });
}

/* ===================== BUI-37 (2026-11-27): instant, high-resolution, multi-source picks =====================
 *  GET /api/inline-images/quick?q=<user question>&lang=   -> {subject, images:[...], ms}
 *  GET /api/inline-images/name?n=<heading or list name>&lang=&ctx=<subject>   -> {image|null, ms}
 *  No LLM: the subject comes from the question itself, so the pick starts the moment the user hits Send and
 *  is answered within QUICK_DEADLINE_MS (anything slower keeps running and is cached for the next request).
 *  Sources: Wikipedia lead image (en + he), Wikimedia Commons search, Openverse (Flickr and other CC
 *  collections across the web). Only files >= 1000px wide are used; the inline copy is ~1280px, the zoom copy ~1920px. */
const QUICK_DEADLINE_MS = 1200; // BUI-44: 450ms often returned empty + late, and the client never retried
type QImg = { url: string; full: string; w: number; h: number; src: string; alt: string; key: string };
const quickCache = new Map<string, { at: number; p: Promise<any>; st?: any }>();

async function fq(url: string, ms = 2500): Promise<any | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: ctl.signal });
    return r.ok ? await r.json() : null;
  } catch { return null; } finally { clearTimeout(t); }
}

const NSFW = /\b(nude|nudity|naked|nsfw|sex|sexy|erotic|porn|upskirt|topless|lingerie|bikini|boobs?|breasts?|fetish|bdsm|gore|corpse|dead body)\b/i;
const NOT_VISUAL_SUBJECT = /(\bcode\b|coding|program|function|bug|error|exception|compile|regex|\bsql\b|python|javascript|typescript|\bhtml\b|\bcss\b|react|algorithm|equation|integral|derivative|calculat|proof|theorem|\bmath|formula|translate|summar|rewrite|essay|email|poem|letter|recipe for success|advice|tips?\b|meaning of life|difference between|קוד|תכנ|פונקצי|שגיא|תרגם|סכם|חשב|משווא|נוסח|מכתב|שיר |עצה|טיפים)/i;
const GENERIC_NAME = /^(introduction|intro|overview|summary|conclusion|history|background|facts?|fun facts|key facts|features?|details|tips?|notes?|benefits|pros|cons|advantages|disadvantages|examples?|steps?|step \d+|why|how|what|when|where|who|faq|sources|references|final thoughts|bottom line|in short|tl;?dr|מבוא|סיכום|היסטוריה|רקע|עובדות|יתרונות|חסרונות|דוגמאות|שלבים|טיפים|מסקנה|לסיכום|הערות|מקורות)$/i;
const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'on', 'for', 'to', 'is', 'are', 'was', 'about', 'me', 'tell', 'what', 'who', 'where', 'some', 'with', 'its', 'his', 'her', 'their']);

function cleanSubject(s: string): string {
  return String(s || '')
    .replace(/[?!.\u061F]+$/g, '')
    .replace(/\s+(in (great )?detail|in depth|briefly|please|for me|for kids|in hebrew|in english|בבקשה|בפירוט|בהרחבה|בקצרה)\s*$/i, '')
    .replace(/^(the|a|an)\s+/i, '')
    .replace(/["'“”«»]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The thing the question is about, or null when a photo would not help (how-to, advice, code, math...). */
export function subjectOf(question: string): string | null {
  const q = String(question || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!q || q.length < 3 || NOT_VISUAL_SUBJECT.test(q)) return null;
  const he = /[\u0590-\u05FF]/.test(q);
  let m: RegExpMatchArray | null = null;
  if (he) {
    m = q.match(/^(?:תוכל(?:י)?\s+)?(?:ספר|תספר|תספרי|ספרי|תסביר|הסבר|תתאר|תאר)\s+(?:לי\s+)?(?:הכל\s+)?(?:על|את)\s+(.+)$/)
      || q.match(/^(?:מהו|מהי|מיהו|מיהי|מה זה|מה זו|מי זה|מי זו|מי היה|מי הייתה|מי הוא|מי היא|מה הם|מה הן|איפה נמצא|איפה נמצאת|היכן נמצא|היכן נמצאת)\s+(.+)$/)
      || q.match(/^(?:היסטוריה של|ההיסטוריה של|עובדות על|מידע על|כל המידע על|סקירה על)\s+(.+)$/);
    if (!m && q.split(' ').length <= 4 && !/^(איך|למה|מדוע|האם|כמה|מתי|תכתוב|כתוב|תעשה|צור|תן|שלום|היי|תודה)/.test(q)) m = ['', q] as any;
  } else {
    m = q.match(/^(?:hey\s+|hi\s+)?(?:please\s+)?(?:can you\s+|could you\s+)?(?:tell me (?:all |everything |more )?(?:about|of)|what (?:is|are|was|were)|who (?:is|was|are|were)|where (?:is|are)|describe|explain|show me|info(?:rmation)? (?:about|on)|(?:some |interesting |fun )?facts about|(?:the )?history of|give me (?:some )?(?:info|information|facts|an overview|a summary) (?:about|on|of)|(?:an )?overview of|i want to (?:know|learn) about|learn about)\s+(.+)$/i);
    if (!m && q.split(' ').length <= 4 && !/^(how|why|should|can|could|would|do|does|did|is|are|will|write|make|create|build|fix|help|give|list|hi|hello|hey|thanks|thank)\b/i.test(q)) m = ['', q] as any;
  }
  if (!m) return null;
  const s = cleanSubject(m[1]);
  if (s.length < 2 || s.split(' ').length > 7 || NOT_VISUAL_SUBJECT.test(s)) return null;
  if (!he && /^(it|this|that|you|your|yourself|life|love|time|me|a good|the best way)\b/i.test(s)) return null;
  return s;
}

const tokens = (s: string) => String(s || '').toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !STOP.has(w));
function titleMatches(subject: string, title: string): boolean {
  const st = tokens(subject), tt = tokens(title);
  if (!st.length || !tt.length) return false;
  const hit = st.filter((w) => tt.some((x) => x.startsWith(w.replace(/s$/, '')) || w.startsWith(x.replace(/s$/, '')))).length;
  return hit / st.length >= 0.5 && hit / tt.length >= 0.34;
}

// Wikimedia serves standard thumb buckets (…/960px-, 1280px-, 1920px-); swapping the width is safe for files wider than it.
function wmThumb(u: string, w: number, origW: number): string {
  if (!/\/thumb\//.test(u)) return u;
  if (origW && origW <= w) return u;
  return u.replace(/\/(\d+)px-([^/?]+)(\?.*)?$/, (_a, _n, f) => `/${w}px-${f}`);
}

function wikiPageImg(pg: any, subject: string, strictTitle: boolean): QImg | null {
  if (!pg || pg.missing !== undefined || (pg.pageprops && 'disambiguation' in pg.pageprops)) return null;
  const o = pg.original, th = pg.thumbnail;
  if (!o?.source || !th?.source) return null;
  const name = decodeURIComponent(String(o.source));
  if (BAD_FILE.test(name) || NSFW.test(name)) return null;
  const ow = Number(o.width) || 0, oh = Number(o.height) || 0;
  if (ow < 1000 || oh < 560 || ow / oh > 2.6 || oh / ow > 1.9) return null;
  if (strictTitle && !titleMatches(subject, String(pg.title || ''))) return null;
  const clean = (u: string) => u.replace(/\?utm_[^#]*$/, '');
  const thumb = clean(String(th.source));
  const r = oh / ow;
  const w = Math.min(1280, ow);
  return { url: wmThumb(thumb, 1280, ow), full: wmThumb(thumb, 1920, ow), w, h: Math.round(w * r), src: 'wikipedia', alt: String(pg.title || subject), key: name.split('/').pop()!.toLowerCase() };
}

async function wikiBest(subject: string, lang: 'en' | 'he', strictTitle: boolean): Promise<{ img: QImg | null; title: string; enTitle: string }> {
  const common = 'prop=pageimages|pageprops|langlinks&lllang=en&piprop=thumbnail|original&pithumbsize=1280&format=json&redirects=1&origin=*';
  const host = `https://${lang}.wikipedia.org/w/api.php`;
  const j = await fq(`${host}?action=query&generator=search&gsrsearch=${encodeURIComponent(subject)}&gsrlimit=3&${common}`);
  const pages = j?.query?.pages ? (Object.values(j.query.pages) as any[]).sort((a, b) => (a.index || 0) - (b.index || 0)) : [];
  for (const pg of pages.slice(0, strictTitle ? 3 : 1)) {
    if (!titleMatches(subject, String(pg.title || '')) && lang === 'en') continue;
    if (pg.pageprops && 'disambiguation' in pg.pageprops) continue;
    const enTitle = lang === 'en' ? String(pg.title) : String(pg.langlinks?.[0]?.['*'] || '');
    return { img: wikiPageImg(pg, subject, false), title: String(pg.title), enTitle };
  }
  return { img: null, title: '', enTitle: '' };
}

async function commonsMany(q: string, n: number): Promise<QImg[]> {
  const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&gsrlimit=8&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1280&format=json&origin=*`;
  const j = await fq(u);
  const pages = j?.query?.pages ? (Object.values(j.query.pages) as any[]).sort((a, b) => (a.index || 0) - (b.index || 0)) : [];
  const out: QImg[] = [];
  for (const pg of pages) {
    const ii = pg.imageinfo?.[0];
    const title = String(pg.title || '');
    if (!ii || !/^image\/(jpeg|png|webp)$/.test(ii.mime || '') || BAD_FILE.test(title) || NSFW.test(title)) continue;
    const ow = ii.width || 0, oh = ii.height || 0;
    if (ow < 1200 || oh < 700 || ow / oh > 2.4 || oh / ow > 1.6) continue;
    if (!titleMatches(q, title.replace(/^File:/, '').replace(/\.\w+$/, ''))) continue;
    const thumb = String(ii.thumburl || ii.url).replace(/\?utm_[^#]*$/, '');
    out.push({ url: thumb, full: wmThumb(thumb, 1920, ow), w: ii.thumbwidth || 1280, h: ii.thumbheight || Math.round(1280 * oh / ow), src: 'commons', alt: q, key: title.replace(/^File:/, '').replace(/ /g, '_').toLowerCase() });
    if (out.length >= n) break;
  }
  return out;
}

async function openverseMany(q: string, n: number): Promise<QImg[]> {
  const u = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=12&mature=false&category=photograph&size=large&extension=jpg,png`;
  const j = await fq(u, 3000);
  const out: QImg[] = [];
  for (const r of (j?.results || []) as any[]) {
    const title = String(r.title || '');
    const tags = (r.tags || []).map((t: any) => String(t?.name || '')).join(' ');
    if (r.mature || NSFW.test(title + ' ' + tags) || BAD_FILE.test(title)) continue;
    const w = Number(r.width) || 0, h = Number(r.height) || 0;
    if (w && h && (w < 1000 || h < 560 || w / h > 2.4 || h / w > 1.6)) continue;
    if (!titleMatches(q, title) && !titleMatches(q, tags.slice(0, 200))) continue;
    if (!/^https:\/\//.test(String(r.url || ''))) continue;
    const url = String(r.url);
    out.push({ url, full: url, w: w || 1280, h: h || 853, src: r.source || r.provider || 'openverse', alt: title.slice(0, 80) || q, key: url.split('/').pop()!.toLowerCase() });
    if (out.length >= n) break;
  }
  return out;
}

type QState = { subject: string; images: QImg[] };
function merge(st: QState, lead: QImg | null, cm: QImg[], ov: QImg[]) {
  const seen = new Set<string>();
  const out: QImg[] = [];
  const add = (x: QImg | null | undefined) => { if (x && !seen.has(x.key) && !seen.has(x.url)) { seen.add(x.key); seen.add(x.url); out.push({ ...x, alt: lead?.alt || x.alt }); } };
  add(lead);
  // variety: the second photo comes from the open web (Openverse) when it has one, else from Commons
  add(ov[0] || cm[0]);
  add(cm[0]); add(ov[1]); add(cm[1]);
  st.images = out.slice(0, 3);
}

/** Fills st.images progressively (lead photo first), so a deadline can return whatever is ready. */
async function quickCompute(subject: string, he: boolean, st: QState): Promise<QState> {
  let lead: QImg | null = null, enTitle = '', cm: QImg[] = [], ov: QImg[] = [];
  const ovEarly = he ? null : openverseMany(subject, 2).then((x) => { ov = x; merge(st, lead, cm, ov); return x; });
  if (he) {
    // Hebrew questions: the Hebrew article (its own photo) and its English title for the other sources.
    const h = await wikiBest(subject, 'he', false);
    lead = h.img; enTitle = h.enTitle;
    merge(st, lead, cm, ov);
    if (enTitle && !lead) { lead = (await wikiBest(enTitle, 'en', true)).img; merge(st, lead, cm, ov); }
  } else {
    let e = await wikiBest(subject, 'en', true);
    // "Kyoto and its famous temples" -> "Kyoto"
    const short = subject.split(/\s+(?:and|with|including|in|during|from|for|vs\.?|versus|or|today|now)\s+|,\s*/i)[0].trim();
    if (!e.title && short && short !== subject && short.length >= 3) e = await wikiBest(short, 'en', true);
    lead = e.img; enTitle = e.title;
    merge(st, lead, cm, ov);
  }
  if (!enTitle) { await ovEarly; return st; }
  st.subject = enTitle;
  await Promise.all([
    commonsMany(enTitle, 2).then((x) => { cm = x; merge(st, lead, cm, ov); }),
    (ovEarly ? ovEarly.then((x) => x.length || enTitle.toLowerCase() === subject.toLowerCase() ? x : openverseMany(enTitle, 2)) : openverseMany(enTitle, 2))
      .then((x) => { ov = x; merge(st, lead, cm, ov); }),
  ]);
  return st;
}

function cached(key: string, ttl: number, fn: () => Promise<any>, st?: any): Promise<any> {
  const c = quickCache.get(key);
  if (c && Date.now() - c.at < ttl) return c.p;
  const p = fn().catch(() => null);
  quickCache.set(key, { at: Date.now(), p, st });
  if (quickCache.size > 3000) quickCache.clear();
  p.then((v) => { if (!v || (Array.isArray(v.images) && !v.images.length && !v.image)) setTimeout(() => quickCache.delete(key), 10 * 60_000); });
  return p;
}
const deadline = <T>(p: Promise<T>, ms: number, fb: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fb), ms))]);

/** Resolves with the full pick, or (via quickImagesBy) with whatever is ready by a deadline. */
export function quickImages(question: string, lang: string, deadlineMs = 0): Promise<{ subject: string | null; images: QImg[]; late?: boolean }> {
  const subject = subjectOf(question);
  if (!subject) return Promise.resolve({ subject: null, images: [] });
  const he = lang === 'he' || /[\u0590-\u05FF]/.test(subject);
  const key = `q|${he ? 'he' : 'en'}|${subject.toLowerCase()}`;
  let st: QState = { subject, images: [] };
  const hit = quickCache.get(key);
  if (hit && hit.st && Date.now() - hit.at < 12 * 3600_000) st = hit.st;
  const p = cached(key, 12 * 3600_000, () => quickCompute(subject, he, st), st).then((v) => v || st);
  if (!deadlineMs) return p;
  const live = (quickCache.get(key)?.st as QState) || st;
  return Promise.race([p, new Promise<any>((r) => setTimeout(() => r({ subject: live.subject, images: live.images.slice(), late: true }), deadlineMs))]);
}

export function nameImage(name: string, lang: string, ctxSubject: string): Promise<QImg | null> {
  const n = cleanSubject(String(name || '').replace(/^\s*\d+[.)]\s*/, '').replace(/[*_`#:]+/g, ' ').split(/\s[–—-]\s|:\s/)[0]).slice(0, 80);
  if (n.length < 3 || n.split(' ').length > 6 || GENERIC_NAME.test(n) || NOT_VISUAL_SUBJECT.test(n)) return Promise.resolve(null);
  const he = lang === 'he' || /[\u0590-\u05FF]/.test(n);
  return cached(`n|${he ? 'he' : 'en'}|${n.toLowerCase()}|${String(ctxSubject || '').toLowerCase().slice(0, 40)}`, 12 * 3600_000, async () => {
    // exact article title first (no fuzzy guesses for list items), then title + the question's subject
    const common = 'prop=pageimages|pageprops&piprop=thumbnail|original&pithumbsize=1280&format=json&redirects=1&origin=*';
    const host = `https://${he ? 'he' : 'en'}.wikipedia.org/w/api.php`;
    const ex = await fq(`${host}?action=query&titles=${encodeURIComponent(n)}&${common}`);
    for (const pg of (ex?.query?.pages ? Object.values(ex.query.pages) : []) as any[]) {
      const img = wikiPageImg(pg, n, !he);
      if (img) return { image: img };
    }
    if (ctxSubject) {
      const s = await fq(`${host}?action=query&generator=search&gsrsearch=${encodeURIComponent(n + ' ' + ctxSubject)}&gsrlimit=2&${common}`);
      for (const pg of (s?.query?.pages ? (Object.values(s.query.pages) as any[]).sort((a, b) => (a.index || 0) - (b.index || 0)) : [])) {
        const img = he ? null : wikiPageImg(pg, n, true);
        if (img) return { image: img };
      }
    }
    return { image: null };
  }).then((v) => (v && v.image) || null);
}

export function registerQuickImages(app: express.Express) {
  app.get('/api/inline-images/quick', async (req, res) => {
    const t0 = Date.now();
    try {
      const ip = String(req.ip || req.headers['x-forwarded-for'] || 'x');
      if (!rateOk('q' + ip, 60)) return res.json({ subject: null, images: [], ms: 0 });
      const q = String(req.query.q || '').slice(0, 300);
      const lang = String(req.query.lang || (/[\u0590-\u05FF]/.test(q) ? 'he' : 'en'));
      const r = await quickImages(q, lang, QUICK_DEADLINE_MS);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ subject: r.subject, images: r.images, ms: Date.now() - t0, late: !!(r as any).late });
    } catch { res.json({ subject: null, images: [], ms: Date.now() - t0 }); }
  });
  app.get('/api/inline-images/name', async (req, res) => {
    const t0 = Date.now();
    try {
      const ip = String(req.ip || req.headers['x-forwarded-for'] || 'x');
      if (!rateOk('n' + ip, 120)) return res.json({ image: null, ms: 0 });
      const n = String(req.query.n || '').slice(0, 120);
      // BUI-50: a photo verified to be about this item (its name must appear in the photo's title/page/file), else none.
      let image: any = null;
      const nm = n.replace(/^\s*\d+[.)]\s*/, '').replace(/[*_`#]+/g, ' ').trim().slice(0, 100);
      if (nm.length >= 2 && !NOT_VISUAL_SUBJECT.test(nm) && !GENERIC_NAME.test(nm)) {
        const ctxS = String(req.query.ctx || '').slice(0, 60);
        const b = await relevantImage(nm, ctxS, 2800).catch(() => null);
        if (b) image = { url: b.url, full: b.full, w: b.w, h: b.h, src: b.src, alt: nm.split(/,|\s[–—-]\s/)[0].trim().slice(0, 80), key: 'b:' + b.full.slice(0, 120) };
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ image, ms: Date.now() - t0 });
    } catch { res.json({ image: null, ms: Date.now() - t0 }); }
  });
}
