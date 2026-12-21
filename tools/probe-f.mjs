import { open, login } from './lib.mjs';
const { b, page } = await open({ token: await login('rdadmin'), wait: 3500 });
const res = await page.evaluate(() => { const raw = '{"title":"Ohm\'s law","tex":"V = I \\\\cdot R","solveFor":"V","expr":"I*R","unit":"V","vars":[{"sym":"I","tex":"I","name":"Current","unit":"A","value":3},{"sym":"R","tex":"R","name":"Resistance","unit":"Ω","value":4}]}'; try { const el = LZDraw.formula(raw); return 'ok ' + el.querySelector('.lzf-res').textContent; } catch (e) { return 'ERR ' + e.message + ' ' + (e.stack || '').split('\n')[1]; } });
console.log(res);
const css = await page.evaluate(() => [...document.querySelectorAll('link[rel=stylesheet],script[src]')].map(e => e.href || e.src).filter(u => /rd41-pages|math-render|rd41-draw/.test(u)).join(' '));
console.log(css);
const sw = await page.evaluate(async () => navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations()).length : -1); console.log('sw', sw);
await b.close();
