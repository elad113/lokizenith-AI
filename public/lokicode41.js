(() => {
  const portable = [
    'Eureka World targets OpenSimulator. Prefer portable LSL. Do not assume Second Life experience APIs, linkset data, specific script memory limits, or enabled OSSL extensions. For explicitly requested OSSL, isolate in .ossl and state which functions need region approval. Never guess grid settings.',
    'Use default { state_entry() { } } and typed event parameters. Declare globals and functions before states. No ternary, break, continue, switch, void, bool, arrays, or short-circuit assumptions. Use casts and llList2* accessors. Check indices before access. Keep lists bounded.',
    'Capture llDetectedKey(i) and llDetectedLinkNumber(i) inside the detection event only, iterating all detected touches. Use link-local coordinates for child prim transforms. Cache the closed transform rather than accumulating rotation error.',
    'For menus use key-filtered listeners, validate channel, avatar and button, and remove listeners on timeout, replacement and exit. Separate simultaneous users by key. A script has one timer; multiplex deadlines with llGetUnixTime, stop when idle, and avoid blocking sleeps.',
    'Correlate dataserver and http_response by request key, handle EOF, missing inventory and timeouts. Wait for run_time_permissions and check the granted mask and agent. Handle owner changes and re-rez. Include an in-world test plan for reset, two avatars, denied access and missing inventory where applicable.'
  ].join('\n');
  function guidance(text) {
    const rules = ['Preserve public interfaces. For a large task plan module boundaries and shared types before writing. Include runnable tests for edge cases when relevant. Report unrun checks honestly.'];
    if (/\b(?:lsl|ossl|opensim(?:ulator)?|eureka|second life|prim|ll[A-Z]\w*)\b|אאוריקה/i.test(text)) rules.push(portable);
    if (/python|\.py\b/i.test(text)) rules.push('Python: use context managers, explicit encodings, narrow exceptions, and unittest fixtures. Avoid blocking calls in async functions.');
    if (/javascript|typescript|react|\.[jt]sx?\b/i.test(text)) rules.push('JS/TS: distinguish browser and Node APIs, validate external data, handle rejected promises and cancel stale requests. Use strict types and clean up subscriptions.');
    if (/c\+\+|rust|\.cpp\b|\.rs\b/i.test(text)) rules.push('Specify compiler edition, ownership, lifetime and bounds. Prefer RAII or safe Rust. Test empty buffers and overflow.');
    if (/\b(java|go|csharp)\b|c#/i.test(text)) rules.push('Match package, file and entry point conventions. Close resources on failure, propagate cancellation and bound concurrency.');
    return rules.join('\n');
  }
  function joinDraft(prefix, suffix) {
    // A continuation repeats the last line as an alignment anchor.
    const anchor = prefix.trimEnd().split('\n').slice(-3).join('\n');
    const pos = suffix.indexOf(anchor);
    if (!anchor.trim() || pos < 0 || pos > 100) return null;
    const rest = suffix.slice(pos + anchor.length);
    return rest.trim() ? prefix.trimEnd() + rest : null;
  }
  window.LokiCode41 = { guidance, joinDraft };
})();
