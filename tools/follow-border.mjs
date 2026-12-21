import { open, login } from './lib.mjs';
const adm = await login('rdadmin');
const { b, page } = await open({ token: adm, wait: 3000, init: () => { try { localStorage.setItem('lz.rd41.surface','chats'); localStorage.setItem('lz.wn.seen','3.1'); } catch {} } });
const side = page.getByText(/2 kg b/i).first();
if (await side.count()) { await side.click({force:true}).catch(()=>{}); await page.waitForTimeout(1200); }
const r = await page.evaluate(() => {
  const chips = document.querySelector('.followup-chips');
  if (!chips) return null;
  const cs = getComputedStyle(chips);
  return { border: cs.border, outline: cs.outline, shadow: cs.boxShadow, bg: cs.backgroundColor, width: chips.getBoundingClientRect().width };
});
console.log(JSON.stringify(r));
await b.close();
