import { open, login } from './lib.mjs';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); } catch {} };
const RXS = '[\\u{1F300}-\\u{1FAFF}\\u2600-\\u27BF\\u2190-\\u21FF\\u2B00-\\u2BFF\\u25A0-\\u25FF\\u23E9-\\u23FF]';
async function scan(page, label, found){
  await page.waitForTimeout(300);
  const res = await page.evaluate((src) => {
    const rx = new RegExp(src, 'gu'); const out = {};
    const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0'; };
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
    while ((n = tw.nextNode())){ const p = n.parentElement; if (!p || p.closest('script,style,.msg,textarea') || !vis(p)) continue; const m = n.nodeValue.match(rx); if (m) m.forEach(c => { const k = c; const where = (p.id ? '#' + p.id : p.tagName.toLowerCase() + '.' + String(p.className).split(' ')[0]); (out[k] = out[k] || new Set()).add(where); }); }
    const o = {}; for (const k in out) o[k] = [...out[k]].slice(0, 3).join(' '); return o;
  }, RXS);
  for (const [k, v] of Object.entries(res)) found.push(label + ': ' + k + ' @ ' + v);
}
const found = [];
const { b, page, errs } = await open({ token: await login('rdadmin'), init });
await scan(page, 'home', found);
await page.click('#plusBtn').catch(() => {}); await scan(page, 'plus', found); await page.keyboard.press('Escape');
await page.click('#rdSettingsBtn'); await page.waitForTimeout(700);
const n = await page.$$eval('#settingsBody .set-nav-btn', a => a.length);
for (let i = 0; i < n; i++){ await page.click('#settingsBody .set-nav-btn >> nth=' + i); await scan(page, 'settings#' + i, found); }
await page.click('#settings [data-close]').catch(() => {});
await page.click('#rdAdminBtn').catch(() => {}); await page.waitForTimeout(1500);
const tabs = await page.$$eval('#lzA2 .a2-nav button', a => a.map(x => x.dataset.tab));
for (const t of tabs){ await page.click('#lzA2 .a2-nav button[data-tab="' + t + '"]').catch(() => {}); await page.waitForTimeout(700); await scan(page, 'admin:' + t, found); }
console.log('admin tabs: ' + tabs.join(','));
console.log(found.length + ' findings'); console.log(found.slice(0, 80).join('\n'));
console.log('errs: ' + [...new Set(errs)].slice(0, 6).join(' || '));
await b.close();
