/**
 * Lokizenith Power Hub — a per-user productivity suite behind /api/power/*:
 * CRM, long-term memory (with learn-from-text), knowledge base Q&A,
 * meeting notes -> decisions/tasks, slide decks (standalone HTML),
 * file generation, live web research, page browsing, a small safe agent,
 * webhook integrations, and translation.
 *
 * Persistence: store.platformConfig.powerHub[username] (guests share 'guest'),
 * saved through persistStore() from ./store.ts — same pattern as enterprise.ts.
 * AI goes through callKeyedAiChain (fastReserve on); every endpoint has a
 * deterministic, useful fallback so the hub still works with zero API keys.
 */
import type express from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { store, persistStore } from './store.ts';
import { callKeyedAiChain } from './aiKeyChain.ts';
import { streamWebHits, runLiveMultiSiteWebSearch, type WebHit } from './liveWebSearch.ts';
import { browseOpen } from './browse.ts';

type H = { getAuthUser: (r: express.Request) => any };

/* ------------------------------------------------------------------ limits */
const MAX = {
  crm: 500,
  memory: 500,
  kb: 200,
  meetings: 100,
  integrations: 50,
  kbText: 60_000,
  transcript: 60_000,
  learnText: 30_000,
  prompt: 8_000,
  translate: 12_000,
  query: 500,
  task: 2_000,
  note: 4_000,
  notesPerContact: 200,
  slidesMin: 3,
  slidesMax: 15,
};

/* ------------------------------------------------------------------ helpers */
const clean = (s: any, n = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const cleanText = (s: any, n = 4000) => String(s ?? '').replace(/\r/g, '').trim().slice(0, n);
const now = () => Date.now();
const uid = () => crypto.randomUUID();
const esc = (s: any) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const isHebrew = (s: string) => /[\u0590-\u05FF]/.test(String(s || ''));
const langName = (s: string) => (isHebrew(s) ? 'Hebrew' : 'the same language as the input');

function fail(res: express.Response, status: number, error: string) {
  return res.status(status).json({ ok: false, error });
}
const body = (req: express.Request): any =>
  req.body && typeof req.body === 'object' ? req.body : {};

/** Wrap an async handler so a throw becomes {error} instead of a hung request. */
const wrap =
  (fn: (req: express.Request, res: express.Response) => Promise<any>) =>
  async (req: express.Request, res: express.Response) => {
    try {
      await fn(req, res);
    } catch (e: any) {
      if (!res.headersSent) fail(res, 500, clean(e?.message || 'Something went wrong.', 300));
    }
  };

/* -------------------------------------------------------------- persistence */
function hubRoot(): Record<string, any> {
  const p: any = store.platformConfig || ((store as any).platformConfig = {});
  if (!p.powerHub || typeof p.powerHub !== 'object') p.powerHub = {};
  return p.powerHub;
}

function usernameOf(req: express.Request, h: H): string {
  try {
    const u = h.getAuthUser(req);
    const name = clean(u?.username || u?.id || '', 80);
    if (name) return name;
  } catch { /* guest */ }
  return 'guest';
}

function bucket(req: express.Request, h: H): { username: string; data: any } {
  const username = usernameOf(req, h);
  const root = hubRoot();
  if (!root[username] || typeof root[username] !== 'object') root[username] = {};
  const d = root[username];
  d.crm = Array.isArray(d.crm) ? d.crm : [];
  d.memory = Array.isArray(d.memory) ? d.memory : [];
  d.kb = Array.isArray(d.kb) ? d.kb : [];
  d.meetings = Array.isArray(d.meetings) ? d.meetings : [];
  d.integrations = Array.isArray(d.integrations) ? d.integrations : [];
  return { username, data: d };
}

function save(d: any) {
  d.updatedAt = now();
  persistStore();
}

/* ------------------------------------------------------------------ AI core */
/** Returns AI text, or null when no provider answered (caller falls back). */
async function ai(
  system: string,
  user: string,
  opts: { maxTokens?: number; temperature?: number; purpose?: 'fast' | 'quality' | 'code'; timeoutMs?: number; json?: boolean } = {},
): Promise<string | null> {
  try {
    const out = await callKeyedAiChain({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      maxTokens: opts.maxTokens ?? 1600,
      temperature: opts.temperature ?? 0.5,
      purpose: opts.purpose ?? 'quality',
      timeoutMs: opts.timeoutMs ?? 30_000,
      fastReserve: true,
      ...(opts.json ? { json: true } : {}),
    } as any);
    const text = out?.ok ? String(out.text || '').trim() : '';
    return text || null;
  } catch {
    return null;
  }
}

/** Loose JSON extraction from an AI reply (fences / prose around it tolerated). */
function parseJsonLoose<T = any>(text: string | null): T | null {
  if (!text) return null;
  const stripped = text.replace(/```(?:json)?/gi, '').trim();
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const a = stripped.indexOf(open);
    const b = stripped.lastIndexOf(close);
    if (a >= 0 && b > a) {
      try { return JSON.parse(stripped.slice(a, b + 1)); } catch { /* try next */ }
    }
  }
  return null;
}

/* --------------------------------------------------------- text / relevance */
const STOP = new Set(
  ('the a an and or of to in is are was were for on with as by at from this that it be ' +
    'של את על עם אל מן כי גם לא הוא היא זה זאת יש אין כל מה מי איך למה מתי איפה אני אתה אנחנו הם').split(/\s+/),
);
function tokens(s: string): string[] {
  return String(s || '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 2 && !STOP.has(t));
}
function overlapScore(queryTokens: string[], text: string, title = ''): number {
  if (!queryTokens.length) return 0;
  const bodySet = new Set(tokens(text));
  const titleSet = new Set(tokens(title));
  let score = 0;
  for (const t of new Set(queryTokens)) {
    if (titleSet.has(t)) score += 3;
    else if (bodySet.has(t)) score += 1;
  }
  return score;
}
function sentences(text: string, max = 200): string[] {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?。…])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12)
    .slice(0, max);
}
/** Extractive summary: the sentences most overlapping the focus (or the lead). */
function extractiveSummary(text: string, focus = '', count = 5): string {
  const sents = sentences(text, 300);
  if (!sents.length) return cleanText(text, 600);
  const q = tokens(focus);
  const scored = sents.map((s, i) => ({
    s,
    i,
    score: (q.length ? overlapScore(q, s) * 2 : 0) + Math.max(0, 3 - i * 0.15) + Math.min(2, s.length / 160),
  }));
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s)
    .join(' ');
}
function topKeywords(text: string, count = 8): string[] {
  const freq = new Map<string, number>();
  for (const t of tokens(text)) if (t.length >= 3) freq.set(t, (freq.get(t) || 0) + 1);
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, count).map(([t]) => t);
}

/* --------------------------------------------------------------- SSRF guard */
function isPrivateIp(ip: string): boolean {
  const v = String(ip || '').trim().replace(/^\[|\]$/g, '');
  if (!v) return true;
  const low = v.toLowerCase();
  if (v === '::1' || v === '0.0.0.0' || v === '::') return true;
  if (low.startsWith('fe80:') || low.startsWith('fc') || low.startsWith('fd')) return true;
  const mapped = low.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIp(mapped[1]);
  if (!net.isIP(v)) return true;
  if (net.isIPv4(v)) {
    const p = v.split('.').map(Number);
    const [a, b] = p;
    if (a === 10 || a === 127 || a === 0 || a === 255) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0) return true;
    if (a >= 224) return true; // multicast / reserved
  }
  return false;
}

/**
 * Validate a user-supplied outbound URL: http(s) only, no embedded credentials,
 * no localhost/internal hostnames, and every DNS answer must be public.
 * (browseOpen applies its own equivalent guard for page fetching.)
 */
async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(String(raw || '').trim()); } catch { throw new Error('That does not look like a valid URL.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https URLs are allowed.');
  if (url.username || url.password) throw new Error('URLs with embedded credentials are blocked.');
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host.endsWith('.internal') || host === 'metadata' || host === 'metadata.google.internal') {
    throw new Error('That address is not allowed.');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('That address is not allowed.');
    return url;
  }
  const resolved = await dns.lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (!resolved.length) throw new Error('Could not resolve that host.');
  for (const rec of resolved) if (isPrivateIp(rec.address)) throw new Error('That address is not allowed.');
  return url;
}

/* ------------------------------------------------------------------- search */
interface SourceHit { title: string; url: string; snippet: string }

/** Live web search: streamWebHits first, multi-site search as a top-up. */
async function liveSearch(query: string, limit = 8, timeoutMs = 9_000): Promise<SourceHit[]> {
  const byUrl = new Map<string, SourceHit>();
  const add = (title: string, url: string, snippet: string) => {
    const u = clean(url, 600);
    if (!/^https?:\/\//i.test(u) || byUrl.has(u)) return;
    byUrl.set(u, { title: clean(title, 200) || u, url: u, snippet: clean(snippet, 400) });
  };
  try {
    await streamWebHits(query, { timeoutMs }, (hits: WebHit[]) => {
      for (const h of hits) add(h.title, h.url, h.snippet);
    });
  } catch { /* fall through to top-up */ }
  if (byUrl.size < 3) {
    try {
      const res = await runLiveMultiSiteWebSearch({ query, limit, fast: true });
      for (const s of res?.sources || res?.results || []) add(s.title, s.url, s.snippet);
    } catch { /* sources stay as-is */ }
  }
  return [...byUrl.values()].slice(0, limit);
}

/* -------------------------------------------------------------- rate limit */
const rateBuckets = new Map<string, number[]>();
function rateLimited(key: string): boolean {
  const t = now();
  const arr = (rateBuckets.get(key) || []).filter((x) => t - x < 60_000);
  arr.push(t);
  rateBuckets.set(key, arr);
  if (rateBuckets.size > 5000) rateBuckets.clear();
  return arr.length > 120;
}

/* ==================================================================== routes */
export function registerPowerHub(app: express.Express, h: H): void {
  app.use('/api/power', (req, res, next) => {
    if (rateLimited(`${usernameOf(req, h)}|${req.ip || ''}`)) {
      return fail(res, 429, 'Too many requests — wait a moment and try again.');
    }
    next();
  });

  /* ------------------------------------------------------------ GET state */
  app.get('/api/power/state', wrap(async (req, res) => {
    const { username, data: d } = bucket(req, h);
    res.json({
      ok: true,
      username,
      guest: username === 'guest',
      crm: d.crm,
      memory: d.memory,
      kb: d.kb.map((doc: any) => ({
        id: doc.id, title: doc.title, url: doc.url || undefined,
        preview: cleanText(doc.text, 500), chars: String(doc.text || '').length, at: doc.at,
      })),
      meetings: d.meetings,
      integrations: d.integrations.map(publicIntegration),
      counts: {
        crm: d.crm.length, memory: d.memory.length, kb: d.kb.length,
        meetings: d.meetings.length, integrations: d.integrations.length,
      },
      limits: MAX,
    });
  }));

  /* ------------------------------------------------------------------ CRM */
  app.post('/api/power/crm', wrap(async (req, res) => {
    const { data: d } = bucket(req, h);
    const b = body(req);
    const action = clean(b.action, 20);
    const find = () => d.crm.find((c: any) => c.id === clean(b.id, 80));

    if (action === 'add') {
      const name = clean(b.name, 120);
      const email = clean(b.email, 160);
      if (!name && !email) return fail(res, 400, 'A contact needs at least a name or an email.');
      if (d.crm.length >= MAX.crm) return fail(res, 400, `CRM is full (${MAX.crm} contacts).`);
      const contact = {
        id: uid(), name, email,
        phone: clean(b.phone, 40), company: clean(b.company, 120),
        status: clean(b.status, 40) || 'lead',
        tags: Array.isArray(b.tags) ? b.tags.map((t: any) => clean(t, 40)).filter(Boolean).slice(0, 20) : [],
        notes: [] as any[], createdAt: now(), updatedAt: now(),
      };
      const firstNote = cleanText(b.note, MAX.note);
      if (firstNote) contact.notes.push({ id: uid(), text: firstNote, at: now() });
      d.crm.unshift(contact);
      save(d);
      return res.json({ ok: true, contact, crm: d.crm });
    }
    if (action === 'update') {
      const c = find();
      if (!c) return fail(res, 404, 'Contact not found.');
      for (const f of ['name', 'email', 'phone', 'company', 'status'] as const) {
        if (b[f] !== undefined) c[f] = clean(b[f], f === 'email' ? 160 : 120);
      }
      if (Array.isArray(b.tags)) c.tags = b.tags.map((t: any) => clean(t, 40)).filter(Boolean).slice(0, 20);
      c.updatedAt = now();
      save(d);
      return res.json({ ok: true, contact: c, crm: d.crm });
    }
    if (action === 'delete') {
      const before = d.crm.length;
      d.crm = d.crm.filter((c: any) => c.id !== clean(b.id, 80));
      if (d.crm.length === before) return fail(res, 404, 'Contact not found.');
      save(d);
      return res.json({ ok: true, crm: d.crm });
    }
    if (action === 'note') {
      const c = find();
      if (!c) return fail(res, 404, 'Contact not found.');
      const text = cleanText(b.text ?? b.note, MAX.note);
      if (!text) return fail(res, 400, 'Note text is empty.');
      c.notes = Array.isArray(c.notes) ? c.notes : [];
      c.notes.unshift({ id: uid(), text, at: now() });
      c.notes = c.notes.slice(0, MAX.notesPerContact);
      c.updatedAt = now();
      save(d);
      return res.json({ ok: true, contact: c, crm: d.crm });
    }
    return fail(res, 400, 'action must be add, update, delete or note.');
  }));

  /* --------------------------------------------------------------- memory */
  app.post('/api/power/memory', wrap(async (req, res) => {
    const { data: d } = bucket(req, h);
    const b = body(req);
    const action = clean(b.action, 20);

    const addFact = (text: string, source: string): any | null => {
      const t = cleanText(text, 500);
      if (t.length < 3) return null;
      const norm = t.toLowerCase().replace(/\s+/g, ' ');
      if (d.memory.some((m: any) => String(m.text).toLowerCase().replace(/\s+/g, ' ') === norm)) return null;
      if (d.memory.length >= MAX.memory) return null;
      const item = { id: uid(), text: t, source, at: now() };
      d.memory.unshift(item);
      return item;
    };

    if (action === 'add') {
      const item = addFact(b.text, 'manual');
      if (!item) return fail(res, 400, d.memory.length >= MAX.memory ? `Memory is full (${MAX.memory}).` : 'Nothing new to remember.');
      save(d);
      return res.json({ ok: true, item, memory: d.memory });
    }
    if (action === 'delete') {
      const before = d.memory.length;
      d.memory = d.memory.filter((m: any) => m.id !== clean(b.id, 80));
      if (d.memory.length === before) return fail(res, 404, 'Memory item not found.');
      save(d);
      return res.json({ ok: true, memory: d.memory });
    }
    if (action === 'learn') {
      const text = cleanText(b.text, MAX.learnText);
      if (text.length < 10) return fail(res, 400, 'Give me a bit more text to learn from.');
      let facts: string[] = [];
      const aiText = await ai(
        'You extract durable facts about the user from text or a conversation. ' +
          'Return ONLY a JSON array of short fact strings (max 10), each self-contained, in ' +
          langName(text) + '. Skip transient details, questions and small talk. If nothing durable, return [].',
        text.slice(0, 12_000),
        { maxTokens: 800, temperature: 0.2, purpose: 'fast', timeoutMs: 25_000, json: true },
      );
      const parsed = parseJsonLoose<any>(aiText);
      if (Array.isArray(parsed)) facts = parsed.map((x) => cleanText(x, 500)).filter(Boolean);
      if (!facts.length) facts = heuristicFacts(text);
      const learned = facts.map((f) => addFact(f, 'learn')).filter(Boolean);
      save(d);
      return res.json({ ok: true, learned, memory: d.memory, ai: !!aiText });
    }
    return fail(res, 400, 'action must be add, delete or learn.');
  }));

  /* --------------------------------------------------------- knowledge base */
  app.post('/api/power/kb', wrap(async (req, res) => {
    const { data: d } = bucket(req, h);
    const b = body(req);
    const action = clean(b.action, 20);

    if (action === 'add') {
      const title = clean(b.title, 200) || 'Untitled document';
      const text = cleanText(b.text, MAX.kbText);
      if (text.length < 10) return fail(res, 400, 'Document text is too short.');
      if (d.kb.length >= MAX.kb) return fail(res, 400, `Knowledge base is full (${MAX.kb} documents).`);
      let url: string | undefined;
      if (b.url) {
        try { url = (await assertPublicUrl(clean(b.url, 600))).href; }
        catch (e: any) { return fail(res, 400, clean(e?.message, 200)); }
      }
      const doc = { id: uid(), title, text, ...(url ? { url } : {}), at: now() };
      d.kb.unshift(doc);
      save(d);
      return res.json({
        ok: true,
        doc: { id: doc.id, title, url, preview: cleanText(text, 500), chars: text.length, at: doc.at },
        kbCount: d.kb.length,
      });
    }
    if (action === 'delete') {
      const before = d.kb.length;
      d.kb = d.kb.filter((doc: any) => doc.id !== clean(b.id, 80));
      if (d.kb.length === before) return fail(res, 404, 'Document not found.');
      save(d);
      return res.json({ ok: true, kbCount: d.kb.length });
    }
    if (action === 'ask') {
      const question = cleanText(b.question, 1000);
      if (!question) return fail(res, 400, 'question is empty.');
      if (!d.kb.length) {
        return res.json({
          ok: true,
          answer: isHebrew(question)
            ? 'בסיס הידע ריק עדיין — הוסיפו מסמך ואז אוכל לענות מתוכו.'
            : 'The knowledge base is empty — add a document first, then I can answer from it.',
          sources: [],
        });
      }
      const q = tokens(question);
      const ranked = d.kb
        .map((doc: any) => ({ doc, score: overlapScore(q, doc.text, doc.title) }))
        .sort((a: any, z: any) => z.score - a.score);
      const top = ranked.filter((r: any) => r.score > 0).slice(0, 4);
      const used = (top.length ? top : ranked.slice(0, 2)).map((r: any) => r.doc);
      const sources = used.map((doc: any) => ({
        title: doc.title, doc: doc.id, ...(doc.url ? { url: doc.url } : {}),
      }));
      const context = used
        .map((doc: any, i: number) => `[${i + 1}] ${doc.title}\n${relevantExcerpt(doc.text, question, 3500)}`)
        .join('\n\n');
      const aiText = await ai(
        'Answer the question using ONLY the documents below. Cite sources inline as [1], [2]. ' +
          'If the documents do not contain the answer, say so plainly. Answer in ' + langName(question) + '.',
        `Documents:\n${context}\n\nQuestion: ${question}`,
        { maxTokens: 1200, temperature: 0.3, timeoutMs: 30_000 },
      );
      if (aiText) return res.json({ ok: true, answer: aiText, sources, ai: true });
      // Deterministic fallback: best-matching sentences from the top documents.
      const picked: string[] = [];
      used.forEach((doc: any, i: number) => {
        const best = sentences(doc.text, 400)
          .map((s) => ({ s, score: overlapScore(q, s) }))
          .filter((x) => x.score > 0)
          .sort((a, z) => z.score - a.score)
          .slice(0, 3);
        for (const x of best) picked.push(`${x.s} [${i + 1}]`);
      });
      const answer = picked.length
        ? picked.join(' ')
        : isHebrew(question)
          ? 'לא מצאתי במסמכים תשובה ישירה לשאלה. המסמכים הקרובים ביותר מצורפים כמקורות.'
          : 'I could not find a direct answer in the documents. The closest documents are attached as sources.';
      return res.json({ ok: true, answer, sources, ai: false });
    }
    return fail(res, 400, 'action must be add, delete or ask.');
  }));

  /* --------------------------------------------------------------- meeting */
  app.post('/api/power/meeting', wrap(async (req, res) => {
    const { data: d } = bucket(req, h);
    const transcript = cleanText(body(req).transcript, MAX.transcript);
    if (transcript.length < 20) return fail(res, 400, 'transcript is too short.');

    let summary = '';
    let decisions: string[] = [];
    let tasks: { title: string; owner: string; due: string }[] = [];
    let usedAi = false;

    const aiText = await ai(
      'You turn a meeting transcript into structured notes. Return ONLY JSON: ' +
        '{"summary":"...","decisions":["..."],"tasks":[{"title":"...","owner":"...","due":"..."}]}. ' +
        'owner/due may be empty strings when unknown. Write in ' + langName(transcript) + '.',
      transcript.slice(0, 16_000),
      { maxTokens: 1600, temperature: 0.3, timeoutMs: 35_000, json: true },
    );
    const parsed = parseJsonLoose<any>(aiText);
    if (parsed && (parsed.summary || parsed.decisions || parsed.tasks)) {
      usedAi = true;
      summary = cleanText(parsed.summary, 3000);
      decisions = (Array.isArray(parsed.decisions) ? parsed.decisions : [])
        .map((x: any) => cleanText(x, 500)).filter(Boolean).slice(0, 30);
      tasks = (Array.isArray(parsed.tasks) ? parsed.tasks : [])
        .map((t: any) => ({
          title: cleanText(t?.title ?? t, 300),
          owner: clean(t?.owner, 80),
          due: clean(t?.due, 80),
        }))
        .filter((t: any) => t.title)
        .slice(0, 50);
    }
    if (!summary && !decisions.length && !tasks.length) {
      const fb = heuristicMeeting(transcript);
      summary = fb.summary; decisions = fb.decisions; tasks = fb.tasks;
    } else if (!summary) {
      summary = extractiveSummary(transcript, '', 4);
    }

    const meeting = {
      id: uid(), summary, decisions, tasks, at: now(),
      transcriptExcerpt: cleanText(transcript, 1000),
    };
    d.meetings.unshift(meeting);
    d.meetings = d.meetings.slice(0, MAX.meetings);
    save(d);
    return res.json({ ok: true, id: meeting.id, summary, decisions, tasks, ai: usedAi });
  }));

  /* ------------------------------------------------------------------ deck */
  app.post('/api/power/deck', wrap(async (req, res) => {
    const b = body(req);
    const topic = cleanText(b.topic, 500);
    if (!topic) return fail(res, 400, 'topic is empty.');
    const count = Math.min(MAX.slidesMax, Math.max(MAX.slidesMin, Math.round(Number(b.slides) || 8)));

    let title = topic;
    let slides: { title: string; bullets: string[]; notes: string }[] = [];
    let usedAi = false;

    const aiText = await ai(
      'You create slide decks. Return ONLY JSON: {"title":"...","slides":[{"title":"...","bullets":["..."],"notes":"..."}]}. ' +
        `Exactly ${count} slides, 3-5 short bullets each, speaker notes per slide. Write in ` + langName(topic) + '.',
      `Topic: ${topic}`,
      { maxTokens: 2600, temperature: 0.6, timeoutMs: 40_000, json: true },
    );
    const parsed = parseJsonLoose<any>(aiText);
    if (parsed && Array.isArray(parsed.slides) && parsed.slides.length) {
      usedAi = true;
      title = clean(parsed.title, 200) || topic;
      slides = parsed.slides.slice(0, count).map((s: any) => ({
        title: clean(s?.title, 160) || topic,
        bullets: (Array.isArray(s?.bullets) ? s.bullets : [])
          .map((x: any) => cleanText(x, 300)).filter(Boolean).slice(0, 6),
        notes: cleanText(s?.notes, 800),
      }));
    }
    if (!slides.length) {
      const fb = fallbackDeck(topic, count);
      title = fb.title; slides = fb.slides;
    }
    while (slides.length < count) {
      slides.push({
        title: isHebrew(topic) ? 'המשך' : 'Continued',
        bullets: [topic], notes: '',
      });
    }
    const html = deckHtml(title, slides, isHebrew(topic));
    return res.json({ ok: true, title, slides, html, ai: usedAi });
  }));

  /* ------------------------------------------------------------------ file */
  app.post('/api/power/file', wrap(async (req, res) => {
    const b = body(req);
    const kind = clean(b.kind, 10).toLowerCase();
    const prompt = cleanText(b.prompt, MAX.prompt);
    if (!['txt', 'md', 'csv', 'json', 'html', 'code'].includes(kind)) {
      return fail(res, 400, 'kind must be txt, md, csv, json, html or code.');
    }
    if (!prompt) return fail(res, 400, 'prompt is empty.');

    const spec: Record<string, { ext: string; mime: string; instruction: string }> = {
      txt: { ext: 'txt', mime: 'text/plain; charset=utf-8', instruction: 'a plain-text document' },
      md: { ext: 'md', mime: 'text/markdown; charset=utf-8', instruction: 'a Markdown document with headings' },
      csv: { ext: 'csv', mime: 'text/csv; charset=utf-8', instruction: 'CSV data only (header row + data rows, comma-separated, quote fields containing commas)' },
      json: { ext: 'json', mime: 'application/json; charset=utf-8', instruction: 'valid JSON only' },
      html: { ext: 'html', mime: 'text/html; charset=utf-8', instruction: 'a complete standalone HTML page with inline CSS and no external resources' },
      code: { ext: guessCodeExt(prompt), mime: 'text/plain; charset=utf-8', instruction: 'working code only, with brief comments' },
    };
    const s = spec[kind];
    const aiText = await ai(
      `You generate files. Return ONLY the file content: ${s.instruction}. No explanations, no markdown fences. ` +
        'Write in ' + langName(prompt) + ' unless the format dictates otherwise.',
      prompt,
      { maxTokens: 3200, temperature: 0.5, purpose: kind === 'code' ? 'code' : 'quality', timeoutMs: 40_000 },
    );
    let content = aiText ? stripFences(aiText) : '';
    if (kind === 'json' && content) {
      const parsed = parseJsonLoose(content);
      content = parsed ? JSON.stringify(parsed, null, 2) : '';
    }
    if (kind === 'csv' && content && !content.includes(',')) content = '';
    const usedAi = !!content;
    if (!content) content = fallbackFile(kind, prompt);
    if (content.length > 200_000) content = content.slice(0, 200_000);

    const filename = safeFilename(b.filename, prompt, s.ext);
    return res.json({ ok: true, filename, content, mime: s.mime, ai: usedAi });
  }));

  /* -------------------------------------------------------------- research */
  app.post('/api/power/research', wrap(async (req, res) => {
    const query = cleanText(body(req).query, MAX.query);
    if (!query) return fail(res, 400, 'query is empty.');
    const sources = await liveSearch(query, 8, 9_000);
    if (!sources.length) {
      return res.json({
        ok: true, sources: [],
        answer: isHebrew(query)
          ? 'לא נמצאו מקורות חיים לשאילתה כרגע. נסו לנסח אחרת או שוב בעוד רגע.'
          : 'No live sources were found for that query right now. Try rephrasing or again in a moment.',
        ai: false,
      });
    }
    const context = sources
      .map((s, i) => `[${i + 1}] ${s.title} (${s.url})\n${s.snippet}`)
      .join('\n\n');
    const aiText = await ai(
      'Synthesize a clear, factual answer from the web sources below. Cite inline as [1], [2]. ' +
        'Do not invent facts beyond the sources. Answer in ' + langName(query) + '.',
      `Question: ${query}\n\nSources:\n${context}`,
      { maxTokens: 1600, temperature: 0.4, timeoutMs: 35_000 },
    );
    if (aiText) return res.json({ ok: true, answer: aiText, sources, ai: true });
    // Fallback: sources-only digest, still cited and useful.
    const lines = sources
      .filter((s) => s.snippet)
      .slice(0, 6)
      .map((s, i) => `• ${s.snippet} [${sources.indexOf(s) + 1}]`);
    const head = isHebrew(query)
      ? `מהמקורות שנמצאו על "${query}":`
      : `From the sources found on "${query}":`;
    return res.json({ ok: true, answer: [head, ...lines].join('\n'), sources, ai: false });
  }));

  /* ---------------------------------------------------------------- browse */
  app.post('/api/power/browse', wrap(async (req, res) => {
    const b = body(req);
    const task = cleanText(b.task, 1000);
    let url = clean(b.url, 800);
    const query = cleanText(b.query, MAX.query);
    let searchSources: SourceHit[] = [];

    if (!url && query) {
      searchSources = await liveSearch(query, 6, 8_000);
      if (!searchSources.length) return fail(res, 404, 'No results found for that query.');
      url = searchSources[0].url;
    }
    if (!url) return fail(res, 400, 'Provide a url or a query.');
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    try { await assertPublicUrl(url); }
    catch (e: any) { return fail(res, 400, clean(e?.message, 200)); }

    let page: Awaited<ReturnType<typeof browseOpen>>;
    try {
      page = await browseOpen(url); // applies its own SSRF guard + redirect checks
    } catch (e: any) {
      // If we arrived via search, still hand back the results as links.
      if (searchSources.length) {
        return res.json({
          ok: true, title: searchSources[0].title, url,
          summary: searchSources.map((s) => `• ${s.title} — ${s.snippet}`).join('\n'),
          links: searchSources.map((s) => ({ href: s.url, text: s.title })),
          ai: false,
        });
      }
      return fail(res, 502, clean(e?.message || 'Could not open that page.', 300));
    }

    const text = cleanText(page.text, 40_000);
    const focus = task || page.title;
    const aiText = text.length > 80
      ? await ai(
          'Summarize this web page' + (task ? ` with focus on: ${task}` : '') +
            '. Be concrete: key facts, names, numbers. Answer in ' + langName(task || page.title || text.slice(0, 200)) + '.',
          `Title: ${page.title}\nURL: ${page.finalUrl || page.url}\n\n${text.slice(0, 12_000)}`,
          { maxTokens: 1200, temperature: 0.4, purpose: 'fast', timeoutMs: 30_000 },
        )
      : null;
    const seen = new Set<string>();
    const links = (page.links || [])
      .filter((l) => /^https?:\/\//i.test(l.href) && !seen.has(l.href) && seen.add(l.href))
      .slice(0, 30)
      .map((l) => ({ href: clean(l.href, 600), text: clean(l.text, 160) || clean(l.href, 160) }));
    return res.json({
      ok: true,
      title: clean(page.title, 300) || url,
      url: page.finalUrl || page.url || url,
      status: page.status,
      summary: aiText || extractiveSummary(text, focus, 6) || cleanText(text, 800),
      excerpt: cleanText(text, 2000),
      links,
      ai: !!aiText,
    });
  }));

  /* ----------------------------------------------------------------- agent */
  app.post('/api/power/agent', wrap(async (req, res) => {
    const task = cleanText(body(req).task, MAX.task);
    if (!task) return fail(res, 400, 'task is empty.');

    type PlanStep = { title: string; kind: 'search' | 'open' | 'think'; query?: string; url?: string };
    let plan: PlanStep[] = [];
    const aiPlan = await ai(
      'Plan how to accomplish the task using only web search and opening public pages. ' +
        'Return ONLY a JSON array of 2-5 steps: [{"title":"...","kind":"search|open|think","query":"...","url":"..."}]. ' +
        'Use "open" only for a URL explicitly given in the task. Titles in ' + langName(task) + '.',
      task,
      { maxTokens: 700, temperature: 0.3, purpose: 'fast', timeoutMs: 25_000, json: true },
    );
    const parsedPlan = parseJsonLoose<any>(aiPlan);
    if (Array.isArray(parsedPlan)) {
      plan = parsedPlan.slice(0, 5).map((s: any) => ({
        title: clean(s?.title, 160) || 'Step',
        kind: (['search', 'open', 'think'].includes(s?.kind) ? s.kind : 'search') as PlanStep['kind'],
        query: cleanText(s?.query, MAX.query) || undefined,
        url: clean(s?.url, 800) || undefined,
      }));
    }
    const explicitUrl = (task.match(/https?:\/\/[^\s<>"')]+/i) || [])[0];
    if (!plan.length) {
      plan = explicitUrl
        ? [
            { title: isHebrew(task) ? 'פתיחת הדף' : 'Open the page', kind: 'open', url: explicitUrl },
            { title: isHebrew(task) ? 'סיכום והסקת מסקנות' : 'Summarize and conclude', kind: 'think' },
          ]
        : [
            { title: isHebrew(task) ? 'חיפוש מידע ברשת' : 'Search the web', kind: 'search', query: task.slice(0, MAX.query) },
            { title: isHebrew(task) ? 'פתיחת המקור המוביל' : 'Open the top source', kind: 'open' },
            { title: isHebrew(task) ? 'סיכום והסקת מסקנות' : 'Summarize and conclude', kind: 'think' },
          ];
    }

    const steps: { title: string; status: string; result: string }[] = [];
    const evidence: string[] = [];
    let lastSources: SourceHit[] = [];

    for (const step of plan) {
      try {
        if (step.kind === 'search') {
          const q = step.query || task.slice(0, MAX.query);
          lastSources = await liveSearch(q, 6, 8_000);
          if (!lastSources.length) {
            steps.push({ title: step.title, status: 'failed', result: 'No results found.' });
          } else {
            const digest = lastSources.map((s, i) => `[${i + 1}] ${s.title} — ${s.snippet} (${s.url})`).join('\n');
            evidence.push(`Search "${q}":\n${digest}`);
            steps.push({ title: step.title, status: 'done', result: digest.slice(0, 2000) });
          }
        } else if (step.kind === 'open') {
          const target = step.url || explicitUrl || lastSources[0]?.url;
          if (!target) {
            steps.push({ title: step.title, status: 'skipped', result: 'No URL to open.' });
            continue;
          }
          await assertPublicUrl(target);
          const page = await browseOpen(target);
          const text = cleanText(page.text, 20_000);
          const digest = `${clean(page.title, 200)} (${page.finalUrl || page.url})\n${extractiveSummary(text, task, 5)}`;
          evidence.push(`Opened page:\n${digest}`);
          steps.push({ title: step.title, status: 'done', result: digest.slice(0, 2000) });
        } else {
          steps.push({ title: step.title, status: 'done', result: isHebrew(task) ? 'נותח בהמשך מתוך הראיות שנאספו.' : 'Analyzed below from the collected evidence.' });
        }
      } catch (e: any) {
        steps.push({ title: step.title, status: 'failed', result: clean(e?.message || 'Step failed.', 300) });
      }
    }

    let result = '';
    let usedAi = false;
    if (evidence.length) {
      const aiText = await ai(
        'Complete the task using the evidence collected. Be concrete and cite sources as [1], [2] when they appear. ' +
          'Answer in ' + langName(task) + '.',
        `Task: ${task}\n\nEvidence:\n${evidence.join('\n\n').slice(0, 14_000)}`,
        { maxTokens: 1600, temperature: 0.4, timeoutMs: 35_000 },
      );
      if (aiText) { result = aiText; usedAi = true; }
    }
    if (!result) {
      result = evidence.length
        ? (isHebrew(task) ? 'מה שנמצא:\n' : 'What was found:\n') + evidence.join('\n\n').slice(0, 4000)
        : isHebrew(task)
          ? 'לא הצלחתי לאסוף מידע מהרשת עבור המשימה כרגע. נסו לנסח אותה אחרת או להוסיף כתובת אתר.'
          : 'I could not gather information from the web for this task right now. Try rephrasing or adding a URL.';
    }
    return res.json({ ok: true, steps, result, sources: lastSources, ai: usedAi });
  }));

  /* ----------------------------------------------------------- integrations */
  app.post('/api/power/integrations', wrap(async (req, res) => {
    const { username, data: d } = bucket(req, h);
    const b = body(req);
    const action = clean(b.action, 20);

    if (action === 'add') {
      const name = clean(b.name, 120);
      if (!name) return fail(res, 400, 'name is empty.');
      if (d.integrations.length >= MAX.integrations) {
        return fail(res, 400, `Too many integrations (${MAX.integrations}).`);
      }
      let url: string;
      try { url = (await assertPublicUrl(clean(b.url, 800))).href; }
      catch (e: any) { return fail(res, 400, clean(e?.message, 200)); }
      const item = { id: uid(), name, url, createdAt: now(), lastTest: null as any };
      d.integrations.unshift(item);
      save(d);
      return res.json({ ok: true, integration: publicIntegration(item), integrations: d.integrations.map(publicIntegration) });
    }
    if (action === 'delete') {
      const before = d.integrations.length;
      d.integrations = d.integrations.filter((i: any) => i.id !== clean(b.id, 80));
      if (d.integrations.length === before) return fail(res, 404, 'Integration not found.');
      save(d);
      return res.json({ ok: true, integrations: d.integrations.map(publicIntegration) });
    }
    if (action === 'test') {
      // Test a saved integration by id, or an ad-hoc name+url from the body.
      const saved = b.id ? d.integrations.find((i: any) => i.id === clean(b.id, 80)) : null;
      if (b.id && !saved) return fail(res, 404, 'Integration not found.');
      const name = clean(saved?.name || b.name, 120) || 'webhook';
      let url: URL;
      try { url = await assertPublicUrl(clean(saved?.url || b.url, 800)); }
      catch (e: any) { return fail(res, 400, clean(e?.message, 200)); }

      const started = now();
      let test: any;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8_000);
      try {
        const r = await fetch(url.href, {
          method: 'POST',
          redirect: 'manual', // never follow a redirect into a private address
          signal: ctl.signal,
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'Lokizenith-PowerHub/1.0' },
          body: JSON.stringify({
            event: 'lokizenith.powerhub.test',
            integration: name,
            user: username === 'guest' ? 'guest' : username,
            at: new Date().toISOString(),
            message: 'Test ping from Lokizenith Power Hub.',
          }),
        });
        const respText = cleanText(await r.text().catch(() => ''), 500);
        test = {
          ok: r.status >= 200 && r.status < 400,
          status: r.status,
          ms: now() - started,
          response: respText,
          at: now(),
        };
      } catch (e: any) {
        test = {
          ok: false, status: 0, ms: now() - started, at: now(),
          error: e?.name === 'AbortError' ? 'Timed out after 8s.' : clean(e?.message || 'Request failed.', 200),
        };
      } finally {
        clearTimeout(timer);
      }
      if (saved) { saved.lastTest = test; save(d); }
      return res.json({ ok: true, test, integration: saved ? publicIntegration(saved) : undefined });
    }
    return fail(res, 400, 'action must be add, delete or test.');
  }));

  /* -------------------------------------------------------------- translate */
  app.post('/api/power/translate', wrap(async (req, res) => {
    const b = body(req);
    const text = cleanText(b.text, MAX.translate);
    if (!text) return fail(res, 400, 'text is empty.');
    const from = clean(b.from, 40) || 'auto';
    const to = clean(b.to, 40) || (isHebrew(text) ? 'English' : 'Hebrew');
    const aiText = await ai(
      `Translate the user's text${from !== 'auto' ? ` from ${from}` : ''} into ${to}. ` +
        'Return ONLY the translation, preserving line breaks and tone.',
      text.slice(0, 10_000),
      { maxTokens: 2400, temperature: 0.2, purpose: 'fast', timeoutMs: 30_000 },
    );
    if (aiText) return res.json({ ok: true, translated: aiText, from, to, ai: true });
    const fb = dictionaryTranslate(text, to);
    return res.json({
      ok: true, translated: fb.text, from, to, ai: false,
      ...(fb.coverage < 0.5
        ? { note: 'AI providers are unavailable; this is a partial word-by-word translation.' }
        : {}),
    });
  }));
}

/* ============================================================ public shapes */
function publicIntegration(i: any) {
  // Never echo anything beyond what the user themselves saved + test outcome.
  return { id: i.id, name: i.name, url: i.url, createdAt: i.createdAt, lastTest: i.lastTest || null };
}

/** The slice of a document most relevant to a question (for KB context). */
function relevantExcerpt(text: string, question: string, maxChars: number): string {
  const full = cleanText(text, MAX.kbText);
  if (full.length <= maxChars) return full;
  const q = tokens(question);
  const chunks: string[] = [];
  for (let i = 0; i < full.length; i += 1200) chunks.push(full.slice(i, i + 1200));
  const ranked = chunks
    .map((c, i) => ({ c, i, score: overlapScore(q, c) }))
    .sort((a, z) => z.score - a.score || a.i - z.i);
  const picked: typeof ranked = [];
  let total = 0;
  for (const r of ranked) {
    if (total + r.c.length > maxChars && picked.length) break;
    picked.push(r); total += r.c.length;
  }
  return picked.sort((a, z) => a.i - z.i).map((r) => r.c).join('\n…\n');
}

/* ===================================================== deterministic fallbacks */
/** Fact-like sentences from free text when no AI is available. */
function heuristicFacts(text: string): string[] {
  const cues = /(אני |שמי|קוראים לי|גר |גרה |עובד|עובדת|אוהב|אוהבת|מעדיף|מעדיפה|המשפחה|הילד|הילדה|הכלב|החתול|my name|i am|i'm|i live|i work|i like|i love|i prefer|my family|my job|my dog|my cat)/i;
  const sents = sentences(text, 120).filter((s) => s.length <= 300);
  const cued = sents.filter((s) => cues.test(s));
  const picked = (cued.length ? cued : sents.filter((s) => !s.endsWith('?'))).slice(0, 8);
  return picked.map((s) => cleanText(s, 300));
}

function heuristicMeeting(transcript: string) {
  const sents = sentences(transcript, 400);
  const decisionCues = /(הוחלט|הסכמנו|סוכם|decided|agreed|decision|we will go with)/i;
  const taskCues = /(צריך|יש ל|אחראי|אחראית|יטפל|תטפל|לבדוק|להכין|לשלוח|todo|action item|needs to|will handle|follow up)/i;
  const decisions = sents.filter((s) => decisionCues.test(s)).slice(0, 15).map((s) => cleanText(s, 400));
  const tasks = sents
    .filter((s) => taskCues.test(s) && !decisionCues.test(s))
    .slice(0, 25)
    .map((s) => {
      const owner =
        (s.match(/@([\p{L}\p{N}_.-]{2,30})/u) || [])[1] ||
        (s.match(/אחראי(?:ת)?\s*[:\-]?\s*([\p{L}]{2,20})/u) || [])[1] ||
        (s.match(/^([\p{L}]{2,20})\s+(?:יטפל|תטפל|יבדוק|תבדוק|יכין|תכין|ישלח|תשלח)/u) || [])[1] ||
        (s.match(/owner\s*[:\-]\s*([\p{L} ]{2,30})/iu) || [])[1] ||
        '';
      const due =
        (s.match(/עד\s+(?:יום\s+)?[\p{L}\p{N}\/.\- ]{2,20}/u) || [])[0] ||
        (s.match(/\b(?:by|due)\s+[\p{L}\p{N}\/.\- ]{2,20}/iu) || [])[0] ||
        (s.match(/\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?/) || [])[0] ||
        '';
      return { title: cleanText(s, 300), owner: clean(owner, 80), due: clean(due, 80) };
    });
  const summary =
    extractiveSummary(transcript, '', 4) +
    (isHebrew(transcript)
      ? ` (נמצאו ${decisions.length} החלטות ו-${tasks.length} משימות.)`
      : ` (${decisions.length} decisions and ${tasks.length} tasks detected.)`);
  return { summary, decisions, tasks };
}

function fallbackDeck(topic: string, count: number) {
  const he = isHebrew(topic);
  const kw = topKeywords(topic, 5);
  const sections: [string, string[]][] = he
    ? [
        [topic, [`מצגת על ${topic}`, 'מה נלמד היום', 'למי זה מתאים']],
        ['למה זה חשוב', [`${topic} משפיע על היומיום`, 'הזדמנויות חדשות', 'מה קורה אם מתעלמים']],
        ['רקע', ['איך הגענו לכאן', 'מושגי יסוד', kw.length ? `מילות מפתח: ${kw.join(', ')}` : 'תמונת מצב נוכחית']],
        ['נקודות מרכזיות', ['הרעיון המרכזי', 'מה מייחד את הנושא', 'נתונים ועובדות']],
        ['איך זה עובד', ['שלב אחרי שלב', 'דוגמה מעשית', 'טיפים ליישום']],
        ['דוגמאות', ['מקרה מהשטח', 'מה עבד ומה לא', 'לקחים']],
        ['אתגרים ופתרונות', ['קשיים נפוצים', 'דרכי התמודדות', 'מה כדאי להימנע ממנו']],
        ['סיכום', ['שלוש נקודות לזכור', 'הצעד הבא', 'שאלות']],
      ]
    : [
        [topic, [`A presentation about ${topic}`, 'What we will cover', 'Who this is for']],
        ['Why it matters', [`How ${topic} affects everyday life`, 'New opportunities', 'The cost of ignoring it']],
        ['Background', ['How we got here', 'Core concepts', kw.length ? `Keywords: ${kw.join(', ')}` : 'Where things stand today']],
        ['Key points', ['The main idea', 'What makes it unique', 'Facts and figures']],
        ['How it works', ['Step by step', 'A practical example', 'Implementation tips']],
        ['Examples', ['A real-world case', 'What worked and what did not', 'Lessons learned']],
        ['Challenges & solutions', ['Common pitfalls', 'Ways to handle them', 'What to avoid']],
        ['Summary', ['Three things to remember', 'The next step', 'Questions']],
      ];
  const slides: { title: string; bullets: string[]; notes: string }[] = [];
  for (let i = 0; i < count; i++) {
    const [t, bullets] = sections[Math.min(i, sections.length - 1)];
    slides.push({
      title: i < sections.length ? t : `${t} ${i - sections.length + 2}`,
      bullets,
      notes: he ? `דברו על "${t}" בהקשר של ${topic}.` : `Talk about "${t}" in the context of ${topic}.`,
    });
  }
  return { title: topic, slides };
}

/** Standalone, downloadable deck HTML (inline CSS/JS, print-friendly). */
function deckHtml(title: string, slides: { title: string; bullets: string[]; notes: string }[], rtl: boolean): string {
  const sections = slides
    .map(
      (s, i) => `<section class="slide${i === 0 ? ' active' : ''}">
  <h2>${esc(s.title)}</h2>
  <ul>${s.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
  ${s.notes ? `<aside class="notes">${esc(s.notes)}</aside>` : ''}
  <footer>${i + 1} / ${slides.length}</footer>
</section>`,
    )
    .join('\n');
  return `<!DOCTYPE html>
<html lang="${rtl ? 'he' : 'en'}" dir="${rtl ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,'Segoe UI',Arial,sans-serif;background:#0f1226;color:#f2f3ff}
.slide{display:none;min-height:100vh;padding:8vh 10vw;flex-direction:column;justify-content:center;position:relative}
.slide.active{display:flex}
h2{font-size:clamp(28px,5vw,54px);margin:0 0 24px;background:linear-gradient(90deg,#8b5cf6,#22d3ee);-webkit-background-clip:text;background-clip:text;color:transparent}
li{font-size:clamp(17px,2.4vw,26px);line-height:1.6;margin:10px 0}
.notes{margin-top:28px;padding:14px 18px;background:rgba(255,255,255,.07);border-radius:12px;font-size:15px;opacity:.85}
footer{position:absolute;bottom:20px;inset-inline-end:28px;opacity:.55;font-size:14px}
nav{position:fixed;bottom:18px;inset-inline-start:22px;display:flex;gap:8px;z-index:5}
button{background:#23264d;color:#fff;border:1px solid #3b3f7a;border-radius:10px;padding:8px 16px;cursor:pointer;font-size:15px}
button:hover{background:#2e3270}
@media print{nav{display:none}.slide{display:flex;page-break-after:always;min-height:auto}}
</style></head>
<body>
${sections}
<nav><button onclick="move(-1)">‹</button><button onclick="move(1)">›</button></nav>
<script>
let cur=0;const slides=[...document.querySelectorAll('.slide')];
function move(d){cur=Math.min(slides.length-1,Math.max(0,cur+d));slides.forEach((s,i)=>s.classList.toggle('active',i===cur));}
addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key===' ')move(document.dir==='rtl'?-1:1);if(e.key==='ArrowLeft')move(document.dir==='rtl'?1:-1);});
</script>
</body></html>`;
}

function stripFences(text: string): string {
  const t = text.trim();
  const m = t.match(/^```[a-zA-Z0-9]*\n([\s\S]*?)\n?```$/);
  return (m ? m[1] : t).trim();
}

function guessCodeExt(prompt: string): string {
  const p = prompt.toLowerCase();
  if (/python|פייתון/.test(p)) return 'py';
  if (/typescript/.test(p)) return 'ts';
  if (/html|web ?page|דף אינטרנט/.test(p)) return 'html';
  if (/css|style|עיצוב/.test(p)) return 'css';
  if (/sql|database|מסד נתונים/.test(p)) return 'sql';
  if (/bash|shell|script.*terminal/.test(p)) return 'sh';
  return 'js';
}

function safeFilename(raw: any, prompt: string, ext: string): string {
  let base = clean(raw, 80)
    .replace(/\.[a-zA-Z0-9]{1,8}$/, '')
    .replace(/[^\p{L}\p{N} _-]+/gu, '')
    .trim()
    .replace(/\s+/g, '-');
  if (!base) {
    base = tokens(prompt).slice(0, 4).join('-') || 'lokizenith-file';
  }
  return `${base.slice(0, 60)}.${ext}`;
}

function fallbackFile(kind: string, prompt: string): string {
  const he = isHebrew(prompt);
  const title = clean(prompt, 90);
  const sents = sentences(prompt, 20);
  const kw = topKeywords(prompt, 6);
  switch (kind) {
    case 'md':
      return `# ${title}\n\n${he ? '## סקירה' : '## Overview'}\n\n${prompt}\n\n` +
        `${he ? '## נקודות מרכזיות' : '## Key points'}\n\n` +
        (sents.length ? sents.map((s) => `- ${s}`).join('\n') : `- ${prompt}`) +
        (kw.length ? `\n\n${he ? '## מילות מפתח' : '## Keywords'}\n\n${kw.map((k) => `\`${k}\``).join(' ')}` : '') +
        `\n\n---\n${he ? 'נוצר ב-Lokizenith Power Hub' : 'Generated by Lokizenith Power Hub'}\n`;
    case 'txt':
      return `${title}\n${'='.repeat(Math.min(60, title.length))}\n\n${prompt}\n\n` +
        (sents.length ? sents.map((s, i) => `${i + 1}. ${s}`).join('\n') + '\n' : '');
    case 'csv': {
      const cell = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
      const rows = (sents.length ? sents : [prompt]).map((s, i) =>
        [String(i + 1), cell(clean(s, 200)), cell(he ? 'פתוח' : 'open')].join(','),
      );
      return `${he ? 'מספר,נושא,סטטוס' : 'id,item,status'}\n${rows.join('\n')}\n`;
    }
    case 'json':
      return JSON.stringify(
        {
          title, prompt, keywords: kw,
          items: (sents.length ? sents : [prompt]).map((s, i) => ({ id: i + 1, text: s })),
          createdAt: new Date().toISOString(), generator: 'Lokizenith Power Hub',
        },
        null, 2,
      );
    case 'html':
      return `<!DOCTYPE html>\n<html lang="${he ? 'he' : 'en'}" dir="${he ? 'rtl' : 'ltr'}">\n<head><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>\n` +
        `<style>body{font-family:system-ui,Arial,sans-serif;margin:0;background:#0f1226;color:#f2f3ff}` +
        `main{max-width:760px;margin:0 auto;padding:48px 24px}h1{background:linear-gradient(90deg,#8b5cf6,#22d3ee);` +
        `-webkit-background-clip:text;background-clip:text;color:transparent}li{line-height:1.7}</style></head>\n` +
        `<body><main><h1>${esc(title)}</h1><p>${esc(prompt)}</p>` +
        (sents.length ? `<ul>${sents.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : '') +
        `</main></body></html>\n`;
    case 'code': {
      const ext = guessCodeExt(prompt);
      if (ext === 'py') {
        return `# ${title}\n# Generated by Lokizenith Power Hub\n\n\ndef main():\n    """${clean(prompt, 200)}"""\n    print(${JSON.stringify(title)})\n\n\nif __name__ == "__main__":\n    main()\n`;
      }
      if (ext === 'html') return fallbackFile('html', prompt);
      if (ext === 'css') return `/* ${title} */\nbody {\n  font-family: system-ui, Arial, sans-serif;\n  margin: 0;\n}\n`;
      if (ext === 'sql') return `-- ${title}\nSELECT *\nFROM your_table\nLIMIT 100;\n`;
      if (ext === 'sh') return `#!/usr/bin/env bash\n# ${title}\nset -euo pipefail\necho ${JSON.stringify(title)}\n`;
      return `// ${title}\n// Generated by Lokizenith Power Hub\n\nfunction main() {\n  console.log(${JSON.stringify(title)});\n}\n\nmain();\n`;
    }
    default:
      return prompt;
  }
}

/* Small built-in dictionary so translation still does something with no AI. */
const DICT_HE_EN: Record<string, string> = {
  שלום: 'hello', תודה: 'thank you', בבקשה: 'please', כן: 'yes', לא: 'no', אני: 'I', אתה: 'you',
  הוא: 'he', היא: 'she', אנחנו: 'we', הם: 'they', מה: 'what', איך: 'how', למה: 'why', מתי: 'when',
  איפה: 'where', מי: 'who', טוב: 'good', רע: 'bad', גדול: 'big', קטן: 'small', חדש: 'new',
  ישן: 'old', יום: 'day', לילה: 'night', בוקר: 'morning', ערב: 'evening', היום: 'today',
  מחר: 'tomorrow', אתמול: 'yesterday', בית: 'home', עבודה: 'work', אוכל: 'food', מים: 'water',
  חבר: 'friend', משפחה: 'family', אהבה: 'love', זמן: 'time', כסף: 'money', ספר: 'book',
  מחשב: 'computer', טלפון: 'phone', עיר: 'city', ארץ: 'country', שפה: 'language', ילד: 'child',
  איש: 'man', אישה: 'woman', רוצה: 'want', צריך: 'need', יכול: 'can', אוהב: 'love', גר: 'live',
  עובד: 'work', הולך: 'go', בא: 'come', רואה: 'see', שומע: 'hear', מדבר: 'speak', לומד: 'learn',
  מאוד: 'very', גם: 'also', אבל: 'but', כי: 'because', עם: 'with', בלי: 'without', על: 'on',
  תחת: 'under', לפני: 'before', אחרי: 'after', עכשיו: 'now', תמיד: 'always', אף: 'never',
  שמח: 'happy', עצוב: 'sad', יפה: 'beautiful', מהיר: 'fast', איטי: 'slow', חם: 'hot', קר: 'cold',
};
function dictionaryTranslate(text: string, to: string): { text: string; coverage: number } {
  const toHebrew = /hebrew|עברית|^he$/i.test(to);
  const map: Record<string, string> = toHebrew
    ? Object.fromEntries(Object.entries(DICT_HE_EN).map(([k, v]) => [v.toLowerCase(), k]))
    : DICT_HE_EN;
  let total = 0;
  let hit = 0;
  const out = text.replace(/[\p{L}]+/gu, (w) => {
    total++;
    const t = map[w.toLowerCase()];
    if (t) { hit++; return t; }
    return w;
  });
  return { text: out, coverage: total ? hit / total : 0 };
}
