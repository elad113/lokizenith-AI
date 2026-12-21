// MongoDB Atlas backend for the in-memory store. Same contract as firestoreIo.ts:
// the whole store is loaded once at boot, then only changed records are written.
// Records are gzip-compressed JSON so the 512 MB free cluster goes much further.
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { MongoClient, Binary, type Db, type AnyBulkWriteOperation } from 'mongodb';
import { LZ_COLLECTIONS, sessionDocId } from './firestoreCodec.ts';
import type { FlushPayload } from './firestoreIo.ts';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const MAX_PART = 12 * 1024 * 1024; // stay well under 16 MB BSON limit

let client: MongoClient | null = null;
let db: Db | null = null;

export function mongoUri(): string {
  return String(process.env.LZ_MONGODB_URI || process.env.MONGODB_URI || '').trim();
}

export async function getMongoDb(): Promise<Db> {
  if (db) return db;
  const uri = mongoUri();
  if (!uri) throw new Error('LZ_MONGODB_URI is not set.');
  client = new MongoClient(uri, {
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 10_000,
    connectTimeoutMS: 10_000,
    retryWrites: true,
    appName: 'lokizenith',
  });
  await client.connect();
  db = client.db(String(process.env.LZ_MONGODB_DB || 'lokizenith'));
  try {
    await db.collection(LZ_COLLECTIONS.sessions).createIndex({ userId: 1 });
    for (const c of [LZ_COLLECTIONS.users, LZ_COLLECTIONS.userData, LZ_COLLECTIONS.sections]) {
      await db.collection(c).createIndex({ rk: 1, part: 1 });
    }
  } catch {}
  return db;
}

export async function closeMongo(): Promise<void> {
  const c = client;
  client = null;
  db = null;
  if (c) await c.close().catch(() => {});
}

async function encode(json: string): Promise<Buffer> {
  return gzip(Buffer.from(json, 'utf8'), { level: 6 });
}

async function decode(bin: any): Promise<string> {
  const buf: Buffer = bin instanceof Binary ? Buffer.from(bin.buffer) : Buffer.isBuffer(bin) ? bin : Buffer.from(bin?.buffer || bin || []);
  return (await gunzip(buf)).toString('utf8');
}

async function recordOps(coll: string, id: string, json: string): Promise<AnyBulkWriteOperation[]> {
  const z = await encode(json);
  const parts: Buffer[] = [];
  for (let i = 0; i < z.length; i += MAX_PART) parts.push(z.subarray(i, i + MAX_PART));
  if (!parts.length) parts.push(Buffer.alloc(0));
  const now = Date.now();
  const ops: AnyBulkWriteOperation[] = parts.map((p, i) => ({
    replaceOne: {
      filter: { _id: i === 0 ? id : `${id}__p${i}` } as any,
      replacement: { rk: id, part: i, parts: parts.length, z: new Binary(p), updatedAt: now },
      upsert: true,
    },
  }));
  // drop leftover extra parts from a previously larger record
  ops.push({ deleteMany: { filter: { rk: id, part: { $gte: parts.length } } } });
  return ops;
}

async function writeRecords(d: Db, coll: string, rows: { id: string; json: string }[], deletes: string[]): Promise<number> {
  const ops: AnyBulkWriteOperation[] = [];
  for (const row of rows) ops.push(...(await recordOps(coll, row.id, row.json)));
  for (const id of deletes) ops.push({ deleteMany: { filter: { rk: id } } });
  if (!ops.length) return 0;
  await d.collection(coll).bulkWrite(ops as any, { ordered: true });
  return rows.length + deletes.length;
}

export async function applyFlush(payload: FlushPayload): Promise<{ writes: number }> {
  const d = await getMongoDb();
  let writes = 0;
  writes += await writeRecords(d, LZ_COLLECTIONS.users, payload.users?.upserts || [], payload.users?.deletes || []);
  writes += await writeRecords(d, LZ_COLLECTIONS.userData, payload.userData?.upserts || [], payload.userData?.deletes || []);
  const sOps: AnyBulkWriteOperation[] = [];
  for (const row of payload.sessions?.upserts || []) {
    const parsed = JSON.parse(row.json);
    const token = String(parsed?.token || row.id);
    sOps.push({
      replaceOne: {
        filter: { _id: sessionDocId(token) } as any,
        replacement: { token, userId: String(parsed?.userId || ''), createdAt: Number(parsed?.createdAt || 0), lastSeenAt: Number(parsed?.lastSeenAt || 0) || undefined, expiresAt: Number(parsed?.expiresAt || 0) || undefined },
        upsert: true,
      },
    });
  }
  for (const token of payload.sessions?.deletes || []) {
    sOps.push({ deleteOne: { filter: { _id: sessionDocId(token) } as any } });
  }
  if (sOps.length) {
    await d.collection(LZ_COLLECTIONS.sessions).bulkWrite(sOps as any, { ordered: false });
    writes += sOps.length;
  }
  writes += await writeRecords(d, LZ_COLLECTIONS.sections, payload.sections || [], []);
  return { writes };
}

async function loadRecords(d: Db, coll: string): Promise<Record<string, any>> {
  const docs = await d.collection(coll).find({}).toArray();
  const groups = new Map<string, { part: number; z: any }[]>();
  for (const doc of docs as any[]) {
    const key = String(doc.rk ?? doc._id);
    const list = groups.get(key) || [];
    list.push({ part: Number(doc.part || 0), z: doc.z });
    groups.set(key, list);
  }
  const out: Record<string, any> = {};
  for (const [key, parts] of groups) {
    parts.sort((a, b) => a.part - b.part);
    const buf = Buffer.concat(parts.map((p) => Buffer.from((p.z as Binary).buffer)));
    const json = (await gunzip(buf)).toString('utf8');
    try {
      out[key] = json ? JSON.parse(json) : null;
    } catch (err) {
      throw new Error(`Corrupt Mongo record "${coll}/${key}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}

async function readRecord(d: Db, coll: string, key: string): Promise<any> {
  const docs = (await d.collection(coll).find({ rk: key }).toArray()) as any[];
  if (!docs.length) return null;
  docs.sort((a, b) => Number(a.part || 0) - Number(b.part || 0));
  const json = (await gunzip(Buffer.concat(docs.map((p) => Buffer.from((p.z as Binary).buffer))))).toString('utf8');
  return json ? JSON.parse(json) : null;
}

export async function loadEntireStore(): Promise<{ store: Record<string, any> }> {
  const d = await getMongoDb();
  const [users, userData, sectionRecords, sessionDocs] = await Promise.all([
    loadRecords(d, LZ_COLLECTIONS.users),
    loadRecords(d, LZ_COLLECTIONS.userData),
    loadRecords(d, LZ_COLLECTIONS.sections),
    d.collection(LZ_COLLECTIONS.sessions).find({}).toArray(),
  ]);
  const meta =
    sectionRecords.meta && typeof sectionRecords.meta === 'object' && !Array.isArray(sectionRecords.meta) ? sectionRecords.meta : {};
  delete sectionRecords.meta;
  const sessions: Record<string, { token: string; userId: string; createdAt: number; lastSeenAt?: number; expiresAt?: number }> = {};
  for (const doc of sessionDocs as any[]) {
    const token = String(doc.token || '');
    if (!token) continue;
    sessions[token] = { token, userId: String(doc.userId || ''), createdAt: Number(doc.createdAt || 0), lastSeenAt: Number(doc.lastSeenAt || 0) || undefined, expiresAt: Number(doc.expiresAt || 0) || undefined };
  }
  return {
    store: {
      schemaVersion: meta.schemaVersion,
      lastSavedAt: meta.lastSavedAt,
      saveCount: meta.saveCount,
      lastMigratedAt: meta.lastMigratedAt ?? undefined,
      migratedFromVersion: meta.migratedFromVersion ?? undefined,
      activeCommunityEventId: meta.activeCommunityEventId ?? null,
      users,
      sessions,
      userData,
      teamChats: sectionRecords.teamChats ?? {},
      lokiTeams: sectionRecords.lokiTeams ?? {},
      sharedSnippets: sectionRecords.sharedSnippets ?? [],
      sharedConvLinks: sectionRecords.sharedConvLinks ?? {},
      notifications: sectionRecords.notifications ?? [],
      customCodes: sectionRecords.customCodes ?? {},
      auditLogs: sectionRecords.auditLogs ?? [],
      broadcastHistory: sectionRecords.broadcastHistory ?? [],
      scheduledBroadcasts: sectionRecords.scheduledBroadcasts ?? [],
      platformConfig: sectionRecords.platformConfig,
      communityEvents: sectionRecords.communityEvents ?? {},
    },
  };
}

export async function lookupSession(token: string) {
  const clean = String(token || '');
  if (!clean) return null;
  const d = await getMongoDb();
  const doc: any = await d.collection(LZ_COLLECTIONS.sessions).findOne({ _id: sessionDocId(clean) } as any);
  if (!doc || String(doc.token || '') !== clean) return null;
  const session = { token: clean, userId: String(doc.userId || ''), createdAt: Number(doc.createdAt || 0), lastSeenAt: Number(doc.lastSeenAt || 0) || undefined, expiresAt: Number(doc.expiresAt || 0) || undefined };
  if (!session.userId) return { session, user: null, userData: null };
  const [user, userData] = await Promise.all([
    readRecord(d, LZ_COLLECTIONS.users, session.userId),
    readRecord(d, LZ_COLLECTIONS.userData, session.userId),
  ]);
  return { session, user, userData };
}

export async function wipeServerCollections(): Promise<void> {
  const d = await getMongoDb();
  for (const name of Object.values(LZ_COLLECTIONS)) await d.collection(name).deleteMany({});
}
