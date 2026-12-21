import { open, login } from './lib.mjs';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
const o = await open({ token: await login('rduser'), init, mobile: true, wait: 3500 });
await o.page.evaluate(() => document.querySelector('#openLessons').click()); await o.page.waitForTimeout(2500);
const info = await o.page.evaluate(() => { const out = []; const q = s => [...document.querySelectorAll(s)];
  for (const e of q('#lessonsView *')) { const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); if (r.height < 20 || r.width < 200) continue; if (!/ls-/.test(e.className)) continue; if (['absolute','fixed','sticky'].includes(cs.position) || /ls-(tools|topics|subjects|ws-hero|main|v|qtray)/.test(e.className)) out.push(String(e.className).slice(0,50) + ' pos=' + cs.position + ' top=' + Math.round(r.top) + ' h=' + Math.round(r.height) + ' z=' + cs.zIndex + ' w=' + Math.round(r.width)); }
  return out.slice(0, 30); });
console.log(info.join('\n')); await o.b.close();