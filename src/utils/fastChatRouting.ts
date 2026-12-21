import { thinkingBudget } from '../server/thinkingBudgets.ts';
export type FastThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';

export interface FastChatRouteInput {
  level?: number;
  mode?: string;
  answerLength?: string;
  maxTokens?: number;
  isLslChat?: boolean;
  userText?: string;
}

export interface FastChatRoutePlan {
  isTurbo: boolean;
  isUltra: boolean;
  isFastMode: boolean;
  isCodeOrUi: boolean;
  preferQuality: boolean;
  primaryModel: string;
  primaryThinking: FastThinkingLevel;
  secondaryModel: string;
  secondaryThinking: FastThinkingLevel;
  /** Delay before launching secondary model if primary has not emitted its first token yet. */
  hedgeDelayMs: number;
  /** Overall Gemini first-token deadline before falling back to secondary providers. */
  firstTokenTimeoutMs: number;
  /** Cooldown applied only on actual API error (kept short for lite model so transient hiccups recover fast). */
  errorCooldownMs: number;
  /** OVH Kepler fallback first-token deadline. */
  ovhTimeoutMs: number;
  maxOutputTokens: number;
}

const FAST_MODE_TOKEN_CAPS: Record<string, number> = {
  short: 420,
  medium: 1100,
  detailed: 16384,
  long: 32768,
};

/** Output ceilings per answer length. Detailed/Long are lifted far past the old 8k limit (providers cap further). */
export const LONG_FORM_TOKEN_CAPS: Record<string, number> = { detailed: 16384, long: 32768 };

export function isLongFormLength(answerLength: unknown): boolean {
  const v = String(answerLength || '').trim().toLowerCase();
  return v === 'detailed' || v === 'detail' || v === 'long' || v === 'extensive' || v === 'deep';
}

export function detectCodeOrUiRequest(text: string): boolean {
  const s = String(text || '');
  if (!s.trim()) return false;
  const en = /\b(html|css|javascript|typescript|python|react|lsl|matlab|sql|java|c\+\+|rust|golang|code|script|program|widget|calculator|dashboard|landing\s*page|mini[- ]?app|simulator|build\s+(me\s+)?a|create\s+(me\s+)?a|make\s+(me\s+)?a|write\s+(a\s+)?(function|class|script|code|app|ui|game)|interactive\s+(ui|app|tool|demo|quiz|chart))\b/i.test(s);
  // Nouns still count on their own (same as before). Hebrew "make/build me …" only counts when a code/UI noun is also present, so a syllabus or markdown table request stays on the chat fast path.
  const heNoun = /(קוד|סקריפט|מחשבון|אפליקציה|אתר|ממשק|טבלה\s+אינטראקטיבית|משחק)/i.test(s);
  const heVerb = /(תבנה|בנה\s+לי|תיצור|צור\s+לי|תכין\s+לי)/i.test(s);
  return en || heNoun || (heVerb && heNoun);
}

export function planFastChatRoute(input: FastChatRouteInput = {}): FastChatRoutePlan {
  const level = Number.isFinite(Number(input.level)) ? Number(input.level) : 1;
  const mode = String(input.mode || '').trim().toLowerCase();
  const isUltra = level === 4 || mode === 'ultra';
  const isTurbo = level === 0 || mode === 'fast' || mode === 'turbo';
  const isFastMode = isTurbo || isUltra;
  const isLslChat = Boolean(input.isLslChat);
  const isCodeOrUi = isLslChat || detectCodeOrUiRequest(input.userText || '');
  const lenKey = String(input.answerLength || 'medium').trim().toLowerCase();
  const longCap = LONG_FORM_TOKEN_CAPS[lenKey === 'detail' ? 'detailed' : lenKey === 'extensive' || lenKey === 'deep' ? 'long' : lenKey] || 0;
  const requestedMax = longCap
    ? Math.max(Math.min(Number(input.maxTokens) || longCap, longCap), longCap)
    : Math.min(Math.max(Number(input.maxTokens) || 4096, 200), 8192);

  if (isLslChat) {
    return {
      isTurbo,
      isUltra,
      isFastMode,
      isCodeOrUi: true,
      preferQuality: true,
      primaryModel: 'gemini-4-hydrogen',
      primaryThinking: 'MEDIUM',
      secondaryModel: 'gemini-3.1-flash-lite',
      secondaryThinking: 'LOW',
      hedgeDelayMs: 0,
      firstTokenTimeoutMs: 11000,
      errorCooldownMs: 15000,
      ovhTimeoutMs: 2800,
      maxOutputTokens: 8192,
    };
  }

  if (isFastMode) {
    const cap = isCodeOrUi
      ? Math.max(requestedMax, 3600)
      : Math.min(requestedMax, FAST_MODE_TOKEN_CAPS[lenKey] ?? FAST_MODE_TOKEN_CAPS.medium);
    return {
      isTurbo,
      isUltra,
      isFastMode: true,
      isCodeOrUi,
      preferQuality: false,
      primaryModel: 'gemini-3.1-flash-lite',
      primaryThinking: isUltra ? 'LOW' : 'MINIMAL',
      secondaryModel: 'gemini-4-hydrogen',
      secondaryThinking: 'LOW',
      hedgeDelayMs: isUltra ? 750 : 1100,
      firstTokenTimeoutMs: thinkingBudget(isUltra ? 4 : 0).ttftMs,
      errorCooldownMs: 6000,
      ovhTimeoutMs: 1350,
      maxOutputTokens: longCap ? Math.max(cap, 250) : Math.min(Math.max(cap, 250), 8192),
    };
  }

  const deepThinking: FastThinkingLevel = level >= 3 ? 'MEDIUM' : 'LOW';
  return {
    isTurbo: false,
    isUltra: false,
    isFastMode: false,
    isCodeOrUi,
    preferQuality: false,
    primaryModel: 'gemini-4-hydrogen',
    primaryThinking: deepThinking,
    secondaryModel: 'gemini-3.1-flash-lite',
    secondaryThinking: 'MINIMAL',
    hedgeDelayMs: 2200,
    firstTokenTimeoutMs: thinkingBudget(level).ttftMs,
    errorCooldownMs: 15000,
    ovhTimeoutMs: 2500,
    maxOutputTokens: requestedMax,
  };
}

export function buildFastSpeedDirective(input: FastChatRouteInput = {}): string {
  const plan = planFastChatRoute(input);
  if (input.isLslChat || !plan.isFastMode) return '';
  if (isLongFormLength(input.answerLength)) return '';

  const noWidgetsHint = plan.isCodeOrUi
    ? ''
    : ' Do NOT emit heavy JSON loki-* widget blocks or long ASCII/Mermaid diagrams unless the user explicitly asks for one — use crisp Markdown headings, bullets, or a compact Markdown table instead.';

  if (plan.isUltra) {
    return `\n\n[ULTRA SPEED + PRECISION MODE: Deliver the single best, deepest, most accurate answer possible within 1-3.5 seconds. Lead immediately with the direct conclusion on sentence 1 with zero filler or preamble, include concrete facts/examples/code where helpful, and structure clearly in the user's language.${noWidgetsHint}]`;
  }

  return `\n\n[TURBO SPEED MODE: Deliver the clearest, highest-value answer in 0.5-3 seconds. Start immediately with the direct answer on sentence 1, keep every sentence high-signal with zero filler or repetition, and give a complete, helpful response in the user's language.${noWidgetsHint}]`;
}

/** Hard floors for Long / Detailed — even a simple question must meet these. */
export const LONG_FORM_MIN_WORDS: Record<'long' | 'detailed', number> = { long: 400, detailed: 700 };

/**
 * Detailed/Long: pick a word target from how big the question is. Floors stay at 400 (Long)
 * and 700 (Detailed); richer multi-part questions get much longer, complete answers.
 */
export function longFormTargetWords(answerLength: unknown, userText: string): number {
  const v = String(answerLength || '').trim().toLowerCase();
  const isLong = v === 'long' || v === 'extensive' || v === 'deep';
  const isDetailed = v === 'detailed' || v === 'detail';
  if (!isLong && !isDetailed) return 0;
  const t = String(userText || '').slice(0, 4000);
  const parts = (t.match(/[,;:\n?]|\band\b|\bvs\.?\b|\bor\b|،| ו| או /gi) || []).length + 1;
  const asksBig = /\b(complete|full|in[- ]depth|everything|exhaustive|comprehensive|guide|tutorial|walkthrough|step[- ]by[- ]step|from scratch|book|chapter|course|essay|report|thesis)\b|מדריך|מלא|מקיף|לעומק|הכל|שלב אחר שלב|מאפס|עבודה|סיכום מלא/i.test(t);
  let level = 0;
  if (t.length > 80 || parts >= 3) level = 1;
  if (t.length > 200 || parts >= 6) level = 2;
  if (t.length > 450 || parts >= 11) level = 3;
  if (asksBig) level = Math.min(3, level + 1);
  const LONG = [1500, 3500, 6500, 10000];
  const DETAILED = [700, 1600, 3000, 4500];
  const target = (isLong ? LONG : DETAILED)[level];
  const floor = isLong ? LONG_FORM_MIN_WORDS.long : LONG_FORM_MIN_WORDS.detailed;
  return Math.max(floor, target);
}

export function buildLongFormDirective(answerLength: unknown, userText: string): string {
  const words = longFormTargetWords(answerLength, userText);
  if (!words) return '';
  const v = String(answerLength || '').trim().toLowerCase();
  const isLong = v === 'long' || v === 'extensive' || v === 'deep';
  const floor = isLong ? LONG_FORM_MIN_WORDS.long : LONG_FORM_MIN_WORDS.detailed;
  return `\n\n[LENGTH TARGET FOR THIS QUESTION: write at least ${floor.toLocaleString('en-US')} words (a hard floor) and aim for about ${words.toLocaleString('en-US')} words. Even a short or simple question must be expanded thoroughly on the topic — background, explanations, examples and nuances — structured with headings. Lead with the direct answer in the first sentence so the reply starts immediately, then keep writing until the floor is met. Cover every part of the question fully, with headings, examples, tables and complete code where relevant. Do not stop early, do not summarise unfinished sections, never truncate code, and end with a clear conclusion. Do not pad with filler; every paragraph should add useful depth.]`;
}

export interface LightChatInput {
  hasInlineMedia?: boolean;
  isLslChat?: boolean;
  isCodeOrUi?: boolean;
  level?: number;
  mode?: string;
  answerLength?: string;
  chain?: string;
  userText?: string;
  env?: Record<string, string | undefined>;
}

/**
 * BUI-28 (2026-11-27): which chat turns start on the fast lane. Everything heavy keeps the existing chains:
 * code/UI/LSL, photos or video, Extra High (draft + review), the explicit Gemini chain and long
 * prompts. BUI-44: Turbo/Ultra Long and Detailed answers also start on the fast lane (first text must not wait).
 * LZ_CHAT_FASTLANE=0 turns the fast lane off without a code change.
 */
export function isLightChatTurn(input: LightChatInput = {}): boolean {
  const env = input.env || process.env;
  if (String(env.LZ_CHAT_FASTLANE || '') === '0') return false;
  if (input.hasInlineMedia || input.isLslChat || input.isCodeOrUi) return false;
  if (String(input.chain || '').toLowerCase() === 'gemini') return false;
  const level = Number(input.level);
  const mode = String(input.mode || '').toLowerCase();
  if (level === 3 && mode !== 'fast' && mode !== 'turbo' && mode !== 'ultra') return false;
  // BUI-44: Turbo/Ultra stay on the fast lane even for Long/Detailed so the first
  // sentence is not blocked by the long-form (Cerebras-first) chain. Other modes
  // still keep Long/Detailed off the short-answer lane (BUI-39).
  const isFastMode = level === 0 || level === 4 || mode === 'fast' || mode === 'turbo' || mode === 'ultra';
  if (isLongFormLength(input.answerLength) && !isFastMode) return false;
  const text = String(input.userText || '').trim();
  const maxChars = Number(env.LZ_CHAT_FASTLANE_MAX_CHARS) || 600;
  return text.length > 0 && text.length <= maxChars;
}

/** BUI-28: a short factual question ("when was…", "who is…", "מתי…") that needs a direct answer, not an essay. */
export function isSimpleFactQuestion(userText: string): boolean {
  const t = String(userText || '').trim();
  if (!t || t.length > 90 || t.includes('\n')) return false;
  if (/\b(explain|describe|compare|analy[sz]e|essay|guide|tutorial|step[- ]by[- ]step|in detail|detailed|pros and cons|history of|write|list)\b|הסבר|תסביר|תאר|השווה|נתח|חיבור|מדריך|בפירוט|באריכות|כתוב|תכתוב|רשימה/i.test(t)) return false;
  return /^(when|who|whom|what|which|where|how (many|much|old|long|tall|far|big)|is|are|was|were|did|does|do|can)\b/i.test(t) || /^(מתי|מי|מה|איזה|איזו|אילו|איפה|היכן|כמה|האם|באיזה|באיזו)(\s|$)/.test(t);
}

/** BUI-28: keeps simple factual questions short in Short/Medium. BUI-39: never applied to Long or Detailed. */
export function buildSimpleQuestionDirective(answerLength: string | undefined, userText: string): string {
  const len = String(answerLength || 'medium').trim().toLowerCase();
  if (len === 'short' || isLongFormLength(len)) return '';
  if (!isSimpleFactQuestion(userText)) return '';
  const words = len === 'medium' ? 90 : 160;
  return `\n\n[SIMPLE QUESTION: this is a short factual question. Put the exact answer in the first sentence, then add at most 2-3 short sentences or bullets of the most useful context (about ${words} words in total). No headings, no tables, no long sections. If the user asks for more, give more.]`;
}

/**
 * BUI-46 (2026-11-27): greetings, thanks and other small talk ("היי", "hi", "תודה", "מה נשמע") skip every extra
 * step: no long-form floor, no length/structure directives, no visited-page context, a tiny system prompt and a
 * parallel race on the fastest lane models. Whatever length the user picked, a greeting gets a 1-2 sentence reply.
 */
const TRIVIAL_RX = new RegExp(
  '^(?:' + [
    'h+i+', 'h+e+y+', 'hello+', 'hiya', 'yo+', 'sup', "what'?s up", 'wassup', 'howdy', 'hola', 'shalom', 'good (?:morning|afternoon|evening|night)', 'gm', 'gn',
    'how are (?:you|u)(?: doing)?', 'how(?:\'s| is) it going', 'thanks?(?: you)?(?: (?:so|very) much)?', 'thx', 'ty', 'ok(?:ay)?', 'cool', 'nice', 'great', 'bye', 'cya', 'see (?:you|ya)',
    'היי+', 'הי', 'הייי*', 'שלום', 'אהלן', 'אהלן וסהלן', 'הלו', 'מה קורה', 'מה נשמע', 'מה המצב', 'מה שלומך', 'מה העניינים', 'מה איתך', 'בוקר טוב', 'ערב טוב', 'צהריים טובים', 'לילה טוב',
    'תודה(?: רבה)?', 'תודה לך', 'סבבה', 'אחלה', 'יופי', 'מעולה', 'אוקיי?', 'בסדר', 'ביי', 'להתראות', 'יאללה ביי', 'אהבתי',
  ].join('|') + ')(?:\\s+(?:there|lokizen|loki|bro|man|dude|אחי|לוקי|לוקיזן|גבר))?[\\s!.?,:)😊🙂👋❤️]*$', 'iu');
export function isTrivialChatTurn(userText: string): boolean {
  const t = String(userText || '').trim().replace(/\s+/g, ' ');
  if (!t || t.length > 40 || t.includes('\n')) return false;
  if (TRIVIAL_RX.test(t)) return true;
  // "היי מה קורה", "hi, how are you?" — two small-talk parts
  const parts = t.split(/[,!.?]+\s*|\s+(?=מה|how|what)/i).map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 && parts.length <= 3 && parts.every((p) => TRIVIAL_RX.test(p));
}

/** BUI-46: canned small-talk reply used only when no fast model streams within the greeting budget. */
export function trivialChatFallback(userText: string): string {
  const he = /[\u0590-\u05FF]/.test(String(userText || ''));
  if (/תודה|thank|thx|\bty\b/i.test(userText)) return he ? 'בכיף! אם צריך עוד משהו, אני כאן.' : "You're welcome! Let me know if you need anything else.";
  if (/ביי|להתראות|bye|cya|see you|לילה טוב|good night/i.test(userText)) return he ? 'להתראות! אני כאן מתי שתצטרך.' : "Bye! I'm here whenever you need me.";
  return he ? 'היי! מה שלומך? במה אפשר לעזור היום?' : "Hey! How's it going? What can I help you with today?";
}
