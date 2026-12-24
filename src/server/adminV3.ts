/**
 * Admin panel v3 additions: Analytics, Chats & moderation, API control, Controls (AI + features), System,
 * plus extra per-user and bulk actions. Every route is admin-only on the server and audit-logged.
 * Settings live on store.platformConfig.adminV3 (never sent to regular users; see publicPlatformConfig).
 */
import crypto from 'node:crypto';
import os from 'node:os';
import type express from 'express';
import {
  store,
  persistStore,
  findUserByUsername,
  recordAuditLog,
  adminSetUserPlan,
  adminBanUser,
  adminUnbanUser,
  adminResetUsers,
  adminDeleteUser,
  addNotification,
  logoutToken,
  mergeAndSaveUserData,
  getPersistenceStatus,
  forceFlushStoreNow,
  getDurableStorageMode,
} from './store.ts';
import {
  hasAdminAccess,
  isRootAdminAccount,
  getAccountAdminAccess,
  hasAdminModulePermission,
  sanitizeAccount,
  type AccountRecord,
} from '../utils/authQuota.ts';
import { resolveEffectivePlan } from '../utils/subscriptionPlans.ts';
import { verifiedEmailOf, adminValidEmail } from './accountSecurity.ts';
import { getConfiguredKeyChainSummary, getProviderHealthStats } from './aiKeyChain.ts';
import { extractApiKeyFromHeaders, findKeyOwner } from './apiKeys.ts';

const TZ = 'Asia/Jerusalem';
const DAY = 86_400_000;
const STARTED_AT = Date.now();

// ---------------- error log ring (redacted) ----------------
type LogLine = { ts: number; level: 'error' | 'warn'; text: string };
const LOG_RING: LogLine[] = [];
const REDACT: RegExp[] = [
  /AIza[0-9A-Za-z_\-]{20,}/g,
  /\bsk-[A-Za-z0-9_\-]{12,}/g,
  /\blzk_[A-Za-z0-9]{12,}/g,
  /\bre_[A-Za-z0-9_]{16,}/g,
  /\bgsk_[A-Za-z0-9]{16,}/g,
  /\bxai-[A-Za-z0-9]{16,}/g,
  /Bearer\s+[A-Za-z0-9._\-]{12,}/gi,
  /([?&](?:key|token|api_key|apikey|password)=)[^&\s"']+/gi,
  /\b[a-f0-9]{40,}\b/gi,
  /\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{5,}/g,
];
export function redactLogText(s: string): string {
  let out = String(s || '');
  for (const r of REDACT) out = out.replace(r, (m, p1) => (typeof p1 === 'string' && m.startsWith(p1) ? p1 + '[hidden]' : '[hidden]'));
  return out.slice(0, 600);
}
function pushLog(level: 'error' | 'warn', args: any[]) {
  try {
    const text = args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' ');
    LOG_RING.push({ ts: Date.now(), level, text: redactLogText(text) });
    if (LOG_RING.length > 300) LOG_RING.splice(0, LOG_RING.length - 300);
  } catch {}
}
const g: any = globalThis as any;
if (!g.__lzAdminLogHooked) {
  g.__lzAdminLogHooked = true;
  const oe = console.error.bind(console);
  const ow = console.warn.bind(console);
  console.error = (...a: any[]) => { pushLog('error', a); oe(...a); };
  console.warn = (...a: any[]) => { pushLog('warn', a); ow(...a); };
}

// ---------------- settings ----------------
export const FEATURE_FLAGS: { id: string; label: string; paths: RegExp[] }[] = [
  { id: 'image', label: 'Image generation', paths: [/^\/api\/image(\/generate)?\/?$/, /^\/(api\/)?v1\/images/] },
  { id: 'video', label: 'Video generation', paths: [/^\/api\/video\/generate/] },
  { id: 'lokicode', label: 'LokiCode', paths: [/^\/api\/lokicode\/(stream|generate|ideas)/] },
  { id: 'eureka', label: 'EurekaWorld workspace', paths: [/^\/api\/eureka\/(start|act|prompt|link|upload-lsl)/] },
  { id: 'api', label: 'Developer API (all keys)', paths: [/^\/(api\/)?v1\//, /^\/(api\/)?v1\/?$/] },
  { id: 'search', label: 'Web search', paths: [/^\/api\/search\/?$/] },
  { id: 'files', label: 'File analysis', paths: [/^\/api\/files\/(analyze|extract)/] },
  { id: 'voice', label: 'Voice (speech + transcribe)', paths: [/^\/api\/(tts|transcribe)\/?$/] },
  { id: 'teams', label: 'Team chats', paths: [/^\/api\/team-chats\/[^/]+\/messages/] },
];
export const MODELS = [
  { id: 'stark', label: 'Lokizen 4.0 Stark' },
  { id: 'fera', label: 'Lokizenith 3.5 Fera' },
];

type KeyOverride = { disabled?: boolean; perDay?: number; perMinute?: number; note?: string };
type V3 = {
  flags: Record<string, boolean>;
  models: Record<string, { enabled: boolean; directive: string }>;
  bannedWords: string[];
  bannedEnabled: boolean;
  keyOverrides: Record<string, KeyOverride>;
  bannerSchedule: { text: string; theme: string; startAt: number; endAt: number; state: 'scheduled' | 'live' | 'done'; by: string } | null;
  modQueue: { id: string; ts: number; username: string; word: string; path: string; excerpt: string; status: 'open' | 'dismissed' }[];
};
export function v3(): V3 {
  const pc: any = store.platformConfig || ((store as any).platformConfig = {});
  const cur: any = pc.adminV3 && typeof pc.adminV3 === 'object' ? pc.adminV3 : (pc.adminV3 = {});
  if (!cur.flags || typeof cur.flags !== 'object') cur.flags = {};
  for (const f of FEATURE_FLAGS) if (typeof cur.flags[f.id] !== 'boolean') cur.flags[f.id] = true;
  if (!cur.models || typeof cur.models !== 'object') cur.models = {};
  for (const m of MODELS) {
    const x = cur.models[m.id];
    if (!x || typeof x !== 'object') cur.models[m.id] = { enabled: true, directive: '' };
    else { if (typeof x.enabled !== 'boolean') x.enabled = true; if (typeof x.directive !== 'string') x.directive = ''; }
  }
  if (!Array.isArray(cur.bannedWords)) cur.bannedWords = [];
  if (typeof cur.bannedEnabled !== 'boolean') cur.bannedEnabled = true;
  if (!cur.keyOverrides || typeof cur.keyOverrides !== 'object') cur.keyOverrides = {};
  if (cur.bannerSchedule === undefined) cur.bannerSchedule = null;
  if (!Array.isArray(cur.modQueue)) cur.modQueue = [];
  return cur as V3;
}

/** Extra per-model admin instructions, appended to the global directive in chat prompts. */
export function adminDirectiveFor(tier?: unknown): string {
  try {
    const global = String((store.platformConfig as any)?.globalAiDirective || '').trim();
    const t = String(tier || '').toLowerCase().includes('stark') ? 'stark' : String(tier || '').toLowerCase().includes('fera') ? 'fera' : '';
    const per = t ? String(v3().models[t]?.directive || '').trim() : '';
    return [global, per].filter(Boolean).join('\n');
  } catch {
    return String((store.platformConfig as any)?.globalAiDirective || '').trim();
  }
}

const PUBLIC_CFG_KEYS = [
  'motdEnabled', 'motdText', 'motdTheme', 'motdUpdatedAt', 'defaultDailyLimit', 'referralBonus', 'allowRegistrations', 'allowGoogleOAuth',
  'maintenanceMode', 'maintenanceTitle', 'maintenanceArticle', 'maintenanceMessage', 'maintenanceStartedAt', 'maintenanceEndsAt',
  'maintenanceDurationAmount', 'maintenanceDurationUnit', 'maintenanceUpdatedBy', 'globalStarkUnlocked', 'eurekaRedeemCount',
];
/** What regular users may see of the platform config (support tickets, workspaces, directives stay private). */
export function publicPlatformConfig(cfg: any): any {
  const out: any = {};
  for (const k of PUBLIC_CFG_KEYS) if (cfg && cfg[k] !== undefined) out[k] = cfg[k];
  try {
    const s = v3();
    out.features = { ...s.flags };
    out.models = Object.fromEntries(Object.entries(s.models).map(([k, m]) => [k, { enabled: m.enabled }]));
  } catch {}
  return out;
}

// ---------------- usage counters (persisted, throttled) ----------------
type DayStats = { chat?: number; image?: number; api?: number; lokicode?: number; video?: number; eureka?: number; files?: number; search?: number; dau?: number; models?: Record<string, number> };
const dauSets = new Map<string, Set<string>>();
let statsDirtyAt = 0;
let lastStatsPersist = 0;
function dayKey(ts: number): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}
function statsBook(): { since: number; days: Record<string, DayStats> } {
  const pc: any = store.platformConfig || ((store as any).platformConfig = {});
  if (!pc.adminStats || typeof pc.adminStats !== 'object') pc.adminStats = { since: Date.now(), days: {} };
  if (!pc.adminStats.days) pc.adminStats.days = {};
  if (!pc.adminStats.since) pc.adminStats.since = Date.now();
  return pc.adminStats;
}
function bump(kind: keyof DayStats, model?: string) {
  const b = statsBook();
  const k = dayKey(Date.now());
  const d: any = b.days[k] || (b.days[k] = {});
  if (kind !== 'models' && kind !== 'dau') d[kind] = (d[kind] || 0) + 1;
  if (model) {
    d.models = d.models || {};
    d.models[model] = (d.models[model] || 0) + 1;
  }
  statsDirtyAt = Date.now();
}
// ---------------- visit counter + guest message log (persisted) ----------------
// Visits are counted from deploy time onward (no historical visit data exists
// in the site). Hourly buckets let the admin panel show exact rolling ranges:
// 24h / week / 3 weeks / month / 2 / 3 / 4 months.
type VisitBook = { since: number; hours: Record<string, number> };
function visitBook(): VisitBook {
  const pc: any = store.platformConfig || ((store as any).platformConfig = {});
  if (!pc.visitStats || typeof pc.visitStats !== 'object') pc.visitStats = { since: Date.now(), hours: {} };
  if (!pc.visitStats.hours) pc.visitStats.hours = {};
  if (!pc.visitStats.since) pc.visitStats.since = Date.now();
  return pc.visitStats;
}
function noteVisit() {
  const b = visitBook();
  const hk = String(Math.floor(Date.now() / 3_600_000));
  b.hours[hk] = (b.hours[hk] || 0) + 1;
  const cutoff = Math.floor(Date.now() / 3_600_000) - 24 * 130;
  for (const k of Object.keys(b.hours)) if (Number(k) < cutoff) delete b.hours[k];
  statsDirtyAt = Date.now();
}
function visitRanges(): { since: number; h24: number; d7: number; d21: number; d30: number; d60: number; d90: number; d120: number } {
  const b = visitBook();
  const nowH = Math.floor(Date.now() / 3_600_000);
  const sum = (hours: number) => {
    let n = 0;
    for (const [k, v] of Object.entries(b.hours)) if (Number(k) > nowH - hours) n += Number(v) || 0;
    return n;
  };
  return { since: b.since, h24: sum(24), d7: sum(24 * 7), d21: sum(24 * 21), d30: sum(24 * 30), d60: sum(24 * 60), d90: sum(24 * 90), d120: sum(24 * 120) };
}
type GuestMsg = { ts: number; username: string; guest: boolean; path: string; model: string; text: string };
function guestMsgLog(): GuestMsg[] {
  const pc: any = store.platformConfig || ((store as any).platformConfig = {});
  if (!Array.isArray(pc.guestMessageLog)) pc.guestMessageLog = [];
  return pc.guestMessageLog;
}
let guestMsgSincePersist = 0;
function noteGuestMessage(username: string, path: string, model: string, text: string) {
  const clean = String(text || '').trim();
  if (!clean) return;
  const log = guestMsgLog();
  log.push({ ts: Date.now(), username: username || 'guest', guest: !username, path: path.slice(0, 60), model: String(model || '').slice(0, 40), text: clean.slice(0, 4000) });
  while (log.length > 50_000) log.shift();
  statsDirtyAt = Date.now();
  if (++guestMsgSincePersist >= 20) { guestMsgSincePersist = 0; maybePersistStats(true); }
}
function noteActive(userId: string) {
  const k = dayKey(Date.now());
  let set = dauSets.get(k);
  if (!set) {
    set = new Set();
    dauSets.set(k, set);
    for (const old of dauSets.keys()) if (old !== k) dauSets.delete(old);
  }
  if (set.has(userId)) return;
  set.add(userId);
  const b = statsBook();
  const d: any = b.days[k] || (b.days[k] = {});
  d.dau = Math.max(d.dau || 0, set.size);
  statsDirtyAt = Date.now();
}
function maybePersistStats(force = false) {
  const now = Date.now();
  if (!statsDirtyAt) return;
  if (!force && now - lastStatsPersist < 10 * 60_000) return;
  const b = statsBook();
  const keys = Object.keys(b.days).sort();
  while (keys.length > 90) delete b.days[keys.shift() as string];
  lastStatsPersist = now;
  statsDirtyAt = 0;
  persistStore();
}

// ---------------- banned words ----------------
function lastUserText(body: any): string {
  try {
    if (typeof body?.prompt === 'string') return body.prompt;
    const msgs = Array.isArray(body?.messages) ? body.messages : [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (!m || (m.role && m.role !== 'user')) continue;
      if (typeof m.content === 'string') return m.content;
      if (Array.isArray(m.content)) return m.content.filter((p: any) => p && p.type === 'text').map((p: any) => String(p.text || '')).join(' ');
      if (typeof m.text === 'string') return m.text;
    }
    if (typeof body?.message === 'string') return body.message;
    if (typeof body?.input === 'string') return body.input;
  } catch {}
  return '';
}
export function findBannedWord(text: string, words: string[]): string | null {
  const t = String(text || '').toLowerCase();
  if (!t) return null;
  for (const raw of words) {
    const w = String(raw || '').trim().toLowerCase();
    if (!w) continue;
    if (/^[a-z0-9 ]+$/.test(w)) {
      const re = new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])');
      if (re.test(t)) return w;
    } else if (t.includes(w)) return w;
  }
  return null;
}
const MOD_PATHS = [/^\/api\/chat(\/stream)?\/?$/, /^\/api\/lokicode\/(stream|generate)/, /^\/api\/image(\/generate)?\/?$/, /^\/(api\/)?v1\/(chat\/completions|completions|responses|images)/, /^\/(api\/)?v1\/?$/, /^\/api\/video\/generate/];

// ---------------- helpers ----------------
type Helpers = {
  getAuthUser: (req: express.Request) => AccountRecord | undefined | null;
  isOnline: (userId: string) => boolean;
  sendToUser: (userId: string, payload: any) => void;
  kickToken?: (userId: string, token: string) => void;
  kickUser?: (userId: string) => void;
};
const isAdminUser = (u?: AccountRecord | null) => !!u && (hasAdminAccess(u) || isRootAdminAccount(u));
const isFull = (u: AccountRecord) => isRootAdminAccount(u) || getAccountAdminAccess(u).accessLevel === 'full';
const canManage = (u: AccountRecord) => isFull(u) || hasAdminModulePermission(u, 'directory');
const sid = (token: string) => crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 16);
function audit(actor: AccountRecord, action: string, target: string | undefined, detail: string, category: 'admin' | 'security' = 'admin') {
  try { recordAuditLog({ category, action, actor: actor.username, target, detail: detail.slice(0, 400) }); } catch {}
}
function apiError(res: express.Response, status: number, message: string, code: string) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(status).json({ error: { message, type: code, param: null, code } });
}

/** Early middleware: activity tracking, feature flags, model switches, banned words, API key overrides, counters. */
export function registerAdminV3Middleware(app: express.Express, getAuthUser: Helpers['getAuthUser']): void {
  const minuteHits = new Map<string, number[]>();
  app.use((req, res, next) => {
    const p = String(req.path || '');
    // Visit counter: one count per homepage load.
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      try { noteVisit(); } catch {}
      return next();
    }
    if (!p.startsWith('/api/') && !p.startsWith('/v1')) return next();
    if (req.method === 'OPTIONS') return next();
    let s: V3;
    try { s = v3(); } catch { return next(); }
    const isApi = /^\/(api\/)?v1(\/|$)/.test(p);
    let user: AccountRecord | null | undefined = null;
    const needUser = !isApi && (req.method === 'POST' || p === '/api/auth/me');
    if (needUser) {
      try { user = getAuthUser(req); } catch { user = null; }
      if (user && (p === '/api/presence/ping' || p === '/api/auth/me' || p.startsWith('/api/chat') || p === '/api/user/sync')) noteActive(user.id);
    }
    const admin = isAdminUser(user);

    // Feature flags (admins are never blocked so they can test).
    if (req.method !== 'GET' || isApi) {
      for (const f of FEATURE_FLAGS) {
        if (s.flags[f.id] !== false) continue;
        if (!f.paths.some((r) => r.test(p))) continue;
        if (isApi) {
          if (f.id === 'api' || req.method === 'POST') return apiError(res, 503, `${f.id === 'api' ? 'The Lokizenith API' : f.label} is turned off by the admin right now.`, 'service_disabled');
          continue;
        }
        if (admin) continue;
        return res.status(503).json({ error: `${f.label} is turned off for now. Please try again later.`, code: 'FEATURE_DISABLED', feature: f.id });
      }
    }

    // Model switches for the site chat.
    if (req.method === 'POST' && /^\/api\/chat(\/stream)?\/?$/.test(p) && !admin) {
      const tier = String((req.body as any)?.tier || (req.body as any)?.model || '').toLowerCase();
      const which = tier.includes('stark') ? 'stark' : tier.includes('fera') ? 'fera' : '';
      if (which && s.models[which] && s.models[which].enabled === false) {
        const label = MODELS.find((m) => m.id === which)?.label || which;
        return res.status(503).json({ error: `${label} is turned off for now. Please pick another model.`, code: 'MODEL_DISABLED', model: which });
      }
    }

    // API key admin overrides (disable one key / custom limits).
    if (isApi && req.method === 'POST') {
      try {
        const raw = extractApiKeyFromHeaders(req.headers as any);
        const found = raw ? findKeyOwner(raw) : null;
        if (found) {
          const ov = s.keyOverrides[found.key.id];
          if (ov?.disabled) return apiError(res, 403, 'This API key was paused by the Lokizenith admin.', 'key_disabled');
          if (ov?.perDay && ov.perDay > 0) {
            const today = new Date().toISOString().slice(0, 10);
            const used = found.key.dayKey === today ? found.key.dayCount || 0 : 0;
            if (used >= ov.perDay) { res.setHeader('Retry-After', '3600'); return apiError(res, 429, `This key reached its daily limit of ${ov.perDay} requests.`, 'rate_limit_exceeded'); }
          }
          if (ov?.perMinute && ov.perMinute > 0) {
            const now = Date.now();
            const arr = (minuteHits.get(found.key.id) || []).filter((t) => now - t < 60_000);
            if (arr.length >= ov.perMinute) { res.setHeader('Retry-After', '30'); return apiError(res, 429, `This key is limited to ${ov.perMinute} requests a minute.`, 'rate_limit_exceeded'); }
            arr.push(now);
            minuteHits.set(found.key.id, arr);
          }
          (req as any).__lzApiUser = found.user;
        }
      } catch {}
    }

    // Banned-words filter.
    if (req.method === 'POST' && s.bannedEnabled && s.bannedWords.length && MOD_PATHS.some((r) => r.test(p))) {
      const owner: AccountRecord | null | undefined = isApi ? (req as any).__lzApiUser : user;
      if (!isAdminUser(owner)) {
        const text = lastUserText(req.body);
        const hit = findBannedWord(text, s.bannedWords);
        if (hit) {
          s.modQueue.unshift({ id: crypto.randomBytes(6).toString('hex'), ts: Date.now(), username: owner?.username || 'guest', word: hit, path: p.slice(0, 60), excerpt: text.slice(0, 280), status: 'open' });
          if (s.modQueue.length > 200) s.modQueue.length = 200;
          statsDirtyAt = Date.now();
          if (isApi) return apiError(res, 400, 'This request contains words that are not allowed on Lokizenith.', 'content_blocked');
          return res.status(400).json({ error: 'Your message contains words that are not allowed on Lokizenith.', code: 'CONTENT_BLOCKED' });
        }
      }
    }

    // Message log: every chat/LokiCode message, guests included, so the
    // admin panel can show all messages ever sent (registered history also
    // lives in saved chats; guest messages only exist here).
    if (req.method === 'POST' && (/^\/api\/chat(\/stream)?\/?$/.test(p) || /^\/api\/lokicode\/(stream|generate)/.test(p))) {
      try {
        const owner: AccountRecord | null | undefined = isApi ? (req as any).__lzApiUser : user;
        noteGuestMessage(owner?.username || '', p, String((req.body as any)?.tier || (req.body as any)?.model || ''), lastUserText(req.body));
      } catch {}
    }

    // Counters (successful requests only).
    if (req.method === 'POST') {
      let kind: keyof DayStats | null = null;
      let model: string | undefined;
      if (isApi) { kind = 'api'; if (/images/.test(p)) model = 'api-image'; }
      else if (/^\/api\/chat(\/stream)?\/?$/.test(p)) { kind = 'chat'; const t = String((req.body as any)?.tier || '').toLowerCase(); model = t.includes('stark') ? 'stark' : t.includes('fera') ? 'fera' : t || 'default'; }
      else if (/^\/api\/image(\/generate)?\/?$/.test(p)) kind = 'image';
      else if (/^\/api\/video\/generate/.test(p)) kind = 'video';
      else if (/^\/api\/lokicode\/(stream|generate)/.test(p)) kind = 'lokicode';
      else if (/^\/api\/eureka\/(prompt|act)/.test(p)) kind = 'eureka';
      else if (/^\/api\/files\/analyze/.test(p)) kind = 'files';
      else if (/^\/api\/search\/?$/.test(p)) kind = 'search';
      if (kind) {
        const k = kind;
        res.on('finish', () => { if (res.statusCode < 400) { bump(k, model); maybePersistStats(); } });
      }
    }
    next();
  });

  // Scheduled banner + periodic stats persistence.
  const timer = setInterval(() => {
    try {
      const s = v3();
      const b = s.bannerSchedule;
      const now = Date.now();
      const pc: any = store.platformConfig;
      if (b && b.state === 'scheduled' && now >= b.startAt) {
        pc.motdEnabled = true; pc.motdText = b.text; pc.motdTheme = b.theme || 'emerald'; pc.motdUpdatedAt = now;
        b.state = now >= b.endAt ? 'done' : 'live';
        if (b.state === 'done') pc.motdEnabled = false;
        recordAuditLog({ category: 'admin', action: 'BANNER_SCHEDULE_STARTED', actor: 'System', detail: `Scheduled banner went live (by @${b.by})` });
        persistStore();
      } else if (b && b.state === 'live' && now >= b.endAt) {
        if (pc.motdText === b.text) pc.motdEnabled = false;
        pc.motdUpdatedAt = now;
        b.state = 'done';
        recordAuditLog({ category: 'admin', action: 'BANNER_SCHEDULE_ENDED', actor: 'System', detail: `Scheduled banner ended (by @${b.by})` });
        persistStore();
      }
      maybePersistStats();
    } catch {}
  }, 20_000);
  if (typeof (timer as any).unref === 'function') (timer as any).unref();
}

function convsOf(userId: string): any[] {
  const d: any = (store as any).userData?.[userId];
  return Array.isArray(d?.convs) ? d.convs : [];
}
function msgText(m: any): string {
  if (!m) return '';
  if (typeof m.content === 'string') return m.content;
  if (Array.isArray(m.content)) return m.content.map((p: any) => (typeof p === 'string' ? p : p?.text || '')).join(' ');
  return String(m.text || '');
}
function msgTs(m: any, conv: any): number {
  const n = Number(m?.ts || m?.at || m?.createdAt || m?.time || 0);
  return n > 1e12 ? n : n > 1e9 ? n * 1000 : Number(conv?.updatedAt || conv?.createdAt || 0) || 0;
}
const SENSITIVE_KEY = /^(password|passwordHash|salt|hash)$|token(hash)?$|code(hash)?$|secret|otp|^reset/i;
function scrub(v: any, depth = 0): any {
  if (depth > 6 || v == null) return v;
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
  if (typeof v !== 'object') return v;
  const out: any = {};
  for (const [k, x] of Object.entries(v)) {
    if (SENSITIVE_KEY.test(k) && !/^tokens/i.test(k)) continue;
    out[k] = scrub(x, depth + 1);
  }
  return out;
}

export function registerAdminV3Routes(app: express.Express, h: Helpers): void {
  const guard = (req: express.Request, res: express.Response, level: 'read' | 'manage' | 'full' = 'read'): AccountRecord | null => {
    res.setHeader('Cache-Control', 'no-store, private');
    const user = h.getAuthUser(req);
    if (!user) { res.status(401).json({ error: 'Unauthorized' }); return null; }
    if (!isAdminUser(user)) { res.status(403).json({ error: 'Admin access required.' }); return null; }
    if (level === 'manage' && !canManage(user)) { res.status(403).json({ error: 'You need Directory or Full admin access for this action.' }); return null; }
    if (level === 'full' && !isFull(user)) { res.status(403).json({ error: 'Full admin access is required for this action.' }); return null; }
    return user;
  };
  const target = (raw: unknown, res: express.Response): AccountRecord | null => {
    const t = findUserByUsername(String(raw || '').replace(/^@/, '').trim());
    if (!t) { res.status(404).json({ error: 'User not found.' }); return null; }
    return t;
  };
  const protectRoot = (actor: AccountRecord, t: AccountRecord, res: express.Response) => {
    if (isRootAdminAccount(t) && !isRootAdminAccount(actor)) { res.status(403).json({ error: 'Only the root owner can change the root account.' }); return false; }
    return true;
  };

  // ======== Analytics ========
  app.get('/api/admin2/analytics', (req, res) => {
    if (!guard(req, res)) return;
    const now = Date.now();
    const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
    const keys: string[] = [];
    for (let i = days - 1; i >= 0; i--) keys.push(dayKey(now - i * DAY));
    const signups: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
    const messages: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
    const replies: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
    const modelMsgs: Record<string, number> = {};
    const plans: Record<string, number> = { free: 0, pro: 0, ultimate: 0 };
    const providers: Record<string, number> = {};
    let paid = 0, active1 = 0, active7 = 0, active30 = 0, banned = 0, confirmed = 0, totalMsgs = 0, totalConvs = 0;
    let apiKeys = 0, apiUses = 0, apiToday = 0;
    const today = new Date().toISOString().slice(0, 10);
    const top: { username: string; displayName: string; messages: number; tokens: number; plan: string }[] = [];
    for (const u of Object.values(store.users) as any[]) {
      const ck = u.createdAt ? dayKey(u.createdAt) : '';
      if (ck in signups) signups[ck] += 1;
      const plan = resolveEffectivePlan(u, now).effectivePlan || 'free';
      plans[plan] = (plans[plan] || 0) + 1;
      if (u.planSource === 'paypal' || u.paypalSubscriptionId) paid += 1;
      const prov = u.authProvider || (u.googleEmail ? 'google' : 'password');
      providers[prov] = (providers[prov] || 0) + 1;
      const seen = h.isOnline(u.id) ? now : Number(u.lastSeenAt || 0);
      if (now - seen < DAY) active1++;
      if (now - seen < 7 * DAY) active7++;
      if (now - seen < 30 * DAY) active30++;
      if (u.banned) banned++;
      if (verifiedEmailOf(u)) confirmed++;
      let mine = 0;
      const convs = convsOf(u.id);
      totalConvs += convs.length;
      for (const c of convs) {
        for (const m of Array.isArray(c?.messages) ? c.messages : []) {
          mine++;
          const k = dayKey(msgTs(m, c) || now);
          if (m?.role === 'user') { if (k in messages) messages[k] += 1; }
          else if (m?.role === 'assistant') {
            if (k in replies) replies[k] += 1;
            const t = String(m.tier || m.model || c.model || c.tier || '').toLowerCase();
            const key = t.includes('stark') ? 'Lokizen 4.0 Stark' : t.includes('fera') ? 'Lokizenith 3.5 Fera' : t ? t.slice(0, 24) : 'Unknown';
            modelMsgs[key] = (modelMsgs[key] || 0) + 1;
          }
        }
      }
      totalMsgs += mine;
      for (const k of Array.isArray(u.apiKeys) ? u.apiKeys : []) {
        apiKeys++; apiUses += k.uses || 0; if (k.dayKey === today) apiToday += k.dayCount || 0;
      }
      top.push({ username: u.username, displayName: u.displayName || u.username, messages: mine, tokens: u.totalTokensUsed || 0, plan });
    }
    const book = statsBook();
    const tracked: Record<string, DayStats> = {};
    for (const k of keys) tracked[k] = book.days[k] || {};
    const sum = (f: keyof DayStats) => keys.reduce((a, k) => a + (Number((book.days[k] as any)?.[f]) || 0), 0);
    const modelReq: Record<string, number> = {};
    for (const k of keys) for (const [m, n] of Object.entries(book.days[k]?.models || {})) modelReq[m] = (modelReq[m] || 0) + n;
    res.json({
      ok: true,
      generatedAt: now,
      days: keys,
      signups,
      messages,
      replies,
      tracked,
      trackedSince: book.since,
      totals: {
        users: Object.keys(store.users).length, active1, active7, active30, banned, confirmed, paid,
        messages: totalMsgs, convs: totalConvs, apiKeys, apiUses, apiToday,
        chat: sum('chat'), image: sum('image'), api: sum('api'), lokicode: sum('lokicode'), video: sum('video'), eureka: sum('eureka'), files: sum('files'), search: sum('search'),
      },
      plans,
      providers,
      modelMessages: modelMsgs,
      modelRequests: modelReq,
      visits: visitRanges(),
      topByMessages: top.slice().sort((a, b) => b.messages - a.messages).slice(0, 10),
      topByTokens: top.slice().sort((a, b) => b.tokens - a.tokens).slice(0, 10),
    });
  });

  // ======== Chats & moderation ========
  app.get('/api/admin2/chats/user/:username', (req, res) => {
    const actor = guard(req, res, 'manage'); if (!actor) return;
    const t = target(req.params.username, res); if (!t) return;
    const list = convsOf(t.id).map((c: any) => {
      const msgs = Array.isArray(c?.messages) ? c.messages : [];
      const last = msgs[msgs.length - 1];
      return { id: String(c.id || ''), title: String(c.title || msgText(msgs.find((m: any) => m?.role === 'user')) || 'Untitled').slice(0, 90), messages: msgs.length, updatedAt: Number(c.updatedAt || msgTs(last, c) || 0), preview: msgText(last).slice(0, 120) };
    }).sort((a, b) => b.updatedAt - a.updatedAt);
    audit(actor, 'CHATS_LIST_VIEWED', t.username, `Viewed the chat list of @${t.username} (${list.length} chats)`, 'security');
    res.json({ ok: true, username: t.username, convs: list });
  });
  app.get('/api/admin2/chats/user/:username/:convId', (req, res) => {
    const actor = guard(req, res, 'manage'); if (!actor) return;
    const t = target(req.params.username, res); if (!t) return;
    const c = convsOf(t.id).find((x: any) => String(x?.id) === String(req.params.convId));
    if (!c) return res.status(404).json({ error: 'Chat not found.' });
    const msgs = (Array.isArray(c.messages) ? c.messages : []).slice(-400).map((m: any) => ({ role: m?.role === 'assistant' ? 'assistant' : m?.role === 'user' ? 'user' : String(m?.role || 'system'), text: msgText(m).slice(0, 12000), ts: msgTs(m, c), model: m?.tier || m?.model || null, attachments: Array.isArray(m?.attachments) ? m.attachments.length : 0 }));
    audit(actor, 'CHAT_VIEWED', t.username, `Read chat "${String(c.title || c.id).slice(0, 60)}" of @${t.username}`, 'security');
    res.json({ ok: true, conv: { id: c.id, title: c.title || 'Untitled', updatedAt: c.updatedAt || 0, messages: msgs } });
  });
  app.post('/api/admin2/chats/delete', (req, res) => {
    const actor = guard(req, res, 'full'); if (!actor) return;
    const t = target(req.body?.username, res); if (!t) return;
    if (!protectRoot(actor, t, res)) return;
    const id = String(req.body?.convId || '');
    const d: any = (store as any).userData?.[t.id];
    const convs = Array.isArray(d?.convs) ? d.convs : [];
    const idx = convs.findIndex((x: any) => String(x?.id) === id);
    if (idx < 0) return res.status(404).json({ error: 'Chat not found.' });
    const [gone] = convs.splice(idx, 1);
    d.deletedConvIds = d.deletedConvIds && typeof d.deletedConvIds === 'object' && !Array.isArray(d.deletedConvIds) ? d.deletedConvIds : {};
    d.deletedConvIds[id] = Date.now() + 1000;
    d.updatedAt = Date.now();
    persistStore({ immediate: true });
    try { h.sendToUser(t.id, { type: 'sync:changed' }); } catch {}
    audit(actor, 'CHAT_DELETED', t.username, `Deleted chat "${String(gone?.title || id).slice(0, 60)}" of @${t.username}`, 'security');
    res.json({ ok: true });
  });
  app.get('/api/admin2/chats/search', (req, res) => {
    const actor = guard(req, res, 'manage'); if (!actor) return;
    const q = String(req.query.q || '').trim().toLowerCase();
    if (q.length < 2) return res.status(400).json({ error: 'Type at least 2 characters.' });
    const onlyUser = String(req.query.user || '').replace(/^@/, '').trim();
    const hits: any[] = [];
    outer: for (const u of Object.values(store.users)) {
      if (onlyUser && u.username.toLowerCase() !== onlyUser.toLowerCase()) continue;
      for (const c of convsOf(u.id)) {
        for (const m of Array.isArray(c?.messages) ? c.messages : []) {
          const txt = msgText(m);
          const at = txt.toLowerCase().indexOf(q);
          if (at < 0) continue;
          hits.push({ username: u.username, convId: String(c.id || ''), title: String(c.title || 'Untitled').slice(0, 80), role: m?.role || '', ts: msgTs(m, c), snippet: txt.slice(Math.max(0, at - 60), at + q.length + 80) });
          if (hits.length >= 80) break outer;
        }
      }
    }
    audit(actor, 'CHATS_SEARCHED', onlyUser || undefined, `Searched all chats for "${q.slice(0, 40)}" (${hits.length} hits)`, 'security');
    res.json({ ok: true, hits, capped: hits.length >= 80 });
  });
  // Every message ever sent: saved-chat history (registered users, all time)
  // + the message log (everyone incl. guests, from when logging started).
  app.get('/api/admin2/messages/all', (req, res) => {
    const actor = guard(req, res, 'manage'); if (!actor) return;
    const q = String(req.query.q || '').trim().toLowerCase();
    const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(req.query.limit) || 100)));
    const log = guestMsgLog();
    const logSince = log.length ? log[0].ts : Number.MAX_SAFE_INTEGER;
    const all: any[] = [];
    for (const m of log) all.push({ ts: m.ts, username: m.username, guest: m.guest, role: 'user', source: m.path, model: m.model || null, text: m.text });
    for (const u of Object.values(store.users)) {
      for (const c of convsOf(u.id)) {
        for (const m of Array.isArray(c?.messages) ? c.messages : []) {
          const ts = msgTs(m, c);
          // User messages after logging started are already in the log.
          if (m?.role === 'user' && ts >= logSince) continue;
          const text = msgText(m).slice(0, 4000);
          if (!text) continue;
          all.push({ ts, username: u.username, guest: false, role: m?.role === 'assistant' ? 'assistant' : 'user', source: 'saved-chat', model: m?.tier || m?.model || null, title: String(c.title || '').slice(0, 80), text });
        }
      }
    }
    const filtered = q ? all.filter((m) => m.text.toLowerCase().includes(q) || m.username.toLowerCase().includes(q)) : all;
    filtered.sort((a, b) => b.ts - a.ts);
    audit(actor, 'ALL_MESSAGES_VIEWED', undefined, `Viewed all-messages list (${filtered.length} total, offset ${offset})`, 'security');
    res.json({ ok: true, total: filtered.length, logSince: log.length ? logSince : null, guestCount: log.filter((m) => m.guest).length, messages: filtered.slice(offset, offset + limit) });
  });
  app.get('/api/admin2/moderation', (req, res) => {
    if (!guard(req, res)) return;
    const s = v3();
    res.json({ ok: true, queue: s.modQueue.slice(0, 200), bannedWords: s.bannedWords, bannedEnabled: s.bannedEnabled });
  });
  app.post('/api/admin2/moderation/resolve', (req, res) => {
    const actor = guard(req, res, 'manage'); if (!actor) return;
    const s = v3();
    const ids: string[] = req.body?.all ? s.modQueue.filter((x) => x.status === 'open').map((x) => x.id) : [String(req.body?.id || '')];
    let n = 0;
    for (const it of s.modQueue) if (ids.includes(it.id) && it.status === 'open') { it.status = 'dismissed'; n++; }
    if (req.body?.clear) s.modQueue = s.modQueue.filter((x) => x.status === 'open');
    persistStore();
    audit(actor, 'MODERATION_RESOLVED', undefined, `Dismissed ${n} filter hit(s)${req.body?.clear ? ' and cleared reviewed ones' : ''}`);
    res.json({ ok: true, count: n });
  });

  // ======== Controls (AI, features, filter, banner) ========
  const controlsPayload = () => {
    const s = v3();
    const pc: any = store.platformConfig || {};
    return {
      ok: true,
      flags: FEATURE_FLAGS.map((f) => ({ id: f.id, label: f.label, enabled: s.flags[f.id] !== false })),
      models: MODELS.map((m) => ({ id: m.id, label: m.label, enabled: s.models[m.id]?.enabled !== false, directive: s.models[m.id]?.directive || '' })),
      globalAiDirective: String(pc.globalAiDirective || ''),
      bannedWords: s.bannedWords,
      bannedEnabled: s.bannedEnabled,
      bannerSchedule: s.bannerSchedule,
      motd: { enabled: !!pc.motdEnabled, text: pc.motdText || '', theme: pc.motdTheme || 'emerald' },
      allowRegistrations: pc.allowRegistrations !== false,
      allowGoogleOAuth: pc.allowGoogleOAuth !== false,
      defaultDailyLimit: Number(pc.defaultDailyLimit) || 0,
      referralBonus: Number(pc.referralBonus) || 0,
    };
  };
  app.get('/api/admin2/controls', (req, res) => {
    if (!guard(req, res)) return;
    res.json(controlsPayload());
  });
  app.post('/api/admin2/controls', (req, res) => {
    const actor = guard(req, res, 'full'); if (!actor) return;
    const s = v3();
    const pc: any = store.platformConfig;
    const b = req.body || {};
    const changes: string[] = [];
    if (b.flag && typeof b.flag.id === 'string' && FEATURE_FLAGS.some((f) => f.id === b.flag.id)) {
      s.flags[b.flag.id] = !!b.flag.enabled;
      changes.push(`feature ${b.flag.id} ${b.flag.enabled ? 'on' : 'off'}`);
    }
    if (b.model && typeof b.model.id === 'string' && s.models[b.model.id]) {
      if (typeof b.model.enabled === 'boolean') {
        if (!b.model.enabled && MODELS.every((m) => m.id === b.model.id || s.models[m.id].enabled === false)) return res.status(400).json({ error: 'At least one model must stay on.' });
        s.models[b.model.id].enabled = b.model.enabled;
        changes.push(`model ${b.model.id} ${b.model.enabled ? 'on' : 'off'}`);
      }
      if (typeof b.model.directive === 'string') {
        s.models[b.model.id].directive = b.model.directive.replace(/\u0000/g, '').slice(0, 4000);
        changes.push(`model ${b.model.id} instructions (${s.models[b.model.id].directive.length} chars)`);
      }
    }
    if (typeof b.globalAiDirective === 'string') { pc.globalAiDirective = b.globalAiDirective.slice(0, 4000); changes.push('global AI instructions'); }
    if (Array.isArray(b.bannedWords)) {
      const words = Array.from(new Set(b.bannedWords.map((w: any) => String(w || '').trim().toLowerCase().slice(0, 60)).filter(Boolean))).slice(0, 500) as string[];
      s.bannedWords = words; changes.push(`banned words (${words.length})`);
    }
    if (typeof b.bannedEnabled === 'boolean') { s.bannedEnabled = b.bannedEnabled; changes.push(`word filter ${b.bannedEnabled ? 'on' : 'off'}`); }
    if (typeof b.allowRegistrations === 'boolean') { pc.allowRegistrations = b.allowRegistrations; changes.push(`sign-ups ${b.allowRegistrations ? 'open' : 'closed'}`); }
    if (typeof b.allowGoogleOAuth === 'boolean') { pc.allowGoogleOAuth = b.allowGoogleOAuth; changes.push(`Google sign-in ${b.allowGoogleOAuth ? 'on' : 'off'}`); }
    if (b.defaultDailyLimit !== undefined) {
      const n = Math.floor(Number(b.defaultDailyLimit));
      if (!(n >= 1000 && n <= 50_000_000)) return res.status(400).json({ error: 'Daily limit must be between 1,000 and 50,000,000 tokens.' });
      pc.defaultDailyLimit = n; changes.push(`default daily limit ${n}`);
    }
    if (b.referralBonus !== undefined) {
      const n = Math.floor(Number(b.referralBonus));
      if (!(n >= 0 && n <= 10_000_000)) return res.status(400).json({ error: 'Referral bonus must be between 0 and 10,000,000.' });
      pc.referralBonus = n; changes.push(`referral bonus ${n}`);
    }
    if (b.bannerSchedule !== undefined) {
      if (b.bannerSchedule === null) { s.bannerSchedule = null; changes.push('banner schedule cancelled'); }
      else {
        const text = String(b.bannerSchedule.text || '').trim().slice(0, 240);
        const startAt = Number(b.bannerSchedule.startAt) || 0;
        const endAt = Number(b.bannerSchedule.endAt) || 0;
        if (!text) return res.status(400).json({ error: 'Write the banner text.' });
        if (!startAt || !endAt || endAt <= startAt) return res.status(400).json({ error: 'The end time must be after the start time.' });
        if (endAt < Date.now()) return res.status(400).json({ error: 'The end time is already in the past.' });
        const theme = ['emerald', 'gold', 'cyber', 'crimson'].includes(b.bannerSchedule.theme) ? b.bannerSchedule.theme : 'emerald';
        s.bannerSchedule = { text, theme, startAt, endAt, state: 'scheduled', by: actor.username };
        changes.push(`banner scheduled ${new Date(startAt).toISOString()} → ${new Date(endAt).toISOString()}`);
      }
    }
    if (!changes.length) return res.status(400).json({ error: 'Nothing to change.' });
    persistStore({ immediate: true });
    audit(actor, 'CONTROLS_UPDATED', undefined, changes.join('; '));
    res.json(controlsPayload());
  });

  // ======== API control ========
  app.get('/api/admin2/api-control', (req, res) => {
    if (!guard(req, res)) return;
    const s = v3();
    const today = new Date().toISOString().slice(0, 10);
    const keys: any[] = [];
    for (const u of Object.values(store.users) as any[]) {
      for (const k of Array.isArray(u.apiKeys) ? u.apiKeys : []) {
        keys.push({ id: k.id, name: k.name, masked: `${k.prefix}…${k.last4}`, username: u.username, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt || null, uses: k.uses || 0, usedToday: k.dayKey === today ? k.dayCount || 0 : 0, kind: k.kind || k.model || 'chat', override: s.keyOverrides[k.id] || null });
      }
    }
    keys.sort((a, b) => (b.lastUsedAt || b.createdAt) - (a.lastUsedAt || a.createdAt));
    const book = statsBook();
    const last14: { day: string; api: number }[] = [];
    for (let i = 13; i >= 0; i--) { const k = dayKey(Date.now() - i * DAY); last14.push({ day: k, api: Number(book.days[k]?.api) || 0 }); }
    res.json({ ok: true, enabled: s.flags.api !== false, keys, byDay: last14, totals: { keys: keys.length, uses: keys.reduce((a, k) => a + k.uses, 0), today: keys.reduce((a, k) => a + k.usedToday, 0), paused: keys.filter((k) => k.override?.disabled).length } });
  });
  app.post('/api/admin2/api-control/key', (req, res) => {
    const actor = guard(req, res, 'full'); if (!actor) return;
    const id = String(req.body?.id || '');
    let owner: any = null, key: any = null;
    for (const u of Object.values(store.users) as any[]) { const k = (u.apiKeys || []).find((x: any) => x.id === id); if (k) { owner = u; key = k; break; } }
    if (!key) return res.status(404).json({ error: 'Key not found.' });
    const s = v3();
    const cur: KeyOverride = { ...(s.keyOverrides[id] || {}) };
    if (typeof req.body?.disabled === 'boolean') cur.disabled = req.body.disabled;
    for (const f of ['perDay', 'perMinute'] as const) {
      if (req.body?.[f] !== undefined) {
        const n = Math.floor(Number(req.body[f]) || 0);
        if (n < 0 || n > 1_000_000) return res.status(400).json({ error: 'Limits must be between 0 and 1,000,000 (0 = no custom limit).' });
        if (n) cur[f] = n; else delete cur[f];
      }
    }
    if (!cur.disabled && !cur.perDay && !cur.perMinute) delete s.keyOverrides[id]; else s.keyOverrides[id] = cur;
    persistStore({ immediate: true });
    audit(actor, 'API_KEY_OVERRIDE', owner.username, `Key ${key.prefix}…${key.last4}: ${cur.disabled ? 'paused' : 'active'}, per day ${cur.perDay || 'default'}, per minute ${cur.perMinute || 'default'}`);
    res.json({ ok: true, override: s.keyOverrides[id] || null });
  });

  // ======== System ========
  app.get('/api/admin2/system', (req, res) => {
    if (!guard(req, res)) return;
    const mem = process.memoryUsage();
    const summary: any = getConfiguredKeyChainSummary();
    const stats = getProviderHealthStats();
    const providers = (summary.providers || []).map((p: any) => ({ id: p.id, name: p.name, configuredKeys: p.configuredKeys, hotKeys: p.hotKeys, ...(stats[p.id] || {}) }));
    const tickets = (store.platformConfig as any)?.supportTickets || {};
    res.json({
      ok: true,
      now: Date.now(),
      service: { name: process.env.K_SERVICE || 'local', revision: process.env.K_REVISION || 'local', configuration: process.env.K_CONFIGURATION || '', startedAt: STARTED_AT, uptimeSec: Math.round(process.uptime()), node: process.version, platform: `${os.type()} ${os.arch()}`, cpus: os.cpus().length, loadAvg: os.loadavg().map((x) => Math.round(x * 100) / 100) },
      memory: { rssMb: Math.round(mem.rss / 1048576), heapUsedMb: Math.round(mem.heapUsed / 1048576), heapTotalMb: Math.round(mem.heapTotal / 1048576), systemFreeMb: Math.round(os.freemem() / 1048576), systemTotalMb: Math.round(os.totalmem() / 1048576) },
      storage: { ...getPersistenceStatus(), mode: getDurableStorageMode(), project: process.env.FIRESTORE_PROJECT_ID || null, database: process.env.FIRESTORE_DATABASE_ID || '(default)' },
      counts: { users: Object.keys(store.users).length, sessions: Object.keys(store.sessions || {}).length, userData: Object.keys(store.userData || {}).length, auditLogs: (store.auditLogs || []).length, notifications: (store.notifications || []).length, tickets: Object.keys(tickets).length, teamChats: Object.keys(store.teamChats || {}).length, sharedLinks: Object.keys((store as any).sharedConvLinks || {}).length },
      providers,
      logs: { errors: LOG_RING.filter((l) => l.level === 'error').length, warnings: LOG_RING.filter((l) => l.level === 'warn').length },
    });
  });
  app.get('/api/admin2/system/logs', (req, res) => {
    if (!guard(req, res)) return;
    const level = String(req.query.level || 'all');
    res.json({ ok: true, lines: LOG_RING.filter((l) => level === 'all' || l.level === level).slice(-200).reverse() });
  });
  app.post('/api/admin2/system/logs/clear', (req, res) => {
    const actor = guard(req, res, 'full'); if (!actor) return;
    const n = LOG_RING.length; LOG_RING.length = 0;
    audit(actor, 'SYSTEM_LOGS_CLEARED', undefined, `Cleared ${n} log line(s)`);
    res.json({ ok: true });
  });
  app.post('/api/admin2/system/flush', async (req, res) => {
    const actor = guard(req, res, 'full'); if (!actor) return;
    maybePersistStats(true);
    const t0 = Date.now();
    const out = await forceFlushStoreNow().catch((e) => ({ ok: false, error: String(e?.message || e) }));
    audit(actor, 'SYSTEM_FORCE_FLUSH', undefined, out.ok ? `Saved all pending changes in ${Date.now() - t0} ms` : `Flush failed: ${out.error}`);
    if (!out.ok) return res.status(503).json({ error: out.error || 'Flush failed.' });
    res.json({ ok: true, ms: Date.now() - t0, message: `Saved to the database in ${Date.now() - t0} ms` });
  });
  app.post('/api/admin2/system/purge-sessions', (req, res) => {
    const actor = guard(req, res, 'full'); if (!actor) return;
    let n = 0;
    for (const [tok, sess] of Object.entries(store.sessions || {})) {
      if (!store.users[(sess as any).userId]) { delete (store.sessions as any)[tok]; n++; }
    }
    persistStore();
    audit(actor, 'SYSTEM_PURGE_ORPHAN_SESSIONS', undefined, `Removed ${n} session(s) whose account no longer exists`);
    res.json({ ok: true, count: n, message: n ? `Removed ${n} orphan sessions` : 'No orphan sessions found' });
  });

  // ======== Extra user actions ========
  app.post('/api/admin2/user/verify-email', (req, res) => {
    const actor = guard(req, res, 'full'); if (!actor) return;
    const t = target(req.body?.username, res); if (!t) return;
    if (!protectRoot(actor, t, res)) return;
    const a: any = t;
    if (verifiedEmailOf(t)) return res.status(400).json({ error: 'This email is already confirmed.' });
    const em = adminValidEmail(String(a.pendingEmail || a.email || ''));
    if (!em) return res.status(400).json({ error: 'This user has no valid email to confirm.' });
    const owner = Object.values(store.users).find((u) => u.id !== t.id && verifiedEmailOf(u) === em);
    if (owner) return res.status(400).json({ error: 'Another account already uses that email.' });
    a.email = em; a.emailVerified = true; a.pendingEmail = null; a.emailVerifiedAt = Date.now();
    persistStore({ immediate: true });
    try { h.sendToUser(t.id, { type: 'quota:update', account: sanitizeAccount(t) }); } catch {}
    audit(actor, 'EMAIL_VERIFIED_MANUALLY', t.username, `Marked ${em.replace(/(^.).*(@.*$)/, '$1***$2')} as confirmed`);
    res.json({ ok: true, message: 'Email marked as confirmed.' });
  });
  app.get('/api/admin2/user/:username/sessions', (req, res) => {
    const actor = guard(req, res, 'manage'); if (!actor) return;
    const t = target(req.params.username, res); if (!t) return;
    const sessions = Object.values(store.sessions || {}).filter((s: any) => s && s.userId === t.id).map((s: any) => ({ sid: sid(s.token), createdAt: s.createdAt || 0 })).sort((a, b) => b.createdAt - a.createdAt);
    const devices = (Array.isArray((t as any).deviceHistory) ? (t as any).deviceHistory : []).map((d: any) => ({ deviceType: d.deviceType || 'Device', os: d.os || '', browser: d.browser || '', updatedAt: d.updatedAt || 0, ip: d.ip ? String(d.ip).replace(/(\d+)\.(\d+)$/, 'x.x') : '' }));
    res.json({ ok: true, sessions, devices, online: h.isOnline(t.id) });
  });
  app.post('/api/admin2/user/session-revoke', (req, res) => {
    const actor = guard(req, res, 'manage'); if (!actor) return;
    const t = target(req.body?.username, res); if (!t) return;
    if (!protectRoot(actor, t, res)) return;
    const want = String(req.body?.sid || '');
    const entry = Object.entries(store.sessions || {}).find(([tok, s]: any) => s.userId === t.id && sid(tok) === want);
    if (!entry) return res.status(404).json({ error: 'That session is already gone.' });
    const [tok] = entry;
    logoutToken(tok);
    try { h.kickToken?.(t.id, tok); } catch {}
    audit(actor, 'SESSION_REVOKED', t.username, `Signed out one session (${want.slice(0, 6)}…) of @${t.username}`, 'security');
    res.json({ ok: true, message: 'That device was signed out.' });
  });
  app.get('/api/admin2/user/:username/export', (req, res) => {
    const actor = guard(req, res, 'full'); if (!actor) return;
    const t = target(req.params.username, res); if (!t) return;
    const account = scrub({ ...(t as any), apiKeys: ((t as any).apiKeys || []).map((k: any) => ({ id: k.id, name: k.name, masked: `${k.prefix}…${k.last4}`, createdAt: k.createdAt, uses: k.uses || 0, lastUsedAt: k.lastUsedAt || null })) });
    const data = scrub((store as any).userData?.[t.id] || {});
    const tickets = Object.values(((store.platformConfig as any)?.supportTickets || {}) as Record<string, any>).filter((x: any) => x && x.userId === t.id);
    audit(actor, 'USER_DATA_EXPORTED', t.username, `Exported account data of @${t.username} as JSON`, 'security');
    res.setHeader('Content-Disposition', `attachment; filename="lokizenith-${t.username}-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json({ ok: true, exportedAt: new Date().toISOString(), exportedBy: actor.username, account, data, supportTickets: tickets });
  });
  app.post('/api/admin2/user/merge', (req, res) => {
    const actor = guard(req, res, 'full'); if (!actor) return;
    const from = target(req.body?.from, res); if (!from) return;
    const into = target(req.body?.into, res); if (!into) return;
    if (from.id === into.id) return res.status(400).json({ error: 'Pick two different accounts.' });
    if (isRootAdminAccount(from)) return res.status(400).json({ error: 'The root account cannot be merged away.' });
    const src: any = (store as any).userData?.[from.id] || {};
    const before = convsOf(into.id).length;
    mergeAndSaveUserData(into.id, { convs: Array.isArray(src.convs) ? src.convs : [], codeHistory: Array.isArray(src.codeHistory) ? src.codeHistory : [] } as any);
    const moved = convsOf(into.id).length - before;
    const fk: any[] = (from as any).apiKeys || [];
    const ik: any[] = ((into as any).apiKeys = (into as any).apiKeys || []);
    let keysMoved = 0;
    for (const k of fk) if (ik.length < 10) { ik.push(k); keysMoved++; }
    (from as any).apiKeys = fk.slice(keysMoved);
    (into as any).totalTokensUsed = ((into as any).totalTokensUsed || 0) + ((from as any).totalTokensUsed || 0);
    let deleted = false;
    if (req.body?.deleteSource) {
      const fid = from.id;
      const out = adminDeleteUser(from.username);
      deleted = !!out.ok;
      if (deleted) try { h.kickUser?.(fid); } catch {}
    }
    persistStore({ immediate: true });
    try { h.sendToUser(into.id, { type: 'quota:update', account: sanitizeAccount(into) }); } catch {}
    audit(actor, 'ACCOUNTS_MERGED', into.username, `Merged @${from.username} into @${into.username}: ${moved} chat(s), ${keysMoved} API key(s)${deleted ? '; source deleted' : ''}`);
    res.json({ ok: true, message: `Merged: ${moved} chats and ${keysMoved} API keys moved${deleted ? ', old account deleted' : ''}.`, moved, keysMoved, deleted });
  });

  // ======== Bulk actions on selected users ========
  app.post('/api/admin2/bulk', (req, res) => {
    const actor = guard(req, res, 'manage'); if (!actor) return;
    const names: string[] = Array.isArray(req.body?.usernames) ? req.body.usernames.map((x: any) => String(x || '')).filter(Boolean).slice(0, 500) : [];
    if (!names.length) return res.status(400).json({ error: 'Select at least one user.' });
    const action = String(req.body?.action || '');
    const users = names.map((n) => findUserByUsername(n)).filter(Boolean) as AccountRecord[];
    const targets = users.filter((u) => !isRootAdminAccount(u) && u.id !== actor.id);
    const skipped = users.length - targets.length;
    if (!targets.length) return res.status(400).json({ error: 'Nothing to do: the root account and your own account are skipped.' });
    if (['delete', 'plan', 'ban'].includes(action) && !isFull(actor)) return res.status(403).json({ error: 'Full admin access is required for this action.' });
    let done = 0;
    let summary = '';
    if (action === 'plan') {
      const plan = ['free', 'pro', 'ultimate'].includes(req.body?.plan) ? req.body.plan : 'free';
      const days = Math.floor(Number(req.body?.days) || 0);
      for (const u of targets) {
        const r = adminSetUserPlan(u.username, { plan, durationMode: days > 0 && plan !== 'free' ? 'timed' : 'permanent', durationAmount: days || undefined, durationUnit: 'days', actorUsername: actor.username });
        if (r.ok) { done++; try { h.sendToUser(u.id, { type: 'quota:update', account: sanitizeAccount(u) }); } catch {} }
      }
      summary = `Set plan ${plan}${days > 0 && plan !== 'free' ? ` for ${days} days` : ''}`;
    } else if (action === 'ban') {
      const reason = String(req.body?.reason || '').trim().slice(0, 300);
      if (!reason) return res.status(400).json({ error: 'Add a reason for the ban.' });
      const days = Math.floor(Number(req.body?.days) || 0);
      for (const u of targets) {
        const r = adminBanUser(u.username, days > 0 ? { amount: days, unit: 'days', reason, adminUsername: actor.username } : { permanent: true, reason, adminUsername: actor.username });
        if (r.ok) { done++; try { h.kickUser?.(u.id); } catch {} }
      }
      summary = `Banned ${days > 0 ? `for ${days} days` : 'permanently'}: ${reason.slice(0, 80)}`;
    } else if (action === 'unban') {
      for (const u of targets) if (adminUnbanUser(u.username).ok) done++;
      summary = 'Unbanned';
    } else if (action === 'reset') {
      done = adminResetUsers(targets.map((u) => u.username)).affected.length;
      summary = 'Reset usage';
    } else if (action === 'gift') {
      const amt = Math.floor(Number(req.body?.amount) || 0);
      if (!(amt >= 1 && amt <= 5_000_000)) return res.status(400).json({ error: 'Amount must be between 1 and 5,000,000.' });
      for (const u of targets as any[]) {
        u.bonusTokens = Math.max(0, Math.floor(u.bonusTokens || 0)) + amt;
        u.tokensRemaining = Math.max(0, Math.floor(u.tokensRemaining || 0)) + amt;
        addNotification({ type: 'gift', title: `+${amt.toLocaleString()} tokens`, message: `An admin gifted you +${amt.toLocaleString()} tokens.`, fromUsername: actor.username, toUserId: u.id } as any);
        try { h.sendToUser(u.id, { type: 'quota:update', account: sanitizeAccount(u) }); } catch {}
        done++;
      }
      summary = `Gifted ${amt} tokens`;
    } else if (action === 'notify') {
      const title = String(req.body?.title || 'Lokizenith').trim().slice(0, 120) || 'Lokizenith';
      const message = String(req.body?.message || '').trim().slice(0, 1200);
      if (!message) return res.status(400).json({ error: 'Write a message.' });
      for (const u of targets) {
        const n = addNotification({ type: 'admin', title, message, fromUsername: actor.username, toUserId: u.id } as any);
        try { h.sendToUser(u.id, { type: 'notification:new', notification: n }); h.sendToUser(u.id, { type: 'admin:broadcast', title, message, level: 'info', from: actor.username, ts: Date.now() }); } catch {}
        done++;
      }
      summary = `Sent message "${title.slice(0, 40)}"`;
    } else if (action === 'delete') {
      const expect = `DELETE ${targets.length}`;
      if (String(req.body?.confirm || '') !== expect) return res.status(400).json({ error: `Type ${expect} to confirm.` });
      for (const u of targets) {
        const id = u.id;
        if (adminDeleteUser(u.username).ok) { done++; try { h.kickUser?.(id); } catch {} }
      }
      summary = 'Deleted accounts';
    } else {
      return res.status(400).json({ error: 'Unknown action.' });
    }
    persistStore({ immediate: true });
    audit(actor, 'BULK_' + action.toUpperCase(), targets.slice(0, 8).map((u) => u.username).join(', ') + (targets.length > 8 ? ` +${targets.length - 8}` : ''), `${summary} → ${done}/${targets.length} user(s)${skipped ? `, ${skipped} skipped` : ''}`);
    res.json({ ok: true, done, skipped, message: `${summary}: ${done} user${done === 1 ? '' : 's'}${skipped ? ` (${skipped} skipped)` : ''}` });
  });
}
