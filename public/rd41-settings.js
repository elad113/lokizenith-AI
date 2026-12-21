/* RD41 settings: SVG tab icons, clean header, design (new/classic) switch. Runs in both themes. */
(function(){
'use strict';
const html = document.documentElement;
const S = (p) => '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
const IC = {
  language: S('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.6 2.6 3.6 5.4 3.6 8.5s-1 5.9-3.6 8.5c-2.6-2.6-3.6-5.4-3.6-8.5S9.4 6.1 12 3.5z"/>'),
  appearance: S('<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.9 1.4-1.9-.5-1.2.3-2.4 1.6-2.4H17a3.5 3.5 0 0 0 3.5-3.5c0-5-3.8-9.2-8.5-9.2z"/><circle cx="7.8" cy="11" r="1.1"/><circle cx="10.5" cy="7.4" r="1.1"/><circle cx="15" cy="7.8" r="1.1"/>'),
  themes: S('<rect x="3.5" y="4" width="17" height="16" rx="3"/><path d="M3.5 9h17"/><path d="M8 13.5h4M8 16h7"/>'),
  performance: S('<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>'),
  behavior: S('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  voice: S('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/>'),
  personalization: S('<path d="m12 3 1.9 4.6L18.5 9l-4.6 1.9L12 15.5l-1.9-4.6L5.5 9l4.6-1.4z"/><path d="M18.5 15.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z"/>'),
  data: S('<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v6c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6"/><path d="M4.5 12v6c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-6"/>'),
  account: S('<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.6 4-5.3 7.5-5.3s6.3 1.7 7.5 5.3"/>'),
  privacy: S('<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><path d="M12 14.5v2.5"/>'),
  plugins: S('<path d="M9 3.5v5M15 3.5v5"/><path d="M6.5 8.5h11v3a5.5 5.5 0 0 1-11 0z"/><path d="M12 17v3.5"/>'),
  keys: S('<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2"/>'),
  location: S('<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>'),
  design: S('<path d="m14.5 5.5 4 4L9 19H5v-4z"/><path d="m12.5 7.5 4 4"/>'),
  gear: S('<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>')
};
function iconFor(title, sub){
  const t = (title || '').toLowerCase(), s = (sub || '').toLowerCase();
  if (/language/.test(t)) return IC.language;
  if (/appearance/.test(t)) return /accent|font size/.test(s) ? IC.themes : IC.appearance;
  if (/performance/.test(t)) return IC.performance;
  if (/behavior|behaviour/.test(t)) return IC.behavior;
  if (/voice/.test(t)) return IC.voice;
  if (/personal/.test(t)) return IC.personalization;
  if (/privacy/.test(t)) return IC.privacy;
  if (/^data/.test(t)) return IC.data;
  if (/account/.test(t)) return IC.account;
  if (/plugin/.test(t)) return IC.plugins;
  if (/api|key/.test(t)) return IC.keys;
  if (/locat/.test(t)) return IC.location;
  if (/design/.test(t)) return IC.design;
  return IC.gear;
}
const isNew = () => html.classList.contains('rd41');
function designRow(){
  const cur = isNew() ? 'new' : 'classic';
  const d = document.createElement('div');
  d.className = 'set-row rd-design-row'; d.id = 'rdDesignRow';
  d.innerHTML = '<div class="lbl"><b>Site design</b><small>New dark design, or the classic theme and animated background</small></div>' +
    '<div class="seg rd-design-seg"><button type="button" data-d="new" class="' + (cur === 'new' ? 'on' : '') + '">New dark</button><button type="button" data-d="classic" class="' + (cur === 'classic' ? 'on' : '') + '">Classic</button></div>';
  d.querySelectorAll('button').forEach(b => b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (b.dataset.d === cur) return;
    try { localStorage.setItem('lz.rd41.theme', b.dataset.d === 'classic' ? 'classic' : 'dark'); } catch {}
    location.reload();
  });
  return d;
}
function enhance(){
  const body = document.getElementById('settingsBody'); if (!body) return;
  body.querySelectorAll('.set-nav-btn').forEach(btn => {
    const ic = btn.querySelector('.set-nav-ic'); if (!ic || ic.dataset.rd) return;
    if (!isNew()) return; // classic theme keeps its original icons
    const b = btn.querySelector('.set-nav-txt b'), sm = btn.querySelector('.set-nav-txt small');
    ic.innerHTML = iconFor(b && b.textContent, sm && sm.textContent); ic.dataset.rd = '1';
  });
  // design switch at the top of the first Appearance page (works in both themes so classic users can come back)
  if (!body.querySelector('#rdDesignRow')){
    const navs = [...body.querySelectorAll('.set-nav-btn')];
    const idx = navs.findIndex(n => /appearance/i.test(n.textContent));
    const pages = body.querySelectorAll('.set-page');
    const pg = idx >= 0 ? pages[idx] : null;
    if (pg){ const sec = pg.querySelector('.set-sec') || pg; const first = sec.querySelector('.set-row'); first ? first.before(designRow()) : sec.prepend(designRow()); }
  }
  if (isNew()) body.querySelectorAll('.set-sec > h3, .set-sec > h4').forEach(h => { const t = h.textContent, c = t.replace(/^[\s\p{Extended_Pictographic}\uFE0F\u200D]+/u, ''); if (c !== t) h.textContent = c; });
  const h = document.querySelector('#settings .modal-head h2');
  if (h && isNew() && h.textContent.trim() !== 'Settings') h.textContent = 'Settings';
}
function enhanceAuth(){
  if (!isNew()) return;
  const card = document.querySelector('#authOverlay .lz-auth-card'); if (!card) return;
  const brand = card.querySelector('.lz-auth-brand');
  if (brand && !brand.querySelector('.rd-auth-word')){ const w = document.createElement('span'); w.className = 'rd-auth-word'; w.textContent = 'Lokichats'; brand.prepend(w); }
  const reg = document.getElementById('authTabRegister');
  const isReg = reg && reg.classList.contains('on');
  const h = document.getElementById('authHeading'), p = brand && brand.querySelector('p');
  const ht = isReg ? 'Create your account' : 'Welcome back';
  if (h && h.textContent !== ht) h.textContent = ht;
  const pt = isReg ? 'Free account · 25k tokens every 6 hours' : 'Log in to continue to Lokichats';
  if (p && p.textContent !== pt) p.textContent = pt;
  card.querySelectorAll('.lz-auth-foot span').forEach(sp => { const c = sp.textContent.replace(/^\s*✓\s*/, ''); if (c !== sp.textContent) sp.textContent = c; });
  const x = document.getElementById('authCloseBtn'); if (x && x.textContent.trim() === '✕') x.innerHTML = IC_X;
}
const IC_X = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
function boot(){
  const body = document.getElementById('settingsBody'); if (!body) return;
  new MutationObserver(() => { enhance(); }).observe(body, { childList: true, subtree: true });
  const m = document.getElementById('settings');
  if (m) new MutationObserver(enhance).observe(m, { attributes: true, attributeFilter: ['hidden'] });
  enhance();
  const ov = document.getElementById('authOverlay');
  if (ov){ new MutationObserver(enhanceAuth).observe(ov, { attributes: true, subtree: true, attributeFilter: ['class', 'hidden'] }); enhanceAuth(); }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
