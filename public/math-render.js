/* Lokizenith math rendering (BUI-32): turns LaTeX in AI markdown into real formulas with a local KaTeX. */
(function(){
  'use strict';
  var BASE = '/vendor/katex/';
  var loading = null, cache = new Map();
  var MATH_CMD = /\\(?:frac|dfrac|tfrac|sqrt|int|iint|oint|sum|prod|lim|begin|cdot|times|div|pm|mp|leq?|geq?|neq|approx|infty|alpha|beta|gamma|delta|theta|lambda|mu|pi|sigma|omega|Delta|partial|nabla|vec|overline|hat|log|ln|sin|cos|tan|mathbb|mathrm|text|left|right)\b/;
  function escHtml(s){ return String(s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function ready(){ return !!(window.katex && window.katex.renderToString); }
  function ensure(){
    if (ready()) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise(function(res, rej){
      if (!document.querySelector('link[data-lz-katex]')){
        var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = BASE + 'katex.min.css'; l.setAttribute('data-lz-katex', '1'); document.head.appendChild(l);
      }
      var s = document.createElement('script'); s.src = BASE + 'katex.min.js'; s.async = true;
      s.onload = function(){ res(); renderPending(document); };
      s.onerror = function(){ loading = null; rej(new Error('katex load failed')); };
      document.head.appendChild(s);
    });
    return loading;
  }
  function lzTexFix(t){ /* lzTextFix3: KaTeX text mode cannot show · or \cdot, so break out of \text for them */
    t = String(t).replace(/\\(text|mathrm|textrm|textbf)\{([^{}]*)\}/g, function(_, c, a){
      a = a.replace(/\\(?:,|;| )/g, ' ').replace(/\\Omega\s*/g, 'Ω').replace(/\\mu\s*/g, 'µ').replace(/\\circ/g, '°');
      var parts = a.split(/\s*(?:\\cdotp?|·|⋅)\s*/); var out = parts.map(function(p){ return p ? '\\' + c + '{' + p + '}' : ''; }).join('\\cdot ');
      return out.split(/\s*(?:\\times|×)\s*/).join('}\\times\\' + c + '{').replace(/\\(text|mathrm|textrm|textbf)\{\}/g, '');
    });
    return t.replace(/\\cdotp/g, '\\cdot ').replace(/[·⋅]/g, '\\cdot ').replace(/\\degree\b/g, '^\\circ').replace(/\\ohm\b/g, '\\Omega'); }
  function toHtml(tex, display){
    tex = lzTexFix(tex);
    var k = (display ? 'D:' : 'I:') + tex;
    if (cache.has(k)) return cache.get(k);
    var out;
    try { out = window.katex.renderToString(tex, {throwOnError: false, displayMode: !!display, strict: 'ignore', trust: false, output: 'htmlAndMathml'}); }
    catch(_){ out = '<code>' + escHtml(tex) + '</code>'; }
    if (cache.size > 800) cache.clear();
    cache.set(k, out);
    return out;
  }
  function span(tex, display){
    var cls = 'lz-math' + (display ? ' lz-math-d' : ' lz-math-i');
    if (ready()) return '<span class="' + cls + '" dir="ltr" data-r="1">' + toHtml(tex, display) + '</span>';
    return '<span class="' + cls + ' lz-math-pending" dir="ltr" data-tex="' + escHtml(tex) + '"' + (display ? ' data-d="1"' : '') + '>' + escHtml(tex) + '</span>';
  }
  function renderPending(root){
    if (!ready() || !root || !root.querySelectorAll) return;
    root.querySelectorAll('.lz-math-pending[data-tex]').forEach(function(el){
      el.innerHTML = toHtml(el.getAttribute('data-tex'), el.getAttribute('data-d') === '1');
      el.classList.remove('lz-math-pending'); el.removeAttribute('data-tex'); el.setAttribute('data-r', '1');
    });
  }
  function fixDoubleEscapes(tex){ return /\\\\[a-zA-Z]/.test(tex) && !/(^|[^\\])\\[a-zA-Z]/.test(tex) ? tex.replace(/\\\\([a-zA-Z]+)/g, '\\$1') : tex; }
  function plausibleInline(c){
    if (/^\s|\s$/.test(c)) return false;
    if (/^[\d.,\s]+$/.test(c)) return false;
    if (/[\\^_{}=]/.test(c)) return true;
    if (/^[a-zA-Z]$/.test(c)) return true;
    return /[a-zA-Z]/.test(c) && /[+\-*/<>]/.test(c) && /^[a-zA-Z0-9\s+\-*/().<>,]+$/.test(c) && !/[a-zA-Z]{4,}/.test(c);
  }
  // Find a balanced {...} group starting at index i (s[i] === '{'); returns end index (exclusive) or -1.
  function group(s, i){ if (s[i] !== '{') return -1; var d = 0; for (var j = i; j < s.length; j++){ if (s[j] === '\\'){ j++; continue; } if (s[j] === '{') d++; else if (s[j] === '}'){ d--; if (!d) return j + 1; } } return -1; }
  function bareLine(line, add){
    if (!MATH_CMD.test(line)) return line;
    var trimmed = line.trim();
    var words = (trimmed.replace(/\\[a-zA-Z]+/g, ' ').match(/[A-Za-z\u0590-\u05FF]{4,}/g) || []).length;
    var lead = (line.match(/^\s*(?:[-*+]\s+|\d+[.)]\s+|>\s*)?/) || [''])[0];
    var body = line.slice(lead.length);
    if (words <= 1 && /[\\{}^_=]/.test(body)) return lead + add(body.trim().replace(/[.,;:]$/, ''), !lead && /=|\\frac/.test(body)) + (/[.,;:]$/.test(body.trim()) ? body.trim().slice(-1) : '');
    // Mixed prose: render each \frac{..}{..} / \sqrt{..} / \cmd chunk inline.
    var out = '', i = 0;
    while (i < line.length){
      var m = /\\(frac|dfrac|tfrac|sqrt|vec|overline|hat)(?=\{|\[)/.exec(line.slice(i));
      if (!m){ out += line.slice(i); break; }
      var st = i + m.index, p = st + m[0].length;
      if (line[p] === '['){ var cb = line.indexOf(']', p); if (cb < 0){ out += line.slice(i); break; } p = cb + 1; }
      var need = /frac/.test(m[1]) ? 2 : 1, ok = true;
      for (var g = 0; g < need; g++){ var e = group(line, p); if (e < 0){ ok = false; break; } p = e; }
      if (!ok){ out += line.slice(i, p || st + 1); i = Math.max(p, st + 1); continue; }
      var pre = line.slice(i, st), mm = /(?:[A-Za-z0-9()]+\s*[\^+\-*=]\s*)+$/.exec(pre), extraPre = '';
      if (mm){ extraPre = mm[0]; pre = pre.slice(0, pre.length - extraPre.length); }
      out += pre + add(extraPre + line.slice(st, p), false); i = p;
    }
    return out;
  }
  function isPureLatexCode(s){
    s = String(s || '').trim();
    if (!s || s.length > 400) return false;
    if (!/[\\^_{}]/.test(s) && !MATH_CMD.test(s)) return false;
    var words = (s.replace(/\\[a-zA-Z]+/g, ' ').replace(/\\[{}[\]^_]/g, ' ').match(/[A-Za-z\u0590-\u05FF]{4,}/g) || []).length;
    if (words > 2) return false;
    if (/^\\[a-zA-Z]/.test(s)) return true;
    if (/\\[a-zA-Z]/.test(s) && MATH_CMD.test(s)) return true;
    return false;
  }
  /* Replace math in markdown source with placeholders. Fenced code stays code. Inline `...` that is clearly LaTeX is rendered as math. */
  function extract(text){
    var items = [];
    var add = function(tex, display){ tex = fixDoubleEscapes(String(tex).trim()); if (!tex) return ''; items.push({tex: tex, d: !!display}); return 'LZMATHX' + (items.length - 1) + 'X'; };
    var src = String(text || '');
    if (!/[\\$]/.test(src) && !/`\\/.test(src)) return {text: src, items: items};
    var parts = src.split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/g);
    for (var pi = 0; pi < parts.length; pi++){
      var s = parts[pi];
      if (!s) continue;
      if (pi % 2 === 1){
        if (s.indexOf('```') === 0) continue;
        var inner = s.replace(/^`/, '').replace(/`$/, '');
        if (isPureLatexCode(inner)) parts[pi] = add(inner, false);
        continue;
      }
      if (!/[\\$]/.test(s)) continue;
      s = s.replace(/\\\\([\[\]()])/g, '\\$1');
      s = s.replace(/\$\$([\s\S]+?)\$\$/g, function(_, t){ return add(t, true); });
      s = s.replace(/\\\[([\s\S]+?)\\\]/g, function(_, t){ return add(t, true); });
      s = s.replace(/\\begin\{(equation\*?|align\*?|aligned|gather\*?|cases|matrix|pmatrix|bmatrix|array)\}[\s\S]+?\\end\{\1\}/g, function(m){ return add(m, true); });
      s = s.replace(/\\\(([\s\S]+?)\\\)/g, function(_, t){ return add(t, false); });
      s = s.replace(/(^|[^\\$\w])\$([^$\n]{1,300}?)\$(?![\w$])/g, function(m, pre, t){ return plausibleInline(t) ? pre + add(t, false) : m; });
      if (MATH_CMD.test(s)) s = s.split('\n').map(function(line){ return bareLine(line, add); }).join('\n');
      parts[pi] = s;
    }
    return {text: parts.join(''), items: items};
  }

  function inject(html, items){
    if (!items || !items.length) return html;
    var need = false;
    var out = String(html).replace(/LZMATHX(\d+)X/g, function(m, i){ var it = items[+i]; if (!it) return m; if (!ready()) need = true; return span(it.tex, it.d); });
    if (need) ensure().catch(function(){});
    return out;
  }
  window.LZMath = {extract: extract, inject: inject, ensure: ensure, renderPending: renderPending, toHtml: toHtml,
    render: function(md, toHtmlFn){ var x = extract(md); return inject(toHtmlFn(x.text), x.items); }};
})();
