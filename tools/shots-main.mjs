
import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots';
const tag = process.argv[2] || 'v1';
async function dismiss(page){
  for (const s of ['.lzsi-go', '.wn-x', '#adminBcastOkBtn', '#adminNoticeOkBtn']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(400); } }
}
const runs = [
  { who: 'rdadmin', name: 'home-desktop-admin' },
  { who: null, name: 'home-desktop-guest' },
  { who: 'rduser', name: 'home-mobile-user', mobile: true },
  { who: null, name: 'home-mobile-guest', mobile: true },
];
const allErrs = [];
for (const r of runs) {
  const token = r.who ? await login(r.who) : null;
  const { b, page, errs } = await open({ token, mobile: r.mobile, init: () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); } catch {} } });
  await dismiss(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: out + '/' + tag + '-' + r.name + '.png' });
  if (!r.mobile) {
    await page.click('#rdModelBtn'); await page.waitForTimeout(350);
    await page.screenshot({ path: out + '/' + tag + '-' + r.name + '-picker.png' });
    await page.click('#rdPicker .rd-row >> nth=0'); await page.waitForTimeout(350);
    await page.screenshot({ path: out + '/' + tag + '-' + r.name + '-models.png' });
    await page.keyboard.press('Escape');
    if (r.who === 'rdadmin') { await page.click('#rdMoreBtn'); await page.waitForTimeout(700); await page.screenshot({ path: out + '/' + tag + '-' + r.name + '-more.png' }); await page.keyboard.press('Escape'); }
  } else {
    const mb = await page.$('#rdMenuBtn'); if (mb) { await mb.click(); await page.waitForTimeout(500); await page.screenshot({ path: out + '/' + tag + '-' + r.name + '-sidebar.png' }); }
  }
  allErrs.push(r.name + ': ' + [...new Set(errs)].slice(0, 8).join(' || '));
  await b.close();
}
console.log(allErrs.join('\n'));
