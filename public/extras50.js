/* BUI-50 (2026-12-04) quality-of-life upgrades, all client-side and self-contained:
 * 1 Keyboard shortcuts panel (? or Ctrl+/)      2 Ctrl+K new chat, "/" focuses the message box
 * 3 Draft autosave per chat (restored on return) 4 Live word / character counter in the composer
 * 5 Offline / back-online banner                6 Reading-progress bar for long answers
 * 7 Find in this chat (Ctrl+Shift+F) with highlights and next/prev
 * 8 Text size A- / A+ (Alt+- / Alt+=), remembered 9 "Jump to start of answer" button on long answers
 * 10 Copy last answer (Ctrl+Shift+C)            11 Focus mode: hide the sidebar (Alt+Z)
 * 12 Message time on hover                      */
(function(){
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const he = () => (document.documentElement.lang || '').startsWith('he') || ((window.App && App.settings && (App.settings().lang || '')) + '').startsWith('he');
  const T = (en, h) => he() ? h : en;
  const toast = (m) => { try { window.App && App.toast ? App.toast(m) : null; } catch(_){} };
  const isTyping = (e) => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };
  const ls = { get(k, d){ try { const v = localStorage.getItem(k); return v == null ? d : v; } catch(_){ return d; } }, set(k, v){ try { localStorage.setItem(k, v); } catch(_){} } };

  /* 8 text size */
  const SIZES = [0.9, 1, 1.1, 1.2, 1.32];
  let sz = Math.max(0, Math.min(SIZES.length - 1, Number(ls.get('lz.x50.size', 1)) || 1));
  function applySize(){ document.documentElement.style.setProperty('--lzx-scale', String(SIZES[sz])); document.body && document.body.classList.toggle('lzx-scaled', sz !== 1); ls.set('lz.x50.size', String(sz)); }
  function bump(d){ sz = Math.max(0, Math.min(SIZES.length - 1, sz + d)); applySize(); toast(T('Text size ', 'גודל טקסט ') + Math.round(SIZES[sz] * 100) + '%'); }

  /* 11 focus mode */
  function focusMode(on){ const v = on == null ? !document.body.classList.contains('lzx-focus') : on; document.body.classList.toggle('lzx-focus', v); ls.set('lz.x50.focus', v ? '1' : '0'); toast(v ? T('Focus mode on — Alt+Z to exit', 'מצב ריכוז פעיל — Alt+Z ליציאה') : T('Focus mode off', 'מצב ריכוז כבוי')); }

  /* 1 shortcuts panel */
  const KEYS = () => [
    ['?', T('Show this panel', 'הצגת החלון הזה')], ['Ctrl K', T('New chat', 'צ׳אט חדש')], ['/', T('Focus the message box', 'מעבר לתיבת ההודעה')],
    ['Ctrl Shift F', T('Find in this chat', 'חיפוש בצ׳אט')], ['Ctrl Shift C', T('Copy the last answer', 'העתקת התשובה האחרונה')],
    ['Alt =  /  Alt -', T('Bigger / smaller text', 'הגדלת / הקטנת טקסט')], ['Alt Z', T('Focus mode (hide sidebar)', 'מצב ריכוז (הסתרת הסרגל)')], ['Esc', T('Close panels', 'סגירת חלונות')]];
  function shortcuts(){
    let m = $('#lzxKeys'); if (m){ m.remove(); return; }
    m = document.createElement('div'); m.id = 'lzxKeys'; m.className = 'lzx-keys'; m.dir = he() ? 'rtl' : 'ltr'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', T('Keyboard shortcuts', 'קיצורי מקלדת'));
    m.innerHTML = `<div class="lzx-keys-card"><div class="lzx-keys-hd"><b>⌨️ ${T('Keyboard shortcuts', 'קיצורי מקלדת')}</b><button type="button" class="lzx-x" aria-label="close">×</button></div>` +
      KEYS().map(([k, d]) => `<div class="lzx-row"><span>${d}</span><span class="lzx-kbd">${k.split(' ').filter(Boolean).map(x => x === '/' ? '<kbd>/</kbd>' : `<kbd>${x}</kbd>`).join('')}</span></div>`).join('') +
      `<div class="lzx-keys-ft"><button type="button" data-a="-">A−</button><span>${T('Text size', 'גודל טקסט')}</span><button type="button" data-a="+">A+</button><button type="button" data-a="z">${T('Focus mode', 'מצב ריכוז')}</button></div></div>`;
    document.body.appendChild(m);
    m.onclick = (e) => { if (e.target === m || e.target.closest('.lzx-x')) m.remove(); const a = e.target.closest('[data-a]'); if (a){ const v = a.dataset.a; if (v === '+') bump(1); else if (v === '-') bump(-1); else focusMode(); } };
  }

  /* 7 find in chat */
  let findHits = [], findIdx = -1;
  function clearMarks(){ document.querySelectorAll('mark.lzx-hit').forEach(mk => { const p = mk.parentNode; p.replaceChild(document.createTextNode(mk.textContent), mk); p.normalize(); }); findHits = []; findIdx = -1; }
  function runFind(q){
    clearMarks(); const box = $('#messages'); if (!box || !q || q.length < 2) return 0;
    const ql = q.toLowerCase(); const tw = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, { acceptNode: n => n.nodeValue.toLowerCase().includes(ql) && !n.parentNode.closest('script,style,.lzx-find') ? 1 : 3 });
    const nodes = []; while (tw.nextNode()) nodes.push(tw.currentNode);
    nodes.slice(0, 300).forEach(n => { let s = n.nodeValue, i, frag = document.createDocumentFragment(), last = 0; const low = s.toLowerCase();
      while ((i = low.indexOf(ql, last)) >= 0){ frag.appendChild(document.createTextNode(s.slice(last, i))); const mk = document.createElement('mark'); mk.className = 'lzx-hit'; mk.textContent = s.slice(i, i + q.length); frag.appendChild(mk); findHits.push(mk); last = i + q.length; }
      frag.appendChild(document.createTextNode(s.slice(last))); n.parentNode.replaceChild(frag, n); });
    return findHits.length;
  }
  function goHit(d){ if (!findHits.length) return; findHits[findIdx] && findHits[findIdx].classList.remove('cur'); findIdx = (findIdx + d + findHits.length) % findHits.length; const h = findHits[findIdx]; h.classList.add('cur'); h.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  function find(){
    let f = $('#lzxFind'); if (f){ f.querySelector('input').focus(); return; }
    f = document.createElement('div'); f.id = 'lzxFind'; f.className = 'lzx-find'; f.dir = he() ? 'rtl' : 'ltr';
    f.innerHTML = `<span>🔎</span><input type="search" placeholder="${T('Find in this chat…', 'חיפוש בצ׳אט…')}" aria-label="find"><span class="lzx-cnt"></span><button type="button" data-d="-1" aria-label="prev">↑</button><button type="button" data-d="1" aria-label="next">↓</button><button type="button" class="lzx-x" aria-label="close">×</button>`;
    document.body.appendChild(f); const inp = f.querySelector('input'), cnt = f.querySelector('.lzx-cnt'); let tmr = 0;
    const upd = () => { const n = runFind(inp.value.trim()); cnt.textContent = inp.value.trim().length >= 2 ? (n ? `${n}` : T('no matches', 'אין תוצאות')) : ''; if (n) goHit(1); };
    inp.oninput = () => { clearTimeout(tmr); tmr = setTimeout(upd, 160); };
    inp.onkeydown = (e) => { if (e.key === 'Enter'){ e.preventDefault(); goHit(e.shiftKey ? -1 : 1); } if (e.key === 'Escape'){ close(); } };
    const close = () => { clearMarks(); f.remove(); };
    f.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; if (b.classList.contains('lzx-x')) close(); else goHit(Number(b.dataset.d)); };
    inp.focus();
  }

  /* 10 copy last answer */
  function copyLast(){ const b = [...document.querySelectorAll('#messages .msg.bot')].pop(); if (!b) return; const md = b.querySelector('.md, .bubble') || b; const txt = (md.innerText || '').trim(); if (!txt) return;
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => toast(T('Last answer copied', 'התשובה האחרונה הועתקה')), () => toast(T('Copy failed', 'ההעתקה נכשלה'))); }

  /* keyboard */
  document.addEventListener('keydown', (e) => {
    const k = (e.key || '').toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && k === 'k'){ e.preventDefault(); try { App.startNewChat(); setTimeout(() => $('#prompt') && $('#prompt').focus(), 60); } catch(_){} return; }
    if (mod && e.shiftKey && k === 'f'){ e.preventDefault(); find(); return; }
    if (mod && e.shiftKey && k === 'c' && !String(getSelection && getSelection()).trim()){ e.preventDefault(); copyLast(); return; }
    if (mod && k === '/'){ e.preventDefault(); shortcuts(); return; }
    if (e.altKey && !mod && (k === '=' || k === '+')){ e.preventDefault(); bump(1); return; }
    if (e.altKey && !mod && (k === '-' || k === '_')){ e.preventDefault(); bump(-1); return; }
    if (e.altKey && !mod && (k === 'z' || e.code === 'KeyZ')){ e.preventDefault(); focusMode(); return; }
    if (isTyping(e) || mod || e.altKey) return;
    if (e.key === '?'){ e.preventDefault(); shortcuts(); }
    else if (e.key === '/'){ const p = $('#prompt'); if (p){ e.preventDefault(); p.focus(); } }
    else if (e.key === 'Escape'){ const m = $('#lzxKeys'); if (m) m.remove(); }
  });

  /* 3 draft autosave + 4 counter */
  function wireComposer(){
    const ta = $('#prompt'); if (!ta || ta.dataset.lzx) return; ta.dataset.lzx = '1';
    const key = () => 'lz.x50.draft.' + ((window.App && App.state && App.state.current && App.state.current.id) || 'new');
    const cnt = document.createElement('div'); cnt.className = 'lzx-count'; cnt.setAttribute('aria-hidden', 'true');
    const host = ta.parentElement || document.body; if (getComputedStyle(host).position === 'static') host.style.position = 'relative'; host.appendChild(cnt);
    let curKey = key(), tmr = 0;
    const upd = () => { const v = ta.value; const w = (v.trim().match(/\S+/g) || []).length; cnt.textContent = v.length >= 40 ? `${w} ${T('words', 'מילים')} · ${v.length}` : ''; cnt.classList.toggle('on', v.length >= 40); };
    ta.addEventListener('input', () => { upd(); clearTimeout(tmr); tmr = setTimeout(() => { const v = ta.value; if (v.trim()) ls.set(curKey, v.slice(0, 8000)); else localStorage.removeItem(curKey); }, 250); });
    setInterval(() => { const k = key(); if (k === curKey) return; // switched chat
      if (ta.value.trim()) ls.set(curKey, ta.value.slice(0, 8000)); curKey = k; const d = ls.get(k, '');
      if (d && !ta.value.trim()){ ta.value = d; ta.dispatchEvent(new Event('input', { bubbles: true })); toast(T('Draft restored', 'הטיוטה שוחזרה')); } else if (!d && ta.value && !ta.matches(':focus')) { /* keep what is typed */ } upd(); }, 700);
    // sending clears the draft
    const clearDraft = () => setTimeout(() => { if (!ta.value.trim()) localStorage.removeItem(curKey); upd(); }, 120);
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) clearDraft(); });
    document.addEventListener('click', (e) => { if (e.target.closest('.send, #sendBtn, [data-send]')) clearDraft(); }, true);
    const d = ls.get(curKey, ''); if (d && !ta.value){ ta.value = d; ta.dispatchEvent(new Event('input', { bubbles: true })); }
    upd();
  }

  /* 5 offline banner */
  function net(on){ let b = $('#lzxNet'); if (!b){ b = document.createElement('div'); b.id = 'lzxNet'; b.className = 'lzx-net'; b.setAttribute('role', 'status'); document.body.appendChild(b); }
    b.textContent = on ? T('✓ Back online', '✓ חזרת לרשת') : T('⚠ You are offline — messages will send when the connection returns', '⚠ אין חיבור לרשת — ההודעות יישלחו כשהחיבור יחזור');
    b.className = 'lzx-net show ' + (on ? 'ok' : 'off'); clearTimeout(b._t); if (on) b._t = setTimeout(() => b.classList.remove('show'), 2600); }
  addEventListener('offline', () => net(false)); addEventListener('online', () => net(true));

  /* 6 reading progress + 9 jump to answer start + 12 time on hover */
  function wireScroll(){
    const box = $('#messages'); if (!box || box.dataset.lzx) return; box.dataset.lzx = '1';
    const sc = box.closest('.chat-scroll, .messages-wrap, main') || box.parentElement;
    const bar = document.createElement('div'); bar.className = 'lzx-progress'; document.body.appendChild(bar);
    const jump = document.createElement('button'); jump.type = 'button'; jump.className = 'lzx-jump'; jump.textContent = T('↑ Start of answer', '↑ לתחילת התשובה'); document.body.appendChild(jump);
    let target = null;
    const onScroll = () => {
      const b = [...box.querySelectorAll('.msg.bot')].pop(); if (!b){ bar.style.transform = 'scaleX(0)'; jump.classList.remove('on'); return; }
      const r = b.getBoundingClientRect(), vh = innerHeight; const long = r.height > vh * 1.2;
      const p = long ? Math.max(0, Math.min(1, (vh * 0.5 - r.top) / Math.max(1, r.height - vh * 0.5))) : 0;
      bar.style.transform = `scaleX(${p.toFixed(3)})`; bar.classList.toggle('on', long && p > 0 && p < 1);
      target = b; jump.classList.toggle('on', long && r.top < -vh * 0.6 && r.bottom > vh * 0.3);
    };
    jump.onclick = () => target && target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    (sc || window).addEventListener('scroll', onScroll, { passive: true, capture: true }); addEventListener('scroll', onScroll, { passive: true, capture: true }); setInterval(onScroll, 1200);
    box.addEventListener('mouseover', (e) => { const row = e.target.closest('.msg[data-id]'); if (!row || row.title) return; try {
      const m = (App.state.current.messages || []).find(x => x.id === row.dataset.id); if (m && m.ts) row.title = new Date(m.ts).toLocaleString(he() ? 'he-IL' : undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch(_){} });
  }

  function boot(){ try { applySize(); if (ls.get('lz.x50.focus', '0') === '1') document.body.classList.add('lzx-focus'); wireComposer(); wireScroll(); } catch(_e){} }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 400)); else setTimeout(boot, 400);
  setTimeout(boot, 2500);
  window.LZExtras50 = { shortcuts, find, copyLast, bump, focusMode, net };
})();
