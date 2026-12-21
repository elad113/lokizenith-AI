/* Auth extras: optional email, legal consent, forgot password, account settings helpers. */
(function(){
  'use strict';
  const LEGAL_VERSION = '2026-11-25';

  function $(s, r){ return (r||document).querySelector(s); }
  function token(){ return localStorage.getItem('lz.authToken') || ''; }
  function authHeaders(){
    const t = token();
    return t ? { 'Content-Type':'application/json', 'x-lz-token': t } : { 'Content-Type':'application/json' };
  }

  function showErr(msg){
    const err = $('#authError');
    if (err){ err.hidden = false; err.textContent = msg; }
    else if (window.App?.toast) App.toast(msg, 'err');
  }

  function ensureConsentModal(){
    let el = $('#lzConsentModal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'lzConsentModal';
    el.className = 'lz-consent';
    el.hidden = true;
    el.innerHTML = `<div class="lz-consent-card" role="dialog" aria-modal="true" aria-labelledby="lzConsentTitle">
      <h2 id="lzConsentTitle">Before you continue</h2>
      <p>Please read the Terms of Service and the Privacy Policy. Open each one, then accept to create your account.</p>
      <div class="lz-consent-actions">
        <button type="button" data-open="/terms">Open Terms of Service</button>
        <button type="button" data-open="/privacy">Open Privacy Policy</button>
      </div>
      <iframe class="lz-consent-frame" id="lzConsentFrame" hidden title="Legal document"></iframe>
      <label class="lz-consent-check"><input type="checkbox" id="lzConsentCheck"> I have read and I accept the Terms of Service and the Privacy Policy.</label>
      <button type="button" class="btn-primary" id="lzConsentContinue" disabled>Accept and continue</button>
      <button type="button" id="lzConsentCancel" style="margin-top:8px;width:100%;background:none;border:0;color:#8fb8a5;cursor:pointer">Cancel</button>
    </div>`;
    document.body.appendChild(el);
    const frame = $('#lzConsentFrame', el);
    el.querySelectorAll('[data-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        frame.hidden = false;
        frame.src = btn.getAttribute('data-open') + '?embed=1';
        btn.dataset.opened = '1';
      });
    });
    const box = $('#lzConsentCheck', el);
    const go = $('#lzConsentContinue', el);
    const sync = () => { go.disabled = !box.checked; };
    box.addEventListener('change', sync);
    $('#lzConsentCancel', el).addEventListener('click', () => { el.hidden = true; el._resolve?.(false); });
    go.addEventListener('click', () => {
      if (!box.checked) return;
      el.hidden = true;
      el._resolve?.(true);
    });
    return el;
  }

  function requestConsent(){
    const el = ensureConsentModal();
    const box = $('#lzConsentCheck', el);
    if (box) box.checked = false;
    $('#lzConsentContinue', el).disabled = true;
    el.hidden = false;
    return new Promise((resolve) => { el._resolve = resolve; });
  }

  function ensureForgotUi(){
    const form = $('#authForm');
    if (!form || $('#authForgotBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'authForgotBtn';
    btn.className = 'lz-auth-forgot';
    btn.textContent = 'Forgot password?';
    form.appendChild(btn);
    const panel = document.createElement('div');
    panel.id = 'authForgotPanel';
    panel.className = 'lz-forgot-panel';
    panel.hidden = true;
    panel.innerHTML = `<b>Reset your password</b>
      <p class="lz-forgot-lead">Enter your username. If that account has a confirmed email, Lokizenith Support will send a reset link. A reset can only go to an email already confirmed on the account.</p>
      <label for="authForgotUser">Username</label>
      <input id="authForgotUser" type="text" autocomplete="username" placeholder="Your username">
      <button type="button" class="btn-primary" id="authForgotSend">Send reset link</button>
      <p id="authForgotMsg"></p>`;
    form.parentNode.insertBefore(panel, form.nextSibling);
    btn.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      if (!panel.hidden){
        const u = $('#authUsername')?.value || '';
        if (u && !$('#authForgotUser').value) $('#authForgotUser').value = u;
        $('#authForgotUser').focus();
      }
    });
    $('#authForgotSend').addEventListener('click', async () => {
      const username = ($('#authForgotUser')?.value || '').trim();
      const msg = $('#authForgotMsg');
      if (!username){ msg.textContent = 'Enter your username first.'; return; }
      $('#authForgotSend').disabled = true;
      try {
        const r = await fetch('/api/auth/forgot-password', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username }) });
        const j = await r.json().catch(()=>({}));
        msg.textContent = j.message || 'If that username has a confirmed email, we sent a reset link.';
        if (j.mailConfigured === false){
          msg.textContent += ' (Email sending is still being connected — the request was recorded.)';
        }
      } catch {
        msg.textContent = 'Could not send a reset right now. Try again in a moment.';
      } finally {
        $('#authForgotSend').disabled = false;
      }
    });
  }

  function ensureEmailField(){
    if ($('#authEmailField')) return;
    const pwField = $('#authPassword')?.closest('.lz-auth-field');
    if (!pwField) return;
    const wrap = document.createElement('div');
    wrap.className = 'lz-auth-field';
    wrap.id = 'authEmailField';
    wrap.hidden = true;
    wrap.innerHTML = `<label for="authEmail">Email <span class="lz-auth-optional">(optional)</span></label>
      <input type="email" id="authEmail" name="email" autocomplete="email" placeholder="you@example.com — optional">
      <small style="color:var(--muted,#8fb8a5)">You can continue with just a username and password. Add an email if you want password resets and account-change codes.</small>`;
    pwField.after(wrap);
  }

  let syncingExtra = false;
  function syncExtraFields(){
    if (syncingExtra) return;
    syncingExtra = true;
    try {
      ensureEmailField();
      ensureForgotUi();
      const register = document.body.querySelector('#authTabRegister')?.classList.contains('on') || (window.LZAuth && LZAuth._authMode === 'register');
      const loginOn = document.body.querySelector('#authTabLogin')?.classList.contains('on');
      const isReg = register && !loginOn ? true : ($('#authSubmitBtn')?.textContent || '').toLowerCase().includes('create');
      const emailField = $('#authEmailField');
      const forgot = $('#authForgotBtn');
      if (emailField && emailField.hidden === isReg) emailField.hidden = !isReg;
      if (forgot && forgot.hidden !== isReg) forgot.hidden = isReg;
      if (isReg){ const p = $('#authForgotPanel'); if (p && !p.hidden) p.hidden = true; }
    } finally {
      syncingExtra = false;
    }
  }

  async function interceptRegister(){
    const form = $('#authForm');
    if (!form || form.dataset.lzSecured) return;
    form.dataset.lzSecured = '1';
    const prev = form.onsubmit;
    form.addEventListener('submit', async (e) => {
      // run after other handlers only to attach fields; consent happens in patched auth_teams
    }, true);
  }

  window.LZAccountSecurity = {
    LEGAL_VERSION,
    requestConsent,
    syncExtraFields,
    authHeaders,
    token,
    verifiedHint(user){
      if (!user) return '';
      return user.email || user.googleEmail || '';
    },
    async api(path, body){
      const r = await fetch(path, { method:'POST', headers: authHeaders(), body: JSON.stringify(body || {}) });
      const j = await r.json().catch(()=>({}));
      if (!r.ok) throw new Error(j.error || 'Request failed');
      if (j.account && window.LZAuth?.updateAccountState) LZAuth.updateAccountState(j.account);
      return j;
    }
  };

  function hookOpenAuth(){
    if (!window.LZAuth || LZAuth._secHooked) return;
    const orig = LZAuth.openAuth;
    if (typeof orig !== 'function') return;
    LZAuth._secHooked = true;
    LZAuth.openAuth = function(){
      const r = orig.apply(this, arguments);
      setTimeout(syncExtraFields, 0);
      return r;
    };
  }

  function boot(){
    ensureConsentModal();
    hookOpenAuth();
    const ov = $('#authOverlay');
    if (ov){
      // Observe only the overlay's own hidden/class flags (when it opens),
      // never the subtree — writing .hidden on child fields used to retrigger
      // this observer in a tight loop and freeze the whole page.
      const mo = new MutationObserver(() => { if (!ov.hidden) syncExtraFields(); });
      mo.observe(ov, { attributes:true, attributeFilter:['hidden','class'] });
    }
    $('#authTabLogin')?.addEventListener('click', () => setTimeout(syncExtraFields, 0));
    $('#authTabRegister')?.addEventListener('click', () => setTimeout(syncExtraFields, 0));
    if (ov && !ov.hidden) syncExtraFields();
    interceptRegister();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

/* 6-digit confirmation code — floating modal used by Account changes. */
(function(){
  'use strict';
  let state = null;
  let tickTimer = null;
  let resendTimer = null;

  function el(id){ return document.getElementById(id); }
  function boxes(){ return Array.from(document.querySelectorAll('#lzCodeDigits .lz-code-box')); }
  function value(){ return boxes().map((b) => (b.value || '').replace(/\D/g, '')).join('').slice(0, 6); }

  function setErr(msg){
    const n = el('lzCodeErr');
    if (!n) return;
    if (!msg){ n.hidden = true; n.textContent = ''; boxes().forEach((b) => b.classList.remove('err')); return; }
    n.hidden = false;
    n.textContent = msg;
    boxes().forEach((b) => b.classList.add('err'));
  }

  function fmtLeft(ms){
    const s = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(s / 60);
    const r = String(s % 60).padStart(2, '0');
    return m + ':' + r;
  }

  function paintTimer(){
    const t = el('lzCodeTimer');
    if (!t || !state) return;
    const left = (state.expiresAt || 0) - Date.now();
    if (left <= 0){
      t.textContent = 'This code has expired';
      t.classList.add('exp');
      const go = el('lzCodeSubmit');
      if (go) go.disabled = true;
      setErr('This code has expired. Tap Resend code to get a new one.');
      return;
    }
    t.classList.remove('exp');
    t.textContent = 'Expires in ' + fmtLeft(left);
  }

  function paintResend(){
    const b = el('lzCodeResend');
    if (!b || !state) return;
    const wait = (state.resendAt || 0) - Date.now();
    if (wait > 0){
      b.disabled = true;
      b.textContent = 'Resend code (' + Math.ceil(wait / 1000) + 's)';
    } else {
      b.disabled = false;
      b.textContent = 'Resend code';
    }
  }

  function startClocks(){
    clearInterval(tickTimer);
    clearInterval(resendTimer);
    paintTimer();
    paintResend();
    tickTimer = setInterval(paintTimer, 250);
    resendTimer = setInterval(paintResend, 250);
  }

  function clearBoxes(){
    boxes().forEach((b) => { b.value = ''; b.classList.remove('err'); });
    boxes()[0]?.focus();
  }

  function fillDigits(digits){
    const d = String(digits || '').replace(/\D/g, '').slice(0, 6).split('');
    boxes().forEach((b, i) => { b.value = d[i] || ''; b.classList.remove('err'); });
    const next = boxes()[Math.min(d.length, 5)];
    if (next) next.focus();
    if (d.length === 6) setTimeout(submit, 40);
  }

  function token(){ return state?.token || localStorage.getItem('lz.authToken') || ''; }

  async function submit(){
    if (!state || state.busy) return;
    setErr('');
    const code = value();
    if (code.length !== 6){ setErr('Enter all 6 digits from your email.'); return; }
    if ((state.expiresAt || 0) <= Date.now()){
      setErr('This code has expired. Tap Resend code to get a new one.');
      return;
    }
    state.busy = true;
    const go = el('lzCodeSubmit');
    if (go) go.disabled = true;
    try {
      const r = await fetch(state.confirmPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-lz-token': token() },
        body: JSON.stringify({ challengeId: state.challengeId, code }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok){
        setErr(j.error || 'That code did not work.');
        if (j.reason === 'wrong' || j.reason === 'format') clearBoxes();
        return;
      }
      close();
      if (typeof state.onSuccess === 'function') state.onSuccess(j);
    } catch (err) {
      setErr(err.message || 'Could not confirm the code.');
    } finally {
      if (state) state.busy = false;
      const go2 = el('lzCodeSubmit');
      if (go2 && state && (state.expiresAt || 0) > Date.now()) go2.disabled = false;
    }
  }

  async function resend(){
    if (!state || state.busy) return;
    if ((state.resendAt || 0) > Date.now()) return;
    setErr('');
    state.busy = true;
    const b = el('lzCodeResend');
    if (b) b.disabled = true;
    try {
      const r = await fetch('/api/account/code/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-lz-token': token() },
        body: JSON.stringify({ challengeId: state.challengeId }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok){
        setErr(j.error || 'Could not resend the code.');
        if (j.resendAt) state.resendAt = j.resendAt;
        paintResend();
        return;
      }
      state.challengeId = j.challengeId || state.challengeId;
      state.expiresAt = j.expiresAt || (Date.now() + 10 * 60 * 1000);
      state.resendAt = j.resendAt || (Date.now() + 30 * 1000);
      if (j.sentToHint) {
        const lead = el('lzCodeLead');
        if (lead) lead.textContent = (state.leadBase || 'We sent a new 6-digit code') + ' to ' + j.sentToHint + '.';
      }
      const go = el('lzCodeSubmit');
      if (go) go.disabled = false;
      clearBoxes();
      startClocks();
    } catch (err) {
      setErr(err.message || 'Could not resend the code.');
    } finally {
      if (state) state.busy = false;
      paintResend();
    }
  }

  function onKey(e){
    if (!el('lzCodeModal') || el('lzCodeModal').hidden) return;
    if (e.key === 'Escape'){ e.preventDefault(); close(); }
    if (e.key === 'Enter'){ e.preventDefault(); submit(); }
  }

  function ensure(){
    let root = el('lzCodeModal');
    if (root) return root;
    root = document.createElement('div');
    root.id = 'lzCodeModal';
    root.className = 'lz-code-overlay';
    root.hidden = true;
    root.innerHTML = `<div class="lz-code-card" role="dialog" aria-modal="true" aria-labelledby="lzCodeTitle">
      <button type="button" class="lz-code-close" data-close aria-label="Close">×</button>
      <h3 id="lzCodeTitle">Enter your confirmation code</h3>
      <p class="lz-code-lead" id="lzCodeLead"></p>
      <div class="lz-code-digits" id="lzCodeDigits" role="group" aria-label="6-digit confirmation code">
        ${[0,1,2,3,4,5].map((i) => `<input class="lz-code-box" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="${i===0?'one-time-code':'off'}" maxlength="1" data-i="${i}" aria-label="Digit ${i+1}">`).join('')}
      </div>
      <p class="lz-code-timer" id="lzCodeTimer"></p>
      <p class="lz-code-err" id="lzCodeErr" hidden></p>
      <div class="lz-code-actions">
        <button type="button" class="btn-primary" id="lzCodeSubmit">Confirm</button>
        <button type="button" class="btn-ghost" id="lzCodeResend">Resend code</button>
      </div>
    </div>`;
    document.body.appendChild(root);
    root.addEventListener('click', (e) => {
      if (e.target === root || e.target.closest('[data-close]')) close();
    });
    root.addEventListener('input', (e) => {
      const box = e.target.closest?.('.lz-code-box');
      if (!box) return;
      const v = String(box.value || '').replace(/\D/g, '');
      if (v.length > 1){ fillDigits(v); return; }
      box.value = v.slice(-1);
      setErr('');
      if (box.value) {
        const i = Number(box.dataset.i || 0);
        const next = boxes()[i + 1];
        if (next) next.focus();
        else if (value().length === 6) setTimeout(submit, 40);
      }
    });
    root.addEventListener('keydown', (e) => {
      const box = e.target.closest?.('.lz-code-box');
      if (!box) return;
      const i = Number(box.dataset.i || 0);
      if (e.key === 'Backspace'){
        if (box.value){ box.value = ''; e.preventDefault(); return; }
        const prev = boxes()[i - 1];
        if (prev){ prev.value = ''; prev.focus(); e.preventDefault(); }
        return;
      }
      if (e.key === 'ArrowLeft'){ boxes()[Math.max(0, i - 1)]?.focus(); e.preventDefault(); }
      if (e.key === 'ArrowRight'){ boxes()[Math.min(5, i + 1)]?.focus(); e.preventDefault(); }
    });
    root.addEventListener('paste', (e) => {
      const box = e.target.closest?.('.lz-code-box');
      if (!box) return;
      const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
      const digits = String(text).replace(/\D/g, '');
      if (!digits) return;
      e.preventDefault();
      fillDigits(digits);
    });
    el('lzCodeSubmit').onclick = () => submit();
    el('lzCodeResend').onclick = () => resend();
    return root;
  }

  function close(){
    const root = el('lzCodeModal');
    if (root) root.hidden = true;
    clearInterval(tickTimer);
    clearInterval(resendTimer);
    document.removeEventListener('keydown', onKey);
    state = null;
  }

  function open(opts){
    const root = ensure();
    state = {
      challengeId: opts.challengeId,
      confirmPath: opts.confirmPath || '/api/account/confirm-change',
      expiresAt: opts.expiresAt || (Date.now() + 10 * 60 * 1000),
      resendAt: opts.resendAt || (Date.now() + 30 * 1000),
      token: opts.token || '',
      onSuccess: opts.onSuccess,
      leadBase: opts.lead || 'We sent a 6-digit code',
      busy: false,
    };
    el('lzCodeTitle').textContent = opts.title || 'Enter your confirmation code';
    const hint = opts.sentToHint ? (' to ' + opts.sentToHint) : '';
    el('lzCodeLead').textContent = (opts.lead || 'We sent a 6-digit code from Lokizenith Support') + hint + '. It is only valid for this request.';
    setErr('');
    const go = el('lzCodeSubmit');
    if (go) go.disabled = false;
    clearBoxes();
    root.hidden = false;
    startClocks();
    document.addEventListener('keydown', onKey);
    setTimeout(() => boxes()[0]?.focus(), 50);
  }

  window.LZCodeModal = { open, close };
})();
