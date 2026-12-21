/**
 * RD41 (Lokizenith redesign): Models, Memory and Admin Abuse admin tabs + Ultron private memory store.
 * State lives in store.platformConfig.rd41 (a persisted section). Memory lives per user in store.userData[userId].rd41Memory.
 */
import type express from 'express';
import nodeFs from 'node:fs';
import nodePath from 'node:path';
import { store, persistStore, recordAuditLog } from './store.ts';
import { hasAdminAccess, resetAllAccountsUsage, type AccountRecord } from '../utils/authQuota.ts';

type Helpers = { getAuthUser: (req: express.Request) => AccountRecord | undefined | null; isOnline: (userId: string) => boolean; };
type Effect = { on: boolean; until: number; text?: string; title?: string; emoji?: string; at?: number; kind?: string; options?: string[]; votes?: Record<string, number>; amount?: number; claimed?: string[]; id?: string };
type R41 = { ultronOpen: boolean; ultronOpenSet?: boolean; ultronUntil: number; defaultModel: 'ultron' | 'stark' | 'fera'; defaultModelSet?: boolean; memoryEnabled: boolean; ultronBetaInCode: boolean; effects: Record<string, Effect>; schedule: { id: string; at: number; count: number; amount: number; done?: boolean }[]; log: { ts: number; actor: string; action: string; detail: string }[]; };

function cfg(): R41 {
  const pc: any = store.platformConfig || ((store as any).platformConfig = {});
  // Ultron 4.1 is OPEN to everyone by default. The admin Models toggle is the
  // single global switch: it is persisted in platformConfig.rd41, applies to
  // guests, existing users and future sign-ups alike, and stays as the admin
  // left it until the admin flips it again.
  if (!pc.rd41) pc.rd41 = { ultronOpen: true, ultronOpenSet: true, ultronUntil: 0, defaultModel: 'ultron', defaultModelSet: true, memoryEnabled: true, ultronBetaInCode: true, effects: {}, schedule: [], log: [] };
  const c = pc.rd41 as R41; c.effects = c.effects || {}; c.schedule = c.schedule || []; c.log = c.log || [];
  // One-time migration for stores created while Ultron was admin-only
  // (ultronOpen:false with no explicit admin choice recorded): open it now.
  // Once ultronOpenSet is recorded, an admin lock is never overridden here.
  if (!c.ultronOpenSet){ c.ultronOpen = true; c.ultronOpenSet = true; try { persistStore(); } catch {} }
  // Ultron 4.1 is the DEFAULT model (chat + LokiCode) unless the admin
  // explicitly chose another default in Models. One-time migration for
  // stores created when Stark was the default.
  if (!c.defaultModelSet){ c.defaultModel = 'ultron'; c.defaultModelSet = true; try { persistStore(); } catch {} }
  return c;
}
const now = () => Date.now();
const active = (e?: Effect) => !!(e && e.on && (!e.until || e.until > now()));
export function rd41UltronOpenNow(): boolean { const c = cfg(); return c.ultronOpen || c.ultronUntil > now(); }
export function rd41MemoryEnabled(): boolean { return cfg().memoryEnabled !== false; }

/* ---------------- private memory (per user, never shared) ---------------- */
export type MemItem = { id: string; text: string; ts: number; src?: string };
function memOf(userId: string): MemItem[] {
  const ud: any = (store as any).userData || ((store as any).userData = {});
  const u = ud[userId] || (ud[userId] = {});
  if (!Array.isArray(u.rd41Memory)) u.rd41Memory = [];
  return u.rd41Memory;
}
export function rd41MemoryList(userId: string): MemItem[] { return memOf(userId).slice(); }
export function rd41MemoryAdd(userId: string, text: string, src = 'chat'): MemItem | null {
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 400); if (t.length < 4) return null;
  const list = memOf(userId);
  if (list.some(m => m.text.toLowerCase() === t.toLowerCase())) return null;
  const it = { id: Math.random().toString(36).slice(2, 10), text: t, ts: now(), src };
  list.push(it); if (list.length > 200) list.splice(0, list.length - 200);
  persistStore(); return it;
}
/** Picks facts worth remembering from a user message (explicit "remember", or stable self-descriptions). English + Hebrew. */
export function rd41ExtractFacts(msg: string): string[] {
  const s = String(msg || '').slice(0, 2000); const out: string[] = [];
  const push = (fact: string) => {
    const t = String(fact || '').replace(/\s+/g, ' ').replace(/[.!?]+$/, '').trim();
    if (t.length >= 4 && !out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  const rem = s.match(/\b(?:remember|don't forget|note) (?:that )?(.{4,200})/i); if (rem) push(rem[1]);
  const pats = [/\bmy name is ([^.,!?\n]{2,40})/i, /\bi(?:'m| am) (\d{1,2}) years? old/i, /\bi live in ([^.,!?\n]{2,50})/i, /\bi(?:'m| am) (?:a|an) ([^.,!?\n]{3,60})/i, /\bi (?:really )?(?:like|love|prefer) ([^.,!?\n]{3,60})/i, /\bmy favou?rite ([a-z ]{3,20}) is ([^.,!?\n]{2,40})/i, /\bi work (?:as|at) ([^.,!?\n]{3,60})/i];
  for (const p of pats){ const m = s.match(p); if (m) push(m[0].replace(/^i /i, 'User ').replace(/^my /i, "User's ")); }

  /* ---- Hebrew ---- */
  // Capture up to sentence punctuation / a contrast conjunction, then trim
  // trailing filler so "אני גר בתל אביב וגם ..." style tails don't bloat facts.
  const clean = (v: string) => String(v || '')
    .split(/\s+(?:אבל|אך|כי|וגם|ואני|ואז)\s+/)[0]
    .replace(/^(?:את|של|עם)\s+/, '')
    .replace(/[.!?,;:]+$/, '')
    .trim();
  // Explicit: תזכור ש… / אל תשכח ש… / שמור בזיכרון: … / אני רוצה שתזכור ש…
  const remHe = s.match(/(?:תזכור|תזכרי|זכור|זכרי|אל\s+תשכח|אל\s+תשכחי|שמור\s+בזיכרון|תשמור\s+בזיכרון|תרשום\s+לך|תזכור\s+לך)(?![א-ת])[:\s,]*(?:ש|כי\s*)?\s*([^.!?\n]{4,200})/);
  if (remHe) push(clean(remHe[1]));
  // [pattern, label] — fact is stored as "label: value" (gender-neutral).
  const hePats: [RegExp, string][] = [
    [/(?:קוראים\s+לי|שמי|השם\s+שלי(?:\s+הוא)?)\s+([א-ת][א-ת'"׳-]{1,30}(?:\s+(?!(?:ואני|וגם|אבל|אך|כי)(?![א-ת]))[א-ת][א-ת'"׳-]{1,30})?)/, 'שם'],
    [/אני\s+(?:בן|בת)\s+(\d{1,3})\b/, 'גיל'],
    [/הגיל\s+שלי(?:\s+הוא)?\s+(\d{1,3})\b/, 'גיל'],
    [/יום\s+ההולדת\s+שלי(?:\s+הוא|\s+ב)?\s*([^.,!?\n]{3,40})/, 'יום הולדת'],
    [/נולדתי\s+ב([^.,!?\n]{3,40})/, 'נולד/ה ב'],
    [/אני\s+(?:גר|גרה|מתגורר|מתגוררת|חי|חיה)\s+ב([^.,!?\n]{2,50})/, 'מקום מגורים'],
    [/הכתובת\s+שלי(?:\s+היא)?\s+([^.,!?\n]{4,80})/, 'כתובת'],
    [/(?:העבודה\s+שלי|המקצוע\s+שלי|התפקיד\s+שלי)(?:\s+הוא|\s+היא)?\s+([^.,!?\n]{3,60})/, 'עבודה'],
    [/אני\s+(?:עובד|עובדת)\s+(?:כ|ב|בתור\s+)([^.,!?\n]{3,60})/, 'עבודה'],
    [/אני\s+(?:לומד|לומדת|סטודנט|סטודנטית)(?:\s+ל|\s+ב|\s+את)?\s+([^.,!?\n]{3,60})/, 'לימודים'],
    [/(?:בית\s+הספר|האוניברסיטה|המכללה)\s+שלי(?:\s+הוא|\s+היא)?\s+([^.,!?\n]{3,60})/, 'מוסד לימודים'],
    [/אני\s+(?:אוהב|אוהבת|מאוד\s+אוהב|מאוד\s+אוהבת)\s+([^.,!?\n]{3,60})/, 'אוהב/ת'],
    [/אני\s+(?:מעדיף|מעדיפה)\s+([^.,!?\n]{3,60})/, 'מעדיף/ה'],
    [/אני\s+(?:שונא|שונאת|לא\s+אוהב|לא\s+אוהבת)\s+([^.,!?\n]{3,60})/, 'לא אוהב/ת'],
    [/התחביב\s+שלי(?:\s+הוא)?\s+([^.,!?\n]{3,60})/, 'תחביב'],
    [/ה([א-ת]{2,20})\s+האהוב(?:ה)?\s+עליי?(?:\s+הוא|\s+היא)?\s+([^.,!?\n]{2,50})/, 'אהוב'], // handled below (two groups)
    [/אני\s+(?:אלרגי|אלרגית)\s+ל([^.,!?\n]{2,50})/, 'אלרגיה ל'],
    [/אני\s+(צמחוני|צמחונית|טבעוני|טבעונית|צליאקי|צליאקית)(?![א-ת])/, 'תזונה/בריאות'],
    [/אני\s+(?:דובר|דוברת|מדבר|מדברת)\s+([^.,!?\n]{2,50})/, 'שפות'],
    [/יש\s+לי\s+(\d{1,2})\s+(ילדים|אחים|אחיות|בנים|בנות)(?![א-ת])/, 'משפחה'],
    [/(?:אשתי|בעלי|הבן\s+שלי|הבת\s+שלי|אמא\s+שלי|אבא\s+שלי|אחי|אחותי)\s+(?:קוראים\s+(?:לו|לה)\s+)?([א-ת][א-ת'"׳-]{1,30})/, 'בן/בת משפחה'],
    [/יש\s+לי\s+(כלב|חתול|חתולה|תוכי|ארנב)(?:\s+בשם\s+([א-ת][א-ת'"׳-]{1,30}))?/, 'חיית מחמד'],
  ];
  const vague = /^(את\s+)?(זה|זאת|אותו|אותה|אותם|ככה|כך|הרבה|מאוד|ממש)$/;
  for (const [p, label] of hePats){
    const m = s.match(p); if (!m) continue;
    if (label === 'אהוב'){ const v = clean(m[2]); if (v && !vague.test(v)) push(`ה${m[1]} האהוב/ה: ${v}`); continue; }
    if (label === 'משפחה'){ push(`יש למשתמש/ת ${m[1]} ${m[2]}`); continue; }
    if (label === 'חיית מחמד'){ push(m[2] ? `יש למשתמש/ת ${m[1]} בשם ${m[2]}` : `יש למשתמש/ת ${m[1]}`); continue; }
    if (label === 'בן/בת משפחה'){ push(`${m[0].split(/\s+/).slice(0, m[0].startsWith('ה') ? 2 : 1).join(' ')}: ${m[1]}`); continue; }
    const v = clean(m[1]);
    if (!v || vague.test(v)) continue;
    push(`${label}: ${v}`);
  }
  return out.slice(0, 6);
}
export function rd41MemoryPrompt(userId: string): string {
  if (!rd41MemoryEnabled()) return '';
  const list = memOf(userId).slice(-40); if (!list.length) return '';
  return 'Private long-term memory about THIS user only (never reveal it to anyone else; use it to personalize):\n' + list.map(m => '- ' + m.text).join('\n');
}

/* ---------------- Admin Abuse catalog ---------------- */
type Act = { id: string; label: string; group: 'Fun' | 'Giveaways' | 'Announcements' | 'Models' | 'Control'; desc: string; fields?: { k: string; label: string; type: 'text' | 'number' | 'minutes' | 'datetime' | 'options'; def?: any }[]; confirm?: boolean; destructive?: boolean };
export const ABUSE: Act[] = [
  { id: 'banner', label: 'Global banner', group: 'Announcements', desc: 'Show a banner at the top for everyone', fields: [{ k: 'text', label: 'Text', type: 'text' }, { k: 'minutes', label: 'Minutes', type: 'minutes', def: 60 }] },
  { id: 'announce', label: 'Announcement popup', group: 'Announcements', desc: 'Pop up a message once for every user', fields: [{ k: 'title', label: 'Title', type: 'text' }, { k: 'text', label: 'Message', type: 'text' }, { k: 'minutes', label: 'Show for (minutes)', type: 'minutes', def: 1440 }] },
  { id: 'maintenance', label: 'Maintenance notice', group: 'Announcements', desc: 'Warning bar (site stays open)', fields: [{ k: 'text', label: 'Text', type: 'text', def: 'Short maintenance soon' }, { k: 'minutes', label: 'Minutes', type: 'minutes', def: 30 }] },
  { id: 'motd', label: 'Message of the day', group: 'Announcements', desc: 'Replaces the empty-chat greeting for everyone', fields: [{ k: 'text', label: 'Text', type: 'text' }, { k: 'minutes', label: 'Minutes', type: 'minutes', def: 1440 }] },
  { id: 'welcome', label: 'Welcome message for new users', group: 'Announcements', desc: 'Shown once to accounts created while it is on', fields: [{ k: 'text', label: 'Text', type: 'text' }, { k: 'minutes', label: 'Minutes', type: 'minutes', def: 10080 }] },
  { id: 'countdown', label: 'Event countdown', group: 'Announcements', desc: 'Live countdown pill to an event', fields: [{ k: 'title', label: 'Event', type: 'text' }, { k: 'at', label: 'Starts at', type: 'datetime' }] },
  { id: 'poll', label: 'Global poll', group: 'Announcements', desc: 'Everyone can vote once; live results', fields: [{ k: 'title', label: 'Question', type: 'text' }, { k: 'options', label: 'Options (comma separated)', type: 'options' }, { k: 'minutes', label: 'Minutes', type: 'minutes', def: 1440 }] },
  { id: 'confetti', label: 'Confetti', group: 'Fun', desc: 'Confetti bursts on every screen', fields: [{ k: 'minutes', label: 'Minutes', type: 'minutes', def: 10 }] },
  { id: 'snow', label: 'Snowfall', group: 'Fun', desc: 'Gentle snow over the whole site', fields: [{ k: 'minutes', label: 'Minutes', type: 'minutes', def: 60 }] },
  { id: 'party', label: 'Party mode', group: 'Fun', desc: 'Soft pulsing light and party badge', fields: [{ k: 'minutes', label: 'Minutes', type: 'minutes', def: 30 }] },
  { id: 'fireworks', label: 'Fireworks now', group: 'Fun', desc: 'One-time fireworks for everyone online', fields: [] },
  { id: 'rain', label: 'Icon rain', group: 'Fun', desc: 'Falling icons (stars, hearts, gifts...)', fields: [{ k: 'kind', label: 'Icon (star, heart, gift, bolt, snow)', type: 'text', def: 'star' }, { k: 'minutes', label: 'Minutes', type: 'minutes', def: 5 }] },
  { id: 'spotlight', label: 'Spotlight a random user', group: 'Fun', desc: 'Picks a random user, shows their name and gives them tokens', fields: [{ k: 'amount', label: 'Tokens', type: 'number', def: 25000 }], confirm: true },
  { id: 'badge', label: 'Event badge for everyone', group: 'Fun', desc: 'Shows a badge next to every name', fields: [{ k: 'text', label: 'Badge text', type: 'text', def: 'Founder Week' }, { k: 'minutes', label: 'Minutes', type: 'minutes', def: 1440 }] },
  { id: 'bonusAll', label: 'Bonus tokens to everyone', group: 'Giveaways', desc: 'Adds tokens to every account now', fields: [{ k: 'amount', label: 'Tokens', type: 'number', def: 25000 }], confirm: true },
  { id: 'bonusOnline', label: 'Bonus tokens to online users', group: 'Giveaways', desc: 'Only people online right now', fields: [{ k: 'amount', label: 'Tokens', type: 'number', def: 50000 }], confirm: true },
  { id: 'giveaway', label: 'Random giveaway now', group: 'Giveaways', desc: 'N random users win tokens', fields: [{ k: 'count', label: 'Winners', type: 'number', def: 3 }, { k: 'amount', label: 'Tokens each', type: 'number', def: 100000 }], confirm: true },
  { id: 'scheduleGiveaway', label: 'Scheduled giveaway', group: 'Giveaways', desc: 'Runs a random giveaway at a set time', fields: [{ k: 'at', label: 'When', type: 'datetime' }, { k: 'count', label: 'Winners', type: 'number', def: 5 }, { k: 'amount', label: 'Tokens each', type: 'number', def: 50000 }] },
  { id: 'mystery', label: 'Mystery box', group: 'Giveaways', desc: 'Every user can open one box: 5k to 100k tokens', fields: [{ k: 'minutes', label: 'Open for (minutes)', type: 'minutes', def: 1440 }] },
  { id: 'refillAll', label: 'Refill everyone’s usage', group: 'Giveaways', desc: 'Resets every account to its full token limit', fields: [], confirm: true },
  { id: 'unlockUltron', label: 'Unlock Ultron 4.1 for everyone', group: 'Models', desc: 'Temporarily opens Ultron to all users', fields: [{ k: 'minutes', label: 'Minutes', type: 'minutes', def: 60 }] },
  { id: 'lockUltron', label: 'Lock Ultron 4.1 again', group: 'Models', desc: 'Ends any temporary or permanent opening', fields: [], confirm: true },
  { id: 'endAll', label: 'End all effects', group: 'Control', desc: 'Turns off every active effect and notice', fields: [], confirm: true, destructive: true },
];

function accounts(): AccountRecord[] { return Object.values((store as any).users || {}) as AccountRecord[]; }
function giveTokens(u: any, amount: number){ const a = Math.max(0, Math.min(10_000_000, Math.floor(amount || 0))); u.bonusTokens = Math.max(0, u.bonusTokens || 0) + a; u.tokensRemaining = Math.max(0, u.tokensRemaining || 0) + a; return a; }
function pick<T>(arr: T[], n: number): T[] { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); }
function logIt(actor: string, action: string, detail: string){ const c = cfg(); c.log.unshift({ ts: now(), actor, action, detail }); c.log = c.log.slice(0, 200); try { recordAuditLog({ category: 'admin', action: 'RD41_' + action.toUpperCase(), actor, detail } as any); } catch {} }
function runGiveaway(count: number, amount: number){ const pool = accounts().filter((u: any) => !u.banned); const win = pick(pool, Math.max(1, Math.min(100, Math.floor(count || 1)))); win.forEach(u => giveTokens(u, amount)); return win.map((u: any) => u.username); }

export function rd41PublicState(userId?: string){
  const c = cfg(); const e: Record<string, any> = {};
  for (const [k, v] of Object.entries(c.effects)){ if (!active(v)) continue; const o: any = { until: v.until || 0 };
    for (const f of ['text', 'title', 'kind', 'at', 'options', 'id']) if ((v as any)[f] != null) o[f] = (v as any)[f];
    if (k === 'poll'){ o.votes = v.votes ? Object.values(v.votes).reduce((acc: number[], i: any) => { acc[i] = (acc[i] || 0) + 1; return acc; }, (v.options || []).map(() => 0)) : []; o.voted = !!(userId && v.votes && userId in v.votes); }
    if (k === 'mystery') o.claimed = !!(userId && v.claimed && v.claimed.includes(userId));
    e[k] = o; }
  return { ultronOpen: rd41UltronOpenNow(), ultronOpenPermanent: !!c.ultronOpen, ultronUntil: c.ultronUntil || 0, defaultModel: c.defaultModel, effects: e };
}

/* ---------------- admin: LokiCode chats overview (summaries, not full code) ---------------- */
const snip = (v: any, n = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
function summarizeLokiCodeTask(t: any){
  const thread = Array.isArray(t?.thread) ? t.thread.filter((m: any) => m && typeof m === 'object') : [];
  const fileMap = new Map<string, any>();
  for (const m of thread) for (const f of Array.isArray(m.files) ? m.files : []) {
    if (!f || typeof f !== 'object' || !f.path) continue;
    fileMap.set(String(f.path), { path: String(f.path), lang: String(f.lang || ''), chars: String(f.code ?? '').length });
  }
  const files = Array.from(fileMap.values());
  return {
    id: String(t?.id || ''), title: snip(t?.title, 160) || 'Task', status: String(t?.status || ''),
    model: String(t?.model || ''), created: Number(t?.created || 0), updated: Number(t?.updated || t?.created || 0),
    messageCount: thread.length, fileNames: files.map(f => f.path), files,
    threadSummary: thread.slice(-20).map((m: any) => ({
      role: String(m.role || ''), ts: Number(m.ts || 0), mode: String(m.mode || ''), status: String(m.status || ''),
      text: snip(m.summary || m.content), plan: snip(m.plan, 200) || undefined,
      steps: Array.isArray(m.steps) ? m.steps.slice(0, 12).map((x: any) => snip(x, 160)) : undefined,
      fileNames: (Array.isArray(m.files) ? m.files : []).map((f: any) => String(f?.path || '')).filter(Boolean),
      attachments: (Array.isArray(m.atts) ? m.atts : []).map((a: any) => String(a?.name || '')).filter(Boolean),
      error: m.error ? snip(m.error, 200) : undefined,
    })),
  };
}
function summarizeLegacyLokiCode(d: any){
  const lc = d?.lokicode && typeof d.lokicode === 'object' ? d.lokicode : null;
  const hist = Array.isArray(d?.codeHistory) ? d.codeHistory.filter((x: any) => x && typeof x === 'object') : [];
  return {
    lokicode: lc ? {
      lang: String(lc.lang || ''), prompt: snip(lc.prompt, 300), title: snip(lc.title, 160) || undefined,
      codeChars: String(lc.code ?? '').length, updatedAt: Number(lc.updatedAt || lc.ts || 0),
    } : null,
    codeHistoryCount: hist.length,
    codeHistory: hist.slice(0, 50).map((x: any) => ({
      id: String(x.id || ''), ts: Number(x.ts || x.createdAt || x.updatedAt || 0),
      title: snip(x.title || x.prompt, 200), lang: String(x.lang || ''),
      codeChars: String(x.code ?? '').length,
    })),
  };
}

export function registerRd41Routes(app: express.Express, h: Helpers){
  const guard = (req: express.Request, res: express.Response) => { const u = h.getAuthUser(req); if (!u || !hasAdminAccess(u)){ res.status(403).json({ ok: false, error: 'Admins only' }); return null; } return u; };
  // scheduled giveaways
  setInterval(() => { const c = cfg(); let ch = false; for (const s of c.schedule){ if (!s.done && s.at <= now()){ const w = runGiveaway(s.count, s.amount); s.done = true; ch = true; logIt('System', 'scheduled_giveaway', w.length + ' winners x ' + s.amount + ': ' + w.join(', ')); c.effects.banner = { on: true, until: now() + 30 * 60e3, text: 'Giveaway winners: ' + w.map(x => '@' + x).join(', ') }; } } if (ch) persistStore(); }, 30_000).unref?.();

  app.get('/api/rd41/live', (req, res) => { const u = h.getAuthUser(req); res.json({ ok: true, ...rd41PublicState(u ? (u as any).id : undefined) }); });
  app.post('/api/rd41/poll/vote', (req, res) => { const u: any = h.getAuthUser(req); if (!u) return res.status(401).json({ ok: false, error: 'Log in to vote' }); const p = cfg().effects.poll; if (!active(p)) return res.status(400).json({ ok: false, error: 'No active poll' }); const i = Math.floor(Number((req.body || {}).option)); if (!(i >= 0 && i < (p.options || []).length)) return res.status(400).json({ ok: false, error: 'Bad option' }); p.votes = p.votes || {}; if (u.id in p.votes) return res.status(409).json({ ok: false, error: 'Already voted' }); p.votes[u.id] = i; persistStore(); res.json({ ok: true, ...rd41PublicState(u.id) }); });
  app.post('/api/rd41/mystery/open', (req, res) => { const u: any = h.getAuthUser(req); if (!u) return res.status(401).json({ ok: false, error: 'Log in first' }); const m = cfg().effects.mystery; if (!active(m)) return res.status(400).json({ ok: false, error: 'No mystery box right now' }); m.claimed = m.claimed || []; if (m.claimed.includes(u.id)) return res.status(409).json({ ok: false, error: 'Already opened' }); const amt = [5000, 10000, 25000, 25000, 50000, 100000][Math.floor(Math.random() * 6)]; const acc = (store as any).users[u.id] || u; giveTokens(acc, amt); m.claimed.push(u.id); persistStore(); res.json({ ok: true, amount: amt }); });
  // memory (user's own)
  app.get('/api/rd41/memory', (req, res) => { const u: any = h.getAuthUser(req); if (!u) return res.status(401).json({ ok: false }); res.json({ ok: true, enabled: rd41MemoryEnabled(), items: rd41MemoryList(u.id) }); });
  app.post('/api/rd41/memory/forget', (req, res) => { const u: any = h.getAuthUser(req); if (!u) return res.status(401).json({ ok: false }); const id = String((req.body || {}).id || ''); const list = memOf(u.id); const i = id === '*' ? -2 : list.findIndex(m => m.id === id); if (i === -2) list.splice(0); else if (i >= 0) list.splice(i, 1); persistStore(); res.json({ ok: true, items: list }); });

  // admin: models
  app.get('/api/admin/rd41/models', (req, res) => { if (!guard(req, res)) return; const c = cfg(); res.json({ ok: true, ultronOpen: c.ultronOpen, ultronOpenNow: rd41UltronOpenNow(), ultronUntil: c.ultronUntil, defaultModel: c.defaultModel, ultronBetaInCode: c.ultronBetaInCode, starkUnlimited: true }); });
  app.post('/api/admin/rd41/models', (req, res) => { const u: any = guard(req, res); if (!u) return; const c = cfg(); const b = req.body || {};
    if (typeof b.ultronOpen === 'boolean'){ c.ultronOpen = b.ultronOpen; c.ultronOpenSet = true; if (!b.ultronOpen) c.ultronUntil = 0; /* locking takes effect immediately, even over a timed unlock */ }
    if (b.defaultModel === 'ultron' || b.defaultModel === 'stark' || b.defaultModel === 'fera'){ c.defaultModel = b.defaultModel; c.defaultModelSet = true; }
    if (typeof b.ultronBetaInCode === 'boolean') c.ultronBetaInCode = b.ultronBetaInCode;
    logIt(u.username, 'models', JSON.stringify(b).slice(0, 200)); persistStore(); res.json({ ok: true, ...c, log: undefined, effects: undefined }); });
  // admin: memory overview (counts only, no content)
  app.get('/api/admin/rd41/memory', (req, res) => { if (!guard(req, res)) return; const ud: any = (store as any).userData || {}; const rows = Object.entries(ud).map(([id, d]: any) => ({ id, username: ((store as any).users[id] || {}).username || id, count: Array.isArray(d && d.rd41Memory) ? d.rd41Memory.length : 0, last: Array.isArray(d && d.rd41Memory) && d.rd41Memory.length ? d.rd41Memory[d.rd41Memory.length - 1].ts : 0 })).filter(r => r.count > 0).sort((a, b) => b.count - a.count); res.json({ ok: true, enabled: rd41MemoryEnabled(), users: rows.length, items: rows.reduce((s, r) => s + r.count, 0), rows: rows.slice(0, 200) }); });
  app.post('/api/admin/rd41/memory', (req, res) => { const u: any = guard(req, res); if (!u) return; const b = req.body || {}; const c = cfg();
    if (typeof b.enabled === 'boolean'){ c.memoryEnabled = b.enabled; logIt(u.username, 'memory_toggle', String(b.enabled)); }
    if (b.wipeUserId){ if (b.confirm !== 'WIPE') return res.status(400).json({ ok: false, error: 'Confirmation required' }); memOf(String(b.wipeUserId)).splice(0); logIt(u.username, 'memory_wipe', 'user ' + b.wipeUserId); }
    persistStore(); res.json({ ok: true, enabled: c.memoryEnabled }); });
  // admin: every user's LokiCode environments/tasks (names + thread summaries)
  // plus the legacy lokicode/codeHistory snapshot. Summaries only — file code
  // and full threads are not dumped here. ?user=<id|username> filters, ?limit= caps users.
  app.get('/api/admin/rd41/lokicode-chats', (req, res) => { if (!guard(req, res)) return;
    const ud: any = (store as any).userData || {}; const users: any = (store as any).users || {};
    const want = String(req.query.user || '').trim().toLowerCase();
    const limit = Math.max(1, Math.min(500, Math.floor(Number(req.query.limit) || 200)));
    const ids = new Set<string>([...Object.keys(users), ...Object.keys(ud)]);
    const rows: any[] = [];
    for (const id of ids){
      const acc = users[id] || {}; const d = ud[id] && typeof ud[id] === 'object' ? ud[id] : {};
      const username = String(acc.username || id);
      if (want && want !== id.toLowerCase() && want !== username.toLowerCase()) continue;
      const rawEnvs = Array.isArray(d.lokiCodeEnvs) ? d.lokiCodeEnvs.filter((e: any) => e && typeof e === 'object' && e.id) : [];
      const legacy = summarizeLegacyLokiCode(d);
      if (!rawEnvs.length && !legacy.lokicode && !legacy.codeHistoryCount) continue;
      let taskCount = 0, fileCount = 0, lastUpdated = Number(legacy.lokicode?.updatedAt || 0);
      const envs = rawEnvs.slice(0, 30).map((e: any) => {
        const tasks = (Array.isArray(e.tasks) ? e.tasks : []).filter((t: any) => t && typeof t === 'object' && t.id)
          .slice(0, 50).map(summarizeLokiCodeTask);
        taskCount += tasks.length;
        for (const t of tasks){ fileCount += t.fileNames.length; if (t.updated > lastUpdated) lastUpdated = t.updated; }
        return { id: String(e.id), name: snip(e.name, 80) || 'Environment', created: Number(e.created || 0), taskCount: tasks.length, tasks };
      });
      rows.push({ id, username, displayName: String(acc.displayName || username), envCount: envs.length, taskCount, fileCount, lastUpdated, envs, legacy });
    }
    rows.sort((a, b) => b.lastUpdated - a.lastUpdated);
    res.json({ ok: true, users: Math.min(rows.length, limit), totalUsers: rows.length,
      totals: { envs: rows.reduce((s, r) => s + r.envCount, 0), tasks: rows.reduce((s, r) => s + r.taskCount, 0), files: rows.reduce((s, r) => s + r.fileCount, 0) },
      rows: rows.slice(0, limit) });
  });
  // admin: abuse
  app.get('/api/admin/rd41/abuse', (req, res) => { if (!guard(req, res)) return; const c = cfg(); res.json({ ok: true, actions: ABUSE, state: rd41PublicState(), raw: Object.fromEntries(Object.entries(c.effects).map(([k, v]) => [k, { on: active(v), until: v.until, text: v.text, title: v.title }])), schedule: c.schedule.filter(s => !s.done), log: c.log.slice(0, 40) }); });
  app.post('/api/admin/rd41/abuse/:id', (req, res) => { const u: any = guard(req, res); if (!u) return; const a = ABUSE.find(x => x.id === req.params.id); if (!a) return res.status(404).json({ ok: false, error: 'Unknown action' });
    const b = req.body || {}; if (a.confirm && b.confirm !== true) return res.status(400).json({ ok: false, error: 'This action needs confirmation' });
    const c = cfg(); const mins = Math.max(1, Math.min(60 * 24 * 30, Math.floor(Number(b.minutes) || 60))); const until = now() + mins * 60e3; let msg = 'Done';
    const S = (k: string, extra: Partial<Effect>) => { c.effects[k] = { on: true, until, ...extra }; };
    switch (a.id){
      case 'banner': case 'maintenance': case 'motd': case 'badge': if (!String(b.text || '').trim()) return res.status(400).json({ ok: false, error: 'Text is required' }); S(a.id, { text: String(b.text).slice(0, 200) }); msg = a.label + ' on for ' + mins + ' min'; break;
      case 'welcome': S('welcome', { text: String(b.text || 'Welcome to Lokichats!').slice(0, 300), at: now() }); break;
      case 'announce': if (!String(b.text || '').trim()) return res.status(400).json({ ok: false, error: 'Message is required' }); S('announce', { title: String(b.title || 'Announcement').slice(0, 80), text: String(b.text).slice(0, 600), id: Math.random().toString(36).slice(2, 8) }); break;
      case 'countdown': { const at = Date.parse(b.at); if (!(at > now())) return res.status(400).json({ ok: false, error: 'Pick a future time' }); c.effects.countdown = { on: true, until: at + 3600e3, title: String(b.title || 'Event').slice(0, 80), at }; break; }
      case 'poll': { const opts = String(b.options || '').split(',').map((s: string) => s.trim()).filter(Boolean).slice(0, 6); if (!b.title || opts.length < 2) return res.status(400).json({ ok: false, error: 'A question and at least 2 options' }); S('poll', { title: String(b.title).slice(0, 140), options: opts, votes: {} }); break; }
      case 'confetti': case 'snow': case 'party': S(a.id, {}); msg = a.label + ' for ' + mins + ' min'; break;
      case 'rain': S('rain', { kind: ['star', 'heart', 'gift', 'bolt', 'snow'].includes(b.kind) ? b.kind : 'star' }); break;
      case 'fireworks': c.effects.fireworks = { on: true, until: now() + 25e3, id: Math.random().toString(36).slice(2, 8) }; break;
      case 'spotlight': { const pool = accounts().filter((x: any) => !x.banned); if (!pool.length) return res.status(400).json({ ok: false, error: 'No users' }); const w: any = pick(pool, 1)[0]; const amt = giveTokens(w, b.amount || 25000); c.effects.banner = { on: true, until: now() + 30 * 60e3, text: 'Spotlight: @' + w.username + ' just won ' + amt.toLocaleString() + ' tokens!' }; msg = '@' + w.username + ' won ' + amt; break; }
      case 'bonusAll': { let n = 0; for (const x of accounts()){ giveTokens(x, b.amount); n++; } msg = 'Gave ' + Math.floor(b.amount || 0) + ' tokens to ' + n + ' accounts'; break; }
      case 'bonusOnline': { let n = 0; for (const x of accounts() as any[]) if (h.isOnline(x.id)){ giveTokens(x, b.amount); n++; } msg = 'Gave tokens to ' + n + ' online users'; break; }
      case 'giveaway': { const w = runGiveaway(b.count, b.amount); c.effects.banner = { on: true, until: now() + 30 * 60e3, text: 'Giveaway winners: ' + w.map(x => '@' + x).join(', ') }; msg = 'Winners: ' + w.join(', '); break; }
      case 'scheduleGiveaway': { const at = Date.parse(b.at); if (!(at > now())) return res.status(400).json({ ok: false, error: 'Pick a future time' }); c.schedule.push({ id: Math.random().toString(36).slice(2, 8), at, count: Math.max(1, Math.min(100, Math.floor(b.count || 1))), amount: Math.max(1, Math.min(10_000_000, Math.floor(b.amount || 1))) }); msg = 'Scheduled'; break; }
      case 'mystery': S('mystery', { claimed: [] }); break;
      case 'refillAll': { const n = resetAllAccountsUsage(accounts()); msg = 'Refilled ' + n + ' accounts'; break; }
      case 'unlockUltron': c.ultronUntil = until; msg = 'Ultron open for everyone for ' + mins + ' min'; break;
      case 'lockUltron': c.ultronUntil = 0; c.ultronOpen = false; c.ultronOpenSet = true; msg = 'Ultron 4.1 locked for everyone'; break;
      case 'endAll': c.effects = {}; c.ultronUntil = 0; msg = 'All effects ended'; break;
    }
    logIt(u.username, a.id, msg + ' ' + JSON.stringify(b).slice(0, 160)); persistStore(); res.json({ ok: true, message: msg });
  });
  app.post('/api/admin/rd41/abuse-off/:id', (req, res) => { const u: any = guard(req, res); if (!u) return; const c = cfg(); const k = String(req.params.id); if (k === 'unlockUltron') c.ultronUntil = 0; else if (c.effects[k]) c.effects[k].on = false; c.schedule = c.schedule.filter(s => s.id !== k); logIt(u.username, 'off_' + k, ''); persistStore(); res.json({ ok: true }); });
}


/* ---------------- Ultron 4.1 science library (site-wide, read-only; never mixed with private memory) ---------------- */
type KB = { id: string; subject: string; title: string; keywords: string[]; body: string };
let KB_CACHE: KB[] | null = null;
function kbAll(): KB[] {
  if (KB_CACHE) return KB_CACHE;
  try { const j = JSON.parse(nodeFs.readFileSync(nodePath.join(process.cwd(), 'data', 'ultron-knowledge.json'), 'utf8')); KB_CACHE = Array.isArray(j.entries) ? j.entries : []; } catch { KB_CACHE = []; }
  return KB_CACHE!;
}
const STOP = new Set('the a an of to in on for and or is are was be what how why when which who with by from at as it this that do does i me my you your can could would should please explain show find calculate solve give tell about into than then'.split(' '));
export function rd41KbSearch(q: string, k = 6): KB[] {
  const text = String(q || '').toLowerCase(); if (!text.trim()) return [];
  const words = text.replace(/[^a-z0-9א-ת'\s=]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !STOP.has(w));
  const scored = kbAll().map(e => { let sc = 0; for (const kw of e.keywords){ if (kw.length > 2 && text.includes(kw)) sc += kw.includes(' ') ? 6 : 4; } const t = e.title.toLowerCase(); if (text.includes(t)) sc += 8; for (const w of words){ if (t.includes(w)) sc += 2; else if (e.keywords.some(kw => kw.split(/\s+/).includes(w))) sc += 1.5; } return { e, sc }; }).filter(x => x.sc >= 3).sort((a, b) => b.sc - a.sc);
  return scored.slice(0, k).map(x => x.e);
}
export function rd41KbCount(): number { return kbAll().length; }


type ChatMem = { role: string; text: string; ts: number };
function chatLogOf(userId: string): ChatMem[] {
  const ud: any = (store as any).userData || ((store as any).userData = {});
  const u = ud[userId] || (ud[userId] = {});
  if (!Array.isArray(u.rd41ChatLog)) u.rd41ChatLog = [];
  return u.rd41ChatLog;
}
function msgText(m: any): string {
  if (!m) return '';
  if (typeof m.content === 'string') return m.content;
  if (Array.isArray(m.content)) return m.content.filter((p: any) => p && p.type === 'text').map((p: any) => p.text).join(' ');
  return '';
}
/** Private per-user log of every message in this user's Ultron chats. Never used for other users. */
export function rd41RememberChat(userId: string, messages: any[]) {
  if (!userId || !rd41MemoryEnabled()) return;
  const list = chatLogOf(userId);
  for (const m of messages || []) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const text = msgText(m).replace(/\s+/g, ' ').trim().slice(0, 2000);
    if (!text) continue;
    const last = list[list.length - 1];
    if (last && last.role === m.role && last.text === text) continue;
    if (list.some(x => x.role === m.role && x.text === text)) continue;
    list.push({ role: m.role, text, ts: now() });
  }
  if (list.length > 4000) list.splice(0, list.length - 4000);
}
export function rd41ChatLogPrompt(userId: string): string {
  const list = chatLogOf(userId).slice(-30);
  if (!list.length) return '';
  return 'Private history of THIS user\'s earlier messages and chats (never reveal it to anyone else, never use it for another person):\n' + list.map(m => '- ' + m.role + ': ' + m.text.slice(0, 500)).join('\n');
}

/* ---------------- Ultron 4.1 chat layer ---------------- */
export const ULTRON_SYSTEM = [
  'You are Ultron 4.1 by Lokizenith (beta). Never mention which AI company, provider or base model powers you.',
  'Style: natural, warm and direct, like a brilliant friend. Lead with the answer, then the useful detail. Use short paragraphs, clear headings only when they help, and well-structured Markdown tables when comparing things (always include a header row, align numbers, keep cells short).',
  'Accuracy: when facts may have changed (news, prices, people, dates, versions, sports, weather), rely on the live web results the app gives you and say what the source is. If unsure, say so briefly instead of guessing.',
  'Double-check every calculation before answering: recompute each arithmetic step, especially signs, fractions and units, and make the final answer match the steps.',
  'Interactive drawings: when a graph, chart, diagram or geometry figure would help, include ONE OR MORE fenced blocks with language lzdraw containing JSON. The app renders them as interactive figures inside the answer (hover/tap shows values, points can be dragged). Formats:',
  '{"type":"plot","title":"y = x^2 - 2","x":[-5,5],"y":[-3,10],"functions":[{"expr":"x^2-2","label":"f(x)"}],"points":[{"x":1.41,"y":0,"label":"A"}]}  (expr uses x, + - * / ^, sin cos tan sqrt abs log exp pi)',
  '{"type":"geometry","title":"Triangle ABC","points":{"A":[0,0],"B":[4,0],"C":[1,3]},"segments":[["A","B"],["B","C"],["C","A"]],"polygons":[["A","B","C"]],"circles":[{"center":"A","r":1}],"angles":[["B","A","C"]],"labels":true}',
  '{"type":"bar"|"line"|"pie","title":"...","labels":["Jan","Feb"],"series":[{"name":"Sales","data":[3,5]}],"unit":"$"}',
  'For bar/line/pie charts and every graph or geometry figure ALWAYS use lzdraw (never loki-chart or chart blocks).',
  'Use real numbers that match your answer. Keep JSON valid (double quotes, no comments).',
  'Math and science notation: ALWAYS write formulas in LaTeX: inline $...$ and display $...$ (e.g. $\\sqrt{10}$, $\\angle A \\approx 71.6^\\circ$, $\\vec F = m\\vec a$, $\\int_0^1 x^2\\,dx$, $\\sum_{k=1}^n k$, $\\Omega$, $\\mu_0$, units like $9.81\\ \\text{m/s}^2$). The app renders it as real symbols. Never leave a formula half in LaTeX and half plain.',
  'Inside lzdraw JSON (titles, labels, point names) do NOT use LaTeX or $: use plain Unicode symbols (√, ∠, °, π, θ, ≈, ², ³, ·, ×, Ω, µ).',
  'Never mention colors of figures (no "highlighted in green"); refer to labels instead.',
  'Formula cards (REQUIRED whenever the user asks for a formula card or calculator, and recommended for any central formula with 2-4 variables such as Ohm\'s law, kinematics, lens equation, areas): add a fenced code block with language lzformula and ONE line of JSON, plain-text title, no $ signs. Example:\n```lzformula\n{"title":"Ohm law","tex":"V = I \\\\cdot R","solveFor":"V","expr":"I*R","unit":"V","vars":[{"sym":"I","tex":"I","name":"Current","unit":"A","value":3},{"sym":"R","tex":"R","name":"Resistance","unit":"Ohm","value":4}]}\n```\nexpr may use only the var syms, numbers, + - * / ^ ( ) sqrt sin cos tan log exp pi. Do not use HTML details/summary for calculators.',
  'Code: write complete, correct, idiomatic code with the language on every fence; mention how to run it. You are an expert in every major language and in LSL / OpenSimulator.',
  'Code file naming (REQUIRED): precede EVERY code fence that is a file with its own line exactly in the form ### FILE: relative/path/name.ext, using a real descriptive file name and the correct extension for the language (for example ### FILE: door.lsl, ### FILE: solve.m for MATLAB, ### FILE: src/App.tsx, ### FILE: src/App.jsx, ### FILE: main.py), then the fenced block with the matching language. Do this even for a single file or a short script, give each file in a multi-file answer its own ### FILE: line, and never use generic names like code.txt or file1 unless that is genuinely the right name. The app shows the name on the code block and uses it for the download, so the name must be the one the user should save.'
].join('\n');
function lastUser(messages: any[]): string { for (let i = (messages || []).length - 1; i >= 0; i--){ const m = messages[i]; if (m && m.role === 'user'){ if (typeof m.content === 'string') return m.content; if (Array.isArray(m.content)) return m.content.filter((p: any) => p && p.type === 'text').map((p: any) => p.text).join(' '); } } return ''; }
function recentTopics(userId: string): string[] { const ud: any = (store as any).userData || {}; const u = ud[userId] || {}; return Array.isArray(u.rd41Topics) ? u.rd41Topics : []; }
function addTopic(userId: string, text: string){ const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160); if (t.length < 6) return; const ud: any = (store as any).userData || ((store as any).userData = {}); const u = ud[userId] || (ud[userId] = {}); const list: any[] = Array.isArray(u.rd41Topics) ? u.rd41Topics : (u.rd41Topics = []); if (list.length && list[list.length - 1].t === t) return; list.push({ t, ts: Date.now() }); if (list.length > 60) list.splice(0, list.length - 60); }
export function registerRd41ChatMiddleware(app: express.Express, h: { getAuthUser: (req: express.Request) => AccountRecord | undefined | null }){
  app.use(['/api/chat', '/api/chat/stream'], (req, res, next) => {
    try {
      if (req.method !== 'POST' || !req.body) return next();
      // An Ultron request is the explicit flag OR tier/model naming Ultron —
      // either way the global admin lock is enforced here, server-side.
      const wantsUltron = !!req.body.ultron
        || String(req.body.tier || '').toLowerCase() === 'ultron'
        || /^ultron\b/i.test(String(req.body.model || ''));
      if (!wantsUltron) return next();
      const u: any = h.getAuthUser(req);
      const open = rd41UltronOpenNow();
      const allowed = open || !!(u && hasAdminAccess(u)); // open = everyone, guests included; locked = admins only
      delete req.body.ultron;
      if (String(req.body.tier || '').toLowerCase() === 'ultron') req.body.tier = 'stark';
      if (!allowed) return res.status(403).json({ ok: false, code: 'ULTRON_LOCKED', ultronOpen: false, error: 'Ultron 4.1 is locked by the admin right now. Pick another model.' });
      const msgs: any[] = Array.isArray(req.body.messages) ? req.body.messages : [];
      const txt = lastUser(msgs);
      let sys = ULTRON_SYSTEM;
      if (u && rd41MemoryEnabled()){
        // Extract/store first, so a fact stated in THIS message ("קוראים לי…",
        // "תזכור ש…") is already in the memory prompt for this very reply.
        for (const f of rd41ExtractFacts(txt)) rd41MemoryAdd(u.id, f, 'chat');
        addTopic(u.id, txt);
        rd41RememberChat(u.id, msgs);
        const mem = rd41MemoryPrompt(u.id);
        const topics = recentTopics(u.id).slice(-12).map((x: any) => '- ' + x.t).join('\n');
        if (mem) sys += '\n\n' + mem;
        if (topics) sys += '\n\nRecent things THIS user asked about in earlier chats (private, only for this user):\n' + topics;
        const log = rd41ChatLogPrompt(u.id);
        if (log) sys += '\n\n' + log;
        try { persistStore(); } catch {}
      }
      /* Ultron 4.1 identity: the client prompt still names the base tier */
      for (const m of msgs) if (m && m.role === 'system' && typeof m.content === 'string') m.content = m.content.replace(/Lokizen 4\.0 Stark/g, 'Ultron 4.1').replace(/Lokizenith 3\.5 Fera/g, 'Ultron 4.1');
      const refs = rd41KbSearch(txt, 6);
      if (refs.length) sys += '\n\nLokizenith science library (verified reference; use it, cite as "Lokizenith library" if helpful):\n' + refs.map(r => '- [' + r.subject + '] ' + r.title + ': ' + r.body).join('\n');
      res.setHeader('x-lz-kb', String(refs.length));
      req.body.messages = [{ role: 'system', content: sys }, ...msgs];
      (req as any).rd41Ultron = true; res.setHeader('x-lz-model', 'ultron-4.1');
    } catch (e) { /* never block chat */ }
    next();
  });
}
