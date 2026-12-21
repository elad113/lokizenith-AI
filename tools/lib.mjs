
import { chromium } from 'playwright-core';
export const BASE = process.env.BASE || 'http://localhost:3000';
const exe = '/workspace/pw-browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
export async function login(u) { const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: process.env.TEST_USER_PASSWORD || '' }) }); return (await r.json()).token; }
export async function open(opts = {}) {
  const b = await chromium.launch({ executablePath: exe });
  const ctx = await b.newContext({ viewport: opts.mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: !!opts.mobile, hasTouch: !!opts.mobile });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + String(e).slice(0, 220)));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 220)); });
  page.on('response', r => { if (r.status() >= 400 && r.url().startsWith(BASE)) errs.push(r.status() + ' ' + r.url().replace(BASE, '')); });
  if (opts.token) await ctx.addInitScript(t => { try { localStorage.setItem('lz.authToken', t); } catch {} }, opts.token);
  if (opts.init) await ctx.addInitScript(opts.init);
  await page.goto(BASE + (opts.path || '/'), { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(opts.wait || 3500);
  return { b, ctx, page, errs };
}
export async function visibleButtons(page, root = 'body') {
  return page.evaluate((root) => {
    const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const R = document.querySelector(root) || document.body;
    return [...R.querySelectorAll('button, a[href], [role=button], [data-page], [onclick]')].filter(vis).map(el => (el.id ? '#' + el.id : '.' + String(el.className).split(' ')[0]) + ' | ' + (el.innerText || el.title || el.getAttribute('aria-label') || '').trim().slice(0, 40).replace(/\n/g, ' '));
  }, root);
}
