/**
 * Small side-store for the 2026-11-26 feature batch (skills, tier limits, usage counters, API call log).
 * Kept OUT of the main store diff machinery on purpose: separate Firestore collections, few documents,
 * debounced writes, bounded sizes. Disk mode (local dev) uses JSON files under LZ_DATA_DIR/extras.
 *
 *   lz_extras/{docId}      – small config docs: skill_library, tier_limits, usage_YYYY-MM-DD
 *   lz_skills/{userId}     – one doc per user: their own skills
 *   lz_api_calls/{batchId} – API call log batches (one doc per ≤5 min, entries truncated, 7-day retention)
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getDurableStorageMode } from './store.ts';
import { getFirestoreDb } from './firestoreIo.ts';

export const EXTRA_COLLECTIONS = { extras: 'lz_extras', skills: 'lz_skills', apiCalls: 'lz_api_calls' } as const;

function mode(): 'disk' | 'firestore' {
  try { return getDurableStorageMode(); } catch { return 'disk'; }
}
function diskDir(coll: string): string {
  const base = process.env.LZ_DATA_DIR ? path.resolve(process.env.LZ_DATA_DIR) : path.join(os.homedir(), '.lokizenith-data');
  const d = path.join(base, 'extras', coll);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
const safeId = (id: string) => String(id).replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 140);

let writesToday = 0;
let writesDay = '';
/** Hard self-imposed cap so this side-store can never eat the free-tier write quota. */
const MAX_WRITES_PER_DAY = Math.max(200, Number(process.env.LZ_EXTRAS_MAX_WRITES || 4000));
function allowWrite(): boolean {
  const d = new Date().toISOString().slice(0, 10);
  if (d !== writesDay) { writesDay = d; writesToday = 0; }
  if (writesToday >= MAX_WRITES_PER_DAY) return false;
  writesToday++;
  return true;
}
export function extrasWriteStats() { return { day: writesDay, writes: writesToday, cap: MAX_WRITES_PER_DAY, mode: mode() }; }

export async function readDoc<T = any>(coll: string, id: string): Promise<T | null> {
  try {
    if (mode() === 'firestore') {
      const snap = await getFirestoreDb().collection(coll).doc(safeId(id)).get();
      if (!snap.exists) return null;
      const raw = snap.data() as any;
      return raw && typeof raw.json === 'string' ? JSON.parse(raw.json) : null;
    }
    const f = path.join(diskDir(coll), safeId(id) + '.json');
    if (!fs.existsSync(f)) return null;
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e: any) {
    console.warn('[extras] read failed', coll, String(e?.message || e).slice(0, 160));
    return null;
  }
}

export async function writeDoc(coll: string, id: string, value: any): Promise<boolean> {
  try {
    const json = JSON.stringify(value);
    if (Buffer.byteLength(json, 'utf8') > 900_000) {
      console.warn('[extras] doc too large, skipped', coll, id);
      return false;
    }
    if (mode() === 'firestore') {
      if (!allowWrite()) return false;
      await getFirestoreDb().collection(coll).doc(safeId(id)).set({ json, updatedAt: Date.now() });
      return true;
    }
    const f = path.join(diskDir(coll), safeId(id) + '.json');
    fs.writeFileSync(f + '.tmp', json);
    fs.renameSync(f + '.tmp', f);
    return true;
  } catch (e: any) {
    console.warn('[extras] write failed', coll, String(e?.message || e).slice(0, 160));
    return false;
  }
}

export async function deleteDoc(coll: string, id: string): Promise<void> {
  try {
    if (mode() === 'firestore') {
      if (!allowWrite()) return;
      await getFirestoreDb().collection(coll).doc(safeId(id)).delete();
      return;
    }
    fs.rmSync(path.join(diskDir(coll), safeId(id) + '.json'), { force: true });
  } catch {}
}

/** List doc ids (optionally >= startAt), ascending, max `limit`. Reads only ids+json. */
export async function listDocs<T = any>(coll: string, opts: { startAt?: string; limit?: number; idsOnly?: boolean } = {}): Promise<Array<{ id: string; value: T | null }>> {
  const limit = Math.max(1, Math.min(opts.limit || 200, 1000));
  try {
    if (mode() === 'firestore') {
      const { FieldPath } = await import('firebase-admin/firestore');
      let q: any = getFirestoreDb().collection(coll).orderBy(FieldPath.documentId());
      if (opts.startAt) q = q.startAt(opts.startAt);
      if (opts.idsOnly) q = q.select();
      const snap = await q.limit(limit).get();
      return snap.docs.map((d: any) => {
        const raw = d.data() || {};
        let value: any = null;
        if (!opts.idsOnly && typeof raw.json === 'string') { try { value = JSON.parse(raw.json); } catch {} }
        return { id: d.id, value };
      });
    }
    const dir = diskDir(coll);
    const ids = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
    return ids
      .filter((id) => !opts.startAt || id >= opts.startAt)
      .slice(0, limit)
      .map((id) => {
        let value: any = null;
        if (!opts.idsOnly) { try { value = JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8')); } catch {} }
        return { id, value };
      });
  } catch (e: any) {
    console.warn('[extras] list failed', coll, String(e?.message || e).slice(0, 160));
    return [];
  }
}

/** Debounced writer: call schedule() after each change, value is read lazily at flush time. */
export function debouncedDoc(coll: string, id: string, getValue: () => any, delayMs = 2500) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight = false;
  let again = false;
  const flush = async () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (inflight) { again = true; return; }
    inflight = true;
    try { await writeDoc(coll, id, getValue()); } finally {
      inflight = false;
      if (again) { again = false; schedule(); }
    }
  };
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => { void flush(); }, delayMs);
    (timer as any).unref?.();
  };
  return { schedule, flushNow: flush };
}
