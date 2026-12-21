/**
 * Lokizen Sites — agentic multi-file website builder + hosting.
 *
 * - Jobs run server-side in the background (survive the browser closing). Clients
 *   follow progress with GET /api/sites/:id/events (streamed text/event-stream, resumable).
 * - Project files live in a private GCS bucket (LZ_SITES_BUCKET), not Firestore
 *   (the Firestore project is on the free tier).
 * - Generated sites are served from /sites/<slug>/ (published) and /sites/p/<previewKey>/
 *   (unlisted owner preview) with a CSP sandbox so their scripts run in an opaque
 *   origin and can never read lokizenith.com cookies/localStorage or call the API as the user.
 *
 * Node 24 type stripping: no enums, no parameter properties, no namespaces in this file.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import zlib from 'zlib';
import type express from 'express';
import { streamKeyedAiChain, callKeyedAiChain, type ChainProviderId } from './aiKeyChain.ts';
import { QUALITY_BAR, designDirection, photoBlock, photoCategories, replacementPhoto, KNOWN_PHOTO_IDS, qaRender, captureSite, cloneBrief, detectCloneUrl, randomIdeas, IDEA_POOL, type QaReport, type Idea } from './siteStudio.ts';
import { GEMINI_CHAIN, geminiChainFrom } from './geminiModels.ts';
import { turboGenerate, turboEnabled, turboCapacity, turboCanTake } from './builderTurbo.ts';
import { store } from './store.ts';
import { hasAdminAccess } from '../utils/authQuota.ts';
import { resolveEffectivePlan } from '../utils/subscriptionPlans.ts';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const BUCKET = String(process.env.LZ_SITES_BUCKET || 'lokizenith-sites-0681505509').trim();
const LOCAL_DIR = String(process.env.LZ_SITES_DIR || '').trim();
const ENGINE_NAME = 'Lokizen Builder';

/**
 * BUI-11: builder models the user can pick (neutral Lokizen names only; internal ids never leave the server).
 * 'auto' = the full Gemini chain (see geminiModels.ts); picking one starts the chain there.
 * Every choice falls back to the Lokizen 4.0 Stark chain on failure.
 */
type BuilderModel = 'auto' | 'prime' | 'core' | 'nova' | 'swift' | 'stark';
/** public key -> internal Gemini chain key (never sent to the client) */
const CHAIN_KEY_OF: Record<string, string> = { auto: 'neon', prime: 'neon', core: 'hydrogen', nova: 'argon', swift: 'flash38' };
const BUILDER_MODELS: Array<{ key: BuilderModel; name: string; desc: string }> = [
  { key: 'auto', name: 'Auto', desc: 'Best available model, switches instantly if one is busy' },
  { key: 'prime', name: GEMINI_CHAIN[0]?.publicName || 'Lokizen Prime', desc: 'Most capable, best design quality' },
  { key: 'core', name: GEMINI_CHAIN[1]?.publicName || 'Lokizen Core', desc: 'Balanced quality and speed' },
  { key: 'nova', name: GEMINI_CHAIN[2]?.publicName || 'Lokizen Nova', desc: 'Creative layouts and copy' },
  { key: 'swift', name: GEMINI_CHAIN[3]?.publicName || 'Lokizen Swift', desc: 'Fastest builds' },
  { key: 'stark', name: 'Lokizen 4.0 Stark', desc: 'Lokizen flagship chain' },
];
const builderModelOf = (raw: unknown): BuilderModel => (BUILDER_MODELS.some((m) => m.key === raw) ? (raw as BuilderModel) : 'auto');

const MAX_FILES = 80;
const MAX_FILE_BYTES = 900_000;
const MAX_PROJECT_BYTES = 12_000_000;
const MAX_CONCURRENT_JOBS = Math.max(1, Math.min(6, Number(process.env.LZ_SITES_CONCURRENCY) || 2));
const JOB_HARD_CAP_MS = 22 * 60_000;

type Depth = 'quick' | 'pro' | 'max';
/**
 * BUI-22 speed modes (t83u). Fast = the original builder. Regular works 5-7 minutes and Max 8-10 minutes:
 * after the files are written they keep running review passes (headless QA, art-direction review, fixes)
 * until at least `minMs` has passed, and stop starting new passes at `budgetMs`.
 */
const DEPTHS: Record<Depth, { label: string; files: string; lines: string; budgetMs: number; minMs: number; review: boolean; maxTarget: number; designRounds: number; eta: string }> = {
  // BUI-35 (t131u): every mode builds 10+ files and 12,000+ lines, written in parallel.
  quick: { label: 'Fast', files: '12 to 16', lines: '14,000 to 16,000', budgetMs: 5 * 60_000, minMs: 0, review: false, maxTarget: 2200, designRounds: 0, eta: '1-2 min' },
  pro: { label: 'Regular', files: '14 to 20', lines: '16,000 to 20,000', budgetMs: 7 * 60_000, minMs: Number(process.env.LZ_SITES_PRO_MIN_MS ?? 5 * 60_000), review: true, maxTarget: 2200, designRounds: 3, eta: '5-7 min' },
  max: { label: 'Max', files: '16 to 26', lines: '20,000 to 30,000', budgetMs: 10 * 60_000, minMs: Number(process.env.LZ_SITES_MAX_MIN_MS ?? 8 * 60_000), review: true, maxTarget: 2200, designRounds: 6, eta: '8-10 min' },
};

type Tier = 'free' | 'pro' | 'ultimate' | 'admin';
const DEFAULT_LIMITS: Record<Tier, { runsPerDay: number; projects: number; maxDepth: Depth }> = {
  free: { runsPerDay: 3, projects: 5, maxDepth: 'pro' },
  pro: { runsPerDay: 20, projects: 30, maxDepth: 'max' },
  ultimate: { runsPerDay: 60, projects: 100, maxDepth: 'max' },
  admin: { runsPerDay: 100000, projects: 100000, maxDepth: 'max' },
};
const DEPTH_RANK: Record<Depth, number> = { quick: 0, pro: 1, max: 2 };

// ---------------------------------------------------------------------------
// Blob storage (GCS JSON API via the metadata server; local dir for dev)
// ---------------------------------------------------------------------------

let gcsToken = '';
let gcsTokenExp = 0;
async function getGcsToken(): Promise<string> {
  const envTok = String(process.env.LZ_GCS_ACCESS_TOKEN || '').trim();
  if (envTok) return envTok;
  if (gcsToken && Date.now() < gcsTokenExp - 60_000) return gcsToken;
  const r = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
    headers: { 'Metadata-Flavor': 'Google' },
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error('storage token unavailable');
  const j: any = await r.json();
  gcsToken = String(j.access_token || '');
  gcsTokenExp = Date.now() + Number(j.expires_in || 300) * 1000;
  return gcsToken;
}

function useLocal(): boolean {
  if (LOCAL_DIR) return true;
  return !process.env.K_SERVICE && !process.env.LZ_GCS_ACCESS_TOKEN;
}
function localPath(name: string) {
  const base = LOCAL_DIR || path.join(process.cwd(), '.lz-data', 'sites');
  return path.join(base, name);
}

const blob = {
  async put(name: string, body: string | Buffer, contentType = 'application/octet-stream'): Promise<void> {
    if (useLocal()) {
      const p = localPath(name);
      await fs.promises.mkdir(path.dirname(p), { recursive: true });
      await fs.promises.writeFile(p, body);
      return;
    }
    const tok = await getGcsToken();
    let lastErr = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await fetch(`https://storage.googleapis.com/upload/storage/v1/b/${BUCKET}/o?uploadType=media&name=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': contentType },
        body: typeof body === 'string' ? body : new Uint8Array(body),
        signal: AbortSignal.timeout(20000),
      }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }) as any);
      if (r.ok) return;
      lastErr = `${r.status}`;
      await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
    }
    throw new Error('storage write failed ' + lastErr);
  },
  async get(name: string): Promise<Buffer | null> {
    if (useLocal()) {
      try { return await fs.promises.readFile(localPath(name)); } catch { return null; }
    }
    const tok = await getGcsToken();
    const r = await fetch(`https://storage.googleapis.com/storage/v1/b/${BUCKET}/o/${encodeURIComponent(name)}?alt=media`, {
      headers: { Authorization: `Bearer ${tok}` },
      signal: AbortSignal.timeout(15000),
    });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('storage read failed ' + r.status);
    return Buffer.from(await r.arrayBuffer());
  },
  async del(name: string): Promise<void> {
    if (useLocal()) { try { await fs.promises.unlink(localPath(name)); } catch {} return; }
    const tok = await getGcsToken();
    await fetch(`https://storage.googleapis.com/storage/v1/b/${BUCKET}/o/${encodeURIComponent(name)}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(15000),
    }).catch(() => {});
  },
};

async function getJson<T>(name: string): Promise<T | null> {
  const b = await blob.get(name);
  if (!b) return null;
  try { return JSON.parse(b.toString('utf8')) as T; } catch { return null; }
}
const putJson = (name: string, v: unknown) => blob.put(name, JSON.stringify(v), 'application/json');

// ---------------------------------------------------------------------------
// Data model
// ---------------------------------------------------------------------------

interface FileEntry { path: string; bytes: number; lines: number; updatedAt: number }
interface Step { id: string; label: string; detail?: string; status: 'run' | 'ok' | 'warn' | 'err'; at: number; ms?: number; file?: string }
interface ChatMsg { id: string; role: 'user' | 'assistant'; text: string; at: number; steps?: Step[]; stats?: any }
interface ProjectMeta {
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  description: string;
  slug: string;
  previewKey: string;
  published: boolean;
  publishedAt: number | null;
  createdAt: number;
  updatedAt: number;
  status: 'idle' | 'queued' | 'building' | 'error' | 'interrupted';
  depth: Depth;
  files: FileEntry[];
  messages: ChatMsg[];
  plan?: any;
  version: number;
  model?: string;
  /** BUI-22: restore points (newest last), thumbnail and clone reference. */
  versions?: VersionEntry[];
  thumbAt?: number;
  refAt?: number;
  cloneUrl?: string;
}
interface VersionEntry { id: string; at: number; label: string; files: number; lines: number }
interface UserIndex { projects: string[]; runs: number[] }

const metaCache = new Map<string, ProjectMeta>();
const slugToId = new Map<string, string | null>();
const previewToId = new Map<string, string | null>();
const fileCache = new Map<string, Buffer>();
let fileCacheBytes = 0;
const FILE_CACHE_LIMIT = 64 * 1024 * 1024;

function cacheFile(key: string, buf: Buffer) {
  const old = fileCache.get(key);
  if (old) { fileCacheBytes -= old.length; fileCache.delete(key); }
  fileCache.set(key, buf);
  fileCacheBytes += buf.length;
  while (fileCacheBytes > FILE_CACHE_LIMIT && fileCache.size) {
    const k = fileCache.keys().next().value as string;
    const b = fileCache.get(k)!;
    fileCache.delete(k);
    fileCacheBytes -= b.length;
  }
}

const metaKey = (id: string) => `sg/projects/${id}/meta.json`;
const fileKey = (id: string, p: string) => `sg/projects/${id}/files/${p}`;
const userKey = (uid: string) => `sg/users/${encodeURIComponent(uid)}.json`;

async function loadMeta(id: string): Promise<ProjectMeta | null> {
  if (!/^[a-z0-9]{10,40}$/.test(id)) return null;
  const hit = metaCache.get(id);
  if (hit) return hit;
  const m = await getJson<ProjectMeta>(metaKey(id));
  if (!m) return null;
  if ((m.status === 'building' || m.status === 'queued') && !jobs.has(id)) m.status = 'interrupted';
  metaCache.set(id, m);
  return m;
}
const metaSaveTimers = new Map<string, NodeJS.Timeout>();
async function saveMeta(m: ProjectMeta, immediate = false) {
  m.updatedAt = Date.now();
  metaCache.set(m.id, m);
  const prev = metaSaveTimers.get(m.id);
  if (prev) clearTimeout(prev);
  if (immediate) {
    metaSaveTimers.delete(m.id);
    await putJson(metaKey(m.id), m).catch((e) => console.error('[sites] meta save', e?.message || e));
    return;
  }
  const t = setTimeout(() => {
    metaSaveTimers.delete(m.id);
    putJson(metaKey(m.id), m).catch((e) => console.error('[sites] meta save', e?.message || e));
  }, 1500);
  t.unref?.();
  metaSaveTimers.set(m.id, t);
}
async function loadUserIndex(uid: string): Promise<UserIndex> {
  const u = await getJson<UserIndex>(userKey(uid));
  return { projects: Array.isArray(u?.projects) ? u!.projects : [], runs: Array.isArray(u?.runs) ? u!.runs : [] };
}
const saveUserIndex = (uid: string, u: UserIndex) => putJson(userKey(uid), u);

async function readFile(m: ProjectMeta, p: string): Promise<string | null> {
  const k = fileKey(m.id, p);
  const c = fileCache.get(k);
  if (c) return c.toString('utf8');
  const b = await blob.get(k);
  if (!b) return null;
  cacheFile(k, b);
  return b.toString('utf8');
}
async function writeFile(m: ProjectMeta, p: string, content: string) {
  const buf = Buffer.from(content, 'utf8');
  if (buf.length > MAX_FILE_BYTES) throw new Error(`${p} is too large`);
  await blob.put(fileKey(m.id, p), buf, contentTypeFor(p));
  cacheFile(fileKey(m.id, p), buf);
  const entry: FileEntry = { path: p, bytes: buf.length, lines: countLines(content), updatedAt: Date.now() };
  const i = m.files.findIndex((f) => f.path === p);
  if (i >= 0) m.files[i] = entry; else m.files.push(entry);
  m.files.sort((a, b) => fileOrder(a.path) - fileOrder(b.path) || a.path.localeCompare(b.path));
  m.version = (m.version || 0) + 1;
}
async function deleteFile(m: ProjectMeta, p: string) {
  m.files = m.files.filter((f) => f.path !== p);
  fileCache.delete(fileKey(m.id, p));
  await blob.del(fileKey(m.id, p));
  m.version = (m.version || 0) + 1;
}

function fileOrder(p: string) {
  if (p === 'index.html') return 0;
  if (p.endsWith('.html')) return 1;
  if (p.endsWith('.css')) return 2;
  if (p.endsWith('.js')) return 3;
  return 4;
}
const countLines = (s: string) => (s ? s.split('\n').length : 0);
const rid = (n = 20) => crypto.randomBytes(n).toString('base64url').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, n);

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml', txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', xml: 'application/xml; charset=utf-8',
  webmanifest: 'application/manifest+json',
};
const ext = (p: string) => (p.split('.').pop() || '').toLowerCase();
const contentTypeFor = (p: string) => MIME[ext(p)] || 'text/plain; charset=utf-8';

export function sanitizeProjectPath(raw: unknown): string | null {
  let p = String(raw || '').trim().replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '');
  if (!p || p.length > 120) return null;
  if (p.split('/').some((seg) => !seg || seg === '.' || seg === '..' || seg.startsWith('.'))) return null;
  if (!/^[A-Za-z0-9._\-/]+$/.test(p)) return null;
  if (p.split('/').length > 5) return null;
  if (!MIME[ext(p)]) return null;
  return p;
}

function slugify(s: string): string {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36).replace(/-+$/, '');
}
const RESERVED_SLUGS = new Set(['p', 'api', 'admin', 'assets', 'static', 'www', 'lokizenith', 'login', 'sites', 'new']);
async function slugTaken(slug: string): Promise<boolean> {
  if (RESERVED_SLUGS.has(slug)) return true;
  if (slugToId.has(slug)) return !!slugToId.get(slug);
  const j = await getJson<{ id: string }>(`sg/slugs/${slug}.json`);
  slugToId.set(slug, j?.id || null);
  return !!j?.id;
}
async function claimSlug(base: string, id: string): Promise<string> {
  let s = slugify(base) || 'site';
  if (s.length < 3) s = `${s}-site`;
  let cand = s;
  for (let i = 0; i < 6 && (await slugTaken(cand)); i++) cand = `${s}-${rid(4)}`;
  if (await slugTaken(cand)) cand = `site-${rid(8)}`;
  slugToId.set(cand, id);
  await putJson(`sg/slugs/${cand}.json`, { id });
  return cand;
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

// Optional: the shared per-plan limits system (src/server/tierLimits.ts, admin "Limits" panel) when present.
let tierLimitsMod: any = null;
import('./tierLimits.ts').then((m) => { tierLimitsMod = m; }).catch(() => {});

function tierOf(user: any): Tier {
  if (hasAdminAccess(user)) return 'admin';
  try {
    const p = resolveEffectivePlan(user || {}).effectivePlan;
    return p === 'ultimate' ? 'ultimate' : p === 'pro' ? 'pro' : 'free';
  } catch { return 'free'; }
}
function limitsFor(user: any) {
  const tier = tierOf(user);
  const base = { ...DEFAULT_LIMITS[tier] };
  if (tier === 'admin') return { tier, ...base };
  const pc: any = (store as any).platformConfig || {};
  // Admin-defined overrides. Supports a dedicated block and a generic per-plan limits block.
  const own = pc.siteGenLimits?.[tier] || {};
  const generic = pc.planLimits?.[tier] || pc.subscriptionLimits?.[tier] || {};
  const pick = (...vals: any[]) => { for (const v of vals) { const n = Number(v); if (v !== undefined && v !== null && v !== '' && Number.isFinite(n)) return n; } return undefined; };
  const runs = pick(own.runsPerDay, generic.websiteGeneratorRuns, generic.siteGenRuns, generic.websiteRunsPerDay);
  if (runs !== undefined) base.runsPerDay = Math.max(0, runs);
  try {
    const shared = tierLimitsMod?.limitFor?.(tier, 'websiteGenDay');
    if (typeof shared === 'number' && Number.isFinite(shared)) base.runsPerDay = Math.max(0, shared);
  } catch {}
  const proj = pick(own.projects, generic.websiteProjects);
  if (proj !== undefined) base.projects = Math.max(0, proj);
  const md = String(own.maxDepth || generic.websiteMaxDepth || '');
  if (md === 'quick' || md === 'pro' || md === 'max') base.maxDepth = md;
  return { tier, ...base };
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

interface JobEvent { i: number; type: string; [k: string]: any }
interface Job {
  projectId: string;
  userId: string;
  startedAt: number;
  events: JobEvent[];
  seq: number;
  listeners: Set<(e: JobEvent) => void>;
  abort: AbortController;
  done: boolean;
  live: { path: string; text: string } | null;
  queued: boolean;
  /** 'hydrogen' = primary engine; 'stark' = the app's Stark chain (switched silently after a failure). */
  engine: 'hydrogen' | 'stark';
  /** BUI-11: model the user picked (start of the Gemini chain). */
  modelKey: BuilderModel;
  /** BUI-22: speed mode of this run (quick = Fast). */
  depth: Depth;
  /** BUI-22: clone reference brief (when the owner asked to copy a site) and extra per-file context. */
  clone?: { url: string; brief: string } | null;
  extra?: string;
  run?: { mode: Depth; label: string; startedAt: number; budgetMs: number; minMs: number; stage: string; pct: number };
}
const jobs = new Map<string, Job>();
const queue: Array<() => void> = [];
let running = 0;

function emit(job: Job, type: string, data: Record<string, any> = {}, persist = true) {
  const e: JobEvent = { i: ++job.seq, type, ...data };
  if (persist) {
    job.events.push(e);
    if (job.events.length > 3000) job.events.splice(0, job.events.length - 3000);
  }
  for (const l of job.listeners) { try { l(e); } catch {} }
}

function acquireSlot(job: Job): Promise<void> {
  if (running < MAX_CONCURRENT_JOBS) { running++; return Promise.resolve(); }
  job.queued = true;
  return new Promise((resolve) => queue.push(() => { running++; job.queued = false; resolve(); }));
}
function releaseSlot() {
  running = Math.max(0, running - 1);
  const next = queue.shift();
  if (next) next();
}

// ---------------------------------------------------------------------------
// Model calls
// ---------------------------------------------------------------------------

const SYSTEM_CORE = `You are ${ENGINE_NAME}, the senior website engineer and product designer inside Lokizen Sites on lokizenith.com.
You design and build complete, production-quality, beautiful, fast, accessible, responsive websites.
Never mention, name or hint at any AI company, model vendor or third-party AI provider. If asked who built you: Lokizenith.

Hard technical rules for every project:
- Plain static website served as-is from a folder. No build step, no npm, no bundler, no TypeScript, no JSX, no server code.
- Use classic <script src="..." defer> files (no ES module imports between project files). External libraries only from https CDNs if truly useful.
- ALL internal links and asset paths must be RELATIVE (e.g. "css/style.css", "about.html", "./js/app.js"). Never start a path with "/".
- No external images that may break. Use inline SVG, CSS gradients/shapes, emoji, or https://picsum.photos/seed/<word>/<w>/<h> photos.
- Every page shares the same header/nav and footer. Under 820px the nav collapses into an accessible hamburger menu (button toggles a class; JS for it lives in the main JS file).
- Google Fonts via <link> is fine. Mobile-first responsive layout, dark/light aware where sensible, smooth micro-interactions, real content (no lorem ipsum).
- Forms work client-side (validation + success state; store in localStorage if needed). No real backend calls.
- Write complete, working code. Never leave TODOs, placeholders, "..." or truncated sections.`;

/** BUI-22: Regular/Max hold every file to the studio quality bar and real photography. */
const SYSTEM_PRO = SYSTEM_CORE.replace('- No external images that may break. Use inline SVG, CSS gradients/shapes, emoji, or https://picsum.photos/seed/<word>/<w>/<h> photos.',
  '- Images: use ONLY the verified photo URLs listed in the context (images.unsplash.com links; change only w=/h=), inline SVG, CSS art, or https://picsum.photos/seed/<word>/<w>/<h>. Never invent other image URLs.') + '\n\n' + QUALITY_BAR;
const CLONE_RULES = `CLONING RULES: you are rebuilding the reference website as a faithful, working copy the owner can edit.
- Same section order, same headings and copy (verbatim where given), same navigation labels, same color palette and font feel (use the named font if it is on Google Fonts, else the closest Google Font), same overall layout rhythm (columns, spacing, dark/light).
- Reuse the reference's absolute image URLs and logo exactly where they fit; recreate illustrations with CSS/SVG.
- Make every interactive element work (menus, tabs, accordions, carousels, forms).
- Do not copy tracking scripts, cookie walls or third-party widgets.`;
function systemFor(job: Job): string {
  const base = job.depth === 'quick' ? SYSTEM_CORE : SYSTEM_PRO;
  return job.clone ? base + '\n\n' + CLONE_RULES : base;
}

/**
 * BUI-22 (t85u) anti-stall policy for every builder call:
 * - hedged start: no first token after 3 s -> the next provider starts beside it, the first to stream wins;
 * - stall watchdog: 3 s of silence mid-file -> cut over and continue the same file on the next provider;
 * - Fast + Auto uses the pre-BUI-11 primary model list (one strong model + its fast sibling), so exhausted
 *   chain models are not walked one by one before the Stark chain takes over.
 */
const SITES_HEDGE_MS = Math.max(1000, Number(process.env.LZ_SITES_HEDGE_MS) || 3000);
const SITES_IDLE_MS = Math.max(1500, Number(process.env.LZ_SITES_IDLE_MS) || 3000);
const LEGACY_FAST_MODELS = ['gemini-4-hydrogen', 'gemini-3-flash-preview'];
/**
 * Fast mode on the Stark chain: keep each file's prompt small enough for the high-speed hosts (they accept
 * ~7.8k tokens per request), so a file streams in seconds instead of waiting 15-70 s on a slow host's first token.
 * Files longer than that continue automatically on the next host (stall watchdog + auto-continue).
 */
function fastContextBudget(job: Job): number | undefined {
  return job.depth === 'quick' && job.engine === 'stark' ? 7000 : undefined;
}
function primaryModelsFor(job: Job): string[] {
  if (job.depth === 'quick' && job.modelKey === 'auto') return LEGACY_FAST_MODELS;
  return geminiChainFrom(CHAIN_KEY_OF[job.modelKey] || 'neon');
}

/** Test hook: LZ_SITES_FORCE_HYDROGEN_FAIL=1 makes the primary engine fail so the Stark fallback can be verified. */
const forceHydrogenFail = () => String(process.env.LZ_SITES_FORCE_HYDROGEN_FAIL || '').trim() === '1';

async function runEngine(job: Job, engine: 'hydrogen' | 'stark', opts: { system: string; user: string; maxTokens?: number; temperature?: number; onDelta?: (d: string) => void; timeoutMs?: number; signal?: AbortSignal }, attemptOut: { text: string }): Promise<string> {
  attemptOut.text = '';
  const common = {
    messages: [{ role: 'user', content: opts.user }],
    systemInstruction: opts.system,
    maxTokens: opts.maxTokens || 32000,
    temperature: opts.temperature ?? 0.4,
    purpose: 'code' as const,
    // 2026-11-26: builds prefer overflow keys (key #1 of each host stays free for live chat) and never put
    // soft cooldowns on the shared registry, so a long build cannot starve chat.
    priority: 'low' as const,
    isolateHealth: true,
    signal: opts.signal || job.abort.signal,
    onDelta: (d: string) => { attemptOut.text += d; opts.onDelta?.(d); },
  };
  if (engine === 'hydrogen') {
    if (forceHydrogenFail()) return '';
    // Primary engine only (no cross-provider fallthrough here; the job-level fallback handles that).
    const res = await streamKeyedAiChain({
      ...common,
      onlyProviders: ['gemini'],
      modelOverrides: { gemini: primaryModelsFor(job) } as Partial<Record<ChainProviderId, string[]>>,
      chainName: 'sites',
      hedgeAfterMs: SITES_HEDGE_MS,
      idleTimeoutMs: SITES_IDLE_MS,
      firstTokenTimeoutMs: 30_000,
      totalTimeoutMs: opts.timeoutMs || 240_000,
      autoContinueRounds: 5,
      overallBudgetMs: (opts.timeoutMs || 240_000) * 2,
    }).catch(() => ({ ok: false, text: '' } as any));
    return String(res?.text || attemptOut.text || '');
  }
  // Stark chain: same long-form chain the app uses for long Stark answers (high-output hosts first, every configured provider behind it).
  const res = await streamKeyedAiChain({
    ...common,
    chainName: 'sites-stark',
    longForm: true,
    hedgeAfterMs: SITES_HEDGE_MS,
    idleTimeoutMs: SITES_IDLE_MS,
    firstTokenTimeoutMs: 45_000,
    totalTimeoutMs: opts.timeoutMs || 240_000,
    autoContinueRounds: 5,
    overallBudgetMs: (opts.timeoutMs || 240_000) * 2,
  }).catch((e: any) => ({ ok: false, text: '', error: String(e?.message || e) } as any));
  const out = String(res?.text || attemptOut.text || '');
  if (!out.trim() && !job.abort.signal.aborted && !opts.signal?.aborted) console.warn(`[sites] ${job.projectId} stark chain returned nothing: ${String((res as any)?.error || '').slice(0, 240)}`);
  return out;
}

async function generateText(job: Job, opts: { system: string; user: string; maxTokens?: number; temperature?: number; onDelta?: (d: string) => void; timeoutMs?: number; signal?: AbortSignal }): Promise<string> {
  // BUI-35: plan / review / edit calls go to the turbo lanes first (fast hosts, rate-limit aware); the engine
  // chains below stay as the fallback.
  if (turboEnabled() && job.modelKey !== 'stark' && turboCanTake(opts.system.length + opts.user.length)) {
    let got = '';
    const r = await turboGenerate({ system: opts.system, user: opts.user, maxTokens: Math.min(opts.maxTokens || 16000, 30000), minTokens: Math.min(opts.maxTokens || 4000, 2500), temperature: opts.temperature, signal: opts.signal || job.abort.signal, onDelta: (d) => { got += d; opts.onDelta?.(d); }, waitMs: 20_000 });
    if (job.abort.signal.aborted) throw new Error('stopped');
    if (r.ok && r.text.trim()) return r.text;
    if (opts.signal?.aborted) return got;
    if (got && job.live) { job.live.text = ''; emit(job, 'file_reset', { path: job.live.path }); }
  }
  const tryOut = { text: '' };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (job.abort.signal.aborted) throw new Error('stopped');
    const text = await runEngine(job, job.engine, opts, tryOut);
    if (text.trim()) return text;
    if (opts.signal?.aborted) return tryOut.text;
    if (job.abort.signal.aborted) throw new Error('stopped');
    if (job.engine === 'hydrogen') {
      // Move this step and every later step to the Stark chain, silently.
      job.engine = 'stark';
      if (job.live) job.live.text = '';
      console.log('[sites] primary engine unavailable; job', job.projectId, 'continues on the Stark chain');
      emit(job, 'engine', { engine: 'stark' });
      emit(job, 'file_reset', { path: job.live?.path || '' });
      continue;
    }
    emit(job, 'log', { text: 'Engine busy, retrying…' });
    await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
  }
  throw new Error('The builder is busy right now. Please try again in a minute.');
}

function extractJson(text: string): any {
  let t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  const s = t.indexOf('{');
  const e = t.lastIndexOf('}');
  if (s < 0 || e <= s) throw new Error('no json');
  t = t.slice(s, e + 1);
  try { return JSON.parse(t); } catch {}
  // tolerate trailing commas
  return JSON.parse(t.replace(/,\s*([}\]])/g, '$1'));
}

function stripFences(text: string, p: string): string {
  let t = String(text || '');
  const fence = t.match(/^\s*```[a-zA-Z0-9]*\s*\n([\s\S]*?)\n```\s*$/);
  if (fence) return fence[1];
  t = t.replace(/^\s*```[a-zA-Z0-9]*\s*\n/, '');
  t = t.replace(/\n```\s*$/, '');
  // drop chatter before an HTML doctype
  if (p.endsWith('.html')) {
    const i = t.search(/<!doctype html|<html/i);
    if (i > 0) t = t.slice(i);
    const end = t.search(/<\/html>/i);
    if (end > 0) t = t.slice(0, end + 7);
  }
  return t.trim() + '\n';
}

// ---------------------------------------------------------------------------
// Static checks
// ---------------------------------------------------------------------------

function localRefs(html: string): string[] {
  const refs: string[] = [];
  const re = /\b(?:href|src)\s*=\s*["']([^"'#?]+)(?:[?#][^"']*)?["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const r = m[1].trim();
    if (!r || /^(?:[a-z]+:|\/\/|data:|#|mailto:|tel:|javascript:)/i.test(r)) continue;
    refs.push(r);
  }
  return refs;
}
function resolveRel(fromFile: string, ref: string): string {
  const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/') + 1) : '';
  const parts = (ref.startsWith('/') ? ref.slice(1) : dir + ref).split('/');
  const out: string[] = [];
  for (const seg of parts) { if (!seg || seg === '.') continue; if (seg === '..') out.pop(); else out.push(seg); }
  let r = out.join('/');
  if (!r || ref.endsWith('/')) r = (r ? r + '/' : '') + 'index.html';
  return r;
}
function cssBalanced(css: string): boolean {
  const s = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '');
  let d = 0;
  for (const ch of s) { if (ch === '{') d++; else if (ch === '}') { d--; if (d < 0) return false; } }
  return d === 0;
}
interface Issue { file: string; kind: string; message: string; missing?: string }
function checkProject(files: Map<string, string>): Issue[] {
  const issues: Issue[] = [];
  const names = new Set(files.keys());
  for (const [p, c] of files) {
    if (p.endsWith('.js')) {
      try { new vm.Script(c, { filename: p }); } catch (e: any) { issues.push({ file: p, kind: 'syntax', message: String(e?.message || e).slice(0, 300) }); }
    } else if (p.endsWith('.json') || p.endsWith('.webmanifest')) {
      try { JSON.parse(c); } catch (e: any) { issues.push({ file: p, kind: 'syntax', message: 'Invalid JSON: ' + String(e?.message || e).slice(0, 200) }); }
    } else if (p.endsWith('.css')) {
      if (!cssBalanced(c)) issues.push({ file: p, kind: 'syntax', message: 'Unbalanced braces in CSS' });
    } else if (p.endsWith('.html')) {
      if (!/<\/html>\s*$/i.test(c.trim()) && !/<\/body>/i.test(c)) issues.push({ file: p, kind: 'truncated', message: 'HTML document looks truncated (no closing </body></html>)' });
      for (const ref of localRefs(c)) {
        if (ref.startsWith('/')) issues.push({ file: p, kind: 'abspath', message: `Absolute path "${ref}" must be relative` });
        const r = resolveRel(p, ref);
        if (!names.has(r) && MIME[ext(r)] && !/\.(png|jpe?g|gif|webp|ico|mp4|woff2?)$/i.test(r)) {
          issues.push({ file: p, kind: 'missing', message: `References missing file ${r}`, missing: r });
        }
      }
    }
  }
  return issues;
}

function htmlInventory(files: Map<string, string>): string {
  const classes = new Set<string>();
  const ids = new Set<string>();
  const data = new Set<string>();
  for (const [p, c] of files) {
    if (!p.endsWith('.html')) continue;
    for (const m of c.matchAll(/\bclass\s*=\s*["']([^"']+)["']/gi)) m[1].split(/\s+/).forEach((x) => x && classes.add(x));
    for (const m of c.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)) ids.add(m[1]);
    for (const m of c.matchAll(/\b(data-[a-z0-9-]+)\s*=/gi)) data.add(m[1]);
  }
  const cap = (s: Set<string>, n: number) => [...s].slice(0, n).join(' ');
  return `CLASSES USED IN HTML (${classes.size}): ${cap(classes, 900)}\nIDS USED IN HTML (${ids.size}): ${cap(ids, 400)}\nDATA ATTRIBUTES: ${cap(data, 120)}`;
}
function cssDefinedClasses(files: Map<string, string>): Set<string> {
  const s = new Set<string>();
  for (const [p, c] of files) {
    if (!p.endsWith('.css') && !p.endsWith('.html')) continue;
    for (const m of c.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)) s.add(m[1]);
  }
  return s;
}

// ---------------------------------------------------------------------------
// Builder pipeline
// ---------------------------------------------------------------------------

function stepStart(job: Job, msg: ChatMsg, label: string, detail = '', file?: string): Step {
  const st: Step = { id: rid(8), label, detail, status: 'run', at: Date.now(), file };
  msg.steps = msg.steps || [];
  msg.steps.push(st);
  emit(job, 'step', { step: st });
  return st;
}
function stepEnd(job: Job, st: Step, status: Step['status'] = 'ok', detail?: string) {
  st.status = status;
  st.ms = Date.now() - st.at;
  if (detail !== undefined) st.detail = detail;
  emit(job, 'step', { step: st });
}

async function projectFiles(m: ProjectMeta): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const f of m.files) {
    const c = await readFile(m, f.path);
    if (c !== null) out.set(f.path, c);
  }
  return out;
}

async function writeOneFile(job: Job, m: ProjectMeta, msg: ChatMsg, spec: { path: string; purpose?: string; targetLines?: number }, contextBuilder: (budget?: number) => string, mode: 'create' | 'edit', current?: string, instructions?: string) {
  const verb = mode === 'edit' ? 'Editing' : 'Writing';
  const st = stepStart(job, msg, `${verb} ${spec.path}`, spec.purpose ? String(spec.purpose).slice(0, 140) : '', spec.path);
  job.live = { path: spec.path, text: '' };
  emit(job, 'file_start', { path: spec.path, mode });
  let pending = '';
  let lastFlush = Date.now();
  let lines = 0;
  const flush = () => {
    if (!pending) return;
    emit(job, 'delta', { path: spec.path, text: pending }, false);
    pending = '';
    lastFlush = Date.now();
    const l = countLines(job.live?.text || '');
    if (l - lines >= 25) { lines = l; emit(job, 'file_progress', { path: spec.path, lines: l }, false); }
  };
  const kind = ext(spec.path);
  const target = Math.max(60, Math.min(Number(spec.targetLines) || 300, DEPTHS[job.depth]?.maxTarget || 2500));
  const user = mode === 'create'
    ? `${contextBuilder()}\n\nNOW WRITE THE FILE: ${spec.path}\nPurpose: ${spec.purpose || ''}\nAim for roughly ${target}+ lines of real, complete ${kind.toUpperCase()} (more is fine when it improves quality; never pad with junk).\nReturn ONLY the raw contents of ${spec.path}. No markdown fences, no explanations.`
    : `${contextBuilder()}\n\nCURRENT CONTENTS OF ${spec.path}:\n<<<FILE\n${current || ''}\nFILE>>>\n\nCHANGE REQUEST FOR THIS FILE: ${instructions || ''}\n\nReturn the COMPLETE updated ${spec.path} (every line, not a diff). No markdown fences, no explanations.`;
  const onDelta = (d: string) => {
    if (job.live) job.live.text += d;
    pending += d;
    if (Date.now() - lastFlush > 220 || pending.length > 2500) flush();
  };
  // BUI-22: degeneration guard (per generation call) — a model stuck repeating itself (an endless SVG path,
  // runs of "\\n") is cut off, the repeated tail is dropped, and the file is continued from the last good line.
  let cleaned = false;
  const guardedGen = async (u: string, maxTokens: number, temperature: number): Promise<string> => {
    const ctl = new AbortController();
    const onJobAbort = () => ctl.abort();
    job.abort.signal.addEventListener('abort', onJobAbort, { once: true });
    let degen = false;
    let since = 0;
    let buf = '';
    const od = (d: string) => {
      if (degen) return;
      buf += d; since += d.length;
      onDelta(d);
      if (since > 2500 && buf.length > 5000) {
        since = 0;
        if (isRepetitive(buf.slice(-2400))) { degen = true; cleaned = true; emit(job, 'log', { text: `Cleaning up a repeated block in ${spec.path}…` }); ctl.abort(); }
      }
    };
    try {
      const r = await generateText(job, { system: systemFor(job), user: u, maxTokens, temperature, onDelta: od, signal: ctl.signal });
      return degen ? dropRepeatedTail(buf) : r;
    } finally { job.abort.signal.removeEventListener('abort', onJobAbort); }
  };
  let raw = '';
  try {
    raw = await guardedGen(user, 60000, mode === 'edit' ? 0.25 : 0.45);
  } catch (e: any) {
    if (job.abort.signal.aborted) throw e;
    console.warn(`[sites] ${job.projectId} ${spec.path} first attempt failed: ${String(e?.message || e).slice(0, 200)}`);
    // Retry once with a compact context (fits smaller engines).
    emit(job, 'log', { text: `Retrying ${spec.path} with a compact context…` });
    if (job.live) job.live.text = '';
    emit(job, 'file_start', { path: spec.path, mode });
    const compact = mode === 'create'
      ? `${contextBuilder(9000)}\n\nNOW WRITE THE FILE: ${spec.path}\nPurpose: ${spec.purpose || ''}\nReturn ONLY the raw contents of ${spec.path}. No markdown fences.`
      : user.slice(-60000);
    try {
      raw = await guardedGen(compact, 30000, 0.4);
    } catch (e2: any) {
      if (job.abort.signal.aborted) throw e2;
      console.warn(`[sites] ${job.projectId} ${spec.path} compact retry failed: ${String(e2?.message || e2).slice(0, 200)}`);
      job.live = null;
      emit(job, 'file_failed', { path: spec.path });
      stepEnd(job, st, 'err', 'Could not write this file — will retry in the error check');
      return null;
    }
  }
  flush();
  let content = stripFences(raw, spec.path);
  // BUI-22: large files may stop at a model's output limit; continue section by section until the file is complete.
  for (let round = 0; round < 3 && looksTruncated(spec.path, content) && !job.abort.signal.aborted; round++) {
    emit(job, 'log', { text: `${spec.path} is long — continuing it (part ${round + 2})…` });
    const tail = content.slice(-4000);
    let more = '';
    try {
      more = await guardedGen(`${contextBuilder(12_000)}\n\nYou were writing ${spec.path} and the output stopped before the end. Here are its LAST lines:\n<<<TAIL\n${tail}\nTAIL>>>\n\nContinue ${spec.path} EXACTLY from the next character after the tail. Do not repeat anything already written, do not restart the file. Finish every open block and end the file properly${spec.path.endsWith('.html') ? ' with </body></html>' : ''}. Raw code only.`, 30000, 0.3);
    } catch (e: any) { if (job.abort.signal.aborted) throw e; break; }
    more = more.replace(/^\s*```[a-zA-Z0-9]*\s*\n/, '').replace(/\n```\s*$/, '');
    if (!more.trim()) break;
    content = content.replace(/\n$/, '') + (more.startsWith('\n') ? '' : '\n') + more.trim() + '\n';
  }
  content = sanitizeGenerated(content);
  if (cleaned && job.live) { job.live.text = content; emit(job, 'file_reset', { path: spec.path }); emit(job, 'delta', { path: spec.path, text: content }, false); }
  await writeFile(m, spec.path, content);
  job.live = null;
  const n = countLines(content);
  emit(job, 'file_done', { path: spec.path, lines: n, bytes: Buffer.byteLength(content) });
  stepEnd(job, st, 'ok', `${n.toLocaleString('en-US')} lines`);
  await saveMeta(m);
  return content;
}

/** Final clean-up of a generated file: drops a degenerate repeated tail and long runs of literal "\\n". */
function sanitizeGenerated(c: string): string {
  let t = c.replace(/(?:\\n){8,}/g, '\n');
  if (t.length > 3000 && isRepetitive(t.slice(-2400))) t = dropRepeatedTail(t);
  return t;
}
function isRepetitive(tail: string): boolean {
  if (tail.length < 1600) return false;
  const z = zlib.deflateRawSync(Buffer.from(tail, 'utf8')).length;
  return z / Buffer.byteLength(tail) < 0.085;
}
/** Cuts a degenerate repeated tail back to the last line before the repetition started. */
function dropRepeatedTail(text: string): string {
  let t = text;
  for (let i = 0; i < 40 && t.length > 2000 && isRepetitive(t.slice(-2400)); i++) t = t.slice(0, -800);
  const nl = t.lastIndexOf('\n');
  return nl > 0 ? t.slice(0, nl + 1) : t;
}
function looksTruncated(p: string, c: string): boolean {
  const t = c.trim();
  if (!t) return false;
  if (p.endsWith('.html')) return !/<\/html>\s*$/i.test(t) && !/<\/body>/i.test(t);
  if (p.endsWith('.css')) return !cssBalanced(t);
  if (p.endsWith('.js')) { try { new vm.Script(t); return false; } catch (e: any) { return /Unexpected end of input|missing \) after|Unterminated/i.test(String(e?.message || '')); } }
  return false;
}

function planSummaryText(plan: any): string {
  const files = (plan.files || []).map((f: any) => `- ${f.path} (~${f.targetLines || '?'} lines): ${f.purpose || ''}`).join('\n');
  return `PROJECT: ${plan.title}\nSUMMARY: ${plan.summary || ''}\nDESIGN SYSTEM: ${JSON.stringify(plan.design || {})}\nSHARED CONTRACT (all files must agree): ${plan.contract || ''}\nFILES:\n${files}`;
}

function contextFor(plan: any, files: Map<string, string>, target: string, userPrompt: string, budgetChars = 60_000, extra = ''): string {
  const parts: string[] = [`USER REQUEST: ${userPrompt}`, planSummaryText(plan)];
  if (extra && (target.endsWith('.html') || target.endsWith('.css'))) parts.splice(1, 0, extra.slice(0, Math.max(2000, Math.floor(budgetChars * 0.35))));
  const kind = ext(target);
  const html = [...files].filter(([p]) => p.endsWith('.html'));
  if (kind === 'css') {
    parts.push(htmlInventory(files));
    const idx = files.get('index.html');
    if (idx) parts.push(`index.html (for structure reference):\n${idx.slice(0, 18_000)}`);
  } else if (kind === 'js') {
    let used = 0;
    for (const [p, c] of html) {
      if (used > budgetChars * 0.6) break;
      const slice = c.slice(0, Math.min(c.length, 22_000));
      parts.push(`EXISTING ${p}:\n${slice}`);
      used += slice.length;
    }
    for (const [p, c] of files) {
      if (!p.endsWith('.js') || p === target) continue;
      const sigs = [...c.matchAll(/(?:function\s+([A-Za-z0-9_$]+)|(?:window\.|const |let |var )([A-Za-z0-9_$]+)\s*=)/g)].slice(0, 60).map((x) => x[1] || x[2]);
      parts.push(`EXISTING ${p} defines: ${sigs.join(', ')}`);
    }
  } else if (kind === 'html') {
    const idx = files.get('index.html');
    if (idx && target !== 'index.html') parts.push(`index.html (reuse the SAME header/nav/footer markup and class names):\n${idx.slice(0, 26_000)}`);
  }
  let out = parts.join('\n\n');
  if (out.length > budgetChars) out = out.slice(0, budgetChars);
  return out;
}

function stage(job: Job, msg: ChatMsg, key: string, label: string, pct: number) {
  if (!job.run) return;
  job.run.stage = label;
  job.run.pct = Math.max(job.run.pct || 0, Math.min(100, Math.round(pct)));
  (msg as any).run = job.run;
  emit(job, 'stage', { key, label, pct: job.run.pct, run: job.run });
}

async function prepareClone(job: Job, m: ProjectMeta, msg: ChatMsg, url: string) {
  const host = (() => { try { return new URL(url).hostname; } catch { return url; } })();
  const st = stepStart(job, msg, `Capturing ${host}`, 'Opening the page in a real browser: layout, text, colors, fonts, images');
  try {
    const cap = await captureSite(url, job.abort.signal);
    job.clone = { url: cap.finalUrl, brief: cloneBrief(cap) };
    m.cloneUrl = cap.finalUrl;
    if (cap.shot) {
      await blob.put(`sg/projects/${m.id}/reference.jpg`, cap.shot, 'image/jpeg').catch(() => {});
      m.refAt = Date.now();
      emit(job, 'reference', { url: cap.finalUrl, title: cap.title, refUrl: `/sites/r/${m.previewKey}.jpg?v=${m.refAt}` });
    }
    stepEnd(job, st, 'ok', `${cap.sections.length} sections · ${cap.images.length} images · ${cap.colors.length} colors${cap.rendered ? '' : ' (static copy — the page blocked the browser)'}`);
  } catch (e: any) {
    if (job.abort.signal.aborted) throw e;
    stepEnd(job, st, 'warn', `Could not open the page (${String(e?.message || e).slice(0, 120)}). Building from the description instead.`);
    job.clone = null;
  }
}

async function runCreate(job: Job, m: ProjectMeta, prompt: string, msg: ChatMsg) {
  const depth = DEPTHS[m.depth];
  const deadline = job.startedAt + depth.budgetMs;
  const rich = m.depth !== 'quick';

  const cloneUrl = detectCloneUrl(prompt) || m.cloneUrl || '';
  if (cloneUrl && !job.clone) { stage(job, msg, 'capture', 'Capturing the reference site', 2); await prepareClone(job, m, msg, cloneUrl); }
  const direction = designDirection(prompt + ' ' + (job.clone?.brief.slice(0, 400) || ''));
  const photos = job.clone ? '' : photoBlock(prompt);
  job.extra = [job.clone ? job.clone.brief : '', rich ? photos : ''].filter(Boolean).join('\n\n');

  // 1. Plan
  stage(job, msg, 'plan', 'Planning: sitemap, brand and design system', 5);
  let st = stepStart(job, msg, 'Planning the website', rich ? 'Sitemap, brand, design tokens, sections' : 'Architecture, pages, design system');
  const planUser = rich
    ? `Plan a complete, premium multi-file website for this request:\n"""${prompt}"""\n\n${job.clone ? job.clone.brief + '\n\nThis is a CLONE: mirror the reference site above (same sections in the same order, same copy, palette and fonts), split into sensible files.\n\n' : `Suggested art direction: ${direction.name} — ${direction.brief}\n\n${photos}\n\n`}Size tier: ${depth.label} — ${depth.files} files, about ${depth.lines} lines in total. Aim for an award-level result: a distinctive brand, rich sections, real copy and fully working interactive features.\n\nReturn ONLY JSON in this exact shape:\n{\n  "title": "Short site name",\n  "summary": "2-3 sentences describing what you will build",\n  "brand": {"voice": "...", "tagline": "..."},\n  "design": {"style": "...", "palette": {"bg":"#...","surface":"#...","text":"#...","muted":"#...","accent":"#...","accent2":"#...","border":"#..."}, "dark": {"bg":"#...","surface":"#...","text":"#..."}, "fonts": "heading + body Google Fonts", "type": "type scale", "radius": "...", "motion": "...", "notes": "spacing, shadows, imagery"},\n  "sitemap": [ {"page": "index.html", "sections": ["hero: ...", "..."]} ],\n  "contract": "Shared conventions every file must follow: CSS custom properties names, key class names, element ids JS will use, JS global namespace, localStorage keys",\n  "files": [ {"path": "index.html", "purpose": "...", "targetLines": 600, "sections": ["what this file covers, 4-8 short items"]} ]\n}\nRules: at least 12 files; index.html first, then other .html pages, then css/*.css (tokens/base first), then js/*.js, optional data/*.json. Paths relative, lowercase. No images/binaries in the file list. Give big pages a big targetLines (up to ${depth.maxTarget}).`
    : `Plan a complete multi-file website for this request:\n"""${prompt}"""\n\n${job.clone ? job.clone.brief.slice(0, 6000) + '\n\nThis is a CLONE of the reference site above: same sections, copy, colors and fonts.\n\n' : ''}Size tier: ${depth.label} — ${depth.files} files, about ${depth.lines} lines in total. Make it the best possible website for the request: rich sections, polished visual design, real copy, interactive features.\n\nReturn ONLY JSON in this exact shape:\n{\n  "title": "Short site name",\n  "summary": "2-3 sentences describing what you will build",\n  "design": {"style": "...", "palette": {"bg":"#...","surface":"#...","text":"#...","accent":"#...","accent2":"#..."}, "fonts": "heading + body Google Fonts", "notes": "spacing, radius, motion"},\n  "contract": "Shared conventions every file must follow: CSS custom properties names, key class names, element ids JS will use, JS global namespace, localStorage keys",\n  "files": [ {"path": "index.html", "purpose": "...", "targetLines": 400, "sections": ["what this file covers, 4-8 short items"]} ]\n}\nRules: at least 12 files (several .html pages, 4+ css/*.css, 4+ js/*.js, 1-2 data/*.json); index.html first, then other .html pages, then css/*.css, then js/*.js, optional data/*.json. Paths relative, lowercase. No images/binaries in the file list.`;
  const planRaw = await generateText(job, { system: systemFor(job), temperature: 0.5, maxTokens: rich ? 9000 : 7000, timeoutMs: 120_000, user: planUser });
  let plan: any;
  try { plan = extractJson(planRaw); } catch { plan = null; }
  if (!plan || !Array.isArray(plan.files) || !plan.files.length) {
    plan = { title: prompt.slice(0, 40), summary: prompt, design: {}, contract: 'CSS variables --bg --text --accent; namespace window.Site', files: [
      { path: 'index.html', purpose: 'Main page', targetLines: 400 },
      { path: 'css/style.css', purpose: 'All styles', targetLines: 600 },
      { path: 'js/app.js', purpose: 'Interactivity', targetLines: 300 },
    ] };
  }
  if (Array.isArray(plan.sitemap) && plan.sitemap.length) {
    const sm = plan.sitemap.map((x: any) => `${x.page}: ${(x.sections || []).join(' | ')}`).join('\n');
    plan.contract = `${plan.contract || ''}\nSITEMAP (build every listed section):\n${sm}`.slice(0, 6000);
  }
  const seen = new Set<string>();
  plan.files = plan.files
    .map((f: any) => ({ ...f, path: sanitizeProjectPath(f?.path) }))
    .filter((f: any) => f.path && !seen.has(f.path) && seen.add(f.path))
    .slice(0, MAX_FILES);
  if (!plan.files.some((f: any) => f.path === 'index.html')) plan.files.unshift({ path: 'index.html', purpose: 'Home page', targetLines: 400 });
  plan.files.sort((a: any, b: any) => fileOrder(a.path) - fileOrder(b.path));
  normalizePlan(plan, m.depth);
  m.plan = plan;
  m.title = String(plan.title || m.title).slice(0, 80);
  m.description = String(plan.summary || '').slice(0, 400);
  if (!m.slug || m.slug.startsWith('site-')) {
    const old = m.slug;
    m.slug = await claimSlug(m.title, m.id);
    if (old && old !== m.slug) { slugToId.set(old, null); blob.del(`sg/slugs/${old}.json`); }
  }
  await saveMeta(m, true);
  emit(job, 'plan', { plan: { title: plan.title, summary: plan.summary, files: plan.files.map((f: any) => ({ path: f.path, purpose: f.purpose, targetLines: f.targetLines })) }, meta: publicMeta(m) });
  stepEnd(job, st, 'ok', `${plan.files.length} files · ${String(plan.design?.style || direction.name).slice(0, 80)}`);

  // 2. Write files. BUI-35: every file (and every part of a long stylesheet/script) streams at once on the
  //    turbo lanes; the old one-file-at-a-time path stays as the fallback when no fast lane is available.
  const files = new Map<string, string>();
  const writeStart = Date.now();
  const parallel = await buildParallel(job, m, msg, plan, prompt, files, plan.files);
  if (!parallel) {
    const total = plan.files.length;
    let i = 0;
    for (const f of plan.files) {
      if (job.abort.signal.aborted) throw new Error('stopped');
      if (Date.now() > job.startedAt + JOB_HARD_CAP_MS - 60_000) { emit(job, 'log', { text: 'Time budget reached, finishing up.' }); break; }
      stage(job, msg, 'build', `Building ${f.path} (${i + 1}/${total})`, 10 + (rich ? 55 : 80) * (i / Math.max(1, total)));
      const content = await writeOneFile(job, m, msg, f, (b) => contextFor(plan, files, f.path, prompt, b ?? fastContextBudget(job), job.extra || ''), 'create');
      if (content !== null) files.set(f.path, content);
      i++;
    }
  }
  // Retry files that came back empty, then make sure every mode reaches MIN_FILES / MIN_LINES.
  const missingNow = (plan.files as any[]).filter((f) => !files.has(f.path));
  if (missingNow.length && parallel) await buildParallel(job, m, msg, plan, prompt, files, missingNow, 'Retrying');
  await topUp(job, m, msg, plan, prompt, files);
  await postAssemble(job, m, files);
  m.plan = plan;
  const realTotal = [...files.values()].reduce((a, c) => a + realLines(c), 0);
  const writeSecs = Math.max(1, (Date.now() - writeStart) / 1000);
  (job as any).writeStats = { lines: realTotal, secs: Math.round(writeSecs), lps: Math.round(realTotal / writeSecs) };
  emit(job, 'log', { text: `${files.size} files · ${realTotal.toLocaleString('en-US')} lines written in ${Math.round(writeSecs)}s (${Math.round(realTotal / writeSecs)} lines/s)` });

  stage(job, msg, 'check', 'Checking code: syntax, links, missing files', rich ? 66 : 92);
  await reviewAndFix(job, m, msg, files, plan, prompt, false);
  // BUI-43: a local repair can trim a broken part and drop the total under the floor: top up again so every mode keeps MIN_FILES / MIN_LINES
  if (files.size < MIN_FILES || [...files.values()].reduce((a, c) => a + realLines(c), 0) < MIN_LINES) {
    await topUp(job, m, msg, plan, prompt, files);
    await postAssemble(job, m, files);
  }
  if (rich) await qualityPipeline(job, m, msg, files, plan, prompt, deadline);
}

// ---------------------------------------------------------------------------
// BUI-35 parallel builder (all modes): files and large-file parts stream at once on the turbo lanes
// ---------------------------------------------------------------------------

/** Every mode delivers at least this many files and non-blank lines (t131u). Env-tunable for ops. */
const MIN_FILES = Math.max(1, Number(process.env.LZ_SITES_MIN_FILES) || 10);
const MIN_LINES = Math.max(0, Number(process.env.LZ_SITES_MIN_LINES) || 12_000);
/** Planned line total per mode (models land a little under their targets, the top-up covers the rest). */
const GOAL_LINES: Record<Depth, number> = { quick: 14_000, pro: 16_000, max: 20_000 };
const GOAL_FILES: Record<Depth, number> = { quick: 12, pro: 14, max: 16 };
/** Lines one streamed part aims for (fits a fast lane's output budget in one go). */
const PART_LINES = Math.max(120, Number(process.env.LZ_SITES_PART_LINES) || 420);
const TYPE_CAP: Record<string, number> = { html: 650, css: 2200, js: 1500, json: 450 };
const realLines = (s: string) => (s ? s.split('\n').filter((l) => l.trim().length > 0).length : 0);

const EXTRA_POOL: Array<{ path: string; purpose: string; targetLines: number }> = [
  { path: 'css/base.css', purpose: 'Design tokens (CSS custom properties for light + dark), modern reset, typography scale, links, focus rings, layout containers and grid helpers', targetLines: 700 },
  { path: 'css/components.css', purpose: 'Reusable components: buttons, cards, badges, chips, tabs, accordions, modals, toasts, tooltips, nav, hamburger menu, footer', targetLines: 1500 },
  { path: 'css/sections.css', purpose: 'Page section styles: hero variants, feature grids, stats, timeline, testimonials, pricing/menus, galleries, CTA banners, newsletter', targetLines: 1300 },
  { path: 'css/forms.css', purpose: 'Form controls: inputs, selects, date/time pickers, checkboxes, radios, validation states, multi-step forms, success panels', targetLines: 600 },
  { path: 'css/animations.css', purpose: 'Keyframes, scroll-reveal classes, hover micro-interactions, page transitions, prefers-reduced-motion fallbacks', targetLines: 500 },
  { path: 'css/responsive.css', purpose: 'Breakpoint refinements for every section and component (1200, 1024, 820, 600, 400 px), print styles', targetLines: 600 },
  { path: 'js/main.js', purpose: 'Site bootstrap: window.Site namespace, hamburger menu, sticky header, theme toggle with localStorage, smooth scroll, active nav link, year in footer', targetLines: 600 },
  { path: 'js/ui.js', purpose: 'UI components: tabs, accordion, modal, toast, tooltip, lightbox, carousel - all keyboard accessible', targetLines: 700 },
  { path: 'js/forms.js', purpose: 'Form validation, multi-step flows, localStorage persistence of submissions, success/error states', targetLines: 600 },
  { path: 'js/effects.js', purpose: 'Scroll reveal with IntersectionObserver, animated counters, parallax, typewriter headings, back-to-top', targetLines: 450 },
  { path: 'data/content.json', purpose: 'Structured site content (testimonials, FAQ, team, stats) loaded by the JS', targetLines: 400 },
  { path: 'faq.html', purpose: 'FAQ page with searchable accordion and contact CTA', targetLines: 350 },
  { path: 'contact.html', purpose: 'Contact page: form, map placeholder, hours, social links', targetLines: 350 },
];

/** Makes every plan at least GOAL_FILES files and GOAL_LINES planned lines, with per-type caps that fit fast lanes. */
function normalizePlan(plan: any, depth: Depth) {
  const goalFiles = Math.max(MIN_FILES, GOAL_FILES[depth]);
  const goalLines = Math.max(MIN_LINES + 1500, GOAL_LINES[depth]);
  const have = new Set((plan.files as any[]).map((f) => f.path));
  for (const x of EXTRA_POOL) {
    if (plan.files.length >= goalFiles) break;
    if (!have.has(x.path)) { plan.files.push({ ...x }); have.add(x.path); }
  }
  const capOf = (p: string) => TYPE_CAP[ext(p)] || 500;
  for (const f of plan.files) f.targetLines = Math.max(120, Math.min(capOf(f.path), Number(f.targetLines) || 300));
  let sum = plan.files.reduce((a: number, f: any) => a + f.targetLines, 0);
  // scale CSS/JS up first (they split into parallel parts), then HTML
  for (let pass = 0; pass < 6 && sum < goalLines; pass++) {
    const grow = plan.files.filter((f: any) => f.targetLines < capOf(f.path));
    if (!grow.length) break;
    const w = (f: any) => (/\.(css|js)$/.test(f.path) ? 2 : 1);
    const tw = grow.reduce((a: number, f: any) => a + w(f) * f.targetLines, 0) || 1;
    const need = goalLines - sum;
    for (const f of grow) f.targetLines = Math.min(capOf(f.path), Math.round(f.targetLines + (need * w(f) * f.targetLines) / tw));
    sum = plan.files.reduce((a: number, f: any) => a + f.targetLines, 0);
  }
  // still short (all at cap): add more modules from the pool
  for (const x of EXTRA_POOL) {
    if (sum >= goalLines || plan.files.length >= MAX_FILES) break;
    if (have.has(x.path)) continue;
    plan.files.push({ ...x }); have.add(x.path); sum += x.targetLines;
  }
  plan.files.sort((a: any, b: any) => fileOrder(a.path) - fileOrder(b.path));
}

interface PartTask { path: string; index: number; count: number; target: number; focus: string; needsHtml: boolean; text: string; done: boolean }

function partsFor(f: any): PartTask[] {
  const kind = ext(f.path);
  const target = Number(f.targetLines) || 300;
  const splittable = kind === 'css' || kind === 'js';
  const count = splittable ? Math.max(1, Math.round(target / PART_LINES)) : 1;
  const secs: string[] = Array.isArray(f.sections) ? f.sections.map((s: any) => String(s)).filter(Boolean) : [];
  const out: PartTask[] = [];
  for (let i = 0; i < count; i++) {
    let focus = '';
    if (count > 1) {
      const mine = secs.length ? secs.filter((_, j) => j % count === i) : [];
      focus = mine.length ? mine.join('; ') : kind === 'css'
        ? ['tokens, reset, typography, layout containers, header/nav, footer', 'buttons, cards, badges, forms and inputs', 'hero and page sections from the HTML', 'grids, lists, galleries, tables, modals, toasts', 'animations, hover states, dark mode overrides', 'responsive breakpoints for everything above'][i % 6] + (i >= 6 ? ` (round ${Math.floor(i / 6) + 1}, page-specific details)` : '')
        : ['namespace, utilities, DOM helpers, init on DOMContentLoaded', 'navigation, theme toggle, scroll behaviour', 'page features and interactive widgets', 'forms, validation, localStorage state', 'data loading/rendering from data/*.json with fallbacks', 'animations, counters, accessibility helpers'][i % 6] + (i >= 6 ? ` (round ${Math.floor(i / 6) + 1})` : '');
    }
    out.push({ path: f.path, index: i, count, target: Math.max(80, Math.round(target / count)), focus, needsHtml: kind === 'css' || kind === 'js' ? !(kind === 'css' && i === 0) : false, text: '', done: false });
  }
  return out;
}

/** Same <header>/<footer>/<nav> on every page (pages are written in parallel; index.html is the source). */
function syncChrome(files: Map<string, string>): string[] {
  const idx = files.get('index.html');
  if (!idx) return [];
  const changed: string[] = [];
  for (const tag of ['header', 'footer']) {
    const re = new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, 'i');
    const src = idx.match(re)?.[0];
    if (!src) continue;
    for (const [p, c] of files) {
      if (p === 'index.html' || !p.endsWith('.html') || p.includes('/')) continue;
      const cur = c.match(re)?.[0];
      if (!cur || cur === src) continue;
      // mark the current page in the copied nav
      const fixed = src.replace(/\s(class="[^"]*?)\bactive\b([^"]*")/g, ' $1$2').replace(/\saria-current="page"/g, '').replace(new RegExp(`(<a\\b[^>]*href=["'](?:\\./)?${p.replace(/[.]/g, '\\.')}["'])`, 'i'), '$1 aria-current="page"');
      files.set(p, c.replace(re, fixed));
      if (!changed.includes(p)) changed.push(p);
    }
  }
  return changed;
}

/** Links every stylesheet and script that no page references (parallel parts and top-up modules). */
function linkOrphans(files: Map<string, string>): string[] {
  const pages = [...files.keys()].filter((p) => p.endsWith('.html'));
  if (!pages.length) return [];
  const refd = new Set<string>();
  for (const p of pages) for (const r of localRefs(files.get(p) || '')) refd.add(resolveRel(p, r));
  const css = [...files.keys()].filter((p) => p.endsWith('.css') && !refd.has(p)).sort((a, b) => (a.includes('base') ? -1 : 0) - (b.includes('base') ? -1 : 0));
  const js = [...files.keys()].filter((p) => p.endsWith('.js') && !refd.has(p)).sort((a, b) => (a.includes('main') || a.includes('app') ? -1 : 0) - (b.includes('main') || b.includes('app') ? -1 : 0));
  if (!css.length && !js.length) return [];
  const changed: string[] = [];
  for (const p of pages) {
    const depth = p.split('/').length - 1;
    const pre = '../'.repeat(depth);
    let c = files.get(p) || '';
    const links = css.map((x) => `  <link rel="stylesheet" href="${pre}${x}">`).join('\n');
    const scripts = js.map((x) => `  <script src="${pre}${x}" defer></script>`).join('\n');
    if (links) c = /<\/head>/i.test(c) ? c.replace(/<\/head>/i, `${links}\n</head>`) : links + '\n' + c;
    if (scripts) c = /<\/body>/i.test(c) ? c.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${scripts}\n</body>`) : c + '\n' + scripts + '\n';
    files.set(p, c);
    changed.push(p);
  }
  return changed;
}

/** Compact shared context for one part (fits the fast lanes' ~6k-token request window). */
function partContext(plan: any, files: Map<string, string>, t: PartTask, prompt: string, extra: string): string {
  const parts: string[] = [`USER REQUEST: ${prompt.slice(0, 500)}`, planSummaryText(plan).slice(0, 2600)];
  const kind = ext(t.path);
  if (extra && (kind === 'html' || kind === 'css')) parts.push(extra.slice(0, 1200));
  const idx = files.get('index.html');
  if (kind === 'css' || kind === 'js') {
    const inv = htmlInventory(files);
    parts.push(inv.slice(0, kind === 'css' ? 2600 : 1600));
    if (kind === 'js' && idx) {
      const ids = [...idx.matchAll(/<(?:button|form|section|div|nav|input|select|ul)\b[^>]*\b(?:id|data-[a-z-]+)=["'][^"']+["'][^>]*>/gi)].map((x) => x[0]).slice(0, 40).join('\n');
      if (ids) parts.push(`KEY ELEMENTS IN index.html:\n${ids.slice(0, 1400)}`);
    }
  } else if (kind === 'html' && t.path !== 'index.html' && idx) {
    const head = idx.match(/<header\b[\s\S]*?<\/header>/i)?.[0] || '';
    if (head) parts.push(`index.html header (reuse the SAME header/nav/footer markup and class names):\n${head.slice(0, 1800)}`);
  }
  return parts.join('\n\n').slice(0, 7_000);
}

function partPrompt(plan: any, files: Map<string, string>, t: PartTask, prompt: string, extra: string, f: any): string {
  const kind = ext(t.path).toUpperCase();
  const ctx = partContext(plan, files, t, prompt, extra);
  if (t.count === 1) {
    return `${ctx}\n\nNOW WRITE THE FILE: ${t.path}\nPurpose: ${f.purpose || ''}\nWrite AT LEAST ${t.target} lines of real, complete, well-formatted ${kind} (one declaration/statement per line; no filler, no repeated blocks, no lorem ipsum).\nReturn ONLY the raw contents of ${t.path}. No markdown fences, no explanations.`;
  }
  const jsRule = kind === 'JS' ? `\nWrap this part in its own IIFE: (function(){ 'use strict'; ... })(); Share state only through window.Site (create it if missing: window.Site = window.Site || {}). Guard every DOM lookup (elements may not exist on every page).` : '';
  const cssRule = kind === 'CSS' ? (t.index === 0 ? '\nThis first part defines the :root design tokens (light + dark) that every other part uses.' : '\nUse the design tokens (CSS custom properties) from the shared contract; do not redefine :root.') : '';
  return `${ctx}\n\nFILE: ${t.path} (purpose: ${f.purpose || ''}) is written in ${t.count} parts at the same time by different engineers and then concatenated.\nYOU WRITE PART ${t.index + 1} OF ${t.count}. Cover ONLY: ${t.focus}.${cssRule}${jsRule}\nWrite AT LEAST ${t.target} lines of real, complete, well-formatted ${kind} for this part (one declaration/statement per line; no filler, no repeated blocks). Start with a comment line "/* ${t.path} - part ${t.index + 1}: ${t.focus.slice(0, 60).replace(/\*\//g, '')} */".\nReturn ONLY raw ${kind}. No markdown fences, no explanations.`;
}

function partComplete(t: PartTask, text: string): boolean {
  const s = text.trim();
  if (!s) return false;
  const kind = ext(t.path);
  if (kind === 'html') return /<\/html>\s*$/i.test(s);
  if (kind === 'css') return cssBalanced(s);
  if (kind === 'js') { try { new vm.Script(s); return true; } catch { return false; } }
  if (kind === 'json') { try { JSON.parse(s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')); return true; } catch { return false; } }
  return true;
}

/** Cheap local repair of a part that stopped mid-block: CSS is cut back to its last complete rule, JS gets its open blocks closed. */
function repairPart(path: string, text: string): string {
  const k = ext(path);
  if (k === 'css' && !cssBalanced(text)) {
    const s = text;
    let d = 0, lastZero = -1, inC = false, q = '';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inC) { if (ch === '*' && s[i + 1] === '/') { inC = false; i++; } continue; }
      if (q) { if (ch === '\\') { i++; continue; } if (ch === q) q = ''; continue; }
      if (ch === '/' && s[i + 1] === '*') { inC = true; i++; continue; }
      if (ch === '"' || ch === "'") { q = ch; continue; }
      if (ch === '{') d++;
      else if (ch === '}') { d--; if (d === 0) lastZero = i; if (d < 0) d = 0; }
    }
    if (lastZero > 0 && cssBalanced(s.slice(0, lastZero + 1))) return s.slice(0, lastZero + 1);
    return s;
  }
  if (k === 'js') {
    const ok = (t: string) => { try { new vm.Script(t); return true; } catch { return false; } };
    if (ok(text)) return text;
    const closers = ['', '\n}', '\n})();', '\n}\n})();', '\n}\n}\n})();', '\n});', '\n}\n});', '\n}}}\n})();', '\n}\n}\n}\n})();'];
    const lines = text.split('\n');
    // cut back line by line (up to 35% of the part) until it parses with some closers
    const minKeep = Math.floor(lines.length * 0.65);
    for (let keep = lines.length; keep >= Math.max(1, minKeep); keep -= keep > 200 ? 3 : 1) {
      const base = lines.slice(0, keep).join('\n');
      for (const c of closers) if (ok(base + c)) return base + c;
    }
  }
  return text;
}

/** Short system prompt for parallel parts (every token of input is a token less of output on the fast lanes). */
function partSystem(job: Job): string {
  return `You are ${ENGINE_NAME}, a senior web engineer writing one file (or one part of a file) of a static multi-file website on lokizenith.com. Never mention any AI company or model. Plain static site: no build step, no modules, classic <script defer>, RELATIVE paths only, no lorem ipsum, real copy, accessible, responsive, dark/light aware. ${job.depth === 'quick' ? 'Images: inline SVG, CSS art or https://picsum.photos/seed/<word>/<w>/<h>.' : 'Images: only the verified photo URLs in the context, inline SVG, CSS art or https://picsum.photos/seed/<word>/<w>/<h>.'} ${job.clone ? 'This is a faithful clone of the reference site in the context.' : ''} Output raw code only and write the FULL requested length: complete, detailed, production code with one declaration or statement per line.`;
}

/** JS assembled from parallel parts: every part must parse on its own; a part that cannot be repaired is dropped. */
function salvageJs(path: string, text: string): string {
  try { new vm.Script(text); return text; } catch {}
  const chunks = text.split(/\n(?=\/\* [^\n]*? - part \d+)/);
  const out: string[] = [];
  for (const c of chunks) {
    const r = repairPart(path, c);
    try { new vm.Script(r); out.push(r); } catch { console.warn(`[sites] dropped an unrepairable part of ${path} (${countLines(c)} lines)`); }
  }
  return out.join('\n');
}

/** Live counter for the UI: total real lines written so far and the sustained lines/second. */
function startRateTicker(job: Job, getText: () => string[], base = 0) {
  const t0 = Date.now();
  let last = -1;
  const tick = () => {
    const all = getText();
    let n = base;
    for (const s of all) n += realLines(s);
    if (n === last) return;
    last = n;
    const secs = Math.max(0.5, (Date.now() - t0) / 1000);
    emit(job, 'rate', { lines: n, lps: Math.round(n / secs), secs: Math.round(secs * 10) / 10 }, false);
  };
  const iv = setInterval(tick, 500);
  iv.unref?.();
  return { stop: () => { tick(); clearInterval(iv); }, t0 };
}

/**
 * Writes every planned file at once: HTML pages + data first (all in parallel), the first stylesheet part
 * immediately, then every CSS/JS part as soon as index.html exists. Each part continues itself when it hits
 * its output budget or stalls. Returns false when the fast lanes are unavailable (caller uses the old path).
 */
async function buildParallel(job: Job, m: ProjectMeta, msg: ChatMsg, plan: any, prompt: string, files: Map<string, string>, specs: any[], label = 'Writing'): Promise<boolean> {
  if (!turboEnabled() || turboCapacity() === 0) return false;
  const tasks: PartTask[] = specs.flatMap((f) => partsFor(f));
  const specOf = new Map(specs.map((f) => [f.path, f]));
  const steps = new Map<string, Step>();
  const started = new Set<string>();
  const liveText = new Map<string, string>();
  const ticker = startRateTicker(job, () => [...files.values(), ...tasks.filter((t) => !t.done).map((t) => t.text)].filter(Boolean) as string[], 0);
  const htmlPaths = specs.filter((f) => f.path.endsWith('.html')).map((f) => f.path);
  let htmlReady: () => void = () => {};
  const htmlReadyP = new Promise<void>((r) => { htmlReady = r; });
  const checkHtml = () => { if (files.has('index.html') || !htmlPaths.includes('index.html')) htmlReady(); };
  checkHtml();
  setTimeout(() => htmlReady(), 25_000).unref?.();
  const extra = job.extra || '';
  let doneParts = 0;
  const total = tasks.length;
  const rich = m.depth !== 'quick';

  const finishFile = async (path: string) => {
    const mine = tasks.filter((t) => t.path === path);
    if (!mine.every((t) => t.done)) return;
    let content = mine.map((t) => repairPart(path, stripFences(t.text, path).replace(/\n+$/, ''))).filter((s) => s.trim()).join('\n\n') + '\n';
    content = sanitizeGenerated(content);
    if (path.endsWith('.js')) content = salvageJs(path, content);
    if (!content.trim()) { emit(job, 'file_failed', { path }); const st = steps.get(path); if (st) stepEnd(job, st, 'err', 'Will retry in the error check'); return; }
    files.set(path, content);
    if (mine.length > 1) { emit(job, 'file_reset', { path }); emit(job, 'delta', { path, text: content }, false); }
    await writeFile(m, path, content);
    const n = countLines(content);
    emit(job, 'file_done', { path, lines: n, bytes: Buffer.byteLength(content) });
    const st = steps.get(path); if (st) stepEnd(job, st, 'ok', `${n.toLocaleString('en-US')} lines${mine.length > 1 ? ` · ${mine.length} parts in parallel` : ''}`);
    saveMeta(m);
    if (path.endsWith('.html')) checkHtml();
  };

  const runTask = async (t: PartTask) => {
    if (t.needsHtml) await htmlReadyP;
    if (job.abort.signal.aborted) throw new Error('stopped');
    const f = specOf.get(t.path) || { path: t.path };
    if (!started.has(t.path)) {
      started.add(t.path);
      steps.set(t.path, stepStart(job, msg, `${label} ${t.path}`, f.purpose ? String(f.purpose).slice(0, 140) : '', t.path));
      emit(job, 'file_start', { path: t.path, mode: 'create', parallel: true });
      liveText.set(t.path, '');
    }
    const showLive = t.index === 0;
    let pending = '';
    let lastFlush = Date.now();
    const flush = () => { if (pending && showLive) emit(job, 'delta', { path: t.path, text: pending }, false); pending = ''; lastFlush = Date.now(); };
    const onDelta = (d: string) => { t.text += d; if (!showLive) return; pending += d; if (Date.now() - lastFlush > 200 || pending.length > 3000) flush(); };
    const user = partPrompt(plan, files, t, prompt, extra, f);
    const wantTok = Math.min(7000, Math.max(1800, Math.round(t.target * (ext(t.path) === 'html' ? 16 : 12))));
    let r = await turboGenerate({ system: partSystem(job), user, maxTokens: wantTok, minTokens: 1800, temperature: 0.45, signal: job.abort.signal, onDelta, waitMs: 120_000 });
    flush();
    // degeneration guard: drop a repeated tail
    if (t.text.length > 3000 && isRepetitive(t.text.slice(-2400))) t.text = dropRepeatedTail(t.text);
    for (let round = 0; round < 4 && !job.abort.signal.aborted; round++) {
      const s = stripFences(t.text, t.path);
      const short = realLines(s) < t.target * 0.55;
      const cut = r.finish === 'length' || r.finish === 'stall';
      const complete = partComplete(t, s);
      const kindX = ext(t.path);
      if (!t.text.trim()) break;
      // complete parts never continue (the top-up adds lines in parallel instead of growing one long tail)
      if (complete) break;
      void short;
      const tail = t.text.slice(-2500);
      const cont = `${partContext(plan, files, t, prompt, extra).slice(0, 6000)}\n\nYou were writing ${t.count > 1 ? `part ${t.index + 1} of ${t.count} of ` : ''}${t.path}${t.focus ? ` (covering: ${t.focus})` : ''} and the output stopped. Its LAST lines:\n<<<TAIL\n${tail}\nTAIL>>>\n\nContinue EXACTLY from the next character after the tail. Do not repeat anything, do not restart. ${t.path.endsWith('.html') ? 'Finish the page and end with </body></html>.' : 'Close every open block.'} Raw code only.`;
      const before = t.text;
      if (!before.endsWith('\n')) { t.text += '\n'; if (showLive) emit(job, 'delta', { path: t.path, text: '\n' }, false); }
      r = await turboGenerate({ system: partSystem(job), user: cont, maxTokens: 6000, minTokens: 1500, temperature: 0.3, signal: job.abort.signal, onDelta, waitMs: 90_000 });
      flush();
      if (!r.ok) break;
      t.text = t.text.replace(/\n```[a-z]*\s*$/i, '');
    }
    // an empty part stays empty here: the retry pass and the top-up rewrite it on the fast lanes (the slow
    // engine chain is never waited on inside a parallel build)
    t.done = true;
    doneParts++;
    stage(job, msg, 'build', `${label} files in parallel (${doneParts}/${total} parts)`, 10 + (rich ? 50 : 72) * (doneParts / Math.max(1, total)));
    await finishFile(t.path);
  };

  stage(job, msg, 'build', `${label} ${specs.length} files in parallel`, 10);
  // Order: html + data + first css part, then the rest (they wait for index.html inside runTask).
  const order = [...tasks].sort((a, b) => Number(a.needsHtml) - Number(b.needsHtml) || b.target - a.target);
  const results = await Promise.allSettled(order.map((t) => runTask(t)));
  ticker.stop();
  if (job.abort.signal.aborted) throw new Error('stopped');
  for (const r of results) if (r.status === 'rejected') console.warn('[sites] parallel part failed:', String((r.reason as any)?.message || r.reason).slice(0, 200));
  return true;
}

/** Top-up: while the project is under MIN_FILES / MIN_LINES, add real modules (in parallel) from the pool. */
async function topUp(job: Job, m: ProjectMeta, msg: ChatMsg, plan: any, prompt: string, files: Map<string, string>) {
  for (let round = 0; round < 3 && !job.abort.signal.aborted; round++) {
    const lines = [...files.values()].reduce((a, c) => a + realLines(c), 0);
    if (files.size >= MIN_FILES && lines >= MIN_LINES) return;
    if (Date.now() > job.startedAt + JOB_HARD_CAP_MS - 120_000) return;
    const deficit = Math.max(0, MIN_LINES - lines);
    const needFiles = Math.max(0, MIN_FILES - files.size);
    const adds: any[] = [];
    let planned = 0;
    for (const x of EXTRA_POOL) {
      if (files.has(x.path) || (plan.files as any[]).some((f) => f.path === x.path && files.has(f.path))) continue;
      if (adds.length >= needFiles && planned >= deficit * 1.25) break;
      const tl = Math.min(TYPE_CAP[ext(x.path)] || 500, Math.max(x.targetLines, Math.ceil((deficit * 1.3) / Math.max(1, Math.ceil(deficit / 900)))));
      adds.push({ ...x, targetLines: tl });
      planned += tl;
    }
    // pool used up: grow the biggest stylesheet/script with a new module file
    for (let k = 1; planned < deficit * 1.25 && adds.length < 12; k++) {
      const p = k % 2 ? `css/extended-${Math.ceil(k / 2)}.css` : `js/features-${k / 2}.js`;
      if (files.has(p)) continue;
      adds.push({ path: p, purpose: k % 2 ? 'Additional page-specific styles for sections that still lack detailed styling, plus state variants' : 'Additional interactive features for the pages (filters, sorting, favorites, keyboard shortcuts, share buttons)', targetLines: 700 });
      planned += 700;
    }
    if (!adds.length) return;
    const st = stepStart(job, msg, 'Expanding the site', `${lines.toLocaleString('en-US')} lines so far — adding ${adds.length} module${adds.length === 1 ? '' : 's'} to reach ${MIN_LINES.toLocaleString('en-US')}+ lines and ${MIN_FILES}+ files`);
    for (const a of adds) (plan.files as any[]).push(a);
    const ok = await buildParallel(job, m, msg, plan, prompt, files, adds, 'Adding');
    stepEnd(job, st, ok ? 'ok' : 'warn');
    if (!ok) return;
  }
}

async function postAssemble(job: Job, m: ProjectMeta, files: Map<string, string>) {
  const touched = new Set([...syncChrome(files), ...linkOrphans(files)]);
  for (const p of touched) {
    const c = files.get(p)!;
    await writeFile(m, p, c);
    emit(job, 'file_done', { path: p, lines: countLines(c), bytes: Buffer.byteLength(c) });
  }
}

/** Replace images that failed to load (or invented photo ids) with verified photos of the same topic. */
function healImages(files: Map<string, string>, prompt: string, broken: string[]): Map<string, string> {
  const changed = new Map<string, string>();
  const bad = new Set(broken);
  for (const [p, c] of files) {
    if (!/\.(html|css|js|json)$/.test(p)) continue;
    let n = 0;
    const out = c.replace(/https:\/\/images\.unsplash\.com\/(photo-[0-9a-f-]+|[A-Za-z0-9_-]{6,})(\?[^"')\s]*)?/g, (u, id) => {
      const known = KNOWN_PHOTO_IDS.has(String(id).replace(/^photo-/, ''));
      if (known && !bad.has(u)) return u;
      const w = Number((/[?&]w=(\d+)/.exec(u) || [])[1]) || 1600;
      n++;
      return replacementPhoto(prompt, u, w);
    }).replace(/https?:\/\/source\.unsplash\.com\/[^"')\s]*/g, (u) => { n++; return replacementPhoto(prompt, u, 1600); });
    let out2 = out;
    for (const u of bad) {
      if (u.includes('images.unsplash.com') || !out2.includes(u)) continue;
      out2 = out2.split(u).join(replacementPhoto(prompt, u, 1200));
      n++;
    }
    if (n) changed.set(p, out2);
  }
  return changed;
}

function qaSummary(q: QaReport): string {
  const errs = q.pages.reduce((a, p) => a + p.consoleErrors, 0);
  const overflow = q.pages.filter((p) => p.overflowPx > 2).length;
  return `${q.pages.length} page renders · ${errs} JS error${errs === 1 ? '' : 's'} · ${overflow} overflow · ${q.brokenImageUrls.length} broken image${q.brokenImageUrls.length === 1 ? '' : 's'}`;
}

async function saveThumb(m: ProjectMeta, q: QaReport) {
  if (!q.thumb) return;
  await blob.put(`sg/projects/${m.id}/thumb.jpg`, q.thumb, 'image/jpeg').catch(() => {});
  m.thumbAt = Date.now();
}

async function applyQaFixes(job: Job, m: ProjectMeta, msg: ChatMsg, files: Map<string, string>, plan: any, prompt: string, q: QaReport) {
  const healed = healImages(files, prompt, q.brokenImageUrls);
  if (healed.size) {
    const st = stepStart(job, msg, 'Replacing broken images', `${q.brokenImageUrls.length} image${q.brokenImageUrls.length === 1 ? '' : 's'} swapped for verified photos`);
    for (const [p, c] of healed) { await writeFile(m, p, c); files.set(p, c); emit(job, 'file_done', { path: p, lines: countLines(c), bytes: Buffer.byteLength(c) }); }
    stepEnd(job, st, 'ok');
  }
  const byFile = new Map<string, string[]>();
  for (const i of q.issues) {
    if (i.kind === 'image' || i.kind === 'missing') continue;
    let target = i.file;
    if (i.kind === 'runtime') target = [...files.keys()].find((p) => p.endsWith('.js') && i.message.includes(p.split('/').pop() || '#')) || [...files.keys()].find((p) => p.endsWith('.js')) || i.file;
    if (i.kind === 'overflow') target = [...files.keys()].find((p) => p.endsWith('.css')) || i.file;
    if (!files.has(target)) continue;
    const a = byFile.get(target) || []; a.push(i.message); byFile.set(target, a);
  }
  for (const [p, list] of [...byFile].slice(0, 4)) {
    if (job.abort.signal.aborted) throw new Error('stopped');
    if (Date.now() > job.startedAt + JOB_HARD_CAP_MS - 90_000) break;
    if (job.run?.budgetMs && Date.now() > job.startedAt + job.run.budgetMs + 60_000) break; // over the time budget: stop fixing
    const c = await writeOneFile(job, m, msg, { path: p, purpose: 'Fixing: ' + list.join('; ').slice(0, 120) }, (b) => contextFor(plan, files, p, prompt, b || 30_000), 'edit', files.get(p) || '',
      `A real browser test of the site found these problems. Fix every one of them and keep everything else identical:\n- ${list.join('\n- ')}`);
    if (c !== null) files.set(p, c);
  }
}

/** Regular/Max: render -> fix -> art-direction review rounds, until the minimum work time of the mode. */
async function qualityPipeline(job: Job, m: ProjectMeta, msg: ChatMsg, files: Map<string, string>, plan: any, prompt: string, deadline: number) {
  const depth = DEPTHS[m.depth];
  const minUntil = job.startedAt + depth.minMs;
  const hardStop = job.startedAt + JOB_HARD_CAP_MS - 120_000;
  const canStart = () => !job.abort.signal.aborted && Date.now() < Math.min(deadline, hardStop);

  stage(job, msg, 'qa', 'Testing in a real browser (desktop + phone)', 70);
  let st = stepStart(job, msg, 'Testing in a real browser', 'Desktop 1366px + phone 390px: JS errors, broken images, sideways scroll, dead links');
  let q = await qaRender(files, { signal: job.abort.signal });
  if (!q.available) { stepEnd(job, st, 'warn', 'Browser test unavailable here — static checks only'); }
  else {
    stepEnd(job, st, q.issues.length ? 'warn' : 'ok', qaSummary(q));
    await saveThumb(m, q);
    if (q.issues.length && canStart()) { stage(job, msg, 'fix', 'Fixing what the browser test found', 74); await applyQaFixes(job, m, msg, files, plan, prompt, q); }
  }

  // Art-direction review rounds: each round picks the weakest areas and rewrites them.
  for (let round = 0; round < depth.designRounds && canStart(); round++) {
    const leftToMin = minUntil - Date.now();
    if (round >= 1 && leftToMin <= 0) break; // minimum work time reached
    stage(job, msg, 'review', `Design review ${round + 1}`, 76 + Math.min(16, round * 4));
    st = stepStart(job, msg, `Design review ${round + 1}`, 'Art director pass: hierarchy, spacing, imagery, motion, features');
    const outline = [...files].filter(([p]) => p.endsWith('.html')).map(([p, c]) => {
      const heads = [...c.matchAll(/<(h[1-3])[^>]*>([\s\S]*?)<\/\1>/gi)].slice(0, 30).map((x) => `${x[1]}: ${x[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 70)}`);
      const sec = (c.match(/<section\b/gi) || []).length;
      const imgs = (c.match(/<img\b/gi) || []).length;
      return `${p} (${countLines(c)} lines, ${sec} sections, ${imgs} images): ${heads.join(' / ')}`;
    }).join('\n').slice(0, 9000);
    const cssMain = [...files.keys()].find((p) => p.endsWith('.css')) || '';
    const raw = await generateText(job, { system: systemFor(job), temperature: 0.35, maxTokens: 3000, timeoutMs: 90_000,
      user: `${planSummaryText(plan)}\n\n${job.clone ? 'This is a clone of ' + job.clone.url + '. Judge faithfulness to the reference first:\n' + job.clone.brief.slice(0, 5000) + '\n\n' : ''}${QUALITY_BAR}\n\nCURRENT SITE OUTLINE:\n${outline}\n\nBROWSER TEST: ${q.available ? qaSummary(q) : 'not available'}\nMain stylesheet ${cssMain} starts with:\n${(files.get(cssMain) || '').slice(0, 3500)}\n\nYou are the art director doing review round ${round + 1}. Pick the 2-3 changes that would most raise the quality (missing sections from the sitemap, weak hero, flat sections, missing dark mode or toggle, missing hover/motion, thin copy, features that should be interactive, mobile layout). Each change must name ONE existing file.\nReturn ONLY JSON: {"verdict":"one sentence","changes":[{"path":"relative/file","instructions":"precise, concrete instructions"}]}` }).catch((e) => { if (job.abort.signal.aborted) throw e; return ''; });
    let rv: any = null;
    try { rv = extractJson(raw); } catch {}
    const changes = (Array.isArray(rv?.changes) ? rv.changes : []).map((c: any) => ({ path: sanitizeProjectPath(c?.path), instructions: String(c?.instructions || '') })).filter((c: any) => c.path && files.has(c.path) && c.instructions).slice(0, 3);
    stepEnd(job, st, changes.length ? 'ok' : 'warn', String(rv?.verdict || (changes.length ? `${changes.length} improvements` : 'No changes suggested')).slice(0, 180));
    if (!changes.length) { if (Date.now() >= minUntil) break; continue; }
    for (const c of changes) {
      if (!canStart()) break;
      const out = await writeOneFile(job, m, msg, { path: c.path, purpose: c.instructions.slice(0, 140) }, (b) => contextFor(plan, files, c.path, prompt, b || 40_000, job.extra || ''), 'edit', files.get(c.path) || '',
        `${c.instructions}\nKeep everything else working; keep the same class names and ids other files rely on.`);
      if (out !== null) files.set(c.path, out);
    }
    // Re-test after each round so the next round sees the truth.
    const sc = checkProject(files);
    if (sc.length) await reviewAndFix(job, m, msg, files, plan, prompt, false);
    if (q.available && canStart()) {
      const st2 = stepStart(job, msg, 'Re-testing in the browser', '');
      q = await qaRender(files, { signal: job.abort.signal });
      stepEnd(job, st2, q.issues.length ? 'warn' : 'ok', qaSummary(q));
      await saveThumb(m, q);
      if (q.issues.length && canStart()) await applyQaFixes(job, m, msg, files, plan, prompt, q);
    }
  }

  // Past the time budget the polish pass is skipped (the error check already ran); the final browser check always runs.
  if (canStart()) { stage(job, msg, 'polish', 'Polishing styles', 94); await reviewAndFix(job, m, msg, files, plan, prompt, true); }
  stage(job, msg, 'final', 'Final browser check', 97);
  const fin = await qaRender(files, { signal: job.abort.signal });
  if (fin.available) {
    await saveThumb(m, fin);
    const healed = healImages(files, prompt, fin.brokenImageUrls);
    for (const [p, c] of healed) { await writeFile(m, p, c); files.set(p, c); }
    const s3 = stepStart(job, msg, 'Final browser check', '');
    stepEnd(job, s3, fin.pages.some((p) => p.consoleErrors) ? 'warn' : 'ok', qaSummary(fin));
  }
}

async function reviewAndFix(job: Job, m: ProjectMeta, msg: ChatMsg, files: Map<string, string>, plan: any, prompt: string, polish: boolean) {
  for (let round = 0; round < 3; round++) {
    if (job.abort.signal.aborted) throw new Error('stopped');
    const st = stepStart(job, msg, round === 0 ? 'Checking for errors' : 'Re-checking', 'Syntax, links, missing files');
    const issues = checkProject(files);
    if (!issues.length) { stepEnd(job, st, 'ok', 'No problems found'); break; }
    stepEnd(job, st, 'warn', `${issues.length} issue${issues.length === 1 ? '' : 's'} found`);
    if (Date.now() > job.startedAt + JOB_HARD_CAP_MS - 90_000) break;
    const missing = [...new Set(issues.filter((i) => i.kind === 'missing' && i.missing).map((i) => i.missing!))]
      .map((p) => sanitizeProjectPath(p)).filter(Boolean).slice(0, 6) as string[];
    // BUI-35: missing files are written all at once on the turbo lanes
    const specsMissing = missing.filter((p) => !files.has(p)).slice(0, Math.max(0, MAX_FILES - files.size)).map((p) => ({ path: p, purpose: `Referenced by the site but missing. Create it so it fits the existing pages.`, targetLines: p.endsWith('.html') ? 300 : 200 }));
    if (specsMissing.length && await buildParallel(job, m, msg, plan, prompt, files, specsMissing, 'Creating')) {
      for (const sp of specsMissing) (plan.files as any[]).push(sp);
      await postAssemble(job, m, files);
      missing.length = 0;
    }
    for (const p of missing) {
      if (files.size >= MAX_FILES) break;
      const spec = { path: p, purpose: `Referenced by the site but missing. Create it so it fits the existing pages.`, targetLines: p.endsWith('.html') ? 300 : 200 };
      (plan.files as any[]).push(spec);
      const c = await writeOneFile(job, m, msg, spec, (b) => contextFor(plan, files, p, prompt, b), 'create');
      if (c !== null) files.set(p, c);
    }
    const byFile = new Map<string, Issue[]>();
    for (const i of issues) if (i.kind !== 'missing') { const a = byFile.get(i.file) || []; a.push(i); byFile.set(i.file, a); }
    // BUI-35: cheap local repair (unclosed blocks at the end of a part) before asking a model
    for (const [p, list] of [...byFile]) {
      if (!list.every((x) => x.kind === 'syntax' || x.kind === 'css')) continue;
      const cur = files.get(p) || '';
      const fixed = p.endsWith('.js') ? salvageJs(p, cur) : repairPart(p, cur);
      if (fixed !== cur && !checkProject(new Map([[p, fixed]])).length) { files.set(p, fixed); await writeFile(m, p, fixed); emit(job, 'file_done', { path: p, lines: countLines(fixed), bytes: Buffer.byteLength(fixed) }); byFile.delete(p); }
    }
    for (const [p, list] of [...byFile].slice(0, 6)) {
      const cur = files.get(p) || '';
      if (turboEnabled() && countLines(cur) > 700 && list.every((x) => x.kind === 'syntax')) continue;
      const c = await writeOneFile(job, m, msg, { path: p, purpose: 'Fixing: ' + list.map((x) => x.message).join('; ').slice(0, 120) }, (b) => contextFor(plan, files, p, prompt, b || 30_000), 'edit', cur,
        `Fix these problems and keep everything else identical: ${list.map((x) => x.message).join(' | ')}`);
      if (c !== null && realLines(c) < realLines(cur) * 0.7) {
        // BUI-35: an edit that drops most of the file is a truncated answer, not a fix: keep the original
        await writeFile(m, p, cur);
        emit(job, 'file_done', { path: p, lines: countLines(cur), bytes: Buffer.byteLength(cur) });
      } else if (c !== null) files.set(p, c);
    }
    if (!missing.length && !byFile.size) break;
  }

  if (polish && !job.abort.signal.aborted && Date.now() < job.startedAt + JOB_HARD_CAP_MS - 120_000) {
    const defined = cssDefinedClasses(files);
    const used = new Set<string>();
    for (const [p, c] of files) if (p.endsWith('.html')) for (const mm of c.matchAll(/\bclass\s*=\s*["']([^"']+)["']/gi)) mm[1].split(/\s+/).forEach((x) => x && used.add(x));
    const unstyled = [...used].filter((c) => !defined.has(c) && !/^(is-|js-|active$|open$|show$|hidden$)/.test(c));
    const cssMain = [...files.keys()].find((p) => p.endsWith('.css'));
    if (cssMain && unstyled.length >= 8) {
      const st = stepStart(job, msg, 'Polishing the design', `${unstyled.length} elements still need styles`, cssMain);
      try {
      const add = await generateText(job, {
        system: systemFor(job),
        temperature: 0.4,
        maxTokens: 16000,
        user: `${planSummaryText(plan)}\n\nThese CSS classes are used in the HTML but have no styles yet: ${unstyled.slice(0, 260).join(' ')}\n\nExisting stylesheet variables and first rules:\n${(files.get(cssMain) || '').slice(0, 6000)}\n\nWrite ONLY additional CSS rules (raw CSS, no fences) that style these classes beautifully and responsively using the same design tokens. Do not repeat existing rules.`,
      });
      const merged = (files.get(cssMain) || '') + '\n/* ---- Polish pass ---- */\n' + stripFences(add, cssMain);
      if (cssBalanced(merged)) {
        await writeFile(m, cssMain, merged);
        files.set(cssMain, merged);
        stepEnd(job, st, 'ok', `+${countLines(add)} lines`);
      } else stepEnd(job, st, 'warn', 'Skipped (could not verify)');
      } catch (e: any) {
        if (job.abort.signal.aborted) throw e;
        stepEnd(job, st, 'warn', 'Skipped — the site is complete without it');
      }
    }
  }
}

async function runEdit(job: Job, m: ProjectMeta, prompt: string, msg: ChatMsg) {
  const files = await projectFiles(m);
  const plan = m.plan || { title: m.title, summary: m.description, files: m.files.map((f) => ({ path: f.path })) };
  const st = stepStart(job, msg, 'Reading the project', `${files.size} files · ${m.files.reduce((a, f) => a + f.lines, 0).toLocaleString('en-US')} lines`);
  stepEnd(job, st, 'ok');
  const cloneUrl = detectCloneUrl(prompt);
  if (cloneUrl) await prepareClone(job, m, msg, cloneUrl);
  job.extra = job.clone ? job.clone.brief : '';
  stage(job, msg, 'plan', 'Planning the changes', 8);
  const st2 = stepStart(job, msg, 'Planning the changes');
  const tree = m.files.map((f) => `- ${f.path} (${f.lines} lines)`).join('\n');
  const idx = (files.get('index.html') || '').slice(0, 14_000);
  const raw = await generateText(job, {
    system: systemFor(job),
    temperature: 0.3,
    maxTokens: 6000,
    timeoutMs: 120_000,
    user: `${planSummaryText(plan)}\n\n${job.clone ? 'REFERENCE SITE TO COPY FROM:\n' + job.clone.brief.slice(0, 7000) + '\n\n' : ''}CURRENT FILE TREE:\n${tree}\n\nindex.html (start):\n${idx}\n\nCHANGE REQUEST FROM THE OWNER:\n"""${prompt}"""\n\nDecide the minimal set of file changes. Return ONLY JSON:\n{"summary":"what you will change (1-2 sentences)","changes":[{"path":"relative/path.ext","action":"edit|create|delete","instructions":"precise instructions for that file"}]}`,
  });
  let ed: any;
  try { ed = extractJson(raw); } catch { ed = null; }
  const changes: any[] = Array.isArray(ed?.changes) ? ed.changes : [{ path: 'index.html', action: 'edit', instructions: prompt }];
  const clean = changes
    .map((c) => ({ path: sanitizeProjectPath(c?.path), action: ['edit', 'create', 'delete'].includes(c?.action) ? c.action : 'edit', instructions: String(c?.instructions || prompt) }))
    .filter((c) => c.path)
    .slice(0, 16) as Array<{ path: string; action: string; instructions: string }>;
  stepEnd(job, st2, 'ok', String(ed?.summary || `${clean.length} file${clean.length === 1 ? '' : 's'} to change`).slice(0, 200));
  for (const c of clean) {
    if (job.abort.signal.aborted) throw new Error('stopped');
    if (c.action === 'delete') {
      if (c.path === 'index.html' || !files.has(c.path)) continue;
      const s = stepStart(job, msg, `Deleting ${c.path}`, '', c.path);
      await deleteFile(m, c.path);
      files.delete(c.path);
      emit(job, 'file_deleted', { path: c.path });
      stepEnd(job, s);
      continue;
    }
    const exists = files.has(c.path);
    if (!exists && files.size >= MAX_FILES) continue;
    if (!exists && plan.files) plan.files.push({ path: c.path, purpose: c.instructions.slice(0, 200) });
    stage(job, msg, 'build', `${exists ? 'Editing' : 'Creating'} ${c.path}`, 15 + 60 * (clean.indexOf(c) / Math.max(1, clean.length)));
    const content = await writeOneFile(job, m, msg, { path: c.path, purpose: c.instructions.slice(0, 140) }, (b) => contextFor(plan, files, c.path, prompt, b || 40_000, job.extra || ''), exists ? 'edit' : 'create', files.get(c.path), c.instructions);
    if (content !== null) files.set(c.path, content);
  }
  m.plan = plan;
  stage(job, msg, 'check', 'Checking code', 80);
  await reviewAndFix(job, m, msg, files, plan, prompt, false);
  if (m.depth !== 'quick' && !job.abort.signal.aborted) {
    stage(job, msg, 'qa', 'Testing in a real browser', 88);
    const st3 = stepStart(job, msg, 'Testing in a real browser', 'Desktop + phone');
    const q = await qaRender(files, { signal: job.abort.signal, maxPages: 3 });
    if (q.available) {
      stepEnd(job, st3, q.issues.length ? 'warn' : 'ok', qaSummary(q));
      await saveThumb(m, q);
      if (q.issues.length) await applyQaFixes(job, m, msg, files, plan, prompt, q);
    } else stepEnd(job, st3, 'warn', 'Browser test unavailable here');
  }
  return String(ed?.summary || '');
}

async function startJob(m: ProjectMeta, user: any, prompt: string, mode: 'create' | 'edit', modelKey: BuilderModel = 'auto') {
  m.model = modelKey;
  const job: Job = {
    projectId: m.id, userId: user.id, startedAt: Date.now(), events: [], seq: 0, listeners: new Set(),
    abort: new AbortController(), done: false, live: null, queued: false, engine: modelKey === 'stark' ? 'stark' : 'hydrogen', modelKey, depth: m.depth,
  };
  jobs.set(m.id, job);
  if (m.files.length) await snapshotVersion(m, mode === 'edit' ? `Before: ${prompt.slice(0, 60)}` : 'Before rebuild').catch((e) => console.warn('[sites] snapshot', e?.message || e));
  const userMsg: ChatMsg = { id: rid(10), role: 'user', text: prompt, at: Date.now() };
  const asst: ChatMsg = { id: rid(10), role: 'assistant', text: '', at: Date.now(), steps: [] };
  m.messages.push(userMsg, asst);
  if (m.messages.length > 200) m.messages.splice(0, m.messages.length - 200);
  m.status = 'queued';
  await saveMeta(m, true);
  emit(job, 'message', { message: userMsg });
  emit(job, 'message', { message: asst });

  (async () => {
    const hard = setTimeout(() => job.abort.abort(), JOB_HARD_CAP_MS);
    hard.unref?.();
    try {
      if (running >= MAX_CONCURRENT_JOBS) emit(job, 'log', { text: 'Waiting for a free builder…' });
      await acquireSlot(job);
      job.startedAt = Date.now();
      const dd = DEPTHS[m.depth] || DEPTHS.quick;
      job.run = { mode: m.depth, label: dd.label, startedAt: job.startedAt, budgetMs: mode === 'edit' ? Math.min(dd.budgetMs, 4 * 60_000) : dd.budgetMs, minMs: mode === 'edit' ? 0 : dd.minMs, stage: 'Starting', pct: 1 };
      (asst as any).run = job.run;
      m.status = 'building';
      await saveMeta(m);
      emit(job, 'status', { status: 'building', run: job.run });
      let summary = '';
      if (mode === 'create') { await runCreate(job, m, prompt, asst); summary = String(m.plan?.summary || ''); }
      else summary = await runEdit(job, m, prompt, asst);
      const lines = m.files.reduce((a, f) => a + f.lines, 0);
      const secs = Math.round((Date.now() - job.startedAt) / 1000);
      asst.stats = { files: m.files.length, lines, seconds: secs };
      asst.text = (mode === 'create'
        ? `Built **${m.title}** — ${m.files.length} files, ${lines.toLocaleString('en-US')} lines in ${fmtDur(secs)}${(job as any).writeStats ? ` (code written at ${(job as any).writeStats.lps} lines/s)` : ''}. ${summary}`
        : `Done in ${fmtDur(secs)}. ${summary}`).trim();
      m.status = 'idle';
      if (job.run) { job.run.pct = 100; job.run.stage = 'Done'; }
      emit(job, 'done', { message: asst, meta: publicMeta(m) });
      if (m.depth === 'quick' || !m.thumbAt) refreshThumbLater(m);
    } catch (e: any) {
      const stopped = job.abort.signal.aborted || /stopped/.test(String(e?.message || ''));
      asst.text = stopped ? 'Stopped. Everything written so far is saved — send a message to continue.' : `Something went wrong: ${String(e?.message || e).slice(0, 200)}. Files written so far are saved.`;
      m.status = stopped ? 'idle' : 'error';
      for (const s of asst.steps || []) if (s.status === 'run') { s.status = stopped ? 'warn' : 'err'; s.ms = Date.now() - s.at; }
      if (!stopped) console.error('[sites] job failed', m.id, e?.stack || e);
      emit(job, 'done', { message: asst, meta: publicMeta(m), error: !stopped });
    } finally {
      clearTimeout(hard);
      job.done = true;
      job.live = null;
      await saveMeta(m, true);
      releaseSlot();
      setTimeout(() => { if (jobs.get(m.id) === job) jobs.delete(m.id); }, 10 * 60_000).unref?.();
    }
  })();
  return job;
}
/** Fast mode: capture the gallery thumbnail after the build, off the critical path. */
// Thumbnails render one at a time (the shared headless browser is also used by search and QA).
const thumbQueue: string[] = [];
const thumbTried = new Set<string>();
let thumbBusy = false;
function refreshThumbLater(m: ProjectMeta) {
  if (!thumbQueue.includes(m.id)) thumbQueue.push(m.id);
  if (thumbBusy) return;
  thumbBusy = true;
  setTimeout(async () => {
    try {
      while (thumbQueue.length) {
        const id = thumbQueue.shift()!;
        try {
          const cur = await loadMeta(id);
          if (!cur || (jobs.get(id) && !jobs.get(id)!.done)) continue;
          const files = await projectFiles(cur);
          if (!files.size) continue;
          const q = await qaRender(files, { maxPages: 1 });
          if (q.thumb) { await saveThumb(cur, q); await saveMeta(cur); }
        } catch {}
      }
    } finally { thumbBusy = false; }
  }, 300).unref?.();
}
/** Older projects (built before thumbnails existed) get one lazily, a few per gallery load. */
function backfillThumbs(metas: ProjectMeta[]) {
  let n = 0;
  for (const m of metas) {
    if (n >= 3) break;
    if (m.thumbAt || thumbTried.has(m.id) || !m.files?.length || (jobs.get(m.id) && !jobs.get(m.id)!.done)) continue;
    thumbTried.add(m.id); n++;
    refreshThumbLater(m);
  }
}

// ---------------------------------------------------------------------------
// Version history (restore points live in the sites bucket, never in Firestore)
// ---------------------------------------------------------------------------
const MAX_VERSIONS = 20;
const versionKey = (id: string, v: string) => `sg/projects/${id}/versions/${v}.json`;
async function snapshotVersion(m: ProjectMeta, label: string): Promise<VersionEntry | null> {
  const files = await projectFiles(m);
  if (!files.size) return null;
  const v: VersionEntry = { id: `${Date.now().toString(36)}${rid(4)}`, at: Date.now(), label: label.slice(0, 90), files: files.size, lines: [...files.values()].reduce((a, c) => a + countLines(c), 0) };
  await putJson(versionKey(m.id, v.id), { files: Object.fromEntries(files), title: m.title });
  m.versions = [...(m.versions || []), v];
  while (m.versions.length > MAX_VERSIONS) { const old = m.versions.shift()!; blob.del(versionKey(m.id, old.id)); }
  return v;
}
async function restoreVersion(m: ProjectMeta, vid: string): Promise<boolean> {
  const snap = await getJson<{ files: Record<string, string> }>(versionKey(m.id, vid));
  if (!snap?.files) return false;
  await snapshotVersion(m, 'Before restore');
  const want = new Map(Object.entries(snap.files).filter(([p]) => sanitizeProjectPath(p) === p));
  for (const f of [...m.files]) if (!want.has(f.path)) await deleteFile(m, f.path);
  for (const [p, c] of want) await writeFile(m, p, c);
  return true;
}

function fmtDur(s: number) { return s >= 90 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; }

function publicMeta(m: ProjectMeta) {
  return {
    id: m.id, title: m.title, description: m.description, slug: m.slug, published: m.published, publishedAt: m.publishedAt,
    createdAt: m.createdAt, updatedAt: m.updatedAt, status: jobs.get(m.id) && !jobs.get(m.id)!.done ? (jobs.get(m.id)!.queued ? 'queued' : 'building') : m.status === 'building' || m.status === 'queued' ? 'interrupted' : m.status,
    depth: m.depth, files: m.files, version: m.version, model: builderModelOf(m.model),
    lines: m.files.reduce((a, f) => a + f.lines, 0),
    previewUrl: `/sites/p/${m.previewKey}/`, publicUrl: m.published ? `/sites/${m.slug}/` : null,
    thumbUrl: m.thumbAt ? `/sites/t/${m.previewKey}.jpg?v=${m.thumbAt}` : null,
    refUrl: m.refAt ? `/sites/r/${m.previewKey}.jpg?v=${m.refAt}` : null, cloneUrl: m.cloneUrl || null,
    versions: (m.versions || []).length,
  };
}

// ---------------------------------------------------------------------------
// Zip (store + deflate, no deps)
// ---------------------------------------------------------------------------

function buildZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const crcFn: (b: Buffer) => number = (zlib as any).crc32 || ((b: Buffer) => {
    let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0;
  });
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const comp = zlib.deflateRawSync(e.data);
    const crc = crcFn(e.data) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(e.data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    chunks.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cd, end]);
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** Sandboxed (opaque-origin) pages throw on localStorage/sessionStorage/cookie. Give them working per-page storage instead. */
const SANDBOX_SHIM = `<script>(function(){function mk(n){var k='__lz_'+n,d={};try{var s=window.name&&window.name.indexOf('{"__lz"')===0?JSON.parse(window.name):null;if(s&&s[n])d=s[n];}catch(e){}function save(){try{var all=window.name&&window.name.indexOf('{"__lz"')===0?JSON.parse(window.name):{__lz:1};all[n]=d;window.name=JSON.stringify(all);}catch(e){}}return{getItem:function(x){x=String(x);return Object.prototype.hasOwnProperty.call(d,x)?d[x]:null},setItem:function(x,v){d[String(x)]=String(v);save()},removeItem:function(x){delete d[String(x)];save()},clear:function(){d={};save()},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}};}['localStorage','sessionStorage'].forEach(function(n){var ok=false;try{ok=!!window[n];}catch(e){}if(!ok){try{Object.defineProperty(window,n,{value:mk(n),configurable:true});}catch(e){}}});try{document.cookie;}catch(e){var c='';try{Object.defineProperty(document,'cookie',{get:function(){return c},set:function(v){var p=String(v).split(';')[0];var m={};c.split('; ').filter(Boolean).forEach(function(x){var i=x.indexOf('=');m[x.slice(0,i)]=x.slice(i+1)});var i=p.indexOf('=');if(i>0)m[p.slice(0,i).trim()]=p.slice(i+1);c=Object.keys(m).map(function(k){return k+'='+m[k]}).join('; ')},configurable:true});}catch(e){}}})();</script>`;
function injectSandboxShim(html: string): string {
  const m = html.match(/<head[^>]*>/i);
  if (m && m.index !== undefined) return html.slice(0, m.index + m[0].length) + SANDBOX_SHIM + html.slice(m.index + m[0].length);
  return SANDBOX_SHIM + html;
}

/** BUI-24 SEO: published sites point their canonical at themselves only (any canonical they ship, e.g. from a cloned page, is replaced). */
function withSelfCanonical(html: string, url: string): string {
  const tag = `<link rel="canonical" href="${url.replace(/"/g, '%22')}">`;
  const stripped = html.replace(/<link\b[^>]*\brel\s*=\s*["']?canonical["']?[^>]*>/gi, '');
  const m = stripped.match(/<head[^>]*>/i);
  if (m && m.index !== undefined) return stripped.slice(0, m.index + m[0].length) + tag + stripped.slice(m.index + m[0].length);
  const h = stripped.match(/<html[^>]*>/i);
  if (h && h.index !== undefined) return stripped.slice(0, h.index + h[0].length) + '<head>' + tag + '</head>' + stripped.slice(h.index + h[0].length);
  return tag + stripped;
}

const SANDBOX_CSP = "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-pointer-lock";

export function registerSiteGeneratorRoutes(app: express.Express, deps: { getAuthUser: (req: express.Request) => any }) {
  const auth = (req: express.Request, res: express.Response) => {
    const u = deps.getAuthUser(req);
    if (!u) { res.status(401).json({ error: 'Sign in to use Lokizen Sites.' }); return null; }
    return u;
  };
  const noStore = (res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Vary', 'Authorization, Cookie, x-lz-token');
  };
  const own = async (req: express.Request, res: express.Response) => {
    const u = auth(req, res);
    if (!u) return null;
    const m = await loadMeta(String(req.params.id || '')).catch(() => null);
    if (!m || (m.ownerId !== u.id && !hasAdminAccess(u))) { res.status(404).json({ error: 'Project not found' }); return null; }
    return { u, m };
  };

  app.get('/api/sites', async (req, res) => {
    noStore(res);
    const u = auth(req, res); if (!u) return;
    try {
      const idx = await loadUserIndex(u.id);
      const metas = (await Promise.all(idx.projects.map((id) => loadMeta(id).catch(() => null)))).filter(Boolean) as ProjectMeta[];
      metas.sort((a, b) => b.updatedAt - a.updatedAt);
      backfillThumbs(metas);
      const lim = limitsFor(u);
      const dayAgo = Date.now() - 24 * 3600_000;
      res.json({
        engine: ENGINE_NAME,
        models: BUILDER_MODELS,
        projects: metas.map(publicMeta),
        usage: { runsToday: idx.runs.filter((t) => t > dayAgo).length, runsPerDay: lim.runsPerDay, projects: metas.length, maxProjects: lim.projects, tier: lim.tier, maxDepth: lim.maxDepth },
        depths: Object.fromEntries(Object.entries(DEPTHS).map(([k, v]) => [k, { label: v.label, files: v.files, lines: v.lines, minutes: Math.round(v.budgetMs / 60000), minMinutes: Math.round(v.minMs / 60000), eta: v.eta }])),
      });
    } catch (e: any) {
      console.error('[sites] list', e?.message || e);
      res.status(503).json({ error: 'Lokizen Sites storage is unavailable. Try again shortly.' });
    }
  });

  const checkRun = async (u: any, res: express.Response, depth: Depth) => {
    const lim = limitsFor(u);
    const idx = await loadUserIndex(u.id);
    const dayAgo = Date.now() - 24 * 3600_000;
    idx.runs = idx.runs.filter((t) => t > dayAgo);
    if (idx.runs.length >= lim.runsPerDay) {
      res.status(429).json({ error: `You've used all ${lim.runsPerDay} website builds for today on your plan. Upgrade or try again later.`, limit: lim.runsPerDay });
      return null;
    }
    if (DEPTH_RANK[depth] > DEPTH_RANK[lim.maxDepth]) {
      res.status(403).json({ error: `The ${DEPTHS[depth].label} size needs a higher plan.` });
      return null;
    }
    for (const j of jobs.values()) {
      if (!j.done && j.userId === u.id && !hasAdminAccess(u)) { res.status(409).json({ error: 'You already have a website building. Wait for it to finish or stop it.' }); return null; }
    }
    if (tierLimitsMod?.checkCounter && lim.tier !== 'admin') {
      try {
        const c = tierLimitsMod.checkCounter(u.id, lim.tier, 'websiteGenDay', true);
        if (c && c.ok === false) { res.status(429).json({ error: `You reached your plan limit: ${c.label} (${c.limit}). Try again later.`, code: 'TIER_LIMIT', limit: c.limit }); return null; }
      } catch {}
    }
    return { idx, lim };
  };

  app.post('/api/sites', async (req, res) => {
    noStore(res);
    const u = auth(req, res); if (!u) return;
    let prompt = String(req.body?.prompt || '').trim().slice(0, 8000);
    const depth: Depth = (['quick', 'pro', 'max'].includes(req.body?.depth) ? req.body.depth : 'pro') as Depth;
    const cloneUrl = String(req.body?.cloneUrl || '').trim().slice(0, 500);
    if (cloneUrl) {
      const u = /^https?:\/\//i.test(cloneUrl) ? cloneUrl : 'https://' + cloneUrl;
      try { const x = new URL(u); if (!/^https?:$/.test(x.protocol) || !x.hostname.includes('.')) throw new Error('bad'); } catch { return res.status(400).json({ error: 'Paste a full website address, like https://example.com' }); }
      prompt = `Clone this website: ${u}${prompt ? '\nExtra instructions: ' + prompt : ''}`;
    }
    if (prompt.length < 4) return res.status(400).json({ error: 'Describe the website you want.' });
    try {
      const ok = await checkRun(u, res, depth); if (!ok) return;
      if (ok.idx.projects.length >= ok.lim.projects) return res.status(403).json({ error: `Your plan allows ${ok.lim.projects} saved websites. Delete one to start another.` });
      const id = rid(16);
      const m: ProjectMeta = {
        id, ownerId: u.id, ownerName: String(u.username || ''), title: prompt.split(/\s+/).slice(0, 6).join(' ').slice(0, 60) || 'New website',
        description: '', slug: `site-${rid(8)}`, previewKey: rid(24), published: false, publishedAt: null, createdAt: Date.now(), updatedAt: Date.now(),
        status: 'queued', depth, files: [], messages: [], version: 0,
      };
      if (cloneUrl) { m.title = 'Copy of ' + (() => { try { return new URL(/^https?:/i.test(cloneUrl) ? cloneUrl : 'https://' + cloneUrl).hostname.replace(/^www\./, ''); } catch { return 'website'; } })(); }
      previewToId.set(m.previewKey, id);
      await putJson(`sg/previews/${m.previewKey}.json`, { id });
      ok.idx.projects.unshift(id);
      ok.idx.runs.push(Date.now());
      await saveUserIndex(u.id, ok.idx);
      await startJob(m, u, prompt, 'create', builderModelOf(req.body?.model));
      res.json({ project: publicMeta(m) });
    } catch (e: any) {
      console.error('[sites] create', e?.message || e);
      res.status(503).json({ error: 'Could not start the build. Try again shortly.' });
    }
  });

  // ---------------- BUI-22: idea suggestions (local pool instantly; AI-fresh sets cached and refilled) ----------------
  let ideaCache: Idea[] = [];
  let ideaFilling: Promise<void> | null = null;
  const ideaHits = new Map<string, number[]>();
  const fillIdeas = () => {
    if (ideaFilling) return ideaFilling;
    ideaFilling = (async () => {
      try {
        const avoid = [...ideaCache, ...IDEA_POOL].map((i) => i.title).sort(() => Math.random() - 0.5).slice(0, 25).join('; ');
        const r = await callKeyedAiChain({ purpose: 'fast', priority: 'low', maxTokens: 2500, temperature: 1, timeoutMs: 12_000,
          systemInstruction: 'You invent website ideas for a website builder. Never mention AI vendors. Output JSON only.',
          messages: [{ role: 'user', content: `Invent 12 diverse, specific, high-quality website ideas people would love to build (mix: businesses, creators, products, local services, apps, events, non-profits; varied industries and styles; each with 3-5 concrete interactive features). Avoid these: ${avoid}.
Return JSON: {"ideas":[{"emoji":"one emoji","title":"max 5 words","prompt":"one rich sentence, 25-45 words"}]}` }] });
        const j = extractJson(r.text || '');
        const fresh = (Array.isArray(j?.ideas) ? j.ideas : []).map((x: any) => ({ emoji: String(x?.emoji || '✨').slice(0, 4), title: String(x?.title || '').slice(0, 60), prompt: String(x?.prompt || '').slice(0, 400) })).filter((x: Idea) => x.title && x.prompt.length > 30);
        ideaCache = [...ideaCache, ...fresh].slice(-60);
      } catch {} finally { ideaFilling = null; }
    })();
    return ideaFilling;
  };
  app.get('/api/sites/ideas', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const n = Math.max(3, Math.min(12, Number(req.query.n) || 6));
    const exclude = String(req.query.exclude || '').split('|').filter(Boolean).slice(0, 40);
    const u = deps.getAuthUser(req);
    let source = 'local';
    let out: Idea[] = [];
    if (u && String(req.query.fresh || '') === '1') {
      const key = String(u.id);
      const hits = (ideaHits.get(key) || []).filter((t) => t > Date.now() - 60_000);
      if (hits.length < 8) {
        hits.push(Date.now()); ideaHits.set(key, hits);
        if (ideaCache.length < n) await Promise.race([fillIdeas(), new Promise((r) => setTimeout(r, 2500))]);
        const ex = new Set(exclude.map((x) => x.toLowerCase()));
        out = ideaCache.filter((i) => !ex.has(i.title.toLowerCase())).slice(0, n);
        ideaCache = ideaCache.filter((i) => !out.includes(i));
        if (out.length) source = 'ai';
        if (ideaCache.length < n * 2) fillIdeas();
      }
    } else if (u && ideaCache.length < n * 2) fillIdeas(); // warm the AI set while the user looks at the home screen
    if (out.length < n) out = [...out, ...randomIdeas(n - out.length, [...exclude, ...out.map((i) => i.title)])];
    res.json({ ideas: out, source });
  });

  app.get('/api/sites/:id/versions', async (req, res) => {
    noStore(res);
    const o = await own(req, res); if (!o) return;
    res.json({ versions: [...(o.m.versions || [])].reverse() });
  });
  const doRestore = async (req: express.Request, res: express.Response, pick: (m: ProjectMeta) => string | undefined) => {
    noStore(res);
    const o = await own(req, res); if (!o) return;
    const job = jobs.get(o.m.id);
    if (job && !job.done) return res.status(409).json({ error: 'Wait for the build to finish first.' });
    const vid = pick(o.m);
    if (!vid || !(o.m.versions || []).some((v) => v.id === vid)) return res.status(404).json({ error: 'There is nothing to undo yet.' });
    try {
      const ok = await restoreVersion(o.m, vid);
      if (!ok) return res.status(404).json({ error: 'That version is no longer available.' });
      o.m.messages.push({ id: rid(10), role: 'assistant', text: `Restored the version from ${new Date((o.m.versions || []).find((v) => v.id === vid)?.at || Date.now()).toISOString().slice(0, 16).replace('T', ' ')} UTC. You can undo this too.`, at: Date.now() });
      await saveMeta(o.m, true);
      res.json({ project: publicMeta(o.m), messages: o.m.messages });
      refreshThumbLater(o.m);
    } catch (e: any) { res.status(503).json({ error: 'Could not restore. Try again.' }); }
  };
  app.post('/api/sites/:id/versions/:vid/restore', (req, res) => doRestore(req, res, () => String(req.params.vid)));
  app.post('/api/sites/:id/undo', (req, res) => doRestore(req, res, (m) => {
    const vs = m.versions || [];
    return vs.length ? vs[vs.length - 1].id : undefined;
  }));
  app.post('/api/sites/:id/duplicate', async (req, res) => {
    noStore(res);
    const o = await own(req, res); if (!o) return;
    try {
      const lim = limitsFor(o.u);
      const idx = await loadUserIndex(o.u.id);
      if (idx.projects.length >= lim.projects) return res.status(403).json({ error: `Your plan allows ${lim.projects} saved websites. Delete one first.` });
      const id = rid(16);
      const m: ProjectMeta = { id, ownerId: o.u.id, ownerName: String(o.u.username || ''), title: `${o.m.title} (copy)`.slice(0, 80), description: o.m.description, slug: `site-${rid(8)}`, previewKey: rid(24), published: false, publishedAt: null, createdAt: Date.now(), updatedAt: Date.now(), status: 'idle', depth: o.m.depth, files: [], messages: [{ id: rid(10), role: 'assistant', text: `Copied from **${o.m.title}**.`, at: Date.now() }], plan: o.m.plan, version: 0, model: o.m.model };
      const files = await projectFiles(o.m);
      for (const [p, c] of files) await writeFile(m, p, c);
      previewToId.set(m.previewKey, id);
      await putJson(`sg/previews/${m.previewKey}.json`, { id });
      const th = await blob.get(`sg/projects/${o.m.id}/thumb.jpg`).catch(() => null);
      if (th) { await blob.put(`sg/projects/${id}/thumb.jpg`, th, 'image/jpeg'); m.thumbAt = Date.now(); }
      await saveMeta(m, true);
      idx.projects.unshift(id);
      await saveUserIndex(o.u.id, idx);
      res.json({ project: publicMeta(m) });
    } catch (e: any) { res.status(503).json({ error: 'Could not duplicate. Try again.' }); }
  });

  app.get('/api/sites/:id', async (req, res) => {
    noStore(res);
    const o = await own(req, res); if (!o) return;
    const job = jobs.get(o.m.id);
    res.json({ project: publicMeta(o.m), messages: o.m.messages, plan: o.m.plan ? { title: o.m.plan.title, summary: o.m.plan.summary, files: (o.m.plan.files || []).map((f: any) => ({ path: f.path, purpose: f.purpose })) } : null, running: !!(job && !job.done) });
  });

  app.get('/api/sites/:id/file', async (req, res) => {
    noStore(res);
    const o = await own(req, res); if (!o) return;
    const p = sanitizeProjectPath(req.query.path);
    if (!p) return res.status(400).json({ error: 'Bad path' });
    const c = await readFile(o.m, p).catch(() => null);
    if (c === null) return res.status(404).json({ error: 'File not found' });
    res.json({ path: p, content: c });
  });

  app.put('/api/sites/:id/file', async (req, res) => {
    noStore(res);
    const o = await own(req, res); if (!o) return;
    const job = jobs.get(o.m.id);
    if (job && !job.done) return res.status(409).json({ error: 'Wait for the build to finish before editing.' });
    const p = sanitizeProjectPath(req.body?.path);
    const content = String(req.body?.content ?? '');
    if (!p) return res.status(400).json({ error: 'Bad path' });
    const total = o.m.files.reduce((a, f) => a + (f.path === p ? 0 : f.bytes), 0) + Buffer.byteLength(content);
    if (total > MAX_PROJECT_BYTES) return res.status(413).json({ error: 'Project is too large' });
    if (!o.m.files.some((f) => f.path === p) && o.m.files.length >= MAX_FILES) return res.status(413).json({ error: 'Too many files' });
    try {
      const lastV = (o.m.versions || []).slice(-1)[0];
      if (!lastV || Date.now() - lastV.at > 120_000) await snapshotVersion(o.m, `Before editing ${p}`).catch(() => {});
      await writeFile(o.m, p, content);
      await saveMeta(o.m, true);
      res.json({ project: publicMeta(o.m) });
    } catch (e: any) { res.status(400).json({ error: String(e?.message || 'Could not save') }); }
  });

  app.post('/api/sites/:id/prompt', async (req, res) => {
    noStore(res);
    const o = await own(req, res); if (!o) return;
    const prompt = String(req.body?.prompt || '').trim().slice(0, 8000);
    if (prompt.length < 2) return res.status(400).json({ error: 'Write what to change.' });
    const job = jobs.get(o.m.id);
    if (job && !job.done) return res.status(409).json({ error: 'This website is still building.' });
    try {
      const want = req.body?.depth;
      const ok = await checkRun(o.u, res, ['quick', 'pro', 'max'].includes(want) ? want : 'quick'); if (!ok) return;
      if (['quick', 'pro', 'max'].includes(want)) o.m.depth = want;
      ok.idx.runs.push(Date.now());
      await saveUserIndex(o.u.id, ok.idx);
      await startJob(o.m, o.u, prompt, o.m.files.length ? 'edit' : 'create', builderModelOf(req.body?.model ?? o.m.model));
      res.json({ project: publicMeta(o.m) });
    } catch (e: any) {
      console.error('[sites] prompt', e?.message || e);
      res.status(503).json({ error: 'Could not start. Try again shortly.' });
    }
  });

  app.post('/api/sites/:id/stop', async (req, res) => {
    noStore(res);
    const o = await own(req, res); if (!o) return;
    const job = jobs.get(o.m.id);
    if (job && !job.done) job.abort.abort();
    res.json({ ok: true });
  });

  app.get('/api/sites/:id/events', async (req, res) => {
    const o = await own(req, res); if (!o) return;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const since = Number(req.query.since || 0) || 0;
    const job = jobs.get(o.m.id);
    const send = (e: any) => { try { res.write(`data: ${JSON.stringify(e)}\n\n`); } catch {} };
    if (!job) { send({ i: 0, type: 'idle', meta: publicMeta(o.m) }); res.end(); return; }
    for (const e of job.events) if (e.i > since) send(e);
    if (job.live) send({ i: 0, type: 'live', path: job.live.path, text: job.live.text });
    if (job.done) { res.end(); return; }
    const l = (e: JobEvent) => { send(e); if (e.type === 'done') setTimeout(() => { try { res.end(); } catch {} }, 50); };
    job.listeners.add(l);
    const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch {} }, 15000);
    const cap = setTimeout(() => { try { res.end(); } catch {} }, 240_000); // client reconnects; stays under the 300s request timeout
    const cleanup = () => { clearInterval(hb); clearTimeout(cap); job.listeners.delete(l); };
    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  app.post('/api/sites/:id/publish', async (req, res) => {
    noStore(res);
    const o = await own(req, res); if (!o) return;
    const want = req.body?.published !== false;
    try {
      if (req.body?.slug !== undefined) {
        const s = slugify(String(req.body.slug));
        if (s.length < 3) return res.status(400).json({ error: 'Use at least 3 letters or numbers for the address.' });
        if (s !== o.m.slug) {
          if (await slugTaken(s)) return res.status(409).json({ error: 'That address is taken. Try another.' });
          const old = o.m.slug;
          slugToId.set(s, o.m.id);
          await putJson(`sg/slugs/${s}.json`, { id: o.m.id });
          o.m.slug = s;
          if (old) { slugToId.set(old, null); blob.del(`sg/slugs/${old}.json`); }
        }
      }
      if (want && !o.m.files.some((f) => f.path === 'index.html')) return res.status(400).json({ error: 'Build the website before publishing.' });
      o.m.published = want;
      o.m.publishedAt = want ? Date.now() : null;
      await saveMeta(o.m, true);
      res.json({ project: publicMeta(o.m) });
    } catch (e: any) {
      res.status(503).json({ error: 'Could not update publishing. Try again.' });
    }
  });

  app.delete('/api/sites/:id', async (req, res) => {
    noStore(res);
    const o = await own(req, res); if (!o) return;
    const job = jobs.get(o.m.id);
    if (job && !job.done) job.abort.abort();
    try {
      for (const f of o.m.files) await blob.del(fileKey(o.m.id, f.path));
      for (const v of o.m.versions || []) await blob.del(versionKey(o.m.id, v.id));
      await blob.del(`sg/projects/${o.m.id}/thumb.jpg`); await blob.del(`sg/projects/${o.m.id}/reference.jpg`);
      await blob.del(`sg/slugs/${o.m.slug}.json`);
      await blob.del(`sg/previews/${o.m.previewKey}.json`);
      await blob.del(metaKey(o.m.id));
      slugToId.set(o.m.slug, null);
      previewToId.set(o.m.previewKey, null);
      metaCache.delete(o.m.id);
      const idx = await loadUserIndex(o.m.ownerId);
      idx.projects = idx.projects.filter((x) => x !== o.m.id);
      await saveUserIndex(o.m.ownerId, idx);
      res.json({ ok: true });
    } catch { res.status(503).json({ error: 'Could not delete. Try again.' }); }
  });

  app.get('/api/sites/:id/zip', async (req, res) => {
    const o = await own(req, res); if (!o) return;
    const files = await projectFiles(o.m);
    const zip = buildZip([...files].map(([name, c]) => ({ name: `${o.m.slug}/${name}`, data: Buffer.from(c, 'utf8') })));
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${o.m.slug}.zip"`);
    res.setHeader('Cache-Control', 'no-store, private');
    res.send(zip);
  });

  // Admin: view/set per-plan limits for the website builder.
  app.get('/api/sites/admin/limits', (req, res) => {
    noStore(res);
    const u = auth(req, res); if (!u) return;
    if (!hasAdminAccess(u)) return res.status(403).json({ error: 'Admins only' });
    const pc: any = (store as any).platformConfig || {};
    res.json({ defaults: DEFAULT_LIMITS, overrides: pc.siteGenLimits || {}, running: [...jobs.values()].filter((j) => !j.done).length, queued: queue.length });
  });
  app.put('/api/sites/admin/limits', async (req, res) => {
    noStore(res);
    const u = auth(req, res); if (!u) return;
    if (!hasAdminAccess(u)) return res.status(403).json({ error: 'Admins only' });
    const pc: any = (store as any).platformConfig || ((store as any).platformConfig = {});
    const next: any = {};
    for (const t of ['free', 'pro', 'ultimate']) {
      const v = req.body?.[t] || {};
      const o: any = {};
      if (v.runsPerDay !== undefined && v.runsPerDay !== '') o.runsPerDay = Math.max(0, Math.floor(Number(v.runsPerDay) || 0));
      if (v.projects !== undefined && v.projects !== '') o.projects = Math.max(0, Math.floor(Number(v.projects) || 0));
      if (['quick', 'pro', 'max'].includes(v.maxDepth)) o.maxDepth = v.maxDepth;
      next[t] = o;
    }
    pc.siteGenLimits = next;
    try { const { persistStore } = await import('./store.ts'); persistStore(); } catch {}
    res.json({ overrides: next });
  });

  // ---------------- Hosting ----------------
  const serveFrom = async (m: ProjectMeta, rest: string, req: express.Request, res: express.Response) => {
    let p = decodeURIComponent(rest || '');
    if (!p || p.endsWith('/')) p += 'index.html';
    let clean = sanitizeProjectPath(p);
    const has = (x: string | null) => !!x && m.files.some((f) => f.path === x);
    if (!has(clean)) {
      const alt = [sanitizeProjectPath(p + '.html'), sanitizeProjectPath(p.replace(/\/?$/, '/index.html'))].find(has);
      clean = alt || null;
    }
    res.setHeader('Content-Security-Policy', SANDBOX_CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Robots-Tag', m.published ? 'all' : 'noindex');
    if (!clean) {
      const nf = has('404.html') ? await readFile(m, '404.html') : null;
      res.status(404).type('html').send(nf || `<!doctype html><meta charset="utf-8"><title>Not found</title><body style="font:16px system-ui;background:#05080a;color:#d8ffe9;display:grid;place-items:center;height:100vh;margin:0"><div><h1 style="color:#00ff9c">404</h1><p>This page doesn't exist on this site.</p><a style="color:#00ff9c" href="./">Home</a></div>`);
      return;
    }
    const c = await readFile(m, clean).catch(() => null);
    if (c === null) { res.status(404).end(); return; }
    const etag = `"${m.id.slice(0, 6)}-${m.version}-${(m.files.find((f) => f.path === clean)?.updatedAt || 0).toString(36)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', m.published ? 'public, max-age=30' : 'private, no-cache');
    if (req.headers['if-none-match'] === etag) { res.status(304).end(); return; }
    if (clean.endsWith('.html')) {
      let out = injectSandboxShim(c);
      if (m.published) out = withSelfCanonical(out, `https://lokizenith.com/sites/${m.slug}/${clean === 'index.html' ? '' : clean.replace(/\/index\.html$/, '/')}`);
      res.type(contentTypeFor(clean)).send(out);
      return;
    }
    res.type(contentTypeFor(clean)).send(c);
  };

  const serveImage = (kind: 'thumb' | 'reference') => async (req: express.Request, res: express.Response) => {
    const key = String((req.params as any)[0]);
    let id = previewToId.get(key);
    if (id === undefined) { const j = await getJson<{ id: string }>(`sg/previews/${key}.json`).catch(() => null); id = j?.id || null; previewToId.set(key, id); }
    const b = id ? await blob.get(`sg/projects/${id}/${kind}.jpg`).catch(() => null) : null;
    if (!b) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('image/jpeg').send(b);
  };
  app.get(/^\/sites\/t\/([a-z0-9]{12,40})\.jpg$/, serveImage('thumb'));
  app.get(/^\/sites\/r\/([a-z0-9]{12,40})\.jpg$/, serveImage('reference'));

  app.get(/^\/sites\/p\/([a-z0-9]{12,40})(\/.*)?$/, async (req, res) => {
    const key = String((req.params as any)[0]);
    const rest = String((req.params as any)[1] || '');
    if (!rest) return res.redirect(301, `/sites/p/${key}/`);
    let id = previewToId.get(key);
    if (id === undefined) { const j = await getJson<{ id: string }>(`sg/previews/${key}.json`).catch(() => null); id = j?.id || null; previewToId.set(key, id); }
    const m = id ? await loadMeta(id).catch(() => null) : null;
    if (!m) return res.status(404).type('text').send('Not found');
    await serveFrom(m, rest.slice(1), req, res);
  });

  app.get(/^\/sites\/([a-z0-9][a-z0-9-]{1,40})(\/.*)?$/, async (req, res) => {
    const slug = String((req.params as any)[0]);
    const rest = String((req.params as any)[1] || '');
    if (!rest) return res.redirect(301, `/sites/${slug}/`);
    let id = slugToId.get(slug);
    if (id === undefined) { const j = await getJson<{ id: string }>(`sg/slugs/${slug}.json`).catch(() => null); id = j?.id || null; slugToId.set(slug, id); }
    const m = id ? await loadMeta(id).catch(() => null) : null;
    if (!m || !m.published) {
      res.setHeader('Content-Security-Policy', SANDBOX_CSP);
      return res.status(404).type('html').send(`<!doctype html><meta charset="utf-8"><title>Lokizen Sites</title><body style="font:16px system-ui;background:#05080a;color:#d8ffe9;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><h1 style="color:#00ff9c;margin:0 0 8px">Site not found</h1><p>This website isn't published.</p><p style="opacity:.6">Made with Lokizen Sites · lokizenith.com</p></div>`);
    }
    await serveFrom(m, rest.slice(1), req, res);
  });
}
