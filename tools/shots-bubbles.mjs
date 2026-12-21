import { open, login } from './lib.mjs';
const out = '/workspace/lokizenith-redesign/shots';
const init = () => { try { localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.rd41.surface', 'chats'); } catch {} };
async function dismiss(page){ for (const s of ['.lzsi-go', '.wn-x', '#adminBcastOkBtn', '#adminNoticeOkBtn']) { const e = await page.$(s); if (e && await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await page.waitForTimeout(400); } } }
for (const [name, mobile] of [['desktop', false], ['phone', true]]) {
  const { b, page } = await open({ token: await login('rduser'), mobile, init });
  await dismiss(page);
  const info = await page.evaluate(() => {
    const box = document.querySelector('#messages');
    const mk = (role, html) => { const r = document.createElement('div'); r.className = 'msg ' + role; const av = document.createElement('div'); av.className = 'avatar'; av.textContent = role === 'user' ? 'R' : ''; const col = document.createElement('div'); col.className = 'bubble-col'; const bb = document.createElement('div'); bb.className = 'bubble'; bb.innerHTML = html; col.appendChild(bb); r.append(av, col); return r; };
    box.innerHTML = '';
    box.appendChild(mk('user', 'Can you explain how photosynthesis works, and show it as a small table?'));
    box.appendChild(mk('bot', '<p>Photosynthesis is how plants turn light into stored energy. They take in carbon dioxide and water, and release oxygen.</p><table><thead><tr><th>Input</th><th>Output</th></tr></thead><tbody><tr><td>Light, water, CO₂</td><td>Glucose, oxygen</td></tr></tbody></table><ul><li>Happens in the chloroplasts</li><li>Needs chlorophyll to catch the light</li></ul>'));
    box.appendChild(mk('user', 'Thanks! What about at night?'));
    const greet = document.querySelector('#welcome, .welcome, .hero, .empty-state');
    return { classes: [...box.querySelectorAll('.msg')].map(m => m.className), rd41: document.documentElement.classList.contains('rd41'), userBg: getComputedStyle(box.querySelector('.msg.user .bubble')).backgroundColor, botBg: getComputedStyle(box.querySelector('.msg.bot .bubble')).backgroundColor, botColor: getComputedStyle(box.querySelector('.msg.bot .bubble')).color };
  });
  await page.waitForTimeout(500);
  await dismiss(page);
  await page.screenshot({ path: `${out}/v6-bubbles-${name}.png` });
  console.log(name, JSON.stringify(info));
  await b.close();
}
