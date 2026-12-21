/* ---------------- new shell (RD41 v2): own sidebar + top bar, old DOM kept for function ---------------- */
let brandBtn, brandMenu, rdSide, rdTop, rdHello;
const surface = () => LS.get('lz.rd41.surface', 'chats');
function closeBrand(){ brandMenu && brandMenu.classList.remove('open'); brandBtn && brandBtn.setAttribute('aria-expanded', 'false'); }
function setSurface(s){
  LS.set('lz.rd41.surface', s);
  paintBrand();
  if (s === 'code'){ $('#openLokiCode')?.click(); }
  else { const cv = $('#codeView'); if (cv && cv.classList.contains('active')) $('#newChat')?.click(); }
  window.dispatchEvent(new CustomEvent('rd41:surface', { detail: s }));
}
function paintBrand(){
  if (brandBtn) brandBtn.innerHTML = '<span>' + (surface() === 'code' ? 'LokiCode' : 'Lokidchats') + '</span><svg class="rd-chev" viewBox="0 0 12 12" width="12" height="12"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  if (brandMenu) $$('.rd-brand-opt', brandMenu).forEach(o => o.classList.toggle('sel', o.dataset.s === surface()));
}
const SVG = {
  newchat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  side: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>'
};
function buildSide(){
  if ($('#rdSide')) return;
  rdSide = document.createElement('aside'); rdSide.id = 'rdSide'; rdSide.className = 'rd-side'; rdSide.setAttribute('aria-label', 'Sidebar');
  rdSide.innerHTML = '<div class="rd-side-head"><div class="rd-brand-wrap"><button type="button" id="rdBrand" class="rd-brand" aria-haspopup="menu" aria-expanded="false"></button><div class="rd-brand-menu" role="menu"><button type="button" class="rd-brand-opt" data-s="chats" role="menuitem"><span>Lokidchats</span><small>Chat with Lokizenith</small></button><button type="button" class="rd-brand-opt" data-s="code" role="menuitem"><span>LokiCode</span><small>Code environments</small></button></div></div><button type="button" class="rd-icon" id="rdCollapse" aria-label="Close sidebar" title="Close sidebar">' + SVG.side + '</button></div>' +
    '<nav class="rd-nav" id="rdNav" aria-label="Main"><button type="button" class="rd-nav-btn" id="rdNewChat"><span class="rd-ic">' + SVG.newchat + '</span><span>New chat</span></button><button type="button" class="rd-nav-btn" id="rdMoreBtn"><span class="rd-ic">' + ICON.more + '</span><span>More</span></button><button type="button" class="rd-nav-btn" id="rdSpaceBtn"><span class="rd-ic">' + ICON.space + '</span><span>Space</span></button><button type="button" class="rd-nav-btn" id="rdImagesBtn"><span class="rd-ic">' + ICON.images + '</span><span>Images</span></button></nav>' +
    '<div class="rd-hist-head"><span>Chats</span><button type="button" class="rd-icon sm" id="rdSearchBtn" aria-label="Search chats" title="Search chats">' + SVG.search + '</button></div><div class="rd-hist-search" id="rdHistSearch" hidden></div><div class="rd-hist" id="rdHist"></div>';
  const app = $('#app') || document.body; app.insertBefore(rdSide, app.firstChild);
  brandBtn = $('#rdBrand', rdSide); brandMenu = $('.rd-brand-menu', rdSide);
  brandBtn.onclick = e => { e.stopPropagation(); const o = !brandMenu.classList.contains('open'); brandMenu.classList.toggle('open', o); brandBtn.setAttribute('aria-expanded', String(o)); };
  $$('.rd-brand-opt', brandMenu).forEach(o => o.onclick = e => { e.stopPropagation(); closeBrand(); if (o.dataset.s !== surface()) setSurface(o.dataset.s); });
  document.addEventListener('click', closeBrand);
  $('#rdNewChat').onclick = () => { closeSideMobile(); if (surface() === 'code') setSurface('chats'); $('#newChat')?.click(); };
  $('#rdMoreBtn').onclick = () => { closeSideMobile(); openMore(); };
  $('#rdSpaceBtn').onclick = () => { closeSideMobile(); window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'space' })); };
  $('#rdImagesBtn').onclick = () => { closeSideMobile(); window.dispatchEvent(new CustomEvent('rd41:open', { detail: 'images' })); };
  $('#rdCollapse').onclick = () => { if (innerWidth <= 820) closeSideMobile(); else document.body.classList.add('rd-side-closed'); };
  // move the live chat list (+ its search box) into the new sidebar; the app keeps rendering into #history by id
  const hist = $('#history'); if (hist) $('#rdHist').appendChild(hist);
  const sw = $('.sidebar .search-wrap'); if (sw) $('#rdHistSearch').appendChild(sw);
  $('#rdSearchBtn').onclick = () => { const b = $('#rdHistSearch'); b.hidden = !b.hidden; if (!b.hidden) b.querySelector('input')?.focus(); };
  const scrim = document.createElement('div'); scrim.className = 'rd-scrim'; scrim.onclick = closeSideMobile; document.body.appendChild(scrim);
  paintBrand();
}
function closeSideMobile(){ document.body.classList.remove('rd-side-open'); }
