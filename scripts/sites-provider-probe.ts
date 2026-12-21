// BUI-22 probe: TTFT per provider for a ~10k-token builder prompt (no secrets printed).
import { streamKeyedAiChain } from '../src/server/aiKeyChain.ts';
const ids = (process.env.PROVIDERS || 'groq,nvidia,mistral,openrouter,sambanova,codestral,together,fireworks,deepseek,xai,openai,anthropic').split(',');
const big = 'Context line about the site plan and design tokens. '.repeat(Number(process.env.REP || 700));
await Promise.all(ids.map(async (p) => {
  const t0 = Date.now(); let first = 0; let n = 0;
  const res = await streamKeyedAiChain({
    messages: [{ role: 'user', content: big + '\nWrite a complete 120-line index.html for a bakery. Only HTML.' }],
    systemInstruction: 'You are a senior web engineer.', maxTokens: 32000, temperature: 0.4, purpose: 'code', priority: 'user',
    chainName: 'probe', longForm: true, onlyProviders: [p as any], firstTokenTimeoutMs: 45000, totalTimeoutMs: 120000,
    onDelta: (d) => { if (!first) first = Date.now(); n += d.length; },
  } as any).catch((e) => ({ ok: false, text: '', err: String(e).slice(0, 80) } as any));
  console.log(p.padEnd(11), JSON.stringify({ ok: res.ok, model: res.model, ttftMs: first ? first - t0 : null, totalMs: Date.now() - t0, chars: n }));
}));
process.exit(0);
