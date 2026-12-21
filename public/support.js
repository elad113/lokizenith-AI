/* Lokizenith Support — tickets, statuses, and in-site conversation. */
(function(){
  'use strict';
  const STATUS_LABEL = { open:'Open', awaiting_reply:'Awaiting reply', answered:'Answered', closed:'Closed' };
  let mailHint = { hasConfirmedEmail: true };

  function applyMailHint(j){
    if (j && typeof j.hasConfirmedEmail === 'boolean') mailHint.hasConfirmedEmail = j.hasConfirmedEmail;
  }

  function openAccountSettings(){
    const modal = document.getElementById('lzSupportModal');
    if (modal) modal.hidden = true;
    const btn = document.getElementById('openSettings');
    if (btn) btn.click();
    else if (window.App) { window.App.renderSettings?.(); window.App.openModal?.('settings'); }
    setTimeout(() => {
      const el = document.getElementById('accountSecurity25');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 250);
  }

  function mailNoteHtml(){
    if (mailHint.hasConfirmedEmail) return '';
    return `<div class="lz-support-mail-note" role="status">Add and confirm an email in <button type="button" class="lz-support-mail-link" data-open-account>Settings → Account</button> so we can also email you about this ticket. Your tickets still work here on the site.</div>`;
  }

  function bindMailNote(root){
    root.querySelector('[data-open-account]')?.addEventListener('click', openAccountSettings);
  }

  function $(s, r){ return (r||document).querySelector(s); }
  function token(){ return localStorage.getItem('lz.authToken') || ''; }
  function headers(){
    const h = { 'Content-Type':'application/json' };
    const t = token();
    if (t) h['x-lz-token'] = t;
    return h;
  }
  function esc(s){ return String(s||'').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
  function when(ts){ try { return new Date(ts).toLocaleString(); } catch { return ''; } }

  async function api(path, opts){
    const r = await fetch(path, Object.assign({ headers: headers() }, opts||{}));
    const j = await r.json().catch(()=>({}));
    if (!r.ok) throw new Error(j.error || 'Request failed');
    return j;
  }

  function ensureModal(){
    let el = $('#lzSupportModal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'lzSupportModal';
    el.className = 'lz-support-overlay';
    el.hidden = true;
    el.innerHTML = `<div class="lz-support-card" role="dialog" aria-modal="true" aria-labelledby="lzSupportTitle">
      <div class="lz-support-head">
        <div>
          <h2 id="lzSupportTitle">Support</h2>
          <p>Talk to Lokizenith Support. Tickets stay here, and you can close them anytime.</p>
        </div>
        <button type="button" class="lz-support-x" id="lzSupportClose" aria-label="Close">✕</button>
      </div>
      <div class="lz-support-tabs">
        <button type="button" class="on" data-tab="new">New ticket</button>
        <button type="button" data-tab="mine">My tickets</button>
        <button type="button" data-tab="admin" id="lzSupportAdminTab" hidden>Inbox</button>
      </div>
      <div class="lz-support-body" id="lzSupportBody"></div>
    </div>`;
    document.body.appendChild(el);
    $('#lzSupportClose', el).onclick = () => { el.hidden = true; };
    el.addEventListener('click', (e) => { if (e.target === el) el.hidden = true; });
    el.querySelectorAll('.lz-support-tabs button').forEach((btn) => {
      btn.onclick = () => {
        el.querySelectorAll('.lz-support-tabs button').forEach((b) => b.classList.toggle('on', b === btn));
        showTab(btn.dataset.tab);
      };
    });
    return el;
  }

  let catalog = null;
  let selected = { category:'', problem:'' };
  let openTicketId = null;

  async function loadCatalog(){
    if (catalog) return catalog;
    const j = await api('/api/support/catalog');
    catalog = j.catalog || [];
    return catalog;
  }

  function showTab(tab){
    const body = $('#lzSupportBody');
    if (tab === 'mine') return renderMine(body);
    if (tab === 'admin') return renderAdmin(body);
    return renderNew(body);
  }

  async function renderNew(body){
    const signed = !!token() && window.LZAuth?.getUser?.();
    if (!signed){
      body.innerHTML = `<div class="lz-support-empty">Sign in to open a support ticket.</div>
        <button type="button" class="btn-primary" id="lzSupSignIn">Sign in</button>`;
      $('#lzSupSignIn', body).onclick = () => { $('#lzSupportModal').hidden = true; window.LZAuth?.openAuth?.('login'); };
      return;
    }
    try { applyMailHint(await api('/api/support/tickets')); } catch(_){}
    const cats = await loadCatalog();
    const cat = cats.find((c) => c.id === selected.category) || cats[0];
    if (!selected.category && cat) selected.category = cat.id;
    body.innerHTML = `${mailNoteHtml()}<label>Category</label>
      <div class="lz-support-pills" id="lzSupCats">${cats.map((c) => `<button type="button" class="${c.id===selected.category?'on':''}" data-cat="${esc(c.id)}">${esc(c.label)}</button>`).join('')}</div>
      <label>What's going on?</label>
      <div class="lz-support-pills" id="lzSupProblems">${(cat?.problems||[]).map((p) => `<button type="button" class="${p===selected.problem?'on':''}" data-prob="${esc(p)}">${esc(p)}</button>`).join('')}</div>
      <label for="lzSupMsg">Your explanation</label>
      <textarea id="lzSupMsg" rows="5" maxlength="4000" placeholder="Tell us what happened, and anything we should know."></textarea>
      <button type="button" class="btn-primary" id="lzSupSend">Send ticket</button>
      <p class="lz-support-note" id="lzSupNote"></p>`;
    bindMailNote(body);
    body.querySelectorAll('#lzSupCats button').forEach((b) => b.onclick = () => { selected.category = b.dataset.cat; selected.problem = ''; renderNew(body); });
    body.querySelectorAll('#lzSupProblems button').forEach((b) => b.onclick = () => {
      selected.problem = b.dataset.prob;
      body.querySelectorAll('#lzSupProblems button').forEach((x) => x.classList.toggle('on', x === b));
    });
    $('#lzSupSend', body).onclick = async () => {
      const note = $('#lzSupNote', body);
      try {
        const j = await api('/api/support/tickets', { method:'POST', body: JSON.stringify({ category: selected.category, problem: selected.problem, message: $('#lzSupMsg', body).value }) });
        applyMailHint(j);
        openTicketId = j.ticket.id;
        document.querySelector('.lz-support-tabs [data-tab="mine"]').click();
        if (window.App?.toast) App.toast('Ticket ' + j.ticket.id + ' opened', 'ok');
      } catch (err) { note.textContent = err.message || 'Could not send the ticket.'; }
    };
  }

  function ticketList(items, admin){
    if (!items.length) return `<div class="lz-support-empty">No tickets yet.</div>`;
    return `<div class="lz-support-list">${items.map((t) => `
      <button type="button" class="lz-support-item" data-id="${esc(t.id)}">
        <div>
          <b>${esc(t.id)}</b>
          <small>${esc(t.problem)}${admin && t.username ? ' · @' + esc(t.username) : ''}</small>
        </div>
        <span class="lz-sup-tag ${esc(t.status)}">${esc(STATUS_LABEL[t.status] || t.status)}</span>
      </button>`).join('')}</div>`;
  }

  function threadHtml(t, admin){
    return `<div class="lz-support-thread">
      <div class="lz-support-thread-head">
        <button type="button" class="lz-sup-back" data-back>← All tickets</button>
        <div>
          <b>${esc(t.id)}</b>
          <small>${esc(t.category)} · ${esc(t.problem)}</small>
        </div>
        <span class="lz-sup-tag ${esc(t.status)}">${esc(STATUS_LABEL[t.status] || t.status)}</span>
      </div>
      <div class="lz-support-msgs">${(t.messages||[]).map((m) => `
        <div class="lz-sup-msg ${esc(m.from)}">
          <div class="lz-sup-who">${esc(m.name)} · ${esc(when(m.at))}</div>
          <div class="lz-sup-text">${esc(m.text)}</div>
        </div>`).join('')}</div>
      ${t.status==='closed' ? `<p class="lz-support-note">This ticket is closed.</p>` : `
        <p class="lz-support-note">You can also reply to the ticket email — it shows up here at the same time.</p>
        <textarea id="lzSupReply" rows="3" maxlength="4000" placeholder="Write a reply…"></textarea>
        <div class="lz-support-actions">
          <button type="button" class="btn-primary" id="lzSupReplyBtn">Send reply</button>
          <button type="button" class="btn-ghost" id="lzSupCloseBtn">Close ticket</button>
        </div>`}
    </div>`;
  }

  async function renderMine(body, ticketId){
    const signed = !!token() && window.LZAuth?.getUser?.();
    if (!signed){ body.innerHTML = `<div class="lz-support-empty">Sign in to see your tickets.</div>`; return; }
    try {
      const j = await api('/api/support/tickets');
      applyMailHint(j);
      const adminTab = $('#lzSupportAdminTab');
      if (adminTab) adminTab.hidden = !j.isAdmin;
      const id = ticketId || openTicketId;
      const t = id && (j.tickets||[]).find((x) => x.id === id);
      if (t){
        openTicketId = t.id;
        body.innerHTML = mailNoteHtml() + threadHtml(t, false);
        bindMailNote(body);
        const back = body.querySelector('[data-back]');
        if (back) back.onclick = () => { openTicketId = null; renderMine(body); };
        const reply = $('#lzSupReplyBtn', body);
        if (reply) reply.onclick = async () => {
          try {
            await api('/api/support/tickets/' + encodeURIComponent(t.id) + '/reply', { method:'POST', body: JSON.stringify({ message: $('#lzSupReply', body).value }) });
            renderMine(body, t.id);
          } catch (err) { if (window.App?.toast) App.toast(err.message, 'err'); }
        };
        const close = $('#lzSupCloseBtn', body);
        if (close) close.onclick = async () => {
          try {
            await api('/api/support/tickets/' + encodeURIComponent(t.id) + '/close', { method:'POST' });
            renderMine(body, t.id);
          } catch (err) { if (window.App?.toast) App.toast(err.message, 'err'); }
        };
        return;
      }
      body.innerHTML = mailNoteHtml() + ticketList(j.tickets || [], false);
      bindMailNote(body);
      body.querySelectorAll('.lz-support-item').forEach((b) => b.onclick = () => renderMine(body, b.dataset.id));
    } catch (err) {
      body.innerHTML = `<div class="lz-support-empty">${esc(err.message)}</div>`;
    }
  }

  async function renderAdmin(body, ticketId){
    try {
      const j = await api('/api/support/tickets?all=1');
      if (!j.isAdmin){ body.innerHTML = `<div class="lz-support-empty">Admin inbox is only for the site team.</div>`; return; }
      const t = ticketId && (j.tickets||[]).find((x) => x.id === ticketId);
      if (t){
        body.innerHTML = threadHtml(t, true);
        const back = body.querySelector('[data-back]');
        if (back) back.onclick = () => renderAdmin(body);
        const reply = $('#lzSupReplyBtn', body);
        if (reply) reply.onclick = async () => {
          try {
            await api('/api/admin/support/' + encodeURIComponent(t.id) + '/reply', { method:'POST', body: JSON.stringify({ message: $('#lzSupReply', body).value }) });
            renderAdmin(body, t.id);
          } catch (err) { if (window.App?.toast) App.toast(err.message, 'err'); }
        };
        const close = $('#lzSupCloseBtn', body);
        if (close) close.onclick = async () => {
          try {
            await api('/api/support/tickets/' + encodeURIComponent(t.id) + '/close', { method:'POST' });
            renderAdmin(body, t.id);
          } catch (err) { if (window.App?.toast) App.toast(err.message, 'err'); }
        };
        return;
      }
      body.innerHTML = ticketList(j.tickets || [], true);
      body.querySelectorAll('.lz-support-item').forEach((b) => b.onclick = () => renderAdmin(body, b.dataset.id));
    } catch (err) {
      body.innerHTML = `<div class="lz-support-empty">${esc(err.message)}</div>`;
    }
  }

  function open(tab){
    const el = ensureModal();
    el.hidden = false;
    const user = window.LZAuth?.getUser?.();
    const adminTab = $('#lzSupportAdminTab', el);
    if (adminTab) adminTab.hidden = !(user && (user.isAdmin || user.isRootAdmin));
    const want = tab || 'new';
    el.querySelectorAll('.lz-support-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === want));
    showTab(want);
  }

  window.LZSupport = { open };

  function boot(){
    document.getElementById('openSupportBtn')?.addEventListener('click', () => open('new'));
    if (/#support=?/.test(location.hash)) open('mine');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
