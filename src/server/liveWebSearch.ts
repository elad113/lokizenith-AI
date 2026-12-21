import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { RawSourceInput, VerifiedSource } from '../utils/sourceCredibility.ts';
import { chainGenAI } from './geminiChain.ts';
import { collectProviderKeys, chainCooldowns } from './aiKeyChain.ts';
import {
  extractGeminiGroundingSources,
  mergeAndDiversifyWebResults,
  parseDuckDuckGoHtml,
  parseRssSearchItems,
  publicSearchEngineLabel,
} from '../utils/webSearchAndAiUpgrades.ts';

export interface LiveWebSearchOptions {
  query: string;
  limit?: number;
  fast?: boolean;
  deep?: boolean;
  includeGrounding?: boolean;
}

export interface LiveWebSearchResult {
  results: VerifiedSource[];
  sources: VerifiedSource[];
  groundedAnswer: string;
  queriesUsed: string[];
  enginesUsed: string[];
  scannedCount: number;
  uniqueCount: number;
  distinctDomains: number;
  avgTrust: number;
  trustBreakdown: {
    trustable: number;
    reliable: number;
    verify: number;
    low: number;
  };
  elapsedMs: number;
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchTextSafe(url: string, timeoutMs: number, accept = 'text/html,application/xml,text/xml,*/*;q=0.8'): Promise<string> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: accept,
        'Accept-Language': 'he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7',
      },
      redirect: 'follow',
      signal: ctl.signal,
    });
    if (!r.ok) return '';
    return await r.text();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonSafe(url: string, timeoutMs: number): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'LokizenithResearchBot/5.0 (+https://lokizenith.ai)',
        Accept: 'application/json',
      },
      signal: ctl.signal,
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const SEARX_INSTANCES = [
  'https://searx.be/search',
  'https://search.sapti.me/search',
  'https://searxng.site/search',
  'https://searx.tiekoetter.com/search',
  'https://search.bus-hit.me/search',
];

async function runSearxSearch(query: string, timeoutMs: number): Promise<RawSourceInput[]> {
  const qEnc = encodeURIComponent(query);
  const jsons = await Promise.all(
    SEARX_INSTANCES.map((base) => fetchJsonSafe(`${base}?q=${qEnc}&format=json&language=auto&safesearch=0`, timeoutMs)),
  );
  const items: RawSourceInput[] = [];
  const seen = new Set<string>();
  for (const json of jsons) {
    const rows = Array.isArray(json?.results) ? json.results : [];
    for (const it of rows) {
      const url = String(it?.url || it?.href || '').trim();
      const title = String(it?.title || '').trim();
      if (!title || !url || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      items.push({
        title,
        url,
        snippet: String(it?.content || it?.snippet || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220),
        engine: 'Web',
      });
    }
  }
  return items.slice(0, 30);
}


// ---------------------------------------------------------------------------------------------------------
// BUI-26: progressive whole-web engines for the chat search. Every engine reports its hits the moment it lands
// (no all-or-nothing Promise.race), nothing is restricted to news, and a failing engine is simply skipped.
// ---------------------------------------------------------------------------------------------------------
export interface WebHit { url: string; title: string; snippet: string; engine: string; rank: number }

async function fetchText(url: string, timeoutMs: number, init: RequestInit = {}): Promise<string> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.8,he;q=0.6', ...((init.headers as any) || {}) }, redirect: 'follow', signal: ctl.signal });
    if (!r.ok) return '';
    return await r.text();
  } catch { return ''; } finally { clearTimeout(timer); }
}

const clean = (s: unknown, n = 280) => String(s == null ? '' : s).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim().slice(0, n);

/** Parses DuckDuckGo "lite" results (used when the html endpoint is rate limited). */
function parseDdgLite(html: string, max: number): WebHit[] {
  const out: WebHit[] = [];
  const re = /<a[^>]+class=['"]result-link['"][^>]*href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<td[^>]+class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < max) {
    const url = m[1].startsWith('//') ? 'https:' + m[1] : m[1];
    if (/^https?:\/\//i.test(url) && !/duckduckgo\.com/i.test(url)) out.push({ url, title: clean(m[2], 180), snippet: clean(m[3] || '', 280), engine: 'DuckDuckGo', rank: out.length });
  }
  return out;
}

/** Parses Bing's HTML result page (b_algo blocks); redirect links (/ck/a?u=a1<base64>) are decoded to the real address. */
export function parseBingHtml(html: string, max: number): WebHit[] {
  const out: WebHit[] = [];
  const blocks = String(html || '').split(/<li[^>]+class="[^"]*\bb_algo\b[^"]*"[^>]*>/i).slice(1);
  for (const b of blocks) {
    const m = /<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(b);
    if (!m) continue;
    let url = m[1].replace(/&amp;/g, '&');
    try {
      const u = new URL(url, 'https://www.bing.com');
      const enc = u.searchParams.get('u');
      if (/bing\.com$/i.test(u.hostname) && enc && /^a1/.test(enc)) url = Buffer.from(enc.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      else url = u.href;
    } catch { continue; }
    if (!/^https?:\/\//i.test(url) || /(^|\.)bing\.com\//i.test(url.replace(/^https?:\/\//, ''))) continue;
    const sn = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(b);
    out.push({ url, title: clean(m[2], 180), snippet: clean(sn?.[1] || '', 280), engine: 'Bing', rank: out.length });
    if (out.length >= max) break;
  }
  return out;
}

export interface StreamWebOptions {
  timeoutMs: number;
  /** question looks like it wants developer material (repos, packages, errors) */
  dev?: boolean;
  /** question looks like it wants community discussion (forums, reddit, reviews, recommendations) */
  forum?: boolean;
}

/**
 * Query the whole web (general engines + independent small-web index + Wikipedia + opt-in topical APIs) in parallel and
 * hand the hits to `onHits` as each engine lands. Resolves when all engines are done or `timeoutMs` passes.
 */
export async function streamWebHits(query: string, o: StreamWebOptions, onHits: (hits: WebHit[], engine: string) => void): Promise<string[]> {
  const q = String(query || '').trim();
  const he = /[\u0590-\u05FF]/.test(q);
  const qEnc = encodeURIComponent(q);
  const T = Math.max(1200, o.timeoutMs);
  const worked: string[] = [];
  const report = (engine: string, hits: WebHit[]) => {
    const seen = new Set<string>();
    const list = hits.filter((h) => h.url && /^https?:\/\//i.test(h.url) && !seen.has(h.url) && seen.add(h.url));
    if (!list.length) return;
    worked.push(engine);
    onHits(list.map((h, i) => ({ ...h, rank: i })), engine);
  };
  const jobs: Array<Promise<void>> = [];
  const add = (engine: string, fn: () => Promise<WebHit[]>) => { jobs.push(fn().then((h) => report(engine, h)).catch(() => {})); };

  add('DuckDuckGo', async () => {
    // The form POST is not challenged with the "anomaly" bot page nearly as often as the GET url is, so it goes first.
    const form = `q=${qEnc}&b=${he ? '&kl=il-he' : ''}`;
    const post = await fetchText('https://html.duckduckgo.com/html/', T, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://html.duckduckgo.com/', Origin: 'https://html.duckduckgo.com' }, body: form });
    let hits = parseDuckDuckGoHtml(post, 12).map((h, i) => ({ url: h.url || '', title: h.title || '', snippet: h.snippet || '', engine: 'DuckDuckGo', rank: i }));
    if (!hits.length) {
      const get = await fetchText(`https://html.duckduckgo.com/html/?q=${qEnc}${he ? '&kl=il-he' : ''}`, T);
      hits = parseDuckDuckGoHtml(get, 12).map((h, i) => ({ url: h.url || '', title: h.title || '', snippet: h.snippet || '', engine: 'DuckDuckGo', rank: i }));
    }
    if (!hits.length) {
      const lite = await fetchText('https://lite.duckduckgo.com/lite/', T, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `q=${qEnc}${he ? '&kl=il-he' : ''}` });
      hits = parseDdgLite(lite, 12);
    }
    return hits;
  });
  add('Bing', async () => parseBingHtml(await fetchText(`https://www.bing.com/search?q=${qEnc}&count=15&setlang=${he ? 'he' : 'en'}&cc=${he ? 'IL' : 'US'}`, T, { headers: { Accept: 'text/html' } }), 12));
  add('BingRss', async () => {
    const xml = await fetchText(he ? `https://www.bing.com/search?q=${qEnc}&format=rss&count=20&setlang=he&cc=IL` : `https://www.bing.com/search?q=${qEnc}&format=rss&count=20`, T, { headers: { Accept: 'application/rss+xml,application/xml,text/xml,*/*' } });
    return parseRssSearchItems(xml, 'Bing', 12).map((h, i) => ({ url: String(h.url || ''), title: String(h.title || ''), snippet: String(h.snippet || '').replace(/\s*·?\s*\([^)]*\d{4}[^)]*\)\s*$/, ''), engine: 'Bing', rank: i }));
  });
  // Public metasearch instances: each one reports on its own so a dead instance never holds the others back.
  for (const base of SEARX_INSTANCES) {
    add('Web', async () => {
      const j = await fetchJsonSafe(`${base}?q=${qEnc}&format=json&language=auto&safesearch=0`, Math.min(T, 2400));
      return (Array.isArray(j?.results) ? j.results : []).slice(0, 10).map((it: any, i: number) => ({ url: String(it?.url || it?.href || ''), title: clean(it?.title, 180), snippet: clean(it?.content || it?.snippet, 280), engine: 'Web', rank: i }));
    });
  }
  // Independent index of the open / small web (blogs, forums, personal sites, recipes) — free public API.
  add('Marginalia', async () => {
    const j = await fetchJsonSafe(`https://api.marginalia.nu/public/search/${qEnc}?count=10`, T);
    return (Array.isArray(j?.results) ? j.results : []).map((r: any, i: number) => ({ url: String(r?.url || ''), title: clean(r?.title, 180), snippet: clean(r?.description, 280), engine: 'Web', rank: i }));
  });
  add('Wikipedia', async () => {
    const lang = he ? 'he' : /[\u0600-\u06FF]/.test(q) ? 'ar' : 'en';
    const j = await fetchJsonSafe(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=3&srsearch=${qEnc}`, T);
    return (j?.query?.search || []).map((it: any, i: number) => ({ url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(it.title).replace(/ /g, '_'))}`, title: `${it.title} — Wikipedia`, snippet: clean(it.snippet), engine: 'Wikipedia', rank: i }));
  });
  if (o.dev) {
    add('GitHub', async () => {
      const j = await fetchJsonSafe(`https://api.github.com/search/repositories?sort=stars&order=desc&per_page=6&q=${qEnc}`, T);
      return (j?.items || []).map((r: any, i: number) => ({ url: String(r.html_url || ''), title: String(r.full_name || ''), snippet: `${clean(r.description || 'Repository')} · ★ ${r.stargazers_count || 0}`, engine: 'GitHub', rank: i }));
    });
    add('StackOverflow', async () => {
      const j = await fetchJsonSafe(`https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&site=stackoverflow&pagesize=6&q=${qEnc}`, T);
      return (j?.items || []).map((r: any, i: number) => ({ url: String(r.link || ''), title: clean(r.title, 180), snippet: `${r.score || 0} votes · ${r.answer_count || 0} answers · ${(r.tags || []).slice(0, 4).join(', ')}`, engine: 'StackOverflow', rank: i }));
    });
  }
  if (o.forum) {
    add('HackerNews', async () => {
      const j = await fetchJsonSafe(`https://hn.algolia.com/api/v1/search?hitsPerPage=6&query=${qEnc}`, T);
      return (j?.hits || []).filter((h: any) => h?.title || h?.story_title).map((h: any, i: number) => ({ url: String(h.url || `https://news.ycombinator.com/item?id=${h.objectID}`), title: clean(h.title || h.story_title, 180), snippet: clean(h.story_text || h.comment_text || `Hacker News · ${h.points || 0} points`), engine: 'HackerNews', rank: i }));
    });
    add('Reddit', async () => {
      const j = await fetchJsonSafe(`https://www.reddit.com/search.json?limit=6&sort=relevance&q=${qEnc}`, T);
      return (j?.data?.children || []).filter((c: any) => c?.data?.permalink).map((c: any, i: number) => ({ url: `https://www.reddit.com${c.data.permalink}`, title: `${clean(c.data.title, 160)} (r/${c.data.subreddit})`, snippet: clean(c.data.selftext || `r/${c.data.subreddit} · ↑${c.data.score} · ${c.data.num_comments} comments`), engine: 'Reddit', rank: i }));
    });
  }
  await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, T + 300))]);
  return worked;
}

// Google Search grounding has its own (small) free-tier quota. When a key/model
// returns 429 we skip that pair for a while instead of hammering it on every
// search, and we log the cooldown once instead of on every request.
const groundingCoolUntil = new Map<string, number>();
const groundingStrikes = new Map<string, number>();

function isGroundingHot(pairKey: string): boolean {
  const until = groundingCoolUntil.get(pairKey) || 0;
  if (until && until <= Date.now()) groundingCoolUntil.delete(pairKey);
  return until <= Date.now();
}

function coolGroundingPair(pairKey: string, model: string, msg: string): void {
  const strikes = Math.min((groundingStrikes.get(pairKey) || 0) + 1, 6);
  groundingStrikes.set(pairKey, strikes);
  let waitMs = Math.min(5 * 60_000 * 2 ** (strikes - 1), 60 * 60_000);
  const retry = msg.match(/retry(?:Delay)?["':\s]*(?:in\s*)?["']?(\d+(?:\.\d+)?)\s*s/i);
  if (retry) waitMs = Math.max(waitMs, Math.min(Number(retry[1]) * 1000, 60 * 60_000));
  if (/per\s*day|PerDay|daily/i.test(msg)) waitMs = Math.max(waitMs, 60 * 60_000);
  groundingCoolUntil.set(pairKey, Date.now() + waitMs);
  console.warn(`[liveWebSearch] grounding quota hit on ${model}; skipping this key/model for ${Math.round(waitMs / 60_000)}m.`);
}

export async function runGeminiGoogleSearchGrounding(
  query: string,
  isHeb: boolean,
  deep: boolean,
  timeoutMs: number,
): Promise<{ groundedAnswer: string; sources: RawSourceInput[]; queriesUsed: string[] }> {
  const empty = { groundedAnswer: '', sources: [] as RawSourceInput[], queriesUsed: [] as string[] };
  const geminiKeys = collectProviderKeys('gemini');
  if (!geminiKeys.length) return empty;
  const orderedSlots = chainCooldowns.orderHotSlots('gemini', geminiKeys, 'Google Gemini');
  if (!orderedSlots.length) return empty;

  const todayStr = new Date().toISOString().slice(0, 10);
  const prompt = isHeb
    ? `חפש באינטרנט בזמן אמת (תאריך היום: ${todayStr}) במספר רב של אתרים אמינים ומעודכנים עבור השאילתה הבאה וסכם את הממצאים העדכניים והמדויקים ביותר עם עובדות, מספרים, תאריכים ושמות אתרים/מקורות:\n\n"${query}"`
    : `Search the live web (today's date: ${todayStr}) across multiple authoritative and up-to-date websites for the following query, and summarize the most accurate current findings with concrete facts, dates, figures, and sources:\n\n"${query}"`;

  const candidates: Array<{ model: string; useThinking: boolean }> = [
    { model: 'gemini-3-flash-preview', useThinking: true },
    { model: 'gemini-3.1-flash-lite', useThinking: false },
  ];

  const start = Date.now();
  for (const slot of orderedSlots) {
    let ai: GoogleGenAI | null = null;
    for (const cand of candidates) {
      const pairKey = `${slot.slotId}|${cand.model}`;
      if (!isGroundingHot(pairKey)) continue;
      const remaining = timeoutMs - (Date.now() - start);
      if (remaining < 1200) return empty;
      if (!ai) {
        ai = chainGenAI(new GoogleGenAI({
          apiKey: slot.apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        }), slot.apiKey, 'web-grounding');
      }
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        const cfg: any = {
          tools: [{ googleSearch: {} }],
          maxOutputTokens: deep ? 1800 : 1200,
        };
        if (cand.useThinking) {
          cfg.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
        }
        const callPromise = ai.models.generateContent({
          model: cand.model,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: cfg,
        });
        callPromise.catch(() => {});
        const timeoutPromise = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), remaining); });
        const response = await Promise.race([callPromise, timeoutPromise]);
        if (!response) continue;
        groundingStrikes.delete(pairKey);

        const groundedAnswer = String(response.text || '').trim();
        const { sources, queriesUsed } = extractGeminiGroundingSources(response);
        if (groundedAnswer || sources.length > 0) {
          return { groundedAnswer, sources, queriesUsed };
        }
      } catch (err: any) {
        const msg = String(err?.message || err || '');
        if (/\b(401|402|403)\b/.test(msg)) {
          chainCooldowns.coolForHttpStatus(slot.slotId, 402);
          break;
        }
        if (/\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
          coolGroundingPair(pairKey, cand.model, msg);
          continue;
        }
        console.warn(`[liveWebSearch] googleSearch grounding on ${cand.model} failed:`, msg.slice(0, 200));
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  }
  return empty;
}

export async function runLiveMultiSiteWebSearch(opts: LiveWebSearchOptions): Promise<LiveWebSearchResult> {
  const t0 = Date.now();
  const query = String(opts.query || '').trim();
  const limit = Math.max(20, Math.min(Number(opts.limit) || 120, 300));
  const fast = Boolean(opts.fast);
  const deep = Boolean(opts.deep);
  const includeGrounding = opts.includeGrounding !== false;

  if (!query) {
    return {
      results: [],
      sources: [],
      groundedAnswer: '',
      queriesUsed: [],
      enginesUsed: [],
      scannedCount: 0,
      uniqueCount: 0,
      distinctDomains: 0,
      avgTrust: 0,
      trustBreakdown: { trustable: 0, reliable: 0, verify: 0, low: 0 },
      elapsedMs: 0,
    };
  }

  const isHeb = /[\u0590-\u05FF]/.test(query);
  const isAr = /[\u0600-\u06FF]/.test(query);
  const wikiLang = isHeb ? 'he' : isAr ? 'ar' : 'en';
  const qEnc = encodeURIComponent(query);

  const webTimeout = fast ? 3800 : deep ? 8000 : 6200;
  const groundingTimeout = fast ? 5500 : deep ? 11500 : 8500;

  const googleNewsUrl = isHeb
    ? `https://news.google.com/rss/search?q=${qEnc}&hl=he&gl=IL&ceid=IL:he`
    : `https://news.google.com/rss/search?q=${qEnc}&hl=en-US&gl=US&ceid=US:en`;

  const bingRssUrl = isHeb
    ? `https://www.bing.com/search?q=${qEnc}&format=rss&count=25&setlang=he&cc=IL`
    : `https://www.bing.com/search?q=${qEnc}&format=rss&count=25`;

  const ddgHtmlUrl = `https://html.duckduckgo.com/html/?q=${qEnc}`;

  // Launch Google Search Grounding + live multi-engine web/news/knowledge crawlers ALL in parallel
  const [
    groundingRes,
    searxItems,
    ddgHtml,
    bingRss,
    gNewsRss,
    wikiMain,
    wikiEn,
    hn,
    reddit,
    openAlex,
    crossref,
    so,
    gh,
    wikidata,
  ] = await Promise.all([
    includeGrounding
      ? runGeminiGoogleSearchGrounding(query, isHeb, deep, groundingTimeout)
      : Promise.resolve({ groundedAnswer: '', sources: [] as RawSourceInput[], queriesUsed: [] as string[] }),
    runSearxSearch(query, webTimeout),
    (async () => {
      // BUI-26: the form POST is rarely bot-challenged, the GET url often is.
      const post = await fetchText('https://html.duckduckgo.com/html/', webTimeout, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://html.duckduckgo.com/', Origin: 'https://html.duckduckgo.com' }, body: `q=${qEnc}&b=${isHeb ? '&kl=il-he' : ''}` });
      return post && /result__a/.test(post) ? post : fetchTextSafe(ddgHtmlUrl, webTimeout);
    })(),
    fetchTextSafe(bingRssUrl, webTimeout, 'application/rss+xml,application/xml,text/xml,*/*'),
    fetchTextSafe(googleNewsUrl, webTimeout, 'application/rss+xml,application/xml,text/xml,*/*'),
    fetchJsonSafe(
      `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=${fast ? 4 : 8}&srsearch=${qEnc}`,
      webTimeout,
    ),
    wikiLang !== 'en'
      ? fetchJsonSafe(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=${fast ? 3 : 5}&srsearch=${qEnc}`,
          webTimeout,
        )
      : Promise.resolve(null),
    fetchJsonSafe(`https://hn.algolia.com/api/v1/search?hitsPerPage=${fast ? 12 : 30}&query=${qEnc}`, webTimeout),
    fast
      ? Promise.resolve(null)
      : fetchJsonSafe(`https://www.reddit.com/search.json?limit=25&sort=relevance&q=${qEnc}`, webTimeout),
    fast
      ? Promise.resolve(null)
      : fetchJsonSafe(`https://api.openalex.org/works?per-page=25&search=${qEnc}`, webTimeout),
    deep
      ? fetchJsonSafe(`https://api.crossref.org/works?rows=25&query=${qEnc}`, webTimeout)
      : Promise.resolve(null),
    fast
      ? Promise.resolve(null)
      : fetchJsonSafe(
          `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&site=stackoverflow&pagesize=20&q=${qEnc}`,
          webTimeout,
        ),
    fast
      ? Promise.resolve(null)
      : fetchJsonSafe(`https://api.github.com/search/repositories?sort=stars&order=desc&per_page=20&q=${qEnc}`, webTimeout),
    fast
      ? Promise.resolve(null)
      : fetchJsonSafe(
          `https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=${wikiLang}&limit=15&search=${qEnc}`,
          webTimeout,
        ),
  ]);

  const rawResults: RawSourceInput[] = [];
  const enginesSet = new Set<string>();

  const pushAll = (items: RawSourceInput[], engineName: string) => {
    if (!items.length) return;
    enginesSet.add(engineName);
    for (const it of items) rawResults.push(it);
  };

  // 1. Google Search Grounding (highest priority live web sources across the entire internet)
  pushAll(groundingRes.sources, 'Web');
  pushAll(searxItems || [], 'Web');

  // 2. Live Bing Web Search RSS
  pushAll(parseRssSearchItems(bingRss, 'Bing', 25), 'Bing');

  // 3. Live DuckDuckGo Web Search HTML
  pushAll(parseDuckDuckGoHtml(ddgHtml, 25), 'DuckDuckGo');

  // 4. Live Google News RSS (Hebrew + English news outlets)
  pushAll(parseRssSearchItems(gNewsRss, 'News', 25), 'News');

  // 5. Wikipedia (User Language + English)
  const wikiItems: RawSourceInput[] = [];
  for (const it of wikiMain?.query?.search || []) {
    if (!it?.title) continue;
    wikiItems.push({
      title: `${it.title} — Wikipedia`,
      url: `https://${wikiLang}.wikipedia.org/wiki/${encodeURIComponent(String(it.title).replace(/ /g, '_'))}`,
      snippet: String(it.snippet || '').replace(/<[^>]+>/g, ''),
      engine: 'Wikipedia',
    });
  }
  for (const it of wikiEn?.query?.search || []) {
    if (!it?.title) continue;
    wikiItems.push({
      title: `${it.title} — Wikipedia`,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(it.title).replace(/ /g, '_'))}`,
      snippet: String(it.snippet || '').replace(/<[^>]+>/g, ''),
      engine: 'Wikipedia',
    });
  }
  pushAll(wikiItems, 'Wikipedia');

  // 6. Hacker News
  const hnItems: RawSourceInput[] = [];
  for (const hit of hn?.hits || []) {
    const title = hit?.title || hit?.story_title;
    const url = hit?.url || (hit?.objectID ? `https://news.ycombinator.com/item?id=${hit.objectID}` : '');
    if (title && url) {
      hnItems.push({
        title: String(title),
        url: String(url),
        snippet: String(hit.story_text || hit.comment_text || `Hacker News · ${hit.points || 0} points · ${hit.num_comments || 0} comments`)
          .replace(/<[^>]+>/g, ' ')
          .slice(0, 220),
        engine: 'HackerNews',
      });
    }
  }
  pushAll(hnItems, 'HackerNews');

  // 7. Reddit
  const redditItems: RawSourceInput[] = [];
  for (const c of reddit?.data?.children || []) {
    const d = c?.data;
    if (d?.title) {
      redditItems.push({
        title: `${d.title} (r/${d.subreddit || 'all'})`,
        url: d.permalink ? `https://www.reddit.com${d.permalink}` : d.url,
        snippet: d.selftext
          ? String(d.selftext).replace(/\s+/g, ' ').slice(0, 220)
          : `r/${d.subreddit || 'all'} · ↑${d.score || 0} · ${d.num_comments || 0} comments`,
        engine: 'Reddit',
      });
    }
  }
  pushAll(redditItems, 'Reddit');

  // 8. OpenAlex & Crossref (academic papers)
  const openAlexItems: RawSourceInput[] = [];
  for (const w of openAlex?.results || []) {
    const title = w?.title || w?.display_name;
    const url = w?.primary_location?.landing_page_url || w?.doi || w?.id;
    if (title && url) {
      openAlexItems.push({
        title: `${title}${w.publication_year ? ` (${w.publication_year})` : ''}`,
        url: String(url),
        snippet: `${w.primary_location?.source?.display_name || 'OpenAlex Research'} · Cited by ${w.cited_by_count ?? 0}`,
        engine: 'OpenAlex',
      });
    }
  }
  pushAll(openAlexItems, 'OpenAlex');

  const crossrefItems: RawSourceInput[] = [];
  for (const it of crossref?.message?.items || []) {
    const title = Array.isArray(it?.title) ? it.title[0] : it?.title;
    const url = it?.URL || (it?.DOI ? `https://doi.org/${it.DOI}` : '');
    if (title && url) {
      const yr = it.issued?.['date-parts']?.[0]?.[0] || '';
      crossrefItems.push({
        title: `${title}${yr ? ` (${yr})` : ''}`,
        url: String(url),
        snippet: String(it.abstract || `${it.publisher || 'Crossref'} · ${it['container-title']?.[0] || 'Study'}`)
          .replace(/<[^>]+>/g, ' ')
          .slice(0, 220),
        engine: 'Crossref',
      });
    }
  }
  pushAll(crossrefItems, 'Crossref');

  // 9. StackOverflow, GitHub, Wikidata
  const soItems: RawSourceInput[] = [];
  for (const it of so?.items || []) {
    if (it?.link && it?.title) {
      soItems.push({
        title: String(it.title),
        url: String(it.link),
        snippet: `StackOverflow (${it.score || 0} votes, ${it.answer_count || 0} answers) · ${(it.tags || []).slice(0, 4).join(', ')}`,
        engine: 'StackOverflow',
      });
    }
  }
  pushAll(soItems, 'StackOverflow');

  const ghItems: RawSourceInput[] = [];
  for (const repo of gh?.items || []) {
    if (repo?.html_url && repo?.full_name) {
      ghItems.push({
        title: String(repo.full_name),
        url: String(repo.html_url),
        snippet: `${repo.description || 'Repository'} · ★ ${repo.stargazers_count || 0}`,
        engine: 'GitHub',
      });
    }
  }
  pushAll(ghItems, 'GitHub');

  const wdItems: RawSourceInput[] = [];
  for (const it of wikidata?.search || []) {
    const url = it?.concepturi || (it?.url ? `https:${it.url}` : '');
    if (url) {
      wdItems.push({
        title: `${it.label || it.id} — Wikidata`,
        url: String(url),
        snippet: String(it.description || 'Structured Knowledge Entity'),
        engine: 'Wikidata',
      });
    }
  }
  pushAll(wdItems, 'Wikidata');

  const merged = mergeAndDiversifyWebResults(rawResults, query, limit);
  const elapsedMs = Date.now() - t0;

  return {
    results: merged.sources,
    sources: merged.sources,
    groundedAnswer: groundingRes.groundedAnswer,
    queriesUsed: groundingRes.queriesUsed.length ? groundingRes.queriesUsed : [query],
    enginesUsed: Array.from(new Set(Array.from(enginesSet).map(publicSearchEngineLabel))),
    scannedCount: rawResults.length,
    uniqueCount: merged.totalUnique,
    distinctDomains: merged.distinctDomains,
    avgTrust: merged.avgTrust,
    trustBreakdown: merged.trustBreakdown,
    elapsedMs,
  };
}
