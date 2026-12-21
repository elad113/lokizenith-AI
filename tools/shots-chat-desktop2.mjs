import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
const { b, page } = await open({ token: await login('rduser'), init, wait: 4000 });
for (const s of ['.lzsi-go', '.wn-x']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(300); } }
await page.evaluate(() => {
  const items = [...document.querySelectorAll('#rdSide *')].filter(e => /Who is Benja/i.test(e.textContent || ''));
  const hit = items[items.length - 1];
  if (hit) (hit.closest('button, a, [role=button]') || hit).click();
});
await page.waitForTimeout(1800);
console.log('answer', await page.evaluate(() => /Netanyahu is/.test(document.querySelector('#messages')?.innerText || '')));
await page.screenshot({ path: out + '/v6-chat-netanyahu-desktop-now.png' });
await b.close();
