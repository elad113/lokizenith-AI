// BUI-22 probe: measures TTFT and max inter-token gap of the Sites Stark chain (no secrets printed).
import { streamKeyedAiChain } from '../src/server/aiKeyChain.ts';
import { snapshot } from '../src/server/aiHealth.ts';
const big = 'Plan section: '.repeat(2500);
const t0 = Date.now(); let first = 0; let last = 0; let maxGap = 0; let n = 0;
const res = await streamKeyedAiChain({
  messages: [{ role: 'user', content: big + '\nNow write a complete index.html (about 250 lines) for a luxury restaurant landing page. Return only HTML.' }],
  systemInstruction: 'You are a senior web engineer.', maxTokens: 32000, temperature: 0.4, purpose: 'code', priority: 'user',
  chainName: 'probe', longForm: true, firstTokenTimeoutMs: 45000, totalTimeoutMs: 240000, autoContinueRounds: 5, overallBudgetMs: 480000,
  idleTimeoutMs: Number(process.env.IDLE || 0) || undefined, hedgeAfterMs: Number(process.env.HEDGE || 0) || undefined,
  onDelta: (d) => { const t = Date.now(); if (!first) first = t; else maxGap = Math.max(maxGap, t - last); last = t; n += d.length; },
} as any);
console.log(JSON.stringify({ ok: res.ok, provider: res.providerId, model: res.model, ttftMs: first - t0, totalMs: Date.now() - t0, maxGapMs: maxGap, chars: n, rounds: res.rounds }));
try { const s: any = snapshot(); console.log(JSON.stringify((s.events || s.failovers || []).slice(-8))); } catch (e) { console.log(String(e)); }
process.exit(0);
