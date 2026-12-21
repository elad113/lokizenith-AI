/**
 * Feature batch 2026-11-26 wiring: API-call logging, tier-limit enforcement, skills injection, and the
 * admin endpoints for "API Calls" and "Limits". Registered once from server.ts (registerBatch1126).
 */
import type express from 'express';
import { recordApiCall, onApiCall, queryApiCalls, getApiCall, apiCallStats, initApiCallLog, approxTokens, publicModelName, flushApiCalls } from './apiCallLog.ts';
import { LIMIT_TIERS, LIMIT_METRICS, getTierLimits, setTierLimits, checkCounter, checkTokens, addUsage, initTierLimits, usageSummary, limitFor, type LimitTier, type LimitCheck } from './tierLimits.ts';
import { registerSkillRoutes, skillInjectionMiddleware, initSkills } from './skills.ts';
import { extrasWriteStats } from './extrasStore.ts';
import { getFastApiStats } from './starkFast.ts';
import { hasAdminAccess, type AccountRecord } from '../utils/authQuota.ts';
import { resolveEffectivePlan } from '../utils/subscriptionPlans.ts';
import { recordAuditLog, findUserByUsername } from './store.ts';
import { registerPlansCatalog } from './plansCatalog.ts';
import { registerVoiceCall } from './voiceCall.ts';

type GetUser = (req: express.Request) => AccountRecord | undefined | null;

export function tierOf(u?: AccountRecord | null): LimitTier {
  if (!u) return 'guest';
  try {
    const p = resolveEffectivePlan(u as any).effectivePlan;
    return p === 'ultimate' ? 'ultimate' : p === 'pro' ? 'pro' : 'free';
  } catch {
    return 'free';
  }
}
export function clientIp(req: express.Request): string {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return (fwd || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
}
export function subjectOf(req: express.Request, u?: AccountRecord | null): string {
  return u ? u.id : 'g:' + clientIp(req);
}
export function limitError(res: express.Response, c: Exclude<LimitCheck, { ok: true }>) {
  const when = new Date(c.resetAt).toISOString();
  res.setHeader('Retry-After', String(Math.max(1, Math.round((c.resetAt - Date.now()) / 1000))));
  return res.status(429).json({
    error: `You reached the ${c.tier === 'guest' ? 'guest' : c.tier} plan limit: ${c.label} (${c.limit}). It resets ${when.slice(0, 16).replace('T', ' ')} UTC.`,
    code: 'TIER_LIMIT',
    metric: c.metric,
    limit: c.limit,
    used: c.used,
    tier: c.tier,
    resetAt: c.resetAt,
  });
}

/** For other modules (e.g. the Website Generator): check+count a counter metric for this request. */
export function enforceCounter(req: express.Request, res: express.Response, getUser: GetUser, metric: string): boolean {
  const u = getUser(req);
  if (u && hasAdminAccess(u)) return true;
  const c = checkCounter(subjectOf(req, u), tierOf(u), metric, true);
  if (!c.ok) { limitError(res, c); return false; }
  return true;
}

// path → { metric, kind, model, log }
const APP_ROUTES: Array<{ re: RegExp; metric?: string; minutes?: (b: any) => number; tokens?: boolean; log: boolean; model: (b: any) => string; prompt: (b: any) => unknown }> = [
  { re: /^\/api\/voice\/chat$/, metric: 'messagesDay', tokens: true, log: true, model: () => 'Lokizen Voice', prompt: lastUser },
  { re: /^\/api\/chat\/stream$/, metric: 'messagesDay', tokens: true, log: true, model: (b) => modelOf(b), prompt: lastUser },
  { re: /^\/api\/chat$/, metric: 'messagesDay', tokens: true, log: true, model: (b) => modelOf(b), prompt: lastUser },
  { re: /^\/api\/image(\/generate|\/edit)?$/, metric: 'imagesDay', log: true, model: () => 'Rewind 1.5', prompt: (b) => b?.prompt },
  { re: /^\/api\/video\/generate$/, metric: 'videosDay', log: true, model: () => 'Lokizen Video', prompt: (b) => b?.prompt },
  { re: /^\/api\/lokicode\/(stream|generate)$/, metric: 'lokicodeDay', tokens: true, log: true, model: () => 'Lokizen Code', prompt: (b) => `[${b?.lang || b?.language || ''}] ${b?.prompt || b?.message || ''}` },
  { re: /^\/api\/lokicode\/fix$/, tokens: true, log: true, model: () => 'Lokizen Code', prompt: (b) => b?.error || b?.prompt || '' },
  { re: /^\/api\/vision(\/stream)?$/, metric: 'visionDay', tokens: true, log: true, model: () => 'Lokizen 4.0 Stark', prompt: (b) => b?.prompt || b?.question || lastUser(b) },
  { re: /^\/api\/search(\/deep)?$/, metric: 'searchesDay', log: true, model: () => 'Lokizen Search', prompt: (b) => b?.query || b?.q || b?.prompt },
  { re: /^\/api\/model3d\/generate$/, metric: 'model3dDay', log: true, model: () => 'Lokizen 3D', prompt: (b) => b?.prompt || b?.description || '' },
  { re: /^\/api\/files\/extract$/, metric: 'uploadsDay', log: false, model: () => 'Upload', prompt: (b) => b?.name || '[file]' },
  { re: /^\/api\/(transcribe|tts|voice\/stt)$/, metric: 'voiceDay', minutes: voiceMinutes, log: true, model: () => 'Lokizen Voice', prompt: (b) => (b?.text ? b.text : '[audio]') },
  { re: /^\/api\/files\/analyze$/, metric: 'filesDay', tokens: true, log: true, model: () => 'Lokizen 4.0 Stark', prompt: (b) => b?.question || b?.prompt || b?.name || '[file]' },
  // Lokizen Sites builds: logged only (the builder enforces websiteGenDay itself via checkCounter)
  { re: /^\/api\/sites(\/[^/]+\/prompt)?$/, log: true, model: () => 'Lokizen Sites', prompt: (b) => b?.prompt || b?.message || '' },
  { re: /^\/api\/(website|site-?gen|webgen|sitebuilder|website-gen)(\/|$)/, metric: 'websiteGenDay', tokens: true, log: true, model: () => 'Lokizen Sites', prompt: (b) => b?.prompt || b?.message || '' },
];
/** Rough speech length in minutes: reported duration, else text length (~15 chars/s), else audio size. */
function voiceMinutes(b: any): number {
  const sec = Number(b?.durationSec ?? b?.duration);
  if (Number.isFinite(sec) && sec > 0) return Math.min(sec, 3600) / 60;
  if (typeof b?.text === 'string') return Math.min(b.text.length / 15, 3600) / 60;
  const a = typeof b?.audio === 'string' ? b.audio : typeof b?.audioBase64 === 'string' ? b.audioBase64 : '';
  if (a) return Math.min((a.length * 0.75) / 6000, 3600) / 60;
  return 0.25;
}
function lastUser(b: any): unknown {
  const ms = Array.isArray(b?.messages) ? b.messages : [];
  for (let i = ms.length - 1; i >= 0; i--) {
    if (ms[i]?.role === 'user') {
      const c = ms[i].content;
      return Array.isArray(c) ? c.filter((p: any) => p?.type === 'text').map((p: any) => p.text).join('\n') + (c.some((p: any) => p?.type === 'image_url') ? ' [+image]' : '') : c;
    }
  }
  return b?.prompt || b?.message || '';
}
function modelOf(b: any): string {
  const t = String(b?.tier || b?.model || '').toLowerCase();
  if (t.includes('code')) return 'Lokizen Code';
  if (t === 'stark' || t.includes('stark')) return 'Lokizen 4.0 Stark';
  if (t.includes('fera')) return 'Lokizen Fera';
  return publicModelName(t || 'Lokizen 4.0 Stark');
}
function promptChars(b: any): number {
  const v = lastUser(b);
  return typeof v === 'string' ? v.length : 0;
}

function extractAnswer(raw: string, contentType: string): string {
  if (!raw) return '';
  if (/event-stream/.test(contentType) || raw.startsWith('data:')) {
    let text = '';
    for (const line of raw.split('\n')) {
      const l = line.trim();
      if (!l.startsWith('data:')) continue;
      const d = l.slice(5).trim();
      if (!d || d === '[DONE]') continue;
      try {
        const j = JSON.parse(d);
        if (typeof j.reset === 'string') { text = j.reset; continue; }
        const piece = j.delta ?? j.content ?? j.text ?? j.token ?? j?.choices?.[0]?.delta?.content;
        if (typeof piece === 'string') text += piece;
        else if (j.error) text += `\n[error] ${typeof j.error === 'string' ? j.error : j.error.message || ''}`;
      } catch {}
    }
    return text;
  }
  try {
    const j = JSON.parse(raw);
    if (j?.dataUrl || j?.url || j?.images || j?.image) return '[image generated]';
    const t = j?.text ?? j?.content ?? j?.reply ?? j?.answer ?? j?.message ?? j?.code ?? j?.result ?? j?.summary ?? j?.error;
    if (typeof t === 'string') return t;
    return raw.slice(0, 4000);
  } catch {
    return raw.slice(0, 4000);
  }
}

export function registerBatch1126(app: express.Express, h: { getAuthUser: GetUser }) {
  void initApiCallLog();
  void initTierLimits();
  void initSkills();

  // tokens from every logged call count toward the caller's tier token budgets
  onApiCall((e) => {
    if (!e.userId && !e.ip) return;
    const subject = e.userId || 'g:' + (e.ip || '');
    const t = (e.tokensIn || 0) + (e.tokensOut || 0);
    if (!t) return;
    if (e.source === 'api') addUsage(subject, 'apiTokens', t);
    else addUsage(subject, 'tokens', t);
  });

  // 1) skills injection (chat only)
  app.use(skillInjectionMiddleware(h.getAuthUser));

  // 2) limits + logging for in-app AI endpoints
  app.use((req, res, next) => {
    if (req.method !== 'POST' || !req.path.startsWith('/api/')) return next();
    const route = APP_ROUTES.find((r) => r.re.test(req.path));
    if (!route) return next();
    const u = h.getAuthUser(req) || null;
    const isAdmin = !!u && hasAdminAccess(u);
    const tier = tierOf(u);
    const subject = subjectOf(req, u);
    const body = req.body || {};

    if (!isAdmin) {
      // size + length + output caps
      const maxMB = limitFor(tier, 'maxFileMB');
      const len = Number(req.headers['content-length'] || 0);
      if (maxMB !== null && len > maxMB * 1024 * 1024 * 1.37 + 64 * 1024) {
        return res.status(413).json({ error: `Files larger than ${maxMB} MB are not included in your plan.`, code: 'TIER_LIMIT', metric: 'maxFileMB', limit: maxMB, tier });
      }
      const maxChars = limitFor(tier, 'maxPromptChars');
      if (maxChars !== null && promptChars(body) > maxChars) {
        return res.status(413).json({ error: `Messages longer than ${maxChars} characters are not included in your plan.`, code: 'TIER_LIMIT', metric: 'maxPromptChars', limit: maxChars, tier });
      }
      const maxOut = limitFor(tier, 'maxOutputTokens');
      if (maxOut !== null && body && typeof body === 'object') {
        body.maxTokens = Math.min(Number(body.maxTokens) || maxOut, maxOut);
        if (body.max_tokens) body.max_tokens = Math.min(Number(body.max_tokens) || maxOut, maxOut);
      }
      if (route.tokens) {
        const t = checkTokens(subject, tier, false);
        if (!t.ok) return limitError(res, t);
      }
      if (route.metric) {
        const c = checkCounter(subject, tier, route.metric, true);
        if (!c.ok) return limitError(res, c);
        if (route.minutes) {
          const m = checkCounter(subject, tier, 'voiceMinDay', true, Math.round(route.minutes(body) * 100) / 100);
          if (!m.ok) return limitError(res, m);
        }
        if (route.metric === 'messagesDay' && String(body.tier || '').toLowerCase() === 'stark') {
          const s = checkCounter(subject, tier, 'starkDay', true);
          if (!s.ok) return limitError(res, s);
        }
      }
    }

    if (!route.log) return next();
    // capture the response (bounded) for the admin API-calls log
    const started = Date.now();
    let firstAt = 0;
    let captured = '';
    const CAP = 96 * 1024;
    const origWrite = res.write.bind(res) as any;
    const origEnd = res.end.bind(res) as any;
    const take = (chunk: any, enc?: any) => {
      if (chunk == null || captured.length >= CAP) return;
      try {
        const s = typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString(typeof enc === 'string' ? (enc as BufferEncoding) : 'utf8') : '';
        if (s && !firstAt && !s.startsWith(':')) firstAt = Date.now();
        captured += s.slice(0, CAP - captured.length);
      } catch {}
    };
    (res as any).write = (chunk: any, enc?: any, cb?: any) => { take(chunk, enc); return origWrite(chunk, enc, cb); };
    (res as any).end = (chunk?: any, enc?: any, cb?: any) => { if (chunk && typeof chunk !== 'function') take(chunk, enc); return origEnd(chunk, enc, cb); };
    let logged = false;
    const log = () => {
      if (logged) return;
      logged = true;
      try {
        const ct = String(res.getHeader('content-type') || '');
        const answer = extractAnswer(captured, ct);
        const prompt = route.prompt(body);
        const promptStr = typeof prompt === 'string' ? prompt : JSON.stringify(prompt ?? '');
        const ok = res.statusCode < 400 && !/^\s*\{\s*"error"/.test(captured.slice(0, 200));
        recordApiCall({
          source: 'app',
          userId: u?.id || '',
          username: u ? u.username : 'guest',
          plan: isAdmin ? 'admin' : tier,
          endpoint: req.path,
          model: route.model(body),
          tokensIn: route.tokens ? approxTokens(JSON.stringify(body.messages || promptStr).slice(0, 400_000)) : approxTokens(promptStr),
          tokensOut: route.tokens ? approxTokens(answer) : 0,
          latencyMs: Date.now() - started,
          ttftMs: firstAt ? firstAt - started : undefined,
          status: res.statusCode,
          ok,
          prompt: promptStr,
          answer,
          error: ok ? undefined : answer.slice(0, 300),
          ip: u ? undefined : clientIp(req),
        });
      } catch {}
    };
    res.on('finish', log);
    res.on('close', log);
    next();
  });

  registerSkillRoutes(app, h);
  registerPlansCatalog(app);
  registerVoiceCall(app);

  // ---- usage for the signed-in user (also used by the chess/games client to count a game) ----
  app.get('/api/limits/me', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const u = h.getAuthUser(req) || null;
    const tier = tierOf(u);
    const lim = getTierLimits();
    res.json({ ok: true, tier, admin: !!u && hasAdminAccess(u), limits: lim.enabled ? lim.tiers[tier] : {}, usage: usageSummary(subjectOf(req, u)) });
  });
  app.post('/api/limits/consume', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const kind = String(req.body?.kind || '');
    const metric = kind === 'chess' ? 'chessDay' : kind === 'game' ? 'gamesDay' : '';
    if (!metric) return res.status(400).json({ error: 'Unknown kind' });
    const u = h.getAuthUser(req) || null;
    if (u && hasAdminAccess(u)) return res.json({ ok: true });
    const c = checkCounter(subjectOf(req, u), tierOf(u), metric, true);
    if (!c.ok) return limitError(res, c);
    res.json({ ok: true });
  });

  // ---- admin: API calls ----
  const admin = (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const u = h.getAuthUser(req);
    if (!u || !hasAdminAccess(u)) { res.status(403).json({ error: 'Admins only.' }); return null; }
    return u;
  };
  app.get('/api/admin2/api-calls', (req, res) => {
    if (!admin(req, res)) return;
    const q = req.query as any;
    const r = queryApiCalls({ q: q.q, source: q.source, status: q.status, user: q.user, model: q.model, endpoint: q.endpoint, before: Number(q.before) || undefined, limit: Number(q.limit) || 100 });
    res.json({ ok: true, ...r, stats: apiCallStats(), fast: getFastApiStats(), storage: extrasWriteStats() });
  });
  app.get('/api/admin2/api-calls/:id', (req, res) => {
    if (!admin(req, res)) return;
    const e = getApiCall(String(req.params.id));
    if (!e) return res.status(404).json({ error: 'Not found (older calls roll off the buffer).' });
    res.json({ ok: true, call: e });
  });
  app.post('/api/admin2/api-calls/flush', async (req, res) => {
    if (!admin(req, res)) return;
    await flushApiCalls();
    res.json({ ok: true });
  });

  // ---- admin: limits ----
  app.get('/api/admin2/limits', (req, res) => {
    if (!admin(req, res)) return;
    res.json({ ok: true, tiers: LIMIT_TIERS, metrics: LIMIT_METRICS, config: getTierLimits() });
  });
  app.post('/api/admin2/limits', (req, res) => {
    const u = admin(req, res);
    if (!u) return;
    const cfg = setTierLimits(req.body?.config || req.body, u.username);
    try { recordAuditLog({ category: 'admin', action: 'TIER_LIMITS_UPDATED', actor: u.username, detail: 'Updated plan limits' } as any); } catch {}
    res.json({ ok: true, tiers: LIMIT_TIERS, metrics: LIMIT_METRICS, config: cfg });
  });
  app.get('/api/admin2/limits/usage/:username', (req, res) => {
    if (!admin(req, res)) return;
    const t = findUserByUsername(String(req.params.username));
    if (!t) return res.status(404).json({ error: 'No such user.' });
    res.json({ ok: true, tier: tierOf(t), usage: usageSummary(t.id) });
  });
}

export { recordApiCall, approxTokens, checkCounter, checkTokens, tierOf as tierForUser };
