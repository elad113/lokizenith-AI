/* Lokizenith Redesign 4.1 (RD41) — new shell: Lokichats brand, More/Space/Images nav, model+thinking picker, Ultron 4.1 */
(function(){
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const html = document.documentElement;
if (!html.classList.contains('rd41') && LS.get('lz.rd41.theme', 'dark') !== 'classic') html.classList.add('rd41');

const ICON = {
  more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/></svg>',
  space: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.5h6.5A2.5 2.5 0 0 1 21 10v7.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/></svg>',
  images: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-8 9"/></svg>',
  lokibot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="12" rx="6"/><path d="M12 8V4M9 4h6"/><circle cx="9" cy="13.5" r=".6" fill="currentColor"/><circle cx="15" cy="13.5" r=".6" fill="currentColor"/><path d="M9.5 16.5c1.6 1.2 3.4 1.2 5 0"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/><path d="M12 15v2"/></svg>'
};

/* ---------------- model / thinking / length state ---------------- */
const PI = (d) => '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>';
const PIC = {
  fera: PI('<path d="M12 3.5 19.5 12 12 20.5 4.5 12z"/>'),
  stark: PI('<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>'),
  ultron: PI('<path d="m12 3 2 5.5L19.5 10 14 12l-2 5.5L10 12 4.5 10 10 8.5z"/><path d="M18 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>'),
  vision: PI('<path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'),
  auto: PI('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.5l3 2"/>'),
  turbo: PI('<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>'),
  medium: PI('<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8.5"/>'),
  high: PI('<path d="M4 18 9 11l4 4 7-9"/><path d="M15 6h5v5"/>'),
  xhigh: PI('<path d="M12 3.5 14.6 9l5.9.6-4.4 4 1.3 5.9L12 16.5l-5.4 3 1.3-5.9-4.4-4L9.4 9z"/>'),
  ultra: PI('<path d="M4 18h16"/><path d="M4.5 16 3.5 7l5 4 3.5-6 3.5 6 5-4-1 9z"/>'),
  think: PI('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>'),
  len: PI('<path d="M4 6h16M4 10h16M4 14h11M4 18h7"/>'),
  short: PI('<path d="M4 9h16M4 15h9"/>'),
  lmed: PI('<path d="M4 7h16M4 12h16M4 17h10"/>'),
  detailed: PI('<path d="M4 5h16M4 9.5h16M4 14h16M4 18.5h12"/>'),
  long: PI('<path d="M6 3.5h9l3.5 3.5v13.5H6z"/><path d="M14.5 3.5V7H18.5M9 11h6M9 14.5h6M9 18h4"/>'),
  back: PI('<path d="m14.5 6-6 6 6 6"/>'),
  arrow: PI('<path d="m9.5 6 6 6-6 6"/>'),
  check: PI('<path d="m5 12.5 4.5 4.5L19 7.5"/>')
};
const MODELS = [
  { id: 'fera', name: 'Lokizenith 3.5 Fera', icon: PIC.fera, blurb: 'Fast everyday model. Chats, sees images and reads files.' },
  { id: 'ultron', name: 'Ultron 4.1', icon: PIC.ultron, blurb: 'Default. Next-gen: long-term private memory, live web grounding, interactive charts, connected plugins.', tag: 'Default' },
  { id: 'stark', name: 'Lokizen 4.0 Stark', icon: PIC.stark, blurb: 'Flagship. Images, web search, PowerPoint and files. No hourly limit.' },
  { id: 'vision', name: 'Vision 4.2', icon: PIC.vision, blurb: 'Coming soon. Coding-first, code self-check, LSL/OpenSim, exams, docs and Smart UI drawings.', tag: 'Coming soon' }
];
const INTEL = [
  { id: 'auto', name: 'Auto', icon: PIC.auto, blurb: 'Picks the right intelligence for each message' },
  { id: 'low', name: 'Low', icon: PIC.turbo, blurb: 'Instant, direct answers (0.4–5s)' },
  { id: 'medium', name: 'Medium', icon: PIC.medium, blurb: 'Everyday reasoning' },
  { id: 'high', name: 'High', icon: PIC.high, blurb: 'Deeper reasoning for harder questions' },
  { id: 'extra-high', name: 'Extra High', icon: PIC.xhigh, blurb: 'Drafts, self-reviews and refines' },
  { id: 'ultra', name: 'Ultra', icon: PIC.ultra, blurb: 'Maximum intelligence plus a self-check (Ultimate)' }
];
const SPEED = [
  { id: 'auto', name: 'Auto', icon: PIC.auto, blurb: 'Fast for simple, deeper for hard' },
  { id: 'normal', name: 'Normal', icon: PIC.medium, blurb: 'Full depth, no rush' },
  { id: 'fast', name: 'Fast', icon: PIC.high, blurb: 'Quicker answers, capped depth' },
  { id: 'turbo', name: 'Turbo', icon: PIC.turbo, blurb: 'Fastest lane: 0.4–5 seconds' }
];
const INTEL_LEVEL = { low:0, medium:1, high:2, 'extra-high':3, ultra:4 };
const LENGTH = [
  { id: 'auto', name: 'Auto', icon: PIC.auto, blurb: 'Matches the length to the question' },
  { id: 'short', name: 'Short', icon: PIC.short, blurb: 'A few sentences' },
  { id: 'medium', name: 'Medium', icon: PIC.lmed, blurb: 'Key points, a bit detailed' },
  { id: 'detailed', name: 'Detailed', icon: PIC.detailed, blurb: 'Thorough, with examples' },
  { id: 'long', name: 'Long', icon: PIC.long, blurb: 'Full guide with sections' }
];
const user = () => { try { return (window.LZAuth && LZAuth.getUser && LZAuth.getUser()) || null; } catch { return null; } };
/* Admin from every flag: isAdmin / isRootAdmin / ownerGoogleAdmin /
   devAdmin / full / partial / non-empty permissions list. */
const isAdminUser = (u) => !!u && (u.isAdmin === true || u.isRootAdmin === true || u.ownerGoogleAdmin === true || u.devAdmin === true || u.adminAccessLevel === 'full' || u.adminAccessLevel === 'partial' || (Array.isArray(u.adminPermissions) && u.adminPermissions.length > 0) || (Array.isArray(u.permissions) && u.permissions.length > 0));
const isAdmin = () => { const u = user(); if (isAdminUser(u)) return true; try { if (window.LZAuth && LZAuth.isAdmin && LZAuth.isAdmin()) return true; } catch {} const b = $('#adminPanelBtn'); return !!(b && !b.hidden && u); };
/* A shown name never looks like a token (guest<hex> / LokiUser<hex> / blob). */
const isTokenLikeName = (name) => { const n = String(name || '').trim(); return !n || /^guest[_-]?[0-9a-f]{4,}$/i.test(n) || /^loki[_-]?user[_-]?[0-9a-z]{4,}$/i.test(n) || /^(user|account|anon|anonymous)[_-]?[0-9a-f]{6,}$/i.test(n) || /^[0-9a-f]{16,}$/i.test(n) || (/^[A-Za-z0-9+/=_-]{32,}$/.test(n) && /[0-9]/.test(n) && /[A-Za-z]/.test(n)); };
const safeName = (u) => {
  if (!u) return 'Guest';
  try { if (window.LZAuth && LZAuth.safeDisplayName) return LZAuth.safeDisplayName(u); } catch {}
  const disp = String(u.displayName || '').trim(); if (disp && !isTokenLikeName(disp)) return disp;
  const uname = String(u.username || '').trim(); if (uname && !isTokenLikeName(uname)) return uname;
  const email = String(u.googleEmail || u.email || '').trim();
  if (email.includes('@')){ const local = email.split('@')[0].replace(/[._-]+/g, ' ').trim(); if (local && !isTokenLikeName(local.replace(/\s/g, ''))) return local.replace(/\b\w/g, c => c.toUpperCase()); }
  return /^guest/i.test(uname) || /^guest/i.test(disp) ? 'Guest' : 'Loki user';
};
let ultronOpen = true; // Ultron is open to everyone by default; admin Models toggle can lock it globally (server-persisted)
const ultronAllowed = () => isAdmin() || ultronOpen;
const visionAllowed = () => isAdmin(); // Vision 4.2: Coming soon, admin-only preview
// Ultron 4.1 is the DEFAULT model. Only an explicit picker choice
// (lz.rd41.modelChoice) overrides it; if the admin locks Ultron, everyone
// falls back to Stark/Fera until it is opened again.
let serverDefaultModel = 'ultron';
const curModel = () => {
  const choice = LS.get('lz.rd41.modelChoice', '');
  if (choice === 'vision') return visionAllowed() ? 'vision' : 'ultron';
  if (choice === 'ultron') return ultronAllowed() ? 'ultron' : 'stark';
  if (choice === 'stark' || choice === 'fera') return choice;
  if (serverDefaultModel === 'ultron' && ultronAllowed()) return 'ultron';
  if (serverDefaultModel === 'fera') return 'fera';
  const m = LS.get('lz.model', 'stark'); return m === 'fera' ? 'fera' : 'stark';
};
const curIntel = () => { const v = LS.get('lz.rd41.intelligence', ''); if (INTEL.some(x=>x.id===v)) return v; const old = LS.get('lz.rd41.think','auto'); return ({auto:'auto','0':'low','1':'medium','2':'high','3':'extra-high','4':'ultra'})[old] || 'auto'; };
const curSpeed = () => { const v = LS.get('lz.rd41.speed','auto'); return SPEED.some(x=>x.id===v) ? v : 'auto'; };
const curThink = () => curIntel() === 'auto' ? 'auto' : String(INTEL_LEVEL[curIntel()]);
const curLen = () => LS.get('lz.rd41.len', 'auto');
const nameOf = (list, id) => (list.find(x => x.id === id) || list[0]).name;

function clickExisting(menuSel, matcher){
  const opts = $$(menuSel + ' .m-opt');
  const o = opts.find(matcher);
  if (o) { o.click(); return true; }
  return false;
}
function pickModel(id){
  LS.set('lz.rd41.modelChoice', id);
  if (id === 'vision'){
    if (!visionAllowed()) return;
    LS.set('lz.rd41.ultron', '0');
    document.body.classList.remove('rd-ultron');
    clickExisting('#modelMenu', o => o.classList.contains('stark'));
  } else if (id === 'ultron'){
    if (!ultronAllowed()) return;
    LS.set('lz.rd41.ultron', '1');
    clickExisting('#modelMenu', o => o.classList.contains('stark'));
    document.body.classList.add('rd-ultron');
  } else {
    LS.set('lz.rd41.ultron', '0');
    document.body.classList.remove('rd-ultron');
    clickExisting('#modelMenu', o => o.classList.contains(id));
  }
  paintBtn();
}
function thinkLocked(id){
  if (id !== '4') return false;
  const opts = $$('#thinkMenu .think-opt');
  return !!(opts[4] && opts[4].classList.contains('locked-opt'));
}
function pickIntel(id){
  if (id === 'ultra' && thinkLocked('4')) { $$('#thinkMenu .think-opt')[4]?.click(); return; }
  LS.set('lz.rd41.intelligence', id); LS.set('lz.vision.intelligence', id === 'auto' ? 'medium' : id);
  LS.set('lz.rd41.think', id === 'auto' ? 'auto' : String(INTEL_LEVEL[id]));
  const lvl = id === 'auto' ? 1 : INTEL_LEVEL[id];
  const opts = $$('#thinkMenu .think-opt');
  if (opts[lvl]) opts[lvl].click();
  paintBtn();
}
function pickSpeed(id){
  LS.set('lz.rd41.speed', id); LS.set('lz.vision.speed', id === 'auto' ? 'fast' : id);
  paintBtn();
}
function pickThink(id){ pickIntel(id === 'auto' ? 'auto' : INTEL[+id+1].id); }
function pickLen(id){
  LS.set('lz.rd41.len', id);
  const target = id === 'auto' ? 'medium' : id;
  const opts = $$('#lengthMenu .m-opt');
  const idx = ['short','medium','detailed','long'].indexOf(target);
  if (opts[idx]) opts[idx].click();
  paintBtn();
}

/* Auto thinking / auto length: chosen per message from the prompt itself */
function autoLevel(text){
  const t = String(text || ''); const n = t.length;
  if (/\b(prove|derive|optimi[sz]e|debug|architecture|step[- ]by[- ]step|compare|analy[sz]e|algorithm|refactor|proof)\b/i.test(t) || /\x60\x60\x60/.test(t) || n > 900) return 3;
  if (/\b(why|how|explain|code|script|write|plan|calculate|solve|lsl|function|error)\b/i.test(t) || n > 220) return 2;
  if (n < 40) return 0;
  return 1;
}
function autoLen(text){
  const t = String(text || '');
  if (/\b(in detail|detailed|full guide|comprehensive|everything about|deep dive)\b/i.test(t)) return 'detailed';
  if (/\b(briefly|short|tl;?dr|one line|quick)\b/i.test(t) || t.length < 30) return 'short';
  if (/\b(essay|article|report|long)\b/i.test(t)) return 'long';
  return 'medium';
}
function lastUserText(msgs){
  for (let i = (msgs || []).length - 1; i >= 0; i--){
    const m = msgs[i]; if (!m || m.role !== 'user') continue;
    if (typeof m.content === 'string') return m.content;
    if (Array.isArray(m.content)) return m.content.filter(p => p && p.type === 'text').map(p => p.text).join(' ');
  }
  return '';
}
const _fetch = window.fetch.bind(window);
window.fetch = function(input, init){
  try {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (init && init.body && typeof init.body === 'string' && /\/api\/chat(\/stream)?(\?|$)/.test(url) && (!init.method || /post/i.test(init.method))){
      const body = JSON.parse(init.body);
      const txt = lastUserText(body.messages);
      const lvlAuto = autoLevel(txt);
      const intel = curIntel() === 'auto' ? ['low','medium','high','extra-high'][lvlAuto] : curIntel();
      const speed = curSpeed() === 'auto' ? (lvlAuto === 0 ? 'turbo' : lvlAuto === 1 ? 'fast' : 'normal') : curSpeed();
      body.intelligence = intel; body.speed = speed;
      body.level = INTEL_LEVEL[intel];
      if (speed === 'turbo') body.level = Math.min(body.level, 1);
      if (speed === 'fast') body.level = Math.min(body.level, 2);
      if (curLen() === 'auto' && 'answerLength' in body) body.answerLength = autoLen(txt);
      if (curModel() === 'ultron') body.ultron = true;
      if (curModel() === 'vision') body.vision = true;
      init = Object.assign({}, init, { body: JSON.stringify(body) });
    }
  } catch {}
  return _fetch(input, init);
};

/* ---------------- picker UI ---------------- */
let pop, btn, view = 'main';
function paintBtn(){
  if (!btn) return;
  const m = curModel();
  const intel = nameOf(INTEL, curIntel());
  btn.innerHTML = '<span class="rd-mname">' + esc(nameOf(MODELS, m)) + '</span> <span class="rd-mode">' + esc(intel) + '</span><span class="rd-chev">▾</span>';
  btn.setAttribute('aria-label', 'Model: ' + nameOf(MODELS, m) + ', intelligence ' + intel + ', speed ' + nameOf(SPEED, curSpeed()));
}
function row(o){
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'rd-row' + (o.sel ? ' sel' : '') + (o.locked ? ' locked' : '');
  b.innerHTML = '<span class="rd-row-ic">' + o.icon + '</span><span class="rd-row-txt"><b>' + o.title + '</b>' + (o.sub ? '<small>' + esc(o.sub) + '</small>' : '') + '</span>' + (o.val != null ? '<span class="rd-val">' + esc(o.val) + '</span><span class="rd-arrow">' + PIC.arrow + '</span>' : '<span class="rd-check">' + PIC.check + '</span>');
  if (o.locked) b.setAttribute('aria-disabled', 'true');
  b.onclick = e => { e.stopPropagation(); o.on && o.on(); };
  return b;
}
function renderPop(){
  pop.innerHTML = '';
  const head = (label, back) => { const h = document.createElement('div'); h.className = 'rd-pop-head'; if (back){ const bb = document.createElement('button'); bb.className = 'rd-pop-back'; bb.type = 'button'; bb.innerHTML = PIC.back; bb.setAttribute('aria-label', 'Back'); bb.onclick = e => { e.stopPropagation(); view = 'main'; renderPop(); }; h.appendChild(bb); } h.appendChild(document.createTextNode(label)); return h; };
  const list = document.createElement('div'); list.className = 'rd-pop-list';
  const modelRows = () => MODELS.forEach(md => {
      const locked = (md.id === 'ultron' && !ultronAllowed()) || (md.id === 'vision' && !visionAllowed());
      let tag = '';
      if (md.id === 'ultron') tag = locked ? ' <span class="rd-tag">Locked</span>' : ' <span class="rd-tag new">Default</span>' + (isAdmin() && !ultronOpen ? ' <span class="rd-tag">Admin</span>' : '');
      if (md.id === 'vision') tag = ' <span class="rd-tag new">Coming soon</span>' + (locked ? ' <span class="rd-tag">Locked</span>' : ' <span class="rd-tag">Admin</span>');
      list.appendChild(row({ icon: locked ? ICON.lock : md.icon, title: esc(md.name) + tag, sub: locked ? (md.id === 'vision' ? 'Coming soon — admin preview only' : 'Locked by the admin right now') : md.blurb, sel: curModel() === md.id, locked, on: locked ? null : () => { pickModel(md.id); renderPop(); } }));
    });
  if (view === 'main'){
    pop.appendChild(head('Model', false));
    modelRows();
    const sep = document.createElement('div'); sep.className = 'rd-pop-sep'; list.appendChild(sep);
    list.appendChild(row({ icon: PIC.think, title: 'Intelligence', val: nameOf(INTEL, curIntel()), on: () => { view = 'intel'; renderPop(); } }));
    list.appendChild(row({ icon: PIC.turbo, title: 'Speed', val: nameOf(SPEED, curSpeed()), on: () => { view = 'speed'; renderPop(); } }));
    list.appendChild(row({ icon: PIC.len, title: 'Answer length', val: nameOf(LENGTH, curLen()), on: () => { view = 'len'; renderPop(); } }));
  } else if (view === 'intel'){
    pop.appendChild(head('Intelligence', true));
    INTEL.forEach(t => { const locked = t.id === 'ultra' && thinkLocked('4'); list.appendChild(row({ icon: locked ? ICON.lock : t.icon, title: esc(t.name) + (t.id === 'auto' ? ' <span class="rd-tag">Default</span>' : ''), sub: t.blurb, sel: curIntel() === t.id, locked: false, on: () => { pickIntel(t.id); view = 'main'; renderPop(); } })); });
  } else if (view === 'speed'){
    pop.appendChild(head('Speed', true));
    SPEED.forEach(t => list.appendChild(row({ icon: t.icon, title: esc(t.name) + (t.id === 'auto' ? ' <span class="rd-tag">Default</span>' : ''), sub: t.blurb, sel: curSpeed() === t.id, on: () => { pickSpeed(t.id); view = 'main'; renderPop(); } })));
  } else {
    pop.appendChild(head('Answer length', true));
    LENGTH.forEach(t => list.appendChild(row({ icon: t.icon, title: esc(t.name) + (t.id === 'auto' ? ' <span class="rd-tag">Default</span>' : ''), sub: t.blurb, sel: curLen() === t.id, on: () => { pickLen(t.id); view = 'main'; renderPop(); } })));
  }
  pop.appendChild(list);
}
function place(){ const r = btn.getBoundingClientRect(); pop.style.left = Math.max(8, Math.min(innerWidth - 340, r.left - 6)) + 'px'; pop.style.top = 'auto'; pop.style.bottom = Math.round(innerHeight - r.top + 8) + 'px'; }
function open(){ view = 'main'; renderPop(); place(); pop.classList.add('open'); document.body.classList.add('rd-pop-open'); btn.setAttribute('aria-expanded', 'true'); }
function close(){ document.body.classList.remove('rd-pop-open'); pop && pop.classList.remove('open'); btn && btn.setAttribute('aria-expanded', 'false'); }
function buildPicker(){
  const bar = $('#composer'); if (!bar || $('#rdModelBtn')) return;
  const wrap = document.createElement('div'); wrap.className = 'rd-pick-wrap';
  btn = document.createElement('button'); btn.type = 'button'; btn.id = 'rdModelBtn'; btn.className = 'rd-model-btn'; btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false');
  pop = document.createElement('div'); pop.className = 'rd-pop'; pop.id = 'rdPicker'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Model, intelligence and speed');
  btn.onclick = e => { e.stopPropagation(); pop.classList.contains('open') ? close() : open(); };
  pop.onclick = e => e.stopPropagation();
  wrap.append(btn); document.body.appendChild(pop);
  const anchor = $('#skillsBtn'); if (anchor) bar.insertBefore(wrap, anchor); else bar.appendChild(wrap);
  document.addEventListener('click', close);
  addEventListener('resize', () => pop.classList.contains('open') && place());
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { close(); closeMore(); closeBrand(); } });
  paintBtn();
}

/* ---------------- new shell (RD41 v2): own sidebar + top bar, old DOM kept for function ---------------- */
let brandBtn, brandMenu, rdSide, rdTop, rdHello;
const surface = () => { try{const q=new URLSearchParams(location.search).get('mode'); if(q==='code'||q==='chats')return q; const h=location.hash.slice(1); if(h==='code')return'code'; if(h==='chats'||h==='chat')return'chats';}catch(_){} return LS.get('lz.mode', LS.get('lz.rd41.surface','chats'))==='code'?'code':'chats'; };
function closeBrand(){ brandMenu && brandMenu.classList.remove('open'); brandBtn && brandBtn.setAttribute('aria-expanded', 'false'); }
function setSurface(s){
  s = s === 'code' ? 'code' : 'chats';
  LS.set('lz.rd41.surface', s); LS.set('lz.mode', s);
  paintBrand();
  if (window.LZMode) LZMode.set(s);
  else if (s === 'code' && !$('#codeView')?.classList.contains('active')) $('#openLokiCode')?.click();
  else if (s === 'chats' && $('#codeView')?.classList.contains('active')) $('#openLokiCode')?.click();
  window.dispatchEvent(new CustomEvent('rd41:surface', { detail: s }));
}
window.addEventListener('lz:mode', e => { paintBrand(); });
window.addEventListener('storage', e => { if (e.key==='lz.mode'||e.key==='lz.rd41.surface') paintBrand(); });
function paintBrand(){
  if (brandBtn) brandBtn.innerHTML = '<span>' + (surface() === 'code' ? 'LokiCode' : 'Lokichats') + '</span><svg class="rd-chev" viewBox="0 0 12 12" width="12" height="12"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  if (brandMenu) $$('.rd-brand-opt', brandMenu).forEach(o => o.classList.toggle('sel', o.dataset.s === surface()));
}
const SVG = {
  newchat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  side: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>'
};
function buildSide(){
  if ($('#rdSide')) return;
  rdSide = document.createElement('aside'); rdSide.id = 'rdSide'; rdSide.className = 'rd-side'; rdSide.setAttribute('aria-label', 'Sidebar');
  rdSide.innerHTML = '<div class="rd-side-head"><div class="rd-brand-wrap"><button type="button" id="rdBrand" class="rd-brand" aria-haspopup="menu" aria-expanded="false"></button><div class="rd-brand-menu" role="menu"><button type="button" class="rd-brand-opt" data-s="chats" role="menuitem"><span>Lokichats</span><small>Chat with Lokizenith</small></button><button type="button" class="rd-brand-opt" data-s="code" role="menuitem"><span>LokiCode</span><small>Code environments</small></button></div></div><button type="button" class="rd-icon" id="rdCollapse" aria-label="Close sidebar" title="Close sidebar"><span class="rd-ic-pc">' + SVG.side + '</span><span class="rd-ic-ph"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></span></button></div>' +
    '<nav class="rd-nav" id="rdNav" aria-label="Main"><button type="button" class="rd-nav-btn" id="rdNewChat"><span class="rd-ic">' + SVG.newchat + '</span><span>New chat</span></button><button type="button" class="rd-nav-btn" id="rdMoreBtn"><span class="rd-ic">' + ICON.more + '</span><span>More</span></button><button type="button" class="rd-nav-btn" id="rdSpaceBtn"><span class="rd-ic">' + ICON.space + '</span><span>Space</span></button><button type="button" class="rd-nav-btn" id="rdLokiBotBtn"><span class="rd-ic">' + ICON.lokibot + '</span><span>LokiBot</span></button><button type="button" class="rd-nav-btn" id="rdLokiSkyBtn"><span class="rd-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3l14 7-6.5 1.5L9 18z"/><path d="M12.5 11.5L19 18"/></svg></span><span>LokiSky</span></button><button type="button" class="rd-nav-btn" id="rdImagesBtn"><span class="rd-ic">' + ICON.images + '</span><span>Images</span></button><button type="button" class="rd-nav-btn" id="rdSettingsBtn"><span class="rd-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg></span><span>Settings</span></button></nav>' +
    '<div class="rd-hist-head"><span>Chats</span><button type="button" class="rd-icon sm" id="rdSearchBtn" aria-label="Search chats" title="Search chats">' + SVG.search + '</button></div><div class="rd-hist-search" id="rdHistSearch" hidden></div><div class="rd-hist" id="rdHist"></div>';
  const app = $('#app') || document.body; app.insertBefore(rdSide, app.firstChild);
  brandBtn = $('#rdBrand', rdSide); brandMenu = $('.rd-brand-menu', rdSide);
  brandBtn.onclick = e => { e.stopPropagation(); const o = !brandMenu.classList.contains('open'); brandMenu.classList.toggle('open', o); brandBtn.setAttribute('aria-expanded', String(o)); };
  $$('.rd-brand-opt', brandMenu).forEach(o => o.onclick = e => { e.stopPropagation(); closeBrand(); if (o.dataset.s !== surface()) setSurface(o.dataset.s); });
  document.addEventListener('click', closeBrand);
  $('#rdNewChat').onclick = () => { closeSideMobile(); if (surface() === 'code') setSurface('chats'); $('#newChat')?.click(); };
  $('#rdMoreBtn').onclick = () => { closeSideMobile(); openMore(); };
  $('#rdSpaceBtn').onclick = () => { closeSideMobile(); window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'space' })); };
  const lokiSkyBtn = $('#rdLokiSkyBtn');
  const isDesktopApp = () => !!(window.lokizenithDesktop || window.LokizenithDesktop) || /LokizenithAI-Desktop\//i.test(navigator.userAgent || '');
  const isMobileDevice = () => !!(window.LokizenithAndroid || window.LokizenithApp) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (window.matchMedia && matchMedia('(max-width: 820px) and (pointer: coarse)').matches);
  const paintLokiSky = () => { if (lokiSkyBtn) lokiSkyBtn.hidden = isMobileDevice() && !isDesktopApp(); };
  paintLokiSky(); window.addEventListener('resize', paintLokiSky);
  lokiSkyBtn.onclick = async () => {
    closeSideMobile();
    const d = window.lokizenithDesktop || window.LokizenithDesktop;
    if (d && d.showOverlay) { d.showOverlay(); return; }
    document.getElementById('rdLokiSkyGate')?.remove();
    const gate = document.createElement('div'); gate.id = 'rdLokiSkyGate'; gate.className = 'rd-lokisky-gate';
    gate.innerHTML = '<div class="rd-lokisky-card" role="dialog" aria-modal="true" aria-label="Download the Lokizenith desktop app"><button type="button" class="rd-lokisky-x" aria-label="Close">×</button><h2>LokiSky is in the desktop app</h2><p>LokiSky controls your PC from a small floating bar, so it only works in the Lokizenith desktop app. Download it to use LokiSky.</p><div class="rd-lokisky-actions"><a class="rd-lokisky-dl" href="#" download>Download desktop app</a><button type="button" class="rd-lokisky-later">Not now</button></div></div>';
    document.body.appendChild(gate);
    const close = () => gate.remove();
    gate.querySelector('.rd-lokisky-x').onclick = close;
    gate.querySelector('.rd-lokisky-later').onclick = close;
    gate.onclick = e => { if (e.target === gate) close(); };
    try {
      const r = await fetch('/api/app-version', { cache: 'no-store' });
      const m = r.ok ? await r.json() : null;
      const win = m && m.downloads && m.downloads.windows;
      if (win && win.url) { const a = gate.querySelector('.rd-lokisky-dl'); a.href = win.url; if (win.file) a.setAttribute('download', win.file); }
    } catch (_) {}
  };
  $('#rdLokiBotBtn').onclick = () => { closeSideMobile(); import('/lokibot.js').then(m => m.open()).catch(e => console.warn('[rd41] LokiBot', e)); };
  $('#rdSettingsBtn').onclick = () => { closeSideMobile(); $('#openSettings')?.click(); };
  $('#rdImagesBtn').onclick = () => { closeSideMobile(); window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'images' })); };
  $('#rdCollapse').onclick = () => { if ((window.lzIsPhone ? lzIsPhone() : innerWidth <= 820)) closeSideMobile(); else document.body.classList.add('rd-side-closed'); };
  // move the live chat list (+ its search box) into the new sidebar; the app keeps rendering into #history by id
  const hist = $('#history'); if (hist) $('#rdHist').appendChild(hist);
  const sw = $('.sidebar .search-wrap'); if (sw) $('#rdHistSearch').appendChild(sw);
  $('#rdSearchBtn').onclick = () => { const b = $('#rdHistSearch'); b.hidden = !b.hidden; if (!b.hidden) b.querySelector('input')?.focus(); };
  const scrim = document.createElement('div'); scrim.className = 'rd-scrim'; scrim.onclick = closeSideMobile; rdSide.after(scrim);
  window.addEventListener('resize', () => { if (!(window.lzIsPhone && lzIsPhone())) closeSideMobile(); });
  paintBrand();
  // restore saved mode page (not just title) on reload/login
  setTimeout(()=>{ const want=surface(); const isCode=$('#codeView')?.classList.contains('active'); if((want==='code')!==!!isCode) setSurface(want); else paintBrand(); },60);
}
function closeSideMobile(){ document.body.classList.remove('rd-side-open'); }

let profMenu;
function buildTop(){
  if ($('#rdTop')) return;
  const main = $('.main'); if (!main) return;
  rdTop = document.createElement('header'); rdTop.id = 'rdTop'; rdTop.className = 'rd-top';
  rdTop.innerHTML = '<div class="rd-top-l"><button type="button" class="rd-icon" id="rdMenuBtn" aria-label="Open sidebar" title="Open sidebar">' + SVG.menu + '</button><div class="rd-pick-slot"></div></div>' +
    '<div class="rd-top-r"><button type="button" class="rd-admin" id="rdAdminBtn" hidden><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4.5 6v6c0 4.5 3.2 7.8 7.5 9 4.3-1.2 7.5-4.5 7.5-9V6z"/></svg><span>Admin</span></button>' +
    '<div class="rd-guest" id="rdGuest" hidden><button type="button" class="rd-btn ghost" id="rdRedeem" title="Redeem a Gift or DEV CODE">Redeem code</button><button type="button" class="rd-btn ghost" id="rdLogin">Log in</button><button type="button" class="rd-btn solid" id="rdSignup">Create account</button></div>' +
    '<div class="rd-prof-wrap" id="rdProfWrap" hidden><button type="button" class="rd-avatar" id="rdAvatar" aria-haspopup="menu" aria-expanded="false" aria-label="Account"></button><div class="rd-prof-menu" id="rdProfMenu" role="menu"></div></div></div>';
  main.insertBefore(rdTop, main.firstChild);
  $('#rdMenuBtn').onclick = e => { e.stopPropagation(); if ((window.lzIsPhone ? lzIsPhone() : innerWidth <= 820)) document.body.classList.add('rd-side-open'); else document.body.classList.toggle('rd-side-closed'); };
  $('#rdAdminBtn').onclick = () => $('#adminPanelBtn')?.click();
  const rdRedeem = $('#rdRedeem'); if (rdRedeem) rdRedeem.onclick = () => { if (window.LZAuth && LZAuth.openCodesModal) LZAuth.openCodesModal('dev'); };
  $('#rdLogin').onclick = () => { if (window.LZAuth && LZAuth.openAuth) LZAuth.openAuth('login'); else $('#guestSignInBtn')?.click(); };
  $('#rdSignup').onclick = () => { if (window.LZAuth && LZAuth.openAuth) LZAuth.openAuth('register'); else $('#guestSignUpBtn')?.click(); };
  profMenu = $('#rdProfMenu');
  $('#rdAvatar').onclick = e => { e.stopPropagation(); const o = !profMenu.classList.contains('open'); if (o) renderProf(); profMenu.classList.toggle('open', o); $('#rdAvatar').setAttribute('aria-expanded', String(o)); };
  profMenu.onclick = e => e.stopPropagation();
  document.addEventListener('click', () => { profMenu.classList.remove('open'); $('#rdAvatar')?.setAttribute('aria-expanded', 'false'); });
}
function usageLine(){
  const pct = ($('#lzUsagePct') || $('.lz-usage-pct'))?.textContent?.trim();
  return pct ? 'Usage left: ' + pct : '';
}
const PROF_SV = d => '<svg class="rd-prof-ic" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
const PROF_IC = {
  'Admin Panel': PROF_SV('<path d="M12 3 4.5 6v6c0 4.5 3.2 7.8 7.5 9 4.3-1.2 7.5-4.5 7.5-9V6z"/><path d="m9 12 2 2 4-4"/>'),
  'Enterprise': PROF_SV('<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.9-3.6 3.8-5.6 7.5-5.6s6.6 2 7.5 5.6"/>'),
  'Settings': PROF_SV('<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M4.2 7.5l2.1 1.2M17.7 15.3l2.1 1.2M4.2 16.5l2.1-1.2M17.7 8.7l2.1-1.2"/><circle cx="12" cy="12" r="7"/>'),
  'Notifications': PROF_SV('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
  'Plans & upgrade': PROF_SV('<path d="M6 4h12l3 5-9 11L3 9z"/><path d="M3 9h18M9.5 4 8 9l4 11 4-11-1.5-5"/>'),
  'Invite friends': PROF_SV('<circle cx="9.5" cy="8" r="3.5"/><path d="M3.5 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5"/><path d="M18.5 8v6M15.5 11h6"/>'),
  'Redeem a code': PROF_SV('<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h13A1.5 1.5 0 0 1 20 8.5V10a2 2 0 0 0 0 4v1.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 15.5V14a2 2 0 0 0 0-4z"/><path d="M14 7v10" stroke-dasharray="2 2"/>'),
  'Developers & API': PROF_SV('<path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"/>'),
  'Help & support': PROF_SV('<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.1-2.4 3.6"/><path d="M12 17h.01"/>'),
  'Log out': PROF_SV('<path d="M14 4.5h3.5A1.5 1.5 0 0 1 19 6v12a1.5 1.5 0 0 1-1.5 1.5H14"/><path d="M10 8l-4 4 4 4M6 12h9"/>')
};
function renderProf(){
  const u = user() || {};
  const plan = ($('#userTopPlanTag')?.textContent || u.plan || 'Free').trim();
  const items = [
    ...(isAdmin() ? [['Admin Panel', () => $('#adminPanelBtn')?.click()]] : []),
    ['Enterprise', () => window.LZEnterprise?.open()],
    ['Settings', () => $('#openSettings')?.click()],
    ['Notifications', () => $('#notifBtn')?.click()],
    ['Plans & upgrade', () => $('#benchesBtn')?.click()],
    ['Invite friends', () => $('#lzInviteBtn')?.click()],
    ['Redeem a code', () => $('#lzOpenGiftBtn')?.click()],
    ['Developers & API', () => $('#lzOpenDevBtn')?.click()],
    ['Help & support', () => $('#openSupportBtn')?.click()],
    null,
    ['Log out', () => $('#lzLogoutBtn')?.click(), 'danger']
  ];
  profMenu.innerHTML = '<div class="rd-prof-head"><span class="rd-avatar lg">' + esc(safeName(u)[0].toUpperCase()) + '</span><span class="rd-prof-id"><b>' + esc(safeName(u)) + '</b><small>' + (u.username && !isTokenLikeName(u.username) ? '@' + esc(u.username) + ' · ' : '') + esc(plan) + (usageLine() ? ' · ' + esc(usageLine()) : '') + '</small></span></div><div class="rd-sep"></div>';
  items.forEach(it => {
    if (!it){ const s = document.createElement('div'); s.className = 'rd-sep'; profMenu.appendChild(s); return; }
    const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'rd-prof-item' + (it[2] ? ' ' + it[2] : ''); bt.setAttribute('role', 'menuitem'); bt.innerHTML = (PROF_IC[it[0]] || '') + '<span>' + esc(it[0]) + '</span>';
    bt.onclick = () => { profMenu.classList.remove('open'); it[1](); };
    profMenu.appendChild(bt);
  });
}
function paintAuth(){
  const u = user();
  const guest = !u;
  $('#rdGuest') && ($('#rdGuest').hidden = !guest);
  $('#rdProfWrap') && ($('#rdProfWrap').hidden = guest);
  if (u && $('#rdAvatar')) $('#rdAvatar').textContent = safeName(u)[0].toUpperCase();
  const adm = isAdmin(); const ab = $('#rdAdminBtn');
  if (ab){ ab.hidden = !adm; if (adm){ ab.style.setProperty('display', 'inline-flex', 'important'); ab.style.setProperty('flex', 'none', 'important'); ab.style.setProperty('visibility', 'visible', 'important'); } else { ab.style.removeProperty('display'); ab.style.removeProperty('visibility'); } }
  const classic = $('#adminPanelBtn'); if (classic && adm) classic.hidden = false;
  if (rdHello) paintHello();
}
/* ---------- empty chat: centered greeting + centered composer (ChatGPT-style) ---------- */
const CHIPS = [
  ['Create an image', 'Create an image of '],
  ['Search the web', 'Search the web: '],
  ['Write code', 'Write code that '],
  ['Make a presentation', 'Make a PowerPoint about '],
  ['Summarize a file', '']
];
function paintHello(){
  const u = user();
  const h = new Date().getHours();
  const g = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  $('.rd-hello-t', rdHello).textContent = u ? g + ', ' + safeName(u) : 'What can I help with?';
}
function buildHello(){
  const cv = $('#chatView'); const cw = cv && $('.composer-wrap', cv); if (!cw || $('#rdHello')) return;
  rdHello = document.createElement('div'); rdHello.id = 'rdHello'; rdHello.className = 'rd-hello';
  rdHello.innerHTML = '<h1 class="rd-hello-t"></h1>';
  cv.insertBefore(rdHello, cw);
  const chips = document.createElement('div'); chips.id = 'rdChips'; chips.className = 'rd-chips';
  CHIPS.forEach(([label, fill]) => { const c = document.createElement('button'); c.type = 'button'; c.className = 'rd-chip'; c.textContent = label; c.onclick = () => { const p = $('#prompt'); if (!fill){ $('#fileInput')?.click(); return; } if (p){ p.value = fill; p.focus(); p.dispatchEvent(new Event('input', { bubbles: true })); p.setSelectionRange(p.value.length, p.value.length); } }; chips.appendChild(c); });
  cw.after(chips);
  paintHello();
  const m = $('#messages');
  const upd = () => { const empty = !m || !m.children.length || !!m.querySelector(':scope > .empty'); document.body.classList.toggle('rd-empty', empty); };
  if (m) new MutationObserver(upd).observe(m, { childList: true });
  upd();
}

/* custom line icons for the More grid (24px, stroke 1.7, currentColor) */
const TI = (p) => '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
const TILE_ICONS = {
  'LokiBot': TI('<rect x="3" y="7" width="18" height="14" rx="6"/><path d="M12 7V3M9 13v2m6-2v2M10 3h4"/>'),
  'LokiCode': TI('<path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/><path d="m13.5 5-3 14"/>'),
  'Lokizen Sites': TI('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.6 2.6 3.6 5.4 3.6 8.5s-1 5.9-3.6 8.5c-2.6-2.6-3.6-5.4-3.6-8.5S9.4 6.1 12 3.5z"/>'),
  'Model Generator': TI('<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5"/><path d="M12 12v9"/>'),
  'Images': TI('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m20.5 16-5-5-9 8.5"/>'),
  'Space': TI('<path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h4l2 2.5h6a2.5 2.5 0 0 1 2.5 2.5v7.5A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5z"/>'),
  'Skills': TI('<path d="M12 3.5 14.3 9l5.7.4-4.4 3.7 1.4 5.6L12 15.6 7 18.7l1.4-5.6L4 9.4 9.7 9z"/>'),
  'LokiLessons': TI('<path d="M3 8.5 12 4l9 4.5-9 4.5z"/><path d="M7 10.5V15c0 1.4 2.2 3 5 3s5-1.6 5-3v-4.5"/><path d="M21 8.5v5"/>'),
  'Routines': TI('<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 2"/><path d="M9.5 3h5"/>'),
  'Team Chat': TI('<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h7A2.5 2.5 0 0 1 16 6.5v4a2.5 2.5 0 0 1-2.5 2.5H9l-3.5 3V13A2.5 2.5 0 0 1 4 10.5z"/><path d="M16 9h1.5A2.5 2.5 0 0 1 20 11.5v4a2.5 2.5 0 0 1-2.5 2.5V20l-3-2H12a2.5 2.5 0 0 1-2.2-1.3"/>'),
  'Meetings': TI('<rect x="2.5" y="6" width="13" height="12" rx="3"/><path d="m15.5 10.5 6-3.5v10l-6-3.5"/>'),
  'Science AI': TI('<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5z"/>'),
  'Power Hub': TI('<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5z"/>'),
  'Labs': TI('<path d="M9.5 3.5h5M10.5 3.5v6L5 18.5A1.5 1.5 0 0 0 6.3 20.5h11.4a1.5 1.5 0 0 0 1.3-2L13.5 9.5v-6"/><path d="M7.5 14.5h9"/>'),
  'Shared Hub': TI('<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/>'),
  'Community Event': TI('<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4"/><path d="M12 13v4M8.5 20h7"/>'),
  'Quick Commands': TI('<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="m7.5 10 2.5 2-2.5 2"/><path d="M12.5 14.5h4"/>'),
  'Plans': TI('<path d="M6 4h12l3 5-9 11L3 9z"/><path d="M3 9h18M9.5 4 8 9l4 11 4-11-1.5-5"/>'),
  'Invite friends': TI('<circle cx="9.5" cy="8" r="3.5"/><path d="M3.5 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5"/><path d="M18.5 8v6M15.5 11h6"/>'),
  'Redeem code': TI('<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h13A1.5 1.5 0 0 1 20 8.5V10a2 2 0 0 0 0 4v1.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 15.5V14a2 2 0 0 0 0-4z"/><path d="M14 7v10" stroke-dasharray="2 2"/>'),
  'Developers': TI('<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4 17v3h3l5.2-5.2a4 4 0 0 0 5.3-5.3l-2.5 2.5-2.3-.7-.7-2.3z"/>'),
  'Notifications': TI('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
  'Settings': TI('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  'Updates': TI('<path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3"/><path d="m6 6 2 2M16 16l2 2M6 18l2-2M16 8l2-2"/><circle cx="12" cy="12" r="2.5"/>'),
  'Benchmarks': TI('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  'Get App': TI('<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/><path d="M12 7v6M9.5 10.5 12 13l2.5-2.5"/>'),
  'Support': TI('<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.1-2.4 3.6"/><path d="M12 17h.01"/>'),
  'Admin Panel': TI('<path d="M12 3 4.5 6v6c0 4.5 3.2 7.8 7.5 9 4.3-1.2 7.5-4.5 7.5-9V6z"/><path d="m9 12 2 2 4-4"/>'),
  'Reset Usages': TI('<path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5"/><path d="M20 4v4.5h-4.5"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.5"/><path d="M4 20v-4.5h4.5"/>')
};
/* ---------------- More: every page as a tile ---------------- */
const click = sel => () => { closeMore(); const e = $(sel); if (e) e.click(); };
const call = (fn) => () => { closeMore(); try { fn(); } catch (e) { console.warn('[rd41]', e); } };
function pages(){
  const P = [
    ['Create', [
      { name: 'LokiBot', sub: 'Personal bots & groups', on: call(() => import('/lokibot.js').then(m => m.open())) },
      { name: 'LokiCode', sub: 'Code environments', on: call(() => setSurface('code')) },
      { name: 'Lokizen Sites', sub: 'Build & publish websites', on: click('#openSites') },
      { name: 'Model Generator', sub: '3D models · GLB / OBJ / PNG', on: call(() => window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'model3d' }))) },
      { name: 'Images', sub: 'Your gallery', on: call(() => window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'images' }))) },
      { name: 'Space', sub: 'Files & images', on: call(() => window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'space' }))) },
      { name: 'Labs', sub: 'Research, builders & tools', on: call(() => window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'labs' }))) },
      { name: 'Skills', sub: 'Custom skills', on: call(() => window.LZSkills ? LZSkills.open() : $('#skillsBtn')?.click()) }
    ]],
    ['Learn & work', [
      { name: 'LokiLessons', sub: 'Study & tests', on: click('#openLessons') },
      { name: 'Meetings', sub: 'Video meetings · Zoom-style', on: call(() => window.LZMeetings && LZMeetings.open()) },
      { name: 'Science AI', sub: 'Electrical engineering · 20 tools', on: call(() => window.LZScience && LZScience.open()) },
      { name: 'Power Hub', sub: '17 power tools', on: call(() => window.LZPower && LZPower.open()) },
      { name: 'Missions', sub: 'Agent missions with approvals', on: call(() => window.LZMissionsProjects && LZMissionsProjects.open('missions')) },
      { name: 'Projects', sub: 'Chats, files, goals, decisions', on: call(() => window.LZMissionsProjects && LZMissionsProjects.open('projects')) },
      { name: 'Routines', sub: 'Schedule & automate', on: click('#openRoutinesNav') },
      { name: 'Team Chat', sub: 'Live rooms', on: click('#openTeamChat') },
      { name: 'Shared Hub', sub: 'Shared chats & code', on: click('#openSharedHub') },
      { name: 'Community Event', sub: 'Live event', on: click('#communityEventTopBtn'), show: () => { const e = $('#communityEventTopBtn'); return e && !e.hidden; } },
      { name: 'Quick Commands', sub: 'Command palette', on: click('#cmdPaletteBtn') }
    ]],
    ['Platform', [
      { name: 'Plugins', sub: 'Plugin SDK & sandbox', on: call(() => window.LZPlatform61 && LZPlatform61.open('plugins')) },
      { name: 'Connections', sub: 'Drive, Notion, Slack & more', on: call(() => window.LZPlatform61 && LZPlatform61.open('connections')) },
      { name: 'Mail & Calendar', sub: 'Drafts & approval queue', on: call(() => window.LZPlatform61 && LZPlatform61.open('mail')) },
      { name: 'Research', sub: 'Sources & claims', on: call(() => window.LZPlatform61 && LZPlatform61.open('research')) },
      { name: 'Data', sub: 'CSV, charts & alerts', on: call(() => window.LZPlatform61 && LZPlatform61.open('data')) },
      { name: 'Voice Agent', sub: 'Phone agent console', on: call(() => window.LZPlatform67 && LZPlatform67.open('voice')) },
      { name: 'Avatar', sub: 'Talking presenter video', on: call(() => window.LZPlatform67 && LZPlatform67.open('avatar')) },
      { name: 'Audio Studio', sub: 'Record, trim, subtitles', on: call(() => window.LZPlatform67 && LZPlatform67.open('audio')) },
      { name: 'Video Studio', sub: 'Trim, captions, export', on: call(() => window.LZPlatform67 && LZPlatform67.open('video')) },
      { name: 'App Builder', sub: 'Build & publish apps', on: call(() => window.LZPlatform67 && LZPlatform67.open('apps')) },
      { name: 'Marketplace', sub: 'Templates, skills, agents', on: call(() => window.LZPlatform67 && LZPlatform67.open('market')) },
      { name: 'Collab', sub: 'Live shared workspace', on: call(() => window.LZPlatform67 && LZPlatform67.open('collab')) },
      { name: 'Offline', sub: 'Queue & sync', on: call(() => window.LZPlatform67 && LZPlatform67.open('offline')) },
      { name: 'Trust Center', sub: 'Privacy, export, status', on: call(() => window.LZPlatform67 && LZPlatform67.open('trust')) }
    ]],
    ['Account', [
      { name: 'Plans', sub: 'Upgrade & benchmarks', on: click('#benchesBtn') },
      { name: 'Invite friends', sub: '+25k tokens', on: click('#lzInviteBtn'), show: () => !!user() },
      { name: 'Redeem code', sub: 'Gift codes', on: click('#lzOpenGiftBtn') },
      { name: 'Developers', sub: 'API keys & DEV', on: click('#lzOpenDevBtn') },
      { name: 'Notifications', sub: 'Inbox', on: click('#notifBtn'), show: () => !!user() },
      { name: 'Settings', sub: 'Personalization', on: click('#openSettings') }
    ]],
    ['Lokizenith', [
      { name: 'Updates', sub: 'What\'s new', on: click('#openChangelog') },
      { name: 'Benchmarks', sub: 'Model scores & ranking', on: call(async () => { if (!window.Changelog && window.LZ) { try { await LZ.loadScript('/changelog.js'); } catch (_) {} } if (window.Changelog?.openBenchmarks) Changelog.openBenchmarks(); else $('#openChangelog')?.click(); }) },
      { name: 'Get App', sub: 'Computer · Phone · Updates', on: click('#openDownloadApp') },
      { name: 'Support', sub: 'Help & tickets', on: click('#openSupportBtn') }
    ]],
    ['Admin', [
      { name: 'Admin Panel', sub: 'Analytics, users, tools', on: click('#adminPanelBtn'), show: isAdmin },
      { name: 'Reset Usages', sub: 'All or specific users', on: click('#adminResetAllBtn'), show: isAdmin }
    ]]
  ];
  return P.map(([sec, items]) => [sec, items.filter(i => !i.show || i.show())]).filter(([, items]) => items.length);
}
let moreEl;
function renderMore(filter = ''){
  const grid = $('.rd-grid', moreEl); grid.innerHTML = '';
  const f = filter.trim().toLowerCase(); let i = 0;
  pages().forEach(([sec, items]) => {
    const vis = items.filter(it => !f || (it.name + ' ' + it.sub).toLowerCase().includes(f));
    if (!vis.length) return;
    const h = document.createElement('div'); h.className = 'rd-grid-sec'; h.textContent = sec; grid.appendChild(h);
    vis.forEach(it => { const t = document.createElement('button'); t.type = 'button'; t.className = 'rd-tile'; t.style.animationDelay = (i++ * 18) + 'ms'; t.innerHTML = '<span class="rd-tile-ic">' + (TILE_ICONS[it.name] || TILE_ICONS['Updates']) + '</span><b>' + esc(it.name) + '</b><small>' + esc(it.sub) + '</small>'; t.onclick = it.on; grid.appendChild(t); });
  });
}
function buildMore(){
  if ($('#rdMore')) return;
  moreEl = document.createElement('section'); moreEl.id = 'rdMore'; moreEl.className = 'rd-more'; moreEl.setAttribute('aria-label', 'All pages');
  moreEl.innerHTML = '<div class="rd-more-top"><h2>All pages</h2><button type="button" class="rd-more-close" aria-label="Close">✕</button></div><div class="rd-more-search"><input type="search" placeholder="Search pages…" aria-label="Search pages"></div><div class="rd-grid"></div>';
  $('.rd-more-close', moreEl).onclick = closeMore;
  $('input', moreEl).oninput = e => renderMore(e.target.value);
  document.body.appendChild(moreEl);
}
function openMore(){ buildMore(); renderMore(); document.body.classList.add('rd-more-open'); setTimeout(() => $('#rdMore input')?.focus(), 60); }
function closeMore(){ document.body.classList.remove('rd-more-open'); }


/* ---------------- boot ---------------- */
function applyFlags(open){ if (typeof open !== 'boolean' || open === ultronOpen) return; ultronOpen = open; paintBtn(); if (pop && pop.classList.contains('open')) renderPop(); if (!open && !isAdmin()) document.body.classList.remove('rd-ultron'); }
async function loadFlags(){
  try { const r = await _fetch('/api/rd41/models', { cache: 'no-store' }); if (r.ok){ const j = await r.json(); if (j && ['ultron','stark','fera'].includes(j.defaultModel)) serverDefaultModel = j.defaultModel; applyFlags(!!(j && j.ultronOpen)); paintBtn(); if (curModel() === 'ultron') document.body.classList.add('rd-ultron'); } } catch {}
}
function boot(){
  if (!html.classList.contains('rd41')) return; // classic theme keeps the old shell untouched
  document.body.classList.add('rd41-shell');
  buildSide(); buildTop(); buildPicker(); buildMore(); buildHello();
  if (curModel() === 'ultron') document.body.classList.add('rd-ultron');
  const pr = $('#prompt'); if (pr) pr.setAttribute('placeholder', 'Ask anything');
  const mic = $('#micBtn'); if (mic && /\p{Extended_Pictographic}/u.test(mic.textContent || '')) mic.innerHTML = '<span class="rd-svg-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/></svg></span>';
  const mn = $('#modelName'); if (mn) new MutationObserver(paintBtn).observe(mn, { childList: true, characterData: true, subtree: true });
  ['#userTopChip', '#guestAuthBtns', '#adminPanelBtn'].forEach(s => { const e = $(s); if (e) new MutationObserver(paintAuth).observe(e, { attributes: true, attributeFilter: ['hidden'] }); });
  window.addEventListener('lz:auth', () => { paintAuth(); paintBtn(); loadFlags(); });
  setInterval(() => { if (window.rd41Live && typeof rd41Live.ultronOpen === 'boolean') applyFlags(rd41Live.ultronOpen); paintBtn(); paintAuth(); }, 3000);
  paintAuth(); loadFlags();
}
window.LZRD41 = { openMore, closeMore, setSurface, pickModel, pickThink, pickIntel, pickSpeed, pickLen, curModel, curThink, curIntel, curSpeed, curLen, autoLevel, autoLen, isAdmin, isAdminUser, safeName, isTokenLikeName, paintAuth, visionAllowed };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 0)); else setTimeout(boot, 0);
})();
