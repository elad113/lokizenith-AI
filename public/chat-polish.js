/* chat-polish.js — BUI-6. Tiny helpers; no dependency on app internals. */
(function(){
  'use strict';
  // the page must never scroll by itself (iOS keyboard/focus used to shove the top bar up)
  function pin(){ const se = document.scrollingElement; if (se && se.scrollTop) se.scrollTop = 0; if (document.body.scrollTop) document.body.scrollTop = 0; }
  addEventListener('scroll', pin, true);
  document.addEventListener('focusin', () => setTimeout(pin, 50));
  if (window.visualViewport) visualViewport.addEventListener('resize', pin);
})();
