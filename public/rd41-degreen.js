/* RD41: removes leftover green (hard-coded colors in old pages) from anything visible, in the new design only. */
(function(){
'use strict';
const html = document.documentElement;
if (!html.classList.contains('rd41')) return;
const RX = /rgba?\(([^)]+)\)/g;
function isGreen(r, g, b){
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mx - mn < 8 || g < r) return false;
  let h; const d = mx - mn;
  if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return h >= 70 && h <= 185;
}
function hasGreen(str){
  if (!str || str === 'none') return false;
  let m; RX.lastIndex = 0;
  while ((m = RX.exec(str))){ const p = m[1].split(/[ ,\/]+/).map(Number); if (p.length >= 3 && (p[3] === undefined || p[3] > 0.04) && isGreen(p[0], p[1], p[2])) return true; }
  return false;
}
function alphaOf(str){ const m = /rgba?\(([^)]+)\)/.exec(str || ''); if (!m) return 1; const p = m[1].split(/[ ,\/]+/).map(Number); return p[3] === undefined ? 1 : p[3]; }
function fix(el){
  if (el.closest && el.closest('.rd-keep-color, .lz-google-btn, .a2-av, .bg-lib-preview, canvas, video, img')) return;
  const cs = getComputedStyle(el), st = el.style;
  if (hasGreen(cs.color)) st.setProperty('color', '#e5e5e5', 'important');
  if (hasGreen(cs.backgroundColor)){ const a = alphaOf(cs.backgroundColor); st.setProperty('background-color', a < .5 ? 'rgba(255,255,255,.07)' : '#262626', 'important'); if (a >= .5 && hasGreen(cs.color) === false) st.setProperty('color', '#f5f5f5', 'important'); }
  if (hasGreen(cs.backgroundImage)){ st.setProperty('background-image', 'none', 'important'); if (!cs.backgroundColor || alphaOf(cs.backgroundColor) < .1 || hasGreen(cs.backgroundColor)) st.setProperty('background-color', '#1f1f1f', 'important'); }
  for (const side of ['Top', 'Right', 'Bottom', 'Left']) if (hasGreen(cs['border' + side + 'Color']) && parseFloat(cs['border' + side + 'Width']) > 0) st.setProperty('border-' + side.toLowerCase() + '-color', 'rgba(255,255,255,.14)', 'important');
  if (hasGreen(cs.outlineColor) && parseFloat(cs.outlineWidth) > 0) st.setProperty('outline-color', 'rgba(255,255,255,.3)', 'important');
  if (hasGreen(cs.boxShadow)) st.setProperty('box-shadow', 'none', 'important');
  if (hasGreen(cs.textShadow)) st.setProperty('text-shadow', 'none', 'important');
  if (cs.webkitTextFillColor && hasGreen(cs.webkitTextFillColor)) st.setProperty('-webkit-text-fill-color', '#e5e5e5', 'important');
  if (el instanceof SVGElement){ if (hasGreen(cs.fill)) st.setProperty('fill', '#e5e5e5', 'important'); if (hasGreen(cs.stroke)) st.setProperty('stroke', '#e5e5e5', 'important'); const sc = el.getAttribute('stop-color'); if (sc && el.tagName.toLowerCase() === 'stop') el.setAttribute('stop-color', '#d4d4d4'); }
  if (hasGreen(cs.accentColor)) st.setProperty('accent-color', '#e5e5e5', 'important');
}
function scan(root){
  if (!root || !root.getBoundingClientRect) return;
  const r = root.getBoundingClientRect(); if (!r.width || !r.height) return;
  fix(root); root.querySelectorAll('*').forEach(fix);
  ['::before', '::after'].forEach(() => {}); // pseudo elements are handled in CSS
}
const ROOTS = '#settings:not([hidden]), .whatsnew, #lzA2:not([hidden]), .modal:not([hidden]), #authOverlay:not([hidden]), #codeView.active, .rd-more, .view.active, [class*=overlay]:not([hidden]), .lab-modal:not([hidden]), #messages';
let busy = false, pending = false;
function run(){
  if (busy){ pending = true; return; } busy = true;
  requestAnimationFrame(() => { try { document.querySelectorAll(ROOTS).forEach(scan); } catch(_){} busy = false; if (pending){ pending = false; setTimeout(run, 120); } });
}
let t = 0;
const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(run, 160); });
function boot(){ mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] }); run(); }
window.rd41Degreen = run;
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
