/**
 * BUI-57 — answer accuracy.
 *  1. TERM RESOLUTION: a Hebrew transliterated or misspelled technical / proper term (הלמאוץ, שרדינגר, נביה-סטוקס) is
 *     matched phonetically against a list of well-known names and turned into its canonical English name before the model
 *     answers ("The user means: Helmholtz equation"). Unknown terms go to a quick LLM step plus a capped Google lookup.
 *  2. CORRECTIONS: "אמרתי X לא Y", "התכוונתי ל-X", "I meant X, not Y" become a hard instruction (the user meant X, never Y);
 *     Y is removed from the context and stays rejected for the rest of the conversation.
 *  3. WEB + TIME: factual / time-sensitive questions are grounded with Google in parallel with the term step and capped
 *     at ~2s; a late result is dropped and the model answers from its own knowledge. The prompt carries a word budget
 *     so the whole answer is rendered by ~5.5s.
 * No provider or model names reach the client. Node 24 type stripping: no enums / parameter properties.
 */
import type express from 'express';
import { TERMS57, KIND_WORDS57 } from './terms57.ts';
import { googleSearch, googleSearchAvailable } from './googleSearch.ts';
import { quickLlm, parseJsonLoose } from './bui50Ai.ts';
import { isTimeSensitive } from './currentKnowledge.ts';

// ------------------------------------------------------------------ phonetics
const NIQQUD = /[\u0591-\u05C7\u05F3\u05F4'’`"״׳]/g;
const FINALS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };
/** Hebrew consonant skeleton: vowel letters dropped, look-alike consonants merged. */
export function skeleton(word: string): string {
  const w = String(word || '').replace(NIQQUD, '').replace(/[\u05DA\u05DD\u05DF\u05E3\u05E5]/g, (c) => FINALS[c] || c);
  let out = '';
  for (let i = 0; i < w.length; i++) {
    const c = w[i];
    let s = '';
    if (c === 'ה') s = i === 0 ? 'h' : '';
    else if ('אעויי'.includes(c)) s = '';
    else if (c === 'ב' || c === 'פ') s = c === 'ב' ? 'b' : 'b';
    else if (c === 'כ' || c === 'ק' || c === 'ח') s = 'k';
    else if (c === 'ת' || c === 'ט') s = 't';
    else if (c === 'ס' || c === 'ש' || c === 'ז') s = 's';
    else if (c === 'צ') s = 'c';
    else if (c === 'ג') s = 'g';
    else if (c === 'ד') s = 'd';
    else if (c === 'ל') s = 'l';
    else if (c === 'מ') s = 'm';
    else if (c === 'נ') s = 'n';
    else if (c === 'ר') s = 'r';
    else if (/[a-z]/i.test(c)) s = c.toLowerCase();
    if (s && out[out.length - 1] !== s) out += s;
  }
  return out;
}

export function editDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

interface AliasRec { en: string; skel: string; raw: string; norm: string; idx: number; sticky: boolean }
const normRaw = (s: string): string => String(s || '').replace(NIQQUD, '').replace(/[\s\-־]+/g, '').replace(/[\u05DA\u05DD\u05DF\u05E3\u05E5]/g, (c) => FINALS[c] || c);
const ALIASES: AliasRec[] = [];
TERMS57.forEach((t, idx) => {
  for (const raw of t.he) {
    const skel = skeleton(raw.replace(/[\s\-־]+/g, ''));
    if (skel.length >= 2) ALIASES.push({ en: t.en, skel, raw, norm: normRaw(raw), idx, sticky: skel.length >= 4 });
  }
});

export interface TermMatch { surface: string; en: string; idx: number; dist: number; kind: string; strong: boolean }

const PREFIX1 = 'ובלמכשה';
const heTokens = (s: string): string[] => String(s || '').replace(/[\u0591-\u05C7]/g, '').split(/[^\u05D0-\u05EA'’"״׳]+/).map((x) => x.replace(/^['’"״׳]+|['’"״׳]+$/g, '')).filter(Boolean);

function kindOf(token: string): string {
  for (const [rx, en] of KIND_WORDS57) if (rx.test(token)) return en;
  return '';
}

function bestAlias(surface: string, allowShort: boolean): { rec: AliasRec; dist: number } | null {
  const variants = new Set<string>();
  const raw = surface.replace(/[\s\-־]+/g, '');
  variants.add(raw);
  if (raw.length > 3 && raw[0] === 'ה') variants.add(raw.slice(1));
  else if (raw.length > 4 && PREFIX1.includes(raw[0])) variants.add(raw.slice(1));
  if (raw.length > 4 && 'וש'.includes(raw[0]) && PREFIX1.includes(raw[1])) variants.add(raw.slice(2));
  let best: { rec: AliasRec; dist: number } | null = null;
  for (const v of variants) {
    const sk = skeleton(v);
    if (sk.length < 2) continue;
    const penalty = v === raw ? 0 : 0.3;
    for (const rec of ALIASES) {
      if (!allowShort && !rec.sticky) continue;
      const d = editDistance(sk, rec.skel);
      const max = Math.max(sk.length, rec.skel.length);
      const limit = max >= 8 ? 2 : max >= 6 ? 1 : 0;
      if (d > limit) continue;
      // the written word must also look like the name (vowel letters included) — "מורכב" sounds like "מרקוב" but is not it
      const nv = normRaw(v);
      const rd = editDistance(nv, rec.norm);
      const rawLimit = Math.floor(Math.max(nv.length, rec.norm.length) * (allowShort ? 0.45 : 0.26));
      if (rd > rawLimit) continue;
      const total = d + rd * 0.1 + penalty + (sk.length === rec.skel.length ? 0 : 0.01 * Math.abs(sk.length - rec.skel.length));
      if (!best || total < best.dist) best = { rec, dist: total };
    }
  }
  return best;
}

/** Find well-known terms in a Hebrew text. Short names need a kind word before them (משוואת / משפט / חוק ...). */
export function resolveTerms(text: string, o: { force?: boolean } = {}): TermMatch[] {
  const tokens = heTokens(text);
  const found: TermMatch[] = [];
  const used = new Set<number>();
  for (let i = 0; i < tokens.length; i++) {
    if (used.has(i)) continue;
    const prev = i > 0 ? tokens[i - 1] : '';
    const prev2 = i > 1 ? tokens[i - 2] : '';
    const kind = kindOf(prev) || (/^(?:של|ע"?ש|על שם)$/.test(prev) ? kindOf(prev2) : '');
    const afterOf = /^(?:של)$/.test(prev) && !!kind;
    const allowShort = !!(kind || o.force);
    // two-word names first (נביה סטוקס), then one word
    let hit: { rec: AliasRec; dist: number } | null = null;
    let span = 1;
    if (i + 1 < tokens.length) {
      const two = bestAlias(tokens[i] + tokens[i + 1], false);
      if (two && /[\s\-־]/.test(two.rec.raw)) { hit = two; span = 2; }
    }
    if (!hit) hit = bestAlias(tokens[i], allowShort);
    if (!hit) continue;
    const surface = tokens.slice(i, i + span).join(' ');
    // a plain Hebrew word that happens to sound like a short name must not match without a kind word
    if (!allowShort && !hit.rec.sticky) continue;
    if (hit.rec.en === 'Lamé' && !o.force && kind !== 'equation') continue;
    found.push({ surface, en: hit.rec.en, idx: hit.rec.idx, dist: hit.dist, kind: afterOf ? kind : kind, strong: hit.rec.sticky && hit.dist < 0.5 });
    for (let k = 0; k < span; k++) used.add(i + k);
  }
  // one hit per entry
  const seen = new Set<number>();
  return found.filter((f) => (seen.has(f.idx) ? false : (seen.add(f.idx), true)));
}

/** "Helmholtz equation", "Schrödinger", "Navier–Stokes equations" */
export function termLabel(m: { en: string; kind?: string }): string {
  if (!m.kind) return m.en;
  return m.kind === 'energy' ? `${m.en} free energy` : `${m.en} ${m.kind}`;
}

// ------------------------------------------------------------------ corrections
export interface Correction { meant: string; rejected: string; bare: boolean }
const STOP = new Set(['את', 'של', 'על', 'אל', 'זה', 'זאת', 'הזה', 'אותו', 'אותה', 'כבר', 'שוב', 'רק', 'אמרתי', 'לך', 'לי', 'אז', 'אבל', 'פשוט', 'תסביר', 'תגיד', 'תכתוב', 'ספר', 'ותסביר']);
function phrase(tokens: string[], from: number, max: number, to?: number): string {
  const out: string[] = [];
  for (let i = from; i < tokens.length && out.length < max && (to === undefined || i < to); i++) { if (STOP.has(tokens[i])) { if (out.length) break; continue; } out.push(tokens[i]); }
  return out.join(' ');
}

export function detectCorrection(text: string): Correction | null {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 400) return null;
  const he = /[\u0590-\u05FF]/.test(raw);
  const stripped = raw.replace(/[?!.,;:()"“”]/g, ' ').replace(/\s+/g, ' ').trim();
  if (he) {
    const toks = stripped.split(' ');
    const iNot = toks.findIndex((t, i) => i > 0 && (t === 'לא' || t === 'ולא'));
    // אמרתי X לא Y | התכוונתי (ל)X לא Y | X ולא Y
    const iSaid = toks.findIndex((t) => /^(?:אמרתי|כתבתי|התכוונתי|הכוונה|התכוונתי\s+ל|רציתי)$/.test(t) || /^התכוונתי/.test(t));
    if (iSaid >= 0 && iNot > iSaid) {
      let meant = phrase(toks, iSaid + 1, 3, iNot);
      meant = meant.replace(/^ל(?=[\u05D0-\u05EA]{3,})/, (m, off) => (toks[iSaid].startsWith('התכוונתי') && toks[iSaid] !== 'התכוונתי' ? '' : m));
      const rejected = phrase(toks, iNot + 1, 3);
      const rejectedKnown = resolveTerms(rejected, { force: true }).length > 0;
      if (meant && rejected && (rejectedKnown || !/^ל[\u05D0-\u05EA]{3,}/.test(rejected)) && (/^התכוונתי|^הכוונה/.test(toks[iSaid]) || !/^ל[\u05D0-\u05EA]{3,}/.test(meant.split(' ')[0] || ''))) return { meant: meant.replace(/^ל(?=[\u05D0-\u05EA]{4,})/, ''), rejected, bare: false };
    }
    if (iSaid >= 0 && iNot < 0) {
      const meant = phrase(toks, iSaid + 1, 3);
      if (meant && (/^התכוונתי|^הכוונה/.test(toks[iSaid]) || resolveTerms(meant, { force: true }).length)) return { meant: meant.replace(/^ל(?=[\u05D0-\u05EA]{4,})/, ''), rejected: '', bare: false };
    }
    // לא Y, X | לא Y אלא X
    if (/^(?:לא|טעית|זה לא|אתה טועה|לא נכון|זה לא מה ש|לא זה|לא על זה)/.test(stripped) && /(?:טועה|טעית|לא נכון|לא זה|לא על זה|לא מה ש|לא מה שביקשתי)/.test(stripped) && stripped.split(' ').length <= 9) return { meant: '', rejected: '', bare: true };
    const mc = raw.match(/^(?:לא|ולא)\s+([^,،]{2,60}?)\s*[,،]\s*(.{2,60})$/);
    if (mc) return { meant: phrase(mc[2].replace(/[?!.]/g, '').split(/\s+/), 0, 3), rejected: phrase(mc[1].split(/\s+/), 0, 3), bare: false };
    if (toks[0] === 'לא' && toks.length >= 3) {
      const iAla = toks.findIndex((t) => t === 'אלא');
      if (iAla > 1) return { meant: phrase(toks, iAla + 1, 3), rejected: phrase(toks, 1, 3, iAla), bare: false };
    }
    return null;
  }
  // English
  let m = stripped.match(/\b(?:i\s+(?:said|meant|mean|wrote)|no,?\s+i\s+(?:said|meant))\s+(.{2,60}?)\s*(?:,|\.|\s)\s*(?:and\s+)?not\s+(.{2,60})$/i);
  if (m) return { meant: m[1].trim(), rejected: m[2].trim(), bare: false };
  m = stripped.match(/^(?:no,?\s+)?not\s+(.{2,60}?)\s*,?\s*(?:but\s+|i\s+(?:meant|mean)\s+|rather\s+)(.{2,60})$/i);
  if (m) return { meant: m[2].trim(), rejected: m[1].trim(), bare: false };
  m = raw.match(/^(?:no,?\s+)?not\s+([^,]{2,60}?)\s*,\s*(.{2,60})$/i);
  if (m) return { meant: m[2].replace(/[?!.]+$/, '').trim(), rejected: m[1].trim(), bare: false };
  m = stripped.match(/\b(?:i\s+(?:meant|mean|said|wrote))\s+(.{2,60})$/i);
  if (m && (/\bmeant?\b/i.test(m[0]) || /[A-Z][a-z]/.test(m[1]))) return { meant: m[1].trim(), rejected: '', bare: false };
  if (/^(?:no\b|that'?s (?:wrong|not (?:it|right|what i))|wrong|you'?re wrong|not what i asked)/i.test(stripped) && stripped.split(' ').length <= 9) return { meant: '', rejected: '', bare: true };
  return null;
}

// ------------------------------------------------------------------ question classes
const SCIENCE_RX = /(משוואת|משוות|משפט|חוק\s|עיקרון|עקרון|נוסחת|נגזרת|אינטגרל|פיזיקה|כימיה|ביולוגיה|מתמטיקה|קוונט|קוואנט|תרמודינמיקה|אנטרופיה|אלקטרומגנט|מכאניקה|הידרודינמיקה|אלגברה|גיאומטריה|טופולוגיה|סטטיסטיקה|הסתברות|וקטור|מטריצה|טרנספורם|התמרת|פונקציית|אנרגיה|מהירות|תאוצה|גל|גלים|אטום|מולקולה|DNA|תא\b|equation|theorem|physics|chemistry|biology|quantum|thermodynamic|entropy|integral|derivative|matrix|vector|algorithm|formula|theory of)/i;
const FACT_LOOKUP_RX = /(מי\s+(?:היה|הייתה|היא|הוא|זכה|כתב|המציא|גילה|ייסד|הקים|מנהל|ניצח|הנשיא|ראש)|מתי\s+(?:נולד|נולדה|נפטר|נפטרה|הוקם|הוקמה|קרה|נוסד|נוסדה|יצא|יצאה|התחיל|הסתיים|נערך|נערכה|זכתה|זכה)|איפה\s+(?:נמצא|נמצאת|נולד|נערך|נערכת|גר)|היכן|כמה\s+(?:תושבים|אנשים|עולה|עולים|שוקל|גבוה|אורך|מרחק|זמן|שנים|מדינות|אנשים|קילומטר|מטר)|אוכלוסי|בירת|הבירה\s+של|נוסד|הוקם|באיזו\s+שנה|באיזה\s+שנה|מי\s+זכה|תוצאת|סיכום\s+(?:המשחק|הגמר)|\bwho\s+(?:is|was|won|wrote|invented|founded|discovered|directed|owns|leads)|\bwhen\s+(?:was|did|is|will)|\bwhere\s+(?:is|was|are|can)|\bhow\s+(?:many|much|far|tall|old|long|big|high)|population\s+of|capital\s+of|founded|born\s+in|score\s+of|results?\s+of)/i;
const CODE_UI_RX = /(\bhtml\b|\bcss\b|javascript|python|\bcode\b|קוד|סקריפט|אפליקציה|אתר|תבנה|תכתוב\s+לי\s+קוד|מחשבון)/i;

export function isFactLookup(q: string): boolean { return FACT_LOOKUP_RX.test(String(q || '')); }
export function isScienceQuestion(q: string, matches: TermMatch[] = []): boolean { return matches.length > 0 || SCIENCE_RX.test(String(q || '')); }

// ------------------------------------------------------------------ pieces for the prompt
const lastUser = (msgs: any[]): { i: number; text: string } => {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m && m.role === 'user') return { i, text: Array.isArray(m.content) ? m.content.filter((p: any) => p && p.type === 'text').map((p: any) => p.text).join('\n') : String(m.content || '') };
  }
  return { i: -1, text: '' };
};
const textOf = (m: any): string => (Array.isArray(m?.content) ? m.content.filter((p: any) => p && p.type === 'text').map((p: any) => p.text).join('\n') : String(m?.content || ''));

function appendToUser(m: any, note: string) {
  if (Array.isArray(m.content)) {
    const last = [...m.content].reverse().find((p: any) => p && p.type === 'text');
    if (last) last.text = String(last.text || '') + note; else m.content.push({ type: 'text', text: note.trim() });
  } else m.content = String(m.content || '') + note;
}

async function llmResolve(phraseHe: string, ms: number): Promise<{ term: string; conf: number } | null> {
  const out = await quickLlm(
    'You resolve Hebrew transliterations of scientific, mathematical, technical and proper names to their canonical English name. Reply with JSON only: {"term":"canonical English name incl. its kind, e.g. Helmholtz equation","conf":0-1}. If the phrase is ordinary Hebrew (not a transliterated foreign name) or you are unsure, reply {"term":"","conf":0}. Pick the closest PHONETIC match to how the Hebrew sounds, not a name that merely shares the first letters.',
    `Hebrew phrase: ${phraseHe}`,
    { maxTokens: 60, timeoutMs: ms },
  );
  const j = parseJsonLoose(out);
  if (!j || typeof j.term !== 'string' || !j.term.trim()) return null;
  return { term: j.term.trim().slice(0, 80), conf: Math.max(0, Math.min(1, Number(j.conf) || 0)) };
}

const COMMON_HE = /^(?:ה?(?:גל|גלים|אור|חום|קול|כוח|כוחות|תנועה|מצב|מרחב|זמן|חומר|אנרגיה|מהירות|תאוצה|לחץ|מסה|משקל|נפח|שטח|זווית|ישר|מעגל|משולש|ריבוע|עקומה|גבול|גזירה|רציפות|סדרה|פונקציה|אינטגרל|נגזרת|הסתברות|ממוצע|שונות|סטייה|תקן|חלוקה|כפל|חיבור|חיסור|שורש|חזקה|לוגריתם|סינוס|קוסינוס|טנגנס|ברזל|מים|אוויר|אש|אדמה|בריאות|כלכלה|ביקוש|היצע|מחיר|ריבית|אינפלציה|שוק|ממשלה|חוקה|עונש|זכויות|אזרח|מדינה|עבודה|פנסיה|מס|ירושה|חוזה|נזיקין)[\u05D0-\u05EA]{0,3})$/;
const guessUnknownName = (text: string, matched: TermMatch[]): string => {
  const toks = heTokens(text);
  for (let i = 0; i < toks.length - 1; i++) {
    if (!kindOf(toks[i])) continue;
    const cand = toks[i + 1].replace(/^[של]?ה(?=[\u05D0-\u05EA]{4,})/, '');
    if (cand.length < 4 || COMMON_HE.test(cand) || /(?:ים|ות)$/.test(cand) || kindOf(cand)) continue;
    if (matched.some((m) => heTokens(m.surface).includes(toks[i + 1]))) continue;
    return `${toks[i]} ${toks[i + 1]}`;
  }
  return '';
};

export interface AccuracyOut { block: string; userNote: string; grounded: boolean; late: boolean; resolved: string[]; rejected: string[]; ms: number; wordBudget: number; science: boolean; fact: boolean; dropFromHistory: string[] }

function groundBlock(r: any, label: string): string {
  if (!r || !r.text) return '';
  const hits = (r.hits || []).slice(0, 4).map((h: any) => `- ${String(h.title || h.url).slice(0, 90)} — ${String(h.url).slice(0, 120)}`).join('\n');
  return `[LIVE WEB RESULTS — Google, fetched just now (${label}). Treat as ground truth for the facts below; if they conflict with your memory, trust them.]\n${String(r.text).replace(/\n{3,}/g, '\n\n').slice(0, 1100)}${hits ? '\nSources:\n' + hits : ''}`;
}

/** Everything that happens before the model answers. Never throws; always returns within ~capMs. */
export async function buildAccuracy(messages: any[], o: { capMs?: number; webSearch?: boolean; json?: boolean; answerLength?: string; turbo?: boolean } = {}): Promise<AccuracyOut> {
  const t0 = Date.now();
  const capMs = o.capMs ?? 2000;
  const out: AccuracyOut = { block: '', userNote: '', grounded: false, late: false, resolved: [], rejected: [], ms: 0, wordBudget: 0, science: false, fact: false, dropFromHistory: [] };
  const msgs = (messages || []).filter((m) => m && m.role !== 'system');
  const lu = lastUser(messages || []);
  const q = lu.text.trim();
  if (!q || q.length > 1500) return out;
  const hasHe = /[\u0590-\u05FF]/.test(q);

  // --- corrections (this turn + earlier turns of the conversation)
  const rejected = new Set<string>();
  const meantNow: string[] = [];
  const lines: string[] = [];
  const userMsgs = msgs.filter((m) => m.role === 'user');
  let corrNow: Correction | null = null;
  userMsgs.forEach((m, k) => {
    const c = detectCorrection(textOf(m));
    if (!c) return;
    const isLast = k === userMsgs.length - 1;
    if (isLast) corrNow = c;
    const meantEn = c.meant ? (resolveTerms(c.meant, { force: true })[0]?.en || '') : '';
    const rejEn = c.rejected ? (resolveTerms(c.rejected, { force: true })[0]?.en || c.rejected) : '';
    if (rejEn && rejEn !== meantEn) rejected.add(rejEn);
    if (isLast && c.meant) meantNow.push(meantEn ? termLabel({ ...resolveTerms(c.meant, { force: true })[0], kind: guessKindFromHistory(msgs) }) : c.meant);
  });

  function guessKindFromHistory(ms: any[]): string {
    for (let i = ms.length - 1; i >= 0; i--) { if (ms[i].role !== 'user') continue; const t = heTokens(textOf(ms[i])); for (const w of t) { const k = kindOf(w); if (k) return k; } }
    return '';
  }

  // --- term resolution on the current question (and on the previous question when this turn is a correction)
  let matches = resolveTerms(q);
  let baseQuestion = q;
  if (corrNow) {
    const prevUser = userMsgs.length > 1 ? textOf(userMsgs[userMsgs.length - 2]).trim() : '';
    if (prevUser && !detectCorrection(prevUser)) baseQuestion = prevUser;
    if (!matches.length) matches = resolveTerms(corrNow.meant, { force: true });
  }
  const isNewTopic = !corrNow;
  const prevAssistant = [...msgs].reverse().find((m) => m.role === 'assistant');
  // bare rejection ("לא זה", "that's wrong"): reject whatever terms the last answer was about
  if (corrNow && (corrNow as Correction).bare && prevAssistant) {
    for (const m of resolveTerms(textOf(prevAssistant), { force: false })) rejected.add(m.en);
  }
  // drop answers about a rejected term from the context
  if (rejected.size) {
    for (const m of msgs) {
      if (m.role !== 'assistant') continue;
      const tx = textOf(m);
      for (const r of rejected) {
        const first = r.split(/[–\- ]/)[0];
        if (first.length >= 3 && new RegExp(first, 'i').test(tx)) { out.dropFromHistory.push(tx.slice(0, 40)); (m as any).__drop57 = r; break; }
      }
    }
  }

  const labels = matches.map((m) => termLabel(m));
  const meantFinal = meantNow.length ? meantNow : labels;
  out.resolved = meantFinal.slice();
  out.rejected = [...rejected];
  out.science = isScienceQuestion(q, matches) || isScienceQuestion(baseQuestion, matches);
  out.fact = isFactLookup(q) || isTimeSensitive(q);

  // --- unknown technical term: quick LLM + Google in parallel (capped)
  let unknownPhrase = '';
  if (hasHe && !matches.length && !corrNow) unknownPhrase = guessUnknownName(q, matches);
  const wantGround = !!o.webSearch && !o.json && !o.turbo && googleSearchAvailable() && !CODE_UI_RX.test(q) && (out.fact || !!unknownPhrase);
  const tasks: Array<Promise<any>> = [];
  let groundRes: any = null, llmRes: any = null;
  let groundQ = '';
  if (wantGround) {
    groundQ = unknownPhrase ? `What is "${unknownPhrase}"? It is a Hebrew transliteration of a scientific/technical/proper name — find the canonical English name and what it is.` : (corrNow ? baseQuestion : q);
    const he = hasHe;
    const prompt = unknownPhrase
      ? `Search Google. The Hebrew phrase "${unknownPhrase}" is a transliterated scientific / technical / proper name. Reply in at most 40 words: the canonical English name it most likely refers to (closest phonetic match) and one line on what it is. No preamble.`
      : `Search Google and answer in at most 45 words with the exact key facts (names, numbers, dates). Today: ${new Date().toISOString().slice(0, 10)}. Answer language: ${he ? 'Hebrew' : 'English'}. No preamble, no markdown.\nQuestion: ${groundQ}`;
    tasks.push(googleSearch(groundQ, { he, timeoutMs: capMs + 150, minMs: 1300, tokens: 120, prompt, models: ['gemini-3.5-flash-lite'] }).then((r) => { groundRes = r; }).catch(() => {}));
  }
  if (unknownPhrase) tasks.push(llmResolve(unknownPhrase, Math.min(1400, capMs)).then((r) => { llmRes = r; }).catch(() => {}));
  if (tasks.length) {
    const deadline = new Promise<void>((res) => setTimeout(res, capMs));
    await Promise.race([Promise.allSettled(tasks).then(() => {}), deadline]);
    out.late = wantGround && !groundRes;
  }
  if (llmRes && llmRes.conf >= 0.6) { meantFinal.push(llmRes.term); out.resolved.push(llmRes.term); out.science = true; }

  // --- assemble
  const parts: string[] = [];
  if (corrNow && (meantFinal.length || (corrNow as Correction).bare || rejected.size)) {
    const meant = meantFinal.join(' / ') || (corrNow as Correction).meant;
    const rej = [...rejected].join(', ');
    parts.push(`[USER CORRECTION — HARD RULE, overrides everything else]
The user just told you that you misunderstood them. ${meant ? `They mean: ${meant}${(corrNow as Correction).meant ? ` (they wrote "${(corrNow as Correction).meant}")` : ''}.` : ''} ${rej ? `They do NOT mean: ${rej}. Do not explain, define, compare or even describe ${rej} again; never come back to that interpretation in this conversation.` : 'Do not repeat your previous interpretation.'}
Start with ONE short apology clause in the user's language (e.g. "סליחה, התכוונת ל-…"), then answer the user's ORIGINAL question about ${meant || 'the corrected topic'}: "${baseQuestion.slice(0, 240)}".`);
  } else if (rejected.size) {
    parts.push(`[REJECTED INTERPRETATIONS — the user already corrected you: they do NOT mean ${[...rejected].join(', ')}. Never explain or bring up ${[...rejected].join(', ')} unless the user asks for it by name.]`);
  }
  if (matches.length && !corrNow) {
    parts.push(`[TERM RESOLVED — spelling fix] ${matches.map((m) => `The user wrote "${m.surface}" in Hebrew; it is "${termLabel(m)}" (pronounced like the English name ${m.en}). The user means: ${termLabel(m)}. Do NOT substitute a similar-sounding term${TERMS57[m.idx].also?.length ? ` (such as ${TERMS57[m.idx].also!.join(', ')})` : ''}.`).join(' ')}`);
  }
  const hintTerms = new Set<number>(matches.map((m) => m.idx));
  if (corrNow) for (const m of resolveTerms(corrNow.meant, { force: true })) hintTerms.add(m.idx);
  const hints = [...hintTerms].map((i) => TERMS57[i]).filter((t) => t && t.hint).map((t) => `${t.en}: ${t.hint}`);
  if (hints.length) parts.push(`[VERIFIED REFERENCE — accurate facts to rely on]\n${hints.join('\n').slice(0, 1400)}`);
  if (out.fact && !groundRes && !unknownPhrase) parts.push('[FACT RULES: the live web check did not return in time. Answer from your own knowledge ONLY what you are sure about; if unsure about a name, number, date or score, say so in a few words instead of guessing. Never invent details.]');
  if (llmRes && llmRes.conf >= 0.6) parts.push(`[TERM RESOLVED] "${unknownPhrase}" is a Hebrew transliteration of: ${llmRes.term}. The user means: ${llmRes.term}.`);
  if (groundRes && groundRes.text) {
    out.grounded = true;
    parts.push(groundBlock(groundRes, unknownPhrase ? 'term lookup' : 'facts'));
    if (!unknownPhrase) parts.push('[FACT RULES: answer ONLY from the LIVE WEB RESULTS above for names, numbers, dates and scores; do not add any detail that is not in them; keep the answer short and exact.]');
    if (unknownPhrase && !(llmRes && llmRes.conf >= 0.6)) parts.push(`[TERM CHECK] Treat the Google result above as the identification of "${unknownPhrase}". If it names a different well-known term than the one that merely sounds similar, use the Google one.`);
  }

  // --- length budget so the answer is complete by ~5.5s (only when the user did not ask for long form)
  const len = String(o.answerLength || 'medium').toLowerCase();
  const longForm = /^(long|detailed|detail|extensive|deep)$/.test(len);
  if (!longForm && !o.json && !CODE_UI_RX.test(q)) {
    const words = out.grounded || out.fact ? 80 : (out.science ? 150 : 0);
    if (words) {
      out.wordBudget = words;
      parts.push(`[ANSWER BUDGET: the whole answer must fit in about ${words} words (it is streamed and must finish within ~3 seconds). Lead with the direct answer in the first sentence, then the most important formula/facts. No preamble, no repeating the question, no closing offers.${hasHe ? ' Write in Hebrew; keep formulas, symbols and names in Latin/LaTeX as usual.' : ''}]`);
    }
  }
  if (meantFinal.length && !corrNow) {
    out.userNote = `\n\n[Interpretation note for the assistant: the user means ${meantFinal.join(' / ')}.]`;
  } else if (corrNow && meantFinal.length) {
    out.userNote = `\n\n[Interpretation note for the assistant: the user means ${meantFinal.join(' / ')}${rejected.size ? `, NOT ${[...rejected].join(', ')}` : ''}. Answer the original question: "${baseQuestion.slice(0, 240)}".]`;
  }
  out.block = parts.join('\n\n');
  out.ms = Date.now() - t0;
  void isNewTopic;
  return out;
}

const PATHS = new Set(['/api/chat/stream', '/api/chat']);

/** Runs before the knowledge middleware. Replaces rejected answers in the history, adds the accuracy block. */
export function accuracyMiddleware() {
  return async (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    if (req.method !== 'POST' || !PATHS.has(req.path) || !Array.isArray(req.body?.messages)) return next();
    try {
      const body: any = req.body;
      const level = Number(body.level);
      const mode = String(body.mode || '').toLowerCase();
      const turbo = level === 0 || level === 4 || mode === 'fast' || mode === 'ultra';
      const msgs: any[] = body.messages;
      const sysText = msgs.filter((m) => m && m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
      if (/\[TERM RESOLVED|USER CORRECTION — HARD RULE/.test(sysText)) return next();
      const lu = lastUser(msgs);
      if (!lu.text.trim() || lu.text.length > 1500 || /^\s*(?:\/|data:)/.test(lu.text)) return next();
      // greetings / small talk: nothing to do (keeps `hi` on the instant path)
      if (lu.text.trim().length < 14 && !/[\u0590-\u05FF]{4,}/.test(lu.text)) return next();
      const r = await buildAccuracy(msgs, { webSearch: body.webSearch !== false, json: !!body.json, answerLength: typeof body.answerLength === 'string' ? body.answerLength : undefined, turbo });
      if (!r.block && !r.userNote && !r.dropFromHistory.length) return next();
      (req as any).__acc57 = { grounded: r.grounded, late: r.late, ms: r.ms, resolved: r.resolved, rejected: r.rejected, science: r.science || r.fact, budget: r.wordBudget > 0, noSmall: r.fact };
      if (r.late || r.grounded) (req as any).__acc57Searched = true;
      const next_msgs = msgs.map((m) => {
        if (m && m.role === 'assistant' && m.__drop57) {
          const clone = { ...m }; delete clone.__drop57;
          return { ...clone, content: `[Earlier answer withdrawn: it explained "${m.__drop57}", which the user said they did NOT mean.]` };
        }
        return m;
      });
      const li = lastUser(next_msgs).i;
      if (li >= 0 && r.userNote) { const c = { ...next_msgs[li] }; if (Array.isArray(c.content)) c.content = c.content.map((p: any) => ({ ...p })); appendToUser(c, r.userNote); next_msgs[li] = c; }
      body.messages = r.block ? [{ role: 'system', content: r.block }, ...next_msgs] : next_msgs;
      if (process.env.LZ_ACC_DEBUG === '1') console.log(`[acc57] ms=${r.ms} resolved=${JSON.stringify(r.resolved)} rejected=${JSON.stringify(r.rejected)} grounded=${r.grounded} late=${r.late} words=${r.wordBudget}`);
    } catch (e: any) { if (process.env.LZ_ACC_DEBUG === '1') console.log('[acc57] error', e?.message); }
    next();
  };
}
