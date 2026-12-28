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
    meetings:   { global: 'LZMeetings',   css: ['/meetings.css?v=9'],   js: ['/meetings.js?v=9'] },
    science:    { global: 'LZScience',    css: ['/science-ai.css?v=1'], js: ['/science-ai.js?v=2'] },
    power:      { global: 'LZPower',      css: ['/power-hub.css?v=3'],  js: ['/power-hub.js?v=4'] },
    enterprise: { global: 'LZEnterprise', css: ['/enterprise.css?v=14'], js: ['/enterprise.js?v=14'] },
    admin: {
      global: 'LZAdmin2',
      css: ['/admin-v2.css?v=4', '/admin-batch.css?v=2', '/admin-ai.css?v=2', '/admin-bui18.css?v=2', '/admin-email-ai.css?v=2'],
      // Order matters: tab registrars must run before admin-v2.js.
      js: ['/admin-live.js?v=perf1', '/admin-bui18.js?v=2', '/admin-email-ai.js?v=4', '/rd41-admin.js?v=ultron-gh1', '/admin-v2.js?v=9', '/admin-batch.js?v=3', '/admin-ai.js?v=2']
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
    // Keep the stub installed while loading: a click during the download
    // (e.g. right after hover-warming) must queue on the pending load, not
    // hit an undefined global and silently do nothing. Real scripts guard
    // with !window.<global>.__lzStub and overwrite the stub when they run.
    pending[name] = Promise.all(f.css.map(loadCss))
      .then(function () { return f.js.reduce(function (p, src) { return p.then(function () { return loadJs(src); }); }, Promise.resolve()); })
      .then(function () { return window[f.global]; })
      .catch(function (e) { delete pending[name]; installStub(name); throw e; });
    return pending[name];
  }

  var LABELS = { enterprise: 'Enterprise', meetings: 'Meetings', science: 'Science AI', power: 'Power Hub', admin: 'Admin' };
  function showLoading(name) {
    hideLoading();
    var o = document.createElement('div');
    o.id = 'lzLazyLoading';
    o.setAttribute('role', 'status');
    o.innerHTML = '<div style="text-align:center"><div class="lz-lazy-spin"></div><b>' + (LABELS[name] || name) + '</b><small>Loading…</small></div>';
    o.style.cssText = 'position:fixed;inset:0;z-index:9998;background:#030305;color:#fff;display:grid;place-items:center;font-family:Inter,system-ui,sans-serif';
    var st = document.createElement('style');
    st.id = 'lzLazyLoadingStyle';
    st.textContent = '.lz-lazy-spin{width:44px;height:44px;margin:0 auto 16px;border-radius:50%;border:3px solid #ffffff2a;border-top-color:#fff;animation:lzLazySpin .7s linear infinite}@keyframes lzLazySpin{to{transform:rotate(360deg)}}#lzLazyLoading b{display:block;font-size:22px}#lzLazyLoading small{display:block;color:#aaa;margin-top:6px}';
    document.head.appendChild(st);
    document.body.appendChild(o);
  }
  function hideLoading() {
    var o = document.getElementById('lzLazyLoading'); if (o) o.remove();
    var st = document.getElementById('lzLazyLoadingStyle'); if (st) st.remove();
  }

  function installStub(name) {
    var f = FEATURES[name];
    if (window[f.global] && !window[f.global].__lzStub) return;
    var stub = {
      __lzStub: true,
      open: function () {
        var args = arguments;
        showLoading(name);
        return load(name).then(function (real) {
          hideLoading();
          if (real && typeof real.open === 'function') return real.open.apply(real, args);
        }).catch(function (e) { hideLoading(); throw e; });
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
  function warmEnterprise(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#rdAvatar') || t.closest('#rdProfMenu')) load('enterprise').catch(function () {});
  }
  document.addEventListener('pointerover', warmEnterprise, true);
  document.addEventListener('focusin', warmEnterprise, true);
  document.addEventListener('pointerover', warm, true);
  document.addEventListener('focusin', warm, true);

  window.LZLazy = { load: load };
})();
