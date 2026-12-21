#!/usr/bin/env node
/**
 * BUI-42 lean checks: table stabilizer, rate-stall helper, code/UI detection,
 * and a simulated before/after timing of a 40 chars/s drip (the live 40s cap).
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
require(path.join(root, 'public/md-stream-stabilize.js'));
const { stabilizeStreamingMarkdown } = globalThis;
if (typeof stabilizeStreamingMarkdown !== 'function') {
  console.error('FAIL stabilizer did not load');
  process.exit(1);
}

function fail(msg) {
  console.error('FAIL', msg);
  process.exit(1);
}
function ok(msg) {
  console.log('ok ', msg);
}

// --- tables ---
const partial = [
  'סילבוס',
  '',
  '| שבוע | נושא | שעות |',
  '| --- | --- | --- |',
  '| 1 | מבוא',
].join('\n');
const fixed = stabilizeStreamingMarkdown(partial);
if (!/\| 1 \| מבוא \|  \|/.test(fixed) && !/\| 1 \| מבוא \|$/.test(fixed.trim()) && !fixed.includes('| 1 | מבוא |')) {
  fail('incomplete last row was not padded:\n' + fixed);
}
ok('pads an incomplete table row to header width');

const noSep = 'Intro\n\n| Week | Topic |\n| 1 | Intro';
const held = stabilizeStreamingMarkdown(noSep);
if (!held.includes('| ---') || !held.includes('| Week | Topic |')) fail('header without separator was not held as a table:\n' + held);
ok('holds a header-only table until the separator arrives');

const complete = '| A | B |\n| --- | --- |\n| 1 | 2 |\n\nDone.';
if (stabilizeStreamingMarkdown(complete).replace(/\s+/g, ' ') !== complete.replace(/\s+/g, ' ')) {
  // allow padding spaces around cells
  const out = stabilizeStreamingMarkdown(complete);
  if (!out.includes('| 1 | 2 |') || !out.includes('Done.')) fail('rewrote a complete table badly:\n' + out);
}
ok('leaves a complete table + trailing prose intact');

// --- rate helper + routing via tsx ---
const probe = `
import { shouldStallSlowStream } from './src/server/aiKeyChain.ts';
import { detectCodeOrUiRequest } from './src/utils/fastChatRouting.ts';

const checks = [];
checks.push(['no stall before window', shouldStallSlowStream(40, 1500, 80) === false]);
checks.push(['stall slow 40c/s at 2s', shouldStallSlowStream(80, 2000, 80) === true]);
checks.push(['80 chars in 2s is not below 80 c/s? 80/2=40, stall', shouldStallSlowStream(80, 2000, 80) === true]);
checks.push(['160 chars in 2s keeps going', shouldStallSlowStream(160, 2000, 80) === false]);
checks.push(['disabled minCps never stalls', shouldStallSlowStream(10, 10000, 0) === false]);

function simulate(minCps) {
  const slowCps = 40;
  let t = 0;
  let chars = 0;
  while (t < 40000) {
    t += 100;
    chars += slowCps * 0.1;
    if (shouldStallSlowStream(chars, t, minCps, 2000)) {
      return t + 800; // continuation on a fast host
    }
  }
  return t;
}
const before = simulate(0);
const after = simulate(80);
checks.push(['before ~40s', before === 40000]);
checks.push(['after switches at ~2s + 0.8s continue', after >= 2600 && after <= 3200]);

checks.push(['syllabus is not code/UI', detectCodeOrUiRequest('תכין לי סילבוס להנדסת חשמל עם טבלה במרקדאון') === false]);
checks.push(['interactive table still code/UI', detectCodeOrUiRequest('תכין לי טבלה אינטראקטיבית') === true]);
checks.push(['build me a calculator still code/UI', detectCodeOrUiRequest('build me a calculator') === true]);
checks.push(['plain table request is not code/UI', detectCodeOrUiRequest('What is the best markdown table layout for a weekly syllabus?') === false]);

const bad = checks.filter((c) => !c[1]);
if (bad.length) {
  console.error(JSON.stringify(checks, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({ beforeMs: before, afterMs: after, speedup: +(before / after).toFixed(1) }));
for (const c of checks) console.log('ok ', c[0]);
`;

const r = spawnSync('npx', ['tsx', '--eval', probe], { cwd: root, encoding: 'utf8', timeout: 30000 });
if (r.status !== 0) {
  console.error(r.stdout);
  console.error(r.stderr);
  fail('tsx probe failed');
}
process.stdout.write(r.stdout);

const poolProbe = `
import { runPoolWithHardTimeout } from './src/utils/hardTimeout.ts';
(async () => {
  const t0 = Date.now();
  const pooled = await runPoolWithHardTimeout(
    ['hang', 'ok'],
    async (id, signal) => {
      if (id === 'hang') {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 30_000);
          signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); }, { once: true });
        });
        return null;
      }
      return 'next-host';
    },
    { firstTokenTimeoutMs: 800, overallBudgetMs: 3000 },
  );
  const poolMs = Date.now() - t0;
  if (pooled !== 'next-host' || poolMs >= 1500) {
    console.error(JSON.stringify({ pooled, poolMs }));
    process.exit(1);
  }
  console.log('ok  gemini-pool failover to next host in ' + poolMs + 'ms');
})();
`;
const r2 = spawnSync('npx', ['tsx', '--eval', poolProbe], { cwd: root, encoding: 'utf8', timeout: 15000 });
if (r2.status !== 0) {
  console.error(r2.stdout);
  console.error(r2.stderr);
  fail('gemini pool timeout probe failed');
}
process.stdout.write(r2.stdout);
console.log('all bui42 asserts passed');
