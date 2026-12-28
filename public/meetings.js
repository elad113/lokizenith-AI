/* Lokizenith Meetings — Zoom-style standalone meetings screen (More -> Meetings).
   Create / join by code, WebRTC mesh video tiles, green speaking glow,
   mute/camera, participants, reactions, chat, screen share, recording,
   live captions/transcript + AI summary, polls, waiting room, host controls,
   host-presented image as a big tile for everyone. */
(function () {
  'use strict';
  if (window.LZMeetings && !window.LZMeetings.__lzStub) return;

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
    image: null, quality:'hd', mediaError:'', viewMode:'gallery', board:[], notes:'', statsTimer:null, cohost:false, lastSpotlight:undefined,
    layoutObserver:null, layoutKey:'', layoutQueued:false,
    keepWorker:null, keepTick:0, wakeLock:null, hiddenAt:0, bgToastShown:false,
    filterSuspended:false, recognitionActive:false, autoPip:true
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

  /* ---- background keep-alive ----
     Camera/mic must keep sending when another window covers the site or the
     tab goes to the background. The tracks themselves are never stopped or
     disabled on blur/hidden; what browsers DO throttle/pause is timers,
     canvas filters, AudioContext, SpeechRecognition and <video> playback.
     So: remote audio plays through dedicated <audio> elements (a paused or
     occluded tile video can never silence anyone), a Web Worker heartbeat
     (not throttled like page timers) drives speaking detection + revival,
     the canvas filter is bypassed to the raw camera while hidden, and a
     wake lock + MediaSession + optional auto PiP keep the meeting alive.
     Closing the tab still ends the meeting — no web page can prevent that. */
  function currentVideoStream() {
    if (S.sharing && S.screenStream) return S.screenStream;
    if (S.filterStream && !S.filterSuspended) return S.filterStream;
    return S.localStream;
  }
  function playAllMedia() {
    document.querySelectorAll('#lzMeetings video, #lzMeetings audio').forEach(function (v) {
      if (v.srcObject && v.paused) v.play().catch(function () {});
    });
    if (S.audioCtx && S.audioCtx.state === 'suspended') S.audioCtx.resume().catch(function () {});
  }
  function ensureRemoteAudio(pid, stream) {
    var box = $('#mtAudio'); if (!box || !stream) return null;
    var a = box.querySelector('[data-audio-pid="' + pid + '"]');
    if (!a) {
      a = document.createElement('audio');
      a.autoplay = true; a.playsInline = true;
      a.setAttribute('data-audio-pid', pid);
      box.appendChild(a);
    }
    if (a.srcObject !== stream) a.srcObject = stream;
    a.muted = false; a.volume = 1;
    if (S.devices.speaker && a.setSinkId) a.setSinkId(S.devices.speaker).catch(function () {});
    if (a.paused) a.play().catch(function () {});
    return a;
  }
  function dropRemoteAudio(pid) {
    var a = document.querySelector('[data-audio-pid="' + pid + '"]');
    if (a) { try { a.pause(); } catch (e) {} a.srcObject = null; a.remove(); }
  }
  function keepAliveTick() {
    if (S.view !== 'room' && S.view !== 'prejoin') return;
    applyLocalTracks(); // re-assert enabled state; never disabled by hiding
    playAllMedia();
    if (S.captions && !S.recognitionActive && S.recognition) {
      try { S.recognition.start(); } catch (e) {}
    }
    if (S.view === 'room' && S.es && S.es.readyState === 2) connectEvents();
    // sender encodings must stay active even if the browser idled them
    S.peers.forEach(function (peer) {
      peer.pc.getSenders().forEach(function (sender) {
        if (!sender.track) return;
        try {
          var params = sender.getParameters();
          if (params.encodings && params.encodings[0] && params.encodings[0].active === false) {
            params.encodings[0].active = true;
            sender.setParameters(params).catch(function () {});
          }
        } catch (e) {}
      });
    });
  }
  function startKeepWorker() {
    if (S.keepWorker) return;
    try {
      var src = 'setInterval(function(){postMessage(1)},250)';
      S.keepWorker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      S.keepWorker.onmessage = function () {
        if (S.view !== 'room') return;
        checkSpeaking();
        if (++S.keepTick % 4 === 0) keepAliveTick(); // ~1s revival pass
      };
    } catch (e) { S.keepWorker = null; } // CSP etc.: page timers still run
  }
  function stopKeepWorker() {
    if (S.keepWorker) { try { S.keepWorker.terminate(); } catch (e) {} S.keepWorker = null; }
  }
  function requestWakeLock() {
    try {
      if (navigator.wakeLock && document.visibilityState === 'visible' && !S.wakeLock) {
        navigator.wakeLock.request('screen').then(function (lock) {
          S.wakeLock = lock;
          lock.addEventListener('release', function () { S.wakeLock = null; });
        }).catch(function () {});
      }
    } catch (e) {}
  }
  function releaseWakeLock() {
    if (S.wakeLock) { try { S.wakeLock.release(); } catch (e) {} S.wakeLock = null; }
  }
  function pipVideo() {
    return $('.mt-tile.pinned video') || $('.mt-tile.sharing video') ||
      document.querySelector('.mt-tile:not(.me) video') || $('#mtGrid video');
  }
  function enterPip() {
    var v = pipVideo();
    if (v && document.pictureInPictureEnabled && !document.pictureInPictureElement) {
      return v.requestPictureInPicture().catch(function () {});
    }
    return Promise.resolve();
  }
  function setupMediaSession() {
    try {
      if (!navigator.mediaSession) return;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: S.title || 'Lokizenith Meeting', artist: 'Lokizenith Meetings'
      });
      navigator.mediaSession.playbackState = 'playing';
      // Chrome auto-PiP for video conferencing: browser calls this when the
      // user switches away, if they allowed it in site settings.
      navigator.mediaSession.setActionHandler('enterpictureinpicture', function () {
        if (S.autoPip && S.view === 'room') enterPip();
      });
    } catch (e) {}
  }
  function onHidden() {
    if (S.view !== 'room') return;
    S.hiddenAt = Date.now();
    // Canvas filter frames freeze under timer throttling: send raw camera.
    if (S.filterStream && !S.filterSuspended) {
      S.filterSuspended = true; replaceTracksEverywhere(); attachLocal();
    }
    keepAliveTick();
    if (S.autoPip) enterPip(); // may reject without auto-PiP permission: fine
  }
  function onVisible() {
    if (S.view !== 'room' && S.view !== 'prejoin') return;
    var awayMs = S.hiddenAt ? Date.now() - S.hiddenAt : 0;
    S.hiddenAt = 0;
    if (S.filterSuspended) {
      S.filterSuspended = false;
      if (S.filter !== 'none' && S.localStream && !S.sharing) { stopFilter(); startFilter(); }
      replaceTracksEverywhere();
    }
    keepAliveTick();
    requestWakeLock();
    layoutGrid(true);
    if (awayMs > 15000 && !S.bgToastShown && S.view === 'room') {
      S.bgToastShown = true;
      toast('Camera & mic kept running while you were away');
    }
  }


  /* Hand-drawn SVG icons (no emoji anywhere in Meetings). */
  var ICON_PATHS = {
    video:'<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10.5 21 7v10l-5-3.5"/>',
    'video-off':'<path d="M4 4l16 16"/><path d="M10 6h6a2 2 0 0 1 2 2v2.5L21 7v10l-3-2.1M9 18H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h1"/>',
    mic:'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    'mic-off':'<path d="M4 4l16 16"/><path d="M9 5a3 3 0 0 1 6 0v5M9 10v1a3 3 0 0 0 5.2 2M5 11a7 7 0 0 0 11.5 5.3M19 11a7 7 0 0 1-1.5 4M12 18v3"/>',
    users:'<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5.2a3.5 3.5 0 0 1 0 6M18.5 14.7c1.7.8 2.8 2.5 2.8 5.3"/>',
    chat:'<path d="M21 12a8 8 0 0 1-8 8H4l2.3-2.9A8 8 0 1 1 21 12Z"/><path d="M8.5 11h7M8.5 14.5h4.5"/>',
    smile:'<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><circle cx="9" cy="9.5" r=".6" fill="currentColor"/><circle cx="15" cy="9.5" r=".6" fill="currentColor"/>',
    screen:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 8v6M9.5 11.5 12 9l2.5 2.5M9 21h6"/>',
    image:'<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.6"/><path d="m5 17 4.5-4.5 3 3L16 12l3 3"/>',
    hand:'<path d="M8 12V6a1.6 1.6 0 0 1 3.2 0V5a1.6 1.6 0 0 1 3.2 0v1a1.6 1.6 0 0 1 3.2 0v6.5c0 4.4-3 7.5-7 7.5-3 0-4.7-1.2-6.4-4L3 13.6c-.5-1 .8-2 1.7-1.3L6 13V7.5A1.6 1.6 0 0 1 9.2 7"/>',
    record:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/>',
    captions:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 12h4M7 15.5h7M14.5 12H17"/>',
    poll:'<path d="M4 20V10M10 20V4M16 20v-8M21 20H3"/>',
    palette:'<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 2-2s-.6-1.4-.6-2.3c0-1 .8-1.7 2-1.7H18a3.5 3.5 0 0 0 3.5-3.5C21.3 6.9 17.1 3 12 3Z"/><circle cx="7.5" cy="10" r="1" fill="currentColor"/><circle cx="11" cy="7" r="1" fill="currentColor"/><circle cx="15.5" cy="9" r="1" fill="currentColor"/>',
    notes:'<path d="M6 3h9l4 4v14H6Z"/><path d="M15 3v4h4M9 12h6M9 16h6"/>',
    grid:'<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    more:'<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
    leave:'<path d="M5 4h4l1.5 5L8 11a12 12 0 0 0 5 5l2-2.5 5 1.5v4a2 2 0 0 1-2.2 2A17 17 0 0 1 3 6.2 2 2 0 0 1 5 4Z"/><path d="m16 3 5 5M21 3l-5 5"/>',
    crown:'<path d="m3 8 4.5 3L12 5l4.5 6L21 8l-1.6 9H4.6Z"/><path d="M5 20h14"/>',
    star:'<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9Z"/>',
    lock:'<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.3" fill="currentColor" stroke="none"/>',
    door:'<path d="M5 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M3 21h18"/><circle cx="14" cy="12" r="1" fill="currentColor" stroke="none"/>',
    key:'<circle cx="8" cy="15" r="4.5"/><path d="m11.2 11.8 8.3-8.3M17 6l3 3M14.5 8.5l2.5 2.5"/>',
    link:'<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    file:'<path d="M6 3h8l4 4v14H6Z"/><path d="M14 3v4h4M9 12h6M9 16h4"/>',
    pip:'<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="5.5" rx="1"/>',
    fullscreen:'<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    settings:'<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/>',
    sparkles:'<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/><path d="M19 15.5l.8 2.2 2.2.8-2.2.8L19 21.5l-.8-2.2-2.2-.8 2.2-.8Z"/>',
    end:'<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8Z"/><path d="m9.5 9.5 5 5M14.5 9.5l-5 5"/>',
    x:'<path d="m6 6 12 12M18 6 6 18"/>',
    download:'<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
    speaker:'<path d="M4 10v4h4l5 4V6l-5 4Z"/><path d="M16 9.5a4 4 0 0 1 0 5M18.5 7a7.5 7.5 0 0 1 0 10"/>',
    keyboard:'<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M17.5 10h.01M7 14h10"/>',
    pin:'<path d="M9 4h6l-1 7 3 3H7l3-3Z"/><path d="M12 14v7"/>',
    alert:'<path d="M12 3 2.5 20h19Z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.2" r=".7" fill="currentColor" stroke="none"/>',
    megaphone:'<path d="m3 11 14-6v14L3 13Z"/><path d="M7 13.5V18a2 2 0 0 0 4 0v-3.2M20 9a4.5 4.5 0 0 1 0 6"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    edit:'<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17Z"/><path d="m13.5 6.5 3 3"/>',
    shield:'<path d="M12 3 5 5.5V11c0 4.6 3 8.1 7 9.5 4-1.4 7-4.9 7-9.5V5.5Z"/><path d="m9 11.5 2.2 2.2L15.5 9.5"/>',
    zap:'<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5Z"/>',
    clear:'<path d="m13 4 7 7-8.5 8.5H5L3 17.5Z"/><path d="M9 20h12"/>',
    check:'<path d="m4.5 12.5 5 5L19.5 7"/>',
    spotlight:'<path d="M9 3h6l1 5H8Z"/><path d="M8 8 4.5 20M16 8l3.5 12M12 11v9"/><path d="M6.5 20h11"/>',
    like:'<path d="M7 21H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h3Zm0 0 4.2-10.2c1.8 0 2.8 1 2.8 2.7L13.4 17H19a2 2 0 0 1 2 2.4l-.8 4A2 2 0 0 1 18.2 21Z"/>',
    clap:'<path d="M7 11.5 4.8 7a1.8 1.8 0 0 1 3-1.8L10 9V4.5a1.8 1.8 0 0 1 3.6 0V9l.7-3.4a1.8 1.8 0 0 1 3.5.7L16 12c.8 4.6-1.8 8.5-6 8.5-3 0-4.8-1.5-6-4.2L3 13.5c-.4-1.2 1-2.2 2-1.5Z"/>',
    heart:'<path d="M12 20.5C6 16.5 3 13.3 3 9.6A4.6 4.6 0 0 1 12 6a4.6 4.6 0 0 1 9 3.6c0 3.7-3 6.9-9 10.9Z"/>',
    laugh:'<circle cx="12" cy="12" r="9"/><path d="M7.5 14a5.5 5.5 0 0 0 9 0Z"/><path d="M8 9.5l2 1.5M16 9.5l-2 1.5"/>',
    party:'<path d="m5 19 3.5-9.5L18 6l-3.5 9.5Z"/><path d="M15 3.5v2M19.5 5l-1.4 1.4M20.5 9.5h-2M8 21c1-1.5 3-1.5 4 0"/>',
    think:'<circle cx="12" cy="12" r="9"/><path d="M8.5 16.5h5"/><circle cx="9" cy="10" r=".7" fill="currentColor" stroke="none"/><path d="M14 8.5l2.5 2"/>',
    eyes:'<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
    hands:'<path d="M7 21v-8.5L4.5 9A1.8 1.8 0 0 1 7.6 7.4L9 10V4.5a1.8 1.8 0 0 1 3.6 0V10l1.4-2.6A1.8 1.8 0 0 1 17.1 9L15 12.5V21"/>',
    dot:'<circle cx="12" cy="12" r="6" fill="currentColor" stroke="none"/>'
  };
  function icon(name, cls) {
    return '<svg class="mt-ic ' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON_PATHS[name] || ICON_PATHS.dot) + '</svg>';
  }

  function isMod(){ return S.host || S.cohost; }
  /* ---------------- shell ---------------- */
  function build() {
    if ($('#lzMeetings')) return;
    var el = document.createElement('section');
    el.id = 'lzMeetings'; el.className = 'mt'; el.hidden = true;
    el.setAttribute('aria-label', 'Meetings');
    el.innerHTML =
      '<div class="mt-bg" aria-hidden="true"></div>' +
      '<header class="mt-top">' +
        '<div class="mt-brand"><span class="mt-logo">' + icon('video') + '</span><div><b>Meetings</b><small>Lokizenith video meetings</small></div></div>' +
        '<div class="mt-top-mid" id="mtTopMid"></div>' +
        '<button type="button" class="mt-x" id="mtClose" aria-label="Close">' + icon('x') + '</button>' +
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
    // Window covered / tab in background: keep camera+mic sending.
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') onHidden(); else onVisible();
    });
    window.addEventListener('blur', function () { if (S.view === 'room') keepAliveTick(); });
    window.addEventListener('focus', function () { onVisible(); });
    window.addEventListener('pageshow', function () { onVisible(); });
    window.addEventListener('online', function () {
      if (S.view === 'room' && S.es && S.es.readyState === 2) connectEvents();
      keepAliveTick();
    });
    window.addEventListener('resize', function () { layoutGrid(true); });
    window.addEventListener('orientationchange', function () {
      setTimeout(function () { layoutGrid(true); }, 250);
    });
  }
  function open(code) {
    build();
    S.open = true;
    $('#lzMeetings').hidden = false;
    document.body.classList.add('mt-open');
    try { S.name = localStorage.getItem('lz.meetName') || ''; S.quality=localStorage.getItem('lz.meetQuality')||'hd';
      S.autoPip = localStorage.getItem('lz.meetAutoPip') !== '0'; } catch (e) {}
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
          '<div class="mt-card mt-card-create"><div class="mt-card-ic">' + icon('video') + '</div><h2>New meeting</h2>' +
            '<input id="mtTitle" class="mt-in" placeholder="Meeting title (optional)" maxlength="80">' +
            '<input id="mtName" class="mt-in" placeholder="Your name" maxlength="40" value="' + esc(S.name) + '">' +
            '<button type="button" class="mt-btn mt-btn-primary" id="mtCreate">Start meeting</button></div>' +
          '<div class="mt-card"><div class="mt-card-ic">' + icon('key') + '</div><h2>Join with code</h2>' +
            '<input id="mtJoinCode" class="mt-in mt-code-in" placeholder="ABC-DEF-GHI" maxlength="11" autocomplete="off">' +
            '<input id="mtName2" class="mt-in" placeholder="Your name" maxlength="40" value="' + esc(S.name) + '">' +
            '<button type="button" class="mt-btn" id="mtJoin">Join meeting</button></div>' +
        '</div>' +
        (rec.length ? '<div class="mt-recent"><h3>Recent meetings</h3>' + rec.map(function (r) {
          return '<button type="button" class="mt-recent-row" data-code="' + esc(r.code) + '><span>' + icon('video') + esc(r.title || 'Meeting') + '</span><code>' + esc(r.code) + '</code></button>';
        }).join('') + '</div>' : '') +
        '<div class="mt-feats">' + [['video','Video tiles'],['dot','Speaking glow'],['chat','Chat'],['smile','Reactions'],['screen','Screen share'],['image','Share image'],['record','Record'],['captions','Captions + AI summary'],['poll','Polls'],['hand','Raise hand'],['door','Waiting room'],['palette','Whiteboard'],['notes','Shared notes'],['video','HD / Full HD']].map(function(f){return '<span>'+icon(f[0])+f[1]+'</span>';}).join('') + '</div>';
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
  function videoConstraints(w,h){
    var v={width:{ideal:w},height:{ideal:h},frameRate:{ideal:30,max:30},resizeMode:'none',facingMode:'user'};
    if(S.devices.cam)v.deviceId={ideal:S.devices.cam};
    return v;
  }
  function audioConstraints(){
    var a={echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:{ideal:1},sampleRate:{ideal:48000}};
    if(S.devices.mic)a.deviceId={ideal:S.devices.mic};
    return a;
  }
  async function ensureMedia(force){
    if(S.localStream&&!force&&S.localStream.getVideoTracks().some(function(t){return t.readyState==='live';}))return S.localStream;
    if(force&&S.localStream){S.localStream.getTracks().forEach(function(t){t.stop();});S.localStream=null;S.localAnalyser=null;}
    S.mediaError='';
    if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){S.mediaError='Camera needs HTTPS / a supported browser.';return null;}
    var sizes=S.quality==='fhd'?[[1920,1080],[1280,720],[960,540]]:[[1280,720],[1920,1080],[960,540],[640,360]];
    var lastErr=null;
    for(var i=0;i<sizes.length;i++){
      try{
        S.localStream=await navigator.mediaDevices.getUserMedia({video:videoConstraints(sizes[i][0],sizes[i][1]),audio:audioConstraints()});
        break;
      }catch(e){lastErr=e;
        if(e&&(e.name==='NotAllowedError'||e.name==='SecurityError'))break;
        // stale deviceId / busy / overconstrained on desktop: drop device, retry smaller
        S.devices.cam='';S.devices.mic='';
      }
    }
    if(!S.localStream){ // video-only, then audio-only: never block joining
      try{S.localStream=await navigator.mediaDevices.getUserMedia({video:videoConstraints(1280,720)});}catch(e){lastErr=e;}
    }
    if(!S.localStream){
      try{S.localStream=await navigator.mediaDevices.getUserMedia({audio:audioConstraints()});}catch(e){lastErr=e;S.localStream=null;}
    }
    if(lastErr&&(!S.localStream||!S.localStream.getVideoTracks().length)){
      S.mediaError=lastErr.name==='NotAllowedError'?'Camera blocked — allow camera in the browser address bar, then Retry.':
        lastErr.name==='NotReadableError'?'Camera is busy in another app (Zoom/Teams?) — close it, then Retry.':
        lastErr.name==='NotFoundError'?'No camera found on this computer.':'Camera could not start ('+(lastErr.name||'error')+') — Retry.';
    }
    if(S.localStream){
      var v=S.localStream.getVideoTracks()[0];
      if(v){v.enabled=S.camera;v.contentHint='motion';
        v.onended=function(){if(S.view==='room'||S.view==='prejoin'){toast('Camera disconnected — reconnecting…');ensureMedia(true).then(function(){attachLocal();replaceTracksEverywhere();paintPrejoin();});}};
        // OS/browser muted the track itself (covered window, device switch):
        // revive it instead of silently sending black frames.
        v.onmute=function(){setTimeout(function(){
          if(S.view!=='room'&&S.view!=='prejoin')return;
          if(v.readyState==='live'&&v.muted&&S.camera){
            ensureMedia(true).then(function(){attachLocal();replaceTracksEverywhere();paintPrejoin();});
          }
        },1200);};
      }
      var a=S.localStream.getAudioTracks()[0];
      if(a){a.enabled=!S.muted;a.contentHint='speech';
        a.onmute=function(){setTimeout(function(){
          if(S.view==='room'&&a.readyState==='live'&&a.muted&&!S.muted)keepAliveTick();
        },1200);};
      }
    }
    return S.localStream;
  }
  function tuneSender(sender,kind){
    try{
      var params=sender.getParameters();if(!params.encodings||!params.encodings.length)params.encodings=[{}];
      params.encodings[0].active=true;
      var peers=Math.max(1,S.peers.size);
      if(kind==='video'){
        params.encodings[0].maxBitrate=S.sharing?6000000:(peers<=2?4500000:peers<=4?2500000:1200000);
        params.encodings[0].maxFramerate=30;
        params.encodings[0].scaleResolutionDownBy=1;
        params.encodings[0].priority='high';params.encodings[0].networkPriority='high';
        params.degradationPreference='maintain-resolution';
      }else{params.encodings[0].maxBitrate=64000;params.encodings[0].priority='high';}
      sender.setParameters(params).catch(function(){});
    }catch(e){}
  }
  function preferCodecs(pc){
    try{
      if(!pc.getTransceivers||!RTCRtpReceiver.getCapabilities)return;
      var caps=RTCRtpReceiver.getCapabilities('video');if(!caps)return;
      var rank=function(c){var m=c.mimeType.toLowerCase();return m.includes('h264')?0:m.includes('vp9')?1:m.includes('vp8')?2:3;};
      var sorted=caps.codecs.slice().sort(function(a,b){return rank(a)-rank(b);});
      pc.getTransceivers().forEach(function(tr){
        if(tr.sender&&tr.sender.track&&tr.sender.track.kind==='video'&&tr.setCodecPreferences)tr.setCodecPreferences(sorted);
      });
    }catch(e){}
  }
  async function showPrejoin(mode, code, title) {
    S.view = 'prejoin'; S.pendingJoin = { mode: mode, code: code, title: title || '' };
    $('#mtTopMid').innerHTML = '';
    $('#mtMain').innerHTML =
      '<div class="mt-prejoin">' +
        '<div class="mt-preview"><video id="mtPreview" autoplay playsinline muted></video>' +
          '<div class="mt-preview-off" id="mtPreviewOff" hidden><span>' + esc(initials(S.name)) + '</span><small>Camera is off</small></div>' +
          '<div class="mt-preview-bar">' +
            '<button type="button" class="mt-round" id="mtPreMute" title="Mute">' + icon('mic') + '</button>' +
            '<button type="button" class="mt-round" id="mtPreCam" title="Camera">' + icon('video') + '</button>' +
          '</div></div>' +
        '<div class="mt-prejoin-side"><h2>' + (mode === 'create' ? 'Ready to start?' : 'Ready to join?') + '</h2>' +
          (code ? '<p class="mt-muted">Meeting code <code class="mt-code">' + esc(code.toUpperCase()) + '</code></p>' : '') +
          '<input id="mtPreName" class="mt-in" placeholder="Your name" maxlength="40" value="' + esc(S.name) + '">' +
          '<button type="button" class="mt-btn mt-btn-primary mt-btn-big" id="mtGo">' + (mode === 'create' ? 'Start now' : 'Join now') + '</button>' +
          '<button type="button" class="mt-btn mt-btn-ghost" id="mtBack">Back</button>' +
           '<div id="mtMediaErr"></div><label class="mt-qlabel">Camera quality<select id="mtQuality" class="mt-in"><option value="hd">HD 720p · sharp & fast</option><option value="fhd">Full HD 1080p · sharpest</option></select></label>' +
          '<p class="mt-muted mt-small">Camera/mic are asked by your browser. You can join muted with camera off.</p></div>' +
      '</div>';
    var q=$('#mtQuality'); if(q){q.value=S.quality;q.onchange=async function(){S.quality=q.value;try{localStorage.setItem('lz.meetQuality',S.quality);}catch(e){} await ensureMedia(true);var pv2=$('#mtPreview');if(pv2&&S.localStream)pv2.srcObject=S.localStream;paintPrejoin();};}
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
    if (m) { m.innerHTML = icon(S.muted ? 'mic-off' : 'mic'); m.classList.toggle('off', S.muted); }
    if (c) { c.innerHTML = icon(S.camera ? 'video' : 'video-off'); c.classList.toggle('off', !S.camera); }
    if (off) off.hidden = S.camera && !!S.localStream && S.localStream.getVideoTracks().length>0;
    var err=$('#mtMediaErr'); if(err)err.innerHTML=S.mediaError?'<div class="mt-media-err">' + icon('alert') + ' '+esc(S.mediaError)+' <button type="button" class="mt-mini" id="mtRetryCam">Retry camera</button></div>':'';
    var rc=$('#mtRetryCam'); if(rc)rc.onclick=async function(){rc.disabled=true;await ensureMedia(true);var pv=$('#mtPreview');if(pv&&S.localStream)pv.srcObject=S.localStream;paintPrejoin();};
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
    var wasHost = S.host, wasMod = isMod();
    if (me) { S.host = !!me.host; S.cohost = !!me.cohost; }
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
      if (m.spotlightId !== S.lastSpotlight) {
        S.lastSpotlight = m.spotlightId || null;
        if (m.spotlightId) { S.pinned = m.spotlightId; S.spotlight = true; }
        else if (S.pinned) { S.pinned = null; S.spotlight = false; }
      }
      renderTiles(); paintTop(); paintBanner();
      if (['people','host','chat','polls'].includes(S.panel)) renderPanel();
      if (wasMod !== isMod() || wasHost !== S.host) renderToolbar();
    }
    if (S.view === 'waiting' && me && !me.waiting) showRoom();
  }
  function showWaiting() {
    S.view = 'waiting';
    $('#mtMain').innerHTML = '<div class="mt-waiting"><div class="mt-wait-ic">' + icon('door') + '</div><h2>Waiting room</h2>' +
      '<p>The host will let you in soon.</p><p class="mt-muted">' + esc(S.title) + ' · <code class="mt-code">' + esc(S.code) + '</code></p>' +
      '<button type="button" class="mt-btn" id="mtWaitLeave">Leave</button></div>';
    $('#mtWaitLeave').onclick = function () { leave(false); };
  }
  function paintTop() {
    var n = [...S.participants.values()].filter(function (p) { return !p.waiting; }).length;
    $('#mtTopMid').innerHTML = S.view === 'room'
      ? '<b>' + esc(S.title) + '</b><button type="button" class="mt-codechip" id="mtCopyCode" title="Copy invite">' + icon('key') + esc(S.code) + icon('copy') + '</button>' +
        '<span class="mt-muted mt-count">' + icon('users') + n + '</span><span class="mt-timer" id="mtTimer">00:00</span>' +
        (S.recording ? '<span class="mt-rec"><i class="mt-rec-dot"></i>REC</span>' : '')
      : '';
    var cc = $('#mtCopyCode'); if (cc) cc.onclick = copyInvite;
    setupMediaSession();
  }
  function paintBanner() {
    var b = $('#mtBanner'); if (!b) return;
    var m = S.meeting || {};
    var parts = [];
    if (m.announcement) parts.push(icon('megaphone') + esc(m.announcement));
    if (m.timerEndsAt) {
      var left = m.timerEndsAt - Date.now();
      parts.push(icon('clock') + esc(m.timerLabel || 'Timer') + ' ' + (left > 0 ? fmtTime(left) : '— time is up!'));
    }
    if (m.chatMuted) parts.push(icon('mic-off') + 'Chat muted by host');
    if (m.locked) parts.push(icon('lock') + 'Locked');
    b.innerHTML = parts.join('<span class="mt-banner-sep">·</span>');
    b.hidden = !parts.length;
    var stage = b.closest('.mt-stage');
    if (stage) stage.classList.toggle('has-banner', !!parts.length);
  }
  function copyInvite() {
    var link = location.origin + '/?meet=' + encodeURIComponent(S.code);
    var text = 'Join my Lokizenith meeting: ' + link + '  (code: ' + S.code + ')';
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { toast('Invite copied'); });
    else toast(text);
  }
  function showRoom() {
    S.view = 'room'; S.startedAt = Date.now(); S.bgToastShown = false; S.layoutKey = '';
    $('#mtMain').innerHTML =
      '<div class="mt-room">' +
        '<div class="mt-stage"><div class="mt-banner" id="mtBanner" hidden></div><div class="mt-grid" id="mtGrid"></div>' +
          '<div class="mt-caption" id="mtCaption" hidden></div><div id="mtAudio" aria-hidden="true"></div></div>' +
        '<aside class="mt-panel" id="mtPanel" hidden></aside>' +
      '</div>' +
      '<nav class="mt-toolbar" id="mtToolbar"></nav>';
    paintTop(); paintBanner(); renderTiles(); renderToolbar(); startSpeakingLoop(); startStatsLoop();
    startKeepWorker(); requestWakeLock(); setupMediaSession(); keepAliveTick();
    if (S.layoutObserver) S.layoutObserver.disconnect();
    if (window.ResizeObserver) {
      S.layoutObserver = new ResizeObserver(function () { layoutGrid(true); });
      var stageEl = $('.mt-stage'); if (stageEl) S.layoutObserver.observe(stageEl);
    }
    layoutGrid(true);
    clearInterval(S.timer);
    S.timer = setInterval(function () {
      var t = $('#mtTimer'); if (t) t.textContent = fmtTime(Date.now() - S.startedAt);
      paintBanner();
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
      return '<button type="button" class="mt-tool ' + (cls || '') + '" id="' + id + '"><span>' + icon(ic) + '</span><small>' + label + '</small>' +
        (badge ? '<em class="mt-badge">' + badge + '</em>' : '') + '</button>';
    };
    tb.innerHTML =
      btn('mtMute', S.muted ? 'mic-off' : 'mic', S.muted ? 'Unmute' : 'Mute', S.muted ? 'off' : '') +
      btn('mtCam', S.camera ? 'video' : 'video-off', S.camera ? 'Stop video' : 'Start video', S.camera ? '' : 'off') +
      btn('mtPeople', 'users', 'Participants', S.panel === 'people' ? 'on' : '') +
      btn('mtChat', 'chat', 'Chat', S.panel === 'chat' ? 'on' : '', S.unreadChat || '') +
      btn('mtReact', 'smile', 'Reactions') +
      btn('mtShare', 'screen', S.sharing ? 'Stop share' : 'Share screen', S.sharing ? 'on' : '') +
      (isMod() ? btn('mtImage', 'image', S.image ? 'Close image' : 'Share image', S.image ? 'on' : '') : '') +
      btn('mtHand', 'hand', S.hand ? 'Lower hand' : 'Raise hand', S.hand ? 'on' : '') +
      btn('mtRecord', 'record', S.recording ? 'Stop rec' : 'Record', S.recording ? 'rec' : '') +
      btn('mtCC', 'captions', S.captions ? 'Captions on' : 'Captions', S.captions ? 'on' : '') +
      btn('mtPolls', 'poll', 'Polls', S.panel === 'polls' ? 'on' : '') +
      btn('mtBoard', 'palette', 'Whiteboard', S.panel === 'board' ? 'on' : '') +
      btn('mtNotes', 'notes', 'Notes', S.panel === 'notes' ? 'on' : '') +
      btn('mtView', 'grid', S.viewMode==='speaker'?'Speaker':'Gallery', S.viewMode==='speaker'?'on':'') +
      (isMod() ? btn('mtHost', 'crown', 'Host', S.panel === 'host' ? 'on' : '') : '') +
      btn('mtMore', 'more', 'More') +
      '<button type="button" class="mt-tool mt-leave" id="mtLeave"><span>' + icon('leave') + '</span><small>Leave</small></button>' +
      '<div class="mt-pop" id="mtPop" hidden></div>';
    $('#mtMute').onclick = toggleMute;
    $('#mtCam').onclick = toggleCamera;
    $('#mtPeople').onclick = function () { togglePanel('people'); };
    $('#mtChat').onclick = function () { togglePanel('chat'); };
    $('#mtPolls').onclick = function () { togglePanel('polls'); };
    $('#mtBoard').onclick=function(){togglePanel('board');};
    $('#mtNotes').onclick=function(){togglePanel('notes');};
    $('#mtView').onclick=function(){S.viewMode=S.viewMode==='speaker'?'gallery':'speaker';S.spotlight=S.viewMode==='speaker';renderTiles();renderToolbar();};
    $('#mtShare').onclick = toggleShare;
    var imgBtn = $('#mtImage'); if (imgBtn) imgBtn.onclick = togglePresentedImage;
    $('#mtHand').onclick = toggleHand;
    $('#mtRecord').onclick = toggleRecord;
    $('#mtCC').onclick = toggleCaptions;
    $('#mtReact').onclick = showReactions;
    var hb = $('#mtHost'); if (hb) hb.onclick = function () { togglePanel('host'); };
    $('#mtMore').onclick = showMoreMenu;
    $('#mtLeave').onclick = function () { leave(false); };
  }
  function pop(html, key) {
    var p = $('#mtPop'); if (!p) return;
    var root = $('#lzMeetings'); if (root && p.parentElement !== root) root.appendChild(p);
    if (!html || (key && p.dataset.key === key && !p.hidden)) { p.hidden = true; p.innerHTML = ''; p.dataset.key = ''; return; }
    p.innerHTML = '<button type="button" class="mt-pop-x" aria-label="Close">' + icon('x') + '</button>' + html;
    p.hidden = false; p.dataset.key = key || '';
    p.querySelector('.mt-pop-x').onclick = function () { pop(null); };
  }
  document.addEventListener('pointerdown', function (e) {
    var p = $('#mtPop');
    if (!p || p.hidden) return;
    if (p.contains(e.target) || e.target.closest('#mtMore,#mtReact')) return;
    pop(null);
  }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') pop(null); });
  function showReactions() {
    var reactions = ['like', 'clap', 'heart', 'laugh', 'party', 'think', 'eyes', 'hands'];
    pop('<div class="mt-pop-title">Reactions</div><div class="mt-react-row">' + reactions.map(function (e) {
      return '<button type="button" class="mt-react-btn" data-e="' + e + '" aria-label="' + e + '">' + icon(e) + '</button>';
    }).join('') + '</div>', 'react');
    document.querySelectorAll('.mt-react-btn').forEach(function (b) {
      b.onclick = function () {
        api('/api/meetings/reaction', { code: S.code, pid: S.pid, emoji: b.getAttribute('data-e') }).then(function(r){ if(!r.ok) toast(r.error||'Reactions are off'); });
        flyReaction(b.getAttribute('data-e'), S.name); pop(null);
      };
    });
  }
  function flyReaction(kind, name) {
    var box = $('#mtReactions'); if (!box) return;
    var el = document.createElement('div');
    el.className = 'mt-fly';
    el.innerHTML = '<span>' + icon(kind) + '</span><small>' + esc(name || '') + '</small>';
    el.style.left = (8 + Math.random() * 80) + '%';
    box.appendChild(el);
    setTimeout(function () { el.remove(); }, 3400);
  }
  function showMoreMenu() {
    var m = S.meeting || {};
    var item = function (a, ic, label, sub, danger) {
      return '<button type="button" data-a="' + a + '"' + (danger ? ' class="danger"' : '') + '><span class="mt-menu-ic">' + icon(ic) + '</span><span class="mt-menu-tx"><b>' + label + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</span></button>';
    };
    pop('<div class="mt-menu"><div class="mt-pop-title">More</div>' +
      '<div class="mt-menu-sec">Meeting</div>' +
      item('invite', 'link', 'Copy invite link', 'Code ' + esc(S.code)) +
      item('transcript', 'file', 'Transcript & AI summary', 'Captions, summary, download') +
      '<div class="mt-menu-sec">View</div>' +
      item('view', 'grid', S.spotlight ? 'Gallery view' : 'Speaker view', 'How tiles are arranged') +
      item('pip', 'pip', 'Picture in picture', 'Float video over other apps') +
      item('autopip', 'pip', 'Background floating video: ' + (S.autoPip ? 'On' : 'Off'),
        'Camera & mic keep running when you switch window/tab') +
      item('fullscreen', 'fullscreen', 'Full screen', '') +
      '<div class="mt-menu-sec">My video & audio</div>' +
      item('settings', 'settings', 'Settings', 'Camera, mic, quality — like Zoom') +
      item('filter', 'sparkles', 'Video filter: ' + esc(S.filter), 'Tap to change') +
      (isMod()
        ? '<div class="mt-menu-sec">Host controls</div>' +
          item('host-panel', 'crown', 'Host panel', 'Announcement, timer, permissions & more') +
          item('mute-all', 'mic-off', 'Mute everyone', '') +
          item('lower-all', 'hand', 'Lower all hands', '') +
          item('chat-mute', 'chat', m.chatMuted ? 'Unmute chat' : 'Mute chat', m.chatMuted ? 'Participants cannot chat' : 'Only host can chat') +
          item('waiting', 'door', 'Waiting room', m.waitingRoom ? 'On — tap to turn off' : 'Off — tap to turn on') +
          item('lock', 'lock', m.locked ? 'Unlock meeting' : 'Lock meeting', m.locked ? 'No one new can join' : 'Block new joiners') +
          (S.host ? item('end', 'end', 'End meeting for everyone', '', true) : '')
        : '') +
      '</div>', 'more');
    document.querySelectorAll('.mt-menu button[data-a]').forEach(function (b) {
      b.onclick = async function () {
        var a = b.getAttribute('data-a'); pop(null);
        if (a === 'invite') copyInvite();
        else if (a === 'transcript') togglePanel('transcript', true);
        else if (a === 'view') { S.viewMode = S.spotlight ? 'gallery' : 'speaker'; S.spotlight = !S.spotlight; renderTiles(); renderToolbar(); }
        else if (a === 'fullscreen') { var el = $('#lzMeetings'); if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen(); }
        else if (a === 'pip') {
          if (document.pictureInPictureElement) document.exitPictureInPicture().catch(function () {});
          else { await enterPip(); if (!document.pictureInPictureElement) toast('PiP not available'); }
        }
        else if (a === 'autopip') {
          S.autoPip = !S.autoPip;
          try { localStorage.setItem('lz.meetAutoPip', S.autoPip ? '1' : '0'); } catch (e) {}
          toast(S.autoPip ? 'Floating video on — camera & mic keep running in background'
                           : 'Floating video off — camera & mic still keep running in background');
        }
        else if (a === 'settings') togglePanel('settings', true);
        else if (a === 'filter') cycleFilter();
        else if (a === 'host-panel') togglePanel('host', true);
        else if (a === 'mute-all') hostAction('mute-all');
        else if (a === 'lower-all') hostAction('lower-all-hands');
        else if (a === 'chat-mute') hostAction(m.chatMuted ? 'chat-unmute' : 'chat-mute');
        else if (a === 'waiting') hostAction(m.waitingRoom ? 'waiting-off' : 'waiting-on');
        else if (a === 'lock') hostAction(m.locked ? 'unlock' : 'lock');
        else if (a === 'end') { if (confirm('End meeting for everyone?')) { await hostAction('end'); leave(true, true); } }
      };
    });
  }
  async function renderSettings() {
    var devs = [];
    try { devs = await navigator.mediaDevices.enumerateDevices(); } catch (e) {}
    var body = $('#mtSettingsBody'); if (!body) return;
    var opts = function (kind, cur) {
      var list = devs.filter(function (d) { return d.kind === kind; });
      return '<option value="">Default</option>' + list.map(function (d, i) {
        return '<option value="' + esc(d.deviceId) + '"' + (d.deviceId === cur ? ' selected' : '') + '>' + esc(d.label || (kind + ' ' + (i + 1))) + '</option>';
      }).join('');
    };
    var vt = S.localStream && S.localStream.getVideoTracks()[0];
    var st = vt ? vt.getSettings() : {};
    body.innerHTML =
      '<div class="mt-set-sec"><h4>' + icon('video') + 'Video</h4>' +
      '<label>Camera<select id="mtSetCam">' + opts('videoinput', S.devices.cam) + '</select></label>' +
      '<label>Quality<select id="mtSetQuality"><option value="hd"' + (S.quality === 'hd' ? ' selected' : '') + '>HD 720p — sharp & fast</option>' +
      '<option value="fhd"' + (S.quality === 'fhd' ? ' selected' : '') + '>Full HD 1080p — sharpest</option></select></label>' +
      '<p class="mt-muted mt-small">Sending now: ' + (st.width ? st.width + '×' + st.height + ' @ ' + Math.round(st.frameRate || 30) + 'fps' : 'camera off') + '</p>' +
      '<label>Video filter<select id="mtSetFilter">' + ['none','warm','mono','vivid'].map(function(f){return '<option value="'+f+'"'+(S.filter===f?' selected':'')+'>'+f+'</option>';}).join('') + '</select></label></div>' +
      '<div class="mt-set-sec"><h4>' + icon('mic') + 'Audio</h4>' +
      '<label>Microphone<select id="mtSetMic">' + opts('audioinput', S.devices.mic) + '</select></label>' +
      '<label>Speaker<select id="mtSetSpeaker">' + opts('audiooutput', S.devices.speaker) + '</select></label>' +
      '<div class="mt-mic-meter"><i id="mtMicLevel"></i></div>' +
      '<button type="button" class="mt-btn" id="mtTestSpeaker">' + icon('speaker') + 'Test speaker</button></div>' +
      '<div class="mt-set-sec"><h4>' + icon('captions') + 'Captions & language</h4>' +
      '<label>Captions language<select id="mtSetLang">' +
      '<option value="he-IL"' + (S.captionLang === 'he-IL' ? ' selected' : '') + '>עברית</option>' +
      '<option value="en-US"' + (S.captionLang === 'en-US' ? ' selected' : '') + '>English</option></select></label></div>' +
      '<div class="mt-set-sec"><h4>' + icon('pip') + 'Background</h4>' +
      '<p class="mt-muted mt-small">Camera & mic keep running when another window covers the site or the tab is in the background. Closing the tab ends the meeting.</p>' +
      '<label>Floating video when switching away<select id="mtSetAutoPip">' +
      '<option value="1"' + (S.autoPip ? ' selected' : '') + '>On</option>' +
      '<option value="0"' + (!S.autoPip ? ' selected' : '') + '>Off</option></select></label></div>' +
      '<div class="mt-set-sec"><h4>' + icon('keyboard') + 'Shortcuts</h4><p class="mt-muted mt-small">M mute · V camera · S share · H hand · C chat · Esc close menu</p></div>' +
      '<button type="button" class="mt-btn mt-btn-primary mt-btn-big" id="mtSetApply">Apply</button>';
    var meter = setInterval(function () {
      var el = $('#mtMicLevel'); if (!el) { clearInterval(meter); return; }
      el.style.width = Math.min(100, Math.round(level(S.localAnalyser) * 600)) + '%';
    }, 120);
    $('#mtTestSpeaker').onclick = function () {
      try { var ctx = S.audioCtx || new AudioContext(); var o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = 660; g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination);
        o.start(); o.stop(ctx.currentTime + 0.35); } catch (e) {}
    };
    $('#mtSetApply').onclick = async function () {
      this.disabled = true; this.textContent = 'Applying…';
      S.devices.cam = $('#mtSetCam').value; S.devices.mic = $('#mtSetMic').value;
      S.devices.speaker = $('#mtSetSpeaker').value; S.captionLang = $('#mtSetLang').value;
      S.quality = $('#mtSetQuality').value;
      var ap = $('#mtSetAutoPip'); if (ap) S.autoPip = ap.value === '1';
      try { localStorage.setItem('lz.meetQuality', S.quality);
            localStorage.setItem('lz.meetAutoPip', S.autoPip ? '1' : '0'); } catch (e) {}
      var f = $('#mtSetFilter').value;
      await ensureMedia(true); attachLocal(); replaceTracksEverywhere();
      if (f !== S.filter) { S.filter = f; stopFilter(); if (f !== 'none') startFilter(); replaceTracksEverywhere(); }
      S.peers.forEach(function (peer, pid) { attachRemote(pid); });
      toast('Settings applied'); renderSettings(); renderTiles();
    };
  }
  function hostAction(action, target, extra) {
    return api('/api/meetings/host', Object.assign({ code: S.code, pid: S.pid, action: action, target: target }, extra || {}))
      .then(function (r) { if (r.meeting) applyMeeting(r.meeting); if (!r.ok) toast(r.error || 'Failed'); return r; });
  }

  /* ---------------- tiles ---------------- */
  function tileFor(p) {
    var grid = $('#mtGrid'); if (!grid) return null;
    var el = grid.querySelector('[data-pid="' + p.id + '"]');
    if (!el) {
      el = document.createElement('div');
      el.className = 'mt-tile'; el.setAttribute('data-pid', p.id);
      // Tile videos are always muted: remote audio plays via dedicated
      // <audio> elements so a paused/occluded tile can never silence anyone.
      el.innerHTML = '<video autoplay playsinline muted></video>' +
        '<div class="mt-avatar"><span>' + esc(initials(p.name)) + '</span></div>' +
        '<div class="mt-tile-bar"><span class="mt-tile-name"></span><span class="mt-tile-icons"></span></div>' +
         '<span class="mt-qual" hidden></span><button type="button" class="mt-pin" title="Pin">' + icon('pin') + '</button>';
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
        '<button type="button" class="mt-img-full" title="Full screen">' + icon('fullscreen') + '</button>' +
        '<button type="button" class="mt-img-close" title="Close image">' + icon('x') + '</button>';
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
      (S.image.name || 'Image') + ' · Shared by ' + (S.image.byName || 'Host');
    el.querySelector('.mt-img-close').style.display = isMod() ? '' : 'none';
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
      el.querySelector('.mt-tile-name').textContent = p.name + (p.id === S.pid ? ' (You)' : '') + (p.host ? ' · Host' : p.cohost ? ' · Co-host' : '');
      el.querySelector('.mt-tile-icons').innerHTML =
        (p.muted ? icon('mic-off') : '') + (p.hand ? icon('hand') : '') + (p.sharing ? icon('screen') : '');
    });
    [...grid.children].forEach(function (el) {
      if (el.hasAttribute('data-image-tile')) return;
      if (!seen.has(el.getAttribute('data-pid'))) el.remove();
    });
    var n = active.length;
    grid.className = 'mt-grid' + (S.image ? ' has-image' : (S.spotlight && n > 1 ? ' spotlight' : '')) +
      ' n' + Math.min(n, 9) + (n > 9 ? ' dense' : '') + (n > 16 ? ' very-dense' : '');
    layoutGrid(false);
  }
  /* ---- tile layout: size/position from participant count + stage size ----
     Every tile gets an explicit pixel size that fits inside the stage, so
     tiles can never overlap or overflow — whatever the count (1..50),
     panel open/closed, phone portrait or desktop. Gallery picks the
     cols×rows that gives the biggest 16:9 tiles; an incomplete last row
     is centered. Spotlight / presented image: one big tile + a centered
     filmstrip of the rest below it. */
  function setTileSize(el, w, h) {
    el.style.width = Math.max(40, Math.floor(w)) + 'px';
    el.style.height = Math.max(24, Math.floor(h)) + 'px';
    el.style.marginLeft = ''; el.style.marginRight = '';
    el.style.setProperty('--th', Math.max(24, Math.floor(h)) + 'px');
  }
  function layoutGrid(force) {
    var grid = $('#mtGrid'); if (!grid) return;
    var tiles = [...grid.children];
    if (!tiles.length) return;
    var rect = grid.getBoundingClientRect();
    var W = Math.floor(rect.width), H = Math.floor(rect.height);
    if (W < 40 || H < 40) {
      if (!S.layoutQueued) {
        S.layoutQueued = true;
        requestAnimationFrame(function () { S.layoutQueued = false; layoutGrid(true); });
      }
      return;
    }
    var gap = parseFloat(getComputedStyle(grid).columnGap) || 12;
    var mainMode = !!S.image || (S.spotlight && tiles.length > 1);
    var key = [W, H, gap, mainMode ? 'main' : 'gallery',
      tiles.map(function (t) { return t.getAttribute('data-pid') || 'img'; }).join(',')].join('|');
    if (!force && key === S.layoutKey) return;
    S.layoutKey = key;
    if (!mainMode) {
      var n = tiles.length, best = null;
      for (var cols = 1; cols <= n; cols++) {
        var rows = Math.ceil(n / cols);
        var cellW = (W - gap * (cols - 1)) / cols;
        var cellH = (H - gap * (rows - 1)) / rows;
        if (cellW <= 0 || cellH <= 0) continue;
        // Tile aspect follows the cell, clamped: 16:9..5:4 on landscape
        // stages (desktop), down to 4:5 portrait only on portrait stages
        // (phones, so 4 people = 2x2, not one tall column).
        var minAspect = W < H ? 0.8 : 1.25;
        var aspect = Math.min(16 / 9, Math.max(minAspect, cellW / cellH));
        var tw = Math.min(cellW, cellH * aspect);
        var th = tw / aspect;
        if (th > cellH) { th = cellH; tw = th * aspect; }
        // biggest tiles win; penalties for empty cells, off-16:9 aspect,
        // and lopsided arrangements (4 on a phone = 2x2, not a 1x4 column)
        var score = tw * th * (1 - 0.08 * Math.abs(Math.log(aspect / (16 / 9))))
                  / (1 + 0.22 * Math.abs(Math.log(cols / rows)))
                  - (cols * rows - n) * tw * th * 0.04;
        if (!best || score > best.score) best = { cols: cols, rows: rows, tw: tw, th: th, score: score };
      }
      if (!best) return;
      grid.dataset.cols = best.cols; grid.dataset.rows = best.rows;
      tiles.forEach(function (el) { setTileSize(el, best.tw, best.th); });
      return;
    }
    // spotlight / presented image
    var main = tiles[0], rest = tiles.slice(1);
    grid.dataset.cols = 1; grid.dataset.rows = rest.length ? 2 : 1;
    if (!rest.length) {
      if (S.image) setTileSize(main, W, H);
      else { var mw0 = Math.min(W, H * 16 / 9); setTileSize(main, mw0, mw0 * 9 / 16); }
      return;
    }
    // Fewest strip rows that keep strip tiles readable.
    var minStrip = W < 600 ? 84 : 132, stripRows = 3, stripCols = 0, stripTw = 0;
    for (var r = 1; r <= 3; r++) {
      var c = Math.ceil(rest.length / r);
      var b = H * (r === 1 ? 0.22 : r === 2 ? 0.34 : 0.44);
      var tw = Math.min((W - gap * (c - 1)) / c, ((b - gap * (r - 1)) / r) * 16 / 9);
      stripRows = r; stripCols = c; stripTw = tw;
      if (tw >= minStrip) break;
    }
    var stripTh = stripTw * 9 / 16;
    var mainAvailH = H - (stripRows * stripTh + gap * (stripRows - 1)) - gap;
    var mainW, mainH;
    if (S.image) { mainW = W; mainH = mainAvailH; }
    else {
      var mainAspect = W < H ? 0.9 : 16 / 9; // portrait stage: taller main tile
      mainW = Math.min(W, mainAvailH * mainAspect);
      mainH = mainW / mainAspect;
      // portrait stage: main tile is width-limited, give leftover to strip
      var leftover = H - mainH - gap;
      var stripTw2 = Math.min((W - gap * (stripCols - 1)) / stripCols,
                              ((leftover - gap * (stripRows - 1)) / stripRows) * 16 / 9);
      if (stripTw2 > stripTw) { stripTw = stripTw2; stripTh = stripTw * 9 / 16; }
    }
    setTileSize(main, mainW, mainH);
    // Force the filmstrip onto its own row(s) below the main tile.
    var side = Math.max(0, (W - mainW) / 2);
    main.style.marginLeft = side + 'px'; main.style.marginRight = side + 'px';
    rest.forEach(function (el) { setTileSize(el, stripTw, stripTh); });
  }
  function attachLocal() {
    var grid = $('#mtGrid'); if (!grid) return;
    var el = grid.querySelector('[data-pid="' + S.pid + '"]'); if (!el) return;
    var v = el.querySelector('video');
    var stream = currentVideoStream();
    if (stream && v.srcObject !== stream) v.srcObject = stream;
    v.muted = true;
    if (v.paused) v.play().catch(function () {});
  }
  function attachRemote(pid) {
    var grid = $('#mtGrid'); if (!grid) return;
    var el = grid.querySelector('[data-pid="' + pid + '"]'); if (!el) return;
    var peer = S.peers.get(pid); if (!peer || !peer.stream) return;
    var v = el.querySelector('video');
    if (v.srcObject !== peer.stream) v.srcObject = peer.stream;
    v.muted = true; // audio via dedicated element: survives occluded/paused video
    ensureRemoteAudio(pid, peer.stream);
    if (v.paused) v.play().catch(function () {});
  }

  /* ---------------- WebRTC mesh ---------------- */
  function createPeer(pid, initiate) {
    if (S.peers.has(pid)) return S.peers.get(pid);
    var pc = new RTCPeerConnection({ iceServers: S.iceServers });
    var peer = { pc: pc, stream: null, pendingIce: [], analyser: null, makingOffer: false };
    S.peers.set(pid, peer);
    var stream = currentVideoStream();
    if (stream) stream.getTracks().forEach(function (t) { tuneSender(pc.addTrack(t, stream),t.kind); });
    else if (S.localStream) S.localStream.getTracks().forEach(function (t) { tuneSender(pc.addTrack(t, S.localStream),t.kind); });
    // preferCodecs disabled: broke ICE/negotiation in test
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
    dropRemoteAudio(pid);
    var peer = S.peers.get(pid); if (!peer) return;
    try { peer.pc.close(); } catch (e) {}
    S.peers.delete(pid);
  }
  function replaceTracksEverywhere() {
    var stream = currentVideoStream();
    if (!stream) return;
    var vt = stream.getVideoTracks()[0], at = (S.localStream || stream).getAudioTracks()[0];
    S.peers.forEach(function (peer) {
      peer.pc.getSenders().forEach(function (sender) {
        if (!sender.track) return;
        if (sender.track.kind === 'video' && vt) sender.replaceTrack(vt).then(function(){tuneSender(sender,'video');}).catch(function () {});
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
  var lastSpeakCheck = 0;
  function checkSpeaking() {
    if (S.view !== 'room') return;
    var now = Date.now();
    if (now - lastSpeakCheck < 110) return; // worker + page timer both call
    lastSpeakCheck = now;
    if (S.audioCtx && S.audioCtx.state === 'suspended') S.audioCtx.resume().catch(function () {});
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
  }
  function startSpeakingLoop() {
    clearInterval(S.speakTimer);
    if (S.localStream && S.localStream.getAudioTracks().length && !S.localAnalyser) {
      S.localAnalyser = analyserFor(S.localStream);
    }
    // Page timer for foreground; the keep-alive worker also calls
    // checkSpeaking() so the glow/state keep updating in the background.
    S.speakTimer = setInterval(checkSpeaking, 140);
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
  function toggleHand() { S.hand = !S.hand; sendState(); renderToolbar(); renderTiles(); if (S.hand) toast('Hand raised'); }
  async function toggleShare() {
    if (S.sharing) return stopShare();
    if (S.meeting && S.meeting.allowShare === false && !isMod()) return toast('Screen sharing is off — host only');
    try {
      S.screenStream = await navigator.mediaDevices.getDisplayMedia({ video:{width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30}}, audio: false });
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
    if (!isMod()) return toast('Host only');
    if (S.image) return closePresentedImage();
    var input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.style.display = 'none';
    document.body.appendChild(input);
    input.onchange = async function () {
      var file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      if (!/^image\//.test(file.type)) return toast('Choose an image file');
      toast('Uploading image…');
      try {
        var dataUrl = await prepareImageDataUrl(file);
        var r = await api('/api/meetings/image', { code: S.code, pid: S.pid, dataUrl: dataUrl, name: file.name });
        if (!r.ok) return toast(r.error || 'Image upload failed');
        S.image = r.image; renderTiles(); renderToolbar();
        toast('Image shared with everyone');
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
    if (!isMod()) return toast('Host only');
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
      toast('Recording locally (your camera/screen)');
    } catch (e) { toast('Recording not supported here'); }
  }
  function toggleCaptions() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return toast('Captions need Chrome speech recognition');
    if (S.captions) {
      S.captions = false; S.recognitionActive = false;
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
    rec.onstart = function () { S.recognitionActive = true; };
    rec.onend = function () {
      S.recognitionActive = false;
      if (S.captions) { try { rec.start(); } catch (e) {} }
    };
    rec.onerror = function () { S.recognitionActive = false; };
    S.recognition = rec;
    try { rec.start(); } catch (e) {}
    renderToolbar(); toast('CC Captions on (' + S.captionLang + ')');
  }
  function cycleFilter() {
    var order = ['none', 'warm', 'mono', 'vivid'];
    S.filter = order[(order.indexOf(S.filter) + 1) % order.length];
    stopFilter();
    if (S.filter !== 'none' && S.localStream) startFilter();
    replaceTracksEverywhere(); toast('Filter: ' + S.filter);
  }
  function startFilter() {
    var video = document.createElement('video');
    video.srcObject = S.localStream; video.muted = true; video.play().catch(function () {});
    var canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
    var ctx = canvas.getContext('2d');
    var filters = { warm: 'sepia(.45) saturate(1.3)', mono: 'grayscale(1) contrast(1.1)', vivid: 'saturate(1.8) contrast(1.15)' };
    S.filterTimer = setInterval(function () {
      ctx.filter = filters[S.filter] || 'none';
      if (video.readyState >= 2) ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }, 42);
    S.filterStream = canvas.captureStream(30);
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
    requestAnimationFrame(function () { layoutGrid(true); });
  }
  function startStatsLoop(){
    clearInterval(S.statsTimer);
    S.statsTimer=setInterval(async function(){
      if(S.view!=='room')return;
      for(var entry of S.peers){
        var pid=entry[0],peer=entry[1];
        try{
          var stats=await peer.pc.getStats();var w=0,h=0,fps=0,br=0;
          stats.forEach(function(r){
            if(r.type==='inbound-rtp'&&r.kind==='video'){w=r.frameWidth||w;h=r.frameHeight||h;fps=Math.round(r.framesPerSecond||0);
              if(peer._lastBytes!=null&&r.timestamp>peer._lastTs)br=Math.round((r.bytesReceived-peer._lastBytes)*8/(r.timestamp-peer._lastTs));
              peer._lastBytes=r.bytesReceived;peer._lastTs=r.timestamp;}
          });
          var el=document.querySelector('[data-pid="'+pid+'"] .mt-qual');
          if(el&&h){el.hidden=false;el.textContent=(h>=1080?'1080p':h>=720?'720p':h+'p')+(fps?' · '+fps+'fps':'')+(br?' · '+(br/1000).toFixed(1)+'Mb/s':'');}
        }catch(e){}
      }
      var me=document.querySelector('[data-pid="'+S.pid+'"] .mt-qual');
      var vt=S.localStream&&S.localStream.getVideoTracks()[0];
      if(me&&vt){var st=vt.getSettings();me.hidden=false;me.textContent=(st.height?st.height+'p':'HD')+(st.frameRate?' · '+Math.round(st.frameRate)+'fps':'');}
    },2000);
  }
  function renderPanel() {
    var panel = $('#mtPanel'); if (!panel) return;
    if (!S.panel) { panel.hidden = true; panel.innerHTML = ''; return; }
    panel.hidden = false;
    var m = S.meeting || { participants: [], chat: [], transcript: [], polls: [] };
    var head = function (title) {
      return '<div class="mt-panel-head"><b>' + title + '</b><button type="button" class="mt-x mt-x-sm" id="mtPanelX">' + icon('x') + '</button></div>';
    };
    if (S.panel === 'people') {
      var waiting = m.participants.filter(function (p) { return p.waiting; });
      panel.innerHTML = head('Participants (' + m.participants.filter(function (p) { return !p.waiting; }).length + ')') +
        (isMod() && waiting.length ? '<button type="button" class="mt-btn mt-btn-primary" id="mtAdmitAll">Admit all (' + waiting.length + ')</button>' : '') +
        '<div class="mt-people">' + m.participants.map(function (p) {
          var role = p.host ? icon('crown') + 'Host' : p.cohost ? icon('star') + 'Co-host' : p.waiting ? 'Waiting…' : 'Participant';
          var acts = '';
          if (isMod() && p.id !== S.pid && !p.host) {
            acts = '<div class="mt-person-acts">' +
              (p.waiting ? '<button type="button" class="mt-mini" data-host-act="admit" data-t="' + p.id + '">Admit</button>' : '') +
              (p.muted
                ? '<button type="button" class="mt-mini" data-host-act="ask-unmute" data-t="' + p.id + '">Ask unmute</button>'
                : '<button type="button" class="mt-mini" data-host-act="mute" data-t="' + p.id + '">Mute</button>') +
              (p.camera
                ? '<button type="button" class="mt-mini" data-host-act="camera-off" data-t="' + p.id + '">Camera off</button>'
                : '<button type="button" class="mt-mini" data-host-act="ask-camera" data-t="' + p.id + '">Ask camera</button>') +
              (p.hand ? '<button type="button" class="mt-mini" data-host-act="lower-hand" data-t="' + p.id + '">Lower hand</button>' : '') +
              (p.sharing ? '<button type="button" class="mt-mini" data-host-act="stop-share" data-t="' + p.id + '">Stop share</button>' : '') +
              '<button type="button" class="mt-mini" data-host-act="spotlight" data-t="' + p.id + '">' + icon('spotlight') + 'Spotlight</button>' +
              (S.host ? (p.cohost
                ? '<button type="button" class="mt-mini" data-host-act="uncohost" data-t="' + p.id + '">Remove co-host</button>'
                : '<button type="button" class="mt-mini" data-host-act="cohost" data-t="' + p.id + '">' + icon('star') + 'Co-host</button>') +
                '<button type="button" class="mt-mini" data-host-act="make-host" data-t="' + p.id + '">' + icon('crown') + 'Make host</button>' : '') +
              '<button type="button" class="mt-mini danger" data-host-act="remove" data-t="' + p.id + '">Remove</button></div>';
          }
          return '<div class="mt-person-wrap"><div class="mt-person' + (p.speaking && !p.muted ? ' speaking' : '') + '">' +
            '<span class="mt-person-av">' + esc(initials(p.name)) + '</span>' +
            '<span class="mt-person-name">' + esc(p.name) + (p.id === S.pid ? ' (You)' : '') +
              '<small>' + role + '</small></span>' +
            '<span class="mt-person-icons">' + (p.hand ? icon('hand') : '') + icon(p.muted ? 'mic-off' : 'mic') + icon(p.camera ? 'video' : 'video-off') + (p.sharing ? icon('screen') : '') + '</span>' +
          '</div>' + acts + '</div>';
        }).join('') + '</div>' +
        '<button type="button" class="mt-btn" id="mtInvite2">' + icon('link') + 'Copy invite</button>';
      var aa = $('#mtAdmitAll'); if (aa) aa.onclick = function () { hostAction('admit-all'); };
      $('#mtInvite2').onclick = copyInvite;
      panel.querySelectorAll('[data-host-act]').forEach(function (b) {
        b.onclick = function () {
          var a = b.getAttribute('data-host-act'), t = b.getAttribute('data-t');
          if (a === 'remove' && !confirm('Remove this participant?')) return;
          if (a === 'make-host' && !confirm('Make them the host? You become co-host.')) return;
          hostAction(a, t).then(function (r) { if (r.ok) toast('Done'); });
        };
      });
    } else if (S.panel === 'host') {
      var tog = function (act, on, ic, label, sub) {
        return '<button type="button" class="mt-host-row" data-host-tog="' + act + '"><span class="mt-host-ic">' + icon(ic) + '</span><span class="mt-host-tx"><b>' + label + '</b><small>' + sub + '</small></span><em class="mt-switch' + (on ? ' on' : '') + '"></em></button>';
      };
      var actBtn = function (act, ic, label) {
        return '<button type="button" class="mt-host-act" data-host-do="' + act + '">' + icon(ic) + label + '</button>';
      };
      panel.innerHTML = head(icon('crown') + 'Host panel') + '<div class="mt-host">' +
        '<div class="mt-host-sec"><h4>' + icon('megaphone') + 'Announcement</h4>' +
        '<div class="mt-host-inline"><input id="mtAnnounceIn" class="mt-in" placeholder="Message for everyone…" maxlength="300" value="' + esc(m.announcement || '') + '">' +
        '<button type="button" class="mt-btn mt-btn-primary" id="mtAnnounceGo">Show</button></div>' +
        (m.announcement ? '<button type="button" class="mt-mini" id="mtAnnounceClear">Clear announcement</button>' : '') + '</div>' +
        '<div class="mt-host-sec"><h4>' + icon('edit') + 'Meeting title</h4>' +
        '<div class="mt-host-inline"><input id="mtRenameIn" class="mt-in" maxlength="80" value="' + esc(m.title || '') + '">' +
        '<button type="button" class="mt-btn" id="mtRenameGo">Rename</button></div></div>' +
        '<div class="mt-host-sec"><h4>' + icon('clock') + 'Countdown timer</h4><div class="mt-host-grid">' +
        [1, 5, 10, 15].map(function (n) { return '<button type="button" class="mt-host-act" data-timer="' + n + '">' + n + ' min</button>'; }).join('') +
        (m.timerEndsAt ? '<button type="button" class="mt-host-act danger" id="mtTimerClear">Stop timer</button>' : '') + '</div></div>' +
        '<div class="mt-host-sec"><h4>' + icon('shield') + 'Permissions</h4>' +
        tog(m.locked ? 'unlock' : 'lock', !!m.locked, 'lock', 'Lock meeting', 'No one new can join') +
        tog(m.waitingRoom ? 'waiting-off' : 'waiting-on', !!m.waitingRoom, 'door', 'Waiting room', 'Approve joiners one by one') +
        tog(m.chatMuted ? 'chat-unmute' : 'chat-mute', !!m.chatMuted, 'chat', 'Mute chat', 'Only host & co-hosts can chat') +
        tog(m.allowShare === false ? 'share-on' : 'share-off', m.allowShare !== false, 'screen', 'Participants can share screen', 'Off = host only') +
        tog(m.allowReactions === false ? 'reactions-on' : 'reactions-off', m.allowReactions !== false, 'smile', 'Reactions', 'Reactions for everyone') +
        '</div>' +
        '<div class="mt-host-sec"><h4>' + icon('zap') + 'Quick actions</h4><div class="mt-host-grid">' +
        actBtn('mute-all', 'mic-off', 'Mute everyone') +
        actBtn('lower-all-hands', 'hand', 'Lower all hands') +
        actBtn('spotlight-clear', 'spotlight', 'Clear spotlight') +
        actBtn('clear-chat', 'clear', 'Clear chat') +
        actBtn('admit-all', 'check', 'Admit all waiting') +
        '</div></div>' +
        (S.host ? '<div class="mt-host-sec"><button type="button" class="mt-btn mt-host-end" id="mtHostEnd">' + icon('end') + 'End meeting for everyone</button></div>' : '') +
        '<p class="mt-muted mt-small">Per-person: Participants: Mute / Ask unmute / Camera off / Spotlight / Co-host / Make host / Remove.</p>' +
        '</div>';
      $('#mtAnnounceGo').onclick = function () { hostAction('announce', null, { text: $('#mtAnnounceIn').value }).then(function(){ toast('Announcement shown'); }); };
      var ac = $('#mtAnnounceClear'); if (ac) ac.onclick = function () { hostAction('clear-announce'); };
      $('#mtRenameGo').onclick = function () { hostAction('rename', null, { title: $('#mtRenameIn').value }).then(function(){ toast('Renamed'); }); };
      panel.querySelectorAll('[data-timer]').forEach(function (b) {
        b.onclick = function () { hostAction('timer', null, { minutes: Number(b.getAttribute('data-timer')), label: 'Timer' }); };
      });
      var tc = $('#mtTimerClear'); if (tc) tc.onclick = function () { hostAction('timer-clear'); };
      panel.querySelectorAll('[data-host-tog],[data-host-do]').forEach(function (b) {
        b.onclick = function () {
          var a = b.getAttribute('data-host-tog') || b.getAttribute('data-host-do');
          if (a === 'clear-chat' && !confirm('Clear chat for everyone?')) return;
          hostAction(a);
        };
      });
      var he = $('#mtHostEnd'); if (he) he.onclick = async function () {
        if (confirm('End meeting for everyone?')) { await hostAction('end'); leave(true, true); }
      };
    } else if (S.panel === 'chat') {
      panel.innerHTML = head('Chat') +
        '<div class="mt-chat" id="mtChatList">' + m.chat.map(chatHtml).join('') + '</div>' +
        (m.chatMuted && !isMod()
          ? '<p class="mt-muted" style="padding:12px 16px">' + icon('mic-off') + ' Chat is muted by the host.</p>'
          : '<form class="mt-chat-form" id="mtChatForm"><input id="mtChatIn" placeholder="Message everyone…" maxlength="2000" autocomplete="off">' +
            '<button type="submit" class="mt-btn mt-btn-primary">Send</button></form>');
      var list = $('#mtChatList'); list.scrollTop = list.scrollHeight;
      var cf = $('#mtChatForm'); if (cf) cf.onsubmit = function (e) {
        e.preventDefault();
        var text = $('#mtChatIn').value.trim(); if (!text) return;
        $('#mtChatIn').value = '';
        api('/api/meetings/chat', { code: S.code, pid: S.pid, text: text }).then(function(r){ if(!r.ok) toast(r.error||'Chat failed'); });
      };
    } else if (S.panel === 'transcript') {
      panel.innerHTML = head('Transcript') +
        '<div class="mt-transcript" id="mtTranscriptList">' +
          (m.transcript.length ? m.transcript.map(function (l) {
            return '<p><b>' + esc(l.name) + ':</b> ' + esc(l.text) + '</p>';
          }).join('') : '<p class="mt-muted">No transcript yet. Turn on CC captions and speak.</p>') +
        '</div><div class="mt-summary" id="mtSummary"></div>' +
        '<div class="mt-panel-btns"><button type="button" class="mt-btn mt-btn-primary" id="mtAiSummary">' + icon('sparkles') + 'AI summary</button>' +
        '<button type="button" class="mt-btn" id="mtDlTranscript">' + icon('download') + 'Transcript</button></div>';
      $('#mtAiSummary').onclick = async function () {
        this.disabled = true; this.textContent = 'Summarizing…';
        var r = await api('/api/meetings/summary', { code: S.code, pid: S.pid });
        $('#mtSummary').innerHTML = '<h4>AI summary</h4><pre>' + esc(r.summary || 'No summary') + '</pre>';
        this.disabled = false; this.innerHTML = icon('sparkles') + 'AI summary';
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
      panel.querySelectorAll('[data-close-poll]').forEach(function (b) {
        b.onclick = function () { hostAction('close-poll', b.getAttribute('data-close-poll')); };
      });
      $('#mtPollForm').onsubmit = function (e) {
        e.preventDefault();
        api('/api/meetings/poll', {
          code: S.code, pid: S.pid, question: $('#mtPollQ').value,
          options: [$('#mtPollA').value, $('#mtPollB').value, $('#mtPollC').value].filter(Boolean)
        }).then(function (r) { if (!r.ok) toast(r.error || 'Poll failed'); });
      };
    } else if (S.panel === 'settings') {
      panel.innerHTML = head(icon('settings') + 'Settings') + '<div class="mt-settings-body" id="mtSettingsBody"><p class="mt-muted" style="padding:0 16px">Loading devices…</p></div>';
      renderSettings();
    } else if (S.panel === 'board') {
      panel.innerHTML = head(icon('palette') + 'Whiteboard — everyone can draw') +
        '<div class="mt-board-tools"><input type="color" id="mtBoardColor" value="#22c55e">' +
        '<input type="range" id="mtBoardSize" min="2" max="18" value="5">' +
        (isMod() ? '<button type="button" class="mt-mini" id="mtBoardClear">Clear (host)</button>' : '') +
        '<button type="button" class="mt-mini" id="mtBoardDl">' + icon('download') + 'PNG</button></div>' +
        '<canvas id="mtBoardCanvas" width="900" height="620"></canvas><p class="mt-muted mt-small" style="padding:0 16px">Draw with mouse or finger — live for everyone.</p>';
      setupBoard();
    } else if (S.panel === 'notes') {
      panel.innerHTML = head(icon('notes') + 'Shared notes') +
        '<textarea id="mtNotes" class="mt-notes" placeholder="Type together… everyone sees it live.">' + esc(S.notes || (m.notes || '')) + '</textarea>' +
        '<div class="mt-panel-btns"><button type="button" class="mt-btn" id="mtNotesDl">' + icon('download') + 'Download notes</button></div>';
      var nt = $('#mtNotes'), deb = null;
      nt.oninput = function () { S.notes = nt.value; clearTimeout(deb); deb = setTimeout(function () {
        api('/api/meetings/notes', { code: S.code, pid: S.pid, notes: nt.value }); }, 350); };
      $('#mtNotesDl').onclick = function () {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([nt.value], { type: 'text/plain' }));
        a.download = 'meeting-notes-' + S.code + '.txt'; a.click(); };
    }
    var x = $('#mtPanelX'); if (x) x.onclick = function () { togglePanel(S.panel); };
  }
  function drawStroke(ctx, cv, st) {
    if (!st || !st.points || st.points.length < 2) return;
    ctx.strokeStyle = st.color; ctx.lineWidth = st.size; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    st.points.forEach(function (pt, i) { var x = pt[0] * cv.width, y = pt[1] * cv.height; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
  }
  function setupBoard() {
    var cv = $('#mtBoardCanvas'); if (!cv) return;
    var ctx = cv.getContext('2d');
    ctx.fillStyle = '#101410'; ctx.fillRect(0, 0, cv.width, cv.height);
    (S.board || []).forEach(function (st) { drawStroke(ctx, cv, st); });
    var drawing = false, cur = null;
    var pos = function (e) { var r = cv.getBoundingClientRect();
      return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
    cv.onpointerdown = function (e) { drawing = true; cv.setPointerCapture(e.pointerId);
      cur = { color: $('#mtBoardColor').value, size: Number($('#mtBoardSize').value), points: [pos(e)] }; };
    cv.onpointermove = function (e) { if (!drawing || !cur) return; cur.points.push(pos(e));
      drawStroke(ctx, cv, { color: cur.color, size: cur.size, points: cur.points.slice(-2) }); };
    cv.onpointerup = function () { if (!drawing) return; drawing = false;
      if (cur && cur.points.length > 1) { S.board.push(cur); api('/api/meetings/board', { code: S.code, pid: S.pid, stroke: cur }); } cur = null; };
    var bc = $('#mtBoardClear'); if (bc) bc.onclick = function () { S.board = []; ctx.fillStyle = '#101410'; ctx.fillRect(0, 0, cv.width, cv.height);
      api('/api/meetings/board', { code: S.code, pid: S.pid, clear: true }); };
    $('#mtBoardDl').onclick = function () { var a = document.createElement('a'); a.href = cv.toDataURL('image/png');
      a.download = 'whiteboard-' + S.code + '.png'; a.click(); };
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
          '<span>' + esc(o.text) + (mine ? icon('check') : '') + '</span><em>' + pct + '%</em>' +
          '<i style="width:' + pct + '%"></i></button>';
      }).join('') +
      (poll.closed ? '<small>Closed</small>' : (isMod() ? '<button type="button" class="mt-mini" data-close-poll="' + poll.id + '">Close poll</button>' : '')) +
      '</div>';
  }

  /* ---------------- events / leave ---------------- */
  function connectEvents() {
    if (S.es) S.es.close();
    var es = new EventSource('/api/meetings/events?code=' + encodeURIComponent(S.code) + '&pid=' + encodeURIComponent(S.pid));
    S.es = es;
    var on = function (name, fn) { es.addEventListener(name, function (e) { try { fn(JSON.parse(e.data)); } catch (err) {} }); };
    on('hello', function (d) { if ('image' in d) S.image = d.image; if(d.meeting){S.board=d.meeting.board||[];S.notes=d.meeting.notes||'';} applyMeeting(d.meeting); });
    on('image', function (d) {
      var had = !!S.image;
      S.image = d.image || null;
      if (S.view === 'room') { renderTiles(); renderToolbar(); }
      if (S.image && S.image.by !== S.pid) toast('' + (d.byName || 'Host') + ' shared an image');
      else if (!S.image && had && !S.host) toast('Image closed');
    });
    on('meeting', function (d) { applyMeeting(d.meeting); });
    on('participant-joined', function (d) {
      applyMeeting(d.meeting); toast(d.participant.name + ' joined');
    });
    on('waiting', function (d) { applyMeeting(d.meeting); if (isMod()) toast(d.participant.name + ' is waiting to join'); });
    on('participant-left', function (d) { closePeer(d.pid); applyMeeting(d.meeting); });
    on('participant-state', function (d) {
      var p = d.participant;
      if (p.id === S.pid) {
        // host may have muted me
        if (p.muted && !S.muted) { S.muted = true; applyLocalTracks(); renderToolbar(); toast('The host muted you'); }
        if (!p.hand && S.hand) { S.hand = false; renderToolbar(); }
        if (!p.camera && S.camera) { S.camera = false; applyLocalTracks(); renderToolbar(); renderTiles(); }
        return;
      }
      S.participants.set(p.id, p); renderTiles(); if (S.panel === 'people') renderPanel();
    });
    on('signal', function (d) { onSignal(d.from, d.data); });
    on('chat', function (d) {
      if (S.meeting) S.meeting.chat.push(d.message);
      if (S.panel !== 'chat' && d.message.from !== S.pid) { S.unreadChat++; renderToolbar(); toast('' + d.message.name + ': ' + d.message.text.slice(0, 60)); }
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
        if (i >= 0) S.meeting.polls[i] = d.poll; else { S.meeting.polls.push(d.poll); toast('New poll: ' + d.poll.question); }
      }
      if (S.panel === 'polls') renderPanel();
    });
    on('board', function (d) { if (d.from === S.pid) return;
      if (d.clear) S.board = []; else if (d.stroke) S.board.push(d.stroke);
      if (S.panel === 'board') renderPanel(); else toast('Someone is drawing on the whiteboard'); });
    on('notes', function (d) { if (d.from === S.pid) return; S.notes = d.notes;
      var nt = $('#mtNotes'); if (nt && document.activeElement !== nt) nt.value = d.notes; });
    on('host-request', function (d) {
      if (d.kind === 'ask-unmute') toast('' + d.by + ' asks you to unmute');
      else if (d.kind === 'ask-camera') toast('' + d.by + ' asks you to turn camera on');
      else if (d.kind === 'camera-off') { if (S.camera) toggleCamera(); toast('' + d.by + ' turned your camera off'); }
      else if (d.kind === 'stop-share') { if (S.sharing) stopShare(); toast('' + d.by + ' stopped your screen share'); }
      else if (d.kind === 'made-host') toast('You are now the host');
    });
    on('removed', function () { toast('You were removed from the meeting'); leave(true, true); });
    on('ended', function () { toast('The host ended the meeting'); leave(true, true); });
  }
  function leave(silent, skipApi) {
    if (!skipApi && S.pid) api('/api/meetings/leave', { code: S.code, pid: S.pid });
    if (S.es) { S.es.close(); S.es = null; }
    [...S.peers.keys()].forEach(closePeer);
    document.querySelectorAll('[data-audio-pid]').forEach(function (a) {
      try { a.pause(); } catch (e) {} a.srcObject = null; a.remove();
    });
    stopKeepWorker(); releaseWakeLock();
    if (S.layoutObserver) { S.layoutObserver.disconnect(); S.layoutObserver = null; }
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(function () {});
    try { if (navigator.mediaSession) navigator.mediaSession.playbackState = 'none'; } catch (e) {}
    S.filterSuspended = false; S.hiddenAt = 0;
    clearInterval(S.timer); clearInterval(S.speakTimer);
    if (S.captions) { S.captions = false; S.recognitionActive = false; try { S.recognition.stop(); } catch (e) {} }
    if (S.recording) { try { S.recorder.stop(); } catch (e) {} }
    stopShareSilent(); stopFilter();
    if (S.localStream) { S.localStream.getTracks().forEach(function (t) { t.stop(); }); S.localStream = null; }
    S.localAnalyser = null; S.pid = ''; S.meeting = null; S.participants = new Map();
    S.panel = null; S.pinned = null; S.spotlight = false; S.host = false; S.cohost = false; S.lastSpotlight = undefined; S.hand = false; S.speaking = false; S.image = null;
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
