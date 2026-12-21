/**
 * Lokizenith Developer API — OpenAI-compatible endpoint for Lokizen 4.0 Stark.
 *   Base URL: https://lokizenith.com/api/v1
 *   POST /api/v1/chat/completions   (stream true/false)
 *   POST /api/v1/images/generations (Rewind 1.5 images, OpenAI-compatible)
 *   GET  /api/v1/models
 * Keys: "lzk_" + 40 random base62 chars. A SHA-256 hash is used for lookup; keys created after Nov 25 2026 19:40
 * are also stored AES-256-GCM encrypted (LZ_APIKEY_ENC_KEY from Secret Manager) so the owner can reveal them again.
 * Keys live on the owner's AccountRecord (apiKeys[]) so they persist with the existing store → Firestore.
 */
import type express from 'express';
import crypto from 'crypto';
import { store, persistStore, findUserByUsername, recordAuditLog } from './store.ts';
import { streamKeyedAiChain, callKeyedAiChain } from './aiKeyChain.ts';
import { getBanInfo, hasAdminAccess, isRootAdminAccount } from '../utils/authQuota.ts';
import { resolveEffectivePlan } from '../utils/subscriptionPlans.ts';
import { generateImageChain } from './mediaProviders.ts';
import type { AccountRecord } from '../utils/authQuota.ts';
import { streamFastHedged } from './starkFast.ts';
import { recordApiCall } from './apiCallLog.ts';
import { checkCounter, checkTokens } from './tierLimits.ts';
import { tierForUser, limitError } from './batch1126.ts';
import { hasAdminAccess as hasAdminAccessFn } from '../utils/authQuota.ts';

export const API_MODEL_ID = 'Ultron 4.1';
export const PUBLIC_API_BASE = 'https://lokizenith.com/api/v1';
export const PUBLIC_CHAT_URL = PUBLIC_API_BASE + '/chat/completions';
export const PUBLIC_DOCS_URL = 'https://lokizenith.com/developers';
export const IMAGE_MODEL_ID = 'Rewind 1.5';
/** Coding specialist (BUI-9, 2026-11-26). Chat keys can use it; responses report this id. */
export const CODE_MODEL_ID = 'Lokizen Code';
/** "Lokizen Code", "lokizen-code", "code", "lokicode", "coder" … → true */
export function isCodeModelName(raw: unknown): boolean {
  const c = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  return c === 'code' || c === 'coder' || c === 'coding' || c.includes('lokizencode') || c.includes('lokizenithcode') || c.includes('lokicode') || c === 'starkcode';
}
export const PUBLIC_IMAGES_URL = PUBLIC_API_BASE + '/images/generations';
export const IMG_RATE_PER_MINUTE = Math.max(1, Number(process.env.LZ_API_IMG_RPM || 10));
export const IMG_RATE_PER_DAY = Math.max(1, Number(process.env.LZ_API_IMG_RPD || 200));
export type ApiKeyScope = 'chat' | 'image' | 'both';
export function normalizeScope(raw: unknown): ApiKeyScope {
  const c = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (c === 'both' || c === 'all' || c === 'chatimage' || c === 'imagechat') return 'both';
  if (c === 'image' || c === 'images' || c.includes('rewind')) return 'image';
  return 'chat';
}
export function scopeOf(k: { scope?: string } | null | undefined): ApiKeyScope {
  const s = k?.scope;
  return s === 'image' || s === 'both' ? s : 'chat';
}
/**
 * BUI-50 (2026-12-04): unified keys. Every key (old chat-only and image-only keys too) can use every model
 * through ONE endpoint. Set LZ_API_STRICT_SCOPE=1 to restore the old per-scope checks.
 */
const strictScope = () => String(process.env.LZ_API_STRICT_SCOPE || '') === '1';
export const keyAllowsChat = (k: { scope?: string }) => !strictScope() || scopeOf(k) !== 'image';
export const keyAllowsImage = (k: { scope?: string }) => !strictScope() || scopeOf(k) !== 'chat';
/** "Rewind 1.5", "rewind", "rewind-1.5", "Rewind1.5" … → true */
export function isImageModelName(raw: unknown): boolean {
  return compactModelName(raw).includes('rewind');
}

// ---------- reveal: AES-256-GCM encryption of the raw key ----------
function encKey(): Buffer | null {
  const raw = String(process.env.LZ_APIKEY_ENC_KEY || '').trim();
  if (!raw) return null;
  return crypto.createHash('sha256').update('lz-apikey-enc:v1:' + raw, 'utf8').digest();
}
export function revealAvailable(): boolean {
  return !!encKey();
}
export function encryptApiKey(rawKey: string): string | undefined {
  const k = encKey();
  if (!k) return undefined;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(rawKey, 'utf8'), c.final()]);
  return 'v1.' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
export function decryptApiKey(blob: string | undefined): string | null {
  const k = encKey();
  if (!k || !blob || !blob.startsWith('v1.')) return null;
  try {
    const b = Buffer.from(blob.slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Lowercase and strip spaces, underscores, dots, hyphens and other punctuation. */
export function compactModelName(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const KNOWN_MODEL_COMPACT = new Set([
  'lokizenith',
  'lokizen',
  'lokizen40stark',
  'lokizenith40stark',
  'lokizen4stark',
  'lokizenith4stark',
  'lokizen40',
  'lokizenith40',
  'lokizenstark',
  'lokizenithstark',
  'stark',
  'lokizen4',
  'lokizenith4',
]);

/** Official model id is always "Lokizenith". Aliases and unknown names fall back to it (never 404). */
export function resolveApiModel(raw?: unknown): string {
  const compact = compactModelName(raw);
  if (!compact) return API_MODEL_ID;
  if (isCodeModelName(raw)) return CODE_MODEL_ID;
  if (KNOWN_MODEL_COMPACT.has(compact) || compact.includes('stark') || compact.includes('lokizenith') || compact.includes('lokizen')) {
    return API_MODEL_ID;
  }
  return API_MODEL_ID;
}

export function extractApiKeyFromHeaders(headers: Record<string, unknown> | undefined | null): string {
  const h = headers || {};
  const pick = (k: string) => String((h as any)[k] || '').trim();
  const auth = pick('authorization') || pick('Authorization');
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  if (/^lzk_[0-9A-Za-z]+$/.test(auth)) return auth;
  return pick('x-api-key') || pick('api-key');
}
export const MAX_KEYS_PER_USER = 10;
export const RATE_PER_MINUTE = Math.max(1, Number(process.env.LZ_API_RPM || 30));
export const RATE_PER_DAY = Math.max(1, Number(process.env.LZ_API_RPD || 1000));

export interface ApiKeyRecord {
  id: string;
  name: string;
  hash: string;
  prefix: string;
  last4: string;
  createdAt: number;
  lastUsedAt: number | null;
  uses: number;
  dayKey?: string;
  dayCount?: number;
  tokensOut?: number;
  /** which model the key may use (missing = 'chat', keys made before Rewind 1.5) */
  scope?: ApiKeyScope;
  /** AES-256-GCM encrypted raw key (only keys created after reveal shipped) */
  enc?: string;
  imgDayKey?: string;
  imgDayCount?: number;
  images?: number;
}

type Helpers = {
  getAuthUser: (req: express.Request) => AccountRecord | undefined | null;
  systemPrompt: () => string;
  /** Lokizen Code (coding specialist) system prompt. */
  codeSystemPrompt?: () => string;
};

const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
function randomB62(n: number): string {
  const out: string[] = [];
  while (out.length < n) {
    const buf = crypto.randomBytes(n * 2);
    for (const b of buf) {
      if (b < 248 && out.length < n) out.push(B62[b % 62]);
    }
  }
  return out.join('');
}
export function generateApiKey(): string {
  return 'lzk_' + randomB62(40);
}
export function hashApiKey(key: string): string {
  return crypto.createHash('sha256').update(String(key || ''), 'utf8').digest('hex');
}

function keysOf(u: AccountRecord): ApiKeyRecord[] {
  const a: any = u;
  if (!Array.isArray(a.apiKeys)) a.apiKeys = [];
  return a.apiKeys as ApiKeyRecord[];
}
function publicKey(k: ApiKeyRecord) {
  return {
    id: k.id,
    name: k.name,
    masked: `${k.prefix}…${k.last4}`,
    prefix: k.prefix,
    last4: k.last4,
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt || null,
    uses: k.uses || 0,
    usedToday: k.dayKey === dayKeyNow() ? k.dayCount || 0 : 0,
    imagesToday: k.imgDayKey === dayKeyNow() ? k.imgDayCount || 0 : 0,
    images: k.images || 0,
    scope: scopeOf(k),
    models: scopeOf(k) === 'both' ? [API_MODEL_ID, IMAGE_MODEL_ID] : scopeOf(k) === 'image' ? [IMAGE_MODEL_ID] : [API_MODEL_ID],
    revealable: !!k.enc,
  };
}
function dayKeyNow(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}
function cleanName(raw: unknown, fallback = 'My API key'): string {
  const s = String(raw ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 48);
  return s || fallback;
}

export function findKeyOwner(rawKey: string): { user: AccountRecord; key: ApiKeyRecord } | null {
  const k = String(rawKey || '').trim();
  if (!/^lzk_[0-9A-Za-z]{20,80}$/.test(k)) return null;
  const h = hashApiKey(k);
  const hb = Buffer.from(h, 'hex');
  for (const u of Object.values(store.users || {})) {
    const list = (u as any).apiKeys;
    if (!Array.isArray(list)) continue;
    for (const rec of list as ApiKeyRecord[]) {
      if (!rec?.hash || rec.hash.length !== 64) continue;
      if (crypto.timingSafeEqual(Buffer.from(rec.hash, 'hex'), hb)) return { user: u as AccountRecord, key: rec };
    }
  }
  return null;
}

// ---------- rate limiting (minute window in memory, day count persisted on the key) ----------
const minuteHits = new Map<string, number[]>();
const lastPersistAt = new Map<string, number>();
export type ApiKeyLimitKind = 'admin' | 'ultimate' | 'standard';

/** Request-time check: admin role or current effective Ultimate plan. A downgrade restores limits. */
export function apiKeyLimitKind(user?: AccountRecord | null, now = Date.now()): ApiKeyLimitKind {
  if (!user) return 'standard';
  if (hasAdminAccess(user) || isRootAdminAccount(user)) return 'admin';
  if (resolveEffectivePlan(user, now).effectivePlan === 'ultimate') return 'ultimate';
  return 'standard';
}

export function isUnlimitedApiOwner(user?: AccountRecord | null, now = Date.now()): boolean {
  return apiKeyLimitKind(user, now) !== 'standard';
}

function recordKeyUse(key: ApiKeyRecord, now = Date.now()): void {
  const dk = dayKeyNow(now);
  const dayCount = key.dayKey === dk ? key.dayCount || 0 : 0;
  key.dayKey = dk;
  key.dayCount = dayCount + 1;
  key.uses = (key.uses || 0) + 1;
  key.lastUsedAt = now;
}

export function checkRate(key: ApiKeyRecord, now = Date.now()): { ok: true } | { ok: false; scope: 'minute' | 'day'; retryAfter: number } {
  const arr = (minuteHits.get(key.id) || []).filter((t) => now - t < 60_000);
  if (arr.length >= RATE_PER_MINUTE) {
    minuteHits.set(key.id, arr);
    return { ok: false, scope: 'minute', retryAfter: Math.max(1, Math.ceil((60_000 - (now - arr[0])) / 1000)) };
  }
  const dk = dayKeyNow(now);
  const dayCount = key.dayKey === dk ? key.dayCount || 0 : 0;
  if (dayCount >= RATE_PER_DAY) {
    const tomorrow = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1);
    return { ok: false, scope: 'day', retryAfter: Math.max(1, Math.ceil((tomorrow - now) / 1000)) };
  }
  arr.push(now);
  minuteHits.set(key.id, arr);
  recordKeyUse(key, now);
  return { ok: true };
}

function recordImageUse(key: ApiKeyRecord, count: number, now = Date.now()): void {
  const dk = dayKeyNow(now);
  key.imgDayCount = (key.imgDayKey === dk ? key.imgDayCount || 0 : 0) + count;
  key.imgDayKey = dk;
  key.images = (key.images || 0) + count;
  key.uses = (key.uses || 0) + 1;
  key.lastUsedAt = now;
}
/** Image limits count generated images (n). Admin / Ultimate owners are unlimited. */
export function applyImageRateLimit(user: AccountRecord, key: ApiKeyRecord, count = 1, now = Date.now()):
  | { ok: true; unlimited: boolean }
  | { ok: false; unlimited: false; scope: 'minute' | 'day'; retryAfter: number } {
  const n = Math.max(1, count);
  if (isUnlimitedApiOwner(user, now)) {
    recordImageUse(key, n, now);
    return { ok: true, unlimited: true };
  }
  const mk = key.id + ':img';
  const arr = (minuteHits.get(mk) || []).filter((t) => now - t < 60_000);
  if (arr.length + n > IMG_RATE_PER_MINUTE) {
    minuteHits.set(mk, arr);
    const oldest = arr[0] ?? now;
    return { ok: false, unlimited: false, scope: 'minute', retryAfter: Math.max(1, Math.ceil((60_000 - (now - oldest)) / 1000)) };
  }
  const dk = dayKeyNow(now);
  const dayCount = key.imgDayKey === dk ? key.imgDayCount || 0 : 0;
  if (dayCount + n > IMG_RATE_PER_DAY) {
    const tomorrow = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1);
    return { ok: false, unlimited: false, scope: 'day', retryAfter: Math.max(1, Math.ceil((tomorrow - now) / 1000)) };
  }
  for (let i = 0; i < n; i++) arr.push(now);
  minuteHits.set(mk, arr);
  recordImageUse(key, n, now);
  return { ok: true, unlimited: false };
}

export function applyApiKeyRateLimit(user: AccountRecord, key: ApiKeyRecord, now = Date.now()):
  | { ok: true; unlimited: boolean }
  | { ok: false; unlimited: false; scope: 'minute' | 'day'; retryAfter: number } {
  if (isUnlimitedApiOwner(user, now)) {
    recordKeyUse(key, now);
    return { ok: true, unlimited: true };
  }
  const rate = checkRate(key, now);
  if (!rate.ok) return { ...rate, unlimited: false };
  return { ok: true, unlimited: false };
}

function persistUsageThrottled(userId: string) {
  const now = Date.now();
  if (now - (lastPersistAt.get(userId) || 0) < 60_000) return;
  lastPersistAt.set(userId, now);
  persistStore();
}

function oaiError(res: express.Response, status: number, message: string, type: string, code: string | null = null) {
  if (res.headersSent) return;
  res.status(status).json({ error: { message, type, param: null, code } });
}

// ---------- message normalisation ----------
function normalizeMessages(raw: any[]): { messages: any[]; system: string; hasImage: boolean } {
  let system = '';
  let hasImage = false;
  const messages: any[] = [];
  for (const m of Array.isArray(raw) ? raw : []) {
    if (!m || typeof m !== 'object') continue;
    const role = String(m.role || 'user');
    if (role === 'system' || role === 'developer') {
      const txt = Array.isArray(m.content)
        ? m.content.filter((p: any) => p && p.type === 'text').map((p: any) => String(p.text || '')).join('\n')
        : String(m.content ?? '');
      if (txt.trim()) system += (system ? '\n\n' : '') + txt;
      continue;
    }
    const r = role === 'assistant' ? 'assistant' : 'user';
    if (Array.isArray(m.content)) {
      const parts = m.content.filter((p: any) => p && (p.type === 'text' || (p.type === 'image_url' && p.image_url?.url)));
      if (parts.some((p: any) => p.type === 'image_url')) hasImage = true;
      if (parts.length) messages.push({ role: r, content: parts.map((p: any) => (p.type === 'text' ? { type: 'text', text: String(p.text || '') } : { type: 'image_url', image_url: { url: String(p.image_url.url) } })) });
    } else if (m.content != null) {
      messages.push({ role: r, content: String(m.content) });
    }
  }
  return { messages, system, hasImage };
}
export function messagesFromBody(body: any): { messages: any[]; system: string; hasImage: boolean } {
  if (Array.isArray(body?.messages) && body.messages.length) return normalizeMessages(body.messages);
  const prompt = body?.prompt ?? body?.input ?? body?.query ?? body?.message ?? body?.text;
  if (typeof prompt === 'string' && prompt.trim()) {
    return normalizeMessages([{ role: 'user', content: prompt }]);
  }
  if (Array.isArray(prompt) && prompt.length) {
    const text = prompt.map((p: any) => (typeof p === 'string' ? p : String(p?.text ?? p ?? ''))).join('\n');
    if (text.trim()) return normalizeMessages([{ role: 'user', content: text }]);
  }
  return normalizeMessages([]);
}
function textOnly(messages: any[]): any[] {
  return messages.map((m) => ({
    role: m.role,
    content: Array.isArray(m.content) ? m.content.filter((p: any) => p.type === 'text').map((p: any) => p.text).join('\n') : String(m.content || ''),
  }));
}
const approxTokens = (s: string) => Math.max(1, Math.ceil(String(s || '').length / 4));

export function registerApiKeyRoutes(app: express.Express, h: Helpers): void {
  // ===== CORS for the public API (browser testers, no cookies) =====
  const corsApi = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const requested = String(req.headers['access-control-request-headers'] || '').trim();
    const allow = 'Authorization, Content-Type, X-Api-Key, Api-Key, OpenAI-Organization, OpenAI-Project';
    res.setHeader('Access-Control-Allow-Headers', requested ? allow + ', ' + requested : allow);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, HEAD');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.setHeader('Access-Control-Expose-Headers', 'Retry-After, X-RateLimit-Limit-Requests, X-RateLimit-Remaining-Requests-Day');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  };
  app.use('/api/v1', corsApi);
  app.use('/v1', corsApi);

  // ===== Key management (signed-in user) =====
  const me = (req: express.Request, res: express.Response): AccountRecord | null => {
    res.setHeader('Cache-Control', 'no-store, private');
    const u = h.getAuthUser(req);
    if (!u) {
      res.status(401).json({ error: 'Please sign in to manage API keys.', code: 'AUTH_REQUIRED' });
      return null;
    }
    return u;
  };
  const listPayload = (u: AccountRecord) => {
    const kind = apiKeyLimitKind(u);
    const unlimited = kind !== 'standard';
    return {
      ok: true,
      keys: keysOf(u).slice().sort((a, b) => b.createdAt - a.createdAt).map((k) => ({ ...publicKey(k), unlimited, unlimitedReason: unlimited ? kind : null })),
      max: MAX_KEYS_PER_USER,
      model: API_MODEL_ID,
      unified: !strictScope(),
      endpoint: PUBLIC_CHAT_URL,
      baseUrl: PUBLIC_API_BASE,
      models: [
        { id: API_MODEL_ID, scope: 'chat', label: 'Ultron 4.1', kind: 'chat', endpoint: PUBLIC_CHAT_URL },
        { id: CODE_MODEL_ID, scope: 'chat', label: 'Lokizen Code', kind: 'chat', endpoint: PUBLIC_CHAT_URL },
        { id: IMAGE_MODEL_ID, scope: 'image', label: 'Rewind 1.5', kind: 'image', endpoint: PUBLIC_CHAT_URL, alsoAt: PUBLIC_IMAGES_URL },
      ],
      revealAvailable: revealAvailable(),
      imageLimits: unlimited
        ? { perMinute: null, perDay: null, unlimited: true, reason: kind }
        : { perMinute: IMG_RATE_PER_MINUTE, perDay: IMG_RATE_PER_DAY, unlimited: false, reason: null },
      unlimited,
      unlimitedReason: unlimited ? kind : null,
      limits: unlimited
        ? { perMinute: null, perDay: null, unlimited: true, reason: kind }
        : { perMinute: RATE_PER_MINUTE, perDay: RATE_PER_DAY, unlimited: false, reason: null },
    };
  };

  app.get('/api/account/api-keys', (req, res) => {
    const u = me(req, res);
    if (!u) return;
    res.json(listPayload(u));
  });

  app.post('/api/account/api-keys', (req, res) => {
    const u = me(req, res);
    if (!u) return;
    if (getBanInfo(u)) return res.status(403).json({ error: 'This account is suspended.' });
    const list = keysOf(u);
    if (list.length >= MAX_KEYS_PER_USER) {
      return res.status(400).json({ error: `You can have up to ${MAX_KEYS_PER_USER} keys. Delete one to create a new key.`, code: 'MAX_KEYS' });
    }
    const raw = generateApiKey();
    // BUI-50: new keys are unified (chat + images) unless the caller asks for a specific scope.
    const scope: ApiKeyScope = req.body?.scope == null && req.body?.model == null ? 'both' : normalizeScope(req.body?.scope ?? req.body?.model);
    const rec: ApiKeyRecord = {
      id: 'ak_' + crypto.randomBytes(6).toString('hex'),
      name: cleanName(req.body?.name, `Key ${list.length + 1}`),
      hash: hashApiKey(raw),
      prefix: raw.slice(0, 8),
      last4: raw.slice(-4),
      createdAt: Date.now(),
      lastUsedAt: null,
      uses: 0,
      scope,
    };
    const enc = encryptApiKey(raw);
    if (enc) rec.enc = enc;
    list.push(rec);
    persistStore({ immediate: true });
    res.json({ ...listPayload(u), key: raw, created: publicKey(rec) });
  });

  app.patch('/api/account/api-keys/:id', (req, res) => {
    const u = me(req, res);
    if (!u) return;
    const rec = keysOf(u).find((k) => k.id === String(req.params.id));
    if (!rec) return res.status(404).json({ error: 'Key not found.' });
    rec.name = cleanName(req.body?.name, rec.name);
    persistStore({ immediate: true });
    res.json(listPayload(u));
  });

  // Reveal a key again (owner only, signed-in session). Old hash-only keys can't be revealed.
  const revealHits = new Map<string, number[]>();
  app.post('/api/account/api-keys/:id/reveal', (req, res) => {
    const u = me(req, res);
    if (!u) return;
    const now = Date.now();
    const hits = (revealHits.get(u.id) || []).filter((t) => now - t < 60_000);
    if (hits.length >= 20) return res.status(429).json({ error: 'Too many reveals. Try again in a minute.' });
    hits.push(now);
    revealHits.set(u.id, hits);
    const rec = keysOf(u).find((k) => k.id === String(req.params.id));
    if (!rec) return res.status(404).json({ error: 'Key not found.' });
    if (!rec.enc) {
      return res.status(409).json({ error: 'Created before reveal was available — create a new one.', code: 'NOT_REVEALABLE' });
    }
    const raw = decryptApiKey(rec.enc);
    if (!raw || hashApiKey(raw) !== rec.hash) {
      return res.status(503).json({ error: 'Reveal is temporarily unavailable. Please try again later.', code: 'REVEAL_UNAVAILABLE' });
    }
    try {
      recordAuditLog({ category: 'security', actor: u.username, action: 'api_key_reveal', target: u.username, detail: `Revealed API key "${rec.name}" (${rec.prefix}…${rec.last4})` });
    } catch {}
    res.json({ ok: true, id: rec.id, key: raw });
  });

  app.delete('/api/account/api-keys/:id', (req, res) => {
    const u = me(req, res);
    if (!u) return;
    const list = keysOf(u);
    const idx = list.findIndex((k) => k.id === String(req.params.id));
    if (idx < 0) return res.status(404).json({ error: 'Key not found.' });
    list.splice(idx, 1);
    minuteHits.delete(String(req.params.id));
    minuteHits.delete(String(req.params.id) + ':img');
    persistStore({ immediate: true });
    res.json(listPayload(u));
  });

  // ===== Admin: see / revoke keys =====
  const adminGuard = (req: express.Request, res: express.Response): AccountRecord | null => {
    res.setHeader('Cache-Control', 'no-store, private');
    const u = h.getAuthUser(req);
    if (!u) {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    }
    if (!hasAdminAccess(u) && !isRootAdminAccount(u)) {
      res.status(403).json({ error: 'Admin access required.' });
      return null;
    }
    return u;
  };
  app.get('/api/admin2/api-keys', (req, res) => {
    if (!adminGuard(req, res)) return;
    const rows: any[] = [];
    for (const u of Object.values(store.users || {})) {
      for (const k of ((u as any).apiKeys || []) as ApiKeyRecord[]) {
        const kind = apiKeyLimitKind(u);
        rows.push({ ...publicKey(k), username: u.username, userId: u.id, unlimited: kind !== 'standard', unlimitedReason: kind !== 'standard' ? kind : null });
      }
    }
    rows.sort((a, b) => (b.lastUsedAt || b.createdAt) - (a.lastUsedAt || a.createdAt));
    res.json({ ok: true, keys: rows, limits: { perMinute: RATE_PER_MINUTE, perDay: RATE_PER_DAY }, imageLimits: { perMinute: IMG_RATE_PER_MINUTE, perDay: IMG_RATE_PER_DAY } });
  });
  app.post('/api/admin2/api-keys/revoke', (req, res) => {
    const actor = adminGuard(req, res);
    if (!actor) return;
    const target = findUserByUsername(String(req.body?.username || ''));
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const list = keysOf(target);
    const idx = list.findIndex((k) => k.id === String(req.body?.id || ''));
    if (idx < 0) return res.status(404).json({ error: 'Key not found.' });
    const [gone] = list.splice(idx, 1);
    minuteHits.delete(gone.id);
    persistStore({ immediate: true });
    try {
      recordAuditLog({ category: 'admin', actor: actor.username, action: 'api_key_revoke', target: target.username, detail: `Revoked API key "${gone.name}" (${gone.prefix}…${gone.last4})` });
    } catch {}
    res.json({ ok: true });
  });

  // ===== Public API =====
  const authKey = (req: express.Request, res: express.Response): { user: AccountRecord; key: ApiKeyRecord } | null => {
    const raw = extractApiKeyFromHeaders(req.headers as any);
    if (!raw) {
      oaiError(res, 401, 'Missing API key. Send it as "Authorization: Bearer lzk_...". Create one at https://lokizenith.com → Settings → API Keys.', 'invalid_request_error', 'missing_api_key');
      return null;
    }
    const found = findKeyOwner(raw);
    if (!found) {
      oaiError(res, 401, 'Invalid or revoked API key.', 'invalid_request_error', 'invalid_api_key');
      return null;
    }
    if (getBanInfo(found.user)) {
      oaiError(res, 403, 'This account is suspended.', 'permission_error', 'account_suspended');
      return null;
    }
    return found;
  };

  const modelObj = (id: string) => ({ id, object: 'model', created: 1764000000, owned_by: 'lokiz-studios' });
  const apiInfo = () => ({
    ok: true,
    name: 'Lokizenith API',
    endpoint: PUBLIC_API_BASE,
    chat_completions: PUBLIC_CHAT_URL,
    images_generations: PUBLIC_IMAGES_URL,
    models: [API_MODEL_ID, CODE_MODEL_ID, IMAGE_MODEL_ID],
    model: API_MODEL_ID,
    image_model: IMAGE_MODEL_ID,
    docs: PUBLIC_DOCS_URL,
    unified: true,
    note: `One key, one endpoint: POST ${PUBLIC_CHAT_URL} with "model":"${API_MODEL_ID}" for chat or "model":"${IMAGE_MODEL_ID}" for images. ${PUBLIC_IMAGES_URL} keeps working too.`,
    usage: { sdk_base_url: PUBLIC_API_BASE, raw_request_url: PUBLIC_CHAT_URL, image_request_url: PUBLIC_IMAGES_URL },
    endpoints: ['POST /api/v1/chat/completions', 'POST /api/v1/images/generations', 'POST /api/v1', 'POST /api/v1/completions', 'GET /api/v1/models'],
  });
  const modelsPaths = ['/api/v1/models', '/v1/models'];
  const modelIdPaths = ['/api/v1/models/:id', '/v1/models/:id'];
  app.get(modelsPaths, (req, res) => {
    if (!authKey(req, res)) return;
    res.json({ object: 'list', data: [modelObj(API_MODEL_ID), modelObj(CODE_MODEL_ID), modelObj(IMAGE_MODEL_ID)] });
  });
  app.get(modelIdPaths, (req, res) => {
    if (!authKey(req, res)) return;
    res.json(modelObj(isImageModelName(req.params.id) ? IMAGE_MODEL_ID : isCodeModelName(req.params.id) ? CODE_MODEL_ID : API_MODEL_ID));
  });

  // ===== Rewind 1.5 images (OpenAI-compatible) =====
  // Generated files for response_format=url live in memory for 1 hour.
  const IMG_TTL_MS = 60 * 60_000;
  const MAX_IMG_BYTES = 160 * 1024 * 1024;
  const imgFiles = new Map<string, { buf: Buffer; mime: string; exp: number }>();
  let imgBytes = 0;
  const sweepImgs = () => {
    const now = Date.now();
    for (const [id, f] of imgFiles) {
      if (f.exp < now || imgBytes > MAX_IMG_BYTES) {
        imgFiles.delete(id);
        imgBytes -= f.buf.length;
      }
    }
  };
  const storeImg = (buf: Buffer, mime: string): string => {
    sweepImgs();
    const id = crypto.randomBytes(18).toString('base64url');
    imgFiles.set(id, { buf, mime, exp: Date.now() + IMG_TTL_MS });
    imgBytes += buf.length;
    return id;
  };
  app.get(['/api/v1/images/files/:file', '/v1/images/files/:file'], (req, res) => {
    const id = String(req.params.file || '').replace(/\.(jpe?g|png|webp)$/i, '');
    const f = imgFiles.get(id);
    if (!f || f.exp < Date.now()) return oaiError(res, 404, 'Image not found or expired (URLs last 1 hour). Use response_format "b64_json" to keep images.', 'invalid_request_error', 'image_expired');
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'public, max-age=3600, immutable');
    res.setHeader('Content-Disposition', `inline; filename="rewind-1.5-${id.slice(0, 8)}.${f.mime === 'image/png' ? 'png' : f.mime === 'image/webp' ? 'webp' : 'jpg'}"`);
    res.end(f.buf);
  });

  const parseSize = (raw: unknown): { w: number; h: number } => {
    const m = String(raw ?? '').trim().toLowerCase().match(/^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/);
    if (!m) return { w: 1024, h: 1024 };
    const clamp = (v: number) => Math.min(1344, Math.max(512, Math.round(v / 16) * 16));
    return { w: clamp(Number(m[1])), h: clamp(Number(m[2])) };
  };
  const IMAGE_PATHS = ['/api/v1/images/generations', '/api/v1/images', '/api/v1/images/generate', '/v1/images/generations', '/v1/images', '/v1/images/generate'];
  type ImgOut =
    | { ok: true; data: any[]; ms: number; prompt: string }
    | { ok: false; status: number; message: string; type: string; code: string; retryAfter?: number };
  /** Shared by /images/generations and the unified /chat/completions ("model":"Rewind 1.5"). */
  const generateImagesForKey = async (
    req: express.Request,
    res: express.Response,
    found: { user: AccountRecord; key: ApiKeyRecord },
    opts: { prompt: string; n?: unknown; size?: unknown; width?: unknown; height?: unknown; fmt?: unknown }
  ): Promise<ImgOut> => {
    if (!keyAllowsImage(found.key)) {
      return { ok: false, status: 403, message: `This key is for ${API_MODEL_ID} chat only. Create a new key in Settings → API Keys.`, type: 'permission_error', code: 'model_not_allowed' };
    }
    const prompt = String(opts.prompt || '').trim();
    if (!prompt) return { ok: false, status: 400, message: 'Send a non-empty "prompt" string (or a user message).', type: 'invalid_request_error', code: 'invalid_prompt' };
    if (prompt.length > 4000) return { ok: false, status: 400, message: '"prompt" is too long (max 4000 characters).', type: 'invalid_request_error', code: 'prompt_too_long' };
    const n = Math.min(4, Math.max(1, Math.floor(Number(opts.n) || 1)));
    const { w, h } = parseSize(opts.size || (opts.width && opts.height ? `${opts.width}x${opts.height}` : ''));
    const fmt = String(opts.fmt || 'url').toLowerCase() === 'b64_json' ? 'b64_json' : 'url';
    const rate = applyImageRateLimit(found.user, found.key, n);
    if (!rate.ok) {
      return {
        ok: false,
        status: 429,
        retryAfter: rate.retryAfter,
        message:
          rate.scope === 'minute'
            ? `Rate limit reached: ${IMG_RATE_PER_MINUTE} images per minute per key. Try again in ${rate.retryAfter}s.`
            : `Daily limit reached: ${IMG_RATE_PER_DAY} images per day per key. Resets at 00:00 UTC.`,
        type: 'rate_limit_error',
        code: rate.scope === 'minute' ? 'rate_limit_exceeded' : 'daily_limit_exceeded',
      };
    }
    persistUsageThrottled(found.user.id);
    if (res.headersSent) {
      /* streaming already started */
    } else if (rate.unlimited) {
      res.setHeader('X-RateLimit-Limit-Requests', 'unlimited');
      res.setHeader('X-RateLimit-Remaining-Requests-Day', 'unlimited');
    } else {
      res.setHeader('X-RateLimit-Limit-Requests', String(IMG_RATE_PER_MINUTE));
      res.setHeader('X-RateLimit-Remaining-Requests-Day', String(Math.max(0, IMG_RATE_PER_DAY - (found.key.imgDayCount || 0))));
    }
    const ctl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
    const t0 = Date.now();
    const settled = await Promise.allSettled(
      Array.from({ length: n }, (_, i) => generateImageChain(i ? `${prompt}, variation ${i + 1}` : prompt, w, h, { signal: ctl.signal }))
    );
    const ok = settled.filter((x): x is PromiseFulfilledResult<any> => x.status === 'fulfilled' && !!x.value?.dataUrl).map((x) => x.value);
    if (!ok.length) return { ok: false, status: 503, message: `${IMAGE_MODEL_ID} is busy right now. Please retry in a few seconds.`, type: 'server_error', code: 'model_busy' };
    const origin = (() => {
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
      if (/(^|\.)lokizenith\.com$/i.test(host)) return 'https://' + host;
      if (host) return (String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0] || 'https') + '://' + host;
      return 'https://lokizenith.com';
    })();
    const data = ok.map((r) => {
      const m = String(r.dataUrl).match(/^data:([^;]+);base64,(.*)$/s);
      const mime = m?.[1] || 'image/jpeg';
      const b64 = m?.[2] || '';
      if (fmt === 'b64_json') return { b64_json: b64, mime, revised_prompt: prompt };
      const id = storeImg(Buffer.from(b64, 'base64'), mime);
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      return { url: `${origin}/api/v1/images/files/${id}.${ext}`, mime, revised_prompt: prompt };
    });
    const ms = Date.now() - t0;
    if (!res.headersSent) res.setHeader('X-Rewind-Ms', String(ms));
    return { ok: true, data, ms, prompt };
  };
  const sendImgErr = (res: express.Response, out: Extract<ImgOut, { ok: false }>) => {
    if (out.retryAfter) res.setHeader('Retry-After', String(out.retryAfter));
    return oaiError(res, out.status, out.message, out.type, out.code);
  };

  app.post(IMAGE_PATHS, async (req, res) => {
    const found = authKey(req, res);
    if (!found) return;
    const body = req.body || {};
    const out = await generateImagesForKey(req, res, found, {
      prompt: String(body.prompt ?? body.input ?? body.text ?? ''),
      n: body.n, size: body.size, width: body.width, height: body.height, fmt: body.response_format,
    });
    if (!out.ok) return sendImgErr(res, out);
    res.json({ created: Math.floor(Date.now() / 1000), model: IMAGE_MODEL_ID, data: out.data.map(({ mime, ...d }: any) => d) });
  });
  app.get(['/api/v1', '/api/v1/', '/v1', '/v1/'], (_req, res) => {
    res.json(apiInfo());
  });

  /** Image generation answered in Chat Completions format (content = markdown images, plus an "images" array). */
  const unifiedImageChat = async (req: express.Request, res: express.Response, found: { user: AccountRecord; key: ApiKeyRecord }, body: any) => {
    const norm = messagesFromBody(body);
    const lastUser = [...norm.messages].reverse().find((m: any) => m.role === 'user');
    const prompt = String(
      body.prompt ??
        (Array.isArray(lastUser?.content) ? lastUser.content.filter((p: any) => p?.type === 'text').map((p: any) => p.text).join('\n') : lastUser?.content ?? '')
    ).trim();
    const stream = body.stream === true || body.stream === 'true';
    const id = 'chatcmpl-' + crypto.randomBytes(12).toString('hex');
    const created = Math.floor(Date.now() / 1000);
    const reqStarted = Date.now();
    const sizeRaw = body.size || body.image_size || (body.image && body.image.size);
    const fmt = body.response_format && typeof body.response_format === 'string' ? body.response_format : body.image_format;
    let hb: ReturnType<typeof setInterval> | null = null;
    const chunk = (delta: any, finish: string | null = null, extra: any = {}) =>
      res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: IMAGE_MODEL_ID, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`);
    if (stream && prompt) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
    }
    // generateImagesForKey sets rate headers, so start the stream only after it returns (or on a heartbeat).
    const out: ImgOut = await (async (): Promise<ImgOut> => {
      if (!stream || !prompt) return generateImagesForKey(req, res, found, { prompt, n: body.n, size: sizeRaw, fmt });
      const p = generateImagesForKey(req, res, found, { prompt, n: body.n, size: sizeRaw, fmt });
      const first = await Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
      if (first) return first;
      if (!res.headersSent) { res.flushHeaders?.(); chunk({ role: 'assistant', content: '' }); }
      hb = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 5_000);
      return p;
    })().catch((e: any): ImgOut => ({ ok: false, status: 500, message: 'Internal error', type: 'server_error', code: String(e?.code || 'internal') }));
    if (hb) clearInterval(hb);
    const images = out.ok ? out.data.map(({ mime, ...d }: any) => d) : [];
    const content = out.ok
      ? out.data.map((d: any, i: number) => `![${IMAGE_MODEL_ID} image ${i + 1}](${d.url || `data:${d.mime || 'image/jpeg'};base64,${d.b64_json}`})`).join('\n\n')
      : '';
    try {
      recordApiCall({
        source: 'api', userId: found.user.id, username: found.user.username,
        plan: hasAdminAccessFn(found.user) ? 'admin' : tierForUser(found.user),
        endpoint: req.path + ' (image)' + (stream ? ' (stream)' : ''), model: IMAGE_MODEL_ID,
        tokensIn: approxTokens(prompt), tokensOut: 0, latencyMs: Date.now() - reqStarted,
        status: out.ok ? 200 : out.status, ok: out.ok, prompt, answer: out.ok ? `[${images.length} image(s)]` : '', error: out.ok ? undefined : out.code,
      } as any);
    } catch {}
    if (!stream || !prompt) {
      if (!out.ok) return sendImgErr(res, out);
      return res.json({
        id, object: 'chat.completion', created, model: IMAGE_MODEL_ID,
        choices: [{ index: 0, message: { role: 'assistant', content, images }, finish_reason: 'stop' }],
        images, data: images, latency_ms: out.ms,
        usage: { prompt_tokens: approxTokens(prompt), completion_tokens: 0, total_tokens: approxTokens(prompt) },
      });
    }
    if (!res.headersSent) {
      if (!out.ok) return sendImgErr(res, out);
      res.flushHeaders?.();
      chunk({ role: 'assistant', content: '' });
    }
    if (res.writableEnded) return;
    if (!out.ok) {
      res.write(`data: ${JSON.stringify({ error: { message: out.message, type: out.type, code: out.code } })}\n\n`);
    } else {
      chunk({ content, images });
      chunk({}, 'stop', { images, latency_ms: out.ms });
    }
    res.write('data: [DONE]\n\n');
    res.end();
  };

  const CHAT_PATHS = [
    '/api/v1',
    '/api/v1/',
    '/api/v1/chat',
    '/api/v1/chat/',
    '/api/v1/completions',
    '/api/v1/chat/completions',
    '/v1',
    '/v1/chat',
    '/v1/completions',
    '/v1/chat/completions',
  ];
  app.post(CHAT_PATHS, async (req, res) => {
    const found = authKey(req, res);
    if (!found) return;
    const body = req.body || {};
    // BUI-50: one endpoint for everything — "model":"Rewind 1.5" on /chat/completions generates images.
    if (isImageModelName(body.model)) return unifiedImageChat(req, res, found, body);
    if (!keyAllowsChat(found.key)) {
      return oaiError(res, 403, `This key is for ${IMAGE_MODEL_ID} images. Send it to ${PUBLIC_IMAGES_URL}, or create a "${API_MODEL_ID}" (or "Both") key in Settings → API Keys.`, 'permission_error', 'model_not_allowed');
    }
    const rate = applyApiKeyRateLimit(found.user, found.key);
    if (!rate.ok) {
      res.setHeader('Retry-After', String(rate.retryAfter));
      return oaiError(
        res,
        429,
        rate.scope === 'minute'
          ? `Rate limit reached: ${RATE_PER_MINUTE} requests per minute per key. Try again in ${rate.retryAfter}s.`
          : `Daily limit reached: ${RATE_PER_DAY} requests per day per key. Resets at 00:00 UTC.`,
        'rate_limit_error',
        rate.scope === 'minute' ? 'rate_limit_exceeded' : 'daily_limit_exceeded'
      );
    }
    // Admin tier limits (Limits page): API calls/day and API tokens/day per plan.
    const reqStarted = Date.now();
    const ownerIsAdmin = hasAdminAccessFn(found.user);
    if (!ownerIsAdmin) {
      const tier = tierForUser(found.user);
      const tk = checkTokens(found.user.id, tier, true);
      if (!tk.ok) return limitError(res, tk);
      const cc = checkCounter(found.user.id, tier, 'apiCallsDay', true);
      if (!cc.ok) return limitError(res, cc);
    }
    // Official id is Lokizenith; "Lokizen Code" (and code/coder/lokicode aliases) selects the coding specialist.
    const modelId = resolveApiModel(body.model);
    const isCode = modelId === CODE_MODEL_ID;
    const norm = messagesFromBody(body);
    if (!norm.messages.length) {
      return oaiError(res, 400, 'Send a non-empty "messages" array of {role, content}, or a "prompt" string.', 'invalid_request_error', 'invalid_messages');
    }
    persistUsageThrottled(found.user.id);
    if (rate.unlimited) {
      res.setHeader('X-RateLimit-Limit-Requests', 'unlimited');
      res.setHeader('X-RateLimit-Remaining-Requests-Day', 'unlimited');
    } else {
      res.setHeader('X-RateLimit-Limit-Requests', String(RATE_PER_MINUTE));
      res.setHeader('X-RateLimit-Remaining-Requests-Day', String(Math.max(0, RATE_PER_DAY - (found.key.dayCount || 0))));
    }

    const stream = body.stream === true || body.stream === 'true';
    const reqMax = Number(body.max_tokens ?? body.max_completion_tokens) || 4096;
    const maxTokens = Math.min(Math.max(reqMax, 16), 32768);
    const temperature = Number.isFinite(Number(body.temperature)) ? Math.min(Math.max(Number(body.temperature), 0), 2) : 0.4;
    const sys = (isCode && h.codeSystemPrompt ? h.codeSystemPrompt() : h.systemPrompt()) + (norm.system ? `\n\n[DEVELOPER INSTRUCTIONS]\n${norm.system}` : '');
    const promptText = sys + '\n' + JSON.stringify(textOnly(norm.messages));
    const id = 'chatcmpl-' + crypto.randomBytes(12).toString('hex');
    const created = Math.floor(Date.now() / 1000);
    const usageFor = (text: string) => {
      const p = approxTokens(promptText);
      const c = approxTokens(text);
      return { prompt_tokens: p, completion_tokens: c, total_tokens: p + c };
    };
    const ctl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ctl.abort(); });

    let ttftMs: number | undefined;
    const runText = async (onDelta?: (d: string) => void): Promise<{ ok: boolean; text: string; finish: string }> => {
      // Fast path (BUI-3): hedged, fastest-first race across hosts; first token wins.
      if (!norm.hasImage && maxTokens <= 8192) {
        let fastText = '';
        const fast = await streamFastHedged({
          mode: isCode ? 'code' : 'stark',
          messages: [{ role: 'system', content: sys }, ...textOnly(norm.messages)],
          maxTokens,
          temperature,
          signal: ctl.signal,
          hedgeMs: isCode ? 1100 : 800,
          firstTokenTimeoutMs: isCode ? 6000 : 4500,
          totalTimeoutMs: isCode ? 120_000 : 75_000,
          onDelta: (d) => { if (!fastText) ttftMs = Date.now() - reqStarted; fastText += d; onDelta?.(d); },
        });
        if (fastText) return { ok: true, text: fastText, finish: fast.cutOff || /^(length|max_tokens)$/i.test(String(fast.finishReason || '')) ? 'length' : 'stop' };
        if (ctl.signal.aborted) return { ok: false, text: '', finish: 'stop' };
      }
      if (norm.hasImage) {
        const v = await callKeyedAiChain({ messages: norm.messages, systemInstruction: sys, maxTokens: Math.min(maxTokens, 8192), temperature, purpose: 'vision', timeoutMs: 30000 });
        if (v.ok && v.text) { onDelta?.(v.text); return { ok: true, text: v.text, finish: 'stop' }; }
      }
      let text = '';
      const longForm = maxTokens > 8192;
      const r = await streamKeyedAiChain({
        messages: [{ role: 'system', content: sys }, ...textOnly(norm.messages)],
        maxTokens,
        temperature,
        purpose: isCode ? 'code' : 'quality',
        longForm,
        autoContinueRounds: longForm ? 2 : 0,
        overallBudgetMs: longForm ? 180_000 : 90_000,
        firstTokenTimeoutMs: 6000,
        totalTimeoutMs: longForm ? 150_000 : 60_000,
        signal: ctl.signal,
        onDelta: (d) => { if (!text && !ttftMs) ttftMs = Date.now() - reqStarted; text += d; onDelta?.(d); },
      });
      if (text) return { ok: true, text, finish: r.cutOff || r.finishReason === 'length' ? 'length' : 'stop' };
      const c = await callKeyedAiChain({ messages: [{ role: 'system', content: sys }, ...textOnly(norm.messages)], maxTokens: Math.min(maxTokens, 8192), temperature, purpose: 'quality', timeoutMs: 30000 });
      if (c.ok && c.text) { onDelta?.(c.text); return { ok: true, text: c.text, finish: 'stop' }; }
      return { ok: false, text: '', finish: 'stop' };
    };

    let loggedCall = false;
    const lastUserPrompt = (() => {
      const u = [...norm.messages].reverse().find((m: any) => m.role === 'user');
      const c = u?.content;
      return Array.isArray(c) ? c.filter((p: any) => p?.type === 'text').map((p: any) => p.text).join('\n') + (c.some((p: any) => p?.type === 'image_url') ? ' [+image]' : '') : String(c ?? '');
    })();
    const logCall = (status: number, text: string, ok: boolean, streamed: boolean) => {
      if (loggedCall) return;
      loggedCall = true;
      try {
        recordApiCall({
          source: 'api',
          userId: found.user.id,
          username: found.user.username,
          plan: ownerIsAdmin ? 'admin' : tierForUser(found.user),
          endpoint: req.path + (streamed ? ' (stream)' : ''),
          model: modelId === CODE_MODEL_ID ? 'Lokizen Code' : 'Ultron 4.1',
          tokensIn: approxTokens(promptText),
          tokensOut: text ? approxTokens(text) : 0,
          latencyMs: Date.now() - reqStarted,
          ttftMs,
          status,
          ok,
          prompt: (norm.system ? `[system] ${norm.system.slice(0, 600)}\n` : '') + lastUserPrompt,
          answer: text,
          error: ok ? undefined : 'model_busy',
        });
      } catch {}
    };
    try {
      if (stream) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        const chunk = (delta: any, finish: string | null = null, extra: any = {}) =>
          res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: modelId, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`);
        chunk({ role: 'assistant', content: '' });
        const hb = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 10_000);
        let out: { ok: boolean; text: string; finish: string };
        try {
          out = await runText((d) => { if (d && !res.writableEnded) chunk({ content: d }); });
        } finally {
          clearInterval(hb);
        }
        logCall(out.ok ? 200 : 503, out.text, out.ok, true);
        if (res.writableEnded) return;
        if (!out.ok) {
          res.write(`data: ${JSON.stringify({ error: { message: `${isCode ? 'Lokizen Code' : 'Lokizen 4.0 Stark'} is busy right now. Please retry in a few seconds.`, type: 'server_error', code: 'model_busy' } })}\n\n`);
        } else {
          const includeUsage = body.stream_options?.include_usage === true;
          chunk({}, out.finish, includeUsage ? { usage: usageFor(out.text) } : {});
        }
        res.write('data: [DONE]\n\n');
        res.end();
      } else {
        const out = await runText();
        logCall(out.ok ? 200 : 503, out.text, out.ok, false);
        if (!out.ok) return oaiError(res, 503, `${isCode ? 'Lokizen Code' : 'Lokizen 4.0 Stark'} is busy right now. Please retry in a few seconds.`, 'server_error', 'model_busy');
        found.key.tokensOut = (found.key.tokensOut || 0) + approxTokens(out.text);
        res.json({
          id,
          object: 'chat.completion',
          created,
          model: modelId,
          choices: [{ index: 0, message: { role: 'assistant', content: out.text }, finish_reason: out.finish }],
          usage: usageFor(out.text),
        });
      }
    } catch (e: any) {
      logCall(500, '', false, stream);
      if (stream && res.headersSent) {
        try {
          res.write(`data: ${JSON.stringify({ error: { message: 'Internal error', type: 'server_error' } })}\n\ndata: [DONE]\n\n`);
          res.end();
        } catch {}
      } else {
        oaiError(res, 500, 'Internal error', 'server_error');
      }
    }
  });

  // Unknown /api/v1/* and /v1/* → JSON 404 (never the SPA HTML)
  app.all(['/api/v1/*', '/v1/*'], (req, res) => oaiError(res, 404, `Unknown endpoint ${req.method} ${req.path}. See ${PUBLIC_DOCS_URL}`, 'invalid_request_error', 'not_found'));
  app.all(['/api/v1', '/api/v1/', '/v1', '/v1/'], (req, res) => oaiError(res, 404, `Unknown endpoint ${req.method} ${req.path}. See ${PUBLIC_DOCS_URL}`, 'invalid_request_error', 'not_found'));

  // ===== Docs =====
  app.get(['/developers', '/developers/', '/api', '/api/', '/api/docs'], (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.type('html').send(DOCS_HTML);
  });
}

const DOCS_HTML = String.raw`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lokizenith API: Lokizen 4.0 Stark chat and Rewind 1.5 image API</title><meta name="description" content="Developer guide for the Lokizenith API: chat completions with Lokizen 4.0 Stark and image generation with Rewind 1.5, in a widely supported format."><link rel="canonical" href="https://lokizenith.com/developers"><link rel="icon" href="/favicon.ico">
<style>
:root{--acc:#00ff9c;--bg:#030806;--panel:rgba(10,24,17,.7);--line:rgba(0,255,156,.18);--text:#e8fff4;--muted:#8fb8a5}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(1200px 600px at 20% -10%,rgba(0,255,156,.12),transparent),var(--bg);color:var(--text);font:15px/1.6 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:860px;margin:0 auto;padding:32px 18px 60px}a{color:var(--acc)}
h1{font-size:2rem;margin:.2em 0;letter-spacing:-.02em}h2{margin-top:2em;font-size:1.25rem}
.pill{display:inline-block;background:rgba(0,255,156,.12);border:1px solid var(--line);color:var(--acc);border-radius:99px;padding:2px 10px;font-size:.8rem;font-weight:700}
.card{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px 18px;margin:14px 0}
code,pre{font-family:'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace}
pre{background:#010403;border:1px solid var(--line);border-radius:12px;padding:14px;overflow:auto;font-size:.85rem;position:relative;white-space:pre}
.cp{position:absolute;top:8px;right:8px;background:rgba(0,255,156,.15);color:var(--acc);border:1px solid var(--line);border-radius:8px;padding:3px 10px;cursor:pointer;font:600 .75rem Inter,sans-serif}
.tabs{display:flex;gap:6px;margin-top:10px}.tabs button{background:transparent;border:1px solid var(--line);color:var(--muted);border-radius:10px;padding:6px 12px;cursor:pointer;font-weight:600}.tabs button.on{background:var(--acc);color:#02140b;border-color:var(--acc)}
table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid var(--line);padding:8px;text-align:left;vertical-align:top}th{color:var(--muted);font-weight:600}
.muted{color:var(--muted)}
</style><link rel="stylesheet" href="/page-transitions.css?v=1"></head><body><main>
<span class="pill">Lokizenith API</span>
<h1>Lokizenith API</h1>
<p class="muted">Use Lokizenith (chat) and Rewind 1.5 (images) in your own apps, scripts and bots. The API speaks the same format as the OpenAI Chat Completions and Images APIs, so most SDKs and tools work by just changing the base URL.</p>
<div class="card"><b>1. Get a key</b><br><span class="muted">Open <a href="/">lokizenith.com</a> → ⚙ Settings → <b>API Keys</b>, give it a name and tap Create. Every key works for <b>all models</b>: Lokizenith chat, Lokizen Code and Rewind 1.5 images. You can reveal and copy new keys again later with the 👁 Show button.</span></div>
<div class="card"><b>2. Endpoint (the request URL)</b><pre id="base">https://lokizenith.com/api/v1/chat/completions</pre><span class="muted">This is the full URL to use in testers, curl, fetch, and any tool that asks for an API URL. An <b>endpoint</b> is simply the web address your code sends messages to. Your key proves it's you.</span>
<p class="muted" style="margin:12px 0 6px"><b>Base URL (for SDKs)</b> — put this in the OpenAI Python/JS client as <code>base_url</code>:</p>
<pre>https://lokizenith.com/api/v1</pre>
<span class="muted">POST to the base URL also works, so testers that send to <code>/api/v1</code> itself will get a reply.</span>
<p class="muted" style="margin:12px 0 0"><b>One key, one endpoint.</b> The same URL and the same key do chat <i>and</i> images: just change <code>"model"</code>. With <code>"model":"Rewind 1.5"</code> the reply's <code>content</code> is the image as Markdown (<code>![..](url)</code>) and the response also has an <code>images</code> array (<code>[{"url"}]</code>, or <code>b64_json</code> with <code>"response_format":"b64_json"</code>). Options: <code>size</code>, <code>n</code> (1–4).</p>
<pre>curl https://lokizenith.com/api/v1/chat/completions \
  -H "Authorization: Bearer lzk_YOUR_KEY" -H "Content-Type: application/json" \
  -d '{"model":"Rewind 1.5","messages":[{"role":"user","content":"a red fox in a snowy forest"}],"size":"1024x1024"}'</pre></div>
<div class="card"><b>3. Model</b><pre>Lokizenith</pre><span class="muted">The official name is <code>Lokizenith</code>. Older names such as <code>lokizen-4.0-stark</code>, <code>stark</code>, or "Lokizen 4.0 Stark" still work, and unknown names fall back to Lokizenith.<br>Images: <code>Rewind 1.5</code> (also <code>rewind</code>, <code>rewind-1.5</code>).</span></div>
<h2>Chat examples (Lokizenith)</h2>
<div class="tabs" id="tabs"><button class="on" data-t="curl">curl</button><button data-t="py">Python</button><button data-t="js">JavaScript</button><button data-t="stream">Streaming</button></div>
<pre data-c="curl">curl https://lokizenith.com/api/v1/chat/completions \
  -H "Authorization: Bearer lzk_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"Lokizenith","messages":[{"role":"user","content":"Hello Stark!"}]}'</pre>
<pre data-c="py" hidden># pip install openai
from openai import OpenAI

client = OpenAI(base_url="https://lokizenith.com/api/v1", api_key="lzk_YOUR_KEY")
reply = client.chat.completions.create(
    model="Lokizenith",
    messages=[{"role": "user", "content": "Hello Stark!"}],
)
print(reply.choices[0].message.content)</pre>
<pre data-c="js" hidden>// Works in Node 18+ and the browser
const res = await fetch("https://lokizenith.com/api/v1/chat/completions", {
  method: "POST",
  headers: { "Authorization": "Bearer lzk_YOUR_KEY", "Content-Type": "application/json" },
  body: JSON.stringify({
    model: "Lokizenith",
    messages: [{ role: "user", content: "Hello Stark!" }],
  }),
});
const data = await res.json();
console.log(data.choices[0].message.content);</pre>
<pre data-c="stream" hidden># Streaming (Server-Sent Events) — tokens arrive as they are written
curl -N https://lokizenith.com/api/v1/chat/completions \
  -H "Authorization: Bearer lzk_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"Lokizenith","stream":true,"messages":[{"role":"user","content":"Write a haiku"}]}'

# Python: client.chat.completions.create(..., stream=True)
# then: for chunk in stream: print(chunk.choices[0].delta.content or "", end="")</pre>
<h2>Image examples (Rewind 1.5)</h2>
<p class="muted">Rewind 1.5 is Lokizenith's image model. Any key works. Use the unified chat endpoint above or the classic Images endpoint below. Typical time: 2–5 seconds per image.</p>
<div class="tabs" id="itabs"><button class="on" data-t="icurl">curl</button><button data-t="ipy">Python</button><button data-t="ijs">JavaScript</button></div>
<pre data-i="icurl">curl https://lokizenith.com/api/v1/images/generations \
  -H "Authorization: Bearer lzk_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"Rewind 1.5","prompt":"a red fox in a snowy forest at sunrise","size":"1024x1024","response_format":"url"}'</pre>
<pre data-i="ipy" hidden># pip install openai
import base64
from openai import OpenAI

client = OpenAI(base_url="https://lokizenith.com/api/v1", api_key="lzk_YOUR_KEY")
img = client.images.generate(
    model="Rewind 1.5",
    prompt="a red fox in a snowy forest at sunrise",
    size="1024x1024",
    response_format="b64_json",
)
open("fox.jpg", "wb").write(base64.b64decode(img.data[0].b64_json))</pre>
<pre data-i="ijs" hidden>const res = await fetch("https://lokizenith.com/api/v1/images/generations", {
  method: "POST",
  headers: { "Authorization": "Bearer lzk_YOUR_KEY", "Content-Type": "application/json" },
  body: JSON.stringify({ model: "Rewind 1.5", prompt: "a red fox in a snowy forest at sunrise", size: "1024x1024" }),
});
const data = await res.json();
console.log(data.data[0].url); // open it in the browser (link lasts 1 hour)</pre>
<h2>Reference</h2>
<div class="card"><table>
<tr><th>Request</th><th>What it does</th></tr>
<tr><td><code>POST /api/v1/chat/completions</code></td><td>Send <code>messages</code> (system / user / assistant), get Lokizenith's reply. Options: <code>stream</code>, <code>max_tokens</code> (up to 32768), <code>temperature</code>. Images via <code>image_url</code> data URLs. Also accepted: <code>POST /api/v1</code>, <code>/api/v1/chat</code>, <code>/api/v1/completions</code> (with <code>messages</code> or <code>prompt</code>).</td></tr>
<tr><td><code>POST /api/v1/images/generations</code></td><td>Rewind 1.5 images. Body: <code>prompt</code> (required), <code>n</code> (1–4), <code>size</code> (e.g. <code>1024x1024</code>, <code>1344x768</code>, <code>768x1344</code>; 512–1344), <code>response_format</code> (<code>url</code> — link valid 1 hour, or <code>b64_json</code>). Returns <code>{"data":[{"url"}|{"b64_json"}]}</code> like OpenAI.</td></tr>
<tr><td><code>GET /api/v1/models</code></td><td>Lists available models: <code>Lokizenith</code> (chat), <code>Lokizen Code</code> (coding) and <code>Rewind 1.5</code> (images). All of them work on <code>/api/v1/chat/completions</code>.</td></tr>
<tr><td><code>GET /api/v1</code></td><td>JSON info: endpoint, models and docs link (no key required).</td></tr>
</table></div>
<div class="card"><table>
<tr><th>Status</th><th>Meaning</th></tr>
<tr><td>401</td><td>Missing, wrong or revoked key.</td></tr>
<tr><td>403</td><td>The account is suspended (keys are no longer limited to one model).</td></tr>
<tr><td>429</td><td>Rate limit for regular keys: chat <b>30 requests / minute</b> and <b>1,000 requests / day</b>; images <b>10 images / minute</b> and <b>200 images / day</b> per key. See the <code>Retry-After</code> header. Keys owned by <b>admin</b> accounts or <b>Loki Ultimate</b> subscribers have no limits. If an Ultimate plan expires or is downgraded, the normal limits apply again automatically.</td></tr>
<tr><td>503</td><td>Model busy — retry after a few seconds.</td></tr>
</table></div>
<p class="muted">Keep your key secret — anyone with it can use your quota. You can rename or delete keys anytime in Settings → API Keys. Made by Lokiz Studios.</p>
</main><script>
document.querySelectorAll('pre').forEach(function(p){var b=document.createElement('button');b.className='cp';b.textContent='Copy';b.onclick=function(){navigator.clipboard.writeText(p.childNodes[0].textContent.trim()).then(function(){b.textContent='Copied ✓';setTimeout(function(){b.textContent='Copy'},1500)})};p.appendChild(b)});
document.getElementById('itabs').onclick=function(e){var t=e.target.closest('button');if(!t)return;document.querySelectorAll('#itabs button').forEach(function(x){x.classList.toggle('on',x===t)});document.querySelectorAll('pre[data-i]').forEach(function(p){p.hidden=p.dataset.i!==t.dataset.t})};
document.getElementById('tabs').onclick=function(e){var t=e.target.closest('button');if(!t)return;document.querySelectorAll('#tabs button').forEach(function(x){x.classList.toggle('on',x===t)});document.querySelectorAll('pre[data-c]').forEach(function(p){p.hidden=p.dataset.c!==t.dataset.t})};
</script></body></html>`;
