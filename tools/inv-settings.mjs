import { open, login } from './lib.mjs';
import fs from 'fs';
const { b, page } = await open({ token: await login('rdadmin'), init: () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); } catch {} } });
await page.click('#rdSettingsBtn'); await page.waitForTimeout(900);
const n = await page.$$eval('#settingsBody .set-nav-btn', a => a.length);
const out = [];
const classes = {};
for (let i = 0; i < n; i++) {
  await page.click('#settingsBody .set-nav-btn >> nth=' + i); await page.waitForTimeout(350);
  const d = await page.evaluate(() => {
    const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const vp = document.querySelector('#settingsBody .set-pages-viewport');
    const title = document.querySelector('#settingsBody .set-nav-btn.on')?.innerText.replace(/\s+/g, ' ');
    const rows = [...vp.querySelectorAll('.set-row .lbl b, label, h3, h4, legend, button')].filter(vis).map(e => e.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const cls = {}; vp.querySelectorAll('*').forEach(e => { if (vis(e)) String(e.className && e.className.baseVal === undefined ? e.className : '').split(/\s+/).forEach(c => c && (cls[c] = (cls[c] || 0) + 1)); });
    const inline = [...vp.querySelectorAll('[style]')].filter(vis).map(e => e.getAttribute('style')).filter(s => /#|rgb|grad/i.test(s)).slice(0, 15);
    return { title, rows: [...new Set(rows)], cls, inline };
  });
  out.push({ i, title: d.title, nrows: d.rows.length, rows: d.rows.slice(0, 40), inline: d.inline });
  Object.entries(d.cls).forEach(([k, v]) => classes[k] = (classes[k] || 0) + v);
}
fs.writeFileSync('/tmp/lzr-settings-inv.json', JSON.stringify({ out, classes }, null, 1));
console.log(out.map(o => o.i + ' ' + o.title + ' (' + o.nrows + ')').join('\n'));
console.log(Object.entries(classes).sort((a, b) => b[1] - a[1]).slice(0, 90).map(x => x[0] + ':' + x[1]).join(' '));
await b.close();
