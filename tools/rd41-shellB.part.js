
let profMenu;
function buildTop(){
  if ($('#rdTop')) return;
  const main = $('.main'); if (!main) return;
  rdTop = document.createElement('header'); rdTop.id = 'rdTop'; rdTop.className = 'rd-top';
  rdTop.innerHTML = '<div class="rd-top-l"><button type="button" class="rd-icon" id="rdMenuBtn" aria-label="Open sidebar" title="Open sidebar">' + SVG.menu + '</button><div class="rd-pick-slot"></div></div>' +
    '<div class="rd-top-r"><button type="button" class="rd-admin" id="rdAdminBtn" hidden><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4.5 6v6c0 4.5 3.2 7.8 7.5 9 4.3-1.2 7.5-4.5 7.5-9V6z"/></svg><span>Admin</span></button>' +
    '<div class="rd-guest" id="rdGuest" hidden><button type="button" class="rd-btn ghost" id="rdLogin">Log in</button><button type="button" class="rd-btn solid" id="rdSignup">Create account</button></div>' +
    '<div class="rd-prof-wrap" id="rdProfWrap" hidden><button type="button" class="rd-avatar" id="rdAvatar" aria-haspopup="menu" aria-expanded="false" aria-label="Account"></button><div class="rd-prof-menu" id="rdProfMenu" role="menu"></div></div></div>';
  main.insertBefore(rdTop, main.firstChild);
  $('#rdMenuBtn').onclick = e => { e.stopPropagation(); if (innerWidth <= 820) document.body.classList.add('rd-side-open'); else document.body.classList.toggle('rd-side-closed'); };
  $('#rdAdminBtn').onclick = () => $('#adminPanelBtn')?.click();
  $('#rdLogin').onclick = () => { if (window.LZAuth && LZAuth.openAuth) LZAuth.openAuth('login'); else $('#guestSignInBtn')?.click(); };
  $('#rdSignup').onclick = () => { if (window.LZAuth && LZAuth.openAuth) LZAuth.openAuth('register'); else $('#guestSignUpBtn')?.click(); };
  profMenu = $('#rdProfMenu');
  $('#rdAvatar').onclick = e => { e.stopPropagation(); const o = !profMenu.classList.contains('open'); if (o) renderProf(); profMenu.classList.toggle('open', o); $('#rdAvatar').setAttribute('aria-expanded', String(o)); };
  profMenu.onclick = e => e.stopPropagation();
  document.addEventListener('click', () => { profMenu.classList.remove('open'); $('#rdAvatar')?.setAttribute('aria-expanded', 'false'); });
}
function usageLine(){
  const pct = ($('#lzUsagePct') || $('.lz-usage-pct'))?.textContent?.trim();
  return pct ? 'Usage left: ' + pct : '';
}
function renderProf(){
  const u = user() || {};
  const plan = ($('#userTopPlanTag')?.textContent || u.plan || 'Free').trim();
  const items = [
    ['Profile & plan', () => $('#userTopChip')?.click()],
    ['Settings', () => $('#openSettings')?.click()],
    ['Notifications', () => $('#notifBtn')?.click()],
    ['Plans & upgrade', () => $('#benchesBtn')?.click()],
    ['Invite friends', () => $('#lzInviteBtn')?.click()],
    ['Redeem a code', () => $('#lzOpenGiftBtn')?.click()],
    ['Developers & API', () => $('#lzOpenDevBtn')?.click()],
    ['Help & support', () => $('#openSupportBtn')?.click()],
    null,
    ['Log out', () => $('#lzLogoutBtn')?.click(), 'danger']
  ];
  profMenu.innerHTML = '<div class="rd-prof-head"><span class="rd-avatar lg">' + esc((u.username || 'U')[0].toUpperCase()) + '</span><span class="rd-prof-id"><b>' + esc(u.username || 'Account') + '</b><small>' + esc(plan) + (usageLine() ? ' · ' + esc(usageLine()) : '') + '</small></span></div><div class="rd-sep"></div>';
  items.forEach(it => {
    if (!it){ const s = document.createElement('div'); s.className = 'rd-sep'; profMenu.appendChild(s); return; }
    const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'rd-prof-item' + (it[2] ? ' ' + it[2] : ''); bt.setAttribute('role', 'menuitem'); bt.textContent = it[0];
    bt.onclick = () => { profMenu.classList.remove('open'); it[1](); };
    profMenu.appendChild(bt);
  });
}
function paintAuth(){
  const u = user();
  const guest = !u;
  $('#rdGuest') && ($('#rdGuest').hidden = !guest);
  $('#rdProfWrap') && ($('#rdProfWrap').hidden = guest);
  if (u && $('#rdAvatar')) $('#rdAvatar').textContent = (u.username || 'U')[0].toUpperCase();
  const ab = $('#rdAdminBtn'); if (ab) ab.hidden = !isAdmin();
  if (rdHello) paintHello();
}
/* ---------- empty chat: centered greeting + centered composer (ChatGPT-style) ---------- */
const CHIPS = [
  ['Create an image', 'Create an image of '],
  ['Search the web', 'Search the web: '],
  ['Write code', 'Write code that '],
  ['Make a presentation', 'Make a PowerPoint about '],
  ['Summarize a file', '']
];
function paintHello(){
  const u = user();
  const h = new Date().getHours();
  const g = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  $('.rd-hello-t', rdHello).textContent = u ? g + ', ' + (u.username || '') : 'What can I help with?';
}
function buildHello(){
  const cv = $('#chatView'); const cw = cv && $('.composer-wrap', cv); if (!cw || $('#rdHello')) return;
  rdHello = document.createElement('div'); rdHello.id = 'rdHello'; rdHello.className = 'rd-hello';
  rdHello.innerHTML = '<h1 class="rd-hello-t"></h1>';
  cv.insertBefore(rdHello, cw);
  const chips = document.createElement('div'); chips.id = 'rdChips'; chips.className = 'rd-chips';
  CHIPS.forEach(([label, fill]) => { const c = document.createElement('button'); c.type = 'button'; c.className = 'rd-chip'; c.textContent = label; c.onclick = () => { const p = $('#prompt'); if (!fill){ $('#fileInput')?.click(); return; } if (p){ p.value = fill; p.focus(); p.dispatchEvent(new Event('input', { bubbles: true })); p.setSelectionRange(p.value.length, p.value.length); } }; chips.appendChild(c); });
  cw.after(chips);
  paintHello();
  const m = $('#messages');
  const upd = () => { const empty = !m || !m.children.length || !!m.querySelector(':scope > .empty'); document.body.classList.toggle('rd-empty', empty); };
  if (m) new MutationObserver(upd).observe(m, { childList: true });
  upd();
}
