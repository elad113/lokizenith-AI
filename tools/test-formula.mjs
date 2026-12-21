import { login, BASE } from './lib.mjs';
const adm = await login('rdadmin');
const H = { 'content-type': 'application/json', authorization: 'Bearer ' + adm };
await fetch(BASE + '/api/admin/rd41/abuse/refillAll', { method: 'POST', headers: H, body: '{"confirm":true}' });
const r = await fetch(BASE + '/api/chat', { method: 'POST', headers: H, body: JSON.stringify({ messages: [{ role: 'user', content: 'For a 12 V source across 4 Ω give the current and power, with a formula card for Ohm\'s law.' }], ultron: true, level: 1 }) });
const j = await r.json(); const t = j.text || ''; const i = t.indexOf('lzformula'); console.log(i, JSON.stringify(t.slice(Math.max(0, i - 10), i + 500)));
