/**
 * BUI-41 — Fast image understanding.
 * Shrinks attached photos to ~1024px JPEG and names only models that actually accept images.
 */
import { spawn } from 'child_process';
import crypto from 'crypto';
import type { ChainProviderId } from './aiKeyChain.ts';
import { GEMINI_CHAIN_IDS } from './geminiModels.ts';

export type VisionRoute = { provider: ChainProviderId; model: string };

/** Only multimodal models — never send a photo to a text-only host (they hang or "win" without seeing it). */
export const VISION_ROUTES: VisionRoute[] = [
  { provider: 'gemini', model: 'gemini-3.1-flash-lite' },
  { provider: 'groq', model: 'qwen/qwen3.8-27b' },
  { provider: 'gemini', model: 'gemini-3.8-flash' },
  { provider: 'sambanova', model: 'Llama-4-Maverick-17B-128E-Instruct' },
  { provider: 'zai', model: 'glm-4.6v-flash' },
  { provider: 'cloudflare', model: '@cf/meta/llama-3.2-11b-vision-instruct' },
  ...GEMINI_CHAIN_IDS.map((model) => ({ provider: 'gemini' as const, model })),
  { provider: 'openrouter', model: 'nvidia/nemotron-3.5-super-vl:free' },
  { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
  { provider: 'openai', model: 'gpt-4o-mini' },
  { provider: 'anthropic', model: 'claude-3-5-haiku-latest' },
];

const MAX_PX = 1600; // vision2: overview keeps small text legible
const SKIP_BYTES = 900_000;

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
    'im.thumbnail((1600,1600))\n' +
    'out=io.BytesIO(); im.save(out,"JPEG",quality=90,optimize=True)\n' +
    'sys.stdout.buffer.write(out.getvalue())\n'
  ], buf, 900);
  if (py) return py;
  return await runStdinBin('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', 'pipe:0',
    '-vf', 'scale=1600:1600:force_original_aspect_ratio=decrease',
    '-frames:v', '1', '-q:v', '3', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
  ], buf, 900);
}

/** Downscale / recompress a data-URL photo to about 1024px JPEG. No-op when already small enough. */
export async function shrinkVisionDataUrl(dataUrl: string, maxPx = MAX_PX): Promise<string> {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) return dataUrl;
  const oriented = await orientVisionDataUrl(dataUrl, maxPx, false);
  if (oriented.method !== 'unavailable') return oriented.url;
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

function runStdinRaw(cmd: string, args: string[], input: Buffer, timeoutMs: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    const done = (buf: Buffer | null) => { if (settled) return; settled = true; clearTimeout(timer); try { child.kill('SIGKILL'); } catch {} resolve(buf); };
    const timer = setTimeout(() => done(null), timeoutMs);
    child.on('error', () => done(null));
    child.stdin.on('error', () => {});
    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.on('close', (code) => { const out = Buffer.concat(chunks); done(code === 0 && out.length ? out : null); });
    try { child.stdin.write(input); child.stdin.end(); } catch { done(null); }
  });
}

export function visionImageDims(dataUrl: string): { w: number; h: number } | null {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) return null;
  return probeJpeg(parsed.buf) || probePng(parsed.buf);
}

/**
 * vision2 detail tiles: crop a large image into overlapping tiles (12% overlap),
 * each upscaled to ~1200px wide so small text/numbers stay readable for the model.
 * Returns [] for small images or when PIL is unavailable.
 */
export async function tileVisionDataUrl(dataUrl: string, alreadyOriented = false): Promise<string[]> {
  const oriented = alreadyOriented ? { url: dataUrl } : await orientVisionDataUrl(dataUrl, 2400, false);
  const parsed = parseDataUrl(oriented.url);
  if (!parsed) return [];
  const dim = probeJpeg(parsed.buf) || probePng(parsed.buf);
  if (dim && Math.max(dim.w, dim.h) < 1400) return [];
  const script =
    'import sys,io,base64\n' +
    'try:\n from PIL import Image\nexcept Exception:\n sys.exit(2)\n' +
    'im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB")\n' +
    'W,H=im.size\n' +
    'cols=2 if W>=900 else 1; rows=3 if H>W*1.4 else 2\n' +
    'ov=0.12; out=[]\n' +
    'for r in range(rows):\n' +
    ' for c in range(cols):\n' +
    '  x0=int(c*W/cols-ov*W/cols) if c else 0; x1=int((c+1)*W/cols+ov*W/cols) if c<cols-1 else W\n' +
    '  y0=int(r*H/rows-ov*H/rows) if r else 0; y1=int((r+1)*H/rows+ov*H/rows) if r<rows-1 else H\n' +
    '  tile=im.crop((x0,y0,x1,y1))\n' +
    '  tw=1200; tile=tile.resize((tw,max(1,int(tw*tile.height/max(1,tile.width)))),Image.LANCZOS)\n' +
    '  b=io.BytesIO(); tile.save(b,"JPEG",quality=90,optimize=True)\n' +
    '  out.append(base64.b64encode(b.getvalue()).decode())\n' +
    'sys.stdout.write("\\n".join(out))\n';
  const out = await runStdinRaw('python3', ['-c', script], parsed.buf, 2500);
  if (!out) return [];
  return out.toString('ascii').split('\n').map((s) => s.trim()).filter(Boolean)
    .map((b64) => `data:image/jpeg;base64,${b64}`);
}

export type OrientedImage = { url: string; rotation: number; method: string; ocr: string; ms: number };
const orientCache = new Map<string, OrientedImage>();

const ORIENT_SCRIPT = [
  'import sys,io,base64,subprocess,json,re',
  'try:',
  ' from PIL import Image,ImageOps',
  'except Exception:',
  ' sys.exit(2)',
  'raw=sys.stdin.buffer.read()',
  'im=ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")',
  'rotation=0; method="none"; ocr=""',
  'COMMON=set("של את על לא הוא היא זה עם כי גם או אם כל יש היה אחר לפני בין תחת מעל כדי כאשר אבל רק עוד כבר מה מי איך למה".split())',
  'def tess(img,psm,lang="heb+eng"):',
  ' b=io.BytesIO(); img.convert("L").save(b,"JPEG",quality=88)',
  ' try:',
  '  r=subprocess.run(["tesseract","stdin","stdout","--psm",str(psm),"-l",lang],input=b.getvalue(),capture_output=True,timeout=6)',
  '  return r.stdout.decode("utf-8","ignore")',
  ' except Exception:',
  '  return ""',
  'def score(t):',
  ' heb=len(re.findall(r"[\\u0590-\\u05ff]",t)); lat=len(re.findall(r"[A-Za-z]",t)); dig=len(re.findall(r"[0-9]",t))',
  ' common=sum(1 for w in re.findall(r"[\\u0590-\\u05ff]{2,}",t) if w in COMMON)',
  ' return heb*2+lat+dig+common*25',
  'small=im.copy(); small.thumbnail((900,900))',
  'osd=tess(small,0,"osd")',
  'm=re.search(r"Rotate:\\s*(\\d+)",osd); c=re.search(r"Orientation confidence:\\s*([\\d.]+)",osd)',
  'if m and (not c or float(c.group(1))>=1.0):',
  ' rotation=int(m.group(1))%360; method="osd"',
  ' if rotation: im=im.rotate(-rotation,expand=True)',
  'else:',
  ' best=None',
  ' for ang in (0,90,180,270):',
  '  cand=small.rotate(-ang,expand=True) if ang else small',
  '  t=tess(cand,6); sc=score(t)',
  '  if best is None or sc>best[0]: best=(sc,ang,t)',
  ' if best and best[0]>40:',
  '  rotation=best[1]; method="ocr4"; ocr=best[2]',
  '  if rotation: im=im.rotate(-rotation,expand=True)',
  'big=im.copy(); big.thumbnail((1600,1600))',
  't="" if len(sys.argv)>2 and sys.argv[2]=="orient" else tess(big,6)',
  'if score(t)>=score(ocr): ocr=t',
  'im.thumbnail((int(sys.argv[1]),int(sys.argv[1])))',
  'out=io.BytesIO(); im.save(out,"JPEG",quality=90,optimize=True)',
  'print(json.dumps({"rotation":rotation,"method":method,"ocr":ocr[:6000],"jpeg":base64.b64encode(out.getvalue()).decode()}))',
].join('\n');

/**
 * Auto-orient a photo before any vision model sees it: EXIF transpose, then
 * tesseract OSD (single fast pass) with a 4-rotation Hebrew/English OCR-score
 * fallback. Also returns upright OCR text as ground truth for validation.
 * Cached by content hash. No-op (original URL) when PIL/tesseract unavailable.
 */
export async function orientVisionDataUrl(dataUrl: string, maxPx = 1600, withOcr = true): Promise<OrientedImage> {
  const t0 = Date.now();
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) return { url: dataUrl, rotation: 0, method: 'none', ocr: '', ms: 0 };
  const key = crypto.createHash('sha256').update(parsed.buf).digest('hex') + ':' + maxPx + ':' + (withOcr ? 'ocr' : 'fast');
  const hit = orientCache.get(key);
  if (hit) return { ...hit, ms: Date.now() - t0 };
  const out = await runStdinRaw('python3', ['-c', ORIENT_SCRIPT, String(maxPx), withOcr ? 'full' : 'orient'], parsed.buf, 8_000);
  if (!out) return { url: dataUrl, rotation: 0, method: 'unavailable', ocr: '', ms: Date.now() - t0 };
  try {
    const j = JSON.parse(out.toString('utf8'));
    const res: OrientedImage = {
      url: j.jpeg ? `data:image/jpeg;base64,${j.jpeg}` : dataUrl,
      rotation: Number(j.rotation) || 0,
      method: String(j.method || 'none'),
      ocr: String(j.ocr || '').trim(),
      ms: Date.now() - t0,
    };
    if (orientCache.size > 100) orientCache.delete(orientCache.keys().next().value as string);
    orientCache.set(key, res);
    return res;
  } catch {
    return { url: dataUrl, rotation: 0, method: 'unavailable', ocr: '', ms: Date.now() - t0 };
  }
}

/** Reject invented/repetitive vision answers when OCR ground truth exists. */
export function validateVisionAnswer(text: string, ocr: string, question = ''): { ok: boolean; reason: string; overlap: number } {
  const t = String(text || '').trim();
  if (t.length < 20) return { ok: false, reason: 'too-short', overlap: 0 };
  const words = t.split(/\s+/).filter(Boolean);
  const uniq = new Set(words.map((w) => w.toLowerCase()));
  if (words.length > 40 && uniq.size / words.length < 0.35) return { ok: false, reason: 'repetitive', overlap: 0 };
  const ocrTokens = [...new Set(String(ocr || '').match(/[\u0590-\u05FF]{2,}|[A-Za-z]{3,}|\d{2,}/g) || [])];
  if (ocrTokens.length >= 8) {
    if (/no (visible )?text|cannot (read|see)|אין טקסט|לא ניתן לקרוא|לא רואה/i.test(t)) {
      return { ok: false, reason: 'denies-text', overlap: 0 };
    }
    const hit = ocrTokens.filter((tok) => t.includes(tok)).length;
    const overlap = hit / ocrTokens.length;
    const wantsText = /read|ocr|text|analy|קרא|טקסט|נתח|מה כתוב/i.test(question) || !question;
    if (wantsText && overlap < (ocrTokens.length >= 20 ? 0.25 : 0.12)) return { ok: false, reason: 'low-ocr-overlap', overlap };
    return { ok: true, reason: '', overlap };
  }
  return { ok: true, reason: '', overlap: 0 };
}
