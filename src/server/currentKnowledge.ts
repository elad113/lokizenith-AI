/**
 * Up-to-date knowledge (BUI-11, 2026-11-26).
 *  - Injects today's date + an authoritative "current facts" block into every chat system prompt.
 *  - Admin-editable "Knowledge updates" list (lz_extras/knowledge_updates, one doc, debounced writes).
 *  - For time-sensitive questions (office holders, prices, news, "latest"...) runs a live web search on the
 *    server when the client did not already attach live sources, and injects the results.
 * Facts are never hardcoded here: they come from the admin list and from live web results.
 */
import crypto from 'crypto';
import type express from 'express';
import { EXTRA_COLLECTIONS, readDoc, debouncedDoc } from './extrasStore.ts';
import { hasAdminAccess, type AccountRecord } from '../utils/authQuota.ts';
import { runLiveMultiSiteWebSearch } from './liveWebSearch.ts';
import { thinkingBudget } from './thinkingBudgets.ts';

type GetUser = (req: express.Request) => AccountRecord | undefined | null;

export interface KnowledgeItem { id: string; text: string; enabled: boolean; addedAt: number; addedBy: string; updatedAt: number }

const MAX_ITEMS = 80;
const ITEM_MAX = 500;
let items: KnowledgeItem[] = [];
let ready = false;
const writer = debouncedDoc(EXTRA_COLLECTIONS.extras, 'knowledge_updates', () => ({ v: 1, items }), 1500);

export async function initKnowledge() {
  try {
    const d = await readDoc<{ items: KnowledgeItem[] }>(EXTRA_COLLECTIONS.extras, 'knowledge_updates');
    if (d && Array.isArray(d.items)) items = d.items.slice(0, MAX_ITEMS);
  } catch {}
  ready = true;
}

/** Questions whose answer can change over time. */
export const TIME_SENSITIVE_RX =
  /\b(who('?s| is| are| was)?\s+(the\s+)?(current\s+|present\s+|new\s+|sitting\s+)?(president|vice president|prime minister|pm|premier|chancellor|king|queen|monarch|pope|ceo|cfo|chair(man)?|leader|governor|mayor|secretary|minister|speaker|head coach|coach|owner|champion)|(president|prime minister|chancellor|ceo|king|queen|leader|governor|mayor)\s+of\b|current(ly)?|latest|newest|most recent|recent(ly)?|today|tonight|yesterday|this (week|month|year)|right now|as of|news|headlines?|price|prices|cost of|exchange rate|stock|shares?|market cap|bitcoin|crypto|inflation|interest rate|weather|forecast|score|who won|winner|election|polls?|release date|new version|20(2[5-9]|3\d))\b|נשיא|ראש\s*(ה)?ממשלה|מנכ"?ל|שר\s|עדכני|אחרון|אחרונה|חדשות|מחיר|שער|היום|עכשיו|כרגע|השנה|בחירות|מי\s+ניצח|מזג\s*ה?אוויר/i;

export function isTimeSensitive(text: string): boolean {
  const t = String(text || '').trim();
  if (t.length < 6) return false;
  return TIME_SENSITIVE_RX.test(t);
}

function todayLine(now = new Date()) {
  const long = now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  return `Today is ${long} (UTC ${now.toISOString().slice(0, 16).replace('T', ' ')}). The current year is ${now.getUTCFullYear()}.`;
}

export function currentFactsBlock(now = new Date()): string {
  const active = items.filter((i) => i.enabled && i.text.trim());
  return [
    '[CURRENT DATE & KNOWLEDGE — authoritative, overrides your training data]',
    todayLine(now),
    'Your training data ends before today and the world has changed since then. Never assume an earlier year and never present an outdated fact as current.',
    'For time-sensitive questions (who currently holds an office or role, prices, rates, scores, news, elections, "latest"/"newest"/"current" anything), base the answer on the LIVE WEB results in this conversation when present, then on the knowledge updates below. If neither covers it, give the most recent fact you know and say clearly that it may have changed since your training data, suggesting a web search.',
    active.length ? 'Knowledge updates (verified by the Lokizenith team, newest first):\n' + active.slice(0, 40).map((i) => `- ${i.text.trim()}`).join('\n') : '',
  ].filter(Boolean).join('\n');
}

function lastUserText(messages: any[]): string {
  const m = [...(messages || [])].reverse().find((x: any) => x && x.role === 'user');
  if (!m) return '';
  return Array.isArray(m.content) ? m.content.filter((p: any) => p && p.type === 'text').map((p: any) => p.text).join('\n') : String(m.content || '');
}

const HAS_LIVE_SOURCES_RX = /LIVE VERIFIED INTERNET SOURCES|LIVE WEB RESULTS|LIVE GOOGLE SEARCH GROUNDED BRIEF/;
const searchCache = new Map<string, { at: number; block: string }>();

/** Hebrew/other-language time-sensitive questions also search an English variant (news indexes are mostly English). */
const HE_EN: Array<[RegExp, string]> = [
  [/ארצות\s*הברית|ארה"?ב/g, 'United States'], [/ראש\s*(ה)?ממשלה/g, 'prime minister'], [/סגנ?ית?\s*(ה)?נשיא/g, 'vice president'], [/נשיאת?/g, 'president'],
  [/מנכ"?לי?ת?/g, 'CEO'], [/ישראל/g, 'Israel'], [/בריטניה|אנגליה/g, 'United Kingdom'], [/צרפת/g, 'France'], [/גרמניה/g, 'Germany'], [/רוסיה/g, 'Russia'],
  [/סין/g, 'China'], [/הודו/g, 'India'], [/יפן/g, 'Japan'], [/קנדה/g, 'Canada'], [/אוקראינה/g, 'Ukraine'], [/מחיר(י)?/g, 'price'], [/ביטקוין/g, 'bitcoin'],
  [/דולר/g, 'dollar'], [/שקל/g, 'shekel'], [/חדשות/g, 'news'], [/היום|עכשיו|כרגע/g, 'today'], [/נוכחי(ת)?|עדכני(ת)?/g, 'current'], [/מי\s+(הוא|היא)?/g, 'who is'],
  [/ראש\s*העיר/g, 'mayor'], [/מלך/g, 'king'], [/מלכה/g, 'queen'], [/בחירות/g, 'election'], [/מזג\s*ה?אוויר/g, 'weather'], [/ב-?(?=20\d\d)/g, 'in '],
];
function englishVariant(q: string): string {
  if (!/[\u0590-\u05FF]/.test(q)) return '';
  let t = q;
  for (const [re, en] of HE_EN) t = t.replace(re, ' ' + en + ' ');
  t = t.replace(/[\u0590-\u05FF"'״׳?!.,]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.split(' ').length >= 2 ? t : '';
}

/** Sentences that state who/what is current come first (e.g. "X is the 47th and current president since ..."). */
function leadSentences(text: string, max = 900): string {
  const sents = text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
  const key = (x: string) => /\b(current(ly)?|incumbent|serving|since (January|February|March|April|May|June|July|August|September|October|November|December|\d{4})|took office|as of)\b/i.test(x);
  const out: string[] = [];
  for (const x of [...sents.filter(key), sents[0], ...sents.filter((x) => !key(x))]) {
    if (!x || out.includes(x)) continue;
    if (out.join(' ').length + x.length > max) break;
    out.push(x);
  }
  return out.join(' ');
}

/** Pull a tight encyclopedia query from a chat question (drop "answer in two sentences" tails; keep "X of Y"). */
function wikiQuery(q: string): string {
  let t = String(q || '');
  t = t.replace(/[?!.]+/g, ' ');
  t = t.replace(/\b((please|kindly)\s+)?(tell me|explain|answer|reply|respond)(\s+in)?(\s+\d+)?(\s+(short|brief|one|two|three))?(\s+sentences?)?(\s+with[^.]*|$)/gi, ' ');
  const office = t.match(/\b((?:the\s+)?(?:current\s+)?(?:vice\s+)?(?:president|prime minister|chancellor|king|queen|pope|governor|mayor|ceo|leader)\s+of\s+(?:the\s+)?[A-Za-z][A-Za-z .'-]{1,50})/i);
  if (office) return office[1].replace(/^(the|current)\s+/i, '').trim();
  t = t.replace(/\b(who('?s| is| are)?|what('?s| is)|currently|current|right now|today|please)\b/gi, ' ');
  return t.replace(/\s+/g, ' ').trim().slice(0, 120) || String(q || '').slice(0, 120);
}
function wikiTitleScore(title: string, q: string): number {
  const a = title.toLowerCase();
  const words = q.toLowerCase().split(/\W+/).filter((w) => w.length > 2 && !/^(the|and|for|who|what|current|present)$/.test(w));
  let s = words.reduce((n, w) => n + (a.includes(w) ? 3 : 0), 0);
  if (/^(list of|spouse|deputy|timeline|historical|202\d in)\b/i.test(title)) s -= 10;
  if (words.length && words.every((w) => a.includes(w)) && title.split(/\s+/).length <= words.length + 4) s += 8;
  return s;
}

/** Encyclopedia lead paragraphs (kept current by editors) for the question: 2 fast API calls, ~0.3-0.8 s. */
async function wikiLeads(q: string, budgetMs: number): Promise<Array<{ title: string; url: string; domain: string; snippet: string }>> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), budgetMs);
  try {
    const cleaned = wikiQuery(q);
    const ua = { 'User-Agent': 'LokizenithBot/1.0 (+https://lokizenith.com)' };
    const sr: any = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch=${encodeURIComponent(cleaned)}`, { headers: ua, signal: ctl.signal }).then((r) => r.json());
    const ranked = (sr?.query?.search || [])
      .map((x: any) => ({ title: x.title, score: wikiTitleScore(String(x.title || ''), cleaned) }))
      .sort((a: any, b: any) => b.score - a.score);
    const titles = ranked.filter((x: any) => x.score >= 4).slice(0, 2).map((x: any) => x.title);
    if (!titles.length && ranked[0]) titles.push(ranked[0].title);
    if (!titles.length) return [];
    const ex: any = await fetch(`https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(titles.join('|'))}`, { headers: ua, signal: ctl.signal }).then((r) => r.json());
    const pages = Object.values(ex?.query?.pages || {}) as any[];
    return titles
      .map((t: string) => pages.find((p) => p.title === t))
      .filter((p: any) => p && p.extract)
      .map((p: any) => ({ title: `${p.title} (encyclopedia, current revision)`, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`, domain: 'en.wikipedia.org', snippet: leadSentences(String(p.extract)) }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function liveSearchBlock(query: string, budgetMs: number): Promise<string> {
  const key = query.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 200);
  const hit = searchCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.block;
  const t0 = Date.now();
  const one = (q: string) =>
    Promise.race([
      runLiveMultiSiteWebSearch({ query: q, limit: 30, fast: true, includeGrounding: false }).catch(() => null),
      new Promise<null>((res) => setTimeout(() => res(null), budgetMs)),
    ]);
  const en = englishVariant(query);
  // Encyclopedia leads are the high-quality office-holder source (~0.3-1.6s). Give them a floor so a tight Turbo budget cannot return empty.
  const wikiBudget = Math.min(2500, Math.max(budgetMs, 1600));
  const wikiP = wikiLeads(en || query, wikiBudget);
  const newsP = Promise.all([one(query), en ? one(en) : Promise.resolve(null)]);
  const wiki = await wikiP;
  const used = Date.now() - t0;
  const leftover = Math.max(0, budgetMs - used);
  // A solid official-article lead is enough to answer; only wait briefly for news so Turbo stays inside 3s.
  const newsWait = wiki.length ? Math.min(leftover, 280) : leftover;
  const news = newsWait <= 0 ? [null, null] : await Promise.race([
    newsP,
    new Promise<[any, any]>((res) => setTimeout(() => res([null, null]), newsWait)),
  ]);
  const r = news[0], r2 = news[1];
  const realText = (s: any) => { const t = String(s?.snippet || s?.text || '').trim(); return t.length > 25 && !/^Live web result from/i.test(t); };
  // results that carry real text first (dated news headlines included); title-only hits are dropped
  const pick = (x: any) => (x?.sources?.length ? x.sources : x?.results || []).filter((s: any) => s && realText(s));
  const seenUrl = new Set<string>();
  const src: any[] = [];
  for (const w of wiki) { seenUrl.add(w.url); src.push(w); }
  const a = pick(r), b = pick(r2);
  for (let i = 0; i < Math.max(a.length, b.length) && src.length < 10; i++) {
    for (const s of [b[i], a[i]]) if (s && !seenUrl.has(s.url)) { seenUrl.add(s.url); src.push(s); }
  }
  if (!src.length) return '';
  const block =
    `LIVE WEB RESULTS (searched just now, ${new Date().toISOString().slice(0, 10)}, ${Date.now() - t0} ms). These are newer than your training data. Answer from what these results explicitly say (headlines with recent dates are strong evidence of who currently holds an office), cite [n], and never contradict them with older training knowledge:\n` +
    src.map((s: any, i: number) => `[${i + 1}] ${String(s.title || '').slice(0, 140)} — ${String(s.domain || s.url || '')}\n${String(s.snippet || s.text || '').replace(/\s+/g, ' ').slice(0, s.domain === 'en.wikipedia.org' ? 900 : 420)}`).join('\n');
  // Cache only solid briefs (a relevant encyclopedia lead or several real snippets) so a rushed search cannot poison later turns.
  if (src.length >= 2 || /encyclopedia, current revision/i.test(block)) searchCache.set(key, { at: Date.now(), block });
  if (searchCache.size > 300) searchCache.delete(searchCache.keys().next().value as string);
  return block;
}

const CHAT_PATHS = new Set(['/api/chat', '/api/chat/stream', '/api/files/analyze', '/api/files/analyze/stream']);

/** Middleware: date + facts (+ live web results for time-sensitive questions) as the first system message. */
export function knowledgeInjectionMiddleware() {
  return async (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    if (req.method !== 'POST' || !CHAT_PATHS.has(req.path) || !Array.isArray(req.body?.messages)) return next();
    try {
      const msgs = req.body.messages as any[];
      const sysText = msgs.filter((m) => m && m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
      if (sysText.includes('[CURRENT DATE & KNOWLEDGE')) return next();
      let block = req.body.json ? todayLine() : currentFactsBlock();
      const q = lastUserText(msgs);
      const level = Number(req.body?.level);
      const mode = String(req.body?.mode || '').toLowerCase();
      // BUI-44: Turbo/Ultra must not wait for a knowledge/search step before the stream starts.
      const turboNoBlock = level === 0 || level === 4 || mode === 'fast' || mode === 'ultra';
      if (!req.body.json && req.body.webSearch !== false && isTimeSensitive(q) && !HAS_LIVE_SOURCES_RX.test(sysText) && !turboNoBlock && !(req as any).__acc57Searched) {
        const levelBudget = thinkingBudget(req.body?.level, req.body?.mode).searchMs;
        const cap = Number(process.env.LZ_KNOWLEDGE_SEARCH_MS) || 0;
        const web = await liveSearchBlock(q.slice(0, 300), cap > 0 ? cap : levelBudget);
        if (web) block += '\n\n' + web;
      }
      req.body.messages = [{ role: 'system', content: block }, ...msgs];
    } catch {}
    next();
  };
}

export function registerKnowledgeRoutes(app: express.Express, getAuthUser: GetUser) {
  const admin = (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const u = getAuthUser(req);
    if (!u || !hasAdminAccess(u)) { res.status(403).json({ error: 'Admins only.' }); return null; }
    return u;
  };
  const payload = () => ({ items, ready, preview: currentFactsBlock() });
  app.get('/api/admin2/knowledge', (req, res) => { if (!admin(req, res)) return; res.json(payload()); });
  app.post('/api/admin2/knowledge', (req, res) => {
    const u = admin(req, res); if (!u) return;
    const text = String(req.body?.text || '').replace(/\u0000/g, '').trim().slice(0, ITEM_MAX);
    if (text.length < 4) return res.status(400).json({ error: 'Write the fact (at least a few words).' });
    if (items.length >= MAX_ITEMS) return res.status(400).json({ error: `Up to ${MAX_ITEMS} updates. Delete an old one first.` });
    const now = Date.now();
    items.unshift({ id: crypto.randomBytes(6).toString('base64url'), text, enabled: true, addedAt: now, addedBy: String((u as any).username || ''), updatedAt: now });
    writer.schedule();
    res.json(payload());
  });
  app.patch('/api/admin2/knowledge/:id', (req, res) => {
    if (!admin(req, res)) return;
    const it = items.find((i) => i.id === req.params.id);
    if (!it) return res.status(404).json({ error: 'Not found.' });
    if (typeof req.body?.text === 'string') { const t = req.body.text.trim().slice(0, ITEM_MAX); if (t.length >= 4) it.text = t; }
    if (typeof req.body?.enabled === 'boolean') it.enabled = req.body.enabled;
    it.updatedAt = Date.now();
    writer.schedule();
    res.json(payload());
  });
  app.delete('/api/admin2/knowledge/:id', (req, res) => {
    if (!admin(req, res)) return;
    const n = items.length;
    items = items.filter((i) => i.id !== req.params.id);
    if (items.length === n) return res.status(404).json({ error: 'Not found.' });
    writer.schedule();
    res.json(payload());
  });
}
