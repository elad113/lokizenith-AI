/* t68u: AI email button builder + Support email agent. Mounted into the Emails page by admin-bui18.js (LZEmailAi.mount). */
(function(){
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const S = {
    view: 'compose',
    // button builder
    desc: '', btn: null /* {html,label,href,source,note} */, attached: null /* {html,label} */, editing: false, snips: null, busy: false,
    // agent
    prompt: '', draftOnly: false, from: '', res: null, running: false,
  };
  const EX = [
    'Send an email to benczelelad@gmail.com telling them their plan was upgraded to Pro',
    'Write an email about our new image generator',
    'שלח מייל ל-name@example.com שהחשבון שלו שודרג',
  ];
  const frame = (h, html, minH) => `<iframe class="ea-frame" sandbox="allow-same-origin" scrolling="no" data-min="${minH || 80}" srcdoc="${h.esc(html)}" title="Preview"></iframe>`;
  const btnDoc = (html, thumb) => `<!doctype html><meta charset="utf-8"><body style="margin:0;padding:${thumb ? '14px 6px;white-space:nowrap;zoom:.78' : '22px 14px'};background:#0a1612;text-align:center;font-family:Inter,Segoe UI,Arial,sans-serif">${html.replace(/\{\{(\w+)\}\}/g, '#')}</body>`;
  function fit(root){
    root.querySelectorAll('iframe.ea-frame').forEach(f => {
      const go = () => { try { const d = f.contentDocument; const hh = Math.max(+f.dataset.min || 80, Math.min(900, d.documentElement.scrollHeight + 2)); f.style.height = hh + 'px'; } catch(_){} };
      f.addEventListener('load', go); setTimeout(go, 60);
    });
  }
  async function loadSnips(h){
    try { const r = await h.api('/api/admin2/email/snippets'); S.snips = r.items || []; } catch(_) { S.snips = S.snips || []; }
  }

  function mount(v, h, E){
    const { esc } = h;
    const compose = [...v.querySelectorAll('.a2-card')].find(c => c.querySelector('#b18Send'));
    if (!compose) return;
    const cfg = (E && E.status && E.status.configured) !== false;
    // view switch
    const seg = document.createElement('div'); seg.className = 'a2-filters ea-view';
    seg.innerHTML = `<div class="a2-seg" id="eaView"><button type="button" data-v="compose" class="${S.view === 'compose' ? 'on' : ''}">Compose</button><button type="button" data-v="agent" class="${S.view === 'agent' ? 'on' : ''}">Support agent</button></div>`;
    compose.before(seg);
    const agent = document.createElement('div'); agent.className = 'a2-card ea-card'; agent.id = 'eaAgent';
    compose.before(agent);
    const btnCard = document.createElement('div'); btnCard.className = 'a2-card ea-card'; btnCard.id = 'eaBtn';
    compose.after(btnCard);
    // attached-button note right above the Send row
    const sendRow = compose.querySelector('#b18Send').closest('.a2-row');
    const attNote = document.createElement('div'); attNote.id = 'eaAtt'; sendRow.before(attNote);
    const applyView = () => {
      compose.style.display = btnCard.style.display = S.view === 'compose' ? '' : 'none';
      agent.style.display = S.view === 'agent' ? '' : 'none';
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === S.view));
    };
    seg.onclick = e => { const b = e.target.closest('[data-v]'); if (b){ S.view = b.dataset.v; applyView(); } };
    applyView();
    paintAtt(attNote, h, () => paintAtt(attNote, h)); 
    paintBtn(btnCard, h, attNote);
    paintAgent(agent, h, cfg, v, E);
  }

  /* ---------------- attached button note ---------------- */
  function paintAtt(box, h){
    if (!S.attached){ box.innerHTML = ''; return; }
    box.innerHTML = `<div class="ea-att"><span class="ea-att-i">▣</span><div><b>Button attached to this email</b><div class="a2-mute" dir="auto">“${h.esc(S.attached.label || 'Button')}” will be added under your message, then it is cleared.</div></div><button type="button" class="a2-btn" id="eaDetach">Remove</button></div>`;
    $('#eaDetach', box).onclick = () => { S.attached = null; paintAtt(box, h); const c = $('#eaBtn'); if (c) c.querySelectorAll('.ea-attached').forEach(x => x.remove()); const b = $('#eaInsert'); if (b) b.textContent = 'Insert into next email'; };
  }

  /* ---------------- button builder ---------------- */
  function paintBtn(card, h, attNote){
    const { esc } = h;
    const b = S.btn;
    card.innerHTML = `
      <div class="a2-card-h"><div><b>Email button <span class="a2-chip on">AI</span></b><div class="a2-mute">Describe a button: its label, look and what it does. It is added to the next email you send.</div></div></div>
      <textarea class="a2-in" id="eaDesc" rows="2" dir="auto" maxlength="600" placeholder="e.g. A neon green rounded button saying “View my plan” that opens the plans page">${esc(S.desc)}</textarea>
      <div class="a2-mute ea-hint">The link can be a full URL, or say: plans page · verify email · contact support · log in.</div>
      <div class="a2-row"><button type="button" class="a2-btn pri" id="eaGen">${b ? 'Generate again' : 'Generate button'}</button></div>
      <div id="eaOut">${b ? outHtml(b, h) : ''}</div>
      <div class="ea-sn"><div class="b18-h ea-h">Saved buttons</div><div id="eaSnips">${snipsHtml(h)}</div></div>`;
    fit(card);
    const wire = () => {
      const gen = async (regen, el) => {
        S.desc = $('#eaDesc', card).value.trim();
        if (S.desc.length < 3) return h.toast('Describe the button first', true);
        const r = await h.act(el, () => h.post('/api/admin2/email/button/generate', { description: S.desc, regenerate: !!regen, previous: regen && S.btn ? S.btn.html : '' }), 'Button ready');
        if (r){ S.btn = r; S.editing = false; paintBtn(card, h, attNote); }
      };
      $('#eaGen', card).onclick = e => gen(false, e.currentTarget);
      if ($('#eaRegen', card)) $('#eaRegen', card).onclick = e => gen(true, e.currentTarget);
      if ($('#eaInsert', card)) $('#eaInsert', card).onclick = () => { S.attached = { html: S.btn.html, label: S.btn.label }; paintAtt($('#eaAtt'), h); paintBtn(card, h, attNote); h.toast('Button attached to your next email'); };
      if ($('#eaEdit', card)) $('#eaEdit', card).onclick = () => { S.desc = $('#eaDesc', card).value; S.editing = !S.editing; paintBtn(card, h, attNote); };
      if ($('#eaApply', card)) $('#eaApply', card).onclick = async e => {
        const r = await h.act(e.currentTarget, () => h.post('/api/admin2/email/button/sanitize', { html: $('#eaHtml', card).value }), 'Cleaned and applied');
        if (r){ S.btn = { ...S.btn, html: r.html, label: r.label, href: r.href, source: 'edited', note: '' }; S.editing = false; if (S.attached) S.attached = null, paintAtt($('#eaAtt'), h); paintBtn(card, h, attNote); }
      };
      if ($('#eaSave', card)) $('#eaSave', card).onclick = async e => {
        const name = ($('#eaSnName', card).value || '').trim(); if (name.length < 2) return h.toast('Name the snippet first', true);
        const r = await h.act(e.currentTarget, () => h.post('/api/admin2/email/snippets', { name, html: S.btn.html, description: S.desc }));
        if (r){ S.snips = r.items; paintBtn(card, h, attNote); }
      };
      card.querySelectorAll('[data-use]').forEach(x => x.onclick = () => {
        const it = (S.snips || []).find(s => s.id === x.dataset.use); if (!it) return;
        S.btn = { html: it.html, label: it.label, href: '', source: 'snippet', note: '' }; S.desc = it.description || S.desc; S.attached = { html: it.html, label: it.label };
        paintAtt($('#eaAtt'), h); paintBtn(card, h, attNote); h.toast('Button attached to your next email');
      });
      card.querySelectorAll('[data-del]').forEach(x => x.onclick = async () => {
        const r = await h.act(x, () => h.post('/api/admin2/email/snippets/delete', { id: x.dataset.del }));
        if (r){ S.snips = r.items; paintBtn(card, h, attNote); }
      });
    };
    wire();
    if (S.snips === null) loadSnips(h).then(() => { if (card.isConnected){ const s = $('#eaSnips', card); if (s){ s.innerHTML = snipsHtml(h); wire(); } } });
  }
  function outHtml(b, h){
    const { esc } = h;
    const att = S.attached && S.attached.html === b.html;
    return `<div class="ea-out">
      <div class="ea-stage">${frame(h, btnDoc(b.html), 90)}</div>
      <div class="a2-mute ea-meta" dir="auto">${b.source === 'ai' ? 'Written by the AI' : b.source === 'standard' ? 'Standard Support style' : b.source === 'edited' ? 'Edited by you' : 'Saved snippet'} · label “${esc(b.label || '')}”${b.href ? ' · link <span dir="ltr">' + esc(b.href) + '</span>' : ''}</div>
      ${b.note ? `<div class="a2-mute ea-meta">${esc(b.note)}</div>` : ''}
      ${S.editing ? `<label class="a2-lbl">Button HTML <span class="a2-mute">Only safe tags, inline styles and http, https or mailto links are kept.</span><textarea class="a2-in ea-code" id="eaHtml" rows="7" dir="ltr" spellcheck="false">${esc(b.html)}</textarea></label><div class="a2-row"><button type="button" class="a2-btn pri" id="eaApply">Apply</button><button type="button" class="a2-btn" id="eaEdit">Cancel</button></div>` : ''}
      <div class="a2-row ea-acts">
        <button type="button" class="a2-btn pri" id="eaInsert">${att ? 'Attached ✓' : 'Insert into next email'}</button>
        <button type="button" class="a2-btn" id="eaRegen">Regenerate</button>
        ${S.editing ? '' : '<button type="button" class="a2-btn" id="eaEdit">Edit</button>'}
      </div>
      <div class="a2-row ea-save"><input class="a2-in" id="eaSnName" dir="auto" maxlength="40" placeholder="Name to save as a reusable snippet"><button type="button" class="a2-btn" id="eaSave">Save as snippet</button></div>
    </div>`;
  }
  function snipsHtml(h){
    const { esc } = h; const it = S.snips;
    if (it === null) return '<div class="a2-mute">Loading…</div>';
    if (!it.length) return '<div class="a2-mute">Nothing saved yet. Generate a button and save it to reuse it.</div>';
    return it.map(s => `<div class="ea-snip"><div class="ea-snip-p">${frame(h, btnDoc(s.html, true), 70)}</div><div class="ea-snip-b"><b dir="auto">${esc(s.name)}</b><span class="a2-mute" dir="auto">“${esc(s.label || '')}”</span></div><div class="ea-snip-a"><button type="button" class="a2-btn" data-use="${esc(s.id)}">Use</button><button type="button" class="a2-btn" data-del="${esc(s.id)}" aria-label="Delete ${esc(s.name)}">Delete</button></div></div>`).join('');
  }

  /* ---------------- support agent ---------------- */
  function paintAgent(card, h, cfg, page, E){
    const { esc } = h;
    card.innerHTML = `
      <div class="a2-card-h"><div><b>Support email agent <span class="a2-chip on">AI</span></b><div class="a2-mute">Name an address and it sends from Support (Lokizenith Support) to that address, in the standard Support design. Say “write” or “draft”, or tick Draft only, to review first.</div></div></div>
      <textarea class="a2-in" id="eaPrompt" rows="3" dir="auto" maxlength="1500" placeholder="e.g. Send an email to x@y.com telling them their plan was upgraded">${esc(S.prompt)}</textarea>
      <div class="ea-ex">${EX.map((t, i) => `<button type="button" class="ea-exb" data-ex="${i}" dir="auto">${esc(t.length > 70 ? t.slice(0, 68) + '…' : t)}</button>`).join('')}</div>
      <div class="a2-row ea-opts"><label class="ea-chk"><input type="checkbox" id="eaDraftOnly" ${S.draftOnly ? 'checked' : ''}> Draft only, never send</label>
        <input class="a2-in ea-from" id="eaFrom" dir="auto" maxlength="60" placeholder="Sender name (optional)" value="${esc(S.from)}"></div>
      <div class="a2-mute">Any valid email you type is accepted — they do not need a Lokizenith account. Up to 10 per run. “Write …” or “draft” only prepares it; otherwise it is sent.</div>
      <div class="a2-row"><button type="button" class="a2-btn pri" id="eaRun" ${S.running ? 'disabled' : ''}>${S.running ? 'Working…' : 'Run agent'}</button>${S.attached ? `<span class="a2-mute">Includes your attached button “${esc(S.attached.label || '')}”.</span>` : ''}</div>
      <div id="eaRes">${resHtml(h)}</div>`;
    fit(card);
    const rerender = () => paintAgent(card, h, cfg, page, E);
    const keep = () => { S.prompt = $('#eaPrompt', card).value; S.draftOnly = $('#eaDraftOnly', card).checked; S.from = $('#eaFrom', card).value; };
    card.querySelectorAll('[data-ex]').forEach(x => x.onclick = () => { $('#eaPrompt', card).value = EX[+x.dataset.ex]; keep(); });
    $('#eaRun', card).onclick = async e => {
      keep(); if (S.prompt.trim().length < 8) return h.toast('Tell the agent what to do', true);
      S.running = true; S.res = null; rerender();
      try {
        const r = await h.post('/api/admin2/email/agent', { prompt: S.prompt, mode: S.draftOnly ? 'draft' : 'auto', fromName: S.from, buttonHtml: S.attached ? S.attached.html : '' });
        S.res = r; if (r.mode === 'sent' || r.mode === 'failed'){ if (r.mode === 'sent'){ S.attached = null; paintAtt($('#eaAtt'), h); } refreshLog(page, h, E); }
        h.toast(r.message || (r.mode === 'draft' ? 'Draft ready' : 'Done'), r.mode === 'failed');
      } catch (err) { S.res = { error: err.message }; h.toast(err.message || 'Failed', true); }
      S.running = false; rerender();
    };
    wireRes(card, h, rerender, page, E);
  }
  function resHtml(h){
    const { esc } = h; const r = S.res; if (!r) return '';
    if (r.error && r.mode !== 'sent' && r.mode !== 'failed') return `<div class="ea-res bad" role="alert"><b>Nothing was sent</b><div class="ea-msg" dir="auto">${esc(r.error)}</div></div>`;
    const notes = (r.notes || []).filter(n => n && n !== r.message).map(n => `<div class="a2-mute" dir="auto">${esc(n)}</div>`).join('');
    const warn = r.warning ? `<div class="a2-mute ea-warn" dir="auto">${esc(r.warning)}</div>` : '';
    if (r.mode === 'sent' || r.mode === 'failed'){
      const d = r.draft || {};
      const failed = r.mode === 'failed' || (r.entry && r.entry.total && !r.entry.sent);
      const title = failed ? 'Not sent' : (r.dryRun ? 'Dry run — not delivered' : 'Sent from Support');
      return `<div class="ea-res ${failed ? 'bad' : 'ok'}" role="status"><div class="ea-res-h"><b>${esc(title)}</b><span class="a2-chip ${failed ? 'ban' : 'on'}">${esc(r.entry ? r.entry.sent + '/' + r.entry.total : '')}</span></div>
        <div class="ea-msg" dir="auto">${esc(r.message || title)}</div>
        <div class="ea-kv"><span>To</span><div>${(r.results || []).map(x => `<span class="ea-rc ${x.ok ? 'ok' : 'bad'}" dir="ltr" title="${esc(x.error || '')}">${x.ok ? '✓' : '✕'} ${esc(x.to)}</span>`).join('')}</div></div>
        <div class="ea-kv"><span>Subject</span><div dir="auto"><b>${esc(d.subject || '')}</b></div></div>
        <div class="ea-kv"><span>From</span><div dir="auto">${esc(d.fromName || 'Lokizenith Support')} &lt;support@lokizenith.com&gt;</div></div>
        ${(r.results || []).filter(x => !x.ok).map(x => `<div class="ea-msg bad" dir="auto">${esc(x.to)}: ${esc(x.error || 'failed')}</div>`).join('')}
        ${notes}${warn}
        <div class="ea-mail">${frame(h, r.preview || '', 320)}</div></div>`;
    }
    const d = r.draft || {};
    return `<div class="ea-res draft" role="status"><div class="ea-res-h"><b>Draft — not sent</b><span class="a2-chip">not sent</span></div>
      ${r.message ? `<div class="ea-msg" dir="auto">${esc(r.message)}</div>` : ''}${notes}${warn}
      <label class="a2-lbl">To <span class="a2-mute">comma separated emails</span><input class="a2-in" id="eaDTo" dir="ltr" placeholder="name@example.com" value="${esc((d.to || []).join(', '))}"></label>
      <label class="a2-lbl">Subject<input class="a2-in" id="eaDSub" dir="auto" maxlength="150" value="${esc(d.subject || '')}"></label>
      <label class="a2-lbl">Message<textarea class="a2-in" id="eaDBody" rows="7" dir="auto" maxlength="4000">${esc(d.body || '')}</textarea></label>
      <div class="a2-row ea-acts"><button type="button" class="a2-btn pri" id="eaDSend">Send this draft</button><button type="button" class="a2-btn" id="eaDPrev">Update preview</button></div>
      <div class="ea-mail" id="eaDMail">${frame(h, r.preview || '', 320)}</div></div>`;
  }
  function wireRes(card, h, rerender, page, E){
    const r = S.res; if (!r || r.mode !== 'draft') return;
    const grab = () => { const d = r.draft; d.to = ($('#eaDTo', card).value || '').split(/[\s,;]+/).filter(Boolean); d.subject = $('#eaDSub', card).value; d.body = $('#eaDBody', card).value; return d; };
    $('#eaDPrev', card).onclick = async e => {
      const d = grab(); const x = await h.act(e.currentTarget, () => h.post('/api/admin2/email/render', { subject: d.subject, body: d.body, fromName: d.fromName, buttonHtml: d.buttonHtml, name: '' }), 'Preview updated');
      if (x){ r.preview = x.html; $('#eaDMail', card).innerHTML = frame(h, x.html, 320); fit(card); }
    };
    $('#eaDSend', card).onclick = async e => {
      const d = grab(); if (!d.to.length) return h.toast('Add a recipient email', true);
      const x = await h.act(e.currentTarget, () => h.post('/api/admin2/email/agent/send', { to: d.to, subject: d.subject, body: d.body, fromName: d.fromName, buttonHtml: d.buttonHtml }));
      if (x){ S.res = { ...x, draft: { ...d } }; if (S.attached && S.attached.html === d.buttonHtml){ S.attached = null; paintAtt($('#eaAtt'), h); } rerender(); refreshLog(page, h, E); }
    };
  }
  async function refreshLog(page, h, E){
    // keep the Recent sends card current without repainting (and losing) what the admin is looking at
    try { const lg = await h.api('/api/admin2/email/log'); E.log = lg.log || []; if (window.LZEmailAi && window.LZEmailAi.onLog) window.LZEmailAi.onLog(page, h, E); } catch(_){}
  }

  window.LZEmailAi = {
    mount, attached(){ return S.attached ? S.attached.html : ''; }, clearAttached(){ S.attached = null; const n = $('#eaAtt'); if (n) n.innerHTML = ''; },
    onLog(page, h){ /* page-level hook, set by admin-bui18.js */ },
  };
})();
