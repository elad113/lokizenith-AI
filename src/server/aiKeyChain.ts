/**
 * Multi-Key & Multi-Provider AI Chain
 * Reads all API keys exclusively from process.env (single, numbered _2.._10, and *_KEYS pools).
 * Never hardcodes or exposes secret keys in source code, logs, or API responses.
 */

import { GEMINI_CHAIN_IDS } from './geminiModels.ts';
import { orientVisionDataUrl } from './visionFast.ts';
import { COOLDOWN_MS, setDetail as healthDetail, isAvailable as healthAvailable, markFail as healthFail, markOk as healthOk, recordFailover, reasonFor } from './aiHealth.ts';

/** Hard first-token timeout (BUI-11): chains switch only on detected errors or this hard limit, never on mere slowness. */
export const HARD_TTFT_MS = Math.max(3000, Number(process.env.LZ_HARD_TTFT_MS) || 12_000);

export type ChainProviderId =
  | 'gemini'
  | 'groq'
  | 'codestral'
  | 'cerebras'
  | 'sambanova'
  | 'mistral'
  | 'openrouter'
  | 'together'
  | 'fireworks'
  | 'openai'
  | 'deepseek'
  | 'xai'
  | 'nvidia'
  | 'anthropic'
  // Generic OpenAI-compatible hosts (inert until their key env var is set).
  | 'cloudflare'
  | 'huggingface'
  | 'github'
  | 'deepinfra'
  | 'hyperbolic'
  | 'novita'
  | 'chutes'
  | 'cohere'
  | 'nebius'
  | 'siliconflow'
  | 'dashscope'
  | 'moonshot'
  | 'zai'
  | 'ovh'
  | 'llm7'
  | 'kilo'
  | 'pollinations'
  | 'opencode'
  // BUI-23 fast reserve chain (separate; never part of the existing chains, see FAST_RESERVE_IDS).
  | 'fastlane'
  | 'fastlane2'
  | 'fastlane3';

export interface ProviderChainSpec {
  id: ChainProviderId;
  name: string;
  protocol: 'gemini' | 'openai' | 'anthropic';
  chatUrl: string;
  envPrefixes: string[];
  fastModel: string;
  qualityModel: string;
  codeModel: string;
  visionModel?: string;
  fallbackModels?: string[];
  supportsJsonMode: boolean;
  extraHeaders?: Record<string, string>;
}

export interface KeySlot {
  slotId: string;
  providerId: ChainProviderId;
  providerName: string;
  index: number;
  apiKey: string;
}

/**
 * Generic OpenAI-compatible providers (2026-11-26). Each one is inert until one of its key env vars is set
 * (PREFIX, PREFIX_2..10 or PREFIXS pool). Optional overrides per provider id (upper-case):
 *   <ID>_BASE_URL  full chat/completions URL,   <ID>_MODELS  comma list of models (first = primary).
 */
function OPENAI_COMPAT_SPECS(): ProviderChainSpec[] {
  const defs: Array<{ id: ChainProviderId; name: string; url: () => string; env: string[]; models: string[]; json?: boolean }> = [
    { id: 'cloudflare', name: 'Cloudflare Workers AI', url: () => `https://api.cloudflare.com/client/v4/accounts/${String(process.env.CF_AI_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '').trim()}/ai/v1/chat/completions`, env: ['CF_AI_TOKEN', 'CLOUDFLARE_API_TOKEN'], models: ['@cf/openai/gpt-oss-120b', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/openai/gpt-oss-20b'] },
    { id: 'huggingface', name: 'Hugging Face', url: () => 'https://router.huggingface.co/v1/chat/completions', env: ['HF_INFERENCE_TOKEN', 'HUGGINGFACE_API_KEY'], models: ['openai/gpt-oss-120b', 'meta-llama/Llama-3.3-70B-Instruct', 'Qwen/Qwen3-Coder-30B-A3B-Instruct'] },
    { id: 'github', name: 'GitHub Models', url: () => 'https://models.github.ai/inference/chat/completions', env: ['GITHUB_MODELS_TOKEN'], models: ['openai/gpt-4.1-mini', 'meta/Llama-3.3-70B-Instruct', 'openai/gpt-4.1-nano'] },
    { id: 'deepinfra', name: 'DeepInfra', url: () => 'https://api.deepinfra.com/v1/openai/chat/completions', env: ['DEEPINFRA_API_KEY'], models: ['openai/gpt-oss-120b', 'meta-llama/Llama-3.3-70B-Instruct-Turbo', 'Qwen/Qwen3-Coder-480B-A35B-Instruct-Turbo'] },
    { id: 'hyperbolic', name: 'Hyperbolic', url: () => 'https://api.hyperbolic.xyz/v1/chat/completions', env: ['HYPERBOLIC_API_KEY'], models: ['openai/gpt-oss-120b', 'meta-llama/Llama-3.3-70B-Instruct', 'Qwen/Qwen2.5-Coder-32B-Instruct'] },
    { id: 'novita', name: 'Novita AI', url: () => 'https://api.novita.ai/openai/v1/chat/completions', env: ['NOVITA_API_KEY'], models: ['openai/gpt-oss-120b', 'meta-llama/llama-3.3-70b-instruct', 'deepseek/deepseek-v3-0324'] },
    { id: 'chutes', name: 'Chutes', url: () => 'https://llm.chutes.ai/v1/chat/completions', env: ['CHUTES_API_KEY'], models: ['openai/gpt-oss-120b', 'deepseek-ai/DeepSeek-V3-0324', 'Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8'] },
    { id: 'cohere', name: 'Cohere', url: () => 'https://api.cohere.ai/compatibility/v1/chat/completions', env: ['COHERE_API_KEY'], models: ['command-a-03-2025', 'command-r-plus-08-2024', 'command-r7b-12-2024'], json: false },
    { id: 'nebius', name: 'Nebius AI Studio', url: () => 'https://api.tokenfactory.nebius.com/v1/chat/completions', env: ['NEBIUS_API_KEY'], models: ['openai/gpt-oss-120b', 'meta-llama/Llama-3.3-70B-Instruct', 'Qwen/Qwen3-Coder-480B-A35B-Instruct'] },
    { id: 'siliconflow', name: 'SiliconFlow', url: () => 'https://api.siliconflow.com/v1/chat/completions', env: ['SILICONFLOW_API_KEY'], models: ['openai/gpt-oss-120b', 'Qwen/Qwen3-Coder-30B-A3B-Instruct', 'deepseek-ai/DeepSeek-V3'] },
    { id: 'dashscope', name: 'Alibaba Qwen', url: () => 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions', env: ['DASHSCOPE_API_KEY'], models: ['qwen-plus', 'qwen-turbo', 'qwen3-coder-plus'] },
    { id: 'moonshot', name: 'Moonshot Kimi', url: () => 'https://api.moonshot.ai/v1/chat/completions', env: ['MOONSHOT_API_KEY'], models: ['kimi-k2-turbo-preview', 'kimi-latest', 'moonshot-v1-8k'] },
    { id: 'zai', name: 'Z.ai GLM', url: () => 'https://api.z.ai/api/paas/v4/chat/completions', env: ['ZAI_API_KEY', 'ZHIPU_API_KEY'], models: ['glm-4.5-flash', 'glm-4.5-air', 'glm-4.6'] },
    // Keyless free lanes (rate-limited, no SLA; disable with LZ_KEYLESS_PROVIDERS=0).
    // Quotas (Dec 2026, honest): Mistral Experiment ~1 req/s (~86k/day theoretical, account-dependent), NVIDIA NIM 40 RPM (~57k/day theoretical, trial terms), Gemma via Gemini 14,400/day (15K TPM), Kilo keyless 100-200/hr/IP, OVH anonymous 2 RPM/model/IP, LLM7 100K tokens/day. No free provider gives hundreds of thousands/day.
    { id: 'ovh', name: 'OVHcloud AI Endpoints', url: () => 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions', env: ['OVH_API_KEY'], models: ['gpt-oss-120b', 'Qwen3-Coder-30B-A3B-Instruct', 'Meta-Llama-3.3-70B-Instruct'] },
    { id: 'llm7', name: 'LLM7.io', url: () => 'https://api.llm7.io/v1/chat/completions', env: ['LLM7_API_KEY'], models: ['default', 'deepseek-v4-flash', 'glm-5.3-flash'] },
    { id: 'kilo', name: 'Kilo Gateway', url: () => 'https://api.kilo.ai/api/gateway/chat/completions', env: ['KILO_API_KEY'], models: ['kilo-auto/free'] },
    { id: 'pollinations', name: 'Pollinations Text', url: () => 'https://text.pollinations.ai/openai/chat/completions', env: ['POLLINATIONS_TEXT_KEY'], models: ['openai', 'openai-fast'] },
    { id: 'opencode', name: 'OpenCode Zen Free', url: () => 'https://console.opencode.ai/inference/openai/v1/chat/completions', env: ['OPENCODE_API_KEY'], models: ['default'] },
  ];
  return defs.map((d) => {
    const envKey = d.id.toUpperCase();
    const models = () => {
      const o = String(process.env[`${envKey}_MODELS`] || '').split(',').map((x) => x.trim()).filter(Boolean);
      return o.length ? o : d.models;
    };
    const spec = {
      id: d.id,
      name: d.name,
      protocol: 'openai' as const,
      envPrefixes: d.env,
      supportsJsonMode: d.json !== false,
      get chatUrl() { return String(process.env[`${envKey}_BASE_URL`] || '').trim() || d.url(); },
      get fastModel() { return models()[0]; },
      get qualityModel() { return models()[0]; },
      get codeModel() { return models()[0]; },
      get fallbackModels() { return models().slice(1); },
    };
    return spec as ProviderChainSpec;
  });
}

/**
 * BUI-23 fast reserve chain (2026-11-26). A NEW, separate chain of fast models with no daily request cap.
 * It never joins the existing chains: buildProviderChainCandidates() skips these ids unless a caller asks
 * for them explicitly, and the reserve only runs after the existing chains have failed (fastReserve /
 * streamFastReserveChain / callFastReserveChain). Inert until its key env var is set.
 *   fastlane  : NVIDIA_FAST_API_KEY (+ _2.._10, NVIDIA_FAST_API_KEYS)  models: FASTLANE_MODELS
 *   fastlane2 : GROQ_FAST_API_KEY   (+ _2.._10, GROQ_FAST_API_KEYS)    models: FASTLANE2_MODELS
 *   fastlane3 : SILICONFLOW_FAST_API_KEY (needs a funded account; the free key returned 402 on 2026-11-26)
 *               Separate env name so it never switches on the existing chain's SILICONFLOW_API_KEY slot.
 */
export const FAST_RESERVE_IDS: ChainProviderId[] = ['fastlane', 'fastlane2', 'fastlane3'];
export function isFastReserveId(id: ChainProviderId): boolean { return FAST_RESERVE_IDS.includes(id); }
function FAST_RESERVE_SPECS(): ProviderChainSpec[] {
  const defs: Array<{ id: ChainProviderId; name: string; url: string; env: string[]; models: string[] }> = [
    {
      id: 'fastlane',
      name: 'Fast reserve A',
      url: 'https://integrate.api.nvidia.com/v1/chat/completions',
      env: ['NVIDIA_FAST_API_KEY'],
      models: ['nvidia/nemotron-3.5-lightning-30b-a3b', 'nvidia/nemotron-3-ultra-550b-a55b', 'nvidia/nemotron-3.5-bolt-e4b'],
    },
    {
      id: 'fastlane2',
      name: 'Fast reserve B',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      env: ['GROQ_FAST_API_KEY'],
      models: ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b'],
    },
    {
      id: 'fastlane3',
      name: 'Fast reserve C',
      url: 'https://api.siliconflow.com/v1/chat/completions',
      env: ['SILICONFLOW_FAST_API_KEY'],
      models: ['Qwen/Qwen3-30B-A3B-Instruct-2507', 'Qwen/Qwen3.8-27B', 'Qwen/Qwen2.5-7B-Instruct'],
    },
  ];
  return defs.map((d) => {
    const envKey = d.id.toUpperCase();
    const models = () => {
      const o = String(process.env[`${envKey}_MODELS`] || '').split(',').map((x) => x.trim()).filter(Boolean);
      return o.length ? o : d.models;
    };
    const spec = {
      id: d.id,
      name: d.name,
      protocol: 'openai' as const,
      chatUrl: d.url,
      envPrefixes: d.env,
      supportsJsonMode: false,
      get fastModel() { return models()[0]; },
      get qualityModel() { return models()[0]; },
      get codeModel() { return models()[0]; },
      get fallbackModels() { return models().slice(1); },
    };
    return spec as ProviderChainSpec;
  });
}

export const PROVIDER_CHAIN_SPECS: ProviderChainSpec[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    protocol: 'gemini',
    chatUrl: 'https://generativelanguage.googleapis.com',
    envPrefixes: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    // BUI-11: every Gemini chain = Neon -> Hydrogen -> Argon -> Flash 3.8 (see geminiModels.ts), then the next providers.
    fastModel: GEMINI_CHAIN_IDS[0],
    qualityModel: GEMINI_CHAIN_IDS[0],
    codeModel: GEMINI_CHAIN_IDS[0],
    visionModel: GEMINI_CHAIN_IDS[0],
    fallbackModels: GEMINI_CHAIN_IDS.slice(1),
    supportsJsonMode: true,
  },
  {
    id: 'groq',
    name: 'Groq',
    protocol: 'openai',
    chatUrl: 'https://api.groq.com/openai/v1/chat/completions',
    envPrefixes: ['GROQ_API_KEY'],
    fastModel: 'openai/gpt-oss-120b',
    qualityModel: 'openai/gpt-oss-120b',
    codeModel: 'openai/gpt-oss-120b',
    visionModel: 'qwen/qwen3.8-27b',
    fallbackModels: ['openai/gpt-oss-20b', 'llama-3.3-70b-versatile'],
    supportsJsonMode: true,
  },
  {
    id: 'codestral',
    name: 'Mistral Codestral',
    protocol: 'openai',
    chatUrl: 'https://codestral.mistral.ai/v1/chat/completions',
    envPrefixes: ['CODESTRAL_API_KEY'],
    fastModel: 'codestral-latest',
    qualityModel: 'codestral-latest',
    codeModel: 'codestral-latest',
    fallbackModels: ['codestral-latest'],
    supportsJsonMode: true,
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    protocol: 'openai',
    chatUrl: 'https://api.cerebras.ai/v1/chat/completions',
    envPrefixes: ['CEREBRAS_API_KEY'],
    fastModel: 'gpt-oss-120b',
    qualityModel: 'gpt-oss-120b',
    codeModel: 'gpt-oss-120b',
    fallbackModels: ['qwen-3.8-27b'],
    supportsJsonMode: true,
  },
  {
    id: 'sambanova',
    name: 'SambaNova',
    protocol: 'openai',
    chatUrl: 'https://api.sambanova.ai/v1/chat/completions',
    envPrefixes: ['SAMBANOVA_API_KEY'],
    fastModel: 'gpt-oss-120b',
    qualityModel: 'gpt-oss-120b',
    codeModel: 'gpt-oss-120b',
    fallbackModels: ['gemma-4-31B-it', 'Meta-Llama-3.3-70B-Instruct', 'Meta-Llama-3.1-8B-Instruct'],
    supportsJsonMode: false,
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    protocol: 'openai',
    chatUrl: 'https://api.mistral.ai/v1/chat/completions',
    envPrefixes: ['MISTRAL_API_KEY'],
    fastModel: 'ministral-8b-latest',
    qualityModel: 'codestral-latest',
    codeModel: 'codestral-latest',
    fallbackModels: ['codestral-latest', 'mistral-code-latest', 'ministral-8b-latest', 'mistral-small-latest'],
    supportsJsonMode: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai',
    chatUrl: 'https://openrouter.ai/api/v1/chat/completions',
    envPrefixes: ['OPENROUTER_API_KEY'],
    fastModel: 'openrouter/free',
    qualityModel: 'nvidia/nemotron-3.5-lightning:free',
    codeModel: 'nvidia/nemotron-3.5-lightning:free',
    visionModel: 'nvidia/nemotron-3.5-super-vl:free',
    fallbackModels: [
      'inclusionai/ling-3.2-flash:free',
      'baidu/ernie-5.5-flash-preview:free',
      'google/gemma-4-31b-it:free',
      'google/gemma-4-26b-a4b-it:free',
      'openrouter/free',
    ],
    supportsJsonMode: true,
    extraHeaders: {
      'HTTP-Referer': 'https://lokizenith.com',
      'X-Title': 'LokiCode',
    },
  },
  {
    id: 'together',
    name: 'Together.ai',
    protocol: 'openai',
    chatUrl: 'https://api.together.xyz/v1/chat/completions',
    envPrefixes: ['TOGETHER_API_KEY'],
    fastModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    qualityModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    codeModel: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    fallbackModels: ['Qwen/Qwen2.5-72B-Instruct-Turbo'],
    supportsJsonMode: true,
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    protocol: 'openai',
    chatUrl: 'https://api.fireworks.ai/inference/v1/chat/completions',
    envPrefixes: ['FIREWORKS_API_KEY'],
    fastModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    qualityModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    codeModel: 'accounts/fireworks/models/qwen2p5-coder-32b-instruct',
    supportsJsonMode: true,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai',
    chatUrl: 'https://api.openai.com/v1/chat/completions',
    envPrefixes: ['OPENAI_API_KEY'],
    fastModel: 'gpt-4o-mini',
    qualityModel: 'gpt-4.1-mini',
    codeModel: 'gpt-4.1-mini',
    visionModel: 'gpt-4o-mini',
    fallbackModels: ['gpt-4o-mini'],
    supportsJsonMode: true,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai',
    chatUrl: 'https://api.deepseek.com/chat/completions',
    envPrefixes: ['DEEPSEEK_API_KEY'],
    fastModel: 'deepseek-chat',
    qualityModel: 'deepseek-chat',
    codeModel: 'deepseek-chat',
    supportsJsonMode: true,
  },
  {
    id: 'xai',
    name: 'xAI Grok',
    protocol: 'openai',
    chatUrl: 'https://api.x.ai/v1/chat/completions',
    envPrefixes: ['XAI_API_KEY', 'GROK_API_KEY'],
    fastModel: 'grok-3-mini-fast',
    qualityModel: 'grok-3-fast',
    codeModel: 'grok-3-fast',
    fallbackModels: ['grok-3-mini-fast'],
    supportsJsonMode: true,
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    protocol: 'openai',
    chatUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    envPrefixes: ['NVIDIA_API_KEY'],
    fastModel: 'z-ai/glm-5.3-flash',
    qualityModel: 'moonshotai/kimi-k3.1-pro',
    codeModel: 'bigcode/starcoder2-15b',
    visionModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    fallbackModels: [
      'google/gemma-3-12b-it',
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'minimaxai/minimax-m3.1-flash',
      'mistralai/mistral-large-4-1t-a52b',
    ],
    supportsJsonMode: false,
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    protocol: 'anthropic',
    chatUrl: 'https://api.anthropic.com/v1/messages',
    envPrefixes: ['ANTHROPIC_API_KEY'],
    fastModel: 'claude-3-5-haiku-latest',
    qualityModel: 'claude-3-7-sonnet-latest',
    codeModel: 'claude-3-7-sonnet-latest',
    visionModel: 'claude-3-7-sonnet-latest',
    fallbackModels: ['claude-3-5-haiku-latest'],
    supportsJsonMode: false,
  },
  ...OPENAI_COMPAT_SPECS(),
  ...FAST_RESERVE_SPECS(),
];

const PLACEHOLDER_KEY_RE =
  /^(my[_-]|your[_-]|replace[_-]|changeme|placeholder|example|test[_-]?key|xxx+|<.+>|\$\{.+\})/i;

export function isUsableApiKey(raw: unknown): boolean {
  const s = String(raw || '').trim();
  if (s.length < 8) return false;
  if (PLACEHOLDER_KEY_RE.test(s)) return false;
  return true;
}

function splitPoolValue(raw: unknown): string[] {
  const s = String(raw || '').trim();
  if (!s) return [];
  return s
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(isUsableApiKey);
}

/**
 * Collects all configured API keys for a provider from:
 *   PREFIX, PREFIX_1..PREFIX_10, and PREFIXS / <BASE>_KEYS pools.
 */
/** Admin-stored keys (encrypted vault). Prepended so they override env keys in the live rotation. */
let providerKeyOverlay: (providerId: ChainProviderId) => string[] = () => [];
export function setProviderKeyOverlay(fn: (providerId: ChainProviderId) => string[]) { providerKeyOverlay = fn; }

export function collectProviderKeys(
  providerId: ChainProviderId,
  env: Record<string, string | undefined> = process.env
): string[] {
  const spec = PROVIDER_CHAIN_SPECS.find((p) => p.id === providerId);
  if (!spec) return [];

  const seen = new Set<string>();
  const out: string[] = [];
  const addKey = (candidate: string) => {
    const clean = candidate.trim();
    if (!isUsableApiKey(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };

  // Admin vault first — new keys join the rotation immediately and take precedence over env.
  try { for (const k of providerKeyOverlay(providerId)) addKey(k); } catch {}

  for (const prefix of spec.envPrefixes) {
    // 1. Primary key e.g. GROQ_API_KEY
    for (const k of splitPoolValue(env[prefix])) addKey(k);

    // 2. Pool variable e.g. GROQ_API_KEYS (or GROQ_API_KEYS_POOL)
    const poolVar = prefix.endsWith('KEY') ? `${prefix}S` : `${prefix}_KEYS`;
    for (const k of splitPoolValue(env[poolVar])) addKey(k);

    // 3. Numbered keys _1 .. _10
    for (let i = 1; i <= 10; i++) {
      for (const k of splitPoolValue(env[`${prefix}_${i}`])) addKey(k);
    }
  }

  return out;
}

export class KeyCooldownTracker {
  private cooledUntil = new Map<string, number>();
  private rrCursor = new Map<string, number>();
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  isHot(slotId: string): boolean {
    return (this.cooledUntil.get(slotId) || 0) <= this.now();
  }

  cool(slotId: string, ms: number) {
    const duration = Math.max(1000, ms);
    this.cooledUntil.set(slotId, this.now() + duration);
  }

  coolForHttpStatus(slotId: string, _status: number, _retryAfterHeader?: string | null) {
    // BUI-11: one rule for every detected error: 6-minute cooldown, then the slot is retried automatically.
    this.cool(slotId, COOLDOWN_MS);
  }

  /** Drop cooldowns whose slot id starts with this prefix (e.g. "gemini:"). */
  clearPrefix(prefix: string) {
    for (const id of [...this.cooledUntil.keys()]) if (id.startsWith(prefix)) this.cooledUntil.delete(id);
  }

  orderHotSlots(providerId: ChainProviderId, keys: string[], providerName: string): KeySlot[] {
    const all: KeySlot[] = keys.map((apiKey, index) => ({
      slotId: `${providerId}:${index}`,
      providerId,
      providerName,
      index,
      apiKey,
    }));
    if (all.length === 0) return [];
    const cursor = (this.rrCursor.get(providerId) || 0) % all.length;
    this.rrCursor.set(providerId, (cursor + 1) % all.length);
    const rotated = [...all.slice(cursor), ...all.slice(0, cursor)];
    return rotated.filter((slot) => this.isHot(slot.slotId));
  }
}

export const chainCooldowns = new KeyCooldownTracker();

export function getHotProviderSlots(
  providerId: ChainProviderId,
  env: Record<string, string | undefined> = process.env,
  tracker: KeyCooldownTracker = chainCooldowns
): KeySlot[] {
  const spec = PROVIDER_CHAIN_SPECS.find((p) => p.id === providerId);
  if (!spec) return [];
  const keys = collectProviderKeys(providerId, env);
  if (!keys.length) return [];
  return tracker.orderHotSlots(providerId, keys, spec.name);
}

export interface ChainCandidate {
  spec: ProviderChainSpec;
  slot: KeySlot;
  model: string;
}

export const KEYLESS_PROVIDER_IDS: ChainProviderId[] = ['ovh', 'llm7', 'kilo', 'pollinations', 'opencode'];

export function buildProviderChainCandidates(opts: {
  purpose?: 'fast' | 'quality' | 'code' | 'vision';
  includeProtocols?: Array<'gemini' | 'openai' | 'anthropic'>;
  onlyProviders?: ChainProviderId[];
  excludeProviders?: ChainProviderId[];
  /** low = prefer overflow keys so background jobs do not starve live user chat */
  priority?: 'user' | 'low';
  env?: Record<string, string | undefined>;
  tracker?: KeyCooldownTracker;
} = {}): ChainCandidate[] {
  const purpose = opts.purpose || 'quality';
  const env = opts.env || process.env;
  const tracker = opts.tracker || chainCooldowns;
  const protocols = opts.includeProtocols || ['gemini', 'openai', 'anthropic'];

  // New keys appear automatically once their env vars are set (FOO_API_KEY, FOO_API_KEY_2, FOO_API_KEYS).
  // Fast purpose prefers the lowest-latency hosts first; quality/code prefer Gemini then the same backups.
  const FAST_FIRST: ChainProviderId[] = [
    'groq',
    'nvidia',
    'cloudflare',
    'cerebras',
    'gemini',
    'sambanova',
    'mistral',
    'codestral',
    'openrouter',
    'together',
    'fireworks',
    'deepseek',
    'xai',
    'openai',
    'anthropic', 'ovh', 'llm7', 'kilo', 'pollinations', 'opencode',
  ];
  const QUALITY_FIRST: ChainProviderId[] = [
    'groq',
    'nvidia',
    'cloudflare',
    'gemini',
    'cerebras',
    'mistral',
    'codestral',
    'openrouter',
    'anthropic',
    'openai',
    'together',
    'fireworks',
    'deepseek',
    'sambanova',
    'xai',
  ];
  const rankOf = (id: ChainProviderId) => {
    const list = purpose === 'fast' ? FAST_FIRST : QUALITY_FIRST;
    const i = list.indexOf(id);
    return i >= 0 ? i : list.length;
  };
  const specs = PROVIDER_CHAIN_SPECS.filter((s) => {
    if (!protocols.includes(s.protocol)) return false;
    if (opts.onlyProviders && !opts.onlyProviders.includes(s.id)) return false;
    if (opts.excludeProviders && opts.excludeProviders.includes(s.id)) return false;
    // BUI-23: the fast reserve chain is separate — only used when a caller names it explicitly.
    if (isFastReserveId(s.id) && !(opts.onlyProviders && opts.onlyProviders.includes(s.id))) return false;
    if (purpose === 'vision' && !s.visionModel) return false;
    return true;
  }).sort((a, b) => rankOf(a.id) - rankOf(b.id));

  const out: ChainCandidate[] = [];
  for (const spec of specs) {
    let keys = collectProviderKeys(spec.id, env);
    if (!keys.length && KEYLESS_PROVIDER_IDS.includes(spec.id) && env.LZ_KEYLESS_PROVIDERS !== '0') keys = ['anonymous-keyless-lane'];
    if (!keys.length) continue;
    let slots = tracker.orderHotSlots(spec.id, keys, spec.name);
    if (opts.priority === 'low') {
      const overflow = slots.filter((slot) => slot.index > 0);
      if (overflow.length) slots = overflow;
    }
    const model =
      purpose === 'vision'
        ? spec.visionModel || spec.qualityModel
        : purpose === 'code'
          ? spec.codeModel
          : purpose === 'fast'
            ? spec.fastModel
            : spec.qualityModel;
    for (const slot of slots) {
      out.push({ spec, slot, model });
    }
  }
  return out;
}

export function getConfiguredKeyChainSummary(
  env: Record<string, string | undefined> = process.env,
  tracker: KeyCooldownTracker = chainCooldowns
) {
  const providers = PROVIDER_CHAIN_SPECS.map((spec) => {
    const keys = collectProviderKeys(spec.id, env);
    const hotKeys = keys.filter((_, idx) => tracker.isHot(`${spec.id}:${idx}`)).length;
    return {
      id: spec.id,
      name: spec.name,
      protocol: spec.protocol,
      configuredKeys: keys.length,
      hotKeys,
      models: {
        fast: spec.fastModel,
        quality: spec.qualityModel,
        code: spec.codeModel,
        ...(spec.visionModel ? { vision: spec.visionModel } : {}),
      },
    };
  });

  const configured = providers.filter((p) => p.configuredKeys > 0);
  return {
    totalProvidersConfigured: configured.length,
    totalKeysConfigured: configured.reduce((sum, p) => sum + p.configuredKeys, 0),
    providers,
  };
}

function stripThinkTags(text: string): string {
  return String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
}

function normalizeMessagesForOpenAI(messages: any[], systemInstruction?: string) {
  const out: any[] = [];
  if (systemInstruction && systemInstruction.trim()) {
    out.push({ role: 'system', content: systemInstruction.trim() });
  }
  for (const m of messages || []) {
    const role = m?.role === 'assistant' || m?.role === 'model' ? 'assistant' : m?.role === 'system' ? 'system' : 'user';
    if (Array.isArray(m?.content)) {
      out.push({ role, content: m.content });
    } else {
      out.push({ role, content: String(m?.content || '') });
    }
  }
  return out;
}

function normalizeMessagesForAnthropic(messages: any[], systemInstruction?: string) {
  let sys = String(systemInstruction || '').trim();
  const out: any[] = [];
  for (const m of messages || []) {
    if (m?.role === 'system') {
      const t = Array.isArray(m.content)
        ? m.content.filter((p: any) => p.type === 'text').map((p: any) => p.text).join('\n')
        : String(m.content || '');
      if (t.trim()) sys = sys ? `${sys}\n\n${t.trim()}` : t.trim();
      continue;
    }
    const role = m?.role === 'assistant' || m?.role === 'model' ? 'assistant' : 'user';
    if (Array.isArray(m?.content)) {
      const parts: any[] = [];
      for (const p of m.content) {
        if (p?.type === 'text') parts.push({ type: 'text', text: String(p.text || '') });
        else if (p?.type === 'image_url' && p.image_url?.url) {
          const match = String(p.image_url.url).match(/^data:(image\/[\w+.-]+);base64,(.+)$/);
          if (match) {
            parts.push({
              type: 'image',
              source: { type: 'base64', media_type: match[1], data: match[2] },
            });
          }
        }
      }
      if (parts.length) out.push({ role, content: parts });
    } else {
      out.push({ role, content: String(m?.content || '') });
    }
  }
  if (!out.length) out.push({ role: 'user', content: 'Hello' });
  return { system: sys, messages: out };
}

function normalizeMessagesForGemini(messages: any[], systemInstruction?: string) {
  let sys = String(systemInstruction || '').trim();
  const contents: Array<{ role: string; parts: any[] }> = [];
  for (const m of messages || []) {
    if (m?.role === 'system') {
      const t = Array.isArray(m.content)
        ? m.content.filter((p: any) => p?.type === 'text').map((p: any) => p.text).join('\n')
        : String(m.content || '');
      if (t.trim()) sys = sys ? `${sys}\n\n${t.trim()}` : t.trim();
      continue;
    }
    const role = m?.role === 'assistant' || m?.role === 'model' ? 'model' : 'user';
    const parts: any[] = [];
    if (Array.isArray(m?.content)) {
      for (const p of m.content) {
        if (p?.type === 'text' && p.text) parts.push({ text: String(p.text) });
        else if (p?.type === 'image_url' && p.image_url?.url) {
          const match = String(p.image_url.url).match(/^data:(image\/[\w+.-]+);base64,(.+)$/);
          if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
        }
      }
    } else if (String(m?.content || '')) {
      parts.push({ text: String(m.content) });
    }
    if (parts.length) contents.push({ role, parts });
  }
  if (!contents.length) contents.push({ role: 'user', parts: [{ text: 'Hello' }] });
  return { system: sys, contents };
}

function extractGeminiText(j: any): string {
  const parts = j?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.map((p: any) => String(p?.text || '')).join('').trim();
}

/** Streaming variant: keeps whitespace at chunk edges (trimming glued words and broke markdown) and skips thought parts. */
function extractGeminiStreamText(j: any): string {
  const parts = j?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.filter((p: any) => !p?.thought).map((p: any) => String(p?.text || '')).join('');
}

function extractOpenAIText(j: any): string {
  const msg = j?.choices?.[0]?.message || {};
  const content = msg.content;
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) text = content.map((p: any) => String(p?.text || p?.content || '')).join('');
  return stripThinkTags(text).trim();
}

function looksLikeAuthFailure(status: number, bodyText?: string): boolean {
  if (status === 401 || status === 403 || status === 402) return true;
  if (!bodyText) return false;
  return /incorrect api key|invalid api key|invalid-argument.*api key|api key provided|unauthorized|permission.?denied|revoked/i.test(bodyText);
}

function getModelsForCandidate(candidate: ChainCandidate, purpose: 'fast' | 'quality' | 'code' | 'vision'): string[] {
  const list = [candidate.model];
  if ((purpose !== 'vision' || candidate.spec.id === 'gemini') && Array.isArray(candidate.spec.fallbackModels)) {
    for (const m of candidate.spec.fallbackModels) {
      if (m && !list.includes(m)) list.push(m);
    }
  }
  return list;
}

function applyReasoningSettings(
  providerId: ChainProviderId,
  modelName: string,
  body: Record<string, any>,
  requestedMaxTokens: number
) {
  const isReasoningFastHost = (providerId === 'groq' || providerId === 'cerebras') && /gpt-oss|qwen/i.test(modelName);
  if (isReasoningFastHost) {
    body.reasoning_effort = /qwen/i.test(modelName) ? 'none' : 'low';
    body.max_tokens = Math.min(Math.max(requestedMaxTokens, 512), 8192);
  }
  // BUI-23 fast reserve: answer directly (no hidden thinking) so the first token arrives in ~1s.
  if (providerId === 'fastlane2' && /gpt-oss|qwen/i.test(modelName)) {
    body.reasoning_effort = /qwen/i.test(modelName) ? 'none' : 'low';
    body.max_tokens = Math.min(Math.max(requestedMaxTokens, 512), 8192);
  }
  if (providerId === 'fastlane' && /nemotron|glm|kimi|qwen/i.test(modelName)) {
    body.chat_template_kwargs = { enable_thinking: false };
  }
  if (providerId === 'fastlane3' && /qwen3\.[0-9]|qwen3-8b|qwen3-14b|qwen3-32b|glm|deepseek-v[34]/i.test(modelName)) {
    body.enable_thinking = false;
  }
}

const CHAIN_USER_AGENT = 'Mozilla/5.0 (compatible; LokizenithAI/1.0; +https://lokizenith.com)';

/** Rough token estimate (≈3.6 chars/token, images ≈1.2k tokens). Cheap, no tokenizer. */
export function estimatePromptTokens(messages: any[], systemInstruction?: string): number {
  let chars = String(systemInstruction || '').length;
  let images = 0;
  for (const m of messages || []) {
    if (Array.isArray(m?.content)) {
      for (const p of m.content) {
        if (p?.type === 'text') chars += String(p.text || '').length;
        else if (p?.type === 'image_url') images += 1;
        else if (p?.type === 'file') images += 2;
      }
    } else chars += String(m?.content || '').length;
  }
  return Math.ceil(chars / 3.6) + images * 1200;
}

/** Max prompt+output tokens a free-tier provider/model accepts in one request (TPM / context). */
export function providerRequestBudget(providerId: ChainProviderId, model: string): number {
  if (providerId === 'groq' || providerId === 'fastlane2') return /qwen/i.test(model) ? 7400 : 7800;
  if (providerId === 'cerebras') return /gpt-oss/i.test(model) ? 60000 : 120000;
  if (providerId === 'gemini') return 900000;
  if (providerId === 'sambanova') return 16000;
  if (providerId === 'mistral' || providerId === 'codestral') return 120000;
  return 120000;
}

/** Highest max_tokens each provider allows for a single answer. */
export function providerOutputCap(providerId: ChainProviderId, model: string): number {
  if (providerId === 'gemini') return 65536;
  if (providerId === 'cerebras') return 32768;
  if (providerId === 'groq' || providerId === 'fastlane2') return 8192;
  if (providerId === 'fastlane') return 16384;
  if (providerId === 'nvidia' || providerId === 'openrouter' || providerId === 'mistral') return 16384;
  if (providerId === 'anthropic') return 8192;
  return 8192;
}

/** Fit max output tokens to the provider cap and its per-request token budget. Returns 0 if the prompt alone does not fit. */
export function fitOutputTokens(providerId: ChainProviderId, model: string, requested: number, promptTokens: number): number {
  const cap = providerOutputCap(providerId, model);
  const budget = providerRequestBudget(providerId, model);
  const room = budget - promptTokens - 200;
  if (room < 300) return 0;
  return Math.max(128, Math.min(Math.max(requested, 128), cap, room));
}

function isLengthFinish(reason: unknown): boolean {
  return /^(length|max_tokens|MAX_TOKENS)$/i.test(String(reason || ''));
}

/** BUI-42: a live stream is too slow (not silent) once we have a full window of tokens. */
export function shouldStallSlowStream(chars: number, elapsedMs: number, minCharsPerSec: number, windowMs = 2000): boolean {
  if (!(minCharsPerSec > 0) || elapsedMs < windowMs) return false;
  return chars / (elapsedMs / 1000) < minCharsPerSec;
}


export interface RawStreamResult {
  ok: boolean;
  status?: number;
  retryAfter?: string | null;
  text: string;
  providerId: ChainProviderId;
  slotId: string;
  model?: string;
  finishReason?: string;
  cutOff?: boolean;
  /** BUI-11: why the attempt failed (no secrets) and when the failure was detected (ms epoch). */
  reason?: string;
  detectedAt?: number;
  errorBody?: Promise<string>;
  /** BUI-22: the stream went silent mid-answer and was cut by the idle watchdog. */
  stalled?: boolean;
}

/** Detect an error carried inside a stream event (SSE `error` object, blocked prompt, or an empty terminal first chunk). */
function streamEventError(j: any, gotFirstToken: boolean, protocol: 'gemini' | 'openai' | 'anthropic'): { status: number; reason: string } | null {
  if (!j || typeof j !== 'object') return null;
  if (j.error || j.type === 'error') {
    const e = j.error || {};
    const code = Number(e.code || e.status_code || e.status) || 0;
    const status = code >= 400 && code < 600 ? code : 500;
    return { status, reason: 'Stream error event: ' + String(e.message || e.type || e.status || 'error').slice(0, 160) };
  }
  if (gotFirstToken) return null;
  if (protocol === 'gemini') {
    if (j.promptFeedback?.blockReason) return { status: 400, reason: 'Blocked first chunk: ' + String(j.promptFeedback.blockReason) };
    const fr = j.candidates?.[0]?.finishReason;
    if (fr && !extractGeminiStreamText(j) && !/^STOP$/i.test(String(fr))) return { status: 500, reason: 'Empty first chunk (' + String(fr) + ')' };
  }
  return null;
}

async function streamKeyedProviderOnceRaw(opts: {
  candidate: ChainCandidate;
  modelOverride?: string;
  messages: any[];
  systemInstruction?: string;
  maxTokens: number;
  temperature?: number;
  firstTokenTimeoutMs?: number;
  totalTimeoutMs?: number;
  signal?: AbortSignal;
  /** Exact max output tokens (already fitted); skips the legacy 8192 clamp. */
  exactMaxTokens?: number;
  /** BUI-22 stall watchdog: after the first token, abort (cut off, keep the text) when no token arrives for this long. */
  idleTimeoutMs?: number;
  /** BUI-42: after the first ~2s of tokens, cut over if the live rate stays below this many chars/s. */
  minCharsPerSec?: number;
  /** Background caller: soft failures are not shared with the cooldown registry (see StreamChainOpts). */
  isolateHealth?: boolean;
  /** Turbo soft cap: honour totalTimeoutMs as-is instead of flooring it at ttft+2s. */
  softTotalCap?: boolean;
  onDelta: (delta: string) => void;
}): Promise<RawStreamResult> {
  const { candidate } = opts;
  let stalled = false;
  let idleTimer: NodeJS.Timeout | null = null;
  let rateTimer: NodeJS.Timeout | null = null;
  const idleMs = Math.max(0, Number(opts.idleTimeoutMs) || 0);
  const minCps = Math.max(0, Number(opts.minCharsPerSec) || 0);
  const rateWindowMs = 2000;
  let rateFirstAt = 0;
  let rateChars = 0;
  {
    const userDelta = opts.onDelta;
    opts = {
      ...opts,
      onDelta: (d: string) => {
        userDelta(d);
        if (idleMs) {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => { stalled = true; cutOff = true; ctl.abort(); }, idleMs);
        }
        if (minCps > 0) {
          if (!rateFirstAt) rateFirstAt = Date.now();
          rateChars += d.length;
          if (!rateTimer) {
            const check = () => {
              rateTimer = null;
              if (stalled) return;
              const elapsed = Date.now() - rateFirstAt;
              if (shouldStallSlowStream(rateChars, elapsed, minCps, rateWindowMs)) {
                stalled = true;
                cutOff = true;
                ctl.abort();
                return;
              }
              if (elapsed < rateWindowMs) rateTimer = setTimeout(check, Math.max(50, rateWindowMs - elapsed));
              else rateTimer = setTimeout(check, 1000);
            };
            rateTimer = setTimeout(check, rateWindowMs);
          }
        }
      },
    };
  }
  const { spec, slot } = candidate;
  const model = opts.modelOverride || candidate.model;
  const ctl = new AbortController();
  let gotFirstToken = false;
  let fullText = '';
  let finishReason = '';
  let cutOff = false;
  const outMax = opts.exactMaxTokens && opts.exactMaxTokens > 0 ? Math.floor(opts.exactMaxTokens) : Math.min(Math.max(opts.maxTokens, 128), 8192);
  const onOuterAbort = () => ctl.abort();
  if (opts.signal) {
    if (opts.signal.aborted) ctl.abort();
    else opts.signal.addEventListener('abort', onOuterAbort, { once: true });
  }

  // Hard first-token timeout only (never switch on mere slowness). 12s is the default; callers
  // pass a shorter budget for Turbo/Ultra (see thinkingBudgets.ts). Floor at 800ms so a mid-flight stall is still caught.
  const ttftMs = Math.max(800, opts.firstTokenTimeoutMs ?? HARD_TTFT_MS);
  const totalMs = opts.softTotalCap
    ? Math.max(800, opts.totalTimeoutMs ?? 25_000)
    : Math.max(opts.totalTimeoutMs ?? 25_000, ttftMs + 2000);
  let streamErr: { status: number; reason: string } | null = null;
  let ttftFired = false;
  let detectedAt = 0;
  const failEvt = (e: { status: number; reason: string }) => {
    if (streamErr) return;
    streamErr = e;
    detectedAt = Date.now();
    ctl.abort();
  };

  const ttftTimer = setTimeout(() => {
    if (!gotFirstToken) {
      ttftFired = true;
      detectedAt = Date.now();
      ctl.abort();
    }
  }, ttftMs);
  const totalTimer = setTimeout(() => {
    if (gotFirstToken) cutOff = true;
    ctl.abort();
  }, totalMs);

  try {
    if (spec.protocol === 'anthropic') {
      const norm = normalizeMessagesForAnthropic(opts.messages, opts.systemInstruction);
      const res = await fetch(spec.chatUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': slot.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: Math.min(outMax, 8192),
          temperature: opts.temperature ?? 0.3,
          ...(norm.system ? { system: norm.system } : {}),
          messages: norm.messages,
          stream: true,
        }),
        signal: ctl.signal,
      });

      if (!res.ok || !res.body) {
        return {
          ok: false,
          status: res.status,
          retryAfter: res.headers.get('retry-after'),
          text: '',
          reason: reasonFor(res.status),
          detectedAt: Date.now(),
          errorBody: res.text().catch(() => ''),
          providerId: spec.id,
          slotId: slot.slotId,
        };
      }

      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl = buf.indexOf('\n');
        while (nl >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line.startsWith('data:')) {
            const raw = line.slice(5).trim();
            if (raw && raw !== '[DONE]') {
              try {
                const j = JSON.parse(raw);
                const evErr = streamEventError(j, gotFirstToken, 'anthropic');
                if (evErr) { failEvt(evErr); break; }
                if (j?.delta?.stop_reason) finishReason = String(j.delta.stop_reason);
                const delta = j?.delta?.text || '';
                if (delta) {
                  if (!gotFirstToken) {
                    gotFirstToken = true;
                    clearTimeout(ttftTimer);
                  }
                  fullText += delta;
                  opts.onDelta(delta);
                }
              } catch {}
            }
          }
          nl = buf.indexOf('\n');
        }
      }
      if (streamErr) throw new Error('stream_error');
      return { ok: fullText.trim().length > 0, status: res.status, text: fullText, providerId: spec.id, slotId: slot.slotId, model, finishReason, cutOff, ...(fullText.trim() ? {} : { reason: 'Empty response', detectedAt: Date.now() }) };
    }

    if (spec.protocol === 'gemini') {
      const norm = normalizeMessagesForGemini(opts.messages, opts.systemInstruction);
      const url =
        `${spec.chatUrl.replace(/\/$/, '')}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': slot.apiKey,
          'User-Agent': CHAIN_USER_AGENT,
        },
        body: JSON.stringify({
          ...(norm.system ? { systemInstruction: { parts: [{ text: norm.system }] } } : {}),
          contents: norm.contents,
          generationConfig: {
            maxOutputTokens: Math.min(outMax, 65536),
            temperature: opts.temperature ?? 0.3,
            ...(/^gemini-3(\.1)?-flash/i.test(model) ? { thinkingConfig: { thinkingLevel: 'minimal' } } : {}), // 3.8-flash and gemini-4-* reject MINIMAL
          },
        }),
        signal: ctl.signal,
      });
      if (!res.ok || !res.body) {
        return {
          ok: false,
          status: res.status,
          retryAfter: res.headers.get('retry-after') || res.headers.get('retry-after-ms'),
          text: '',
          reason: reasonFor(res.status),
          detectedAt: Date.now(),
          errorBody: res.text().catch(() => ''),
          providerId: spec.id,
          slotId: slot.slotId,
          model,
        };
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl = buf.indexOf('\n');
        while (nl >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line.startsWith('data:')) {
            const raw = line.slice(5).trim();
            if (raw && raw !== '[DONE]') {
              try {
                const gj = JSON.parse(raw);
                const evErr = streamEventError(gj, gotFirstToken, 'gemini');
                if (evErr) { failEvt(evErr); break; }
                if (gj?.candidates?.[0]?.finishReason) finishReason = String(gj.candidates[0].finishReason);
                const delta = extractGeminiStreamText(gj);
                if (delta) {
                  if (!gotFirstToken) {
                    gotFirstToken = true;
                    clearTimeout(ttftTimer);
                  }
                  fullText += delta;
                  opts.onDelta(delta);
                }
              } catch {}
            }
          }
          nl = buf.indexOf('\n');
        }
      }
      if (streamErr) throw new Error('stream_error');
      return { ok: fullText.trim().length > 0, status: res.status, text: fullText, providerId: spec.id, slotId: slot.slotId, model, finishReason, cutOff, ...(fullText.trim() ? {} : { reason: 'Empty response', detectedAt: Date.now() }) };
    }

    // OpenAI-compatible protocol (Groq, Codestral, Cerebras, SambaNova, Mistral, OpenRouter, Together, Fireworks, OpenAI, DeepSeek, xAI, NVIDIA)
    const oaiMsgs = normalizeMessagesForOpenAI(opts.messages, opts.systemInstruction);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': CHAIN_USER_AGENT,
      Authorization: `Bearer ${slot.apiKey}`,
      ...(spec.extraHeaders || {}),
    };
    const streamBody: Record<string, any> = {
      model,
      messages: oaiMsgs,
      max_tokens: outMax,
      temperature: opts.temperature ?? 0.3,
      stream: true,
    };
    applyReasoningSettings(spec.id, model, streamBody, outMax);
    if (opts.exactMaxTokens && opts.exactMaxTokens > 0) streamBody.max_tokens = outMax;

    const res = await fetch(spec.chatUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(streamBody),
      signal: ctl.signal,
    });

    if (!res.ok || !res.body) {
      return {
        ok: false,
        status: res.status,
        retryAfter: res.headers.get('retry-after'),
        text: '',
          reason: reasonFor(res.status),
          detectedAt: Date.now(),
          errorBody: res.text().catch(() => ''),
        providerId: spec.id,
        slotId: slot.slotId,
      };
    }

    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let rawAcc = '';
    let inThink = false;

    const handleDelta = (rawDelta: string) => {
      if (!rawDelta) return;
      rawAcc += rawDelta;
      if (rawAcc.includes('<think>') && !rawAcc.includes('</think>')) {
        inThink = true;
        return;
      }
      let emit = rawDelta;
      if (inThink) {
        inThink = false;
        emit = stripThinkTags(rawAcc).trim();
      }
      if (!emit) return;
      if (!gotFirstToken) {
        gotFirstToken = true;
        clearTimeout(ttftTimer);
      }
      fullText += emit;
      opts.onDelta(emit);
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim();
          if (data && data !== '[DONE]') {
            try {
              const j = JSON.parse(data);
              const evErr = streamEventError(j, gotFirstToken, 'openai');
              if (evErr) { failEvt(evErr); break; }
              if (j?.choices?.[0]?.finish_reason) finishReason = String(j.choices[0].finish_reason);
              const content = j?.choices?.[0]?.delta?.content;
              if (typeof content === 'string' && content) {
                handleDelta(content);
              }
            } catch {}
          }
        }
        nl = buf.indexOf('\n');
      }
    }

    if (streamErr) throw new Error('stream_error');
      return { ok: fullText.trim().length > 0, status: res.status, text: fullText, providerId: spec.id, slotId: slot.slotId, model, finishReason, cutOff, ...(fullText.trim() ? {} : { reason: 'Empty response', detectedAt: Date.now() }) };
  } catch {
    if (!gotFirstToken) {
      const se = streamErr as { status: number; reason: string } | null;
      const reason = se ? se.reason : ttftFired ? `Hard timeout (no first token in ${Math.round(ttftMs / 1000)}s)` : opts.signal?.aborted ? 'Cancelled' : 'Connection error';
      return { ok: false, status: se ? se.status : 0, text: '', providerId: spec.id, slotId: slot.slotId, model, reason, detectedAt: detectedAt || Date.now() };
    }
    return { ok: fullText.trim().length > 0, text: fullText, providerId: spec.id, slotId: slot.slotId, model, finishReason, cutOff: true, ...(stalled ? { stalled: true, reason: `Stalled (no tokens for ${Math.round(idleMs / 100) / 10}s)` } : {}) };
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    if (rateTimer) clearTimeout(rateTimer);
    clearTimeout(ttftTimer);
    clearTimeout(totalTimer);
    if (opts.signal) opts.signal.removeEventListener('abort', onOuterAbort);
  }
}

export interface StreamChainOpts {
  messages: any[];
  systemInstruction?: string;
  maxTokens: number;
  temperature?: number;
  purpose?: 'fast' | 'quality' | 'code' | 'vision';
  onlyProviders?: ChainProviderId[];
  excludeProviders?: ChainProviderId[];
  includeProtocols?: Array<'gemini' | 'openai' | 'anthropic'>;
  priority?: 'user' | 'low';
  firstTokenTimeoutMs?: number;
  totalTimeoutMs?: number;
  onDelta: (delta: string) => void;
  env?: Record<string, string | undefined>;
  tracker?: KeyCooldownTracker;
  /** Long answers (Detailed/Long): prefer high-output, high-throughput hosts first and lift the 8k cap. */
  longForm?: boolean;
  /** When a provider stops at its length limit (or the stream is cut by a timeout), continue seamlessly. */
  autoContinueRounds?: number;
  /** BUI-39: if the finished answer is under this many words, keep continuing so Long/Detailed meet their floor. */
  minWords?: number;
  /** Overall wall-clock budget across continuation rounds. */
  overallBudgetMs?: number;
  /** Name shown in the admin failover log (BUI-11). */
  chainName?: string;
  /** Explicit provider order override (ids in priority order). */
  providerOrder?: ChainProviderId[];
  /** Per-provider model override list (tried in order). */
  modelOverrides?: Partial<Record<ChainProviderId, string[]>>;
  signal?: AbortSignal;
  /** BUI-22 stall watchdog (ms of silence after the first token before cutting over to the next provider). */
  idleTimeoutMs?: number;
  /** BUI-42: cut a live-but-too-slow stream (chars/s below this after ~2s) and auto-continue on the next host. No cooldown. */
  minCharsPerSec?: number;
  /** BUI-22 hedged start: when the current attempt has produced no token after this many ms, start the next
   *  candidate in parallel; the first one to stream wins and the others are cancelled (no cooldown for them). */
  hedgeAfterMs?: number;
  /** Turbo opt-in: cap on attempts racing for the first token (legacy default: LZ_HEDGE_MAX_PARALLEL or 2). */
  hedgeMaxParallel?: number;
  /** Turbo opt-in: start this many attempts at t=0 instead of waiting for the hedge timer (clamped to hedgeMaxParallel). */
  hedgeInitialParallel?: number;
  /** Turbo opt-in: hedge across different providers first (round-robin by provider) instead of
   *  spending the parallel slots on more models/keys of the lead provider, and allow a sub-500ms hedge. */
  hedgeDiverseProviders?: boolean;
  /** Turbo soft cap: per-attempt total timeout is honoured as-is (see streamKeyedProviderOnceRaw). */
  softTotalCap?: boolean;
  /** 2026-11-26: background/bulk callers (Sites builder) never put shared provider/model cooldowns on chat;
   *  only hard key failures (401/402/403) are shared. Prevents a long build from starving live chat. */
  isolateHealth?: boolean;
  /** Internal: second pass that ignores soft cooldowns when every candidate was filtered out. */
  _bypassHealth?: boolean;
  /** BUI-23: when the whole existing chain fails (no text at all), try the separate fast reserve chain last. */
  fastReserve?: boolean;
}

type ChainStreamResult = { ok: boolean; text: string; providerId?: ChainProviderId; slotId?: string; model?: string; finishReason?: string; cutOff?: boolean; stalled?: boolean; rounds?: number };

/** Order used for long-form answers: Cerebras streams ~2-3k tok/s with 32k output, then Gemini (65k), Groq, others. */
const LONG_FORM_ORDER: ChainProviderId[] = ['cerebras', 'gemini', 'groq', 'cloudflare', 'nvidia', 'mistral', 'openrouter', 'sambanova', 'codestral', 'together', 'fireworks', 'deepseek', 'xai', 'openai', 'anthropic'];
const LONG_FORM_MODELS: Partial<Record<ChainProviderId, string[]>> = {
  cerebras: ['gpt-oss-120b', 'qwen-3.8-27b'],
  groq: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
};

async function streamKeyedAiChainOnce(opts: StreamChainOpts): Promise<ChainStreamResult> {
  const purpose = opts.purpose || 'quality';
  const tracker = opts.tracker || chainCooldowns;
  let candidates = buildProviderChainCandidates({
    purpose,
    includeProtocols: opts.includeProtocols || ['gemini', 'openai', 'anthropic'],
    onlyProviders: opts.onlyProviders,
    excludeProviders: opts.excludeProviders,
    priority: opts.priority,
    env: opts.env,
    tracker,
  });
  const order = opts.providerOrder || (opts.longForm ? LONG_FORM_ORDER : null);
  if (order) {
    const rank = (id: ChainProviderId) => {
      const i = order.indexOf(id);
      return i >= 0 ? i : order.length;
    };
    candidates = candidates
      .map((c, i) => ({ c, i }))
      .sort((a, b) => rank(a.c.spec.id) - rank(b.c.spec.id) || a.i - b.i)
      .map((x) => x.c);
  }
  const overrides = { ...(opts.longForm ? LONG_FORM_MODELS : {}), ...(opts.modelOverrides || {}) };
  const promptTokens = estimatePromptTokens(opts.messages, opts.systemInstruction);
  const legacyClamp = !opts.longForm && !opts.modelOverrides && opts.maxTokens <= 8192;
  let pendingSwitch: { from: string; reason: string; detectedAt: number; detectMs: number } | null = null;

  if (opts.hedgeAfterMs && opts.hedgeAfterMs > 0) {
    const hr = await runHedgedAttempts(opts, candidates, overrides, purpose, promptTokens, legacyClamp, tracker);
    if (hr.ok || hr.text) return hr;
    if (!opts._bypassHealth && !hr.triedAny && candidates.length && !opts.signal?.aborted) {
      console.warn(`[ai-chain] ${opts.chainName || 'chain'}: every candidate cooling — probing once without soft cooldowns`);
      return streamKeyedAiChainOnce({
        ...opts,
        _bypassHealth: true,
        firstTokenTimeoutMs: Math.min(Number(opts.firstTokenTimeoutMs) || 1000, 1000),
        hedgeAfterMs: opts.hedgeDiverseProviders
          ? Math.min(Number(opts.hedgeAfterMs) || 250, 500)
          : Math.min(Math.max(Number(opts.hedgeAfterMs) || 400, 400), 500),
      });
    }
    return hr;
  }
  let anyTriedOverall = false;

  for (const candidate of candidates) {
    if (opts.signal?.aborted) break;
    const baseModels = overrides[candidate.spec.id] && purpose !== 'vision' ? overrides[candidate.spec.id]! : getModelsForCandidate(candidate, purpose);
    const modelsToTry = baseModels; // vision: overrides ignored, only visionModel may see images
    let lastStatus = 0;
    let lastRetryAfter: string | null | undefined;
    let triedAny = false;
    for (const modelName of modelsToTry) {
      // Skip models whose free-tier request budget cannot hold this prompt (avoids 413s and needless key cooldowns).
      const fitted = fitOutputTokens(candidate.spec.id, modelName, opts.maxTokens, promptTokens);
      if (!fitted) continue;
      // BUI-11: skip provider/models that are cooling down in the shared registry (retried after 6 minutes).
      if (!opts._bypassHealth && !healthAvailable(candidate.spec.id, modelName, candidate.slot.slotId)) continue;
      triedAny = true;
      anyTriedOverall = true;
      let emitted = false;
      const attemptAt = Date.now();
      if (pendingSwitch) {
        recordFailover({ chain: opts.chainName || 'chain', from: pendingSwitch.from, to: `${candidate.spec.id}/${modelName}`, reason: pendingSwitch.reason, detectMs: pendingSwitch.detectMs, switchMs: attemptAt - pendingSwitch.detectedAt });
        lastSwitchStats.push(attemptAt - pendingSwitch.detectedAt);
        if (lastSwitchStats.length > 200) lastSwitchStats.shift();
        pendingSwitch = null;
      }
      const res = await streamKeyedProviderOnce({
        candidate,
        modelOverride: modelName,
        messages: opts.messages,
        systemInstruction: opts.systemInstruction,
        maxTokens: opts.maxTokens,
        exactMaxTokens: legacyClamp ? undefined : fitted,
        temperature: opts.temperature,
        firstTokenTimeoutMs: opts.firstTokenTimeoutMs ?? 4000,
        totalTimeoutMs: opts.totalTimeoutMs ?? 25_000,
        idleTimeoutMs: opts.idleTimeoutMs,
        minCharsPerSec: opts.minCharsPerSec,
        isolateHealth: opts.isolateHealth,
        softTotalCap: opts.softTotalCap,
        signal: opts.signal,
        onDelta: (d) => {
          emitted = true;
          opts.onDelta(d);
        },
      });
      if (res.ok || emitted) {
        return res;
      }
      if (opts.signal?.aborted) break;
      pendingSwitch = { from: `${candidate.spec.id}/${modelName}`, reason: res.reason || reasonFor(res.status || 0), detectedAt: res.detectedAt || Date.now(), detectMs: (res.detectedAt || Date.now()) - attemptAt };
      lastStatus = res.status || 0;
      lastRetryAfter = res.retryAfter;
      // Terminal auth/billing error or network timeout/unreachable on this key -> immediately skip remaining models and move to next key/provider
      if (lastStatus === 0 || lastStatus === 401 || lastStatus === 403 || lastStatus === 402 || lastStatus === 429) {
        break;
      }
    }
    if (!triedAny) continue;
    if (opts.signal?.aborted) break;
    if (lastStatus === 413) continue; // request too large for this key: not a key health problem
    if (lastStatus === 401 || lastStatus === 402 || lastStatus === 403) {
      tracker.coolForHttpStatus(candidate.slot.slotId, lastStatus, lastRetryAfter);
    }
  }
  if (!anyTriedOverall && !opts._bypassHealth && candidates.length && !opts.signal?.aborted) {
    // Self-heal: soft cooldowns (429/timeouts) filtered out every candidate. Probe once anyway instead of
    // answering "all providers busy" while the keys may be healthy again.
    console.warn(`[ai-chain] ${opts.chainName || 'chain'}: every candidate cooling — probing once without soft cooldowns`);
    return streamKeyedAiChainOnce({
      ...opts,
      _bypassHealth: true,
      firstTokenTimeoutMs: Math.min(Number(opts.firstTokenTimeoutMs) || 1000, 1000),
      hedgeAfterMs: Math.min(Math.max(Number(opts.hedgeAfterMs) || 400, 400), 500),
    });
  }
  return { ok: false, text: '' };
}

/** Stable round-robin by provider: every provider's first attempt comes before any provider's second. */
export function hedgeProviderDiversityOrder<T>(items: T[], providerOf: (item: T) => string): T[] {
  const byProvider = new Map<string, T[]>();
  for (const item of items) {
    const id = providerOf(item);
    const bucket = byProvider.get(id);
    if (bucket) bucket.push(item);
    else byProvider.set(id, [item]);
  }
  const buckets = [...byProvider.values()];
  const out: T[] = [];
  for (let round = 0; out.length < items.length; round++) {
    for (const bucket of buckets) if (round < bucket.length) out.push(bucket[round]);
  }
  return out;
}

/**
 * BUI-22 hedged start. Attempts run in chain order; a failure starts the next one at once, and an attempt that
 * has produced no token after `hedgeAfterMs` gets the next candidate started beside it. The first attempt to
 * stream a token wins, every other running attempt is cancelled (cancelled attempts are never cooled down).
 * Turbo opt-in (hedgeDiverseProviders): provider-diverse order, sub-500ms hedge, initial parallel race.
 */
async function runHedgedAttempts(
  opts: StreamChainOpts,
  candidates: ChainCandidate[],
  overrides: Partial<Record<ChainProviderId, string[]>>,
  purpose: 'fast' | 'quality' | 'code' | 'vision',
  promptTokens: number,
  legacyClamp: boolean,
  tracker: KeyCooldownTracker,
): Promise<ChainStreamResult & { triedAny?: boolean }> {
  type Att = { candidate: ChainCandidate; model: string; fitted: number };
  const queue: Att[] = [];
  for (const candidate of candidates) {
    const models = overrides[candidate.spec.id] && purpose !== 'vision' ? overrides[candidate.spec.id]! : getModelsForCandidate(candidate, purpose);
    for (const model of models) {
      const fitted = fitOutputTokens(candidate.spec.id, model, opts.maxTokens, promptTokens);
      if (!fitted) continue;
      if (!opts._bypassHealth && !healthAvailable(candidate.spec.id, model, candidate.slot.slotId)) continue;
      queue.push({ candidate, model, fitted });
    }
  }
  // Turbo (diverse) hedges may go below the legacy 500ms floor; other callers keep it.
  const hedgeMs = opts.hedgeDiverseProviders
    ? Math.max(150, Number(opts.hedgeAfterMs) || 250)
    : Math.max(500, Number(opts.hedgeAfterMs) || 3000);
  if (opts.hedgeDiverseProviders) {
    const diverse = hedgeProviderDiversityOrder(queue, (a) => a.candidate.spec.id);
    queue.length = 0;
    queue.push(...diverse);
  }
  const deadSlots = new Set<string>();
  const triedAny = queue.length > 0;
  const maxParallel = Math.max(1, Math.min(3, Number(opts.hedgeMaxParallel) || Number(process.env.LZ_HEDGE_MAX_PARALLEL) || 2));
  const initialParallel = Math.max(1, Math.min(maxParallel, Number(opts.hedgeInitialParallel) || 1));
  return await new Promise<ChainStreamResult & { triedAny?: boolean }>((resolveRaw) => {
    const resolve = (r: ChainStreamResult) => resolveRaw({ ...r, triedAny });
    let winner: { ctl: AbortController } | null = null;
    let running = 0;
    let settled = false;
    let hedgeTimer: NodeJS.Timeout | null = null;
    const live = new Set<AbortController>();
    const finish = (r: ChainStreamResult) => { if (settled) return; settled = true; if (hedgeTimer) clearTimeout(hedgeTimer); resolve(r); };
    const armHedge = () => {
      if (hedgeTimer) clearTimeout(hedgeTimer);
      hedgeTimer = setTimeout(() => { if (!winner && !settled && running < maxParallel) startNext(); }, hedgeMs);
    };
    const startNext = (): boolean => {
      if (settled || winner || opts.signal?.aborted) return false;
      let att: Att | undefined;
      while ((att = queue.shift())) { if (!deadSlots.has(att.candidate.slot.slotId)) break; }
      if (!att) { if (!running) finish({ ok: false, text: '' }); return false; }
      const a = att;
      const ctl = new AbortController();
      const onOuter = () => ctl.abort();
      opts.signal?.addEventListener('abort', onOuter, { once: true });
      live.add(ctl);
      running++;
      const me = { ctl };
      const attemptAt = Date.now();
      streamKeyedProviderOnce({
        candidate: a.candidate,
        modelOverride: a.model,
        messages: opts.messages,
        systemInstruction: opts.systemInstruction,
        maxTokens: opts.maxTokens,
        exactMaxTokens: legacyClamp ? undefined : a.fitted,
        temperature: opts.temperature,
        firstTokenTimeoutMs: opts.firstTokenTimeoutMs ?? 4000,
        totalTimeoutMs: opts.totalTimeoutMs ?? 25_000,
        idleTimeoutMs: opts.idleTimeoutMs,
        minCharsPerSec: opts.minCharsPerSec,
        isolateHealth: opts.isolateHealth,
        softTotalCap: opts.softTotalCap,
        signal: ctl.signal,
        onDelta: (d) => {
          if (winner && winner !== me) return;
          if (!winner) {
            winner = me;
            if (hedgeTimer) clearTimeout(hedgeTimer);
            for (const other of live) if (other !== ctl) other.abort();
          }
          opts.onDelta(d);
        },
      }).then((res) => {
        running--;
        live.delete(ctl);
        opts.signal?.removeEventListener('abort', onOuter);
        if (winner === me) { finish(res as ChainStreamResult); return; }
        if (winner || settled) return;
        const st = Number(res.status) || 0;
        recordFailover({ chain: opts.chainName || 'chain', from: `${a.candidate.spec.id}/${a.model}`, to: 'next', reason: res.reason || reasonFor(st), detectMs: (res.detectedAt || Date.now()) - attemptAt, switchMs: 0 });
        if (st === 0 || st === 401 || st === 402 || st === 403 || st === 429) deadSlots.add(a.candidate.slot.slotId);
        if (st === 401 || st === 402 || st === 403) tracker.coolForHttpStatus(a.candidate.slot.slotId, st, res.retryAfter);
        if (!startNext() && !running) finish({ ok: false, text: '' });
        else armHedge();
      }).catch(() => {
        running--;
        live.delete(ctl);
        if (!winner && !settled && !startNext() && !running) finish({ ok: false, text: '' });
      });
      armHedge();
      return true;
    };
    if (!startNext()) { finish({ ok: false, text: '' }); return; }
    // Turbo: the first attempts (different providers, thanks to the diverse order) race from t=0;
    // the hedge timer still arms the next one if none of them streams.
    for (let i = 1; i < initialParallel; i++) if (!startNext()) break;
  });
}

/** Recent error->next-attempt switch times (ms) for the admin page (BUI-11). */
export const lastSwitchStats: number[] = [];

const CONTINUE_PROMPT =
  'Continue your previous answer exactly from where it stopped, mid-sentence if needed. Do not repeat anything already written, do not restart, do not add a preamble or say you are continuing. Keep the same language, formatting and structure, and finish the answer completely.';

function countAnswerWords(text: string): number {
  const t = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`\-]+/g, ' ').trim();
  if (!t) return 0;
  return t.split(/\s+/).filter(Boolean).length;
}

function expandShortPrompt(have: number, need: number): string {
  return `Your answer so far is only about ${have} words, but this question requires at least ${need} words with clear sections, examples and nuance. Continue from where you left off in the same language — do not restart, do not repeat, do not add a preamble. Expand the topic thoroughly until the answer is complete and well above the minimum.`;
}

/** Remove a repeated overlap between the end of `prev` and the start of `next`. */
export function stripContinuationOverlap(prev: string, next: string): string {
  const tail = prev.slice(-400);
  for (let len = Math.min(tail.length, next.length, 300); len >= 12; len--) {
    if (tail.endsWith(next.slice(0, len))) return next.slice(len);
  }
  return next;
}

/** True when at least one fast reserve key is configured. */
export function fastReserveConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return FAST_RESERVE_IDS.some((id) => collectProviderKeys(id, env).length > 0);
}

/**
 * BUI-23: stream through the separate fast reserve chain only (fast models, no daily cap). Callers use it
 * strictly AFTER their existing chains failed; it never changes which models the existing chains use.
 */
export async function streamFastReserveChain(opts: StreamChainOpts): Promise<ChainStreamResult> {
  if ((opts.purpose || 'quality') === 'vision' || opts.signal?.aborted || !fastReserveConfigured(opts.env)) return { ok: false, text: '' };
  const tight = !!opts.hedgeDiverseProviders;
  const ttft = tight
    ? Math.max(800, Math.min(Number(opts.firstTokenTimeoutMs) || 1200, 8000))
    : Math.max(4000, Math.min(Number(opts.firstTokenTimeoutMs) || 8000, 8000));
  const res = await streamKeyedAiChainOnce({
    ...opts,
    purpose: opts.purpose === 'code' ? 'code' : 'quality',
    onlyProviders: FAST_RESERVE_IDS,
    excludeProviders: undefined,
    includeProtocols: ['openai'],
    providerOrder: FAST_RESERVE_IDS,
    modelOverrides: undefined,
    longForm: false,
    priority: 'user',
    firstTokenTimeoutMs: ttft,
    totalTimeoutMs: tight ? Math.max(Number(opts.totalTimeoutMs) || 0, ttft + 800) : Math.max(Number(opts.totalTimeoutMs) || 0, 45_000),
    hedgeAfterMs: tight ? (Number(opts.hedgeAfterMs) || 250) : 1800,
    chainName: `${opts.chainName || 'chain'}+fast`,
    fastReserve: false,
    _bypassHealth: false,
  });
  if (res.ok) console.log(`[ai-chain] ${opts.chainName || 'chain'}: answered by the fast reserve chain`);
  return res;
}

/**
 * BUI-28 (2026-11-27): chat fast lane. Light chat turns (no code/UI, no media, not Extra High, not Long) start
 * on the fastest lane models instead of walking the big chain first:
 *   1. Groq qwen3.8-27b (~0.4s first token, good Hebrew; shared org limit 8K tokens/min, so it often 429s fast)
 *   2. NVIDIA nemotron-3.5-lightning (~0.4-0.9s) for English/Latin text only: in Hebrew it misreads questions
 *      and it ignores the product identity (names its maker), so it never serves Hebrew or "who are you" turns
 *   3. NVIDIA nemotron-3-ultra (~0.8-1.2s first token, strong, keeps the product identity)
 *   Hebrew and other non-Latin text: Groq qwen3.8-27b -> gpt-oss-120b -> gpt-oss-20b (separate token buckets), then
 *   NVIDIA ultra, then Cohere command-a (trial key: ~1,000 calls/month, so it is the backup, not the lead).
 * A failure starts the next model at once; a silent model gets the next one started beside it after ~650ms.
 * Thinking is off for all of them (see applyReasoningHints). If none streams, the caller continues with the
 * existing chains unchanged, so the bigger models keep their jobs for heavy turns and stay as fallbacks.
 * Env: LZ_CHAT_FASTLANE_MODELS_A (NVIDIA lane) / _B (Groq lane) override the model lists (comma separated).
 */
export const CHAT_FAST_LANE_ORDER: ChainProviderId[] = ['fastlane2', 'fastlane'];
const LANE_LIGHTNING = 'nvidia/nemotron-3.5-lightning-30b-a3b';
const LANE_ULTRA = 'nvidia/nemotron-3-ultra-550b-a55b';
const IDENTITY_Q_RX = /\b(who|what)\s+(are|r)\s+(you|u)\b|\byour (name|model|maker|creator)\b|\b(which|what) (ai|model|llm)\b|\b(ai|model|llm) are (you|u)\b|\b(made|built|created|trained|developed) you\b|מי אתה|מי את\b|מה אתה|מה את\b|איזה מודל|מי יצר|מי בנה|מי פיתח|מה שמך|איך קוראים לך/i;
export function chatFastLaneModels(userText = '', env: Record<string, string | undefined> = process.env, science = false, noSmall = false): Partial<Record<ChainProviderId, string[]>> {
  const list = (v: string | undefined) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
  const text = String(userText || '');
  const latinOnly = !/[\u0590-\u05FF\u0600-\u06FF\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(text);
  // BUI-46: the lightning model ignored the product identity even on "hi" (named its maker and looped for 25s on the
  // live site), so it is no longer in the default lane. LZ_CHAT_FASTLANE_LIGHTNING=1 brings it back for English text.
  const lightningOk = String(env.LZ_CHAT_FASTLANE_LIGHTNING || '') === '1' && latinOnly && !IDENTITY_Q_RX.test(text);
  const a = list(env.LZ_CHAT_FASTLANE_MODELS_A);
  const b = list(env.LZ_CHAT_FASTLANE_MODELS_B);
  return {
    // Non-Latin text: Cohere command-a (~0.9s first token) as the backup beside NVIDIA ultra.
    ...(latinOnly ? {} : { cohere: ['command-a-03-2025'] }),
    // Non-Latin text: a second Groq model (its own token bucket) before the slower NVIDIA ultra.
    // BUI-57: science / math / factual turns lead with the most knowledgeable fast model (gpt-oss-120b ~1s for a full answer).
    fastlane2: b.length ? b : (science ? (noSmall ? ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'] : ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']) : (latinOnly && lightningOk ? ['qwen/qwen3.8-27b'] : ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'])),
    fastlane: a.length ? a.filter((m) => lightningOk || m !== LANE_LIGHTNING) : (lightningOk ? [LANE_LIGHTNING, LANE_ULTRA] : [LANE_ULTRA]),
  };
}
export async function streamChatFastLane(opts: StreamChainOpts & { userText?: string; science?: boolean; noSmall?: boolean; noSlowLane?: boolean }): Promise<ChainStreamResult> {
  if ((opts.purpose || 'fast') === 'vision' || opts.signal?.aborted) return { ok: false, text: '' };
  if (!CHAT_FAST_LANE_ORDER.some((id) => collectProviderKeys(id, opts.env || process.env).length > 0)) return { ok: false, text: '' };
  const { userText, science, noSmall, noSlowLane, ...rest } = opts;
  const models = chatFastLaneModels(userText || '', opts.env || process.env, !!science, !!noSmall);
  // BUI-57: a turn with a hard time budget skips the big NVIDIA model (8-18s for a full answer) and uses Cohere as the backup.
  let order: ChainProviderId[] = models.cohere ? ['fastlane2', 'fastlane', 'cohere'] : CHAT_FAST_LANE_ORDER;
  if (noSlowLane) order = models.cohere ? ['fastlane2', 'cohere'] : ['fastlane2'];
  return streamKeyedAiChain({
    ...rest,
    purpose: 'fast',
    onlyProviders: order,
    excludeProviders: undefined,
    includeProtocols: ['openai'],
    providerOrder: order,
    modelOverrides: models,
    longForm: false,
    priority: 'user',
    firstTokenTimeoutMs: opts.firstTokenTimeoutMs ?? 2000,
    totalTimeoutMs: opts.totalTimeoutMs ?? 40_000,
    hedgeAfterMs: opts.hedgeAfterMs ?? 650,
    idleTimeoutMs: opts.idleTimeoutMs ?? 2000,
    minCharsPerSec: opts.minCharsPerSec ?? 80,
    autoContinueRounds: opts.autoContinueRounds ?? 2,
    overallBudgetMs: opts.overallBudgetMs ?? Math.max(Number(opts.totalTimeoutMs) || 0, 40_000),
    chainName: `${opts.chainName || 'chat'}+lane`,
    fastReserve: false,
  });
}

/**
 * BUI-28: keep the fast-lane connections warm so a chat turn does not pay a fresh TLS handshake (~150-400ms).
 * Raises the fetch keep-alive window to 60s and lists models on the lane hosts every 40s (no tokens used).
 * LZ_LANE_WARM=0 turns it off.
 */
let laneWarmerStarted = false;
export function startChatLaneWarmer(env: Record<string, string | undefined> = process.env): void {
  if (laneWarmerStarted || String(env.LZ_LANE_WARM || '') === '0') return;
  laneWarmerStarted = true;
  const targets = CHAT_FAST_LANE_ORDER.map((id) => {
    const spec = PROVIDER_CHAIN_SPECS.find((p) => p.id === id);
    const key = collectProviderKeys(id, env)[0];
    return spec && key ? { url: String(spec.chatUrl).replace(/\/chat\/completions$/, '/models'), key } : null;
  }).filter(Boolean) as Array<{ url: string; key: string }>;
  if (!targets.length) return;
  const ping = async () => {
    await Promise.all(targets.map(async (t) => {
      try {
        const r = await fetch(t.url, { headers: { Authorization: `Bearer ${t.key}` }, signal: AbortSignal.timeout(5000) });
        await r.arrayBuffer();
      } catch {}
    }));
  };
  void (async () => {
    await ping();
    try {
      // Node's built-in fetch keeps idle sockets only ~4s by default; reuse its own Agent class with a longer window.
      const sym = Symbol.for('undici.globalDispatcher.1');
      const cur = (globalThis as any)[sym];
      if (cur && typeof cur.constructor === 'function') {
        (globalThis as any)[sym] = new cur.constructor({ keepAliveTimeout: 60_000, keepAliveMaxTimeout: 600_000 });
      }
    } catch {}
    await ping();
    setInterval(() => { void ping(); }, 40_000).unref();
  })();
}

/** BUI-23: non-streaming call through the separate fast reserve chain only. */
export async function callFastReserveChain(opts: Parameters<typeof callKeyedAiChain>[0]): Promise<{ ok: boolean; text: string; providerId?: ChainProviderId; model?: string }> {
  if ((opts.purpose || 'quality') === 'vision' || !fastReserveConfigured(opts.env)) return { ok: false, text: '' };
  const res = await callKeyedAiChain({
    ...opts,
    purpose: opts.purpose === 'code' ? 'code' : 'quality',
    onlyProviders: FAST_RESERVE_IDS,
    excludeProviders: undefined,
    includeProtocols: ['openai'],
    priority: 'user',
    timeoutMs: Math.max(Number(opts.timeoutMs) || 0, 15_000),
    fastReserve: false,
  });
  if (res.ok) console.log('[ai-chain] call: answered by the fast reserve chain');
  return res;
}

async function streamOnceWithReserve(opts: StreamChainOpts): Promise<ChainStreamResult> {
  const res = await streamKeyedAiChainOnce(opts);
  if (res.ok || res.text || !opts.fastReserve || opts.signal?.aborted) return res;
  return streamFastReserveChain(opts);
}

export async function streamKeyedAiChain(opts: StreamChainOpts): Promise<ChainStreamResult> {
  const rounds = Math.max(0, Math.min(Number(opts.autoContinueRounds) || 0, 8));
  if (!rounds) return streamOnceWithReserve(opts);
  const started = Date.now();
  const budget = opts.overallBudgetMs ?? 240_000;
  let full = '';
  let first: ChainStreamResult | null = null;
  let last: ChainStreamResult = { ok: false, text: '' };
  let messages = opts.messages;
  for (let round = 0; round <= rounds; round++) {
    let pending = '';
    let flushed = round === 0;
    const emit = (d: string) => {
      if (flushed) {
        full += d;
        opts.onDelta(d);
        return;
      }
      pending += d;
      if (pending.length >= 320) {
        flushed = true;
        const clean = stripContinuationOverlap(full, pending);
        full += clean;
        if (clean) opts.onDelta(clean);
      }
    };
    const res = await streamOnceWithReserve({ ...opts, messages, onDelta: emit, autoContinueRounds: 0 });
    if (!flushed && pending) {
      const clean = stripContinuationOverlap(full, pending);
      full += clean;
      if (clean) opts.onDelta(clean);
    }
    if (!first) first = res;
    last = res;
    if (!res.ok && !res.text) break;
    const words = countAnswerWords(full);
    const belowFloor = (opts.minWords || 0) > 0 && words < (opts.minWords || 0);
    const needMore = isLengthFinish(res.finishReason) || !!res.cutOff || belowFloor;
    if (!needMore || opts.signal?.aborted) break;
    if (Date.now() - started > budget - 15_000) break;
    const cont = belowFloor && !isLengthFinish(res.finishReason) && !res.cutOff
      ? expandShortPrompt(words, opts.minWords || 0)
      : CONTINUE_PROMPT;
    const skipIds = [...(opts.excludeProviders || [])];
    if ((res.stalled || res.cutOff) && res.providerId && !skipIds.includes(res.providerId)) skipIds.push(res.providerId);
    messages = [...opts.messages, { role: 'assistant', content: full }, { role: 'user', content: cont }];
    // Next continue round should not immediately re-pick a provider that just stalled mid-answer.
    if (skipIds.length) opts = { ...opts, excludeProviders: skipIds };
    last.rounds = round + 1;
  }
  return { ...(first || last), ok: full.trim().length > 0, text: full, finishReason: last.finishReason, rounds: last.rounds || 0 };
}

export async function callKeyedAiChain(opts: {
  messages: any[];
  systemInstruction?: string;
  maxTokens?: number;
  temperature?: number;
  json?: boolean;
  purpose?: 'fast' | 'quality' | 'code' | 'vision';
  onlyProviders?: ChainProviderId[];
  excludeProviders?: ChainProviderId[];
  includeProtocols?: Array<'gemini' | 'openai' | 'anthropic'>;
  priority?: 'user' | 'low';
  timeoutMs?: number;
  env?: Record<string, string | undefined>;
  tracker?: KeyCooldownTracker;
  /** BUI-23: when every existing candidate fails, try the separate fast reserve chain last. */
  fastReserve?: boolean;
}): Promise<{ ok: boolean; text: string; providerId?: ChainProviderId; model?: string }> {
  const out = await callKeyedAiChainExisting(opts);
  if (out.ok || !opts.fastReserve) return out;
  const reserve = await callFastReserveChain(opts);
  return reserve.ok ? reserve : out;
}

async function callKeyedAiChainExisting(opts: Parameters<typeof callKeyedAiChain>[0]): Promise<{ ok: boolean; text: string; providerId?: ChainProviderId; model?: string }> {
  const purpose = opts.purpose || 'quality';
  if (purpose === 'vision') opts = { ...opts, messages: await orientMessagesForVision(opts.messages) };
  const candidates = buildProviderChainCandidates({
    purpose,
    includeProtocols: opts.includeProtocols || ['gemini', 'openai', 'anthropic'],
    onlyProviders: opts.onlyProviders,
    excludeProviders: opts.excludeProviders,
    priority: opts.priority,
    env: opts.env,
    tracker: opts.tracker,
  });

  const tracker = opts.tracker || chainCooldowns;
  const maxTok = Math.min(Math.max(Number(opts.maxTokens) || 2048, 128), 8192);
  // Hard timeout only. Callers (Turbo/Ultra) may pass a shorter budget; 12s+ is the default, not a floor.
  const timeoutMs = Math.max(800, opts.timeoutMs ?? HARD_TTFT_MS);

  for (const candidate of candidates) {
    const { spec, slot } = candidate;
    const modelsToTry = getModelsForCandidate(candidate, purpose);
    let lastStatus = 0;
    let lastRetryAfter: string | null | undefined;

    for (const modelName of modelsToTry) {
      if (!healthAvailable(spec.id, modelName, slot.slotId)) continue;
      const callStart = Date.now();
      const failHere = (st: number, body = '', fb = '') => {
        const scope = st === 401 || st === 402 || st === 403 ? 'key' : 'model';
        if (st !== 413) healthFail(spec.id, modelName, slot.slotId, st, reasonFor(st, body, fb), scope);
      };
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        if (spec.protocol === 'anthropic') {
          const norm = normalizeMessagesForAnthropic(opts.messages, opts.systemInstruction);
          const res = await fetch(spec.chatUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': slot.apiKey,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
              model: modelName,
              max_tokens: maxTok,
              temperature: opts.temperature ?? 0.5,
              ...(norm.system ? { system: norm.system } : {}),
              messages: norm.messages,
            }),
            signal: ctl.signal,
          });
          if (!res.ok) {
            lastStatus = res.status;
            lastRetryAfter = res.headers.get('retry-after');
            failHere(res.status);
            if (res.status === 401 || res.status === 403 || res.status === 402) break;
            continue;
          }
          const j: any = await res.json();
          const text = String(j?.content?.[0]?.text || '').trim();
          if (text) { healthOk(spec.id, modelName, slot.slotId, Date.now() - callStart); return { ok: true, text, providerId: spec.id, model: modelName }; }
          failHere(500, '', 'Empty response');
          continue;
        }

        if (spec.protocol === 'gemini') {
          const norm = normalizeMessagesForGemini(opts.messages, opts.systemInstruction);
          const url = `${spec.chatUrl.replace(/\/$/, '')}/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': slot.apiKey,
              'User-Agent': CHAIN_USER_AGENT,
            },
            body: JSON.stringify({
              ...(norm.system ? { systemInstruction: { parts: [{ text: norm.system }] } } : {}),
              contents: norm.contents,
              generationConfig: {
                maxOutputTokens: maxTok,
                temperature: opts.temperature ?? 0.5,
              },
            }),
            signal: ctl.signal,
          });
          if (!res.ok) {
            lastStatus = res.status;
            lastRetryAfter = res.headers.get('retry-after');
            const errText = await res.text().catch(() => '');
            failHere(res.status, errText);
            if (looksLikeAuthFailure(res.status, errText)) break;
            continue;
          }
          const j: any = await res.json();
          const text = extractGeminiText(j);
          if (text) { healthOk(spec.id, modelName, slot.slotId, Date.now() - callStart); return { ok: true, text, providerId: spec.id, model: modelName }; }
          failHere(500, '', 'Empty response');
          continue;
        }

        const oaiMsgs = normalizeMessagesForOpenAI(opts.messages, opts.systemInstruction);
        const body: any = {
          model: modelName,
          messages: oaiMsgs,
          max_tokens: maxTok,
          temperature: opts.temperature ?? 0.5,
        };
        applyReasoningSettings(spec.id, modelName, body, maxTok);
        if (opts.json && spec.supportsJsonMode) {
          body.response_format = { type: 'json_object' };
        }

        const res = await fetch(spec.chatUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': CHAIN_USER_AGENT,
            Authorization: `Bearer ${slot.apiKey}`,
            ...(spec.extraHeaders || {}),
          },
          body: JSON.stringify(body),
          signal: ctl.signal,
        });
        if (!res.ok) {
          lastStatus = res.status;
          lastRetryAfter = res.headers.get('retry-after');
          const errText = await res.text().catch(() => '');
            failHere(res.status, errText);
          if (looksLikeAuthFailure(res.status, errText)) break;
          continue;
        }
        const j: any = await res.json();
        const text = extractOpenAIText(j);
        if (text) { healthOk(spec.id, modelName, slot.slotId, Date.now() - callStart); return { ok: true, text, providerId: spec.id, model: modelName }; }
          failHere(500, '', 'Empty response');
      } catch {
        lastStatus = 0;
        failHere(0, '', ctl.signal.aborted ? `Hard timeout (${Math.round(timeoutMs / 1000)}s)` : 'Connection error');
        break;
      } finally {
        clearTimeout(timer);
      }
    }
    if (lastStatus === 401 || lastStatus === 402 || lastStatus === 403) {
      tracker.coolForHttpStatus(slot.slotId, lastStatus, lastRetryAfter);
    }
  }

  return { ok: false, text: '' };
}

export async function transcribeWithGroqWhisper(opts: {
  audioB64: string;
  mime?: string;
  lang?: string;
  timeoutMs?: number;
  env?: Record<string, string | undefined>;
  tracker?: KeyCooldownTracker;
}): Promise<{ ok: boolean; text: string; provider?: string }> {
  const tracker = opts.tracker || chainCooldowns;
  const slots = getHotProviderSlots('groq', opts.env, tracker);
  if (!slots.length) return { ok: false, text: '' };

  const mime = String(opts.mime || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'mp4' : mime.includes('wav') ? 'wav' : 'webm';
  const buf = Buffer.from(opts.audioB64, 'base64');
  const timeoutMs = opts.timeoutMs ?? 12_000;

  for (const slot of slots) {
    const fd = new FormData();
    fd.append('file', new Blob([buf], { type: mime }), `speech.${ext}`);
    fd.append('model', 'whisper-large-v3-turbo');
    if (opts.lang) fd.append('language', opts.lang.slice(0, 2));
    fd.append('response_format', 'json');

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${slot.apiKey}` },
        body: fd,
        signal: ctl.signal,
      });
      if (!r.ok) {
        tracker.coolForHttpStatus(slot.slotId, r.status, r.headers.get('retry-after'));
        continue;
      }
      const j: any = await r.json();
      const text = String(j?.text || '').trim();
      if (text) return { ok: true, text, provider: 'groq-whisper-large-v3-turbo' };
    } catch {
      tracker.coolForHttpStatus(slot.slotId, 500);
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, text: '' };
}


/* ---- Lightweight in-memory provider health (admin dashboard, BUI-31). No storage writes. ---- */
export interface ProviderHealthStat {
  ok: number;
  fail: number;
  lastStatus: number;
  lastOkAt: number;
  lastFailAt: number;
  lastTtftMs: number;
  avgTtftMs: number;
  lastTotalMs: number;
  lastModel: string;
}
const providerHealth = new Map<string, ProviderHealthStat>();
export function getProviderHealthStats(): Record<string, ProviderHealthStat> {
  return Object.fromEntries(providerHealth.entries());
}

async function orientMessagesForVision(messages: any[]): Promise<any[]> {
  if (!Array.isArray(messages)) return messages;
  return Promise.all(messages.map(async (m) => {
    if (!Array.isArray(m?.content)) return m;
    const content = await Promise.all(m.content.map(async (part: any) => {
      const url = part?.image_url?.url || (part?.type === 'image_url' ? part?.url : '');
      if (url && /^data:image\//.test(String(url))) {
        const o = await orientVisionDataUrl(String(url));
        if (part.image_url) return { ...part, image_url: { ...part.image_url, url: o.url } };
        return { ...part, url: o.url };
      }
      if (part?.inlineData?.data) {
        const mime = String(part.inlineData.mimeType || 'image/jpeg');
        const o = await orientVisionDataUrl(`data:${mime};base64,${part.inlineData.data}`);
        const mt = o.url.match(/^data:(image\/[\w+.-]+);base64,(.+)$/);
        if (mt) return { ...part, inlineData: { mimeType: mt[1], data: mt[2] } };
      }
      return part;
    }));
    return { ...m, content };
  }));
}

export async function streamKeyedProviderOnce(opts: Parameters<typeof streamKeyedProviderOnceRaw>[0]): ReturnType<typeof streamKeyedProviderOnceRaw> {
  const started = Date.now();
  let firstAt = 0;
  const inner = opts.onDelta;
  const res = await streamKeyedProviderOnceRaw({
    ...opts,
    messages: await orientMessagesForVision(opts.messages),
    onDelta: (d) => {
      if (!firstAt) firstAt = Date.now();
      inner(d);
    },
  });
  try {
    const id = String(opts.candidate?.spec?.id || res.providerId || 'unknown');
    const st = providerHealth.get(id) || { ok: 0, fail: 0, lastStatus: 0, lastOkAt: 0, lastFailAt: 0, lastTtftMs: 0, avgTtftMs: 0, lastTotalMs: 0, lastModel: '' };
    const now = Date.now();
    st.lastTotalMs = now - started;
    st.lastModel = String(res.model || opts.modelOverride || opts.candidate?.model || '');
    if (res.ok) {
      st.ok += 1;
      st.lastOkAt = now;
      st.lastStatus = 200;
      const ttft = (firstAt || now) - started;
      st.lastTtftMs = ttft;
      st.avgTtftMs = st.avgTtftMs ? Math.round(st.avgTtftMs * 0.8 + ttft * 0.2) : ttft;
    } else {
      st.fail += 1;
      st.lastFailAt = now;
      st.lastStatus = Number(res.status) || 0;
    }
    providerHealth.set(id, st);
  } catch {
    /* stats are best-effort */
  }
  // BUI-28: opt-in per-attempt latency trace (server log only; LZ_CHAIN_TRACE=1).
  if (process.env.LZ_CHAIN_TRACE === '1') {
    try {
      const now = Date.now();
      console.log(`[ai-trace] ${String(opts.candidate?.spec?.id || res.providerId || '?')}/${String(res.model || opts.modelOverride || opts.candidate?.model || '')} slot=${String(opts.candidate?.slot?.index ?? '')} ok=${res.ok ? 1 : 0} status=${Number(res.status) || 0} ttft=${firstAt ? firstAt - started : -1} total=${now - started}${opts.signal?.aborted ? ' aborted' : ''}`);
    } catch {}
  }
  // BUI-11 shared cooldown registry (6-min cooldown on detected errors; never on slowness alone).
  try {
    const prov = String(opts.candidate?.spec?.id || res.providerId || 'unknown');
    const mdl = String(res.model || opts.modelOverride || opts.candidate?.model || '');
    const slotId = String(opts.candidate?.slot?.slotId || res.slotId || '');
    // A stall mid-stream is slowness, not an error: never cool for it (it starved chat during Sites builds).
    if (res.ok && !res.stalled) healthOk(prov, mdl, slotId, (firstAt || Date.now()) - started);
    else if (!res.ok && !opts.signal?.aborted && res.reason !== 'Cancelled') {
      const st = Number(res.status) || 0;
      const scope = st === 401 || st === 402 || st === 403 ? 'key' : 'model';
      if (opts.isolateHealth && scope !== 'key') return res;
      if (st !== 413) healthFail(prov, mdl, slotId, st, res.reason || reasonFor(st), scope);
      if (res.errorBody) {
        res.errorBody.then((t) => { if (t && st !== 413) healthDetail(prov, scope === 'key' ? '*' : mdl, slotId, reasonFor(st, t)); }).catch(() => {});
      }
    }
  } catch {}
  return res;
}

/**
 * BUI-46: greeting / small-talk lane. Tiny prompt, tiny output, all fast lane models raced almost at once
 * (Groq qwen first, NVIDIA ultra and Cohere beside it after 250ms). No continuation rounds, no rate watchdog.
 */
export async function streamTrivialChat(opts: { messages: any[]; onDelta: (d: string) => void; signal?: AbortSignal; firstTokenTimeoutMs?: number; env?: Record<string, string | undefined> }): Promise<ChainStreamResult> {
  const env = opts.env || process.env;
  const order: ChainProviderId[] = (['fastlane2', 'fastlane', 'cohere'] as ChainProviderId[]).filter((id) => collectProviderKeys(id, env).length > 0);
  if (!order.length || opts.signal?.aborted) return { ok: false, text: '' };
  return streamKeyedAiChainOnce({
    messages: opts.messages,
    maxTokens: 160,
    temperature: 0.5,
    purpose: 'fast',
    onlyProviders: order,
    excludeProviders: undefined,
    includeProtocols: ['openai'],
    providerOrder: order,
    modelOverrides: { fastlane2: ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b'], fastlane: [LANE_ULTRA], cohere: ['command-a-03-2025'] },
    longForm: false,
    priority: 'user',
    firstTokenTimeoutMs: opts.firstTokenTimeoutMs ?? 1500,
    totalTimeoutMs: 4000,
    hedgeAfterMs: 250,
    idleTimeoutMs: 1500,
    minCharsPerSec: 0,
    signal: opts.signal,
    onDelta: opts.onDelta,
    chainName: 'chat-trivial',
    fastReserve: false,
  } as any);
}
