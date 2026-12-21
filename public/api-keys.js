/* Lokizenith AI — Settings → API Keys (Lokizen 4.0 Stark developer API). */
(function(){
'use strict';
const PUBLIC_ORIGIN = 'https://lokizenith.com';
const BASE = PUBLIC_ORIGIN + '/api/v1';
const CHAT = BASE + '/chat/completions';
const MODEL = 'Ultron 4.1';
const IMAGES = BASE + '/images/generations';
const IMG_MODEL = 'Rewind 1.5';
const LOCAL_CHAT = location.origin.replace(/\/$/, '') + '/api/v1/chat/completions';
const LOCAL_IMAGES = location.origin.replace(/\/$/, '') + '/api/v1/images/generations';
let lastKey = ''; // full key from this session only (never stored)
let sec = null;
let state = { keys: [], max: 10, limits: { perMinute: 30, perDay: 1000, unlimited: false }, imageLimits: { perMinute: 10, perDay: 200, unlimited: false }, unlimited: false, unlimitedReason: null, revealAvailable: true, loaded: false, error: '' };
let exTab = 'curl';
let exModel = 'chat';      // examples: chat | image
let createScope = 'both';  // BUI-50: every new key is unified (chat + images)
const revealed = {};       // id -> raw key (memory only, cleared on reload)

const HE = {
  'API Keys': 'מפתחות API',
  'Use Lokizen 4.0 Stark in your own apps': 'השתמשו ב-Lokizen 4.0 Stark באפליקציות שלכם',
  'Your endpoint': 'ה-Endpoint שלך',
  'What is an endpoint?': 'מה זה Endpoint?',
  'It\'s the full web address testers and your code send messages to. Your key proves it\'s you, and Lokizenith answers back.': 'זו כתובת האינטרנט המלאה שבודקים והקוד שלך שולחים אליה הודעות. המפתח מוכיח שזה אתה, ו-Lokizenith עונה בחזרה.',
  'Base URL (for SDKs)': 'כתובת בסיס (ל-SDK)',
  'Model': 'מודל',
  'Create a new key': 'יצירת מפתח חדש',
  'Key name, e.g. My website': 'שם למפתח, למשל: האתר שלי',
  'Create key': 'צור מפתח',
  'Your keys': 'המפתחות שלך',
  'No keys yet — create your first one above.': 'אין עדיין מפתחות — צרו את הראשון למעלה.',
  'Created': 'נוצר',
  'Last used': 'שימוש אחרון',
  'Never used': 'עוד לא בשימוש',
  'requests': 'בקשות',
  'today': 'היום',
  'Rename': 'שינוי שם',
  'Delete': 'מחיקה',
  'Copy': 'העתק',
  'Copied!': 'הועתק!',
  'Your new API key': 'מפתח ה-API החדש שלך',
  'Copy it now — for your safety we only show it once.': 'העתיקו אותו עכשיו — מטעמי אבטחה הוא מוצג רק פעם אחת.',
  'Done': 'סיום',
  'Copy key': 'העתק מפתח',
  'Try it': 'נסו את זה',
  'Ready-to-run example': 'דוגמה מוכנה להרצה',
  'Test it right here': 'בדיקה מהירה כאן',
  'Paste a key (lzk_…)': 'הדביקו מפתח (lzk_…)',
  'Say hi to Stark…': 'תגידו שלום ל-Stark…',
  'Send test': 'שלח בדיקה',
  'Waiting for Stark…': 'ממתין ל-Stark…',
  'Full docs': 'תיעוד מלא',
  'Sign in to create API keys.': 'התחברו כדי ליצור מפתחות API.',
  'Delete this key? Apps using it will stop working.': 'למחוק את המפתח? אפליקציות שמשתמשות בו יפסיקו לעבוד.',
  'New name': 'שם חדש',
  'Limits per key': 'מגבלות לכל מפתח',
  'Unlimited (admin)': 'ללא הגבלה (מנהל)',
  'Unlimited (Ultimate)': 'ללא הגבלה (Ultimate)',
  '/min': '/דקה',
  '/day': '/יום',
  'Keep your keys secret — anyone with a key can use it.': 'שמרו את המפתחות בסוד — כל מי שיש לו מפתח יכול להשתמש בו.',
  'Loading…': 'טוען…',
  'of': 'מתוך',
  'Chat': "צ'אט",
  'Images': 'תמונות',
  'Both': 'שניהם',
  'Which model?': 'לאיזה מודל?',
  'Chat endpoint': "Endpoint לצ'אט",
  'Image endpoint': 'Endpoint לתמונות',
  'Show': 'הצג',
  'Hide': 'הסתר',
  'Created before reveal was available — create a new one.': 'נוצר לפני שהייתה אפשרות להציג — צרו מפתח חדש.',
  'You can show and copy it again anytime with 👁 Show.': 'אפשר להציג ולהעתיק אותו שוב בכל זמן עם 👁 הצג.',
  'Describe an image…': 'תארו תמונה…',
  'Generate': 'צור',
  'Rewind 1.5 is painting…': 'Rewind 1.5 מצייר…',
  'Use Lokizenith and Rewind 1.5 in your own apps': 'השתמשו ב-Lokizenith וב-Rewind 1.5 באפליקציות שלכם',
  'images': 'תמונות',
  'One key, one endpoint: chat and images': 'מפתח אחד, Endpoint אחד: צ\'אט ותמונות',
  'Keys & endpoint': 'מפתחות ו-Endpoint',
  'Unified': 'מאוחד',
  'Chat + Images': "צ'אט + תמונות",
  'Code': 'קוד',
  'Same key and same URL for everything. Just change "model".': 'אותו מפתח ואותה כתובת לכל דבר. רק משנים את "model".',
  'Classic image URL (still works)': 'כתובת התמונות הישנה (עדיין עובדת)',
  'Every key works for chat, code and images.': "כל מפתח עובד לצ'אט, לקוד ולתמונות.",
  'All models': 'כל המודלים',
  'Try': 'נסה',
  'Talk to your API live, same endpoint as your code': 'דברו עם ה-API שלכם בזמן אמת, אותו Endpoint כמו בקוד',
  'Clear': 'נקה',
  'Key': 'מפתח',
  'Paste a key…': 'הדבקת מפתח…',
  'Size': 'גודל',
  'Stream': 'סטרימינג',
  'Send': 'שלח',
  'Raw request': 'הבקשה הגולמית',
  'You': 'אתה',
  'first token': 'טוקן ראשון',
  'Send a message to test your key': 'שלחו הודעה כדי לבדוק את המפתח',
  "Your message and the AI's reply appear here and stay here.": 'ההודעה שלכם והתשובה של ה-AI יופיעו כאן ויישארו כאן.',
  'a red fox in a snowy forest at sunrise': 'שועל אדום ביער מושלג בזריחה',
  'neon city at night, cinematic': 'עיר ניאון בלילה, קולנועי',
  'Hi Stark! Who are you, in one sentence?': 'היי Stark! מי אתה במשפט אחד?',
  'Write a haiku about APIs': 'כתוב הייקו על API',
  'Stopped': 'נעצר',
  'No image came back. Try again.': 'לא חזרה תמונה. נסו שוב.',
};
function isHe(){ try { return (window.I18N && I18N.lang === 'he'); } catch(_) { return false; } }
function L(s){ return isHe() && HE[s] ? HE[s] : s; }
function unlimitedLabel(reason){ return L(reason === 'ultimate' ? 'Unlimited (Ultimate)' : 'Unlimited (admin)'); }
function A(){ return window.App; }
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function toast(m, k){ try { A() && A().toast ? A().toast(m, k) : null; } catch(_){} }
function headers(){
  const h = { 'Content-Type': 'application/json' };
  const tok = localStorage.getItem('lz.authToken');
  if (tok) h['x-lz-token'] = tok;
  try { const b = localStorage.getItem('lz.userBackup'); if (b) h['x-lz-user-backup'] = b; } catch(_){}
  return h;
}
async function call(method, path, body){
  const r = await fetch(path, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  let j = {}; try { j = await r.json(); } catch(_){}
  if (!r.ok) throw Object.assign(new Error(j.error || ('HTTP ' + r.status)), { status: r.status });
  return j;
}
function fmtDate(ts){
  if (!ts) return '';
  try { return new Date(ts).toLocaleString(isHe() ? 'he-IL' : undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch(_) { return new Date(ts).toISOString(); }
}
async function copy(text, btn){
  try { await navigator.clipboard.writeText(text); }
  catch(_) { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch(__){} t.remove(); }
  if (btn){ const o = btn.innerHTML; btn.innerHTML = '✓ ' + esc(L('Copied!')); btn.classList.add('ok'); setTimeout(() => { btn.innerHTML = o; btn.classList.remove('ok'); }, 1400); }
}
function examples(key, kind){
  const k = key || 'lzk_YOUR_KEY';
  if ((kind || exModel) === 'image') return {
    curl: `curl ${CHAT} \\\n  -H "Authorization: Bearer ${k}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${IMG_MODEL}","messages":[{"role":"user","content":"a red fox in a snowy forest at sunrise"}],"size":"1024x1024"}'`,
    python: `# pip install openai\nimport base64\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="${BASE}", api_key="${k}")\nimg = client.images.generate(\n    model="${IMG_MODEL}",\n    prompt="a red fox in a snowy forest at sunrise",\n    size="1024x1024",\n    response_format="b64_json",\n)\nopen("fox.jpg", "wb").write(base64.b64decode(img.data[0].b64_json))`,
    js: `// Same endpoint and key as chat — just switch the model.\nconst res = await fetch("${CHAT}", {\n  method: "POST",\n  headers: { "Authorization": "Bearer ${k}", "Content-Type": "application/json" },\n  body: JSON.stringify({\n    model: "${IMG_MODEL}",\n    messages: [{ role: "user", content: "a red fox in a snowy forest at sunrise" }],\n    size: "1024x1024",\n  }),\n});\nconst data = await res.json();\nconsole.log(data.images[0].url); // link lasts 1 hour`,
  };
  return {
    curl: `curl ${BASE}/chat/completions \\\n  -H "Authorization: Bearer ${k}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${MODEL}","messages":[{"role":"user","content":"Hello Stark!"}]}'`,
    python: `# pip install openai\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="${BASE}", api_key="${k}")\nreply = client.chat.completions.create(\n    model="${MODEL}",\n    messages=[{"role": "user", "content": "Hello Stark!"}],\n)\nprint(reply.choices[0].message.content)`,
    js: `const res = await fetch("${BASE}/chat/completions", {\n  method: "POST",\n  headers: { "Authorization": "Bearer ${k}", "Content-Type": "application/json" },\n  body: JSON.stringify({\n    model: "${MODEL}",\n    messages: [{ role: "user", content: "Hello Stark!" }],\n  }),\n});\nconst data = await res.json();\nconsole.log(data.choices[0].message.content);`,
  };
}
const SCOPES = [
  { id: 'chat', ic: '💬', name: 'Ultron 4.1', sub: 'Chat' },
  { id: 'image', ic: '🎨', name: 'Rewind 1.5', sub: 'Images' },
  { id: 'both', ic: '✨', name: 'Both', sub: 'Chat + Images' },
];
function scopeBadge(scope){
  // BUI-50: keys are unified, so every key (old ones too) works for chat, code and images.
  return `<span class="lzak-scope lzak-scope-both">✨ ${esc(L('All models'))}</span>`;
}
function limitText(lim){
  return Number(lim.perMinute || 0) + L('/min') + ' · ' + Number(lim.perDay || 0).toLocaleString() + L('/day');
}

async function load(){
  try {
    const j = await call('GET', '/api/account/api-keys');
    state = { ...state, keys: j.keys || [], max: j.max || 10, limits: j.limits || state.limits, imageLimits: j.imageLimits || state.imageLimits, revealAvailable: j.revealAvailable !== false, unlimited: !!(j.unlimited || (j.limits && j.limits.unlimited)), unlimitedReason: j.unlimitedReason || (j.limits && j.limits.reason) || null, loaded: true, error: '' };
  } catch(e) {
    state = { ...state, loaded: true, error: e.status === 401 ? 'auth' : (e.message || 'Error') };
  }
  render();
}

async function revealKey(id){
  if (revealed[id]) return revealed[id];
  const j = await call('POST', '/api/account/api-keys/' + encodeURIComponent(id) + '/reveal', {});
  revealed[id] = j.key;
  return j.key;
}

let subTab = 'keys';       // inner sub-section: keys | playground
// Playground state lives outside render() so a re-render (key list refresh, language switch) never wipes the result.
const PG_MODELS = [
  { id: 'Ultron 4.1', ic: '💬', label: 'Ultron 4.1', kind: 'chat' },
  { id: 'Lokizen Code', ic: '👨‍💻', label: 'Lokizen Code', kind: 'chat' },
  { id: 'Rewind 1.5', ic: '🎨', label: 'Rewind 1.5', kind: 'image' },
];
const pg = { msgs: [], model: 'Ultron 4.1', stream: true, keyId: '', pasted: '', draft: '', busy: false, ctl: null, size: '1024x1024', lastReq: null };
function pgModel(){ return PG_MODELS.find(m => m.id === pg.model) || PG_MODELS[0]; }
function maskKey(k){ return k ? k.slice(0, 8) + '…' + k.slice(-4) : 'lzk_YOUR_KEY'; }

function render(){
  if (!sec || !sec.isConnected) return;
  const he = isHe();
  const ex = examples(lastKey, exModel);
  const signedOut = state.error === 'auth';
  const lim = state.unlimited ? esc(unlimitedLabel(state.unlimitedReason)) : null;
  sec.innerHTML = `
  <div class="lzak" data-noi18n dir="${he ? 'rtl' : 'ltr'}">
    <div class="lzak-hero">
      <div class="lzak-hero-ic">🔑</div>
      <div><h3>${esc(L('API Keys'))}</h3><p>${esc(L('One key, one endpoint: chat and images'))}</p></div>
    </div>
    <div class="lzak-subnav" role="tablist">
      <button type="button" role="tab" aria-selected="${subTab === 'keys'}" class="${subTab === 'keys' ? 'on' : ''}" data-sub="keys">🔑 <span>${esc(L('Keys & endpoint'))}</span></button>
      <button type="button" role="tab" aria-selected="${subTab === 'playground'}" class="${subTab === 'playground' ? 'on' : ''}" data-sub="playground">🧪 <span>PLAYGROUND</span></button>
    </div>
    ${subTab === 'playground' ? renderPlayground(signedOut) : `
    <div class="lzak-card lzak-endpoint">
      <div class="lzak-label">${esc(L('Your endpoint'))} <span class="lzak-uni">✨ ${esc(L('Unified'))}</span></div>
      <div class="lzak-ep">
        <div class="lzak-ep-h">⚡ <b>${esc(L('Chat + Images'))}</b><span class="lzak-ep-lim">${lim || esc(limitText(state.limits))}</span></div>
        <div class="lzak-copyrow" dir="ltr"><code>${esc(CHAT)}</code><button type="button" class="lzak-btn sm" data-copy="${esc(CHAT)}">📋 ${esc(L('Copy'))}</button></div>
        <div class="lzak-models" dir="ltr">${PG_MODELS.map(m => `<span class="lzak-mchip"><i>${m.ic}</i><code>${esc(m.id)}</code><small>${esc(L(m.kind === 'image' ? 'Images' : m.id === 'Lokizen Code' ? 'Code' : 'Chat'))}</small></span>`).join('')}</div>
        <div class="lzak-meta">${esc(L('Same key and same URL for everything. Just change "model".'))}</div>
      </div>
      <div class="lzak-base" dir="ltr"><span>${esc(L('Base URL (for SDKs)'))}:</span> <code>${esc(BASE)}</code><button type="button" class="lzak-btn sm ghost" data-copy="${esc(BASE)}">📋 ${esc(L('Copy'))}</button></div>
      <details class="lzak-what"><summary>💡 ${esc(L('What is an endpoint?'))}</summary><p>${esc(L('It\'s the full web address testers and your code send messages to. Your key proves it\'s you, and Lokizenith answers back.'))}</p><p dir="ltr">${esc(L('Classic image URL (still works)'))}: <code>${esc(IMAGES)}</code></p></details>
    </div>

    ${signedOut ? `<div class="lzak-card lzak-empty">🔒 ${esc(L('Sign in to create API keys.'))}</div>` : `
    <div class="lzak-card">
      <div class="lzak-label">✨ ${esc(L('Create a new key'))}</div>
      <div class="lzak-sub">${esc(L('Every key works for chat, code and images.'))}</div>
      <form class="lzak-create" id="lzakCreate">
        <input type="text" id="lzakName" maxlength="48" placeholder="${esc(L('Key name, e.g. My website'))}" dir="auto" autocomplete="off">
        <button type="submit" class="lzak-btn primary" ${state.keys.length >= state.max ? 'disabled' : ''}>＋ ${esc(L('Create key'))}</button>
      </form>
    </div>

    <div class="lzak-card">
      <div class="lzak-label">${esc(L('Your keys'))} <span class="lzak-count">${state.keys.length} ${esc(L('of'))} ${state.max}</span></div>
      ${!state.loaded ? `<div class="lzak-empty">${esc(L('Loading…'))}</div>` :
        state.keys.length ? `<div class="lzak-list">${state.keys.map(k => {
          const raw = revealed[k.id];
          const usage = Number(k.uses || 0).toLocaleString() + ' ' + L('requests') + ' · ' + Number(k.images || 0).toLocaleString() + ' ' + L('images');
          return `
          <div class="lzak-key" data-id="${esc(k.id)}">
            <div class="lzak-key-main">
              <div class="lzak-key-top"><b dir="auto">${esc(k.name)}</b>${scopeBadge(k.scope)}</div>
              <code dir="ltr" class="${raw ? 'lzak-raw' : ''}">${esc(raw || k.masked)}</code>
              ${k.revealable === false ? `<small class="lzak-norev">ℹ️ ${esc(L('Created before reveal was available — create a new one.'))}</small>` : ''}
              <small>${esc(L('Created'))} ${esc(fmtDate(k.createdAt))} · ${k.lastUsedAt ? esc(L('Last used')) + ' ' + esc(fmtDate(k.lastUsedAt)) : esc(L('Never used'))} · ${esc(usage)}${k.unlimited ? ' · ' + esc(unlimitedLabel(k.unlimitedReason)) : ''}</small>
            </div>
            <div class="lzak-key-act">
              <button type="button" class="lzak-btn sm ghost" data-show="${esc(k.id)}" ${k.revealable === false ? 'disabled' : ''} title="${esc(k.revealable === false ? L('Created before reveal was available — create a new one.') : (raw ? L('Hide') : L('Show')))}">${raw ? '🙈' : '👁'} <span>${esc(raw ? L('Hide') : L('Show'))}</span></button>
              <button type="button" class="lzak-btn sm" data-copykeyid="${esc(k.id)}" ${k.revealable === false ? 'disabled' : ''} title="${esc(L('Copy key'))}">📋 <span>${esc(L('Copy'))}</span></button>
              <button type="button" class="lzak-btn sm ghost" data-try="${esc(k.id)}" ${k.revealable === false ? 'disabled' : ''} title="PLAYGROUND">🧪 <span>${esc(L('Try'))}</span></button>
              <button type="button" class="lzak-btn sm ghost" data-rename="${esc(k.id)}" title="${esc(L('Rename'))}">✏️ <span>${esc(L('Rename'))}</span></button>
              <button type="button" class="lzak-btn sm danger" data-del="${esc(k.id)}" title="${esc(L('Delete'))}">🗑 <span>${esc(L('Delete'))}</span></button>
            </div>
          </div>`; }).join('')}</div>` : `<div class="lzak-empty">${esc(L('No keys yet — create your first one above.'))}</div>`}
      <p class="lzak-note">🔐 ${esc(L('Keep your keys secret — anyone with a key can use it.'))}</p>
    </div>`}

    <div class="lzak-card">
      <div class="lzak-label">⚡ ${esc(L('Ready-to-run example'))}</div>
      <div class="lzak-tabs lzak-mtabs" dir="ltr">${[['chat','💬 Ultron 4.1'],['image','🎨 Rewind 1.5']].map(([id, n]) => `<button type="button" data-exm="${id}" class="${exModel === id ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="lzak-tabs" dir="ltr">${[['curl','curl'],['python','Python'],['js','JavaScript']].map(([id, n]) => `<button type="button" data-ex="${id}" class="${exTab === id ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="lzak-code" dir="ltr"><pre>${esc(ex[exTab])}</pre><button type="button" class="lzak-btn sm" data-copyex>📋 ${esc(L('Copy'))}</button></div>
      <a class="lzak-docs" href="/developers" target="_blank" rel="noopener">📘 ${esc(L('Full docs'))} →</a>
    </div>`}
  </div>`;
  bind();
  if (subTab === 'playground') { renderPgLog(); bindPlayground(); }
}

function renderPlayground(signedOut){
  const m = pgModel();
  const keyOpts = state.keys.filter(k => k.revealable !== false);
  return `
    <div class="lzak-card lzpg" id="lzpg">
      <div class="lzpg-head">
        <div class="lzpg-title"><span class="lzpg-orb"></span><b>PLAYGROUND</b><small>${esc(L('Talk to your API live, same endpoint as your code'))}</small></div>
        <button type="button" class="lzak-btn sm ghost" data-pgclear ${pg.msgs.length ? '' : 'disabled'}>🧹 ${esc(L('Clear'))}</button>
      </div>
      <div class="lzpg-ctrl">
        <label class="lzpg-field"><span>${esc(L('Key'))}</span>
          <select id="lzpgKey" dir="ltr">
            ${keyOpts.map(k => `<option value="${esc(k.id)}" ${pg.keyId === k.id ? 'selected' : ''}>🔑 ${esc(k.name)} · ${esc(k.masked || '')}</option>`).join('')}
            <option value="__paste" ${pg.keyId === '__paste' || !keyOpts.length ? 'selected' : ''}>✍️ ${esc(L('Paste a key…'))}</option>
          </select>
        </label>
        <input type="password" id="lzpgPaste" class="lzpg-paste" placeholder="${esc(L('Paste a key (lzk_…)'))}" value="${esc(pg.pasted)}" dir="ltr" autocomplete="off" ${pg.keyId === '__paste' || !keyOpts.length ? '' : 'hidden'}>
        <div class="lzpg-models" role="radiogroup" dir="ltr">${PG_MODELS.map(x => `<button type="button" role="radio" aria-checked="${pg.model === x.id}" class="${pg.model === x.id ? 'on' : ''}" data-pgm="${esc(x.id)}"><i>${x.ic}</i>${esc(x.label)}</button>`).join('')}</div>
        <div class="lzpg-opts">
          ${m.kind === 'image'
            ? `<label class="lzpg-field sm"><span>${esc(L('Size'))}</span><select id="lzpgSize" dir="ltr">${['1024x1024','1344x768','768x1344'].map(s => `<option ${pg.size === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>`
            : ''}
          <label class="lzpg-switch"><input type="checkbox" id="lzpgStream" ${pg.stream ? 'checked' : ''}><i></i><span>${esc(L('Stream'))}</span></label>
        </div>
      </div>
      <div class="lzpg-ep" dir="ltr"><b>POST</b> <code>/api/v1/chat/completions</code> <span>model: <code>${esc(m.id)}</code></span></div>
      <div class="lzpg-log" id="lzpgLog" aria-live="polite"></div>
      ${signedOut && !pg.pasted ? `<div class="lzak-empty">🔒 ${esc(L('Sign in to create API keys.'))}</div>` : ''}
      <form class="lzpg-comp" id="lzpgForm">
        <textarea id="lzpgMsg" rows="1" dir="auto" placeholder="${esc(m.kind === 'image' ? L('Describe an image…') : L('Say hi to Stark…'))}">${esc(pg.draft)}</textarea>
        <button type="submit" class="lzak-btn primary lzpg-send" title="${esc(L('Send'))}">${pg.busy ? '■' : (m.kind === 'image' ? '🎨' : '➤')}</button>
      </form>
      <details class="lzpg-raw"><summary>{ } ${esc(L('Raw request'))}</summary><pre dir="ltr" id="lzpgRaw">${esc(rawReq())}</pre></details>
    </div>`;
}
function rawReq(){
  const r = pg.lastReq;
  if (!r) return `curl ${CHAT} \\\n  -H "Authorization: Bearer lzk_YOUR_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${pg.model}","messages":[{"role":"user","content":"…"}]}'`;
  return `curl ${CHAT} \\\n  -H "Authorization: Bearer ${maskKey(r.key)}" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(r.body).replace(/'/g, "'\\''")}'`;
}
function fmtMs(ms){ return ms == null ? '' : ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s'; }
function bubbleHtml(x){
  if (x.role === 'user') return `<div class="lzpg-msg u" data-mid="${x.id}"><div class="lzpg-av">🙂</div><div class="lzpg-b"><div class="lzpg-who">${esc(L('You'))} <span class="lzpg-mm">${esc(x.model)}</span></div><div class="lzpg-t" dir="auto">${esc(x.text)}</div></div></div>`;
  const imgs = (x.images || []).map((src, i) => `<figure class="lzpg-img"><img alt="" src="${esc(src)}" loading="lazy"><a class="lzak-btn sm" download="rewind-1.5-${i + 1}.jpg" href="${esc(src)}">⤓</a></figure>`).join('');
  const chips = [];
  if (x.status) chips.push(`<span class="c ${x.status >= 400 ? 'bad' : 'ok'}">${x.status}</span>`);
  if (x.ttft != null) chips.push(`<span class="c">⚡ ${esc(L('first token'))} ${fmtMs(x.ttft)}</span>`);
  if (x.total != null) chips.push(`<span class="c">⏱ ${fmtMs(x.total)}</span>`);
  if (x.tokens) chips.push(`<span class="c">≈ ${x.tokens} tok</span>`);
  if (x.tps) chips.push(`<span class="c">${x.tps} tok/s</span>`);
  const body = x.err ? `<div class="lzpg-t err" dir="auto">⚠️ ${esc(x.err)}</div>`
    : x.pending && !x.text && !imgs ? `<div class="lzpg-typing ${x.kind === 'image' ? 'paint' : ''}"><i></i><i></i><i></i><span>${esc(x.kind === 'image' ? L('Rewind 1.5 is painting…') : L('Waiting for Stark…'))} <b class="lzpg-clock" data-t0="${x.t0}"></b></span></div>`
    : `<div class="lzpg-t md" dir="auto">${mdHtml(x.text || '')}</div>${imgs ? `<div class="lzpg-imgs">${imgs}</div>` : ''}`;
  return `<div class="lzpg-msg a ${x.pending ? 'pending' : ''}" data-mid="${x.id}"><div class="lzpg-av ai">✦</div><div class="lzpg-b"><div class="lzpg-who">${esc(x.model)}${x.text && !x.pending ? ` <button type="button" class="lzpg-cp" data-pgcopy="${x.id}" title="${esc(L('Copy'))}">📋</button>` : ''}</div>${body}${chips.length ? `<div class="lzpg-chips" dir="ltr">${chips.join('')}</div>` : ''}</div></div>`;
}
function mdHtml(t){
  const text = String(t || '').replace(/!\[[^\]]*\]\((?:https?:|data:)[^)]+\)\s*/g, '');
  try { if (A() && A().mdToHtml) return A().mdToHtml(text); } catch(_){}
  return esc(text).replace(/\n/g, '<br>');
}
function renderPgLog(){
  const log = sec && sec.querySelector('#lzpgLog'); if (!log) return;
  if (!pg.msgs.length){
    log.innerHTML = `<div class="lzpg-empty"><div class="lzpg-empty-orb"></div><b>${esc(L('Send a message to test your key'))}</b><span>${esc(L('Your message and the AI\'s reply appear here and stay here.'))}</span>
      <div class="lzpg-sugg">${(pgModel().kind === 'image'
        ? [L('a red fox in a snowy forest at sunrise'), L('neon city at night, cinematic')]
        : [L('Hi Stark! Who are you, in one sentence?'), L('Write a haiku about APIs')]).map(s => `<button type="button" data-pgsugg="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>`;
    log.querySelectorAll('[data-pgsugg]').forEach(b => b.onclick = () => { const ta = sec.querySelector('#lzpgMsg'); if (ta){ ta.value = b.dataset.pgsugg; pg.draft = ta.value; ta.focus(); } });
    return;
  }
  log.innerHTML = pg.msgs.map(bubbleHtml).join('');
  log.querySelectorAll('[data-pgcopy]').forEach(b => b.onclick = () => { const x = pg.msgs.find(m => m.id === b.dataset.pgcopy); if (x) copy(x.text, b); });
  log.querySelectorAll('.lzpg-img img').forEach(img => img.onclick = () => { try { A().lightbox ? A().lightbox(img.src) : window.open(img.src, '_blank'); } catch(_){} });
  log.scrollTop = log.scrollHeight;
}
function updateBubble(x){
  const log = sec && sec.querySelector('#lzpgLog'); if (!log) return;
  const node = log.querySelector(`[data-mid="${x.id}"]`);
  if (!node) { renderPgLog(); return; }
  const tmp = document.createElement('div'); tmp.innerHTML = bubbleHtml(x);
  node.replaceWith(tmp.firstElementChild);
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 140;
  if (near || !x.pending) log.scrollTop = log.scrollHeight;
  const cp = log.querySelector(`[data-pgcopy="${x.id}"]`); if (cp) cp.onclick = () => copy(x.text, cp);
}
setInterval(() => {
  if (!sec || !sec.isConnected) return;
  sec.querySelectorAll('.lzpg-clock').forEach(c => { c.textContent = ((performance.now() - Number(c.dataset.t0)) / 1000).toFixed(1) + 's'; });
}, 100);

async function pgKey(){
  if (pg.keyId === '__paste' || !pg.keyId) return (pg.pasted || '').trim();
  try { return await revealKey(pg.keyId); } catch(e){ throw new Error(e.message || 'Could not read this key'); }
}
function refreshUsageQuietly(){
  call('GET', '/api/account/api-keys').then(j => { state.keys = j.keys || state.keys; if (subTab !== 'playground') render(); }).catch(() => {});
}
async function pgSend(text){
  const m = pgModel();
  let key = '';
  try { key = await pgKey(); } catch(e){ toast(e.message, 'err'); return; }
  if (!key){ toast(L('Paste a key (lzk_…)'), 'err'); return; }
  lastKey = key;
  const um = { id: 'u' + Date.now(), role: 'user', text, model: m.id };
  const am = { id: 'a' + Date.now(), role: 'assistant', model: m.id, kind: m.kind, text: '', images: [], pending: true, t0: performance.now() };
  pg.msgs.push(um, am);
  const history = m.kind === 'chat'
    ? pg.msgs.filter(x => x !== am && !x.err && x.kind !== 'image' && (x.role === 'user' ? PG_MODELS.find(p => p.id === x.model)?.kind === 'chat' : true) && x.text).slice(-12).map(x => ({ role: x.role === 'user' ? 'user' : 'assistant', content: x.text }))
    : [{ role: 'user', content: text }];
  const body = m.kind === 'image'
    ? { model: m.id, messages: [{ role: 'user', content: text }], size: pg.size, response_format: 'b64_json', stream: false }
    : { model: m.id, stream: !!pg.stream, max_tokens: 1200, messages: history };
  pg.lastReq = { key, body };
  pg.busy = true; pg.draft = '';
  renderPgLog(); syncComposer();
  const raw = sec && sec.querySelector('#lzpgRaw'); if (raw) raw.textContent = rawReq();
  const ctl = new AbortController(); pg.ctl = ctl;
  const t0 = am.t0;
  try {
    const r = await fetch(LOCAL_CHAT, { method: 'POST', signal: ctl.signal, headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    am.status = r.status;
    const ct = r.headers.get('content-type') || '';
    if (!r.ok){
      let j = {}; try { j = await r.json(); } catch(_){}
      am.err = (j.error && j.error.message) || r.statusText || ('HTTP ' + r.status);
    } else if (ct.includes('text/event-stream') && r.body){
      const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = ''; let last = 0;
      for (;;){
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0){
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 2);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim(); if (data === '[DONE]') continue;
          try {
            const j = JSON.parse(data);
            if (j.error) { am.err = j.error.message || 'Error'; continue; }
            const d = j.choices && j.choices[0] && j.choices[0].delta;
            if (d && d.content){ if (am.ttft == null) am.ttft = performance.now() - t0; am.text += d.content; }
            if (d && Array.isArray(d.images)) am.images = d.images.map(im => im.url || ('data:' + (im.mime || 'image/jpeg') + ';base64,' + im.b64_json));
          } catch(_){}
        }
        const now = performance.now(); if (now - last > 50){ last = now; updateBubble(am); }
      }
    } else {
      const j = await r.json();
      am.ttft = null;
      const msg = j.choices && j.choices[0] && j.choices[0].message;
      am.text = (msg && msg.content) || '';
      const ims = (msg && msg.images) || j.images || [];
      am.images = ims.map(im => im.url || ('data:' + (im.mime || 'image/jpeg') + ';base64,' + im.b64_json));
      if (j.usage && j.usage.completion_tokens) am.tokens = j.usage.completion_tokens;
    }
  } catch(e){
    if (!(e && e.name === 'AbortError')) am.err = String((e && e.message) || e);
    else if (!am.text) am.err = L('Stopped');
  }
  am.total = performance.now() - t0;
  if (!am.tokens && am.text && am.kind !== 'image') am.tokens = Math.max(1, Math.round(am.text.length / 4));
  if (am.tokens && am.kind !== 'image' && am.total > 0) am.tps = Math.round(am.tokens / (am.total / 1000));
  if (am.kind === 'image' && !am.images.length && !am.err) am.err = L('No image came back. Try again.');
  am.pending = false; pg.busy = false; pg.ctl = null;
  updateBubble(am); syncComposer();
  refreshUsageQuietly();
}
function syncComposer(){
  const b = sec && sec.querySelector('.lzpg-send'); if (b) b.textContent = pg.busy ? '■' : (pgModel().kind === 'image' ? '🎨' : '➤');
  const c = sec && sec.querySelector('[data-pgclear]'); if (c) c.disabled = !pg.msgs.length;
  const ta = sec && sec.querySelector('#lzpgMsg'); if (ta && !pg.busy && !pg.draft) { ta.value = ''; ta.style.height = ''; }
}
function bindPlayground(){
  const ks = sec.querySelector('#lzpgKey');
  const keyOpts = state.keys.filter(k => k.revealable !== false);
  if (!pg.keyId) pg.keyId = keyOpts[0] ? keyOpts[0].id : '__paste';
  if (ks) ks.onchange = () => { pg.keyId = ks.value; const p = sec.querySelector('#lzpgPaste'); if (p) p.hidden = pg.keyId !== '__paste'; };
  const ps = sec.querySelector('#lzpgPaste'); if (ps) ps.oninput = () => { pg.pasted = ps.value; };
  sec.querySelectorAll('[data-pgm]').forEach(b => b.onclick = () => { pg.model = b.dataset.pgm; const ta = sec.querySelector('#lzpgMsg'); if (ta) pg.draft = ta.value; render(); });
  const st = sec.querySelector('#lzpgStream'); if (st) st.onchange = () => { pg.stream = st.checked; };
  const sz = sec.querySelector('#lzpgSize'); if (sz) sz.onchange = () => { pg.size = sz.value; };
  const cl = sec.querySelector('[data-pgclear]'); if (cl) cl.onclick = () => { if (pg.ctl) pg.ctl.abort(); pg.msgs = []; pg.lastReq = null; renderPgLog(); syncComposer(); };
  const ta = sec.querySelector('#lzpgMsg');
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; };
  if (ta){ ta.oninput = () => { pg.draft = ta.value; grow(); }; ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); sec.querySelector('#lzpgForm').requestSubmit(); } }; grow(); }
  const f = sec.querySelector('#lzpgForm');
  if (f) f.onsubmit = e => {
    e.preventDefault();
    if (pg.busy){ if (pg.ctl) pg.ctl.abort(); return; }
    const text = (ta && ta.value.trim()) || '';
    if (!text) return;
    if (ta) { ta.value = ''; grow(); }
    pgSend(text);
  };
}

function showKeyModal(key, scope){
  const he = isHe();
  const m = document.createElement('div');
  m.className = 'lzak-modal';
  m.innerHTML = `<div class="lzak-modal-box" data-noi18n dir="${he ? 'rtl' : 'ltr'}">
    <div class="lzak-modal-ic">🎉</div>
    <h3>${esc(L('Your new API key'))}</h3>
    <div style="margin:2px 0 8px">${scopeBadge(scope)}</div>
    <p class="lzak-modal-ok">${esc(state.revealAvailable ? L('You can show and copy it again anytime with 👁 Show.') : L('Copy it now — for your safety we only show it once.'))}</p>
    <div class="lzak-copyrow big" dir="ltr"><code>${esc(key)}</code></div>
    <div class="lzak-modal-act">
      <button type="button" class="lzak-btn primary" data-copykey>📋 ${esc(L('Copy key'))}</button>
      <button type="button" class="lzak-btn ghost" data-done>${esc(L('Done'))}</button>
    </div>
    <div class="lzak-label" style="margin-top:14px">⚡ ${esc(L('Your endpoint'))} · ${esc(L('Chat + Images'))}</div>
    <div class="lzak-copyrow" dir="ltr"><code>${esc(CHAT)}</code><button type="button" class="lzak-btn sm" data-copyurl="${esc(CHAT)}">📋</button></div>
    <div class="lzak-base" dir="ltr"><span>${esc(L('Model'))}:</span> <code>${MODEL} · Lokizen Code · ${IMG_MODEL}</code></div>
    <div class="lzak-base" dir="ltr"><span>${esc(L('Base URL (for SDKs)'))}:</span> <code>${esc(BASE)}</code><button type="button" class="lzak-btn sm ghost" data-copyurl="${esc(BASE)}">📋</button></div>
  </div>`;
  document.body.appendChild(m);
  const close = () => { m.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  m.addEventListener('click', e => { if (e.target === m) close(); });
  m.querySelector('[data-copykey]').onclick = e => copy(key, e.currentTarget);
  m.querySelectorAll('[data-copyurl]').forEach(b => b.onclick = e => copy(b.dataset.copyurl, e.currentTarget));
  m.querySelector('[data-done]').onclick = close;
}

function bind(){
  sec.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => copy(b.dataset.copy, b));
  const cx = sec.querySelector('[data-copyex]');
  if (cx) cx.onclick = () => copy(examples(lastKey, exModel)[exTab], cx);
  sec.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => { exTab = b.dataset.ex; render(); });
  sec.querySelectorAll('[data-exm]').forEach(b => b.onclick = () => { exModel = b.dataset.exm; render(); });
  const cf = sec.querySelector('#lzakCreate');
  if (cf) cf.onsubmit = async e => {
    e.preventDefault();
    const btn = cf.querySelector('button'); btn.disabled = true;
    try {
      const scope = createScope;
      const j = await call('POST', '/api/account/api-keys', { name: sec.querySelector('#lzakName').value, scope });
      lastKey = j.key;
      if (j.created && j.created.id && j.created.revealable) revealed[j.created.id] = j.key;
      state.keys = j.keys || state.keys;
      if (j.created && j.created.id) pg.keyId = j.created.id;
      render();
      showKeyModal(j.key, scope);
    } catch(err) { toast(err.message, 'err'); btn.disabled = false; }
  };
  sec.querySelectorAll('[data-show]').forEach(b => b.onclick = async () => {
    const id = b.dataset.show;
    if (revealed[id]) { delete revealed[id]; render(); return; }
    b.disabled = true;
    try { await revealKey(id); render(); }
    catch(err) { toast(err.message, 'err'); b.disabled = false; }
  });
  sec.querySelectorAll('[data-copykeyid]').forEach(b => b.onclick = async () => {
    try { const raw = await revealKey(b.dataset.copykeyid); await copy(raw, b); }
    catch(err) { toast(err.message, 'err'); }
  });
  sec.querySelectorAll('[data-rename]').forEach(b => b.onclick = async () => {
    const k = state.keys.find(x => x.id === b.dataset.rename); if (!k) return;
    const name = prompt(L('New name'), k.name);
    if (name == null || !name.trim()) return;
    try { const j = await call('PATCH', '/api/account/api-keys/' + encodeURIComponent(k.id), { name }); state.keys = j.keys; render(); }
    catch(err) { toast(err.message, 'err'); }
  });
  sec.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm(L('Delete this key? Apps using it will stop working.'))) return;
    try { const j = await call('DELETE', '/api/account/api-keys/' + encodeURIComponent(b.dataset.del), null); delete revealed[b.dataset.del]; state.keys = j.keys; render(); }
    catch(err) { toast(err.message, 'err'); }
  });
  sec.querySelectorAll('[data-sub]').forEach(b => b.onclick = () => { subTab = b.dataset.sub; render(); });
  sec.querySelectorAll('[data-try]').forEach(b => b.onclick = () => { pg.keyId = b.dataset.try; subTab = 'playground'; render(); });
}

function register(){
  const app = A();
  if (!app || !app.registerSettings) { setTimeout(register, 50); return; }
  if (app.__lzApiKeysRegistered) return;
  app.__lzApiKeysRegistered = true;
  app.registerSettings({
    id: 'apikeys',
    title: 'API Keys',
    icon: '🔑',
    sub: 'One key for chat + images · Playground',
    render(s){ sec = s; render(); load(); }
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', register); else register();
window.LZApiKeys = { reload: load };
})();
