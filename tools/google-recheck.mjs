import { open } from './lib.mjs';
const { b, page } = await open({ wait: 2500, init: () => { try { localStorage.setItem('lz.seenVersion','3.1'); } catch {} } });
// open create account
const signup = page.locator('#rdSignup');
if (await signup.count()) await signup.click();
await page.waitForTimeout(800);
const btn = page.locator('#googleAuthBtn');
console.log('google btn', await btn.count(), await btn.isVisible().catch(()=>false));
const popupPromise = page.waitForEvent('popup', { timeout: 8000 }).catch(() => null);
await btn.click();
await page.waitForTimeout(1500);
const consent = await page.evaluate(() => {
  const el = document.querySelector('#lzConsentModal');
  return !!(el && !el.hidden && getComputedStyle(el).display !== 'none');
});
const popup = await popupPromise;
let popupUrl = '';
if (popup) { try { popupUrl = popup.url(); } catch {} }
const err = await page.evaluate(() => {
  const e = document.querySelector('#authError');
  return e && !e.hidden ? e.textContent : '';
});
console.log(JSON.stringify({ consentVisibleRightAfterGoogleClick: consent, popupOpened: !!popup, popupUrl: popupUrl.slice(0, 120), err }));
await page.screenshot({ path: '/tmp/lztest-shot/google-recheck.png' });
if (popup) await popup.close().catch(()=>{});
await b.close();
