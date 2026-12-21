import { open, login } from './lib.mjs';
const adm = await login('rdadmin');
const { b, page } = await open({ token: adm, wait: 3000, init: () => { try { localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} } });
const side = page.getByText(/2 kg b/i).first();
if (await side.count()) { await side.click().catch(()=>{}); await page.waitForTimeout(1200); }
const r = await page.evaluate(() => {
  const chip = document.querySelector('.followup-chip');
  const chips = document.querySelector('.followup-chips');
  if (!chip) return {none:true};
  const hits = [];
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    const walk = (list) => {
      for (const rule of list) {
        if (rule.cssRules) walk(rule.cssRules);
        if (!rule.selectorText) continue;
        try {
          if (chip.matches(rule.selectorText) || chips.matches(rule.selectorText)) {
            const bg = rule.style && (rule.style.getPropertyValue('background') || rule.style.getPropertyValue('background-color'));
            const rad = rule.style && rule.style.getPropertyValue('border-radius');
            if (bg || rad) hits.push({ sel: rule.selectorText.slice(0,180), bg, bgPri: rule.style.getPropertyPriority('background') || rule.style.getPropertyPriority('background-color'), rad, href: (sheet.href||'inline').split('/').pop() });
          }
        } catch {}
      }
    };
    walk(rules);
  }
  return { chipStyle: chip.getAttribute('style'), bg: getComputedStyle(chip).backgroundColor, radius: getComputedStyle(chip).borderRadius, chipsBg: getComputedStyle(chips).backgroundColor, hits };
});
console.log(JSON.stringify(r, null, 1));
await b.close();
