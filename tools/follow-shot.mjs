import { open, login } from './lib.mjs';
const adm = await login('rdadmin');
for (const mobile of [false, true]) {
  const { b, page } = await open({ token: adm, mobile, wait: 4000, init: () => { try { localStorage.setItem('lz.rd41.surface', 'chats'); localStorage.setItem('lz.wn.seen', '3.1'); } catch {} } });
  const intro = await page.evaluate(() => !!document.querySelector('.lzsi-ov'));
  const names = await page.evaluate(() => [...document.querySelectorAll('button, a, [role=button]')].map(e => (e.innerText||'').trim().replace(/\s+/g,' ')).filter(t => /2 kg|physics|Solve 2x/i.test(t)).slice(0, 8));
  console.log(mobile?'phone':'desktop', 'intro', intro, 'names', JSON.stringify(names));
  const item = page.locator('text=/2 kg/i').first();
  if (await item.count()) {
    await item.click({ timeout: 4000 }).catch(e => console.log('click', e.message));
    await page.waitForTimeout(2000);
  }
  const n = await page.locator('.followup-wrap').count();
  console.log('followups', n);
  const fu = page.locator('.followup-wrap').last();
  if (n) {
    await fu.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    const styles = await fu.evaluate(el => {
      const chip = el.querySelector('.followup-chip');
      const cs = chip ? getComputedStyle(chip) : null;
      const ws = getComputedStyle(el);
      const chips = el.querySelector('.followup-chips');
      return {
        wrapBg: ws.backgroundColor, wrapBorder: ws.borderTopWidth + ' ' + ws.borderTopColor, wrapRadius: ws.borderRadius,
        chipsDisplay: chips ? getComputedStyle(chips).flexDirection : null,
        chipBg: cs && cs.backgroundColor, chipRadius: cs && cs.borderRadius, chipBorder: cs && cs.border,
        chipCount: el.querySelectorAll('.followup-chip').length,
        bwLinked: [...document.styleSheets].some(s => (s.href||'').includes('rd41-bw'))
      };
    });
    console.log(JSON.stringify(styles));
    await fu.screenshot({ path: `/tmp/lztest-shot/follow-${mobile?'phone':'desktop'}.png` });
  }
  await page.screenshot({ path: `/tmp/lztest-shot/chat-${mobile?'phone':'desktop'}.png` });
  await b.close();
}
