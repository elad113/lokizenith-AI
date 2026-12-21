/**
 * BUI-40: robust Hebrew/English detection for the live voice call.
 * Pure functions (no I/O) so they can be unit-tested with mocked speech-to-text results.
 */
export type SttPass = { text: string; label: string; duration: number; logprob: number; noSpeech: number };
export type LangCtx = { ui?: string; prev?: string[]; lock?: string };

const HE_RE = /[\u0590-\u05FF]/;
const HE_LETTERS = /[\u05D0-\u05EA]/g;
export const hasHebrew = (s: string) => HE_RE.test(s);
export const hebrewLetterCount = (s: string) => (s.match(HE_LETTERS) || []).length;
export const wordCount = (s: string) => (s.trim().match(/\S+/g) || []).length;

/** Common Hebrew greetings/phrases that speech-to-text often writes in Latin letters ("Shalom.", "Ma nishma"). */
const GREETINGS: Array<[string[], string]> = [
  [['shalom', 'shalom aleichem', 'shalom aleikhem', 'shalom alechem', 'shlom', 'sholom', 'shalum', 'shalam', 'sha lom', 'shaalom'], 'שלום'],
  [['shalom lecha', 'shalom lekha', 'shalom lach', 'shalom lakh'], 'שלום לך'],
  [['ma shlomcha', 'ma shlomkha', 'ma shlomech', 'ma shlomeh', 'ma shlomha', 'ma shlomcho', 'ma shlomo', 'mah shlomcha', 'ma shlomach'], 'מה שלומך'],
  [['ma nishma', 'mah nishma', 'ma nishmah', 'ma nishama', 'manishma', 'ma nishmaa'], 'מה נשמע'],
  [['ma kore', 'ma koreh', 'mah kore'], 'מה קורה'],
  [['ma hainyanim', 'ma ha inyanim', 'ma hainyanim', 'ma haynyanim'], 'מה העניינים'],
  [['toda', 'todah', 'toda raba', 'todah rabah', 'toda rabba', 'todah raba'], 'תודה רבה'],
  [['boker tov', 'boker tob', 'boker tove'], 'בוקר טוב'],
  [['erev tov', 'erev tob'], 'ערב טוב'],
  [['laila tov', 'layla tov', 'lila tov', 'leila tov'], 'לילה טוב'],
  [['tzohorayim tovim', 'tsohorayim tovim'], 'צהריים טובים'],
  [['bevakasha', 'bevakashah', 'bevakasa'], 'בבקשה'],
  [['slicha', 'sliha', 'selicha', 'slichah'], 'סליחה'],
  [['ahlan', 'ahalan', 'ahalan vesahalan', 'ahlan vesahlan'], 'אהלן'],
  [['hi shalom', 'hey shalom', 'hello shalom'], 'היי שלום'],
  [['sababa'], 'סבבה'],
  [['yalla', 'yala'], 'יאללה'],
  [['lehitraot', 'lehitraot', 'lehit raot'], 'להתראות'],
  [['hodaya', 'hodaa'], 'הודעה'],
];
const normLatin = (s: string) => s.toLowerCase().replace(/[^a-z\s'’-]/g, ' ').replace(/['’-]/g, '').replace(/\s+/g, ' ').trim();
function lev(a: string, b: string): number {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
/** Returns the Hebrew spelling when the WHOLE utterance is a known Hebrew greeting written in Latin letters. */
export function hebrewGreetingFromLatin(text: string, fuzzy = false): string | null {
  const n = normLatin(text); if (!n || n.length > 40) return null;
  const flat = n.replace(/\s/g, '');
  for (const [forms, he] of GREETINGS) {
    for (const f of forms) {
      if (n === f || flat === f.replace(/\s/g, '')) return he;
    }
  }
  if (fuzzy && flat.length >= 5) {
    for (const [forms, he] of GREETINGS) for (const f of forms) { const ff = f.replace(/\s/g, ''); if (ff.length >= 5 && lev(flat, ff) <= 1) return he; }
  }
  return null;
}

/** Whisper writes the prompt back on silence/noise: treat that as "nothing heard". */
const PROMPT_BITS = ['שלום, מה נשמע', 'hello, how are you', 'מה שלומך? מה נשמע', 'lokizenith', 'תודה רבה.'];
export function isPromptEcho(text: string, prompt: string): boolean {
  const t = text.replace(/[\s.,!?]/g, '').toLowerCase(); const p = prompt.replace(/[\s.,!?]/g, '').toLowerCase();
  if (!t) return false;
  if (p.length > 12 && t.length >= p.length * 0.8 && (t.includes(p) || p.includes(t))) return true;
  return PROMPT_BITS.slice(0, 3).some((b) => t.includes(b.replace(/[\s.,!?]/g, '').toLowerCase()) && t.length > 18);
}

export function languageBias(ctx: LangCtx): 'he' | 'en' | '' {
  if (ctx.lock === 'he' || ctx.lock === 'en') return ctx.lock;
  const prev = (ctx.prev || []).slice(-3);
  const he = prev.filter((l) => l === 'he').length, en = prev.filter((l) => l === 'en').length;
  if (prev.length && prev[prev.length - 1] === 'he') return 'he';
  if (he >= 2) return 'he';
  if (en >= 2 && ctx.ui !== 'he') return 'en';
  if (ctx.ui === 'he') return 'he';
  return '';
}
/** Short clips are where Whisper's language guess is least reliable. */
export const isShortClip = (p: SttPass) => p.duration > 0 ? p.duration < 3.2 : wordCount(p.text) <= 3;
/**
 * A Latin result that Whisper itself labels English with a sane score is trusted: a Hebrew-forced pass on English audio just
 * *translates* it ("Hello" -> "שלום") with a similar score, so the scores of the two passes cannot be compared.
 * The Hebrew pass is only used when the automatic pass is doubtful (empty, another language label, very low score) or
 * the text is a Hebrew greeting spelled in Latin letters.
 */
export function latinLooksDoubtful(a: SttPass): boolean {
  if (!a.text) return true;
  if (hasHebrew(a.text)) return false;
  if (!/[a-z]/i.test(a.text)) return true;                       // Arabic / Cyrillic / digits only on a bilingual call
  if (a.label && a.label !== 'en') return true;                  // whisper guessed Vietnamese/Welsh/... for what is probably Hebrew
  if (a.logprob < -0.9) return true;
  return !!hebrewGreetingFromLatin(a.text, true);
}
/** Should we spend a second (Hebrew-forced) pass for an auto-detected result? */
export function needsHebrewRerun(auto: SttPass, bias: string): boolean {
  if (hasHebrew(auto.text)) return false;
  if (!auto.text) return bias === 'he';                          // nothing heard on a Hebrew-biased call: a forced pass often recovers it
  return latinLooksDoubtful(auto) && (bias === 'he' || isShortClip(auto));
}

export type Decision = { text: string; lang: string; via: 'script' | 'greeting' | 'rerun' | 'auto' | 'lock' | 'empty' };
/** Decide the final transcript + language from the automatic pass and the optional Hebrew-forced pass. */
export function decideStt(auto: SttPass | null, he: SttPass | null, ctx: LangCtx, whisperLangToCode: (l: string) => string): Decision {
  const bias = languageBias(ctx);
  if (ctx.lock === 'he' && (he || auto)) { const p = (he && he.text) ? he : auto!; return { text: p.text, lang: 'he', via: 'lock' }; }
  const a = auto || { text: '', label: '', duration: 0, logprob: -9, noSpeech: 0 };
  if (hasHebrew(a.text)) return { text: a.text, lang: 'he', via: 'script' };
  const greet = hebrewGreetingFromLatin(a.text, bias === 'he');
  const heOk = !!he && hebrewLetterCount(he.text) >= 2 && he.logprob > -1.2;
  if (heOk && (latinLooksDoubtful(a) || greet)) return { text: he!.text, lang: 'he', via: 'rerun' };
  if (greet) return { text: greet, lang: 'he', via: 'greeting' };
  if (!a.text) return { text: '', lang: bias || 'en', via: 'empty' };
  if (/[\u0600-\u06FF]/.test(a.text)) return { text: a.text, lang: 'ar', via: 'script' };
  if (/[\u0400-\u04FF]/.test(a.text)) return { text: a.text, lang: 'ru', via: 'script' };
  const wl = whisperLangToCode(a.label);
  return { text: a.text, lang: ctx.lock === 'en' ? 'en' : (['en', 'es', 'fr', 'de'].includes(wl) ? wl : 'en'), via: ctx.lock === 'en' ? 'lock' : 'auto' };
}
