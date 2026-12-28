/**
 * Rewind 1.5 Edit — instruction-based editing of an ATTACHED image (BUI-31).
 * The source image is always sent to the model; this path never falls back to text-to-image.
 * Chain (first that answers wins; engines that fail for quota/auth/404 cool down):
 *   1. Gemini image models (gemini-2.5-flash-image, gemini-3.1-flash-image ...) over every GEMINI_API_KEY*
 *   2. Cloudflare Workers AI FLUX.2 klein 4B -> klein 9B -> FLUX.2 dev (input_image_0, free daily allowance)
 *   3. Pollinations /v1/images/edits (only when POLLINATIONS_API_KEY is set)
 *   4. Hugging Face Spaces (FLUX.1 Kontext dev, Qwen-Image-Edit) via the Gradio API with HF_TOKEN (ZeroGPU quota)
 *   5. NVIDIA FLUX.1 Kontext dev (hosted API currently only accepts example ids; kept behind cooldown)
 *   6. Opt-in last resort (REWIND_EDIT_HORDE=1): AI Horde low-strength img2img (keeps composition, rarely applies the edit)
 * Engine names are internal only; public responses say "Rewind 1.5".
 * Ops env: REWIND_EDIT_DISABLE="id1,id2", REWIND_EDIT_ONLY="id", REWIND_EDIT_GEMINI_MODELS, REWIND_EDIT_HF_SPACES,
 *          REWIND_EDIT_POLL_MODELS, REWIND_EDIT_HORDE=1 (enable img2img last resort), REWIND_EDIT_TIMEOUT_MS (default 75000).
 */

export interface EditResult { buf: Buffer; mime: string; engine: string; ms: number; tried: string[] }

export class EditUnavailable extends Error {
  code = 'EDIT_UNAVAILABLE';
}
class Filtered extends Error {}

const envList = (n: string, def: string) => String(process.env[n] ?? def).split(',').map((s) => s.trim()).filter(Boolean);
const envSet = (n: string) => new Set(envList(n, ''));
const coolUntil = new Map<string, number>();
const cool = (id: string, ms: number) => coolUntil.set(id, Date.now() + ms);
function isHot(id: string) {
  if (envSet('REWIND_EDIT_DISABLE').has(id)) return false;
  const only = envSet('REWIND_EDIT_ONLY');
  if (only.size && !only.has(id)) return false;
  return (coolUntil.get(id) || 0) < Date.now();
}
function coolForStatus(id: string, status: number, body = '') {
  if (status === 429) cool(id, /daily|per.?day|neurons|exceeded your current quota/i.test(body) ? 30 * 60_000 : 60_000);
  else if (status === 401 || status === 403 || status === 402) cool(id, 30 * 60_000);
  else if (status === 404 || status === 410) cool(id, 6 * 3600_000);
  else if (status === 422 || status === 400) cool(id, 3 * 3600_000); // request shape rejected (e.g. example-id only)
  else if (status >= 500) cool(id, 20_000);
}

const stats = new Map<string, { ok: number; fail: number; totalMs: number; last?: string }>();
function stat(id: string, ok: boolean, ms: number, why = '') {
  const s = stats.get(id) || { ok: 0, fail: 0, totalMs: 0 };
  if (ok) { s.ok++; s.totalMs += ms; } else { s.fail++; s.last = why.slice(0, 120); }
  stats.set(id, s);
}
export function editStats() {
  const out: Record<string, any> = {};
  for (const [k, v] of stats) out[k] = { ...v, avgMs: v.ok ? Math.round(v.totalMs / v.ok) : null, cooling: !isHot(k) };
  return out;
}

function mimeOf(buf: Buffer): string | null {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

/** width/height from a JPEG / PNG / WebP header (no image library needed) */
export function imageSize(buf: Buffer): { w: number; h: number } | null {
  try {
    const m = mimeOf(buf);
    if (m === 'image/png') return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (m === 'image/jpeg') {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const mk = buf[i + 1];
        if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
    if (m === 'image/webp') {
      const fmt = buf.subarray(12, 16).toString('ascii');
      if (fmt === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      if (fmt === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (fmt === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
    }
  } catch {}
  return null;
}

/** output size: keep the source aspect ratio, max side 1024, multiples of 16 */
function outSize(src: { w: number; h: number } | null) {
  const w0 = src?.w || 1024, h0 = src?.h || 1024;
  const s = Math.min(1, 1024 / Math.max(w0, h0));
  const r16 = (v: number) => Math.max(256, Math.round((v * s) / 16) * 16);
  return { w: r16(w0), h: r16(h0) };
}

function linkAbort(parent: AbortSignal | undefined, timeoutMs: number) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  parent?.addEventListener('abort', onAbort, { once: true });
  return { signal: ctl.signal, done: () => { clearTimeout(t); parent?.removeEventListener('abort', onAbort); } };
}

async function httpFail(id: string, r: Response): Promise<never> {
  const tx = await r.text().catch(() => '');
  if (/nsfw|flagged|safety|blocked|prohibited/i.test(tx) && r.status !== 429) throw new Filtered('filtered');
  coolForStatus(id, r.status, tx);
  throw new Error('HTTP ' + r.status);
}

type Src = { buf: Buffer; mime: string; b64: string; size: { w: number; h: number } | null };
type EditAttempt = { id: string; timeoutMs: number; run: (src: Src, instr: string, signal: AbortSignal) => Promise<Buffer> };

// ---------- 1. Gemini ----------
function geminiKeys(): string[] {
  const ks = [process.env.GEMINI_API_KEY, process.env.GOOGLE_API_KEY, process.env.GEMINI_API_KEY_3, process.env.GEMINI_API_KEY_2, process.env.GEMINI_API_KEY_4, ...String(process.env.GEMINI_API_KEYS || '').split(','), process.env.GEMINI_IMAGE_API_KEY]
    .map((s) => String(s || '').trim()).filter(Boolean);
  return [...new Set(ks)];
}
function geminiAttempts(): EditAttempt[] {
  const models = envList('REWIND_EDIT_GEMINI_MODELS', process.env.LZ_GOOGLE_IMAGE_MODELS || 'gemini-3.1-flash-lite-image,gemini-3.1-flash-image,gemini-2.5-flash-image,gemini-nano-banana-3,gemini-3-pro-image');
  const out: EditAttempt[] = [];
  geminiKeys().forEach((key, ki) => {
    for (const model of models) {
      out.push({
        id: `gemini:${model}:k${ki + 1}`,
        timeoutMs: 30_000,
        run: async (src, instr, signal) => {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
            method: 'POST',
            headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ inline_data: { mime_type: src.mime, data: src.b64 } }, { text: instr }] }],
              generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
            }),
            signal,
          });
          if (!r.ok) {
            const tx = await r.text().catch(() => '');
            // a key with no quota/credits is dead for every model: cool the whole key
            if (r.status === 429 || r.status === 402 || r.status === 403) for (const m of models) coolForStatus(`gemini:${m}:k${ki + 1}`, r.status, tx);
            else coolForStatus(`gemini:${model}:k${ki + 1}`, r.status, tx);
            throw new Error('HTTP ' + r.status);
          }
          const j: any = await r.json();
          for (const c of j?.candidates || []) {
            for (const p of c?.content?.parts || []) {
              const d = p.inlineData || p.inline_data;
              if (d?.data) return Buffer.from(d.data, 'base64');
            }
            if (/SAFETY|PROHIBITED|IMAGE_SAFETY/i.test(String(c?.finishReason || ''))) throw new Filtered('filtered');
          }
          throw new Error('no image');
        },
      });
    }
  });
  return out;
}

// ---------- 2. Cloudflare FLUX.2 ----------
function cfAttempts(): EditAttempt[] {
  const acc = String(process.env.CF_AI_ACCOUNT_ID || '').trim();
  const tok = String(process.env.CF_AI_TOKEN || '').trim();
  if (!acc || !tok) return [];
  const models = envList('REWIND_EDIT_CF_MODELS', '@cf/black-forest-labs/flux-2-klein-4b,@cf/black-forest-labs/flux-2-klein-9b,@cf/black-forest-labs/flux-2-dev');
  return models.map((model) => ({
    id: 'cf:' + model.split('/').pop(),
    timeoutMs: /dev/.test(model) ? 40_000 : 25_000,
    run: async (src, instr, signal) => {
      const { w, h } = outSize(src.size);
      const fd = new FormData();
      fd.append('prompt', instr);
      fd.append('input_image_0', new Blob([new Uint8Array(src.buf)], { type: src.mime }), 'input.' + (src.mime.split('/')[1] || 'jpg'));
      fd.append('width', String(w));
      fd.append('height', String(h));
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/ai/run/${model}`, { method: 'POST', headers: { Authorization: `Bearer ${tok}` }, body: fd, signal });
      if (!r.ok) {
        const tx = await r.text().catch(() => '');
        if (/nsfw|flagged/i.test(tx)) throw new Filtered('filtered');
        // the free daily allowance is shared by every CF model
        if (/daily free allocation|neurons/i.test(tx)) for (const m of models) cool('cf:' + m.split('/').pop(), 30 * 60_000);
        else coolForStatus('cf:' + model.split('/').pop(), r.status, tx);
        throw new Error('HTTP ' + r.status);
      }
      const ct = r.headers.get('content-type') || '';
      if (ct.startsWith('image/')) return Buffer.from(await r.arrayBuffer());
      const j: any = await r.json();
      if (!j?.result?.image) throw new Error('empty');
      return Buffer.from(j.result.image, 'base64');
    },
  }));
}

// ---------- 3. Pollinations ----------
function pollAttempts(): EditAttempt[] {
  const key = String(process.env.POLLINATIONS_API_KEY || '').trim();
  if (!key) return [];
  return envList('REWIND_EDIT_POLL_MODELS', 'microsoft/mai-image-2.7-flash,black-forest-labs/flux.2-flex,microsoft/mai-image-2.7').map((model) => ({
    id: 'poll:' + model.split('/').pop(),
    timeoutMs: 60_000,
    run: async (src, instr, signal) => {
      const r = await fetch('https://gen.pollinations.ai/v1/images/edits', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt: instr, image: [{ image_url: `data:${src.mime};base64,${src.b64}` }], response_format: 'b64_json' }),
        signal,
      });
      if (!r.ok) await httpFail('poll:' + model.split('/').pop(), r);
      const j: any = await r.json();
      const b = j?.data?.[0]?.b64_json;
      if (!b) throw new Error('empty');
      return Buffer.from(b, 'base64');
    },
  }));
}

// ---------- 4. Hugging Face Spaces (Gradio API) ----------
function hfAttempts(): EditAttempt[] {
  const tok = String(process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || '').trim();
  // space host | api name | kind
  const spaces = envList('REWIND_EDIT_HF_SPACES', 'black-forest-labs-flux-1-kontext-dev|infer|kontext,multimodalart-qwen-image-edit-fast|infer|qwen');
  return spaces.map((spec) => {
    const [host, api, kind] = spec.split('|');
    const id = 'hf:' + (kind || host);
    return {
      id,
      timeoutMs: 70_000,
      run: async (src, instr, signal) => {
        const base = `https://${host}.hf.space/gradio_api`;
        const auth: Record<string, string> = tok ? { Authorization: `Bearer ${tok}` } : {};
        const fd = new FormData();
        fd.append('files', new Blob([new Uint8Array(src.buf)], { type: src.mime }), 'input.' + (src.mime.split('/')[1] || 'jpg'));
        const up = await fetch(`${base}/upload`, { method: 'POST', headers: auth, body: fd, signal });
        if (!up.ok) await httpFail(id, up);
        const path = ((await up.json()) as any)?.[0];
        if (!path) throw new Error('upload failed');
        const file = { path, meta: { _type: 'gradio.FileData' } };
        const data = kind === 'qwen' ? [file, instr, 0, true, 1.0, 8, false] : [file, instr, 0, true, 2.5, 24];
        const call = await fetch(`${base}/call/${api || 'infer'}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ data }), signal });
        if (!call.ok) await httpFail(id, call);
        const ev = ((await call.json()) as any)?.event_id;
        if (!ev) throw new Error('no event');
        const sse = await fetch(`${base}/call/${api || 'infer'}/${ev}`, { headers: auth, signal });
        const text = await sse.text();
        const m = text.match(/event:\s*complete\s*\ndata:\s*(.+)/);
        if (!m) {
          if (/ZeroGPU|quota|runs limit/i.test(text)) cool(id, 30 * 60_000);
          else cool(id, 60_000);
          throw new Error('space error: ' + text.replace(/\s+/g, ' ').slice(-140));
        }
        const out = JSON.parse(m[1])?.[0];
        const url = out?.url || (out?.path ? `${base}/file=${out.path}` : '');
        if (!url) throw new Error('no output');
        const img = await fetch(url, { headers: auth, signal });
        if (!img.ok) throw new Error('fetch output ' + img.status);
        return Buffer.from(await img.arrayBuffer());
      },
    };
  });
}

// ---------- 5. NVIDIA Kontext ----------
function nvAttempts(): EditAttempt[] {
  const keys = [process.env.NVIDIA_API_KEY, process.env.NVIDIA_IMAGE_API_KEY, process.env.NVIDIA_FAST_API_KEY].map((s) => String(s || '').trim()).filter(Boolean);
  if (!keys.length) return [];
  return [{
    id: 'nv:kontext',
    timeoutMs: 60_000,
    run: async (src, instr, signal) => {
      const r = await fetch('https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-kontext-dev', {
        method: 'POST',
        headers: { Authorization: `Bearer ${keys[0]}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: instr, image: `data:${src.mime};base64,${src.b64}`, aspect_ratio: 'match_input_image', steps: 28, cfg_scale: 3.5 }),
        signal,
      });
      if (!r.ok) await httpFail('nv:kontext', r);
      const j: any = await r.json();
      const a = j?.artifacts?.[0];
      if (a?.finishReason && a.finishReason !== 'SUCCESS') throw new Filtered('filtered');
      if (!a?.base64) throw new Error('empty');
      return Buffer.from(a.base64, 'base64');
    },
  }];
}

// ---------- 6. AI Horde img2img (last resort) ----------
function hordeAttempts(): EditAttempt[] {
  // opt-in: measured Nov 27 2026 it keeps the layout but usually does NOT apply the edit and alters the face
  if (process.env.REWIND_EDIT_HORDE !== '1') return [];
  const key = String(process.env.AI_HORDE_API_KEY || '0000000000').trim();
  return [{
    id: 'horde:img2img',
    timeoutMs: 120_000,
    run: async (src, instr, signal) => {
      const { w, h } = outSize(src.size);
      const sc = Math.min(1, 768 / Math.max(w, h));
      const r64 = (v: number) => Math.max(256, Math.round((v * sc) / 64) * 64);
      const r = await fetch('https://aihorde.net/api/v2/generate/async', {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json', 'Client-Agent': 'lokizenith:1.0:support@lokizenith.com' },
        body: JSON.stringify({
          prompt: `${instr} ### blurry, distorted, deformed, different person`,
          params: { denoising_strength: 0.5, width: r64(w), height: r64(h), steps: 25, cfg_scale: 7, sampler_name: 'k_euler_a', n: 1 },
          source_image: src.b64,
          source_processing: 'img2img',
          models: ['ICBINP - I Can\'t Believe It\'s Not Photography', 'AbsoluteReality', 'Deliberate', 'stable_diffusion'],
          r2: true,
          nsfw: false,
          censor_nsfw: true,
        }),
        signal,
      });
      if (!r.ok) await httpFail('horde:img2img', r);
      const { id } = (await r.json()) as any;
      if (!id) throw new Error('no job');
      while (!signal.aborted) {
        await new Promise((res) => setTimeout(res, 2500));
        const c: any = await (await fetch(`https://aihorde.net/api/v2/generate/check/${id}`, { signal })).json();
        if (c?.faulted || c?.is_possible === false) throw new Error('horde faulted');
        if (c?.done) break;
      }
      const s: any = await (await fetch(`https://aihorde.net/api/v2/generate/status/${id}`, { signal })).json();
      const g = s?.generations?.[0];
      if (!g?.img || g.censored) throw new Filtered('filtered');
      if (/^https?:/.test(g.img)) return Buffer.from(await (await fetch(g.img, { signal })).arrayBuffer());
      return Buffer.from(g.img, 'base64');
    },
  }];
}

/** Build the instruction the models get: the requested change + "keep everything else". */
export function buildEditInstruction(instruction: string): string {
  const i = String(instruction || '').trim().replace(/\s+/g, ' ').slice(0, 1200);
  return `Edit this photo: ${i}. Change only what is asked. Keep everything else exactly the same: the same person, face, identity, hair, pose, expression, framing, composition, background, lighting and image style.`;
}

export function parseDataUrl(s: string): { buf: Buffer; mime: string } | null {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(s || '').trim());
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  const mime = mimeOf(buf);
  return mime ? { buf, mime } : null;
}

/**
 * Edit `image` following `instruction` (English preferred; Hebrew works on the Gemini tier).
 * Throws EditUnavailable when every edit engine failed — callers must show an error, never generate a fresh image.
 */
export async function editImageChain(image: Buffer, instruction: string, opts: { signal?: AbortSignal; rawInstruction?: string } = {}): Promise<EditResult> {
  const mime = mimeOf(image);
  if (!mime) throw new Error('Unsupported image format');
  if (!String(instruction || '').trim()) throw new Error('Edit instruction is required');
  const src: Src = { buf: image, mime, b64: image.toString('base64'), size: imageSize(image) };
  const instr = buildEditInstruction(instruction);
  const t0 = Date.now();
  const budget = Number(process.env.REWIND_EDIT_TIMEOUT_MS) > 0 ? Number(process.env.REWIND_EDIT_TIMEOUT_MS) : 75_000;
  const tried: string[] = [];
  const chain: EditAttempt[] = [...geminiAttempts(), ...cfAttempts(), ...pollAttempts(), ...hfAttempts(), ...nvAttempts(), ...hordeAttempts()];
  for (const a of chain) {
    if (opts.signal?.aborted) break;
    if (!isHot(a.id)) continue;
    const left = budget - (Date.now() - t0);
    if (left < 4000) break;
    tried.push(a.id);
    const ta = Date.now();
    const { signal, done } = linkAbort(opts.signal, Math.min(a.timeoutMs, left));
    try {
      const buf = await a.run(src, instr, signal);
      const om = mimeOf(buf);
      if (!om) throw new Error('not an image');
      stat(a.id, true, Date.now() - ta);
      console.log(`[rewind-edit] ok ${a.id} ${Date.now() - ta}ms (total ${Date.now() - t0}ms, tried ${tried.join(',')})`);
      return { buf, mime: om, engine: a.id, ms: Date.now() - t0, tried };
    } catch (e: any) {
      if (signal.aborted && !opts.signal?.aborted) cool(a.id, 120_000);
      stat(a.id, false, Date.now() - ta, String(e?.message || e));
      console.warn(`[rewind-edit] fail ${a.id} ${Date.now() - ta}ms: ${String(e?.message || e).slice(0, 120)}`);
      if (e instanceof Filtered) continue;
    } finally {
      done();
    }
  }
  throw new EditUnavailable('Image editing is busy right now. Your photo was not changed — please try again in a few minutes.');
}
