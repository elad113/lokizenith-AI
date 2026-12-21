/* ============================================================================
   Lokizenith AI — Subscription Plans Studio (/public/benches.js)
   - Replaces "Benches" with the animated emerald "Plans" studio:
     1. Loki Free ($0/Month) — Basic starter plan
     2. Loki Pro ($7.99/Month) — 5× More Usage (125k tokens), 15 Images/16h,
        52 LokiCode/4h, 85 Stark msgs/6h, 25 Attachments/4h, 12 Shared Chats/wk,
        Animated Backgrounds (Pro+), Animated Video Banner (up to 4s loop)
     3. Loki Ultimate ($12.99/Month or $5.00/Month Upgrade from Pro + 3-Day Free Trial) —
        Unlimited Usage, Unlimited Images, Full LokiCode Access, Unlimited Attachments,
        Full Lokizen 4.0 Stark Access, Ultra Thinking Mode Unlocked (Turbo Speed + Extra-High),
        AI Design Studio Unlocked
   ============================================================================ */
(function () {
  const A = window.App || window._Loki;
  if (!A) return;
  const { $, esc, toast, showView } = A;

  const PAYPAL_PRO_PLAN_ID = 'P-7T529484K52614831NL4C7WQ';
  const PAYPAL_ULTIMATE_PLAN_ID = 'P-41V408833G792383GNL4DSEY';

  function getAuthAccount() {
    return window.LZAuth?.getAccount?.() || window.LZAuth?.getUser?.() || null;
  }

  function getAuthToken() {
    return (
      localStorage.getItem('lz.authToken') ||
      localStorage.getItem('lz_token') ||
      window.LZAuth?.getToken?.() ||
      ''
    );
  }

  function formatRemainingMs(ms) {
    const safe = Math.max(0, Number(ms) || 0);
    const totalMinutes = Math.ceil(safe / 60000);
    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const mins = totalMinutes % 60;
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${mins}m`;
  }

  function renderPlanBadgeHTML(tier, extraClass = '') {
    const t = String(tier || 'free').toLowerCase();
    if (t === 'ultimate') {
      return `<span class="lz-plan-tag ultimate ${extraClass}" title="Loki Ultimate Plan">✦ ULTIMATE</span>`;
    }
    if (t === 'pro') {
      return `<span class="lz-plan-tag pro ${extraClass}" title="Loki Pro Plan">PRO</span>`;
    }
    return `<span class="lz-plan-tag free ${extraClass}" title="Free Plan">FREE</span>`;
  }

  let _paypalRestConfigured = null;

  async function verifyPayPalCheckoutSubscription(subscriptionID) {
    try {
      const token = getAuthToken();
      const r = await fetch('/api/plans/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}`, 'x-lz-token': token } : {})
        },
        body: JSON.stringify({ subscriptionID })
      });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        toast(j.error || 'Could not verify PayPal subscription.', 'err');
        return false;
      }
      if (j.account) {
        if (window.LZAuth?.updateAccountState) {
          window.LZAuth.updateAccountState(j.account);
        } else if (window.LZAuth?.refreshMe) {
          await window.LZAuth.refreshMe();
        }
      }
      toast(j.message || 'PayPal subscription verified & activated!', 'ok');
      render();
      return true;
    } catch (e) {
      toast(e?.message || 'Network error while verifying PayPal subscription.', 'err');
      return false;
    }
  }

  async function syncWithPayPal(silent = false) {
    try {
      const token = getAuthToken();
      if (!token) return false;
      const r = await fetch('/api/plans/paypal-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'x-lz-token': token
        },
        body: JSON.stringify({})
      });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        if (!silent) toast(j.error || 'Could not sync with PayPal.', 'err');
        return false;
      }
      if (j.account && window.LZAuth?.updateAccountState) {
        window.LZAuth.updateAccountState(j.account);
      }
      if (!silent) toast(j.message || 'Synced with PayPal!', 'ok');
      render();
      return true;
    } catch (e) {
      if (!silent) toast(e?.message || 'PayPal sync error.', 'err');
      return false;
    }
  }

  let _lastStatusSyncAt = 0;
  async function refreshPlansStatusFromServer(force = false) {
    const token = getAuthToken();
    if (!token) return;
    if (!force && Date.now() - _lastStatusSyncAt < 8000) return;
    _lastStatusSyncAt = Date.now();
    try {
      const r = await fetch('/api/plans/status', {
        headers: { Authorization: `Bearer ${token}`, 'x-lz-token': token }
      });
      const j = await r.json();
      if (typeof j.paypalRestConfigured === 'boolean') {
        _paypalRestConfigured = j.paypalRestConfigured;
      }
      if (r.ok && j.ok && j.account && window.LZAuth?.updateAccountState) {
        window.LZAuth.updateAccountState(j.account);
      } else {
        render();
      }
    } catch (_e) {}
  }

  async function cancelCurrentPlan() {
    try {
      const token = getAuthToken();
      const r = await fetch('/api/plans/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}`, 'x-lz-token': token } : {})
        }
      });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        toast(j.error || 'Could not cancel plan.', 'err');
        return false;
      }
      if (j.account && window.LZAuth?.updateAccountState) {
        window.LZAuth.updateAccountState(j.account);
      }
      toast(j.message || 'Subscription auto-renewal canceled.', 'ok');
      render();
      return true;
    } catch (e) {
      toast(e?.message || 'Error canceling plan.', 'err');
      return false;
    }
  }

  function normalizePurchaseOptions(acc) {
    const currentPlan = acc?.plan || 'free';
    const raw = acc?.purchaseOptions;
    const tiers = raw?.tiers || raw || {};
    return {
      free: {
        obtainable: tiers.free ? Boolean(tiers.free.obtainable) : false,
        isCurrent: currentPlan === 'free',
        priceDisplay: '$0/Month'
      },
      pro: {
        obtainable: tiers.pro ? Boolean(tiers.pro.obtainable) : currentPlan === 'free',
        isCurrent: currentPlan === 'pro',
        priceDisplay: '$7.99/Month'
      },
      ultimate: {
        obtainable: tiers.ultimate ? Boolean(tiers.ultimate.obtainable) : currentPlan !== 'ultimate',
        isCurrent: currentPlan === 'ultimate',
        isUpgradeFromPro: currentPlan === 'pro',
        priceUsd: currentPlan === 'pro' ? 5.0 : 12.99,
        priceDisplay: currentPlan === 'pro' ? '$5.00/Month' : '$12.99/Month',
        trialEligible:
          tiers.ultimate && typeof tiers.ultimate.trialAvailable === 'boolean'
            ? tiers.ultimate.trialAvailable
            : !acc?.usedUltimateTrial && currentPlan !== 'ultimate'
      }
    };
  }

  let _renderSeq = 0;
  let _mountPayPalTimer = null;

  const PAYPAL_SDK_URL = 'https://www.paypal.com/sdk/js?client-id=BAAX2U_UunOALXjCFc5_ByUQ-Z41HINtiJNFrJYiIZImn34v7OtTrwFlPGw7Zrb1oJ4uy5n5KX0Qq73UxU&vault=true&intent=subscription';
  function ensurePayPalSdk(){
    if (window.paypal && typeof window.paypal.Buttons === 'function') return Promise.resolve();
    if (!window.LZ || !LZ.loadScript) return Promise.resolve();
    return LZ.loadScript(PAYPAL_SDK_URL);
  }
  function mountPayPalButtons(purchaseOpts, renderSeq) {
    if (renderSeq !== _renderSeq) return;
    if (!window.paypal || typeof window.paypal.Buttons !== 'function'){
      ensurePayPalSdk().then(() => {
        if (renderSeq !== _renderSeq) return;
        if (window.paypal && typeof window.paypal.Buttons === 'function') mountPayPalButtons(purchaseOpts, renderSeq);
      }).catch(() => {});
      return;
    }
    const acc = getAuthAccount();

    // 1. Mount Pro PayPal Button if obtainable
    const proContainer = document.getElementById(`paypal-button-container-${PAYPAL_PRO_PLAN_ID}`);
    if (
      proContainer &&
      document.body.contains(proContainer) &&
      purchaseOpts?.pro?.obtainable &&
      proContainer.dataset.ppMounted !== '1'
    ) {
      proContainer.dataset.ppMounted = '1';
      proContainer.innerHTML = '';
      try {
        const res = window.paypal
          .Buttons({
            style: {
              shape: 'pill',
              color: 'black',
              layout: 'vertical',
              label: 'subscribe'
            },
            createSubscription: function (_data, actions) {
              localStorage.setItem('lz.pendingPaypalPlan', 'pro');
              const customTag = acc ? `${acc.id || ''}|${acc.username || ''}`.slice(0, 127) : '';
              return actions.subscription.create({
                plan_id: PAYPAL_PRO_PLAN_ID,
                ...(customTag ? { custom_id: customTag } : {})
              });
            },
            onApprove: async function (data) {
              const subId = data?.subscriptionID || '';
              await verifyPayPalCheckoutSubscription(subId);
            },
            onError: function () {}
          })
          .render(`#paypal-button-container-${PAYPAL_PRO_PLAN_ID}`);
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_e) {}
    }

    // 2. Mount Ultimate PayPal Button if obtainable (includes PayPal 3-Day Free Trial)
    const ultContainer = document.getElementById(`paypal-button-container-${PAYPAL_ULTIMATE_PLAN_ID}`);
    if (
      ultContainer &&
      document.body.contains(ultContainer) &&
      purchaseOpts?.ultimate?.obtainable &&
      ultContainer.dataset.ppMounted !== '1'
    ) {
      ultContainer.dataset.ppMounted = '1';
      ultContainer.innerHTML = '';
      try {
        const resUlt = window.paypal
          .Buttons({
            style: {
              shape: 'rect',
              color: 'gold',
              layout: 'vertical',
              label: 'subscribe'
            },
            createSubscription: function (_data, actions) {
              const customTag = acc ? `${acc.id || ''}|${acc.username || ''}`.slice(0, 127) : '';
              return actions.subscription.create({
                plan_id: PAYPAL_ULTIMATE_PLAN_ID,
                ...(customTag ? { custom_id: customTag } : {})
              });
            },
            onApprove: async function (data) {
              const subId = data?.subscriptionID || '';
              await verifyPayPalCheckoutSubscription(subId);
            },
            onError: function () {}
          })
          .render(`#paypal-button-container-${PAYPAL_ULTIMATE_PLAN_ID}`);
        if (resUlt && typeof resUlt.catch === 'function') resUlt.catch(() => {});
      } catch (_e) {}
    }
  }

  /* ---------- BUI-20: Grok-style sheet. Benefits/limits are LIVE from the admin Limits settings. ---------- */
  const ICONS = {
    zap: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>', bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/>',
    video: '<rect x="3" y="6" width="13" height="12" rx="3"/><path d="m16 10 5-3v10l-5-3"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    code: '<path d="m8 8-5 4 5 4M16 8l5 4-5 4M14 5l-4 14"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3M13 15h4"/>',
    game: '<rect x="3" y="8" width="18" height="10" rx="5"/><path d="M8 11v4M6 13h4M16 12h.01M18 14h.01"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    text: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
    share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 1.5-2-.6-1.2.2-2.5 1.6-2.5H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7.5" r="1"/><circle cx="14.5" cy="7.5" r="1"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7"/>', lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    back: '<path d="m15 5-7 7 7 7"/>', inf: '<path d="M7 8c-3 0-4.5 2-4.5 4S4 16 7 16c4 0 6-8 10-8 3 0 4.5 2 4.5 4s-1.5 4-4.5 4c-4 0-6-8-10-8z"/>'
  };
  function ic(name, cls) {
    return `<svg class="lpx-ic ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.check}</svg>`;
  }
  const PRODUCT_ICONS = [['chat', 'Chat'], ['image', 'Images'], ['code', 'Code'], ['bolt', 'Stark'], ['mic', 'Voice'], ['globe', 'Sites']];
  const TIER_ORDER = ['free', 'pro', 'ultimate'];

  let _catalog = null;
  let _tab = null; // selected tab tier
  let _live = 'connecting'; // connecting | live | poll
  let _es = null, _pollTimer = null, _liveStarted = false;
  const money = (n) => '$' + Number(n).toFixed(2);

  function rowHTML(r) {
    const val = r.locked ? `<span class="lpx-val is-locked">${ic('lock', 'sm')}${esc(r.value)}</span>`
      : r.unlimited ? `<span class="lpx-val is-inf">${ic('inf', 'sm')}${esc(r.value)}</span>`
      : `<span class="lpx-val">${esc(r.value)}</span>`;
    return `<li class="lpx-row ${r.locked ? 'is-locked' : ''}" data-rid="${esc(r.id)}" data-rv="${esc(r.value)}">
      <span class="lpx-row-ic">${ic(r.icon)}</span><span class="lpx-row-t">${esc(r.label)}</span>${val}</li>`;
  }
  function sectionsHTML(plan) {
    return plan.sections.map((sec) => `
      <section class="lpx-sec"><h3 class="lpx-sec-h">${esc(sec.title)}</h3>
        <ul class="lpx-rows">${sec.rows.map(rowHTML).join('')}</ul></section>`).join('');
  }

  function checkoutHTML(tier, plan, acc, opts) {
    const cur = acc?.plan || 'free';
    const isCanceled = Boolean(acc?.planCanceledAt || acc?.isCanceledButActive);
    const expStr = acc?.planExpiresAt ? new Date(acc.planExpiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    if (tier === 'free') {
      return cur === 'free'
        ? `<button type="button" class="lpx-cta is-current" disabled>${ic('check', 'sm')} Your current plan</button><p class="lpx-legal">Upgrade any time for more usage or no limits.</p>`
        : `<button type="button" class="lpx-cta" disabled>Included with every account</button><p class="lpx-legal">You have ${esc(cur.toUpperCase())} active${expStr ? ` until ${esc(expStr)}` : ''}.</p>`;
    }
    const o = opts[tier];
    if (o.isCurrent) {
      return `<button type="button" class="lpx-cta is-current" disabled>${ic('check', 'sm')} Your current plan${isCanceled && expStr ? ` · until ${esc(expStr)}` : ''}</button>
        <p class="lpx-legal">${tier === 'ultimate' && (acc?.isTrialing || acc?.isTrialActive) ? '3-day trial is active.' : 'Manage or cancel your subscription at the bottom of this page.'}</p>`;
    }
    if (!o.obtainable) {
      return `<button type="button" class="lpx-cta" disabled>${ic('lock', 'sm')} Unavailable while Loki Ultimate is active</button>
        <p class="lpx-legal">Lower plans cannot be purchased while a higher plan is active.</p>`;
    }
    const pid = tier === 'pro' ? PAYPAL_PRO_PLAN_ID : PAYPAL_ULTIMATE_PLAN_ID;
    const trial = tier === 'ultimate' && o.trialEligible ? `<p class="lpx-note">Includes a 3-day free trial: $0 today, then ${money(PLAN_PRICE_FALLBACK.ultimate)}/mo.</p>` : '';
    const prorate = tier === 'ultimate' && o.isUpgradeFromPro ? `<p class="lpx-note">Pro member upgrade price: $5.00/mo (${money(12.99)} − ${money(7.99)}).</p>` : '';
    return `<button type="button" class="lpx-cta is-primary" id="lpxUpgradeBtn" data-tier="${tier}" aria-expanded="false">Upgrade to ${esc(plan.name)}</button>
      ${trial}${prorate}
      <div class="lpx-checkout" id="lpxCheckout"><div class="lpx-checkout-in">
        <div class="lpx-checkout-h">Choose how to pay</div>
        <div class="lplan-paypal-wrap"><div id="paypal-button-container-${pid}" class="lplan-paypal-slot"></div></div>
      </div></div>
      <p class="lpx-legal">Billed monthly through PayPal. Cancel any time. Benefits stay until the end of your billing period. By upgrading you agree to the <a href="/terms.html" target="_blank" rel="noopener">Terms</a> and <a href="/privacy.html" target="_blank" rel="noopener">Privacy Policy</a>.</p>`;
  }
  const PLAN_PRICE_FALLBACK = { free: 0, pro: 7.99, ultimate: 12.99 };

  function priceCardsHTML(tier, plan, acc, opts) {
    if (tier === 'free') {
      return `<div class="lpx-prices"><div class="lpx-price is-sel"><span class="lpx-price-l">Free forever</span><b>$0<small>/mo</small></b><span class="lpx-price-s">No card needed</span></div></div>`;
    }
    const monthly = tier === 'ultimate' && opts.ultimate.isUpgradeFromPro ? opts.ultimate.priceUsd : plan.monthly;
    const y = plan.yearly;
    return `<div class="lpx-prices">
      <button type="button" class="lpx-price is-sel" aria-pressed="true"><span class="lpx-price-l">Monthly</span><b>${money(monthly)}<small>/mo</small></b><span class="lpx-price-s">Billed monthly</span></button>
      ${y ? `<button type="button" class="lpx-price is-soon" disabled aria-disabled="true" title="Yearly billing is coming soon">
        <span class="lpx-save">${y.savingsPct}% savings</span><span class="lpx-price-l">Yearly <em>Soon</em></span><b>${money(y.perMonth)}<small>/mo</small></b><span class="lpx-price-s">${money(y.total)} billed yearly</span></button>` : ''}
    </div>`;
  }

  function panelHTML(tier, acc, opts) {
    const plan = (_catalog?.plans || []).find((p) => p.tier === tier);
    if (!plan) return `<div class="lpx-skel"><i></i><i></i><i></i><i></i></div>`;
    return `
      <div class="lpx-intro">${esc(plan.intro)}${plan.baseName ? ` · everything in ${esc(plan.baseName)}, plus higher limits` : ''}</div>
      <h2 class="lpx-name">${esc(plan.name)}</h2>
      <p class="lpx-sub">${esc(plan.subtitle)}</p>
      <div class="lpx-sections" id="lpxSections">${sectionsHTML(plan)}</div>
      ${priceCardsHTML(tier, plan, acc, opts)}
      ${checkoutHTML(tier, plan, acc, opts)}`;
  }

  function livePillHTML() {
    const t = _live === 'live' ? 'Live' : _live === 'poll' ? 'Live (refreshing)' : 'Connecting…';
    return `<span class="lpx-live ${_live}" id="lpxLive" title="Benefits and limits update in real time from plan settings"><i></i>${t}</span>`;
  }

  function schedulePayPal(opts) {
    const seq = ++_renderSeq;
    if (_mountPayPalTimer) { clearTimeout(_mountPayPalTimer); _mountPayPalTimer = null; }
    _mountPayPalTimer = setTimeout(() => { _mountPayPalTimer = null; mountPayPalButtons(opts, seq); }, 120);
  }

  function bindPanel(opts) {
    const up = $('#lpxUpgradeBtn');
    const co = $('#lpxCheckout');
    if (up && co) {
      up.onclick = () => {
        const open = co.classList.toggle('is-open');
        up.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) setTimeout(() => co.scrollIntoView({ behavior: 'smooth', block: 'center' }), 260);
      };
    }
    schedulePayPal(opts);
  }

  function renderPanel() {
    const host = $('#lpxPanel');
    if (!host) return;
    const acc = getAuthAccount();
    const opts = normalizePurchaseOptions(acc);
    host.innerHTML = panelHTML(_tab, acc, opts);
    bindPanel(opts);
    document.querySelectorAll('#lpxTabs [data-tab]').forEach((b) => {
      const on = b.dataset.tab === _tab;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  /** Live update: only the benefit rows are swapped (PayPal buttons stay mounted); changed rows flash. */
  function applyCatalog(cat) {
    const prev = _catalog;
    _catalog = cat;
    const box = $('#lpxSections');
    const plan = (cat?.plans || []).find((p) => p.tier === _tab);
    if (!box || !plan || !prev) { renderPanel(); return; }
    const before = {};
    box.querySelectorAll('.lpx-row').forEach((r) => { before[r.dataset.rid] = r.dataset.rv; });
    box.innerHTML = sectionsHTML(plan);
    let changed = 0;
    box.querySelectorAll('.lpx-row').forEach((r) => {
      if (before[r.dataset.rid] !== r.dataset.rv) { r.classList.add('is-changed'); changed++; }
    });
    const lv = $('#lpxLive');
    if (lv && changed) { lv.classList.add('pulse'); setTimeout(() => lv.classList.remove('pulse'), 1600); }
  }

  function setLive(state) {
    _live = state;
    const lv = $('#lpxLive');
    if (lv) lv.outerHTML = livePillHTML();
  }
  function startLive() {
    if (_liveStarted) return;
    _liveStarted = true;
    const poll = async () => {
      try {
        const r = await fetch('/api/plans/catalog', { cache: 'no-store' });
        const j = await r.json();
        if (j?.ok && (!_catalog || j.updatedAt !== _catalog.updatedAt)) applyCatalog(j);
      } catch (_e) {}
    };
    const startPoll = () => {
      if (_pollTimer) return;
      setLive('poll');
      _pollTimer = setInterval(() => { if ($('#benchesView')?.classList.contains('active') && !document.hidden) poll(); }, 5000);
    };
    try {
      _es = new EventSource('/api/plans/stream');
      _es.addEventListener('catalog', (ev) => {
        try {
          const j = JSON.parse(ev.data);
          if (_pollTimer) { clearInterval(_pollTimer); _pollTimer = null; }
          setLive('live');
          if (!_catalog || j.updatedAt !== _catalog.updatedAt) applyCatalog(j);
        } catch (_e) {}
      });
      _es.onerror = () => { if (_es && _es.readyState === 2) startPoll(); else if (!_pollTimer) setTimeout(() => { if (_es && _es.readyState !== 1) startPoll(); }, 4000); };
    } catch (_e) { startPoll(); }
    poll();
  }

  function render() {
    const root = $('#benchesView');
    if (!root) return;

    const acc = getAuthAccount();
    const currentPlan = acc?.plan || 'free';
    const hasPaidPlan = currentPlan === 'pro' || currentPlan === 'ultimate';
    const expStr = acc?.planExpiresAt
      ? new Date(acc.planExpiresAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
      : 'the end of your billing period';
    if (!_tab) _tab = currentPlan === 'free' ? 'pro' : 'ultimate';

    root.innerHTML = `
      <div class="lpx-wrap">
        <div class="lpx-sheet">
          <div class="lpx-top">
            <button type="button" class="lpx-back" id="lplansBackBtn" aria-label="Back to chat">${ic('back')}</button>
            <div class="lpx-top-r">
              <span class="lpx-cur">Your plan ${renderPlanBadgeHTML(currentPlan)}</span>
              ${livePillHTML()}
            </div>
          </div>
          <div class="lpx-products" aria-hidden="true">${PRODUCT_ICONS.map(([n, l]) => `<span class="lpx-prod" title="${l}">${ic(n)}</span>`).join('')}</div>
          <h1 class="lpx-title">Upgrade your plan</h1>
          <div class="lpx-tabs" id="lpxTabs" role="tablist">
            ${TIER_ORDER.map((t) => `<button type="button" role="tab" class="lpx-tab" data-tab="${t}">${t === 'free' ? 'Free' : t === 'pro' ? 'Pro' : 'Ultimate'}${currentPlan === t ? '<i class="lpx-dot" title="Current"></i>' : ''}</button>`).join('')}
          </div>
          <div class="lpx-panel" id="lpxPanel"></div>
        </div>

        ${acc && acc.paypalSubscriptionId ? `
          <div class="lplans-sync-bar lpx-manage" id="lplansSyncBar">
            <div class="lplans-sync-info">
              <span class="lplans-sync-dot live"></span>
              <div><b>PayPal subscription active · <code>${esc(acc.paypalSubscriptionId)}</code> (${esc(acc.paypalStatus || (acc.isTrialing ? 'TRIALING' : 'ACTIVE'))})</b>
              <small>${acc.paypalLastSyncedAt ? `Last verified at ${new Date(acc.paypalLastSyncedAt).toLocaleTimeString()}` : 'Verified with PayPal.'}</small></div>
            </div>
            <div class="lplans-sync-actions"><button type="button" class="lplans-sync-btn" id="lplansSyncBtn">Sync status</button></div>
          </div>` : (acc && currentPlan !== 'free' && acc.planSource ? `
          <div class="lplans-sync-bar lpx-manage"><div class="lplans-sync-info"><div><b>${acc.planSource === 'event' ? 'Unlocked via community event' : acc.planSource === 'admin' ? 'Granted by admin' : 'Plan active'} (${esc(currentPlan.toUpperCase())}${acc.planDurationLabel ? ` · ${esc(acc.planDurationLabel)}` : ''})</b>
          <small>${acc.planExpiresAt ? `Until ${esc(expStr)}` : 'Permanent'}</small></div></div></div>` : '')}

        ${hasPaidPlan ? `
          <footer class="lplans-cancel-footer lpx-manage" id="lplansCancelFooter">
            <div class="lplans-cancel-card">
              <div class="lplans-cancel-info">
                <b>Manage your ${esc(acc?.planName || currentPlan.toUpperCase())} subscription</b>
                <p>${acc?.planCanceledAt || acc?.isCanceledButActive
                    ? `Auto-renewal is already canceled. You keep your benefits until <b>${esc(expStr)}</b>.`
                    : `Cancelling stops auto-renewal on PayPal. You keep your benefits until <b>${esc(expStr)}</b>.`}</p>
              </div>
              ${!(acc?.planCanceledAt || acc?.isCanceledButActive)
                ? `<button type="button" class="lplans-cancel-btn" id="lplansCancelBtn">Cancel plan</button>`
                : `<span class="lplans-canceled-pill">Auto-renewal canceled (active until ${esc(expStr)})</span>`}
            </div>
          </footer>` : ''}
      </div>
    `;

    $('#lpxTabs').onclick = (e) => {
      const b = e.target.closest('[data-tab]');
      if (!b || b.dataset.tab === _tab) return;
      _tab = b.dataset.tab;
      renderPanel();
    };
    renderPanel();
    startLive();

    const backBtn = $('#lplansBackBtn');
    if (backBtn) backBtn.onclick = () => showView('chat');

    const syncBtn = $('#lplansSyncBtn');
    if (syncBtn) {
      syncBtn.onclick = async () => {
        syncBtn.disabled = true;
        const orig = syncBtn.textContent;
        syncBtn.textContent = 'Verifying…';
        await syncWithPayPal(false);
        syncBtn.disabled = false;
        syncBtn.textContent = orig;
      };
    }

    const cancelBtn = $('#lplansCancelBtn');
    if (cancelBtn) {
      cancelBtn.onclick = async () => {
        cancelBtn.disabled = true;
        cancelBtn.textContent = 'Canceling…';
        await cancelCurrentPlan();
      };
    }
  }

  function open() {
    const seqBefore = _renderSeq;
    showView('benches');
    if (_renderSeq === seqBefore) {
      render();
    }
    refreshPlansStatusFromServer(true);
  }

  function onShow() {
    render();
    refreshPlansStatusFromServer();
  }

  function init() {
    const topBtn = $('#benchesBtn');
    if (topBtn) {
      topBtn.onclick = () => open();
    }
  }

  window.LokiBenches = { open, onShow, render, renderPlanBadgeHTML, cancelCurrentPlan, openPlansView: open };
  window.LokiPlans = window.LokiBenches;
  init();
})();
