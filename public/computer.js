/* computer.js — BUI-19. The AI's sandboxed computer: live terminal, files with downloads, stop button.
   Registers the 'computer' chat tool + the 'computer' message card. Talks to /api/sandbox/*. */
(function(){
  'use strict';
  const A = () => window.App;
  const H = (s) => /[\u0590-\u05FF]/.test(s || '');
  const RX = /^\s*\/(computer|terminal|sandbox)\b|\b(run|execute)\s+(this|the|my|a|that)?\s*(command|code|script|program|python|js|javascript|node|bash|shell)\b|\b(in|on|using|with)\s+(the|a|your)\s+(terminal|computer|sandbox|shell)\b|\bdownload\b.{3,120}\b(and|then)\b.{2,80}\b(zip|unzip|convert|extract|count|analy[sz]e|resize|compress|give|send)\b|\b(make|create|generate|build)\s+(me\s+)?(a|an|the)?\s*(zip|csv|xlsx|json|txt|sqlite|tar)\s*(file|archive)?\b|(הרץ|תריץ|להריץ)\s+(את\s+)?(הקוד|הפקודה|סקריפט|פקודה|קוד)|בטרמינל|במחשב שלך|(תוריד|הורד)\s.{3,120}\s(ו)?(תכווץ|תמיר|תחלץ|תשלח|תספור)|(צור|תיצור|תכין)\s+(לי\s+)?קובץ\s+(zip|csv|json|זיפ)/i;
  const fmtB = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  const T = (he, en, h) => h ? he : en;
  const ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m6 9 3 3-3 3M12 15h6"/></svg>';

  async function run(text, ctx, msgs){
    const task = String(text || '').replace(/^\s*\/(computer|terminal|sandbox)\s*/i, '').trim();
    const h = H(task);
    const conv = ctx && ctx.conv;
    const history = (msgs || []).slice(-5, -1).map(m => `${m.role}: ${String(typeof m.content === 'string' ? m.content : '').slice(0, 500)}`).join('\n');
    ctx && ctx.work && ctx.work.log(T('מפעיל את המחשב', 'Starting the computer', h));
    const r = await fetch('/api/sandbox/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctx && ctx.signal,
      body: JSON.stringify({ task, sid: conv && conv.sandboxSid || '', history }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { content: '⚠️ ' + (j.error || T('המחשב לא זמין כרגע.', 'The computer is not available right now.', h)) };
    if (conv) conv.sandboxSid = j.sid;
    return { content: '', cards: [{ type: 'computer', data: { jobId: j.jobId, sid: j.sid, task, he: h } }] };
  }

  function card(data, m){
    const h = !!data.he;
    const root = document.createElement('div'); root.className = 'lzc'; root.dir = 'ltr';
    root.innerHTML = `<div class="lzc-head"><span class="lzc-ic">${ICON}</span><span class="lzc-title">${T('מחשב', 'Computer', h)}</span><span class="lzc-st"><i></i><b></b></span><span class="lzc-time"></span><button type="button" class="lzc-stop">■ ${T('עצור', 'Stop', h)}</button></div>
      <pre class="lzc-term" tabindex="0" aria-live="polite"></pre>
      <div class="lzc-files" hidden><div class="lzc-fh">${T('קבצים', 'Files', h)}</div><div class="lzc-fl"></div></div>
      <div class="lzc-ans" dir="auto"></div>`;
    const term = root.querySelector('.lzc-term'), st = root.querySelector('.lzc-st'), stB = st.querySelector('b'), tm = root.querySelector('.lzc-time');
    const stop = root.querySelector('.lzc-stop'), filesBox = root.querySelector('.lzc-files'), fl = root.querySelector('.lzc-fl'), ans = root.querySelector('.lzc-ans');
    let log = data.log || '';
    let t0 = data.started || Date.now();
    const status = (cls, txt) => { st.className = 'lzc-st ' + cls; stB.textContent = txt; };
    const line = (txt, cls) => {
      const s = document.createElement('span'); if (cls) s.className = cls; s.textContent = txt; term.appendChild(s);
      const stick = term.scrollHeight - term.scrollTop - term.clientHeight < 40; if (stick) term.scrollTop = term.scrollHeight;
    };
    const files = (list, picked) => {
      if (!list || !list.length) return;
      filesBox.hidden = false; fl.innerHTML = '';
      list.slice(0, 40).forEach(f => {
        const a = document.createElement('a'); a.className = 'lzc-f' + (picked && picked.includes(f.path) ? ' pick' : '');
        a.href = `/api/sandbox/${encodeURIComponent(data.sid)}/file?path=${encodeURIComponent(f.path)}`; a.download = f.path.split('/').pop();
        a.innerHTML = `<span class="lzc-fn"></span><span class="lzc-fs">${fmtB(f.size)}</span><span class="lzc-dl">⤓</span>`;
        a.querySelector('.lzc-fn').textContent = f.path; fl.appendChild(a);
      });
    };
    const renderEv = (e) => {
      switch (e.t) {
        case 'thinking': status('busy', T('חושב…', 'Thinking…', h)); break;
        case 'say': line('# ' + e.text + '\n', 'c-say'); break;
        case 'cmd': status('busy', T('מריץ', 'Running', h)); line('$ ' + e.cmd + '\n', 'c-cmd'); break;
        case 'out': line(e.text, 'c-out'); break;
        case 'exit': line(`[exit ${e.code == null ? '–' : e.code}${e.timedOut ? ' · ' + T('חרג מהזמן', 'timed out', h) : ''} · ${(e.ms / 1000).toFixed(1)}s]\n`, e.code === 0 ? 'c-ok' : 'c-bad'); break;
        case 'write': line(`✎ ${T('נכתב', 'wrote', h)} ${e.path} (${fmtB(e.bytes)})\n`, 'c-io'); break;
        case 'download': status('busy', T('מוריד', 'Downloading', h)); line(`⤓ ${e.url} → ${e.path || ''}\n`, 'c-io'); break;
        case 'downloaded': line(`✓ ${e.path} (${fmtB(e.bytes)})\n`, 'c-ok'); break;
        case 'files': files(e.files); break;
        case 'note': case 'limit': line('! ' + e.text + '\n', 'c-bad'); break;
        case 'error': line('✗ ' + e.text + '\n', 'c-bad'); break;
        case 'stopped': line('■ ' + T('נעצר', 'Stopped', h) + '\n', 'c-bad'); break;
      }
    };
    const finish = (fin) => {
      stop.hidden = true;
      status(fin.stopped ? 'stopped' : fin.error ? 'bad' : 'ok', fin.stopped ? T('נעצר', 'Stopped', h) : T('הסתיים', 'Done', h));
      tm.textContent = (fin.ms / 1000).toFixed(1) + 's' + (fin.limitMin ? ` · ${(fin.usedMs / 60000).toFixed(1)}/${fin.limitMin} ${T('דק׳ היום', 'min today', h)}` : '');
      files(fin.files, fin.picked);
      if (fin.answer) { try { A().renderMarkdown(ans, fin.answer); } catch (_e) { ans.textContent = fin.answer; } }
    };

    if (data.final) { term.textContent = log; finish(data.final); return root; }

    status('busy', T('מתחיל…', 'Starting…', h));
    const tick = setInterval(() => { if (!root.isConnected && done) return clearInterval(tick); tm.textContent = ((Date.now() - t0) / 1000).toFixed(0) + 's'; }, 1000);
    let done = false, stopped = false, err = false;
    stop.onclick = () => { stopped = true; stop.disabled = true; fetch(`/api/sandbox/jobs/${data.jobId}/stop`, { method: 'POST' }).catch(() => {}); };
    const es = new EventSource(`/api/sandbox/jobs/${data.jobId}/events`);
    es.onmessage = (msg) => {
      let e; try { e = JSON.parse(msg.data); } catch (_e) { return; }
      if (e.t === 'stopped') stopped = true;
      if (e.t === 'error') err = true;
      if (e.t !== 'done') {
        renderEv(e);
        if (e.t === 'out' || e.t === 'cmd' || e.t === 'say' || e.t === 'exit' || e.t === 'write' || e.t === 'downloaded' || e.t === 'error' || e.t === 'stopped') log = (log + (e.t === 'out' ? e.text : term.lastChild ? term.lastChild.textContent : '')).slice(-30000);
        return;
      }
      done = true; es.close(); clearInterval(tick);
      const fin = { answer: e.answer, files: e.files, picked: e.picked, ms: e.ms, usedMs: e.usedMs, limitMin: e.limitMin, stopped, error: err };
      finish(fin);
      data.final = fin; data.log = term.textContent.slice(-30000);
      if (m && fin.answer && !m.content) { /* keep the chat transcript meaningful for follow-ups */ m.computerAnswer = fin.answer; }
      try { A().persistMsg(m); } catch (_e) {}
    };
    es.onerror = () => { if (!done) { es.close(); clearInterval(tick); status('bad', T('החיבור נותק', 'Disconnected', h)); stop.hidden = true; } };
    return root;
  }

  function boot(){
    const app = A();
    if (!app || !app.registerTool) return setTimeout(boot, 50);
    app.registerCard('computer', card);
    app.registerTool({ id: 'computer', icon: '🖥', label: 'Computer', test: (tx, o) => !(o && o.hasImages) && RX.test(tx || ''), run });
  }
  boot();
  window.LZComputer = { card, run, RX };
})();
