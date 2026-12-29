/* Science AI — הנדסת חשמל שנה ג׳: 20 כלים אינטראקטיביים (חישוב מקומי + שאל AI)
   חשוף: window.LZScience = { open(tool?), close() }  |  תמיכה ב-?science=1 / ?science=<tool> */
(function () {
  'use strict';
  if (window.LZScience && !window.LZScience.__lzStub) return;

  /* ---------- טעינת CSS צמוד (אם לא נטען בעמוד) ---------- */
  (function loadCss() {
    try {
      if (document.querySelector('link[data-lz-science-css]')) return;
      var src = (document.currentScript && document.currentScript.src) || '';
      var href = src ? src.replace(/science-ai\.js(\?.*)?$/, 'science-ai.css') : '/science-ai.css';
      var l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = href; l.setAttribute('data-lz-science-css', '1');
      document.head.appendChild(l);
    } catch (e) { /* העמוד יכול לטעון את ה-CSS בעצמו */ }
  })();

  /* ---------- עזרי חישוב ---------- */
  function n(v, id, def) { var x = parseFloat(v && v[id]); return isFinite(x) ? x : (def || 0); }
  function fmt(x, d) {
    if (x === null || x === undefined || !isFinite(x)) return '—';
    if (x !== 0 && (Math.abs(x) >= 1e7 || Math.abs(x) < 1e-4)) return x.toExponential(3);
    var s = Number(x).toFixed(d === undefined ? 4 : d);
    return s.replace(/\.?0+$/, '') || '0';
  }
  function eng(x, unit) {
    if (!isFinite(x)) return '—';
    if (x === 0) return '0 ' + (unit || '');
    var p = [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
    var a = Math.abs(x);
    for (var i = 0; i < p.length; i++) if (a >= p[i][0] || i === p.length - 1) return fmt(x / p[i][0], 4) + ' ' + p[i][1] + (unit || '');
    return fmt(x) + ' ' + (unit || '');
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function qfunc(x) { // Q(x) בקירוב Abramowitz-Stegun
    if (x < 0) return 1 - qfunc(-x);
    var t = 1 / (1 + 0.2316419 * x);
    var d = 0.3989422804014327 * Math.exp(-x * x / 2);
    return d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  }
  function parseVal(s) { // ערך SPICE: 1k, 2.2meg, 10m(=מילי), 100u, 5n
    var m = String(s).trim().match(/^([-+0-9.eE]+)\s*([a-zA-Z]*)$/); if (!m) return NaN;
    var suf = m[2].toLowerCase(), mult = 1;
    if (suf.indexOf('meg') === 0) mult = 1e6;
    else if (suf[0] === 't') mult = 1e12; else if (suf[0] === 'g') mult = 1e9;
    else if (suf[0] === 'k') mult = 1e3; else if (suf[0] === 'm') mult = 1e-3;
    else if (suf[0] === 'u' || suf[0] === 'µ') mult = 1e-6;
    else if (suf[0] === 'n') mult = 1e-9; else if (suf[0] === 'p') mult = 1e-12;
    else if (suf[0] === 'f') mult = 1e-15;
    return parseFloat(m[1]) * mult;
  }
  function solveLin(A, b) { // גאוס עם pivot חלקי
    var N = b.length, M = A.map(function (r, i) { return r.concat([b[i]]); });
    for (var c = 0; c < N; c++) {
      var piv = c; for (var r = c + 1; r < N; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-14) return null;
      var tmp = M[c]; M[c] = M[piv]; M[piv] = tmp;
      for (var r2 = 0; r2 < N; r2++) { if (r2 === c) continue; var f = M[r2][c] / M[c][c]; for (var k = c; k <= N; k++) M[r2][k] -= f * M[c][k]; }
    }
    return M.map(function (r, i) { return r[N] / r[i]; });
  }
  var STOP = 'של את על עם הוא היא לא זה זו כי גם או אם מן אל בין אחר לפני יותר מאוד יש אין היה להיות כל כך רק אז שם כאן מה מי איך למה מתי the and for with that this from are was were has have will can its per';
  function keywords(text, top) {
    var freq = {};
    String(text || '').toLowerCase().replace(/[^a-z0-9א-ת\s-]/g, ' ').split(/\s+/).forEach(function (w) {
      if (w.length > 2 && STOP.indexOf(' ' + w + ' ') < 0) freq[w] = (freq[w] || 0) + 1;
    });
    return Object.keys(freq).map(function (w) { return [w, freq[w]]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, top || 12);
  }
  function sentences(text) {
    return String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?。])\s+|\n+/).map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 25; });
  }

  /* ---------- ציור גרפים (אפור בלבד, מקסימום #c8c8c8) ---------- */
  var G1 = '#c8c8c8', G2 = '#8f8f8f', G3 = '#5c5c5c', GRID = '#262626', AXIS = '#4a4a4a', TXT = '#9a9a9a';
  function drawPlot(ctx, x, y, w, h, series, opts) {
    opts = opts || {};
    var padL = 52, padR = 12, padT = 22, padB = 30, iw = w - padL - padR, ih = h - padT - padB;
    var xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    series.forEach(function (s) { s.pts.forEach(function (p) {
      if (!isFinite(p[0]) || !isFinite(p[1])) return;
      var px = opts.logx ? Math.log10(Math.max(p[0], 1e-12)) : p[0];
      xmin = Math.min(xmin, px); xmax = Math.max(xmax, px); ymin = Math.min(ymin, p[1]); ymax = Math.max(ymax, p[1]);
    }); });
    if (!isFinite(xmin)) { xmin = 0; xmax = 1; ymin = 0; ymax = 1; }
    if (xmax === xmin) xmax = xmin + 1; if (ymax === ymin) { ymax += 1; ymin -= 1; }
    var ypad = (ymax - ymin) * 0.08; ymax += ypad; ymin -= ypad;
    function X(v) { var px = opts.logx ? Math.log10(Math.max(v, 1e-12)) : v; return x + padL + (px - xmin) / (xmax - xmin) * iw; }
    function Y(v) { return y + padT + (ymax - v) / (ymax - ymin) * ih; }
    ctx.font = '11px system-ui,sans-serif'; ctx.fillStyle = TXT; ctx.strokeStyle = GRID; ctx.lineWidth = 1;
    for (var i = 0; i <= 4; i++) {
      var gy = y + padT + ih * i / 4, gv = ymax - (ymax - ymin) * i / 4;
      ctx.beginPath(); ctx.moveTo(x + padL, gy); ctx.lineTo(x + padL + iw, gy); ctx.stroke();
      ctx.textAlign = 'left'; ctx.fillText(fmt(gv, 3), x + 4, gy + 4);
      var gx = x + padL + iw * i / 4, xv = xmin + (xmax - xmin) * i / 4;
      ctx.beginPath(); ctx.moveTo(gx, y + padT); ctx.lineTo(gx, y + padT + ih); ctx.stroke();
      ctx.textAlign = 'center'; ctx.fillText(fmt(opts.logx ? Math.pow(10, xv) : xv, 3), gx, y + padT + ih + 16);
    }
    ctx.strokeStyle = AXIS; ctx.strokeRect(x + padL, y + padT, iw, ih);
    if (ymin < 0 && ymax > 0) { ctx.strokeStyle = '#3d3d3d'; ctx.beginPath(); ctx.moveTo(x + padL, Y(0)); ctx.lineTo(x + padL + iw, Y(0)); ctx.stroke(); }
    if (opts.title) { ctx.fillStyle = '#b8b8b8'; ctx.textAlign = 'center'; ctx.font = 'bold 12px system-ui,sans-serif'; ctx.fillText(opts.title, x + w / 2, y + 14); }
    if (opts.xlabel) { ctx.fillStyle = TXT; ctx.font = '11px system-ui,sans-serif'; ctx.textAlign = 'right'; ctx.fillText(opts.xlabel, x + w - 6, y + h - 4); }
    series.forEach(function (s, si) {
      ctx.strokeStyle = s.color || [G1, G2, G3][si % 3]; ctx.lineWidth = s.width || 2;
      ctx.setLineDash(s.dash || []); ctx.beginPath(); var started = false;
      s.pts.forEach(function (p) { if (!isFinite(p[0]) || !isFinite(p[1])) return; var cx = X(p[0]), cy = Y(p[1]); if (!started) { ctx.moveTo(cx, cy); started = true; } else ctx.lineTo(cx, cy); });
      ctx.stroke(); ctx.setLineDash([]);
      if (s.mark) { ctx.fillStyle = G1; ctx.beginPath(); ctx.arc(X(s.mark[0]), Y(s.mark[1]), 5, 0, 7); ctx.fill(); }
      if (s.label) { ctx.fillStyle = s.color || G1; ctx.textAlign = 'left'; ctx.font = '11px system-ui,sans-serif'; ctx.fillText(s.label, x + padL + 8 + si * 130, y + padT + 14); }
    });
  }
  function drawBars(ctx, x, y, w, h, bars, opts) {
    opts = opts || {};
    var vals = bars.values, labels = bars.labels;
    var max = Math.max.apply(null, vals.concat([1e-12])), min = Math.min.apply(null, vals.concat([0]));
    var padL = 52, padT = 22, padB = 34, iw = w - padL - 12, ih = h - padT - padB;
    function Y(v) { return y + padT + (max - v) / (max - min || 1) * ih; }
    ctx.font = '11px system-ui,sans-serif'; ctx.fillStyle = TXT; ctx.strokeStyle = GRID;
    for (var i = 0; i <= 4; i++) { var gv = min + (max - min) * i / 4; ctx.beginPath(); ctx.moveTo(x + padL, Y(gv)); ctx.lineTo(x + padL + iw, Y(gv)); ctx.stroke(); ctx.textAlign = 'left'; ctx.fillText(fmt(gv, 3), x + 4, Y(gv) + 4); }
    if (opts.title) { ctx.fillStyle = '#b8b8b8'; ctx.textAlign = 'center'; ctx.font = 'bold 12px system-ui,sans-serif'; ctx.fillText(opts.title, x + w / 2, y + 14); }
    var bw = iw / Math.max(vals.length, 1);
    vals.forEach(function (v, i) {
      ctx.fillStyle = i % 2 ? '#6f6f6f' : '#a8a8a8';
      var bx = x + padL + i * bw + bw * 0.18, bwid = bw * 0.64;
      ctx.fillRect(bx, Math.min(Y(v), Y(0)), bwid, Math.abs(Y(0) - Y(v)) || 2);
      ctx.fillStyle = TXT; ctx.font = '10.5px system-ui,sans-serif'; ctx.textAlign = 'center';
      ctx.save(); ctx.translate(bx + bwid / 2, y + padT + ih + 8); if (String(labels[i]).length > 7) { ctx.rotate(-0.5); ctx.textAlign = 'right'; }
      ctx.fillText(String(labels[i]).slice(0, 14), 0, 8); ctx.restore();
      ctx.fillStyle = '#b8b8b8'; ctx.textAlign = 'center'; ctx.fillText(fmt(v, 3), bx + bwid / 2, Math.min(Y(v), Y(0)) - 4);
    });
  }
  function renderCanvas(canvas, out) {
    var dpr = window.devicePixelRatio || 1, w = canvas.clientWidth || 700, h = canvas.clientHeight || 320;
    canvas.width = w * dpr; canvas.height = h * dpr;
    var ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#080808'; ctx.fillRect(0, 0, w, h);
    if (!out) return;
    if (out.draw) out.draw(ctx, w, h);
    else if (out.dual) { drawPlot(ctx, 0, 0, w, h / 2, out.dual[0].series, out.dual[0]); drawPlot(ctx, 0, h / 2, w, h / 2, out.dual[1].series, out.dual[1]); }
    else if (out.bars) drawBars(ctx, 0, 0, w, h, out.bars, out);
    else if (out.series) drawPlot(ctx, 0, 0, w, h, out.series, out);
  }

  /* שדות: [id, תווית, ברירת מחדל, סוג n/t/s/ta, אפשרויות] */
  var TOOLS = [
  { id: 'circuit', icon: '⌁', title: 'פותר מעגלים + סכמה', desc: 'מחלק מתח, טורי/מקבילי, זרמים והספקים עם שרטוט סכמה חי.',
    fields: [['mode', 'סוג מעגל', 'divider', 's', [['divider', 'מחלק מתח R1–R2 + עומס RL'], ['series', 'טורי R1+R2'], ['parallel', 'מקבילי R1∥R2']]],
      ['vin', 'Vin [V]', 12, 'n'], ['r1', 'R1 [Ω]', 1000, 'n'], ['r2', 'R2 [Ω]', 2000, 'n'], ['rl', 'RL עומס [Ω] (0 = בלי)', 10000, 'n']],
    compute: function (v) {
      var Vin = n(v, 'vin'), R1 = Math.max(n(v, 'r1'), 1e-9), R2 = Math.max(n(v, 'r2'), 1e-9), RL = n(v, 'rl'), mode = v.mode, lines = [], Vout, Itot, Req;
      if (mode === 'series') { Req = R1 + R2; Itot = Vin / Req; Vout = Itot * R2; lines.push('חיבור טורי: Req = R1+R2 = ' + eng(Req, 'Ω'), 'I = Vin/Req = ' + eng(Itot, 'A'), 'V_R1 = ' + eng(Itot * R1, 'V') + ' , V_R2 (=Vout) = ' + eng(Vout, 'V')); }
      else if (mode === 'parallel') { Req = R1 * R2 / (R1 + R2); Itot = Vin / Req; Vout = Vin; lines.push('חיבור מקבילי: Req = R1∥R2 = ' + eng(Req, 'Ω'), 'I1 = ' + eng(Vin / R1, 'A') + ' , I2 = ' + eng(Vin / R2, 'A') + ' , Itot = ' + eng(Itot, 'A')); }
      else {
        var Rp = RL > 0 ? R2 * RL / (R2 + RL) : R2; Req = R1 + Rp; Itot = Vin / Req; Vout = Vin * Rp / Req;
        lines.push('מחלק מתח: R2∥RL = ' + eng(Rp, 'Ω') + ' , Req = ' + eng(Req, 'Ω'),
          'Vout = Vin·(R2∥RL)/(R1+R2∥RL) = ' + eng(Vout, 'V') + '  (יחס ' + fmt(Vout / (Vin || 1), 4) + ')',
          'I_R1 = ' + eng(Itot, 'A') + ' , I_R2 = ' + eng(Vout / R2, 'A') + (RL > 0 ? ' , I_RL = ' + eng(Vout / RL, 'A') : ''),
          'מתח תבנין Vth = ' + eng(Vin * R2 / (R1 + R2), 'V') + ' , Rth = R1∥R2 = ' + eng(R1 * R2 / (R1 + R2), 'Ω'));
      }
      lines.push('P_R1 = ' + eng(Math.pow(mode === 'parallel' ? Vin : Itot * R1, 2) / R1, 'W') + ' , P_R2 = ' + eng(Vout * Vout / R2, 'W') + ' , P_מקור = ' + eng(Vin * Itot, 'W'));
      return { text: lines.join('\n'), draw: function (ctx, w, h) {
        ctx.strokeStyle = G1; ctx.lineWidth = 2; ctx.fillStyle = '#b8b8b8'; ctx.font = '13px system-ui,sans-serif';
        var x0 = w * 0.16, x1 = w * 0.55, x2 = w * 0.84, yt = h * 0.24, yb = h * 0.78;
        function wire(a, b, c, d) { ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke(); }
        function resistorH(cx, cy, label) { ctx.beginPath(); ctx.moveTo(cx - 42, cy); for (var i = 0; i < 6; i++) ctx.lineTo(cx - 35 + i * 14, cy + (i % 2 ? 9 : -9)); ctx.lineTo(cx + 42, cy); ctx.stroke(); ctx.textAlign = 'center'; ctx.fillText(label, cx, cy - 18); }
        function resistorV(cx, cy, label) { ctx.beginPath(); ctx.moveTo(cx, cy - 42); for (var i = 0; i < 6; i++) ctx.lineTo(cx + (i % 2 ? 9 : -9), cy - 35 + i * 14); ctx.lineTo(cx, cy + 42); ctx.stroke(); ctx.textAlign = 'left'; ctx.fillText(label, cx + 16, cy + 4); }
        ctx.beginPath(); ctx.arc(x0, (yt + yb) / 2, 24, 0, 7); ctx.stroke();
        ctx.textAlign = 'center'; ctx.fillText('Vin', x0, (yt + yb) / 2 + 4); ctx.fillText(fmt(Vin) + 'V', x0, (yt + yb) / 2 + 44);
        wire(x0, yt, x0, (yt + yb) / 2 - 24); wire(x0, (yt + yb) / 2 + 24, x0, yb); wire(x0, yb, x2, yb);
        if (mode === 'parallel') {
          wire(x0, yt, x2, yt); resistorV(x1, (yt + yb) / 2, 'R1 ' + eng(R1, 'Ω')); resistorV(x2, (yt + yb) / 2, 'R2 ' + eng(R2, 'Ω'));
          wire(x1, yt, x1, (yt + yb) / 2 - 42); wire(x1, (yt + yb) / 2 + 42, x1, yb); wire(x2, yt, x2, (yt + yb) / 2 - 42); wire(x2, (yt + yb) / 2 + 42, x2, yb);
        } else {
          wire(x0, yt, x1 - 42, yt); resistorH(x1, yt, 'R1 ' + eng(R1, 'Ω')); wire(x1 + 42, yt, x2, yt);
          resistorV(x2, (yt + yb) / 2, 'R2 ' + eng(R2, 'Ω')); wire(x2, yt, x2, (yt + yb) / 2 - 42); wire(x2, (yt + yb) / 2 + 42, x2, yb);
          ctx.fillStyle = G1; ctx.beginPath(); ctx.arc(x2, yt, 4, 0, 7); ctx.fill();
          ctx.textAlign = 'left'; ctx.fillText('Vout = ' + eng(Vout, 'V'), x2 - 30, yt - 14);
        }
        ctx.strokeStyle = G2; wire(x2 - 14, yb + 8, x2 + 14, yb + 8); wire(x2 - 8, yb + 15, x2 + 8, yb + 15); wire(x2 - 3, yb + 22, x2 + 3, yb + 22); wire(x2, yb, x2, yb + 8);
      } };
    } },

  { id: 'spice', icon: '▦', title: 'SPICE בדפדפן', desc: 'ניתוח DC אמיתי (MNA) לנטליסט עם R, V, I — מתחי צמתים וזרמי ענפים.',
    fields: [['netlist', 'נטליסט (צומת 0 = אדמה)', 'V1 1 0 12\nR1 1 2 1k\nR2 2 0 2k\nR3 2 3 500\nR4 3 0 1k', 'ta']],
    compute: function (v) {
      var elems = [], nodes = {}, vsrc = [], errs = [];
      String(v.netlist || '').split('\n').forEach(function (line, li) {
        line = line.replace(/;.*$/, '').trim(); if (!line) return;
        var p = line.split(/\s+/), kind = p[0][0].toUpperCase();
        if ('RVI'.indexOf(kind) < 0 || p.length < 4) { errs.push('שורה ' + (li + 1) + ': לא נתמך/שגוי — "' + line + '" (נתמכים R, V, I)'); return; }
        var val = parseVal(p[3]); if (!isFinite(val)) { errs.push('שורה ' + (li + 1) + ': ערך לא תקין'); return; }
        elems.push({ name: p[0], kind: kind, a: p[1], b: p[2], val: val });
        [p[1], p[2]].forEach(function (nd) { if (nd !== '0') nodes[nd] = true; });
        if (kind === 'V') vsrc.push(elems[elems.length - 1]);
      });
      var nodeList = Object.keys(nodes).sort(), idx = {}; nodeList.forEach(function (nd, i) { idx[nd] = i; });
      var N = nodeList.length + vsrc.length;
      if (!N) return { text: 'אין רכיבים תקינים.\n' + errs.join('\n'), bars: { labels: ['—'], values: [0] } };
      var A = [], b = []; for (var i = 0; i < N; i++) { A.push(new Array(N).fill(0)); b.push(0); }
      elems.forEach(function (e) {
        var ia = e.a === '0' ? -1 : idx[e.a], ib = e.b === '0' ? -1 : idx[e.b];
        if (e.kind === 'R') { var g = 1 / e.val; if (ia >= 0) A[ia][ia] += g; if (ib >= 0) A[ib][ib] += g; if (ia >= 0 && ib >= 0) { A[ia][ib] -= g; A[ib][ia] -= g; } }
        else if (e.kind === 'I') { if (ia >= 0) b[ia] -= e.val; if (ib >= 0) b[ib] += e.val; }
        else { var k = nodeList.length + vsrc.indexOf(e); if (ia >= 0) { A[ia][k] += 1; A[k][ia] += 1; } if (ib >= 0) { A[ib][k] -= 1; A[k][ib] -= 1; } b[k] = e.val; }
      });
      var sol = solveLin(A, b);
      if (!sol) return { text: 'המטריצה סינגולרית — בדוק שאין צומת צף ושכל צומת מחובר לאדמה (0) בדרך כלשהי.\n' + errs.join('\n'), bars: { labels: ['שגיאה'], values: [0] } };
      var volt = function (nd) { return nd === '0' ? 0 : sol[idx[nd]]; }, lines = ['— נקודת עבודה DC (MNA) —'];
      nodeList.forEach(function (nd) { lines.push('V(' + nd + ') = ' + eng(volt(nd), 'V')); });
      elems.forEach(function (e) {
        if (e.kind === 'R') { var dv = volt(e.a) - volt(e.b); lines.push(e.name + ': I = ' + eng(dv / e.val, 'A') + ' , P = ' + eng(dv * dv / e.val, 'W')); }
        if (e.kind === 'V') lines.push(e.name + ': I = ' + eng(-sol[nodeList.length + vsrc.indexOf(e)], 'A') + ' (חיובי = מספק הספק ' + eng(-sol[nodeList.length + vsrc.indexOf(e)] * e.val, 'W') + ')');
        if (e.kind === 'I') lines.push(e.name + ': מתח על המקור = ' + eng(volt(e.a) - volt(e.b), 'V'));
      });
      if (errs.length) lines.push('', 'אזהרות:', errs.join('\n'));
      lines.push('', 'תחביר: R1 1 2 1k | V1 1 0 12 | I1 0 2 5m  (m=מילי, meg=מגה)');
      return { text: lines.join('\n'), title: 'מתחי צמתים [V]', bars: { labels: nodeList.map(function (x) { return 'V(' + x + ')'; }), values: nodeList.map(volt) } };
    } },

  { id: 'fourier', icon: '∿', title: 'אותות: Fourier / Laplace', desc: 'שחזור טור פורייה, ספקטרום הרמוניות וזוגות Laplace.',
    fields: [['sig', 'אות', 'square', 's', [['square', 'גל ריבועי'], ['triangle', 'משולש'], ['saw', 'שן מסור'], ['sine', 'סינוס'], ['exp', 'דעיכה e^(−at) (Laplace)']]],
      ['amp', 'משרעת A', 1, 'n'], ['freq', 'תדר יסוד f0 [Hz]', 50, 'n'], ['harm', 'מספר הרמוניות', 7, 'n'], ['a', 'a לדעיכה [1/s]', 2, 'n']],
    compute: function (v) {
      var A = n(v, 'amp', 1), f0 = Math.max(n(v, 'freq', 50), 0.001), H = Math.max(1, Math.min(60, Math.round(n(v, 'harm', 7)))), a = n(v, 'a', 2), sig = v.sig;
      var coef = [];
      for (var k = 1; k <= H; k++) {
        var c = 0;
        if (sig === 'square') c = k % 2 ? 4 * A / (Math.PI * k) : 0;
        else if (sig === 'triangle') c = k % 2 ? 8 * A / (Math.PI * Math.PI * k * k) * (((k - 1) / 2) % 2 ? -1 : 1) : 0;
        else if (sig === 'saw') c = 2 * A / (Math.PI * k) * (k % 2 ? 1 : -1);
        else if (sig === 'sine') c = k === 1 ? A : 0;
        coef.push([k, c]);
      }
      var pts = [], T = 2 / f0;
      for (var i = 0; i <= 400; i++) {
        var t = T * i / 400, y;
        if (sig === 'exp') y = A * Math.exp(-a * t);
        else { y = 0; coef.forEach(function (kc) { y += kc[1] * (sig === 'triangle' ? Math.cos(2 * Math.PI * kc[0] * f0 * t) : Math.sin(2 * Math.PI * kc[0] * f0 * t)); }); }
        pts.push([t * 1000, y]);
      }
      var lap = { square: 'גל ריבועי מחזורי (±A): (A/s)*(1-e^(-sT/2))/(1+e^(-sT/2))',
        triangle: 'משולש: נבנה מאינטגרציה של ריבועי → חלוקה ב-s נוספת, לכן ההרמוניות דועכות כ-1/k²',
        saw: 'שן מסור (רמפה מחזורית): A/(Ts²) − … עם גורם 1/(1−e^(−sT))',
        sine: 'A·sin(ω0t) ↔ A·ω0/(s²+ω0²),  ω0 = ' + fmt(2 * Math.PI * f0) + ' rad/s',
        exp: 'A·e^(−at)u(t) ↔ A/(s+a) = ' + fmt(A) + '/(s+' + fmt(a) + ') , קוטב s = −' + fmt(a) + ' , קבוע זמן τ = ' + eng(1 / (a || 1), 's') }[sig];
      var lines = ['f0 = ' + fmt(f0) + ' Hz , ω0 = ' + fmt(2 * Math.PI * f0) + ' rad/s , T = ' + eng(1 / f0, 's'), 'הרמוניות (k : משרעת):',
        coef.filter(function (kc) { return Math.abs(kc[1]) > 1e-9; }).map(function (kc) { return 'k=' + kc[0] + ' (' + fmt(kc[0] * f0) + 'Hz): ' + fmt(kc[1]); }).join('  |  ') || '—',
        'Laplace: ' + lap,
        'זוגות שימושיים: u(t)↔1/s · t·u(t)↔1/s² · cos(ωt)↔s/(s²+ω²) · e^(−at)cos(ωt)↔(s+a)/((s+a)²+ω²) · δ(t)↔1',
        (sig === 'exp' || sig === 'sine' ? 'THD: לא ישים (not applicable) לאות זה' : 'THD (עד הרמוניה ' + H + ') ≈ ' + fmt(100 * Math.sqrt(coef.slice(1).reduce(function (s, kc) { return s + kc[1] * kc[1]; }, 0)) / (Math.abs(coef[0][1]) || 1), 2) + '%')];
      return { text: lines.join('\n'), dual: [
        { title: 'אות בזמן (שחזור ' + H + ' הרמוניות)', xlabel: 't [ms]', series: [{ pts: pts, label: 'x(t)' }] },
        { title: 'ספקטרום משרעת', xlabel: 'k·f0 [Hz]', series: [{ pts: coef.map(function (kc) { return [kc[0] * f0, Math.abs(kc[1])]; }), label: '|Xk|' }] }] };
    } },

  { id: 'bode', icon: '⌒', title: 'Bode / Nyquist', desc: 'מערכת מסדר שני K·ωn²/(s²+2ζωn·s+ωn²): הגבר, פאזה, שוליים ו-Nyquist.',
    fields: [['mode', 'תצוגה', 'bode', 's', [['bode', 'Bode (הגבר+פאזה)'], ['nyquist', 'Nyquist']]],
      ['K', 'הגבר DC — K', 10, 'n'], ['wn', 'ωn [rad/s]', 100, 'n'], ['zeta', 'ζ (ריסון)', 0.3, 'n']],
    compute: function (v) {
      var K = n(v, 'K', 1), wn = Math.max(n(v, 'wn', 100), 0.01), z = n(v, 'zeta', 0.3);
      function H(w) { var re = wn * wn - w * w, im = 2 * z * wn * w, den = re * re + im * im; return [K * wn * wn * re / den, -K * wn * wn * im / den]; }
      var mag = [], ph = [], nyq = [], wgc = null, pm = null, prevM = null;
      for (var i = 0; i <= 400; i++) {
        var w = wn * Math.pow(10, -2 + 4 * i / 400), h = H(w), m = Math.hypot(h[0], h[1]);
        mag.push([w, 20 * Math.log10(m || 1e-12)]); ph.push([w, Math.atan2(h[1], h[0]) * 180 / Math.PI]); nyq.push([h[0], h[1]]);
        if (wgc === null && prevM !== null && prevM >= 1 && m < 1) { wgc = w; pm = 180 + Math.atan2(h[1], h[0]) * 180 / Math.PI; }
        prevM = m;
      }
      var wr = wn * Math.sqrt(Math.max(0, 1 - 2 * z * z)), Mr = z < 0.707 ? K / (2 * z * Math.sqrt(1 - z * z)) : K;
      var text = ['H(s) = ' + fmt(K) + '·' + fmt(wn * wn) + ' / (s² + ' + fmt(2 * z * wn) + 's + ' + fmt(wn * wn) + ')',
        'קטבים: s = ' + fmt(-z * wn) + (z < 1 ? ' ± j' + fmt(wn * Math.sqrt(1 - z * z)) : ' ± ' + fmt(wn * Math.sqrt(z * z - 1))),
        'הגבר DC = ' + fmt(20 * Math.log10(Math.abs(K) || 1e-12), 2) + ' dB , תדר תהודה ωr = ' + fmt(wr) + ' rad/s , שיא Mr = ' + fmt(Mr) + ' (' + fmt(20 * Math.log10(Math.abs(Mr) || 1e-12), 2) + ' dB)',
        'שיפוע אסימפטוטי: −40 dB/dec מעל ωn , פאזה: 0° → −180°',
        wgc ? 'תדר חציית הגבר ωgc ≈ ' + fmt(wgc) + ' rad/s , שולי פאזה PM ≈ ' + fmt(pm, 1) + '°' : 'אין חציית 0dB בתחום (הגבר תמיד מתחת/מעל 1)',
        (K > 0 && z > 0 ? 'שולי הגבר GM: אינסופי (לא מושג) — פאזת מערכת מסדר שני מגיעה ל-−180° רק אסימפטוטית' : 'שולי הגבר GM: לא מוגדרים כאן עבור סימני K/ζ אלה'),
        'יציבות (חוג סגור, משוב יחידה): ' + (z > 0 && K > -1 ? 'קטבי חוג פתוח ב-LHP; בדוק הקפות Nyquist סביב −1' : 'שים לב לסימני K/ζ')].join('\n');
      if (v.mode === 'nyquist') return { text: text, title: 'Nyquist: Im מול Re (נקודה −1 מסומנת בקו)', xlabel: 'Re', series: [{ pts: nyq, label: 'H(jω)' }, { pts: [[-1, -Math.abs(K) * 0.2], [-1, Math.abs(K) * 0.2]], color: G3, dash: [5, 5], label: 'Re=−1' }] };
      return { text: text, dual: [
        { title: 'Bode — הגבר [dB]', xlabel: 'ω [rad/s]', logx: true, series: [{ pts: mag, label: '|H| dB' }] },
        { title: 'Bode — פאזה [°]', xlabel: 'ω [rad/s]', logx: true, series: [{ pts: ph, label: '∠H' }] }] };
    } },

  { id: 'pid', icon: '◎', title: 'בקר PID', desc: 'סימולציית תגובת מדרגה בחוג סגור: צמח מסדר ראשון + השהיה, מדדי ביצוע.',
    fields: [['kp', 'Kp', 2, 'n'], ['ki', 'Ki [1/s]', 1.5, 'n'], ['kd', 'Kd [s]', 0.2, 'n'],
      ['plantK', 'הגבר צמח K', 1, 'n'], ['tau', 'קבוע זמן צמח τ [s]', 1, 'n'], ['delay', 'השהיה [s]', 0.1, 'n'],
      ['sp', 'ערך רצוי (setpoint)', 1, 'n'], ['T', 'זמן סימולציה [s]', 10, 'n']],
    compute: function (v) {
      var Kp = n(v, 'kp'), Ki = n(v, 'ki'), Kd = n(v, 'kd'), K = n(v, 'plantK', 1), tau = Math.max(n(v, 'tau', 1), 0.01),
        delay = Math.max(n(v, 'delay'), 0), sp = n(v, 'sp', 1), T = Math.max(n(v, 'T', 10), 0.1);
      var steps = 1200, dt = T / steps, buf = new Array(delay === 0 ? 0 : Math.max(1, Math.round(delay / dt))).fill(0);
      var y = 0, integ = 0, yPrev = 0, pts = [], uPts = [], peak = -Infinity, t10 = null, t90 = null, settle = 0;
      for (var i = 0; i <= steps; i++) {
        var t = i * dt, e = sp - y;
        integ += e * dt; integ = Math.max(-50, Math.min(50, integ));
        var u = Kp * e + Ki * integ - Kd * (y - yPrev) / dt; yPrev = y;
        var ud; if (buf.length) { buf.push(u); ud = buf.shift(); } else ud = u;
        y += dt * (K * ud - y) / tau;
        pts.push([t, y]); uPts.push([t, u]); peak = Math.max(peak, y);
        if (t10 === null && y >= 0.1 * sp) t10 = t; if (t90 === null && y >= 0.9 * sp) t90 = t;
        if (Math.abs(y - sp) > 0.02 * Math.abs(sp || 1)) settle = t;
      }
      var os = sp ? Math.max(0, (peak - sp) / Math.abs(sp) * 100) : 0;
      return { text: ['בקר: C(s) = Kp + Ki/s + Kd·s = ' + fmt(Kp) + ' + ' + fmt(Ki) + '/s + ' + fmt(Kd) + 's',
        'צמח: G(s) = ' + fmt(K) + '·e^(−' + fmt(delay) + 's)/(' + fmt(tau) + 's+1)',
        'זמן עלייה (10%→90%): ' + (t10 !== null && t90 !== null ? fmt(t90 - t10, 3) + ' s' : 'לא הגיע ל-90%'),
        'חריגה (overshoot): ' + fmt(os, 2) + '% , שיא y = ' + fmt(peak),
        'זמן התייצבות (±2%): ' + (Math.abs(y - sp) > 0.02 * Math.abs(sp || 1) ? 'לא התייצב בתוך זמן הסימולציה' : '≈ ' + fmt(settle, 3) + ' s') + ' , שגיאת מצב מתמיד: ' + fmt(sp - y),
        'טיפ כוונון: Ki מוחק שגיאה מתמדת אך מוסיף חריגה; Kd מרסן אך רגיש לרעש; עם השהיה — הורד Kp/Ki.'].join('\n'),
        title: 'תגובת מדרגה בחוג סגור', xlabel: 't [s]',
        series: [{ pts: pts, label: 'y(t)' }, { pts: [[0, sp], [T, sp]], color: G3, dash: [6, 5], label: 'setpoint' }] };
    } },

  { id: 'em', icon: '∮', title: 'שדות אלקטרומגנטיים', desc: 'שדה מטען נקודתי, פוטנציאל וכוח לורנץ.',
    fields: [['q', 'מטען מקור q [µC]', 5, 'n'], ['r', 'מרחק r [m]', 0.2, 'n'], ['epsr', 'εr של התווך', 1, 'n'],
      ['qt', 'מטען בוחן [µC]', 1, 'n'], ['B', 'שדה מגנטי B [T]', 0.5, 'n'], ['vel', 'מהירות מטען בוחן [m/s]', 100000, 'n'], ['ang', 'זווית v מול B [°]', 90, 'n']],
    compute: function (v) {
      var q = n(v, 'q') * 1e-6, r = Math.max(n(v, 'r', 0.2), 1e-6), epsr = Math.max(n(v, 'epsr', 1), 0.01),
        qt = n(v, 'qt') * 1e-6, B = n(v, 'B'), vel = n(v, 'vel'), ang = n(v, 'ang', 90) * Math.PI / 180, ke = 8.987551787e9;
      var E = ke * q / (epsr * r * r), V = ke * q / (epsr * r), F = qt * E, FL = Math.abs(qt) * vel * B * Math.sin(ang);
      var pts = []; for (var i = 0; i <= 200; i++) { var rr = r * (0.2 + 2.8 * i / 200); pts.push([rr, ke * q / (epsr * rr * rr) / 1000]); }
      return { text: ['E(r) = (1/4πε0εr)·q/r² = ' + eng(E, 'V/m') + '  (כיוון: ' + (q >= 0 ? 'החוצה מהמטען' : 'פנימה למטען') + ')',
        'פוטנציאל V(r) = ' + eng(V, 'V') + ' , אנרגיית מטען בוחן U = qt·V = ' + eng(qt * V, 'J'),
        'כוח חשמלי על מטען בוחן F = qt·E = ' + eng(F, 'N'),
        'כוח לורנץ מגנטי |F| = |qt|·v·B·sinθ = ' + eng(FL, 'N') + ' (מאונך ל-v ול-B, לא מבצע עבודה)',
        'צפיפות שטף D = ε0εr·E = ' + eng(8.854e-12 * epsr * E, 'C/m²') + ' , שטף כולל דרך כדור (גאוס) = q/εr? לא: ∮E·dA = q/(ε0εr) = ' + eng(q / (8.854e-12 * epsr), 'V·m'),
        'משוואות מקסוול (אינטגרלי): ∮E·dA=Q/ε · ∮B·dA=0 · ∮E·dl=−dΦB/dt · ∮B·dl=μ(I+ε·dΦE/dt)'].join('\n'),
        title: '|E| מול מרחק [kV/m]', xlabel: 'r [m]', series: [{ pts: pts, label: 'E(r)', mark: [r, E / 1000] }] };
    } },

  { id: 'motor', icon: '⟳', title: 'מנועים וגנרטורים', desc: 'מנוע DC, מנוע אינדוקציה (קלוס) וגנרטור DC: מהירות, מומנט, נצילות.',
    fields: [['mode', 'מכונה', 'dc', 's', [['dc', 'מנוע DC'], ['ind', 'מנוע אינדוקציה'], ['gen', 'גנרטור DC']]],
      ['V', 'מתח הזנה/הדקים [V]', 220, 'n'], ['Ra', 'Ra [Ω] (DC)', 1.5, 'n'], ['Ke', 'Ke=Kt [V·s/rad = N·m/A]', 1.2, 'n'],
      ['torque', 'מומנט עומס [N·m] (DC)', 40, 'n'], ['freq', 'תדר רשת [Hz] (אינד.)', 50, 'n'], ['poles', 'קטבים P (אינד.)', 4, 'n'],
      ['slip', 'החלקה s (אינד.)', 0.04, 'n'], ['tmax', 'מומנט מקסימלי [N·m] (אינד.)', 120, 'n'], ['smax', 's במומנט מקס׳ (אינד.)', 0.2, 'n']],
    compute: function (v) {
      var mode = v.mode, V = n(v, 'V'), Ra = Math.max(n(v, 'Ra', 1), 0.001), Ke = Math.max(n(v, 'Ke', 1), 0.001), Tl = n(v, 'torque');
      if (mode === 'ind') {
        var f = n(v, 'freq', 50), P = Math.max(2, n(v, 'poles', 4)), s = n(v, 'slip', 0.04), Tmax = n(v, 'tmax', 100), sm = Math.max(n(v, 'smax', 0.2), 0.001);
        var ns = 120 * f / P, nr = ns * (1 - s), T = 2 * Tmax / (s / sm + sm / s), w = nr * 2 * Math.PI / 60;
        var pts = []; for (var i = 1; i <= 200; i++) { var ss = i / 200; pts.push([ns * (1 - ss), 2 * Tmax / (ss / sm + sm / ss)]); }
        return { text: ['מהירות סינכרונית ns = 120f/P = ' + fmt(ns) + ' rpm , מהירות רוטור n = ns(1−s) = ' + fmt(nr) + ' rpm',
          'תדר רוטור fr = s·f = ' + fmt(s * f) + ' Hz',
          'מומנט (נוסחת קלוס) T = 2Tmax/(s/smax + smax/s) = ' + fmt(T) + ' N·m',
          'הספק מכני Pmech = T·ω = ' + eng(T * w, 'W') + ' , הספק אוויר-מרווח Pg = Pmech/(1−s) = ' + eng(T * w / (1 - s || 1), 'W') + ' , הפסדי נחושת רוטור = s·Pg = ' + eng(s * T * w / (1 - s || 1), 'W'),
          'מומנט התנעה (s=1): ' + fmt(2 * Tmax / (1 / sm + sm)) + ' N·m , אזור יציב: s < smax'].join('\n'),
          title: 'מומנט מול מהירות [rpm]', xlabel: 'n [rpm]', series: [{ pts: pts, label: 'T(n)', mark: [nr, T] }] };
      }
      var Ia = Tl / Ke, w2, lines;
      if (mode === 'gen') {
        w2 = (V + Ia * Ra) / Ke;
        lines = ['גנרטור DC: Eg = Ke·ω , V = Eg − Ia·Ra', 'Ia = T/Ke = ' + eng(Ia, 'A') + ' , Eg = V+Ia·Ra = ' + eng(V + Ia * Ra, 'V'),
          'מהירות נדרשת ω = Eg/Ke = ' + fmt(w2) + ' rad/s = ' + fmt(w2 * 60 / (2 * Math.PI)) + ' rpm',
          'P_חשמלי יוצא = V·Ia = ' + eng(V * Ia, 'W') + ' , P_מכני נכנס = T·ω = ' + eng(Tl * w2, 'W') + ' , נצילות = ' + fmt(100 * V * Ia / (Tl * w2 || 1), 2) + '%'];
      } else {
        w2 = (V - Ia * Ra) / Ke;
        lines = ['מנוע DC: V = Ke·ω + Ia·Ra , T = Ke·Ia', 'Ia = T/Ke = ' + eng(Ia, 'A') + ' , EMF נגדי E = V−Ia·Ra = ' + eng(V - Ia * Ra, 'V'),
          'מהירות ω = E/Ke = ' + fmt(w2) + ' rad/s = ' + fmt(w2 * 60 / (2 * Math.PI)) + ' rpm (מהירות ריקם: ' + fmt(V / Ke * 60 / (2 * Math.PI)) + ' rpm, זרם התנעה V/Ra = ' + eng(V / Ra, 'A') + ')',
          'P_נכנס = V·Ia = ' + eng(V * Ia, 'W') + ' , P_יוצא = T·ω = ' + eng(Tl * w2, 'W') + ' , הפסד נחושת Ia²Ra = ' + eng(Ia * Ia * Ra, 'W') + ' , נצילות = ' + fmt(100 * Tl * w2 / (V * Ia || 1), 2) + '%'];
      }
      var pts2 = []; for (var i2 = 0; i2 <= 100; i2++) { var tt = Tl * 2 * i2 / 100; pts2.push([tt, (mode === 'gen' ? (V + tt / Ke * Ra) : (V - tt / Ke * Ra)) / Ke * 60 / (2 * Math.PI)]); }
      return { text: lines.join('\n'), title: 'מהירות [rpm] מול מומנט [N·m]', xlabel: 'T [N·m]', series: [{ pts: pts2, label: 'n(T)', mark: [Tl, w2 * 60 / (2 * Math.PI)] }] };
    } },

  { id: 'power3', icon: 'ϟ', title: 'מערכות הספק תלת-פאזי', desc: 'Y/Δ, הספק פעיל/ריאקטיבי/מדומה, עכבת פאזה ודיאגרמת פאזורים.',
    fields: [['conn', 'חיבור עומס', 'Y', 's', [['Y', 'כוכב Y'], ['D', 'משולש Δ']]],
      ['vl', 'מתח קו VL [V]', 400, 'n'], ['il', 'זרם קו IL [A]', 25, 'n'], ['pf', 'מקדם הספק pf', 0.85, 'n'],
      ['kind', 'סוג עומס', 'lag', 's', [['lag', 'השראי (זרם מפגר)'], ['lead', 'קיבולי (זרם מקדים)']]], ['freq', 'תדר [Hz]', 50, 'n']],
    compute: function (v) {
      var VL = n(v, 'vl'), IL = n(v, 'il'), pf = Math.max(0, Math.min(1, n(v, 'pf', 1))), phi = Math.acos(Math.abs(pf)) * (v.kind === 'lead' ? -1 : 1);
      var S = Math.sqrt(3) * VL * IL, P = S * pf, Q = S * Math.sin(phi);
      var Vph = v.conn === 'Y' ? VL / Math.sqrt(3) : VL, Iph = v.conn === 'Y' ? IL : IL / Math.sqrt(3);
      var Z = Vph / (Iph || 1), R = Z * Math.cos(phi), X = Z * Math.sin(phi);
      var comp = Q > 0 ? 'קבלי פיצוי ל-pf=1: Qc = ' + eng(Q, 'var') + ' → C לפאזה (Y) = Q/(3·ω·(VL/√3)²) = ' + eng(Q / (3 * 2 * Math.PI * n(v, 'freq', 50) * Math.pow(VL / Math.sqrt(3), 2)), 'F') : 'אין צורך בפיצוי קיבולי (Q ≤ 0)';
      return { text: ['S = √3·VL·IL = ' + eng(S, 'VA') + ' , P = S·pf = ' + eng(P, 'W') + ' , Q = S·sinφ = ' + eng(Q, 'var') + ' , φ = ' + fmt(phi * 180 / Math.PI, 2) + '°',
        'חיבור ' + (v.conn === 'Y' ? 'Y: Vph = VL/√3' : 'Δ: Vph = VL') + ' = ' + eng(Vph, 'V') + ' , Iph = ' + eng(Iph, 'A'),
        'עכבת פאזה Zph = Vph/Iph = ' + fmt(Z) + ' Ω ∠' + fmt(phi * 180 / Math.PI, 1) + '° = ' + fmt(R) + (X >= 0 ? ' + j' : ' − j') + fmt(Math.abs(X)) + ' Ω' +
          (X > 0 ? ' → L = X/ω = ' + eng(X / (2 * Math.PI * n(v, 'freq', 50)), 'H') : X < 0 ? ' → C = 1/(ω|X|) = ' + eng(1 / (2 * Math.PI * n(v, 'freq', 50) * Math.abs(X)), 'F') : ''),
        comp, 'אנרגיה ביממה בעומס קבוע: ' + eng(P * 24, 'Wh')].join('\n'),
        draw: function (ctx, w, h) {
          var cx = w / 2, cy = h / 2, Rr = Math.min(w, h) * 0.36;
          ctx.strokeStyle = GRID; ctx.beginPath(); ctx.arc(cx, cy, Rr, 0, 7); ctx.stroke();
          ctx.font = '13px system-ui,sans-serif';
          [['Va', 90, G1], ['Vb', -30, G2], ['Vc', 210, G3]].forEach(function (p) {
            var a = p[1] * Math.PI / 180, ex = cx + Rr * Math.cos(a), ey = cy - Rr * Math.sin(a);
            ctx.strokeStyle = p[2]; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(ex, ey); ctx.stroke();
            ctx.fillStyle = p[2]; ctx.beginPath(); ctx.arc(ex, ey, 4, 0, 7); ctx.fill(); ctx.textAlign = 'center'; ctx.fillText(p[0], ex + 16 * Math.cos(a), ey - 16 * Math.sin(a) + 4);
            var ai = a - phi, ix = cx + Rr * 0.72 * Math.cos(ai), iy = cy - Rr * 0.72 * Math.sin(ai);
            ctx.strokeStyle = p[2]; ctx.lineWidth = 1.2; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(ix, iy); ctx.stroke(); ctx.setLineDash([]);
          });
          ctx.fillStyle = '#b8b8b8'; ctx.textAlign = 'center'; ctx.fillText('פאזורי מתח (מלא) וזרם (מקווקו, φ=' + fmt(phi * 180 / Math.PI, 1) + '°)', cx, 22);
        } };
    } },

  { id: 'dsp', icon: '▥', title: 'DSP — גרפים ו-DFT', desc: 'דגימה, חלונות, DFT אמיתי, רזולוציית תדר וקיפול (aliasing).',
    fields: [['f1', 'תדר אות 1 [Hz]', 120, 'n'], ['f2', 'תדר אות 2 [Hz] (0=אין)', 300, 'n'], ['a2', 'משרעת אות 2', 0.5, 'n'],
      ['fs', 'תדר דגימה fs [Hz]', 1000, 'n'], ['N', 'מספר דגימות N', 256, 'n'],
      ['win', 'חלון', 'hann', 's', [['hann', 'Hann'], ['rect', 'מלבני'], ['hamming', 'Hamming']]]],
    compute: function (v) {
      var f1 = n(v, 'f1'), f2 = n(v, 'f2'), a2 = n(v, 'a2'), fs = Math.max(n(v, 'fs', 1000), 1), N = Math.max(8, Math.min(1024, Math.round(n(v, 'N', 256))));
      var x = [], tPts = [];
      for (var i = 0; i < N; i++) {
        var t = i / fs, wgt = v.win === 'hann' ? 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)) : v.win === 'hamming' ? 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (N - 1)) : 1;
        var s = Math.sin(2 * Math.PI * f1 * t) + (f2 ? a2 * Math.sin(2 * Math.PI * f2 * t) : 0);
        x.push(s * wgt); if (i % Math.ceil(N / 200) === 0) tPts.push([t * 1000, s]);
      }
      var spec = [], peak = [0, 0];
      for (var k = 0; k <= N / 2; k++) {
        var re = 0, im = 0;
        for (var m = 0; m < N; m++) { var ang = -2 * Math.PI * k * m / N; re += x[m] * Math.cos(ang); im += x[m] * Math.sin(ang); }
        var mag = Math.hypot(re, im) * 2 / N * (v.win === 'rect' ? 1 : v.win === 'hamming' ? 1 / 0.54 : 2);
        spec.push([k * fs / N, mag]); if (mag > peak[1]) peak = [k * fs / N, mag];
      }
      function alias(f) { var r = f % fs; return r > fs / 2 ? fs - r : r; }
      return { text: ['fs = ' + fmt(fs) + ' Hz , Nyquist = ' + fmt(fs / 2) + ' Hz , Δf = fs/N = ' + fmt(fs / N, 3) + ' Hz , משך חלון = ' + eng(N / fs, 's'),
        'שיא ספקטרום: ' + fmt(peak[0], 1) + ' Hz במשרעת ≈ ' + fmt(peak[1], 3),
        (f1 > fs / 2 ? 'אזהרה: f1 מעל Nyquist → יתקפל ל-' + fmt(alias(f1)) + ' Hz!' : 'f1 בתחום Nyquist ✓') + (f2 > fs / 2 ? ' | f2 יתקפל ל-' + fmt(alias(f2)) + ' Hz!' : ''),
        'חלון ' + v.win + ': ' + (v.win === 'rect' ? 'רזולוציה מיטבית, דליפה ספקטרלית גבוהה (−13dB)' : 'דליפה נמוכה, אונה ראשית רחבה פי ~2'),
        'DFT: X[k] = Σ x[n]·e^(−j2πkn/N) , FFT מוריד סיבוכיות מ-N² ל-N·log₂N = ' + fmt(N * Math.log2(N), 0) + ' פעולות'].join('\n'),
        dual: [{ title: 'אות בזמן', xlabel: 't [ms]', series: [{ pts: tPts, label: 'x[n]' }] },
               { title: 'ספקטרום |X[k]|', xlabel: 'f [Hz]', series: [{ pts: spec, label: '|X|' }] }] };
    } },

  { id: 'comm', icon: '⌬', title: 'תקשורת: אפנון / רעש / BER', desc: 'BPSK/QPSK/QAM, BER תאורטי, קיבולת Shannon ויחס אות-לרעש.',
    fields: [['mod', 'אפנון', 'bpsk', 's', [['bpsk', 'BPSK'], ['qpsk', 'QPSK'], ['qam16', '16-QAM'], ['qam64', '64-QAM']]],
      ['ebn0', 'Eb/N0 [dB]', 8, 'n'], ['bw', 'רוחב סרט B [MHz]', 10, 'n'], ['snr', 'SNR ל-Shannon [dB]', 15, 'n'], ['rate', 'קצב סמלים [Msym/s]', 5, 'n']],
    compute: function (v) {
      var bits = { bpsk: 1, qpsk: 2, qam16: 4, qam64: 6 }[v.mod] || 1;
      function ber(db) {
        var g = Math.pow(10, db / 10);
        if (v.mod === 'bpsk' || v.mod === 'qpsk') return qfunc(Math.sqrt(2 * g));
        var M = Math.pow(2, bits); return (4 / bits) * (1 - 1 / Math.sqrt(M)) * qfunc(Math.sqrt(3 * bits / (M - 1) * g));
      }
      var db = n(v, 'ebn0'), B = n(v, 'bw') * 1e6, snrLin = Math.pow(10, n(v, 'snr') / 10);
      var C = B * Math.log2(1 + snrLin), Rb = n(v, 'rate') * 1e6 * bits;
      var pts = []; for (var i = 0; i <= 140; i++) { var d = i / 10; pts.push([d, Math.log10(Math.max(ber(d), 1e-12))]); }
      return { text: ['אפנון ' + v.mod.toUpperCase() + ': ' + bits + ' bit/symbol , קצב ביטים Rb = ' + eng(Rb, 'bit/s'),
        'BER ב-Eb/N0=' + fmt(db) + 'dB: ≈ ' + ber(db).toExponential(3) + '  (שגיאות צפויות בשנייה: ' + fmt(ber(db) * Rb, 3) + ')',
        'Es/N0 = Eb/N0 + 10log10(' + bits + ') = ' + fmt(db + 10 * Math.log10(bits), 2) + ' dB',
        'קיבולת Shannon: C = B·log2(1+SNR) = ' + eng(C, 'bit/s') + ' (יעילות ספקטרלית מרבית ' + fmt(Math.log2(1 + snrLin), 2) + ' bit/s/Hz)',
        'האם Rb ≤ C? ' + (Rb <= C ? 'כן ✓ (' + fmt(100 * Rb / C, 1) + '% מהקיבולת)' : 'לא ✗ — חורג מהגבול התאורטי'),
        'רעש תרמי: N0 = kT = −174 dBm/Hz (290K) → ב-B=' + fmt(n(v, 'bw')) + 'MHz: ' + fmt(-174 + 10 * Math.log10(B), 1) + ' dBm'].join('\n'),
        title: 'log₁₀(BER) מול Eb/N0 [dB]', xlabel: 'Eb/N0 [dB]',
        series: [{ pts: pts, label: 'BER', mark: [db, Math.log10(Math.max(ber(db), 1e-12))] }] };
    } },

  { id: 'transistor', icon: '⊣', title: 'טרנזיסטורים ומגברים', desc: 'נקודת עבודה BJT-CE / MOSFET-CS, gm, הגבר וקו עומס.',
    fields: [['mode', 'סוג', 'bjt', 's', [['bjt', 'BJT — פולט משותף CE'], ['mos', 'MOSFET — מקור משותף CS']]],
      ['vcc', 'Vcc/Vdd [V]', 12, 'n'], ['rc', 'Rc/Rd [kΩ]', 2.2, 'n'], ['rb', 'Rb [kΩ] (BJT)', 470, 'n'], ['beta', 'β (BJT)', 150, 'n'],
      ['re', 'Re/Rs [kΩ]', 0.1, 'n'], ['rl', 'RL [kΩ]', 10, 'n'], ['kn', 'Kn [mA/V²] (MOS)', 0.5, 'n'], ['vgs', 'Vgs [V] (MOS)', 3, 'n'], ['vth', 'Vth [V] (MOS)', 1, 'n']],
    compute: function (v) {
      var Vcc = n(v, 'vcc'), Rc = n(v, 'rc') * 1e3, RL = n(v, 'rl') * 1e3, Rpar = Rc * RL / (Rc + RL), lines = [], pts = [], mark;
      if (v.mode === 'mos') {
        var Kn = n(v, 'kn') * 1e-3, Vov = n(v, 'vgs') - n(v, 'vth'), Id = Vov > 0 ? Kn * Vov * Vov : 0, Rs = n(v, 're') * 1e3;
        var Vds = Vcc - Id * (Rc + Rs), gm = 2 * Kn * Math.max(Vov, 0), Av = -gm * Rpar / (1 + gm * Rs);
        lines = ['Vov = Vgs−Vth = ' + fmt(Vov) + ' V → Id = Kn·Vov² = ' + eng(Id, 'A'),
          'Vds = Vdd − Id(Rd+Rs) = ' + fmt(Vds) + ' V → אזור: ' + (Vov <= 0 ? 'קטעון (cutoff)' : Vds >= Vov ? 'רוויה (saturation) ✓' : 'לינארי/טריודה — לא טוב להגבר'),
          (Vov > 0 && Vds >= Vov ? 'gm = 2Kn·Vov = ' + eng(gm, 'S') + ' , Av = −gm(Rd∥RL)/(1+gm·Rs) = ' + fmt(Av, 2) + ' (' + fmt(20 * Math.log10(Math.abs(Av) || 1e-9), 1) + ' dB)' : 'gm/Av: לא תקפים באזור זה (הנוסחאות מניחות רוויה)'),
          (Vov > 0 && Vds >= Vov ? 'הספק בטרנזיסטור: ' + eng(Vds * Id, 'W') : 'הספק/תנודה: לא תקפים באזור זה')];
        for (var s2 = 0.5; s2 <= 2.01; s2 += 0.5) { var curve = []; for (var i = 0; i <= 60; i++) { var vd = Vcc * i / 60, idd = Kn * Math.pow(Vov * s2, 2); if (vd < Vov * s2) idd = 2 * Kn * (Vov * s2 * vd - vd * vd / 2); curve.push([vd, idd * 1000]); } pts.push({ pts: curve, color: G3 }); }
        mark = [Vds, Id * 1000];
        pts.push({ pts: [[0, Vcc / (Rc + Rs) * 1000], [Vcc, 0]], color: G2, dash: [6, 5], label: 'קו עומס' });
        return { text: lines.join('\n'), title: 'Id [mA] מול Vds [V] + קו עומס', xlabel: 'Vds [V]', series: pts.concat([{ pts: [mark], mark: mark, label: 'Q' }]) };
      }
      var Rb = n(v, 'rb') * 1e3, beta = n(v, 'beta', 100), Re = n(v, 're') * 1e3, Vbe = 0.7;
      var Ib = (Vcc - Vbe) / (Rb + (beta + 1) * Re), Ic = beta * Ib, Vce = Vcc - Ic * Rc - (Ic + Ib) * Re;
      var gm2 = Ic / 0.02585, rpi = beta / gm2, Av2 = -gm2 * Rpar / (1 + gm2 * Re);
      lines = ['Ib = (Vcc−Vbe)/(Rb+(β+1)Re) = ' + eng(Ib, 'A') + ' , Ic = β·Ib = ' + eng(Ic, 'A') + ' , Ie = ' + eng(Ic + Ib, 'A'),
        'Vce = Vcc − Ic·Rc − Ie·Re = ' + fmt(Vce) + ' V → אזור: ' + (Vce > 0.3 ? 'פעיל (active) ✓' : 'רוויה! הורד Rb/הגדל Rc… בעצם הגדל Rb או הקטן Rc'),
        (Vce > 0.3 ? 'gm = Ic/VT = ' + eng(gm2, 'S') + ' , rπ = β/gm = ' + eng(rpi, 'Ω') + ' , re = 1/gm = ' + eng(1 / gm2, 'Ω') : 'gm/rπ/re: לא תקפים באזור זה (הנוסחאות מניחות אזור פעיל)'),
        (Vce > 0.3 ? 'Av = −gm(Rc∥RL)/(1+gm·Re) = ' + fmt(Av2, 2) + ' (' + fmt(20 * Math.log10(Math.abs(Av2) || 1e-9), 1) + ' dB)' + (Re === 0 ? '' : ' ; בלי Re היה Av ≈ ' + fmt(-gm2 * Rpar, 1)) : 'Av: לא תקף באזור זה'),
        (Vce > 0.3 ? 'הספק בטרנזיסטור: ' + eng(Vce * Ic, 'W') + ' , תנודת מוצא מרבית ≈ ±' + fmt(Math.min(Vce - 0.3, Ic * Rpar), 2) + ' V' : 'הספק/תנודת מוצא: לא תקפים באזור זה')];
      for (var f = 0.5; f <= 2.01; f += 0.5) { var c2 = []; for (var j = 0; j <= 60; j++) { var vc = Vcc * j / 60; c2.push([vc, Ic * f * (1 - Math.exp(-vc / 0.15)) * 1000]); } pts.push({ pts: c2, color: G3 }); }
      pts.push({ pts: [[0, Vcc / (Rc + Re) * 1000], [Vcc, 0]], color: G2, dash: [6, 5], label: 'קו עומס' });
      return { text: lines.join('\n'), title: 'Ic [mA] מול Vce [V] + קו עומס', xlabel: 'Vce [V]', series: pts.concat([{ pts: [[Vce, Ic * 1000]], mark: [Vce, Ic * 1000], label: 'Q' }]) };
    } },

  { id: 'hdl', icon: '⌗', title: 'VHDL / Verilog — בדיקה', desc: 'בדיקת קוד מקומית: מבנה, איזון begin/end, שעון, השמות וסגנון סינתזה.',
    fields: [['lang', 'שפה', 'verilog', 's', [['verilog', 'Verilog / SystemVerilog'], ['vhdl', 'VHDL']]],
      ['code', 'קוד לבדיקה', 'module counter #(parameter W=8)(\n  input clk, input rst_n, input en,\n  output reg [W-1:0] q);\n  always @(posedge clk) begin\n    if (!rst_n) q <= {W{1\'b0}};\n    else if (en) q <= q + 1\'b1;\n  end\nendmodule', 'ta code']],
    compute: function (v) {
      var code = String(v.code || ''), checks = [];
      function chk(ok, label, fix) { checks.push({ ok: !!ok, label: label, fix: fix }); }
      var count = function (re) { return (code.match(re) || []).length; };
      if (v.lang === 'vhdl') {
        chk(/entity\s+\w+\s+is/i.test(code), 'יש entity', 'הוסף entity <name> is ... end entity;');
        chk(/architecture\s+\w+\s+of\s+\w+\s+is/i.test(code), 'יש architecture', 'הוסף architecture rtl of <name> is');
        chk(/port\s*\(/i.test(code), 'מוגדר port', 'הוסף port(clk : in std_logic; ...)');
        chk(/rising_edge\s*\(|falling_edge\s*\(/i.test(code) || !/process/i.test(code), 'שימוש ב-rising_edge ללוגיקה סדרתית', 'בתוך process: if rising_edge(clk) then');
        chk(!/variable/i.test(code) || /:=/.test(code), 'variable עם := ו-signal עם <=', 'variable מושם ב-:=, signal ב-<=');
        chk(count(/;/g) >= 3, 'נקודה-פסיק בסוף משפטים', 'כל משפט VHDL מסתיים ב-;');
        chk(/std_logic|std_logic_vector|unsigned|signed/i.test(code), 'טיפוסי std_logic', 'השתמש ב-std_logic / unsigned מ-numeric_std');
        chk(!/wait\s+for/i.test(code), 'אין wait for (לא ניתן לסינתזה)', 'wait מתאים רק ל-testbench');
      } else {
        chk(/module\s+\w+/.test(code), 'יש module', 'התחל ב-module <name>(...);');
        chk(count(/\bmodule\b/g) === count(/\bendmodule\b/g), 'module/endmodule מאוזנים', 'לכל module צריך endmodule');
        chk(count(/\bbegin\b/g) === count(/\bend\b/g), 'begin/end מאוזנים', 'ספור begin מול end');
        chk(!/always\s*@\s*\(\s*posedge/.test(code) || /<=/.test(code), 'ב-always @(posedge) משתמשים ב-<= (non-blocking)', 'לוגיקה סדרתית: q <= d; לא q = d;');
        var combMatch = code.match(/always\s*@\s*\*([\s\S]*?)(?=\balways\b|\bendmodule\b|$)/), combBlock = combMatch ? combMatch[1] : '';
        chk(!/always\s*@\s*\*/.test(code) || !/<=/.test(combBlock), 'ב-always @* משתמשים ב-= (blocking)', 'לוגיקה צירופית: y = a & b;');
        chk(!/\bcase\b/.test(code) || /\bdefault\b/.test(code), 'ל-case יש default (מניעת latch)', 'הוסף default: ...');
        chk(!/#\s*\d/.test(code.replace(/parameter[^;]*/g, '')), 'אין השהיות # (לא ניתן לסינתזה)', '#10 מתאים רק ל-testbench');
        chk(/input|output|inout/.test(code), 'מוגדרים פורטים', 'input/output בפורטי המודול');
        chk(count(/;/g) >= 2, 'נקודה-פסיק תקינים', 'משפטים מסתיימים ב-;');
      }
      var passed = checks.filter(function (c) { return c.ok; }).length, score = Math.round(100 * passed / checks.length);
      var lines = ['ציון בדיקה מקומית: ' + score + '/100  (' + passed + '/' + checks.length + ' בדיקות עברו)', ''];
      checks.forEach(function (c) { lines.push((c.ok ? '✓ ' : '✗ ') + c.label + (c.ok ? '' : '  ← תיקון: ' + c.fix)); });
      lines.push('', 'שורות קוד: ' + code.split('\n').length + ' · תווים: ' + code.length + ' · זו בדיקה סטטית מקומית, לא סימולציה — לחץ "שאל AI" לסקירה מלאה/תיקון.');
      return { text: lines.join('\n'), title: 'ציון בדיקות', bars: { labels: checks.map(function (c, i) { return (i + 1) + (c.ok ? ' ✓' : ' ✗'); }), values: checks.map(function (c) { return c.ok ? 1 : 0; }) } };
    } },

  { id: 'embedded', icon: '▣', title: 'מיקרו-בקרים / Embedded', desc: 'טיימר, prescaler, PWM ו-UART baud — חישובי רגיסטרים מדויקים.',
    fields: [['clock', 'שעון מערכת [MHz]', 16, 'n'], ['prescaler', 'Prescaler', 64, 'n'], ['bits', 'רוחב טיימר [bit]', 16, 'n'],
      ['target', 'זמן יעד להשהיה [ms]', 10, 'n'], ['baud', 'UART baud רצוי', 115200, 'n'], ['duty', 'PWM duty [%]', 30, 'n'], ['pwmTop', 'PWM TOP (OCR/ARR)', 255, 'n']],
    compute: function (v) {
      var clk = n(v, 'clock', 16) * 1e6, pre = Math.max(n(v, 'prescaler', 1), 1), bits = Math.max(4, n(v, 'bits', 16));
      var tick = pre / clk, maxCount = Math.pow(2, bits), overflow = tick * maxCount;
      var need = n(v, 'target') / 1000 / tick, fits = need <= maxCount;
      var ubrr = Math.round(clk / (16 * n(v, 'baud', 9600))) - 1, actualBaud = clk / (16 * (ubrr + 1));
      var baudErr = 100 * (actualBaud - n(v, 'baud')) / n(v, 'baud');
      var pwmTop = n(v, 'pwmTop', 255), pwmFreq = clk / (pre * (pwmTop + 1)), duty = Math.max(0, Math.min(100, n(v, 'duty'))), ocr = Math.max(0, Math.min(pwmTop, Math.round(duty / 100 * (pwmTop + 1)) - 1));
      var pts = [], period = 1000 / pwmFreq;
      for (var i = 0; i <= 200; i++) { var t = 2 * period * i / 200; pts.push([t, (t % period) < period * duty / 100 ? 1 : 0]); }
      return { text: ['טיימר: tick = prescaler/clk = ' + eng(tick, 's') + ' , גלישה כל ' + eng(overflow, 's') + ' (' + fmt(1 / overflow, 3) + ' Hz)',
        'להשהיה ' + fmt(n(v, 'target')) + 'ms צריך ' + fmt(need, 1) + ' ticks → ' + (fits ? 'נכנס בטיימר ' + bits + '-bit ✓ (OCR = ' + (Math.round(need) - 1) + ' במצב CTC)' : 'לא נכנס! הגדל prescaler/רוחב או ספור גלישות: ' + fmt(Math.ceil(need / maxCount)) + ' גלישות'),
        'UART: UBRR = clk/(16·baud)−1 = ' + ubrr + ' → baud בפועל ' + fmt(actualBaud, 1) + ' , שגיאה ' + fmt(baudErr, 2) + '% ' + (Math.abs(baudErr) < 2 ? '✓ תקין' : '✗ גדולה מ-2% — נסה U2X או שעון אחר'),
        'PWM: f = clk/(prescaler·(TOP+1)) = ' + eng(pwmFreq, 'Hz') + ' , duty ' + fmt(duty) + '% → OCR = ' + ocr + ' , מתח ממוצע (3.3V) = ' + fmt(3.3 * duty / 100, 3) + ' V',
        'זיכרון: טיימר ' + bits + '-bit סופר עד ' + fmt(maxCount - 1, 0) + ' · ADC 10-bit: LSB = Vref/1024'].join('\n'),
        title: 'גל PWM (2 מחזורים)', xlabel: 't [ms]', series: [{ pts: pts, label: 'PWM' }] };
    } },

  { id: 'ode', icon: '∫', title: 'ODE שלב-שלב (RK4)', desc: 'פתרון נומרי Runge-Kutta עם טבלת צעדים מלאה וגרף.',
    fields: [['kind', 'משוואה', 'decay', 's', [['decay', "y' = −a·y + b"], ['logistic', "לוגיסטית y' = a·y(1−y/b)"], ['osc', "מתנד y'' + 2a·y' + b²·y = 0"]]],
      ['a', 'a', 1.5, 'n'], ['b', 'b', 3, 'n'], ['y0', 'y(0)', 0.1, 'n'], ['v0', "y'(0) (למתנד)", 0, 'n'], ['h', 'צעד h', 0.1, 'n'], ['steps', 'מספר צעדים', 60, 'n']],
    compute: function (v) {
      var a = n(v, 'a'), b = n(v, 'b'), h = Math.max(n(v, 'h', 0.1), 1e-6), steps = Math.max(1, Math.min(3000, Math.round(n(v, 'steps', 60))));
      function f(state) {
        if (v.kind === 'decay') return [-a * state[0] + b];
        if (v.kind === 'logistic') return [a * state[0] * (1 - state[0] / (b || 1))];
        return [state[1], -2 * a * state[1] - b * b * state[0]];
      }
      var state = v.kind === 'osc' ? [n(v, 'y0'), n(v, 'v0')] : [n(v, 'y0')];
      var pts = [[0, state[0]]], rows = ['צעד | t | y' + (v.kind === 'osc' ? " | y'" : ' | k1 | k2 | k3 | k4')];
      for (var i = 1; i <= steps; i++) {
        var k1 = f(state), s2 = state.map(function (y, j) { return y + h / 2 * k1[j]; }), k2 = f(s2),
          s3 = state.map(function (y, j) { return y + h / 2 * k2[j]; }), k3 = f(s3),
          s4 = state.map(function (y, j) { return y + h * k3[j]; }), k4 = f(s4);
        state = state.map(function (y, j) { return y + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]); });
        pts.push([i * h, state[0]]);
        if (i <= 12) rows.push(i + ' | ' + fmt(i * h, 3) + ' | ' + fmt(state[0], 6) + (v.kind === 'osc' ? ' | ' + fmt(state[1], 6) : ' | ' + [k1, k2, k3, k4].map(function (k) { return fmt(k[0], 5); }).join(' | ')));
      }
      var analytic = v.kind === 'decay' ? (a === 0 ? 'פתרון אנליטי: y(t) = y0 + b·t = ' + fmt(n(v, 'y0')) + ' + ' + fmt(b) + '·t (אין מצב מתמיד)' : 'פתרון אנליטי: y(t) = b/a + (y0−b/a)e^(−at) → מצב מתמיד y∞ = ' + fmt(b / a) + ' , τ = ' + eng(1 / a, 's'))
        : v.kind === 'logistic' ? 'קיבולת נשיאה K=b=' + fmt(b) + ' , נקודות שיווי משקל: y=0 (לא יציבה), y=' + fmt(b) + ' (יציבה)'
        : 'ωn=b=' + fmt(b) + ' rad/s , ζ=a/b=' + fmt(a / (b || 1), 3) + ' → ' + (a < b ? 'תת-ריסון, ωd=' + fmt(Math.sqrt(b * b - a * a), 3) : a === b ? 'ריסון קריטי' : 'יתר-ריסון');
      return { text: [analytic, 'RK4: yₙ₊₁ = yₙ + h/6·(k1+2k2+2k3+k4) , שגיאה מקומית O(h⁵)', '', rows.join('\n'),
        steps > 12 ? '… (מוצגים 12 צעדים ראשונים מתוך ' + steps + ')' : '', 'ערך סופי y(' + fmt(steps * h, 3) + ') = ' + fmt(state[0], 6)].join('\n'),
        title: 'y(t)', xlabel: 't', series: [{ pts: pts, label: 'y(t)' }] };
    } },

  { id: 'exam', icon: '✎', title: 'הכנה למבחן מהחומר', desc: 'הדבק חומר לימוד — נבנות שאלות cloze, הסבר והשוואה עם מפתח תשובות.',
    fields: [['topic', 'נושא המבחן', 'מעגלי RC ומשוב', 't'], ['count', 'מספר שאלות', 8, 'n'],
      ['level', 'רמה', 'mid', 's', [['easy', 'קל — הגדרות'], ['mid', 'בינוני — יישום'], ['hard', 'קשה — ניתוח/הוכחה']]],
      ['material', 'חומר לימוד (הדבק כאן)', 'קבוע הזמן של מעגל RC הוא המכפלה של ההתנגדות בקיבול. מתח הקבל בטעינה עולה בצורה אקספוננציאלית לעבר מתח המקור. משוב שלילי מייצב את הגבר המגבר ומרחיב את רוחב הסרט. שולי פאזה חיוביים מבטיחים יציבות בחוג סגור. עכבה של קבל יורדת עם התדר ואילו עכבה של סליל עולה עם התדר.', 'ta']],
    compute: function (v) {
      var sents = sentences(v.material), kw = keywords(v.material, 20), count = Math.max(1, Math.min(30, Math.round(n(v, 'count', 8))));
      var qs = [], answers = [];
      for (var i = 0; i < sents.length && qs.length < count; i++) {
        var words = kw.map(function (k) { return k[0]; }).filter(function (w) { return sents[i].toLowerCase().indexOf(w) >= 0; });
        if (!words.length) continue;
        var w = words[0], re = new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        qs.push('שאלה ' + (qs.length + 1) + ': השלם — ' + sents[i].replace(re, '________'));
        answers.push('תשובה ' + (answers.length + 1) + ': ' + w);
      }
      var extra = v.level === 'easy' ? ['הגדר במילים שלך: ' + (kw[0] ? kw[0][0] : v.topic), 'רשום את הנוסחה המרכזית של ' + v.topic + ' והסבר כל סמל.']
        : v.level === 'hard' ? ['הוכח/גזור את התוצאה המרכזית ב' + v.topic + ' מהנחות יסוד, וציין מתי היא נשברת.', 'נתח מקרה קצה ב' + v.topic + ': מה קורה כשפרמטר מרכזי שואף לאפס/אינסוף? נמק פיזיקלית.']
        : ['חשב דוגמה מספרית מלאה ב' + v.topic + ' עם ערכים ריאליים ובדיקת יחידות.', 'השווה בין שני מושגים מרכזיים ב' + v.topic + ': מתי בוחרים בכל אחד?'];
      extra.forEach(function (q) { if (qs.length < count + 2) { qs.push('שאלה ' + (qs.length + 1) + ': ' + q); answers.push('תשובה ' + (answers.length + 1) + ': פתוחה — בדוק מול החומר או לחץ "שאל AI" לפתרון מלא'); } });
      if (!qs.length) qs.push('החומר קצר מדי — הדבק לפחות כמה משפטים, או לחץ "שאל AI" וייווצר מבחן על ' + v.topic + ' מהידע הכללי.');
      return { text: ['מבחן תרגול: ' + v.topic + ' · רמה: ' + v.level + ' · מושגי מפתח: ' + kw.slice(0, 8).map(function (k) { return k[0]; }).join(', '), '',
        qs.join('\n\n'), '', '— מפתח תשובות (נסה קודם לבד!) —', answers.join('\n')].join('\n'),
        title: 'תדירות מושגי מפתח בחומר', bars: { labels: kw.slice(0, 10).map(function (k) { return k[0]; }), values: kw.slice(0, 10).map(function (k) { return k[1]; }) } };
    } },

  { id: 'summary', icon: '☰', title: 'סיכום הרצאות', desc: 'סיכום אקסטרקטיבי מקומי: משפטים מרכזיים, מושגי מפתח וסטטיסטיקה.',
    fields: [['ratio', 'אורך סיכום [% מהמשפטים]', 30, 'n'],
      ['material', 'טקסט ההרצאה / תמלול', 'היום דיברנו על משוב שלילי במגברים. משוב שלילי מקטין את ההגבר אבל משפר ליניאריות ומרחיב רוחב סרט. ההגבר בחוג סגור נקבע בעיקר על ידי רשת המשוב ולא על ידי המגבר עצמו. חשוב לבדוק יציבות באמצעות שולי פאזה ושולי הגבר. כאשר שולי הפאזה קטנים מתקבלת תנודה וצלצול בתגובת המדרגה. פיצוי תדר מוסיף קוטב דומיננטי כדי להבטיח יציבות גם בהגבר יחידה. לסיכום, תכנון מגבר עם משוב דורש איזון בין הגבר, רוחב סרט ויציבות.', 'ta']],
    compute: function (v) {
      var sents = sentences(v.material), kw = keywords(v.material, 15), kwMap = {};
      kw.forEach(function (k) { kwMap[k[0]] = k[1]; });
      var keep = Math.max(1, Math.round(sents.length * Math.max(5, Math.min(90, n(v, 'ratio', 30))) / 100));
      var scored = sents.map(function (s, i) {
        var score = 0; s.toLowerCase().split(/\s+/).forEach(function (w) { score += kwMap[w.replace(/[^a-z0-9א-ת-]/g, '')] || 0; });
        return { s: s, i: i, score: score / Math.sqrt(s.length) };
      }).sort(function (a, b) { return b.score - a.score; }).slice(0, keep).sort(function (a, b) { return a.i - b.i; });
      var words = String(v.material || '').split(/\s+/).filter(Boolean).length;
      return { text: ['סיכום (' + keep + ' מתוך ' + sents.length + ' משפטים · מקור: ' + words + ' מילים):', '',
        scored.map(function (x) { return '• ' + x.s; }).join('\n'), '',
        'מושגי מפתח: ' + kw.slice(0, 10).map(function (k) { return k[0] + ' (' + k[1] + ')'; }).join(' · '),
        'טיפ: לחץ "שאל AI" לסיכום מנוסח מחדש עם דוגמאות ושאלות הבנה.'].join('\n'),
        title: 'מושגי מפתח', bars: { labels: kw.slice(0, 10).map(function (k) { return k[0]; }), values: kw.slice(0, 10).map(function (k) { return k[1]; }) } };
    } },

  { id: 'labcheck', icon: '✓', title: 'בדיקת תרגילים / דוחות מעבדה', desc: 'ציון רובריקה מקומי: מבנה, יחידות, אי-ודאות, שגיאה מול צפוי.',
    fields: [['measured', 'ערך מדוד', 4.85, 'n'], ['expected', 'ערך צפוי/תאורטי', 5.0, 'n'], ['tol', 'סובלנות מותרת [%]', 5, 'n'],
      ['report', 'טקסט התרגיל/הדוח', 'מטרה: מדידת קבוע זמן של מעגל RC. ציוד ושיטה: מחולל אותות, אוסצילוסקופ, נגד 1kΩ וקבל 1µF. תוצאות: קבוע הזמן המדוד 0.98ms ± 0.03ms, כמוצג בגרף 1. דיון: הסטייה מהערך התאורטי נובעת מסובלנות הרכיבים. מסקנות: המודל האקספוננציאלי מתאר היטב את המדידה.', 'ta']],
    compute: function (v) {
      var txt = String(v.report || ''), low = txt.toLowerCase();
      var rubric = [
        ['מטרה/שאלת מחקר', /מטרה|objective|aim/.test(low), 15],
        ['ציוד ושיטה', /ציוד|שיטה|method|setup|מדדנו|חיברנו/.test(low), 15],
        ['תוצאות מספריות', /\d/.test(txt), 15],
        ['יחידות פיזיקליות', /(Ω|ohm|volt|וולט|אמפר|hz|הרץ|µf|nf|pf|ms|v\b|a\b|w\b)/i.test(txt), 15],
        ['אי-ודאות (±)', /±|אי-ודאות|שגיאת מדידה|uncertainty/.test(low), 10],
        ['גרף/טבלה מוזכרים', /גרף|טבלה|איור|figure|table|plot/.test(low), 10],
        ['דיון בהסבר סטיות', /דיון|סטייה|discussion|נובע|סובלנות/.test(low), 10],
        ['מסקנות', /מסקנ|conclusion|לסיכום/.test(low), 10]];
      var score = rubric.reduce(function (s, r) { return s + (r[1] ? r[2] : 0); }, 0);
      var err = 100 * (n(v, 'measured') - n(v, 'expected')) / (n(v, 'expected') || 1), within = Math.abs(err) <= n(v, 'tol', 5);
      return { text: ['ציון מבנה: ' + score + '/100', rubric.map(function (r) { return (r[1] ? '✓ ' : '✗ ') + r[0] + ' (' + r[2] + ' נק׳)'; }).join('\n'), '',
        'שגיאה יחסית: (' + fmt(n(v, 'measured')) + ' − ' + fmt(n(v, 'expected')) + ')/' + fmt(n(v, 'expected')) + ' = ' + fmt(err, 2) + '% → ' + (within ? 'בתוך סובלנות ' + fmt(n(v, 'tol')) + '% ✓' : 'מחוץ לסובלנות ' + fmt(n(v, 'tol')) + '% ✗ — בדוק כיול/חיבורים/מודל'),
        'מילים בדוח: ' + txt.split(/\s+/).filter(Boolean).length + ' · מספרים: ' + (txt.match(/\d+(\.\d+)?/g) || []).length,
        'לחץ "שאל AI" לבדיקת נכונות החישובים עצמם והערות לשיפור.'].join('\n'),
        title: 'רובריקה (נקודות שהושגו)', bars: { labels: rubric.map(function (r) { return r[0].split('/')[0]; }), values: rubric.map(function (r) { return r[1] ? r[2] : 0; }) } };
    } },

  { id: 'units', icon: '⇄', title: 'יחידות ונוסחאות', desc: 'המרות יחידות הנדסיות + חיפוש בנוסחאות שנה ג׳.',
    fields: [['value', 'ערך להמרה', 3.3, 'n'],
      ['conv', 'המרה', 'v_mv', 's', [['v_mv', 'V → mV'], ['mv_v', 'mV → V'], ['a_ma', 'A → mA'], ['ohm_kohm', 'Ω → kΩ'], ['hz_mhz', 'Hz → MHz'],
        ['w_dbm', 'W → dBm'], ['dbm_w', 'dBm → W'], ['uf_nf', 'µF → nF'], ['nf_pf', 'nF → pF'], ['rad_hz', 'rad/s → Hz'], ['hz_rad', 'Hz → rad/s'],
        ['db_ratio', 'dB → יחס מתח'], ['ratio_db', 'יחס מתח → dB'], ['rpm_rad', 'rpm → rad/s'], ['ev_j', 'eV → J']]],
      ['search', 'חיפוש נוסחה (למשל: משוב, bode, הספק)', '', 't']],
    compute: function (v) {
      var x = n(v, 'value'), conv = {
        v_mv: [x * 1e3, 'mV'], mv_v: [x / 1e3, 'V'], a_ma: [x * 1e3, 'mA'], ohm_kohm: [x / 1e3, 'kΩ'], hz_mhz: [x / 1e6, 'MHz'],
        w_dbm: [10 * Math.log10(x * 1000 || 1e-12), 'dBm'], dbm_w: [Math.pow(10, x / 10) / 1000, 'W'], uf_nf: [x * 1e3, 'nF'], nf_pf: [x * 1e3, 'pF'],
        rad_hz: [x / (2 * Math.PI), 'Hz'], hz_rad: [x * 2 * Math.PI, 'rad/s'], db_ratio: [Math.pow(10, x / 20), '× (מתח)'], ratio_db: [20 * Math.log10(Math.abs(x) || 1e-12), 'dB'],
        rpm_rad: [x * 2 * Math.PI / 60, 'rad/s'], ev_j: [x * 1.602176634e-19, 'J'] }[v.conv] || [x, ''];
      var formulas = [
        ['אוהם', 'V = I·R · P = V·I = I²R = V²/R'], ['מחלק מתח', 'Vout = Vin·R2/(R1+R2)'], ['RC', 'τ = R·C · fc = 1/(2πRC)'],
        ['RL', 'τ = L/R'], ['תהודה LC', 'f0 = 1/(2π√(LC)) · Q = ω0L/R'], ['עכבת קבל', 'Zc = 1/(jωC)'], ['עכבת סליל', 'Zl = jωL'],
        ['הספק AC', 'P = Vrms·Irms·cosφ · Q = Vrms·Irms·sinφ'], ['תלת-פאזי', 'P = √3·VL·IL·pf'],
        ['משוב', 'Af = A/(1+Aβ) · רוחב סרט גדל פי (1+Aβ)'], ['Bode', 'קוטב: −20dB/dec, פאזה −45° ב-ω=ωp'],
        ['מגבר BJT', 'gm = Ic/VT · Av = −gm(Rc∥RL)'], ['MOSFET', 'Id = Kn(Vgs−Vth)² · gm = 2Kn(Vgs−Vth)'],
        ['Shannon', 'C = B·log2(1+SNR)'], ['BER BPSK', 'Pb = Q(√(2Eb/N0))'], ['נייקוויסט', 'fs > 2·fmax'],
        ['מנוע DC', 'V = Ke·ω + Ia·Ra · T = Ke·Ia'], ['אינדוקציה', 'ns = 120f/P · s = (ns−n)/ns'],
        ['שדה מטען', 'E = q/(4πεr²) · V = q/(4πεr)'], ['לורנץ', 'F = q(E + v×B)'], ['Laplace', 'e^(−at) ↔ 1/(s+a) · sin(ωt) ↔ ω/(s²+ω²)'],
        ['פורייה', 'X(f) = ∫x(t)e^(−j2πft)dt'], ['אנרגיית קבל', 'E = ½CV²'], ['אנרגיית סליל', 'E = ½LI²']];
      var q = String(v.search || '').trim().toLowerCase();
      var found = q ? formulas.filter(function (f) { return (f[0] + ' ' + f[1]).toLowerCase().indexOf(q) >= 0; }) : formulas;
      return { text: ['המרה: ' + fmt(x) + ' → ' + fmt(conv[0], 6) + ' ' + conv[1], '',
        (q ? 'נוסחאות תואמות "' + q + '" (' + found.length + '):' : 'דף נוסחאות שנה ג׳:'),
        found.length ? found.map(function (f) { return '• ' + f[0] + ': ' + f[1]; }).join('\n') : 'לא נמצאה נוסחה — נסה מילה אחרת או שאל AI.'].join('\n'),
        title: 'קידומות SI (log10)', bars: { labels: ['p', 'n', 'µ', 'm', '', 'k', 'M', 'G'], values: [-12, -9, -6, -3, 0, 3, 6, 9] } };
    } },

  { id: 'pcb', icon: '▤', title: 'PCB בסיסי', desc: 'רוחב מוליך וזרם (IPC-2221), התנגדות, מפל מתח, מרווח ואימפדנס.',
    fields: [['current', 'זרם במוליך [A]', 2, 'n'], ['width', 'רוחב מוליך [mm]', 1.0, 'n'], ['copper', 'עובי נחושת [oz]', 1, 'n'],
      ['length', 'אורך מוליך [cm]', 10, 'n'], ['voltage', 'מתח מול שכן [V]', 24, 'n'], ['dt', 'עליית טמפ׳ מותרת [°C]', 10, 'n'],
      ['h', 'גובה דיאלקטרי h [mm]', 0.2, 'n'], ['epsr', 'εr של החומר (FR4≈4.4)', 4.4, 'n']],
    compute: function (v) {
      var I = n(v, 'current'), wMm = Math.max(n(v, 'width', 1), 0.01), oz = Math.max(n(v, 'copper', 1), 0.1), L = n(v, 'length') / 100, dT = Math.max(n(v, 'dt', 10), 1);
      var areaMil2 = (wMm / 0.0254) * (oz * 1.378);
      var Imax = 0.048 * Math.pow(dT, 0.44) * Math.pow(areaMil2, 0.725); // IPC-2221 חיצוני
      var areaReq = Math.pow(I / (0.048 * Math.pow(dT, 0.44)), 1 / 0.725);
      var wReqMm = areaReq / (oz * 1.378) * 0.0254;
      var R = 1.72e-8 * L / (wMm / 1000 * oz * 35e-6);
      var volt = n(v, 'voltage'), clearance = volt <= 15 ? 0.13 : volt <= 30 ? 0.25 : volt <= 50 ? 0.6 : volt <= 100 ? 0.8 : volt <= 170 ? 1.25 : volt <= 250 ? 2.5 : volt * 0.01;
      var h = Math.max(n(v, 'h', 0.2), 0.01), epsr = Math.max(n(v, 'epsr', 4.4), 1);
      var wh = wMm / h, epsEff = (epsr + 1) / 2 + (epsr - 1) / 2 * Math.pow(1 + 12 * h / wMm, -0.5); // Hammerstad-Jensen
      var z0 = wh <= 1 ? 60 / Math.sqrt(epsEff) * Math.log(8 * h / wMm + wMm / (4 * h))
        : 120 * Math.PI / (Math.sqrt(epsEff) * (wh + 1.393 + 0.667 * Math.log(wh + 1.444)));
      return { text: ['IPC-2221 (שכבה חיצונית): מוליך ' + fmt(wMm) + 'mm / ' + fmt(oz) + 'oz נושא עד ≈ ' + fmt(Imax, 2) + ' A בעליית ' + fmt(dT) + '°C → ' + (I <= Imax ? 'הזרם שלך תקין ✓' : 'הזרם חורג ✗'),
        'רוחב נדרש ל-' + fmt(I) + 'A: ≈ ' + fmt(wReqMm, 2) + ' mm',
        'התנגדות מוליך: ' + eng(R, 'Ω') + ' · מפל מתח: ' + eng(I * R, 'V') + ' · חימום I²R: ' + eng(I * I * R, 'W'),
        'מרווח מינימלי מומלץ ל-' + fmt(volt) + 'V: ≈ ' + fmt(clearance, 2) + ' mm (בדוק תקן/יצרן)',
        'אימפדנס מיקרוסטריפ מקורב: Z0 ≈ ' + fmt(z0, 1) + ' Ω (h=' + fmt(h) + 'mm, εr=' + fmt(epsr) + ')',
        'כללי אצבע: קבל ניתוק 100nF צמוד לכל IC · מישור אדמה רציף · ויא תרמי מתחת לרגולטור · בדיקת DRC לפני ייצור'].join('\n'),
        draw: function (ctx, w, hgt) {
          ctx.fillStyle = '#141414'; ctx.fillRect(w * 0.08, hgt * 0.15, w * 0.84, hgt * 0.7);
          ctx.strokeStyle = '#3a3a3a'; ctx.strokeRect(w * 0.08, hgt * 0.15, w * 0.84, hgt * 0.7);
          var tw = Math.max(6, Math.min(60, wMm * 22));
          ctx.fillStyle = '#8f8f8f'; ctx.fillRect(w * 0.14, hgt / 2 - tw / 2, w * 0.72, tw);
          [0.14, 0.86].forEach(function (fx) { ctx.fillStyle = '#b8b8b8'; ctx.beginPath(); ctx.arc(w * fx, hgt / 2, Math.max(14, tw * 0.8), 0, 7); ctx.fill(); ctx.fillStyle = '#080808'; ctx.beginPath(); ctx.arc(w * fx, hgt / 2, 6, 0, 7); ctx.fill(); });
          ctx.fillStyle = '#b8b8b8'; ctx.font = '13px system-ui,sans-serif'; ctx.textAlign = 'center';
          ctx.fillText('מוליך ' + fmt(wMm) + 'mm · ' + fmt(I) + 'A · אורך ' + fmt(n(v, 'length')) + 'cm · מפל ' + eng(I * R, 'V'), w / 2, hgt * 0.15 - 10);
          ctx.fillText('מרווח מומלץ לשכן: ' + fmt(clearance, 2) + 'mm', w / 2, hgt * 0.92);
        } };
    } },

  { id: 'final', icon: '★', title: 'פרויקט גמר', desc: 'תוכנית עבודה, אבני דרך (גאנט), תקציב, סיכונים ורשימת תוצרים.',
    fields: [['name', 'שם הפרויקט', 'מערכת ניטור חכמה מבוססת IoT', 't'],
      ['area', 'תחום', 'embedded', 's', [['embedded', 'Embedded / IoT'], ['power', 'הספק / אנרגיה'], ['comm', 'תקשורת / DSP'], ['control', 'בקרה / רובוטיקה'], ['analog', 'אנלוגי / RF']]],
      ['weeks', 'משך [שבועות]', 14, 'n'], ['team', 'גודל צוות', 2, 'n'], ['hours', 'שעות בשבוע לאדם', 8, 'n'], ['budget', 'תקציב [₪]', 1500, 'n']],
    compute: function (v) {
      var weeks = Math.max(2, Math.round(n(v, 'weeks', 14))), team = Math.max(1, Math.round(n(v, 'team', 2))),
        hours = n(v, 'hours', 8), budget = n(v, 'budget');
      var phases = [['סקירת ספרות והגדרת דרישות', 0, 0.15], ['תכנון מערכת וסימולציות', 0.1, 0.35], ['הזמנת רכיבים / PCB', 0.3, 0.45],
        ['מימוש חומרה ותוכנה', 0.4, 0.75], ['אינטגרציה ובדיקות', 0.7, 0.9], ['מדידות, דוח ומצגת', 0.85, 1]];
      var risks = { embedded: 'זמני אספקת רכיבים, באגי דרייברים, צריכת הספק', power: 'בטיחות מתח גבוה, חימום, EMI ותקני בידוד',
        comm: 'רעש/הפרעות בסביבה אמיתית, כיול אנטנה, latency', control: 'יציבות חוג, רעש חיישנים, חיכוך/בקלאש מכני',
        analog: 'פרזיטיות PCB, רעש והארקה, סובלנות רכיבים' }[v.area];
      var lines = ['פרויקט: ' + v.name + ' · ' + weeks + ' שבועות · צוות ' + team + ' · סה״כ ≈ ' + fmt(weeks * team * hours, 0) + ' שעות-אדם', '',
        'אבני דרך:'].concat(phases.map(function (p) {
          return '• שבועות ' + Math.max(1, Math.round(p[1] * weeks)) + '–' + Math.round(p[2] * weeks) + ': ' + p[0];
        })).concat(['', 'תקציב ' + fmt(budget, 0) + '₪: רכיבים/PCB 55% (' + fmt(budget * 0.55, 0) + '₪) · כלים/מדידה 15% · מארז/מכניקה 15% · רזרבה לתקלות 15%',
          'סיכונים מרכזיים (' + v.area + '): ' + risks,
          'תוצרים: דוח + מצגת + הדגמה חיה + קוד/שרטוטים במאגר + טבלת מדידות מול דרישות',
          'טיפ: אב-טיפוס על breadboard עד שבוע ' + Math.round(weeks * 0.4) + ', PCB רק אחרי שהמעגל עובד.']);
      return { text: lines.join('\n'), draw: function (ctx, w, h) {
        ctx.font = '12px system-ui,sans-serif'; var x0 = w * 0.06, x1 = w * 0.94, top = 34, rh = (h - top - 26) / phases.length;
        ctx.fillStyle = '#b8b8b8'; ctx.textAlign = 'center'; ctx.fillText('גאנט — ' + weeks + ' שבועות', w / 2, 20);
        phases.forEach(function (p, i) {
          var y = top + i * rh;
          ctx.fillStyle = i % 2 ? '#5c5c5c' : '#9a9a9a';
          ctx.beginPath();
          var bx = x0 + p[1] * (x1 - x0), bw = (p[2] - p[1]) * (x1 - x0);
          if (ctx.roundRect) ctx.roundRect(bx, y + 3, bw, rh - 8, 8); else ctx.rect(bx, y + 3, bw, rh - 8);
          ctx.fill();
          ctx.fillStyle = '#c8c8c8'; ctx.textAlign = 'right'; ctx.fillText(p[0], x1 - 4, y + rh / 2 + 4);
        });
        ctx.fillStyle = TXT; ctx.textAlign = 'center';
        for (var wk = 0; wk <= weeks; wk += Math.max(1, Math.round(weeks / 7))) ctx.fillText('שבוע ' + wk, x0 + wk / weeks * (x1 - x0), h - 6);
      } };
    } }
  ];

  /* ---------- ממשק ---------- */
  var overlay = null, currentTool = null, lastResult = '', lastValues = {};

  function build() {
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.className = 'lz-sci-overlay';
    overlay.setAttribute('dir', 'rtl'); overlay.setAttribute('lang', 'he');
    overlay.innerHTML =
      '<div class="lz-sci-wrap">' +
        '<div class="lz-sci-head"><div class="lz-sci-logo">∑</div>' +
          '<div><h1>Science AI</h1><p>הנדסת חשמל · שנה ג׳ · 20 כלים אינטראקטיביים עם חישוב מקומי ושאל AI</p></div>' +
          '<div class="lz-sci-spacer"></div>' +
          '<button type="button" class="lz-sci-btn" data-act="home">כל הכלים</button>' +
          '<button type="button" class="lz-sci-btn" data-act="close" aria-label="סגור">✕ סגור</button></div>' +
        '<div data-view="grid">' +
          '<input class="lz-sci-search" type="search" placeholder="חיפוש כלי… (למשל: bode, מנוע, מבחן, pcb)">' +
          '<div class="lz-sci-count"></div><div class="lz-sci-grid"></div></div>' +
        '<div data-view="detail" class="lz-sci-detail" style="display:none"></div>' +
      '</div>';
    document.body.appendChild(overlay);
    overlay.querySelector('[data-act="close"]').addEventListener('click', close);
    overlay.querySelector('[data-act="home"]').addEventListener('click', showGrid);
    overlay.querySelector('.lz-sci-search').addEventListener('input', function (e) { renderGrid(e.target.value); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && overlay && overlay.style.display !== 'none') close(); });
    renderGrid('');
    return overlay;
  }

  function renderGrid(filter) {
    var grid = overlay.querySelector('.lz-sci-grid'), q = String(filter || '').trim().toLowerCase();
    var list = TOOLS.filter(function (t) { return !q || (t.title + ' ' + t.desc + ' ' + t.id).toLowerCase().indexOf(q) >= 0; });
    overlay.querySelector('.lz-sci-count').textContent = list.length + ' מתוך ' + TOOLS.length + ' כלים';
    grid.innerHTML = list.length ? '' : '<div class="lz-sci-empty">לא נמצא כלי תואם — נסה מילה אחרת.</div>';
    list.forEach(function (t) {
      var card = document.createElement('button');
      card.type = 'button'; card.className = 'lz-sci-card';
      card.innerHTML = '<span class="lz-sci-num">' + (TOOLS.indexOf(t) + 1) + '/20</span>' +
        '<div class="lz-sci-ico">' + esc(t.icon) + '</div><h3>' + esc(t.title) + '</h3><p>' + esc(t.desc) + '</p>';
      card.addEventListener('click', function () { openTool(t); });
      grid.appendChild(card);
    });
  }

  function showGrid() {
    currentTool = null;
    overlay.querySelector('[data-view="grid"]').style.display = '';
    overlay.querySelector('[data-view="detail"]').style.display = 'none';
    overlay.scrollTop = 0;
  }

  function fieldHtml(f) {
    var id = f[0], label = f[1], def = f[2], type = f[3] || 'n', wide = type.indexOf('ta') === 0;
    var input;
    if (type === 's') input = '<select data-field="' + id + '">' + f[4].map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(def) ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('') + '</select>';
    else if (wide) input = '<textarea data-field="' + id + '" class="' + (type.indexOf('code') >= 0 ? 'lz-sci-code' : '') + '">' + esc(def) + '</textarea>';
    else if (type === 't') input = '<input data-field="' + id + '" type="text" value="' + esc(def) + '">';
    else input = '<input data-field="' + id + '" type="number" step="any" inputmode="decimal" value="' + esc(def) + '">';
    return '<div class="lz-sci-field' + (wide ? ' lz-sci-field-wide' : '') + '"><label>' + esc(label) + '</label>' + input + '</div>';
  }

  function collect(detail) {
    var v = {};
    detail.querySelectorAll('[data-field]').forEach(function (el) { v[el.getAttribute('data-field')] = el.value; });
    return v;
  }

  function runCompute(detail) {
    if (!currentTool) return;
    lastValues = collect(detail);
    var out;
    try { out = currentTool.compute(lastValues) || { text: '' }; }
    catch (e) { out = { text: 'שגיאת חישוב: ' + (e && e.message ? e.message : e) + '\nבדוק את הקלטים (חלוקה באפס / ערכים חסרים).' }; }
    lastResult = out.text || '';
    detail.querySelector('.lz-sci-result').textContent = lastResult;
    var canvas = detail.querySelector('.lz-sci-canvas');
    requestAnimationFrame(function () { renderCanvas(canvas, out); });
  }

  function openTool(tool) {
    currentTool = tool;
    var detail = overlay.querySelector('[data-view="detail"]');
    overlay.querySelector('[data-view="grid"]').style.display = 'none';
    detail.style.display = '';
    detail.innerHTML =
      '<div class="lz-sci-detail-head"><button type="button" class="lz-sci-btn" data-act="back">→ חזרה לכלים</button>' +
        '<div><h2>' + esc(tool.icon) + ' ' + esc(tool.title) + '</h2><p>' + esc(tool.desc) + '</p></div></div>' +
      '<div class="lz-sci-panel"><h4>קלטים</h4><div class="lz-sci-fields">' + tool.fields.map(fieldHtml).join('') + '</div>' +
        '<div class="lz-sci-actions"><button type="button" class="lz-sci-btn lz-sci-btn-primary" data-act="compute">חשב / בדוק</button>' +
        '<button type="button" class="lz-sci-btn" data-act="ask">שאל AI על התוצאה</button></div>' +
        '<div class="lz-sci-hint">החישוב מתעדכן אוטומטית עם שינוי קלט. "שאל AI" שולח את הקלטים והתוצאה המקומית למודל להסבר מעמיק.</div></div>' +
      '<div class="lz-sci-panel"><h4>גרף / תצוגה</h4><canvas class="lz-sci-canvas"></canvas></div>' +
      '<div class="lz-sci-panel"><h4>תוצאה</h4><pre class="lz-sci-result"></pre>' +
        '<div class="lz-sci-ai-out" aria-live="polite"></div></div>';
    detail.querySelector('[data-act="back"]').addEventListener('click', showGrid);
    detail.querySelector('[data-act="compute"]').addEventListener('click', function () { runCompute(detail); });
    detail.querySelector('[data-act="ask"]').addEventListener('click', function () { askAI(detail, this); });
    var timer = null;
    detail.querySelectorAll('[data-field]').forEach(function (el) {
      el.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { runCompute(detail); }, 180); });
      el.addEventListener('change', function () { runCompute(detail); });
    });
    overlay.scrollTop = 0;
    runCompute(detail);
  }

  /* ---------- שאל AI: POST /api/chat ---------- */
  function authToken() {
    try {
      if (window.lz && window.lz.authToken) return window.lz.authToken;
      if (typeof lz !== 'undefined' && lz && lz.authToken) return lz.authToken;
    } catch (e) { /* ממשיכים ל-localStorage */ }
    try { return localStorage.getItem('lz.authToken') || ''; } catch (e) { return ''; }
  }

  function askAI(detail, btn) {
    if (!currentTool) return;
    runCompute(detail);
    var out = detail.querySelector('.lz-sci-ai-out');
    out.className = 'lz-sci-ai-out lz-sci-show';
    out.textContent = 'שואל את ה-AI…';
    btn.disabled = true;
    var inputsText = currentTool.fields.map(function (f) {
      var val = String(lastValues[f[0]] == null ? '' : lastValues[f[0]]);
      return f[1] + ': ' + (val.length > 1500 ? val.slice(0, 1500) + '…' : val);
    }).join('\n');
    var system = 'אתה מרצה ומתרגל להנדסת חשמל שנה ג׳. ענה בעברית, בצורה מדויקת ומובנית: הסבר את העיקרון, בדוק את החישוב המקומי, הצבע על טעויות או הנחות, ותן דוגמה/טיפ למבחן. השתמש ביחידות SI ובנוסחאות ברורות.';
    var user = 'כלי: ' + currentTool.title + '\n\nקלטים:\n' + inputsText + '\n\nתוצאת החישוב המקומי:\n' +
      String(lastResult).slice(0, 4000) + '\n\nהסבר את התוצאה שלב-שלב, אמת אותה, והוסף מה חשוב לזכור למבחן בנושא הזה.';
    var headers = { 'Content-Type': 'application/json' };
    var token = authToken();
    if (token) headers['x-lz-token'] = token;
    fetch('/api/chat', {
      method: 'POST', headers: headers,
      body: JSON.stringify({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], level: 2, tier: 'fera' })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error((j && (j.error || j.message)) || ('HTTP ' + r.status));
        return j;
      });
    }).then(function (j) {
      out.textContent = (j && j.text) ? j.text : 'התקבלה תשובה ריקה מהשרת.';
    }).catch(function (e) {
      out.textContent = 'שגיאה בפנייה ל-AI: ' + (e && e.message ? e.message : e) + '\nהחישוב המקומי למעלה עדיין תקף. בדוק חיבור/התחברות ונסה שוב.';
    }).then(function () { btn.disabled = false; });
  }

  /* ---------- פתיחה / סגירה ---------- */
  function findTool(tool) {
    if (tool === undefined || tool === null || tool === '' || tool === true || tool === '1') return null;
    if (typeof tool === 'number') return TOOLS[tool - 1] || TOOLS[tool] || null;
    var q = String(tool).toLowerCase();
    return TOOLS.filter(function (t) { return t.id === q || t.title.toLowerCase().indexOf(q) >= 0; })[0] || null;
  }
  function open(tool) {
    build();
    overlay.style.display = '';
    document.documentElement.style.overflow = 'hidden';
    var t = findTool(tool);
    if (t) openTool(t); else showGrid();
  }
  function close() {
    if (overlay) overlay.style.display = 'none';
    document.documentElement.style.overflow = '';
  }

  window.LZScience = { open: open, close: close, tools: TOOLS.map(function (t) { return { id: t.id, title: t.title }; }) };

  /* ?science=1 או ?science=<tool-id> */
  try {
    var param = new URLSearchParams(window.location.search).get('science');
    if (param !== null && param !== '0' && param !== 'false') {
      var start = function () { open(param === '' ? undefined : param); };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
      else start();
    }
  } catch (e) { /* בלי פרמטר — נפתח רק דרך LZScience.open() */ }
})();
