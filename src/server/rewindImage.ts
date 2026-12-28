/**
 * Rewind 1.5 — Lokizenith image engine.
 * Hedged race over the fastest high-quality free generators (measured Nov 25 2026 from europe):
 *   A  NVIDIA NIM FLUX.2 klein 4B ............ ~2.0-3.5s, best quality/speed
 *   B  Cloudflare Workers AI FLUX.1 schnell .. ~1.5-1.9s (square) — hedge after 4s, or immediately if A fails/filters
 *      (non-square requests hedge with Cloudflare Lucid Origin ~4.6s)
 *   C  parallel: NVIDIA FLUX.1 schnell (~2.3-4.5s), NVIDIA FLUX.3 image klein (~6s), Cloudflare Lucid Origin
 *   D  Cloudflare FLUX.2 klein 9B (~7s), Cloudflare Phoenix 1.0 (~2.7s)
 *   Q  quality tier, hedged into the first race (only when its key is set): Pollinations FLUX
 *      (POLLINATIONS_API_KEY, gen.pollinations.ai) after ~2s, fal FLUX dev (FAL_KEY,
 *      fal-ai/flux/dev) after ~3s. A fast A win never starts them (no extra cost/latency);
 *      when A is slow/failing/filtered they start at once and can beat the schnell hedge,
 *      so slow requests get dev-grade quality instead of a downgrade. Same cooldowns as
 *      every other engine (429 -> 60s, 401/402/403 -> 15m, 404 -> 30m, 5xx -> 20s,
 *      own timeout -> 60-90s). Hedge delays: REWIND_POLLINATIONS_HEDGE_MS /
 *      REWIND_FAL_HEDGE_MS; models: REWIND_POLLINATIONS_MODEL / REWIND_FAL_MODEL.
 * Engine names are internal only; every public response says "Rewind 1.5".
 */
export const REWIND_NAME = 'Rewind 1.5';
export const REWIND_ID = 'rewind-1.5';

export interface RewindImage {
  buf: Buffer;
  mime: string;
  engine: string;
  ms: number;
}

function mimeOf(buf: Buffer): string | null {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

// ---- simple provider cooldowns (rate limits / auth / quota) ----
const coolUntil = new Map<string, number>();
// REWIND_DISABLE_ENGINES="id1,id2" skips engines (ops switch / per-model testing); REWIND_ONLY_ENGINES="id" runs only those.
const envSet = (n: string) => new Set(String(process.env[n] || '').split(',').map((x) => x.trim()).filter(Boolean));
const isHot = (id: string) => {
  if (envSet('REWIND_DISABLE_ENGINES').has(id)) return false;
  const only = envSet('REWIND_ONLY_ENGINES');
  if (only.size && !only.has(id)) return false;
  return (coolUntil.get(id) || 0) < Date.now();
};
const cool = (id: string, ms: number) => coolUntil.set(id, Date.now() + ms);
function coolForStatus(id: string, status: number) {
  if (status === 429) cool(id, 60_000);
  else if (status === 401 || status === 403 || status === 402) cool(id, 15 * 60_000);
  else if (status === 404) cool(id, 30 * 60_000);
  else if (status >= 500) cool(id, 20_000);
}

// ---- recent timing stats (admin/debug only) ----
const stats = new Map<string, { ok: number; fail: number; filtered: number; totalMs: number }>();
function stat(id: string, kind: 'ok' | 'fail' | 'filtered', ms = 0) {
  const s = stats.get(id) || { ok: 0, fail: 0, filtered: 0, totalMs: 0 };
  s[kind]++;
  if (kind === 'ok') s.totalMs += ms;
  stats.set(id, s);
}
export function rewindStats() {
  const out: Record<string, any> = {};
  for (const [k, v] of stats) out[k] = { ...v, avgMs: v.ok ? Math.round(v.totalMs / v.ok) : null, cooling: !isHot(k) };
  return out;
}

class Filtered extends Error {}

function nvKeys(): string[] {
  const ks = [process.env.NVIDIA_API_KEY, process.env.NVIDIA_API_KEY_2, process.env.NVIDIA_API_KEY_3, ...(String(process.env.NVIDIA_API_KEYS || '').split(',')), process.env.NVIDIA_IMAGE_API_KEY, process.env.NVIDIA_FAST_API_KEY]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  return [...new Set(ks)];
}
let nvRot = 0;

function linkAbort(parent: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; done: () => void } {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  parent?.addEventListener('abort', onAbort, { once: true });
  return { signal: ctl.signal, done: () => { clearTimeout(t); parent?.removeEventListener('abort', onAbort); } };
}

async function nvidia(slug: string, id: string, body: any, timeoutMs: number, parent?: AbortSignal): Promise<Buffer> {
  const keys = nvKeys();
  if (!keys.length) throw new Error('no key');
  const key = keys[nvRot++ % keys.length];
  const { signal, done } = linkAbort(parent, timeoutMs);
  try {
    const r = await fetch(`https://ai.api.nvidia.com/v1/genai/${slug}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!r.ok) {
      coolForStatus(id, r.status);
      throw new Error('HTTP ' + r.status);
    }
    const j: any = await r.json();
    const a = j?.artifacts?.[0] || (j?.image ? { base64: j.image } : j?.data?.[0]?.b64_json ? { base64: j.data[0].b64_json } : null);
    if (!a) throw new Error('no artifact');
    if (a.finishReason && a.finishReason !== 'SUCCESS') throw new Filtered(String(a.finishReason));
    if (!a.base64) throw new Error('empty');
    return Buffer.from(a.base64, 'base64');
  } catch (e: any) {
    // our own timeout (not a winner aborting us): the model is hanging / queueing -> skip it for a while
    if (signal.aborted && !parent?.aborted) cool(id, 120_000);
    throw e;
  } finally {
    done();
  }
}

function cfCreds() {
  const acc = String(process.env.CF_AI_ACCOUNT_ID || '').trim();
  const tok = String(process.env.CF_AI_TOKEN || '').trim();
  return acc && tok ? { acc, tok } : null;
}

async function cloudflare(model: string, id: string, body: Record<string, any>, multipart: boolean, timeoutMs: number, parent?: AbortSignal): Promise<Buffer> {
  const c = cfCreds();
  if (!c) throw new Error('no key');
  const { signal, done } = linkAbort(parent, timeoutMs);
  try {
    let init: RequestInit;
    if (multipart) {
      const fd = new FormData();
      for (const [k, v] of Object.entries(body)) fd.append(k, String(v));
      init = { method: 'POST', headers: { Authorization: `Bearer ${c.tok}` }, body: fd };
    } else {
      init = { method: 'POST', headers: { Authorization: `Bearer ${c.tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    }
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${c.acc}/ai/run/${model}`, { ...init, signal });
    if (!r.ok) {
      const tx = await r.text().catch(() => '');
      if (/nsfw|flagged|safety/i.test(tx)) throw new Filtered('filtered');
      coolForStatus(id, r.status);
      throw new Error('HTTP ' + r.status);
    }
    const ct = r.headers.get('content-type') || '';
    if (ct.startsWith('image/')) return Buffer.from(await r.arrayBuffer());
    const j: any = await r.json();
    const b64 = j?.result?.image;
    if (!b64) throw new Error('empty');
    return Buffer.from(b64, 'base64');
  } finally {
    done();
  }
}

// ---- quality tier Q: fal FLUX dev + Pollinations FLUX (keyed; skipped entirely without a key) ----
const envMs = (n: string, def: number) => { const v = Number(process.env[n]); return Number.isFinite(v) && v >= 0 ? v : def; };

async function falFluxDev(prompt: string, w: number, h: number, timeoutMs: number, parent?: AbortSignal): Promise<Buffer> {
  const id = 'fal-flux-dev';
  const key = String(process.env.FAL_KEY || '').trim();
  if (!key) throw new Error('no key');
  const model = String(process.env.REWIND_FAL_MODEL || 'fal-ai/flux/dev').trim().replace(/^\/+|\/+$/g, '') || 'fal-ai/flux/dev';
  const { signal, done } = linkAbort(parent, timeoutMs);
  try {
    const r = await fetch(`https://fal.run/${model}`, {
      method: 'POST',
      headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        prompt: prompt.slice(0, 3000),
        image_size: { width: w, height: h },
        num_inference_steps: 28,
        guidance_scale: 3.5,
        num_images: 1,
        output_format: 'jpeg',
        enable_safety_checker: true,
      }),
      signal,
    });
    if (!r.ok) {
      const tx = await r.text().catch(() => '');
      if (/nsfw|safety|flagged|content.?polic/i.test(tx)) throw new Filtered('filtered');
      coolForStatus(id, r.status);
      throw new Error('HTTP ' + r.status);
    }
    const j: any = await r.json().catch(() => null);
    if (Array.isArray(j?.has_nsfw_concepts) && j.has_nsfw_concepts[0]) throw new Filtered('filtered');
    const img = j?.images?.[0];
    const url = String(img?.url || '');
    if (!url) throw new Error('empty');
    if (url.startsWith('data:')) return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
    const ir = await fetch(url, { signal });
    if (!ir.ok) throw new Error('HTTP ' + ir.status + ' (image fetch)');
    return Buffer.from(await ir.arrayBuffer());
  } catch (e: any) {
    // our own timeout (not a winner aborting us): dev is queueing -> skip it for a while
    if (signal.aborted && !parent?.aborted) cool(id, 90_000);
    throw e;
  } finally {
    done();
  }
}

async function pollinations(prompt: string, w: number, h: number, timeoutMs: number, parent?: AbortSignal): Promise<Buffer> {
  const id = 'pollinations-flux';
  const key = String(process.env.POLLINATIONS_API_KEY || '').trim();
  if (!key) throw new Error('no key');
  const model = String(process.env.REWIND_POLLINATIONS_MODEL || 'flux').trim() || 'flux';
  const seed = Math.floor(Math.random() * 1_000_000_000);
  // prompt rides in the URL path, so keep it shorter than the POST engines get
  const url = `https://gen.pollinations.ai/image/${encodeURIComponent(prompt.slice(0, 1000))}?width=${w}&height=${h}&model=${encodeURIComponent(model)}&nologo=true&enhance=false&seed=${seed}`;
  const { signal, done } = linkAbort(parent, timeoutMs);
  try {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: 'image/*' }, signal });
    if (!r.ok) {
      const tx = await r.text().catch(() => '');
      if (/nsfw|flagged|safety|content.?polic/i.test(tx)) throw new Filtered('filtered');
      coolForStatus(id, r.status);
      throw new Error('HTTP ' + r.status);
    }
    const ct = r.headers.get('content-type') || '';
    if (!ct.startsWith('image/')) {
      const tx = await r.text().catch(() => '');
      if (/nsfw|flagged|safety/i.test(tx)) throw new Filtered('filtered');
      throw new Error('not an image');
    }
    return Buffer.from(await r.arrayBuffer());
  } catch (e: any) {
    if (signal.aborted && !parent?.aborted) cool(id, 60_000);
    throw e;
  } finally {
    done();
  }
}

// NVIDIA hosted models measured 6-23s on Nov 27 2026 (was 2-6s on Nov 25): per-attempt timeouts scale with REWIND_NV_TIMEOUT_SCALE (default 1.6)
const nvT = (ms: number) => Math.round(ms * (Number(process.env.REWIND_NV_TIMEOUT_SCALE) > 0 ? Number(process.env.REWIND_NV_TIMEOUT_SCALE) : 1));
const snap = (v: number, step: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v / step) * step));

type Attempt = { id: string; label: string; run: (sig?: AbortSignal) => Promise<Buffer> };

function attempts(prompt: string, w: number, h: number) {
  const square = Math.abs(w - h) < 32;
  const kw = snap(w, 16, 512, 1344), kh = snap(h, 16, 512, 1344);
  const sw = snap(w, 64, 768, 1344), sh = snap(h, 64, 768, 1344);
  const cw = snap(w, 16, 512, 1344), ch = snap(h, 16, 512, 1344);
  const nvKlein: Attempt = { id: 'nv-flux2-klein-4b', label: 'A', run: (s) => nvidia('black-forest-labs/flux.2-klein-4b', 'nv-flux2-klein-4b', { prompt, width: kw, height: kh }, nvT(9000), s) };
  const cfSchnell: Attempt = { id: 'cf-flux1-schnell', label: 'B', run: (s) => cloudflare('@cf/black-forest-labs/flux-1-schnell', 'cf-flux1-schnell', { prompt: prompt.slice(0, 2000), steps: 6 }, false, 8000, s) };
  const cfLucid: Attempt = { id: 'cf-lucid-origin', label: 'B2', run: (s) => cloudflare('@cf/leonardo/lucid-origin', 'cf-lucid-origin', { prompt: prompt.slice(0, 2000), width: cw, height: ch }, false, 9000, s) };
  const nvSchnell: Attempt = { id: 'nv-flux1-schnell', label: 'C1', run: (s) => nvidia('black-forest-labs/flux.1-schnell', 'nv-flux1-schnell', { prompt, width: sw, height: sh, steps: 6 }, nvT(9000), s) };
  const nvFlux3: Attempt = { id: 'nv-flux3-klein', label: 'C2', run: (s) => nvidia('black-forest-labs/flux-3-image-klein', 'nv-flux3-klein', { prompt, width: kw, height: kh }, nvT(11000), s).catch(async (e) => {
    // flux-3 may not accept width/height — retry bare once on 422
    if (/HTTP 422/.test(String(e?.message))) return nvidia('black-forest-labs/flux-3-image-klein', 'nv-flux3-klein', { prompt }, nvT(11000), s);
    throw e;
  }) };
  const cfKlein9: Attempt = { id: 'cf-flux2-klein-9b', label: 'D1', run: (s) => cloudflare('@cf/black-forest-labs/flux-2-klein-9b', 'cf-flux2-klein-9b', { prompt: prompt.slice(0, 2000), width: cw, height: ch }, true, 10000, s) };
  const cfPhoenix: Attempt = { id: 'cf-phoenix-1', label: 'D2', run: (s) => cloudflare('@cf/leonardo/phoenix-1.0', 'cf-phoenix-1', { prompt: prompt.slice(0, 2000), width: cw, height: ch }, false, 9000, s) };
  // Q: quality tier hedged into the first race; only listed when its key exists, so an
  // unconfigured engine can never kick the schnell hedge early by failing instantly.
  const quality: Array<{ a: Attempt; delayMs: number }> = [];
  if (String(process.env.POLLINATIONS_API_KEY || '').trim())
    quality.push({ a: { id: 'pollinations-flux', label: 'Q1', run: (s) => pollinations(prompt, snap(w, 16, 512, 1280), snap(h, 16, 512, 1280), 12000, s) }, delayMs: envMs('REWIND_POLLINATIONS_HEDGE_MS', 800) });
  if (String(process.env.FAL_KEY || '').trim())
    quality.push({ a: { id: 'fal-flux-dev', label: 'Q2', run: (s) => falFluxDev(prompt, kw, kh, 15000, s) }, delayMs: envMs('REWIND_FAL_HEDGE_MS', 1500) });
  return { first: nvKlein, hedge: square ? cfSchnell : cfLucid, quality, groupC: square ? [nvSchnell, nvFlux3, cfLucid] : [nvSchnell, nvFlux3, cfSchnell], groupD: [cfKlein9, cfPhoenix] };
}


// ---- extra NVIDIA image models (BUI-29): slower / heavier models appended as late fallbacks ----
// Override with env REWIND_NV_IMAGE_MODELS = "slug[:timeoutMs],slug[:timeoutMs],..." (order = run order, run in parallel
// as one extra tier after every existing tier failed). Set to "off" to disable. Unknown slugs get a plain {prompt,width,height} body.
const NV_EXTRA_DEFAULT = 'black-forest-labs/flux.1-dev:12000';
function nvExtraBody(slug: string, prompt: string, w: number, h: number): any {
  const dw = snap(w, 64, 768, 1344), dh = snap(h, 64, 768, 1344);
  if (/flux\.1-dev$/.test(slug)) return { prompt, width: dw, height: dh, steps: 20, cfg_scale: 3.5 };
  return { prompt, width: dw, height: dh };
}
export function nvExtraModels(): Array<{ slug: string; timeoutMs: number }> {
  const raw = String(process.env.REWIND_NV_IMAGE_MODELS ?? NV_EXTRA_DEFAULT).trim();
  if (!raw || /^(off|none|0)$/i.test(raw)) return [];
  return raw.split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = x.match(/^(.+?):(\d{3,6})$/);
    return { slug: (m ? m[1] : x).trim(), timeoutMs: m ? Number(m[2]) : 60000 };
  });
}
function nvExtraAttempts(prompt: string, w: number, h: number): Attempt[] {
  return nvExtraModels().map(({ slug, timeoutMs }, i) => {
    const id = 'nv-x-' + slug.split('/').pop();
    return { id, label: 'E' + (i + 1), run: (s) => nvidia(slug, id, nvExtraBody(slug, prompt, w, h), timeoutMs, s) };
  });
}

/** Run attempts; each may be delayed; first success wins and aborts the rest. */
async function race(list: Array<{ a: Attempt; delayMs: number }>, tried: string[], parent?: AbortSignal): Promise<RewindImage | null> {
  const live = list.filter((x) => isHot(x.a.id));
  if (!live.length) return null;
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  parent?.addEventListener('abort', onAbort, { once: true });
  let settled = false;
  let pending = live.length;
  const kick: Array<() => void> = [];
  try {
    return await new Promise<RewindImage | null>((resolve) => {
      const finishOne = () => {
        pending--;
        if (pending <= 0 && !settled) { settled = true; resolve(null); }
        // a failure starts any delayed attempt right away
        for (const k of kick.splice(0)) k();
      };
      live.forEach(({ a, delayMs }) => {
        let started = false;
        const start = () => {
          if (started || settled) return;
          started = true;
          tried.push(a.id);
          const t0 = Date.now();
          a.run(ctl.signal)
            .then((buf) => {
              const mime = mimeOf(buf);
              if (!mime || buf.length < 4000) throw new Error('bad image');
              stat(a.id, 'ok', Date.now() - t0);
              if (!settled) { settled = true; resolve({ buf, mime, engine: a.id, ms: Date.now() - t0 }); }
            })
            .catch((e) => {
              if (!settled) stat(a.id, e instanceof Filtered ? 'filtered' : 'fail');
              finishOne();
            });
        };
        if (delayMs <= 0) start();
        else {
          const timer = setTimeout(start, delayMs);
          kick.push(() => { clearTimeout(timer); start(); });
        }
      });
    });
  } finally {
    ctl.abort(); // stop losers
    parent?.removeEventListener('abort', onAbort);
  }
}

/** Fast tiers of Rewind 1.5. Returns null when every fast tier failed (caller falls back further). */
/* Rewind 1.5 quality upgrade (v3.1): realism/detail booster appended to prompts that do not ask for a specific style */
export function rewindEnhancePrompt(prompt: string): string {
  const p = String(prompt || '').trim();
  if (!p || /\b(lzraw|no enhance)\b/i.test(p)) return p.replace(/\b(lzraw|no enhance)\b/ig, '').trim();
  const stylized = /\b(cartoon|anime|manga|illustration|illustrated|logo|icon|pixel|8-?bit|sketch|drawing|line art|painting|watercolou?r|oil paint|vector|flat design|clip ?art|3d render|low ?poly|comic|chibi|sticker|emoji|minimalist|abstract)\b/i.test(p);
  const suffix = stylized
    ? 'high quality, crisp clean details, balanced composition, rich consistent colors'
    : 'photorealistic, natural lighting, realistic textures and materials, sharp focus, fine detail, accurate proportions, true-to-life colors, high dynamic range, professional photography';
  return (p.length > 2600 ? p.slice(0, 2600) : p) + ', ' + suffix;
}

export async function generateRewindFast(prompt: string, width = 1024, height = 1024, opts: { signal?: AbortSignal; tried?: string[] } = {}): Promise<RewindImage | null> {
  const p = rewindEnhancePrompt(String(prompt || '').trim().slice(0, 3000));
  if (!p) throw new Error('Prompt is required');
  const t0 = Date.now();
  const tried = opts.tried || [];
  const at = attempts(p, Number(width) || 1024, Number(height) || 1024);
  const done = (r: RewindImage | null) => (r ? { ...r, ms: Date.now() - t0 } : null);
  // first race: A now, quality tier hedged in at 2-3s, schnell/Lucid hedge at 4s;
  // any failure/filter starts the delayed attempts immediately (see race()).
  const deadline = t0 + (Number(process.env.REWIND_FAST_DEADLINE_MS) > 0 ? Number(process.env.REWIND_FAST_DEADLINE_MS) : 14_000);
  let r = await race([{ a: at.first, delayMs: 0 }, ...at.quality, { a: at.hedge, delayMs: 1200 }], tried, opts.signal);
  if (r || Date.now() > deadline) return done(r);
  r = await race(at.groupC.map((a) => ({ a, delayMs: 0 })), tried, opts.signal);
  if (r || Date.now() > deadline) return done(r);
  r = await race(at.groupD.map((a) => ({ a, delayMs: 0 })), tried, opts.signal);
  if (r || Date.now() > deadline) return done(r);
  // BUI-29: extra NVIDIA models (FLUX.1-dev, ...) as one more parallel tier before the legacy chain
  const wantW = Number(width) || 1024, wantH = Number(height) || 1024;
  const extra = nvExtraAttempts(p, wantW, wantH);
  if (extra.length) r = await race(extra.map((a) => ({ a, delayMs: 0 })), tried, opts.signal);
  return done(r);
}
