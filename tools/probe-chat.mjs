import { open, login } from './lib.mjs';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
const { b, page } = await open({ token: await login('rduser'), init, wait: 4000 });
for (const s of ['.lzsi-go', '.wn-x']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(300); } }
await page.evaluate(() => { const items = [...document.querySelectorAll('#rdSide *')].filter(e => /Who is Benja/i.test(e.textContent || '')); const hit = items[items.length - 1]; if (hit) (hit.closest('button, a, [role=button]') || hit).click(); });
await page.waitForTimeout(2000);
const info = await page.evaluate(() => {
  const d = e => e ? (e.tagName + '.' + [...e.classList].join('.') + '#' + e.id) : null;
  const o = {};
  const st = [...document.querySelectorAll('#messages *')].filter(e => /^\s*4 steps/i.test(e.textContent || '') && e.children.length < 4).slice(0, 3);
  o.steps = st.map(e => { const cs = getComputedStyle(e); return d(e) + ' bg=' + cs.backgroundColor + ' bgi=' + cs.backgroundImage.slice(0, 80) + ' c=' + cs.color + ' bd=' + cs.borderColor + ' parent=' + d(e.parentElement) + ' pbg=' + getComputedStyle(e.parentElement).backgroundColor + ' gp=' + d(e.parentElement.parentElement); });
  const ic = [...document.querySelectorAll('#rdHist svg, #rdHist i, #rdHist span')].slice(0, 6).map(e => d(e) + ' c=' + getComputedStyle(e).color + ' fill=' + getComputedStyle(e).fill + ' bg=' + getComputedStyle(e).backgroundColor);
  o.hist = ic;
  o.hist0 = document.querySelector('#rdHist') ? document.querySelector('#rdHist').innerHTML.slice(0, 700) : null;
  const f = document.querySelector('.lz-ifig'); o.fig = f ? [f.outerHTML.slice(0, 300), f.style.cssText, f.getBoundingClientRect().height] : null;
  const m = document.querySelector('#messages'); const u = document.querySelector('.msg.user'); const top = document.querySelector('#rdTop');
  o.layout = { msgsTop: m && m.getBoundingClientRect().top, scrollTop: m && m.scrollTop, userTop: u && u.getBoundingClientRect().top, topBottom: top && top.getBoundingClientRect().bottom, msgsPad: m && getComputedStyle(m).paddingTop, scroller: d(m && m.parentElement), ov: m && getComputedStyle(m).overflowY, pov: m && getComputedStyle(m.parentElement).overflowY };
  return o;
});
console.log(JSON.stringify(info, null, 1));
await b.close();
