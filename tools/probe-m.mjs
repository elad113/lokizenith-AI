import { open, login } from './lib.mjs';
const { b, page } = await open({ token: await login('rdadmin'), mobile: true, wait: 3500 });
const res = await page.evaluate(async () => { await LZMath.ensure(); const out = {}; for (const t of ['20\\,\\text{kg\\cdotp m/s}', '20\\,\\mathrm{kg\\cdotp m/s}', '20\\ \\text{kg}\\cdotp\\text{m/s}', '20\\ \\mathrm{kg\\,\\cdotp\\,m/s}', '\\text{kg·m/s}']) { const h = LZMath.toHtml(t, false); const d = document.createElement('div'); d.innerHTML = h; d.querySelectorAll('.katex-mathml').forEach(e => e.remove()); document.body.appendChild(d); out[t] = (/katex-error/.test(h) ? 'ERR ' : '') + d.innerText.replace(/\s+/g, ' '); d.remove(); } out.ver = katex.version; return out; });
console.log(JSON.stringify(res));
await b.close();
