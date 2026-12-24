/* ==========================================================================
   Lokizenith Live Voice — BUI-17 remake
   - Real-time VAD (adaptive noise floor) with pre-roll capture → 16 kHz WAV → auto-language STT (he/en+)
   - The assistant never speaks first; it waits for you
   - Barge-in: just start talking (or tap Stop) — audio + generation stop at once and the old answer is dropped
   - Two separate mutes (BUI-40): "my mic" only stops the mic being heard; "AI voice" only silences the AI's speaker. Neither stops an answer.
   - Robust he/en detection: UI + previous-turn language hints, Hebrew-script/greeting checks, optional language lock
   - Fluid breathing orb driven by mic + output levels
   - Short filler line in your language when the answer takes > 0.8 s
   - Six distinct neural voices with previews
   ========================================================================== */
(function(){
const A = window.App || window._Loki;
if (!A) return;
const { $, toast, state, plain } = A;
const t = s => window.I18N ? I18N.t(s) : s;
const stripMd = (s) => (plain ? plain(s) : String(s || ''))
  .replace(/```[\s\S]*?```/g, ' ')
  .replace(/`([^`]+)`/g, '$1')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/【[^】]*】/g, '')
  .replace(/\[\d+\]/g, '')
  .replace(/https?:\/\/\S+/g, '')
  .replace(/[*_`#>|~]/g, '')
  .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, ' ')
  .replace(/\s+/g, ' ').trim();

if (!document.querySelector('link[href^="/voice-call.css"]')) {
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/voice-call.css?v=5'; document.head.appendChild(l);
}

const VOICES = [
  { id: 'ara',  name: 'Ara',  gender: 'female', style: 'Warm and friendly',   hue: [52, 211, 153],  hue2: [45, 212, 191] },
  { id: 'rex',  name: 'Rex',  gender: 'male',   style: 'Confident and clear', hue: [16, 185, 129],  hue2: [59, 130, 246] },
  { id: 'eve',  name: 'Eve',  gender: 'female', style: 'Bright and upbeat',   hue: [134, 239, 172], hue2: [250, 204, 21] },
  { id: 'leo',  name: 'Leo',  gender: 'male',   style: 'Deep British',        hue: [5, 150, 105],   hue2: [99, 102, 241] },
  { id: 'sol',  name: 'Sol',  gender: 'male',   style: 'Calm and relaxed',    hue: [94, 234, 212],  hue2: [56, 189, 248] },
  { id: 'nova', name: 'Nova', gender: 'female', style: 'Crisp and modern',    hue: [167, 243, 208], hue2: [236, 72, 153] },
];
const PREVIEW = {
  en: (v) => `Hi, I'm ${v.name}. Just start talking whenever you're ready.`,
  he: (v) => `היי, אני ${v.name}. אפשר להתחיל לדבר מתי שבא לך.`,
};
const FILLERS = {
  en: ['Hmm, let me think…', 'Okay, one sec…', 'Good question, let me see…'],
  he: ['רגע, אני חושב…', 'אממ, שנייה…', 'שאלה טובה, רגע…'],
};
const LANG = {
  en: { label: 'English', sys: 'Reply in natural spoken English.' },
  he: { label: 'עברית', sys: 'ענה בעברית מדוברת וטבעית בלבד.' },
  ar: { label: 'العربية', sys: 'أجب بالعربية الطبيعية فقط.' },
  ru: { label: 'Русский', sys: 'Отвечай только на естественном русском.' },
  es: { label: 'Español', sys: 'Responde en español natural.' },
  fr: { label: 'Français', sys: 'Réponds en français naturel.' },
  de: { label: 'Deutsch', sys: 'Antworte auf natürlichem Deutsch.' },
};
/* Hebrew greetings that a recogniser may write in Latin letters ("Shalom.") - used when the server could not re-check (fallback path) */
const HE_GREET = { shalom: 'שלום', shlom: 'שלום', sholom: 'שלום', shalam: 'שלום', shalum: 'שלום', shaalom: 'שלום', manishma: 'מה נשמע', mashlomcha: 'מה שלומך', mashlomech: 'מה שלומך', makore: 'מה קורה', toda: 'תודה', todaraba: 'תודה רבה', bokertov: 'בוקר טוב', erevtov: 'ערב טוב', lailatov: 'לילה טוב', bevakasha: 'בבקשה', slicha: 'סליחה', ahlan: 'אהלן' };
function hebrewGreeting(text){
  const k = String(text || '').toLowerCase().replace(/[^a-z]/g, '');
  return k && k.length < 24 && HE_GREET[k] ? HE_GREET[k] : '';
}
function detectLang(text, fb){
  const s = String(text || '');
  if (/[\u0590-\u05FF]/.test(s)) return 'he';
  if (/[\u0600-\u06FF]/.test(s)) return 'ar';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  return /[a-z]/i.test(s) ? (fb && fb !== 'he' && fb !== 'ar' && fb !== 'ru' ? fb : 'en') : (fb || 'en');
}

/* ---------------- state ---------------- */
const C = {
  open: false, muted: false, aiMuted: false, phase: 'idle', uiLang: 'en', langHist: [], langLock: '',
  voiceId: (() => { try { const v = A && A.settings && A.settings().voiceName; if (['ara', 'rex', 'eve', 'leo', 'sol', 'nova'].includes(v)) return v; } catch(_){} return localStorage.getItem('lz.voice2') || 'ara'; })(),
  lang: 'en',
  ctx: null, stream: null, track: null, src: null, micAn: null, outAn: null, outGain: null, node: null,
  outBus: null, micLevel: 0, outLevel: 0, floor: 0.006,
  // VAD
  vadOn: false, speechFrames: 0, silenceMs: 0, utterStart: 0, lastFrameAt: 0,
  ring: [], ringLen: 0, capture: null, sampleRate: 48000,
  // turn control
  turn: 0, abort: null, history: [], playing: null, queue: [], spokenText: '', fullText: '', streamDone: true,
  fillerTimer: 0, firstAudioAt: 0, fillerPlaying: null,
  fillerCache: {}, raf: 0, ttsFails: 0,
};
const voice = () => VOICES.find(v => v.id === C.voiceId) || VOICES[0];
/* UI labels follow the interface language (not the language being spoken) */
const uiLang = () => ((window.App && A.settings && A.settings() && A.settings().lang) || (navigator.language || '').slice(0, 2)) === 'he' ? 'he' : 'en';
const L = (en, he) => (C.uiLang === 'he' ? he : en);

/* ---------------- desktop app bridge (unchanged contract) ---------------- */
const DESK = () => window.LokizenithDesktop || null;
function reportState(caption){
  const d = DESK(); if (!d || !d.call) return;
  try { d.call.setState({ active: C.open, muted: C.muted, aiMuted: C.aiMuted, phase: C.phase, caption: caption != null ? String(caption).slice(0, 140) : '' }); } catch(_){}
}
const CU_START_RE = /^(?:(?:please|can you|could you|hey)\s+)*(?:(?:use|start)\s+computer use|computer use|take control(?: of my (?:pc|computer))?|on my (?:pc|computer)|control my (?:pc|computer))[\s,:-]*/i;
const CU_INLINE_RE = /\b(on my (?:pc|computer|screen)|take control|control my (?:pc|computer)|computer use)\b/i;
async function routeToComputer(text){
  const d = DESK(); if (!d || !d.computerUse) return false;
  let st = null; try { st = await d.computerUse.status(); } catch(_){}
  const he = C.lang === 'he';
  if (st && st.running){
    const r = await d.computerUse.say(text).catch(() => null);
    speakReply(r && r.stopped ? (he ? 'עצרתי.' : 'Stopped.') : (he ? 'הבנתי, מוסיף את זה למשימה.' : "Got it, I'm adding that to the task."));
    return true;
  }
  if (CU_START_RE.test(text) || CU_INLINE_RE.test(text)){
    const goal = text.replace(CU_START_RE, '').trim() || text;
    const r = await d.computerUse.start(goal, { source: 'voice' }).catch((e) => ({ ok: false, error: String(e && e.message || e) }));
    speakReply(r && r.ok === false ? (r.error || 'I could not take control.') : (he ? 'לוקח שליטה עכשיו. תגיד עצור בכל רגע.' : 'Taking control now. Say stop any time.'));
    return true;
  }
  return false;
}

/* ---------------- UI ---------------- */
const ICON = {
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  micOff: '<svg viewBox="0 0 24 24"><path d="M15 9.3V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.9 2.3M19 11a7 7 0 0 1-1 3.6M5 11a7 7 0 0 0 10.6 6M12 18v3M3 3l18 18"/></svg>',
  spk: '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
  spkOff: '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="6.5" y="6.5" width="11" height="11" rx="2.5"/></svg>',
  end: '<svg viewBox="0 0 24 24"><path d="M3.5 14.5c4.7-4.2 12.3-4.2 17 0l-2.1 2.4-3.4-1.4v-2.6a12 12 0 0 0-6 0v2.6L5.6 16.9z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg>',
  wave: '<svg viewBox="0 0 24 24"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};
function build(){
  let ov = $('#lzVoice');
  if (ov) return ov;
  ov = document.createElement('div');
  ov.id = 'lzVoice'; ov.className = 'lzv'; ov.hidden = true;
  ov.innerHTML = `
    <div class="lzv-bg"></div>
    <header class="lzv-top">
      <button type="button" class="lzv-chip" id="lzvVoiceBtn" aria-haspopup="dialog">${ICON.wave}<span id="lzvVoiceName"></span>${ICON.chev}</button>
      <button type="button" class="lzv-lang" id="lzvLang">EN</button>
      <button type="button" class="lzv-icon" id="lzvClose" aria-label="Close">${ICON.x}</button>
    </header>
    <div class="lzv-stage">
      <div class="lzv-orbwrap"><canvas id="lzvOrb" class="lzv-orb" width="760" height="760" aria-hidden="true"></canvas></div>
      <div class="lzv-state" id="lzvState">Connecting…</div>
      <div class="lzv-caption" id="lzvCaption" dir="auto"></div>
      <div class="lzv-pills" id="lzvPills" aria-live="polite"></div>
    </div>
    <footer class="lzv-controls">
      <div class="lzv-ctl"><button type="button" class="lzv-btn lzv-mic" id="lzvMute" aria-pressed="false">${ICON.mic}</button><span class="lzv-cap" id="lzvMuteCap"></span></div>
      <div class="lzv-ctl"><button type="button" class="lzv-btn lzv-ai" id="lzvAiMute" aria-pressed="false">${ICON.spk}</button><span class="lzv-cap" id="lzvAiCap"></span></div>
      <div class="lzv-ctl" id="lzvStopWrap" hidden><button type="button" class="lzv-btn lzv-stop" id="lzvStop">${ICON.stop}</button><span class="lzv-cap" id="lzvStopCap"></span></div>
      <div class="lzv-ctl"><button type="button" class="lzv-btn lzv-end" id="lzvEnd">${ICON.end}</button><span class="lzv-cap" id="lzvEndCap"></span></div>
    </footer>
    <div class="lzv-sheet" id="lzvSheet" hidden>
      <div class="lzv-sheet-in" role="dialog" aria-label="Choose a voice">
        <div class="lzv-sheet-h"><b>Choose a voice</b><button type="button" class="lzv-icon" id="lzvSheetClose" aria-label="Close">${ICON.x}</button></div>
        <div class="lzv-voices" id="lzvVoices"></div>
        <p class="lzv-sheet-note">Every voice speaks Hebrew and English and switches automatically to the language you speak.</p>
      </div>
    </div>`;
  document.body.appendChild(ov);
  $('#lzvClose').onclick = end;
  $('#lzvEnd').onclick = end;
  $('#lzvMute').onclick = toggleMuteMic;
  $('#lzvAiMute').onclick = toggleMuteAI;
  $('#lzvLang').onclick = cycleLangLock;
  $('#lzvStop').onclick = () => interrupt('button');
  $('#lzvStop').setAttribute('aria-label', 'Stop');
  $('#lzvVoiceBtn').onclick = openPicker;
  $('#lzvSheetClose').onclick = closePicker;
  $('#lzvSheet').onclick = (e) => { if (e.target.id === 'lzvSheet') closePicker(); };
  $('#lzvOrb').onclick = () => { if (C.phase === 'speaking' || C.phase === 'thinking') interrupt('tap'); };
  return ov;
}
function renderVoiceChip(){
  const n = $('#lzvVoiceName'); if (n) n.textContent = voice().name;
}
function renderPicker(){
  const box = $('#lzvVoices'); if (!box) return;
  box.innerHTML = VOICES.map(v => `
    <div class="lzv-voice ${v.id === C.voiceId ? 'is-on' : ''}" data-v="${v.id}" role="button" tabindex="0">
      <span class="lzv-swatch" style="--c1:rgb(${v.hue});--c2:rgb(${v.hue2})"></span>
      <span class="lzv-vmeta"><b>${v.name}</b><small>${v.style}</small></span>
      <button type="button" class="lzv-prev" data-prev="${v.id}" aria-label="Preview ${v.name}">${ICON.play}</button>
    </div>`).join('');
  box.onclick = (e) => {
    const p = e.target.closest('[data-prev]');
    if (p){ e.stopPropagation(); previewVoice(p.dataset.prev, p); return; }
    const row = e.target.closest('[data-v]'); if (!row) return;
    C.voiceId = row.dataset.v; localStorage.setItem('lz.voice2', C.voiceId);
    // BUI-50: keep Settings > Voice (read-aloud + Play sample) on the same voice
    try { const st = A && A.settings && A.settings(); if (st){ st.voiceName = C.voiceId; localStorage.setItem('lz.settings', JSON.stringify(st)); } } catch(_){}
    renderPicker(); renderVoiceChip(); warmFillers();
  };
}
function openPicker(){ renderPicker(); const s = $('#lzvSheet'); const ov = $('#lzVoice'); s.hidden = false; if (ov) ov.classList.add('sheet-open'); requestAnimationFrame(() => s.classList.add('open')); }
function closePicker(){ const s = $('#lzvSheet'); const ov = $('#lzVoice'); s.classList.remove('open'); if (ov) ov.classList.remove('sheet-open'); setTimeout(() => { s.hidden = true; }, 220); }
let previewSrc = null;
async function previewVoice(id, btn){
  const v = VOICES.find(x => x.id === id); if (!v) return;
  try { previewSrc && previewSrc.stop(); } catch(_){}
  btn.classList.add('is-loading');
  const lang = C.lang === 'he' || (navigator.language || '').startsWith('he') ? 'he' : 'en';
  const buf = await tts(PREVIEW[lang](v), id).catch(() => null);
  btn.classList.remove('is-loading');
  if (!buf) { toast && toast('Preview unavailable right now', 'err'); return; }
  ensureCtx();
  previewSrc = playBuffer(buf, () => { btn.classList.remove('is-playing'); }, true);
  btn.classList.add('is-playing');
}
const STATE_TEXT = {
  connecting: () => t('Connecting…'),
  listening: () => C.muted ? L('Your mic is muted', 'המיקרופון שלך מושתק') : (C.lang === 'he' ? 'מקשיב… דבר מתי שתרצה' : t('Listening… start talking')),
  user: () => C.lang === 'he' ? 'שומע אותך…' : t('Hearing you…'),
  transcribing: () => C.lang === 'he' ? 'מבין…' : t('Got it…'),
  thinking: () => C.lang === 'he' ? 'חושב…' : t('Thinking…'),
  speaking: () => C.muted ? (C.lang === 'he' ? 'מדבר' : 'Speaking') : (C.lang === 'he' ? 'מדבר · דבר כדי לקטוע' : t('Speaking · talk to interrupt')),
};
function setPhase(p){
  C.phase = p;
  const ov = $('#lzVoice'); if (!ov) return;
  ov.dataset.phase = p;
  ov.dataset.muted = C.muted ? '1' : '0';
  const st = $('#lzvState'); if (st) st.textContent = (STATE_TEXT[p] || (() => p))();
  const stop = $('#lzvStopWrap'); if (stop) stop.hidden = !(p === 'speaking' || p === 'thinking' || p === 'transcribing');
  reportState(p);
}
function setCaption(text, role){
  const c = $('#lzvCaption'); if (!c) return;
  c.dataset.role = role || '';
  c.textContent = text || '';
}
function setLangBadge(){
  const b = $('#lzvLang'); if (!b) return;
  b.textContent = (C.langLock ? '🔒 ' : '') + (C.lang || 'en').toUpperCase();
  b.classList.toggle('is-lock', !!C.langLock);
  b.title = C.langLock ? L('Language locked: ' + C.langLock.toUpperCase() + ' · tap to change', 'השפה נעולה: ' + (C.langLock === 'he' ? 'עברית' : 'אנגלית') + ' · לחץ לשינוי') : L('Language: automatic (follows what you say) · tap to lock Hebrew or English', 'שפה: אוטומטית (לפי מה שאתה אומר) · לחץ לנעילה על עברית או אנגלית');
  b.setAttribute('aria-label', b.title);
}
/* auto -> Hebrew -> English -> auto. A lock makes recognition and the reply language exactly what you picked. */
function cycleLangLock(){
  C.langLock = C.langLock === '' ? 'he' : C.langLock === 'he' ? 'en' : '';
  if (C.langLock) C.lang = C.langLock; else C.lang = C.langHist[C.langHist.length - 1] || C.uiLang;
  setLangBadge(); setPhase(C.phase);
  setCaption(C.langLock ? L('Language locked to ' + (C.langLock === 'he' ? 'Hebrew' : 'English'), 'השפה ננעלה על ' + (C.langLock === 'he' ? 'עברית' : 'אנגלית')) : L('Language: automatic', 'שפה: אוטומטית'), 'hint');
  warmFillers();
}

/* ---------------- the two mute controls ---------------- */
/* "My mic": the microphone is no longer heard (nothing is captured, no barge-in). The AI keeps talking and answering.
   "AI voice": only the speaker is silenced (answer keeps being generated and shown; the orb keeps moving). */
function renderMuteUI(){
  const mb = $('#lzvMute'), ab = $('#lzvAiMute'); if (!mb || !ab) return;
  mb.innerHTML = C.muted ? ICON.micOff : ICON.mic; mb.classList.toggle('is-on', C.muted); mb.setAttribute('aria-pressed', C.muted ? 'true' : 'false');
  ab.innerHTML = C.aiMuted ? ICON.spkOff : ICON.spk; ab.classList.toggle('is-on', C.aiMuted); ab.setAttribute('aria-pressed', C.aiMuted ? 'true' : 'false');
  const mlabel = C.muted ? L('Unmute my microphone (the AI can hear me again)', 'בטל השתקה של המיקרופון שלי (ה-AI ישמע אותי שוב)') : L('Mute my microphone (the AI will not hear me; it keeps talking)', 'השתק את המיקרופון שלי (ה-AI לא ישמע אותי, והוא ממשיך לדבר)');
  const alabel = C.aiMuted ? L('Unmute the AI voice', 'בטל השתקה של הקול של ה-AI') : L('Mute the AI voice (it keeps answering silently, you can still read it)', 'השתק את הקול של ה-AI (הוא ממשיך לענות בשקט, אפשר לקרוא)');
  mb.title = mlabel; mb.setAttribute('aria-label', mlabel); ab.title = alabel; ab.setAttribute('aria-label', alabel);
  const cap = (id, name, on, hint) => { const e = $(id); if (e) e.innerHTML = '<b>' + name + '</b><em>' + hint + '</em>'; };
  cap('#lzvMuteCap', L('My mic', 'המיקרופון שלי'), !C.muted, C.muted ? L('Muted · tap to unmute', 'מושתק · לחץ לביטול') : L('On · tap to mute', 'פעיל · לחץ להשתקה'));
  cap('#lzvAiCap', L('AI voice', 'הקול של ה-AI'), !C.aiMuted, C.aiMuted ? L('Muted · tap to unmute', 'מושתק · לחץ לביטול') : L('On · tap to mute', 'פעיל · לחץ להשתקה'));
  const sc = $('#lzvStopCap'); if (sc) sc.innerHTML = '<b>' + L('Stop answer', 'עצור תשובה') + '</b>';
  const ec = $('#lzvEndCap'); if (ec) ec.innerHTML = '<b>' + L('End call', 'סיים שיחה') + '</b>';
  const sb = $('#lzvStop'); if (sb){ sb.title = L('Stop the current answer', 'עצור את התשובה הנוכחית'); sb.setAttribute('aria-label', sb.title); }
  const eb = $('#lzvEnd'); if (eb){ eb.title = L('End the call', 'סיים את השיחה'); eb.setAttribute('aria-label', eb.title); }
  const pills = $('#lzvPills');
  if (pills) pills.innerHTML =
    (C.muted ? '<span class="lzv-pill is-mic">' + ICON.micOff + L('Your mic is muted · the AI can’t hear you', 'המיקרופון שלך מושתק · ה-AI לא שומע אותך') + '</span>' : '') +
    (C.aiMuted ? '<span class="lzv-pill is-ai">' + ICON.spkOff + L('AI voice is muted · answers still appear as text', 'הקול של ה-AI מושתק · התשובות עדיין מופיעות כטקסט') + '</span>' : '');
  const ov = $('#lzVoice'); if (ov){ ov.dataset.muted = C.muted ? '1' : '0'; ov.dataset.aimuted = C.aiMuted ? '1' : '0'; }
  const lg = $('#lzvLang'); if (lg) setLangBadge();
  const vc = $('#lzvVoiceBtn'); if (vc) vc.setAttribute('aria-label', L('Choose a voice', 'בחר קול'));
}
function applyAiGain(){
  if (!C.ctx || !C.outGain) return;
  try { C.outGain.gain.cancelScheduledValues(C.ctx.currentTime); C.outGain.gain.setTargetAtTime(C.aiMuted ? 0 : 1, C.ctx.currentTime, 0.02); } catch(_){ C.outGain.gain.value = C.aiMuted ? 0 : 1; }
}
function toggleMuteMic(){
  C.muted = !C.muted;
  if (C.track) C.track.enabled = !C.muted;
  // only the microphone side is touched: drop anything half-captured, never interrupt the answer
  C.ring = []; C.ringLen = 0; C.pendingShort = null; C.speechFrames = 0;
  if (C.muted && C.capture){ C.capture = null; C.captureLen = 0; if (C.phase === 'user') setPhase('listening'); }
  renderMuteUI(); setPhase(C.phase);
}
function toggleMuteAI(){
  ensureCtx();
  C.aiMuted = !C.aiMuted;
  applyAiGain();
  renderMuteUI(); reportState(C.phase);
}

/* ---------------- audio graph ---------------- */
function ensureCtx(){
  if (!C.ctx){
    C.ctx = new (window.AudioContext || window.webkitAudioContext)();
    // sources -> outBus -> analyser (orb keeps reacting even when the AI voice is muted)
    //                    \-> outGain (the "AI voice" mute) -> speakers
    C.outBus = C.ctx.createGain();
    C.outGain = C.ctx.createGain(); C.outGain.gain.value = C.aiMuted ? 0 : 1;
    C.outAn = C.ctx.createAnalyser(); C.outAn.fftSize = 512;
    C.outBus.connect(C.outAn); C.outBus.connect(C.outGain); C.outGain.connect(C.ctx.destination);
  }
  if (C.ctx.state === 'suspended') C.ctx.resume().catch(() => {});
  return C.ctx;
}
const WORKLET = `class Tap extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor('lz-tap',Tap)`;
async function startMic(){
  const ctx = ensureCtx();
  try { C.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48000, voiceIsolation: true } }); }
  catch(_e) { C.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
  fetch('/api/voice/stt/warm').catch(() => {}); // warm provider connections before first utterance
  C.track = C.stream.getAudioTracks()[0];
  C.src = ctx.createMediaStreamSource(C.stream);
  C.micAn = ctx.createAnalyser(); C.micAn.fftSize = 2048; C.micAn.smoothingTimeConstant = 0.15;
  // noise cleanup: rumble high-pass -> presence lift -> gentle compression
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 75; hp.Q.value = 0.7;
  const presence = ctx.createBiquadFilter(); presence.type = 'peaking'; presence.frequency.value = 2800; presence.Q.value = 0.8; presence.gain.value = 2.5;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -24; comp.knee.value = 18; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.18;
  C.clean = comp;
  C.src.connect(hp); hp.connect(presence); presence.connect(comp); comp.connect(C.micAn);
  C.sampleRate = ctx.sampleRate;
  try {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(url);
    C.node = new AudioWorkletNode(ctx, 'lz-tap');
    C.node.port.onmessage = (e) => onPcm(e.data);
    (C.clean || C.src).connect(C.node);
    const sink = ctx.createGain(); sink.gain.value = 0; C.node.connect(sink); sink.connect(ctx.destination);
  } catch (_e) {
    const sp = ctx.createScriptProcessor(2048, 1, 1);
    sp.onaudioprocess = (e) => onPcm(new Float32Array(e.inputBuffer.getChannelData(0)));
    (C.clean || C.src).connect(sp); const sink = ctx.createGain(); sink.gain.value = 0; sp.connect(sink); sink.connect(ctx.destination);
    C.node = sp;
  }
}
/* PCM tap: keeps ~1 s of pre-roll so the first syllable is never cut, and records the active utterance. */
function onPcm(f32){
  if (!C.open) return;
  if (C.capture){ C.capture.push(f32); C.captureLen += f32.length; if (C.captureLen > C.sampleRate * 30) endUtterance(true); return; }
  C.ring.push(f32); C.ringLen += f32.length;
  const max = C.sampleRate * 1.0;
  while (C.ringLen - C.ring[0].length > max){ C.ringLen -= C.ring.shift().length; }
}
function rms(an){
  const buf = new Float32Array(an.fftSize); an.getFloatTimeDomainData(buf);
  let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}
/* speech-band ratio: human voice energy sits ~300-3400 Hz; fans/traffic/keyboard
   noise is mostly outside it, so a low ratio means background noise, not speech */
const _freqBuf = new Uint8Array(1024);
function speechBandRatio(an){
  try {
    an.getByteFrequencyData(_freqBuf);
    const binHz = (C.sampleRate || 48000) / an.fftSize;
    let band = 0, total = 0;
    for (let i = 1; i < _freqBuf.length; i++){
      const e = _freqBuf[i] * _freqBuf[i]; total += e;
      const hz = i * binHz; if (hz >= 280 && hz <= 3600) band += e;
    }
    return total ? band / total : 0;
  } catch(_){ return 1; }
}

/* ---------------- VAD loop ---------------- */
function loop(now){
  if (!C.open) return;
  C.raf = requestAnimationFrame(loop);
  const dt = C.lastFrameAt ? Math.min(100, now - C.lastFrameAt) : 16; C.lastFrameAt = now;
  const micRaw = C.micAn && !C.muted ? rms(C.micAn) : 0;
  const band = C.micAn && !C.muted && micRaw > 0.004 ? speechBandRatio(C.micAn) : 1;
  const mic = micRaw * (band < 0.32 ? 0.35 : band < 0.45 ? 0.7 : 1); // discount non-speech noise
  const out = C.outAn ? rms(C.outAn) : 0;
  C.micLevel += (mic - C.micLevel) * 0.35;
  C.outLevel += (out - C.outLevel) * 0.3;
  drawOrb(now);
  if (!C.micAn || C.muted) return;
  const aiTalking = C.phase === 'speaking' || !!C.fillerPlaying;
  const echoRisk = aiTalking && !C.aiMuted; // a muted AI makes no sound, so there is no echo to guard against
  // adaptive noise floor (only learns while nobody talks)
  if (!C.capture && !aiTalking && mic < C.floor * 2.2) C.floor = Math.max(0.0025, C.floor * 0.97 + mic * 0.03);
  const startThr = echoRisk ? Math.max(C.floor * 6, 0.028 + out * 0.5) : Math.max(C.floor * 3.2, 0.012);
  const keepThr = Math.max(C.floor * 2, 0.008);
  if (!C.capture){
    if (mic > startThr) C.speechFrames += dt; else C.speechFrames = Math.max(0, C.speechFrames - dt * 1.5);
    const need = echoRisk ? 150 : 70; // stricter during playback to ignore echo
    if (C.speechFrames >= need && (C.phase === 'listening' || C.phase === 'speaking' || C.phase === 'thinking' || C.phase === 'transcribing')){
      // A short pause (< 1.4 s) before the answer started is the same sentence, not a new turn: merge it.
      const merge = (C.phase === 'transcribing' || C.phase === 'thinking') && !C.firstAudioAt && C.lastUtter && performance.now() - C.lastUtter.at < 1400;
      if (C.phase !== 'listening') interrupt(merge ? 'merge' : 'voice');
      beginUtterance(merge);
    }
  } else {
    if (mic > keepThr) C.silenceMs = 0; else C.silenceMs += dt;
    const spoken = performance.now() - C.utterStart;
    const endAfter = spoken > 2500 ? 460 : 600; // end of turn after a natural pause (fast reply)
    if (C.silenceMs >= endAfter) endUtterance(false);
  }
}
function beginUtterance(merge){
  C.capture = C.ring.slice(); C.captureLen = C.ringLen; C.ring = []; C.ringLen = 0;
  // a too-short clip just before (e.g. a barge-in "stop" caught late) is kept and glued to this one
  const ps = C.pendingShort; C.pendingShort = null;
  if (ps && performance.now() - ps.at < 2000){ C.capture = ps.chunks.concat(C.capture); C.captureLen += ps.len; }
  if (merge && C.lastUtter){
    C.capture = C.lastUtter.chunks.concat(C.capture); C.captureLen += C.lastUtter.len;
    const last = C.history[C.history.length - 1];
    if (last && last.role === 'user' && last._turn === C.lastUtter.turn) C.history.pop();
  }
  C.utterStart = performance.now(); C.silenceMs = 0; C.speechFrames = 0;
  setPhase('user'); setCaption('', 'user');
}
function endUtterance(force){
  const chunks = C.capture; const len = C.captureLen;
  C.capture = null; C.captureLen = 0;
  const speechMs = performance.now() - C.utterStart - C.silenceMs;
  if (!chunks || (!force && speechMs < 260)){ if (chunks) C.pendingShort = { chunks, len, at: performance.now() }; setPhase('listening'); return; }
  const wav = encodeWav(chunks, len, C.sampleRate, 16000);
  C.lastUtter = { chunks, len, at: performance.now(), turn: C.turn + 1 };
  transcribeAndRespond(wav);
}
function encodeWav(chunks, len, inRate, outRate){
  const ratio = inRate / outRate; const outLen = Math.floor(len / ratio);
  const pcm = new Int16Array(outLen);
  const flat = new Float32Array(len); let o = 0; for (const c of chunks){ flat.set(c, o); o += c.length; }
  for (let i = 0; i < outLen; i++){
    const s0 = Math.floor(i * ratio), s1 = Math.min(len, Math.floor((i + 1) * ratio));
    let s = 0; for (let j = s0; j < s1; j++) s += flat[j]; s /= Math.max(1, s1 - s0);
    pcm[i] = Math.max(-1, Math.min(1, s)) * 0x7fff;
  }
  const buf = new ArrayBuffer(44 + pcm.length * 2); const v = new DataView(buf);
  const w = (p, s) => { for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, outRate, true);
  v.setUint32(28, outRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  new Int16Array(buf, 44).set(pcm);
  return new Uint8Array(buf);
}
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };

/* ---------------- STT → LLM → TTS ---------------- */
async function transcribeAndRespond(wav){
  const my = ++C.turn;
  C.firstAudioAt = 0;
  setPhase('transcribing');
  let text = '', lang = '';
  try {
    const sttCtl = new AbortController(); const sttTimer = setTimeout(() => sttCtl.abort(), 6500);
    const r = await fetch('/api/voice/stt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio: b64(wav), mime: 'audio/wav', ui: C.uiLang, prev: C.langHist.slice(-3), lock: C.langLock }), signal: sttCtl.signal }).then(r => r.json()).catch(() => ({ ok: false }));
    clearTimeout(sttTimer);
    text = (r.text || '').trim(); lang = r.lang || '';
    if (!r.ok){
      const r2 = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio: b64(wav), mime: 'audio/wav', hint: (C.lang === 'he' || C.uiLang === 'he') ? 'Hebrew (most likely) or English' : 'English or Hebrew' }) }).then(r => r.json());
      text = (r2.text || '').trim();
    }
  } catch(_){}
  if (my !== C.turn) return; // user spoke again meanwhile
  if (!text){ setPhase('listening'); setCaption(C.lang === 'he' ? 'לא שמעתי טוב, נסה שוב' : "Didn't catch that, try again", 'hint'); return; }
  const prevLang = C.lang;
  // Hebrew greeting written in Latin letters (fallback recogniser) -> Hebrew
  const greet = hebrewGreeting(text);
  if (greet && !C.langLock) { text = greet; lang = 'he'; }
  C.lang = C.langLock || (LANG[lang] ? lang : detectLang(text, C.lang));
  // Hebrew script always wins, whatever label came back
  if (/[\u0590-\u05FF]/.test(text) && !C.langLock) C.lang = 'he';
  C.langHist.push(C.lang); if (C.langHist.length > 6) C.langHist.shift();
  setLangBadge();
  if (C.lang !== prevLang) warmFillers();
  setCaption(text, 'user');
  respond(text, my);
}
function sysPrompt(){
  const v = voice(); const L = LANG[C.lang] || LANG.en;
  const now = new Date();
  return `You are ${v.name}, the Lokizenith AI voice (${v.style.toLowerCase()} personality), in a live real-time voice conversation. Today is ${now.toDateString()}.
${L.sys} Always answer in the language of the user's LAST message (${L.label}).
Speak naturally like a person on a call: 1–3 short sentences unless asked for more. No markdown, lists, emojis, code or URLs.
If the user interrupted you, do NOT repeat or continue your previous answer — respond only to what they just said.`;
}
async function respond(text, my){
  if (await routeToComputer(text)) return;
  C.history.push({ role: 'user', content: text, _turn: my });
  if (C.history.length > 16) C.history.splice(0, C.history.length - 16);
  setPhase('thinking'); C.thinkAt = performance.now();
  C.queue = []; C.spokenText = ''; C.fullText = ''; C.streamDone = false; C.firstAudioAt = 0; C.cut = 0;
  const ctrl = new AbortController(); C.abort = ctrl;
  // filler only when the answer is slow (> 0.8 s to first audio)
  clearTimeout(C.fillerTimer);
  C.fillerTimer = setTimeout(() => { if (my === C.turn && !C.firstAudioAt && C.phase === 'thinking') playFiller(my); }, 550);
  const msgs = [{ role: 'system', content: sysPrompt() }, ...C.history];
  let full = '';
  C.dbg = C.dbg || []; const tStart = performance.now(); let gotFirst = false;
  const onTok = (f) => { if (!gotFirst){ gotFirst = true; C.dbg.push(['llm-first', my, Math.round(performance.now() - tStart)]); } if (my !== C.turn) return; full = f; C.fullText = f; pushSentences(f, false, my); };
  try {
    full = await voiceStream(msgs, ctrl.signal, onTok);
    if (!stripMd(full) && my === C.turn && window.LZ && LZ.chat){
      full = await LZ.chat(msgs, { tier: state.model || 'fera', level: 0, maxTokens: 320, minWriteMs: 0, signal: ctrl.signal, onToken: (_d, f) => onTok(f) });
    }
  } catch (e) {
    if (my !== C.turn) return;
    if (e && e.name === 'AbortError') return;
  } finally { if (C.abort === ctrl) C.abort = null; }
  if (my !== C.turn) return;
  C.fullText = full; C.streamDone = true;
  pushSentences(full, true, my);
  if (!stripMd(full)) { clearTimeout(C.fillerTimer); setPhase('listening'); }
}
/* fast streaming reply endpoint for calls (SSE) */
async function voiceStream(msgs, signal, onTok){
  const r = await fetch('/api/voice/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: msgs, maxTokens: 420 }), signal });
  if (!r.ok || !r.body) return '';
  const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '', full = '';
  for (;;){
    const { value, done } = await rd.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0){
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 2);
      if (!line.startsWith('data:')) continue;
      try { const j = JSON.parse(line.slice(5)); if (j.delta){ full += j.delta; onTok(full); } } catch(_){}
    }
  }
  return full;
}
/* split streamed text into sentences; prefetch TTS for each so playback is gapless */
function pushSentences(full, final, my){
  const text = stripMd(full);
  let rest = text.slice(C.cut);
  for (;;){
    const m = rest.match(/^[\s\S]*?[.!?…؟。](?=\s|$)/);
    if (!m) break;
    enqueue(m[0].trim(), my); C.cut += m[0].length; rest = text.slice(C.cut);
  }
  // first audio fast: flush the opening clause at a comma once it is long enough
  if (!final && C.cut === 0 && rest.length > 34){ const i = rest.indexOf(', ', 18); if (i > 0 && i < 110){ enqueue(rest.slice(0, i + 1).trim(), my); C.cut += i + 1; rest = text.slice(C.cut); } }
  if (!final && rest.length > 140){ const i = rest.lastIndexOf(', '); if (i > 40){ enqueue(rest.slice(0, i + 1).trim(), my); C.cut += i + 1; rest = text.slice(C.cut); } }
  if (final && rest.trim()){ enqueue(rest.trim(), my); C.cut = text.length; }
  if (final) maybeFinish(my);
}
function enqueue(sentence, my){
  if (!sentence) return;
  const item = { text: sentence, buf: null, p: null };
  C.queue.push(item);
  prefetch(my);
  pump(my);
}
/* only synthesize the next 2 sentences ahead: avoids bursts that slow the voice service down */
function prefetch(my){
  for (const it of C.queue.slice(0, 2)){
    if (!it.p) it.p = tts(it.text, C.voiceId, 'high', my).then(b => { it.buf = b; return b; }).catch(() => null);
  }
}
async function pump(my){
  if (C.playing || C.pumping || my !== C.turn) return;
  const item = C.queue[0]; if (!item) return maybeFinish(my);
  C.pumping = true;
  prefetch(my);
  const buf = item.buf || await item.p;
  // wait for a short filler to end instead of talking over it
  while (C.fillerPlaying && my === C.turn) await new Promise(r => setTimeout(r, 40));
  C.pumping = false;
  if (my !== C.turn) return;
  C.queue.shift();
  prefetch(my);
  clearTimeout(C.fillerTimer);
  if (!C.firstAudioAt){ C.firstAudioAt = performance.now(); (C.dbg = C.dbg || []).push(['first-audio', my, Math.round(C.firstAudioAt - (C.thinkAt || 0))]); }
  setPhase('speaking');
  setCaption(item.text, 'ai');
  if (!buf){ await speakBrowser(item.text); C.spokenText += item.text + ' '; return pump(my); }
  C.playing = playBuffer(buf, () => {
    C.playing = null;
    if (my !== C.turn) return;
    C.spokenText += item.text + ' ';
    pump(my);
  });
}
function maybeFinish(my){
  if (my !== C.turn || !C.streamDone || C.queue.length || C.playing || C.pumping) return;
  const said = C.spokenText.trim() || stripMd(C.fullText);
  if (said) C.history.push({ role: 'assistant', content: said });
  setPhase('listening');
}
function playBuffer(buf, onEnd, direct){
  const ctx = ensureCtx();
  // direct = voice previews: always audible, they are an explicit action
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(direct ? ctx.destination : C.outBus);
  src.onended = () => { try { src.disconnect(); } catch(_){} onEnd && onEnd(); };
  src.start();
  return src;
}
function speakBrowser(text){
  return new Promise((res) => {
    if (!('speechSynthesis' in window)) return res();
    const u = new SpeechSynthesisUtterance(text); u.volume = C.aiMuted ? 0 : 1; u.lang = C.lang === 'he' ? 'he-IL' : 'en-US';
    u.onend = u.onerror = () => res(); speechSynthesis.speak(u);
  });
}
/* neural voice → legacy chain → null */
/* browser keeps only ~6 sockets per host: cap voice requests at 2 so speech-to-text never queues behind audio */
const TQ = { n: 0, wait: [] };
function tAcquire(hi){ if (TQ.n < (hi ? 3 : 1)){ TQ.n++; return Promise.resolve(); } return new Promise(go => { const w = { hi, go: () => { TQ.n++; go(); } }; if (hi){ const i = TQ.wait.findIndex(x => !x.hi); i < 0 ? TQ.wait.push(w) : TQ.wait.splice(i, 0, w); } else TQ.wait.push(w); }); }
function tRelease(){ TQ.n--; const i = TQ.wait.findIndex(w => w.hi || TQ.n < 1); if (i >= 0){ const n = TQ.wait.splice(i, 1)[0]; n.go(); } }
async function tts(text, voiceId, priority, turn){
  const ctx = ensureCtx();
  await tAcquire(priority !== 'low');
  try {
    if (turn != null && turn !== C.turn) throw new Error('stale');
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 14000);
    if (turn != null){ (C.ttsCtls = C.ttsCtls || new Set()).add(ctl); }
    const r = await fetch('/api/voice/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice: voiceId, priority: priority || 'high' }), signal: ctl.signal });
    clearTimeout(tm);
    if (r.ok){ const ab = await r.arrayBuffer(); return await ctx.decodeAudioData(ab); }
  } catch(e){ if (e && e.message === 'stale') throw e; } finally { tRelease(); if (C.ttsCtls) for (const c of C.ttsCtls) if (c.signal.aborted) C.ttsCtls.delete(c); }
  if (turn != null && turn !== C.turn) throw new Error('stale');
  // English Polly voices (Matthew/Joanna) mispronounce Hebrew — let the caller use the browser he-IL voice.
  if (/[\u0590-\u05FF]/.test(text) || C.lang === 'he') return null;
  const v = VOICES.find(x => x.id === voiceId) || VOICES[0];
  const r2 = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice: v.gender === 'male' ? 'Matthew' : 'Joanna' }) });
  const j = await r2.json();
  if (!j.audioBase64) throw new Error('no audio');
  const bin = Uint8Array.from(atob(j.audioBase64), c => c.charCodeAt(0));
  return await ctx.decodeAudioData(bin.buffer);
}
function warmFillers(both){
  const vid = C.voiceId;
  const order = C.lang === 'he' ? ['he', 'en'] : ['en', 'he'];
  for (const lang of both ? order : order.slice(0, 1)){
    const key = vid + ':' + lang;
    if (C.fillerCache[key]) continue;
    C.fillerCache[key] = [];
    FILLERS[lang].forEach((line, i) => { tts(line, vid, 'low').then(b => { C.fillerCache[key][i] = b; }).catch(() => {}); });
  }
}
function playFiller(my){
  const list = (C.fillerCache[C.voiceId + ':' + (C.lang === 'he' ? 'he' : 'en')] || []).filter(Boolean);
  if (!list.length) return;
  const buf = list[Math.floor(Math.random() * list.length)];
  setPhase('speaking');
  C.fillerPlaying = playBuffer(buf, () => { C.fillerPlaying = null; if (my === C.turn && C.phase === 'speaking' && !C.playing) setPhase(C.streamDone && !C.queue.length ? 'listening' : 'thinking'); });
}
/* stop everything belonging to the current answer; the old answer is never resumed or repeated */
function interrupt(why){
  C.turn++;
  clearTimeout(C.fillerTimer);
  if (C.abort){ try { C.abort.abort(); } catch(_){} C.abort = null; }
  try { C.playing && C.playing.stop(); } catch(_){} C.playing = null;
  try { C.fillerPlaying && C.fillerPlaying.stop(); } catch(_){} C.fillerPlaying = null;
  try { speechSynthesis.cancel(); } catch(_){}
  C.pumping = false; C.queue = []; C.streamDone = true;
  if (C.ttsCtls){ for (const c of C.ttsCtls) { try { c.abort(); } catch(_){} } C.ttsCtls.clear(); }
  const said = C.spokenText.trim();
  if (said) C.history.push({ role: 'assistant', content: said + ' …(interrupted by the user)' });
  C.spokenText = ''; C.fullText = '';
  if (why !== 'voice' && why !== 'merge') setPhase('listening');
}
function speakReply(text){
  const my = ++C.turn; C.queue = []; C.spokenText = ''; C.streamDone = true; C.cut = 0;
  enqueue(text, my);
}

/* ---------------- orb renderer (BUI-40 redesign) ----------------
   Aurora orb: layered additive blobs + core + rim light + glow + volume ripples + particles.
   - Reacts to VOLUME in real time: mic AnalyserNode while you talk / are listening, output AnalyserNode while the AI speaks
     (the output analyser sits before the "AI voice" mute, so the orb keeps moving when the voice is muted).
   - Frequency bands (bass / mid / treble) deform different parts of the blobs, so it looks like the voice, not just a pulse.
   - Distinct colour states that cross-fade: listening (cyan/blue), hearing you (green/lime), thinking (violet/pink), speaking (amber/magenta), muted idle (grey).
   - prefers-reduced-motion: gentle, no particles, no ripples, much smaller deformation. */
const ORB_PAL = {
  idle:     [[34, 211, 238], [59, 130, 246], [52, 211, 153]],
  user:     [[52, 211, 153], [163, 230, 53], [34, 211, 238]],
  thinking: [[139, 92, 246], [99, 102, 241], [236, 72, 153]],
  speaking: [[251, 146, 60], [236, 72, 153], [250, 204, 21]],
  muted:    [[148, 163, 160], [100, 116, 112], [71, 85, 105]],
};
const ORB = { pal: ORB_PAL.idle.map(c => c.slice()), lvl: 0, lo: 0, mid: 0, hi: 0, last: 0, rot: 0, parts: [], ripples: [], lastRipple: 0, fq: null, reduce: false };
try { const mq = window.matchMedia('(prefers-reduced-motion: reduce)'); ORB.reduce = mq.matches; (mq.addEventListener || mq.addListener).call(mq, 'change', (e) => { ORB.reduce = e.matches; }); } catch(_){}
function orbBands(an){
  if (!an) return [0, 0, 0];
  const n = an.frequencyBinCount; if (!ORB.fq || ORB.fq.length !== n) ORB.fq = new Uint8Array(n);
  an.getByteFrequencyData(ORB.fq);
  const avg = (a, b) => { let s = 0; const i0 = Math.floor(n * a), i1 = Math.max(i0 + 1, Math.floor(n * b)); for (let i = i0; i < i1; i++) s += ORB.fq[i]; return s / (i1 - i0) / 255; };
  return [avg(0.0, 0.06), avg(0.06, 0.25), avg(0.25, 0.7)];
}
const lerp = (a, b, k) => a + (b - a) * k;
function drawOrb(now){
  const cv = $('#lzvOrb'); if (!cv) return;
  const g = cv.getContext('2d'); if (!g) { cv.style.display = 'none'; return; }
  const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2;
  const dt = ORB.last ? Math.min(0.05, (now - ORB.last) / 1000) : 0.016; ORB.last = now;
  const T = now / 1000, rm = ORB.reduce;
  const ph = C.phase;
  const calm = ph === 'listening' || ph === 'connecting';
  const idleMuted = C.muted && calm;
  // --- volume: whichever side is making sound drives the orb
  const rmsMic = C.micAn && !C.muted ? C.micLevel : 0, rmsOut = C.outLevel;
  const soft = (x, k) => 1 - Math.exp(-x * k);
  let target = ph === 'speaking' ? soft(rmsOut, 11) : ph === 'user' ? soft(rmsMic, 13) : (ph === 'thinking' || ph === 'transcribing') ? 0.2 + 0.09 * Math.sin(T * 3.1) : soft(rmsMic, 12) * 0.8;
  if (ph === 'speaking' && C.fillerPlaying) target = Math.max(target, soft(rmsOut, 11));
  const k = target > ORB.lvl ? 1 - Math.pow(0.0005, dt) : 1 - Math.pow(0.04, dt); // fast attack, slower release
  ORB.lvl += (target - ORB.lvl) * k;
  const bandsSrc = ph === 'speaking' ? C.outAn : (C.muted ? null : C.micAn);
  const bd = (ph === 'thinking' || ph === 'transcribing') ? [0.2, 0.15, 0.1] : orbBands(bandsSrc);
  ORB.lo += (Math.min(1, bd[0] * 1.5) - ORB.lo) * 0.3; ORB.mid += (Math.min(1, bd[1] * 1.8) - ORB.mid) * 0.3; ORB.hi += (Math.min(1, bd[2] * 2.6) - ORB.hi) * 0.3;
  const E = ORB.lvl * (rm ? 0.25 : 1);
  // --- colour state, cross-faded
  const key = idleMuted ? 'muted' : ph === 'speaking' ? 'speaking' : ph === 'user' ? 'user' : (ph === 'thinking' || ph === 'transcribing') ? 'thinking' : 'idle';
  const want = ORB_PAL[key], ck = 1 - Math.pow(0.02, dt);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) ORB.pal[i][j] = lerp(ORB.pal[i][j], want[i][j], ck);
  const P = ORB.pal.map(c => c.map(Math.round));
  const rgb = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const breathe = (rm ? 0.012 : 0.035) * Math.sin(T * 1.5);
  const base = W * 0.235 * (1 + breathe + E * 0.2 + ORB.lo * (rm ? 0.02 : 0.1)) * (idleMuted ? 0.93 : 1);
  g.clearRect(0, 0, W, H);
  g.globalCompositeOperation = 'source-over';
  // --- outer glow (breathes with volume)
  const glow = g.createRadialGradient(cx, cy, base * 0.5, cx, cy, Math.min(W / 2, base * (2.0 + E * 0.9)));
  glow.addColorStop(0, rgb(P[0], 0.34 + E * 0.4)); glow.addColorStop(0.45, rgb(P[1], 0.14 + E * 0.18)); glow.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  // --- ripples (emitted on volume peaks)
  if (!rm && E > 0.42 && T - ORB.lastRipple > 0.32 - E * 0.14){ ORB.lastRipple = T; ORB.ripples.push({ t: 0, c: Math.random() < 0.5 ? 0 : 2 }); if (ORB.ripples.length > 6) ORB.ripples.shift(); }
  for (let i = ORB.ripples.length - 1; i >= 0; i--){
    const r = ORB.ripples[i]; r.t += dt * 0.9; if (r.t >= 1){ ORB.ripples.splice(i, 1); continue; }
    g.strokeStyle = rgb(P[r.c], (1 - r.t) * 0.5); g.lineWidth = 3 + (1 - r.t) * 4;
    g.beginPath(); g.arc(cx, cy, base * (1.05 + r.t * 0.85), 0, Math.PI * 2); g.stroke();
  }
  // --- particles (orbit, scatter outward with volume)
  if (!rm){
    const want = Math.round(14 + E * 46);
    while (ORB.parts.length < want) ORB.parts.push({ a: Math.random() * 6.283, r: 1.05 + Math.random() * 0.25, v: (Math.random() * 0.5 + 0.2) * (Math.random() < 0.5 ? -1 : 1), s: 1.2 + Math.random() * 2.8, o: Math.random() * 6.283, c: (Math.random() * 3) | 0, drift: 0 });
    while (ORB.parts.length > want + 6) ORB.parts.pop();
    g.globalCompositeOperation = 'lighter';
    for (const p of ORB.parts){
      p.a += p.v * dt * (0.6 + E * 2.4); p.drift = Math.max(0, p.drift - dt * 0.8);
      if (E > 0.35 && Math.random() < dt * E * 1.6) p.drift = 0.6 + Math.random() * 0.5;
      const rr = base * (p.r + 0.12 * Math.sin(T * 1.3 + p.o) + p.drift * 0.7 + E * 0.18);
      const x = cx + Math.cos(p.a) * rr, y = cy + Math.sin(p.a) * rr;
      const al = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(T * 2 + p.o)) + E * 0.25;
      g.fillStyle = rgb(P[p.c], Math.min(0.95, al));
      g.beginPath(); g.arc(x, y, p.s * (1 + E * 0.9) * (W / 640), 0, Math.PI * 2); g.fill();
    }
  } else ORB.parts.length = 0;
  // --- layered aurora blobs
  ORB.rot += dt * (rm ? 0.1 : (0.25 + E * 1.4));
  const N = 120;
  for (let L = 0; L < 4; L++){
    const r0 = base * (1 - L * 0.1);
    const spd = (ph === 'thinking' ? 2.4 : 1.0) + L * 0.35 + E * 1.8;
    const bandAmp = [ORB.lo, ORB.mid, ORB.hi, ORB.mid][L];
    const amp = ((0.045 + E * 0.12 + bandAmp * 0.1) * (1 - L * 0.12) + (ph === 'thinking' ? 0.035 : 0)) * (rm ? 0.35 : 1);
    g.beginPath();
    for (let i = 0; i <= N; i++){
      const a = (i / N) * Math.PI * 2;
      const d = Math.sin(a * 3 + T * spd + L * 1.3 + ORB.rot) * 0.5 + Math.sin(a * 5 - T * spd * 0.7 + L * 2) * 0.3 + Math.sin(a * 2 + T * spd * 1.3 - ORB.rot) * 0.2 + Math.sin(a * 8 + T * spd * 2.1) * 0.12 * (ORB.hi + 0.2);
      const r = r0 * (1 + amp * d);
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.closePath();
    const ox = Math.cos(ORB.rot * (L % 2 ? -1 : 1) + L) * r0 * 0.28, oy = Math.sin(ORB.rot * (L % 2 ? -1 : 1) + L) * r0 * 0.28;
    const gr = g.createRadialGradient(cx - r0 * 0.3 + ox, cy - r0 * 0.4 + oy, r0 * 0.05, cx, cy, r0 * 1.12);
    const a1 = L === 0 ? 0.95 : 0.5;
    gr.addColorStop(0, `rgba(250,255,252,${a1})`);
    gr.addColorStop(0.3, rgb(P[L % 3], a1));
    gr.addColorStop(0.7, rgb(P[(L + 1) % 3], a1 * 0.85));
    gr.addColorStop(1, rgb(P[(L + 2) % 3], a1 * 0.7));
    g.globalCompositeOperation = L === 0 ? 'source-over' : 'screen';
    g.fillStyle = gr; g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  // --- inner core shimmer + rim light + specular
  const core = g.createRadialGradient(cx, cy, 0, cx, cy, base * 0.7);
  core.addColorStop(0, `rgba(255,255,255,${0.25 + E * 0.45})`); core.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = core; g.beginPath(); g.arc(cx, cy, base * 0.7, 0, Math.PI * 2); g.fill();
  g.lineWidth = 2 + E * 5; g.strokeStyle = rgb(P[1], 0.35 + E * 0.4);
  g.beginPath(); g.arc(cx, cy, base * (1.0 + E * 0.05), 0, Math.PI * 2); g.stroke();
  const hl = g.createRadialGradient(cx - base * 0.35, cy - base * 0.42, 0, cx - base * 0.35, cy - base * 0.42, base * 0.55);
  hl.addColorStop(0, 'rgba(255,255,255,.55)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hl; g.beginPath(); g.arc(cx, cy, base * 0.98, 0, Math.PI * 2); g.fill();
  // CSS fallback / ambience hooks
  const ov = cv.parentNode; if (ov && ov.style) { ov.style.setProperty('--lvl', ORB.lvl.toFixed(3)); ov.style.setProperty('--c0', P[0].join(',')); ov.style.setProperty('--c1', P[1].join(',')); }
}

/* ---------------- start / end / mute ---------------- */
async function start(){
  if (C.open) return;
  build();
  const ov = $('#lzVoice'); ov.hidden = false; requestAnimationFrame(() => ov.classList.add('open'));
  C.open = true; C.muted = false; C.aiMuted = false; C.history = []; C.turn++; C.floor = 0.006; C.langHist = []; C.langLock = '';
  C.uiLang = uiLang(); C.lang = C.uiLang;
  ov.dir = C.uiLang === 'he' ? 'rtl' : 'ltr';
  applyAiGain(); renderMuteUI(); setLangBadge(); renderVoiceChip(); setCaption('', ''); setPhase('connecting');
  C.lastFrameAt = 0; C.raf = requestAnimationFrame(loop);
  warmFillers();
  try {
    await startMic();
    if (!C.open) return stopMic();
    setPhase('listening'); // the assistant waits for you: no greeting
  } catch (e) {
    setPhase('listening');
    setCaption(C.lang === 'he' ? 'אין גישה למיקרופון. אפשר לאשר גישה בהגדרות הדפדפן.' : 'Microphone access is blocked. Allow it in your browser settings.', 'hint');
  }
  if (window.Mascot && Mascot.setCallPhase) Mascot.setCallPhase('listening');
}
function stopMic(){
  try { C.node && C.node.disconnect(); } catch(_){}
  try { C.src && C.src.disconnect(); } catch(_){}
  try { C.stream && C.stream.getTracks().forEach(tr => tr.stop()); } catch(_){}
  C.node = C.src = C.micAn = C.stream = C.track = null; C.capture = null; C.ring = []; C.ringLen = 0;
}
function end(){
  if (!C.open) return;
  interrupt('end');
  C.open = false; cancelAnimationFrame(C.raf);
  stopMic();
  const ov = $('#lzVoice'); if (ov){ ov.classList.remove('open'); setTimeout(() => { ov.hidden = true; }, 250); }
  C.phase = 'idle'; reportState('');
  if (window.Mascot && Mascot.setCallPhase) Mascot.setCallPhase('idle');
}
const toggleMute = toggleMuteMic; // legacy name (desktop app 'mute' command = my mic)

document.addEventListener('keydown', (e) => {
  if (!C.open) return;
  const typing = e.target && (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable);
  if (typing) return;
  if (e.key === 'Escape'){ e.preventDefault(); end(); }
  else if (e.key === 'm' || e.key === 'M'){ e.preventDefault(); toggleMuteMic(); }
  else if (e.key === 'a' || e.key === 'A'){ e.preventDefault(); toggleMuteAI(); }
  else if (e.key === ' ' && (C.phase === 'speaking' || C.phase === 'thinking')){ e.preventDefault(); interrupt('key'); }
});
if (DESK() && DESK().computerUse && DESK().computerUse.onEvent){
  DESK().computerUse.onEvent((ev) => {
    if (!C.open || !ev) return;
    if ((ev.kind === 'done' || ev.kind === 'stopped') && C.phase !== 'speaking') speakReply(String(ev.text || (ev.ok ? 'Done.' : 'Stopped.')).slice(0, 300));
  });
}

const VOICE_PROFILES = VOICES.map(v => ({ id: v.id, name: v.name, gender: v.gender, badge: v.style }));
window.Call = { start, open: start, end, toggleMute, toggleMuteMic, toggleMuteAI, cycleLangLock, isOpen: () => C.open, VOICE_PROFILES, detectSpokenLanguage: (s) => ({ code: detectLang(s, 'en') }), _debug: C };
const btn = $('#callBtn'); if (btn && !btn.onclick) btn.onclick = start;
})();
