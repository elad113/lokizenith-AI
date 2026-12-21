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
await page.waitForTimeout(1500);
const close = await page.$('#rdSide .rd-close, #rdSideClose, #rdSide [aria-label="Close"]');
if (close && await close.isVisible().catch(() => false)) await close.click();
else await page.keyboard.press('Escape');
await page.waitForTimeout(700);
const sideOpen = await page.evaluate(() => { const s = document.querySelector('#rdSide'); return s ? getComputedStyle(s).transform + ' ' + s.className : 'none'; });
console.log('side', sideOpen);
await page.screenshot({ path: out + '/v6-chat-netanyahu-phone.png' });
await b.close();
