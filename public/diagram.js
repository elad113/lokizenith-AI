/* diagram.js — Lokizen diagram engine (BUI-10, 2026-11-26).
   Self-hosted, no CDN. The model writes a small JSON spec in a ```loki-diagram fence; this file validates it
   and renders an accurate, labeled SVG inline in the chat (and inside quiz questions).
   Types: geometry · graph · vectors · molecule · reaction · fbd (free-body) · circuit · svg (sanitized fallback). */
(function(){
'use strict';
const NS = 'http://www.w3.org/2000/svg';
const COL = { ink:'#eafff5', dim:'rgba(234,255,245,.62)', axis:'rgba(234,255,245,.55)', grid:'rgba(0,255,156,.075)', grid2:'rgba(0,255,156,.16)', acc:'#00ff9c', bg:'#04100a',
  pal:['#00ff9c','#4cc9ff','#ffb547','#ff6b9a','#b28dff','#ffe66d','#7cf5ff'] };
const HEB = /[\u0590-\u05FF]/;
let UID = 0;

class DiagramError extends Error { constructor(errors){ super(errors.join('; ')); this.errors = errors; this.name = 'DiagramError'; } }
const fail = (errs) => { throw new DiagramError(Array.isArray(errs) ? errs : [errs]); };

/* ---------------- svg helpers ---------------- */
function E(tag, attrs, parent){ const e = document.createElementNS(NS, tag); if (attrs) for (const k in attrs){ if (attrs[k] != null) e.setAttribute(k, attrs[k]); } if (parent) parent.appendChild(e); return e; }
const f2 = (n) => Math.round(n * 100) / 100;
function colorOf(c, i){ if (typeof c === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{3,20})$/i.test(c.trim())) return c.trim(); return COL.pal[(i || 0) % COL.pal.length]; }
function svgRoot(W, H, title){
  const s = E('svg', { viewBox:`0 0 ${f2(W)} ${f2(H)}`, width:'100%', role:'img', class:'dg-svg', 'font-family':'Inter, system-ui, -apple-system, Segoe UI, Arial, sans-serif' });
  s.style.maxWidth = Math.round(W * 1.35) + 'px';
  if (title){ const t = E('title', null, s); t.textContent = title; }
  const id = 'dg' + (++UID);
  const defs = E('defs', null, s);
  s._id = id; s._defs = defs; s._markers = {};
  return s;
}
function arrowMarker(svg, color){
  const key = color; if (svg._markers[key]) return svg._markers[key];
  const id = svg._id + 'a' + Object.keys(svg._markers).length;
  const m = E('marker', { id, viewBox:'0 0 10 10', refX:'8.6', refY:'5', markerWidth:'11', markerHeight:'11', orient:'auto-start-reverse', markerUnits:'userSpaceOnUse' }, svg._defs);
  E('path', { d:'M0,0 L10,5 L0,10 L2.6,5 z', fill:color }, m);
  svg._markers[key] = `url(#${id})`; return svg._markers[key];
}
/* rich text: x_1, x^2, _{ab}, ^{-1}; chem:true turns H2O into H₂O */
function richText(parent, x, y, str, o){
  o = o || {};
  const s = String(str == null ? '' : str);
  const rtl = HEB.test(s);
  const anchor = o.anchor || 'middle';
  const t = E('text', { x:f2(x), y:f2(y), 'text-anchor':anchor, 'dominant-baseline':o.baseline || 'middle', fill:o.color || COL.ink, 'font-size':o.size || 14, 'font-weight':o.weight || 600 }, parent);
  if (rtl){ t.setAttribute('direction', 'rtl'); t.style.unicodeBidi = 'plaintext'; if (anchor === 'start') t.setAttribute('text-anchor', 'end'); else if (anchor === 'end') t.setAttribute('text-anchor', 'start'); }
  if (o.halo !== false){ t.setAttribute('stroke', o.haloColor || COL.bg); t.setAttribute('stroke-width', o.haloW || 4); t.setAttribute('paint-order', 'stroke'); t.setAttribute('stroke-linejoin', 'round'); }
  const parts = [];
  let src = s;
  if (o.chem) src = src.replace(/([A-Za-z\)\]])(\d+)/g, '$1_{$2}').replace(/(\d*[+-])$/, '^{$1}');
  const rx = /([_^])(\{([^}]*)\}|([^\s_^{}]))/g; let last = 0, m;
  while ((m = rx.exec(src))){ if (m.index > last) parts.push({ t:src.slice(last, m.index) }); parts.push({ t:m[3] != null ? m[3] : m[4], k:m[1] }); last = rx.lastIndex; }
  if (last < src.length) parts.push({ t:src.slice(last) });
  if (parts.length === 1 && !parts[0].k){ t.textContent = parts[0].t; return t; }
  const fs = +(o.size || 14);
  let shift = 0;
  parts.forEach(p => {
    const ts = E('tspan', null, t);
    const want = p.k === '_' ? fs * 0.32 : p.k === '^' ? -fs * 0.42 : 0;
    if (want !== shift){ ts.setAttribute('dy', f2(want - shift)); shift = want; }
    if (p.k) ts.setAttribute('font-size', f2(fs * 0.72));
    ts.textContent = p.t;
  });
  if (shift){ const ts = E('tspan', { dy:f2(-shift) }, t); ts.textContent = '\u200b'; }
  return t;
}

/* ---------------- safe math expressions (no eval) ---------------- */
const FN = { sin:Math.sin, cos:Math.cos, tan:Math.tan, asin:Math.asin, acos:Math.acos, atan:Math.atan, arcsin:Math.asin, arccos:Math.acos, arctan:Math.atan,
  sinh:Math.sinh, cosh:Math.cosh, tanh:Math.tanh, sqrt:Math.sqrt, cbrt:Math.cbrt, abs:Math.abs, ln:Math.log, log:Math.log10, log10:Math.log10, log2:Math.log2, exp:Math.exp,
  floor:Math.floor, ceil:Math.ceil, round:Math.round, sign:Math.sign, sec:(x)=>1/Math.cos(x), csc:(x)=>1/Math.sin(x), cot:(x)=>1/Math.tan(x), min:Math.min, max:Math.max, pow:Math.pow };
const CONST = { pi:Math.PI, 'π':Math.PI, e:Math.E };
const FN_NAMES = Object.keys(FN).sort((a, b) => b.length - a.length);
function compileExpr(src, vars){
  vars = vars || ['x'];
  let s = String(src || '').trim().replace(/^\s*(y|[a-z]\s*\(\s*[a-z]\s*\))\s*=\s*/i, '')
    .replace(/\*\*/g, '^').replace(/[·×]/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/√/g, 'sqrt').replace(/²/g, '^2').replace(/³/g, '^3');
  if (s.includes('|')){ let open = true; s = s.replace(/\|/g, () => { const r = open ? 'abs(' : ')'; open = !open; return r; }); }
  const toks = []; let i = 0;
  while (i < s.length){
    const c = s[i];
    if (/\s/.test(c)){ i++; continue; }
    if (/[0-9.]/.test(c)){ let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++; toks.push({ k:'n', v:parseFloat(s.slice(i, j)) }); if (!Number.isFinite(toks[toks.length - 1].v)) fail(`Bad number in "${src}"`); i = j; continue; }
    if (/[a-zA-Zπ]/.test(c)){ let j = i; while (j < s.length && /[a-zA-Z0-9π]/.test(s[j])) j++; let w = s.slice(i, j).toLowerCase();
      while (w){ let hit = null; for (const name of [...FN_NAMES, 'pi', 'π', ...vars, 'e']){ if (w.startsWith(name)){ hit = name; break; } }
        if (!hit) fail(`Unknown name "${w}" in expression "${src}"`);
        toks.push({ k:'id', v:hit }); w = w.slice(hit.length); if (/^[0-9]/.test(w)){ const m = w.match(/^[0-9.]+/)[0]; toks.push({ k:'n', v:parseFloat(m) }); w = w.slice(m.length); } }
      i = j; continue; }
    if ('+-*/^(),'.includes(c)){ toks.push({ k:c }); i++; continue; }
    fail(`Bad character "${c}" in expression "${src}"`);
  }
  const t2 = [];
  toks.forEach((t) => { const p = t2[t2.length - 1];
    const pEnds = p && (p.k === 'n' || p.k === ')' || (p.k === 'id' && !FN[p.v]));
    const tStarts = t.k === 'n' || t.k === '(' || t.k === 'id';
    if (pEnds && tStarts) t2.push({ k:'*' });
    t2.push(t); });
  let p = 0;
  const peek = () => t2[p], eat = (k) => { const t = t2[p]; if (!t || t.k !== k) fail(`Expected "${k}" in "${src}"`); p++; return t; };
  function primary(){
    const t = t2[p++]; if (!t) fail(`Expression ended early: "${src}"`);
    if (t.k === 'n') return () => t.v;
    if (t.k === '('){ const e = expr(); eat(')'); return e; }
    if (t.k === 'id'){
      if (FN[t.v]){ const fn = FN[t.v];
        if (peek() && peek().k === '^'){ p++; const ex = unary(); const arg = argOne(); return (v) => Math.pow(fn(arg(v)), ex(v)); }
        const args = argList(); return (v) => fn(...args.map(a => a(v))); }
      if (t.v in CONST){ const c = CONST[t.v]; return () => c; }
      const vi = vars.indexOf(t.v); if (vi >= 0) return (v) => v[vi];
    }
    fail(`Unexpected "${t.v || t.k}" in "${src}"`);
  }
  function argOne(){ if (peek() && peek().k === '('){ p++; const e = expr(); eat(')'); return e; } return power(); }
  function argList(){ if (peek() && peek().k === '('){ p++; const a = [expr()]; while (peek() && peek().k === ','){ p++; a.push(expr()); } eat(')'); return a; } return [power()]; }
  function power(){ const b = primary(); if (peek() && peek().k === '^'){ p++; const e = unary(); return (v) => Math.pow(b(v), e(v)); } return b; }
  function unary(){ if (peek() && peek().k === '-'){ p++; const e = unary(); return (v) => -e(v); } if (peek() && peek().k === '+'){ p++; return unary(); } return power(); }
  function term(){ let a = unary(); while (peek() && (peek().k === '*' || peek().k === '/')){ const op = t2[p++].k; const b = unary(); const l = a; a = op === '*' ? (v) => l(v) * b(v) : (v) => l(v) / b(v); } return a; }
  function expr(){ let a = term(); while (peek() && (peek().k === '+' || peek().k === '-')){ const op = t2[p++].k; const b = term(); const l = a; a = op === '+' ? (v) => l(v) + b(v) : (v) => l(v) - b(v); } return a; }
  if (!t2.length) fail('Empty expression');
  const out = expr(); if (p < t2.length) fail(`Could not read the end of "${src}"`);
  return (...v) => { const r = out(v); return typeof r === 'number' ? r : NaN; };
}
function niceStep(range, target){ const raw = range / (target || 8); const mag = Math.pow(10, Math.floor(Math.log10(raw))); const n = raw / mag; return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag; }
function fmtNum(v){ if (Math.abs(v) < 1e-9) return '0'; const a = Math.abs(v); const s = a >= 10000 || a < 0.01 ? v.toPrecision(3) : String(Math.round(v * 100) / 100); return s.replace('-', '−'); }
function fmtPi(v){ const k = Math.round(v / (Math.PI / 2)); if (Math.abs(v - k * Math.PI / 2) > 1e-6) return fmtNum(v); if (k === 0) return '0'; const sg = k < 0 ? '−' : ''; const a = Math.abs(k); if (a % 2 === 0){ const m = a / 2; return sg + (m === 1 ? '' : m) + 'π'; } return sg + (a === 1 ? '' : a) + 'π/2'; }

/* ================= GRAPH (functions) / VECTORS ================= */
function renderGraph(spec){
  const errs = [];
  const fns = (Array.isArray(spec.functions) ? spec.functions : spec.functions ? [spec.functions] : []).map(f => typeof f === 'string' ? { expr:f } : f).filter(Boolean);
  const compiled = fns.map((f, i) => { try { return compileExpr(f.expr || f.fn || f.f || f.y, ['x']); } catch (e){ errs.push(`function ${i + 1}: ${e.message}`); return null; } });
  const params = (Array.isArray(spec.parametric) ? spec.parametric : []).map((f, i) => { try { return { x:compileExpr(f.x, ['t']), y:compileExpr(f.y, ['t']), f }; } catch (e){ errs.push(`parametric ${i + 1}: ${e.message}`); return null; } });
  if (errs.length) fail(errs);
  const vectors = Array.isArray(spec.vectors) ? spec.vectors : [];
  const pts = Array.isArray(spec.points) ? spec.points : [];
  if (!fns.length && !vectors.length && !pts.length && !params.length) fail('graph needs "functions", "points" or "vectors"');
  const rng = (a) => Array.isArray(a) && a.length === 2 && a.every(v => Number.isFinite(+v)) ? a.map(Number) : [NaN, NaN];
  let [x0, x1] = rng(spec.x || spec.xRange);
  const vEnd = (v) => { const a = v.from || [0, 0]; if (Array.isArray(v.to)) return v.to; if (Number.isFinite(+v.length) && Number.isFinite(+v.angle)) return [a[0] + v.length * Math.cos(v.angle * Math.PI / 180), a[1] + v.length * Math.sin(v.angle * Math.PI / 180)]; return a; };
  if (!(x1 > x0)){
    const xs = [...pts.map(p => +p.x), ...vectors.flatMap(v => [+(v.from || [0, 0])[0], +vEnd(v)[0]])].filter(Number.isFinite);
    if (compiled.length && !params.length){ // interesting x: roots, intersections, turning points in [-10,10]
      const N = 400, X = k => -10 + 20 * k / N; const ints = [];
      const scan = (g) => { let pv = g(X(0)); for (let k = 1; k <= N; k++){ const v = g(X(k)); if (Number.isFinite(v) && Number.isFinite(pv) && Math.sign(v) !== Math.sign(pv) && Math.abs(v - pv) < 50) ints.push(X(k)); pv = v; } };
      const cf = compiled.filter(Boolean); cf.forEach((f, i) => { scan(f); scan(x => f(x + 1e-3) - f(x - 1e-3)); cf.forEach((g, j) => { if (j > i) scan(x => f(x) - g(x)); }); });
      if (ints.length){ const lo = Math.min(...ints), hi = Math.max(...ints); const c = (lo + hi) / 2, half = Math.max(4, (hi - lo) / 2 + 2); x0 = Math.floor(c - half); x1 = Math.ceil(c + half); }
    }
    if (x1 > x0){ /* set from features */ }
    else if (xs.length && !fns.length){ const lo = Math.min(0, ...xs), hi = Math.max(0, ...xs), pad = Math.max(1, (hi - lo) * 0.15); x0 = lo - pad; x1 = hi + pad; }
    else if (xs.length){ const lo = Math.min(-5, ...xs), hi = Math.max(5, ...xs), pad = (hi - lo) * 0.1; x0 = lo - pad; x1 = hi + pad; }
    else { x0 = -6; x1 = 6; }
  }
  let [y0, y1] = rng(spec.y || spec.yRange);
  const span0 = x1 - x0;
  if (!(y1 > y0)){
    const ys = [];
    compiled.forEach(fn => { for (let k = 0; k <= 240; k++){ const v = fn(x0 + span0 * k / 240); if (Number.isFinite(v)) ys.push(v); } });
    params.forEach(pp => { const ta = pp.f.t ? +pp.f.t[0] : 0, tb = pp.f.t ? +pp.f.t[1] : 2 * Math.PI; for (let k = 0; k <= 200; k++){ const v = pp.y(ta + (tb - ta) * k / 200); if (Number.isFinite(v)) ys.push(v); } });
    pts.forEach(p => Number.isFinite(+p.y) && ys.push(+p.y));
    vectors.forEach(v => { ys.push(+(v.from || [0, 0])[1] || 0, +vEnd(v)[1] || 0); });
    ys.sort((a, b) => a - b);
    if (ys.length){ const q = (r) => ys[Math.min(ys.length - 1, Math.max(0, Math.round(r * (ys.length - 1))))]; let lo = q(0.04), hi = q(0.96); lo = Math.min(lo, 0); hi = Math.max(hi, 0); if (hi - lo < 1e-6){ lo -= 1; hi += 1; } const pad = (hi - lo) * 0.12; y0 = lo - pad; y1 = hi + pad; } else { y0 = -6; y1 = 6; }
  }
  if (!(x1 > x0) || !(y1 > y0)) fail('invalid x/y range');
  const W = 460, padL = 38, padR = 18, padT = spec.title ? 36 : 16, padB = 30;
  const equal = spec.equalAxes || spec.aspect === 'equal' || (vectors.length && !fns.length) || params.length;
  const plotW = W - padL - padR;
  let plotH = equal ? plotW * (y1 - y0) / (x1 - x0) : Math.round(plotW * 0.74);
  plotH = Math.max(200, Math.min(520, plotH));
  const H = padT + plotH + padB;
  const X = (x) => padL + (x - x0) / (x1 - x0) * plotW, Y = (y) => padT + (y1 - y) / (y1 - y0) * plotH;
  const svg = svgRoot(W, H, spec.title);
  const clipId = svg._id + 'c'; const cp = E('clipPath', { id:clipId }, svg._defs); E('rect', { x:padL, y:padT, width:plotW, height:plotH }, cp);
  if (spec.title) richText(svg, W / 2, 18, spec.title, { size:15, weight:700, halo:false });
  const piTicks = spec.piTicks || spec.xTicks === 'pi';
  const sx = piTicks ? Math.PI / 2 * Math.max(1, Math.round(niceStep(x1 - x0, 8) / (Math.PI / 2))) : niceStep(x1 - x0, 9), sy = niceStep(y1 - y0, 7);
  const g = E('g', null, svg);
  if (spec.grid !== false){
    for (let v = Math.ceil(x0 / sx) * sx; v <= x1 + 1e-9; v += sx) E('line', { x1:X(v), x2:X(v), y1:padT, y2:padT + plotH, stroke:COL.grid, 'stroke-width':1 }, g);
    for (let v = Math.ceil(y0 / sy) * sy; v <= y1 + 1e-9; v += sy) E('line', { y1:Y(v), y2:Y(v), x1:padL, x2:padL + plotW, stroke:COL.grid, 'stroke-width':1 }, g);
  }
  E('rect', { x:padL, y:padT, width:plotW, height:plotH, fill:'none', stroke:COL.grid2, 'stroke-width':1, rx:4 }, g);
  const ax = Math.min(Math.max(0, y0), y1), ay = Math.min(Math.max(0, x0), x1);
  const am = arrowMarker(svg, COL.axis);
  E('line', { x1:padL, x2:padL + plotW + 8, y1:Y(ax), y2:Y(ax), stroke:COL.axis, 'stroke-width':1.4, 'marker-end':am }, g);
  E('line', { x1:X(ay), x2:X(ay), y1:padT + plotH, y2:padT - 8, stroke:COL.axis, 'stroke-width':1.4, 'marker-end':am }, g);
  richText(g, padL + plotW + 10, Y(ax) + 14, spec.xLabel || 'x', { size:13, anchor:'end', color:COL.dim });
  richText(g, X(ay) + 9, padT + 3, spec.yLabel || 'y', { size:13, anchor:'start', color:COL.dim });
  const tickTxt = (v) => piTicks ? fmtPi(v) : fmtNum(v);
  for (let v = Math.ceil(x0 / sx) * sx; v <= x1 + 1e-9; v += sx){ if (Math.abs(v) < sx / 1000) continue; E('line', { x1:X(v), x2:X(v), y1:Y(ax) - 3, y2:Y(ax) + 3, stroke:COL.axis }, g); richText(g, X(v), Math.min(Y(ax) + 13, padT + plotH + 14), tickTxt(v), { size:11, color:COL.dim, weight:500 }); }
  for (let v = Math.ceil(y0 / sy) * sy; v <= y1 + 1e-9; v += sy){ if (Math.abs(v) < sy / 1000) continue; E('line', { y1:Y(v), y2:Y(v), x1:X(ay) - 3, x2:X(ay) + 3, stroke:COL.axis }, g); richText(g, Math.max(X(ay) - 6, padL - 4), Y(v), fmtNum(v), { size:11, color:COL.dim, anchor:'end', weight:500 }); }
  if (x0 < 0 && x1 > 0 && y0 < 0 && y1 > 0) richText(g, X(0) - 6, Y(0) + 12, '0', { size:11, color:COL.dim, anchor:'end', weight:500 });
  const plot = E('g', { 'clip-path':`url(#${clipId})` }, svg);
  const N = 700, span = (y1 - y0);
  const clampY = (v) => Math.max(y0 - span, Math.min(y1 + span, v));
  const sample = (fn, a, b) => { const out = []; for (let k = 0; k <= N; k++){ const x = a + (b - a) * k / N; out.push([x, fn(x)]); } return out; };
  (Array.isArray(spec.shade) ? spec.shade : []).forEach((sh) => {
    const a = Number.isFinite(+sh.from) ? +sh.from : x0, b = Number.isFinite(+sh.to) ? +sh.to : x1;
    const iF = Number.isInteger(sh.fn) ? sh.fn : Array.isArray(sh.between) ? sh.between[0] : 0;
    const iG = Array.isArray(sh.between) ? sh.between[1] : null;
    const F = compiled[iF]; if (!F) fail('shade refers to a missing function index ' + iF); const G = iG != null ? compiled[iG] : () => 0;
    if (iG != null && !G) fail('shade refers to a missing function index ' + iG);
    const top = sample(F, a, b).filter(q => Number.isFinite(q[1])), bot = sample(G, a, b).filter(q => Number.isFinite(q[1])).reverse();
    if (!top.length || !bot.length) return;
    const d = 'M' + top.map(q => `${f2(X(q[0]))},${f2(Y(clampY(q[1])))}`).join('L') + 'L' + bot.map(q => `${f2(X(q[0]))},${f2(Y(clampY(q[1])))}`).join('L') + 'Z';
    E('path', { d, fill:colorOf(sh.color, iF), 'fill-opacity':0.2, stroke:'none' }, plot);
    if (sh.label){ const mx = (a + b) / 2; richText(svg, X(mx), Y((F(mx) + G(mx)) / 2), sh.label, { size:13, color:colorOf(sh.color, iF) }); }
  });
  const asy = spec.asymptotes || {};
  const dash = { stroke:'#ffb547', 'stroke-width':1.4, 'stroke-dasharray':'6 5' };
  (asy.x || []).forEach(v => { v = +v; if (v > x0 && v < x1) E('line', Object.assign({ x1:X(v), x2:X(v), y1:padT, y2:padT + plotH }, dash), plot); });
  (asy.y || []).forEach(v => { v = +v; if (v > y0 && v < y1) E('line', Object.assign({ y1:Y(v), y2:Y(v), x1:padL, x2:padL + plotW }, dash), plot); });
  (asy.lines || []).forEach(l => { const f = compileExpr(l, ['x']); E('line', Object.assign({ x1:X(x0), x2:X(x1), y1:Y(f(x0)), y2:Y(f(x1)) }, dash), plot); });
  (Array.isArray(spec.vlines) ? spec.vlines : []).forEach(l => { const v = +(l && l.x != null ? l.x : l); if (!(v >= x0 && v <= x1)) return; E('line', { x1:X(v), x2:X(v), y1:padT, y2:padT + plotH, stroke:colorOf(l.color, 5), 'stroke-width':1.2, 'stroke-dasharray':'4 4' }, plot); if (l.label) richText(svg, X(v) + 4, padT + 12, l.label, { size:12, anchor:'start', color:colorOf(l.color, 5) }); });
  const labelSpots = [];
  compiled.forEach((fn, i) => {
    const f = fns[i]; const col = colorOf(f.color, i);
    const a = Array.isArray(f.domain) ? Math.max(x0, +f.domain[0]) : x0, b = Array.isArray(f.domain) ? Math.min(x1, +f.domain[1]) : x1;
    const s = sample(fn, a, b); let d = '', pen = false, prev = null;
    s.forEach(([x, y]) => {
      const ok = Number.isFinite(y) && Math.abs(y - (y0 + y1) / 2) < span * 6;
      if (ok && prev != null && Math.abs(y - prev) > span * 1.2) pen = false;
      if (!ok){ pen = false; prev = null; return; }
      d += (pen ? 'L' : 'M') + f2(X(x)) + ',' + f2(Y(y)); pen = true; prev = y;
    });
    if (d) E('path', { d, fill:'none', stroke:col, 'stroke-width':2.6, 'stroke-linejoin':'round', 'stroke-linecap':'round', 'stroke-dasharray':f.dashed ? '7 6' : null }, plot);
    if (f.label !== false){
      let spot = null; for (let k = Math.round(N * 0.92); k >= N * 0.3; k -= 7){ const [x, y] = s[k] || []; if (Number.isFinite(y) && y < y1 - span * 0.1 && y > y0 + span * 0.1){ const sp = [X(x), Y(y)]; if (!labelSpots.some(q => Math.hypot(q[0] - sp[0], q[1] - sp[1]) < 40)){ spot = sp; break; } } }
      if (spot){ labelSpots.push(spot); richText(svg, Math.min(spot[0] + 4, padL + plotW - 4), spot[1] - 14, f.label || ('y = ' + String(f.expr || '').replace(/\*/g, '')), { size:13, anchor:'end', color:col, weight:700 }); }
    }
  });
  params.forEach((pp, i) => { const f = pp.f; const col = colorOf(f.color, compiled.length + i); const ta = f.t ? +f.t[0] : 0, tb = f.t ? +f.t[1] : 2 * Math.PI; let d = '';
    for (let k = 0; k <= N; k++){ const t = ta + (tb - ta) * k / N; const x = pp.x(t), y = pp.y(t); if (Number.isFinite(x) && Number.isFinite(y)) d += (d ? 'L' : 'M') + f2(X(x)) + ',' + f2(Y(y)); }
    if (d) E('path', { d, fill:'none', stroke:col, 'stroke-width':2.6 }, plot); if (f.label) richText(svg, X(pp.x(ta + (tb - ta) * 0.12)) + 8, Y(pp.y(ta + (tb - ta) * 0.12)) - 12, f.label, { size:13, color:col, anchor:'start' }); });
  const marks = [];
  const findRoots = (h, a, b) => { const out = []; const n = 1200; let px = a, pv = h(a);
    for (let k = 1; k <= n; k++){ const x = a + (b - a) * k / n, v = h(x);
      if (Number.isFinite(v) && Number.isFinite(pv)){
        if (Math.abs(v) < 1e-12) out.push(x);
        else if ((v > 0) !== (pv > 0) && Math.abs(pv) > 1e-12 && Math.abs(v - pv) < span){ let lo = px, hi = x, fl = pv; for (let it = 0; it < 70; it++){ const m = (lo + hi) / 2, fm = h(m); if ((fm > 0) === (fl > 0)){ lo = m; fl = fm; } else hi = m; } out.push((lo + hi) / 2); } }
      px = x; pv = v; }
    return out.filter((x, k, arr) => k === 0 || Math.abs(x - arr[k - 1]) > (b - a) / 300); };
  let pairs = [];
  if (spec.intersections === true) for (let i = 0; i < compiled.length; i++) for (let j = i + 1; j < compiled.length; j++) pairs.push([i, j]);
  else if (Array.isArray(spec.intersections)) pairs = spec.intersections.filter(q => Array.isArray(q) && compiled[q[0]] && compiled[q[1]]);
  pairs.forEach(([i, j]) => findRoots((x) => compiled[i](x) - compiled[j](x), x0, x1).forEach(x => marks.push({ x, y:compiled[i](x), coords:true, color:'#ffe66d' })));
  if (spec.roots) compiled.forEach((fn, i) => { if (spec.roots === true || (Array.isArray(spec.roots) && spec.roots.includes(i))) findRoots(fn, x0, x1).forEach(x => { if (!marks.some(m => Math.abs(m.x - x) < 1e-6 && Math.abs(m.y) < 1e-6)) marks.push({ x, y:0, coords:true, color:'#ffe66d' }); }); });
  pts.forEach(q => marks.push({ x:+q.x, y:+q.y, label:q.label, coords:q.coords, color:q.color, hollow:q.hollow }));
  const placed = [];
  marks.forEach(mk => { if (!Number.isFinite(mk.x) || !Number.isFinite(mk.y) || mk.x < x0 || mk.x > x1 || mk.y < y0 || mk.y > y1) return;
    const col = colorOf(mk.color, 5); const px = X(mk.x), py = Y(mk.y);
    E('circle', { cx:px, cy:py, r:4.6, fill:mk.hollow ? COL.bg : col, stroke:mk.hollow ? col : COL.bg, 'stroke-width':mk.hollow ? 2 : 1.6 }, svg);
    const txt = [mk.label, mk.coords ? `(${fmtNum(mk.x)}, ${fmtNum(mk.y)})` : ''].filter(Boolean).join(' ');
    if (txt){ const right = px < padL + plotW - 90; let ly = py - 13; if (placed.some(q => Math.abs(q[0] - px) < 70 && Math.abs(q[1] - ly) < 16)) ly = py + 16; placed.push([px, ly]); richText(svg, px + (right ? 8 : -8), ly, txt, { size:12, anchor:right ? 'start' : 'end', color:COL.ink }); } });
  vectors.forEach((v, i) => { const a = v.from || [0, 0]; const b = vEnd(v); const col = colorOf(v.color, i);
    if (v.components){ E('line', { x1:X(a[0]), y1:Y(a[1]), x2:X(b[0]), y2:Y(a[1]), stroke:col, 'stroke-dasharray':'4 4', 'stroke-opacity':.7 }, svg); E('line', { x1:X(b[0]), y1:Y(a[1]), x2:X(b[0]), y2:Y(b[1]), stroke:col, 'stroke-dasharray':'4 4', 'stroke-opacity':.7 }, svg); }
    E('line', { x1:X(a[0]), y1:Y(a[1]), x2:X(b[0]), y2:Y(b[1]), stroke:col, 'stroke-width':2.6, 'marker-end':arrowMarker(svg, col) }, svg);
    if (v.label){ const mx = (X(a[0]) + X(b[0])) / 2, my = (Y(a[1]) + Y(b[1])) / 2; const dx = X(b[0]) - X(a[0]), dy = Y(b[1]) - Y(a[1]); const L = Math.hypot(dx, dy) || 1; richText(svg, mx - dy / L * 14, my + dx / L * 14, v.label, { size:14, color:col, weight:700 }); } });
  return svg;
}

/* ================= GEOMETRY ================= */

/* ---- geometry from givens: the model states the facts, the engine computes the coordinates ---- */
const D2R = Math.PI / 180;
function solveTriangle(t){
  const V = (t.vertices || t.points || ['A', 'B', 'C']).map(String); if (V.length !== 3) fail('triangle needs 3 "vertices"');
  const [A, B, C] = V; const sd = t.sides || {}, an = Object.assign({}, t.angles || {});
  const side = (p, q) => { const v = sd[p + q] ?? sd[q + p]; return v == null || v === '' || v === '?' ? null : parseFloat(v); };
  let a = side(B, C), b = side(A, C), c = side(A, B);
  let al = an[A] != null ? parseFloat(an[A]) : null, be = an[B] != null ? parseFloat(an[B]) : null, ga = an[C] != null ? parseFloat(an[C]) : null;
  if (t.right){ const r = String(t.right); if (r === A) al = 90; else if (r === B) be = 90; else if (r === C) ga = 90; }
  if (t.isosceles && !t.equilateral){ /* "isosceles":"C" → CA = CB */ const v = String(t.isosceles); if (v === C){ if (a == null) a = b; if (b == null) b = a; } else if (v === A){ if (b == null) b = c; if (c == null) c = b; } else if (v === B){ if (a == null) a = c; if (c == null) c = a; } }
  if (t.equilateral){ const s0 = a ?? b ?? c ?? 4; a = b = c = s0; }
  const acos = x => Math.acos(Math.max(-1, Math.min(1, x))) / D2R, asin = x => Math.asin(Math.max(-1, Math.min(1, x))) / D2R, sin = d => Math.sin(d * D2R), cos = d => Math.cos(d * D2R);
  for (let it = 0; it < 6; it++){
    const kn = [al, be, ga].filter(x => x != null).length;
    if (kn === 2){ if (al == null) al = 180 - be - ga; else if (be == null) be = 180 - al - ga; else ga = 180 - al - be; }
    if (a != null && b != null && c != null){ if (al == null) al = acos((b * b + c * c - a * a) / (2 * b * c)); if (be == null) be = acos((a * a + c * c - b * b) / (2 * a * c)); if (ga == null) ga = 180 - al - be; }
    if (a == null && b != null && c != null && al != null) a = Math.sqrt(b * b + c * c - 2 * b * c * cos(al));
    if (b == null && a != null && c != null && be != null) b = Math.sqrt(a * a + c * c - 2 * a * c * cos(be));
    if (c == null && a != null && b != null && ga != null) c = Math.sqrt(a * a + b * b - 2 * a * b * cos(ga));
    const k = a != null && al != null ? a / sin(al) : b != null && be != null ? b / sin(be) : c != null && ga != null ? c / sin(ga) : null;
    if (k){ if (a == null && al != null) a = k * sin(al); if (b == null && be != null) b = k * sin(be); if (c == null && ga != null) c = k * sin(ga);
      if (al == null && a != null) al = asin(a / k); if (be == null && b != null) be = asin(b / k); if (ga == null && c != null) ga = asin(c / k); }
  }
  if (c == null || b == null || al == null){ // not enough givens: fall back to a nice generic triangle
    if (c == null) c = 6; if (b == null) b = al === 90 || be === 90 || ga === 90 ? 4.5 : 5; if (al == null) al = 60; }
  if (!(c > 0 && b > 0 && al > 0 && al < 180)) fail('triangle givens are inconsistent (check the sides and angles)');
  const P = {}; P[A] = [0, 0]; P[B] = [c, 0]; P[C] = [b * cos(al), b * sin(al)];
  return { V, P, a, b, c };
}
function fmtLen(v, unit){ const r = Math.round(v * 100) / 100; return (Math.abs(r - Math.round(r)) < 1e-9 ? String(Math.round(r)) : String(r)) + (unit ? ' ' + unit : ''); }
function expandGeometry(spec){
  const S = Object.assign({}, spec); S.points = Object.assign({}, spec.points || {});
  S.segments = (spec.segments || []).slice(); S.polygons = (spec.polygons || []).slice(); S.angles = (spec.angles || []).slice();
  const unit = spec.unit || '';
  const tris = spec.triangle ? [spec.triangle] : Array.isArray(spec.triangles) ? spec.triangles : [];
  const segLabels = {};
  tris.forEach(t => { if (!t || typeof t !== 'object') return; const { V, P } = solveTriangle(t); const [A, B, C] = V;
    V.forEach(n => { if (!S.points[n]) S.points[n] = P[n]; });
    S.polygons.push(V);
    const sd = t.sides || {}; const u = t.unit || unit;
    Object.keys(sd).forEach(k => { const m = k.match(/^([A-Z][a-z0-9']*)([A-Z][a-z0-9']*)$/); if (!m) return; const v = sd[k]; segLabels[m[1] + m[2]] = { from:m[1], to:m[2], label:v === '?' ? '?' : (typeof v === 'number' ? fmtLen(v, u) : String(v)) }; });
    (t.unknown || []).forEach(k => { const m = String(k).match(/^([A-Z][a-z0-9']*)([A-Z][a-z0-9']*)$/); if (m) segLabels[m[1] + m[2]] = { from:m[1], to:m[2], label:'?' }; });
    const an = t.angles || {}; const others = v => V.filter(x => x !== v);
    Object.keys(an).forEach(v => { if (!V.includes(v)) return; const [p, q] = others(v); S.angles.push({ at:v, from:p, to:q, label:an[v] === '?' ? '?' : (typeof an[v] === 'number' ? an[v] + '°' : String(an[v])) }); });
    if (t.right && V.includes(String(t.right))){ const [p, q] = others(String(t.right)); S.angles.push({ at:String(t.right), from:p, to:q, right:true }); }
  });
  Object.values(segLabels).forEach(x => S.segments.push(x));
  const opp = (v, tri) => tri.filter(x => x !== v);
  const triOf = v => { const t = tris.find(t => (t.vertices || ['A', 'B', 'C']).includes(v)); return t ? (t.vertices || ['A', 'B', 'C']) : null; };
  (spec.heights || spec.altitudes || []).forEach(h => { const from = h.from || h.at; const to = h.to || opp(from, triOf(from) || []); if (!from || !to || to.length < 2) return; const nm = h.name || h.foot || 'H';
    if (!S.points[nm]) S.points[nm] = { foot:[from, to[0], to[1]] }; S.segments.push({ from, to:nm, dashed:h.dashed !== false, label:h.label || '' }); S.angles.push({ at:nm, from:to[0], to:from, right:true });
    if (h.extend !== false) S.segments.push({ from:to[0], to:nm, faint:true }); });
  (spec.medians || []).forEach(h => { const from = h.from || h.at; const to = h.to || opp(from, triOf(from) || []); if (!from || !to || to.length < 2) return; const nm = h.name || 'M';
    if (!S.points[nm]) S.points[nm] = { mid:[to[0], to[1]] }; S.segments.push({ from, to:nm, dashed:!!h.dashed, label:h.label || '' }); S.segments.push({ from:to[0], to:nm, ticks:1, faint:true }, { from:nm, to:to[1], ticks:1, faint:true }); });
  (spec.bisectors || []).forEach(h => { const at = h.from || h.at; const to = h.to || opp(at, triOf(at) || []); if (!at || !to || to.length < 2) return; const nm = h.name || 'E';
    if (!S.points[nm]) S.points[nm] = { bisect:[at, to[0], to[1]] }; S.segments.push({ from:at, to:nm, dashed:!!h.dashed, label:h.label || '' }); S.angles.push({ at, from:to[0], to:nm, marks:1 }, { at, from:nm, to:to[1], marks:1 }); });
  return S;
}
function renderGeometry(spec0){
  const spec = expandGeometry(spec0);
  const defs = spec.points || {};
  if (typeof defs !== 'object' || Array.isArray(defs)) fail('"points" must be an object like {"A":[0,0]}');
  const P = {}; const errs = [];
  const lineInter = (a, b, c, d) => { const den = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]); if (Math.abs(den) < 1e-12) return null; const t = ((a[0] - c[0]) * (c[1] - d[1]) - (a[1] - c[1]) * (c[0] - d[0])) / den; return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]; };
  const resolve = (name, depth) => {
    if (P[name]) return P[name]; if (depth > 30) fail(`point "${name}" has a circular definition`);
    const d = defs[name]; if (d == null) fail(`unknown point "${name}"`);
    const R = (n) => typeof n === 'string' ? resolve(n, depth + 1) : Array.isArray(n) ? n.map(Number) : fail(`bad point reference in "${name}"`);
    let p = null;
    if (Array.isArray(d)) p = [+d[0], +d[1]];
    else if (d.mid){ const a = R(d.mid[0]), b = R(d.mid[1]); p = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }
    else if (d.on){ const a = R(d.on[0]), b = R(d.on[1]), t = +d.on[2]; p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    else if (d.polar){ const a = R(d.polar[0]); const r = +d.polar[1], ang = +d.polar[2] * Math.PI / 180; p = [a[0] + r * Math.cos(ang), a[1] + r * Math.sin(ang)]; }
    else if (d.foot){ const c = R(d.foot[0]), a = R(d.foot[1]), b = R(d.foot[2]); const vx = b[0] - a[0], vy = b[1] - a[1]; const t = ((c[0] - a[0]) * vx + (c[1] - a[1]) * vy) / (vx * vx + vy * vy); p = [a[0] + t * vx, a[1] + t * vy]; }
    else if (d.intersect){ const [l1, l2] = d.intersect; p = lineInter(R(l1[0]), R(l1[1]), R(l2[0]), R(l2[1])); if (!p) fail(`lines for "${name}" are parallel`); }
    else if (d.centroid){ const q = d.centroid.map(R); p = [q.reduce((s, x) => s + x[0], 0) / q.length, q.reduce((s, x) => s + x[1], 0) / q.length]; }
    else if (d.circumcenter){ const [a, b, c] = d.circumcenter.map(R); const D = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1])); if (Math.abs(D) < 1e-12) fail(`"${name}": points are collinear`); const s = (q) => q[0] * q[0] + q[1] * q[1]; p = [(s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / D, (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / D]; }
    else if (d.incenter){ const [a, b, c] = d.incenter.map(R); const la = Math.hypot(b[0] - c[0], b[1] - c[1]), lb = Math.hypot(a[0] - c[0], a[1] - c[1]), lc = Math.hypot(a[0] - b[0], a[1] - b[1]); const s = la + lb + lc; p = [(la * a[0] + lb * b[0] + lc * c[0]) / s, (la * a[1] + lb * b[1] + lc * c[1]) / s]; }
    else if (d.reflect){ const c = R(d.reflect[0]), a = R(d.reflect[1]); if (d.reflect.length < 3) p = [2 * a[0] - c[0], 2 * a[1] - c[1]]; else { const b = R(d.reflect[2]); const vx = b[0] - a[0], vy = b[1] - a[1]; const t = ((c[0] - a[0]) * vx + (c[1] - a[1]) * vy) / (vx * vx + vy * vy); const f = [a[0] + t * vx, a[1] + t * vy]; p = [2 * f[0] - c[0], 2 * f[1] - c[1]]; } }
    else if (d.bisect){ const a = R(d.bisect[0]), b = R(d.bisect[1]), c = R(d.bisect[2]); const lb = Math.hypot(b[0] - a[0], b[1] - a[1]), lc = Math.hypot(c[0] - a[0], c[1] - a[1]); p = [(lc * b[0] + lb * c[0]) / (lb + lc), (lc * b[1] + lb * c[1]) / (lb + lc)]; }
    else if (Number.isFinite(+d.x) && Number.isFinite(+d.y)) p = [+d.x, +d.y];
    else fail(`point "${name}" has an unknown definition`);
    if (!p || !p.every(Number.isFinite)) fail(`point "${name}" is not a valid coordinate`);
    return (P[name] = p);
  };
  Object.keys(defs).forEach(n => { try { resolve(n, 0); } catch (e){ errs.push(...(e.errors || [e.message])); } });
  if (errs.length && !Object.keys(P).length) fail([...new Set(errs)]);
  const known = n => Array.isArray(n) || !!P[n];
  spec.segments = (spec.segments || []).filter(s => Array.isArray(s) ? known(s[0]) && known(s[1]) : s && known(s.from) && known(s.to));
  spec.polygons = (spec.polygons || []).filter(p => (Array.isArray(p) ? p : (p && p.points) || []).every(known));
  spec.angles = (spec.angles || []).filter(a => a && known(a.at) && known(a.from) && known(a.to));
  spec.circles = (spec.circles || []).filter(c => c && known(c.center) && (c.through == null || known(c.through)));
  spec.lines = (spec.lines || []).filter(l => l && (l.through || []).every(known));
  spec.rays = (spec.rays || []).filter(r => r && known(r.from) && known(r.through));
  // auto labels: "label":"auto" shows the computed length
  spec.segments.forEach(sg => { if (sg && !Array.isArray(sg) && sg.label === 'auto'){ const a = P[sg.from] || sg.from, b = P[sg.to] || sg.to; sg.label = (spec.unit ? '' : '') + fmtLen(Math.hypot(b[0] - a[0], b[1] - a[1]), spec.unit); } });
  if (!Object.keys(P).length) fail('geometry needs at least one point in "points"');
  const ref = (n, ctx) => { if (Array.isArray(n)) return n.map(Number); if (!P[n]) fail(`${ctx || 'figure'}: unknown point "${n}"`); return P[n]; };
  const segs = (spec.segments || []).map(s => Array.isArray(s) ? { from:s[0], to:s[1] } : s);
  const polys = (spec.polygons || []).map(p => Array.isArray(p) ? { points:p } : p);
  segs.forEach(s => { ref(s.from, 'segment'); ref(s.to, 'segment'); });
  polys.forEach(p => (p.points || []).forEach(n => ref(n, 'polygon')));
  const circ = (spec.circles || []).map(c => { const o = ref(c.center, 'circle'); let r = +c.radius; if (!Number.isFinite(r)){ if (!c.through) fail('circle needs "radius" or "through"'); const t = ref(c.through, 'circle'); r = Math.hypot(t[0] - o[0], t[1] - o[1]); } return { c, o, r }; });
  (spec.angles || []).forEach(a => { ref(a.at, 'angle'); ref(a.from, 'angle'); ref(a.to, 'angle'); });
  const xs = [], ys = [];
  Object.values(P).forEach(p => { xs.push(p[0]); ys.push(p[1]); });
  circ.forEach(({ o, r }) => { xs.push(o[0] - r, o[0] + r); ys.push(o[1] - r, o[1] + r); });
  if (spec.axes){ xs.push(0); ys.push(0); }
  const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys);
  const bw = Math.max(bx1 - bx0, 1e-6), bh = Math.max(by1 - by0, 1e-6);
  const W = 440, pad = 44, padT = spec.title ? 30 : 0;
  let k = (W - 2 * pad) / bw; let H = bh * k + 2 * pad;
  if (H > 440){ k = (440 - 2 * pad) / bh; H = 440; }
  H = Math.max(H, 150);
  const offX = (W - bw * k) / 2, offY = (H - bh * k) / 2;
  const X = (x) => offX + (x - bx0) * k, Y = (y) => padT + H - offY - (y - by0) * k;
  const svg = svgRoot(W, H + padT, spec.title);
  if (spec.title) richText(svg, W / 2, 18, spec.title, { size:15, weight:700, halo:false });
  const names = Object.keys(P);
  const cx = names.reduce((s, n) => s + P[n][0], 0) / names.length, cy = names.reduce((s, n) => s + P[n][1], 0) / names.length;
  if (spec.grid || spec.axes){ const st = niceStep(Math.max(bw, bh), 10);
    for (let v = Math.ceil((bx0 - pad / k) / st) * st; v <= bx1 + pad / k; v += st) E('line', { x1:X(v), x2:X(v), y1:padT, y2:padT + H, stroke:COL.grid }, svg);
    for (let v = Math.ceil((by0 - pad / k) / st) * st; v <= by1 + pad / k; v += st) E('line', { y1:Y(v), y2:Y(v), x1:0, x2:W, stroke:COL.grid }, svg);
    if (spec.axes){ const am = arrowMarker(svg, COL.axis); E('line', { x1:6, x2:W - 6, y1:Y(0), y2:Y(0), stroke:COL.axis, 'stroke-width':1.3, 'marker-end':am }, svg); E('line', { x1:X(0), x2:X(0), y1:padT + H - 6, y2:padT + 6, stroke:COL.axis, 'stroke-width':1.3, 'marker-end':am }, svg); richText(svg, W - 10, Y(0) + 14, 'x', { size:12, color:COL.dim }); richText(svg, X(0) + 10, padT + 10, 'y', { size:12, color:COL.dim }); } }
  polys.forEach((p, i) => { const pts = p.points.map(n => ref(n)); const col = colorOf(p.color, i);
    E('polygon', { points:pts.map(q => `${f2(X(q[0]))},${f2(Y(q[1]))}`).join(' '), fill:p.fill === false ? 'none' : col, 'fill-opacity':p.fill === false ? null : 0.09, stroke:col, 'stroke-width':2.2, 'stroke-linejoin':'round' }, svg); });
  circ.forEach(({ c, o, r }, i) => { const col = colorOf(c.color, i + 1); E('circle', { cx:X(o[0]), cy:Y(o[1]), r:f2(r * k), fill:c.fill ? col : 'none', 'fill-opacity':c.fill ? 0.08 : null, stroke:col, 'stroke-width':2, 'stroke-dasharray':c.dashed ? '6 5' : null }, svg);
    if (c.label) richText(svg, X(o[0] + r * 0.72) + 12, Y(o[1] + r * 0.72) - 8, c.label, { size:13, color:col, anchor:'start' }); });
  const clipId = svg._id + 'g'; const cp = E('clipPath', { id:clipId }, svg._defs); E('rect', { x:0, y:padT, width:W, height:H }, cp);
  const longLine = (a, b, ray) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; const ext = (bw + bh) * 3; const s = ray ? a : [a[0] - dx / L * ext, a[1] - dy / L * ext]; return [s, [a[0] + dx / L * ext, a[1] + dy / L * ext]]; };
  (spec.lines || []).forEach((l) => { const thr = Array.isArray(l) ? l : l.through; if (!Array.isArray(thr)) fail('line needs "through": [P, Q]'); const [a, b] = thr.map(n => ref(n, 'line')); const [s, e] = longLine(a, b, false); E('line', { x1:X(s[0]), y1:Y(s[1]), x2:X(e[0]), y2:Y(e[1]), stroke:colorOf(l.color, 1), 'stroke-width':1.6, 'stroke-dasharray':l.dashed ? '6 5' : null, 'clip-path':`url(#${clipId})` }, svg); if (l.label) richText(svg, X(b[0]) + 10, Y(b[1]) - 10, l.label, { size:13, color:colorOf(l.color, 1) }); });
  (spec.rays || []).forEach((l) => { const a = ref(l.from, 'ray'), b = ref(l.through, 'ray'); const [s, e] = longLine(a, b, true); E('line', { x1:X(s[0]), y1:Y(s[1]), x2:X(e[0]), y2:Y(e[1]), stroke:colorOf(l.color, 1), 'stroke-width':1.6, 'clip-path':`url(#${clipId})` }, svg); });
  segs.forEach((s) => { const a = ref(s.from), b = ref(s.to); const col = s.color ? colorOf(s.color) : (s.dashed ? COL.dim : COL.ink); if (s.faint && !s.ticks && !s.label) return;
    E('line', { x1:X(a[0]), y1:Y(a[1]), x2:X(b[0]), y2:Y(b[1]), stroke:col, 'stroke-width':s.dashed ? 1.6 : 2.2, 'stroke-dasharray':s.dashed ? '6 5' : null, 'stroke-linecap':'round', 'marker-end':s.arrow ? arrowMarker(svg, col) : null }, svg);
    const mx = (X(a[0]) + X(b[0])) / 2, my = (Y(a[1]) + Y(b[1])) / 2; const dx = X(b[0]) - X(a[0]), dy = Y(b[1]) - Y(a[1]); const L = Math.hypot(dx, dy) || 1; let nx = -dy / L, ny = dx / L;
    if ((mx - X(cx)) * nx + (my - Y(cy)) * ny < 0){ nx = -nx; ny = -ny; }
    if (s.ticks){ for (let t = 0; t < +s.ticks; t++){ const o = (t - (s.ticks - 1) / 2) * 5; const px = mx + dx / L * o, py = my + dy / L * o; E('line', { x1:px - nx * 6, y1:py - ny * 6, x2:px + nx * 6, y2:py + ny * 6, stroke:col, 'stroke-width':1.8 }, svg); } }
    if (s.label) richText(svg, mx + nx * 16, my + ny * 16, s.label, { size:14, color:s.labelColor ? colorOf(s.labelColor) : '#ffe66d' }); });
  (spec.angles || []).forEach((a, i) => { const O = ref(a.at), A1 = ref(a.from), B1 = ref(a.to);
    const o = [X(O[0]), Y(O[1])], u = [X(A1[0]) - o[0], Y(A1[1]) - o[1]], v = [X(B1[0]) - o[0], Y(B1[1]) - o[1]];
    const lu = Math.hypot(u[0], u[1]) || 1, lv = Math.hypot(v[0], v[1]) || 1; const ua = [u[0] / lu, u[1] / lu], va = [v[0] / lv, v[1] / lv];
    const col = colorOf(a.color, 2); const r = Math.max(12, Math.min(+a.radius || 26, lu * 0.45, lv * 0.45));
    const isRight = a.right === true || (a.right !== false && /^\s*90\s*°?\s*$/.test(String(a.label || '')));
    if (isRight){ const q = r * 0.62; const s1 = [o[0] + ua[0] * q, o[1] + ua[1] * q], s2 = [o[0] + va[0] * q, o[1] + va[1] * q]; const c = [s1[0] + va[0] * q, s1[1] + va[1] * q];
      E('path', { d:`M${f2(s1[0])},${f2(s1[1])}L${f2(c[0])},${f2(c[1])}L${f2(s2[0])},${f2(s2[1])}`, fill:'none', stroke:col, 'stroke-width':1.8 }, svg); }
    else { const cross = ua[0] * va[1] - ua[1] * va[0]; const p1 = [o[0] + ua[0] * r, o[1] + ua[1] * r], p2 = [o[0] + va[0] * r, o[1] + va[1] * r];
      const large = a.reflex ? 1 : 0; const sweep = (cross > 0) !== !!a.reflex ? 1 : 0;
      E('path', { d:`M${f2(o[0])},${f2(o[1])}L${f2(p1[0])},${f2(p1[1])}A${f2(r)},${f2(r)} 0 ${large} ${sweep} ${f2(p2[0])},${f2(p2[1])}Z`, fill:col, 'fill-opacity':0.16, stroke:'none' }, svg);
      E('path', { d:`M${f2(p1[0])},${f2(p1[1])}A${f2(r)},${f2(r)} 0 ${large} ${sweep} ${f2(p2[0])},${f2(p2[1])}`, fill:'none', stroke:col, 'stroke-width':1.8 }, svg);
      if (+a.marks > 1){ const r2 = r - 4.5; const q1 = [o[0] + ua[0] * r2, o[1] + ua[1] * r2], q2 = [o[0] + va[0] * r2, o[1] + va[1] * r2]; E('path', { d:`M${f2(q1[0])},${f2(q1[1])}A${f2(r2)},${f2(r2)} 0 ${large} ${sweep} ${f2(q2[0])},${f2(q2[1])}`, fill:'none', stroke:col, 'stroke-width':1.4 }, svg); } }
    if (a.label && !(isRight && /^\s*90/.test(String(a.label)) && !a.showLabel)){ let bx = ua[0] + va[0], by = ua[1] + va[1]; const bl = Math.hypot(bx, by); if (bl < 1e-6){ bx = -ua[1]; by = ua[0]; } else { bx /= bl; by /= bl; } if (a.reflex){ bx = -bx; by = -by; }
      const rr = r + 15; richText(svg, o[0] + bx * rr, o[1] + by * rr, a.label, { size:13, color:col }); } });
  const hide = new Set(spec.hidePoints || []);
  names.forEach(n => { if (hide.has(n)) return; const p = P[n]; const px = X(p[0]), py = Y(p[1]);
    E('circle', { cx:px, cy:py, r:3.8, fill:COL.ink, stroke:COL.bg, 'stroke-width':1.5 }, svg);
    let dx = px - X(cx), dy = py - Y(cy); const L = Math.hypot(dx, dy); if (L < 1e-3){ dx = 0.7; dy = -0.7; } else { dx /= L; dy /= L; }
    const lab = (spec.pointLabels && spec.pointLabels[n] != null) ? spec.pointLabels[n] : n; if (lab === '') return;
    richText(svg, px + dx * 16, py + dy * 16, lab, { size:15, weight:700, color:COL.ink }); });
  (spec.labels || []).forEach(l => { const at = typeof l.at === 'string' ? ref(l.at) : (Array.isArray(l.at) ? l.at.map(Number) : [cx, cy]); richText(svg, X(at[0]) + (+l.dx || 0), Y(at[1]) + (+l.dy || 0), l.text, { size:+l.size || 13, color:colorOf(l.color, 5) }); });
  return svg;
}

/* ================= CHEMISTRY: SMILES parser + 2D layout ================= */
const VALENCE = { B:3, C:4, N:3, O:2, P:3, S:2, F:1, Cl:1, Br:1, I:1, Si:4, Se:2 };
const ELEMENT_COL = { O:'#ff7b7b', N:'#7fb2ff', S:'#ffd166', P:'#ffa94d', F:'#8ce99a', Cl:'#8ce99a', Br:'#e599f7', I:'#c0a7ff', B:'#ffc9c9' };
function parseSmiles(sm){
  const s = String(sm || '').trim(); if (!s) fail('empty SMILES');
  if (s.length > 180) fail('SMILES too long (max 180 chars)');
  const atoms = [], bonds = []; const stack = []; let prev = -1, bond = null; const rings = {};
  let i = 0;
  const addAtom = (a) => { atoms.push(a); const idx = atoms.length - 1; if (prev >= 0) bonds.push({ a:prev, b:idx, o:bond || ((atoms[prev].arom && a.arom) ? 1.5 : 1) }); prev = idx; bond = null; return idx; };
  while (i < s.length){
    const c = s[i];
    if (c === '('){ stack.push(prev); i++; continue; }
    if (c === ')'){ if (!stack.length) fail('SMILES: unmatched ")"'); prev = stack.pop(); i++; continue; }
    if (c === '-'){ bond = 1; i++; continue; } if (c === '='){ bond = 2; i++; continue; } if (c === '#'){ bond = 3; i++; continue; } if (c === ':'){ bond = 1.5; i++; continue; }
    if (c === '/' || c === '\\'){ i++; continue; }
    if (c === '.'){ prev = -1; bond = null; i++; continue; }
    if (/[0-9%]/.test(c)){ let num; if (c === '%'){ num = s.slice(i + 1, i + 3); i += 3; } else { num = c; i++; }
      if (prev < 0) fail('SMILES: ring number before an atom');
      if (rings[num]){ const r = rings[num]; if (r.atom === prev) fail('SMILES: ring bond to itself'); bonds.push({ a:r.atom, b:prev, o:bond || r.bond || ((atoms[r.atom].arom && atoms[prev].arom) ? 1.5 : 1), ring:true }); delete rings[num]; }
      else rings[num] = { atom:prev, bond }; bond = null; continue; }
    if (c === '['){ const j = s.indexOf(']', i); if (j < 0) fail('SMILES: missing "]"'); const body = s.slice(i + 1, j);
      const m = body.match(/^(\d*)(se|as|[A-Z][a-z]?|[cnosp])(@*)(H\d*)?([+-]+\d*|\d*[+-]+)?$/); if (!m) fail(`SMILES: cannot read [${body}]`);
      const sym = m[2]; const arom = /^[a-z]/.test(sym); const hc = m[4] ? (m[4].length > 1 ? +m[4].slice(1) : 1) : 0;
      let ch = 0; if (m[5]){ const sg = m[5].includes('-') ? -1 : 1; const nn = m[5].replace(/[+-]/g, ''); ch = sg * (nn ? +nn : m[5].length); }
      addAtom({ el:arom ? sym[0].toUpperCase() + sym.slice(1) : sym, arom, h:hc, charge:ch, bracket:true }); i = j + 1; continue; }
    const two = s.slice(i, i + 2);
    if (two === 'Cl' || two === 'Br' || two === 'Si' || two === 'Se'){ addAtom({ el:two, arom:false }); i += 2; continue; }
    if (/[BCNOPSFI]/.test(c)){ addAtom({ el:c, arom:false }); i++; continue; }
    if (/[bcnops]/.test(c)){ addAtom({ el:c.toUpperCase(), arom:true }); i++; continue; }
    fail(`SMILES: unexpected "${c}" at position ${i + 1} in "${s}"`);
  }
  if (Object.keys(rings).length) fail('SMILES: unclosed ring number ' + Object.keys(rings).join(','));
  if (stack.length) fail('SMILES: unmatched "("');
  if (!atoms.length) fail('SMILES has no atoms');
  if (atoms.length > 80) fail('molecule too large to draw (max 80 heavy atoms)');
  atoms.forEach((a, k) => { if (a.bracket) return; const used = bonds.filter(b => b.a === k || b.b === k).reduce((s2, b) => s2 + b.o, 0); const v = VALENCE[a.el] || 0; a.h = Math.max(0, a.arom ? Math.floor(v - used + 0.01) : Math.round(v - used)); });
  return { atoms, bonds };
}
function findRings(mol){
  const n = mol.atoms.length; const adj = Array.from({ length:n }, () => []);
  mol.bonds.forEach((b, k) => { adj[b.a].push([b.b, k]); adj[b.b].push([b.a, k]); });
  const rings = [];
  mol.bonds.forEach((b, k) => { if (!b.ring) return;
    const prev = new Array(n).fill(-1); prev[b.a] = b.a; const q = [b.a];
    while (q.length){ const u = q.shift(); if (u === b.b) break; adj[u].forEach(([v, bk]) => { if (bk === k || prev[v] >= 0) return; if (mol.bonds[bk].ring && bk > k) return; prev[v] = u; q.push(v); }); }
    if (prev[b.b] < 0){ // fall back allowing later ring bonds
      prev.fill(-1); prev[b.a] = b.a; q.length = 0; q.push(b.a);
      while (q.length){ const u = q.shift(); if (u === b.b) break; adj[u].forEach(([v, bk]) => { if (bk === k || prev[v] >= 0) return; prev[v] = u; q.push(v); }); } }
    if (prev[b.b] < 0) return; const path = []; let u = b.b; while (u !== b.a){ path.push(u); u = prev[u]; } path.push(b.a); rings.push(path.reverse()); });
  return { rings, adj };
}
function layoutMolecule(mol){
  const n = mol.atoms.length; const { rings, adj } = findRings(mol);
  const pos = new Array(n).fill(null);
  const ringOf = Array.from({ length:n }, () => []); rings.forEach((r, ri) => r.forEach(a => ringOf[a].push(ri)));
  const placedRing = new Array(rings.length).fill(false); const ringCenter = [];
  const placeRing = (ri) => {
    const r = rings[ri], m = r.length; const R = 1 / (2 * Math.sin(Math.PI / m));
    const known = r.map((a, k) => [k, pos[a]]).filter(x => x[1]);
    let center, startAng, dir = 1, k0 = 0;
    if (known.length >= 2){
      let ka = -1; for (let k = 0; k < m; k++){ if (pos[r[k]] && pos[r[(k + 1) % m]]){ ka = k; break; } }
      if (ka < 0) ka = known[0][0];
      const A = pos[r[ka]], B = pos[r[(ka + 1) % m]] || pos[r[known[1][0]]];
      const mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2; const dx = B[0] - A[0], dy = B[1] - A[1]; const L = Math.hypot(dx, dy) || 1; const nx = -dy / L, ny = dx / L;
      const apo = R * Math.cos(Math.PI / m);
      const score = (sx) => { const c = [mx + nx * apo * sx, my + ny * apo * sx]; let sc = 0; pos.forEach(p => { if (p && Math.hypot(p[0] - c[0], p[1] - c[1]) < R * 0.9) sc++; }); return sc; };
      const sgn = score(1) <= score(-1) ? 1 : -1; center = [mx + nx * apo * sgn, my + ny * apo * sgn];
      startAng = Math.atan2(A[1] - center[1], A[0] - center[0]); k0 = ka;
      const angB = Math.atan2(B[1] - center[1], B[0] - center[0]); let dA = angB - startAng; while (dA > Math.PI) dA -= 2 * Math.PI; while (dA < -Math.PI) dA += 2 * Math.PI; dir = dA > 0 ? 1 : -1;
    } else if (known.length === 1){
      const [k, A] = known[0]; const a = r[k];
      let vx = 0, vy = 0; adj[a].forEach(([v]) => { if (pos[v] && !r.includes(v)){ vx += A[0] - pos[v][0]; vy += A[1] - pos[v][1]; } });
      ringOf[a].forEach(rj => { if (rj !== ri && ringCenter[rj]){ vx += (A[0] - ringCenter[rj][0]); vy += (A[1] - ringCenter[rj][1]); } });
      if (!vx && !vy){ vx = 1; vy = 0; }
      const L = Math.hypot(vx, vy); center = [A[0] + vx / L * R, A[1] + vy / L * R]; startAng = Math.atan2(A[1] - center[1], A[0] - center[0]); k0 = k;
    } else { center = [0, 0]; startAng = Math.PI / 2 + Math.PI / m; k0 = 0; }
    for (let j = 0; j < m; j++){ const a = r[(k0 + j) % m]; if (!pos[a]) pos[a] = [center[0] + R * Math.cos(startAng + dir * j * 2 * Math.PI / m), center[1] + R * Math.sin(startAng + dir * j * 2 * Math.PI / m)]; }
    placedRing[ri] = true; ringCenter[ri] = center;
  };
  const visited = new Array(n).fill(false);
  const components = []; const zig = {};
  for (let s0 = 0; s0 < n; s0++){ if (visited[s0]) continue;
    const comp = []; const q = [s0]; visited[s0] = true;
    if (ringOf[s0].length) placeRing(ringOf[s0][0]); else pos[s0] = [0, 0];
    while (q.length){ const u = q.shift(); comp.push(u);
      ringOf[u].forEach(ri => { if (!placedRing[ri]) placeRing(ri); });
      const kids = adj[u].map(x => x[0]).filter(v => !pos[v]);
      let bx = 0, by = 0; adj[u].forEach(([v]) => { if (pos[v] && !kids.includes(v)){ bx += pos[u][0] - pos[v][0]; by += pos[u][1] - pos[v][1]; } });
      ringOf[u].forEach(ri => { const c = ringCenter[ri]; if (c){ bx += (pos[u][0] - c[0]) * 2; by += (pos[u][1] - c[1]) * 2; } });
      const base = (bx || by) ? Math.atan2(by, bx) : 0;
      const placedNb = adj[u].filter(([v]) => pos[v] && !kids.includes(v)).length;
      const linear = adj[u].some(([v, bk]) => mol.bonds[bk].o === 3) || (adj[u].length === 2 && adj[u].every(([v, bk]) => mol.bonds[bk].o === 2));
      let angs;
      if (ringOf[u].length) angs = kids.length === 1 ? [0] : kids.length === 2 ? [-0.62, 0.62] : kids.map((_, k) => (k - (kids.length - 1) / 2) * 0.85);
      else if (placedNb === 0) angs = kids.length === 1 ? [0] : kids.map((_, k) => -Math.PI / 6 + k * 2 * Math.PI / kids.length);
      else if (linear) angs = kids.map((_, k) => k * 0.6);
      else if (kids.length === 1){ // zigzag, but pick the side with more room
        const z = (zig[u] || 1) * Math.PI / 3; const room = (a) => { const px = pos[u][0] + Math.cos(base + a), py = pos[u][1] + Math.sin(base + a); let mn = 9; pos.forEach((p, i) => { if (p && i !== u) mn = Math.min(mn, Math.hypot(p[0] - px, p[1] - py)); }); return mn; };
        angs = [room(z) + 0.05 >= room(-z) ? z : -z]; }
      else if (kids.length === 2) angs = [-Math.PI / 3, Math.PI / 3];
      else angs = kids.map((_, k) => -Math.PI / 2 + k * Math.PI / (kids.length - 1));
      kids.forEach((v, k) => { if (pos[v]) return; const a = base + (angs[k] || 0); pos[v] = [pos[u][0] + Math.cos(a), pos[u][1] + Math.sin(a)]; zig[v] = -(zig[u] || 1); });
      adj[u].forEach(([v]) => { if (!visited[v]){ visited[v] = true; q.push(v); } });
    }
    components.push(comp);
  }
  const bonded = new Set(); mol.bonds.forEach(b => { bonded.add(b.a + ',' + b.b); bonded.add(b.b + ',' + b.a); });
  for (let it = 0; it < 100; it++){ let moved = false;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++){ if (bonded.has(a + ',' + b)) continue; const dx = pos[b][0] - pos[a][0], dy = pos[b][1] - pos[a][1]; const d = Math.hypot(dx, dy); if (d < 0.8){ const push = (0.8 - d) / 2 + 0.01; const ux = d ? dx / d : 1, uy = d ? dy / d : 0; if (!ringOf[a].length){ pos[a][0] -= ux * push; pos[a][1] -= uy * push; } if (!ringOf[b].length){ pos[b][0] += ux * push; pos[b][1] += uy * push; } moved = true; } }
    if (!moved) break; }
  // gentle relaxation: non-ring atoms move away from crowded spots while bonds keep length 1 (ring atoms stay fixed)
  if (n <= 80) for (let it = 0; it < 160; it++){
    const f = pos.map(() => [0, 0]);
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++){ if (bonded.has(a + ',' + b)) continue; const dx = pos[b][0] - pos[a][0], dy = pos[b][1] - pos[a][1]; const d = Math.hypot(dx, dy) || 0.01; if (d < 1.55){ const k = (1.55 - d) * 0.12 / d; f[a][0] -= dx * k; f[a][1] -= dy * k; f[b][0] += dx * k; f[b][1] += dy * k; } }
    mol.bonds.forEach(bd => { const a = bd.a, b = bd.b; const dx = pos[b][0] - pos[a][0], dy = pos[b][1] - pos[a][1]; const d = Math.hypot(dx, dy) || 0.01; const k = (d - 1) * 0.5 / d; f[a][0] += dx * k; f[a][1] += dy * k; f[b][0] -= dx * k; f[b][1] -= dy * k; });
    let mx = 0; for (let a = 0; a < n; a++){ if (ringOf[a].length) continue; pos[a][0] += f[a][0]; pos[a][1] += f[a][1]; mx = Math.max(mx, Math.abs(f[a][0]) + Math.abs(f[a][1])); }
    if (mx < 0.002) break; }
  let shift = 0; components.forEach((comp) => { const xs = comp.map(a => pos[a][0]); const mn = Math.min(...xs), mx = Math.max(...xs); comp.forEach(a => { pos[a][0] += shift - mn; }); shift += (mx - mn) + 1.8; });
  // orient: make the molecule wider than tall
  const xs = pos.map(p => p[0]), ys = pos.map(p => p[1]);
  if ((Math.max(...ys) - Math.min(...ys)) > (Math.max(...xs) - Math.min(...xs)) * 1.25 && components.length === 1){ pos.forEach(p => { const x = p[0]; p[0] = p[1]; p[1] = -x; }); ringCenter.forEach(c => { if (c){ const x = c[0]; c[0] = c[1]; c[1] = -x; } }); }
  rings.forEach((r, ri) => { ringCenter[ri] = [r.reduce((a, k) => a + pos[k][0], 0) / r.length, r.reduce((a, k) => a + pos[k][1], 0) / r.length]; });
  return { pos, rings, ringCenter };
}
function drawMolecule(g, mol, o){
  o = o || {};
  const { pos, rings, ringCenter } = layoutMolecule(mol);
  const S = o.bond || 34; const full = o.style === 'full' || o.showCarbons;
  const xs = pos.map(p => p[0]), ys = pos.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const pad = 24; const w = (maxX - minX) * S + pad * 2, h = (maxY - minY) * S + pad * 2;
  const X = (x) => pad + (x - minX) * S, Y = (y) => pad + (maxY - y) * S;
  const deg = mol.atoms.map((_, k) => mol.bonds.filter(b => b.a === k || b.b === k).length);
  const showLabel = mol.atoms.map((a, k) => a.el !== 'C' || full || !!a.charge || deg[k] === 0);
  const ringAromatic = rings.map(r => r.every(a => mol.atoms[a].arom));
  const ringOfBond = (b) => rings.findIndex(r => { const ia = r.indexOf(b.a), ib = r.indexOf(b.b); return ia >= 0 && ib >= 0 && (Math.abs(ia - ib) === 1 || Math.abs(ia - ib) === r.length - 1); });
  const line = (ax, ay, bx2, by2) => E('line', { x1:f2(ax), y1:f2(ay), x2:f2(bx2), y2:f2(by2), stroke:COL.ink, 'stroke-width':2, 'stroke-linecap':'round' }, g);
  mol.bonds.forEach(b => {
    let x1 = X(pos[b.a][0]), y1 = Y(pos[b.a][1]), x2 = X(pos[b.b][0]), y2 = Y(pos[b.b][1]);
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
    if (showLabel[b.a]){ x1 += ux * 10; y1 += uy * 10; } if (showLabel[b.b]){ x2 -= ux * 10; y2 -= uy * 10; }
    const ri = ringOfBond(b);
    if (b.o === 1 || b.o === 1.5){ line(x1, y1, x2, y2); return; }
    let nx = -uy, ny = ux;
    if (b.o === 2){
      const terminal = deg[b.a] === 1 || deg[b.b] === 1;
      if (ri >= 0){ const c = ringCenter[ri]; if ((X(c[0]) - (x1 + x2) / 2) * nx + (Y(c[1]) - (y1 + y2) / 2) * ny < 0){ nx = -nx; ny = -ny; }
        line(x1, y1, x2, y2); line(x1 + nx * 6 + ux * 5, y1 + ny * 6 + uy * 5, x2 + nx * 6 - ux * 5, y2 + ny * 6 - uy * 5); }
      else if (terminal){ line(x1 + nx * 3, y1 + ny * 3, x2 + nx * 3, y2 + ny * 3); line(x1 - nx * 3, y1 - ny * 3, x2 - nx * 3, y2 - ny * 3); }
      else { line(x1, y1, x2, y2); // put the 2nd line on the side with more neighbours
        let sx = 0; [b.a, b.b].forEach(at => mol.bonds.forEach(bb => { const other = bb.a === at ? bb.b : bb.b === at ? bb.a : -1; if (other < 0 || other === b.a || other === b.b) return; sx += (X(pos[other][0]) - x1) * nx + (Y(pos[other][1]) - y1) * ny; }));
        if (sx < 0){ nx = -nx; ny = -ny; } line(x1 + nx * 6 + ux * 4, y1 + ny * 6 + uy * 4, x2 + nx * 6 - ux * 4, y2 + ny * 6 - uy * 4); }
      return; }
    if (b.o === 3){ line(x1, y1, x2, y2); line(x1 + nx * 5, y1 + ny * 5, x2 + nx * 5, y2 + ny * 5); line(x1 - nx * 5, y1 - ny * 5, x2 - nx * 5, y2 - ny * 5); return; }
    line(x1, y1, x2, y2);
  });
  rings.forEach((r, ri) => { if (!ringAromatic[ri]) return; const c = ringCenter[ri]; const m = r.length; const R = 1 / (2 * Math.sin(Math.PI / m)); E('circle', { cx:f2(X(c[0])), cy:f2(Y(c[1])), r:f2(R * S * 0.58), fill:'none', stroke:COL.ink, 'stroke-width':1.6 }, g); });
  mol.atoms.forEach((a, k) => { if (!showLabel[k]) return; const px = X(pos[k][0]), py = Y(pos[k][1]);
    let nbx = 0; mol.bonds.forEach(b => { if (b.a === k) nbx += pos[b.b][0] - pos[k][0]; if (b.b === k) nbx += pos[b.a][0] - pos[k][0]; });
    const Hs = a.h ? ('H' + (a.h > 1 ? '_{' + a.h + '}' : '')) : '';
    const left = nbx > 0.2 && Hs;
    let lab = left ? Hs + a.el : a.el + Hs;
    if (a.charge) lab += '^{' + (Math.abs(a.charge) > 1 ? Math.abs(a.charge) : '') + (a.charge > 0 ? '+' : '−') + '}';
    const anchor = Hs ? (left ? 'end' : 'start') : 'middle'; const ox = Hs ? (left ? 6 : -6) : 0;
    E('circle', { cx:f2(px), cy:f2(py), r:10, fill:COL.bg }, g);
    richText(g, px + ox, py, lab, { size:15, weight:700, color:ELEMENT_COL[a.el] || COL.ink, anchor, haloW:3 }); });
  return { w, h };
}
function moleculeBox(item, o){
  const mol = parseSmiles(item.smiles);
  const g = E('g'); const { w, h } = drawMolecule(g, mol, { style:item.style || o.style, showCarbons:item.showCarbons || o.showCarbons, bond:o.bond });
  return { g, w, h };
}
function formulaBox(text){ const g = E('g'); const s = String(text || ''); richText(g, 0, 0, s, { size:20, weight:700, chem:true, anchor:'start', halo:false }); const w = Math.max(30, s.replace(/\d/g, '').length * 12.5 + (s.match(/\d/g) || []).length * 8); return { g, w, h:48, text:true }; }
function renderMolecule(spec){
  const items = Array.isArray(spec.molecules) ? spec.molecules : [spec];
  if (!items.length || !items.every(it => it && (it.smiles || it.formula))) fail('molecule needs "smiles" (or "formula")');
  const boxes = items.map(it => { const b = it.smiles ? moleculeBox(it, spec) : formulaBox(it.formula); b.label = it.name || it.label || ''; return b; });
  const gap = 26; const total = boxes.reduce((s, b) => s + b.w, 0) + gap * (boxes.length - 1); const W = Math.max(total + 20, 220);
  const H0 = Math.max(...boxes.map(b => b.h)); const titleH = spec.title ? 28 : 0; const capH = boxes.some(b => b.label) ? 26 : 4;
  const svg = svgRoot(W, titleH + H0 + capH, spec.title || items.map(i => i.name).filter(Boolean).join(', '));
  if (spec.title) richText(svg, W / 2, 17, spec.title, { size:15, weight:700, halo:false });
  let x = (W - total) / 2;
  boxes.forEach(b => { b.g.setAttribute('transform', `translate(${f2(x)},${f2(titleH + (H0 - b.h) / 2 + (b.text ? b.h / 2 : 0))})`); svg.appendChild(b.g);
    if (b.label) richText(svg, x + b.w / 2, titleH + H0 + 12, b.label, { size:13, color:COL.dim, weight:600 }); x += b.w + gap; });
  return svg;
}
function renderReaction(spec){
  const side = (arr, nm) => { if (!Array.isArray(arr) || !arr.length) fail(`reaction needs "${nm}"`); return arr.map(it => typeof it === 'string' ? ({ formula:it }) : it); };
  const R = side(spec.reactants, 'reactants'), Pr = side(spec.products, 'products');
  const mk = (it) => { if (!it || (!it.smiles && !it.formula)) fail('each reactant/product needs "smiles" or "formula"'); const b = it.smiles ? moleculeBox(it, { bond:28, style:it.style || spec.style }) : formulaBox(it.formula); b.label = it.name || it.label || ''; b._coef = it.coef || it.coefficient; return b; };
  const rb = R.map(mk), pb = Pr.map(mk);
  const titleH = spec.title ? 28 : 0; const H0 = Math.max(60, ...rb.concat(pb).map(b => b.h)); const capH = rb.concat(pb).some(b => b.label) ? 26 : 6;
  const parts = []; const pushSide = (bs) => bs.forEach((b, k) => { if (k) parts.push({ plus:true, w:22 }); if (b._coef && b._coef !== 1) parts.push({ coef:b._coef, w:18 }); parts.push(b); });
  pushSide(rb); const nR = parts.length; const cond = String(spec.conditions || spec.condition || ''); const arrowW = Math.max(70, cond.length * 7.5 + 24); parts.push({ arrow:true, w:arrowW }); pushSide(pb);
  const rowW = (ps) => ps.reduce((s, p) => s + p.w, 0) + 10 * (ps.length - 1) + 24;
  const wrap = rowW(parts) > 480 && !spec.oneLine; const rows = wrap ? [parts.slice(0, nR), parts.slice(nR)] : [parts];
  const W = Math.max(260, ...rows.map(rowW)); const rowH = H0 + capH;
  const svg = svgRoot(W, titleH + rows.length * rowH + (rows.length - 1) * 10, spec.title || 'Reaction');
  if (spec.title) richText(svg, W / 2, 17, spec.title, { size:15, weight:700, halo:false });
  rows.forEach((ps, ri) => { let x = (W - rowW(ps)) / 2 + 12; const top = titleH + ri * (rowH + 10); const midY = top + H0 / 2;
  ps.forEach(p => {
    if (p.plus) richText(svg, x + p.w / 2, midY, '+', { size:22, weight:700, halo:false });
    else if (p.coef) richText(svg, x + p.w / 2, midY, String(p.coef), { size:20, weight:700, halo:false });
    else if (p.arrow){ const col = COL.acc; const am = arrowMarker(svg, col);
      if (spec.reversible){ E('line', { x1:x + 4, x2:x + p.w - 4, y1:midY - 4, y2:midY - 4, stroke:col, 'stroke-width':2, 'marker-end':am }, svg); E('line', { x1:x + p.w - 4, x2:x + 4, y1:midY + 4, y2:midY + 4, stroke:col, 'stroke-width':2, 'marker-end':am }, svg); }
      else E('line', { x1:x + 4, x2:x + p.w - 4, y1:midY, y2:midY, stroke:col, 'stroke-width':2.2, 'marker-end':am }, svg);
      if (cond) richText(svg, x + p.w / 2, midY - 15, cond, { size:12, color:COL.dim, chem:true, halo:false });
      if (spec.below) richText(svg, x + p.w / 2, midY + 17, spec.below, { size:12, color:COL.dim, chem:true, halo:false }); }
    else { p.g.setAttribute('transform', `translate(${f2(x)},${f2(top + (H0 - p.h) / 2 + (p.text ? p.h / 2 : 0))})`); svg.appendChild(p.g); if (p.label) richText(svg, x + p.w / 2, top + H0 + 12, p.label, { size:13, color:COL.dim, weight:600 }); }
    x += p.w + 10; }); });
  return svg;
}

/* ================= PHYSICS: free-body diagram ================= */
function renderFBD(spec){
  const forces = Array.isArray(spec.forces) ? spec.forces : fail('fbd needs "forces": [{label, angle, magnitude}]');
  if (!forces.length) fail('fbd needs at least one force');
  const dirAng = (f) => { if (Number.isFinite(+f.angle)) return +f.angle; const d = { right:0, up:90, left:180, down:270 }[String(f.direction || '').toLowerCase()]; if (d == null) fail(`force "${f.label || ''}" needs "angle" (degrees, 0 = right, 90 = up)`); return d; };
  forces.forEach(dirAng);
  const titleH = spec.title ? 28 : 0; const W = 440, H = 360 + titleH; const svg = svgRoot(W, H, spec.title || 'Free-body diagram');
  if (spec.title) richText(svg, W / 2, 17, spec.title, { size:15, weight:700, halo:false });
  const cx = W / 2, cy = titleH + 175;
  const incObj = spec.incline && typeof spec.incline === 'object' ? spec.incline : spec.incline != null ? { angle:+spec.incline } : null;
  const th = incObj ? (+incObj.angle || 0) * Math.PI / 180 : 0; const sgn = incObj && String(incObj.dir || incObj.rises || '').toLowerCase() === 'right' ? -1 : 1;
  const u = [Math.cos(th), sgn * Math.sin(th)], nrm = [u[1], -u[0]];
  const shape = (spec.body && spec.body.shape) || 'box'; const half = shape === 'circle' ? 28 : 28;
  const contact = [cx - nrm[0] * half, cy - nrm[1] * half];
  if (incObj || spec.surface || spec.ground){
    const L = 175; const V = [contact[0] + u[0] * L, contact[1] + u[1] * L], T = [contact[0] - u[0] * L, contact[1] - u[1] * L];
    if (th){ const low = V[1] > T[1] ? V : T, high = V[1] > T[1] ? T : V; const Bc = [high[0], low[1]];
      E('polygon', { points:[low, high, Bc].map(p => p.map(f2).join(',')).join(' '), fill:'rgba(0,255,156,.05)', stroke:COL.dim, 'stroke-width':2, 'stroke-linejoin':'round' }, svg);
      const toB = [Bc[0] - low[0], Bc[1] - low[1]], toH = [high[0] - low[0], high[1] - low[1]]; const lb = Math.hypot(...toB), lh = Math.hypot(...toH); const a1 = [toB[0] / lb, toB[1] / lb], a2 = [toH[0] / lh, toH[1] / lh]; const r = 40;
      const cr = a1[0] * a2[1] - a1[1] * a2[0];
      E('path', { d:`M${f2(low[0] + a1[0] * r)},${f2(low[1] + a1[1] * r)}A${r},${r} 0 0 ${cr > 0 ? 1 : 0} ${f2(low[0] + a2[0] * r)},${f2(low[1] + a2[1] * r)}`, fill:'none', stroke:'#ffb547', 'stroke-width':1.8 }, svg);
      const bis = [a1[0] + a2[0], a1[1] + a2[1]]; const bl = Math.hypot(...bis); richText(svg, low[0] + bis[0] / bl * (r + 16), low[1] + bis[1] / bl * (r + 16), incObj.label || ((+incObj.angle) + '°'), { size:14, color:'#ffb547' }); }
    else { E('line', { x1:T[0], y1:T[1], x2:V[0], y2:V[1], stroke:COL.dim, 'stroke-width':2 }, svg); for (let k = -8; k <= 8; k++){ const px = contact[0] + k * 20; E('line', { x1:px, y1:contact[1], x2:px - 9, y2:contact[1] + 10, stroke:COL.grid2, 'stroke-width':1.4 }, svg); } }
  }
  const rot = Math.atan2(u[1], u[0]) * 180 / Math.PI;
  const bodyG = E('g', { transform:`rotate(${f2(rot)} ${cx} ${cy})` }, svg);
  if (shape === 'circle') E('circle', { cx, cy, r:half, fill:'rgba(0,255,156,.12)', stroke:COL.acc, 'stroke-width':2 }, bodyG);
  else if (shape !== 'dot' && shape !== 'point') E('rect', { x:cx - 36, y:cy - half, width:72, height:half * 2, rx:6, fill:'rgba(0,255,156,.12)', stroke:COL.acc, 'stroke-width':2 }, bodyG);
  if (spec.axes){ const ax = spec.axes === 'incline' ? u : [1, 0], ay = spec.axes === 'incline' ? nrm : [0, -1]; const am = arrowMarker(svg, COL.dim);
    E('line', { x1:cx - ax[0] * 150, y1:cy - ax[1] * 150, x2:cx + ax[0] * 150, y2:cy + ax[1] * 150, stroke:COL.dim, 'stroke-dasharray':'5 5', 'marker-end':am }, svg);
    E('line', { x1:cx - ay[0] * 130, y1:cy - ay[1] * 130, x2:cx + ay[0] * 150, y2:cy + ay[1] * 150, stroke:COL.dim, 'stroke-dasharray':'5 5', 'marker-end':am }, svg);
    richText(svg, cx + ax[0] * 162, cy + ax[1] * 162, 'x', { size:13, color:COL.dim }); richText(svg, cx + ay[0] * 162, cy + ay[1] * 162, 'y', { size:13, color:COL.dim }); }
  const maxM = Math.max(...forces.map(f => Math.abs(+f.magnitude) || 1));
  const used = [];
  forces.forEach((f, i) => { const ang = dirAng(f) * Math.PI / 180; const len = 55 + 85 * ((Math.abs(+f.magnitude) || 1) / maxM); const col = colorOf(f.color, i);
    const ux = Math.cos(ang), uy = -Math.sin(ang); const ex = cx + ux * len, ey = cy + uy * len;
    if (f.components){ E('line', { x1:cx, y1:cy, x2:ex, y2:cy, stroke:col, 'stroke-dasharray':'4 4', 'stroke-opacity':.6 }, svg); E('line', { x1:ex, y1:cy, x2:ex, y2:ey, stroke:col, 'stroke-dasharray':'4 4', 'stroke-opacity':.6 }, svg); }
    E('line', { x1:cx, y1:cy, x2:f2(ex), y2:f2(ey), stroke:col, 'stroke-width':3, 'marker-end':arrowMarker(svg, col), 'stroke-linecap':'round' }, svg);
    let lx = ex + ux * 20, ly = ey + uy * 18; for (const q of used){ if (Math.hypot(q[0] - lx, q[1] - ly) < 24){ lx += -uy * 20; ly += ux * 20; } } used.push([lx, ly]);
    richText(svg, lx, ly, f.label || ('F_' + (i + 1)), { size:15, weight:700, color:col }); });
  E('circle', { cx, cy, r:3.5, fill:COL.ink }, svg);
  if (spec.body && spec.body.label) richText(svg, cx + 20 * nrm[0] - 18 * u[0], cy + 20 * nrm[1] - 18 * u[1] + 0, spec.body.label, { size:14, weight:700, halo:true, color:COL.acc });
  (spec.angles || []).forEach(a => { const f1 = forces[a.between ? a.between[0] : 0], g2 = forces[a.between ? a.between[1] : 1]; if (!f1 || !g2) fail('fbd angle "between" must reference two force indexes'); const A1 = dirAng(f1), A2 = dirAng(g2); const r = 38; let d = A2 - A1; while (d > 180) d -= 360; while (d < -180) d += 360;
    const p1 = [cx + r * Math.cos(A1 * Math.PI / 180), cy - r * Math.sin(A1 * Math.PI / 180)], p2 = [cx + r * Math.cos(A2 * Math.PI / 180), cy - r * Math.sin(A2 * Math.PI / 180)];
    E('path', { d:`M${f2(p1[0])},${f2(p1[1])}A${r},${r} 0 0 ${d > 0 ? 0 : 1} ${f2(p2[0])},${f2(p2[1])}`, fill:'none', stroke:'#ffe66d', 'stroke-width':1.6 }, svg);
    const mid = (A1 + d / 2) * Math.PI / 180; richText(svg, cx + (r + 14) * Math.cos(mid), cy - (r + 14) * Math.sin(mid), a.label || (Math.abs(d) + '°'), { size:13, color:'#ffe66d' }); });
  return svg;
}

/* ================= PHYSICS: circuits ================= */
const CIRCUIT_KINDS = ['battery','cell','resistor','bulb','lamp','switch','capacitor','ammeter','voltmeter','diode','led','inductor','wire','meter','galvanometer'];
function drawComponent(g, kind, A, B, label){
  const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L; const nx = -uy, ny = ux;
  const P = (t, n) => [A[0] + ux * t + nx * n, A[1] + uy * t + ny * n];
  const ln = (p, q, w, col) => E('line', { x1:f2(p[0]), y1:f2(p[1]), x2:f2(q[0]), y2:f2(q[1]), stroke:col || COL.ink, 'stroke-width':w || 2.2, 'stroke-linecap':'round' }, g);
  const k = String(kind || 'wire').toLowerCase(); const m = L / 2; const half = Math.min(20, L / 2 - 4); const col = COL.acc;
  if (k === 'wire'){ ln(A, B); return null; }
  const pts = (arr) => arr.map(p => p.map(f2).join(',')).join(' ');
  if (k === 'battery' || k === 'cell' || k === 'capacitor'){
    const plates = k === 'battery' ? [[-9, 15, 2.4], [-3, 8, 4.2], [3, 15, 2.4], [9, 8, 4.2]] : k === 'cell' ? [[-3, 15, 2.4], [3, 8, 4.2]] : [[-4, 13, 2.6], [4, 13, 2.6]];
    const first = plates[0][0], last = plates[plates.length - 1][0];
    ln(A, P(m + first, 0)); ln(P(m + last, 0), B);
    plates.forEach(([o, hgt, w]) => ln(P(m + o, -hgt), P(m + o, hgt), w, col));
    if (k !== 'capacitor'){ const pp = P(m + first, -22); richText(g, pp[0], pp[1], '+', { size:13, color:COL.dim, halo:false }); }
  } else {
    ln(A, P(m - half, 0)); ln(P(m + half, 0), B);
    if (k === 'resistor'){ const zz = []; for (let i = 0; i <= 6; i++) zz.push(P(m - half + i * (2 * half / 6), i === 0 || i === 6 ? 0 : (i % 2 ? 7 : -7))); E('polyline', { points:pts(zz), fill:'none', stroke:col, 'stroke-width':2.2, 'stroke-linejoin':'round' }, g); }
    else if (k === 'bulb' || k === 'lamp'){ const c = P(m, 0); E('circle', { cx:f2(c[0]), cy:f2(c[1]), r:half - 2, fill:'rgba(255,230,109,.12)', stroke:'#ffe66d', 'stroke-width':2.2 }, g); const d = (half - 2) * 0.7; ln(P(m - d, -d), P(m + d, d), 1.8, '#ffe66d'); ln(P(m - d, d), P(m + d, -d), 1.8, '#ffe66d'); }
    else if (k === 'ammeter' || k === 'voltmeter' || k === 'meter' || k === 'galvanometer'){ const c = P(m, 0); E('circle', { cx:f2(c[0]), cy:f2(c[1]), r:half - 2, fill:COL.bg, stroke:col, 'stroke-width':2.2 }, g); richText(g, c[0], c[1] + 1, k === 'ammeter' ? 'A' : k === 'voltmeter' ? 'V' : 'G', { size:15, weight:800, color:col, halo:false }); }
    else if (k === 'switch'){ ln(P(m - half, 0), P(m - half, 0)); const a = P(m - half + 2, 0), b = P(m + half - 2, 0); E('circle', { cx:f2(a[0]), cy:f2(a[1]), r:3, fill:COL.ink }, g); E('circle', { cx:f2(b[0]), cy:f2(b[1]), r:3, fill:COL.ink }, g); ln(a, P(m + half - 4, -13), 2.2, col); }
    else if (k === 'diode' || k === 'led'){ E('polygon', { points:pts([P(m - 9, -10), P(m - 9, 10), P(m + 9, 0)]), fill:'rgba(0,255,156,.15)', stroke:col, 'stroke-width':2 }, g); ln(P(m + 9, -10), P(m + 9, 10), 2.4, col); ln(P(m - half, 0), P(m - 9, 0)); ln(P(m + 9, 0), P(m + half, 0)); if (k === 'led'){ ln(P(m + 2, -13), P(m + 9, -21), 1.6, '#ffe66d'); ln(P(m + 8, -10), P(m + 15, -18), 1.6, '#ffe66d'); } }
    else if (k === 'inductor'){ let d = ''; const st = (2 * half) / 4; for (let i = 0; i < 4; i++){ const s = P(m - half + i * st, 0), e = P(m - half + (i + 1) * st, 0), c = P(m - half + i * st + st / 2, -12); d += (i ? '' : `M${f2(s[0])},${f2(s[1])}`) + `Q${f2(c[0])},${f2(c[1])} ${f2(e[0])},${f2(e[1])}`; } E('path', { d, fill:'none', stroke:col, 'stroke-width':2.2 }, g); }
  }
  return label ? { at:P(m, 0), n:[nx, ny], label } : null;
}
function renderCircuit(spec){
  const loop = Array.isArray(spec.loop) ? spec.loop : Array.isArray(spec.components) ? spec.components : fail('circuit needs "loop": [components in order]');
  if (!loop.length) fail('circuit loop is empty');
  const checkC = (c, where) => { if (c && Array.isArray(c.parallel)){ if (c.parallel.length < 2) fail(`${where}: "parallel" needs 2+ branches`); c.parallel.forEach(br => (Array.isArray(br) ? br : [br]).forEach(x => checkC(x, where + ' (parallel)'))); return; } const k = String((c && (c.type || c.kind)) || '').toLowerCase(); if (!CIRCUIT_KINDS.includes(k)) fail(`${where}: unknown component "${k}" (use ${CIRCUIT_KINDS.join(', ')})`); };
  loop.forEach((c, i) => checkC(c, 'component ' + (i + 1)));
  const n = loop.length; const nLeft = 1, nRight = n >= 4 ? 1 : 0; const rest = n - nLeft - nRight; const nTop = Math.ceil(rest / 2), nBot = rest - nTop;
  const maxBranches = Math.max(1, ...loop.map(c => c.parallel ? c.parallel.length : 1));
  const slot = 130; const cols = Math.max(nTop, nBot, 1); const Wb = cols * slot; const Hb = Math.max(160, 70 + (maxBranches - 1) * 58 + 40);
  const titleH = spec.title ? 28 : 0; const W = Wb + 170, H = Hb + 100 + titleH;
  const svg = svgRoot(W, H, spec.title || 'Circuit'); if (spec.title) richText(svg, W / 2, 17, spec.title, { size:15, weight:700, halo:false });
  const x0 = 85, y0 = 50 + titleH, x1 = x0 + Wb, y1 = y0 + Hb; const g = E('g', null, svg);
  const slots = [];
  slots.push([[x0, y1], [x0, y0]]);
  for (let i = 0; i < nTop; i++) slots.push([[x0 + Wb * i / nTop, y0], [x0 + Wb * (i + 1) / nTop, y0]]);
  if (nRight) slots.push([[x1, y0], [x1, y1]]);
  for (let i = 0; i < nBot; i++) slots.push([[x1 - Wb * i / nBot, y1], [x1 - Wb * (i + 1) / nBot, y1]]);
  const wire = (a, b) => E('line', { x1:f2(a[0]), y1:f2(a[1]), x2:f2(b[0]), y2:f2(b[1]), stroke:COL.ink, 'stroke-width':2.2, 'stroke-linecap':'round' }, g);
  if (!nTop) wire([x0, y0], [x1, y0]); if (!nRight) wire([x1, y0], [x1, y1]); if (!nBot) wire([x1, y1], [x0, y1]);
  const dot = (p) => E('circle', { cx:f2(p[0]), cy:f2(p[1]), r:3.6, fill:COL.ink }, g);
  const labels = []; const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  loop.forEach((c, i) => { const [A, B] = slots[i];
    if (c.parallel){ const br = c.parallel.map(b => Array.isArray(b) ? b : [b]); const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L; let nx = -uy, ny = ux; if ((cx - (A[0] + B[0]) / 2) * nx + (cy - (A[1] + B[1]) / 2) * ny < 0){ nx = -nx; ny = -ny; }
      const inset = 18; const a = [A[0] + ux * inset, A[1] + uy * inset], b = [B[0] - ux * inset, B[1] - uy * inset]; wire(A, a); wire(b, B);
      const gapN = 58; const lastO = (br.length - 1) * gapN; wire(a, [a[0] + nx * lastO, a[1] + ny * lastO]); wire(b, [b[0] + nx * lastO, b[1] + ny * lastO]);
      br.forEach((comps, k) => { const o = k * gapN; const s = [a[0] + nx * o, a[1] + ny * o], e = [b[0] + nx * o, b[1] + ny * o]; const q = comps.length;
        comps.forEach((cc, j) => { const p1 = [s[0] + (e[0] - s[0]) * j / q, s[1] + (e[1] - s[1]) * j / q], p2 = [s[0] + (e[0] - s[0]) * (j + 1) / q, s[1] + (e[1] - s[1]) * (j + 1) / q]; const lb = drawComponent(g, cc.type || cc.kind, p1, p2, cc.label); if (lb){ lb.inner = k > 0; labels.push(lb); } }); });
      dot(a); dot(b); return; }
    const lb = drawComponent(g, c.type || c.kind, A, B, c.label); if (lb) labels.push(lb); });
  labels.forEach(l => { let [nx, ny] = l.n; const pointsIn = (cx - l.at[0]) * nx + (cy - l.at[1]) * ny > 0; if (pointsIn !== !!l.inner){ nx = -nx; ny = -ny; }
    const horizText = Math.abs(nx) > 0.5; richText(svg, l.at[0] + nx * 27, l.at[1] + ny * 27, l.label, { size:13, color:'#ffe66d', anchor:horizText ? (nx > 0 ? 'start' : 'end') : 'middle' }); });
  if (spec.current){ const am = arrowMarker(svg, '#4cc9ff'); const yy = y0 - 22; E('line', { x1:cx - 26, x2:cx + 26, y1:yy, y2:yy, stroke:'#4cc9ff', 'stroke-width':2, 'marker-end':am }, svg); richText(svg, cx + 36, yy, spec.current === true ? 'I' : spec.current, { size:13, color:'#4cc9ff', anchor:'start' }); }
  return svg;
}

/* ================= SVG fallback ================= */
function renderRawSvg(spec){
  const raw = String(spec.svg || spec.code || '');
  if (!/<svg[\s>]/i.test(raw)) fail('svg type needs an "svg" string with an <svg> element');
  let s;
  if (window.DOMPurify){
    const host = document.createElement('div'); host.innerHTML = DOMPurify.sanitize(raw, { USE_PROFILES:{ svg:true, svgFilters:true } }); s = host.querySelector('svg');
  } else {
    // self-hosted whitelist sanitizer (no CDN needed): parse as XML, keep only drawing elements and safe attributes
    const doc = new DOMParser().parseFromString(raw.slice(raw.search(/<svg[\s>]/i)), 'image/svg+xml');
    if (doc.querySelector('parsererror')) fail('the svg markup is not well-formed XML');
    const OK = /^(svg|g|defs|title|desc|path|line|polyline|polygon|rect|circle|ellipse|text|tspan|marker|lineargradient|radialgradient|stop|use|symbol|clippath|mask|pattern)$/i;
    const walk = el => { [...el.children].forEach(c => { if (!OK.test(c.localName)) c.remove(); else walk(c); });
      [...el.attributes].forEach(a => { const n = a.name.toLowerCase(), v = a.value; if (n.startsWith('on') || n === 'style' && /url\(|expression|javascript/i.test(v) || /href$/.test(n) && !/^#/.test(v.trim())) el.removeAttribute(a.name); }); };
    s = document.importNode(doc.documentElement, true); if (s.localName !== 'svg') fail('svg was empty after cleaning'); walk(s);
  }
  if (!s) fail('svg was empty after cleaning');
  s.classList.add('dg-svg'); s.setAttribute('width', '100%'); s.removeAttribute('height'); if (!s.getAttribute('viewBox')) s.setAttribute('viewBox', '0 0 400 260'); return s;
}

const RENDERERS = { graph:renderGraph, function:renderGraph, functions:renderGraph, plot:renderGraph, vectors:renderGraph, vector:renderGraph, geometry:renderGeometry, molecule:renderMolecule, molecules:renderMolecule, reaction:renderReaction, fbd:renderFBD, 'free-body':renderFBD, freebody:renderFBD, forces:renderFBD, circuit:renderCircuit, svg:renderRawSvg };
function parseSpec(raw){
  if (raw && typeof raw === 'object') return raw;
  const s = String(raw || '').trim().replace(/^```[\w-]*\s*/, '').replace(/```\s*$/, '');
  try { return JSON.parse(s); } catch (_){}
  try { return JSON.parse(s.replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1')); } catch (e){ fail('the diagram JSON is not valid: ' + e.message); }
}

/* move overlapping labels apart (measured off-screen; skipped when layout is unavailable) */
function declutter(svg){
  if (typeof document === 'undefined' || !document.body || !svg.getBBox) return;
  const host = document.createElement('div'); host.style.cssText = 'position:absolute;left:-99999px;top:0;width:640px;visibility:hidden'; host.appendChild(svg); document.body.appendChild(host);
  try {
    const texts = [...svg.querySelectorAll('text')].filter(t => t.parentNode === svg || t.parentNode.tagName === 'g');
    const box = t => { try { const b = t.getBBox(); const m = t.transform && t.transform.baseVal && t.transform.baseVal.consolidate(); return { x:b.x + (m ? m.matrix.e : 0), y:b.y + (m ? m.matrix.f : 0), w:b.width, h:b.height }; } catch (_){ return null; } };
    const ov = (a, b) => a && b && a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
    const bx = texts.map(box);
    for (let i = 1; i < texts.length; i++){
      for (let tries = 0; tries < 8; tries++){
        const j = bx.findIndex((b, k) => k < i && ov(b, bx[i])); if (j < 0 || !bx[i]) break;
        const dy = (bx[i].y + bx[i].h / 2) >= (bx[j].y + bx[j].h / 2) ? 1 : -1; const step = Math.min(bx[i].h, 16) * 0.6 * dy;
        const y = parseFloat(texts[i].getAttribute('y') || '0') + step; texts[i].setAttribute('y', y.toFixed(1)); [...texts[i].querySelectorAll('tspan[y]')].forEach(ts => ts.setAttribute('y', (parseFloat(ts.getAttribute('y')) + step).toFixed(1)));
        bx[i] = box(texts[i]);
      }
    }
  } catch (_){}
  host.remove(); svg.remove && svg.parentNode && svg.parentNode.removeChild(svg);
}
function toSvg(raw, o){
  const spec = parseSpec(raw);
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) fail('diagram spec must be a JSON object');
  const type = String(spec.type || (spec.functions ? 'graph' : spec.smiles || spec.molecules ? 'molecule' : spec.points && !Array.isArray(spec.points) ? 'geometry' : spec.forces ? 'fbd' : spec.loop ? 'circuit' : spec.reactants ? 'reaction' : spec.vectors ? 'vectors' : spec.svg ? 'svg' : '')).toLowerCase();
  const fn = RENDERERS[type]; if (!fn) fail(`unknown diagram type "${spec.type || ''}" (use graph, geometry, molecule, reaction, fbd, circuit, vectors or svg)`);
  let svg;
  const use = o && o.noTitle && spec.title ? Object.assign({}, spec, { title:'' }) : spec;
  try { svg = fn(use); } catch (e){ if (e instanceof DiagramError) throw e; fail(`${type}: ${e.message}`); }
  svg.setAttribute('data-type', type); declutter(svg); return { svg, spec, type };
}
function validate(raw){ try { toSvg(raw); return { ok:true, errors:[] }; } catch (e){ return { ok:false, errors:e.errors || [e.message] }; } }

/* ---------------- card UI ---------------- */
const ICON = { graph:'📈', function:'📈', functions:'📈', plot:'📈', vectors:'↗', vector:'↗', geometry:'📐', molecule:'⚗️', molecules:'⚗️', reaction:'⚗️', fbd:'🧲', forces:'🧲', circuit:'🔌', svg:'✏️' };
const NAMES = { graph:['Graph','גרף'], geometry:['Diagram','שרטוט'], molecule:['Molecule','מולקולה'], reaction:['Reaction','תגובה'], fbd:['Free-body diagram','תרשים כוחות'], circuit:['Circuit','מעגל חשמלי'], vectors:['Vectors','וקטורים'], svg:['Diagram','שרטוט'] };
function svgDownload(svg, name){ try { const s = new XMLSerializer().serializeToString(svg); const out = s.replace(/(<svg[^>]*>)/, `$1<rect width="100%" height="100%" fill="${COL.bg}"/>`); const u = URL.createObjectURL(new Blob([out], { type:'image/svg+xml' })); const a = document.createElement('a'); a.href = u; a.download = String(name || 'diagram').replace(/[\\/:*?"<>|]+/g, '').slice(0, 50) + '.svg'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 30000); } catch (_){} }
const FIXES = new Map();
function cachedRepair(raw, errors){ if (!FIXES.has(raw)) FIXES.set(raw, Promise.resolve(API.repair(raw, errors)).then(r => { if (!r) FIXES.delete(raw); return r; }, () => { FIXES.delete(raw); return null; })); return FIXES.get(raw); }
function card(raw, opts){
  opts = opts || {};
  const box = document.createElement('div'); box.className = 'dg-card' + (opts.compact ? ' compact' : '');
  const rawText = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const he = HEB.test(rawText) || (document.documentElement.lang || '').startsWith('he') || opts.lang === 'he';
  const paint = (rawSpec, attempt) => {
    box.innerHTML = ''; box.classList.remove('dg-bad', 'dg-fixing');
    try {
      const { svg, spec, type } = toSvg(rawSpec, { noTitle:!opts.compact });
      if (!opts.compact){
        const head = document.createElement('div'); head.className = 'dg-head';
        const ic = document.createElement('span'); ic.className = 'dg-ic'; ic.textContent = ICON[type] || '📐';
        const t = document.createElement('b'); t.setAttribute('dir', 'auto'); const nm = NAMES[RENDERERS[type] === renderGraph && type !== 'vectors' && type !== 'vector' ? 'graph' : type] || NAMES.svg; t.textContent = String(spec.title || spec.name || nm[he ? 1 : 0]).replace(/\\[()\[\]]/g, '').replace(/[{}]/g, '');
        const dl = document.createElement('button'); dl.type = 'button'; dl.className = 'dg-dl'; dl.title = he ? 'הורדה (SVG)' : 'Download SVG'; dl.setAttribute('aria-label', dl.title);
        dl.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M5 20h14"/></svg>';
        dl.onclick = () => svgDownload(svg, t.textContent);
        head.append(ic, t, dl); box.appendChild(head);
      }
      const body = document.createElement('div'); body.className = 'dg-body'; body.appendChild(svg); box.appendChild(body);
      if (spec.caption){ const c = document.createElement('div'); c.className = 'dg-cap'; c.setAttribute('dir', 'auto'); c.textContent = spec.caption; box.appendChild(c); }
    } catch (e){
      const errors = e.errors || [e.message];
      box.classList.add('dg-bad');
      const showErr = () => { box.innerHTML = ''; box.classList.remove('dg-fixing'); const m2 = document.createElement('div'); m2.className = 'dg-err';
        const tt = document.createElement('span'); tt.textContent = (he ? 'לא הצלחתי לשרטט את התרשים: ' : 'Could not draw this diagram: ') + errors[0];
        const b = document.createElement('button'); b.type = 'button'; b.textContent = he ? 'נסה שוב' : 'Try again'; b.onclick = () => paint(rawSpec, 0);
        m2.append(tt, b); box.appendChild(m2); };
      if (API.repair && attempt < 1){
        box.classList.add('dg-fixing');
        const msg = document.createElement('div'); msg.className = 'dg-err dg-wait'; msg.innerHTML = `<span class="dg-spin"></span><span>${he ? 'מתקן את השרטוט…' : 'Fixing the diagram…'}</span>`; box.appendChild(msg);
        Promise.resolve().then(() => cachedRepair(typeof rawSpec === 'string' ? rawSpec : JSON.stringify(rawSpec), errors)).then(fixed => { if (fixed){ if (opts.onFixed) try { opts.onFixed(fixed); } catch (_){} paint(fixed, attempt + 1); } else showErr(); }).catch(showErr);
      } else showErr();
    }
  };
  paint(raw, opts.noRepair ? 9 : 0);
  return box;
}

/* ---------------- model instructions ---------------- */
const PROMPT = `DIAGRAMS — the app draws exact, labeled SVG figures from a JSON spec. REQUIRED: every geometry, function-graph, molecule/structure, chemical-reaction, force/free-body or circuit question gets ONE diagram, written as a fenced block whose language is exactly loki-diagram:
\`\`\`loki-diagram
{ …valid JSON, no comments… }
\`\`\`
Put it right after the first sentence. Give only the GIVENS — the engine computes coordinates, lengths and angles. Labels may be Hebrew; x_1 / F_{net} subscripts, x^2 superscripts. Never reveal a test answer in the figure (label unknowns "?"). Work the math out before answering; state the final result once, correctly.
geometry — triangle from givens (any 3 of sides/angles, or "right"):
{"type":"geometry","triangle":{"vertices":["A","B","C"],"right":"C","sides":{"AC":6,"BC":8},"unknown":["AB"]},"unit":"ס\"מ","heights":[{"from":"C","to":["A","B"],"name":"D","label":"h"}]}
{"type":"geometry","triangle":{"vertices":["A","B","C"],"sides":{"AB":8,"AC":6},"angles":{"A":60},"unknown":["BC"]},"medians":[{"from":"A","name":"M"}],"bisectors":[{"from":"B","name":"E"}]}
  free constructions: {"type":"geometry","points":{"O":[0,0],"A":{"polar":["O",4,200]},"B":{"polar":["O",4,-20]},"C":{"polar":["O",4,100]}},"circles":[{"center":"O","through":"A"}],"polygons":[["A","B","C"]],"segments":[{"from":"O","to":"A","label":"r"}],"angles":[{"at":"C","from":"A","to":"B","label":"α"}]}
  point forms: [x,y] {"mid":[P,Q]} {"on":[P,Q,t]} {"polar":[P,r,deg]} {"foot":[P,Q,R]} {"intersect":[[P,Q],[R,S]]} {"incenter":[A,B,C]} {"circumcenter":[A,B,C]} {"reflect":[P,Q]}. Every name you use must be defined. Segment "label":"auto" prints its computed length.
graph: {"type":"graph","functions":[{"expr":"x^2-2x-3","label":"f(x)"},{"expr":"x+1","label":"g(x)","dashed":true}],"intersections":true,"roots":true}
  more: "x":[-5,5],"y":[-6,10] (optional), "shade":[{"between":[0,1],"from":-1,"to":4}] or [{"fn":0,"from":0,"to":2}], "asymptotes":{"x":[1],"y":[0]}, "points":[{"x":1,"y":-4,"label":"V","coords":true}], "piTicks":true, "vectors":[{"from":[0,0],"to":[3,2],"label":"v"}]. expr: + - * / ^ 2x sin cos tan sqrt abs ln log exp pi e (plain text, NOT LaTeX).
molecule: {"type":"molecule","molecules":[{"smiles":"CC(=O)Oc1ccccc1C(=O)O","name":"Aspirin"}]}  ("style":"full" shows every C and H). Use correct SMILES.
reaction: {"type":"reaction","reactants":[{"smiles":"CC(=O)O","name":"Acetic acid"},{"smiles":"CCO","name":"Ethanol"}],"products":[{"smiles":"CC(=O)OCC","name":"Ethyl acetate"},{"formula":"H2O"}],"conditions":"H2SO4, Δ","reversible":true}   inorganic: {"formula":"H2","coef":2}
fbd: {"type":"fbd","body":{"label":"m"},"incline":{"angle":30},"forces":[{"label":"mg","angle":270,"magnitude":5},{"label":"N","angle":60,"magnitude":4.3},{"label":"f","angle":150,"magnitude":2.5}],"axes":"incline"}
  angles in degrees from +x (90 = up). Incline rises to the left: normal 90−θ, up-slope 180−θ, down-slope 360−θ. Flat ground: "surface":true instead of "incline".
circuit: {"type":"circuit","loop":[{"type":"battery","label":"12 V"},{"type":"resistor","label":"R_1"},{"parallel":[[{"type":"resistor","label":"R_2"}],[{"type":"bulb"}]]},{"type":"ammeter"}],"current":true}  kinds: battery resistor bulb switch capacitor ammeter voltmeter diode inductor.
svg (only for lab apparatus etc.): {"type":"svg","svg":"<svg viewBox='0 0 400 260' xmlns='http://www.w3.org/2000/svg'>…</svg>"} light strokes (#eafff5) on dark.
No diagram for plain facts, history, or chit-chat.`;
const QUIZ_PROMPT = `Questions may include a figure: add "diagram": {…} (for a geometry question prefer the "triangle" givens form) (a loki-diagram object: geometry, graph, molecule, reaction, fbd, circuit, vectors or svg — same schema as chat diagrams) to any question where a drawing is needed or clearly helps (geometry, function graphs, physics, chemical structures/reactions). The question text must refer to it ("in the figure…", "בשרטוט…"), the numbers in the figure must match the question, and the figure must NOT give away the answer. For geometry, graphs, molecules, reactions and forces at least 2 questions MUST have a diagram; none for other subjects.`;
const WANT_RX = /\b(triangle|circle|angle|polygon|rectangle|square|trapez\w*|rhomb\w*|parallelogram|geometr\w*|perpendicular|bisector|tangent|chord|radius|diameter|inscribed|circumscribed|coordinate|graph|plot|function|parabola|hyperbola|asymptote|intercept|derivative|integral|area under|slope|sine|cosine|vector|forces?|free[- ]?body|incline|friction|tension|torque|projectile|circuit|resistor|voltage|current|capacitor|molecule|molecular|structural formula|lewis|smiles|benzene|alkane|alkene|alcohol|ester|reaction|compound|isomer|organic|chemistry|physics|geometry|trigonometry|sketch|draw|diagram|figure)\b|משולש|מעגל|זווית|זוויות|מרובע|מלבן|ריבוע|טרפז|מעוין|מקבילית|גאומטר|גיאומטר|אנך|חוצה|משיק|מיתר|רדיוס|קוטר|חסום|חוסם|גרף|פונקצי|פרבולה|היפרבולה|אסימפטוט|נגזרת|אינטגרל|שיפוע|סינוס|קוסינוס|טריגונומטר|וקטור|כוח|כוחות|מישור משופע|חיכוך|מתיחות|נגד|מתח|זרם|קבל|מולקול|נוסחת מבנה|תגובה|תרכובת|איזומר|אורגנ|כימי|פיזיק|שרטט|שרטוט|תשרטט|סרטט|תרשים/i;
const STRONG_RX = /\b(draw|sketch|plot|graph)\b[^.?!\n]{0,40}\b(triangle|circle|angle|square|rectangle|polygon|function|parabola|graph|molecule|structure|vector|forces?|circuit|y\s*=|f\(x\)|sin\b|cos\b|tan\b|ln\b|log\b)|\b(free[- ]?body|force diagram|structural formula|circuit diagram|skeletal formula)\b|(שרטט|תשרטט|שרטוט|סרטט|תסרטט|תצייר|צייר)[^.?!\n]{0,30}(משולש|מעגל|זווית|גרף|פונקצי|מולקול|נוסח|כוחות|כוח|מרובע|מלבן|ריבוע|וקטור|פרבולה|מבנה)|(גרף|שרטוט|סקיצה)\s*(של|ל)\s*(ה)?(פונקצי|y\s*=|f\(x\)|משולש|מולקול)/i;
const NEED_RX = /\b(triangle|circle|polygon|rectangle|trapez\w*|rhomb\w*|parallelogram|perpendicular|bisector|altitude|median|tangent|inscribed|hypotenuse|graph|plot|parabola|hyperbola|asymptote|intersect\w*|y\s*=|f\(x\)\s*=|molecule|structural formula|skeletal|lewis structure|smiles|benzene|esterification|reaction of|free[- ]?body|force diagram|incline|inclined plane|circuit|resistors?)\b|משולש|מעגל חסום|מעגל חוסם|מרובע|מלבן|טרפז|מעוין|מקבילית|ניצב|יתר|גובה ל|תיכון|חוצה זווית|גרף|פרבולה|אסימפטוט|נקודות חיתוך|מולקול|נוסחת מבנה|תגובת|אסטר|מישור משופע|תרשים כוחות|מעגל חשמלי|נגדים/i;
const DFENCE_RX = /```\s*(loki-diagram|loki-(?:geometry|graph|plot|function|molecule|reaction|fbd|forces|free-body|circuit|vectors|figure)|diagram|json)?[ \t]*\n([\s\S]*?)```/g;
const llm = (sys, user, max) => window.LZ.chat([{ role:'system', content:sys }, { role:'user', content:user }], { tier:'fera', level:0, maxTokens:max || 1800, timeout:30000, minWriteMs:0, _noConsume:true });
const pickJson = (out) => { const t = String(out || ''); const f = t.match(/```[\w-]*\s*\n?([\s\S]*?)```/); const body = f ? f[1] : t; const a = body.indexOf('{'), b = body.lastIndexOf('}'); return a >= 0 && b > a ? body.slice(a, b + 1) : null; };
// fix an invalid spec: up to 2 attempts, each given the exact errors + the schema
async function repairSpec(raw, errors){
  let cur = String(raw || '').slice(0, 5000), errs = errors || validate(cur).errors;
  for (let k = 0; k < 2; k++){
    let out = null;
    try { out = await llm('You repair JSON diagram specs for the Lokizen diagram engine. Reply with ONLY the corrected JSON object. Keep the same figure, numbers and labels; fix exactly the validation errors. Every point you reference must be defined.\n\nSCHEMA:\n' + PROMPT, 'Validation errors:\n' + errs.slice(0, 6).map(e => '- ' + e).join('\n') + '\n\nSpec:\n' + cur); } catch (_){ continue; }
    const j = pickJson(out); if (!j) continue;
    const v = validate(j); if (v.ok) return j; cur = j; errs = v.errors;
  }
  return null;
}
async function generateSpec(question, answer){
  const out = await llm('Draw ONE figure for this question with the Lokizen diagram engine. Reply with ONLY the JSON object (no fence, no prose). Use only the givens of the question; label unknowns "?".\n\nSCHEMA:\n' + PROMPT, 'Question:\n' + String(question || '').slice(0, 1500) + (answer ? '\n\nAnswer given (for context):\n' + String(answer).slice(0, 1200) : ''), 1500).catch(() => null);
  const j = pickJson(out); if (!j) return null;
  const v = validate(j); return v.ok ? j : repairSpec(j, v.errors);
}
// after a chat reply finishes: normalize fences, repair bad specs, add a missing required diagram
async function finalizeReply(question, text, log){
  let out = String(text || ''); const jobs = [];
  out.replace(DFENCE_RX, (m, lang, body) => { lang = (lang || '').toLowerCase(); const isOurs = lang.startsWith('loki-') || /"type"\s*:\s*"(geometry|graph|molecule|molecules|reaction|fbd|circuit|vectors|svg)"/.test(body); if (isOurs) jobs.push({ m, body }); return m; });
  for (const j of jobs){
    const v = validate(j.body); let fixed = v.ok ? j.body : null;
    if (!fixed){ if (log) log('Fixing diagram…'); fixed = await cachedRepair(j.body, v.errors); }
    out = out.replace(j.m, fixed ? '```loki-diagram\n' + fixed.trim() + '\n```' : '');
  }
  if (!jobs.length && NEED_RX.test(String(question || ''))){
    if (log) log('Drawing diagram…');
    const spec = await generateSpec(question, out).catch(() => null);
    if (spec){ const block = '\n\n```loki-diagram\n' + spec.trim() + '\n```\n\n'; const i = out.search(/\n\s*\n/); out = i > 0 ? out.slice(0, i) + block + out.slice(i).replace(/^\s+/, '') : block + out; }
  }
  return out;
}
const API = { PROMPT, QUIZ_PROMPT, toSvg, card, validate, parseSpec, compileExpr, parseSmiles, DiagramError, repair:repairSpec, repairSpec, generateSpec, finalizeReply, solveTriangle,
  needs(text){ return NEED_RX.test(String(text || '')); },
  wants(text){ return WANT_RX.test(String(text || '')) || NEED_RX.test(String(text || '')); },
  isDiagramRequest(text){ return STRONG_RX.test(String(text || '')); },
  renderBlock(raw){ return card(raw); },
  render(raw, opts){ return card(raw, opts); } };
window.LZDiagram = API;
})();
