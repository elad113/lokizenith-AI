/**
 * BUI-50 — smarter chat understanding:
 *  - POST /api/ai/intent      : fast LLM classifier for ambiguous requests (create an image vs find real photos vs
 *                               web search vs play a game vs plain chat). The client decides clear cases with rules
 *                               and only asks here when a message is ambiguous (~0.4-0.9s, capped).
 *  - GET  /api/images/find    : real photos from the web for "find me a picture of …" (up to 7), Bing Images first
 *                               (strict safe search), Wikimedia as the fallback.
 *  - planSearch()             : turns a follow-up into a standalone question using the conversation and plans 2-3
 *                               search queries (exact-name queries for people/places, an English variant for Hebrew).
 * No provider or model names ever reach the client.
 */
import type express from 'express';
import { streamChatFastLane } from './aiKeyChain.ts';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** One short, fast LLM call on the chat fast lane. Returns '' on timeout. */
export async function quickLlm(system: string, user: string, o: { maxTokens?: number; timeoutMs?: number } = {}): Promise<string> {
  const timeoutMs = o.timeoutMs || 1500;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let text = '';
  try {
    const r: any = await streamChatFastLane({
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      maxTokens: o.maxTokens || 200,
      temperature: 0,
      onDelta: (d: string) => { text += d; },
      signal: ctl.signal,
      firstTokenTimeoutMs: Math.min(1000, timeoutMs),
      totalTimeoutMs: timeoutMs,
      hedgeAfterMs: 280,
      idleTimeoutMs: 800,
      minCharsPerSec: 0,
      autoContinueRounds: 0,
      overallBudgetMs: timeoutMs,
      chainName: 'bui50-quick',
      userText: user.slice(0, 400),
    } as any);
    if (r?.text && String(r.text).length > text.length) text = String(r.text);
  } catch {} finally { clearTimeout(timer); }
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

export function parseJsonLoose(t: string): any {
  const s = String(t || '').replace(/^```(?:json)?|```$/gm, '').trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

type Hist = Array<{ role: string; content: string }>;
const histText = (h: Hist, n = 6, each = 400) =>
  (Array.isArray(h) ? h : []).filter((m) => m && (m.role === 'user' || m.role === 'assistant')).slice(-n)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.content || '').replace(/\s+/g, ' ').slice(0, each)}`).join('\n');

// ------------------------------------------------------------------ intent
const INTENT_SYS = `You route messages in an AI chat app. Read the user's LATEST message (use the conversation only to resolve references) and reply with JSON only:
{"intent":"image_generate|image_search|web_search|game|chat","query":"...","count":0}
- image_generate: the user wants a NEW picture made by AI: create / generate / draw / design / imagine an image, logo, art, wallpaper. Example: "create an image of a cat playing on a phone", "תיצור תמונה של חתול משחק בטלפון" (the words game/play/משחק inside the picture description do NOT mean a game).
- image_search: the user wants REAL existing photos found online and attached: "find me a picture of the Eiffel Tower", "show me photos of red pandas", "תמצא לי תמונה של…", "how does X look", "send a photo of X".
- web_search: needs current/live facts from the internet, or asks to search / research / look up something or someone.
- game: wants to PLAY a game against the assistant now.
- chat: everything else.
query: for image_* the subject only (original language, no verbs); for web_search a standalone search query with context from the conversation; otherwise "".
count: number of images the user asked for (0 if not said).`;

export async function classifyIntentLlm(text: string, history: Hist = []): Promise<{ intent: string; query: string; count: number } | null> {
  const h = histText(history, 4, 240);
  const out = await quickLlm(INTENT_SYS, (h ? `Conversation so far:\n${h}\n\n` : '') + `LATEST MESSAGE: ${String(text).slice(0, 600)}`, { maxTokens: 120, timeoutMs: 1400 });
  const j = parseJsonLoose(out);
  if (!j || typeof j.intent !== 'string') return null;
  const ok = ['image_generate', 'image_search', 'web_search', 'game', 'chat'];
  const intent = ok.includes(j.intent) ? j.intent : 'chat';
  return { intent, query: String(j.query || '').slice(0, 200), count: Math.max(0, Math.min(7, Number(j.count) || 0)) };
}

// ------------------------------------------------------------------ search planning
export interface SearchPlan { standalone: string; queries: string[]; ms: number; via: string; person?: { he: string; en: string[]; org: string; orgEn: string } | null }
const FOLLOW_UP_RX = /^(and|also|what about|how about|why|when|where|who|how (much|many|old|long)|is (it|he|she|that)|does (it|he|she)|did (it|he|she)|tell me more|more (about|details)|continue|what else|ו?מה (עם|לגבי|עוד)|ו?למה|ו?מתי|ו?איפה|ו?כמה|ו?מי|ו?איך|ספר (לי )?עוד|תמשיך|עוד (פרטים|מידע)|והוא|והיא|וזה|האם (הוא|היא|זה))\b|\b(it|its|he|she|his|her|they|them|their|that|this|there)\b|(הוא|היא|שלו|שלה|שלהם|זה|זאת|שם)(\s|$|\?)/i;

export function looksLikeFollowUp(q: string, history: Hist): boolean {
  if (!Array.isArray(history) || !history.some((m) => m && m.role === 'user')) return false;
  const t = String(q || '').trim();
  return t.split(/\s+/).length <= 9 && FOLLOW_UP_RX.test(t);
}

const PLAN_SYS = `You plan web searches. Reply with JSON only: {"standalone":"...","queries":["...","...","..."],"person":null}
- standalone: the user's latest question rewritten so it is fully understandable WITHOUT the conversation (resolve "it/he/that/שלו/זה" from the conversation). Keep the user's language. If the latest message starts a new topic, use it as is.
- queries: 2-3 short, different web-search queries (max 9 words each) that together find the answer fast: the most direct query first; then a more specific one (exact names in "quotes", city/country, year, site type such as official site, news, LinkedIn, Wikipedia, reviews, forum when useful); if the question is not in English add one English query.
- For a person: use the exact full name in quotes plus the city/workplace/context given, and a second query with the name plus likely sources (news, LinkedIn, Facebook, company site).
- person: when the question is about a specific (possibly private, non-famous) person, set {"he":"full name exactly as written","en":["4-6 likely English spellings of the full name, most likely first, e.g. בנצל -> Benczel, Bentzel, Bencel, Benzel, Bentsel; first names too"],"org":"company/school/city mentioned or empty","orgEn":"its English name or empty"}; otherwise null. A prefix letter glued to a company (מראדוואר = from Radware) is not part of the name.`;

// BUI-50: more English spellings of a name from one spelling (Benczel -> Bentzel, Bentsel, Benzel, Bencel; Tavor -> Tabor).
export function spellingVariants(name: string): string[] {
  const n = String(name || '').trim();
  if (!/^[A-Za-z][A-Za-z .'-]+$/.test(n)) return [];
  const out = new Set<string>([n]);
  const swaps: Array<[RegExp, string[]]> = [[/(cz|tz|ts|tc)/i, ['cz', 'tz', 'ts', 'z', 'c']], [/(?<=[aeiou])z(?=[aeiou])/i, ['tz', 'cz', 'ts']], [/v/i, ['b']], [/(?<=[aeiou])b(?=[aeiou])/i, ['v']], [/ch/i, ['kh', 'h']], [/k(?=h?)/i, ['c']]];
  for (const [rx, alts] of swaps) for (const base of [...out]) {
    if (!rx.test(base)) continue;
    for (const a of alts) out.add(base.replace(rx, (m) => (m[0] === m[0].toUpperCase() ? a[0].toUpperCase() + a.slice(1) : a)));
    if (out.size > 10) break;
  }
  return [...out].slice(0, 8);
}

export async function planSearch(question: string, history: Hist = [], timeoutMs = 1300): Promise<SearchPlan> {
  const t0 = Date.now();
  const q = String(question || '').trim().slice(0, 400);
  const h = histText(history, 6, 350);
  const out = await quickLlm(PLAN_SYS, (h ? `Conversation so far:\n${h}\n\n` : '') + `LATEST QUESTION: ${q}\nTODAY: ${new Date().toISOString().slice(0, 10)}`, { maxTokens: 360, timeoutMs });
  const j = parseJsonLoose(out);
  if (j && (j.standalone || (Array.isArray(j.queries) && j.queries.length))) {
    const standalone = String(j.standalone || q).trim().slice(0, 400) || q;
    const queries = (Array.isArray(j.queries) ? j.queries : []).map((x: any) => String(x || '').trim()).filter((x: string) => x && x.length <= 160);
    let person: SearchPlan['person'] = null;
    const pj = j.person;
    if (pj && typeof pj === 'object' && (pj.he || (Array.isArray(pj.en) && pj.en.length))) {
      const he = String(pj.he || '').trim().slice(0, 80);
      const en = [...new Set([...(Array.isArray(pj.en) ? pj.en : []).map((x: any) => String(x || '').trim()).filter((x: string) => /^[A-Za-z][A-Za-z .'-]{2,60}$/.test(x)), ...((Array.isArray(pj.en) && pj.en[0]) ? spellingVariants(String(pj.en[0])) : [])])].slice(0, 7) as string[];
      person = { he, en, org: String(pj.org || '').trim().slice(0, 80), orgEn: String(pj.orgEn || '').trim().slice(0, 80) };
    }
    return { standalone, queries: [...new Set(queries)].slice(0, 3) as string[], ms: Date.now() - t0, via: 'llm', person };
  }
  // Fallback: a follow-up borrows the previous user question as context.
  let standalone = q;
  if (looksLikeFollowUp(q, history)) {
    const prev = [...history].reverse().find((m) => m && m.role === 'user' && String(m.content || '').trim() && String(m.content).trim() !== q);
    if (prev) standalone = `${String(prev.content).replace(/\s+/g, ' ').slice(0, 160)} — ${q}`;
  }
  return { standalone, queries: [], ms: Date.now() - t0, via: 'rules' };
}

// ------------------------------------------------------------------ real photos from the web
export interface FoundImage { url: string; thumb: string; full: string; title: string; page?: string; w?: number; h?: number; src: string }
const NSFW = /\b(nude|nudity|naked|nsfw|sex|sexy|erotic|porn|topless|lingerie|fetish|gore|corpse)\b/i;
const decodeEnt = (s: string) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

async function fetchText(url: string, ms: number): Promise<string> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*', 'Accept-Language': 'en-US,en;q=0.8,he;q=0.6' }, signal: ctl.signal });
    return r.ok ? await r.text() : '';
  } catch { return ''; } finally { clearTimeout(t); }
}

const imgCache = new Map<string, { at: number; v: FoundImage[] }>();
export async function bingImages(q: string, n = 6, ms = 2500): Promise<FoundImage[]> {
  const query = String(q || '').trim().slice(0, 140);
  if (!query || NSFW.test(query)) return [];
  const key = query.toLowerCase() + '|' + n;
  const c = imgCache.get(key);
  if (c && Date.now() - c.at < 30 * 60_000) return c.v;
  const he = /[\u0590-\u05FF]/.test(query);
  const html = await fetchText(`https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=0&count=${Math.max(10, n * 3)}&mmasync=1&adlt=strict${he ? '&setlang=he&cc=IL' : '&setlang=en'}`, ms);
  const out: FoundImage[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/\sm="([^"]+)"/g)) {
    let j: any = null;
    try { j = JSON.parse(decodeEnt(m[1])); } catch { continue; }
    const murl = String(j?.murl || '');
    const turl = String(j?.turl || '');
    if (!/^https:\/\//i.test(murl) || !/^https:\/\//i.test(turl)) continue;
    if (/\.(svg|gif)(\?|$)/i.test(murl)) continue;
    const title = decodeEnt(String(j?.t || j?.desc || '')).replace(/[\uE000-\uF8FF]/g, '').trim().slice(0, 120);
    if (NSFW.test(title) || NSFW.test(murl)) continue;
    // watermarked stock previews look bad in answers
    if (/(^|\.)(alamy|shutterstock|dreamstime|gettyimages|istockphoto|depositphotos|123rf|bigstockphoto|vectorstock|stock\.adobe|agefotostock|pond5)\./i.test(murl.replace(/^https:\/\//i, '').split('/')[0])) continue;
    const dom = (() => { try { return new URL(murl).hostname; } catch { return ''; } })();
    const dk = (j?.md5 || murl) + '';
    if (seen.has(dk)) continue;
    seen.add(dk);
    // Bing's own CDN thumbnail always loads (no hotlink blocks); ask for a sharp 800px rendition.
    const thumb = turl.replace(/&w=\d+|&h=\d+/g, '') + '&w=900&h=600&c=7&rs=1&qlt=90';
    out.push({ url: thumb, thumb, full: murl, title, page: String(j?.purl || ''), w: 900, h: 600, src: dom || 'web' });
    if (out.length >= n) break;
  }
  imgCache.set(key, { at: Date.now(), v: out });
  if (imgCache.size > 400) imgCache.delete(imgCache.keys().next().value as string);
  return out;
}

async function wikimediaImages(q: string, n: number, ms = 2500): Promise<FoundImage[]> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&gsrlimit=${n * 2}&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=900&format=json`;
    const r = await fetch(u, { headers: { 'User-Agent': 'LokizenithImageFinder/1.0 (https://lokizenith.com)' }, signal: ctl.signal });
    const j: any = r.ok ? await r.json() : null;
    const pages = Object.values(j?.query?.pages || {}) as any[];
    return pages.sort((a, b) => (a.index || 0) - (b.index || 0)).map((p) => {
      const ii = p?.imageinfo?.[0] || {};
      if (!/image\/(jpeg|png|webp)/.test(String(ii.mime || ''))) return null;
      return { url: ii.thumburl || ii.url, thumb: ii.thumburl || ii.url, full: ii.url, title: String(p.title || '').replace(/^File:|\.\w+$/g, ''), w: ii.thumbwidth, h: ii.thumbheight, src: 'wikimedia' } as FoundImage;
    }).filter(Boolean).slice(0, n) as FoundImage[];
  } catch { return []; } finally { clearTimeout(t); }
}

export async function findImages(q: string, n = 4): Promise<FoundImage[]> {
  const want = Math.max(1, Math.min(7, n));
  const b = await bingImages(q, want);
  if (b.length >= want) return b;
  const w = await wikimediaImages(q, want - b.length);
  return [...b, ...w].slice(0, want);
}

/** Pull the subject out of "find me 3 pictures of X" / "תמצא לי תמונה של X". */
export function imageQueryOf(text: string): string {
  return String(text || '')
    .replace(/^\s*(please\s+|can you\s+|could you\s+|בבקשה\s+)*/i, '')
    .replace(/\b(find|search( for)?|look( up| for)?|show|get|fetch|send|attach|give|bring|pull up)\b(\s+(me|us))?(\s+(some|a|an|the|\d+|few|several|more|other))*(\s+(real|actual|nice|good|beautiful|high[- ]quality|hd))*\s+(pictures?|photos?|images?|pics?|photographs?)\s+(of|showing|with|from)?\s*/i, '')
    .replace(/^(pictures?|photos?|images?|pics?)\s+(of\s+)?/i, '')
    .replace(/^(ת?מצא|ת?חפש|תראה|הראה|תביא|הבא|תשלח|שלח|תצרף|צרף|תן|תני|תמצאי|תראי|תביאי|תשלחי)\s+(לי\s+|לנו\s+)?(\d+\s+|כמה\s+|עוד\s+)?(תמונה|תמונות|תמונת|צילום|צילומים)\s+(של\s+|עם\s+|מ)?/, '')
    .replace(/^(תמונות|תמונה)\s+(של\s+)?/, '')
    .replace(/[?!.]+$/g, '')
    .trim()
    .slice(0, 140) || String(text || '').slice(0, 140);
}

const rate = new Map<string, number[]>();
function rateOk(ip: string, limit: number): boolean {
  const now = Date.now();
  const arr = (rate.get(ip) || []).filter((t) => now - t < 60_000);
  if (arr.length >= limit) { rate.set(ip, arr); return false; }
  arr.push(now);
  rate.set(ip, arr);
  if (rate.size > 5000) rate.clear();
  return true;
}

export function registerBui50Ai(app: express.Express) {
  app.post('/api/ai/intent', async (req: any, res: any) => {
    const t0 = Date.now();
    const ip = String(req.ip || req.headers['x-forwarded-for'] || 'x');
    if (!rateOk('i' + ip, 90)) return res.json({ intent: null, ms: 0 });
    const text = String(req.body?.text || '').slice(0, 800);
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
    if (!text.trim()) return res.json({ intent: 'chat', ms: 0 });
    const r = await classifyIntentLlm(text, history).catch(() => null);
    res.json({ intent: r?.intent || null, query: r?.query || '', count: r?.count || 0, ms: Date.now() - t0 });
  });

  app.get('/api/images/find', async (req: any, res: any) => {
    const t0 = Date.now();
    const ip = String(req.ip || req.headers['x-forwarded-for'] || 'x');
    if (!rateOk('f' + ip, 60)) return res.json({ images: [], ms: 0 });
    const raw = String(req.query.q || '').slice(0, 300);
    const q = req.query.raw === '1' ? raw : imageQueryOf(raw);
    const n = Math.max(1, Math.min(7, Number(req.query.n) || 4));
    try {
      const images = await findImages(q, n);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ query: q, images, ms: Date.now() - t0 });
    } catch { res.json({ query: q, images: [], ms: Date.now() - t0 }); }
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// BUI-50: a photo for one list item / heading ("2. Patagonia National Park, Argentina") that is verifiably about it.
// A candidate counts only when a distinctive word of the item's name appears in the photo's title, page or file address.
// ---------------------------------------------------------------------------------------------------------------------
const GENERIC_WORDS = new Set(['the', 'of', 'and', 'in', 'at', 'on', 'a', 'an', 'national', 'park', 'city', 'old', 'town', 'island', 'islands', 'beach', 'lake', 'mount', 'mountain', 'mountains', 'river', 'valley', 'bay', 'great', 'new', 'saint', 'st', 'san', 'de', 'la', 'le', 'el', 'del',
  'הפארק', 'פארק', 'הלאומי', 'לאומי', 'האיים', 'איי', 'האי', 'העיר', 'העתיקה', 'אגם', 'האגם', 'הר', 'הרי', 'ההר', 'חוף', 'החוף', 'נהר', 'הנהר', 'עמק', 'מפרץ', 'של', 'את', 'עם', 'הגדול', 'הגדולה', 'החדש', 'ריבר', 'ביץ', 'סיטי', 'פוינט']);
const normTxt = (s: string) => { let x = String(s || ''); try { x = decodeURIComponent(x); } catch { /* keep */ } return x.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u0591-\u05C7]/g, '').replace(/[-_+/.,:;()'"״׳]+/g, ' '); };
function nameGroups(core: string): string[][] {
  const out: string[][] = [];
  for (const w of normTxt(core).split(/\s+/)) {
    if (w.length < 3 || GENERIC_WORDS.has(w)) continue;
    const g = [w];
    if (/^[\u05D0-\u05EA]/.test(w) && /^[הובל]/.test(w) && w.length >= 4) g.push(w.slice(1)); // Hebrew prefixes (ה, ו, ב, ל)
    out.push(g);
  }
  return out;
}
/** Relevant = most distinctive words of the name appear in the photo's title/page/file; a one-word name that came with a
 *  country/region ("Petra, Jordan") must also match that place, so "X River, Canada" never shows some other Canadian river. */
export function isRelevantImage(core: string, img: FoundImage, rest = ''): boolean {
  const groups = nameGroups(core);
  if (!groups.length) return false;
  const hay = ' ' + normTxt(`${img.title} ${img.page || ''} ${img.full}`) + ' ';
  const ttl = ' ' + normTxt(img.title) + ' ';
  if (!groups.some((g) => g.some((t) => ttl.includes(t)))) return false; // the photo's own title must name it
  const hit = groups.filter((g) => g.some((t) => hay.includes(t))).length;
  if (hit < Math.min(2, groups.length)) return false;
  if (groups.length === 1 && rest) {
    const rg = nameGroups(rest);
    if (rg.length && !rg.some((g) => g.some((t) => hay.includes(t)))) return false;
  }
  return true;
}
export async function relevantImage(name: string, ctx = '', ms = 2600): Promise<FoundImage | null> {
  const clean = String(name || '').replace(/^\s*\d+[.)]\s*/, '').replace(/[*_`#]+/g, ' ').replace(/\s+/g, ' ').trim();
  const core = clean.split(/\s[–—-]\s|:\s|,|\(|\/|\s\|\s/)[0].trim().slice(0, 70);
  const rest = clean.slice(core.length).replace(/^[\s,(/–—:-]+/, '').split(/[)/,]/)[0].trim().slice(0, 30);
  if (core.length < 2) return null;
  const single = core.split(/\s+/).length === 1;
  const queries = [ [core, rest].filter(Boolean).join(' '), single && ctx ? `${core} ${ctx}` : core ];
  const t0 = Date.now();
  for (const q of [...new Set(queries)]) {
    const left = ms - (Date.now() - t0);
    if (left < 500) break;
    const list = await bingImages(q, 10, Math.min(1800, left)).catch(() => [] as FoundImage[]);
    const ok = list.filter((x) => isRelevantImage(core, x, rest));
    // prefer travel/landmark photos over news pictures that merely mention the place
    const hit = ok.find((x) => /travel|tour|guide|visit|resort|beach|view|landscape|scenery|landmark|attraction|wonder|history|facts|טיול|חופשה|נוף|מדריך|אטרקצי|מסלול|יעד|ביקור/i.test(x.title) && !/news|חדשות|קרב|מלחמה|נרצח|הרוג|פיגוע|killed|war\b/i.test(x.title)) || ok.find((x) => !/news|חדשות|קרב|מלחמה|נרצח|הרוג|פיגוע|killed|war\b/i.test(x.title));
    if (hit) return hit;
  }
  // Wikipedia: tolerant of spelling; gives the article's own lead photo and its English name for another search.
  {
    const left = ms - (Date.now() - t0);
    const wp = left > 500 ? await wikiLead(core, /[\u0590-\u05FF]/.test(core) ? 'he' : 'en', Math.min(1400, left)) : null;
    if (wp) {
      const cg = nameGroups(core).flat(), tg = nameGroups(wp.title).flat();
      const pre = (a: string, b: string) => { let k = 0; while (k < a.length && k < b.length && a[k] === b[k]) k++; return k >= 4 || (k >= 3 && k >= Math.min(a.length, b.length) - 1); };
      const titleOk = cg.some((t) => tg.some((u) => u.includes(t) || t.includes(u) || pre(t, u)));
      if (titleOk && wp.image) return { url: wp.image, thumb: wp.image, full: wp.image, title: wp.title, w: 900, h: 600, src: 'wikipedia' };
      if (titleOk && wp.en && ms - (Date.now() - t0) > 600) {
        const list = await bingImages(wp.en, 10, Math.min(1600, ms - (Date.now() - t0))).catch(() => [] as FoundImage[]);
        const hit = list.find((x) => isRelevantImage(wp.en, x));
        if (hit) return hit;
      }
    }
  }
  // Hebrew (or misspelled) name with nothing verified yet: get the usual English name and search once more.
  if (/[\u0590-\u05FF]/.test(core) && ms - (Date.now() - t0) > 900) {
    const en = (await quickLlm('Give the usual English name of the place, landmark, person or thing. For a place reply exactly as: Name, Country. Otherwise reply with the name only. No extra words.', clean, { maxTokens: 24, timeoutMs: Math.min(1200, ms - (Date.now() - t0) - 400) }).catch(() => '')).replace(/["'*.]/g, '').trim().slice(0, 70);
    if (en && /[a-z]/i.test(en) && ms - (Date.now() - t0) > 400) {
      const enCore = en.split(/,|\(/)[0].trim();
      const enRest = rest ? en.slice(enCore.length).replace(/^[\s,(]+/, '').replace(/\)$/, '').trim() : '';
      const list = await bingImages(en, 10, Math.min(1500, ms - (Date.now() - t0))).catch(() => [] as FoundImage[]);
      const hit = list.find((x) => isRelevantImage(enCore, x, enRest) && !/news|killed|war\b/i.test(x.title));
      if (hit) return hit;
    }
  }
  const left = ms - (Date.now() - t0);
  if (left > 600) {
    const w = await wikimediaImages(core + (rest ? ' ' + rest : ''), 4, Math.min(1500, left)).catch(() => [] as FoundImage[]);
    const hit = w.find((x) => isRelevantImage(core, x));
    if (hit) return hit;
  }
  return null;
}

const BAD_LEAD = /map|flag|coat[_ ]of[_ ]arms|seal|logo|locator|location|emblem|signature|\.svg|diagram|מפה|דגל|סמל/i;
async function wikiLead(q: string, lang: string, ms: number): Promise<{ title: string; image: string; en: string } | null> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const u = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=1&prop=pageimages|langlinks&piprop=thumbnail|name&pithumbsize=960&lllang=en&format=json&origin=*`;
    const r = await fetch(u, { headers: { 'User-Agent': 'LokizenithImageFinder/1.0 (https://lokizenith.com)' }, signal: ctl.signal });
    const j: any = r.ok ? await r.json() : null;
    const pg: any = Object.values(j?.query?.pages || {})[0];
    if (!pg) return null;
    const img = String(pg?.thumbnail?.source || '');
    const ok = img && !BAD_LEAD.test(String(pg?.pageimage || '') + ' ' + img) && (pg.thumbnail.width || 0) >= 300;
    return { title: String(pg.title || ''), image: ok ? img : '', en: lang === 'en' ? String(pg.title || '') : String(pg?.langlinks?.[0]?.['*'] || '') };
  } catch { return null; } finally { clearTimeout(t); }
}
