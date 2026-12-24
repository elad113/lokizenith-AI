/**
 * Working action protocol.
 * The AI reports its current action inline with [[ACTION: short name]]
 * markers; the server strips them from the visible stream and forwards
 * them as SSE {action} events. A 100ms heartbeat re-sends the current
 * action so the client's Working line always shows what the AI last
 * reported doing. The client queues names with a 400ms minimum display.
 */
export const ACTION_SYSTEM =
  'WORKING ACTION REPORTS (invisible to the user): While you work, report the name of the action you are doing right now by emitting a marker exactly like [[ACTION: Reading the task]] — first thing in your reply, again whenever what you are doing changes, and frequently as you go (every few seconds / every short paragraph or code section: e.g. [[ACTION: Planning]], [[ACTION: Writing app.js]], [[ACTION: Checking the code]], [[ACTION: Writing the answer]]). Keep each action name short (2-6 words, same language as the user). Markers are removed before display; never mention them, never put them inside code fences or JSON.';

export interface ActionStream {
  /** Feed a raw model delta; returns the visible text (markers removed). */
  push(delta: string): string;
  /** Flush any held partial marker text at stream end. */
  flush(): string;
  /** Last action the AI reported (or the initial one). */
  current(): string;
  /** Report an action directly (server-side phase). */
  report(name: string): void;
  stop(): void;
}

export function createActionStream(opts: {
  enabled: boolean;
  initial: string;
  send: (event: Record<string, unknown>) => void;
}): ActionStream {
  let current = opts.initial || 'Working';
  let hold = '';
  let stopped = false;
  const t0 = Date.now();
  const emit = (heartbeat: boolean) => {
    if (!opts.enabled || stopped) return;
    opts.send({ action: current, heartbeat, elapsedMs: Date.now() - t0 });
  };
  if (opts.enabled) emit(false);
  const timer = opts.enabled ? setInterval(() => emit(true), 100) : null;
  if (timer && typeof (timer as any).unref === 'function') (timer as any).unref();
  return {
    push(delta: string) {
      let text = hold + String(delta || '');
      hold = '';
      text = text.replace(/\[\[ACTION:\s*([^\]]{1,80})\]\]/gi, (_m, a) => {
        const name = String(a).replace(/\s+/g, ' ').trim().slice(0, 80);
        if (name && name !== current) { current = name; emit(false); }
        return '';
      });
      const partial =
        text.match(/\[\[A(?:C(?:T(?:I(?:O(?:N(?::[^\]]*)?)?)?)?)?)?$/i) || text.match(/\[$/);
      if (partial) { hold = partial[0]; text = text.slice(0, -hold.length); }
      return text;
    },
    flush() {
      const t = hold; hold = '';
      return /\[\[ACTION:/i.test(t) ? '' : t;
    },
    current: () => current,
    report(name: string) {
      const n = String(name || '').trim().slice(0, 80);
      if (n && n !== current) { current = n; emit(false); }
    },
    stop() { stopped = true; if (timer) clearInterval(timer); },
  };
}

export function stripActionMarkers(text: string): string {
  return String(text || '').replace(/\[\[ACTION:[^\]]*\]\]/gi, '');
}
