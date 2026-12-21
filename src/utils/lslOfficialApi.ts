/**
 * Official Second Life / OpenSimulator LSL2 built-in allowlist.
 * Source of truth is lslint's builtins (see lslBuiltins.generated.ts).
 * Shared across server prompts, the static LSL verifier, and the compile gate.
 */

import { LSLINT_CONSTANTS, LSLINT_EVENTS, LSLINT_FUNCTIONS } from './lslBuiltins.generated.ts';

export const BANNED_HALLUCINATED_LSL_FUNCTIONS = [
  'llAngleClamp',
  'llResetScriptTimer',
  'llResetTimer',
  'llChat',
  'llSayTo',
  'llSetScriptTimer',
  'llGetScriptTimer',
  'llClamp',
  'llLerp',
  'llBoolean',
  'llRot2List',
  'llList2Euler',
  'llSetVehicleRotation',
  'llSetVehicleVector',
  'llSetVehicleFloat',
  'llStringToInteger',
  'llIntegerToString',
  'llSleepMs',
  'llDetach',
  'llAttach',
  'llDialogClose',
  'llLength',
  'llListLength',
  'llRand',
  'llSetLinkText',
  'llStopRotLookAt',
  'llLinkLoopSound',
  'llExp',
] as const;

export const OFFICIAL_LSL_FUNCTIONS_LIST: readonly string[] = LSLINT_FUNCTIONS;
export const OFFICIAL_LSL_FUNCTION_SET = new Set<string>(OFFICIAL_LSL_FUNCTIONS_LIST);
export const OFFICIAL_LSL_CONSTANT_SET = new Set<string>(LSLINT_CONSTANTS);
export const OFFICIAL_LSL_EVENT_SET = new Set<string>(LSLINT_EVENTS);

/** Clear 1:1 (or 1:name+first-arg) replacements for common invented ll* names. */
export const LSL_HALLUCINATION_ALIASES: Record<string, string> = {
  llDetach: 'llDetachFromAvatar',
  llAttach: 'llAttachToAvatar',
  llDialogClose: 'llDialog',
  llStringToInteger: '(integer)',
  llIntegerToString: '(string)',
  llSleepMs: 'llSleep',
  llChat: 'llSay',
  llSayTo: 'llRegionSayTo',
  llListLength: 'llGetListLength',
  llLength: 'llStringLength',
  llRand: 'llFrand',
  llResetTimer: 'llSetTimerEvent',
  llResetScriptTimer: 'llSetTimerEvent',
  llSetScriptTimer: 'llSetTimerEvent',
  llGetScriptTimer: 'llGetTime',
  llSetVehicleRotation: 'llSetVehicleRotationParam',
  llSetVehicleVector: 'llSetVehicleVectorParam',
  llSetVehicleFloat: 'llSetVehicleFloatParam',
  llSetLinkText: 'llSetText',
  llStopRotLookAt: 'llStopLookAt',
  llLinkLoopSound: 'llLoopSound',
  // BUI-50: common invented avatar/vector helpers
  llGetAgentPos: 'llGetObjectDetails',
  llGetAvatarPos: 'llGetObjectDetails',
  llGetAgentPosition: 'llGetObjectDetails',
  llGetAgentRot: 'llGetObjectDetails',
  llVecDot: '*',
  llVecCross: '%',
};

/** When rewriting a call, insert this as the first argument. */
const INJECT_FIRST_ARG: Record<string, string> = {
  llSetVehicleRotation: 'VEHICLE_REFERENCE_FRAME',
  llSetVehicleVector: 'VEHICLE_LINEAR_FRICTION_TIMESCALE',
  llSetVehicleFloat: 'VEHICLE_HOVER_HEIGHT',
};

const CAST_REWRITES: Record<string, string> = {
  llStringToInteger: 'integer',
  llIntegerToString: 'string',
};

function matchParen(code: string, openIdx: number): number {
  if (openIdx < 0 || code[openIdx] !== '(') return -1;
  let depth = 0;
  for (let i = openIdx; i < code.length; i++) {
    const c = code[i];
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Rewrite common invented ll* calls to official equivalents, including
 * `llSetVehicleRotation(rot)` → `llSetVehicleRotationParam(VEHICLE_REFERENCE_FRAME, rot)`.
 */
export function rewriteHallucinatedLslCalls(raw: string): { code: string; replacements: string[] } {
  const replacements: string[] = [];
  let code = String(raw || '');
  const names = Object.keys(LSL_HALLUCINATION_ALIASES);
  // Longer names first so llSetVehicleRotation is not partially confused later
  names.sort((a, b) => b.length - a.length);
  for (const from of names) {
    const re = new RegExp(`\\b${from}\\s*\\(`, 'g');
    let m: RegExpExecArray | null;
    let next = '';
    let last = 0;
    let hit = 0;
    const src = code;
    while ((m = re.exec(src)) !== null) {
      const open = m.index + m[0].length - 1;
      const close = matchParen(src, open);
      if (close < 0) break;
      const args = src.slice(open + 1, close).trim();
      let replacement: string;
      if (CAST_REWRITES[from]) {
        replacement = `(${CAST_REWRITES[from]})(${args})`;
      } else if (from === 'llSleepMs') {
        replacement = `llSleep((${args}) / 1000.0)`;
      } else if (from === 'llSayTo') {
        // llRegionSayTo(target, channel, message) — invented llSayTo(target, message)
        replacement = args.includes(',')
          ? `llRegionSayTo(${args.replace(/^([^,]+),\s*/, '$1, 0, ')})`
          : `llRegionSayTo(${args}, 0, "")`;
        if (args.includes(',')) {
          const parts = splitArgs(args);
          if (parts.length === 2) replacement = `llRegionSayTo(${parts[0]}, 0, ${parts[1]})`;
          else replacement = `llRegionSayTo(${args})`;
        }
      } else if (INJECT_FIRST_ARG[from]) {
        replacement = `${LSL_HALLUCINATION_ALIASES[from]}(${INJECT_FIRST_ARG[from]}${args ? ', ' + args : ''})`;
      } else if (from === 'llDialogClose') {
        replacement = `/* no llDialogClose — dialogs time out; use llDialog(...) to refresh */`;
      } else if (/^llGet(Agent|Avatar)Pos(ition)?$/.test(from)) {
        replacement = `llList2Vector(llGetObjectDetails(${args}, [OBJECT_POS]), 0)`;
      } else if (from === 'llGetAgentRot') {
        replacement = `llList2Rot(llGetObjectDetails(${args}, [OBJECT_ROT]), 0)`;
      } else if (from === 'llVecDot' || from === 'llVecCross') {
        const parts = splitArgs(args);
        replacement = parts.length === 2 ? `((${parts[0].trim()}) ${from === 'llVecDot' ? '*' : '%'} (${parts[1].trim()}))` : `(${args})`;
      } else if (from === 'llResetTimer' || from === 'llResetScriptTimer') {
        replacement = `llSetTimerEvent(${args || '0.0'})`;
      } else {
        replacement = `${LSL_HALLUCINATION_ALIASES[from]}(${args})`;
      }
      next += src.slice(last, m.index) + replacement;
      last = close + 1;
      hit++;
      re.lastIndex = close + 1;
    }
    if (hit) {
      code = next + src.slice(last);
      replacements.push(`${from} → ${LSL_HALLUCINATION_ALIASES[from]} (${hit})`);
    }
  }
  return { code, replacements };
}

function splitArgs(args: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  for (const c of args) {
    if (c === '(' || c === '[' || c === '<') depth++;
    else if (c === ')' || c === ']' || c === '>') depth--;
    if (c === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export function suggestOfficialLslFunction(fn: string): string {
  if (OFFICIAL_LSL_FUNCTION_SET.has(fn)) return fn;
  if (LSL_HALLUCINATION_ALIASES[fn]) return LSL_HALLUCINATION_ALIASES[fn];
  const lower = fn.toLowerCase();
  const prefix = OFFICIAL_LSL_FUNCTIONS_LIST.filter((x) => x.toLowerCase().startsWith(lower) || lower.startsWith(x.toLowerCase()));
  if (prefix.length && prefix.length <= 6) return prefix.join(' or ');
  let best = '';
  let n = 4;
  for (const x of OFFICIAL_LSL_FUNCTIONS_LIST) {
    let i = 0;
    while (i < x.length && i < fn.length && x[i].toLowerCase() === fn[i].toLowerCase()) i++;
    if (i > n) {
      n = i;
      best = x;
    }
  }
  return best;
}

export function lslRepairHints(errs: string[]): string {
  const lines = [
    'LSL CONSTRAINTS: use only official Second Life LSL types (integer, float, string, key, vector, rotation, list) and documented ll* functions from the provided official list. No break/continue/ternary/switch. Compare or assign only matching types (cast with (integer), (string), (key), (float) as needed).',
    'llSetVehicleRotation does not exist. Use llSetVehicleRotationParam(VEHICLE_REFERENCE_FRAME, rot). For linear/angular motors use llSetVehicleVectorParam / llSetVehicleFloatParam. To rotate a prim use llSetRot or llSetLocalRot.',
  ];
  const seen = new Set<string>();
  for (const e of errs) {
    const m = e.match(/Unknown LSL built-in `(\w+)`|`(\w+)' is undeclared|undeclared[:\s]+`?(\w+)|undefined function `?(\w+)/i);
    const fn = (m && (m[1] || m[2] || m[3] || m[4])) || '';
    if (fn && !seen.has(fn) && !OFFICIAL_LSL_FUNCTION_SET.has(fn)) {
      seen.add(fn);
      const sug = suggestOfficialLslFunction(fn);
      lines.push(`INVALID FUNCTION: ${fn} is not in the official LSL library.` + (sug ? ` Replace it with ${sug}.` : ' Remove it or replace it with a documented ll* function.'));
    }
  }
  return lines.join('\n');
}

const CORE_CONSTANTS = [
  'TRUE', 'FALSE', 'NULL_KEY', 'ZERO_VECTOR', 'ZERO_ROTATION',
  'PI', 'TWO_PI', 'PI_BY_TWO', 'DEG_TO_RAD', 'RAD_TO_DEG',
  'EOF', 'ALL_SIDES', 'LINK_SET', 'LINK_ROOT', 'LINK_THIS', 'LINK_ALL_OTHERS', 'LINK_ALL_CHILDREN',
  'PUBLIC_CHANNEL', 'CHANGED_OWNER', 'CHANGED_INVENTORY', 'CHANGED_REGION', 'CHANGED_TELEPORT',
  'PERMISSION_TRIGGER_ANIMATION', 'PERMISSION_TAKE_CONTROLS', 'PERMISSION_CONTROL_CAMERA',
  'INVENTORY_NONE', 'INVENTORY_TEXTURE', 'INVENTORY_SOUND', 'INVENTORY_OBJECT', 'INVENTORY_SCRIPT', 'INVENTORY_NOTECARD',
  'AGENT', 'ACTIVE', 'PASSIVE', 'SCRIPTED', 'STATUS_PHYSICS', 'STATUS_PHANTOM', 'STATUS_ROTATE_X', 'STATUS_ROTATE_Y', 'STATUS_ROTATE_Z',
].filter((c) => OFFICIAL_LSL_CONSTANT_SET.has(c) || true);

const PACKS: Array<{ keys: RegExp; prefixes: string[] }> = [
  { keys: /vehicle|car|boat|plane|hover|motorcycle|sailing|flight|engine/i, prefixes: ['VEHICLE_'] },
  { keys: /particle|sparkle|smoke|fire|psys|emitter/i, prefixes: ['PSYS_'] },
  { keys: /hud|attach|attachment/i, prefixes: ['ATTACH_'] },
  { keys: /dialog|menu|button|listen|channel/i, prefixes: [] },
  { keys: /http|json|url|web/i, prefixes: ['HTTP_', 'JSON_', 'CONTENT_TYPE_'] },
  { keys: /prim|linkset|texture|glow|alpha|color|face/i, prefixes: ['PRIM_'] },
  { keys: /parcel|land|eject|ban/i, prefixes: ['PARCEL_'] },
  { keys: /control|pilot|sit/i, prefixes: ['CONTROL_', 'CAMERA_'] },
  { keys: /door|rotate|spin|hinge/i, prefixes: [] },
];

function constantsForPrompt(prompt: string): string[] {
  const picked = new Set<string>(CORE_CONSTANTS);
  for (const pack of PACKS) {
    if (!pack.keys.test(prompt) || !pack.prefixes.length) continue;
    for (const c of LSLINT_CONSTANTS) {
      if (pack.prefixes.some((p) => c.startsWith(p))) picked.add(c);
    }
  }
  return [...picked];
}

/** Compact official API reminder injected into the LSL generation prompt. */
export function compactLslApiHint(prompt = ''): string {
  const fns = OFFICIAL_LSL_FUNCTIONS_LIST.join(', ');
  const consts = constantsForPrompt(prompt).join(', ');
  const evs = LSLINT_EVENTS.join(', ');
  return [
    'OFFICIAL LSL ll* FUNCTIONS — use ONLY names from this list (the compiler rejects anything else):',
    fns,
    'OFFICIAL CONSTANTS relevant to this request (you may also use other official wiki constants, never invent names):',
    consts,
    'OFFICIAL EVENTS (only these inside states): ' + evs,
    'Never invent constants (no PT_EMITTER, PT_EMITTER_POS, PT_EMITTER_DUR2..DUR12, or any numbered-suffix spam). Particles must use official PSYS_* keys. Vehicles must use official VEHICLE_* params. Length follows the task — do not pad or repeat lines.',
    'PARTICLE EXAMPLE (llParticleSystem rules, official constants only):',
    'llParticleSystem([PSYS_PART_FLAGS, PSYS_PART_INTERP_COLOR_MASK | PSYS_PART_INTERP_SCALE_MASK | PSYS_PART_EMISSIVE_MASK, PSYS_SRC_PATTERN, PSYS_SRC_PATTERN_ANGLE_CONE, PSYS_PART_START_COLOR, <1.0, 0.7, 0.2>, PSYS_PART_END_COLOR, <1.0, 0.2, 0.0>, PSYS_PART_START_ALPHA, 1.0, PSYS_PART_END_ALPHA, 0.0, PSYS_PART_START_SCALE, <0.12, 0.12, 0.0>, PSYS_PART_END_SCALE, <0.35, 0.35, 0.0>, PSYS_PART_MAX_AGE, 1.0, PSYS_SRC_BURST_RATE, 0.08, PSYS_SRC_BURST_PART_COUNT, 8, PSYS_SRC_BURST_SPEED_MIN, 1.0, PSYS_SRC_BURST_SPEED_MAX, 3.0, PSYS_SRC_ANGLE_BEGIN, 0.0, PSYS_SRC_ANGLE_END, 0.35, PSYS_SRC_ACCEL, <0.0, 0.0, 2.0>]);',
    'VEHICLE EXAMPLE (official VEHICLE_* only; there is no llSetVehicleRotation):',
    'llSetVehicleType(VEHICLE_TYPE_SLED); llSetVehicleFloatParam(VEHICLE_HOVER_HEIGHT, 1.5); llSetVehicleFloatParam(VEHICLE_HOVER_EFFICIENCY, 0.85); llSetVehicleFloatParam(VEHICLE_HOVER_TIMESCALE, 0.4); llSetVehicleFloatParam(VEHICLE_BUOYANCY, 1.0); llSetVehicleVectorParam(VEHICLE_LINEAR_FRICTION_TIMESCALE, <2.0, 1.5, 2.0>); llSetVehicleVectorParam(VEHICLE_ANGULAR_FRICTION_TIMESCALE, <0.4, 0.4, 0.4>); llSetVehicleRotationParam(VEHICLE_REFERENCE_FRAME, ZERO_ROTATION);',
    'Common pitfalls: there is no llSetVehicleRotation — use llSetVehicleRotationParam(VEHICLE_REFERENCE_FRAME, rot). There is no llChat/llSayTo — use llSay / llRegionSayTo. There is no llDetach — use llDetachFromAvatar. Casts are (integer)s / (string)i, not llStringToInteger.',
  ].join('\n');
}

export function findUnknownLslFunctions(code: string): Array<{ line: number; name: string }> {
  const out: Array<{ line: number; name: string }> = [];
  const lines = String(code || '').split('\n');
  // crude comment/string strip per line is good enough for an extra audit
  for (let i = 0; i < lines.length; i++) {
    const stripped = lines[i].replace(/\/\/.*$/, '').replace(/"(?:\\.|[^"\\])*"/g, '""');
    const re = /\b(ll[A-Z][A-Za-z0-9_]*)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(stripped)) !== null) {
      if (!OFFICIAL_LSL_FUNCTION_SET.has(m[1])) out.push({ line: i + 1, name: m[1] });
    }
  }
  return out;
}

const LSL_KEYWORDS = new Set([
  'default', 'state', 'integer', 'float', 'string', 'key', 'vector', 'rotation', 'list',
  'if', 'else', 'for', 'while', 'do', 'return', 'jump', 'TRUE', 'FALSE',
]);

function maskLslForScan(code: string): string {
  let s = String(code || '');
  s = s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  s = s.replace(/\/\/.*$/gm, (m) => ' '.repeat(m.length));
  s = s.replace(/"(?:\\.|[^"\\])*"/g, (m) => '"'.padEnd(Math.max(2, m.length - 1), ' ') + '"');
  return s;
}

function declaredLslNames(masked: string): Set<string> {
  const names = new Set<string>();
  // BUI-46: event/function parameters (after '(' or ',') are declarations too — missing them withheld every valid script.
  const decl = /(?:^|[\s;{}(,])(?:integer|float|string|key|vector|rotation|list)\s+([A-Za-z_]\w*)/g;
  let m: RegExpExecArray | null;
  while ((m = decl.exec(masked)) !== null) names.add(m[1]);
  const fn = /(?:^|[\n{])(?:(?:integer|float|string|key|vector|rotation|list)\s+)?([A-Za-z_]\w*)\s*\([^;]*\)\s*\{/g;
  while ((m = fn.exec(masked)) !== null) names.add(m[1]);
  const st = /\bstate\s+([A-Za-z_]\w*)/g;
  while ((m = st.exec(masked)) !== null) names.add(m[1]);
  const lbl = /(?:^|[\s{])@?([A-Za-z_]\w*)\s*:/g;
  while ((m = lbl.exec(masked)) !== null) names.add(m[1]);
  return names;
}

/** Undeclared identifiers and invented constants (e.g. PT_EMITTER, PT_EMITTER_DUR12). */
export function findUnknownLslIdentifiers(code: string): Array<{ line: number; name: string }> {
  const masked = maskLslForScan(code);
  const declared = declaredLslNames(masked);
  const out: Array<{ line: number; name: string }> = [];
  const seen = new Set<string>();
  const lines = masked.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const re = /\b([A-Za-z_]\w*)\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(lines[i])) !== null) {
      const name = m[1];
      // BUI-46: lslint already rejects undeclared variables; this audit only targets invented ll* names and
      // invented ALL_CAPS constants (PT_EMITTER…). Vector/rotation members (v.x, r.s) are never identifiers.
      if (m.index > 0 && lines[i][m.index - 1] === '.') continue;
      if (!/^[A-Z][A-Z0-9_]*$/.test(name) && !/^ll[A-Z]/.test(name)) continue;
      if (LSL_KEYWORDS.has(name) || declared.has(name)) continue;
      if (OFFICIAL_LSL_FUNCTION_SET.has(name) || OFFICIAL_LSL_CONSTANT_SET.has(name) || OFFICIAL_LSL_EVENT_SET.has(name)) continue;
      if (name === 'default') continue;
      const key = i + 1 + ':' + name;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ line: i + 1, name });
    }
  }
  return out;
}

/** Near-duplicate consecutive lines, or invented numbered-suffix runs (PT_EMITTER_DUR2..DUR12). */
export function findDegenerateLslRepetition(code: string): Array<{ line: number; msg: string }> {
  const raw = String(code || '').replace(/\r\n/g, '\n').split('\n');
  const out: Array<{ line: number; msg: string }> = [];
  const norm = (s: string) => s.replace(/\/\/.*$/, '').replace(/"(?:\\.|[^"\\])*"/g, '""').trim();
  // BUI-46: only digits glued to a name count (NAME2 → NAME3); numeric literals such as <1.0, 0.0, 0.0> may differ freely.
  const stem = (s: string) => norm(s).replace(/([A-Za-z_])\d+\b/g, '$1#');
  const idDigits = (s: string) => /[A-Za-z_]\d+\b/.test(norm(s));
  for (let i = 1; i < raw.length; i++) {
    const a = norm(raw[i - 1]);
    const b = norm(raw[i]);
    if (!a || !b || a.length < 8 || b.length < 8) continue;
    if (a === b) {
      if (i >= 2 && norm(raw[i - 2]) === a) out.push({ line: i + 1, msg: 'Degenerate repetition: the same line three times in a row — do not pad the script' });
    } else if (stem(a) === stem(b) && idDigits(a) && idDigits(b)) {
      out.push({ line: i + 1, msg: 'Degenerate numbered-suffix repetition — do not invent sequences like NAME2, NAME3, …' });
    }
  }
  // Identifier runs sharing a prefix + incrementing digits (also when listed on one line)
  const text = maskLslForScan(code);
  const idRe = /\b([A-Za-z_][A-Za-z0-9_]*?)(\d+)\b/g;
  const groups = new Map<string, Array<{ line: number; n: number; raw: string }>>();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    let m: RegExpExecArray | null;
    const re = new RegExp(idRe.source, 'g');
    while ((m = re.exec(lines[i])) !== null) {
      if (OFFICIAL_LSL_CONSTANT_SET.has(m[0]) || OFFICIAL_LSL_FUNCTION_SET.has(m[0])) continue;
      const k = m[1];
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push({ line: i + 1, n: Number(m[2]), raw: m[0] });
    }
  }
  for (const [prefix, items] of groups) {
    if (items.length < 3) continue;
    const nums = items.map((x) => x.n).sort((a, b) => a - b);
    let run = 1, maxRun = 1, runStart = items[0].line;
    for (let i = 1; i < nums.length; i++) {
      if (nums[i] === nums[i - 1] + 1) { run++; if (run > maxRun) maxRun = run; }
      else run = 1;
    }
    if (maxRun >= 3) {
      out.push({ line: items[0].line, msg: `Degenerate numbered-suffix sequence (${items[0].raw}…, ${items.length} names on prefix ${prefix}) — use official constants only, never invent NAME2..NAME12` });
    }
  }
  return out;
}
