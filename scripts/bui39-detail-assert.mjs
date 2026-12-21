import {
  isLightChatTurn,
  isLongFormLength,
  longFormTargetWords,
  buildLongFormDirective,
  buildSimpleQuestionDirective,
  planFastChatRoute,
  LONG_FORM_MIN_WORDS,
  LONG_FORM_TOKEN_CAPS,
} from '../src/utils/fastChatRouting.ts';
import { buildAnswerLengthInstruction, normalizeAnswerLength } from '../src/utils/guestAndLength.ts';

const fails = [];
const check = (name, cond, detail = '') => {
  if (!cond) fails.push(name + (detail ? ': ' + detail : ''));
  else console.log('ok', name);
};

check('normalize detailed/long', normalizeAnswerLength('detail') === 'detailed' && normalizeAnswerLength('deep') === 'long');
check('isLongFormLength aliases', isLongFormLength('detailed') && isLongFormLength('detail') && isLongFormLength('long') && isLongFormLength('extensive') && isLongFormLength('deep') && !isLongFormLength('medium'));

check('detailed floor 700 on short fact', longFormTargetWords('detailed', 'What is photosynthesis?') >= 700);
check('long floor 400, typically 1500 on short fact', longFormTargetWords('long', 'What is photosynthesis?') >= 1500);
check('hebrew short fact floors', longFormTargetWords('detailed', 'מה זה בינה מלאכותית?') >= 700 && longFormTargetWords('long', 'מה זה בינה מלאכותית?') >= 400);

const dDir = buildLongFormDirective('detailed', 'What is photosynthesis?');
const lDir = buildLongFormDirective('long', 'What is photosynthesis?');
check('directive mentions 700 floor', dDir.includes('700'));
check('directive mentions 400 floor', lDir.includes('400'));
check('no short-answer escape hatch', !dDir.includes('shorter complete answer is fine') && !lDir.includes('shorter complete answer is fine'));
check('directive expands simple questions', dDir.includes('simple question must be expanded thoroughly'));

const simple = 'What is photosynthesis?';
check('simple directive skipped for detailed', buildSimpleQuestionDirective('detailed', simple) === '');
check('simple directive skipped for detail alias', buildSimpleQuestionDirective('detail', simple) === '');
check('simple directive skipped for long', buildSimpleQuestionDirective('long', simple) === '');
check('simple directive still applies to medium', buildSimpleQuestionDirective('medium', simple).includes('SIMPLE QUESTION'));

const lightBase = { userText: simple, level: 1, mode: 'auto', env: {} };
check('fast lane off for detailed', isLightChatTurn({ ...lightBase, answerLength: 'detailed' }) === false);
check('fast lane off for long', isLightChatTurn({ ...lightBase, answerLength: 'long' }) === false);
check('fast lane still on for medium short chat', isLightChatTurn({ ...lightBase, answerLength: 'medium' }) === true);

const capD = planFastChatRoute({ answerLength: 'detailed', maxTokens: 1400, userText: simple });
const capL = planFastChatRoute({ answerLength: 'long', maxTokens: 1400, userText: simple });
check('detailed token cap >= 16384', capD.maxOutputTokens >= LONG_FORM_TOKEN_CAPS.detailed, String(capD.maxOutputTokens));
check('long token cap >= 32768', capL.maxOutputTokens >= LONG_FORM_TOKEN_CAPS.long, String(capL.maxOutputTokens));

const instD = buildAnswerLengthInstruction('detailed');
const instL = buildAnswerLengthInstruction('long');
check('instruction detailed min 700', instD.includes('700'));
check('instruction long min 400', instL.includes('400'));
check('instructions require expand even if simple', instD.includes('simple question must be expanded') && instL.includes('simple question must be expanded'));
check('min word constants', LONG_FORM_MIN_WORDS.detailed === 700 && LONG_FORM_MIN_WORDS.long === 400);

if (fails.length) {
  console.error('FAIL', fails);
  process.exit(1);
}
console.log('ALL PASSED');
