/**
 * Nordic 1.1 — Lokizenith text-to-video / image-to-video engine.
 *
 * A failover chain of REAL video diffusion models. Every attempt either returns a genuine generated
 * MP4 (verified container + size) or throws; a provider that fails is cooled down for 6 minutes and
 * the job moves on to the next one immediately. There is NO fake / zoomed-still fallback.
 *
 * Tiers (internal ids only — never sent to the client; every public response says "Nordic 1.1"):
 *   ltx    Lightricks LTX-Video 0.9.8 13B distilled (HF ZeroGPU Space) ......... T2V + I2V, ~7-15 s
 *   ltx2   Lightricks LTX-2.5 (HF ZeroGPU Space) ................................ T2V + I2V
 *   zhipu  Zhipu CogVideoX-Flash (free API, needs ZHIPU_API_KEY) ............... T2V + I2V
 *   wan    Wan 2.2 14B I2V fp8 AoTI (r3gm HF ZeroGPU Space) .................... I2V (keyframe from Rewind 1.5)
 *   cog    CogVideoX-5B (HF ZeroGPU Space) ...................................... T2V + I2V, fixed 6 s
 *   cosmos NVIDIA Cosmos3 Nano (NIM, NVIDIA_API_KEY; only when the key is entitled)
 *   cf     Cloudflare P-Video draft (CF_AI_TOKEN; PAID — only with LZ_NORDIC_ALLOW_PAID=1)
 * HF Spaces run anonymously; HF_TOKEN (free HF account) lifts the shared ZeroGPU quota a lot.
 *
 * Routes:
 *   GET  /api/nordic/options   → option catalog for the client dialog
 *   POST /api/nordic/generate  → text/event-stream: progress events, then {type:'done', dataUrl,...}
 *                                 (counts the `videosDay` plan metric; 503 NORDIC_BUSY lets the
 *                                 browser try the public tiers from the user's own connection)
 */
import type express from 'express';
import { generateGoogleVideo, googleMediaFirst } from './googleMedia.ts';

export const NORDIC_NAME = 'Nordic 1.1';
export const NORDIC_ID = 'nordic-1.1';
const COOLDOWN_MS = 6 * 60_000;
const UA = 'LokizenithAI/2.8 (+https://lokizenith.com)';

export type NordicRatio = '16:9' | '9:16' | '1:1' | '4:3' | '3:4';
export type NordicQuality = 'fast' | 'standard' | 'high';
export interface NordicRequest {
  prompt: string;
  negative?: string;
  ratio: NordicRatio;
  seconds: number;
  quality: NordicQuality;
  style?: string;
  motion?: string;
  camera?: string;
  seed?: number | null;
  image?: string | null; // data: URL or https URL (image-to-video)
  continueFrom?: string | null; // Nordic 1.1 interaction id to extend the scene
}
export interface NordicResult {
  buf: Buffer;
  mime: string;
  width: number;
  height: number;
  seconds: number;
  seed: number;
  ms: number;
  tier: string; // internal
  interactionId?: string;
}
type Progress = (e: { stage: string; pct?: number; rank?: number; eta?: number }) => void;

export const NORDIC_OPTIONS = {
  ratios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
  seconds: [3, 4, 5, 8, 10, 15],
  qualities: [
    { id: 'fast', label: 'Fast', long: 640 },
    { id: 'standard', label: 'Balanced', long: 768 },
    { id: 'high', label: 'High', long: 1024 },
  ],
  styles: ['none', 'cinematic', 'realistic', 'anime', '3d', 'claymation', 'watercolor', 'neon', 'vintage'],
  motions: ['subtle', 'natural', 'dynamic'],
  cameras: ['auto', 'static', 'pan', 'push', 'orbit', 'drone'],
  supports: { seed: true, negativePrompt: true, imageToVideo: true, continueScene: true, maxSeconds: 15 },
};

const STYLE_TEXT: Record<string, string> = {
  cinematic: 'cinematic film look, anamorphic lens, shallow depth of field, dramatic lighting, color graded',
  realistic: 'photorealistic, natural lighting, high detail, true-to-life textures',
  anime: 'anime style, cel shaded, vibrant colors, clean line art, Studio-quality animation',
  '3d': 'stylized 3D animated film render, soft global illumination, subsurface scattering',
  claymation: 'claymation stop-motion style, handmade clay textures, miniature set',
  watercolor: 'animated watercolor painting, soft bleeding pigments, paper texture',
  neon: 'neon cyberpunk aesthetic, glowing magenta and cyan lights, wet reflective surfaces',
  vintage: 'vintage 16mm film, warm grain, slight gate weave, faded colors',
};
const MOTION_TEXT: Record<string, string> = {
  subtle: 'gentle subtle motion, calm and slow movement',
  natural: 'smooth natural motion',
  dynamic: 'dynamic energetic motion, fast action, strong movement',
};
const CAMERA_TEXT: Record<string, string> = {
  static: 'locked-off static camera',
  pan: 'slow horizontal camera pan',
  push: 'slow dolly push-in toward the subject',
  orbit: 'camera orbits around the subject',
  drone: 'sweeping aerial drone shot',
};
const BASE_NEGATIVE = 'worst quality, low quality, blurry, jittery, distorted, static frame, watermark, text, subtitles';

export function buildPrompt(r: NordicRequest): string {
  const parts = [String(r.prompt || '').trim()];
  if (r.style && STYLE_TEXT[r.style]) parts.push(STYLE_TEXT[r.style]);
  if (r.camera && CAMERA_TEXT[r.camera]) parts.push(CAMERA_TEXT[r.camera]);
  parts.push(MOTION_TEXT[r.motion || 'natural'] || MOTION_TEXT.natural);
  return parts.filter(Boolean).join(', ').slice(0, 1800);
}
export function negativeOf(r: NordicRequest): string {
  const n = String(r.negative || '').trim();
  return (n ? n + ', ' : '') + BASE_NEGATIVE;
}
/** width/height for a ratio + quality. `cap` limits the long side, `minSide` the short side, `step` the rounding. */
export function dimsFor(ratio: string, quality: string, cap = 1024, minSide = 256, step = 32): { width: number; height: number } {
  const q = NORDIC_OPTIONS.qualities.find((x) => x.id === quality) || NORDIC_OPTIONS.qualities[1];
  let long = Math.min(cap, q.long);
  const [a, b] = String(ratio || '16:9').split(':').map(Number);
  const big = Math.max(a || 16, b || 9), small = Math.min(a || 16, b || 9);
  let short = (long * small) / big;
  if (short < minSide) { short = minSide; long = Math.min(cap, (minSide * big) / small); }
  const rs = (v: number) => Math.max(minSide, Math.round(v / step) * step);
  const L = rs(long), S = rs(short);
  return (a || 16) >= (b || 9) ? { width: L, height: S } : { width: S, height: L };
}
export function normalizeRequest(body: any): NordicRequest {
  const ratio = NORDIC_OPTIONS.ratios.includes(body?.ratio) ? body.ratio : '16:9';
  const seconds = Math.max(2, Math.min(15, Math.round(Number(body?.seconds ?? body?.duration) || 4)));
  const quality = ['fast', 'standard', 'high'].includes(body?.quality) ? body.quality : 'standard';
  const seedN = Number(body?.seed);
  const image = typeof body?.image === 'string' && /^(data:image\/|https:\/\/)/.test(body.image) ? body.image : null;
  return {
    prompt: String(body?.prompt || '').slice(0, 1500),
    negative: String(body?.negative || '').slice(0, 400),
    ratio,
    seconds,
    quality,
    style: NORDIC_OPTIONS.styles.includes(body?.style) ? body.style : 'none',
    motion: NORDIC_OPTIONS.motions.includes(body?.motion) ? body.motion : 'natural',
    camera: NORDIC_OPTIONS.cameras.includes(body?.camera) ? body.camera : 'auto',
    seed: Number.isFinite(seedN) && body?.seed !== '' && body?.seed !== null ? Math.abs(Math.floor(seedN)) % 2147483647 : null,
    image,
    continueFrom: typeof body?.continueFrom === 'string' && body.continueFrom ? body.continueFrom.slice(0, 200) : null,
  };
}

// ---------------------------------------------------------------- cooldowns + stats
const coolUntil = new Map<string, number>();
const stats = new Map<string, { ok: number; fail: number; totalMs: number; lastError?: string }>();
export const isHot = (id: string) => (coolUntil.get(id) || 0) <= Date.now();
export function coolDown(id: string, ms = COOLDOWN_MS) { coolUntil.set(id, Date.now() + ms); }
function stat(id: string, ok: boolean, ms: number, err?: string) {
  const s = stats.get(id) || { ok: 0, fail: 0, totalMs: 0 };
  if (ok) { s.ok++; s.totalMs += ms; } else { s.fail++; s.lastError = String(err || '').slice(0, 200); }
  stats.set(id, s);
}
export function nordicStats() {
  const out: Record<string, any> = {};
  for (const t of TIERS) {
    const s = stats.get(t.id) || { ok: 0, fail: 0, totalMs: 0 };
    out[t.id] = { ...s, avgMs: s.ok ? Math.round(s.totalMs / s.ok) : null, enabled: t.enabled(), coolingForMs: Math.max(0, (coolUntil.get(t.id) || 0) - Date.now()) };
  }
  return out;
}

// ---------------------------------------------------------------- helpers
class TierError extends Error {
  code: string;
  constructor(code: string, msg: string) { super(msg); this.code = code; }
}
function linkAbort(parent?: AbortSignal, ms?: number): { signal: AbortSignal; done: () => void } {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  parent?.addEventListener('abort', onAbort, { once: true });
  const timer = ms ? setTimeout(() => ctl.abort(), ms) : null;
  return { signal: ctl.signal, done: () => { if (timer) clearTimeout(timer); parent?.removeEventListener('abort', onAbort); } };
}
function isMp4OrWebm(buf: Buffer): string | null {
  if (!buf || buf.length < 4096) return null;
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return 'video/mp4';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm';
  return null;
}
async function fetchBuf(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<Buffer> {
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal });
  if (!r.ok) throw new TierError('download', 'download HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
function dataUrlToBuf(u: string): { buf: Buffer; mime: string } | null {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(u || '');
  if (!m) return null;
  return { buf: Buffer.from(m[2], 'base64'), mime: m[1] };
}
async function imageBuf(src: string, signal: AbortSignal): Promise<{ buf: Buffer; mime: string }> {
  const d = dataUrlToBuf(src);
  if (d) return d;
  const r = await fetch(src, { headers: { 'User-Agent': UA }, signal });
  if (!r.ok) throw new TierError('image', 'source image HTTP ' + r.status);
  return { buf: Buffer.from(await r.arrayBuffer()), mime: String(r.headers.get('content-type') || 'image/png').split(';')[0] };
}

// ---------------------------------------------------------------- Gradio (HF Spaces) client — queue/join protocol
const hfHeaders = (): Record<string, string> => (process.env.HF_TOKEN ? { Authorization: `Bearer ${process.env.HF_TOKEN}` } : {});
const fnCache = new Map<string, { at: number; map: Record<string, number> }>();
async function fnIndex(base: string, apiName: string, signal: AbortSignal): Promise<number> {
  const c = fnCache.get(base);
  if (c && Date.now() - c.at < 30 * 60_000 && apiName in c.map) return c.map[apiName];
  const r = await fetch(`${base}/config`, { headers: { 'User-Agent': UA, ...hfHeaders() }, signal });
  if (!r.ok) throw new TierError('down', 'space config HTTP ' + r.status);
  const cfg: any = await r.json();
  const map: Record<string, number> = {};
  (cfg.dependencies || []).forEach((d: any, i: number) => { if (d?.api_name) map[d.api_name] = typeof d.id === 'number' ? d.id : i; });
  fnCache.set(base, { at: Date.now(), map });
  if (!(apiName in map)) throw new TierError('down', 'endpoint missing: ' + apiName);
  return map[apiName];
}
async function gradioUpload(base: string, img: { buf: Buffer; mime: string }, signal: AbortSignal): Promise<any> {
  const fd = new FormData();
  const ext = img.mime.includes('jpeg') ? 'jpg' : img.mime.includes('webp') ? 'webp' : 'png';
  fd.append('files', new Blob([new Uint8Array(img.buf)], { type: img.mime }), 'frame.' + ext);
  const r = await fetch(`${base}/gradio_api/upload`, { method: 'POST', body: fd, headers: { 'User-Agent': UA, ...hfHeaders() }, signal });
  if (!r.ok) throw new TierError('upload', 'upload HTTP ' + r.status);
  const paths: any = await r.json();
  const p = Array.isArray(paths) ? paths[0] : null;
  if (!p) throw new TierError('upload', 'upload returned no path');
  return { path: p, orig_name: 'frame.' + ext, mime_type: img.mime, meta: { _type: 'gradio.FileData' } };
}
async function gradioCall(base: string, apiName: string, data: unknown[], signal: AbortSignal, onProgress: Progress, maxQueueSec = 45): Promise<any[]> {
  const fn = await fnIndex(base, apiName, signal);
  const session = 'lz' + Math.random().toString(36).slice(2, 12);
  const join = await fetch(`${base}/gradio_api/queue/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, ...hfHeaders() },
    body: JSON.stringify({ data, fn_index: fn, session_hash: session, event_data: null, trigger_id: null }),
    signal,
  });
  if (!join.ok) throw new TierError('down', 'queue/join HTTP ' + join.status);
  const sse = await fetch(`${base}/gradio_api/queue/data?session_hash=${session}`, { headers: { Accept: 'text/event-stream', 'User-Agent': UA, ...hfHeaders() }, signal });
  if (!sse.ok || !sse.body) throw new TierError('down', 'queue/data HTTP ' + sse.status);
  const reader = sse.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        let m: any;
        try { m = JSON.parse(line.slice(5)); } catch { continue; }
        if (m.msg === 'estimation') {
          const eta = Number(m.rank_eta) || 0;
          onProgress({ stage: 'queue', rank: m.rank, eta });
          if (eta > maxQueueSec) throw new TierError('queue', `queue too long (${Math.round(eta)}s)`);
        } else if (m.msg === 'process_starts') {
          onProgress({ stage: 'render', eta: Number(m.eta) || undefined });
        } else if (m.msg === 'progress') {
          const pd = m.progress_data?.[0];
          if (pd && pd.length) onProgress({ stage: 'render', pct: Math.max(0, Math.min(1, pd.index / pd.length)) });
        } else if (m.msg === 'process_completed') {
          if (!m.success || m.output?.error) {
            const e = String(m.output?.error || 'failed');
            throw new TierError(/quota|exceeded/i.test(e) ? 'quota' : 'failed', e.slice(0, 200));
          }
          return m.output?.data || [];
        } else if (m.msg === 'unexpected_error') {
          throw new TierError('failed', String(m.message || 'unexpected error').slice(0, 200));
        }
      }
    }
  } finally {
    try { reader.cancel(); } catch {}
  }
  throw new TierError('failed', 'stream closed without result');
}
function gradioFileUrl(base: string, item: any): string | null {
  const f = item?.video || item;
  if (!f) return null;
  if (typeof f === 'string') return /^https?:/.test(f) ? f : `${base}/gradio_api/file=${f}`;
  if (typeof f.url === 'string') return f.url;
  if (typeof f.path === 'string') return `${base}/gradio_api/file=${f.path}`;
  return null;
}

// ---------------------------------------------------------------- tiers
interface Ctx { signal: AbortSignal; onProgress: Progress; keyframe: () => Promise<{ buf: Buffer; mime: string }> }
interface Tier {
  id: string;
  needsImage?: boolean;
  timeoutMs: number;
  enabled: () => boolean;
  run: (r: NordicRequest, seed: number, ctx: Ctx) => Promise<{ buf: Buffer; width: number; height: number; seconds: number }>;
}

const LTX = 'https://lightricks-ltx-video-distilled.hf.space';
const LTX2 = 'https://lightricks-ltx-2-5.hf.space';
const WAN = 'https://r3gm-wan2-2-fp8da-aoti-preview.hf.space'; // single-replica (the multi-replica fork loses queue sessions)
const COG = 'https://zai-org-cogvideox-5b-space.hf.space';

async function runGradioVideo(base: string, api: string, data: unknown[], ctx: Ctx, maxQueueSec = 45): Promise<Buffer> {
  const out = await gradioCall(base, api, data, ctx.signal, ctx.onProgress, maxQueueSec);
  const url = gradioFileUrl(base, out[0]);
  if (!url) throw new TierError('failed', 'no video in result');
  ctx.onProgress({ stage: 'download' });
  return fetchBuf(url, hfHeaders(), ctx.signal);
}

const TIERS: Tier[] = [
  {
    id: 'google',
    timeoutMs: 130_000,
    enabled: () => googleMediaFirst(),
    async run(r, seed, ctx) {
      const source = r.image ? await imageBuf(r.image, ctx.signal) : undefined;
      ctx.onProgress({ stage: 'render' });
      const g = await generateGoogleVideo(buildPrompt(r), { seconds: Math.max(3, r.seconds), ratio: r.ratio, quality: r.quality, source, signal: ctx.signal, previousInteractionId: r.continueFrom || undefined });
      const portrait = r.ratio === '9:16' || r.ratio === '3:4';
      return { buf: g.buf, width: portrait ? 720 : 1280, height: portrait ? 1280 : 720, seconds: g.seconds, interactionId: g.interactionId };
    },
  },
  {
    id: 'ltx',
    timeoutMs: 90_000,
    enabled: () => true,
    async run(r, seed, ctx) {
      const { width, height } = dimsFor(r.ratio, r.quality, 1024);
      const seconds = Math.min(5, r.seconds);
      let fileData: any = null;
      if (r.image) fileData = await gradioUpload(LTX, await imageBuf(r.image, ctx.signal), ctx.signal);
      const mode = fileData ? 'image-to-video' : 'text-to-video';
      const api = fileData ? 'image_to_video' : 'text_to_video';
      const buf = await runGradioVideo(LTX, api, [buildPrompt(r), negativeOf(r), fileData, null, height, width, mode, seconds, 9, seed, false, 1, r.quality !== 'fast'], ctx);
      return { buf, width, height, seconds };
    },
  },
  {
    id: 'ltx2',
    timeoutMs: 90_000,
    enabled: () => true,
    async run(r, seed, ctx) {
      const { width, height } = dimsFor(r.ratio, r.quality, 1536, 512, 64);
      const seconds = Math.min(5, r.seconds);
      let fileData: any = null;
      if (r.image) fileData = await gradioUpload(LTX2, await imageBuf(r.image, ctx.signal), ctx.signal);
      const buf = await runGradioVideo(LTX2, 'run', [buildPrompt(r), fileData, height, width, seconds, seed, 'conv', false, false, false], ctx);
      return { buf, width, height, seconds };
    },
  },
  {
    id: 'zhipu',
    timeoutMs: 90_000,
    enabled: () => !!process.env.ZHIPU_API_KEY,
    async run(r, seed, ctx) {
      const size = r.ratio === '9:16' ? '720x1280' : r.ratio === '1:1' ? '1024x1024' : r.ratio === '3:4' ? '960x1280' : r.ratio === '4:3' ? '1280x960' : '1280x720';
      const body: any = { model: 'cogvideox-flash', prompt: buildPrompt(r), size, fps: 30, quality: r.quality === 'high' ? 'quality' : 'speed' };
      if (r.image) body.image_url = r.image;
      const h = { Authorization: `Bearer ${process.env.ZHIPU_API_KEY}`, 'Content-Type': 'application/json', 'User-Agent': UA };
      const sub = await fetch('https://open.bigmodel.cn/api/paas/v4/videos/generations', { method: 'POST', headers: h, body: JSON.stringify(body), signal: ctx.signal });
      if (!sub.ok) throw new TierError(sub.status === 429 ? 'quota' : 'failed', 'submit HTTP ' + sub.status);
      const id = ((await sub.json()) as any)?.id;
      if (!id) throw new TierError('failed', 'no task id');
      for (;;) {
        await new Promise((res) => setTimeout(res, 2500));
        if (ctx.signal.aborted) throw new TierError('timeout', 'aborted');
        const pr = await fetch(`https://open.bigmodel.cn/api/paas/v4/async-result/${id}`, { headers: h, signal: ctx.signal });
        const pj: any = await pr.json().catch(() => ({}));
        if (pj.task_status === 'FAIL') throw new TierError('failed', 'task failed');
        const url = pj?.video_result?.[0]?.url;
        if (url) {
          ctx.onProgress({ stage: 'download' });
          const [w, hh] = size.split('x').map(Number);
          return { buf: await fetchBuf(url, {}, ctx.signal), width: w, height: hh, seconds: 5 };
        }
        ctx.onProgress({ stage: 'render' });
      }
    },
  },
  {
    id: 'wan',
    needsImage: true,
    timeoutMs: 90_000,
    enabled: () => true,
    async run(r, seed, ctx) {
      const img = r.image ? await imageBuf(r.image, ctx.signal) : await ctx.keyframe();
      const fileData = await gradioUpload(WAN, img, ctx.signal);
      const seconds = Math.max(2, Math.min(5, r.seconds));
      const buf = await runGradioVideo(WAN, 'generate_video', [fileData, null, buildPrompt(r), r.quality === 'high' ? 8 : 6, negativeOf(r), seconds, 1, 1, seed, false, 6, 'UniPCMultistep', 3.0, 16, true, true, true], ctx);
      const { width, height } = dimsFor(r.ratio, r.quality, 832);
      return { buf, width, height, seconds };
    },
  },
  {
    id: 'cog',
    timeoutMs: 90_000,
    enabled: () => true,
    async run(r, seed, ctx) {
      let fileData: any = null;
      if (r.image) fileData = await gradioUpload(COG, await imageBuf(r.image, ctx.signal), ctx.signal);
      const buf = await runGradioVideo(COG, 'generate', [buildPrompt(r), fileData, null, 0.8, seed, false, false], ctx);
      return { buf, width: 720, height: 480, seconds: 6 };
    },
  },
  {
    id: 'cosmos',
    timeoutMs: 90_000,
    enabled: () => !!process.env.NVIDIA_API_KEY,
    async run(r, seed, ctx) {
      const res = r.quality === 'high' ? '720' : '480';
      const rr = r.ratio.replace(':', '_');
      const body: any = { model_mode: r.image ? 'image2video' : 'text2video', prompt: buildPrompt(r), negative_prompt: negativeOf(r), seed, fps: 24, resolution: `${res}_${rr}`, num_frames: Math.min(res === '720' ? 197 : 297, Math.max(25, r.seconds * 24 + 1)), num_inference_steps: r.quality === 'fast' ? 20 : 35 };
      if (r.image) body.input_reference = r.image;
      const x = await fetch('https://ai.api.nvidia.com/v1/cosmos/nvidia/cosmos3-nano', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.NVIDIA_API_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
        body: JSON.stringify(body),
        signal: ctx.signal,
      });
      if (!x.ok) throw new TierError(x.status === 429 ? 'quota' : 'failed', 'HTTP ' + x.status);
      const j: any = await x.json();
      if (!j?.b64_video) throw new TierError('failed', 'no video');
      const short = Number(res);
      const [a, b] = r.ratio.split(':').map(Number);
      const width = a >= b ? Math.round((short * a) / b) : short, height = a >= b ? short : Math.round((short * b) / a);
      return { buf: Buffer.from(j.b64_video, 'base64'), width, height, seconds: r.seconds };
    },
  },
  {
    id: 'cf',
    timeoutMs: 90_000,
    enabled: () => !!(process.env.CF_AI_TOKEN && process.env.CF_AI_ACCOUNT_ID && process.env.LZ_NORDIC_ALLOW_PAID === '1'),
    async run(r, seed, ctx) {
      const input: any = { prompt: buildPrompt(r), duration: r.seconds, resolution: r.quality === 'high' ? '1080p' : '720p', aspect_ratio: r.ratio, draft: r.quality !== 'high', seed, save_audio: false, prompt_upsampling: false };
      if (r.image) input.image = r.image;
      const x = await fetch(`https://api.cloudflare.com/client/v4/accounts/${process.env.CF_AI_ACCOUNT_ID}/ai/run`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.CF_AI_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'pruna/p-video', input }),
        signal: ctx.signal,
      });
      if (!x.ok) throw new TierError(x.status === 429 ? 'quota' : 'failed', 'HTTP ' + x.status);
      const j: any = await x.json();
      const url = j?.result?.video;
      if (!url) throw new TierError('failed', 'no video url');
      ctx.onProgress({ stage: 'download' });
      const { width, height } = dimsFor(r.ratio, r.quality === 'high' ? 'high' : 'standard', 1280);
      return { buf: await fetchBuf(url, {}, ctx.signal), width, height, seconds: r.seconds };
    },
  },
];

/** Test hook: LZ_NORDIC_FORCE_FAIL=ltx,ltx2 makes those tiers fail instantly (exercises failover). */
const forcedFail = () => new Set(String(process.env.LZ_NORDIC_FORCE_FAIL || '').split(',').map((s) => s.trim()).filter(Boolean));

export async function generateNordicVideo(
  req: NordicRequest,
  opts: { signal?: AbortSignal; deadlineMs?: number; onProgress?: Progress; keyframe?: (prompt: string, w: number, h: number) => Promise<{ buf: Buffer; mime: string } | null>; log?: (s: string) => void } = {}
): Promise<NordicResult> {
  if (!String(req.prompt || '').trim() && !req.image) throw new TierError('input', 'A prompt is required');
  const t0 = Date.now();
  const seed = req.seed ?? Math.floor(Math.random() * 2_000_000_000);
  const onProgress: Progress = opts.onProgress || (() => {});
  const log = opts.log || ((s: string) => console.log('[nordic]', s));
  const forced = forcedFail();
  let keyframeP: Promise<{ buf: Buffer; mime: string }> | null = null;
  const keyframe = () => {
    if (!keyframeP) {
      onProgress({ stage: 'keyframe' });
      const { width, height } = dimsFor(req.ratio, 'standard', 1024);
      keyframeP = (async () => {
        const k = opts.keyframe ? await opts.keyframe(buildPrompt(req), width, height) : null;
        if (!k) throw new TierError('keyframe', 'keyframe unavailable');
        return k;
      })();
    }
    return keyframeP;
  };
  const errors: string[] = [];
  const overallDeadline = t0 + (opts.deadlineMs && opts.deadlineMs > 0 ? opts.deadlineMs : Number(process.env.LZ_NORDIC_DEADLINE_MS) > 0 ? Number(process.env.LZ_NORDIC_DEADLINE_MS) : 170_000);
  for (const tier of TIERS) {
    if (opts.signal?.aborted) throw new TierError('aborted', 'aborted');
    if (!tier.enabled() || !isHot(tier.id)) continue;
    const ta = Date.now();
    const remaining = overallDeadline - Date.now();
    if (remaining < 15_000) break;
    const lk = linkAbort(opts.signal, Math.min(tier.timeoutMs, remaining));
    try {
      if (forced.has(tier.id)) throw new TierError('forced', 'forced failure (test)');
      onProgress({ stage: 'start' });
      const out = await tier.run(req, seed, { signal: lk.signal, onProgress, keyframe });
      const mime = isMp4OrWebm(out.buf);
      if (!mime) throw new TierError('failed', 'result is not a video');
      stat(tier.id, true, Date.now() - ta);
      log(`${tier.id} ok in ${Date.now() - ta}ms (${out.buf.length} bytes)`);
      return { buf: out.buf, mime, width: out.width, height: out.height, seconds: out.seconds, seed, ms: Date.now() - t0, tier: tier.id, interactionId: (out as any).interactionId };
    } catch (e: any) {
      const msg = lk.signal.aborted && !opts.signal?.aborted ? 'timeout' : String(e?.message || e);
      if (opts.signal?.aborted) throw new TierError('aborted', 'aborted');
      stat(tier.id, false, Date.now() - ta, msg);
      errors.push(`${tier.id}: ${msg}`);
      log(`${tier.id} failed in ${Date.now() - ta}ms → cooldown 6 min (${msg})`);
      if (e?.code !== 'keyframe' && e?.code !== 'input') coolDown(tier.id);
      onProgress({ stage: 'switch' });
    } finally {
      lk.done();
    }
  }
  const err = new TierError('busy', 'Nordic 1.1 is busy right now');
  (err as any).details = errors;
  throw err;
}

// ---------------------------------------------------------------- routes
type GetUser = (req: express.Request) => any;
export function registerNordicRoutes(app: express.Express, deps: { getAuthUser: GetUser }) {
  app.get('/api/nordic/options', (_req, res) => res.json({ ok: true, name: NORDIC_NAME, ...NORDIC_OPTIONS }));

  app.get('/api/nordic/stats', async (req, res) => {
    const u = deps.getAuthUser(req);
    let ok = false;
    try { const { hasAdminAccess } = await import('../utils/authQuota.ts'); ok = !!(u && hasAdminAccess(u)); } catch {}
    if (!ok) return res.status(403).json({ error: 'forbidden' });
    return res.json({ ok: true, tiers: nordicStats() });
  });

  app.post('/api/nordic/generate', async (req: any, res: any) => {
    const r = normalizeRequest(req.body || {});
    if (!r.prompt.trim() && !r.image) return res.status(400).json({ error: 'Describe the video you want.' });
    try {
      const { enforceCounter } = await import('./batch1126.ts');
      if (!enforceCounter(req, res, deps.getAuthUser, 'videosDay')) return; // 429 TIER_LIMIT already sent
    } catch {}
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const send = (o: any) => { try { res.write(`data: ${JSON.stringify(o)}\n\n`); } catch {} };
    const ctl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
    const ka = setInterval(() => { try { res.write(': ka\n\n'); } catch {} }, 10_000);
    send({ type: 'stage', stage: 'start', engine: NORDIC_NAME });
    try {
      const out = await generateNordicVideo(r, {
        signal: ctl.signal,
        onProgress: (() => { let last = 0; return (p: any) => { const now = Date.now(); if (p.stage === 'render' && typeof p.pct === 'number' && now - last < 250) return; last = now; send({ type: 'stage', ...p }); }; })(),
        keyframe: async (prompt, w, h) => {
          try {
            const { generateImageChain } = await import('./mediaProviders.ts');
            const k = await generateImageChain(prompt + ', first frame of a video, sharp, detailed', w, h, { signal: ctl.signal });
            const m = /^data:([^;,]+);base64,(.*)$/s.exec(k.dataUrl || '');
            return m ? { buf: Buffer.from(m[2], 'base64'), mime: m[1] } : null;
          } catch { return null; }
        },
      });
      send({
        type: 'done',
        engine: NORDIC_NAME,
        model: NORDIC_ID,
        mimeType: out.mime,
        width: out.width,
        height: out.height,
        seconds: out.seconds,
        seed: out.seed,
        ms: out.ms,
        interactionId: out.interactionId || null,
        dataUrl: `data:${out.mime};base64,${out.buf.toString('base64')}`,
      });
    } catch (e: any) {
      if (e?.code !== 'aborted') send({ type: 'error', code: e?.code === 'busy' ? 'NORDIC_BUSY' : 'NORDIC_FAILED', error: 'Nordic 1.1 is busy right now. Please try again in a minute.' });
    } finally {
      clearInterval(ka);
      try { res.end(); } catch {}
    }
  });
}
