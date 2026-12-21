/* inline-images.js — BUI-15, rewritten for BUI-37 (2026-11-27).
   1. Live typing: every chat answer is revealed at a steady "being written now" pace and always finishes
      within ~2s of the first token (short answers sooner; catch up instantly when the stream ends). Off when Settings > Live streaming text is off.
   2. Photos: picked the moment the user hits Send (no LLM, server answers within 0.45s), downloaded and
      decoded while the answer is still being written, and placed inline exactly when the typing reaches
      their paragraph. A photo that is not decoded in time is skipped — never added after the answer
      finishes, and never removed once shown. Off switch: localStorage.lz_inline_images = '0'. */
(function(){
  'use strict';
  const NOT_VISUAL_Q = /(\bcode\b|\bcoding\b|function|bug|error|exception|compile|regex|sql\b|python|javascript|typescript|html|css\b|react|node\b|script|algorithm|solve|equation|integral|derivative|calculate|proof|theorem|\bmath|\bwrite (a|an|me)\b|translate|summari[sz]e|rewrite|essay|email|poem|קוד|תכנת|פונקציה|שגיאה|תרגם|סכם|חשב|משוואה|פתור|כתוב לי)/i;
  const LISTY_Q = /\b(top|best|famous|most beautiful|must[- ]see|places|cities|countries|landmarks|attractions|destinations|sights|animals|birds|dogs|cats|breeds|dishes|foods|cars|planets|wonders|monuments|museums|beaches|islands|mountains|castles|temples|paintings|buildings|bridges|parks|national parks)\b|מקומות|ערים|מדינות|אטרקציות|אתרים|חיות|בעלי חיים|מאכלים|מנות|מכוניות|כוכבי לכת|פלאי|מוזיאונים|חופים|איים|הרים|טירות|מקדשים|ציורים|גשרים|פארקים/i;
  const enabled = () => { try { return localStorage.getItem('lz_inline_images') !== '0'; } catch (_e) { return true; } };
  const lang = (s) => /[\u0590-\u05FF]/.test(s || '') ? 'he' : 'en';
  const MAX_IMGS = 7;      // BUI-50: up to 7 photos per answer
  const LATE_MS = 3600;    // BUI-50: after the text is fully typed, photos still loading get this long to appear in place
  const RATE = 360;        // chars per second while typing (≈60 words/s)
  const MIN_MS = 600;      // even a short answer is visibly typed
  const MAX_MS = 2000;     // a whole answer is always on screen within 2s of its first token
  const liveFigs = new Map(); // msgId -> Map(q -> figure) so the final bubble reuses the already-decoded photo
  const isFig = (c) => c.classList && (c.classList.contains('lz-ifig') || c.classList.contains('web-img-strip'));

  // anchors: top-level paragraphs/headings/quotes, plus each list item (key = "i" or "i.j"); i counts non-figure children
  function blocks(b){
    const out = [];
    const txt = (c) => (c.textContent || '').replace(/\s+/g, ' ').trim();
    let i = -1;
    Array.from(b.children).forEach((c) => {
      if (isFig(c)) return;
      i++;
      if (/^(UL|OL)$/.test(c.tagName)) {
        Array.from(c.children).forEach((li, j) => { if (li.tagName === 'LI') out.push({ i: i + '.' + j, t: txt(li), el: li, li: true, top: c }); });
      } else if (/^(P|BLOCKQUOTE|H1|H2|H3|H4)$/.test(c.tagName)) {
        out.push({ i: String(i), t: txt(c), el: c, h: /^H\d$/.test(c.tagName), p: c.tagName === 'P', top: c });
      } else out.push({ i: String(i), t: txt(c), el: c, other: true, top: c });
    });
    return out;
  }
  const snipOf = (t) => (t || '').replace(/\s+/g, ' ').trim().slice(0, 28);

  function lightbox(it){
    const lb = document.createElement('div'); lb.className = 'lz-ilb';
    const img = document.createElement('img'); img.alt = it.alt || ''; img.referrerPolicy = 'no-referrer'; img.onerror = () => { if (it.url && img.src !== it.url) img.src = it.url; }; img.src = it.full || it.url;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'lz-ilb-x'; x.setAttribute('aria-label', 'Close'); x.textContent = '×';
    const close = () => { lb.classList.add('out'); document.removeEventListener('keydown', onKey); setTimeout(() => lb.remove(), 180); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    lb.onclick = close; x.onclick = close; document.addEventListener('keydown', onKey);
    lb.append(img, x); document.body.appendChild(lb);
  }

  function makeFig(it, decodedImg){
    const f = document.createElement('figure'); f.className = 'lz-ifig'; f.dataset.q = it.q;
    const ratio = it.w && it.h ? Math.max(1.0, Math.min(1.9, it.w / it.h)) : 1.5;
    f.style.setProperty('--lz-r', String(ratio)); // space is reserved before the photo paints: no layout shift
    const img = decodedImg || document.createElement('img');
    img.alt = it.alt || ''; img.decoding = 'async'; img.referrerPolicy = 'no-referrer'; img.draggable = false;
    if (!decodedImg) {
      img.onload = () => f.classList.add('ready');
      img.onerror = () => { f.classList.add('ready', 'broken'); };
      img.src = it.url;
      if (img.complete && img.naturalWidth) f.classList.add('ready');
    } else f.classList.add('ready', 'instant');
    f.tabIndex = 0; f.setAttribute('role', 'button'); f.setAttribute('aria-label', it.alt || 'Enlarge image');
    f.onclick = () => lightbox(it);
    f.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); lightbox(it); } };
    f.appendChild(img);
    return f;
  }

  function place(b, tgt, f, pos){
    if (tgt.li) {
      tgt.el.insertBefore(f, tgt.el.firstChild);
    } else if (pos === 'after' || tgt.h) {
      tgt.el.after(f);
    } else b.insertBefore(f, tgt.el);
    b.classList.add('lz-has-ifig', 'lz-ifig-host');
  }

  /** BUI-50: no photo without text beside it: a photo with no text after it (end of a section / answer, or two photos in a
   *  row) moves up next to the paragraph before it, or is removed; then sides alternate. */
  function tidy(b){
    if (!b) return;
    const textual = (n) => n && /^(P|UL|OL|BLOCKQUOTE|DIV)$/.test(n.tagName) && !n.classList.contains('lz-ifig') && (n.innerText || n.textContent || '').trim().length > 30;
    Array.from(b.querySelectorAll(':scope > .lz-ifig')).forEach((f) => {
      let n = f.nextElementSibling;
      if (textual(n)) return;
      const p = f.previousElementSibling;
      if (textual(p) && !(p.previousElementSibling && p.previousElementSibling.classList.contains('lz-ifig'))) p.before(f);
      else f.remove();
    });
    Array.from(b.querySelectorAll('.lz-ifig')).forEach((f, i) => f.classList.toggle('lz-alt', i % 2 === 1));
    // compact: a photo is about as tall as the text beside it (no big empty gaps under short items)
    Array.from(b.querySelectorAll(':scope > .lz-ifig')).forEach((f) => {
      const n = f.nextElementSibling; if (!n) return;
      let th = 0, x = n;
      for (let k = 0; x && k < 3 && !/^H[1-4]$/.test(x.tagName) && !x.classList.contains('lz-ifig'); k++, x = x.nextElementSibling) th += x.getBoundingClientRect().height;
      const h = Math.round(Math.max(96, Math.min(220, th + 8)));
      f.style.maxHeight = h + 'px'; f.style.height = h + 'px';
      const r = parseFloat(getComputedStyle(f).getPropertyValue('--lz-r')) || 1.5;
      f.style.width = 'min(' + Math.round(h * Math.min(1.6, r)) + 'px, 40%)';
    });
  }

  /** final bubble / history: put each saved photo back in the same spot */
  function apply(b, items, msgId){
    if (!b || !b.isConnected && !b.parentNode) { /* detached bubbles are fine to fill */ }
    const bl = blocks(b);
    const live = msgId ? liveFigs.get(String(msgId)) : null;
    (items || []).forEach(it => {
      if (!it || !it.url || b.querySelector('.lz-ifig[data-q="' + CSS.escape(it.q) + '"]')) return;
      const tgt = bl.find(x => x.i === String(it.p) && snipOf(x.t) === it.snip) || bl.find(x => snipOf(x.t) === it.snip);
      if (!tgt) return;
      const f = (live && live.get(it.q)) || makeFig(it);
      place(b, tgt, f, it.pos);
    });
    tidy(b);
  }

  function preload(it){
    return new Promise((resolve) => {
      const img = new Image();
      img.referrerPolicy = 'no-referrer'; img.decoding = 'async';
      let done = false;
      const ok = () => { if (!done) { done = true; resolve(img); } };
      const bad = () => { if (!done) { done = true; resolve(null); } };
      img.onerror = bad;
      img.src = it.url;
      (img.decode ? img.decode() : new Promise((r, j) => { img.onload = r; img.onerror = j; })).then(ok, () => (img.complete && img.naturalWidth ? ok() : bad()));
      setTimeout(bad, 12000);
    });
  }

  /** One live answer: typing pacer + photo slots. app.js calls push() for every streamed token,
      text() when painting, afterPaint() right after painting, drain() before finishing, finish() to save. */
  function beginTurn(opts){
    const o = opts || {};
    const question = String(o.question || '');
    const L = lang(question);
    const typing = o.typing !== false;
    const imgsOn = enabled() && o.images !== false && (!!o.force || !NOT_VISUAL_Q.test(question));
    const listy = !!o.force || LISTY_Q.test(question);
    let latest = '', shown = 0, t0 = 0, done = false, raf = 0, timer = 0, lastFrame = 0, drainResolve = null;
    let subject = '';
    const pool = [];            // {it, img|null, ready}
    const named = new Map();    // name -> {it, img, ready, state}
    const placed = [];          // {it, fig, key, snip, pos}
    const waiting = new Map();  // pool idx or name -> {anchorIdx}
    let noImages = !imgsOn, askedNames = 0, firstPick = null;
    const figs = new Map(); liveFigs.set(String(o.msgId || ''), figs);
    if (liveFigs.size > 40) liveFigs.delete(liveFigs.keys().next().value);
    const stats = { pickMs: null, firstTokenAt: 0, typedMs: null, images: 0 };

    const addToPool = (raw) => {
      const it = { q: raw.key || raw.url, url: raw.url, full: raw.full || raw.url, w: raw.w, h: raw.h, alt: raw.alt || '', src: raw.src };
      const e = { it, img: null, ready: false, failed: false };
      pool.push(e);
      preload(it).then((img) => { if (img) { e.img = img; e.ready = true; } else e.failed = true; });
    };
    if (imgsOn && question.trim().length >= 3) {
      const tq = performance.now();
      const qUrl = '/api/inline-images/quick?lang=' + L + '&q=' + encodeURIComponent(question.slice(0, 300));
      const take = (j) => {
        if (!j) return false;
        if (stats.pickMs == null) stats.pickMs = Math.round(performance.now() - tq);
        if (j.subject) subject = j.subject;
        const seen = new Set(pool.map(e => e.it && e.it.url));
        (j.images || []).slice(0, 3).forEach((raw) => { if (raw && raw.url && !seen.has(raw.url)) { seen.add(raw.url); addToPool(raw); } });
        return !!(j.images && j.images.length);
      };
      fetch(qUrl)
        .then(r => r.ok ? r.json() : null)
        .then(j => {
          const got = take(j);
          // BUI-44: a late/empty first response is not final — the server keeps filling a cache.
          if (!got && !noImages) setTimeout(() => {
            if (noImages || pool.length) return;
            fetch(qUrl).then(r => r.ok ? r.json() : null).then(take).catch(() => {});
          }, 500);
        }).catch(() => {});
    }

    function askName(name){
      if (noImages || askedNames >= 9 || named.has(name)) return;
      askedNames++;
      const e = { it: null, img: null, ready: false, failed: false };
      named.set(name, e);
      fetch('/api/inline-images/name?lang=' + L + '&n=' + encodeURIComponent(name) + '&ctx=' + encodeURIComponent(subject || ''))
        .then(r => r.ok ? r.json() : null)
        .then(j => {
          if (!j || !j.image) { e.failed = true; return; }
          const raw = j.image;
          if (pool.some(p => p.it.url === raw.url) || Array.from(named.values()).some(n => n.it && n.it.url === raw.url)) { e.failed = true; return; }
          e.it = { q: raw.key || raw.url, url: raw.url, full: raw.full || raw.url, w: raw.w, h: raw.h, alt: name.slice(0, 80), src: raw.src, name };
          return preload(e.it).then((img) => { if (img) { e.img = img; e.ready = true; } else e.failed = true; });
        }).catch(() => { e.failed = true; });
    }
    // names in the streamed text (ahead of the typing): "## Kyoto", "1. **Kinkaku-ji** — ..."
    let scannedTo = 0;
    function scanNames(full){
      if (noImages) return;
      const lines = full.slice(scannedTo).split('\n');
      if (!full.endsWith('\n')) lines.pop(); // only finished lines
      lines.forEach(line => {
        scannedTo += line.length + 1;
        let m = line.match(/^#{2,4}\s+(?:\d+[.)]\s*)?(.{2,70}?)\s*#*\s*$/) || line.match(/^\s*(?:\d+[.)]|[-*•])\s+\*\*([^*]{2,60})\*\*/);
        // BUI-50: "**Rating:** 4.6" / "**כתובת:**" are field labels, not things to photograph; and only list-type questions get per-item photos.
        if (m && (/[:：]\s*$/.test(m[1]) || /^\s*(?:\d+[.)]|[-*•])\s+\*\*[^*]+\*\*\s*[:：]/.test(line) || !listy)) m = null;
        if (m) askName(m[1].replace(/[*_`]/g, '').replace(/\s[–—-]\s.*$/, '').replace(/[:：]\s*$/, '').trim());
      });
    }

    function frame(){
      raf = 0; timer = 0;
      const now = performance.now();
      const L2 = latest.length;
      if (!typing || document.hidden || done) shown = L2;
      else if (shown < L2) {
        const el = now - t0;
        const dur = Math.max(MIN_MS, Math.min(MAX_MS, L2 / RATE * 1000));
        let want = el >= dur ? L2 : Math.floor(L2 * el / dur);
        const dt = Math.max(16, now - (lastFrame || now - 16));
        want = Math.min(want, shown + Math.max(Math.ceil(RATE * dt / 1000 * 3), Math.ceil((L2 - shown) * 0.25)));
        if (want < L2) { const sp = latest.slice(want, want + 14).search(/\s/); if (sp > 0) want += sp; }
        shown = Math.max(shown, Math.min(L2, want));
      }
      lastFrame = now;
      try { o.onFrame && o.onFrame(); } catch (_e) {}
      if (shown < L2) schedule();
      else if (done && drainResolve) { stats.typedMs = Math.round(now - t0); const r = drainResolve; drainResolve = null; r(); }
    }
    function schedule(){
      if (raf || timer) return;
      if (document.hidden) timer = setTimeout(frame, 30);
      else timer = setTimeout(() => { timer = 0; raf = requestAnimationFrame(frame); }, 14);
    }

    const api = {
      stats,
      push(full){
        latest = String(full || '');
        if (!t0 && latest) { t0 = performance.now(); stats.firstTokenAt = t0; }
        // Do not kill photos just because the answer also has math, a fence, or a widget.
        scanNames(latest);
        schedule();
      },
      text(){ return latest.slice(0, shown); },
      typing(){ return shown < latest.length; },
      afterPaint(sb){
        if (!sb) return;
        sb.classList.toggle('lz-typing', shown < latest.length);
        if (noImages && !placed.length) return;
        // Place into the markdown host. A live UI widget alone is skipped; a .lz-stream-prose
        // sibling (mixed answers) is the host — never abort just because that class exists.
        if (sb.querySelector('.lz-live-ui-stage') && !sb.querySelector('.lz-stream-prose') && !sb.querySelector('p, h1, h2, h3, h4, li')) return;
        const host = sb.querySelector('.lz-stream-prose') || sb;
        const bl = blocks(host);
        // re-attach photos already shown (the bubble's HTML is re-rendered every frame)
        placed.forEach(pl => {
          if (pl.fig.isConnected && host.contains(pl.fig)) return;
          const tgt = bl.find(x => x.i === pl.key && snipOf(x.t) === pl.snip) || bl.find(x => snipOf(x.t) === pl.snip);
          if (tgt) place(host, tgt, pl.fig, pl.pos);
        });
        if (noImages || placed.length >= MAX_IMGS) return;
        const finished = !(shown < latest.length);
        const complete = finished ? bl.length : Math.max(0, bl.length - 1); // the block being typed is not done yet
        const usedAnchors = new Set(placed.map(p => p.key));
        const nearPlaced = (idx) => placed.some(p => Math.abs((p.idx ?? -99) - idx) < 2);
        const tryPut = (entry, tgt, idx, pos, wkey) => {
          if (!entry || entry.failed) return false;
          if (!entry.it || !entry.ready) { if (!waiting.has(wkey)) waiting.set(wkey, idx); return false; }
          const fig = makeFig(entry.it, entry.img);
          place(host, tgt, fig, pos);
          figs.set(entry.it.q, fig);
          placed.push({ it: entry.it, fig, key: tgt.i, snip: snipOf(tgt.t), pos, idx });
          usedAnchors.add(tgt.i); stats.images = placed.length;
          return true;
        };
        // BUI-44: give a photo several blocks to finish downloading; never drop it just because the
        // first paragraph typed before the 1280px file decoded. Drop only after a long miss.
        // BUI-50: list-item photos (named) are never dropped here: they land next to their item when ready (late placement).
        waiting.forEach((idx, wkey) => { if (typeof wkey === 'number' && !finished && complete - 1 > idx + 6) { waiting.delete(wkey); if (pool[wkey]) pool[wkey].failed = true; } });
        // first photo of the subject: beside the opening paragraph as soon as ~80 chars of it are typed
        if (!placed.some(p => !p.it.name)) {
          const b0 = bl.find((x, k) => (x.p || x.h) && k <= Math.max(complete, finished ? bl.length : complete) && x.t.length >= 40)
                  || (finished && bl.find((x) => (x.p || x.h) && x.t.length >= 8))
                  || (finished && bl.find((x) => x.t.length >= 8));
          const k0 = b0 ? bl.indexOf(b0) : -1;
          const nx = pool.findIndex(e => !e.used && !e.failed);
          const closeEnough = finished || complete - k0 <= 2;
          if (b0 && nx >= 0 && closeEnough && !usedAnchors.has(b0.i) && tryPut(pool[nx], b0, k0, b0.h ? 'after' : 'before', nx)) pool[nx].used = true;
        }
        for (let k = 0; k < complete && placed.length < MAX_IMGS; k++) {
          const b = bl[k];
          if (usedAnchors.has(b.i) || b.other) continue;
          if (!finished && complete - k > 2) continue; // while typing, only the spot just passed
          // list/heading names first
          if (b.h || b.li) {
            const nm = Array.from(named.keys()).find(n => b.t.toLowerCase().includes(n.toLowerCase().slice(0, 40)));
            if (nm) {
              const e = named.get(nm);
              if (e && !e.used && tryPut(e, b, k, 'after', nm)) { e.used = true; continue; }
            }
          }
          if (!b.p || b.t.length < 60) continue;
          // the question's own subject: first photo after the first real paragraph, more every ~900 chars
          const next = pool.findIndex(e => !e.used && !e.failed);
          if (next < 0) continue;
          const lastPoolPlaced = placed.filter(p => !p.it.name).pop();
          if (lastPoolPlaced) {
            let chars = 0; for (let x = (lastPoolPlaced.idx || 0) + 1; x <= k; x++) chars += bl[x].t.length;
            if (chars < 900 || nearPlaced(k)) continue;
          }
          if (tryPut(pool[next], b, k, 'after', next)) { pool[next].used = true; if (firstPick === null) firstPick = performance.now() - t0; }
        }
        if (placed.length) sb.classList.add('lz-has-ifig', 'lz-ifig-host');
      },
      drain(finalText){
        done = true;
        if (!latest && finalText) api.push(finalText);
        // BUI-50: photos for list items are looked up when their line is written; give the ones still loading a short
        // window to land in place once the text is complete (they used to be dropped, so lists rarely had photos).
        const waitLate = () => new Promise((res) => {
          if (noImages) return res();
          const tw = performance.now();
          const tick = () => {
            const pend = Array.from(named.values()).some(e => !e.used && !e.failed && !e.ready)
              || (!placed.some(p => !p.it.name) && pool.some(e => !e.used && !e.failed && !e.ready));
            try { o.onFrame && o.onFrame(); } catch (_e) {}
            if (!pend || placed.length >= MAX_IMGS || performance.now() - tw > LATE_MS || (o.signal && o.signal.aborted)) { try { new Set(placed.map(p => p.fig && p.fig.closest('.bubble')).filter(Boolean)).forEach(tidy); } catch (_e) {} return res(); }
            setTimeout(tick, 120);
          };
          tick();
        });
        if (!latest || shown >= latest.length) { if (t0) stats.typedMs = Math.round(performance.now() - t0); return waitLate(); }
        schedule();
        return new Promise((r) => {
          drainResolve = r;
          shown = latest.length;
          setTimeout(() => { if (drainResolve) { try { o.onFrame && o.onFrame(); } catch (_e) {} const x = drainResolve; drainResolve = null; x(); } }, 16);
          if (o.signal) o.signal.addEventListener('abort', () => { if (drainResolve) { const x = drainResolve; drainResolve = null; x(); } }, { once: true });
        }).then(waitLate);
      },
      stop(){ if (raf) cancelAnimationFrame(raf); if (timer) clearTimeout(timer); raf = timer = 0; },
      finish(){
        api.stop();
        window.__lzLastTyping = { pickMs: stats.pickMs, typedMs: stats.typedMs, images: placed.length, chars: latest.length };
        return placed.map(pl => ({ p: pl.key, snip: pl.snip, q: pl.it.q, alt: pl.it.alt, url: pl.it.url, full: pl.it.full, w: pl.it.w, h: pl.it.h, src: pl.it.src, pos: pl.pos }));
      }
    };
    return api;
  }

  /** hook: called by app.js right after a bot bubble's markdown is rendered (final bubble and history) */
  function attach(b, m){
    try {
      if (!b || !m || !m.id || m.role === 'user') return;
      b.dataset.lzmid = String(m.id);
      if (Array.isArray(m.inlineImages) && m.inlineImages.length) { b.classList.add('lz-ifig-host'); apply(b, m.inlineImages, m.id); }
      // BUI-37: photos are only ever added while the answer is being written — never afterwards.
    } catch (_e) {}
  }
  /** BUI-50: gallery for "find me pictures of X" (real photos, up to 7, click to enlarge, source site under each). */
  function gallery(items){
    const g = document.createElement('div');
    const list = (items || []).filter(it => it && it.url && /^https:\/\//i.test(it.url)).slice(0, 7);
    g.className = 'lz-fgal n' + list.length;
    list.forEach((it, i) => {
      const f = document.createElement('figure'); f.className = 'lz-fgal-it'; f.style.setProperty('--i', String(i));
      const img = document.createElement('img'); img.alt = it.title || ''; img.decoding = 'async'; img.loading = i < 4 ? 'eager' : 'lazy'; img.referrerPolicy = 'no-referrer'; img.draggable = false;
      img.onload = () => f.classList.add('ready');
      img.onerror = () => { if (it.full && img.src !== it.full && !img.dataset.retry) { img.dataset.retry = '1'; img.src = it.full; } else f.remove(); };
      img.src = it.url;
      f.appendChild(img);
      if (it.src || it.title) {
        const cap = document.createElement('figcaption');
        cap.textContent = String(it.src || '').replace(/^www\./, '') || String(it.title || '').slice(0, 40);
        cap.title = it.title || '';
        f.appendChild(cap);
      }
      f.tabIndex = 0; f.setAttribute('role', 'button'); f.setAttribute('aria-label', it.title || 'Enlarge image');
      const open = () => lightbox({ url: it.url, full: it.full || it.url, alt: it.title || '' });
      f.onclick = open;
      f.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
      g.appendChild(f);
    });
    return g;
  }
  /** Should list items in this answer get a photo each (places, animals, landmarks …, or the user asked for photos)? */
  function wantsItemPhotos(question, force){
    if (!enabled()) return false;
    if (force) return true;
    return LISTY_Q.test(String(question || '')) && !NOT_VISUAL_Q.test(String(question || ''));
  }
  window.LZInlineImages = { attach, apply, beginTurn, gallery, wantsItemPhotos, tidy };
})();
