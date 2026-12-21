/**
 * Admin "API Calls" log (BUI-5, 2026-11-26).
 * Every developer-API call (/v1) and in-app AI call (chat, images, LokiCode, vision, search …) is recorded:
 * user, endpoint, public model name, tokens in/out, latency, status, prompt + answer (truncated), time.
 *
 * Bounded by design (Firestore free tier):
 *  - in-memory ring buffer (RING_MAX entries)
 *  - batched to Firestore every FLUSH_MS as ONE doc per batch in lz_api_calls (≈ ≤288 writes/day)
 *  - prompt/answer truncated, base64 media stripped, 7-day retention (old batch docs deleted daily)
 */
import crypto from 'crypto';
import { EXTRA_COLLECTIONS, listDocs, writeDoc, deleteDoc } from './extrasStore.ts';

export interface ApiCallEntry {
  id: string;
  ts: number;
  source: 'api' | 'app';
  userId: string;
  username: string;
  plan: string;
  endpoint: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  ttftMs?: number;
  status: number;
  ok: boolean;
  prompt: string;
  answer: string;
  error?: string;
  ip?: string;
}

const RING_MAX = Math.max(200, Number(process.env.LZ_APICALL_RING || 3000));
const FLUSH_MS = Math.max(60_000, Number(process.env.LZ_APICALL_FLUSH_MS || 5 * 60_000));
const RETENTION_DAYS = Math.max(1, Number(process.env.LZ_APICALL_RETENTION_DAYS || 7));
const PROMPT_MAX = 3000;
const ANSWER_MAX = 6000;
const BATCH_MAX_BYTES = 750_000;

const ring: ApiCallEntry[] = [];
let pending: ApiCallEntry[] = [];
let loaded = false;

/** Never let internal engine/vendor names reach the admin UI either; public names only. */
const VENDOR_RE = /\b(gemini|groq|cerebras|openrouter|nvidia|nim|gpt-?[\w.-]*|openai|anthropic|claude|llama[\w.-]*|mistral|codestral|deepseek|qwen[\w.-]*|grok|xai|sambanova|together|fireworks|flux[\w.-]*|cloudflare|kimi[\w.-]*|glm[\w.-]*|gemma[\w.-]*|imagen[\w.-]*|pollinations)\b/gi;
export function publicModelName(raw: unknown, fallback = 'Lokizen 4.0 Stark'): string {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  const c = s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (c.includes('rewind') || c === 'image') return 'Rewind 1.5';
  if (c.includes('code') || c.includes('lokicode')) return 'Lokizen Code';
  if (c.includes('fera')) return 'Lokizen Fera';
  if (c.includes('stark') || c.includes('lokizen') || c === 'auto') return 'Lokizen 4.0 Stark';
  const cleaned = s.replace(VENDOR_RE, '').replace(/[\/:]+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, 40) : fallback;
}

export function stripMedia(s: string): string {
  return s.replace(/data:[a-z]+\/[\w+.-]+;base64,[A-Za-z0-9+/=]{40,}/g, '[media]');
}
export function trunc(s: unknown, n: number): string {
  const t = stripMedia(typeof s === 'string' ? s : (() => { try { return JSON.stringify(s); } catch { return String(s); } })());
  return t.length > n ? t.slice(0, n) + ` … [+${t.length - n} chars]` : t;
}
export const approxTokens = (s: string) => Math.ceil(String(s || '').length / 3.6);

type Listener = (e: ApiCallEntry) => void;
const listeners: Listener[] = [];
export function onApiCall(fn: Listener) { listeners.push(fn); }

export function recordApiCall(e: Omit<ApiCallEntry, 'id' | 'ts' | 'prompt' | 'answer'> & { ts?: number; prompt?: unknown; answer?: unknown }): ApiCallEntry {
  const entry: ApiCallEntry = {
    ...e,
    id: crypto.randomBytes(8).toString('hex'),
    ts: e.ts || Date.now(),
    model: publicModelName(e.model),
    prompt: trunc(e.prompt ?? '', PROMPT_MAX),
    answer: trunc(e.answer ?? '', ANSWER_MAX),
    error: e.error ? trunc(e.error, 300).replace(VENDOR_RE, 'engine') : undefined,
  };
  ring.push(entry);
  if (ring.length > RING_MAX) ring.splice(0, ring.length - RING_MAX);
  pending.push(entry);
  for (const l of listeners) { try { l(entry); } catch {} }
  return entry;
}

function batchId(ts: number) {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}-${crypto.randomBytes(2).toString('hex')}`;
}

let flushing = false;
export async function flushApiCalls(): Promise<void> {
  if (flushing || !pending.length) return;
  flushing = true;
  const take = pending;
  pending = [];
  try {
    // split into docs under BATCH_MAX_BYTES
    let cur: ApiCallEntry[] = [];
    let bytes = 0;
    const docs: ApiCallEntry[][] = [];
    for (const e of take) {
      const b = Buffer.byteLength(JSON.stringify(e), 'utf8');
      if (bytes + b > BATCH_MAX_BYTES && cur.length) { docs.push(cur); cur = []; bytes = 0; }
      cur.push(e); bytes += b;
    }
    if (cur.length) docs.push(cur);
    for (const d of docs.slice(0, 6)) await writeDoc(EXTRA_COLLECTIONS.apiCalls, batchId(d[0].ts), { v: 1, entries: d });
  } catch (e: any) {
    console.warn('[apiCalls] flush failed', String(e?.message || e).slice(0, 120));
  } finally {
    flushing = false;
  }
}

async function sweepOld(): Promise<void> {
  const cutoff = batchId(Date.now() - RETENTION_DAYS * 86400_000).slice(0, 8);
  const old = await listDocs(EXTRA_COLLECTIONS.apiCalls, { idsOnly: true, limit: 300 });
  let n = 0;
  for (const d of old) {
    if (d.id.slice(0, 8) < cutoff) { await deleteDoc(EXTRA_COLLECTIONS.apiCalls, d.id); n++; }
    if (n >= 150) break;
  }
}

export async function initApiCallLog(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    // load the last ~2 days into the ring buffer (bounded reads)
    const since = batchId(Date.now() - 2 * 86400_000).slice(0, 8);
    const docs = await listDocs<{ entries: ApiCallEntry[] }>(EXTRA_COLLECTIONS.apiCalls, { startAt: since, limit: 400 });
    const all: ApiCallEntry[] = [];
    for (const d of docs) if (d.value && Array.isArray(d.value.entries)) all.push(...d.value.entries);
    all.sort((a, b) => a.ts - b.ts);
    const have = new Set(ring.map((r) => r.id));
    const merged = [...all.filter((e) => !have.has(e.id)), ...ring].sort((a, b) => a.ts - b.ts);
    ring.length = 0;
    ring.push(...merged.slice(-RING_MAX));
  } catch {}
  const t = setInterval(() => { void flushApiCalls(); }, FLUSH_MS);
  (t as any).unref?.();
  const s = setInterval(() => { void sweepOld(); }, 24 * 3600_000);
  (s as any).unref?.();
  setTimeout(() => { void sweepOld(); }, 120_000).unref?.();
  const onExit = () => { void flushApiCalls(); };
  process.once('SIGTERM', onExit);
}

export interface ApiCallQuery { q?: string; source?: string; status?: string; user?: string; model?: string; endpoint?: string; before?: number; limit?: number }
export function queryApiCalls(qry: ApiCallQuery) {
  const limit = Math.max(1, Math.min(Number(qry.limit) || 100, 500));
  const q = String(qry.q || '').toLowerCase().trim();
  const user = String(qry.user || '').toLowerCase().trim();
  const model = String(qry.model || '').toLowerCase().trim();
  const ep = String(qry.endpoint || '').toLowerCase().trim();
  const out: ApiCallEntry[] = [];
  let matched = 0;
  for (let i = ring.length - 1; i >= 0; i--) {
    const e = ring[i];
    if (qry.before && e.ts >= qry.before) continue;
    if (qry.source && qry.source !== 'all' && e.source !== qry.source) continue;
    if (qry.status === 'ok' && !e.ok) continue;
    if (qry.status === 'error' && e.ok) continue;
    if (user && !e.username.toLowerCase().includes(user)) continue;
    if (model && !e.model.toLowerCase().includes(model)) continue;
    if (ep && !e.endpoint.toLowerCase().includes(ep)) continue;
    if (q && !(e.prompt.toLowerCase().includes(q) || e.answer.toLowerCase().includes(q) || e.username.toLowerCase().includes(q) || e.endpoint.toLowerCase().includes(q))) continue;
    matched++;
    if (out.length < limit) out.push(e);
  }
  const list = out.map((e) => ({ ...e, prompt: e.prompt.slice(0, 220), answer: e.answer.slice(0, 220) }));
  return { items: list, matched, total: ring.length };
}
export function getApiCall(id: string): ApiCallEntry | null {
  for (let i = ring.length - 1; i >= 0; i--) if (ring[i].id === id) return ring[i];
  return null;
}
export function apiCallStats(sinceMs = 24 * 3600_000) {
  const since = Date.now() - sinceMs;
  let n = 0, errors = 0, tokIn = 0, tokOut = 0, lat = 0, api = 0, app = 0;
  const byModel: Record<string, number> = {};
  const byEndpoint: Record<string, number> = {};
  const users = new Set<string>();
  for (const e of ring) {
    if (e.ts < since) continue;
    n++; if (!e.ok) errors++;
    tokIn += e.tokensIn; tokOut += e.tokensOut; lat += e.latencyMs;
    if (e.source === 'api') api++; else app++;
    byModel[e.model] = (byModel[e.model] || 0) + 1;
    byEndpoint[e.endpoint] = (byEndpoint[e.endpoint] || 0) + 1;
    if (e.username) users.add(e.username);
  }
  return { calls: n, errors, tokensIn: tokIn, tokensOut: tokOut, avgLatencyMs: n ? Math.round(lat / n) : 0, api, app, users: users.size, byModel, byEndpoint, bufferSize: ring.length, bufferMax: RING_MAX };
}
