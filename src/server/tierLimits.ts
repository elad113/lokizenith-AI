/**
 * Admin-defined limits per subscription tier (BUI-5, 2026-11-26).
 * Every metric is optional: null/empty = "no extra limit" (the built-in plan rules still apply).
 * Admins are always exempt. Enforced server-side by batch1126.ts middleware.
 */
import { EXTRA_COLLECTIONS, readDoc, debouncedDoc } from './extrasStore.ts';

export const LIMIT_TIERS = ['guest', 'free', 'pro', 'ultimate'] as const;
export type LimitTier = (typeof LIMIT_TIERS)[number];

export const LIMIT_METRICS: Array<{ id: string; label: string; unit: string; group: string; period: 'day' | 'month' | 'request' }> = [
  { id: 'tokensDay', label: 'AI tokens per day', unit: 'tokens', group: 'Tokens', period: 'day' },
  { id: 'tokensMonth', label: 'AI tokens per month', unit: 'tokens', group: 'Tokens', period: 'month' },
  { id: 'maxOutputTokens', label: 'Max answer length', unit: 'tokens / answer', group: 'Tokens', period: 'request' },
  { id: 'maxPromptChars', label: 'Max message length', unit: 'characters', group: 'Tokens', period: 'request' },
  { id: 'messagesDay', label: 'Chat messages per day', unit: 'messages', group: 'Chat', period: 'day' },
  { id: 'starkDay', label: 'Stark messages per day', unit: 'messages', group: 'Chat', period: 'day' },
  { id: 'searchesDay', label: 'Web searches per day', unit: 'searches', group: 'Chat', period: 'day' },
  { id: 'imagesDay', label: 'Images per day', unit: 'images', group: 'Media', period: 'day' },
  { id: 'videosDay', label: 'Videos per day', unit: 'videos', group: 'Media', period: 'day' },
  { id: 'visionDay', label: 'Photo/vision analyses per day', unit: 'calls', group: 'Media', period: 'day' },
  { id: 'voiceDay', label: 'Voice (speech) calls per day', unit: 'calls', group: 'Media', period: 'day' },
  { id: 'voiceMinDay', label: 'Voice minutes per day', unit: 'minutes', group: 'Media', period: 'day' },
  { id: 'model3dDay', label: '3D models per day', unit: 'models', group: 'Media', period: 'day' },
  { id: 'lokicodeDay', label: 'LokiCode runs per day', unit: 'runs', group: 'Build', period: 'day' },
  { id: 'sandboxMinutesDay', label: 'AI computer (sandbox) minutes per day', unit: 'minutes', group: 'Build', period: 'day' },
  { id: 'websiteGenDay', label: 'Sites (website builder) runs per day', unit: 'runs', group: 'Build', period: 'day' },
  { id: 'apiCallsDay', label: 'Developer API calls per day', unit: 'calls', group: 'Developer API', period: 'day' },
  { id: 'apiTokensDay', label: 'Developer API tokens per day', unit: 'tokens', group: 'Developer API', period: 'day' },
  { id: 'chessDay', label: 'Chess games per day', unit: 'games', group: 'Games', period: 'day' },
  { id: 'gamesDay', label: 'Other games per day', unit: 'games', group: 'Games', period: 'day' },
  { id: 'filesDay', label: 'File analyses per day', unit: 'files', group: 'Files', period: 'day' },
  { id: 'uploadsDay', label: 'File uploads per day', unit: 'uploads', group: 'Files', period: 'day' },
  { id: 'maxFileMB', label: 'Max upload size', unit: 'MB', group: 'Files', period: 'request' },
];
const METRIC_IDS = new Set(LIMIT_METRICS.map((m) => m.id));

export type TierLimitConfig = { enabled: boolean; tiers: Record<LimitTier, Record<string, number | null>>; updatedAt: number; updatedBy: string };

function emptyCfg(): TierLimitConfig {
  const tiers = {} as TierLimitConfig['tiers'];
  for (const t of LIMIT_TIERS) tiers[t] = {};
  return { enabled: true, tiers, updatedAt: 0, updatedBy: '' };
}
let cfg: TierLimitConfig = emptyCfg();
const cfgWriter = debouncedDoc(EXTRA_COLLECTIONS.extras, 'tier_limits', () => cfg, 800);

export function getTierLimits(): TierLimitConfig { return cfg; }
const changeListeners = new Set<() => void>();
/** Subscribe to admin limit changes (used by the live Plans page stream). Returns an unsubscribe fn. */
export function onTierLimitsChange(fn: () => void): () => void { changeListeners.add(fn); return () => { changeListeners.delete(fn); }; }
export function setTierLimits(next: any, by: string): TierLimitConfig {
  const out = emptyCfg();
  out.enabled = next?.enabled !== false;
  for (const t of LIMIT_TIERS) {
    const src = next?.tiers?.[t] || {};
    for (const k of Object.keys(src)) {
      if (!METRIC_IDS.has(k)) continue;
      const v = src[k];
      if (v === null || v === '' || v === undefined) continue;
      const n = Math.floor(Number(v));
      if (Number.isFinite(n) && n >= 0) out.tiers[t][k] = Math.min(n, 1e12);
    }
  }
  out.updatedAt = Date.now();
  out.updatedBy = String(by || '').slice(0, 60);
  cfg = out;
  cfgWriter.schedule();
  for (const fn of changeListeners) { try { fn(); } catch {} }
  return cfg;
}
export function limitFor(tier: LimitTier, metric: string): number | null {
  if (!cfg.enabled) return null;
  const v = cfg.tiers[tier]?.[metric];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// ---------------- usage counters ----------------
type Usage = { day: string; month: string; d: Record<string, number>; m: Record<string, number> };
let usage: Record<string, Usage> = {};
const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const monthKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 7);
let usageDocId = 'usage_' + monthKey();
const usageWriter = { w: debouncedDoc(EXTRA_COLLECTIONS.extras, usageDocId, () => persistableUsage(), 3 * 60_000) };
function persistableUsage() {
  // users only (guests are IP-keyed and not persisted)
  const out: Record<string, Usage> = {};
  for (const [k, v] of Object.entries(usage)) if (!k.startsWith('g:')) out[k] = v;
  return { v: 1, usage: out };
}
function rec(subject: string): Usage {
  const d = dayKey();
  const m = monthKey();
  let u = usage[subject];
  if (!u) u = usage[subject] = { day: d, month: m, d: {}, m: {} };
  if (u.day !== d) { u.day = d; u.d = {}; }
  if (u.month !== m) { u.month = m; u.m = {}; }
  if ('usage_' + m !== usageDocId) {
    usageDocId = 'usage_' + m;
    usageWriter.w = debouncedDoc(EXTRA_COLLECTIONS.extras, usageDocId, () => persistableUsage(), 3 * 60_000);
  }
  return u;
}
export function usageOf(subject: string) { return rec(subject); }
export function addUsage(subject: string, metric: string, n = 1) {
  if (!subject || !n) return;
  const u = rec(subject);
  u.d[metric] = (u.d[metric] || 0) + n;
  if (metric === 'tokens') u.m.tokens = (u.m.tokens || 0) + n;
  if (!subject.startsWith('g:')) usageWriter.w.schedule();
  // keep guest map bounded
  const keys = Object.keys(usage);
  if (keys.length > 5000) for (const k of keys.slice(0, 1000)) if (k.startsWith('g:')) delete usage[k];
}
export function resetAtFor(period: 'day' | 'month' | 'request'): number {
  const now = new Date();
  if (period === 'month') return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
}

export type LimitCheck = { ok: true } | { ok: false; metric: string; label: string; limit: number; used: number; resetAt: number; tier: LimitTier };
/** Check (and optionally count) a per-day counter metric. */
export function checkCounter(subject: string, tier: LimitTier, metric: string, count = true, amount = 1): LimitCheck {
  const lim = limitFor(tier, metric);
  const u = rec(subject);
  const used = u.d[metric] || 0;
  if (lim !== null && used >= lim) {
    const meta = LIMIT_METRICS.find((m) => m.id === metric);
    return { ok: false, metric, label: meta?.label || metric, limit: lim, used, resetAt: resetAtFor('day'), tier };
  }
  if (count) addUsage(subject, metric, amount);
  return { ok: true };
}
export function checkTokens(subject: string, tier: LimitTier, api = false): LimitCheck {
  const u = rec(subject);
  const checks: Array<[string, number, 'day' | 'month']> = api
    ? [['apiTokensDay', u.d.apiTokens || 0, 'day']]
    : [['tokensDay', u.d.tokens || 0, 'day'], ['tokensMonth', u.m.tokens || 0, 'month']];
  for (const [metric, used, period] of checks) {
    const lim = limitFor(tier, metric);
    if (lim !== null && used >= lim) {
      const meta = LIMIT_METRICS.find((m) => m.id === metric);
      return { ok: false, metric, label: meta?.label || metric, limit: lim, used, resetAt: resetAtFor(period), tier };
    }
  }
  return { ok: true };
}

export async function initTierLimits(): Promise<void> {
  const saved = await readDoc<TierLimitConfig>(EXTRA_COLLECTIONS.extras, 'tier_limits');
  if (saved && saved.tiers) {
    const by = saved.updatedBy;
    const at = saved.updatedAt;
    setTierLimitsSilently(saved);
    cfg.updatedBy = by; cfg.updatedAt = at;
  }
  const u = await readDoc<{ usage: Record<string, Usage> }>(EXTRA_COLLECTIONS.extras, usageDocId);
  if (u && u.usage && typeof u.usage === 'object') {
    for (const [k, v] of Object.entries(u.usage)) if (!usage[k]) usage[k] = v;
  }
  const onExit = () => { void usageWriter.w.flushNow(); };
  process.once('SIGTERM', onExit);
}
function setTierLimitsSilently(next: any) {
  const prevSchedule = cfgWriter.schedule;
  const tmp = setTierLimits.bind(null);
  // apply without scheduling a write
  (cfgWriter as any).schedule = () => {};
  try { tmp(next, next?.updatedBy || ''); } finally { (cfgWriter as any).schedule = prevSchedule; }
}

export function usageSummary(subject: string) {
  const u = rec(subject);
  return { day: u.day, month: u.month, today: { ...u.d }, thisMonth: { ...u.m } };
}

/** BUI-18: admin "reset usage" for one subject (user id). Clears today's and this month's counters. */
export function resetUsageFor(subject: string): boolean {
  if (!subject || !usage[subject]) return false;
  usage[subject] = { day: dayKey(), month: monthKey(), d: {}, m: {} };
  if (!subject.startsWith('g:')) usageWriter.w.schedule();
  return true;
}
/** BUI-18: rolled-up usage across all known subjects for today (admin analytics). */
export function usageTotalsToday(): Record<string, number> {
  const out: Record<string, number> = {};
  const d = dayKey();
  for (const u of Object.values(usage)) {
    if (u.day !== d) continue;
    for (const [k, v] of Object.entries(u.d)) out[k] = (out[k] || 0) + v;
  }
  return out;
}
