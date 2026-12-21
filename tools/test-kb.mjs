import { login, BASE } from './lib.mjs';
const adm = await login('rdadmin');
await fetch((process.env.BASE || 'http://localhost:3000') + '/api/admin/rd41/abuse/refillAll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + adm }, body: '{"confirm":true}' });
const H = { 'content-type': 'application/json', authorization: 'Bearer ' + adm };
const qs = ['What is the resonant frequency and Q factor of a series RLC circuit?', 'Explain Thevenin equivalent and maximum power transfer', 'Derive projectile range formula', 'law of cosines in a triangle', 'What is the value of the permeability of free space mu0?', 'Tell me a joke about cats'];
for (const q of qs) { const t0 = Date.now(); const r = await fetch(BASE + '/api/chat', { method: 'POST', headers: H, body: JSON.stringify({ messages: [{ role: 'user', content: q }], ultron: true, level: 1 }) }); const j = await r.json().catch(() => ({})); console.log(JSON.stringify({ q: q.slice(0, 40), kb: r.headers.get('x-lz-kb'), ms: Date.now() - t0, tex: /\$[^$]+\$/.test(j.text || ''), head: String(j.text || '').slice(0, 90).replace(/\n/g, ' ') })); }
