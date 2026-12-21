import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
const { b, page } = await open({ token: await login('rduser'), mobile: true, init, wait: 4000 });
for (const s of ['.lzsi-go', '.wn-x']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(300); } }
await page.click('#rdMenuBtn'); await page.waitForTimeout(600);
const found = await page.evaluate(() => {
  const items = [...document.querySelectorAll('#rdSide *')].filter(e => /Who is Benja/i.test(e.textContent || ''));
  const hit = items[items.length - 1];
  if (!hit) return 'none';
  const btn = hit.closest('button, a, [role=button]') || hit;
  btn.click();
  return btn.tagName + '.' + btn.className;
});
await page.waitForTimeout(1800);
const has = await page.evaluate(() => /Netanyahu is/.test(document.querySelector('#messages')?.innerText || ''));
console.log('clicked', found, 'answer visible', has);
await page.screenshot({ path: out + '/v6-chat-netanyahu-phone.png' });
await b.close();
