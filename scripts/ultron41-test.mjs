import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { lslEventErrors } from '../src/server/lslEvents.ts';

const window = {};
runInNewContext(readFileSync(new URL('../public/lokicode41.js', import.meta.url), 'utf8'), {window});
const {joinDraft, guidance} = window.LokiCode41;

test('Eureka World and language-specific context', () => {
  assert.match(guidance('Gallery in Eureka World'), /OpenSimulator/);
  assert.match(guidance('menu.lsl'), /llDetectedKey/);
  assert.match(guidance('api.ts'), /TypeScript|JS\/TS/);
  assert.match(guidance('main.py'), /unittest/);
  assert.doesNotMatch(guidance('Hello Python'), /OpenSimulator/);
});
test('long generation joins only at an exact repeated boundary', () => {
  const lines = Array.from({length:1000}, (_,i) => 'line ' + i);
  const prefix = lines.join('\n');
  assert.equal(joinDraft(prefix, lines.slice(-3).join('\n')+'\nend'), prefix+'\nend');
  assert.equal(joinDraft(prefix,'wrong file'), null);
  assert.equal(joinDraft(prefix,lines.slice(-3).join('\n')), null);
});
test('portable LSL events ignore comments and quoted text', () => {
  assert.deepEqual(lslEventErrors('default { touch_start(integer n) { llSay(0,"timer(key id) {"); } /* listen() { */ timer() {} }'), []);
  assert.equal(lslEventErrors('default {\n touch_start(key id) {}\nlisten(integer c, string n, string id, string m) {} }').length, 2);
  assert.deepEqual(lslEventErrors('default { dataserver(key q,string data) {} http_response(key id,integer s,list m,string body) {} }'), []);
});

import { publishPopup } from '../src/server/popups.ts';
test('live replay and custom articles reach every connected account', () => {
  const ids = ['one', 'two'];
  const sent = [];
  const send = (id, message) => sent.push([id, message]);
  assert.equal(publishPopup({launch:true}, ids, send).online, 2);
  assert.deepEqual(sent, ids.map(id => [id, {type:'admin:popup'}]));
  sent.length = 0;
  const draft = {title:'News', article:'Update', video:'https://example.org/film.mp4'};
  assert.ok(publishPopup({...draft, video:'data:text/html,hello'}, ids, send).error);
  assert.equal(sent.length, 0);
  publishPopup(draft, ids, send);
  assert.deepEqual(sent, ids.map(id => [id, {type:'admin:popup', popup:draft}]));
});
