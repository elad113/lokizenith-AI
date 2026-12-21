/**
 * BUI-14 — Search 2 (streaming deep web search) + Site Agent (headless browser that can visit a site, click,
 * fill, navigate and screenshot, with a live view streamed to chat).
 *
 * Search order: Gemini Google-Search grounding (first choice) → Google results through the shared headless
 * browser (skipped/cooled when Google answers with its "sorry" page) + Google News RSS + the existing multi-engine
 * aggregator (DDG/Bing/Wikipedia/...) in parallel. The top pages (≤10) are read in parallel with a 3.5 s timeout
 * each, scored for relevance and streamed to the client as they land; if the answer is not found yet, refined
 * queries run until the budget ends.
 *
 * Memory: ONE Chromium for the whole instance (3 GiB Cloud Run), one site-agent session at a time, the browser is
 * closed after 60 s idle. Private / metadata addresses are blocked (SSRF).
 */
import type express from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import { existsSync } from 'node:fs';
import { runGeminiGoogleSearchGrounding, streamWebHits } from './liveWebSearch.ts';
import { googleSearch, googleSearchAvailable, googleSearchStatus } from './googleSearch.ts';
import { scoreSourceTrust } from '../utils/sourceCredibility.ts';
import { planSearch, looksLikeFollowUp } from './bui50Ai.ts';
import { streamChatFastLane } from './aiKeyChain.ts';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const COOL_MS = 6 * 60_000;
const cool = new Map<string, number>();
const hot = (id: string) => (cool.get(id) || 0) <= Date.now();
const coolDown = (id: string) => cool.set(id, Date.now() + COOL_MS);

// ------------------------------------------------------------------ shared browser (one per instance)
let browserP: Promise<any> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let inUse = 0;
const IDLE_MS = 60_000;
function exePath(): string | undefined {
  for (const p of [process.env.CHROMIUM_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) if (p && existsSync(p)) return p;
  return undefined;
}
async function getBrowser(): Promise<any> {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  if (!browserP) {
    browserP = (async () => {
      const { chromium } = await import('playwright-core');
      const b = await chromium.launch({
        executablePath: exePath(),
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-extensions', '--mute-audio', '--no-first-run', '--js-flags=--max-old-space-size=384', '--renderer-process-limit=2'],
      });
      b.on('disconnected', () => { browserP = null; });
      return b;
    })().catch((e) => { browserP = null; throw e; });
  }
  return browserP;
}
function release() {
  inUse = Math.max(0, inUse - 1);
  if (inUse === 0) {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(async () => { const p = browserP; browserP = null; try { (await p)?.close(); } catch {} }, IDLE_MS);
  }
}
/** BUI-22: lets other features (Lokizen Sites QA/clone) borrow the ONE shared Chromium instead of launching a second one. */
export async function withSharedBrowser<T>(fn: (browser: any) => Promise<T>): Promise<T> {
  const b = await getBrowser();
  inUse++;
  try { return await fn(b); } finally { release(); }
}
export function browserStatus() { return { open: !!browserP, inUse, agentBusy: !!agentSession }; }

// ------------------------------------------------------------------ SSRF guard
function privateIp(ip: string): boolean {
  const l0 = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l0); // IPv4-mapped IPv6 -> judge the IPv4 part
  if (mapped) ip = mapped[1];
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) // (198.18/15 is left open on purpose: dev boxes behind a fake-IP DNS proxy answer it for every host)
      || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) || a >= 224;
  }
  const l = ip.toLowerCase();
  return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe8') || l.startsWith('fe9') || l.startsWith('fea') || l.startsWith('feb') || l === '::' || l.startsWith('::ffff:');
}
const hostOk = new Map<string, { ok: boolean; at: number }>();
export async function isPublicUrl(u: string): Promise<boolean> {
  let url: URL;
  try { url = new URL(u); } catch { return false; }
  if (!/^https?:$/.test(url.protocol)) return false;
  const h = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === 'metadata.google.internal') return false;
  if (net.isIP(h)) return !privateIp(h);
  const c = hostOk.get(h);
  if (c && Date.now() - c.at < 10 * 60_000) return c.ok;
  let ok = false;
  try { const addrs = await dns.lookup(h, { all: true }); ok = addrs.length > 0 && addrs.every((a) => !privateIp(a.address)); } catch { ok = false; }
  hostOk.set(h, { ok, at: Date.now() });
  return ok;
}
async function guardContext(ctx: any) {
  await ctx.route('**/*', async (route: any) => {
    const u = route.request().url();
    if (/^(data|blob|about):/.test(u)) return route.continue();
    if (await isPublicUrl(u)) return route.continue();
    return route.abort('blockedbyclient');
  });
}

// ------------------------------------------------------------------ text + relevance
const STOP = new Set('the a an and or of to in on for with is are was were be by at as from that this what who whom which when where why how does do did can could should would will it its about into than then there their they them you your me my i we our us please tell search find look up latest current today now'.split(' '));
export function terms(q: string): string[] {
  return [...new Set(String(q).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length >= 2 && !STOP.has(w)))].slice(0, 14);
}
function htmlToText(html: string): { title: string; text: string } {
  const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '').replace(/\s+/g, ' ').trim();
  const body = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|section|article)>/gi, '. ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();
  return { title: decodeEnt(title), text: body.slice(0, 60_000) };
}
function decodeEnt(s: string) { return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'); }
/** 0-100 relevance + the best passage for the question. */
export function scorePage(q: string, title: string, text: string): { score: number; passage: string } {
  const ts = terms(q);
  if (!ts.length || !text) return { score: 0, passage: text.slice(0, 500) };
  const low = text.toLowerCase();
  const tl = title.toLowerCase();
  const found = ts.filter((t) => low.includes(t));
  const coverage = found.length / ts.length;
  let dens = 0;
  for (const t of found) { let i = -1, n = 0; while ((i = low.indexOf(t, i + 1)) >= 0 && n < 40) n++; dens += Math.min(1, n / 6); }
  dens = found.length ? dens / ts.length : 0;
  const titleHit = ts.filter((t) => tl.includes(t)).length / ts.length;
  // best passage: sentence window with the most distinct terms
  const sents = text.split(/(?<=[.!?])\s+/).filter((s) => s.length > 30 && s.length < 600).slice(0, 900);
  let best = 0, bi = 0;
  for (let i = 0; i < sents.length; i++) {
    const w = (sents[i] + ' ' + (sents[i + 1] || '')).toLowerCase();
    const c = ts.reduce((a, t) => a + (w.includes(t) ? 1 : 0), 0);
    if (c > best) { best = c; bi = i; }
  }
  const passage = sents.slice(bi, bi + 3).join(' ').slice(0, 700) || text.slice(0, 500);
  const pc = best / ts.length;
  const wantsNum = /\b(how (many|much|old|tall|long)|when|price|cost|score|population|rate|year|date)\b|כמה|מתי|מחיר/i.test(q);
  const numBonus = wantsNum && /\d/.test(passage) ? 0.08 : 0;
  const yr = new Date().getFullYear();
  const fresh = low.includes(String(yr)) ? 0.05 : 0;
  const score = Math.round(100 * Math.min(1, 0.38 * coverage + 0.32 * pc + 0.12 * dens + 0.1 * titleHit + numBonus + fresh));
  return { score, passage };
}

// ------------------------------------------------------------------ dates + timeframe
const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const iso = (y: number, m: number, d: number) => (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '');
/** Best-effort publish date (YYYY-MM-DD) from meta tags, JSON-LD, <time>, the URL, or a dated byline near the top of the text. */
export function extractPublishDate(html: string, url: string, text: string): string {
  const cands: string[] = [];
  const meta = /<meta[^>]+(?:property|name|itemprop)=["'](?:article:published_time|og:published_time|datePublished|date|pubdate|publishdate|parsely-pub-date|dc\.date(?:\.issued)?|sailthru\.date)["'][^>]*content=["']([^"']+)["']/gi;
  for (const m of html.matchAll(meta)) cands.push(m[1]);
  const meta2 = /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name|itemprop)=["'](?:article:published_time|og:published_time|datePublished|date|pubdate)["']/gi;
  for (const m of html.matchAll(meta2)) cands.push(m[1]);
  for (const m of html.matchAll(/"datePublished"\s*:\s*"([^"]+)"/g)) cands.push(m[1]);
  for (const m of html.matchAll(/<time[^>]+datetime=["']([^"']+)["']/gi)) cands.push(m[1]);
  for (const c of cands) { const m = /(\d{4})-(\d{2})-(\d{2})/.exec(c); if (m) { const r = iso(+m[1], +m[2], +m[3]); if (r) return r; } }
  const um = /\/(20\d{2})[\/-](\d{1,2})[\/-](\d{1,2})(?:[\/-]|$)/.exec(url);
  if (um) { const r = iso(+um[1], +um[2], +um[3]); if (r) return r; }
  const head = text.slice(0, 1200);
  const tm = new RegExp(`\\b(${MONTHS.map((x) => x.slice(0, 3)).join('|')})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})\\b`, 'i').exec(head);
  if (tm) { const r = iso(+tm[3], MONTHS.findIndex((x) => x.startsWith(tm[1].toLowerCase().slice(0, 3))) + 1, +tm[2]); if (r) return r; }
  const tm2 = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS.map((x) => x.slice(0, 3)).join('|')})[a-z]*\\.?,?\\s+(20\\d{2})\\b`, 'i').exec(head);
  if (tm2) { const r = iso(+tm2[3], MONTHS.findIndex((x) => x.startsWith(tm2[2].toLowerCase().slice(0, 3))) + 1, +tm2[1]); if (r) return r; }
  return '';
}
export function parseRssDate(s: string): string { const d = new Date(String(s || '').split(' — ')[0]); return isNaN(+d) ? '' : d.toISOString().slice(0, 10); }
/** What time window does the question ask about? */
export function questionTimeframe(q: string, now = new Date()) {
  const years = [...String(q).matchAll(/\b(19[89]\d|20\d{2})\b/g)].map((m) => +m[1]);
  const wantsLatest = /\b(latest|current(ly)?|today|now|recent(ly)?|this (week|month|year)|right now|just|last night|breaking|new(est)?)\b|עכשיו|היום|אחרון|האחרונ/i.test(q);
  return { years, year: years.length ? Math.max(...years) : 0, wantsLatest, today: now.toISOString().slice(0, 10) };
}
/** Down-rank pages that are older than the event/year asked about (or stale when the question wants the latest). Returns adjusted score. */
export function timeframeAdjust(score: number, date: string, text: string, tf: ReturnType<typeof questionTimeframe>, nowYear: number) {
  let s = score, note = '';
  const dy = date ? +date.slice(0, 4) : 0;
  if (tf.year) {
    if (dy && dy < tf.year) { s = Math.round(s * 0.45); note = 'older than the year asked about'; }
    else if (!dy) {
      // undated page: if it never mentions the asked year but talks about other years, it is probably about another edition
      const low = text.slice(0, 20000);
      const others = new Set([...low.matchAll(/\b(19[89]\d|20[0-2]\d)\b/g)].map((m) => +m[1]).filter((y) => y !== tf.year));
      if (!low.includes(String(tf.year)) && others.size) { s = Math.round(s * 0.55); note = 'about a different year'; }
    }
    if (dy && dy >= tf.year && dy <= nowYear) s = Math.min(100, s + 4);
  } else if (tf.wantsLatest && dy) {
    const age = nowYear - dy;
    if (age >= 2) { s = Math.round(s * 0.6); note = 'stale'; } else if (age === 1) s = Math.round(s * 0.88);
  }
  return { score: s, note };
}
/**
 * BUI-26: fetch ANY public page. Every redirect hop is re-checked against the SSRF guard (private / metadata / loopback
 * addresses are never contacted), there is no domain allowlist, and only the size/time of the read is capped.
 */
export async function fetchPublicWithRedirects(url: string, init: RequestInit, signal: AbortSignal, maxHops = 5): Promise<Response | null> {
  let cur = url;
  for (let hop = 0; hop <= maxHops; hop++) {
    if (!(await isPublicUrl(cur))) return null;
    const r = await fetch(cur, { ...init, signal, redirect: 'manual' });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      try { cur = new URL(String(r.headers.get('location')), cur).href; } catch { return null; }
      try { await r.body?.cancel(); } catch {}
      continue;
    }
    (r as any).finalUrl = cur;
    return r;
  }
  return null;
}
async function readPage(url: string, q: string, timeoutMs: number) {
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchPublicWithRedirects(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.6,*/*;q=0.5', 'Accept-Language': 'en-US,en;q=0.8,he;q=0.6' } }, ctl.signal);
    if (!r || !r.ok) return null;
    const ct = String(r.headers.get('content-type') || '');
    if (!/text\/html|text\/plain|xhtml|json|xml/.test(ct)) return null;
    const reader = r.body!.getReader();
    const chunks: Uint8Array[] = []; let n = 0;
    for (;;) { const { value, done } = await reader.read(); if (done) break; chunks.push(value); n += value.length; if (n > 350_000) { try { reader.cancel(); } catch {} break; } }
    const html = Buffer.concat(chunks).toString('utf8');
    const plain = /plain|json/.test(ct);
    const { title, text } = plain ? { title: '', text: html.slice(0, 60_000) } : htmlToText(html);
    if (text.length < 120) return null;
    const { score, passage } = scorePage(q, title, text);
    const date = extractPublishDate(html, (r as any).finalUrl || url, text);
    return { title, text, score, passage, date, ms: Date.now() - t0 };
  } catch {
    return null;
  } finally { clearTimeout(timer); }
}

// ------------------------------------------------------------------ result sources
type Hit = { url: string; title: string; snippet: string; engine: string; rank: number };
const domainOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

async function googleViaBrowser(q: string, timeoutMs: number): Promise<Hit[]> {
  if (!hot('google-browser') || agentSession) return []; // never steal the browser from a live agent session
  inUse++;
  let ctx: any = null;
  try {
    const b = await getBrowser();
    ctx = await b.newContext({ userAgent: UA, locale: /[\u0590-\u05FF]/.test(q) ? 'he-IL' : 'en-US', viewport: { width: 1200, height: 900 } });
    const p = await ctx.newPage();
    await p.route('**/*', (r: any) => (['image', 'font', 'media', 'stylesheet'].includes(r.request().resourceType()) ? r.abort() : r.continue()));
    await p.goto(`https://www.google.com/search?q=${encodeURIComponent(q)}&num=10&hl=${/[\u0590-\u05FF]/.test(q) ? 'he' : 'en'}`, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    if (/\/sorry\//.test(p.url())) { coolDown('google-browser'); return []; }
    const rows: any[] = await p.evaluate(() => [...document.querySelectorAll('a h3')].map((h: any) => { const a = h.closest('a'); const box = a?.closest('[data-hveid],.g,div'); return { t: h.innerText, u: a?.href, s: (box?.innerText || '').slice(0, 400) }; }));
    return rows.filter((r) => r.u && /^https?:/.test(r.u) && !/google\./.test(new URL(r.u).hostname)).slice(0, 10).map((r, i) => ({ url: r.u, title: r.t, snippet: r.s, engine: 'Google', rank: i }));
  } catch {
    coolDown('google-browser');
    return [];
  } finally {
    try { await ctx?.close(); } catch {}
    release();
  }
}
async function googleNews(q: string, timeoutMs: number, recent = false): Promise<Hit[]> {
  const he = /[\u0590-\u05FF]/.test(q);
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const u = `https://news.google.com/rss/search?q=${encodeURIComponent(recent ? q + ' when:7d' : q)}&${he ? 'hl=he&gl=IL&ceid=IL:he' : 'hl=en-US&gl=US&ceid=US:en'}`;
    const x = await (await fetch(u, { headers: { 'User-Agent': UA }, signal: ctl.signal })).text();
    return [...x.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map((m, i) => {
      const it = m[1];
      const g = (tag: string) => decodeEnt((new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(it)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim());
      return { url: g('link'), title: g('title'), snippet: `${g('pubDate')} — ${g('source')}`, engine: 'Google News', rank: i };
    }).filter((h) => h.url);
  } catch { return []; } finally { clearTimeout(tm); }
}
async function refineQueries(question: string, bestPassages: string[], tried: string[]): Promise<string[]> {
  try {
    const { callKeyedAiChain } = await import('./aiKeyChain.ts');
    const out = await callKeyedAiChain({
      messages: [{ role: 'user', content: `Question: ${question}\nQueries already tried: ${tried.join(' | ')}\nWhat we found so far (may be incomplete):\n${bestPassages.join('\n').slice(0, 1200)}\n\nReturn JSON {"queries":["...","..."]} with 2 NEW short web-search queries (max 8 words each, same language as the question; add one English variant if the question is not English) that are most likely to find the exact answer.` }],
      json: true, maxTokens: 160, temperature: 0.2, purpose: 'fast', timeoutMs: 3500,
    });
    const j = JSON.parse(String(out?.text || '{}').replace(/^```(json)?|```$/g, ''));
    const qs = (Array.isArray(j.queries) ? j.queries : []).map((s: any) => String(s).trim()).filter((s: string) => s && !tried.includes(s));
    if (qs.length) return qs.slice(0, 2);
  } catch {}
  const yr = new Date().getFullYear();
  return [`${question} ${yr}`, `"${terms(question).slice(0, 4).join(' ')}"`].filter((s) => !tried.includes(s));
}

export interface SearchEvent { type: string; [k: string]: any }
// BUI-50: pages that are never answers (sign-in, intranet, webmail, admin consoles)
const JUNK_URL = /(^https?:\/\/(login|signin|sso|auth|admin|intranet|mijnplanning|portal|webmail|mail|outlook)\.)|outlook\.(office|live)|office365\.com|\/(login|signin|sign-in|logon|auth|sso|wp-admin|admin|account\/login)(\/|\?|$)|intranet/i;
const Q_STOP = new Set(['who', 'what', 'when', 'where', 'which', 'how', 'why', 'is', 'are', 'was', 'the', 'a', 'an', 'of', 'in', 'on', 'for', 'to', 'and', 'or', 'about', 'tell', 'me', 'find', 'search', 'info', 'information', 'best', 'top', 'web', 'profile', 'news', 'linkedin', 'facebook', 'instagram',
  'מי', 'זה', 'זאת', 'הוא', 'היא', 'מה', 'מתי', 'איפה', 'איך', 'למה', 'כמה', 'של', 'על', 'את', 'עם', 'חפש', 'תחפש', 'לי', 'מידע', 'ספר', 'תספר', 'ברשת', 'באינטרנט', 'הכי', 'טוב', 'טובות', 'טובים', 'כתבות', 'פרופיל']);
const normQ = (s: string) => { let x = String(s || ''); try { x = decodeURIComponent(x); } catch { /* keep */ } return ' ' + x.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u0591-\u05C7]/g, '').replace(/[-_+/.,:;()'"״׳?!]+/g, ' ') + ' '; };
function keyTerms(qs: string[]): string[][] {
  const out: string[][] = [];
  const seen = new Set<string>();
  for (const q of qs) for (const w of normQ(q).trim().split(/\s+/)) {
    if (w.length < 3 || Q_STOP.has(w) || /^\d+$/.test(w) || seen.has(w)) continue;
    seen.add(w);
    const g = [w];
    if (/^[\u05D0-\u05EA]/.test(w) && /^[הובלמש]/.test(w) && w.length >= 4) g.push(w.slice(1));
    out.push(g);
  }
  return out;
}

export async function deepSearch(question: string, emit: (e: SearchEvent) => void, opts: { budgetMs?: number; signal?: AbortSignal; history?: Array<{ role: string; content: string }> } = {}) {
  const t0 = Date.now();
  // BUI-50: a follow-up ("and how old is he?") is rewritten into a standalone question from the conversation before
  // searching; a new question starts searching at once while 2-3 extra queries are planned in parallel.
  const history = Array.isArray(opts.history) ? opts.history.filter((m) => m && typeof m.content === 'string').slice(-6) : [];
  const followUp = looksLikeFollowUp(question, history);
  const planP = planSearch(question, history, followUp ? 1400 : 2000).catch(() => null);
  if (followUp) {
    const plan = await planP;
    if (plan?.standalone && plan.standalone !== question) { emit({ type: 'rewrite', query: plan.standalone }); question = plan.standalone; }
  }
  const budget = Math.max(3500, Math.min(opts.budgetMs || 8_000, 20_000));
  const left = () => budget - (Date.now() - t0);
  const q0 = question.replace(/^(please\s+)?(search( the web)?( for)?|look up|google|חפש( לי)?|תחפש( לי)?)\s*[:,-]?\s*/i, '').trim().slice(0, 240) || question;
  const isHeb = /[\u0590-\u05FF]/.test(q0);
  const tf = questionTimeframe(question);
  const nowYear = new Date().getFullYear();
  const seen = new Set<string>();
  const read: any[] = [];
  const tried: string[] = [];
  let grounded = '';

  // 1. BUI-50: Google Search is the primary backend (real Google results + the passages each fact came from). The old
  //    engines (DuckDuckGo/Bing/metasearch/Wikipedia) only run when Google is unavailable or returns almost nothing.
  const gAvail = googleSearchAvailable();
  let googleOk = false;
  let googleQueries: string[] = [];
  const g1Urls = new Set<string>();
  const legacyGrounding = () => hot('grounding')
    ? runGeminiGoogleSearchGrounding(q0, isHeb, false, Math.min(7000, budget - 1000)).then((g) => {
        if (g?.groundedAnswer) { grounded = g.groundedAnswer; emit({ type: 'grounded', answer: g.groundedAnswer.slice(0, 4000) }); }
        else coolDown('grounding');
        return (g?.sources || []).map((s: any, i: number) => ({ url: String(s.url || ''), title: String(s.title || ''), snippet: String(s.snippet || s.text || ''), engine: 'Google', rank: i })) as Hit[];
      }).catch(() => { coolDown('grounding'); return [] as Hit[]; })
    : Promise.resolve([] as Hit[]);
  const groundingP: Promise<Hit[]> = gAvail
    ? googleSearch(q0, { he: isHeb, timeoutMs: Math.min(7500, budget - 500), signal: opts.signal, tokens: (opts.budgetMs || 0) > 9000 ? 1200 : 500 }).then((g) => {
        if (g && (g.hits.length >= 2 || g.text.length > 200)) {
          googleOk = g.hits.length >= 2;
          googleQueries = g.queries;
          if (g.text) { grounded = g.text; emit({ type: 'grounded', answer: g.text.slice(0, 4000) }); }
          console.log(`[search] google ${g.ms}ms hits=${g.hits.length} text=${g.text.length} q=${JSON.stringify(g.queries)}`);
          for (const h of g.hits) { g1Urls.add(h.url); g1Urls.add(h.url.replace(/#.*$/, '').replace(/\/$/, '')); }
          return g.hits as Hit[];
        }
        console.log(`[search] google primary failed code=${googleSearchStatus.code} ${googleSearchStatus.note}`);
        return legacyGrounding();
      }).catch(() => [] as Hit[])
    : (console.log('[search] google primary not available on this instance'), legacyGrounding());

  // The same question on the stronger grounding model in parallel: slower, but it usually cites more different sites.
  const google1bP = gAvail
    ? googleSearch(q0, { he: isHeb, timeoutMs: Math.min(7000, budget - 800), signal: opts.signal, tokens: 500, models: (process.env.LZ_GOOGLE_STRONG_MODELS || 'gemini-3.5-flash').split(',') }).then((g) => {
        console.log(`[search] google#1b ${g ? g.ms + 'ms hits=' + g.hits.length : 'none'}`);
        if (!g) return [] as Hit[];
        for (const h of g.hits) { g1Urls.add(h.url); g1Urls.add(h.url.replace(/#.*$/, '').replace(/\/$/, '')); }
        if (g.hits.length) googleOk = googleOk || g.hits.length >= 2;
        if (g.text && g.text.length > 120 && !grounded) grounded = g.text;
        return g.hits as Hit[];
      }).catch(() => [] as Hit[])
    : Promise.resolve([] as Hit[]);
  // BUI-50: a second Google query from the planner (exact name in quotes / English transliteration / likely sources)
  // runs in parallel, so a person or niche topic is not answered from one encyclopedia page.
  const google2P: Promise<Hit[]> = gAvail
    ? planP.then((plan) => {
        const alt = (plan?.queries || []).find((x) => x && x.toLowerCase() !== q0.toLowerCase());
        if (!alt || opts.signal?.aborted) return [] as Hit[];
        return googleSearch(alt, { timeoutMs: Math.min(6500, Math.max(2500, budget - (Date.now() - t0) - 1500)), signal: opts.signal, tokens: 400 }).then((g) => {
          if (!g) return [] as Hit[];
          if (g.text && g.text.length > 120) { grounded = (grounded ? grounded + '\n\n' : '') + g.text; googleOk = googleOk || g.hits.length >= 2; }
          console.log(`[search] google#2 ${g.ms}ms hits=${g.hits.length}`);
          return g.hits as Hit[];
        });
      }).catch(() => [] as Hit[])
    : Promise.resolve([] as Hit[]);

  // A third, broader Google query starts at once too (used when the first two give fewer than 3 different sites).
  const broadQ = q0.replace(/["״]/g, '').replace(/^(מי (זה|זאת|הוא|היא)|מה (זה|זאת)|who is|what is|tell me about|ספר לי על|מידע על|חפש( מידע)?( על)?)\s+/i, '').trim();
  const google3P = gAvail
    ? googleSearch(isHeb ? `${broadQ} מידע כתבות פרופיל` : `${broadQ} profile news reviews`, { timeoutMs: Math.min(6500, budget - 1500), signal: opts.signal, tokens: 400 }).catch(() => null)
    : Promise.resolve(null);

  // BUI-50: a question about a person: several spellings of the name x (company, LinkedIn, Facebook, the Hebrew original),
  // all in parallel; only results that actually name the person are kept (a private person is often only on LinkedIn).
  const personP: Promise<Hit[]> = planP.then(async (plan) => {
    const pe = plan?.person;
    if (!pe || (!pe.en.length && !pe.he) || opts.signal?.aborted) return [] as Hit[];
    const vars = pe.en.slice(0, 5);
    const org = pe.orgEn || pe.org || '';
    const v0 = vars[0] || pe.he;
    const webQs = [...new Set([`"${v0}" ${org}`.trim(), `${v0} ${org} linkedin`.trim(), `"${v0}" facebook`, ...vars.slice(1, 4).map((v) => `"${v}" ${org}`.trim()), pe.he ? `"${pe.he}" ${pe.org || ''}`.trim() : ''].filter(Boolean))].slice(0, 7);
    const out: Hit[] = [];
    const tl = Math.min(4200, Math.max(1500, budget - (Date.now() - t0) - 2200));
    const gq = gAvail ? Promise.all([
      googleSearch(`${v0} ${org} LinkedIn`.trim(), { timeoutMs: tl, signal: opts.signal, tokens: 400 }),
      pe.he ? googleSearch(`${pe.he} ${pe.org || ''}`.trim(), { he: true, timeoutMs: tl, signal: opts.signal, tokens: 400 }) : Promise.resolve(null),
    ]).then((rs) => { for (const g of rs) if (g) { out.push(...g.hits); if (g.text && g.text.length > 120) grounded = (grounded ? grounded + '\n\n' : '') + g.text; } }).catch(() => {}) : Promise.resolve();
    const web = Promise.all(webQs.map((q) => streamWebHits(q, { timeoutMs: tl }, (hits, engine) => { out.push(...hits.map((h) => ({ url: h.url, title: h.title, snippet: h.snippet, engine: h.engine || engine, rank: h.rank }))); }).catch(() => [])));
    await Promise.race([Promise.all([gq, web]), new Promise((r) => setTimeout(r, tl + 300))]);
    const names = [...vars, pe.he].filter(Boolean).map((v) => normQ(v).trim().split(/\s+/).filter((w) => w.length >= 2));
    const seenU = new Set<string>();
    const ok = out.filter((h) => {
      if (!h.url || JUNK_URL.test(h.url) || seenU.has(h.url)) return false;
      const hay = normQ(`${h.title} ${h.snippet} ${h.url}`).replace(/\s+/g, ' ');
      const hit = names.some((ws) => ws.length && ws.every((w) => hay.includes(w)));
      if (hit) seenU.add(h.url);
      return hit;
    }).map((h, i) => ({ ...h, rank: /linkedin\.com|facebook\.com|instagram\.com|x\.com|twitter\.com/.test(h.url) ? i - 10 : i }));
    for (const h of ok) { g1Urls.add(h.url); g1Urls.add(h.url.replace(/#.*$/, '').replace(/\/$/, '')); }
    console.log(`[search] person spellings=${vars.length} queries=${webQs.length + (gAvail ? 2 : 0)} hits=${out.length} named=${ok.length} q=${JSON.stringify(webQs.slice(0, 4))} sample=${JSON.stringify(out.slice(0, 6).map((h) => (h.engine || '') + ':' + String(h.url).slice(0, 70)))}`);
    return ok;
  }).catch(() => [] as Hit[]);

  let stop = false;
  let totalLaunched = 0; // BUI-50: parallel rounds share one page-read budget (HTML parsing is CPU work on one thread)
  const PAGE_MS = 2500;
  const MAX_SOURCES = 14;
  // Best first, but never more than 2 results from one site so the answer rests on a broad part of the web.
  const ranked = () => {
    const perDomain = new Map<string, number>();
    const out: any[] = [];
    for (const x of [...read].sort((a, b) => b.score - a.score || String(b.date || '').localeCompare(String(a.date || '')))) {
      const n = perDomain.get(x.domain) || 0;
      if (n >= 2) continue;
      perDomain.set(x.domain, n + 1);
      out.push(x);
      if (out.length >= MAX_SOURCES) break;
    }
    return out;
  };
  const dev = /\b(github|gitlab|repo(sitory)?|npm|pypi|pip install|library|framework|package|sdk|open.?source|stack ?overflow|exception|stack trace|compile[dr]?|typescript|python|javascript|rust|golang|docker|kubernetes)\b/i.test(q0);
  const forum = /\b(forum|reddit|discussion|thread|opinions?|reviews?|recommend(ation)?s?|vs\.?|versus|experience|advice|troubleshoot|not (working|rising)|help)\b|פורום|דעות|המלצות|ביקורות/i.test(q0);
  // BUI-50: verifyEvidence is CPU work; with parallel rounds it ran dozens of times per second and blocked the event
  // loop for seconds. Recompute only when the evidence changed.
  let snapKey = '';
  let snapVal: ReturnType<typeof verifyEvidence> | null = null;
  const snapshot = () => {
    const k = read.length + '|' + read.reduce((a, x) => a + (x.snippetOnly ? 1 : 2), 0) + '|' + (grounded ? 1 : 0);
    if (snapVal && k === snapKey) return snapVal;
    snapKey = k;
    snapVal = verifyEvidence(question, ranked(), grounded, tf, 0);
    return snapVal;
  };
  const strongEnough = (c: ReturnType<typeof verifyEvidence>) => (c.agreeing.length >= 3 && !c.conflict) || (c.confidence === 'likely' && c.agreeing.length >= 1 && read.length >= 6);

  const dbg = (m: string) => { if (process.env.LZ_LC_DEBUG === '1') console.log(`[search-debug] +${Date.now() - t0}ms ${m}`); };
  const runRound = async (q: string, round: number) => {
    if (stop) return;
    dbg('round start ' + q.slice(0, 40));
    tried.push(q);
    emit({ type: 'round', round, query: q });
    const collected: Hit[] = [];
    const pending: Promise<any>[] = [];
    let launched = 0;
    const launch = (h: Hit) => {
      const key = h.url.replace(/#.*$/, '').replace(/\/$/, '');
      if (stop || !h.url || seen.has(key) || launched >= 10 || totalLaunched >= 14 || left() < 400 || JUNK_URL.test(h.url)) return;
      seen.add(key); launched++; totalLaunched++;
      emit({ type: 'visit', url: h.url, domain: domainOf(h.url), engine: h.engine });
      pending.push(readPage(h.url, question, Math.min(PAGE_MS, Math.max(600, left()))).then((pg) => {
        if (!pg) { emit({ type: 'skip', url: h.url }); return; }
        const adj = timeframeAdjust(pg.score, pg.date, pg.text, tf, nowYear);
        const src = { url: h.url, domain: domainOf(h.url), title: pg.title || h.title, engine: h.engine, score: adj.score, rawScore: pg.score, date: pg.date, dateNote: adj.note, snippet: pg.passage, text: pg.passage + '\n' + pg.text.slice(0, 1400), ms: pg.ms, round };
        const prev = read.findIndex((x) => x.snippetOnly && x.url === h.url);
        if (prev >= 0) read.splice(prev, 1);
        read.push(src);
        emit({ type: 'source', source: { ...src, text: undefined } });
        const c = snapshot();
        emit({ type: 'consensus', ...c, round, live: true });
        if (c.agreeing.length >= 3 && !c.conflict) stop = true;
      }));
    };
    // Whole-web search: every engine reports as soon as it lands and its pages are read straight away. Google News is only a
    // supplement (recent-news questions, or to top up a thin result list); it never replaces the web results.
    // Google HTML scraping is skipped here: it is blocked from many IPs and would delay first tokens.
    const hitKeys = new Set<string>();
    const keyOf = (u: string) => u.replace(/#.*$/, '').replace(/\/$/, '');
    const onWeb = (hits: Hit[]) => {
      const fresh = hits.filter((h) => h.url && !hitKeys.has(keyOf(h.url)) && hitKeys.add(keyOf(h.url)));
      if (!fresh.length) return;
      collected.push(...fresh);
      emit({ type: 'results', count: fresh.length, engine: fresh[0].engine });
      if (!stop) fresh.slice(0, 4).forEach(launch);
    };
    let useFallback = !gAvail;
    if (gAvail && round === 0 && q === q0) {
      const gh = await Promise.race([groundingP, new Promise<Hit[]>((r) => setTimeout(() => r([]), Math.max(800, left() - 1200)))]);
      if (googleOk && gh.length) {
        useFallback = false;
        if (googleQueries.length > 1) emit({ type: 'plan', queries: googleQueries.filter((x) => x.toLowerCase() !== q0.toLowerCase()).slice(0, 3) });
        onWeb(gh.map((h, i) => ({ ...h, rank: i })));
      }
      // person results (name-checked), waited for when this is a person question
      const plan1 = await Promise.race([planP, new Promise<null>((r) => setTimeout(() => r(null), 50))]).catch(() => null);
      if (plan1 && (plan1 as any).person) {
        const ph = await Promise.race([personP, new Promise<Hit[]>((r) => setTimeout(() => r([]), Math.max(300, left() - 1200)))]);
        if (ph.length) { useFallback = false; onWeb(ph); }
      }
      // stronger model: wait longer for it when the fast one found little
      const g1b = await Promise.race([google1bP, new Promise<Hit[]>((r) => setTimeout(() => r([]), Math.max(300, left() - (collected.length >= 3 ? 1800 : 900))))]);
      if (g1b.length) onWeb(g1b.map((h, i) => ({ ...h, rank: i })));
      const g2 = await Promise.race([google2P, new Promise<Hit[]>((r) => setTimeout(() => r([]), Math.max(300, left() - 1600)))]);
      if (g2.length) onWeb(g2.map((h, i) => ({ ...h, rank: i + 1 })));
      // Thin result (one site or nothing): one broader Google query, never the old engines while Google works.
      const doms = new Set(collected.map((h) => domainOf(h.url).replace(/^[a-z]{2}\./, '')));
      if (doms.size < 3 && !stop) {
        const g3 = await Promise.race([google3P, new Promise<null>((r) => setTimeout(() => r(null), Math.max(300, left() - 1500)))]);
        console.log(`[search] google#3 (broader) ${g3 ? g3.ms + 'ms hits=' + g3.hits.length : 'none'}`);
        if (g3?.hits.length) onWeb(g3.hits.map((h, i) => ({ ...h, rank: i + 2 })) as Hit[]);
        if (g3?.text && g3.text.length > 120) grounded = (grounded ? grounded + '\n\n' : '') + g3.text;
      }
      // Google itself down (not just few results): then, and only then, the other engines.
      if (!collected.length && googleSearchStatus.code !== 200) useFallback = true;
    }
    const newsP = useFallback || tf.wantsLatest ? googleNews(q, Math.min(2200, left()), tf.wantsLatest) : Promise.resolve([] as Hit[]);
    const webP = !useFallback ? Promise.resolve([] as string[]) : streamWebHits(q, { timeoutMs: Math.min(3200, Math.max(1200, left() - 2500)), dev, forum }, (hits, engine) => {
      onWeb(hits.map((h) => ({ url: h.url, title: h.title, snippet: h.snippet, engine: h.engine || engine, rank: h.rank })));
    }).catch(() => [] as string[]);
    // Grounding links (when Gemini answered in time) are real web pages as well.
    {
      // Do not sit out slow engines: once there are plenty of hits (and the fast engines had their chance) move on.
      let done = false; webP.then(() => { done = true; });
      const tw = Date.now();
      while (!done && !stop && !(collected.length >= 12 && Date.now() - tw > 2000) && left() > 2500) await new Promise((r) => setTimeout(r, 60));
    }
    dbg(`hits ${collected.length} stop=${stop}`);
    if (!stop) [...collected].sort((a, b) => a.rank - b.rank).forEach(launch);
    const waitStart = Date.now();
    let pendingLeft = pending.length;
    pending.forEach((p) => p.finally(() => { pendingLeft--; }));
    while (pendingLeft > 0 && !stop && left() > 200 && Date.now() - waitStart < (useFallback ? PAGE_MS + 500 : 1100)) {
      await new Promise((r) => setTimeout(r, 90));
      if (strongEnough(snapshot())) stop = true;
    }
    // Drop stragglers after an early stop; do not wait out their full timeout.
    if (pendingLeft) await Promise.race([Promise.all(pending), new Promise((r) => setTimeout(r, stop ? 80 : 300))]);

    dbg(`pages done pendingLeft=${pendingLeft} read=${read.length}`);
    // Results whose page could not be read (bot walls, slow sites, JS-only pages) are still real results: keep them with the
    // search engine's own snippet so the user sees a broad list, scored lower than pages that were actually read.
    const readUrls = new Set(read.map((x) => keyOf(x.url)));
    for (const h of collected) {
      if (readUrls.has(keyOf(h.url))) continue;
      const nd = '';
      let base = Math.min(h.engine === 'Web' ? 50 : h.engine === 'Google' ? 72 : 58, scorePage(question, h.title, h.title + '. ' + h.snippet).score + (h.engine === 'Google' ? 15 : 0));
      if (g1Urls.has(h.url)) base = Math.max(base, /linkedin\.com|facebook\.com/.test(h.url) ? 66 : 55);
      const adj = timeframeAdjust(base, nd, h.title + ' ' + h.snippet, tf, nowYear);
      const src = { url: h.url, domain: domainOf(h.url), title: h.title, engine: h.engine, score: adj.score, rawScore: base, date: nd, dateNote: adj.note, snippet: h.snippet || h.title, text: `${h.title}. ${h.snippet}`, ms: 0, round, snippetOnly: true };
      readUrls.add(keyOf(h.url));
      read.push(src);
      emit({ type: 'source', source: { ...src, text: undefined } });
    }
    // Supplement with news only when the question is about recent events, or when the web list is still thin.
    const news = await Promise.race([newsP, new Promise<Hit[]>((r) => setTimeout(() => r([]), Math.max(0, Math.min(600, left()))))]).catch(() => [] as Hit[]);
    const needMore = Math.max(0, 8 - read.length);
    const takeNews = tf.wantsLatest ? 5 : Math.min(5, needMore);
    for (const h of news.slice(0, takeNews)) {
      const key = 'news:' + h.title;
      if (seen.has(key)) continue;
      seen.add(key);
      const nd = parseRssDate(h.snippet);
      const sc = timeframeAdjust(Math.min(70, scorePage(question, h.title, h.title + '. ' + h.snippet).score), nd, h.title + ' ' + h.snippet, tf, nowYear);
      const src = { url: h.url, domain: (h.snippet.split(' — ').pop() || 'news').trim(), title: h.title, engine: 'News', score: sc.score, date: nd, dateNote: sc.note, snippet: `${h.title} (${h.snippet})`, text: `${h.title} (${h.snippet})`, ms: 0, round };
      read.push(src);
      emit({ type: 'source', source: { ...src, text: undefined } });
    }
    if (news.length) emit({ type: 'results', count: news.length, engine: 'News' });
    dbg('round end ' + q.slice(0, 40));
  };

  // Grounding may still arrive; never block the first-token clock on it.
  let round = 0;
  // BUI-50: evidence gathering has a hard deadline so the answer starts streaming within ~4-5s (deep search: ~10s).
  const evidenceMs = Math.min(budget, (opts.budgetMs || 0) > 9000 ? 10_000 : gAvail ? 7000 : 4300) - (Date.now() - t0);
  const evidenceTimer = setTimeout(() => { stop = true; }, Math.max(1500, evidenceMs));
  const plannedRounds = planP.then(async (plan) => {
    if (gAvail) { await Promise.race([groundingP, new Promise((r) => setTimeout(r, Math.max(0, left() - 2500)))]); if (googleOk || googleSearchStatus.code === 200) return; }
    if (!plan || stop) return;
    const extra = plan.queries.filter((x) => x && x.toLowerCase() !== q0.toLowerCase()).slice(0, 2);
    if (extra.length) emit({ type: 'plan', queries: extra });
    await Promise.all(extra.map((x) => (left() > 2200 && !stop ? runRound(x, 0) : Promise.resolve())));
  });
  await Promise.all([runRound(q0, round), Promise.race([plannedRounds, new Promise((r) => setTimeout(r, Math.max(1500, evidenceMs) + 200))])]);
  await Promise.race([groundingP, new Promise((r) => setTimeout(r, 150))]);
  let consensus = snapshot();
  emit({ type: 'consensus', ...consensus, round });
  const found = () => (consensus.agreeing.length >= 2 && !consensus.conflict) || consensus.confidence === 'likely';
  while (!googleOk && !(gAvail && googleSearchStatus.code === 200) && !found() && !stop && left() > 2800 && round < 1 && !opts.signal?.aborted && read.length < 8) {
    round++;
    const qs = await refineQueries(q0, ranked().slice(0, 3).map((s) => s.snippet), tried);
    emit({ type: 'refine', queries: qs });
    for (const q of qs.slice(0, 1)) { if (left() < 2000 || stop) break; await runRound(q, round); }
    consensus = snapshot();
    emit({ type: 'consensus', ...consensus, round });
  }
  clearTimeout(evidenceTimer);
  stop = true;
  // BUI-50: never pad the answer with pages that are not about the question (score ~0: e.g. an unrelated encyclopedia entry)
  const plan0 = await Promise.race([planP, Promise.resolve(null)]).catch(() => null);
  const terms = keyTerms([q0, ...((plan0 && plan0.queries) || [])]);
  const need = Math.min(2, keyTerms([q0]).length || 1);
  // Results Google cited for the question itself are trusted; results of the extra/broader queries must mention the
  // question's own key terms (or every word of its English transliteration), so a name nobody wrote about gets no padding.
  const pe0 = plan0 && (plan0 as any).person;
  // person: the surname (last word) of any spelling must appear; with the first name when it is there too
  const personNames: string[][] = pe0 ? [...(pe0.en || []), pe0.he].filter(Boolean).map((v: string) => normQ(v).trim().split(/\s+/).filter((w) => w.length >= 2).slice(-1)) : [];
  const q0Terms = keyTerms([q0]);
  const latinAlt = ((plan0 && plan0.queries) || []).find((x: string) => /^[^\u0590-\u05FF]*[a-z][^\u0590-\u05FF]*$/i.test(x || '') && /[\u0590-\u05FF]/.test(q0));
  const altTerms = latinAlt ? keyTerms([latinAlt]) : [];
  const relevant = (x: any) => {
    if (JUNK_URL.test(String(x.url || ''))) return false;
    if (personNames.length) {
      const hayP = normQ(`${x.title} ${x.snippet} ${String(x.text || '').slice(0, 4000)} ${x.url}`).replace(/\s+/g, ' ');
      return personNames.some((ws) => ws.every((w) => hayP.includes(w)));
    }
    if (g1Urls.has(x.url) || g1Urls.has(String(x.url || '').replace(/#.*$/, '').replace(/\/$/, ''))) return true;
    if (!terms.length) return true;
    const hay = normQ(`${x.title} ${x.snippet} ${String(x.text || '').slice(0, 2500)} ${x.url}`);
    const hit = (gs: string[][]) => gs.filter((g) => g.some((t) => hay.includes(t))).length;
    return hit(q0Terms) >= need || (altTerms.length > 0 && hit(altTerms) >= Math.min(2, altTerms.length));
  };
  const sources = ranked().filter((x) => (x.score || 0) >= 18 && relevant(x));
  if (process.env.LZ_LC_DEBUG === '1' || true) console.log(`[search] sources kept ${sources.length}/${read.length} engines=${JSON.stringify([...new Set(read.map((x) => x.engine))])}`);
  for (const x of sources) Object.assign(x, scoreSourceTrust(x.url, x.engine, x.title, x.snippet, question));
  for (const x of sources) if (x.date && !String(x.text).startsWith("(published")) x.text = `(published ${x.date}) ` + x.text;
  const today = tf.today;
  const likely = consensus.confidence === 'likely';
  const rules =
    `TODAY'S DATE: ${today}. Treat anything after this date as the future and anything dated before it as past.\n` +
    `RULES FOR THIS ANSWER:\n` +
    `1. LATEST WINS: when sources differ, the most recently dated source about the exact event/period asked wins. Ignore results about an older edition or year than the question asks about${tf.year ? ` (the question is about ${tf.year}; a result from an earlier year is NOT an answer)` : ''}.\n` +
    `2. State what the sources say plainly and cite them. Never label the answer "unconfirmed" or "לא מאומת" and never add confidence labels. If sources conflict, say so in one short sentence and name the competing claims with their [n].\n` +
    `3. Cite sources as plain [n] markers only — never 【】, never [1†date], never daggers or dates inside the brackets. Mention the date of the key source in words outside the marker.\n` +
    `4. Do not add specific facts (the minute a goal was scored, exact counts, crowd size, extra titles, dollar-and-cent prices) unless those exact details appear in the sources below. If a detail is not in the passages, leave it out. Do not guess.\n` +
    `EVIDENCE CHECK (computed from the pages just read): ${consensus.summary}`;
  const context =
    rules + '\n\n' +
    (grounded ? `LIVE GOOGLE SEARCH GROUNDED BRIEF:\n${grounded.slice(0, 3000)}\n\n` : '') +
    (sources.length ? `LIVE WEB RESULTS (pages read just now, ${today}; relevance-scored, dated when the page says so):\n` + sources.map((s, i) => `[${i + 1}] ${s.title} — ${s.url} (relevance ${s.score}%${s.date ? ', published ' + s.date : ''}${s.dateNote ? ', ' + s.dateNote : ''})\n${s.snippet}`).join('\n\n') : '');
  // Start writing the answer as soon as the evidence is ready, and stream it to the client.
  emit({ type: 'evidence', ms: Date.now() - t0, sources: sources.length });
  const draft = await streamDraft(question, sources, consensus, rules, emit, opts.signal, grounded);
  emit({ type: 'draft', text: draft });
  return { sources, grounded, context, brief: rules, draft, consensus, rounds: round + 1, queries: tried, answerFound: (consensus.agreeing.length >= 2 && !consensus.conflict) || likely || !!grounded, elapsedMs: Date.now() - t0 };
}


/**
 * Do 2+ high-score, in-timeframe sources agree? Deterministic (so repeated runs give the same verdict):
 * sources agree when their title+best passage share several salient tokens (numbers / names) beyond the question's own words.
 * A second, equally strong cluster of sources that does not overlap the first is reported as a possible conflict.
 */
function verifyEvidence(question: string, sources: any[], _grounded: string, tf: ReturnType<typeof questionTimeframe>, _timeoutMs?: number) {
  const qset = new Set(terms(question));
  const STOPT = /^(world|cup|fifa|final|wikipedia|news|sports|the|and|from|with|this|that|have|been|were|will|after|their|more|about|says|said|live|update|updates|latest|today|breaking)$/;
  const sig = (x: any) => new Set((String(x.title + ' ' + x.snippet).match(/\b\d[\d,.:–-]*\d\b|\b\d\b|\b[A-Z][a-zA-Z]{3,}\b/g) || []).map((t) => t.toLowerCase()).filter((t) => !qset.has(t) && !STOPT.test(t)));
  const top = sources.map((s, i) => ({ i: i + 1, s, k: sig(s) })).filter((x) => x.s.score >= 60 && !/older than|different year|stale/.test(x.s.dateNote || '')).slice(0, 8);
  const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((k) => b.has(k)).length;
  const cluster = (anchor: typeof top[0], pool: typeof top) => pool.filter((x) => x === anchor || overlap(anchor.k, x.k) >= 3);
  const base = { agreeing: [] as number[], conflict: false, claim: '', conflictNote: '', confidence: 'low', summary: 'No two high-relevance, in-timeframe sources agree yet; report plainly what the sources do say, with citations.' };
  if (!top.length) return base;
  const c1 = cluster(top[0], top);
  const rest = top.filter((x) => !c1.includes(x));
  const c2 = rest.length ? cluster(rest[0], rest) : [];
  const claim = String(top[0].s.snippet || top[0].s.title).slice(0, 200);
  if (c1.length < 2) {
    const s0 = top[0].s;
    const recent = !s0.date || +s0.date.slice(0, 4) >= (tf.year || nowYearOf(tf) - 1);
    const quality = s0.score >= 70 && !/older than|different year|stale/.test(s0.dateNote || '');
    if (quality && recent) {
      return { agreeing: [top[0].i], conflict: false, claim, conflictNote: '', confidence: 'likely', summary: `One high-quality, on-topic source ([${top[0].i}]${s0.date ? ', published ' + s0.date : ''}, relevance ${s0.score}%) supports this. Treat it as LIKELY, not fully settled; attribute it to that source and do not invent extra details.` };
    }
    return { ...base, claim, summary: `Only one source ([${top[0].i}]) is on topic, and it is not strong or recent enough to call likely. Report plainly what that source says, citing it.` };
  }
  const agreeing = c1.map((x) => x.i);
  // conflict only when both clusters carry concrete numbers (scores, prices, counts) and those numbers do not overlap at all
  const nums = (c: typeof top) => new Set(c.flatMap((x) => [...x.k].filter((t) => /\d/.test(t) && !/^(19|20)\d{2}$/.test(t))));
  const n1 = nums(c1), n2 = nums(c2);
  const conflict = c2.length >= 2 && c2[0].s.score >= 75 && n1.size > 0 && n2.size > 0 && ![...n2].some((t) => n1.has(t));
  const newest = (c: typeof top) => c.map((x) => x.s.date || '').sort().pop() || '';
  const latestC2 = conflict && newest(c2) > newest(c1);
  const conflictNote = conflict ? `a separate group of sources [${c2.map((x) => x.i).join('], [')}] says something different${latestC2 ? ' and is more recent' : ''}` : '';
  const summary = `${agreeing.length} high-relevance sources agree [${agreeing.join('], [')}]${newest(c1) ? ` (newest ${newest(c1)})` : ''}.` + (conflict ? ` POSSIBLE CONFLICT: ${conflictNote}. Compare them, let the most recent valid one win, and mention the disagreement in one short sentence.` : ' No competing group of sources found.');
  return { agreeing, conflict, claim, conflictNote, confidence: agreeing.length >= 3 ? 'high' : 'medium', summary };
}


function nowYearOf(tf: ReturnType<typeof questionTimeframe>) { return +(tf.today || '').slice(0, 4) || new Date().getFullYear(); }

function cleanCiteMarks(text: string) {
  return String(text || '')
    .replace(/【\s*(\d{1,2})(?:\s*[^】]*)?】/g, '[$1]')
    .replace(/\[(\d{1,2})[†‡*][^\]]*\]/g, '[$1]')
    .replace(/\[(\d{1,2})\s*[|:,]\s*[^\]]+\]/g, '[$1]');
}

/** BUI-50: detailed answer streamed token-by-token on the fast lane as soon as the evidence is ready. */
async function streamDraft(question: string, sources: any[], _consensus: any, rules: string, emit: (e: SearchEvent) => void, signal?: AbortSignal, grounded = '') {
  if (!sources.length && !grounded) return '';
  const list = sources.map((s, i) => `[${i + 1}] ${s.title} — ${s.url}${s.date ? ' (published ' + s.date + ')' : ''}\n${String(s.text || s.snippet || '').slice(0, 900)}`).join('\n\n');
  const he = /[\u0590-\u05FF]/.test(question);
  const sys = rules + `\nWrite in ${he ? 'Hebrew' : 'the language of the question'}. Start with a direct 1-2 sentence answer. Then give a detailed, well-organized answer with everything useful the sources say: short ## headings or bullet points, names, numbers, dates, places, and context the user would want next. Cite facts as [1], [2] right after them (plain square brackets only). Do not invent details that are not in the sources. Do not write labels like "unconfirmed", "לא מאומת" or confidence notes. No preamble about searching.`;
  const msgs = [{ role: 'system', content: sys }, { role: 'user', content: `Question: ${question}\n\nSources (read just now):\n${list}` + (grounded ? `\n\nSEARCH RESULTS SUMMARY (facts taken from the result pages above; use them and cite the matching [n]):\n${grounded.slice(0, 3500)}` : '') }];
  let text = '';
  let pend = '';
  const flush = () => { if (pend) { emit({ type: 'token', text: pend }); pend = ''; } };
  try {
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const r: any = await streamChatFastLane({
      messages: msgs, maxTokens: 1300, temperature: 0.15, signal: ctl.signal,
      onDelta: (d: string) => { text += d; pend += d; if (pend.length >= 24 || /\n/.test(pend)) flush(); },
      firstTokenTimeoutMs: 2500, totalTimeoutMs: 20_000, overallBudgetMs: 20_000, minCharsPerSec: 40, autoContinueRounds: 1,
      chainName: 'search-draft', userText: question,
    } as any);
    flush();
    signal?.removeEventListener('abort', onAbort);
    if (process.env.LZ_LC_DEBUG === '1') console.log(`[search-debug] draft lane ok=${!!r?.ok} chars=${text.length} rtext=${String(r?.text || '').length} err=${String(r?.error || r?.reason || '').slice(0, 120)}`);
    if (!text && r?.text) text = String(r.text);
  } catch {}
  if (signal?.aborted) return '';
  if (!text.trim()) {
    // fallback: one non-streamed call on the keyed chain
    try {
      const { callKeyedAiChain } = await import('./aiKeyChain.ts');
      const out: any = await callKeyedAiChain({ messages: msgs, maxTokens: 1100, temperature: 0.1, purpose: 'fast', timeoutMs: 8000 });
      text = String(out?.text || '');
      if (text) emit({ type: 'token', text });
    } catch {}
  }
  return cleanCiteMarks(text.replace(/<think>[\s\S]*?<\/think>/g, '').trim());
}

// ------------------------------------------------------------------ Site agent
let agentSession: { id: string; ctl: AbortController; startedAt: number } | null = null;
const MAX_STEPS = 14;
const SESSION_MS = 150_000;

const OBSERVE_JS = `(() => {
  const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < innerHeight * 2.5 && s.visibility !== 'hidden' && s.display !== 'none'; };
  document.querySelectorAll('[data-lz-i]').forEach(e => e.removeAttribute('data-lz-i'));
  const els = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[contenteditable=true]')].filter(vis).slice(0, 70);
  const out = els.map((e, i) => { e.setAttribute('data-lz-i', String(i)); const t = (e.innerText || e.value || e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.getAttribute('title') || e.getAttribute('name') || '').replace(/\\s+/g, ' ').trim().slice(0, 70); return i + ':' + e.tagName.toLowerCase() + (e.type ? '[' + e.type + ']' : '') + ' ' + JSON.stringify(t) + (e.href ? ' -> ' + String(e.href).slice(0, 80) : ''); });
  return { url: location.href, title: document.title, elements: out.join('\\n'), text: (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').slice(0, 2500) };
})()`;

async function decide(task: string, obs: any, history: string[]): Promise<any> {
  const { callKeyedAiChain } = await import('./aiKeyChain.ts');
  const sys = `You control a real web browser to complete the user's task. Each turn you get the page URL, title, visible text and a numbered list of interactive elements. Reply with ONE JSON action:
{"thought":"short reason","action":"goto|click|fill|press|scroll|back|wait|done","index":<element number for click/fill>,"text":"<text to type for fill>","url":"<for goto>","key":"Enter|Tab|Escape (for press)","answer":"<for done: the result / what you found, in the user's language>"}
Rules: never type passwords, card numbers or one-time codes; never buy, pay, delete, or send messages/forms on the user's behalf without an explicit instruction in the task; if a login, payment or captcha is required, stop with done and explain. Use "done" as soon as the task is complete: if the VISIBLE TEXT already contains what the task asks for (e.g. a list, price, headline), reply done immediately with the full answer instead of clicking. Never invent URLs or visit placeholder sites (example.com); only goto URLs from the task or the page. Do not repeat an action that already failed. Prefer fill then press Enter for search boxes.`;
  const user = `TASK: ${task}\n\nSTEPS SO FAR:\n${history.slice(-8).join('\n') || '(none)'}\n\nURL: ${obs.url}\nTITLE: ${obs.title}\nELEMENTS:\n${obs.elements}\n\nVISIBLE TEXT:\n${obs.text}`;
  const r = await callKeyedAiChain({ messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], json: true, maxTokens: 400, temperature: 0.1, purpose: 'fast', timeoutMs: 9000 });
  const raw = String(r?.text || '').replace(/^```(json)?\s*|```\s*$/g, '');
  const m = raw.match(/\{[\s\S]*\}/);
  return m ? JSON.parse(m[0]) : { action: 'done', answer: '' };
}

export async function runSiteAgent(startUrl: string, task: string, emit: (e: SearchEvent) => void, signal: AbortSignal) {
  inUse++;
  let ctx: any = null;
  const t0 = Date.now();
  const steps: string[] = [];
  try {
    const b = await getBrowser();
    ctx = await b.newContext({ userAgent: UA, viewport: { width: 1100, height: 700 }, deviceScaleFactor: 1, acceptDownloads: false, serviceWorkers: 'block', locale: 'en-US' });
    await guardContext(ctx);
    const page = await ctx.newPage();
    page.on('dialog', (d: any) => d.dismiss().catch(() => {}));
    page.on('popup', async (p: any) => { try { await p.close(); } catch {} });
    const shot = async (label: string) => {
      try {
        const buf: Buffer = await page.screenshot({ type: 'jpeg', quality: 55, timeout: 4000 });
        emit({ type: 'frame', label, url: page.url(), img: 'data:image/jpeg;base64,' + buf.toString('base64') });
        return buf;
      } catch { return null; }
    };
    // live frames while waiting for slow pages
    let ticking = true;
    const ticker = (async () => { while (ticking && !signal.aborted) { await new Promise((r) => setTimeout(r, 1400)); if (ticking) await shot('live'); } })();
    const step = (txt: string) => { steps.push(txt); emit({ type: 'step', n: steps.length, text: txt }); };
    if (!(await isPublicUrl(startUrl))) throw new Error('That address is not reachable from here.');
    step(`Opening ${domainOf(startUrl)}`);
    await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
    await page.waitForTimeout(800);
    await shot('opened');
    let answer = '';
    for (let i = 0; i < MAX_STEPS; i++) {
      if (signal.aborted || Date.now() - t0 > SESSION_MS) { step('Time limit reached'); break; }
      const obs = await page.evaluate(OBSERVE_JS).catch(() => ({ url: page.url(), title: '', elements: '', text: '' }));
      let a: any;
      try { a = await decide(task, obs, steps); } catch { step('Planner unavailable, stopping'); break; }
      const target = typeof a.index === 'number' ? page.locator(`[data-lz-i="${a.index}"]`).first() : null;
      try {
        if (a.action === 'done') { answer = String(a.answer || ''); step('Done' + (a.thought ? ': ' + String(a.thought).slice(0, 120) : '')); break; }
        else if (a.action === 'goto' && a.url) { const u = new URL(String(a.url), page.url()).href; if (!(await isPublicUrl(u))) { step('Blocked a private address'); continue; } step(`Go to ${u.slice(0, 90)}`); await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 15_000 }); }
        else if (a.action === 'click' && target) { const label = (await target.innerText({ timeout: 800 }).catch(() => '') || '').trim().slice(0, 50); step(`Click ${label ? '"' + label + '"' : '#' + a.index}`); await target.click({ timeout: 5000 }); }
        else if (a.action === 'fill' && target) {
          const type = await target.getAttribute('type').catch(() => '');
          if (type === 'password' || /\b\d{13,19}\b/.test(String(a.text || ''))) { step('Refused to type a password or card number'); continue; }
          step(`Type "${String(a.text || '').slice(0, 60)}"`); await target.fill(String(a.text || ''), { timeout: 5000 });
        }
        else if (a.action === 'press') { step(`Press ${a.key || 'Enter'}`); await page.keyboard.press(String(a.key || 'Enter')); }
        else if (a.action === 'scroll') { step('Scroll down'); await page.mouse.wheel(0, 650); }
        else if (a.action === 'back') { step('Go back'); await page.goBack({ timeout: 8000 }).catch(() => {}); }
        else { step('Wait'); }
      } catch (e: any) { step(`That step failed (${String(e?.message || e).split('\n')[0].slice(0, 80)})`); }
      await page.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {});
      await page.waitForTimeout(700);
      await shot('step ' + steps.length);
    }
    ticking = false;
    await ticker.catch(() => {});
    const finalBuf = await shot('final');
    return { answer, steps, finalUrl: page.url(), finalShot: finalBuf ? 'data:image/jpeg;base64,' + finalBuf.toString('base64') : '', elapsedMs: Date.now() - t0 };
  } finally {
    try { await ctx?.close(); } catch {}
    release();
  }
}

// ------------------------------------------------------------------ routes
type GetUser = (req: express.Request) => any;
function sse(res: any) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  return (o: any) => { try { res.write(`data: ${JSON.stringify(o)}\n\n`); } catch {} };
}
export function registerSearchAgentRoutes(app: express.Express, deps: { getAuthUser: GetUser }) {
  // BUI-50: health of the primary search backend (no secrets; generic wording)
  app.get('/api/search2/status', (_req: any, res: any) => { res.setHeader('Cache-Control', 'no-store'); res.json({ primary: { available: googleSearchAvailable(), ...googleSearchStatus } }); });
  app.post('/api/search2/stream', async (req: any, res: any) => {
    const q = String(req.body?.query || '').trim().slice(0, 500);
    if (!q) return res.status(400).json({ error: 'query required' });
    try { const { enforceCounter } = await import('./batch1126.ts'); if (!enforceCounter(req, res, deps.getAuthUser, 'searchesDay')) return; } catch {}
    const send = sse(res);
    const ctl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
    try {
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6).map((m: any) => ({ role: String(m?.role || ''), content: String(m?.content || '').slice(0, 1200) })) : [];
      const out = await deepSearch(q, send, { budgetMs: Number(req.body?.budgetMs) || (req.body?.deep ? 15_000 : 8_000), signal: ctl.signal, history });
      send({ type: 'done', ...out, sources: out.sources.map((s: any) => ({ ...s, text: String(s.text || '').slice(0, 1800) })) });
    } catch (e: any) {
      send({ type: 'error', error: 'Search is busy, try again.' });
    } finally { try { res.end(); } catch {} }
  });

  app.get('/api/agent/status', (_req, res) => res.json({ ok: true, ...browserStatus() }));

  app.post('/api/agent/run', async (req: any, res: any) => {
    const u = deps.getAuthUser(req);
    if (!u) return res.status(401).json({ error: 'Sign in to use the site agent.' });
    let url = String(req.body?.url || '').trim();
    const task = String(req.body?.task || '').trim().slice(0, 1500);
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
    if (!url || !task) return res.status(400).json({ error: 'url and task required' });
    if (agentSession) return res.status(409).json({ error: 'The site agent is busy with another session. Try again in a minute.', code: 'AGENT_BUSY' });
    const ctl = new AbortController();
    agentSession = { id: Math.random().toString(36).slice(2), ctl, startedAt: Date.now() };
    const send = sse(res);
    res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
    try {
      const out = await runSiteAgent(url, task, send, ctl.signal);
      send({ type: 'done', ...out });
    } catch (e: any) {
      send({ type: 'error', error: String(e?.message || 'The site agent could not finish.').slice(0, 200) });
    } finally {
      agentSession = null;
      try { res.end(); } catch {}
    }
  });
}
