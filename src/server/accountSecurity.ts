/**
 * Account email, consent, password reset, and verified account changes.
 * Reset links and codes are stored hashed. Responses avoid username enumeration.
 */
import crypto from 'crypto';
import type express from 'express';
import {
  store,
  persistStore,
  findUserByUsername,
  uid,
} from './store.ts';
import {
  hashPassword,
  verifyPassword,
  sanitizeAccount,
  normalizeUsername,
  type AccountRecord,
  type SanitizedAccount,
} from '../utils/authQuota.ts';
import { brandedEmailHtml, mailConfigured, sendSupportEmail } from './mailer.ts';

export const LEGAL_VERSION = '2026-11-25';
const RESET_TTL_MS = 30 * 60 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_MAX_ATTEMPTS = 5;
const CODE_RESEND_COOLDOWN_MS = 30 * 1000;
const GENERIC_RESET_MSG =
  'If that username has a confirmed email, we sent a reset link. If the account has no confirmed email, a reset cannot be sent until an email is added and confirmed while signed in.';

type ChallengeType = 'password_reset' | 'change_username' | 'change_password' | 'change_email' | 'add_email';

interface Challenge {
  id: string;
  type: ChallengeType;
  userId: string;
  hash: string;
  salt: string;
  expiresAt: number;
  usedAt?: number;
  payload?: string;
  email?: string;
  attempts?: number;
  sentAt?: number;
}

interface ChallengeBook {
  items?: Record<string, Challenge>;
  rate?: Record<string, number[]>;
}

function challenges(): ChallengeBook {
  const cfg = (store.platformConfig ||= {} as any);
  if (!cfg.accountChallenges || typeof cfg.accountChallenges !== 'object') cfg.accountChallenges = { items: {}, rate: {} };
  const book = cfg.accountChallenges as ChallengeBook;
  book.items ||= {};
  book.rate ||= {};
  return book;
}

function sha(value: string, salt: string): string {
  return crypto.createHash('sha256').update(`${salt}:${value}`).digest('hex');
}

function publicAppUrl(req?: express.Request): string {
  const envUrl = String(process.env.APP_URL || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  const host = String(req?.headers['x-forwarded-host'] || req?.headers.host || 'lokizenith.com').split(',')[0].trim();
  const proto = String(req?.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  return `${proto}://${host}`;
}

export function verifiedEmailOf(user: AccountRecord | undefined | null): string {
  if (!user) return '';
  const linked = String((user as any).email || '').trim().toLowerCase();
  if (linked && (user as any).emailVerified) return linked;
  const g = String(user.googleEmail || '').trim().toLowerCase();
  return g;
}

function findUserByVerifiedEmail(email: string): AccountRecord | undefined {
  const em = String(email || '').trim().toLowerCase();
  if (!em) return undefined;
  return Object.values(store.users || {}).find((u) => verifiedEmailOf(u) === em);
}

function validEmail(raw: string): string | null {
  const email = String(raw || '').trim().toLowerCase();
  if (email.length > 190) return null;
  if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/i.test(email)) return null;
  return email;
}

function tooMany(key: string, limit: number, windowMs: number): boolean {
  const book = challenges();
  const now = Date.now();
  const arr = (book.rate![key] || []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    book.rate![key] = arr;
    return true;
  }
  arr.push(now);
  book.rate![key] = arr;
  return false;
}

function putChallenge(c: Challenge): void {
  const book = challenges();
  // one active challenge of the same type per user
  for (const [id, existing] of Object.entries(book.items || {})) {
    if (existing.userId === c.userId && existing.type === c.type && !existing.usedAt) delete book.items![id];
  }
  book.items![c.id] = c;
  persistStore({ immediate: true });
}

function clientIp(req: express.Request): string {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || String(req.ip || req.socket?.remoteAddress || '0').slice(0, 80);
}

function issueToken(): { raw: string; hash: string; salt: string } {
  const raw = crypto.randomBytes(24).toString('hex');
  const salt = crypto.randomBytes(12).toString('hex');
  return { raw, salt, hash: sha(raw, salt) };
}

function issueCode(): { raw: string; hash: string; salt: string } {
  const raw = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const salt = crypto.randomBytes(12).toString('hex');
  return { raw, salt, hash: sha(raw, salt) };
}

function consumeChallenge(id: string, secret: string): Challenge | null {
  const book = challenges();
  const c = book.items![id];
  if (!c || c.usedAt) return null;
  if (Date.now() > c.expiresAt) return null;
  const expect = Buffer.from(c.hash, 'hex');
  const got = Buffer.from(sha(secret, c.salt), 'hex');
  if (expect.length !== got.length || !crypto.timingSafeEqual(expect, got)) return null;
  c.usedAt = Date.now();
  persistStore({ immediate: true });
  return c;
}

type CodeCheck =
  | { ok: true; ch: Challenge }
  | { ok: false; status: number; reason: 'invalid' | 'expired' | 'wrong' | 'locked'; error: string; attemptsLeft?: number };

/** Verify a 6-digit code for one specific request, with attempt limits and clear reasons. */
function checkCodeChallenge(id: string, code: string, userId: string, types: ChallengeType[]): CodeCheck {
  const book = challenges();
  const c = book.items![id];
  if (!c || c.userId !== userId || !types.includes(c.type) || c.usedAt) {
    return { ok: false, status: 400, reason: 'invalid', error: 'This code is no longer valid. Request a new code.' };
  }
  if (Date.now() > c.expiresAt) {
    return { ok: false, status: 400, reason: 'expired', error: 'This code has expired. Tap Resend code to get a new one.' };
  }
  if ((c.attempts || 0) >= CODE_MAX_ATTEMPTS) {
    return { ok: false, status: 429, reason: 'locked', error: 'Too many wrong tries. Tap Resend code to get a new one.' };
  }
  const expect = Buffer.from(c.hash, 'hex');
  const got = Buffer.from(sha(code, c.salt), 'hex');
  if (expect.length !== got.length || !crypto.timingSafeEqual(expect, got)) {
    c.attempts = (c.attempts || 0) + 1;
    persistStore();
    const left = Math.max(0, CODE_MAX_ATTEMPTS - c.attempts);
    if (left === 0) {
      return { ok: false, status: 429, reason: 'locked', error: 'Too many wrong tries. Tap Resend code to get a new one.', attemptsLeft: 0 };
    }
    return { ok: false, status: 400, reason: 'wrong', error: `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.`, attemptsLeft: left };
  }
  c.usedAt = Date.now();
  persistStore({ immediate: true });
  return { ok: true, ch: c };
}

function codeFail(res: express.Response, r: Extract<CodeCheck, { ok: false }>) {
  return res.status(r.status).json({ error: r.error, reason: r.reason, attemptsLeft: r.attemptsLeft });
}

function maskEmail(email: string): string {
  return String(email || '').replace(/^(.).+(@.*)$/, (_, a, b) => a + '***' + b);
}

/** Issue a fresh code challenge (any older one of the same type for this user is removed). */
function issueCodeChallenge(
  user: AccountRecord,
  type: ChallengeType,
  email: string,
  payload: string | undefined,
  purpose: string
): { id: string; expiresAt: number; resendAt: number } {
  const code = issueCode();
  const id = uid('otp');
  const now = Date.now();
  const expiresAt = now + CODE_TTL_MS;
  putChallenge({ id, type, userId: user.id, hash: code.hash, salt: code.salt, expiresAt, email, payload, attempts: 0, sentAt: now });
  void sendCodeMail(email, user.username, code.raw, purpose);
  return { id, expiresAt, resendAt: now + CODE_RESEND_COOLDOWN_MS };
}

function purposeFor(type: ChallengeType): string {
  if (type === 'change_username') return 'confirm your new username';
  if (type === 'change_password') return 'confirm your new password';
  if (type === 'change_email') return 'confirm your new email';
  return 'confirm your email';
}

function revokeOtherSessions(userId: string, keepToken?: string | null): number {
  let n = 0;
  for (const tok of Object.keys(store.sessions || {})) {
    const sess = store.sessions[tok];
    if (sess?.userId === userId && tok !== keepToken) {
      delete store.sessions[tok];
      n += 1;
    }
  }
  return n;
}

async function sendResetMail(to: string, username: string, url: string): Promise<boolean> {
  const html = brandedEmailHtml({
    preheader: 'Reset your Lokizenith password',
    title: 'Reset your password',
    greeting: `Hi ${username},`,
    bodyHtml: `<p>We received a request to reset the password for your Lokizenith AI account. Click the green button below to choose a new password.</p>`,
    buttonLabel: 'Reset password',
    buttonUrl: url,
    rules: [
      'This link expires in 30 minutes and can be used only once.',
      'If you did not ask for a reset, ignore this email — your password will stay the same.',
      'Lokizenith Support will never ask you to share this link or your password.',
    ],
  });
  const text = [
    `Hi ${username},`,
    '',
    'Reset your Lokizenith AI password using this link (expires in 30 minutes, single use):',
    url,
    '',
    'If you did not request this, ignore this email.',
    '',
    '— Lokizenith Support',
  ].join('\n');
  const sent = await sendSupportEmail({ to, subject: 'Reset your Lokizenith password', html, text });
  return sent.ok;
}

async function sendCodeMail(to: string, username: string, code: string, purpose: string): Promise<boolean> {
  const html = brandedEmailHtml({
    preheader: `Your Lokizenith confirmation code is ready`,
    title: 'Your confirmation code',
    greeting: `Hi ${username},`,
    bodyHtml: `<p>Use this code to ${purpose} on your Lokizenith AI account:</p>
      <p style="margin:18px 0;text-align:center">
        <span style="display:inline-block;letter-spacing:.24em;font-size:28px;font-weight:800;color:#04150f;background:#00ff9c;padding:12px 18px;border-radius:14px">${code}</span>
      </p>`,
    rules: [
      'This code expires in 10 minutes and can be used only once.',
      'If you did not ask for this change, ignore this email and your account will stay unchanged.',
      'Lokizenith Support will never ask you to share this code.',
    ],
  });
  const text = [
    `Hi ${username},`,
    '',
    `Your confirmation code to ${purpose} is: ${code}`,
    'It expires in 10 minutes and can be used only once.',
    '',
    'If you did not request this, ignore this email.',
    '',
    '— Lokizenith Support',
  ].join('\n');
  const sent = await sendSupportEmail({
    to,
    subject: 'Your Lokizenith confirmation code',
    html,
    text,
  });
  return sent.ok;
}

export function applyLegalAcceptance(user: AccountRecord, version: string = LEGAL_VERSION): void {
  const now = Date.now();
  const ver = String(version || LEGAL_VERSION);
  (user as any).tosAcceptedVersion = ver;
  (user as any).tosAcceptedAt = now;
  (user as any).privacyAcceptedVersion = ver;
  (user as any).privacyAcceptedAt = now;
}

export function acceptLegalOnRegister(body: any): { ok: true; version: string } | { ok: false; error: string } {
  const accepted = body?.acceptedLegal === true || body?.acceptedTerms === true;
  const version = String(body?.legalVersion || LEGAL_VERSION);
  if (!accepted) return { ok: false, error: 'Please accept the Terms of Service and Privacy Policy to continue.' };
  return { ok: true, version };
}

function applyOptionalEmailOnCreate(user: AccountRecord, rawEmail?: string): void {
  const email = rawEmail ? validEmail(rawEmail) : null;
  if (!email) return;
  // Stored as pending only; linked after the code is confirmed.
  (user as any).pendingEmail = email;
}

export function attachRegisterEmail(user: AccountRecord, rawEmail?: string, req?: express.Request): { email: string; url: string } | null {
  return beginOptionalEmailOnCreate(user, rawEmail, req);
}

const CONFIRM_TTL_MS = 24 * 60 * 60 * 1000;

async function sendConfirmLinkMail(to: string, username: string, url: string): Promise<boolean> {
  const html = brandedEmailHtml({
    preheader: 'Confirm your email for Lokizenith AI',
    title: 'Confirm your email',
    greeting: `Hi ${username},`,
    bodyHtml: `<p>Please confirm that this email address belongs to your Lokizenith AI account. Click the green button below — once you do, it is saved as your confirmed email right away.</p>`,
    buttonLabel: 'Confirm email',
    buttonUrl: url,
    rules: [
      'This link expires in 24 hours and can be used only once.',
      'If you did not add this email, ignore this message — your account will stay unchanged.',
      'Lokizenith Support will never ask you to share this link or your password.',
    ],
  });
  const text = [
    `Hi ${username},`,
    '',
    'Confirm this email for your Lokizenith AI account by opening this link:',
    url,
    '',
    'The link expires in 24 hours and can be used only once.',
    'If you did not add this email, ignore this message.',
    '',
    '— Lokizenith Support',
  ].join('\n');
  const sent = await sendSupportEmail({ to, subject: 'Confirm your Lokizenith email', html, text });
  return sent.ok;
}

export function issueEmailConfirmation(user: AccountRecord, email: string, req?: express.Request): { url: string } | null {
  const valid = validEmail(email);
  if (!valid || !user) return null;
  const tok = issueToken();
  (user as any).pendingEmail = valid;
  (user as any).emailConfirmHash = tok.hash;
  (user as any).emailConfirmSalt = tok.salt;
  (user as any).emailConfirmExpiresAt = Date.now() + CONFIRM_TTL_MS;
  const url = `${publicAppUrl(req)}/confirm-email?token=${encodeURIComponent(tok.raw)}`;
  return { url };
}

export function beginOptionalEmailOnCreate(user: AccountRecord, rawEmail?: string, req?: express.Request): { email: string; url: string } | null {
  const email = rawEmail ? validEmail(rawEmail) : null;
  if (!email) return null;
  const issued = issueEmailConfirmation(user, email, req);
  if (!issued) return null;
  return { email, url: issued.url };
}

export async function sendPendingEmailConfirmation(user: AccountRecord, url: string): Promise<boolean> {
  const email = String((user as any).pendingEmail || '').trim();
  if (!email || !mailConfigured()) return false;
  return sendConfirmLinkMail(email, user.username, url);
}

export function confirmEmailWithToken(rawToken: string): { ok: true; user: AccountRecord } | { ok: false; error: string } {
  const token = String(rawToken || '').trim();
  if (!token) return { ok: false, error: 'This confirmation link is missing its details.' };
  const now = Date.now();
  let matched: AccountRecord | undefined;
  for (const user of Object.values(store.users || {})) {
    const hash = String((user as any).emailConfirmHash || '');
    const salt = String((user as any).emailConfirmSalt || '');
    const exp = Number((user as any).emailConfirmExpiresAt || 0);
    if (!hash || !salt || !exp || exp < now) continue;
    const expect = Buffer.from(hash, 'hex');
    const got = Buffer.from(sha(token, salt), 'hex');
    if (expect.length === got.length && crypto.timingSafeEqual(expect, got)) {
      matched = user;
      break;
    }
  }
  if (!matched) return { ok: false, error: 'This confirmation link is invalid or has expired. Request a new one from Settings → Account.' };
  const email = validEmail(String((matched as any).pendingEmail || ''));
  if (!email) return { ok: false, error: 'This confirmation link is invalid or has expired. Request a new one from Settings → Account.' };
  const taken = findUserByVerifiedEmail(email);
  if (taken && taken.id !== matched.id) return { ok: false, error: 'That email cannot be used.' };
  (matched as any).email = email;
  (matched as any).emailVerified = true;
  (matched as any).emailVerifiedAt = now;
  matched.adminInviteEmailProof = { email };
  (matched as any).pendingEmail = undefined;
  (matched as any).emailConfirmHash = undefined;
  (matched as any).emailConfirmSalt = undefined;
  (matched as any).emailConfirmExpiresAt = undefined;
  persistStore();
  return { ok: true, user: matched };
}


function accountPublic(user: AccountRecord): SanitizedAccount & {
  email?: string | null;
  emailVerified?: boolean;
  hasVerifiedEmail?: boolean;
  pendingEmail?: string | null;
  tosAcceptedVersion?: string | null;
} {
  const base = sanitizeAccount(user);
  const verified = verifiedEmailOf(user);
  const pending = String((user as any).pendingEmail || '').trim() || null;
  return {
    ...base,
    email: verified || null,
    emailVerified: Boolean(verified),
    hasVerifiedEmail: Boolean(verified),
    pendingEmail: pending && !verified ? pending : null,
    emailPending: Boolean(pending && !verified),
    tosAcceptedVersion: (user as any).tosAcceptedVersion || null,
  };
}

export function enhanceSanitizedAccount(user: AccountRecord, acc: any): any {
  const verified = verifiedEmailOf(user);
  const pending = String((user as any).pendingEmail || '').trim() || null;
  return {
    ...acc,
    email: verified || null,
    emailVerified: Boolean(verified),
    hasVerifiedEmail: Boolean(verified),
    pendingEmail: pending && !verified ? pending : null,
    emailPending: Boolean(pending && !verified),
    tosAcceptedVersion: (user as any).tosAcceptedVersion || null,
    tosAcceptedAt: (user as any).tosAcceptedAt || null,
  };
}

function findUserById(id: string): AccountRecord | undefined {
  return store.users?.[id];
}

function tokenFromReq(req: express.Request): string {
  const h = req.headers['x-lz-token'] || req.headers['authorization'];
  if (typeof h === 'string' && h.trim()) {
    return h.replace(/^Bearer\s+/i, '').trim();
  }
  const cookie = String(req.headers.cookie || '');
  const m = cookie.match(/(?:^|;\s*)lz_?(?:auth)?token=([^;]+)/i);
  return m ? decodeURIComponent(m[1]) : '';
}

export function registerAccountSecurityRoutes(
  app: express.Express,
  helpers: {
    getAuthUser: (req: express.Request) => AccountRecord | undefined | null;
    onAccountUpdate?: (user: AccountRecord, account: any) => void;
  }
): void {
  const { getAuthUser } = helpers;
  const notify = (user: AccountRecord) => {
    try { helpers.onAccountUpdate?.(user, accountPublic(user)); } catch {}
  };

  app.get('/api/legal/version', (_req, res) => {
    res.json({ version: LEGAL_VERSION, tosUrl: '/terms', privacyUrl: '/privacy', mailConfigured: mailConfigured() });
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const username = String(req.body?.username || '').trim();
    const ip = clientIp(req);
    if (tooMany(`forgot:ip:${ip}`, 8, 60 * 60 * 1000) || tooMany(`forgot:name:${username.toLowerCase()}`, 5, 60 * 60 * 1000)) {
      return res.json({ ok: true, message: GENERIC_RESET_MSG });
    }
    const user = username ? findUserByUsername(username) : undefined;
    const email = verifiedEmailOf(user);
    if (user && email && mailConfigured()) {
      const tok = issueToken();
      const id = uid('rst');
      putChallenge({
        id,
        type: 'password_reset',
        userId: user.id,
        hash: tok.hash,
        salt: tok.salt,
        expiresAt: Date.now() + RESET_TTL_MS,
        email,
      });
      const url = `${publicAppUrl(req)}/reset?id=${encodeURIComponent(id)}&token=${encodeURIComponent(tok.raw)}`;
      void sendResetMail(email, user.username, url);
    }
    return res.json({ ok: true, message: GENERIC_RESET_MSG, mailConfigured: mailConfigured() });
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const id = String(req.body?.id || '').trim();
    const token = String(req.body?.token || '').trim();
    const password = String(req.body?.password || '');
    const confirm = String(req.body?.confirm || req.body?.passwordConfirm || password);
    if (!id || !token) return res.status(400).json({ error: 'This reset link is missing its details. Request a new one.' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    if (password !== confirm) return res.status(400).json({ error: 'The two passwords do not match.' });
    const ch = consumeChallenge(id, token);
    if (!ch || ch.type !== 'password_reset') {
      return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' });
    }
    const user = findUserById(ch.userId);
    if (!user) return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' });
    const { hash, salt } = hashPassword(password);
    user.passwordHash = hash;
    user.salt = salt;
    (user as any).passwordResetAt = Date.now();
    const revoked = revokeOtherSessions(user.id);
    persistStore({ immediate: true });
    return res.json({ ok: true, revokedSessions: revoked, username: user.username });
  });

  app.get('/api/account/security', (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    res.json({
      ok: true,
      account: accountPublic(user),
      legalVersion: LEGAL_VERSION,
      mailConfigured: mailConfigured(),
    });
  });

  app.post('/api/account/email/start', async (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    const email = validEmail(String(req.body?.email || ''));
    if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });
    const taken = findUserByVerifiedEmail(email);
    if (taken && taken.id !== user.id) return res.status(400).json({ error: 'That email cannot be used.' });
    if (tooMany(`email:${user.id}`, 5, 60 * 60 * 1000)) {
      return res.status(429).json({ error: 'Please wait before requesting another code.' });
    }
    const hasVerified = Boolean(verifiedEmailOf(user));
    const type: ChallengeType = hasVerified && String(req.body?.purpose || '') === 'change_email' ? 'change_email' : 'add_email';
    if (String(req.body?.mode || '') === 'code' && mailConfigured()) {
      // A code goes to the NEW address, so only its owner can confirm it.
      (user as any).pendingEmail = email;
      const out = issueCodeChallenge(user, type, email, email, purposeFor(type));
      persistStore();
      return res.json({
        ok: true,
        account: accountPublic(user),
        mailConfigured: true,
        challengeId: out.id,
        challengeType: type,
        expiresAt: out.expiresAt,
        resendAt: out.resendAt,
        sentToHint: maskEmail(email),
      });
    }
    const issued = issueEmailConfirmation(user, email, req);
    persistStore();
    if (!mailConfigured() || !issued) {
      return res.json({
        ok: true,
        account: accountPublic(user),
        mailConfigured: false,
        message: 'Your email was saved and is pending confirmation. Email sending is not connected yet, so we could not send the confirm link.',
      });
    }
    void sendConfirmLinkMail(email, user.username, issued.url);
    return res.json({
      ok: true,
      account: accountPublic(user),
      mailConfigured: true,
      sentToHint: email.replace(/^(.).+(@.*)$/, (_, a, b) => a + '***' + b),
      message: 'We are sending a confirmation email with a Confirm email button.',
    });
  });

  app.post('/api/account/email/confirm', (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    const id = String(req.body?.challengeId || '').trim();
    const code = String(req.body?.code || '').replace(/\s/g, '');
    if (!id || !/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter all 6 digits from your email.', reason: 'format' });
    const chk = checkCodeChallenge(id, code, user.id, ['add_email', 'change_email']);
    if (!chk.ok) return codeFail(res, chk);
    const ch = chk.ch;
    const email = validEmail(ch.payload || ch.email || '');
    if (!email) return res.status(400).json({ error: 'That code is invalid or has expired.' });
    const taken = findUserByVerifiedEmail(email);
    if (taken && taken.id !== user.id) return res.status(400).json({ error: 'That email cannot be used.' });
    (user as any).email = email;
    (user as any).emailVerified = true;
    (user as any).emailVerifiedAt = Date.now();
    user.adminInviteEmailProof = { email };
    (user as any).pendingEmail = undefined;
    persistStore();
    notify(user);
    return res.json({ ok: true, account: accountPublic(user) });
  });

  const handleConfirmLink = (req: express.Request, res: express.Response) => {
    const token = String(req.body?.token || req.query?.token || '').trim();
    const out = confirmEmailWithToken(token);
    if (!out.ok) return res.status(400).json({ error: out.error });
    notify(out.user);
    return res.json({ ok: true, account: accountPublic(out.user) });
  };
  app.get('/api/account/email/confirm-link', handleConfirmLink);
  app.post('/api/account/email/confirm-link', handleConfirmLink);

  const startSensitiveChange = async (
    req: express.Request,
    res: express.Response,
    type: 'change_username' | 'change_password',
    payload: string
  ) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    const email = verifiedEmailOf(user);
    if (!email) {
      return res.status(400).json({
        error: 'Add and confirm an email on your account before you can change your username or password.',
        needsEmail: true,
      });
    }
    if (tooMany(`chg:${user.id}`, 6, 60 * 60 * 1000)) {
      return res.status(429).json({ error: 'Please wait before requesting another code.' });
    }
    if (!mailConfigured()) {
      return res.status(503).json({ error: 'Email sending is not configured yet. Add a mail key so confirmation codes can be sent.' });
    }
    const out = issueCodeChallenge(user, type, email, payload, purposeFor(type));
    return res.json({
      ok: true,
      challengeId: out.id,
      challengeType: type,
      expiresAt: out.expiresAt,
      resendAt: out.resendAt,
      sentToHint: maskEmail(email),
      mailConfigured: true,
    });
  };

  // Resend: issues a brand-new code for the same request; the old code stops working.
  app.post('/api/account/code/resend', (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    const id = String(req.body?.challengeId || '').trim();
    const old = challenges().items![id];
    const allowed: ChallengeType[] = ['change_username', 'change_password', 'change_email', 'add_email'];
    if (!old || old.userId !== user.id || !allowed.includes(old.type) || old.usedAt) {
      return res.status(400).json({ error: 'This request is no longer active. Start the change again.', reason: 'invalid' });
    }
    const wait = (old.sentAt || 0) + CODE_RESEND_COOLDOWN_MS - Date.now();
    if (wait > 0) {
      return res.status(429).json({ error: `Wait ${Math.ceil(wait / 1000)}s before sending a new code.`, reason: 'cooldown', resendAt: (old.sentAt || 0) + CODE_RESEND_COOLDOWN_MS });
    }
    if (tooMany(`resend:${user.id}`, 8, 60 * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many codes requested. Try again later.', reason: 'rate' });
    }
    if (!mailConfigured()) return res.status(503).json({ error: 'Email sending is not connected yet.' });
    const to = String(old.email || '').trim();
    if (!to) return res.status(400).json({ error: 'This request is no longer active. Start the change again.', reason: 'invalid' });
    const out = issueCodeChallenge(user, old.type, to, old.payload, purposeFor(old.type));
    return res.json({ ok: true, challengeId: out.id, challengeType: old.type, expiresAt: out.expiresAt, resendAt: out.resendAt, sentToHint: maskEmail(to) });
  });

  app.post('/api/account/username/start', async (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    const norm = normalizeUsername(String(req.body?.username || ''));
    if (!norm.valid) return res.status(400).json({ error: norm.error || 'Invalid username.' });
    const taken = findUserByUsername(norm.username);
    if (taken && taken.id !== user.id) return res.status(400).json({ error: 'That username is not available.' });
    return startSensitiveChange(req, res, 'change_username', norm.username);
  });

  app.post('/api/account/password/start', async (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    const password = String(req.body?.password || '');
    const confirm = String(req.body?.confirm || req.body?.passwordConfirm || password);
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    if (password !== confirm) return res.status(400).json({ error: 'The two passwords do not match.' });
    // Do not store the raw password in the challenge; hold a hash+salt in payload.
    const { hash, salt } = hashPassword(password);
    return startSensitiveChange(req, res, 'change_password', JSON.stringify({ hash, salt }));
  });

  app.post('/api/account/confirm-change', (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    const id = String(req.body?.challengeId || '').trim();
    const code = String(req.body?.code || '').replace(/\s/g, '');
    if (!id || !/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter all 6 digits from your email.', reason: 'format' });
    const chk = checkCodeChallenge(id, code, user.id, ['change_username', 'change_password']);
    if (!chk.ok) return codeFail(res, chk);
    const ch = chk.ch;
    if (ch.type === 'change_username') {
      const norm = normalizeUsername(String(ch.payload || ''));
      if (!norm.valid) return res.status(400).json({ error: norm.error || 'Invalid username.' });
      const taken = findUserByUsername(norm.username);
      if (taken && taken.id !== user.id) return res.status(400).json({ error: 'That username is not available.' });
      user.username = norm.username;
      user.usernameLower = norm.usernameLower;
      persistStore({ immediate: true });
      notify(user);
      return res.json({ ok: true, account: accountPublic(user) });
    }
    if (ch.type === 'change_password') {
      try {
        const parsed = JSON.parse(String(ch.payload || '{}'));
        if (!parsed.hash || !parsed.salt) throw new Error('bad');
        user.passwordHash = parsed.hash;
        user.salt = parsed.salt;
        (user as any).passwordResetAt = Date.now();
        const revoked = revokeOtherSessions(user.id, tokenFromReq(req));
        persistStore({ immediate: true });
        notify(user);
        return res.json({ ok: true, account: accountPublic(user), revokedSessions: revoked });
      } catch {
        return res.status(400).json({ error: 'That code is invalid or has expired.' });
      }
    }
    return res.status(400).json({ error: 'That code is invalid or has expired.' });
  });
}

// silence unused in some builds
void verifyPassword;
void accountPublic;

/* ---- Admin helpers (BUI-31 admin panel). Same reset flow as /api/auth/forgot-password. ---- */
export function adminValidEmail(raw: string): string | null {
  return validEmail(raw);
}

export async function adminSendPasswordReset(user: AccountRecord, req?: express.Request): Promise<{ ok: boolean; error?: string }> {
  const email = verifiedEmailOf(user);
  if (!email) return { ok: false, error: 'This user has no confirmed email, so a reset link cannot be sent.' };
  if (!mailConfigured()) return { ok: false, error: 'Email sending is not configured on the server.' };
  const tok = issueToken();
  const id = uid('rst');
  putChallenge({ id, type: 'password_reset', userId: user.id, hash: tok.hash, salt: tok.salt, expiresAt: Date.now() + RESET_TTL_MS, email });
  const url = `${publicAppUrl(req)}/reset?id=${encodeURIComponent(id)}&token=${encodeURIComponent(tok.raw)}`;
  const sent = await sendResetMail(email, user.username, url);
  return sent ? { ok: true } : { ok: false, error: 'The email provider did not accept the message.' };
}
