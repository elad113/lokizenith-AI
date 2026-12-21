/**
 * BUI-50: Google Search as the primary web-search backend.
 * Uses Gemini on Vertex AI with the Google Search grounding tool: real Google results (the queries Google ran, the result
 * pages and the passages each fact came from). Billed to the Cloud project (Cloud Run's own service account, no API key).
 * Locally set LZ_VERTEX_ACCESS_TOKEN (e.g. from `gcloud auth print-access-token`). Never surfaces provider names to the UI.
 * Node 24 type stripping: no enums / parameter properties.
 */
export type GoogleHit = { url: string; title: string; snippet: string; engine: string; rank: number; redirect?: string };
export type GoogleSearchResult = { text: string; queries: string[]; hits: GoogleHit[]; ms: number; model: string };

let tok: { v: string; exp: number } | null = null;
let projectId = '';
let coolUntil = 0;
export const googleSearchStatus: { at: number; ok: boolean; code: number; note: string; ms: number } = { at: 0, ok: false, code: 0, note: 'not used yet', ms: 0 };
const note = (ok: boolean, code: number, n: string, ms = 0) => { Object.assign(googleSearchStatus, { at: Date.now(), ok, code, note: n.slice(0, 160), ms }); };

async function metadata(path: string, ms = 1500): Promise<string> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch('http://metadata.google.internal/computeMetadata/v1/' + path, { headers: { 'Metadata-Flavor': 'Google' }, signal: ctl.signal });
    return r.ok ? await r.text() : '';
  } catch { return ''; } finally { clearTimeout(t); }
}
async function accessToken(): Promise<string> {
  if (process.env.LZ_VERTEX_ACCESS_TOKEN) return process.env.LZ_VERTEX_ACCESS_TOKEN;
  if (tok && tok.exp > Date.now() + 60_000) return tok.v;
  if (!process.env.K_SERVICE) return '';
  try {
    const j = JSON.parse(await metadata('instance/service-accounts/default/token'));
    if (j && j.access_token) { tok = { v: String(j.access_token), exp: Date.now() + (Number(j.expires_in) || 300) * 1000 }; return tok.v; }
  } catch { /* fall through */ }
  return '';
}
async function project(): Promise<string> {
  if (projectId) return projectId;
  projectId = process.env.LZ_VERTEX_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || (process.env.K_SERVICE ? (await metadata('project/project-id')).trim() : '') || 'gen-lang-client-0681505509';
  return projectId;
}
export function googleSearchAvailable(): boolean {
  return Date.now() >= coolUntil && (!!process.env.LZ_VERTEX_ACCESS_TOKEN || !!process.env.K_SERVICE) && process.env.LZ_GOOGLE_SEARCH !== 'off';
}

/** Google result links come as short-lived redirects; resolve them to the real page address (fast, no body download). */
async function resolveRedirect(u: string, ms: number): Promise<string> {
  if (!/grounding-api-redirect/.test(u)) return u;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(u, { method: 'GET', redirect: 'manual', signal: ctl.signal });
    const loc = r.headers.get('location') || '';
    try { await r.body?.cancel(); } catch { /* ignore */ }
    return /^https?:\/\//i.test(loc) ? loc : '';
  } catch { return ''; } finally { clearTimeout(t); }
}

export async function googleSearch(query: string, o: { he?: boolean; timeoutMs?: number; signal?: AbortSignal; today?: string; tokens?: number; models?: string[]; prompt?: string; minMs?: number } = {}): Promise<GoogleSearchResult | null> {
  if (!googleSearchAvailable()) return null;
  const t0 = Date.now();
  const token = await accessToken();
  if (!token) { note(false, 0, 'no token'); return null; }
  const proj = await project();
  const today = o.today || new Date().toISOString().slice(0, 10);
  const he = o.he ?? /[\u0590-\u05FF]/.test(query);
  const prompt = o.prompt ? o.prompt : (he
    ? `תאריך היום: ${today}. חפש בגוגל ודווח בפירוט כל מה שהתוצאות אומרות על: "${query}". כלול שמות, עובדות, מספרים, תאריכים, כתובות, דירוגים ומה כל אתר אומר. אם זה אדם – פרופילים, עבודה, עסקים, כתבות ורשתות חברתיות שמופיעים עליו. פרט בנפרד מה אומר כל אתר שונה בתוצאות (עד 10 אתרים, כולל אתרי חדשות, פרופילים ורשתות חברתיות). ענה בעברית, בלי הקדמות.`
    : `Today's date: ${today}. Search Google and report in detail everything the results say about: "${query}". Include names, facts, numbers, dates, addresses, ratings, and which site says what. If it is a person: the profiles, work, businesses, articles and social accounts that appear for them. Cover each different result site separately (up to 10 sites: news, official, profiles, social, reviews). No preamble.`);
  const models = o.models?.length ? o.models : (process.env.LZ_GOOGLE_SEARCH_MODELS || 'gemini-3.5-flash-lite,gemini-3.5-flash').split(',').map((s) => s.trim()).filter(Boolean);
  const deadline = t0 + Math.max(o.minMs ?? 2500, o.timeoutMs || 7000);
  for (const model of models) {
    const left = deadline - Date.now();
    if (left < Math.min(1200, (o.minMs ?? 2500) - 200)) break;
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), left);
    const onAbort = () => ctl.abort(); o.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const r = await fetch(`https://aiplatform.googleapis.com/v1/projects/${proj}/locations/global/publishers/google/models/${model}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          tools: [{ googleSearch: {} }],
          generationConfig: { maxOutputTokens: o.tokens || Number(process.env.LZ_GOOGLE_SEARCH_TOKENS || 500), temperature: 0.2, thinkingConfig: { thinkingLevel: 'MINIMAL' } },
        }),
      });
      if (!r.ok) {
        let msg = ''; try { const ej: any = await r.json(); msg = String(ej?.error?.status || ''); if (process.env.LZ_LC_DEBUG === '1') console.log('[search-debug] primary search error', r.status, String(ej?.error?.message || '').slice(0, 200)); } catch { /* ignore */ }
        note(false, r.status, msg, Date.now() - t0);
        console.warn('[search] primary backend http', r.status, msg);
        if (r.status === 401 || r.status === 403) { tok = null; coolUntil = Date.now() + 60_000; return null; }
        if (r.status === 429) { coolUntil = Date.now() + 15_000; }
        continue;
      }
      const j: any = await r.json();
      const c = j?.candidates?.[0];
      const text = (c?.content?.parts || []).map((p: any) => (p && !p.thought ? String(p.text || '') : '')).join('').trim();
      const gm = c?.groundingMetadata || {};
      const chunks: any[] = Array.isArray(gm.groundingChunks) ? gm.groundingChunks : [];
      const snip: string[] = chunks.map(() => '');
      for (const s of (Array.isArray(gm.groundingSupports) ? gm.groundingSupports : [])) {
        const seg = String(s?.segment?.text || '').trim();
        for (const i of (s?.groundingChunkIndices || [])) if (snip[i] !== undefined && seg && snip[i].length < 600) snip[i] += (snip[i] ? ' ' : '') + seg;
      }
      const raw = chunks.map((ch, i) => ({ redirect: String(ch?.web?.uri || ''), title: String(ch?.web?.title || ''), snippet: snip[i] })).filter((x) => x.redirect);
      const urls = await Promise.all(raw.map((x) => resolveRedirect(x.redirect, Math.min(1500, Math.max(500, deadline - Date.now())))));
      const seen = new Set<string>();
      const hits: GoogleHit[] = [];
      raw.forEach((x, i) => {
        const url = urls[i] || x.redirect;
        const key = url.replace(/#.*$/, '').replace(/\/$/, '');
        if (seen.has(key)) { const h = hits.find((y) => y.url.replace(/#.*$/, '').replace(/\/$/, '') === key); if (h && x.snippet && h.snippet.length < 400) h.snippet += ' ' + x.snippet; return; }
        seen.add(key);
        hits.push({ url, title: x.title, snippet: x.snippet || x.title, engine: 'Google', rank: hits.length, redirect: x.redirect });
      });
      note(true, 200, 'hits=' + hits.length, Date.now() - t0);
      return { text, queries: Array.isArray(gm.webSearchQueries) ? gm.webSearchQueries.map(String) : [], hits, ms: Date.now() - t0, model };
    } catch (e: any) {
      note(false, -1, String(e?.name || 'error').slice(0, 40), Date.now() - t0);
      if (o.signal?.aborted) return null;
    } finally { clearTimeout(tm); o.signal?.removeEventListener('abort', onAbort); }
  }
  return null;
}
