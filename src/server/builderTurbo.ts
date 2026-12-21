/**
 * BUI-35 Builder turbo lanes (Lokizen Sites only).
 *
 * A pool of high-speed streaming lanes (one per key x model) that the website builder writes files on IN PARALLEL.
 * Every lane tracks its own per-minute token bucket (synced from the host's rate-limit headers), so a request is
 * only started when it fits, and the output size is fitted to what the bucket still holds. Dead lanes
 * (402/401/403/404/410) cool for 30 minutes, rate-limited lanes for the host's retry-after, hanging lanes for 60 s.
 * Hedged start (no first token after `hedgeMs` -> a second lane starts beside it, first to stream wins) and a
 * mid-stream stall watchdog (`idleMs`) keep one slow host from holding a file.
 *
 * Separate from the chat chains (aiKeyChain.ts is untouched): chat keeps its order and models. The chat fast-lane
 * buckets are reserved by default (LZ_BUILDER_RESERVE) so builds never take the tokens light chat turns use.
 * Kill switch: LZ_BUILDER_TURBO=0. Lane overrides: LZ_BUILDER_GROQ_MODELS, LZ_BUILDER_GEMINI_MODELS.
 * Model/provider names never leave the server.
 *
 * Node 24 type stripping: no enums, no parameter properties.
 */

export interface TurboLane {
  id: string;
  host: 'groq' | 'gemini';
  url: string;
  key: string;
  envName: string;
  model: string;
  /** tokens per minute bucket (input + max_tokens must fit) */
  tpm: number;
  /** hard per-request output cap */
  maxOut: number;
  /** per-request input cap (tokens) */
  maxIn: number;
  busy: number;
  inflight: number;
  coolUntil: number;
  coolWhy: string;
  bucket: number;
  bucketAt: number;
  ok: number;
  fail: number;
  /** measured chars/s (EMA) */
  cps: number;
  ttft: number;
  rank: number;
}

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const DEFAULT_GROQ_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
const DEFAULT_GEMINI_MODELS = ['gemini-3-flash-preview', 'gemini-3.1-flash-lite-preview', 'gemini-4-hydrogen'];
/** env:model buckets the chat fast lane / primary chat Groq slot rely on; builds leave them alone. */
const DEFAULT_RESERVE = 'GROQ_FAST_API_KEY:qwen/qwen3.8-27b,GROQ_FAST_API_KEY:openai/gpt-oss-120b,GROQ_API_KEY:openai/gpt-oss-120b';

const TRACE = () => String(process.env.LZ_BUILDER_TRACE || '') === '1';
export const turboEnabled = () => String(process.env.LZ_BUILDER_TURBO ?? '1').trim() !== '0';
const estTokens = (s: string) => Math.ceil(String(s || '').length / 3.4);
const list = (v: string | undefined, d: string[]) => { const o = String(v || '').split(',').map((x) => x.trim()).filter(Boolean); return o.length ? o : d; };

function envKeys(prefix: string): Array<{ env: string; key: string }> {
  const out: Array<{ env: string; key: string }> = [];
  const names = [prefix, ...Array.from({ length: 9 }, (_, i) => `${prefix}_${i + 2}`)];
  for (const n of names) { const v = String(process.env[n] || '').trim(); if (v) out.push({ env: n, key: v }); }
  return out;
}

let lanes: TurboLane[] = [];
let lanesSig = '';
export function turboLanes(): TurboLane[] {
  const groq = [...envKeys('GROQ_API_KEY'), ...envKeys('GROQ_FAST_API_KEY')];
  const gem = [...envKeys('GEMINI_API_KEY'), ...envKeys('GOOGLE_API_KEY')];
  const gModels = list(process.env.LZ_BUILDER_GROQ_MODELS, DEFAULT_GROQ_MODELS);
  const mModels = list(process.env.LZ_BUILDER_GEMINI_MODELS, DEFAULT_GEMINI_MODELS);
  const reserve = new Set(list(process.env.LZ_BUILDER_RESERVE, DEFAULT_RESERVE.split(',')));
  const sig = [groq.map((k) => k.env + k.key.slice(-4)).join(), gem.map((k) => k.env + k.key.slice(-4)).join(), gModels.join(), mModels.join(), [...reserve].join()].join('|');
  if (sig === lanesSig) return lanes;
  const prev = new Map(lanes.map((l) => [l.id, l]));
  const seen = new Set<string>();
  const next: TurboLane[] = [];
  let rank = 0;
  const mk = (host: 'groq' | 'gemini', k: { env: string; key: string }, model: string, tpm: number, maxOut: number, maxIn: number) => {
    if (seen.has(k.key + model) || reserve.has(`${k.env}:${model}`)) return;
    seen.add(k.key + model);
    const id = `${host}:${k.env}:${model}`;
    const old = prev.get(id);
    next.push(old && old.key === k.key ? old : { id, host, url: host === 'groq' ? GROQ_URL : GEMINI_URL, key: k.key, envName: k.env, model, tpm, maxOut, maxIn, busy: 0, inflight: 0, coolUntil: 0, coolWhy: '', bucket: tpm, bucketAt: Date.now(), ok: 0, fail: 0, cps: host === 'groq' ? 1800 : 700, ttft: 1000, rank: rank++ });
  };
  // Model-major order so the first files spread across different keys.
  for (const model of gModels) for (const k of groq) mk('groq', k, model, Number(process.env.LZ_BUILDER_GROQ_TPM) || 8000, 7000, 6000);
  for (const model of mModels) for (const k of gem) mk('gemini', k, model, 1_000_000, 30_000, 200_000);
  lanes = next;
  lanesSig = sig;
  return lanes;
}

function bucketNow(l: TurboLane): number {
  const refill = ((Date.now() - l.bucketAt) / 60_000) * l.tpm;
  return Math.min(l.tpm, l.bucket + refill);
}
function spend(l: TurboLane, n: number) { l.bucket = bucketNow(l) - n; l.bucketAt = Date.now(); }
function parseDur(s: string | null): number {
  if (!s) return 0;
  const m = String(s).match(/(?:(\d+)m)?(?:([\d.]+)s)?(?:([\d.]+)ms)?/);
  if (!m) return 0;
  return (Number(m[1] || 0) * 60 + Number(m[2] || 0)) * 1000 + Number(m[3] || 0);
}
function cool(l: TurboLane, ms: number, why: string) { l.coolUntil = Math.max(l.coolUntil, Date.now() + ms); l.coolWhy = why; }

/** Output tokens a lane can give this request right now (0 = not now). */
function fit(l: TurboLane, inTok: number, wantOut: number, minOut: number): number {
  if (l.busy >= (l.host === 'gemini' ? 3 : 2) || Date.now() < l.coolUntil || inTok > l.maxIn) return 0;
  if (l.host === 'gemini') return Math.min(wantOut, l.maxOut);
  // a single request must fit the per-minute window (input + max_tokens), else 413
  wantOut = Math.min(wantOut, l.tpm - inTok - 300);
  if (wantOut < minOut) return 0;
  // Groq counts tokens actually used (max_tokens is not reserved), so a lane may run two streams while its
  // bucket still covers the expected usage; a small overshoot only delays the lane's next request.
  const expect = inTok + Math.min(wantOut, l.maxOut) * 0.8;
  if (bucketNow(l) - expect < -1200) return 0;
  if (l.busy && bucketNow(l) - expect < 0) return 0;
  return Math.min(wantOut, l.maxOut) >= minOut ? Math.min(wantOut, l.maxOut) : 0;
}
function score(l: TurboLane): number {
  // faster lanes first, groq before gemini at equal speed, fewer recent failures
  return l.cps / (1 + l.fail * 0.5) - l.ttft / 20;
}

export interface TurboOpts {
  system: string;
  user: string;
  /** desired output tokens (fitted per lane) */
  maxTokens: number;
  /** smallest acceptable output budget (default 1500) */
  minTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  onDelta?: (d: string) => void;
  hedgeMs?: number;
  idleMs?: number;
  /** wait this long for a lane to free up before giving up (default 90 s) */
  waitMs?: number;
  /** only lanes that can take a big prompt (e.g. edits of long files) */
  bigContext?: boolean;
}
export interface TurboResult { ok: boolean; text: string; finish: string; lane?: string; ms: number; error?: string }

const waiters: Array<{ at: number }> = [];
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res) => { const t = setTimeout(res, ms); signal?.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });

/** Whether any lane could ever take a prompt of this size. */
export function turboCanTake(inputChars: number): boolean {
  if (!turboEnabled()) return false;
  const t = Math.ceil(inputChars / 3.4) + 20;
  return turboLanes().some((l) => t <= l.maxIn && Date.now() >= l.coolUntil);
}

function pickLane(inTok: number, want: number, minOut: number, exclude: Set<string>): { lane: TurboLane; out: number } | null {
  let best: { lane: TurboLane; out: number; s: number } | null = null;
  for (const l of turboLanes()) {
    if (exclude.has(l.id)) continue;
    const out = fit(l, inTok, want, minOut);
    if (!out) continue;
    const s = score(l) + Math.min(out, want) / 50;
    if (!best || s > best.s) best = { lane: l, out, s };
  }
  return best ? { lane: best.lane, out: best.out } : null;
}

interface Attempt { at: number; lane: TurboLane; ctl: AbortController; text: string; first: number; done: Promise<void>; finish: string; err: string; status: number }

function startAttempt(lane: TurboLane, out: number, opts: TurboOpts, inTok: number, onFirst: (a: Attempt) => void, onChunk: (a: Attempt, d: string) => void): Attempt {
  const ctl = new AbortController();
  const a: Attempt = { at: Date.now(), lane, ctl, text: '', first: 0, done: Promise.resolve(), finish: '', err: '', status: 0 };
  lane.busy++;
  const expectTok = inTok + Math.round(out * 0.8);
  spend(lane, expectTok);
  lane.inflight += expectTok;
  const t0 = Date.now();
  const body: any = {
    model: lane.model,
    messages: [{ role: 'system', content: opts.system }, { role: 'user', content: opts.user }],
    max_tokens: out,
    temperature: opts.temperature ?? 0.4,
    stream: true,
  };
  if (lane.host === 'groq' && /gpt-oss/.test(lane.model)) body.reasoning_effort = 'low';
  if (lane.host === 'groq' && /qwen3/.test(lane.model)) body.reasoning_effort = 'none';
  a.done = (async () => {
    try {
      const r = await fetch(lane.url, { method: 'POST', headers: { Authorization: `Bearer ${lane.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
      a.status = r.status;
      const rem = Number(r.headers.get('x-ratelimit-remaining-tokens'));
      if (lane.host === 'groq' && Number.isFinite(rem) && r.headers.get('x-ratelimit-remaining-tokens') !== null) {
        const lim = Number(r.headers.get('x-ratelimit-limit-tokens'));
        if (Number.isFinite(lim) && lim > 0) lane.tpm = lim;
        lane.bucket = rem - (lane.inflight - expectTok); lane.bucketAt = Date.now();
      }
      if (!r.ok || !r.body) {
        const txt = await r.text().catch(() => '');
        a.err = `${r.status}`;
        if ([401, 402, 403, 404, 410].includes(r.status)) cool(lane, 30 * 60_000, `http ${r.status}`);
        else if (r.status === 429) { const ra = Number(r.headers.get('retry-after')); cool(lane, Math.max(2000, Math.min(15 * 60_000, (Number.isFinite(ra) && ra > 0 ? ra * 1000 : parseDur(r.headers.get('x-ratelimit-reset-tokens')) || 20_000))), 'rate'); if (/per day|TPD|RPD/i.test(txt)) cool(lane, 30 * 60_000, 'daily'); }
        else if (r.status === 413) { lane.bucket = 0; lane.bucketAt = Date.now(); }
        else cool(lane, 20_000, `http ${r.status}`);
        lane.fail++;
        return;
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let k: number;
        while ((k = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1);
          if (!line.startsWith('data:')) continue;
          const d = line.slice(5).trim();
          if (d === '[DONE]') continue;
          let j: any; try { j = JSON.parse(d); } catch { continue; }
          const ch = j?.choices?.[0];
          const c = String(ch?.delta?.content || '');
          if (ch?.finish_reason) a.finish = String(ch.finish_reason);
          if (c) {
            if (!a.first) { a.first = Date.now(); lane.ttft = lane.ttft * 0.6 + (a.first - t0) * 0.4; onFirst(a); }
            a.text += c;
            onChunk(a, c);
          }
        }
      }
      if (!a.finish) a.finish = 'stop';
      const gen = (Date.now() - (a.first || t0)) / 1000;
      if (a.text.length > 400 && gen > 0.3) lane.cps = lane.cps * 0.6 + (a.text.length / gen) * 0.4;
      lane.ok++; lane.fail = Math.max(0, lane.fail - 1);
      // true up the bucket with what was really used
      const used = inTok + estTokens(a.text);
      lane.bucket = Math.min(lane.tpm, bucketNow(lane) + (expectTok - used)); lane.bucketAt = Date.now();
    } catch (e: any) {
      if (!a.err) a.err = ctl.signal.aborted ? 'aborted' : String(e?.message || e).slice(0, 120);
      if (!ctl.signal.aborted) { lane.fail++; cool(lane, 15_000, 'net'); }
    } finally {
      lane.busy = Math.max(0, lane.busy - 1);
      lane.inflight = Math.max(0, lane.inflight - expectTok);
    }
  })();
  return a;
}

/**
 * Stream one generation on the fastest free lane. Returns partial text with finish='stall' when the stream
 * went silent (caller continues from the tail), finish='length' when the output budget ran out.
 */
export async function turboGenerate(opts: TurboOpts): Promise<TurboResult> {
  const t0 = Date.now();
  if (!turboEnabled()) return { ok: false, text: '', finish: 'off', ms: 0, error: 'off' };
  const inTok = estTokens(opts.system) + estTokens(opts.user) + 20;
  const minOut = Math.min(opts.maxTokens, opts.minTokens ?? 1500);
  const hedgeMs = opts.hedgeMs ?? 2500;
  const idleMs = opts.idleMs ?? 6000;
  const waitUntil = t0 + (opts.waitMs ?? 90_000);
  const tried = new Set<string>();
  let lastErr = '';
  for (let round = 0; round < 6; round++) {
    if (opts.signal?.aborted) return { ok: false, text: '', finish: 'aborted', ms: Date.now() - t0, error: 'aborted' };
    // FIFO: requests get lanes in the order they asked (largest/earliest work first, no starvation)
    const ticket = { at: Date.now() };
    waiters.push(ticket);
    let p: { lane: TurboLane; out: number } | null = null;
    try {
    while (waiters[0] !== ticket && Date.now() < waitUntil && !opts.signal?.aborted) await sleep(40, opts.signal);
    p = pickLane(inTok, opts.maxTokens, minOut, tried);
    while (!p && Date.now() < waitUntil && !opts.signal?.aborted) {
      if (!turboLanes().some((l) => inTok <= l.maxIn && Date.now() >= l.coolUntil - 120_000 && !tried.has(l.id))) {
        // nothing even close to usable except lanes already tried: allow them again after a short pause
        if (tried.size) tried.clear(); else break;
      }
      await sleep(120, opts.signal);
      p = pickLane(inTok, opts.maxTokens, minOut, tried);
    }
    } finally { const i = waiters.indexOf(ticket); if (i >= 0) waiters.splice(i, 1); }
    if (!p) return { ok: false, text: '', finish: 'nolane', ms: Date.now() - t0, error: lastErr || 'no lane' };
    const attempts: Attempt[] = [];
    let winner: Attempt | null = null;
    let lastChunk = Date.now();
    const onFirst = (a: Attempt) => {
      if (winner) { if (winner !== a) a.ctl.abort(); return; }
      winner = a;
      for (const o of attempts) if (o !== a) o.ctl.abort();
    };
    const onChunk = (a: Attempt, d: string) => { if (a === winner) { lastChunk = Date.now(); opts.onDelta?.(d); } };
    const launch = (lp: { lane: TurboLane; out: number }) => { tried.add(lp.lane.id); attempts.push(startAttempt(lp.lane, lp.out, opts, inTok, onFirst, onChunk)); };
    launch(p);
    const onAbort = () => attempts.forEach((a) => a.ctl.abort());
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    let stalled = false;
    try {
      // wait loop: hedge + stall watchdog
      for (;;) {
        const allDone = await Promise.race([Promise.all(attempts.map((a) => a.done)).then(() => true), sleep(200).then(() => false)]);
        if (allDone) break;
        if (opts.signal?.aborted) break;
        const now = Date.now();
        if (!winner) {
          const newest = attempts[attempts.length - 1];
          const live = attempts.filter((a) => !a.err);
          if (attempts.length < 3 && (live.length === 0 || (now - newest.at > hedgeMs && waiters.length === 0))) {
            const h = pickLane(inTok, opts.maxTokens, minOut, tried);
            if (h) launch(h);
            else if (live.length === 0) break;
          }
          if (now - t0 > 45_000) { onAbort(); break; }
        } else if (now - lastChunk > idleMs) {
          stalled = true;
          cool((winner as Attempt).lane, 60_000, 'stall');
          (winner as Attempt).ctl.abort();
          break;
        }
      }
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
    }
    const w = winner as Attempt | null;
    if (TRACE()) console.log(`[builder-turbo] ${attempts.map((a) => `${a.lane.host}/${a.lane.model}#${a.lane.envName.slice(-2)} st=${a.status} ttft=${a.first ? a.first - a.at : -1} chars=${a.text.length} ${a.err || a.finish}${a === w ? ' WIN' : ''}`).join(' | ')} in=${inTok} ms=${Date.now() - t0}`);
    if (w && w.text) {
      return { ok: true, text: w.text, finish: stalled ? 'stall' : w.finish || 'stop', lane: w.lane.id, ms: Date.now() - t0 };
    }
    lastErr = attempts.map((a) => a.err).filter(Boolean).join(',') || lastErr;
  }
  return { ok: false, text: '', finish: 'failed', ms: Date.now() - t0, error: lastErr };
}

/** Ops snapshot (admin/debug only; never sent to end users). */
export function turboStatus() {
  return turboLanes().map((l) => ({ id: l.id.replace(/:[^:]*API_KEY[^:]*:/, ':#:'), busy: l.busy, cooling: Math.max(0, l.coolUntil - Date.now()), why: l.coolWhy, bucket: Math.round(bucketNow(l)), cps: Math.round(l.cps), ttft: Math.round(l.ttft), ok: l.ok, fail: l.fail }));
}
/** Number of lanes usable right now (used to size parallelism). */
export function turboCapacity(): number {
  return turboLanes().filter((l) => Date.now() >= l.coolUntil).length;
}
