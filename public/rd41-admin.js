/* RD41 admin tabs: Admin Abuse, Models, Memory. Loaded BEFORE admin-v2.js. */
(function(){
  'use strict';
  const IC = {
    abuse: '<path d="M12 2 9.5 8.5 3 9l5 4.3L6.5 20 12 16.6 17.5 20 16 13.3 21 9l-6.5-.5z"/>',
    models: '<path d="M12 2 3 7v10l9 5 9-5V7zm0 2.3L18.7 8 12 11.7 5.3 8zM5 9.7l6 3.3v6.6l-6-3.3zm8 9.9V13l6-3.3v6.6z"/>',
    memory: '<path d="M9 2a4 4 0 0 0-4 4v.3A4 4 0 0 0 3 10a4 4 0 0 0 1.2 2.9A4 4 0 0 0 7 19h2V2zm6 0h0v17h2a4 4 0 0 0 2.8-6.1A4 4 0 0 0 21 10a4 4 0 0 0-2-3.7V6a4 4 0 0 0-4-4z"/>'
  };
  window.LZAdminTabs = (window.LZAdminTabs || []).concat([
    ['abuse', 'Admin Abuse', IC.abuse, 'dash'],
    ['models', 'Models', IC.models, 'providers'],
    ['memory', 'Memory', IC.memory, 'models'],
    ['lokicodeChats', 'LokiCode Chats', IC.models, 'chats']
  ]);
  const GI = { Announcements: '<path d="M3 10v4h3l5 4V6L6 10zm13 2a4 4 0 0 0-2-3.5v7A4 4 0 0 0 16 12z"/>', Fun: '<path d="M12 2l2.4 6.9H22l-6 4.5 2.3 7L12 16l-6.3 4.4 2.3-7-6-4.5h7.6z"/>', Giveaways: '<path d="M20 7h-2.2A3 3 0 0 0 12 4.2 3 3 0 0 0 6.2 7H4a1 1 0 0 0-1 1v3h18V8a1 1 0 0 0-1-1zM9 5a1.5 1.5 0 0 1 1.5 2H9a1 1 0 0 1 0-2zm6 0a1 1 0 0 1 0 2h-1.5A1.5 1.5 0 0 1 15 5zM4 13v7a1 1 0 0 0 1 1h6v-8zm9 8h6a1 1 0 0 0 1-1v-7h-7z"/>', Models: IC.models, Control: '<path d="M6 6h12v12H6z"/>' };

  /* Never show AI provider names in the admin UI: they become neutral engine names. */
  const PROV = ['Google Gemini','Gemini','Groq','Mistral Codestral','Mistral AI','Mistral','Codestral','Cerebras','SambaNova','OpenRouter','OpenAI','Anthropic','Claude','Cloudflare Workers AI','Cloudflare','Together AI','DeepSeek','Hugging Face','HuggingFace','xAI','Grok','Llama','Qwen','Cohere','NVIDIA','Perplexity','GitHub Models','Pollinations','Replicate','Stability AI','Tripo','Meshy','ChatGPT'];
  const RX = new RegExp('\\b(' + PROV.join('|') + ')\\b', 'gi');
  const NAMES = {}; let nextN = 0; const LET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const engineName = m => { const k = m.toLowerCase().replace(/\s+(ai|codestral)$/, ''); if (!(k in NAMES)) NAMES[k] = 'Engine ' + LET[nextN++ % 26]; return NAMES[k]; };
  const fix = v => v.replace(/AI providers?/gi, 'Engines').replace(RX, engineName);
  const has = v => { RX.lastIndex = 0; const r = RX.test(v) || /AI providers?/i.test(v); RX.lastIndex = 0; return r; };
  function maskAll(){ const a = document.getElementById('lzA2'); if (!a) return;
    const w = document.createTreeWalker(a, NodeFilter.SHOW_TEXT); const list = []; let n; while ((n = w.nextNode())) if (has(n.nodeValue)) list.push(n);
    list.forEach(t => { t.nodeValue = fix(t.nodeValue); });
    a.querySelectorAll('[title],[aria-label],[placeholder]').forEach(e => { for (const at of ['title', 'aria-label', 'placeholder']){ const v = e.getAttribute(at); if (v && has(v)) e.setAttribute(at, fix(v)); } }); }
  let mt = 0; new MutationObserver(() => { clearTimeout(mt); mt = setTimeout(maskAll, 30); }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  const ext = window.LZAdminExt = window.LZAdminExt || {};
  const fmtLeft = ms => { if (!ms || ms <= 0) return ''; const m = Math.round(ms / 60000); return m < 60 ? m + ' min left' : m < 1440 ? Math.round(m / 60) + ' h left' : Math.round(m / 1440) + ' d left'; };
  const localDT = (d = new Date(Date.now() + 3600e3)) => { const z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + 'T' + z(d.getHours()) + ':' + z(d.getMinutes()); };

  ext.abuse = async function(v, h){
    v.innerHTML = '<div class="a2-skel"><span></span><div><i></i><i></i></div></div>'.repeat(4);
    let j; try { j = await h.api('/api/admin/rd41/abuse'); } catch(e){ v.innerHTML = '<p class="a2-empty">' + h.esc(e.message) + '</p>'; return; }
    const raw = j.raw || {}; const st = j.state || {};
    const activeIds = Object.keys(st.effects || {}); if (st.ultronOpen && !st.ultronOpenPermanent) activeIds.push('unlockUltron'); // permanent open is the Models toggle, not a timed effect
    const groups = ['Announcements', 'Fun', 'Giveaways', 'Models', 'Control'];
    const act = a => { const on = (a.id === 'unlockUltron' && st.ultronOpen) || (raw[a.id] && raw[a.id].on); const left = on && raw[a.id] ? fmtLeft(raw[a.id].until - Date.now()) : '';
      return '<button type="button" class="rdab-card' + (on ? ' on' : '') + (a.destructive ? ' danger' : '') + '" data-ab="' + a.id + '"><span class="rdab-ic">' + h.svg(GI[a.group], 20) + '</span><span class="rdab-tx"><b>' + h.esc(a.label) + '</b><small>' + h.esc(a.desc) + '</small></span>' + (on ? '<em class="rdab-live">Live' + (left ? ' · ' + left : '') + '</em>' : '') + (a.confirm ? '<em class="rdab-cf">Confirm</em>' : '') + '</button>'; };
    v.innerHTML = '<div class="rdab">'
      + '<div class="rdab-hero"><div><h3>Admin Abuse</h3><p>' + j.actions.length + ' global actions. Everything runs on the server for every user, is logged, and turns off on its own when its time ends.</p></div><div class="rdab-stats"><b>' + activeIds.length + '</b><small>live now</small></div></div>'
      + (activeIds.length ? '<div class="rdab-activebar">' + activeIds.map(id => '<span class="rdab-pill">' + h.esc((j.actions.find(a => a.id === id) || {label: id}).label) + '<button type="button" data-off="' + id + '" aria-label="Turn off">' + h.svg('<path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7l1.4-1.4 6.3 6.3 6.3-6.3z"/>', 14) + '</button></span>').join('') + '</div>' : '')
      + groups.map(g => { const list = j.actions.filter(a => a.group === g); return list.length ? '<section class="rdab-sec"><h4>' + g + ' <span>' + list.length + '</span></h4><div class="rdab-grid">' + list.map(act).join('') + '</div></section>' : ''; }).join('')
      + (j.schedule && j.schedule.length ? '<section class="rdab-sec"><h4>Scheduled</h4>' + j.schedule.map(s => '<div class="rdab-log"><b>Giveaway</b> ' + s.count + ' × ' + h.num(s.amount) + ' tokens · ' + h.fmtDate(s.at) + ' <button class="a2-btn ghost sm" data-off="' + s.id + '">Cancel</button></div>').join('') + '</section>' : '')
      + '<section class="rdab-sec"><h4>Activity log</h4>' + ((j.log || []).length ? j.log.map(l => '<div class="rdab-log"><b>' + h.esc(l.actor) + '</b> ' + h.esc(l.action) + ' <span>' + h.esc(l.detail).slice(0, 120) + '</span><time>' + h.ago(l.ts) + '</time></div>').join('') : '<p class="a2-empty">Nothing yet.</p>') + '</section></div>';
    v.querySelectorAll('[data-off]').forEach(b => b.onclick = async e => { e.stopPropagation(); if (await h.act(b, () => h.post('/api/admin/rd41/abuse-off/' + b.dataset.off), 'Turned off')) ext.abuse(v, h); });
    v.querySelectorAll('[data-ab]').forEach(b => b.onclick = () => openAction(j.actions.find(a => a.id === b.dataset.ab), v, h));
  };
  function openAction(a, v, h){
    const f = a.fields || [];
    const inp = x => x.type === 'datetime' ? '<input class="a2-in" type="datetime-local" data-k="' + x.k + '" value="' + localDT() + '">' : x.type === 'number' || x.type === 'minutes' ? '<input class="a2-in" type="number" min="1" data-k="' + x.k + '" value="' + h.esc(x.def != null ? x.def : '') + '">' : '<input class="a2-in" type="text" data-k="' + x.k + '" value="' + h.esc(x.def != null ? x.def : '') + '" placeholder="' + h.esc(x.label) + '">';
    h.openSheet('<div class="rdab-sheet"><span class="rdab-ic big">' + h.svg(GI[a.group], 26) + '</span><h3>' + h.esc(a.label) + '</h3><p>' + h.esc(a.desc) + '</p>' + f.map(x => '<label class="a2-lbl">' + h.esc(x.label) + inp(x) + '</label>').join('') + '<div class="a2-row end"><button class="a2-btn ghost" data-cancel>Cancel</button><button class="a2-btn ' + (a.destructive ? 'danger' : 'pri') + '" data-run>Run for everyone</button></div></div>');
    const sh = document.getElementById('a2SheetBody');
    sh.querySelector('[data-cancel]').onclick = () => h.closeSheet();
    sh.querySelector('[data-run]').onclick = async e => {
      const body = {}; sh.querySelectorAll('[data-k]').forEach(i => { const x = f.find(y => y.k === i.dataset.k); body[i.dataset.k] = x.type === 'number' || x.type === 'minutes' ? Number(i.value) : x.type === 'datetime' ? new Date(i.value).toISOString() : i.value; });
      if (a.confirm){ const ok = await h.confirmBox({ title: a.label + '?', body: a.desc + '. This affects every user and is logged.', danger: !!a.destructive, typed: a.destructive ? 'CONFIRM' : '', okLabel: 'Yes, run it' }); if (!ok) return; body.confirm = true; }
      const r = await h.act(e.currentTarget, () => h.post('/api/admin/rd41/abuse/' + a.id, body)); if (r){ h.closeSheet(); ext.abuse(v, h); }
    };
  }

  ext.models = async function(v, h){
    let j; try { j = await h.api('/api/admin/rd41/models'); } catch(e){ v.innerHTML = '<p class="a2-empty">' + h.esc(e.message) + '</p>'; return; }
    const tmp = j.ultronUntil > Date.now();
    const row = (t, s, ctl) => '<div class="rdm-row"><div><b>' + t + '</b><small>' + s + '</small></div>' + ctl + '</div>';
    const sw = (k, on) => '<label class="switch rdm-sw"><input type="checkbox" data-k="' + k + '"' + (on ? ' checked' : '') + '><span></span></label>';
    v.innerHTML = '<div class="rdm">'
      + '<div class="rdm-cards">'
      + '<div class="rdm-card"><h4>Lokizen 4.0 Stark</h4><p>Flagship model. No hourly limit.</p><div class="rdm-meta"><span>Unlimited</span><span>Auto thinking</span></div></div>'
      + '<div class="rdm-card"><span class="rdm-tag beta">Default</span><h4>Ultron 4.1</h4><p>' + (j.ultronOpen ? 'Default model, open to everyone (chat + LokiCode).' : tmp ? 'Open to everyone for ' + fmtLeft(j.ultronUntil - Date.now()) + '.' : 'Locked for everyone. Only admins can use it until you open it below.') + '</p><div class="rdm-meta"><span>Private memory</span><span>Web grounding</span><span>Charts</span></div></div>'
      + '<div class="rdm-card"><span class="rdm-tag">Classic</span><h4>Lokizen 4.0 Fera</h4><p>Previous default, still selectable.</p></div></div>'
      + row('Ultron 4.1 open to everyone', 'On: everyone — guests, existing and future users — can pick Ultron. Off: locked for everyone. Saved on the server and stays until you change it.', sw('ultronOpen', j.ultronOpen))
      + row('Show Ultron in LokiCode with a Beta tag', 'Lets admins pick Ultron inside LokiCode', sw('ultronBetaInCode', j.ultronBetaInCode))
      + row('Default model for new chats', 'Applies to users who never picked a model. Ultron is the default.', '<div class="seg rdm-seg"><button data-dm="ultron"' + ((!j.defaultModel || j.defaultModel === 'ultron') ? ' class="on"' : '') + '>Ultron 4.1</button><button data-dm="stark"' + (j.defaultModel === 'stark' ? ' class="on"' : '') + '>Stark</button><button data-dm="fera"' + (j.defaultModel === 'fera' ? ' class="on"' : '') + '>Fera</button></div>')
      + '</div>';
    v.querySelectorAll('[data-k]').forEach(i => i.onchange = async () => { const ok = await h.act(null, () => h.post('/api/admin/rd41/models', { [i.dataset.k]: i.checked }), i.dataset.k === 'ultronOpen' ? (i.checked ? 'Ultron 4.1 is open to everyone' : 'Ultron 4.1 is locked for everyone') : 'Saved'); if (window.rd41LiveRefresh) rd41LiveRefresh(); if (ok) ext.models(v, h); });
    v.querySelectorAll('[data-dm]').forEach(b => b.onclick = async () => { if (await h.act(b, () => h.post('/api/admin/rd41/models', { defaultModel: b.dataset.dm }), 'Default model saved')) ext.models(v, h); });
  };

  ext.lokicodeChats = async function(v, h){
    v.innerHTML = '<p class="a2-empty">Loading LokiCode chats…</p>';
    let j; try { j = await h.api('/api/admin/rd41/lokicode-chats'); } catch(e){ v.innerHTML = '<p class="a2-empty">' + h.esc(e.message) + '</p>'; return; }
    const users = j.rows || [];
    v.innerHTML = '<div class="rdm"><h3>LokiCode — all users</h3><p>' + users.length + ' users · ' + ((j.totals&&j.totals.tasks)||0) + ' tasks</p>'
      + (users.length ? users.map(u => '<section class="rdab-sec"><h4>@' + h.esc(u.username) + ' <span>' + (u.envs||[]).length + ' envs</span></h4>'
        + (u.envs||[]).map(e => '<div class="rdm-row"><div><b>' + h.esc(e.name||'Environment') + '</b><small>' + (e.tasks||[]).map(t => h.esc(t.title||t.name||'Task')).join(' · ').slice(0,300) + '</small><small>' + (e.tasks||[]).flatMap(t=>t.fileNames||[]).map(f=>h.esc(f)).join(', ').slice(0,300) + '</small></div></div>').join('')
        + (u.legacy ? '<div class="rdm-row"><div><b>Legacy LokiCode</b><small>' + h.esc(JSON.stringify(u.legacy).slice(0,300)) + '</small></div></div>' : '')
        + '</section>').join('') : '<p class="a2-empty">No LokiCode chats synced yet.</p>') + '</div>';
  };

  ext.memory = async function(v, h){
    let j; try { j = await h.api('/api/admin/rd41/memory'); } catch(e){ v.innerHTML = '<p class="a2-empty">' + h.esc(e.message) + '</p>'; return; }
    v.innerHTML = '<div class="rdm">'
      + '<div class="rdm-priv">' + h.svg('<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5zm0 6a2 2 0 0 1 2 2v1h1v5H9v-5h1v-1a2 2 0 0 1 2-2zm0 1.3a.8.8 0 0 0-.8.7v1h1.6v-1a.8.8 0 0 0-.8-.7z"/>', 28) + '<div><b>Memory is private to each user</b><small>Ultron 4.1 remembers facts per account. Only the owner can see or delete their memory. Admins see counts only, never the content.</small></div></div>'
      + '<div class="rdm-stats"><div><b>' + h.num(j.users) + '</b><small>users with memory</small></div><div><b>' + h.num(j.items) + '</b><small>saved memories</small></div><div><b>' + (j.enabled ? 'On' : 'Off') + '</b><small>memory status</small></div></div>'
      + '<div class="rdm-row"><div><b>Ultron memory</b><small>Turning off stops reading and saving memories (nothing is deleted)</small></div><label class="switch rdm-sw"><input type="checkbox" id="rdMemOn"' + (j.enabled ? ' checked' : '') + '><span></span></label></div>'
      + '<h4 class="rdm-h">Per user</h4>' + (j.rows.length ? j.rows.map(r => '<div class="rdm-row"><div><b>@' + h.esc(r.username) + '</b><small>' + r.count + ' memories · last ' + (r.last ? h.ago(r.last) : '-') + '</small></div><button class="a2-btn ghost sm danger-t" data-wipe="' + h.esc(r.id) + '" data-name="' + h.esc(r.username) + '">Wipe</button></div>').join('') : '<p class="a2-empty">No memories saved yet.</p>')
      + '</div>';
    v.querySelector('#rdMemOn').onchange = e => h.act(null, () => h.post('/api/admin/rd41/memory', { enabled: e.target.checked }), 'Saved');
    v.querySelectorAll('[data-wipe]').forEach(b => b.onclick = async () => { const ok = await h.confirmBox({ title: 'Wipe memory of @' + b.dataset.name + '?', body: 'Deletes every saved memory for this user. This cannot be undone and is logged.', danger: true, typed: 'WIPE', okLabel: 'Wipe memory' }); if (!ok) return; if (await h.act(b, () => h.post('/api/admin/rd41/memory', { wipeUserId: b.dataset.wipe, confirm: 'WIPE' }), 'Memory wiped')) ext.memory(v, h); });
  };
})();

/* Interactive admin charts: styled tooltip on hover (desktop) and tap (phone) for every [data-tip] bar, point, slice and meter. */
(function(){
  let tipEl, curT = null;
  const make = () => { if (!tipEl){ tipEl = document.createElement('div'); tipEl.className = 'rd-tip'; tipEl.setAttribute('role', 'tooltip'); } const host = document.getElementById('lzA2') || document.body; if (tipEl.parentNode !== host) host.appendChild(tipEl); return tipEl; };
  function showTip(t){
    const el = make(); const parts = String(t.getAttribute('data-tip') || '').split('|');
    el.innerHTML = '<small></small><b></b>'; el.firstChild.textContent = parts[0] || ''; el.lastChild.textContent = parts.slice(1).join(' ') || '';
    document.querySelectorAll('.rd-tip-on').forEach(x => x.classList.remove('rd-tip-on')); t.classList.add('rd-tip-on'); curT = t;
    const r = t.getBoundingClientRect(); el.classList.add('in');
    const w = el.offsetWidth, h = el.offsetHeight; let x = r.left + r.width / 2 - w / 2, y = r.top - h - 10;
    if (t.matches('.b18-pt')){ const c = t.querySelector('circle'); if (c){ const cr = c.getBoundingClientRect(); x = cr.left + cr.width / 2 - w / 2; y = cr.top - h - 10; } }
    if (y < 8) y = r.bottom + 10; x = Math.max(8, Math.min(innerWidth - w - 8, x));
    el.style.left = x + 'px'; el.style.top = y + 'px';
  }
  function hideTip(){ if (tipEl) tipEl.classList.remove('in'); document.querySelectorAll('.rd-tip-on').forEach(x => x.classList.remove('rd-tip-on')); curT = null; }
  document.addEventListener('pointerover', e => { if (e.pointerType === 'touch') return; const t = e.target.closest && e.target.closest('#lzA2 [data-tip]'); if (t) showTip(t); else if (curT) hideTip(); });
  document.addEventListener('pointerdown', e => { const t = e.target.closest && e.target.closest('#lzA2 [data-tip]'); if (t){ if (curT === t && e.pointerType === 'touch') hideTip(); else showTip(t); } else hideTip(); }, true);
  document.addEventListener('focusin', e => { const t = e.target.closest && e.target.closest('#lzA2 [data-tip]'); if (t) showTip(t); });
  document.addEventListener('scroll', hideTip, true);
})();
