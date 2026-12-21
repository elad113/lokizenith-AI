import { open, login } from './lib.mjs';
const { b, page } = await open({ token: await login('rdadmin'), wait: 3500 });
const res = await page.evaluate(async () => { await LZMath.ensure(); const s = 'So the roots are $x = 2.5$ and $x = -1$.\n\n$$x = \\frac{3-7}{4} = -1$$'; const mx = LZMath.extract(s); const d = document.createElement('div'); d.innerHTML = LZMath.inject(mx.text, mx.items); LZMath.renderPending(d); d.querySelectorAll('.katex-mathml').forEach(e => e.remove()); document.body.appendChild(d); const t = d.innerText; d.remove(); return t; });
console.log(JSON.stringify(res));
await b.close();
