/* EurekaWorld workspace (BUI-35): /workspace opens the AI's own EurekaWorld avatar workspace.
   Preview = refreshing rendered snapshot (free), click = fullscreen, prompts drive the avatar. */
(function(){
  'use strict';
  const RX = /^\s*\/(workspace|eureka|eurekaworld)\b\s*/i;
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
    tile.querySelector('.ew-close').onclick = async () => { stopPolling(); try { await api('/api/eureka/stop', {}); } catch {} setStatus('Disconnected. Type /workspace to open it again.'); tile.classList.add('ew-off'); };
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
        if (s.status === 'offline' && Date.now() - startedAt > 20000) setStatus('Avatar went offline. Type /workspace to reconnect.');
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

  window.LZEureka = { open, runPrompt, uploadLsl: (code, scriptName, target) => api('/api/eureka/upload-lsl', {code, scriptName, target}) };
})();
