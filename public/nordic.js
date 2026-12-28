/* Lokizenith — Nordic 1.1 video studio + LZDots rainbow dot-field generation placeholder (2026-11-26).
 * window.LZDots   : mount(), imagePlaceholder(), videoPlaceholder()
 * window.LZNordic : askOptions(), toolVideo(), videoCard()
 * No provider names anywhere in the UI: the public engine name is always "Nordic 1.1". */
(function(){
'use strict';
const NAME = 'Nordic 1.1';
const reduceMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ratioNum = r => { const [a, b] = String(r || '16:9').split(':').map(Number); return (a || 16) / (b || 9); };

function isLightBg(node){
  let n = node;
  for (let i = 0; n && i < 8; i++, n = n.parentElement){
    const c = getComputedStyle(n).backgroundColor;
    const m = c && c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
    if (m && (m[4] === undefined || Number(m[4]) > 0.5)){
      const L = (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255;
      return L > 0.6;
    }
  }
  return false;
}

/* =====================================================================================
 * LZDots — animated rainbow dot field. Dots sit on a grid; a soft luminous blob drifts
 * around the centre, ripples radiate from it and a slow diagonal swell passes through.
 * Each dot's size, colour and opacity follow those waves; hue swirls around the blob so
 * the whole field shimmers through the rainbow. As progress grows the blob widens until
 * the whole field is alive. Canvas 2D, DPR-aware, pauses when hidden / off-screen.
 * ===================================================================================== */
function mount(root, opts = {}){
  const cv = document.createElement('canvas');
  root.insertBefore(cv, root.firstChild);
  const ctx = cv.getContext('2d', {alpha: true});
  let light = !!opts.light, W = 0, H = 0, dpr = 1, dots = [], spacing = 14;
  let progress = 0, shown = 0, bloom = 0, bloomT0 = 0, raf = 0, visible = true, dead = false;
  const t0 = performance.now();
  const slow = () => (opts.reduceMotion || (reduceMQ && reduceMQ.matches)) ? 0.3 : 1;

  function layout(){
    const r = root.getBoundingClientRect();
    W = Math.max(40, r.width); H = Math.max(40, r.height);
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    // ~26 columns on a phone-sized card, tighter grid on big ones; cap total dots for perf
    spacing = clamp(W / 32, 8, 16);
    while ((W / spacing) * (H / spacing) > 1900) spacing += 0.5;
    dots = [];
    const cols = Math.floor(W / spacing), rows = Math.floor(H / spacing);
    const ox = (W - (cols - 1) * spacing) / 2, oy = (H - (rows - 1) * spacing) / 2;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++){
      dots.push({x: ox + i * spacing, y: oy + j * spacing, u: i / Math.max(1, cols - 1), v: j / Math.max(1, rows - 1), ph: Math.random() * 6.283, sp: 3.2 + Math.random() * 4.2});
    }
  }

  /* BUI-50: the dots now pulse into a parade of shapes (flower, heart, star, galaxy, infinity,
     flower-of-life, ripples) that morph into each other nonstop, in a full rotating rainbow with soft glow. */
  const SHAPE_HOLD = 3.9, SHAPE_FADE = 1.1; // BUI-50: a new shape every ~5s
  const sstep = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
  const ring = (v, w) => Math.exp(-(v * v) / (w * w));
  const SHAPES = [
    (x, y, r, a, t) => { const R = 0.22 + 0.56 * Math.abs(Math.cos(2.5 * (a + t * 0.18))); return Math.max(ring(r - R, 0.1), (r < R ? 0.42 : 0) * (1 - r)); },              // 5-petal flower
    (x, y, r, a, t) => { const X = x * 1.5, Y = -y * 1.5 + 0.2; const q = X * X + Y * Y - 1; const F = q * q * q - X * X * Y * Y * Y; return Math.max(ring(F, 0.12), F < 0 ? 0.5 : 0); }, // heart
    (x, y, r, a, t) => { const R = 0.48 + 0.24 * Math.cos(5 * (a - t * 0.25)); return Math.max(ring(r - R, 0.09), r < R ? 0.34 + 0.3 * ring(r, 0.18) : 0); },              // star
    (x, y, r, a, t) => { const arm = 0.5 + 0.5 * Math.sin(2 * a + r * 9.5 - t * 2.4); return Math.pow(arm, 3) * Math.exp(-r * r * 1.4) + ring(r, 0.14) * 0.9; },          // galaxy
    (x, y, r, a, t) => { const X = Math.cos(t * 0.3) * x - Math.sin(t * 0.3) * y, Y = Math.sin(t * 0.3) * x + Math.cos(t * 0.3) * y; const q = X * X + Y * Y; const F = q * q - 0.7 * (X * X - Y * Y); return ring(F, 0.045); }, // infinity
    (x, y, r, a, t) => { let m = Math.abs(r - 0.33); for (let i = 0; i < 6; i++){ const ang = i * 1.0472 + t * 0.22, cx = 0.33 * Math.cos(ang), cy = 0.33 * Math.sin(ang); m = Math.min(m, Math.abs(Math.hypot(x - cx, y - cy) - 0.33)); } return ring(m, 0.06); }, // flower of life
    (x, y, r, a, t) => (0.5 + 0.5 * Math.sin(r * 17 - t * 4.2)) * Math.exp(-r * r * 1.3),                                                                                // ripples
  ];
  // BUI-50: each placeholder shows its own 3 shapes, picked at random, in a loop
  const PICK = (() => { const ix = SHAPES.map((_, i) => i); for (let i = ix.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [ix[i], ix[j]] = [ix[j], ix[i]]; } return ix.slice(0, 3); })();
  function frame(now){
    raf = 0;
    if (dead) return;
    const t = (now - t0) / 1000 * slow();
    shown += (progress - shown) * 0.08;
    const S = Math.min(W, H), TAU = Math.PI * 2;
    const rMin = Math.max(0.6, spacing * 0.06), rMax = spacing * 0.5;
    let bAmp = 0;
    if (bloomT0){ bloom = Math.min(1.4, (now - bloomT0) / 650); bAmp = bloom; }
    const tt = (now - t0) / 1000, cyc = tt / (SHAPE_HOLD + SHAPE_FADE), si = Math.floor(cyc) % PICK.length, frac = (cyc % 1) * (SHAPE_HOLD + SHAPE_FADE);
    const fA = SHAPES[PICK[si]], fB = SHAPES[PICK[(si + 1) % PICK.length]];
    const mixK = sstep((frac - SHAPE_HOLD) / SHAPE_FADE);
    const scale = 1 / ((S / 2) * (0.86 + 0.22 * shown) * (1 + 0.04 * Math.sin(t * 1.6)));
    const cxp = W / 2 + S * 0.02 * Math.sin(t * 0.7), cyp = H / 2 + S * 0.02 * Math.cos(t * 0.6);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // two drifting colour hazes in complementary hues + a soft core glow
    const hh = (t * 40) % 360;
    for (let h = 0; h < 2; h++){
      const gx = W * (0.5 + 0.28 * Math.sin(t * (0.31 + h * 0.17) + h * 2.1)), gy = H * (0.5 + 0.24 * Math.cos(t * (0.27 + h * 0.13) + h));
      const hz = ctx.createRadialGradient(gx, gy, 0, gx, gy, S * 0.75);
      hz.addColorStop(0, `hsla(${(hh + h * 160) % 360},95%,${light ? 72 : 58}%,${light ? 0.14 : 0.2})`);
      hz.addColorStop(1, 'hsla(0,0%,0%,0)');
      ctx.fillStyle = hz; ctx.fillRect(0, 0, W, H);
    }
    ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
    for (let k = 0; k < dots.length; k++){
      const d = dots[k];
      const x = (d.x - cxp) * scale, y = (d.y - cyp) * scale;
      const r = Math.sqrt(x * x + y * y), ang = Math.atan2(y, x);
      let v = fA(x, y, r, ang, t);
      if (mixK > 0) v = v * (1 - mixK) + fB(x, y, r, ang, t) * mixK;
      v = Math.min(1, v);
      const breathe = 0.5 + 0.5 * Math.sin(t * 3.1 - r * 7 + d.ph * 0.35);
      const twinkle = 0.5 + 0.5 * Math.sin(t * 2.3 + d.ph);
      let a = v * (0.62 + 0.38 * breathe) + 0.07 * twinkle * (1 - v) + 0.05 * shown;
      a = Math.min(1, a + bAmp * 0.9);
      const pulse = 0.5 + 0.5 * Math.abs(Math.sin(tt * d.sp + d.ph)); // every dot keeps growing / shrinking, fast
      const rad = Math.max(0.4, (rMin + (rMax - rMin) * Math.pow(a, 1.15)) * (0.35 + 0.9 * pulse));
      const hue = (hh + (ang / TAU) * 360 + r * 150 + 360) % 360;
      if (light){
        if (a < 0.1){ ctx.fillStyle = `rgba(160,168,186,${(0.4 + a).toFixed(3)})`; ctx.beginPath(); ctx.arc(d.x, d.y, rad, 0, TAU); ctx.fill(); continue; }
        ctx.fillStyle = `hsla(${hue | 0},85%,${(70 - 24 * a) | 0}%,${(0.35 + 0.65 * a).toFixed(3)})`;
      } else {
        const alpha = (0.14 + 0.86 * a) * (1 - Math.max(0, bAmp - 0.6));
        if (a > 0.55){ ctx.fillStyle = `hsla(${hue | 0},100%,62%,${(alpha * 0.16).toFixed(3)})`; ctx.beginPath(); ctx.arc(d.x, d.y, rad * 2.3, 0, TAU); ctx.fill(); }
        ctx.fillStyle = `hsla(${hue | 0},${(70 + 28 * a) | 0}%,${(46 + 26 * a) | 0}%,${alpha.toFixed(3)})`;
      }
      ctx.beginPath(); ctx.arc(d.x, d.y, rad, 0, TAU); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    if (visible && !document.hidden) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf && !dead && visible && !document.hidden) raf = requestAnimationFrame(frame); };
  layout();
  const ro = window.ResizeObserver ? new ResizeObserver(() => { layout(); kick(); }) : null;
  if (ro) ro.observe(root);
  const io = window.IntersectionObserver ? new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); kick(); }) : null;
  if (io) io.observe(root);
  const onVis = () => kick();
  document.addEventListener('visibilitychange', onVis);
  kick();
  // BUI-50: never stuck — a watchdog restarts the loop if a frame was missed (layout changes, observers that never fired)
  const wd = setInterval(() => { if (dead) return clearInterval(wd); if (!W || !dots.length) layout(); if (!visible){ const r = root.getBoundingClientRect(); visible = r.bottom > 0 && r.top < innerHeight && r.width > 0; } kick(); }, 700);
  return {
    setProgress(p){ progress = clamp(Number(p) || 0, 0, 1); kick(); },
    setLight(v){ light = !!v; },
    bloom(){ bloomT0 = performance.now(); kick(); },
    destroy(){ dead = true; clearInterval(wd); if (raf) cancelAnimationFrame(raf); ro && ro.disconnect(); io && io.disconnect(); document.removeEventListener('visibilitychange', onVis); cv.remove(); }
  };
}

/* placeholder shell: dot field + progress pill (the ONLY text), monotonic progress */
function shell(host, ratio, reduceMotion){
  const root = document.createElement('div');
  root.className = 'lzd-ph';
  root.dataset.ratio = ratio;
  root.style.aspectRatio = String(ratioNum(ratio));
  root.setAttribute('role', 'progressbar');
  root.setAttribute('aria-valuemin', '0'); root.setAttribute('aria-valuemax', '100');
  const pill = document.createElement('div');
  pill.className = 'lzd-pill'; pill.textContent = '0%';
  root.appendChild(pill);
  host.appendChild(root);
  const light = isLightBg(host);
  root.classList.toggle('is-light', light);
  const field = mount(root, {light, reduceMotion});
  let pct = 0;
  const set = p => {
    const v = clamp(p, 0, 1);
    if (v < pct) return;
    pct = v;
    const n = Math.floor(v * 100);
    pill.textContent = n + '%';
    root.setAttribute('aria-valuenow', String(n));
    field.setProgress(v);
  };
  return {root, pill, field, set, get: () => pct,
    setRatio(r){ root.dataset.ratio = r; root.style.aspectRatio = String(ratioNum(r)); }};
}

/* drop-in for app.js ImagePlaceholder(host, count) */
function imagePlaceholder(host, o = {}){
  const sh = shell(host, '1:1', o.reduceMotion);
  const total = Math.max(3, Number(o.total) || 8);
  const t0 = performance.now();
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    const el = (performance.now() - t0) / 1000;
    sh.set(Math.min(0.97, 1 - Math.exp(-el / (total * 0.55))));
    setTimeout(tick, 120);
  };
  tick();
  return {
    root: sh.root,
    step(txt){ sh.root.setAttribute('aria-label', String(txt || '')); },
    async reveal(images){
      stopped = true; sh.set(1);
      const img = new Image();
      img.className = 'lzd-media'; img.alt = '';
      img.src = images[0].dataUrl || images[0].url;
      try { await img.decode(); } catch(_){}
      sh.root.appendChild(img);
      sh.field.bloom();
      requestAnimationFrame(() => sh.root.classList.add('reveal'));
      await new Promise(r => setTimeout(r, o.reduceMotion ? 0 : 900));
      sh.field.destroy();
      const g = o.imagesEl(images);
      g.classList.add('noanim');
      sh.root.replaceWith(g);
      return g;
    },
    remove(){ stopped = true; sh.field.destroy(); sh.root.remove(); }
  };
}

/* drop-in for app.js VideoPlaceholder(host, dur, ratio); progress is driven by Nordic events */
function videoPlaceholder(host, o = {}){
  const sh = shell(host, o.ratio || '16:9', o.reduceMotion);
  const est = Math.max(12, Number(o.estSec) || 30);
  let t0 = 0, floor = 0, ceil = 0.06, stopped = false, auto = true;
  // smooth time-based creep inside the current [floor, ceil] band so the % never stalls
  const tick = () => {
    if (stopped) return;
    if (t0 && auto){
      const el = (performance.now() - t0) / 1000;
      const k = 1 - Math.exp(-el / (est * 0.6));
      sh.set(floor + (ceil - floor) * k);
    }
    setTimeout(tick, 100);
  };
  tick();
  return {
    root: sh.root,
    step(txt){ sh.root.setAttribute('aria-label', String(txt || '')); },
    start(){ if (!t0) t0 = performance.now(); },
    setRatio(r){ sh.setRatio(r); },
    band(a, b){ floor = Math.max(sh.get(), a); ceil = Math.max(floor, b); t0 = performance.now(); },
    setProgress(p){ sh.set(p); },
    async reveal(videoObj){
      stopped = true; sh.set(1);
      sh.field.bloom();
      await new Promise(r => setTimeout(r, o.reduceMotion ? 0 : 520));
      sh.field.destroy();
      const card = o.videoEl(videoObj);
      sh.root.replaceWith(card);
      return card;
    },
    remove(){ stopped = true; sh.field.destroy(); sh.root.remove(); }
  };
}

window.LZDots = {mount, imagePlaceholder, videoPlaceholder};

/* =====================================================================================
 * Nordic 1.1 — options dialog
 * ===================================================================================== */
const RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'];
const SECONDS = [3, 4, 5, 8, 10, 15];
const QUALITIES = [{id: 'fast', label: 'Fast 720p', long: 1280}, {id: 'standard', label: 'Balanced 720p', long: 1280}, {id: 'high', label: 'High 1080p', long: 1920}];
const STYLES = [['none', 'No style'], ['cinematic', 'Cinematic'], ['realistic', 'Realistic'], ['anime', 'Anime'], ['3d', '3D animation'], ['claymation', 'Claymation'], ['watercolor', 'Watercolor'], ['neon', 'Neon'], ['vintage', 'Vintage film']];
const MOTIONS = [['subtle', 'Subtle'], ['natural', 'Natural'], ['dynamic', 'Dynamic']];
const CAMERAS = [['auto', 'Auto'], ['static', 'Static'], ['pan', 'Pan'], ['push', 'Push in'], ['orbit', 'Orbit'], ['drone', 'Drone']];
const SAVE_KEY = 'lz.nordic.opts.v1';

function dims(ratio, quality){
  const q = QUALITIES.find(x => x.id === quality) || QUALITIES[1];
  const [a, b] = ratio.split(':').map(Number);
  const big = Math.max(a, b), small = Math.min(a, b);
  const r32 = v => Math.max(256, Math.round(v / 32) * 32);
  const L = r32(q.long), S = r32(q.long * small / big);
  return a >= b ? [L, S] : [S, L];
}
function loadSaved(){ try { return JSON.parse(localStorage.getItem(SAVE_KEY) || '{}') || {}; } catch(_){ return {}; } }

function askOptions(init = {}, h = {}){
  const tr = h.t || (s => s);
  const saved = loadSaved();
  const st = {
    prompt: init.prompt || '',
    ratio: init.ratioExplicit ? init.ratio : (saved.ratio || init.ratio || '16:9'),
    seconds: init.secondsExplicit ? init.seconds : (saved.seconds || init.seconds || 4),
    quality: saved.quality || 'standard',
    style: saved.style || 'cinematic',
    motion: saved.motion || 'natural',
    camera: saved.camera || 'auto',
    seed: '', randomSeed: true,
    negative: saved.negative || '',
    enhance: saved.enhance !== false,
    image: init.image || null, useImage: !!init.image,
    continueFrom: saved.interactionId || null, continueScene: false,
  };
  return new Promise(resolve => {
    const scrim = document.createElement('div');
    scrim.className = 'nd-scrim';
    const opt = (group, val, label, on, extra = '') => `<button type="button" class="nd-opt${on ? ' on' : ''}" data-g="${group}" data-v="${escH(val)}">${extra}${escH(tr(label))}</button>`;
    const ratioIcon = r => { const n = ratioNum(r); const w = n >= 1 ? 26 : Math.round(26 * n), hh = n >= 1 ? Math.round(26 / n) : 26; return `<i style="width:${w}px;height:${hh}px"></i>`; };
    scrim.innerHTML = `
      <div class="nd-dlg" role="dialog" aria-modal="true" aria-label="${escH(NAME)}">
        <div class="nd-hd"><div class="nd-logo"></div><div><h3>${escH(NAME)}</h3><p>${escH(tr('Set up your video'))}</p></div><button type="button" class="nd-x" aria-label="Close">&times;</button></div>
        <div class="nd-bd">
          <div><div class="nd-lbl">${escH(tr('Scene'))}<em>${escH(tr('Describe what happens'))}</em></div>
            <textarea class="nd-ta" dir="auto" maxlength="1500" placeholder="${escH(tr('A paper boat drifting down a rainy neon street…'))}"></textarea></div>
          ${st.continueFrom ? `<label class="nd-src"><span>${escH(tr('Continue previous scene'))}</span><span style="margin-left:auto" class="nd-chk"><input type="checkbox" data-k="continueScene"></span></label>` : ''}
          ${st.image ? `<label class="nd-src"><img alt="" src="${escH(st.image)}"><span>${escH(tr('Animate this image'))}</span><span style="margin-left:auto" class="nd-chk"><input type="checkbox" data-k="useImage" ${st.useImage ? 'checked' : ''}></span></label>` : ''}
          <div><div class="nd-lbl">${escH(tr('Aspect ratio'))}</div><div class="nd-row">${RATIOS.map(r => opt('ratio', r, r, st.ratio === r, ratioIcon(r)).replace('class="nd-opt', 'class="nd-opt nd-ratio')).join('')}</div></div>
          <div class="nd-grid2">
            <div><div class="nd-lbl">${escH(tr('Length'))}</div><div class="nd-seg">${SECONDS.map(s => opt('seconds', s, s + 's', st.seconds === s)).join('')}</div></div>
            <div><div class="nd-lbl">${escH(tr('Quality'))}<em class="nd-res"></em></div><div class="nd-seg">${QUALITIES.map(q => opt('quality', q.id, q.label, st.quality === q.id)).join('')}</div></div>
          </div>
          <div><div class="nd-lbl">${escH(tr('Style'))}</div><div class="nd-row">${STYLES.map(([v, l]) => opt('style', v, l, st.style === v)).join('')}</div></div>
          <div class="nd-grid2">
            <div><div class="nd-lbl">${escH(tr('Motion'))}</div><div class="nd-seg">${MOTIONS.map(([v, l]) => opt('motion', v, l, st.motion === v)).join('')}</div></div>
            <div><div class="nd-lbl">${escH(tr('Camera'))}</div><div class="nd-row">${CAMERAS.map(([v, l]) => opt('camera', v, l, st.camera === v)).join('')}</div></div>
          </div>
          <details class="nd-adv"><summary>${escH(tr('Advanced'))}</summary><div class="nd-advbd">
            <div><div class="nd-lbl">${escH(tr('Seed'))}<em>${escH(tr('Same seed + same settings = same video'))}</em></div>
              <div class="nd-inline"><input class="nd-in nd-seed" inputmode="numeric" placeholder="${escH(tr('Random'))}" disabled><label class="nd-chk"><input type="checkbox" data-k="randomSeed" checked>${escH(tr('Random'))}</label></div></div>
            <div><div class="nd-lbl">${escH(tr('Negative prompt'))}<em>${escH(tr('What to avoid'))}</em></div>
              <input class="nd-in nd-neg" dir="auto" maxlength="400" placeholder="${escH(tr('e.g. text, extra fingers, shaky camera'))}"></div>
            <label class="nd-chk"><input type="checkbox" data-k="enhance" ${st.enhance ? 'checked' : ''}>${escH(tr('Enhance my prompt for better motion'))}</label>
          </div></details>
        </div>
        <div class="nd-ft"><span class="nd-est"></span><button type="button" class="nd-btn nd-cancel">${escH(tr('Cancel'))}</button><button type="button" class="nd-btn nd-go">${escH(tr('Generate video'))}</button></div>
      </div>`;
    document.body.appendChild(scrim);
    const $ = s => scrim.querySelector(s);
    const ta = $('.nd-ta'); ta.value = st.prompt;
    const seedIn = $('.nd-seed'), negIn = $('.nd-neg'); negIn.value = st.negative;
    const refresh = () => {
      const [w, hh] = dims(st.ratio, st.quality);
      $('.nd-res').textContent = w + '×' + hh;
      const lo = {fast: 10, standard: 15, high: 25}[st.quality] + st.seconds * 2, hi = lo * 3;
      $('.nd-est').textContent = tr('Usually') + ' ' + lo + '–' + hi + 's';
    };
    refresh();
    scrim.addEventListener('click', e => {
      const b = e.target.closest('.nd-opt');
      if (b){
        const g = b.dataset.g; let v = b.dataset.v;
        if (g === 'seconds') v = Number(v);
        st[g] = v;
        scrim.querySelectorAll(`.nd-opt[data-g="${g}"]`).forEach(x => x.classList.toggle('on', x === b));
        refresh();
      }
      if (e.target === scrim) close(null);
    });
    scrim.querySelectorAll('input[type=checkbox][data-k]').forEach(c => c.addEventListener('change', () => {
      st[c.dataset.k] = c.checked;
      if (c.dataset.k === 'randomSeed'){ seedIn.disabled = c.checked; if (!c.checked){ seedIn.value = seedIn.value || String(Math.floor(Math.random() * 1e9)); seedIn.focus(); } }
    }));
    const onKey = e => {
      if (e.key === 'Escape'){ e.preventDefault(); close(null); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)){ e.preventDefault(); go(); }
    };
    document.addEventListener('keydown', onKey, true);
    function close(val){
      document.removeEventListener('keydown', onKey, true);
      scrim.classList.remove('on');
      setTimeout(() => scrim.remove(), 220);
      resolve(val);
    }
    function go(){
      const prompt = ta.value.trim();
      if (!prompt && !(st.image && st.useImage)){ ta.focus(); ta.style.borderColor = '#ff6b81'; return; }
      const out = {
        prompt, ratio: st.ratio, seconds: st.seconds, quality: st.quality, style: st.style, motion: st.motion, camera: st.camera,
        seed: st.randomSeed ? null : (parseInt(String(seedIn.value).replace(/\D/g, ''), 10) || 0),
        negative: negIn.value.trim(), enhance: !!st.enhance, image: (st.image && st.useImage) ? st.image : null, continueFrom: st.continueScene ? st.continueFrom : null
      };
      try { localStorage.setItem(SAVE_KEY, JSON.stringify({ratio: out.ratio, seconds: out.seconds, quality: out.quality, style: out.style, motion: out.motion, camera: out.camera, negative: out.negative, enhance: out.enhance})); } catch(_){}
      close(out);
    }
    $('.nd-go').onclick = go;
    $('.nd-cancel').onclick = () => close(null);
    $('.nd-x').onclick = () => close(null);
    requestAnimationFrame(() => { scrim.classList.add('on'); try { ta.focus({preventScroll: true}); ta.setSelectionRange(ta.value.length, ta.value.length); } catch(_){} });
  });
}

/* =====================================================================================
 * Nordic 1.1 — generation (server stream first, then the same public tiers straight from the
 * user's own connection when the server's shared quota is busy)
 * ===================================================================================== */
const abortErr = () => { try { return new DOMException('Aborted', 'AbortError'); } catch(_){ const e = new Error('Aborted'); e.name = 'AbortError'; return e; } };
const authHeaders = () => { const h = {'Content-Type': 'application/json'}; const tk = localStorage.getItem('lz.authToken'); if (tk) h['x-lz-token'] = tk; return h; };

async function readSSE(res, onEvent, signal){
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;){
      if (signal && signal.aborted) throw abortErr();
      const {value, done} = await reader.read();
      if (done) break;
      buf += dec.decode(value, {stream: true});
      let i;
      while ((i = buf.indexOf('\n')) >= 0){
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        let m; try { m = JSON.parse(line.slice(5)); } catch(_){ continue; }
        const r = onEvent(m);
        if (r !== undefined) return r;
      }
    }
  } finally { try { reader.cancel(); } catch(_){} }
  return undefined;
}

function progressMapper(ph){
  // stage → progress band
  return ev => {
    if (!ph) return;
    if (ph.start) ph.start();
    const s = ev.stage;
    if (s === 'start') ph.band && ph.band(0.02, 0.08);
    else if (s === 'keyframe') ph.band && ph.band(0.06, 0.16);
    else if (s === 'queue') ph.band && ph.band(0.08, 0.16);
    else if (s === 'render'){
      if (typeof ev.pct === 'number'){ ph.setProgress && ph.setProgress(0.16 + 0.72 * ev.pct); ph.band && ph.band(0.16 + 0.72 * ev.pct, Math.min(0.9, 0.2 + 0.72 * ev.pct)); }
      else ph.band && ph.band(0.16, 0.86);
    }
    else if (s === 'download') ph.band && ph.band(0.9, 0.97);
  };
}

async function generateViaServer(req, {signal, onStage}){
  const res = await fetch('/api/nordic/generate', {method: 'POST', headers: authHeaders(), body: JSON.stringify(req), signal});
  if (res.status === 429 || res.status === 401 || res.status === 403){
    const j = await res.json().catch(() => ({}));
    const e = new Error(j.error || 'You reached your plan limit for videos today.');
    e.userFacing = true; e.code = j.code || 'TIER_LIMIT'; e.limit = j;
    throw e;
  }
  if (!res.ok || !res.body) return {busy: true};
  const out = await readSSE(res, m => {
    if (m.type === 'stage') onStage(m);
    else if (m.type === 'done') return {ok: true, ...m};
    else if (m.type === 'error') return {busy: m.code === 'NORDIC_BUSY', error: m.error};
  }, signal);
  return out || {busy: true};
}

/* --- browser-side tiers (same public models; quota is the user's own connection) --- */
const cool = new Map();
const hot = id => (cool.get(id) || 0) <= Date.now();
const COOL_MS = 6 * 60 * 1000;
const B_TIERS = [
  {id: 'b1', base: 'https://lightricks-ltx-video-distilled.hf.space', cap: 1024, min: 256, step: 32,
    data: (r, d, f, seed, prompt, neg) => ({api: f ? 'image_to_video' : 'text_to_video', data: [prompt, neg, f, null, d[1], d[0], f ? 'image-to-video' : 'text-to-video', r.seconds, 9, seed, false, 1, r.quality !== 'fast']})},
  {id: 'b2', base: 'https://lightricks-ltx-2-5.hf.space', cap: 1536, min: 512, step: 64,
    data: (r, d, f, seed, prompt) => ({api: 'run', data: [prompt, f, d[1], d[0], r.seconds, seed, 'conv', false, false, false]})},
  {id: 'b3', base: 'https://zai-org-cogvideox-5b-space.hf.space', fixed: [720, 480],
    data: (r, d, f, seed, prompt) => ({api: 'generate', data: [prompt, f, null, 0.8, seed, false, false]})},
];
const STYLE_TEXT = {cinematic: 'cinematic film look, anamorphic lens, shallow depth of field, dramatic lighting, color graded', realistic: 'photorealistic, natural lighting, high detail', anime: 'anime style, cel shaded, vibrant colors, clean line art', '3d': 'stylized 3D animated film render, soft global illumination', claymation: 'claymation stop-motion style, handmade clay textures', watercolor: 'animated watercolor painting, soft bleeding pigments', neon: 'neon cyberpunk aesthetic, glowing magenta and cyan lights, wet reflective surfaces', vintage: 'vintage 16mm film, warm grain, faded colors'};
const MOTION_TEXT = {subtle: 'gentle subtle motion, calm and slow movement', natural: 'smooth natural motion', dynamic: 'dynamic energetic motion, fast action, strong movement'};
const CAMERA_TEXT = {static: 'locked-off static camera', pan: 'slow horizontal camera pan', push: 'slow dolly push-in toward the subject', orbit: 'camera orbits around the subject', drone: 'sweeping aerial drone shot'};
const fullPrompt = r => [r.prompt, STYLE_TEXT[r.style], CAMERA_TEXT[r.camera], MOTION_TEXT[r.motion] || MOTION_TEXT.natural].filter(Boolean).join(', ').slice(0, 1800);
const fullNeg = r => (r.negative ? r.negative + ', ' : '') + 'worst quality, low quality, blurry, jittery, distorted, static frame, watermark, text, subtitles';
function bDims(r, t){
  if (t.fixed) return t.fixed;
  const q = QUALITIES.find(x => x.id === r.quality) || QUALITIES[1];
  const [a, b] = r.ratio.split(':').map(Number);
  const big = Math.max(a, b), small = Math.min(a, b);
  let long = Math.min(t.cap, q.long), short = long * small / big;
  if (short < t.min){ short = t.min; long = Math.min(t.cap, t.min * big / small); }
  const rs = v => Math.max(t.min, Math.round(v / t.step) * t.step);
  return a >= b ? [rs(long), rs(short)] : [rs(short), rs(long)];
}
async function gradioRun(base, api, data, signal, onStage){
  const cfg = await (await fetch(base + '/config', {signal})).json();
  const deps = cfg.dependencies || [];
  let fn = -1;
  deps.forEach((d, i) => { if (d && d.api_name === api) fn = typeof d.id === 'number' ? d.id : i; });
  if (fn < 0) throw new Error('endpoint');
  const session = 'lzb' + Math.random().toString(36).slice(2, 12);
  const j = await fetch(base + '/gradio_api/queue/join', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({data, fn_index: fn, session_hash: session, event_data: null, trigger_id: null}), signal});
  if (!j.ok) throw new Error('join ' + j.status);
  const s = await fetch(base + '/gradio_api/queue/data?session_hash=' + session, {signal});
  if (!s.ok || !s.body) throw new Error('data ' + s.status);
  const out = await readSSE(s, m => {
    if (m.msg === 'estimation'){ onStage({stage: 'queue'}); if ((m.rank_eta || 0) > 120) return {err: 'queue'}; }
    else if (m.msg === 'process_starts') onStage({stage: 'render'});
    else if (m.msg === 'progress'){ const pd = m.progress_data && m.progress_data[0]; if (pd && pd.length) onStage({stage: 'render', pct: pd.index / pd.length}); }
    else if (m.msg === 'process_completed') return (m.success && !(m.output && m.output.error)) ? {data: (m.output && m.output.data) || []} : {err: String((m.output && m.output.error) || 'failed')};
  }, signal);
  if (!out || out.err) throw new Error((out && out.err) || 'closed');
  const item = out.data[0]; const f = (item && item.video) || item;
  const url = f && (f.url || (f.path ? base + '/gradio_api/file=' + f.path : null));
  if (!url) throw new Error('no video');
  return url;
}
async function uploadImage(base, dataUrl, signal){
  const blob = await (await fetch(dataUrl)).blob();
  const fd = new FormData(); fd.append('files', blob, 'frame.' + ((blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg')));
  const r = await fetch(base + '/gradio_api/upload', {method: 'POST', body: fd, signal});
  if (!r.ok) throw new Error('upload');
  const p = (await r.json())[0];
  return {path: p, orig_name: 'frame.png', mime_type: blob.type, meta: {_type: 'gradio.FileData'}};
}
const blobToDataUrl = b => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b); });
async function generateInBrowser(req, {signal, onStage}){
  const seed = req.seed == null ? Math.floor(Math.random() * 2e9) : req.seed;
  for (const t of B_TIERS){
    if (!hot(t.id)) continue;
    if (signal && signal.aborted) throw abortErr();
    const ctl = new AbortController(); const onAb = () => ctl.abort(); signal && signal.addEventListener('abort', onAb, {once: true});
    const timer = setTimeout(() => ctl.abort(), 170000);
    try {
      onStage({stage: 'start'});
      const f = req.image ? await uploadImage(t.base, req.image, ctl.signal) : null;
      const d = bDims(req, t);
      const {api, data} = t.data({...req, seconds: Math.min(5, req.seconds)}, d, f, seed, fullPrompt(req), fullNeg(req));
      const url = await gradioRun(t.base, api, data, ctl.signal, onStage);
      onStage({stage: 'download'});
      const blob = await (await fetch(url, {signal: ctl.signal})).blob();
      if (blob.size < 4096) throw new Error('tiny');
      const dataUrl = await blobToDataUrl(blob.type.startsWith('video/') ? blob : new Blob([blob], {type: 'video/mp4'}));
      return {ok: true, dataUrl, mimeType: 'video/mp4', width: d[0], height: d[1], seconds: t.fixed ? 6 : Math.min(5, req.seconds), seed};
    } catch(e){
      if (signal && signal.aborted) throw abortErr();
      try { console.debug('[nordic] node', t.id, 'unavailable:', String(e && e.message || e).slice(0, 160)); } catch(_){}
      cool.set(t.id, Date.now() + COOL_MS);
      onStage({stage: 'switch'});
    } finally { clearTimeout(timer); signal && signal.removeEventListener('abort', onAb); }
  }
  return null;
}

async function director(LZ, scene, o, signal, turnId){
  if (!LZ || !LZ.chatJSON) return null;
  const ctl = new AbortController(); const onAb = () => ctl.abort(); signal && signal.addEventListener('abort', onAb, {once: true});
  const timer = setTimeout(() => ctl.abort(), 9000);
  try {
    const j = await LZ.chatJSON([
      {role: 'system', content: 'You write prompts for a text-to-video diffusion model called Nordic 1.1. Output JSON {"title":"<3-5 word title in the user\'s language>","prompt":"<one vivid English paragraph, max 70 words: the subject, the ACTION and how things MOVE over time, camera movement, lighting, setting. Concrete visual nouns, no lists, no text overlays>"}'},
      {role: 'user', content: `Scene: "${scene}"\nStyle: ${o.style}\nMotion: ${o.motion}\nCamera: ${o.camera}\nLength: ${o.seconds}s\nAspect: ${o.ratio}${o.image ? '\nThe video starts from the attached image.' : ''}`}
    ], {tier: 'stark', turnId: turnId || '', signal: ctl.signal, maxTokens: 300});
    return j && j.prompt ? j : null;
  } catch(e){
    if (e && (e.code === 'STARK_LIMIT_REACHED' || e.code === 'LIMIT_REACHED')) throw e;
    return null;
  } finally { clearTimeout(timer); signal && signal.removeEventListener('abort', onAb); }
}

/* replaces app.js toolVideo(text, ctx) */
async function toolVideo(text, ctx, h = {}){
  const {work, signal, ph, um} = ctx;
  const tr = h.t || (s => s);
  const step = txt => { try { work && work.log(txt); } catch(_){} if (ph && ph.step) ph.step(tr(txt)); };
  const raw = String(text || '');
  const durMatch = raw.match(/\b(1[0-5]|[1-9])\s*(?:s|sec|secs|seconds?|שניות)\b/i);
  let ratio = '16:9', ratioExplicit = true;
  if (/\b9:16\b|portrait|vertical|reels|tiktok|shorts|סטורי|טיקטוק/i.test(raw)) ratio = '9:16';
  else if (/\b1:1\b|square|ריבוע|אינסטגרם/i.test(raw)) ratio = '1:1';
  else if (/\b4:3\b/i.test(raw)) ratio = '4:3';
  else if (/\b3:4\b/i.test(raw)) ratio = '3:4';
  else if (!/\b16:9\b|landscape|widescreen/i.test(raw)) ratioExplicit = false;
  const atts = (um && um.attachments) || [];
  const imgAtt = atts.find(a => a.kind === 'image');
  const srcImg = imgAtt ? (imgAtt.dataUrl || imgAtt.url) : null;
  const LEAD = /^\s*(?:please\s+)?(?:(?:can|could)\s+you\s+)?(?:make|create|generate|render|produce|give|build|shoot)\s+(?:me\s+)?(?:an?\s+)?(?:\d+\s*(?:-|\s)?(?:s|sec|secs|seconds?)\s+(?:long\s+)?)?(?:(?:short|quick|cinematic|vertical|portrait|square|horizontal|landscape|widescreen|ai|tiktok|reels?)\s+)*(?:video|clip|movie|animation|film|reel)\s*(?:of|about|showing|where|with|that shows)?\s*/i;
  const LEAD_HE = /^\s*(?:תיצור|צור|תכין|הכן|תעשה)\s+(?:לי\s+)?(?:סרטון|וידאו|קליפ|אנימציה)\s*(?:של|על|שבו|עם)?\s*/;
  let scene = raw.replace(LEAD, '').replace(LEAD_HE, '').replace(/\b([1-8])\s*(?:s|sec|secs|seconds?|שניות)\b/gi, '').replace(/\b(16:9|9:16|1:1|4:3|3:4)\b/gi, '').replace(/\s{2,}/g, ' ').trim();
  scene = scene.replace(/^(?:of|about|showing|with|where)\s+/i, '').replace(/^[,.:;\-\s]+/, '');
  if (scene.length < 4) scene = raw.trim();

  step('Waiting for your video settings…');
  const o = await askOptions({prompt: scene, ratio, ratioExplicit, seconds: durMatch ? clamp(parseInt(durMatch[1], 10), 3, 15) : 4, secondsExplicit: !!durMatch, image: srcImg}, {t: tr});
  if (!o) throw abortErr();
  if (signal && signal.aborted) throw abortErr();
  if (ph && ph.setRatio) ph.setRatio(o.ratio);
  if (ph && ph.start) ph.start();
  if (ph && ph.band) ph.band(0.01, 0.12);

  let title = '', prompt = o.prompt;
  if (o.enhance && o.prompt){
    step('Planning the shot…');
    const d = await director(window.LZ, o.prompt, o, signal, ctx.turnId);
    if (d){ prompt = d.prompt; title = d.title || ''; }
  }
  const req = {prompt, negative: o.negative, ratio: o.ratio, seconds: o.seconds, quality: o.quality, style: o.style, motion: o.motion, camera: o.camera, seed: o.seed, image: o.image, continueFrom: o.continueFrom || null};
  const mapStage = progressMapper(ph);
  let lastLog = '';
  const onStage = ev => {
    mapStage(ev);
    const msg = ev.stage === 'queue' ? 'Nordic 1.1 · waiting for a render slot' : ev.stage === 'render' ? 'Nordic 1.1 · rendering frames' : ev.stage === 'keyframe' ? 'Nordic 1.1 · composing the first frame' : ev.stage === 'download' ? 'Nordic 1.1 · finishing the clip' : ev.stage === 'switch' ? 'Nordic 1.1 · switching render node' : '';
    if (msg && msg !== lastLog){ lastLog = msg; step(msg); }
  };
  const t0 = performance.now();
  let res = await generateViaServer(req, {signal, onStage});
  if (!res || !res.ok){
    res = await generateInBrowser(req, {signal, onStage});
  }
  if (!res || !res.ok){
    const e = new Error(tr('Nordic 1.1 is busy right now. Please try again in a minute.'));
    e.userFacing = true; throw e;
  }
  if (res.interactionId) { try { const sv = loadSaved(); sv.interactionId = res.interactionId; localStorage.setItem(SAVE_KEY, JSON.stringify(sv)); } catch(_){} }
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const heb = h.isHeb ? h.isHeb(raw) : /[\u0590-\u05FF]/.test(raw);
  const meta = `${res.seconds}s · ${o.ratio} · ${res.width}×${res.height}`;
  return {
    content: heb ? `הסרטון מוכן (${meta}). נוצר ב-${secs} שניות עם ${NAME}.` : `Your video is ready (${meta}), made in ${secs}s with ${NAME}.`,
    video: {
      nordic: true, isNeuralVideo: true, dataUrl: res.dataUrl, mimeType: res.mimeType || 'video/mp4',
      provider: NAME, model: 'nordic-1.1', title: title || (o.prompt || scene).slice(0, 60), prompt, userPrompt: o.prompt,
      duration: res.seconds, ratio: o.ratio, width: res.width, height: res.height, seed: res.seed,
      quality: o.quality, style: o.style, motion: o.motion, camera: o.camera, interactionId: res.interactionId || null, ms: Math.round(performance.now() - t0)
    }
  };
}

/* finished video card (replaces app.js videoEl for Nordic videos) */
const ICON_DL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>';
const ICON_CP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
function videoCard(vid, h = {}){
  const card = document.createElement('div');
  card.className = 'nd-card gen-video-card';
  card.dataset.ratio = vid.ratio || '16:9';
  const meta = [vid.duration ? vid.duration + 's' : '', vid.ratio || '', vid.width && vid.height ? vid.width + '×' + vid.height : '', NAME].filter(Boolean).join(' · ');
  card.innerHTML = `
    <video controls autoplay loop muted playsinline preload="auto" style="aspect-ratio:${vid.width && vid.height ? vid.width + '/' + vid.height : ratioNum(vid.ratio)}"></video>
    <div class="nd-cbar">
      <div class="nd-ct"><b dir="auto">${escH(vid.title || 'Video')}</b><span>${escH(meta)}</span></div>
      <div class="nd-ca">
        <button type="button" class="nd-ib nd-cp" title="Copy prompt">${ICON_CP}<span>Prompt</span></button>
        <button type="button" class="nd-ib prim nd-dl">${ICON_DL}<span>Download</span></button>
      </div>
    </div>`;
  const v = card.querySelector('video');
  let blobUrl = '';
  const src = vid.dataUrl || vid.url || '';
  if (/^data:/.test(src)){
    fetch(src).then(r => r.blob()).then(b => { blobUrl = URL.createObjectURL(b); v.src = blobUrl; }).catch(() => { v.src = src; });
  } else v.src = src;
  const ext = String(vid.mimeType || '').includes('webm') ? '.webm' : '.mp4';
  card.querySelector('.nd-dl').onclick = () => {
    const name = 'nordic-' + String(vid.title || 'video').toLowerCase().replace(/[^a-z0-9\u0590-\u05ff]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40) + '-' + Date.now() + ext;
    if (h.download) h.download(src, name);
    else { const a = document.createElement('a'); a.href = blobUrl || src; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
  };
  const cp = card.querySelector('.nd-cp');
  cp.onclick = async () => {
    try { if (h.copyText) await h.copyText(vid.prompt || ''); else await navigator.clipboard.writeText(vid.prompt || ''); } catch(_){}
    const s = cp.querySelector('span'); s.textContent = 'Copied'; setTimeout(() => s.textContent = 'Prompt', 1800);
  };
  return card;
}

window.LZNordic = {NAME, askOptions, toolVideo, videoCard, generateViaServer, generateInBrowser};
})();
