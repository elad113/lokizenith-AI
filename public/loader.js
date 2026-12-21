/* BUI-13: boot + post-signup loader. 1.5s build-the-logo; skippable once the app is ready; reduced-motion safe. */
(function(){
  'use strict';
  var DURATION = 1500;
  var FADE = 420;
  var REDUCE_MS = 280;
  var root = document.getElementById('lzBoot');
  var reduce = false;
  try { reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}
  var params = {};
  try { params = Object.fromEntries(new URLSearchParams(location.search).entries()); } catch (e) {}
  var hold = params.lzboot === 'hold' || params.lzboot === '1';
  var skipBoot = true; /* t238u: no boot gate on open or login */
  var ready = false;
  var dismissed = false;
  var started = (window.performance && performance.now) ? performance.now() : Date.now();
  var hideTimer = 0;

  function now(){ return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function minMs(){ return reduce ? REDUCE_MS : DURATION; }

  function markReady(){
    ready = true;
    if (root) root.classList.add('is-ready');
    schedule();
  }
  function schedule(){
    if (dismissed || hold || skipBoot) return;
    if (!ready) return;
    var wait = Math.max(0, minMs() - (now() - started));
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, wait);
  }
  function hide(force){
    if (dismissed) return;
    if (!force && !ready) return;
    if (!force && hold) return;
    dismissed = true;
    clearTimeout(hideTimer);
    var html = document.documentElement;
    html.classList.remove('lz-booting');
    if (!root) return;
    root.classList.add('lz-boot-out');
    root.setAttribute('aria-busy', 'false');
    root.removeAttribute('aria-live');
    setTimeout(function(){
      root.hidden = true;
      root.classList.remove('lz-boot-out', 'is-ready', 'lz-boot-seek');
    }, reduce ? 250 : FADE);
  }
  function show(reason){
    if (skipBoot) return; /* t238u-show */
    if (!root) return;
    dismissed = false;
    ready = true;
    started = now();
    clearTimeout(hideTimer);
    root.hidden = false;
    root.classList.remove('lz-boot-out', 'lz-boot-seek', 'is-ready');
    root.setAttribute('aria-busy', 'true');
    root.setAttribute('aria-label', reason === 'signup' ? 'Welcome to Lokizenith AI' : 'Lokizenith AI is loading');
    document.documentElement.classList.add('lz-booting');
    /* Restart CSS animations */
    var clone = root.cloneNode(true);
    root.parentNode.replaceChild(clone, root);
    root = clone;
    bind(root);
    root.classList.add('is-ready');
    schedule();
  }
  function seek(ms){
    if (skipBoot) return;
    if (!root) return;
    hold = true;
    dismissed = false;
    root.hidden = false;
    document.documentElement.classList.add('lz-booting');
    root.classList.remove('lz-boot-out', 'is-ready');
    root.style.setProperty('--lz-boot-seek', (-Math.max(0, Number(ms) || 0)) + 'ms');
    root.classList.add('lz-boot-reset');
    root.classList.remove('lz-boot-seek');
    void root.offsetWidth;
    root.classList.remove('lz-boot-reset');
    root.classList.add('lz-boot-seek');
  }
  function bind(el){
    if (!el || el._lzBound) return;
    el._lzBound = true;
    el.addEventListener('click', function(){ if (ready) hide(true); });
    el.addEventListener('keydown', function(e){
      if (!ready) return;
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape'){ e.preventDefault(); hide(true); }
    });
  }

  window.LZLoader = { ready: markReady, play: show, dismiss: function(){ hide(true); }, seek: seek, isReady: function(){ return ready; } };

  if (skipBoot){
    dismissed = true;
    document.documentElement.classList.remove('lz-booting');
    if (root) root.hidden = true;
    return;
  }
  if (params.lzbootAt){ seek(Number(params.lzbootAt) || 0); }
  if (root) bind(root);
  if (document.readyState === 'complete' || document.readyState === 'interactive') markReady();
  else document.addEventListener('DOMContentLoaded', markReady);
  window.addEventListener('load', markReady);
})();
