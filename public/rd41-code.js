/* LokiCode (RD41): a Codex-style coding agent. Replaces the old LokiCode studio and its system.
 * Environments (sidebar) -> Tasks -> task thread with code windows (copy, download, run, check), Ask / Code modes, follow-ups, version diffs, download all as .zip. */
(function(){
  'use strict';
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const S = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const IC = {
    env: S('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="m7.5 10 2.5 2-2.5 2M12.5 14.5h4"/>'), plus: S('<path d="M12 5v14M5 12h14"/>'),
    send: S('<path d="M12 19V6M6.5 11.5 12 6l5.5 5.5"/>'), stop: S('<rect x="7" y="7" width="10" height="10" rx="2"/>'), done: S('<path d="M5 12.5 9.5 17 19 7.5"/>'), fail: S('<path d="M12 8v5M12 16.5h.01"/><circle cx="12" cy="12" r="8.5"/>'),
    spin: S('<path d="M12 3.5a8.5 8.5 0 1 1-8.5 8.5"/>'), trash: S('<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>'), edit: S('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
    copy: S('<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>'), dl: S('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>'),
    run: S('<path d="M7 5v14l12-7z"/>'), shield: S('<path d="M12 3 5 6v5.5c0 4.5 3 8 7 9.5 4-1.5 7-5 7-9.5V6z"/><path d="m9 12 2 2 4-4"/>'), wrap: S('<path d="M4 6h16M4 12h12a3 3 0 0 1 0 6h-4M4 18h5"/><path d="m13 16-2 2 2 2"/>'),
    back: S('<path d="M15 5l-7 7 7 7"/>'), file: S('<path d="M14 3.5H7.5A2 2 0 0 0 5.5 5.5v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5"/>'), zip: S('<path d="M6 3.5h9l4 4v13H6z"/><path d="M11 3.5v2h2v2h-2v2h2v2h-2"/>'),
    ask: S('<path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V16.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5z"/>'), code: S('<path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"/>'),
    attach: S('<path d="M8 12.5 14.2 6.3a3 3 0 0 1 4.2 4.2l-8 8a5 5 0 0 1-7.1-7.1l7.4-7.4"/>'),
    plan: S('<path d="M8 6h12M8 12h12M8 18h8"/><circle cx="4.5" cy="6" r="1.2"/><circle cx="4.5" cy="12" r="1.2"/><circle cx="4.5" cy="18" r="1.2"/>'),
    branch: S('<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 8v8M18 10c0 4-6 3-10 6"/>'), clock: S('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'), img: S('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5"/>')
  };
  const FENCE = String.fromCharCode(96).repeat(3);
  const KEY = 'lz.rd41.envs', CUR = 'lz.rd41.env', DELKEY = 'lz.rd41.envDeleted';
  const deletedEnvs = () => { try { return JSON.parse(localStorage.getItem(DELKEY) || '{}') || {}; } catch(_){ return {}; } };
  const LANGS = { lsl: 'LSL', ossl: 'OSSL', py: 'Python', js: 'JavaScript', mjs: 'JavaScript', ts: 'TypeScript', tsx: 'TSX', jsx: 'JSX', html: 'HTML', css: 'CSS', json: 'JSON', java: 'Java', c: 'C', h: 'C', cpp: 'C++', hpp: 'C++', cs: 'C#', go: 'Go', rs: 'Rust', rb: 'Ruby', php: 'PHP', sh: 'Shell', bat: 'Batch', ps1: 'PowerShell', sql: 'SQL', md: 'Markdown', txt: 'Text', xml: 'XML', yml: 'YAML', yaml: 'YAML', toml: 'TOML', ini: 'INI', csv: 'CSV', svg: 'SVG', m: 'MATLAB', kt: 'Kotlin', swift: 'Swift', lua: 'Lua', dart: 'Dart', vue: 'Vue', dae: 'Collada', obj: 'OBJ', ino: 'Arduino', r: 'R', pl: 'Perl', scala: 'Scala', gd: 'GDScript', ini2: 'Config' };
  const VERIFY = { lsl: 'lsl', ossl: 'lsl', py: 'python', js: 'javascript', mjs: 'javascript', ts: 'typescript', java: 'java', cpp: 'cpp', cs: 'csharp', go: 'go', rs: 'rust', html: 'html', m: 'matlab' };
  const RUN = { py: 'python', js: 'javascript', mjs: 'javascript', ts: 'typescript', java: 'java', cpp: 'cpp', c: 'cpp', cs: 'csharp', go: 'go', rs: 'rust' };
  const MIME = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', xml: 'application/xml', dae: 'model/vnd.collada+xml', csv: 'text/csv', md: 'text/markdown' };
  const extOf = p => { const m = String(p).toLowerCase().match(/\.([a-z0-9]+)$/); return m ? m[1] : 'txt'; };
  const now = () => Date.now();
  const uid = () => Math.random().toString(36).slice(2, 9) + now().toString(36).slice(-3);
  const ago = ts => { const m = Math.round((now() - ts) / 60000); return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };
  let envs = []; try { envs = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch(_){}
  envs = envs.filter(e => e && e.id && !deletedEnvs()[e.id]).map(e => Object.assign({ tasks: [], images: [] }, e, { tasks: (e.tasks || []).filter(t => t && t.id && Array.isArray(t.thread)), images: (e.images || []).filter(x => x && x.id && x.dataUrl).slice(-8) }));
  /* stale running state (reload/crash) must never stay 'Reading the task' */
  envs.forEach(e=>e.tasks.forEach(t=>{let changed=false;t.thread.forEach(m=>{if(m.role==='assistant'&&m.status==='running'){m.status=(m.content||(m.files||[]).length)?'done':'failed';if(m.status==='failed')m.error=m.error||'Interrupted.';m.log=(m.log||[]).concat(m.status==='done'?['Done']:[]);changed=true;}});if(t.status==='running'&&changed)t.status=t.thread.some(m=>m.status==='done')?'done':'failed';}));
  function save(){ try { localStorage.setItem(KEY, JSON.stringify(envs.slice(0, 30))); } catch(_){ envs.forEach(e => { e.tasks = e.tasks.slice(0, 10); if (e.images) e.images = e.images.slice(-3); }); try { localStorage.setItem(KEY, JSON.stringify(envs)); } catch(__){ envs.forEach(e => { if (e.images) e.images = e.images.slice(-1); }); try { localStorage.setItem(KEY, JSON.stringify(envs)); } catch(___){} } } }
  function ensure(){ if (!envs.length){ envs.push({ id: 'env' + uid(), name: 'My environment', created: now(), tasks: [] }); save(); localStorage.setItem(CUR, envs[0].id); } }
  const env = () => { ensure(); return envs.find(e => e.id === localStorage.getItem(CUR)) || envs[0]; };
  const V = { task: null, mode: 'code', busy: false, ctl: null, wrap: false };
  const isAdmin = () => { try { return !!(window.LZRD41 && LZRD41.isAdmin && LZRD41.isAdmin()); } catch(_){ return false; } };
  const ultronOK = () => isAdmin() || !window.rd41Live || !!rd41Live.ultronOpen; // open to everyone by default; admin lock arrives via rd41Live
  // Ultron 4.1 is the DEFAULT in LokiCode; only an explicit Stark pick overrides.
  const model = () => { const c = localStorage.getItem('lz.rd41.lcModel'); if (c === 'vision') return isAdmin() ? 'vision' : 'ultron'; return (c === 'stark' || !ultronOK()) ? 'stark' : 'ultron'; };
  const INTEL = [['low','Low'],['medium','Medium'],['high','High'],['extra-high','Extra High'],['ultra','Ultra']];
  const SPEEDS = [['normal','Normal'],['fast','Fast'],['turbo','Turbo']];
  const intel = () => localStorage.getItem('lz.vision.intelligence') || 'medium';
  const speed = () => localStorage.getItem('lz.vision.speed') || 'normal';
  const modelName = () => model() === 'vision' ? 'Vision 4.2' : model() === 'ultron' ? 'Ultron 4.1' : 'Lokizen 4.0 Stark';
  function openModelMenu(anchor){
    document.querySelector('.lc2-mmenu')?.remove();
    const menu = document.createElement('div'); menu.className = 'lc2-mmenu'; menu.setAttribute('role','dialog'); menu.setAttribute('aria-label','Model, intelligence and speed');
    const row = (label, val, sub) => '<button type="button" class="lc2-mm-row" data-mm="' + label + '"><span class="lc2-mm-back">‹</span><span class="lc2-mm-txt"><b>' + label + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</span><span class="lc2-mm-val">' + val + '</span></button>';
    const render = (view) => {
      if (view === 'intel') menu.innerHTML = '<div class="lc2-mm-h">Intelligence</div>' + INTEL.map(([id,n]) => '<button type="button" class="lc2-mm-opt" data-intel="' + id + '"><span class="lc2-mm-check">' + (intel()===id?'✓':'') + '</span>' + n + '</button>').join('');
      else if (view === 'speed') menu.innerHTML = '<div class="lc2-mm-h">Speed</div>' + SPEEDS.map(([id,n]) => '<button type="button" class="lc2-mm-opt" data-speed="' + id + '"><span class="lc2-mm-check">' + (speed()===id?'✓':'') + '</span>' + n + '</button>').join('');
      else if (view === 'model') menu.innerHTML = '<div class="lc2-mm-h">Model</div>' +
        [['stark','Lokizen 4.0 Stark',''],['ultron','Ultron 4.1', ultronOK()?'Default':'Locked'],['vision','Vision 4.2', isAdmin()?'Coming soon · Admin':'Coming soon · Locked']].map(([id,n,tag]) =>
          '<button type="button" class="lc2-mm-opt" data-model="' + id + '"><span class="lc2-mm-check">' + (model()===id?'✓':'') + '</span><span>' + n + (tag?' <em>' + tag + '</em>':'') + '</span></button>').join('');
      else menu.innerHTML = '<div class="lc2-mm-h">Intelligence</div>' + INTEL.map(([id,n]) => '<button type="button" class="lc2-mm-opt" data-intel="' + id + '"><span class="lc2-mm-check">' + (intel()===id?'✓':'') + '</span>' + n + '</button>').join('') +
        '<div class="lc2-mm-sep"></div>' + row('Model', modelName(), '') + row('Speed', SPEEDS.find(x=>x[0]===speed())[1], '');
      menu.querySelectorAll('[data-mm]').forEach(b => b.onclick = e => { e.stopPropagation(); render(b.dataset.mm.toLowerCase()); });
      menu.querySelectorAll('[data-intel]').forEach(b => b.onclick = e => { e.stopPropagation(); localStorage.setItem('lz.vision.intelligence', b.dataset.intel); render('main'); paint(); });
      menu.querySelectorAll('[data-speed]').forEach(b => b.onclick = e => { e.stopPropagation(); localStorage.setItem('lz.vision.speed', b.dataset.speed); render('main'); paint(); });
      menu.querySelectorAll('[data-model]').forEach(b => b.onclick = e => { e.stopPropagation(); const id = b.dataset.model;
        if (id === 'vision' && !isAdmin()){ toast('Vision 4.2 is Coming soon — admin preview only'); return; }
        if (id === 'ultron' && !ultronOK()){ toast('Ultron 4.1 is locked by the admin right now'); return; }
        localStorage.setItem('lz.rd41.lcModel', id); menu.remove(); paint(); });
    };
    render('main');
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(innerWidth - 300, r.left)) + 'px';
    menu.style.top = Math.min(innerHeight - 430, r.bottom + 8) + 'px';
    setTimeout(() => document.addEventListener('click', function h(e){ if (!menu.contains(e.target)){ menu.remove(); document.removeEventListener('click', h); } }), 0);
  }

  const SYS = [
    'You are LokiCode, a Codex-style autonomous coding agent inside Lokizenith. You are NOT a chat assistant: you do engineering tasks and deliver working files.',
    'Work like a senior engineer: understand the task, make a short plan, then write complete, runnable files. Never leave TODOs, placeholders or "rest of code here".',
    'You can create ANY kind of file from scratch: source code in any language, HTML/CSS/JS sites, JSON, CSV, Markdown docs, SVG, XML, shell scripts, config files, Collada .dae, and so on.',
    'OUTPUT FORMAT (strict). First a line "PLAN:" followed by 1-5 short bullet lines. Then every file as:',
    '### FILE: relative/path/name.ext', FENCE + '<lang>', '<complete file content>', FENCE,
    'Finally a line "SUMMARY:" with 1-3 sentences on what you built and how to use or test it.',
    'IMAGES: when a visual asset would genuinely help the task (hero image, mockup, logo, icon, texture, illustration) or the user asks for a picture, emit a line of its own, exactly: IMAGE: <one detailed image prompt>. Place IMAGE lines mid-task where the image belongs (after PLAN, between files, or before SUMMARY) - never inside a code fence and never as a ### FILE. At most 3 per reply. The app generates each one, shows it inline in the thread and attaches it to this environment; never invent image URLs or markdown image syntax. If code needs the asset, reference it by a sensible file name and say so in SUMMARY.',
    'When the user continues a task, output the COMPLETE updated version of every file you change (same path), and only the files you change.',
    'LSL and OpenSimulator expert: write valid Linden Scripting Language for Second Life and OpenSimulator. Use only real LSL functions/events/constants; OSSL os* functions only when the user targets OpenSimulator and mention region permission requirements. Always include a default state, respect simulator-specific memory limits, avoid busy loops, use timers and listen handles responsibly (llListenRemove), check permissions (llRequestPermissions + run_time_permissions), validate chat input, and never write griefing, spam, self-replicating, data-harvesting or permission-abusing scripts. Prefer .lsl file extension (or .ossl for OSSL-specific).',
    'Safety: refuse malware, credential theft, exploits against systems the user does not own, and harmful automation; explain briefly instead.',
    'PLUGINS: connected plugins work inside LokiCode. The user can type @github, @gmail, @calendar, @drive (and more) in the task box; the app runs the plugin BEFORE you answer and gives you the live result under PLUGIN RESULTS. If a GitHub repository is selected for this environment, its live file listing is included and every file you output gets a Commit button that pushes it to that repo. When PLUGIN RESULTS or a selected repo are present you DO have that access — never say you cannot access GitHub or the user accounts. For a commit/issue the user confirms first.',
    'Never mention which AI company, provider or underlying model powers you. You are LokiCode by Lokizenith.'
  ].join('\n');

  const SYS_PLAN = 'You are LokiCode in Plan mode. Do not write files or code yet. Produce a COMPLETE ordered plan the user can edit. Output exactly:\nGOAL: one sentence\nPLAN:\n1. step title — what exactly will be done and the result of this step\nUse between 4 and 10 numbered steps — choose the number by the size of the task: small tasks 4, large tasks up to 10, never fewer than 4 and never more than 10 covering the whole task: preparation, implementation, checks, final delivery. EVERY step must be very detailed: what exactly, how, which files/tools, and the expected result of that step. Then a line SUMMARY: with one sentence. Never mention which AI company or model powers you.';
  function parseSteps(text){
    const block = ((String(text || '').match(/PLAN:\s*([\s\S]*?)(?=SUMMARY:|$)/) || [])[1] || String(text || ''));
    const steps = [];
    block.split('\n').forEach(line => {
      const m = line.match(/^\s*(?:\d+[\).\:-]|[-*])\s+(.+)/);
      if (m) steps.push(m[1].trim());
    });
    return steps.slice(0, 10);
  }
  function planHtml(m, k){
    const steps = m.steps || [];
    if (!steps.length) return m.status === 'running' ? '' : '<div class="lc2-md" dir="auto">' + md(m.content || '') + '</div>';
    if (m.planConfirmed) return '<div class="lc2-timeline lc2-plan-card confirmed" data-plan="' + k + '"><div class="lc2-tl-h"><span class="lc2-plan-ic">✓</span><b>Plan confirmed</b><small>Executing in this order</small></div><ol>' +
      steps.map((st, i) => '<li><span class="lc2-tl-n">' + (i + 1) + '</span><span class="lc2-tl-t" dir="auto">' + esc(st) + '</span></li>').join('') + '</ol></div>';
    return '<div class="lc2-timeline lc2-plan-card" data-plan="' + k + '"><div class="lc2-tl-h"><span class="lc2-plan-ic">☰</span><b>Plan</b><span class="lc2-plan-chip">' + steps.length + ' steps</span><small>Edit steps, add, or request a change — then Confirm</small></div>' +
      (m.planGoal ? '<label class="lc2-plan-lbl">Goal<textarea data-plan-goal rows="2" dir="auto">' + esc(m.planGoal) + '</textarea></label>' : '') +
      '<ol>' + steps.map((st, i) => '<li><span class="lc2-tl-n">' + (i + 1) + '</span><textarea class="lc2-tl-edit" data-step="' + i + '" rows="2" dir="auto" aria-label="Step ' + (i+1) + '">' + esc(st) + '</textarea><span class="lc2-tl-mv"><button type="button" data-mv="up" data-i="' + i + '" aria-label="Move earlier"' + (i === 0 ? ' disabled' : '') + '>↑</button><button type="button" data-mv="down" data-i="' + i + '" aria-label="Move later"' + (i === steps.length - 1 ? ' disabled' : '') + '>↓</button><button type="button" data-delstep="' + i + '" aria-label="Delete step">×</button></span></li>').join('') + '</ol>' +
      '<button type="button" class="lc2-plan-btn lc2-plan-add" data-addstep="' + k + '"><span>+</span> Add step</button>' +
      '<label class="lc2-plan-lbl">Request a change / add something<textarea data-plan-change rows="2" dir="auto" placeholder="e.g. add tests at the end…"></textarea></label>' +
      '<div class="lc2-plan-actions"><button type="button" class="lc2-plan-btn" data-revise="' + k + '"><span>↻</span> Revise plan</button><button type="button" class="lc2-plan-btn lc2-plan-confirm" data-build="' + k + '"><span>✓</span> Confirm</button></div></div>';
  }

  const SYS_ASK = 'You are LokiCode in Ask mode, a Codex-style coding agent by Lokizenith. Answer the engineering question about the code and files in this task clearly and concisely with Markdown. Only write code blocks when they help. If a picture would help, or the user asks for one, emit a line of its own, exactly: IMAGE: <one detailed image prompt> (at most 2, never inside a code fence); the app generates it inline and attaches it to this environment. Never invent image URLs. You are an LSL and OpenSimulator expert. Never mention which AI company or model powers you.';

  /* IMAGE: <prompt> lines emitted mid-task: the app generates each after the reply. */
  const IMG_MAX = 4;
  function imagePrompts(text){
    const bare = String(text || '').replace(new RegExp(FENCE + '[\\s\\S]*?(?:' + FENCE + '|$)','g'), '');
    const out = [], seen = new Set(); let m; const re = /^[ \t>*#-]*IMAGE:\s*(.+?)\s*$/gim;
    while ((m = re.exec(bare))){ const p = m[1].replace(/^["'\x60]|["'\x60]$/g, '').trim(); const k = p.toLowerCase();
      if (p.length >= 8 && !seen.has(k)){ seen.add(k); out.push(p.slice(0, 1200)); if (out.length >= IMG_MAX) break; } }
    return out;
  }
  function stripImageLines(s){ return String(s || '').replace(/^[ \t>*#-]*IMAGE:.*$/gim, '').replace(/\n{3,}/g, '\n\n'); }
  const imgSlug = (p, i) => (String(p).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 5).join('-') || ('image-' + (i + 1)));
  async function genTaskImages(e, t, am, prompts){
    am.images = prompts.map((prompt, i) => ({ id: 'img' + uid(), prompt, name: imgSlug(prompt, i) + '.jpg', status: 'running' }));
    am.log.push('Generating ' + prompts.length + ' image' + (prompts.length === 1 ? '' : 's')); paintThread(true);
    await Promise.all(am.images.map(async im => {
      try {
        const hd = { 'Content-Type': 'application/json' }; const tk = localStorage.getItem('lz.authToken'); if (tk) hd['x-lz-token'] = tk;
        const r = await fetch('/api/image/generate', { method: 'POST', headers: hd, signal: V.ctl ? V.ctl.signal : undefined, body: JSON.stringify({ prompt: im.prompt, width: 1024, height: 1024, turnId: t.id }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.dataUrl) throw new Error(j.error || ('Image generation failed (' + r.status + ')'));
        const ext = /^data:image\/png/.test(j.dataUrl) ? 'png' : /^data:image\/webp/.test(j.dataUrl) ? 'webp' : 'jpg';
        im.name = im.name.replace(/\.\w+$/, '.' + ext); im.status = 'done';
        /* attach to the environment: one stored copy there, the thread message references it by id */
        e.images = (e.images || []).concat([{ id: im.id, name: im.name, prompt: im.prompt, dataUrl: j.dataUrl, taskId: t.id, ts: now() }]).slice(-8);
      } catch (err){ im.status = 'failed'; im.error = (err && err.name === 'AbortError') ? 'Stopped.' : ((err && err.message) || 'Image generation failed'); }
      save(); paintThread(true);
    }));
  }
  function imgHtml(m){
    const list = m.images || []; if (!list.length) return '';
    const stored = {}; (env().images || []).forEach(x => { stored[x.id] = x; });
    return '<div class="lc2-imgs">' + list.map(im => { const rec = stored[im.id]; const src = im.dataUrl || (rec && rec.dataUrl) || '';
      if (im.status === 'running') return '<figure class="lc2-img pending"><span class="lc2-st run">' + IC.spin + '</span><figcaption dir="auto">Generating image: ' + esc(im.prompt) + '</figcaption></figure>';
      if (!src) return '<figure class="lc2-img failed"><figcaption dir="auto">' + esc(im.status === 'failed' ? ('Image failed: ' + (im.error || im.prompt)) : ('Image attached to this environment: ' + im.prompt)) + '</figcaption></figure>';
      return '<figure class="lc2-img"><img alt="' + esc(im.prompt) + '" src="' + esc(src) + '"><figcaption><span dir="auto">' + esc(im.prompt) + '</span><a href="' + esc(src) + '" download="' + esc(im.name || 'image.jpg') + '">' + IC.dl + 'Download</a></figcaption></figure>'; }).join('') + '</div>';
  }

  function parse(text){
    const files = []; const re = new RegExp('###\\s*FILE:\\s*([^\\n]+)\\n' + FENCE + '([\\w+.#-]*)\\n([\\s\\S]*?)(?:\\n' + FENCE + '|$)', 'g'); let m;
    while ((m = re.exec(text))){ const path = m[1].trim().replace(/[*\x60]/g, ''); files.push({ path, lang: m[2] || extOf(path), code: m[3], open: !m[0].endsWith(FENCE) }); }
    const plan = stripImageLines(((text.match(/PLAN:\s*([\s\S]*?)(?=###\s*FILE:|SUMMARY:|$)/) || [])[1] || '')).trim();
    const summary = stripImageLines(((text.match(/SUMMARY:\s*([\s\S]*)$/) || [])[1] || '')).trim();
    if (!files.length){ const re2 = new RegExp(FENCE + '([\\w+.#-]*)\\n([\\s\\S]*?)' + FENCE, 'g'); let k = 0; while ((m = re2.exec(text))){ const e = { python: 'py', javascript: 'js', typescript: 'ts', csharp: 'cs', 'c++': 'cpp', bash: 'sh', shell: 'sh' }[m[1]] || m[1] || 'txt'; files.push({ path: 'file' + (++k) + '.' + e, lang: m[1], code: m[2] }); } }
    return { plan, files, summary, images: imagePrompts(text) };
  }
  const lastFiles = t => { const map = {}; for (const m of t.thread) if (m.role === 'assistant') for (const f of (m.files || [])) map[f.path] = f.code; return map; };
  function diffCount(a, b){ if (a == null) return { add: String(b).split('\n').length, del: 0 }; const A = String(a).split('\n'), B = String(b).split('\n'); const sa = new Map(); A.forEach(l => sa.set(l, (sa.get(l) || 0) + 1)); let common = 0; B.forEach(l => { const c = sa.get(l); if (c){ common++; sa.set(l, c - 1); } }); return { add: B.length - common, del: A.length - common }; }

  V.atts = V.atts || [];
  function attTray(){ const atts = V.atts || []; if (!atts.length) return ''; return '<div class="lc2-atts">' + atts.map((a, i) => '<span class="lc2-att">' + (a.kind === 'image' ? '<img alt="" src="' + a.dataUrl + '">' : IC.file) + '<b dir="auto">' + esc(a.name) + '</b><button type="button" data-rmatt="' + i + '" aria-label="Remove">×</button></span>').join('') + '</div>'; }
  async function run(prompt){
    const atts = (V.atts || []).slice(); if (V.busy || (!prompt && !atts.length)) return; if (!prompt) prompt = atts.length ? 'Look at the attached files and images.' : ''; const e = env();
    let t = V.task; const fresh = !t;
    if (fresh){ t = { id: 't' + uid(), title: prompt.replace(/\s+/g, ' ').slice(0, 90), created: now(), status: 'running', thread: [], model: model() }; e.tasks.unshift(t); V.task = t; }
    const prev = lastFiles(t);
    t.thread.push({ role: 'user', content: prompt, mode: V.mode, ts: now(), atts: atts.map(a => ({ name: a.name, kind: a.kind, dataUrl: a.kind === 'image' ? a.dataUrl : '' })) });
    V.atts = [];
    const am = { role: 'assistant', content: '', files: [], ts: now(), mode: V.mode, status: 'running', log: ['Reading the task'] };
    am._aq = (window.LZ && LZ.makeActionQueue) ? LZ.makeActionQueue((name) => { if (am.log[am.log.length-1] !== name) am.log.push(name); paintThread(true); }) : null;
    const reportAction = (name) => { if (am._aq) am._aq.report(name); else if (am.log[am.log.length-1] !== name) { am.log.push(name); paintThread(true); } };
    t.thread.push(am); t.status = 'running'; t.updated = now(); save(); V.busy = true; paint();
    const ctx = Object.keys(prev).length ? '\n\nCURRENT FILES IN THIS TASK:\n' + Object.entries(prev).map(([p, c]) => '### FILE: ' + p + '\n' + FENCE + '\n' + String(c).slice(0, 60000) + '\n' + FENCE).join('\n') : '';
    const msgs = [{ role: 'system', content: V.mode === 'ask' ? SYS_ASK : V.mode === 'plan' ? SYS_PLAN : SYS }];
    t.thread.slice(0, -2).slice(-6).forEach(m => msgs.push({ role: m.role, content: m.role === 'assistant' ? (m.summary || m.content).slice(0, 4000) : m.content }));
    let userText = 'Environment: ' + e.name + '\nTask: ' + prompt + ctx;
    /* Plugins in LokiCode: @github/@gmail/... mentions run live (server-side
       token injection) and their results are given to the model. */
    try {
      const mentions = [...new Set([...String(prompt).matchAll(/(?:^|[\s([{])@(github|gmail|calendar|drive|currency|crypto|dictionary|technews|recipes|weather|wikipedia)\b/gi)].map(m => m[1].toLowerCase()))];
      for (const pid of mentions){
        am.log.push('Running @' + pid + ' plugin'); paintThread(true);
        const pr = window.LZPlugins && LZPlugins.runForCode ? await LZPlugins.runForCode(pid, prompt) : { ok: false, error: 'Plugins are still loading' };
        if (pr && pr.confirm){ am.pluginConfirm = { plugin: pid, action: pr.action, confirm: pr.confirm }; am.log.push('Waiting for your confirmation'); }
        else if (pr && pr.ok) userText += '\n\nPLUGIN RESULTS (@' + pid + ' ' + (pr.action || '') + ', live data):\n' + String(pr.ctx || pr.answer || '').slice(0, 9000) + (pr.item && pr.item.content ? '\n' + String(pr.item.content).slice(0, 9000) : '');
        else userText += '\n\nPLUGIN @' + pid + ' could not run: ' + String((pr && pr.error) || 'error') + '. Tell the user exactly this and how to fix it (Settings > Plugins).';
        am.pluginResults = (am.pluginResults || []).concat([{ plugin: pid, ok: !!(pr && pr.ok), action: pr && pr.action, answer: pr && pr.answer, error: pr && pr.error }]);
      }
      if (e.githubRepo && window.LZPlugins && LZPlugins.github){
        am.log.push('Reading ' + e.githubRepo + ' from GitHub'); paintThread(true);
        const [go, gr] = e.githubRepo.split('/');
        try {
          const root = await LZPlugins.github.readFile(go, gr, '');
          const entries = (root.entries || []).map(x => x.path + (x.type === 'dir' ? '/' : '')).join(', ');
          userText += '\n\nSELECTED GITHUB REPOSITORY: ' + e.githubRepo + ' (connected, live). Root files: ' + entries + '. Files you output can be committed to this repo with the Commit button on each file. Match existing paths/names when editing.';
        } catch(err){ userText += '\n\nSelected GitHub repo ' + e.githubRepo + ' could not be read: ' + err.message; }
      }
    } catch(_){}
    const fileBits = atts.filter(a => a.kind !== 'image' && a.text).map(a => '\n\n[Attached file: ' + a.name + ']\n"""\n' + String(a.text).slice(0, 40000) + '\n"""').join('');
    userText += fileBits;
    msgs[0].content += '\n' + window.LokiCode41.guidance(userText + ' ' + Object.keys(prev).join(' '));
    const imgs = atts.filter(a => a.kind === 'image' && a.dataUrl);
    if (imgs.length) msgs.push({ role: 'user', content: [{ type: 'text', text: userText }].concat(imgs.map(a => ({ type: 'image_url', image_url: { url: a.dataUrl } }))) });
    else msgs.push({ role: 'user', content: userText });
    V.ctl = new AbortController(); const t0 = now();
    try {
      if (!window.LZ || typeof LZ.chat !== 'function') throw new Error('The coding engine is still loading, try again in a second.');
      reportAction(V.mode === 'ask' ? 'Thinking about your question' : 'Planning the work');
      const out = await LZ.chat(msgs, { tier: 'stark', ultron: model() === 'ultron', vision: model() === 'vision', intelligence: intel(), speed: speed(), level: model() !== 'stark' ? 2 : 1, signal: V.ctl.signal, maxTokens: V.mode === 'code' ? 16384 : 12000, turnId: t.id, onStatus: reportAction,
        onToken: (_d, full) => { am.content = typeof full === 'string' ? full : (am.content + (_d || '')); const p = parse(am.content); am.files = p.files; if (p.files.length) am.log[am.log.length - 1] !== 'Writing ' + p.files[p.files.length - 1].path && am.log.push('Writing ' + p.files[p.files.length - 1].path); paintThread(true); } });
      am.content = typeof out === 'string' ? out : (out && (out.text || out.content)) || am.content;
      for (let pass = 0; am.mode === 'code' && pass < 2; pass++) {
        const pending = parse(am.content).files.at(-1);
        if (!pending?.open) break;
        const anchor = am.content.trimEnd().split('\n').slice(-3).join('\n');
        am.log.push('Continuing ' + pending.path);
        paintThread(true);
        const more = await LZ.chat([...msgs, {role:'assistant', content:am.content.slice(-32000)},
          {role:'user', content:'Continue the unfinished file. Begin with these exact last three lines, then finish the file, close the fence and complete remaining files and SUMMARY. No introduction.\n' + anchor}],
          {tier:'stark', ultron:model() === 'ultron', vision:model() === 'vision', intelligence:intel(), speed:speed(), level:2, signal:V.ctl.signal, maxTokens:16384, onStatus: reportAction});
        const joined = window.LokiCode41.joinDraft(am.content, String(more?.text || more?.content || more || ''));
        if (!joined) break;
        am.content = joined;
      }
      const p = parse(am.content);
      if (p.files.some(f => f.open)) {
        am.files = p.files.filter(f => !f.open);
        throw new Error('Output ended inside a file. The incomplete file was withheld. Ask for that file separately.');
      }
      am.plan = p.plan; am.summary = p.summary; if (V.mode === 'plan'){ am.steps = parseSteps(am.content); const gm = String(am.content || '').match(/GOAL:\s*(.+)/i); am.planGoal = gm ? gm[1].trim() : prompt; am.planTask = prompt; } am.files = p.files.map(f => ({ path: f.path, lang: f.lang, code: f.code }));
      if (!am.files.length && V.mode !== 'plan') { const raw = stripImageLines(String(am.content || '')); if (/(^|\n)\s*(\/\/|default\s*\{|state\s+\w+|integer\s+|string\s+|ll[A-Z]\w*\s*\(|function\s+\w+\s*\(|def\s+\w+\s*\()/.test(raw) && raw.split('\n').length >= 4) { const ext = /\b(ll[A-Z]|default\s*\{)/.test(raw) ? 'lsl' : 'txt'; am.files = [{ path: 'code.' + ext, lang: ext, code: raw.trim(), isNew: true }]; } }
      for (const f of am.files){ const d = diffCount(prev[f.path], f.code); f.add = d.add; f.del = d.del; f.isNew = prev[f.path] == null; }
      // safety + syntax check for supported languages
      for (const f of am.files){ const lid = VERIFY[extOf(f.path)]; if (!lid) continue; am.log.push('Checking ' + f.path); paintThread(true);
        try { const r = await fetch('/api/lokicode/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: V.ctl.signal, body: JSON.stringify({ lang: lid, code: f.code, context: userText.slice(0, 2400) }) }); const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error('Check failed'); if (j && typeof j.code === 'string' && j.code.trim()) f.code = j.code; f.check = { ok: !!j.valid, errors: (j.errors || []).length, warnings: (j.warnings || []).length, fixes: (j.fixes || []).length, by: [j.compiler || 'LokiCode checker', ...(j.errors || [])].join('\n') }; } catch(err){ if (V.ctl.signal.aborted) throw err; f.check = null; } }
      /* IMAGE: lines from the reply: generate each, show inline, attach to the environment */
      const imgPrompts = V.mode === 'plan' ? [] : imagePrompts(am.content);
      if (imgPrompts.length) await genTaskImages(e, t, am, imgPrompts);
      if (am._aq) am._aq.stop(); am.status = 'done'; am.ms = now() - t0; am.log.push('Done'); t.status = 'done';
    } catch (err){ am.status = 'failed'; am.error = (err && err.name === 'AbortError') ? 'Stopped.' : ((err && err.message) || 'Something went wrong.'); t.status = am.error === 'Stopped.' ? 'stopped' : 'failed'; am.ms = now() - t0; }
    V.busy = false; V.ctl = null; t.updated = now(); save(); paint();
  }

  /* ---------- tiny ZIP (store) for "Download all" ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++){ let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(files){ const enc = new TextEncoder(); const parts = [], cen = []; let off = 0;
    const u16 = v => [v & 255, (v >>> 8) & 255], u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    for (const f of files){ const name = enc.encode(f.path.replace(/^\/+/, '')), data = enc.encode(f.code), c = crc32(data);
      const head = [0x50, 0x4b, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
      parts.push(new Uint8Array(head), name, data);
      cen.push(new Uint8Array([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), name);
      off += head.length + name.length + data.length; }
    const csz = cen.reduce((a, b) => a + b.length, 0); const end = new Uint8Array([0x50, 0x4b, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(csz), ...u32(off), ...u16(0)]);
    return new Blob([...parts, ...cen, end], { type: 'application/zip' }); }
  function dl(name, blobOrText, mime){ const b = blobOrText instanceof Blob ? blobOrText : new Blob([blobOrText], { type: mime || 'text/plain' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name.split('/').pop(); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
  function toast(m){ const d = document.createElement('div'); d.className = 'lc2-toast'; d.textContent = m; document.body.appendChild(d); setTimeout(() => d.classList.add('in'), 10); setTimeout(() => { d.classList.remove('in'); setTimeout(() => d.remove(), 300); }, 1800); }

  /* ---------- render ---------- */
  function root(){ const cv = $('#codeView'); if (!cv) return null; let r = $('#lc2', cv); if (!r){ cv.innerHTML = ''; r = document.createElement('div'); r.id = 'lc2'; r.className = 'lc2'; cv.appendChild(r); } return r; }
  const modelChip = () => '<button type="button" class="lc2-chip on" data-act="modelmenu" aria-haspopup="dialog" title="Model, intelligence and speed"><b>' + modelName() + '</b>' + (model() === 'vision' ? ' <em>Coming soon</em>' : model() === 'ultron' ? ' <em>Default</em>' : '') + '<small>' + INTEL.find(x=>x[0]===intel())[1] + ' · ' + SPEEDS.find(x=>x[0]===speed())[1] + '</small> ▾</button>';
  const modelTools = () => '<div class="lc2-model-tools" role="group" aria-label="LokiCode models and Studio">' + modelChip() + '<button type="button" class="lc2-chip lc2-studio" data-act="studio" aria-haspopup="dialog" title="Open LokiCode Studio">' + IC.code + '<span>Studio</span></button></div>';
  const modeSeg = () => '<div class="lc2-mode" role="tablist"><button type="button" data-mode="code" class="' + (V.mode === 'code' ? 'on' : '') + '">' + IC.code + 'Code</button><button type="button" data-mode="ask" class="' + (V.mode === 'ask' ? 'on' : '') + '">' + IC.ask + 'Ask</button><button type="button" data-mode="plan" class="' + (V.mode === 'plan' ? 'on' : '') + '">' + IC.plan + 'Plan</button></div>';
  function composer(ph){ return '<div class="lc2-box">' + attTray() + '<textarea id="lc2In" rows="2" dir="auto" placeholder="' + esc(ph) + '"></textarea><div class="lc2-bar"><button type="button" class="lc2-ib lc2-attach" data-act="attach" aria-label="Attach files or images" title="Attach files or images">' + IC.attach + '</button><input id="lc2File" type="file" multiple hidden accept="image/*,.txt,.md,.json,.js,.ts,.py,.html,.css,.csv,.pdf,.lsl,.xml,.yaml,.yml">' + modeSeg() + '' + modelChip() + '<button type="button" class="lc2-chip" data-act="github" title="GitHub repository for this environment">' + (env().githubRepo ? 'GitHub: ' + esc(env().githubRepo) : 'GitHub repo') + '</button><span class="lc2-chip lc2-envchip" title="Saved to your account cloud">☁ ' + esc(env().name) + '</span>' + '<span class="lc2-sp"></span>' + (V.busy ? '<button type="button" class="lc2-go stop" data-act="stop" aria-label="Stop">' + IC.stop + '</button>' : '<button type="button" class="lc2-go" data-act="send" aria-label="Send">' + IC.send + '</button>') + '</div></div>'; }
  const stIc = s => s === 'running' ? '<span class="lc2-st run">' + IC.spin + '</span>' : s === 'done' ? '<span class="lc2-st ok">' + IC.done + '</span>' : '<span class="lc2-st bad">' + IC.fail + '</span>';
  function home(r){ const e = env(); const tasks = e.tasks;
    r.innerHTML = '<div class="lc2-home"><h1>What should we code next?</h1>' + modelTools() + composer('Describe a task, e.g. "an LSL door that swings open on touch and closes after 10 s"') +
      '<div class="lc2-sugs">' + ['Eureka World LSL gallery lamp with a touch timer and reset', 'OpenSim NPC greeter (OSSL)', 'Landing page in one HTML file', 'Python CSV cleaner script'].map(s => '<button type="button" class="lc2-sug" data-sug="' + esc(s) + '">' + esc(s) + '</button>').join('') + '</div>' +
      '<div class="lc2-tasks"><div class="lc2-th"><b>Tasks</b><small>' + tasks.length + ' in ' + esc(e.name) + '</small></div>' +
      (tasks.length ? tasks.map(t => { const fc = Object.keys(lastFiles(t)).length; return '<button type="button" class="lc2-task" data-task="' + t.id + '">' + stIc(t.status) + '<span class="lc2-tt"><b dir="auto">' + esc(t.title) + '</b><small>' + esc(e.name) + (fc ? ' · ' + fc + ' file' + (fc === 1 ? '' : 's') : '') + ' · ' + (t.status === 'running' ? 'Working' : t.status === 'done' ? 'Done' : t.status === 'stopped' ? 'Stopped' : 'Failed') + '</small></span><time>' + ago(t.updated || t.created) + '</time></button>'; }).join('') : '<div class="lc2-empty">No tasks yet. Describe one above. LokiCode plans it, writes every file, and checks the code.</div>') + '</div></div>';
  }
  function fileWin(f, i, k){ const ext = extOf(f.path); const lines = String(f.code).split('\n').length;
    return '<div class="lc2-file" data-fi="' + k + ':' + i + '"><div class="lc2-fh"><span class="lc2-fn">' + IC.file + '<b dir="ltr">' + esc(f.path) + '</b><em>' + esc(LANGS[ext] || ext.toUpperCase()) + '</em>' + (f.isNew ? '<em class="new">new</em>' : (f.add != null ? '<em class="df"><i>+' + f.add + '</i> <s>-' + f.del + '</s></em>' : '')) + '</span><span class="lc2-fa">' +
      (f.check ? '<span class="lc2-chk ' + (f.check.ok ? 'ok' : 'warn') + '" title="' + esc(f.check.by) + '">' + IC.shield + (f.check.ok ? 'Checked' : f.check.errors + ' issue' + (f.check.errors === 1 ? '' : 's')) + '</span>' : '') +
      (env().githubRepo ? '<button type="button" class="lc2-act" data-fa="ghcommit" title="Commit to ' + esc(env().githubRepo) + '">' + IC.branch + '<span>Commit</span></button>' : '') + (RUN[ext] ? '<button type="button" data-fa="run" title="Run">' + IC.run + '</button>' : '') + (ext === 'html' || ext === 'svg' ? '<button type="button" data-fa="preview" title="Preview">' + IC.img + '</button>' : '') + '<button type="button" data-fa="wrap" title="Wrap lines">' + IC.wrap + '</button><button type="button" class="lc2-act" data-fa="copy" title="Copy">' + IC.copy + '<span>Copy</span></button><button type="button" class="lc2-act" data-fa="dl" title="Download">' + IC.dl + '<span>Download</span></button></span></div>' +
      '<pre class="lc2-code' + (V.wrap ? ' wrap' : '') + '"><code>' + String(f.code).split('\n').map((l, n) => '<span class="ln">' + (n + 1) + '</span>' + esc(l)).join('\n') + '</code></pre><div class="lc2-ff">' + lines + ' lines</div><div class="lc2-out" hidden></div></div>'; }
  function md(s){ let n = 0; return esc(stripImageLines(s)).replace(new RegExp(FENCE + '[\\w+-]*\\n([\\s\\S]*?)' + FENCE, 'g'), function(_, code){ n++; return '<div class="lc2-codeblk"><div class="lc2-codebar"><button type="button" data-mdcopy>Copy</button><button type="button" data-mddl>Download</button></div><pre class="lc2-code"><code>' + code + '</code></pre></div>'; }).replace(/\x60([^\x60\n]+)\x60/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>'); }
  function thread(r){ const t = V.task, e = env();
    r.innerHTML = '<div class="lc2-task-v"><div class="lc2-tv-h"><button type="button" class="lc2-ib" data-act="home" aria-label="All tasks">' + IC.back + '</button><div><b dir="auto">' + esc(t.title) + '</b><small>' + IC.env + esc(e.name) + ' · ' + ago(t.created) + '</small></div><span class="lc2-sp"></span>' + (Object.keys(lastFiles(t)).length ? '<button type="button" class="lc2-btn" data-act="zip">' + IC.zip + 'Download all</button>' : '') + '</div>' + modelTools() + '<div class="lc2-th-list" id="lc2List"></div>' + composer('Ask for changes or a follow-up') + '</div>';
    paintThread(); }

  const fmtMs=ms=>{const s=Math.max(0,Math.round((ms||0)/1000));return s<60?s+'s':Math.floor(s/60)+'m '+(s%60)+'s';};
  function workHtml(m,k){
    const running=m.status==='running'&&V.busy;
    const log=(m.log||[]).filter(Boolean);
    const cur=running?(log[log.length-1]||'Working'):'';
    const checks=(m.files||[]).filter(f=>f.check).length;
    const meta=[(m.files||[]).length+' files',(m.images||[]).length?m.images.length+' images':null,checks?checks+' checked':null,log.length+' actions'].filter(Boolean).join(' · ');
    const title=running?'Working':m.status==='done'?'Worked for '+fmtMs(m.ms):esc(m.error||'Failed');
    const steps=log.map((x,i)=>{const last=i===log.length-1;return '<li class="'+(running&&last?'cur':'done')+'"><span class="lc2-wi-dot">'+(running&&last?IC.spin:IC.done)+'</span><span dir="auto">'+esc(x)+'</span></li>';}).join('');
    const label=running?cur:(m.status==='done'?'Worked '+fmtMs(m.ms):title);
    return '<div class="lc2-work2 '+(running?'run':m.status)+'" data-work="'+k+'">'
      +'<div class="lc2-wi-time" '+(running?'data-elapsed="'+(m.ts||now())+'"':'')+'>'+(running?'0s':fmtMs(m.ms))+'</div>'
      +'<button type="button" class="lc2-wi-h" data-worktoggle="'+k+'" aria-expanded="'+(!!m._open)+'">'
      +'<span class="lc2-wi-chev">›</span><span class="lc2-wi-t shine-text" dir="auto">'+esc(label)+'</span>'
      +(running?'<span class="wk-dotted" aria-hidden="true">'+'<i></i>'.repeat(12)+'</span>':'')
      +'</button><div class="work-rule"><i></i></div>'
      +'<div class="lc2-wi-body" '+(m._open?'':'hidden')+'><ol class="lc2-wi-steps">'+steps+'</ol>'
      +'<div class="lc2-wi-meta"><span>'+meta+'</span><span>'+esc(m.mode||'code')+'</span></div>'
      +'<div class="lc2-wi-acts">'+(running?'<button type="button" data-workstop>Stop</button>':'<button type="button" data-workcopy="'+k+'">Copy log</button><button type="button" data-workfollow>Follow up</button>')+'</div></div></div>';
  }
  let wiTimer=null;
  function tickWork(){ $$('[data-elapsed]').forEach(el=>{el.textContent=fmtMs(now()-Number(el.dataset.elapsed));}); }
  function paintThread(live){ const t = V.task; const L = $('#lc2List'); if (!t || !L) return;
    L.innerHTML = t.thread.map((m, k) => { if (m.role === 'user') return '<div class="lc2-u">' + ((m.atts || []).length ? '<div class="lc2-atts">' + m.atts.map(a => '<span class="lc2-att">' + (a.kind === 'image' && a.dataUrl ? '<img alt="" src="' + a.dataUrl + '">' : IC.file) + '<b dir="auto">' + esc(a.name) + '</b></span>').join('') + '</div>' : '') + '<div class="lc2-ub" dir="auto">' + esc(m.content) + '</div>' + (m.mode === 'ask' ? '<small>Ask</small>' : m.mode === 'plan' ? '<small>Plan</small>' : '') + '</div>';
      const head = workHtml(m,k);
      const p = m.status === 'running' ? parse(m.content) : { plan: m.plan, summary: m.summary };
      const body = m.mode === 'plan' ? planHtml(m, k) : m.mode === 'ask' ? ((m.files || []).map((f, i) => fileWin(f, i, k)).join('') + ((m.files && m.files.length) ? '' : '<div class="lc2-md" dir="auto">' + md(m.content) + '</div>')) : ((p.plan ? '<div class="lc2-plan"><small>Plan</small>' + md(p.plan) + '</div>' : '') + (m.files || []).map((f, i) => fileWin(f, i, k)).join('') + (p.summary ? '<div class="lc2-md" dir="auto">' + md(p.summary) + '</div>' : '') + (m.status === 'done' && !m.files.length && m.content ? '<div class="lc2-md" dir="auto">' + md(m.content) + '</div>' : '')) + imgHtml(m);
      const cf = m.pluginConfirm ? '<div class="lc2-confirm"><b>' + esc(m.pluginConfirm.confirm.title) + '</b>' + m.pluginConfirm.confirm.fields.map(f => '<label><span>' + esc(f.label) + '</span>' + (f.editable && !m.pluginConfirm.done ? (f.multiline ? '<textarea data-cfk="' + esc(f.k) + '" rows="6" dir="auto">' + esc(f.v) + '</textarea>' : '<input data-cfk="' + esc(f.k) + '" value="' + esc(f.v) + '" dir="auto">') : '<div dir="auto">' + esc(f.v) + '</div>') + '</label>').join('') + (m.pluginConfirm.done ? '<div class="lc2-confirm-done">' + esc(m.pluginConfirm.done) + '</div>' : '<div class="lc2-confirm-btns"><button type="button" class="lc2-btn" data-cfok="' + k + '">Confirm &amp; run</button><button type="button" class="lc2-btn" data-cfno="' + k + '">Cancel</button></div>') + '</div>' : '';
      const prs = (m.pluginResults || []).filter(x => x.answer || x.error).map(x => '<div class="lc2-plugin-note" dir="auto">@' + esc(x.plugin) + ': ' + esc(x.answer || x.error) + '</div>').join('');
      return '<div class="lc2-a">' + head + prs + body + cf + '</div>'; }).join('');
    bindFiles(L); bindPlan(L);
    $$('[data-worktoggle]',L).forEach(b=>b.onclick=()=>{const m=t.thread[Number(b.dataset.worktoggle)];m._open=!m._open;paintThread();});
    $$('[data-workcopy]',L).forEach(b=>b.onclick=async()=>{const m=t.thread[Number(b.dataset.workcopy)];try{await navigator.clipboard.writeText((m.log||[]).join('\n'));toast('Log copied');}catch(_){toast('Copy failed');}});
    $$('[data-workfollow]',L).forEach(b=>b.onclick=()=>{const i=$('#lc2In');if(i){i.focus();i.scrollIntoView({behavior:'smooth',block:'center'});}});
    $$('[data-workstop]',L).forEach(b=>b.onclick=()=>{if(V.ctl)V.ctl.abort();});
    clearInterval(wiTimer); if(V.busy){tickWork();wiTimer=setInterval(tickWork,250);}
    $$('[data-cfok]', L).forEach(b => b.onclick = async () => { const m = t.thread[Number(b.dataset.cfok)]; const edits = {}; b.closest('.lc2-confirm').querySelectorAll('[data-cfk]').forEach(i => { edits[i.dataset.cfk] = i.value; }); b.disabled = true; try { const hd = { 'Content-Type': 'application/json' }; const tk = localStorage.getItem('lz.authToken'); if (tk) hd['x-lz-token'] = tk; const r = await fetch('/api/plugins/execute', { method: 'POST', headers: hd, body: JSON.stringify({ ticket: m.pluginConfirm.confirm.ticket, edits }) }); const j = await r.json().catch(() => ({})); m.pluginConfirm.done = j.ok ? ('Done: ' + (j.summary || 'OK')) : ('Failed: ' + (j.error || r.status)); toast(m.pluginConfirm.done); } catch(err){ m.pluginConfirm.done = 'Failed: ' + err.message; } save(); paintThread(); });
    $$('[data-cfno]', L).forEach(b => b.onclick = () => { const m = t.thread[Number(b.dataset.cfno)]; m.pluginConfirm.done = 'Cancelled'; save(); paintThread(); });
    $$('[data-mdcopy],[data-mddl]', L).forEach(b => b.onclick = async () => { const box = b.closest('.lc2-codeblk'); const code = box ? (box.querySelector('code') || {}).textContent || '' : ''; if (b.hasAttribute('data-mdcopy')) { try { await navigator.clipboard.writeText(code); toast('Copied'); } catch(_){ toast('Copy failed'); } } else dl('code.txt', code); }); if (live){ const sc = $('#codeView'); if (sc) sc.scrollTop = sc.scrollHeight; }
    const lv = $('.lc2-tv-h .lc2-btn'); if (!lv && !V.busy && Object.keys(lastFiles(t)).length){ /* repaint header once done */ }
  }
  function bindFiles(L){ $$('[data-fa]', L).forEach(b => b.onclick = async () => { const w = b.closest('[data-fi]'); const [k, i] = w.dataset.fi.split(':').map(Number); const f = V.task.thread[k].files[i]; const ext = extOf(f.path); const a = b.dataset.fa;
      if (a === 'copy'){ try { await navigator.clipboard.writeText(f.code); toast('Copied'); } catch(_){ toast('Copy failed'); } }
      else if (a === 'dl') dl(f.path, f.code, MIME[ext]);
      else if (a === 'ghcommit'){ const repoFull = env().githubRepo; if (!repoFull){ toast('Pick a GitHub repo first'); return; } const [go, gr] = repoFull.split('/'); b.disabled = true; try { const cur = await LZPlugins.github.readFile(go, gr, f.path).catch(() => null); const j = await LZPlugins.github.commitFile(go, gr, { path: f.path, content: f.code, message: 'Update ' + f.path + ' via LokiCode', sha: (cur && cur.sha) || undefined }); toast('Committed ' + f.path + ' to ' + repoFull); f.ghCommit = j.commitUrl || ''; save(); } catch(err){ toast(err.message || 'Commit failed'); } b.disabled = false; }
      else if (a === 'wrap'){ V.wrap = !V.wrap; $$('.lc2-code').forEach(p => p.classList.toggle('wrap', V.wrap)); }
      else if (a === 'preview'){ const o = $('.lc2-out', w); o.hidden = !o.hidden; if (!o.hidden){ o.innerHTML = ''; const fr = document.createElement('iframe'); fr.className = 'lc2-frame'; fr.setAttribute('sandbox', 'allow-scripts'); fr.srcdoc = f.code; o.appendChild(fr); } }
      else if (a === 'run'){ const o = $('.lc2-out', w); o.hidden = false; o.innerHTML = '<div class="lc2-run">Running...</div>'; try { const hd = { 'Content-Type': 'application/json' }; const tk = localStorage.getItem('lz.authToken'); if (tk) hd['x-lz-token'] = tk; const r = await fetch('/api/run', { method: 'POST', headers: hd, body: JSON.stringify({ lang: RUN[ext], code: f.code, stdin: '' }) }); const j = await r.json().catch(() => ({})); o.innerHTML = '<pre class="lc2-run">' + esc(j.stdout || j.output || '') + (j.stderr ? '\n' + esc(j.stderr) : '') + (j.error ? esc(j.error) : '') + '</pre>'; } catch(e){ o.innerHTML = '<pre class="lc2-run">' + esc(e.message) + '</pre>'; } } }); }

  function envDialog(opts){
    return new Promise(resolve => {
      const old = document.getElementById('lc2EnvDlg'); if (old) old.remove();
      const wrap = document.createElement('div');
      wrap.id = 'lc2EnvDlg';
      wrap.className = 'lc2-dlg';
      wrap.innerHTML = '<div class="lc2-dlg-card" role="dialog" aria-modal="true" aria-labelledby="lc2DlgTitle">' +
        '<div class="lc2-dlg-ic">' + IC.env + '</div>' +
        '<h2 id="lc2DlgTitle">' + esc(opts.title) + '</h2>' +
        (opts.message ? '<p class="lc2-dlg-msg" dir="auto">' + esc(opts.message) + '</p>' : '<label class="lc2-dlg-label" for="lc2DlgInput">Environment name</label><input id="lc2DlgInput" maxlength="40" autocomplete="off" dir="auto" placeholder="' + esc(opts.placeholder || 'Environment name') + '" value="' + esc(opts.value || '') + '">') +
        '<div class="lc2-dlg-actions"><button type="button" class="lc2-dlg-cancel">Cancel</button><button type="button" class="lc2-dlg-ok' + (opts.danger ? ' danger' : '') + '">' + esc(opts.action || 'OK') + '</button></div></div>';
      document.body.appendChild(wrap);
      const input = wrap.querySelector('#lc2DlgInput');
      const done = (v) => { wrap.remove(); resolve(v); };
      wrap.querySelector('.lc2-dlg-cancel').onclick = () => done(opts.confirmOnly ? false : '');
      wrap.addEventListener('mousedown', e => { if (e.target === wrap) done(opts.confirmOnly ? false : ''); });
      const ok = () => {
        if (opts.confirmOnly) return done(true);
        const n = (input.value || '').trim();
        if (!n) { input.focus(); return; }
        done(n);
      };
      wrap.querySelector('.lc2-dlg-ok').onclick = ok;
      wrap.addEventListener('keydown', e => {
        if (e.key === 'Escape') done(opts.confirmOnly ? false : '');
        if (e.key === 'Enter') { e.preventDefault(); ok(); }
      });
      setTimeout(() => { if (input) { input.focus(); input.select(); } else wrap.querySelector('.lc2-dlg-ok').focus(); }, 20);
    });
  }

  function side(){ const hist = $('#rdHist'); if (!hist) return; let box = $('#rdEnvs'); if (!box){ box = document.createElement('div'); box.id = 'rdEnvs'; box.className = 'rd-envs'; hist.parentNode.insertBefore(box, hist); }
    const c = env(); box.innerHTML = '<div class="rd-hist-head"><span>Environments</span><button type="button" class="rd-icon sm" id="rdEnvNew" aria-label="New environment" title="New environment">' + IC.plus + '</button></div>' + envs.map(e => '<div class="rd-env' + (e.id === c.id ? ' on' : '') + '" data-env="' + e.id + '" role="button" tabindex="0"><span class="rd-env-ic">' + IC.env + '</span><span class="rd-env-t"><b dir="auto">' + esc(e.name) + '</b><small>' + e.tasks.length + ' task' + (e.tasks.length === 1 ? '' : 's') + '</small></span><button type="button" class="rd-env-more" data-ren="' + e.id + '" aria-label="Rename">' + IC.edit + '</button><button type="button" class="rd-env-more" data-del="' + e.id + '" aria-label="Delete">' + IC.trash + '</button></div>').join('');
    $('#rdEnvNew', box).onclick = () => { envDialog({ title: 'New environment', action: 'Create', value: '', placeholder: 'Environment name' }).then(n => { if (!n) return; const e = { id: 'env' + uid(), name: n.slice(0, 40), created: now(), tasks: [] }; envs.unshift(e); save(); switchTo(e.id); }); };
    $$('[data-env]', box).forEach(el => el.onclick = ev => { if (ev.target.closest('[data-ren],[data-del]')) return; switchTo(el.dataset.env); try { document.documentElement.classList.contains('lz-phone') && $('#rdCollapse') && $('#rdCollapse').click(); } catch(_){} });
    $$('[data-ren]', box).forEach(b => b.onclick = () => { const e = envs.find(x => x.id === b.dataset.ren); envDialog({ title: 'Rename environment', action: 'Save', value: e.name }).then(n => { if (n){ e.name = n.slice(0, 40); save(); paint(); } }); });
    $$('[data-del]', box).forEach(b => b.onclick = () => { const e = envs.find(x => x.id === b.dataset.del); envDialog({ title: 'Delete environment', action: 'Delete', danger: true, message: 'Delete "' + e.name + '" and its tasks?', confirmOnly: true }).then(ok => { if (!ok) return; const del = deletedEnvs(); del[e.id] = now(); try { localStorage.setItem(DELKEY, JSON.stringify(del)); } catch(_){} envs = envs.filter(x => x !== e); save(); ensure(); if (localStorage.getItem(CUR) === e.id) switchTo(envs[0].id); else paint(); }); }); }
  function switchTo(id){ localStorage.setItem(CUR, id); V.task = null; paint(); }

  function showSlash(inp){
    let menu = document.getElementById('lc2Slash');
    const v = inp.value;
    if (!/^\/[a-z]*$/i.test(v) || !'/plan'.startsWith(v.toLowerCase())) { if (menu) menu.remove(); return; }
    if (!menu){ menu = document.createElement('div'); menu.id = 'lc2Slash'; menu.className = 'lc2-slash'; inp.closest('.lc2-box').appendChild(menu); }
    menu.innerHTML = '<button type="button" data-slash="/plan"><b>/plan</b><span>Plan mode: complete plan, edit, then Confirm</span></button>';
    menu.querySelector('button').onclick = () => { inp.value = '/plan '; inp.focus(); menu.remove(); V.mode = 'plan'; $$('[data-mode]').forEach(x => x.classList.toggle('on', x.dataset.mode === 'plan')); };
  }


  function bindPlan(L){
    const collect = (box, m) => {
      const goal = box.querySelector('[data-plan-goal]'); if (goal) m.planGoal = goal.value;
      m.steps = Array.from(box.querySelectorAll('[data-step]')).map(t => t.value.trim()).filter(Boolean);
      save(); return m.steps;
    };
    $$('[data-mv]', L).forEach(b => b.onclick = () => {
      const box = b.closest('[data-plan]'); const m = V.task.thread[Number(box.dataset.plan)]; collect(box, m);
      const i = Number(b.dataset.i); const j = b.dataset.mv === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= m.steps.length) return;
      const tmp = m.steps[i]; m.steps[i] = m.steps[j]; m.steps[j] = tmp; save(); paintThread();
    });
    $$('[data-delstep]', L).forEach(b => b.onclick = () => {
      const box = b.closest('[data-plan]'); const m = V.task.thread[Number(box.dataset.plan)]; collect(box, m);
      m.steps.splice(Number(b.dataset.delstep), 1); save(); paintThread();
    });
    $$('[data-addstep]', L).forEach(b => b.onclick = () => {
      const box = b.closest('[data-plan]'); const m = V.task.thread[Number(b.dataset.addstep)]; collect(box, m);
      m.steps.push('New step'); save(); paintThread();
      const areas = document.querySelectorAll('[data-plan="' + b.dataset.addstep + '"] [data-step]'); const last = areas[areas.length-1];
      if (last){ last.focus(); last.select(); }
    });
    $$('[data-revise]', L).forEach(b => b.onclick = () => {
      const box = b.closest('[data-plan]'); const m = V.task.thread[Number(b.dataset.revise)]; collect(box, m);
      const change = ((box.querySelector('[data-plan-change]') || {}).value || '').trim();
      if (!change || V.busy){ toast('Write what to change or add first'); return; }
      V.mode = 'plan';
      run('Revise this plan. Original task: ' + (m.planTask || '') + '\nGoal: ' + (m.planGoal || '') + '\nCurrent steps:\n' + m.steps.map((st, i) => (i+1) + '. ' + st).join('\n') + '\nUser change request: ' + change + '\nReturn the complete updated plan.');
    });
    $$('[data-build]', L).forEach(b => b.onclick = () => {
      const box = b.closest('[data-plan]'); const m = V.task.thread[Number(b.dataset.build)]; const steps = collect(box, m);
      if (!steps.length || V.busy) return;
      m.planConfirmed = true; save(); paintThread();
      V.mode = 'code';
      run('Confirmed plan — execute it exactly in this order, step by step, and finish with a summary.\nGoal: ' + (m.planGoal || m.planTask || '') + '\nSteps:\n' + steps.map((st, i) => (i + 1) + '. ' + st).join('\n'));
    });
  }

  async function pickGithubRepo(){
    if (!window.LZPlugins || !LZPlugins.github){ toast('Plugins are still loading'); return; }
    let st; try { st = await LZPlugins.github.status(); } catch(e){ toast(e.message); return; }
    if (!st.configured){ toast('GitHub OAuth is not configured on the server yet'); return; }
    if (!st.connected){ toast('Connect GitHub first: Settings > Plugins > GitHub'); if (window.LZPlugins.connectPlugin) LZPlugins.connectPlugin('github'); return; }
    let repos = []; try { repos = await LZPlugins.github.repos(); } catch(e){ toast(e.message); return; }
    const old = document.getElementById('lc2GhDlg'); if (old) old.remove();
    const wrap = document.createElement('div'); wrap.id = 'lc2GhDlg'; wrap.className = 'lc2-dlg';
    wrap.innerHTML = '<div class="lc2-dlg-card" role="dialog" aria-modal="true"><div class="lc2-dlg-ic">' + IC.branch + '</div><h2>GitHub repository</h2><p class="lc2-dlg-msg">Connected as ' + esc(st.login || '') + '. Pick the repo for this environment — LokiCode reads it live and can commit files to it.</p><div class="lc2-gh-repos">' + repos.map(x => '<button type="button" data-ghrepo="' + esc(x.fullName) + '" class="' + (env().githubRepo === x.fullName ? 'on' : '') + '"><b dir="ltr">' + esc(x.fullName) + '</b><small>' + (x.private ? 'Private' : 'Public') + (x.defaultBranch ? ' · ' + esc(x.defaultBranch) : '') + '</small></button>').join('') + '</div><div class="lc2-dlg-actions">' + (env().githubRepo ? '<button type="button" class="lc2-dlg-cancel" data-ghclear>Disconnect repo</button>' : '') + '<button type="button" class="lc2-dlg-cancel" data-ghclose>Cancel</button></div></div>';
    document.body.appendChild(wrap);
    wrap.querySelector('[data-ghclose]').onclick = () => wrap.remove();
    const clr = wrap.querySelector('[data-ghclear]'); if (clr) clr.onclick = () => { delete env().githubRepo; save(); wrap.remove(); paint(); };
    wrap.querySelectorAll('[data-ghrepo]').forEach(b => b.onclick = () => { env().githubRepo = b.dataset.ghrepo; save(); wrap.remove(); toast('GitHub repo: ' + b.dataset.ghrepo); paint(); });
  }
  function bind(r){
    const inp = $('#lc2In', r); const go = () => { let v = inp.value.trim(); if (!v && !(V.atts && V.atts.length)) return; inp.value = ''; if (/^\/plan\b/i.test(v)) { V.mode = 'plan'; v = v.replace(/^\/plan\b/i, '').trim(); if (!v) { paint(); const again = $('#lc2In'); if (again) { again.placeholder = 'Describe what to plan'; again.focus(); } return; } } run(v); };
    if (inp){ inp.addEventListener('input', () => { showSlash(inp); if (window.LZPlugins && LZPlugins.openPickerFor && /(^|[\s([{])@[A-Za-z0-9_-]*$/.test(inp.value.slice(0, inp.selectionStart || inp.value.length))) LZPlugins.openPickerFor(inp); }); }
    if (inp){ inp.addEventListener('paste', async e => {
      const cd = e.clipboardData; if (!cd) return;
      const files = [];
      const seen = new Set();
      const add = f => { if (f && !seen.has(f)) { seen.add(f); files.push(f); } };
      Array.from(cd.files || []).forEach(add);
      Array.from(cd.items || []).forEach(it => { if (it.kind === 'file') add(it.getAsFile()); });
      const imgs = files.filter(f => f && ((f.type || '').startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name || '')));
      if (!imgs.length) return;
      e.preventDefault();
      for (const f of imgs) {
        try {
          const dataUrl = await new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(f); });
          V.atts = V.atts || [];
          V.atts.push({ name: f.name && f.name !== 'image.png' ? f.name : 'pasted-image.png', kind: 'image', dataUrl });
        } catch (err) { toast('Could not paste that image'); }
      }
      const keep = inp.value;
      paint();
      const again = $('#lc2In'); if (again) { again.value = keep; again.focus(); }
    }); }
    if (inp){ inp.onkeydown = e => { if (window.LZPlugins && LZPlugins.pickerKeyDown && LZPlugins.pickerKeyDown(e)) return; if (e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); go(); } }; inp.oninput = () => { inp.style.height = 'auto'; inp.style.height = Math.min(220, inp.scrollHeight) + 'px'; }; }
    $$('[data-act]', r).forEach(b => b.onclick = () => { const a = b.dataset.act;
      if (a === 'send') go(); else if (a === 'attach'){ const f = $('#lc2File', r); if (f) f.click(); } else if (a === 'stop'){ V.ctl && V.ctl.abort(); } else if (a === 'home'){ V.task = null; paint(); }
      else if (a === 'zip'){ const m = lastFiles(V.task); dl((V.task.title.replace(/[^\w-]+/g, '-').slice(0, 40) || 'lokicode') + '.zip', zip(Object.entries(m).map(([path, code]) => ({ path, code })))); }
      else if (a === 'plugins'){ const i2 = $('#lc2In', r); if (i2){ i2.focus(); if (!/(^|\s)@$/.test(i2.value)) i2.value = (i2.value ? i2.value + ' ' : '') + '@'; i2.setSelectionRange(i2.value.length, i2.value.length); if (window.LZPlugins && LZPlugins.openPickerFor) LZPlugins.openPickerFor(i2); } }
      else if (a === 'github'){ pickGithubRepo(); }
      else if (a === 'studio'){ if (window.LokiCodeStudio) window.LokiCodeStudio.open(); }
      else if (a === 'modelmenu'){ openModelMenu(b); } });
    $$('[data-mode]', r).forEach(b => b.onclick = () => { V.mode = b.dataset.mode; $$('[data-mode]', r).forEach(x => x.classList.toggle('on', x === b)); });
    $$('[data-sug]', r).forEach(b => b.onclick = () => { inp.value = b.dataset.sug; inp.focus(); });
    $$('[data-task]', r).forEach(b => b.onclick = () => { V.task = env().tasks.find(t => t.id === b.dataset.task); paint(); });
    const file = $('#lc2File', r);
    if (file) file.onchange = async () => {
      const files = Array.from(file.files || []);
      file.value = '';
      for (const f of files) {
        try {
          if ((f.type || '').startsWith('image/')) {
            const dataUrl = await new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(f); });
            V.atts.push({ name: f.name, kind: 'image', dataUrl });
          } else if (window.LZ && typeof LZ.extractFileText === 'function') {
            const out = await LZ.extractFileText(f);
            V.atts.push({ name: f.name, kind: 'file', text: String((out && out.text) || '') });
          } else {
            const text = await f.text();
            V.atts.push({ name: f.name, kind: 'file', text });
          }
        } catch (err) { toast((err && err.message) || 'Could not read that file'); }
      }
      const keep = inp ? inp.value : '';
      paint();
      const again = $('#lc2In'); if (again) { again.value = keep; again.focus(); }
    };
    $$('[data-rmatt]', r).forEach(b => b.onclick = () => { V.atts.splice(Number(b.dataset.rmatt), 1); const keep = inp ? inp.value : ''; paint(); const again = $('#lc2In'); if (again) again.value = keep; });
  }
  function paint(){ const r = root(); if (!r) return; if (V.task && !env().tasks.includes(V.task)) V.task = null; if (V.task) thread(r); else home(r); bind(r); if (document.documentElement.classList.contains('rd41')) side(); }
  const isCodeSurface = () => { try { return String(localStorage.getItem('lz.rd41.surface') || '').replace(/"/g, '') === 'code'; } catch(_){ return false; } };
  function syncClass(){ const cv = $('#codeView'); const on = !!(cv && cv.classList.contains('active')); document.documentElement.classList.toggle('rd-code', on || (document.documentElement.classList.contains('rd41') && isCodeSurface())); if (on) paint(); else if (document.documentElement.classList.contains('rd41')) side(); }
  window.LokiCode = {
    onShow(){ syncClass(); paint(); },
    open(o){ o = o || {}; const lang = String(o.lang || 'txt').toLowerCase(); const ext = { python: 'py', javascript: 'js', typescript: 'ts', csharp: 'cs', 'c++': 'cpp', html: 'html', lsl: 'lsl', java: 'java', go: 'go', rust: 'rs', matlab: 'm' }[lang] || lang;
      const named = String(o.name || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.\.+/g, '.').trim();
      const path = /\.[a-z0-9]+$/i.test(named) ? named : 'main.' + ext;
      const e = env(); const t = { id: 't' + uid(), title: 'Imported ' + (named || (LANGS[ext] || ext) + ' code'), created: now(), updated: now(), status: 'done', thread: [{ role: 'user', content: 'Imported code from chat', ts: now() }, { role: 'assistant', content: '', status: 'done', ms: 0, files: [{ path, lang: ext, code: String(o.code || ''), isNew: true }], log: [] }] };
      e.tasks.unshift(t); save(); V.task = t; if (window.LZRD41) LZRD41.setSurface('code'); else $('#openLokiCode') && $('#openLokiCode').click(); setTimeout(paint, 80); },
    // auth_teams.js merges server envs into localStorage (`lz.rd41.envs`) on
    // sync; reload from there so the UI (and the next save()) sees the merge
    // instead of clobbering it with the in-memory copy.
    applyServerCodeState(){
      if (V.busy) return;
      try {
        const next = JSON.parse(localStorage.getItem(KEY) || '[]');
        if (!Array.isArray(next) || !next.length) return;
        const clean = next.filter(e => e && e.id && !deletedEnvs()[e.id]).map(e => Object.assign({ tasks: [] }, e, { tasks: (e.tasks || []).filter(t => t && t.id && Array.isArray(t.thread)) }));
        if (!clean.length || JSON.stringify(clean) === JSON.stringify(envs)) return;
        envs = clean;
        if (V.task && !envs.some(e => e.tasks.some(t => t.id === V.task.id))) V.task = null;
        else if (V.task) V.task = env().tasks.find(t => t.id === V.task.id) || V.task;
        paint();
      } catch(_){}
    }, onTeamUpdate(){}, LANGS: Object.keys(LANGS), run: (p) => run(p), _v: V
  };
  window.addEventListener('rd41:surface', () => setTimeout(syncClass, 80));
  const start = () => { ensure(); syncClass(); new MutationObserver(syncClass).observe($('#codeView') || document.body, { attributes: true, attributeFilter: ['class'] }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

/* =====================================================================
 * LokiCode Studio (additive): multi-file IDE on top of the task thread.
 * File tree + tabs, multi-file project, run/preview, terminal panel,
 * diff view, search in files, format, download zip/project, templates,
 * AI actions (explain/fix/refactor/tests) via window.LZ.chat or
 * POST /api/chat, autosave + snapshot history (localStorage).
 * Opens from the Studio button beside the LokiCode model controls, or
 * window.LokiCodeStudio.open(files?). Imports the current task's files.
 * RD41 black/gray/white, no emojis, mobile + desktop.
 * ===================================================================== */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.from((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var ICON = function (p) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>'; };
  var IC = {
    code: ICON('<path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"/>'),
    close: ICON('<path d="M6 6l12 12M18 6 6 18"/>'), plus: ICON('<path d="M12 5v14M5 12h14"/>'),
    run: ICON('<path d="M7 5v14l12-7z"/>'), eye: ICON('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'),
    term: ICON('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="m7.5 10 2.5 2-2.5 2M12.5 14.5h4"/>'),
    diff: ICON('<path d="M12 4v16M5 8h4M15 8h4M5 16h4M15 16h4"/>'),
    search: ICON('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
    fmt: ICON('<path d="M4 6h16M7 12h10M10 18h4"/>'),
    zip: ICON('<path d="M6 3.5h9l4 4v13H6z"/><path d="M11 3.5v2h2v2h-2v2h2v2h-2"/>'),
    spark: ICON('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>'),
    clock: ICON('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    file: ICON('<path d="M14 3.5H7.5A2 2 0 0 0 5.5 5.5v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5"/>'),
    folder: ICON('<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'),
    trash: ICON('<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>'),
    edit: ICON('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
    importI: ICON('<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14"/>'),
    menu: ICON('<path d="M4 7h16M4 12h16M4 17h16"/>')
  };
  var KEY = 'lz.lcstudio.v1';
  var RUN_LANG = { py: 'python', js: 'javascript', mjs: 'javascript', ts: 'typescript', java: 'java', cpp: 'cpp', c: 'cpp', cs: 'csharp', go: 'go', rs: 'rust', rb: 'ruby', php: 'php' };
  var TEMPLATES = {
    web: { name: 'Web app (HTML/CSS/JS)', files: {
      'index.html': '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>My App</title>\n<link rel="stylesheet" href="style.css">\n</head>\n<body>\n<main>\n<h1>Hello, LokiCode</h1>\n<p id="msg">Edit the files, then press Run.</p>\n<button id="btn">Click me</button>\n</main>\n<script src="main.js"><\/script>\n</body>\n</html>\n',
      'style.css': 'body{margin:0;background:#0a0a0a;color:#ececec;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}\nmain{text-align:center;padding:24px}\nbutton{background:#ececec;color:#0a0a0a;border:0;border-radius:999px;padding:10px 22px;font-weight:600;cursor:pointer}\n',
      'main.js': 'let count = 0;\ndocument.getElementById("btn").addEventListener("click", () => {\n  count++;\n  document.getElementById("msg").textContent = "Clicked " + count + " time(s)";\n  console.log("click", count);\n});\nconsole.log("app ready");\n'
    } },
    python: { name: 'Python script', files: { 'main.py': 'def main():\n    name = input("Your name: ") or "world"\n    print(f"Hello, {name}!")\n    for i in range(1, 6):\n        print(i, i * i)\n\nif __name__ == "__main__":\n    main()\n', 'README.md': '# Python script\n\nPress Run. Type stdin in the terminal panel first if needed.\n' } },
    node: { name: 'Node API sketch', files: { 'server.js': 'const http = require("http");\nconst server = http.createServer((req, res) => {\n  res.writeHead(200, { "Content-Type": "application/json" });\n  res.end(JSON.stringify({ ok: true, path: req.url }));\n});\nserver.listen(3000, () => console.log("listening on :3000"));\n', 'package.json': '{\n  "name": "my-api",\n  "version": "1.0.0",\n  "scripts": { "start": "node server.js" }\n}\n' } },
    lsl: { name: 'LSL script', files: { 'door.lsl': 'default\n{\n    state_entry()\n    {\n        llSay(0, "Door ready. Touch me.");\n    }\n    touch_start(integer n)\n    {\n        llSay(0, "Opening for " + llDetectedName(0));\n    }\n}\n' } },
    blank: { name: 'Blank project', files: { 'main.txt': 'Start writing.\n' } }
  };
  var S = {
    open: false, project: 'My project', files: {}, order: [], tabs: [], active: null,
    panel: 'terminal', term: [], baseline: {}, history: [], aiOut: '', aiCode: null,
    searchQ: '', stdin: '', savedAt: 0, treeOpen: false, frFind: '', frRepl: '', toolsMsg: '', lint: null, paletteQ: ''
  };
  try {
    var saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved && saved.files && Object.keys(saved.files).length) {
      S.project = saved.project || S.project; S.files = saved.files;
      S.order = saved.order || Object.keys(saved.files);
      S.tabs = saved.tabs || []; S.active = saved.active || S.order[0];
      S.baseline = saved.baseline || {}; S.history = saved.history || [];
    }
  } catch (_) {}
  if (!Object.keys(S.files).length) loadTemplate('web', true);
  var root = null, saveTimer = 0;

  function loadTemplate(id, silent) {
    var t = TEMPLATES[id] || TEMPLATES.web;
    S.files = JSON.parse(JSON.stringify(t.files));
    S.order = Object.keys(S.files);
    S.tabs = S.order.slice(0, 3);
    S.active = S.order[0];
    S.baseline = JSON.parse(JSON.stringify(S.files));
    if (!silent) { snapshot('Template: ' + t.name); persist(); render(); log('Loaded template: ' + t.name); }
  }
  function snapshot(label) {
    S.history.unshift({ id: Date.now(), label: label || 'Autosave', files: JSON.parse(JSON.stringify(S.files)), project: S.project });
    S.history = S.history.slice(0, 20);
  }
  function persist() {
    S.savedAt = Date.now();
    try {
      localStorage.setItem(KEY, JSON.stringify({ project: S.project, files: S.files, order: S.order, tabs: S.tabs, active: S.active, baseline: S.baseline, history: S.history.slice(0, 10) }));
    } catch (_) {
      try { localStorage.setItem(KEY, JSON.stringify({ project: S.project, files: S.files, order: S.order, tabs: S.tabs, active: S.active, baseline: {}, history: [] })); } catch (__) {}
    }
    var el = root && $('#lcsSaved', root);
    if (el) el.textContent = 'Autosaved ' + new Date(S.savedAt).toLocaleTimeString();
  }
  function autosave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      var last = S.history[0];
      if (!last || Date.now() - last.id > 60000) snapshot('Autosave');
      persist();
    }, 700);
  }
  function log(line, kind) {
    S.term.push({ text: String(line), kind: kind || 'out', ts: Date.now() });
    if (S.term.length > 400) S.term = S.term.slice(-400);
    if (S.open && S.panel === 'terminal') renderPanel();
  }
  function extOf(p) { var m = String(p).toLowerCase().match(/\.([a-z0-9]+)$/); return m ? m[1] : 'txt'; }
  function openFile(path) {
    if (!(path in S.files)) return;
    if (S.tabs.indexOf(path) < 0) S.tabs.push(path);
    S.active = path; S.treeOpen = false;
    persist(); render();
  }
  function importFromTask() {
    var map = {};
    try {
      var t = window.LokiCode && LokiCode._v && LokiCode._v.task;
      if (t) t.thread.forEach(function (m) {
        if (m.role === 'assistant') (m.files || []).forEach(function (f) { map[f.path] = f.code; });
      });
    } catch (_) {}
    var paths = Object.keys(map);
    if (!paths.length) { log('No files in the current LokiCode task to import.', 'err'); S.panel = 'terminal'; render(); return false; }
    snapshot('Before task import');
    S.files = map; S.order = paths; S.tabs = paths.slice(0, 4); S.active = paths[0];
    S.baseline = JSON.parse(JSON.stringify(map));
    persist(); render();
    log('Imported ' + paths.length + ' file(s) from the current task.');
    return true;
  }
  /* tiny store-only zip */
  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zipBlob(files) {
    var enc = new TextEncoder(), parts = [], cen = [], off = 0;
    var u16 = function (v) { return [v & 255, (v >>> 8) & 255]; };
    var u32 = function (v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; };
    files.forEach(function (f) {
      var name = enc.encode(f.path.replace(/^\/+/, '')), data = enc.encode(f.code), c = crc32(data);
      var head = [0x50, 0x4b, 3, 4].concat(u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(c), u32(data.length), u32(data.length), u16(name.length), u16(0));
      parts.push(new Uint8Array(head), name, data);
      cen.push(new Uint8Array([0x50, 0x4b, 1, 2].concat(u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(c), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(off))), name);
      off += head.length + name.length + data.length;
    });
    var csz = cen.reduce(function (a, b) { return a + b.length; }, 0);
    var end = new Uint8Array([0x50, 0x4b, 5, 6].concat(u16(0), u16(0), u16(files.length), u16(files.length), u32(csz), u32(off), u16(0)));
    return new Blob(parts.concat(cen, [end]), { type: 'application/zip' });
  }
  function download(name, blob) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  /* line diff (LCS, capped) */
  function diffLines(a, b) {
    var A = String(a == null ? '' : a).split('\n'), B = String(b == null ? '' : b).split('\n');
    if (A.length * B.length > 400000) {
      return B.map(function (l) { return { t: '+', l: l }; });
    }
    var dp = [];
    for (var i = 0; i <= A.length; i++) dp.push(new Uint32Array(B.length + 1));
    for (var x = A.length - 1; x >= 0; x--) for (var y = B.length - 1; y >= 0; y--) {
      dp[x][y] = A[x] === B[y] ? dp[x + 1][y + 1] + 1 : Math.max(dp[x + 1][y], dp[x][y + 1]);
    }
    var out = [], i2 = 0, j2 = 0;
    while (i2 < A.length && j2 < B.length) {
      if (A[i2] === B[j2]) { out.push({ t: ' ', l: A[i2] }); i2++; j2++; }
      else if (dp[i2 + 1][j2] >= dp[i2][j2 + 1]) { out.push({ t: '-', l: A[i2] }); i2++; }
      else { out.push({ t: '+', l: B[j2] }); j2++; }
    }
    while (i2 < A.length) out.push({ t: '-', l: A[i2++] });
    while (j2 < B.length) out.push({ t: '+', l: B[j2++] });
    return out;
  }
  function formatCode(path, code) {
    var ext = extOf(path);
    try {
      if (ext === 'json') return JSON.stringify(JSON.parse(code), null, 2) + '\n';
    } catch (_) { log('Format: invalid JSON, left unchanged.', 'err'); return code; }
    var lines = String(code).replace(/\r\n/g, '\n').split('\n').map(function (l) { return l.replace(/\s+$/, ''); });
    if (['js', 'mjs', 'ts', 'css', 'html', 'java', 'c', 'cpp', 'cs', 'go', 'rs', 'lsl', 'php'].indexOf(ext) >= 0) {
      var depth = 0, out = [];
      lines.forEach(function (raw) {
        var line = raw.trim();
        if (!line) { out.push(''); return; }
        var closes = /^[}\])]/.test(line) ? 1 : 0;
        out.push('  '.repeat(Math.max(0, depth - closes)) + line);
        var opens = (line.match(/[{[(]/g) || []).length;
        var shut = (line.match(/[}\])]/g) || []).length;
        depth = Math.max(0, depth + opens - shut);
      });
      lines = out;
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '\n');
  }

  function previewDoc() {
    var htmlPath = S.order.find(function (p) { return /(^|\/)index\.html$/i.test(p); }) || S.order.find(function (p) { return extOf(p) === 'html'; });
    var css = S.order.filter(function (p) { return extOf(p) === 'css'; }).map(function (p) { return S.files[p]; }).join('\n');
    var js = S.order.filter(function (p) { return ['js', 'mjs'].indexOf(extOf(p)) >= 0; }).map(function (p) { return S.files[p]; }).join('\n;\n');
    var hook = '<script>(function(){var send=function(k,a){parent.postMessage({lcsConsole:k,text:Array.from(a).map(function(x){try{return typeof x==="string"?x:JSON.stringify(x)}catch(e){return String(x)}}).join(" ")},"*")};["log","info","warn","error"].forEach(function(k){var o=console[k];console[k]=function(){send(k,arguments);o.apply(console,arguments)}});window.addEventListener("error",function(e){send("error",[e.message])})})();<\/script>';
    if (htmlPath) {
      var doc = S.files[htmlPath];
      doc = doc.replace(/<link[^>]+href=["'][^"']+\.css["'][^>]*>/gi, '');
      doc = doc.replace(/<script[^>]+src=["'][^"']+\.js["'][^>]*><\/script>/gi, '');
      if (css) doc = doc.replace(/<\/head>/i, '<style>' + css + '</style></head>');
      doc = doc.replace(/<\/body>/i, hook + (js ? '<script>' + js + '<\/script>' : '') + '</body>');
      if (!/<\/body>/i.test(doc)) doc += hook + (js ? '<script>' + js + '<\/script>' : '');
      return doc;
    }
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{background:#0a0a0a;color:#ececec;font-family:system-ui,sans-serif;padding:20px}' + css + '</style></head><body>' + hook + (js ? '<script>' + js + '<\/script>' : '<p>No HTML or JS file to preview.</p>') + '</body></html>';
  }
  async function runProject() {
    var path = S.active, ext = extOf(path || '');
    var hasWeb = S.order.some(function (p) { return extOf(p) === 'html'; });
    if (hasWeb || ext === 'html' || ext === 'js' || ext === 'mjs') {
      S.panel = 'preview'; render();
      log('$ preview ' + (hasWeb ? 'index.html' : path));
      return;
    }
    var lang = RUN_LANG[ext];
    if (!lang) { S.panel = 'terminal'; log('No runner for .' + ext + ' files. Try HTML/JS preview, or Python/JS/Java/C++/Go/Rust via Run.', 'err'); render(); return; }
    S.panel = 'terminal'; render();
    log('$ run ' + path + ' (' + lang + ')');
    try {
      var hd = { 'Content-Type': 'application/json' };
      var tk = localStorage.getItem('lz.authToken'); if (tk) hd['x-lz-token'] = tk;
      var r = await fetch('/api/run', { method: 'POST', headers: hd, body: JSON.stringify({ lang: lang, code: S.files[path], stdin: S.stdin || '' }) });
      var j = await r.json().catch(function () { return {}; });
      if (j.stdout || j.output) log(j.stdout || j.output);
      if (j.stderr) log(j.stderr, 'err');
      if (j.error) log(j.error, 'err');
      if (!j.stdout && !j.output && !j.stderr && !j.error) log(r.ok ? '(no output)' : 'Run failed (' + r.status + ')', r.ok ? 'out' : 'err');
    } catch (e) { log('Run failed: ' + e.message, 'err'); }
    renderPanel();
  }
  async function aiChat(messages) {
    if (window.LZ && typeof LZ.chat === 'function') {
      var out = await LZ.chat(messages, { tier: 'stark', ultron: localStorage.getItem('lz.rd41.lcModel') !== 'stark', level: 2, maxTokens: 6000 });
      return typeof out === 'string' ? out : (out && (out.text || out.content)) || '';
    }
    var hd = { 'Content-Type': 'application/json' };
    var tk = localStorage.getItem('lz.authToken'); if (tk) hd['x-lz-token'] = tk;
    var r = await fetch('/api/chat', { method: 'POST', headers: hd, body: JSON.stringify({ messages: messages, tier: 'stark', ultron: localStorage.getItem('lz.rd41.lcModel') !== 'stark', level: 2, maxTokens: 6000 }) });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(j.error || ('Chat failed (' + r.status + ')'));
    return j.text || j.content || j.reply || '';
  }
  async function aiAction(action) {
    var path = S.active;
    if (!path) return;
    var code = S.files[path];
    var sel = '';
    var ed = root && $('#lcsEditor', root);
    if (ed && ed.selectionStart !== ed.selectionEnd) sel = code.slice(ed.selectionStart, ed.selectionEnd);
    var target = sel || code;
    var prompts = {
      explain: 'Explain this code clearly and concisely: what it does, how, and any risks.',
      fix: 'Fix bugs and issues in this code. Reply with the complete corrected file in one fenced code block, then a short list of what you changed.',
      refactor: 'Refactor this code for clarity without changing behavior. Reply with the complete refactored file in one fenced code block, then a short summary.',
      tests: 'Write tests for this code. Reply with the complete test file in one fenced code block, then how to run them.'
    };
    S.panel = 'ai'; S.aiOut = 'Working on ' + action + ' for ' + path + '...'; S.aiCode = null; render();
    try {
      var text = await aiChat([
        { role: 'system', content: 'You are LokiCode, a senior engineer. Be precise. Never mention AI vendors or models.' },
        { role: 'user', content: prompts[action] + '\n\nFile: ' + path + '\nProject files: ' + S.order.join(', ') + '\n\n```' + extOf(path) + '\n' + target.slice(0, 24000) + '\n```' }
      ]);
      S.aiOut = text || '(empty reply)';
      var m = String(text).match(/```[\w+.#-]*\n([\s\S]*?)```/);
      if (m && action !== 'explain') S.aiCode = { action: action, path: action === 'tests' ? path.replace(/(\.[^.]+)$/, '.test$1') : path, code: m[1] };
    } catch (e) {
      S.aiOut = 'AI unavailable: ' + e.message;
    }
    render();
  }

  /* ---------- Studio Tools (8 features) ----------
     1 Command palette (Ctrl/Cmd+K)  2 Find & replace in project
     3 Lint / quality check          4 Snippets library
     5 README generator              6 Project stats
     7 Duplicate file                8 Export single-file HTML */
  var SNIPPETS = {
    fetch: { name: 'Fetch JSON (JS)', code: 'async function getJSON(url) {\n  const res = await fetch(url);\n  if (!res.ok) throw new Error("HTTP " + res.status);\n  return res.json();\n}\n' },
    debounce: { name: 'Debounce (JS)', code: 'function debounce(fn, ms) {\n  let t;\n  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };\n}\n' },
    lslTouch: { name: 'LSL touch + menu', code: 'default\n{\n    touch_start(integer n)\n    {\n        llDialog(llDetectedKey(0), "Choose:", ["Open", "Close"], -12345);\n        llListen(-12345, "", llDetectedKey(0), "");\n    }\n    listen(integer channel, string name, key id, string msg)\n    {\n        llSay(0, name + " chose " + msg);\n    }\n}\n' },
    pyMain: { name: 'Python main + argparse', code: 'import argparse\n\ndef main():\n    ap = argparse.ArgumentParser()\n    ap.add_argument("--name", default="world")\n    args = ap.parse_args()\n    print(f"Hello, {args.name}!")\n\nif __name__ == "__main__":\n    main()\n' },
    htmlCard: { name: 'HTML card (dark)', code: '<section class="card">\n  <h2>Title</h2>\n  <p>Text goes here.</p>\n  <button>Action</button>\n</section>\n<style>\n.card{background:#111;color:#ececec;border:1px solid #262626;border-radius:16px;padding:20px;max-width:420px;font-family:system-ui}\n.card button{background:#ececec;color:#111;border:0;border-radius:999px;padding:9px 18px;font-weight:600;cursor:pointer}\n</style>\n' },
    tryCatch: { name: 'Try/catch wrapper (JS)', code: 'async function safe(fn) {\n  try { return { ok: true, value: await fn() }; }\n  catch (err) { console.error(err); return { ok: false, error: String(err && err.message || err) }; }\n}\n' }
  };
  function projectStats() {
    var files = S.order.length, lines = 0, chars = 0, byExt = {}, todos = 0;
    S.order.forEach(function (p) {
      var c = S.files[p] || ''; lines += c.split('\n').length; chars += c.length;
      byExt[extOf(p)] = (byExt[extOf(p)] || 0) + 1;
      todos += (c.match(/\b(TODO|FIXME)\b/g) || []).length;
    });
    return { files: files, lines: lines, chars: chars, kb: Math.round(chars / 102.4) / 10, byExt: byExt, todos: todos,
      changed: S.order.filter(function (p) { return S.baseline[p] !== S.files[p]; }).length };
  }
  function lintProject() {
    var out = [];
    S.order.forEach(function (p) {
      var c = S.files[p] || '', ext = extOf(p);
      c.split('\n').forEach(function (line, i) {
        if (/\b(TODO|FIXME)\b/.test(line)) out.push({ p: p, line: i + 1, kind: 'todo', text: line.trim().slice(0, 120) });
        if (/(console\.log|print\(|llSay\(0)/.test(line) && ext !== 'md') out.push({ p: p, line: i + 1, kind: 'debug', text: line.trim().slice(0, 120) });
        if (line.length > 160) out.push({ p: p, line: i + 1, kind: 'long', text: line.length + ' chars: ' + line.trim().slice(0, 90) });
        if (/[ \t]+$/.test(line)) out.push({ p: p, line: i + 1, kind: 'space', text: 'Trailing whitespace' });
      });
      [['{', '}'], ['(', ')'], ['[', ']']].forEach(function (pr) {
        var a = c.split(pr[0]).length - 1, b = c.split(pr[1]).length - 1;
        if (a !== b && ['js','mjs','ts','tsx','jsx','java','c','cpp','cs','go','rs','lsl','css'].indexOf(ext) >= 0)
          out.push({ p: p, line: 1, kind: 'brackets', text: 'Unbalanced ' + pr[0] + pr[1] + ' (' + a + ' vs ' + b + ')' });
      });
      if (ext === 'json') { try { JSON.parse(c); } catch (e) { out.push({ p: p, line: 1, kind: 'json', text: 'Invalid JSON: ' + e.message.slice(0, 90) }); } }
    });
    S.lint = out.slice(0, 200);
    return S.lint;
  }
  function findReplaceAll(find, repl) {
    if (!find) return 0;
    snapshot('Before find & replace');
    var n = 0;
    S.order.forEach(function (p) {
      var parts = S.files[p].split(find);
      if (parts.length > 1) { n += parts.length - 1; S.files[p] = parts.join(repl); }
    });
    persist(); return n;
  }
  function duplicateFile(path) {
    if (!(path in S.files)) return null;
    var dot = path.lastIndexOf('.'), base = dot > 0 ? path.slice(0, dot) : path, ext = dot > 0 ? path.slice(dot) : '';
    var name = base + '-copy' + ext, i = 2;
    while (name in S.files) name = base + '-copy' + (i++) + ext;
    S.files[name] = S.files[path]; S.order.push(name); persist(); openFile(name);
    return name;
  }
  function generateReadme() {
    var st = projectStats();
    var lines = ['# ' + S.project, '', 'Built with LokiCode Studio.', '',
      '## Files', ''].concat(S.order.map(function (p) {
        return '- `' + p + '` — ' + (S.files[p].split('\n').length) + ' lines';
      })).concat(['', '## Run', '',
        S.order.some(function (p) { return extOf(p) === 'html'; }) ? 'Open `index.html` in a browser, or press Run in LokiCode Studio.'
        : S.order.some(function (p) { return extOf(p) === 'py'; }) ? 'Run `python main.py`.'
        : S.order.some(function (p) { return extOf(p) === 'lsl'; }) ? 'Paste the .lsl script into a prim in Second Life / OpenSimulator.'
        : 'Press Run in LokiCode Studio.',
        '', '## Stats', '', '- Files: ' + st.files, '- Lines: ' + st.lines, '- Size: ' + st.kb + ' KB', '']);
    if (!('README.md' in S.files)) S.order.push('README.md');
    S.files['README.md'] = lines.join('\n'); persist(); openFile('README.md');
    return 'README.md';
  }
  function insertSnippet(id) {
    var sn = SNIPPETS[id]; if (!sn || !S.active) return false;
    snapshot('Before snippet');
    var ed = root && $('#lcsEditor', root);
    if (ed && document.activeElement === ed) {
      ed.setRangeText(sn.code, ed.selectionStart, ed.selectionEnd, 'end');
      S.files[S.active] = ed.value;
    } else {
      S.files[S.active] = (S.files[S.active] || '') + (S.files[S.active] && !/\n$/.test(S.files[S.active]) ? '\n' : '') + sn.code;
    }
    persist(); render(); log('Inserted snippet: ' + sn.name + ' into ' + S.active);
    return true;
  }
  function paletteActions() {
    var acts = S.order.map(function (p) { return { label: 'Open ' + p, run: function () { openFile(p); } }; });
    [['Run project', runProject], ['Format active file', function () { if (S.active) { S.files[S.active] = formatCode(S.active, S.files[S.active]); persist(); render(); } }],
     ['Download zip', function () { var b = $('#lcsZip', root); if (b) b.click(); }],
     ['Lint project', function () { lintProject(); S.panel = 'tools'; render(); }],
     ['Generate README', generateReadme],
     ['Export single-file HTML', function () { download(S.project.replace(/[^\w-]+/g, '-').toLowerCase() + '.html', new Blob([previewDoc()], { type: 'text/html' })); }],
     ['Duplicate active file', function () { if (S.active) duplicateFile(S.active); }],
     ['Import task files', importFromTask]
    ].forEach(function (a) { acts.push({ label: a[0], run: a[1] }); });
    ['preview','terminal','diff','search','ai','history','tools'].forEach(function (pn) {
      acts.push({ label: 'Panel: ' + pn, run: function () { S.panel = pn; render(); } });
    });
    Object.keys(SNIPPETS).forEach(function (id) {
      acts.push({ label: 'Snippet: ' + SNIPPETS[id].name, run: function () { insertSnippet(id); } });
    });
    return acts;
  }
  function openPalette() {
    closePalette();
    var wrap = document.createElement('div');
    wrap.id = 'lcsPalette'; wrap.className = 'lcs-palette';
    wrap.innerHTML = '<div class="lcs-pal-box"><input id="lcsPalIn" dir="auto" placeholder="Type a command or file name... (Esc closes)"><div id="lcsPalList"></div></div>';
    document.body.appendChild(wrap);
    var inp = $('#lcsPalIn', wrap), list = $('#lcsPalList', wrap);
    function paint() {
      var q = inp.value.trim().toLowerCase();
      var acts = paletteActions().filter(function (a) { return !q || a.label.toLowerCase().indexOf(q) >= 0; }).slice(0, 14);
      list.innerHTML = acts.length ? acts.map(function (a, i) {
        return '<button type="button" class="lcs-pal-item" data-pal="' + i + '">' + esc(a.label) + '</button>';
      }).join('') : '<p class="lcs-empty">No matching command.</p>';
      $$('[data-pal]', list).forEach(function (b) {
        b.onclick = function () { var a = acts[Number(b.dataset.pal)]; closePalette(); if (a) a.run(); };
      });
      inp.onkeydown = function (e) {
        if (e.key === 'Enter' && acts[0]) { closePalette(); acts[0].run(); }
        if (e.key === 'Escape') closePalette();
      };
    }
    inp.addEventListener('input', paint);
    wrap.addEventListener('mousedown', function (e) { if (e.target === wrap) closePalette(); });
    paint(); inp.focus();
  }
  function closePalette() { var w = document.getElementById('lcsPalette'); if (w) w.remove(); }
  function toolsHtml() {
    var st = projectStats();
    var lint = S.lint;
    return '<div class="lcs-tools">' +
      (S.toolsMsg ? '<p class="lcs-toolsmsg">' + esc(S.toolsMsg) + '</p>' : '') +
      '<div class="lcs-toolsec"><b>Project stats</b><div class="lcs-statgrid">' +
        [['Files', st.files], ['Lines', st.lines], ['Size', st.kb + ' KB'], ['Changed', st.changed], ['TODO/FIXME', st.todos],
         ['Types', Object.keys(st.byExt).map(function (e) { return e + ' x' + st.byExt[e]; }).join(', ') || '-']]
        .map(function (x) { return '<span><small>' + x[0] + '</small><b>' + esc(String(x[1])) + '</b></span>'; }).join('') +
      '</div></div>' +
      '<div class="lcs-toolsec"><b>Find &amp; replace (all files)</b>' +
        '<input id="lcsFrFind" dir="auto" placeholder="Find" value="' + esc(S.frFind) + '">' +
        '<input id="lcsFrRepl" dir="auto" placeholder="Replace with" value="' + esc(S.frRepl) + '">' +
        '<button type="button" class="lcs-btn sm primary" id="lcsFrGo">Replace all</button></div>' +
      '<div class="lcs-toolsec"><b>Lint / quality</b>' +
        '<button type="button" class="lcs-btn sm" id="lcsLintGo">Run lint</button>' +
        (lint == null ? '<p class="lcs-empty">Checks TODOs, debug prints, long lines, trailing space, bracket balance and JSON validity.</p>'
          : lint.length ? lint.map(function (h) {
              return '<button type="button" class="lcs-hit" data-hit="' + esc(h.p) + '" data-line="' + h.line + '"><b dir="ltr">' + esc(h.p) + ':' + h.line + ' [' + h.kind + ']</b><span dir="auto">' + esc(h.text) + '</span></button>';
            }).join('')
          : '<p class="lcs-empty">Clean. No issues found.</p>') + '</div>' +
      '<div class="lcs-toolsec"><b>Snippets</b><div class="lcs-airow">' +
        Object.keys(SNIPPETS).map(function (id) { return '<button type="button" class="lcs-btn sm" data-snip="' + id + '">' + esc(SNIPPETS[id].name) + '</button>'; }).join('') +
      '</div></div>' +
      '<div class="lcs-toolsec"><b>Generate / export</b><div class="lcs-airow">' +
        '<button type="button" class="lcs-btn sm" id="lcsReadme">README.md</button>' +
        '<button type="button" class="lcs-btn sm" id="lcsSingleHtml">Single-file HTML</button>' +
        '<button type="button" class="lcs-btn sm" id="lcsDup">Duplicate active file</button>' +
        '<button type="button" class="lcs-btn sm" id="lcsPaletteBtn">Command palette (Ctrl+K)</button>' +
      '</div></div></div>';
  }
  function treeHtml() {
    var dirs = {};
    S.order.forEach(function (p) {
      var parts = p.split('/');
      var dir = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
      (dirs[dir] = dirs[dir] || []).push(p);
    });
    return Object.keys(dirs).sort().map(function (dir) {
      return (dir ? '<div class="lcs-dir">' + IC.folder + esc(dir) + '</div>' : '') +
        dirs[dir].map(function (p) {
          var dirty = S.baseline[p] !== S.files[p];
          return '<div class="lcs-file' + (p === S.active ? ' on' : '') + '" data-file="' + esc(p) + '" role="button" tabindex="0">' + IC.file +
            '<span dir="ltr">' + esc(p.split('/').pop()) + '</span>' + (dirty ? '<i class="lcs-dot" title="Changed since baseline"></i>' : '') +
            '<button type="button" class="lcs-mini" data-rename="' + esc(p) + '" aria-label="Rename ' + esc(p) + '">' + IC.edit + '</button>' +
            '<button type="button" class="lcs-mini" data-duplicate="' + esc(p) + '" aria-label="Duplicate ' + esc(p) + '" title="Duplicate">' + IC.plus + '</button>' +
            '<button type="button" class="lcs-mini" data-delete="' + esc(p) + '" aria-label="Delete ' + esc(p) + '">' + IC.trash + '</button></div>';
        }).join('');
    }).join('');
  }
  function panelHtml() {
    if (S.panel === 'preview') return '<iframe id="lcsFrame" title="Project preview" sandbox="allow-scripts allow-forms allow-modals"></iframe>';
    if (S.panel === 'diff') {
      var path = S.active;
      var rows = diffLines(S.baseline[path], S.files[path]);
      var changed = rows.some(function (r) { return r.t !== ' '; });
      return '<div class="lcs-diffhead">' + esc(path || '') + ' vs baseline ' +
        '<button type="button" class="lcs-btn sm" id="lcsBaseline">Set baseline to current</button></div>' +
        (changed ? '<pre class="lcs-diff">' + rows.map(function (r) {
          return '<span class="lcs-dl ' + (r.t === '+' ? 'add' : r.t === '-' ? 'del' : '') + '">' + esc(r.t + ' ' + r.l) + '</span>';
        }).join('') + '</pre>' : '<p class="lcs-empty">No changes since baseline.</p>');
    }
    if (S.panel === 'search') {
      var q = S.searchQ.trim().toLowerCase(), hits = [];
      if (q) S.order.forEach(function (p) {
        S.files[p].split('\n').forEach(function (line, i) {
          if (line.toLowerCase().indexOf(q) >= 0 && hits.length < 200) hits.push({ p: p, line: i + 1, text: line.trim().slice(0, 160) });
        });
      });
      return '<div class="lcs-searchbar">' + IC.search + '<input id="lcsSearch" dir="auto" placeholder="Search in all files" value="' + esc(S.searchQ) + '"></div>' +
        (q ? (hits.length ? hits.map(function (h) {
          return '<button type="button" class="lcs-hit" data-hit="' + esc(h.p) + '" data-line="' + h.line + '"><b dir="ltr">' + esc(h.p) + ':' + h.line + '</b><span dir="auto">' + esc(h.text) + '</span></button>';
        }).join('') : '<p class="lcs-empty">No matches.</p>') : '<p class="lcs-empty">Type to search across ' + S.order.length + ' file(s).</p>');
    }
    if (S.panel === 'ai') {
      return '<div class="lcs-ai"><div class="lcs-airow">' +
        ['explain', 'fix', 'refactor', 'tests'].map(function (a) {
          return '<button type="button" class="lcs-btn sm" data-ai="' + a + '">' + IC.spark + a[0].toUpperCase() + a.slice(1) + '</button>';
        }).join('') + '</div>' +
        (S.aiCode ? '<button type="button" class="lcs-btn sm primary" id="lcsApplyAi">Apply to ' + esc(S.aiCode.path) + '</button>' : '') +
        '<pre class="lcs-aiout" dir="auto">' + esc(S.aiOut || 'Pick an AI action for the active file (selection is used when text is selected).') + '</pre></div>';
    }
    if (S.panel === 'history') {
      return S.history.length ? S.history.map(function (h, i) {
        return '<div class="lcs-hrow"><span><b>' + esc(h.label) + '</b><small>' + new Date(h.id).toLocaleString() + ' · ' + Object.keys(h.files).length + ' file(s)</small></span>' +
          '<button type="button" class="lcs-btn sm" data-restore="' + i + '">Restore</button></div>';
      }).join('') : '<p class="lcs-empty">No snapshots yet. Autosave creates them as you edit.</p>';
    }
    if (S.panel === 'tools') return toolsHtml();
    // terminal
    return '<pre class="lcs-term" id="lcsTerm">' + (S.term.length ? S.term.map(function (l) {
      return '<span class="' + (l.kind === 'err' ? 'err' : '') + '">' + esc(l.text) + '</span>';
    }).join('\n') : 'Terminal ready. Press Run, or type stdin below for scripts that read input.') + '</pre>' +
      '<div class="lcs-stdin"><span>stdin</span><input id="lcsStdin" dir="ltr" placeholder="Input for the next run" value="' + esc(S.stdin) + '">' +
      '<button type="button" class="lcs-btn sm" id="lcsClearTerm">Clear</button></div>';
  }
  function renderPanel() {
    var el = root && $('#lcsPanelBody', root);
    if (!el) { render(); return; }
    el.innerHTML = panelHtml();
    bindPanel();
    if (S.panel === 'preview') { var fr = $('#lcsFrame', root); if (fr) fr.srcdoc = previewDoc(); }
    var term = $('#lcsTerm', root);
    if (term) term.scrollTop = term.scrollHeight;
  }
  function render() {
    if (!root || !S.open) return;
    var path = S.active;
    var lines = path ? S.files[path].split('\n').length : 0;
    root.innerHTML =
      '<header class="lcs-top">' +
        '<button type="button" class="lcs-ib lcs-treebtn" id="lcsTreeBtn" aria-label="Toggle file tree">' + IC.menu + '</button>' +
        '<span class="lcs-brand">' + IC.code + '<b>LokiCode Studio</b></span>' +
        '<input id="lcsProject" dir="auto" value="' + esc(S.project) + '" aria-label="Project name">' +
        '<select id="lcsTemplate" aria-label="New project from template"><option value="">Templates</option>' +
          Object.keys(TEMPLATES).map(function (k) { return '<option value="' + k + '">' + TEMPLATES[k].name + '</option>'; }).join('') + '</select>' +
        '<span class="lcs-sp"></span><span class="lcs-saved" id="lcsSaved">' + (S.savedAt ? 'Autosaved ' + new Date(S.savedAt).toLocaleTimeString() : 'Autosave on') + '</span>' +
        '<button type="button" class="lcs-btn" id="lcsImport" title="Import files from the current LokiCode task">' + IC.importI + 'Import task</button>' +
        '<button type="button" class="lcs-btn" id="lcsFormat">' + IC.fmt + 'Format</button>' +
        '<button type="button" class="lcs-btn" id="lcsZip">' + IC.zip + 'Download zip</button>' +
        '<button type="button" class="lcs-btn" id="lcsPaletteTop" title="Command palette (Ctrl+K)">' + IC.search + 'Commands</button>' +
        '<button type="button" class="lcs-btn primary" id="lcsRun">' + IC.run + 'Run</button>' +
        '<button type="button" class="lcs-ib" id="lcsClose" aria-label="Close Studio">' + IC.close + '</button>' +
      '</header>' +
      '<div class="lcs-body">' +
        '<aside class="lcs-tree' + (S.treeOpen ? ' open' : '') + '">' +
          '<div class="lcs-treehead"><span>Files</span><button type="button" class="lcs-mini" id="lcsNewFile" aria-label="New file">' + IC.plus + '</button></div>' +
          treeHtml() +
        '</aside>' +
        '<section class="lcs-editorwrap">' +
          '<div class="lcs-tabs">' + S.tabs.map(function (p) {
            return '<span class="lcs-tab' + (p === path ? ' on' : '') + '" data-tabfile="' + esc(p) + '"><b dir="ltr">' + esc(p.split('/').pop()) + '</b>' +
              '<button type="button" data-closetab="' + esc(p) + '" aria-label="Close tab">' + IC.close + '</button></span>';
          }).join('') + '</div>' +
          '<div class="lcs-editorrow"><pre class="lcs-gutter" id="lcsGutter">' + Array.from({ length: lines }, function (_, i) { return i + 1; }).join('\n') + '</pre>' +
          '<textarea id="lcsEditor" spellcheck="false" dir="ltr" aria-label="Code editor">' + esc(path ? S.files[path] : '') + '</textarea></div>' +
          '<div class="lcs-status"><span dir="ltr">' + esc(path || '') + '</span><span>' + lines + ' lines</span><span>' + S.order.length + ' files</span></div>' +
        '</section>' +
        '<section class="lcs-panel">' +
          '<div class="lcs-paneltabs">' +
            [['preview', IC.eye, 'Preview'], ['terminal', IC.term, 'Terminal'], ['diff', IC.diff, 'Diff'], ['search', IC.search, 'Search'], ['ai', IC.spark, 'AI'], ['tools', IC.fmt, 'Tools'], ['history', IC.clock, 'History']].map(function (t) {
              return '<button type="button" class="lcs-ptab' + (S.panel === t[0] ? ' on' : '') + '" data-panel="' + t[0] + '">' + t[1] + t[2] + '</button>';
            }).join('') +
          '</div><div class="lcs-panelbody" id="lcsPanelBody"></div>' +
        '</section>' +
      '</div>';
    bind();
    renderPanel();
  }
  function bindPanel() {
    var base = $('#lcsBaseline', root);
    if (base) base.onclick = function () { S.baseline = JSON.parse(JSON.stringify(S.files)); persist(); render(); };
    var search = $('#lcsSearch', root);
    if (search) {
      search.addEventListener('input', function () {
        S.searchQ = search.value;
        var pos = search.selectionStart;
        renderPanel();
        var again = $('#lcsSearch', root);
        if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (_) {} }
      });
    }
    $$('[data-hit]', root).forEach(function (b) {
      b.onclick = function () {
        openFile(b.dataset.hit);
        setTimeout(function () {
          var ed = $('#lcsEditor', root);
          if (!ed) return;
          var upto = ed.value.split('\n').slice(0, Number(b.dataset.line) - 1).join('\n').length + 1;
          ed.focus(); ed.setSelectionRange(upto, upto);
          ed.scrollTop = Math.max(0, (Number(b.dataset.line) - 4) * 20);
        }, 30);
      };
    });
    $$('[data-ai]', root).forEach(function (b) { b.onclick = function () { aiAction(b.dataset.ai); }; });
    var apply = $('#lcsApplyAi', root);
    if (apply) apply.onclick = function () {
      if (!S.aiCode) return;
      snapshot('Before AI ' + S.aiCode.action);
      if (!(S.aiCode.path in S.files)) S.order.push(S.aiCode.path);
      S.files[S.aiCode.path] = S.aiCode.code;
      var appliedPath = S.aiCode.path;
      S.aiCode = null; persist(); openFile(appliedPath);
      log('Applied AI result.');
      render();
    };
    $$('[data-restore]', root).forEach(function (b) {
      b.onclick = function () {
        var h = S.history[Number(b.dataset.restore)];
        if (!h) return;
        snapshot('Before restore');
        S.files = JSON.parse(JSON.stringify(h.files));
        S.order = Object.keys(S.files);
        S.tabs = S.order.slice(0, 4); S.active = S.order[0];
        persist(); render();
        log('Restored snapshot: ' + h.label);
      };
    });

    var frGo = $('#lcsFrGo', root);
    if (frGo) frGo.onclick = function () {
      S.frFind = ($('#lcsFrFind', root) || {}).value || '';
      S.frRepl = ($('#lcsFrRepl', root) || {}).value || '';
      var n = findReplaceAll(S.frFind, S.frRepl);
      S.toolsMsg = n ? ('Replaced ' + n + ' occurrence(s) of "' + S.frFind + '".') : 'No occurrences found.';
      render();
    };
    var lintGo = $('#lcsLintGo', root);
    if (lintGo) lintGo.onclick = function () { var r = lintProject(); S.toolsMsg = 'Lint: ' + r.length + ' issue(s).'; renderPanel(); };
    $$('[data-snip]', root).forEach(function (b) { b.onclick = function () { insertSnippet(b.dataset.snip); }; });
    var rd = $('#lcsReadme', root); if (rd) rd.onclick = function () { generateReadme(); };
    var sh = $('#lcsSingleHtml', root);
    if (sh) sh.onclick = function () {
      download(S.project.replace(/[^\w-]+/g, '-').toLowerCase() + '.html', new Blob([previewDoc()], { type: 'text/html' }));
      S.toolsMsg = 'Downloaded single-file HTML (CSS + JS inlined).'; renderPanel();
    };
    var dup = $('#lcsDup', root); if (dup) dup.onclick = function () { if (S.active) duplicateFile(S.active); };
    var pal = $('#lcsPaletteBtn', root); if (pal) pal.onclick = openPalette;
    var stdin = $('#lcsStdin', root);
    if (stdin) stdin.addEventListener('input', function () { S.stdin = stdin.value; });
    var clear = $('#lcsClearTerm', root);
    if (clear) clear.onclick = function () { S.term = []; renderPanel(); };
  }
  function bind() {
    $('#lcsClose', root).onclick = closeStudio;
    var palTop = $('#lcsPaletteTop', root); if (palTop) palTop.onclick = openPalette;
    $('#lcsRun', root).onclick = runProject;
    $('#lcsImport', root).onclick = importFromTask;
    $('#lcsTreeBtn', root).onclick = function () { S.treeOpen = !S.treeOpen; render(); };
    $('#lcsFormat', root).onclick = function () {
      if (!S.active) return;
      S.files[S.active] = formatCode(S.active, S.files[S.active]);
      autosave(); render(); log('Formatted ' + S.active);
    };
    $('#lcsZip', root).onclick = function () {
      download(S.project.replace(/[^\w-]+/g, '-').toLowerCase() + '.zip',
        zipBlob(S.order.map(function (p) { return { path: p, code: S.files[p] }; })));
      log('Downloaded project zip (' + S.order.length + ' files).');
    };
    var proj = $('#lcsProject', root);
    proj.addEventListener('input', function () { S.project = proj.value; autosave(); });
    var tpl = $('#lcsTemplate', root);
    tpl.onchange = function () { if (tpl.value) { snapshot('Before template'); loadTemplate(tpl.value); } };
    $('#lcsNewFile', root).onclick = function () {
      var name = prompt('New file path (folders with / are ok):', 'src/new-file.js');
      if (!name) return;
      name = name.trim().replace(/^\/+/, '');
      if (!name || name in S.files) { log('File already exists or name is empty.', 'err'); S.panel = 'terminal'; render(); return; }
      S.files[name] = ''; S.order.push(name); persist(); openFile(name);
    };
    $$('[data-file]', root).forEach(function (el) {
      el.onclick = function (e) { if (!e.target.closest('[data-rename],[data-delete],[data-duplicate]')) openFile(el.dataset.file); };
      el.onkeydown = function (e) { if (e.key === 'Enter') openFile(el.dataset.file); };
    });
    $$('[data-rename]', root).forEach(function (b) {
      b.onclick = function () {
        var old = b.dataset.rename;
        var name = prompt('Rename file:', old);
        if (!name || name.trim() === old) return;
        name = name.trim().replace(/^\/+/, '');
        if (name in S.files) { log('That name is taken.', 'err'); return; }
        S.files[name] = S.files[old]; delete S.files[old];
        S.order = S.order.map(function (p) { return p === old ? name : p; });
        S.tabs = S.tabs.map(function (p) { return p === old ? name : p; });
        if (S.active === old) S.active = name;
        if (old in S.baseline) { S.baseline[name] = S.baseline[old]; delete S.baseline[old]; }
        persist(); render();
      };
    });
    $$('[data-duplicate]', root).forEach(function (b) { b.onclick = function () { duplicateFile(b.dataset.duplicate); }; });
    $$('[data-delete]', root).forEach(function (b) {
      b.onclick = function () {
        var p = b.dataset.delete;
        if (S.order.length <= 1) { log('A project needs at least one file.', 'err'); S.panel = 'terminal'; render(); return; }
        if (!confirm('Delete ' + p + '?')) return;
        snapshot('Before delete ' + p);
        delete S.files[p];
        S.order = S.order.filter(function (x) { return x !== p; });
        S.tabs = S.tabs.filter(function (x) { return x !== p; });
        if (S.active === p) S.active = S.tabs[0] || S.order[0];
        if (!S.tabs.length) S.tabs = [S.active];
        persist(); render();
      };
    });
    $$('[data-tabfile]', root).forEach(function (el) {
      el.onclick = function (e) { if (!e.target.closest('[data-closetab]')) openFile(el.dataset.tabfile); };
    });
    $$('[data-closetab]', root).forEach(function (b) {
      b.onclick = function () {
        S.tabs = S.tabs.filter(function (p) { return p !== b.dataset.closetab; });
        if (S.active === b.dataset.closetab) S.active = S.tabs[S.tabs.length - 1] || S.order[0];
        if (!S.tabs.length && S.active) S.tabs = [S.active];
        persist(); render();
      };
    });
    $$('[data-panel]', root).forEach(function (b) {
      b.onclick = function () { S.panel = b.dataset.panel; render(); };
    });
    var ed = $('#lcsEditor', root), gutter = $('#lcsGutter', root);
    if (ed) {
      ed.addEventListener('input', function () {
        S.files[S.active] = ed.value;
        if (gutter) gutter.textContent = Array.from({ length: ed.value.split('\n').length }, function (_, i) { return i + 1; }).join('\n');
        autosave();
      });
      ed.addEventListener('scroll', function () { if (gutter) gutter.scrollTop = ed.scrollTop; });
      ed.addEventListener('keydown', function (e) {
        if (e.key === 'Tab') {
          e.preventDefault();
          var s = ed.selectionStart;
          ed.setRangeText('  ', s, ed.selectionEnd, 'end');
          ed.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); snapshot('Manual save'); persist(); log('Saved snapshot.'); }
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); runProject(); }
      });
    }
  }
  function ensureRoot() {
    if (root) return root;
    root = document.createElement('div');
    root.id = 'lcsRoot'; root.className = 'lcs-root';
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'LokiCode Studio');
    document.body.appendChild(root);
    return root;
  }
  function openStudio(files) {
    ensureRoot();
    if (files && typeof files === 'object' && Object.keys(files).length) {
      snapshot('Before open');
      S.files = JSON.parse(JSON.stringify(files));
      S.order = Object.keys(S.files); S.tabs = S.order.slice(0, 4); S.active = S.order[0];
      S.baseline = JSON.parse(JSON.stringify(S.files));
    } else if (!S._importedOnce) {
      S._importedOnce = true;
      importFromTask();
    }
    S.open = true;
    root.classList.add('on');
    document.body.classList.add('lcs-open');
    render();
  }
  function closeStudio() {
    S.open = false;
    if (root) root.classList.remove('on');
    document.body.classList.remove('lcs-open');
    persist();
  }
  window.addEventListener('message', function (e) {
    if (e.data && e.data.lcsConsole) log(e.data.text, e.data.lcsConsole === 'error' || e.data.lcsConsole === 'warn' ? 'err' : 'out');
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.open) closeStudio(); if (S.open && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); } });
  window.LokiCodeStudio = { open: openStudio, close: closeStudio, importFromTask: importFromTask, _state: S, _templates: Object.keys(TEMPLATES), _tools: { stats: projectStats, lint: lintProject, findReplace: findReplaceAll, duplicate: duplicateFile, readme: generateReadme, snippet: insertSnippet, palette: openPalette, snippets: Object.keys(SNIPPETS) } };
})();
