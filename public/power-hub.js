/* Lokizenith Power Hub — 17 power tools overlay. Black & white, Hebrew/English, RTL/LTR.
   API: /api/power/{state,crm,memory,kb,meeting,deck,file,research,browse,agent,integrations,translate}
   with x-lz-token from localStorage lz.authToken. Responses are read tolerantly
   ({ok,data|result|...}, text in text/answer/output/summary/report/content/markdown/html).
   Open: window.LZPower.open(tool?) — tool = number (1,3,4,5,6,8,12,18,21,23,25,33,34,35,41,49,50)
   or slug (agent, shared-memory, skill, video, meeting, kb, deck, crm, browse, memory,
   voice, research, analyze, files, integrations, offline, phone). Also ?power=<tool> auto-opens. */
(() => {
  'use strict';
  if (window.LZPower) return;

  const TOOLS = [
    { n: 1,  slug: 'agent',         ico: '🖥️', he: 'סוכן מחשב ענן',            en: 'Cloud Computer Agent',      dhe: 'תנו משימה — הסוכן מריץ אותה על מחשב בענן ומדווח צעדים.', den: 'Give a task — the agent runs it on a cloud computer and reports steps.' },
    { n: 3,  slug: 'shared-memory', ico: '🧠', he: 'זיכרון משותף',              en: 'Shared Memory',             ent: 1, dhe: 'מוח אחד משותף לכל הארגון ב־Enterprise.', den: 'One shared brain for the whole org in Enterprise.' },
    { n: 4,  slug: 'skill',         ico: '📌', he: 'סקיל חובה',                 en: 'Mandatory Skill',           ent: 1, dhe: 'כללים שחלים על כל תשובות ה־AI בארגון.', den: 'Rules that apply to every AI answer in the org.' },
    { n: 5,  slug: 'video',         ico: '🎥', he: 'וידאו קבוצתי + תמלול',      en: 'Group Video + Transcript',  dhe: 'מצלמה, מיקרופון, שיתוף מסך ותמלול חי של השיחה.', den: 'Camera, mic, screen share and a live transcript.' },
    { n: 6,  slug: 'meeting',       ico: '📝', he: 'סיכום פגישות + משימות',     en: 'Meeting Summary + Tasks',   dhe: 'הדביקו תמלול או הערות — קבלו סיכום ורשימת משימות.', den: 'Paste a transcript or notes — get a summary and task list.' },
    { n: 8,  slug: 'kb',            ico: '📚', he: 'מאגר ידע + מקורות',         en: 'Knowledge Base + Sources',  dhe: 'שאלו את המאגר, הוסיפו מקורות וקישורים.', den: 'Ask the base, add sources and links.' },
    { n: 12, slug: 'deck',          ico: '📊', he: 'מצגות',                     en: 'Presentations',             dhe: 'נושא אחד — מצגת HTML מוכנה להורדה.', den: 'One topic — a ready HTML deck to download.' },
    { n: 18, slug: 'crm',           ico: '👥', he: 'CRM',                       en: 'CRM',                       dhe: 'לקוחות, שלבי מכירה ומעקב במקום אחד.', den: 'Contacts, pipeline stages and follow-up in one place.' },
    { n: 21, slug: 'browse',        ico: '🌐', he: 'סוכן גולש',                 en: 'Browsing Agent',            dhe: 'הסוכן פותח אתר, קורא ומחזיר תשובה עם מקורות.', den: 'The agent opens a site, reads it and answers with sources.' },
    { n: 23, slug: 'memory',        ico: '💾', he: 'זיכרון מתעדכן',             en: 'Updating Memory',           dhe: 'עובדות שה־AI זוכר עליכם ומעדכן לאורך זמן.', den: 'Facts the AI remembers about you and keeps updating.' },
    { n: 25, slug: 'voice',         ico: '🎙️', he: 'שיחה קולית + תרגום',        en: 'Voice + Translation',       dhe: 'דברו בשפה אחת, שמעו תרגום בשפה אחרת.', den: 'Speak one language, hear the translation in another.' },
    { n: 33, slug: 'research',      ico: '🔎', he: 'מחקר עמוק',                 en: 'Deep Research',             dhe: 'שאלה אחת — דוח מחקר עם מקורות להורדה.', den: 'One question — a sourced research report to download.' },
    { n: 34, slug: 'analyze',       ico: '🖼️', he: 'ניתוח תמונות / קבצים',      en: 'Image / File Analysis',     dhe: 'העלו תמונה או קובץ ושאלו עליו שאלה.', den: 'Upload an image or file and ask about it.' },
    { n: 35, slug: 'files',         ico: '🗂️', he: 'יצירת קבצים',               en: 'File Creation',             dhe: 'תארו קובץ — קבלו אותו מוכן להורדה.', den: 'Describe a file — get it ready to download.' },
    { n: 41, slug: 'integrations',  ico: '🔌', he: 'חיבור אפליקציות',           en: 'App Integrations',          dhe: 'חברו את הכלים שלכם ל־Lokizenith.', den: 'Connect your tools to Lokizenith.' },
    { n: 49, slug: 'offline',       ico: '📴', he: 'אופליין',                   en: 'Offline',                   dhe: 'מצב חיבור, מטמון ותור פעולות שמסתנכרן כשחוזר הרשת.', den: 'Connection state, cache and an action queue that syncs back online.' },
    { n: 50, slug: 'phone',         ico: '📱', he: 'אפליקציית טלפון + שיתוף מסך', en: 'Phone App + Screen Share', dhe: 'התקינו כאפליקציה, שתפו מסך ובדקו מצלמה ומיקרופון.', den: 'Install as an app, share your screen, test camera and mic.' },
  ];
  const byKey = {};
  TOOLS.forEach(t => { byKey[t.n] = t; byKey[t.slug] = t; });

  let lang = (() => {
    try {
      const saved = localStorage.getItem('lz.power.lang');
      if (saved === 'he' || saved === 'en') return saved;
    } catch (_) {}
    return (document.documentElement.lang || '').toLowerCase().startsWith('he') ? 'he' : 'en';
  })();
  const t = (he, en) => (lang === 'he' ? he : en);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tok = () => { try { return localStorage.getItem('lz.authToken') || ''; } catch (_) { return ''; } };
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };

  let root = null, fab = null, view = 'home', current = null, state = null, stateErr = '';
  let deferredInstall = null;
  const cleanups = [];
  const onCleanup = fn => cleanups.push(fn);
  function runCleanups() { while (cleanups.length) { try { cleanups.pop()(); } catch (_) {} } }

  /* ---------- offline queue ---------- */
  const QKEY = 'lz.power.queue';
  const queue = () => lsGet(QKEY, []);
  function queuePush(path, body, label) {
    const q = queue();
    q.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), path, body, label: label || path, at: Date.now() });
    lsSet(QKEY, q.slice(-100));
    updateFab();
  }
  async function syncQueue() {
    let q = queue(); if (!q.length) return { done: 0, left: 0 };
    const left = []; let done = 0;
    for (const item of q) {
      try { await apiRaw(item.path, item.body); done++; }
      catch (e) { if (e && e.status && e.status < 500) { done++; } else left.push(item); }
    }
    lsSet(QKEY, left); updateFab();
    return { done, left: left.length };
  }

  /* ---------- API ---------- */
  async function apiRaw(path, body, method) {
    const headers = { 'Content-Type': 'application/json' };
    if (tok()) headers['x-lz-token'] = tok();
    const r = await fetch(path, {
      method: method || (body ? 'POST' : 'GET'),
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(j.error || j.message || ('HTTP ' + r.status));
      e.status = r.status; e.body = j;
      throw e;
    }
    return j;
  }
  /* Mutating call: queues itself when offline / network fails. */
  async function api(path, body, label) {
    try { return await apiRaw(path, body); }
    catch (e) {
      if (body && (!e.status || e.status >= 500) && !navigator.onLine) {
        queuePush(path, body, label);
        const err = new Error(t('אין חיבור — הפעולה נשמרה בתור ותסתנכרן כשהרשת תחזור.', 'Offline — the action was queued and will sync when you are back online.'));
        err.queued = true;
        throw err;
      }
      throw e;
    }
  }
  const unwrap = j => (j && typeof j === 'object' && (j.data != null ? j.data : (j.result != null ? j.result : j))) || {};
  function pickText(j) {
    const d = unwrap(j);
    for (const o of [d, j]) {
      if (!o || typeof o !== 'object') continue;
      for (const k of ['text', 'answer', 'output', 'summary', 'report', 'content', 'markdown', 'result', 'message', 'translation', 'translated']) {
        if (typeof o[k] === 'string' && o[k].trim()) return o[k];
      }
    }
    return '';
  }
  function pickList(j, keys) {
    const d = unwrap(j);
    if (Array.isArray(d)) return d;
    for (const o of [d, j]) {
      if (!o || typeof o !== 'object') continue;
      for (const k of keys) if (Array.isArray(o[k])) return o[k];
    }
    return [];
  }
  function pickSources(j) {
    const d = unwrap(j);
    const raw = pickList(j, ['sources', 'links', 'citations', 'references', 'results']);
    return raw.map(s => typeof s === 'string'
      ? { title: s, url: /^https?:\/\//.test(s) ? s : '' }
      : { title: s.title || s.name || s.url || s.link || '', url: s.url || s.link || s.href || '' })
      .filter(s => s.title || s.url);
  }
  const sourcesHtml = j => {
    const s = pickSources(j);
    if (!s.length) return '';
    return '<div class="lzp-note"><b>' + t('מקורות', 'Sources') + ':</b><br>' +
      s.map(x => x.url ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">' + esc(x.title || x.url) + '</a>' : esc(x.title)).join('<br>') + '</div>';
  };

  /* ---------- small helpers ---------- */
  function toast(msg) {
    if (!root) return;
    const el = root.querySelector('.lzp-toast');
    if (!el) return;
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('show'), 3200);
  }
  async function copyText(txt) {
    try { await navigator.clipboard.writeText(txt); toast(t('הועתק', 'Copied')); }
    catch (_) { toast(t('ההעתקה נכשלה', 'Copy failed')); }
  }
  function download(name, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  const busy = (btn, on, label) => {
    if (!btn) return;
    if (on) { btn.dataset.old = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="lzp-spin"></span> ' + esc(label || t('עובד…', 'Working…')); }
    else { btn.disabled = false; if (btn.dataset.old) btn.innerHTML = btn.dataset.old; }
  };
  const errHtml = e => '<div class="lzp-err">' + esc(e && e.message ? e.message : String(e)) +
    (e && e.status === 401 ? '<br>' + t('נראה שצריך להתחבר לחשבון כדי להשתמש בכלי הזה.', 'You probably need to sign in to use this tool.') : '') + '</div>';
  const field = (label, inner) => '<div class="lzp-field"><label>' + esc(label) + '</label>' + inner + '</div>';
  const outBox = '<div class="lzp-out" data-out></div><div data-err></div>';
  function showOut(panel, html) { const o = panel.querySelector('[data-out]'); if (o) o.innerHTML = html; }
  function showErr(panel, e) { const o = panel.querySelector('[data-err]'); if (o) o.innerHTML = errHtml(e); }

  /* ---------- shell ---------- */
  function build() {
    if (root) return;
    fab = document.createElement('button');
    fab.id = 'lzPowerFab'; fab.type = 'button';
    fab.setAttribute('aria-label', 'Power Hub');
    fab.innerHTML = '<span class="lzp-dot"></span>⚡ Power';
    fab.addEventListener('click', () => open());
    document.body.appendChild(fab);

    root = document.createElement('div');
    root.id = 'lzPower'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true');
    root.innerHTML = '<div class="lzp-wrap"></div><div class="lzp-toast"></div>';
    document.body.appendChild(root);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && root.classList.contains('open')) close(); });
    updateFab();
  }
  function updateFab() {
    if (!fab) return;
    const q = queue().length;
    fab.classList.toggle('offline', !navigator.onLine);
    fab.innerHTML = '<span class="lzp-dot"></span>⚡ Power' + (q ? ' · ' + q : '');
    fab.title = !navigator.onLine ? t('אופליין', 'Offline') : (q ? q + ' ' + t('פעולות בתור', 'queued actions') : 'Power Hub');
  }
  window.addEventListener('online', () => { updateFab(); syncQueue().then(r => { if (r.done) toast(t('סונכרנו ' + r.done + ' פעולות מהתור', 'Synced ' + r.done + ' queued actions')); if (current && current.slug === 'offline') render(); }); });
  window.addEventListener('offline', updateFab);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; if (current && current.slug === 'phone') render(); });

  function headerHtml() {
    return '<div class="lzp-top">' +
      '<div class="lzp-logo">⚡ Power<span>Hub</span></div><div class="lzp-spacer"></div>' +
      '<div class="lzp-lang" role="group" aria-label="Language">' +
        '<button type="button" data-lang="he" class="' + (lang === 'he' ? 'on' : '') + '">עברית</button>' +
        '<button type="button" data-lang="en" class="' + (lang === 'en' ? 'on' : '') + '">EN</button></div>' +
      '<button type="button" class="lzp-x" data-close aria-label="' + t('סגירה', 'Close') + '">✕</button></div>' +
      '<p class="lzp-sub">' + t('17 כלי־על במקום אחד — סוכנים, זיכרון, וידאו, מחקר, קבצים ועוד.', '17 power tools in one place — agents, memory, video, research, files and more.') + '</p>';
  }
  function statusBarHtml() {
    const q = queue().length;
    const user = state && (state.user && (state.user.name || state.user.username || state.user.email)) || (state && state.username) || '';
    return '<div class="lzp-statusbar">' +
      '<span class="lzp-chip' + (navigator.onLine ? '' : ' bad') + '"><span class="d"></span>' + (navigator.onLine ? t('מחובר', 'Online') : t('אופליין', 'Offline')) + '</span>' +
      (tok() ? '<span class="lzp-chip">' + t('מחובר לחשבון', 'Signed in') + (user ? ': ' + esc(user) : '') + '</span>'
             : '<span class="lzp-chip bad">' + t('אורח — חלק מהכלים דורשים התחברות', 'Guest — some tools need sign-in') + '</span>') +
      (q ? '<span class="lzp-chip">' + q + ' ' + t('פעולות בתור אופליין', 'queued offline actions') + '</span>' : '') +
      (stateErr ? '<span class="lzp-chip bad">' + t('מצב שרת לא נטען', 'Server state not loaded') + '</span>' : '') +
      '</div>';
  }
  async function loadState() {
    try {
      const j = await apiRaw('/api/power/state');
      state = unwrap(j); stateErr = '';
      lsSet('lz.power.stateCache', { at: Date.now(), state });
    } catch (e) {
      stateErr = e.message || 'state failed';
      const cached = lsGet('lz.power.stateCache', null);
      if (cached && cached.state) state = cached.state;
    }
  }
  function toolStatus(tool) {
    if (!state) return '';
    const tools = state.tools || state.status || {};
    const v = Array.isArray(tools) ? (tools.find(x => x && (x.n === tool.n || x.id === tool.n || x.slug === tool.slug)) || {}) : (tools[tool.slug] || tools[tool.n] || {});
    const s = typeof v === 'string' ? v : (v.status || (v.enabled === false ? 'off' : v.enabled ? 'on' : ''));
    if (!s) return '';
    const on = /^(on|active|ready|enabled|ok|live)$/i.test(s);
    return '<span class="lzp-chip' + (on ? '' : ' bad') + '"><span class="d"></span>' + esc(s) + '</span>';
  }

  function render() {
    if (!root) return;
    runCleanups();
    root.dir = lang === 'he' ? 'rtl' : 'ltr';
    root.lang = lang;
    const wrap = root.querySelector('.lzp-wrap');
    if (view === 'tool' && current) {
      wrap.innerHTML = headerHtml() + statusBarHtml() +
        '<button type="button" class="lzp-btn ghost small lzp-back" data-home>' + (lang === 'he' ? '→' : '←') + ' ' + t('כל הכלים', 'All tools') + '</button>' +
        '<div class="lzp-panel" data-panel></div>';
      bindChrome(wrap);
      const panel = wrap.querySelector('[data-panel]');
      panel.innerHTML = '<h2><span class="lzp-ico">' + current.ico + '</span>' + esc(t(current.he, current.en)) +
        ' <span class="lzp-num">#' + current.n + '</span>' +
        (current.ent ? ' <span class="lzp-ent">ENTERPRISE</span>' : '') + toolStatus(current) + '</h2>' +
        '<p class="desc">' + esc(t(current.dhe, current.den)) + (lang === 'he' ? ' <span dir="ltr">' + esc(current.en) + '</span>' : '') + '</p><div data-body></div>';
      (PANELS[current.slug] || PANELS.generic)(panel.querySelector('[data-body]'), panel);
    } else {
      wrap.innerHTML = headerHtml() + statusBarHtml() +
        '<input type="search" class="lzp-search" data-search placeholder="' + t('חיפוש כלי…', 'Search tools…') + '" aria-label="' + t('חיפוש כלי', 'Search tools') + '">' +
        '<div class="lzp-grid" data-grid></div>' +
        '<p class="lzp-note">' + t('טיפ: אפשר לפתוח כלי ישירות עם ‎?power=33‎ בכתובת, או מהקוד: ‎LZPower.open(33)‎.', 'Tip: open a tool directly with ?power=33 in the URL, or from code: LZPower.open(33).') + '</p>';
      bindChrome(wrap);
      const grid = wrap.querySelector('[data-grid]');
      const draw = q => {
        const list = TOOLS.filter(tool => !q || (tool.he + ' ' + tool.en + ' ' + tool.slug + ' ' + tool.n).toLowerCase().includes(q));
        grid.innerHTML = list.length ? list.map(tool =>
          '<article class="lzp-card"><div class="row"><span class="lzp-ico">' + tool.ico + '</span>' +
          '<span class="lzp-num">#' + tool.n + '</span>' +
          (tool.ent ? '<span class="lzp-ent">ENTERPRISE</span>' : '') + toolStatus(tool) + '</div>' +
          '<h3>' + esc(t(tool.he, tool.en)) + '</h3>' +
          '<p>' + esc(t(tool.dhe, tool.den)) + '</p>' +
          '<div class="en" dir="' + (lang === 'he' ? 'ltr' : 'rtl') + '">' + esc(lang === 'he' ? tool.en : tool.he) + '</div>' +
          '<button type="button" class="lzp-btn" data-open="' + tool.n + '">' + t('גישה', 'Open') + ' ' + (lang === 'he' ? '←' : '→') + '</button></article>'
        ).join('') : '<p class="lzp-note">' + t('לא נמצא כלי כזה.', 'No such tool.') + '</p>';
        grid.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openTool(byKey[b.dataset.open])));
      };
      draw('');
      wrap.querySelector('[data-search]').addEventListener('input', e => draw(e.target.value.trim().toLowerCase()));
    }
    root.scrollTop = 0;
  }
  function bindChrome(wrap) {
    wrap.querySelector('[data-close]').addEventListener('click', close);
    wrap.querySelectorAll('[data-lang]').forEach(b => b.addEventListener('click', () => {
      lang = b.dataset.lang;
      try { localStorage.setItem('lz.power.lang', lang); } catch (_) {}
      render();
    }));
    const home = wrap.querySelector('[data-home]');
    if (home) home.addEventListener('click', () => { view = 'home'; current = null; render(); });
  }
  function openTool(tool) { current = tool; view = 'tool'; render(); }
  function open(tool) {
    build();
    root.classList.add('open');
    document.body.style.overflow = 'hidden';
    const found = tool != null ? byKey[tool] : null;
    if (found) openTool(found); else { view = 'home'; current = null; render(); }
    loadState().then(() => { if (root.classList.contains('open') && view === 'home') render(); });
  }
  function close() {
    if (!root) return;
    runCleanups();
    root.classList.remove('open');
    document.body.style.overflow = '';
  }

  /* ---------- panels ---------- */
  const PANELS = {};

  PANELS.generic = body => { body.innerHTML = '<p class="lzp-note">' + t('הכלי בטעינה…', 'Loading…') + '</p>'; };

  /* 1 — cloud computer agent */
  PANELS.agent = (body, panel) => {
    body.innerHTML =
      field(t('משימה לסוכן', 'Task for the agent'),
        '<textarea data-task placeholder="' + t('למשל: פתח את האתר, אסוף את המחירים ובנה טבלה…', 'e.g. Open the site, collect the prices and build a table…') + '"></textarea>') +
      '<div class="lzp-cols">' +
        field(t('מצב', 'Mode'), '<select data-mode><option value="run">' + t('הרצה', 'Run') + '</option><option value="plan">' + t('תכנון בלבד', 'Plan only') + '</option><option value="status">' + t('בדיקת מצב', 'Status check') + '</option></select>') +
        field(t('אתר / קובץ התחלה (אופציונלי)', 'Start URL / file (optional)'), '<input type="text" data-url placeholder="https://…">') +
      '</div>' +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-run>▶ ' + t('שלח לסוכן', 'Send to agent') + '</button>' +
      '<button type="button" class="lzp-btn ghost" data-state>↻ ' + t('מצב המחשב', 'Computer status') + '</button></div>' + outBox;
    const run = body.querySelector('[data-run]');
    run.addEventListener('click', async () => {
      const task = body.querySelector('[data-task]').value.trim();
      const mode = body.querySelector('[data-mode]').value;
      if (!task && mode !== 'status') { toast(t('כתבו משימה קודם', 'Write a task first')); return; }
      busy(run, true, t('הסוכן עובד…', 'Agent working…')); showErr(panel, '');
      try {
        const j = await api('/api/power/agent', { action: mode, task, prompt: task, url: body.querySelector('[data-url]').value.trim() || undefined }, t('משימת סוכן ענן', 'Cloud agent task'));
        const d = unwrap(j);
        const steps = pickList(j, ['steps', 'actions', 'log', 'events']);
        const shot = d.screenshot || d.image || d.screenshotUrl || j.screenshot || '';
        showOut(panel,
          (pickText(j) ? esc(pickText(j)) : esc(JSON.stringify(d, null, 2))) +
          (steps.length ? '\n\n<b>' + t('צעדים', 'Steps') + ':</b>\n' + steps.map((s, i) => (i + 1) + '. ' + esc(typeof s === 'string' ? s : (s.text || s.action || s.title || JSON.stringify(s)))).join('\n') : '') +
          sourcesHtml(j) +
          (shot ? '<img class="lzp-shot" alt="screenshot" src="' + esc(shot) + '">' : ''));
      } catch (e) { showErr(panel, e); } finally { busy(run, false); }
    });
    body.querySelector('[data-state]').addEventListener('click', async ev => {
      busy(ev.currentTarget, true);
      try { await loadState(); const a = (state && (state.agent || state.computer)) || state || {}; showOut(panel, esc(JSON.stringify(a, null, 2))); }
      catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
  };

  /* 3 + 4 — Enterprise */
  function enterprisePanel(kind) {
    return (body, panel) => {
      const isMem = kind === 'memory';
      body.innerHTML =
        '<p style="line-height:1.65;margin:0 0 14px">' + (isMem
          ? t('הזיכרון המשותף חי ב־Enterprise: עובדות, החלטות והקשר שה־AI של כל הצוות קורא לפני כל תשובה. מוסיפים, עורכים ומוחקים אותו מתוך מסך ה־Enterprise.', 'Shared memory lives in Enterprise: facts, decisions and context the whole team’s AI reads before every answer. Add, edit and delete it inside the Enterprise screen.')
          : t('הסקיל החובה חי ב־Enterprise: סט כללים אחד (טון, פורמט, איסורים) שחל אוטומטית על כל תשובות ה־AI בארגון. עורכים אותו מתוך מסך ה־Enterprise.', 'The mandatory skill lives in Enterprise: one rule set (tone, format, bans) applied automatically to every AI answer in the org. Edit it inside the Enterprise screen.')) + '</p>' +
        '<div class="lzp-actions"><button type="button" class="lzp-btn" data-ent>🏢 ' + t('פתח Enterprise', 'Open Enterprise') + '</button></div>' +
        '<div data-err></div><p class="lzp-note">' + t('אם הכפתור לא פותח כלום: לחצו על תמונת הפרופיל שלכם ← Enterprise.', 'If the button opens nothing: tap your profile picture → Enterprise.') + '</p>';
      body.querySelector('[data-ent]').addEventListener('click', () => {
        if (window.LZEnterprise && typeof window.LZEnterprise.open === 'function') {
          close();
          try { window.LZEnterprise.open(); } catch (e) { open(current.n); showErr(panel, e); }
        } else {
          showErr(panel, new Error(t('מסך ה־Enterprise לא נטען בדף הזה. לחצו על תמונת הפרופיל שלכם ← Enterprise.', 'The Enterprise screen is not loaded on this page. Tap your profile picture → Enterprise.')));
        }
      });
    };
  }
  PANELS['shared-memory'] = enterprisePanel('memory');
  PANELS.skill = enterprisePanel('skill');

  /* 5 — group video + live transcript */
  PANELS.video = (body, panel) => {
    const room = new URLSearchParams(location.search).get('room') || lsGet('lz.power.room', '');
    body.innerHTML =
      '<div class="lzp-cols">' +
        field(t('קוד חדר', 'Room code'), '<input type="text" data-room value="' + esc(room) + '" placeholder="' + t('למשל: team-42', 'e.g. team-42') + '">') +
        field(t('שפת תמלול', 'Transcript language'), '<select data-slang><option value="he-IL">עברית</option><option value="en-US">English</option><option value="ar-IL">العربية</option><option value="ru-RU">Русский</option></select>') +
      '</div>' +
      '<div class="lzp-actions">' +
        '<button type="button" class="lzp-btn" data-cam>🎥 ' + t('הפעל מצלמה + מיקרופון', 'Start camera + mic') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-mute disabled>🔇 ' + t('השתק', 'Mute') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-screen>🖥️ ' + t('שתף מסך', 'Share screen') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-invite>🔗 ' + t('העתק קישור הזמנה', 'Copy invite link') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-stop disabled>⏹ ' + t('עצור הכל', 'Stop all') + '</button>' +
      '</div>' +
      '<div class="lzp-videos"><div><video class="lzp-video" data-local autoplay playsinline muted></video><div class="lzp-vlabel">' + t('אני', 'Me') + '</div></div>' +
      '<div><video class="lzp-video" data-shared autoplay playsinline></video><div class="lzp-vlabel">' + t('מסך משותף', 'Shared screen') + '</div></div></div>' +
      field(t('תמלול חי', 'Live transcript'), '<textarea data-transcript placeholder="' + t('התמלול יופיע כאן בזמן הדיבור…', 'The transcript will appear here as you speak…') + '"></textarea>') +
      '<div class="lzp-actions">' +
        '<button type="button" class="lzp-btn ghost" data-copy>⧉ ' + t('העתק תמלול', 'Copy transcript') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-save>💾 ' + t('שמור תמלול', 'Save transcript') + '</button>' +
        '<button type="button" class="lzp-btn" data-summary>📝 ' + t('סכם כפגישה', 'Summarize as meeting') + '</button>' +
      '</div><div data-err></div>' +
      '<p class="lzp-note">' + t('התצוגה כאן היא המצלמה והמסך שלכם; משתתפים מצטרפים עם אותו קוד חדר מהקישור. התמלול רץ בדפדפן (SpeechRecognition) כשנתמך.', 'This shows your own camera and screen; participants join with the same room code from the link. Transcription runs in the browser (SpeechRecognition) where supported.') + '</p>';
    const $ = s => body.querySelector(s);
    let stream = null, screenStream = null, recog = null, finalText = '';
    const stopAll = () => {
      [stream, screenStream].forEach(s => s && s.getTracks().forEach(tr => tr.stop()));
      stream = screenStream = null;
      if (recog) { try { recog.stop(); } catch (_) {} recog = null; }
      $('[data-local]').srcObject = null; $('[data-shared]').srcObject = null;
      $('[data-mute]').disabled = true; $('[data-stop]').disabled = true;
      $('[data-cam]').disabled = false;
    };
    onCleanup(stopAll);
    function startRecog() {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) { showErr(panel, new Error(t('הדפדפן הזה לא תומך בתמלול חי (נסו Chrome). אפשר להקליד תמלול ידנית.', 'This browser does not support live transcription (try Chrome). You can type the transcript manually.'))); return; }
      recog = new SR();
      recog.continuous = true; recog.interimResults = true;
      recog.lang = $('[data-slang]').value;
      recog.onresult = ev => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalText += r[0].transcript.trim() + ' ';
          else interim += r[0].transcript;
        }
        $('[data-transcript]').value = (finalText + interim).trim();
      };
      recog.onerror = e => { if (e.error !== 'no-speech' && e.error !== 'aborted') showErr(panel, new Error(t('שגיאת תמלול: ', 'Transcription error: ') + e.error)); };
      recog.onend = () => { if (stream && recog) { try { recog.start(); } catch (_) {} } };
      try { recog.start(); } catch (_) {}
    }
    $('[data-cam]').addEventListener('click', async ev => {
      busy(ev.currentTarget, true);
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        $('[data-local]').srcObject = stream;
        $('[data-mute]').disabled = false; $('[data-stop]').disabled = false; ev.currentTarget.disabled = true;
        finalText = $('[data-transcript]').value ? $('[data-transcript]').value.trim() + ' ' : '';
        startRecog();
      } catch (e) { showErr(panel, new Error(t('אין גישה למצלמה/מיקרופון: ', 'No camera/mic access: ') + e.message)); }
      finally { busy(ev.currentTarget, false); }
    });
    $('[data-mute]').addEventListener('click', ev => {
      if (!stream) return;
      const tr = stream.getAudioTracks()[0]; if (!tr) return;
      tr.enabled = !tr.enabled;
      ev.currentTarget.textContent = tr.enabled ? '🔇 ' + t('השתק', 'Mute') : '🎙️ ' + t('בטל השתקה', 'Unmute');
    });
    $('[data-screen]').addEventListener('click', async () => {
      try {
        screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        $('[data-shared]').srcObject = screenStream;
        $('[data-stop]').disabled = false;
        screenStream.getVideoTracks()[0].addEventListener('ended', () => { $('[data-shared]').srcObject = null; screenStream = null; });
      } catch (e) { showErr(panel, new Error(t('שיתוף המסך בוטל או לא נתמך: ', 'Screen share cancelled or unsupported: ') + e.message)); }
    });
    $('[data-invite]').addEventListener('click', () => {
      const code = $('[data-room]').value.trim() || ('room-' + Math.random().toString(36).slice(2, 8));
      $('[data-room]').value = code; lsSet('lz.power.room', code);
      copyText(location.origin + location.pathname + '?power=5&room=' + encodeURIComponent(code));
    });
    $('[data-stop]').addEventListener('click', stopAll);
    $('[data-copy]').addEventListener('click', () => copyText($('[data-transcript]').value));
    $('[data-save]').addEventListener('click', async ev => {
      const text = $('[data-transcript]').value.trim();
      if (!text) { toast(t('אין תמלול לשמור', 'No transcript to save')); return; }
      busy(ev.currentTarget, true);
      try {
        await api('/api/power/meeting', { action: 'transcript', room: $('[data-room]').value.trim(), transcript: text, text }, t('שמירת תמלול', 'Save transcript'));
        toast(t('התמלול נשמר', 'Transcript saved'));
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
    $('[data-summary]').addEventListener('click', () => {
      lsSet('lz.power.meetingDraft', $('[data-transcript]').value);
      openTool(byKey[6]);
    });
  };

  /* 6 — meeting summary + tasks */
  PANELS.meeting = (body, panel) => {
    body.innerHTML =
      field(t('כותרת הפגישה', 'Meeting title'), '<input type="text" data-title placeholder="' + t('למשל: סנכרון שבועי', 'e.g. Weekly sync') + '">') +
      field(t('תמלול / הערות', 'Transcript / notes'), '<textarea data-text style="min-height:150px" placeholder="' + t('הדביקו כאן את התמלול או ההערות…', 'Paste the transcript or notes here…') + '">' + esc(lsGet('lz.power.meetingDraft', '')) + '</textarea>') +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-go>📝 ' + t('סכם + הוצא משימות', 'Summarize + extract tasks') + '</button>' +
      '<button type="button" class="lzp-btn ghost" data-history>↻ ' + t('פגישות קודמות', 'Past meetings') + '</button></div>' +
      '<div data-result></div><div data-err></div><div class="lzp-list" data-list></div>';
    const $ = s => body.querySelector(s);
    $('[data-go]').addEventListener('click', async ev => {
      const text = $('[data-text]').value.trim();
      if (!text) { toast(t('הדביקו תמלול קודם', 'Paste a transcript first')); return; }
      busy(ev.currentTarget, true, t('מסכם…', 'Summarizing…')); showErr(panel, '');
      try {
        const j = await api('/api/power/meeting', { action: 'summarize', title: $('[data-title]').value.trim(), transcript: text, text }, t('סיכום פגישה', 'Meeting summary'));
        const d = unwrap(j);
        const summary = d.summary || pickText(j);
        const tasks = pickList(j, ['tasks', 'actionItems', 'actions', 'todos']);
        const decisions = pickList(j, ['decisions']);
        const md = '# ' + ($('[data-title]').value.trim() || t('פגישה', 'Meeting')) + '\n\n' + summary +
          (decisions.length ? '\n\n## ' + t('החלטות', 'Decisions') + '\n' + decisions.map(x => '- ' + (typeof x === 'string' ? x : x.text || JSON.stringify(x))).join('\n') : '') +
          (tasks.length ? '\n\n## ' + t('משימות', 'Tasks') + '\n' + tasks.map(x => '- [ ] ' + (typeof x === 'string' ? x : [x.title || x.text, x.owner, x.due].filter(Boolean).join(' · '))).join('\n') : '');
        $('[data-result]').innerHTML =
          '<div class="lzp-out">' + esc(summary || JSON.stringify(d, null, 2)) + '</div>' +
          (decisions.length ? '<h3 style="margin:16px 0 4px">' + t('החלטות', 'Decisions') + '</h3>' + decisions.map(x => '<div class="lzp-check"><span>• ' + esc(typeof x === 'string' ? x : x.text || JSON.stringify(x)) + '</span></div>').join('') : '') +
          (tasks.length ? '<h3 style="margin:16px 0 4px">' + t('משימות', 'Tasks') + '</h3>' + tasks.map(x =>
            '<label class="lzp-check"><input type="checkbox"><span>' + esc(typeof x === 'string' ? x : [x.title || x.text, x.owner ? '👤 ' + x.owner : '', x.due ? '📅 ' + x.due : ''].filter(Boolean).join(' · ')) + '</span></label>').join('') : '') +
          '<div class="lzp-actions"><button type="button" class="lzp-btn ghost small" data-copy>⧉ ' + t('העתק', 'Copy') + '</button>' +
          '<button type="button" class="lzp-btn ghost small" data-dl>⬇ ' + t('הורד .md', 'Download .md') + '</button></div>';
        $('[data-result]').querySelectorAll('.lzp-check input').forEach(c => c.addEventListener('change', () => c.closest('.lzp-check').classList.toggle('done', c.checked)));
        $('[data-result] [data-copy]').addEventListener('click', () => copyText(md));
        $('[data-result] [data-dl]').addEventListener('click', () => download('meeting-summary.md', md, 'text/markdown;charset=utf-8'));
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
    $('[data-history]').addEventListener('click', async ev => {
      busy(ev.currentTarget, true);
      try {
        const j = await apiRaw('/api/power/meeting');
        const list = pickList(j, ['meetings', 'items', 'history']);
        $('[data-list]').innerHTML = list.length ? list.map(m =>
          '<div class="lzp-item"><div class="grow"><b>' + esc(m.title || t('פגישה', 'Meeting')) + '</b><div class="meta">' +
          esc([m.at ? new Date(m.at).toLocaleString() : '', (m.summary || '').slice(0, 160)].filter(Boolean).join(' · ')) + '</div></div></div>').join('')
          : '<p class="lzp-note">' + t('אין פגישות שמורות עדיין.', 'No saved meetings yet.') + '</p>';
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
  };

  /* 8 — knowledge base */
  PANELS.kb = (body, panel) => {
    body.innerHTML =
      field(t('שאלה למאגר', 'Ask the knowledge base'), '<input type="text" data-q placeholder="' + t('מה רוצים לדעת?', 'What do you want to know?') + '">') +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-ask>🔎 ' + t('שאל', 'Ask') + '</button>' +
      '<button type="button" class="lzp-btn ghost" data-list-btn>↻ ' + t('כל המקורות', 'All sources') + '</button></div>' + outBox +
      '<h3 style="margin:22px 0 10px">' + t('הוספת מקור', 'Add a source') + '</h3>' +
      '<div class="lzp-cols">' +
        field(t('כותרת', 'Title'), '<input type="text" data-title>') +
        field('URL', '<input type="url" data-url placeholder="https://…">') +
      '</div>' +
      field(t('תוכן / הערה', 'Content / note'), '<textarea data-content></textarea>') +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-add>＋ ' + t('הוסף למאגר', 'Add to base') + '</button></div>' +
      '<div class="lzp-list" data-list></div>';
    const $ = s => body.querySelector(s);
    const renderList = list => {
      $('[data-list]').innerHTML = list.length ? list.map(s =>
        '<div class="lzp-item"><div class="grow"><b>' + esc(s.title || s.name || s.url || t('מקור', 'Source')) + '</b><div class="meta">' +
        (s.url ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer" style="color:#fff">' + esc(s.url) + '</a><br>' : '') +
        esc(String(s.content || s.text || s.snippet || '').slice(0, 220)) + '</div></div>' +
        (s.id ? '<button type="button" class="lzp-btn ghost small" data-del="' + esc(s.id) + '">' + t('מחק', 'Delete') + '</button>' : '') + '</div>').join('')
        : '<p class="lzp-note">' + t('המאגר ריק עדיין — הוסיפו מקור ראשון.', 'The base is empty — add a first source.') + '</p>';
      $('[data-list]').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
        try { await api('/api/power/kb', { action: 'delete', id: b.dataset.del }, t('מחיקת מקור', 'Delete source')); loadList(); }
        catch (e) { showErr(panel, e); }
      }));
    };
    async function loadList() {
      const j = await apiRaw('/api/power/kb');
      renderList(pickList(j, ['sources', 'items', 'docs', 'documents', 'entries']));
    }
    $('[data-ask]').addEventListener('click', async ev => {
      const q = $('[data-q]').value.trim(); if (!q) { toast(t('כתבו שאלה', 'Write a question')); return; }
      busy(ev.currentTarget, true, t('מחפש במאגר…', 'Searching…')); showErr(panel, '');
      try {
        const j = await api('/api/power/kb', { action: 'ask', query: q, question: q });
        const hits = pickList(j, ['hits', 'matches', 'results']);
        showOut(panel, esc(pickText(j) || t('לא נמצאה תשובה במאגר.', 'No answer found in the base.')) +
          (hits.length ? '\n\n' + hits.map(h => '• ' + esc(h.title || h.name || '') + (h.snippet || h.text ? ' — ' + esc(String(h.snippet || h.text).slice(0, 200)) : '')).join('\n') : '') +
          sourcesHtml(j));
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
    $('[data-q]').addEventListener('keydown', e => { if (e.key === 'Enter') $('[data-ask]').click(); });
    $('[data-list-btn]').addEventListener('click', async ev => { busy(ev.currentTarget, true); try { await loadList(); } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); } });
    $('[data-add]').addEventListener('click', async ev => {
      const payload = { action: 'add', title: $('[data-title]').value.trim(), url: $('[data-url]').value.trim(), content: $('[data-content]').value.trim(), text: $('[data-content]').value.trim() };
      if (!payload.title && !payload.url && !payload.content) { toast(t('מלאו לפחות שדה אחד', 'Fill at least one field')); return; }
      busy(ev.currentTarget, true);
      try {
        await api('/api/power/kb', payload, t('הוספת מקור למאגר', 'Add KB source'));
        toast(t('המקור נוסף', 'Source added'));
        $('[data-title]').value = $('[data-url]').value = $('[data-content]').value = '';
        loadList().catch(() => {});
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
    loadList().catch(() => {});
  };

  /* 12 — presentations */
  function deckHtmlFromSlides(title, slides) {
    const dir = lang === 'he' ? 'rtl' : 'ltr';
    const secs = slides.map((s, i) => {
      const head = typeof s === 'string' ? s : (s.title || s.heading || ('Slide ' + (i + 1)));
      const bullets = (typeof s === 'object' && (s.bullets || s.points || s.items)) || [];
      const text = typeof s === 'object' ? (s.text || s.body || s.content || '') : '';
      return '<section><div class="num">' + (i + 1) + ' / ' + slides.length + '</div><h2>' + esc(head) + '</h2>' +
        (bullets.length ? '<ul>' + bullets.map(b => '<li>' + esc(typeof b === 'string' ? b : b.text || JSON.stringify(b)) + '</li>').join('') + '</ul>' : '') +
        (text ? '<p>' + esc(text) + '</p>' : '') + '</section>';
    }).join('');
    return '<!DOCTYPE html><html lang="' + lang + '" dir="' + dir + '"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' +
      'body{margin:0;background:#000;color:#fff;font-family:Inter,system-ui,Arial,sans-serif}' +
      'section{min-height:100vh;display:flex;flex-direction:column;justify-content:center;padding:8vh 10vw;border-bottom:1px solid #333;box-sizing:border-box;position:relative}' +
      'h1{font-size:clamp(34px,7vw,72px);margin:0}h2{font-size:clamp(26px,5vw,48px);margin:0 0 24px}' +
      'li,p{font-size:clamp(17px,2.6vw,24px);line-height:1.6;color:#ddd}.num{position:absolute;top:24px;inset-inline-end:32px;color:#777;font-size:14px}' +
      '</style></head><body><section><h1>' + esc(title) + '</h1><p>Lokizenith Power Hub</p></section>' + secs + '</body></html>';
  }
  PANELS.deck = (body, panel) => {
    body.innerHTML =
      field(t('נושא המצגת', 'Deck topic'), '<textarea data-topic placeholder="' + t('למשל: העתיד של בינה מלאכותית בחינוך, לקהל של מורים…', 'e.g. The future of AI in education, for teachers…') + '"></textarea>') +
      '<div class="lzp-cols">' +
        field(t('מספר שקפים', 'Slides'), '<input type="number" data-count value="8" min="3" max="30">') +
        field(t('סגנון', 'Style'), '<select data-style><option value="bw">' + t('שחור־לבן', 'Black & white') + '</option><option value="minimal">' + t('מינימלי', 'Minimal') + '</option><option value="bold">' + t('נועז', 'Bold') + '</option></select>') +
      '</div>' +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-go>📊 ' + t('צור מצגת', 'Create deck') + '</button></div>' +
      '<div data-result></div><div data-err></div>';
    const $ = s => body.querySelector(s);
    $('[data-go]').addEventListener('click', async ev => {
      const topic = $('[data-topic]').value.trim(); if (!topic) { toast(t('כתבו נושא', 'Write a topic')); return; }
      busy(ev.currentTarget, true, t('בונה מצגת…', 'Building deck…')); showErr(panel, '');
      try {
        const j = await api('/api/power/deck', { action: 'create', topic, prompt: topic, slides: Number($('[data-count]').value) || 8, count: Number($('[data-count]').value) || 8, style: $('[data-style]').value, lang }, t('יצירת מצגת', 'Create deck'));
        const d = unwrap(j);
        const slides = pickList(j, ['slides', 'pages']);
        const title = d.title || topic.slice(0, 80);
        const html = (typeof d.html === 'string' && d.html.includes('<')) ? d.html
          : slides.length ? deckHtmlFromSlides(title, slides)
          : deckHtmlFromSlides(title, [{ title, text: pickText(j) || '' }]);
        $('[data-result]').innerHTML =
          '<iframe class="lzp-frame" data-frame title="deck preview"></iframe>' +
          '<div class="lzp-actions"><button type="button" class="lzp-btn" data-dl>⬇ ' + t('הורד HTML', 'Download HTML') + '</button>' +
          '<button type="button" class="lzp-btn ghost" data-open-tab>↗ ' + t('פתח בלשונית', 'Open in tab') + '</button></div>';
        $('[data-frame]').srcdoc = html;
        $('[data-dl]').addEventListener('click', () => download('deck.html', html, 'text/html;charset=utf-8'));
        $('[data-open-tab]').addEventListener('click', () => {
          const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
          window.open(url, '_blank', 'noopener');
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        });
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
  };

  /* 18 — CRM */
  PANELS.crm = (body, panel) => {
    const STAGES = [
      ['lead', t('ליד', 'Lead')], ['contacted', t('נוצר קשר', 'Contacted')], ['meeting', t('פגישה', 'Meeting')],
      ['proposal', t('הצעה', 'Proposal')], ['won', t('נסגר ✓', 'Won ✓')], ['lost', t('אבוד', 'Lost')],
    ];
    const stageName = v => (STAGES.find(s => s[0] === v) || [v, v || '—'])[1];
    body.innerHTML =
      '<div class="lzp-kv" data-stats></div>' +
      field(t('חיפוש לקוח', 'Search contacts'), '<input type="search" data-search placeholder="' + t('שם, חברה, מייל…', 'Name, company, email…') + '">') +
      '<div class="lzp-list" data-list><p class="lzp-note"><span class="lzp-spin"></span> ' + t('טוען…', 'Loading…') + '</p></div>' +
      '<h3 style="margin:24px 0 10px">' + t('לקוח חדש', 'New contact') + '</h3>' +
      '<div class="lzp-cols">' +
        field(t('שם *', 'Name *'), '<input type="text" data-name>') +
        field(t('חברה', 'Company'), '<input type="text" data-company>') +
        field(t('מייל', 'Email'), '<input type="email" data-email>') +
        field(t('טלפון', 'Phone'), '<input type="tel" data-phone>') +
        field(t('שלב', 'Stage'), '<select data-stage>' + STAGES.map(s => '<option value="' + s[0] + '">' + esc(s[1]) + '</option>').join('') + '</select>') +
        field(t('ערך (₪)', 'Value'), '<input type="number" data-value min="0">') +
      '</div>' +
      field(t('הערות', 'Notes'), '<textarea data-notes style="min-height:64px"></textarea>') +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-add>＋ ' + t('הוסף לקוח', 'Add contact') + '</button>' +
      '<button type="button" class="lzp-btn ghost" data-refresh>↻ ' + t('רענן', 'Refresh') + '</button></div><div data-err></div>';
    const $ = s => body.querySelector(s);
    let contacts = [];
    function draw() {
      const q = $('[data-search]').value.trim().toLowerCase();
      const counts = {};
      contacts.forEach(c => { counts[c.stage || 'lead'] = (counts[c.stage || 'lead'] || 0) + 1; });
      $('[data-stats]').innerHTML =
        '<div class="cell"><div class="v">' + contacts.length + '</div><div class="k">' + t('לקוחות', 'Contacts') + '</div></div>' +
        STAGES.filter(s => counts[s[0]]).map(s => '<div class="cell"><div class="v">' + counts[s[0]] + '</div><div class="k">' + esc(s[1]) + '</div></div>').join('');
      const list = contacts.filter(c => !q || JSON.stringify(c).toLowerCase().includes(q));
      $('[data-list]').innerHTML = list.length ? list.map(c =>
        '<div class="lzp-item"><div class="grow"><b>' + esc(c.name || '—') + '</b>' +
        (c.company ? ' · ' + esc(c.company) : '') +
        '<div class="meta">' + esc([c.email, c.phone, c.value ? '₪' + c.value : '', c.notes].filter(Boolean).join(' · ')) + '</div></div>' +
        '<select data-stage-for="' + esc(c.id || '') + '" aria-label="' + t('שלב', 'Stage') + '">' +
          STAGES.map(s => '<option value="' + s[0] + '"' + ((c.stage || 'lead') === s[0] ? ' selected' : '') + '>' + esc(s[1]) + '</option>').join('') + '</select>' +
        (c.id ? '<button type="button" class="lzp-btn ghost small" data-del="' + esc(c.id) + '">' + t('מחק', 'Delete') + '</button>' : '') +
        '</div>').join('')
        : '<p class="lzp-note">' + t('אין לקוחות עדיין — הוסיפו את הראשון למטה.', 'No contacts yet — add the first one below.') + '</p>';
      $('[data-list]').querySelectorAll('[data-stage-for]').forEach(sel => sel.addEventListener('change', async () => {
        try {
          await api('/api/power/crm', { action: 'update', id: sel.dataset.stageFor, stage: sel.value, contact: { id: sel.dataset.stageFor, stage: sel.value } }, t('עדכון שלב CRM', 'CRM stage update'));
          const c = contacts.find(x => String(x.id) === sel.dataset.stageFor); if (c) c.stage = sel.value;
          draw(); toast(t('השלב עודכן: ', 'Stage updated: ') + stageName(sel.value));
        } catch (e) { showErr(panel, e); }
      }));
      $('[data-list]').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
        try { await api('/api/power/crm', { action: 'delete', id: b.dataset.del }, t('מחיקת לקוח', 'Delete contact')); load(); }
        catch (e) { showErr(panel, e); }
      }));
    }
    async function load() {
      const j = await apiRaw('/api/power/crm');
      contacts = pickList(j, ['contacts', 'items', 'deals', 'customers', 'leads']);
      draw();
    }
    $('[data-search]').addEventListener('input', draw);
    $('[data-refresh]').addEventListener('click', async ev => { busy(ev.currentTarget, true); try { await load(); } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); } });
    $('[data-add]').addEventListener('click', async ev => {
      const contact = {
        name: $('[data-name]').value.trim(), company: $('[data-company]').value.trim(),
        email: $('[data-email]').value.trim(), phone: $('[data-phone]').value.trim(),
        stage: $('[data-stage]').value, value: Number($('[data-value]').value) || undefined,
        notes: $('[data-notes]').value.trim(),
      };
      if (!contact.name) { toast(t('צריך שם', 'Name is required')); return; }
      busy(ev.currentTarget, true);
      try {
        await api('/api/power/crm', Object.assign({ action: 'add', contact }, contact), t('הוספת לקוח CRM', 'Add CRM contact'));
        toast(t('הלקוח נוסף', 'Contact added'));
        ['name', 'company', 'email', 'phone', 'value', 'notes'].forEach(k => { $('[data-' + k + ']').value = ''; });
        load().catch(() => {});
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
    load().catch(e => { $('[data-list]').innerHTML = ''; showErr(panel, e); });
  };

  /* 21 — browsing agent */
  PANELS.browse = (body, panel) => {
    body.innerHTML =
      field(t('כתובת אתר', 'Website URL'), '<input type="url" data-url placeholder="https://example.com">') +
      field(t('מה לחפש / לעשות שם?', 'What should it find / do there?'),
        '<textarea data-task placeholder="' + t('למשל: מה המחיר של החבילה הבסיסית? סכם את עיקרי הדף…', 'e.g. What is the basic plan price? Summarize the page…') + '"></textarea>') +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-go>🌐 ' + t('שלח את הסוכן לגלוש', 'Send the agent browsing') + '</button></div>' + outBox;
    const $ = s => body.querySelector(s);
    $('[data-go]').addEventListener('click', async ev => {
      const url = $('[data-url]').value.trim(), task = $('[data-task]').value.trim();
      if (!url && !task) { toast(t('כתבו כתובת או משימה', 'Enter a URL or a task')); return; }
      busy(ev.currentTarget, true, t('גולש…', 'Browsing…')); showErr(panel, '');
      try {
        const j = await api('/api/power/browse', { action: 'browse', url: url || undefined, task, prompt: task, query: task }, t('סוכן גולש', 'Browsing agent'));
        const d = unwrap(j);
        const shot = d.screenshot || d.image || d.screenshotUrl || '';
        showOut(panel, esc(pickText(j) || JSON.stringify(d, null, 2)) + sourcesHtml(j) +
          (shot ? '<img class="lzp-shot" alt="screenshot" src="' + esc(shot) + '">' : ''));
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
  };

  /* 23 — updating memory */
  PANELS.memory = (body, panel) => {
    const auto = lsGet('lz.power.memoryAuto', true);
    body.innerHTML =
      '<label class="lzp-switch"><input type="checkbox" data-auto' + (auto ? ' checked' : '') + '> ' +
        t('עדכון אוטומטי — ה־AI מוסיף ומתקן עובדות מהשיחות', 'Auto-update — the AI adds and fixes facts from chats') + '</label>' +
      field(t('עובדה חדשה לזכור', 'New fact to remember'),
        '<textarea data-fact style="min-height:72px" placeholder="' + t('למשל: אני מעדיף תשובות קצרות בעברית…', 'e.g. I prefer short answers in Hebrew…') + '"></textarea>') +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-add>💾 ' + t('זכור את זה', 'Remember this') + '</button>' +
      '<button type="button" class="lzp-btn ghost" data-refresh>↻ ' + t('רענן זיכרון', 'Refresh memory') + '</button></div>' +
      field(t('חיפוש בזיכרון', 'Search memory'), '<input type="search" data-search>') +
      '<div class="lzp-list" data-list><p class="lzp-note"><span class="lzp-spin"></span> ' + t('טוען…', 'Loading…') + '</p></div><div data-err></div>';
    const $ = s => body.querySelector(s);
    let items = [];
    function draw() {
      const q = $('[data-search]').value.trim().toLowerCase();
      const list = items.filter(m => !q || JSON.stringify(m).toLowerCase().includes(q));
      $('[data-list]').innerHTML = list.length ? list.map(m => {
        const text = typeof m === 'string' ? m : (m.text || m.fact || m.content || m.value || JSON.stringify(m));
        const at = m && m.at ? new Date(m.at).toLocaleString() : (m && m.updatedAt ? new Date(m.updatedAt).toLocaleString() : '');
        return '<div class="lzp-item"><div class="grow"><b style="font-weight:600">' + esc(text) + '</b>' +
          (at ? '<div class="meta">' + esc(at) + '</div>' : '') + '</div>' +
          (m && m.id ? '<button type="button" class="lzp-btn ghost small" data-del="' + esc(m.id) + '">' + t('שכח', 'Forget') + '</button>' : '') + '</div>';
      }).join('') : '<p class="lzp-note">' + t('הזיכרון ריק עדיין.', 'Memory is empty so far.') + '</p>';
      $('[data-list]').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
        try { await api('/api/power/memory', { action: 'delete', id: b.dataset.del }, t('מחיקה מהזיכרון', 'Forget memory')); load(); }
        catch (e) { showErr(panel, e); }
      }));
    }
    async function load() {
      const j = await apiRaw('/api/power/memory');
      items = pickList(j, ['memories', 'items', 'facts', 'entries']);
      const d = unwrap(j);
      if (typeof d.autoUpdate === 'boolean') $('[data-auto]').checked = d.autoUpdate;
      draw();
    }
    $('[data-search]').addEventListener('input', draw);
    $('[data-auto]').addEventListener('change', async ev => {
      lsSet('lz.power.memoryAuto', ev.target.checked);
      try { await api('/api/power/memory', { action: 'settings', autoUpdate: ev.target.checked }, t('הגדרת זיכרון', 'Memory setting')); toast(t('ההגדרה נשמרה', 'Setting saved')); }
      catch (e) { showErr(panel, e); }
    });
    $('[data-add]').addEventListener('click', async ev => {
      const text = $('[data-fact]').value.trim(); if (!text) { toast(t('כתבו עובדה', 'Write a fact')); return; }
      busy(ev.currentTarget, true);
      try {
        await api('/api/power/memory', { action: 'add', text, fact: text, content: text }, t('הוספה לזיכרון', 'Add to memory'));
        $('[data-fact]').value = ''; toast(t('נשמר בזיכרון', 'Saved to memory'));
        load().catch(() => {});
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
    $('[data-refresh]').addEventListener('click', async ev => { busy(ev.currentTarget, true); try { await load(); } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); } });
    load().catch(e => { $('[data-list]').innerHTML = ''; showErr(panel, e); });
  };

  /* 25 — voice + translation */
  const LANGS = [['he', 'עברית', 'he-IL'], ['en', 'English', 'en-US'], ['ar', 'العربية', 'ar-IL'], ['ru', 'Русский', 'ru-RU'], ['fr', 'Français', 'fr-FR'], ['es', 'Español', 'es-ES'], ['de', 'Deutsch', 'de-DE']];
  PANELS.voice = (body, panel) => {
    const opts = sel => LANGS.map(l => '<option value="' + l[0] + '"' + (l[0] === sel ? ' selected' : '') + '>' + l[1] + '</option>').join('');
    body.innerHTML =
      '<div class="lzp-cols">' +
        field(t('משפה', 'From'), '<select data-from>' + opts(lang === 'he' ? 'he' : 'en') + '</select>') +
        field(t('לשפה', 'To'), '<select data-to>' + opts(lang === 'he' ? 'en' : 'he') + '</select>') +
      '</div>' +
      '<div class="lzp-actions">' +
        '<button type="button" class="lzp-btn" data-mic>🎙️ ' + t('דבר עכשיו', 'Speak now') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-swap>⇄ ' + t('החלף שפות', 'Swap languages') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-record>⏺ ' + t('הקלט אודיו', 'Record audio') + '</button>' +
      '</div><div data-audio></div>' +
      field(t('טקסט מקור', 'Source text'), '<textarea data-text placeholder="' + t('דברו או הקלידו…', 'Speak or type…') + '"></textarea>') +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-go>🌍 ' + t('תרגם', 'Translate') + '</button></div>' +
      '<div data-result></div><div data-err></div>';
    const $ = s => body.querySelector(s);
    const localeOf = code => (LANGS.find(l => l[0] === code) || [, , code])[2];
    let recog = null, recorder = null, recStream = null;
    onCleanup(() => {
      if (recog) { try { recog.stop(); } catch (_) {} }
      if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch (_) {} }
      if (recStream) recStream.getTracks().forEach(tr => tr.stop());
      try { speechSynthesis.cancel(); } catch (_) {}
    });
    $('[data-swap]').addEventListener('click', () => {
      const a = $('[data-from]').value; $('[data-from]').value = $('[data-to]').value; $('[data-to]').value = a;
    });
    $('[data-mic]').addEventListener('click', ev => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) { showErr(panel, new Error(t('זיהוי דיבור לא נתמך בדפדפן הזה (נסו Chrome) — אפשר להקליד או להקליט אודיו.', 'Speech recognition is not supported in this browser (try Chrome) — type or record audio instead.'))); return; }
      if (recog) { recog.stop(); return; }
      recog = new SR();
      recog.lang = localeOf($('[data-from]').value);
      recog.interimResults = true; recog.continuous = false;
      const btn = ev.currentTarget;
      btn.classList.add('rec'); btn.textContent = '⏹ ' + t('מקשיב… לחצו לעצירה', 'Listening… tap to stop');
      recog.onresult = e2 => {
        let txt = '';
        for (let i = 0; i < e2.results.length; i++) txt += e2.results[i][0].transcript;
        $('[data-text]').value = txt;
      };
      recog.onerror = e2 => { if (e2.error !== 'aborted') showErr(panel, new Error(t('שגיאת מיקרופון: ', 'Mic error: ') + e2.error)); };
      recog.onend = () => { recog = null; btn.classList.remove('rec'); btn.textContent = '🎙️ ' + t('דבר עכשיו', 'Speak now'); if ($('[data-text]').value.trim()) $('[data-go]').click(); };
      try { recog.start(); } catch (e2) { showErr(panel, e2); }
    });
    $('[data-record]').addEventListener('click', async ev => {
      const btn = ev.currentTarget;
      if (recorder && recorder.state === 'recording') { recorder.stop(); return; }
      try {
        recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const chunks = [];
        recorder = new MediaRecorder(recStream);
        recorder.ondataavailable = e2 => chunks.push(e2.data);
        recorder.onstop = () => {
          recStream.getTracks().forEach(tr => tr.stop()); recStream = null;
          const url = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
          $('[data-audio]').innerHTML = '<audio controls src="' + url + '" style="width:100%;margin:6px 0"></audio>';
          btn.classList.remove('rec'); btn.textContent = '⏺ ' + t('הקלט אודיו', 'Record audio');
        };
        recorder.start();
        btn.classList.add('rec'); btn.textContent = '⏹ ' + t('מקליט… לחצו לעצירה', 'Recording… tap to stop');
      } catch (e2) { showErr(panel, new Error(t('אין גישה למיקרופון: ', 'No mic access: ') + e2.message)); }
    });
    function speak(text, code) {
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = localeOf(code);
        const v = speechSynthesis.getVoices().find(x => x.lang && x.lang.toLowerCase().startsWith(code));
        if (v) u.voice = v;
        speechSynthesis.speak(u);
      } catch (_) { toast(t('הקראה לא נתמכת כאן', 'Speech playback is not supported here')); }
    }
    $('[data-go]').addEventListener('click', async ev => {
      const text = $('[data-text]').value.trim(); if (!text) { toast(t('אין טקסט לתרגם', 'Nothing to translate')); return; }
      const from = $('[data-from]').value, to = $('[data-to]').value;
      busy(ev.currentTarget, true, t('מתרגם…', 'Translating…')); showErr(panel, '');
      try {
        const j = await api('/api/power/translate', { text, from, to, sourceLang: from, targetLang: to, source: from, target: to });
        const out = pickText(j);
        if (!out) throw new Error(t('לא התקבל תרגום מהשרת.', 'No translation came back from the server.'));
        $('[data-result]').innerHTML = '<div class="lzp-out" dir="auto">' + esc(out) + '</div>' +
          '<div class="lzp-actions"><button type="button" class="lzp-btn" data-speak>🔊 ' + t('הקרא תרגום', 'Speak translation') + '</button>' +
          '<button type="button" class="lzp-btn ghost" data-copy>⧉ ' + t('העתק', 'Copy') + '</button></div>';
        $('[data-result] [data-speak]').addEventListener('click', () => speak(out, to));
        $('[data-result] [data-copy]').addEventListener('click', () => copyText(out));
        speak(out, to);
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
  };

  /* 33 — deep research */
  PANELS.research = (body, panel) => {
    body.innerHTML =
      field(t('שאלת המחקר', 'Research question'), '<textarea data-q placeholder="' + t('למשל: מה מצב שוק הסוללות לרכב חשמלי ב־2026?', 'e.g. What is the state of the EV battery market in 2026?') + '"></textarea>') +
      '<div class="lzp-cols">' +
        field(t('עומק', 'Depth'), '<select data-depth><option value="quick">' + t('מהיר', 'Quick') + '</option><option value="standard" selected>' + t('רגיל', 'Standard') + '</option><option value="deep">' + t('עמוק', 'Deep') + '</option></select>') +
        field(t('שפת הדוח', 'Report language'), '<select data-rlang><option value="he">עברית</option><option value="en">English</option></select>') +
      '</div>' +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-go>🔎 ' + t('התחל מחקר', 'Start research') + '</button></div>' +
      '<div data-result></div><div data-err></div>' +
      '<p class="lzp-note">' + t('מחקר עמוק יכול לקחת דקה־שתיים. אל תסגרו את המסך באמצע.', 'Deep research can take a minute or two. Keep this screen open.') + '</p>';
    const $ = s => body.querySelector(s);
    $('[data-rlang]').value = lang;
    $('[data-go]').addEventListener('click', async ev => {
      const q = $('[data-q]').value.trim(); if (!q) { toast(t('כתבו שאלה', 'Write a question')); return; }
      busy(ev.currentTarget, true, t('חוקר…', 'Researching…')); showErr(panel, '');
      $('[data-result]').innerHTML = '<p class="lzp-note"><span class="lzp-spin"></span> ' + t('אוסף מקורות ומנתח…', 'Gathering sources and analyzing…') + '</p>';
      try {
        const j = await api('/api/power/research', { action: 'research', query: q, question: q, prompt: q, depth: $('[data-depth]').value, lang: $('[data-rlang]').value }, t('מחקר עמוק', 'Deep research'));
        const report = pickText(j) || JSON.stringify(unwrap(j), null, 2);
        const srcs = pickSources(j);
        const md = '# ' + q + '\n\n' + report + (srcs.length ? '\n\n## ' + t('מקורות', 'Sources') + '\n' + srcs.map(s => '- ' + (s.url ? '[' + (s.title || s.url) + '](' + s.url + ')' : s.title)).join('\n') : '');
        $('[data-result]').innerHTML = '<div class="lzp-out">' + esc(report) + sourcesHtml(j) + '</div>' +
          '<div class="lzp-actions"><button type="button" class="lzp-btn ghost small" data-copy>⧉ ' + t('העתק דוח', 'Copy report') + '</button>' +
          '<button type="button" class="lzp-btn ghost small" data-dl>⬇ ' + t('הורד .md', 'Download .md') + '</button></div>';
        $('[data-result] [data-copy]').addEventListener('click', () => copyText(md));
        $('[data-result] [data-dl]').addEventListener('click', () => download('research.md', md, 'text/markdown;charset=utf-8'));
      } catch (e) { $('[data-result]').innerHTML = ''; showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
  };

  /* 34 — image / file analysis via /api/files/analyze (SSE), fallback /api/power/file */
  const readDataUrl = file => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result); r.onerror = () => rej(r.error || new Error('read failed'));
    r.readAsDataURL(file);
  });
  async function shrinkImage(file, maxSide) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, (maxSide || 1600) / Math.max(bmp.width, bmp.height));
      if (scale >= 1 && file.size < 2500000) return await readDataUrl(file);
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.85);
    } catch (_) { return await readDataUrl(file); }
  }
  PANELS.analyze = (body, panel) => {
    body.innerHTML =
      '<div class="lzp-drop" data-drop tabindex="0" role="button">🖼️ ' +
        t('לחצו לבחירת תמונה / קובץ, או גררו לכאן', 'Tap to choose an image / file, or drop it here') +
        '<br><span class="lzp-note">' + t('תמונות, PDF, מסמכים, גיליונות, טקסט וקוד', 'Images, PDF, docs, sheets, text and code') + '</span></div>' +
      '<input type="file" data-file multiple hidden>' +
      '<div class="lzp-thumbs" data-thumbs></div>' +
      field(t('שאלה על הקובץ', 'Question about the file'),
        '<textarea data-q style="min-height:72px" placeholder="' + t('למשל: מה כתוב כאן? סכם את הטבלה… (ריק = ניתוח כללי)', 'e.g. What does this say? Summarize the table… (empty = general analysis)') + '"></textarea>') +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-go>🔍 ' + t('נתח', 'Analyze') + '</button>' +
      '<button type="button" class="lzp-btn ghost" data-clear>' + t('נקה', 'Clear') + '</button></div>' + outBox;
    const $ = s => body.querySelector(s);
    let picked = [];
    function drawThumbs() {
      $('[data-thumbs]').innerHTML = picked.map((p, i) => p.isImage
        ? '<img alt="' + esc(p.name) + '" src="' + p.dataUrl + '" title="' + esc(p.name) + '">'
        : '<span class="file">📄 ' + esc(p.name) + '<br>' + Math.round(p.size / 1024) + ' KB</span>').join('');
    }
    async function addFiles(fileList) {
      for (const f of Array.from(fileList || []).slice(0, 8)) {
        if (f.size > 15 * 1024 * 1024) { toast(t('קובץ גדול מדי (מקס׳ 15MB): ', 'File too large (max 15MB): ') + f.name); continue; }
        const isImage = /^image\//.test(f.type);
        picked.push({ name: f.name, mime: f.type || '', size: f.size, isImage, dataUrl: isImage ? await shrinkImage(f) : await readDataUrl(f) });
      }
      drawThumbs();
    }
    const drop = $('[data-drop]'), input = $('[data-file]');
    drop.addEventListener('click', () => input.click());
    drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    input.addEventListener('change', () => addFiles(input.files));
    ['dragover', 'dragenter'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => addFiles(e.dataTransfer && e.dataTransfer.files));
    $('[data-clear]').addEventListener('click', () => { picked = []; input.value = ''; drawThumbs(); showOut(panel, ''); showErr(panel, ''); });
    $('[data-go]').addEventListener('click', async ev => {
      if (!picked.length) { toast(t('בחרו קובץ קודם', 'Choose a file first')); return; }
      const question = $('[data-q]').value.trim();
      busy(ev.currentTarget, true, t('מנתח…', 'Analyzing…')); showErr(panel, '');
      showOut(panel, '<span class="lzp-spin"></span> ' + t('קורא את הקובץ…', 'Reading the file…'));
      const payload = {
        question,
        images: picked.filter(p => p.isImage).map(p => ({ name: p.name, mime: p.mime, dataUrl: p.dataUrl })),
        files: picked.filter(p => !p.isImage).map(p => ({ name: p.name, mime: p.mime, dataUrl: p.dataUrl })),
      };
      try {
        /* Primary: existing SSE endpoint. Body per src/server/fileAnalysis.ts:
           { question, images:[{dataUrl}], files:[{name,mime,dataUrl|text}] }
           Stream events: {status|action}, {delta}, {meta}. */
        const headers = { 'Content-Type': 'application/json' };
        if (tok()) headers['x-lz-token'] = tok();
        const r = await fetch('/api/files/analyze', { method: 'POST', headers, body: JSON.stringify(payload) });
        if (!r.ok || !r.body) {
          const j = await r.json().catch(() => ({}));
          const e = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e;
        }
        const reader = r.body.getReader(), dec = new TextDecoder();
        let buf = '', full = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') continue;
            try {
              const j = JSON.parse(data);
              if (j.delta) { full += j.delta; showOut(panel, esc(full)); }
              else if ((j.status || j.action) && !full) showOut(panel, '<span class="lzp-spin"></span> ' + esc(j.status || j.action));
            } catch (_) {}
          }
        }
        if (!full.trim()) throw new Error(t('הניתוח חזר ריק.', 'The analysis came back empty.'));
        showOut(panel, esc(full));
      } catch (e) {
        /* Fallback: Power API file analysis. */
        try {
          const j = await api('/api/power/file', Object.assign({ action: 'analyze' }, payload));
          const txt = pickText(j);
          if (!txt) throw e;
          showOut(panel, esc(txt) + sourcesHtml(j));
        } catch (_) { showOut(panel, ''); showErr(panel, e); }
      } finally { busy(ev.currentTarget, false); }
    });
  };

  /* 35 — file creation */
  PANELS.files = (body, panel) => {
    const TYPES = [
      ['md', 'Markdown (.md)'], ['txt', t('טקסט (.txt)', 'Text (.txt)')], ['html', 'HTML (.html)'],
      ['csv', 'CSV (.csv)'], ['json', 'JSON (.json)'], ['js', 'JavaScript (.js)'],
      ['py', 'Python (.py)'], ['css', 'CSS (.css)'],
    ];
    body.innerHTML =
      field(t('איזה קובץ ליצור?', 'What file should be created?'),
        '<textarea data-prompt placeholder="' + t('למשל: תוכנית אימונים שבועית בטבלת CSV…', 'e.g. A weekly workout plan as a CSV table…') + '"></textarea>') +
      '<div class="lzp-cols">' +
        field(t('סוג קובץ', 'File type'), '<select data-type>' + TYPES.map(x => '<option value="' + x[0] + '">' + esc(x[1]) + '</option>').join('') + '</select>') +
        field(t('שם קובץ', 'File name'), '<input type="text" data-name placeholder="my-file">') +
      '</div>' +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-go>🗂️ ' + t('צור קובץ', 'Create file') + '</button></div>' +
      field(t('תוכן הקובץ (אפשר לערוך לפני הורדה)', 'File content (editable before download)'),
        '<textarea data-content style="min-height:180px;font-family:ui-monospace,monospace;font-size:13px" placeholder="' + t('התוכן יופיע כאן… אפשר גם לכתוב ידנית ולהוריד.', 'Content will appear here… you can also write it manually and download.') + '"></textarea>') +
      '<div class="lzp-actions"><button type="button" class="lzp-btn" data-dl>⬇ ' + t('הורד קובץ', 'Download file') + '</button>' +
      '<button type="button" class="lzp-btn ghost" data-copy>⧉ ' + t('העתק תוכן', 'Copy content') + '</button></div><div data-err></div>';
    const $ = s => body.querySelector(s);
    const MIME = { md: 'text/markdown', txt: 'text/plain', html: 'text/html', csv: 'text/csv', json: 'application/json', js: 'text/javascript', py: 'text/x-python', css: 'text/css' };
    let serverBlob = null, serverName = '';
    $('[data-go]').addEventListener('click', async ev => {
      const prompt = $('[data-prompt]').value.trim(); if (!prompt) { toast(t('תארו את הקובץ', 'Describe the file')); return; }
      const type = $('[data-type]').value;
      busy(ev.currentTarget, true, t('יוצר…', 'Creating…')); showErr(panel, ''); serverBlob = null;
      try {
        const j = await api('/api/power/file', {
          action: 'create', prompt, type, format: type, ext: type,
          filename: ($('[data-name]').value.trim() || 'lokizenith-file') + '.' + type, lang,
        }, t('יצירת קובץ', 'Create file'));
        const d = unwrap(j);
        if (d.base64) {
          const bin = atob(d.base64), bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          serverBlob = new Blob([bytes], { type: d.mime || d.contentType || 'application/octet-stream' });
          serverName = d.filename || d.name || '';
          $('[data-content]').value = t('(קובץ בינארי מוכן להורדה: ', '(Binary file ready to download: ') + (serverName || type) + ')';
        } else {
          const content = (typeof d.content === 'string' && d.content) || (typeof d.html === 'string' && d.html) || pickText(j);
          if (!content) throw new Error(t('לא התקבל תוכן קובץ מהשרת.', 'No file content came back from the server.'));
          $('[data-content]').value = content;
          if (d.filename || d.name) $('[data-name]').value = String(d.filename || d.name).replace(/\.[^.]+$/, '');
        }
        toast(t('הקובץ מוכן', 'File ready'));
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
    $('[data-dl]').addEventListener('click', () => {
      const type = $('[data-type]').value;
      const name = serverName || (($('[data-name]').value.trim() || 'lokizenith-file').replace(/[^\w\- ]+/g, '').trim() || 'lokizenith-file') + '.' + type;
      if (serverBlob) { download(name, serverBlob); return; }
      const content = $('[data-content]').value;
      if (!content.trim()) { toast(t('אין תוכן להורדה עדיין', 'Nothing to download yet')); return; }
      download(name, content, (MIME[type] || 'text/plain') + ';charset=utf-8');
    });
    $('[data-copy]').addEventListener('click', () => copyText($('[data-content]').value));
  };

  /* 41 — integrations */
  PANELS.integrations = (body, panel) => {
    body.innerHTML = '<div class="lzp-list" data-list><p class="lzp-note"><span class="lzp-spin"></span> ' + t('טוען חיבורים…', 'Loading integrations…') + '</p></div>' +
      '<div class="lzp-actions"><button type="button" class="lzp-btn ghost" data-refresh>↻ ' + t('רענן', 'Refresh') + '</button></div><div data-err></div>';
    const $ = s => body.querySelector(s);
    const FALLBACK = ['Google Drive', 'Gmail', 'Google Calendar', 'GitHub', 'Slack', 'Notion', 'Dropbox', 'Telegram', 'WhatsApp', 'Zapier'];
    function draw(list, fromServer) {
      $('[data-list]').innerHTML =
        (fromServer ? '' : '<p class="lzp-note">' + t('השרת לא החזיר רשימת חיבורים — מוצגת רשימה כללית, והחיבור ינסה דרך השרת.', 'The server returned no integration list — showing a general list; connecting still goes through the server.') + '</p>') +
        list.map(app => {
          const id = app.id || app.slug || app.name;
          const connected = !!(app.connected || app.status === 'connected' || app.linked);
          return '<div class="lzp-item"><span class="lzp-ico" style="width:40px;height:40px;font-size:18px">' + esc(app.icon || '🔌') + '</span>' +
            '<div class="grow"><b>' + esc(app.name || id) + '</b><div class="meta">' +
            esc(app.description || app.desc || '') + (app.account ? ' · ' + esc(app.account) : '') + '</div></div>' +
            '<span class="lzp-chip' + (connected ? '' : ' bad') + '"><span class="d"></span>' + (connected ? t('מחובר', 'Connected') : t('לא מחובר', 'Not connected')) + '</span>' +
            (app.url || app.connectUrl
              ? '<a class="lzp-btn small" href="' + esc(app.url || app.connectUrl) + '" target="_blank" rel="noopener noreferrer">' + (connected ? t('נהל', 'Manage') : t('חבר', 'Connect')) + '</a>'
              : '<button type="button" class="lzp-btn small' + (connected ? ' ghost' : '') + '" data-toggle="' + esc(id) + '" data-on="' + (connected ? '1' : '') + '">' + (connected ? t('נתק', 'Disconnect') : t('חבר', 'Connect')) + '</button>') +
            '</div>';
        }).join('');
      $('[data-list]').querySelectorAll('[data-toggle]').forEach(b => b.addEventListener('click', async () => {
        busy(b, true);
        try {
          const j = await api('/api/power/integrations', { action: b.dataset.on ? 'disconnect' : 'connect', id: b.dataset.toggle, app: b.dataset.toggle }, t('חיבור אפליקציה', 'App integration'));
          const d = unwrap(j);
          const url = d.url || d.connectUrl || d.authUrl || j.url || '';
          if (url) window.open(url, '_blank', 'noopener');
          else toast(b.dataset.on ? t('נותק', 'Disconnected') : t('החיבור התחיל — השלימו בחלון שנפתח או רעננו', 'Connection started — finish in the opened window or refresh'));
          load().catch(() => {});
        } catch (e) { showErr(panel, e); } finally { busy(b, false); }
      }));
    }
    async function load() {
      const j = await apiRaw('/api/power/integrations');
      const list = pickList(j, ['integrations', 'apps', 'items', 'connections']);
      draw(list.length ? list : FALLBACK.map(name => ({ name })), list.length > 0);
    }
    $('[data-refresh]').addEventListener('click', async ev => { busy(ev.currentTarget, true); try { await load(); } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); } });
    load().catch(e => { draw(FALLBACK.map(name => ({ name })), false); showErr(panel, e); });
  };

  /* 49 — offline */
  PANELS.offline = (body, panel) => {
    const cached = lsGet('lz.power.stateCache', null);
    body.innerHTML =
      '<div class="lzp-kv">' +
        '<div class="cell"><div class="v" data-conn>' + (navigator.onLine ? '🟢' : '⚪') + '</div><div class="k">' + (navigator.onLine ? t('מחובר לרשת', 'Online') : t('אופליין', 'Offline')) + '</div></div>' +
        '<div class="cell"><div class="v" data-qcount>' + queue().length + '</div><div class="k">' + t('פעולות בתור', 'Queued actions') + '</div></div>' +
        '<div class="cell"><div class="v" data-cache>…</div><div class="k">' + t('מטמון דפדפן', 'Browser cache') + '</div></div>' +
        '<div class="cell"><div class="v">' + (cached ? new Date(cached.at).toLocaleTimeString() : '—') + '</div><div class="k">' + t('מצב שרת אחרון שנשמר', 'Last cached server state') + '</div></div>' +
      '</div>' +
      field(t('פעולה לתור (תישלח כשהרשת תחזור)', 'Queue an action (sent when back online)'),
        '<textarea data-note style="min-height:72px" placeholder="' + t('למשל: תזכורת / הערה לשמירה בזיכרון…', 'e.g. A reminder / note to save to memory…') + '"></textarea>') +
      '<div class="lzp-actions">' +
        '<button type="button" class="lzp-btn" data-queue>＋ ' + t('הוסף לתור', 'Add to queue') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-sync>↻ ' + t('סנכרן עכשיו', 'Sync now') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-cache-state>💾 ' + t('שמור מצב שרת למטמון', 'Cache server state') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-clear-q>' + t('נקה תור', 'Clear queue') + '</button>' +
      '</div><div class="lzp-list" data-list></div><div data-err></div>' +
      '<p class="lzp-note">' + t('פעולות מכל כלי ה־Power שנכשלות בלי רשת נכנסות לתור הזה אוטומטית ומסתנכרנות בחזרה לרשת.', 'Power actions that fail without network join this queue automatically and sync when you are back online.') + '</p>';
    const $ = s => body.querySelector(s);
    function drawQueue() {
      const q = queue();
      $('[data-qcount]').textContent = q.length;
      $('[data-list]').innerHTML = q.length ? q.map(item =>
        '<div class="lzp-item"><div class="grow"><b>' + esc(item.label) + '</b><div class="meta">' +
        esc(item.path) + ' · ' + new Date(item.at).toLocaleString() + '</div></div>' +
        '<button type="button" class="lzp-btn ghost small" data-del="' + esc(item.id) + '">' + t('הסר', 'Remove') + '</button></div>').join('')
        : '<p class="lzp-note">' + t('התור ריק — הכל מסונכרן.', 'Queue is empty — everything is synced.') + '</p>';
      $('[data-list]').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
        lsSet(QKEY, queue().filter(x => x.id !== b.dataset.del)); updateFab(); drawQueue();
      }));
    }
    (async () => {
      try {
        let label = '—';
        if (navigator.storage && navigator.storage.estimate) {
          const est = await navigator.storage.estimate();
          if (est.usage != null) label = (est.usage / 1048576).toFixed(1) + ' MB';
        }
        if (window.caches) {
          const keys = await caches.keys();
          label += ' · ' + keys.length + ' ' + t('מטמונים', 'caches');
        }
        $('[data-cache]').textContent = label;
      } catch (_) { $('[data-cache]').textContent = '—'; }
    })();
    $('[data-queue]').addEventListener('click', () => {
      const note = $('[data-note]').value.trim(); if (!note) { toast(t('כתבו פעולה', 'Write an action')); return; }
      queuePush('/api/power/memory', { action: 'add', text: note, fact: note, content: note, source: 'offline-queue' }, t('הערת אופליין: ', 'Offline note: ') + note.slice(0, 40));
      $('[data-note]').value = ''; drawQueue();
      toast(navigator.onLine ? t('נוסף לתור — לחצו סנכרון', 'Queued — tap Sync') : t('נשמר בתור עד לחזרת הרשת', 'Queued until back online'));
    });
    $('[data-sync]').addEventListener('click', async ev => {
      if (!navigator.onLine) { showErr(panel, new Error(t('עדיין אופליין — הסנכרון יקרה אוטומטית כשהרשת תחזור.', 'Still offline — sync will happen automatically when back online.'))); return; }
      busy(ev.currentTarget, true, t('מסנכרן…', 'Syncing…'));
      try {
        const r = await syncQueue();
        drawQueue();
        toast(t('סונכרנו ' + r.done + ', נשארו ' + r.left, 'Synced ' + r.done + ', ' + r.left + ' left'));
      } catch (e) { showErr(panel, e); } finally { busy(ev.currentTarget, false); }
    });
    $('[data-cache-state]').addEventListener('click', async ev => {
      busy(ev.currentTarget, true);
      try { await loadState(); toast(stateErr ? t('השרת לא ענה — נשמר המצב הקודם', 'Server did not answer — kept previous state') : t('מצב השרת נשמר במטמון', 'Server state cached')); render(); }
      finally { busy(ev.currentTarget, false); }
    });
    $('[data-clear-q]').addEventListener('click', () => { lsSet(QKEY, []); updateFab(); drawQueue(); });
    const onNet = () => { if (current && current.slug === 'offline') render(); };
    window.addEventListener('online', onNet); window.addEventListener('offline', onNet);
    onCleanup(() => { window.removeEventListener('online', onNet); window.removeEventListener('offline', onNet); });
    drawQueue();
  };

  /* 50 — phone app + screen share */
  PANELS.phone = (body, panel) => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
    body.innerHTML =
      '<div class="lzp-kv">' +
        '<div class="cell"><div class="v">' + (standalone ? '✓' : '—') + '</div><div class="k">' + t('רץ כאפליקציה מותקנת', 'Running as installed app') + '</div></div>' +
        '<div class="cell"><div class="v">' + screen.width + '×' + screen.height + '</div><div class="k">' + t('מסך', 'Screen') + '</div></div>' +
        '<div class="cell"><div class="v">' + ('ontouchstart' in window ? '✓' : '—') + '</div><div class="k">' + t('מסך מגע', 'Touch') + '</div></div>' +
        '<div class="cell"><div class="v">' + (navigator.onLine ? '🟢' : '⚪') + '</div><div class="k">' + (navigator.onLine ? t('מחובר', 'Online') : t('אופליין', 'Offline')) + '</div></div>' +
      '</div>' +
      '<div class="lzp-actions">' +
        '<button type="button" class="lzp-btn" data-install' + (deferredInstall && !standalone ? '' : ' disabled') + '>📲 ' + t('התקן אפליקציה', 'Install app') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-share>↗ ' + t('שתף את Lokizenith', 'Share Lokizenith') + '</button>' +
      '</div>' +
      '<p class="lzp-note">' + (standalone
        ? t('האפליקציה כבר מותקנת ורצה במסך מלא.', 'The app is already installed and running full-screen.')
        : deferredInstall
          ? t('הדפדפן מוכן להתקנה — לחצו על הכפתור.', 'The browser is ready to install — tap the button.')
          : isIOS
            ? t('ב־iPhone/iPad: כפתור השיתוף בספארי ← "הוסף למסך הבית".', 'On iPhone/iPad: Safari share button → "Add to Home Screen".')
            : t('אם כפתור ההתקנה כבוי: תפריט הדפדפן ← "התקן אפליקציה" / "הוסף למסך הבית".', 'If the install button is disabled: browser menu → "Install app" / "Add to Home screen".')) + '</p>' +
      '<h3 style="margin:22px 0 10px">' + t('בדיקת מצלמה, מיקרופון ומסך', 'Camera, mic & screen test') + '</h3>' +
      '<div class="lzp-actions">' +
        '<button type="button" class="lzp-btn ghost" data-cam>🎥 ' + t('בדוק מצלמה + מיקרופון', 'Test camera + mic') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-screen>🖥️ ' + t('שתף מסך', 'Share screen') + '</button>' +
        '<button type="button" class="lzp-btn ghost" data-stop disabled>⏹ ' + t('עצור', 'Stop') + '</button>' +
      '</div>' +
      '<video class="lzp-video" data-preview autoplay playsinline muted></video>' +
      '<div class="lzp-vlabel" data-preview-label></div><div data-err></div>';
    const $ = s => body.querySelector(s);
    let stream = null;
    const stop = () => {
      if (stream) stream.getTracks().forEach(tr => tr.stop());
      stream = null; $('[data-preview]').srcObject = null;
      $('[data-stop]').disabled = true; $('[data-preview-label]').textContent = '';
    };
    onCleanup(stop);
    $('[data-install]').addEventListener('click', async () => {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      try {
        const choice = await deferredInstall.userChoice;
        toast(choice && choice.outcome === 'accepted' ? t('מתקין…', 'Installing…') : t('ההתקנה בוטלה', 'Install dismissed'));
      } catch (_) {}
      deferredInstall = null; render();
    });
    $('[data-share]').addEventListener('click', async () => {
      const data = { title: 'Lokizenith', text: t('Lokizenith — כלי AI וכלי־על במקום אחד', 'Lokizenith — AI and power tools in one place'), url: location.origin + '/?power=50' };
      if (navigator.share) { try { await navigator.share(data); } catch (_) {} }
      else copyText(data.url);
    });
    async function preview(getter, label) {
      stop();
      try {
        stream = await getter();
        $('[data-preview]').srcObject = stream;
        $('[data-stop]').disabled = false;
        $('[data-preview-label]').textContent = label + ' · ' + stream.getTracks().map(tr => tr.kind + ': ' + (tr.label || '✓')).join(' · ');
        const vt = stream.getVideoTracks()[0];
        if (vt) vt.addEventListener('ended', stop);
      } catch (e) { showErr(panel, new Error(t('הגישה נדחתה או לא נתמכת: ', 'Access denied or unsupported: ') + e.message)); }
    }
    $('[data-cam]').addEventListener('click', () => preview(
      () => navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: true }),
      t('מצלמה + מיקרופון', 'Camera + mic')));
    $('[data-screen]').addEventListener('click', () => preview(
      () => navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }),
      t('מסך משותף', 'Shared screen')));
    $('[data-stop]').addEventListener('click', stop);
  };

  /* ---------- init / export ---------- */
  function init() {
    build();
    const param = new URLSearchParams(location.search).get('power');
    if (param != null && param !== '') open(param);
    if (navigator.onLine && queue().length) syncQueue();
  }
  window.LZPower = {
    open, close,
    toggle: tool => { build(); root.classList.contains('open') && tool == null ? close() : open(tool); },
    tools: TOOLS.map(x => ({ n: x.n, slug: x.slug, he: x.he, en: x.en })),
    syncQueue,
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
