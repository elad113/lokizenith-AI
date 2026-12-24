/* Developers & API: separate floating API keys page, not part of Settings. */
(function(){
  'use strict';
  const $ = (s, r=document) => r.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"/></svg>';
  const X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  const revealed = {};
  let state = { keys: [], max: 10, loaded: false, error: '' };

  function headers(){
    const h = { 'Content-Type': 'application/json' };
    const tok = localStorage.getItem('lz.authToken');
    if (tok) h['x-lz-token'] = tok;
    return h;
  }
  async function call(method, path, body){
    const r = await fetch(path, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    let j = {}; try { j = await r.json(); } catch(_){}
    if (!r.ok) throw Object.assign(new Error(j.error || ('HTTP ' + r.status)), { status: r.status });
    return j;
  }
  const PUBLIC_ORIGIN = 'https://lokizenith.com';
  const BASE = PUBLIC_ORIGIN + '/api/v1';
  const CHAT = BASE + '/chat/completions';
  const IMAGES = BASE + '/images/generations';
  let devTab = 'keys';
  let exTab = 'curl';
  let exModel = 'chat';
  const pg = { keyId: '', pasted: '', model: 'Ultron 4.1', busy: false, log: '', stream: false };
  function endpoint(){ return CHAT; }
  function fmtDate(ts){ if (!ts) return ''; try { return new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch(_){ return ''; } }
  function examples(){
    const k = 'lzk_YOUR_KEY';
    if (exModel === 'image') return {
      curl: 'curl ' + CHAT + ' \\\n  -H "Authorization: Bearer ' + k + '" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"model":"Rewind 1.5","messages":[{"role":"user","content":"a red fox in a snowy forest at sunrise"}],"size":"1024x1024"}\'',
      python: '# pip install openai\nimport base64\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="' + BASE + '", api_key="' + k + '")\nimg = client.images.generate(\n    model="Rewind 1.5",\n    prompt="a red fox in a snowy forest at sunrise",\n    size="1024x1024",\n    response_format="b64_json",\n)\nopen("fox.jpg", "wb").write(base64.b64decode(img.data[0].b64_json))',
      js: 'const res = await fetch("' + CHAT + '", {\n  method: "POST",\n  headers: { "Authorization": "Bearer ' + k + '", "Content-Type": "application/json" },\n  body: JSON.stringify({\n    model: "Rewind 1.5",\n    messages: [{ role: "user", content: "a red fox in a snowy forest at sunrise" }],\n    size: "1024x1024",\n  }),\n});\nconst data = await res.json();\nconsole.log(data.images[0].url);'
    };
    return {
      curl: 'curl ' + CHAT + ' \\\n  -H "Authorization: Bearer ' + k + '" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"model":"Ultron 4.1","messages":[{"role":"user","content":"Hello"}]}\'',
      python: '# pip install openai\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="' + BASE + '", api_key="' + k + '")\nreply = client.chat.completions.create(\n    model="Ultron 4.1",\n    messages=[{"role": "user", "content": "Hello"}],\n)\nprint(reply.choices[0].message.content)',
      js: 'const res = await fetch("' + CHAT + '", {\n  method: "POST",\n  headers: { "Authorization": "Bearer ' + k + '", "Content-Type": "application/json" },\n  body: JSON.stringify({\n    model: "Ultron 4.1",\n    messages: [{ role: "user", content: "Hello" }],\n  }),\n});\nconst data = await res.json();\nconsole.log(data.choices[0].message.content);'
    };
  }

  function page(){
    let el = $('#rdDevPage');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'rdDevPage';
    el.hidden = true;
    el.innerHTML = '<div class="rd-dev-card" role="dialog" aria-modal="true" aria-labelledby="rdDevTitle"><div class="rd-dev-top"><div class="rd-dev-mark">' + ICON + '</div><div><h2 id="rdDevTitle">Developers &amp; API</h2><p>API keys for chat, code, and images</p></div><button type="button" class="rd-dev-x" aria-label="Close">' + X + '</button></div><div class="rd-dev-body" id="rdDevBody"></div></div>';
    document.body.appendChild(el);
    el.addEventListener('mousedown', e => { if (e.target === el) close(); });
    el.querySelector('.rd-dev-x').onclick = close;
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !el.hidden) close(); });
    return el;
  }
  function close(){ const el = $('#rdDevPage'); if (el) el.hidden = true; }

  function paint(){
    const body = $('#rdDevBody'); if (!body) return;
    const signedOut = state.error === 'auth';
    const keys = state.keys || [];
    const tabs = '<div class="rd-dev-tabs" role="tablist"><button type="button" role="tab" data-devtab="keys" class="' + (devTab === 'keys' ? 'on' : '') + '">Keys &amp; endpoint</button><button type="button" role="tab" data-devtab="playground" class="' + (devTab === 'playground' ? 'on' : '') + '">Playground</button></div>';
    if (devTab === 'playground') {
      const keyOpts = keys.filter(k => k.revealable !== false);
      body.innerHTML = tabs +
        '<section class="rd-dev-sec"><h3>Playground</h3><p class="rd-dev-note">Talk to your API live, same endpoint as your code.</p>' +
        '<div class="rd-dev-row"><code dir="ltr">POST /api/v1/chat/completions</code><span class="rd-dev-note">model: ' + esc(pg.model) + '</span></div>' +
        '<label class="rd-dev-field"><span>Key</span><select id="rdPgKey" dir="ltr">' +
        keyOpts.map(k => '<option value="' + esc(k.id) + '"' + (pg.keyId === k.id ? ' selected' : '') + '>' + esc(k.name || 'Key') + ' · ' + esc(k.masked || ((k.prefix || 'lzk_') + '…' + (k.last4 || ''))) + '</option>').join('') +
        '<option value="__paste"' + (pg.keyId === '__paste' || !keyOpts.length ? ' selected' : '') + '>Paste a key…</option></select></label>' +
        '<input type="password" id="rdPgPaste" placeholder="Paste a key (lzk_…)" value="' + esc(pg.pasted) + '" dir="ltr" autocomplete="off"' + (pg.keyId === '__paste' || !keyOpts.length ? '' : ' hidden') + '>' +
        '<div class="rd-dev-models" role="radiogroup">' + ['Ultron 4.1','Lokizen Code','Rewind 1.5'].map(m => '<button type="button" class="ghost' + (pg.model === m ? ' on' : '') + '" data-pgm="' + esc(m) + '">' + esc(m) + '</button>').join('') + '</div>' +
        '<div class="rd-dev-pglog" id="rdPgLog" dir="auto">' + esc(pg.log || 'Send a message to try the endpoint.') + '</div>' +
        '<form class="rd-dev-row" id="rdPgForm"><input id="rdPgMsg" dir="auto" placeholder="' + (pg.model === 'Rewind 1.5' ? 'Describe an image…' : 'Say hi…') + '" autocomplete="off"><button class="pri" type="submit"' + (pg.busy ? ' disabled' : '') + '>Send</button></form>' +
        '</section>';
      bind(body);
      return;
    }
    const ex = examples();
    body.innerHTML = tabs +
      '<section class="rd-dev-sec"><h3>Your endpoint</h3>' +
      '<p class="rd-dev-note">One key, one endpoint: chat and images. Same key and same URL for everything. Just change "model".</p>' +
      '<div class="rd-dev-row"><code dir="ltr">' + esc(CHAT) + '</code><button type="button" class="ghost" data-copy="' + esc(CHAT) + '">Copy</button></div>' +
      '<div class="rd-dev-models"><span>Ultron 4.1</span><span>Lokizen Code</span><span>Rewind 1.5</span></div>' +
      '<div class="rd-dev-row rd-dev-base"><span>Base URL (for SDKs)</span><code dir="ltr">' + esc(BASE) + '</code><button type="button" class="ghost" data-copy="' + esc(BASE) + '">Copy</button></div>' +
      '<div class="rd-dev-row rd-dev-base"><span>Classic image URL</span><code dir="ltr">' + esc(IMAGES) + '</code><button type="button" class="ghost" data-copy="' + esc(IMAGES) + '">Copy</button></div>' +
      '<p class="rd-dev-note">POST to the base URL also works. Models: GET ' + esc(BASE) + '/models</p></section>' +
      (signedOut ? '<section class="rd-dev-sec"><div class="rd-dev-empty">Log in to create and manage API keys.</div></section>' :
      '<section class="rd-dev-sec"><h3>Create a new key</h3><p class="rd-dev-note">Every key works for chat, code and images.</p><form class="rd-dev-row" id="rdDevCreate"><input id="rdDevName" maxlength="48" placeholder="Key name, e.g. My website" autocomplete="off"><button class="pri" type="submit"' + (keys.length >= (state.max || 10) ? ' disabled' : '') + '>Create key</button></form><div id="rdDevFresh"></div></section>' +
      '<section class="rd-dev-sec"><h3>Your keys <span class="rd-dev-count">' + keys.length + ' of ' + (state.max || 10) + '</span></h3>' + (!state.loaded ? '<div class="rd-dev-empty">Loading…</div>' : keys.length ? keys.map(k => {
        const shown = revealed[k.id];
        const usage = Number(k.uses || 0).toLocaleString() + ' requests · ' + Number(k.images || 0).toLocaleString() + ' images';
        const meta = (k.createdAt ? 'Created ' + fmtDate(k.createdAt) : '') + (k.lastUsedAt ? ' · Last used ' + fmtDate(k.lastUsedAt) : ' · Never used') + ' · ' + usage;
        return '<div class="rd-dev-key"><div><b dir="auto">' + esc(k.name || 'Key') + '</b><small dir="ltr">' + esc(shown || k.masked || ((k.prefix || 'lzk_') + '…' + (k.last4 || ''))) + '</small><small>' + esc(meta) + '</small></div><span class="sp"></span>' +
          '<button type="button" class="ghost" data-reveal="' + esc(k.id) + '"' + (k.revealable === false ? ' disabled' : '') + '>' + (shown ? 'Hide' : 'Show') + '</button>' +
          '<button type="button" class="ghost" data-copykey="' + esc(k.id) + '"' + (k.revealable === false ? ' disabled' : '') + '>Copy</button>' +
          '<button type="button" class="ghost" data-try="' + esc(k.id) + '">Try</button>' +
          '<button type="button" class="ghost" data-ren="' + esc(k.id) + '">Rename</button>' +
          '<button type="button" class="ghost" data-del="' + esc(k.id) + '">Delete</button></div>';
      }).join('') : '<div class="rd-dev-empty">No keys yet. Create your first one above.</div>') + '<p class="rd-dev-note">Keep your keys secret. Anyone with a key can use it.</p></section>') +
      '<section class="rd-dev-sec"><h3>Ready-to-run example</h3>' +
      '<div class="rd-dev-tabs"><button type="button" data-exm="chat" class="' + (exModel === 'chat' ? 'on' : '') + '">Ultron 4.1</button><button type="button" data-exm="image" class="' + (exModel === 'image' ? 'on' : '') + '">Rewind 1.5</button></div>' +
      '<div class="rd-dev-tabs"><button type="button" data-ex="curl" class="' + (exTab === 'curl' ? 'on' : '') + '">curl</button><button type="button" data-ex="python" class="' + (exTab === 'python' ? 'on' : '') + '">Python</button><button type="button" data-ex="js" class="' + (exTab === 'js' ? 'on' : '') + '">JavaScript</button></div>' +
      '<div class="rd-dev-code" dir="ltr"><pre>' + esc(ex[exTab]) + '</pre><button type="button" class="ghost" data-copy="' + esc(ex[exTab]) + '">Copy</button></div>' +
      '<a class="rd-dev-docs" href="/developers" target="_blank" rel="noopener">Full docs</a></section>';
    bind(body);
  }

  function bind(body){
    body.querySelectorAll('[data-devtab]').forEach(b => b.onclick = () => { devTab = b.dataset.devtab; paint(); });
    body.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => { exTab = b.dataset.ex; paint(); });
    body.querySelectorAll('[data-exm]').forEach(b => b.onclick = () => { exModel = b.dataset.exm; paint(); });
    body.querySelectorAll('[data-try]').forEach(b => b.onclick = () => { pg.keyId = b.dataset.try; devTab = 'playground'; paint(); });
    body.querySelectorAll('[data-pgm]').forEach(b => b.onclick = () => { pg.model = b.dataset.pgm; paint(); });
    const pgKey = $('#rdPgKey', body);
    if (pgKey) pgKey.onchange = () => { pg.keyId = pgKey.value; const paste = $('#rdPgPaste', body); if (paste) paste.hidden = pg.keyId !== '__paste'; };
    const pgPaste = $('#rdPgPaste', body);
    if (pgPaste) pgPaste.oninput = () => { pg.pasted = pgPaste.value; };
    const pgForm = $('#rdPgForm', body);
    if (pgForm) pgForm.onsubmit = async e => {
      e.preventDefault();
      const msg = (($('#rdPgMsg', body) || {}).value || '').trim();
      if (!msg || pg.busy) return;
      pg.busy = true;
      pg.log = 'Sending…';
      const log = $('#rdPgLog', body); if (log) log.textContent = pg.log;
      try {
        let key = pg.pasted;
        const sel = pgKey ? pgKey.value : pg.keyId;
        if (sel && sel !== '__paste') {
          if (!revealed[sel]) {
            const j = await call('POST', '/api/account/api-keys/' + encodeURIComponent(sel) + '/reveal', {});
            revealed[sel] = j.key;
          }
          key = revealed[sel];
        }
        if (!key) throw new Error('Choose or paste an API key.');
        const payload = { model: pg.model, messages: [{ role: 'user', content: msg }] };
        const r = await fetch('/api/v1/chat/completions', { method: 'POST', headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error((j.error && (j.error.message || j.error)) || ('HTTP ' + r.status));
        if (pg.model === 'Rewind 1.5') {
          const url = (j.images && j.images[0] && j.images[0].url) || (j.data && j.data[0] && (j.data[0].url || '')) || '';
          pg.log = url ? ('Image: ' + url) : JSON.stringify(j).slice(0, 1500);
        } else {
          pg.log = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || JSON.stringify(j).slice(0, 1500);
        }
      } catch(err) { pg.log = err.message || 'Request failed'; }
      pg.busy = false;
      paint();
    };
    body.querySelectorAll('[data-copykey]').forEach(b => b.onclick = async () => {
      const id = b.dataset.copykey;
      try {
        if (!revealed[id]) {
          const j = await call('POST', '/api/account/api-keys/' + encodeURIComponent(id) + '/reveal', {});
          revealed[id] = j.key;
        }
        await navigator.clipboard.writeText(revealed[id]);
        b.textContent = 'Copied';
      } catch(err){ alert(err.message); }
    });
    const form = $('#rdDevCreate', body);
    if (form) form.onsubmit = async e => {
      e.preventDefault();
      const name = ($('#rdDevName').value || '').trim() || 'API key';
      try {
        const j = await call('POST', '/api/account/api-keys', { name });
        if (j.key) revealed[j.id || (j.record && j.record.id) || ''] = j.key;
        state.keys = j.keys || state.keys;
        await load();
        const fresh = $('#rdDevFresh');
        if (fresh && j.key) fresh.innerHTML = '<div class="rd-dev-secret"><code dir="ltr">' + esc(j.key) + '</code><button type="button" class="ghost" data-copy="' + esc(j.key) + '">Copy</button></div>';
        bind(body);
      } catch(err){ alert(err.message); }
    };
    body.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; } catch(_){} });
    body.querySelectorAll('[data-reveal]').forEach(b => b.onclick = async () => {
      const id = b.dataset.reveal;
      try {
        if (!revealed[id]) {
          const j = await call('POST', '/api/account/api-keys/' + encodeURIComponent(id) + '/reveal', {});
          revealed[id] = j.key;
          paint();
        } else {
          delete revealed[id];
          paint();
        }
      } catch(err){ alert(err.message); }
    });
    body.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      try { const j = await call('DELETE', '/api/account/api-keys/' + encodeURIComponent(b.dataset.del)); delete revealed[b.dataset.del]; state.keys = j.keys || []; paint(); } catch(err){ alert(err.message); }
    });
    body.querySelectorAll('[data-ren]').forEach(b => b.onclick = async () => {
      const k = state.keys.find(x => x.id === b.dataset.ren);
      const name = await nameDialog(k ? k.name : '');
      if (!name) return;
      try { const j = await call('PATCH', '/api/account/api-keys/' + encodeURIComponent(b.dataset.ren), { name }); state.keys = j.keys || state.keys; paint(); } catch(err){ alert(err.message); }
    });
  }

  function nameDialog(value){
    return new Promise(resolve => {
      const wrap = document.createElement('div');
      wrap.className = 'lc2-dlg';
      wrap.innerHTML = '<div class="lc2-dlg-card" role="dialog"><h2>Rename key</h2><input id="rdDevRen" maxlength="48" value="' + esc(value || '') + '"><div class="lc2-dlg-actions"><button type="button" class="lc2-dlg-cancel">Cancel</button><button type="button" class="lc2-dlg-ok">Save</button></div></div>';
      document.body.appendChild(wrap);
      const input = wrap.querySelector('input');
      const done = v => { wrap.remove(); resolve(v); };
      wrap.querySelector('.lc2-dlg-cancel').onclick = () => done('');
      wrap.querySelector('.lc2-dlg-ok').onclick = () => done((input.value || '').trim());
      input.focus();
    });
  }

  async function load(){
    try {
      const j = await call('GET', '/api/account/api-keys');
      state = { keys: j.keys || [], max: j.max || 10, loaded: true, error: '' };
    } catch(e) {
      state = { keys: [], max: 10, loaded: true, error: e.status === 401 ? 'auth' : (e.message || 'Error') };
    }
    paint();
  }

  function open(){
    const el = page();
    el.hidden = false;
    paint();
    load();
  }
  window.LZDevApi = { open, close };

  function placeSideButton(){
    const side = $('#rdSide');
    if (!side) return;
    let b = $('#rdDevSideBtn');
    if (!b){
      b = document.createElement('button');
      b.type = 'button';
      b.id = 'rdDevSideBtn';
      b.className = 'rd-dev-btn';
      b.innerHTML = ICON + '<span>Developers &amp; API</span>';
      b.onclick = () => open();
      side.appendChild(b);
    }
    const usage = document.getElementById('lzUsageBox');
    if (usage && usage.previousElementSibling !== b) b.after(usage);
    else if (usage && usage.parentElement !== side) b.after(usage);
    if (usage) usage.classList.add('rd-side-usage');
  }

  function hookProfile(){
    document.addEventListener('click', e => {
      const item = e.target.closest('button, [role="menuitem"], a');
      if (!item) return;
      const label = (item.textContent || '').replace(/\s+/g, ' ').trim();
      if (label === 'Developers & API' || label.startsWith('Developers & API')) {
        e.preventDefault();
        e.stopPropagation();
        open();
      }
    }, true);
  }

  function boot(){
    placeSideButton();
    hookProfile();
    const mo = new MutationObserver(placeSideButton);
    mo.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  /* Chat plan mode: /plan — the plan itself is a chat message; edit/revise/Confirm inside the chat. */
  function chatInput(){ return document.querySelector('#prompt, #composer textarea'); }
  const PLAN_SYS = 'You are a complete planner. Do not execute the task yet. Return ONLY valid JSON, no markdown: {"goal":"...","summary":"one sentence","steps":[{"title":"...","detail":"VERY detailed: what exactly, how, which files/tools, and the expected result of this step"}]}. Use between 4 and 10 ordered steps — choose the number by the size of the task: small tasks 4, large tasks up to 10, never fewer than 4 and never more than 10 covering the whole request: goal, preparation, execution, checks, final delivery. Write in the user language. Never mention providers.';
  function parsePlan(text, task){
    const raw = String(text || ''); const m = raw.match(/\{[\s\S]*\}/);
    if (m) { try { const j = JSON.parse(m[0]); const steps = (j.steps || []).map(x => typeof x === 'string' ? { title: x, detail: '' } : { title: String(x.title || ''), detail: String(x.detail || '') }).filter(x => x.title.trim()).slice(0, 10);
      if (steps.length) return { task, goal: String(j.goal || task), summary: String(j.summary || ''), steps }; } catch(_){} }
    const steps = raw.split('\n').map(l => (l.match(/^\s*(?:\d+[\).:-]|[-*])\s+(.+)/) || [])[1]).filter(Boolean).map(t => ({ title: t.trim(), detail: '' })).slice(0, 10);
    return { task, goal: task, summary: '', steps };
  }
  async function askPlan(messages){
    if (!window.LZ || typeof LZ.chat !== 'function') throw new Error('Chat is still loading.');
    const out = await LZ.chat(messages, { tier: 'stark', maxTokens: 1800 });
    return typeof out === 'string' ? out : (out && (out.text || out.content)) || '';
  }
  function addChatMsg(role, html){
    const box = document.querySelector('#messages'); if (!box) return null;
    const empty = box.querySelector('.empty,.h-empty'); if (empty) empty.remove();
    const el = document.createElement('div');
    el.className = 'msg ' + role + ' rd-plan-msg';
    el.innerHTML = html; box.appendChild(el);
    el.scrollIntoView({ behavior: 'smooth', block: 'end' });
    return el;
  }
  function renderPlanMsg(el, P){
    if (!P.steps.length){ el.innerHTML = '<div class="bubble">No plan came back. Try /plan again.</div>'; return; }
    el.innerHTML = '<div class="bubble rd-plan-bubble"><div class="rd-plan-head"><span class="rd-plan-ic">☰</span><span class="rd-plan-ht"><b>Plan</b><small>Edit, reorder, add or request a change — then Confirm</small></span><span class="rd-plan-chip">' + P.steps.length + ' steps</span></div>' +
      '<label class="rd-plan-lbl">Goal<textarea data-p="goal" rows="2" dir="auto">' + esc(P.goal) + '</textarea></label>' +
      '<label class="rd-plan-lbl">Summary<textarea data-p="summary" rows="2" dir="auto">' + esc(P.summary) + '</textarea></label>' +
      '<ol class="rd-plan-steps">' + P.steps.map((st, i) =>
        '<li data-plan-step><span class="rd-plan-n">' + (i+1) + '</span><span class="rd-plan-fields">' +
        '<input data-f="title" dir="auto" value="' + esc(st.title) + '" aria-label="Step title">' +
        '<textarea data-f="detail" rows="3" dir="auto" placeholder="Details / result of this step">' + esc(st.detail) + '</textarea></span>' +
        '<span class="rd-plan-mv"><button type="button" data-up="' + i + '"' + (i===0?' disabled':'') + '>↑</button>' +
        '<button type="button" data-down="' + i + '"' + (i===P.steps.length-1?' disabled':'') + '>↓</button>' +
        '<button type="button" data-del="' + i + '">×</button></span></li>').join('') + '</ol>' +
      '<button type="button" class="rd-plan-btn rd-plan-add" data-add><span>+</span> Add step</button>' +
      '<label class="rd-plan-lbl">Request a change / add something<textarea data-p="change" rows="2" dir="auto" placeholder="e.g. add a check at the end…"></textarea></label>' +
      '<div class="rd-plan-actions"><button type="button" class="rd-plan-btn" data-revise><span>↻</span> Revise plan</button>' +
      '<button type="button" class="rd-plan-btn rd-plan-confirm" data-confirm><span>✓</span> Confirm</button></div>' +
      '<div class="rd-plan-note" data-note hidden></div></div>';
    const collect = () => {
      P.goal = el.querySelector('[data-p="goal"]').value || P.goal;
      P.summary = el.querySelector('[data-p="summary"]').value || '';
      P.steps = Array.from(el.querySelectorAll('[data-plan-step]')).map(li => ({
        title: li.querySelector('[data-f="title"]').value || '',
        detail: li.querySelector('[data-f="detail"]').value || ''
      })).filter(x => x.title.trim());
      return P;
    };
    const swap = (i, j) => { collect(); if (j < 0 || j >= P.steps.length) return; const t = P.steps[i]; P.steps[i] = P.steps[j]; P.steps[j] = t; renderPlanMsg(el, P); };
    el.querySelectorAll('[data-up]').forEach(b => b.onclick = () => swap(+b.dataset.up, +b.dataset.up - 1));
    el.querySelectorAll('[data-down]').forEach(b => b.onclick = () => swap(+b.dataset.down, +b.dataset.down + 1));
    el.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { collect(); P.steps.splice(+b.dataset.del, 1); renderPlanMsg(el, P); });
    el.querySelector('[data-add]').onclick = () => { collect(); P.steps.push({ title: 'New step', detail: '' }); renderPlanMsg(el, P); const ins = el.querySelectorAll('[data-f="title"]'); const last = ins[ins.length-1]; if (last){ last.focus(); last.select(); } };
    el.querySelector('[data-revise]').onclick = async () => {
      const change = el.querySelector('[data-p="change"]').value.trim();
      const note = el.querySelector('[data-note]');
      if (!change){ note.hidden = false; note.textContent = 'Write what to change or add first.'; return; }
      collect(); note.hidden = false; note.textContent = 'Revising…'; el.querySelector('.rd-plan-bubble').classList.add('busy'); el.querySelectorAll('button').forEach(x=>x.disabled=true);
      try {
        const text = await askPlan([{ role: 'system', content: PLAN_SYS },
          { role: 'user', content: 'Original request: ' + P.task + '\nCurrent plan JSON: ' + JSON.stringify({ goal: P.goal, summary: P.summary, steps: P.steps }) + '\nUser change request: ' + change + '\nReturn the complete updated plan JSON only.' }]);
        const next = parsePlan(text, P.task);
        if (!next.steps.length) throw new Error('No revised plan came back.');
        renderPlanMsg(el, next);
      } catch(err){ note.textContent = err.message || 'Revision failed'; el.querySelector('.rd-plan-bubble').classList.remove('busy'); el.querySelectorAll('button').forEach(x=>x.disabled=false); }
    };
    el.querySelector('[data-confirm]').onclick = () => {
      collect(); if (!P.steps.length) return;
      const text = 'Confirmed plan — execute it exactly in this order, step by step, and finish with a summary of what was done.\nGoal: ' + P.goal + (P.summary ? '\nSummary: ' + P.summary : '') + '\nSteps:\n' + P.steps.map((s, i) => (i+1) + '. ' + s.title + (s.detail ? ' — ' + s.detail : '')).join('\n');
      el.querySelectorAll('button,textarea,input').forEach(x => x.disabled = true);
      const note = el.querySelector('[data-note]'); note.hidden = false; note.textContent = 'Confirmed ✓ — sent in chat below.';
      const inp = chatInput(); const form = document.querySelector('#composer');
      if (inp && form){ inp.value = text; inp.dispatchEvent(new Event('input', { bubbles: true })); form.requestSubmit(); }
    };
  }
  async function runChatPlan(task){
    addChatMsg('user', '<div class="bubble" dir="auto">/plan ' + esc(task) + '</div>');
    const el = addChatMsg('assistant', '<div class="bubble rd-plan-bubble rd-plan-loading"><div class="rd-plan-head"><span class="rd-plan-ic spin">◌</span><span class="rd-plan-ht"><b>Planning…</b><small>Building a detailed step-by-step plan</small></span></div><div class="rd-plan-bar"><i></i></div></div>');
    if (!el) return;
    try {
      const text = await askPlan([{ role: 'system', content: PLAN_SYS }, { role: 'user', content: task }]);
      renderPlanMsg(el, parsePlan(text, task));
    } catch(err) { el.innerHTML = '<div class="bubble">' + esc(err.message || 'Plan failed') + '</div>'; }
  }
  document.addEventListener('submit', e => {
    const form = e.target;
    if (!form || form.id !== 'composer') return;
    const inp = chatInput(); const v = (inp && inp.value || '').trim();
    if (!/^\/plan\b/i.test(v)) return;
    e.preventDefault(); e.stopPropagation();
    const task = v.replace(/^\/plan\b/i, '').trim(); inp.value = '';
    if (!task){ addChatMsg('assistant', '<div class="bubble">Type /plan and what you want planned.</div>'); return; }
    runChatPlan(task);
  }, true);
})();
