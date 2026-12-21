import { open, login } from './lib.mjs';
const adm = await login('rdadmin');
const { b, page } = await open({ token: adm, wait: 3500, init: () => { try { localStorage.setItem('lz.rd41.surface', 'chats'); localStorage.setItem('lz.wn.seen', '3.1'); } catch {} } });
const item = page.locator('.chat-item, [class*=chat]').filter({ hasText: /2 kg/i }).first();
const side = page.getByText(/2 kg b/i).first();
if (await side.count()) { await side.click().catch(()=>{}); await page.waitForTimeout(1500); }
const info = await page.evaluate(() => {
  const wrap = [...document.querySelectorAll('.followup-wrap')].pop();
  if (!wrap) return { none: true, text: document.body.innerText.slice(0,200) };
  const rows = [];
  const els = [wrap, ...wrap.querySelectorAll('*')];
  for (const el of els.slice(0, 30)) {
    const cs = getComputedStyle(el);
    const before = getComputedStyle(el, '::before');
    const after = getComputedStyle(el, '::after');
    rows.push({
      tag: el.tagName, cls: String(el.className).slice(0,80),
      bg: cs.backgroundColor, bgi: cs.backgroundImage.slice(0,60), radius: cs.borderRadius, border: cs.border,
      beforeBg: before.backgroundColor, beforeContent: before.content,
      afterBg: after.backgroundColor
    });
  }
  // parents
  const parents = [];
  let p = wrap.parentElement;
  for (let i=0; i<5 && p; i++) {
    const cs = getComputedStyle(p);
    parents.push({ tag: p.tagName, cls: String(p.className).slice(0,80), bg: cs.backgroundColor, radius: cs.borderRadius });
    p = p.parentElement;
  }
  return { rows, parents, html: wrap.outerHTML.slice(0, 1500) };
});
console.log(JSON.stringify(info, null, 1));
await b.close();
