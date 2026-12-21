/**
 * BUI-17 voice call backend.
 *   GET  /api/voice/voices          -> voice catalog (public names only)
 *   POST /api/voice/tts             -> { text, voice, lang? } => audio/mpeg (neural voices, fallback to /api/tts chain on the client)
 *   POST /api/voice/stt             -> { audio(b64), mime } => { text, lang } with automatic language detection (he/en+)
 */
import type express from 'express';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import { neuralTtsToken, adjustSkew, NEURAL_TTS_CLIENT_TOKEN } from './neuralTtsToken.ts';
import { streamKeyedAiChain } from './aiKeyChain.ts';
import { decideStt, languageBias, needsHebrewRerun, isPromptEcho, type SttPass, type LangCtx } from './voiceLang.ts';
import { currentFactsBlock, isTimeSensitive, liveSearchBlock } from './currentKnowledge.ts';

type VoiceDef = { id: string; name: string; gender: 'male' | 'female'; style: string; en: string; he: string; pitch: string; rate: string; heRate?: string; hePitch?: string };
/** Six distinct personalities. English uses different neural speakers; Hebrew uses the two native speakers with per-voice pitch/rate. */
export const VOICES: VoiceDef[] = [
  { id: 'ara', name: 'Ara', gender: 'female', style: 'Warm and friendly', en: 'en-US-JennyNeural', he: 'he-IL-HilaNeural', pitch: '+0Hz', rate: '+6%' },
  { id: 'rex', name: 'Rex', gender: 'male', style: 'Confident and clear', en: 'en-US-GuyNeural', he: 'he-IL-AvriNeural', pitch: '-2Hz', rate: '+6%' },
  { id: 'eve', name: 'Eve', gender: 'female', style: 'Bright and upbeat', en: 'en-US-AriaNeural', he: 'he-IL-HilaNeural', pitch: '+0Hz', rate: '+10%', hePitch: '+18Hz', heRate: '+12%' },
  { id: 'leo', name: 'Leo', gender: 'male', style: 'Deep British', en: 'en-GB-RyanNeural', he: 'he-IL-AvriNeural', pitch: '-4Hz', rate: '+0%', hePitch: '-14Hz', heRate: '-2%' },
  { id: 'sol', name: 'Sol', gender: 'male', style: 'Calm and relaxed', en: 'en-US-RogerNeural', he: 'he-IL-AvriNeural', pitch: '+0Hz', rate: '-2%', hePitch: '+6Hz', heRate: '-6%' },
  { id: 'nova', name: 'Nova', gender: 'female', style: 'Crisp and modern', en: 'en-US-EmmaNeural', he: 'he-IL-HilaNeural', pitch: '+0Hz', rate: '+4%', hePitch: '-12Hz', heRate: '+0%' },
];

const VER = '143.0.3650.75';
const UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export function xmlLangForVoice(voice: string, lang: 'he' | 'en' | 'ar' | 'ru' | 'other'): string {
  if (voice.startsWith('he-') || lang === 'he') return 'he-IL';
  if (voice.startsWith('en-GB') || voice.startsWith('en-gb')) return 'en-GB';
  if (lang === 'ar') return 'ar-SA';
  if (lang === 'ru') return 'ru-RU';
  const m = String(voice || '').match(/^([a-z]{2}-[A-Z]{2})/);
  return m ? m[1] : 'en-US';
}

const HE_MONTHS = ['', 'בינואר', 'בפברואר', 'במרץ', 'באפריל', 'במאי', 'ביוני', 'ביולי', 'באוגוסט', 'בספטמבר', 'באוקטובר', 'בנובמבר', 'בדצמבר'];

/** Strip markdown/emojis/symbols and normalize numbers + abbreviations so a he-IL voice reads cleanly. */
export function prepareTtsText(raw: string): string {
  let s = String(raw || '');
  s = s.replace(/```[\s\S]*?```/g, ' ');
  s = s.replace(/`([^`]+)`/g, '$1');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/【[^】]*】/g, ' ').replace(/\[\d+\]/g, ' ');
  s = s.replace(/https?:\/\/\S+/gi, ' ');
  s = s.replace(/[*_~#>]+/g, ' ');
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, ' ');
  s = s.replace(/[|•●▪►◀◆■□★☆✓✔✕✖]/g, ' ');
  const he = /[\u0590-\u05FF]/.test(s);
  if (he) {
    s = s.replace(/\b(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})\b/g, (_m, d, mo, y) => {
      const month = HE_MONTHS[Number(mo)] || '';
      return month ? `${Number(d)} ${month} ${y}` : `${d} ${mo} ${y}`;
    });
    s = s.replace(/%/g, ' אחוז ');
    s = s.replace(/\$/g, ' דולר ');
    s = s.replace(/€/g, ' יורו ');
    s = s.replace(/£/g, ' ליש"ט ');
    s = s.replace(/°\s*C\b/gi, ' מעלות ');
    s = s.replace(/°\s*F\b/gi, ' מעלות פרנהייט ');
    s = s.replace(/\b(km|KM)\b/g, 'קילומטר');
    s = s.replace(/\b(kg|KG)\b/g, 'קילוגרם');
    s = s.replace(/\bDr\.\b/g, 'דוקטור');
    s = s.replace(/\bMr\.\b/g, 'מר');
    s = s.replace(/\betc\.\b/gi, 'וכולי');
    s = s.replace(/\be\.g\.\b/gi, 'למשל');
    s = s.replace(/\bi\.e\.\b/gi, 'כלומר');
    s = s.replace(/\bUSA\b/g, 'ארצות הברית');
    s = s.replace(/\bU\.S\.A\.?\b/g, 'ארצות הברית');
    s = s.replace(/\bUK\b/g, 'בריטניה');
    s = s.replace(/\bUN\b/g, 'האומות המאוחדות');
  }
  return s.replace(/\s+/g, ' ').trim();
}

function synthOnce(text: string, voice: string, pitch: string, rate: string, timeoutMs = 9000, xmlLang = 'en-US'): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const cid = crypto.randomUUID().replace(/-/g, '');
    const url = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${NEURAL_TTS_CLIENT_TOKEN}&ConnectionId=${cid}&Sec-MS-GEC=${neuralTtsToken()}&Sec-MS-GEC-Version=2-${VER}`;
    const ws = new WebSocket(url, {
      headers: {
        Pragma: 'no-cache', 'Cache-Control': 'no-cache', Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'User-Agent': UA, 'Accept-Language': xmlLang.startsWith('he') ? 'he-IL,he;q=0.9,en;q=0.5' : 'en-US,en;q=0.9', Cookie: `muid=${crypto.randomBytes(16).toString('hex').toUpperCase()};`,
      },
    });
    const chunks: Buffer[] = [];
    let done = false;
    const finish = (err: Error | null) => {
      if (done) return; done = true; clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) reject(err); else resolve(Buffer.concat(chunks));
    };
    const timer = setTimeout(() => finish(new Error('tts timeout')), timeoutMs);
    ws.on('unexpected-response', (_req, res) => { adjustSkew(res.headers?.date as string); finish(new Error('tts http ' + res.statusCode)); });
    ws.on('error', (e) => finish(e as Error));
    ws.on('open', () => {
      const ts = new Date().toUTCString();
      ws.send(`X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`);
      const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${xmlLang}'><voice name='${voice}'><prosody pitch='${pitch}' rate='${rate}' volume='+0%'>${esc(text)}</prosody></voice></speak>`;
      ws.send(`X-RequestId:${cid}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n${ssml}`);
    });
    ws.on('message', (data: Buffer, isBinary: boolean) => {
      if (isBinary) {
        const hl = data.readUInt16BE(0);
        const head = data.subarray(2, 2 + hl).toString();
        if (head.includes('Path:audio')) chunks.push(data.subarray(2 + hl));
      } else if (data.toString().includes('Path:turn.end')) {
        finish(chunks.length ? null : new Error('tts empty'));
      }
    });
  });
}

// small LRU for previews / fillers / repeated lines
const cache = new Map<string, Buffer>();
function cacheGet(k: string) { const v = cache.get(k); if (v) { cache.delete(k); cache.set(k, v); } return v; }
function cachePut(k: string, v: Buffer) { cache.set(k, v); if (cache.size > 160) cache.delete(cache.keys().next().value as string); }

export function detectLang(text: string): 'he' | 'en' | 'ar' | 'ru' | 'other' {
  if (/[\u0590-\u05FF]/.test(text)) return 'he';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  return /[a-z]/i.test(text) ? 'en' : 'other';
}

// The read-aloud service slows down sharply with many parallel sockets from one IP: keep 3 in flight,
// and let live call sentences jump ahead of low-priority work (previews/filler warm-up).
const MAX_INFLIGHT = 3;
let inflight = 0;
const waiting: Array<{ hi: boolean; go: () => void }> = [];
function acquire(hi: boolean): Promise<void> {
  if (inflight < MAX_INFLIGHT) { inflight++; return Promise.resolve(); }
  return new Promise((go) => { const w = { hi, go: () => { inflight++; go(); } }; if (hi) { const i = waiting.findIndex((x) => !x.hi); i < 0 ? waiting.push(w) : waiting.splice(i, 0, w); } else waiting.push(w); });
}
function release() { inflight--; const n = waiting.shift(); if (n) n.go(); }

export async function synthesizeVoice(text: string, voiceId: string, priority: 'high' | 'low' = 'high'): Promise<Buffer> {
  const v = VOICES.find((x) => x.id === voiceId) || VOICES[0];
  const spoken = prepareTtsText(text) || String(text || '').trim();
  const lang = detectLang(spoken);
  const useHe = lang === 'he';
  const name = useHe ? v.he : v.en;
  const pitch = useHe ? (v.hePitch || v.pitch) : v.pitch;
  const rate = useHe ? (v.heRate || v.rate) : v.rate;
  const xmlLang = xmlLangForVoice(name, lang);
  const key = `${name}|${pitch}|${rate}|${xmlLang}|${spoken}`;
  const hit = cacheGet(key);
  if (hit) return hit;
  let lastErr: any;
  await acquire(priority === 'high');
  try {
    // hedged request: the service sometimes stalls on a cold socket, so a second socket starts after 1.6 s; first audio wins
    let settled = false;
    const ok = (b: Buffer) => { if (b.length <= 600) throw new Error('tts short'); settled = true; return b; };
    // Hebrew voices are inherently slower (~4-6 s per sentence), so give them more room before hedging / timing out
    const tmo = useHe ? 11000 : 6000;
    const hedgeMs = useHe ? 3500 : 1600;
    const a1 = synthOnce(spoken, name, pitch, rate, tmo, xmlLang).then(ok);
    const a2 = new Promise<void>((r) => setTimeout(r, hedgeMs)).then(() => { if (settled) throw new Error('not needed'); return synthOnce(spoken, name, pitch, rate, tmo, xmlLang).then(ok); });
    const b = await Promise.any([a1, a2]);
    a1.catch(() => {}); a2.catch(() => {});
    cachePut(key, b); return b;
  } catch (e) { lastErr = e; } finally { release(); }
  throw lastErr || new Error('tts failed');
}

const LANG_NAMES: Record<string, string> = { hebrew: 'he', english: 'en', arabic: 'ar', russian: 'ru', spanish: 'es', french: 'fr', german: 'de' };
const STT_PROMPT_AUTO = 'שלום, מה נשמע? Hello, how are you? Lokizenith.';
const STT_PROMPT_HE = 'שלום, מה שלומך? מה נשמע? תודה רבה.';
const STT_PROMPT_EN = 'Hello, how are you? Lokizenith.';
/** One speech-to-text request. `language` forces the language (ISO code); empty = automatic detection. */
async function whisperPass(key: string, buf: Buffer, mime: string, o: { model: string; language?: string; prompt: string; timeoutMs: number }): Promise<SttPass | null> {
  const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'mp4' : mime.includes('wav') ? 'wav' : 'webm';
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buf)], { type: mime }), `speech.${ext}`);
  fd.append('model', o.model);
  fd.append('response_format', 'verbose_json');
  fd.append('temperature', '0');
  if (o.language) fd.append('language', o.language);
  fd.append('prompt', o.prompt);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs);
  try {
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd, signal: ctl.signal });
    if (!r.ok) { if (process.env.LZ_STT_DEBUG) console.log('[stt]', r.status, r.headers.get('retry-after')); return null; }
    const j: any = await r.json();
    let text = String(j?.text || '').trim();
    const duration = Number(j?.duration) || 0;
    // drop typical whisper hallucinations on near-silence, and the prompt written back on noise
    if (isPromptEcho(text, o.prompt) || text.includes('שלום, מה נשמע? Hello, how are you?')) text = '';
    const segs: any[] = Array.isArray(j?.segments) ? j.segments : [];
    const lps = segs.map((x) => Number(x?.avg_logprob)).filter((x) => Number.isFinite(x));
    const logprob = lps.length ? lps.reduce((a, b) => a + b, 0) / lps.length : -0.5;
    const noSpeech = segs.reduce((m, x) => Math.max(m, Number(x?.no_speech_prob) || 0), 0);
    if (noSpeech > 0.85 && logprob < -1) text = '';
    // stock "thank you"-style phrases on a very short clip are only dropped when whisper itself is unsure (a real "thanks" keeps a good score)
    if (/^(thank you\.?|thanks for watching!?|תודה רבה\.?|you|תודה\.?)$/i.test(text) && duration < 1.6 && (noSpeech > 0.4 || logprob < -0.75)) text = '';
    return { text, label: o.language || LANG_NAMES[String(j?.language || '').toLowerCase()] || String(j?.language || '').toLowerCase(), duration, logprob, noSpeech };
  } catch { return null; } finally { clearTimeout(timer); }
}
export type SttResult = { text: string; lang: string; via: string };
async function sttAuto(audioB64: string, mime: string, ctx: LangCtx = {}): Promise<SttResult | null> {
  const keys = [process.env.GROQ_API_KEY, process.env.GROQ_API_KEY_2, process.env.GROQ_API_KEY_3].filter(Boolean) as string[];
  const buf = Buffer.from(audioB64, 'base64');
  const bias = languageBias(ctx);
  for (const key of keys) {
    try {
      if (ctx.lock === 'he' || ctx.lock === 'en') {
        const p = await whisperPass(key, buf, mime, { model: 'whisper-large-v3', language: ctx.lock, prompt: ctx.lock === 'he' ? STT_PROMPT_HE : STT_PROMPT_EN, timeoutMs: 7000 });
        if (!p) continue;
        const d = decideStt(p, ctx.lock === 'he' ? p : null, ctx, (l) => l);
        return { text: d.text, lang: d.lang, via: d.via };
      }
      const auto = await whisperPass(key, buf, mime, { model: 'whisper-large-v3-turbo', prompt: STT_PROMPT_AUTO, timeoutMs: 6000 });
      if (!auto) continue;
      // re-check doubtful results (empty / odd language label / Hebrew greeting spelled in Latin letters) with a Hebrew-forced pass
      let he: SttPass | null = null;
      if (needsHebrewRerun(auto, bias)) he = await whisperPass(key, buf, mime, { model: 'whisper-large-v3', language: 'he', prompt: STT_PROMPT_HE, timeoutMs: 5000 });
      const d = decideStt(auto, he, ctx, (l) => l);
      return { text: d.text, lang: d.lang, via: d.via };
    } catch {}
  }
  return null;
}
export const _sttForTest = { decideStt, sttAuto };

export function registerVoiceCall(app: express.Express) {
  app.get('/api/voice/voices', (_req, res) => {
    res.json({ ok: true, voices: VOICES.map((v) => ({ id: v.id, name: v.name, gender: v.gender, style: v.style })) });
  });
  app.post('/api/voice/tts', async (req, res) => {
    const text = String(req.body?.text || '').trim().slice(0, 900);
    if (!text) return res.status(400).json({ error: 'Missing text' });
    try {
      let gone = false; res.on('close', () => { gone = true; });
      if (gone) return;
      const audio = await synthesizeVoice(text, String(req.body?.voice || 'ara'), req.body?.priority === 'low' ? 'low' : 'high');
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.end(audio);
    } catch (e: any) {
      res.status(502).json({ error: 'Voice unavailable', fallback: true });
    }
  });
  /** Low-latency streaming reply for the call (fast hosts first, then the full chain). SSE: data:{delta} … data:{done} */
  app.post('/api/voice/chat', async (req, res) => {
    const raw = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const sys = raw.filter((m: any) => m?.role === 'system').map((m: any) => String(m.content || '')).join('\n\n').slice(0, 4000);
    const messages = raw.filter((m: any) => m && (m.role === 'user' || m.role === 'assistant')).slice(-16)
      .map((m: any) => ({ role: m.role, content: String(m.content || '').slice(0, 2000) }));
    if (!messages.length) return res.status(400).json({ error: 'Missing messages' });
    // current date + verified facts, plus a quick live web lookup for time-sensitive questions (the client plays a filler meanwhile)
    let facts = '';
    try {
      facts = currentFactsBlock();
      const q = String([...messages].reverse().find((m: any) => m.role === 'user')?.content || '');
      if (isTimeSensitive(q)) { const web = await liveSearchBlock(q.slice(0, 300), 3500); if (web) facts += '\n\n' + web; }
    } catch {}
    const sysAll = (facts ? facts + '\n\n' : '') + sys;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    let closed = false; let sent = 0;
    res.on('close', () => { closed = true; });
    const onDelta = (d: string) => { if (closed || !d) return; sent += d.length; res.write(`data: ${JSON.stringify({ delta: d })}\n\n`); };
    const base = { messages, systemInstruction: sysAll, maxTokens: Math.min(500, Number(req.body?.maxTokens) || 420), temperature: 0.7, purpose: 'fast' as const, onDelta, chainName: 'Voice' };
    try {
      let r = await streamKeyedAiChain({ ...base, onlyProviders: ['cerebras', 'groq', 'openrouter'], firstTokenTimeoutMs: 2500, totalTimeoutMs: 15000 });
      if (!r.ok && !sent && !closed) r = await streamKeyedAiChain({ ...base, firstTokenTimeoutMs: 6000, totalTimeoutMs: 20000, fastReserve: true });
    } catch {}
    if (!closed) { res.write(`data: ${JSON.stringify({ done: true })}\n\n`); res.end(); }
  });
  app.post('/api/voice/stt', async (req, res) => {
    const audio = String(req.body?.audio || '');
    const mime = String(req.body?.mime || 'audio/webm').split(';')[0];
    if (!audio) return res.status(400).json({ error: 'Missing audio' });
    const lk = String(req.body?.lock || '');
    const ctx: LangCtx = {
      ui: ['he', 'en', 'ar'].includes(String(req.body?.ui)) ? String(req.body.ui) : '',
      prev: (Array.isArray(req.body?.prev) ? req.body.prev : []).slice(-4).map((x: any) => String(x).slice(0, 3)),
      lock: lk === 'he' || lk === 'en' ? lk : '',
    };
    const out = await sttAuto(audio, mime, ctx);
    if (out) return res.json({ ok: true, ...out });
    res.json({ ok: false, text: '', fallback: true });
  });
}
