/**
 * The Gemini chain (BUI-11): Neon -> Hydrogen -> Argon -> Flash 3.8, then the Lokizen 4.0 Stark chain.
 * Ids verified against the Gemini models.list API on 2026-11-26 (all four exist; generateContent supported).
 * Override with LZ_GEMINI_CHAIN="id1,id2,..." if Google renames a model.
 * Internal only: these names are never shown to end users (UI uses neutral Lokizen names).
 */
export interface GeminiChainModel {
  key: 'neon' | 'hydrogen' | 'argon' | 'flash38';
  id: string;
  label: string; // admin-only label
  publicName: string; // neutral end-user name
}

const DEFAULT_CHAIN: GeminiChainModel[] = [
  { key: 'neon', id: 'gemini-4-neon', label: 'Gemini Neon', publicName: 'Lokizen Prime' },
  { key: 'hydrogen', id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen', publicName: 'Lokizen Core' },
  { key: 'argon', id: 'gemini-4-argon', label: 'Gemini Argon', publicName: 'Lokizen Nova' },
  { key: 'flash38', id: 'gemini-3.8-flash', label: 'Gemini Flash 3.8', publicName: 'Lokizen Swift' },
];

function fromEnv(): GeminiChainModel[] {
  const raw = String(process.env.LZ_GEMINI_CHAIN || '').trim();
  if (!raw) return DEFAULT_CHAIN;
  const ids = raw.split(/[\s,]+/).filter(Boolean).slice(0, 4);
  return DEFAULT_CHAIN.map((m, i) => ({ ...m, id: ids[i] || m.id }));
}

export const GEMINI_CHAIN: GeminiChainModel[] = fromEnv();
export const GEMINI_CHAIN_IDS: string[] = GEMINI_CHAIN.map((m) => m.id);

/** The chain starting at a given model (picked by the user), followed by the rest in order. */
export function geminiChainFrom(key?: string): string[] {
  const i = GEMINI_CHAIN.findIndex((m) => m.key === key);
  if (i <= 0) return GEMINI_CHAIN_IDS.slice();
  return [...GEMINI_CHAIN_IDS.slice(i), ...GEMINI_CHAIN_IDS.slice(0, i)];
}

export function geminiLabel(id: string): string {
  return GEMINI_CHAIN.find((m) => m.id === id)?.label || id;
}
