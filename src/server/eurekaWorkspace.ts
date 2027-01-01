/**
 * EurekaWorld workspace (BUI-34).
 * Each Lokizenith account can link its own EurekaWorld (OpenSim) avatar. The avatar is driven by the
 * separate `eurekaworld-agent` Cloud Run service (headless LibreMetaverse client). The AI only gets
 * EurekaWorld tools (say, walk, teleport, touch, sit, rez, edit, upload LSL...), never a computer.
 * Credentials are AES-256-GCM encrypted per account with EW_CRED_KEY and only decrypted to start a session.
 */
import crypto from 'crypto';
import type express from 'express';
import { registerEurekaWindowsRoutes } from './eurekaWindows.ts';
import { store, persistStore } from './store.ts';
import { isRootAdminAccount, type AccountRecord } from '../utils/authQuota.ts';
import { callKeyedAiChain } from './aiKeyChain.ts';
import { loadLokiCodeSkill } from './lokicodeSkill.ts';

type LinkedAvatar = { first: string; last: string; enc: string; iv: string; tag: string; avatarName?: string; updatedAt: number };

const AGENT_URL = () => String(process.env.EW_AGENT_URL || '').replace(/\/+$/, '');
const AGENT_TOKEN = () => String(process.env.EW_AGENT_TOKEN || '');
const configured = () => !!(AGENT_URL() && AGENT_TOKEN().length >= 16 && credKey());

function credKey(): Buffer | null {
  const raw = String(process.env.EW_CRED_KEY || '').trim();
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  return null;
}
function encrypt(plain: string) {
  const key = credKey(); if (!key) throw new Error('EurekaWorld is not configured on the server yet.');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return { enc: enc.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64') };
}
function decrypt(rec: LinkedAvatar): string {
  const key = credKey(); if (!key) throw new Error('EurekaWorld is not configured on the server yet.');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(rec.iv, 'base64'));
  d.setAuthTag(Buffer.from(rec.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(rec.enc, 'base64')), d.final()]).toString('utf8');
}

function book(): Record<string, LinkedAvatar> {
  const cfg: any = (store.platformConfig ||= {} as any);
  if (!cfg.eurekaWorkspaces || typeof cfg.eurekaWorkspaces !== 'object') cfg.eurekaWorkspaces = {};
  return cfg.eurekaWorkspaces as Record<string, LinkedAvatar>;
}

function sidFor(userId: string) {
  return 'u' + crypto.createHash('sha256').update('ew:' + userId).digest('hex').slice(0, 24);
}

function splitName(raw: string): { first: string; last: string } {
  const parts = String(raw || '').trim().split(/[\s.]+/).filter(Boolean);
  if (parts.length >= 2) return { first: parts[0], last: parts.slice(1).join(' ') };
  return { first: parts[0] || '', last: 'Resident' };
}

/** Credentials for a user: their own linked avatar, or (root admin only) the server default avatar. */
function credsFor(user: AccountRecord): { first: string; last: string; password: string; source: 'linked' | 'admin-default' } | null {
  const rec = book()[user.id];
  if (rec) return { first: rec.first, last: rec.last, password: decrypt(rec), source: 'linked' };
  if (isRootAdminAccount(user) && process.env.EW_ADMIN_AVATAR_NAME && process.env.EW_ADMIN_AVATAR_PASSWORD) {
    const n = splitName(process.env.EW_ADMIN_AVATAR_NAME);
    return { ...n, password: String(process.env.EW_ADMIN_AVATAR_PASSWORD), source: 'admin-default' };
  }
  return null;
}

async function agent(path: string, init?: { method?: string; body?: any; timeoutMs?: number; raw?: boolean }) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), init?.timeoutMs ?? 20000);
  try {
    const r = await fetch(AGENT_URL() + path, {
      method: init?.method || (init?.body ? 'POST' : 'GET'),
      headers: { 'x-ew-token': AGENT_TOKEN(), 'content-type': 'application/json' },
      body: init?.body ? JSON.stringify(init.body) : undefined,
      signal: ctl.signal,
    });
    if (init?.raw) return r;
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || `Workspace service error ${r.status}`);
    return j;
  } finally { clearTimeout(t); }
}

const TOOL_GUIDE = `Tools (use exact names, args as JSON):
- say {text, channel?:number, shout?:bool} – speak in local chat (channel 0 = public)
- im {to: avatar name or UUID, text} – private message
- walk {direction:"forward"|"back"|"left"|"right", meters:number (default 4)}
- walk_to {target: object/avatar name} OR {x, y} region coordinates
- turn {degrees:number} or {direction:"left"|"right"|"around"}
- fly {on:bool, up?:meters}
- teleport {region, x?, y?, z?} ; teleport_home {}
- touch {target} ; sit {target? (omit = ground)} ; stand {}
- look_around {radius?:meters} – lists nearby objects (with #ids) and avatars
- rez {shape:"box"|"sphere"|"cylinder"|"torus"|"prism"|"tube", name?, size?:[x,y,z] meters, color?: name or #hex, distance?:meters}
- edit {target ("last" = the object you just rezzed, a name, or #id), name?, color?, scale?:[x,y,z], move_by?:[dx,dy,dz], position?:[x,y,z], description?}
- delete {target} – only objects you own
- upload_lsl {target? (object name/#id; omit to create a new box), script_name, description: what the script must do} – an LSL script is written for you and started inside the object`;

const SYSTEM = `You control a single avatar inside EurekaWorld, an OpenSim 3D learning world. You can ONLY act inside EurekaWorld using the tools below. You have no computer, browser or files.
${TOOL_GUIDE}
Reply ONLY with JSON: {"actions":[{"tool":"...","args":{...}}], "done":true|false, "reply":"short message for the user in their language"}.
- Plan the minimum actions that fulfil the request, in order. Multiple actions are fine.
- If you need to know what is around first (e.g. to find an object by name), use look_around with done:false and you will get the results.
- Set done:true when the request is complete (or impossible) and explain briefly in reply. Never invent object names: use names/#ids from look_around results.
- Keep chat messages natural. Write "reply" and any say text in the SAME language as the user request (English request -> English), unless told otherwise.`;

function parseJson(text: string): any {
  const t = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch {}
  const m = t.match(/\{[\s\S]*\}/); if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}

async function writeLsl(description: string): Promise<string> {
  const out = await callKeyedAiChain({
    purpose: 'code',
    timeoutMs: 25000,
    maxTokens: 3000,
    systemInstruction: loadLokiCodeSkill().slice(0, 24000) + '\n\nYou are writing ONE complete Second Life / OpenSim LSL script. Output only the raw LSL code, no markdown fences, no explanations.',
    messages: [{ role: 'user', content: 'Write an LSL script that: ' + description }],
  });
  return String(out?.text || '').replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '').trim();
}

function stateSummary(st: any): string {
  if (!st || st.status !== 'online') return `Avatar status: ${st?.status || 'unknown'}`;
  const objs = (st.objects || []).slice(0, 15).map((o: any) => `#${o.id} "${o.name}" ${o.dist}m`).join('; ');
  const avs = (st.avatars || []).slice(0, 10).map((a: any) => `${a.name} ${a.dist}m`).join('; ');
  const chat = (st.log || []).filter((l: any) => l.kind === 'chat' || l.kind === 'im').slice(-8).map((l: any) => l.text).join('\n');
  return `Avatar ${st.avatar} in region ${st.region} at (${st.position?.x},${st.position?.y},${st.position?.z}), heading ${st.heading}°.\nNearby avatars: ${avs || 'none'}\nNearby objects: ${objs || 'none'}\nRecent chat:\n${chat || '(none)'}`;
}

export function registerEurekaWorkspaceRoutes(app: express.Express, helpers: { getAuthUser: (req: express.Request) => AccountRecord | undefined | null }) {
  registerEurekaWindowsRoutes(app, helpers);
  const { getAuthUser } = helpers;
  const need = (req: express.Request, res: express.Response): AccountRecord | null => {
    const u = getAuthUser(req);
    if (!u) { res.status(401).json({ error: 'Sign in to use your EurekaWorld workspace.' }); return null; }
    if (!configured()) { res.status(503).json({ error: 'The EurekaWorld workspace is not configured on the server yet.' }); return null; }
    return u;
  };

  app.get('/api/eureka/status', (req, res) => {
    const u = getAuthUser(req);
    if (!u) return res.status(401).json({ error: 'Sign in first.' });
    const rec = book()[u.id];
    const c = configured() ? (() => { try { return credsFor(u); } catch { return null; } })() : null;
    res.json({ ok: true, configured: configured(), linked: !!c, avatarName: rec?.avatarName || (c ? `${c.first} ${c.last}` : ''), source: c?.source || null });
  });

  app.post('/api/eureka/link', async (req, res) => {
    const u = need(req, res); if (!u) return;
    const { username, password } = req.body || {};
    const { first, last } = splitName(String(username || ''));
    if (!first || !password) return res.status(400).json({ error: 'Enter your EurekaWorld username and password.' });
    try {
      const r = await agent(`/v1/sessions/${sidFor(u.id)}/start`, { body: { first, last, password: String(password) }, timeoutMs: 60000 });
      if (!r?.ok) return res.status(400).json({ error: 'EurekaWorld rejected that login: ' + (r?.state?.error || 'unknown error') });
      const e = encrypt(String(password));
      book()[u.id] = { first, last, ...e, avatarName: r.state?.avatar || `${first} ${last}`, updatedAt: Date.now() };
      persistStore({ immediate: true });
      res.json({ ok: true, avatarName: r.state?.avatar, state: r.state, ms: r.ms });
    } catch (err: any) { res.status(502).json({ error: err?.message || 'Could not reach EurekaWorld.' }); }
  });

  app.post('/api/eureka/unlink', async (req, res) => {
    const u = getAuthUser(req); if (!u) return res.status(401).json({ error: 'Sign in first.' });
    try { if (configured()) await agent(`/v1/sessions/${sidFor(u.id)}/stop`, { body: {} }); } catch {}
    delete book()[u.id]; persistStore({ immediate: true });
    res.json({ ok: true });
  });

  app.post('/api/eureka/start', async (req, res) => {
    const u = need(req, res); if (!u) return;
    let c; try { c = credsFor(u); } catch (e: any) { return res.status(500).json({ error: e?.message }); }
    if (!c) return res.status(409).json({ error: 'Link your EurekaWorld avatar first.', needLink: true });
    try {
      const r = await agent(`/v1/sessions/${sidFor(u.id)}/start`, { body: { first: c.first, last: c.last, password: c.password }, timeoutMs: 60000 });
      const st = r?.state || r;
      if (st?.status === 'error') return res.status(400).json({ error: 'EurekaWorld login failed: ' + st.error, state: st });
      res.json({ ok: true, state: st, ms: r?.ms });
    } catch (err: any) { res.status(502).json({ error: err?.message || 'Could not reach EurekaWorld.' }); }
  });

  app.post('/api/eureka/stop', async (req, res) => {
    const u = need(req, res); if (!u) return;
    try { await agent(`/v1/sessions/${sidFor(u.id)}/stop`, { body: {} }); } catch {}
    res.json({ ok: true });
  });

  app.get('/api/eureka/state', async (req, res) => {
    const u = need(req, res); if (!u) return;
    try { res.json(await agent(`/v1/sessions/${sidFor(u.id)}/state`, { timeoutMs: 8000 })); }
    catch (err: any) { res.status(502).json({ error: err?.message }); }
  });

  app.get('/api/eureka/preview.jpg', async (req, res) => {
    const u = need(req, res); if (!u) return;
    const w = Math.min(Math.max(Number(req.query.w) || 960, 320), 1600);
    try {
      const r: any = await agent(`/v1/sessions/${sidFor(u.id)}/preview.jpg?w=${w}`, { raw: true, timeoutMs: 8000 });
      const buf = Buffer.from(await r.arrayBuffer());
      res.setHeader('Content-Type', 'image/jpeg'); res.setHeader('Cache-Control', 'no-store');
      res.end(buf);
    } catch { res.status(502).end(); }
  });

  app.post('/api/eureka/act', async (req, res) => {
    const u = need(req, res); if (!u) return;
    const { tool, args } = req.body || {};
    try { res.json(await agent(`/v1/sessions/${sidFor(u.id)}/act`, { body: { tool, args: args || {} }, timeoutMs: 45000 })); }
    catch (err: any) { res.status(502).json({ error: err?.message }); }
  });

  /** Upload LSL code (e.g. from LokiCode) straight into an object in-world. */
  app.post('/api/eureka/upload-lsl', async (req, res) => {
    const u = need(req, res); if (!u) return;
    const { code, scriptName, target } = req.body || {};
    if (!code) return res.status(400).json({ error: 'No LSL code.' });
    try { res.json(await agent(`/v1/sessions/${sidFor(u.id)}/act`, { body: { tool: 'upload_lsl', args: { code, script_name: scriptName || 'LokiCode script', target: target || '' } }, timeoutMs: 60000 })); }
    catch (err: any) { res.status(502).json({ error: err?.message }); }
  });

  /** Natural-language prompt -> AI plans EurekaWorld tool calls -> executes them (max 4 rounds). */
  app.post('/api/eureka/prompt', async (req, res) => {
    const u = need(req, res); if (!u) return;
    const prompt = String(req.body?.prompt || '').trim().slice(0, 2000);
    if (!prompt) return res.status(400).json({ error: 'Tell your avatar what to do.' });
    const sid = sidFor(u.id);
    const t0 = Date.now();
    const steps: any[] = [];
    let reply = '';
    try {
      let st = await agent(`/v1/sessions/${sid}/state`, { timeoutMs: 8000 });
      if (st?.status !== 'online') {
        const c = credsFor(u);
        if (!c) return res.status(409).json({ error: 'Link your EurekaWorld avatar first.', needLink: true });
        const r = await agent(`/v1/sessions/${sid}/start`, { body: { first: c.first, last: c.last, password: c.password }, timeoutMs: 60000 });
        st = r?.state || st;
        if (st?.status !== 'online') return res.status(400).json({ error: 'The avatar could not log in: ' + (st?.error || 'unknown') });
      }
      const messages: any[] = [{ role: 'user', content: `${stateSummary(st)}\n\nUser request: ${prompt}` }];
      for (let round = 0; round < 4; round++) {
        const out = await callKeyedAiChain({ purpose: 'fast', json: true, timeoutMs: 12000, maxTokens: 1200, systemInstruction: SYSTEM, messages });
        const plan = parseJson(out?.text || '');
        if (!plan) { reply = reply || 'I could not plan that, please rephrase.'; break; }
        if (plan.reply) reply = String(plan.reply);
        const actions = Array.isArray(plan.actions) ? plan.actions.slice(0, 8) : [];
        const results: string[] = [];
        for (const a of actions) {
          const tool = String(a?.tool || ''); const args = { ...(a?.args || {}) };
          if (tool === 'upload_lsl' && !args.code) {
            args.code = await writeLsl(String(args.description || prompt));
          }
          let r: any;
          try { r = await agent(`/v1/sessions/${sid}/act`, { body: { tool, args }, timeoutMs: 60000 }); }
          catch (e: any) { r = { ok: false, result: e?.message || 'failed' }; }
          const shownArgs = { ...args }; if (shownArgs.code) shownArgs.code = `(${String(shownArgs.code).length} chars of LSL)`;
          steps.push({ tool, args: shownArgs, ok: !!r?.ok, result: String(r?.result || ''), ms: r?.ms });
          results.push(`${tool}: ${r?.ok ? 'OK' : 'FAILED'} – ${String(r?.result || '').slice(0, 1500)}`);
        }
        if (plan.done !== false || actions.length === 0) break;
        messages.push({ role: 'assistant', content: JSON.stringify(plan) });
        messages.push({ role: 'user', content: `Results:\n${results.join('\n')}\n\nContinue. Reply with JSON only.` });
      }
      res.json({ ok: true, reply, steps, ms: Date.now() - t0 });
    } catch (err: any) {
      res.status(502).json({ error: err?.message || 'Workspace error', steps });
    }
  });
}
