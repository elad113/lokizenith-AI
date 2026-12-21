/* RD41 pages: Images (own images only), Space (Files / Images), Model Generator. Opened via the rd41:open event. */
(function(){
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const S = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const IC = {
    x: S('<path d="M6 6l12 12M18 6 6 18"/>'), back: S('<path d="M15 5l-7 7 7 7"/>'),
    img: S('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5"/>'),
    file: S('<path d="M14 3.5H7.5A2 2 0 0 0 5.5 5.5v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5"/>'),
    dl: S('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>'), open: S('<path d="M14 4h6v6M20 4l-8.5 8.5M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>'),
    cube: S('<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>'),
    search: S('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>'), lock: S('<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
    edit: S('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'), spark: S('<path d="M12 3.5 13.8 9 19.5 10.8 13.8 12.6 12 18.5 10.2 12.6 4.5 10.8 10.2 9z"/>'),
    up: S('<path d="M12 19V8M7.5 12.5 12 8l4.5 4.5M5 4.5h14"/>'), empty: S('<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M4 14h4l1.5 2h5L16 14h4"/>')
  };
  const convs = () => { try { const st = (window.App && window.App.state) || null; return (st && Array.isArray(st.convs)) ? st.convs : []; } catch(_){ return []; } };
  function collect(){
    const imgs = [], files = [];
    for (const c of convs()) for (const m of (c.messages || [])) {
      const ts = m.ts || c.updated || c.created || 0;
      for (const a of (m.attachments || [])) { const src = a.dataUrl || a.url; if (!src) continue;
        if (a.kind === 'image' || /^data:image\//.test(src)) imgs.push({ src, name: a.name || 'Uploaded image', from: 'Uploaded', conv: c, ts });
        else files.push({ src, name: a.name || 'file', size: a.size, mime: a.mime || '', from: 'Uploaded', conv: c, ts }); }
      if (m.role !== 'user') {
        for (const im of (m.images || [])) { const src = im.dataUrl || im.url || im.src; if (src) imgs.push({ src, name: im.prompt || 'Generated image', from: 'Created', conv: c, ts }); }
        for (const im of (m.inlineImages || [])) { const src = (im && (im.full || im.src || im.url || im.dataUrl)) || ''; if (src) imgs.push({ src, name: im.alt || im.q || 'Generated image', from: 'Created', conv: c, ts }); }
        for (const f of (m.files || [])) { if (f.dataUrl || f.url) files.push({ src: f.dataUrl || f.url, name: f.name || 'file', size: f.size, mime: f.mime || '', from: 'Created', conv: c, ts }); }
      }
    }
    imgs.sort((a, b) => b.ts - a.ts); files.sort((a, b) => b.ts - a.ts); return { imgs, files };
  }
  const fmtSize = n => !n ? '' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  const ext = n => (String(n).split('.').pop() || '').slice(0, 5).toUpperCase();
  const day = ts => ts ? new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
  function shell(id, title, sub, body){
    close(); const p = document.createElement('div'); p.className = 'rdp'; p.id = 'rdp-' + id; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', title);
    p.innerHTML = '<div class="rdp-in"><header class="rdp-head"><button type="button" class="rdp-ic rdp-x" aria-label="Close">' + IC.back + '</button><div class="rdp-tt"><h1>' + esc(title) + '</h1><p>' + esc(sub) + '</p></div><div class="rdp-acts"></div></header><div class="rdp-body">' + body + '</div></div>';
    document.body.appendChild(p); document.documentElement.classList.add('rdp-open');
    p.querySelector('.rdp-x').onclick = close; requestAnimationFrame(() => p.classList.add('in'));
    return p;
  }
  function close(){ document.querySelectorAll('.rdp').forEach(e => e.remove()); document.documentElement.classList.remove('rdp-open'); }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('.rdp') && !$('.rdp-lb')) close(); });
  function download(src, name){ const a = document.createElement('a'); a.href = src; a.download = name || 'file'; document.body.appendChild(a); a.click(); a.remove(); }
  function openConv(c){ close(); try { if (typeof selectConv === 'function') selectConv(c.id); } catch(_){} }
  function lightbox(list, i){
    const lb = document.createElement('div'); lb.className = 'rdp-lb';
    const draw = () => { const it = list[i]; lb.innerHTML = '<img alt="" src="' + esc(it.src) + '"><div class="rdp-lb-bar"><span>' + esc(it.name).slice(0, 80) + '</span><button data-dl>' + IC.dl + 'Download</button><button data-go>' + IC.open + 'Open chat</button><button data-x aria-label="Close">' + IC.x + '</button></div>' + (list.length > 1 ? '<button class="rdp-lb-nav l" data-p aria-label="Previous">' + IC.back + '</button><button class="rdp-lb-nav r" data-n aria-label="Next">' + IC.back + '</button>' : ''); };
    draw(); document.body.appendChild(lb);
    lb.onclick = e => { const t = e.target.closest('button'); if (!t){ if (e.target === lb) lb.remove(); return; }
      if (t.hasAttribute('data-x')) lb.remove(); else if (t.hasAttribute('data-dl')) download(list[i].src, (list[i].name || 'image').slice(0, 40) + '.png'); else if (t.hasAttribute('data-go')){ lb.remove(); openConv(list[i].conv); }
      else if (t.hasAttribute('data-p')){ i = (i - 1 + list.length) % list.length; draw(); } else if (t.hasAttribute('data-n')){ i = (i + 1) % list.length; draw(); } };
  }
  const emptyBox = (t, s) => '<div class="rdp-empty"><span>' + IC.empty + '</span><b>' + esc(t) + '</b><small>' + esc(s) + '</small></div>';
  function gridImgs(list){ if (!list.length) return emptyBox('No images yet', 'Images you upload or create in your chats show up here. Only you can see them.');
    return '<div class="rdp-grid">' + list.map((it, i) => '<button type="button" class="rdp-tile" data-i="' + i + '"><img loading="lazy" alt="" src="' + esc(it.src) + '" onerror="var t=this.closest(\'.rdp-tile\');if(t){t.style.display=\'none\';t.dataset.broken=\'1\';var p=t.closest(\'.rdp\');if(p&&window.RD41Recount)window.RD41Recount(p)}"><span class="rdp-tag">' + it.from + '</span></button>').join('') + '</div>'; }
  function listFiles(list){ if (!list.length) return emptyBox('No files yet', 'Files you upload or create in chats (code, documents, 3D models) show up here.');
    return '<div class="rdp-files">' + list.map((f, i) => '<div class="rdp-file"><span class="rdp-fext">' + (esc(ext(f.name)) || IC.file) + '</span><div class="rdp-fmeta"><b dir="auto">' + esc(f.name) + '</b><small>' + [f.from, fmtSize(f.size), day(f.ts)].filter(Boolean).join(' · ') + '</small></div><button type="button" class="rdp-ic" data-fo="' + i + '" title="Open chat" aria-label="Open chat">' + IC.open + '</button><button type="button" class="rdp-ic" data-fd="' + i + '" title="Download" aria-label="Download">' + IC.dl + '</button></div>').join('') + '</div>'; }
  function bindImgs(root, list){ root.querySelectorAll('[data-i]').forEach(b => b.onclick = () => lightbox(list, +b.dataset.i)); }
  function bindFiles(root, list){ root.querySelectorAll('[data-fd]').forEach(b => b.onclick = () => download(list[+b.dataset.fd].src, list[+b.dataset.fd].name)); root.querySelectorAll('[data-fo]').forEach(b => b.onclick = () => openConv(list[+b.dataset.fo].conv)); }

  window.RD41Recount = function(p){
    if (!p) return;
    const tiles = [...p.querySelectorAll('.rdp-tile')];
    if (!tiles.length) return;
    const n = tiles.filter(t => t.dataset.broken !== '1').length;
    const sub = p.querySelector('.rdp-tt p');
    if (sub && /image/.test(sub.textContent || '')) {
      if (p.id === 'rdp-images') sub.textContent = n + ' image' + (n === 1 ? '' : 's') + ' from your chats';
      else if (p.id === 'rdp-space') sub.textContent = (sub.textContent || '').replace(/\d+ images/, n + ' images');
    }
    const badge = p.querySelector('[data-t="images"] i');
    if (badge) badge.textContent = String(n);
  };
  const privacy = '<div class="rdp-priv">' + IC.lock + '<span>Private. Only your own images are shown here, never other people\'s.</span></div>';

  function openImages(){
    const { imgs } = collect(); let f = 'all';
    const p = shell('images', 'Images', imgs.length + ' image' + (imgs.length === 1 ? '' : 's') + ' from your chats', privacy + '<div class="rdp-seg" role="tablist"><button class="on" data-f="all">All</button><button data-f="Created">Created</button><button data-f="Uploaded">Uploaded</button></div><div class="rdp-c"></div>');
    const draw = () => { const l = f === 'all' ? imgs : imgs.filter(x => x.from === f); const c = $('.rdp-c', p); c.innerHTML = gridImgs(l); bindImgs(c, l); };
    p.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { f = b.dataset.f; p.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('on', x === b)); draw(); }); draw();
  }
  function openSpace(tab){
    const { imgs, files } = collect(); let t = tab || 'files', q = '';
    const p = shell('space', 'Space', files.length + ' files · ' + imgs.length + ' images', '<div class="rdp-tools"><div class="rdp-seg" role="tablist"><button data-t="files">' + IC.file + 'Files <i>' + files.length + '</i></button><button data-t="images">' + IC.img + 'Images <i>' + imgs.length + '</i></button></div><label class="rdp-search">' + IC.search + '<input placeholder="Search your space" aria-label="Search"></label></div><div class="rdp-c"></div>' + privacy);
    const draw = () => { p.querySelectorAll('[data-t]').forEach(x => x.classList.toggle('on', x.dataset.t === t)); const c = $('.rdp-c', p); const m = x => !q || String(x.name).toLowerCase().includes(q);
      if (t === 'files'){ const l = files.filter(m); c.innerHTML = listFiles(l); bindFiles(c, l); } else { const l = imgs.filter(m); c.innerHTML = gridImgs(l); bindImgs(c, l); } };
    p.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { t = b.dataset.t; draw(); });
    $('.rdp-search input', p).oninput = e => { q = e.target.value.trim().toLowerCase(); draw(); }; draw();
  }

  /* ---------------- Model Generator ---------------- */
  const M = { busy: false, last: null, ref: null, history: [] };
  function openModel(){
    const p = shell('model3d', 'Model Generator', 'Describe a 3D model and get a .dae file with a preview picture',
      '<div class="rdm3"><div class="rdm3-stage"><div class="rdm3-view">' + (M.last ? '' : '<div class="rdm3-ph">' + IC.cube + '<b>Your model appears here</b><small>Collada (.dae) for Blender, OpenSimulator and Second Life, plus a preview picture</small></div>') + '</div><div class="rdm3-files"></div></div>'
      + '<div class="rdm3-side"><label class="rdm3-lbl">Describe it</label><textarea class="rdm3-in" rows="4" placeholder="A low-poly wooden fishing boat with a small cabin"></textarea>'
      + '<div class="rdm3-row"><label class="rdm3-ref">' + IC.up + '<span>Reference photo (optional)</span><input type="file" accept="image/*" hidden></label></div>'
      + '<button type="button" class="rdm3-go">' + IC.spark + 'Generate model</button>'
      + '<div class="rdm3-edit" hidden><label class="rdm3-lbl">' + IC.edit + ' Edit mode</label><textarea class="rdm3-ein" rows="3" placeholder="Make the cabin taller and add a mast"></textarea><button type="button" class="rdm3-ego">Apply edit</button></div>'
      + '<p class="rdm3-note">If texturing fails, you still get the model without textures.</p><div class="rdm3-status" role="status"></div><div class="rdm3-hist"></div></div></div>');
    const st = $('.rdm3-status', p);
    const show = () => { if (!M.last) return; const j = M.last; const v = $('.rdm3-view', p);
      v.innerHTML = j.preview ? '<img alt="Model preview" src="' + esc(j.preview) + '">' : '<div class="rdm3-ph">' + IC.cube + '<b>' + esc(j.title || 'Model') + '</b><small>No preview picture was returned</small></div>';
      const fl = (j.files || []); $('.rdm3-files', p).innerHTML = '<div class="rdm3-ftitle"><b dir="auto">' + esc(j.title || 'Model') + '</b><small>' + (j.kind === 'textured' ? 'Textured' : 'Untextured') + (j.stats && j.stats.tris ? ' · ' + j.stats.tris + ' triangles' : '') + '</small></div>'
        + fl.map((f, i) => '<button type="button" class="rdm3-file" data-i="' + i + '"><span class="rdp-fext">' + esc(ext(f.name)) + '</span><span dir="auto">' + esc(f.name) + '</span>' + IC.dl + '</button>').join('') + (j.preview ? '<button type="button" class="rdm3-file" data-pv><span class="rdp-fext">IMG</span><span>preview picture</span>' + IC.dl + '</button>' : '');
      $('.rdm3-files', p).querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const f = fl[+b.dataset.i]; download(f.dataUrl, f.name); });
      const pv = $('.rdm3-files [data-pv]', p); if (pv) pv.onclick = () => download(j.preview, (j.title || 'model') + '-preview.' + (/svg/.test(j.preview.slice(0, 30)) ? 'svg' : 'png'));
      $('.rdm3-edit', p).hidden = false;
      $('.rdm3-hist', p).innerHTML = M.history.length > 1 ? '<label class="rdm3-lbl">Versions</label>' + M.history.map((h, i) => '<button type="button" class="rdm3-v' + (h === M.last ? ' on' : '') + '" data-v="' + i + '">v' + (i + 1) + ' · ' + esc(h.title || '').slice(0, 28) + '</button>').join('') : '';
      $('.rdm3-hist', p).querySelectorAll('[data-v]').forEach(b => b.onclick = () => { M.last = M.history[+b.dataset.v]; show(); });
    };
    async function gen(prompt, isEdit){
      if (M.busy || !prompt) return; M.busy = true; p.classList.add('busy'); st.textContent = isEdit ? 'Applying your edit...' : 'Sculpting the model... this can take up to a minute';
      const t0 = Date.now();
      try { const hd = {'Content-Type': 'application/json'}; const tk = localStorage.getItem('lz.authToken'); if (tk) hd['x-lz-token'] = tk;
        const body = { prompt }; if (M.ref && !isEdit) body.image = M.ref;
        const r = await fetch('/api/model3d/generate', { method: 'POST', headers: hd, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.message || j.error || 'Could not build the model, please try again.');
        j._prompt = prompt; M.last = j; M.history.push(j); show(); st.textContent = 'Done in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s';
      } catch(e){ st.textContent = e.message; st.classList.add('bad'); setTimeout(() => st.classList.remove('bad'), 4000); }
      finally { M.busy = false; p.classList.remove('busy'); }
    }
    $('.rdm3-go', p).onclick = () => gen($('.rdm3-in', p).value.trim(), false);
    $('.rdm3-ego', p).onclick = () => { const e = $('.rdm3-ein', p).value.trim(); if (!e || !M.last) return; gen((M.last._prompt || M.last.title || '') + '. Same model, but change: ' + e, true); };
    $('.rdm3-ref input', p).onchange = e => { const f = e.target.files && e.target.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { M.ref = rd.result; $('.rdm3-ref span', p).textContent = f.name; }; rd.readAsDataURL(f); };
    show();
  }

  /* ---------------- Labs: every lab tool as a page ---------------- */
  function openLabs(){
    const L = (window.App && Array.isArray(App.LABS)) ? App.LABS : [];
    const p = shell('labs', 'Labs', L.length + ' tools: research, builders, calculators and more', L.length ? '<div class="rdl-grid">' + L.map((l, i) => '<button type="button" class="rdl-tile" data-lab="' + esc(l.id) + '"><span class="rdl-ti">' + (/^<svg/.test(l.icon || '') ? l.icon : IC.spark) + '</span><span class="rdl-tt"><b>' + esc(l.name) + (l.isNew ? ' <em>New</em>' : '') + '</b><small>' + esc(l.desc || '') + '</small></span><span class="rdl-tag">' + (l.both ? 'All models' : 'Stark') + '</span></button>').join('') + '</div>' : emptyBox('Labs are loading', 'Try again in a moment.'));
    p.querySelectorAll('[data-lab]').forEach(b => b.onclick = () => { const id = b.dataset.lab; close(); try { App.openLab(id); } catch(e){ console.warn(e); } });
  }
  window.addEventListener('rd41:open', e => { const d = e.detail; if (d === 'images') openImages(); else if (d === 'space') openSpace(); else if (d === 'model3d') { if (window.LZModel3D) window.LZModel3D.open(); else openModel(); } else if (d === 'labs') openLabs(); });
  window.rd41Pages = { openImages, openSpace, openModel, openLabs, close };
})();
