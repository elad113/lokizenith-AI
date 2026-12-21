import { open, login } from './lib.mjs';
import fs from 'fs';
const adm = await login('rdadmin');
for (const mobile of [false, true]) {
  const { b, page, errs } = await open({ token: adm, mobile, wait: 4000, init: () => { try { localStorage.setItem('lz.rd41.surface','chats'); } catch {} } });
  const info = await page.evaluate(() => {
    const txt = document.body.innerText;
    const wn = document.querySelector('.whatsnew');
    const boot = document.querySelector('#lzBoot');
    const intro = document.querySelector('#starkIntro, .stark-intro');
    const bubbles = [...document.querySelectorAll('.msg .bubble, .msg .bubble-col, .work')].slice(0, 12).map(el => {
      const cs = getComputedStyle(el);
      return { cls: el.className, bg: cs.backgroundColor, border: cs.border, text: (el.innerText||'').slice(0,80) };
    });
    return {
      wn: wn ? !wn.hidden : false,
      boot: boot ? (!boot.hidden && getComputedStyle(boot).display !== 'none') : false,
      intro: !!intro,
      hasHello: /Hello! I'm/.test(txt),
      title: document.title,
      bubbles,
      snippet: txt.slice(0, 300),
    };
  });
  const name = mobile ? 'phone' : 'desktop';
  await page.screenshot({ path: `/tmp/lztest-shot/now-${name}.png` });
  console.log(name, JSON.stringify(info).slice(0, 1500));
  console.log('errs', errs.slice(0, 8));
  await b.close();
}
