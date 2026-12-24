/**
 * BUI-41 — Fast image understanding.
 * Shrinks attached photos to ~1024px JPEG and names only models that actually accept images.
 */
import { spawn } from 'child_process';
import type { ChainProviderId } from './aiKeyChain.ts';
import { GEMINI_CHAIN_IDS } from './geminiModels.ts';

export type VisionRoute = { provider: ChainProviderId; model: string };

/** Only multimodal models — never send a photo to a text-only host (they hang or "win" without seeing it). */
export const VISION_ROUTES: VisionRoute[] = [
  // Fast free vision lanes (Dec 2026): Groq Qwen, SambaNova Llama-4 Maverick
  // (free tier, ~0.2s TTFT), Z.ai GLM-4.6V-Flash (printed Free, ~1 req/s),
  // Gemini Flash, Cloudflare Llama-3.2-11B-Vision (10k Neurons/day free).
  { provider: 'groq', model: 'qwen/qwen3.8-27b' },
  { provider: 'sambanova', model: 'Llama-4-Maverick-17B-128E-Instruct' },
  { provider: 'zai', model: 'glm-4.6v-flash' },
  { provider: 'gemini', model: GEMINI_CHAIN_IDS[0] },
  { provider: 'cloudflare', model: '@cf/meta/llama-3.2-11b-vision-instruct' },
  { provider: 'openrouter', model: 'nvidia/nemotron-3.5-super-vl:free' },
  { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
  ...GEMINI_CHAIN_IDS.slice(1).map((model) => ({ provider: 'gemini' as const, model })),
  { provider: 'openai', model: 'gpt-4o-mini' },
  { provider: 'anthropic', model: 'claude-3-5-haiku-latest' },
];

const MAX_PX = 1024;
const SKIP_BYTES = 350_000;

function probeJpeg(buf: Buffer): { w: number; h: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    const len = (buf[i + 2] << 8) + buf[i + 3];
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof && i + 8 < buf.length) {
      return { h: (buf[i + 5] << 8) + buf[i + 6], w: (buf[i + 7] << 8) + buf[i + 8] };
    }
    i += 2 + (len || 1);
  }
  return null;
}

function probePng(buf: Buffer): { w: number; h: number } | null {
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return null;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

function parseDataUrl(dataUrl: string): { mime: string; buf: Buffer } | null {
  const m = String(dataUrl || '').match(/^data:(image\/[\w+.-]+);base64,(.+)$/);
  if (!m) return null;
  try {
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return null;
    return { mime: m[1], buf };
  } catch {
    return null;
  }
}

function toJpegDataUrl(buf: Buffer): string {
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

function runStdinBin(cmd: string, args: string[], input: Buffer, timeoutMs: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    const done = (buf: Buffer | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill('SIGKILL'); } catch { /* PID-only; this is the child we spawned */ }
      resolve(buf);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    child.on('error', () => done(null));
    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.on('close', (code) => {
      const out = Buffer.concat(chunks);
      done(code === 0 && out.length > 32 && out[0] === 0xff && out[1] === 0xd8 ? out : null);
    });
    try {
      child.stdin.write(input);
      child.stdin.end();
    } catch {
      done(null);
    }
  });
}

async function transcodeJpeg(buf: Buffer): Promise<Buffer | null> {
  const py = await runStdinBin('python3', ['-c',
    'import sys,io\n' +
    'try:\n' +
    ' from PIL import Image\n' +
    'except Exception:\n' +
    ' sys.exit(2)\n' +
    'im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB")\n' +
    'im.thumbnail((1024,1024))\n' +
    'out=io.BytesIO(); im.save(out,"JPEG",quality=85,optimize=True)\n' +
    'sys.stdout.buffer.write(out.getvalue())\n'
  ], buf, 900);
  if (py) return py;
  return await runStdinBin('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', 'pipe:0',
    '-vf', 'scale=1024:1024:force_original_aspect_ratio=decrease',
    '-frames:v', '1', '-q:v', '4', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
  ], buf, 900);
}

/** Downscale / recompress a data-URL photo to about 1024px JPEG. No-op when already small enough. */
export async function shrinkVisionDataUrl(dataUrl: string, maxPx = MAX_PX): Promise<string> {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) return dataUrl;
  const dim = probeJpeg(parsed.buf) || probePng(parsed.buf);
  const alreadyJpeg = parsed.mime === 'image/jpeg' || parsed.mime === 'image/jpg';
  if (dim && Math.max(dim.w, dim.h) <= maxPx && alreadyJpeg && parsed.buf.length <= SKIP_BYTES) {
    return dataUrl;
  }
  const out = await transcodeJpeg(parsed.buf);
  return out ? toJpegDataUrl(out) : (alreadyJpeg ? dataUrl : dataUrl);
}

export async function shrinkVisionMessages(messages: any[]): Promise<any[]> {
  if (!Array.isArray(messages)) return messages;
  return Promise.all(messages.map(async (m) => {
    if (!Array.isArray(m?.content)) return m;
    const content = await Promise.all(m.content.map(async (p: any) => {
      const url = p?.image_url?.url || (p?.type === 'image_url' ? p?.url : '');
      if (url && /^data:image\//.test(String(url))) {
        const next = await shrinkVisionDataUrl(String(url));
        if (p.image_url) return { ...p, image_url: { ...p.image_url, url: next } };
        return { ...p, url: next };
      }
      if (p?.inlineData?.data) {
        const mime = String(p.inlineData.mimeType || 'image/jpeg');
        const next = await shrinkVisionDataUrl(`data:${mime};base64,${p.inlineData.data}`);
        const mt = next.match(/^data:(image\/[\w+.-]+);base64,(.+)$/);
        if (mt) return { ...p, inlineData: { mimeType: mt[1], data: mt[2] } };
      }
      return p;
    }));
    return { ...m, content };
  }));
}

export async function shrinkVisionImageList(urls: string[]): Promise<string[]> {
  return Promise.all((urls || []).map((u) => shrinkVisionDataUrl(String(u || ''))));
}

export function isTerminalHttpStatus(status: number): boolean {
  return status >= 400 && status < 500;
}
