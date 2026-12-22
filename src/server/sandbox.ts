/** BUI-19 (2026-11-26): "Computer" — a per-session sandbox the AI can use to run commands, write files and
 *  download things, then hand the files to the user.
 *
 *  Isolation (picked at startup, strongest available):
 *   1. bwrap  — new user/pid/net/ipc/uts namespaces, read-only /usr, only the session dir is writable (/work),
 *               no network, empty env, no view of the app source, secrets or the server process.
 *   2. uid    — opt-in local development only. A shared UID is not tenant isolation.
 *   3. off    — refuses to run (set LZ_SANDBOX_ALLOW_UNSAFE=1 only on a dev box).
 *  Limits on every command: wall-clock timeout, CPU seconds, address-space cap, max file size, max processes,
 *  output cap, per-session disk quota, global concurrency of 2, per-plan daily minutes (admin "Limits").
 *  Network: none inside the sandbox. Downloads go through the server's `download` action, which only allows
 *  public http(s) hosts (private, loopback, link-local and cloud metadata addresses are refused). */
import type express from 'express';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { callGeminiThenStark } from './geminiChain.ts';
import { limitFor, usageOf, addUsage, type LimitTier } from './tierLimits.ts';
import type { AccountRecord } from '../utils/authQuota.ts';
import { hasAdminAccess } from '../utils/authQuota.ts';

type GetUser = (req: express.Request) => AccountRecord | undefined | null;
type Helpers = { getUser: GetUser; tierOf: (u?: AccountRecord | null) => LimitTier; subjectOf: (req: express.Request, u?: AccountRecord | null) => string };

const ROOT = process.env.LZ_SANDBOX_ROOT || path.join(os.tmpdir(), 'lz-sbx');
const DEFAULT_MINUTES: Record<LimitTier, number> = { guest: 3, free: 10, pro: 60, ultimate: 240 };
const CMD_TIMEOUT_S: Record<LimitTier, number> = { guest: 20, free: 30, pro: 90, ultimate: 180 };
const DISK_MB: Record<LimitTier, number> = { guest: 50, free: 100, pro: 400, ultimate: 1000 };
const MAX_STEPS = 16;
const JOB_BUDGET_MS = 5 * 60_000;
const OUT_CAP = 64 * 1024;
const MAX_CONCURRENT = 2;

export type SandboxMode = 'bwrap' | 'uid' | 'off';
let MODE: SandboxMode = 'off';
let NO_NET_UNSHARE = false;
let TOOLS_LINE = 'sh, coreutils';

function has(bin: string) { try { return spawnSync('sh', ['-c', `command -v ${bin}`], { encoding: 'utf8' }).status === 0; } catch { return false; } }

function bwrapArgs(dir: string): string[] {
  const a = ['--unshare-all', '--die-with-parent', '--new-session', '--ro-bind', '/usr', '/usr'];
  for (const d of ['bin', 'lib', 'lib64', 'sbin']) {
    try { const st = fs.lstatSync('/' + d); if (st.isSymbolicLink()) a.push('--symlink', fs.readlinkSync('/' + d), '/' + d); else a.push('--ro-bind', '/' + d, '/' + d); } catch {}
  }
  for (const f of ['/etc/alternatives', '/etc/ssl', '/etc/ca-certificates', '/etc/ld.so.cache', '/etc/localtime', '/etc/mime.types']) if (fs.existsSync(f)) a.push('--ro-bind', f, f);
  a.push('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--bind', dir, '/work', '--chdir', '/work',
    '--clearenv', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin', '--setenv', 'HOME', '/work', '--setenv', 'LANG', 'C.UTF-8',
    '--setenv', 'TERM', 'xterm-256color', '--setenv', 'NODE_OPTIONS', '--max-old-space-size=384', '--setenv', 'PYTHONDONTWRITEBYTECODE', '1', '--setenv', 'PYTHONUNBUFFERED', '1',
    '--hostname', 'lokizenith');
  return a;
}

export function initSandbox(): SandboxMode {
  fs.mkdirSync(ROOT, { recursive: true, mode: 0o711 });
  const probeDir = fs.mkdtempSync(path.join(ROOT, 'probe-'));
  try {
    if (has('bwrap')) {
      const r = spawnSync('bwrap', [...bwrapArgs(probeDir), 'sh', '-c', 'echo ok > /work/p && cat /work/p'], { encoding: 'utf8', timeout: 5000 });
      if (r.status === 0 && r.stdout.trim() === 'ok') MODE = 'bwrap';
    }
    // A shared UID cannot isolate tenants. Cloud Run must fail closed when
    // namespace creation is unavailable, even if a dev override was inherited.
    if (MODE === 'off' && process.env.NODE_ENV === 'development' && !process.env.K_SERVICE &&
        process.env.LZ_SANDBOX_ALLOW_UNSAFE === '1') {
      MODE = 'uid';
      NO_NET_UNSHARE = process.getuid?.() === 0 &&
        spawnSync('unshare', ['-n', 'true'], { timeout: 3000 }).status === 0;
    }
  } finally { fs.rmSync(probeDir, { recursive: true, force: true }); }
  const t = ['sh', 'coreutils'];
  for (const [b, n] of [['python3', 'python3'], ['node', 'node (JavaScript)'], ['git', 'git'], ['zip', 'zip'], ['unzip', 'unzip'], ['tar', 'tar'], ['gzip', 'gzip'], ['ffmpeg', 'ffmpeg'], ['sqlite3', 'sqlite3'], ['jq', 'jq']]) if (has(b)) t.push(n);
  TOOLS_LINE = t.join(', ');
  console.log(`[sandbox] mode=${MODE}${MODE === 'uid' ? ` netns=${NO_NET_UNSHARE}` : ''} tools=${TOOLS_LINE}`);
  setInterval(cleanup, 10 * 60_000).unref();
  return MODE;
}

/* ---------------- sessions ---------------- */
type Session = { id: string; subject: string; dir: string; lastUsed: number; tier: LimitTier };
const sessions = new Map<string, Session>();
const subjHash = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

function getSession(subject: string, tier: LimitTier, sid?: string): Session {
  if (sid && sessions.has(sid)) {
    const s = sessions.get(sid)!;
    if (s.subject === subject) { s.lastUsed = Date.now(); s.tier = tier; return s; }
  }
  const id = crypto.randomBytes(16).toString('hex');
  const dir = path.join(ROOT, subjHash(subject) + '-' + id.slice(0, 12));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (MODE === 'uid') try { fs.chownSync(dir, 65534, 65534); } catch {}
  const s = { id, subject, dir, lastUsed: Date.now(), tier };
  sessions.set(id, s);
  return s;
}
function cleanup() {
  const now = Date.now();
  for (const [id, s] of sessions) if (now - s.lastUsed > 2 * 3600_000) { sessions.delete(id); fs.rm(s.dir, { recursive: true, force: true }, () => {}); }
}

function safeRel(p: string): string | null {
  const rel = path.posix.normalize(String(p || '').replace(/\\/g, '/').replace(/^\/?work\/?/, '').replace(/^\/+/, ''));
  if (!rel || rel === '.' || rel.startsWith('..') || rel.includes('\0') || rel.length > 200) return null;
  return rel;
}
async function dirSize(dir: string): Promise<number> {
  let total = 0;
  const walk = async (d: string, depth: number) => {
    if (depth > 12) return;
    let ents: fs.Dirent[] = [];
    try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) await walk(p, depth + 1);
      else if (e.isFile()) { try { total += (await fsp.stat(p)).size; } catch {} }
    }
  };
  await walk(dir, 0);
  return total;
}
export async function listFiles(dir: string) {
  const out: Array<{ path: string; size: number; mtime: number }> = [];
  const walk = async (d: string, depth: number) => {
    if (depth > 6 || out.length >= 200) return;
    let ents: fs.Dirent[] = [];
    try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === '__pycache__') continue;
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) await walk(p, depth + 1);
      else if (e.isFile()) { try { const st = await fsp.stat(p); out.push({ path: path.relative(dir, p), size: st.size, mtime: st.mtimeMs }); } catch {} }
    }
  };
  await walk(dir, 0);
  return out.sort((a, b) => b.mtime - a.mtime);
}

/* ---------------- command runner ---------------- */
// RLIMIT_NPROC counts every thread of the uid (incl. this server), so allow "current + headroom" (fork-bomb guard).
let procCache = { at: 0, n: 0 };
function uidThreads(uid: number): number {
  if (Date.now() - procCache.at < 10_000) return procCache.n;
  let n = 0;
  try {
    for (const pid of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(pid)) continue;
      try { const st = fs.statSync('/proc/' + pid); if (st.uid === uid) n += fs.readdirSync(`/proc/${pid}/task`).length; } catch {}
    }
  } catch {}
  procCache = { at: Date.now(), n };
  return n;
}
let running = 0;
const waiters: Array<() => void> = [];
async function slot() { if (running < MAX_CONCURRENT) { running++; return; } await new Promise<void>((r) => waiters.push(r)); running++; }
function release() { running--; const w = waiters.shift(); if (w) w(); }

type RunResult = { code: number | null; signal: string | null; out: string; ms: number; timedOut: boolean; truncated: boolean };
export async function runInSandbox(s: Session, cmd: string, timeoutS: number, onChunk: (t: string) => void, signal?: AbortSignal): Promise<RunResult> {
  if (MODE === 'off') throw new Error('The computer is not available on this server right now.');
  await slot();
  const t0 = Date.now();
  try {
    const diskBytes = DISK_MB[s.tier] * 1024 * 1024;
    const runUid = MODE === 'uid' && process.getuid?.() === 0 ? 65534 : (process.getuid?.() ?? 0);
    const nproc = (runUid === 65534 ? 0 : uidThreads(runUid)) + 128;
    const lim = [`--cpu=${timeoutS + 2}`, `--as=${2048 * 1024 * 1024}`, `--fsize=${diskBytes}`, `--nproc=${nproc}`, '--nofile=256', '--core=0'];
    let bin: string; let args: string[]; const opts: any = { cwd: s.dir, detached: true, stdio: ['ignore', 'pipe', 'pipe'] };
    if (MODE === 'bwrap') {
      bin = 'prlimit'; args = [...lim, '--', 'nice', '-n', '10', 'bwrap', ...bwrapArgs(s.dir), 'sh', '-c', cmd];
      opts.env = { PATH: '/usr/bin:/bin' };
    } else {
      bin = 'prlimit'; args = [...lim, '--', 'nice', '-n', '10', ...(NO_NET_UNSHARE ? ['unshare', '-n', '--'] : []), 'sh', '-c', cmd];
      opts.env = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: s.dir, LANG: 'C.UTF-8', NODE_OPTIONS: '--max-old-space-size=384', PYTHONUNBUFFERED: '1' };
      if (process.getuid?.() === 0) { opts.uid = 65534; opts.gid = 65534; }
    }
    return await new Promise<RunResult>((resolve) => {
      const ch = spawn(bin, args, opts);
      let out = ''; let truncated = false; let timedOut = false; let done = false;
      const add = (b: Buffer) => {
        const t = b.toString('utf8');
        if (out.length < OUT_CAP) { const take = t.slice(0, OUT_CAP - out.length); out += take; onChunk(take); if (take.length < t.length) truncated = true; } else truncated = true;
      };
      ch.stdout.on('data', add); ch.stderr.on('data', add);
      const kill = () => { try { process.kill(-ch.pid!, 'SIGKILL'); } catch { try { ch.kill('SIGKILL'); } catch {} } };
      const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutS * 1000);
      const onAbort = () => kill();
      signal?.addEventListener('abort', onAbort, { once: true });
      const fin = (code: number | null, sig: string | null) => {
        if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
        resolve({ code, signal: sig, out, ms: Date.now() - t0, timedOut, truncated });
      };
      ch.on('error', (e) => { add(Buffer.from(String(e.message))); fin(127, null); });
      ch.on('close', (code, sig) => fin(code, sig));
    });
  } finally { release(); }
}

/* ---------------- downloads (server-side, SSRF-guarded) ---------------- */
function privateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const l = ip.toLowerCase();
  if (l.startsWith('::ffff:')) return privateIp(l.slice(7));
  return l === '::' || l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('ff');
}
async function safeUrl(u: string): Promise<URL> {
  const url = new URL(u);
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http(s) downloads are allowed');
  if (url.username || url.password) throw new Error('URLs with credentials are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (/(^|\.)(internal|local|localhost)$/i.test(host) || /metadata/i.test(host)) throw new Error('That host is not allowed');
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((x) => x.address);
  if (!ips.length || ips.some(privateIp)) throw new Error('That host is not allowed');
  return url;
}
export async function downloadTo(s: Session, rawUrl: string, rel: string, maxBytes: number, signal?: AbortSignal): Promise<{ bytes: number; type: string }> {
  let url = await safeUrl(rawUrl);
  let res: Response | null = null;
  for (let hop = 0; hop < 4; hop++) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30_000);
    signal?.addEventListener('abort', () => ctl.abort(), { once: true });
    res = await fetch(url, { redirect: 'manual', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Lokizenith Computer)' } }).finally(() => clearTimeout(t));
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = await safeUrl(new URL(res.headers.get('location')!, url).toString()); continue; }
    break;
  }
  if (!res || !res.ok || !res.body) throw new Error(`Download failed (HTTP ${res?.status || 0})`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len && len > maxBytes) throw new Error(`File too large (${Math.round(len / 1e6)} MB)`);
  const dest = path.join(s.dir, rel);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const fh = await fsp.open(dest, 'w', 0o644);
  let bytes = 0;
  try {
    const reader = (res.body as any).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) { await reader.cancel(); throw new Error('Download exceeded the disk quota'); }
      await fh.write(value);
    }
  } catch (e) { await fh.close(); await fsp.rm(dest, { force: true }); throw e; }
  await fh.close();
  if (MODE === 'uid') try { fs.chownSync(dest, 65534, 65534); } catch {}
  return { bytes, type: res.headers.get('content-type') || '' };
}

/* ---------------- minutes (per-plan daily) ---------------- */
function minutesLimit(tier: LimitTier): number { const v = limitFor(tier, 'sandboxMinutesDay'); return v === null ? DEFAULT_MINUTES[tier] : v; }
function msUsed(subject: string): number { return usageOf(subject).d.sandboxMs || 0; }

/* ---------------- the agent job ---------------- */
type Ev = { t: string; [k: string]: any };
type Job = { id: string; subject: string; sid: string; events: Ev[]; listeners: Set<(e: Ev) => void>; done: boolean; ctl: AbortController; created: number };
const jobs = new Map<string, Job>();

function sysPrompt(lang: string, tier: LimitTier) {
  return `You are the Lokizenith AI using a private Linux computer (sandbox) to do the user's task for real.
Environment: working directory /work (persists for this chat; files there can be downloaded by the user). Tools installed: ${TOOLS_LINE}. No package installs from the internet and no network inside commands. Each command times out after ${CMD_TIMEOUT_S[tier]}s. Disk quota ${DISK_MB[tier]} MB.
To get something from the internet use the "download" action (public http/https URLs only).
Reply with exactly ONE JSON object per turn, no prose, no code fences:
{"say":"<one short line about what you do now>","action":"run","cmd":"<shell command>"}
{"say":"...","action":"write","path":"<relative path in /work>","content":"<full file content>"}
{"say":"...","action":"download","url":"https://...","path":"<relative path>"}
{"action":"done","answer":"<final answer for the user in markdown, ${lang === 'he' ? 'in Hebrew' : "in the user's language"}: what you did, results, and which files are ready>","files":["<relative paths of the files to hand to the user>"]}
Rules: work step by step and check results (run the code you write; list or inspect files you create). Keep commands non-interactive. Prefer writing files with the write action. Never try to escape the sandbox or read system files. Finish with "done" as soon as the task is complete, or explain clearly if it is impossible. Never mention which AI model or company powers you.`;
}

function parseAction(text: string): any | null {
  const s = String(text || '').replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const start = s.indexOf('{');
  if (start < 0) return null;
  for (let end = s.lastIndexOf('}'); end > start; end = s.lastIndexOf('}', end - 1)) {
    try { const o = JSON.parse(s.slice(start, end + 1)); if (o && typeof o.action === 'string') return o; } catch {}
  }
  return null;
}

async function runJob(job: Job, s: Session, task: string, lang: string, history: string) {
  const emit = (e: Ev) => { job.events.push(e); if (job.events.length > 4000) job.events.splice(1, 500); job.listeners.forEach((f) => f(e)); };
  const tier = s.tier;
  const timeoutS = CMD_TIMEOUT_S[tier];
  const t0 = Date.now();
  const messages: any[] = [{ role: 'user', content: (history ? `Earlier conversation (context):\n${history}\n\n` : '') + `Task: ${task}` }];
  let finalAnswer = ''; let finalFiles: string[] = [];
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      if (job.ctl.signal.aborted) throw new Error('stopped');
      if (Date.now() - t0 > JOB_BUDGET_MS) { emit({ t: 'note', text: 'Time budget for this task reached.' }); break; }
      const lim = minutesLimit(tier) * 60_000;
      if (msUsed(s.subject) >= lim && !(job as any).admin) { emit({ t: 'limit', text: `Daily computer time used up (${minutesLimit(tier)} min on your plan).` }); break; }
      emit({ t: 'thinking' });
      const r = await callGeminiThenStark({ messages, systemInstruction: sysPrompt(lang, tier), maxTokens: 6000, temperature: 0.2, chainName: 'computer', signal: job.ctl.signal, totalTimeoutMs: 60_000 });
      const act = r.ok ? parseAction(r.text) : null;
      if (!act) {
        if (!r.ok) throw new Error('The AI is busy right now, please try again.');
        messages.push({ role: 'assistant', content: r.text.slice(0, 2000) }, { role: 'user', content: 'Invalid reply. Answer with ONE JSON object only, as specified.' });
        continue;
      }
      messages.push({ role: 'assistant', content: JSON.stringify(act).slice(0, 8000) });
      if (act.say) emit({ t: 'say', text: String(act.say).slice(0, 300) });
      let obs = '';
      if (act.action === 'run') {
        const cmd = String(act.cmd || '').slice(0, 4000);
        emit({ t: 'cmd', cmd });
        const remain = Math.max(1, Math.floor((lim - msUsed(s.subject)) / 1000));
        const res = await runInSandbox(s, cmd, Math.min(timeoutS, remain), (c) => emit({ t: 'out', text: c }), job.ctl.signal);
        if (!(job as any).admin) addUsage(s.subject, 'sandboxMs', res.ms);
        emit({ t: 'exit', code: res.code, ms: res.ms, timedOut: res.timedOut });
        const tail = res.out.length > 6000 ? res.out.slice(0, 1500) + '\n…[cut]…\n' + res.out.slice(-4000) : res.out;
        obs = `exit=${res.code}${res.timedOut ? ' (TIMED OUT)' : ''} in ${res.ms}ms\n${tail || '(no output)'}`;
      } else if (act.action === 'write') {
        const rel = safeRel(act.path);
        const content = String(act.content ?? '');
        if (!rel) obs = 'error: invalid path';
        else if (Buffer.byteLength(content) > 2_000_000) obs = 'error: file too big for write (2 MB max)';
        else if ((await dirSize(s.dir)) + Buffer.byteLength(content) > DISK_MB[tier] * 1048576) obs = 'error: disk quota exceeded';
        else {
          const dest = path.join(s.dir, rel);
          await fsp.mkdir(path.dirname(dest), { recursive: true });
          await fsp.writeFile(dest, content);
          if (MODE === 'uid') try { fs.chownSync(dest, 65534, 65534); fs.chownSync(path.dirname(dest), 65534, 65534); } catch {}
          emit({ t: 'write', path: rel, bytes: Buffer.byteLength(content) });
          obs = `wrote ${rel} (${Buffer.byteLength(content)} bytes)`;
        }
      } else if (act.action === 'download') {
        const rel = safeRel(act.path || String(act.url || '').split('/').pop() || 'download.bin');
        emit({ t: 'download', url: String(act.url || '').slice(0, 300), path: rel });
        try {
          if (!rel) throw new Error('invalid path');
          const free = DISK_MB[tier] * 1048576 - (await dirSize(s.dir));
          const d = await downloadTo(s, String(act.url || ''), rel, Math.min(100 * 1048576, Math.max(0, free)), job.ctl.signal);
          emit({ t: 'downloaded', path: rel, bytes: d.bytes });
          obs = `downloaded ${rel} (${d.bytes} bytes, ${d.type})`;
        } catch (e: any) { emit({ t: 'error', text: String(e?.message || e) }); obs = 'download error: ' + String(e?.message || e); }
      } else if (act.action === 'done') {
        finalAnswer = String(act.answer || '').slice(0, 20000);
        finalFiles = (Array.isArray(act.files) ? act.files : []).map((f: any) => safeRel(f)).filter(Boolean) as string[];
        break;
      } else obs = 'error: unknown action';
      emit({ t: 'files', files: await listFiles(s.dir) });
      messages.push({ role: 'user', content: 'Result:\n' + obs.slice(0, 7000) });
      if (messages.length > 30) messages.splice(1, 2);
    }
    if (!finalAnswer && !job.ctl.signal.aborted) {
      // out of steps/time: force a wrap-up so the user always gets an answer + the files
      emit({ t: 'thinking' });
      messages.push({ role: 'user', content: 'STOP working now. Reply with the "done" action only: summarize what was completed, the key results, what is missing (if anything), and list the files.' });
      const r = await callGeminiThenStark({ messages, systemInstruction: sysPrompt(lang, tier), maxTokens: 3000, temperature: 0.2, chainName: 'computer', signal: job.ctl.signal, totalTimeoutMs: 45_000 });
      const act = r.ok ? parseAction(r.text) : null;
      if (act && act.action === 'done') {
        finalAnswer = String(act.answer || '').slice(0, 20000);
        finalFiles = (Array.isArray(act.files) ? act.files : []).map((f: any) => safeRel(f)).filter(Boolean) as string[];
      }
    }
  } catch (e: any) {
    emit({ t: job.ctl.signal.aborted ? 'stopped' : 'error', text: job.ctl.signal.aborted ? 'Stopped.' : String(e?.message || e).slice(0, 300) });
  }
  const files = await listFiles(s.dir);
  if (!finalAnswer && !job.ctl.signal.aborted && files.length) finalAnswer = (lang === 'he' ? 'הקבצים מוכנים להורדה:\n' : 'Files ready to download:\n') + files.slice(0, 20).map((f) => `- \`${f.path}\``).join('\n');
  emit({ t: 'done', answer: finalAnswer, files, picked: finalFiles.filter((f) => files.some((x) => x.path === f)), usedMs: msUsed(s.subject), limitMin: minutesLimit(tier), ms: Date.now() - t0 });
  job.done = true;
  setTimeout(() => jobs.delete(job.id), 30 * 60_000).unref();
}

export function registerSandbox(app: express.Express, h: Helpers) {
  initSandbox();
  const ctx = (req: express.Request) => { const u = h.getUser(req); return { u, tier: h.tierOf(u), subject: h.subjectOf(req, u), admin: !!(u && hasAdminAccess(u)) }; };

  app.get('/api/sandbox/status', (req, res) => {
    const c = ctx(req);
    res.json({ available: MODE !== 'off', usedMin: +(msUsed(c.subject) / 60000).toFixed(2), limitMin: minutesLimit(c.tier), tier: c.tier });
  });

  app.post('/api/sandbox/jobs', (req, res) => {
    const c = ctx(req);
    if (MODE === 'off') return res.status(503).json({ error: 'The computer is not available right now.' });
    const task = String(req.body?.task || '').trim().slice(0, 4000);
    if (!task) return res.status(400).json({ error: 'Missing task' });
    if (!c.admin && msUsed(c.subject) >= minutesLimit(c.tier) * 60_000) return res.status(429).json({ error: `You used today's computer time (${minutesLimit(c.tier)} min on your plan).`, code: 'TIER_LIMIT' });
    const active = [...jobs.values()].filter((j) => j.subject === c.subject && !j.done).length;
    if (active >= 1) return res.status(429).json({ error: 'A computer task is already running. Stop it or wait for it to finish.' });
    const s = getSession(c.subject, c.tier, String(req.body?.sid || ''));
    const job: Job = { id: crypto.randomBytes(12).toString('hex'), subject: c.subject, sid: s.id, events: [], listeners: new Set(), done: false, ctl: new AbortController(), created: Date.now() };
    (job as any).admin = c.admin;
    jobs.set(job.id, job);
    const lang = /[\u0590-\u05FF]/.test(task) ? 'he' : 'en';
    void runJob(job, s, task, lang, String(req.body?.history || '').slice(0, 3000));
    res.json({ jobId: job.id, sid: s.id });
  });

  app.get('/api/sandbox/jobs/:id/events', (req, res) => {
    const c = ctx(req);
    const job = jobs.get(String(req.params.id));
    if (!job || job.subject !== c.subject) return res.status(404).json({ error: 'Not found' });
    res.setHeader('Content-Type', 'text/event-stream'); res.setHeader('Cache-Control', 'no-cache, no-transform'); res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const send = (e: Ev) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    job.events.forEach(send);
    if (job.done) return res.end();
    const fn = (e: Ev) => { send(e); if (e.t === 'done') { job.listeners.delete(fn); res.end(); } };
    job.listeners.add(fn);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.on('close', () => { clearInterval(ping); job.listeners.delete(fn); });
  });

  app.post('/api/sandbox/jobs/:id/stop', (req, res) => {
    const c = ctx(req);
    const job = jobs.get(String(req.params.id));
    if (!job || job.subject !== c.subject) return res.status(404).json({ error: 'Not found' });
    job.ctl.abort();
    res.json({ ok: true });
  });

  app.get('/api/sandbox/:sid/files', async (req, res) => {
    const c = ctx(req);
    const s = sessions.get(String(req.params.sid));
    if (!s || s.subject !== c.subject) return res.json({ files: [] });
    res.json({ files: await listFiles(s.dir) });
  });

  app.get('/api/sandbox/:sid/file', async (req, res) => {
    const c = ctx(req);
    const s = sessions.get(String(req.params.sid));
    const rel = safeRel(String(req.query.path || ''));
    if (!s || s.subject !== c.subject || !rel) return res.status(404).end();
    const full = path.join(s.dir, rel);
    try {
      const real = await fsp.realpath(full);
      if (!real.startsWith(await fsp.realpath(s.dir) + path.sep)) return res.status(404).end();
      const st = await fsp.stat(real);
      if (!st.isFile()) return res.status(404).end();
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(rel))}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      fs.createReadStream(real).pipe(res);
    } catch { res.status(404).end(); }
  });
}
