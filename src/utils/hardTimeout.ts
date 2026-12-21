/** Hard cap a list of attempts and fail over at once when a slot stays silent. */

export type HardTimeoutPoolOpts = {
  /** Hard cap for one slot to produce a result (first token, or a non-streaming reply). */
  firstTokenTimeoutMs?: number;
  /** Wall-clock cap across every slot. */
  overallBudgetMs?: number;
};

export async function runPoolWithHardTimeout<S, T>(
  slots: S[],
  fn: (slot: S, signal: AbortSignal) => Promise<T | null | undefined | ''>,
  opts?: HardTimeoutPoolOpts,
): Promise<T | null> {
  const perSlot = Math.max(800, Number(opts?.firstTokenTimeoutMs) || 4000);
  const overall = Math.max(perSlot, Number(opts?.overallBudgetMs) || Math.max(perSlot * 2, 8000));
  const started = Date.now();
  for (const slot of slots) {
    const left = overall - (Date.now() - started);
    if (left < 400) break;
    const budget = Math.min(perSlot, left);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), budget);
    try {
      const result = await Promise.race([
        fn(slot, ctl.signal),
        new Promise<never>((_, rej) => {
          const fail = () => rej(Object.assign(new Error('hard_timeout'), { name: 'AbortError' }));
          if (ctl.signal.aborted) fail();
          else ctl.signal.addEventListener('abort', fail, { once: true });
        }),
      ]);
      if (result !== null && result !== undefined && result !== '') return result as T;
    } catch {
      /* timeout or error: fail over immediately */
    } finally {
      clearTimeout(timer);
      if (!ctl.signal.aborted) ctl.abort();
    }
  }
  return null;
}
