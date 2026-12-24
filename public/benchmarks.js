/* Lokizenith AI — Benchmarks view (data: /benchmarks.json). Made by Lokiz Studios. */
(function(){
'use strict';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const HE = {
  'Benchmarks':'מבחני ביצועים',
  'View Benchmarks':'צפה במבחני הביצועים',
  'Vision 4.2 vs the best AI models':'Vision 4.2 מול מודלי ה-AI הטובים ביותר',
  'Back to Updates':'חזרה לעדכונים',
  'Real measured results. Vision 4.2 scored 10/20 live; competitor scores are published and from different suites, so the comparison is directional only.':'תוצאות מדודות אמיתיות. Vision 4.2 קיבל 10/20 בזמן אמת; ציוני המתחרים פורסמו וממבחנים שונים, ולכן ההשוואה כיוונית בלבד.',
  'Tested on':'נבדק ב־','Winner':'מנצח','WINNER':'מנצח','measured by us':'נמדד על ידינו','published':'פורסם',
  'Final ranking':'דירוג סופי','Speed':'מהירות','Speed leaderboard':'דירוג מהירות',
  'First text in':'טקסט ראשון תוך','Output speed':'מהירות פלט','tokens/s':'טוקנים/שנ׳','median':'חציון',
  'Sources':'מקורות','How we tested':'איך בדקנו','avg':'ממוצע','Also tested':'נבדק גם',
  'Knowledge':'ידע','Reasoning':'חשיבה','Math':'מתמטיקה','Coding':'קוד',
  'Language':'שפה','Instruction following':'ציות להוראות','Grade-school math':'מתמטיקה בסיסית',
  'Commonsense':'שכל ישר','Science questions':'שאלות מדע','Hebrew reading':'הבנת הנקרא בעברית',
  'questions':'שאלות','of':'מתוך','Loading benchmarks…':'טוען מבחנים…',
  'Could not load benchmarks.':'לא הצלחנו לטעון את המבחנים.',
  '1st':'מקום 1','2nd':'מקום 2','3rd':'מקום 3','4th':'מקום 4','5th':'מקום 5',
  'Total winner':'המנצח הכולל','not in overall ranking':'לא בדירוג הכולל',
  'Head-to-head':'ראש בראש','All':'הכול','Published competitor scores':'ציוני מתחרים שפורסמו',
  'Open':'פתח'
};
const isHe = () => (window.I18N && I18N.lang === 'he') || document.documentElement.lang === 'he';
const t = s => isHe() && HE[s] ? HE[s] : (window.I18N && !isHe() ? I18N.t(s) : s);
const PL = ['1st','2nd','3rd','4th','5th'];
const MEDAL = ['🥇','🥈','🥉','4','5'];
const MONO = {vision:'V',gpt:'G',claude:'C',grok:'X',gemini:'G'};
let cache = null;

async function load(){
  if (cache) return cache;
  const r = await fetch('/benchmarks.json?v=20261224vision42', {cache:'no-cache'});
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return (cache = await r.json());
}
function fmtDate(d){
  try { return new Date(d + 'T12:00:00').toLocaleDateString(isHe() ? 'he-IL' : (document.documentElement.lang || undefined), {day:'numeric', month:'long', year:'numeric'}); }
  catch(_){ return d; }
}
function isLight(){
  try{
    const c = getComputedStyle(document.body).backgroundColor || '';
    const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!m) return false;
    const l = (0.2126*m[1] + 0.7152*m[2] + 0.0722*m[3]) / 255;
    return l > 0.6;
  }catch(_){ return false; }
}
function logo(m){ return `<span class="bm-logo" style="--c:${esc(m.color)}" title="${esc(m.name)}">${esc(m.mono || MONO[m.id] || m.name[0])}</span>`; }
function tag(s){
  if (!s) return '';
  return s.kind === 'measured'
    ? `<span class="bm-tag m">${esc(t('measured by us'))} · n=${s.n}</span>`
    : `<span class="bm-tag p">${esc(t('published'))}<sup>[${(s.source ?? 0) + 1}]</sup></span>`;
}
function barMin(scores){
  const vals = Object.values(scores).map(s => s.score);
  const lo = Math.min(...vals);
  return Math.max(0, Math.floor((lo - 10) / 5) * 5);
}
function rowsHtml(scores, M){
  const ids = Object.keys(scores).sort((a, b) => scores[b].score - scores[a].score);
  const min = barMin(scores);
  const win = ids[0];
  return ids.map(id => {
    const m = M[id], s = scores[id], w = id === win;
    const pct = Math.max(6, (s.score - min) / (100 - min) * 100);
    return `<div class="bm-row${w ? ' win' : ''}${m.ours ? ' ours' : ''}">
      <div class="bm-id">${logo(m)}<span><b>${esc(m.name)}</b><small>${esc(m.vendor)}</small></span></div>
      <div class="bm-score"><b>${Number(s.score).toFixed(1)}%</b>${w ? `<span class="bm-badge">♔ ${esc(t('WINNER'))}</span>` : tag(s)}</div>
      <div class="bm-track"><i style="--w:${pct.toFixed(1)}%;--c:${esc(m.color)}"></i></div>
    </div>`;
  }).join('');
}
function benchCard(b, M){
  return `<article class="bm-card" data-cat="${esc(b.category)}">
    <header><span class="bm-ic">${b.icon}</span><div><h3>${esc(b.name)}</h3><p>${esc(t(b.category))} · ${esc(b.desc)}</p></div></header>
    <div class="bm-bars">${rowsHtml(b.scores, M)}</div>
    <footer>${esc(t('Winner'))}: <b>${esc(M[b.winner].name)}</b>
      · <a href="${esc(b.dataset)}" target="_blank" rel="noopener">dataset</a></footer>
  </article>`;
}
function speedBoard(d, M){
  const s = d.speed; if (!s || !s.ours) return '';
  const all = [{id:'vision', tps:s.ours.tps, kind:'measured', n:s.ours.requests}, ...(s.others || [])].sort((a, b) => b.tps - a.tps);
  const max = Math.max(...all.map(x => x.tps));
  const win = all[0].id;
  const kpis = [
    [t('First text in'), s.ours.ttftMedian + 's', `${t('median')} · Vision 4.2 · n=${s.ours.requests}`],
    [t('Output speed'), Math.round(s.ours.tps) + '', `${t('tokens/s')} · Vision 4.2`],
    [t('Winner'), M[win].name, t('not in overall ranking')]
  ];
  return `<section class="bm-speed" data-cat="Speed">
    <div class="bm-sec-h"><h3>⚡ ${esc(t('Speed leaderboard'))}</h3><small>${esc(t('not in overall ranking'))}</small></div>
    <div class="bm-kpis">${kpis.map(([a,b,c]) => `<div><span>${esc(a)}</span><b>${esc(b)}</b><small>${esc(c)}</small></div>`).join('')}</div>
    <div class="bm-bars">${all.map(x => {
      const m = M[x.id], w = x.id === win, pct = x.tps / max * 100;
      return `<div class="bm-row${w ? ' win' : ''}${m.ours ? ' ours' : ''}">
        <div class="bm-id">${logo(m)}<span><b>${esc(m.name)}</b><small>${esc(m.vendor)}</small></span></div>
        <div class="bm-score"><b>${Math.round(x.tps)}</b>${w ? `<span class="bm-badge">♔ ${esc(t('WINNER'))}</span>` : (x.kind === 'measured' ? `<span class="bm-tag m">${esc(t('measured by us'))} · n=${x.n}</span>` : `<span class="bm-tag p">${esc(t('published'))}<sup>[${x.source + 1}]</sup></span>`)}</div>
        <div class="bm-track"><i style="--w:${pct.toFixed(1)}%;--c:${esc(m.color)}"></i></div>
      </div>`;
    }).join('')}</div>
    <footer style="margin-top:12px;font-size:.78rem;color:var(--muted,#8fb8a5)" dir="auto">${esc(s.ours.note || '')}. ${esc(s.caveat || '')}</footer>
  </section>`;
}
function extraGrid(list){
  if (!list || !list.length) return '';
  return `<section data-cat-wrap="extra"><div class="bm-sec-h"><h3>${esc(t('Also tested'))}</h3><small>${esc(t('not in overall ranking'))}</small></div>
    <div class="bm-extra">${list.map(x => `<article data-cat="${esc(x.category)}"><span class="bm-ic">${x.icon}</span><h4>${esc(x.name)}</h4><b class="value">${Number(x.score).toFixed(1)}%</b><small dir="auto">${esc(t(x.category))} · n=${x.n} ${esc(t('of'))} ${x.full}${x.note ? ' · ' + esc(x.note) : ''}</small></article>`).join('')}</div></section>`;
}
function podium(d, M){
  const r = d.ranking, a = d.average;
  const order = [1, 0, 2].filter(i => r[i]);
  return `<section class="bm-final" data-cat="Ranking"><h3>🏆 ${esc(t('Final ranking'))}</h3>
    <div class="bm-podium">${order.map(i => { const m = M[r[i]]; return `<div class="bm-step p${i + 1}${m.ours ? ' ours' : ''}" style="--c:${m.color}">${logo(m)}<b>${esc(m.name)}</b><span class="who">${esc(m.vendor)}</span><span class="avg">${a[r[i]].toFixed(1)}%</span><div class="bm-block">${i + 1}</div></div>`; }).join('')}</div>
    <ol class="bm-list">${r.map((id, i) => { const m = M[id]; return `<li class="${m.ours ? 'ours' : ''}${i === 0 ? ' top' : ''}" style="--c:${m.color}">
      <span class="bm-pl">${MEDAL[i]}</span>
      <span class="bm-ln"><b>${esc(m.name)}</b><small>${esc(m.vendor)}${i === 0 ? ' · ' + esc(t('Total winner')) : ''}</small></span>
      <span class="bm-av">${a[id].toFixed(2)}%<small>${esc(t('avg'))} · ${esc(t(PL[i]))}</small></span>
    </li>`; }).join('')}</ol>
    <p class="bm-method" dir="auto">${esc(d.method)}</p></section>`;
}
function catsOf(d){
  const set = new Set(['All']);
  (d.benchmarks || []).forEach(b => set.add(b.category));
  if (d.speed) set.add('Speed');
  (d.extra || []).forEach(x => set.add(x.category));
  return [...set];
}
function filterTo(root, cat){
  root.querySelectorAll('.bm-filters button').forEach(b => b.classList.toggle('on', b.dataset.cat === cat));
  const showAll = cat === 'All';
  root.querySelectorAll('[data-cat]').forEach(el => {
    const on = showAll || el.dataset.cat === cat;
    el.hidden = !on;
  });
  root.querySelectorAll('[data-cat-wrap]').forEach(sec => {
    const kids = [...sec.querySelectorAll('[data-cat]')];
    sec.hidden = kids.length > 0 && kids.every(k => k.hidden);
  });
}

function visionBanner(d){
  const vp = d.visionPreview; if (!vp) return '';
  return `<section class="bm-vision" style="border:1px solid #35507a;border-radius:18px;padding:18px;margin:16px 0;background:linear-gradient(135deg,rgba(53,80,122,.25),rgba(0,255,156,.08))">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><h3 style="margin:0">👁 ${esc(vp.name)}</h3><span style="background:#2b3550;color:#b9ccff;border-radius:6px;padding:2px 8px;font-size:.78rem">${esc(vp.tag)}</span></div>
    <p style="margin:10px 0">${esc(vp.status)}</p>
    ${vp.categories ? `<table style="border-collapse:collapse;margin:10px 0">${vp.categories.map(c=>`<tr><td style="padding:6px 14px 6px 0">${esc(c.name)}</td><td style="padding:6px 14px">${c.passed}/${c.tasks}</td><td style="padding:6px 0"><b>${c.score}%</b></td></tr>`).join('')}<tr><td style="padding:6px 14px 6px 0"><b>Total</b></td><td style="padding:6px 14px"><b>${vp.total.passed}/${vp.total.tasks}</b></td><td style="padding:6px 0"><b>${vp.total.score}%</b></td></tr></table>` : ''}
    <ul style="margin:6px 0;padding-inline-start:20px">${vp.focus.map(f=>`<li>${esc(f)}</li>`).join('')}</ul>
    ${vp.publicComparison ? `<h4 style="margin:14px 0 6px">Public comparison (directional)</h4><p style="margin:4px 0">${esc(vp.publicComparison.note)}</p><ol style="margin:6px 0;padding-inline-start:20px">${vp.publicComparison.ranking.map(r=>`<li>${esc(r)}</li>`).join('')}</ol><table style="border-collapse:collapse;margin:8px 0">${vp.publicComparison.scores.map(x=>`<tr><td style="padding:5px 14px 5px 0">${esc(x.model)}</td><td style="padding:5px 14px"><b>${esc(x.mmluPro != null ? x.mmluPro + '% MMLU-Pro' : x.ownTasks)}</b></td><td style="padding:5px 0;opacity:.75">${esc(x.source)}</td></tr>`).join('')}</table>` : ''}
    <p style="opacity:.75;font-size:.86rem;margin:8px 0 0">${esc(vp.method)}</p></section>`;
}
async function render(el, opts = {}){
  if (!el) return;
  el.innerHTML = `<div class="bm-loading">${esc(t('Loading benchmarks…'))}</div>`;
  let d; try { d = await load(); } catch(e){ el.innerHTML = `<div class="bm-loading">${esc(t('Could not load benchmarks.'))}</div>`; return; }
  const M = Object.fromEntries(d.models.map(m => [m.id, m]));
  const cats = catsOf(d);
  const back = opts.onBack ? `<button type="button" class="bm-back" id="bmBack">← ${esc(t('Back to Updates'))}</button>` : '';
  el.innerHTML = `${back}<div class="bm-page${isLight() ? '" data-scheme="light' : ''}">
    <div class="bm-hero">
      <div class="bm-hero-copy">
        <h2>${esc(t(d.heroTitle || 'Vision 4.2 vs the best AI models'))}</h2>
        <p>${esc(t(d.heroSub || 'Real measured results. Vision 4.2 scored 10/20 live.'))}</p>
        <span class="bm-date">🗓 ${esc(t('Tested on'))} ${esc(fmtDate(d.testedOn))}</span>
      </div>
      <div class="bm-hi">${(d.highlights || []).map(h => `<article><span>${esc(t(h.label))}</span><b>${esc(h.value)}</b><small dir="auto">${esc(t(h.sub) === h.sub ? h.sub : t(h.sub))}</small></article>`).join('')}</div>
    </div>
    ${visionBanner(d)}
    <div class="bm-filters" role="tablist">${cats.map((c, i) => `<button type="button" role="tab" data-cat="${esc(c)}" class="${i === 0 ? 'on' : ''}">${esc(t(c))}</button>`).join('')}</div>
    ${speedBoard(d, M)}
    <section data-cat-wrap="h2h"><div class="bm-sec-h"><h3>${esc(t('Head-to-head'))}</h3><small>${esc(t('Published competitor scores'))}</small></div>
      <div class="bm-grid">${d.benchmarks.map(b => benchCard(b, M)).join('')}</div></section>
    ${extraGrid(d.extra)}
    ${podium(d, M)}
    <details class="bm-notes"><summary>${esc(t('How we tested'))}</summary><ul>${d.notes.map(n => `<li dir="auto">${esc(n)}</li>`).join('')}</ul></details>
    <details class="bm-sources"><summary>${esc(t('Sources'))}</summary><ol>${d.sources.map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a></li>`).join('')}</ol></details>
  </div>`;
  el.querySelectorAll('.bm-filters button').forEach(btn => btn.onclick = () => filterTo(el, btn.dataset.cat));
  const backBtn = el.querySelector('#bmBack');
  if (backBtn && opts.onBack) backBtn.onclick = opts.onBack;
}
window.LZBench = {render, load};
})();
