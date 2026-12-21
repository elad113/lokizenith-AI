/* EurekaWorld workspace (BUI-35): /eureka opens the headless avatar; /workspace attaches the actual Windows viewer.
   Preview = refreshing rendered snapshot (free), click = fullscreen, prompts drive the avatar. */
(function(){
  'use strict';
  const RX = /^\s*\/(eureka|eurekaworld)\b\s*/i;
  const tok = () => localStorage.getItem('lz.authToken') || '';
  const H = () => { const h = {'content-type':'application/json'}; const t = tok(); if (t) h['x-lz-token'] = t; return h; };
  const api = async (path, body, method) => {
    const r = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: H(), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || ('Error ' + r.status)); e.data = j; throw e; }
    return j;
  };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  let tile = null, timerImg = null, timerState = null, fsOpen = false, visible = true, lastUrl = null, lastFsUrl = null, busy = false, startedAt = 0;

  function el(html){ const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }

  function ensureTile(){
    const host = document.getElementById('messages'); if (!host) return null;
    if (tile && document.body.contains(tile)) { tile.scrollIntoView({behavior:'smooth', block:'center'}); return tile; }
    if (window.showView) try { showView('chat'); } catch {}
    tile = el(`<div class="ew-tile" role="region" aria-label="EurekaWorld workspace">
      <div class="ew-head"><span class="ew-dot"></span><b>EurekaWorld workspace</b><span class="ew-av"></span>
        <span class="ew-sp"></span><button class="ew-btn ew-full" title="Fullscreen">⛶</button><button class="ew-btn ew-close" title="Disconnect">✕</button></div>
      <div class="ew-screen" title="Click for fullscreen"><img alt="EurekaWorld preview"><div class="ew-status">Opening your workspace…</div></div>
      <div class="ew-link" hidden>
        <p>Link your EurekaWorld avatar. Your password is encrypted and only used to log your avatar in.</p>
        <input class="ew-user" placeholder="EurekaWorld username" autocomplete="username">
        <input class="ew-pass" type="password" placeholder="Password" autocomplete="current-password">
        <button class="ew-go ew-linkbtn">Link avatar</button>
      </div>
      <div class="ew-log"></div>
      <div class="ew-chips"><button data-p="Say hello to everyone">👋 Say hello</button><button data-p="Walk forward 5 meters">🚶 Walk forward</button><button data-p="Look around and tell me what is near you">👀 Look around</button><button data-p="Rez a small blue box in front of you">📦 Build a box</button></div>
      <form class="ew-form"><input class="ew-input" placeholder="Tell your avatar what to do…" enterkeyhint="send"><button class="ew-go" type="submit">Go</button></form>
    </div>`);
    host.appendChild(tile);
    tile.scrollIntoView({behavior:'smooth', block:'center'});
    tile.querySelector('.ew-screen').onclick = openFs;
    tile.querySelector('.ew-full').onclick = openFs;
    tile.querySelector('.ew-close').onclick = async () => { stopPolling(); try { await api('/api/eureka/stop', {}); } catch {} setStatus('Disconnected. Type /eureka to open it again.'); tile.classList.add('ew-off'); };
    tile.querySelector('.ew-form').onsubmit = e => { e.preventDefault(); const i = tile.querySelector('.ew-input'); const v = i.value.trim(); if (v) { i.value = ''; runPrompt(v); } };
    tile.querySelectorAll('.ew-chips button').forEach(b => b.onclick = () => runPrompt(b.dataset.p));
    tile.querySelector('.ew-linkbtn').onclick = linkAvatar;
    if ('IntersectionObserver' in window) new IntersectionObserver(es => { visible = es[0].isIntersecting; }, {threshold: 0.05}).observe(tile);
    return tile;
  }

  function setStatus(t){ const s = tile && tile.querySelector('.ew-status'); if (s){ s.textContent = t || ''; s.hidden = !t; } }

  async function open(promptAfter){
    const t = ensureTile(); if (!t) return;
    t.classList.remove('ew-off');
    if (!tok()) { setStatus('Sign in to use your EurekaWorld workspace.'); return; }
    try {
      const st = await api('/api/eureka/status');
      if (!st.configured) { setStatus('The EurekaWorld workspace is not available yet.'); return; }
      if (!st.linked) { t.querySelector('.ew-link').hidden = false; setStatus('Link your EurekaWorld avatar to start.'); return; }
      t.querySelector('.ew-av').textContent = st.avatarName || '';
      setStatus('Logging your avatar into EurekaWorld…');
      startPolling();
      startedAt = Date.now();
      const r = await api('/api/eureka/start', {});
      setStatus('');
      addLog('system', `Workspace ready${r.ms ? ' in ' + (r.ms/1000).toFixed(1) + ' s' : ''}.`);
      if (promptAfter) runPrompt(promptAfter);
    } catch (e) {
      if (e.data && e.data.needLink) { t.querySelector('.ew-link').hidden = false; setStatus('Link your EurekaWorld avatar to start.'); return; }
      setStatus(e.message);
    }
  }

  async function linkAvatar(){
    const u = tile.querySelector('.ew-user').value.trim(), p = tile.querySelector('.ew-pass').value;
    if (!u || !p) return;
    const b = tile.querySelector('.ew-linkbtn'); b.disabled = true; b.textContent = 'Checking…';
    try {
      const r = await api('/api/eureka/link', {username: u, password: p});
      tile.querySelector('.ew-pass').value = '';
      tile.querySelector('.ew-link').hidden = true;
      tile.querySelector('.ew-av').textContent = r.avatarName || u;
      setStatus(''); startPolling();
    } catch (e) { setStatus(e.message); }
    b.disabled = false; b.textContent = 'Link avatar';
  }

  const localLog = [];
  function addLog(kind, text){ localLog.push({ts: Date.now(), kind, text}); while (localLog.length > 30) localLog.shift(); renderLog(); }
  let serverLog = [];
  function renderLog(){
    const all = [...serverLog.filter(l => l.kind !== 'system' || /Logged|Ready|Disconnected|Idle/.test(l.text)), ...localLog].sort((a,b) => a.ts - b.ts).slice(-8);
    const html = all.map(l => `<div class="ew-l ew-${esc(l.kind)}"><span>${new Date(l.ts).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'})}</span> ${l.kind === 'action' ? '▶ ' : ''}${esc(l.text)}</div>`).join('');
    [tile && tile.querySelector('.ew-log'), document.querySelector('.ew-fs .ew-log')].forEach(n => { if (n) { n.innerHTML = html; n.scrollTop = n.scrollHeight; } });
  }

  async function runPrompt(p){
    if (busy) { addLog('system', 'Still working on the last request…'); return; }
    busy = true; tile && tile.classList.add('ew-busy');
    addLog('you', p);
    try {
      const r = await api('/api/eureka/prompt', {prompt: p});
      (r.steps || []).forEach(s => { if (!s.ok) addLog('fail', `${s.tool}: ${s.result.split('\n')[0]}`); else if (s.tool === 'look_around') addLog('action', 'look_around: ' + s.result.split('\n').slice(1, 4).join(' · ')); });
      if (r.reply) addLog('ai', r.reply);
      addLog('system', `Done in ${(r.ms/1000).toFixed(1)} s`);
    } catch (e) { addLog('fail', e.message); }
    busy = false; tile && tile.classList.remove('ew-busy');
  }

  async function refreshImg(target, w){
    try {
      const r = await fetch('/api/eureka/preview.jpg?w=' + w + '&t=' + Date.now(), {headers: H()});
      if (!r.ok) return;
      const url = URL.createObjectURL(await r.blob());
      if (target === 'fs') { const img = document.querySelector('.ew-fs img'); if (img) { img.src = url; if (lastFsUrl) URL.revokeObjectURL(lastFsUrl); lastFsUrl = url; } }
      else { const img = tile && tile.querySelector('.ew-screen img'); if (img) { img.src = url; if (lastUrl) URL.revokeObjectURL(lastUrl); lastUrl = url; } }
    } catch {}
  }

  function startPolling(){
    stopPolling();
    const tick = async () => {
      if (document.hidden) return;
      if (fsOpen) await refreshImg('fs', Math.min(1600, Math.max(960, Math.round(window.innerWidth * (window.devicePixelRatio > 1 ? 1.25 : 1)))));
      else if (visible) await refreshImg('tile', 960);
    };
    tick(); timerImg = setInterval(tick, 1500);
    const st = async () => {
      if (document.hidden || (!visible && !fsOpen)) return;
      try {
        const s = await api('/api/eureka/state');
        serverLog = s.log || [];
        const dot = tile && tile.querySelector('.ew-dot'); if (dot) dot.className = 'ew-dot ew-' + (s.status || 'none');
        if (s.status === 'offline' && Date.now() - startedAt > 20000) setStatus('Avatar went offline. Type /eureka to reconnect.');
        renderLog();
      } catch {}
    };
    st(); timerState = setInterval(st, 2500);
  }
  function stopPolling(){ clearInterval(timerImg); clearInterval(timerState); timerImg = timerState = null; }

  function openFs(){
    if (fsOpen) return; fsOpen = true;
    const fs = el(`<div class="ew-fs" role="dialog" aria-label="EurekaWorld fullscreen">
      <div class="ew-fs-top"><span class="ew-dot ew-online"></span><b>EurekaWorld</b><span class="ew-sp"></span><button class="ew-btn ew-x" title="Close (Esc)">✕</button></div>
      <img alt="EurekaWorld live preview">
      <div class="ew-fs-bottom"><div class="ew-log"></div>
      <form class="ew-form"><input class="ew-input" placeholder="Tell your avatar what to do…"><button class="ew-go" type="submit">Go</button></form></div>
    </div>`);
    document.body.appendChild(fs);
    const cur = tile && tile.querySelector('.ew-screen img'); if (cur && cur.src) fs.querySelector('img').src = cur.src;
    const close = () => { fsOpen = false; fs.remove(); document.removeEventListener('keydown', onKey); try { if (document.fullscreenElement) document.exitFullscreen(); } catch {} };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    fs.querySelector('.ew-x').onclick = close;
    fs.querySelector('.ew-form').onsubmit = e => { e.preventDefault(); const i = fs.querySelector('.ew-input'); const v = i.value.trim(); if (v) { i.value = ''; runPrompt(v); } };
    try { fs.requestFullscreen && fs.requestFullscreen().catch(() => {}); } catch {}
    renderLog();
    if (!timerImg) startPolling();
  }

  function intercept(text){
    if (!RX.test(text || '')) return false;
    const rest = text.replace(RX, '').trim();
    const ta = document.getElementById('prompt'); if (ta) { ta.value = ''; ta.dispatchEvent(new Event('input', {bubbles: true})); }
    const menu = document.getElementById('slashMenu'); if (menu) menu.hidden = true;
    if (tile && document.body.contains(tile) && timerImg && rest) { tile.scrollIntoView({behavior:'smooth', block:'center'}); runPrompt(rest); }
    else open(rest);
    return true;
  }
  window.addEventListener('keydown', e => {
    if (e.target && e.target.id === 'prompt' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && RX.test(e.target.value)) { e.preventDefault(); e.stopImmediatePropagation(); intercept(e.target.value); }
  }, true);
  window.addEventListener('submit', e => {
    if (e.target && e.target.id === 'composer') { const ta = document.getElementById('prompt'); if (ta && RX.test(ta.value)) { e.preventDefault(); e.stopImmediatePropagation(); intercept(ta.value); } }
  }, true);
  window.addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('#sendBtn'); if (!b) return;
    const ta = document.getElementById('prompt'); if (ta && RX.test(ta.value)) { e.preventDefault(); e.stopImmediatePropagation(); intercept(ta.value); }
  }, true);


  const WINDOWS = /^\s*\/workspace(?=\s|$)\s*/i;
  let windowsTile = null, opening = false, working = false;
  function fullscreen(card, on) {
    const button = card.querySelector('.ew-win-full');
    card.classList.toggle('ew-win-expanded', on);
    button.textContent = on ? 'Exit fullscreen' : 'Fullscreen';
    button.setAttribute('aria-expanded', String(on));
    if (on && card.requestFullscreen) {
      try { card.requestFullscreen().catch(() => {}); } catch {}
    } else if (!on && document.fullscreenElement === card) {
      try { document.exitFullscreen().catch(() => {}); } catch {}
    }
  }
  document.addEventListener('fullscreenchange', () => {
    if (windowsTile && !document.fullscreenElement && windowsTile.classList.contains('ew-win-expanded')) fullscreen(windowsTile, false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && windowsTile && windowsTile.classList.contains('ew-win-expanded')) fullscreen(windowsTile, false);
  });
  async function windowsAction(card, prompt) {
    if (working || opening || windowsTile !== card || !card.querySelector('iframe') || !card.dataset.provider) return;
    working = true;
    card.dispatchEvent(new Event('ew-state'));
    const log = card.querySelector('.ew-win-log');
    const submit = card.querySelector('.ew-go');
    log.textContent = 'Waiting for the Windows viewer…';
    submit.disabled = true;
    try {
      const reply = await api('/api/eureka/windows/act', {prompt, provider: card.dataset.provider});
      log.textContent = reply.message || 'The EurekaWorld viewer confirmed the action.';
    } catch (e) { log.textContent = e.message; }
    finally { working = false; submit.disabled = false; card.dispatchEvent(new Event('ew-state')); }
  }
  async function openWindows(code, prompt) {
    const composer = code && document.getElementById('lc2In')?.closest('.lc2-box');
    const chat = document.getElementById('messages');
    if (!composer && !chat) return;
    if (opening || working) return;
    const host = composer?.parentElement || chat;
    if (windowsTile?.dataset.provider) {
      if (!windowsTile.isConnected || windowsTile.parentElement !== host || !windowsTile.querySelector('iframe')) {
        // Reconnecting avoids replaying a one-use grant in a reparented iframe.
        const old = windowsTile;
        opening = true;
        try { await api('/api/eureka/windows/close', {provider: old.dataset.provider}); }
        catch (e) {
          old.querySelector('.ew-win-log').textContent = e.message;
          if (!old.isConnected && host) { if (composer) composer.before(old); else host.append(old); }
          return;
        } finally { opening = false; }
        old.remove();
        windowsTile = null;
      } else {
        windowsTile.scrollIntoView({block:'nearest'});
        if (prompt) windowsAction(windowsTile,prompt);
        return;
      }
    }
    if (windowsTile) windowsTile.remove();
    const card = windowsTile = el('<section class="ew-tile ew-win" role="region" aria-label="Windows EurekaWorld Workspace">'+
      '<header class="ew-head"><b>Windows · EurekaWorld</b><span class="ew-sp"></span><button class="ew-btn ew-win-full" type="button" aria-expanded="false" disabled>Fullscreen</button><button class="ew-btn ew-win-close" type="button">Close</button></header>'+
      '<div class="ew-win-providers" hidden><label>Windows supplier <select class="ew-win-provider" aria-label="Windows supplier"></select></label><button class="ew-btn ew-win-connect" type="button" disabled>Connect</button></div>'+
      '<div class="ew-win-preview"><p class="ew-win-status" role="status">Checking Windows suppliers…</p></div>'+
      '<p class="ew-win-log" role="status" aria-live="polite"></p>'+
      '<form class="ew-form" hidden><input class="ew-input" aria-label="EurekaWorld command" placeholder="Walk forward 2 meters" maxlength="100"><button class="ew-go" type="submit">Run</button></form></section>');
    if (composer) composer.before(card); else chat.append(card);
    card.scrollIntoView({block:'nearest'});
    const status = card.querySelector('.ew-win-status');
    const full = card.querySelector('.ew-win-full');
    const form = card.querySelector('form');
    const picker = card.querySelector('.ew-win-providers');
    const select = card.querySelector('.ew-win-provider');
    const connect = card.querySelector('.ew-win-connect');
    const log = card.querySelector('.ew-win-log');
    let options = [];
    function reflect() {
      const choice = options.find(p => p.id === select.value);
      connect.disabled = opening || working || !choice?.configured || choice.id === card.dataset.provider;
      select.disabled = opening || working;
      connect.textContent = card.dataset.provider ? 'Switch supplier' : 'Connect';
      if (choice && !choice.configured) {
        log.textContent = choice.label + ' is not configured. No live host is connected for this supplier.';
      } else if (!opening && !working) {
        log.textContent = card.dataset.provider
          ? 'Attached supplier: ' + (options.find(p => p.id === card.dataset.provider)?.label || '')
          : '';
      }
    }
    select.onchange = reflect;
    card.addEventListener('ew-state', () => { if (working) { connect.disabled = true; select.disabled = true; } else { connect.disabled = !options.some(p => p.id === select.value && p.configured) || select.value === card.dataset.provider; select.disabled = false; } });
    card.querySelector('.ew-win-close').onclick = async () => {
      if (opening || working) return;
      const close = card.querySelector('.ew-win-close');
      const attached = !!card.querySelector('iframe');
      fullscreen(card, false);
      card.querySelector('iframe')?.remove();
      full.disabled = true;
      form.hidden = true;
      close.disabled = true;
      if (attached || card.dataset.provider) try { await api('/api/eureka/windows/close', {provider: card.dataset.provider}); }
      catch (e) {
        status.hidden = false;
        status.textContent = e.message;
        close.disabled = false;
        return;
      }
      if (windowsTile === card) windowsTile = null;
      card.remove();
    };
    full.onclick = () => fullscreen(card, !card.classList.contains('ew-win-expanded'));
    form.onsubmit = event => {
      event.preventDefault();
      const input = form.querySelector('input');
      const value = input.value.trim();
      if (value && !working) { input.value = ''; windowsAction(card, value); }
    };
    if (!tok()) { status.textContent = 'Sign in with the verified owner account to use the Windows Workspace.'; return; }
    async function attach(provider, queuedPrompt) {
      if (opening || working || !options.some(p => p.id === provider && p.configured)) return;
      if (card.dataset.provider === provider) return;
      opening = true;
      reflect();
      const oldProvider = card.dataset.provider;
      let requested = false;
      let attached = false;
      try {
        if (oldProvider) {
          await api('/api/eureka/windows/close', {provider: oldProvider});
          card.querySelector('iframe')?.remove();
          delete card.dataset.provider;
          form.hidden = true;
          full.disabled = true;
        }
        status.hidden = false;
        status.textContent = 'Connecting to ' + (options.find(p => p.id === provider)?.label || 'Windows') + '…';
        requested = true;
        const session = await api('/api/eureka/windows/open', {provider});
        if (!card.isConnected) return;
        const src = new URL(session.previewUrl);
        if (src.protocol !== 'https:' || src.origin === location.origin) throw new Error('The Windows preview URL is invalid.');
        const frame = document.createElement('iframe');
        frame.title = 'Live EurekaWorld Windows viewer';
        frame.referrerPolicy = 'no-referrer';
        frame.setAttribute('sandbox','allow-scripts allow-same-origin');
        frame.src = src.href;
        card.dataset.provider = provider;
        status.hidden = true;
        card.querySelector('.ew-win-preview').appendChild(frame);
        form.hidden = false;
        full.disabled = false;
        attached = true;
      } catch (e) {
        if (card.dataset.provider === oldProvider && oldProvider) {
          select.value = oldProvider;
          status.hidden = true;
        } else {
          status.hidden = false;
          status.textContent = 'No Windows viewer attached.';
        }
        log.textContent = e.message;
      } finally {
        if (requested && !attached) await api('/api/eureka/windows/close', {provider}).catch(() => {});
        opening = false;
        const failure = !attached && log.textContent;
        reflect();
        if (failure) log.textContent = failure;
      }
      if (attached && queuedPrompt) windowsAction(card,queuedPrompt);
    }
    connect.onclick = () => attach(select.value, '');
    opening = true;
    try {
      const state = await api('/api/eureka/windows/providers');
      options = Array.isArray(state.providers) ? state.providers : [];
      for (const p of options) {
        const option = document.createElement('option');
        option.value = p.id;
        option.textContent = p.label + (p.configured ? '' : ' · Not configured');
        select.append(option);
      }
      picker.hidden = false;
      const defaultProvider = options.find(p => p.configured);
      if (defaultProvider) select.value = defaultProvider.id;
      status.textContent = defaultProvider ? 'Connect a Windows viewer.' : 'No Windows suppliers are configured yet.';
      opening = false;
      reflect();
      if (defaultProvider) await attach(defaultProvider.id, prompt);
    } catch (e) { status.hidden = false; status.textContent = e.message; }
    finally { opening = false; }
  }

  function consumeWindows(input) {
    const command = input.value.replace(WINDOWS, '').trim();
    const menu = document.getElementById('slashMenu'); if (menu) menu.hidden = true;
    input.value = '';
    input.dispatchEvent(new Event('input', {bubbles: true}));
    openWindows(input.id === 'lc2In', command);
  }
  window.addEventListener('keydown', e => {
    const input = e.target;
    if (!input || !['prompt','lc2In'].includes(input.id) || e.key !== 'Enter' || e.shiftKey || e.isComposing || !WINDOWS.test(input.value)) return;
    e.preventDefault(); e.stopImmediatePropagation(); consumeWindows(input);
  }, true);
  window.addEventListener('submit', e => {
    if (e.target?.id !== 'composer') return;
    const input = document.getElementById('prompt');
    if (!input || !WINDOWS.test(input.value)) return;
    e.preventDefault(); e.stopImmediatePropagation(); consumeWindows(input);
  }, true);
  window.addEventListener('click', e => {
    const button = e.target?.closest?.('#sendBtn,.lc2-box [data-act="send"]');
    if (!button) return;
    const input = document.getElementById(button.id === 'sendBtn' ? 'prompt' : 'lc2In');
    if (!input || !WINDOWS.test(input.value)) return;
    e.preventDefault(); e.stopImmediatePropagation(); consumeWindows(input);
  }, true);

  window.LZEureka = { open, runPrompt, uploadLsl: (code, scriptName, target) => api('/api/eureka/upload-lsl', {code, scriptName, target}) };
})();
