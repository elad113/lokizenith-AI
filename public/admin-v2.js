/* Lokizenith Admin v2 (BUI-31): phone-first admin panel. All actions are validated server-side. */
(function(){
  'use strict';
  if (window.LZAdmin2) return;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const S = { open: false, tab: 'dash', users: [], usersAt: 0, health: null, overview: null, tickets: [], q: '', f: {plan: 'all', role: 'all', status: 'all', email: 'all'}, sort: 'active', page: 1, per: 30, known: new Set(), fresh: new Set(), timers: [], ticket: null, auditQ: '', sel: new Set(), selMode: false };
  const TABS = [
    ['dash', 'Dashboard', '<path d="M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z"/>'],
    ['analytics', 'Analytics', '<path d="M4 19h16v2H2V3h2zm3-3V9h3v7zm5 0V5h3v11zm5 0v-5h3v5z"/>'],
    ['users', 'Users', '<path d="M16 11a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm0 2c-2.7 0-8 1.3-8 4v3h8v-3c0-1 .4-2 1.2-2.8A12 12 0 0 0 8 13zm8 0c-2.7 0-8 1.3-8 4v3h16v-3c0-2.7-5.3-4-8-4z"/>'],
    ['chats', 'Chats', '<path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2zm3 5v2h10V9zm0 4v2h7v-2z" transform="translate(-1 -1)"/>'],
    ['support', 'Support', '<path d="M12 2a9 9 0 0 0-9 9v6a3 3 0 0 0 3 3h2v-8H5v-1a7 7 0 0 1 14 0v1h-3v8h3v1h-6v2h6a2 2 0 0 0 2-2v-9a9 9 0 0 0-9-9z"/>'],
    ['popups', 'Pop ups', '<path d="M2 3h20v16H6l-4 3V3zm2 2v11h16V5H4zm3 3h10v2H7zm0 4h6v2H7z"/>'],
    ['broadcast', 'Broadcast', '<path d="M3 10v4a1 1 0 0 0 1 1h3l5 4V5L7 9H4a1 1 0 0 0-1 1zm13.5 2A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/>'],
    ['api', 'API', '<path d="M7 14a2 2 0 1 1 2-2 2 2 0 0 1-2 2zm5.6-4A6 6 0 1 0 12.6 14H17v4h4v-4h2v-4z"/>'],
    ['calls', 'API Calls', '<path d="M3 5h18v2H3zm0 6h12v2H3zm0 6h18v2H3zm15-6.5 4 2.5-4 2.5z"/>'],
    ['providers', 'AI Providers', '<path d="M12 2 3 6.5v5c0 5 3.8 9.7 9 10.5 5.2-.8 9-5.5 9-10.5v-5zm-1 14-4-4 1.4-1.4L11 13.2l5.6-5.6L18 9z"/>'],
    ['knowledge', 'Knowledge', '<path d="M12 3 1 9l11 6 9-4.9V17h2V9zm-7 9.2V16l7 4 7-4v-3.8L12 16z"/>'],
    ['limits', 'Limits', '<path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8zm1-13h-2v6l5.2 3.1 1-1.6-4.2-2.5z"/>'],
    ['controls', 'Controls', '<path d="M3 17v2h6v-2zm0-12v2h10V5zm10 16v-2h8v-2h-8v-2h-2v6zM7 9v2H3v2h4v2h2V9zm14 4v-2H11v2zm-6-4h2V7h4V5h-4V3h-2z"/>'],
    ['tools', 'Tools', '<path d="M22.7 19l-9.1-9.1a6.4 6.4 0 0 0-8.3-8.3l4.3 4.3-3 3-4.3-4.3a6.4 6.4 0 0 0 8.3 8.3l9.1 9.1a1 1 0 0 0 1.4 0l1.6-1.6a1 1 0 0 0 0-1.4z"/>'],
    ['system', 'System', '<path d="M4 4h16v6H4zm0 10h16v6H4zm3-8v2h2V6zm0 10v2h2v-2z"/>'],
    ['audit', 'Audit', '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm-1 7V3.5L18.5 9zM8 13h8v2H8zm0 4h8v2H8z"/>']
  ];
  /* BUI-18: extra pages register through window.LZAdminTabs = [[id, label, iconPath, afterId], ...] (loaded before this file) */
  (window.LZAdminTabs || []).forEach(([id, label, path, after]) => { if (TABS.some(t => t[0] === id)) return; const i = TABS.findIndex(t => t[0] === after); TABS.splice(i >= 0 ? i + 1 : TABS.length, 0, [id, label, path]); });
  const svg = (p, s = 22) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="currentColor" aria-hidden="true">${p}</svg>`;

  function token(){ try { return (window.LZAuth && LZAuth.getToken && LZAuth.getToken()) || localStorage.getItem('lz.authToken') || ''; } catch(_){ return ''; } }
  async function api(url, opts = {}){
    const headers = Object.assign({'Content-Type': 'application/json'}, opts.headers || {});
    const t = token(); if (t) headers['x-lz-token'] = t;
    const r = await fetch(url, Object.assign({cache: 'no-store'}, opts, {headers, body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body}));
    let j = {}; try { j = await r.json(); } catch(_){}
    if (!r.ok || j.ok === false){ const e = new Error(j.error || j.message || ('HTTP ' + r.status)); e.status = r.status; throw e; }
    return j;
  }
  const post = (url, body) => api(url, {method: 'POST', body: body || {}});

  /* ---------- helpers ---------- */
  function ago(ts){
    if (!ts) return '—';
    const d = Date.now() - ts; if (d < 45e3) return 'now';
    const m = Math.round(d / 6e4); if (m < 60) return m + 'm ago';
    const h = Math.round(m / 60); if (h < 24) return h + 'h ago';
    const dd = Math.round(h / 24); if (dd < 30) return dd + 'd ago';
    return new Date(ts).toLocaleDateString();
  }
  function fmtDate(ts){ if (!ts) return '—'; try { return new Date(ts).toLocaleString([], {timeZone: 'Asia/Jerusalem', dateStyle: 'medium', timeStyle: 'short'}); } catch(_){ return new Date(ts).toLocaleString(); } }
  function num(n){ return (Number(n) || 0).toLocaleString(); }
  function hue(s){ let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
  function avatar(u, size = 42){
    const ini = esc((u.displayName || u.username || '?').trim().charAt(0).toUpperCase());
    const bg = `hsl(${hue(u.username)} 70% 42%)`;
    const img = u.avatarUrl && /^(https?:|data:image\/)/.test(u.avatarUrl) ? `<img src="${esc(u.avatarUrl)}" alt="" loading="lazy" onerror="this.remove()">` : '';
    return `<span class="a2-av" style="--s:${size}px;background:${bg}">${ini}${img}${u.online ? '<i class="a2-dot"></i>' : ''}</span>`;
  }
  function planBadge(u){
    const p = String(u.plan || 'free').toLowerCase();
    return `<span class="a2-plan a2-plan-${esc(p)}">${esc(p === 'ultimate' ? 'Ultimate' : p === 'pro' ? 'Pro' : 'Free')}${u.planPermanent && p !== 'free' ? ' ∞' : ''}</span>`;
  }
  function chips(u){
    const c = [];
    if (u.isRootAdmin) c.push('<span class="a2-chip root">Root</span>');
    else if (u.isAdmin) c.push('<span class="a2-chip admin">Admin</span>');
    if (u.banned) c.push('<span class="a2-chip ban">Banned</span>');
    if (u.online) c.push('<span class="a2-chip on">Online</span>');
    if (u.isUnlimited) c.push('<span class="a2-chip unl">Unlimited</span>');
    if (u.hasNote) c.push('<span class="a2-chip note">Note</span>');
    return c.join('');
  }
  function toast(msg, bad){
    const t = document.createElement('div'); t.className = 'a2-toast' + (bad ? ' bad' : ''); t.setAttribute('role', 'status'); t.textContent = msg;
    ($('#lzA2') || document.body).appendChild(t); requestAnimationFrame(() => t.classList.add('in'));
    setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 300); }, 2600);
  }
  async function act(btn, fn, okMsg){
    if (btn){ if (btn.disabled) return; btn.disabled = true; btn.classList.add('busy'); }
    try { const r = await fn(); toast(okMsg || (r && (r.message || r.note)) || 'Done'); return r; }
    catch(e){ toast(e.message || 'Something went wrong', true); return null; }
    finally { if (btn){ btn.disabled = false; btn.classList.remove('busy'); } }
  }
  function confirmBox({title, body, danger, typed, okLabel}){
    return new Promise(res => {
      const m = document.createElement('div'); m.className = 'a2-confirm';
      m.innerHTML = `<div class="a2-confirm-card" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><p dir="auto">${esc(body || '')}</p>${typed ? `<label class="a2-lbl">Type <b dir="auto">${esc(typed)}</b> to confirm<input class="a2-in" autocomplete="off" spellcheck="false"></label>` : ''}<div class="a2-row end"><button class="a2-btn ghost" data-no>Cancel</button><button class="a2-btn ${danger ? 'danger' : 'pri'}" data-yes ${typed ? 'disabled' : ''}>${esc(okLabel || 'Confirm')}</button></div></div>`;
      $('#lzA2').appendChild(m); requestAnimationFrame(() => m.classList.add('in'));
      const inp = $('input', m), yes = $('[data-yes]', m);
      if (inp){ inp.oninput = () => { yes.disabled = inp.value.trim() !== typed; }; setTimeout(() => inp.focus(), 50); }
      const done = v => { m.classList.remove('in'); setTimeout(() => m.remove(), 200); res(v); };
      yes.onclick = () => done(true); $('[data-no]', m).onclick = () => done(false);
      m.onclick = e => { if (e.target === m) done(false); };
    });
  }
  const skel = (n = 6) => Array.from({length: n}, () => '<div class="a2-skel"><span></span><div><i></i><i></i></div></div>').join('');

  /* ---------- shell ---------- */
  function build(){
    if ($('#lzA2')) return;
    const root = document.createElement('div');
    root.id = 'lzA2'; root.className = 'a2'; root.hidden = true; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Admin panel');
    root.innerHTML = `
      <div class="a2-shell">
        <aside class="a2-rail"><div class="a2-brand"><span class="a2-logo">L</span><div><b>Lokizenith</b><small>Admin</small></div></div>
          <nav class="a2-nav">${TABS.map(([id, label, p]) => `<button type="button" data-tab="${id}">${svg(p)}<span>${label}</span><em class="a2-badge" data-badge="${id}" hidden></em></button>`).join('')}</nav>
        </aside>
        <main class="a2-main">
          <header class="a2-top"><div class="a2-title"><span class="a2-live"><i></i>Live</span><button type="button" class="a2-pgswitch" id="a2Switch" aria-label="Switch page" aria-haspopup="dialog"><h2 id="a2Title">Dashboard</h2><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg></button></div>
            <div class="a2-top-acts"><button type="button" class="a2-ic a2-pages-btn" id="a2Pages" title="All pages" aria-label="All pages">${svg('<path d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z"/>', 20)}</button><button type="button" class="a2-ic" id="a2Refresh" title="Refresh" aria-label="Refresh">${svg('<path d="M17.6 6.4A8 8 0 1 0 19.7 14h-2.1a6 6 0 1 1-1.4-6.2L13 11h7V4z"/>', 20)}</button>
            <button type="button" class="a2-ic" id="a2Classic" title="Classic admin tools" aria-label="Classic admin tools">${svg('<path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z"/>', 20)}</button>
            <button type="button" class="a2-ic" id="a2Close" title="Close" aria-label="Close">${svg('<path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/>', 20)}</button></div>
          </header>
          <section class="a2-view" id="a2View"></section>
        </main>
      </div>
      <div class="a2-sheet-back" id="a2Back" hidden></div>
      <div class="a2-sheet" id="a2Sheet" aria-hidden="true"><div class="a2-grab"></div><div class="a2-sheet-body" id="a2SheetBody"></div></div>`;
    document.body.appendChild(root);
    root.addEventListener('click', e => {
      const tb = e.target.closest('[data-tab]'); if (tb){ go(tb.dataset.tab); return; }
    });
    $('#a2Close').onclick = close;
    const pages = () => openSheet(`<h3 class="a2-pages-h">Go to page</h3><div class="a2-pages">${TABS.map(([id, label, p]) => `<button type="button" class="a2-page ${S.tab === id ? 'on' : ''}" data-pg="${id}">${svg(p, 24)}<span>${label}</span></button>`).join('')}</div>`);
    $('#a2Pages').onclick = pages; $('#a2Switch').onclick = pages;
    $('#a2Sheet').addEventListener('click', e => { const pg = e.target.closest('[data-pg]'); if (pg){ closeSheet(); go(pg.dataset.pg); } });
    $('#a2Refresh').onclick = () => { refresh(true); };
    $('#a2Classic').onclick = () => { close(); window.__lzAdmClassic = true; try { $('#adminPanelBtn').click(); } finally { window.__lzAdmClassic = false; } };
    $('#a2Back').onclick = closeSheet;
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.open){ if ($('#a2Sheet').classList.contains('in')) closeSheet(); else close(); } });
    // swipe down to close the sheet on phones
    let y0 = null; const sh = $('#a2Sheet');
    sh.addEventListener('touchstart', e => { if (e.target.closest('.a2-grab')) y0 = e.touches[0].clientY; }, {passive: true});
    sh.addEventListener('touchend', e => { if (y0 != null && e.changedTouches[0].clientY - y0 > 70) closeSheet(); y0 = null; }, {passive: true});
  }
  function open(){
    build(); const root = $('#lzA2'); root.hidden = false; S.open = true;
    document.documentElement.classList.add('a2-lock');
    requestAnimationFrame(() => root.classList.add('in'));
    go(S.tab || 'dash'); startPolling(); refresh(true);
  }
  function close(){
    const root = $('#lzA2'); if (!root) return; S.open = false; stopPolling(); closeSheet();
    root.classList.remove('in'); document.documentElement.classList.remove('a2-lock');
    setTimeout(() => { if (!S.open) root.hidden = true; }, 260);
  }
  function go(tab){
    S.tab = tab;
    $$('#lzA2 [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    $('#a2Title').textContent = (TABS.find(t => t[0] === tab) || [0, 'Admin'])[1];
    const v = $('#a2View'); v.classList.remove('swap'); void v.offsetWidth; v.classList.add('swap');
    if (tab !== 'users'){ const bb = $('#a2Bulk'); if (bb) bb.remove(); }
    const nb = $(`#lzA2 .a2-nav [data-tab="${tab}"]`); if (nb && nb.scrollIntoView) try { nb.scrollIntoView({block: 'nearest', inline: 'center', behavior: 'smooth'}); } catch(_){}
    render();
    if (tab === 'support') loadTickets(); if (tab === 'audit' || tab === 'tools' || tab === 'broadcast') loadOverview();
  }
  function render(){
    const v = $('#a2View'); if (!v) return;
    const ext = window.LZAdminExt && window.LZAdminExt[S.tab];
    if (ext) return ext(v, window.LZAdmin2.h);
    ({dash: renderDash, analytics: renderAnalytics, users: renderUsers, chats: renderChats, support: renderSupport, popups: renderPopups, broadcast: renderBroadcast, api: renderApi, controls: renderControls, tools: renderTools, system: renderSystem, audit: renderAudit}[S.tab] || renderDash)(v);
  }

  /* ---------- data ---------- */
  async function loadUsers(){
    try {
      const j = await api('/api/admin2/users');
      const first = !S.usersAt;
      for (const u of j.users){ if (!first && !S.known.has(u.id)){ S.fresh.add(u.id); setTimeout(() => S.fresh.delete(u.id), 15000); if (S.tab === 'users' || S.tab === 'dash') toast('New user: @' + u.username); } S.known.add(u.id); }
      S.users = j.users; S.usersAt = j.generatedAt || Date.now();
      if (S.tab === 'users') renderUserList(); else if (S.tab === 'dash') renderDash($('#a2View'));
    } catch(e){ if (e.status === 401 || e.status === 403){ S.denied = e.message; render(); } }
  }
  async function loadHealth(){ try { S.health = await api('/api/admin2/health'); if (S.tab === 'dash') renderDash($('#a2View')); badge('support', (S.health.tickets.byStatus.open || 0) + (S.health.tickets.byStatus.awaiting_reply || 0)); } catch(_){} }
  async function loadOverview(){ try { S.overview = await api('/api/admin/overview'); if (['audit', 'tools', 'broadcast'].includes(S.tab)) render(); } catch(_){} }
  async function loadTickets(){ try { const j = await api('/api/support/tickets?all=1'); S.tickets = j.tickets || []; if (S.tab === 'support') renderSupport($('#a2View')); } catch(_){} }
  function badge(tab, n){ const b = $(`#lzA2 [data-badge="${tab}"]`); if (!b) return; b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n); }
  function refresh(all){ loadUsers(); loadHealth(); if (all || S.tab === 'support') loadTickets(); if (all || ['audit', 'tools', 'broadcast'].includes(S.tab)) loadOverview(); }
  function startPolling(){
    stopPolling();
    S.timers.push(setInterval(() => { if (!document.hidden && S.open) loadUsers(); }, 5000));
    S.timers.push(setInterval(() => { if (!document.hidden && S.open && S.tab === 'dash') loadHealth(); }, 15000));
    S.timers.push(setInterval(() => { if (!document.hidden && S.open && S.tab === 'support') loadTickets(); }, 10000));
  }
  function stopPolling(){ S.timers.forEach(clearInterval); S.timers = []; }

  /* ---------- dashboard ---------- */
  function kpi(label, val, sub, tone){ return `<div class="a2-kpi ${tone || ''}"><small>${esc(label)}</small><b>${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`; }
  function barChart(map){
    const ent = Object.entries(map || {}); const max = Math.max(1, ...ent.map(e => e[1]));
    return `<div class="a2-bars">${ent.map(([d, n], i) => `<div class="a2-bar" data-tip="${esc(d)}|${n} sign-ups" tabindex="0"><i style="--h:${Math.round(n / max * 100)}%;--d:${i * 30}ms"></i><span>${esc(d.slice(8))}</span></div>`).join('')}</div>`;
  }
  function renderDash(v){
    if (!v) return;
    if (S.denied){ v.innerHTML = `<div class="a2-empty">${esc(S.denied)}</div>`; return; }
    const h = S.health; const us = S.users;
    if (!h){ v.innerHTML = `<div class="a2-grid">${'<div class="a2-kpi skel"></div>'.repeat(6)}</div>${skel(3)}`; return; }
    const plans = {free: 0, pro: 0, ultimate: 0}; us.forEach(u => { plans[u.plan] = (plans[u.plan] || 0) + 1; });
    const total = Math.max(1, us.length);
    const t = h.tickets.byStatus || {};
    const open = (t.open || 0) + (t.awaiting_reply || 0);
    v.innerHTML = `
      <div class="a2-grid">
        ${kpi('Users', num(h.users.total), `${num(h.users.confirmedEmails)} confirmed emails`)}
        ${kpi('Online now', num(h.users.online), 'live', 'ok')}
        ${kpi('Sign-ups today', num(h.users.signupsToday), 'Israel time', 'acc')}
        ${kpi('Messages', num(h.messages), 'all chats')}
        ${kpi('Open tickets', num(open), `${num(h.tickets.total)} total`, open ? 'warn' : '')}
        ${kpi('Email', h.mail.configured ? 'On' : 'Off', h.mail.configured ? esc(h.mail.from || '') + ` · ${num(h.mail.ticketEmailsSent)} ticket emails` : 'not configured', h.mail.configured ? 'ok' : 'bad')}
      </div>
      <div class="a2-cards2">
        <div class="a2-card"><div class="a2-card-h"><b>Sign-ups, last 14 days</b></div>${barChart(h.users.signupsByDay)}</div>
        <div class="a2-card"><div class="a2-card-h"><b>Plans</b></div>
          ${['ultimate', 'pro', 'free'].map(p => `<div class="a2-meter" data-tip="${p[0].toUpperCase() + p.slice(1)}|${num(plans[p] || 0)} users, ${Math.round((plans[p] || 0) / total * 100)}%" tabindex="0"><span>${p[0].toUpperCase() + p.slice(1)}</span><div><i class="a2-plan-bg-${p}" style="--w:${Math.round((plans[p] || 0) / total * 100)}%"></i></div><b>${num(plans[p] || 0)}</b></div>`).join('')}
        </div>
      </div>
      <div class="a2-card"><div class="a2-card-h"><b>Engines</b><button type="button" class="a2-btn sm" id="a2Ping">Test now</button></div>
        <div class="a2-prov">${(h.providers || []).map(p => {
          const st = !p.configuredKeys ? 'off' : p.hotKeys === 0 ? 'bad' : (p.lastStatus && p.lastStatus !== 200 && (p.lastFailAt || 0) > (p.lastOkAt || 0)) ? 'warn' : 'ok';
          return `<div class="a2-prov-row" data-prov="${esc(p.id)}"><i class="a2-led ${st}"></i><div><b>${esc(p.name)}</b><small>${p.configuredKeys ? `${p.hotKeys}/${p.configuredKeys} keys ready` : 'no key'}${p.lastModel ? ' · ' + esc(p.lastModel) : ''}</small></div><span class="a2-lat">${p.avgTtftMs ? num(p.avgTtftMs) + ' ms' : '—'}</span><em>${num(p.ok || 0)}✓ ${num(p.fail || 0)}✗</em></div>`;
        }).join('') || '<div class="a2-empty">No providers.</div>'}</div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Newest users</b><button type="button" class="a2-btn sm ghost" data-tab="users">All users</button></div>
        <div class="a2-list">${us.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 5).map(userRow).join('') || '<div class="a2-empty">No users yet.</div>'}</div></div>`;
    $('#a2Ping').onclick = async e => {
      const r = await act(e.currentTarget, () => post('/api/admin2/health/ping'), 'Provider test finished');
      if (r && r.results) r.results.forEach(x => { const row = $(`[data-prov="${CSS.escape(x.id)}"] .a2-lat`, v); if (row) row.textContent = x.skipped ? 'no key' : x.ok ? x.ms + ' ms' : 'failed'; });
    };
    bindRows(v);
  }

  /* ---------- users ---------- */
  function userRow(u){
    const selOn = S.selMode && S.tab === 'users';
    return `<button type="button" class="a2-user${S.fresh.has(u.id) ? ' fresh' : ''}${u.banned ? ' banned' : ''}${selOn && S.sel.has(u.username) ? ' picked' : ''}" data-user="${esc(u.username)}">
      ${selOn ? `<span class="a2-pick" aria-hidden="true">${S.sel.has(u.username) ? '✓' : ''}</span>` : ''}${avatar(u)}
      <div class="a2-u-main"><div class="a2-u-l1"><b dir="auto">${esc(u.displayName || u.username)}</b>${planBadge(u)}</div>
        <div class="a2-u-l2"><span dir="ltr">@${esc(u.username)}</span>${u.email ? `<span class="a2-mail" dir="ltr">${esc(u.email)}${u.emailConfirmed ? '<i class="a2-ok" title="Confirmed">✓</i>' : '<i class="a2-pend" title="Not confirmed">!</i>'}</span>` : '<span class="a2-mute">no email</span>'}</div>
        <div class="a2-u-l3">${chips(u)}<span class="a2-mute">Joined ${esc(ago(u.createdAt))} · Seen ${esc(u.online ? 'now' : ago(u.lastSeenAt))}</span></div></div>
      <span class="a2-chev" aria-hidden="true">›</span></button>`;
  }
  function filtered(){
    const q = S.q.trim().toLowerCase(), f = S.f;
    let list = S.users.filter(u => {
      if (q && !(`${u.username} ${u.displayName} ${u.email || ''} ${u.pendingEmail || ''}`.toLowerCase().includes(q))) return false;
      if (f.plan !== 'all' && u.plan !== f.plan) return false;
      if (f.role === 'admin' && !u.isAdmin) return false;
      if (f.role === 'user' && u.isAdmin) return false;
      if (f.status === 'online' && !u.online) return false;
      if (f.status === 'banned' && !u.banned) return false;
      if (f.status === 'active' && u.banned) return false;
      if (f.email === 'yes' && !u.emailConfirmed) return false;
      if (f.email === 'no' && u.emailConfirmed) return false;
      return true;
    });
    const by = {
      active: (a, b) => (b.online - a.online) || (b.lastSeenAt || 0) - (a.lastSeenAt || 0),
      newest: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
      oldest: (a, b) => (a.createdAt || 0) - (b.createdAt || 0),
      name: (a, b) => a.username.localeCompare(b.username),
      usage: (a, b) => (b.totalTokensUsed || 0) - (a.totalTokensUsed || 0),
      messages: (a, b) => (b.messageCount || 0) - (a.messageCount || 0)
    }[S.sort] || (() => 0);
    return list.sort(by);
  }
  function seg(key, opts){ return `<div class="a2-seg" data-f="${key}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${S.f[key] === v ? 'on' : ''}">${l}</button>`).join('')}</div>`; }
  function renderUsers(v){
    v.innerHTML = `
      <div class="a2-tools">
        <label class="a2-search">${svg('<path d="M15.5 14h-.8l-.3-.3A6.5 6.5 0 1 0 14 15.5l.3.3v.8l5 5 1.5-1.5zm-6 0a4.5 4.5 0 1 1 4.5-4.5A4.5 4.5 0 0 1 9.5 14z"/>', 18)}<input id="a2Q" type="search" placeholder="Search name, username or email" value="${esc(S.q)}" dir="auto" autocomplete="off"></label>
        <select id="a2Sort" class="a2-sel" aria-label="Sort">${[['active', 'Last active'], ['newest', 'Newest'], ['oldest', 'Oldest'], ['name', 'Name A–Z'], ['usage', 'Most usage'], ['messages', 'Most messages']].map(([k, l]) => `<option value="${k}" ${S.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <button type="button" class="a2-btn sm ${S.selMode ? 'pri' : 'ghost'}" id="a2SelMode">${S.selMode ? 'Done' : 'Select'}</button>
        <button type="button" class="a2-btn sm ghost" id="a2Csv">Export CSV</button>
      </div>
      <div class="a2-filters">
        ${seg('plan', [['all', 'All plans'], ['free', 'Free'], ['pro', 'Pro'], ['ultimate', 'Ultimate']])}
        ${seg('role', [['all', 'Everyone'], ['admin', 'Admins'], ['user', 'Users']])}
        ${seg('status', [['all', 'Any status'], ['online', 'Online'], ['active', 'Not banned'], ['banned', 'Banned']])}
        ${seg('email', [['all', 'Any email'], ['yes', 'Confirmed'], ['no', 'Unconfirmed']])}
      </div>
      <div class="a2-count" id="a2Count"></div>
      <div class="a2-list" id="a2Users">${S.usersAt ? '' : skel(8)}</div>
      <div class="a2-more" id="a2More"></div>`;
    let tq; $('#a2Q', v).oninput = e => { clearTimeout(tq); tq = setTimeout(() => { S.q = e.target.value; S.page = 1; renderUserList(); }, 120); };
    $('#a2Sort', v).onchange = e => { S.sort = e.target.value; renderUserList(); };
    $$('.a2-seg', v).forEach(sg => sg.onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; S.f[sg.dataset.f] = b.dataset.v; S.page = 1; $$('button', sg).forEach(x => x.classList.toggle('on', x === b)); renderUserList(); });
    $('#a2Csv', v).onclick = exportCsv;
    $('#a2SelMode', v).onclick = e => { S.selMode = !S.selMode; if (!S.selMode) S.sel.clear(); e.currentTarget.textContent = S.selMode ? 'Done' : 'Select'; e.currentTarget.classList.toggle('pri', S.selMode); e.currentTarget.classList.toggle('ghost', !S.selMode); renderUserList(); };
    if (S.usersAt) renderUserList();
  }
  function renderUserList(){
    const box = $('#a2Users'); if (!box) return;
    if (S.denied){ box.innerHTML = `<div class="a2-empty">${esc(S.denied)}</div>`; return; }
    const list = filtered(); const shown = list.slice(0, S.page * S.per);
    $('#a2Count').textContent = `${list.length} of ${S.users.length} users · updated ${ago(S.usersAt)}`;
    box.innerHTML = shown.map(userRow).join('') || '<div class="a2-empty">No users match these filters.</div>';
    const more = $('#a2More');
    more.innerHTML = list.length > shown.length ? `<button type="button" class="a2-btn ghost">Show more (${list.length - shown.length})</button>` : '';
    if (more.firstChild) more.firstChild.onclick = () => { S.page++; renderUserList(); };
    bindRows(box);
    for (const n of Array.from(S.sel)) if (!S.users.some(u => u.username === n)) S.sel.delete(n);
    bulkBar();
  }
  function bindRows(root){ $$('[data-user]', root).forEach(b => b.onclick = () => {
    if (S.selMode && S.tab === 'users' && b.closest('#a2Users')){ const n = b.dataset.user; const u = S.users.find(x => x.username === n); if (u && u.isRootAdmin) return toast('The root account can’t be selected', true); S.sel.has(n) ? S.sel.delete(n) : S.sel.add(n); renderUserList(); return; }
    openUser(b.dataset.user);
  }); }
  function exportCsv(){
    const cols = ['username', 'displayName', 'email', 'emailConfirmed', 'plan', 'planPermanent', 'isAdmin', 'banned', 'online', 'createdAt', 'lastSeenAt', 'messageCount', 'convCount', 'totalTokensUsed'];
    const cell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const rows = filtered().map(u => cols.map(c => cell(/At$/.test(c) && u[c] ? new Date(u[c]).toISOString() : u[c])).join(','));
    const blob = new Blob(['\ufeff' + cols.join(',') + '\n' + rows.join('\n')], {type: 'text/csv;charset=utf-8'});
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `lokizenith-users-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- user sheet ---------- */
  function openSheet(html){
    const sh = $('#a2Sheet'), bd = $('#a2SheetBody'); bd.innerHTML = html; bd.scrollTop = 0;
    $('#a2Back').hidden = false; sh.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => { sh.classList.add('in'); $('#a2Back').classList.add('in'); });
  }
  function closeSheet(){
    const sh = $('#a2Sheet'); if (!sh) return; sh.classList.remove('in'); $('#a2Back').classList.remove('in'); sh.setAttribute('aria-hidden', 'true');
    setTimeout(() => { if (!sh.classList.contains('in')) $('#a2Back').hidden = true; }, 250);
  }
  async function openUser(username){
    openSheet(`<div class="a2-sheet-h">${skel(1)}</div>${skel(4)}`);
    let d;
    try { d = await api('/api/admin2/user/' + encodeURIComponent(username)); } catch(e){ $('#a2SheetBody').innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; return; }
    const u = d.user; const me = (window.LZAuth && LZAuth.getUser && LZAuth.getUser()) || {};
    const iAmRoot = !!me.isRootAdmin || String(me.username || '').toLowerCase() === 'eladbenczel';
    const b = $('#a2SheetBody');
    b.innerHTML = `
      <div class="a2-sheet-h">${avatar(u, 64)}<div><h3 dir="auto">${esc(u.displayName || u.username)}</h3><div class="a2-mute" dir="ltr">@${esc(u.username)}</div><div class="a2-u-l3">${planBadge(u)}${chips(u)}</div></div><button type="button" class="a2-ic" data-x aria-label="Close">✕</button></div>
      <div class="a2-mini">
        <div><small>Tokens left</small><b>${u.isUnlimited ? '∞' : num(u.tokensRemaining)}</b></div><div><small>Used total</small><b>${num(u.totalTokensUsed)}</b></div>
        <div><small>Chats</small><b>${num(u.convCount)}</b></div><div><small>Messages</small><b>${num(u.messageCount)}</b></div>
        <div><small>Sessions</small><b>${num(u.activeSessions)}</b></div><div><small>Logins</small><b>${num(u.loginCount)}</b></div>
      </div>
      <dl class="a2-dl">
        <dt>Email</dt><dd dir="ltr">${u.email ? esc(u.email) + (u.emailConfirmed ? ' <span class="a2-chip on">confirmed</span>' : ' <span class="a2-chip ban">unconfirmed</span>') : '—'}${u.pendingEmail && u.pendingEmail !== u.email ? `<br><small>Pending: ${esc(u.pendingEmail)}</small>` : ''}</dd>
        <dt>Sign-in</dt><dd>${esc(u.authProvider)}</dd>
        <dt>Plan</dt><dd>${esc(u.planName || u.plan)}${u.planPermanent ? ' · permanent' : u.planExpiresAt ? ' · until ' + esc(fmtDate(u.planExpiresAt)) : ''}</dd>
        <dt>Joined</dt><dd>${esc(fmtDate(u.createdAt))}</dd><dt>Last seen</dt><dd>${esc(u.online ? 'Online now' : fmtDate(u.lastSeenAt))}</dd>
        ${u.banInfo && u.banInfo.banned ? `<dt>Ban</dt><dd dir="auto">${esc(u.banInfo.reason || 'No reason')} ${u.banInfo.permanent ? '(permanent)' : u.banInfo.until ? '(until ' + esc(fmtDate(u.banInfo.until)) + ')' : ''}</dd>` : ''}
        ${u.deviceInfo ? `<dt>Device</dt><dd>${esc([u.deviceInfo.os, u.deviceInfo.browser].filter(Boolean).join(' · '))}</dd>` : ''}
      </dl>

      <details class="a2-acc" open><summary>Subscription</summary><div class="a2-form">
        <div class="a2-row"><select class="a2-sel" id="a2Plan"><option value="free">Free</option><option value="pro">Pro</option><option value="ultimate">Ultimate</option></select>
        <select class="a2-sel" id="a2Dur"><option value="permanent">Permanent</option><option value="timed">For a time</option></select></div>
        <div class="a2-row" id="a2DurRow" hidden><input class="a2-in" id="a2DurN" type="number" min="1" value="30"><select class="a2-sel" id="a2DurU"><option value="days">days</option><option value="weeks">weeks</option><option value="months">months</option><option value="years">years</option></select></div>
        <div class="a2-row"><button type="button" class="a2-btn pri" id="a2PlanSave">Apply plan</button><button type="button" class="a2-btn ghost" id="a2PlanRevoke">Revoke to Free</button></div>
      </div></details>

      <details class="a2-acc"><summary>Usage</summary><div class="a2-form">
        <div class="a2-row"><button type="button" class="a2-btn" id="a2Reset">Reset usage</button><button type="button" class="a2-btn" id="a2Unl">${u.isUnlimited ? 'Remove unlimited' : 'Make unlimited'}</button></div>
        <div class="a2-row"><input class="a2-in" id="a2Gift" type="number" min="1" value="25000"><button type="button" class="a2-btn" id="a2GiftBtn">Gift tokens</button></div>
      </div></details>

      <details class="a2-acc"><summary>Profile</summary><div class="a2-form">
        <label class="a2-lbl">Username<input class="a2-in" id="a2Name" value="${esc(u.username)}" dir="ltr" autocomplete="off"></label>
        <label class="a2-lbl">Email<input class="a2-in" id="a2Email" type="email" value="${esc(u.email || u.pendingEmail || '')}" dir="ltr" autocomplete="off"></label>
        ${iAmRoot ? '<label class="a2-check"><input type="checkbox" id="a2EmailOk"> Mark email as confirmed (no email sent)</label>' : ''}
        <div class="a2-row"><button type="button" class="a2-btn pri" id="a2EditSave">Save changes</button></div>
      </div></details>

      <details class="a2-acc"><summary>Email & security</summary><div class="a2-form">
        <div class="a2-row wrap"><button type="button" class="a2-btn" id="a2SendReset" ${u.emailConfirmed ? '' : 'disabled title="Needs a confirmed email"'}>Send password reset</button>
        <button type="button" class="a2-btn" id="a2Resend" ${!u.emailConfirmed && (u.pendingEmail || u.email) ? '' : 'disabled'}>Resend confirmation</button>
        <button type="button" class="a2-btn" id="a2Logout">Sign out everywhere</button>
        <button type="button" class="a2-btn ghost" id="a2Inspect">Inspect account</button></div>
      </div></details>

      <details class="a2-acc"><summary>Role</summary><div class="a2-form">
        <div class="a2-row wrap"><button type="button" class="a2-btn" data-role="full">Full admin</button><button type="button" class="a2-btn" data-role="partial">Partial admin</button><button type="button" class="a2-btn ghost" data-role="none">Regular user</button></div>
        <small class="a2-mute">Current: ${esc(u.isRootAdmin ? 'Root owner' : u.adminAccessLevel)}</small>
      </div></details>

      <details class="a2-acc"><summary>${u.banned ? 'Unban' : 'Ban'}</summary><div class="a2-form">
        ${u.banned ? '<button type="button" class="a2-btn pri" id="a2Unban">Unban user</button>' : `
        <label class="a2-lbl">Reason<input class="a2-in" id="a2BanWhy" dir="auto" placeholder="Why is this user banned?"></label>
        <div class="a2-row"><select class="a2-sel" id="a2BanDur"><option value="1:days">1 day</option><option value="7:days">7 days</option><option value="1:months">1 month</option><option value="perm">Permanent</option></select><button type="button" class="a2-btn danger" id="a2Ban">Ban</button></div>`}
      </div></details>

      ${userExtrasHtml(u, iAmRoot)}

      <details class="a2-acc" ${u.adminNote ? 'open' : ''}><summary>Admin note</summary><div class="a2-form">
        <textarea class="a2-in" id="a2Note" rows="3" dir="auto" placeholder="Only admins can see this">${esc(u.adminNote || '')}</textarea>
        <div class="a2-row"><button type="button" class="a2-btn" id="a2NoteSave">Save note</button></div>
      </div></details>

      <details class="a2-acc" ${d.tickets.length ? '' : ''}><summary>Support tickets (${d.tickets.length})</summary><div class="a2-form">
        ${d.tickets.map(t => `<button type="button" class="a2-tk" data-tk="${esc(t.id)}"><b>${esc(t.id)}</b><span dir="auto">${esc(t.problem)}</span><em class="a2-st ${esc(t.status)}">${esc(String(t.status).replace('_', ' '))}</em></button>`).join('') || '<div class="a2-mute">No tickets.</div>'}
      </div></details>

      ${d.audit.length ? `<details class="a2-acc"><summary>Admin history</summary><div class="a2-form">${d.audit.map(a => `<div class="a2-log"><b>${esc(a.action)}</b><span>by @${esc(a.actor)} · ${esc(ago(a.ts))}</span></div>`).join('')}</div></details>` : ''}

      <div class="a2-danger"><button type="button" class="a2-btn danger block" id="a2Del" ${u.isRootAdmin ? 'disabled' : ''}>Delete account</button></div>`;
    const name = u.username, again = () => { loadUsers(); openUser(($('#a2Name') && $('#a2Name').dataset.saved) || name); };
    $('[data-x]', b).onclick = closeSheet;
    bindUserExtras(b, u, again);
    $('#a2Plan', b).value = ['free', 'pro', 'ultimate'].includes(u.plan) ? u.plan : 'free';
    $('#a2Dur', b).onchange = e => { $('#a2DurRow', b).hidden = e.target.value !== 'timed'; };
    $('#a2PlanSave', b).onclick = async e => { const timed = $('#a2Dur', b).value === 'timed'; if (await act(e.currentTarget, () => post('/api/admin/user-plan', {username: name, plan: $('#a2Plan', b).value, durationMode: timed ? 'timed' : 'permanent', durationAmount: +$('#a2DurN', b).value || 30, durationUnit: $('#a2DurU', b).value}), 'Plan updated')) again(); };
    $('#a2PlanRevoke', b).onclick = async e => { if (await act(e.currentTarget, () => post('/api/admin/user-plan', {username: name, plan: 'free', durationMode: 'permanent'}), 'Plan set to Free')) again(); };
    $('#a2Reset', b).onclick = async e => { if (await act(e.currentTarget, () => post('/api/admin/reset-users', {usernames: [name]}), 'Usage reset')) again(); };
    $('#a2Unl', b).onclick = async e => { if (await act(e.currentTarget, () => post('/api/admin/user-tokens', {username: name, action: u.isUnlimited ? 'revoke_unlimited' : 'unlimited'}), 'Updated')) again(); };
    $('#a2GiftBtn', b).onclick = async e => { const n = Math.floor(+$('#a2Gift', b).value || 0); if (n < 1) return toast('Enter an amount', true); if (await act(e.currentTarget, () => post('/api/admin/user-tokens', {username: name, action: 'gift', amount: n}), `Gifted ${num(n)} tokens`)) again(); };
    $('#a2EditSave', b).onclick = async e => {
      const nn = $('#a2Name', b).value.trim(), em = $('#a2Email', b).value.trim(); const body = {username: name};
      if (nn && nn !== name) body.newUsername = nn;
      if (em !== (u.email || u.pendingEmail || '')) body.email = em;
      if ($('#a2EmailOk', b) && $('#a2EmailOk', b).checked && em){ body.email = em; body.markConfirmed = true; }
      if (Object.keys(body).length === 1) return toast('Nothing changed', true);
      const r = await act(e.currentTarget, () => post('/api/admin2/user/edit', body), 'Saved');
      if (r){ loadUsers(); openUser((r.user && r.user.username) || nn || name); }
    };
    $('#a2SendReset', b).onclick = e => act(e.currentTarget, () => post('/api/admin2/user/send-reset', {username: name}));
    $('#a2Resend', b).onclick = e => act(e.currentTarget, () => post('/api/admin2/user/resend-confirm', {username: name}));
    $('#a2Logout', b).onclick = async e => { if (await confirmBox({title: 'Sign out everywhere?', body: `@${name} will be signed out on every device.`, okLabel: 'Sign out'})) { if (await act(e.currentTarget, () => post('/api/admin/disconnect-user', {username: name, revokeToken: true}), 'Signed out on all devices')) again(); } };
    $('#a2Inspect', b).onclick = () => { if (window.LZAuth && LZAuth.inspectAccountLive){ close(); LZAuth.inspectAccountLive(name); } };
    $$('[data-role]', b).forEach(btn => btn.onclick = async () => { const lvl = btn.dataset.role; if (!(await confirmBox({title: 'Change role?', body: `Set @${name} to ${lvl === 'none' ? 'regular user' : lvl + ' admin'}.`}))) return; if (await act(btn, () => post('/api/admin/user-access', {username: name, accessLevel: lvl, permissions: lvl === 'partial' ? ['directory', 'reports'] : []}), 'Role updated')) again(); });
    if ($('#a2Unban', b)) $('#a2Unban', b).onclick = async e => { if (await act(e.currentTarget, () => post('/api/admin/unban', {username: name}), 'User unbanned')) again(); };
    if ($('#a2Ban', b)) $('#a2Ban', b).onclick = async e => {
      const why = $('#a2BanWhy', b).value.trim(); if (!why) return toast('Add a reason first', true);
      const dv = $('#a2BanDur', b).value; const [amt, unit] = dv.split(':');
      if (!(await confirmBox({title: 'Ban this user?', body: `@${name}: ${why}`, danger: true, okLabel: 'Ban'}))) return;
      if (await act(e.currentTarget, () => post('/api/admin/ban', dv === 'perm' ? {username: name, permanent: true, reason: why} : {username: name, amount: +amt, unit, reason: why}), 'User banned')) again();
    };
    $('#a2NoteSave', b).onclick = async e => { if (await act(e.currentTarget, () => post('/api/admin2/user/note', {username: name, note: $('#a2Note', b).value}), 'Note saved')) loadUsers(); };
    $$('[data-tk]', b).forEach(x => x.onclick = () => { closeSheet(); S.ticket = x.dataset.tk; go('support'); });
    $('#a2Del', b).onclick = async e => { if (!(await confirmBox({title: 'Delete account?', body: 'This permanently deletes the account, its chats and data. It cannot be undone.', danger: true, typed: name, okLabel: 'Delete forever'}))) return; if (await act(e.currentTarget, () => post('/api/admin/delete-user', {username: name}), 'Account deleted')) { closeSheet(); loadUsers(); } };
  }

  /* ---------- support ---------- */
  function renderSupport(v){
    if (!v) return;
    const tks = S.tickets || [];
    if (S.ticket){
      const t = tks.find(x => x.id === S.ticket);
      if (!t){ v.innerHTML = skel(3); return; }
      v.innerHTML = `<div class="a2-row"><button type="button" class="a2-btn sm ghost" id="a2TkBack">‹ All tickets</button><span class="a2-st ${esc(t.status)}">${esc(String(t.status).replace('_', ' '))}</span></div>
        ${t.escalated && !t.escalated.resolvedAt ? `<div class="a2-card warn b18-esc"><b>Escalated to admins</b> <span class="a2-mute">${esc(t.escalated.by === 'ai' ? 'by the support AI' : 'by ' + t.escalated.by)} · ${esc(ago(t.escalated.at))}</span><div dir="auto">${esc(t.escalated.reason)}</div></div>` : ''}
        <div class="a2-card"><div class="a2-card-h"><div><b>${esc(t.id)} · <span dir="auto">${esc(t.problem)}</span></b><div class="a2-mute"><span dir="ltr">@${esc(t.username || '')}</span> · ${esc(t.category || '')} · ${esc(t.email || 'no email')} · agent ${esc(t.agentName || '')}</div></div></div>
        <div class="a2-thread">${(t.messages || []).map(m0 => { const m = Object.assign({}, m0, {role: m0.from || m0.role}); return `<div class="a2-msg ${esc(m.role)}"><div class="a2-msg-h"><b dir="auto">${esc(m.name || m.role)}</b><span>${esc(m.role === 'user' ? 'user' : m.role === 'admin' ? 'admin' : 'agent')} · ${esc(ago(m.at))}</span></div><div class="a2-msg-b" dir="auto">${esc(m.text)}</div></div>`; }).join('')}</div>
        ${t.status === 'closed' ? '<div class="a2-mute">This ticket is closed.</div>' : `<textarea class="a2-in" id="a2Reply" rows="3" dir="auto" placeholder="Reply to the user (saved on the ticket and sent to their email)"></textarea>
        <div class="a2-row end">${t.escalated && !t.escalated.resolvedAt ? '' : '<button type="button" class="a2-btn ghost" id="a2TkEsc">Escalate</button>'}<button type="button" class="a2-btn ghost" id="a2TkClose">Close ticket</button><button type="button" class="a2-btn pri" id="a2TkSend">Send reply</button></div>`}</div>`;
      $('#a2TkBack').onclick = () => { S.ticket = null; renderSupport(v); };
      if ($('#a2TkSend')) $('#a2TkSend').onclick = async e => { const msg = $('#a2Reply').value.trim(); if (!msg) return toast('Write a reply first', true); if (await act(e.currentTarget, () => post('/api/admin/support/' + encodeURIComponent(t.id) + '/reply', {message: msg}))) loadTickets(); };
      if ($('#a2TkEsc')) $('#a2TkEsc').onclick = async e => { if (await act(e.currentTarget, () => post('/api/admin2/support/' + encodeURIComponent(t.id) + '/escalate', {reason: 'Flagged by an admin'}))) loadTickets(); };
      if ($('#a2TkClose')) $('#a2TkClose').onclick = async e => { if (await confirmBox({title: 'Close ticket?', body: 'The user gets an email that the ticket is closed.'})) { if (await act(e.currentTarget, () => post('/api/support/tickets/' + encodeURIComponent(t.id) + '/close'), 'Ticket closed')) loadTickets(); } };
      return;
    }
    const f = S.tkF || 'active';
    const list = tks.filter(t => f === 'all' ? true : f === 'active' ? t.status !== 'closed' : t.status === f);
    v.innerHTML = `<div class="a2-filters"><div class="a2-seg" id="a2TkF">${[['active', 'Active'], ['open', 'Open'], ['awaiting_reply', 'Awaiting'], ['answered', 'Answered'], ['closed', 'Closed'], ['all', 'All']].map(([k, l]) => `<button type="button" data-v="${k}" class="${f === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="a2-list">${list.map(t => `<button type="button" class="a2-tk big" data-tk="${esc(t.id)}"><div><b>${esc(t.id)}</b>${t.escalated && !t.escalated.resolvedAt ? ' <span class="a2-chip ban">Escalated</span>' : ''} <span class="a2-mute" dir="ltr">@${esc(t.username || '')}</span><div dir="auto">${esc(t.problem)}</div><small class="a2-mute">${esc(t.category || '')} · ${(t.messages || []).length} messages · ${esc(ago(t.updatedAt))}</small></div><em class="a2-st ${esc(t.status)}">${esc(String(t.status).replace('_', ' '))}</em></button>`).join('') || '<div class="a2-empty">No tickets here.</div>'}</div>`;
    $('#a2TkF').onclick = e => { const b = e.target.closest('[data-v]'); if (b){ S.tkF = b.dataset.v; renderSupport(v); } };
    $$('[data-tk]', v).forEach(x => x.onclick = () => { S.ticket = x.dataset.tk; renderSupport(v); });
  }

  /* ---------- broadcast ---------- */
  function renderPopups(v){
    v.innerHTML = `<div class="a2-card"><div class="a2-card-h"><b>Ultron 4.1</b></div>
      <div class="a2-form">Every account sees this automatically once. A replay includes everyone online, even if they’ve seen it.
      <div class="a2-row"><button class="a2-btn" id="preview41">Preview</button><button class="a2-btn pri" id="send41">Replay for everyone online</button></div></div></div>
      <div class="a2-card"><div class="a2-card-h"><b>New pop up</b></div><form class="a2-form">
      <label class="a2-lbl">Title<input class="a2-in" name="title" required maxlength="120"></label>
      <label class="a2-lbl">Video URL (optional, direct HTTPS MP4)<input class="a2-in" type="url" pattern="https://.+" name="video" maxlength="2048"></label>
      <label class="a2-lbl">Article<textarea class="a2-in" rows="8" name="article" required maxlength="12000"></textarea></label>
      <div class="a2-row"><button class="a2-btn" type="button" id="previewCustom">Preview</button>
      <button class="a2-btn pri">Send to everyone online</button></div></form></div>`;
    const form = v.querySelector('form');
    const draft = () => Object.fromEntries(new FormData(form));
    function send(button, body){
      if (confirm('Show this pop up to everyone online now?')) {
        act(button, () => post('/api/admin/popups', body), 'Pop up sent');
      }
    }
    v.querySelector('#preview41').onclick = () => window.showLaunch41();
    v.querySelector('#send41').onclick = e => send(e.currentTarget, {launch:true});
    v.querySelector('#previewCustom').onclick = () => { if (form.reportValidity()) window.showLaunch41(draft()); };
    form.onsubmit = e => { e.preventDefault(); send(e.submitter, draft()); };
  }
  function renderBroadcast(v){
    const ov = S.overview || {}; const cfg = ov.platformConfig || {};
    v.innerHTML = `<div class="a2-card"><div class="a2-card-h"><b>Send a notification</b></div><div class="a2-form">
        <label class="a2-lbl">Title<input class="a2-in" id="a2BT" dir="auto" maxlength="120" placeholder="Lokizenith update"></label>
        <label class="a2-lbl">Message<textarea class="a2-in" id="a2BM" rows="3" dir="auto" maxlength="1200" placeholder="What do you want everyone to know?"></textarea></label>
        <div class="a2-row"><select class="a2-sel" id="a2BS"><option value="info">Info</option><option value="celebration">Celebration</option><option value="urgent">Urgent</option><option value="maintenance">Maintenance</option></select><input class="a2-in" id="a2BU" dir="ltr" placeholder="Only to @username (optional)"></div>
        <div class="a2-row end"><button type="button" class="a2-btn pri" id="a2BSend">Send</button></div></div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Top banner</b><label class="a2-switch"><input type="checkbox" id="a2Motd" ${cfg.motdEnabled ? 'checked' : ''}><span></span></label></div><div class="a2-form">
        <input class="a2-in" id="a2MotdT" dir="auto" maxlength="240" value="${esc(cfg.motdText || '')}" placeholder="Banner text shown at the top of the site">
        <div class="a2-row"><select class="a2-sel" id="a2MotdC">${['emerald', 'gold', 'cyber', 'crimson'].map(c => `<option ${cfg.motdTheme === c ? 'selected' : ''}>${c}</option>`).join('')}</select><button type="button" class="a2-btn" id="a2MotdSave">Save banner</button></div></div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Recent broadcasts</b></div><div class="a2-list">${(ov.broadcastHistory || []).slice(0, 15).map(h => `<div class="a2-log"><b dir="auto">${esc(h.title)}</b><span dir="auto">${esc(h.message)}</span><small class="a2-mute">${esc(h.style)} · @${esc(h.by)}${h.targetUsername ? ' → @' + esc(h.targetUsername) : ''} · ${esc(ago(h.at))}</small></div>`).join('') || (S.overview ? '<div class="a2-mute">Nothing sent yet.</div>' : skel(2))}</div></div>`;
    $('#a2BSend').onclick = async e => {
      const message = $('#a2BM').value.trim(); if (!message) return toast('Write a message', true);
      const target = $('#a2BU').value.trim().replace(/^@/, '');
      if (!target && !(await confirmBox({title: 'Send to everyone?', body: 'Every online user sees it now.', okLabel: 'Send'}))) return;
      if (await act(e.currentTarget, () => post('/api/admin/broadcast', {title: $('#a2BT').value.trim() || 'Lokizenith', message, style: $('#a2BS').value, targetUsername: target}), 'Sent')){ $('#a2BM').value = ''; loadOverview(); }
    };
    $('#a2MotdSave').onclick = e => act(e.currentTarget, () => post('/api/admin/platform-config', {motdEnabled: $('#a2Motd').checked, motdText: $('#a2MotdT').value.trim(), motdTheme: $('#a2MotdC').value}), 'Banner saved');
    $('#a2Motd').onchange = e => act(null, () => post('/api/admin/platform-config', {motdEnabled: e.target.checked, motdText: $('#a2MotdT').value.trim(), motdTheme: $('#a2MotdC').value}), e.target.checked ? 'Banner on' : 'Banner off');
  }

  /* ---------- tools: maintenance + codes ---------- */
  function renderTools(v){
    const ov = S.overview || {}; const cfg = ov.platformConfig || {}; const codes = (ov.promoCodes && ov.promoCodes.custom) || [];
    v.innerHTML = `<div class="a2-card ${cfg.maintenanceMode ? 'warn' : ''}"><div class="a2-card-h"><div><b>Maintenance mode</b><div class="a2-mute">${cfg.maintenanceMode ? 'ON: regular users see the maintenance screen' + (cfg.maintenanceEndsAt ? ' until ' + esc(fmtDate(cfg.maintenanceEndsAt)) : '') : 'Off'}</div></div><label class="a2-switch"><input type="checkbox" id="a2Maint" ${cfg.maintenanceMode ? 'checked' : ''}><span></span></label></div>
        <div class="a2-form"><input class="a2-in" id="a2MaintT" dir="auto" maxlength="120" value="${esc(cfg.maintenanceTitle || '')}" placeholder="Title, e.g. Quick upgrade">
        <input class="a2-in" id="a2MaintM" dir="auto" maxlength="400" value="${esc(cfg.maintenanceMessage || '')}" placeholder="Message for users">
        <div class="a2-row"><input class="a2-in" id="a2MaintN" type="number" min="0" value="${esc(cfg.maintenanceDurationAmount || 30)}"><select class="a2-sel" id="a2MaintU">${['minutes', 'hours', 'days'].map(x => `<option ${cfg.maintenanceDurationUnit === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Promo codes</b><span class="a2-mute">eureka: ${num(cfg.eurekaRedeemCount || 0)}/2 used</span></div>
        <div class="a2-form"><div class="a2-row"><input class="a2-in" id="a2CC" dir="ltr" placeholder="CODE" maxlength="32"><input class="a2-in" id="a2CT" type="number" min="1" value="25000" aria-label="Tokens"></div>
        <div class="a2-row"><label class="a2-check"><input type="checkbox" id="a2CM"> Multi-use</label><input class="a2-in" id="a2CX" type="number" min="0" value="0" aria-label="Max claims (0 = no limit)" title="Max claims (0 = no limit)"><button type="button" class="a2-btn pri" id="a2CAdd">Create</button></div></div>
        <div class="a2-list">${codes.map(c => `<div class="a2-code"><b dir="ltr">${esc(c.code)}</b><span>${num(c.tokens)} tokens · ${c.multiUse ? 'multi' : 'single'} · ${num(c.claimCount)} claimed${c.maxClaims ? '/' + num(c.maxClaims) : ''}</span><button type="button" class="a2-btn sm ghost" data-del="${esc(c.code)}">Delete</button></div>`).join('') || (S.overview ? '<div class="a2-mute">No custom codes.</div>' : skel(2))}
        ${((ov.promoCodes && ov.promoCodes.builtIn) || []).map(c => `<div class="a2-code dim"><b dir="ltr">${esc(c.code)}</b><span>built-in · ${num(c.tokens)} tokens · ${num(c.claimCount)} claimed</span></div>`).join('')}</div></div>
      <div class="a2-card" id="a2Keys"><div class="a2-card-h"><b>API keys</b><span class="a2-mute">Lokizen 4.0 Stark API</span></div><div class="a2-list" id="a2KeysList">${skel(2)}</div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Usage for everyone</b></div><div class="a2-row wrap"><button type="button" class="a2-btn" id="a2ResetAll">Reset all usage</button><button type="button" class="a2-btn ghost" id="a2Classic2">Open classic admin tools</button></div></div>`;
    const maint = () => ({maintenanceTitle: $('#a2MaintT').value.trim(), maintenanceMessage: $('#a2MaintM').value.trim(), maintenanceDurationAmount: +$('#a2MaintN').value || 0, maintenanceDurationUnit: $('#a2MaintU').value});
    $('#a2Maint').onchange = async e => {
      const on = e.target.checked;
      if (on && !(await confirmBox({title: 'Turn on maintenance?', body: 'Regular users are locked out until it ends. Admins keep access.', danger: true, okLabel: 'Turn on'}))){ e.target.checked = false; return; }
      if (await act(null, () => post('/api/admin/platform-config', on ? Object.assign({maintenanceMode: true, maintenanceTimed: (+$('#a2MaintN').value || 0) > 0}, maint()) : {maintenanceMode: false}), on ? 'Maintenance on' : 'Maintenance off')) loadOverview(); else e.target.checked = !on;
    };
    $('#a2CAdd').onclick = async e => { const code = $('#a2CC').value.trim(); if (!code) return toast('Enter a code', true); if (await act(e.currentTarget, () => post('/api/admin/custom-codes', {code, tokens: +$('#a2CT').value || 25000, multiUse: $('#a2CM').checked, maxClaims: +$('#a2CX').value || 0}), 'Code created')) loadOverview(); };
    $$('[data-del]', v).forEach(b => b.onclick = async () => { if (await confirmBox({title: 'Delete code?', body: b.dataset.del, danger: true, okLabel: 'Delete'})) { if (await act(b, () => post('/api/admin/delete-custom-code', {code: b.dataset.del}), 'Code deleted')) loadOverview(); } });
    $('#a2ResetAll').onclick = async e => { if (await confirmBox({title: 'Reset usage for everyone?', body: 'Every user gets a fresh daily allowance now.', okLabel: 'Reset all'})) act(e.currentTarget, () => post('/api/admin/reset-all'), 'Usage reset for everyone'); };
    $('#a2Classic2').onclick = () => $('#a2Classic').click();
    loadApiKeys();
  }
  async function loadApiKeys(){
    const box = $('#a2KeysList'); if (!box) return;
    try {
      const j = await api('/api/admin2/api-keys');
      const keys = j.keys || [];
      box.innerHTML = keys.length ? keys.map(k => `<div class="a2-code"><b dir="ltr">${esc(k.masked)}</b><span>@${esc(k.username)} · ${esc(k.name)} · ${num(k.uses)} requests (${num(k.usedToday)} today) · ${k.lastUsedAt ? 'used ' + esc(ago(k.lastUsedAt)) : 'never used'}</span><button type="button" class="a2-btn sm ghost" data-revoke="${esc(k.id)}" data-u="${esc(k.username)}">Revoke</button></div>`).join('') : '<div class="a2-mute">No API keys yet.</div>';
      $$('[data-revoke]', box).forEach(b => b.onclick = async () => {
        if (await confirmBox({title: 'Revoke this API key?', body: '@' + b.dataset.u + ' — apps using it stop working right away.', danger: true, okLabel: 'Revoke'})) {
          if (await act(b, () => post('/api/admin2/api-keys/revoke', {username: b.dataset.u, id: b.dataset.revoke}), 'Key revoked')) loadApiKeys();
        }
      });
    } catch(e){ box.innerHTML = `<div class="a2-mute">${esc(e.message)}</div>`; }
  }

  /* ---------- audit ---------- */
  function renderAudit(v){
    const logs = (S.overview && S.overview.auditLogs) || null;
    v.innerHTML = `<div class="a2-tools"><label class="a2-search">${svg('<path d="M15.5 14h-.8l-.3-.3A6.5 6.5 0 1 0 14 15.5l.3.3v.8l5 5 1.5-1.5zm-6 0a4.5 4.5 0 1 1 4.5-4.5A4.5 4.5 0 0 1 9.5 14z"/>', 18)}<input id="a2AQ" type="search" placeholder="Filter by action, admin or user" value="${esc(S.auditQ)}" dir="auto"></label></div><div class="a2-list" id="a2AL"></div>`;
    const paint = () => {
      const q = S.auditQ.toLowerCase();
      const rows = (logs || []).filter(l => !q || `${l.action} ${l.actor} ${l.target || ''} ${l.detail || ''}`.toLowerCase().includes(q));
      $('#a2AL').innerHTML = logs ? (rows.map(l => `<div class="a2-log"><div class="a2-row sp"><b>${esc(l.action)}</b><small class="a2-mute">${esc(fmtDate(l.ts))}</small></div><span><span class="a2-chip">${esc(l.category)}</span> @${esc(l.actor)}${l.target ? ' → <span dir="auto">' + esc(l.target) + '</span>' : ''}</span>${l.detail ? `<small class="a2-mute" dir="auto">${esc(l.detail)}</small>` : ''}</div>`).join('') || '<div class="a2-empty">No entries.</div>') : skel(6);
    };
    $('#a2AQ').oninput = e => { S.auditQ = e.target.value; paint(); };
    paint();
  }


  /* ================= v3 sections (Analytics, Chats, API, Controls, System) ================= */
  function lineChart(series, keys, opts = {}){
    // series: [{name, color, values: number[]}]
    const W = 600, H = opts.h || 170, P = 6; const n = keys.length;
    const max = Math.max(1, ...series.flatMap(s => s.values));
    const x = i => P + (n <= 1 ? 0 : i * (W - 2 * P) / (n - 1));
    const y = v => H - 18 - (v / max) * (H - 30);
    const paths = series.map((s, si) => {
      const pts = s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
      const area = `M${x(0)},${H - 18} L${pts.join(' L')} L${x(n - 1)},${H - 18} Z`;
      return `<path d="${area}" fill="${s.color}" opacity="${si ? .08 : .16}"/><path d="M${pts.join(' L')}" fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`;
    }).join('');
    const ticks = keys.map((k, i) => (i % Math.ceil(n / 6) === 0 || i === n - 1) ? `<text x="${x(i)}" y="${H - 3}" text-anchor="middle">${esc(k.slice(5))}</text>` : '').join('');
    const legend = series.length > 1 ? `<div class="a2-legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)} <b>${num(s.values.reduce((a, b) => a + b, 0))}</b></span>`).join('')}</div>` : '';
    return `<div class="a2-chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(opts.label || 'chart')}"><g class="a2-grid-l">${[0.25, .5, .75].map(f => `<line x1="0" x2="${W}" y1="${(H - 18) * f}" y2="${(H - 18) * f}"/>`).join('')}</g>${paths}<g class="a2-ticks">${ticks}</g></svg><span class="a2-chart-max">${num(max)}</span></div>${legend}`;
  }
  function donut(parts){
    const total = Math.max(1, parts.reduce((a, p) => a + p.v, 0)); let acc = 0;
    const segs = parts.map(p => { const f = p.v / total; const s = `<circle data-tip="${esc(p.l)}|${num(p.v)}, ${Math.round(f * 100)}%" tabindex="0" r="15.9" cx="18" cy="18" fill="none" stroke="${p.c}" stroke-width="5" stroke-dasharray="${(f * 100).toFixed(2)} ${(100 - f * 100).toFixed(2)}" stroke-dashoffset="${(25 - acc * 100).toFixed(2)}"/>`; acc += f; return s; }).join('');
    return `<div class="a2-donut"><svg viewBox="0 0 36 36"><circle r="15.9" cx="18" cy="18" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="5"/>${segs}</svg><div class="a2-legend col">${parts.map(p => `<span><i style="background:${p.c}"></i>${esc(p.l)} <b>${num(p.v)}</b> <small class="a2-mute">${Math.round(p.v / total * 100)}%</small></span>`).join('')}</div></div>`;
  }
  const COL = ['#00ff9c', '#60a5fa', '#f472b6', '#fbbf24', '#a78bfa', '#34d399', '#fb7185', '#22d3ee'];
  function hbars(map){
    const ent = Object.entries(map || {}).sort((a, b) => b[1] - a[1]); const max = Math.max(1, ...ent.map(e => e[1]));
    return ent.length ? ent.map(([k, v], i) => `<div class="a2-meter"><span dir="auto">${esc(k)}</span><div><i style="--w:${Math.round(v / max * 100)}%;background:${COL[i % COL.length]}"></i></div><b>${num(v)}</b></div>`).join('') : '<div class="a2-mute">No data yet.</div>';
  }

  /* ---------- analytics ---------- */
  async function renderAnalytics(v){
    const d = S.an && S.an.days.length === (S.anDays || 30) ? S.an : null;
    v.innerHTML = `<div class="a2-filters"><div class="a2-seg" id="a2AnD">${[[7, '7 days'], [30, '30 days'], [90, '90 days']].map(([k, l]) => `<button type="button" data-v="${k}" class="${(S.anDays || 30) === k ? 'on' : ''}">${l}</button>`).join('')}</div></div><div id="a2AnBody">${d ? '' : `<div class="a2-grid">${'<div class="a2-kpi skel"></div>'.repeat(6)}</div>${skel(3)}`}</div>`;
    $('#a2AnD').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; S.anDays = +b.dataset.v; S.an = null; renderAnalytics(v); };
    if (d) paintAnalytics(d);
    try { const j = await api('/api/admin2/analytics?days=' + (S.anDays || 30)); S.an = j; if (S.tab === 'analytics') paintAnalytics(j); }
    catch(e){ const b = $('#a2AnBody'); if (b) b.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; }
  }
  function paintAnalytics(d){
    const box = $('#a2AnBody'); if (!box) return;
    const t = d.totals, k = d.days, tr = f => k.map(x => Number((d.tracked[x] || {})[f]) || 0);
    const since = d.trackedSince ? `Tracked since ${fmtDate(d.trackedSince)}` : '';
    box.innerHTML = `
      <div class="a2-grid">
        ${kpi('Active today', num(t.active1), `${num(t.active7)} this week · ${num(t.active30)} this month`, 'ok')}
        ${kpi('Total users', num(t.users), `${num(t.confirmed)} confirmed · ${num(t.banned)} banned`)}
        ${kpi('Messages', num(t.messages), `${num(t.convs)} chats saved`, 'acc')}
        ${kpi('Paid subscriptions', num(t.paid), 'PayPal subscribers')}
        ${kpi('API calls today', num(t.apiToday), `${num(t.apiUses)} all time · ${num(t.apiKeys)} keys`)}
        ${kpi('Images made', num(t.image), `last ${k.length} days`)}
      </div>
      <div class="a2-card"><div class="a2-card-h"><b>Site visits</b><span class="a2-mute">${d.visits && d.visits.since ? 'counted since ' + fmtDate(d.visits.since) : ''}</span></div><div class="a2-grid">${[['Last 24 hours', d.visits?.h24], ['Last week', d.visits?.d7], ['Last 3 weeks', d.visits?.d21], ['Last month', d.visits?.d30], ['Last 2 months', d.visits?.d60], ['Last 3 months', d.visits?.d90], ['Last 4 months', d.visits?.d120]].map(([l, v]) => kpi(l, num(v || 0), 'homepage visits')).join('')}</div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Sign-ups</b><span class="a2-mute">${num(Object.values(d.signups).reduce((a, b) => a + b, 0))} in ${k.length} days</span></div>${lineChart([{name: 'Sign-ups', color: COL[0], values: k.map(x => d.signups[x] || 0)}], k, {label: 'Sign-ups per day'})}</div>
      <div class="a2-card"><div class="a2-card-h"><b>Messages per day</b><span class="a2-mute">from saved chats</span></div>${lineChart([{name: 'User messages', color: COL[1], values: k.map(x => d.messages[x] || 0)}, {name: 'AI replies', color: COL[2], values: k.map(x => d.replies[x] || 0)}], k, {label: 'Messages per day'})}</div>
      <div class="a2-card"><div class="a2-card-h"><b>Feature usage per day</b><span class="a2-mute">${esc(since)}</span></div>${lineChart([{name: 'Chat', color: COL[0], values: tr('chat')}, {name: 'Images', color: COL[3], values: tr('image')}, {name: 'API', color: COL[1], values: tr('api')}, {name: 'LokiCode', color: COL[4], values: tr('lokicode')}, {name: 'Files', color: COL[6], values: tr('files')}, {name: 'EurekaWorld', color: COL[7], values: tr('eureka')}], k, {label: 'Feature usage'})}</div>
      <div class="a2-card"><div class="a2-card-h"><b>Daily active users</b><span class="a2-mute">${esc(since)}</span></div>${lineChart([{name: 'Active users', color: COL[5], values: tr('dau')}], k, {label: 'Daily active users', h: 130})}</div>
      <div class="a2-cards2">
        <div class="a2-card"><div class="a2-card-h"><b>Plans</b></div>${donut([{l: 'Ultimate', v: d.plans.ultimate || 0, c: '#fbbf24'}, {l: 'Pro', v: d.plans.pro || 0, c: '#a78bfa'}, {l: 'Free', v: d.plans.free || 0, c: '#60a5fa'}])}</div>
        <div class="a2-card"><div class="a2-card-h"><b>Sign-in method</b></div>${donut(Object.entries(d.providers).map(([l, v], i) => ({l: l === 'google' ? 'Google' : l === 'password' ? 'Email & password' : l, v, c: COL[i % COL.length]})))}</div>
      </div>
      <div class="a2-cards2">
        <div class="a2-card"><div class="a2-card-h"><b>Model usage</b><span class="a2-mute">AI replies in saved chats</span></div>${hbars(d.modelMessages)}</div>
        <div class="a2-card"><div class="a2-card-h"><b>Chat requests by model</b><span class="a2-mute">last ${k.length} days</span></div>${hbars(d.modelRequests)}</div>
      </div>
      <div class="a2-cards2">
        <div class="a2-card"><div class="a2-card-h"><b>Top users by messages</b></div><div class="a2-rank">${d.topByMessages.filter(u => u.messages).map((u, i) => `<button type="button" data-user="${esc(u.username)}"><em>${i + 1}</em><span dir="auto">${esc(u.displayName)}</span><small dir="ltr">@${esc(u.username)}</small><b>${num(u.messages)}</b></button>`).join('') || '<div class="a2-mute">No messages yet.</div>'}</div></div>
        <div class="a2-card"><div class="a2-card-h"><b>Top users by tokens</b></div><div class="a2-rank">${d.topByTokens.filter(u => u.tokens).map((u, i) => `<button type="button" data-user="${esc(u.username)}"><em>${i + 1}</em><span dir="auto">${esc(u.displayName)}</span><small dir="ltr">@${esc(u.username)}</small><b>${num(u.tokens)}</b></button>`).join('') || '<div class="a2-mute">No usage yet.</div>'}</div></div>
      </div>`;
    bindRows(box);
    try { window.LZAdminHooks && window.LZAdminHooks.analytics && window.LZAdminHooks.analytics(box, window.LZAdmin2.h, S.anDays || 30); } catch(_){}
  }

  /* ---------- chats & moderation ---------- */
  function renderChats(v){
    const sub = S.chSub || 'browse';
    v.innerHTML = `<div class="a2-filters"><div class="a2-seg" id="a2ChSub">${[['browse', 'Browse'], ['all', 'All messages'], ['search', 'Search all'], ['filter', 'Word filter hits'], ['reports', 'Reports']].map(([k, l]) => `<button type="button" data-v="${k}" class="${sub === k ? 'on' : ''}">${l}</button>`).join('')}</div></div><div id="a2ChBody"></div>`;
    $('#a2ChSub').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; S.chSub = b.dataset.v; renderChats(v); };
    ({browse: chBrowse, all: chAll, search: chSearch, filter: chFilter, reports: chReports}[sub] || chBrowse)($('#a2ChBody'));
  }
  function chBrowse(box){
    const u = S.chUser || '';
    box.innerHTML = `<div class="a2-tools"><label class="a2-search">${svg('<path d="M12 12a5 5 0 1 0-5-5 5 5 0 0 0 5 5zm0 2c-3.3 0-10 1.7-10 5v3h20v-3c0-3.3-6.7-5-10-5z"/>', 18)}<input id="a2ChU" list="a2ChUL" placeholder="Username" dir="ltr" value="${esc(u)}" autocomplete="off"></label><datalist id="a2ChUL">${S.users.slice(0, 400).map(x => `<option value="${esc(x.username)}">`).join('')}</datalist><button type="button" class="a2-btn pri" id="a2ChGo">Open chats</button></div><div class="a2-mute a2-note">Read-only. Every chat you open is written to the audit log.</div><div id="a2ChList" class="a2-list"></div>`;
    const go = async () => {
      const name = $('#a2ChU').value.trim().replace(/^@/, ''); if (!name) return toast('Type a username', true);
      S.chUser = name; const list = $('#a2ChList'); list.innerHTML = skel(4);
      try {
        const j = await api('/api/admin2/chats/user/' + encodeURIComponent(name));
        list.innerHTML = j.convs.length ? `<div class="a2-count">${num(j.convs.length)} chats of @${esc(j.username)}</div>` + j.convs.map(c => `<button type="button" class="a2-tk big" data-conv="${esc(c.id)}"><div><b dir="auto">${esc(c.title)}</b><div class="a2-mute" dir="auto">${esc(c.preview)}</div><small class="a2-mute">${num(c.messages)} messages · ${esc(ago(c.updatedAt))}</small></div><span class="a2-chev">›</span></button>`).join('') : '<div class="a2-empty">This user has no saved chats.</div>';
        $$('[data-conv]', list).forEach(b => b.onclick = () => openConv(j.username, b.dataset.conv));
      } catch(e){ list.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; }
    };
    $('#a2ChGo').onclick = go; $('#a2ChU').onkeydown = e => { if (e.key === 'Enter') go(); };
    if (u) go();
  }
  async function openConv(username, convId){
    openSheet(`<div class="a2-sheet-h">${skel(1)}</div>${skel(5)}`);
    let j; try { j = await api('/api/admin2/chats/user/' + encodeURIComponent(username) + '/' + encodeURIComponent(convId)); } catch(e){ $('#a2SheetBody').innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; return; }
    const c = j.conv; const b = $('#a2SheetBody');
    b.innerHTML = `<div class="a2-sheet-h"><div><h3 dir="auto">${esc(c.title)}</h3><div class="a2-mute"><span dir="ltr">@${esc(username)}</span> · ${num(c.messages.length)} messages · ${esc(fmtDate(c.updatedAt))}</div></div><button type="button" class="a2-ic" data-x aria-label="Close">✕</button></div>
      <div class="a2-thread">${c.messages.map(m => `<div class="a2-msg ${m.role === 'user' ? 'user' : 'agent'}"><div class="a2-msg-h"><b>${m.role === 'user' ? '@' + esc(username) : 'Lokizenith'}</b><span>${m.model ? esc(m.model) + ' · ' : ''}${esc(ago(m.ts))}${m.attachments ? ' · 📎' + m.attachments : ''}</span></div><div class="a2-msg-b" dir="auto">${esc(m.text.length > 3000 ? m.text.slice(0, 3000) + '…' : m.text) || '<i class="a2-mute">(no text)</i>'}</div></div>`).join('') || '<div class="a2-mute">Empty chat.</div>'}</div>
      <div class="a2-danger"><button type="button" class="a2-btn danger block" id="a2ConvDel">Delete this chat</button></div>`;
    $('[data-x]', b).onclick = closeSheet;
    $('#a2ConvDel').onclick = async e => { if (!(await confirmBox({title: 'Delete this chat?', body: `It is removed from @${username}'s account on every device. This cannot be undone.`, danger: true, okLabel: 'Delete chat'}))) return; if (await act(e.currentTarget, () => post('/api/admin2/chats/delete', {username, convId}), 'Chat deleted')){ closeSheet(); if (S.tab === 'chats' && (S.chSub || 'browse') === 'browse') renderChats($('#a2View')); } };
  }
  function chAll(box){
    box.innerHTML = `<div class="a2-tools"><label class="a2-search"><input id="a2AmQ" placeholder="Filter by text or username (optional)" dir="auto" value="${esc(S.amQ || '')}"></label><button type="button" class="a2-btn pri" id="a2AmGo">Load</button></div><div class="a2-mute a2-note">Every message ever sent, guests included. Guest messages are logged from when this update went live; registered history comes from saved chats.</div><div id="a2AmRes" class="a2-list"></div>`;
    let offset = 0;
    const load = async (more) => {
      const res = $('#a2AmRes'); if (!more) { offset = 0; res.innerHTML = skel(4); }
      try {
        const j = await api('/api/admin2/messages/all?limit=100&offset=' + offset + '&q=' + encodeURIComponent($('#a2AmQ').value.trim()));
        const rows = j.messages.map(m => `<div class="a2-log"><div class="a2-row sp"><b dir="ltr">${m.guest ? 'guest' : '@' + esc(m.username)}</b><small class="a2-mute">${esc(fmtDate(m.ts))}</small></div><span class="a2-mute">${esc(m.role)}${m.model ? ' · ' + esc(m.model) : ''}${m.title ? ' · ' + esc(m.title) : ''}</span><small dir="auto">${esc(m.text.slice(0, 600))}</small></div>`).join('');
        const head = `<div class="a2-count">${num(j.total)} messages · ${num(j.guestCount)} from guests</div>`;
        const btn = offset + j.messages.length < j.total ? '<button type="button" class="a2-btn" id="a2AmMore">Load more</button>' : '';
        if (more) { const old = $('#a2AmMore'); if (old) old.remove(); res.insertAdjacentHTML('beforeend', rows + btn); }
        else res.innerHTML = head + (rows || '<div class="a2-empty">No messages yet.</div>') + btn;
        offset += j.messages.length;
        const mb = $('#a2AmMore'); if (mb) mb.onclick = () => load(true);
      } catch(e){ res.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; }
    };
    $('#a2AmGo').onclick = () => { S.amQ = $('#a2AmQ').value; load(false); };
    $('#a2AmQ').onkeydown = e => { if (e.key === 'Enter') load(false); };
    load(false);
  }
  function chSearch(box){
    box.innerHTML = `<div class="a2-tools"><label class="a2-search">${svg('<path d="M15.5 14h-.8l-.3-.3A6.5 6.5 0 1 0 14 15.5l.3.3v.8l5 5 1.5-1.5zm-6 0a4.5 4.5 0 1 1 4.5-4.5A4.5 4.5 0 0 1 9.5 14z"/>', 18)}<input id="a2CsQ" placeholder="Words to find in every chat" dir="auto" value="${esc(S.csQ || '')}"></label><input class="a2-in" id="a2CsU" placeholder="Only @user (optional)" dir="ltr" style="max-width:190px"><button type="button" class="a2-btn pri" id="a2CsGo">Search</button></div><div id="a2CsRes" class="a2-list"></div>`;
    const go = async () => {
      const q = $('#a2CsQ').value.trim(); if (q.length < 2) return toast('Type at least 2 characters', true); S.csQ = q;
      const res = $('#a2CsRes'); res.innerHTML = skel(4);
      try {
        const j = await api('/api/admin2/chats/search?q=' + encodeURIComponent(q) + '&user=' + encodeURIComponent($('#a2CsU').value.trim()));
        const hl = s => esc(s).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), 'gi'), m => `<mark>${m}</mark>`);
        res.innerHTML = j.hits.length ? `<div class="a2-count">${num(j.hits.length)}${j.capped ? '+' : ''} matches</div>` + j.hits.map(x => `<button type="button" class="a2-tk big" data-u="${esc(x.username)}" data-c="${esc(x.convId)}"><div><b dir="ltr">@${esc(x.username)}</b> <span class="a2-mute" dir="auto">${esc(x.title)}</span><div dir="auto">…${hl(x.snippet)}…</div><small class="a2-mute">${esc(x.role)} · ${esc(ago(x.ts))}</small></div><span class="a2-chev">›</span></button>`).join('') : '<div class="a2-empty">No matches.</div>';
        $$('[data-c]', res).forEach(b => b.onclick = () => openConv(b.dataset.u, b.dataset.c));
      } catch(e){ res.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; }
    };
    $('#a2CsGo').onclick = go; $('#a2CsQ').onkeydown = e => { if (e.key === 'Enter') go(); };
  }
  async function chFilter(box){
    box.innerHTML = skel(4);
    try {
      const j = await api('/api/admin2/moderation');
      const open = j.queue.filter(x => x.status === 'open');
      box.innerHTML = `<div class="a2-card"><div class="a2-card-h"><div><b>Blocked by the word filter</b><div class="a2-mute">Filter is ${j.bannedEnabled ? 'on' : 'off'} · ${num(j.bannedWords.length)} words · edit them in Controls</div></div><div class="a2-row"><button type="button" class="a2-btn sm" id="a2ModAll" ${open.length ? '' : 'disabled'}>Dismiss all</button><button type="button" class="a2-btn sm ghost" id="a2ModClr">Clear reviewed</button></div></div>
        <div class="a2-list">${j.queue.map(x => `<div class="a2-log ${x.status === 'open' ? '' : 'dim'}"><div class="a2-row sp"><b dir="ltr">@${esc(x.username)}</b><small class="a2-mute">${esc(fmtDate(x.ts))}</small></div><span><span class="a2-chip ban" dir="auto">${esc(x.word)}</span> <span class="a2-mute">${esc(x.path)}</span></span><small dir="auto">${esc(x.excerpt)}</small>${x.status === 'open' ? `<div class="a2-row"><button type="button" class="a2-btn sm ghost" data-dis="${esc(x.id)}">Dismiss</button><button type="button" class="a2-btn sm ghost" data-user="${esc(x.username)}">Open user</button></div>` : '<small class="a2-mute">Reviewed</small>'}</div>`).join('') || '<div class="a2-empty">Nothing was blocked.</div>'}</div></div>`;
      $$('[data-dis]', box).forEach(b => b.onclick = async () => { if (await act(b, () => post('/api/admin2/moderation/resolve', {id: b.dataset.dis}), 'Dismissed')) chFilter(box); });
      $('#a2ModAll').onclick = async e => { if (await act(e.currentTarget, () => post('/api/admin2/moderation/resolve', {all: true}), 'All dismissed')) chFilter(box); };
      $('#a2ModClr').onclick = async e => { if (await act(e.currentTarget, () => post('/api/admin2/moderation/resolve', {clear: true}), 'Cleared')) chFilter(box); };
      bindRows(box);
    } catch(e){ box.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; }
  }
  async function chReports(box){
    box.innerHTML = skel(4);
    try {
      const j = await api('/api/admin/reports');
      const list = (j.reports || []).slice().sort((a, b) => b.createdAt - a.createdAt);
      box.innerHTML = `<div class="a2-count">${num(j.openCount || 0)} open of ${num(j.totalCount || 0)} reports from users about AI answers</div><div class="a2-list">${list.map(r => `<div class="a2-card"><div class="a2-card-h"><div><b dir="auto">${esc(r.category || 'Report')}</b> <span class="a2-mute" dir="ltr">@${esc(r.reporterUsername)}</span><div class="a2-mute">${esc(fmtDate(r.createdAt))} · ${esc(r.model || '')}</div></div><em class="a2-st ${r.status === 'resolved' ? 'closed' : r.status === 'reviewing' ? 'answered' : 'open'}">${esc(r.status)}</em></div>
        ${r.reason ? `<p dir="auto">${esc(r.reason)}</p>` : ''}<div class="a2-thread"><div class="a2-msg user"><div class="a2-msg-b" dir="auto">${esc(String(r.userPrompt || '').slice(0, 800))}</div></div><div class="a2-msg agent"><div class="a2-msg-b" dir="auto">${esc(String(r.aiResponse || '').slice(0, 1200))}</div></div></div>
        <div class="a2-row wrap">${r.status !== 'reviewing' ? `<button type="button" class="a2-btn sm" data-rs="reviewing" data-id="${esc(r.id)}">Reviewing</button>` : ''}${r.status !== 'resolved' ? `<button type="button" class="a2-btn sm pri" data-rs="resolved" data-id="${esc(r.id)}">Resolve</button>` : `<button type="button" class="a2-btn sm" data-rs="open" data-id="${esc(r.id)}">Reopen</button>`}<button type="button" class="a2-btn sm ghost" data-rdel="${esc(r.id)}">Delete</button></div></div>`).join('') || '<div class="a2-empty">No reports.</div>'}</div>`;
      $$('[data-rs]', box).forEach(b => b.onclick = async () => { if (await act(b, () => post('/api/admin/reports/' + encodeURIComponent(b.dataset.id) + '/status', {status: b.dataset.rs}), 'Updated')) chReports(box); });
      $$('[data-rdel]', box).forEach(b => b.onclick = async () => { if (!(await confirmBox({title: 'Delete this report?', danger: true, okLabel: 'Delete'}))) return; if (await act(b, () => api('/api/admin/reports/' + encodeURIComponent(b.dataset.rdel), {method: 'DELETE'}), 'Report deleted')) chReports(box); });
    } catch(e){ box.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; }
  }

  /* ---------- API control ---------- */
  async function renderApi(v){
    v.innerHTML = `<div class="a2-grid">${'<div class="a2-kpi skel"></div>'.repeat(4)}</div>${skel(4)}`;
    let j; try { j = await api('/api/admin2/api-control'); } catch(e){ v.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; return; }
    if (S.tab !== 'api') return;
    const q = (S.apiQ || '').toLowerCase();
    v.innerHTML = `
      <div class="a2-card ${j.enabled ? '' : 'warn'}"><div class="a2-card-h"><div><b>Developer API</b><div class="a2-mute">${j.enabled ? 'On: all keys work at lokizenith.com/api/v1' : 'OFF: every API request gets “turned off” right now'}</div></div><label class="a2-switch"><input type="checkbox" id="a2ApiOn" ${j.enabled ? 'checked' : ''}><span></span></label></div></div>
      <div class="a2-grid">${kpi('Keys', num(j.totals.keys), `${num(j.totals.paused)} paused`)}${kpi('Requests today', num(j.totals.today), 'all keys', 'acc')}${kpi('Requests all time', num(j.totals.uses))}${kpi('Active keys today', num(j.keys.filter(k => k.usedToday).length), 'used at least once', 'ok')}</div>
      <div class="a2-card"><div class="a2-card-h"><b>API requests, last 14 days</b></div>${barChart(Object.fromEntries(j.byDay.map(d => [d.day, d.api])))}</div>
      <div class="a2-tools"><label class="a2-search">${svg('<path d="M15.5 14h-.8l-.3-.3A6.5 6.5 0 1 0 14 15.5l.3.3v.8l5 5 1.5-1.5zm-6 0a4.5 4.5 0 1 1 4.5-4.5A4.5 4.5 0 0 1 9.5 14z"/>', 18)}<input id="a2ApiQ" type="search" placeholder="Filter by user or key name" value="${esc(S.apiQ || '')}" dir="auto"></label></div>
      <div class="a2-list" id="a2ApiList"></div>`;
    const paint = () => {
      const qq = (S.apiQ || '').toLowerCase();
      const rows = j.keys.filter(k => !qq || `${k.username} ${k.name} ${k.masked}`.toLowerCase().includes(qq));
      $('#a2ApiList').innerHTML = rows.map(k => { const o = k.override || {}; return `<div class="a2-keyrow ${o.disabled ? 'off' : ''}">
        <div class="a2-row sp"><div><b dir="auto">${esc(k.name)}</b> <span class="a2-chip">${esc(k.kind)}</span>${o.disabled ? ' <span class="a2-chip ban">Paused</span>' : ''}<div class="a2-mute"><span dir="ltr">${esc(k.masked)}</span> · <span dir="ltr">@${esc(k.username)}</span></div></div><label class="a2-switch" title="Key active"><input type="checkbox" data-kon="${esc(k.id)}" ${o.disabled ? '' : 'checked'}><span></span></label></div>
        <div class="a2-mini sm"><div><small>Today</small><b>${num(k.usedToday)}</b></div><div><small>All time</small><b>${num(k.uses)}</b></div><div><small>Last used</small><b>${esc(k.lastUsedAt ? ago(k.lastUsedAt) : 'never')}</b></div></div>
        <div class="a2-row wrap"><input class="a2-in" type="number" min="0" placeholder="Per day" value="${o.perDay || ''}" data-pd="${esc(k.id)}" aria-label="Custom requests per day"><input class="a2-in" type="number" min="0" placeholder="Per minute" value="${o.perMinute || ''}" data-pm="${esc(k.id)}" aria-label="Custom requests per minute"><button type="button" class="a2-btn sm" data-klim="${esc(k.id)}">Save limits</button><button type="button" class="a2-btn sm ghost" data-krev="${esc(k.id)}" data-u="${esc(k.username)}">Revoke</button></div></div>`; }).join('') || '<div class="a2-empty">No API keys.</div>';
      $$('[data-kon]').forEach(c => c.onchange = async () => { const on = c.checked; if (!on && !(await confirmBox({title: 'Pause this key?', body: 'Apps using it stop working until you turn it back on.', danger: true, okLabel: 'Pause'}))){ c.checked = true; return; } if (!(await act(null, () => post('/api/admin2/api-control/key', {id: c.dataset.kon, disabled: !on}), on ? 'Key active' : 'Key paused'))) c.checked = !on; else renderApi(v); });
      $$('[data-klim]').forEach(b => b.onclick = async () => { const id = b.dataset.klim; if (await act(b, () => post('/api/admin2/api-control/key', {id, perDay: +$(`[data-pd="${CSS.escape(id)}"]`).value || 0, perMinute: +$(`[data-pm="${CSS.escape(id)}"]`).value || 0}), 'Limits saved (empty = normal limits)')) renderApi(v); });
      $$('[data-krev]').forEach(b => b.onclick = async () => { if (!(await confirmBox({title: 'Revoke this API key?', body: '@' + b.dataset.u + ': apps using it stop working right away. This cannot be undone.', danger: true, okLabel: 'Revoke'}))) return; if (await act(b, () => post('/api/admin2/api-keys/revoke', {username: b.dataset.u, id: b.dataset.krev}), 'Key revoked')) renderApi(v); });
    };
    $('#a2ApiQ').oninput = e => { S.apiQ = e.target.value; paint(); };
    $('#a2ApiOn').onchange = async e => { const on = e.target.checked; if (!on && !(await confirmBox({title: 'Turn the whole API off?', body: 'Every API key stops working until you turn it back on.', danger: true, okLabel: 'Turn off'}))){ e.target.checked = true; return; } if (await act(null, () => post('/api/admin2/controls', {flag: {id: 'api', enabled: on}}), on ? 'API on' : 'API off')) renderApi(v); else e.target.checked = !on; };
    paint();
  }

  /* ---------- controls ---------- */
  async function renderControls(v){
    v.innerHTML = skel(5);
    let c; try { c = await api('/api/admin2/controls'); } catch(e){ v.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; return; }
    if (S.tab !== 'controls') return;
    const bs = c.bannerSchedule; const toLocal = ts => { const d = new Date(ts - new Date(ts).getTimezoneOffset() * 6e4); return d.toISOString().slice(0, 16); };
    v.innerHTML = `
      <div class="a2-card"><div class="a2-card-h"><div><b>Features</b><div class="a2-mute">Turn a feature off for everyone. Admins can still use it to test.</div></div></div>
        <div class="a2-toggles">${c.flags.map(f => `<label class="a2-tog"><span>${esc(f.label)}</span><span class="a2-switch"><input type="checkbox" data-flag="${esc(f.id)}" ${f.enabled ? 'checked' : ''}><span></span></span></label>`).join('')}</div></div>
      <div class="a2-card"><div class="a2-card-h"><div><b>AI models</b><div class="a2-mute">Switch models on or off and give each one its own instructions.</div></div></div>
        ${c.models.map(m => `<div class="a2-model"><div class="a2-row sp"><b>${esc(m.label)}</b><label class="a2-switch"><input type="checkbox" data-model="${esc(m.id)}" ${m.enabled ? 'checked' : ''}><span></span></label></div><textarea class="a2-in" rows="3" dir="auto" maxlength="4000" data-mdir="${esc(m.id)}" placeholder="Extra instructions only for ${esc(m.label)} (persona, tone, rules)">${esc(m.directive)}</textarea><div class="a2-row end"><button type="button" class="a2-btn sm" data-msave="${esc(m.id)}">Save instructions</button></div></div>`).join('')}
        <label class="a2-lbl">Instructions for every model<textarea class="a2-in" id="a2GDir" rows="3" dir="auto" maxlength="4000" placeholder="Applies to all chats, files and the API">${esc(c.globalAiDirective)}</textarea></label><div class="a2-row end"><button type="button" class="a2-btn sm" id="a2GDirSave">Save</button></div></div>
      <div class="a2-card"><div class="a2-card-h"><div><b>Word filter</b><div class="a2-mute">Messages with these words are blocked (chat, LokiCode, images, API). One per line or comma.</div></div><label class="a2-switch"><input type="checkbox" id="a2BwOn" ${c.bannedEnabled ? 'checked' : ''}><span></span></label></div>
        <textarea class="a2-in" id="a2Bw" rows="4" dir="auto" placeholder="word one&#10;word two">${esc(c.bannedWords.join('\n'))}</textarea><div class="a2-row sp"><small class="a2-mute">${num(c.bannedWords.length)} words · blocked messages show in Chats → Word filter hits</small><button type="button" class="a2-btn sm" id="a2BwSave">Save words</button></div></div>
      <div class="a2-card"><div class="a2-card-h"><div><b>Scheduled banner</b><div class="a2-mute">${bs && bs.state !== 'done' ? `${bs.state === 'live' ? 'Live now' : 'Scheduled'}: “${esc(bs.text)}” ${esc(fmtDate(bs.startAt))} → ${esc(fmtDate(bs.endAt))}` : 'Show the top banner automatically between two times.'}</div></div>${bs && bs.state !== 'done' ? '<button type="button" class="a2-btn sm ghost" id="a2BsCancel">Cancel</button>' : ''}</div>
        <div class="a2-form"><input class="a2-in" id="a2BsT" dir="auto" maxlength="240" placeholder="Banner text" value="${esc(bs && bs.state !== 'done' ? bs.text : '')}">
        <div class="a2-row"><label class="a2-lbl">Starts<input class="a2-in" type="datetime-local" id="a2BsS" value="${toLocal(bs && bs.state !== 'done' ? bs.startAt : Date.now() + 36e5)}"></label><label class="a2-lbl">Ends<input class="a2-in" type="datetime-local" id="a2BsE" value="${toLocal(bs && bs.state !== 'done' ? bs.endAt : Date.now() + 864e5)}"></label></div>
        <div class="a2-row"><select class="a2-sel" id="a2BsC">${['emerald', 'gold', 'cyber', 'crimson'].map(x => `<option ${(bs && bs.theme) === x ? 'selected' : ''}>${x}</option>`).join('')}</select><button type="button" class="a2-btn pri" id="a2BsSave">Schedule banner</button></div></div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Sign-ups & limits</b></div>
        <div class="a2-toggles"><label class="a2-tog"><span>New sign-ups open</span><span class="a2-switch"><input type="checkbox" id="a2Reg" ${c.allowRegistrations ? 'checked' : ''}><span></span></span></label><label class="a2-tog"><span>Google sign-in</span><span class="a2-switch"><input type="checkbox" id="a2GO" ${c.allowGoogleOAuth ? 'checked' : ''}><span></span></span></label></div>
        <div class="a2-row"><label class="a2-lbl">Free daily tokens<input class="a2-in" type="number" id="a2DL" min="1000" value="${c.defaultDailyLimit}"></label><label class="a2-lbl">Referral bonus<input class="a2-in" type="number" id="a2RB" min="0" value="${c.referralBonus}"></label></div><div class="a2-row end"><button type="button" class="a2-btn sm" id="a2LimSave">Save limits</button></div></div>`;
    const save = (body, msg) => act(null, () => post('/api/admin2/controls', body), msg);
    $$('[data-flag]', v).forEach(x => x.onchange = async () => { const on = x.checked; const lbl = x.closest('.a2-tog').firstElementChild.textContent; if (!on && !(await confirmBox({title: `Turn off ${lbl}?`, body: 'Regular users can’t use it until you turn it back on.', danger: true, okLabel: 'Turn off'}))){ x.checked = true; return; } if (!(await save({flag: {id: x.dataset.flag, enabled: on}}, `${lbl} ${on ? 'on' : 'off'}`))) x.checked = !on; });
    $$('[data-model]', v).forEach(x => x.onchange = async () => { const on = x.checked; if (!on && !(await confirmBox({title: 'Turn this model off?', body: 'Users can’t chat with it until you turn it back on.', danger: true, okLabel: 'Turn off'}))){ x.checked = true; return; } if (!(await save({model: {id: x.dataset.model, enabled: on}}, on ? 'Model on' : 'Model off'))) x.checked = !on; });
    $$('[data-msave]', v).forEach(b => b.onclick = () => act(b, () => post('/api/admin2/controls', {model: {id: b.dataset.msave, directive: $(`[data-mdir="${CSS.escape(b.dataset.msave)}"]`).value}}), 'Instructions saved'));
    $('#a2GDirSave').onclick = e => act(e.currentTarget, () => post('/api/admin2/controls', {globalAiDirective: $('#a2GDir').value}), 'Saved');
    $('#a2BwOn').onchange = async e => { if (!(await save({bannedEnabled: e.target.checked}, e.target.checked ? 'Filter on' : 'Filter off'))) e.target.checked = !e.target.checked; };
    $('#a2BwSave').onclick = e => act(e.currentTarget, () => post('/api/admin2/controls', {bannedWords: $('#a2Bw').value.split(/[\n,]+/).map(s => s.trim()).filter(Boolean)}), 'Words saved').then(r => r && renderControls(v));
    $('#a2BsSave').onclick = async e => { const startAt = new Date($('#a2BsS').value).getTime(), endAt = new Date($('#a2BsE').value).getTime(); if (await act(e.currentTarget, () => post('/api/admin2/controls', {bannerSchedule: {text: $('#a2BsT').value.trim(), theme: $('#a2BsC').value, startAt, endAt}}), 'Banner scheduled')) renderControls(v); };
    if ($('#a2BsCancel')) $('#a2BsCancel').onclick = async e => { if (await act(e.currentTarget, () => post('/api/admin2/controls', {bannerSchedule: null}), 'Schedule cancelled')) renderControls(v); };
    $('#a2Reg').onchange = async e => { const on = e.target.checked; if (!on && !(await confirmBox({title: 'Close sign-ups?', body: 'Nobody new can create an account until you open them again.', danger: true, okLabel: 'Close sign-ups'}))){ e.target.checked = true; return; } if (!(await save({allowRegistrations: on}, on ? 'Sign-ups open' : 'Sign-ups closed'))) e.target.checked = !on; };
    $('#a2GO').onchange = async e => { if (!(await save({allowGoogleOAuth: e.target.checked}, 'Saved'))) e.target.checked = !e.target.checked; };
    $('#a2LimSave').onclick = e => act(e.currentTarget, () => post('/api/admin2/controls', {defaultDailyLimit: +$('#a2DL').value, referralBonus: +$('#a2RB').value}), 'Limits saved');
  }

  /* ---------- system ---------- */
  async function renderSystem(v){
    if (!S.sys) v.innerHTML = `<div class="a2-grid">${'<div class="a2-kpi skel"></div>'.repeat(6)}</div>${skel(4)}`;
    try { S.sys = await api('/api/admin2/system'); } catch(e){ v.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; return; }
    if (S.tab !== 'system') return;
    const s = S.sys, st = s.storage;
    const up = x => { const d = Math.floor(x / 86400), h = Math.floor(x % 86400 / 3600), m = Math.floor(x % 3600 / 60); return (d ? d + 'd ' : '') + (h ? h + 'h ' : '') + m + 'm'; };
    const dbTone = !st.ready ? 'bad' : st.writesPausedUntil ? 'warn' : st.dirty ? 'acc' : 'ok';
    v.innerHTML = `
      <div class="a2-grid">
        ${kpi('Server', 'Online', esc(s.service.revision), 'ok')}
        ${kpi('Uptime', up(s.service.uptimeSec), 'since ' + esc(fmtDate(s.service.startedAt)))}
        ${kpi('Memory', num(s.memory.rssMb) + ' MB', `heap ${num(s.memory.heapUsedMb)}/${num(s.memory.heapTotalMb)} MB`)}
        ${kpi('Database', !st.ready ? 'Not ready' : st.writesPausedUntil ? 'Paused' : st.dirty ? 'Saving…' : 'Saved', `${esc(st.mode)} · ${num(st.docsToday)} writes today`, dbTone)}
        ${kpi('Errors', num(s.logs.errors), `${num(s.logs.warnings)} warnings since start`, s.logs.errors ? 'warn' : '')}
        ${kpi('Sessions', num(s.counts.sessions), `${num(s.counts.users)} accounts`)}
      </div>
      <div class="a2-card"><div class="a2-card-h"><b>Database</b><div class="a2-row"><button type="button" class="a2-btn sm pri" id="a2Flush">Save everything now</button><button type="button" class="a2-btn sm ghost" id="a2Orphan">Remove orphan sessions</button></div></div>
        <dl class="a2-dl"><dt>Storage</dt><dd>${esc(st.mode)}${st.project ? ` · <span dir="ltr">${esc(st.project)}</span>` : ''}</dd><dt>Last save</dt><dd>${st.lastFlushAt ? esc(fmtDate(st.lastFlushAt)) + ' (' + esc(ago(st.lastFlushAt)) + ')' : '—'}</dd><dt>Saves</dt><dd>${num(st.flushOk)} ok · ${num(st.flushFail)} failed · ${num(st.docsWritten)} documents written since start</dd>${st.lastError ? `<dt>Last error</dt><dd dir="ltr">${esc(st.lastError)} (${esc(ago(st.lastFailAt))})</dd>` : ''}${st.writesPausedUntil ? `<dt>Paused until</dt><dd>${esc(fmtDate(st.writesPausedUntil))}</dd>` : ''}</dl></div>
      <div class="a2-card"><div class="a2-card-h"><b>Data in memory</b></div><div class="a2-mini">${Object.entries({Accounts: s.counts.users, 'Synced users': s.counts.userData, Sessions: s.counts.sessions, Tickets: s.counts.tickets, 'Audit entries': s.counts.auditLogs, Notifications: s.counts.notifications, 'Team chats': s.counts.teamChats, 'Shared links': s.counts.sharedLinks}).map(([k, n]) => `<div><small>${esc(k)}</small><b>${num(n)}</b></div>`).join('')}</div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Engines</b><span class="a2-mute">admin only</span></div><div class="a2-prov">${s.providers.map(p => { const stt = !p.configuredKeys ? 'off' : p.hotKeys === 0 ? 'bad' : (p.lastStatus && p.lastStatus !== 200 && (p.lastFailAt || 0) > (p.lastOkAt || 0)) ? 'warn' : 'ok'; return `<div class="a2-prov-row"><i class="a2-led ${stt}"></i><div><b>${esc(p.name)}</b><small>${p.configuredKeys ? `${p.hotKeys}/${p.configuredKeys} keys ready` : 'no key'}${p.lastModel ? ' · ' + esc(p.lastModel) : ''}</small></div><span class="a2-lat">${p.avgTtftMs ? num(p.avgTtftMs) + ' ms' : '—'}</span><em>${num(p.ok || 0)}✓ ${num(p.fail || 0)}✗</em></div>`; }).join('') || '<div class="a2-mute">No providers.</div>'}</div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Server</b></div><dl class="a2-dl"><dt>Service</dt><dd dir="ltr">${esc(s.service.name)} · ${esc(s.service.revision)}</dd><dt>Runtime</dt><dd dir="ltr">Node ${esc(s.service.node)} · ${esc(s.service.platform)} · ${num(s.service.cpus)} CPU · load ${esc(s.service.loadAvg.join(' / '))}</dd><dt>Machine memory</dt><dd>${num(s.memory.systemFreeMb)} MB free of ${num(s.memory.systemTotalMb)} MB</dd></dl></div>
      <div class="a2-card"><div class="a2-card-h"><b>Error log</b><div class="a2-row"><div class="a2-seg" id="a2LogF">${[['all', 'All'], ['error', 'Errors'], ['warn', 'Warnings']].map(([k, l]) => `<button type="button" data-v="${k}" class="${(S.logF || 'all') === k ? 'on' : ''}">${l}</button>`).join('')}</div><button type="button" class="a2-btn sm ghost" id="a2LogClr">Clear</button></div></div><div id="a2Logs" class="a2-logs">${skel(3)}</div><small class="a2-mute">Keys and passwords are hidden automatically.</small></div>`;
    const loadLogs = async () => { const box = $('#a2Logs'); if (!box) return; try { const j = await api('/api/admin2/system/logs?level=' + (S.logF || 'all')); box.innerHTML = j.lines.map(l => `<div class="a2-logline ${l.level}"><span>${esc(new Date(l.ts).toLocaleTimeString([], {timeZone: 'Asia/Jerusalem', hour12: false}))}</span><code dir="ltr">${esc(l.text)}</code></div>`).join('') || '<div class="a2-mute">No errors or warnings since the server started.</div>'; } catch(e){ box.innerHTML = `<div class="a2-mute">${esc(e.message)}</div>`; } };
    $('#a2LogF').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; S.logF = b.dataset.v; $$('#a2LogF button').forEach(x => x.classList.toggle('on', x === b)); loadLogs(); };
    $('#a2LogClr').onclick = async e => { if (await confirmBox({title: 'Clear the log?', body: 'This only clears the list here.', okLabel: 'Clear'})) { if (await act(e.currentTarget, () => post('/api/admin2/system/logs/clear'), 'Log cleared')) loadLogs(); } };
    $('#a2Flush').onclick = async e => { if (await act(e.currentTarget, () => post('/api/admin2/system/flush'))) renderSystem(v); };
    $('#a2Orphan').onclick = async e => { if (await confirmBox({title: 'Remove orphan sessions?', body: 'Removes sign-ins that belong to deleted accounts. Nobody real is signed out.', okLabel: 'Remove'})) { if (await act(e.currentTarget, () => post('/api/admin2/system/purge-sessions'))) renderSystem(v); } };
    loadLogs();
  }

  /* ---------- bulk actions ---------- */
  function bulkBar(){
    let bar = $('#a2Bulk');
    if (!S.selMode){ if (bar) bar.remove(); return; }
    if (!bar){ bar = document.createElement('div'); bar.id = 'a2Bulk'; bar.className = 'a2-bulk'; $('#lzA2 .a2-main').appendChild(bar); }
    const n = S.sel.size;
    bar.innerHTML = `<div class="a2-row sp"><b>${n} selected</b><div class="a2-row"><button type="button" class="a2-btn sm ghost" data-ba="all">Select shown</button><button type="button" class="a2-btn sm ghost" data-ba="none">Clear</button></div></div><div class="a2-bulk-acts">${[['plan', 'Plan'], ['gift', 'Gift tokens'], ['notify', 'Message'], ['reset', 'Reset usage'], ['ban', 'Ban'], ['unban', 'Unban'], ['delete', 'Delete']].map(([k, l]) => `<button type="button" class="a2-btn sm ${k === 'delete' || k === 'ban' ? 'danger' : ''}" data-bk="${k}" ${n ? '' : 'disabled'}>${l}</button>`).join('')}</div>`;
    $('[data-ba="all"]', bar).onclick = () => { filtered().slice(0, S.page * S.per).forEach(u => { if (!u.isRootAdmin) S.sel.add(u.username); }); renderUserList(); };
    $('[data-ba="none"]', bar).onclick = () => { S.sel.clear(); renderUserList(); };
    $$('[data-bk]', bar).forEach(b => b.onclick = () => bulkForm(b.dataset.bk));
  }
  function bulkForm(kind){
    const names = Array.from(S.sel); const n = names.length;
    const forms = {
      plan: `<div class="a2-row"><select class="a2-sel" id="a2BkPlan"><option value="pro">Pro</option><option value="ultimate">Ultimate</option><option value="free">Free</option></select><input class="a2-in" type="number" id="a2BkDays" min="0" placeholder="Days (empty = permanent)"></div>`,
      gift: `<input class="a2-in" type="number" id="a2BkAmt" min="1" value="25000">`,
      notify: `<input class="a2-in" id="a2BkT" dir="auto" maxlength="120" placeholder="Title"><textarea class="a2-in" id="a2BkM" rows="3" dir="auto" maxlength="1200" placeholder="Message"></textarea>`,
      reset: `<p class="a2-mute">Gives each selected user a fresh daily allowance now.</p>`,
      ban: `<input class="a2-in" id="a2BkWhy" dir="auto" placeholder="Reason"><select class="a2-sel" id="a2BkBanD"><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option><option value="0">Permanent</option></select>`,
      unban: `<p class="a2-mute">Lifts the ban on each selected user.</p>`,
      delete: `<p class="a2-mute">Permanently deletes ${n} account(s) with their chats and data. Root and your own account are skipped.</p><label class="a2-lbl">Type <b>DELETE ${n}</b> to confirm<input class="a2-in" id="a2BkConf" autocomplete="off"></label>`
    };
    const title = {plan: 'Set plan', gift: 'Gift tokens', notify: 'Send a message', reset: 'Reset usage', ban: 'Ban users', unban: 'Unban users', delete: 'Delete accounts'}[kind];
    openSheet(`<div class="a2-sheet-h"><div><h3>${esc(title)}</h3><div class="a2-mute">${n} selected: ${esc(names.slice(0, 6).map(x => '@' + x).join(', '))}${n > 6 ? ' +' + (n - 6) : ''}</div></div><button type="button" class="a2-ic" data-x aria-label="Close">✕</button></div><div class="a2-form">${forms[kind]}<div class="a2-row end"><button type="button" class="a2-btn ${kind === 'delete' || kind === 'ban' ? 'danger' : 'pri'}" id="a2BkGo">${esc(title)}</button></div></div>`);
    const b = $('#a2SheetBody'); $('[data-x]', b).onclick = closeSheet;
    $('#a2BkGo').onclick = async e => {
      const body = {usernames: names, action: kind};
      if (kind === 'plan'){ body.plan = $('#a2BkPlan').value; body.days = +$('#a2BkDays').value || 0; }
      if (kind === 'gift') body.amount = +$('#a2BkAmt').value || 0;
      if (kind === 'notify'){ body.title = $('#a2BkT').value.trim(); body.message = $('#a2BkM').value.trim(); }
      if (kind === 'ban'){ body.reason = $('#a2BkWhy').value.trim(); body.days = +$('#a2BkBanD').value; if (!body.reason) return toast('Add a reason first', true); if (!(await confirmBox({title: `Ban ${n} user(s)?`, body: body.reason, danger: true, okLabel: 'Ban'}))) return; }
      if (kind === 'delete'){ body.confirm = $('#a2BkConf').value.trim(); if (body.confirm !== `DELETE ${n}`) return toast(`Type DELETE ${n} first`, true); }
      if (kind === 'plan' && !(await confirmBox({title: `Change the plan of ${n} user(s)?`, body: `${body.plan}${body.days ? ' for ' + body.days + ' days' : ' (permanent)'}`, okLabel: 'Apply'}))) return;
      const r = await act(e.currentTarget, () => post('/api/admin2/bulk', body));
      if (r){ closeSheet(); if (kind === 'delete') S.sel.clear(); loadUsers(); }
    };
  }

  /* ---------- extra user-sheet actions ---------- */
  function userExtrasHtml(u, iAmRoot){
    return `
      <details class="a2-acc"><summary>Sessions & devices</summary><div class="a2-form" id="a2Sess"><div class="a2-mute">Loading…</div></div></details>
      <details class="a2-acc"><summary>Data & chats</summary><div class="a2-form"><div class="a2-row wrap">
        <button type="button" class="a2-btn" id="a2ViewChats">View chats</button>
        <button type="button" class="a2-btn" id="a2Export">Export data (JSON)</button>
        ${!u.emailConfirmed && (u.pendingEmail || u.email) ? '<button type="button" class="a2-btn" id="a2Verify">Mark email as confirmed</button>' : ''}</div>
        <label class="a2-lbl">Plan until a date<div class="a2-row"><select class="a2-sel" id="a2UntilPlan"><option value="pro">Pro</option><option value="ultimate">Ultimate</option></select><input class="a2-in" type="date" id="a2Until"><button type="button" class="a2-btn" id="a2UntilGo">Grant</button></div></label>
      </div></details>
      <details class="a2-acc"><summary>Merge into another account</summary><div class="a2-form">
        <p class="a2-mute">Moves this user’s chats and API keys into the account you pick. You can delete this account afterwards.</p>
        <input class="a2-in" id="a2MergeTo" dir="ltr" placeholder="@username to keep" list="a2MergeL" autocomplete="off"><datalist id="a2MergeL">${S.users.slice(0, 400).map(x => `<option value="${esc(x.username)}">`).join('')}</datalist>
        <label class="a2-check"><input type="checkbox" id="a2MergeDel"> Delete @${esc(u.username)} after merging</label>
        <div class="a2-row"><button type="button" class="a2-btn" id="a2MergeGo" ${u.isRootAdmin ? 'disabled' : ''}>Merge</button></div></div></details>`;
  }
  function bindUserExtras(b, u, again){
    const name = u.username;
    const loadSess = async () => {
      const box = $('#a2Sess', b); if (!box) return;
      try {
        const j = await api('/api/admin2/user/' + encodeURIComponent(name) + '/sessions');
        box.innerHTML = `<div class="a2-mute">${num(j.sessions.length)} signed-in session(s)${j.online ? ' · online now' : ''}</div>` + j.sessions.map((s, i) => `<div class="a2-code"><b dir="ltr">Session ${i + 1}</b><span>signed in ${esc(fmtDate(s.createdAt))}</span><button type="button" class="a2-btn sm ghost" data-sid="${esc(s.sid)}">Sign out</button></div>`).join('') + (j.devices.length ? `<div class="a2-lbl">Recent devices</div>` + j.devices.map(d => `<div class="a2-code dim"><b>${esc(d.deviceType)}</b><span>${esc([d.os, d.browser].filter(Boolean).join(' · '))}${d.ip ? ' · ' + esc(d.ip) : ''}${d.updatedAt ? ' · ' + esc(ago(d.updatedAt)) : ''}</span></div>`).join('') : '');
        $$('[data-sid]', box).forEach(x => x.onclick = async () => { if (!(await confirmBox({title: 'Sign out this session?', body: `That device of @${name} is signed out right away.`, okLabel: 'Sign out'}))) return; if (await act(x, () => post('/api/admin2/user/session-revoke', {username: name, sid: x.dataset.sid}))) loadSess(); });
      } catch(e){ box.innerHTML = `<div class="a2-mute">${esc(e.message)}</div>`; }
    };
    const det = $('#a2Sess', b).closest('details'); det.addEventListener('toggle', () => { if (det.open) loadSess(); });
    $('#a2ViewChats', b).onclick = () => { closeSheet(); S.chSub = 'browse'; S.chUser = name; go('chats'); };
    $('#a2Export', b).onclick = async e => {
      const j = await act(e.currentTarget, () => api('/api/admin2/user/' + encodeURIComponent(name) + '/export'), 'Export ready');
      if (!j) return; const blob = new Blob([JSON.stringify(j, null, 2)], {type: 'application/json'});
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `lokizenith-${name}-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
    if ($('#a2Verify', b)) $('#a2Verify', b).onclick = async e => { if (!(await confirmBox({title: 'Mark email as confirmed?', body: `${u.pendingEmail || u.email} is marked confirmed without sending an email.`, okLabel: 'Confirm email'}))) return; if (await act(e.currentTarget, () => post('/api/admin2/user/verify-email', {username: name}))) again(); };
    const d0 = new Date(Date.now() + 30 * 864e5); $('#a2Until', b).value = d0.toISOString().slice(0, 10); $('#a2Until', b).min = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    $('#a2UntilGo', b).onclick = async e => {
      const end = new Date($('#a2Until', b).value + 'T23:59:00').getTime(); const days = Math.ceil((end - Date.now()) / 864e5);
      if (!(days >= 1)) return toast('Pick a future date', true);
      if (await act(e.currentTarget, () => post('/api/admin/user-plan', {username: name, plan: $('#a2UntilPlan', b).value, durationMode: 'timed', durationAmount: days, durationUnit: 'days'}), `Plan granted for ${days} days`)) again();
    };
    $('#a2MergeGo', b).onclick = async e => {
      const into = $('#a2MergeTo', b).value.trim().replace(/^@/, ''); if (!into) return toast('Pick the account to keep', true);
      const del = $('#a2MergeDel', b).checked;
      if (!(await confirmBox({title: `Merge @${name} into @${into}?`, body: del ? `Chats and keys move to @${into}, then @${name} is deleted forever.` : `Chats and keys move to @${into}.`, danger: del, typed: del ? name : null, okLabel: 'Merge'}))) return;
      const r = await act(e.currentTarget, () => post('/api/admin2/user/merge', {from: name, into, deleteSource: del}));
      if (r){ loadUsers(); if (del) closeSheet(); else again(); }
    };
  }

  // Take over the Admin button (the classic suite stays reachable from the panel).
  document.addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('#adminPanelBtn');
    if (!b || window.__lzAdmClassic) return;
    e.preventDefault(); e.stopImmediatePropagation(); open();
  }, true);
  window.LZAdmin2 = {open, close, go, badge, openUser, _state: S, h: {api, post, esc, toast, act, openSheet, closeSheet, confirmBox, fmtDate, ago, num, svg, avatar}};
})();
