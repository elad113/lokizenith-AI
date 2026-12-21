import { open, login } from './lib.mjs';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
const { b, page } = await open({ token: await login('rduser'), init, wait: 3500 });
await page.evaluate(() => { const it = [...document.querySelectorAll('#rdSide *')].filter(e => /Who is Benja/i.test(e.textContent || '')); const h = it[it.length - 1]; if (h) (h.closest('.h-item') || h).click(); });
await page.waitForTimeout(2000);
const o = await page.evaluate(() => {
  const d = e => e.tagName + '.' + [...e.classList].join('.');
  const out = []; let e = document.querySelector('.work-pill');
  while (e && e.id !== 'messages') { const cs = getComputedStyle(e); const b4 = getComputedStyle(e, '::before'), af = getComputedStyle(e, '::after');
    out.push(d(e) + ' | sh=' + cs.boxShadow.slice(0, 60) + ' | bg=' + cs.backgroundImage.slice(0, 50) + ' ' + cs.backgroundColor + ' | b4=' + b4.content + ' ' + b4.boxShadow.slice(0, 50) + ' ' + b4.backgroundImage.slice(0, 50) + ' | af=' + af.content + ' ' + af.boxShadow.slice(0, 40) + af.backgroundImage.slice(0, 40)); e = e.parentElement; }
  return out; });
console.log(o.join('\n'));
await page.evaluate(() => window.LZRD41.setSurface('code')); await page.waitForTimeout(2000);
const o2 = await page.evaluate(() => { const r = []; document.querySelectorAll('#codeView *').forEach(e => { const bb = e.getBoundingClientRect(); if (bb.height > 0 && bb.height <= 4 && bb.width > 300) r.push(e.tagName + '.' + [...e.classList].join('.') + ' ' + getComputedStyle(e).backgroundImage.slice(0, 60)); ['::before','::after'].forEach(p => { const c = getComputedStyle(e, p); if (c.content !== 'none' && /gradient/.test(c.backgroundImage) && parseFloat(c.height) <= 4) r.push(e.className + p + ' ' + c.backgroundImage.slice(0, 60)); }); }); return r.slice(0, 10); });
console.log(o2.join('\n'));
await b.close();