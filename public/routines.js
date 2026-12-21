/* Lokizenith Routines & Schedules (BUI-50) — floating panel, AI task analysis, chat delivery. */
(function(){
  const $ = (s, r=document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const isHe = () => (window.App && App.settings && App.settings().lang === 'he') || document.documentElement.lang === 'he';
  const t = (en, he) => isHe() ? he : en;
  function token(){ try { return localStorage.getItem('lz.authToken') || ''; } catch(_){ return ''; } }
  async function api(path, opts={}){
    const h = { 'Content-Type': 'application/json' };
    const tok = token(); if (tok) h['x-lz-token'] = tok;
    const r = await fetch(path, Object.assign({}, opts, { headers: Object.assign(h, opts.headers || {}) }));
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || j.message || ('HTTP ' + r.status));
    return j;
  }
  const toast = (m, k) => (window.App && App.toast) ? App.toast(m, k) : console.log(m);
  const sfx = (n) => { try { window.LZSfx && LZSfx.play(n); } catch(_){} };
  let tab = 'routines';
  let data = { routines: [], schedules: [] };
  let liveTimer = null;

  const ICON = {
    rt: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/><path d="M12 7v5l3 2"/></svg>',
    sc: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/><circle cx="12" cy="15.5" r="2"/></svg>',
    del: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
    run: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M7 5v14l12-7z"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  };

  function everyLabel(min){
    const h = Math.floor(min/60), m = min % 60;
    const parts = [];
    if (h) parts.push(t(h + (h===1?' hour':' hours'), h===1?'שעה':(h + ' שעות')));
    if (m) parts.push(t(m + ' min', m + ' דק׳'));
    return parts.join(t(' ', ' ו-')) || t('0 min','0 דק׳');
  }
  function fmtWhen(rt){
    if (rt.kind === 'interval') return t('Every ','כל ') + everyLabel(rt.everyMin);
    if (rt.kind === 'once') return fmtDate(rt.runAt);
    const hh = String(rt.hour).padStart(2,'0') + ':' + String(rt.minute).padStart(2,'0');
    return rt.kind === 'weekly' ? t('Weekly at '+hh, 'שבועי ב-'+hh) : t('Daily at '+hh, 'יומי ב-'+hh);
  }
  function fmtDate(ms){
    if (!ms) return '—';
    const d = new Date(ms), now = new Date();
    const same = d.toDateString() === now.toDateString();
    const tm = d.toLocaleTimeString(isHe()?'he-IL':undefined, { hour: '2-digit', minute: '2-digit' });
    if (same) return t('Today ','היום ') + tm;
    const tmr = new Date(now); tmr.setDate(now.getDate()+1);
    if (d.toDateString() === tmr.toDateString()) return t('Tomorrow ','מחר ') + tm;
    return d.toLocaleDateString(isHe()?'he-IL':undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ' · ' + tm;
  }
  function fmtIn(ms){
    const s = Math.max(0, Math.round((ms - Date.now())/1000));
    if (s < 60) return t('in '+s+'s', 'בעוד '+s+' שנ׳');
    const m = Math.floor(s/60); if (m < 60) return t('in '+m+' min', 'בעוד '+m+' דק׳');
    const h = Math.floor(m/60), mm = m % 60; return t('in '+h+'h '+(mm?mm+'m':''), 'בעוד '+h+' שע׳ '+(mm?mm+' דק׳':''));
  }

  /* ---------- main floating panel ---------- */
  function ensurePanel(){
    let m = $('#lzRtPanel'); if (m) return m;
    m = document.createElement('div');
    m.id = 'lzRtPanel'; m.className = 'lzrt-overlay'; m.hidden = true;
    m.innerHTML = `<div class="lzrt-card" role="dialog" aria-modal="true" aria-label="Routines">
      <aside class="lzrt-side">
        <div class="lzrt-brand"><span class="lzrt-orb"></span><b>${esc(t('Automations','אוטומציות'))}</b></div>
        <button type="button" class="lzrt-nav" data-tab="routines">${ICON.rt}<span><b>${esc(t('Routines','רוטינות'))}</b><small>${esc(t('Repeats every few hours','חוזר כל כמה זמן'))}</small></span></button>
        <button type="button" class="lzrt-nav" data-tab="schedule">${ICON.sc}<span><b>${esc(t('Schedule','תזמון'))}</b><small>${esc(t('Runs once, exact time','פעם אחת, בזמן מדויק'))}</small></span></button>
        <p class="lzrt-note">${esc(t('Runs on our servers even when this device is off. Results arrive in your chat.','רץ על השרתים שלנו גם כשהמכשיר כבוי. התוצאות מגיעות לצ׳אט שלך.'))}</p>
      </aside>
      <section class="lzrt-main">
        <header class="lzrt-head"><h2 id="lzRtTitle"></h2>
          <div class="lzrt-head-actions"><button type="button" class="lzrt-plus" id="lzRtPlus" aria-label="New">${ICON.plus}</button><button type="button" class="lzrt-x" data-close aria-label="Close">✕</button></div>
        </header>
        <div class="lzrt-list" id="lzRtList"></div>
      </section>
    </div>`;
    document.body.appendChild(m);
    m.addEventListener('click', (e) => {
      if (e.target === m || e.target.closest('[data-close]')) return close();
      const nb = e.target.closest('.lzrt-nav'); if (nb) { tab = nb.dataset.tab; render(); sfx('menu'); return; }
      if (e.target.closest('#lzRtPlus')) return openCreate(tab);
    });
    m.querySelector('#lzRtList').addEventListener('click', onListClick);
    m.querySelector('#lzRtList').addEventListener('change', onListChange);
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && !m.hidden && !$('#lzRtCreate:not([hidden])')) close(); });
    return m;
  }
  function render(){
    const m = ensurePanel();
    m.querySelectorAll('.lzrt-nav').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    $('#lzRtTitle', m).textContent = tab === 'routines' ? t('Routines','רוטינות') : t('Schedule','תזמון');
    $('#lzRtPlus', m).title = tab === 'routines' ? t('New routine','רוטינה חדשה') : t('Create schedule','צור תזמון');
    const items = tab === 'routines' ? data.routines : data.schedules;
    const list = $('#lzRtList', m);
    if (!items.length) {
      list.innerHTML = `<div class="lzrt-empty"><div class="lzrt-empty-art">${tab==='routines'?ICON.rt:ICON.sc}</div>
        <b>${esc(tab==='routines'?t('No routines yet','עדיין אין רוטינות'):t('Nothing scheduled','אין תזמונים'))}</b>
        <small>${esc(tab==='routines'?t('Tap + to have the AI do something for you every few hours.','לחץ + כדי שה-AI יעשה משהו בשבילך כל כמה זמן.'):t('Tap + to run a task once at an exact date and time.','לחץ + כדי להריץ משימה פעם אחת בתאריך ושעה מדויקים.'))}</small>
        <button type="button" class="lzrt-btn" onclick="LZRoutines.create('${tab}')">${ICON.plus}<span>${esc(tab==='routines'?t('New routine','רוטינה חדשה'):t('Create schedule','צור תזמון'))}</span></button></div>`;
      return;
    }
    list.innerHTML = items.map(rt => `<div class="lzrt-item ${rt.enabled?'on':'off'}" data-id="${esc(rt.id)}">
      <div class="lzrt-item-ic">${rt.kind==='once'?ICON.sc:ICON.rt}</div>
      <div class="lzrt-item-body">
        <b dir="auto">${esc(rt.title)}</b>
        <small class="lzrt-when">${esc(fmtWhen(rt))}</small>
        ${rt.understood?`<small class="lzrt-und" dir="auto">${esc(rt.understood)} ${rt.kind==='interval'?esc(everyLabel(rt.everyMin)):''}</small>`:`<small class="lzrt-und" dir="auto">${esc(String(rt.prompt||'').slice(0,120))}</small>`}
        <small class="lzrt-next" data-next="${rt.enabled?rt.nextRunAt:0}">${rt.enabled? esc(t('Next: ','הבא: ') + fmtDate(rt.nextRunAt)) + ' · <i>' + esc(fmtIn(rt.nextRunAt)) + '</i>' : esc(t('Paused','מושהה'))}</small>
        ${rt.lastError?`<small class="lzrt-err">${esc(rt.lastError)}</small>`:''}
      </div>
      <div class="lzrt-item-act">
        <label class="lzrt-switch" title="${esc(t('On / off','הפעלה / כיבוי'))}"><input type="checkbox" data-act="toggle" ${rt.enabled?'checked':''}><span class="lzrt-track"><span class="lzrt-knob"></span></span></label>
        <button type="button" class="lzrt-ic-btn" data-act="run" title="${esc(t('Run now','הרץ עכשיו'))}">${ICON.run}</button>
        <button type="button" class="lzrt-ic-btn danger" data-act="del" title="${esc(t('Delete','מחק'))}">${ICON.del}</button>
      </div>
    </div>`).join('');
  }
  function tickLive(){
    document.querySelectorAll('#lzRtList .lzrt-next[data-next]').forEach(el => {
      const n = +el.dataset.next; const i = el.querySelector('i'); if (n && i) i.textContent = fmtIn(n);
    });
    const nx = $('#lzRtNextLive'); if (nx && nx.dataset.every) updateCreateNext();
  }
  async function load(){
    const j = await api('/api/routines');
    data = { routines: j.routines || [], schedules: j.schedules || [] };
    render();
  }
  function setData(j){ if (j && (j.routines || j.schedules)) data = { routines: j.routines || [], schedules: j.schedules || [] }; render(); }
  async function onListChange(e){
    const cb = e.target.closest('input[data-act=toggle]'); if (!cb) return;
    const id = cb.closest('.lzrt-item').dataset.id;
    cb.closest('.lzrt-item').classList.toggle('on', cb.checked); cb.closest('.lzrt-item').classList.toggle('off', !cb.checked);
    sfx(cb.checked ? 'done' : 'close');
    try { setTimeout(async () => setData(await api('/api/routines/'+id, { method: 'PATCH', body: JSON.stringify({ enabled: cb.checked }) })), 260); }
    catch(err){ toast(err.message, 'err'); }
  }
  async function onListClick(e){
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const row = btn.closest('.lzrt-item'); const id = row.dataset.id;
    try {
      if (btn.dataset.act === 'del') {
        row.classList.add('leaving'); sfx('close');
        const j = await api('/api/routines/'+id, { method: 'DELETE' });
        setTimeout(() => setData(j), 240);
      } else if (btn.dataset.act === 'run') {
        btn.disabled = true; row.classList.add('running');
        await api('/api/routines/'+id+'/run', { method: 'POST', body: '{}' });
        sfx('done'); toast(t('Done — the result is in your chat.','בוצע — התוצאה בצ׳אט שלך.'));
        await pullInbox(); await load();
      }
    } catch(err){ row.classList.remove('running'); btn.disabled = false; toast(err.message, 'err'); }
  }

  /* ---------- second floating UI: create ---------- */
  function ensureCreate(){
    let c = $('#lzRtCreate'); if (c) return c;
    c = document.createElement('div'); c.id = 'lzRtCreate'; c.className = 'lzrt-overlay lzrt-create-ov'; c.hidden = true;
    document.body.appendChild(c);
    c.addEventListener('click', (e) => { if (e.target === c || e.target.closest('[data-cclose]')) closeCreate(); });
    return c;
  }
  function closeCreate(){ const c = $('#lzRtCreate'); if (c) { c.classList.add('closing'); setTimeout(() => { c.hidden = true; c.classList.remove('closing'); }, 180); } }
  let draft = null;
  function openCreate(kind){
    const c = ensureCreate(); draft = { kind: kind === 'schedule' ? 'once' : 'interval' };
    const isSc = draft.kind === 'once';
    const d = new Date(Date.now() + 60*60*1000); d.setSeconds(0,0);
    const local = new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,16);
    c.innerHTML = `<form class="lzrt-card lzrt-create" id="lzRtForm" autocomplete="off">
      <header class="lzrt-head"><h2>${esc(isSc?t('Create schedule','צור תזמון'):t('New routine','רוטינה חדשה'))}</h2><button type="button" class="lzrt-x" data-cclose aria-label="Close">✕</button></header>
      <label class="lzrt-field"><span>${esc(t('Name','שם'))}</span><input name="title" maxlength="80" required placeholder="${esc(isSc?t('Dentist reminder','תזכורת לרופא שיניים'):t('Crypto watch','מעקב קריפטו'))}"></label>
      <label class="lzrt-field"><span>${esc(t('Task for the AI','משימה ל-AI'))}</span><textarea name="prompt" rows="3" required placeholder="${esc(isSc?t('e.g. Remind me to call mom and suggest what to say','למשל: תזכיר לי להתקשר לאמא ותציע מה להגיד'):t('e.g. Search about the latest AI news','למשל: חפש על חדשות ה-AI האחרונות'))}"></textarea></label>
      ${isSc ? `<label class="lzrt-field"><span>${esc(t('Date & time','תאריך ושעה'))}</span><input type="datetime-local" name="runAt" required value="${local}" min="${new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16)}"></label>
        <div class="lzrt-next-live" id="lzRtNextLive"></div>
        <footer class="lzrt-foot"><button type="button" class="lzrt-btn ghost" data-cclose>${esc(t('Cancel','ביטול'))}</button><button type="submit" class="lzrt-btn">${esc(t('Create schedule','צור תזמון'))}</button></footer>`
      : `<div id="lzRtStage"><footer class="lzrt-foot"><button type="button" class="lzrt-btn ghost" data-cclose>${esc(t('Cancel','ביטול'))}</button><button type="submit" class="lzrt-btn" id="lzRtAnalyzeBtn">✦ <span>${esc(t('Analyze task','נתח משימה'))}</span></button></footer></div>`}
    </form>`;
    c.hidden = false; sfx('menu');
    const f = $('#lzRtForm', c);
    setTimeout(() => f.title.focus(), 60);
    if (isSc) {
      const upd = () => { const v = f.runAt.value; const ms = v ? new Date(v).getTime() : 0; $('#lzRtNextLive').innerHTML = ms ? `<span class="lzrt-pulse"></span>${esc(t('Will run ','ירוץ '))}<b>${esc(fmtDate(ms))}</b> · ${esc(fmtIn(ms))}` : ''; };
      f.runAt.addEventListener('input', upd); upd();
      f.onsubmit = async (e) => {
        e.preventDefault();
        const ms = new Date(f.runAt.value).getTime();
        if (!ms || ms < Date.now()) return toast(t('Pick a time in the future.','בחר זמן עתידי.'), 'err');
        await doCreate({ kind: 'once', title: f.title.value, prompt: f.prompt.value, runAt: ms, ...quick(f.prompt.value) });
      };
    } else {
      f.onsubmit = async (e) => { e.preventDefault(); if (draft.analysis) return doCreateRoutine(f); await analyze(f); };
      f.prompt.addEventListener('input', () => { if (draft.analysis) { draft.analysis = null; $('#lzRtStage').innerHTML = `<footer class="lzrt-foot"><button type="button" class="lzrt-btn ghost" data-cclose>${esc(t('Cancel','ביטול'))}</button><button type="submit" class="lzrt-btn">✦ <span>${esc(t('Analyze task','נתח משימה'))}</span></button></footer>`; } });
    }
  }
  function quick(p){ const s = String(p||''); return { needsWeb: /search|news|price|weather|latest|חפש|חדשות|מחיר|מזג|עדכנ/i.test(s) }; }
  async function analyze(f){
    const stage = $('#lzRtStage');
    stage.innerHTML = `<div class="lzrt-analyzing"><div class="lzrt-neural">${'<i></i>'.repeat(9)}</div><div><b>${esc(t('Analyzing your routine…','מנתח את הרוטינה…'))}</b><small class="lzrt-shimmer">${esc(t('Understanding the task and the best interval','מבין את המשימה ואת התדירות המתאימה'))}</small></div></div>`;
    const t0 = Date.now();
    let a;
    try { const j = await api('/api/routines/analyze', { method: 'POST', body: JSON.stringify({ title: f.title.value, prompt: f.prompt.value }) }); a = j.analysis; }
    catch(err){ toast(err.message, 'err'); a = { understood: (isHe()?'לבצע: ':'To ') + f.prompt.value + (isHe()?' כל':' every'), hours: 1, minutes: 0, needsWeb: false, action: 'do' }; }
    const wait = Math.max(0, 650 - (Date.now() - t0)); await new Promise(r => setTimeout(r, wait));
    draft.analysis = a;
    stage.innerHTML = `<div class="lzrt-understood">
        <small>${esc(t('Got it — here is what I understood:','הבנתי — זה מה שאעשה:'))}</small>
        <div class="lzrt-phrase" dir="auto">${esc(String(a.understood||'').toUpperCase().replace(/\s+(EVERY|כל)\s*$/i,''))} <em>${esc(t('EVERY','כל'))}</em></div>
        <div class="lzrt-every">
          <label><input type="number" name="hours" min="0" max="24" value="${+a.hours||0}" inputmode="numeric"><span>${esc(t('hours','שעות'))}</span></label>
          <label><input type="number" name="minutes" min="0" max="59" value="${+a.minutes||0}" inputmode="numeric"><span>${esc(t('minutes','דקות'))}</span></label>
        </div>
        <div class="lzrt-next-live" id="lzRtNextLive" data-every="1"></div>
      </div>
      <footer class="lzrt-foot"><button type="button" class="lzrt-btn ghost" data-cclose>${esc(t('Cancel','ביטול'))}</button><button type="submit" class="lzrt-btn">${esc(t('Create','צור'))}</button></footer>`;
    sfx('done');
    ['hours','minutes'].forEach(n => f[n].addEventListener('input', updateCreateNext));
    updateCreateNext();
  }
  function everyFromForm(){
    const f = $('#lzRtForm'); if (!f || !f.hours) return 0;
    let h = Math.max(0, Math.min(24, Math.floor(+f.hours.value || 0))); let m = Math.max(0, Math.min(59, Math.floor(+f.minutes.value || 0)));
    if (h === 24) m = 0;
    return h*60 + m;
  }
  function updateCreateNext(){
    const el = $('#lzRtNextLive'); if (!el) return;
    const ev = everyFromForm();
    if (ev < 5) { el.innerHTML = `<span class="lzrt-warn">${esc(t('Minimum is 5 minutes','המינימום הוא 5 דקות'))}</span>`; return; }
    if (ev > 1440) { el.innerHTML = `<span class="lzrt-warn">${esc(t('Maximum is 24 hours','המקסימום הוא 24 שעות'))}</span>`; return; }
    const next = Date.now() + ev*60000;
    el.innerHTML = `<span class="lzrt-pulse"></span>${esc(t('Next run ','הריצה הבאה '))}<b>${esc(fmtDate(next))}</b> · ${esc(t('then every ','ואז כל '))}${esc(everyLabel(ev))}`;
  }
  async function doCreateRoutine(f){
    const ev = everyFromForm();
    if (ev < 5 || ev > 1440) return toast(t('Pick between 5 minutes and 24 hours.','בחר בין 5 דקות ל-24 שעות.'), 'err');
    const a = draft.analysis || {};
    await doCreate({ kind: 'interval', title: f.title.value, prompt: f.prompt.value, everyHours: Math.floor(ev/60), everyMinutes: ev%60, understood: a.understood, action: a.action, needsWeb: !!a.needsWeb });
  }
  async function doCreate(body){
    try {
      const j = await api('/api/routines', { method: 'POST', body: JSON.stringify(body) });
      sfx('saved'); closeCreate();
      tab = body.kind === 'once' ? 'schedule' : 'routines';
      setData(j);
      const row = document.querySelector(`#lzRtList .lzrt-item[data-id="${j.routine.id}"]`); if (row) row.classList.add('fresh');
    } catch(err){ toast(err.message, 'err'); }
  }

  /* ---------- unread badge (results that ran on the server while you were away) ---------- */
  function unread(){ try { return Number(localStorage.getItem('lz.rtUnread') || 0) || 0; } catch(_){ return 0; } }
  function setUnread(n){
    try { localStorage.setItem('lz.rtUnread', String(Math.max(0, n))); } catch(_){}
    const btn = document.getElementById('openRoutinesNav'); if (!btn) return;
    let b = btn.querySelector('.lzrt-badge');
    if (!b) { b = document.createElement('span'); b.className = 'lzrt-badge'; b.setAttribute('aria-live', 'polite'); btn.appendChild(b); }
    b.textContent = n > 9 ? '9+' : String(n); b.hidden = !(n > 0);
    b.title = t(n + ' new routine results', n + ' תוצאות רוטינה חדשות');
  }
  function openFeed(){
    const st = window.App && App.state; if (!st) return false;
    const conv = st.convs.find(c => c && (c.routinesFeed || (c.messages||[]).some(m => String(m.id||'').startsWith('rtm_'))));
    if (!conv || !App.selectConv) return false;
    App.selectConv(conv.id); setUnread(0); return true;
  }
  setTimeout(() => setUnread(unread()), 500);
  setInterval(() => { const st = window.App && App.state; if (st && st.current && st.current.routinesFeed && unread()) setUnread(0); }, 1500);

  /* ---------- delivery into chat ---------- */
  let pulling = false;
  async function pullInbox(){
    if (pulling || !token() || !window.App || !App.state) return;
    pulling = true;
    try {
      const j = await api('/api/routines/inbox');
      const items = j.items || [];
      if (!items.length) return;
      const st = App.state;
      let conv = st.convs.find(c => c && (c.routinesFeed || (c.messages||[]).some(m => String(m.id||'').startsWith('rtm_'))));
      const msgs = items.map(d => ({ id: 'rtm_' + d.id, role: 'assistant', ts: d.ts, routine: { id: d.routineId, title: d.title, kind: d.kind },
        content: `**${d.kind === 'once' ? '⏰' : '🔁'} ${String(d.title).replace(/\*/g,'')}** · ${new Date(d.ts).toLocaleString(isHe()?'he-IL':undefined, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}\n\n` + (d.error ? `⚠️ ${d.error}` : d.text) }));
      if (!conv) { conv = App.addConversation(t('Routines','רוטינות'), []); conv.routinesFeed = true; }
      const have = new Set(conv.messages.map(m => m.id));
      msgs.forEach(m => { if (!have.has(m.id)) conv.messages.push(m); });
      conv.updated = Date.now();
      App.persist(conv); App.renderHistory && App.renderHistory();
      if (st.current === conv) App.renderMessages && App.renderMessages(true);
      // BUI-50: results that ran while the site was closed get an unread badge until the Routines chat is opened.
      if (st.current !== conv || document.hidden) { setUnread(unread() + msgs.length); }
      await api('/api/routines/inbox/ack', { method: 'POST', body: JSON.stringify({ ids: items.map(d => d.id) }) });
      const last = items[items.length-1];
      toast((last.kind === 'once' ? '⏰ ' : '🔁 ') + last.title + ' — ' + t('result is in your Routines chat','התוצאה בצ׳אט הרוטינות'));
      try { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification(last.title, { body: String(last.text || last.error || '').slice(0, 140), icon: '/favicon.ico' }); } catch(_){}
    } catch(_){ } finally { pulling = false; }
  }
  setInterval(pullInbox, 30000);
  setTimeout(pullInbox, 1500);
  addEventListener('focus', pullInbox);

  async function open(which){
    if (!token()) { toast(t('Sign in to use routines.','התחבר כדי להשתמש ברוטינות.'), 'err'); return; }
    if (which) tab = which;
    const m = ensurePanel(); m.hidden = false; render();
    $('#lzRtList', m).innerHTML = '<div class="lzrt-loading">' + '<i></i>'.repeat(3) + '</div>';
    sfx('menu');
    try { await load(); } catch(err){ $('#lzRtList', m).textContent = err.message; }
    clearInterval(liveTimer); liveTimer = setInterval(tickLive, 1000);
    try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch(_){}
  }
  function close(){ const m = $('#lzRtPanel'); if (m) { m.classList.add('closing'); setTimeout(() => { m.hidden = true; m.classList.remove('closing'); }, 180); } clearInterval(liveTimer); }
  window.LZRoutines = { open, close, create: openCreate, pullInbox };

  // Sidebar button — visible to signed-in users.
  function wire(){
    const btn = document.getElementById('openRoutinesNav'); if (!btn) return;
    btn.onclick = () => { if (unread() > 0 && openFeed()) { toast(t('Here is what your routines did while you were away.','זה מה שהרוטינות שלך עשו בזמן שלא היית.')); return; } open(); if (innerWidth < 900) { const sb = null; document.body.classList.remove('sb-open'); } };
    const sync = () => { btn.hidden = false; btn.removeAttribute('hidden'); btn.classList.toggle('lz-needs-signin', !token()); }; // BUI-50: always in the sidebar
    sync(); new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    addEventListener('storage', sync); setInterval(sync, 3000);
    const h = location.hash.slice(1); if (h === 'routines' || h === 'schedule') setTimeout(() => open(h === 'schedule' ? 'schedule' : 'routines'), 600);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
  addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h === 'routines' || h === 'schedule') open(h === 'schedule' ? 'schedule' : 'routines'); });
})();
