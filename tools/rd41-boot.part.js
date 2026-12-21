
/* ---------------- boot ---------------- */
async function loadFlags(){
  try { const r = await _fetch('/api/rd41/models'); if (r.ok){ const j = await r.json(); ultronOpen = !!(j && j.ultronOpen); paintBtn(); } } catch {}
}
function boot(){
  if (!html.classList.contains('rd41')) return; // classic theme keeps the old shell untouched
  document.body.classList.add('rd41-shell');
  buildSide(); buildTop(); buildPicker(); buildMore(); buildHello();
  if (curModel() === 'ultron') document.body.classList.add('rd-ultron');
  const mn = $('#modelName'); if (mn) new MutationObserver(paintBtn).observe(mn, { childList: true, characterData: true, subtree: true });
  ['#userTopChip', '#guestAuthBtns', '#adminPanelBtn'].forEach(s => { const e = $(s); if (e) new MutationObserver(paintAuth).observe(e, { attributes: true, attributeFilter: ['hidden'] }); });
  window.addEventListener('lz:auth', () => { paintAuth(); paintBtn(); loadFlags(); });
  setInterval(() => { paintBtn(); paintAuth(); }, 3000);
  paintAuth(); loadFlags();
}
window.LZRD41 = { openMore, closeMore, setSurface, pickModel, pickThink, pickLen, curModel, curThink, curLen, autoLevel, autoLen, isAdmin };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 0)); else setTimeout(boot, 0);
})();
