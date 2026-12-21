/* LokiSites (remade, RD41 black/gray/white): prompt -> generated site with live
 * preview, sections/templates, theme/color/font controls, HTML/CSS/JS editing,
 * publish via the existing /api/sites API for server projects (else HTML export),
 * local + server site history, responsive preview, hero image via
 * /api/image/generate with gradient fallback. No emojis. Self-contained;
 * opens from #openSites, the + menu, a home card, or the #sites hash.
 * Exposes window.LZSites { open, close } (same contract as before). */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.from((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var tok = function () { try { return localStorage.getItem('lz.authToken') || ''; } catch (_) { return ''; } };
  var hdrs = function (json) { var h = {}; if (json) h['Content-Type'] = 'application/json'; var t = tok(); if (t) h['x-lz-token'] = t; return h; };
  var uid = function () { return Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3); };
  var ago = function (t) { var s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; };
  var ICON = function (p) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>'; };
  var IC = {
    globe: ICON('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z"/>'),
    close: ICON('<path d="M6 6l12 12M18 6 6 18"/>'), plus: ICON('<path d="M12 5v14M5 12h14"/>'),
    spark: ICON('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>'),
    dl: ICON('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>'),
    share: ICON('<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/>'),
    img: ICON('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5"/>'),
    clock: ICON('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    desk: ICON('<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M9 20.5h6M12 16.5v4"/>'),
    tab: ICON('<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M11 17.5h2"/>'),
    phone: ICON('<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/>'),
    trash: ICON('<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>'),
    refresh: ICON('<path d="M20 12a8 8 0 1 1-2.3-5.6M20 3.5v4h-4"/>')
  };
  var TEMPLATES = [
    { id: 'landing', name: 'Landing page', prompt: 'A modern landing page for a new product with hero, features, pricing and FAQ', sections: ['hero', 'features', 'pricing', 'faq', 'cta', 'footer'] },
    { id: 'restaurant', name: 'Restaurant', prompt: 'A restaurant website with menu highlights, story, gallery and reservations', sections: ['hero', 'features', 'gallery', 'testimonials', 'contact', 'footer'] },
    { id: 'shop', name: 'Shop', prompt: 'An online shop with product grid, featured items, testimonials and newsletter', sections: ['hero', 'gallery', 'features', 'pricing', 'cta', 'footer'] },
    { id: 'portfolio', name: 'Portfolio', prompt: 'A personal portfolio with selected work, about, services and contact', sections: ['hero', 'gallery', 'features', 'testimonials', 'contact', 'footer'] },
    { id: 'saas', name: 'SaaS', prompt: 'A SaaS product site with hero, features, pricing, testimonials and FAQ', sections: ['hero', 'features', 'pricing', 'testimonials', 'faq', 'footer'] },
    { id: 'event', name: 'Event', prompt: 'An event website with schedule highlights, speakers, tickets and location', sections: ['hero', 'features', 'pricing', 'faq', 'contact', 'footer'] }
  ];
  var SECTIONS = ['hero', 'features', 'gallery', 'pricing', 'testimonials', 'faq', 'contact', 'cta', 'footer'];
  var FONTS = [
    { id: 'system', name: 'System', stack: "system-ui,-apple-system,'Segoe UI',Roboto,sans-serif" },
    { id: 'serif', name: 'Serif', stack: "Georgia,'Times New Roman',serif" },
    { id: 'mono', name: 'Mono', stack: "ui-monospace,Menlo,Consolas,monospace" },
    { id: 'rounded', name: 'Rounded', stack: "'Trebuchet MS','Segoe UI',system-ui,sans-serif" }
  ];
  var SWATCHES = ['#ffffff', '#d4d4d4', '#a3a3a3', '#737373', '#404040', '#262626'];
  var S = { open: false, busy: false, tab: 'preview', device: 'desktop', site: null, history: [], serverList: null, showHistory: false };
  try { S.history = JSON.parse(localStorage.getItem('lz.lokisites.history') || '[]'); } catch (_) { S.history = []; }
  var root = null;
  function saveHistory() {
    try { localStorage.setItem('lz.lokisites.history', JSON.stringify(S.history.slice(0, 24))); }
    catch (_) { try { localStorage.setItem('lz.lokisites.history', JSON.stringify(S.history.slice(0, 6))); } catch (__) {} }
  }
  function persistSite() {
    if (!S.site) return;
    S.site.updated = Date.now();
    var copy = JSON.parse(JSON.stringify(S.site));
    if (copy.heroImage && copy.heroImage.length > 400000) copy.heroImage = '';
    var i = S.history.findIndex(function (x) { return x.id === S.site.id; });
    if (i >= 0) S.history[i] = copy; else S.history.unshift(copy);
    saveHistory();
  }
  function toast(msg, err) {
    if (!root) return;
    var t = document.createElement('div');
    t.className = 'ls2-toast' + (err ? ' err' : ''); t.textContent = msg;
    root.appendChild(t);
    setTimeout(function () { t.classList.add('out'); }, 2600);
    setTimeout(function () { t.remove(); }, 3100);
  }
  function titleFromPrompt(p) {
    var clean = String(p || '').replace(/^(a|an|the|build|create|make|design)\s+/i, '').trim();
    var words = clean.split(/\s+/).filter(Boolean).slice(0, 4).join(' ').replace(/\s+(with|for|and|the|a|an)$/i, '');
    return words ? words.replace(/\b\w/g, function (c) { return c.toUpperCase(); }) : 'My Website';
  }
  function kindOf(p) {
    p = String(p || '').toLowerCase();
    if (/restaurant|cafe|coffee|food|menu|מסעדה|קפה/.test(p)) return 'restaurant';
    if (/shop|store|e-?commerce|חנות/.test(p)) return 'shop';
    if (/portfolio|photographer|artist/.test(p)) return 'portfolio';
    if (/saas|app|software|platform/.test(p)) return 'saas';
    if (/event|festival|conference|אירוע/.test(p)) return 'event';
    return 'landing';
  }
  var COPY = {
    restaurant: { tag: 'Seasonal plates, honest ingredients, a room that glows.', feats: [['Tasting menu', 'A short menu that changes with the market, every week.'], ['Chef counter', 'Six seats, one kitchen, no distance.'], ['Private dining', 'A quiet room for twelve, with its own menu.']], items: ['Charred leek, brown butter', 'Hand-cut pasta, sage', 'Wood-fired bread', 'Citrus olive oil cake'] },
    shop: { tag: 'Small batches. Considered objects. Shipped worldwide.', feats: [['Free shipping', 'On every order over a modest threshold.'], ['Easy returns', 'Thirty days, no questions, prepaid label.'], ['Made to last', 'Materials chosen for a decade, not a season.']], items: ['Everyday carry tote', 'Studio ceramic set', 'Merino crewneck', 'Desk lamp No. 2'] },
    portfolio: { tag: 'Selected work, 2021 to today. Available for commissions.', feats: [['Direction', 'Concept to final frame, one pair of hands.'], ['Production', 'Small crews, fast turnarounds.'], ['Delivery', 'Print, screen and social cuts included.']], items: ['Brand campaign', 'Editorial series', 'Product film', 'Identity system'] },
    saas: { tag: 'The calm way to run your team. Set up in minutes.', feats: [['Automations', 'Rules that do the busywork for you.'], ['Live dashboards', 'Every metric, updated in real time.'], ['Bank-grade security', 'SSO, audit logs and granular roles.']], items: ['Starter', 'Growth', 'Scale', 'Enterprise'] },
    event: { tag: 'Three days of talks, workshops and late-night demos.', feats: [['40+ speakers', 'Builders sharing what actually worked.'], ['Hands-on labs', 'Bring a laptop, leave with a project.'], ['One venue', 'Everything within a five-minute walk.']], items: ['Opening keynote', 'Design systems lab', 'Founder panel', 'Closing demo night'] },
    landing: { tag: 'A clear idea, beautifully presented. Start in minutes.', feats: [['Fast setup', 'From signup to live in under five minutes.'], ['Made for teams', 'Roles, comments and shared workspaces.'], ['Support that answers', 'Real humans, median reply under an hour.']], items: ['Core', 'Plus', 'Pro', 'Team'] }
  };
  function sectionHtml(kind, title, copy, heroImage) {
    var cards = copy.feats.map(function (f) { return '<article class="card"><h3>' + esc(f[0]) + '</h3><p>' + esc(f[1]) + '</p></article>'; }).join('');
    var tiles = copy.items.map(function (it, i) { return '<figure class="tile t' + (i % 4) + '"><figcaption><b>' + esc(it) + '</b><span>' + esc(title) + '</span></figcaption></figure>'; }).join('');
    var plans = [['Basic', '19'], ['Pro', '49'], ['Team', '99']].map(function (p, i) {
      return '<article class="plan' + (i === 1 ? ' hot' : '') + '"><h3>' + p[0] + '</h3><p class="price">$' + p[1] + '<small>/mo</small></p><ul><li>Everything included</li><li>Priority support</li><li>Cancel anytime</li></ul><a class="btn' + (i === 1 ? ' solid' : '') + '" href="#contact">Choose ' + p[0] + '</a></article>';
    }).join('');
    var map = {
      hero: '<header class="nav"><b>' + esc(title) + '</b><nav><a href="#features">Features</a><a href="#pricing">Pricing</a><a href="#contact">Contact</a></nav><a class="btn solid sm" href="#contact">Get started</a></header>' +
        '<section class="hero"' + (heroImage ? ' style="background-image:linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,.55)),url(' + heroImage + ');background-size:cover;background-position:center"' : '') + '><p class="kicker">' + esc(title) + '</p><h1>' + esc(copy.tag) + '</h1><p class="sub">Built with LokiSites. Edit every word, color and section from the builder.</p><div class="row"><a class="btn solid" href="#contact">Get started</a><a class="btn" href="#features">See how it works</a></div></section>',
      features: '<section id="features" class="sec"><h2>Why ' + esc(title) + '</h2><div class="grid">' + cards + '</div></section>',
      gallery: '<section class="sec"><h2>Highlights</h2><div class="tiles">' + tiles + '</div></section>',
      pricing: '<section id="pricing" class="sec"><h2>Pricing</h2><div class="grid">' + plans + '</div></section>',
      testimonials: '<section class="sec"><h2>What people say</h2><div class="grid">' +
        [['"The best decision we made this year."', 'Maya R.'], ['"Fast, calm and exactly what we needed."', 'Daniel K.'], ['"It paid for itself in the first week."', 'Noa S.']].map(function (q) { return '<blockquote class="card"><p>' + esc(q[0]) + '</p><footer>' + esc(q[1]) + '</footer></blockquote>'; }).join('') + '</div></section>',
      faq: '<section class="sec narrow"><h2>Questions</h2>' +
        [['How do I start?', 'Pick a plan and follow the two-minute setup.'], ['Can I cancel?', 'Anytime, in one click, no phone call.'], ['Do you offer support?', 'Yes, real humans, seven days a week.']].map(function (f) { return '<details><summary>' + esc(f[0]) + '</summary><p>' + esc(f[1]) + '</p></details>'; }).join('') + '</section>',
      contact: '<section id="contact" class="sec narrow"><h2>Get in touch</h2><form class="form" onsubmit="return lsSent(event)"><label>Name<input required placeholder="Your name"></label><label>Email<input type="email" required placeholder="you@example.com"></label><label>Message<textarea rows="4" placeholder="How can we help?"></textarea></label><button class="btn solid" type="submit">Send</button><p class="sent" hidden>Thanks, we will reply soon.</p></form></section>',
      cta: '<section class="sec cta"><h2>Ready when you are.</h2><p>Join thousands already using ' + esc(title) + '.</p><a class="btn solid" href="#contact">Start today</a></section>',
      footer: '<footer class="foot"><b>' + esc(title) + '</b><span>Built with LokiSites</span><span>' + new Date().getFullYear() + '</span></footer>'
    };
    return map[kind] || '';
  }
  function baseCss(site) {
    var dark = site.theme !== 'light';
    var bg = dark ? '#0a0a0a' : '#ffffff', fg = dark ? '#f2f2f2' : '#111111';
    var mut = dark ? '#a3a3a3' : '#525252', line = dark ? '#262626' : '#e5e5e5', card = dark ? '#141414' : '#fafafa';
    var font = (FONTS.find(function (f) { return f.id === site.font; }) || FONTS[0]).stack;
    var onAccent = ['#ffffff', '#d4d4d4', '#a3a3a3'].indexOf(String(site.accent).toLowerCase()) >= 0 ? '#0a0a0a' : '#ffffff';
    return ':root{--accent:' + site.accent + ';--bg:' + bg + ';--fg:' + fg + ';--mut:' + mut + ';--line:' + line + ';--card:' + card + '}' +
      '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font-family:' + font + ';line-height:1.6}a{color:inherit}' +
      '.nav{display:flex;align-items:center;gap:20px;padding:16px 5vw;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--bg);z-index:5}' +
      '.nav nav{display:flex;gap:18px;margin-inline-start:auto}.nav nav a{text-decoration:none;color:var(--mut)}' +
      '.hero{padding:12vh 5vw;text-align:center;background:radial-gradient(900px 420px at 50% -10%,color-mix(in srgb,var(--accent) 22%,transparent),transparent),var(--bg)}' +
      '.kicker{text-transform:uppercase;letter-spacing:.18em;font-size:12px;color:var(--mut)}.hero h1{font-size:clamp(32px,6vw,64px);line-height:1.08;margin:12px auto;max-width:820px;letter-spacing:-.02em}' +
      '.sub{color:var(--mut);max-width:560px;margin:0 auto 26px}.row{display:flex;gap:12px;justify-content:center;flex-wrap:wrap}' +
      '.btn{display:inline-block;padding:12px 22px;border:1px solid var(--line);border-radius:999px;text-decoration:none;font-weight:600;background:transparent;color:var(--fg);cursor:pointer}' +
      '.btn.solid{background:var(--accent);color:' + onAccent + ';border-color:transparent}.btn.sm{padding:8px 16px}' +
      '.sec{padding:72px 5vw}.sec h2{font-size:clamp(24px,4vw,38px);letter-spacing:-.02em;margin:0 0 28px}.narrow{max-width:720px;margin:0 auto}' +
      '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px}' +
      '.card,.plan{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:24px;margin:0}.card p{color:var(--mut)}' +
      '.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}' +
      '.tile{margin:0;min-height:200px;border-radius:18px;display:flex;align-items:flex-end;padding:18px;border:1px solid var(--line);background:linear-gradient(150deg,#2a2a2a,#111)}' +
      '.tile.t1{background:linear-gradient(150deg,#3a3a3a,#161616)}.tile.t2{background:linear-gradient(150deg,#222,#050505)}.tile.t3{background:linear-gradient(150deg,#454545,#1c1c1c)}' +
      '.tile figcaption b{display:block;color:#fff}.tile figcaption span{color:#bdbdbd;font-size:13px}' +
      '.plan.hot{border-color:var(--accent)}.price{font-size:36px;font-weight:800;margin:8px 0}.price small{font-size:14px;color:var(--mut)}' +
      '.plan ul{color:var(--mut);padding-inline-start:18px}details{border-bottom:1px solid var(--line);padding:14px 0}summary{cursor:pointer;font-weight:600}' +
      '.form{display:grid;gap:14px}.form label{display:grid;gap:6px;font-size:14px;color:var(--mut)}' +
      '.form input,.form textarea{padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--fg);font:inherit}' +
      '.cta{text-align:center}.foot{display:flex;gap:16px;flex-wrap:wrap;padding:28px 5vw;border-top:1px solid var(--line);color:var(--mut)}' +
      '@media(max-width:640px){.nav nav{display:none}.sec{padding:48px 5vw}}';
  }
  function buildLocal(prompt, opts) {
    opts = opts || {};
    var kind = opts.kind || kindOf(prompt);
    var title = opts.title || titleFromPrompt(prompt);
    var site = {
      id: opts.id || uid(), title: title, prompt: prompt, kind: kind,
      theme: opts.theme || 'dark', accent: opts.accent || '#ffffff', font: opts.font || 'system',
      sections: (opts.sections || ['hero', 'features', 'gallery', 'pricing', 'testimonials', 'faq', 'contact', 'footer']).slice(),
      heroImage: opts.heroImage || '', serverId: opts.serverId || null, publicUrl: opts.publicUrl || '',
      html: '', css: '', js: 'function lsSent(e){e.preventDefault();var s=e.target.querySelector(".sent");if(s)s.hidden=false;e.target.reset();return false;}\n',
      updated: Date.now()
    };
    var copy = COPY[kind] || COPY.landing;
    site.html = site.sections.map(function (s) { return sectionHtml(s, title, copy, site.heroImage); }).join('\n');
    site.css = baseCss(site);
    return site;
  }
  function assemble(site) {
    return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>' +
      esc(site.title) + '</title>\n<style>\n' + site.css + '\n</style>\n</head>\n<body>\n' + site.html +
      '\n<script>\n' + site.js + '\n</' + 'script>\n</body>\n</html>';
  }

  /* ---------------- AI generation (existing chat API, local fallback) ---------------- */
  async function aiChat(messages) {
    if (window.LZ && typeof LZ.chat === 'function') {
      var out = await LZ.chat(messages, { tier: 'stark', level: 1, maxTokens: 9000 });
      return typeof out === 'string' ? out : (out && (out.text || out.content)) || '';
    }
    var r = await fetch('/api/chat', { method: 'POST', headers: hdrs(true), body: JSON.stringify({ messages: messages, tier: 'stark', level: 1, maxTokens: 9000 }) });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(j.error || ('Chat failed (' + r.status + ')'));
    return j.text || j.content || j.reply || (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
  }
  function extractJson(text) {
    var m = String(text || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch (_) { return null; }
  }
  async function generate(prompt, opts) {
    opts = opts || {};
    S.busy = true; render();
    var draft = buildLocal(prompt, opts);
    S.site = draft; S.tab = 'preview'; persistSite(); render();
    try {
      var sys = 'You are LokiSites, a website builder. Reply with JSON only, no markdown: {"title":"...","html":"body inner HTML only, semantic sections, no script/style tags","css":"complete CSS for that HTML, responsive, black/gray/white palette","js":"small vanilla JS or empty"}. ' +
        'Sections wanted: ' + draft.sections.join(', ') + '. Theme: ' + draft.theme + '. Accent: ' + draft.accent + '. Font stack: ' + ((FONTS.find(function (f) { return f.id === draft.font; }) || FONTS[0]).stack) + '. No external assets or image URLs; use CSS gradients.';
      var text = await aiChat([{ role: 'system', content: sys }, { role: 'user', content: 'Build this website: ' + prompt }]);
      var j = extractJson(text);
      if (j && j.html && j.css) {
        draft.title = String(j.title || draft.title).slice(0, 80);
        draft.html = String(j.html); draft.css = String(j.css);
        if (j.js) draft.js = String(j.js);
        toast('Site generated');
      } else {
        toast('AI reply was not usable, kept the instant draft');
      }
    } catch (e) {
      toast('AI unavailable (' + ((e && e.message) || 'error') + '), kept the instant draft');
    }
    S.busy = false; persistSite(); render();
  }
  async function heroImage() {
    if (!S.site || S.busy) return;
    S.busy = true; render();
    try {
      var r = await fetch('/api/image/generate', { method: 'POST', headers: hdrs(true), body: JSON.stringify({ prompt: 'Website hero image for: ' + S.site.prompt + '. Cinematic, monochrome, no text.', width: 1280, height: 720 }) });
      var j = await r.json().catch(function () { return {}; });
      if (!r.ok || !j.dataUrl) throw new Error(j.error || ('Image failed (' + r.status + ')'));
      S.site.heroImage = j.dataUrl;
      var copy = COPY[S.site.kind] || COPY.landing;
      if (S.site.sections.indexOf('hero') >= 0 && S.site.html.indexOf('class="hero"') >= 0) {
        // rebuild only if the html still looks like our template hero
        S.site.html = S.site.html.replace(/<section class="hero"[^>]*>/, '<section class="hero" style="background-image:linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,.55)),url(' + j.dataUrl + ');background-size:cover;background-position:center">');
      } else {
        S.site.html = sectionHtml('hero', S.site.title, copy, j.dataUrl) + '\n' + S.site.html;
        if (S.site.sections.indexOf('hero') < 0) S.site.sections.unshift('hero');
      }
      toast('Hero image added');
    } catch (e) {
      toast('Image unavailable, keeping gradient hero', true);
    }
    S.busy = false; persistSite(); render();
  }
  function download(name, text, mime) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: mime || 'text/html' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  async function publish() {
    if (!S.site) return;
    if (S.site.serverId) {
      try {
        var r = await fetch('/api/sites/' + S.site.serverId + '/publish', { method: 'POST', headers: hdrs(true), body: JSON.stringify({ published: true }) });
        var j = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error(j.error || ('Publish failed (' + r.status + ')'));
        var url = (j.project && (j.project.publicUrl || j.project.previewUrl)) || S.site.publicUrl || '';
        S.site.publicUrl = url; persistSite(); render();
        if (url) { try { await navigator.clipboard.writeText(url); } catch (_) {} toast('Published, link copied: ' + url); }
        else toast('Published');
        return;
      } catch (e) { toast(e.message, true); return; }
    }
    // local site: no server project to publish, export a standalone HTML file
    download(S.site.title.replace(/[^\w-]+/g, '-').toLowerCase() + '.html', assemble(S.site));
    toast('Exported standalone HTML (open a server site from History to publish a link)');
  }
  async function loadServerList() {
    try {
      var r = await fetch('/api/sites', { headers: hdrs(false) });
      var j = await r.json().catch(function () { return {}; });
      if (r.ok) S.serverList = j.projects || j.sites || j.list || [];
      else S.serverList = [];
    } catch (_) { S.serverList = []; }
    if (S.showHistory) render();
  }
  async function openServerSite(p) {
    S.busy = true; render();
    try {
      var get = async function (path) {
        var r = await fetch('/api/sites/' + p.id + '/file?path=' + encodeURIComponent(path), { headers: hdrs(false) });
        if (!r.ok) return '';
        var j = await r.json().catch(function () { return {}; });
        return j.content || '';
      };
      var full = await get('index.html');
      var site = buildLocal(p.title || 'Server site', { title: p.title || 'Server site', serverId: p.id, publicUrl: p.publicUrl || p.previewUrl || '' });
      if (full) {
        var cssM = full.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
        var jsM = full.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
        var bodyM = full.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        site.css = cssM ? cssM[1] : await get('style.css');
        site.js = jsM ? jsM[1] : await get('script.js');
        site.html = (bodyM ? bodyM[1] : full).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
      }
      S.site = site; S.tab = 'preview'; persistSite();
      toast('Loaded server site, Publish will use its live link');
    } catch (e) { toast('Could not load that site', true); }
    S.busy = false; render();
  }

  /* ---------------- render ---------------- */
  function ensureRoot() {
    if (root) return root;
    root = document.createElement('div');
    root.id = 'ls2Root'; root.className = 'ls2-root';
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'LokiSites');
    document.body.appendChild(root);
    return root;
  }
  function controlsHtml(site) {
    return '<div class="ls2-controls">' +
      '<label>Theme<select id="ls2Theme"><option value="dark"' + (site.theme === 'dark' ? ' selected' : '') + '>Dark</option><option value="light"' + (site.theme === 'light' ? ' selected' : '') + '>Light</option></select></label>' +
      '<label>Font<select id="ls2Font">' + FONTS.map(function (f) { return '<option value="' + f.id + '"' + (site.font === f.id ? ' selected' : '') + '>' + f.name + '</option>'; }).join('') + '</select></label>' +
      '<div class="ls2-field"><span>Accent</span><div class="ls2-swatches">' + SWATCHES.map(function (c) {
        return '<button type="button" class="ls2-sw' + (site.accent.toLowerCase() === c ? ' on' : '') + '" data-accent="' + c + '" style="background:' + c + '" aria-label="Accent ' + c + '"></button>';
      }).join('') + '<input type="color" id="ls2Color" value="' + esc(/^#[0-9a-f]{6}$/i.test(site.accent) ? site.accent : '#ffffff') + '" aria-label="Custom accent color"></div></div>' +
      '<div class="ls2-field"><span>Sections</span><div class="ls2-secchips">' + SECTIONS.map(function (s) {
        return '<button type="button" class="ls2-chip' + (site.sections.indexOf(s) >= 0 ? ' on' : '') + '" data-section="' + s + '">' + s + '</button>';
      }).join('') + '</div></div>' +
      '<button type="button" class="ls2-btn" id="ls2HeroImg" ' + (S.busy ? 'disabled' : '') + '>' + IC.img + 'Hero image</button>' +
      '<button type="button" class="ls2-btn" id="ls2Restyle">Apply theme to CSS</button>' +
      '</div>';
  }
  function historyHtml() {
    if (!S.showHistory) return '';
    var local = S.history.map(function (h) {
      return '<div class="ls2-hrow"><button type="button" class="ls2-hmain" data-open-local="' + h.id + '"><b dir="auto">' + esc(h.title) + '</b><small dir="auto">' + esc(h.prompt || '') + ' · ' + ago(h.updated || Date.now()) + (h.serverId ? ' · server' : '') + '</small></button>' +
        '<button type="button" class="ls2-ib" data-del-local="' + h.id + '" aria-label="Delete">' + IC.trash + '</button></div>';
    }).join('');
    var server = (S.serverList || []).map(function (p, i) {
      return '<div class="ls2-hrow"><button type="button" class="ls2-hmain" data-open-server="' + i + '"><b dir="auto">' + esc(p.title || p.slug || 'Server site') + '</b><small>' + (p.published ? 'Published' : 'Draft') + (p.publicUrl ? ' · ' + esc(p.publicUrl) : '') + '</small></button></div>';
    }).join('');
    return '<aside class="ls2-history"><div class="ls2-hhead"><b>Site history</b><button type="button" class="ls2-ib" id="ls2HistClose" aria-label="Close history">' + IC.close + '</button></div>' +
      '<h3>On this device</h3>' + (local || '<p class="ls2-empty">No sites yet. Describe one above.</p>') +
      '<h3>On your account</h3>' + (S.serverList === null ? '<p class="ls2-empty">Loading...</p>' : (server || '<p class="ls2-empty">No server sites (sign in to see them).</p>')) + '</aside>';
  }
  function render() {
    if (!root || !S.open) return;
    var site = S.site;
    var tabs = ['preview', 'html', 'css', 'js'].map(function (t) {
      return '<button type="button" class="ls2-tab' + (S.tab === t ? ' on' : '') + '" data-tab="' + t + '">' + t.toUpperCase() + '</button>';
    }).join('');
    var devices = [['desktop', IC.desk], ['tablet', IC.tab], ['mobile', IC.phone]].map(function (d) {
      return '<button type="button" class="ls2-ib' + (S.device === d[0] ? ' on' : '') + '" data-device="' + d[0] + '" aria-label="' + d[0] + ' preview" title="' + d[0] + '">' + d[1] + '</button>';
    }).join('');
    var main;
    if (!site) {
      main = '<div class="ls2-home"><h1>What site should we build?</h1>' +
        '<div class="ls2-promptbox"><textarea id="ls2Prompt" rows="3" dir="auto" placeholder="Describe your website, e.g. a coffee roastery with menu, story and subscriptions"></textarea>' +
        '<div class="ls2-promptbar"><span class="ls2-hint">Instant draft first, AI refines it</span><button type="button" class="ls2-btn primary" id="ls2Generate" ' + (S.busy ? 'disabled' : '') + '>' + IC.spark + (S.busy ? 'Building...' : 'Generate site') + '</button></div></div>' +
        '<div class="ls2-templates">' + TEMPLATES.map(function (t) {
          return '<button type="button" class="ls2-tpl" data-template="' + t.id + '"><b>' + t.name + '</b><small dir="auto">' + esc(t.prompt) + '</small></button>';
        }).join('') + '</div></div>';
    } else {
      var editor = S.tab === 'preview'
        ? '<div class="ls2-stage ' + S.device + '"><iframe id="ls2Frame" title="Site preview" sandbox="allow-scripts allow-forms"></iframe></div>'
        : '<textarea id="ls2Code" class="ls2-code" spellcheck="false" dir="ltr" aria-label="' + S.tab.toUpperCase() + ' editor">' + esc(site[S.tab]) + '</textarea>';
      main = '<div class="ls2-work">' +
        '<div class="ls2-side">' +
          '<div class="ls2-promptbox small"><textarea id="ls2Prompt" rows="2" dir="auto" placeholder="Describe a change or a new site">' + esc(site.prompt || '') + '</textarea>' +
          '<div class="ls2-promptbar"><button type="button" class="ls2-btn" id="ls2New">' + IC.plus + 'New</button><button type="button" class="ls2-btn primary" id="ls2Generate" ' + (S.busy ? 'disabled' : '') + '>' + IC.spark + (S.busy ? 'Building...' : 'Regenerate') + '</button></div></div>' +
          controlsHtml(site) +
        '</div>' +
        '<div class="ls2-main"><div class="ls2-toolbar"><div class="ls2-tabs">' + tabs + '</div><span class="ls2-sp"></span>' +
          '<div class="ls2-devices">' + devices + '</div>' +
          '<button type="button" class="ls2-ib" id="ls2Reload" aria-label="Reload preview" title="Reload preview">' + IC.refresh + '</button>' +
          '<button type="button" class="ls2-btn" id="ls2Export">' + IC.dl + 'Export HTML</button>' +
          '<button type="button" class="ls2-btn primary" id="ls2Publish">' + IC.share + (site.serverId ? 'Publish' : 'Publish / Export') + '</button></div>' +
          (site.publicUrl ? '<div class="ls2-live">Live: <a href="' + esc(site.publicUrl) + '" target="_blank" rel="noopener">' + esc(site.publicUrl) + '</a></div>' : '') +
          editor +
        '</div></div>';
    }
    root.innerHTML =
      '<header class="ls2-top"><span class="ls2-brand">' + IC.globe + '<b>LokiSites</b></span>' +
      (site ? '<span class="ls2-title" dir="auto">' + esc(site.title) + '</span>' : '') +
      '<span class="ls2-sp"></span>' +
      '<button type="button" class="ls2-btn" id="ls2HistoryBtn">' + IC.clock + 'History</button>' +
      '<button type="button" class="ls2-ib" id="ls2Close" aria-label="Close LokiSites">' + IC.close + '</button></header>' +
      '<div class="ls2-body">' + main + historyHtml() + '</div>';
    bind();
    if (site && S.tab === 'preview') {
      var fr = $('#ls2Frame', root);
      if (fr) fr.srcdoc = assemble(site);
    }
  }
  function restyle() {
    if (!S.site) return;
    S.site.css = baseCss(S.site);
    persistSite(); render();
    toast('Theme applied to CSS');
  }
  function rebuildSections() {
    if (!S.site) return;
    var copy = COPY[S.site.kind] || COPY.landing;
    S.site.html = S.site.sections.map(function (s) { return sectionHtml(s, S.site.title, copy, S.site.heroImage); }).join('\n');
    persistSite(); render();
  }
  function bind() {
    var close = $('#ls2Close', root); if (close) close.onclick = closeSites;
    var hb = $('#ls2HistoryBtn', root);
    if (hb) hb.onclick = function () { S.showHistory = !S.showHistory; if (S.showHistory && S.serverList === null) loadServerList(); render(); };
    var hc = $('#ls2HistClose', root); if (hc) hc.onclick = function () { S.showHistory = false; render(); };
    var gen = $('#ls2Generate', root);
    if (gen) gen.onclick = function () {
      var p = ($('#ls2Prompt', root) || {}).value || '';
      if (!p.trim()) { toast('Describe the website first', true); return; }
      var opts = S.site ? { theme: S.site.theme, accent: S.site.accent, font: S.site.font, sections: S.site.sections } : {};
      generate(p.trim(), opts);
    };
    var prompt = $('#ls2Prompt', root);
    if (prompt) prompt.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); gen && gen.click(); }
    });
    $$('[data-template]', root).forEach(function (b) {
      b.onclick = function () {
        var t = TEMPLATES.find(function (x) { return x.id === b.dataset.template; });
        if (t) generate(t.prompt, { kind: t.id === 'landing' ? 'landing' : t.id, sections: t.sections });
      };
    });
    var nw = $('#ls2New', root);
    if (nw) nw.onclick = function () { S.site = null; render(); var p = $('#ls2Prompt', root); if (p) p.focus(); };
    $$('[data-tab]', root).forEach(function (b) { b.onclick = function () { S.tab = b.dataset.tab; render(); }; });
    $$('[data-device]', root).forEach(function (b) { b.onclick = function () { S.device = b.dataset.device; if (S.tab !== 'preview') S.tab = 'preview'; render(); }; });
    var code = $('#ls2Code', root), codeTimer = 0;
    if (code) code.addEventListener('input', function () {
      S.site[S.tab] = code.value;
      clearTimeout(codeTimer);
      codeTimer = setTimeout(persistSite, 600);
    });
    var theme = $('#ls2Theme', root);
    if (theme) theme.onchange = function () { S.site.theme = theme.value; restyle(); };
    var font = $('#ls2Font', root);
    if (font) font.onchange = function () { S.site.font = font.value; restyle(); };
    $$('[data-accent]', root).forEach(function (b) {
      b.onclick = function () { S.site.accent = b.dataset.accent; restyle(); };
    });
    var color = $('#ls2Color', root);
    if (color) color.oninput = function () { S.site.accent = color.value; clearTimeout(color._t); color._t = setTimeout(restyle, 350); };
    $$('[data-section]', root).forEach(function (b) {
      b.onclick = function () {
        var s = b.dataset.section, i = S.site.sections.indexOf(s);
        if (i >= 0) S.site.sections.splice(i, 1);
        else S.site.sections = SECTIONS.filter(function (x) { return x === s || S.site.sections.indexOf(x) >= 0; });
        rebuildSections();
      };
    });
    var hi = $('#ls2HeroImg', root); if (hi) hi.onclick = heroImage;
    var rs = $('#ls2Restyle', root); if (rs) rs.onclick = restyle;
    var ex = $('#ls2Export', root);
    if (ex) ex.onclick = function () { download(S.site.title.replace(/[^\w-]+/g, '-').toLowerCase() + '.html', assemble(S.site)); toast('Exported HTML'); };
    var pub = $('#ls2Publish', root); if (pub) pub.onclick = publish;
    var rel = $('#ls2Reload', root);
    if (rel) rel.onclick = function () { S.tab = 'preview'; render(); };
    $$('[data-open-local]', root).forEach(function (b) {
      b.onclick = function () {
        var h = S.history.find(function (x) { return x.id === b.dataset.openLocal; });
        if (h) { S.site = JSON.parse(JSON.stringify(h)); S.tab = 'preview'; S.showHistory = false; render(); }
      };
    });
    $$('[data-del-local]', root).forEach(function (b) {
      b.onclick = function () {
        S.history = S.history.filter(function (x) { return x.id !== b.dataset.delLocal; });
        saveHistory(); render();
      };
    });
    $$('[data-open-server]', root).forEach(function (b) {
      b.onclick = function () { var p = (S.serverList || [])[Number(b.dataset.openServer)]; if (p) { S.showHistory = false; openServerSite(p); } };
    });
  }

  /* ---------------- open / close / entry points ---------------- */
  function openSites() {
    ensureRoot();
    S.open = true;
    root.classList.add('on');
    document.body.classList.add('ls2-open');
    if (!S.site && S.history.length) S.site = JSON.parse(JSON.stringify(S.history[0]));
    render();
  }
  function closeSites() {
    S.open = false;
    if (root) root.classList.remove('on');
    document.body.classList.remove('ls2-open');
    if (location.hash.indexOf('#sites') === 0) history.replaceState(null, '', location.pathname + location.search);
  }
  function fromHash() {
    if (location.hash.indexOf('#sites') === 0) openSites();
    else if (S.open) closeSites();
  }
  addEventListener('hashchange', fromHash);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.open) closeSites(); });
  function wireButton() {
    var b = document.getElementById('openSites');
    if (b && !b._ls2) { b._ls2 = 1; b.addEventListener('click', function () { openSites(); document.body.classList.remove('sb-open'); }); }
  }
  function injectPlus() {
    var m = document.getElementById('plusMenu');
    if (!m || m.querySelector('.plus-sites')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'plus-sites';
    b.innerHTML = IC.globe + ' <span>Build a website (LokiSites)</span><i>New</i>';
    b.onclick = function (ev) { ev.stopPropagation(); openSites(); };
    m.insertBefore(b, m.firstChild);
  }
  function injectHomeCard() {
    var e = document.querySelector('#messages .empty');
    if (!e || e.querySelector('.ls2-home-card')) return;
    var a = document.createElement('button');
    a.type = 'button'; a.className = 'ls2-home-card';
    a.innerHTML = '<span class="ls2-hc-ic">' + IC.globe + '</span><span class="ls2-hc-t" dir="auto"><b>LokiSites <i>NEW</i></b><small dir="auto">Describe a website. Preview it, edit it, publish it.</small></span><span class="ls2-hc-go">Build a website</span>';
    a.onclick = openSites;
    var chips = e.querySelector('.chips');
    if (chips) e.insertBefore(a, chips); else e.appendChild(a);
  }
  function watchUi() {
    var raf = 0;
    var mo = new MutationObserver(function () {
      if (raf) return;
      raf = requestAnimationFrame(function () { raf = 0; wireButton(); injectPlus(); injectHomeCard(); });
    });
    if (document.body) mo.observe(document.body, { childList: true, subtree: true });
    wireButton(); injectPlus(); injectHomeCard();
  }
  function init() { watchUi(); if (location.hash.indexOf('#sites') === 0) setTimeout(fromHash, 300); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.LZSites = { open: openSites, close: closeSites, _state: S, _buildLocal: buildLocal, _assemble: assemble };
})();
