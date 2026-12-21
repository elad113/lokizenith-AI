import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
async function dismiss(page){ for (const s of ['.lzsi-go', '.wn-x', '#adminBcastOkBtn', '#adminNoticeOkBtn']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(400); } } }
const clickRow = (page, title) => page.evaluate((t) => { const r = [...document.querySelectorAll('#rdPicker .rd-row')].find(x => x.innerText.includes(t)); if (!r) throw new Error('no row ' + t); r.click(); }, title);
for (const [name, mobile] of [['desktop', false], ['phone', true]]) {
  const { b, page, errs } = await open({ token: await login(mobile ? 'rduser' : 'rdadmin'), mobile, init });
  await dismiss(page);
  await page.click('#rdModelBtn'); await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/v5-picker-${name}.png` });
  await clickRow(page, 'Thinking'); await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/v5-thinking-${name}.png` });
  console.log(name, 'thinking options:', await page.$$eval('#rdPicker .rd-row', rs => rs.map(r => r.innerText.replace(/\n/g, ' | '))));
  await page.click('#rdPicker .rd-pop-back'); await page.waitForTimeout(300);
  await clickRow(page, 'Answer length'); await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/v5-length-${name}.png` });
  console.log(name, 'length options:', await page.$$eval('#rdPicker .rd-row', rs => rs.map(r => r.innerText.replace(/\n/g, ' | '))));
  console.log(name, 'errs', [...new Set(errs)].slice(0, 4).join(' || '));
  await b.close();
}
