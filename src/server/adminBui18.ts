/**
 * BUI-18: admin upgrades. Notifications, Emails (compose to a user or a segment with a custom sender name),
 * ticket escalation controls, extra analytics, quick user tools.
 * Everything is admin-only and validated server-side. Writes are batched/capped (see extrasStore / adminNotifications).
 * Node type stripping safe: no enums / parameter properties / namespaces.
 */
import crypto from 'crypto';
import type express from 'express';
import { store, findUserByUsername, recordAuditLog } from './store.ts';
import { hasAdminAccess, isRootAdminAccount, getAccountAdminAccess, hasAdminModulePermission, type AccountRecord } from '../utils/authQuota.ts';
import { resolveEffectivePlan, PLAN_PRICES } from '../utils/subscriptionPlans.ts';
import { verifiedEmailOf } from './accountSecurity.ts';
import { brandedEmailHtml, cleanSenderName, escapeHtml, mailConfigured, mailDryRun, mailFromAddress, mailProvider, messageBodyHtml, sendSupportEmail, supportSenderName } from './mailer.ts';
import { EXTRA_COLLECTIONS, readDoc, debouncedDoc } from './extrasStore.ts';
import { initAdminNotifications, listAdminNotifications, markNotificationsRead, clearReadNotifications, pushAdminNotification } from './adminNotifications.ts';
import { escalateTicket, resolveTicketEscalation, getTicket } from './supportTickets.ts';
import { resetUsageFor, usageTotalsToday, usageSummary } from './tierLimits.ts';
import { snapshot as aiSnapshot } from './aiHealth.ts';
import { apiCallStats, publicModelName } from './apiCallLog.ts';
import { persistStore } from './store.ts';
import { registerAdminEmailAi, renderAdminEmail } from './adminEmailAi.ts';
import { sanitizeEmailButtonHtml } from './emailHtmlSanitize.ts';

type Helpers = { getAuthUser: (req: express.Request) => AccountRecord | undefined | null };

const DAY = 86_400_000;
const MAX_RECIPIENTS = Math.max(1, Number(process.env.LZ_ADMIN_MAIL_MAX_RECIPIENTS || 300));
const DAY_CAP = Math.max(1, Number(process.env.LZ_ADMIN_MAIL_DAY_CAP || 500));
const LOG_MAX = 100;

type MailLogEntry = {
  id: string; at: number; by: string; kind: 'test' | 'user' | 'segment' | 'agent'; subject: string; fromName: string;
  audience: string; total: number; sent: number; failed: number; skipped: number; status: 'sending' | 'done' | 'failed'; dryRun: boolean;
  to?: string[]; recips?: { to: string; ok: boolean }[]; ai?: boolean;
};
let mailLog: MailLogEntry[] = [];
let mailSentDay = '';
let mailSentToday = 0;
const LOG_DOC = 'admin_email_log';
const logWriter = debouncedDoc(EXTRA_COLLECTIONS.extras, LOG_DOC, () => ({ v: 1, log: mailLog, day: mailSentDay, sent: mailSentToday }), 30_000);
const todayKey = () => new Date().toISOString().slice(0, 10);

type Segment = { plan?: string; activity?: string; role?: string };

function planOf(u: AccountRecord): 'free' | 'pro' | 'ultimate' {
  try { return resolveEffectivePlan(u as any).effectivePlan as any; } catch { return 'free'; }
}
function segmentUsers(seg: Segment): { recipients: AccountRecord[]; skippedNoEmail: number; skippedBanned: number } {
  const now = Date.now();
  const plan = String(seg.plan || 'all');
  const act = String(seg.activity || 'all');
  const role = String(seg.role || 'all');
  const recipients: AccountRecord[] = [];
  let skippedNoEmail = 0;
  let skippedBanned = 0;
  for (const u of Object.values(store.users) as AccountRecord[]) {
    if (plan !== 'all' && planOf(u) !== plan) continue;
    const seen = Number((u as any).lastSeenAt || 0);
    if (act === 'active7' && now - seen > 7 * DAY) continue;
    if (act === 'active30' && now - seen > 30 * DAY) continue;
    if (act === 'inactive30' && now - seen <= 30 * DAY) continue;
    if (role === 'admins' && !hasAdminAccess(u)) continue;
    if (role === 'users' && hasAdminAccess(u)) continue;
    if ((u as any).banned) { skippedBanned++; continue; }
    if (!verifiedEmailOf(u)) { skippedNoEmail++; continue; }
    recipients.push(u);
  }
  return { recipients, skippedNoEmail, skippedBanned };
}
function describeSegment(seg: Segment): string {
  const bits: string[] = [];
  if (seg.plan && seg.plan !== 'all') bits.push(seg.plan + ' plan');
  if (seg.activity && seg.activity !== 'all') bits.push(({ active7: 'active in 7 days', active30: 'active in 30 days', inactive30: 'inactive 30+ days' } as any)[seg.activity] || seg.activity);
  if (seg.role && seg.role !== 'all') bits.push(seg.role);
  return bits.length ? bits.join(', ') : 'all users with a confirmed email';
}
function fill(tpl: string, u: AccountRecord): string {
  const name = String((u as any).displayName || u.username || '').slice(0, 60);
  return tpl.replace(/\{\{\s*name\s*\}\}/gi, name).replace(/\{\{\s*username\s*\}\}/gi, u.username);
}

export function registerAdminBui18(app: express.Express, h: Helpers) {
  void initAdminNotifications();
  void (async () => {
    const saved = await readDoc<any>(EXTRA_COLLECTIONS.extras, LOG_DOC);
    if (saved && Array.isArray(saved.log)) {
      mailLog = saved.log.slice(0, LOG_MAX);
      if (saved.day === todayKey()) { mailSentDay = saved.day; mailSentToday = Number(saved.sent) || 0; }
    }
  })();

  const guard = (req: express.Request, res: express.Response, level: 'read' | 'manage' | 'full' = 'read'): AccountRecord | null => {
    res.setHeader('Cache-Control', 'no-store, private');
    const u = h.getAuthUser(req);
    if (!u) { res.status(401).json({ error: 'Unauthorized' }); return null; }
    if (!hasAdminAccess(u)) { res.status(403).json({ error: 'Admin access required.' }); return null; }
    const lvl = getAccountAdminAccess(u).accessLevel;
    const full = isRootAdminAccount(u) || lvl === 'full';
    if (level === 'full' && !full) { res.status(403).json({ error: 'Full admin access is required for this action.' }); return null; }
    if (level === 'manage' && !full && !hasAdminModulePermission(u, 'directory')) { res.status(403).json({ error: 'You need Directory or Full admin access for this action.' }); return null; }
    return u;
  };

  /* ---------------- notifications ---------------- */
  app.get('/api/admin2/notifications', (req, res) => {
    if (!guard(req, res)) return;
    res.json({ ok: true, ...listAdminNotifications({ unreadOnly: req.query.unread === '1', limit: Number(req.query.limit) || 100 }) });
  });
  app.post('/api/admin2/notifications/read', (req, res) => {
    if (!guard(req, res)) return;
    const ids = req.body?.all ? 'all' : Array.isArray(req.body?.ids) ? req.body.ids.map((x: any) => String(x)).slice(0, 200) : [];
    const n = markNotificationsRead(ids as any);
    res.json({ ok: true, marked: n, ...listAdminNotifications({}) });
  });
  app.post('/api/admin2/notifications/clear', (req, res) => {
    if (!guard(req, res)) return;
    const n = clearReadNotifications();
    res.json({ ok: true, cleared: n, ...listAdminNotifications({}) });
  });

  /* ---------------- support escalation ---------------- */
  app.post('/api/admin2/support/:id/escalate', (req, res) => {
    const actor = guard(req, res, 'manage'); if (!actor) return;
    const t = getTicket(String(req.params.id || ''));
    if (!t) return res.status(404).json({ error: 'Ticket not found.' });
    if (req.body?.escalated === false) {
      resolveTicketEscalation(t);
      persistStore();
      return res.json({ ok: true, escalated: false, message: 'Escalation cleared' });
    }
    const made = escalateTicket(t, String(req.body?.reason || 'Flagged by @' + actor.username).slice(0, 200), 'admin');
    persistStore();
    res.json({ ok: true, escalated: true, message: made ? 'Escalated to the admin team' : 'Already escalated' });
  });

  /* ---------------- emails ---------------- */
  app.get('/api/admin2/email/status', (req, res) => {
    if (!guard(req, res)) return;
    const missing = mailConfigured() ? [] : ['RESEND_API_KEY (recommended)', 'EMAIL_FROM (verified sender, e.g. support@lokizenith.com)', 'EMAIL_FROM_NAME (default sender name)'];
    res.json({
      ok: true,
      configured: mailConfigured(),
      provider: mailProvider(),
      dryRun: mailDryRun(),
      fromAddress: mailFromAddress(),
      limits: { maxRecipients: MAX_RECIPIENTS, perDay: DAY_CAP, sentToday: mailSentDay === todayKey() ? mailSentToday : 0 },
      missing,
      note: missing.length ? 'Set the env vars on Cloud Run (Resend: verify the sending domain, then add RESEND_API_KEY and EMAIL_FROM). Brevo (BREVO_API_KEY) or SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS) also work.' : '',
    });
  });
  app.post('/api/admin2/email/audience', (req, res) => {
    if (!guard(req, res)) return;
    const seg: Segment = { plan: req.body?.plan, activity: req.body?.activity, role: req.body?.role };
    const r = segmentUsers(seg);
    res.json({
      ok: true, count: r.recipients.length, skippedNoEmail: r.skippedNoEmail, skippedBanned: r.skippedBanned, describe: describeSegment(seg),
      sample: r.recipients.slice(0, 5).map((u) => u.username), overCap: r.recipients.length > MAX_RECIPIENTS,
    });
  });
  app.get('/api/admin2/email/log', (req, res) => {
    if (!guard(req, res)) return;
    res.json({ ok: true, log: mailLog.slice(0, 50) });
  });
  app.post('/api/admin2/email/send', async (req, res) => {
    const kind = String(req.body?.mode || 'user') as 'test' | 'user' | 'segment';
    const actor = guard(req, res, kind === 'segment' ? 'full' : 'manage'); if (!actor) return;
    const subject = String(req.body?.subject || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 150);
    const body = String(req.body?.body || '').replace(/\u0000/g, '').trim().slice(0, 8000);
    const fromName = supportSenderName(req.body?.fromName);
    const btnIn = typeof req.body?.buttonHtml === 'string' && req.body.buttonHtml ? sanitizeEmailButtonHtml(req.body.buttonHtml) : null;
    const buttonHtml = btnIn && !btnIn.rejected ? btnIn.html : '';
    if (!['test', 'user', 'segment'].includes(kind)) return res.status(400).json({ error: 'Unknown mode.' });
    if (subject.length < 3) return res.status(400).json({ error: 'Add a subject (at least 3 characters).' });
    if (body.length < 5) return res.status(400).json({ error: 'Write the message first.' });
    if (!mailConfigured()) return res.status(503).json({ error: 'Email is not set up on the server yet. Add RESEND_API_KEY and EMAIL_FROM (see the status card).', code: 'MAIL_NOT_CONFIGURED' });

    let targets: AccountRecord[] = [];
    let audience = '';
    let skipped = 0;
    if (kind === 'test') {
      const own = verifiedEmailOf(actor);
      if (!own) return res.status(400).json({ error: 'Your own account has no confirmed email to send a test to.' });
      targets = [actor]; audience = 'you (test)';
    } else if (kind === 'user') {
      const t = findUserByUsername(String(req.body?.username || '').replace(/^@/, '').trim());
      if (!t) return res.status(404).json({ error: 'User not found.' });
      if (!verifiedEmailOf(t)) return res.status(400).json({ error: 'That user has no confirmed email.' });
      targets = [t]; audience = '@' + t.username;
    } else {
      const seg: Segment = { plan: req.body?.plan, activity: req.body?.activity, role: req.body?.role };
      const r = segmentUsers(seg);
      targets = r.recipients; skipped = r.skippedNoEmail + r.skippedBanned; audience = describeSegment(seg);
      if (!targets.length) return res.status(400).json({ error: 'No users match this segment (with a confirmed email).' });
      if (targets.length > MAX_RECIPIENTS) return res.status(400).json({ error: `This segment has ${targets.length} people. The limit is ${MAX_RECIPIENTS} per send. Narrow it down.` });
      if (req.body?.confirmCount !== targets.length) return res.status(409).json({ error: `The audience changed (now ${targets.length} people). Review and confirm again.`, count: targets.length });
    }
    if (mailSentDay !== todayKey()) { mailSentDay = todayKey(); mailSentToday = 0; }
    if (mailSentToday + targets.length > DAY_CAP) return res.status(429).json({ error: `Daily email cap reached (${mailSentToday}/${DAY_CAP} sent today).` });
    mailSentToday += targets.length;

    const entry: MailLogEntry = { id: 'em_' + crypto.randomBytes(4).toString('hex'), at: Date.now(), by: actor.username, kind, subject, fromName, audience, total: targets.length, sent: 0, failed: 0, skipped, status: 'sending', dryRun: mailDryRun() };
    mailLog.unshift(entry); if (mailLog.length > LOG_MAX) mailLog.length = LOG_MAX;
    try { recordAuditLog({ category: 'admin', action: 'ADMIN_EMAIL_SENT', actor: actor.username, detail: `${kind} email "${subject.slice(0, 60)}" to ${audience} (${targets.length})` } as any); } catch {}

    const run = async () => {
      for (const u of targets) {
        const to = verifiedEmailOf(u);
        const filled = fill(body, u);
        const rendered = renderAdminEmail({
          subject, body: filled, fromName, user: u, buttonHtml: buttonHtml || undefined,
          footerNote: kind === 'segment' ? 'You are getting this because you have a Lokizenith account.' : undefined,
        });
        const r = await sendSupportEmail({ to, subject, html: rendered.html, text: rendered.text, fromName, replyTo: 'support@lokizenith.com', tags: [{ name: 'kind', value: 'admin_' + kind }] });
        if (r.ok) entry.sent++; else entry.failed++;
        if (targets.length > 1) await new Promise((r2) => setTimeout(r2, 350));
      }
      entry.status = entry.sent ? 'done' : 'failed';
      if (entry.failed) pushAdminNotification({ type: 'mail_failed', title: `Email "${subject.slice(0, 40)}": ${entry.failed} failed`, body: `${entry.sent} sent, ${entry.failed} failed (${audience}).`, ref: entry.id, severity: 'warn' });
      logWriter.schedule();
    };
    if (targets.length === 1) { await run(); return res.json({ ok: true, entry, message: entry.sent ? (entry.dryRun ? 'Dry run: logged, nothing was sent' : 'Email sent') : 'The email could not be sent' }); }
    void run();
    logWriter.schedule();
    res.json({ ok: true, entry, message: `Sending to ${targets.length} people…` });
  });

  registerAdminEmailAi(app, {
    guard,
    reserve: (n) => {
      if (mailSentDay !== todayKey()) { mailSentDay = todayKey(); mailSentToday = 0; }
      if (mailSentToday + n > DAY_CAP) return { ok: false, error: `Daily email cap reached (${mailSentToday}/${DAY_CAP} sent today).` };
      mailSentToday += n; return { ok: true };
    },
    addLog: (e) => { mailLog.unshift(e as any); if (mailLog.length > LOG_MAX) mailLog.length = LOG_MAX; },
    scheduleLog: () => logWriter.schedule(),
    notifyFailure: (e) => pushAdminNotification({ type: 'mail_failed', title: `Email "${e.subject.slice(0, 40)}": ${e.failed} failed`, body: `${e.sent} sent, ${e.failed} failed (${e.audience}).`, ref: e.id, severity: 'warn' }),
  });

  /* ---------------- limits: reset a user's usage counters ---------------- */
  app.post('/api/admin2/limits/reset-usage', (req, res) => {
    const actor = guard(req, res, 'manage'); if (!actor) return;
    const t = findUserByUsername(String(req.body?.username || '').replace(/^@/, '').trim());
    if (!t) return res.status(404).json({ error: 'User not found.' });
    const had = resetUsageFor(t.id);
    try { recordAuditLog({ category: 'admin', action: 'LIMIT_USAGE_RESET', actor: actor.username, target: t.username, detail: 'Reset plan-limit counters' } as any); } catch {}
    res.json({ ok: true, message: had ? `Limit counters reset for @${t.username}` : `@${t.username} has no counters yet`, usage: usageSummary(t.id) });
  });

  /* ---------------- quick user search ---------------- */
  app.get('/api/admin2/quick/users', (req, res) => {
    if (!guard(req, res)) return;
    const q = String(req.query.q || '').replace(/^@/, '').trim().toLowerCase();
    const now = Date.now();
    const out: any[] = [];
    for (const u of Object.values(store.users) as any[]) {
      const name = String(u.username || '').toLowerCase();
      const dn = String(u.displayName || '').toLowerCase();
      const em = String(u.email || u.googleEmail || '').toLowerCase();
      if (q && !(name.includes(q) || dn.includes(q) || em.includes(q))) continue;
      const sum = usageSummary(u.id);
      out.push({
        username: u.username, displayName: u.displayName || u.username, plan: planOf(u), banned: !!u.banned, isAdmin: hasAdminAccess(u), isRoot: isRootAdminAccount(u),
        emailOk: !!verifiedEmailOf(u), lastSeenAt: Number(u.lastSeenAt || 0), createdAt: Number(u.createdAt || 0),
        today: sum.today, tokensToday: Number(sum.today?.tokens || 0), seenAgo: u.lastSeenAt ? now - u.lastSeenAt : null,
      });
      if (out.length >= 400) break;
    }
    out.sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
    res.json({ ok: true, users: out.slice(0, 25), total: out.length });
  });

  /* ---------------- extra analytics ---------------- */
  app.get('/api/admin2/analytics2', (req, res) => {
    if (!guard(req, res)) return;
    const now = Date.now();
    const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
    const pc: any = store.platformConfig || {};
    const book: Record<string, any> = (pc.adminStats && pc.adminStats.days) || {};
    const tzKey = (t: number) => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t)); } catch { return new Date(t).toISOString().slice(0, 10); } };
    const keys: string[] = [];
    for (let i = days - 1; i >= 0; i--) keys.push(tzKey(now - i * DAY));
    const dauSeries = keys.map((k) => Number(book[k]?.dau) || 0);
    const chatSeries = keys.map((k) => Number(book[k]?.chat) || 0);
    let active1 = 0, active7 = 0, active30 = 0;
    const revenue: Record<string, { users: number; paying: number; admin: number; price: number; mrr: number }> = {
      free: { users: 0, paying: 0, admin: 0, price: PLAN_PRICES.free, mrr: 0 },
      pro: { users: 0, paying: 0, admin: 0, price: PLAN_PRICES.pro, mrr: 0 },
      ultimate: { users: 0, paying: 0, admin: 0, price: PLAN_PRICES.ultimate, mrr: 0 },
    };
    for (const u of Object.values(store.users) as any[]) {
      const seen = Number(u.lastSeenAt || 0);
      if (now - seen < DAY) active1++;
      if (now - seen < 7 * DAY) active7++;
      if (now - seen < 30 * DAY) active30++;
      const p = planOf(u);
      const r = revenue[p];
      r.users++;
      if (p !== 'free') { if (u.planSource === 'paypal' || u.paypalSubscriptionId) r.paying++; else r.admin++; }
    }
    for (const r of Object.values(revenue)) r.mrr = Math.round(r.paying * r.price * 100) / 100;
    const features: Record<string, number> = {};
    const names: Record<string, string> = { chat: 'Chat', image: 'Images', api: 'Developer API', lokicode: 'Lokizen Code', video: 'Video', eureka: 'Eureka', files: 'File analysis', search: 'Web search' };
    for (const k of keys) for (const f of Object.keys(names)) features[names[f]] = (features[names[f]] || 0) + (Number(book[k]?.[f]) || 0);
    const t = usageTotalsToday();
    const todayNames: Record<string, string> = { messagesDay: 'Chat messages', imagesDay: 'Images', videosDay: '(video)', model3dDay: '3D models', websiteGenDay: 'Sites', searchesDay: 'Web searches', uploadsDay: 'File uploads', filesDay: 'File analyses', voiceMinDay: 'Voice minutes', lokicodeDay: 'Code runs', visionDay: 'Vision', chessDay: 'Chess games' };
    const today: Record<string, number> = {};
    for (const [k, v] of Object.entries(todayNames)) if (t[k]) today[v.replace('(video)', 'Videos')] = Math.round(t[k] * 10) / 10;
    const modelReq: Record<string, number> = {};
    for (const k of keys) for (const [m, n] of Object.entries(book[k]?.models || {})) { const nm = publicModelName(m); modelReq[nm] = (modelReq[nm] || 0) + (n as number); }
    const calls = apiCallStats();
    const snap = aiSnapshot();
    const dayAgo = now - DAY;
    const ev = snap.events.filter((e) => e.at >= dayAgo);
    const reasons: Record<string, number> = {};
    for (const e of ev) { const r = String(e.reason || 'error').replace(/[0-9]{3,}/g, '#').slice(0, 40); reasons[r] = (reasons[r] || 0) + 1; }
    const avg = (f: (e: any) => number) => (ev.length ? Math.round(ev.reduce((a, e) => a + f(e), 0) / ev.length) : 0);
    res.json({
      ok: true, generatedAt: now, days: keys,
      dau: { series: dauSeries, today: active1, wau: active7, mau: active30, stickiness: active7 ? Math.round((active1 / active7) * 100) : 0 },
      messagesPerDay: chatSeries,
      topFeatures: features, todayUsage: today,
      modelUsage: { requests: modelReq, calls24h: calls.byModel, errors24h: calls.errors, calls: calls.calls, avgLatencyMs: calls.avgLatencyMs },
      failovers: {
        last24h: ev.length, avgDetectMs: avg((e) => e.detectMs), avgSwitchMs: avg((e) => e.switchMs), reasons,
        recent: snap.events.slice(0, 8).map((e) => ({ at: e.at, from: publicModelName(e.from, 'Model'), to: publicModelName(e.to, 'Model'), reason: String(e.reason || '').slice(0, 60), detectMs: e.detectMs, switchMs: e.switchMs })),
        cooldownMs: snap.cooldownMs,
      },
      revenue: { perPlan: revenue, mrr: Math.round(Object.values(revenue).reduce((a, r) => a + r.mrr, 0) * 100) / 100, currency: 'USD', note: 'Counts PayPal subscribers only. Plans granted by admins or events are shown but not billed.' },
    });
  });
}
