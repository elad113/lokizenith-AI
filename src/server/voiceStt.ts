/**
 * Fast hedged speech-to-text (voice messages + live call).
 *
 * Providers race with staggered hedges; the first *confident* transcript wins,
 * doubtful ones wait briefly for a better pass:
 *   t=0      Groq whisper-large-v3-turbo (auto language, bilingual prompt)
 *            Deepgram nova-3 language=multi + he/en hints   (if DEEPGRAM_API_KEY)
 *   t=650ms  Cloudflare Workers AI whisper-large-v3-turbo, vad_filter (if CF env)
 *   t=1300ms Groq whisper-large-v3 forced to the biased language (he/en)
 *   t=2000ms OVH Kepler whisper-large-v3-turbo (keyless)
 * Language/script decisions reuse voiceLang (Hebrew script wins, Latin-spelled
 * Hebrew greetings, prompt-echo / hallucination dropping).
 * WAV (live call) is cleaned server-side too: DC removal, 70 Hz high-pass,
 * adaptive noise gate, silence trim, loudness normalisation.
 */
import { decideStt, languageBias, needsHebrewRerun, hebrewGreetingFromLatin, hasHebrew, type SttPass, type LangCtx } from './voiceLang.ts';

export type SttMode = 'live' | 'message';
export type FastSttResult = {
  text: string; lang: string; via: string; provider: string;
  ms: number; confidence: number; duration: number;
};

const PROMPT_AUTO = 'שלום, מה נשמע? Hello, how are you? Lokizenith, Ultron, Vision.';
const PROMPT_HE = 'שלום, מה שלומך? מה נשמע? תודה רבה. לוקיזניט.';
const PROMPT_EN = 'Hello, how are you? Lokizenith, Ultron, Vision.';
const LANG_NAMES: Record<string, string> = { hebrew: 'he', english: 'en', arabic: 'ar', russian: 'ru', spanish: 'es', french: 'fr', german: 'de' };

export function envKeys(prefix: string, env: Record<string, string | undefined> = process.env): string[] {
  const out: string[] = [];
  const push = (v?: string) => { for (const k of String(v || '').split(/[,\n]/)) { const t = k.trim(); if (t && !out.includes(t)) out.push(t); } };
  push(env[prefix]); push(env[prefix + 'S']); push(env[prefix + '_POOL']);
  for (let i = 2; i <= 10; i++) push(env[`${prefix}_${i}`]);
  return out;
}

/* ---------------- WAV cleanup (PCM16 mono, live call) ---------------- */
export function cleanWav(buf: Buffer): Buffer {
  try {
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return buf;
    let off = 12, rate = 16000, channels = 1, bits = 16, dataOff = -1, dataLen = 0;
    while (off + 8 <= buf.length) {
      const id = buf.toString('ascii', off, off + 4); const len = buf.readUInt32LE(off + 4);
      if (id === 'fmt ') { channels = buf.readUInt16LE(off + 10); rate = buf.readUInt32LE(off + 12); bits = buf.readUInt16LE(off + 22); }
      if (id === 'data') { dataOff = off + 8; dataLen = Math.min(len, buf.length - dataOff); break; }
      off += 8 + len + (len % 2);
    }
    if (dataOff < 0 || bits !== 16 || channels !== 1) return buf;
    const n = Math.floor(dataLen / 2);
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = buf.readInt16LE(dataOff + i * 2) / 32768;
    // DC removal + one-pole high-pass ~70 Hz (kills rumble / handling noise)
    const a = Math.exp(-2 * Math.PI * 70 / rate);
    let lp = 0, mean = 0;
    for (let i = 0; i < n; i++) mean += x[i];
    mean /= Math.max(1, n);
    for (let i = 0; i < n; i++) { const v = x[i] - mean; lp = a * lp + (1 - a) * v; x[i] = v - lp; }
    // frame energies (20 ms) -> adaptive noise floor (10th percentile)
    const frame = Math.max(1, Math.round(rate * 0.02));
    const frames = Math.max(1, Math.floor(n / frame));
    const rms = new Float32Array(frames);
    for (let f = 0; f < frames; f++) { let s = 0; for (let i = 0; i < frame; i++) { const v = x[f * frame + i] || 0; s += v * v; } rms[f] = Math.sqrt(s / frame); }
    const sorted = [...rms].sort((p, q) => p - q);
    const floor = sorted[Math.floor(frames * 0.1)] || 0.001;
    const gate = Math.max(0.004, floor * 2.4);
    // soft gate with hangover smoothing (keeps word tails, drops background hiss)
    let gain = 1;
    for (let f = 0; f < frames; f++) {
      const target = rms[f] > gate ? 1 : 0.12;
      for (let i = 0; i < frame; i++) { gain += (target - gain) * (target > gain ? 0.08 : 0.004); const idx = f * frame + i; if (idx < n) x[idx] *= gain; }
    }
    // trim leading/trailing silence, keep 140 ms of context
    let first = 0, last = frames - 1;
    while (first < frames && rms[first] <= gate) first++;
    while (last > first && rms[last] <= gate) last--;
    const pad = Math.round(rate * 0.14);
    const start = Math.max(0, first * frame - pad);
    const end = Math.min(n, (last + 1) * frame + pad);
    if (end - start < rate * 0.15) return buf; // nothing clearly spoken: let the provider decide
    // loudness normalisation to about -3 dB peak (only boost quiet speech)
    let peak = 0; for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(x[i]));
    const boost = peak > 0.01 && peak < 0.7 ? Math.min(4, 0.7 / peak) : 1;
    const outLen = end - start;
    const out = Buffer.alloc(44 + outLen * 2);
    out.write('RIFF', 0); out.writeUInt32LE(36 + outLen * 2, 4); out.write('WAVE', 8);
    out.write('fmt ', 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
    out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
    out.write('data', 36); out.writeUInt32LE(outLen * 2, 40);
    for (let i = 0; i < outLen; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[start + i] * boost * 32767))), 44 + i * 2);
    return out;
  } catch { return buf; }
}

/* ---------------- provider passes ---------------- */
type Pass = SttPass & { provider: string; confidence: number };
const extOf = (mime: string) => mime.includes('ogg') ? 'ogg' : mime.includes('mp4') || mime.includes('m4a') ? 'mp4' : mime.includes('wav') ? 'wav' : mime.includes('mpeg') || mime.includes('mp3') ? 'mp3' : 'webm';

function cleanPass(text: string, prompt: string, duration: number, logprob: number, noSpeech: number): string {
  let t = String(text || '').trim();
  // prompt echo = transcript is (almost) only the prompt; real speech that merely
  // starts with a greeting from the prompt must survive
  const norm = (x: string) => x.replace(/[\s.,!?]/g, '').toLowerCase();
  const nt = norm(t), np = norm(prompt);
  if (prompt && np.length > 12 && nt && (nt === np || (nt.startsWith(np) && nt.length < np.length * 1.4) || (np.startsWith(nt) && nt.length > np.length * 0.8))) t = '';
  if (t.includes('שלום, מה נשמע? Hello, how are you?')) t = '';
  if (noSpeech > 0.85 && logprob < -1) t = '';
  if (/^(thank you\.?|thanks for watching!?|תודה רבה\.?|you|תודה\.?)$/i.test(t) && duration > 0 && duration < 1.6 && (noSpeech > 0.4 || logprob < -0.75)) t = '';
  return t;
}

async function groqPass(key: string, buf: Buffer, mime: string, o: { model: string; language?: string; prompt: string; timeoutMs: number; signal?: AbortSignal }): Promise<Pass | null> {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buf)], { type: mime }), `speech.${extOf(mime)}`);
  fd.append('model', o.model);
  fd.append('response_format', 'verbose_json');
  fd.append('temperature', '0');
  if (o.language) fd.append('language', o.language);
  fd.append('prompt', o.prompt);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs);
  const onAbort = () => ctl.abort();
  o.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd, signal: ctl.signal });
    if (!r.ok) return null;
    const j: any = await r.json();
    const segs: any[] = Array.isArray(j?.segments) ? j.segments : [];
    const lps = segs.map((x) => Number(x?.avg_logprob)).filter(Number.isFinite);
    const logprob = lps.length ? lps.reduce((a, b) => a + b, 0) / lps.length : -0.5;
    const noSpeech = segs.reduce((m, x) => Math.max(m, Number(x?.no_speech_prob) || 0), 0);
    const duration = Number(j?.duration) || 0;
    const text = cleanPass(j?.text, o.prompt, duration, logprob, noSpeech);
    return { text, label: o.language || LANG_NAMES[String(j?.language || '').toLowerCase()] || String(j?.language || '').toLowerCase(), duration, logprob, noSpeech, provider: `groq-${o.model}`, confidence: Math.max(0, Math.min(1, 1 + logprob)) };
  } catch { return null; } finally { clearTimeout(timer); o.signal?.removeEventListener('abort', onAbort); }
}

async function deepgramPass(key: string, buf: Buffer, mime: string, ctx: LangCtx, timeoutMs: number, signal?: AbortSignal): Promise<Pass | null> {
  const hints = [...new Set([ctx.lock, languageBias(ctx), 'he', 'en'].filter(Boolean))];
  const qs = new URLSearchParams({ model: 'nova-3', language: ctx.lock || 'multi', smart_format: 'true', punctuate: 'true', numerals: 'true', filler_words: 'false' });
  if (!ctx.lock) for (const h of hints) qs.append('language_hint', h);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const r = await fetch(`https://api.deepgram.com/v1/listen?${qs}`, { method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': mime }, body: new Uint8Array(buf), signal: ctl.signal });
    if (!r.ok) return null;
    const j: any = await r.json();
    const alt = j?.results?.channels?.[0]?.alternatives?.[0] || {};
    const conf = Number(alt.confidence) || 0;
    const duration = Number(j?.metadata?.duration) || 0;
    const langs: string[] = Array.isArray(alt.languages) ? alt.languages : [];
    const text = cleanPass(alt.transcript, '', duration, conf ? Math.log(Math.max(0.01, conf)) : -0.5, conf && conf < 0.3 ? 0.9 : 0);
    return { text, label: ctx.lock || (langs[0] || '').slice(0, 2), duration, logprob: conf ? Math.log(Math.max(0.01, conf)) : -0.5, noSpeech: conf && conf < 0.3 ? 0.9 : 0, provider: 'deepgram-nova-3', confidence: conf };
  } catch { return null; } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
}

async function cloudflarePass(buf: Buffer, mime: string, ctx: LangCtx, timeoutMs: number, signal?: AbortSignal): Promise<Pass | null> {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID, token = process.env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) return null;
  const bias = languageBias(ctx);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/@cf/openai/whisper-large-v3-turbo`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio: buf.toString('base64'), task: 'transcribe', ...(bias ? { language: bias } : {}), vad_filter: true, initial_prompt: bias === 'he' ? PROMPT_HE : PROMPT_AUTO, beam_size: 5, temperature: 0 }),
      signal: ctl.signal,
    });
    if (!r.ok) return null;
    const j: any = await r.json();
    const res = j?.result || j || {};
    const segs: any[] = Array.isArray(res.segments) ? res.segments : [];
    const lps = segs.map((x) => Number(x?.avg_logprob)).filter(Number.isFinite);
    const logprob = lps.length ? lps.reduce((a, b) => a + b, 0) / lps.length : -0.5;
    const noSpeech = segs.reduce((m, x) => Math.max(m, Number(x?.no_speech_prob) || 0), 0);
    const duration = segs.length ? Number(segs[segs.length - 1]?.end) || 0 : 0;
    const text = cleanPass(res.text, PROMPT_AUTO, duration, logprob, noSpeech);
    return { text, label: bias || LANG_NAMES[String(res.language || '').toLowerCase()] || String(res.language || '').toLowerCase(), duration, logprob, noSpeech, provider: 'cloudflare-whisper-turbo', confidence: Math.max(0, Math.min(1, 1 + logprob)) };
  } catch { return null; } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
}

async function ovhPass(buf: Buffer, mime: string, ctx: LangCtx, timeoutMs: number, signal?: AbortSignal): Promise<Pass | null> {
  const bias = languageBias(ctx);
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buf)], { type: mime }), `speech.${extOf(mime)}`);
  fd.append('model', 'whisper-large-v3-turbo');
  if (bias) fd.append('language', bias);
  fd.append('response_format', 'verbose_json');
  fd.append('temperature', '0');
  fd.append('prompt', bias === 'he' ? PROMPT_HE : PROMPT_AUTO);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const r = await fetch('https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/audio/transcriptions', { method: 'POST', body: fd, signal: ctl.signal });
    if (!r.ok) return null;
    const j: any = await r.json();
    const segs: any[] = Array.isArray(j?.segments) ? j.segments : [];
    const lps = segs.map((x) => Number(x?.avg_logprob)).filter(Number.isFinite);
    const logprob = lps.length ? lps.reduce((a, b) => a + b, 0) / lps.length : -0.5;
    const noSpeech = segs.reduce((m, x) => Math.max(m, Number(x?.no_speech_prob) || 0), 0);
    const duration = Number(j?.duration) || 0;
    const text = cleanPass(j?.text, PROMPT_AUTO, duration, logprob, noSpeech);
    return { text, label: bias || LANG_NAMES[String(j?.language || '').toLowerCase()] || '', duration, logprob, noSpeech, provider: 'ovh-whisper-turbo', confidence: Math.max(0, Math.min(1, 1 + logprob)) };
  } catch { return null; } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
}

/** Score a pass: confident, script-consistent transcripts win immediately. */
export function passScore(p: Pass, ctx: LangCtx): number {
  if (!p.text) return -10;
  let s = p.confidence * 2 + Math.max(-1.5, p.logprob) - p.noSpeech;
  const bias = languageBias(ctx);
  if (hasHebrew(p.text)) s += bias === 'he' ? 0.8 : 0.3;
  if (bias === 'he' && !hasHebrew(p.text) && !hebrewGreetingFromLatin(p.text, true)) s -= 0.7;
  if (p.label && !['he', 'en', 'ar', 'ru', 'es', 'fr', 'de'].includes(p.label)) s -= 0.8;
  if (p.text.trim().split(/\s+/).length >= 3) s += 0.2;
  return s;
}

export function sttProvidersConfigured(): string[] {
  const out: string[] = [];
  if (envKeys('GROQ_API_KEY').length) out.push('groq-whisper-turbo', 'groq-whisper-large-v3');
  if (envKeys('DEEPGRAM_API_KEY').length) out.push('deepgram-nova-3');
  if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN) out.push('cloudflare-whisper-turbo');
  out.push('ovh-whisper-turbo');
  return out;
}

export async function transcribeFast(opts: {
  audioB64: string; mime?: string; ctx?: LangCtx; mode?: SttMode;
}): Promise<FastSttResult | null> {
  const t0 = Date.now();
  const ctx = opts.ctx || {};
  const mime = String(opts.mime || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  let buf = Buffer.from(opts.audioB64 || '', 'base64');
  if (!buf.length) return null;
  if (mime.includes('wav')) buf = cleanWav(buf);
  const live = opts.mode !== 'message';
  const deadlineMs = live ? 3200 : 8000;
  const acceptScore = live ? 0.55 : 0.75; // messages can wait a little for a better pass
  const bias = languageBias(ctx);
  const groqKeys = envKeys('GROQ_API_KEY');
  const dgKeys = envKeys('DEEPGRAM_API_KEY');
  const ctl = new AbortController();

  type Job = { at: number; run: () => Promise<Pass | null> };
  const jobs: Job[] = [];
  if (groqKeys.length) jobs.push({ at: 0, run: () => groqPass(groqKeys[0], buf, mime, { model: 'whisper-large-v3-turbo', language: ctx.lock || undefined, prompt: bias === 'he' ? PROMPT_HE : PROMPT_AUTO, timeoutMs: deadlineMs, signal: ctl.signal }) });
  if (dgKeys.length) jobs.push({ at: 0, run: () => deepgramPass(dgKeys[0], buf, mime, ctx, deadlineMs, ctl.signal) });
  if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN) jobs.push({ at: 650, run: () => cloudflarePass(buf, mime, ctx, deadlineMs, ctl.signal) });
  if (groqKeys.length && bias) jobs.push({ at: 1300, run: () => groqPass(groqKeys[1] || groqKeys[0], buf, mime, { model: 'whisper-large-v3', language: bias, prompt: bias === 'he' ? PROMPT_HE : PROMPT_EN, timeoutMs: deadlineMs, signal: ctl.signal }) });
  jobs.push({ at: jobs.length ? 2000 : 0, run: () => ovhPass(buf, mime, ctx, deadlineMs + 4000, ctl.signal) });

  const passes: Pass[] = [];
  let pending = 0, launched = 0, settled = false;
  const result = await new Promise<Pass | null>((resolve) => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const finish = (p: Pass | null) => { if (settled) return; settled = true; timers.forEach(clearTimeout); resolve(p); };
    const best = () => passes.filter((p) => p.text).sort((a, b) => passScore(b, ctx) - passScore(a, ctx))[0] || null;
    const check = () => {
      const b = best();
      if (b && passScore(b, ctx) >= acceptScore && !needsHebrewRerun(b, bias)) return finish(b);
      if (launched >= jobs.length && pending === 0) return finish(b);
    };
    for (const job of jobs) {
      timers.push(setTimeout(() => {
        launched++; pending++;
        job.run().catch(() => null).then((p) => { pending--; if (p) passes.push(p); check(); });
      }, job.at));
    }
    // hard deadline: take the best pass so far (live answers must stay immediate)
    timers.push(setTimeout(() => finish(best()), deadlineMs));
    // doubtful early result: give hedges a short grace window, then take best
    timers.push(setTimeout(() => { const b = best(); if (b && Date.now() - t0 > 1600) finish(b); }, live ? 1900 : 4200));
  });
  ctl.abort();
  if (!result || !result.text) return null;

  // Hebrew-forced re-check only when the winner is doubtful and time allows (messages)
  let hePass: Pass | null = null;
  if (!live && needsHebrewRerun(result, bias) && groqKeys.length) {
    hePass = await groqPass(groqKeys[0], buf, mime, { model: 'whisper-large-v3', language: 'he', prompt: PROMPT_HE, timeoutMs: 5000 }).catch(() => null);
  }
  const d = decideStt(result, hePass || (hasHebrew(result.text) ? result : null), ctx, (l) => l);
  const text = d.text || result.text;
  if (!text) return null;
  return {
    text, lang: d.lang, via: d.via,
    provider: hePass && d.via === 'rerun' ? hePass.provider : result.provider,
    ms: Date.now() - t0,
    confidence: Math.round(result.confidence * 100) / 100,
    duration: result.duration,
  };
}
