import { GoogleGenAI } from '@google/genai';
import { chainCooldowns, getHotProviderSlots } from './aiKeyChain.ts';
import { generateRewindFast, REWIND_NAME, REWIND_ID } from './rewindImage.ts';
import { effectiveHfToken } from './adminProviderKeys.ts';
import { generateGoogleImage, googleMediaFirst, googleMediaConfigured } from './googleMedia.ts';
import { generateNordicVideo, normalizeRequest } from './nordicVideo.ts';

export interface ImageGenResult {
  dataUrl: string;
  provider: string;
  model: string;
  chainTried?: string[];
  /** internal engine id (never shown to users) */
  engine?: string;
  ms?: number;
}

export interface VideoGenResult {
  dataUrl: string;
  keyframeUrl?: string;
  mimeType: string;
  provider: string;
  model: string;
  duration: number;
  ratio: string;
  width: number;
  height: number;
  isNeuralVideo: boolean;
  keyframes?: string[];
  chainTried?: string[];
}

export interface ProviderInfo {
  id: string;
  name: string;
  model: string;
  kind: 'neural-video' | 'image';
  configured: boolean;
  freeTier: boolean;
}

function detectImageMime(buf: Buffer): string | null {
  if (!buf || buf.length < 12) return null;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  // WebP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  // GIF
  if (buf.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  return null;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 20000): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callGradioImageSpace(
  baseUrl: string,
  endpoint: string,
  dataPayload: any[],
  timeoutMs = 26000
): Promise<Buffer | null> {
  try {
    const startRes = await fetchWithTimeout(
      `${baseUrl}/gradio_api/call/${endpoint}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'LokizenithAI/2.9' },
        body: JSON.stringify({ data: dataPayload }),
      },
      12000
    );
    if (!startRes.ok) return null;
    const startJson: any = await startRes.json();
    const eventId = startJson?.event_id;
    if (!eventId) return null;

    const sseRes = await fetchWithTimeout(
      `${baseUrl}/gradio_api/call/${endpoint}/${eventId}`,
      { headers: { Accept: 'text/event-stream', 'User-Agent': 'LokizenithAI/2.9' } },
      timeoutMs
    );
    if (!sseRes.ok) return null;
    const rawText = await sseRes.text();
    const dataLines = rawText
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim());

    let imgUrl = '';
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try {
        const parsed = JSON.parse(dataLines[i]);
        const findImgUrl = (obj: any): string => {
          if (!obj) return '';
          if (typeof obj === 'string') {
            if (/^https?:\/\/.+\.(webp|png|jpg|jpeg)/i.test(obj) || obj.includes('/gradio_api/file=')) return obj;
            return '';
          }
          if (Array.isArray(obj)) {
            for (const item of obj) {
              const found = findImgUrl(item);
              if (found) return found;
            }
          } else if (typeof obj === 'object') {
            if (typeof obj.url === 'string' && obj.url.startsWith('http')) return obj.url;
            if (typeof obj.path === 'string' && /\.(webp|png|jpg|jpeg)$/i.test(obj.path)) {
              return `${baseUrl}/gradio_api/file=${obj.path}`;
            }
            for (const v of Object.values(obj)) {
              const found = findImgUrl(v);
              if (found) return found;
            }
          }
          return '';
        };
        imgUrl = findImgUrl(parsed);
        if (imgUrl) break;
      } catch (_e) {}
    }

    if (!imgUrl) return null;
    const imgRes = await fetchWithTimeout(imgUrl, { headers: { 'User-Agent': 'LokizenithAI/2.9' } }, 15000);
    if (!imgRes.ok) return null;
    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (buf.length < 2500 || !detectImageMime(buf)) return null;
    return buf;
  } catch (_e) {
    return null;
  }
}

/**
 * Multi-Provider Image Generation Chain (12-tier fallback for maximum reliability)
 * Configured Key Tiers:
 *   1. Gemini Native Image (`gemini-3.1-flash-lite-image` -> `imagen-3.0-generate-002`)
 *   2. Fal.ai FLUX Schnell (`FAL_KEY`)
 *   3. Pollinations Authenticated (`POLLINATIONS_API_KEY`)
 *   4. HuggingFace Inference Router (`HF_TOKEN`)
 *   5. Together.ai FLUX (`TOGETHER_API_KEY`)
 * Free Live Zero-Key Tiers (Verified Active):
 *   6. Black Forest Labs FLUX.1-Schnell (HuggingFace ZeroGPU Space)
 *   7. Stability AI Stable Diffusion 3.5 Large Turbo (HuggingFace ZeroGPU Space)
 *   8. Z-Image-Turbo (HuggingFace ZeroGPU Space)
 *   9. Evalstate FLUX.1-Schnell Mirror (HuggingFace ZeroGPU Space)
 *  10. AI Horde / Stable Horde Distributed GPU Cluster
 *  11. Pollinations Free Opportunistic (`turbo` -> `flux` -> `sana`)
 *  12. Airforce & Kepler OVH SDXL Opportunistic
 */
// Rewind 1.5 repeat cache: identical prompt+size within 15 minutes returns instantly.
// Exact-match only (variations carry a different prompt), capped, env-disableable.
const rewindCache = new Map<string, { at: number; result: ImageGenResult }>();
function rewindCacheKey(prompt: string, width: number, height: number) {
  return `${width}x${height}:${String(prompt || '').trim().toLowerCase().replace(/\s+/g, ' ')}`;
}
function rewindCacheGet(key: string): ImageGenResult | null {
  if (process.env.REWIND_CACHE === '0') return null;
  const hit = rewindCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > 15 * 60_000) { rewindCache.delete(key); return null; }
  return { ...hit.result, ms: 0, engine: (hit.result.engine || 'rewind') + ':cache' };
}
function rewindCachePut(key: string, result: ImageGenResult) {
  if (process.env.REWIND_CACHE === '0' || !result.dataUrl) return;
  rewindCache.set(key, { at: Date.now(), result });
  while (rewindCache.size > 24) rewindCache.delete(rewindCache.keys().next().value as string);
}

/** Rewind 1.5 public image chain: Google (Tier 2) inside Rewind, hedged against the
 *  fast free tiers, then the legacy fallbacks. Public names only. */
export async function generateImageChain(
  prompt: string,
  width = 1024,
  height = 1024,
  opts: { signal?: AbortSignal } = {}
): Promise<ImageGenResult> {
  const t0 = Date.now();
  const tried: string[] = [];
  const cacheKey = rewindCacheKey(prompt, width, height);
  const cached = rewindCacheGet(cacheKey);
  if (cached) return cached;
  const finish = (r: ImageGenResult) => { rewindCachePut(cacheKey, r); return r; };

  if (googleMediaFirst()) {
    // Speed pass: Google starts now; the Rewind fast tiers hedge in after
    // REWIND_GOOGLE_HEDGE_MS (default 3s) or at once if Google fails. If a fast
    // tier wins first, Google gets a short grace window (default 2.5s) so its
    // quality still wins when it is close; otherwise the fast image is returned
    // and Google is aborted. Worst case is bounded by the fast tiers, not by a
    // sequential Google-then-Rewind wait.
    const hedgeMs = Number(process.env.REWIND_GOOGLE_HEDGE_MS) >= 0 ? Number(process.env.REWIND_GOOGLE_HEDGE_MS) : 0;
    const graceMs = Number(process.env.REWIND_GOOGLE_GRACE_MS) >= 0 ? Number(process.env.REWIND_GOOGLE_GRACE_MS) : 0;
    const gCtl = new AbortController();
    const fCtl = new AbortController();
    const onAbort = () => { gCtl.abort(); fCtl.abort(); };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    let googleErr: any = null;
    const googleP = generateGoogleImage(prompt, width, height, { signal: gCtl.signal })
      .then((g) => ({ kind: 'google' as const, g }))
      .catch((e: any) => { googleErr = e; return { kind: 'google-fail' as const, e }; });
    let fastP: Promise<any> | null = null;
    const startFast = () => {
      if (!fastP) fastP = generateRewindFast(prompt, width, height, { signal: fCtl.signal, tried })
        .then((fast) => ({ kind: 'fast' as const, fast }))
        .catch((e: any) => ({ kind: 'fast-fail' as const, e }));
      return fastP;
    };
    let hedgeTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const first = await Promise.race([googleP, new Promise<any>((res) => { hedgeTimer = setTimeout(() => res(startFast()), hedgeMs); }).then((p) => p)]);
      if (first.kind === 'google') {
        clearTimeout(hedgeTimer); fCtl.abort();
        tried.push(...first.g.tried);
        try { console.log(`[rewind] google ${first.g.model} ${Date.now() - t0}ms`); } catch {}
        return finish({ dataUrl: `data:${first.g.mime};base64,${first.g.buf.toString('base64')}`, provider: REWIND_NAME, model: REWIND_ID, engine: 'google:' + first.g.model, ms: Date.now() - t0, chainTried: tried });
      }
      if (first.kind === 'fast' && first.fast) {
        const grace = await Promise.race([googleP, new Promise<any>((res) => setTimeout(() => res(null), graceMs))]);
        if (grace?.kind === 'google') {
          fCtl.abort();
          tried.push(...grace.g.tried);
          return finish({ dataUrl: `data:${grace.g.mime};base64,${grace.g.buf.toString('base64')}`, provider: REWIND_NAME, model: REWIND_ID, engine: 'google:' + grace.g.model, ms: Date.now() - t0, chainTried: tried });
        }
        gCtl.abort();
        try { console.log(`[rewind] ${first.fast.engine} ${Date.now() - t0}ms (google hedged out)`); } catch {}
        return finish({ dataUrl: `data:${first.fast.mime};base64,${first.fast.buf.toString('base64')}`, provider: REWIND_NAME, model: REWIND_ID, engine: first.fast.engine, ms: Date.now() - t0, chainTried: tried });
      }
      // Google failed or fast tiers empty: wait for whichever is still running.
      const rest = await Promise.allSettled([googleP, startFast()]);
      for (const r of rest) {
        if (r.status !== 'fulfilled') continue;
        const v: any = r.value;
        if (v.kind === 'google') {
          tried.push(...v.g.tried);
          return finish({ dataUrl: `data:${v.g.mime};base64,${v.g.buf.toString('base64')}`, provider: REWIND_NAME, model: REWIND_ID, engine: 'google:' + v.g.model, ms: Date.now() - t0, chainTried: tried });
        }
        if (v.kind === 'fast' && v.fast)
          return finish({ dataUrl: `data:${v.fast.mime};base64,${v.fast.buf.toString('base64')}`, provider: REWIND_NAME, model: REWIND_ID, engine: v.fast.engine, ms: Date.now() - t0, chainTried: tried });
      }
      if (opts.signal?.aborted) throw new Error('aborted');
      tried.push('google:failed:' + String(googleErr?.code || 'error'));
      try { console.log('[rewind] google+fast failed, legacy fallback:', String(googleErr?.message || googleErr || '')); } catch {}
    } finally {
      clearTimeout(hedgeTimer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  } else {
    try {
      const fast = await generateRewindFast(prompt, width, height, { signal: opts.signal, tried });
      if (fast) {
        try { console.log(`[rewind] ${fast.engine} ${fast.ms}ms tried=${tried.join(',')}`); } catch {}
        return finish({ dataUrl: `data:${fast.mime};base64,${fast.buf.toString('base64')}`, provider: REWIND_NAME, model: REWIND_ID, engine: fast.engine, ms: fast.ms, chainTried: tried });
      }
    } catch (e: any) {
      if (/Prompt is required/.test(String(e?.message))) throw e;
    }
  }
  if (opts.signal?.aborted) throw new Error('aborted');
  if (Date.now() - t0 > 18_000) throw new Error('Rewind 1.5 is busy right now. Please try again in a few seconds.');
  const legacy = await Promise.race([
    legacyImageChain(prompt, width, height),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Rewind 1.5 is busy right now. Please try again in a few seconds.')), Math.max(1000, 26_000 - (Date.now() - t0)))),
  ]);
  try { console.log(`[rewind] legacy ${legacy.model} ${Date.now() - t0}ms`); } catch {}
  return finish({ dataUrl: legacy.dataUrl, provider: REWIND_NAME, model: REWIND_ID, engine: 'legacy:' + legacy.model, ms: Date.now() - t0, chainTried: [...tried, ...(legacy.chainTried || [])] });
}

async function legacyImageChain(
  prompt: string,
  width = 1024,
  height = 1024
): Promise<ImageGenResult> {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('Prompt is required');

  const w = Math.min(1280, Math.max(512, Math.round(Number(width) || 1024)));
  const h = Math.min(1280, Math.max(512, Math.round(Number(height) || 1024)));
  const seed = Math.floor(Math.random() * 1_000_000_000);
  const chainTried: string[] = [];

  // 1. Gemini Image Generation (rotates GEMINI_API_KEY / GEMINI_API_KEY_2..10 / GEMINI_API_KEYS pool)
  const geminiSlots = getHotProviderSlots('gemini');
  for (const slot of geminiSlots) {
    const ai = new GoogleGenAI({
      apiKey: slot.apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    chainTried.push('gemini-3.1-flash-lite-image');
    try {
      const res = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: cleanPrompt,
        config: {
          responseModalities: ['IMAGE'],
        },
      });
      const parts = res.candidates?.[0]?.content?.parts || [];
      for (const p of parts) {
        if (p.inlineData?.data) {
          const mime = p.inlineData.mimeType || 'image/png';
          return {
            dataUrl: `data:${mime};base64,${p.inlineData.data}`,
            provider: 'Gemini Flash Image',
            model: 'gemini-3.1-flash-lite-image',
            chainTried,
          };
        }
      }
    } catch (_e) {}

    chainTried.push('imagen-3.0-generate-002');
    try {
      const res = await ai.models.generateImages({
        model: 'imagen-3.0-generate-002',
        prompt: cleanPrompt,
        config: { numberOfImages: 1, aspectRatio: w > h ? '16:9' : h > w ? '9:16' : '1:1', outputMimeType: 'image/jpeg' },
      });
      const b64 = res.generatedImages?.[0]?.image?.imageBytes;
      if (b64) {
        return {
          dataUrl: `data:image/jpeg;base64,${b64}`,
          provider: 'Google Imagen 3',
          model: 'imagen-3.0-generate-002',
          chainTried,
        };
      }
    } catch (_e) {
      chainCooldowns.coolForHttpStatus(slot.slotId, 429);
    }
  }

  // 2. Fal.ai FLUX Schnell (if FAL_KEY configured)
  if (process.env.FAL_KEY) {
    chainTried.push('fal-flux-schnell');
    try {
      const r = await fetchWithTimeout(
        'https://fal.run/fal-ai/flux/schnell',
        {
          method: 'POST',
          headers: {
            Authorization: `Key ${process.env.FAL_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            prompt: cleanPrompt,
            image_size: { width: w, height: h },
            num_images: 1,
          }),
        },
        22000
      );
      if (r.ok) {
        const j: any = await r.json();
        const imgUrl = j?.images?.[0]?.url;
        if (imgUrl) {
          const ir = await fetchWithTimeout(imgUrl, {}, 15000);
          const buf = Buffer.from(await ir.arrayBuffer());
          const mime = detectImageMime(buf);
          if (mime) {
            return {
              dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
              provider: 'Fal.ai FLUX',
              model: 'fal-ai/flux/schnell',
              chainTried,
            };
          }
        }
      }
    } catch (_e) {}
  }

  // 2b. Cloudflare Workers AI FLUX (free daily Neurons quota; needs CF token + account id)
  const cfToken = process.env.CF_AI_TOKEN || process.env.CLOUDFLARE_API_TOKEN;
  const cfAccount = process.env.CF_AI_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID;
  if (cfToken && cfAccount) {
    for (const cfModel of ['@cf/black-forest-labs/flux-1-schnell', '@cf/black-forest-labs/flux-2-klein-4b']) {
      chainTried.push('cloudflare:' + cfModel);
      try {
        const r = await fetchWithTimeout(
          `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/${cfModel}`,
          { method: 'POST', headers: { Authorization: `Bearer ${cfToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt: cleanPrompt, width: w, height: h, steps: 6 }) },
          30000
        );
        if (r.ok) {
          const ct = r.headers.get('content-type') || '';
          if (ct.startsWith('image/')) {
            const buf = Buffer.from(await r.arrayBuffer());
            const mime = detectImageMime(buf);
            if (mime && buf.length > 2500) return { dataUrl: `data:${mime};base64,${buf.toString('base64')}`, provider: 'Cloudflare Workers AI', model: cfModel, chainTried };
          } else {
            const j: any = await r.json().catch(() => null);
            const b64 = j?.result?.image;
            if (b64) return { dataUrl: `data:image/png;base64,${b64}`, provider: 'Cloudflare Workers AI', model: cfModel, chainTried };
          }
        }
      } catch (_e) {}
    }
  }

  // 3. Authenticated Pollinations (when POLLINATIONS_API_KEY configured)
  const polliKey = process.env.POLLINATIONS_API_KEY;
  if (polliKey) {
    for (const pm of [
      { model: 'flux', label: 'Pollinations FLUX' },
      { model: 'turbo', label: 'Pollinations Turbo' },
    ]) {
      chainTried.push(`pollinations-auth:${pm.model}`);
      try {
        const encoded = encodeURIComponent(cleanPrompt.slice(0, 800));
        const url = `https://gen.pollinations.ai/image/${encoded}?width=${w}&height=${h}&model=${encodeURIComponent(pm.model)}&nologo=true&enhance=true&seed=${seed}`;
        const r = await fetchWithTimeout(
          url,
          { headers: { Authorization: `Bearer ${polliKey}`, 'User-Agent': 'LokizenithAI/2.9', Accept: 'image/*' } },
          22000
        );
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          const mime = detectImageMime(buf);
          if (mime && buf.length > 2500) {
            return {
              dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
              provider: pm.label,
              model: pm.model,
              chainTried,
            };
          }
        }
      } catch (_e) {}
    }
  }

  // 4. HuggingFace Inference Router (when HF_TOKEN configured)
  if (effectiveHfToken()) {
    for (const hfModel of ['black-forest-labs/FLUX.1-schnell', 'stabilityai/stable-diffusion-xl-base-1.0']) {
      chainTried.push(`hf:${hfModel}`);
      try {
        const r = await fetchWithTimeout(
          `https://router.huggingface.co/hf-inference/models/${hfModel}`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${effectiveHfToken()}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ inputs: cleanPrompt }),
          },
          24000
        );
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          const mime = detectImageMime(buf);
          if (mime) {
            return {
              dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
              provider: 'HuggingFace FLUX/SDXL',
              model: hfModel,
              chainTried,
            };
          }
        }
      } catch (_e) {}
    }
  }

  // 5. Together.ai FLUX Schnell (when TOGETHER_API_KEY configured)
  if (process.env.TOGETHER_API_KEY) {
    chainTried.push('together-flux');
    try {
      const r = await fetchWithTimeout(
        'https://api.together.xyz/v1/images/generations',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.TOGETHER_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'black-forest-labs/FLUX.1-schnell-Free',
            prompt: cleanPrompt,
            width: Math.min(w, 1024),
            height: Math.min(h, 1024),
            steps: 4,
            n: 1,
            response_format: 'b64_json',
          }),
        },
        22000
      );
      if (r.ok) {
        const j: any = await r.json();
        const b64 = j?.data?.[0]?.b64_json;
        if (b64) {
          return {
            dataUrl: `data:image/png;base64,${b64}`,
            provider: 'Together FLUX.1 Schnell',
            model: 'FLUX.1-schnell-Free',
            chainTried,
          };
        }
      }
    } catch (_e) {}
  }

  // 6-9. Verified Free Live HuggingFace ZeroGPU Gradio Image Spaces (fast ~3-6s, high quality!)
  const gw = Math.min(1024, Math.max(512, Math.round(w / 64) * 64));
  const gh = Math.min(1024, Math.max(512, Math.round(h / 64) * 64));
  const gradioSpaces: Array<{
    id: string;
    label: string;
    model: string;
    baseUrl: string;
    endpoint: string;
    payload: any[];
    timeoutMs: number;
  }> = [
    {
      id: 'hf-space:flux-1-schnell',
      label: 'FLUX.1-Schnell (Black Forest Labs)',
      model: 'FLUX.1-schnell',
      baseUrl: 'https://black-forest-labs-flux-1-schnell.hf.space',
      endpoint: 'infer',
      payload: [cleanPrompt, seed % 2147483647, true, gw, gh, 4],
      timeoutMs: 24000,
    },
    {
      id: 'hf-space:sd-3.5-large-turbo',
      label: 'Stable Diffusion 3.5 Large Turbo',
      model: 'SD-3.5-Large-Turbo',
      baseUrl: 'https://stabilityai-stable-diffusion-3-5-large-turbo.hf.space',
      endpoint: 'infer',
      payload: [cleanPrompt, '', seed % 2147483647, true, gw, gh, 0, 4],
      timeoutMs: 24000,
    },
    {
      id: 'hf-space:z-image-turbo',
      label: 'Z-Image-Turbo',
      model: 'Z-Image-Turbo',
      baseUrl: 'https://mrfakename-z-image-turbo.hf.space',
      endpoint: 'generate_image',
      payload: [cleanPrompt, gh, gw, 8, seed % 2147483647, true],
      timeoutMs: 24000,
    },
    {
      id: 'hf-space:evalstate-flux-schnell',
      label: 'FLUX.1-Schnell Mirror',
      model: 'FLUX.1-schnell',
      baseUrl: 'https://evalstate-flux1-schnell.hf.space',
      endpoint: 'infer',
      payload: [cleanPrompt, seed % 2147483647, true, gw, gh, 4],
      timeoutMs: 22000,
    },
  ];

  for (const sp of gradioSpaces) {
    chainTried.push(sp.id);
    const buf = await callGradioImageSpace(sp.baseUrl, sp.endpoint, sp.payload, sp.timeoutMs);
    if (buf) {
      const mime = detectImageMime(buf) || 'image/webp';
      return {
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        provider: sp.label,
        model: sp.model,
        chainTried,
      };
    }
  }

  // 10. Pollinations Free classic (adds a visible watermark + low res now) — off unless explicitly enabled
  if (process.env.LZ_ALLOW_POLLI_CLASSIC === '1') for (const pm of [
    { model: 'turbo', label: 'Pollinations Turbo' },
    { model: 'flux', label: 'Pollinations FLUX' },
    { model: 'sana', label: 'Pollinations Sana' },
  ]) {
    chainTried.push(`pollinations:${pm.model}`);
    try {
      const encoded = encodeURIComponent(cleanPrompt.slice(0, 700));
      const url = `https://image.pollinations.ai/prompt/${encoded}?width=${gw}&height=${gh}&model=${encodeURIComponent(pm.model)}&nologo=true&seed=${seed}`;
      const r = await fetchWithTimeout(url, { headers: { 'User-Agent': 'LokizenithAI/2.9', Accept: 'image/*' } }, 14000);
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        const mime = detectImageMime(buf);
        if (mime && buf.length > 2500) {
          return {
            dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
            provider: pm.label,
            model: pm.model,
            chainTried,
          };
        }
      }
    } catch (_e) {}
  }

  // 11. Stable Horde / AI Horde Distributed GPU Cluster (free open-source fallback)
  for (const hordeHost of ['https://stablehorde.net', 'https://aihorde.net']) {
    chainTried.push(`horde:${hordeHost.includes('stable') ? 'stablehorde' : 'aihorde'}`);
    try {
      const initRes = await fetchWithTimeout(
        `${hordeHost}/api/v2/generate/async`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: process.env.AI_HORDE_API_KEY || '0000000000',
            'Client-Agent': 'LokizenithAI:2.9:support@lokizenith.com',
          },
          body: JSON.stringify({
            prompt: cleanPrompt,
            params: { width: 512, height: 512, steps: 20, n: 1 },
          }),
        },
        10000
      );
      if (initRes.ok) {
        const initData: any = await initRes.json();
        const jobId = initData?.id;
        if (jobId) {
          const pollStart = Date.now();
          while (Date.now() - pollStart < 24000) {
            await new Promise((r) => setTimeout(r, 2000));
            const checkRes = await fetchWithTimeout(`${hordeHost}/api/v2/generate/status/${jobId}`, {}, 6000);
            if (checkRes.ok) {
              const checkData: any = await checkRes.json();
              if (checkData.done && checkData.generations?.[0]?.img) {
                const imgData = String(checkData.generations[0].img);
                if (imgData.startsWith('http')) {
                  const imgFetch = await fetchWithTimeout(imgData, {}, 12000);
                  const buf = Buffer.from(await imgFetch.arrayBuffer());
                  const mime = detectImageMime(buf) || 'image/webp';
                  return {
                    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
                    provider: 'AI Horde GPU Cluster',
                    model: 'SDXL Community',
                    chainTried,
                  };
                }
                return {
                  dataUrl: `data:image/webp;base64,${imgData}`,
                  provider: 'AI Horde GPU Cluster',
                  model: 'SDXL Community',
                  chainTried,
                };
              }
            }
          }
        }
      }
    } catch (_e) {}
  }

  // 12. Kepler OVH SDXL Opportunistic Fallback
  chainTried.push('kepler-sdxl');
  try {
    const r = await fetchWithTimeout(
      'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/images/generations',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'stable-diffusion-xl-base-v10',
          prompt: cleanPrompt,
          n: 1,
          size: '1024x1024',
          response_format: 'b64_json',
        }),
      },
      15000
    );
    if (r.ok) {
      const j: any = await r.json();
      const b64 = j?.data?.[0]?.b64_json;
      if (b64) {
        return {
          dataUrl: `data:image/png;base64,${b64}`,
          provider: 'Kepler OVH SDXL',
          model: 'stable-diffusion-xl-base-v10',
          chainTried,
        };
      }
    }
  } catch (_e) {}

  throw new Error('Rewind 1.5 is busy right now. Please try again in a few seconds.');
}

async function callGradioVideoSpace(
  baseUrl: string,
  endpoint: string,
  dataPayload: unknown[],
  timeoutMs = 38000
): Promise<{ videoUrl: string } | null> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'LokizenithAI/2.8',
  };
  if (effectiveHfToken()) headers.Authorization = `Bearer ${process.env.HF_TOKEN}`;

  const submit = await fetchWithTimeout(
    `${baseUrl}/gradio_api/call/${endpoint}`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ data: dataPayload }),
    },
    10000
  );
  if (!submit.ok) return null;
  const subJson: any = await submit.json().catch(() => null);
  const eventId = subJson?.event_id;
  if (!eventId) return null;

  const streamRes = await fetchWithTimeout(
    `${baseUrl}/gradio_api/call/${endpoint}/${eventId}`,
    { headers },
    timeoutMs
  );
  if (!streamRes.ok) return null;
  const rawText = await streamRes.text();
  if (/event:\s*error/i.test(rawText)) return null;

  // Parse SSE `event: complete` -> `data: [...]`
  const dataLines = rawText
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim());

  for (let i = dataLines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(dataLines[i]);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        const candidateUrl =
          item?.video?.url ||
          item?.url ||
          (typeof item === 'string' && /^https?:\/\//.test(item) ? item : null);
        if (candidateUrl) {
          return { videoUrl: candidateUrl };
        }
        const candidatePath = item?.video?.path || item?.path;
        if (candidatePath && typeof candidatePath === 'string') {
          const full = candidatePath.startsWith('http')
            ? candidatePath
            : `${baseUrl}/gradio_api/file=${candidatePath}`;
          return { videoUrl: full };
        }
      }
    } catch (_e) {}
  }
  return null;
}

async function downloadVideoAsDataUrl(url: string, timeoutMs = 20000): Promise<{ dataUrl: string; mimeType: string } | null> {
  const r = await fetchWithTimeout(url, { headers: { 'User-Agent': 'LokizenithAI/2.8' } }, timeoutMs);
  if (!r.ok) return null;
  const ct = String(r.headers.get('content-type') || 'video/mp4').split(';')[0].trim();
  if (!ct.startsWith('video/') && !ct.includes('octet-stream')) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 4096) return null;
  const mimeType = ct.startsWith('video/') ? ct : 'video/mp4';
  return {
    dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
    mimeType,
  };
}

export function getVideoProvidersCatalog(): ProviderInfo[] {
  return [{ id: 'nordic-1.1', name: 'Nordic 1.1', model: 'nordic-1.1', kind: 'neural-video', configured: true, freeTier: false }];
}

/** Nordic 1.1 video: real MP4/WebM only, never a keyframe fallback. */
export async function generateVideoChain(
  prompt: string,
  opts: { duration?: number; ratio?: string; sourceImageUrl?: string; signal?: AbortSignal } = {}
): Promise<VideoGenResult> {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt && !opts.sourceImageUrl) throw new Error('Video prompt is required');
  const duration = Math.min(15, Math.max(3, Math.round(Number(opts.duration) || 4)));
  const ratio = ['16:9', '9:16', '1:1', '4:3', '3:4'].includes(String(opts.ratio || '')) ? String(opts.ratio) : '16:9';
  try {
    const out = await generateNordicVideo(normalizeRequest({
      prompt: cleanPrompt, seconds: duration, ratio, quality: 'standard',
      image: opts.sourceImageUrl || null,
    }), { signal: opts.signal });
    if (out.mime !== 'video/mp4' && out.mime !== 'video/webm') throw new Error('not a video');
    return {
      dataUrl: `data:${out.mime};base64,${out.buf.toString('base64')}`,
      mimeType: out.mime,
      provider: 'Nordic 1.1',
      model: 'nordic-1.1',
      duration: out.seconds,
      ratio,
      width: out.width,
      height: out.height,
      isNeuralVideo: true,
      chainTried: ['nordic-1.1'],
    };
  } catch (e: any) {
    if (opts.signal?.aborted) throw e;
    const err: any = new Error('Nordic 1.1 is busy right now. Please try again in a minute.');
    err.code = 'NORDIC_BUSY';
    throw err;
  }
}
