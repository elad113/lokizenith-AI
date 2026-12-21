/**
 * BUI-18: admin notifications (escalated tickets, new tickets, failed mail, security events).
 * In-memory ring (max 200) persisted as ONE doc with a debounced, capped write (free-tier Firestore friendly).
 * Node type stripping safe: no enums / parameter properties / namespaces.
 */
import crypto from 'crypto';
import { EXTRA_COLLECTIONS, readDoc, debouncedDoc } from './extrasStore.ts';

export type AdminNotificationType = 'ticket_escalated' | 'ticket_new' | 'ticket_reply' | 'mail_failed' | 'system' | 'security';
export interface AdminNotification {
  id: string;
  type: AdminNotificationType;
  title: string;
  body: string;
  ref?: string; // e.g. ticket id
  severity: 'info' | 'warn' | 'urgent';
  at: number;
  read: boolean;
}

const MAX = 200;
const DOC = 'admin_notifications';
let list: AdminNotification[] = [];
let loaded = false;
const writer = debouncedDoc(EXTRA_COLLECTIONS.extras, DOC, () => ({ v: 1, list }), 20_000);

export async function initAdminNotifications(): Promise<void> {
  if (loaded) return;
  loaded = true;
  const saved = await readDoc<{ list: AdminNotification[] }>(EXTRA_COLLECTIONS.extras, DOC);
  if (saved && Array.isArray(saved.list)) {
    const ids = new Set(list.map((n) => n.id));
    list = [...list, ...saved.list.filter((n) => n && !ids.has(n.id))].sort((a, b) => b.at - a.at).slice(0, MAX);
  }
  process.once('SIGTERM', () => { void writer.flushNow(); });
}

export function pushAdminNotification(n: { type: AdminNotificationType; title: string; body?: string; ref?: string; severity?: 'info' | 'warn' | 'urgent' }): AdminNotification {
  // collapse duplicates: same type+ref still unread
  const dup = n.ref ? list.find((x) => !x.read && x.type === n.type && x.ref === n.ref) : undefined;
  if (dup) { dup.at = Date.now(); dup.body = String(n.body || dup.body).slice(0, 400); writer.schedule(); return dup; }
  const item: AdminNotification = {
    id: 'n_' + crypto.randomBytes(5).toString('hex'),
    type: n.type,
    title: String(n.title || '').slice(0, 120),
    body: String(n.body || '').slice(0, 400),
    ref: n.ref ? String(n.ref).slice(0, 40) : undefined,
    severity: n.severity || 'info',
    at: Date.now(),
    read: false,
  };
  list.unshift(item);
  if (list.length > MAX) list.length = MAX;
  writer.schedule();
  return item;
}

export function listAdminNotifications(opts: { unreadOnly?: boolean; limit?: number } = {}) {
  const items = (opts.unreadOnly ? list.filter((n) => !n.read) : list).slice(0, Math.min(MAX, opts.limit || 100));
  return { items, unread: list.filter((n) => !n.read).length, unreadUrgent: list.filter((n) => !n.read && n.severity === 'urgent').length, total: list.length };
}
export function markNotificationsRead(ids: string[] | 'all'): number {
  let c = 0;
  for (const n of list) if (!n.read && (ids === 'all' || ids.includes(n.id))) { n.read = true; c++; }
  if (c) writer.schedule();
  return c;
}
export function markReadByRef(type: AdminNotificationType, ref: string): void {
  let c = 0;
  for (const n of list) if (!n.read && n.type === type && n.ref === ref) { n.read = true; c++; }
  if (c) writer.schedule();
}
export function clearReadNotifications(): number {
  const before = list.length;
  list = list.filter((n) => !n.read);
  if (list.length !== before) writer.schedule();
  return before - list.length;
}
