/* ---------------- model / thinking / length state ---------------- */
const MODELS = [
  { id: 'fera', name: 'Lokizenith 3.5 Fera', icon: '◆', blurb: 'Fast everyday model. Chats, sees images and reads files.' },
  { id: 'stark', name: 'Lokizen 4.0 Stark', icon: '⚡', blurb: 'Flagship. Images, web search, PowerPoint and files. No hourly limit.', tag: 'Default' },
  { id: 'ultron', name: 'Ultron 4.1', icon: '✦', blurb: 'Next-gen: long-term private memory, live web grounding, interactive charts.', tag: 'New' }
];
const THINK = [
  { id: 'auto', name: 'Auto', icon: '✺', blurb: 'Picks the right depth for each message automatically' },
  { id: '0', name: 'Turbo', icon: '⚡', blurb: 'Instant, direct answers' },
  { id: '1', name: 'Medium', icon: '◆', blurb: 'Everyday reasoning' },
  { id: '2', name: 'High', icon: '✦', blurb: 'Thinks longer for harder questions' },
  { id: '3', name: 'Extra High', icon: '★', blurb: 'Drafts, self-reviews and refines' },
  { id: '4', name: 'Ultra', icon: '👑', blurb: 'Fast high-quality answer plus a self-check (Ultimate)' }
];
const LENGTH = [
  { id: 'auto', name: 'Auto', icon: '✺', blurb: 'Matches the length to the question' },
  { id: 'short', name: 'Short', icon: '⚡', blurb: 'A few sentences' },
  { id: 'medium', name: 'Medium', icon: '✎', blurb: 'Key points, a bit detailed' },
  { id: 'detailed', name: 'Detailed', icon: '📘', blurb: 'Thorough, with examples' },
  { id: 'long', name: 'Long', icon: '📚', blurb: 'Full guide with sections' }
];
const user = () => { try { return (window.LZAuth && LZAuth.getUser && LZAuth.getUser()) || null; } catch { return null; } };
const isAdmin = () => { const u = user(); if (u && (u.isAdmin || u.isRootAdmin)) return true; const b = $('#adminPanelBtn'); return !!(b && !b.hidden && u); };
let ultronOpen = false; // admin can open Ultron for everyone (Admin → Models / Admin Abuse)
const ultronAllowed = () => isAdmin() || ultronOpen;
const curModel = () => { if (LS.get('lz.rd41.ultron', '0') === '1' && ultronAllowed()) return 'ultron'; return LS.get('lz.model', 'stark') === 'fera' ? 'fera' : 'stark'; };
const curThink = () => LS.get('lz.rd41.think', 'auto');
const curLen = () => LS.get('lz.rd41.len', 'auto');
const nameOf = (list, id) => (list.find(x => x.id === id) || list[0]).name;

function clickExisting(menuSel, matcher){
  const opts = $$(menuSel + ' .m-opt');
  const o = opts.find(matcher);
  if (o) { o.click(); return true; }
  return false;
}
function pickModel(id){
  if (id === 'ultron'){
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
function pickThink(id){
  if (thinkLocked(id)) { $$('#thinkMenu .think-opt')[4]?.click(); return; }
  LS.set('lz.rd41.think', id);
  const lvl = id === 'auto' ? 1 : +id;
  const opts = $$('#thinkMenu .think-opt');
  if (opts[lvl]) opts[lvl].click();
  paintBtn();
}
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
      if (curThink() === 'auto') body.level = autoLevel(txt);
      if (curLen() === 'auto' && 'answerLength' in body) body.answerLength = autoLen(txt);
      if (curModel() === 'ultron') body.ultron = true;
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
  const think = nameOf(THINK, curThink());
  btn.innerHTML = '<span class="rd-mname">' + esc(nameOf(MODELS, m)) + '</span> <span class="rd-mode">' + esc(think === 'Auto' ? 'auto' : think) + '</span><span class="rd-chev">▾</span>';
  btn.setAttribute('aria-label', 'Model: ' + nameOf(MODELS, m) + ', thinking ' + think + ', answer length ' + nameOf(LENGTH, curLen()));
}
function row(o){
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'rd-row' + (o.sel ? ' sel' : '') + (o.locked ? ' locked' : '');
  b.innerHTML = '<span class="rd-row-ic">' + o.icon + '</span><span class="rd-row-txt"><b>' + o.title + '</b>' + (o.sub ? '<small>' + esc(o.sub) + '</small>' : '') + '</span>' + (o.val != null ? '<span class="rd-val">' + esc(o.val) + '</span><span class="rd-arrow">›</span>' : '<span class="rd-check">✓</span>');
  if (o.locked) b.setAttribute('aria-disabled', 'true');
  b.onclick = e => { e.stopPropagation(); o.on && o.on(); };
  return b;
}
function renderPop(){
  pop.innerHTML = '';
  const head = (label, back) => { const h = document.createElement('div'); h.className = 'rd-pop-head'; if (back){ const bb = document.createElement('button'); bb.className = 'rd-pop-back'; bb.type = 'button'; bb.textContent = '‹'; bb.setAttribute('aria-label', 'Back'); bb.onclick = e => { e.stopPropagation(); view = 'main'; renderPop(); }; h.appendChild(bb); } h.appendChild(document.createTextNode(label)); return h; };
  const list = document.createElement('div'); list.className = 'rd-pop-list';
  if (view === 'main'){
    pop.appendChild(head('Choose'));
    list.appendChild(row({ icon: (MODELS.find(x => x.id === curModel()) || MODELS[1]).icon, title: 'Model', val: nameOf(MODELS, curModel()), on: () => { view = 'model'; renderPop(); } }));
    list.appendChild(row({ icon: '✺', title: 'Thinking', val: nameOf(THINK, curThink()), on: () => { view = 'think'; renderPop(); } }));
    list.appendChild(row({ icon: '✎', title: 'Answer length', val: nameOf(LENGTH, curLen()), on: () => { view = 'len'; renderPop(); } }));
  } else if (view === 'model'){
    pop.appendChild(head('Model', true));
    MODELS.forEach(md => {
      const locked = md.id === 'ultron' && !ultronAllowed();
      let tag = '';
      if (md.id === 'ultron') tag = locked ? ' <span class="rd-tag">Coming soon</span>' : ' <span class="rd-tag new">New</span>' + (isAdmin() && !ultronOpen ? ' <span class="rd-tag">Admin</span>' : '');
      else if (md.id === 'stark') tag = ' <span class="rd-tag">Default</span>';
      list.appendChild(row({ icon: locked ? ICON.lock : md.icon, title: esc(md.name) + tag, sub: locked ? 'Locked — available to everyone soon' : md.blurb, sel: curModel() === md.id, locked, on: locked ? null : () => { pickModel(md.id); close(); } }));
    });
  } else if (view === 'think'){
    pop.appendChild(head('Thinking', true));
    THINK.forEach(t => { const locked = thinkLocked(t.id); list.appendChild(row({ icon: locked ? ICON.lock : t.icon, title: esc(t.name) + (t.id === 'auto' ? ' <span class="rd-tag">Default</span>' : ''), sub: t.blurb, sel: curThink() === t.id, locked: false, on: () => { pickThink(t.id); close(); } })); });
  } else {
    pop.appendChild(head('Answer length', true));
    LENGTH.forEach(t => list.appendChild(row({ icon: t.icon, title: esc(t.name) + (t.id === 'auto' ? ' <span class="rd-tag">Default</span>' : ''), sub: t.blurb, sel: curLen() === t.id, on: () => { pickLen(t.id); close(); } })));
  }
  pop.appendChild(list);
}
function place(){ const r = btn.getBoundingClientRect(); if (innerWidth > 820){ pop.style.left = Math.max(8, r.left - 6) + 'px'; pop.style.top = Math.max(6, r.top - 6) + 'px'; } else { pop.style.left = ''; pop.style.top = ''; } }
function open(){ view = 'main'; renderPop(); place(); pop.classList.add('open'); btn.setAttribute('aria-expanded', 'true'); }
function close(){ pop && pop.classList.remove('open'); btn && btn.setAttribute('aria-expanded', 'false'); }
function buildPicker(){
  const bar = $('.topbar'); if (!bar || $('#rdModelBtn')) return;
  const wrap = document.createElement('div'); wrap.className = 'rd-pick-wrap';
  btn = document.createElement('button'); btn.type = 'button'; btn.id = 'rdModelBtn'; btn.className = 'rd-model-btn'; btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false');
  pop = document.createElement('div'); pop.className = 'rd-pop'; pop.id = 'rdPicker'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Model and thinking');
  btn.onclick = e => { e.stopPropagation(); pop.classList.contains('open') ? close() : open(); };
  pop.onclick = e => e.stopPropagation();
  wrap.append(btn); document.body.appendChild(pop);
  const anchor = $('#modelPicker') || bar.querySelector('.model-picker');
  if (anchor && anchor.parentNode === bar) bar.insertBefore(wrap, anchor); else bar.insertBefore(wrap, bar.children[2] || null);
  document.addEventListener('click', close);
  addEventListener('resize', () => pop.classList.contains('open') && place());
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { close(); closeMore(); closeBrand(); } });
  paintBtn();
}

