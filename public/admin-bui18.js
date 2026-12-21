/* BUI-18 admin upgrades: Notifications, Emails (compose), Quick Tools pages + extra analytics.
 * Loaded BEFORE admin-v2.js (registers tabs through window.LZAdminTabs); render functions get admin helpers `h`. */
(function(){
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const skel = (n = 3) => '<div class="a2-skel"><span></span><div><i></i><i></i></div></div>'.repeat(n);
  const PATHS = {
    notifs: '<path d="M12 22a2.5 2.5 0 0 0 2.5-2.5h-5A2.5 2.5 0 0 0 12 22zm7-6V11a7 7 0 0 0-5-6.7V3a2 2 0 0 0-4 0v1.3A7 7 0 0 0 5 11v5l-2 2v1h18v-1z"/>',
    emails: '<path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4-8 5-8-5V6l8 5 8-5z"/>',
    quick: '<path d="M7 2v11h3v9l7-12h-4l4-8z"/>'
  };
  window.LZAdminTabs = (window.LZAdminTabs || []).concat([
    ['notifs', 'Notifications', PATHS.notifs, 'dash'],
    ['emails', 'Emails', PATHS.emails, 'broadcast'],
    ['quick', 'Quick tools', PATHS.quick, 'tools']
  ]);
  const TIME = (ts, h) => h.ago(ts);

  /* ---------------- Notifications ---------------- */
  const N = { filter: 'unread', items: [], unread: 0 };
  const ICON = { ticket_escalated: '🚨', ticket_new: '🎫', ticket_reply: '💬', mail_failed: '✉️', system: '⚙️', security: '🛡️' };
  async function loadNotifs(h){
    const j = await h.api('/api/admin2/notifications?limit=100');
    N.items = j.items || []; N.unread = j.unread || 0;
    setBadge();
    return j;
  }
  function setBadge(){ try { window.LZAdmin2 && window.LZAdmin2.badge('notifs', N.unread); } catch(_){} }
  async function renderNotifs(v, h){
    const { esc } = h;
    v.innerHTML = skel(4);
    try { await loadNotifs(h); } catch (e) { v.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; return; }
    paintNotifs(v, h);
  }
  function paintNotifs(v, h){
    const { esc } = h;
    const list = N.filter === 'unread' ? N.items.filter(n => !n.read) : N.items;
    v.innerHTML = `<div class="a2-row sp b18-bar"><div class="a2-seg" id="b18Nf">${[['unread', 'Unread (' + N.unread + ')'], ['all', 'All']].map(([k, l]) => `<button type="button" data-v="${k}" class="${N.filter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="a2-row"><button type="button" class="a2-btn sm ghost" id="b18NRead" ${N.unread ? '' : 'disabled'}>Mark all read</button><button type="button" class="a2-btn sm ghost" id="b18NClear">Clear read</button></div></div>
      <div class="a2-list b18-nl">${list.map(n => `<div class="b18-n ${n.read ? 'read' : ''} sev-${esc(n.severity)}"><span class="b18-ni" aria-hidden="true">${ICON[n.type] || '🔔'}</span>
        <div class="b18-nb"><b dir="auto">${esc(n.title)}</b><div class="a2-mute" dir="auto">${esc(n.body)}</div><small class="a2-mute">${esc(TIME(n.at, h))}</small></div>
        <div class="b18-na">${n.ref && /^ticket/.test(n.type) ? `<button type="button" class="a2-btn sm pri" data-open="${esc(n.ref)}" data-id="${esc(n.id)}">Open</button>` : ''}${n.read ? '' : `<button type="button" class="a2-btn sm ghost" data-read="${esc(n.id)}">Done</button>`}</div></div>`).join('') || `<div class="a2-empty">${N.filter === 'unread' ? 'You are all caught up.' : 'No notifications yet. Escalated tickets and mail problems show up here.'}</div>`}</div>`;
    $('#b18Nf', v).onclick = e => { const b = e.target.closest('[data-v]'); if (b){ N.filter = b.dataset.v; paintNotifs(v, h); } };
    $('#b18NRead', v).onclick = async e => { if (await h.act(e.currentTarget, () => h.post('/api/admin2/notifications/read', {all: true}), 'All marked read')) renderNotifs(v, h); };
    $('#b18NClear', v).onclick = async e => { if (await h.act(e.currentTarget, () => h.post('/api/admin2/notifications/clear'), 'Cleared')) renderNotifs(v, h); };
    $$('[data-read]', v).forEach(b => b.onclick = async () => { if (await h.act(b, () => h.post('/api/admin2/notifications/read', {ids: [b.dataset.read]}), 'Done')) renderNotifs(v, h); });
    $$('[data-open]', v).forEach(b => b.onclick = async () => {
      try { await h.post('/api/admin2/notifications/read', {ids: [b.dataset.id]}); } catch(_){}
      const S = window.LZAdmin2._state; S.ticket = b.dataset.open; window.LZAdmin2.go('support');
    });
  }
  // keep the nav badge fresh while the panel is open (cheap read, no writes)
  setInterval(async () => {
    const A = window.LZAdmin2; if (!A || !A._state.open || document.hidden) return;
    try { await loadNotifs(A.h); if (A._state.tab === 'notifs') paintNotifs($('#a2View'), A.h); } catch(_){}
  }, 20000);
  document.addEventListener('visibilitychange', () => {});
  const boot = setInterval(async () => { const A = window.LZAdmin2; if (A && A._state.open){ clearInterval(boot); try { await loadNotifs(A.h); } catch(_){} } }, 1500);

  /* ---------------- Emails ---------------- */
  const E = { mode: 'user', plan: 'all', activity: 'all', role: 'all', aud: null, status: null, log: [], draft: {username: '', fromName: '', subject: '', body: ''} };
  async function renderEmails(v, h){
    v.innerHTML = skel(3);
    try { const [st, lg] = await Promise.all([h.api('/api/admin2/email/status'), h.api('/api/admin2/email/log')]); E.status = st; E.log = lg.log || []; }
    catch (e) { v.innerHTML = `<div class="a2-empty">${h.esc(e.message)}</div>`; return; }
    paintEmails(v, h);
  }
  function keepDraft(v){ if (!$('#b18Sub', v)) return; Object.assign(E.draft, {username: ($('#b18To', v) || {}).value || E.draft.username, fromName: $('#b18From', v).value, subject: $('#b18Sub', v).value, body: $('#b18Body', v).value}); }
  function logRows(log, h){
    const { esc } = h;
    return log.slice(0, 12).map(l => `<div class="b18-log"><div><b dir="auto">${esc(l.subject)}</b><div class="a2-mute" dir="auto">${l.kind === 'agent' ? 'agent · ' : ''}to ${esc(l.audience)} · from “${esc(l.fromName)}” · by @${esc(l.by)}</div></div><div class="b18-logr"><span class="a2-chip ${l.status === 'done' ? 'on' : l.status === 'failed' ? 'ban' : ''}">${esc(l.status)}${l.dryRun ? ' (dry)' : ''}</span><small class="a2-mute">${esc(l.sent)}/${esc(l.total)} sent${l.failed ? ' · ' + esc(l.failed) + ' failed' : ''} · ${esc(TIME(l.at, h))}</small></div></div>`).join('') || '<div class="a2-empty">Nothing sent yet.</div>';
  }
  function paintEmails(v, h){
    const { esc } = h; const st = E.status || {}; const d = E.draft;
    const lim = st.limits || {};
    v.innerHTML = `
      <div class="a2-card ${st.configured ? '' : 'warn'}"><div class="a2-card-h"><div><b>Email sending</b><div class="a2-mute">${st.configured ? (st.dryRun ? 'Dry-run mode: emails are logged here but never leave the server.' : 'Ready. Sent through ' + esc(st.provider) + ' from <span dir="ltr">' + esc(st.fromAddress) + '</span>.') : 'Not set up on the server yet. You can write and preview, but sending is off.'}</div></div>
        <span class="a2-chip ${st.configured ? 'on' : 'ban'}">${st.configured ? (st.dryRun ? 'Dry run' : 'On') : 'Off'}</span></div>
        ${st.configured ? `<div class="a2-mute">Today: ${esc(lim.sentToday)} of ${esc(lim.perDay)} emails · up to ${esc(lim.maxRecipients)} people per send.</div>` : `<div class="b18-need"><b>Needed to turn it on (Cloud Run env vars):</b><ul>${(st.missing || []).map(m => `<li dir="ltr">${esc(m)}</li>`).join('')}</ul><div class="a2-mute">${esc(st.note || '')}</div></div>`}</div>
      <div class="a2-card"><div class="a2-card-h"><b>Compose</b></div>
        <div class="a2-filters"><div class="a2-seg" id="b18Mode">${[['user', 'One user'], ['segment', 'A segment'], ['test', 'Test to me']].map(([k, l]) => `<button type="button" data-v="${k}" class="${E.mode === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        ${E.mode === 'user' ? `<label class="a2-lbl">To (username)<input class="a2-in" id="b18To" dir="ltr" autocomplete="off" spellcheck="false" placeholder="username" value="${esc(d.username)}"></label>` : ''}
        ${E.mode === 'segment' ? `<div class="a2-row b18-seg"><label class="a2-lbl">Plan<select class="a2-sel" id="b18SPlan">${['all', 'free', 'pro', 'ultimate'].map(x => `<option value="${x}" ${E.plan === x ? 'selected' : ''}>${x === 'all' ? 'All plans' : x[0].toUpperCase() + x.slice(1)}</option>`).join('')}</select></label>
          <label class="a2-lbl">Activity<select class="a2-sel" id="b18SAct">${[['all', 'Anyone'], ['active7', 'Active in 7 days'], ['active30', 'Active in 30 days'], ['inactive30', 'Inactive 30+ days']].map(([x, l]) => `<option value="${x}" ${E.activity === x ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="a2-lbl">Who<select class="a2-sel" id="b18SRole">${[['all', 'Everyone'], ['users', 'Users only'], ['admins', 'Admins only']].map(([x, l]) => `<option value="${x}" ${E.role === x ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
          <div class="b18-aud" id="b18Aud">Counting…</div>` : ''}
        ${E.mode === 'test' ? '<div class="a2-mute">Sends one copy to your own confirmed email so you can check how it looks.</div>' : ''}
        <label class="a2-lbl">Sender name <span class="a2-mute">(shown as the “From” name; the address stays the verified one)</span><input class="a2-in" id="b18From" dir="auto" maxlength="60" placeholder="Lokizenith Support" value="${esc(d.fromName)}"></label>
        <label class="a2-lbl">Subject<input class="a2-in" id="b18Sub" dir="auto" maxlength="150" placeholder="Subject" value="${esc(d.subject)}"></label>
        <label class="a2-lbl">Message <span class="a2-mute">Use {{name}} for the person’s name. Blank line = new paragraph.</span><textarea class="a2-in" id="b18Body" rows="7" dir="auto" maxlength="8000" placeholder="Write your message…">${esc(d.body)}</textarea></label>
        <div class="b18-prev" id="b18Prev"></div>
        <div class="a2-row end"><button type="button" class="a2-btn pri" id="b18Send" ${st.configured ? '' : 'disabled title="Email is not set up yet"'}>${E.mode === 'segment' ? 'Review & send' : E.mode === 'test' ? 'Send test' : 'Send email'}</button></div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Recent sends</b><span class="a2-mute">${E.log.length} logged</span></div><div class="a2-list" id="b18LogList">${logRows(E.log, h)}</div></div>`;
    $('#b18Mode', v).onclick = e => { const b = e.target.closest('[data-v]'); if (b){ keepDraft(v); E.mode = b.dataset.v; paintEmails(v, h); } };
    const preview = () => {
      const p = $('#b18Prev', v); if (!p) return; keepDraft(v);
      const body = (E.draft.body || '').trim();
      p.innerHTML = body ? `<div class="b18-mail"><div class="b18-mh"><span dir="auto">${esc(E.draft.fromName || 'Lokizenith Support')}</span><small dir="auto">${esc(E.draft.subject || '(no subject)')}</small></div><div class="b18-mb" dir="auto">${esc(body.replace(/\{\{\s*name\s*\}\}/gi, 'Alex')).replace(/\n/g, '<br>')}</div></div>` : '<div class="a2-mute">A preview appears here as you type.</div>';
    };
    ['#b18From', '#b18Sub', '#b18Body', '#b18To'].forEach(s => { const el = $(s, v); if (el) el.oninput = preview; });
    preview();
    const countAud = async () => {
      const box = $('#b18Aud', v); if (!box) return;
      E.plan = $('#b18SPlan', v).value; E.activity = $('#b18SAct', v).value; E.role = $('#b18SRole', v).value;
      box.textContent = 'Counting…';
      try { const a = await h.post('/api/admin2/email/audience', {plan: E.plan, activity: E.activity, role: E.role}); E.aud = a;
        box.innerHTML = `<b>${h.num(a.count)}</b> ${a.count === 1 ? 'person' : 'people'} will get this <span class="a2-mute">(${esc(a.describe)}${a.skippedNoEmail ? ' · ' + h.num(a.skippedNoEmail) + ' skipped: no confirmed email' : ''}${a.skippedBanned ? ' · ' + h.num(a.skippedBanned) + ' banned skipped' : ''})</span>${a.overCap ? ' <span class="a2-chip ban">over the per-send limit</span>' : ''}`;
      } catch (err) { box.textContent = err.message; }
    };
    if (window.LZEmailAi){ window.LZEmailAi.onLog = () => { const lst = $('#b18LogList', v); if (lst) lst.innerHTML = logRows(E.log, h); }; window.LZEmailAi.mount(v, h, E); }
    if (E.mode === 'segment'){ ['#b18SPlan', '#b18SAct', '#b18SRole'].forEach(s => $(s, v).onchange = countAud); countAud(); }
    $('#b18Send', v).onclick = async e => {
      keepDraft(v);
      const body = {mode: E.mode, subject: E.draft.subject, body: E.draft.body, fromName: E.draft.fromName};
      const bh = window.LZEmailAi && window.LZEmailAi.attached(); if (bh) body.buttonHtml = bh;
      if (E.mode === 'user'){ body.username = E.draft.username; if (!body.username.trim()) return h.toast('Enter a username', true); }
      if (E.mode === 'segment'){
        if (!E.aud || !E.aud.count) return h.toast('This segment has no one with a confirmed email', true);
        body.plan = E.plan; body.activity = E.activity; body.role = E.role; body.confirmCount = E.aud.count;
        if (!(await h.confirmBox({title: `Send to ${E.aud.count} people?`, body: `“${E.draft.subject}” goes to ${E.aud.describe}. This cannot be undone.`, typed: String(E.aud.count), okLabel: 'Send now'}))) return;
      }
      const r = await h.act(e.currentTarget, () => h.post('/api/admin2/email/send', body));
      if (r){ E.draft.body = ''; E.draft.subject = ''; if (window.LZEmailAi) window.LZEmailAi.clearAttached(); renderEmails(v, h); }
    };
  }

  /* ---------------- Quick tools ---------------- */
  const Q = { q: '', users: [], flags: null, cfg: null, t: 0 };
  async function renderQuick(v, h){
    const { esc } = h;
    v.innerHTML = `<div class="a2-card"><div class="a2-card-h"><div><b>Find a user</b><div class="a2-mute">Search by username, display name or email. Quick actions below each result.</div></div></div>
      <input class="a2-in" id="b18Q" type="search" dir="auto" autocomplete="off" placeholder="Search users…" value="${esc(Q.q)}"><div id="b18Qr" class="b18-qr"></div></div>
      <div class="a2-card" id="b18Sw">${skel(2)}</div>`;
    $('#b18Q', v).oninput = e => { Q.q = e.target.value; clearTimeout(Q.t); Q.t = setTimeout(() => searchUsers(v, h), 220); };
    searchUsers(v, h); loadSwitches(v, h);
  }
  async function searchUsers(v, h){
    const box = $('#b18Qr', v); if (!box) return; const { esc } = h;
    try { const j = await h.api('/api/admin2/quick/users?q=' + encodeURIComponent(Q.q)); Q.users = j.users || []; } catch (e) { box.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; return; }
    box.innerHTML = Q.users.map(u => `<div class="b18-u" data-u="${esc(u.username)}"><div class="b18-uh"><b dir="ltr">@${esc(u.username)}</b>${u.displayName && u.displayName !== u.username ? ` <span class="a2-mute" dir="auto">${esc(u.displayName)}</span>` : ''}
        <span class="a2-plan a2-plan-${esc(u.plan)}">${esc(u.plan)}</span>${u.banned ? '<span class="a2-chip ban">Banned</span>' : ''}${u.isRoot ? '<span class="a2-chip root">Root</span>' : u.isAdmin ? '<span class="a2-chip admin">Admin</span>' : ''}
        <small class="a2-mute">${u.lastSeenAt ? 'seen ' + esc(h.ago(u.lastSeenAt)) : 'never seen'} · ${h.num(u.tokensToday)} tokens today</small></div>
        ${u.isRoot ? '<div class="a2-mute">The root account can’t be changed from here.</div>' : `<div class="b18-ua">
          ${u.banned ? '<button type="button" class="a2-btn sm" data-a="unban">Unban</button>' : '<button type="button" class="a2-btn sm danger" data-a="ban">Ban</button>'}
          <select class="a2-sel b18-sel" data-plan aria-label="Plan">${['free', 'pro', 'ultimate'].map(p => `<option value="${p}" ${u.plan === p ? 'selected' : ''}>${p}</option>`).join('')}</select><button type="button" class="a2-btn sm" data-a="plan">Set plan</button>
          <button type="button" class="a2-btn sm ghost" data-a="reset">Reset usage</button>
          <button type="button" class="a2-btn sm ghost" data-a="mail" ${u.emailOk ? '' : 'disabled title="No confirmed email"'}>Email</button>
          <button type="button" class="a2-btn sm ghost" data-a="open">Profile</button></div>`}</div>`).join('') || '<div class="a2-empty">No users match.</div>';
    $$('[data-a]', box).forEach(b => b.onclick = () => quickAction(b, v, h));
  }
  async function quickAction(b, v, h){
    const row = b.closest('[data-u]'); const name = row.dataset.u; const a = b.dataset.a;
    const refresh = () => searchUsers(v, h);
    if (a === 'ban'){
      if (!(await h.confirmBox({title: `Ban @${name}?`, body: 'They are signed out and blocked for 1 day. You can unban any time. For a permanent ban use the full profile.', danger: true, okLabel: 'Ban for 1 day'}))) return;
      if (await h.act(b, () => h.post('/api/admin/ban', {username: name, amount: 1, unit: 'days', reason: 'Quick tools'}), `@${name} banned for 1 day`)) refresh();
    } else if (a === 'unban'){ if (await h.act(b, () => h.post('/api/admin/unban', {username: name}), `@${name} unbanned`)) refresh(); }
    else if (a === 'plan'){ const plan = $('[data-plan]', row).value; if (await h.act(b, () => h.post('/api/admin/user-plan', {username: name, plan, durationMode: 'permanent'}), `@${name} is now ${plan}`)) refresh(); }
    else if (a === 'reset'){
      if (!(await h.confirmBox({title: `Reset usage for @${name}?`, body: 'Gives them a fresh daily token allowance and clears their plan-limit counters.', okLabel: 'Reset'}))) return;
      const r1 = await h.act(b, () => h.post('/api/admin/reset-users', {usernames: [name]}), 'Usage reset');
      if (r1) { try { await h.post('/api/admin2/limits/reset-usage', {username: name}); } catch(_){} refresh(); }
    } else if (a === 'mail'){ E.mode = 'user'; E.draft.username = name; window.LZAdmin2.go('emails'); }
    else if (a === 'open'){ window.LZAdmin2.openUser(name); }
  }
  async function loadSwitches(v, h){
    const { esc } = h; const box = $('#b18Sw', v);
    try {
      const [c, ov] = await Promise.all([h.api('/api/admin2/controls'), h.api('/api/admin/overview')]);
      Q.flags = c.flags || []; Q.cfg = (ov.platformConfig || {}); Q.signups = c.allowRegistrations !== false;
    } catch (e) { box.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; return; }
    const sw = (id, label, sub, on) => `<label class="b18-sw"><span><b>${esc(label)}</b><small class="a2-mute">${esc(sub)}</small></span><span class="a2-switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span></span></span></label>`;
    box.innerHTML = `<div class="a2-card-h"><div><b>Switches</b><div class="a2-mute">Take effect immediately for everyone. Admins are never blocked.</div></div></div>
      ${sw('b18Maint', 'Maintenance mode', 'Regular users see the maintenance screen', !!Q.cfg.maintenanceMode)}
      ${sw('b18Reg', 'New sign-ups', 'Turn off to stop new accounts', Q.signups)}
      <div class="b18-flags">${Q.flags.map(f => sw('b18F-' + f.id, f.label, 'Feature', f.enabled)).join('')}</div>
      <div class="a2-row"><button type="button" class="a2-btn ghost" id="b18Cool">Clear AI cooldowns</button><button type="button" class="a2-btn ghost" id="b18Flush">Flush data to storage</button></div>`;
    $('#b18Maint', box).onchange = async e => {
      const on = e.target.checked;
      if (on && !(await h.confirmBox({title: 'Turn on maintenance mode?', body: 'Every non-admin user will see the maintenance screen until you turn it off.', danger: true, okLabel: 'Turn on'}))) { e.target.checked = false; return; }
      const body = on ? {maintenanceMode: true, maintenanceTimed: false, maintenanceTitle: Q.cfg.maintenanceTitle || 'Quick upgrade', maintenanceMessage: Q.cfg.maintenanceMessage || 'We will be right back.'} : {maintenanceMode: false};
      if (!(await h.act(null, () => h.post('/api/admin/platform-config', body), on ? 'Maintenance on' : 'Maintenance off'))) e.target.checked = !on;
    };
    $('#b18Reg', box).onchange = async e => { if (!(await h.act(null, () => h.post('/api/admin2/controls', {allowRegistrations: e.target.checked}), e.target.checked ? 'Sign-ups open' : 'Sign-ups closed'))) e.target.checked = !e.target.checked; };
    Q.flags.forEach(f => { const el = $('#b18F-' + CSS.escape(f.id), box) || document.getElementById('b18F-' + f.id); if (el) el.onchange = async e => { if (!(await h.act(null, () => h.post('/api/admin2/controls', {flag: {id: f.id, enabled: e.target.checked}}), `${f.label} ${e.target.checked ? 'on' : 'off'}`))) e.target.checked = !e.target.checked; }; });
    $('#b18Cool', box).onclick = e => h.act(e.currentTarget, () => h.post('/api/admin2/ai-providers/reset', {all: true}), 'AI cooldowns cleared');
    $('#b18Flush', box).onclick = e => h.act(e.currentTarget, () => h.post('/api/admin2/system/flush'), 'Saved');
  }

  /* ---------------- extra analytics (appended to the Analytics page) ---------------- */
  function spark(vals, color, labels, unit){
    const w = 300, hgt = 70, max = Math.max(1, ...vals); const n = Math.max(1, vals.length - 1);
    const xy = vals.map((x, i) => [(i / n * w), (hgt - 6 - (x / max) * (hgt - 12))]);
    const pts = xy.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const cw = w / Math.max(1, vals.length);
    const hits = vals.map((v, i) => '<g class="b18-pt" data-tip="' + String((labels && labels[i]) || ('Day ' + (i + 1))).replace(/"/g, '') + '|' + v + ' ' + (unit || '') + '" tabindex="0"><rect x="' + Math.max(0, xy[i][0] - cw / 2).toFixed(1) + '" y="0" width="' + cw.toFixed(1) + '" height="' + hgt + '" fill="transparent"/><line x1="' + xy[i][0].toFixed(1) + '" x2="' + xy[i][0].toFixed(1) + '" y1="0" y2="' + hgt + '" class="b18-pt-l"/><circle cx="' + xy[i][0].toFixed(1) + '" cy="' + xy[i][1].toFixed(1) + '" r="3.2" fill="' + color + '" class="b18-pt-c"/></g>').join('');
    return '<svg viewBox="0 0 ' + w + ' ' + hgt + '" class="b18-spark" preserveAspectRatio="none" role="img" aria-label="trend"><polygon fill="' + color + '" opacity=".12" points="0,' + hgt + ' ' + pts + ' ' + w + ',' + hgt + '"/><polyline fill="none" stroke="' + color + '" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" points="' + pts + '" vector-effect="non-scaling-stroke"/>' + hits + '</svg>';
  }
  function bars(map, h, fmt){
    const ent = Object.entries(map || {}).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 8); const max = Math.max(1, ...ent.map(e => e[1]));
    return ent.length ? `<div class="b18-hb">${ent.map(([k, n]) => `<div data-tip="${h.esc(k)}|${h.num(fmt ? fmt(n) : n)}" tabindex="0"><span dir="auto">${h.esc(k)}</span><i style="--w:${Math.round(n / max * 100)}%"></i><b>${h.num(fmt ? fmt(n) : n)}</b></div>`).join('')}</div>` : '<div class="a2-mute">Nothing recorded yet.</div>';
  }
  async function analyticsExtra(box, h, days){
    const holder = document.createElement('div'); holder.className = 'b18-an'; holder.innerHTML = skel(2); box.appendChild(holder);
    let d; try { d = await h.api('/api/admin2/analytics2?days=' + days); } catch (e) { holder.innerHTML = `<div class="a2-empty">${h.esc(e.message)}</div>`; return; }
    if (!holder.isConnected) return;
    const { esc, num } = h; const kp = (l, v, s) => `<div class="a2-kpi"><small>${l}</small><b>${v}</b>${s ? `<span>${s}</span>` : ''}</div>`;
    const rv = d.revenue.perPlan; const f = d.failovers; const m = d.modelUsage;
    holder.innerHTML = `<h3 class="b18-h">More stats</h3>
      <div class="a2-grid">${kp('Daily active (DAU)', num(d.dau.today), 'last 24 hours')}${kp('Weekly active (WAU)', num(d.dau.wau), 'last 7 days')}${kp('Monthly active', num(d.dau.mau), 'last 30 days')}${kp('Stickiness', d.dau.stickiness + '%', 'DAU ÷ WAU')}</div>
      <div class="a2-cards2"><div class="a2-card"><div class="a2-card-h"><b>Daily active users</b><span class="a2-mute">${esc(d.days[0].slice(5))} → ${esc(d.days[d.days.length - 1].slice(5))}</span></div>${spark(d.dau.series, '#8ab4ff', d.days, 'active users')}</div>
        <div class="a2-card"><div class="a2-card-h"><b>Messages per day</b><span class="a2-mute">${num(d.messagesPerDay.reduce((a, b) => a + b, 0))} total</span></div>${spark(d.messagesPerDay, '#d0d0d0', d.days, 'messages')}</div></div>
      <div class="a2-cards2"><div class="a2-card"><div class="a2-card-h"><b>Top features</b><span class="a2-mute">last ${d.days.length} days</span></div>${bars(d.topFeatures, h)}</div>
        <div class="a2-card"><div class="a2-card-h"><b>Used today (all users)</b></div>${bars(d.todayUsage, h)}</div></div>
      <div class="a2-cards2"><div class="a2-card"><div class="a2-card-h"><b>Model usage</b><span class="a2-mute">${num(m.calls)} calls · ${num(m.errors24h)} errors · ${num(m.avgLatencyMs)} ms avg (24h)</span></div>${bars(Object.keys(m.calls24h || {}).length ? m.calls24h : m.requests, h)}</div>
        <div class="a2-card"><div class="a2-card-h"><b>Failovers</b><span class="a2-mute">last 24h</span></div>
          <div class="b18-fo"><div><b>${num(f.last24h)}</b><small>switches</small></div><div><b>${num(f.avgDetectMs)} ms</b><small>to detect</small></div><div><b>${num(f.avgSwitchMs)} ms</b><small>to switch</small></div></div>
          ${bars(f.reasons, h)}<div class="a2-mute b18-fn">A failed model rests for ${Math.round(f.cooldownMs / 60000)} minutes before it is tried again.</div></div></div>
      <div class="a2-card"><div class="a2-card-h"><b>Revenue per plan</b><span class="a2-mute">${esc(d.revenue.currency)} per month · total <b>$${d.revenue.mrr.toFixed(2)}</b></span></div>
        <div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Plan</th><th>Price</th><th>Users</th><th>Paying</th><th>Granted</th><th>MRR</th></tr></thead><tbody>
        ${['free', 'pro', 'ultimate'].map(p => `<tr><td>${p[0].toUpperCase() + p.slice(1)}</td><td>$${rv[p].price}</td><td>${num(rv[p].users)}</td><td>${num(rv[p].paying)}</td><td>${num(rv[p].admin)}</td><td><b>$${rv[p].mrr.toFixed(2)}</b></td></tr>`).join('')}</tbody></table></div>
        <div class="a2-mute b18-fn">${esc(d.revenue.note)}</div></div>`;
  }
  window.LZAdminHooks = Object.assign(window.LZAdminHooks || {}, { analytics: analyticsExtra });
  window.LZAdminExt = Object.assign(window.LZAdminExt || {}, { notifs: renderNotifs, emails: renderEmails, quick: renderQuick });
})();
