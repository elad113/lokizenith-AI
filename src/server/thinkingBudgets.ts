/**
 * BUI-21 (2026-11-26): per-thinking-mode time budgets.
 * The upper bound is for complex or web questions; simple ones should return as soon as they are ready.
 * firstTokenTimeoutMs is a HARD timeout for a silent provider (not a "too slow" switch).
 * 12s (HARD_TTFT_MS) remains the default only when a caller does not pass a timeout.
 */
export interface ThinkingBudget {
  id: number;
  name: string;
  /** Target window (ms), inclusive. */
  minMs: number;
  maxMs: number;
  /** Hard first-token timeout per provider/model attempt. */
  ttftMs: number;
  /** Overall stream budget for this turn (including a self-check when one is used). */
  totalMs: number;
  /** Live web-search budget; 0 = skip implicit search. */
  searchMs: number;
  purpose: 'fast' | 'quality';
  /** inline = prompt the model to verify; quick = a short second pass if time remains; review = draft then refine when the question is not simple. */
  check: 'none' | 'inline' | 'quick' | 'review';
  /** Turbo only: start the next (different-provider) hedged attempt after this much silence. */
  hedgeAfterMs?: number;
  /** Turbo only: max provider attempts racing for the first token at once. */
  hedgeMaxParallel?: number;
  /**
   * Turbo only: soft wall-clock cap for a non-long answer, from request start.
   * Soft = a healthy stream gets a short grace to finish and a last-resort attempt
   * may still run if nothing was sent; it is not a hard mid-sentence cut at 5.0s,
   * and Long/Detailed Turbo answers keep their existing long-form caps.
   */
  softCapMs?: number;
}

export const THINKING_BUDGETS: ThinkingBudget[] = [
  // Turbo: first token is won by hedging across providers (250ms), not by killing a
  // silent attempt sooner, so ttftMs stays 1400. totalMs/maxMs now match the 5s soft
  // cap instead of cutting a healthy stream at 2.8s and paying a continuation restart.
  { id: 0, name: 'Turbo', minMs: 400, maxMs: 5000, ttftMs: 1400, totalMs: 5000, searchMs: 1500, purpose: 'fast', check: 'none', hedgeAfterMs: 250, hedgeMaxParallel: 3, softCapMs: 5000 },
  { id: 1, name: 'Medium', minMs: 1200, maxMs: 5500, ttftMs: 2000, totalMs: 5200, searchMs: 1800, purpose: 'fast', check: 'none' },
  { id: 2, name: 'High', minMs: 2500, maxMs: 7500, ttftMs: 2500, totalMs: 7000, searchMs: 2800, purpose: 'quality', check: 'inline' },
  { id: 3, name: 'Extra High', minMs: 3500, maxMs: 11000, ttftMs: 3200, totalMs: 10500, searchMs: 4000, purpose: 'quality', check: 'review' },
  { id: 4, name: 'Ultra', minMs: 1000, maxMs: 3500, ttftMs: 1500, totalMs: 3200, searchMs: 1500, purpose: 'quality', check: 'quick' },
];

export function thinkingBudget(level: unknown, mode?: string): ThinkingBudget {
  const m = String(mode || '').toLowerCase();
  if (m === 'ultra') return THINKING_BUDGETS[4];
  if (m === 'fast' || m === 'turbo') return THINKING_BUDGETS[0];
  const n = Number(level);
  if (n === 0 || n === 1 || n === 2 || n === 3 || n === 4) return THINKING_BUDGETS[n];
  return THINKING_BUDGETS[1];
}
