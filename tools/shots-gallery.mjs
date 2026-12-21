import { open, login, BASE } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots/';
const adm = await login('rdadmin');
await fetch(BASE + '/api/admin/rd41/abuse/refillAll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + adm }, body: '{"confirm":true}' });
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); localStorage.setItem('lz.seenVersion', '3.1'); localStorage.removeItem('lz.rd41.ultron'); } catch {} };
for (const mobile of [false, true]) {
  const tag = mobile ? 'phone' : 'desktop';
  const { b, page, errs } = await open({ token: adm, init, mobile, wait: 4000 });
  if (!mobile) {
    await page.fill('#prompt', 'Create an image of a red apple on a rustic wooden table by a window'); await page.keyboard.press('Enter');
    for (let i = 0; i < 60; i++) { await page.waitForTimeout(1500); const n = await page.evaluate(() => document.querySelectorAll('#messages .msg.bot img').length); if (n) { await page.waitForTimeout(2500); break; } }
    await page.screenshot({ path: out + 'v10-image-created-' + tag + '.png' });
  }
  const stateImgs = await page.evaluate(() => { let n = 0; for (const c of (App.state.convs || [])) for (const m of (c.messages || [])) { n += (m.images || []).length; } return n; });
  await page.evaluate(() => window.rd41Pages.openImages()); await page.waitForTimeout(1500);
  const g = await page.evaluate(() => document.querySelectorAll('.rdp img').length);
  await page.screenshot({ path: out + 'v10-images-' + tag + '.png' });
  await page.evaluate(() => window.rd41Pages.openSpace()); await page.waitForTimeout(1200);
  await page.evaluate(() => { const t = [...document.querySelectorAll('.rdp button, .rdp [role=tab]')].find(x => /^\s*Images/.test(x.textContent || '')); if (t) t.click(); }); await page.waitForTimeout(800);
  const sp = await page.evaluate(() => document.querySelectorAll('.rdp img').length);
  await page.screenshot({ path: out + 'v10-space-images-' + tag + '.png' });
  console.log(tag, JSON.stringify({ stateImgs, galleryImgs: g, spaceImgs: sp }), errs.filter(e => !/favicon|WebSocket/.test(e)).slice(0, 2).join(' | '));
  await b.close();
}
