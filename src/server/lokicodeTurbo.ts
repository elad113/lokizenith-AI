import { lslEventErrors } from './lslEvents.ts';
/**
 * BUI-36 LokiCode Turbo: parallel sectioned generation across every hot key/model lane.
 *
 * Why: the old LokiCode path sent a 20-27k-char system prompt to one provider at a time
 * (Groq free tier = 8,000 tokens/min per key per model, so one request exhausted a lane),
 * then failed over strictly sequentially (3.2-6.8s per dead Groq key, Codestral, each Gemini
 * slot, ...) and finally landed on a ~9 lines/s backup whose 9.5s hard cap cut the code off.
 *
 * Turbo: a compact prompt, a ~0.5s plan, then N sections generated at the same time on
 * different lanes (Groq keys x models, Gemini keys, NVIDIA keys, Cerebras/SambaNova when funded),
 * hedged per section, streamed in order. Each finished section is syntax-checked on its own
 * while the others are still streaming (bad sections are regenerated at once), and the whole
 * file is checked by the real compiler when available (lslint / python ast / esbuild / g++ /
 * rustc / go / javac), with parallel per-section auto-repair.
 *
 * No provider or model names ever reach the client.
 */
import { pickLslTemplate, pythonFallback } from './lslTemplates.ts';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectProviderKeys } from './aiKeyChain.ts';
import { verifyGeneratedCodeFast } from '../utils/lokiCodeFastVerify.ts';
import { compactLslApiHint, findDegenerateLslRepetition, findUnknownLslFunctions, findUnknownLslIdentifiers, lslRepairHints, rewriteHallucinatedLslCalls } from '../utils/lslOfficialApi.ts';

type LaneKind = 'oai' | 'gemini';
interface Lane {
  id: string;
  kind: LaneKind;
  url: string;
  key: string;
  model: string;
  tier: number; // lower = preferred before any measurement
  extra?: Record<string, any>;
}
interface LaneHealth {
  cooledUntil: number;
  lps: number; // EWMA lines/s while streaming
  ttft: number; // EWMA first-token ms
  remainingTokens: number;
  tokensResetAt: number;
  inflight: number;
}

const health = new Map<string, LaneHealth>();
const H = (id: string): LaneHealth => {
  let h = health.get(id);
  if (!h) {
    h = { cooledUntil: 0, lps: 0, ttft: 0, remainingTokens: Infinity, tokensResetAt: 0, inflight: 0 };
    health.set(id, h);
  }
  return h;
};

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const NV_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';

function envKeys(names: string[]): string[] {
  const out: string[] = [];
  for (const n of names) {
    for (const v of String(process.env[n] || '').split(/[\s,;]+/)) {
      const k = v.trim();
      if (k.length > 12 && !out.includes(k)) out.push(k);
    }
  }
  return out;
}
const safe = (fn: () => string[]): string[] => {
  try { return fn(); } catch { return []; }
};

let laneCache: { at: number; lanes: Lane[] } | null = null;
export function collectTurboLanes(): Lane[] {
  if (laneCache && Date.now() - laneCache.at < 30_000) return laneCache.lanes;
  const lanes: Lane[] = [];
  const groq = [...safe(() => collectProviderKeys('groq' as any))];
  for (const k of envKeys(['GROQ_FAST_API_KEY'])) if (!groq.includes(k)) groq.push(k);
  groq.forEach((key, i) => {
    lanes.push({ id: `g${i}:20b`, kind: 'oai', url: GROQ_URL, key, model: 'openai/gpt-oss-20b', tier: 1, extra: { reasoning_effort: 'low' } });
    lanes.push({ id: `g${i}:120b`, kind: 'oai', url: GROQ_URL, key, model: 'openai/gpt-oss-120b', tier: 2, extra: { reasoning_effort: 'low' } });
    lanes.push({ id: `g${i}:q`, kind: 'oai', url: GROQ_URL, key, model: 'qwen/qwen3.8-27b', tier: 2, extra: { reasoning_effort: 'none' } });
  });
  safe(() => collectProviderKeys('cerebras' as any)).forEach((key, i) => {
    lanes.push({ id: `c${i}`, kind: 'oai', url: 'https://api.cerebras.ai/v1/chat/completions', key, model: 'gpt-oss-120b', tier: 0, extra: { reasoning_effort: 'low' } });
  });
  safe(() => collectProviderKeys('sambanova' as any)).forEach((key, i) => {
    lanes.push({ id: `s${i}`, kind: 'oai', url: 'https://api.sambanova.ai/v1/chat/completions', key, model: 'gpt-oss-120b', tier: 1, extra: { reasoning_effort: 'low' } });
  });
  envKeys(['GEMINI_API_KEY', ...Array.from({ length: 10 }, (_, i) => `GEMINI_API_KEY_${i + 1}`)]).forEach((key, i) => {
    lanes.push({ id: `m${i}`, kind: 'gemini', url: 'gemini-3.1-flash-lite', key, model: 'gemini-3.1-flash-lite', tier: 3 });
  });
  const nv = [...safe(() => collectProviderKeys('nvidia' as any))];
  for (const k of envKeys(['NVIDIA_FAST_API_KEY'])) if (!nv.includes(k)) nv.push(k);
  nv.forEach((key, i) => {
    lanes.push({ id: `n${i}`, kind: 'oai', url: NV_URL, key, model: 'nvidia/nemotron-3.5-lightning-30b-a3b', tier: 4, extra: { chat_template_kwargs: { enable_thinking: false } } });
  });
  laneCache = { at: Date.now(), lanes };
  return lanes;
}

function laneScore(l: Lane): number {
  const h = H(l.id);
  // Unknown lanes get a tier-based guess; measured lanes use real lines/s.
  const guess = [180, 110, 60, 55, 28][Math.min(4, l.tier)] || 25;
  const lps = h.lps || guess;
  return lps / (1 + h.inflight * 0.9);
}

function hotLanes(needTokens: number, exclude: Set<string> = new Set()): Lane[] {
  const now = Date.now();
  return collectTurboLanes()
    .filter((l) => {
      if (exclude.has(l.id)) return false;
      const h = H(l.id);
      if (h.cooledUntil > now) return false;
      if (h.tokensResetAt > now && h.remainingTokens < needTokens) return false;
      return true;
    })
    .sort((a, b) => laneScore(b) - laneScore(a));
}

/** Pick the best lane, spreading across different keys first. */
function pickLane(needTokens: number, exclude: Set<string>, usedKeys: Map<string, number>, lang = ''): Lane | null {
  const cands = hotLanes(needTokens, exclude);
  if (!cands.length) return null;
  let best: Lane | null = null;
  let bestScore = -1;
  for (const l of cands) {
    // BUI-50: the small 20b model writes LSL that rarely compiles (functions inside states, ternaries, invented calls);
    // it is the last choice for LSL so a repair round is not needed in the first place.
    const weak = lang === 'lsl' && /:20b$/.test(l.id) ? 0.2 : 1;
    const s = (laneScore(l) * weak) / (1 + (usedKeys.get(l.key) || 0) * 0.6);
    if (s > bestScore) { best = l; bestScore = s; }
  }
  if (best) usedKeys.set(best.key, (usedKeys.get(best.key) || 0) + 1);
  return best;
}

function parseResetMs(v: string | null): number {
  if (!v) return 60_000;
  // Groq style: "7.66s", "1m2.5s", "350ms"
  let ms = 0;
  const m = v.match(/(?:(\d+)m(?!s))?(?:([\d.]+)s)?(?:([\d.]+)ms)?/);
  if (m) ms = (Number(m[1] || 0) * 60 + Number(m[2] || 0)) * 1000 + Number(m[3] || 0);
  return ms > 0 ? ms : 60_000;
}

function coolLane(l: Lane, status: number, retryAfter?: string | null) {
  const h = H(l.id);
  let ms = 20_000;
  if (status === 402 || status === 401 || status === 403) ms = 30 * 60_000;
  else if (status === 404) ms = 60 * 60_000;
  else if (status === 429) ms = retryAfter ? Math.max(3000, Number(retryAfter) * 1000 || 60_000) : 60_000;
  h.cooledUntil = Date.now() + ms;
  // a dead key is dead for every model on it
  if (status === 401 || status === 402 || status === 403) {
    for (const o of collectTurboLanes()) if (o.key === l.key) H(o.id).cooledUntil = h.cooledUntil;
  }
}

export interface LaneStreamResult {
  ok: boolean;
  status: number;
  text: string;
  firstMs: number;
  totalMs: number;
  lane: string;
}

/** Stream one chat completion on one lane. Never throws. */
export async function streamLane(
  lane: Lane,
  system: string,
  user: string,
  maxTokens: number,
  onDelta: (t: string) => void,
  signal: AbortSignal,
  temperature = 0.15
): Promise<LaneStreamResult> {
  const t0 = Date.now();
  const h = H(lane.id);
  h.inflight += 1;
  let text = '';
  let firstMs = 0;
  let status = 0;
  const push = (t: string) => {
    if (!t) return;
    if (!firstMs) firstMs = Date.now() - t0;
    text += t;
    onDelta(t);
  };
  try {
    let res: Response;
    if (lane.kind === 'gemini') {
      res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${lane.model}:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': lane.key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: user }] }],
            generationConfig: { maxOutputTokens: Math.max(1, Math.round(maxTokens)), temperature, thinkingConfig: { thinkingLevel: 'minimal' } },
          }),
          signal,
        }
      );
    } else {
      res = await fetch(lane.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lane.key}`, 'User-Agent': 'lokizenith-lokicode/1.0' },
        body: JSON.stringify({
          model: lane.model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          max_tokens: Math.max(1, Math.round(maxTokens)),
          temperature,
          stream: true,
          ...(lane.extra || {}),
        }),
        signal,
      });
    }
    status = res.status;
    const remTok = res.headers.get('x-ratelimit-remaining-tokens');
    if (remTok != null) {
      h.remainingTokens = Number(remTok);
      h.tokensResetAt = Date.now() + parseResetMs(res.headers.get('x-ratelimit-reset-tokens'));
    }
    if (!res.ok || !res.body) {
      if (status === 400 && process.env.LZ_LANE_DEBUG === '1') { try { console.warn(`[lane400] ${lane.id} ${lane.model} ${(await res.text()).slice(0, 300)}`); } catch {} }
      coolLane(lane, status, res.headers.get('retry-after'));
      try { await res.body?.cancel(); } catch {}
      return { ok: false, status, text: '', firstMs: 0, totalMs: Date.now() - t0, lane: lane.id };
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let errored = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const d = line.slice(5).trim();
        if (!d || d === '[DONE]') continue;
        let j: any;
        try { j = JSON.parse(d); } catch { continue; }
        if (j.error) {
          errored = true;
          // Groq sometimes wraps plain code as a bogus tool call: salvage the generation.
          const fg = String(j.error.failed_generation || '');
          if (fg && !text) {
            const m = fg.match(/"arguments"\s*:\s*([\s\S]*)\}\s*$/);
            let body = m ? m[1] : fg;
            try { const p = JSON.parse(body); body = typeof p === 'string' ? p : String(p?.code || p?.content || body); } catch {}
            push(body);
          }
          continue;
        }
        if (lane.kind === 'gemini') {
          const parts = j?.candidates?.[0]?.content?.parts || [];
          for (const p of parts) if (p && typeof p.text === 'string' && !p.thought) push(p.text);
        } else {
          const c = j?.choices?.[0]?.delta?.content;
          if (typeof c === 'string') push(c);
        }
      }
    }
    const totalMs = Date.now() - t0;
    if (text) {
      const lines = text.split('\n').length;
      const streamSec = Math.max(0.05, (totalMs - firstMs) / 1000);
      const lps = lines / streamSec;
      if (lines > 20) h.lps = h.lps ? h.lps * 0.6 + lps * 0.4 : lps;
      h.ttft = h.ttft ? h.ttft * 0.6 + firstMs * 0.4 : firstMs;
    } else if (errored) {
      h.cooledUntil = Date.now() + 15_000;
    }
    return { ok: !!text, status, text, firstMs, totalMs, lane: lane.id };
  } catch (e: any) {
    if (e?.name !== 'AbortError' && !signal.aborted) H(lane.id).cooledUntil = Date.now() + 15_000;
    return { ok: !!text, status: status || 0, text, firstMs, totalMs: Date.now() - t0, lane: lane.id };
  } finally {
    h.inflight = Math.max(0, h.inflight - 1);
  }
}

/* ------------------------------------------------------------------ */
/* Prompts                                                             */
/* ------------------------------------------------------------------ */

const LANG_NAMES: Record<string, string> = {
  python: 'Python 3', javascript: 'JavaScript (Node.js, ES modules)', typescript: 'TypeScript', cpp: 'C++20',
  java: 'Java 21', csharp: 'C# 12 (.NET 8)', go: 'Go 1.22', rust: 'Rust 2021', html: 'HTML5 + CSS + JavaScript',
  matlab: 'MATLAB', lsl: 'LSL (Linden Scripting Language, Second Life / OpenSimulator, LSL2/Mono)',
};

const LSL_RULES = [
  'Eureka World / OpenSimulator: use portable LSL. Never assume OSSL is enabled. Correlate dataserver and HTTP replies by request key, bound queues and multiplex concurrent deadlines on one timer. Test owner change, re-rez, timeout and simultaneous touches.',
  'LSL RULES (strict, the script is checked by an LSL compiler):',
  '- Types only: integer, float, string, key, vector, rotation, list. No bool, no arrays, no classes, no structs.',
  '- Only real documented ll* functions and events from the Second Life wiki. Never invent ll* names (e.g. no llDialogClose, llStringToInteger, llSleepMs).',
  '- Convert with casts: (integer)str, (string)i, (float)s, (key)s. Lists: llList2String/llList2Integer/llList2Key/llGetListLength/llListFindList.',
  '- NO break, continue, switch/case, ternary ?:, ++ on list items, or do-while with break. Use flags or return.',
  '- Global variables and user functions are declared at global scope BEFORE `default {`. Never define functions inside a state.',
  '- User function syntax: `integer add(integer a, integer b) { return a + b; }` (no `function` keyword, no void keyword: omit the return type for void).',
  '- Event handlers only inside states: state_entry(), touch_start(integer n), listen(integer ch, string name, key id, string msg), timer(), on_rez(integer p), changed(integer c), dataserver(key q, string data), http_response(key r, integer s, list m, string b), sensor(integer n), no_sensor(), attach(key id), run_time_permissions(integer p), link_message(integer s, integer n, string str, key id).',
  '- Use a key-derived negative dialog channel, llListenRemove the old handle before llListen, and llSetTimerEvent(0.0) on cleanup.',
  '- Avatar position/rotation: llList2Vector(llGetObjectDetails(id, [OBJECT_POS]), 0) / llList2Rot(llGetObjectDetails(id, [OBJECT_ROT]), 0) (there is no llGetAgentPos). Distance: llVecDist(a, b). Dot product: a * b (there is no llVecDot). Follow/move: llMoveToTarget(pos, 0.3) or llSetRegionPos for non-physical.',
  '- llSensor(name, id, type, range, arc) takes exactly 5 args (type AGENT or AGENT_BY_LEGACY_NAME, PASSIVE, ACTIVE, SCRIPTED); llSensorRepeat adds a 6th rate arg. Event handlers never return a value.',
  '- Never invent constants. Particles: only official PSYS_PART_* / PSYS_SRC_* keys (see the example). Vehicles: only official VEHICLE_* params. Do not pad with numbered fake names.',
].join('\n');

function compactSystem(lang: string, comments: boolean, prompt = ''): string {
  const name = LANG_NAMES[lang] || lang;
  return [
    `You are LokiCode, an expert ${name} engineer inside lokizenith.com. You write complete, production-quality, compilable code.`,
    'Rules: no placeholders, no TODOs, no "..." elisions, no invented libraries or APIs; standard library only unless the user asks otherwise.',
    comments ? 'Add short comments where intent is not obvious.' : 'Minimal comments.',
    'Comments are short factual notes about the code. NEVER think out loud in comments (no "Actually", "Wait", "Hmm", "No.", "Let me", "But then", alternatives or self-corrections). Decide first, then write only the final code. Never end the file with comments.',
    'Size the code to the task: write only as much as the request needs. Do not pad, repeat, invent filler constants, or stretch the file to a line count.',
    'Output raw code only: no markdown fences, no prose before or after.',
    lang === 'lsl' ? LSL_RULES + '\n' + compactLslApiHint(prompt) : '',
  ].filter(Boolean).join('\n');
}

interface PlanSection { title: string; spec: string; lines: number }

function containerRules(lang: string, idx: number, n: number): string {
  const first = idx === 0;
  const last = idx === n - 1;
  switch (lang) {
    case 'java':
      return first
        ? 'Section 1 starts with all `import` lines the whole file needs, then defines its types as top-level NON-public classes/interfaces/records/enums.'
        : last
          ? 'This LAST section defines `public class Main` with `public static void main(String[] args)` that demonstrates everything. Any import you need goes on the first lines (it will be hoisted).'
          : 'Define only top-level NON-public classes/interfaces/records/enums (no package, no public class). Any import you need goes on the first lines (it will be hoisted).';
    case 'csharp':
      return first
        ? 'Section 1 starts with every `using` directive the file needs, then defines its types (no namespace block, file-scoped code only).'
        : last
          ? 'This LAST section defines `public static class Program` with `public static void Main(string[] args)` demonstrating everything. Any `using` goes on the first lines (hoisted).'
          : 'Define only top-level types (no namespace block). Any `using` goes on the first lines (hoisted).';
    case 'go':
      return first
        ? 'Section 1 starts with `package main` and ONE import block with every package the whole file uses, then its types/functions.'
        : last
          ? 'This LAST section defines `func main()` demonstrating everything. Do not write `package`. If you need an import write it as a single `import "pkg"` line at the top (it will be merged).'
          : 'Do not write `package`. If you need an import write it as `import "pkg"` lines at the top (merged into the main import block).';
    case 'rust':
      return last ? 'This LAST section defines `fn main()` demonstrating everything.' : 'Top-level items only (use, struct, enum, trait, impl, fn). No fn main.';
    case 'cpp':
      return first
        ? 'Section 1 has every #include the file needs, `using` declarations, constants and forward declarations of ALL classes and free functions listed in the plan.'
        : last
          ? 'This LAST section defines `int main()` demonstrating everything.'
          : 'Define only the classes/functions of this section (they may use anything from earlier sections). No main.';
    case 'python':
      return first
        ? 'Section 1 starts with a module docstring and every import the file needs.'
        : last
          ? 'This LAST section ends with `def main()` and `if __name__ == "__main__": main()`.'
          : 'Top-level classes/functions only. No main guard.';
    case 'javascript':
    case 'typescript':
      return first
        ? 'Section 1 starts with every import the file needs plus shared constants and types.'
        : last
          ? 'This LAST section contains the entry point / demo that runs everything at the end of the file.'
          : 'Top-level classes/functions only.';
    case 'lsl':
      return last
        ? 'This LAST section is the `default { ... }` state with all event handlers (and any extra states). Do NOT declare global variables or functions here; use those from earlier sections.'
        : first
          ? 'Section 1 contains ONLY the header comment, configuration constants and ALL global variables of the script (no functions, no states).'
          : 'This section contains ONLY global user-defined functions (no globals, no states, no `default`).';
    case 'matlab':
      return first
        ? 'Section 1 is the main script body that runs everything (no function definitions).'
        : 'This section contains only local `function ... end` blocks.';
    case 'html':
      return '';
    default:
      return last ? 'This LAST section holds the entry point.' : '';
  }
}

function defaultPlan(lang: string, prompt: string, n: number): PlanSection[] {
  if (n <= 1) return [{ title: 'Complete program', spec: prompt.slice(0, 240), lines: 120 }];
  if (lang === 'html') {
    return [
      { title: 'CSS', spec: `Stylesheet (inside <style>) for: ${prompt}`, lines: 80 },
      { title: 'Markup', spec: `<body> markup (no <script>, no <style>) for: ${prompt}`, lines: 80 },
      { title: 'JavaScript', spec: `JavaScript (inside <script>) for: ${prompt}`, lines: 80 },
    ];
  }
  if (lang === 'lsl') {
    const parts: PlanSection[] = [
      { title: 'Configuration & globals', spec: 'constants and global variables', lines: 40 },
      { title: 'Helper functions', spec: 'global user functions', lines: 80 },
      { title: 'States', spec: 'default state and event handlers', lines: 80 },
    ];
    return n <= 3 ? parts : [parts[0], { title: 'Helper functions A', spec: 'menu/dialog helpers', lines: 60 }, { title: 'Helper functions B', spec: 'core logic helpers', lines: 60 }, parts[2]];
  }
  const titles = ['Imports, constants & core types', 'Core data model', 'Main logic', 'Services & utilities', 'Entry point, demo & tests'];
  const pick = titles.slice(0, Math.max(1, n - 1));
  if (n > 1) pick.push(titles[titles.length - 1]);
  return pick.slice(0, n).map((t) => ({ title: t, spec: t, lines: 80 }));
}

function parsePlan(raw: string, lang: string): PlanSection[] {
  const out: PlanSection[] = [];
  for (const line of String(raw || '').split('\n')) {
    const m = line.match(/^\s*(?:S|Section\s*)?(\d+)\s*[|:.)-]\s*([^|]{2,90})\|\s*(.+?)(?:\|\s*~?\s*(\d+)\s*(?:lines)?)?\s*$/i);
    if (m) out.push({ title: m[2].trim(), spec: m[3].trim(), lines: Math.min(440, Math.max(20, Number(m[4] || 80))) });
  }
  if (lang === 'html' && out.length !== 3) return [];
  return out.length >= 1 && out.length <= 8 ? out : [];
}

function planPrompt(lang: string, prompt: string, maxSections: number): string {
  const name = LANG_NAMES[lang] || lang;
  const shape =
    lang === 'html'
      ? 'Use exactly 3 sections in this order: S1 CSS (stylesheet), S2 Markup (body HTML with shared ids/classes), S3 JavaScript.'
      : lang === 'lsl'
        ? 'If you split: S1 = configuration + ALL global variables (exact names and types). Middle sections = global user functions (exact signatures). Last section = default state + event handlers. If you keep 1 section, write the complete script plan in S1.'
        : 'Single file, one namespace, standard library only. Each name is defined by exactly ONE section. If you split: S1 holds imports/constants/shared types and the last section holds the entry point. List every class, function signature and shared name.';
  return [
    `Plan a single-file ${name} program that fully answers this request:`,
    prompt,
    '',
    'Size the solution to the task. Write only as much as the request needs. Do not pad, repeat, invent filler constants, or stretch the file to a line count.',
    lang === 'html'
      ? shape
      : `Choose how many sections to use, at most ${maxSections}: use 1 section for a typical or small task (the whole file in one pass). Use 2+ only when the program is genuinely large and naturally splits into independent parts. ${shape}`,
    'Output ONLY lines in this exact format, nothing else:',
    'S1 | <title> | <exact names/signatures this section defines and what it does> | <approx lines>',
  ].join('\n');
}

function sectionPrompt(lang: string, prompt: string, plan: PlanSection[], idx: number): string {
  const name = LANG_NAMES[lang] || lang;
  const planTxt = plan.map((s, i) => `S${i + 1} | ${s.title} | ${s.spec} | ~${s.lines} lines`).join('\n');
  return [
    `USER REQUEST (${name}): ${prompt}`,
    '',
    `The program is ONE ${name} file written in ${plan.length} sections by parallel engineers. The shared plan:`,
    planTxt,
    '',
    `You write ONLY section S${idx + 1} ("${plan[idx].title}"). Write just the complete, correct code this section needs — no padding, no unused helpers, no repeating other sections.`,
    containerRules(lang, idx, plan.length),
    'Use the exact names and signatures from the plan. Do not re-define anything another section defines. Do not write other sections.',
    'Everything lives in ONE file and ONE namespace: refer to items of other sections directly by name (never through module paths like `lexer::` or `mod` blocks, never import local files). Standard library only, no third-party packages.',
    'Output raw code for your section only: no markdown fences, no explanations.',
  ].filter(Boolean).join('\n');
}

/* ------------------------------------------------------------------ */
/* Assembly helpers                                                    */
/* ------------------------------------------------------------------ */

export function stripFences(t: string): string {
  let s = String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  s = s.replace(/^\s*```[\w+#.-]*\s*\n?/, '');
  s = s.replace(/\n?```\s*$/, '');
  // a section must never contain a second fence
  s = s.replace(/^```[\w+#.-]*\s*$/gm, '');
  return s.replace(/\s+$/, '');
}

const IMPORT_RX: Record<string, RegExp> = {
  java: /^\s*import\s+[\w.*]+\s*;\s*$/,
  csharp: /^\s*using\s+[\w.]+\s*;\s*$/,
  python: /^(?:import\s+[\w., ]+|from\s+[\w.]+\s+import\s+[\w., *()]+)\s*$/,
  rust: /^use\s+[\w:{}, *]+;\s*$/,
  cpp: /^\s*#include\s*[<"][^>"]+[>"]\s*$/,
  javascript: /^import\s.+?from\s+['"][^'"]+['"];?\s*$|^import\s+['"][^'"]+['"];?\s*$/,
  typescript: /^import\s.+?from\s+['"][^'"]+['"];?\s*$|^import\s+['"][^'"]+['"];?\s*$/,
};

/** Hoist / merge / de-duplicate imports so independently written sections compile as one file. */
export function assembleSections(lang: string, sections: string[]): string {
  const parts = sections.map((s) => stripFences(s));
  if (lang === 'html') {
    const [css, markup, js] = [parts[0] || '', parts[1] || '', parts[2] || ''];
    const clean = (x: string, tag: string) => x.replace(new RegExp(`</?${tag}[^>]*>`, 'gi'), '').trim();
    const body = markup.replace(/<\/?(?:html|body|head)[^>]*>|<!DOCTYPE[^>]*>/gi, '').replace(/<script[\s\S]*?<\/script>/gi, '').trim();
    return `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n<title>LokiCode App</title>\n<style>\n${clean(css, 'style')}\n</style>\n</head>\n<body>\n${body}\n<script>\n${clean(js, 'script')}\n</script>\n</body>\n</html>`;
  }
  if (lang === 'go') {
    const imports = new Set<string>();
    const bodies = parts.map((p) => {
      let s = p.replace(/^\s*package\s+\w+\s*$/m, '');
      s = s.replace(/^\s*import\s*\(([\s\S]*?)\)\s*$/gm, (_m, inner: string) => {
        for (const l of inner.split('\n')) { const t = l.trim(); if (t && !t.startsWith('//')) imports.add(t); }
        return '';
      });
      s = s.replace(/^\s*import\s+((?:\w+\s+)?"[^"]+")\s*$/gm, (_m, one: string) => { imports.add(one.trim()); return ''; });
      return s.trim();
    });
    const imp = imports.size ? `import (\n${[...imports].sort().map((i) => '\t' + i).join('\n')}\n)\n\n` : '';
    return `package main\n\n${imp}${bodies.filter(Boolean).join('\n\n')}\n`;
  }
  const rx = IMPORT_RX[lang];
  if (!rx) return parts.filter(Boolean).join('\n\n') + '\n';
  const seen = new Set<string>();
  const hoisted: string[] = [];
  const bodies = parts.map((p, i) => {
    const keep: string[] = [];
    for (const line of p.split('\n')) {
      const balanced = (line.match(/\(/g) || []).length === (line.match(/\)/g) || []).length && !/[\\{,]\s*$/.test(line);
      if (balanced && rx.test(line)) {
        const k = line.trim();
        if (!seen.has(k)) { seen.add(k); hoisted.push(k); }
      } else keep.push(line);
    }
    return keep.join('\n').trim();
  });
  // Python: keep a leading module docstring above the imports
  let head = '';
  if (lang === 'python') {
    const m = bodies[0].match(/^(#!.*\n)?\s*("""[\s\S]*?"""|'''[\s\S]*?''')\s*\n?/);
    if (m) { head = m[0].trim() + '\n\n'; bodies[0] = bodies[0].slice(m[0].length).trim(); }
  }
  return `${head}${hoisted.join('\n')}${hoisted.length ? '\n\n' : ''}${bodies.filter(Boolean).join('\n\n')}\n`;
}


const HEADER_RX: Record<string, RegExp[]> = {
  lsl: [/^(?:integer|float|string|key|vector|rotation|list)\s+([A-Za-z_]\w*)\s*(?:=[^;]*)?;\s*(?:\/\/.*)?$/, /^(?:(?:integer|float|string|key|vector|rotation|list)\s+)?([A-Za-z_]\w*)\s*\([^;]*$/],
  javascript: [/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/, /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/],
  typescript: [/^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|interface|enum)\s+([A-Za-z_$][\w$]*)/, /^(?:export\s+)?(?:type)\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/, /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*[:=]/],
  java: [/^(?:(?:public|private|protected|static|final|abstract|sealed|non-sealed)\s+)*(?:class|interface|enum|record)\s+(\w+)/],
  csharp: [/^(?:(?:public|private|protected|internal|static|sealed|abstract|partial|readonly)\s+)*(?:class|interface|enum|record|struct)\s+(\w+)/],
  go: [/^func\s+(\w+)\s*[\[(]/, /^func\s+\(\s*\w*\s*\*?\s*(\w+(?:\[[^\]]*\])?)\s*\)\s*(\w+)\s*\(/, /^type\s+(\w+)\s/, /^(?:var|const)\s+(\w+)\s/],
  rust: [/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|const|static|type|union)\s+(\w+)/],
  cpp: [/^(?:template\s*<.*>\s*)?(?:class|struct|enum(?:\s+class)?|union)\s+(\w+)\s*(?:final\s*)?(?::[^;{]*)?(?:\{.*)?$/, /^(?:(?:static|inline|constexpr|virtual|extern)\s+)*[\w:<>,*&\s]+?[\s*&]+([\w:~]+)\s*(\([^;]*\))\s*(?:const\s*)?(?:noexcept\s*)?(?:->\s*[\w:<>*&]+\s*)?\{?\s*$/],
};
const NOT_NAMES = new Set(['if', 'for', 'while', 'switch', 'return', 'default', 'state', 'else', 'do', 'catch', 'main_loop']);

/**
 * Sections written in parallel sometimes both define the same helper or type.
 * Drop the duplicate top-level definitions (keep the most complete one) so the file compiles.
 */
export function dedupeDefinitions(lang: string, code: string): { code: string; removed: string[] } {
  const removed: string[] = [];
  if (lang === 'python') {
    const lines = code.split('\n');
    const blocks: Array<{ key: string; start: number; end: number }> = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/);
      if (!m) continue;
      let start = i;
      while (start > 0 && /^@/.test(lines[start - 1])) start--;
      let end = i + 1;
      while (end < lines.length && (lines[end].trim() === '' || /^[\s]/.test(lines[end]) || /^\)/.test(lines[end]))) end++;
      while (end > i + 1 && lines[end - 1].trim() === '') end--;
      blocks.push({ key: `${m[1]} ${m[2]}`, start, end });
    }
    const best = new Map<string, { start: number; end: number }>();
    for (const b of blocks) { const cur = best.get(b.key); if (!cur || b.end - b.start > cur.end - cur.start) best.set(b.key, b); }
    const drop = new Set<number>();
    for (const b of blocks) {
      const keep = best.get(b.key)!;
      if (keep.start !== b.start) { removed.push(b.key); for (let k = b.start; k < b.end; k++) drop.add(k); }
    }
    if (!drop.size) return { code, removed };
    if (lang === 'python' && main_guard_count(lines) > 1) {
      // keep only the last `if __name__ == "__main__":` block
    }
    return { code: lines.filter((_, k) => !drop.has(k)).join('\n'), removed };
  }
  const rxs = HEADER_RX[lang];
  if (!rxs) return { code, removed };
  // scan once: depth at the start of every line, ignoring strings and comments
  const lineStarts: number[] = [0];
  for (let k = 0; k < code.length; k++) if (code[k] === '\n') lineStarts.push(k + 1);
  const depthAt: number[] = new Array(lineStarts.length).fill(0);
  const closeOf = new Map<number, number>(); // index of '{' -> index of matching '}'
  {
    let depth = 0;
    let li = 0;
    const stack: number[] = [];
    let i = 0;
    const s = code;
    while (i < s.length) {
      while (li < lineStarts.length && lineStarts[li] <= i) { depthAt[li] = depth; li++; }
      const ch = s[i];
      const nx = s[i + 1];
      if (ch === '/' && nx === '/') { while (i < s.length && s[i] !== '\n') i++; continue; }
      if (ch === '/' && nx === '*') { i += 2; while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++; i += 2; continue; }
      if (ch === '"' || ch === '`' || (ch === "'" && lang !== 'rust')) {
        const q = ch; i++;
        while (i < s.length && s[i] !== q) { if (s[i] === '\\') i++; else if (s[i] === '\n' && q !== '`') break; i++; }
        i++; continue;
      }
      if (ch === '{') { stack.push(i); depth++; }
      else if (ch === '}') { const o = stack.pop(); if (o != null) closeOf.set(o, i); depth = Math.max(0, depth - 1); }
      i++;
    }
    while (li < lineStarts.length) { depthAt[li] = depth; li++; }
  }
  const lines = code.split('\n');
  const blocks: Array<{ key: string; start: number; end: number }> = [];
  for (let li = 0; li < lines.length; li++) {
    if (depthAt[li] !== 0) continue;
    const t = lines[li].trim();
    if (!t || (lang !== 'lsl' && /;\s*$/.test(t) && !/[{=]/.test(t))) continue; // forward declarations stay
    let key = '';
    for (const rx of rxs) {
      const m = t.match(rx);
      if (m) {
        const name = m[1];
        if (NOT_NAMES.has(name)) break;
        key = lang === 'cpp' && m[2] ? `${name}${m[2].replace(/\s+/g, '')}` : lang === 'go' && m[2] ? `${m[1]}.${m[2]}` : `${rx.source.slice(0, 12)}:${name}`;
        break;
      }
    }
    if (!key) continue;
    // block end: matching brace of the first '{' at/after this line before a ';' at depth 0, else the statement end
    const startIdx = lineStarts[li];
    let j = startIdx;
    let endIdx = -1;
    while (j < code.length) {
      const c = code[j];
      if (c === '{') { const close = closeOf.get(j); if (close == null) break; endIdx = close; break; }
      if (c === ';' ) { endIdx = j; break; }
      if (c === '\n' && j > startIdx && lang === 'go' && /^(?:type|var|const)\s/.test(t) && !/[({]\s*$/.test(t)) { endIdx = j - 1; break; }
      j++;
    }
    if (endIdx < 0) continue;
    let k = endIdx + 1;
    while (k < code.length && (code[k] === ';' || code[k] === ' ')) k++;
    let endLine = li;
    while (endLine + 1 < lineStarts.length && lineStarts[endLine + 1] <= endIdx) endLine++;
    blocks.push({ key, start: li, end: endLine + 1 });
  }
  const best = new Map<string, { start: number; end: number }>();
  for (const b of blocks) { const cur = best.get(b.key); if (!cur || b.end - b.start > cur.end - cur.start) best.set(b.key, b); }
  const drop = new Set<number>();
  for (const b of blocks) {
    const keep = best.get(b.key)!;
    if (keep.start !== b.start) {
      removed.push(b.key.replace(/^.*:/, ''));
      for (let x = b.start; x < b.end; x++) drop.add(x);
    }
  }
  if (!drop.size) return { code, removed };
  return { code: lines.filter((_, x) => !drop.has(x)).join('\n').replace(/\n{4,}/g, '\n\n\n'), removed };
}
function main_guard_count(lines: string[]): number { return lines.filter((l) => /^if __name__ == ['"]__main__['"]/.test(l)).length; }

/** Cheap per-section syntax check that works on one section in isolation (runs while others stream). */
function sectionSelfCheck(lang: string, code: string): string[] {
  if (!code.trim()) return ['empty section'];
  if (lang === 'python' || lang === 'javascript' || lang === 'typescript') {
    const v = verifyGeneratedCodeFast(lang, code);
    return v.errors.slice(0, 4);
  }
  if (lang === 'html' || lang === 'matlab') return [];
  // brace languages: delimiter balance outside strings/comments
  const errs: string[] = [];
  const stack: Array<{ c: string; line: number }> = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let line = 1;
  let i = 0;
  const s = code;
  while (i < s.length) {
    const ch = s[i];
    const nx = s[i + 1];
    if (ch === '\n') { line++; i++; continue; }
    if (ch === '/' && nx === '/') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (ch === '/' && nx === '*') { i += 2; while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) { if (s[i] === '\n') line++; i++; } i += 2; continue; }
    if (ch === '"' || (ch === "'" && lang !== 'rust')) {
      const q = ch; i++;
      while (i < s.length && s[i] !== q) { if (s[i] === '\\') i++; if (s[i] === '\n') { if (q === "'") break; line++; } i++; }
      i++; continue;
    }
    if (ch === '`' && lang === 'go') { i++; while (i < s.length && s[i] !== '`') { if (s[i] === '\n') line++; i++; } i++; continue; }
    if (ch === '(' || ch === '[' || ch === '{') stack.push({ c: ch, line });
    else if (ch === ')' || ch === ']' || ch === '}') {
      const top = stack.pop();
      if (!top || top.c !== pairs[ch]) { errs.push(`Line ${line}: unmatched '${ch}'`); break; }
    }
    i++;
  }
  if (!errs.length && stack.length) errs.push(`Line ${stack[stack.length - 1].line}: unclosed '${stack[stack.length - 1].c}'`);
  return errs;
}

/* ------------------------------------------------------------------ */
/* Real compiler checks (async, never block the event loop)            */
/* ------------------------------------------------------------------ */

const which = (() => {
  const cache = new Map<string, string>();
  return (bin: string, extra: string[] = []): string => {
    if (cache.has(bin)) return cache.get(bin)!;
    let found = '';
    const dirs = [...extra, ...(process.env.PATH || '').split(':'), '/usr/local/bin', '/usr/bin', path.join(process.cwd(), 'bin')];
    for (const d of dirs) {
      const p = path.join(d, bin);
      try { fs.accessSync(p, fs.constants.X_OK); found = p; break; } catch {}
    }
    cache.set(bin, found);
    return found;
  };
})();

function run(cmd: string, args: string[], cwd: string, timeoutMs: number, env?: Record<string, string>): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, maxBuffer: 2_000_000, env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: cwd, ...(env || {}) } }, (err: any, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: `${stdout || ''}${stderr || ''}` });
    });
  });
}

export interface RealCheck { tool: string; ran: boolean; errors: Array<{ line: number; msg: string }>; ms: number }

export async function realCompileCheck(lang: string, code: string, timeoutMs = 6000): Promise<RealCheck> {
  const t0 = Date.now();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lzc-'));
  const done = (tool: string, ran: boolean, errors: Array<{ line: number; msg: string }>) => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    return { tool, ran, errors: errors.slice(0, 12), ms: Date.now() - t0 };
  };
  const parse = (out: string, rx: RegExp) => {
    const errs: Array<{ line: number; msg: string }> = [];
    for (const l of out.split('\n')) {
      const m = l.match(rx);
      if (m) errs.push({ line: Number(m[1]) || 0, msg: l.replace(/^.*?:\d+:(\d+:)?\s*/, '').trim().slice(0, 220) });
    }
    return errs;
  };
  try {
    if (lang === 'lsl') {
      const bin = process.env.LSLINT_PATH || which('lslint', ['/workspace/tools/lslint', '/workspace/lslint-build/lslint', '/usr/local/bin', '/app/bin']);
      if (!bin) return done('lslint', false, []);
      fs.writeFileSync(path.join(dir, 'a.lsl'), code);
      const r = await run(bin, ['-m', 'a.lsl'], dir, timeoutMs);
      // lslint: " ERROR:: (  12,  5): message"
      const errs: Array<{ line: number; msg: string }> = [];
      for (const l of r.out.split('\n')) {
        const mm = l.match(/ERROR::\s*\(\s*(\d+),\s*\d+\)(?:-\[[^\]]*\])?:\s*(.+)$/);
        if (mm) { errs.push({ line: Number(mm[1]), msg: mm[2].trim() }); continue; }
        const loose = l.match(/ERROR::.*?(\d+).*?:\s*(.+)$/);
        if (/ERROR::/.test(l) && loose) errs.push({ line: Number(loose[1]) || 0, msg: loose[2].trim() });
      }

      return done('lslint (LSL compiler front-end)', true, errs);
    }
    if (lang === 'cpp') {
      const bin = which('g++') || which('clang++');
      if (!bin) return done('g++', false, []);
      fs.writeFileSync(path.join(dir, 'a.cpp'), code);
      const r = await run(bin, ['-std=c++20', '-fsyntax-only', '-w', 'a.cpp'], dir, timeoutMs);
      return done('g++ -std=c++20', true, r.code ? parse(r.out, /^a\.cpp:(\d+):\d+:\s*(?:fatal )?error/) : []);
    }
    if (lang === 'rust') {
      const bin = which('rustc');
      if (!bin) return done('rustc', false, []);
      fs.writeFileSync(path.join(dir, 'a.rs'), code);
      const r = await run(bin, ['--edition', '2021', '--emit=metadata', '-A', 'warnings', '-o', path.join(dir, 'a.rmeta'), 'a.rs'], dir, timeoutMs);
      const errs: Array<{ line: number; msg: string }> = [];
      if (r.code) {
        const lines = r.out.split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (/^error/.test(lines[i]) && !/aborting|could not compile/.test(lines[i])) {
            const loc = (lines[i + 1] || '').match(/a\.rs:(\d+):/);
            errs.push({ line: loc ? Number(loc[1]) : 0, msg: lines[i].slice(0, 220) });
          }
        }
        if (!errs.length) errs.push({ line: 0, msg: r.out.split('\n')[0].slice(0, 200) });
      }
      return done('rustc 2021 (type-checked)', true, errs);
    }
    if (lang === 'go') {
      const bin = which('go');
      if (!bin) return done('go', false, []);
      fs.writeFileSync(path.join(dir, 'main.go'), code);
      const r = await run(bin, ['vet', 'main.go'], dir, timeoutMs, { GOCACHE: path.join(os.tmpdir(), 'lz-gocache'), GO111MODULE: 'off', GOFLAGS: '-mod=mod', GOPATH: path.join(os.tmpdir(), 'lz-gopath') });
      const errs = r.code ? parse(r.out.split('\n').filter((l) => !l.startsWith('#')).join('\n'), /main\.go:(\d+):\d+:/) : [];
      if (r.code && !errs.length) errs.push({ line: 0, msg: r.out.split('\n').filter(Boolean).slice(0, 2).join(' ').slice(0, 200) });
      return done('go vet (type-checked)', true, errs);
    }
    if (lang === 'java') {
      const bin = which('javac');
      if (!bin) return done('javac', false, []);
      const m = code.match(/public\s+(?:final\s+|abstract\s+)*class\s+(\w+)/);
      const file = `${m ? m[1] : 'Main'}.java`;
      fs.writeFileSync(path.join(dir, file), code);
      const r = await run(bin, ['-d', path.join(dir, 'out'), '-nowarn', '-Xlint:none', file], dir, timeoutMs);
      return done('javac', true, r.code ? parse(r.out, new RegExp(`^${file.replace('.', '\\.')}:(\\d+):\\s*error`)) : []);
    }
    if (lang === 'python') {
      fs.writeFileSync(path.join(dir, 'a.py'), code);
      const py = "import sys\nsrc=open('a.py',encoding='utf-8').read()\ntry:\n compile(src,'a.py','exec')\nexcept SyntaxError as e:\n print(f'{e.lineno or 0}|{type(e).__name__}: {e.msg}'); sys.exit(1)\n";
      const r = await run(which('python3') || 'python3', ['-c', py], dir, timeoutMs);
      const errs: Array<{ line: number; msg: string }> = [];
      if (r.code) {
        const m = r.out.trim().split('\n').pop()!.match(/^(\d+)\|(.+)$/);
        errs.push(m ? { line: Number(m[1]), msg: m[2] } : { line: 0, msg: r.out.trim().slice(0, 200) });
      }
      return done('Python 3 compiler (compile())', true, errs);
    }
    if (lang === 'typescript' || lang === 'javascript') {
      // verifyGeneratedCodeFast already runs the real parser (esbuild / python ast) for these
      const v = verifyGeneratedCodeFast(lang, code);
      return done(v.compiler, true, v.errors.map((e) => ({ line: Number((e.match(/Line (\d+)/i) || e.match(/line (\d+)/i) || [])[1] || 0), msg: e })));
    }
    if (lang === 'csharp') {
      const bin = which('mcs') || which('csc');
      if (!bin) return done('csc', false, []);
      fs.writeFileSync(path.join(dir, 'a.cs'), code);
      const r = await run(bin, ['-target:exe', '-nowarn:0168,0219', '-out:' + path.join(dir, 'a.exe'), 'a.cs'], dir, timeoutMs);
      return done('C# compiler', true, r.code ? parse(r.out, /^a\.cs\((\d+),\d+\):\s*error/) : []);
    }
    return done('none', false, []);
  } catch {
    return done('none', false, []);
  }
}

/** Non-streamed completion raced on two lanes (a third/fourth if they fail). First good answer wins. */
async function hedgedComplete(system: string, user: string, maxTok: number, needTokens: number, signal: AbortSignal, trace: string[], tag: string): Promise<string> {
  const tried = new Set<string>();
  const used = new Map<string, number>();
  const ctls: AbortController[] = [];
  return new Promise<string>((resolve) => {
    let pending = 0;
    let launched = 0;
    let done = false;
    const finish = (t: string) => { if (done) return; done = true; ctls.forEach((c) => c.abort()); resolve(t); };
    const go = () => {
      if (done || launched >= 4 || signal.aborted) { if (pending === 0) finish(''); return; }
      const lane = pickLane(needTokens, tried, used);
      if (!lane) { if (pending === 0) finish(''); return; }
      tried.add(lane.id);
      launched++;
      pending++;
      const ctl = new AbortController();
      ctls.push(ctl);
      const hard = setTimeout(() => ctl.abort(), 6_000);
      signal.addEventListener('abort', () => ctl.abort(), { once: true });
      streamLane(lane, system, user, maxTok, () => {}, ctl.signal, 0.1).then((r) => {
        clearTimeout(hard);
        pending--;
        trace.push(`${tag}:${lane.id}:${r.status}:${r.totalMs}ms`);
        if (done) return;
        if (r.ok && r.text.trim().length > 20) finish(r.text);
        else go();
      });
    };
    go();
    setTimeout(go, 600);
  });
}

/* ------------------------------------------------------------------ */
/* The engine                                                          */
/* ------------------------------------------------------------------ */

export interface TurboEvents {
  onDelta: (t: string) => void;
  onReset?: (full: string) => void;
  onStatus?: (s: string) => void;
  onProgress?: (p: { sections: number; done: number; lines: number; elapsedMs: number; linesPerSec: number; repaired?: number }) => void;
}

export interface TurboResult {
  ok: boolean;
  code: string;
  sections: number;
  lanesUsed: number;
  planMs: number;
  firstCodeMs: number;
  totalMs: number;
  lines: number;
  linesPerSec: number;
  sectionRepairs: number;
  verify: {
    ok: boolean;
    compiler: string;
    errors: string[];
    warnings: string[];
    fixes: string[];
    fixPasses: number;
    verifyMs: number;
    realTool?: string;
    realRan?: boolean;
    checks: number;
  };
  laneTrace: string[];
}

/** How to split the work. Small/typical tasks stay as one stream so we do not pad or merge-break. */
function sizeHint(lang: string, prompt: string, explicit?: number): { maxSections: number; single: boolean } {
  if (explicit && explicit > 0) {
    const h = Math.min(4000, explicit);
    if (h <= 220) return { maxSections: 1, single: true };
    return { maxSections: Math.min(8, Math.max(2, Math.ceil(h / 180))), single: false };
  }
  if (lang === 'html') return { maxSections: 3, single: false };
  const words = prompt.trim().split(/\s+/).filter(Boolean).length;
  const clauses = prompt.split(/\band\b|,|;/i).map((x) => x.trim()).filter((x) => x.split(/\s+/).length >= 3);
  const large = words >= 32 || clauses.length >= 5;
  // Typical LokiCode requests (including a HUD or a small manager) stay as one stream.
  if (!large) return { maxSections: 1, single: true };
  return { maxSections: Math.min(5, Math.max(2, clauses.length - 1)), single: false };
}

function wantsSize(prompt: string): number {
  const m = prompt.toLowerCase().match(/(\d{3,5})\s*(?:\+\s*)?lines?/);
  if (m) return Math.min(4000, Number(m[1]));
  return 0;
}

export async function runLokiCodeTurbo(opts: {
  lang: string;
  prompt: string;
  comments: boolean;
  signal: AbortSignal;
  events: TurboEvents;
  targetLines?: number;
}): Promise<TurboResult | null> {
  const t0 = Date.now();
  const lang = opts.lang;
  const ev = opts.events;
  const laneTrace: string[] = [];
  const system = compactSystem(lang, opts.comments, opts.prompt);
  const hint = sizeHint(lang, opts.prompt, opts.targetLines || wantsSize(opts.prompt) || undefined);
  if (!hotLanes(800).length) return null;

  const singleUser = () =>
    `USER REQUEST (${LANG_NAMES[lang] || lang}): ${opts.prompt}\n\nWrite one complete, runnable file that fully answers the request. Size it to the task — only as much as is needed. Do not pad, repeat, invent filler constants, or stretch the file to a line count. Raw code only, no markdown fences.`;

  // Small/typical tasks: one hedged stream, no split (faster and no merge errors).
  if (hint.single) {
    ev.onStatus?.('Writing the complete file…');
    return runLokiCodeTurboSingle({
      lang,
      user: singleUser(),
      comments: opts.comments,
      signal: opts.signal,
      events: ev,
      maxTokens: 6400,
    });
  }

  const hot = hotLanes(2500);
  let n = Math.min(hint.maxSections, Math.max(1, hot.length));
  if (lang === 'html') n = 3;

    // ---------- 1. Plan (raced on the two best lanes, deterministic fallback) ----------
  ev.onStatus?.(`Planning ${n} parallel sections…`);
  const planCtl = new AbortController();
  const planAbort = () => planCtl.abort();
  opts.signal.addEventListener('abort', planAbort, { once: true });
  let plan: PlanSection[] = [];
  const planStart = Date.now();
  if (lang !== 'html' || true) {
    const used = new Map<string, number>();
    const planUser = planPrompt(lang, opts.prompt, n);
    const planSys = `You are a senior ${LANG_NAMES[lang] || lang} software architect. Output only the plan lines.${lang === 'lsl' ? '\n' + LSL_RULES : ''}`;
    const timer = setTimeout(() => planCtl.abort(), 2600);
    try {
      plan = await new Promise<PlanSection[]>((resolve) => {
        const triedPlan = new Set<string>();
        let pending = 0;
        let launched = 0;
        let resolved = false;
        const go = () => {
          if (resolved || launched >= 5 || planCtl.signal.aborted) return;
          const lane = pickLane(1500, triedPlan, used);
          if (!lane) { if (pending === 0 && !resolved) { resolved = true; resolve([]); } return; }
          triedPlan.add(lane.id);
          launched++;
          pending++;
          streamLane(lane, planSys, planUser, 900, () => {}, planCtl.signal, 0.2).then((r) => {
            pending--;
            laneTrace.push(`plan:${lane.id}:${r.status}:${r.totalMs}ms`);
            if (resolved) return;
            const p = parsePlan(r.text, lang);
            if (p.length) { resolved = true; resolve(p); planCtl.abort(); return; }
            go();
            if (pending === 0 && !resolved) { resolved = true; resolve([]); }
          });
        };
        go();
        go();
        planCtl.signal.addEventListener('abort', () => { if (!resolved) { resolved = true; resolve([]); } }, { once: true });
      });
    } finally {
      clearTimeout(timer);
      opts.signal.removeEventListener('abort', planAbort);
    }
  }
  if (!plan.length) plan = defaultPlan(lang, opts.prompt, n);
  if (lang !== 'html' && plan.length > 8) plan = plan.slice(0, 8);
  const planMs = Date.now() - planStart;
  n = plan.length;
  if (n <= 1 && lang !== 'html') {
    ev.onStatus?.('Writing the complete file…');
    const single = await runLokiCodeTurboSingle({
      lang,
      user: singleUser(),
      comments: opts.comments,
      signal: opts.signal,
      events: ev,
      maxTokens: 6400,
    });
    if (single) return { ...single, planMs };
    return single;
  }

  // ---------- 2. Parallel sections with hedging + in-order streaming ----------
  ev.onStatus?.(`Writing ${n} sections in parallel…`);
  const texts: string[] = new Array(n).fill('');
  const finished: boolean[] = new Array(n).fill(false);
  const usedKeys = new Map<string, number>();
  const usedLaneIds = new Set<string>();
  let streamIdx = 0; // section currently streamed live to the client
  let emittedOf: number[] = new Array(n).fill(0); // chars of each section already emitted
  let firstCodeMs = 0;
  let emittedLines = 0;
  let sectionRepairs = 0;
  let checks = 0;
  const sep = (i: number) => (i === 0 ? '' : '\n\n');

  const emit = (t: string) => {
    if (!t) return;
    if (!firstCodeMs) firstCodeMs = Date.now() - t0;
    emittedLines += (t.match(/\n/g) || []).length;
    ev.onDelta(t);
  };
  const progress = () => {
    const el = Date.now() - t0;
    const streamSec = Math.max(0.2, (el - (firstCodeMs || el)) / 1000);
    ev.onProgress?.({ sections: n, done: finished.filter(Boolean).length, lines: emittedLines, elapsedMs: el, linesPerSec: Math.round(emittedLines / streamSec) });
  };
  let lastProg = 0;
  const pump = () => {
    // emit as much of the in-order text as is available
    while (streamIdx < n) {
      const i = streamIdx;
      const clean = texts[i];
      // while a section is still streaming, hold back a partial last line and any fence noise
      let avail = finished[i] ? stripFences(clean) : clean.replace(/^\s*```[\w+#.-]*\s*\n?/, '');
      if (!finished[i]) {
        const cut = avail.lastIndexOf('\n');
        avail = cut >= 0 ? avail.slice(0, cut + 1) : '';
        if (/```/.test(avail)) avail = avail.slice(0, avail.indexOf('```'));
      }
      if (avail.length > emittedOf[i]) {
        const chunk = avail.slice(emittedOf[i]);
        emit((emittedOf[i] === 0 ? sep(i) : '') + chunk);
        emittedOf[i] = avail.length;
      }
      if (!finished[i]) break;
      streamIdx++;
    }
    if (Date.now() - lastProg > 250) { lastProg = Date.now(); progress(); }
  };

  const needTok = (i: number) => Math.round(plan[i].lines * 14 + 900);

  const runSection = (i: number, extraUser = ''): Promise<boolean> =>
    new Promise((resolve) => {
      const sUser = sectionPrompt(lang, opts.prompt, plan, i) + extraUser;
      const attempts: AbortController[] = [];
      const tried = new Set<string>();
      let winner = -1;
      let settled = false;
      let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
      const maxTok = Math.min(8000, Math.round(plan[i].lines * 16 + 400));
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (hedgeTimer) clearTimeout(hedgeTimer);
        attempts.forEach((c, k) => { if (k !== winner) c.abort(); });
        resolve(ok);
      };
      const launch = () => {
        if (settled || opts.signal.aborted) return;
        const lane = pickLane(needTok(i), tried, usedKeys);
        if (!lane) { if (attempts.length === 0 || live === 0) finish(false); return; }
        tried.add(lane.id);
        usedLaneIds.add(lane.id);
        const ctl = new AbortController();
        const hard = setTimeout(() => ctl.abort(), 22_000);
        const k = attempts.push(ctl) - 1;
        const onAbort = () => ctl.abort();
        opts.signal.addEventListener('abort', onAbort, { once: true });
        let localText = '';
        let lastTokAt = Date.now();
        live++;
        const stall = setInterval(() => {
          if (settled) { clearInterval(stall); return; }
          // mid-stream stall: start a parallel backup (first finisher wins)
          if (winner === k && Date.now() - lastTokAt > 2500 && attempts.length < 4) { lastTokAt = Date.now(); launch(); }
        }, 500);
        streamLane(lane, system, sUser, maxTok, (t) => {
          lastTokAt = Date.now();
          localText += t;
          if (winner === -1) winner = k;
          if (winner === k) { texts[i] = localText; pump(); }
        }, ctl.signal).then((r) => {
          clearInterval(stall);
          clearTimeout(hard);
          live--;
          opts.signal.removeEventListener('abort', onAbort);
          laneTrace.push(`S${i + 1}:${lane.id}:${r.status}:${r.firstMs}/${r.totalMs}ms:${r.text.split('\n').length}l`);
          if (settled) return;
          if (r.ok && r.text.trim().length > 20) {
            if (winner !== k) {
              // a backup finished first: switch to it (only if nothing of the old one was emitted past what matches)
              const prefix = stripFences(texts[i]).slice(0, emittedOf[i]);
              if (emittedOf[i] > 0 && !stripFences(r.text).startsWith(prefix)) {
                return; // keep waiting for the winner we already showed
              }
              winner = k;
            }
            texts[i] = r.text;
            finished[i] = true;
            pump();
            finish(true);
          } else if (winner === k) {
            // the streamed lane died: if part of it was shown we must continue from a backup
            winner = -1;
            launch();
          } else if (live === 0) {
            launch();
            if (live === 0) finish(false);
          }
        });
      };
      let live = 0;
      launch();
      // hedge if no first token quickly
      hedgeTimer = setTimeout(() => { if (!settled && winner === -1) launch(); }, 1400);
      setTimeout(() => { if (!settled && winner === -1) launch(); }, 3200);
    });

  // continuous self-check: each section is checked alone as soon as it finishes
  const sectionErrors: string[][] = new Array(n).fill(null).map(() => []);
  const results = await Promise.all(
    plan.map((_, i) =>
      runSection(i).then(async (ok) => {
        if (!ok) return false;
        checks++;
        const errs = sectionSelfCheck(lang, stripFences(texts[i]));
        sectionErrors[i] = errs;
        return true;
      })
    )
  );
  pump();
  progress();
  const streamDoneMs = Date.now() - t0;
  if (results.every((r) => !r)) return null;

  // ---------- 3. Hard compile gate (real checker + silent repair + simpler regen) ----------
  ev.onStatus?.('Verifying with the compiler…');
  const vStart = Date.now();
  const fixes: string[] = [];
  const assemble = () => {
    const a = assembleSections(lang, texts.map((t, i) => (results[i] ? t : '')));
    const d = dedupeDefinitions(lang, a);
    if (d.removed.length) fixes.push(`Removed ${d.removed.length} duplicate definition(s): ${d.removed.slice(0, 6).join(', ')}`);
    return d.code;
  };
  const assembled = assemble();
  const gated = await verifyAndGateCode({
    lang,
    code: assembled,
    prompt: opts.prompt,
    comments: opts.comments,
    signal: opts.signal,
    events: ev,
    maxRounds: 4,
    laneTrace,
  });
  const code = gated.ok ? gated.code : '';
  const totalMs = Date.now() - t0;
  const lines = (code || assembled).split('\n').length;
  const streamSec = Math.max(0.2, (streamDoneMs - (firstCodeMs || streamDoneMs)) / 1000);
  const lps = Math.round(emittedLines / streamSec);
  const v = gated.verify;
  if (fixes.length) v.fixes = [...fixes, ...v.fixes];
  return {
    ok: gated.ok,
    code,
    sections: n,
    lanesUsed: usedLaneIds.size,
    planMs,
    firstCodeMs,
    totalMs,
    lines,
    linesPerSec: lps,
    sectionRepairs: v.fixPasses,
    verify: v,
    laneTrace,
  };
}

/** Diagnostics for benches (no keys). */
export function turboLaneSnapshot() {
  const now = Date.now();
  return collectTurboLanes().map((l) => {
    const h = H(l.id);
    return { id: l.id, hot: h.cooledUntil <= now, lps: Math.round(h.lps), ttft: Math.round(h.ttft), remainingTokens: Number.isFinite(h.remainingTokens) ? h.remainingTokens : null };
  });
}

/**
 * Edit mode / small requests: one complete file, raced on the two best lanes (first token wins),
 * then the same compiler verification + one repair pass.
 */

function mergeVerifyErrs(fast: { errors: string[] }, real: { errors: Array<{ line: number; msg: string }> }): string[] {
  const out: string[] = [];
  for (const e of fast.errors) if (!out.includes(e)) out.push(e);
  for (const e of real.errors) {
    const s = `Line ${e.line}: ${e.msg}`;
    if (!out.includes(s)) out.push(s);
  }
  return out;
}


const THINK_RX = /\b(actually|wait|hmm+|let me|let's|let us|i think|i'll|i will|we need|we should|we could|we can|maybe|perhaps|but then|oops|hold on|on second thought|scratch that|instead,? (we|use|i)|however,? (we|i|this)|that won'?t|this won'?t|won'?t work|not sure|alternatively|or maybe|simpler:?|better:?|hmm|okay so|ok so|no wait)\b|^\s*no[.,!]?\s*$|^\s*(no|yes|right|ok|okay)[.,]\s/i;
function commentBody(lang: string, line: string): string | null {
  const t = line.trim();
  if (lang === 'python' || lang === 'py') return t.startsWith('#') && !t.startsWith('#!') ? t.replace(/^#+\s?/, '') : null;
  if (lang === 'html') return null;
  return t.startsWith('//') ? t.replace(/^\/\/+\s?/, '') : null;
}
/**
 * BUI-50: models sometimes "think" inside comments ("// Actually... No. // Wait, ...") for dozens of lines instead of
 * writing code. Drop runs of comment lines that are mostly self-talk, any comment run of 12+ lines after the header,
 * and comment-only tails. Real code is never touched.
 */
export function stripRamblingComments(lang: string, code: string): { code: string; removed: number } {
  const lines = String(code || '').split('\n');
  const drop = new Set<number>();
  let firstCode = lines.findIndex((l) => l.trim() && commentBody(lang, l) === null);
  if (firstCode < 0) firstCode = lines.length;
  let i = 0;
  while (i < lines.length) {
    if (commentBody(lang, lines[i]) === null) { i++; continue; }
    const start = i;
    const idx: number[] = [];
    while (i < lines.length && (commentBody(lang, lines[i]) !== null || (!lines[i].trim() && i + 1 < lines.length && commentBody(lang, lines[i + 1]) !== null))) {
      if (commentBody(lang, lines[i]) !== null) idx.push(i);
      i++;
    }
    const thinking = idx.filter((k) => THINK_RX.test(commentBody(lang, lines[k]) || '')).length;
    const isHeader = start < firstCode;
    if ((idx.length >= 3 && thinking / idx.length >= 0.34) || (!isHeader && idx.length >= 12)) idx.forEach((k) => drop.add(k));
    else idx.forEach((k) => { const b = commentBody(lang, lines[k]) || ''; if (/^(actually|wait|hmm+|no[.,!]|oops|scratch that|on second thought|let me|but wait)\b/i.test(b.trim())) drop.add(k); });
  }
  // comment-only tail after the last line of code
  let lastCode = -1;
  for (let k = lines.length - 1; k >= 0; k--) if (lines[k].trim() && commentBody(lang, lines[k]) === null) { lastCode = k; break; }
  if (lastCode >= 0) for (let k = lastCode + 1; k < lines.length; k++) if (commentBody(lang, lines[k]) !== null) drop.add(k);
  if (!drop.size) return { code, removed: 0 };
  const out = lines.filter((_, k) => !drop.has(k)).join('\n').replace(/\n{3,}/g, '\n\n');
  return { code: out, removed: drop.size };
}
/** True when the streamed text has degenerated into a long run of self-talk comments (abort that lane early). */
export function isRamblingTail(lang: string, text: string): boolean {
  const ls = String(text || '').split('\n').filter((l) => l.trim()).slice(-10);
  if (ls.length < 10) return false;
  if (!ls.every((l) => commentBody(lang, l) !== null)) return false;
  return ls.filter((l) => THINK_RX.test(commentBody(lang, l) || '')).length >= 4;
}

export async function checkCodeFull(lang: string, code: string): Promise<{
  code: string;
  errs: string[];
  fast: ReturnType<typeof verifyGeneratedCodeFast>;
  real: RealCheck;
  mechanical: string[];
}> {
  const mechanical: string[] = [];
  let src = code;
  {
    const sr = stripRamblingComments(lang, src);
    if (sr.removed) { src = sr.code; mechanical.push(`removed ${sr.removed} self-talk comment lines`); }
  }
  if (lang === 'lsl') {
    const rw = rewriteHallucinatedLslCalls(src);
    if (rw.replacements.length) {
      src = rw.code;
      mechanical.push(...rw.replacements);
    }
  }
  const fast = verifyGeneratedCodeFast(lang, '```' + lang + '\n' + src + '\n```');
  src = fast.code || src;
  const real = await realCompileCheck(lang, src);
  const errs = mergeVerifyErrs(fast, real);
  if (lang === 'lsl') {
    errs.push(...lslEventErrors(src));
    for (const u of findUnknownLslFunctions(src)) {
      const s = `Line ${u.line}: Unknown LSL built-in \`${u.name}()\` — not in official Second Life LSL library`;
      if (!errs.includes(s)) errs.push(s);
    }
    for (const u of findUnknownLslIdentifiers(src)) {
      const s = `Line ${u.line}: Undeclared identifier \`${u.name}\` — not an official LSL constant, function, event, or a name declared in this script`;
      if (!errs.includes(s)) errs.push(s);
    }
    for (const u of findDegenerateLslRepetition(src)) {
      const s = `Line ${u.line}: ${u.msg}`;
      if (!errs.includes(s)) errs.push(s);
    }
  }
  return { code: src, errs, fast, real, mechanical };
}

export interface GateResult {
  ok: boolean;
  code: string;
  withheld: boolean;
  verify: TurboResult['verify'];
  laneTrace: string[];
}

/**
 * Hard compile gate: mechanical rewrites, real checker (lslint / python compile / esbuild / …),
 * up to 4 silent repair rounds, then one simpler regenerate. Broken code is never returned.
 */
export async function verifyAndGateCode(opts: {
  lang: string;
  code: string;
  prompt?: string;
  comments?: boolean;
  signal: AbortSignal;
  events?: TurboEvents;
  maxRounds?: number;
  repairOnly?: boolean;
  laneTrace?: string[];
}): Promise<GateResult> {
  const lang = opts.lang;
  const prompt = String(opts.prompt || '');
  const ev: TurboEvents = opts.events || { onDelta: () => {} };
  const laneTrace = opts.laneTrace || [];
  const maxRounds = opts.maxRounds ?? 4;
  const vStart = Date.now();
  const system = compactSystem(lang, opts.comments !== false, prompt);
  const fixes: string[] = [];
  let checks = 0;
  // BUI-46: the client gives a generation 45s in total; repairs + regenerate get at most ~22s, then the verified
  // template fallback below answers so the user never waits into an empty result.
  const gateCtl = new AbortController();
  const onParentAbort = () => gateCtl.abort();
  if (opts.signal.aborted) gateCtl.abort(); else opts.signal.addEventListener('abort', onParentAbort, { once: true });
  const gateTimer = setTimeout(() => gateCtl.abort(), Number(process.env.LZ_LOKICODE_GATE_MS) || 22_000);
  const gateSignal = gateCtl.signal;

  const runCheck = async (c: string) => {
    checks++;
    return checkCodeFull(lang, c);
  };

  let cur = await runCheck(opts.code);
  let code = cur.code;
  let errs = cur.errs;
  if (cur.mechanical.length) fixes.push('Auto-fixed: ' + cur.mechanical.join('; '));
  fixes.push(...cur.fast.fixes);
  let fixPasses = 0;
  if (process.env.LZ_LC_DEBUG === '1') console.log('[lc-debug] first errs:', JSON.stringify(errs.slice(0, 12)));

  // BUI-50: each repair pass races two lanes at once (strong models first); the first clean compile wins, otherwise
  // the candidate with the fewest errors is kept. A rate-limited lane (429) is replaced at once, up to 4 lanes per pass.
  const repairOnce = async (pass: number, tag: string): Promise<boolean> => {
    const tried = new Set<string>();
    ev.onStatus?.(`Repairing so it compiles cleanly (${pass}/${maxRounds})…`);
    const hints = lang === 'lsl' ? lslRepairHints(errs) : '';
    const repairUser = [
      `Fix EVERY compiler/verifier error in this ${LANG_NAMES[lang] || lang} file without removing requested features. Keep the same behavior.`,
      `EXACT ERRORS:\n${errs.slice(0, 16).join('\n')}`,
      hints,
      `FILE:\n${code}`,
      'Output the complete corrected file as raw code only. No markdown fences, no prose, no self-talk comments.',
    ].filter(Boolean).join('\n\n');
    const maxTok = Math.round(Math.min(8000, Math.max(1200, code.length / 2 + 800)));
    const passCtl = new AbortController();
    const onGate = () => passCtl.abort();
    if (gateSignal.aborted) passCtl.abort(); else gateSignal.addEventListener('abort', onGate, { once: true });
    const best = await new Promise<Awaited<ReturnType<typeof checkCodeFull>> | null>((resolve) => {
      let live = 0;
      let launched = 0;
      let settled = false;
      let cand: Awaited<ReturnType<typeof checkCodeFull>> | null = null;
      const finish = (v: Awaited<ReturnType<typeof checkCodeFull>> | null) => { if (settled) return; settled = true; passCtl.abort(); resolve(v); };
      const launch = () => {
        if (settled || passCtl.signal.aborted || launched >= 4) { if (live === 0) finish(cand); return; }
        const lane = pickLane(400, tried, new Map(), lang);
        if (!lane) { if (live === 0) finish(cand); return; }
        tried.add(lane.id);
        launched++;
        live++;
        streamLane(lane, system, repairUser, maxTok, () => {}, passCtl.signal, 0.05).then(async (r) => {
          laneTrace.push(`${tag}${pass}:${lane.id}:${r.status}:${r.totalMs}ms`);
          if (r.ok && r.text.trim() && !settled) {
            const next = await runCheck(stripFences(r.text));
            if (next.errs.length === 0) { live--; finish(next); return; }
            if (next.errs.length < errs.length && (!cand || next.errs.length < cand.errs.length)) cand = next;
          }
          live--;
          if (settled) return;
          if (!r.ok && r.status !== 0) launch(); // rate-limited / failed lane: replace it at once
          if (live === 0) finish(cand);
        });
      };
      launch();
      launch();
    });
    gateSignal.removeEventListener('abort', onGate);
    if (!best) return false;
    code = best.code;
    errs = best.errs;
    cur = best;
    fixPasses = pass;
    if (best.mechanical.length) fixes.push('Auto-fixed: ' + best.mechanical.join('; '));
    fixes.push(`Auto-repaired compiler errors (pass ${pass})`);
    return true;
  };

  for (let pass = 1; pass <= maxRounds && errs.length && !gateSignal.aborted; pass++) {
    const progressed = await repairOnce(pass, 'repair');
    if (errs.length === 0) break;
    if (!progressed && pass >= 2) break;
  }

  if (errs.length && !opts.repairOnly && prompt.trim() && !gateSignal.aborted) {
    ev.onStatus?.('Regenerating a simpler version that will compile…');
    const triedSimple = new Set<string>();
    for (let attempt = 0; attempt < 3 && errs.length && !gateSignal.aborted; attempt++) {
      const lane = pickLane(400, triedSimple, new Map(), lang);
      if (!lane) break;
      triedSimple.add(lane.id);
      const simpleUser = [
        `Write a SIMPLER but complete ${LANG_NAMES[lang] || lang} program for this request. Prefer fewer features if needed so the result compiles cleanly. Do not invent APIs.`,
        `REQUEST:\n${prompt}`,
        lang === 'lsl' ? lslRepairHints(errs) : '',
        errs.length ? `A previous draft failed with these compiler errors — do not repeat them:\n${errs.slice(0, 12).join('\n')}` : '',
        'Output the complete file as raw code only. No markdown fences, no prose.',
      ].filter(Boolean).join('\n\n');
      const r = await streamLane(lane, system, simpleUser, 4000, () => {}, gateSignal, 0.05);
      laneTrace.push(`simple:${lane.id}:${r.status}:${r.totalMs}ms`);
      if (r.ok && r.text.trim()) {
        const next = await runCheck(stripFences(r.text));
        code = next.code;
        errs = next.errs;
        cur = next;
        fixes.push('Regenerated a simpler approach after the first draft failed the compiler');
        if (next.mechanical.length) fixes.push('Auto-fixed: ' + next.mechanical.join('; '));
        for (let pass = 1; pass <= 2 && errs.length && !gateSignal.aborted; pass++) {
          const progressed = await repairOnce(pass, 'simple-repair');
          if (errs.length === 0 || !progressed) break;
        }
      }
    }
  }

  // BUI-46: the user always gets working code. When repairs and the simpler regenerate all fail (or no lane
  // answered), fall back to a verified template for the same kind of request instead of returning nothing.
  if ((errs.length || !code.trim()) && !opts.repairOnly && !opts.signal.aborted) {
    const fb = lang === 'lsl' ? pickLslTemplate(prompt).code : (lang === 'python' || lang === 'py') ? pythonFallback(prompt) : '';
    if (fb) {
      const next = await runCheck(fb);
      if (next.errs.length === 0) {
        code = next.code;
        errs = [];
        cur = next;
        fixes.push(lang === 'lsl' ? `Used a verified ${pickLslTemplate(prompt).id} script (official LSL API) after the generated drafts failed the compiler` : 'Used a verified starter program after the generated drafts failed the syntax check');
      }
    }
  }

  clearTimeout(gateTimer);
  opts.signal.removeEventListener('abort', onParentAbort);
  const ok = errs.length === 0 && !!code.trim();
  const realTool = cur.real.ran ? cur.real.tool : '';
  return {
    ok,
    code: ok ? code : '',
    withheld: !ok,
    verify: {
      ok,
      compiler: realTool ? `${cur.fast.compiler} + ${realTool}` : cur.fast.compiler,
      errors: ok ? [] : errs.slice(0, 10),
      warnings: cur.fast.warnings,
      fixes,
      fixPasses,
      verifyMs: Date.now() - vStart,
      realTool,
      realRan: cur.real.ran,
      checks,
    },
    laneTrace,
  };
}

export async function runLokiCodeTurboSingle(opts: {
  lang: string;
  user: string;
  comments: boolean;
  signal: AbortSignal;
  events: TurboEvents;
  maxTokens?: number;
}): Promise<TurboResult | null> {
  const t0 = Date.now();
  const lang = opts.lang;
  const system = compactSystem(lang, opts.comments, opts.user);
  const laneTrace: string[] = [];
  const used = new Map<string, number>();
  const tried = new Set<string>();
  const maxTok = opts.maxTokens || 8000;
  let winner = -1;
  let text = '';
  let emitted = 0;
  let firstCodeMs = 0;
  let emittedLines = 0;
  const ctls: AbortController[] = [];
  const emitAvail = (final: boolean) => {
    let avail = final ? stripFences(text) : text.replace(/^\s*```[\w+#.-]*\s*\n?/, '');
    if (!final) { const c = avail.lastIndexOf('\n'); avail = c >= 0 ? avail.slice(0, c + 1) : ''; if (/```/.test(avail)) avail = avail.slice(0, avail.indexOf('```')); }
    if (avail.length > emitted) {
      const chunk = avail.slice(emitted);
      if (!firstCodeMs) firstCodeMs = Date.now() - t0;
      emittedLines += (chunk.match(/\n/g) || []).length;
      opts.events.onDelta(chunk);
      emitted = avail.length;
    }
  };
  // BUI-50: two lanes start at once (a third after 1.5s if neither has finished). Each finished draft is compiled
  // right away; the first clean one wins and the others are cancelled. If none is clean, the draft with the fewest
  // errors goes to the repair gate. A lane that degenerates into self-talk comments is cut off and replaced.
  const result = await new Promise<string>((resolve) => {
    let live = 0;
    let launched = 0;
    let settled = false;
    let best: { text: string; n: number } | null = null;
    const done = (t: string) => { if (settled) return; settled = true; ctls.forEach((c, i) => { if (i !== winner) c.abort(); }); resolve(t); };
    const launch = () => {
      if (settled || opts.signal.aborted || launched >= 5) { if (live === 0 && !settled) done(best ? best.text : ''); return; }
      const lane = pickLane(Math.round(opts.user.length / 3) + maxTok / 2, tried, used, lang);
      if (!lane) { if (live === 0) done(best ? best.text : ''); return; }
      tried.add(lane.id);
      launched++;
      const ctl = new AbortController();
      const hard = setTimeout(() => ctl.abort(), 30_000);
      opts.signal.addEventListener('abort', () => ctl.abort(), { once: true });
      const k = ctls.push(ctl) - 1;
      let local = '';
      let rambling = false;
      let lastScan = 0;
      live++;
      streamLane(lane, system, opts.user, maxTok, (t) => {
        local += t;
        if (local.length - lastScan > 400) { lastScan = local.length; if (isRamblingTail(lang, local)) { rambling = true; ctl.abort(); return; } }
        if (winner === -1) winner = k;
        if (winner === k) { text = local; emitAvail(false); }
      }, ctl.signal).then(async (r) => {
        clearTimeout(hard);
        laneTrace.push(`single:${lane.id}:${r.status}:${r.firstMs}/${r.totalMs}ms${rambling ? ':rambling' : ''}`);
        if (settled) { live--; return; }
        if (r.ok && !rambling && r.text.trim()) {
          const chk = await checkCodeFull(lang, stripFences(r.text));
          live--;
          if (settled) return;
          if (chk.errs.length === 0) { winner = k; text = r.text; done(r.text); return; }
          if (!best || chk.errs.length < best.n) best = { text: r.text, n: chk.errs.length };
          if (process.env.LZ_LC_DEBUG === '1') console.log(`[lc-debug] draft ${lane.id} errs=${chk.errs.length}:`, JSON.stringify(chk.errs.slice(0, 6)));
          if (winner === k) winner = -1;
          if (live === 0) { if (launched < 3 && !best) launch(); else { const b = best as { text: string; n: number } | null; if (b) { text = b.text; } done(b ? b.text : ''); } }
          return;
        }
        live--;
        if (winner === k) winner = -1;
        launch();
        if (live === 0 && !settled) done(best ? best.text : '');
      });
    };
    launch();
    launch();
    setTimeout(() => { if (!settled && !best && live < 2) launch(); }, 1500);
    // BUI-50 deadline: a slow lane (a few tokens/s) must not hold the answer. After 4.5s a compiled draft with errors goes
    // straight to the repair gate; without one, one more lane joins the race. Never submit a still-streaming partial draft as a finished file.
    const fallBack = () => { if (settled || !best) return false; winner = -1; text = best.text; done(best.text); return true; };
    setTimeout(() => { if (!settled && !fallBack() && live < 3) launch(); }, 4500);
  });
  if (process.env.LZ_LC_DEBUG === '1') console.log('[lc-debug] single lanes', JSON.stringify(laneTrace), Date.now() - t0, 'ms');
  if (!result.trim()) return null;
  emitAvail(true);
  const streamDoneMs = Date.now() - t0;
  const gated = await verifyAndGateCode({
    lang,
    code: stripFences(result),
    prompt: opts.user,
    comments: opts.comments,
    signal: opts.signal,
    events: opts.events,
    maxRounds: 4,
    laneTrace,
  });
  const code = gated.ok ? gated.code : '';
  const lines = (code || stripFences(result)).split('\n').length;
  const streamSec = Math.max(0.2, (streamDoneMs - (firstCodeMs || streamDoneMs)) / 1000);
  return {
    ok: gated.ok,
    code,
    sections: 1,
    lanesUsed: tried.size + gated.verify.fixPasses,
    planMs: 0,
    firstCodeMs,
    totalMs: Date.now() - t0,
    lines,
    linesPerSec: Math.round(emittedLines / streamSec),
    sectionRepairs: gated.verify.fixPasses,
    verify: gated.verify,
    laneTrace,
  };
}
