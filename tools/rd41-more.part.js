/* ---------------- More: every page as a tile ---------------- */
const click = sel => () => { closeMore(); const e = $(sel); if (e) e.click(); };
const call = (fn) => () => { closeMore(); try { fn(); } catch (e) { console.warn('[rd41]', e); } };
function pages(){
  const P = [
    ['Create', [
      { ic: '⌨️', name: 'LokiCode', sub: 'Code environments', on: call(() => setSurface('code')) },
      { ic: '🌐', name: 'Lokizen Sites', sub: 'Build & publish websites', on: click('#openSites') },
      { ic: '🧊', name: 'Model Generator', sub: '3D models → .dae', on: call(() => window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'model3d' }))) },
      { ic: '🖼️', name: 'Images', sub: 'Your gallery', on: call(() => window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'images' }))) },
      { ic: '🗂️', name: 'Space', sub: 'Files & images', on: call(() => window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'space' }))) },
      { ic: '🧩', name: 'Skills', sub: 'Custom skills', on: call(() => window.LZSkills ? LZSkills.open() : $('#skillsBtn')?.click()) }
    ]],
    ['Learn & work', [
      { ic: '🎓', name: 'LokiLessons', sub: 'Study & tests', on: click('#openLessons') },
      { ic: '⏰', name: 'Routines', sub: 'Schedule & automate', on: click('#openRoutinesNav') },
      { ic: '👥', name: 'Team Chat', sub: 'Live rooms', on: click('#openTeamChat') },
      { ic: '🌍', name: 'Shared Hub', sub: 'Shared chats & code', on: click('#openSharedHub') },
      { ic: '🏆', name: 'Community Event', sub: 'Live event', on: click('#communityEventTopBtn'), show: () => { const e = $('#communityEventTopBtn'); return e && !e.hidden; } },
      { ic: '⚡', name: 'Quick Commands', sub: 'Command palette', on: click('#cmdPaletteBtn') }
    ]],
    ['Account', [
      { ic: '💎', name: 'Plans', sub: 'Upgrade & benchmarks', on: click('#benchesBtn') },
      { ic: '🎁', name: 'Invite friends', sub: '+25k tokens', on: click('#lzInviteBtn'), show: () => !!user() },
      { ic: '🎟️', name: 'Redeem code', sub: 'Gift codes', on: click('#lzOpenGiftBtn') },
      { ic: '🛠️', name: 'Developers', sub: 'API keys & DEV', on: click('#lzOpenDevBtn') },
      { ic: '🔔', name: 'Notifications', sub: 'Inbox', on: click('#notifBtn'), show: () => !!user() },
      { ic: '⚙️', name: 'Settings', sub: 'Personalization', on: click('#openSettings') }
    ]],
    ['Lokizenith', [
      { ic: '✨', name: 'Updates', sub: 'What\'s new', on: click('#openChangelog') },
      { ic: '📲', name: 'Get the App', sub: 'Windows · Android', on: click('#openDownloadApp') },
      { ic: '💬', name: 'Support', sub: 'Help & tickets', on: click('#openSupportBtn') }
    ]],
    ['Admin', [
      { ic: '🛡️', name: 'Admin Panel', sub: 'Analytics, users, tools', on: click('#adminPanelBtn'), show: isAdmin },
      { ic: '♻️', name: 'Reset Usages', sub: 'All or specific users', on: click('#adminResetAllBtn'), show: isAdmin }
    ]]
  ];
  return P.map(([sec, items]) => [sec, items.filter(i => !i.show || i.show())]).filter(([, items]) => items.length);
}
let moreEl;
function renderMore(filter = ''){
  const grid = $('.rd-grid', moreEl); grid.innerHTML = '';
  const f = filter.trim().toLowerCase(); let i = 0;
  pages().forEach(([sec, items]) => {
    const vis = items.filter(it => !f || (it.name + ' ' + it.sub).toLowerCase().includes(f));
    if (!vis.length) return;
    const h = document.createElement('div'); h.className = 'rd-grid-sec'; h.textContent = sec; grid.appendChild(h);
    vis.forEach(it => { const t = document.createElement('button'); t.type = 'button'; t.className = 'rd-tile'; t.style.animationDelay = (i++ * 18) + 'ms'; t.innerHTML = '<span class="rd-tile-ic">' + it.ic + '</span><b>' + esc(it.name) + '</b><small>' + esc(it.sub) + '</small>'; t.onclick = it.on; grid.appendChild(t); });
  });
}
function buildMore(){
  if ($('#rdMore')) return;
  moreEl = document.createElement('section'); moreEl.id = 'rdMore'; moreEl.className = 'rd-more'; moreEl.setAttribute('aria-label', 'All pages');
  moreEl.innerHTML = '<div class="rd-more-top"><h2>All pages</h2><button type="button" class="rd-more-close" aria-label="Close">✕</button></div><div class="rd-more-search"><input type="search" placeholder="Search pages…" aria-label="Search pages"></div><div class="rd-grid"></div>';
  $('.rd-more-close', moreEl).onclick = closeMore;
  $('input', moreEl).oninput = e => renderMore(e.target.value);
  document.body.appendChild(moreEl);
}
function openMore(){ buildMore(); renderMore(); document.body.classList.add('rd-more-open'); setTimeout(() => $('#rdMore input')?.focus(), 60); }
function closeMore(){ document.body.classList.remove('rd-more-open'); }

