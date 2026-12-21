import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
const { b, page } = await open({ token: await login('rduser'), mobile: true, init, wait: 4000 });
for (const s of ['.lzsi-go', '.wn-x']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(300); } }
await page.click('#rdMenuBtn'); await page.waitForTimeout(600);
await page.evaluate(() => {
  const items = [...document.querySelectorAll('#rdSide *')].filter(e => /Who is Benja/i.test(e.textContent || ''));
  const hit = items[items.length - 1];
  (hit.closest('button, a, [role=button]') || hit).click();
});
await page.waitForTimeout(1200);
const btns = await page.evaluate(() => [...document.querySelectorAll('button')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.top < 80 && r.left > 300; }).map(b => b.id + '|' + b.className + '|' + (b.getAttribute('aria-label')||'')));
console.log(btns);
await page.click('#rdCollapse');
await page.waitForTimeout(800);
await page.screenshot({ path: out + '/v6-chat-netanyahu-phone.png' });
await b.close();
