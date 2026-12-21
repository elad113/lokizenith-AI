/**
 * Admin panel v2 API (BUI-31). All routes are admin-only and validated on the server.
 * Writes go through persistStore() (debounced/async) to keep Firestore write volume low.
 */
import type express from 'express';
import { store, persistStore, findUserByUsername, recordAuditLog } from './store.ts';
import {
  hasAdminAccess,
  isRootAdminAccount,
  hasAdminModulePermission,
  getAccountAdminAccess,
  sanitizeAdminAccount,
  normalizeUsername,
  type AccountRecord,
} from '../utils/authQuota.ts';
import {
  verifiedEmailOf,
  issueEmailConfirmation,
  sendPendingEmailConfirmation,
  adminSendPasswordReset,
  adminValidEmail,
} from './accountSecurity.ts';
import { mailConfigured, mailFromAddress } from './mailer.ts';
import {
  getConfiguredKeyChainSummary,
  getProviderHealthStats,
  buildProviderChainCandidates,
  streamKeyedProviderOnce,
  PROVIDER_CHAIN_SPECS,
} from './aiKeyChain.ts';

type Helpers = {
  getAuthUser: (req: express.Request) => AccountRecord | undefined | null;
  isOnline: (userId: string) => boolean;
  sendToUser: (userId: string, payload: any) => void;
  pushAdminOverviewToAdmins: () => void;
};

const TZ = 'Asia/Jerusalem';
const SENSITIVE = /pass|token|secret|code$|otp/i;

function dayKey(ts: number): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

function canManage(user: AccountRecord): boolean {
  return isRootAdminAccount(user) || getAccountAdminAccess(user).accessLevel === 'full' || hasAdminModulePermission(user, 'directory');
}

function convStats(userId: string) {
  const uData: any = (store as any).userData?.[userId];
  const convs = Array.isArray(uData?.convs) ? uData.convs : [];
  let messages = 0;
  for (const c of convs) messages += Array.isArray(c?.messages) ? c.messages.length : 0;
  const code = Array.isArray(uData?.codeHistory) ? uData.codeHistory.length : 0;
  return { convCount: convs.length, messageCount: messages, codeCount: code };
}

function ticketsBook(): Record<string, any> {
  const t = (store.platformConfig as any)?.supportTickets;
  return t && typeof t === 'object' ? t : {};
}

export function leanUser(u: AccountRecord, online: boolean, now = Date.now()) {
  const s: any = sanitizeAdminAccount(u, now);
  const anyU: any = u;
  const email = String(anyU.email || anyU.googleEmail || '').trim();
  return {
    id: u.id,
    username: u.username,
    displayName: s.displayName || u.username,
    avatarUrl: s.avatarUrl || null,
    email: email || null,
    emailConfirmed: !!verifiedEmailOf(u),
    pendingEmail: anyU.pendingEmail || null,
    plan: s.effectivePlan || s.plan || 'free',
    planName: s.planName || null,
    planTag: s.planTag || null,
    planPermanent: !!s.planPermanent,
    planExpiresAt: s.planExpiresAt || null,
    planSource: s.planSource || null,
    isAdmin: !!s.isAdmin,
    isRootAdmin: !!s.isRootAdmin,
    adminAccessLevel: s.adminAccessLevel || 'none',
    banned: !!s.banInfo?.banned,
    banInfo: s.banInfo || null,
    isUnlimited: !!s.isUnlimited,
    tokensRemaining: s.tokensRemaining ?? null,
    totalTokensUsed: s.totalTokensUsed || 0,
    createdAt: anyU.createdAt || 0,
    lastSeenAt: online ? now : anyU.lastSeenAt || 0,
    online,
    authProvider: anyU.authProvider || (anyU.googleEmail ? 'google' : 'password'),
    hasNote: !!String(anyU.adminNote || '').trim(),
  };
}

export function registerAdminAuditMiddleware(app: express.Express, getAuthUser: Helpers['getAuthUser']): void {
  // Records every successful admin POST in the audit log (debounced persistence, no sync waits).
  const SKIP = /\/(ai-analyst|maintenance\/ai-draft|events\/ai-generate|vault\/cloud-payload)$/;
  app.use((req, res, next) => {
    if (req.method !== 'POST' || !/^\/api\/(admin|admin2)\//.test(req.path) || SKIP.test(req.path)) return next();
    const startedAt = Date.now();
    res.on('finish', () => {
      if (res.statusCode >= 300) return;
      // Skip when the route already wrote its own audit entry for this request.
      const top = (store.auditLogs || [])[0];
      if (top && top.ts >= startedAt) return;
      try {
        const actor = getAuthUser(req);
        if (!actor) return;
        const body: any = req.body || {};
        const target = String(body.username || body.targetUsername || body.code || req.params?.id || '').slice(0, 60) || undefined;
        const detail = Object.keys(body)
          .filter((k) => !SENSITIVE.test(k) && k !== 'username')
          .slice(0, 8)
          .map((k) => `${k}=${String(typeof body[k] === 'object' ? JSON.stringify(body[k]) : body[k]).slice(0, 60)}`)
          .join(', ');
        recordAuditLog({
          category: 'admin',
          action: req.path.replace(/^\/api\/(admin2?)\//, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_'),
          actor: actor.username,
          target,
          detail: detail || req.path,
        });
      } catch {
        /* best-effort */
      }
    });
    next();
  });
}

export function registerAdminV2Routes(app: express.Express, h: Helpers): void {
  const guard = (req: express.Request, res: express.Response, write = false): AccountRecord | null => {
    const user = h.getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    }
    if (!hasAdminAccess(user) && !isRootAdminAccount(user)) {
      res.status(403).json({ error: 'Admin access required.' });
      return null;
    }
    if (write && !canManage(user)) {
      res.status(403).json({ error: 'You need Directory or Full admin access for this action.' });
      return null;
    }
    return user;
  };
  const protectRoot = (actor: AccountRecord, target: AccountRecord, res: express.Response): boolean => {
    if (isRootAdminAccount(target) && !isRootAdminAccount(actor)) {
      res.status(403).json({ error: 'Only the root owner can change the root account.' });
      return false;
    }
    return true;
  };

  app.get('/api/admin2/users', (req, res) => {
    if (!guard(req, res)) return;
    const now = Date.now();
    const users = Object.values(store.users).map((u) => ({ ...leanUser(u, h.isOnline(u.id), now), ...convStats(u.id) }));
    res.json({ ok: true, users, generatedAt: now });
  });

  app.get('/api/admin2/user/:username', (req, res) => {
    if (!guard(req, res)) return;
    const target = findUserByUsername(String(req.params.username || ''));
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const now = Date.now();
    const anyT: any = target;
    const tickets = Object.values(ticketsBook())
      .filter((t: any) => t && t.userId === target.id)
      .sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((t: any) => ({ id: t.id, status: t.status, problem: t.problem, category: t.category, updatedAt: t.updatedAt, messages: Array.isArray(t.messages) ? t.messages.length : 0 }));
    const audit = (store.auditLogs || []).filter((l) => l.target && String(l.target).toLowerCase() === target.username.toLowerCase()).slice(0, 25);
    const sessions = Object.values((store as any).sessions || {}).filter((s: any) => s && s.userId === target.id).length;
    res.json({
      ok: true,
      user: {
        ...leanUser(target, h.isOnline(target.id), now),
        ...convStats(target.id),
        adminNote: String(anyT.adminNote || ''),
        adminPermissions: anyT.adminPermissions || [],
        starkAuthorized: !!anyT.starkAuthorized,
        loginCount: anyT.loginCount || 1,
        totalTimeSeconds: anyT.totalTimeSeconds || 0,
        deviceInfo: anyT.deviceInfo || null,
        activeSessions: sessions,
      },
      tickets,
      audit,
    });
  });

  app.post('/api/admin2/user/note', (req, res) => {
    const actor = guard(req, res, true);
    if (!actor) return;
    const target = findUserByUsername(String(req.body?.username || ''));
    if (!target) return res.status(404).json({ error: 'User not found.' });
    (target as any).adminNote = String(req.body?.note || '').slice(0, 2000);
    (target as any).adminNoteBy = actor.username;
    (target as any).adminNoteAt = Date.now();
    persistStore();
    res.json({ ok: true, note: (target as any).adminNote });
  });

  app.post('/api/admin2/user/edit', async (req, res) => {
    const actor = guard(req, res, true);
    if (!actor) return;
    const target = findUserByUsername(String(req.body?.username || ''));
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (!protectRoot(actor, target, res)) return;
    const changes: string[] = [];
    const newName = String(req.body?.newUsername || '').trim();
    if (newName && newName !== target.username) {
      const norm = normalizeUsername(newName);
      if (!norm.valid) return res.status(400).json({ error: norm.error || 'Invalid username.' });
      const taken = findUserByUsername(norm.username);
      if (taken && taken.id !== target.id) return res.status(400).json({ error: 'That username is already taken.' });
      target.username = norm.username;
      (target as any).usernameLower = norm.usernameLower;
      changes.push('username');
    }
    let emailNote = '';
    if (req.body?.email !== undefined) {
      const raw = String(req.body.email || '').trim();
      if (!raw) {
        (target as any).email = '';
        (target as any).emailVerified = false;
        (target as any).pendingEmail = null;
        changes.push('email removed');
      } else {
        const em = adminValidEmail(raw);
        if (!em) return res.status(400).json({ error: 'That email address is not valid.' });
        const owner = Object.values(store.users).find((u) => u.id !== target.id && verifiedEmailOf(u) === em);
        if (owner) return res.status(400).json({ error: 'Another account already uses that email.' });
        if (req.body?.markConfirmed && isRootAdminAccount(actor)) {
          (target as any).email = em;
          (target as any).emailVerified = true;
          (target as any).pendingEmail = null;
          changes.push('email set (confirmed by root)');
        } else {
          const issued = issueEmailConfirmation(target, em, req);
          changes.push('email pending confirmation');
          if (issued) {
            void sendPendingEmailConfirmation(target, issued.url).catch(() => false);
            emailNote = 'A confirmation email was sent to the new address.';
          }
        }
      }
    }
    if (!changes.length) return res.status(400).json({ error: 'Nothing to change.' });
    persistStore();
    try { h.sendToUser(target.id, { type: 'account:refresh' }); } catch {}
    h.pushAdminOverviewToAdmins();
    res.json({ ok: true, changes, note: emailNote, user: leanUser(target, h.isOnline(target.id)) });
  });

  app.post('/api/admin2/user/send-reset', async (req, res) => {
    const actor = guard(req, res, true);
    if (!actor) return;
    const target = findUserByUsername(String(req.body?.username || ''));
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (!protectRoot(actor, target, res)) return;
    const out = await adminSendPasswordReset(target, req);
    if (!out.ok) return res.status(400).json({ error: out.error });
    res.json({ ok: true, message: 'Password reset email sent.' });
  });

  app.post('/api/admin2/user/resend-confirm', async (req, res) => {
    const actor = guard(req, res, true);
    if (!actor) return;
    const target = findUserByUsername(String(req.body?.username || ''));
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (verifiedEmailOf(target)) return res.status(400).json({ error: 'This email is already confirmed.' });
    const pending = String((target as any).pendingEmail || (target as any).email || '').trim();
    if (!pending) return res.status(400).json({ error: 'This user has not added an email yet.' });
    if (!mailConfigured()) return res.status(400).json({ error: 'Email sending is not configured on the server.' });
    const issued = issueEmailConfirmation(target, pending, req);
    if (!issued) return res.status(400).json({ error: 'The saved email address is not valid.' });
    persistStore();
    const ok = await sendPendingEmailConfirmation(target, issued.url).catch(() => false);
    if (!ok) return res.status(502).json({ error: 'The email provider did not accept the message.' });
    res.json({ ok: true, message: 'Confirmation email sent.' });
  });

  app.get('/api/admin2/health', (req, res) => {
    if (!guard(req, res)) return;
    const now = Date.now();
    const today = dayKey(now);
    const days: Record<string, number> = {};
    for (let i = 13; i >= 0; i--) days[dayKey(now - i * 86400000)] = 0;
    let signupsToday = 0;
    let online = 0;
    let messages = 0;
    let confirmed = 0;
    for (const u of Object.values(store.users)) {
      const c = (u as any).createdAt || 0;
      const k = c ? dayKey(c) : '';
      if (k in days) days[k] += 1;
      if (k === today) signupsToday += 1;
      if (h.isOnline(u.id)) online += 1;
      if (verifiedEmailOf(u)) confirmed += 1;
      messages += convStats(u.id).messageCount;
    }
    const tickets = Object.values(ticketsBook());
    const ticketCounts: Record<string, number> = {};
    let ticketEmails = 0;
    for (const t of tickets as any[]) {
      ticketCounts[t.status] = (ticketCounts[t.status] || 0) + 1;
      ticketEmails += Number(t.mailSeq) || 0;
    }
    const summary: any = getConfiguredKeyChainSummary();
    const stats = getProviderHealthStats();
    const providers = (summary.providers || []).map((p: any) => ({
      id: p.id,
      name: p.name,
      configuredKeys: p.configuredKeys,
      hotKeys: p.hotKeys,
      fastModel: p.models?.fast,
      ...(stats[p.id] || {}),
    }));
    res.json({
      ok: true,
      generatedAt: now,
      users: { total: Object.keys(store.users).length, online, signupsToday, confirmedEmails: confirmed, signupsByDay: days },
      messages,
      providers,
      mail: { configured: mailConfigured(), from: mailConfigured() ? mailFromAddress() : null, ticketEmailsSent: ticketEmails },
      tickets: { total: tickets.length, byStatus: ticketCounts },
      maintenance: !!(store.platformConfig as any)?.maintenanceMode,
    });
  });

  let lastPing = 0;
  app.post('/api/admin2/health/ping', async (req, res) => {
    const actor = guard(req, res, true);
    if (!actor) return;
    const now = Date.now();
    if (now - lastPing < 20000) return res.status(429).json({ error: 'Please wait a few seconds between provider tests.' });
    lastPing = now;
    const ids = PROVIDER_CHAIN_SPECS.map((s) => s.id);
    const results = await Promise.all(
      ids.map(async (id) => {
        const cand = buildProviderChainCandidates({ purpose: 'fast', onlyProviders: [id], includeProtocols: ['gemini', 'openai', 'anthropic'] } as any)[0];
        if (!cand) return { id, ok: false, skipped: true, ms: 0 };
        const t0 = Date.now();
        const r = await streamKeyedProviderOnce({
          candidate: cand,
          messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
          maxTokens: 8,
          temperature: 0,
          firstTokenTimeoutMs: 6000,
          totalTimeoutMs: 9000,
          onDelta: () => {},
        }).catch(() => ({ ok: false, status: 0 } as any));
        return { id, ok: !!r.ok, status: r.status || (r.ok ? 200 : 0), ms: Date.now() - t0, model: r.model || cand.model };
      })
    );
    res.json({ ok: true, results });
  });
}
