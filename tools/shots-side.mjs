import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots';
const tag = process.argv[2] || 'v5';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
async function dismiss(page){ for (const s of ['.lzsi-go', '.wn-x', '#adminBcastOkBtn', '#adminNoticeOkBtn']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(400); } } }
const shot = (page, n, full) => page.screenshot({ path: out + '/' + tag + '-' + n + '.png', fullPage: !!full });
const log = [];
// desktop admin
{
  const { b, page, errs } = await open({ token: await login('rdadmin'), init });
  await dismiss(page); await page.waitForTimeout(500);
  log.push('desktop device=' + await page.evaluate(() => document.documentElement.dataset.device));
  await shot(page, 'sidebar-desktop');
  await page.click('#rdBrand'); await page.waitForTimeout(350); await shot(page, 'sidebar-desktop-brandmenu');
  await page.click('.rd-brand-opt[data-s=code]'); await page.waitForTimeout(1500); await dismiss(page); await shot(page, 'sidebar-desktop-lokicode');
  log.push('brand after switch=' + await page.$eval('#rdBrand', e => e.innerText.trim()));
  await page.click('#rdBrand'); await page.waitForTimeout(300); await page.click('.rd-brand-opt[data-s=chats]'); await page.waitForTimeout(1200);
  log.push('brand after back=' + await page.$eval('#rdBrand', e => e.innerText.trim()));
  await page.click('#rdSettingsBtn'); await page.waitForTimeout(900); await shot(page, 'sidebar-desktop-settings-opened'); await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  log.push('settings visible=' + await page.evaluate(() => { const m = document.querySelector('#settingsModal, .settings-modal, #settingsOverlay, [id*=ettings][class*=open], [id*=ettings].show'); return m ? (m.id || m.className) : 'none-found'; }));
  await page.click('#rdCollapse'); await page.waitForTimeout(400); await shot(page, 'sidebar-desktop-collapsed');
  await page.click('#rdMenuBtn'); await page.waitForTimeout(400);
  await page.click('#rdMoreBtn'); await page.waitForTimeout(700); await shot(page, 'more-desktop'); await shot(page, 'more-desktop-full', true);
  await page.fill('#rdMore input', 'lo'); await page.waitForTimeout(300); await shot(page, 'more-desktop-search');
  log.push('desktop errs: ' + [...new Set(errs)].slice(0, 6).join(' || '));
  await b.close();
}
// phone user
{
  const { b, page, errs } = await open({ token: await login('rduser'), mobile: true, init });
  await dismiss(page); await page.waitForTimeout(500);
  log.push('phone device=' + await page.evaluate(() => document.documentElement.dataset.device));
  await page.click('#rdMenuBtn'); await page.waitForTimeout(500); await shot(page, 'sidebar-phone');
  await page.click('#rdBrand'); await page.waitForTimeout(350); await shot(page, 'sidebar-phone-brandmenu');
  await page.click('#rdBrand'); await page.waitForTimeout(250);
  await page.click('#rdMoreBtn'); await page.waitForTimeout(700); await shot(page, 'more-phone'); await shot(page, 'more-phone-full', true);
  log.push('phone errs: ' + [...new Set(errs)].slice(0, 6).join(' || '));
  await b.close();
}
// tablet-ish touch device at 1000px (UA detection test)
{
  const { b, page } = await open({ token: await login('rduser'), init });
  await page.setViewportSize({ width: 600, height: 900 }); await page.waitForTimeout(500);
  log.push('resize 600 device=' + await page.evaluate(() => document.documentElement.dataset.device));
  await page.setViewportSize({ width: 1300, height: 900 }); await page.waitForTimeout(500);
  log.push('resize 1300 device=' + await page.evaluate(() => document.documentElement.dataset.device));
  await b.close();
}
console.log(log.join('\n'));
