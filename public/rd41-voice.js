/* rd41 voice messages: record in the composer, live waveform, send as a voice bubble, AI replies to the transcript */
(() => {
'use strict';
const $ = (s, r) => (r || document).querySelector(s);
const MARK = '\u2063';
const ICON = {
  mic: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/></svg>',
  stop: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor"/></svg>',
  send: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>',
  play: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="6.5" y="5" width="4" height="14" rx="1.3" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.3" fill="currentColor"/></svg>'
};
const fmt = (s) => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
/* ---- tiny IndexedDB store for clips ---- */
let dbp = null;
const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open('lz-voice', 1); r.onupgradeneeded = () => r.result.createObjectStore('clips'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
const put = async (k, v) => { const d = await db(); return new Promise(res => { const t = d.transaction('clips', 'readwrite'); t.objectStore('clips').put(v, k); t.oncomplete = () => res(true); t.onerror = () => res(false); }); };
const get = async (k) => { const d = await db(); return new Promise(res => { const t = d.transaction('clips'); const q = t.objectStore('clips').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); };
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return 'v' + (h >>> 0).toString(36); };
/* ---- recorder state ---- */
let st = null; // {stream, rec, chunks, ctx, an, raf, t0, levels, ui}
function form(){ return $('#prompt') && $('#prompt').closest('form'); }
function ui(mode){
  const f = form(); if (!f) return null;
  let u = $('.rdv-ui', f);
  if (!u){ u = document.createElement('div'); u.className = 'rdv-ui'; f.appendChild(u); }
  f.classList.toggle('rdv-on', !!mode); f.dataset.rdv = mode || '';
  if (!mode){ u.remove(); return null; }
  return u;
}
async function start(){
  if (st) return;
  if (!navigator.mediaDevices || !window.MediaRecorder){ (window.toast || alert)('Voice recording is not supported in this browser'); return; }
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48000, voiceIsolation: true } }); } catch (e) { try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch (e2) { (window.toast || alert)('Microphone permission is needed to record'); return; } }
  const ctx = new (window.AudioContext || window.webkitAudioContext)(); const src = ctx.createMediaStreamSource(stream); const an = ctx.createAnalyser(); an.fftSize = 1024;
  // noise cleanup chain: rumble high-pass -> presence -> compressor -> recorder
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 75; hp.Q.value = 0.7;
  const presence = ctx.createBiquadFilter(); presence.type = 'peaking'; presence.frequency.value = 2800; presence.Q.value = 0.8; presence.gain.value = 2.5;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -24; comp.knee.value = 18; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.18;
  const dest = ctx.createMediaStreamDestination();
  src.connect(hp); hp.connect(presence); presence.connect(comp); comp.connect(an); comp.connect(dest);
  stream = dest.stream;
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); const chunks = []; rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); }; rec.start(250);
  st = { stream, rec, chunks, ctx, an, t0: performance.now(), levels: [], raf: 0 };
  const u = ui('rec');
  u.innerHTML = '<button type="button" class="rdv-btn rdv-cancel" aria-label="Delete recording" title="Delete">' + ICON.trash + '</button><span class="rdv-dot"></span><div class="rdv-live" aria-label="Recording"></div><span class="rdv-time">0:00</span><button type="button" class="rdv-btn rdv-stop" aria-label="Stop recording" title="Stop">' + ICON.stop + '</button><div class="rdv-preview" dir="auto" aria-live="polite"></div>';
  startPreview(u);
  const live = $('.rdv-live', u); const N = Math.max(24, Math.floor((live.clientWidth || 300) / 5)); live.innerHTML = '<i></i>'.repeat(N); const bars = [...live.children];
  const buf = new Uint8Array(an.fftSize); let hist = new Array(N).fill(0.04), last = 0;
  const tick = (t) => { if (!st) return; an.getByteTimeDomainData(buf); let sum = 0; for (let i = 0; i < buf.length; i++){ const v = (buf[i] - 128) / 128; sum += v * v; } const lvl = Math.min(1, Math.sqrt(sum / buf.length) * 3.2); if (t - last > 70){ last = t; hist.push(Math.max(0.05, lvl)); hist.shift(); st.levels.push(lvl); bars.forEach((b, i) => { b.style.height = Math.round(6 + hist[i] * 30) + 'px'; }); $('.rdv-time', u).textContent = fmt((performance.now() - st.t0) / 1000); } st.raf = requestAnimationFrame(tick); };
  st.raf = requestAnimationFrame(tick);
  $('.rdv-cancel', u).onclick = () => cancel();
  $('.rdv-stop', u).onclick = () => stop();
}
function teardown(){ if (!st) return; cancelAnimationFrame(st.raf); stopPreview(); try { st.stream.getTracks().forEach(t => t.stop()); } catch {} try { st.ctx.close(); } catch {} }
/* instant interim words while recording (browser recogniser); server transcript stays authoritative */
let previewRec = null, previewText = '';
function startPreview(u){
  previewText = '';
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  try {
    previewRec = new SR();
    previewRec.continuous = true; previewRec.interimResults = true; previewRec.maxAlternatives = 1;
    previewRec.lang = (document.documentElement.lang || '').startsWith('he') ? 'he-IL' : (navigator.language || 'en-US');
    previewRec.onresult = (e) => {
      let fin = '', inter = '';
      for (const r of e.results) { if (r.isFinal) fin += r[0].transcript; else inter += r[0].transcript; }
      previewText = (fin + inter).trim();
      const el = $('.rdv-preview', u); if (el) el.textContent = previewText;
    };
    previewRec.onerror = () => {};
    previewRec.onend = () => { if (st && previewRec) { try { previewRec.start(); } catch {} } };
    previewRec.start();
  } catch { previewRec = null; }
}
function stopPreview(){ const r = previewRec; previewRec = null; if (r) { r.onend = null; try { r.stop(); } catch {} } }
function cancel(){ if (st){ try { st.rec.onstop = null; st.rec.stop(); } catch {} teardown(); } st = null; clip = null; ui(null); }
let clip = null; // {blob, url, dur, peaks, mime}
function peaksOf(levels, n){ const out = []; if (!levels.length) return new Array(n).fill(0.2); for (let i = 0; i < n; i++){ const a = Math.floor(i * levels.length / n), b = Math.max(a + 1, Math.floor((i + 1) * levels.length / n)); let m = 0; for (let k = a; k < b; k++) m = Math.max(m, levels[k] || 0); out.push(Math.max(0.12, Math.min(1, m))); } return out; }
function stop(){
  if (!st) return; const s = st;
  s.rec.onstop = () => { teardown(); const mime = (s.rec.mimeType || 'audio/webm'); const blob = new Blob(s.chunks, { type: mime }); const dur = (performance.now() - s.t0) / 1000; clip = { blob, url: URL.createObjectURL(blob), dur, peaks: peaksOf(s.levels, 36), mime, preview: previewText }; st = null; ready(); };
  try { s.rec.stop(); } catch { st = null; ui(null); }
}
function waveHtml(peaks){ return peaks.map(p => '<i style="height:' + Math.round(14 + p * 86) + '%"></i>').join(''); }
function player(root, url, dur){
  const a = new Audio(url); a.preload = 'metadata'; const btn = $('.rdv-play', root), wave = $('.rdv-wave', root), time = $('.rdv-dur', root);
  const bars = [...wave.children]; let total = dur || 0;
  a.addEventListener('loadedmetadata', () => { if (isFinite(a.duration) && a.duration > 0) total = a.duration; time.textContent = fmt(total); });
  const paint = () => { const p = total ? a.currentTime / total : 0; root.style.setProperty('--rdv-p', (p * 100).toFixed(2) + '%'); bars.forEach((b, i) => b.classList.toggle('on', (i + 0.5) / bars.length <= p)); time.textContent = a.paused && !a.currentTime ? fmt(total) : fmt(a.currentTime) + ' / ' + fmt(total); };
  a.addEventListener('timeupdate', paint); a.addEventListener('ended', () => { btn.innerHTML = ICON.play; btn.setAttribute('aria-label', 'Play'); a.currentTime = 0; paint(); root.classList.remove('playing'); });
  btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); if (a.paused){ document.querySelectorAll('.rdv-msg.playing,.rdv-clip.playing').forEach(x => x !== root && x._rdvPause && x._rdvPause()); a.play().catch(() => {}); btn.innerHTML = ICON.pause; btn.setAttribute('aria-label', 'Pause'); root.classList.add('playing'); } else { a.pause(); btn.innerHTML = ICON.play; btn.setAttribute('aria-label', 'Play'); root.classList.remove('playing'); } };
  root._rdvPause = () => { a.pause(); btn.innerHTML = ICON.play; root.classList.remove('playing'); };
  wave.onclick = (e) => { const r = wave.getBoundingClientRect(); const p = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); if (total){ a.currentTime = p * total; paint(); } };
  time.textContent = fmt(total); return a;
}
function ready(){
  const u = ui('ready'); if (!u || !clip) return;
  u.innerHTML = '<button type="button" class="rdv-btn rdv-cancel" aria-label="Delete recording" title="Delete">' + ICON.trash + '</button><div class="rdv-clip"><button type="button" class="rdv-play" aria-label="Play">' + ICON.play + '</button><div class="rdv-wave">' + waveHtml(clip.peaks) + '</div><span class="rdv-dur">' + fmt(clip.dur) + '</span></div><button type="button" class="rdv-btn rdv-send" aria-label="Send voice message" title="Send">' + ICON.send + '</button>';
  player($('.rdv-clip', u), clip.url, clip.dur);
  $('.rdv-cancel', u).onclick = () => cancel();
  $('.rdv-send', u).onclick = () => send();
}
const toB64 = (blob) => new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result || '').split(',')[1] || ''); r.onerror = () => res(''); r.readAsDataURL(blob); });
async function send(){
  if (!clip) return; const c = clip; const u = ui('sending'); if (u) u.innerHTML = '<div class="rdv-clip busy"><span class="rdv-spin"></span><span>Understanding your voice message…</span></div>';
  let text = '', meta = null;
  try {
    const b64 = await toB64(c.blob);
    const he = (document.documentElement.lang || '').startsWith('he');
    const r = await fetch('/api/voice/stt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio: b64, mime: c.mime.split(';')[0], ui: he ? 'he' : 'en', prev: he ? ['he'] : [] }) });
    if (r.ok){ const j = await r.json(); text = String((j && j.text) || '').trim(); meta = j; }
    if (!text) { const r2 = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio: b64, mime: c.mime.split(';')[0], hint: he ? 'Hebrew' : '' }) }); if (r2.ok){ const j2 = await r2.json(); text = String((j2 && j2.text) || '').trim(); meta = j2; } }
  } catch {}
  if (!text && c.preview) text = c.preview;
  if (!text) text = '(The voice message had no clear speech.)';
  const content = MARK + text;
  const key = hash(content);
  await put(key, { blob: c.blob, dur: c.dur, peaks: c.peaks, mime: c.mime, text, lang: meta && meta.lang, provider: meta && meta.provider, ms: meta && meta.ms });
  clip = null; ui(null);
  const sendText = window.App && window.App.sendText;
  if (sendText) sendText(content); else { const ta = $('#prompt'); ta.value = content; form().requestSubmit(); }
}
/* ---- render voice bubbles for user messages that carry the marker ---- */
const urlCache = new Map();
async function decorate(el){
  if (el.dataset.rdvDone) return; const bubble = el.querySelector('.bubble') || el;
  const raw = (bubble.innerText || '').trim(); if (!raw.startsWith(MARK)) return;
  el.dataset.rdvDone = '1';
  const text = raw.slice(1).trim(); const key = hash(MARK + text);
  const data = await get(key) || await get(hash(raw));
  const peaks = (data && data.peaks) || new Array(36).fill(0).map((_, i) => 0.25 + 0.6 * Math.abs(Math.sin(i * 1.7 + text.length)));
  const dur = (data && data.dur) || 0;
  const box = document.createElement('div'); box.className = 'rdv-msg';
  box.innerHTML = '<button type="button" class="rdv-play" aria-label="Play">' + ICON.play + '</button><div class="rdv-body"><div class="rdv-wave">' + waveHtml(peaks) + '</div><div class="rdv-meta"><span class="rdv-dur">' + fmt(dur) + '</span><span class="rdv-tag">' + ICON.mic + ' Voice message</span></div></div>' + '<details class="rdv-tr"><summary>Transcript</summary><div dir="auto"></div></details>';
  $('.rdv-tr div', box).textContent = text;
  if (data && (data.lang || data.ms)) { const m = document.createElement('div'); m.className = 'rdv-tr-meta'; m.textContent = [data.lang, data.ms ? (data.ms / 1000).toFixed(1) + 's' : ''].filter(Boolean).join(' · '); $('.rdv-tr', box).appendChild(m); }
  bubble.innerHTML = ''; bubble.appendChild(box); bubble.classList.add('rdv-bubble');
  if (data && data.blob){ let u = urlCache.get(key); if (!u){ u = URL.createObjectURL(data.blob); urlCache.set(key, u); } player(box, u, dur); }
  else { const b = $('.rdv-play', box); b.disabled = true; b.title = 'Audio is stored only on the device that recorded it'; }
}
function scan(){ document.querySelectorAll('#messages .msg.user:not([data-rdv-done])').forEach(decorate); }
let t = 0; const soon = () => { clearTimeout(t); t = setTimeout(scan, 60); };
/* ---- wire the mic button (capture phase so the old dictation does not start) ---- */
function wire(){
  const mic = $('#micBtn'); const host = $('#messages');
  if (!mic || !host) return setTimeout(wire, 600);
  mic.innerHTML = ICON.mic; mic.title = 'Record a voice message'; mic.setAttribute('aria-label', 'Record a voice message');
  mic.addEventListener('click', (e) => { e.preventDefault(); e.stopImmediatePropagation(); if (st) stop(); else if (!clip) start(); }, true);
  new MutationObserver(soon).observe(host, { childList: true, subtree: true }); scan();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
window.LZVoice = { start, stop, cancel, send, scan };
})();
