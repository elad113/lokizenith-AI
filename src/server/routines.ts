/* BUI-50 Routines & Schedules.
 * - Routines repeat every H hours + M minutes (max 24h), or (legacy) daily / weekly at a time.
 * - Schedules ("once") run a single time at an exact date+time and are removed after they run.
 * - The AI analyzes the task text into a short "what I understood" phrase before creating.
 * - Results are queued in the user's routineInbox; the web app pulls them and posts them into chat.
 * - The scheduler ticks inside the Cloud Run service every 30s; POST /api/routines/tick lets an
 *   external cron (Cloud Scheduler) force a tick when LZ_ROUTINE_TICK_SECRET is set.
 */
import crypto from 'crypto';
import type express from 'express';
import { persistStore } from './store.ts';

export type RoutineScheduleKind = 'daily' | 'weekly' | 'interval' | 'once';

export interface UserRoutine {
  id: string;
  title: string;
  prompt: string;
  enabled: boolean;
  kind: RoutineScheduleKind;
  hour: number;
  minute: number;
  weekdays: number[]; // 0=Sun .. 6=Sat, used when kind=weekly
  everyMin: number; // used when kind=interval (5..1440)
  runAt: number; // used when kind=once (epoch ms)
  action: string; // e.g. "search", "summarize", "remind"
  understood: string; // e.g. "TO SEARCH the bitcoin price EVERY"
  needsWeb: boolean;
  createdAt: number;
  lastRunAt: number | null;
  nextRunAt: number;
  lastResult: string;
  lastError: string;
  runs: number;
}

export interface RoutineDelivery {
  id: string;
  routineId: string;
  kind: RoutineScheduleKind;
  title: string;
  prompt: string;
  text: string;
  error?: string;
  ts: number;
}

export interface RoutineAnalysis {
  action: string;
  understood: string; // phrase that ends right before the interval, e.g. "To search X every"
  needsWeb: boolean;
  hours: number;
  minutes: number;
  lang: 'he' | 'en';
}

type UserDataBag = {
  routines?: UserRoutine[];
  routineInbox?: RoutineDelivery[];
  convs?: any[];
  settings?: Record<string, any>;
  updatedAt?: number;
};

type StoreLike = {
  userData: Record<string, UserDataBag | undefined>;
};

export const MIN_EVERY_MIN = 5;
export const MAX_EVERY_MIN = 24 * 60;
const MAX_ITEMS = 30;
const MAX_INBOX = 40;

function clamp(n: number, a: number, b: number) {
  return Math.max(a, Math.min(b, n));
}

function makeId(prefix = 'rt_') {
  return prefix + crypto.randomBytes(6).toString('hex');
}

export function computeNextRun(rt: Pick<UserRoutine, 'kind' | 'hour' | 'minute' | 'weekdays' | 'everyMin'> & { runAt?: number }, from = Date.now()): number {
  if (rt.kind === 'once') return Number(rt.runAt) || 0;
  const hour = clamp(Math.floor(Number(rt.hour) || 0), 0, 23);
  const minute = clamp(Math.floor(Number(rt.minute) || 0), 0, 59);
  if (rt.kind === 'interval') {
    const ev = clamp(Math.floor(Number(rt.everyMin) || 60), MIN_EVERY_MIN, MAX_EVERY_MIN);
    return from + ev * 60 * 1000;
  }
  const start = new Date(from);
  const tryDay = (base: Date, addDays: number) => {
    const d = new Date(base);
    d.setDate(d.getDate() + addDays);
    d.setHours(hour, minute, 0, 0);
    return d.getTime();
  };
  if (rt.kind === 'weekly') {
    const days = (Array.isArray(rt.weekdays) && rt.weekdays.length ? rt.weekdays : [1]).map((d) => clamp(d, 0, 6));
    for (let i = 0; i < 8; i++) {
      const t = tryDay(start, i);
      if (t <= from) continue;
      if (days.includes(new Date(t).getDay())) return t;
    }
  }
  let t = tryDay(start, 0);
  if (t <= from) t = tryDay(start, 1);
  return t;
}

function sanitizeRoutine(input: any, existing?: UserRoutine | null): UserRoutine {
  const k = input?.kind ?? existing?.kind;
  const kind: RoutineScheduleKind = k === 'weekly' || k === 'interval' || k === 'once' ? k : 'daily';
  const title = String(input?.title ?? existing?.title ?? 'Routine').trim().slice(0, 80) || 'Routine';
  const prompt = String(input?.prompt ?? existing?.prompt ?? '').trim().slice(0, 4000);
  // everyMin can be given directly, or as hours + minutes from the new UI.
  let everyMin = Number(input?.everyMin ?? existing?.everyMin ?? 60);
  if (input && (input.everyHours != null || input.everyMinutes != null)) {
    everyMin = Math.floor(Number(input.everyHours) || 0) * 60 + Math.floor(Number(input.everyMinutes) || 0);
  }
  const rt: UserRoutine = {
    id: existing?.id || String(input?.id || makeId(kind === 'once' ? 'sc_' : 'rt_')),
    title,
    prompt,
    enabled: input?.enabled == null ? (existing?.enabled ?? true) : !!input.enabled,
    kind,
    hour: clamp(Math.floor(Number(input?.hour ?? existing?.hour ?? 8)), 0, 23),
    minute: clamp(Math.floor(Number(input?.minute ?? existing?.minute ?? 0)), 0, 59),
    weekdays: Array.isArray(input?.weekdays) ? input.weekdays.map((d: any) => clamp(Number(d) || 0, 0, 6)).slice(0, 7) : (existing?.weekdays || [1, 2, 3, 4, 5]),
    everyMin: clamp(Math.floor(everyMin || 60), MIN_EVERY_MIN, MAX_EVERY_MIN),
    runAt: Math.floor(Number(input?.runAt ?? existing?.runAt ?? 0)) || 0,
    action: String(input?.action ?? existing?.action ?? '').slice(0, 40),
    understood: String(input?.understood ?? existing?.understood ?? '').slice(0, 300),
    needsWeb: input?.needsWeb == null ? !!existing?.needsWeb : !!input.needsWeb,
    createdAt: existing?.createdAt || Date.now(),
    lastRunAt: existing?.lastRunAt ?? null,
    nextRunAt: 0,
    lastResult: existing?.lastResult || '',
    lastError: existing?.lastError || '',
    runs: Number(existing?.runs) || 0,
  };
  const scheduleChanged = !existing || existing.kind !== rt.kind || existing.everyMin !== rt.everyMin || existing.runAt !== rt.runAt ||
    existing.hour !== rt.hour || existing.minute !== rt.minute || (!existing.enabled && rt.enabled);
  rt.nextRunAt = scheduleChanged || !existing?.nextRunAt ? computeNextRun(rt, Date.now()) : existing.nextRunAt;
  return rt;
}

function bagFor(store: StoreLike, userId: string): UserDataBag {
  const bag = store.userData[userId] || (store.userData[userId] = { convs: [], settings: {}, updatedAt: Date.now(), routines: [] });
  if (!Array.isArray(bag.routines)) bag.routines = [];
  return bag;
}

function listFor(store: StoreLike, userId: string): UserRoutine[] {
  return bagFor(store, userId).routines!;
}

/** Schedules whose time passed while switched off can never run: drop them. */
function pruneExpired(bag: UserDataBag, now = Date.now()): boolean {
  const items = Array.isArray(bag.routines) ? bag.routines : [];
  const keep = items.filter((r) => !(r && r.kind === 'once' && !r.enabled && r.runAt && r.runAt < now - 60_000));
  if (keep.length !== items.length) { bag.routines = keep; return true; }
  return false;
}

function pushDelivery(bag: UserDataBag, rt: UserRoutine, text: string, error?: string) {
  if (!Array.isArray(bag.routineInbox)) bag.routineInbox = [];
  bag.routineInbox.push({ id: makeId('rd_'), routineId: rt.id, kind: rt.kind, title: rt.title, prompt: rt.prompt, text: String(text || '').slice(0, 12000), ...(error ? { error } : {}), ts: Date.now() });
  if (bag.routineInbox.length > MAX_INBOX) bag.routineInbox.splice(0, bag.routineInbox.length - MAX_INBOX);
}

/* ---------- fast local analysis (used instantly, and as the fallback when the AI is slow) ---------- */
const HE = /[\u0590-\u05FF]/;
export function heuristicAnalysis(prompt: string): RoutineAnalysis {
  const p = String(prompt || '').trim();
  const lang: 'he' | 'en' = HE.test(p) ? 'he' : 'en';
  const low = p.toLowerCase();
  let hours = 1, minutes = 0;
  const m1 = low.match(/every\s+(\d{1,3})\s*(min|minute|minutes|m)\b/) || p.match(/כל\s+(\d{1,3})\s*(דק)/);
  const h1 = low.match(/every\s+(\d{1,2})\s*(h|hr|hrs|hour|hours)\b/) || p.match(/כל\s+(\d{1,2})\s*(שעות|ש׳)/);
  if (m1) { const n = Number(m1[1]); hours = Math.floor(n / 60); minutes = n % 60; }
  else if (h1) { hours = Math.min(24, Number(h1[1])); minutes = 0; }
  else if (/\bevery\s+hour\b|\bhourly\b|כל שעה/.test(low + ' ' + p)) { hours = 1; minutes = 0; }
  else if (/\bdaily\b|every\s+day|each\s+day|every\s+morning|כל יום|כל בוקר|יומי/.test(low + ' ' + p)) { hours = 24; minutes = 0; }
  else if (/half\s+an?\s+hour|30\s*min|חצי שעה/.test(low + ' ' + p)) { hours = 0; minutes = 30; }
  const strip = (s: string) => s
    .replace(/\b(please|every\s+\d+\s*\w+|every\s+(hour|day|morning)|hourly|daily|each\s+day)\b/gi, '')
    .replace(/כל\s+(\d+\s*)?(שעה|שעות|יום|בוקר|דקות|דק׳|חצי שעה)/g, '')
    .replace(/\s+/g, ' ').replace(/^[\s,.:-]+|[\s,.:-]+$/g, '').trim();
  const verbs: Array<[RegExp, string, string, string, boolean]> = [
    [/^(search|look\s*up|find|google)\b\s*(about|for)?/i, 'search', 'To search', 'לחפש', true],
    [/^(check|monitor|watch|track)\b/i, 'check', 'To check', 'לבדוק', true],
    [/^(summari[sz]e|recap)\b/i, 'summarize', 'To summarize', 'לסכם', true],
    [/^(remind|reminder)\b(\s+me)?(\s+to)?/i, 'remind', 'To remind you to', 'להזכיר לך', false],
    [/^(write|draft|compose|create|make|generate)\b/i, 'write', 'To write', 'לכתוב', false],
    [/^(send|tell|give)\b(\s+me)?/i, 'report', 'To give you', 'לתת לך', false],
    [/^(חפש|תחפש|לחפש|מצא|תמצא)\s*(על|את)?/, 'search', 'To search', 'לחפש', true],
    [/^(בדוק|תבדוק|לבדוק|עקוב|תעקוב)\s*(את)?/, 'check', 'To check', 'לבדוק', true],
    [/^(סכם|תסכם|לסכם)\s*(את)?/, 'summarize', 'To summarize', 'לסכם', true],
    [/^(הזכר|תזכיר|להזכיר)\s*(לי)?/, 'remind', 'To remind you', 'להזכיר לך', false],
    [/^(כתוב|תכתוב|לכתוב|צור|תיצור)/, 'write', 'To write', 'לכתוב', false],
    [/^(שלח|תשלח|תן|תביא)\s*(לי)?/, 'report', 'To give you', 'לתת לך', false],
  ];
  let action = 'do', needsWeb = /news|price|weather|stock|latest|today|חדשות|מחיר|מזג|עדכונ|היום/.test(low + ' ' + p);
  let phrase = '';
  const body = strip(p);
  for (const [re, act, en, he, web] of verbs) {
    const mm = body.match(re);
    if (mm) {
      action = act; needsWeb = needsWeb || web;
      const rest = body.slice(mm[0].length).trim() || body;
      phrase = lang === 'he' ? `${he} ${rest} כל` : `${en} ${rest} every`;
      break;
    }
  }
  if (!phrase) phrase = lang === 'he' ? `${body || p} — כל` : `To ${body || p} every`;
  return { action, understood: phrase.slice(0, 220), needsWeb, hours: clamp(hours, 0, 24), minutes: clamp(minutes, 0, 59), lang };
}

/* ---------- one run ---------- */
async function runOne(
  store: StoreLike,
  userId: string,
  bag: UserDataBag,
  rt: UserRoutine,
  runRoutinePrompt: (userId: string, routine: UserRoutine) => Promise<string>
): Promise<{ ok: boolean; text: string; error?: string }> {
  let text = '';
  let error = '';
  try {
    text = String((await runRoutinePrompt(userId, rt)) || '').trim();
    rt.lastResult = text.slice(0, 8000);
    rt.lastError = '';
  } catch (err: any) {
    error = String(err?.message || 'Routine failed');
    rt.lastError = error;
  }
  rt.lastRunAt = Date.now();
  rt.runs = (Number(rt.runs) || 0) + 1;
  pushDelivery(bag, rt, text, error || undefined);
  if (rt.kind === 'once') {
    // A schedule that already happened is removed automatically.
    bag.routines = (bag.routines || []).filter((r) => r.id !== rt.id);
  } else {
    rt.nextRunAt = computeNextRun(rt, Date.now());
  }
  bag.updatedAt = Date.now();
  void store;
  return { ok: !error, text, error: error || undefined };
}

let tickStarted = false;
let ticking = false;
let lastTickAt = 0;

export async function runDueRoutines(
  getStore: () => StoreLike,
  runRoutinePrompt: (userId: string, routine: UserRoutine) => Promise<string>,
  maxRuns = 4
): Promise<{ ran: number; due: number; skipped?: boolean }> {
  if (ticking) return { ran: 0, due: 0, skipped: true };
  ticking = true;
  lastTickAt = Date.now();
  let ran = 0, due = 0, changed = false;
  try {
    const store = getStore();
    const now = Date.now();
    const jobs: Array<{ userId: string; bag: UserDataBag; rt: UserRoutine }> = [];
    for (const [userId, bag] of Object.entries(store.userData || {})) {
      if (!bag || !Array.isArray(bag.routines) || !bag.routines.length) continue;
      if (pruneExpired(bag, now)) changed = true;
      for (const rt of bag.routines) {
        if (!rt || !rt.enabled || !rt.prompt) continue;
        if (!rt.nextRunAt) { rt.nextRunAt = computeNextRun(rt, now); changed = true; }
        if (rt.nextRunAt > now) continue;
        due += 1;
        jobs.push({ userId, bag, rt });
      }
    }
    jobs.sort((a, b) => a.rt.nextRunAt - b.rt.nextRunAt);
    const batch = jobs.slice(0, maxRuns);
    // Push not-yet-run overdue items a little so the next tick picks them up without a pile-up.
    await Promise.all(batch.map(async (j) => { await runOne(store, j.userId, j.bag, j.rt, runRoutinePrompt); ran += 1; }));
    if (ran > 0) changed = true;
  } catch (err) {
    console.error('[routines] tick failed', err);
  } finally {
    ticking = false;
  }
  if (changed) persistStore({ snapshotReason: 'routine-tick' });
  return { ran, due };
}

export function registerRoutineRoutes(
  app: express.Express,
  deps: {
    getStore: () => StoreLike;
    getAuthUser: (req: express.Request) => { id: string; username?: string } | undefined;
    runRoutinePrompt: (userId: string, routine: UserRoutine) => Promise<string>;
    analyzeRoutineTask?: (prompt: string, title: string) => Promise<Partial<RoutineAnalysis> | null>;
  }
) {
  const { getStore, getAuthUser, runRoutinePrompt, analyzeRoutineTask } = deps;
  const authed = (req: express.Request, res: express.Response) => {
    const user = getAuthUser(req);
    if (!user) { res.status(401).json({ error: 'Sign in to manage routines.' }); return null; }
    return user;
  };
  const view = (items: UserRoutine[]) => ({
    routines: items.filter((r) => r.kind !== 'once'),
    schedules: items.filter((r) => r.kind === 'once').sort((a, b) => a.runAt - b.runAt),
    serverNow: Date.now(),
  });

  app.get('/api/routines', (req, res) => {
    const user = authed(req, res); if (!user) return;
    const bag = bagFor(getStore(), user.id);
    if (pruneExpired(bag)) persistStore({ snapshotReason: 'routine-prune' });
    res.json({ ok: true, ...view(bag.routines!), pending: (bag.routineInbox || []).length });
  });

  app.post('/api/routines/analyze', async (req, res) => {
    const user = authed(req, res); if (!user) return;
    const prompt = String(req.body?.prompt || '').trim().slice(0, 2000);
    const title = String(req.body?.title || '').trim().slice(0, 80);
    if (!prompt) return res.status(400).json({ error: 'Write what the routine should do.' });
    const base = heuristicAnalysis(prompt);
    let out: RoutineAnalysis = base;
    let source = 'quick';
    if (analyzeRoutineTask) {
      try {
        const ai = await Promise.race([
          analyzeRoutineTask(prompt, title),
          new Promise<null>((r) => setTimeout(() => r(null), 3500)),
        ]);
        if (ai && typeof ai.understood === 'string' && ai.understood.trim()) {
          out = {
            action: String(ai.action || base.action).slice(0, 40),
            understood: ai.understood.trim().slice(0, 220),
            needsWeb: ai.needsWeb == null ? base.needsWeb : !!ai.needsWeb,
            hours: clamp(Math.floor(Number(ai.hours ?? base.hours)), 0, 24),
            minutes: clamp(Math.floor(Number(ai.minutes ?? base.minutes)), 0, 59),
            lang: base.lang,
          };
          source = 'ai';
        }
      } catch {}
    }
    if (out.hours * 60 + out.minutes > MAX_EVERY_MIN) { out.hours = 24; out.minutes = 0; }
    if (out.hours * 60 + out.minutes < MIN_EVERY_MIN) { out.hours = 0; out.minutes = MIN_EVERY_MIN; }
    res.json({ ok: true, analysis: out, source, minEveryMin: MIN_EVERY_MIN, maxEveryMin: MAX_EVERY_MIN });
  });

  app.post('/api/routines', (req, res) => {
    const user = authed(req, res); if (!user) return;
    const store = getStore();
    const items = listFor(store, user.id);
    if (items.length >= MAX_ITEMS) return res.status(400).json({ error: `You can have up to ${MAX_ITEMS} routines and schedules.` });
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt) return res.status(400).json({ error: 'Write what the routine should do.' });
    if (req.body?.kind === 'once') {
      const at = Number(req.body?.runAt) || 0;
      if (!at || at < Date.now() - 30_000) return res.status(400).json({ error: 'Pick a date and time in the future.' });
      if (at > Date.now() + 366 * 24 * 3600_000) return res.status(400).json({ error: 'Pick a time within the next year.' });
    } else if (req.body?.everyHours != null || req.body?.everyMinutes != null) {
      const total = Math.floor(Number(req.body.everyHours) || 0) * 60 + Math.floor(Number(req.body.everyMinutes) || 0);
      if (total < MIN_EVERY_MIN || total > MAX_EVERY_MIN) return res.status(400).json({ error: `Pick between ${MIN_EVERY_MIN} minutes and 24 hours.` });
    }
    const rt = sanitizeRoutine({ kind: 'interval', ...req.body, enabled: true });
    items.push(rt);
    store.userData[user.id]!.updatedAt = Date.now();
    persistStore({ immediate: true, snapshotReason: 'routine-create' });
    res.json({ ok: true, routine: rt, ...view(items) });
  });

  app.patch('/api/routines/:id', (req, res) => {
    const user = authed(req, res); if (!user) return;
    const store = getStore();
    const items = listFor(store, user.id);
    const idx = items.findIndex((r) => r.id === req.params.id);
    if (idx < 0) return res.status(404).json({ error: 'Routine not found.' });
    items[idx] = sanitizeRoutine({ ...req.body, id: items[idx].id }, items[idx]);
    store.userData[user.id]!.updatedAt = Date.now();
    persistStore({ immediate: true, snapshotReason: 'routine-update' });
    res.json({ ok: true, routine: items[idx], ...view(items) });
  });

  app.delete('/api/routines/:id', (req, res) => {
    const user = authed(req, res); if (!user) return;
    const store = getStore();
    const bag = bagFor(store, user.id);
    bag.routines = bag.routines!.filter((r) => r.id !== req.params.id);
    bag.updatedAt = Date.now();
    persistStore({ immediate: true, snapshotReason: 'routine-delete' });
    res.json({ ok: true, ...view(bag.routines) });
  });

  app.post('/api/routines/:id/run', async (req, res) => {
    const user = authed(req, res); if (!user) return;
    const store = getStore();
    const bag = bagFor(store, user.id);
    const rt = bag.routines!.find((r) => r.id === req.params.id);
    if (!rt) return res.status(404).json({ error: 'Routine not found.' });
    const r = await runOne(store, user.id, bag, rt, runRoutinePrompt);
    persistStore({ immediate: true, snapshotReason: 'routine-run' });
    if (!r.ok) return res.status(500).json({ error: r.error, routine: rt });
    res.json({ ok: true, routine: rt, text: r.text, ...view(bag.routines!) });
  });

  // Results waiting to be shown in chat. The app posts them into a conversation, then acks.
  app.get('/api/routines/inbox', (req, res) => {
    const user = authed(req, res); if (!user) return;
    const bag = bagFor(getStore(), user.id);
    res.json({ ok: true, items: bag.routineInbox || [] });
  });

  app.post('/api/routines/inbox/ack', (req, res) => {
    const user = authed(req, res); if (!user) return;
    const ids = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map((x: any) => String(x)));
    const bag = bagFor(getStore(), user.id);
    const before = (bag.routineInbox || []).length;
    bag.routineInbox = (bag.routineInbox || []).filter((d) => !ids.has(d.id));
    if (bag.routineInbox.length !== before) persistStore({ snapshotReason: 'routine-ack' });
    res.json({ ok: true, removed: before - bag.routineInbox.length });
  });

  // Optional external cron (e.g. Cloud Scheduler every minute). Disabled unless a secret is set.
  app.post('/api/routines/tick', async (req, res) => {
    const secret = String(process.env.LZ_ROUTINE_TICK_SECRET || '');
    if (!secret) return res.status(404).json({ error: 'Not found' });
    const got = String(req.headers['x-lz-tick-secret'] || '');
    const a = Buffer.from(got), b = Buffer.from(secret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(403).json({ error: 'Forbidden' });
    const r = await runDueRoutines(getStore, runRoutinePrompt, 8);
    res.json({ ok: true, ...r, lastTickAt });
  });
}

export function startRoutineScheduler(
  getStore: () => StoreLike,
  runRoutinePrompt: (userId: string, routine: UserRoutine) => Promise<string>
) {
  if (tickStarted) return;
  tickStarted = true;
  const tickMs = Math.max(5_000, Number(process.env.LZ_ROUTINE_TICK_MS) || 30_000);
  const tick = () => { void runDueRoutines(getStore, runRoutinePrompt); };
  setInterval(tick, tickMs);
  // Catch up on anything that came due while the service was restarting.
  setTimeout(tick, 15_000);
}
