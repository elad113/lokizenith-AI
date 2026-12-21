/* Lokizenith AI — Plugins (Settings library, @ picker, confirm-to-write). */
(function(){
'use strict';

const DARK_LOGOS = new Set(['github', 'notion', 'wikipedia', 'discord']);
let catalog = [];
let loaded = false;
let menuEl = null;
let menuIdx = 0;
let menuItems = [];
const attached = new Set();
const NEW_PLUGINS = new Set(['currency', 'crypto', 'dictionary', 'technews', 'recipes']);
const RUNNABLE = new Set(['github', 'gmail', 'calendar', 'drive', 'currency', 'crypto', 'dictionary', 'technews', 'recipes', 'weather', 'wikipedia']);
const EXAMPLES = {
  github: '@github repos · @github read owner/repo README.md · @github search TODO owner/repo',
  gmail: '@gmail summarize my unread emails',
  calendar: '@calendar what do I have tomorrow?',
  drive: '@drive find my latest budget sheet',
  currency: '@currency 250 USD to ILS and EUR',
  crypto: '@crypto bitcoin and ethereum price',
  dictionary: '@dictionary serendipity',
  technews: '@technews latest on AI chips',
  recipes: '@recipes chicken curry',
  weather: '@weather Tel Aviv',
  wikipedia: '@wikipedia Ada Lovelace',
};
function escH(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function t(s){ return (window.t ? window.t(s) : s); }
function A(){ return window.App; }
function authHeaders(){
  const h = { 'Content-Type': 'application/json' };
  const tok = localStorage.getItem('lz.authToken');
  if (tok) h['x-lz-token'] = tok;
  return h;
}
function signedIn(){
  try { return !!(localStorage.getItem('lz.authToken') || (window.LZAuth && LZAuth.user && LZAuth.user())); }
  catch(_){ return false; }
}
function toast(msg, kind){ if (A() && A().toast) A().toast(msg, kind); }

function ensureCss(){
  if (document.getElementById('lz-plugins-css')) return;
  const l = document.createElement('link');
  l.id = 'lz-plugins-css';
  l.rel = 'stylesheet';
  l.href = '/plugins.css';
  document.head.appendChild(l);
}

async function loadCatalog(force){
  if (loaded && !force) return catalog;
  try {
    const r = await fetch('/api/plugins/catalog', { headers: authHeaders() });
    const j = await r.json();
    catalog = Array.isArray(j.plugins) ? j.plugins : [];
    loaded = true;
  } catch(_){
    catalog = catalog || [];
  }
  return catalog;
}

function logoClass(id){ return DARK_LOGOS.has(id) ? 'dark' : ''; }

function statusPill(p){
  if (p.auth === 'none') return '<span class="lz-plug-pill on">Ready</span>';
  if (!p.configured) return '<span class="lz-plug-pill setup">Setup needed</span>';
  if (p.connected) return '<span class="lz-plug-pill on">Connected</span>';
  return '<span class="lz-plug-pill off">Not connected</span>';
}

function renderGrid(host){
  if (!host) return;
  host.innerHTML = `
    <h3>🔌 ${t('Plugins')}</h3>
    <p class="lz-plug-intro">${t('Connect real accounts so Lokizenith can act for you. In chat, type')} <kbd>@</kbd> ${t('to pick a connected plugin — then ask it to search mail, list repos, check the weather, and more. Sending email, creating issues, or posting messages always asks you to confirm first.')}</p>
    <div class="lz-plug-grid">
      ${catalog.map(p => `
        <article class="lz-plug-card" data-plugin="${p.id}" style="--plug-color:${p.color}">
          <div class="lz-plug-top">
            <div class="lz-plug-logo ${logoClass(p.id)}"><img src="${p.logo}" alt="${p.name}" class="${logoClass(p.id)}"></div>
            <div class="lz-plug-id"><b>${p.name}</b><small>${p.connected && p.accountLabel ? p.accountLabel : (p.auth === 'none' ? t('No account needed') : '@' + p.id)}</small></div>
            ${statusPill(p)}
          </div>
          <div class="lz-plug-desc">${p.description}</div>
          ${NEW_PLUGINS.has(p.id) ? '<span class="lz-plug-new">NEW</span>' : ''}
          ${Array.isArray(p.actions) && p.actions.length ? `<div class="lz-plug-acts">${p.actions.slice(0, 8).map(a => `<span class="${a.write ? 'w' : ''}" title="${escH(a.description)}">${escH(a.name.replace(/_/g, ' '))}</span>`).join('')}</div>` : ''}
          ${EXAMPLES[p.id] ? `<button type="button" class="lz-plug-try" data-try="${escH(EXAMPLES[p.id])}">💡 ${escH(EXAMPLES[p.id])}</button>` : ''}
          ${!p.configured && p.setupHint ? `<div class="lz-plug-setup">${escH(p.setupHint)}</div>` : ''}
          ${p.id === 'github' ? githubCardHtml(p) : ''}
          <div class="lz-plug-actions">
            ${p.auth === 'none' ? '' : (
              !p.configured
                ? `<button type="button" class="lz-plug-btn connect" disabled>${t('Setup needed')}</button>`
                : p.connected
                  ? `<button type="button" class="lz-plug-btn disconnect" data-act="disconnect">${t('Disconnect')}</button>`
                  : `<button type="button" class="lz-plug-btn connect" data-act="connect">${t('Connect')}</button>`
            )}
          </div>
        </article>
      `).join('')}
    </div>
  `;
  host.querySelectorAll('[data-act=connect]').forEach(btn => {
    btn.onclick = () => connectPlugin(btn.closest('[data-plugin]').dataset.plugin, btn);
  });
  host.querySelectorAll('[data-act=disconnect]').forEach(btn => {
    btn.onclick = () => disconnectPlugin(btn.closest('[data-plugin]').dataset.plugin, btn);
  });
  wireGithub(host);
  host.querySelectorAll('[data-try]').forEach(btn => {
    btn.onclick = () => {
      const ta = document.getElementById('prompt');
      try { if (A() && A().closeModal) A().closeModal(); } catch(_){}
      try { document.querySelectorAll('.modal.open,.modal-bg.open').forEach(m => m.classList.remove('open')); } catch(_){}
      if (ta){ ta.value = btn.dataset.try + ' '; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); }
    };
  });
}

/* ===== GitHub plugin: setup state + LokiCode repo read/edit/commit panel ===== */
function githubCardHtml(p){
  if (!p.configured){
    return `<div class="lz-gh-setup">
      <b>Not configured</b>
      <ol>
        <li>GitHub Settings, Developer settings, OAuth Apps, New OAuth App.</li>
        <li>Homepage URL: <code>https://lokizenith.com</code></li>
        <li>Authorization callback URL: <code>${escH(p.callbackUrl || 'https://lokizenith.com/api/plugins/github/oauth/callback')}</code></li>
        <li>Set <code>GITHUB_CLIENT_ID</code> and <code>GITHUB_CLIENT_SECRET</code> in the server environment, then restart.</li>
      </ol>
    </div>`;
  }
  if (!p.connected){
    return `<div class="lz-gh-note">Connect to list repositories, read and edit files, and commit from LokiCode. Scopes: ${escH((p.scopes || []).join(', '))}.</div>`;
  }
  return `<div class="lz-gh" data-gh>
    <div class="lz-gh-row">
      <button type="button" class="lz-gh-btn" data-gh-repos>Repositories</button>
      <span class="lz-gh-status" data-gh-status>${p.accountLabel ? 'Signed in as ' + escH(p.accountLabel) : ''}</span>
    </div>
    <div class="lz-gh-list" data-gh-list></div>
    <div class="lz-gh-editor" data-gh-editor hidden>
      <div class="lz-gh-repo" data-gh-repo></div>
      <div class="lz-gh-row">
        <input type="text" data-gh-path placeholder="File path, e.g. README.md" spellcheck="false">
        <button type="button" class="lz-gh-btn" data-gh-load>Read</button>
      </div>
      <textarea data-gh-content rows="10" spellcheck="false" placeholder="File content"></textarea>
      <div class="lz-gh-row">
        <input type="text" data-gh-msg placeholder="Commit message">
        <button type="button" class="lz-gh-btn pri" data-gh-commit>Commit</button>
      </div>
    </div>
  </div>`;
}
async function ghFetch(path, opts){
  const r = await fetch(path, { ...(opts || {}), headers: { ...authHeaders(), ...((opts && opts.headers) || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(j.error || ('GitHub request failed (' + r.status + ')'));
  return j;
}
const githubApi = {
  status: () => ghFetch('/api/plugins/github/status'),
  repos: () => ghFetch('/api/plugins/github/repos?per_page=100').then(j => j.repos || []),
  readFile: (owner, repo, path, ref) =>
    ghFetch(`/api/plugins/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents?path=${encodeURIComponent(path || '')}` + (ref ? `&ref=${encodeURIComponent(ref)}` : '')),
  commitFile: (owner, repo, body) =>
    ghFetch(`/api/plugins/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents`, { method: 'PUT', body: JSON.stringify(body || {}) }),
};
function wireGithub(host){
  const panel = host.querySelector('[data-gh]');
  if (!panel) return;
  const status = panel.querySelector('[data-gh-status]');
  const list = panel.querySelector('[data-gh-list]');
  const editor = panel.querySelector('[data-gh-editor]');
  const repoLabel = panel.querySelector('[data-gh-repo]');
  const pathIn = panel.querySelector('[data-gh-path]');
  const contentIn = panel.querySelector('[data-gh-content]');
  const msgIn = panel.querySelector('[data-gh-msg]');
  let owner = '', repo = '', sha = '';
  const say = (m) => { if (status) status.textContent = m; };
  panel.querySelector('[data-gh-repos]').onclick = async (ev) => {
    const btn = ev.currentTarget; btn.disabled = true; say('Loading repositories...');
    try {
      const repos = await githubApi.repos();
      say(repos.length + ' repositories');
      list.innerHTML = repos.map(r =>
        `<button type="button" class="lz-gh-repo-btn" data-full="${escH(r.fullName)}"><b>${escH(r.fullName)}</b><small>${r.private ? 'Private' : 'Public'}${r.defaultBranch ? ' · ' + escH(r.defaultBranch) : ''}</small></button>`
      ).join('') || '<div class="lz-gh-note">No repositories found.</div>';
      list.querySelectorAll('[data-full]').forEach(b => {
        b.onclick = () => {
          const parts = b.dataset.full.split('/');
          owner = parts[0]; repo = parts.slice(1).join('/'); sha = '';
          repoLabel.textContent = b.dataset.full;
          editor.hidden = false;
          if (!pathIn.value) pathIn.value = 'README.md';
          say('Selected ' + b.dataset.full);
        };
      });
    } catch(e){ say(e.message); }
    btn.disabled = false;
  };
  panel.querySelector('[data-gh-load]').onclick = async (ev) => {
    if (!owner) { say('Pick a repository first.'); return; }
    const btn = ev.currentTarget; btn.disabled = true; say('Reading...');
    try {
      const j = await githubApi.readFile(owner, repo, pathIn.value.trim());
      if (j.type === 'dir'){
        sha = '';
        list.innerHTML = (j.entries || []).map(x =>
          `<button type="button" class="lz-gh-repo-btn" data-path="${escH(x.path)}"><b>${escH(x.name)}</b><small>${escH(x.type)}</small></button>`
        ).join('') || '<div class="lz-gh-note">Empty directory.</div>';
        list.querySelectorAll('[data-path]').forEach(b => { b.onclick = () => { pathIn.value = b.dataset.path; }; });
        say('Directory: ' + (j.path || '/'));
      } else {
        sha = j.sha || '';
        contentIn.value = j.content || '';
        say('Loaded ' + j.path);
      }
    } catch(e){ say(e.message); }
    btn.disabled = false;
  };
  panel.querySelector('[data-gh-commit]').onclick = async (ev) => {
    if (!owner) { say('Pick a repository first.'); return; }
    const btn = ev.currentTarget; btn.disabled = true; say('Committing...');
    try {
      const j = await githubApi.commitFile(owner, repo, {
        path: pathIn.value.trim(),
        content: contentIn.value,
        message: msgIn.value.trim() || ('Update ' + pathIn.value.trim() + ' via Lokizenith'),
        sha: sha || undefined,
      });
      sha = j.sha || sha;
      say('Committed ' + (j.path || pathIn.value.trim()) + (j.commitSha ? ' · ' + j.commitSha.slice(0, 7) : ''));
      toast('Committed to ' + owner + '/' + repo);
    } catch(e){ say(e.message); }
    btn.disabled = false;
  };
}

async function refreshSettings(){
  await loadCatalog(true);
  const host = document.querySelector('#settingsBody [data-xsec="plugins"]');
  if (host) renderGrid(host);
}

function openPopup(url){
  const w = 560, h = 720;
  const left = Math.max(0, (screen.width - w) / 2);
  const top = Math.max(0, (screen.height - h) / 2);
  return window.open(url, 'lz-plugin-oauth', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
}

async function connectPlugin(id, btn){
  if (!signedIn()){
    toast(t('Sign in first to connect plugins.'), 'err');
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = t('Opening…'); }
  try {
    const origin = location.origin;
    const r = await fetch(`/api/plugins/connect/${encodeURIComponent(id)}?origin=${encodeURIComponent(origin)}`, { headers: authHeaders() });
    const j = await r.json();
    if (!r.ok || !j.url){
      toast(j.message || j.error || t('Could not start the connection.'), 'err');
      return;
    }
    const popup = openPopup(j.url);
    const onMsg = async (ev) => {
      const data = ev.data || {};
      if (data.type !== 'LZ_PLUGIN_AUTH_SUCCESS' && data.type !== 'LZ_PLUGIN_AUTH_ERROR') return;
      if (data.pluginId && data.pluginId !== id) return;
      window.removeEventListener('message', onMsg);
      try { if (popup && !popup.closed) popup.close(); } catch(_){}
      if (data.type === 'LZ_PLUGIN_AUTH_SUCCESS'){
        toast((data.name || id) + ' ' + t('connected') + (data.accountLabel ? ' · ' + data.accountLabel : ''));
        await refreshSettings();
      } else {
        toast(data.error || t('Could not connect the plugin.'), 'err');
      }
    };
    window.addEventListener('message', onMsg);
    const tick = setInterval(async () => {
      if (!popup || popup.closed){
        clearInterval(tick);
        window.removeEventListener('message', onMsg);
        await refreshSettings();
      }
    }, 600);
  } catch(e){
    toast(t('Could not start the connection.'), 'err');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = t('Connect'); }
  }
}

async function disconnectPlugin(id, btn){
  if (btn) btn.disabled = true;
  try {
    const r = await fetch(`/api/plugins/disconnect/${encodeURIComponent(id)}`, { method: 'POST', headers: authHeaders() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) toast(j.error || t('Could not disconnect.'), 'err');
    else toast(t('Disconnected'));
    await refreshSettings();
  } catch(_){
    toast(t('Could not disconnect.'), 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function ensureMenu(){
  if (menuEl && menuEl.isConnected) return menuEl;
  const wrap = document.querySelector('.composer-wrap');
  menuEl = document.createElement('div');
  menuEl.id = 'pluginMenu';
  menuEl.className = 'plugin-menu';
  menuEl.hidden = true;
  menuEl.setAttribute('role', 'listbox');
  menuEl.setAttribute('aria-label', 'Plugins');
  if (wrap){
    const slash = document.getElementById('slashMenu');
    if (slash) wrap.insertBefore(menuEl, slash);
    else wrap.prepend(menuEl);
  } else {
    document.body.appendChild(menuEl);
  }
  return menuEl;
}

function hideMenu(){
  const m = ensureMenu();
  m.hidden = true;
  menuItems = [];
}

function connectedOrReady(p){
  return p.auth === 'none' || (p.configured && p.connected);
}

function mentionContext(value, caret){
  const left = String(value || '').slice(0, caret);
  const m = left.match(/(^|[\s([{\u201c\u2018])@([A-Za-z0-9_-]*)$/);
  if (!m) return null;
  return { start: left.length - m[2].length - 1, query: m[2].toLowerCase() };
}

function showMenu(items){
  const m = ensureMenu();
  const slash = document.getElementById('slashMenu');
  if (slash) slash.hidden = true;
  menuItems = items;
  if (!items.length){
    m.hidden = true;
    return;
  }
  if (menuIdx >= items.length) menuIdx = 0;
  if (menuIdx < 0) menuIdx = items.length - 1;
  m.innerHTML = `<div class="plugin-menu-head">${t('Plugins — type @ to use a connected account')}</div>
    <div class="plugin-menu-list">
      ${items.map((p, i) => `
        <button type="button" class="plugin-opt${i === menuIdx ? ' active' : ''}" data-id="${p.id}">
          ${p.virtual ? `<span class="plugin-virt-ico">${p.icon || '🖥️'}</span>` : `<img src="${p.logo}" alt="" class="${logoClass(p.id)}">`}
          <span><b>${p.name}</b><small>${p.connected && p.accountLabel ? p.accountLabel : p.description}</small></span>
          <span class="tag ${connectedOrReady(p) ? '' : 'off'}">${p.virtual ? t(p.tag || 'Ready') : connectedOrReady(p) ? (p.auth === 'none' ? t('Ready') : t('Connected')) : (!p.configured ? t('Setup needed') : t('Connect'))}</span>
        </button>
      `).join('')}
    </div>`;
  m.hidden = false;
  m.querySelectorAll('.plugin-opt').forEach(btn => {
    btn.onmouseenter = () => { menuIdx = items.findIndex(p => p.id === btn.dataset.id); };
    btn.onclick = () => pickPlugin(btn.dataset.id);
  });
}

function pickPlugin(id){
  const extra = (menuItems || []).find(x => x.id === id && x.virtual);
  if (extra && typeof extra.onPick === 'function'){
    const ta0 = document.getElementById('prompt');
    hideMenu();
    const ctx0 = ta0 ? mentionContext(ta0.value, ta0.selectionStart || ta0.value.length) : null;
    const insert = extra.onPick();
    if (ta0 && ctx0){
      const caret0 = ta0.selectionStart || ta0.value.length;
      ta0.value = ta0.value.slice(0, ctx0.start) + (insert ? '@' + id + ' ' : '') + ta0.value.slice(caret0);
      ta0.focus();
      const pos0 = insert ? ctx0.start + id.length + 2 : ctx0.start;
      try { ta0.setSelectionRange(pos0, pos0); } catch(_){}
      if (A() && A().grow) A().grow(ta0);
    }
    return;
  }
  const p = catalog.find(x => x.id === id);
  const ta = pickerTarget || document.getElementById('prompt');
  if (!ta) return;
  if (p && !connectedOrReady(p)){
    hideMenu();
    if (!p.configured){
      toast(p.setupHint || (p.name + ' — ' + t('Setup needed. An OAuth app still has to be added on the server.')), 'err');
      return;
    }
    if (A() && A().renderSettings && A().openModal){
      A().openModal('settings');
      // Plugins is an extra tab; open Settings and let the user click Plugins.
      toast(t('Connect') + ' ' + p.name + ' ' + t('in Settings → Plugins first.'));
    }
    connectPlugin(p.id);
    return;
  }
  const caret = ta.selectionStart || ta.value.length;
  const ctx = mentionContext(ta.value, caret);
  if (ctx){
    ta.value = ta.value.slice(0, ctx.start) + '@' + id + ' ' + ta.value.slice(caret);
  } else {
    ta.value = (ta.value ? ta.value + ' ' : '') + '@' + id + ' ';
  }
  attached.add(id);
  hideMenu();
  pickerTarget = null;
  ta.focus();
  const pos = ta.value.length;
  try { ta.setSelectionRange(pos, pos); } catch(_){}
  if (A() && A().grow) A().grow(ta);
}

function onComposerUpdate(){
  pickerTarget = null;
  if (menuEl && menuEl.parentElement === document.body){ const w = document.querySelector('.composer-wrap'); if (w) w.prepend(menuEl); }
  if (menuEl) { menuEl.style.position = ''; menuEl.style.left = ''; menuEl.style.bottom = ''; menuEl.style.top = ''; menuEl.style.zIndex = ''; menuEl.style.right = ''; menuEl.style.margin = ''; menuEl.style.width = ''; }
  const ta = document.getElementById('prompt');
  if (!ta) return false;
  const ctx = mentionContext(ta.value, ta.selectionStart || ta.value.length);
  if (!ctx){
    if (menuEl && !menuEl.hidden) hideMenu();
    return false;
  }
  const q = ctx.query;
  const extras = (window.LZPluginExtras && typeof window.LZPluginExtras.items === 'function') ? (window.LZPluginExtras.items() || []) : [];
  const items = extras.concat(catalog).filter(p => !q || p.id.includes(q) || p.name.toLowerCase().includes(q) || (p.alias || '').includes(q));
  // Built-in desktop abilities first, then connected plugins
  items.sort((a, b) => (Number(!!b.virtual) - Number(!!a.virtual)) || (Number(connectedOrReady(b)) - Number(connectedOrReady(a))));
  menuIdx = 0;
  showMenu(items);
  return true;
}

function onKeyDown(e){
  if (!menuEl || menuEl.hidden) return;
  if (e.key === 'ArrowDown'){
    e.preventDefault(); e.stopPropagation();
    menuIdx = (menuIdx + 1) % Math.max(1, menuItems.length);
    showMenu(menuItems);
  } else if (e.key === 'ArrowUp'){
    e.preventDefault(); e.stopPropagation();
    menuIdx = (menuIdx - 1 + menuItems.length) % Math.max(1, menuItems.length);
    showMenu(menuItems);
  } else if (e.key === 'Enter' || e.key === 'Tab'){
    if (menuItems[menuIdx]){
      e.preventDefault(); e.stopPropagation();
      pickPlugin(menuItems[menuIdx].id);
    }
  } else if (e.key === 'Escape'){
    e.preventDefault(); e.stopPropagation();
    hideMenu();
  }
}

function attachedForRequest(){
  const ta = document.getElementById('prompt');
  const text = (ta && ta.value) || '';
  const ids = new Set(attached);
  const re = /(^|[\s([{\u201c\u2018])@([A-Za-z][A-Za-z0-9_-]{1,32})/g;
  let m;
  while ((m = re.exec(text))) ids.add(m[2].toLowerCase());
  return [...ids];
}

async function confirmAction(ticket, card){
  const okBtn = card.querySelector('.lpc-ok');
  const noBtn = card.querySelector('.lpc-no');
  if (okBtn) okBtn.disabled = true;
  try {
    const r = await fetch('/api/plugins/execute', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ ticket }) });
    const j = await r.json();
    card.classList.add('done');
    if (j.ok){
      const pre = card.querySelector('pre');
      if (pre) pre.textContent = j.summary || t('Done.');
      if (okBtn) okBtn.textContent = t('Done');
      if (noBtn) noBtn.remove();
      toast(j.summary || t('Done'));
    } else {
      if (okBtn) { okBtn.disabled = false; okBtn.textContent = t('Try again'); }
      toast(j.error || t('The action failed.'), 'err');
    }
  } catch(_){
    if (okBtn) okBtn.disabled = false;
    toast(t('The action failed.'), 'err');
  }
}

function hydrateActionBlocks(root){
  if (!root) return;
  const blocks = root.querySelectorAll('pre, code');
  blocks.forEach(node => {
    const text = node.textContent || '';
    const fence = node.parentElement && node.parentElement.tagName === 'PRE' ? node.parentElement : (node.tagName === 'PRE' ? node : null);
    const host = fence || (text.trim().startsWith('{') && text.includes('loki-plugin-action') ? node : null);
    const raw = (fence ? fence.textContent : text) || '';
    if (!/"plugin"\s*:/.test(raw) || !/"ticket"\s*:/.test(raw)) return;
    let data;
    try {
      const json = raw.replace(/^```loki-plugin-action\s*/,'').replace(/```$/,'').trim();
      data = JSON.parse(json);
    } catch(_){ return; }
    if (!data || !data.ticket) return;
    const card = document.createElement('div');
    card.className = 'loki-plugin-card';
    const plug = catalog.find(p => p.id === data.plugin);
    card.innerHTML = `
      <div class="lpc-top">${plug ? `<img src="${plug.logo}" alt="">` : ''}<h4>${t('Confirm')} ${plug ? plug.name : data.plugin} · ${data.action}</h4></div>
      <pre></pre>
      <div class="lpc-btns">
        <button type="button" class="lpc-ok">${t('Confirm and run')}</button>
        <button type="button" class="lpc-no">${t('Cancel')}</button>
      </div>`;
    card.querySelector('pre').textContent = data.preview || data.summary || '';
    card.querySelector('.lpc-ok').onclick = () => confirmAction(data.ticket, card);
    card.querySelector('.lpc-no').onclick = () => { card.classList.add('done'); card.querySelector('.lpc-btns').innerHTML = '<em>' + t('Cancelled') + '</em>'; };
    const replace = fence || node;
    replace.replaceWith(card);
  });
}

function hookEnhance(){
  const app = A();
  if (!app || !app.enhance || app.enhance.__lzPlugins) return;
  const orig = app.enhance.bind(app);
  function wrapped(root, sources, light){
    const out = orig(root, sources, light);
    try { hydrateActionBlocks(root); } catch(_){}
    return out;
  }
  wrapped.__lzPlugins = true;
  app.enhance = wrapped;
}

function hookComposer(){
  const ta = document.getElementById('prompt');
  if (!ta || ta.__lzPlugins) return;
  ta.__lzPlugins = true;
  ta.addEventListener('input', () => { onComposerUpdate(); });
  ta.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('click', (e) => {
    if (menuEl && !menuEl.hidden && !e.target.closest('#pluginMenu,#prompt')) hideMenu();
  });
  if (ta.placeholder && !/@ for plugins/i.test(ta.placeholder)){
    ta.placeholder = ta.placeholder.replace('… (type / for tools)', '… (type / for tools or @ for plugins)');
  }
  const hint = document.querySelector('.composer-hint');
  if (hint && !hint.dataset.plugHint){
    hint.dataset.plugHint = '1';
    hint.innerHTML = hint.innerHTML.replace('Type <kbd>/</kbd> as the first character to launch any Lab tool', 'Type <kbd>/</kbd> for tools or <kbd>@</kbd> for plugins');
  }
}

function hookSlash(){
  // If app.js exposes no hook, composer listeners already handle @.
}

function registerSettingsSection(){
  const app = A();
  if (!app || !app.registerSettings || app.__lzPluginsRegistered) return;
  app.__lzPluginsRegistered = true;
  app.registerSettings({
    id: 'plugins',
    title: 'Plugins',
    icon: '🔌',
    sub: 'Connect Gmail, GitHub and more',
    async render(sec){
      ensureCss();
      sec.innerHTML = `<h3>🔌 ${t('Plugins')}</h3><p class="lz-plug-intro">${t('Loading plugins…')}</p>`;
      await loadCatalog(true);
      renderGrid(sec);
    }
  });
}

/* ===== BUI-50: run plugins from chat (@gmail …) with rich result cards and confirm-before-send ===== */
const MENTION_RX = /(^|[\s([{\u201c\u2018])@(github|gmail|calendar|drive|currency|crypto|dictionary|technews|recipes|weather|wikipedia)\b/i;
function heText(s){ return /[\u0590-\u05FF]/.test(String(s || '')); }
function T2(he, a, b){ return he ? a : b; }
function fmtWhen(iso, allDay){
  if (!iso) return '';
  try { const d = new Date(iso); return allDay ? d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch(_){ return String(iso); }
}
function fromName(f){ const m = String(f || '').match(/^\s*"?([^"<]+?)"?\s*</); return (m ? m[1] : String(f || '')).trim(); }
function historyFor(conv){
  try {
    const msgs = (conv && conv.messages) || [];
    const out = [];
    for (let i = msgs.length - 1; i >= 0 && out.length < 3; i--){
      const m = msgs[i];
      (m.cards || []).forEach(c => { if (c && c.type === 'plugin' && c.data && c.data.ctx) out.push(c.data.ctx); });
    }
    return out.reverse().join('\n---\n').slice(-5000);
  } catch(_){ return ''; }
}
function ctxOf(r){
  const items = (r.items || []).slice(0, 12).map((x, i) => {
    if (r.kind === 'emails') return `${i + 1}. [id ${x.id}] ${fromName(x.from)} · ${x.subject} · ${x.date}`;
    if (r.kind === 'events') return `${i + 1}. [id ${x.id}] ${x.summary} · ${x.start}`;
    if (r.kind === 'files') return `${i + 1}. [id ${x.id}] ${x.name}`;
    if (r.kind === 'repos') return `${i + 1}. ${x.fullName}${x.private ? ' (private)' : ''} · ${x.defaultBranch || ''}`;
    if (r.kind === 'ghsearch') return `${i + 1}. ${x.repo}/${x.path}`;
    if (r.kind === 'issues') return `${i + 1}. #${x.number} ${x.title}`;
    if (r.kind === 'ghdir' || r.kind === 'repo') return `${i + 1}. ${x.path}${x.type === 'dir' ? '/' : ''}`;
    return `${i + 1}. ${x.title || x.name || x.code || x.id || ''}`;
  });
  if (r.item && r.item.id && r.kind === 'email') items.unshift(`[id ${r.item.id}] ${fromName(r.item.from)} · ${r.item.subject}`);
  if (r.item && r.item.id && r.kind === 'file') items.unshift(`[id ${r.item.id}] ${r.item.name}`);
  if (r.kind === 'ghfile' && r.item) items.unshift(`${r.item.owner}/${r.item.repo}/${r.item.path}:\n${String(r.item.content || '').slice(0, 4000)}`);
  if (r.kind === 'repo' && r.item) items.unshift(`${r.item.fullName} · ${r.item.description || ''}`);
  return `@${r.plugin} ${r.action}:\n` + items.join('\n');
}
async function runFromChat(text, ctx){
  const m = String(text || '').match(MENTION_RX);
  const plugin = m ? m[2].toLowerCase() : (attachedForRequest().find(id => RUNNABLE.has(id)) || '');
  const body = String(text || '').replace(new RegExp('(^|\\s)@' + plugin + '\\b', 'ig'), ' ').trim() || String(text || '');
  const he = heText(text);
  if (ctx && ctx.work) ctx.work.log(T2(he, 'מפעיל את @' + plugin + '…', 'Running @' + plugin + '…'));
  attached.clear();
  if (plugin === 'weather' || plugin === 'wikipedia'){
    const r = await fetch('/api/plugins/execute', { method: 'POST', headers: authHeaders(), signal: ctx && ctx.signal, body: JSON.stringify({ plugin, query: body }) });
    const j = await r.json().catch(() => ({}));
    return { content: j.ok ? (plugin === 'weather' ? '🌤️ ' : '📚 ') + j.summary : '⚠️ ' + (j.error || T2(he, 'הפלאגין לא זמין כרגע.', 'The plugin is not available right now.')) };
  }
  let tz = 'UTC'; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch(_){}
  const r = await fetch('/api/plugins/run', { method: 'POST', headers: authHeaders(), signal: ctx && ctx.signal, body: JSON.stringify({ plugin, text: body, tz, history: historyFor(ctx && ctx.conv) }) });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  const data = { ...j, he, q: body };
  if (j.ok && !j.confirm) data.ctx = ctxOf(j);
  const summary = j.confirm ? `Waiting for the user to confirm ${plugin}.${j.action}` : j.ok ? (data.ctx || '').slice(0, 1500) : `@${plugin} error: ${j.error || ''}`;
  return { content: j.ok && j.answer ? j.answer : '', cards: [{ type: 'plugin', data, summary }] };
}
function pluginMeta(id){ return catalog.find(p => p.id === id) || { id, name: id, logo: '/plugin-logos/' + id + '.svg', color: '#00ff9c' }; }
function PluginCard(data, m, cardObj){
  const he = !!data.he;
  const p = pluginMeta(data.plugin);
  const root = document.createElement('div');
  root.className = 'lzpr'; root.style.setProperty('--pc', p.color || '#00ff9c'); root.dir = he ? 'rtl' : 'ltr';
  const head = `<div class="lzpr-h"><img src="${escH(p.logo)}" alt="" class="${logoClass(p.id)}"><b>${escH(p.name)}</b><span>${escH(String(data.action || '').replace(/_/g, ' '))}</span></div>`;
  const save = () => { try { if (cardObj) cardObj.data = data; A().persistMsg(m); } catch(_){} };
  if (!data.ok && (data.code === 'NOT_CONNECTED' || data.code === 'AUTH_REQUIRED')){
    root.innerHTML = head + `<div class="lzpr-empty">🔌 ${escH(data.code === 'AUTH_REQUIRED' ? T2(he, 'התחברו לחשבון כדי להשתמש בפלאגין.', 'Sign in to use this plugin.') : T2(he, 'צריך לחבר את ' + p.name + ' קודם.', 'Connect ' + p.name + ' first.'))}</div>` + (data.code === 'NOT_CONNECTED' ? `<button type="button" class="lzpr-btn pri" data-conn>${escH(T2(he, 'חבר עכשיו', 'Connect now'))}</button>` : '');
    const b = root.querySelector('[data-conn]'); if (b) b.onclick = () => connectPlugin(p.id, b);
    return root;
  }
  if (!data.ok){ root.innerHTML = head + `<div class="lzpr-err">⚠️ ${escH(data.error || 'Error')}</div>`; return root; }
  if (data.confirm){
    const c = data.confirm;
    const done = data.done;
    root.innerHTML = head + `<div class="lzpr-cf ${c.danger ? 'danger' : ''}"><div class="lzpr-cft">${c.danger ? '⚠️' : '✉️'} ${escH(c.title)}</div>
      ${c.fields.map(f => `<label class="lzpr-f"><span>${escH(f.label)}</span>${f.editable && !done
        ? (f.multiline ? `<textarea data-k="${escH(f.k)}" rows="${Math.min(12, Math.max(4, String(f.v).split('\n').length + 1))}" dir="auto">${escH(f.v)}</textarea>` : `<input data-k="${escH(f.k)}" value="${escH(f.v)}" dir="auto">`)
        : `<div class="ro" dir="auto">${escH(f.v) || '—'}</div>`}</label>`).join('')}
      <div class="lzpr-btns">${done ? `<div class="lzpr-ok">${escH(done)}</div>` : `<button type="button" class="lzpr-btn pri ${c.danger ? 'dan' : ''}" data-ok>${escH(c.danger ? T2(he, 'אשר', 'Confirm') : T2(he, 'אשר ושלח', 'Confirm & run'))}</button><button type="button" class="lzpr-btn" data-no>${escH(T2(he, 'ביטול', 'Cancel'))}</button>`}</div></div>`;
    const ok = root.querySelector('[data-ok]');
    if (ok) ok.onclick = async () => {
      const edits = {}; root.querySelectorAll('[data-k]').forEach(i => { edits[i.dataset.k] = i.value; c.fields.forEach(f => { if (f.k === i.dataset.k) f.v = i.value; }); });
      ok.disabled = true; ok.textContent = T2(he, 'מבצע…', 'Working…');
      try {
        const r = await fetch('/api/plugins/execute', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ ticket: c.ticket, edits }) });
        const j = await r.json().catch(() => ({}));
        if (j.ok){ data.done = '✓ ' + (j.summary || 'Done'); if (j.items) { data.after = { kind: j.kind, items: j.items }; } if (j.item && j.item.link) data.doneLink = j.item.link; toast(j.summary || 'Done'); save(); root.replaceWith(PluginCard(data, m, cardObj)); }
        else { ok.disabled = false; ok.textContent = T2(he, 'נסה שוב', 'Try again'); toast(j.error || 'Failed', 'err'); }
      } catch(_){ ok.disabled = false; toast('Failed', 'err'); }
    };
    const no = root.querySelector('[data-no]');
    if (no) no.onclick = () => { data.done = T2(he, 'בוטל', 'Cancelled'); save(); root.replaceWith(PluginCard(data, m, cardObj)); };
    if (done && data.doneLink) root.querySelector('.lzpr-ok').insertAdjacentHTML('beforeend', ` · <a href="${escH(data.doneLink)}" target="_blank" rel="noopener">${escH(T2(he, 'פתח', 'Open'))} ↗</a>`);
    if (data.after) root.insertAdjacentHTML('beforeend', listHtml(data.after.kind, data.after.items, he));
    return root;
  }
  root.innerHTML = head + bodyHtml(data, he);
  root.querySelectorAll('[data-more]').forEach(b => b.onclick = () => { root.querySelectorAll('.lzpr-hide').forEach(x => x.classList.remove('lzpr-hide')); b.remove(); });
  root.querySelectorAll('[data-ask]').forEach(b => b.onclick = () => { try { A().sendText(b.dataset.ask); } catch(_){} });
  root.querySelectorAll('audio').forEach(a => a.volume = .9);
  return root;
}
function listHtml(kind, items, he){
  items = items || [];
  if (!items.length) return `<div class="lzpr-empty">${escH(T2(he, 'לא נמצאו תוצאות.', 'Nothing found.'))}</div>`;
  const more = (i) => i >= 5 ? ' lzpr-hide' : '';
  const moreBtn = items.length > 5 ? `<button type="button" class="lzpr-more" data-more>${escH(T2(he, 'הצג עוד', 'Show more'))} (${items.length - 5})</button>` : '';
  if (kind === 'emails') return `<div class="lzpr-list">${items.map((x, i) => `<div class="lzpr-row mail ${x.unread ? 'unread' : ''}${more(i)}"><div class="av" style="--h:${(fromName(x.from).charCodeAt(0) || 65) * 37 % 360}">${escH((fromName(x.from)[0] || '?').toUpperCase())}</div><div class="mn"><div class="t1"><b dir="auto">${escH(fromName(x.from))}</b><small>${escH(fmtWhen(x.date))}</small></div><div class="t2" dir="auto">${x.starred ? '⭐ ' : ''}${escH(x.subject)}</div><div class="t3" dir="auto">${escH(x.snippet)}</div></div><div class="ac"><a href="${escH(x.link)}" target="_blank" rel="noopener" title="Gmail">↗</a><button type="button" data-ask="@gmail ${escH(T2(he, 'קרא את המייל', 'read the email'))} [id ${escH(x.id)}]" title="${escH(T2(he, 'קרא', 'Read'))}">📖</button></div></div>`).join('')}</div>${moreBtn}`;
  if (kind === 'events') return `<div class="lzpr-list">${items.map((x, i) => { const d = new Date(x.start); return `<div class="lzpr-row ev${more(i)}"><div class="cal"><small>${escH(isNaN(d) ? '' : d.toLocaleDateString(undefined, { month: 'short' }))}</small><b>${escH(isNaN(d) ? '?' : d.getDate())}</b></div><div class="mn"><div class="t2" dir="auto">${escH(x.summary)}</div><div class="t3">🕒 ${escH(x.allDay ? T2(he, 'כל היום', 'All day') : fmtWhen(x.start) + ' – ' + (x.end ? new Date(x.end).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : ''))}${x.location ? ' · 📍 ' + escH(x.location) : ''}</div>${x.meet ? `<div class="t3"><a href="${escH(x.meet)}" target="_blank" rel="noopener">🎥 Google Meet</a></div>` : ''}</div><div class="ac">${x.link ? `<a href="${escH(x.link)}" target="_blank" rel="noopener">↗</a>` : ''}</div></div>`; }).join('')}</div>${moreBtn}`;
  if (kind === 'files') return `<div class="lzpr-list">${items.map((x, i) => `<div class="lzpr-row file${more(i)}">${x.icon ? `<img class="fi" src="${escH(x.icon)}" alt="">` : '<span class="fi">📄</span>'}<div class="mn"><div class="t2" dir="auto">${escH(x.name)}</div><div class="t3">${escH(fmtWhen(x.modified))}${x.owner ? ' · ' + escH(x.owner) : ''}</div></div><div class="ac"><a href="${escH(x.link)}" target="_blank" rel="noopener">↗</a><button type="button" data-ask="@drive ${escH(T2(he, 'סכם את הקובץ', 'summarize the file'))} [id ${escH(x.id)}]">📖</button></div></div>`).join('')}</div>${moreBtn}`;
  if (kind === 'repos') return `<div class="lzpr-list">${items.map((x, i) => `<div class="lzpr-row file${more(i)}"><span class="fi">📦</span><div class="mn"><div class="t2" dir="ltr">${escH(x.fullName)}${x.private ? ' 🔒' : ''}</div><div class="t3" dir="auto">${escH([x.language, x.defaultBranch, x.description].filter(Boolean).join(' · '))}</div></div><div class="ac"><a href="${escH(x.htmlUrl)}" target="_blank" rel="noopener" title="GitHub">↗</a><button type="button" data-ask="@github ${escH(x.fullName)}" title="${escH(T2(he, 'פתח מאגר', 'Open repo'))}">📂</button></div></div>`).join('')}</div>${moreBtn}`;
  if (kind === 'ghsearch') return `<div class="lzpr-list">${items.map((x, i) => `<a class="lzpr-row file${more(i)}" href="${escH(x.htmlUrl)}" target="_blank" rel="noopener"><span class="fi">🔎</span><div class="mn"><div class="t2" dir="ltr">${escH(x.path)}</div><div class="t3" dir="ltr">${escH(x.repo)}</div></div></a>`).join('')}</div>${moreBtn}`;
  if (kind === 'issues') return `<div class="lzpr-list">${items.map((x, i) => `<a class="lzpr-row file${more(i)}" href="${escH(x.htmlUrl)}" target="_blank" rel="noopener"><span class="fi">#${escH(x.number)}</span><div class="mn"><div class="t2" dir="auto">${escH(x.title)}</div><div class="t3">${escH(x.user || '')} · 💬 ${escH(x.comments || 0)}</div></div></a>`).join('')}</div>${moreBtn}`;
  if (kind === 'ghdir' || kind === 'repo') return `<div class="lzpr-list">${items.map((x, i) => `<div class="lzpr-row file${more(i)}"><span class="fi">${x.type === 'dir' ? '📁' : '📄'}</span><div class="mn"><div class="t2" dir="ltr">${escH(x.path)}${x.type === 'dir' ? '/' : ''}</div></div></div>`).join('')}</div>${moreBtn}`;
  if (kind === 'news') return `<div class="lzpr-list">${items.map((x, i) => `<a class="lzpr-row news${more(i)}" href="${escH(x.url)}" target="_blank" rel="noopener"><div class="pts">▲<b>${escH(x.points || 0)}</b></div><div class="mn"><div class="t2">${escH(x.title)}</div><div class="t3">${escH((() => { try { return new URL(x.url).hostname.replace(/^www\./, ''); } catch(_){ return ''; } })())} · 💬 ${escH(x.comments || 0)} · ${escH(fmtWhen(x.at))}</div></div></a>`).join('')}</div>${moreBtn}`;
  return '';
}
function bodyHtml(d, he){
  const k = d.kind;
  if (k === 'emails' || k === 'events' || k === 'files' || k === 'news' || k === 'repos' || k === 'ghsearch' || k === 'issues' || k === 'ghdir' || k === 'repo') return listHtml(k, d.items, he);
  if (k === 'ghfile' && d.item) return `<div class="lzpr-mail"><div class="t2" dir="ltr">${escH(d.item.owner)}/${escH(d.item.repo)}/${escH(d.item.path)}</div><details open><summary>${escH(T2(he, 'תוכן הקובץ', 'File content'))}</summary><pre dir="ltr">${escH(String(d.item.content || '').slice(0, 20000))}</pre></details><div class="lzpr-chips">${d.item.htmlUrl ? `<a href="${escH(d.item.htmlUrl)}" target="_blank" rel="noopener">↗ GitHub</a>` : ''}<button type="button" data-ask="@github search TODO ${escH(d.item.owner)}/${escH(d.item.repo)}">🔎 ${escH(T2(he, 'חפש בקוד', 'Search code'))}</button></div></div>`;
  if (k === 'email' && d.item) return `<div class="lzpr-mail"><div class="t1"><b dir="auto">${escH(fromName(d.item.from))}</b><small>${escH(fmtWhen(d.item.date))}</small></div><div class="t2" dir="auto">${escH(d.item.subject)}</div><details><summary>${escH(T2(he, 'הצג את כל המייל', 'Show full email'))}</summary><pre dir="auto">${escH(d.item.body)}</pre></details><div class="lzpr-chips"><button type="button" data-ask="@gmail ${escH(T2(he, 'תענה למייל הזה', 'reply to this email'))} [id ${escH(d.item.id)}]: ">↩️ ${escH(T2(he, 'השב', 'Reply'))}</button><button type="button" data-ask="@gmail ${escH(T2(he, 'העבר את המייל הזה ל', 'forward this email to'))} [id ${escH(d.item.id)}] ">➡️ ${escH(T2(he, 'העבר', 'Forward'))}</button><button type="button" data-ask="@gmail archive [id ${escH(d.item.id)}]">🗄 ${escH(T2(he, 'ארכיון', 'Archive'))}</button><a href="${escH(d.item.link)}" target="_blank" rel="noopener">↗ Gmail</a></div></div>`;
  if (k === 'file' && d.item) return `<div class="lzpr-mail"><div class="t2">${escH(d.item.name)}</div><details><summary>${escH(T2(he, 'הצג תוכן', 'Show content'))}</summary><pre dir="auto">${escH(d.item.text)}</pre></details><div class="lzpr-chips"><a href="${escH(d.item.link)}" target="_blank" rel="noopener">↗ Drive</a></div></div>`;
  if (k === 'labels') return `<div class="lzpr-chips">${(d.items || []).map(l => `<span class="lab">🏷 ${escH(l.name)}</span>`).join('')}</div>`;
  if (k === 'slots') return `<div class="lzpr-sub">${escH(d.item && d.item.date)}</div><div class="lzpr-chips">${(d.items || []).length ? d.items.map(s => `<button type="button" class="slot" data-ask="@calendar ${escH(T2(he, 'קבע פגישה ב', 'book a meeting on'))} ${escH(d.item.date)} ${escH(s.start)}">🟢 ${escH(s.start)}–${escH(s.end)}</button>`).join('') : escH(T2(he, 'אין זמן פנוי.', 'No free time.'))}</div>`;
  if (k === 'done') return d.item && d.item.link ? `<div class="lzpr-ok">✓ <a href="${escH(d.item.link)}" target="_blank" rel="noopener">${escH(T2(he, 'פתח', 'Open'))} ↗</a></div>` : `<div class="lzpr-ok">✓</div>`;
  if (k === 'currency') return `<div class="lzpr-fx"><div class="from"><b>${escH(Number(d.item.amount).toLocaleString())}</b> ${escH(d.item.from)}</div>${(d.items || []).map(r => `<div class="to"><b>${escH(Number(r.value).toLocaleString(undefined, { maximumFractionDigits: 2 }))}</b> ${escH(r.code)}<small>1 ${escH(d.item.from)} = ${escH(Number(r.rate).toFixed(4))} ${escH(r.code)}</small></div>`).join('')}<div class="lzpr-sub">${escH(T2(he, 'שער מ-', 'Rate from '))}${escH(d.item.date)} · ECB</div></div>`;
  if (k === 'crypto') return `<div class="lzpr-grid">${(d.items || []).map(c => { const vs = d.item.vs || ['usd']; const ch = c.prices[vs[0] + '_24h_change']; return `<div class="coin"><b>${escH(c.id.replace(/-/g, ' '))}</b>${vs.map(v => c.prices[v] != null ? `<div class="px">${escH(Number(c.prices[v]).toLocaleString(undefined, { maximumFractionDigits: c.prices[v] < 1 ? 6 : 2 }))} <small>${escH(v.toUpperCase())}</small></div>` : '').join('')}${ch != null ? `<div class="ch ${ch >= 0 ? 'up' : 'dn'}">${ch >= 0 ? '▲' : '▼'} ${escH(Math.abs(ch).toFixed(2))}% 24h</div>` : ''}</div>`; }).join('') || escH(T2(he, 'לא נמצא מטבע.', 'Coin not found.'))}</div>`;
  if (k === 'dictionary') return d.item && d.item.notFound ? `<div class="lzpr-empty">${escH(T2(he, 'המילה לא נמצאה.', 'Word not found.'))}</div>` : `<div class="lzpr-dict" dir="ltr"><div class="w"><b>${escH(d.item.word)}</b> <span>${escH(d.item.phonetic)}</span>${d.item.audio ? `<audio controls preload="none" src="${escH(d.item.audio)}"></audio>` : ''}</div>${(d.items || []).map(x => `<div class="pos"><i>${escH(x.pos)}</i><ol>${x.defs.map(df => `<li>${escH(df.d)}${df.ex ? `<em>“${escH(df.ex)}”</em>` : ''}</li>`).join('')}</ol>${x.synonyms.length ? `<div class="syn">≈ ${x.synonyms.map(escH).join(', ')}</div>` : ''}</div>`).join('')}</div>`;
  if (k === 'recipes') return `<div class="lzpr-recipes">${(d.items || []).map((r, i) => `<details class="rc${i >= 4 ? ' lzpr-hide' : ''}"><summary><img src="${escH(r.img)}/preview" alt="" loading="lazy" onerror="this.src='${escH(r.img)}'"><div><b>${escH(r.name)}</b><small>${escH([r.area, r.category].filter(Boolean).join(' · '))}</small></div></summary><div class="in"><h5>${escH(T2(he, 'מצרכים', 'Ingredients'))}</h5><ul>${r.ingredients.map(x => `<li>${escH(x)}</li>`).join('')}</ul><h5>${escH(T2(he, 'הוראות', 'Steps'))}</h5><ol>${r.steps.map(x => `<li>${escH(x)}</li>`).join('')}</ol>${r.video ? `<a href="${escH(r.video)}" target="_blank" rel="noopener">▶ Video</a>` : ''}</div></details>`).join('') || escH(T2(he, 'לא נמצאו מתכונים.', 'No recipes found.'))}</div>`;
  return '';
}
function registerChatTool(){
  const app = A();
  if (!app || !app.registerTool || !app.registerCard){ setTimeout(registerChatTool, 60); return; }
  if (app.__lzPluginTool) return;
  app.__lzPluginTool = true;
  app.registerCard('plugin', PluginCard);
  app.registerTool({ id: 'plugin', icon: '🔌', label: 'Plugins', test: (tx, o) => !(o && o.hasImages) && (MENTION_RX.test(tx || '') || attached.size > 0 && attachedForRequest().some(id => RUNNABLE.has(id))), run: runFromChat });
}

function boot(){
  ensureCss();
  registerSettingsSection();
  registerChatTool();
  hookEnhance();
  hookComposer();
  hookSlash();
  loadCatalog(false);
  if (!A() || !A().registerSettings){
    setTimeout(boot, 40);
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

/* ===== plugins inside LokiCode: @ picker on any textarea + run helper ===== */
let pickerTarget = null;
function openPickerFor(ta){
  if (!ta) return;
  pickerTarget = ta;
  loadCatalog(false).then(() => {
    const ctx = mentionContext(ta.value, ta.selectionStart || ta.value.length);
    const q = ctx ? ctx.query : '';
    const items = catalog.filter(p => RUNNABLE.has(p.id) && (!q || p.id.includes(q) || p.name.toLowerCase().includes(q)));
    items.sort((a, b) => Number(connectedOrReady(b)) - Number(connectedOrReady(a)));
    menuIdx = 0;
    showMenu(items);
    const m = ensureMenu();
    document.body.appendChild(m); // chat composer-wrap is visibility:hidden in LokiCode
    const r = ta.getBoundingClientRect();
    m.style.position = 'fixed'; m.style.left = Math.max(8, r.left) + 'px'; m.style.right = 'auto'; m.style.margin = '0'; m.style.width = Math.min(540, window.innerWidth - 16) + 'px';
    m.style.bottom = Math.max(8, window.innerHeight - r.top + 6) + 'px'; m.style.top = 'auto'; m.style.zIndex = '9999';
  });
}
function pickerKeyDown(e){ if (menuEl && !menuEl.hidden && pickerTarget) { onKeyDown(e); return e.defaultPrevented; } return false; }
async function runForCode(plugin, text){
  plugin = String(plugin || '').toLowerCase();
  const body = String(text || '').replace(new RegExp('(^|\\s)@' + plugin + '\\b', 'ig'), ' ').trim() || String(text || '');
  if (plugin === 'weather' || plugin === 'wikipedia'){
    const r = await fetch('/api/plugins/execute', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ plugin, query: body }) });
    const j = await r.json().catch(() => ({}));
    return { ok: !!j.ok, plugin, answer: j.summary || '', error: j.error || '', ctx: j.ok ? '@' + plugin + ': ' + j.summary : '' };
  }
  let tz = 'UTC'; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch(_){}
  const r = await fetch('/api/plugins/run', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ plugin, text: body, tz, history: '' }) });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  const data = { ...j, he: heText(text), q: body };
  if (j.ok && !j.confirm) data.ctx = ctxOf(j);
  return data;
}
window.LZPlugins = {
  github: githubApi,
  openPickerFor,
  pickerKeyDown,
  runForCode,
  runnable: () => [...RUNNABLE],
  loadCatalog,
  refreshSettings,
  connectPlugin,
  attachedForRequest,
  onComposerUpdate,
  hydrateActionBlocks,
  runFromChat,
  PluginCard,
  catalog: () => catalog
};
})();
