import fs from 'fs';
import { parentPort } from 'node:worker_threads';
import { LZ_COLLECTIONS } from './firestoreCodec.ts';
import * as fsIo from './firestoreIo.ts';
import { getFirestoreDb, type FlushPayload } from './firestoreIo.ts';
import * as mongoIo from './mongoIo.ts';

// LZ_MONGODB_URI switches the durable backend to MongoDB Atlas (no daily read cap).
const USE_MONGO = Boolean(mongoIo.mongoUri());
const applyFlush = USE_MONGO ? mongoIo.applyFlush : fsIo.applyFlush;
const loadEntireStore = USE_MONGO ? mongoIo.loadEntireStore : fsIo.loadEntireStore;
const lookupSession = USE_MONGO ? mongoIo.lookupSession : fsIo.lookupSession;

if (!parentPort) {
  throw new Error('Firestore worker must be started as a worker thread.');
}

const port = parentPort;
let mirrorsStarted = false;

function finish(msg: any, err: unknown, result?: unknown): void {
  const body = err
    ? {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      }
    : { ok: true, result };
  const tmp = `${msg.resultFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(body));
  fs.renameSync(tmp, msg.resultFile);
  if (msg.sab) {
    const view = new Int32Array(msg.sab);
    Atomics.store(view, 0, 1);
    Atomics.notify(view, 0);
  }
  port.postMessage({ id: msg.id, done: true });
}

function startMirrors(): void {
  if (USE_MONGO) return;
  if (mirrorsStarted) return;
  mirrorsStarted = true;
  const db = getFirestoreDb();

  db.collection(LZ_COLLECTIONS.users).onSnapshot(
    (snap) => {
      try {
        for (const change of snap.docChanges()) {
          const data = change.doc.data() || {};
          if (Number(data.parts || 1) !== 1) continue;
          const id = String(data.recordKey || '');
          if (!id) continue;
          port.postMessage({
            type: 'remote',
            coll: 'users',
            change: change.type,
            id,
            json: String(data.json || ''),
          });
        }
      } catch (err) {
        console.error('[Store] User mirror callback failed:', err instanceof Error ? err.message : err);
      }
    },
    (err) => {
      console.error('[Store] User mirror stream failed:', err.message);
    }
  );

  db.collection(LZ_COLLECTIONS.sessions).onSnapshot(
    (snap) => {
      try {
        for (const change of snap.docChanges()) {
          const data = change.doc.data() || {};
          const token = String(data.token || '');
          if (!token && change.type !== 'removed') continue;
          port.postMessage({
            type: 'remote',
            coll: 'sessions',
            change: change.type,
            id: token || String(data.token || ''),
            json: JSON.stringify({
              token,
              userId: String(data.userId || ''),
              createdAt: Number(data.createdAt || 0),
              lastSeenAt: Number(data.lastSeenAt || 0) || undefined,
              expiresAt: Number(data.expiresAt || 0) || undefined,
            }),
          });
        }
      } catch (err) {
        console.error('[Store] Session mirror callback failed:', err instanceof Error ? err.message : err);
      }
    },
    (err) => {
      console.error('[Store] Session mirror stream failed:', err.message);
    }
  );
}

let chain: Promise<void> = Promise.resolve();
let pendingFlush: any = null;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

port.on('message', (msg) => {
  // Coalesce flushes so a hung write cannot queue an unbounded chain of 45s ops.
  if (msg?.op === 'flush') {
    if (pendingFlush) {
      try { finish(pendingFlush, new Error('Firestore flush superseded by a newer write.')); } catch {}
    }
    pendingFlush = msg;
  }
  chain = chain.then(async () => {
    if (msg?.op === 'flush') {
      if (pendingFlush !== msg) return; // superseded
      pendingFlush = null;
    }
    await handle(msg);
  }).catch((err) => {
    try {
      finish(msg, err);
    } catch (nested) {
      console.error('[Store] Firestore worker failed to report an error:', nested);
    }
  });
});

async function handle(msg: any): Promise<void> {
  try {
    let result: unknown = null;
    if (msg.op === 'ping') {
      result = { ok: true };
    } else if (msg.op === 'load') {
      result = await withTimeout(loadEntireStore(), USE_MONGO ? 45_000 : 15_000, 'Firestore load');
      if (msg.payload?.mirror !== false) startMirrors();
    } else if (msg.op === 'flush') {
      result = await withTimeout(applyFlush((msg.payload || {}) as FlushPayload), USE_MONGO ? 40_000 : 12_000, 'Firestore flush');
    } else if (msg.op === 'lookup') {
      result = await withTimeout(lookupSession(String(msg.payload?.token || '')), 4_000, 'Firestore lookup');
    } else {
      throw new Error(`Unknown Firestore worker op "${msg.op}"`);
    }
    finish(msg, null, result);
  } catch (err) {
    finish(msg, err);
  }
}

port.postMessage({ type: 'ready' });
