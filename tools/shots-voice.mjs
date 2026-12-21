import { chromium } from 'playwright-core';
import { login, BASE } from './lib.mjs';
import fs from 'fs'; import { execSync } from 'child_process';
const out = '/workspace/lokizenith-redesign/shots/';
const exe = '/workspace/pw-browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
const adm = await login('rdadmin');
const H = { 'content-type': 'application/json', authorization: 'Bearer ' + adm };
await fetch(BASE + '/api/admin/rd41/abuse/refillAll', { method: 'POST', headers: H, body: '{"confirm":true}' });
const wav = '/tmp/lzr-voice.wav';
if (!fs.existsSync(wav)) { const r = await fetch(BASE + '/api/tts', { method: 'POST', headers: H, body: JSON.stringify({ text: 'Hi! What is the capital of France, and how tall is the Eiffel Tower?' }) }); const j = await r.json(); fs.writeFileSync('/tmp/lzr-voice.mp3', Buffer.from(j.audioBase64, 'base64')); execSync('ffmpeg -y -loglevel error -i /tmp/lzr-voice.mp3 -af "apad=pad_dur=2" -ar 48000 -ac 1 ' + wav); }
for (const mobile of [false, true]) {
  const b = await chromium.launch({ executablePath: exe, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + wav, '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile, permissions: ['microphone'] });
  await ctx.addInitScript(t => { localStorage.setItem('lz.authToken', t); localStorage.setItem('lz.starkIntro.seen.v2', '1'); localStorage.setItem('lz.wn.seen', '3.1'); localStorage.setItem('lz.rd41.surface', 'chats'); localStorage.setItem('lz.rd41.ultron', '1'); }, adm);
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(String(e).slice(0, 160)));
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForTimeout(3500);
  const tag = mobile ? 'phone' : 'desktop';
  await page.click('#micBtn'); await page.waitForTimeout(2600);
  await page.screenshot({ path: out + 'v10-voice-recording-' + tag + '.png' });
  await page.waitForTimeout(2600);
  await page.click('.rdv-stop'); await page.waitForTimeout(900);
  await page.screenshot({ path: out + 'v10-voice-ready-' + tag + '.png' });
  await page.click('.rdv-send');
  let last = '', stable = 0; for (let i = 0; i < 60; i++) { await page.waitForTimeout(1000); const txt = await page.evaluate(() => { const x = [...document.querySelectorAll('#messages .msg.bot')].pop(); return x ? x.innerText.trim() : ''; }); if (txt && txt === last && txt.length > 30) stable++; else stable = 0; last = txt; if (stable >= 3) break; }
  const info = await page.evaluate(() => { const u = [...document.querySelectorAll('#messages .msg.user')].pop(); const m = u && u.querySelector('.rdv-msg'); return { voiceBubble: !!m, playable: !!(m && !m.querySelector('.rdv-play').disabled), transcript: m ? m.querySelector('.rdv-tr div').textContent.slice(0, 120) : '', reply: ([...document.querySelectorAll('#messages .msg.bot')].pop() || {}).innerText?.slice(0, 160) }; });
  const vm = await page.$('#messages .msg.user:last-of-type .rdv-msg') || (await page.$$('#messages .rdv-msg')).pop();
  if (vm) { await vm.scrollIntoViewIfNeeded(); await page.click('#messages .rdv-msg .rdv-play'); await page.waitForTimeout(1600); await vm.screenshot({ path: out + 'v10-voice-bubble-playing-' + tag + '.png' }).catch(() => {}); }
  await page.evaluate(() => { const u = [...document.querySelectorAll('#messages .msg.user')].pop(); if (u) u.scrollIntoView({ block: 'start' }); document.querySelector('#messages').scrollTop -= 60; }); await page.waitForTimeout(300);
  await page.screenshot({ path: out + 'v10-voice-sent-' + tag + '.png' });
  console.log(tag, JSON.stringify(info).replace(/\\n/g, ' '), errs.slice(0, 2).join(' | '));
  await b.close();
}
