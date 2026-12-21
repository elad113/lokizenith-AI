/**
 * BUI-50 (2026-12-04): real Google plugins (Gmail, Calendar, Drive) + 5 keyless plugins.
 * - OAuth reuses the already-registered redirect URI `${origin}/auth/callback` (state carries `lzPlugin`),
 *   so no new redirect URI has to be added in Google Cloud.
 * - Refresh tokens are AES-256-GCM encrypted on the account record (pluginAuth). Never sent to the browser.
 * - Write actions (send, reply, forward, trash, calendar create/update/delete, drive create) never run directly:
 *   /api/plugins/run returns a signed, encrypted, expiring confirmation ticket the user must confirm in chat.
 */
import type express from 'express';
import crypto from 'crypto';
import { store, persistStore, recordAuditLog } from './store.ts';
import { callKeyedAiChain } from './aiKeyChain.ts';

export const GOOGLE_PLUGIN_IDS = ['gmail', 'calendar', 'drive'] as const;
export type GooglePluginId = (typeof GOOGLE_PLUGIN_IDS)[number];
export const isGooglePlugin = (id: string): id is GooglePluginId => (GOOGLE_PLUGIN_IDS as readonly string[]).includes(id);

/** Scopes requested per plugin. gmail.modify covers read + labels + drafts + send; drive.file = files the app creates. */
export const GOOGLE_PLUGIN_SCOPES: Record<GooglePluginId, string[]> = {
  gmail: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.modify'],
  calendar: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events'],
  drive: ['openid', 'email', 'https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/drive.file'],
};

// ---------- crypto helpers (separate derivation from API-key reveal) ----------
function secretKey(label: string): Buffer {
  const raw = String(process.env.LZ_PLUGIN_ENC_KEY || process.env.LZ_APIKEY_ENC_KEY || process.env.GOOGLE_CLIENT_SECRET || '').trim();
  return crypto.createHash('sha256').update(`lz-plugins:${label}:v1:` + raw, 'utf8').digest();
}
function seal(obj: unknown, label: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secretKey(label), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}
function unseal<T = any>(blob: string, label: string): T | null {
  try {
    const b = Buffer.from(String(blob || ''), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', secretKey(label), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')) as T;
  } catch {
    return null;
  }
}

// ---------- per-user connection storage ----------
type PluginAuthRec = { enc: string; email?: string; scopes?: string[]; connectedAt: number };
function authMap(uid: string): Record<string, PluginAuthRec> | null {
  const u: any = (store as any).users?.[uid];
  if (!u) return null;
  if (!u.pluginAuth || typeof u.pluginAuth !== 'object') u.pluginAuth = {};
  return u.pluginAuth;
}
export function pluginConnection(uid: string | undefined, id: string): { email?: string; connectedAt: number } | null {
  if (!uid) return null;
  const rec = authMap(uid)?.[id];
  return rec ? { email: rec.email, connectedAt: rec.connectedAt } : null;
}
export function disconnectPlugin(uid: string, id: string): void {
  const m = authMap(uid);
  if (m && m[id]) {
    delete m[id];
    tokenCache.delete(uid + ':' + id);
    persistStore({ immediate: true });
  }
}

const tokenCache = new Map<string, { token: string; exp: number }>();
async function accessToken(uid: string, id: GooglePluginId): Promise<string> {
  const ck = uid + ':' + id;
  const hit = tokenCache.get(ck);
  if (hit && hit.exp > Date.now() + 30_000) return hit.token;
  const rec = authMap(uid)?.[id];
  const sealed = rec ? unseal<{ refresh: string }>(rec.enc, 'token') : null;
  if (!sealed?.refresh) throw Object.assign(new Error('NOT_CONNECTED'), { code: 'NOT_CONNECTED' });
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: String(process.env.GOOGLE_CLIENT_ID || ''),
      client_secret: String(process.env.GOOGLE_CLIENT_SECRET || ''),
      refresh_token: sealed.refresh,
      grant_type: 'refresh_token',
    }).toString(),
    signal: AbortSignal.timeout(8000),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    if (j?.error === 'invalid_grant') disconnectPlugin(uid, id);
    throw Object.assign(new Error('NOT_CONNECTED'), { code: 'NOT_CONNECTED' });
  }
  tokenCache.set(ck, { token: j.access_token, exp: Date.now() + Number(j.expires_in || 3000) * 1000 });
  return j.access_token;
}
async function g(uid: string, id: GooglePluginId, url: string, init: RequestInit = {}): Promise<any> {
  const tok = await accessToken(uid, id);
  const r = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${tok}`, ...(init.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) },
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 204) return {};
  const ct = r.headers.get('content-type') || '';
  const body: any = ct.includes('json') ? await r.json().catch(() => ({})) : await r.text();
  if (!r.ok) {
    const msg = typeof body === 'object' ? body?.error?.message || JSON.stringify(body).slice(0, 200) : String(body).slice(0, 200);
    if (r.status === 401) tokenCache.delete(uid + ':' + id);
    const e: any = new Error(`Google ${r.status}: ${msg}`);
    e.status = r.status;
    if (/has not been used|is disabled|accessNotConfigured/i.test(msg)) e.code = 'API_DISABLED';
    if (r.status === 403 && /insufficient/i.test(msg)) e.code = 'NEEDS_RECONNECT';
    throw e;
  }
  return body;
}

// ---------- OAuth ----------
export function googlePluginAuthUrl(uid: string, id: GooglePluginId, origin: string): string {
  const redirectUri = `${origin.replace(/\/+$/, '')}/auth/callback`;
  const state = Buffer.from(JSON.stringify({ lzPlugin: seal({ uid, id, redirectUri, ts: Date.now() }, 'state') }), 'utf8').toString('base64url');
  const p = new URLSearchParams({
    client_id: String(process.env.GOOGLE_CLIENT_ID || ''),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_PLUGIN_SCOPES[id].join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

/** Called first thing in the shared /auth/callback handler. Returns true when it handled a plugin connection. */
export async function maybeHandlePluginOAuthCallback(req: express.Request, res: express.Response): Promise<boolean> {
  const stateRaw = String(req.query?.state || '').trim();
  if (!stateRaw) return false;
  let outer: any = null;
  try { outer = JSON.parse(Buffer.from(stateRaw, 'base64url').toString('utf8')); } catch { return false; }
  if (!outer || typeof outer.lzPlugin !== 'string') return false;
  const st = unseal<{ uid: string; id: GooglePluginId; redirectUri: string; ts: number }>(outer.lzPlugin, 'state');
  const page = (payload: Record<string, unknown>) => {
    const json = JSON.stringify(payload).replace(/</g, '\\u003c');
    const ok = payload.type === 'LZ_PLUGIN_AUTH_SUCCESS';
    res.setHeader('Cache-Control', 'no-store');
    res.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lokizenith</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#030806;color:#e8fff4;font:16px system-ui}div{text-align:center;padding:24px}b{font-size:1.3rem;color:${ok ? '#00ff9c' : '#ff8aa0'}}</style></head>
<body><div><b>${ok ? '✓ Connected' : 'Could not connect'}</b><p>${ok ? 'You can close this window.' : String(payload.error || '').replace(/[<>&]/g, '')}</p></div>
<script>(function(){var d=${json};try{if(window.opener){window.opener.postMessage(d,location.origin);setTimeout(function(){window.close()},600);return;}}catch(e){}setTimeout(function(){location.replace('/?plugin='+encodeURIComponent(d.pluginId||'')+'&connected='+(d.type==='LZ_PLUGIN_AUTH_SUCCESS'?'1':'0'))},900);})();</script></body></html>`);
    return true;
  };
  if (!st || !isGooglePlugin(st.id) || Date.now() - st.ts > 20 * 60_000) return page({ type: 'LZ_PLUGIN_AUTH_ERROR', error: 'This connection link expired. Please try again.' });
  const err = String(req.query?.error || '').trim();
  const code = String(req.query?.code || '').trim();
  if (err || !code) return page({ type: 'LZ_PLUGIN_AUTH_ERROR', pluginId: st.id, error: err === 'access_denied' ? 'Permission was not granted.' : err || 'Missing authorization code.' });
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: String(process.env.GOOGLE_CLIENT_ID || ''),
        client_secret: String(process.env.GOOGLE_CLIENT_SECRET || ''),
        redirect_uri: st.redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
      signal: AbortSignal.timeout(10000),
    });
    const tok: any = await r.json().catch(() => ({}));
    if (!r.ok || !tok.access_token) return page({ type: 'LZ_PLUGIN_AUTH_ERROR', pluginId: st.id, error: tok?.error_description || tok?.error || 'Google did not return a token.' });
    const granted = String(tok.scope || '').split(/\s+/).filter(Boolean);
    const need = GOOGLE_PLUGIN_SCOPES[st.id].filter((s) => s.startsWith('https://'));
    const missing = need.filter((s) => !granted.includes(s));
    if (missing.length && st.id === 'gmail') {
      return page({ type: 'LZ_PLUGIN_AUTH_ERROR', pluginId: st.id, error: 'Please tick every Gmail permission box on the Google screen and try again.' });
    }
    let email = '';
    try {
      const pr = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` }, signal: AbortSignal.timeout(6000) });
      email = String(((await pr.json()) as any)?.email || '');
    } catch {}
    const m = authMap(st.uid);
    if (!m) return page({ type: 'LZ_PLUGIN_AUTH_ERROR', pluginId: st.id, error: 'Your Lokizenith session ended. Sign in and try again.' });
    const prev = m[st.id] ? unseal<{ refresh: string }>(m[st.id].enc, 'token') : null;
    const refresh = tok.refresh_token || prev?.refresh;
    if (!refresh) return page({ type: 'LZ_PLUGIN_AUTH_ERROR', pluginId: st.id, error: 'Google did not allow offline access. Try again.' });
    m[st.id] = { enc: seal({ refresh }, 'token'), email, scopes: granted, connectedAt: Date.now() };
    tokenCache.set(st.uid + ':' + st.id, { token: tok.access_token, exp: Date.now() + Number(tok.expires_in || 3000) * 1000 });
    persistStore({ immediate: true });
    try {
      const u: any = (store as any).users?.[st.uid];
      recordAuditLog({ category: 'security', actor: u?.username || st.uid, action: 'plugin_connect', target: u?.username || st.uid, detail: `Connected ${st.id} (${email || 'google'})` } as any);
    } catch {}
    return page({ type: 'LZ_PLUGIN_AUTH_SUCCESS', pluginId: st.id, name: st.id, accountLabel: email });
  } catch (e: any) {
    return page({ type: 'LZ_PLUGIN_AUTH_ERROR', pluginId: st.id, error: e?.message || 'Connection failed.' });
  }
}

// ---------- action specs ----------
type Act = { name: string; description: string; params: string; write: boolean; confirm: boolean };
export const PLUGIN_ACTIONS: Record<string, Act[]> = {
  gmail: [
    { name: 'search', description: 'Search mail with Gmail query syntax', params: '{"q":"from:dan is:unread newer_than:7d","max":8}', write: false, confirm: false },
    { name: 'read', description: 'Read one email fully (use an id from earlier results)', params: '{"id":"<message id>"}', write: false, confirm: false },
    { name: 'summarize', description: 'Summarize inbox / unread / a search', params: '{"q":"is:unread in:inbox","max":12}', write: false, confirm: false },
    { name: 'send', description: 'Send a new email', params: '{"to":"a@b.com","cc":"","subject":"...","body":"..."}', write: true, confirm: true },
    { name: 'reply', description: 'Reply to an email (id from earlier results, or q to find it)', params: '{"id":"<message id>","q":"","body":"...","replyAll":false}', write: true, confirm: true },
    { name: 'forward', description: 'Forward an email', params: '{"id":"<message id>","q":"","to":"a@b.com","note":"..."}', write: true, confirm: true },
    { name: 'draft', description: 'Save a draft (not sent)', params: '{"to":"","subject":"...","body":"..."}', write: true, confirm: false },
    { name: 'labels', description: 'List labels', params: '{}', write: false, confirm: false },
    { name: 'label', description: 'Add/remove labels on emails (creates missing labels)', params: '{"ids":["<id>"],"q":"","add":["Work"],"remove":[]}', write: true, confirm: false },
    { name: 'archive', description: 'Archive emails', params: '{"ids":["<id>"],"q":""}', write: true, confirm: false },
    { name: 'mark_read', description: 'Mark emails read', params: '{"ids":["<id>"],"q":""}', write: true, confirm: false },
    { name: 'mark_unread', description: 'Mark emails unread', params: '{"ids":["<id>"],"q":""}', write: true, confirm: false },
    { name: 'star', description: 'Star emails', params: '{"ids":["<id>"],"q":""}', write: true, confirm: false },
    { name: 'trash', description: 'Move emails to trash', params: '{"ids":["<id>"],"q":""}', write: true, confirm: true },
  ],
  calendar: [
    { name: 'list', description: 'List upcoming events', params: '{"days":7,"q":""}', write: false, confirm: false },
    { name: 'free', description: 'Find free time on a day', params: '{"date":"YYYY-MM-DD","from":"08:00","to":"20:00","minutes":30}', write: false, confirm: false },
    { name: 'create', description: 'Create an event (ISO local times)', params: '{"summary":"...","start":"2026-12-05T10:00","end":"2026-12-05T11:00","location":"","description":"","attendees":[],"meet":false}', write: true, confirm: true },
    { name: 'update', description: 'Move/rename an event (id from earlier results, or q to find it)', params: '{"id":"","q":"","summary":"","start":"","end":"","location":""}', write: true, confirm: true },
    { name: 'delete', description: 'Delete an event', params: '{"id":"","q":""}', write: true, confirm: true },
  ],
  drive: [
    { name: 'search', description: 'Search files by name or content', params: '{"q":"budget 2026","max":10}', write: false, confirm: false },
    { name: 'recent', description: 'Recently modified files', params: '{"max":10}', write: false, confirm: false },
    { name: 'read', description: 'Read / summarize a file (id from earlier results, or q to find it)', params: '{"id":"","q":""}', write: false, confirm: false },
    { name: 'create_doc', description: 'Create a new Google Doc with text', params: '{"name":"...","content":"..."}', write: true, confirm: true },
  ],
  currency: [{ name: 'convert', description: 'Convert money', params: '{"amount":100,"from":"USD","to":["ILS","EUR"]}', write: false, confirm: false }],
  crypto: [{ name: 'price', description: 'Live crypto prices', params: '{"coins":["bitcoin","ethereum"],"vs":["usd","ils"]}', write: false, confirm: false }],
  dictionary: [{ name: 'define', description: 'Define an English word', params: '{"word":"serendipity"}', write: false, confirm: false }],
  technews: [{ name: 'top', description: 'Top tech stories, optionally about a topic', params: '{"q":"","max":8}', write: false, confirm: false }],
  recipes: [{ name: 'search', description: 'Find recipes by dish or ingredient', params: '{"q":"chicken curry","max":4}', write: false, confirm: false }],
};

// ---------- planner ----------
function parseJsonLoose(t: string): any {
  const s = String(t || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}
function fallbackPlan(plugin: string, text: string): { action: string; params: any } {
  const t = text.trim();
  const he = /[\u0590-\u05FF]/.test(t);
  switch (plugin) {
    case 'gmail': {
      const email = t.match(/[\w.+-]+@[\w-]+\.[\w.-]+/)?.[0];
      if (/\b(send|email|write)\b|שלח|תשלח|כתוב מייל/i.test(t) && email) return { action: 'send', params: { to: email, subject: '', body: t } };
      if (/unread|summar|inbox|סכם|לא נקרא/i.test(t)) return { action: 'summarize', params: { q: 'is:unread in:inbox', max: 12 } };
      return { action: 'search', params: { q: t.replace(/^(search|find|חפש)\s*/i, '').slice(0, 120) || 'in:inbox', max: 8 } };
    }
    case 'calendar': return { action: 'list', params: { days: /week|שבוע/i.test(t) ? 7 : /month|חודש/i.test(t) ? 30 : 3 } };
    case 'drive': return /recent|latest|אחרונ/i.test(t) ? { action: 'recent', params: { max: 10 } } : { action: 'search', params: { q: t.slice(0, 100), max: 10 } };
    case 'currency': {
      const amt = Number(t.match(/\d+(?:[.,]\d+)?/)?.[0]?.replace(',', '.') || 1);
      const codes = (t.toUpperCase().match(/\b[A-Z]{3}\b/g) || []).filter((c) => c.length === 3);
      const map: Record<string, string> = { 'שקל': 'ILS', 'שקלים': 'ILS', 'דולר': 'USD', 'יורו': 'EUR', '$': 'USD', '€': 'EUR', '₪': 'ILS', '£': 'GBP' };
      for (const k of Object.keys(map)) if (t.includes(k)) codes.push(map[k]);
      return { action: 'convert', params: { amount: amt, from: codes[0] || 'USD', to: codes.slice(1).length ? codes.slice(1) : [he ? 'ILS' : 'EUR'] } };
    }
    case 'crypto': return { action: 'price', params: { coins: (t.toLowerCase().match(/bitcoin|ethereum|solana|dogecoin|ripple|cardano|btc|eth|sol|doge|xrp|ada/g) || ['bitcoin', 'ethereum']), vs: ['usd', 'ils'] } };
    case 'dictionary': return { action: 'define', params: { word: (t.match(/[A-Za-z'-]{2,}/g) || ['hello']).pop() } };
    case 'technews': return { action: 'top', params: { q: t.replace(/news|tech|חדשות|טכנולוגיה/gi, '').trim().slice(0, 60), max: 8 } };
    case 'recipes': return { action: 'search', params: { q: t.replace(/recipe(s)?|מתכון|מתכונים/gi, '').trim().slice(0, 60) || 'chicken', max: 4 } };
  }
  return { action: PLUGIN_ACTIONS[plugin]?.[0]?.name || 'search', params: {} };
}
async function planAction(plugin: string, text: string, history: string, tz: string): Promise<{ action: string; params: any }> {
  const acts = PLUGIN_ACTIONS[plugin] || [];
  const now = new Date();
  const local = (() => { try { return now.toLocaleString('sv-SE', { timeZone: tz || 'UTC' }); } catch { return now.toISOString(); } })();
  const sys = `You turn a chat request into ONE ${plugin} action. Reply with JSON only: {"action":"<name>","params":{...}}.
Now (user's local time, ${tz || 'UTC'}): ${local}. Resolve relative dates ("tomorrow at 10") into ISO local times.
Actions:\n${acts.map((a) => `- ${a.name}: ${a.description}. params: ${a.params}`).join('\n')}
Rules: write the email/event text yourself in the user's language when they only describe it (proper greeting + sign-off, subject line). Use ids from the earlier results when the user refers to "it", "the first one", "that email". Use Gmail query syntax for q. Never invent email addresses: leave "to" empty if unknown.`;
  const out = await callKeyedAiChain({
    messages: [{ role: 'user', content: (history ? `Earlier results:\n${history.slice(-3500)}\n\n` : '') + `Request: ${text}` }],
    systemInstruction: sys,
    maxTokens: 700,
    temperature: 0.1,
    json: true,
    purpose: 'fast',
    timeoutMs: 9000,
    fastReserve: true,
  }).catch(() => null);
  const j = out?.ok ? parseJsonLoose(out.text) : null;
  if (j && typeof j.action === 'string' && acts.some((a) => a.name === j.action)) return { action: j.action, params: j.params && typeof j.params === 'object' ? j.params : {} };
  return fallbackPlan(plugin, text);
}
async function answerFromResult(text: string, plugin: string, action: string, result: any): Promise<string> {
  const data = JSON.stringify(result).slice(0, 9000);
  const out = await callKeyedAiChain({
    messages: [{ role: 'user', content: `User asked: ${text}\n\n${plugin}.${action} returned:\n${data}` }],
    systemInstruction: 'Answer the user from this live data, in the language they wrote in. Be concise and useful (short bullets are fine). Do not repeat raw ids. Never mention AI providers or model names. If nothing was found, say so and suggest a better search.',
    maxTokens: 700,
    temperature: 0.3,
    purpose: 'fast',
    timeoutMs: 9000,
    fastReserve: true,
  }).catch(() => null);
  return out?.ok ? out.text.trim() : '';
}

// ---------- Gmail ----------
const GM = 'https://gmail.googleapis.com/gmail/v1/users/me';
const hdr = (m: any, n: string) => String((m?.payload?.headers || []).find((h: any) => String(h.name).toLowerCase() === n.toLowerCase())?.value || '');
function b64urlDecode(s: string) { return Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); }
function bodyText(part: any): string {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) return b64urlDecode(part.body.data);
  if (Array.isArray(part.parts)) {
    for (const p of part.parts) { const t = bodyText(p); if (t && p.mimeType === 'text/plain') return t; }
    for (const p of part.parts) { const t = bodyText(p); if (t) return t; }
  }
  if (part.mimeType === 'text/html' && part.body?.data) return b64urlDecode(part.body.data).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n');
  return '';
}
const mailItem = (m: any) => ({
  id: m.id, threadId: m.threadId, from: hdr(m, 'From'), to: hdr(m, 'To'), subject: hdr(m, 'Subject') || '(no subject)', date: hdr(m, 'Date'),
  snippet: String(m.snippet || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'),
  unread: (m.labelIds || []).includes('UNREAD'), starred: (m.labelIds || []).includes('STARRED'),
  link: `https://mail.google.com/mail/u/0/#all/${m.threadId || m.id}`,
});
async function gmailSearch(uid: string, q: string, max = 8) {
  const lst = await g(uid, 'gmail', `${GM}/messages?maxResults=${Math.min(20, Math.max(1, max))}&q=${encodeURIComponent(q || 'in:inbox')}`);
  const ids: string[] = (lst.messages || []).map((m: any) => m.id);
  const full = await Promise.all(ids.map((id) => g(uid, 'gmail', `${GM}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`).catch(() => null)));
  return full.filter(Boolean).map(mailItem);
}
async function resolveIds(uid: string, p: any): Promise<string[]> {
  const ids = (Array.isArray(p.ids) ? p.ids : p.id ? [p.id] : []).map(String).filter((x: string) => /^[0-9a-f]{8,}$/i.test(x));
  if (ids.length) return ids.slice(0, 25);
  if (p.q) return (await gmailSearch(uid, String(p.q), Math.min(25, Number(p.max) || 10))).map((m) => m.id);
  return [];
}
function mime(opts: { to: string; cc?: string; subject: string; body: string; inReplyTo?: string; references?: string }): string {
  const enc = (v: string) => (/[^\x20-\x7e]/.test(v) ? `=?UTF-8?B?${Buffer.from(v, 'utf8').toString('base64')}?=` : v);
  const head = [
    `To: ${opts.to}`,
    opts.cc ? `Cc: ${opts.cc}` : '',
    `Subject: ${enc(opts.subject || '')}`,
    opts.inReplyTo ? `In-Reply-To: ${opts.inReplyTo}` : '',
    opts.references ? `References: ${opts.references}` : '',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ].filter(Boolean);
  const body = (Buffer.from(opts.body || '', 'utf8').toString('base64').match(/.{1,76}/g) || ['']).join('\r\n');
  return Buffer.from(head.join('\r\n') + '\r\n\r\n' + body, 'utf8').toString('base64url');
}
/** Exposed for tests. */
export const __test = { mime, fallbackPlan: (pl: string, t: string) => fallbackPlan(pl, t) };
const validEmails = (s: unknown) => {
  const parts = String(s || '').split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((x) => /^[^@\s<>"]+@[^@\s<>]+\.[^@\s<>]+$/.test((x.match(/<([^>]+)>/)?.[1] || x).trim()));
};

// ---------- Calendar ----------
const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary';
const evItem = (e: any) => ({
  id: e.id, summary: e.summary || '(no title)', start: e.start?.dateTime || e.start?.date, end: e.end?.dateTime || e.end?.date,
  allDay: !!e.start?.date, location: e.location || '', link: e.htmlLink, meet: e.hangoutLink || '', attendees: (e.attendees || []).map((a: any) => a.email).slice(0, 8),
});
async function calList(uid: string, days = 7, q = '', fromIso?: string, toIso?: string) {
  const tMin = fromIso || new Date().toISOString();
  const tMax = toIso || new Date(Date.now() + Math.min(90, Math.max(1, days)) * 86400_000).toISOString();
  const j = await g(uid, 'calendar', `${CAL}/events?singleEvents=true&orderBy=startTime&maxResults=25&timeMin=${encodeURIComponent(tMin)}&timeMax=${encodeURIComponent(tMax)}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  return (j.items || []).map(evItem);
}
function withTz(local: string, tz: string) {
  const s = String(local || '').trim();
  if (!s) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { date: s };
  return { dateTime: s.length === 16 ? s + ':00' : s, timeZone: tz || 'UTC' };
}

// ---------- Drive ----------
const DR = 'https://www.googleapis.com/drive/v3';
const fileItem = (f: any) => ({ id: f.id, name: f.name, mimeType: f.mimeType, modified: f.modifiedTime, link: f.webViewLink, icon: f.iconLink, owner: f.owners?.[0]?.displayName || '' });
const FIELDS = 'files(id,name,mimeType,modifiedTime,webViewLink,iconLink,owners(displayName))';

// ---------- run / execute ----------
export type PluginRunResult = {
  ok: boolean;
  plugin: string;
  action: string;
  kind?: 'emails' | 'email' | 'events' | 'files' | 'file' | 'labels' | 'done' | 'currency' | 'crypto' | 'dictionary' | 'news' | 'recipes' | 'slots';
  items?: any[];
  item?: any;
  answer?: string;
  confirm?: { ticket: string; title: string; fields: Array<{ k: string; label: string; v: string; multiline?: boolean; editable?: boolean }>; danger?: boolean };
  error?: string;
  code?: string;
};

async function runRead(uid: string, plugin: string, action: string, p: any, tz: string): Promise<Omit<PluginRunResult, 'ok' | 'plugin' | 'action'>> {
  if (plugin === 'gmail') {
    if (action === 'search' || action === 'summarize') return { kind: 'emails', items: await gmailSearch(uid, String(p.q || (action === 'summarize' ? 'is:unread in:inbox' : 'in:inbox')), Number(p.max) || (action === 'summarize' ? 12 : 8)) };
    if (action === 'read') {
      const ids = await resolveIds(uid, p);
      if (!ids[0]) return { kind: 'emails', items: [] };
      const m = await g(uid, 'gmail', `${GM}/messages/${ids[0]}?format=full`);
      return { kind: 'email', item: { ...mailItem(m), body: bodyText(m.payload).slice(0, 12000) } };
    }
    if (action === 'labels') {
      const j = await g(uid, 'gmail', `${GM}/labels`);
      return { kind: 'labels', items: (j.labels || []).filter((l: any) => l.type === 'user' || ['INBOX', 'STARRED', 'IMPORTANT', 'SENT', 'DRAFT', 'SPAM'].includes(l.id)).map((l: any) => ({ id: l.id, name: l.name, type: l.type })) };
    }
  }
  if (plugin === 'calendar') {
    if (action === 'list') return { kind: 'events', items: await calList(uid, Number(p.days) || 7, String(p.q || '')) };
    if (action === 'free') {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(p.date)) ? String(p.date) : new Date().toLocaleDateString('sv-SE', { timeZone: tz || 'UTC' });
      const from = String(p.from || '08:00'), to = String(p.to || '20:00');
      const mins = Math.max(15, Number(p.minutes) || 30);
      const day0 = new Date(`${date}T00:00:00Z`).getTime() - 14 * 3600_000;
      const evs = await calList(uid, 2, '', new Date(day0).toISOString(), new Date(day0 + 52 * 3600_000).toISOString());
      const toLocalMin = (iso: string) => { const d = new Date(iso); const s = d.toLocaleString('sv-SE', { timeZone: tz || 'UTC' }); return s.slice(0, 10) === date ? Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)) : s.slice(0, 10) < date ? 0 : 1440; };
      const busy = evs.filter((e: any) => !e.allDay).map((e: any) => [toLocalMin(e.start), toLocalMin(e.end)]).sort((a: number[], b: number[]) => a[0] - b[0]);
      const hm = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
      const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      let cur = hm(from); const end = hm(to); const slots: any[] = [];
      for (const [a, b] of busy) { if (a - cur >= mins && a > cur) slots.push({ start: fmt(cur), end: fmt(Math.min(a, end)) }); cur = Math.max(cur, b); if (cur >= end) break; }
      if (end - cur >= mins) slots.push({ start: fmt(cur), end: fmt(end) });
      return { kind: 'slots', item: { date, busy: evs.length }, items: slots };
    }
  }
  if (plugin === 'drive') {
    if (action === 'recent') {
      const j = await g(uid, 'drive', `${DR}/files?pageSize=${Math.min(20, Number(p.max) || 10)}&orderBy=modifiedTime desc&q=${encodeURIComponent('trashed=false')}&fields=${encodeURIComponent(FIELDS)}`);
      return { kind: 'files', items: (j.files || []).map(fileItem) };
    }
    const findFiles = async (q: string, max: number) => {
      const safe = q.replace(/['\\]/g, ' ').trim();
      const query = `trashed=false and (name contains '${safe}' or fullText contains '${safe}')`;
      const j = await g(uid, 'drive', `${DR}/files?pageSize=${Math.min(20, max)}&q=${encodeURIComponent(query)}&fields=${encodeURIComponent(FIELDS)}`);
      return (j.files || []).map(fileItem);
    };
    if (action === 'search') return { kind: 'files', items: await findFiles(String(p.q || ''), Number(p.max) || 10) };
    if (action === 'read') {
      let id = String(p.id || '');
      if (!/^[\w-]{10,}$/.test(id)) { const f = await findFiles(String(p.q || ''), 1); id = f[0]?.id || ''; }
      if (!id) return { kind: 'files', items: [] };
      const meta = await g(uid, 'drive', `${DR}/files/${id}?fields=id,name,mimeType,modifiedTime,webViewLink,iconLink,size`);
      let text = '';
      const mt = String(meta.mimeType || '');
      if (mt === 'application/vnd.google-apps.document' || mt === 'application/vnd.google-apps.presentation') text = await g(uid, 'drive', `${DR}/files/${id}/export?mimeType=text/plain`);
      else if (mt === 'application/vnd.google-apps.spreadsheet') text = await g(uid, 'drive', `${DR}/files/${id}/export?mimeType=text/csv`);
      else if (/^text\/|json|xml|csv|markdown/.test(mt) && Number(meta.size || 0) < 2_000_000) text = await g(uid, 'drive', `${DR}/files/${id}?alt=media`);
      else text = '(This file type can\'t be read as text. Open it in Drive.)';
      return { kind: 'file', item: { ...fileItem(meta), text: String(text || '').slice(0, 15000) } };
    }
  }
  if (plugin === 'currency') {
    const from = String(p.from || 'USD').toUpperCase().slice(0, 3);
    const to = (Array.isArray(p.to) ? p.to : [p.to || 'EUR']).map((x: any) => String(x).toUpperCase().slice(0, 3)).filter((x: string) => x !== from).slice(0, 6);
    const amount = Number(p.amount) > 0 ? Number(p.amount) : 1;
    const r = await fetch(`https://api.frankfurter.app/latest?amount=${amount}&from=${from}&to=${to.join(',')}`, { signal: AbortSignal.timeout(7000) });
    const j: any = await r.json();
    if (!r.ok) throw new Error(j?.message || 'Currency service unavailable');
    return { kind: 'currency', item: { amount, from, date: j.date }, items: Object.entries(j.rates || {}).map(([code, v]) => ({ code, value: v, rate: Number(v) / amount })) };
  }
  if (plugin === 'crypto') {
    const alias: Record<string, string> = { btc: 'bitcoin', eth: 'ethereum', sol: 'solana', doge: 'dogecoin', xrp: 'ripple', ada: 'cardano', bnb: 'binancecoin', ton: 'the-open-network' };
    const coins = [...new Set((Array.isArray(p.coins) ? p.coins : [p.coins || 'bitcoin']).map((c: any) => alias[String(c).toLowerCase()] || String(c).toLowerCase().trim().replace(/\s+/g, '-')))].slice(0, 8) as string[];
    const vs = (Array.isArray(p.vs) ? p.vs : ['usd']).map((v: any) => String(v).toLowerCase()).slice(0, 3);
    const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coins.join(','))}&vs_currencies=${encodeURIComponent(vs.join(','))}&include_24hr_change=true`, { signal: AbortSignal.timeout(7000), headers: { accept: 'application/json' } });
    const j: any = await r.json();
    if (!r.ok) throw new Error('Crypto prices unavailable right now');
    return { kind: 'crypto', item: { vs }, items: Object.entries(j).map(([id, v]: any) => ({ id, prices: v })) };
  }
  if (plugin === 'dictionary') {
    const word = String(p.word || '').trim().toLowerCase().slice(0, 40);
    const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, { signal: AbortSignal.timeout(7000) });
    const j: any = await r.json().catch(() => null);
    if (!r.ok || !Array.isArray(j)) return { kind: 'dictionary', item: { word, notFound: true }, items: [] };
    const e = j[0];
    return { kind: 'dictionary', item: { word: e.word, phonetic: e.phonetic || e.phonetics?.find((x: any) => x.text)?.text || '', audio: e.phonetics?.find((x: any) => x.audio)?.audio || '' },
      items: (e.meanings || []).slice(0, 4).map((m: any) => ({ pos: m.partOfSpeech, defs: (m.definitions || []).slice(0, 3).map((d: any) => ({ d: d.definition, ex: d.example || '' })), synonyms: (m.synonyms || []).slice(0, 6) })) };
  }
  if (plugin === 'technews') {
    const q = String(p.q || '').trim();
    const url = q ? `https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=${Math.min(15, Number(p.max) || 8)}&query=${encodeURIComponent(q)}&numericFilters=created_at_i>${Math.floor(Date.now() / 1000) - 30 * 86400}` : `https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=${Math.min(15, Number(p.max) || 8)}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
    const j: any = await r.json();
    return { kind: 'news', items: (j.hits || []).map((h: any) => ({ title: h.title, url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`, points: h.points, comments: h.num_comments, by: h.author, at: h.created_at, discuss: `https://news.ycombinator.com/item?id=${h.objectID}` })) };
  }
  if (plugin === 'recipes') {
    const q = String(p.q || 'chicken').trim();
    const r = await fetch(`https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(7000) });
    let meals: any[] = ((await r.json()) as any)?.meals || [];
    if (!meals.length) {
      const r2 = await fetch(`https://www.themealdb.com/api/json/v1/1/filter.php?i=${encodeURIComponent(q.split(/\s+/)[0])}`, { signal: AbortSignal.timeout(7000) });
      const ids = (((await r2.json()) as any)?.meals || []).slice(0, Math.min(4, Number(p.max) || 4)).map((m: any) => m.idMeal);
      meals = (await Promise.all(ids.map((id: string) => fetch(`https://www.themealdb.com/api/json/v1/1/lookup.php?i=${id}`, { signal: AbortSignal.timeout(7000) }).then((x) => x.json()).then((x: any) => x.meals?.[0]).catch(() => null)))).filter(Boolean);
    }
    return { kind: 'recipes', items: meals.slice(0, Math.min(6, Number(p.max) || 4)).map((m: any) => ({
      id: m.idMeal, name: m.strMeal, area: m.strArea, category: m.strCategory, img: m.strMealThumb, video: m.strYoutube || '', source: m.strSource || '',
      ingredients: Array.from({ length: 20 }, (_, i) => [m[`strMeasure${i + 1}`], m[`strIngredient${i + 1}`]]).filter(([, ing]) => ing && String(ing).trim()).map(([ms, ing]) => `${String(ms || '').trim()} ${String(ing).trim()}`.trim()),
      steps: String(m.strInstructions || '').split(/\r?\n+/).map((s) => s.trim()).filter((s) => s.length > 3).slice(0, 14),
    })) };
  }
  throw new Error(`Unknown action ${plugin}.${action}`);
}

/** Preview fields for a confirm card (user can edit the editable ones before confirming). */
async function buildConfirm(uid: string, plugin: string, action: string, p: any, tz: string): Promise<{ title: string; fields: any[]; danger?: boolean; params: any } | { error: string }> {
  if (plugin === 'gmail' && action === 'send') {
    return { title: 'Send email', params: p, fields: [
      { k: 'to', label: 'To', v: String(p.to || ''), editable: true }, { k: 'cc', label: 'Cc', v: String(p.cc || ''), editable: true },
      { k: 'subject', label: 'Subject', v: String(p.subject || ''), editable: true }, { k: 'body', label: 'Message', v: String(p.body || ''), multiline: true, editable: true }] };
  }
  if (plugin === 'gmail' && (action === 'reply' || action === 'forward')) {
    const ids = await resolveIds(uid, p);
    if (!ids[0]) return { error: 'I could not find that email. Search for it first, then ask again.' };
    const m = await g(uid, 'gmail', `${GM}/messages/${ids[0]}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=Reply-To&metadataHeaders=Cc&metadataHeaders=To`);
    const it = mailItem(m);
    const subj = it.subject.replace(/^(re|fwd?):\s*/i, '');
    if (action === 'reply') {
      const to = hdr(m, 'Reply-To') || it.from;
      return { title: 'Reply to email', params: { ...p, id: ids[0] }, fields: [
        { k: 'to', label: 'To', v: to, editable: true }, { k: 'cc', label: 'Cc', v: p.replyAll ? [hdr(m, 'Cc'), hdr(m, 'To')].filter(Boolean).join(', ') : '', editable: true },
        { k: 'subject', label: 'Subject', v: 'Re: ' + subj, editable: true }, { k: 'body', label: 'Message', v: String(p.body || ''), multiline: true, editable: true },
        { k: '_orig', label: 'Replying to', v: `${it.from} · ${it.subject}` }] };
    }
    return { title: 'Forward email', params: { ...p, id: ids[0] }, fields: [
      { k: 'to', label: 'To', v: String(p.to || ''), editable: true }, { k: 'subject', label: 'Subject', v: 'Fwd: ' + subj, editable: true },
      { k: 'body', label: 'Note', v: String(p.note || ''), multiline: true, editable: true }, { k: '_orig', label: 'Forwarding', v: `${it.from} · ${it.subject}` }] };
  }
  if (plugin === 'gmail' && action === 'trash') {
    const ids = await resolveIds(uid, p);
    if (!ids.length) return { error: 'No matching emails found.' };
    const list = await Promise.all(ids.slice(0, 10).map((id) => g(uid, 'gmail', `${GM}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`).then(mailItem).catch(() => null)));
    return { title: `Move ${ids.length} email(s) to trash`, danger: true, params: { ids }, fields: [{ k: '_list', label: 'Emails', v: list.filter(Boolean).map((x: any) => `• ${x.from} · ${x.subject}`).join('\n') }] };
  }
  if (plugin === 'calendar' && action === 'create') {
    return { title: 'Create event', params: p, fields: [
      { k: 'summary', label: 'Title', v: String(p.summary || ''), editable: true }, { k: 'start', label: 'Start', v: String(p.start || ''), editable: true },
      { k: 'end', label: 'End', v: String(p.end || ''), editable: true }, { k: 'location', label: 'Location', v: String(p.location || ''), editable: true },
      { k: 'attendees', label: 'Guests', v: (Array.isArray(p.attendees) ? p.attendees : []).join(', '), editable: true },
      { k: 'description', label: 'Notes', v: String(p.description || ''), multiline: true, editable: true }, { k: '_tz', label: 'Time zone', v: tz }] };
  }
  if (plugin === 'calendar' && (action === 'update' || action === 'delete')) {
    let id = String(p.id || '');
    let ev: any = null;
    if (id) ev = await g(uid, 'calendar', `${CAL}/events/${encodeURIComponent(id)}`).then(evItem).catch(() => null);
    if (!ev && p.q) { ev = (await calList(uid, 60, String(p.q)))[0]; id = ev?.id || ''; }
    if (!ev) return { error: 'I could not find that event.' };
    if (action === 'delete') return { title: 'Delete event', danger: true, params: { id }, fields: [{ k: '_ev', label: 'Event', v: `${ev.summary} · ${ev.start}` }] };
    return { title: 'Update event', params: { ...p, id }, fields: [
      { k: 'summary', label: 'Title', v: String(p.summary || ev.summary || ''), editable: true }, { k: 'start', label: 'Start', v: String(p.start || ''), editable: true },
      { k: 'end', label: 'End', v: String(p.end || ''), editable: true }, { k: 'location', label: 'Location', v: String(p.location || ''), editable: true },
      { k: '_ev', label: 'Current', v: `${ev.summary} · ${ev.start}` }] };
  }
  if (plugin === 'drive' && action === 'create_doc') {
    return { title: 'Create Google Doc', params: p, fields: [{ k: 'name', label: 'Name', v: String(p.name || 'Untitled'), editable: true }, { k: 'content', label: 'Content', v: String(p.content || ''), multiline: true, editable: true }] };
  }
  return { title: `${plugin} · ${action}`, params: p, fields: [] };
}

async function runWrite(uid: string, plugin: string, action: string, p: any, tz: string): Promise<{ summary: string; kind?: PluginRunResult['kind']; item?: any; items?: any[] }> {
  if (plugin === 'gmail') {
    if (action === 'send' || action === 'reply' || action === 'forward' || action === 'draft') {
      if (action !== 'draft' && (!p.to || !validEmails(p.to))) throw new Error('Please enter a valid "To" address.');
      if (p.cc && !validEmails(p.cc)) throw new Error('Please check the "Cc" addresses.');
      let threadId: string | undefined, inReplyTo: string | undefined, references: string | undefined, body = String(p.body || '');
      if ((action === 'reply' || action === 'forward') && p.id) {
        const m = await g(uid, 'gmail', `${GM}/messages/${encodeURIComponent(p.id)}?format=full`);
        if (action === 'reply') { threadId = m.threadId; inReplyTo = hdr(m, 'Message-ID'); references = [hdr(m, 'References'), inReplyTo].filter(Boolean).join(' '); }
        else body = `${body}\n\n---------- Forwarded message ----------\nFrom: ${hdr(m, 'From')}\nDate: ${hdr(m, 'Date')}\nSubject: ${hdr(m, 'Subject')}\nTo: ${hdr(m, 'To')}\n\n${bodyText(m.payload).slice(0, 50000)}`;
      }
      const raw = mime({ to: String(p.to || ''), cc: String(p.cc || ''), subject: String(p.subject || ''), body, inReplyTo, references });
      if (action === 'draft') {
        const d = await g(uid, 'gmail', `${GM}/drafts`, { method: 'POST', body: JSON.stringify({ message: { raw } }) });
        return { summary: 'Draft saved in Gmail.', kind: 'done', item: { link: `https://mail.google.com/mail/u/0/#drafts?compose=${d?.message?.id || ''}` } };
      }
      const sent = await g(uid, 'gmail', `${GM}/messages/send`, { method: 'POST', body: JSON.stringify(threadId ? { raw, threadId } : { raw }) });
      return { summary: action === 'reply' ? `Reply sent to ${p.to}.` : action === 'forward' ? `Forwarded to ${p.to}.` : `Email sent to ${p.to}.`, kind: 'done', item: { link: `https://mail.google.com/mail/u/0/#sent/${sent?.threadId || sent?.id || ''}` } };
    }
    const ids = await resolveIds(uid, p);
    if (!ids.length) return { summary: 'No matching emails found.' };
    if (action === 'trash') {
      await Promise.all(ids.map((id) => g(uid, 'gmail', `${GM}/messages/${id}/trash`, { method: 'POST' })));
      return { summary: `Moved ${ids.length} email(s) to trash.`, kind: 'done' };
    }
    let add: string[] = [], remove: string[] = [];
    if (action === 'archive') remove = ['INBOX'];
    else if (action === 'mark_read') remove = ['UNREAD'];
    else if (action === 'mark_unread') add = ['UNREAD'];
    else if (action === 'star') add = ['STARRED'];
    else if (action === 'label') {
      const labels = ((await g(uid, 'gmail', `${GM}/labels`)).labels || []) as any[];
      const idFor = async (name: string, create: boolean) => {
        const hit = labels.find((l) => l.name.toLowerCase() === name.toLowerCase() || l.id === name.toUpperCase());
        if (hit) return hit.id;
        if (!create) return null;
        const c = await g(uid, 'gmail', `${GM}/labels`, { method: 'POST', body: JSON.stringify({ name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }) });
        labels.push(c);
        return c.id;
      };
      for (const n of (Array.isArray(p.add) ? p.add : []).slice(0, 5)) { const id = await idFor(String(n), true); if (id) add.push(id); }
      for (const n of (Array.isArray(p.remove) ? p.remove : []).slice(0, 5)) { const id = await idFor(String(n), false); if (id) remove.push(id); }
    }
    await g(uid, 'gmail', `${GM}/messages/batchModify`, { method: 'POST', body: JSON.stringify({ ids, addLabelIds: add, removeLabelIds: remove }) });
    const verb: Record<string, string> = { archive: 'Archived', mark_read: 'Marked as read', mark_unread: 'Marked as unread', star: 'Starred', label: 'Updated labels on' };
    return { summary: `${verb[action] || 'Updated'} ${ids.length} email(s).`, kind: 'done' };
  }
  if (plugin === 'calendar') {
    if (action === 'create') {
      if (!p.summary || !p.start) throw new Error('An event needs a title and a start time.');
      const start = withTz(p.start, tz);
      let end = withTz(p.end, tz);
      if (!end && start && 'dateTime' in start) {
        const d = new Date(String(start.dateTime) + 'Z'); d.setUTCHours(d.getUTCHours() + 1);
        end = { dateTime: d.toISOString().slice(0, 19), timeZone: tz || 'UTC' };
      }
      if (!end && start && 'date' in start) end = start;
      const attendees = String(Array.isArray(p.attendees) ? p.attendees.join(',') : p.attendees || '').split(/[,;\s]+/).filter((x) => /@/.test(x)).slice(0, 20).map((email) => ({ email }));
      const body: any = { summary: p.summary, location: p.location || undefined, description: p.description || undefined, start, end, attendees: attendees.length ? attendees : undefined };
      if (p.meet) body.conferenceData = { createRequest: { requestId: crypto.randomBytes(8).toString('hex'), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
      const ev = await g(uid, 'calendar', `${CAL}/events?conferenceDataVersion=${p.meet ? 1 : 0}&sendUpdates=${attendees.length ? 'all' : 'none'}`, { method: 'POST', body: JSON.stringify(body) });
      return { summary: `Event "${ev.summary}" created.`, kind: 'events', items: [evItem(ev)] };
    }
    if (action === 'update') {
      const patch: any = {};
      if (p.summary) patch.summary = p.summary;
      if (p.location) patch.location = p.location;
      if (p.start) patch.start = withTz(p.start, tz);
      if (p.end) patch.end = withTz(p.end, tz);
      const ev = await g(uid, 'calendar', `${CAL}/events/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
      return { summary: `Event "${ev.summary}" updated.`, kind: 'events', items: [evItem(ev)] };
    }
    if (action === 'delete') {
      await g(uid, 'calendar', `${CAL}/events/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      return { summary: 'Event deleted.', kind: 'done' };
    }
  }
  if (plugin === 'drive' && action === 'create_doc') {
    const boundary = 'lz' + crypto.randomBytes(8).toString('hex');
    const meta = JSON.stringify({ name: String(p.name || 'Untitled'), mimeType: 'application/vnd.google-apps.document' });
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${String(p.content || '')}\r\n--${boundary}--`;
    const f = await g(uid, 'drive', `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,webViewLink,iconLink`, { method: 'POST', body, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` } });
    return { summary: `Created "${f.name}" in Google Drive.`, kind: 'files', items: [fileItem(f)] };
  }
  throw new Error(`Unknown action ${plugin}.${action}`);
}

const usedTickets = new Map<string, number>();
const EDITABLE: Record<string, string[]> = {
  'gmail.send': ['to', 'cc', 'subject', 'body'], 'gmail.reply': ['to', 'cc', 'subject', 'body'], 'gmail.forward': ['to', 'subject', 'body'],
  'calendar.create': ['summary', 'start', 'end', 'location', 'attendees', 'description'], 'calendar.update': ['summary', 'start', 'end', 'location'],
  'drive.create_doc': ['name', 'content'],
};

export async function runPluginRequest(uid: string | undefined, plugin: string, text: string, history: string, tz: string): Promise<PluginRunResult> {
  const base = { plugin, action: '' };
  if (!PLUGIN_ACTIONS[plugin]) return { ok: false, ...base, error: `Unknown plugin "${plugin}".` };
  if (isGooglePlugin(plugin)) {
    if (!uid) return { ok: false, ...base, code: 'AUTH_REQUIRED', error: 'Sign in to use this plugin.' };
    if (!pluginConnection(uid, plugin)) return { ok: false, ...base, code: 'NOT_CONNECTED', error: 'Connect this plugin first.' };
  }
  const plan = await planAction(plugin, text, history, tz);
  const spec = PLUGIN_ACTIONS[plugin].find((a) => a.name === plan.action)!;
  const out: PluginRunResult = { ok: true, plugin, action: plan.action };
  try {
    if (spec.write && spec.confirm) {
      const c = await buildConfirm(uid!, plugin, plan.action, plan.params, tz);
      if ('error' in c) return { ...out, ok: false, error: c.error };
      // Defaults shown on the card (e.g. reply "To" taken from the original email) become the ticket params.
      for (const f of c.fields) if (f.editable && !String(c.params?.[f.k] ?? '').trim() && f.v) c.params = { ...c.params, [f.k]: f.k === 'attendees' ? String(f.v).split(/[,;\s]+/).filter(Boolean) : f.v };
      const ticket = seal({ uid, plugin, action: plan.action, params: c.params, tz, exp: Date.now() + 30 * 60_000, n: crypto.randomBytes(6).toString('hex') }, 'ticket');
      return { ...out, confirm: { ticket, title: c.title, fields: c.fields, danger: c.danger } };
    }
    if (spec.write) {
      const w = await runWrite(uid!, plugin, plan.action, plan.params, tz);
      return { ...out, kind: w.kind || 'done', item: w.item, items: w.items, answer: w.summary };
    }
    const r = await runRead(uid || '', plugin, plan.action, plan.params, tz);
    // The card already says it all for these, so skip the extra AI pass (saves 1-4 s).
    const selfExplaining = ['currency', 'crypto', 'dictionary'].includes(plugin);
    const answer = selfExplaining ? '' : await answerFromResult(text, plugin, plan.action, r.item || r.items ? { item: r.item, items: r.items } : r);
    return { ...out, ...r, answer };
  } catch (e: any) {
    return { ...out, ok: false, code: e?.code, error: e?.code === 'NOT_CONNECTED' ? 'Connect this plugin first.' : e?.code === 'API_DISABLED' ? 'This Google service is not enabled for the app yet.' : e?.code === 'NEEDS_RECONNECT' ? 'Please reconnect the plugin to grant the new permissions.' : e?.message || 'The plugin failed.' };
  }
}

export async function executePluginTicket(uid: string | undefined, ticket: string, edits: Record<string, unknown> | undefined): Promise<PluginRunResult & { summary?: string }> {
  const t = unseal<{ uid: string; plugin: string; action: string; params: any; tz: string; exp: number; n: string }>(ticket, 'ticket');
  if (!t) return { ok: false, plugin: '', action: '', error: 'Confirmation ticket expired or not found.' };
  const base = { plugin: t.plugin, action: t.action };
  if (!uid || uid !== t.uid) return { ok: false, ...base, error: 'Ticket belongs to a different account.' };
  if (t.exp < Date.now()) return { ok: false, ...base, error: 'This confirmation expired. Ask again.' };
  if (usedTickets.has(t.n)) return { ok: false, ...base, error: 'This action was already done.' };
  const params = { ...t.params };
  for (const k of EDITABLE[`${t.plugin}.${t.action}`] || []) {
    if (edits && typeof edits[k] === 'string') params[k] = k === 'attendees' ? String(edits[k]).split(/[,;\s]+/).filter(Boolean) : String(edits[k]).slice(0, 50000);
  }
  usedTickets.set(t.n, Date.now());
  for (const [k, v] of usedTickets) if (Date.now() - v > 3600_000) usedTickets.delete(k);
  try {
    const w = await runWrite(uid, t.plugin, t.action, params, t.tz);
    try {
      const u: any = (store as any).users?.[uid];
      recordAuditLog({ category: 'security', actor: u?.username || uid, action: 'plugin_action', target: u?.username || uid, detail: `${t.plugin}.${t.action}` } as any);
    } catch {}
    return { ok: true, ...base, summary: w.summary, answer: w.summary, kind: w.kind, item: w.item, items: w.items };
  } catch (e: any) {
    usedTickets.delete(t.n);
    return { ok: false, ...base, error: e?.message || 'The action failed.' };
  }
}
