import { open, login } from './lib.mjs';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.wn.seen', '3.1'); } catch {} };
const { b, page } = await open({ token: await login('rduser'), init, mobile: true, wait: 3500 });
await page.evaluate(() => document.querySelector('#openLessons') && document.querySelector('#openLessons').click()); await page.waitForTimeout(2500);
const info = await page.evaluate(() => { const out = []; const find = (txt) => [...document.querySelectorAll('button')].find(x => (x.textContent || '').trim().startsWith(txt)); for (const t of ['Test (4', 'Guided Steps', 'Science']) { let e = find(t); const chain = []; while (e && chain.length < 4) { const cs = getComputedStyle(e); chain.push((e.className || e.tagName) + ' [' + cs.display + ' ' + cs.flexWrap + ' ' + cs.overflowX + ' ' + cs.position + ' top=' + Math.round(e.getBoundingClientRect().top) + ']'); e = e.parentElement; } out.push(t + ' :: ' + chain.join(' < ')); } return out; });
console.log(info.join('\n'));
await b.close();
