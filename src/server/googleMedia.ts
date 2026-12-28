/**
 * Google AI media first (Tier 2 paid key): Gemini image models for generation/editing and
 * Gemini Omni Flash for video, with Veo as a secondary Google attempt. Imagen and Veo
 * preview endpoints were retired on the Gemini Developer API in 2026, so current model
 * ids are used; every list is env-overridable if Google renames a model again.
 * Keys are read only from existing server env names; values are never logged or returned.
 */
export class GoogleMediaError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const envList = (name: string, def: string) =>
  String(process.env[name] || def).split(',').map((s) => s.trim()).filter(Boolean);

// Fastest quality model first (Rewind 1.5 speed pass): Flash Image leads, Nano Banana
// is the hedged quality attempt, Pro is last. Env order still wins when set.
export const GOOGLE_IMAGE_MODELS = () =>
  envList('LZ_GOOGLE_IMAGE_MODELS', 'gemini-3.1-flash-lite-image,gemini-3.1-flash-image,gemini-2.5-flash-image,gemini-nano-banana-3,gemini-3-pro-image');
export const GOOGLE_VIDEO_MODELS = () =>
  envList('LZ_GOOGLE_VIDEO_MODELS', 'gemini-omni-1.2-flash');

export function googleMediaKeys(): string[] {
  const raw = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    ...Array.from({ length: 9 }, (_, i) => process.env[`GEMINI_API_KEY_${i + 2}`]),
    ...String(process.env.GEMINI_API_KEYS || '').split(','),
    process.env.GEMINI_IMAGE_API_KEY,
  ];
  return [...new Set(raw.map((s) => String(s || '').trim()).filter(Boolean))];
}

export const googleMediaConfigured = () => googleMediaKeys().length > 0;
export const googleMediaFirst = () => process.env.LZ_GOOGLE_MEDIA_FIRST !== '0' && googleMediaConfigured();

let lastError = '';
export const googleMediaStatus = () => ({
  configured: googleMediaConfigured(),
  first: googleMediaFirst(),
  imageModels: GOOGLE_IMAGE_MODELS(),
  videoModels: GOOGLE_VIDEO_MODELS(),
  lastError: lastError || null,
});

function classify(status: number, body: string): GoogleMediaError {
  const b = body.slice(0, 500);
  if (status === 402 || status === 429 || /quota|rate.?limit|resource_exhausted|credits are depleted/i.test(b))
    return new GoogleMediaError('GOOGLE_QUOTA', 'Google AI quota or rate limit reached for this key. נסה שוב בעוד דקה, או בדוק מכסה ב-Google AI Studio.', status);
  if (status === 401 || status === 403 || /api key not valid|permission/i.test(b))
    return new GoogleMediaError('GOOGLE_AUTH', 'Google AI key was rejected or lacks permission for this model. בדוק שהמפתח שייך לפרויקט Tier 2.', status);
  if (status === 404 || /not found|not supported|shut down|deprecated/i.test(b))
    return new GoogleMediaError('GOOGLE_MODEL_UNAVAILABLE', 'This Google media model is not available on the Gemini API anymore.', status);
  if (/safety|blocked|prohibited|policy/i.test(b))
    return new GoogleMediaError('GOOGLE_SAFETY', 'Google blocked this request for safety reasons. שנה את הניסוח ונסה שוב.', status);
  return new GoogleMediaError('GOOGLE_FAILED', `Google AI media request failed (HTTP ${status || 'network'}).`, status);
}

async function googleFetch(key: string, path: string, body: any, signal?: AbortSignal, timeoutMs = 90_000): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/${path}`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch {}
    if (!r.ok) throw classify(r.status, text);
    return json;
  } catch (e: any) {
    if (e instanceof GoogleMediaError) throw e;
    if (signal?.aborted) throw new GoogleMediaError('ABORTED', 'aborted');
    throw classify(0, String(e?.message || e));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

const aspectOf = (w: number, h: number) => (w > h * 1.2 ? '16:9' : h > w * 1.2 ? '9:16' : '1:1');

function imageFromGenerateContent(json: any): { buf: Buffer; mime: string } | null {
  for (const c of json?.candidates || []) {
    if (/SAFETY|PROHIBITED|IMAGE_SAFETY/i.test(String(c?.finishReason || '')))
      throw classify(400, 'safety blocked');
    for (const p of c?.content?.parts || []) {
      const d = p.inlineData || p.inline_data;
      if (d?.data) return { buf: Buffer.from(d.data, 'base64'), mime: d.mimeType || d.mime_type || 'image/png' };
    }
  }
  if (/SAFETY|BLOCKED/i.test(JSON.stringify(json?.promptFeedback || {}))) throw classify(400, 'safety blocked');
  return null;
}

export interface GoogleImageResult { buf: Buffer; mime: string; model: string; ms: number; tried: string[] }

export async function generateGoogleImage(
  prompt: string,
  width = 1024,
  height = 1024,
  opts: { signal?: AbortSignal; source?: { buf: Buffer; mime: string } } = {},
): Promise<GoogleImageResult> {
  const keys = googleMediaKeys();
  if (!keys.length) throw new GoogleMediaError('GOOGLE_NOT_CONFIGURED', 'No Google AI key is configured on the server.');
  const t0 = Date.now();
  const tried: string[] = [];
  // Hedged race (Rewind 1.5 speed pass): the fast model starts now, the next model
  // starts after LZ_GOOGLE_IMAGE_HEDGE_MS (default 4s) or immediately on failure,
  // first image wins and aborts the rest. Per-attempt timeout drops 75s -> 30s so a
  // hanging model can no longer stall the whole chain. Size is pinned to the
  // requested resolution (1K up to 1024px) instead of a larger default.
  const hedgeMs = Number(process.env.LZ_GOOGLE_IMAGE_HEDGE_MS) >= 0 ? Number(process.env.LZ_GOOGLE_IMAGE_HEDGE_MS) : 1200;
  const timeoutMs = Number(process.env.LZ_GOOGLE_IMAGE_TIMEOUT_MS) > 0 ? Number(process.env.LZ_GOOGLE_IMAGE_TIMEOUT_MS) : 12_000;
  const models = GOOGLE_IMAGE_MODELS().slice(0, 3);
  const attempts: Array<{ model: string; key: string }> = models.map((model) => ({ model, key: keys[0] }));
  if (keys[1] && models[0]) attempts.push({ model: models[0], key: keys[1] });
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  const deadKeys = new Set<string>();
  const deadModels = new Set<string>();
  let last: any = null;
  try {
    return await new Promise<GoogleImageResult>((resolve, reject) => {
      let settled = false;
      let started = 0;
      let running = 0;
      let nextIdx = 0;
      const timers: Array<ReturnType<typeof setTimeout>> = [];
      const deadlineMs = Number(process.env.LZ_GOOGLE_IMAGE_DEADLINE_MS) > 0 ? Number(process.env.LZ_GOOGLE_IMAGE_DEADLINE_MS) : 16_000;
      timers.push(setTimeout(() => finish(() => reject(last || new GoogleMediaError('GOOGLE_TIMEOUT', 'Google image generation timed out.'))), deadlineMs));
      const finish = (fn: () => void) => { if (!settled) { settled = true; timers.forEach(clearTimeout); fn(); } };
      const maybeDone = () => {
        if (!settled && running === 0 && nextIdx >= attempts.length)
          finish(() => reject(last || new GoogleMediaError('GOOGLE_FAILED', 'Google image generation failed.')));
      };
      const startNext = () => {
        while (nextIdx < attempts.length) {
          const { model, key } = attempts[nextIdx++];
          if (deadKeys.has(key) || deadModels.has(model)) continue;
          started++;
          running++;
          tried.push(`google:${model}`);
          const parts: any[] = [];
          if (opts.source) parts.push({ inline_data: { mime_type: opts.source.mime, data: opts.source.buf.toString('base64') } });
          parts.push({ text: prompt });
          googleFetch(key, `models/${model}:generateContent`, {
            contents: [{ parts }],
            generationConfig: {
              responseModalities: ['IMAGE', 'TEXT'],
              imageConfig: { aspectRatio: aspectOf(width, height), imageSize: Math.max(width, height) <= 1024 ? '1K' : '2K' },
            },
          }, ctl.signal, timeoutMs)
            .then((json) => {
              const img = imageFromGenerateContent(json);
              if (!img || img.buf.length <= 2500) throw new GoogleMediaError('GOOGLE_EMPTY', 'Google returned no image.');
              lastError = '';
              finish(() => resolve({ ...img, model, ms: Date.now() - t0, tried }));
            })
            .catch((e: any) => {
              running--;
              if (settled) return;
              if (e?.code === 'ABORTED' && opts.signal?.aborted) { finish(() => reject(e)); return; }
              last = e;
              lastError = String(e?.message || e);
              if (e?.code === 'GOOGLE_SAFETY') { finish(() => reject(e)); return; }
              if (e?.code === 'GOOGLE_QUOTA' || e?.code === 'GOOGLE_AUTH') deadKeys.add(key);
              if (e?.code === 'GOOGLE_MODEL_UNAVAILABLE') deadModels.add(model);
              startNext(); // failure starts the next attempt at once
              maybeDone();
            });
          // hedge: queue the following attempt after hedgeMs unless one already runs alone
          if (started <= 2 && attempts.length > started) timers.push(setTimeout(() => { if (!settled && running < 3) startNext(); }, hedgeMs));
          return;
        }
        maybeDone();
      };
      startNext();
    });
  } finally {
    ctl.abort();
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

export interface GoogleVideoResult { buf: Buffer; mime: string; model: string; ms: number; tried: string[]; seconds: number; interactionId?: string }

export function isMp4Buffer(buf: Buffer | null | undefined): boolean {
  return !!buf && buf.length >= 4096 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
}
function videoFromInteraction(json: any): Buffer | null {
  const candidates: any[] = [json?.output_video, json?.outputVideo, json?.video];
  for (const step of [...(json?.steps || [])].reverse()) {
    for (const item of step?.content || []) if (item?.type === 'video') candidates.push(item);
  }
  for (const c of candidates) {
    const data = typeof c === 'string' ? c : c?.data;
    if (data) {
      const buf = Buffer.from(String(data).replace(/^data:[^,]+,/, ''), 'base64');
      if (isMp4Buffer(buf)) return buf;
    }
  }
  return null;
}
async function videoUriFromInteraction(json: any, key: string, signal?: AbortSignal): Promise<Buffer | null> {
  const uris: string[] = [];
  const push = (v: any) => { if (typeof v === 'string' && /^https:\/\//.test(v)) uris.push(v); };
  push(json?.output_video?.uri); push(json?.outputVideo?.uri); push(json?.video?.uri);
  for (const step of json?.steps || []) for (const item of step?.content || []) if (item?.type === 'video') { push(item.uri); push(item.url); }
  for (const uri of uris) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 30_000);
    const onAbort = () => ctl.abort(); signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const r = await fetch(uri, { headers: { 'x-goog-api-key': key }, signal: ctl.signal });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (isMp4Buffer(buf)) return buf;
    } catch {} finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
  }
  return null;
}

async function omniVideo(key: string, model: string, prompt: string, seconds: number, ratio: string, quality: string, source: { buf: Buffer; mime: string } | undefined, signal?: AbortSignal, previousInteractionId?: string): Promise<{ buf: Buffer; interactionId?: string }> {
  const input: any = [
    ...(source ? [{ type: 'image', mime_type: source.mime, data: source.buf.toString('base64') }] : []),
    { type: 'text', text: prompt },
  ];
  const json = await googleFetch(key, 'interactions', {
    model,
    input,
    response_format: {
      type: 'video',
      duration: `${Math.max(3, Math.min(15, Math.round(seconds) || 4))}s`,
      aspect_ratio: ratio === '9:16' || ratio === '3:4' ? '9:16' : '16:9',
      resolution: quality === 'high' ? '1080p' : '720p',
    },
    ...(previousInteractionId ? { video_config: { task: 'extend' } } : {}),
    ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
  }, signal, Number(process.env.LZ_GOOGLE_VIDEO_TIMEOUT_MS) > 0 ? Number(process.env.LZ_GOOGLE_VIDEO_TIMEOUT_MS) : 120_000);
  const buf = videoFromInteraction(json) || await videoUriFromInteraction(json, key, signal);
  if (!isMp4Buffer(buf)) throw new GoogleMediaError('GOOGLE_EMPTY', 'Google returned no MP4 video.');
  return { buf, interactionId: String(json?.id || json?.interaction_id || '') || undefined };
}

async function veoVideo(key: string, model: string, prompt: string, seconds: number, ratio: string, source: { buf: Buffer; mime: string } | undefined, signal?: AbortSignal): Promise<Buffer> {
  const instance: any = { prompt };
  if (source) instance.image = { bytesBase64Encoded: source.buf.toString('base64'), mimeType: source.mime };
  let op = await googleFetch(key, `models/${model}:predictLongRunning`, {
    instances: [instance],
    parameters: { aspectRatio: ratio === '9:16' || ratio === '3:4' ? '9:16' : '16:9', durationSeconds: Math.max(4, Math.min(8, Math.round(seconds) || 4)), personGeneration: 'allow_adult' },
  }, signal, 60_000);
  const deadline = Date.now() + 240_000;
  while (!op?.done) {
    if (Date.now() > deadline || signal?.aborted) throw new GoogleMediaError('GOOGLE_TIMEOUT', 'Google video generation timed out.');
    await new Promise((r) => setTimeout(r, 5000));
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 30_000);
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/${op.name}`, {
        headers: { 'x-goog-api-key': key },
        signal: ctl.signal,
      });
      const text = await r.text();
      if (!r.ok) throw classify(r.status, text);
      op = JSON.parse(text);
    } finally { clearTimeout(timer); }
  }
  if (op?.error) throw classify(Number(op.error.code) || 0, JSON.stringify(op.error));
  const v = op?.response?.generateVideoResponse?.generatedSamples?.[0]?.video || op?.response?.generatedVideos?.[0]?.video;
  if (v?.videoBytes) return Buffer.from(v.videoBytes, 'base64');
  const uri = v?.uri || v?.url;
  if (!uri) throw new GoogleMediaError('GOOGLE_EMPTY', 'Google returned no video file.');
  const r = await fetch(uri, { headers: { 'x-goog-api-key': key }, signal });
  if (!r.ok) throw classify(r.status, await r.text().catch(() => ''));
  return Buffer.from(await r.arrayBuffer());
}

export async function generateGoogleVideo(
  prompt: string,
  opts: { seconds?: number; ratio?: string; quality?: string; signal?: AbortSignal; source?: { buf: Buffer; mime: string }; previousInteractionId?: string } = {},
): Promise<GoogleVideoResult> {
  const keys = googleMediaKeys();
  if (!keys.length) throw new GoogleMediaError('GOOGLE_NOT_CONFIGURED', 'No Google AI key is configured on the server.');
  const t0 = Date.now();
  const tried: string[] = [];
  const seconds = Math.max(3, Math.min(15, Math.round(opts.seconds || 4)));
  let last: any = null;
  const deadKeys = new Set<string>();
  for (const model of GOOGLE_VIDEO_MODELS().slice(0, 2)) {
    for (const key of keys.slice(0, 2)) {
      if (deadKeys.has(key)) continue;
      tried.push(`google:${model}`);
      try {
        const out = /^veo-/i.test(model)
          ? { buf: await veoVideo(key, model, prompt, seconds, opts.ratio || '16:9', opts.source, opts.signal), interactionId: undefined as string | undefined }
          : await omniVideo(key, model, prompt, seconds, opts.ratio || '16:9', opts.quality || 'standard', opts.source, opts.signal, opts.previousInteractionId);
        const buf = out.buf;
        if (!isMp4Buffer(buf)) throw new GoogleMediaError('GOOGLE_EMPTY', 'Google returned no MP4 video.');
        lastError = '';
        return { buf, mime: 'video/mp4', model, ms: Date.now() - t0, tried, seconds, interactionId: out.interactionId };
      } catch (e: any) {
        last = e;
        lastError = String(e?.message || e);
        if (e?.code === 'ABORTED' || e?.code === 'GOOGLE_SAFETY') throw e;
        if (e?.code === 'GOOGLE_QUOTA' || e?.code === 'GOOGLE_AUTH') deadKeys.add(key);
        if (e?.code === 'GOOGLE_MODEL_UNAVAILABLE') break;
      }
    }
  }
  throw last || new GoogleMediaError('GOOGLE_FAILED', 'Google video generation failed.');
}
