/**
 * Fast hedged streaming for the public Developer API (Lokizen 4.0 Stark + Lokizen Code).  BUI-3 / BUI-9 (2026-11-26)
 *
 * Why: the generic keyed chain is strictly sequential with a 6s first-token timeout per candidate, so one
 * slow/limited host adds 6s+ before the next one is tried. Here we:
 *   1. order hosts fastest-first (static prior + live EWMA of first-token latency, failures penalised),
 *   2. start the best host, and if no first token arrives within `hedgeMs` start the next one in parallel
 *      (up to `maxParallel`), and immediately start the next one when a host fails,
 *   3. the first host to emit a token wins; the others are aborted.
 * Uses the existing key pools + cooldown tracker in aiKeyChain.ts (no new env, no storage writes).
 * Provider / model names never leave this module.
 */
import {
  buildProviderChainCandidates,
  streamKeyedProviderOnce,
  fitOutputTokens,
  estimatePromptTokens,
  chainCooldowns,
  type ChainCandidate,
  type ChainProviderId,
} from './aiKeyChain.ts';
import { GEMINI_CHAIN_IDS } from './geminiModels.ts';
import { isAvailable as healthAvailable } from './aiHealth.ts';

export type FastMode = 'stark' | 'code';

const PRIOR: Record<FastMode, ChainProviderId[]> = {
  stark: ['groq', 'cerebras', 'gemini', 'sambanova', 'mistral', 'openrouter', 'nvidia', 'xai', 'together', 'fireworks', 'deepseek', 'openai', 'anthropic', 'codestral'],
  code: ['groq', 'cerebras', 'codestral', 'gemini', 'mistral', 'sambanova', 'openrouter', 'xai', 'nvidia', 'together', 'fireworks', 'deepseek', 'openai', 'anthropic'],
};

/** Model choices per host for each public model (first = preferred). Unlisted hosts use their own default. */
const MODELS: Record<FastMode, Partial<Record<ChainProviderId, string[]>>> = {
  stark: {
    groq: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'],
    cerebras: ['gpt-oss-120b'],
    gemini: GEMINI_CHAIN_IDS,
    nvidia: ['z-ai/glm-5.3-flash', 'moonshotai/kimi-k3.1-pro'],
    mistral: ['mistral-small-latest'],
  },
  code: {
    groq: ['openai/gpt-oss-120b'],
    cerebras: ['gpt-oss-120b', 'qwen-3.8-27b'],
    codestral: ['codestral-latest'],
    gemini: GEMINI_CHAIN_IDS,
    mistral: ['codestral-latest', 'mistral-code-latest'],
    nvidia: ['moonshotai/kimi-k3.1-pro', 'z-ai/glm-5.3-flash'],
  },
};

type Stat = { ewma: number; fails: number; lastFailAt: number; n: number };
const stats = new Map<string, Stat>();
function statOf(id: string): Stat {
  let s = stats.get(id);
  if (!s) { s = { ewma: 0, fails: 0, lastFailAt: 0, n: 0 }; stats.set(id, s); }
  return s;
}
function recordOk(id: string, ttft: number) {
  const s = statOf(id);
  s.ewma = s.n ? s.ewma * 0.7 + ttft * 0.3 : ttft;
  s.n += 1;
  s.fails = Math.max(0, s.fails - 1);
}
function recordFail(id: string) {
  const s = statOf(id);
  s.fails = Math.min(s.fails + 1, 6);
  s.lastFailAt = Date.now();
}
export function getFastApiStats() {
  const out: Record<string, { avgFirstTokenMs: number; recentFails: number; samples: number }> = {};
  let i = 0;
  // anonymised: hosts are reported as lane-1, lane-2 … (never provider names)
  for (const [, s] of stats) out['lane-' + ++i] = { avgFirstTokenMs: Math.round(s.ewma), recentFails: s.fails, samples: s.n };
  return out;
}

function orderCandidates(mode: FastMode, cands: ChainCandidate[]): ChainCandidate[] {
  const prior = PRIOR[mode];
  const score = (id: ChainProviderId) => {
    const r = prior.indexOf(id);
    const base = (r >= 0 ? r : prior.length) * 350; // static prior: ~350ms per rank
    const s = stats.get(id);
    if (!s) return base;
    const recentFail = Date.now() - s.lastFailAt < 120_000 ? s.fails * 900 : 0;
    const learned = s.n ? s.ewma : 0;
    return base * 0.5 + learned + recentFail;
  };
  // first slot of every provider (fastest-first), then remaining slots in the same provider order
  const byProv = new Map<ChainProviderId, ChainCandidate[]>();
  for (const c of cands) {
    const arr = byProv.get(c.spec.id) || [];
    arr.push(c);
    byProv.set(c.spec.id, arr);
  }
  const provs = [...byProv.keys()].sort((a, b) => score(a) - score(b));
  const out: ChainCandidate[] = [];
  for (const p of provs) out.push(byProv.get(p)![0]);
  for (const p of provs) out.push(...byProv.get(p)!.slice(1));
  return out;
}

export interface FastStreamOpts {
  mode: FastMode;
  messages: any[]; // OpenAI-style, may include a system message
  maxTokens: number;
  temperature?: number;
  signal?: AbortSignal;
  onDelta: (d: string) => void;
  hedgeMs?: number;
  maxParallel?: number;
  firstTokenTimeoutMs?: number;
  totalTimeoutMs?: number;
  env?: Record<string, string | undefined>;
}
export interface FastStreamResult { ok: boolean; text: string; finishReason?: string; cutOff?: boolean; ttftMs?: number; lane?: number; tried: number }

export async function streamFastHedged(opts: FastStreamOpts): Promise<FastStreamResult> {
  const purpose = opts.mode === 'code' ? 'code' : 'quality';
  const all = orderCandidates(opts.mode, buildProviderChainCandidates({ purpose, env: opts.env }));
  const promptTokens = estimatePromptTokens(opts.messages);
  // expand into (candidate, model) attempts; only the first fitting model per candidate is used for racing
  const attempts: Array<{ c: ChainCandidate; model: string; max: number }> = [];
  for (const c of all) {
    const models = MODELS[opts.mode][c.spec.id] || [c.model];
    for (const m of models) {
      if (!healthAvailable(c.spec.id, m, c.slot.slotId)) continue; // BUI-11 shared cooldown registry
      const fitted = fitOutputTokens(c.spec.id, m, opts.maxTokens, promptTokens);
      if (fitted) { attempts.push({ c, model: m, max: fitted }); break; }
    }
  }
  const hedgeMs = opts.hedgeMs ?? 900;
  const maxParallel = Math.max(1, opts.maxParallel ?? 3);
  const started = Date.now();
  return await new Promise<FastStreamResult>((resolve) => {
    let next = 0;
    let active = 0;
    let winner = -1;
    let done = false;
    let ttftMs = 0;
    const ctls: AbortController[] = [];
    const onOuterAbort = () => { for (const c of ctls) c.abort(); finish({ ok: false, text: '', tried: next }); };
    if (opts.signal) {
      if (opts.signal.aborted) return resolve({ ok: false, text: '', tried: 0 });
      opts.signal.addEventListener('abort', onOuterAbort, { once: true });
    }
    let hedgeTimer: ReturnType<typeof setInterval> | null = null;
    const finish = (r: FastStreamResult) => {
      if (done) return;
      done = true;
      if (hedgeTimer) clearInterval(hedgeTimer);
      opts.signal?.removeEventListener('abort', onOuterAbort);
      resolve(r);
    };
    const launch = (): boolean => {
      if (done || winner >= 0 || next >= attempts.length) return false;
      const lane = next++;
      const a = attempts[lane];
      const ctl = new AbortController();
      ctls[lane] = ctl;
      active++;
      let first = false;
      const t0 = Date.now();
      streamKeyedProviderOnce({
        candidate: a.c,
        modelOverride: a.model,
        messages: opts.messages,
        maxTokens: opts.maxTokens,
        exactMaxTokens: a.max,
        temperature: opts.temperature,
        firstTokenTimeoutMs: opts.firstTokenTimeoutMs ?? 5000,
        totalTimeoutMs: opts.totalTimeoutMs ?? 90_000,
        signal: ctl.signal,
        onDelta: (d) => {
          if (done) return;
          if (winner < 0) {
            winner = lane;
            ttftMs = Date.now() - started;
            recordOk(a.c.spec.id, Date.now() - t0);
            ctls.forEach((c, i) => { if (i !== lane && c) c.abort(); });
            if (hedgeTimer) { clearInterval(hedgeTimer); hedgeTimer = null; }
          }
          if (winner === lane) { first = true; opts.onDelta(d); }
        },
      }).then((res) => {
        active--;
        if (winner === lane) {
          finish({ ok: !!res.text, text: res.text, finishReason: res.finishReason, cutOff: res.cutOff, ttftMs, lane, tried: next });
          return;
        }
        if (winner >= 0 || done) return; // loser aborted
        if (!first) {
          recordFail(a.c.spec.id);
          const st = Number(res.status) || 0;
          // BUI-11: model-level failures are cooled in the shared registry (6 min); only billing/auth cools the whole key.
          if (st === 401 || st === 402 || st === 403) chainCooldowns.coolForHttpStatus(a.c.slot.slotId, st, res.retryAfter);
        }
        if (!launch() && active === 0) finish({ ok: false, text: '', tried: next });
      }).catch(() => {
        active--;
        recordFail(a.c.spec.id);
        if (winner < 0 && !launch() && active === 0) finish({ ok: false, text: '', tried: next });
      });
      return true;
    };
    if (!launch()) return finish({ ok: false, text: '', tried: 0 });
    hedgeTimer = setInterval(() => {
      if (done || winner >= 0) return;
      if (active < maxParallel) launch();
    }, hedgeMs);
  });
}
