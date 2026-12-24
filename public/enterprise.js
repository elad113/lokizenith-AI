/* Lokizenith Enterprise v7 org tools: ack announcements, approvals,
   on-call incidents, directory, knowledge base. WhatsApp-style group + DM chat: shared brain,
   mandatory skill, /ai, live voice, mentions, starred, forward, threads,
   disappearing, status, mute, activity, location, stickers, contact cards,
   view-once messages, archived chats. Black + white. */
(() => {
  let ent = null, view = 'home', pending = null;
  let stars = [], raf = 0, mx = -999, my = -999;
  let room = 'group', messages = [], replyTo = null, searchQ = '';
  let typingUsers = new Map(), typingTimer = 0, lastTypingSent = 0;
  let sseAbort = null, pollTimer = 0;
  let searchResults = null, recording = null;
  let starredList = null, threadMsgId = null;
  let dirQ = '', kbQ = '', kbEditId = null;
  let viewOnceNext = false, showArchived = false;
  const STICKERS = ['😀','😂','🥰','😎','🤔','😴','🥳','😱','🙏','👍','👏','🔥','❤️','💯','🎉','🚀','🐸','🦁','🍕','⚽','🎮','💡','⭐','🌈'];
  let voice = { joined: false, stream: null, peers: new Map(), muted: false, startedAt: 0, timer: 0, analysers: new Map(), videoStream: null, screenStream: null, recog: null, transcript: '' };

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
  const statusDot = m => m?.status === 'busy' ? 'busy' : m?.status === 'away' ? 'away' : isOnline(m?.username) ? 'on' : '';
  const isMuted = r => (ent?.mutedRooms || []).includes(r);
  const isArchived = r => (ent?.archivedRooms || []).includes(r);
  const isStarred = id => (ent?.starredIds || []).includes(id);
  const timerLabel = ms => !ms ? '' : ms >= 864e5 ? Math.round(ms / 864e5) + 'd' : ms >= 3600e3 ? Math.round(ms / 3600e3) + 'h' : Math.round(ms / 60000) + 'm';
  const roomTimer = () => { const p = peerOf(); return p ? (ent?.roomTimers?.dms?.[p] || 0) : (ent?.roomTimers?.group || 0); };
  const draftKey = r => 'lz.ent.draft.' + (ent?.code || '') + '.' + r;
  const getDraft = r => { try { return localStorage.getItem(draftKey(r)) || ''; } catch { return ''; } };
  const setDraft = (r, t) => { try { t ? localStorage.setItem(draftKey(r), t) : localStorage.removeItem(draftKey(r)); } catch {} };

  /* Rich text: **bold**, *italic*, `code`, ```blocks```, clickable links,
     @mentions highlighted. Escaped first — no HTML injection. */
  function richText(text) {
    const blocks = [];
    let t = esc(text).replace(/```([\s\S]*?)```/g, (_, c) => { blocks.push(c); return '\u0001' + (blocks.length - 1) + '\u0002'; });
    t = t.replace(/`([^`\n]+)`/g, '<code class="ent-code">$1</code>');
    t = t.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
    t = t.replace(/(https?:\/\/[^\s<]+)/g, '<a class="ent-link" href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    t = t.replace(/@([A-Za-z0-9_.-]+)/g, (whole, u) => {
      const known = u.toLowerCase() === 'all' || u.toLowerCase() === 'everyone'
        || (ent?.members || []).some(m => m.username.toLowerCase() === u.toLowerCase());
      if (!known) return whole;
      const meHit = u.toLowerCase() === 'all' || u.toLowerCase() === 'everyone' || u.toLowerCase() === (ent?.me || '').toLowerCase();
      return `<span class="ent-mention ${meHit ? 'me' : ''}">@${u}</span>`;
    });
    t = t.replace(/\u0001(\d+)\u0002/g, (_, i) => '<pre class="ent-pre">' + blocks[+i] + '</pre>');
    return t.replace(/\n/g, '<br>');
  }

  /* In-app toast + browser notification (when allowed and room not muted). */
  function toast(title, body, openRoomName) {
    const box = shell().querySelector('#entToasts');
    if (box) {
      const el = document.createElement('button');
      el.className = 'ent-toast';
      el.innerHTML = `<b>${esc(title)}</b><span>${esc(body)}</span>`;
      el.onclick = () => { el.remove(); if (openRoomName) openRoom(openRoomName); };
      box.appendChild(el);
      setTimeout(() => el.classList.add('show'), 30);
      setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 350); }, 5200);
    }
    try {
      if ('Notification' in window && Notification.permission === 'granted' && document.hidden)
        new Notification(title, { body });
    } catch {}
  }

  function shell() {
    let o = document.getElementById('lzEnt');
    if (o) return o;
    o = document.createElement('div');
    o.id = 'lzEnt';
    o.innerHTML = '<canvas></canvas><button class="ent-x" aria-label="Close">×</button><div class="ent-box"></div><div class="ent-pop" hidden></div><div class="ent-toasts" id="entToasts"></div>';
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
    else if (ev === 'announcement') { ent.announcements.unshift(d); softRender(); toast('📣 ' + ent.name, d.text, 'group'); }
    else if (ev === 'mention') {
      if (!isMuted(d.room)) toast('💬 Mentioned you · ' + ent.name, d.from + ': ' + d.text, d.room);
      refreshEnt();
    }
    else if (ev === 'enterprise') { refreshEnt(); }
    else if (ev === 'org') { toast(d.icon + ' ' + d.title, d.body, null); refreshEnt(); }
    else if (ev === 'typing') {
      if (d.room === room && d.username !== ent.me) {
        typingUsers.set(d.username, { name: d.name, at: Date.now() });
        renderTyping();
        clearTimeout(typingTimer);
        typingTimer = setTimeout(renderTyping, 2600);
      }
    } else if (ev === 'message') {
      if (d.message.from !== ent.me && d.message.from !== 'ai' && !isMuted(d.room)
          && (view !== 'chat' || d.room !== room)
          && !(d.message.mentions || []).includes(ent.me))
        toast(d.room === 'group' ? ent.name : d.message.name,
          d.message.name + ': ' + (d.message.viewOnce ? '👁 View once message' : d.message.location ? '📍 Location' : d.message.sticker ? d.message.sticker + ' Sticker' : d.message.contact ? '👤 Contact card' : d.message.text || '📎 Attachment').slice(0, 120), d.room);
      if (d.room === room) {
        if (!messages.some(m => m.id === d.message.id)) { messages.push(d.message); appendMessage(d.message); }
        typingUsers.delete(d.message.from); renderTyping();
        markRead(); refreshEnt();
      } else { refreshEnt(); }
    } else if (ev === 'message-update') {
      if (d.room === room) {
        const i = messages.findIndex(m => m.id === d.message.id);
        if (i >= 0) {
          const old = messages[i];
          messages[i] = (d.message.locked && old.from === ent.me && !d.message.viewOnceOpened)
            ? { ...d.message, text: old.text, attachment: old.attachment, location: old.location, sticker: old.sticker, contact: old.contact, locked: false }
            : d.message;
          renderMessages(false); if (threadMsgId === d.message.id) renderThread();
        }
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
    if (['home', 'members', 'brain', 'stats', 'activity', 'announcements', 'approvals', 'incidents', 'directory', 'kb'].includes(view)) render();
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
      const draft = m.username !== ent.me ? getDraft('dm:' + m.username) : '';
      const statusBit = m.statusText ? ` · ${m.statusText}` : m.status && m.status !== 'online' ? ` · ${m.status}` : '';
      const sub = m.username === ent.me
        ? `@${m.username} · ${m.role} · you${statusBit}`
        : draft ? `Draft: ${draft}`
        : last ? `${last.from === ent.me ? 'You: ' : ''}${last.text}`
        : `@${m.username} · ${m.role}${isOnline(m.username) ? ' · online' : ''}${statusBit}`;
      const inner = `
        <span class="ent-ava">${initial(m.name || m.username)}<i class="ent-dot ${statusDot(m)}"></i></span>
        <span class="ent-mid"><b>${esc(m.name || m.username)}${m.username === ent.me ? ' (you)' : ''}${isMuted('dm:' + m.username) ? ' 🔕' : ''}</b>
        <small class="${draft ? 'ent-draft' : ''}">${esc(sub)}</small></span>
        ${m.username !== ent.me ? badge(ent.unread?.dms?.[m.username]) : ''}`;
      return m.username === ent.me
        ? `<div class="ent-side-row ent-side-me" title="You">${inner}</div>`
        : `<button class="ent-side-row ${peer === m.username ? 'active' : ''}" data-side-room="dm:${esc(m.username)}" title="Chat with ${esc(m.name || m.username)}">${inner}</button>`;
    };
    const archivedRooms = (ent.archivedRooms || []).filter(r => r === 'group' || ent.members.some(m => 'dm:' + m.username === r));
    const archivedHtml = archivedRooms.length ? `
      <button class="ent-side-archived-toggle" id="entArchivedToggle">🗄 Archived · ${archivedRooms.length} ${showArchived ? '▾' : '▸'}</button>
      ${showArchived ? archivedRooms.map(r => {
        const m = r === 'group' ? null : memberOf(r.slice(3));
        return `<div class="ent-side-row ent-archived-row ${room === r ? 'active' : ''}">
          <button class="ent-archived-open" data-side-room="${esc(r)}">
            <span class="ent-ava">${r === 'group' ? '👥' : initial(m?.name || r.slice(3))}</span>
            <span class="ent-mid"><b>${esc(r === 'group' ? ent.name : (m?.name || r.slice(3)))}</b><small>Archived chat</small></span>
            ${badge(r === 'group' ? ent.unread?.group : ent.unread?.dms?.[r.slice(3)])}
          </button>
          <button class="ent-mini" data-unarchive="${esc(r)}" title="Unarchive">↩</button>
        </div>`;
      }).join('') : ''}` : '';
    const visibleMembers = ent.members.filter(m => m.username === ent.me || !isArchived('dm:' + m.username) || peer === m.username);
    const groupHtml = (isArchived('group') && peer) ? '' : `
      <button class="ent-side-group ${!peer ? 'active' : ''}" data-side-room="group" title="Group chat">
        <span class="ent-ava ent-ava-group">👥<i class="ent-dot on"></i></span>
        <span class="ent-mid"><b>${esc(ent.name)}${isMuted('group') ? ' 🔕' : ''}</b>
        <small>Group · ${esc(getDraft('group') ? 'Draft: ' + getDraft('group') : groupSub)}</small></span>
        ${ent.unread?.mentions ? `<span class="ent-badge ent-mention-badge" title="Mentions">@${ent.unread.mentions}</span>` : ''}
        ${badge(ent.unread?.group)}
      </button>`;
    return `${groupHtml}
      <div class="ent-side-title">Members · ${ent.members.length}</div>
      ${visibleMembers.map(memberRow).join('')}
      ${archivedHtml}`;
  }
  function renderSidebar() {
    const side = shell().querySelector('#entSide');
    if (!side || !ent) return;
    side.innerHTML = sidebarHtml();
    side.querySelectorAll('[data-side-room]').forEach(x =>
      x.onclick = () => { if (x.dataset.sideRoom !== room) openRoom(x.dataset.sideRoom); });
    const at = side.querySelector('#entArchivedToggle');
    if (at) at.onclick = () => { showArchived = !showArchived; renderSidebar(); };
    side.querySelectorAll('[data-unarchive]').forEach(x => x.onclick = async () => {
      try {
        const j = await api('/api/enterprise/archive', { room: x.dataset.unarchive, archived: false });
        ent.archivedRooms = j.archivedRooms; renderSidebar();
        toast('🗄 Unarchived', 'Chat is back in your list.', x.dataset.unarchive);
      } catch (e) { alert(e.message); }
    });
  }

  /* ---------------- shared pieces ---------------- */
  const badge = n => n ? `<span class="ent-badge">${n > 99 ? '99+' : n}</span>` : '';
  const skillChips = () => (ent.skills || []).map(s =>
    `<div class="ent-skill"><span class="ent-lock">🔒</span><div><b>${esc(s.title)}</b><small>Mandatory AI skill · cannot be turned off inside this Enterprise</small><p>${esc(s.text)}</p></div>${ent.isOwner ? `<button class="ent-mini" data-delskill="${esc(s.id)}">Delete</button>` : ''}</div>`).join('');
  const membersList = (withDm, withRemove) => `<div class="ent-members"><h3>Participants · ${ent.members.length}/${ent.maxMembers}</h3>${
    ent.members.map(m => `<div class="ent-member">
      <span class="ent-ava">${initial(m.name || m.username)}<i class="ent-dot ${statusDot(m)}"></i></span>
      <div class="ent-mid"><b>${esc(m.name || m.username)}${m.username === ent.me ? ' (you)' : ''}</b>
      <small>@${esc(m.username)} · ${esc(m.role)}${isOnline(m.username) ? ' · ' + esc(m.status || 'online') : ' · offline'}${m.statusText ? ' · ' + esc(m.statusText) : ''}${ent.last?.dms?.[m.username] ? ' · ' + esc(ent.last.dms[m.username].text) : ''}</small></div>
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
    } else if (view === 'starred' && ent) {
      h = `<h1 class="ent-h1small">⭐ Starred</h1>
        <p class="ent-sub">Messages you starred — only you see this list.</p>
        <div class="ent-results">${starredList === null ? '<p class="ent-sub">Loading…</p>'
          : starredList.length ? starredList.map(x => `<button class="ent-result" data-result-room="${esc(x.room)}">
              <small>⭐ ${esc(x.label)} · ${esc(x.message.name)} · ${new Date(x.message.at).toLocaleString()}</small>
              <span>${esc((x.message.text || x.message.poll?.question || x.message.attachment?.name || '').slice(0, 220))}</span></button>`).join('')
          : '<p class="ent-sub">Nothing starred yet. Hover a message and tap ⭐.</p>'}</div>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'activity' && ent) {
      h = `<h1 class="ent-h1small">📜 Activity</h1>
        <p class="ent-sub">Everything happening in ${esc(ent.name)}.</p>
        <div class="ent-activity">${(ent.activity || []).map(a => `<div class="ent-act">
          <span class="ent-act-icon">${esc(a.icon)}</span>
          <div class="ent-mid"><b>${esc(a.name)}</b> <span>${esc(a.text)}</span>
          <small>${new Date(a.at).toLocaleString()}</small></div></div>`).join('') || '<p class="ent-sub">No activity yet.</p>'}</div>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'announcements' && ent) {
      const anns = ent.announcements || [];
      h = `<h1 class="ent-h1small">📣 Announcements</h1>
        <p class="ent-sub">Official announcements. Every member must acknowledge — managers see exactly who confirmed and who is still pending.</p>
        ${ent.myRole !== 'member' ? `<div class="ent-form ent-wide-form">
          <textarea id="entAnnText" placeholder="Announcement for all members…"></textarea>
          <button class="ent-white" id="entAnnPost">Post announcement</button></div>` : ''}
        <div class="ent-org-list">${anns.map(a => {
          const acked = (a.acks || []).some(k => k.username === ent.me);
          const audience = ent.members.filter(m => m.username !== a.by);
          const done = audience.filter(m => (a.acks || []).some(k => k.username === m.username));
          const pending = audience.filter(m => !(a.acks || []).some(k => k.username === m.username));
          const pct = audience.length ? Math.round(done.length / audience.length * 100) : 100;
          return `<div class="ent-org-card">
            <b>📣 ${esc(a.text)}</b>
            <small>${esc(a.byName || memberOf(a.by)?.name || 'Manager')} · ${new Date(a.at).toLocaleString()}</small>
            <div class="ent-ackbar"><i style="width:${pct}%"></i></div>
            <small>${done.length}/${audience.length} acknowledged (${pct}%)${pending.length ? ' · pending: ' + esc(pending.map(m => m.name).join(', ')) : ' · everyone confirmed ✓'}</small>
            <div class="ent-task-btns">
              ${a.by !== ent.me && !acked ? `<button class="ent-white ent-small" data-ack="${esc(a.id)}">✓ I read & understood</button>` : ''}
              ${acked ? '<span class="ent-chip ent-chip-ok">✓ Acknowledged</span>' : ''}
              ${ent.myRole !== 'member' && pending.length ? `<button class="ent-mini" data-remind="${esc(a.id)}">Remind pending (${pending.length})</button>` : ''}
            </div></div>`;
        }).join('') || '<p class="ent-sub">No announcements yet.</p>'}</div>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'approvals' && ent) {
      const list = ent.approvals || [];
      const chip = st => `<span class="ent-chip ${st === 'approved' ? 'ent-chip-ok' : st === 'rejected' ? 'ent-chip-bad' : st === 'cancelled' ? '' : 'ent-chip-wait'}">${esc(st)}</span>`;
      h = `<h1 class="ent-h1small">✔ Approvals</h1>
        <p class="ent-sub">Request approval for expenses, time off, documents or purchases. The approver decides with a note — everything is recorded.</p>
        <div class="ent-form ent-wide-form">
          <input id="entApTitle" placeholder="What needs approval?">
          <div class="ent-form-row">
            <select id="entApKind"><option value="expense">Expense</option><option value="time-off">Time off</option>
              <option value="document">Document</option><option value="purchase">Purchase</option><option value="other" selected>Other</option></select>
            <input id="entApAmount" placeholder="Amount (optional)">
            <select id="entApApprover">${ent.members.filter(m => m.username !== ent.me).map(m => `<option value="${esc(m.username)}">${esc(m.name || m.username)}</option>`).join('')}</select>
          </div>
          <textarea id="entApDetails" placeholder="Details for the approver…"></textarea>
          <button class="ent-white" id="entApAdd">Request approval</button>
        </div>
        <div class="ent-org-list">${list.map(a => `<div class="ent-org-card">
          <b>${esc(a.title)} ${chip(a.status)}</b>
          <small>${esc(a.kind)}${a.amount ? ' · ' + esc(a.amount) : ''} · requested by ${esc(memberOf(a.by)?.name || a.by)} · approver ${esc(memberOf(a.approver)?.name || a.approver)} · ${new Date(a.at).toLocaleString()}</small>
          ${a.details ? `<p>${esc(a.details)}</p>` : ''}
          ${a.status !== 'pending' ? `<small>${esc(a.status)} by ${esc(memberOf(a.decidedBy)?.name || a.decidedBy)}${a.note ? ' — “' + esc(a.note) + '”' : ''}</small>` : ''}
          ${a.status === 'pending' && (a.approver === ent.me || ent.isOwner) ? `<div class="ent-form-row">
            <input id="note-${esc(a.id)}" placeholder="Decision note (optional)">
            <button class="ent-white ent-small" data-approve="${esc(a.id)}">✓ Approve</button>
            <button class="ent-mini" data-reject="${esc(a.id)}">✗ Reject</button></div>` : ''}
          ${a.status === 'pending' && a.by === ent.me ? `<div class="ent-task-btns"><button class="ent-mini" data-apcancel="${esc(a.id)}">Cancel request</button></div>` : ''}
        </div>`).join('') || '<p class="ent-sub">No approval requests yet.</p>'}</div>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'incidents' && ent) {
      const list = ent.incidents || [];
      const oncall = memberOf(ent.oncall);
      const sevChip = sv => `<span class="ent-chip ent-sev-${esc(sv)}">${esc(sv)}</span>`;
      h = `<h1 class="ent-h1small">🆘 On-call & incidents</h1>
        <div class="ent-org-card ent-oncall">
          <b>${oncall ? '🟢 On call now: ' + esc(oncall.name) + (ent.oncall === ent.me ? ' (you)' : '') : '⚪ Nobody is on call'}</b>
          <small>Incidents alert the on-call member and admins instantly.</small>
          ${ent.myRole !== 'member' ? `<div class="ent-form-row">
            <select id="entOncallSel"><option value="">— nobody —</option>
            ${ent.members.map(m => `<option value="${esc(m.username)}" ${ent.oncall === m.username ? 'selected' : ''}>${esc(m.name || m.username)}</option>`).join('')}</select>
            <button class="ent-white ent-small" id="entOncallSet">Set on-call</button></div>` : ''}
        </div>
        <div class="ent-form ent-wide-form">
          <input id="entIncTitle" placeholder="What happened?">
          <div class="ent-form-row">
            <select id="entIncSev"><option value="low">Low</option><option value="medium" selected>Medium</option>
              <option value="high">High</option><option value="critical">Critical</option></select>
          </div>
          <textarea id="entIncDetails" placeholder="Details, impact, what you already tried…"></textarea>
          <button class="ent-white ent-danger" id="entIncAdd">🆘 Open incident & alert on-call</button>
        </div>
        <div class="ent-org-list">${list.map(i => `<div class="ent-org-card ${i.status !== 'resolved' ? 'ent-inc-open' : ''}">
          <b>${i.status === 'resolved' ? '✅' : '🆘'} ${esc(i.title)} ${sevChip(i.severity)}
            <span class="ent-chip ${i.status === 'resolved' ? 'ent-chip-ok' : 'ent-chip-wait'}">${esc(i.status)}</span></b>
          <small>reported by ${esc(memberOf(i.by)?.name || i.by)} · ${new Date(i.at).toLocaleString()}
            ${i.ackBy ? ' · acknowledged by ' + esc(memberOf(i.ackBy)?.name || i.ackBy) : ''}
            ${i.resolvedBy ? ' · resolved by ' + esc(memberOf(i.resolvedBy)?.name || i.resolvedBy) : ''}</small>
          ${i.details ? `<p>${esc(i.details)}</p>` : ''}
          <div class="ent-task-btns">
            ${i.status === 'open' && (ent.myRole !== 'member' || ent.oncall === ent.me) ? `<button class="ent-white ent-small" data-incack="${esc(i.id)}">👀 Acknowledge</button>` : ''}
            ${i.status !== 'resolved' && (ent.myRole !== 'member' || ent.oncall === ent.me || i.by === ent.me) ? `<button class="ent-mini" data-incresolve="${esc(i.id)}">✓ Resolve</button>` : ''}
          </div></div>`).join('') || '<p class="ent-sub">No incidents. Quiet day.</p>'}</div>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'directory' && ent) {
      const q = dirQ.trim().toLowerCase();
      const depts = [...new Set(ent.members.map(m => m.department).filter(Boolean))].sort();
      const shown = ent.members.filter(m => !q || [m.name, m.username, m.title, m.department, m.role]
        .join(' ').toLowerCase().includes(q));
      const me = memberOf(ent.me) || {};
      h = `<h1 class="ent-h1small">🏢 Directory</h1>
        <p class="ent-sub">Everyone in ${esc(ent.name)} — title, department and manager. Tap Chat to message anyone.</p>
        ${depts.length ? `<div class="ent-depts">${depts.map(d => `<button class="ent-chip ent-dept" data-dept="${esc(d)}">${esc(d)} · ${ent.members.filter(m => m.department === d).length}</button>`).join('')}</div>` : ''}
        <div class="ent-form ent-wide-form"><input id="entDirQ" placeholder="Search name, title or department…" value="${esc(dirQ)}"></div>
        <div class="ent-members">${shown.map(m => `<div class="ent-member">
          <span class="ent-ava">${initial(m.name || m.username)}<i class="ent-dot ${statusDot(m)}"></i></span>
          <div class="ent-mid"><b>${esc(m.name || m.username)}${m.username === ent.me ? ' (you)' : ''}${ent.oncall === m.username ? ' 🆘 on-call' : ''}</b>
          <small>${esc([m.title, m.department].filter(Boolean).join(' · ') || 'No title yet')} · @${esc(m.username)} · ${esc(m.role)}${m.manager ? ' · reports to ' + esc(memberOf(m.manager)?.name || m.manager) : ''}${isOnline(m.username) ? ' · online' : ' · offline'}${m.statusText ? ' · ' + esc(m.statusText) : ''}</small></div>
          ${m.username !== ent.me ? `<button class="ent-white ent-small" data-dm="${esc(m.username)}">Chat</button>` : ''}
        </div>`).join('') || '<p class="ent-sub">Nobody matches.</p>'}</div>
        <div class="ent-form ent-wide-form">
          <h3>My directory card</h3>
          <div class="ent-form-row">
            <input id="entMyTitle" placeholder="Job title" value="${esc(me.title || '')}">
            <input id="entMyDept" placeholder="Department" value="${esc(me.department || '')}">
            <select id="entMyManager"><option value="">No manager</option>
              ${ent.members.filter(m => m.username !== ent.me).map(m => `<option value="${esc(m.username)}" ${me.manager === m.username ? 'selected' : ''}>${esc(m.name || m.username)}</option>`).join('')}</select>
          </div>
          <button class="ent-white" id="entDirSave">Save my card</button>
        </div>
        <button class="ent-ghost" data-v="home">Back</button>`;
    } else if (view === 'kb' && ent) {
      const q = kbQ.trim().toLowerCase();
      const arts = [...(ent.kb || [])]
        .filter(a => !q || (a.title + ' ' + a.body + ' ' + (a.tags || '')).toLowerCase().includes(q))
        .sort((a, b) => (b.pinned - a.pinned) || (b.at - a.at));
      const editing = kbEditId ? (ent.kb || []).find(a => a.id === kbEditId) : null;
      h = `<h1 class="ent-h1small">📚 Knowledge base</h1>
        <p class="ent-sub">Company procedures and how-tos. The Enterprise AI reads these and answers by them.</p>
        <div class="ent-form ent-wide-form"><input id="entKbQ" placeholder="Search procedures…" value="${esc(kbQ)}"></div>
        <div class="ent-form ent-wide-form">
          <input id="entKbTitle" placeholder="Article title (e.g. How to request a refund)" value="${esc(editing?.title || '')}">
          <input id="entKbTags" placeholder="Tags (comma separated)" value="${esc(editing?.tags || '')}">
          <textarea id="entKbBody" placeholder="The procedure, step by step…">${esc(editing?.body || '')}</textarea>
          <button class="ent-white" id="entKbSave">${editing ? 'Save changes' : 'Add article'}</button>
          ${editing ? '<button class="ent-ghost" id="entKbCancelEdit">Cancel edit</button>' : ''}
        </div>
        <div class="ent-org-list">${arts.map(a => `<div class="ent-org-card">
          <b>${a.pinned ? '📌 ' : ''}${esc(a.title)}</b>
          <small>by ${esc(memberOf(a.by)?.name || a.by)} · ${new Date(a.updatedAt || a.at).toLocaleString()}${a.tags ? ' · ' + esc(a.tags) : ''}</small>
          <p class="ent-kb-body">${richText(a.body)}</p>
          <div class="ent-task-btns">
            ${(a.by === ent.me || ent.myRole !== 'member') ? `<button class="ent-mini" data-kbpin="${esc(a.id)}">${a.pinned ? 'Unpin' : '📌 Pin'}</button>
            <button class="ent-mini" data-kbedit="${esc(a.id)}">Edit</button>
            <button class="ent-mini" data-kbdel="${esc(a.id)}">Delete</button>` : ''}
          </div></div>`).join('') || '<p class="ent-sub">No articles yet — write the first procedure.</p>'}</div>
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
          <button class="ent-round ent-round-s" id="entMuteBtn" title="${isMuted(room) ? 'Unmute notifications' : 'Mute notifications'}">${isMuted(room) ? '🔕' : '🔔'}</button>
          <button class="ent-round ent-round-s" id="entArchiveBtn" title="${isArchived(room) ? 'Unarchive chat' : 'Archive chat'}">🗄</button>
          <label class="ent-disappear" title="Disappearing messages">⏱
            <select id="entDisappear" ${!peer && ent.myRole === 'member' ? 'disabled' : ''}>
              <option value="0" ${!roomTimer() ? 'selected' : ''}>Off</option>
              <option value="3600000" ${roomTimer() === 3600000 ? 'selected' : ''}>1 hour</option>
              <option value="86400000" ${roomTimer() === 86400000 ? 'selected' : ''}>24 hours</option>
              <option value="604800000" ${roomTimer() === 604800000 ? 'selected' : ''}>7 days</option>
            </select></label>
          <button class="ent-white ent-small" id="entHeadVoice">🎙 Voice</button>
        </div>
        ${roomTimer() ? `<div class="ent-timerbar">⏱ Disappearing messages on — new messages vanish after ${timerLabel(roomTimer())}</div>` : ''}
        <div class="ent-pinned" id="entPinned"></div>
        <div class="ent-msgs" id="entMsgs"></div>
        <div class="ent-typing" id="entTyping"></div>
        <div class="ent-replybar" id="entReplyBar" hidden></div>
        <div class="ent-schedbar" id="entSchedBar"></div>
        <div class="ent-panel" id="entPanel" hidden></div>
        <div class="ent-mentions" id="entMentions" hidden></div>
        <div class="ent-composer">
          <div class="ent-plus-wrap">
            <button class="ent-round ent-plus ${viewOnceNext ? 'ent-vo-on' : ''}" id="entPlusBtn" title="More actions" aria-haspopup="menu" aria-expanded="false">+</button>
            <div class="ent-plus-menu" id="entPlusMenu" role="menu" hidden>
              <button id="entEmoji" role="menuitem"><span>😊</span> Emoji</button>
              <button id="entPollBtn" role="menuitem"><span>📊</span> Poll</button>
              <button id="entSchedBtn" role="menuitem"><span>🕐</span> Schedule</button>
              <button id="entStickerBtn" role="menuitem"><span>🧸</span> Sticker</button>
              <button id="entLocationBtn" role="menuitem"><span>📍</span> Location</button>
              <button id="entContactBtn" role="menuitem"><span>👤</span> Contact</button>
              <button class="${viewOnceNext ? 'ent-vo-on' : ''}" id="entViewOnceBtn" role="menuitem"><span>👁</span> View once</button>
            </div>
          </div>
          <button class="ent-round" id="entAttach" title="Attach file or photo">📎</button>
          <input type="file" id="entFile" hidden>
          <button class="ent-round" id="entMic" title="Voice message">🎤</button>
          <textarea id="entInput" rows="2" placeholder="Message…  (@mention · /ai asks the AI)"></textarea>
          <button class="ent-white ent-send" id="entSend">Send</button>
        </div>
        <div class="ent-thread" id="entThread" hidden></div>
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
               <button class="ent-white" id="entCam">${voice.videoStream ? '📷 Camera off' : '📹 Camera'}</button>
               <button class="ent-white" id="entScreen">${voice.screenStream ? '🖥 Stop share' : '🖥 Share screen'}</button>
               <button class="ent-white" id="entTranscriptBtn">${voice.recog ? '⏹ Transcript' : '📝 Live transcript'}</button>
               <button class="ent-white ent-danger" id="entVoiceLeave">Leave voice</button>`
            : `<button class="ent-white ent-joinvoice" id="entVoiceJoin">Join voice</button>`}
          <button class="ent-ghost" data-v="chat" data-room="group">Group chat</button>
        </div>
        <video id="entLocalVideo" autoplay muted playsinline style="display:${(voice.videoStream||voice.screenStream)?'block':'none'};width:100%;max-height:320px;border-radius:16px;background:#111;object-fit:contain"></video>
        <div id="entTranscript" style="display:${voice.transcript?'block':'none'};text-align:start;background:#161616;border:1px solid #333;border-radius:14px;padding:12px;max-height:160px;overflow:auto;white-space:pre-wrap">${esc(voice.transcript)}</div>
        ${voice.transcript?'<button class="ent-white" id="entSummarizeMeeting">✨ Summarize meeting + tasks</button>':''}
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
          <button class="ent-white" id="entStarredBtn">⭐ Starred${(ent.starredIds || []).length ? ` (${ent.starredIds.length})` : ''}</button>
          <button class="ent-white" data-v="announcements">📣 Announcements ${badge(ent.org?.unacked)}</button>
          <button class="ent-white" data-v="approvals">✔ Approvals ${badge(ent.org?.approvalsForMe)}</button>
          <button class="ent-white" data-v="incidents">🆘 On-call & incidents ${badge(ent.org?.incidentsOpen)}</button>
          <button class="ent-white" data-v="directory">🏢 Directory</button>
          <button class="ent-white" data-v="kb">📚 Knowledge base</button>
          <button class="ent-white" data-v="activity">📜 Activity</button>
          <button class="ent-white" data-v="stats">📊 Stats & export</button>
          <button class="ent-white" id="entNotifyBtn">🔔 Notifications</button>
          ${ent.isOwner ? '<button class="ent-white" data-v="manage">Manage</button>' : ''}
          ${ent.myRole === 'admin' ? '<button class="ent-white" id="entAnnounce">Announcement</button>' : ''}
          <button class="ent-ghost" id="entLeave">Leave</button>
        </div>
        <div class="ent-statusbar">
          <span class="ent-ava">${initial(memberOf(ent.me)?.name || ent.me)}<i class="ent-dot ${statusDot(memberOf(ent.me))}"></i></span>
          <select id="entStatusSel">
            <option value="online" ${ent.myStatus?.status === 'online' ? 'selected' : ''}>🟢 Online</option>
            <option value="busy" ${ent.myStatus?.status === 'busy' ? 'selected' : ''}>🔴 Busy</option>
            <option value="away" ${ent.myStatus?.status === 'away' ? 'selected' : ''}>🟡 Away</option>
          </select>
          <input id="entStatusText" maxlength="60" placeholder="Status… (e.g. in a meeting)" value="${esc(ent.myStatus?.text || '')}">
          <button class="ent-white ent-small" id="entStatusSave">Set status</button>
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
      // In-site popup (never the browser's confirm dialog).
      const p = o.querySelector('.ent-pop');
      const others = Math.max(0, (ent.members || []).length - 1);
      const note = ent.isOwner
        ? (others
          ? 'You are the owner. If you leave, ownership will pass randomly to one of the other members.'
          : 'You are the only member. If you leave, this Enterprise will be deleted.')
        : 'The mandatory skill and shared brain will stop applying to your AI.';
      p.hidden = false;
      p.innerHTML = `<div class="ent-leave-pop" role="alertdialog" aria-modal="true" aria-labelledby="entLeaveTitle">
        <div class="ent-leave-icon">🚪</div>
        <h2 id="entLeaveTitle">Leave ${esc(ent.name)}?</h2>
        <p>${esc(note)}</p>
        <p class="ent-leave-err"></p>
        <div class="ent-leave-actions">
          <button class="ent-white ent-danger" id="entLeaveYes">Yes, leave</button>
          <button class="ent-ghost" id="entLeaveNo">Cancel</button>
        </div>
      </div>`;
      const yes = p.querySelector('#entLeaveYes');
      const no = p.querySelector('#entLeaveNo');
      const closePop = () => { p.hidden = true; p.innerHTML = ''; p.onclick = null; };
      no.onclick = closePop;
      p.onclick = e => { if (e.target === p) closePop(); };
      yes.onclick = async () => {
        yes.disabled = true; no.disabled = true; yes.textContent = 'Leaving…';
        try {
          await api('/api/enterprise/leave', {});
          closePop();
          leaveVoice(true);
          ent = null; stopSse(); view = 'home'; room = 'group'; messages = [];
          render(); // back to Join / Create
        } catch (e) {
          yes.disabled = false; no.disabled = false; yes.textContent = 'Yes, leave';
          p.querySelector('.ent-leave-err').textContent = e.message;
        }
      };
      no.focus();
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

    on('#entStatusSave', async () => {
      ent = (await api('/api/enterprise/status', {
        status: b.querySelector('#entStatusSel').value,
        text: b.querySelector('#entStatusText').value,
      })).enterprise; render();
    });
    on('#entStarredBtn', async () => {
      starredList = (await api('/api/enterprise/starred')).starred;
      view = 'starred'; render();
    });
    on('#entNotifyBtn', async () => {
      if (!('Notification' in window)) { alert('This browser does not support notifications.'); return; }
      const perm = await Notification.requestPermission();
      toast('🔔 Notifications ' + perm, perm === 'granted' ? 'You will be notified about new Enterprise messages.' : 'In-app toasts still work inside Enterprise.', null);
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
    /* org tools */
    on('#entAnnPost', async () => {
      ent = (await api('/api/enterprise/announce', { text: b.querySelector('#entAnnText').value })).enterprise; render();
    });
    b.querySelectorAll('[data-ack]').forEach(x => x.onclick = async () => {
      try { ent = (await api('/api/enterprise/announce/ack', { id: x.dataset.ack })).enterprise; render(); } catch (e) { err(e); }
    });
    b.querySelectorAll('[data-remind]').forEach(x => x.onclick = async () => {
      try { const j = await api('/api/enterprise/announce/remind', { id: x.dataset.remind }); toast('📣 Reminder sent', j.reminded + ' pending member(s) reminded.', null); } catch (e) { err(e); }
    });
    on('#entApAdd', async () => {
      ent = (await api('/api/enterprise/approval', {
        title: b.querySelector('#entApTitle').value, kind: b.querySelector('#entApKind').value,
        amount: b.querySelector('#entApAmount').value, approver: b.querySelector('#entApApprover').value,
        details: b.querySelector('#entApDetails').value,
      })).enterprise; render();
    });
    const decide = (id, decision) => async () => {
      try {
        ent = (await api('/api/enterprise/approval/decide', {
          id, decision, note: b.querySelector('#note-' + CSS.escape(id))?.value || '',
        })).enterprise; render();
      } catch (e) { err(e); }
    };
    b.querySelectorAll('[data-approve]').forEach(x => x.onclick = decide(x.dataset.approve, 'approved'));
    b.querySelectorAll('[data-reject]').forEach(x => x.onclick = decide(x.dataset.reject, 'rejected'));
    b.querySelectorAll('[data-apcancel]').forEach(x => x.onclick = decide(x.dataset.apcancel, 'cancelled'));
    on('#entOncallSet', async () => {
      ent = (await api('/api/enterprise/oncall', { username: b.querySelector('#entOncallSel').value })).enterprise; render();
    });
    on('#entIncAdd', async () => {
      ent = (await api('/api/enterprise/incident', {
        title: b.querySelector('#entIncTitle').value, severity: b.querySelector('#entIncSev').value,
        details: b.querySelector('#entIncDetails').value,
      })).enterprise; render();
    });
    b.querySelectorAll('[data-incack]').forEach(x => x.onclick = async () => {
      try { ent = (await api('/api/enterprise/incident/update', { id: x.dataset.incack, status: 'acknowledged' })).enterprise; render(); } catch (e) { err(e); }
    });
    b.querySelectorAll('[data-incresolve]').forEach(x => x.onclick = async () => {
      try { ent = (await api('/api/enterprise/incident/update', { id: x.dataset.incresolve, status: 'resolved' })).enterprise; render(); } catch (e) { err(e); }
    });
    const dirQEl = b.querySelector('#entDirQ');
    if (dirQEl) dirQEl.oninput = () => { dirQ = dirQEl.value; render(); const n = shell().querySelector('#entDirQ'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
    b.querySelectorAll('[data-dept]').forEach(x => x.onclick = () => { dirQ = dirQ === x.dataset.dept ? '' : x.dataset.dept; render(); });
    on('#entDirSave', async () => {
      ent = (await api('/api/enterprise/directory', {
        title: b.querySelector('#entMyTitle').value, department: b.querySelector('#entMyDept').value,
        manager: b.querySelector('#entMyManager').value,
      })).enterprise; render();
    });
    const kbQEl = b.querySelector('#entKbQ');
    if (kbQEl) kbQEl.oninput = () => { kbQ = kbQEl.value; render(); const n = shell().querySelector('#entKbQ'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
    on('#entKbSave', async () => {
      ent = (await api('/api/enterprise/kb', {
        id: kbEditId, title: b.querySelector('#entKbTitle').value,
        tags: b.querySelector('#entKbTags').value, body: b.querySelector('#entKbBody').value,
      })).enterprise; kbEditId = null; render();
    });
    on('#entKbCancelEdit', async () => { kbEditId = null; render(); });
    b.querySelectorAll('[data-kbpin]').forEach(x => x.onclick = async () => {
      try { ent = (await api('/api/enterprise/kb/pin', { id: x.dataset.kbpin })).enterprise; render(); } catch (e) { err(e); }
    });
    b.querySelectorAll('[data-kbedit]').forEach(x => x.onclick = () => { kbEditId = x.dataset.kbedit; render(); });
    b.querySelectorAll('[data-kbdel]').forEach(x => x.onclick = async () => {
      if (!confirm('Delete this article?')) return;
      try { ent = (await api('/api/enterprise/kb/delete', { id: x.dataset.kbdel })).enterprise; render(); } catch (e) { err(e); }
    });
    /* chat */
    const input = b.querySelector('#entInput');
    if (input) {
      input.focus();
      input.oninput = () => {
        input.style.height = 'auto'; input.style.height = Math.min(120, input.scrollHeight) + 'px';
        setDraft(room, input.value);
        if (Date.now() - lastTypingSent > 1800) {
          lastTypingSent = Date.now();
          api('/api/enterprise/typing', { room }).catch(() => {});
        }
        // @mention autocomplete
        const box = b.querySelector('#entMentions');
        const before = input.value.slice(0, input.selectionStart);
        const mm = before.match(/@([A-Za-z0-9_.-]*)$/);
        if (mm) {
          const q = mm[1].toLowerCase();
          const opts = [{ username: 'all', name: 'Everyone' },
            ...ent.members.filter(m => m.username !== ent.me)]
            .filter(m => m.username.toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q))
            .slice(0, 6);
          if (opts.length) {
            box.hidden = false;
            box.innerHTML = opts.map(m => `<button data-mention="${esc(m.username)}">
              <span class="ent-ava ent-ava-s">${m.username === 'all' ? '👥' : initial(m.name || m.username)}</span>
              <b>${esc(m.name || m.username)}</b><small>@${esc(m.username)}</small></button>`).join('');
            box.querySelectorAll('[data-mention]').forEach(x => x.onclick = () => {
              const pos = input.selectionStart;
              input.value = input.value.slice(0, pos - mm[0].length) + '@' + x.dataset.mention + ' ' + input.value.slice(pos);
              box.hidden = true; setDraft(room, input.value); input.focus();
            });
          } else box.hidden = true;
        } else box.hidden = true;
      };
      input.onkeydown = e => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
      };
      b.querySelector('#entSend').onclick = sendMessage;
      const plusBtn = b.querySelector('#entPlusBtn'), plusMenu = b.querySelector('#entPlusMenu');
      const closePlus = () => { plusMenu.hidden = true; plusBtn.classList.remove('open'); plusBtn.setAttribute('aria-expanded', 'false'); };
      plusBtn.onclick = e => {
        e.stopPropagation();
        const open = plusMenu.hidden;
        plusMenu.hidden = !open;
        plusBtn.classList.toggle('open', open);
        plusBtn.setAttribute('aria-expanded', String(open));
      };
      plusMenu.addEventListener('click', e => { if (e.target.closest('button')) closePlus(); });
      b.querySelector('.ent-composer').addEventListener('keydown', e => { if (e.key === 'Escape') closePlus(); });
      document.addEventListener('click', e => { if (plusMenu.isConnected && !e.target.closest('.ent-plus-wrap')) closePlus(); });
      b.querySelector('#entEmoji').onclick = () => {
        const bar = b.querySelector('#entEmojiBar'); bar.hidden = !bar.hidden;
      };
      b.querySelectorAll('[data-emoji]').forEach(x => x.onclick = () => { input.value += x.dataset.emoji; input.focus(); });
      const search = b.querySelector('#entSearch');
      search.oninput = () => { searchQ = search.value; renderMessages(false); };
      b.querySelector('#entHeadVoice').onclick = () => { view = 'voice'; render(); };
      b.querySelector('#entMuteBtn').onclick = async () => {
        try {
          const j = await api('/api/enterprise/mute', { room, muted: !isMuted(room) });
          ent.mutedRooms = j.mutedRooms; render();
        } catch (e) { alert(e.message); }
      };
      b.querySelector('#entArchiveBtn').onclick = async () => {
        try {
          const j = await api('/api/enterprise/archive', { room, archived: !isArchived(room) });
          ent.archivedRooms = j.archivedRooms;
          toast('🗄 ' + (isArchived(room) ? 'Archived' : 'Unarchived'),
            isArchived(room) ? 'Chat moved to Archived in the sidebar.' : 'Chat is back in your list.', room);
          render();
        } catch (e) { alert(e.message); }
      };
      b.querySelector('#entViewOnceBtn').onclick = () => {
        viewOnceNext = !viewOnceNext;
        b.querySelector('#entViewOnceBtn').classList.toggle('ent-vo-on', viewOnceNext);
        plusBtn.classList.toggle('ent-vo-on', viewOnceNext);
        toast('👁 View once ' + (viewOnceNext ? 'on' : 'off'),
          viewOnceNext ? 'Your next message/photo can be opened only once, then it disappears.' : 'Next message sends normally.', null);
        input.focus();
      };
      b.querySelector('#entDisappear').onchange = async e => {
        try {
          ent = (await api('/api/enterprise/disappear', { room, ms: +e.target.value })).enterprise;
          render();
        } catch (err2) { alert(err2.message); render(); }
      };

      /* attach file / photo */
      const fileInput = b.querySelector('#entFile');
      b.querySelector('#entAttach').onclick = () => fileInput.click();
      fileInput.onchange = async () => {
        const f = fileInput.files[0]; fileInput.value = '';
        if (!f) return;
        if (f.size > 50 * 1024 * 1024) { alert('File too large (max 50MB)'); return; }
        const dataUrl = await new Promise((res, rej) => {
          const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f);
        });
        try {
          const j = await api('/api/enterprise/message', {
            room, text: input.value.trim(), viewOnce: viewOnceNext,
            attachment: { name: f.name, dataUrl },
          });
          viewOnceNext = false;
          input.value = '';
          if (!messages.some(m => m.id === j.message.id)) { messages.push(j.message); appendMessage(j.message); }
        } catch (e) { alert(e.message); }
      };
      /* voice message: tap 🎤 to record (no time limit), tap ⏹ to stop + send */
      b.querySelector('#entMic').onclick = async () => {
        const btn = b.querySelector('#entMic');
        if (recording) { if (recording.rec.state !== 'inactive') recording.rec.stop(); return; }
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
          alert('Voice recording is not supported in this browser.'); return;
        }
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          });
        } catch { alert('Microphone blocked. Allow microphone access for voice messages.'); return; }
        const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg']
          .find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } });
        let rec;
        try { rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined); }
        catch { stream.getTracks().forEach(t => t.stop()); alert('Voice recording is not supported in this browser.'); return; }
        const chunks = [], started = Date.now();
        recording = { rec, stream };
        btn.textContent = '⏹'; btn.classList.add('ent-rec');
        btn.title = 'Stop and send voice message';
        const tick = () => {
          if (!recording || recording.rec !== rec) return;
          const sec = Math.floor((Date.now() - started) / 1000);
          btn.title = `Recording ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} — tap to stop and send`;
          recording.timer = setTimeout(tick, 500);
        };
        tick();
        rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onerror = () => { try { if (rec.state !== 'inactive') rec.stop(); } catch {} };
        rec.onstop = async () => {
          clearTimeout(recording?.timer);
          const duration = Math.max(1, Math.round((Date.now() - started) / 1000));
          stream.getTracks().forEach(t => t.stop());
          recording = null; btn.textContent = '🎤'; btn.classList.remove('ent-rec'); btn.title = 'Voice message';
          // Strip codec params (audio/webm;codecs=opus -> audio/webm): some
          // servers/players reject data URLs carrying them.
          const type = (rec.mimeType || mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
          const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : type.includes('mpeg') ? 'mp3' : 'webm';
          const blob = new Blob(chunks, { type });
          if (!blob.size) { alert('Recording was empty — try again.'); return; }
          if (blob.size > 50 * 1024 * 1024) { alert('Voice message too large (max 50MB)'); return; }
          let dataUrl;
          try {
            dataUrl = await new Promise((res, rej) => {
              const r = new FileReader();
              r.onload = () => res(r.result); r.onerror = () => rej(r.error || new Error('read failed'));
              r.readAsDataURL(blob);
            });
          } catch { alert('Could not read the recording — try again.'); return; }
          try {
            const j = await api('/api/enterprise/message', {
              room, text: '', attachment: { name: 'voice.' + ext, dataUrl, duration },
            });
            if (!messages.some(m => m.id === j.message.id)) { messages.push(j.message); appendMessage(j.message); }
          } catch (e) { alert(e.message); }
        };
        rec.start(1000); // no recording time limit — tap ⏹ to stop and send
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
      /* sticker / location / contact panels */
      const sendSpecial = async payload => {
        const j = await api('/api/enterprise/message', { room, text: '', ...payload });
        panel.hidden = true;
        if (!messages.some(m => m.id === j.message.id)) { messages.push(j.message); appendMessage(j.message); }
      };
      b.querySelector('#entStickerBtn').onclick = () => {
        if (!panel.hidden && panel.dataset.kind === 'sticker') { panel.hidden = true; return; }
        panel.dataset.kind = 'sticker'; panel.hidden = false;
        panel.innerHTML = `<b>🧸 Stickers</b><div class="ent-sticker-grid">
          ${STICKERS.map(x => `<button data-sticker="${x}" title="Send sticker">${x}</button>`).join('')}</div>`;
        panel.querySelectorAll('[data-sticker]').forEach(x => x.onclick = () =>
          sendSpecial({ sticker: x.dataset.sticker }).catch(e => alert(e.message)));
      };
      b.querySelector('#entLocationBtn').onclick = () => {
        if (!panel.hidden && panel.dataset.kind === 'location') { panel.hidden = true; return; }
        panel.dataset.kind = 'location'; panel.hidden = false;
        panel.innerHTML = `<b>📍 Share location</b>
          <input id="entLocLabel" placeholder="Place name (optional)">
          <div class="ent-loc-row"><input id="entLocLat" placeholder="Latitude" inputmode="decimal">
          <input id="entLocLng" placeholder="Longitude" inputmode="decimal"></div>
          <button class="ent-white ent-small" id="entLocMine">📍 Use my location</button>
          <button class="ent-white ent-small" id="entLocGo">Send location</button>
          <small id="entLocHint">Uses your browser location, or type coordinates manually.</small>`;
        panel.querySelector('#entLocMine').onclick = () => {
          const hint = panel.querySelector('#entLocHint');
          if (!navigator.geolocation) { hint.textContent = 'Geolocation not supported — type coordinates.'; return; }
          hint.textContent = 'Locating…';
          navigator.geolocation.getCurrentPosition(pos => {
            panel.querySelector('#entLocLat').value = pos.coords.latitude.toFixed(6);
            panel.querySelector('#entLocLng').value = pos.coords.longitude.toFixed(6);
            hint.textContent = 'Location found — press Send location.';
          }, () => { hint.textContent = 'Location blocked — type coordinates manually.'; },
          { timeout: 8000 });
        };
        panel.querySelector('#entLocGo').onclick = () => sendSpecial({ location: {
          lat: panel.querySelector('#entLocLat').value,
          lng: panel.querySelector('#entLocLng').value,
          label: panel.querySelector('#entLocLabel').value,
        } }).catch(e => alert(e.message));
      };
      b.querySelector('#entContactBtn').onclick = () => {
        if (!panel.hidden && panel.dataset.kind === 'contact') { panel.hidden = true; return; }
        panel.dataset.kind = 'contact'; panel.hidden = false;
        panel.innerHTML = `<b>👤 Share contact card</b><div class="ent-contact-list">
          ${ent.members.map(m => `<button data-contact="${esc(m.username)}">
            <span class="ent-ava ent-ava-s">${initial(m.name || m.username)}</span>
            <span class="ent-mid"><b>${esc(m.name || m.username)}${m.username === ent.me ? ' (you)' : ''}</b>
            <small>@${esc(m.username)} · ${esc(m.role)}</small></span></button>`).join('')}</div>`;
        panel.querySelectorAll('[data-contact]').forEach(x => x.onclick = () =>
          sendSpecial({ contact: { username: x.dataset.contact } }).catch(e => alert(e.message)));
      };
      renderSchedBar();

    }
    /* voice */
    on('#entVoiceJoin', joinVoice);
    on('#entVoiceLeave', async () => { leaveVoice(); render(); });
    on('#entCam', async () => {
      try {
        if (voice.videoStream) { voice.videoStream.getTracks().forEach(t=>t.stop()); voice.videoStream=null; }
        else { voice.videoStream = await navigator.mediaDevices.getUserMedia({video:true}); attachLocalVideo(voice.videoStream); addStreamToPeers(voice.videoStream); }
      } catch { alert('Camera blocked.'); }
      render(); attachLocalVideo(voice.screenStream||voice.videoStream);
    });
    on('#entScreen', async () => {
      try {
        if (voice.screenStream) { voice.screenStream.getTracks().forEach(t=>t.stop()); voice.screenStream=null; }
        else { voice.screenStream = await navigator.mediaDevices.getDisplayMedia({video:true,audio:true}); voice.screenStream.getVideoTracks()[0].onended=()=>{voice.screenStream=null;render();}; addStreamToPeers(voice.screenStream); }
      } catch { alert('Screen share cancelled or blocked.'); }
      render(); attachLocalVideo(voice.screenStream||voice.videoStream);
    });
    on('#entTranscriptBtn', () => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (voice.recog) { try{voice.recog.stop();}catch{} voice.recog=null; render(); return; }
      if (!SR) { alert('Live transcript needs Chrome/Edge speech recognition.'); return; }
      const r = new SR(); r.continuous=true; r.interimResults=true; r.lang = document.documentElement.lang==='he'?'he-IL':'en-US';
      r.onresult = e => { let fin=''; for (const res of e.results) if (res.isFinal) fin += res[0].transcript + ' '; if (fin.trim()) { voice.transcript += (voice.transcript?'\n':'') + (ent?.me||'Me') + ': ' + fin.trim(); const el=shell().querySelector('#entTranscript'); if(el){el.style.display='block';el.textContent=voice.transcript;el.scrollTop=el.scrollHeight;} } };
      r.onend = () => { if (voice.recog===r) { try{r.start();}catch{} } };
      voice.recog=r; try{r.start();}catch{}
      render();
    });
    on('#entSummarizeMeeting', async () => {
      try { const j = await api('/api/power/meeting', { transcript: voice.transcript }); alert('Summary:\n'+(j.summary||'')+'\n\nTasks:\n'+(j.tasks||[]).map(t=>'• '+t.title).join('\n')); }
      catch(e){ alert(e.message||'Failed'); }
    });
    on('#entMute', async () => {
      voice.muted = !voice.muted;
      voice.stream?.getAudioTracks().forEach(t => t.enabled = !voice.muted);
      await api('/api/enterprise/voice/state', { muted: voice.muted }).catch(() => {});
      render();
    });
  }

  /* ---------------- chat ---------------- */
  async function openRoom(r) {
    room = r; view = 'chat'; replyTo = null; searchQ = ''; typingUsers.clear(); threadMsgId = null;
    if (ent?.unread) {
      if (r === 'group') ent.unread.group = 0;
      else if (r.startsWith('dm:') && ent.unread.dms) ent.unread.dms[r.slice(3)] = 0;
    }
    render();
    const draftInput = shell().querySelector('#entInput');
    if (draftInput && getDraft(room)) { draftInput.value = getDraft(room); draftInput.dispatchEvent(new Event('input')); }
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
    input.value = ''; input.style.height = 'auto'; setDraft(room, '');
    const reply = replyTo; replyTo = null; renderReplyBar();
    try {
      const j = await api('/api/enterprise/message', { room, text, replyTo: reply?.id || null, viewOnce: viewOnceNext });
      viewOnceNext = false;
      shell().querySelector('#entViewOnceBtn')?.classList.remove('ent-vo-on');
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
  const fmtDur = sec => {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  };
  /* Voice-note player: ▶ play / ⏸ pause / ⏹ stop + seek bar. One at a time. */
  function wireVoicePlayers(root) {
    root.querySelectorAll('[data-voice-note]').forEach(note => {
      if (note.dataset.wired) return; note.dataset.wired = '1';
      const audio = note.querySelector('audio');
      const playBtn = note.querySelector('[data-voice-play]');
      const stopBtn = note.querySelector('[data-voice-stop]');
      const seek = note.querySelector('[data-voice-seek]');
      const timeEl = note.querySelector('[data-voice-time]');
      const known = Number(audio.dataset.duration) || 0;
      const total = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : known);
      const paint = () => {
        const t = total();
        timeEl.textContent = fmtDur(audio.currentTime || 0) + (t ? ' / ' + fmtDur(t) : '');
        if (document.activeElement !== seek) seek.value = t ? Math.round(audio.currentTime / t * 1000) : 0;
        playBtn.textContent = audio.paused ? '▶' : '⏸';
        playBtn.title = audio.paused ? 'Play voice message' : 'Pause voice message';
        note.classList.toggle('playing', !audio.paused);
      };
      playBtn.onclick = async () => {
        if (audio.paused) {
          document.querySelectorAll('[data-voice-note] audio').forEach(x => { if (x !== audio) x.pause(); });
          try { await audio.play(); } catch { alert('Could not play this voice message.'); }
        } else audio.pause();
        paint();
      };
      stopBtn.onclick = () => { audio.pause(); try { audio.currentTime = 0; } catch {} paint(); };
      seek.oninput = () => { const t = total(); if (t) { try { audio.currentTime = seek.value / 1000 * t; } catch {} } paint(); };
      audio.addEventListener('timeupdate', paint);
      audio.addEventListener('loadedmetadata', () => {
        // Recorded WebM often reports Infinity duration; force the browser to
        // compute the real length so the seek bar works.
        if (!Number.isFinite(audio.duration)) {
          const fix = () => { audio.removeEventListener('timeupdate', fix); try { audio.currentTime = 0; } catch {} paint(); };
          audio.addEventListener('timeupdate', fix);
          try { audio.currentTime = 1e7; } catch {}
        }
        paint();
      });
      audio.addEventListener('play', paint);
      audio.addEventListener('pause', paint);
      audio.addEventListener('ended', () => { try { audio.currentTime = 0; } catch {} paint(); });
      paint();
    });
  }
  function attachmentHtml(m) {
    const a = m.attachment;
    if (!a) return '';
    if (a.kind === 'image') return `<a class="ent-imgwrap" href="${a.dataUrl}" download="${esc(a.name)}" title="${esc(a.name)}"><img class="ent-img" src="${a.dataUrl}" alt="${esc(a.name)}"></a>`;
    if (a.kind === 'audio') return `<div class="ent-voice-note" data-voice-note>
      <button class="ent-voice-play" data-voice-play title="Play voice message" aria-label="Play voice message">▶</button>
      <button class="ent-voice-stop" data-voice-stop title="Stop" aria-label="Stop voice message">⏹</button>
      <input class="ent-voice-seek" data-voice-seek type="range" min="0" max="1000" value="0" aria-label="Seek">
      <small data-voice-time>${a.duration ? fmtDur(a.duration) : '0:00'}</small>
      <audio preload="metadata" src="${a.dataUrl}" data-duration="${a.duration || 0}"></audio>
    </div>`;
    return `<a class="ent-file" href="${a.dataUrl}" download="${esc(a.name)}">📎 <span><b>${esc(a.name)}</b><small>${fmtSize(a.size)} · tap to download</small></span></a>`;
  }
  function specialHtml(m) {
    if (m.sticker) return `<div class="ent-sticker-big">${esc(m.sticker)}</div>`;
    if (m.location) {
      const { lat, lng, label } = m.location;
      return `<a class="ent-location" target="_blank" rel="noopener noreferrer"
        href="https://www.google.com/maps?q=${encodeURIComponent(lat + ',' + lng)}">
        <span class="ent-location-pin">📍</span><span><b>${esc(label || 'Shared location')}</b>
        <small>${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)} · tap to open in Maps</small></span></a>`;
    }
    if (m.contact) {
      const c = memberOf(m.contact.username) || m.contact;
      return `<div class="ent-contact-card">
        <span class="ent-ava">${initial(c.name || c.username)}<i class="ent-dot ${statusDot(c)}"></i></span>
        <span class="ent-mid"><b>${esc(c.name || c.username)}</b>
        <small>@${esc(c.username)} · ${esc(c.role || 'member')}${c.statusText ? ' · ' + esc(c.statusText) : ''}</small></span>
        ${c.username !== ent.me ? `<button class="ent-white ent-small" data-contact-dm="${esc(c.username)}">Message</button>` : ''}
      </div>`;
    }
    return '';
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
    if (m.deleted) return `<div class="ent-msg ${m.from === ent.me ? 'me' : ''}" data-id="${m.id}"><div class="ent-bubble deleted">${m.expired ? '⏱ Message disappeared' : 'Message deleted'}</div></div>`;
    const mineMsg = m.from === ent.me;
    const replied = m.replyTo ? messages.find(x => x.id === m.replyTo) : null;
    const reactions = Object.entries(m.reactions || {})
      .map(([e, users]) => `<button class="ent-reaction ${users.includes(ent.me) ? 'mine' : ''}" data-react="${esc(e)}">${esc(e)} ${users.length}</button>`).join('');
    const mentionedMe = (m.mentions || []).includes(ent.me);
    const threadCount = (m.thread || []).length;
    return `<div class="ent-msg ${mineMsg ? 'me' : ''} ${m.ai ? 'ai' : ''} ${mentionedMe ? 'mentioned' : ''}" data-id="${m.id}">
      ${!mineMsg ? `<span class="ent-ava ent-ava-s">${m.ai ? '✦' : initial(m.name)}</span>` : ''}
      <div class="ent-bubble">
        <div class="ent-bname">${esc(m.name)}${m.ai ? ' <span class="ent-aitag">AI</span>' : ''}${m.pinned ? ' 📌' : ''}${isStarred(m.id) ? ' ⭐' : ''}</div>
        ${m.forwardedFrom ? `<div class="ent-forwarded">↪ Forwarded from ${esc(m.forwardedFrom)}</div>` : ''}
        ${replied ? `<div class="ent-quote"><b>${esc(replied.name)}</b> ${esc(replied.deleted ? 'Message deleted' : replied.text.slice(0, 120))}</div>` : ''}
        ${m.viewOnce && m.locked
          ? `<button class="ent-viewonce-locked" data-act="viewonce">👁 <span><b>View once</b><small>Tap to view — it disappears after opening</small></span></button>`
          : m.viewOnce && m.viewOnceOpened
            ? `<div class="ent-viewonce-opened">👁 View once · opened${m.from === ent.me ? ' by recipient' : ''} — gone</div>`
            : `${m.text ? `<div class="ent-btext">${richText(m.text)}</div>` : ''}${attachmentHtml(m)}${pollHtml(m)}${specialHtml(m)}${m.viewOnce ? `<div class="ent-viewonce-tag">👁 View once · ${m.from === ent.me ? 'not opened yet' : ''}</div>` : ''}`}
        ${threadCount ? `<button class="ent-threadlink" data-act="thread">🧵 ${threadCount} repl${threadCount === 1 ? 'y' : 'ies'} · ${esc(m.thread[threadCount - 1].name)}: ${esc(m.thread[threadCount - 1].text.slice(0, 60))}</button>` : ''}
        <div class="ent-bmeta">${m.expiresAt ? '⏱ ' : ''}${m.edited ? 'edited · ' : ''}${timeOf(m.at)} ${ticksHtml(m)}</div>
        ${reactions ? `<div class="ent-reactions">${reactions}</div>` : ''}
        <div class="ent-msgtools">
          ${['❤️', '👍', '🔥', '😂'].map(e => `<button data-react="${e}" title="React">${e}</button>`).join('')}
          <button data-act="reply" title="Reply">↩</button>
          <button data-act="thread" title="Thread">🧵</button>
          <button data-act="star" title="${isStarred(m.id) ? 'Unstar' : 'Star'}">${isStarred(m.id) ? '🌟' : '⭐'}</button>
          ${m.viewOnce ? '' : '<button data-act="forward" title="Forward">⤴</button>'}
          <button data-act="pin" title="Pin">📌</button>
          <button data-act="copy" title="Copy">⧉</button>
          ${mineMsg ? '<button data-act="info" title="Message info">ℹ️</button><button data-act="edit" title="Edit">✎</button><button data-act="delete" title="Delete">🗑</button>' : ''}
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
    wireVoicePlayers(box);
    box.querySelectorAll('[data-contact-dm]').forEach(x => x.onclick = () => openRoom('dm:' + x.dataset.contactDm));
    box.querySelectorAll('.ent-msg').forEach(el => {
      const m = messages.find(x => x.id === el.dataset.id);
      if (!m) return;
      /* touch: tap a message to show/hide its tools (no hover on phones) */
      el.addEventListener('click', e => {
        if (e.target.closest('button,a,input,select,textarea')) return;
        box.querySelectorAll('.ent-msg.tools-open').forEach(x => { if (x !== el) x.classList.remove('tools-open'); });
        el.classList.toggle('tools-open');
      });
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
          if (act === 'viewonce') {
            const j = await api('/api/enterprise/view-once/open', { room, id: m.id });
            const r = j.message;
            const p = shell().querySelector('.ent-pop');
            p.hidden = false;
            p.innerHTML = `<div class="ent-pop-wide"><h2>👁 View once</h2>
              <p class="ent-sub">From ${esc(r.name)} · this disappears when you close it</p>
              ${r.text ? `<div class="ent-btext">${richText(r.text)}</div>` : ''}
              ${attachmentHtml(r)}${specialHtml(r)}
              <button class="ent-white" id="entVoClose">Close</button></div>`;
            p.querySelector('#entVoClose').onclick = () => { p.hidden = true; renderMessages(false); };
            wireVoicePlayers(p);
            p.querySelectorAll('[data-contact-dm]').forEach(x => x.onclick = () => { p.hidden = true; openRoom('dm:' + x.dataset.contactDm); });
            Object.assign(m, { viewOnceOpened: true, locked: false, text: '', attachment: null, location: null, sticker: null, contact: null });
          }
          else if (act === 'reply') { replyTo = m; renderReplyBar(); shell().querySelector('#entInput')?.focus(); }
          else if (act === 'thread') { threadMsgId = m.id; renderThread(); }
          else if (act === 'star') {
            const j = await api('/api/enterprise/star', { room, id: m.id });
            ent.starredIds = j.starredIds; renderMessages(false);
          } else if (act === 'forward') openForward(m);
          else if (act === 'info') openInfo(m);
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
  function openForward(m) {
    const p = shell().querySelector('.ent-pop');
    p.hidden = false;
    p.innerHTML = `<div class="ent-pop-wide"><h2>⤴ Forward to…</h2>
      <div class="ent-fwd-list">
        <button class="ent-white" data-fwd="group">👥 ${esc(ent.name)} (group)</button>
        ${ent.members.filter(x => x.username !== ent.me).map(x =>
          `<button class="ent-ghost" data-fwd="dm:${esc(x.username)}">${esc(x.name || x.username)}</button>`).join('')}
      </div>
      <button class="ent-ghost" id="entFwdNo">Cancel</button></div>`;
    p.querySelector('#entFwdNo').onclick = () => p.hidden = true;
    p.querySelectorAll('[data-fwd]').forEach(x => x.onclick = async () => {
      try {
        await api('/api/enterprise/forward', { room, id: m.id, toRoom: x.dataset.fwd });
        p.hidden = true;
        toast('⤴ Forwarded', 'Message forwarded.', x.dataset.fwd);
      } catch (e) { alert(e.message); }
    });
  }
  async function openInfo(m) {
    try {
      const j = await api('/api/enterprise/message/info', { room, id: m.id });
      const p = shell().querySelector('.ent-pop');
      p.hidden = false;
      p.innerHTML = `<div class="ent-pop-wide"><h2>ℹ️ Message info</h2>
        <p class="ent-sub">Sent ${new Date(j.sentAt).toLocaleString()}</p>
        <div class="ent-info-list">
          <h3>✓✓ Read by ${j.readers.length}/${j.total}</h3>
          ${j.readers.map(r => `<p><span class="ent-ticks blue">✓✓</span> <b>${esc(r.name)}</b>${r.at ? ' · ' + new Date(r.at).toLocaleString() : ''}</p>`).join('') || '<p>Nobody yet.</p>'}
          ${j.notRead.length ? `<h3>Not read yet</h3>${j.notRead.map(r => `<p><span class="ent-ticks">✓✓</span> ${esc(r.name)}</p>`).join('')}` : ''}
        </div>
        <button class="ent-white" id="entInfoOk">Close</button></div>`;
      p.querySelector('#entInfoOk').onclick = () => p.hidden = true;
    } catch (e) { alert(e.message); }
  }
  function renderThread() {
    const box = shell().querySelector('#entThread');
    if (!box) return;
    const m = messages.find(x => x.id === threadMsgId);
    if (!m) { box.hidden = true; threadMsgId = null; return; }
    box.hidden = false;
    box.innerHTML = `<div class="ent-thread-head"><b>🧵 Thread</b>
        <button id="entThreadX" title="Close thread">×</button></div>
      <div class="ent-thread-orig"><b>${esc(m.name)}</b><div>${richText(m.text || m.poll?.question || m.attachment?.name || '')}</div>
        <small>${timeOf(m.at)}</small></div>
      <div class="ent-thread-list">${(m.thread || []).map(r => `<div class="ent-thread-reply ${r.from === ent.me ? 'me' : ''}">
        <b>${esc(r.name)}</b><div>${richText(r.text)}</div><small>${timeOf(r.at)}</small></div>`).join('')
        || '<p class="ent-sub">No replies yet — start the thread.</p>'}</div>
      <div class="ent-thread-composer">
        <input id="entThreadInput" placeholder="Reply in thread…">
        <button class="ent-white ent-small" id="entThreadSend">Send</button>
      </div>`;
    box.querySelector('#entThreadX').onclick = () => { threadMsgId = null; box.hidden = true; };
    const send = async () => {
      const input = box.querySelector('#entThreadInput');
      const text = input.value.trim();
      if (!text) return;
      try {
        const j = await api('/api/enterprise/thread', { room, id: m.id, text });
        Object.assign(m, j.message);
        renderMessages(false); renderThread();
        shell().querySelector('#entThreadInput')?.focus();
      } catch (e) { alert(e.message); }
    };
    box.querySelector('#entThreadSend').onclick = send;
    box.querySelector('#entThreadInput').onkeydown = e => { if (e.key === 'Enter') send(); };
    const list = box.querySelector('.ent-thread-list');
    list.scrollTop = list.scrollHeight;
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
  function attachLocalVideo(stream){ const v=shell().querySelector('#entLocalVideo'); if(v&&stream){v.srcObject=stream;v.style.display='block';} }
  function addStreamToPeers(stream){ for (const pc of voice.peers.values()) stream.getTracks().forEach(t=>{ try{pc.addTrack(t,stream);}catch{} }); }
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
    voice.videoStream?.getTracks().forEach(t=>t.stop()); voice.videoStream=null;
    voice.screenStream?.getTracks().forEach(t=>t.stop()); voice.screenStream=null;
    if(voice.recog){try{voice.recog.stop();}catch{} voice.recog=null;}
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
