import { open, login } from './lib.mjs';
const adm = await login('rdadmin');
const { b, page } = await open({ token: adm, wait: 3500, init: () => { try { localStorage.setItem('lz.rd41.surface','chats'); localStorage.setItem('lz.seenVersion','3.1'); } catch {} } });
const titles = await page.evaluate(() => [...document.querySelectorAll('.sb-item, .chat-item, [data-conv], .conv')].slice(0, 30).map(el => (el.innerText||'').replace(/\n/g,' | ').slice(0,80) + ' :: ' + el.className));
console.log('items', titles.length);
console.log(titles.slice(0, 15).join('\n'));
const side = page.locator('text=/hello|solve|momentum|2 kg/i').first();
// click first chat in sidebar list
const clicked = await page.evaluate(() => {
  const nodes = [...document.querySelectorAll('button, a, div')].filter(el => /2 kg|Solve|momentum/i.test(el.innerText||'') && el.innerText.length < 80);
  const el = nodes.find(n => n.closest('aside, .sidebar, #rdSide, nav')) || nodes[0];
  if (!el) return null;
  el.click();
  return (el.innerText||'').slice(0,60);
});
console.log('clicked', clicked);
await page.waitForTimeout(1500);
await page.screenshot({ path: '/tmp/lztest-shot/chat-now-desktop.png', fullPage: false });
const info = await page.evaluate(() => {
  const msgs = [...document.querySelectorAll('.msg')].map(m => {
    const bubble = m.querySelector('.bubble');
    const col = m.querySelector('.bubble-col');
    const bcs = bubble ? getComputedStyle(bubble) : null;
    const ccs = col ? getComputedStyle(col) : null;
    const mcs = getComputedStyle(m);
    return {
      role: m.className,
      text: (m.innerText||'').replace(/\s+/g,' ').slice(0,140),
      msgBg: mcs.backgroundColor,
      bubbleBg: bcs && bcs.backgroundColor,
      bubbleBorder: bcs && bcs.border,
      colBg: ccs && ccs.backgroundColor,
      colBorder: ccs && ccs.border,
    };
  });
  const work = [...document.querySelectorAll('.work, .work-head, .work-pill')].map(el => ({cls: el.className, bg: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).border, text: (el.innerText||'').slice(0,60)}));
  return { msgs, work, raw: /\\cdot|\\frac|\*\*/.test(document.querySelector('#messages')?.innerText || '') };
});
console.log(JSON.stringify(info, null, 1).slice(0, 4000));
await b.close();

const g = await open({ mobile: true, wait: 3500, init: () => { try { localStorage.setItem('lz.seenVersion','3.1'); } catch {} } });
await g.page.screenshot({ path: '/tmp/lztest-shot/guest-phone-now.png' });
const guest = await g.page.evaluate(() => {
  const login = document.querySelector('#rdLogin');
  const model = document.querySelector('#rdModelBtn, .rd-model, [class*=model]');
  const r = login ? login.getBoundingClientRect() : null;
  return { loginText: login && login.innerText, loginW: r && r.width, loginH: r && r.height, whiteSpace: login && getComputedStyle(login).whiteSpace };
});
console.log('guest', JSON.stringify(guest));
await g.b.close();
