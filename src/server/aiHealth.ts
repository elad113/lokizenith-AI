/**
 * Shared AI cooldown registry (BUI-11, 2026-11-26).
 *
 * One in-memory registry for every AI chain on the server. A provider/model (optionally per key slot) that
 * fails with a detected error (HTTP 4xx/5xx incl. 402/429, connection error, empty first chunk, stream error
 * event, hard timeout) is cooled for COOLDOWN_MS (6 minutes) and is then retried automatically: the first call
 * after the cooldown is a normal attempt; success turns it green again, another failure starts a new cooldown.
 * Slowness alone never cools anything.
 *
 * No storage writes; never stores keys. Error text is scrubbed of anything that looks like a credential.
 */

export const COOLDOWN_MS = Math.max(10_000, Number(process.env.LZ_AI_COOLDOWN_MS) || 6 * 60_000);

export interface HealthEntry {
  id: string; // provider|model|slot
  provider: string;
  model: string; // '*' = whole key (billing/auth)
  slot: string; // slot id ('' = all keys)
  coolUntil: number;
  lastError: string;
  lastStatus: number;
  lastErrorAt: number;
  lastOkAt: number;
  ok: number;
  fail: number;
  lastLatencyMs: number;
}

export interface FailoverEvent {
  at: number;
  chain: string;
  from: string;
  to: string;
  reason: string;
  detectMs: number; // request start -> error detected
  switchMs: number; // error detected -> next attempt started
}

const entries = new Map<string, HealthEntry>();
const events: FailoverEvent[] = [];
let now: () => number = Date.now;

/** Test hook. */
export function _setClock(fn: () => number) {
  now = fn;
}

const keyOf = (provider: string, model: string, slot = '') => `${provider}|${model || '*'}|${slot || ''}`;

export function scrubError(raw: unknown): string {
  return String(raw ?? '')
    .replace(/([?&](key|api_key|token|access_token)=)[^&\s"']+/gi, '$1***')
    .replace(/\b(AIza[0-9A-Za-z_\-]{10,}|sk-[A-Za-z0-9_\-]{10,}|gsk_[A-Za-z0-9]{10,}|xai-[A-Za-z0-9]{10,}|nvapi-[A-Za-z0-9_\-]{10,}|csk-[A-Za-z0-9]{10,})/g, '***')
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer ***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

function get(provider: string, model: string, slot = ''): HealthEntry {
  const id = keyOf(provider, model, slot);
  let e = entries.get(id);
  if (!e) {
    e = { id, provider, model: model || '*', slot: slot || '', coolUntil: 0, lastError: '', lastStatus: 0, lastErrorAt: 0, lastOkAt: 0, ok: 0, fail: 0, lastLatencyMs: 0 };
    entries.set(id, e);
    if (entries.size > 600) {
      // bounded: drop the oldest healthy entries
      const old = [...entries.values()].filter((x) => x.coolUntil <= now()).sort((a, b) => Math.max(a.lastOkAt, a.lastErrorAt) - Math.max(b.lastOkAt, b.lastErrorAt));
      for (const x of old.slice(0, 100)) entries.delete(x.id);
    }
  }
  return e;
}

/** True when this provider/model (on this key slot) may be tried now. Checks model-level and key-level entries. */
export function isAvailable(provider: string, model: string, slot = ''): boolean {
  const t = now();
  for (const id of [keyOf(provider, model, slot), keyOf(provider, model, ''), keyOf(provider, '*', slot), keyOf(provider, '*', '')]) {
    const e = entries.get(id);
    if (e && e.coolUntil > t) return false;
  }
  return true;
}

export function remainingMs(provider: string, model: string, slot = ''): number {
  const t = now();
  let max = 0;
  for (const id of [keyOf(provider, model, slot), keyOf(provider, model, ''), keyOf(provider, '*', slot), keyOf(provider, '*', '')]) {
    const e = entries.get(id);
    if (e && e.coolUntil > t) max = Math.max(max, e.coolUntil - t);
  }
  return max;
}

/** Record a detected failure. scope 'key' = billing/auth failures that affect every model on that key. */
export function markFail(provider: string, model: string, slot: string, status: number, reason: string, scope: 'model' | 'key' = 'model') {
  const e = get(provider, scope === 'key' ? '*' : model, slot);
  const t = now();
  e.fail += 1;
  e.lastStatus = Number(status) || 0;
  e.lastError = scrubError(reason || (status ? `HTTP ${status}` : 'connection error'));
  e.lastErrorAt = t;
  e.coolUntil = t + COOLDOWN_MS;
  if (scope === 'key' && model && model !== '*') {
    // also show the model itself as red with the same countdown
    const m = get(provider, model, slot);
    m.fail += 1;
    m.lastStatus = e.lastStatus;
    m.lastError = e.lastError;
    m.lastErrorAt = t;
    m.coolUntil = e.coolUntil;
  }
}

export function markOk(provider: string, model: string, slot: string, latencyMs = 0) {
  const t = now();
  for (const e of [get(provider, model, slot)]) {
    e.ok += 1;
    e.lastOkAt = t;
    e.coolUntil = 0;
    e.lastLatencyMs = Math.max(0, Math.round(latencyMs));
  }
  const keyEntry = entries.get(keyOf(provider, '*', slot));
  if (keyEntry && keyEntry.coolUntil <= t) keyEntry.lastOkAt = t;
}

/** Manual reset from the admin page. */
export function resetEntry(id: string): boolean {
  const e = entries.get(id);
  if (!e) return false;
  e.coolUntil = 0;
  return true;
}
export function resetAll() {
  for (const e of entries.values()) e.coolUntil = 0;
}

export function recordFailover(ev: Omit<FailoverEvent, 'at'>) {
  events.unshift({ at: now(), ...ev, reason: scrubError(ev.reason) });
  if (events.length > 80) events.length = 80;
}

/** Status of one provider/model across key slots: red only if every known key slot is cooling for it. */
export function snapshot() {
  const t = now();
  return {
    now: t,
    cooldownMs: COOLDOWN_MS,
    entries: [...entries.values()].map((e) => ({
      ...e,
      cooling: e.coolUntil > t,
      remainingMs: Math.max(0, e.coolUntil - t),
      retryAt: e.coolUntil > t ? e.coolUntil : 0,
    })),
    events: events.slice(0, 40),
  };
}

/** Classify a fetch/stream failure into a short reason (no secrets). */
export function reasonFor(status: number, bodyText = '', fallback = ''): string {
  const s = Number(status) || 0;
  let msg = '';
  try {
    const j = JSON.parse(bodyText);
    msg = String(j?.error?.message || j?.error || j?.message || '');
  } catch {
    msg = String(bodyText || '').slice(0, 160);
  }
  const label =
    s === 402 ? 'Out of credits (402)'
      : s === 429 ? 'Rate limited (429)'
        : s === 401 || s === 403 ? `Key rejected (${s})`
          : s === 404 ? 'Model not found (404)'
            : s >= 500 ? `Server error (${s})`
              : s ? `HTTP ${s}`
                : fallback || 'Connection error';
  return scrubError(msg ? `${label}: ${msg}` : label);
}

/** Attach the provider's error text once its body arrives (the switch never waits for it). */
export function setDetail(provider: string, model: string, slot: string, reason: string) {
  const e = entries.get(keyOf(provider, model, slot));
  if (e) e.lastError = scrubError(reason);
  if (model === '*') return;
}
