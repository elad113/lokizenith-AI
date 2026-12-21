import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
async function dismiss(page){ for (const s of ['.lzsi-go', '.wn-x', '#adminBcastOkBtn', '#adminNoticeOkBtn', '.changelog-close']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(400); } } }
const { b, page, errs } = await open({ token: await login('rduser'), init, wait: 4000 });
await dismiss(page);
await page.click('#prompt');
await page.fill('#prompt', 'Who is Benjamin Netanyahu?');
await page.waitForTimeout(300);
const t0 = Date.now();
await page.keyboard.press('Enter');
let last = '', stable = 0;
for (let i = 0; i < 90; i++) {
  await page.waitForTimeout(1000);
  const txt = await page.evaluate(() => { const bots = [...document.querySelectorAll('#messages .msg.bot')]; const b = bots[bots.length - 1]; return b ? b.innerText.trim() : ''; });
  const busy = await page.evaluate(() => !!document.querySelector('#messages .msg.bot.busy, #messages .streaming'));
  if (txt && txt === last && !busy && txt.length > 40) stable++; else stable = 0;
  last = txt;
  if (stable >= 3) break;
}
console.log('elapsed_s', Math.round((Date.now() - t0) / 1000));
await dismiss(page);
await page.screenshot({ path: out + '/v6-chat-netanyahu-desktop.png' });
await page.screenshot({ path: out + '/v6-chat-netanyahu-desktop-full.png', fullPage: true });
console.log('ANSWER:\n' + last.slice(0, 2500));
console.log('errs', [...new Set(errs)].slice(0, 6).join(' || '));
await b.close();
