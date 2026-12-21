/* Prompt ghost-text autocomplete (RD41 black/gray/white).
 * Attaches to the main chat prompt textarea(s) without editing app.js / rd41.js.
 * Selectors (in order): #prompt, #lc2In, form.composer textarea, textarea[data-ghost]
 * Shows a weaker gray completion inline after the typed text (mirror overlay).
 * Tab or ArrowRight (at end of text) accepts, Esc dismisses. Never blocks typing.
 * Local, context-aware predictions (English + Hebrew). Optional debounced fetch:
 * set window.PromptGhost.config.endpoint = '/api/...' (POST {prefix} -> {suggestion});
 * there is no suggest endpoint on the server today, so it stays off by default and
 * the local predictor is the fallback. Works RTL and LTR. Auto-inits. */
(function () {
  'use strict';
  var SELECTORS = ['#prompt', '#lc2In', 'form.composer textarea', 'textarea[data-ghost]'];
  var config = { endpoint: null, debounceMs: 450, minChars: 1, learn: true };

  /* ---------------- local prediction corpus ---------------- */
  var PHRASES = [
    // general English
    'explain this to me step by step', 'explain like I am five', 'write a summary of',
    'summarize the following text', 'translate this to Hebrew', 'translate this to English',
    'give me ideas for', 'help me plan', 'make a list of', 'what are the pros and cons of',
    'how does this work', 'why does this happen', 'compare these two options',
    'write an email about', 'write a polite email to', 'fix the grammar in this text',
    'make this shorter and clearer', 'continue writing', 'tell me a story about',
    'what should I do next', 'give me a step-by-step plan for', 'brainstorm names for',
    // code
    'write code that', 'write a function that', 'write a Python script that',
    'write a JavaScript function that', 'build a website for', 'build an app that',
    'fix this bug in my code', 'explain this code', 'refactor this code',
    'add tests for this code', 'make a landing page for', 'create a game where',
    'write an LSL script that', 'debug this error', 'optimize this code for speed',
    // image / site
    'create an image of', 'generate an image of', 'draw a picture of',
    'make a website for my business', 'build a site with a hero section and pricing',
    'design a logo for', 'make a poster for',
    // Hebrew
    'תסביר לי את זה צעד אחר צעד', 'תסביר לי בפשטות', 'תכתוב לי סיכום של',
    'תתרגם את זה לעברית', 'תתרגם את זה לאנגלית', 'תן לי רעיונות ל',
    'תעזור לי לתכנן', 'תעשה לי רשימה של', 'מה היתרונות והחסרונות של',
    'איך זה עובד', 'למה זה קורה', 'תכתוב לי מייל על', 'תתקן את הניסוח של הטקסט הזה',
    'תקצר את זה ותעשה את זה ברור יותר', 'תמשיך לכתוב', 'תספר לי סיפור על',
    'מה כדאי לי לעשות עכשיו', 'תן לי תוכנית צעד אחר צעד ל', 'תחשוב על שמות ל',
    'תכתוב קוד ש', 'תכתוב פונקציה ש', 'תכתוב סקריפט בפייתון ש',
    'תבנה אתר ל', 'תבנה אפליקציה ש', 'תתקן את הבאג בקוד שלי', 'תסביר את הקוד הזה',
    'תיצור תמונה של', 'תצייר תמונה של', 'תעשה אתר לעסק שלי', 'תעצב לוגו ל',
    'שלום, מה שלומך', 'תודה רבה', 'אפשר בבקשה', 'בבקשה תעזור לי עם'
  ];
  // context continuations: when the text contains a key, prefer its completions
  var CONTEXT = [
    { k: /(code|function|script|bug|קוד|פונקציה|באג)/i, add: [' and explain how it works', ' with comments', ' step by step', ' עם הסבר איך זה עובד'] },
    { k: /(image|picture|draw|תמונה|תצייר|ציור)/i, add: [' in a cinematic style', ' with dramatic lighting', ' בסגנון קולנועי', ', high detail'] },
    { k: /(website|site|landing|אתר)/i, add: [' with a hero section, features and pricing', ' that looks modern and clean', ' עם עמוד בית, מחירים וטופס יצירת קשר'] },
    { k: /(email|מייל)/i, add: [' in a polite and professional tone', ' בנימה מנומסת ומקצועית'] },
    { k: /(story|סיפור)/i, add: [' with a surprising ending', ' עם סוף מפתיע'] }
  ];

  function learned() {
    if (!config.learn) return [];
    try { return JSON.parse(localStorage.getItem('lz.ghost.learned') || '[]'); } catch (_) { return []; }
  }
  function learn(text) {
    if (!config.learn || !text || text.trim().length < 8) return;
    try {
      var list = learned().filter(function (x) { return x !== text; });
      list.unshift(text.slice(0, 200));
      localStorage.setItem('lz.ghost.learned', JSON.stringify(list.slice(0, 60)));
    } catch (_) {}
  }


  /* Realtime fallback: complete the partial word, then predict the next word(s),
     so a fresh suggestion exists after EVERY keystroke, not only for known phrases. */
  var WORDS = ('write create generate build make explain summarize translate describe design develop fix debug refactor optimize ' +
    'python javascript typescript function script code website application game image picture story email poem song list plan ideas ' +
    'dragon castle robot house car city forest ocean mountain space wizard hero princess monster animal flower tree river sunset ' +
    'cinematic realistic detailed beautiful modern professional simple advanced complete step example tutorial guide analysis ' +
    'please help give show tell compare calculate convert check improve continue finish start add remove change update ' +
    'the a an and or with without for from into about between using based step-by-step ' +
    'flying swimming running jumping dancing singing playing working building creating writing reading cooking driving sleeping dreaming glowing shining sparkling magical golden silver crystal rainbow unicorn phoenix kingdom village island beach desert jungle volcano waterfall galaxy planet rocket spaceship superhero adventure mystery treasure pirate ninja samurai knight queen prince android cyborg over under above below through across behind').split(' ');
  var NEXT = {
    write:' a ', create:' a ', generate:' a ', build:' a ', make:' a ', design:' a ', draw:' a ',
    explain:' how ', describe:' the ', summarize:' the ', translate:' this to ', fix:' the ', debug:' this ',
    a:' detailed ', an:' amazing ', the:' best ', my:' project ', this:' step by step', that:' works well',
    image:' of a ', picture:' of a ', story:' about a ', email:' about ', code:' that ', function:' that ',
    script:' that ', website:' for ', app:' that ', game:' where ', list:' of ', plan:' for ', ideas:' for ',
    python:' script that ', javascript:' function that ', please:' help me ', help:' me ', give:' me ',
    show:' me ', tell:' me ', how:' does this work', what:' is the best way to ', why:' does this happen',
    'תכתוב':' לי ', 'תיצור':' תמונה של ', 'תבנה':' אתר ל', 'תסביר':' לי ', 'תעשה':' לי ', 'תן':' לי ',
    'תספר':' לי סיפור על ', 'תצייר':' תמונה של ', 'איך':' זה עובד', 'מה':' כדאי לי לעשות', 'לי':' בבקשה ',
    'של':' ', 'את':' זה ', 'עם':' הסבר מפורט', 'תמונה':' של ', 'סיפור':' על ', 'מייל':' על ', 'קוד':' ש', 'אתר':' ל'
  };
  var GENERIC_EN = [' and explain it step by step', ' with a clear example', ' in detail', ' and make it practical'];
  var GENERIC_HE = [' עם הסבר מפורט', ' צעד אחר צעד', ' עם דוגמה ברורה', ' בצורה פשוטה'];
  function hashStr(x){ var h=0; for(var i=0;i<x.length;i++) h=(h*31+x.charCodeAt(i))>>>0; return h; }
  function realtimeFallback(trimmed, hadTrailingSpace){
    var hebrew=/[\u0590-\u05FF]/.test(trimmed);
    if (/[.!?]$/.test(trimmed)) return hebrew ? ' תסביר גם צעד אחר צעד.' : ' Please explain it step by step.';
    var words=trimmed.split(/\s+/), last=words[words.length-1]||'', low=last.toLowerCase();
    if (hadTrailingSpace){
      if (NEXT[low]) return NEXT[low].replace(/^\s+/,'');
      // context first
      for (var c=0;c<CONTEXT.length;c++) if (CONTEXT[c].k.test(trimmed)){
        var opts=CONTEXT[c].add.filter(function(a){return /[\u0590-\u05FF]/.test(a)===hebrew;});
        if(opts.length) return opts[hashStr(trimmed)%opts.length].replace(/^\s+/,'');
      }
      return (hebrew?GENERIC_HE:GENERIC_EN)[hashStr(trimmed)%4].replace(/^\s+/,'');
    }
    // partial / complete last word (strip punctuation for matching)
    var m=last.match(/^([\p{L}\p{N}_-]+)([^\p{L}\p{N}_-]*)$/u);
    if (m && !m[2]){
      var tok=m[1].toLowerCase();
      if (NEXT[tok] && tok.length>=2) return NEXT[tok];
      var cands=WORDS.concat(Object.keys(NEXT)).filter(function(w){return w.length>tok.length && w.toLowerCase().indexOf(tok)===0;});
      cands=cands.filter(function(w){ var suf=w.slice(tok.length); return !(tok.length>=4 && /^(s|es|ed|ing|er|ly)$/.test(suf)); });
      if (cands.length){ cands.sort(function(a,b){return tok.length>=3 ? b.length-a.length : a.length-b.length;}); return cands[0].slice(tok.length); }
      // learned words
      var lw=[]; learned().concat(PHRASES).forEach(function(p){ String(p).split(/\s+/).forEach(function(w){ if(w.length>tok.length && w.toLowerCase().indexOf(tok)===0) lw.push(w); }); });
      lw=lw.filter(function(w){ var suf=w.slice(tok.length); return !(tok.length>=4 && /^(s|es|ed|ing|er|ly)$/.test(suf)); });
      if(lw.length){ lw.sort(function(a,b){return a.length-b.length;}); return lw[0].slice(tok.length); }
    }
    if (words.length>=2) return (hebrew?GENERIC_HE:GENERIC_EN)[hashStr(trimmed)%4];
    return hebrew ? ' בבקשה' : ' please';
  }

  /* Predict the completion suffix for `value` with cursor at `pos`.
     Only completes when the cursor is at the end (or before trailing space). */
  function predict(value, pos) {
    if (pos == null) pos = value.length;
    var before = value.slice(0, pos), after = value.slice(pos);
    if (after && !/^\s*$/.test(after)) return '';
    var trimmed = before.replace(/\s+$/, '');
    var hadTrailingSpace = /\s$/.test(before);
    if (trimmed.length < config.minChars) return '';
    if (/^[/@]/.test(trimmed)) return '';
    var lower = trimmed.toLowerCase();
    var corpus = learned().concat(PHRASES);
    var best = '';
    // 1) whole-input prefix match (longest useful, shortest completion wins ties)
    for (var i = 0; i < corpus.length; i++) {
      var p = corpus[i];
      if (p.length > trimmed.length && p.toLowerCase().indexOf(lower) === 0) {
        var suffix = p.slice(trimmed.length);
        if (!best || suffix.length < best.length) best = suffix;
      }
    }
    if (best) return hadTrailingSpace ? best.replace(/^\s/, '') : best;
    // 2) last-sentence / last-phrase prefix match
    var tail = trimmed.split(/[.\n!?]/).pop().trim();
    if (tail.length >= config.minChars && tail.length < trimmed.length) {
      var tl = tail.toLowerCase();
      for (var j = 0; j < corpus.length; j++) {
        var q = corpus[j];
        if (q.length > tail.length && q.toLowerCase().indexOf(tl) === 0) {
          var s2 = q.slice(tail.length);
          if (!best || s2.length < best.length) best = s2;
        }
      }
      if (best) return hadTrailingSpace ? best.replace(/^\s/, '') : best;
    }
    // 2b) partial-word completion updates on every keystroke, before generic context
    if (!hadTrailingSpace) { var rt = realtimeFallback(trimmed, false); if (rt && rt.charAt(0) !== ' ') return rt; }
    // 3) context-aware continuation when the sentence looks unfinished
    if (!/[.!?]$/.test(trimmed) && trimmed.split(/\s+/).length >= 3) {
      for (var c = 0; c < CONTEXT.length; c++) {
        if (CONTEXT[c].k.test(trimmed)) {
          var hebrew = /[\u0590-\u05FF]/.test(trimmed);
          var opts = CONTEXT[c].add.filter(function (a) { return /[\u0590-\u05FF]/.test(a) === hebrew; });
          if (opts.length && trimmed.toLowerCase().indexOf(opts[0].trim().toLowerCase()) < 0) return hadTrailingSpace ? opts[0].replace(/^\s/, '') : opts[0];
        }
      }
    }
    return realtimeFallback(trimmed, hadTrailingSpace);
  }

  /* ---------------- mirror overlay ---------------- */
  var COPY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight',
    'letterSpacing', 'textTransform', 'textAlign', 'paddingTop', 'paddingRight',
    'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth',
    'borderBottomWidth', 'borderLeftWidth', 'boxSizing', 'direction', 'textIndent'];

  function attach(ta) {
    if (!ta || ta._pg) return ta && ta._pg;
    var parent = ta.parentNode;
    if (!parent) return null;
    var mirror = document.createElement('div');
    mirror.className = 'pg-mirror';
    mirror.setAttribute('aria-hidden', 'true');
    var pre = document.createElement('span'); pre.className = 'pg-pre';
    var ghost = document.createElement('span'); ghost.className = 'pg-ghost';
    var post = document.createElement('span'); post.className = 'pg-pre';
    mirror.appendChild(pre); mirror.appendChild(ghost); mirror.appendChild(post);
    parent.insertBefore(mirror, ta.nextSibling);

    var st = { ta: ta, mirror: mirror, ghostText: '', dismissedFor: null, timer: 0, seq: 0 };
    ta._pg = st;

    function syncBox() {
      var cs = getComputedStyle(ta);
      for (var i = 0; i < COPY.length; i++) mirror.style[COPY[i]] = cs[COPY[i]];
      mirror.style.borderStyle = 'solid';
      mirror.style.borderColor = 'transparent';
      // position over the textarea within its offsetParent
      var op = mirror.offsetParent || document.body;
      var tr = ta.getBoundingClientRect(), or = op.getBoundingClientRect();
      mirror.style.left = (tr.left - or.left + op.scrollLeft) + 'px';
      mirror.style.top = (tr.top - or.top + op.scrollTop) + 'px';
      mirror.style.width = tr.width + 'px';
      mirror.style.height = tr.height + 'px';
      mirror.scrollTop = ta.scrollTop;
      mirror.scrollLeft = ta.scrollLeft;
    }
    function render() {
      if (!st.ghostText || document.activeElement !== ta) { mirror.style.display = 'none'; return; }
      var pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
      pre.textContent = ta.value.slice(0, pos);
      ghost.textContent = st.ghostText;
      post.textContent = ta.value.slice(pos) || '\u200b';
      mirror.style.display = 'block';
      syncBox();
      mirror.scrollTop = ta.scrollTop;
      mirror.scrollLeft = ta.scrollLeft;
    }
    function update() {
      var pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
      if (ta.selectionStart !== ta.selectionEnd) { st.ghostText = ''; render(); return; }
      if (st.dismissedFor === ta.value) { st.ghostText = ''; render(); return; }
      st.ghostText = predict(ta.value, pos);
      render();
      // optional remote suggestion (debounced, local result already shown)
      if (config.endpoint && ta.value.trim().length >= 4) {
        clearTimeout(st.timer);
        var seq = ++st.seq, snapshot = ta.value;
        st.timer = setTimeout(function () {
          fetch(config.endpoint, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prefix: snapshot })
          }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
            if (!j || seq !== st.seq || ta.value !== snapshot) return;
            var s = String(j.suggestion || j.completion || '');
            if (s && s.toLowerCase().indexOf(snapshot.toLowerCase()) === 0) s = s.slice(snapshot.length);
            if (s) { st.ghostText = s.slice(0, 160); render(); }
          }).catch(function () { /* local fallback already visible */ });
        }, config.debounceMs);
      }
    }
    function accept() {
      if (!st.ghostText) return false;
      var pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
      var next = ta.value.slice(0, pos) + st.ghostText + ta.value.slice(pos);
      // use the native setter so framework listeners see a real change
      var setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
      if (setter && setter.set) setter.set.call(ta, next); else ta.value = next;
      var caret = pos + st.ghostText.length;
      st.ghostText = '';
      try { ta.setSelectionRange(caret, caret); } catch (_) {}
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      learn(next.trim());
      update();
      return true;
    }

    var rafId = 0;
    function schedule() { // recompute on the very next frame after any edit
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(function () { rafId = 0; update(); });
    }
    st.schedule = schedule;
    ta.addEventListener('beforeinput', schedule);
    ta.addEventListener('input', function () { st.dismissedFor = null; update(); schedule(); });
    ta.addEventListener('keyup', function (e) {
      if (e.key !== 'Tab' && e.key !== 'Escape') update();
    });
    ta.addEventListener('compositionupdate', schedule);
    ta.addEventListener('compositionend', function () { st.dismissedFor = null; update(); });
    ta.addEventListener('paste', schedule);
    ta.addEventListener('cut', schedule);
    document.addEventListener('selectionchange', function () {
      if (document.activeElement === ta) schedule();
    });
    ta.addEventListener('click', update);
    ta.addEventListener('focus', update);
    ta.addEventListener('blur', function () { learn(ta.value.trim()); st.ghostText = ''; render(); });
    ta.addEventListener('scroll', render);
    ta.addEventListener('keydown', function (e) {
      if (!st.ghostText || e.isComposing) return;
      var atEnd = ta.selectionStart === ta.value.length && ta.selectionStart === ta.selectionEnd;
      if (e.key === 'Tab' || (e.key === 'ArrowRight' && atEnd)) {
        e.preventDefault();
        accept();
      } else if (e.key === 'Escape') {
        st.dismissedFor = ta.value;
        st.ghostText = '';
        render();
      }
    }, true); // capture: accept before the composer treats Tab/Enter
    if (window.ResizeObserver) new ResizeObserver(function () { render(); }).observe(ta);
    window.addEventListener('resize', render);
    st.update = update; st.accept = accept; st.render = render;
    return st;
  }

  function detach(ta) {
    if (!ta || !ta._pg) return;
    ta._pg.mirror.remove();
    delete ta._pg;
  }

  function init(root) {
    var scope = root || document, found = [];
    SELECTORS.forEach(function (sel) {
      scope.querySelectorAll(sel).forEach(function (ta) {
        if (ta.tagName === 'TEXTAREA' && !ta._pg) { attach(ta); found.push(ta); }
      });
    });
    return found;
  }

  var observer = null;
  function autoInit() {
    init(document);
    if (observer || !document.body) return;
    var raf = 0;
    observer = new MutationObserver(function () {
      if (raf) return;
      raf = requestAnimationFrame(function () { raf = 0; init(document); });
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoInit);
  else autoInit();

  window.PromptGhost = { init: init, attach: attach, detach: detach, predict: predict, config: config, selectors: SELECTORS.slice() };
})();
