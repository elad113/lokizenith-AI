import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots/';
const initSeen = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); } catch {} };
const initNew = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.removeItem('lz.seenVersion'); } catch {} };
const log = [];
const close = async page => { await page.keyboard.press('Escape'); await page.click('.modal:not([hidden]) [data-close]').catch(() => {}); await page.waitForTimeout(300); };
for (const mobile of [false, true]) {
  const dev = mobile ? 'phone' : 'desktop';
  // whats new popup
  { const { b, page } = await open({ token: await login('rduser'), mobile, init: initNew, wait: 6500 });
    await page.screenshot({ path: out + 'v6-whatsnew-' + dev + '.png' });
    log.push(dev + ' whatsnew present=' + await page.$$eval('.whatsnew', a => a.length));
    await page.evaluate(() => { const b = document.getElementById('openChangelog'); if (b) b.click(); }); await page.waitForTimeout(1200);
    await page.screenshot({ path: out + 'v6-changelog-' + dev + '.png' });
    log.push(dev + ' changelog open=' + await page.$$eval('#changelogModal:not([hidden])', a => a.length));
    await close(page);
    // settings account tab
    if (mobile) { await page.click('#rdMenuBtn'); await page.waitForTimeout(300); }
    await page.click('#rdSettingsBtn'); await page.waitForTimeout(800);
    const idx = await page.$$eval('#settingsBody .set-nav-btn .set-nav-txt b', a => a.findIndex(x => x.textContent.trim() === 'Account'));
    if (idx >= 0) { await page.click('#settingsBody .set-nav-btn >> nth=' + idx); await page.waitForTimeout(600); await page.screenshot({ path: out + 'v6-settings-' + dev + '-account.png' }); }
    await b.close(); }
  // auth
  { const { b, page } = await open({ mobile, init: initSeen });
    await page.evaluate(() => window.LZAuth && LZAuth.openAuth && LZAuth.openAuth('register')); await page.waitForTimeout(700);
    await page.screenshot({ path: out + 'v6-auth-' + dev + '.png' });
    await page.click('#authTabLogin').catch(() => {}); await page.waitForTimeout(400);
    await page.screenshot({ path: out + 'v6-auth-' + dev + '-login.png' });
    await b.close(); }
}
console.log(log.join('\n'));
