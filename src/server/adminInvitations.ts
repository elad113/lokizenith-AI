import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { Express, Request, Response } from 'express';

export const ADMIN_INVITE_SCOPE = 'overview:read' as const;
const PREFIX = '/api/admin-invitations';
const TTL = 10 * 60 * 1000, FRESH_OWNER = 15 * 60 * 1000;
const TOKEN_FORMAT = /^LZAI_[A-Za-z0-9_-]{43}$/;
const EMAIL_FORMAT = /^[^\s@<>]{1,120}@[^\s@<>]{1,130}\.[^\s@<>]{2,30}$/;
export type InvitationIdentity = { uid: string; verifiedEmail: string; verifiedOwner: boolean; sessionCreatedAt: number };
export type InvitationTarget = { uid: string; verifiedEmail: string };
type Invitation = {
  scope: typeof ADMIN_INVITE_SCOPE; state: 'pending' | 'active' | 'revoked';
  uid: string; verifiedEmail: string; issuerUid: string; issuedAt: number; expiresAt: number;
  digest: string | null; redeemedAt: number | null; revokedAt: number | null;
};
type AuditEvent = { kind: 'issued' | 'redeemed' | 'revoked'; uid: string; actorUid: string; at: number; scope: typeof ADMIN_INVITE_SCOPE };
export type AdminInvitationStore = {
  read(uid: string): Promise<Invitation | null>;
  transition(uid: string, change: (current: Invitation | null) => { next: Invitation; event: AuditEvent }): Promise<void>;
};
type Dependencies = {
  authenticate(req: Request): InvitationIdentity | null;
  targetByVerifiedEmail(email: string): InvitationTarget | null;
  storage(): AdminInvitationStore | null;
  overview(): { accounts: number; online: number };
  now?(): number;
};
class InviteError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const normalizeEmail = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase().slice(0, 254) : '';
export function invitationVerifiedEmail(user: {
  email?: string; emailVerified?: boolean; googleEmail?: string; googleId?: string;
  adminInviteEmailProof?: { email: string; googleSubject?: string };
}): string {
  const proof = user.adminInviteEmailProof, email = normalizeEmail(proof?.email);
  if (!proof || !EMAIL_FORMAT.test(email)) return '';
  if (proof.googleSubject)
    return proof.googleSubject === user.googleId && normalizeEmail(user.googleEmail) === email ? email : '';
  return user.emailVerified === true && normalizeEmail(user.email) === email ? email : '';
}
const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const safeEquals = (stored: string | null, code: string) => typeof stored === 'string' && /^[a-f0-9]{64}$/.test(stored) &&
  timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(hash(code), 'hex'));
const isBound = (record: Invitation | null, target: InvitationTarget) =>
  record?.scope === ADMIN_INVITE_SCOPE && record.uid === target.uid && record.verifiedEmail === target.verifiedEmail;
const freshOwner = (id: InvitationIdentity, now: number) => id.verifiedOwner === true &&
  Number.isFinite(id.sessionCreatedAt) && id.sessionCreatedAt <= now && now - id.sessionCreatedAt < FRESH_OWNER;

// A single Firestore transaction consumes the only pending invitation and makes
// its recipient-bound grant active. An audit event commits with every transition.
export function firestoreAdminInvitationStore(db: Firestore): AdminInvitationStore {
  const records = db.collection('lz_admin_invitation_grants');
  const audit = db.collection('lz_admin_invitation_audit');
  const recordRef = (uid: string) => records.doc(hash('admin-invite-account:'+uid));
  return {
    async read(uid) {
      const d = await recordRef(uid).get();
      return d.exists ? d.data() as Invitation : null;
    },
    async transition(uid, change) {
      const ref = recordRef(uid), eventRef = audit.doc();
      await db.runTransaction(async tx => {
        const previous = await tx.get(ref);
        const { next, event } = change(previous.exists ? previous.data() as Invitation : null);
        tx.set(ref, next);
        tx.create(eventRef, event);
      });
    },
  };
}

export function registerAdminInvitations(app: Express, deps: Dependencies): void {
  const run = (handler: (req: Request, res: Response, id: InvitationIdentity, db: AdminInvitationStore) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      res.set('Cache-Control', 'private, no-store');
      res.set('Pragma', 'no-cache');
      res.vary('x-lz-token');
      try {
        // No cookie-only auth for these routes; the app's authenticated UI sends this header.
        if (!req.get('x-lz-token') || /^(?:cross-site|same-site)$/i.test(req.get('sec-fetch-site') || ''))
          throw new InviteError(401, 'Sign in to Lokizenith first.');
        if (req.method === 'POST' && !req.is('application/json')) throw new InviteError(415, 'Expected JSON.');
        const id = deps.authenticate(req);
        if (!id) throw new InviteError(401, 'Sign in to Lokizenith first.');
        const db = deps.storage();
        if (!db) throw new InviteError(503, 'Admin invitations are not available right now.');
        await handler(req, res, id, db);
      } catch (error) {
        if (error instanceof InviteError) res.status(error.status).json({ error: error.message });
        // Never record a request body, credential, or provider error text.
        else res.status(503).json({ error: 'Admin invitations are temporarily unavailable.' });
      }
    };
  const now = deps.now || Date.now;

  app.get(PREFIX+'/status', run(async (_req, res, id, db) => {
    const record = id.verifiedEmail ? await db.read(id.uid) : null;
    return res.json({ canIssue: freshOwner(id, now()), owner: id.verifiedOwner,
      verified: Boolean(id.verifiedEmail), hasAccess: record?.state === 'active' && isBound(record, id) });
  }));

  app.post(PREFIX+'/issue', run(async (req, res, id, db) => {
    if (!freshOwner(id, now())) throw new InviteError(403, 'A recent verified owner sign-in is required.');
    const email = normalizeEmail(req.body?.email);
    const target = EMAIL_FORMAT.test(email) ? deps.targetByVerifiedEmail(email) : null;
    if (!target || target.uid === id.uid || target.verifiedEmail !== email)
      throw new InviteError(400, 'Select an existing account with that verified email.');
    const code = 'LZAI_' + randomBytes(32).toString('base64url');
    const digest = hash(code);
    const issuedAt = now(), expiresAt = issuedAt + TTL;
    await db.transition(target.uid, previous => {
      if (previous?.state === 'active') throw new InviteError(409, 'Revoke the existing grant before issuing a new invitation.');
      if (previous?.state === 'pending' && now() - previous.issuedAt < 30_000)
        throw new InviteError(429, 'Wait 30 seconds before issuing a replacement.');
      return { next: { uid:target.uid, verifiedEmail:target.verifiedEmail, scope:ADMIN_INVITE_SCOPE, state:'pending', issuerUid:id.uid,
        issuedAt, expiresAt, digest, redeemedAt:null, revokedAt:null },
        event: { kind:'issued', uid:target.uid, actorUid:id.uid, at:issuedAt, scope:ADMIN_INVITE_SCOPE } };
    });
    return res.status(201).json({ code, expiresAt, scope: ADMIN_INVITE_SCOPE });
  }));

  app.post(PREFIX+'/redeem', run(async (req, res, id, db) => {
    if (!id.verifiedEmail) throw new InviteError(403, 'Verify your account email before accepting an invitation.');
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const invalid = () => new InviteError(400, 'This invitation is invalid, expired, or already used.');
    if (!TOKEN_FORMAT.test(code)) throw invalid();
    await db.transition(id.uid, current => {
      const at = now();
      if (!current || current.state !== 'pending' || !isBound(current, id) ||
        !Number.isFinite(current.expiresAt) || current.expiresAt <= at || !safeEquals(current.digest, code)) throw invalid();
      return { next: { ...current, state:'active', redeemedAt:at, digest:null },
        event: { kind:'redeemed', uid:id.uid, actorUid:id.uid, at, scope:ADMIN_INVITE_SCOPE } };
    });
    return res.json({ ok:true, scope:ADMIN_INVITE_SCOPE });
  }));

  app.post(PREFIX+'/revoke', run(async (req, res, id, db) => {
    if (!freshOwner(id, now())) throw new InviteError(403, 'A recent verified owner sign-in is required.');
    const email = normalizeEmail(req.body?.email);
    const target = EMAIL_FORMAT.test(email) ? deps.targetByVerifiedEmail(email) : null;
    if (!target || target.verifiedEmail !== email) throw new InviteError(400, 'No invitation or access grant exists for that account.');
    await db.transition(target.uid, current => {
      if (!current || current.state === 'revoked' || current.uid !== target.uid || current.scope !== ADMIN_INVITE_SCOPE)
        throw new InviteError(400, 'No invitation or access grant exists for that account.');
      const at = now();
      return { next: { ...current, state:'revoked', revokedAt:at, digest:null },
        event: { kind:'revoked', uid:target.uid, actorUid:id.uid, at, scope:ADMIN_INVITE_SCOPE } };
    });
    return res.json({ ok:true });
  }));

  app.get(PREFIX+'/overview', run(async (_req, res, id, db) => {
    if (!id.verifiedEmail) throw new InviteError(403, 'An active overview invitation is required.');
    const record = await db.read(id.uid);
    if (record?.state !== 'active' || !isBound(record, id)) throw new InviteError(403, 'An active overview invitation is required.');
    const overview = deps.overview();
    // Explicit allowlist: never serialize any legacy admin overview payload.
    return res.json({ scope: ADMIN_INVITE_SCOPE, accounts: overview.accounts, online: overview.online });
  }));
}
