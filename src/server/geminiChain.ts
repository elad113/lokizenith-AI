/**
 * Gemini chain for every @google/genai SDK call (BUI-11, 2026-11-26).
 *
 * chainGenAI(ai, apiKey) patches ai.models.generateContent / generateContentStream so that any Gemini *text*
 * request (whatever model the caller named) runs Neon -> Hydrogen -> Argon -> Flash 3.8 in order, skipping
 * models cooling in the shared registry (aiHealth.ts). The switch happens the moment an error is detected
 * (HTTP error incl. 402/429/5xx, connection error, an empty stream). When all four fail the last error is
 * thrown so the caller continues to its own next step (the Lokizen 4.0 Stark chain / other providers).
 *
 * Image, TTS, live/audio, transcription and embedding models are passed through unchanged.
 */
import { GEMINI_CHAIN_IDS, geminiChainFrom as geminiChainFromKey } from './geminiModels.ts';
import { isAvailable, markFail, markOk, recordFailover, reasonFor } from './aiHealth.ts';
import { chainCooldowns, collectProviderKeys } from './aiKeyChain.ts';

const PASS_THROUGH_RX = /(image|tts|live|audio|transcribe|embed|veo|imagen|aqa)/i;

export function isGeminiTextModel(model: unknown): boolean {
  const m = String(model || '');
  return /^(models\/)?gemini-/i.test(m) && !PASS_THROUGH_RX.test(m);
}

export function geminiSlotIdFor(apiKey: string): string {
  const i = collectProviderKeys('gemini').indexOf(String(apiKey || '').trim());
  return i >= 0 ? `gemini:${i}` : 'gemini:x';
}

function statusOf(err: any): number {
  const n = Number(err?.status ?? err?.code ?? err?.error?.code ?? err?.response?.status);
  if (Number.isFinite(n) && n >= 100 && n < 600) return n;
  const m = String(err?.message || '').match(/\b(4\d\d|5\d\d)\b/);
  return m ? Number(m[1]) : 0;
}

function failAndCool(model: string, slotId: string, err: any, fallbackReason = '') {
  const st = statusOf(err);
  const scope = st === 401 || st === 402 || st === 403 ? 'key' : 'model';
  const reason = reasonFor(st, String(err?.message || ''), fallbackReason || (err?.name === 'AbortError' ? 'Aborted / hard timeout' : 'Connection error'));
  if (st !== 413) markFail('gemini', model, slotId, st, reason, scope);
  if (scope === 'key' && slotId !== 'gemini:x') chainCooldowns.coolForHttpStatus(slotId, st);
  return { st, scope, reason };
}

const PATCHED = Symbol.for('lz.geminiChain');

export function chainGenAI<T extends { models: any }>(ai: T, apiKey: string, chainName = 'gemini-sdk'): T {
  const models: any = (ai as any).models;
  if (!models || models[PATCHED]) return ai;
  const slotId = geminiSlotIdFor(apiKey);
  const origGen = models.generateContent.bind(models);
  const origStream = typeof models.generateContentStream === 'function' ? models.generateContentStream.bind(models) : null;

  async function runChain<R>(params: any, call: (p: any) => Promise<R>): Promise<R> {
    if (!params || !isGeminiTextModel(params.model)) return call(params);
    let lastErr: any = null;
    let pending: { from: string; reason: string; detectedAt: number; detectMs: number } | null = null;
    for (const model of GEMINI_CHAIN_IDS) {
      if (!isAvailable('gemini', model, slotId)) continue;
      const t0 = Date.now();
      if (pending) {
        recordFailover({ chain: chainName, from: pending.from, to: `gemini/${model}`, reason: pending.reason, detectMs: pending.detectMs, switchMs: t0 - pending.detectedAt });
        pending = null;
      }
      try {
        // Thinking levels differ per model (e.g. 3.8-flash rejects MINIMAL): let each chain model use its default.
        const config = params.config && params.config.thinkingConfig ? (({ thinkingConfig: _t, ...rest }) => rest)(params.config) : params.config;
        const out = await call({ ...params, model, ...(config ? { config } : {}) });
        markOk('gemini', model, slotId, Date.now() - t0);
        return out;
      } catch (err: any) {
        if (params?.config?.abortSignal?.aborted && statusOf(err) === 0) throw err; // caller cancelled: not a model failure
        lastErr = err;
        const det = Date.now();
        const f = failAndCool(model, slotId, err);
        pending = { from: `gemini/${model}`, reason: f.reason, detectedAt: det, detectMs: det - t0 };
        if (f.scope === 'key') break; // billing/auth: every model on this key fails the same way
      }
    }
    if (pending) recordFailover({ chain: chainName, from: pending.from, to: 'next chain (Stark)', reason: pending.reason, detectMs: pending.detectMs, switchMs: 0 });
    throw lastErr || Object.assign(new Error('All Gemini chain models are cooling down'), { status: 503 });
  }

  models.generateContent = (params: any) => runChain(params, origGen);
  if (origStream) {
    models.generateContentStream = (params: any) =>
      runChain(params, async (p: any) => {
        const gen = await origStream(p);
        const it = gen[Symbol.asyncIterator]();
        const first = await it.next(); // stream errors / empty streams surface here, before anything is emitted
        if (first.done) throw Object.assign(new Error('Empty response (no first chunk)'), { status: 500 });
        return (async function* () {
          yield first.value;
          while (true) {
            const n = await it.next();
            if (n.done) return;
            yield n.value;
          }
        })();
      });
  }
  models[PATCHED] = true;
  return ai;
}

/* ---------------- Gemini chain first, then the Lokizen 4.0 Stark chain (keyed providers) ---------------- */
import { streamKeyedAiChain, type ChainProviderId, type StreamChainOpts } from './aiKeyChain.ts';

/** Stark chain order (same hosts the Stark tier uses), placed after the four Gemini models. */
export const STARK_CHAIN_ORDER: ChainProviderId[] = ['groq', 'nvidia', 'cerebras', 'mistral', 'codestral', 'openrouter', 'anthropic', 'openai', 'together', 'fireworks', 'deepseek', 'sambanova', 'xai'];
export const GEMINI_THEN_STARK: ChainProviderId[] = ['gemini', ...STARK_CHAIN_ORDER];

export async function streamGeminiThenStark(opts: Omit<StreamChainOpts, 'providerOrder'> & { startAt?: string }) {
  const { startAt, ...rest } = opts;
  return streamKeyedAiChain({
    ...rest,
    providerOrder: GEMINI_THEN_STARK,
    modelOverrides: { ...(rest.modelOverrides || {}), gemini: geminiChainFromKey(startAt) },
    chainName: rest.chainName || 'gemini-then-stark',
  });
}

export async function callGeminiThenStark(opts: { messages: any[]; systemInstruction?: string; maxTokens?: number; temperature?: number; chainName?: string; startAt?: string; signal?: AbortSignal; totalTimeoutMs?: number }) {
  let text = '';
  const res = await streamGeminiThenStark({
    messages: opts.messages,
    systemInstruction: opts.systemInstruction,
    maxTokens: opts.maxTokens || 4096,
    temperature: opts.temperature ?? 0.4,
    purpose: 'quality',
    chainName: opts.chainName,
    startAt: opts.startAt,
    signal: opts.signal,
    totalTimeoutMs: opts.totalTimeoutMs ?? 90_000,
    onDelta: (d) => { text += d; },
  });
  return { ok: !!(res.ok && (res.text || text).trim()), text: res.text || text, providerId: res.providerId, model: res.model };
}
