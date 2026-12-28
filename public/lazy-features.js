/* Lokizenith lazy features: heavy optional screens load on first use, not on
   every visit. Meetings / Science AI / Power Hub / Enterprise / Admin used to
   ship ~740KB of JS+CSS in the initial page even for a plain chat visit.
   Each feature keeps its exact files and versioned URLs; this loader only
   changes WHEN they download. Stubs expose open() so existing callers
   (More tiles, profile menu, Admin button) work unchanged: the first call
   loads the real files, then forwards to the real open(). */
(function () {
  'use strict';
  if (window.LZLazy) return;

  var FEATURES = {
    meetings:   { global: 'LZMeetings',   css: ['/meetings.css?v=8'],   js: ['/meetings.js?v=7'] },
    science:    { global: 'LZScience',    css: ['/science-ai.css?v=1'], js: ['/science-ai.js?v=1'] },
    power:      { global: 'LZPower',      css: ['/power-hub.css?v=2'],  js: ['/power-hub.js?v=2'] },
    enterprise: { global: 'LZEnterprise', css: ['/enterprise.css?v=12'], js: ['/enterprise.js?v=12'] },
    admin: {
      global: 'LZAdmin2',
      css: ['/admin-v2.css?v=4', '/admin-batch.css?v=2', '/admin-ai.css?v=2', '/admin-bui18.css?v=2', '/admin-email-ai.css?v=2'],
      // Order matters: tab registrars must run before admin-v2.js.
      js: ['/admin-live.js?v=perf1', '/admin-bui18.js?v=2', '/admin-email-ai.js?v=4', '/rd41-admin.js?v=ultron-gh1', '/admin-v2.js?v=8', '/admin-batch.js?v=3', '/admin-ai.js?v=2']
    }
  };
  var pending = {};

  function loadCss(href) {
    return new Promise(function (resolve) {
      if (document.querySelector('link[href="' + href + '"]')) return resolve();
      var l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = href;
      l.onload = resolve; l.onerror = resolve; // a missing sheet must not block the screen
      document.head.appendChild(l);
    });
  }
  function loadJs(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.async = false;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Failed to load ' + src)); };
      document.body.appendChild(s);
    });
  }

  function load(name) {
    var f = FEATURES[name];
    if (!f) return Promise.reject(new Error('Unknown feature ' + name));
    if (pending[name]) return pending[name];
    // The real scripts guard on their global (if (window.LZMeetings) return),
    // so the stub must go before the real file executes.
    if (window[f.global] && window[f.global].__lzStub) delete window[f.global];
    pending[name] = Promise.all(f.css.map(loadCss))
      .then(function () { return f.js.reduce(function (p, src) { return p.then(function () { return loadJs(src); }); }, Promise.resolve()); })
      .then(function () { return window[f.global]; })
      .catch(function (e) { delete pending[name]; installStub(name); throw e; });
    return pending[name];
  }

  function installStub(name) {
    var f = FEATURES[name];
    if (window[f.global] && !window[f.global].__lzStub) return;
    var stub = {
      __lzStub: true,
      open: function () {
        var args = arguments;
        return load(name).then(function (real) {
          if (real && typeof real.open === 'function') return real.open.apply(real, args);
        });
      },
      close: function () {}
    };
    window[f.global] = stub;
  }

  ['meetings', 'science', 'power', 'enterprise'].forEach(installStub);

  // Admin: take over the first Admin-button click, load the bundle, then open.
  // Later clicks are handled by admin-v2.js itself.
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('#adminPanelBtn');
    if (!b || window.__lzAdmClassic || (window.LZAdmin2 && !window.LZAdmin2.__lzStub)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    load('admin').then(function (real) {
      if (real && typeof real.open === 'function') real.open();
      if (window.LZAdminLive) setTimeout(function () { try { window.LZAdminLive.start(); } catch (_) {} }, 400);
    }).catch(function () { /* classic handler stays reachable on next click */ });
  }, true);

  // Deep links load their feature right away; the feature script itself
  // reads the query param and opens (meet / science / power).
  try {
    var q = new URLSearchParams(location.search);
    if (q.get('meet')) load('meetings').catch(function () {});
    if (q.get('science')) load('science').catch(function () {});
    if (q.get('power')) load('power').catch(function () {});
    if (q.get('enterprise')) load('enterprise').then(function (r) { if (r && r.open) r.open(); }).catch(function () {});
  } catch (_) {}

  // Warm a feature when its More tile is hovered/focused, so the click feels
  // instant without paying the download on every visit.
  var TILE_FEATURE = { 'Meetings': 'meetings', 'Science AI': 'science', 'Power Hub': 'power', 'Admin Panel': 'admin' };
  function warm(e) {
    var t = e.target && e.target.closest && e.target.closest('.rd-tile');
    if (!t) return;
    var name = TILE_FEATURE[(t.querySelector('b') || {}).textContent];
    if (name) load(name).catch(function () {});
  }
  document.addEventListener('pointerover', warm, true);
  document.addEventListener('focusin', warm, true);

  window.LZLazy = { load: load };
})();
