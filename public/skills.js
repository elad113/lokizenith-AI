/* Skills (BUI-4, 2026-11-26): floating panel in the chat composer.
 * Library = public skills from everyone · My skills = yours, each with an on/off switch.
 * "+" switches the panel to the editor (name, instructions, publish publicly). Active skills are
 * applied server-side to every chat message. */
(function(){
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const lang = () => { try { return (window.App && App.settings && App.settings().lang) || document.documentElement.lang || 'en'; } catch(_) { return 'en'; } };
  const HE = {
    'Skills':'סקילים','Library':'ספרייה','My skills':'הסקילים שלי','Search skills':'חיפוש סקילים','New skill':'סקיל חדש','Edit skill':'עריכת סקיל',
    'Name':'שם','What should the AI do?':'מה ה-AI צריך לעשות?','Publish publicly':'פרסום ציבורי','Anyone can find it in the Skill Library':'כל אחד יוכל למצוא אותו בספריית הסקילים',
    'Save skill':'שמירת סקיל','Cancel':'ביטול','Delete':'מחיקה','Add':'הוספה','Added':'נוסף','Remove':'הסרה','Public':'ציבורי','From library':'מהספרייה','yours':'שלך',
    'Active skills apply to every message you send.':'סקילים פעילים חלים על כל הודעה שתשלח.','Sign in to create and use skills.':'התחבר כדי ליצור ולהשתמש בסקילים.',
    'No public skills yet.':'עדיין אין סקילים ציבוריים.','Be the first — tap + and publish one.':'היה הראשון — לחץ + ופרסם אחד.',
    'You have no skills yet.':'עדיין אין לך סקילים.','Create a skill':'יצירת סקיל','Add from the library or tap + to write your own.':'הוסף מהספרייה או לחץ + כדי לכתוב משלך.',
    'Saved':'נשמר','Skill on':'הסקיל הופעל','Skill off':'הסקיל כובה','Added to My skills':'נוסף לסקילים שלי','Deleted':'נמחק','uses':'שימושים','by':'מאת','active':'פעילים',
    'Starters:':'דוגמאות:','Delete this skill?':'למחוק את הסקיל?','Remove this skill from the public library?':'להסיר את הסקיל מהספרייה הציבורית?'
  };
  const t = (s) => (lang() === 'he' && HE[s]) ? HE[s] : s;
  const toast = (m, k) => { try { App.toast(m, k || 'ok'); } catch(_) {} };
  const headers = () => { const h = {'Content-Type':'application/json'}; try { const tok = localStorage.getItem('lz.authToken'); if (tok) h['x-lz-token'] = tok; } catch(_) {} return h; };
  async function api(path, method, body){
    const r = await fetch(path, { method: method || 'GET', headers: headers(), body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    let j = null; try { j = await r.json(); } catch(_) {}
    if (!r.ok) { const e = new Error((j && j.error) || 'Something went wrong'); e.status = r.status; throw e; }
    return j;
  }
  const signedIn = () => { try { return !!localStorage.getItem('lz.authToken'); } catch(_) { return false; } };

  const STARTERS = [
    { icon:'🧑‍🏫', name:'Explain like a teacher', content:'Explain things step by step like a patient teacher. Start with the big idea in one sentence, then the steps, then a tiny example. End with one quick question that checks I understood.' },
    { icon:'⚡', name:'Short answers', content:'Answer in at most 4 short bullet points unless I ask for more. No intro, no outro.' },
    { icon:'🧑‍💻', name:'Senior code reviewer', content:'When I share code, review it like a senior engineer: list bugs first (with line references), then security issues, then performance, then style. Give the fixed code at the end.' },
    { icon:'🇮🇱', name:'Always Hebrew', content:'Always answer in Hebrew, even if I write in English. Keep technical terms in English in parentheses.' },
  ];

  const ICON = '<svg viewBox="0 0 24 24"><path d="M12 2l2.4 5.6L20 10l-5.6 2.4L12 18l-2.4-5.6L4 10l5.6-2.4z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/></svg>';
  const state = { data: null, tab: 'library', view: 'list', q: '', editing: null, busy: false };
  let pop = null, backdrop = null, btn = null;

  function activeCount(){ return ((state.data && state.data.mine) || []).filter((s) => s.enabled).length; }
  function updateBadge(){
    if (!btn) return;
    const n = activeCount();
    const b = btn.querySelector('.sk-count');
    if (b) { b.textContent = String(n); b.hidden = !n; }
    btn.title = n ? `${t('Skills')} · ${n} ${t('active')}` : t('Skills');
  }
  async function load(){
    try { state.data = await api('/api/skills'); } catch(_) { state.data = state.data || { mine: [], library: [], limits: { nameMax: 60, contentMax: 4000 } }; }
    updateBadge();
    return state.data;
  }

  function place(){
    if (!pop || !btn) return;
    if (window.matchMedia('(max-width:640px)').matches) { pop.style.left = pop.style.top = pop.style.right = pop.style.bottom = ''; return; }
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth || 440;
    let left = Math.min(window.innerWidth - w - 10, Math.max(10, r.right - w + 20));
    pop.style.left = left + 'px';
    pop.style.right = 'auto';
    pop.style.top = 'auto';
    pop.style.bottom = Math.max(10, window.innerHeight - r.top + 10) + 'px';
  }

  function itemMine(s){
    return `<div class="sk-item ${s.enabled ? 'on' : ''}" data-id="${esc(s.id)}">
      <div class="sk-ico">${esc(s.icon || '✨')}</div>
      <div class="sk-main" data-edit="${esc(s.id)}" role="button" tabindex="0">
        <div class="sk-name">${esc(s.name)} ${s.public ? `<span class="sk-badge pub">${t('Public')}</span>` : ''}${s.fromLibraryId ? `<span class="sk-badge">${t('From library')}</span>` : ''}</div>
        <div class="sk-desc">${esc(s.content)}</div>
      </div>
      <div class="sk-actions"><button type="button" class="sk-switch ${s.enabled ? 'on' : ''}" role="switch" aria-checked="${s.enabled}" data-toggle="${esc(s.id)}" aria-label="${esc(s.name)}"></button></div>
    </div>`;
  }
  function itemLib(s, isAdmin){
    const act = s.mine ? `<span class="sk-mini done">${t('yours')}</span>` : s.added ? `<span class="sk-mini done">✓ ${t('Added')}</span>` : `<button type="button" class="sk-mini" data-add="${esc(s.id)}">＋ ${t('Add')}</button>`;
    return `<div class="sk-item" data-lib="${esc(s.id)}">
      <div class="sk-ico">${esc(s.icon || '✨')}</div>
      <div class="sk-main">
        <div class="sk-name">${esc(s.name)}</div>
        <div class="sk-desc">${esc(s.content)}</div>
        <div class="sk-meta">${t('by')} ${esc(s.author || 'Lokizenith')} · ${s.uses || 0} ${t('uses')}</div>
      </div>
      <div class="sk-actions">${act}${isAdmin ? `<button type="button" class="sk-mini danger" data-adminrm="${esc(s.id)}" title="${t('Remove')}">✕</button>` : ''}</div>
    </div>`;
  }

  function renderList(){
    const d = state.data || { mine: [], library: [] };
    const q = state.q.trim().toLowerCase();
    const match = (s) => !q || (s.name + ' ' + s.content).toLowerCase().includes(q);
    const mine = (d.mine || []).filter(match);
    const lib = (d.library || []).filter(match);
    let body = '';
    if (state.tab === 'library') {
      body = lib.length ? lib.map((s) => itemLib(s, d.isAdmin)).join('')
        : `<div class="sk-empty"><div class="big">📚</div>${t('No public skills yet.')}<br>${t('Be the first — tap + and publish one.')}</div>`;
    } else {
      if (!signedIn()) body = `<div class="sk-empty"><div class="big">🔐</div>${t('Sign in to create and use skills.')}</div>`;
      else body = mine.length ? mine.map(itemMine).join('')
        : `<div class="sk-empty"><div class="big">✨</div>${t('You have no skills yet.')}<br>${t('Add from the library or tap + to write your own.')}<br><button type="button" class="sk-mini" data-new="1">＋ ${t('Create a skill')}</button></div>`;
    }
    pop.innerHTML = `
      <div class="sk-head"><h3><span class="sk-logo">${ICON}</span>${t('Skills')}</h3>
        <button type="button" class="sk-iconbtn sk-plus" data-new="1" aria-label="${t('New skill')}" title="${t('New skill')}">+</button>
        <button type="button" class="sk-iconbtn" data-close="1" aria-label="Close">✕</button></div>
      <div class="sk-tabs" role="tablist">
        <button type="button" class="sk-tab ${state.tab === 'library' ? 'on' : ''}" data-tab="library" role="tab">📚 ${t('Library')} <b>${(d.library || []).length}</b></button>
        <button type="button" class="sk-tab ${state.tab === 'mine' ? 'on' : ''}" data-tab="mine" role="tab">⭐ ${t('My skills')} <b>${(d.mine || []).length}</b></button>
      </div>
      <div class="sk-search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" placeholder="${t('Search skills')}" value="${esc(state.q)}" aria-label="${t('Search skills')}"></div>
      <div class="sk-body">${body}</div>
      <div class="sk-foot"><span class="dot"></span>${activeCount()} ${t('active')} · ${t('Active skills apply to every message you send.')}</div>`;
    const inp = $('.sk-search input', pop);
    inp.oninput = () => { state.q = inp.value; const pos = inp.selectionStart; renderList(); const n = $('.sk-search input', pop); n.focus(); try { n.setSelectionRange(pos, pos); } catch(_) {} };
  }

  function renderEditor(){
    const d = state.data || { limits: {} };
    const s = state.editing || { name: '', content: '', icon: '✨', public: false, enabled: true };
    const lim = d.limits || {};
    pop.innerHTML = `
      <div class="sk-head"><button type="button" class="sk-iconbtn" data-back="1" aria-label="Back">‹</button><h3>${s.id ? t('Edit skill') : t('New skill')}</h3>
        <button type="button" class="sk-iconbtn" data-close="1" aria-label="Close">✕</button></div>
      <div class="sk-body"><div class="sk-editor">
        <div class="sk-field"><label>${t('Name')}</label><div class="sk-row">
          <input class="sk-emoji" maxlength="4" value="${esc(s.icon || '✨')}" aria-label="Icon">
          <input class="sk-name-in" maxlength="${lim.nameMax || 60}" placeholder="e.g. Friendly math tutor" value="${esc(s.name)}"></div></div>
        <div class="sk-field"><label>${t('What should the AI do?')}</label>
          <textarea class="sk-content-in" maxlength="${lim.contentMax || 4000}" placeholder="Write the instructions in plain words. Example: Always explain with a real-life example and finish with a 1-line summary.">${esc(s.content)}</textarea>
          <div class="sk-count-hint"><span class="sk-cc">${(s.content || '').length}</span> / ${lim.contentMax || 4000}</div></div>
        ${s.id ? '' : `<div class="sk-templates"><span class="sk-meta" style="margin:4px 4px 0 0">${t('Starters:')}</span>${STARTERS.map((x, i) => `<button type="button" data-starter="${i}">${esc(x.icon)} ${esc(x.name)}</button>`).join('')}</div>`}
        <div class="sk-toggle-row"><div class="t"><b>🌍 ${t('Publish publicly')}</b><span>${t('Anyone can find it in the Skill Library')}</span></div>
          <button type="button" class="sk-switch ${s.public ? 'on' : ''}" role="switch" aria-checked="${!!s.public}" data-pub="1" aria-label="${t('Publish publicly')}"></button></div>
        <div class="sk-err" aria-live="polite"></div>
      </div></div>
      <div class="sk-edfoot">
        ${s.id ? `<button type="button" class="sk-cancel" data-del="${esc(s.id)}" style="color:#ff9fb2">${t('Delete')}</button>` : `<button type="button" class="sk-cancel" data-back="1">${t('Cancel')}</button>`}
        <button type="button" class="sk-save">${t('Save skill')}</button></div>`;
    const ta = $('.sk-content-in', pop), nm = $('.sk-name-in', pop), cc = $('.sk-cc', pop), save = $('.sk-save', pop);
    const upd = () => { cc.textContent = ta.value.length; save.disabled = !nm.value.trim() || !ta.value.trim(); };
    ta.oninput = upd; nm.oninput = upd; upd();
    setTimeout(() => (s.id ? ta : nm).focus(), 30);
  }

  function render(){ if (!pop) return; state.view === 'editor' ? renderEditor() : renderList(); place(); }

  async function onClick(e){
    const el = e.target.closest('button,[data-edit]');
    if (!el || !pop.contains(el)) return;
    const ds = el.dataset;
    try {
      if (ds.close) return close();
      if (ds.tab) { state.tab = ds.tab; return render(); }
      if (ds.new) {
        if (!signedIn()) { toast(t('Sign in to create and use skills.'), 'info'); try { window.LZ && LZ.openAuth && LZ.openAuth(); } catch(_) {} return; }
        state.editing = null; state.view = 'editor'; return render();
      }
      if (ds.back) { state.view = 'list'; return render(); }
      if (ds.edit) { const s = (state.data.mine || []).find((x) => x.id === ds.edit); if (s) { state.editing = Object.assign({}, s); state.view = 'editor'; render(); } return; }
      if (ds.starter != null) { const x = STARTERS[+ds.starter]; $('.sk-name-in', pop).value = x.name; $('.sk-content-in', pop).value = x.content; $('.sk-emoji', pop).value = x.icon; $('.sk-content-in', pop).dispatchEvent(new Event('input')); return; }
      if (ds.pub) { el.classList.toggle('on'); el.setAttribute('aria-checked', el.classList.contains('on')); return; }
      if (ds.toggle) {
        const s = (state.data.mine || []).find((x) => x.id === ds.toggle);
        const next = !(s && s.enabled);
        el.classList.toggle('on', next);
        state.data = await api('/api/skills/' + encodeURIComponent(ds.toggle) + '/toggle', 'POST', { enabled: next });
        updateBadge(); render(); toast(next ? '✨ ' + t('Skill on') : t('Skill off'), next ? 'ok' : 'info');
        return;
      }
      if (ds.add) {
        if (!signedIn()) { toast(t('Sign in to create and use skills.'), 'info'); return; }
        state.data = await api('/api/skills/library/' + encodeURIComponent(ds.add) + '/add', 'POST', {});
        updateBadge(); render(); toast(t('Added to My skills'));
        return;
      }
      if (ds.adminrm) {
        if (!confirm(t('Remove this skill from the public library?'))) return;
        state.data = await api('/api/admin2/skills/library/' + encodeURIComponent(ds.adminrm), 'DELETE');
        render(); return;
      }
      if (ds.del) {
        if (!confirm(t('Delete this skill?'))) return;
        state.data = await api('/api/skills/' + encodeURIComponent(ds.del), 'DELETE');
        state.view = 'list'; state.tab = 'mine'; updateBadge(); render(); toast(t('Deleted'), 'info');
        return;
      }
      if (el.classList.contains('sk-save')) {
        if (state.busy) return;
        state.busy = true; el.disabled = true;
        const body = {
          id: state.editing && state.editing.id,
          icon: $('.sk-emoji', pop).value.trim() || '✨',
          name: $('.sk-name-in', pop).value.trim(),
          content: $('.sk-content-in', pop).value.trim(),
          public: $('[data-pub]', pop).classList.contains('on'),
          enabled: state.editing ? state.editing.enabled : true,
        };
        try {
          state.data = await api('/api/skills', 'POST', body);
          state.view = 'list'; state.tab = 'mine'; updateBadge(); render(); toast(t('Saved'));
        } catch (err) { const box = $('.sk-err', pop); if (box) box.textContent = err.message; el.disabled = false; }
        finally { state.busy = false; }
      }
    } catch (err) { toast(err.message || 'Something went wrong', 'err'); }
  }

  function open(){
    if (!pop) {
      backdrop = document.createElement('div'); backdrop.className = 'sk-backdrop'; backdrop.onclick = close;
      pop = document.createElement('div'); pop.className = 'sk-pop'; pop.id = 'skillsPanel'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Skills');
      pop.addEventListener('click', onClick);
      pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset && e.target.dataset.edit) onClick(e); });
      document.body.appendChild(backdrop); document.body.appendChild(pop);
    }
    backdrop.hidden = false; pop.hidden = false;
    state.view = 'list';
    if (!state.data) state.tab = 'library';
    render();
    load().then(() => { if (pop && !pop.hidden && state.view === 'list') render(); });
    btn && btn.setAttribute('aria-expanded', 'true');
  }
  function close(){ if (pop) pop.hidden = true; if (backdrop) backdrop.hidden = true; btn && btn.setAttribute('aria-expanded', 'false'); }
  function toggle(){ (pop && !pop.hidden) ? close() : open(); }

  function init(){
    btn = document.getElementById('skillsBtn');
    if (!btn) return;
    btn.innerHTML = ICON + '<span class="sk-count" hidden>0</span>';
    btn.addEventListener('click', (e) => { e.preventDefault(); toggle(); });
    window.addEventListener('resize', () => { if (pop && !pop.hidden) place(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop && !pop.hidden) close(); });
    // refresh the badge after sign-in/out
    window.addEventListener('storage', (e) => { if (e.key === 'lz.authToken') load(); });
    setTimeout(load, 1200);
  }
  window.LZSkills = { open, close, reload: load };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
