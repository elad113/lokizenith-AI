/**
 * Admin-managed provider API keys (BUI-18). Encrypted at rest in ONE extras doc, writes capped.
 * Keys are prepended to the live rotation and override env keys. Never returned in full.
 * Node type-stripping safe: no enums / parameter properties / namespaces.
 */
import crypto from 'crypto';
import { EXTRA_COLLECTIONS, readDoc, debouncedDoc } from './extrasStore.ts';
import { PROVIDER_CHAIN_SPECS, isUsableApiKey, setProviderKeyOverlay, chainCooldowns, type ChainProviderId } from './aiKeyChain.ts';
import { snapshot, resetEntry } from './aiHealth.ts';
import { GEMINI_CHAIN_IDS } from './geminiModels.ts';

const DOC = 'admin_provider_keys';
const MAX_PER = 10;
const VAULT_CTX = 'lz-admin-provider-keys:v1:';

export type VaultProviderId = ChainProviderId | 'huggingface';

export interface VaultProviderInfo {
  id: VaultProviderId;
  name: string;
  envPrefixes: string[];
  testModel: string;
  kind: 'chat' | 'video';
}

export const VAULT_PROVIDERS: VaultProviderInfo[] = [
  ...PROVIDER_CHAIN_SPECS.map((s) => ({
    id: s.id as VaultProviderId,
    name: s.name,
    envPrefixes: s.envPrefixes,
    testModel: s.id === 'gemini' ? GEMINI_CHAIN_IDS[0] : s.qualityModel,
    kind: 'chat' as const,
  })),
  { id: 'huggingface', name: 'Hugging Face (video)', envPrefixes: ['HF_TOKEN'], testModel: 'whoami', kind: 'video' },
];

function isVaultId(id: string): id is VaultProviderId {
  return VAULT_PROVIDERS.some((p) => p.id === id);
}

export interface MaskedKey {
  id: string;
  last4: string;
  source: 'admin' | 'env';
  addedAt?: number;
  addedBy?: string;
}

interface StoredKey { id: string; last4: string; enc: string; addedAt: number; addedBy: string }
interface VaultDoc { v: 1; keys: Record<string, StoredKey[]> }
interface LiveKey { id: string; last4: string; raw: string; addedAt: number; addedBy: string }

let live: Record<string, LiveKey[]> = {};
let ready: Promise<void> | null = null;
const writer = debouncedDoc(EXTRA_COLLECTIONS.extras, DOC, () => persistable(), 2_000);

function persistable(): VaultDoc {
  const keys: Record<string, StoredKey[]> = {};
  for (const [id, list] of Object.entries(live)) {
    keys[id] = list.map((k) => ({ id: k.id, last4: k.last4, enc: encrypt(k.raw), addedAt: k.addedAt, addedBy: k.addedBy }));
  }
  return { v: 1, keys };
}

/** Derive a 256-bit AES key from an existing server secret (never from a client value). */
function encKey(): Buffer {
  const raw = String(
    process.env.LZ_APIKEY_ENC_KEY ||
    process.env.EW_CRED_KEY ||
    process.env.ROOT_ADMIN_PASSWORD ||
    'lz-dev-provider-keys'
  ).trim();
  return crypto.createHash('sha256').update(VAULT_CTX + raw, 'utf8').digest();
}
function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return 'v1.' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function decrypt(blob: string): string | null {
  if (!blob || !blob.startsWith('v1.')) return null;
  try {
    const b = Buffer.from(blob.slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', encKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function maskKey(raw: string): string {
  const s = String(raw || '');
  const last = s.slice(-4);
  return last ? '••••' + last : '••••';
}

function envKeysFor(info: VaultProviderInfo, env: Record<string, string | undefined> = process.env): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (c: string) => {
    const clean = c.trim();
    if (!isUsableApiKey(clean) || seen.has(clean)) return;
    seen.add(clean); out.push(clean);
  };
  for (const prefix of info.envPrefixes) {
    const raw = String(env[prefix] || '').trim();
    if (raw) add(raw);
    const pool = prefix.endsWith('KEY') || prefix.endsWith('TOKEN') ? `${prefix}S` : `${prefix}_KEYS`;
    for (const k of String(env[pool] || '').split(/[\s,;]+/)) if (k.trim()) add(k);
    for (let i = 1; i <= 10; i++) {
      const v = String(env[`${prefix}_${i}`] || '').trim();
      if (v) add(v);
    }
  }
  return out;
}

export function storedRawKeys(providerId: string): string[] {
  return (live[providerId] || []).map((k) => k.raw);
}

/** Overlay used by the chat chain: admin keys first (they override env). */
export function overlayKeys(providerId: string): string[] {
  return storedRawKeys(providerId);
}

/** First usable HF token: admin-stored, else env. Used by the video/image chain. */
export function effectiveHfTokens(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of [...storedRawKeys('huggingface'), ...envKeysFor(VAULT_PROVIDERS.find((p) => p.id === 'huggingface')!)]) {
    if (seen.has(k)) continue;
    seen.add(k); out.push(k);
  }
  return out;
}
export function effectiveHfToken(): string {
  return effectiveHfTokens()[0] || '';
}

export function maskedKeysFor(providerId: VaultProviderId): MaskedKey[] {
  const info = VAULT_PROVIDERS.find((p) => p.id === providerId);
  if (!info) return [];
  const out: MaskedKey[] = [];
  const seenLast = new Set<string>();
  for (const k of live[providerId] || []) {
    out.push({ id: k.id, last4: k.last4, source: 'admin', addedAt: k.addedAt, addedBy: k.addedBy });
    seenLast.add(k.raw);
  }
  let i = 0;
  for (const raw of envKeysFor(info)) {
    if (seenLast.has(raw)) continue;
    out.push({ id: 'env:' + i, last4: maskKey(raw).slice(-4), source: 'env' });
    i++;
  }
  return out;
}

export function resolveKey(providerId: string, keyId: string): string | null {
  if (!keyId) return null;
  if (keyId.startsWith('env:')) {
    const info = VAULT_PROVIDERS.find((p) => p.id === providerId);
    if (!info) return null;
    const stored = new Set(storedRawKeys(providerId));
    const envOnly = envKeysFor(info).filter((k) => !stored.has(k));
    const idx = Number(keyId.slice(4));
    return envOnly[idx] || null;
  }
  return (live[providerId] || []).find((k) => k.id === keyId)?.raw || null;
}

export function allRawKeys(providerId: string): Array<{ id: string; raw: string; source: 'admin' | 'env' }> {
  const info = VAULT_PROVIDERS.find((p) => p.id === providerId);
  const out: Array<{ id: string; raw: string; source: 'admin' | 'env' }> = [];
  const seen = new Set<string>();
  for (const k of live[providerId] || []) { seen.add(k.raw); out.push({ id: k.id, raw: k.raw, source: 'admin' }); }
  if (info) {
    let i = 0;
    for (const raw of envKeysFor(info)) {
      if (seen.has(raw)) continue;
      out.push({ id: 'env:' + i, raw, source: 'env' });
      i++;
    }
  }
  return out;
}

export function addProviderKey(providerId: string, raw: string, by: string): { ok: true; id: string; last4: string } | { ok: false; error: string } {
  if (!isVaultId(providerId)) return { ok: false, error: 'Unknown provider.' };
  const clean = String(raw || '').trim();
  if (!isUsableApiKey(clean)) return { ok: false, error: 'That does not look like a usable API key.' };
  const list = live[providerId] || (live[providerId] = []);
  if (list.some((k) => k.raw === clean) || envKeysFor(VAULT_PROVIDERS.find((p) => p.id === providerId)!).includes(clean)) {
    return { ok: false, error: 'That key is already on this provider.' };
  }
  if (list.length >= MAX_PER) return { ok: false, error: `At most ${MAX_PER} saved keys per provider.` };
  const item: LiveKey = {
    id: 'k_' + crypto.randomBytes(5).toString('hex'),
    last4: maskKey(clean).slice(-4),
    raw: clean,
    addedAt: Date.now(),
    addedBy: String(by || '').slice(0, 60),
  };
  list.push(item);
  writer.schedule();
  void writer.flushNow();
  clearProviderCooldown(providerId);
  return { ok: true, id: item.id, last4: item.last4 };
}

export function removeProviderKey(providerId: string, keyId: string): { ok: true } | { ok: false; error: string } {
  if (!isVaultId(providerId)) return { ok: false, error: 'Unknown provider.' };
  if (!keyId || keyId.startsWith('env:')) return { ok: false, error: 'Environment keys are removed by unsetting the server env var, not from here.' };
  const list = live[providerId] || [];
  const next = list.filter((k) => k.id !== keyId);
  if (next.length === list.length) return { ok: false, error: 'Key not found.' };
  live[providerId] = next;
  writer.schedule();
  void writer.flushNow();
  return { ok: true };
}

export function clearProviderCooldown(providerId: string): void {
  try {
    for (const e of snapshot().entries) if (e.provider === providerId) resetEntry(e.id);
  } catch {}
  try { chainCooldowns.clearPrefix(providerId + ':'); } catch {}
}

export function vaultPayload() {
  return {
    providers: VAULT_PROVIDERS.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      testModel: p.testModel,
      keys: maskedKeysFor(p.id),
    })),
  };
}

export function initAdminProviderKeys(): Promise<void> {
  if (ready) return ready;
  ready = (async () => {
  setProviderKeyOverlay((id) => overlayKeys(id));
  const saved = await readDoc<VaultDoc>(EXTRA_COLLECTIONS.extras, DOC);
  if (saved && saved.keys && typeof saved.keys === 'object') {
    for (const [id, list] of Object.entries(saved.keys)) {
      if (!Array.isArray(list)) continue;
      live[id] = [];
      for (const rec of list) {
        const raw = decrypt(rec.enc);
        if (!raw || !isUsableApiKey(raw)) continue;
        live[id].push({
          id: rec.id,
          last4: rec.last4 || maskKey(raw).slice(-4),
          raw,
          addedAt: rec.addedAt || 0,
          addedBy: rec.addedBy || '',
        });
      }
    }
  }
  process.once('SIGTERM', () => { void writer.flushNow(); });
  })();
  return ready;
}
