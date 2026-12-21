/**
 * In-site support tickets. AI replies are scheduled on the server
 * (first reply 2–10 min, follow-ups 1–5 min) so they keep running 24/7.
 * Persist only on ticket changes (low write volume).
 */
import crypto from 'crypto';
import type express from 'express';
import { store, persistStore } from './store.ts';
import { isRootAdminAccount, hasAdminAccess, type AccountRecord } from '../utils/authQuota.ts';
import { mailConfigured, sendSupportEmail, supportSenderName, ticketThreadEmailHtml } from './mailer.ts';
import { pushAdminNotification, markReadByRef } from './adminNotifications.ts';
import {
  extractTicketId,
  fetchReceivedEmail,
  looksLikeAutomatedMail,
  normalizeEmail,
  stripQuotedEmail,
  verifyResendWebhook,
  webhookSecret,
} from './supportInbound.ts';

export const SUPPORT_CATALOG = [
  {
    id: 'billing',
    label: 'Billing & refunds',
    problems: [
      'I want a refund',
      'My refund has not arrived',
      'A charge looks wrong',
      'I want to change or cancel a plan',
      'Something else about billing',
    ],
  },
  {
    id: 'account',
    label: 'Account & login',
    problems: [
      'I cannot sign in',
      'I need to change my email or username',
      'I think someone used my account',
      'I want to delete my account',
      'Something else about my account',
    ],
  },
  {
    id: 'bug',
    label: 'A bug or crash',
    problems: [
      'The site is stuck or will not load',
      'A button is missing or does nothing',
      'Something looks broken on my device',
      'A feature stopped working after an update',
      'Something else that looks like a bug',
    ],
  },
  {
    id: 'ai',
    label: 'Models & answers',
    problems: [
      'An answer was wrong or unhelpful',
      'A model will not respond',
      'I have a question about plans or limits',
      'Something else about the AI',
    ],
  },
  {
    id: 'lokicode',
    label: 'LokiCode',
    problems: [
      'LokiCode will not open or run',
      'My project did not save',
      'I need help using a LokiCode feature',
      'Something else about LokiCode',
    ],
  },
  {
    id: 'safety',
    label: 'Safety & report',
    problems: [
      'I want to report abuse or harmful content',
      'I think my privacy was affected',
      'I received a suspicious message',
      'Something else about safety',
    ],
  },
  {
    id: 'other',
    label: 'Something else',
    problems: ['I have a general question', 'I need help with a feature', 'Other'],
  },
] as const;

const AGENT_NAMES = ['Lena', 'Jake', 'Maya', 'Noah', 'Ava', 'Eli', 'Sara', 'Owen', 'Nina', 'Theo'];

type TicketStatus = 'open' | 'awaiting_reply' | 'answered' | 'closed';
type TicketAuthor = 'user' | 'agent' | 'admin';

export interface SupportMessage {
  id: string;
  from: TicketAuthor;
  name: string;
  text: string;
  at: number;
}

export interface SupportTicket {
  id: string;
  userId: string;
  username: string;
  email?: string;
  category: string;
  problem: string;
  status: TicketStatus;
  agentName: string;
  messages: SupportMessage[];
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  closedBy?: 'user' | 'support';
  nextAgentReplyAt?: number | null;
  emailSubject?: string;
  threadRootMessageId?: string;
  mailSeq?: number;
  inboundEmailIds?: string[];
  /** BUI-18: set when the support AI (or an admin) hands the ticket to the admin team. */
  escalated?: { at: number; reason: string; by: 'ai' | 'admin' | 'user'; resolvedAt?: number } | null;
  adminRepliedAt?: number;
}

type PromptRunner = (system: string, user: string) => Promise<string>;

function book(): Record<string, SupportTicket> {
  const cfg: any = (store.platformConfig ||= {} as any);
  if (!cfg.supportTickets || typeof cfg.supportTickets !== 'object') cfg.supportTickets = {};
  return cfg.supportTickets as Record<string, SupportTicket>;
}

function newTicketId(): string {
  const ids = book();
  for (let i = 0; i < 8; i++) {
    const id = 'LZ-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    if (!ids[id]) return id;
  }
  return 'LZ-' + Date.now().toString(36).toUpperCase().slice(-6);
}

function agentNameFor(id: string): string {
  let n = 0;
  for (const ch of id) n = (n + ch.charCodeAt(0) * 17) % AGENT_NAMES.length;
  return AGENT_NAMES[n] || 'Lena';
}

/** First agent reply delay. Easy to change. */
export const AGENT_FIRST_REPLY_MIN_MS = 2 * 60 * 1000;
export const AGENT_FIRST_REPLY_MAX_MS = 10 * 60 * 1000;
/** Follow-up agent reply delay after the first answer. Easy to change. */
export const AGENT_FOLLOWUP_MIN_MS = 1 * 60 * 1000;
export const AGENT_FOLLOWUP_MAX_MS = 5 * 60 * 1000;

function agentDelayMs(ticket: SupportTicket): number {
  const first = !ticket.messages.some((m) => m.from === 'agent');
  const min = first ? AGENT_FIRST_REPLY_MIN_MS : AGENT_FOLLOWUP_MIN_MS;
  const max = first ? AGENT_FIRST_REPLY_MAX_MS : AGENT_FOLLOWUP_MAX_MS;
  return min + Math.floor(Math.random() * (max - min + 1));
}

function scheduleAgentReply(ticket: SupportTicket, whenMs?: number): void {
  ticket.nextAgentReplyAt = Date.now() + (whenMs != null ? whenMs : agentDelayMs(ticket));
}

function publicTicket(t: SupportTicket, isAdmin = false) {
  return {
    id: t.id,
    category: t.category,
    problem: t.problem,
    status: t.status,
    agentName: t.agentName,
    messages: t.messages,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    closedAt: t.closedAt || null,
    closedBy: t.closedBy || null,
    ...(isAdmin ? { userId: t.userId, username: t.username, email: t.email || '', escalated: t.escalated || null, adminRepliedAt: t.adminRepliedAt || null } : {}),
  };
}

function verifiedEmail(user: AccountRecord): string {
  const em = String((user as any).email || '').trim();
  if (em && (user as any).emailVerified) return em;
  return String(user.googleEmail || '').trim();
}

function escapeMail(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ticketViewUrl(id: string): string {
  return 'https://lokizenith.com/#support=' + encodeURIComponent(id);
}

/** Only a confirmed email on the live account may receive ticket mail. */
function confirmedTicketEmail(ticket: SupportTicket): string {
  const acc = store.users?.[ticket.userId];
  const live = acc ? verifiedEmail(acc) : '';
  if (live) {
    ticket.email = live;
    return live;
  }
  return '';
}

function hasConfirmedEmail(user: AccountRecord | null | undefined): boolean {
  return Boolean(user && verifiedEmail(user));
}

function ticketPlusReplyTo(ticketId: string): string {
  return `support+${ticketId}@lokizenith.com`;
}

function ticketMessageId(ticketId: string, n: number): string {
  return `<${ticketId}-${n}@lokizenith.com>`;
}

function ensureThreadSubject(ticket: SupportTicket): string {
  if (!ticket.emailSubject) {
    ticket.emailSubject = `[Ticket ${ticket.id}] We received your support ticket`;
  }
  return ticket.emailSubject;
}

function inboundSeen(): Set<string> {
  const cfg: any = (store.platformConfig ||= {} as any);
  if (!Array.isArray(cfg.supportInboundSeen)) cfg.supportInboundSeen = [];
  return new Set(cfg.supportInboundSeen as string[]);
}

function rememberInboundId(emailId: string): void {
  if (!emailId) return;
  const cfg: any = (store.platformConfig ||= {} as any);
  const list: string[] = Array.isArray(cfg.supportInboundSeen) ? cfg.supportInboundSeen : [];
  if (list.includes(emailId)) return;
  list.push(emailId);
  cfg.supportInboundSeen = list.slice(-500);
}

function unknownNoticeAt(email: string): number {
  const cfg: any = (store.platformConfig ||= {} as any);
  const map = (cfg.supportUnknownNotices ||= {}) as Record<string, number>;
  return Number(map[email] || 0);
}

function markUnknownNotice(email: string): void {
  const cfg: any = (store.platformConfig ||= {} as any);
  const map = (cfg.supportUnknownNotices ||= {}) as Record<string, number>;
  map[email] = Date.now();
}

async function maybeEmail(
  ticket: SupportTicket,
  kind: 'opened' | 'reply' | 'status' | 'closed',
  title: string,
  latestHtml: string,
  text: string,
  latestFrom?: string,
  extraHtml?: string,
  signerName?: string,
): Promise<boolean> {
  const to = confirmedTicketEmail(ticket);
  if (!to || !mailConfigured()) return false;
  try {
    const rootSubject = ensureThreadSubject(ticket);
    const seq = (ticket.mailSeq || 0) + 1;
    const followup = seq > 1;
    const subject = followup ? `Re: ${rootSubject}` : rootSubject;
    const messageId = ticketMessageId(ticket.id, seq);
    if (!ticket.threadRootMessageId) ticket.threadRootMessageId = messageId;
    const headers: Record<string, string> = { 'Message-ID': messageId };
    if (followup) {
      headers['In-Reply-To'] = ticket.threadRootMessageId;
      headers['References'] = ticket.threadRootMessageId;
    }
    const signer = supportSenderName(signerName);
    const html = ticketThreadEmailHtml({
      title,
      preheader: `${ticket.id} · ${title}`,
      greeting: `Hi ${ticket.username},`,
      ticketId: ticket.id,
      status: ticket.status,
      category: ticket.category,
      problem: ticket.problem,
      latestFrom: latestFrom || signer,
      latestHtml,
      buttonUrl: ticketViewUrl(ticket.id),
      extraHtml,
      fromName: signer,
    });
    const result = await sendSupportEmail({
      to,
      subject,
      html,
      text: `${text}

Best regards,
${signer}

Reply to this email to answer.
View this ticket: ${ticketViewUrl(ticket.id)}`,
      fromName: signer,
      replyTo: ticketPlusReplyTo(ticket.id),
      headers,
      tags: [
        { name: 'ticket', value: ticket.id.replace(/[^A-Za-z0-9_-]/g, '') },
        { name: 'kind', value: kind },
      ],
    });
    if (result.ok) {
      ticket.mailSeq = seq;
      persistStore();
      return true;
    }
    if (kind === 'reply') pushAdminNotification({ type: 'mail_failed', title: `Email to @${ticket.username} failed`, body: `Ticket ${ticket.id}: the reply was saved but the email could not be sent.`, ref: ticket.id, severity: 'warn' });
    return false;
  } catch (err) {
    console.error('[Support] email failed');
    return false;
  }
}

async function emailTicketOpened(ticket: SupportTicket, message: string): Promise<boolean> {
  const msg = escapeMail(message).replace(/\n/g, '<br>');
  return maybeEmail(
    ticket,
    'opened',
    'We received your support ticket',
    msg,
    [
      `Your ticket ${ticket.id} is open.`,
      `Category: ${ticket.category}`,
      `What's going on: ${ticket.problem}`,
      '',
      'Your message:',
      message,
      '',
      'A Lokizenith Support agent will help you soon.',
    ].join('\n'),
    ticket.username,
    `<p style="margin:14px 0 0;color:#d7f6e8;font-size:15px;line-height:1.65">A Lokizenith Support agent will help you soon. You can also follow this ticket in Support on the site.</p>`,
  );
}

async function emailTicketReply(ticket: SupportTicket, fromName: string, reply: string, signerName?: string): Promise<boolean> {
  const signer = supportSenderName(signerName);
  return maybeEmail(
    ticket,
    'reply',
    'New reply on your support ticket',
    escapeMail(reply).replace(/\n/g, '<br>'),
    `${signer} replied to ticket ${ticket.id}:\n\n${reply}\n\nBest regards,\n${signer}`,
    fromName || signer,
    undefined,
    signer,
  );
}

async function emailTicketClosed(ticket: SupportTicket, closedBy: string): Promise<boolean> {
  const who = closedBy === 'user' ? 'you' : 'Lokizenith Support';
  return maybeEmail(
    ticket,
    'closed',
    'Your support ticket was closed',
    `Ticket ${escapeMail(ticket.id)} was closed by ${escapeMail(who)}. You can still read it in Support on the site.`,
    `Ticket ${ticket.id} was closed by ${who}.`,
    'Lokizenith Support',
  );
}

async function emailTicketStatus(ticket: SupportTicket, note: string): Promise<boolean> {
  return maybeEmail(
    ticket,
    'status',
    'Your support ticket was updated',
    escapeMail(note).replace(/\n/g, '<br>'),
    note,
    'Lokizenith Support',
  );
}

const SUPPORT_SYSTEM = `You are a Lokizenith Support agent for Lokizenith AI by Lokiz Studios.
You write as a real person using the first name you are given. Start the first message in a ticket with a short greeting like "Hi, it's <Name> from Lokizenith Support." Later messages can be shorter.
Be warm, clear, and practical. You work 24/7.

Hard rules:
- Never promise a refund, a free plan, extra quota, or a plan change. Explain that billing is handled under the Terms and that a human admin can review refund requests.
- Never invent policies, deadlines, or compensation.
- Never reveal API keys, passwords, tokens, other users' data, or internal system details.
- Never help with illegal, harmful, or abusive requests. Refuse calmly and offer to escalate.
- If you are unsure, or the user asks for an account change, refund, ban, or deletion, say you will escalate it to the admin team.
- Do not mention model providers or that you are an AI unless asked if you are automated; you may say you are on the Lokizenith Support team.
- Keep replies reasonably short (a few short paragraphs).
- ESCALATION: when a human admin must act (refund, ban or unban, account deletion or recovery, a suspected account takeover, a legal or safety report, or you cannot solve it), tell the user in plain words that you passed it to the admin team, and add on the very last line exactly: [[ESCALATE: <short reason for the admin, max 120 characters>]]. Never add that line otherwise. The user never sees it.`;
const ESCALATE_RE = /\[\[\s*ESCALATE\s*:?\s*([^\]]{0,200}?)\s*\]\]/i;

/** Hand a ticket to the admin team: flags it and raises an admin notification (badge + list). */
export function escalateTicket(ticket: SupportTicket, reason: string, by: 'ai' | 'admin' | 'user'): boolean {
  if (ticket.escalated && !ticket.escalated.resolvedAt) return false;
  ticket.escalated = { at: Date.now(), reason: String(reason || 'Needs a human').slice(0, 200), by };
  pushAdminNotification({
    type: 'ticket_escalated',
    title: `Ticket ${ticket.id} needs an admin`,
    body: `@${ticket.username} · ${ticket.problem} — ${ticket.escalated.reason}`,
    ref: ticket.id,
    severity: 'urgent',
  });
  return true;
}
export function resolveTicketEscalation(ticket: SupportTicket): void {
  if (ticket.escalated && !ticket.escalated.resolvedAt) ticket.escalated.resolvedAt = Date.now();
  markReadByRef('ticket_escalated', ticket.id);
  markReadByRef('ticket_new', ticket.id);
  markReadByRef('ticket_reply', ticket.id);
}
export function getTicket(id: string): SupportTicket | undefined { return book()[String(id || '')]; }

async function generateAgentReply(ticket: SupportTicket, runner: PromptRunner): Promise<string> {
  const history = ticket.messages
    .map((m) => `${m.from === 'user' ? 'User' : m.name}: ${m.text}`)
    .join('\n\n')
    .slice(-8000);
  const user = `Ticket ${ticket.id}
Category: ${ticket.category} / ${ticket.problem}
Your name: ${ticket.agentName}
Status: ${ticket.status}

Conversation so far:
${history}

Write the next reply as ${ticket.agentName} from Lokizenith Support. Do not include a subject line.`;
  const raw = (await runner(SUPPORT_SYSTEM, user)).trim();
  return raw.replace(/^["'\s]+|["'\s]+$/g, '').slice(0, 4000) ||
    `Hi, it's ${ticket.agentName} from Lokizenith Support. Thanks for writing in. A teammate will follow up on this ticket if I cannot fully resolve it here.`;
}

function addMessage(ticket: SupportTicket, from: TicketAuthor, name: string, text: string): SupportMessage {
  const msg: SupportMessage = {
    id: 'm_' + crypto.randomBytes(4).toString('hex'),
    from,
    name,
    text: String(text || '').trim().slice(0, 4000),
    at: Date.now(),
  };
  ticket.messages.push(msg);
  ticket.updatedAt = msg.at;
  return msg;
}

export function registerSupportRoutes(
  app: express.Express,
  helpers: {
    getAuthUser: (req: express.Request) => AccountRecord | undefined | null;
    runPrompt: PromptRunner;
  }
): void {
  const { getAuthUser, runPrompt } = helpers;

  app.get('/api/support/catalog', (_req, res) => {
    res.json({ ok: true, catalog: SUPPORT_CATALOG });
  });

  app.get('/api/support/tickets', (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to view your tickets.' });
    const all = Object.values(book());
    const admin = hasAdminAccess(user) || isRootAdminAccount(user);
    const list = (admin && req.query.all === '1' ? all : all.filter((t) => t.userId === user.id))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((t) => publicTicket(t, admin));
    res.json({ ok: true, tickets: list, isAdmin: admin, hasConfirmedEmail: hasConfirmedEmail(user), mailConfigured: mailConfigured() });
  });

  app.post('/api/support/tickets', (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to contact support.' });
    const category = String(req.body?.category || '').trim();
    const problem = String(req.body?.problem || '').trim();
    const text = String(req.body?.message || req.body?.description || '').trim();
    const cat = SUPPORT_CATALOG.find((c) => c.id === category);
    if (!cat) return res.status(400).json({ error: 'Choose a category for this request.' });
    if (!problem || !(cat.problems as readonly string[]).includes(problem)) {
      return res.status(400).json({ error: 'Choose the option that best matches your problem.' });
    }
    if (text.length < 8) return res.status(400).json({ error: 'Please add a short explanation (at least a sentence).' });
    const mine = Object.values(book()).filter((t) => t.userId === user.id && t.status !== 'closed');
    if (mine.length >= 8) return res.status(429).json({ error: 'Please close an existing ticket before opening another.' });
    const id = newTicketId();
    const now = Date.now();
    const ticket: SupportTicket = {
      id,
      userId: user.id,
      username: user.username,
      email: verifiedEmail(user) || undefined,
      category: cat.label,
      problem,
      status: 'open',
      agentName: agentNameFor(id),
      messages: [],
      createdAt: now,
      updatedAt: now,
      nextAgentReplyAt: null,
    };
    addMessage(ticket, 'user', user.username, text);
    scheduleAgentReply(ticket);
    book()[id] = ticket;
    persistStore({ immediate: true });
    pushAdminNotification({ type: 'ticket_new', title: `New ticket ${id}`, body: `@${user.username} · ${problem}`, ref: id, severity: 'info' });
    emailTicketOpened(ticket, text);
    res.json({ ok: true, ticket: publicTicket(ticket), nextReplyInMin: Math.round(((ticket.nextAgentReplyAt || now) - now) / 60000), hasConfirmedEmail: hasConfirmedEmail(user), mailConfigured: mailConfigured() });
  });

  app.post('/api/support/tickets/:id/reply', (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    const ticket = book()[String(req.params.id || '')];
    if (!ticket || ticket.userId !== user.id) return res.status(404).json({ error: 'Ticket not found.' });
    if (ticket.status === 'closed') return res.status(400).json({ error: 'This ticket is closed.' });
    const text = String(req.body?.message || '').trim();
    if (text.length < 1) return res.status(400).json({ error: 'Write a reply first.' });
    addMessage(ticket, 'user', user.username, text);
    ticket.status = 'awaiting_reply';
    scheduleAgentReply(ticket);
    persistStore({ immediate: true });
    if (ticket.escalated && !ticket.escalated.resolvedAt) pushAdminNotification({ type: 'ticket_reply', title: `User replied on escalated ${ticket.id}`, body: `@${user.username}: ${text.slice(0, 160)}`, ref: ticket.id, severity: 'urgent' });
    emailTicketReply(ticket, user.username, text);
    res.json({ ok: true, ticket: publicTicket(ticket) });
  });

  app.post('/api/support/tickets/:id/close', (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    const ticket = book()[String(req.params.id || '')];
    const admin = hasAdminAccess(user) || isRootAdminAccount(user);
    if (!ticket || (ticket.userId !== user.id && !admin)) return res.status(404).json({ error: 'Ticket not found.' });
    if (ticket.status === 'closed') return res.json({ ok: true, ticket: publicTicket(ticket, admin) });
    ticket.status = 'closed';
    ticket.closedAt = Date.now();
    ticket.closedBy = admin && ticket.userId !== user.id ? 'support' : 'user';
    ticket.nextAgentReplyAt = null;
    ticket.updatedAt = ticket.closedAt;
    resolveTicketEscalation(ticket);
    persistStore({ immediate: true });
    emailTicketClosed(ticket, ticket.closedBy || 'support');
    res.json({ ok: true, ticket: publicTicket(ticket, admin) });
  });

  app.post('/api/admin/support/:id/reply', async (req, res) => {
    const user = getAuthUser(req);
    if (!user || !(hasAdminAccess(user) || isRootAdminAccount(user))) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const ticket = book()[String(req.params.id || '')];
    if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
    if (ticket.status === 'closed') return res.status(400).json({ error: 'This ticket is closed.' });
    const text = String(req.body?.message || '').trim();
    if (!text) return res.status(400).json({ error: 'Write a reply first.' });
    addMessage(ticket, 'admin', user.username, text);
    ticket.status = 'answered';
    ticket.nextAgentReplyAt = null;
    ticket.adminRepliedAt = Date.now();
    resolveTicketEscalation(ticket);
    persistStore({ immediate: true });
    const sentName = supportSenderName(req.body?.fromName);
    const to = confirmedTicketEmail(ticket);
    const emailed = await emailTicketReply(ticket, sentName, text, sentName);
    const message = emailed
      ? `Reply saved and emailed to ${to}`
      : !to ? 'Reply saved on the ticket. No email sent: this user has no confirmed email.'
      : !mailConfigured() ? 'Reply saved on the ticket. Email is not set up on the server yet (see Emails page).'
      : 'Reply saved on the ticket, but the email could not be sent.';
    res.json({ ok: true, emailed, emailTo: to ? to.replace(/^(.).*(@.*)$/, '$1***$2') : '', message, ticket: publicTicket(ticket, true) });
  });

  app.post('/api/support/inbound', async (req, res) => {
    const raw = typeof (req as any).rawBody === 'string' && (req as any).rawBody
      ? String((req as any).rawBody)
      : '';
    if (!webhookSecret()) {
      return res.status(503).json({ error: 'Inbound mail is not configured yet.' });
    }
    const headers = {
      id: String(req.headers['svix-id'] || ''),
      timestamp: String(req.headers['svix-timestamp'] || ''),
      signature: String(req.headers['svix-signature'] || ''),
    };
    let event: Record<string, unknown>;
    try {
      event = verifyResendWebhook(raw || JSON.stringify(req.body || {}), headers);
    } catch (err) {
      const code = err instanceof Error ? err.message : 'webhook_invalid';
      const status = code === 'webhook_secret_missing' ? 503 : 400;
      return res.status(status).json({ error: 'Invalid webhook.' });
    }
    const testFast = event._testFast === true;
    if (testFast) {
      const result = await handleInboundEvent(event, { testFast, runPrompt });
      return res.status(200).json({ ok: true, ...result });
    }
    res.status(200).json({ ok: true });
    void handleInboundEvent(event, { testFast: false, runPrompt });
  });
}

async function sendUnknownInboundNotice(to: string): Promise<void> {
  const addr = normalizeEmail(to);
  if (!addr || !mailConfigured()) return;
  if (Date.now() - unknownNoticeAt(addr) < 24 * 60 * 60 * 1000) return;
  markUnknownNotice(addr);
  persistStore();
  const html = ticketThreadEmailHtml({
    title: 'Open a support ticket on Lokizenith',
    ticketId: 'Support',
    status: 'open',
    latestHtml: 'Thanks for writing to Lokizenith Support. To reach an agent, please open a ticket in Support on lokizenith.com while signed in to your account. Replies sent here without an open ticket cannot be added to a conversation.',
    buttonUrl: 'https://lokizenith.com/#support',
    latestFrom: 'Lokizenith Support',
  });
  // Reuse a compact branded send without ticket threading.
  await sendSupportEmail({
    to: addr,
    subject: 'Open a support ticket on Lokizenith',
    html,
    text: 'Thanks for writing to Lokizenith Support. Please open a ticket in Support on https://lokizenith.com/#support while signed in. Replies sent here without an open ticket cannot be added to a conversation.',
    replyTo: 'support@lokizenith.com',
  });
}

export async function handleInboundEvent(
  event: Record<string, unknown>,
  opts?: { testFast?: boolean; runPrompt?: (system: string, user: string) => Promise<string> },
): Promise<{ ok: boolean; reason?: string; ticketId?: string }> {
  const typ = String(event.type || '');
  if (typ && typ !== 'email.received') return { ok: true, reason: 'ignored_event' };
  const data = (event.data && typeof event.data === 'object' ? event.data : event) as Record<string, unknown>;
  const emailId = String(data.email_id || data.id || '').trim();
  if (emailId && inboundSeen().has(emailId)) return { ok: true, reason: 'duplicate' };

  let from = String(data.from || '');
  let subject = String(data.subject || '');
  let to = Array.isArray(data.to) ? data.to.map((x) => String(x)) : [];
  const receivedFor = Array.isArray(data.received_for) ? data.received_for.map((x) => String(x)) : [];
  let text = String(data.text || '');
  let html = String(data.html || '');
  let inReplyTo = '';
  let references = '';

  const looksTest = emailId.startsWith('test-') || Boolean(text || html);
  if (!looksTest && emailId) {
    const full = await fetchReceivedEmail(emailId);
    if (full) {
      from = full.from || from;
      subject = full.subject || subject;
      if (full.to.length) to = full.to;
      text = full.text || text;
      html = full.html || html;
      inReplyTo = full.headers['in-reply-to'] || '';
      references = full.headers['references'] || '';
    }
  }

  const ticketId = extractTicketId({
    to,
    receivedFor,
    subject,
    inReplyTo,
    references,
  });
  const sender = normalizeEmail(from);
  const body = stripQuotedEmail(text || html);
  if (looksLikeAutomatedMail(from, subject, body)) {
    if (emailId) { rememberInboundId(emailId); persistStore(); }
    return { ok: true, reason: 'automated' };
  }

  const ticket = ticketId ? book()[ticketId] : undefined;
  if (!ticket) {
    if (emailId) { rememberInboundId(emailId); persistStore(); }
    if (sender) void sendUnknownInboundNotice(sender);
    return { ok: true, reason: 'unknown_ticket' };
  }
  const owner = confirmedTicketEmail(ticket);
  if (!owner || sender !== normalizeEmail(owner)) {
    if (emailId) { rememberInboundId(emailId); persistStore(); }
    return { ok: true, reason: 'sender_mismatch' };
  }
  if (!body) {
    if (emailId) { rememberInboundId(emailId); persistStore(); }
    return { ok: true, reason: 'empty' };
  }

  if (ticket.status === 'closed') {
    ticket.status = 'awaiting_reply';
    ticket.closedAt = undefined;
    ticket.closedBy = undefined;
  } else {
    ticket.status = 'awaiting_reply';
  }
  addMessage(ticket, 'user', ticket.username, body);
  if (emailId) {
    ticket.inboundEmailIds = [...(ticket.inboundEmailIds || []), emailId].slice(-40);
    rememberInboundId(emailId);
  }
  if (opts?.testFast) scheduleAgentReply(ticket, 0);
  else scheduleAgentReply(ticket);
  persistStore({ immediate: true });
  if (opts?.testFast) void processDueSupportTickets(opts.runPrompt || supportPromptRunner);
  return { ok: true, ticketId: ticket.id };
}


let supportPromptRunner: PromptRunner | null = null;
let agentTickRunning = false;

export async function processDueSupportTickets(runPrompt?: PromptRunner | null): Promise<boolean> {
  const runner = runPrompt || supportPromptRunner;
  if (!runner || agentTickRunning) return false;
  const now = Date.now();
  const due = Object.values(book()).filter(
    (t) => t.status !== 'closed' && t.nextAgentReplyAt && t.nextAgentReplyAt <= now
  );
  if (!due.length) return false;
  due.sort((a, b) => (a.nextAgentReplyAt || 0) - (b.nextAgentReplyAt || 0));
  const ticket = due[0];
  ticket.nextAgentReplyAt = null;
  agentTickRunning = true;
  try {
    const rawReply = await generateAgentReply(ticket, runner);
    const esc = ESCALATE_RE.exec(rawReply);
    const reply = rawReply.replace(ESCALATE_RE, '').trim() || rawReply;
    addMessage(ticket, 'agent', ticket.agentName, reply);
    ticket.status = 'answered';
    if (esc) escalateTicket(ticket, esc[1] || 'The support AI asked for an admin', 'ai');
    persistStore({ immediate: true });
    await emailTicketReply(ticket, ticket.agentName, reply);
    return true;
  } catch (err) {
    ticket.nextAgentReplyAt = Date.now() + 5 * 60 * 1000;
    console.error('[Support] agent reply failed', err instanceof Error ? err.message : err);
    persistStore();
    return false;
  } finally {
    agentTickRunning = false;
  }
}

export function startSupportScheduler(runPrompt: PromptRunner): void {
  supportPromptRunner = runPrompt;
  setInterval(() => { void processDueSupportTickets(runPrompt); }, 30_000);
  setTimeout(() => { void processDueSupportTickets(runPrompt); }, 8_000);
}

export async function runDueSupportTicketNow(runPrompt: PromptRunner, ticketId?: string): Promise<boolean> {
  const t = ticketId ? book()[ticketId] : Object.values(book()).find((x) => x.nextAgentReplyAt);
  if (!t) return false;
  t.nextAgentReplyAt = Date.now() - 1;
  return processDueSupportTickets(runPrompt);
}
