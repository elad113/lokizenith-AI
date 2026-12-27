/* Lokizenith Meetings — Zoom-style standalone meetings screen (More -> Meetings).
   Create / join by code, WebRTC mesh video tiles, green speaking glow,
   mute/camera, participants, reactions, chat, screen share, recording,
   live captions/transcript + AI summary, polls, waiting room, host controls,
   host-presented image as a big tile for everyone. */
(function () {
  'use strict';
  if (window.LZMeetings) return;

  var S = {
    open: false, view: 'home', // home | prejoin | waiting | room
    code: '', rawCode: '', pid: '', host: false, title: '',
    name: '', meeting: null, participants: new Map(),
    localStream: null, screenStream: null, sharing: false,
    muted: false, camera: true, hand: false, speaking: false,
    peers: new Map(), // pid -> {pc, stream, analyser, pendingIce:[]}
    es: null, timer: null, startedAt: 0, panel: null, // chat|people|transcript|polls
    pinned: null, spotlight: false, recorder: null, recChunks: [], recording: false,
    recognition: null, captions: false, captionLang: 'he-IL',
    filter: 'none', filterStream: null, filterTimer: null,
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    pendingJoin: null, audioCtx: null, localAnalyser: null, speakTimer: null,
    unreadChat: 0, devices: { cam: '', mic: '', speaker: '' },
    image: null // host-presented image {id,dataUrl,name,by,byName,at}
  };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(s, r) { return (r || document).querySelector(s); }
  function initials(n) { return String(n || '?').trim().split(/\s+/).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase() || '?'; }
  function token() { try { return localStorage.getItem('lz.authToken') || ''; } catch (e) { return ''; } }
  function api(path, body) {
    var h = { 'Content-Type': 'application/json' };
    var t = token(); if (t) h['x-lz-token'] = t;
    return fetch(path, { method: 'POST', headers: h, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }); });
  }
  function toast(msg) {
    var el = $('#mtToast'); if (!el) return;
    el.textContent = msg; el.classList.add('show');
    clearTimeout(el._t); el._t = setTimeout(function () { el.classList.remove('show'); }, 3200);
  }
  function fmtTime(ms) {
    var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
    return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
  }

  /* ---------------- shell ---------------- */
  function build() {
    if ($('#lzMeetings')) return;
    var el = document.createElement('section');
    el.id = 'lzMeetings'; el.className = 'mt'; el.hidden = true;
    el.setAttribute('aria-label', 'Meetings');
    el.innerHTML =
      '<div class="mt-bg" aria-hidden="true"></div>' +
      '<header class="mt-top">' +
        '<div class="mt-brand"><span class="mt-logo">🎥</span><div><b>Meetings</b><small>Lokizenith video meetings</small></div></div>' +
        '<div class="mt-top-mid" id="mtTopMid"></div>' +
        '<button type="button" class="mt-x" id="mtClose" aria-label="Close">✕</button>' +
      '</header>' +
      '<main class="mt-main" id="mtMain"></main>' +
      '<div class="mt-reactions" id="mtReactions" aria-hidden="true"></div>' +
      '<div class="mt-toast" id="mtToast" role="status"></div>';
    document.body.appendChild(el);
    $('#mtClose').onclick = function () {
      if (S.view === 'room' || S.view === 'waiting') { if (!confirm('Leave the meeting?')) return; leave(true); }
      close();
    };
    document.addEventListener('keydown', function (e) {
      if (!S.open || S.view !== 'room') return;
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement && document.activeElement.tagName || '')) return;
      var k = e.key.toLowerCase();
      if (k === 'm') toggleMute(); else if (k === 'v') toggleCamera();
      else if (k === 's') toggleShare(); else if (k === 'h') toggleHand();
      else if (k === 'c') togglePanel('chat');
    });
  }
  function open(code) {
    build();
    S.open = true;
    $('#lzMeetings').hidden = false;
    document.body.classList.add('mt-open');
    try { S.name = localStorage.getItem('lz.meetName') || ''; } catch (e) {}
    fetch('/api/meetings/ice').then(function (r) { return r.json(); })
      .then(function (j) { if (j && j.iceServers) S.iceServers = j.iceServers; }).catch(function () {});
    if (code) { S.pendingJoin = code; showPrejoin('join', code); }
    else if (S.view === 'home') showHome();
  }
  function close() {
    S.open = false;
    var el = $('#lzMeetings'); if (el) el.hidden = true;
    document.body.classList.remove('mt-open');
  }

  /* ---------------- home ---------------- */
  function recent() { try { return JSON.parse(localStorage.getItem('lz.meetRecent') || '[]'); } catch (e) { return []; } }
  function saveRecent(code, title) {
    try {
      var r = recent().filter(function (x) { return x.code !== code; });
      r.unshift({ code: code, title: title, at: Date.now() });
      localStorage.setItem('lz.meetRecent', JSON.stringify(r.slice(0, 6)));
    } catch (e) {}
  }
  function showHome() {
    S.view = 'home'; $('#mtTopMid').innerHTML = '';
    var rec = recent();
    $('#mtMain').innerHTML =
      '<div class="mt-home">' +
        '<div class="mt-hero"><h1>Meetings</h1><p>פגישות וידאו כמו Zoom — פתח פגישה, שתף קוד, וכולם נכנסים עם וידאו, צ׳אט, ריאקשנים ושיתוף מסך.</p></div>' +
        '<div class="mt-cards">' +
          '<div class="mt-card mt-card-create"><div class="mt-card-ic">📹</div><h2>New meeting</h2>' +
            '<input id="mtTitle" class="mt-in" placeholder="Meeting title (optional)" maxlength="80">' +
            '<input id="mtName" class="mt-in" placeholder="Your name" maxlength="40" value="' + esc(S.name) + '">' +
            '<button type="button" class="mt-btn mt-btn-primary" id="mtCreate">Start meeting</button></div>' +
          '<div class="mt-card"><div class="mt-card-ic">🔑</div><h2>Join with code</h2>' +
            '<input id="mtJoinCode" class="mt-in mt-code-in" placeholder="ABC-DEF-GHI" maxlength="11" autocomplete="off">' +
            '<input id="mtName2" class="mt-in" placeholder="Your name" maxlength="40" value="' + esc(S.name) + '">' +
            '<button type="button" class="mt-btn" id="mtJoin">Join meeting</button></div>' +
        '</div>' +
        (rec.length ? '<div class="mt-recent"><h3>Recent meetings</h3>' + rec.map(function (r) {
          return '<button type="button" class="mt-recent-row" data-code="' + esc(r.code) + '"><span>🎥 ' + esc(r.title || 'Meeting') + '</span><code>' + esc(r.code) + '</code></button>';
        }).join('') + '</div>' : '') +
        '<div class="mt-feats"><span>🎥 Video tiles</span><span>🟢 Speaking glow</span><span>💬 Chat</span><span>😀 Reactions</span><span>🖥️ Screen share</span><span>🖼️ Share image</span><span>⏺️ Record</span><span>CC Captions + AI summary</span><span>📊 Polls</span><span>✋ Raise hand</span><span>🚪 Waiting room</span></div>' +
      '</div>';
    $('#mtCreate').onclick = function () {
      S.name = $('#mtName').value.trim() || 'Guest'; saveName();
      showPrejoin('create', null, $('#mtTitle').value.trim());
    };
    $('#mtJoin').onclick = function () {
      var code = $('#mtJoinCode').value.trim();
      if (!code) return toast('Enter a meeting code');
      S.name = $('#mtName2').value.trim() || 'Guest'; saveName();
      showPrejoin('join', code);
    };
    document.querySelectorAll('.mt-recent-row').forEach(function (b) {
      b.onclick = function () { showPrejoin('join', b.getAttribute('data-code')); };
    });
  }
  function saveName() { try { localStorage.setItem('lz.meetName', S.name); } catch (e) {} }

  /* ---------------- prejoin ---------------- */
  async function ensureMedia() {
    if (S.localStream) return S.localStream;
    try {
      S.localStream = await navigator.mediaDevices.getUserMedia({
        video: S.devices.cam ? { deviceId: { exact: S.devices.cam }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: Object.assign({ echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          S.devices.mic ? { deviceId: { exact: S.devices.mic } } : {})
      });
    } catch (e) {
      try { S.localStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      catch (e2) { S.localStream = null; }
    }
    if (S.localStream) {
      var v = S.localStream.getVideoTracks()[0]; if (v) v.enabled = S.camera;
      var a = S.localStream.getAudioTracks()[0]; if (a) a.enabled = !S.muted;
    }
    return S.localStream;
  }
  async function showPrejoin(mode, code, title) {
    S.view = 'prejoin'; S.pendingJoin = { mode: mode, code: code, title: title || '' };
    $('#mtTopMid').innerHTML = '';
    $('#mtMain').innerHTML =
      '<div class="mt-prejoin">' +
        '<div class="mt-preview"><video id="mtPreview" autoplay playsinline muted></video>' +
          '<div class="mt-preview-off" id="mtPreviewOff" hidden><span>' + esc(initials(S.name)) + '</span><small>Camera is off</small></div>' +
          '<div class="mt-preview-bar">' +
            '<button type="button" class="mt-round" id="mtPreMute" title="Mute">🎤</button>' +
            '<button type="button" class="mt-round" id="mtPreCam" title="Camera">📹</button>' +
          '</div></div>' +
        '<div class="mt-prejoin-side"><h2>' + (mode === 'create' ? 'Ready to start?' : 'Ready to join?') + '</h2>' +
          (code ? '<p class="mt-muted">Meeting code <code class="mt-code">' + esc(code.toUpperCase()) + '</code></p>' : '') +
          '<input id="mtPreName" class="mt-in" placeholder="Your name" maxlength="40" value="' + esc(S.name) + '">' +
          '<button type="button" class="mt-btn mt-btn-primary mt-btn-big" id="mtGo">' + (mode === 'create' ? 'Start now' : 'Join now') + '</button>' +
          '<button type="button" class="mt-btn mt-btn-ghost" id="mtBack">Back</button>' +
          '<p class="mt-muted mt-small">Camera/mic are asked by your browser. You can join muted with camera off.</p></div>' +
      '</div>';
    var stream = await ensureMedia();
    var pv = $('#mtPreview');
    if (pv && stream) { pv.srcObject = stream; }
    paintPrejoin();
    $('#mtPreMute').onclick = function () { S.muted = !S.muted; applyLocalTracks(); paintPrejoin(); };
    $('#mtPreCam').onclick = function () { S.camera = !S.camera; applyLocalTracks(); paintPrejoin(); };
    $('#mtBack').onclick = showHome;
    $('#mtGo').onclick = async function () {
      S.name = $('#mtPreName').value.trim() || 'Guest'; saveName();
      this.disabled = true; this.textContent = 'Connecting…';
      var res = mode === 'create'
        ? await api('/api/meetings/create', { name: S.name, title: title })
        : await api('/api/meetings/join', { name: S.name, code: code });
      if (!res.ok) { this.disabled = false; this.textContent = mode === 'create' ? 'Start now' : 'Join now'; return toast(res.error || 'Could not join'); }
      enterMeeting(res);
    };
  }
  function paintPrejoin() {
    var m = $('#mtPreMute'), c = $('#mtPreCam'), off = $('#mtPreviewOff'), pv = $('#mtPreview');
    if (m) { m.textContent = S.muted ? '🔇' : '🎤'; m.classList.toggle('off', S.muted); }
    if (c) { c.textContent = S.camera ? '📹' : '🚫'; c.classList.toggle('off', !S.camera); }
    if (off) off.hidden = S.camera && !!S.localStream;
    if (pv) pv.style.visibility = S.camera ? 'visible' : 'hidden';
  }
  function applyLocalTracks() {
    if (!S.localStream) return;
    var a = S.localStream.getAudioTracks()[0]; if (a) a.enabled = !S.muted;
    var v = S.localStream.getVideoTracks()[0]; if (v && !S.sharing) v.enabled = S.camera;
  }

  /* ---------------- room ---------------- */
  function enterMeeting(res) {
    S.pid = res.pid; S.host = !!res.host;
    S.image = res.image || null;
    applyMeeting(res.meeting);
    S.code = res.meeting.code; S.rawCode = res.meeting.rawCode; S.title = res.meeting.title;
    saveRecent(S.code, S.title);
    connectEvents();
    if (res.waiting) showWaiting(); else showRoom();
    sendState();
  }
  function applyMeeting(m) {
    if (!m) return;
    S.meeting = m; S.title = m.title; S.code = m.code; S.rawCode = m.rawCode;
    var prev = S.participants;
    S.participants = new Map(m.participants.map(function (p) { return [p.id, p]; }));
    var me = S.participants.get(S.pid);
    var wasHost = S.host;
    if (me) S.host = !!me.host;
    // Presented image: room payloads carry metadata only.
    if ('imageMeta' in m) {
      if (!m.imageMeta) S.image = null;
      else if (!S.image || S.image.id !== m.imageMeta.id) fetchPresentedImage();
      else { S.image.by = m.imageMeta.by; S.image.byName = m.imageMeta.byName; }
    }
    // initiate WebRTC to active participants who joined after me
    if (S.view === 'room' && me && !me.waiting) {
      S.participants.forEach(function (p) {
        if (p.id === S.pid || p.waiting || S.peers.has(p.id)) return;
        if (me.joinedAt <= p.joinedAt) createPeer(p.id, true);
      });
    }
    prev.forEach(function (p, id) { if (!S.participants.has(id)) closePeer(id); });
    if (S.view === 'room') {
      renderTiles(); if (S.panel === 'people') renderPanel(); paintTop();
      if (wasHost !== S.host) renderToolbar(); // Share image button is host-only
    }
    if (S.view === 'waiting' && me && !me.waiting) showRoom();
  }
  function showWaiting() {
    S.view = 'waiting';
    $('#mtMain').innerHTML = '<div class="mt-waiting"><div class="mt-wait-ic">🚪</div><h2>Waiting room</h2>' +
      '<p>The host will let you in soon.</p><p class="mt-muted">' + esc(S.title) + ' · <code class="mt-code">' + esc(S.code) + '</code></p>' +
      '<button type="button" class="mt-btn" id="mtWaitLeave">Leave</button></div>';
    $('#mtWaitLeave').onclick = function () { leave(false); };
  }
  function paintTop() {
    var n = [...S.participants.values()].filter(function (p) { return !p.waiting; }).length;
    $('#mtTopMid').innerHTML = S.view === 'room'
      ? '<b>' + esc(S.title) + '</b><button type="button" class="mt-codechip" id="mtCopyCode" title="Copy invite">🔑 ' + esc(S.code) + ' ⧉</button>' +
        '<span class="mt-muted">👥 ' + n + '</span><span class="mt-timer" id="mtTimer">00:00</span>' +
        (S.recording ? '<span class="mt-rec">● REC</span>' : '')
      : '';
    var cc = $('#mtCopyCode'); if (cc) cc.onclick = copyInvite;
  }
  function copyInvite() {
    var link = location.origin + '/?meet=' + encodeURIComponent(S.code);
    var text = 'Join my Lokizenith meeting: ' + link + '  (code: ' + S.code + ')';
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { toast('Invite copied'); });
    else toast(text);
  }
  function showRoom() {
    S.view = 'room'; S.startedAt = Date.now();
    $('#mtMain').innerHTML =
      '<div class="mt-room">' +
        '<div class="mt-stage"><div class="mt-grid" id="mtGrid"></div>' +
          '<div class="mt-caption" id="mtCaption" hidden></div></div>' +
        '<aside class="mt-panel" id="mtPanel" hidden></aside>' +
      '</div>' +
      '<nav class="mt-toolbar" id="mtToolbar"></nav>';
    paintTop(); renderTiles(); renderToolbar(); startSpeakingLoop();
    clearInterval(S.timer);
    S.timer = setInterval(function () {
      var t = $('#mtTimer'); if (t) t.textContent = fmtTime(Date.now() - S.startedAt);
    }, 1000);
    // connect to everyone already here (earlier joiners will offer to me;
    // safety: if no offer arrives, I initiate after a short delay)
    var me = S.participants.get(S.pid);
    S.participants.forEach(function (p) {
      if (p.id === S.pid || p.waiting || S.peers.has(p.id)) return;
      if (me && me.joinedAt <= p.joinedAt) createPeer(p.id, true);
      else setTimeout(function () { if (!S.peers.has(p.id) && S.participants.has(p.id)) createPeer(p.id, true); }, 7000);
    });
  }
  function renderToolbar() {
    var tb = $('#mtToolbar'); if (!tb) return;
    var btn = function (id, ic, label, cls, badge) {
      return '<button type="button" class="mt-tool ' + (cls || '') + '" id="' + id + '"><span>' + ic + '</span><small>' + label + '</small>' +
        (badge ? '<em class="mt-badge">' + badge + '</em>' : '') + '</button>';
    };
    tb.innerHTML =
      btn('mtMute', S.muted ? '🔇' : '🎤', S.muted ? 'Unmute' : 'Mute', S.muted ? 'off' : '') +
      btn('mtCam', S.camera ? '📹' : '🚫', S.camera ? 'Stop video' : 'Start video', S.camera ? '' : 'off') +
      btn('mtPeople', '👥', 'Participants', S.panel === 'people' ? 'on' : '') +
      btn('mtChat', '💬', 'Chat', S.panel === 'chat' ? 'on' : '', S.unreadChat || '') +
      btn('mtReact', '😀', 'Reactions') +
      btn('mtShare', '🖥️', S.sharing ? 'Stop share' : 'Share screen', S.sharing ? 'on' : '') +
      (S.host ? btn('mtImage', '🖼️', S.image ? 'Close image' : 'Share image', S.image ? 'on' : '') : '') +
      btn('mtHand', '✋', S.hand ? 'Lower hand' : 'Raise hand', S.hand ? 'on' : '') +
      btn('mtRecord', '⏺️', S.recording ? 'Stop rec' : 'Record', S.recording ? 'rec' : '') +
      btn('mtCC', 'CC', S.captions ? 'Captions on' : 'Captions', S.captions ? 'on' : '') +
      btn('mtPolls', '📊', 'Polls', S.panel === 'polls' ? 'on' : '') +
      btn('mtMore', '⋯', 'More') +
      '<button type="button" class="mt-tool mt-leave" id="mtLeave"><span>📞</span><small>Leave</small></button>' +
      '<div class="mt-pop" id="mtPop" hidden></div>';
    $('#mtMute').onclick = toggleMute;
    $('#mtCam').onclick = toggleCamera;
    $('#mtPeople').onclick = function () { togglePanel('people'); };
    $('#mtChat').onclick = function () { togglePanel('chat'); };
    $('#mtPolls').onclick = function () { togglePanel('polls'); };
    $('#mtShare').onclick = toggleShare;
    var imgBtn = $('#mtImage'); if (imgBtn) imgBtn.onclick = togglePresentedImage;
    $('#mtHand').onclick = toggleHand;
    $('#mtRecord').onclick = toggleRecord;
    $('#mtCC').onclick = toggleCaptions;
    $('#mtReact').onclick = showReactions;
    $('#mtMore').onclick = showMoreMenu;
    $('#mtLeave').onclick = function () { leave(false); };
  }
  function pop(html) {
    var p = $('#mtPop'); if (!p) return;
    if (!html) { p.hidden = true; p.innerHTML = ''; return; }
    p.innerHTML = html; p.hidden = false;
  }
  function showReactions() {
    var emojis = ['👍', '👏', '❤️', '😂', '🎉', '🤔', '👀', '🙌'];
    pop('<div class="mt-react-row">' + emojis.map(function (e) {
      return '<button type="button" class="mt-react-btn" data-e="' + e + '">' + e + '</button>';
    }).join('') + '</div>');
    document.querySelectorAll('.mt-react-btn').forEach(function (b) {
      b.onclick = function () {
        api('/api/meetings/reaction', { code: S.code, pid: S.pid, emoji: b.getAttribute('data-e') });
        flyReaction(b.getAttribute('data-e'), S.name); pop(null);
      };
    });
  }
  function flyReaction(emoji, name) {
    var box = $('#mtReactions'); if (!box) return;
    var el = document.createElement('div');
    el.className = 'mt-fly';
    el.innerHTML = '<span>' + esc(emoji) + '</span><small>' + esc(name || '') + '</small>';
    el.style.left = (8 + Math.random() * 80) + '%';
    box.appendChild(el);
    setTimeout(function () { el.remove(); }, 3400);
  }
  function showMoreMenu() {
    var m = S.meeting || {};
    pop('<div class="mt-menu">' +
      '<button type="button" data-a="invite">🔗 Copy invite link</button>' +
      '<button type="button" data-a="transcript">📝 Transcript & AI summary</button>' +
      '<button type="button" data-a="view">' + (S.spotlight ? '▦ Grid view' : '▣ Spotlight view') + '</button>' +
      '<button type="button" data-a="pip">🪟 Picture in picture</button>' +
      '<button type="button" data-a="fullscreen">⛶ Full screen</button>' +
      '<button type="button" data-a="settings">⚙️ Camera / mic settings</button>' +
      '<button type="button" data-a="filter">✨ My video filter: ' + esc(S.filter) + '</button>' +
      (S.host
        ? '<hr><button type="button" data-a="mute-all">🔇 Mute everyone</button>' +
          '<button type="button" data-a="waiting">' + (m.waitingRoom ? '🚪 Waiting room: ON' : '🚪 Waiting room: OFF') + '</button>' +
          '<button type="button" data-a="lock">' + (m.locked ? '🔓 Unlock meeting' : '🔒 Lock meeting') + '</button>' +
          '<button type="button" data-a="end" class="danger">⛔ End meeting for everyone</button>'
        : '') +
      '</div>');
    document.querySelectorAll('.mt-menu button').forEach(function (b) {
      b.onclick = async function () {
        var a = b.getAttribute('data-a'); pop(null);
        if (a === 'invite') copyInvite();
        else if (a === 'transcript') togglePanel('transcript', true);
        else if (a === 'view') { S.spotlight = !S.spotlight; renderTiles(); }
        else if (a === 'fullscreen') { var el = $('#lzMeetings'); if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen(); }
        else if (a === 'pip') {
          var v = $('.mt-tile.pinned video') || $('#mtGrid video');
          if (v && document.pictureInPictureEnabled) { try { await v.requestPictureInPicture(); } catch (e) { toast('PiP not available'); } }
        }
        else if (a === 'settings') showSettings();
        else if (a === 'filter') cycleFilter();
        else if (a === 'mute-all') hostAction('mute-all');
        else if (a === 'waiting') hostAction(m.waitingRoom ? 'waiting-off' : 'waiting-on');
        else if (a === 'lock') hostAction(m.locked ? 'unlock' : 'lock');
        else if (a === 'end') { if (confirm('End meeting for everyone?')) { await hostAction('end'); leave(true, true); } }
      };
    });
  }
  async function showSettings() {
    var devs = [];
    try { devs = await navigator.mediaDevices.enumerateDevices(); } catch (e) {}
    var opts = function (kind, cur) {
      return devs.filter(function (d) { return d.kind === kind; }).map(function (d, i) {
        return '<option value="' + esc(d.deviceId) + '"' + (d.deviceId === cur ? ' selected' : '') + '>' + esc(d.label || (kind + ' ' + (i + 1))) + '</option>';
      }).join('') || '<option value="">Default</option>';
    };
    pop('<div class="mt-settings"><h3>Settings</h3>' +
      '<label>Camera<select id="mtSetCam">' + opts('videoinput', S.devices.cam) + '</select></label>' +
      '<label>Microphone<select id="mtSetMic">' + opts('audioinput', S.devices.mic) + '</select></label>' +
      '<label>Captions language<select id="mtSetLang">' +
        '<option value="he-IL"' + (S.captionLang === 'he-IL' ? ' selected' : '') + '>עברית</option>' +
        '<option value="en-US"' + (S.captionLang === 'en-US' ? ' selected' : '') + '>English</option></select></label>' +
      '<button type="button" class="mt-btn mt-btn-primary" id="mtSetApply">Apply</button></div>');
    $('#mtSetApply').onclick = async function () {
      S.devices.cam = $('#mtSetCam').value; S.devices.mic = $('#mtSetMic').value;
      S.captionLang = $('#mtSetLang').value; pop(null);
      if (S.localStream) { S.localStream.getTracks().forEach(function (t) { t.stop(); }); S.localStream = null; }
      await ensureMedia(); attachLocal(); replaceTracksEverywhere(); toast('Devices updated');
    };
  }
  function hostAction(action, target) {
    return api('/api/meetings/host', { code: S.code, pid: S.pid, action: action, target: target })
      .then(function (r) { if (r.meeting) applyMeeting(r.meeting); if (!r.ok) toast(r.error || 'Failed'); return r; });
  }

  /* ---------------- tiles ---------------- */
  function tileFor(p) {
    var grid = $('#mtGrid'); if (!grid) return null;
    var el = grid.querySelector('[data-pid="' + p.id + '"]');
    if (!el) {
      el = document.createElement('div');
      el.className = 'mt-tile'; el.setAttribute('data-pid', p.id);
      el.innerHTML = '<video autoplay playsinline' + (p.id === S.pid ? ' muted' : '') + '></video>' +
        '<div class="mt-avatar"><span>' + esc(initials(p.name)) + '</span></div>' +
        '<div class="mt-tile-bar"><span class="mt-tile-name"></span><span class="mt-tile-icons"></span></div>' +
        '<button type="button" class="mt-pin" title="Pin">📌</button>';
      el.querySelector('.mt-pin').onclick = function () {
        S.pinned = S.pinned === p.id ? null : p.id; S.spotlight = !!S.pinned; renderTiles();
      };
      grid.appendChild(el);
      if (p.id === S.pid) attachLocal();
      else { var peer = S.peers.get(p.id); if (peer && peer.stream) attachRemote(p.id); }
    }
    return el;
  }
  function imageTile(grid) {
    var el = grid.querySelector('[data-image-tile]');
    if (!S.image) { if (el) el.remove(); return null; }
    if (!el) {
      el = document.createElement('div');
      el.className = 'mt-tile mt-image-tile'; el.setAttribute('data-image-tile', '1');
      el.innerHTML = '<img alt="">' +
        '<div class="mt-tile-bar"><span class="mt-tile-name"></span></div>' +
        '<button type="button" class="mt-img-full" title="Full screen">⛶</button>' +
        '<button type="button" class="mt-img-close" title="Close image">✕</button>';
      el.querySelector('.mt-img-close').onclick = function () { closePresentedImage(); };
      el.querySelector('.mt-img-full').onclick = function () {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (el.requestFullscreen) el.requestFullscreen();
      };
      el.querySelector('img').ondblclick = function () { el.classList.toggle('fill'); };
    }
    var img = el.querySelector('img');
    if (img.getAttribute('data-id') !== S.image.id) {
      img.src = S.image.dataUrl; img.setAttribute('data-id', S.image.id);
      img.alt = S.image.name || 'Shared image';
    }
    el.querySelector('.mt-tile-name').textContent =
      '🖼️ ' + (S.image.name || 'Image') + ' · Shared by ' + (S.image.byName || 'Host');
    el.querySelector('.mt-img-close').style.display = S.host ? '' : 'none';
    return el;
  }
  function renderTiles() {
    var grid = $('#mtGrid'); if (!grid) return;
    var active = [...S.participants.values()].filter(function (p) { return !p.waiting; });
    // order: pinned / sharing first, then host, then join order; me last-ish in grid
    active.sort(function (a, b) {
      var score = function (p) { return (p.id === S.pinned ? 0 : p.sharing ? 1 : p.host ? 2 : 3); };
      return score(a) - score(b) || a.joinedAt - b.joinedAt;
    });
    var seen = new Set();
    var imgEl = imageTile(grid);
    if (imgEl) grid.appendChild(imgEl); // presented image first = big tile on top
    active.forEach(function (p) {
      seen.add(p.id);
      var el = tileFor(p); if (!el) return;
      grid.appendChild(el); // reorder
      el.classList.toggle('speaking', !!p.speaking && !p.muted);
      el.classList.toggle('pinned', S.pinned === p.id);
      el.classList.toggle('sharing', !!p.sharing);
      el.classList.toggle('me', p.id === S.pid);
      var showVideo = p.camera || p.sharing;
      el.querySelector('video').style.visibility = showVideo ? 'visible' : 'hidden';
      el.querySelector('.mt-avatar').style.display = showVideo ? 'none' : 'flex';
      el.querySelector('.mt-avatar span').textContent = initials(p.name);
      el.querySelector('.mt-tile-name').textContent = p.name + (p.id === S.pid ? ' (You)' : '') + (p.host ? ' · Host' : '');
      el.querySelector('.mt-tile-icons').textContent =
        (p.muted ? '🔇 ' : '') + (p.hand ? '✋ ' : '') + (p.sharing ? '🖥️' : '');
    });
    [...grid.children].forEach(function (el) {
      if (el.hasAttribute('data-image-tile')) return;
      if (!seen.has(el.getAttribute('data-pid'))) el.remove();
    });
    var n = active.length;
    grid.className = 'mt-grid' + (S.image ? ' has-image' : (S.spotlight && n > 1 ? ' spotlight' : '')) +
      ' n' + Math.min(n, 9);
    grid.style.setProperty('--cols', n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4);
  }
  function attachLocal() {
    var grid = $('#mtGrid'); if (!grid) return;
    var el = grid.querySelector('[data-pid="' + S.pid + '"]'); if (!el) return;
    var v = el.querySelector('video');
    var stream = S.sharing && S.screenStream ? S.screenStream : (S.filterStream || S.localStream);
    if (stream && v.srcObject !== stream) v.srcObject = stream;
    v.muted = true;
  }
  function attachRemote(pid) {
    var grid = $('#mtGrid'); if (!grid) return;
    var el = grid.querySelector('[data-pid="' + pid + '"]'); if (!el) return;
    var peer = S.peers.get(pid); if (!peer || !peer.stream) return;
    var v = el.querySelector('video');
    if (v.srcObject !== peer.stream) v.srcObject = peer.stream;
    v.muted = false;
    if (S.devices.speaker && v.setSinkId) v.setSinkId(S.devices.speaker).catch(function () {});
  }

  /* ---------------- WebRTC mesh ---------------- */
  function createPeer(pid, initiate) {
    if (S.peers.has(pid)) return S.peers.get(pid);
    var pc = new RTCPeerConnection({ iceServers: S.iceServers });
    var peer = { pc: pc, stream: null, pendingIce: [], analyser: null, makingOffer: false };
    S.peers.set(pid, peer);
    var stream = S.sharing && S.screenStream ? S.screenStream : (S.filterStream || S.localStream);
    if (stream) stream.getTracks().forEach(function (t) { pc.addTrack(t, stream); });
    else if (S.localStream) S.localStream.getTracks().forEach(function (t) { pc.addTrack(t, S.localStream); });
    pc.onicecandidate = function (e) {
      if (e.candidate) signal(pid, { type: 'ice', candidate: e.candidate });
    };
    pc.ontrack = function (e) {
      peer.stream = e.streams[0] || new MediaStream([e.track]);
      attachRemote(pid); setupRemoteAnalyser(pid, peer.stream);
    };
    pc.onconnectionstatechange = function () {
      if (pc.connectionState === 'disconnected') { try { pc.restartIce(); } catch (e) {} }
      if (pc.connectionState === 'failed') {
        closePeer(pid);
        setTimeout(function () {
          if (S.view === 'room' && S.participants.has(pid) && !S.peers.has(pid)) createPeer(pid, true);
        }, 1800);
      }
      if (pc.connectionState === 'closed') closePeer(pid);
    };
    if (initiate) negotiate(pid);
    return peer;
  }
  async function negotiate(pid) {
    var peer = S.peers.get(pid); if (!peer || peer.makingOffer) return;
    try {
      peer.makingOffer = true;
      var offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      signal(pid, { type: 'offer', sdp: peer.pc.localDescription });
    } catch (e) {} finally { peer.makingOffer = false; }
  }
  function signal(to, data) { api('/api/meetings/signal', { code: S.code, pid: S.pid, to: to, data: data }); }
  async function onSignal(from, data) {
    if (!data) return;
    var peer = S.peers.get(from) || createPeer(from, false);
    var pc = peer.pc;
    try {
      if (data.type === 'offer') {
        var collision = peer.makingOffer || pc.signalingState !== 'stable';
        if (collision && S.pid > from) return; // impolite side keeps its offer
        if (collision) await pc.setLocalDescription({ type: 'rollback' }).catch(function () {});
        await pc.setRemoteDescription(data.sdp);
        for (var c of peer.pendingIce) await pc.addIceCandidate(c).catch(function () {});
        peer.pendingIce = [];
        var answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        signal(from, { type: 'answer', sdp: pc.localDescription });
      } else if (data.type === 'answer') {
        if (pc.signalingState !== 'stable') await pc.setRemoteDescription(data.sdp);
        for (var c2 of peer.pendingIce) await pc.addIceCandidate(c2).catch(function () {});
        peer.pendingIce = [];
      } else if (data.type === 'ice' && data.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(function () {});
        else peer.pendingIce.push(data.candidate);
      }
    } catch (e) { console.warn('[meetings] signal', data && data.type, e && e.message); }
  }
  function closePeer(pid) {
    var peer = S.peers.get(pid); if (!peer) return;
    try { peer.pc.close(); } catch (e) {}
    S.peers.delete(pid);
  }
  function replaceTracksEverywhere() {
    var stream = S.sharing && S.screenStream ? S.screenStream : (S.filterStream || S.localStream);
    if (!stream) return;
    var vt = stream.getVideoTracks()[0], at = (S.localStream || stream).getAudioTracks()[0];
    S.peers.forEach(function (peer) {
      peer.pc.getSenders().forEach(function (sender) {
        if (!sender.track) return;
        if (sender.track.kind === 'video' && vt) sender.replaceTrack(vt).catch(function () {});
        if (sender.track.kind === 'audio' && at) sender.replaceTrack(at).catch(function () {});
      });
    });
    attachLocal();
  }

  /* ---------------- speaking glow ---------------- */
  function analyserFor(stream) {
    try {
      if (!S.audioCtx) S.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var src = S.audioCtx.createMediaStreamSource(stream);
      var an = S.audioCtx.createAnalyser(); an.fftSize = 512;
      src.connect(an);
      return an;
    } catch (e) { return null; }
  }
  function level(an) {
    if (!an) return 0;
    var buf = new Uint8Array(an.frequencyBinCount);
    an.getByteTimeDomainData(buf);
    var sum = 0;
    for (var i = 0; i < buf.length; i++) { var d = (buf[i] - 128) / 128; sum += d * d; }
    return Math.sqrt(sum / buf.length);
  }
  function setupRemoteAnalyser(pid, stream) {
    var peer = S.peers.get(pid); if (!peer || peer.analyser) return;
    if (stream.getAudioTracks().length) peer.analyser = analyserFor(stream);
  }
  function startSpeakingLoop() {
    clearInterval(S.speakTimer);
    if (S.localStream && S.localStream.getAudioTracks().length && !S.localAnalyser) {
      S.localAnalyser = analyserFor(S.localStream);
    }
    S.speakTimer = setInterval(function () {
      if (S.view !== 'room') return;
      var speaking = !S.muted && level(S.localAnalyser) > 0.045;
      if (speaking !== S.speaking) {
        S.speaking = speaking;
        var me = S.participants.get(S.pid); if (me) me.speaking = speaking;
        renderTiles(); sendState();
      }
      S.peers.forEach(function (peer, pid) {
        var p = S.participants.get(pid); if (!p) return;
        var sp = !p.muted && level(peer.analyser) > 0.045;
        if (sp !== p.speaking) { p.speaking = sp; renderTiles(); }
      });
    }, 140);
  }

  /* ---------------- controls ---------------- */
  function sendState() {
    if (!S.pid) return;
    api('/api/meetings/state', {
      code: S.code, pid: S.pid, muted: S.muted, camera: S.camera,
      hand: S.hand, speaking: S.speaking, sharing: S.sharing
    });
    var me = S.participants.get(S.pid);
    if (me) { me.muted = S.muted; me.camera = S.camera; me.hand = S.hand; me.sharing = S.sharing; }
  }
  function toggleMute() { S.muted = !S.muted; applyLocalTracks(); sendState(); renderToolbar(); renderTiles(); }
  function toggleCamera() { S.camera = !S.camera; applyLocalTracks(); sendState(); renderToolbar(); renderTiles(); }
  function toggleHand() { S.hand = !S.hand; sendState(); renderToolbar(); renderTiles(); if (S.hand) toast('✋ Hand raised'); }
  async function toggleShare() {
    if (S.sharing) return stopShare();
    try {
      S.screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    } catch (e) { return toast('Screen share cancelled'); }
    S.sharing = true; S.pinned = S.pid; S.spotlight = true;
    S.screenStream.getVideoTracks()[0].onended = stopShare;
    replaceTracksEverywhere(); sendState(); renderToolbar(); renderTiles();
  }
  function stopShare() {
    if (S.screenStream) S.screenStream.getTracks().forEach(function (t) { t.stop(); });
    S.screenStream = null; S.sharing = false;
    if (S.pinned === S.pid) { S.pinned = null; S.spotlight = false; }
    applyLocalTracks(); replaceTracksEverywhere(); sendState(); renderToolbar(); renderTiles();
  }
  /* ---- host-presented image (big tile, like screen share) ---- */
  function togglePresentedImage() {
    if (!S.host) return toast('Host only');
    if (S.image) return closePresentedImage();
    var input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.style.display = 'none';
    document.body.appendChild(input);
    input.onchange = async function () {
      var file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      if (!/^image\//.test(file.type)) return toast('Choose an image file');
      toast('🖼️ Uploading image…');
      try {
        var dataUrl = await prepareImageDataUrl(file);
        var r = await api('/api/meetings/image', { code: S.code, pid: S.pid, dataUrl: dataUrl, name: file.name });
        if (!r.ok) return toast(r.error || 'Image upload failed');
        S.image = r.image; renderTiles(); renderToolbar();
        toast('🖼️ Image shared with everyone');
      } catch (e) { toast('Could not read that image'); }
    };
    input.click();
  }
  function prepareImageDataUrl(file) {
    // Keep small GIFs as-is (animation); downscale everything else to
    // max 1920px JPEG so it reaches everyone fast.
    if (file.type === 'image/gif' && file.size <= 5 * 1024 * 1024) {
      return new Promise(function (resolve, reject) {
        var rd = new FileReader();
        rd.onload = function () { resolve(rd.result); };
        rd.onerror = reject;
        rd.readAsDataURL(file);
      });
    }
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var scale = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight));
          var canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/jpeg', 0.88));
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('bad image')); };
      img.src = url;
    });
  }
  async function closePresentedImage() {
    if (!S.host) return toast('Host only');
    var r = await api('/api/meetings/image', { code: S.code, pid: S.pid, clear: true });
    if (!r.ok) return toast(r.error || 'Could not close image');
    S.image = null; renderTiles(); renderToolbar();
  }
  function fetchPresentedImage() {
    fetch('/api/meetings/image?code=' + encodeURIComponent(S.code) + '&pid=' + encodeURIComponent(S.pid))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok) { S.image = j.image; if (S.view === 'room') { renderTiles(); renderToolbar(); } }
      }).catch(function () {});
  }
  function toggleRecord() {
    if (S.recording) { try { S.recorder.stop(); } catch (e) {} return; }
    var stream = S.sharing && S.screenStream ? S.screenStream : S.localStream;
    if (!stream || typeof MediaRecorder === 'undefined') return toast('Recording needs camera or screen share');
    try {
      S.recChunks = [];
      S.recorder = new MediaRecorder(stream);
      S.recorder.ondataavailable = function (e) { if (e.data.size) S.recChunks.push(e.data); };
      S.recorder.onstop = function () {
        S.recording = false; paintTop(); renderToolbar();
        var blob = new Blob(S.recChunks, { type: 'video/webm' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'lokizenith-meeting-' + S.code + '.webm';
        a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
        toast('Recording downloaded');
      };
      S.recorder.start(1000); S.recording = true; paintTop(); renderToolbar();
      toast('⏺️ Recording locally (your camera/screen)');
    } catch (e) { toast('Recording not supported here'); }
  }
  function toggleCaptions() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return toast('Captions need Chrome speech recognition');
    if (S.captions) {
      S.captions = false;
      try { S.recognition.stop(); } catch (e) {}
      var cap = $('#mtCaption'); if (cap) cap.hidden = true;
      renderToolbar(); return;
    }
    S.captions = true;
    var rec = new SR();
    rec.lang = S.captionLang; rec.continuous = true; rec.interimResults = true;
    rec.onresult = function (e) {
      var interim = '', final = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) final += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      var cap = $('#mtCaption');
      if (cap) { cap.hidden = false; cap.textContent = S.name + ': ' + (final || interim); }
      if (final.trim()) api('/api/meetings/transcript', { code: S.code, pid: S.pid, text: final.trim() });
    };
    rec.onend = function () { if (S.captions) { try { rec.start(); } catch (e) {} } };
    rec.onerror = function () {};
    S.recognition = rec;
    try { rec.start(); } catch (e) {}
    renderToolbar(); toast('CC Captions on (' + S.captionLang + ')');
  }
  function cycleFilter() {
    var order = ['none', 'warm', 'mono', 'vivid'];
    S.filter = order[(order.indexOf(S.filter) + 1) % order.length];
    stopFilter();
    if (S.filter !== 'none' && S.localStream) startFilter();
    replaceTracksEverywhere(); toast('✨ Filter: ' + S.filter);
  }
  function startFilter() {
    var video = document.createElement('video');
    video.srcObject = S.localStream; video.muted = true; video.play().catch(function () {});
    var canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 540;
    var ctx = canvas.getContext('2d');
    var filters = { warm: 'sepia(.45) saturate(1.3)', mono: 'grayscale(1) contrast(1.1)', vivid: 'saturate(1.8) contrast(1.15)' };
    S.filterTimer = setInterval(function () {
      ctx.filter = filters[S.filter] || 'none';
      if (video.readyState >= 2) ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }, 42);
    S.filterStream = canvas.captureStream(24);
    var at = S.localStream.getAudioTracks()[0];
    if (at) S.filterStream.addTrack(at);
  }
  function stopFilter() {
    clearInterval(S.filterTimer); S.filterTimer = null;
    if (S.filterStream) S.filterStream.getVideoTracks().forEach(function (t) { t.stop(); });
    S.filterStream = null;
  }

  /* ---------------- side panel ---------------- */
  function togglePanel(name, force) {
    S.panel = (S.panel === name && !force) ? null : name;
    if (name === 'chat') S.unreadChat = 0;
    renderPanel(); renderToolbar();
  }
  function renderPanel() {
    var panel = $('#mtPanel'); if (!panel) return;
    if (!S.panel) { panel.hidden = true; panel.innerHTML = ''; return; }
    panel.hidden = false;
    var m = S.meeting || { participants: [], chat: [], transcript: [], polls: [] };
    var head = function (title) {
      return '<div class="mt-panel-head"><b>' + title + '</b><button type="button" class="mt-x mt-x-sm" id="mtPanelX">✕</button></div>';
    };
    if (S.panel === 'people') {
      var waiting = m.participants.filter(function (p) { return p.waiting; });
      panel.innerHTML = head('Participants (' + m.participants.filter(function (p) { return !p.waiting; }).length + ')') +
        (S.host && waiting.length ? '<button type="button" class="mt-btn mt-btn-primary" id="mtAdmitAll">Admit all (' + waiting.length + ')</button>' : '') +
        '<div class="mt-people">' + m.participants.map(function (p) {
          return '<div class="mt-person' + (p.speaking && !p.muted ? ' speaking' : '') + '">' +
            '<span class="mt-person-av">' + esc(initials(p.name)) + '</span>' +
            '<span class="mt-person-name">' + esc(p.name) + (p.id === S.pid ? ' (You)' : '') +
              '<small>' + (p.host ? 'Host' : p.waiting ? 'Waiting…' : 'Participant') + '</small></span>' +
            '<span class="mt-person-icons">' + (p.hand ? '✋' : '') + (p.muted ? '🔇' : '🎤') + (p.camera ? '📹' : '🚫') + '</span>' +
            (S.host && p.id !== S.pid
              ? (p.waiting ? '<button type="button" class="mt-mini" data-admit="' + p.id + '">Admit</button>' : '') +
                '<button type="button" class="mt-mini" data-mute="' + p.id + '">Mute</button>' +
                '<button type="button" class="mt-mini danger" data-remove="' + p.id + '">Remove</button>'
              : '') +
          '</div>';
        }).join('') + '</div>' +
        '<button type="button" class="mt-btn" id="mtInvite2">🔗 Copy invite</button>';
      var aa = $('#mtAdmitAll'); if (aa) aa.onclick = function () { hostAction('admit-all'); };
      $('#mtInvite2').onclick = copyInvite;
      panel.querySelectorAll('[data-admit]').forEach(function (b) { b.onclick = function () { hostAction('admit', b.getAttribute('data-admit')); }; });
      panel.querySelectorAll('[data-mute]').forEach(function (b) { b.onclick = function () { hostAction('mute', b.getAttribute('data-mute')); }; });
      panel.querySelectorAll('[data-remove]').forEach(function (b) { b.onclick = function () { hostAction('remove', b.getAttribute('data-remove')); }; });
    } else if (S.panel === 'chat') {
      panel.innerHTML = head('Chat') +
        '<div class="mt-chat" id="mtChatList">' + m.chat.map(chatHtml).join('') + '</div>' +
        '<form class="mt-chat-form" id="mtChatForm"><input id="mtChatIn" placeholder="Message everyone…" maxlength="2000" autocomplete="off">' +
        '<button type="submit" class="mt-btn mt-btn-primary">Send</button></form>';
      var list = $('#mtChatList'); list.scrollTop = list.scrollHeight;
      $('#mtChatForm').onsubmit = function (e) {
        e.preventDefault();
        var text = $('#mtChatIn').value.trim(); if (!text) return;
        $('#mtChatIn').value = '';
        api('/api/meetings/chat', { code: S.code, pid: S.pid, text: text });
      };
    } else if (S.panel === 'transcript') {
      panel.innerHTML = head('Transcript') +
        '<div class="mt-transcript" id="mtTranscriptList">' +
          (m.transcript.length ? m.transcript.map(function (l) {
            return '<p><b>' + esc(l.name) + ':</b> ' + esc(l.text) + '</p>';
          }).join('') : '<p class="mt-muted">No transcript yet. Turn on CC captions and speak.</p>') +
        '</div><div class="mt-summary" id="mtSummary"></div>' +
        '<div class="mt-panel-btns"><button type="button" class="mt-btn mt-btn-primary" id="mtAiSummary">✨ AI summary</button>' +
        '<button type="button" class="mt-btn" id="mtDlTranscript">⬇ Transcript</button></div>';
      $('#mtAiSummary').onclick = async function () {
        this.disabled = true; this.textContent = 'Summarizing…';
        var r = await api('/api/meetings/summary', { code: S.code, pid: S.pid });
        $('#mtSummary').innerHTML = '<h4>AI summary</h4><pre>' + esc(r.summary || 'No summary') + '</pre>';
        this.disabled = false; this.textContent = '✨ AI summary';
      };
      $('#mtDlTranscript').onclick = function () {
        var text = m.transcript.map(function (l) { return l.name + ': ' + l.text; }).join('\n');
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
        a.download = 'meeting-transcript-' + S.code + '.txt'; a.click();
      };
    } else if (S.panel === 'polls') {
      panel.innerHTML = head('Polls') +
        '<div class="mt-polls">' + (m.polls.length ? m.polls.slice().reverse().map(pollHtml).join('')
          : '<p class="mt-muted">No polls yet.</p>') + '</div>' +
        '<form class="mt-poll-form" id="mtPollForm"><input id="mtPollQ" class="mt-in" placeholder="Poll question" maxlength="200">' +
        '<input id="mtPollA" class="mt-in" placeholder="Option 1" maxlength="80">' +
        '<input id="mtPollB" class="mt-in" placeholder="Option 2" maxlength="80">' +
        '<input id="mtPollC" class="mt-in" placeholder="Option 3 (optional)" maxlength="80">' +
        '<button type="submit" class="mt-btn mt-btn-primary">Launch poll</button></form>';
      panel.querySelectorAll('[data-vote]').forEach(function (b) {
        b.onclick = function () {
          api('/api/meetings/poll/vote', { code: S.code, pid: S.pid, pollId: b.getAttribute('data-poll'), option: Number(b.getAttribute('data-vote')) });
        };
      });
      $('#mtPollForm').onsubmit = function (e) {
        e.preventDefault();
        api('/api/meetings/poll', {
          code: S.code, pid: S.pid, question: $('#mtPollQ').value,
          options: [$('#mtPollA').value, $('#mtPollB').value, $('#mtPollC').value].filter(Boolean)
        }).then(function (r) { if (!r.ok) toast(r.error || 'Poll failed'); });
      };
    }
    var x = $('#mtPanelX'); if (x) x.onclick = function () { togglePanel(S.panel); };
  }
  function chatHtml(msg) {
    return '<div class="mt-msg' + (msg.from === S.pid ? ' mine' : '') + '"><b>' + esc(msg.name) + '</b>' +
      '<span>' + esc(msg.text) + '</span><small>' + new Date(msg.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</small></div>';
  }
  function pollHtml(poll) {
    var total = poll.options.reduce(function (s, o) { return s + o.votes.length; }, 0);
    return '<div class="mt-poll"><b>' + esc(poll.question) + '</b><small>by ' + esc(poll.by) + ' · ' + total + ' votes</small>' +
      poll.options.map(function (o, i) {
        var pct = total ? Math.round(o.votes.length / total * 100) : 0;
        var mine = o.votes.includes(S.pid);
        return '<button type="button" class="mt-poll-opt' + (mine ? ' mine' : '') + '" data-poll="' + poll.id + '" data-vote="' + i + '">' +
          '<span>' + esc(o.text) + (mine ? ' ✓' : '') + '</span><em>' + pct + '%</em>' +
          '<i style="width:' + pct + '%"></i></button>';
      }).join('') + '</div>';
  }

  /* ---------------- events / leave ---------------- */
  function connectEvents() {
    if (S.es) S.es.close();
    var es = new EventSource('/api/meetings/events?code=' + encodeURIComponent(S.code) + '&pid=' + encodeURIComponent(S.pid));
    S.es = es;
    var on = function (name, fn) { es.addEventListener(name, function (e) { try { fn(JSON.parse(e.data)); } catch (err) {} }); };
    on('hello', function (d) { if ('image' in d) S.image = d.image; applyMeeting(d.meeting); });
    on('image', function (d) {
      var had = !!S.image;
      S.image = d.image || null;
      if (S.view === 'room') { renderTiles(); renderToolbar(); }
      if (S.image && S.image.by !== S.pid) toast('🖼️ ' + (d.byName || 'Host') + ' shared an image');
      else if (!S.image && had && !S.host) toast('🖼️ Image closed');
    });
    on('meeting', function (d) { applyMeeting(d.meeting); });
    on('participant-joined', function (d) {
      applyMeeting(d.meeting); toast(d.participant.name + ' joined');
    });
    on('waiting', function (d) { applyMeeting(d.meeting); if (S.host) toast(d.participant.name + ' is waiting to join'); });
    on('participant-left', function (d) { closePeer(d.pid); applyMeeting(d.meeting); });
    on('participant-state', function (d) {
      var p = d.participant;
      if (p.id === S.pid) {
        // host may have muted me
        if (p.muted && !S.muted) { S.muted = true; applyLocalTracks(); renderToolbar(); toast('The host muted you'); }
        return;
      }
      S.participants.set(p.id, p); renderTiles(); if (S.panel === 'people') renderPanel();
    });
    on('signal', function (d) { onSignal(d.from, d.data); });
    on('chat', function (d) {
      if (S.meeting) S.meeting.chat.push(d.message);
      if (S.panel !== 'chat' && d.message.from !== S.pid) { S.unreadChat++; renderToolbar(); toast('💬 ' + d.message.name + ': ' + d.message.text.slice(0, 60)); }
      if (S.panel === 'chat') renderPanel();
    });
    on('reaction', function (d) { if (d.from !== S.pid) flyReaction(d.emoji, d.name); });
    on('transcript', function (d) {
      if (S.meeting) S.meeting.transcript.push(d.line);
      var cap = $('#mtCaption');
      if (cap && d.from !== S.pid) { cap.hidden = false; cap.textContent = d.line.name + ': ' + d.line.text; }
      if (S.panel === 'transcript') renderPanel();
    });
    on('poll', function (d) {
      if (S.meeting) {
        var i = S.meeting.polls.findIndex(function (p) { return p.id === d.poll.id; });
        if (i >= 0) S.meeting.polls[i] = d.poll; else { S.meeting.polls.push(d.poll); toast('📊 New poll: ' + d.poll.question); }
      }
      if (S.panel === 'polls') renderPanel();
    });
    on('removed', function () { toast('You were removed from the meeting'); leave(true, true); });
    on('ended', function () { toast('The host ended the meeting'); leave(true, true); });
  }
  function leave(silent, skipApi) {
    if (!skipApi && S.pid) api('/api/meetings/leave', { code: S.code, pid: S.pid });
    if (S.es) { S.es.close(); S.es = null; }
    [...S.peers.keys()].forEach(closePeer);
    clearInterval(S.timer); clearInterval(S.speakTimer);
    if (S.captions) { S.captions = false; try { S.recognition.stop(); } catch (e) {} }
    if (S.recording) { try { S.recorder.stop(); } catch (e) {} }
    stopShareSilent(); stopFilter();
    if (S.localStream) { S.localStream.getTracks().forEach(function (t) { t.stop(); }); S.localStream = null; }
    S.localAnalyser = null; S.pid = ''; S.meeting = null; S.participants = new Map();
    S.panel = null; S.pinned = null; S.spotlight = false; S.hand = false; S.speaking = false; S.image = null;
    if (!silent) toast('You left the meeting');
    showHome();
  }
  function stopShareSilent() {
    if (S.screenStream) S.screenStream.getTracks().forEach(function (t) { t.stop(); });
    S.screenStream = null; S.sharing = false;
  }

  window.LZMeetings = { open: open, close: close, _state: S };
  // invite link: ?meet=ABC-DEF-GHI
  try {
    var q = new URLSearchParams(location.search).get('meet');
    if (q) setTimeout(function () { open(q); }, 600);
  } catch (e) {}
})();
