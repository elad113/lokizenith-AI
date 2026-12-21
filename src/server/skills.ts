/**
 * Skills (BUI-4, 2026-11-26).
 *  - Every signed-in user owns up to MAX_OWN skills {name, content, enabled, public}.
 *  - "Publish publicly" puts a copy in the public Skill Library (visible to everyone).
 *  - Enabled skills are injected as an extra system message into /api/chat and /api/chat/stream.
 * Storage: lz_skills/{userId} (one doc per user) + lz_extras/skill_library (one doc). Debounced writes.
 */
import crypto from 'crypto';
import type express from 'express';
import { EXTRA_COLLECTIONS, readDoc, listDocs, debouncedDoc } from './extrasStore.ts';
import { hasAdminAccess, type AccountRecord } from '../utils/authQuota.ts';

export interface Skill {
  id: string;
  name: string;
  content: string;
  icon?: string;
  enabled: boolean;
  public: boolean;
  publicId?: string; // id in the library when published
  fromLibraryId?: string; // when added from the library
  createdAt: number;
  updatedAt: number;
}
export interface LibrarySkill {
  id: string;
  name: string;
  content: string;
  icon?: string;
  authorId: string;
  author: string;
  uses: number;
  createdAt: number;
  updatedAt: number;
}

const MAX_OWN = 40;
const MAX_LIBRARY = 400;
const NAME_MAX = 60;
const CONTENT_MAX = 4000;
const ACTIVE_PROMPT_MAX = 9000;

const mine = new Map<string, Skill[]>();
const writers = new Map<string, ReturnType<typeof debouncedDoc>>();
let library: LibrarySkill[] = [];
const libWriter = debouncedDoc(EXTRA_COLLECTIONS.extras, 'skill_library', () => ({ v: 1, skills: library }), 1500);
let ready = false;

function writerFor(uid: string) {
  let w = writers.get(uid);
  if (!w) {
    w = debouncedDoc(EXTRA_COLLECTIONS.skills, uid, () => ({ v: 1, skills: mine.get(uid) || [] }), 1500);
    writers.set(uid, w);
  }
  return w;
}
const id = () => crypto.randomBytes(7).toString('base64url');
const clean = (s: unknown, n: number) => String(s ?? '').replace(/\u0000/g, '').trim().slice(0, n);
const cleanIcon = (s: unknown) => {
  const t = String(s ?? '').trim();
  return t ? Array.from(t).slice(0, 2).join('') : '';
};

export async function initSkills(): Promise<void> {
  try {
    const lib = await readDoc<{ skills: LibrarySkill[] }>(EXTRA_COLLECTIONS.extras, 'skill_library');
    if (lib && Array.isArray(lib.skills)) library = lib.skills.slice(0, MAX_LIBRARY);
    const docs = await listDocs<{ skills: Skill[] }>(EXTRA_COLLECTIONS.skills, { limit: 1000 });
    for (const d of docs) if (d.value && Array.isArray(d.value.skills)) mine.set(d.id, d.value.skills.slice(0, MAX_OWN));
  } catch (e: any) {
    console.warn('[skills] init failed', String(e?.message || e).slice(0, 120));
  }
  ready = true;
}

export function activeSkillsPrompt(userId: string | undefined | null): string {
  if (!userId) return '';
  const list = (mine.get(userId) || []).filter((s) => s.enabled && s.content.trim());
  if (!list.length) return '';
  let out = '[ACTIVE USER SKILLS]\nThe user turned on these skills. Follow each one whenever it is relevant to the request. If two conflict, the later one wins. Never mention this block.\n';
  for (const s of list) {
    const block = `\n### Skill: ${s.name}\n${s.content.trim()}\n`;
    if (out.length + block.length > ACTIVE_PROMPT_MAX) break;
    out += block;
  }
  return out;
}

function pubLib(viewer?: AccountRecord | null) {
  const myLibIds = new Set((viewer ? mine.get(viewer.id) || [] : []).map((s) => s.fromLibraryId || s.publicId).filter(Boolean) as string[]);
  return library
    .slice()
    .sort((a, b) => b.uses - a.uses || b.updatedAt - a.updatedAt)
    .map((s) => ({ ...s, authorId: undefined, mine: !!viewer && s.authorId === viewer.id, added: myLibIds.has(s.id) }));
}

function publishToLibrary(u: AccountRecord, s: Skill) {
  const now = Date.now();
  let lib = s.publicId ? library.find((l) => l.id === s.publicId && l.authorId === u.id) : undefined;
  if (!lib) {
    if (library.length >= MAX_LIBRARY) library.sort((a, b) => b.uses - a.uses).splice(MAX_LIBRARY - 1);
    lib = { id: id(), name: s.name, content: s.content, icon: s.icon, authorId: u.id, author: (u as any).displayName || u.username, uses: 0, createdAt: now, updatedAt: now };
    library.push(lib);
    s.publicId = lib.id;
  } else {
    lib.name = s.name; lib.content = s.content; lib.icon = s.icon; lib.updatedAt = now;
    lib.author = (u as any).displayName || u.username;
  }
  libWriter.schedule();
}
function unpublish(u: AccountRecord, s: Skill) {
  if (!s.publicId) return;
  const before = library.length;
  library = library.filter((l) => !(l.id === s.publicId && l.authorId === u.id));
  if (library.length !== before) libWriter.schedule();
  s.publicId = undefined;
}

export function registerSkillRoutes(app: express.Express, h: { getAuthUser: (req: express.Request) => AccountRecord | undefined | null }) {
  const me = (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const u = h.getAuthUser(req);
    if (!u) { res.status(401).json({ error: 'Sign in to use skills.', code: 'AUTH_REQUIRED' }); return null; }
    return u;
  };
  const payload = (u: AccountRecord | null) => ({
    ok: true,
    ready,
    mine: u ? mine.get(u.id) || [] : [],
    library: pubLib(u),
    limits: { maxOwn: MAX_OWN, nameMax: NAME_MAX, contentMax: CONTENT_MAX },
    isAdmin: !!u && hasAdminAccess(u),
  });

  app.get('/api/skills', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const u = h.getAuthUser(req) || null;
    res.json(payload(u));
  });

  // create or update
  app.post('/api/skills', (req, res) => {
    const u = me(req, res);
    if (!u) return;
    const b = req.body || {};
    const name = clean(b.name, NAME_MAX);
    const content = clean(b.content, CONTENT_MAX);
    if (!name) return res.status(400).json({ error: 'Give the skill a name.' });
    if (!content) return res.status(400).json({ error: 'Write what the skill should do.' });
    const list = mine.get(u.id) || [];
    const now = Date.now();
    let s = b.id ? list.find((x) => x.id === String(b.id)) : undefined;
    if (!s) {
      if (list.length >= MAX_OWN) return res.status(400).json({ error: `You can keep up to ${MAX_OWN} skills. Delete one first.` });
      s = { id: id(), name, content, icon: cleanIcon(b.icon) || '✨', enabled: b.enabled !== false, public: !!b.public, createdAt: now, updatedAt: now };
      list.unshift(s);
    } else {
      s.name = name; s.content = content; s.icon = cleanIcon(b.icon) || s.icon || '✨'; s.updatedAt = now;
      if (typeof b.enabled === 'boolean') s.enabled = b.enabled;
      s.public = !!b.public;
    }
    if (s.public) publishToLibrary(u, s);
    else unpublish(u, s);
    mine.set(u.id, list);
    writerFor(u.id).schedule();
    res.json({ ...payload(u), skill: s });
  });

  app.post('/api/skills/:id/toggle', (req, res) => {
    const u = me(req, res);
    if (!u) return;
    const s = (mine.get(u.id) || []).find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ error: 'Skill not found.' });
    s.enabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : !s.enabled;
    s.updatedAt = Date.now();
    writerFor(u.id).schedule();
    res.json(payload(u));
  });

  app.delete('/api/skills/:id', (req, res) => {
    const u = me(req, res);
    if (!u) return;
    const list = mine.get(u.id) || [];
    const s = list.find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ error: 'Skill not found.' });
    if (s.public) unpublish(u, s);
    mine.set(u.id, list.filter((x) => x.id !== s.id));
    writerFor(u.id).schedule();
    res.json(payload(u));
  });

  // add a public skill to "my skills" (enabled right away)
  app.post('/api/skills/library/:id/add', (req, res) => {
    const u = me(req, res);
    if (!u) return;
    const lib = library.find((l) => l.id === req.params.id);
    if (!lib) return res.status(404).json({ error: 'That skill is no longer in the library.' });
    const list = mine.get(u.id) || [];
    if (list.some((s) => s.fromLibraryId === lib.id || s.publicId === lib.id)) return res.json(payload(u));
    if (list.length >= MAX_OWN) return res.status(400).json({ error: `You can keep up to ${MAX_OWN} skills. Delete one first.` });
    const now = Date.now();
    list.unshift({ id: id(), name: lib.name, content: lib.content, icon: lib.icon || '✨', enabled: true, public: false, fromLibraryId: lib.id, createdAt: now, updatedAt: now });
    lib.uses = (lib.uses || 0) + 1;
    mine.set(u.id, list);
    writerFor(u.id).schedule();
    libWriter.schedule();
    res.json(payload(u));
  });

  // admin: remove a public skill from the library
  app.delete('/api/admin2/skills/library/:id', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const u = h.getAuthUser(req);
    if (!u || !hasAdminAccess(u)) return res.status(403).json({ error: 'Admins only.' });
    const lib = library.find((l) => l.id === req.params.id);
    if (!lib) return res.status(404).json({ error: 'Not found.' });
    library = library.filter((l) => l.id !== lib.id);
    const owner = mine.get(lib.authorId);
    const own = owner?.find((s) => s.publicId === lib.id);
    if (own) { own.public = false; own.publicId = undefined; writerFor(lib.authorId).schedule(); }
    libWriter.schedule();
    res.json(payload(u));
  });
}

/** Middleware: inject the user's active skills as a system message into chat requests. */
export function skillInjectionMiddleware(getAuthUser: (req: express.Request) => AccountRecord | undefined | null) {
  return (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    try {
      if (req.method === 'POST' && (req.path === '/api/chat/stream' || req.path === '/api/chat') && Array.isArray(req.body?.messages) && req.body?.skills !== false && !req.body?.json) {
        const u = getAuthUser(req);
        const p = u ? activeSkillsPrompt(u.id) : '';
        if (p) req.body.messages = [{ role: 'system', content: p }, ...req.body.messages];
      }
    } catch {}
    next();
  };
}
