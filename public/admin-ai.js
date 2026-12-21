/* Admin v2 pages (BUI-11, 2026-11-26): "AI Providers" live status + "Knowledge" updates.
 * Plugs into admin-v2.js through window.LZAdminExt. */
(function(){
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const P = { data: null, offset: 0, poll: null, tick: null, live: true, filter: 'all', probes: {} };
  const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const clock = (t) => t ? new Date(t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'}) : '—';
  const ago = (t) => { if (!t) return '—'; const s = Math.round((Date.now() - t) / 1000); return s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : Math.round(s / 3600) + 'h ago'; };
  const ST = { ok: ['ok', 'Healthy'], retrying: ['ok', 'Recovered'], partial: ['warn', 'Some keys cooling'], down: ['bad', 'Cooling down'], empty: ['warn', 'No keys'] };
  const isActive = (tab) => { const st = window.LZAdmin2 && window.LZAdmin2._state; return st && st.open && st.tab === tab; };

  /* ---------------- AI Providers ---------------- */
  function renderProviders(v, h){
    v.innerHTML = `
      <div class="a2-grid" id="apKpis">${'<div class="a2-kpi skel"></div>'.repeat(4)}</div>
      <div class="a2-tools ap-tools">
        <div class="a2-seg" id="apFilter">${[['all', 'All'], ['down', 'Cooling'], ['ok', 'Healthy']].map(([k, l]) => `<button type="button" data-v="${k}" class="${P.filter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <button type="button" class="a2-btn sm ghost ac-live ${P.live ? 'on' : ''}" id="apLive"><i></i>${P.live ? 'Live' : 'Paused'}</button>
        <span class="a2-spacer" style="flex:1"></span>
        <button type="button" class="a2-btn sm" id="apResetAll">Retry all now</button>
      </div>
      <div class="a2-mute ap-note">Chains switch to the next model only on a detected error (HTTP error, 402/429/5xx, connection error, empty first chunk, stream error event) or a hard timeout. A failed model cools for <b id="apCd">6:00</b>, then it is retried automatically.</div>
      <div id="apList"><div class="a2-skel" style="height:120px;border-radius:20px"></div></div>
      <div class="a2-card ap-events"><div class="a2-card-h"><b>Recent failovers</b><span class="a2-mute" id="apSw"></span></div><div id="apEvents" class="ap-ev-list"></div></div>`;
    $('#apLive', v).onclick = (e) => { P.live = !P.live; e.currentTarget.classList.toggle('on', P.live); e.currentTarget.lastChild.textContent = P.live ? 'Live' : 'Paused'; };
    $('#apFilter', v).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; P.filter = b.dataset.v; $$('#apFilter button', v).forEach((x) => x.classList.toggle('on', x === b)); paint(v, h); };
    $('#apResetAll', v).onclick = async (e) => { const r = await h.act(e.currentTarget, () => h.post('/api/admin2/ai-providers/reset', {}), 'All cooldowns cleared'); if (r) setData(r, v, h); };
    v.onclick = async (e) => {
      const add = e.target.closest('[data-addkey]');
      if (add) {
        const box = add.closest('.ap-keysbox');
        const inp = box && box.querySelector('.ap-keyin');
        const key = inp ? inp.value.trim() : '';
        if (!key) return h.toast('Paste a key first', true);
        const r = await h.act(add, () => h.post('/api/admin2/ai-providers/keys', {provider: add.dataset.addkey, key}));
        if (r) { if (inp) inp.value = ''; setData(r, v, h); }
        return;
      }
      const b = e.target.closest('[data-ap]'); if (!b) return;
      const [act, prov, model, keyId] = [b.dataset.ap, b.dataset.p, b.dataset.m, b.dataset.k];
      if (act === 'reset') { const r = await h.act(b, () => h.post('/api/admin2/ai-providers/reset', {id: prov + '|' + model}), 'Will retry now'); if (r) setData(r, v, h); }
      if (act === 'probe') {
        const body = {provider: prov}; if (model) body.model = model; if (keyId) body.keyId = keyId;
        const r = await h.act(b, () => h.post('/api/admin2/ai-providers/probe', body));
        if (r) {
          (r.results || []).forEach((q) => { P.probes[prov + '|' + q.keyId] = q; });
          setData(r, v, h);
          const x = (r.results || []).map((q) => `••••${q.last4}: ${q.label}${q.ok ? '' : (q.reason ? ' · ' + q.reason : '')} (${q.ms} ms)`).join(' · ');
          h.toast(x || 'Tested', r.results && r.results.some((q) => !q.ok));
        }
      }
      if (act === 'delkey') {
        if (!(await h.confirmBox({title: 'Remove this key?', body: 'It is dropped from the live rotation. Environment keys are not removed here.', danger: true, okLabel: 'Remove'}))) return;
        const r = await h.act(b, () => h.post('/api/admin2/ai-providers/keys/delete', {provider: prov, id: keyId}), 'Key removed');
        if (r) setData(r, v, h);
      }
    };
    clearInterval(P.poll); clearInterval(P.tick);
    P.poll = setInterval(() => { if (!isActive('providers')) { clearInterval(P.poll); return; } if (P.live && !document.hidden) load(v, h, true); }, 3000);
    P.tick = setInterval(() => { if (!isActive('providers')) { clearInterval(P.tick); return; } tickCountdowns(v); }, 1000);
    load(v, h);
  }
  async function load(v, h, quiet){
    try { setData(await h.api('/api/admin2/ai-providers'), v, h); }
    catch (e) { if (!quiet) $('#apList', v).innerHTML = `<div class="a2-empty">${h.esc(e.message)}</div>`; }
  }
  function setData(d, v, h){ P.data = d; P.offset = Date.now() - d.now; if (isActive('providers')) paint(v, h); }
  const serverNow = () => Date.now() - P.offset;
  function tickCountdowns(v){
    $$('[data-retry]', v).forEach((el) => {
      const left = Number(el.dataset.retry) - serverNow();
      if (left <= 0) { el.textContent = 'retrying now'; el.closest('.ap-row')?.classList.add('ap-due'); }
      else el.textContent = 'retry in ' + mmss(left);
    });
  }

  function probeChip(prov, keyId){
    const q = P.probes[prov + '|' + keyId]; if (!q) return '';
    const tone = q.ok ? 'ok' : (q.status === 402 || q.status === 429 ? 'warn' : 'bad');
    return `<span class="ap-res ${tone}">${escSafe(q.label)} · ${q.ms} ms</span>`;
  }
  function escSafe(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function keysBox(vp, h){
    const { esc } = h;
    const rows = (vp.keys || []).map((k) => `
      <div class="ap-krow">
        <code class="ap-mask" dir="ltr" title="Only the last 4 characters are shown">••••${esc(k.last4)}</code>
        <span class="a2-chip ${k.source === 'admin' ? 'on' : ''}">${k.source === 'admin' ? 'saved' : 'env'}</span>
        ${probeChip(vp.id, k.id)}
        <span class="ap-kacts">
          <button type="button" class="a2-btn sm ghost" data-ap="probe" data-p="${esc(vp.id)}" data-m="${esc(vp.testModel || '')}" data-k="${esc(k.id)}">Test</button>
          ${k.source === 'admin' ? `<button type="button" class="a2-btn sm danger" data-ap="delkey" data-p="${esc(vp.id)}" data-k="${esc(k.id)}">Remove</button>` : ''}
        </span>
      </div>`).join('') || '<div class="a2-mute ap-knone">No keys yet. Add one below or set it in the server env.</div>';
    return `<div class="ap-keysbox">
      <div class="ap-kh"><b>API keys</b><span class="a2-mute">Only the last 4 characters are shown. Saved keys go into the live rotation immediately and are used before env keys.</span></div>
      ${rows}
      <div class="ap-kadd">
        <input class="a2-in ap-keyin" type="password" autocomplete="off" spellcheck="false" placeholder="Paste a new API key" aria-label="New API key for ${esc(vp.name)}">
        <button type="button" class="a2-btn sm pri" data-addkey="${esc(vp.id)}">Add key</button>
        ${(vp.keys || []).length ? `<button type="button" class="a2-btn sm ghost" data-ap="probe" data-p="${esc(vp.id)}" data-m="${esc(vp.testModel || '')}">Test all</button>` : ''}
      </div>
    </div>`;
  }

  function paint(v, h){
    const d = P.data; if (!d) return; const { esc } = h;
    const cd = $('#apCd', v); if (cd) cd.textContent = mmss(d.cooldownMs);
    const models = d.providers.flatMap((p) => p.models);
    const down = models.filter((m) => m.status === 'down').length;
    const part = models.filter((m) => m.status === 'partial').length;
    const s = d.switchStats || {};
    $('#apKpis', v).innerHTML = [
      ['Providers', d.providers.length, `${models.length} models`, 'acc'],
      ['Healthy models', models.length - down - part, part ? part + ' partly cooling' : 'all keys hot', down ? '' : 'ok'],
      ['Cooling down', down, down ? 'auto-retry after ' + mmss(d.cooldownMs) : 'none right now', down ? 'bad' : 'ok'],
      ['Failover switch', s.p50 == null ? '—' : s.p50 + ' ms', s.n ? `p95 ${s.p95} ms · max ${s.max} ms · ${s.n} switches` : 'no switches yet', s.p95 != null && s.p95 > 200 ? 'warn' : 'ok'],
    ].map(([a, b, c, tone]) => `<div class="a2-kpi ${tone}"><small>${a}</small><b>${b}</b><span>${c}</span></div>`).join('');
    const want = (m) => P.filter === 'all' || (P.filter === 'down' ? (m.status === 'down' || m.status === 'partial') : (m.status === 'ok' || m.status === 'retrying'));
    const vaultOf = (id) => (d.vault || []).find((x) => x.id === id);
    const providerById = Object.fromEntries((d.providers || []).map((p) => [p.id, p]));
    const order = (d.vault && d.vault.length) ? d.vault.map((v) => v.id) : d.providers.map((p) => p.id);
    const cards = order.map((id) => {
      const p = providerById[id] || { id, name: (vaultOf(id) || {}).name || id, keys: (vaultOf(id)?.keys || []).length, status: (vaultOf(id)?.keys || []).length ? 'ok' : 'empty', models: [] };
      const vp = vaultOf(id);
      const rows = (p.models || []).filter(want);
      if (P.filter !== 'all' && !rows.length && !(P.filter === 'ok' && (vp && vp.keys && vp.keys.length))) return '';
      const pst = ST[p.status === 'ok' ? 'ok' : p.status === 'down' ? 'down' : p.status === 'empty' ? 'empty' : 'partial'] || ST.ok;
      const nkeys = vp ? vp.keys.length : p.keys;
      return `<div class="a2-card ap-card"><div class="a2-card-h"><div class="ap-ph"><span class="ap-dot ${pst[0]}"></span><b>${esc(p.name)}</b><span class="a2-mute">${nkeys} key${nkeys === 1 ? '' : 's'}</span>${p.id === 'gemini' ? '<span class="ap-chain">Gemini chain → Stark</span>' : p.id === 'huggingface' ? '<span class="ap-chain">Video</span>' : ''}</div><span class="ap-pst ${pst[0]}">${pst[1]}</span></div>
        ${vp ? keysBox(vp, h) : ''}
        <div class="ap-rows">${rows.map((m) => {
          const st = ST[m.status] || ST.ok;
          return `<div class="ap-row ${st[0]}">
            <span class="ap-dot ${st[0]}" title="${st[1]}"></span>
            <div class="ap-main">
              <div class="ap-l1">${m.chainPos ? `<span class="ap-pos">${m.chainPos}</span>` : ''}<b>${esc(m.label)}</b>${m.label !== m.model ? `<code>${esc(m.model)}</code>` : ''}<span class="ap-keys">${m.hotKeys}/${m.keys} keys hot</span></div>
              ${m.status === 'down' || m.status === 'partial'
                ? `<div class="ap-l2"><span class="ap-cd" data-retry="${m.retryAt}">retry in ${mmss(m.remainingMs)}</span><span class="a2-mute">next retry ${clock(m.retryAt)}</span></div>`
                : `<div class="ap-l2"><span class="a2-mute">${m.lastOkAt ? 'last success ' + ago(m.lastOkAt) + (m.lastLatencyMs ? ' · ' + m.lastLatencyMs + ' ms' : '') : 'not used yet'}</span></div>`}
              ${m.lastError ? `<div class="ap-err" title="${esc(m.lastError)}"><b>Last error</b> ${esc(m.lastError)} <span class="a2-mute">· ${ago(m.lastErrorAt)}</span></div>` : ''}
            </div>
            <div class="ap-acts"><button class="a2-btn sm ghost" data-ap="probe" data-p="${esc(p.id)}" data-m="${esc(m.model)}">Test</button>${m.status === 'down' || m.status === 'partial' ? `<button class="a2-btn sm" data-ap="reset" data-p="${esc(p.id)}" data-m="${esc(m.model)}">Retry now</button>` : ''}</div>
          </div>`;
        }).join('')}</div></div>`;
    }).join('');
    $('#apList', v).innerHTML = cards || '<div class="a2-empty">Nothing matches this filter.</div>';
    $('#apSw', v).textContent = s.n ? `detect→switch p50 ${s.p50} ms · p95 ${s.p95} ms` : '';
    $('#apEvents', v).innerHTML = (d.events || []).slice(0, 14).map((e) => `<div class="ap-ev"><span class="a2-mute">${clock(e.at)}</span><span class="ap-evc">${esc(e.chain)}</span><span class="ap-evm"><code>${esc(e.from)}</code> → <code>${esc(e.to)}</code></span><span class="ap-evr">${esc(e.reason)}</span><span class="ap-evt">${e.detectMs} ms detect · ${e.switchMs} ms switch</span></div>`).join('') || '<div class="a2-mute">No failovers yet.</div>';
    tickCountdowns(v);
  }

  /* ---------------- Knowledge updates ---------------- */
  async function renderKnowledge(v, h){
    const { esc } = h;
    v.innerHTML = `
      <div class="a2-card"><div class="a2-card-h"><b>Add a knowledge update</b><span class="a2-mute">Injected into every chat with today's date</span></div>
        <textarea class="a2-in kn-in" id="knText" rows="3" maxlength="500" placeholder="e.g. As of January 2027, the CEO of Example Corp is Jane Doe."></textarea>
        <div class="a2-row end"><span class="a2-mute" style="margin-right:auto">Time-sensitive questions also trigger a live web search automatically.</span><button class="a2-btn pri" id="knAdd">Add update</button></div></div>
      <div id="knList"><div class="a2-skel" style="height:80px;border-radius:20px"></div></div>
      <div class="a2-card"><div class="a2-card-h"><b>What the models see</b><span class="a2-mute">System prompt block</span></div><pre class="kn-pre" id="knPrev"></pre></div>`;
    const paintK = (j) => {
      $('#knList', v).innerHTML = (j.items || []).length ? `<div class="a2-card"><div class="a2-card-h"><b>Knowledge updates</b><span class="a2-mute">${j.items.length} total</span></div>` + j.items.map((i) => `
        <div class="kn-row ${i.enabled ? '' : 'off'}"><label class="kn-tg"><input type="checkbox" data-kt="${esc(i.id)}" ${i.enabled ? 'checked' : ''}><span></span></label>
        <div class="kn-t" dir="auto">${esc(i.text)}<div class="a2-mute">added ${ago(i.addedAt)}${i.addedBy ? ' by @' + esc(i.addedBy) : ''}</div></div>
        <button class="a2-btn sm danger" data-kd="${esc(i.id)}">Delete</button></div>`).join('') + '</div>' : '<div class="a2-card"><div class="a2-empty">No knowledge updates yet. Live web search still runs for time-sensitive questions.</div></div>';
      $('#knPrev', v).textContent = j.preview || '';
    };
    let j; try { j = await h.api('/api/admin2/knowledge'); paintK(j); } catch (e) { $('#knList', v).innerHTML = `<div class="a2-empty">${esc(e.message)}</div>`; }
    $('#knAdd', v).onclick = async (e) => { const t = $('#knText', v).value.trim(); if (!t) return; const r = await h.act(e.currentTarget, () => h.post('/api/admin2/knowledge', {text: t}), 'Knowledge update added'); if (r) { $('#knText', v).value = ''; paintK(r); } };
    v.onclick = async (e) => {
      const d = e.target.closest('[data-kd]');
      if (d) { const r = await h.act(d, () => h.api('/api/admin2/knowledge/' + encodeURIComponent(d.dataset.kd), {method: 'DELETE'}), 'Deleted'); if (r) paintK(r); }
    };
    v.onchange = async (e) => {
      const t = e.target.closest('[data-kt]'); if (!t) return;
      try { paintK(await h.api('/api/admin2/knowledge/' + encodeURIComponent(t.dataset.kt), {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({enabled: t.checked})})); } catch (err) { h.toast(err.message); }
    };
  }

  window.LZAdminExt = Object.assign(window.LZAdminExt || {}, { providers: renderProviders, knowledge: renderKnowledge });
})();
