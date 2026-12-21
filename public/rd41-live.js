/* RD41 live global effects (from Admin Abuse). Polls /api/rd41/live. Works in both themes. */
(function(){
  'use strict';
  const tok = () => { try { return (window.LZAuth && LZAuth.getToken && LZAuth.getToken()) || localStorage.getItem('lz.authToken') || ''; } catch(_){ return ''; } };
  const api = (u, o = {}) => { const hd = {'Content-Type': 'application/json'}; const t = tok(); if (t) hd['x-lz-token'] = t; return fetch(u, Object.assign({cache: 'no-store'}, o, {headers: hd})).then(r => r.json()); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const I = {
    star: '<path d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7L12 17.3 5.8 21l1.6-7L2 9.2l7.1-.6z"/>',
    heart: '<path d="M12 21s-7.5-4.6-9.5-9A5.2 5.2 0 0 1 12 6.3 5.2 5.2 0 0 1 21.5 12c-2 4.4-9.5 9-9.5 9z"/>',
    gift: '<path d="M20 7h-2.2A3 3 0 0 0 12 4.2 3 3 0 0 0 6.2 7H4v4h16zM5 13v8h6v-8zm8 0v8h6v-8z"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    snow: '<path d="M11 2h2v4.3l2.5-2.5 1.4 1.4L13 9.1V11h1.9l3.9-3.9 1.4 1.4-2.5 2.5H22v2h-4.3l2.5 2.5-1.4 1.4-3.9-3.9H13v1.9l3.9 3.9-1.4 1.4-2.5-2.5V22h-2v-4.3l-2.5 2.5-1.4-1.4 3.9-3.9V13H9.1l-3.9 3.9-1.4-1.4L6.3 13H2v-2h4.3L3.8 8.5l1.4-1.4L9.1 11H11V9.1L7.1 5.2l1.4-1.4L11 6.3z"/>',
    x: '<path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L12 13.4l-6.3 6.3-1.4-1.4L10.6 12 4.3 5.7l1.4-1.4L12 10.6l6.3-6.3z"/>',
    bell: '<path d="M12 22a2.5 2.5 0 0 0 2.5-2.5h-5A2.5 2.5 0 0 0 12 22zm7-6V11a7 7 0 0 0-5-6.7V3a2 2 0 0 0-4 0v1.3A7 7 0 0 0 5 11v5l-2 2v1h18v-1z"/>',
    warn: '<path d="M1 21h22L12 2zm12-3h-2v-2h2zm0-4h-2v-4h2z"/>',
    clock: '<path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm1 10.4 3.5 2.1-.8 1.3L11 13V7h2z"/>',
    chart: '<path d="M4 20h16v2H2V4h2zm3-3V10h3v7zm5 0V6h3v11zm5 0v-4h3v4z"/>'
  };
  const sv = (p, s = 18) => '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="currentColor" aria-hidden="true">' + p + '</svg>';
  let st = { effects: {} }, layer, bar, seen = {};
  try { seen = JSON.parse(localStorage.getItem('lz.rd41.seen') || '{}'); } catch(_){}
  const markSeen = k => { seen[k] = 1; try { localStorage.setItem('lz.rd41.seen', JSON.stringify(seen)); } catch(_){} };
  function ensure(){
    if (!layer){ layer = document.createElement('div'); layer.id = 'rdFx'; layer.setAttribute('aria-hidden', 'true'); document.body.appendChild(layer); }
    if (!bar){ bar = document.createElement('div'); bar.id = 'rdLiveBar'; document.body.appendChild(bar); }
  }
  /* particles */
  let raf = 0, parts = [], cv, ctx, mode = {};
  function canvas(){ if (cv) return; cv = document.createElement('canvas'); cv.id = 'rdFxCanvas'; layer.appendChild(cv); ctx = cv.getContext('2d'); const rs = () => { cv.width = innerWidth * devicePixelRatio; cv.height = innerHeight * devicePixelRatio; }; rs(); addEventListener('resize', rs); }
  const COLS = ['#ffffff', '#d4d4d4', '#9aa7ff', '#ffb36b', '#ff7aa8', '#7cc7ff', '#ffe38a'];
  function spawn(kind, n, burst){ const W = cv.width, H = cv.height, d = devicePixelRatio;
    for (let i = 0; i < n; i++){
      if (kind === 'snow') parts.push({k: 'snow', x: Math.random() * W, y: -10 * d, vx: (Math.random() - .5) * .4 * d, vy: (.5 + Math.random()) * d, r: (1 + Math.random() * 2.5) * d, life: 1e9});
      else if (kind === 'confetti') parts.push({k: 'conf', x: burst ? W / 2 : Math.random() * W, y: burst ? H * .35 : -10 * d, vx: (Math.random() - .5) * (burst ? 14 : 2) * d, vy: (burst ? -Math.random() * 10 : 1 + Math.random() * 2) * d, r: (3 + Math.random() * 4) * d, a: Math.random() * 6, va: (Math.random() - .5) * .3, c: COLS[i % COLS.length], life: 400});
      else if (kind === 'fw'){ const cx = W * (.2 + Math.random() * .6), cy = H * (.15 + Math.random() * .35), c = COLS[Math.floor(Math.random() * COLS.length)]; for (let j = 0; j < 70; j++){ const a = j / 70 * Math.PI * 2, s = (2 + Math.random() * 3) * d; parts.push({k: 'fw', x: cx, y: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: 2 * d, c, life: 70 + Math.random() * 30}); } }
    }
  }
  function loop(){ raf = 0; if (!ctx) return; const W = cv.width, H = cv.height, d = devicePixelRatio; ctx.clearRect(0, 0, W, H);
    if (mode.snow && Math.random() < .5) spawn('snow', 1);
    if (mode.confetti && Math.random() < .35) spawn('confetti', 2);
    if (mode.fw && Math.random() < .03) spawn('fw', 1);
    parts = parts.filter(p => p.life-- > 0 && p.y < H + 20 * d && p.x > -40 && p.x < W + 40);
    for (const p of parts){ p.x += p.vx; p.y += p.vy;
      if (p.k === 'snow'){ p.x += Math.sin(p.y / 40 / d) * .3 * d; ctx.globalAlpha = .8; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }
      else if (p.k === 'conf'){ p.vy += .12 * d; p.vx *= .99; p.a += p.va; ctx.globalAlpha = 1; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore(); }
      else { p.vy += .05 * d; p.vx *= .97; p.vy *= .97; ctx.globalAlpha = Math.max(0, p.life / 90); ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); } }
    ctx.globalAlpha = 1;
    if (parts.length || mode.snow || mode.confetti || mode.fw) raf = requestAnimationFrame(loop);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };
  function rain(kind){ let el = document.getElementById('rdRain'); if (!kind){ if (el) el.remove(); return; } if (el && el.dataset.k === kind) return; if (el) el.remove(); el = document.createElement('div'); el.id = 'rdRain'; el.dataset.k = kind; let h = ''; for (let i = 0; i < 26; i++) h += '<i style="left:' + (Math.random() * 100) + '%;animation-delay:' + (Math.random() * 6) + 's;animation-duration:' + (4 + Math.random() * 4) + 's;transform:scale(' + (.6 + Math.random() * .8) + ')">' + sv(I[kind] || I.star, 22) + '</i>'; el.innerHTML = h; layer.appendChild(el); }
  function fmtCd(ms){ if (ms <= 0) return 'Now'; const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (d ? d + 'd ' : '') + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); }
  function renderBar(){ const e = st.effects || {}; let h = '';
    if (e.maintenance) h += '<div class="rdl-row warn">' + sv(I.warn) + '<span>' + esc(e.maintenance.text) + '</span></div>';
    if (e.banner && !seen['banner:' + e.banner.text]) h += '<div class="rdl-row">' + sv(I.bell) + '<span>' + esc(e.banner.text) + '</span><button data-x="banner:' + esc(e.banner.text) + '" aria-label="Dismiss">' + sv(I.x, 14) + '</button></div>';
    if (e.countdown) h += '<div class="rdl-row">' + sv(I.clock) + '<span>' + esc(e.countdown.title) + ' <b data-cd="' + e.countdown.at + '">' + fmtCd(e.countdown.at - Date.now()) + '</b></span></div>';
    if (e.poll && !seen['poll:' + e.poll.title]) { const tot = (e.poll.votes || []).reduce((a, b) => a + (b || 0), 0); h += '<div class="rdl-row poll">' + sv(I.chart) + '<span><b>' + esc(e.poll.title) + '</b><span class="rdl-opts">' + e.poll.options.map((o, i) => { const pc = tot ? Math.round(((e.poll.votes || [])[i] || 0) * 100 / tot) : 0; return e.poll.voted ? '<span class="rdl-res"><i style="width:' + pc + '%"></i>' + esc(o) + ' ' + pc + '%</span>' : '<button data-vote="' + i + '">' + esc(o) + '</button>'; }).join('') + '</span></span><button data-x="poll:' + esc(e.poll.title) + '" aria-label="Dismiss">' + sv(I.x, 14) + '</button></div>'; }
    if (e.mystery && !e.mystery.claimed) h += '<div class="rdl-row">' + sv(I.gift) + '<span>A mystery box is open for everyone</span><button class="rdl-btn" data-mystery>Open it</button></div>';
    bar.innerHTML = h; bar.classList.toggle('on', !!h); requestAnimationFrame(() => document.documentElement.style.setProperty('--rdlive', h ? (bar.offsetHeight + 8) + 'px' : '0px'));
    bar.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { markSeen(b.dataset.x); renderBar(); });
    bar.querySelectorAll('[data-vote]').forEach(b => b.onclick = async () => { const j = await api('/api/rd41/poll/vote', {method: 'POST', body: JSON.stringify({option: +b.dataset.vote})}); if (j.ok){ st = j; renderBar(); } else alert(j.error || 'Could not vote'); });
    const mb = bar.querySelector('[data-mystery]'); if (mb) mb.onclick = async () => { const j = await api('/api/rd41/mystery/open', {method: 'POST', body: '{}'}); if (j.ok){ toastBig('You got ' + j.amount.toLocaleString() + ' tokens!'); mode.fw = false; spawn('confetti', 120, true); kick(); refresh(); } else toastBig(j.error || 'Could not open'); };
  }
  function toastBig(t){ const d = document.createElement('div'); d.className = 'rdl-toast'; d.innerHTML = sv(I.gift, 22) + '<span>' + esc(t) + '</span>'; document.body.appendChild(d); setTimeout(() => d.classList.add('in'), 10); setTimeout(() => { d.classList.remove('in'); setTimeout(() => d.remove(), 400); }, 3500); }
  function popup(title, text, key){ if (seen[key]) return; const m = document.createElement('div'); m.className = 'rdl-pop'; m.innerHTML = '<div class="rdl-card" role="dialog" aria-modal="true"><span class="rdl-ic">' + sv(I.bell, 24) + '</span><h3>' + esc(title) + '</h3><p dir="auto">' + esc(text) + '</p><button class="rdl-ok">Got it</button></div>'; document.body.appendChild(m); setTimeout(() => m.classList.add('in'), 10); m.querySelector('.rdl-ok').onclick = () => { markSeen(key); m.remove(); }; }
  function apply(){ ensure(); const e = st.effects || {};
    document.documentElement.classList.toggle('rd-party', !!e.party);
    mode.snow = !!e.snow; mode.confetti = !!e.confetti;
    if (e.fireworks && !seen['fw:' + e.fireworks.id]){ markSeen('fw:' + e.fireworks.id); mode.fw = true; canvas(); spawn('fw', 3); setTimeout(() => { mode.fw = false; }, 8000); }
    if (mode.snow || mode.confetti || mode.fw) { canvas(); kick(); }
    rain(e.rain ? e.rain.kind : null);
    if (e.announce) popup(e.announce.title, e.announce.text, 'ann:' + e.announce.id);
    if (e.welcome && window.lzUserCreatedAt && window.lzUserCreatedAt > (e.welcome.until - 864e5 * 365)) popup('Welcome', e.welcome.text, 'welcome:' + e.welcome.text);
    window.rd41Live = st; document.documentElement.dataset.rdBadge = e.badge ? e.badge.text : '';
    const motd = e.motd ? e.motd.text : ''; const hh = document.querySelector('.rd-hello-t'); if (hh){ if (motd){ if (!hh.dataset.orig) hh.dataset.orig = hh.textContent; hh.textContent = motd; } else if (hh.dataset.orig){ hh.textContent = hh.dataset.orig; delete hh.dataset.orig; } }
    renderBar();
  }
  async function refresh(){ try { const j = await api('/api/rd41/live'); if (j && j.ok){ st = j; apply(); } } catch(_){} }
  setInterval(() => { const b = bar && bar.querySelector('[data-cd]'); if (b) b.textContent = fmtCd(+b.dataset.cd - Date.now()); }, 1000);
  const start = () => { refresh(); setInterval(refresh, 30000); document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.rd41LiveRefresh = refresh;
})();
