import { open, login, BASE } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots/';
const only = (process.env.ONLY || '').split(',').filter(Boolean);
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
const clickJs = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); if (e) { e.click(); return true; } return false; }, sel);
const S = {
  skills: async p => { await p.evaluate(() => window.LZSkills ? LZSkills.open() : document.querySelector('#skillsBtn')?.click()); },
  routines: async p => { await clickJs(p, '#openRoutinesNav'); },
  'quick-commands': async p => { await clickJs(p, '#cmdPaletteBtn'); },
  invite: async p => { await clickJs(p, '#lzInviteBtn'); },
  redeem: async p => { await clickJs(p, '#lzOpenGiftBtn'); },
  developers: async p => { await clickJs(p, '#lzOpenDevBtn'); },
  notifications: async p => { await clickJs(p, '#notifBtn'); },
  'account-menu': async p => { await clickJs(p, '#rdAvatar'); },
  'switch-menu': async p => { await clickJs(p, '#rdBrand'); },
  announcement: async p => {},
  poll: async p => {},
};
const adm = await login('rdadmin'), usr = await login('rduser');
const post = (path, body) => fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-lz-token': adm }, body: JSON.stringify(body) }).then(r => r.json());
for (const mobile of [false, true]) for (const [name, fn] of Object.entries(S)) {
  if (only.length && !only.includes(name)) continue;
  if (name === 'announcement') await post('/api/admin/rd41/abuse/announce', { title: 'Welcome to v3.1', text: 'The new dark design is here. Tell us what you think!', minutes: 10 });
  if (name === 'poll') await post('/api/admin/rd41/abuse/poll', { title: 'Which model do you use most?', options: 'Stark, Fera, Ultron', minutes: 10 });
  let b;
  try {
    const o = await open({ token: usr, init, mobile, wait: 4000 }); b = o.b; const page = o.page;
    for (const s of ['.lzsi-go', '.wn-x']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(250); } }
    if (mobile && ['account-menu', 'switch-menu'].includes(name) && name === 'switch-menu') { await clickJs(page, '#rdMenuBtn'); await page.waitForTimeout(500); }
    await fn(page); await page.waitForTimeout(1800);
    const f = out + 'v6-' + name + '-' + (mobile ? 'phone' : 'desktop') + '.png'; await page.screenshot({ path: f }); console.log('ok', f, o.errs.filter(e => !/favicon/.test(e)).slice(0, 2).join(' | '));
  } catch (e) { console.log('FAIL', name, String(e).slice(0, 160)); }
  if (b) await b.close();
  if (name === 'announcement' || name === 'poll') await post('/api/admin/rd41/abuse/endAll', { confirm: true });
}
