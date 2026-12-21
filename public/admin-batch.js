/* Admin v2 extension pages (BUI-5, 2026-11-26): API Calls log + per-plan Limits.
 * Plugs into admin-v2.js through window.LZAdminExt (render functions get admin helpers). */
(function(){
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const C = { q: '', source: 'all', status: 'all', items: [], stats: null, matched: 0, total: 0, timer: null, live: true };
  const L = { cfg: null, metrics: [], tiers: [], dirty: false, tier: 'free', group: 'all' };
  const TIER_LABEL = { guest: 'Guest', free: 'Free', pro: 'Pro', ultimate: 'Ultimate' };
  const SRC_LABEL = { api: 'Developer API', app: 'In-app' };
  const shortEp = (e) => String(e || '').replace(/^\/api\//, '/').replace(/^\/v1\//, '/v1/');
  const ms = (n) => n == null ? '—' : n < 1000 ? n + ' ms' : (n / 1000).toFixed(n < 10000 ? 2 : 1) + ' s';
  const k = (n) => { n = Number(n) || 0; return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n); };

  /* ---------------- API Calls ---------------- */
  async function renderCalls(v, h){
    const { esc, svg } = h;
    v.innerHTML = `
      <div class="a2-grid" id="acKpis">${'<div class="a2-kpi skel"></div>'.repeat(4)}</div>
      <div class="a2-tools ac-tools">
        <label class="a2-search">${svg('<path d="M15.5 14h-.8l-.3-.3A6.5 6.5 0 1 0 14 15.5l.3.3v.8l5 5 1.5-1.5zm-6 0a4.5 4.5 0 1 1 4.5-4.5A4.5 4.5 0 0 1 9.5 14z"/>', 18)}<input id="acQ" type="search" placeholder="Search prompt, answer, user or endpoint" value="${esc(C.q)}" dir="auto"></label>
      </div>
      <div class="a2-filters">
        <div class="a2-seg" data-f="source">${['all', 'api', 'app'].map((x) => `<button type="button" data-v="${x}" class="${C.source === x ? 'on' : ''}">${x === 'all' ? 'All sources' : SRC_LABEL[x]}</button>`).join('')}</div>
        <div class="a2-seg" data-f="status">${['all', 'ok', 'error'].map((x) => `<button type="button" data-v="${x}" class="${C.status === x ? 'on' : ''}">${x === 'all' ? 'Any status' : x === 'ok' ? 'Success' : 'Errors'}</button>`).join('')}</div>
        <button type="button" class="a2-btn sm ghost ac-live ${C.live ? 'on' : ''}" id="acLive"><i></i>${C.live ? 'Live' : 'Paused'}</button>
      </div>
      <div class="ac-meta a2-mute" id="acMeta"></div>
      <div class="a2-list ac-list" id="acList">${'<div class="a2-skel"><span></span><div><i></i><i></i></div></div>'.repeat(5)}</div>`;
    let t = null;
    $('#acQ', v).oninput = (e) => { C.q = e.target.value; clearTimeout(t); t = setTimeout(() => loadCalls(v, h), 220); };
    $$('.a2-seg[data-f]', v).forEach((seg) => seg.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      C[seg.dataset.f] = b.dataset.v; $$('button', seg).forEach((x) => x.classList.toggle('on', x === b)); loadCalls(v, h);
    });
    $('#acLive', v).onclick = (e) => { C.live = !C.live; e.currentTarget.classList.toggle('on', C.live); e.currentTarget.lastChild.textContent = C.live ? 'Live' : 'Paused'; };
    $('#acList', v).onclick = (e) => { const row = e.target.closest('[data-call]'); if (row) openCall(row.dataset.call, h); };
    clearInterval(C.timer);
    C.timer = setInterval(() => {
      const st = window.LZAdmin2 && window.LZAdmin2._state;
      if (!st || !st.open || st.tab !== 'calls') { clearInterval(C.timer); return; }
      if (C.live && !document.hidden) loadCalls(v, h, true);
    }, 6000);
    loadCalls(v, h);
  }
  async function loadCalls(v, h, quiet){
    const { esc, api } = h;
    const qs = new URLSearchParams({ q: C.q, source: C.source, status: C.status, limit: '150' });
    let j; try { j = await api('/api/admin2/api-calls?' + qs); } catch (e) { if (!quiet) $('#acList', v).innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; return; }
    const st = window.LZAdmin2._state; if (st.tab !== 'calls') return;
    C.items = j.items || []; C.stats = j.stats; C.matched = j.matched; C.total = j.total;
    const s = j.stats || {};
    const kp = $('#acKpis', v);
    if (kp) kp.innerHTML = [
      ['Calls, 24h', k(s.calls), `${k(s.api)} API · ${k(s.app)} in-app`, 'acc'],
      ['Errors, 24h', k(s.errors), s.calls ? Math.round((s.errors / s.calls) * 100) + '% of calls' : '—', s.errors ? 'bad' : 'ok'],
      ['Tokens, 24h', k((s.tokensIn || 0) + (s.tokensOut || 0)), `${k(s.tokensIn)} in · ${k(s.tokensOut)} out`, ''],
      ['Avg latency', ms(s.avgLatencyMs), `${s.users || 0} users`, ''],
    ].map(([a, b, c, tone]) => `<div class="a2-kpi ${tone}"><small>${a}</small><b>${b}</b><span>${c}</span></div>`).join('');
    $('#acMeta', v).textContent = `${C.matched} matching · showing ${C.items.length} · ${C.total} kept in memory (older calls are saved for 7 days)`;
    const list = $('#acList', v);
    list.innerHTML = C.items.map((e) => `
      <button type="button" class="ac-row ${e.ok ? '' : 'err'}" data-call="${esc(e.id)}">
        <span class="ac-st ${e.ok ? 'ok' : 'bad'}" title="HTTP ${e.status}">${e.ok ? '' : e.status}</span>
        <span class="ac-main">
          <span class="ac-l1"><b dir="ltr">@${esc(e.username || 'guest')}</b><span class="ac-src ac-src-${e.source}">${e.source === 'api' ? 'API' : 'App'}</span><span class="ac-model">${esc(e.model)}</span><span class="ac-time">${esc(h.ago(e.ts))}</span></span>
          <span class="ac-ep" dir="ltr">${esc(shortEp(e.endpoint))}</span>
          <span class="ac-p" dir="auto">${esc(e.prompt || '—')}</span>
          <span class="ac-a" dir="auto">${esc(e.answer || (e.ok ? '' : e.error || 'error'))}</span>
        </span>
        <span class="ac-side"><b>${ms(e.latencyMs)}</b><small>${k(e.tokensIn)}→${k(e.tokensOut)}</small></span>
      </button>`).join('') || `<div class="a2-empty">No calls yet${C.q || C.source !== 'all' || C.status !== 'all' ? ' for these filters' : ''}.</div>`;
  }
  async function openCall(id, h){
    const { esc, api, openSheet, fmtDate, toast } = h;
    openSheet('<div class="a2-skel"><span></span><div><i></i><i></i></div></div>'.repeat(3));
    let e; try { e = (await api('/api/admin2/api-calls/' + encodeURIComponent(id))).call; } catch (err) { openSheet(`<div class="a2-empty">${esc(err.message)}</div>`); return; }
    const row = (a, b) => `<div><small>${a}</small><b>${b}</b></div>`;
    openSheet(`
      <div class="a2-sheet-h ac-dh"><div><h3>${e.ok ? '✅' : '⚠️'} ${esc(e.model)}</h3><div class="a2-mute" dir="ltr">${esc(e.endpoint)} · HTTP ${e.status}</div></div></div>
      <div class="a2-mini ac-dgrid">
        ${row('User', '@' + esc(e.username || 'guest'))}${row('Plan', esc(e.plan || '—'))}${row('Source', e.source === 'api' ? 'Developer API' : 'In-app')}
        ${row('Time', esc(fmtDate(e.ts)))}${row('Latency', ms(e.latencyMs))}${row('First token', ms(e.ttftMs))}
        ${row('Tokens in', (Number(e.tokensIn) || 0).toLocaleString())}${row('Tokens out', (Number(e.tokensOut) || 0).toLocaleString())}${row('Status', e.ok ? 'Success' : 'Error')}
      </div>
      ${e.error ? `<div class="a2-card ac-errbox"><b>Error</b><div dir="auto">${esc(e.error)}</div></div>` : ''}
      <div class="ac-block"><div class="ac-bh"><b>Prompt</b><button type="button" class="a2-btn sm ghost" data-copy="p">Copy</button></div><pre class="ac-pre" dir="auto">${esc(e.prompt || '—')}</pre></div>
      ${e.error && (!e.answer || String(e.answer).trim() === String(e.error).trim()) ? '' : `<div class="ac-block"><div class="ac-bh"><b>Answer</b><button type="button" class="a2-btn sm ghost" data-copy="a">Copy</button></div><pre class="ac-pre ans" dir="auto">${esc(e.answer || '—')}</pre></div>`}
      <div class="a2-mute ac-note">Prompts are kept up to 3,000 characters and answers up to 6,000. Images and files are not stored.</div>`);
    const body = $('#a2SheetBody');
    $$('[data-copy]', body).forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy === 'p' ? e.prompt : e.answer); toast('Copied'); } catch (_) { toast('Copy failed', true); } });
  }

  /* ---------------- Limits ---------------- */
  async function renderLimits(v, h){
    const { esc, api } = h;
    v.innerHTML = '<div class="a2-skel"><span></span><div><i></i><i></i></div></div>'.repeat(4);
    try { const j = await api('/api/admin2/limits'); L.cfg = j.config; L.metrics = j.metrics; L.tiers = j.tiers; L.dirty = false; }
    catch (e) { v.innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; return; }
    paintLimits(v, h);
  }
  function paintLimits(v, h){
    const { esc } = h;
    const cfg = L.cfg; const groups = [...new Set(L.metrics.map((m) => m.group))];
    const setCount = (t) => Object.keys(cfg.tiers[t] || {}).length;
    const metrics = L.metrics.filter((m) => L.group === 'all' || m.group === L.group);
    v.innerHTML = `
      <div class="a2-card lm-head"><div class="a2-card-h"><div><b>Plan limits</b><div class="a2-mute">Set a number to cap it for that plan. Leave empty for no extra limit (the normal plan rules still apply). Admins are never limited. Daily limits reset at 00:00 UTC.</div></div>
        <label class="a2-switch" title="Limits on"><input type="checkbox" id="lmOn" ${cfg.enabled ? 'checked' : ''}><span></span></label></div>
        ${cfg.updatedAt ? `<div class="a2-mute lm-upd">Last saved ${esc(h.fmtDate(cfg.updatedAt))}${cfg.updatedBy ? ' by @' + esc(cfg.updatedBy) : ''}</div>` : ''}</div>
      <div class="lm-tiers" role="tablist">${L.tiers.map((t) => `<button type="button" role="tab" class="lm-tier t-${t} ${L.tier === t ? 'on' : ''}" data-tier="${t}"><b>${TIER_LABEL[t] || t}</b><small>${setCount(t) ? setCount(t) + ' set' : 'no limits'}</small></button>`).join('')}</div>
      <div class="a2-filters"><div class="a2-seg" id="lmGroups">${['all', ...groups].map((g) => `<button type="button" data-g="${esc(g)}" class="${L.group === g ? 'on' : ''}">${g === 'all' ? 'Everything' : esc(g)}</button>`).join('')}</div></div>
      <div class="lm-grid">${metrics.map((m) => {
        const val = cfg.tiers[L.tier] && cfg.tiers[L.tier][m.id];
        return `<label class="lm-item ${val != null ? 'set' : ''}"><span class="lm-l"><b>${esc(m.label)}</b><small>${esc(m.unit)}${m.period === 'day' ? ' · per day' : m.period === 'month' ? ' · per month' : ''}</small></span>
          <span class="lm-in"><input class="a2-in" type="number" inputmode="numeric" min="0" step="1" placeholder="No limit" data-m="${esc(m.id)}" value="${val != null ? val : ''}"><button type="button" class="lm-x" data-clear="${esc(m.id)}" aria-label="Clear" ${val != null ? '' : 'hidden'}>✕</button></span></label>`;
      }).join('')}</div>
      <div class="lm-compare a2-card"><div class="a2-card-h"><b>All plans at a glance</b></div><div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Limit</th>${L.tiers.map((t) => `<th>${TIER_LABEL[t] || t}</th>`).join('')}</tr></thead><tbody>
        ${L.metrics.filter((m) => L.tiers.some((t) => cfg.tiers[t] && cfg.tiers[t][m.id] != null)).map((m) => `<tr><td>${esc(m.label)}</td>${L.tiers.map((t) => { const x = cfg.tiers[t] && cfg.tiers[t][m.id]; return `<td>${x != null ? Number(x).toLocaleString() : '<span class="a2-mute">—</span>'}</td>`; }).join('')}</tr>`).join('') || `<tr><td colspan="${L.tiers.length + 1}" class="a2-mute">No limits set yet.</td></tr>`}
      </tbody></table></div></div>
      <div class="lm-bar ${L.dirty ? 'show' : ''}" id="lmBar"><span>Unsaved changes</span><button type="button" class="a2-btn sm ghost" id="lmUndo">Undo</button><button type="button" class="a2-btn sm pri" id="lmSave">Save limits</button></div>`;
    const markDirty = () => { L.dirty = true; $('#lmBar', v).classList.add('show'); };
    $$('.lm-tier', v).forEach((b) => b.onclick = () => { L.tier = b.dataset.tier; paintLimits(v, h); });
    $('#lmGroups', v).onclick = (e) => { const b = e.target.closest('[data-g]'); if (!b) return; L.group = b.dataset.g; paintLimits(v, h); };
    $('#lmOn', v).onchange = (e) => { cfg.enabled = e.target.checked; markDirty(); };
    $$('[data-m]', v).forEach((inp) => inp.oninput = () => {
      const t = cfg.tiers[L.tier] || (cfg.tiers[L.tier] = {});
      const raw = inp.value.trim();
      if (raw === '') delete t[inp.dataset.m]; else t[inp.dataset.m] = Math.max(0, Math.floor(Number(raw) || 0));
      inp.closest('.lm-item').classList.toggle('set', raw !== '');
      const x = inp.parentElement.querySelector('.lm-x'); if (x) x.hidden = raw === '';
      markDirty();
    });
    $$('[data-clear]', v).forEach((b) => b.onclick = (e) => { e.preventDefault(); const inp = b.parentElement.querySelector('input'); inp.value = ''; inp.dispatchEvent(new Event('input')); });
    $('#lmUndo', v).onclick = () => renderLimits(v, h);
    $('#lmSave', v).onclick = async (e) => {
      const r = await h.act(e.currentTarget, () => h.post('/api/admin2/limits', { config: cfg }), 'Limits saved');
      if (r) { L.cfg = r.config; L.dirty = false; paintLimits(v, h); }
    };
  }

  window.LZAdminExt = Object.assign(window.LZAdminExt || {}, { calls: renderCalls, limits: renderLimits });
})();
