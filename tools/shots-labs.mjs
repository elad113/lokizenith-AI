import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots/';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); localStorage.setItem('lz.model', 'stark'); } catch {} };
const usr = await login('rdadmin');
for (const mobile of [false, true]) {
  const o = await open({ token: usr, init, mobile, wait: 4500 });
  const p = o.page;
  for (const s of ['.lzsi-go', '.wn-x']) { const e = await p.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await p.waitForTimeout(250); } }
  const ids = await p.evaluate(() => (window.App && App.LABS || []).map(l => l.id));
  console.log('labs', ids.join(','));
  await p.evaluate(() => window.rd41Pages.openLabs()); await p.waitForTimeout(900);
  await p.screenshot({ path: out + 'v6-labs-' + (mobile ? 'phone' : 'desktop') + '.png' });
  for (const id of ids) {
    await p.evaluate(() => window.rd41Pages.close());
    const err = await p.evaluate(id => { try { App.openLab(id); return ''; } catch (e) { return String(e); } }, id);
    await p.waitForTimeout(1300);
    await p.screenshot({ path: out + 'v6-lab-' + id + '-' + (mobile ? 'phone' : 'desktop') + '.png' });
    await p.evaluate(() => { const x = document.querySelector('#labModal .modal-x, #labModal [data-close], #labModal .close'); if (x) x.click(); else { const m = document.querySelector('#labModal'); if (m) m.hidden = true; } });
    await p.waitForTimeout(400);
    if (err) console.log('ERR', id, err);
  }
  console.log('done', mobile, o.errs.filter(e => !/favicon/.test(e)).slice(0, 4).join(' | '));
  await o.b.close();
}
