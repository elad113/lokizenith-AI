import { open, login } from './lib.mjs';
const adm = await login('rdadmin');
const { b, page } = await open({ token: adm, wait: 3000, init: () => { try { localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} } });
const r = await page.evaluate(() => ({
  cls: document.documentElement.className,
  bw: [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.getAttribute('href')).filter(h => /rd41|bw/.test(h)),
  sheets: [...document.styleSheets].map(s => s.href).filter(Boolean).map(h => h.split('/').pop())
}));
console.log(JSON.stringify(r, null, 1));
await b.close();
