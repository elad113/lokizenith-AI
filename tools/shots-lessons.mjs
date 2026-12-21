import { open, login } from './lib.mjs';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); localStorage.setItem('lz.seenVersion', '3.1'); } catch {} };
const o = await open({ token: await login('rduser'), init, mobile: true, wait: 3500 });
await o.page.evaluate(() => document.querySelector('#openLessons').click()); await o.page.waitForTimeout(2500);
const over = await o.page.evaluate(() => { const W = innerWidth; return [...document.querySelectorAll('#lessonsView *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > W + 1 && getComputedStyle(e).visibility !== 'hidden'; }).slice(0, 8).map(e => e.tagName + '.' + String(e.className).slice(0, 40) + ' r=' + Math.round(e.getBoundingClientRect().right)); });
await o.page.screenshot({ path: '/workspace/lokizenith-redesign/shots/v11-lessons-phone.png' });
console.log('overflow', JSON.stringify(over)); await o.b.close();
