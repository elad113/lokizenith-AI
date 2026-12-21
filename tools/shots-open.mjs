import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots/';
const tok = await login('rduser');
for (const mobile of [false, true]) for (const who of ['guest', 'user']) {
  const { b, page, errs } = await open({ token: who === 'user' ? tok : undefined, mobile, wait: 1200 });
  const st = await page.evaluate(() => ({ boot: (() => { const e = document.getElementById('lzBoot'); return !!e && getComputedStyle(e).display !== 'none' && !e.hidden; })(), intro: !!document.querySelector('.lzsi-ov'), booting: document.documentElement.classList.contains('lz-booting') }));
  const f = out + 'v9-open-' + who + '-' + (mobile ? 'phone' : 'desktop') + '.png'; await page.screenshot({ path: f });
  console.log(f, JSON.stringify(st), errs.filter(e => !/favicon|WebSocket/.test(e)).slice(0, 2).join(' | '));
  await b.close();
}
