/**
 * Realistic AI 3D generation (BUI-12).
 * Text prompt or a user-uploaded reference photo → textured GLB.
 * Chain: Lokizen Mesh → Lokizen Solid → Lokizen Fast, with the shared 6-minute cooldown registry.
 * The primitive part-builder is only used if every realistic provider fails.
 * Public names are always Lokizen *; never surface third-party model names in API fields the UI shows.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { isAvailable, markFail, markOk, recordFailover, scrubError, reasonFor } from './aiHealth.ts';
import { generateImageChain } from './mediaProviders.ts';

export const LOKIZEN_MESH = 'Lokizen Mesh';
export const LOKIZEN_SOLID = 'Lokizen Solid';
export const LOKIZEN_FAST = 'Lokizen Fast';

type FileRec = { path?: string; url?: string; orig_name?: string; mime_type?: string; meta?: any; size?: number };

interface Provider {
  id: 'lokizen-mesh' | 'lokizen-solid' | 'lokizen-fast';
  label: string;
  host: string;
  prefix: string; // '/gradio_api' or ''
  kind: 'trellis1' | 'trellis2' | 'hunyuan2' | 'instantmesh';
  fnIndex?: number;
  timeoutMs: number;
}

const PROVIDERS: Provider[] = [
  { id: 'lokizen-mesh', label: LOKIZEN_MESH, host: 'https://trellis-community-trellis.hf.space', prefix: '/gradio_api', kind: 'trellis1', fnIndex: 11, timeoutMs: 240_000 },
  { id: 'lokizen-solid', label: LOKIZEN_SOLID, host: 'https://tencent-hunyuan3d-2.hf.space', prefix: '', kind: 'hunyuan2', fnIndex: 8, timeoutMs: 180_000 },
  { id: 'lokizen-fast', label: LOKIZEN_FAST, host: 'https://tencentarc-instantmesh.hf.space', prefix: '/gradio_api', kind: 'instantmesh', timeoutMs: 180_000 },
];


import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/hf-image-to-3d.py');
const POSTPROCESS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/glb-postprocess.py');

async function cleanupGlbBuffer(buf: Buffer): Promise<Buffer> {
  const tmp = fs.mkdtempSync(path.join('/tmp', 'lz3d-pp-'));
  const src = path.join(tmp, 'in.glb');
  const dest = path.join(tmp, 'out.glb');
  fs.writeFileSync(src, buf);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('python3', [POSTPROCESS, src, dest], { stdio: ['ignore', 'pipe', 'pipe'] });
      const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(new Error('postprocess timeout')); }, 60_000);
      const errb: Buffer[] = [];
      child.stderr.on('data', (d) => errb.push(d));
      child.on('error', (e) => { clearTimeout(t); reject(e); });
      child.on('close', (code) => {
        clearTimeout(t);
        if (code === 0 && fs.existsSync(dest) && fs.statSync(dest).size > 200) resolve();
        else reject(new Error((Buffer.concat(errb).toString('utf8') || `postprocess exit ${code}`).slice(0, 200)));
      });
    });
    return fs.readFileSync(dest);
  } catch (e: any) {
    console.warn('[model3d-real] glb postprocess skipped:', e?.message || e);
    return buf;
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}


async function runHelper(kind: string, image: { buf: Buffer; mime: string; name: string }, prompt: string, timeoutMs: number): Promise<Buffer> {
  const tmp = fs.mkdtempSync(path.join('/tmp', 'lz3d-'));
  const imgPath = path.join(tmp, image.name || 'ref.jpg');
  const outDir = path.join(tmp, 'out');
  fs.writeFileSync(imgPath, image.buf);
  fs.mkdirSync(outDir, { recursive: true });
  const args = [HELPER, kind, imgPath, outDir, String(prompt || '').slice(0, 800)];
  const bufs: Buffer[] = [];
  const errb: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    const child = spawn('python3', args, {
      env: { ...process.env, HF_TOKEN: hfToken() },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(new Error('helper timeout')); }, timeoutMs);
    child.stdout.on('data', (d) => bufs.push(d));
    child.stderr.on('data', (d) => errb.push(d));
    child.on('error', (e) => { clearTimeout(t); reject(e); });
    child.on('close', (code) => { clearTimeout(t); if (code === 0 || bufs.length) resolve(); else reject(new Error(`helper exit ${code}`)); });
  });
  const text = Buffer.concat(bufs).toString('utf8').trim();
  const line = text.split('\n').filter(Boolean).pop() || text;
  let j: any;
  try { j = JSON.parse(line); } catch { throw new Error((text || Buffer.concat(errb).toString('utf8')).slice(0, 240) || 'helper produced no JSON'); }
  if (!j?.ok) throw new Error(String(j?.error || j?.code || 'helper failed').slice(0, 240));
  const glbPath = j.files?.glb;
  if (!glbPath || !fs.existsSync(glbPath)) throw new Error('helper produced no GLB');
  return fs.readFileSync(glbPath);
}

function hfToken(): string {
  const env = String(process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN || process.env.HUGGINGFACEHUB_API_TOKEN || '').trim();
  if (env) return env;
  try { return fs.readFileSync('/home/box/secrets/lz_hf_token', 'utf8').trim(); } catch { return ''; }
}

function sessionHash() { return randomBytes(6).toString('hex'); }

function authHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { 'User-Agent': 'Lokizenith/4.9', ...extra };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

export function extractRequestImage(body: any): { buf: Buffer; mime: string; name: string } | null {
  const raw = body?.image || body?.imageDataUrl || body?.imageBase64 || body?.referenceImage || '';
  let s = '';
  if (typeof raw === 'string') s = raw;
  else if (raw && typeof raw === 'object') s = String(raw.dataUrl || raw.url || raw.base64 || '');
  s = s.trim();
  if (!s) return null;
  const m = s.match(/^data:([^;]+);base64,(.+)$/);
  if (m) return { buf: Buffer.from(m[2], 'base64'), mime: m[1] || 'image/jpeg', name: 'reference.jpg' };
  if (/^[A-Za-z0-9+/=\s]+$/.test(s) && s.length > 200) {
    return { buf: Buffer.from(s.replace(/\s+/g, ''), 'base64'), mime: 'image/jpeg', name: 'reference.jpg' };
  }
  return null;
}

function assetPrompt(userPrompt: string): string {
  const p = String(userPrompt || '').trim().slice(0, 1500);
  return `Photorealistic 3/4 elevated product-style reference photo of: ${p}. Isolated object or building, fully visible, terracotta/salmon roof if a brick house, plain light grey studio backdrop, even overcast lighting, no text, no watermark, no people, no extra objects in the foreground, highly detailed, suitable as an image-to-3D input.`;
}

async function generateRefImage(prompt: string, signal?: AbortSignal): Promise<{ buf: Buffer; mime: string; dataUrl: string; engine: string } | null> {
  try {
    const r = await generateImageChain(assetPrompt(prompt), 1024, 1024, { signal });
    const m = String(r.dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
    if (!m) return null;
    const mime = m[1] || 'image/png';
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length < 1000) return null;
    return { buf, mime, dataUrl: r.dataUrl, engine: String(r.engine || r.model || 'image') };
  } catch (e: any) {
    console.warn('[model3d-real] reference image failed:', scrubError(e?.message || e));
    return null;
  }
}

function asFileData(rec: any): FileRec | null {
  if (!rec) return null;
  if (typeof rec === 'string') {
    if (rec.startsWith('data:') || rec.startsWith('http') || rec.startsWith('/') || rec.startsWith('.')) return { path: rec, url: rec.startsWith('http') ? rec : undefined };
    return { path: rec };
  }
  if (typeof rec === 'object') return rec as FileRec;
  return null;
}

function resolveFileUrl(host: string, prefix: string, rec: any): string | null {
  const f = asFileData(rec);
  if (!f) return null;
  const url = String(f.url || '');
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/')) return host.replace(/\/$/, '') + url;
  if (typeof rec === 'string' && /^https?:\/\//i.test(rec)) return rec;
  if (typeof rec === 'string' && rec.startsWith('data:')) return rec;
  const p = String(f.path || rec || '');
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) return p;
  if (p.startsWith('data:')) return p;
  const enc = encodeURI(p);
  // Gradio 4 and 5 file path conventions
  if (prefix) return `${host}${prefix}/file=${enc}`;
  return `${host}/file=${enc}`;
}

async function downloadBinary(url: string, token: string, timeoutMs = 60_000): Promise<Buffer> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: authHeaders(token), signal: ctl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error(`download HTTP ${r.status}`);
    const ab = await r.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.length < 100) throw new Error('download too small');
    return buf;
  } finally { clearTimeout(t); }
}

async function upload(p: Provider, token: string, buf: Buffer, name: string, mime: string, session: string): Promise<any> {
  const form = new FormData();
  form.append('files', new Blob([buf], { type: mime || 'image/jpeg' }), name || 'image.jpg');
  const urls = [
    `${p.host}${p.prefix}/upload?upload_id=${session}`,
    `${p.host}${p.prefix}/upload`,
    `${p.host}/upload?upload_id=${session}`,
    `${p.host}/upload`,
  ];
  let last = 'upload failed';
  for (const url of urls) {
    try {
      const r = await fetch(url, { method: 'POST', headers: authHeaders(token), body: form });
      const text = await r.text();
      if (!r.ok) { last = `upload HTTP ${r.status}`; continue; }
      const j = JSON.parse(text);
      const rec = Array.isArray(j) ? j[0] : j;
      const filePath = typeof rec === 'string' ? rec : (rec?.path || rec?.name);
      if (!filePath) { last = 'upload empty path'; continue; }
      return {
        path: filePath,
        url: typeof rec === 'object' ? rec.url : undefined,
        orig_name: name,
        mime_type: mime,
        meta: { _type: 'gradio.FileData' },
      };
    } catch (e: any) { last = String(e?.message || e); }
  }
  throw new Error(last);
}

function parseSseBlock(block: string): { event: string; data: any } {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  const raw = dataLines.join('\n');
  let data: any = raw;
  try { data = JSON.parse(raw); } catch { /* keep string */ }
  return { event, data };
}

async function readSse(res: Response, timeoutMs: number): Promise<any> {
  if (!res.body) throw new Error('empty SSE body');
  const reader = (res.body as any).getReader ? (res.body as ReadableStream<Uint8Array>).getReader() : null;
  if (!reader) {
    const text = await res.text();
    return finishSse(text);
  }
  const dec = new TextDecoder();
  let buf = '';
  let last: any = null;
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const remain = timeoutMs - (Date.now() - t0);
    const step = await Promise.race([
      reader.read(),
      new Promise<{ done: true; value?: undefined }>((resolve) => setTimeout(() => resolve({ done: true }), Math.min(remain, 15_000))),
    ]);
    if (step && 'value' in step && step.value) buf += dec.decode(step.value, { stream: true });
    const parts = buf.split('\n\n');
    buf = parts.pop() || '';
    for (const part of parts) {
      if (!part.trim()) continue;
      const ev = parseSseBlock(part);
      last = ev;
      const d = ev.data;
      if (ev.event === 'complete' || ev.event === 'error' || ev.event === 'unexpected_error') {
        try { reader.cancel(); } catch { /* ignore */ }
        if (ev.event !== 'complete') throw new Error(typeof d === 'string' ? d : (d?.error || d?.msg || JSON.stringify(d).slice(0, 200)));
        return Array.isArray(d) ? d : (d?.data ?? d);
      }
      if (d && typeof d === 'object') {
        if (d.msg === 'process_completed') {
          try { reader.cancel(); } catch { /* ignore */ }
          return d.output?.data ?? d.output ?? d;
        }
        if (d.msg === 'process_error' || d.msg === 'close_stream' && d.success === false) {
          try { reader.cancel(); } catch { /* ignore */ }
          throw new Error(scrubError(d.output?.error || d.error || d.msg));
        }
      }
    }
    if (step && step.done && !('value' in step && step.value)) {
      if (buf.trim()) {
        const ev = parseSseBlock(buf);
        if (ev.event === 'complete') return Array.isArray(ev.data) ? ev.data : ev.data;
      }
      break;
    }
  }
  throw new Error(last ? `queue timeout after partial update` : 'queue timeout');
}

function finishSse(text: string): any {
  const blocks = text.split('\n\n');
  for (const part of blocks) {
    if (!part.trim()) continue;
    const ev = parseSseBlock(part);
    if (ev.event === 'complete') return Array.isArray(ev.data) ? ev.data : ev.data;
    if (ev.event === 'error') throw new Error(typeof ev.data === 'string' ? ev.data : JSON.stringify(ev.data).slice(0, 200));
    if (ev.data?.msg === 'process_completed') return ev.data.output?.data ?? ev.data.output;
  }
  throw new Error('no SSE complete event');
}

async function gradioCall(p: Provider, token: string, apiName: string, data: any[], session: string, timeoutMs: number): Promise<any> {
  const name = apiName.startsWith('/') ? apiName : `/${apiName}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    // Gradio 5 /call/{name}
    const callUrls = [
      `${p.host}${p.prefix}/call${name}`,
      `${p.host}/call${name}`,
    ];
    for (const url of callUrls) {
      try {
        const r = await fetch(url, {
          method: 'POST',
          headers: authHeaders(token, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ data, session_hash: session }),
          signal: ctl.signal,
        });
        if (r.status === 404) continue;
        if (!r.ok) {
          const t = await r.text().catch(() => '');
          throw new Error(`HTTP ${r.status} ${t.slice(0, 160)}`);
        }
        const ct = r.headers.get('content-type') || '';
        if (/event-stream|text\/plain/i.test(ct)) return await readSse(r, timeoutMs);
        const j = await r.json();
        const eventId = j.event_id || j.eventId;
        if (eventId) {
          const prefix = p.prefix || '';
          const pollUrl = `${p.host}${prefix}/queue/data?session_hash=${encodeURIComponent(session)}`;
          const poll = await fetch(pollUrl, { headers: authHeaders(token, { Accept: 'text/event-stream' }), signal: ctl.signal });
          if (!poll.ok) throw new Error(`poll HTTP ${poll.status}`);
          return await readSse(poll, timeoutMs);
        }
        if (Array.isArray(j.data) || Array.isArray(j)) return j.data || j;
      } catch (e: any) {
        if (ctl.signal.aborted) throw new Error('timeout');
        const msg = String(e?.message || e);
        if (/HTTP 404|Not Found/i.test(msg) && !/Session not found/i.test(msg)) continue;
        throw e;
      }
    }
    // Gradio 4 queue
    if (p.fnIndex == null && p.kind !== 'hunyuan2') throw new Error(`no callable endpoint ${name}`);
    const fnIndex = p.fnIndex;
    const join = await fetch(`${p.host}/queue/join`, {
      method: 'POST',
      headers: authHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ data, fn_index: fnIndex, session_hash: session }),
      signal: ctl.signal,
    });
    if (!join.ok) throw new Error(`queue join HTTP ${join.status} ${(await join.text()).slice(0, 120)}`);
    const stream = await fetch(`${p.host}/queue/data?session_hash=${session}`, { headers: authHeaders(token, { Accept: 'text/event-stream' }), signal: ctl.signal });
    if (!stream.ok) throw new Error(`queue data HTTP ${stream.status}`);
    return await readSse(stream, timeoutMs);
  } finally { clearTimeout(timer); }
}

async function firstGlb(host: string, prefix: string, token: string, outputs: any): Promise<{ buf: Buffer; name: string }> {
  const list: any[] = [];
  const walk = (v: any, depth = 0) => {
    if (v == null || depth > 5) return;
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
    if (typeof v === 'string' && /\.(glb|gltf|obj)(\?|$)/i.test(v)) list.push(v);
    if (typeof v === 'object') {
      const name = String(v.orig_name || v.path || v.url || '');
      if (/\.(glb|gltf|obj)(\?|$)/i.test(name) || /glb|gltf/i.test(String(v.mime_type || ''))) list.push(v);
      else if (v.path || v.url) list.push(v);
    }
  };
  walk(outputs);
  const preferred = list.filter((x) => /\.glb/i.test(String(x?.orig_name || x?.path || x?.url || x || '')));
  const candidates = preferred.length ? preferred : list;
  let last = 'no GLB in output';
  for (const c of candidates) {
    try {
      const url = resolveFileUrl(host, prefix, c);
      if (!url) continue;
      if (url.startsWith('data:')) {
        const m = url.match(/^data:[^;]+;base64,(.+)$/);
        if (!m) continue;
        return { buf: Buffer.from(m[1], 'base64'), name: 'model.glb' };
      }
      const buf = await downloadBinary(url, token);
      const name = String((c && c.orig_name) || (typeof c === 'string' ? path.basename(c) : 'model.glb'));
      const looksGlb = buf.slice(0, 4).toString() === 'glTF' || /\.glb$/i.test(name) || buf.length > 1000;
      if (looksGlb) return { buf, name: /\.glb$/i.test(name) ? name : 'model.glb' };
    } catch (e: any) { last = String(e?.message || e); }
  }
  throw new Error(last);
}

async function runTrellis1(p: Provider, token: string, image: { buf: Buffer; mime: string; name: string }): Promise<Buffer> {
  const session = sessionHash();
  try { await gradioCall(p, token, '/start_session', [], session, 30_000); } catch { /* optional */ }
  const uploaded = await upload(p, token, image.buf, image.name || 'ref.jpg', image.mime, session);
  let img = uploaded;
  try {
    const pre = await gradioCall(p, token, '/preprocess_image', [uploaded], session, 60_000);
    const rec = Array.isArray(pre) ? pre[0] : pre;
    if (rec) img = rec;
  } catch (e) {
    console.warn('[model3d-real] mesh preprocess skipped:', scrubError((e as any)?.message));
  }
  const out = await gradioCall(p, token, '/generate_and_extract_glb', [
    img, [], 0, 7.5, 12, 3.0, 12, 'stochastic', 0.95, 1024,
  ], session, p.timeoutMs);
  const file = await firstGlb(p.host, p.prefix, token, out);
  return file.buf;
}

async function runTrellis2(p: Provider, token: string, image: { buf: Buffer; mime: string; name: string }): Promise<Buffer> {
  const session = sessionHash();
  try { await gradioCall(p, token, '/start_session', [], session, 30_000); } catch { /* optional */ }
  const uploaded = await upload(p, token, image.buf, image.name || 'ref.jpg', image.mime, session);
  let img = uploaded;
  try {
    const pre = await gradioCall(p, token, '/preprocess_image', [uploaded], session, 60_000);
    const rec = Array.isArray(pre) ? pre[0] : pre;
    if (rec) img = rec;
  } catch (e) {
    console.warn('[model3d-real] mesh preprocess skipped:', scrubError((e as any)?.message));
  }
  await gradioCall(p, token, '/image_to_3d', [
    img, 1, '1024',
    7.5, 0.7, 12, 5.0,
    7.5, 0.5, 12, 3.0,
    1.0, 0.0, 12, 3.0,
  ], session, p.timeoutMs);
  const out = await gradioCall(p, token, '/extract_glb', [120000, 1024], session, 90_000);
  const file = await firstGlb(p.host, p.prefix, token, out);
  return file.buf;
}

async function runHunyuan(p: Provider, token: string, image: { buf: Buffer; mime: string; name: string }, caption: string): Promise<Buffer> {
  const session = sessionHash();
  const uploaded = await upload(p, token, image.buf, image.name || 'ref.jpg', image.mime, session);
  const data = [
    String(caption || '').slice(0, 800),
    uploaded,
    null, null, null, null,
    30, 5.0, 1234, 256, true, 8000, true,
  ];
  const out = await gradioCall(p, token, '/generation_all', data, session, p.timeoutMs);
  const file = await firstGlb(p.host, p.prefix, token, out);
  return file.buf;
}

async function runInstantMesh(p: Provider, token: string, image: { buf: Buffer; mime: string; name: string }): Promise<Buffer> {
  const session = sessionHash();
  const uploaded = await upload(p, token, image.buf, image.name || 'ref.jpg', image.mime, session);
  let img = uploaded;
  try { await gradioCall(p, token, '/check_input_image', [uploaded], session, 30_000); } catch { /* optional */ }
  try {
    const pre = await gradioCall(p, token, '/preprocess', [uploaded, true], session, 60_000);
    const rec = Array.isArray(pre) ? pre[0] : pre;
    if (rec) img = rec;
  } catch (e) {
    console.warn('[model3d-real] fast preprocess skipped:', scrubError((e as any)?.message));
  }
  await gradioCall(p, token, '/generate_mvs', [img, 50, 42], session, p.timeoutMs);
  const out = await gradioCall(p, token, '/make3d', [], session, 90_000);
  const file = await firstGlb(p.host, p.prefix, token, out);
  return file.buf;
}

async function runProvider(p: Provider, token: string, image: { buf: Buffer; mime: string; name: string }, prompt: string): Promise<Buffer> {
  try {
    return await runHelper(p.id, image, prompt, p.timeoutMs);
  } catch (e: any) {
    const msg = String(e?.message || e);
    // Quota errors come back from the Space itself; the direct Gradio path hits the same budget.
    if (/ZeroGPU quota|ZeroGPU runs limit/i.test(msg)) throw e;
    console.warn(`[model3d-real] helper ${p.label} failed, trying direct API:`, scrubError(msg));
  }
  if (p.kind === 'trellis1') return runTrellis1(p, token, image);
  if (p.kind === 'trellis2') return runTrellis2(p, token, image);
  if (p.kind === 'hunyuan2') return runHunyuan(p, token, image, prompt);
  return runInstantMesh(p, token, image);
}

export interface RealModel3dResult {
  ok: true;
  title: string;
  preview: string;
  kind: 'textured';
  model: string;
  providerId: string;
  stats: { format: string; bytes: number };
  files: Array<{ name: string; mime: string; dataUrl: string; size: number; desc: string }>;
}

export async function tryRealModel3d(opts: { prompt: string; image?: { buf: Buffer; mime: string; name: string } | null; signal?: AbortSignal; providerBudgetMs?: number }): Promise<RealModel3dResult | null> {
  const token = hfToken();
  if (!token) return null;
  const prompt = String(opts.prompt || '').trim();
  let image = opts.image || null;
  let previewDataUrl = '';
  if (image) {
    previewDataUrl = `data:${image.mime};base64,${image.buf.toString('base64')}`;
  } else if (prompt) {
    const gen = await generateRefImage(prompt, opts.signal);
    if (gen) {
      image = { buf: gen.buf, mime: gen.mime, name: 'reference.png' };
      previewDataUrl = gen.dataUrl;
    }
  }
  if (!image || opts.signal?.aborted) return null;
  const deadline = opts.providerBudgetMs ? Date.now() + opts.providerBudgetMs : 0;

  const title = (prompt || '3D model').slice(0, 60);
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'model';
  let pending: { from: string; reason: string; detectMs: number; detectedAt: number } | null = null;

  for (const p of PROVIDERS) {
    if (opts.signal?.aborted || (deadline && Date.now() >= deadline)) return null;
    if (!isAvailable(p.id, p.label)) {
      const reason = 'cooling down';
      pending = pending || { from: p.label, reason, detectMs: 0, detectedAt: Date.now() };
      continue;
    }
    const t0 = Date.now();
    if (pending) {
      recordFailover({ chain: '3d-real', from: pending.from, to: p.label, reason: pending.reason, detectMs: pending.detectMs, switchMs: t0 - pending.detectedAt });
      pending = null;
    }
    try {
      const provider = deadline ? {...p, timeoutMs: Math.max(1000, Math.min(p.timeoutMs, deadline - Date.now()))} : p;
      let buf = await runProvider(provider, token, image, prompt);
      if (!buf || buf.length < 200) throw new Error('empty model');
      buf = await cleanupGlbBuffer(buf);
      markOk(p.id, p.label, '', Date.now() - t0);
      const dataUrl = `data:model/gltf-binary;base64,${buf.toString('base64')}`;
      console.log(`[model3d-real] ${p.label} ${buf.length} bytes in ${Date.now() - t0}ms`);
      return {
        ok: true,
        title,
        preview: previewDataUrl,
        kind: 'textured',
        model: p.label,
        providerId: p.id,
        stats: { format: 'glb', bytes: buf.length },
        files: [
          { name: `${slug}.glb`, mime: 'model/gltf-binary', dataUrl, size: buf.length, desc: 'Textured 3D model (.glb) — open in the viewer or in Blender' },
        ],
      };
    } catch (e: any) {
      const msg = scrubError(e?.message || e);
      const status = /HTTP (\d+)/.exec(msg);
      markFail(p.id, p.label, '', status ? Number(status[1]) : 0, msg, 'model');
      console.warn(`[model3d-real] ${p.label} failed: ${msg}`);
      pending = { from: p.label, reason: msg, detectMs: Date.now() - t0, detectedAt: Date.now() };
    }
  }
  if (pending) recordFailover({ chain: '3d-real', from: pending.from, to: 'Lokizen Craft (fallback)', reason: pending.reason, detectMs: pending.detectMs, switchMs: 0 });
  return null;
}
