/* BUI-14 client: streaming web search (LZSearch2), red links in composer + sent messages, live Site Agent (LZAgent). */
(function(){
'use strict';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hdrs = () => { const h = {'Content-Type': 'application/json'}; const t = localStorage.getItem('lz.authToken'); if (t) h['x-lz-token'] = t; return h; };
const domainOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch(_){ return ''; } };
const fav = u => 'https://www.google.com/s2/favicons?sz=32&domain=' + encodeURIComponent(domainOf(u));
const URL_RX = /\b((?:https?:\/\/|www\.)[^\s<>"'`]+[^\s<>"'`.,;:!?)\]])/gi;
function cleanCites(s){
  return String(s == null ? '' : s)
    .replace(/【\s*(\d{1,2})(?:\s*[^】]*)?】/g, '[$1]')
    .replace(/\[(\d{1,2})[†‡*][^\]]*\]/g, '[$1]')
    .replace(/\[(\d{1,2})\s*[|:,]\s*[^\]]+\]/g, '[$1]');
}
function stripLabel(cs, answerFound){
  if (!cs) return answerFound ? 'Answer found' : 'Searched the web';
  if (cs.conflict) return 'Sources differ';
  if (cs.agreeing && cs.agreeing.length >= 2) return 'Confirmed by ' + cs.agreeing.length + ' sources';
  return answerFound ? 'Answer found' : 'Searched the web';   // BUI-50: no "Unconfirmed"/"Likely" labels
}
/* BUI-50: the last few turns, so a follow-up ("and its mayor?", "ומה עם השני?") continues the previous search. */
function recentHistory(ctx){
  const msgs = (ctx && ctx.conv && Array.isArray(ctx.conv.messages)) ? ctx.conv.messages : [];
  let end = ctx && ctx.um ? msgs.indexOf(ctx.um) : -1;
  if (end < 0) end = msgs.length;
  const out = [];
  for (let i = end - 1; i >= 0 && out.length < 6; i--){
    const m = msgs[i];
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const t = typeof m.content === 'string' ? m.content : '';
    if (!t.trim()) continue;
    out.unshift({role: m.role, content: t.slice(0, 1200)});
  }
  return out;
}

async function readSSE(res, onEvent, signal){
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  try {
    for (;;){
      if (signal && signal.aborted) throw Object.assign(new Error('Aborted'), {name: 'AbortError'});
      const {value, done} = await reader.read(); if (done) break;
      buf += dec.decode(value, {stream: true}); let i;
      while ((i = buf.indexOf('\n')) >= 0){
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        let m; try { m = JSON.parse(line.slice(5)); } catch(_){ continue; }
        onEvent(m);
      }
    }
  } finally { try { reader.cancel(); } catch(_){} }
}

/* ---------------- search ---------------- */
function liveStrip(ctx){
  const host = ctx.work && ctx.work.root;
  if (!host || !host.parentElement) return null;
  const s = document.createElement('div');
  s.className = 's2-strip';
  s.innerHTML = '<div class="s2-head"><span class="s2-dot"></span><b>Searching the web</b><span class="s2-meta"></span></div><div class="s2-chips"></div>';
  host.insertAdjacentElement('afterend', s);
  return s;
}
async function research(question, ctx, o = {}){
  const {work, signal} = ctx;
  const t0 = performance.now();
  let res;
  try {
    res = await fetch('/api/search2/stream', {method: 'POST', headers: hdrs(), body: JSON.stringify({query: question, deep: !!o.deep, history: recentHistory(ctx)}), signal});
  } catch(e){ if (e.name === 'AbortError') throw e; return null; }
  if (!res.ok || !res.body) return null;
  const strip = liveStrip(ctx);
  const chips = strip && strip.querySelector('.s2-chips');
  const meta = strip && strip.querySelector('.s2-meta');
  let final = null, n = 0, visits = 0;
  try {
    await readSSE(res, m => {
      if (m.type === 'visit') { visits++; if (meta) meta.textContent = `${n} read · ${visits} visited`; }
      else if (m.type === 'source') {
        n++;
        const s = m.source;
        work && work.log(s.snippetOnly ? 'Found' : `Read · ${s.score}% relevant`, s.url);
        if (chips && chips.childElementCount < 24){
          const a = document.createElement('a');
          a.className = 's2-chip' + (s.score >= 75 ? ' hi' : s.score >= 50 ? ' mid' : '');
          a.href = s.url; a.target = '_blank'; a.rel = 'noopener';
          a.title = s.title || s.domain;
          a.innerHTML = `<img alt="" src="${esc(fav(s.url))}" onerror="this.remove()"><span>${esc(s.domain || domainOf(s.url))}</span>${s.snippetOnly ? '' : `<em>${s.score}%</em>`}`;
          chips.appendChild(a);
          if (meta) meta.textContent = `${n} read · ${visits} visited`;
        }
      }
      else if (m.type === 'round' && m.round > 0) work && work.log(`Refining search: “${m.query}”`);
      else if (m.type === 'rewrite' && m.query) work && work.log(`Searching: “${m.query}”`);
      else if (m.type === 'plan' && Array.isArray(m.queries) && m.queries.length) work && work.log(`Also searching: ${m.queries.map(q => '“' + q + '”').join(' · ')}`);
      else if (m.type === 'grounded') ctx.groundedAnswer = m.answer;
      else if (m.type === 'consensus' && strip){
        const b = strip.querySelector('.s2-head b');
        if (b && !final) b.textContent = stripLabel(m, false);
      }
      else if (m.type === 'token') {
        ctx.s2Answer = (ctx.s2Answer || '') + (m.text || '');
        if (ctx.onToken) { ctx._s2Streamed = true; ctx.onToken(m.text || '', ctx.s2Answer); }
      }
      else if (m.type === 'draft') {
        ctx.s2Answer = cleanCites(m.text || ctx.s2Answer || '');
        if (ctx.onToken && ctx.s2Answer) { ctx._s2Streamed = true; ctx.onToken('', ctx.s2Answer); }
      }
      else if (m.type === 'done') final = m;
    }, signal);
  } catch(e){ if (e.name === 'AbortError') throw e; }
  if (strip){
    strip.classList.add('done');
    const b = strip.querySelector('.s2-head b');
    if (b) b.textContent = stripLabel(final && final.consensus, final && final.answerFound);
    if (meta) meta.textContent = `${n} sources · ${((performance.now() - t0) / 1000).toFixed(1)}s`;
  }
  if (!final) return null;
  if (final.brief) ctx.groundedAnswer = final.brief + (final.grounded ? '\n\nGROUNDED BRIEF (one voice, not independent confirmation):\n' + final.grounded : '');
  else if (final.grounded) ctx.groundedAnswer = final.grounded;
  if (final.draft) ctx.s2Answer = cleanCites(final.draft);
  else if (ctx.s2Answer) ctx.s2Answer = cleanCites(ctx.s2Answer);
  ctx.s2Consensus = final.consensus || null;
  { const pagesRead = final.sources.filter(s => !s.snippetOnly && s.engine !== 'News').length; const sites = new Set(final.sources.map(s => s.domain)).size;
    ctx.sourcesVerdict = `Searched the web: ${final.sources.length} results from ${sites} sites (${pagesRead} pages read${final.rounds > 1 ? ', ' + final.rounds + ' search rounds' : ''}) in ${(final.elapsedMs / 1000).toFixed(1)}s.`; }
  work && work.log(final.answerFound ? 'Found the answer in live sources' : 'Writing the best answer from live sources');
  return final.sources.map(s => ({url: s.url, title: s.title, domain: s.domain, snippet: s.snippet, text: s.text || s.snippet, trustScore: typeof s.trustScore === 'number' ? s.trustScore : 62, trustTier: s.trustTier, trustLabel: s.trustLabel || (s.score >= 75 ? 'Highly relevant' : 'Relevant'), trustColor: s.trustColor, trustReason: s.trustReason || 'General web resource', relevance: s.score, engine: 'Web'}));
}
window.LZSearch2 = {research};

/* ---------------- red links: composer overlay + sent bubbles ---------------- */
function linkify(text){
  return esc(text).replace(/\b((?:https?:\/\/|www\.)[^\s<>"'`]+[^\s<>"'`.,;:!?)\]])/gi, '<span class="lz-redlink">$1</span>');
}
function setupComposer(){
  const ta = document.getElementById('prompt');
  if (!ta || ta.dataset.s2) return;
  ta.dataset.s2 = '1';
  const wrap = ta.parentElement;
  if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
  const mir = document.createElement('div');
  mir.className = 'lz-mirror'; mir.setAttribute('aria-hidden', 'true');
  wrap.insertBefore(mir, ta);
  const props = ['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','paddingTop','paddingRight','paddingBottom','paddingLeft','borderTopWidth','borderLeftWidth','borderRightWidth','borderBottomWidth','textAlign','direction','whiteSpace','wordBreak','overflowWrap','tabSize','textIndent'];
  const sync = () => {
    const v = ta.value;
    URL_RX.lastIndex = 0;
    const has = URL_RX.test(v);
    ta.classList.toggle('lz-has-link', has);
    mir.style.display = has ? 'block' : 'none';
    if (!has) return;
    const cs = getComputedStyle(ta);
    props.forEach(p => { mir.style[p] = cs[p]; });
    mir.style.borderStyle = 'solid'; mir.style.borderColor = 'transparent';
    mir.style.color = ta.dataset.color || cs.getPropertyValue('--lz-ta-color') || '';
    mir.style.left = ta.offsetLeft + 'px'; mir.style.top = ta.offsetTop + 'px';
    mir.style.width = ta.offsetWidth + 'px'; mir.style.height = ta.offsetHeight + 'px';
    mir.innerHTML = linkify(v) + '\u200b';
    mir.scrollTop = ta.scrollTop;
  };
  if (!ta.dataset.color) ta.dataset.color = getComputedStyle(ta).color;
  ['input', 'change', 'scroll', 'keyup', 'focus'].forEach(ev => ta.addEventListener(ev, sync));
  new ResizeObserver(sync).observe(ta);
  // programmatic value changes (send clears the box)
  try {
    const own = Object.getOwnPropertyDescriptor(ta, 'value');
    const desc = own || Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    if (!own || own.configurable) Object.defineProperty(ta, 'value', {get(){ return desc.get.call(this); }, set(v){ desc.set.call(this, v); requestAnimationFrame(sync); }, configurable: true});
  } catch(_){}
  setInterval(() => { if (ta.classList.contains('lz-has-link') !== (URL_RX.lastIndex = 0, URL_RX.test(ta.value))) sync(); }, 400);
  sync();
}
function redLinksIn(node){
  node.querySelectorAll('.msg.user .bubble a[href]').forEach(a => a.classList.add('lz-redlink'));
  node.querySelectorAll('.msg.user .bubble').forEach(b => {
    if (b.dataset.s2l) return; b.dataset.s2l = '1';
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    const hits = [];
    while (w.nextNode()){ const t = w.currentNode; if (t.parentElement.closest('a,code,pre')) continue; URL_RX.lastIndex = 0; if (URL_RX.test(t.nodeValue)) hits.push(t); }
    hits.forEach(t => {
      const span = document.createElement('span');
      span.innerHTML = esc(t.nodeValue).replace(URL_RX, m => { const href = /^www\./i.test(m) ? 'https://' + m : m; return `<a class="lz-redlink" href="${esc(href)}" target="_blank" rel="noopener">${m}</a>`; });
      t.replaceWith(...span.childNodes);
    });
  });
}
function boot(){
  setupComposer();
  const msgs = document.getElementById('messages') || document.body;
  redLinksIn(msgs);
  new MutationObserver(() => { redLinksIn(msgs); setupComposer(); }).observe(msgs, {childList: true, subtree: true});
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

/* ---------------- Site Agent ---------------- */
const AGENT_RX = /\b(go to|open|visit|browse|navigate|click|fill|log ?in to|screenshot|take a screenshot|on the (site|website|page)|use the site)\b|^\/agent\b|היכנס ל|תיכנס ל|פתח את|גלוש ל|צילום מסך/i;
function findUrl(text){
  URL_RX.lastIndex = 0;
  const m = URL_RX.exec(text);
  if (m) return /^www\./i.test(m[1]) ? 'https://' + m[1] : m[1];
  const d = text.match(/\b([a-z0-9-]+\.(?:com|org|net|io|co\.il|co|ai|dev|app|gov|edu|il|uk|de|fr))\b/i);
  return d ? 'https://' + d[1] : '';
}
function wants(text){ const t = String(text || ''); return !!findUrl(t) && AGENT_RX.test(t); }

async function run(text, ctx){
  const {work, signal} = ctx;
  const url = findUrl(text);
  const task = String(text).replace(/^\/agent\s*/i, '').trim();
  const host = work && work.root;
  const panel = document.createElement('div');
  panel.className = 'sa-panel live';
  panel.innerHTML = `<div class="sa-top"><span class="sa-live"><i></i>Live</span><b>Site agent</b><span class="sa-url">${esc(url)}</span><button type="button" class="sa-stop">Stop</button></div>
    <div class="sa-body"><div class="sa-screen"><img alt="" hidden><div class="sa-wait"><span></span><span></span><span></span></div></div><ol class="sa-steps"></ol></div>`;
  if (host) host.insertAdjacentElement('afterend', panel);
  const img = panel.querySelector('.sa-screen img'), wait = panel.querySelector('.sa-wait'), ol = panel.querySelector('.sa-steps'), urlEl = panel.querySelector('.sa-url');
  const ctl = new AbortController();
  const onAb = () => ctl.abort(); signal && signal.addEventListener('abort', onAb, {once: true});
  panel.querySelector('.sa-stop').onclick = () => ctl.abort();
  work && work.log('Starting the site agent', url);
  let final = null, err = '';
  try {
    const res = await fetch('/api/agent/run', {method: 'POST', headers: hdrs(), body: JSON.stringify({url, task}), signal: ctl.signal});
    if (!res.ok){ const j = await res.json().catch(() => ({})); throw Object.assign(new Error(j.error || 'The site agent is unavailable right now.'), {userFacing: true}); }
    await readSSE(res, m => {
      if (m.type === 'frame'){ img.src = m.img; img.hidden = false; wait.hidden = true; if (m.url) urlEl.textContent = m.url; }
      else if (m.type === 'step'){ ol.querySelectorAll('li.cur').forEach(li => li.classList.remove('cur')); const li = document.createElement('li'); li.className = 'cur'; li.textContent = m.text; ol.appendChild(li); ol.scrollTop = ol.scrollHeight; work && work.log(m.text); }
      else if (m.type === 'done') final = m;
      else if (m.type === 'error') err = m.error;
    }, ctl.signal);
  } catch(e){
    if (e.name === 'AbortError' && signal && signal.aborted) throw e;
    if (e.name !== 'AbortError') err = e.message || 'The site agent stopped.';
    else err = 'Stopped.';
  } finally { signal && signal.removeEventListener('abort', onAb); }
  panel.classList.remove('live'); panel.classList.add('ended');
  const liveTag = panel.querySelector('.sa-live'); if (liveTag) liveTag.innerHTML = '<i></i>Done';
  panel.querySelector('.sa-stop').remove();
  ol.querySelectorAll('li.cur').forEach(li => li.classList.remove('cur'));
  if (!final){
    return {content: err || 'The site agent could not finish this task.'};
  }
  const he = /[\u0590-\u05FF]/.test(text);
  const steps = (final.steps || []).map((s, i) => `${i + 1}. ${s}`).join('\n');
  const content = (final.answer ? final.answer + '\n\n' : '') + `**${he ? 'מה עשיתי' : 'What I did'}** (${(final.elapsedMs / 1000).toFixed(0)}s, ${esc(domainOf(final.finalUrl))}):\n${steps}`;
  return {content, images: final.finalShot ? [{dataUrl: final.finalShot, prompt: 'Site agent screenshot · ' + domainOf(final.finalUrl)}] : []};
}
window.LZAgent = {wants, run, findUrl};

/* Turn [n] / leftover odd markers into clean red source links once App is ready. */
function patchAppCites(){
  if (!window.App || !App.renderMarkdown) return setTimeout(patchAppCites, 30);
  const origRM = App.renderMarkdown;
  App.renderMarkdown = function(target, text, sources){ return origRM(target, cleanCites(text), sources); };
  const origEn = App.enhance;
  if (origEn) App.enhance = function(root, sources, light){
    const r = origEn(root, sources, light);
    if (root && root.querySelectorAll) root.querySelectorAll('a.cite').forEach(a => a.classList.add('lz-redlink'));
    return r;
  };
}
patchAppCites();

})();
