#!/usr/bin/env node
import {
  isLightChatTurn,
  isSimpleFactQuestion,
} from '../src/utils/fastChatRouting.ts';
import { isTimeSensitive } from '../src/server/currentKnowledge.ts';
import { prepareTtsText, xmlLangForVoice, detectLang } from '../src/server/voiceCall.ts';
import { subjectOf } from '../src/server/inlineImages.ts';

const fails = [];
const check = (name, cond, detail = '') => {
  if (!cond) fails.push(name + (detail ? ': ' + detail : ''));
  else console.log('ok', name);
};

const q = 'מתי בדיוק הוקמה מדינת ישראל?';
check('israel q is simple fact', isSimpleFactQuestion(q) === true);
check('israel q is not time-sensitive', isTimeSensitive(q) === false);
check('turbo+detailed uses fast lane', isLightChatTurn({ userText: q, level: 0, mode: 'fast', answerLength: 'detailed', env: {} }) === true);
check('ultra+long uses fast lane', isLightChatTurn({ userText: q, level: 4, mode: 'ultra', answerLength: 'long', env: {} }) === true);
check('medium+detailed stays off fast lane', isLightChatTurn({ userText: q, level: 1, mode: 'auto', answerLength: 'detailed', env: {} }) === false);
check('turbo+medium still on fast lane', isLightChatTurn({ userText: q, level: 0, answerLength: 'medium', env: {} }) === true);

check('hebrew xml:lang is he-IL', xmlLangForVoice('he-IL-HilaNeural', 'he') === 'he-IL');
check('hebrew text picks he-IL even if voice id checked', xmlLangForVoice('he-IL-AvriNeural', detectLang('שלום מדינת ישראל')) === 'he-IL');
check('english jenny stays en-US', xmlLangForVoice('en-US-JennyNeural', 'en') === 'en-US');

const cleaned = prepareTtsText('**מדינת ישראל** הוקמה ב-14.5.1948 🎉 — ראה [קישור](https://example.com) ו-100%');
check('strips markdown and emoji', !cleaned.includes('**') && !cleaned.includes('🎉') && !cleaned.includes('https://'));
check('hebrew date expanded', /14\s+במאי\s+1948/.test(cleaned), cleaned);
check('percent expanded', cleaned.includes('אחוז'), cleaned);

check('subject Paris en', subjectOf('tell me about Paris') === 'Paris');
check('subject Paris he', subjectOf('ספר לי על פריז') === 'פריז');
check('no subject for code', subjectOf('write a python function') == null);

if (fails.length) {
  console.error('FAIL', fails);
  process.exit(1);
}
console.log('ALL BUI-44 ASSERTS PASSED');
