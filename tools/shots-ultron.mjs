import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots';
const adm = await login('rdadmin');
await fetch((process.env.BASE || 'http://localhost:3000') + '/api/admin/rd41/abuse/refillAll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + adm }, body: '{"confirm":true}' });
const only = (process.env.ONLY || '').split(',').filter(Boolean);
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); localStorage.setItem('lz.wn.seen', '3.1'); localStorage.setItem('lz.rd41.ultron', '1'); } catch {} };
const prompts = [
 ['draw', 'Draw triangle ABC with A(0,0), B(4,0), C(1,3) and show its angles, and also graph y = x^2 - 2 with its roots marked. Explain briefly.'],
 ['equation', 'Solve 2x^2 - 3x - 5 = 0 step by step with the quadratic formula, then compute the integral of x^2 from 0 to 3 and the sum of k from 1 to n.'],
 ['physics', 'A 2 kg ball is dropped from 20 m. Find its speed at the ground and its momentum vector. Then for a 12 V source across 4 Ω give the current and power, with a formula card for Ohm\'s law.'],
 ['ee', 'Explain series RLC resonance, the Q factor and bandwidth with the formulas, for L = 10 mH, C = 100 nF, R = 20 Ω.'],
 ['table', 'Compare the iPhone 16, Pixel 9 and Galaxy S24 in a table: price, battery, camera, screen. Then a bar chart of their prices.'],
];
for (const mobile of [false, true]) {
  for (const [name, q] of prompts) {
    if (only.length && !only.includes(name)) continue;
    const { b, page, errs } = await open({ token: adm, init, mobile, wait: 4000 });
    for (const s of ['.lzsi-go', '.wn-x', '.rdl-ok']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) await e.click().catch(() => {}); }
    await fetch('http://localhost:3000/api/admin/rd41/abuse/refillAll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + adm }, body: '{"confirm":true}' });
    await page.fill('#prompt', q); await page.keyboard.press('Enter');
    let last = '', stable = 0; const t0 = Date.now();
    for (let i = 0; i < 120; i++) { await page.waitForTimeout(1000); const txt = await page.evaluate(() => { const x = [...document.querySelectorAll('#messages .msg.bot')].pop(); return x ? x.innerText.trim() : ''; }); if (txt && txt === last && txt.length > 40) stable++; else stable = 0; last = txt; if (stable >= 3) break; }
    await page.waitForTimeout(800);
    const info = await page.evaluate(() => { const m = [...document.querySelectorAll('#messages .msg.bot')].pop(); if (!m) return {}; const clone = m.cloneNode(true); clone.querySelectorAll('pre,code,.katex-mathml,annotation').forEach(e => e.remove()); const txt = clone.innerText; const raw = (txt.match(/\\[a-zA-Z]{2,}[^\s]{0,12}|\$[^\s]{0,12}|\{"[^\n]{0,20}|"[a-zA-Z]+"\s*:/g) || []).slice(0, 6); const chip = (m.querySelector('.bot-model-chip') || {}).textContent || ''; const green = [...m.querySelectorAll('*')].some(e => { const c = getComputedStyle(e).backgroundColor + getComputedStyle(e).color; return /rgba?\((\d+), (\d+), (\d+)/.test(c) && (() => { const [_, r, g, b2] = c.match(/rgba?\((\d+), (\d+), (\d+)/).map(Number); return g > 120 && g > r + 50 && g > b2 + 30; })(); }); return { figs: m.querySelectorAll('.lzd:not(.lzf)').length, formulas: m.querySelectorAll('.lzf').length, katex: m.querySelectorAll('.katex').length, tables: m.querySelectorAll('table').length, oldCharts: m.querySelectorAll('canvas').length, rawTex: raw, chip, green, mentionsGreen: /green/i.test(txt) }; });
    const f = out + '/v8-ultron-' + name + '-' + (mobile ? 'phone' : 'desktop');
    const firstEl = await page.$('#messages .msg.bot:last-of-type .lzd, #messages .lzd, #messages .lzf, #messages .msg.bot table, #messages .katex-display');
    if (firstEl) { await firstEl.evaluate(e => e.scrollIntoView({ block: 'start' })); await page.evaluate(() => { const sc = document.querySelector('#messages'); if (sc) sc.scrollTop -= 80; }); }
    await page.waitForTimeout(500);
    await page.screenshot({ path: f + '.png' });
    for (const [sel, tag] of [['#messages .msg.bot:last-child .followup-wrap, #messages .followup-wrap', 'followups'], ['#messages .work-head', 'working']]) { const all = await page.$$(sel); const e = all[all.length - 1]; if (e) { await e.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await e.screenshot({ path: f + '-' + tag + '.png' }).catch(() => {}); } }
    await page.evaluate(() => { const w = [...document.querySelectorAll('#messages .followup-wrap')].pop(); if (w) w.scrollIntoView({ block: 'end' }); }); await page.waitForTimeout(300); await page.screenshot({ path: f + '-end.png' });
    const els = await page.$$('#messages .lzd');
    for (let k = 0; k < Math.min(els.length, 3); k++) { await els[k].scrollIntoViewIfNeeded(); const bb = await els[k].boundingBox(); if (bb) { await page.mouse.move(bb.x + bb.width * 0.62, bb.y + bb.height * 0.5); await page.waitForTimeout(250); } await els[k].screenshot({ path: f + '-fig' + (k + 1) + '.png' }).catch(() => {}); }
    console.log(name, mobile ? 'phone' : 'desktop', Math.round((Date.now() - t0) / 1000) + 's', JSON.stringify(info), errs.filter(e => !/favicon|WebSocket/.test(e)).slice(0, 2).join(' | '));
    await b.close();
  }
}
