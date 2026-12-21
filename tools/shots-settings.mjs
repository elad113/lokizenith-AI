import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots/';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); } catch {} };
const slug = s => s.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
const log = [];
{
  const { b, page, errs } = await open({ token: await login('rdadmin'), init });
  await page.click('#rdSettingsBtn'); await page.waitForTimeout(900);
  await page.screenshot({ path: out + 'v6-settings-desktop.png' });
  const titles = await page.$$eval('#settingsBody .set-nav-btn .set-nav-txt b', a => a.map(x => x.textContent.trim()));
  const seen = {};
  for (let i = 0; i < titles.length; i++) {
    let s = slug(titles[i]); seen[s] = (seen[s] || 0) + 1; if (seen[s] > 1) s += '-' + seen[s];
    await page.click('#settingsBody .set-nav-btn >> nth=' + i); await page.waitForTimeout(350);
    await page.screenshot({ path: out + 'v6-settings-desktop-' + s + '.png' });
  }
  log.push('tabs: ' + titles.join(', '));
  log.push('emoji icons left: ' + await page.$$eval('#settingsBody .set-nav-ic', a => a.filter(x => !x.querySelector('svg')).length));
  log.push('design row: ' + await page.$$eval('#rdDesignRow', a => a.length));
  log.push('desktop errs: ' + [...new Set(errs)].slice(0, 5).join(' || '));
  await b.close();
}
{
  const { b, page, errs } = await open({ token: await login('rduser'), mobile: true, init });
  await page.click('#rdMenuBtn'); await page.waitForTimeout(400); await page.click('#rdSettingsBtn'); await page.waitForTimeout(900);
  await page.screenshot({ path: out + 'v6-settings-phone.png' });
  for (const [n, re] of [['appearance', /^Appearance$/], ['voice', /^Voice$/], ['account', /^Account$/]]) {
    const idx = await page.$$eval('#settingsBody .set-nav-btn .set-nav-txt b', (a, src) => a.findIndex(x => new RegExp(src).test(x.textContent.trim())), re.source);
    if (idx >= 0) { await page.click('#settingsBody .set-nav-btn >> nth=' + idx); await page.waitForTimeout(350); await page.screenshot({ path: out + 'v6-settings-phone-' + n + '.png' }); }
  }
  await page.click('#settings [data-close]').catch(() => {}); await page.waitForTimeout(400);
  await page.click('#rdModelBtn'); await page.waitForTimeout(400); await page.screenshot({ path: out + 'v6-picker-phone.png' });
  await page.click('#rdPicker .rd-row >> nth=2'); await page.waitForTimeout(400); await page.screenshot({ path: out + 'v6-picker-phone-length.png' });
  log.push('phone errs: ' + [...new Set(errs)].slice(0, 5).join(' || '));
  await b.close();
}
console.log(log.join('\n'));
