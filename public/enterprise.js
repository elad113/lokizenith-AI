/* Lokizenith Enterprise v2 — shared brain, mandatory skill, group + DM chat,
   /ai in chat, live voice room. Black interactive design, white buttons. */
(() => {
  let ent = null, view = 'home', pending = null;
  let stars = [], raf = 0, mx = -999, my = -999;
  let room = 'group', messages = [], replyTo = null, searchQ = '';
  let typingUsers = new Map(), typingTimer = 0, lastTypingSent = 0;
  let sseAbort = null, pollTimer = 0;
  let searchResults = null, recording = null;
  let voice = { joined: false, stream: null, peers: new Map(), muted: false, startedAt: 0, timer: 0, analysers: new Map() };

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tok = () => { try { return localStorage.getItem('lz.authToken') || ''; } catch { return ''; } };
  async function api(p, b) {
    const headers = { 'Content-Type': 'application/json' };
    if (tok()) headers['x-lz-token'] = tok();
    const r = await fetch(p, { method: b ? 'POST' : 'GET', headers, body: b ? JSON.stringify(b) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Failed');
    return j;
  }
  const timeOf = at => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dayOf = at => {
    const d = new Date(at), now = new Date();
    if (d.toDateString() === now.toDateString()) return 'Today';
    if (new Date(now - 864e5).toDateString() === d.toDateString()) return 'Yesterday';
    return d.toLocaleDateString();
  };
  const initial = n => esc(String(n || '?').trim()[0]?.toUpperCase() || '?');
  const isOnline = u => (ent?.online || []).includes(u);
  const peerOf = () => room.startsWith('dm:') ? room.slice(3) : null;
  const memberOf = u => ent?.members.find(m => m.username === u);

  function shell() {
    let o = document.getElementById('lzEnt');
    if (o) return o;
    o = document.createElement('div');
    o.id = 'lzEnt';
    o.innerHTML = '<canvas></canvas><button class="ent-x" aria-label="Close">×</button><div class="ent-box"></div><div class="ent-pop" hidden></div>';
    document.body.appendChild(o);
    o.querySelector('.ent-x').onclick = close;
    return o;
  }
  function close() {
    cancelAnimationFrame(raf);
    stopSse();
    leaveVoice(true);
    shell().classList.remove('open');
  }
  function draw() {
    const o = shell(), c = o.querySelector('canvas'), x = c.getContext('2d');
    cancelAnimationFrame(raf);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const driftScale = reduced ? .3 : 1; // still drifts, just gentler
    const resize = () => {
      const ow = c.width || innerWidth, oh = c.height || innerHeight;
      c.width = innerWidth; c.height = innerHeight;
      for (const s of stars) { s.x *= c.width / ow; s.y *= c.height / oh; }
    };
    resize();
    if (!draw._resizeBound) { draw._resizeBound = true; addEventListener('resize', () => { if (shell().classList.contains('open')) resize(); }); }
    // Every star owns a permanent slow drift (px/sec) that never decays,
    // so the field keeps moving forever even with an idle mouse.
    if (!stars.length) for (let i = 0; i < 260; i++)
      stars.push({
        x: Math.random() * c.width, y: Math.random() * c.height,
        angle: Math.random() * Math.PI * 2,
        speed: (5 + Math.random() * 11) * driftScale, // slow: 5-16 px/s
        phase: Math.random() * Math.PI * 2,
        twinkle: .4 + Math.random() * .9,
        rx: 0, ry: 0, // mouse-repulsion velocity, decays back to pure drift
        r: Math.random() * 2 + .4
      });
    let last = performance.now();
    const tick = now => {
      const dt = Math.min(.05, (now - last) / 1000); last = now;
      const t = now / 1000;
      x.clearRect(0, 0, c.width, c.height);
      for (const s of stars) {
        // Mouse / touch repulsion: smooth push away within 160px.
        const dx = s.x - mx, dy = s.y - my, d = Math.hypot(dx, dy);
        if (d < 160 && d > .01) {
          const f = (1 - d / 160) ** 2 * 340 * dt;
          s.rx += dx / d * f; s.ry += dy / d * f;
        }
        const decay = Math.exp(-2.6 * dt);
        s.rx *= decay; s.ry *= decay;
        // Continuous slow drift with a gentle wandering heading.
        const a = s.angle + Math.sin(t * .12 + s.phase) * .7;
        s.x += (Math.cos(a) * s.speed + s.rx) * dt;
        s.y += (Math.sin(a) * s.speed + s.ry) * dt;
        if (s.x < -4) s.x = c.width + 4; if (s.x > c.width + 4) s.x = -4;
        if (s.y < -4) s.y = c.height + 4; if (s.y > c.height + 4) s.y = -4;
        const alpha = .55 + .45 * (0.5 + 0.5 * Math.sin(t * s.twinkle + s.phase));
        x.beginPath(); x.arc(s.x, s.y, s.r, 0, 7);
        x.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`; x.shadowBlur = 8; x.shadowColor = '#fff'; x.fill();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    o.onmousemove = e => { mx = e.clientX; my = e.clientY; };
    o.onmouseleave = () => { mx = -999; my = -999; };
    o.ontouchmove = e => { mx = e.touches[0].clientX; my = e.touches[0].clientY; };
    o.ontouchend = () => { mx = -999; my = -999; };
  }

  /* ---------------- real-time (fetch SSE with auth header) ---------------- */
  function stopSse() { try { sseAbort?.abort(); } catch {} sseAbort = null; clearInterval(pollTimer); }
  async function startSse() {
    stopSse();
    if (!ent) return;
    sseAbort = new AbortController();
    try {
      const headers = {}; if (tok()) headers['x-lz-token'] = tok();
      const r = await fetch('/api/enterprise/events', { headers, signal: sseAbort.signal });
      if (!r.ok || !r.body) throw new Error('sse');
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = (block.match(/^event: (.+)$/m) || [])[1];
          const data = (block.match(/^data: (.+)$/m) || [])[1];
          if (ev && data) { try { onEvent(ev, JSON.parse(data)); } catch {} }
        }
      }
    } catch { /* reconnect below */ }
    if (shell().classList.contains('open') && ent) setTimeout(startSse, 2500);
  }
  function onEvent(ev, d) {
    if (!ent) return;
    if (ev === 'hello' || ev === 'presence') { ent.online = d.online || ent.online; if (d.voice) ent.voice = d.voice; softRender(); }
    else if (ev === 'members') { ent.members = d.members; ent.online = d.online || ent.online; softRender(); }
    else if (ev === 'voice') { ent.voice = d.voice; if (view === 'voice') renderVoiceTiles(); softRender(); }
    else if (ev === 'voice-signal') onVoiceSignal(d);
    else if (ev === 'announcement') { ent.announcements.unshift(d); softRender(); }
    else if (ev === 'enterprise') { refreshEnt(); }
    else if (ev === 'typing') {
      if (d.room === room && d.username !== ent.me) {
        typingUsers.set(d.username, { name: d.name, at: Date.now() });
        renderTyping();
        clearTimeout(typingTimer);
        typingTimer = setTimeout(renderTyping, 2600);
      }
    } else if (ev === 'message') {
      if (d.room === room) {
        if (!messages.some(m => m.id === d.message.id)) { messages.push(d.message); appendMessage(d.message); }
        typingUsers.delete(d.message.from); renderTyping();
        markRead(); refreshEnt();
      } else { refreshEnt(); }
    } else if (ev === 'message-update') {
      if (d.room === room) {
        const i = messages.findIndex(m => m.id === d.message.id);
        if (i >= 0) { messages[i] = d.message; renderMessages(false); }
      }
    } else if (ev === 'read') {
      if (d.room === room) {
        for (const r of d.reads) { const m = messages.find(x => x.id === r.id); if (m) m.readBy = r.readBy; }
        renderTicks();
      }
    }
  }
  let refreshQueued = false;
  async function refreshEnt() {
    if (refreshQueued) return; refreshQueued = true;
    setTimeout(async () => {
      refreshQueued = false;
      try { ent = (await api('/api/enterprise/me')).enterprise; softRender(); } catch {}
    }, 600);
  }
  function softRender() {
    if (['home', 'members', 'brain', 'stats'].includes(view)) render();
    else if (view === 'voice') renderVoiceTiles();
    else if (view === 'chat') renderSidebar();
  }

  /* Left chat sidebar: prominent group on top, then every member account.
     Clicking the group or a member switches the open chat. */
  function sidebarHtml() {
    const peer = peerOf();
    const groupLast = ent.last?.group;
    const groupSub = groupLast
      ? `${groupLast.from === ent.me ? 'You' : (memberOf(groupLast.from)?.name || groupLast.from)}: ${groupLast.text}`
      : `${ent.members.length} participants · ${ent.online.length} online`;
    const memberRow = m => {
      const last = ent.last?.dms?.[m.username];
      const sub = m.username === ent.me
        ? `@${m.username} · ${m.role} · you`
        : last ? `${last.from === ent.me ? 'You: ' : ''}${last.text}`
        : `@${m.username} · ${m.role}${isOnline(m.username) ? ' · online' : ''}`;
      const inner = `
        <span class="ent-ava">${initial(m.name || m.username)}<i class="ent-dot ${isOnline(m.username) ? 'on' : ''}"></i></span>
        <span class="ent-mid"><b>${esc(m.name || m.username)}${m.username === ent.me ? ' (you)' : ''}</b>
        <small>${esc(sub)}</small></span>
        ${m.username !== ent.me ? badge(ent.unread?.dms?.[m.username]) : ''}`;
      return m.username === ent.me
        ? `<div class="ent-side-row ent-side-me" title="You">${inner}</div>`
        : `<button class="ent-side-row ${peer === m.username ? 'active' : ''}" data-side-room="dm:${esc(m.username)}" title="Chat with ${esc(m.name || m.username)}">${inner}</button>`;
    };
    return `
      <button class="ent-side-group ${!peer ? 'active' : ''}" data-side-room="group" title="Group chat">
        <span class="ent-ava ent-ava-group">👥<i class="ent-dot on"></i></span>
        <span class="ent-mid"><b>${esc(ent.name)}</b>
        <small>Group · ${esc(groupSub)}</small></span>
        ${badge(ent.unread?.group)}
      </button>
      <div class="ent-side-title">Members · ${ent.members.length}</div>
      ${ent.members.map(memberRow).join('')}`;
  }
  function renderSidebar() {
    const side = shell().querySelector('#entSide');
    if (!side || !ent) return;
    side.innerHTML = sidebarHtml();
    side.querySelectorAll('[data-side-room]').forEach(x =>
      x.onclick = () => { if (x.dataset.sideRoom !== room) openRoom(x.dataset.sideRoom); });
  }

  /* ---------------- shared pieces ---------------- */
  const badge = n => n ? `<span class="ent-badge">${n > 99 ? '99+' : n}</span>` : '';
  const skillChips = () => (ent.skills || []).map(s =>
    `<div class="ent-skill"><span class="ent-lock">🔒</span><div><b>${esc(s.title)}</b><small>Mandatory AI skill · cannot be turned off inside this Enterprise</small><p>${esc(s.text)}</p></div>${ent.isOwner ? `<button class="ent-mini" data-delskill="${esc(s.id)}">Delete</button>` : ''}</div>`).join('');
  const membersList = (withDm, withRemove) => `<div class="ent-members"><h3>Participants · ${ent.members.length}/${ent.maxMembers}</h3>${
    ent.members.map(m => `<div class="ent-member">
      <span class="ent-ava">${initial(m.name || m.username)}<i class="ent-dot ${isOnline(m.username) ? 'on' : ''}"></i></span>
      <div class="ent-mid"><b>${esc(m.name || m.username)}${m.username === ent.me ? ' (you)' : ''}</b>
      <small>@${esc(m.username)} · ${esc(m.role)}${isOnline(m.username) ? ' · online' : ''}${ent.last?.dms?.[m.username] ? ' · ' + esc(ent.last.dms[m.username].text) : ''}</small></div>
      ${withDm && m.username !== ent.me ? `<button class="ent-white ent-small" data-dm="${esc(m.username)}">Chat ${badge(ent.unread?.dms?.[m.username])}</button>` : ''}
      ${withRemove && ent.isOwner && m.username !== ent.owner ? `<select class="ent-role" data-role="${esc(m.username)}">
        <option value="member" ${m.role !== 'admin' ? 'selected' : ''}>Member</option>
        <option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin</option></select>` : ''}
      ${withRemove && m.username !== ent.owner && (ent.isOwner || (ent.myRole === 'admin' && m.role !== 'admin')) ? `<button class="ent-remove" data-remove="${esc(m.username)}">Remove</button>` : ''}
    </div>`).join('')}</div>`;

  /* ---------------- views ---------------- */
  function render() {
    const o = shell(), b = o.querySelector('.ent-box');
    o.classList.toggle('ent-wide', ['chat', 'voice'].includes(view));
    let h = '';
    if (view === 'create') {
      h = `<h1>Create Enterprise</h1><div class="ent-form">
        <input id="entFirst" placeholder="First name"><input id="entLast" placeholder="Last name">
        <input id="entName" placeholder="Enterprise name">
        <input id="entMax" type="number" min="2" max="1000" value="50" placeholder="Maximum participants">
        <button class="ent-white" id="entDoCreate">Create</button>
        <button class="ent-ghost" data-v="home">Back</button></div>`;
    } else if (view === 'join') {
      h = `<h1>Join Enterprise</h1>
        <input id="entCode" class="ent-code-input" maxlength="7" placeholder="CODE">
        <button class="ent-white" id="entApply">Apply</button>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'manage' && ent) {
      h = `<h1>Manage ${esc(ent.name)}</h1><div class="ent-bigcode">${esc(ent.code)}</div>
        <div class="ent-actions">
          <button class="ent-white" id="entCopy">Copy code</button>
          <button class="ent-white" id="entRegen">New code</button>
          <button class="ent-white" id="entAnnounce">Announcement</button>
        </div>
        <div class="ent-form">
          <input id="entSkillTitle" placeholder="Mandatory AI skill title">
          <textarea id="entSkillText" placeholder="Expertise / instructions every member's AI must follow. Members cannot turn this off inside the Enterprise."></textarea>
          <button class="ent-white" id="entSkill">🔒 Give mandatory skill to all members</button>
        </div>
        ${skillChips()}${membersList(false, true)}
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'members' && ent) {
      h = `<h1 class="ent-h1small">Members</h1><p class="ent-sub">Private chat with anyone in ${esc(ent.name)}</p>
        ${membersList(true, false)}<button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'brain' && ent) {
      h = `<h1 class="ent-h1small">Shared Brain</h1>
        <p class="ent-sub">One memory for everyone. Every member's AI chat, group chat and private chats update it — and every member's AI remembers it.</p>
        ${skillChips() || '<p class="ent-sub">No mandatory skill yet. The manager can add one in Manage.</p>'}
        <div class="ent-shared"><h3>Shared memory</h3>
        ${(ent.memory || []).map(m => `<div class="ent-mem"><b>${esc(m.name)}</b><span>${esc(m.text)}</span><small>${esc(m.source)} · ${timeOf(m.at)}</small>${ent.isOwner ? `<button class="ent-mini" data-delmemory="${esc(m.id)}">Delete</button>` : ''}</div>`).join('') || '<p>Nothing yet — start chatting.</p>'}
        </div>
        <div class="ent-shared"><h3>Shared data</h3>
        ${(ent.shared || []).map(s => `<p><b>${esc(s.title)}</b> — ${esc(s.text)}</p>`).join('') || '<p>No shared notes yet.</p>'}
        <div class="ent-form">
          <input id="entMemText" placeholder="Teach the shared brain something…">
          <button class="ent-white" id="entMemAdd">Add to shared brain</button>
          <input id="entSharedTitle" placeholder="Shared note title">
          <textarea id="entSharedText" placeholder="Shared with everyone in this Enterprise"></textarea>
          <button class="ent-white" id="entShare">Share data</button>
        </div></div>
        <button class="ent-ghost" data-v="home">Back</button>`;

    } else if (view === 'tasks' && ent) {
      const col = st => (ent.tasks || []).filter(t => t.status === st);
      const taskCard = t => `<div class="ent-task pri-${esc(t.priority)}">
        <b>${esc(t.title)}</b>${t.notes ? `<p>${esc(t.notes)}</p>` : ''}
        <small>👤 ${esc(memberOf(t.assignee)?.name || t.assignee)} · ${esc(t.priority)}${t.dueAt ? ' · due ' + new Date(t.dueAt).toLocaleDateString() : ''}</small>
        <div class="ent-task-btns">
          ${t.status !== 'todo' ? `<button class="ent-mini" data-taskst="${esc(t.id)}:todo">To do</button>` : ''}
          ${t.status !== 'doing' ? `<button class="ent-mini" data-taskst="${esc(t.id)}:doing">Doing</button>` : ''}
          ${t.status !== 'done' ? `<button class="ent-mini" data-taskst="${esc(t.id)}:done">✓ Done</button>` : ''}
          ${(t.by === ent.me || ent.myRole !== 'member') ? `<button class="ent-mini" data-taskdel="${esc(t.id)}">Delete</button>` : ''}
        </div></div>`;
      h = `<h1 class="ent-h1small">✅ Tasks</h1>
        <div class="ent-form ent-wide-form">
          <input id="entTaskTitle" placeholder="New task…">
          <div class="ent-form-row">
            <select id="entTaskAssignee">${ent.members.map(m => `<option value="${esc(m.username)}" ${m.username === ent.me ? 'selected' : ''}>${esc(m.name || m.username)}</option>`).join('')}</select>
            <select id="entTaskPri"><option value="low">Low</option><option value="normal" selected>Normal</option><option value="high">High</option></select>
            <input id="entTaskDue" type="date">
          </div>
          <button class="ent-white" id="entTaskAdd">Add task</button>
        </div>
        <div class="ent-board">
          <div><h3>To do · ${col('todo').length}</h3>${col('todo').map(taskCard).join('') || '<p class="ent-sub">Empty</p>'}</div>
          <div><h3>Doing · ${col('doing').length}</h3>${col('doing').map(taskCard).join('') || '<p class="ent-sub">Empty</p>'}</div>
          <div><h3>Done · ${col('done').length}</h3>${col('done').map(taskCard).join('') || '<p class="ent-sub">Empty</p>'}</div>
        </div>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'events' && ent) {
      const evs = [...(ent.events || [])].sort((a, b) => a.at - b.at);
      h = `<h1 class="ent-h1small">📅 Events</h1>
        <div class="ent-form ent-wide-form">
          <input id="entEvTitle" placeholder="Event title…">
          <div class="ent-form-row"><input id="entEvAt" type="datetime-local"><input id="entEvNotes" placeholder="Notes (optional)"></div>
          <button class="ent-white" id="entEvAdd">Add event</button>
        </div>
        <div class="ent-events">${evs.map(ev => {
          const yes = Object.values(ev.rsvp || {}).filter(v => v === 'yes').length;
          const mine = (ev.rsvp || {})[ent.me];
          return `<div class="ent-event ${ev.at < Date.now() ? 'past' : ''}">
            <div class="ent-ev-date"><b>${new Date(ev.at).getDate()}</b><small>${new Date(ev.at).toLocaleDateString([], { month: 'short' })}</small></div>
            <div class="ent-mid"><b>${esc(ev.title)}</b>
            <small>${new Date(ev.at).toLocaleString()} · by ${esc(memberOf(ev.by)?.name || ev.by)} · ${yes} going${ev.notes ? ' · ' + esc(ev.notes) : ''}</small></div>
            <div class="ent-task-btns">
              ${['yes', 'maybe', 'no'].map(a => `<button class="ent-mini ${mine === a ? 'ent-on' : ''}" data-rsvp="${esc(ev.id)}:${a}">${a === 'yes' ? '✓ Going' : a === 'maybe' ? '? Maybe' : '✗ No'}</button>`).join('')}
              ${(ev.by === ent.me || ent.myRole !== 'member') ? `<button class="ent-mini" data-evdel="${esc(ev.id)}">Delete</button>` : ''}
            </div></div>`;
        }).join('') || '<p class="ent-sub">No events yet.</p>'}</div>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'stats' && ent) {
      const st = ent.stats || {};
      const maxMsg = Math.max(1, ...(st.byMember || []).map(m => m.messages));
      const card = (n, label) => `<div class="ent-stat"><b>${n ?? 0}</b><small>${label}</small></div>`;
      h = `<h1 class="ent-h1small">📊 ${esc(ent.name)} stats</h1>
        <div class="ent-stats">
          ${card(st.members, 'Members')}${card(st.online, 'Online now')}
          ${card(st.groupMessages, 'Group messages')}${card(st.messages7d, 'Messages · 7 days')}
          ${card(st.files, 'Files & photos')}${card(st.voiceNotes, 'Voice notes')}
          ${card(st.polls, 'Polls')}${card(st.tasksOpen, 'Open tasks')}
          ${card(st.tasksDone, 'Done tasks')}${card(st.events, 'Upcoming events')}
          ${card(st.memory, 'Shared-brain memories')}${card(st.skills, 'Mandatory skills')}
        </div>
        <div class="ent-shared"><h3>Messages per member</h3>
        ${(st.byMember || []).map(m => `<div class="ent-bar-row"><span>${esc(m.name)}</span>
          <div class="ent-bar"><i style="width:${Math.round(m.messages / maxMsg * 100)}%"></i></div><b>${m.messages}</b></div>`).join('')}
        </div>
        <div class="ent-actions">
          <button class="ent-white" id="entExportJson">⬇ Export JSON</button>
          <button class="ent-white" id="entExportTxt">⬇ Export chat TXT</button>
        </div>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'search' && ent) {
      h = `<h1 class="ent-h1small">🔎 Search ${esc(ent.name)}</h1>
        <p class="ent-sub">Group chat, your private chats, tasks, events, shared data and the shared brain.</p>
        <div class="ent-form ent-wide-form">
          <input id="entGlobalQ" placeholder="Search everything…" value="${esc(searchQ)}">
          <button class="ent-white" id="entGlobalGo">Search</button>
        </div>
        <div class="ent-results">${searchResults === null ? '' : searchResults.length
          ? searchResults.map(r => `<button class="ent-result" ${r.room ? `data-result-room="${esc(r.room)}"` : 'disabled'}>
              <small>${esc(r.label)} · ${esc(r.from)} · ${new Date(r.at).toLocaleString()}</small>
              <span>${esc(r.text)}</span></button>`).join('')
          : '<p class="ent-sub">Nothing found.</p>'}</div>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'chat' && ent) {
      const peer = peerOf();
      const title = peer ? (memberOf(peer)?.name || peer) : ent.name;
      const sub = peer
        ? (isOnline(peer) ? 'online' : 'offline') + ' · private chat'
        : `${ent.members.length} participants · ${ent.online.length} online`;
      h = `<div class="ent-chat">
        <aside class="ent-side" id="entSide" aria-label="Group and members"></aside>
        <div class="ent-chat-main">
        <div class="ent-chat-head">
          <button class="ent-ghost ent-small" data-v="home">‹ Back</button>
          <span class="ent-ava">${initial(title)}<i class="ent-dot ${peer && isOnline(peer) ? 'on' : 'on'}"></i></span>
          <div class="ent-mid"><b>${esc(title)}</b><small>${esc(sub)}</small></div>
          <input id="entSearch" class="ent-search" placeholder="Search…" value="${esc(searchQ)}">
          <button class="ent-white ent-small" id="entHeadVoice">🎙 Voice</button>
        </div>
        <div class="ent-pinned" id="entPinned"></div>
        <div class="ent-msgs" id="entMsgs"></div>
        <div class="ent-typing" id="entTyping"></div>
        <div class="ent-replybar" id="entReplyBar" hidden></div>
        <div class="ent-schedbar" id="entSchedBar"></div>
        <div class="ent-panel" id="entPanel" hidden></div>
        <div class="ent-composer">
          <button class="ent-round" id="entEmoji" title="Emoji">😊</button>
          <button class="ent-round" id="entAttach" title="Attach file or photo">📎</button>
          <input type="file" id="entFile" hidden>
          <button class="ent-round" id="entMic" title="Voice message">🎤</button>
          <button class="ent-round" id="entPollBtn" title="Create poll">📊</button>
          <button class="ent-round" id="entSchedBtn" title="Schedule message">🕐</button>
          <textarea id="entInput" rows="1" placeholder="Message…  (/ai asks the AI in this chat)"></textarea>
          <button class="ent-white ent-send" id="entSend">Send</button>
        </div>
        <div class="ent-emojibar" id="entEmojiBar" hidden>${['😀','😂','❤️','👍','🔥','🎉','👀','🙏','💡','🚀'].map(e => `<button data-emoji="${e}">${e}</button>`).join('')}</div>
        </div>
      </div>`;
    } else if (view === 'voice' && ent) {
      h = `<div class="ent-voice">
        <div class="ent-chat-head">
          <button class="ent-ghost ent-small" data-v="home">‹ Back</button>
          <div class="ent-mid"><b>🎙 ${esc(ent.name)} — Voice</b><small id="entVoiceSub">Live voice room</small></div>
          <span class="ent-vtimer" id="entVoiceTimer"></span>
        </div>
        <div class="ent-tiles" id="entTiles"></div>
        <div class="ent-voice-controls">
          ${voice.joined
            ? `<button class="ent-white" id="entMute">${voice.muted ? '🔇 Unmute' : '🎙 Mute'}</button>
               <button class="ent-white ent-danger" id="entVoiceLeave">Leave voice</button>`
            : `<button class="ent-white ent-joinvoice" id="entVoiceJoin">Join voice</button>`}
          <button class="ent-ghost" data-v="chat" data-room="group">Group chat</button>
        </div>
        <p class="ent-err" id="entVoiceErr"></p>
      </div>`;
    } else {
      h = `<h1>Try Lokizenith<br>Enterprises</h1>
        ${ent ? `<p class="ent-sub">You are in <b>${esc(ent.name)}</b> · ${ent.members.length} participants · ${ent.online.length} online</p>
        ${(ent.announcements || []).slice(0, 1).map(a => `<p class="ent-announce">📣 ${esc(a.text)}</p>`).join('')}
        <div class="ent-actions ent-main-actions">
          <button class="ent-white" data-v="chat" data-room="group">💬 Group chat ${badge(ent.unread?.group)}</button>
          <button class="ent-white" data-v="voice">🎙 Voice ${(ent.voice || []).length ? `(${ent.voice.length} in)` : ''}</button>
          <button class="ent-white" data-v="members">Members</button>
          <button class="ent-white" data-v="brain">🧠 Shared brain</button>
          <button class="ent-white" data-v="tasks">✅ Tasks${ent.stats?.tasksOpen ? ` (${ent.stats.tasksOpen})` : ''}</button>
          <button class="ent-white" data-v="events">📅 Events</button>
          <button class="ent-white" data-v="search">🔎 Search</button>
          <button class="ent-white" data-v="stats">📊 Stats & export</button>
          ${ent.isOwner ? '<button class="ent-white" data-v="manage">Manage</button>' : ''}
          ${ent.myRole === 'admin' ? '<button class="ent-white" id="entAnnounce">Announcement</button>' : ''}
          <button class="ent-ghost" id="entLeave">Leave</button>
        </div>
        ${skillChips()}
        ${membersList(true, false)}`
        : `<div class="ent-actions">
             <button class="ent-white" data-v="join">Join</button>
             <button class="ent-white" data-v="create">Create</button>
           </div>`}`;
    }
    b.innerHTML = h + '<p class="ent-err"></p>';
    wire(b);
    if (view === 'chat') { renderSidebar(); renderMessages(true); renderTyping(); renderReplyBar(); }
    if (view === 'voice') renderVoiceTiles();
  }

  function wire(b) {
    const o = shell();
    b.querySelectorAll('[data-v]').forEach(x => x.onclick = () => {
      view = x.dataset.v;
      if (x.dataset.room) openRoom(x.dataset.room); else render();
    });
    b.querySelectorAll('[data-dm]').forEach(x => x.onclick = () => openRoom('dm:' + x.dataset.dm));
    const err = e => { const n = b.querySelector('.ent-err'); if (n) n.textContent = e.message; };
    const on = (id, f) => { const x = b.querySelector(id); if (x) x.onclick = async () => { try { await f(); } catch (e) { err(e); } }; };
    on('#entDoCreate', async () => {
      ent = (await api('/api/enterprise/create', { firstName: entFirst.value, lastName: entLast.value, name: entName.value, maxMembers: +entMax.value })).enterprise;
      view = 'manage'; startSse(); render();
    });
    on('#entApply', async () => {
      pending = entCode.value.trim().toUpperCase();
      const j = await api('/api/enterprise/lookup', { code: pending });
      const p = o.querySelector('.ent-pop');
      p.hidden = false;
      p.innerHTML = `<div><h2>${esc(j.name)}</h2><p>${j.members}/${j.maxMembers} participants</p>
        <button class="ent-white" id="entJoinYes">Join</button>
        <button class="ent-ghost" id="entJoinNo">Cancel</button></div>`;
      p.querySelector('#entJoinNo').onclick = () => p.hidden = true;
      p.querySelector('#entJoinYes').onclick = async () => {
        try {
          ent = (await api('/api/enterprise/join', { code: pending })).enterprise;
          p.hidden = true; view = 'home'; startSse(); render();
        } catch (e) { err(e); p.hidden = true; }
      };
    });
    on('#entLeave', async () => {
      if (confirm('Leave this Enterprise? The mandatory skill and shared brain will stop applying to your AI.')) {
        await api('/api/enterprise/leave', {}); ent = null; stopSse(); view = 'home'; render();
      }
    });
    on('#entCopy', async () => navigator.clipboard.writeText(ent.code));
    on('#entRegen', async () => { ent = (await api('/api/enterprise/regenerate', {})).enterprise; render(); });
    on('#entAnnounce', async () => {
      const t = prompt('Announcement for all members');
      if (t) { ent = (await api('/api/enterprise/announce', { text: t })).enterprise; render(); }
    });
    on('#entSkill', async () => {
      ent = (await api('/api/enterprise/skill', { title: entSkillTitle.value, text: entSkillText.value })).enterprise;
      render();
    });
    on('#entShare', async () => {
      ent = (await api('/api/enterprise/shared', { title: entSharedTitle.value, text: entSharedText.value })).enterprise;
      render();
    });
    on('#entMemAdd', async () => {
      ent = (await api('/api/enterprise/memory', { text: entMemText.value })).enterprise;
      render();
    });
    b.querySelectorAll('[data-remove]').forEach(x => x.onclick = async () => {
      ent = (await api('/api/enterprise/remove', { username: x.dataset.remove })).enterprise; render();
    });
    b.querySelectorAll('[data-delskill]').forEach(x => x.onclick = async () => {
      ent = (await api('/api/enterprise/skill/delete', { id: x.dataset.delskill })).enterprise; render();
    });
    b.querySelectorAll('[data-delmemory]').forEach(x => x.onclick = async () => {
      ent = (await api('/api/enterprise/memory/delete', { id: x.dataset.delmemory })).enterprise; render();
    });

    /* roles */
    b.querySelectorAll('[data-role]').forEach(x => x.onchange = async () => {
      try { ent = (await api('/api/enterprise/role', { username: x.dataset.role, role: x.value })).enterprise; render(); }
      catch (e) { err(e); }
    });
    /* tasks */
    on('#entTaskAdd', async () => {
      ent = (await api('/api/enterprise/task', {
        title: entTaskTitle.value, assignee: entTaskAssignee.value, priority: entTaskPri.value,
        dueAt: entTaskDue.value ? new Date(entTaskDue.value).getTime() : null,
      })).enterprise; render();
    });
    b.querySelectorAll('[data-taskst]').forEach(x => x.onclick = async () => {
      const [id, status] = x.dataset.taskst.split(':');
      ent = (await api('/api/enterprise/task/update', { id, status })).enterprise; render();
    });
    b.querySelectorAll('[data-taskdel]').forEach(x => x.onclick = async () => {
      ent = (await api('/api/enterprise/task/delete', { id: x.dataset.taskdel })).enterprise; render();
    });
    /* events */
    on('#entEvAdd', async () => {
      if (!entEvAt.value) throw new Error('Pick a date and time');
      ent = (await api('/api/enterprise/event', {
        title: entEvTitle.value, at: new Date(entEvAt.value).getTime(), notes: entEvNotes.value,
      })).enterprise; render();
    });
    b.querySelectorAll('[data-rsvp]').forEach(x => x.onclick = async () => {
      const [id, answer] = x.dataset.rsvp.split(':');
      ent = (await api('/api/enterprise/event/rsvp', { id, answer })).enterprise; render();
    });
    b.querySelectorAll('[data-evdel]').forEach(x => x.onclick = async () => {
      ent = (await api('/api/enterprise/event/delete', { id: x.dataset.evdel })).enterprise; render();
    });
    /* global search */
    const runGlobalSearch = async () => {
      const q = b.querySelector('#entGlobalQ').value.trim();
      searchQ = q;
      searchResults = q ? (await api('/api/enterprise/search?q=' + encodeURIComponent(q))).results : [];
      render();
    };
    on('#entGlobalGo', runGlobalSearch);
    const gq = b.querySelector('#entGlobalQ');
    if (gq) { gq.focus(); gq.onkeydown = e => { if (e.key === 'Enter') runGlobalSearch().catch(err); }; }
    b.querySelectorAll('[data-result-room]').forEach(x => x.onclick = () => openRoom(x.dataset.resultRoom));
    /* export */
    const download = (name, text, type) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type }));
      a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    on('#entExportJson', async () => {
      const j = await api('/api/enterprise/export');
      download(ent.name.replace(/\W+/g, '-') + '-enterprise.json', JSON.stringify(j, null, 2), 'application/json');
    });
    on('#entExportTxt', async () => {
      const j = await api('/api/enterprise/export');
      const lines = [`${j.enterprise.name} — exported ${j.exportedAt}`, '', '== Group chat ==',
        ...j.groupChat.map(m => `[${m.at}] ${m.from}: ${m.text}`)];
      for (const [name, list] of Object.entries(j.privateChats))
        lines.push('', `== Private chat with ${name} ==`, ...list.map(m => `[${m.at}] ${m.from}: ${m.text}`));
      download(ent.name.replace(/\W+/g, '-') + '-chat.txt', lines.join('\n'), 'text/plain');
    });
    /* chat */
    const input = b.querySelector('#entInput');
    if (input) {
      input.focus();
      input.oninput = () => {
        input.style.height = 'auto'; input.style.height = Math.min(120, input.scrollHeight) + 'px';
        if (Date.now() - lastTypingSent > 1800) {
          lastTypingSent = Date.now();
          api('/api/enterprise/typing', { room }).catch(() => {});
        }
      };
      input.onkeydown = e => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
      };
      b.querySelector('#entSend').onclick = sendMessage;
      b.querySelector('#entEmoji').onclick = () => {
        const bar = b.querySelector('#entEmojiBar'); bar.hidden = !bar.hidden;
      };
      b.querySelectorAll('[data-emoji]').forEach(x => x.onclick = () => { input.value += x.dataset.emoji; input.focus(); });
      const search = b.querySelector('#entSearch');
      search.oninput = () => { searchQ = search.value; renderMessages(false); };
      b.querySelector('#entHeadVoice').onclick = () => { view = 'voice'; render(); };

      /* attach file / photo */
      const fileInput = b.querySelector('#entFile');
      b.querySelector('#entAttach').onclick = () => fileInput.click();
      fileInput.onchange = async () => {
        const f = fileInput.files[0]; fileInput.value = '';
        if (!f) return;
        if (f.size > 2_500_000) { alert('File too large (max 2.5MB)'); return; }
        const dataUrl = await new Promise((res, rej) => {
          const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f);
        });
        try {
          const j = await api('/api/enterprise/message', {
            room, text: input.value.trim(),
            attachment: { name: f.name, dataUrl },
          });
          input.value = '';
          if (!messages.some(m => m.id === j.message.id)) { messages.push(j.message); appendMessage(j.message); }
        } catch (e) { alert(e.message); }
      };
      /* voice message */
      b.querySelector('#entMic').onclick = async () => {
        const btn = b.querySelector('#entMic');
        if (recording) { recording.rec.stop(); return; }
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          });
        } catch { alert('Microphone blocked. Allow microphone access for voice messages.'); return; }
        const chunks = [], started = Date.now();
        const rec = new MediaRecorder(stream);
        recording = { rec, stream };
        btn.textContent = '⏹'; btn.classList.add('ent-rec');
        rec.ondataavailable = e => chunks.push(e.data);
        rec.onstop = async () => {
          const duration = Math.round((Date.now() - started) / 1000);
          stream.getTracks().forEach(t => t.stop());
          recording = null; btn.textContent = '🎤'; btn.classList.remove('ent-rec');
          const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
          if (blob.size > 2_500_000) { alert('Voice message too long (max ~2.5MB)'); return; }
          const dataUrl = await new Promise(res => {
            const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob);
          });
          try {
            const j = await api('/api/enterprise/message', {
              room, text: '', attachment: { name: 'voice.webm', dataUrl, duration },
            });
            if (!messages.some(m => m.id === j.message.id)) { messages.push(j.message); appendMessage(j.message); }
          } catch (e) { alert(e.message); }
        };
        rec.start();
        setTimeout(() => { if (recording?.rec === rec) rec.stop(); }, 120000);
      };
      /* poll + schedule panels */
      const panel = b.querySelector('#entPanel');
      b.querySelector('#entPollBtn').onclick = () => {
        if (!panel.hidden && panel.dataset.kind === 'poll') { panel.hidden = true; return; }
        panel.dataset.kind = 'poll'; panel.hidden = false;
        panel.innerHTML = `<b>📊 New poll</b>
          <input id="entPollQ" placeholder="Question…">
          <input id="entPollO1" placeholder="Option 1"><input id="entPollO2" placeholder="Option 2">
          <input id="entPollO3" placeholder="Option 3 (optional)"><input id="entPollO4" placeholder="Option 4 (optional)">
          <button class="ent-white ent-small" id="entPollGo">Send poll</button>`;
        panel.querySelector('#entPollGo').onclick = async () => {
          try {
            const options = ['#entPollO1', '#entPollO2', '#entPollO3', '#entPollO4']
              .map(id => panel.querySelector(id).value.trim()).filter(Boolean);
            const j = await api('/api/enterprise/message', {
              room, text: '', poll: { question: panel.querySelector('#entPollQ').value, options },
            });
            panel.hidden = true;
            if (!messages.some(m => m.id === j.message.id)) { messages.push(j.message); appendMessage(j.message); }
          } catch (e) { alert(e.message); }
        };
      };
      b.querySelector('#entSchedBtn').onclick = () => {
        if (!panel.hidden && panel.dataset.kind === 'sched') { panel.hidden = true; return; }
        panel.dataset.kind = 'sched'; panel.hidden = false;
        panel.innerHTML = `<b>🕐 Schedule this message</b>
          <input id="entSchedAt" type="datetime-local">
          <button class="ent-white ent-small" id="entSchedGo">Schedule</button>
          <small>Write the message below first, then pick when it sends.</small>`;
        panel.querySelector('#entSchedGo').onclick = async () => {
          const text = input.value.trim();
          const at = panel.querySelector('#entSchedAt').value;
          if (!text) { alert('Write the message first'); return; }
          if (!at) { alert('Pick a date and time'); return; }
          try {
            await api('/api/enterprise/message', { room, text, sendAt: new Date(at).getTime() });
            input.value = ''; panel.hidden = true;
            ent = (await api('/api/enterprise/me')).enterprise;
            renderSchedBar();
          } catch (e) { alert(e.message); }
        };
      };
      renderSchedBar();

    }
    /* voice */
    on('#entVoiceJoin', joinVoice);
    on('#entVoiceLeave', async () => { leaveVoice(); render(); });
    on('#entMute', async () => {
      voice.muted = !voice.muted;
      voice.stream?.getAudioTracks().forEach(t => t.enabled = !voice.muted);
      await api('/api/enterprise/voice/state', { muted: voice.muted }).catch(() => {});
      render();
    });
  }

  /* ---------------- chat ---------------- */
  async function openRoom(r) {
    room = r; view = 'chat'; replyTo = null; searchQ = ''; typingUsers.clear();
    if (ent?.unread) {
      if (r === 'group') ent.unread.group = 0;
      else if (r.startsWith('dm:') && ent.unread.dms) ent.unread.dms[r.slice(3)] = 0;
    }
    render();
    try {
      const j = await api('/api/enterprise/messages?room=' + encodeURIComponent(room));
      messages = j.messages; ent.online = j.online;
      renderMessages(true);
      markRead();
    } catch (e) {
      const n = shell().querySelector('.ent-err'); if (n) n.textContent = e.message;
    }
  }
  async function markRead() {
    if (view !== 'chat') return;
    try { await api('/api/enterprise/read', { room }); } catch {}
  }
  async function sendMessage() {
    const input = shell().querySelector('#entInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = ''; input.style.height = 'auto';
    const reply = replyTo; replyTo = null; renderReplyBar();
    try {
      const j = await api('/api/enterprise/message', { room, text, replyTo: reply?.id || null });
      if (!messages.some(m => m.id === j.message.id)) { messages.push(j.message); appendMessage(j.message); }
    } catch (e) {
      const n = shell().querySelector('.ent-err'); if (n) n.textContent = e.message;
      input.value = text;
    }
  }
  function ticksHtml(m) {
    if (m.from !== ent.me) return '';
    const others = ent.members.filter(x => x.username !== ent.me);
    const readCount = others.filter(x => (m.readBy || []).includes(x.username)).length;
    // DM: blue when the other person saw it. Group: blue when >=50% saw it.
    const blue = peerOf() ? readCount >= 1 : (others.length > 0 && readCount / others.length >= 0.5);
    return `<span class="ent-ticks ${blue ? 'blue' : ''}" title="Seen by ${readCount}/${others.length}">✓✓</span>`;
  }
  const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  function attachmentHtml(m) {
    const a = m.attachment;
    if (!a) return '';
    if (a.kind === 'image') return `<a class="ent-imgwrap" href="${a.dataUrl}" download="${esc(a.name)}" title="${esc(a.name)}"><img class="ent-img" src="${a.dataUrl}" alt="${esc(a.name)}"></a>`;
    if (a.kind === 'audio') return `<div class="ent-voice-note">🎤<audio controls preload="metadata" src="${a.dataUrl}"></audio>${a.duration ? `<small>${a.duration}s</small>` : ''}</div>`;
    return `<a class="ent-file" href="${a.dataUrl}" download="${esc(a.name)}">📎 <span><b>${esc(a.name)}</b><small>${fmtSize(a.size)} · tap to download</small></span></a>`;
  }
  function pollHtml(m) {
    const p = m.poll;
    if (!p) return '';
    const total = p.options.reduce((n, o) => n + o.votes.length, 0);
    return `<div class="ent-poll"><b>📊 ${esc(p.question)}</b>
      ${p.options.map(o => {
        const pct = total ? Math.round(o.votes.length / total * 100) : 0;
        const mine = o.votes.includes(ent.me);
        return `<button class="ent-pollopt ${mine ? 'mine' : ''}" data-poll-vote="${esc(o.id)}" ${p.closed ? 'disabled' : ''}>
          <i style="width:${pct}%"></i><span>${mine ? '✓ ' : ''}${esc(o.text)}</span><b>${pct}% · ${o.votes.length}</b></button>`;
      }).join('')}
      <small>${total} vote${total === 1 ? '' : 's'}${p.closed ? ' · closed' : ''}</small>
      ${!p.closed && (m.from === ent.me || ent.myRole !== 'member') ? '<button class="ent-mini" data-poll-close="1">Close poll</button>' : ''}
    </div>`;
  }
  function msgHtml(m, prev) {
    if (m.deleted) return `<div class="ent-msg ${m.from === ent.me ? 'me' : ''}" data-id="${m.id}"><div class="ent-bubble deleted">Message deleted</div></div>`;
    const mineMsg = m.from === ent.me;
    const replied = m.replyTo ? messages.find(x => x.id === m.replyTo) : null;
    const reactions = Object.entries(m.reactions || {})
      .map(([e, users]) => `<button class="ent-reaction ${users.includes(ent.me) ? 'mine' : ''}" data-react="${esc(e)}">${esc(e)} ${users.length}</button>`).join('');
    return `<div class="ent-msg ${mineMsg ? 'me' : ''} ${m.ai ? 'ai' : ''}" data-id="${m.id}">
      ${!mineMsg ? `<span class="ent-ava ent-ava-s">${m.ai ? '✦' : initial(m.name)}</span>` : ''}
      <div class="ent-bubble">
        <div class="ent-bname">${esc(m.name)}${m.ai ? ' <span class="ent-aitag">AI</span>' : ''}${m.pinned ? ' 📌' : ''}</div>
        ${replied ? `<div class="ent-quote"><b>${esc(replied.name)}</b> ${esc(replied.deleted ? 'Message deleted' : replied.text.slice(0, 120))}</div>` : ''}
        ${m.text ? `<div class="ent-btext">${esc(m.text).replace(/\n/g, '<br>')}</div>` : ''}
        ${attachmentHtml(m)}${pollHtml(m)}
        <div class="ent-bmeta">${m.edited ? 'edited · ' : ''}${timeOf(m.at)} ${ticksHtml(m)}</div>
        ${reactions ? `<div class="ent-reactions">${reactions}</div>` : ''}
        <div class="ent-msgtools">
          ${['❤️', '👍', '🔥', '😂'].map(e => `<button data-react="${e}" title="React">${e}</button>`).join('')}
          <button data-act="reply" title="Reply">↩</button>
          <button data-act="pin" title="Pin">📌</button>
          <button data-act="copy" title="Copy">⧉</button>
          ${mineMsg ? '<button data-act="edit" title="Edit">✎</button><button data-act="delete" title="Delete">🗑</button>' : ''}
        </div>
      </div>
    </div>`;
  }
  function renderMessages(scroll) {
    const box = shell().querySelector('#entMsgs');
    if (!box) return;
    const q = searchQ.trim().toLowerCase();
    const list = q ? messages.filter(m => !m.deleted && (m.text + ' ' + (m.attachment?.name || '') + ' ' + (m.poll?.question || '')).toLowerCase().includes(q)) : messages;
    let html = '', lastDay = '';
    for (const m of list) {
      const d = dayOf(m.at);
      if (d !== lastDay) { html += `<div class="ent-day">${esc(d)}</div>`; lastDay = d; }
      html += msgHtml(m);
    }
    box.innerHTML = html || '<div class="ent-empty">No messages yet. Say hello — or type <b>/ai</b> to ask the AI here.</div>';
    wireMessages(box);
    const pinned = messages.filter(m => m.pinned && !m.deleted).slice(-1)[0];
    const pinBar = shell().querySelector('#entPinned');
    if (pinBar) pinBar.innerHTML = pinned ? `📌 <b>${esc(pinned.name)}</b> ${esc((pinned.text || pinned.poll?.question || pinned.attachment?.name || '').slice(0, 140))}` : '';
    if (scroll) box.scrollTop = box.scrollHeight;
  }
  function appendMessage(m) {
    const box = shell().querySelector('#entMsgs');
    if (!box) return;
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 220;
    renderMessages(nearBottom);
  }
  function renderTicks() {
    shell().querySelectorAll('.ent-msg').forEach(el => {
      const m = messages.find(x => x.id === el.dataset.id);
      const t = el.querySelector('.ent-ticks');
      if (m && t) t.outerHTML = ticksHtml(m);
    });
  }
  function wireMessages(box) {
    box.querySelectorAll('.ent-msg').forEach(el => {
      const m = messages.find(x => x.id === el.dataset.id);
      if (!m) return;
      el.querySelectorAll('[data-react]').forEach(btn => btn.onclick = async () => {
        const j = await api('/api/enterprise/react', { room, id: m.id, emoji: btn.dataset.react }).catch(() => null);
        if (j) { Object.assign(m, j.message); renderMessages(false); }
      });
      el.querySelectorAll('[data-poll-vote]').forEach(btn => btn.onclick = async () => {
        const j = await api('/api/enterprise/poll/vote', { room, id: m.id, optionId: btn.dataset.pollVote }).catch(() => null);
        if (j) { Object.assign(m, j.message); renderMessages(false); }
      });
      el.querySelectorAll('[data-poll-close]').forEach(btn => btn.onclick = async () => {
        const j = await api('/api/enterprise/poll/close', { room, id: m.id }).catch(() => null);
        if (j) { Object.assign(m, j.message); renderMessages(false); }
      });
      el.querySelectorAll('[data-act]').forEach(btn => btn.onclick = async () => {
        const act = btn.dataset.act;
        try {
          if (act === 'reply') { replyTo = m; renderReplyBar(); shell().querySelector('#entInput')?.focus(); }
          else if (act === 'copy') await navigator.clipboard.writeText(m.text || m.attachment?.name || m.poll?.question || '');
          else if (act === 'pin') { const j = await api('/api/enterprise/pin', { room, id: m.id }); Object.assign(m, j.message); renderMessages(false); }
          else if (act === 'edit') {
            const t = prompt('Edit message', m.text);
            if (t) { const j = await api('/api/enterprise/message/edit', { room, id: m.id, text: t }); Object.assign(m, j.message); renderMessages(false); }
          } else if (act === 'delete') {
            if (confirm('Delete this message?')) { const j = await api('/api/enterprise/message/delete', { room, id: m.id }); Object.assign(m, j.message); renderMessages(false); }
          }
        } catch (e) { alert(e.message); }
      });
    });
  }
  function renderReplyBar() {
    const bar = shell().querySelector('#entReplyBar');
    if (!bar) return;
    bar.hidden = !replyTo;
    if (replyTo) {
      bar.innerHTML = `<span>↩ Replying to <b>${esc(replyTo.name)}</b>: ${esc(replyTo.text.slice(0, 90))}</span><button id="entReplyX">×</button>`;
      bar.querySelector('#entReplyX').onclick = () => { replyTo = null; renderReplyBar(); };
    }
  }
  function renderSchedBar() {
    const bar = shell().querySelector('#entSchedBar');
    if (!bar || !ent) return;
    const mine = (ent.scheduled || []).filter(i => i.room === room);
    bar.innerHTML = mine.map(i => `<span>🕐 ${esc((i.text || 'Message').slice(0, 60))} · ${new Date(i.sendAt).toLocaleString()}
      <button data-sched-cancel="${esc(i.id)}" title="Cancel">×</button></span>`).join('');
    bar.querySelectorAll('[data-sched-cancel]').forEach(x => x.onclick = async () => {
      ent = (await api('/api/enterprise/scheduled/cancel', { id: x.dataset.schedCancel })).enterprise;
      renderSchedBar();
    });
  }
  function renderTyping() {
    const el = shell().querySelector('#entTyping');
    if (!el) return;
    const now = Date.now();
    for (const [u, t] of typingUsers) if (now - t.at > 2600) typingUsers.delete(u);
    const names = [...typingUsers.values()].map(t => t.name);
    el.innerHTML = names.length
      ? `<span class="ent-typing-text">${esc(names.join(', '))} is typing<span class="ent-dots"><i>.</i><i>.</i><i>.</i></span></span>`
      : '';
  }

  /* ---------------- voice (WebRTC mesh, Discord-style) ---------------- */
  function renderVoiceTiles() {
    const tiles = shell().querySelector('#entTiles');
    if (!tiles || !ent) return;
    const parts = ent.voice || [];
    const inVoice = new Set(parts.map(p => p.username));
    const others = ent.members.filter(m => !inVoice.has(m.username));
    tiles.innerHTML =
      parts.map(p => `<div class="ent-tile ${p.speaking ? 'speaking' : ''}" data-voice="${esc(p.username)}">
          <span class="ent-ava ent-ava-l">${initial(p.name)}</span>
          <b>${esc(p.name)}${p.username === ent.me ? ' (you)' : ''}</b>
          <small>${p.muted ? '🔇 muted' : p.speaking ? '🎙 speaking' : '🎙 in voice'}</small>
          <audio autoplay ${p.username === ent.me ? 'muted' : ''}></audio>
        </div>`).join('') +
      others.map(m => `<div class="ent-tile idle">
          <span class="ent-ava ent-ava-l">${initial(m.name || m.username)}</span>
          <b>${esc(m.name || m.username)}</b>
          <small>${isOnline(m.username) ? 'online · not in voice' : 'offline'}</small>
        </div>`).join('') ||
      '<div class="ent-empty">Nobody in voice yet.</div>';
    // re-attach remote streams after re-render
    for (const [user, pc] of voice.peers) {
      const audio = tiles.querySelector(`[data-voice="${CSS.escape(user)}"] audio`);
      if (audio && pc._stream) audio.srcObject = pc._stream;
    }
    const sub = shell().querySelector('#entVoiceSub');
    if (sub) sub.textContent = parts.length ? `${parts.length} in voice · live` : 'Live voice room';
  }
  async function joinVoice() {
    const errEl = shell().querySelector('#entVoiceErr');
    try {
      voice.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      if (errEl) errEl.textContent = 'Microphone blocked. Allow microphone access to join voice.';
      return;
    }
    voice.joined = true; voice.muted = false; voice.startedAt = Date.now();
    const j = await api('/api/enterprise/voice/join', { muted: false });
    ent.voice = j.voice;
    watchSpeaking(ent.me, voice.stream, true);
    // call everyone already in voice
    for (const p of ent.voice) if (p.username !== ent.me) callPeer(p.username);
    clearInterval(voice.timer);
    voice.timer = setInterval(() => {
      const el = shell().querySelector('#entVoiceTimer');
      if (el && voice.joined) {
        const s = Math.floor((Date.now() - voice.startedAt) / 1000);
        el.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      }
    }, 1000);
    render();
  }
  function leaveVoice(silent) {
    if (!voice.joined && !voice.stream) return;
    voice.joined = false;
    clearInterval(voice.timer);
    for (const pc of voice.peers.values()) try { pc.close(); } catch {}
    voice.peers.clear();
    voice.stream?.getTracks().forEach(t => t.stop());
    voice.stream = null;
    if (ent && !silent) api('/api/enterprise/voice/leave', {}).then(j => { ent.voice = j.voice; }).catch(() => {});
    else if (ent) api('/api/enterprise/voice/leave', {}).catch(() => {});
  }
  function makePeer(user) {
    if (voice.peers.has(user)) return voice.peers.get(user);
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    voice.peers.set(user, pc);
    voice.stream?.getTracks().forEach(t => pc.addTrack(t, voice.stream));
    pc.onicecandidate = e => {
      if (e.candidate) api('/api/enterprise/voice/signal', { to: user, data: { ice: e.candidate } }).catch(() => {});
    };
    pc.ontrack = e => {
      pc._stream = e.streams[0];
      const audio = shell().querySelector(`[data-voice="${CSS.escape(user)}"] audio`);
      if (audio) audio.srcObject = pc._stream;
      watchSpeaking(user, pc._stream, false);
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
        try { pc.close(); } catch {}
        voice.peers.delete(user);
      }
    };
    return pc;
  }
  async function callPeer(user) {
    const pc = makePeer(user);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await api('/api/enterprise/voice/signal', { to: user, data: { sdp: pc.localDescription } }).catch(() => {});
  }
  async function onVoiceSignal(d) {
    if (!voice.joined) return;
    try {
      const pc = makePeer(d.from);
      if (d.data.sdp) {
        await pc.setRemoteDescription(d.data.sdp);
        if (d.data.sdp.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await api('/api/enterprise/voice/signal', { to: d.from, data: { sdp: pc.localDescription } });
        }
      } else if (d.data.ice) {
        await pc.addIceCandidate(d.data.ice).catch(() => {});
      }
    } catch {}
  }
  function watchSpeaking(user, stream, isMe) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser(); an.fftSize = 512;
      src.connect(an);
      const data = new Uint8Array(an.frequencyBinCount);
      let speaking = false;
      const tick = () => {
        if (!voice.joined) { ctx.close().catch(() => {}); return; }
        an.getByteFrequencyData(data);
        const level = data.reduce((a, v) => a + v, 0) / data.length;
        const now = level > 14 && !(isMe && voice.muted);
        if (now !== speaking) {
          speaking = now;
          const tile = shell().querySelector(`[data-voice="${CSS.escape(user)}"]`);
          if (tile) tile.classList.toggle('speaking', speaking);
          if (isMe) api('/api/enterprise/voice/state', { speaking }).catch(() => {});
        }
        setTimeout(tick, 180);
      };
      tick();
    } catch {}
  }

  window.LZEnterprise = {
    async open() {
      const o = shell();
      o.classList.add('open');
      draw();
      try { ent = (await api('/api/enterprise/me')).enterprise; } catch { ent = null; }
      view = 'home';
      render();
      if (ent) startSse();
    },
    close,
  };
})();
