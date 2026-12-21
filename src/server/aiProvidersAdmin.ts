/**
 * Admin "AI providers" status (BUI-11). Admin-only; reads the shared cooldown registry (aiHealth.ts).
 * GET  /api/admin2/ai-providers          -> every configured provider/model with status, countdown, last error, retry time
 * POST /api/admin2/ai-providers/reset    -> clear one cooldown (or all) so it is retried now
 * POST /api/admin2/ai-providers/probe    -> send one tiny test request to a provider/model (records the result)
 * Never returns keys; key slots are shown as "key 1", "key 2".
 */
import type express from 'express';
import { hasAdminAccess, type AccountRecord } from '../utils/authQuota.ts';
import { PROVIDER_CHAIN_SPECS, collectProviderKeys, streamKeyedProviderOnce, lastSwitchStats, type ChainProviderId } from './aiKeyChain.ts';
import { initAdminProviderKeys, addProviderKey, removeProviderKey, vaultPayload, allRawKeys, resolveKey, VAULT_PROVIDERS, type VaultProviderId } from './adminProviderKeys.ts';
import { recordAuditLog } from './store.ts';
import { snapshot, resetAll, resetEntry, COOLDOWN_MS, isAvailable, remainingMs } from './aiHealth.ts';
import { GEMINI_CHAIN, geminiLabel } from './geminiModels.ts';

type GetUser = (req: express.Request) => AccountRecord | undefined | null;

function pct(arr: number[], p: number) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

function modelsFor(id: ChainProviderId): string[] {
  const spec = PROVIDER_CHAIN_SPECS.find((s) => s.id === id)!;
  const list = [spec.qualityModel, ...(spec.fallbackModels || []), spec.fastModel, spec.codeModel];
  return [...new Set(list.filter(Boolean))];
}

export function providersPayload() {
  const snap = snapshot();
  const t = snap.now;
  const providers: any[] = [];
  const seen = new Set<string>();
  for (const spec of PROVIDER_CHAIN_SPECS) {
    const keys = collectProviderKeys(spec.id);
    const slots = keys.map((_, i) => `${spec.id}:${i}`);
    const models = new Set(modelsFor(spec.id));
    for (const e of snap.entries) if (e.provider === spec.id && e.model !== '*') models.add(e.model);
    const rows = [...models].map((model) => {
      seen.add(`${spec.id}|${model}`);
      const perSlot = slots.map((slot) => ({ slot, ok: isAvailable(spec.id, model, slot), remainingMs: remainingMs(spec.id, model, slot) }));
      const hot = perSlot.filter((s) => s.ok).length;
      const mine = snap.entries.filter((e) => e.provider === spec.id && (e.model === model || e.model === '*'));
      const lastErr = mine.filter((e) => e.lastErrorAt).sort((a, b) => b.lastErrorAt - a.lastErrorAt)[0];
      const lastOk = mine.filter((e) => e.model === model && e.lastOkAt).sort((a, b) => b.lastOkAt - a.lastOkAt)[0];
      const coolingRem = perSlot.filter((s) => !s.ok).map((s) => s.remainingMs);
      const status = !keys.length ? 'empty' : hot === 0 ? 'down' : hot < perSlot.length ? 'partial' : lastErr && lastOk && lastErr.lastErrorAt > lastOk.lastOkAt && hot ? 'retrying' : 'ok';
      const nextRetryMs = hot === 0 && coolingRem.length ? Math.min(...coolingRem) : 0;
      return {
        id: `${spec.id}|${model}`,
        model,
        label: spec.id === 'gemini' ? geminiLabel(model) : model,
        chainPos: spec.id === 'gemini' ? GEMINI_CHAIN.findIndex((g) => g.id === model) + 1 : 0,
        status,
        keys: perSlot.length,
        hotKeys: hot,
        remainingMs: nextRetryMs,
        retryAt: nextRetryMs ? t + nextRetryMs : 0,
        lastError: lastErr?.lastError || '',
        lastStatus: lastErr?.lastStatus || 0,
        lastErrorAt: lastErr?.lastErrorAt || 0,
        lastOkAt: lastOk?.lastOkAt || 0,
        lastLatencyMs: lastOk?.lastLatencyMs || 0,
        ok: mine.filter((e) => e.model === model).reduce((a, e) => a + e.ok, 0),
        fail: mine.filter((e) => e.model === model).reduce((a, e) => a + e.fail, 0),
        entries: mine.filter((e) => e.cooling).map((e) => ({ id: e.id, slot: e.slot ? `key ${Number(e.slot.split(':')[1]) + 1}` : 'all keys', scope: e.model === '*' ? 'key' : 'model', remainingMs: e.remainingMs })),
      };
    });
    rows.sort((a, b) => (a.chainPos || 99) - (b.chainPos || 99));
    const down = rows.filter((r) => r.status === 'down').length;
    providers.push({ id: spec.id, name: spec.name, keys: keys.length, status: down === rows.length ? 'down' : down ? 'partial' : 'ok', models: rows });
  }
  providers.sort((a, b) => (a.id === 'gemini' ? -1 : b.id === 'gemini' ? 1 : 0));
  const vault = vaultPayload();
  return {
    now: t,
    cooldownMs: COOLDOWN_MS,
    providers,
    vault: vault.providers,
    events: snap.events,
    switchStats: { n: lastSwitchStats.length, p50: pct(lastSwitchStats, 50), p95: pct(lastSwitchStats, 95), max: lastSwitchStats.length ? Math.max(...lastSwitchStats) : null },
  };
}

export function registerAiProvidersAdmin(app: express.Express, getAuthUser: GetUser) {
  void initAdminProviderKeys();
  const admin = async (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store, private');
    await initAdminProviderKeys();
    const u = getAuthUser(req);
    if (!u || !hasAdminAccess(u)) { res.status(403).json({ error: 'Admins only.' }); return null; }
    return u;
  };
  app.get('/api/admin2/ai-providers', async (req, res) => { if (!(await admin(req, res))) return; res.json(providersPayload()); });
  app.post('/api/admin2/ai-providers/reset', async (req, res) => {
    if (!(await admin(req, res))) return;
    const id = String(req.body?.id || '');
    if (!id) resetAll();
    else {
      const [prov, model] = id.split('|');
      for (const e of snapshot().entries) if (e.provider === prov && (e.model === model || e.model === '*')) resetEntry(e.id);
    }
    res.json(providersPayload());
  });
  app.post('/api/admin2/ai-providers/keys', async (req, res) => {
    const u = await admin(req, res); if (!u) return;
    const out = addProviderKey(String(req.body?.provider || ''), String(req.body?.key || ''), u.username);
    if (!out.ok) return res.status(400).json({ error: out.error });
    try { recordAuditLog({ category: 'admin', action: 'PROVIDER_KEY_ADDED', actor: u.username, detail: `Added a key to ${String(req.body?.provider || '')} (••••${out.last4})` } as any); } catch {}
    res.json({ ok: true, id: out.id, last4: out.last4, message: `Key ••••${out.last4} added and is in rotation now`, ...providersPayload() });
  });
  app.post('/api/admin2/ai-providers/keys/delete', async (req, res) => {
    const u = await admin(req, res); if (!u) return;
    const out = removeProviderKey(String(req.body?.provider || ''), String(req.body?.id || ''));
    if (!out.ok) return res.status(400).json({ error: out.error });
    try { recordAuditLog({ category: 'admin', action: 'PROVIDER_KEY_REMOVED', actor: u.username, detail: `Removed a saved key from ${String(req.body?.provider || '')}` } as any); } catch {}
    res.json({ ok: true, message: 'Key removed', ...providersPayload() });
  });
  app.post('/api/admin2/ai-providers/probe', async (req, res) => {
    if (!(await admin(req, res))) return;
    const prov = String(req.body?.provider || '') as VaultProviderId;
    const info = VAULT_PROVIDERS.find((p) => p.id === prov);
    if (!info) return res.status(400).json({ error: 'Unknown provider.' });
    const model = String(req.body?.model || info.testModel || '');
    const onlyId = String(req.body?.keyId || '');
    const targets = onlyId
      ? (() => { const raw = resolveKey(prov, onlyId); return raw ? [{ id: onlyId, raw, source: onlyId.startsWith('env:') ? 'env' : 'admin' as const }] : []; })()
      : allRawKeys(prov);
    if (!targets.length) return res.status(400).json({ error: onlyId ? 'Key not found.' : 'No keys to test on this provider.' });
    const results: any[] = [];
    for (const t of targets) {
      results.push(await probeOne(prov, model, t.id, t.raw));
    }
    res.json({ results, ...providersPayload() });
  });
}

async function probeOne(prov: VaultProviderId, model: string, keyId: string, apiKey: string): Promise<{ keyId: string; last4: string; ok: boolean; status: number; ms: number; reason: string; label: string }> {
  const last4 = apiKey.slice(-4);
  const t0 = Date.now();
  const label = (ok: boolean, status: number, reason: string) => {
    if (ok) return 'OK';
    if (status === 402) return '402';
    if (status === 429) return '429';
    if (status) return String(status);
    return (reason || 'error').slice(0, 80);
  };
  try {
    if (prov === 'huggingface') {
      const r = await fetch('https://huggingface.co/api/whoami-v2', {
        headers: { Authorization: 'Bearer ' + apiKey, 'User-Agent': 'LokizenithAI/1.0' },
        signal: AbortSignal.timeout(10_000),
      });
      const ms = Date.now() - t0;
      const ok = r.ok;
      const reason = ok ? '' : `HTTP ${r.status}`;
      return { keyId, last4, ok, status: r.status, ms, reason, label: label(ok, r.status, reason) };
    }
    const spec = PROVIDER_CHAIN_SPECS.find((s) => s.id === prov);
    if (!spec) return { keyId, last4, ok: false, status: 0, ms: Date.now() - t0, reason: 'Unknown provider', label: 'error' };
    const oneToken = prov === 'gemini';
    const r = await streamKeyedProviderOnce({
      candidate: { spec, slot: { slotId: `${prov}:probe`, providerId: prov as ChainProviderId, providerName: spec.name, index: 0, apiKey }, model },
      modelOverride: model,
      messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
      maxTokens: oneToken ? 1 : 8,
      exactMaxTokens: oneToken ? 1 : 8,
      firstTokenTimeoutMs: 12_000,
      totalTimeoutMs: 15_000,
      onDelta: () => {},
    });
    const ms = Date.now() - t0;
    const status = Number(r.status) || (r.ok ? 200 : 0);
    const reason = r.ok ? '' : (r.reason || '');
    return { keyId, last4, ok: !!r.ok, status, ms, reason, label: label(!!r.ok, status, reason) };
  } catch (err) {
    const ms = Date.now() - t0;
    const reason = err instanceof Error ? err.message : 'error';
    return { keyId, last4, ok: false, status: 0, ms, reason: reason.slice(0, 160), label: reason.slice(0, 80) };
  }
}
