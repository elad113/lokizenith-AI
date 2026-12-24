/* Ultron 4.1 interactive drawings: graphs, charts and geometry inside answers (rd41) */
(() => {
'use strict';
const NS = 'http://www.w3.org/2000/svg';
const S = (t, a) => { const e = document.createElementNS(NS, t); for (const k in (a || {})) e.setAttribute(k, a[k]); return e; };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (n) => { if (!Number.isFinite(n)) return '—'; const a = Math.abs(n); return (a >= 1e5 || (a > 0 && a < 1e-3)) ? n.toExponential(2) : String(+n.toFixed(a < 10 ? 3 : 2)); };
const PAL = ['#e8e8e8', '#8ab4ff', '#f2b36f', '#c79bff', '#ff8f8f', '#7fd3e6', '#f4e07a'];
function parse(raw){ if (raw && typeof raw === 'object') return raw; try { return JSON.parse(String(raw || '').trim()); } catch { return null; } }
function compile(expr){
  let e = String(expr || '').toLowerCase().replace(/^\s*(y|f\s*\(\s*x\s*\))\s*=\s*/, '').replace(/\s+/g, '');
  if (!/^[0-9x+\-*/^().,a-z]*$/.test(e)) return null;
  const words = e.match(/[a-z]+/g) || [];
  const ok = ['x', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sqrt', 'abs', 'log', 'ln', 'exp', 'pi', 'e', 'floor', 'ceil', 'round', 'min', 'max', 'pow', 'sign'];
  if (words.some(w => !ok.includes(w))) return null;
  e = e.replace(/(\d)(x|\()/g, '$1*$2').replace(/\)(x|\d|\()/g, ')*$1').replace(/x(\d|\()/g, 'x*$1').replace(/\^/g, '**').replace(/\bln\(/g, 'log(').replace(/\bpi\b/g, 'PI').replace(/\be\b/g, 'E');
  e = e.replace(/\b(sin|cos|tan|asin|acos|atan|sqrt|abs|log|exp|floor|ceil|round|min|max|pow|sign|PI|E)\b/g, 'Math.$1');
  try { const f = new Function('x', 'return (' + e + ');'); f(1); return f; } catch { return null; }
}
const pt = (d) => Array.isArray(d) ? [+d[0], +d[1]] : (d && Number.isFinite(+d.x) && Number.isFinite(+d.y)) ? [+d.x, +d.y] : null;

/* Smart UI geometry normalization: models emit many shapes; accept them all. */
function normGeometry(s){
  if (!s || typeof s !== 'object') return s;
  const out = Object.assign({}, s);
  let pts = {};
  const addPt = (name, v) => { const q = pt(v) || (v && pt([v.x, v.y])); if (name && q) pts[String(name)] = q; };
  const src = s.points || s.vertices || s.verts || {};
  if (Array.isArray(src)) src.forEach((p, i) => addPt(p && (p.name || p.label || p.id) || String.fromCharCode(65 + i), p));
  else if (src && typeof src === 'object') Object.entries(src).forEach(([k, v]) => addPt(k, v));
  const shapeName = String(s.shape || s.figure || s.kind || s.name || s.title || '').toLowerCase();
  const shapes = Array.isArray(s.shapes) ? s.shapes : [];
  shapes.forEach(sh => {
    if (!sh || typeof sh !== 'object') return;
    const t = String(sh.type || sh.shape || '').toLowerCase();
    const vs = sh.vertices || sh.points || sh.corners;
    if (Array.isArray(vs)) vs.forEach((v, i) => { if (typeof v === 'string') return; addPt(v.name || v.label || String.fromCharCode(65 + Object.keys(pts).length), v); });
    if (!Object.keys(pts).length) seedShape(t || shapeName, sh);
  });
  function seedShape(t, sh){
    sh = sh || {};
    const base = +sh.base || +sh.width || +sh.a || 6, h = +sh.height || +sh.h || 4, slant = +sh.slant || base * 0.25;
    if (/parallelogram|מקבילית/.test(t)) pts = { A:[0,0], B:[base,0], C:[base+slant,h], D:[slant,h] };
    else if (/triangle|משולש/.test(t)) pts = { A:[0,0], B:[base,0], C:[base/2,h] };
    else if (/rectangle|מלבן|square|ריבוע/.test(t)) pts = { A:[0,0], B:[base,0], C:[base,h], D:[0,h] };
    else if (/circle|מעגל/.test(t)) pts = { O:[0,0] };
    else if (/trapez|טרפז/.test(t)) pts = { A:[0,0], B:[base,0], C:[base*0.75,h], D:[base*0.25,h] };
  }
  if (!Object.keys(pts).length) seedShape(shapeName, s);
  out.points = pts;
  const names = Object.keys(pts);
  const nameList = (v) => {
    if (Array.isArray(v)) return v.map(x => String(x && (x.name || x.label) || x)).filter(n => pts[n]);
    if (typeof v === 'string') return v.replace(/[^A-Za-z]/g, '').split('').filter(n => pts[n]);
    return [];
  };
  let polys = (s.polygons || s.polygon || []).map ? [].concat(s.polygons || s.polygon || []) : [];
  polys = polys.map(nameList).filter(p2 => p2.length >= 3);
  shapes.forEach(sh => { const vs = nameList(sh.vertices || sh.points || sh.corners || sh.name); if (vs.length >= 3) polys.push(vs); });
  if (!polys.length && names.length >= 3 && !/circle|מעגל/.test(shapeName)) polys = [names];
  out.polygons = polys;
  let segs = [];
  const addSeg = (a, b) => { if (pts[a] && pts[b] && a !== b && !segs.some(x => (x[0]===a&&x[1]===b)||(x[0]===b&&x[1]===a))) segs.push([a,b]); };
  (Array.isArray(s.segments) ? s.segments : s.edges || s.lines || []).forEach(sg => {
    if (typeof sg === 'string'){ const n = nameList(sg); if (n.length >= 2) addSeg(n[0], n[1]); }
    else if (Array.isArray(sg)) addSeg(String(sg[0]), String(sg[1]));
    else if (sg && typeof sg === 'object') addSeg(String(sg.from || sg.a || sg.start || ''), String(sg.to || sg.b || sg.end || ''));
  });
  polys.forEach(poly => poly.forEach((n, i) => addSeg(n, poly[(i + 1) % poly.length])));
  out.segments = segs;
  out.angles = (Array.isArray(s.angles) ? s.angles : []).map(a => nameList(a)).filter(a => a.length === 3);
  out.circles = (Array.isArray(s.circles) ? s.circles : /circle|מעגל/.test(shapeName) ? [{ center: names[0] || 'O', r: +s.r || +s.radius || 3 }] : [])
    .map(ci => ({ center: ci.center || ci.c || names[0], r: +ci.r || +ci.radius || 1 })).filter(ci => pts[ci.center] || pt(ci.center));
  if (s.lengths == null) out.lengths = true;
  return out;
}

function accepts(lang, raw){
  const s = parse(raw); if (!s || typeof s !== 'object') return false;
  const t = String(s.type || s.kind || '').toLowerCase();
  if (['bar', 'line', 'pie', 'donut'].includes(t)) return Array.isArray(s.labels) && Array.isArray(s.series);
  if (['plot', 'function', 'graph'].includes(t)) return Array.isArray(s.functions) && s.functions.every(f => compile(typeof f === 'string' ? f : (f.expr || f.fn || f.f || f.y)));
  if (t === 'geometry'){ const n = normGeometry(s); const vals = Object.values(n.points || {}); return vals.length > 0 && vals.every(v => Array.isArray(v) && v.every(Number.isFinite)); }
  return false;
}
function shell(title, kind){
  const box = document.createElement('div'); box.className = 'lzd';
  box.innerHTML = '<div class="lzd-h"><span class="lzd-k">' + esc(kind) + '</span><b dir="auto">' + mathHtml(title || '') + '</b><span class="lzd-sp"></span><button type="button" class="lzd-b lzd-reset" title="Reset" aria-label="Reset"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg></button><button type="button" class="lzd-b lzd-dl" title="Download SVG" aria-label="Download SVG"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg></button></div><div class="lzd-c"></div><div class="lzd-r" aria-live="polite"></div>';
  return box;
}
function makeAxes(svg, W, H, X, Y, pad){
  const sx = (x) => pad + (x - X[0]) / (X[1] - X[0]) * (W - 2 * pad), sy = (y) => H - pad - (y - Y[0]) / (Y[1] - Y[0]) * (H - 2 * pad);
  const g = S('g', { class: 'lzd-grid' });
  const step = (a, b) => { const r = (b - a) / 8; const p = Math.pow(10, Math.floor(Math.log10(r))); const m = r / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; };
  const dx = step(X[0], X[1]), dy = step(Y[0], Y[1]);
  for (let x = Math.ceil(X[0] / dx) * dx; x <= X[1] + 1e-9; x += dx){ g.append(S('line', { x1: sx(x), x2: sx(x), y1: pad, y2: H - pad })); const t = S('text', { x: sx(x), y: Math.min(H - pad + 14, Math.max(pad + 12, sy(0) + 14)), 'text-anchor': 'middle', class: 'lzd-tk' }); t.textContent = fmt(+x.toFixed(6)); if (Math.abs(x) > 1e-9) g.append(t); }
  for (let y = Math.ceil(Y[0] / dy) * dy; y <= Y[1] + 1e-9; y += dy){ g.append(S('line', { y1: sy(y), y2: sy(y), x1: pad, x2: W - pad })); const t = S('text', { y: sy(y) + 4, x: Math.max(pad + 4, Math.min(W - pad - 4, sx(0) - 6)), 'text-anchor': 'end', class: 'lzd-tk' }); t.textContent = fmt(+y.toFixed(6)); if (Math.abs(y) > 1e-9) g.append(t); }
  svg.append(g);
  if (X[0] <= 0 && X[1] >= 0) svg.append(S('line', { x1: sx(0), x2: sx(0), y1: pad, y2: H - pad, class: 'lzd-ax' }));
  if (Y[0] <= 0 && Y[1] >= 0) svg.append(S('line', { y1: sy(0), y2: sy(0), x1: pad, x2: W - pad, class: 'lzd-ax' }));
  return { sx, sy, ix: (px) => X[0] + (px - pad) / (W - 2 * pad) * (X[1] - X[0]), iy: (py) => Y[0] + (H - pad - py) / (H - 2 * pad) * (Y[1] - Y[0]) };
}
function svgPoint(svg, ev){ const r = svg.getBoundingClientRect(); const vb = svg.viewBox.baseVal; return [(ev.clientX - r.left) / r.width * vb.width, (ev.clientY - r.top) / r.height * vb.height]; }
function plot(s, box){
  const fns = s.functions.map((f, i) => { const o = typeof f === 'string' ? { expr: f } : f; const ex = o.expr || o.fn || o.f || o.y; return { label: texText(o.label || ('f' + (i ? i + 1 : '') + '(x) = ' + ex)), fn: compile(ex), color: o.color || PAL[i % PAL.length] }; });
  let X = (s.x || s.xRange || [-6, 6]).map(Number);
  let Y = s.y || s.yRange;
  if (!Y){ let lo = Infinity, hi = -Infinity; for (const f of fns) for (let i = 0; i <= 200; i++){ const v = f.fn(X[0] + (X[1] - X[0]) * i / 200); if (Number.isFinite(v)){ lo = Math.min(lo, v); hi = Math.max(hi, v); } } if (!Number.isFinite(lo)){ lo = -5; hi = 5; } const m = (hi - lo) * 0.12 || 1; Y = [lo - m, hi + m]; }
  Y = Y.map(Number);
  const W = 640, H = 400, pad = 30, c = box.querySelector('.lzd-c'), rd = box.querySelector('.lzd-r');
  const svg = S('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'lzd-svg', role: 'img', 'aria-label': s.title || 'Graph' }); c.append(svg);
  const A = makeAxes(svg, W, H, X, Y, pad);
  for (const f of fns){ let d = '', pen = false; for (let i = 0; i <= 600; i++){ const x = X[0] + (X[1] - X[0]) * i / 600, y = f.fn(x); if (!Number.isFinite(y) || y < Y[0] - (Y[1] - Y[0]) * 2 || y > Y[1] + (Y[1] - Y[0]) * 2){ pen = false; continue; } d += (pen ? 'L' : 'M') + A.sx(x).toFixed(1) + ' ' + A.sy(y).toFixed(1); pen = true; } svg.append(S('path', { d, class: 'lzd-fn', stroke: f.color })); }
  for (const p of (s.points || [])){ const q = pt(p) || [+p.x, +p.y]; svg.append(S('circle', { cx: A.sx(q[0]), cy: A.sy(q[1]), r: 5, class: 'lzd-pt' })); if (p.label){ const t = S('text', { x: A.sx(q[0]) + 8, y: A.sy(q[1]) - 8, class: 'lzd-lb' }); t.textContent = texText(p.label); svg.append(t); } }
  const cross = S('line', { y1: pad, y2: H - pad, class: 'lzd-cross', visibility: 'hidden' }); svg.append(cross);
  const dots = fns.map(f => { const d = S('circle', { r: 4.5, fill: f.color, class: 'lzd-dot', visibility: 'hidden' }); svg.append(d); return d; });
  const legend = fns.map(f => '<span class="lzd-lg"><i style="background:' + f.color + '"></i>' + esc(f.label) + '</span>').join('');
  rd.innerHTML = legend + '<span class="lzd-hint">Hover or tap the graph to read values</span>';
  const show = (ev) => { const [px] = svgPoint(svg, ev); if (px < pad || px > W - pad) return; const x = A.ix(px); cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible'); const vals = fns.map((f, i) => { const y = f.fn(x); if (Number.isFinite(y) && y >= Y[0] && y <= Y[1]){ dots[i].setAttribute('cx', px); dots[i].setAttribute('cy', A.sy(y)); dots[i].setAttribute('visibility', 'visible'); } else dots[i].setAttribute('visibility', 'hidden'); return '<span class="lzd-lg"><i style="background:' + f.color + '"></i>' + esc(f.label.split('=')[0].trim() || 'y') + ' = <b>' + fmt(y) + '</b></span>'; }); rd.innerHTML = '<span class="lzd-lg">x = <b>' + fmt(x) + '</b></span>' + vals.join(''); };
  svg.addEventListener('pointermove', show); svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); dots.forEach(d => d.setAttribute('visibility', 'hidden')); rd.innerHTML = legend + '<span class="lzd-hint">Hover or tap the graph to read values</span>'; });
  return svg;
}
function geometry(s0, box){
  const s = normGeometry(s0);
  const src = s.points; const P0 = {}; if (Array.isArray(src)) src.forEach((p, i) => { P0[p.name || p.label || String.fromCharCode(65 + i)] = pt(p); }); else for (const k in src) P0[k] = pt(src[k]);
  const P = JSON.parse(JSON.stringify(P0));
  const names = Object.keys(P); const xs = names.map(n => P[n][0]), ys = names.map(n => P[n][1]);
  (s.circles || []).forEach(ci => { const cc = P[ci.center] || pt(ci.center); if (cc){ xs.push(cc[0] - ci.r, cc[0] + ci.r); ys.push(cc[1] - ci.r, cc[1] + ci.r); } });
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const span = Math.max(x1 - x0, y1 - y0, 2) * 0.6; const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const W = 640, H = 420, pad = 26; const ar = (W - 2 * pad) / (H - 2 * pad);
  const X = [cx - span * ar, cx + span * ar], Y = [cy - span, cy + span];
  const c = box.querySelector('.lzd-c'), rd = box.querySelector('.lzd-r');
  const svg = S('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'lzd-svg', role: 'img', 'aria-label': s.title || 'Geometry' }); c.append(svg);
  const A = makeAxes(svg, W, H, X, Y, pad); svg.querySelector('.lzd-grid').classList.add('soft');
  const layer = S('g'); svg.append(layer); const top = S('g'); svg.append(top);
  const len = (a, b) => Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1]);
  const angle = (a, v, b) => { const u = [P[a][0] - P[v][0], P[a][1] - P[v][1]], w = [P[b][0] - P[v][0], P[b][1] - P[v][1]]; return Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1]) / (Math.hypot(...u) * Math.hypot(...w) || 1)))) * 180 / Math.PI; };
  const area = (poly) => Math.abs(poly.reduce((s2, n, i) => { const m = poly[(i + 1) % poly.length]; return s2 + P[n][0] * P[m][1] - P[m][0] * P[n][1]; }, 0)) / 2;
  const draw = () => {
    layer.innerHTML = ''; top.innerHTML = '';
    (s.polygons || []).forEach((poly, i) => { if (poly.every(n => P[n])) layer.append(S('polygon', { points: poly.map(n => A.sx(P[n][0]) + ',' + A.sy(P[n][1])).join(' '), class: 'lzd-poly', fill: PAL[(i + 1) % PAL.length] })); });
    (s.circles || []).forEach(ci => { const cc = P[ci.center] || pt(ci.center); if (!cc) return; layer.append(S('ellipse', { cx: A.sx(cc[0]), cy: A.sy(cc[1]), rx: Math.abs(A.sx(cc[0] + ci.r) - A.sx(cc[0])), ry: Math.abs(A.sy(cc[1] + ci.r) - A.sy(cc[1])), class: 'lzd-circ' })); });
    (s.segments || []).forEach(sg => { const [a, b] = Array.isArray(sg) ? sg : [sg.from, sg.to]; if (!P[a] || !P[b]) return; const l = S('line', { x1: A.sx(P[a][0]), y1: A.sy(P[a][1]), x2: A.sx(P[b][0]), y2: A.sy(P[b][1]), class: 'lzd-seg', 'data-k': a + b }); layer.append(l); const hit = S('line', { x1: l.getAttribute('x1'), y1: l.getAttribute('y1'), x2: l.getAttribute('x2'), y2: l.getAttribute('y2'), class: 'lzd-hit' }); hit.addEventListener('pointerenter', () => { rd.innerHTML = '<span class="lzd-lg">' + esc(a + b) + ' = <b>' + fmt(len(a, b)) + '</b></span>'; }); hit.addEventListener('pointerdown', () => { rd.innerHTML = '<span class="lzd-lg">' + esc(a + b) + ' = <b>' + fmt(len(a, b)) + '</b></span>'; }); layer.append(hit); if (s.lengths){ const t = S('text', { x: (A.sx(P[a][0]) + A.sx(P[b][0])) / 2 + 6, y: (A.sy(P[a][1]) + A.sy(P[b][1])) / 2 - 6, class: 'lzd-tk len' }); t.textContent = fmt(len(a, b)); layer.append(t); } });
    (s.angles || []).forEach(an => { const [a, v, b] = an; if (!P[a] || !P[v] || !P[b]) return; const r0 = 22; const ang = (n) => Math.atan2(-(A.sy(P[n][1]) - A.sy(P[v][1])), A.sx(P[n][0]) - A.sx(P[v][0])); let t1 = ang(a), t2 = ang(b); let d = t2 - t1; while (d <= -Math.PI) d += 2 * Math.PI; while (d > Math.PI) d -= 2 * Math.PI; const vx = A.sx(P[v][0]), vy = A.sy(P[v][1]); const p1 = [vx + r0 * Math.cos(t1), vy - r0 * Math.sin(t1)], p2 = [vx + r0 * Math.cos(t1 + d), vy - r0 * Math.sin(t1 + d)]; layer.append(S('path', { d: 'M' + p1 + ' A' + r0 + ' ' + r0 + ' 0 0 ' + (d > 0 ? 0 : 1) + ' ' + p2, class: 'lzd-ang' })); const tm = t1 + d / 2; const t = S('text', { x: vx + (r0 + 16) * Math.cos(tm), y: vy - (r0 + 16) * Math.sin(tm) + 4, 'text-anchor': 'middle', class: 'lzd-tk ang' }); t.textContent = fmt(angle(a, v, b)) + '°'; layer.append(t); });
    names.forEach(n => { const g = S('g', { class: 'lzd-pg', tabindex: '0' }); const X0 = A.sx(P[n][0]), Y0 = A.sy(P[n][1]); g.append(S('circle', { cx: X0, cy: Y0, r: 14, class: 'lzd-grab' })); g.append(S('circle', { cx: X0, cy: Y0, r: 5.5, class: 'lzd-pt' })); const t = S('text', { x: X0 + 9, y: Y0 - 9, class: 'lzd-lb' }); t.textContent = texText(n); g.append(t); g.addEventListener('pointerdown', (ev) => { ev.preventDefault(); drag = n; svg.setPointerCapture(ev.pointerId); info(n); }); g.addEventListener('pointerenter', () => info(n)); top.append(g); });
  };
  const info = (n) => { const bits = ['<span class="lzd-lg">' + esc(n) + ' = (<b>' + fmt(P[n][0]) + '</b>, <b>' + fmt(P[n][1]) + '</b>)</span>']; (s.polygons || []).forEach(poly => { if (poly.includes(n)) bits.push('<span class="lzd-lg">Area ' + esc(poly.join('')) + ' = <b>' + fmt(area(poly)) + '</b></span>'); }); rd.innerHTML = bits.join(''); };
  let drag = null;
  svg.addEventListener('pointermove', (ev) => { if (!drag || s.static) return; const [px, py] = svgPoint(svg, ev); P[drag] = [+A.ix(px).toFixed(2), +A.iy(py).toFixed(2)]; draw(); info(drag); });
  const end = () => { drag = null; }; svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
  draw();
  const summary = () => { const bits = (s.segments || []).slice(0, 6).map(sg => { const [a, b] = Array.isArray(sg) ? sg : [sg.from, sg.to]; return P[a] && P[b] ? '<span class="lzd-lg">' + esc(a + b) + ' = <b>' + fmt(len(a, b)) + '</b></span>' : ''; }); rd.innerHTML = bits.join('') + '<span class="lzd-hint">Drag the points · hover a side to measure</span>'; };
  summary();
  box.querySelector('.lzd-reset').onclick = () => { for (const k in P0) P[k] = P0[k].slice(); draw(); summary(); };
  return svg;
}
function chart(s, box){
  const t = String(s.type).toLowerCase(); const labels = s.labels.map(x => texText(String(x))); const series = s.series.map((x, i) => ({ name: texText(x.name || ('Series ' + (i + 1))), data: (x.data || []).map(Number), color: x.color || PAL[i % PAL.length] }));
  const unit = s.unit || ''; const W = 640, H = 360, c = box.querySelector('.lzd-c'), rd = box.querySelector('.lzd-r');
  const svg = S('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'lzd-svg', role: 'img', 'aria-label': s.title || 'Chart' }); c.append(svg);
  const say = (lab, nm, v, extra) => { rd.innerHTML = '<span class="lzd-lg"><b>' + esc(lab) + '</b></span><span class="lzd-lg">' + esc(nm) + ': <b>' + esc(unit && /^[$€£₪]/.test(unit) ? unit + fmt(v) : fmt(v) + (unit ? ' ' + unit : '')) + '</b>' + (extra || '') + '</span>'; };
  const legend = () => series.map(x => '<span class="lzd-lg"><i style="background:' + x.color + '"></i>' + esc(x.name) + '</span>').join('') + '<span class="lzd-hint">Hover or tap for values</span>';
  if (t === 'pie' || t === 'donut'){
    const d = series[0].data; const tot = d.reduce((a, b) => a + (b > 0 ? b : 0), 0) || 1; let a0 = -Math.PI / 2; const cx = W / 2, cy = H / 2, R = 140, r = t === 'donut' ? 78 : 0;
    d.forEach((v, i) => { const a1 = a0 + (Math.max(0, v) / tot) * Math.PI * 2; const big = a1 - a0 > Math.PI ? 1 : 0; const p = (ang, rr) => (cx + rr * Math.cos(ang)).toFixed(1) + ' ' + (cy + rr * Math.sin(ang)).toFixed(1); const path = r ? 'M' + p(a0, R) + ' A' + R + ' ' + R + ' 0 ' + big + ' 1 ' + p(a1, R) + ' L' + p(a1, r) + ' A' + r + ' ' + r + ' 0 ' + big + ' 0 ' + p(a0, r) + 'Z' : 'M' + cx + ' ' + cy + ' L' + p(a0, R) + ' A' + R + ' ' + R + ' 0 ' + big + ' 1 ' + p(a1, R) + 'Z'; const el = S('path', { d: path, fill: PAL[i % PAL.length], class: 'lzd-slice' }); const h = () => say(labels[i], series[0].name, v, ' · ' + fmt(v / tot * 100) + '%'); el.addEventListener('pointerenter', h); el.addEventListener('pointerdown', h); svg.append(el); a0 = a1; });
    rd.innerHTML = labels.map((l, i) => '<span class="lzd-lg"><i style="background:' + PAL[i % PAL.length] + '"></i>' + esc(l) + '</span>').join('') + '<span class="lzd-hint">Hover or tap a slice</span>';
    return svg;
  }
  const pad = { l: 46, r: 16, t: 16, b: 34 }; const all = series.flatMap(x => x.data); const lo = Math.min(0, ...all), hi = Math.max(...all, 1) * 1.1;
  const sy = (v) => H - pad.b - (v - lo) / (hi - lo) * (H - pad.t - pad.b); const bw = (W - pad.l - pad.r) / labels.length;
  for (let i = 0; i <= 4; i++){ const v = lo + (hi - lo) * i / 4; svg.append(S('line', { x1: pad.l, x2: W - pad.r, y1: sy(v), y2: sy(v), class: 'lzd-gl' })); const tx = S('text', { x: pad.l - 6, y: sy(v) + 4, 'text-anchor': 'end', class: 'lzd-tk' }); tx.textContent = fmt(+v.toFixed(2)); svg.append(tx); }
  labels.forEach((l, i) => { const tx = S('text', { x: pad.l + bw * i + bw / 2, y: H - 12, 'text-anchor': 'middle', class: 'lzd-tk' }); tx.textContent = l.length > 10 ? l.slice(0, 9) + '…' : l; svg.append(tx); });
  if (t === 'bar'){ const gw = bw * 0.72, w = gw / series.length; series.forEach((x, si) => x.data.forEach((v, i) => { const X0 = pad.l + bw * i + (bw - gw) / 2 + w * si; const el = S('rect', { x: X0 + 1, y: Math.min(sy(v), sy(0)), width: Math.max(2, w - 2), height: Math.abs(sy(0) - sy(v)), rx: 5, fill: x.color, class: 'lzd-bar' }); const h = () => say(labels[i], x.name, v); el.addEventListener('pointerenter', h); el.addEventListener('pointerdown', h); svg.append(el); })); }
  else { series.forEach(x => { const pts = x.data.map((v, i) => [pad.l + bw * i + bw / 2, sy(v)]); svg.append(S('path', { d: pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(''), class: 'lzd-fn', stroke: x.color })); pts.forEach((p, i) => { const el = S('circle', { cx: p[0], cy: p[1], r: 5, fill: x.color, class: 'lzd-dotp' }); const h = () => say(labels[i], x.name, x.data[i]); el.addEventListener('pointerenter', h); el.addEventListener('pointerdown', h); svg.append(el); }); }); }
  rd.innerHTML = legend();
  svg.addEventListener('pointerleave', () => { rd.innerHTML = legend(); });
  return svg;
}

/* ---- symbols: TeX -> Unicode for SVG text, KaTeX for HTML ---- */
const GREEK = { alpha:'α', beta:'β', gamma:'γ', delta:'δ', epsilon:'ε', varepsilon:'ε', theta:'θ', lambda:'λ', mu:'µ', nu:'ν', pi:'π', rho:'ρ', sigma:'σ', tau:'τ', phi:'φ', varphi:'φ', omega:'ω', Gamma:'Γ', Delta:'Δ', Theta:'Θ', Lambda:'Λ', Sigma:'Σ', Phi:'Φ', Omega:'Ω', angle:'∠', approx:'≈', cdot:'·', times:'×', pm:'±', le:'≤', leq:'≤', ge:'≥', geq:'≥', neq:'≠', ne:'≠', infty:'∞', circ:'°', degree:'°', cdotp:'·', ldots:'…', dots:'…', cdots:'⋯', implies:'⇒', Rightarrow:'⇒', iff:'⇔', propto:'∝', sim:'∼', equiv:'≡', in:'∈', ell:'ℓ', hbar:'ħ', prime:'′', oint:'∮', prod:'Π', lim:'lim', sin:'sin', cos:'cos', tan:'tan', ln:'ln', log:'log', perp:'⊥', parallel:'∥', triangle:'△', to:'→', rightarrow:'→', sum:'Σ', int:'∫', partial:'∂', nabla:'∇', sqrt:'√' };
const SUP = { '0':'⁰','1':'¹','2':'²','3':'³','4':'⁴','5':'⁵','6':'⁶','7':'⁷','8':'⁸','9':'⁹','-':'⁻','+':'⁺','n':'ⁿ' };
function texText(s){
  s = String(s == null ? '' : s);
  if (!/[\\$^_]/.test(s)) return s;
  return s.replace(/\$+/g, '').replace(/\\left|\\right/g, '').replace(/\\text\{([^}]*)\}|\\mathrm\{([^}]*)\}/g, (m, a, b) => a || b || '')
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '($1)/($2)').replace(/\\sqrt\{([^}]*)\}/g, (m, a) => '√' + (/[^A-Za-z0-9.]/.test(a) ? '(' + a + ')' : a))
    .replace(/\^\\circ|\^\{\\circ\}/g, '°').replace(/\\[ ,;:!]/g, ' ').replace(/\\(?:text|mathrm|operatorname)\{?/g, '').replace(/\\q?quad/g, '  ').replace(/\\vec\s*\{?([A-Za-z])\}?/g, '$1⃗').replace(/\\(?:mathbf|boldsymbol)\{([^}]*)\}/g, '$1').replace(/\\hat\s*\{?([A-Za-z])\}?/g, '$1̂').replace(/\\overline\{([^}]*)\}/g, '$1')
    .replace(/\\cdotp/g, '·').replace(/\\cdot/g, '·').replace(/\\([A-Za-z]+)/g, (m, w) => GREEK[w] != null ? GREEK[w] : w)
    .replace(/\^\{([^}]*)\}|\^(\S)/g, (m, a, b) => [...(a || b)].map(c => SUP[c] || c).join('')).replace(/_\{([^}]*)\}|_(\S)/g, (m, a, b) => a || b)
    .replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}
function mathHtml(s){
  s = String(s == null ? '' : s);
  if (window.LZMath && LZMath.extract && /\$|\\\(|\\\[/.test(s)){ try { const mx = LZMath.extract(s); if (mx && mx.items.length){ setTimeout(() => LZMath.ensure && LZMath.ensure().then(() => LZMath.renderPending(document)).catch(() => {}), 0); return LZMath.inject(esc(mx.text), mx.items); } } catch {} }
  return esc(texText(s));
}
function compileVars(expr, syms){
  let e = String(expr || '').replace(/\s+/g, '');
  const names = syms.slice().sort((a, b) => b.length - a.length);
  const okWords = ['sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'log', 'ln', 'exp', 'pi', 'abs', 'pow', 'min', 'max'];
  const tokens = e.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
  if (tokens.some(t => !names.includes(t) && !okWords.includes(t.toLowerCase()))) return null;
  if (!/^[A-Za-z0-9_+\-*/^().,]*$/.test(e)) return null;
  e = e.replace(/\^/g, '**').replace(/\b(sqrt|sin|cos|tan|asin|acos|atan|log|exp|abs|pow|min|max)\(/gi, (m, f) => 'Math.' + f.toLowerCase() + '(').replace(/\bln\(/g, 'Math.log(').replace(/\bpi\b/gi, 'Math.PI');
  try { const f = new Function('V', 'with(V){ return (' + e + '); }'); return f; } catch { return null; }
}
function formulaCard(raw){
  const s = parse(raw) || {}; const vars = Array.isArray(s.vars) ? s.vars : [];
  const fn = compileVars(s.expr, vars.map(v => v.sym));
  const box = document.createElement('div'); box.className = 'lzd lzf';
  const tex = (t) => mathHtml('$' + t + '$');
  box.innerHTML = '<div class="lzd-h"><span class="lzd-k">Formula</span><b dir="auto">' + mathHtml(s.title || '') + '</b></div>' +
    '<div class="lzf-eq">' + mathHtml('$$' + (s.tex || '') + '$$') + '</div>' +
    '<div class="lzf-vars">' + vars.map((v, i) => '<label class="lzf-v"><span class="lzf-sym">' + tex(v.tex || v.sym) + '</span><span class="lzf-nm">' + esc(v.name || '') + '</span><span class="lzf-in"><input type="number" step="any" inputmode="decimal" data-i="' + i + '" value="' + esc(v.value != null ? v.value : 1) + '"><em>' + esc(texText(v.unit || '')) + '</em></span></label>').join('') + '</div>' +
    '<div class="lzf-out"><span class="lzf-sym">' + tex(s.solveFor || 'x') + '</span><span>=</span><b class="lzf-res">—</b><em>' + esc(texText(s.unit || '')) + '</em></div>';
  const calc = () => { if (!fn) { box.querySelector('.lzf-res').textContent = '—'; return; } const V = {}; vars.forEach((v, i) => { V[v.sym] = parseFloat(box.querySelector('input[data-i="' + i + '"]').value); }); let r; try { r = fn(V); } catch { r = NaN; } box.querySelector('.lzf-res').textContent = fmt(r); };
  box.addEventListener('input', calc); calc();
  return box;
}

function card(raw){
  const s = parse(raw); const t = String(s.type || s.kind || '').toLowerCase();
  const kind = t === 'geometry' ? 'Geometry' : ['bar', 'line', 'pie', 'donut'].includes(t) ? 'Chart' : 'Graph';
  const box = shell(s.title || (kind === 'Graph' ? (s.functions || []).map(f => typeof f === 'string' ? f : (f.label || f.expr)).join(', ') : kind), kind);
  let svg; try { svg = kind === 'Geometry' ? geometry(s, box) : kind === 'Chart' ? chart(s, box) : plot(s, box); } catch (e) { box.querySelector('.lzd-c').appendChild(fallback('lzdraw', raw)); }
  box.querySelector('.lzd-dl').onclick = () => { if (!svg) return; const clone = svg.cloneNode(true); clone.setAttribute('xmlns', NS); clone.setAttribute('style', 'background:#0d0d0d'); const blob = new Blob([clone.outerHTML], { type: 'image/svg+xml' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (s.title || 'figure').replace(/[^\w\- ]+/g, '').slice(0, 40) + '.svg'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  return box;
}

/* ---- safety net: special blocks never show raw JSON, and no raw LaTeX survives in answers ---- */
function fallback(lang, raw){
  const s = parse(raw); const box = document.createElement('div'); box.className = 'lzd lzd-fb';
  let html = '';
  if (s && typeof s === 'object'){
    const title = s.title || s.name || '';
    html += '<div class="lzd-h"><span class="lzd-k">' + (s.tex || s.vars ? 'Formula' : 'Figure') + '</span><b dir="auto">' + mathHtml(title) + '</b></div>';
    if (s.tex) html += '<div class="lzf-eq">' + mathHtml('$$' + s.tex + '$$') + '</div>';
    const rows = [];
    if (Array.isArray(s.vars)) s.vars.forEach(v => rows.push(mathHtml('$' + (v.tex || v.sym || '') + '$') + ' ' + esc(v.name || '') + (v.value != null ? ' = <b>' + esc(v.value) + '</b> ' + esc(texText(v.unit || '')) : '')));
    if (s.points && typeof s.points === 'object') Object.entries(s.points).forEach(([k, v]) => rows.push('<b>' + esc(texText(k)) + '</b> ' + esc(Array.isArray(v) ? '(' + v.join(', ') + ')' : '')));
    if (Array.isArray(s.functions)) s.functions.forEach(f => rows.push(esc(texText(typeof f === 'string' ? 'y = ' + f : (f.label || 'y = ' + (f.expr || ''))))));
    if (Array.isArray(s.labels) && Array.isArray(s.series)) s.series.forEach(se => rows.push('<b>' + esc(texText(se.name || '')) + '</b>: ' + s.labels.map((l, i) => esc(texText(l)) + ' ' + esc((se.data || [])[i])).join(' · ')));
    if (rows.length) html += '<div class="lzd-r">' + rows.map(r => '<span class="lzd-lg">' + r + '</span>').join('') + '</div>';
  } else {
    const tex = (String(raw || '').match(/"tex"\s*:\s*"((?:[^"\\]|\\.)*)"/) || [])[1];
    const title = (String(raw || '').match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/) || [])[1];
    html = '<div class="lzd-h"><span class="lzd-k">' + (tex ? 'Formula' : 'Figure') + '</span><b dir="auto">' + esc(title || (tex ? '' : 'This figure could not be drawn')) + '</b></div>' + (tex ? '<div class="lzf-eq">' + mathHtml('$$' + tex.replace(/\\\\/g, '\\') + '$$') + '</div>' : '');
  }
  box.innerHTML = html; return box;
}
function safeFormula(raw){ try { const s = parse(raw); if (!s || !s.vars || !s.expr) return fallback('lzformula', raw); return formulaCard(raw); } catch { return fallback('lzformula', raw); } }
function safeCard(raw){ try { return card(raw); } catch { return fallback('lzdraw', raw); } }
const TEXCMD = /\\(?:frac|dfrac|sqrt|vec|hat|bar|overline|cdotp?|times|div|pm|approx|neq|leq?|geq?|infty|sum|prod|int|oint|lim|angle|circ|degree|alpha|beta|gamma|delta|Delta|epsilon|varepsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|varphi|omega|Omega|partial|nabla|text|mathrm|mathbf|quad|Rightarrow|rightarrow|to|left|right)/;
function scrubAnswer(root){
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll('.katex-error').forEach(e => { const s = document.createElement('span'); s.className = 'lzd-fix'; s.textContent = texText(e.textContent || ''); e.replaceWith(s); });
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => { const p = n.parentElement; if (!p || p.closest('pre,code,.katex,.lz-math,textarea,input,script,style,.lzd svg')) return NodeFilter.FILTER_REJECT; return (/\$[^$]+\$?/.test(n.nodeValue) && TEXCMD.test(n.nodeValue)) || TEXCMD.test(n.nodeValue) || /\$\$?[^$\s][^$]*\$\$?/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT; } });
  const list = []; while (walker.nextNode()) list.push(walker.currentNode);
  for (const n of list){
    const v = n.nodeValue; const span = document.createElement('span'); span.className = 'lzd-fix';
    const ready = window.katex && window.katex.renderToString && window.LZMath && LZMath.toHtml;
    let html = ''; let last = 0; const re = /\$\$([^$]+)\$\$|\$([^$\n]+)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g; let m;
    while ((m = re.exec(v))){ html += esc(texText(v.slice(last, m.index))); const tex = m[1] || m[2] || m[3] || m[4]; const disp = !!(m[1] || m[4]); html += ready ? '<span class="lz-math ' + (disp ? 'lz-math-d' : 'lz-math-i') + '" dir="ltr">' + LZMath.toHtml(tex, disp) + '</span>' : esc(texText(tex)); last = re.lastIndex; }
    html += esc(texText(v.slice(last))).replace(/\*\*/g, '');
    span.innerHTML = html; n.replaceWith(span);
  }
}
let scrubT = 0;
function scrubSoon(){ clearTimeout(scrubT); scrubT = setTimeout(() => { document.querySelectorAll('#messages .msg.bot:not(.pending)').forEach(m => { if (!m.querySelector('.streaming,.typing')) scrubAnswer(m); }); }, 700); }
function bootScrub(){ const host = document.getElementById('messages'); if (!host) return setTimeout(bootScrub, 800); new MutationObserver(scrubSoon).observe(host, { childList: true, subtree: true, characterData: true }); scrubSoon(); }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootScrub); else bootScrub();

window.LZDraw = { accepts, card: safeCard, compile, formula: safeFormula, fallback, texText, mathHtml, scrub: scrubAnswer };
})();
