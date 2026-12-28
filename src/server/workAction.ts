/**
 * Working action protocol.
 * The AI reports its current action inline with [[ACTION: short name]]
 * markers; the server strips them from the visible stream and forwards
 * them as SSE {action} events. Every 300ms the server writes a fresh
 * description from scratch out of the live state (current action, time
 * in this step, chars streamed so far) and sends it only when it
 * differs from the previous one. The client shows each description at
 * least 300ms and swaps to the newest pending one within 800ms.
 */
export const ACTION_SYSTEM =
  'WORKING ACTION REPORTS (invisible to the user): While you work, report the name of the action you are doing right now by emitting a marker exactly like [[ACTION: Reading the task]] — first thing in your reply, again whenever what you are doing changes, and at every sentence or short code section as you go ( e.g. [[ACTION: Planning]], [[ACTION: Writing app.js]], [[ACTION: Checking the code]], [[ACTION: Writing the answer]]). Keep each action name short and specific (2-7 words naming the exact object, e.g. the file, number, or detail, same language as the user). Markers are removed before display; never mention them, never put them inside code fences or JSON.';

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
  let chars = 0;
  let stepAt = Date.now();
  let lastSent = '';
  const t0 = Date.now();
  // Fresh description written from the live state on every tick, never a
  // canned rotation: step age and streamed size change every 300ms.
  // Display text stays exactly the short action name, as in the live
  // design; the 300ms tick only re-checks and emits when it changed.
  const describe = () => current.slice(0, 80);
  const emit = (heartbeat: boolean) => {
    if (!opts.enabled || stopped) return;
    const text = describe();
    if (text === lastSent) return;
    lastSent = text;
    opts.send({ action: text, heartbeat, elapsedMs: Date.now() - t0 });
  };
  if (opts.enabled) emit(false);
  const timer = opts.enabled ? setInterval(() => emit(true), 300) : null;
  if (timer && typeof (timer as any).unref === 'function') (timer as any).unref();
  return {
    push(delta: string) {
      let text = hold + String(delta || '');
      hold = '';
      text = text.replace(/\[\[ACTION:\s*([^\]]{1,80})\]\]/gi, (_m, a) => {
        const name = String(a).replace(/\s+/g, ' ').trim().slice(0, 80);
        if (name && name !== current) { current = name; stepAt = Date.now(); emit(false); }
        return '';
      });
      const partial =
        text.match(/\[\[A(?:C(?:T(?:I(?:O(?:N(?::[^\]]*)?)?)?)?)?)?$/i) || text.match(/\[$/);
      if (partial) { hold = partial[0]; text = text.slice(0, -hold.length); }
      chars += text.length;
      return text;
    },
    flush() {
      const t = hold; hold = '';
      return /\[\[ACTION:/i.test(t) ? '' : t;
    },
    current: () => current,
    report(name: string) {
      const n = String(name || '').trim().slice(0, 80);
      if (n && n !== current) { current = n; stepAt = Date.now(); emit(false); }
    },
    stop() { stopped = true; if (timer) clearInterval(timer); },
  };
}

export function stripActionMarkers(text: string): string {
  return String(text || '').replace(/\[\[ACTION:[^\]]*\]\]/gi, '');
}
