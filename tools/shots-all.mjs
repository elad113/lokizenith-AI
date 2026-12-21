import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots/';
const only = (process.env.ONLY || '').split(',').filter(Boolean);
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); localStorage.setItem('lz.wn.seen', '3.1'); } catch {} };
const dismiss = async page => { for (const s of ['.lzsi-go', '.wn-x', '.whatsnew .close', '.rdl-ok']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(250); } } };
const clickJs = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); if (e) { e.click(); return true; } return false; }, sel);
const S = {
  'chat-image-fixed': async p => { await p.evaluate(() => { const it = [...document.querySelectorAll('#rdSide *')].filter(e => /Who is Benja/i.test(e.textContent || '')); const h = it[it.length - 1]; if (h) (h.closest('button, a, [role=button], .h-item') || h).click(); }); await p.waitForTimeout(2200); },
  'admin': async p => { await p.evaluate(() => window.LZAdmin2 && LZAdmin2.open()); await p.waitForTimeout(2200); },
  'admin-abuse': async p => { await p.evaluate(() => { LZAdmin2.open(); LZAdmin2.go('abuse'); }); await p.waitForTimeout(2200); },
  'admin-models': async p => { await p.evaluate(() => { LZAdmin2.open(); LZAdmin2.go('models'); }); await p.waitForTimeout(1800); },
  'admin-memory': async p => { await p.evaluate(() => { LZAdmin2.open(); LZAdmin2.go('memory'); }); await p.waitForTimeout(1800); },
  'lokicode': async p => { await p.evaluate(() => window.LZRD41.setSurface('code')); await p.waitForTimeout(2500); },
  'images': async p => { await p.evaluate(() => window.rd41Pages.openImages()); await p.waitForTimeout(1200); },
  'space': async p => { await p.evaluate(() => window.rd41Pages.openSpace()); await p.waitForTimeout(1200); },
  'model3d': async p => { await p.evaluate(() => window.rd41Pages.openModel()); await p.waitForTimeout(1000); },
  'plans': async p => { await clickJs(p, '#benchesBtn'); await p.waitForTimeout(2200); },
  'lessons': async p => { await clickJs(p, '#openLessons'); await p.waitForTimeout(2500); },
  'sites': async p => { await clickJs(p, '#openSites'); await p.waitForTimeout(2500); },
  'teamchat': async p => { await clickJs(p, '#openTeamChat'); await p.waitForTimeout(2200); },
  'sharedhub': async p => { await clickJs(p, '#openSharedHub'); await p.waitForTimeout(2200); },
  'download': async p => { await p.evaluate(() => { const b = document.querySelector('#openDownloadApp, [data-open=download], .download-top-btn'); if (b) b.click(); else if (window.LZDownload) LZDownload.open(); }); await p.waitForTimeout(2000); },
  'updates': async p => { await clickJs(p, '#openChangelog'); await p.waitForTimeout(1500); },
  'more': async p => { await clickJs(p, '#rdMoreBtn'); await p.waitForTimeout(1200); },
};
const admTok = await login('rdadmin'); const usrTok = await login('rduser');
for (const mobile of [false, true]) {
  for (const [name, fn] of Object.entries(S)) {
    if (only.length && !only.includes(name)) continue;
    const tok = name.startsWith('admin') ? admTok : usrTok;
    let b;
    try {
      const o = await open({ token: tok, init, mobile, wait: 3500 }); b = o.b; const page = o.page;
      await dismiss(page); await fn(page); await dismiss(page);
      const f = out + 'v6-' + name + '-' + (mobile ? 'phone' : 'desktop') + '.png';
      await page.screenshot({ path: f }); if (name === 'chat-image-fixed') { await page.evaluate(() => { const m = document.querySelector('#messages'); if (m) m.scrollTop = m.scrollHeight; const v = document.querySelector('#chatView'); if (v) v.scrollTop = v.scrollHeight; }); await page.waitForTimeout(500); await page.screenshot({ path: f.replace('.png', '-end.png') }); } console.log('ok', f, o.errs.filter(e => !/favicon/.test(e)).slice(0, 3).join(' | '));
    } catch (e) { console.log('FAIL', name, mobile, String(e).slice(0, 200)); }
    if (b) await b.close();
  }
}
