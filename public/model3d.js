/* Lokizenith 3D Model Generator (standalone page).
   window.LZModel3D.open() renders a full-screen page inside the main content
   area (sidebar preserved). Auto-opens on #model3d / #3d.
   Prompt -> instant local procedural model (Three.js, canvas textures) with
   progress steps, optionally enhanced by POST /api/model3d/generate (server
   GLB replaces the draft when it arrives; any failure keeps the draft).
   Export: GLB (own exporter, embedded textures), OBJ+MTL, DAE (COLLADA), PNG snapshot.
   No emojis. UI is rd41 black / gray / white; the model itself is colored. */
(function () {
  'use strict';
  if (window.LZModel3D) return;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var clamp = function (x, a, b) { return Math.min(b, Math.max(a, x)); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var frame = function () { return new Promise(function (r) { requestAnimationFrame(r); }); };

  function S(p) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>'; }
  var IC = {
    back: S('<path d="M15 5l-7 7 7 7"/>'),
    cube: S('<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>'),
    spark: S('<path d="M12 3.5 13.8 9 19.5 10.8 13.8 12.6 12 18.5 10.2 12.6 4.5 10.8 10.2 9z"/>'),
    dl: S('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>'),
    check: S('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    wire: S('<path d="M4 4h16v16H4z"/><path d="M4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16"/>'),
    tex: S('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5"/>'),
    rot: S('<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 3.5V8h-4.5"/>'),
    bg: S('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none"/>'),
    grid: S('<path d="M4 20 9 4M9.5 20 14.5 4M15 20l5-16M3 15h18M4.5 9.5h15"/>'),
    reset: S('<circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>'),
    hist: S('<path d="M4 12a8 8 0 1 1 2.3 5.6"/><path d="M4 20.5V16h4.5"/><path d="M12 8v4.5l3 1.8"/>'),
    cam: S('<path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.4"/>')
  };

  /* ---------------- prompt interpretation ---------------- */
  var KINDS = [
    ['spaceship', /spaceship|space ship|rocket|starship|ufo|spacecraft|airplane|plane|jet|חללית|טיל|מטוס/i],
    ['robot', /robot|android|mech|cyborg|droid|רובוט/i],
    ['car', /\bcar\b|truck|vehicle|automobile|bus|motorcycle|bike|רכב|מכונית|אוטו|משאית|אופנוע/i],
    ['building', /skyscraper|tower|office building|apartment|building|בניין|מגדל|בנין/i],
    ['house', /house|home|cottage|cabin|castle|villa|בית|טירה|בקתה|וילה/i],
    ['tree', /tree|forest|nature|garden|plant|flower|pine|oak|עץ|יער|טבע|גן|צמח|פרח/i],
    ['chair', /chair|sofa|couch|table|desk|furniture|lamp|bed|shelf|כיסא|כסא|ספה|שולחן|רהיט|מנורה|מיטה/i],
    ['animal', /dog|cat|horse|bird|fish|dragon|elephant|lion|bear|rabbit|fox|owl|animal|כלב|חתול|סוס|ציפור|דג|דרקון|פיל|אריה|דוב|ארנב|שועל|ינשוף|חיה/i]
  ];
  var COLOR_WORDS = [
    [/red|crimson|אדום|אדומה/i, '#b23a2e'], [/blue|azure|כחול|כחולה/i, '#2e5fa3'],
    [/green|ירוק|ירוקה/i, '#3d7a44'], [/yellow|golden|gold|צהוב|זהב|זהוב/i, '#c9a227'],
    [/orange|כתום/i, '#c96a2b'], [/purple|violet|סגול/i, '#6b4a9e'],
    [/pink|ורוד/i, '#c97b9b'], [/black|שחור|שחורה/i, '#26262a'],
    [/white|לבן|לבנה/i, '#e8e6e0'], [/gray|grey|אפור/i, '#8a8d91'],
    [/brown|חום/i, '#7a5230'], [/silver|כסף|כסוף/i, '#b9bec6'],
    [/teal|turquoise|טורקיז/i, '#2b7f7a']
  ];
  function hashSeed(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function interpret(prompt) {
    var p = String(prompt || '');
    var kind = 'generic';
    for (var i = 0; i < KINDS.length; i++) if (KINDS[i][1].test(p)) { kind = KINDS[i][0]; break; }
    var color = null;
    for (var j = 0; j < COLOR_WORDS.length; j++) if (COLOR_WORDS[j][0].test(p)) { color = COLOR_WORDS[j][1]; break; }
    var floorsM = p.match(/(\d+)\s*(floors?|stories|storeys|קומות)/i);
    return {
      kind: kind,
      color: color,
      seed: hashSeed(p.toLowerCase().trim() || 'model'),
      tall: /tall|high|גבוה/i.test(p),
      big: /\bbig\b|large|huge|giant|גדול|ענק/i.test(p),
      small: /small|tiny|mini|קטן/i.test(p),
      wood: /wood|wooden|עץ|מעץ/i.test(p) && kind !== 'tree',
      metal: /metal|steel|chrome|מתכת|פלדה/i.test(p),
      glass: /glass|זכוכית/i.test(p),
      night: /night|לילה/i.test(p),
      snow: /snow|winter|שלג|חורף/i.test(p),
      floors: floorsM ? clamp(parseInt(floorsM[1], 10), 2, 24) : null,
      subtype: /castle|טירה/i.test(p) ? 'castle'
        : /rocket|טיל/i.test(p) ? 'rocket'
        : /plane|airplane|jet|מטוס/i.test(p) ? 'plane'
        : /sofa|couch|ספה/i.test(p) ? 'sofa'
        : /table|desk|שולחן/i.test(p) ? 'table'
        : /lamp|מנורה/i.test(p) ? 'lamp'
        : /bird|owl|ציפור|ינשוף/i.test(p) ? 'bird'
        : /fish|דג/i.test(p) ? 'fish'
        : /dragon|דרקון/i.test(p) ? 'dragon'
        : /cat|חתול/i.test(p) ? 'cat'
        : /truck|משאית/i.test(p) ? 'truck'
        : /forest|יער/i.test(p) ? 'forest' : ''
    };
  }
  function titleFor(prompt, spec) {
    var t = String(prompt || '').trim().replace(/\s+/g, ' ');
    if (t.length > 52) t = t.slice(0, 52).trim() + '...';
    if (t) return t.charAt(0).toUpperCase() + t.slice(1);
    return { house: 'House', building: 'Building', car: 'Car', robot: 'Robot', tree: 'Tree',
      chair: 'Furniture', animal: 'Animal', spaceship: 'Spaceship', generic: 'Sculpture' }[spec.kind] || '3D model';
  }
  function slugify(t) {
    return String(t || 'model').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'model';
  }

  /* ---------------- canvas textures ---------------- */
  function shade(hex, f) {
    var m = String(hex).match(/rgb\((\d+),(\d+),(\d+)\)/);
    var n = parseInt(String(hex).replace('#', ''), 16);
    var r = clamp(Math.round((m ? +m[1] : (n >> 16) & 255) * f), 0, 255);
    var g = clamp(Math.round((m ? +m[2] : (n >> 8) & 255) * f), 0, 255);
    var b = clamp(Math.round((m ? +m[3] : n & 255) * f), 0, 255);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  var texCache = {};
  function makeTexture(THREE, kind, base) {
    var key = kind + '|' + base;
    if (texCache[key]) return texCache[key];
    var c = document.createElement('canvas'); c.width = c.height = 256;
    var x = c.getContext('2d');
    var R = rng(hashSeed(key));
    var noise = function (n, alpha, dark) {
      for (var i = 0; i < n; i++) {
        x.fillStyle = dark && R() < 0.5 ? 'rgba(0,0,0,' + (alpha * R()) + ')' : 'rgba(255,255,255,' + (alpha * R()) + ')';
        x.fillRect(R() * 256, R() * 256, 1 + R() * 3, 1 + R() * 3);
      }
    };
    x.fillStyle = base; x.fillRect(0, 0, 256, 256);
    if (kind === 'brick') {
      x.fillStyle = '#cfc8ba'; x.fillRect(0, 0, 256, 256);
      var bh = 21, bw = 62;
      for (var row = 0; row * bh < 256 + bh; row++) {
        var off = (row % 2) * (bw / 2);
        for (var col = -1; col * bw < 256 + bw; col++) {
          x.fillStyle = shade(base, 0.82 + R() * 0.36);
          x.fillRect(col * bw + off + 2, row * bh + 2, bw - 4, bh - 4);
          x.fillStyle = 'rgba(255,255,255,.10)';
          x.fillRect(col * bw + off + 2, row * bh + 2, bw - 4, 3);
        }
      }
      noise(900, 0.16, true);
    } else if (kind === 'wood') {
      for (var py = 0; py < 256; py += 64) {
        x.fillStyle = shade(base, 0.9 + R() * 0.2); x.fillRect(0, py, 256, 64);
        for (var gLine = 0; gLine < 26; gLine++) {
          x.strokeStyle = 'rgba(40,22,8,' + (0.08 + R() * 0.16) + ')';
          x.lineWidth = 1 + R() * 1.6; x.beginPath();
          var gy = py + 4 + R() * 56; x.moveTo(0, gy);
          for (var gx = 0; gx <= 256; gx += 32) x.lineTo(gx, gy + Math.sin(gx / 40 + R() * 6) * 2.4);
          x.stroke();
        }
        x.fillStyle = 'rgba(0,0,0,.45)'; x.fillRect(0, py, 256, 2);
        x.fillStyle = 'rgba(0,0,0,.35)'; x.fillRect(R() * 256, py, 2, 64);
      }
      noise(500, 0.1, true);
    } else if (kind === 'bark') {
      for (var bx = 0; bx < 256; bx += 10) {
        x.fillStyle = shade(base, 0.72 + R() * 0.5);
        x.fillRect(bx, 0, 7 + R() * 5, 256);
        x.fillStyle = 'rgba(0,0,0,.4)';
        x.fillRect(bx + 6 + R() * 4, R() * 60, 2, 90 + R() * 160);
      }
      noise(700, 0.18, true);
    } else if (kind === 'grass') {
      for (var gi = 0; gi < 5200; gi++) {
        x.strokeStyle = shade(base, 0.65 + R() * 0.75);
        x.lineWidth = 1.3;
        var gx2 = R() * 256, gy2 = R() * 256;
        x.beginPath(); x.moveTo(gx2, gy2); x.lineTo(gx2 + (R() - 0.5) * 5, gy2 - 4 - R() * 7); x.stroke();
      }
      noise(260, 0.12, true);
    } else if (kind === 'leaf') {
      for (var li = 0; li < 1500; li++) {
        x.fillStyle = shade(base, 0.6 + R() * 0.85);
        x.save(); x.translate(R() * 256, R() * 256); x.rotate(R() * 6.28);
        x.beginPath(); x.ellipse(0, 0, 3 + R() * 6, 2 + R() * 3.4, 0, 0, 6.29); x.fill(); x.restore();
      }
      noise(300, 0.1, true);
    } else if (kind === 'shingle') {
      var sh = 34, sw = 42;
      for (var srow = 0; srow * sh < 256 + sh; srow++) {
        var soff = (srow % 2) * (sw / 2);
        for (var scol = -1; scol * sw < 256 + sw; scol++) {
          x.fillStyle = shade(base, 0.8 + R() * 0.4);
          x.fillRect(scol * sw + soff + 1, srow * sh, sw - 2, sh - 2);
          x.fillStyle = 'rgba(0,0,0,.38)';
          x.fillRect(scol * sw + soff + 1, srow * sh + sh - 6, sw - 2, 4);
          x.fillStyle = 'rgba(255,255,255,.12)';
          x.fillRect(scol * sw + soff + 1, srow * sh, sw - 2, 3);
        }
      }
      noise(600, 0.14, true);
    } else if (kind === 'metal' || kind === 'panel') {
      var grad = x.createLinearGradient(0, 0, 256, 256);
      grad.addColorStop(0, shade(base, 1.14)); grad.addColorStop(0.5, shade(base, 0.94)); grad.addColorStop(1, shade(base, 1.08));
      x.fillStyle = grad; x.fillRect(0, 0, 256, 256);
      for (var mi = 0; mi < 340; mi++) {
        x.strokeStyle = 'rgba(255,255,255,' + (0.03 + R() * 0.06) + ')';
        var my = R() * 256; x.beginPath(); x.moveTo(0, my); x.lineTo(256, my + (R() - 0.5) * 8); x.stroke();
      }
      if (kind === 'panel') {
        x.strokeStyle = 'rgba(0,0,0,.5)'; x.lineWidth = 2.4;
        x.strokeRect(4, 4, 248, 248); x.beginPath();
        x.moveTo(128, 4); x.lineTo(128, 252); x.moveTo(4, 128); x.lineTo(252, 128); x.stroke();
        x.fillStyle = 'rgba(0,0,0,.55)';
        [[16, 16], [240, 16], [16, 240], [240, 240], [128, 16], [128, 240], [16, 128], [240, 128]].forEach(function (pt) {
          x.beginPath(); x.arc(pt[0], pt[1], 4.4, 0, 6.29); x.fill();
          x.fillStyle = 'rgba(255,255,255,.35)'; x.beginPath(); x.arc(pt[0] - 1.4, pt[1] - 1.4, 1.6, 0, 6.29); x.fill();
          x.fillStyle = 'rgba(0,0,0,.55)';
        });
      }
      noise(320, 0.08, true);
    } else if (kind === 'fabric') {
      for (var fy = 0; fy < 256; fy += 4) {
        x.fillStyle = shade(base, (fy / 4) % 2 ? 0.92 : 1.05); x.fillRect(0, fy, 256, 4);
      }
      for (var fx = 0; fx < 256; fx += 4) {
        x.fillStyle = 'rgba(0,0,0,' + ((fx / 4) % 2 ? 0.13 : 0.03) + ')'; x.fillRect(fx, 0, 2, 256);
      }
      noise(1400, 0.1, true);
    } else if (kind === 'stone' || kind === 'concrete') {
      for (var si = 0; si < 90; si++) {
        x.fillStyle = shade(base, 0.88 + R() * 0.24);
        x.beginPath(); x.ellipse(R() * 256, R() * 256, 12 + R() * 42, 8 + R() * 26, R() * 3, 0, 6.29); x.fill();
      }
      if (kind === 'stone') {
        x.strokeStyle = 'rgba(0,0,0,.32)'; x.lineWidth = 2;
        for (var sy = 0; sy <= 256; sy += 64) { x.beginPath(); x.moveTo(0, sy); x.lineTo(256, sy); x.stroke(); }
        for (var sx = 0; sx <= 256; sx += 85) { x.beginPath(); x.moveTo(sx, 0); x.lineTo(sx, 256); x.stroke(); }
      }
      noise(2200, 0.15, true);
    } else if (kind === 'marble') {
      x.fillStyle = shade(base, 1.04); x.fillRect(0, 0, 256, 256);
      for (var vi = 0; vi < 26; vi++) {
        x.strokeStyle = 'rgba(90,90,100,' + (0.1 + R() * 0.3) + ')';
        x.lineWidth = 0.7 + R() * 2; x.beginPath();
        var vx = R() * 256, vy = 0; x.moveTo(vx, vy);
        while (vy < 256) { vy += 18 + R() * 30; vx += (R() - 0.5) * 46; x.lineTo(vx, vy); }
        x.stroke();
      }
      noise(300, 0.06, true);
    } else if (kind === 'carbon') {
      for (var cy = 0; cy < 256; cy += 16) for (var cx = 0; cx < 256; cx += 16) {
        x.fillStyle = shade(base, ((cx + cy) / 16) % 2 ? 0.72 : 1.28);
        x.fillRect(cx, cy, 16, 16);
        x.fillStyle = 'rgba(255,255,255,.13)'; x.fillRect(cx, cy, 16, 4);
      }
    } else if (kind === 'fur') {
      for (var fi = 0; fi < 4200; fi++) {
        x.strokeStyle = shade(base, 0.72 + R() * 0.6); x.lineWidth = 1.2;
        var fx2 = R() * 256, fy2 = R() * 256;
        x.beginPath(); x.moveTo(fx2, fy2); x.lineTo(fx2 + (R() - 0.5) * 4, fy2 + 5 + R() * 8); x.stroke();
      }
    }
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    texCache[key] = tex;
    return tex;
  }

  /* ---------------- material / mesh helpers ---------------- */
  var MAT_PROPS = {
    brick: { rough: 0.92, metal: 0 }, wood: { rough: 0.78, metal: 0 }, bark: { rough: 0.98, metal: 0 },
    grass: { rough: 1, metal: 0 }, leaf: { rough: 0.95, metal: 0 }, shingle: { rough: 0.9, metal: 0 },
    metal: { rough: 0.34, metal: 0.88 }, panel: { rough: 0.46, metal: 0.72 },
    fabric: { rough: 0.98, metal: 0 }, stone: { rough: 0.95, metal: 0 }, concrete: { rough: 0.96, metal: 0 },
    marble: { rough: 0.24, metal: 0.05 }, carbon: { rough: 0.42, metal: 0.55 }, fur: { rough: 1, metal: 0 },
    paint: { rough: 0.32, metal: 0.25 }, plastic: { rough: 0.5, metal: 0.05 },
    rubber: { rough: 0.96, metal: 0 }, glass: { rough: 0.08, metal: 0.1 },
    glow: { rough: 0.4, metal: 0 }, plain: { rough: 0.8, metal: 0 }
  };
  function Builder(THREE, spec) {
    this.THREE = THREE; this.spec = spec;
    this.R = rng(spec.seed);
    this.group = new THREE.Group();
    this.mats = {};
    this.count = 0;
  }
  Builder.prototype.mat = function (kind, color, rep, extra) {
    var rx = rep && rep[0] ? rep[0] : 1, ry = rep && rep[1] ? rep[1] : 1;
    var key = kind + '|' + color + '|' + rx.toFixed(2) + 'x' + ry.toFixed(2) + '|' + (extra ? JSON.stringify(extra) : '');
    if (this.mats[key]) return this.mats[key];
    var THREE = this.THREE, props = MAT_PROPS[kind] || MAT_PROPS.plain;
    var opts = {
      color: new THREE.Color(color), roughness: props.rough, metalness: props.metal,
      envMapIntensity: 0.7
    };
    if (['brick', 'wood', 'bark', 'grass', 'leaf', 'shingle', 'metal', 'panel', 'fabric', 'stone', 'concrete', 'marble', 'carbon', 'fur'].indexOf(kind) >= 0) {
      var tex = makeTexture(THREE, kind, color).clone();
      tex.needsUpdate = true; tex.repeat.set(rx, ry);
      opts.map = tex; opts.color = new THREE.Color('#ffffff');
      opts.bumpMap = tex; opts.bumpScale = kind === 'brick' || kind === 'stone' ? 0.6 : 0.25;
    }
    if (kind === 'glass') { opts.transparent = true; opts.opacity = 0.55; opts.roughness = 0.06; }
    if (kind === 'glow') { opts.emissive = new THREE.Color(color); opts.emissiveIntensity = 1.6; }
    if (extra) for (var k in extra) opts[k] = extra[k];
    var m = new THREE.MeshStandardMaterial(opts);
    m.name = kind + '_' + String(color).replace('#', '');
    m.userData.kind = kind; m.userData.baseColor = color;
    this.mats[key] = m;
    return m;
  };
  Builder.prototype.add = function (geo, material, x, y, z, rx, ry, rz, name) {
    var mesh = new this.THREE.Mesh(geo, material);
    mesh.position.set(x || 0, y || 0, z || 0);
    mesh.rotation.set(rx || 0, ry || 0, rz || 0);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = name || ('part_' + (++this.count));
    this.group.add(mesh);
    return mesh;
  };
  Builder.prototype.box = function (w, h, d, material, x, y, z, rx, ry, rz, name) {
    return this.add(new this.THREE.BoxGeometry(w, h, d), material, x, y, z, rx, ry, rz, name);
  };
  Builder.prototype.cyl = function (rt, rb, h, material, x, y, z, rx, ry, rz, name, seg) {
    return this.add(new this.THREE.CylinderGeometry(rt, rb, h, seg || 24), material, x, y, z, rx, ry, rz, name);
  };
  Builder.prototype.sph = function (r, material, x, y, z, sx, sy, sz, name) {
    var m = this.add(new this.THREE.SphereGeometry(r, 28, 20), material, x, y, z, 0, 0, 0, name);
    m.scale.set(sx || 1, sy || 1, sz || 1);
    return m;
  };
  Builder.prototype.cone = function (r, h, material, x, y, z, rx, ry, rz, name, seg) {
    return this.add(new this.THREE.ConeGeometry(r, h, seg || 24), material, x, y, z, rx, ry, rz, name);
  };
  Builder.prototype.tor = function (r, tube, material, x, y, z, rx, ry, rz, name, arc) {
    return this.add(new this.THREE.TorusGeometry(r, tube, 14, 36, arc || Math.PI * 2), material, x, y, z, rx, ry, rz, name);
  };
  Builder.prototype.ground = function (size, color, kind) {
    var m = this.cyl(size, size * 1.02, 0.14, this.mat(kind || 'grass', color || '#4a7d3c', [size / 1.6, size / 1.6]),
      0, -0.07, 0, 0, 0, 0, 'ground', 48);
    m.castShadow = false;
    return m;
  };

  /* ---------------- procedural builders ---------------- */
  function hipRoofGeo(THREE, w, d, h) {
    var hw = w / 2, hd = d / 2, ridge = Math.max(0.1, hw - hd);
    var A = [-hw, 0, -hd], B = [hw, 0, -hd], C = [hw, 0, hd], D = [-hw, 0, hd];
    var R1 = [-ridge, h, 0], R2 = [ridge, h, 0];
    var quads = [[A, B, R2, R1], [C, D, R1, R2], [D, A, R1], [B, C, R2], [D, C, B, A]];
    var pos = [], uv = [];
    quads.forEach(function (q) {
      var tris = q.length === 4 ? [[0, 2, 1], [0, 3, 2]] : [[0, 2, 1]];
      tris.forEach(function (t) {
        t.forEach(function (i) { pos.push(q[i][0], q[i][1], q[i][2]); uv.push((q[i][0] + hw) / 1.4, (q[i][2] + hd + q[i][1]) / 1.4); });
      });
    });
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  }
  function windowUnit(b, x, y, z, ry, w, h, lit) {
    var g = new b.THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry || 0;
    var frame = b.mat('plain', '#efece4'), glassM = lit ? b.mat('glow', '#ffd98a', null, { emissiveIntensity: 0.9 })
      : b.mat('glass', '#7fa3b8', null, { opacity: 0.72 });
    var add = function (geo, m, px, py, pz, name) {
      var mesh = new b.THREE.Mesh(geo, m); mesh.position.set(px, py, pz);
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = name; g.add(mesh); return mesh;
    };
    add(new b.THREE.BoxGeometry(w + 0.14, h + 0.14, 0.09), frame, 0, 0, 0, 'window_frame');
    add(new b.THREE.BoxGeometry(w, h, 0.05), glassM, 0, 0, 0.035, 'window_glass');
    add(new b.THREE.BoxGeometry(0.045, h, 0.06), frame, 0, 0, 0.05, 'window_mullion_v');
    add(new b.THREE.BoxGeometry(w, 0.045, 0.06), frame, 0, 0, 0.05, 'window_mullion_h');
    add(new b.THREE.BoxGeometry(w + 0.3, 0.09, 0.2), b.mat('stone', '#c9c4b8'), 0, -h / 2 - 0.1, 0.05, 'window_sill');
    add(new b.THREE.BoxGeometry(w + 0.3, 0.1, 0.14), b.mat('stone', '#d4cfc2'), 0, h / 2 + 0.11, 0.02, 'window_lintel');
    b.group.add(g);
    return g;
  }
  function bush(b, x, z, s, color) {
    var leaf = b.mat('leaf', color || '#35663a', [2, 2]);
    b.sph(0.42 * s, leaf, x, 0.34 * s, z, 1.15, 0.85, 1, 'bush');
    b.sph(0.3 * s, leaf, x + 0.3 * s, 0.46 * s, z + 0.12 * s, 1, 0.9, 1, 'bush_top');
    b.sph(0.26 * s, leaf, x - 0.3 * s, 0.42 * s, z - 0.1 * s, 1, 0.9, 1, 'bush_side');
  }
  function smallTree(b, x, z, s, leafColor) {
    var bark = b.mat('bark', '#5d4230', [1, 2]);
    b.cyl(0.09 * s, 0.16 * s, 1.5 * s, bark, x, 0.75 * s, z, 0, 0, 0.04, 'trunk', 12);
    b.cyl(0.045 * s, 0.07 * s, 0.85 * s, bark, x + 0.28 * s, 1.55 * s, z, 0, 0, -0.7, 'branch', 10);
    b.cyl(0.04 * s, 0.065 * s, 0.8 * s, bark, x - 0.26 * s, 1.6 * s, z + 0.08 * s, 0.3, 0, 0.72, 'branch', 10);
    var leaf = b.mat('leaf', leafColor || '#3e7a3e', [2.4, 2.4]);
    b.sph(0.85 * s, leaf, x, 2.25 * s, z, 1.1, 1, 1.05, 'canopy');
    b.sph(0.6 * s, leaf, x + 0.55 * s, 1.95 * s, z + 0.2 * s, 1, 0.9, 1, 'canopy_side');
    b.sph(0.55 * s, leaf, x - 0.55 * s, 2.0 * s, z - 0.15 * s, 1, 0.92, 1, 'canopy_side');
    b.sph(0.48 * s, leaf, x + 0.05 * s, 2.75 * s, z - 0.1 * s, 1, 0.9, 1, 'canopy_top');
  }
  function buildHouse(b) {
    var spec = b.spec, R = b.R;
    var wallColor = spec.color || (spec.subtype === 'castle' ? '#9a948a' : '#b5523a');
    var wallKind = spec.subtype === 'castle' ? 'stone' : (spec.wood ? 'wood' : 'brick');
    var roofColor = spec.snow ? '#eef1f4' : (spec.subtype === 'castle' ? '#5a4a6b' : '#a84f38');
    var W = 6.4, D = 4.6, wallH = spec.tall ? 4.6 : 3.1, plinthH = 0.36;
    b.ground(7.6, spec.snow ? '#e8edf2' : '#4a7d3c', spec.snow ? 'concrete' : 'grass');
    // stone path
    for (var pi = 0; pi < 5; pi++) {
      b.cyl(0.34 - pi * 0.012, 0.38 - pi * 0.012, 0.07, b.mat('stone', '#b9b2a2'),
        (R() - 0.5) * 0.16, 0.035, D / 2 + 0.85 + pi * 0.62, 0, R() * 3, 0, 'path_stone', 9);
    }
    b.box(W + 0.44, plinthH, D + 0.44, b.mat('stone', '#c5c0b5', [4, 0.6]), 0, plinthH / 2, 0, 0, 0, 0, 'plinth');
    b.box(W, wallH, D, b.mat(wallKind, wallColor, [W / 1.5, wallH / 1.5]), 0, plinthH + wallH / 2, 0, 0, 0, 0, 'walls');
    if (spec.detailed && wallKind === 'brick') {
      // The joints have actual depth. Merge the facade bricks into one mesh
      // so the viewer/importer doesn't have to create hundreds of objects.
      var positions=[], normals=[], texcoords=[];
      for(var row=0;row<Math.floor(wallH/.105);row++) {
        var by=plinthH+(row+.5)*.105;
        for(var col=0;col<Math.floor((W-.5)/.23);col++) {
          var bx=-W/2+.25+(col+.5+(row%2)*.5)*.23;
          if(bx>W/2-.28) continue;
          if(Math.abs(bx)<.72 && by<plinthH+2.48) continue;
          var wy=plinthH+wallH*.56;
          var wx=Math.min(Math.abs(bx+2.15),Math.abs(bx-2.15));
          if(wx<.66 && (Math.abs(by-wy)<.91 ||
            (spec.tall && Math.abs(by-(plinthH+wallH*.22))<.76))) continue;
          if(spec.tall && Math.abs(bx)<.52 && Math.abs(by-(plinthH+wallH*.86))<.66) continue;
          var unit=new b.THREE.BoxGeometry(.218,.094,.032).toNonIndexed();
          unit.translate(bx,by,D/2+.01+(R()-.5)*.012);
          positions.push(...unit.attributes.position.array);
          normals.push(...unit.attributes.normal.array);
          texcoords.push(...unit.attributes.uv.array);
          unit.dispose();
        }
      }
      var relief=new b.THREE.BufferGeometry();
      relief.setAttribute('position',new b.THREE.Float32BufferAttribute(positions,3));
      relief.setAttribute('normal',new b.THREE.Float32BufferAttribute(normals,3));
      relief.setAttribute('uv',new b.THREE.Float32BufferAttribute(texcoords,2));
      b.add(relief,b.mat('stone',wallColor),0,0,0,0,0,0,'real brick relief');
    }
    // corner quoins
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (c) {
      for (var qi = 0; qi < 6; qi++) {
        b.box(0.36, wallH / 6 - 0.03, 0.36, b.mat('stone', '#d6d1c4'),
          c[0] * (W / 2 - 0.1), plinthH + (qi + 0.5) * wallH / 6, c[1] * (D / 2 - 0.1), 0, 0, 0, 'quoin');
      }
    });
    var eaves = plinthH + wallH;
    b.box(W + 0.56, 0.16, D + 0.56, b.mat('plain', '#e8e4d8'), 0, eaves + 0.02, 0, 0, 0, 0, 'cornice');
    if (spec.subtype === 'castle') {
      b.box(W + 0.3, 0.5, D + 0.3, b.mat('stone', '#8d877c', [5, 0.5]), 0, eaves + 0.32, 0, 0, 0, 0, 'battlement_base');
      for (var mx = -W / 2; mx <= W / 2; mx += 0.72) {
        b.box(0.42, 0.42, 0.24, b.mat('stone', '#9a948a'), mx, eaves + 0.78, D / 2 + 0.05, 0, 0, 0, 'merlon');
        b.box(0.42, 0.42, 0.24, b.mat('stone', '#9a948a'), mx, eaves + 0.78, -D / 2 - 0.05, 0, 0, 0, 'merlon');
      }
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (c) {
        var tx = c[0] * (W / 2 + 0.25), tz = c[1] * (D / 2 + 0.25);
        b.cyl(0.78, 0.9, eaves + 1.5, b.mat('stone', wallColor, [3, 4]), tx, (eaves + 1.5) / 2, tz, 0, 0, 0, 'tower', 20);
        b.cyl(0.95, 0.95, 0.22, b.mat('stone', '#c5c0b5'), tx, eaves + 1.55, tz, 0, 0, 0, 'tower_rim', 20);
        b.cone(1.02, 1.5, b.mat('shingle', roofColor, [4, 2]), tx, eaves + 2.4, tz, 0, 0, 0, 'tower_roof', 20);
        windowUnit(b, tx, eaves + 0.4, tz + c[1] * 0.82, c[1] > 0 ? 0 : Math.PI, 0.34, 0.62, true);
      });
    } else {
      var roofH = 1.9;
      var roof = b.add(hipRoofGeo(b.THREE, W + 0.72, D + 0.72, roofH),
        b.mat(spec.snow ? 'concrete' : 'shingle', roofColor, [1, 1]), 0, eaves + 0.08, 0, 0, 0, 0, 'roof');
      roof.material.side = b.THREE.DoubleSide;
      b.cyl(0.07, 0.07, W - D + 0.5, b.mat('plain', shade(roofColor, 0.8)), 0, eaves + roofH + 0.1, 0, 0, 0, Math.PI / 2, 'ridge', 10);
      // chimney + smoke
      b.box(0.55, 1.5, 0.55, b.mat('brick', '#9c4a38', [1, 2]), -1.9, eaves + roofH - 0.15, 0, 0, 0, 0, 'chimney');
      b.box(0.72, 0.14, 0.72, b.mat('stone', '#c5c0b5'), -1.9, eaves + roofH + 0.64, 0, 0, 0, 0, 'chimney_cap');
      var smoke = b.mat('plain', '#d9d9d9', null, { transparent: true, opacity: 0.5 });
      b.sph(0.22, smoke, -1.9, eaves + roofH + 0.95, 0, 1, 0.85, 1, 'smoke');
      b.sph(0.3, smoke, -1.72, eaves + roofH + 1.3, 0.08, 1, 0.8, 1, 'smoke');
      b.sph(0.4, smoke, -1.45, eaves + roofH + 1.72, 0.16, 1, 0.72, 1, 'smoke');
      // dormer
      b.box(0.95, 0.85, 0.8, b.mat(wallKind, wallColor, [1, 1]), 1.55, eaves + 0.62, D / 2 - 0.55, 0, 0, 0, 'dormer');
      var droof = b.add(hipRoofGeo(b.THREE, 1.25, 1.05, 0.55), b.mat('shingle', roofColor), 1.55, eaves + 1.05, D / 2 - 0.55, 0, 0, 0, 'dormer_roof');
      droof.material.side = b.THREE.DoubleSide;
      windowUnit(b, 1.55, eaves + 0.62, D / 2 - 0.13, 0, 0.5, 0.6, spec.night);
    }
    // door + porch
    var doorZ = D / 2;
    b.box(1.34, 2.42, 0.16, b.mat('stone', '#d4cfc2'), 0, plinthH + 1.21, doorZ + 0.02, 0, 0, 0, 'door_surround');
    b.box(1.02, 2.24, 0.1, b.mat('wood', spec.color && spec.kind === 'house' ? '#4a2c1a' : '#4a2c1a', [1, 2]), 0, plinthH + 1.12, doorZ + 0.08, 0, 0, 0, 'door');
    [[-0.25, 0.55], [0.25, 0.55], [-0.25, -0.42], [0.25, -0.42]].forEach(function (p) {
      b.box(0.36, 0.78, 0.045, b.mat('wood', '#5d3a22'), p[0], plinthH + 1.12 + p[1], doorZ + 0.14, 0, 0, 0, 'door_panel');
    });
    b.sph(0.055, b.mat('metal', '#c9a227'), 0.38, plinthH + 1.1, doorZ + 0.18, 1, 1, 1, 'door_knob');
    b.box(0.5, 0.09, 0.05, b.mat('metal', '#c9a227'), 0, plinthH + 0.32, doorZ + 0.15, 0, 0, 0, 'letterbox');
    for (var si = 0; si < 3; si++) {
      b.box(1.7 - si * 0.22, 0.13, 0.62 - si * 0.14, b.mat('stone', '#c5c0b5'),
        0, 0.07 + si * 0.12, doorZ + 0.62 - si * 0.13, 0, 0, 0, 'step');
    }
    // porch roof + posts + lamp
    b.box(2.1, 0.1, 1.05, b.mat('shingle', roofColor, [2, 1]), 0, plinthH + 2.62, doorZ + 0.5, 0.22, 0, 0, 'porch_roof');
    [-0.92, 0.92].forEach(function (px) {
      b.cyl(0.055, 0.065, 2.5, b.mat('wood', '#6b4a2f', [1, 3]), px, plinthH + 1.25, doorZ + 0.88, 0, 0, 0, 'porch_post', 12);
    });
    b.box(0.2, 0.3, 0.2, b.mat('metal', '#2c2c30'), 0.85, plinthH + 2.05, doorZ + 0.16, 0, 0, 0, 'porch_lamp_frame');
    b.box(0.14, 0.22, 0.14, b.mat('glow', '#ffd98a'), 0.85, plinthH + 2.05, doorZ + 0.17, 0, 0, 0, 'porch_lamp');
    // windows front / sides / back
    var wy = plinthH + wallH * 0.56;
    windowUnit(b, -2.15, wy, doorZ + 0.03, 0, 0.95, 1.5, spec.night || R() < 0.4);
    windowUnit(b, 2.15, wy, doorZ + 0.03, 0, 0.95, 1.5, R() < 0.4);
    if (spec.tall) {
      windowUnit(b, -2.15, plinthH + wallH * 0.22, doorZ + 0.03, 0, 0.95, 1.2, R() < 0.5);
      windowUnit(b, 2.15, plinthH + wallH * 0.22, doorZ + 0.03, 0, 0.95, 1.2, R() < 0.5);
      windowUnit(b, 0, plinthH + wallH * 0.86, doorZ + 0.03, 0, 0.8, 1.0, true);
    }
    windowUnit(b, -W / 2 - 0.03, wy, -0.9, -Math.PI / 2, 0.9, 1.4, R() < 0.4);
    windowUnit(b, -W / 2 - 0.03, wy, 1.15, -Math.PI / 2, 0.9, 1.4, R() < 0.4);
    windowUnit(b, W / 2 + 0.03, wy, -0.9, Math.PI / 2, 0.9, 1.4, R() < 0.4);
    windowUnit(b, W / 2 + 0.03, wy, 1.15, Math.PI / 2, 0.9, 1.4, true);
    windowUnit(b, -1.7, wy, -doorZ - 0.03, Math.PI, 0.95, 1.5, R() < 0.4);
    windowUnit(b, 1.7, wy, -doorZ - 0.03, Math.PI, 0.95, 1.5, R() < 0.4);
    // shutters on front windows
    [-2.15, 2.15].forEach(function (wx) {
      [-0.78, 0.78].forEach(function (off) {
        b.box(0.42, 1.62, 0.05, b.mat('wood', '#3e5a4a', [1, 2]), wx + off, wy, doorZ + 0.05, 0, 0, 0, 'shutter');
      });
      // flower box
      b.box(1.25, 0.2, 0.3, b.mat('wood', '#6b4a2f'), wx, wy - 1.02, doorZ + 0.22, 0, 0, 0, 'flower_box');
      for (var fi = 0; fi < 6; fi++) {
        b.sph(0.09, b.mat('leaf', '#3e7a3e'), wx - 0.5 + fi * 0.2, wy - 0.86, doorZ + 0.22, 1, 0.8, 1, 'flower_leaf');
        b.sph(0.055, b.mat('plain', ['#c94f6d', '#e8e3d5', '#c9a227'][fi % 3]), wx - 0.44 + fi * 0.2, wy - 0.78, doorZ + 0.28, 1, 1, 1, 'flower');
      }
    });
    // garden: fence, bushes, tree, rocks, flowers
    var fenceM = b.mat('wood', '#e6e1d4', [1, 1]);
    for (var fx = -5.4; fx <= 5.4; fx += 0.54) {
      if (Math.abs(fx) < 0.85) continue;
      b.box(0.13, 0.85, 0.045, fenceM, fx, 0.43, 5.6, 0, 0, 0, 'fence_picket');
      b.cone(0.1, 0.16, fenceM, fx, 0.93, 5.6, 0, Math.PI / 4, 0, 'fence_tip', 4);
    }
    b.box(11.2, 0.09, 0.04, fenceM, 0, 0.62, 5.55, 0, 0, 0, 'fence_rail');
    b.box(11.2, 0.09, 0.04, fenceM, 0, 0.3, 5.55, 0, 0, 0, 'fence_rail');
    bush(b, -3.6, doorZ + 0.75, 1.15); bush(b, 3.7, doorZ + 0.7, 1.0);
    bush(b, -4.6, 0.6, 1.3, '#2f5c36'); bush(b, 4.7, -0.8, 1.2);
    smallTree(b, 4.9, 3.4, 1.25); smallTree(b, -5.1, -2.6, 1.0, '#4a8a42');
    for (var ri = 0; ri < 7; ri++) {
      var ra = R() * 6.28, rr = 4.6 + R() * 2.2;
      b.sph(0.16 + R() * 0.2, b.mat('stone', '#a8a294'), Math.cos(ra) * rr, 0.1, Math.sin(ra) * rr, 1.2, 0.62, 1, 'rock');
    }
    if (!spec.snow) for (var fli = 0; fli < 26; fli++) {
      var fa = R() * 6.28, fr = 3.6 + R() * 3.4;
      var fxx = Math.cos(fa) * fr, fzz = Math.sin(fa) * fr;
      if (Math.abs(fxx) < W / 2 + 0.4 && Math.abs(fzz) < D / 2 + 0.4) continue;
      b.cyl(0.012, 0.016, 0.24, b.mat('plain', '#3e7a3e'), fxx, 0.12, fzz, 0, 0, 0, 'flower_stem', 6);
      b.sph(0.055, b.mat('plain', ['#c94f6d', '#e8e3d5', '#c9a227', '#9b6bc9'][fli % 4]), fxx, 0.27, fzz, 1, 0.85, 1, 'garden_flower');
    }
  }
  function buildBuilding(b) {
    var spec = b.spec, R = b.R;
    var floors = spec.floors || (spec.tall || spec.big ? 12 : 7);
    var W = 5.2, D = 4.4, fh = 0.92, H = floors * fh;
    var facade = spec.color || '#7d838c';
    b.ground(7.2, '#3f444a', 'concrete');
    b.box(W + 1.6, 0.18, D + 1.6, b.mat('concrete', '#5a5f66', [6, 6]), 0, 0.09, 0, 0, 0, 0, 'podium');
    b.box(W, H, D, b.mat(spec.glass ? 'panel' : 'concrete', facade, [W / 1.4, H / 1.4]), 0, H / 2 + 0.18, 0, 0, 0, 0, 'tower');
    // window grid, some lit
    var cols = 6, rows = floors;
    for (var side = 0; side < 4; side++) {
      var isFront = side % 2 === 0;
      var span = isFront ? W : D;
      var n = isFront ? cols : 5;
      for (var r = 0; r < rows; r++) for (var cIdx = 0; cIdx < n; cIdx++) {
        var lit = R() < (spec.night ? 0.72 : 0.3);
        var m = lit ? b.mat('glow', '#ffd98a', null, { emissiveIntensity: 0.85 })
          : b.mat('glass', '#5d7d94', null, { opacity: 0.85 });
        var u = -span / 2 + (cIdx + 0.5) * (span / n);
        var y = 0.18 + (r + 0.52) * fh;
        var wW = span / n - 0.22, wH = fh - 0.3;
        if (side === 0) b.box(wW, wH, 0.05, m, u, y, D / 2 + 0.02, 0, 0, 0, 'window');
        else if (side === 1) b.box(0.05, wH, wW, m, W / 2 + 0.02, y, u, 0, 0, 0, 'window');
        else if (side === 2) b.box(wW, wH, 0.05, m, u, y, -D / 2 - 0.02, 0, 0, 0, 'window');
        else b.box(0.05, wH, wW, m, -W / 2 - 0.02, y, u, 0, 0, 0, 'window');
      }
      // floor slab lines
      for (var fr2 = 0; fr2 <= rows; fr2++) {
        var fy = 0.18 + fr2 * fh;
        if (side === 0) b.box(W + 0.06, 0.07, 0.08, b.mat('plain', '#d8d5cc'), 0, fy, D / 2 + 0.02, 0, 0, 0, 'slab');
        if (side === 2) b.box(W + 0.06, 0.07, 0.08, b.mat('plain', '#d8d5cc'), 0, fy, -D / 2 - 0.02, 0, 0, 0, 'slab');
      }
    }
    // entrance canopy + doors + steps
    b.box(2.4, 0.14, 1.1, b.mat('metal', '#3a3d42'), 0, 1.32, D / 2 + 0.55, 0, 0, 0, 'canopy');
    [-1.05, 1.05].forEach(function (px) { b.cyl(0.045, 0.045, 1.3, b.mat('metal', '#9aa0a8'), px, 0.65, D / 2 + 1.0, 0, 0, 0, 'canopy_post', 10); });
    b.box(1.7, 1.24, 0.08, b.mat('glass', '#8fb4c9', null, { opacity: 0.6 }), 0, 0.8, D / 2 + 0.04, 0, 0, 0, 'entrance_glass');
    b.box(0.06, 1.24, 0.1, b.mat('metal', '#2c2c30'), 0, 0.8, D / 2 + 0.05, 0, 0, 0, 'entrance_mullion');
    b.box(2.6, 0.12, 0.9, b.mat('stone', '#b9b2a2'), 0, 0.06, D / 2 + 1.15, 0, 0, 0, 'entrance_step');
    // roof: parapet, plant units, antenna, beacon
    var top = H + 0.18;
    b.box(W + 0.24, 0.3, D + 0.24, b.mat('concrete', shade(facade, 0.85), [4, 0.4]), 0, top + 0.12, 0, 0, 0, 0, 'parapet');
    b.box(1.5, 0.7, 1.1, b.mat('panel', '#8a9099', [1.4, 0.8]), -1.3, top + 0.55, -0.7, 0, 0.2, 0, 'roof_unit');
    b.box(1.0, 0.55, 0.9, b.mat('panel', '#7d838c'), 1.2, top + 0.47, 0.6, 0, -0.15, 0, 'roof_unit');
    b.cyl(0.34, 0.34, 0.5, b.mat('metal', '#6d7278'), 1.5, top + 0.45, -1.1, 0, 0, 0, 'roof_vent', 18);
    b.cyl(0.03, 0.05, 2.4, b.mat('metal', '#c9ccd2'), 0, top + 1.4, 0, 0, 0, 0, 'antenna', 8);
    b.sph(0.09, b.mat('glow', '#ff4a3d'), 0, top + 2.66, 0, 1, 1, 1, 'beacon');
    // street lamps + planters + small trees
    [-3.4, 3.4].forEach(function (lx) {
      b.cyl(0.04, 0.055, 2.6, b.mat('metal', '#33363b'), lx, 1.3, D / 2 + 2.0, 0, 0, 0, 'lamp_post', 10);
      b.box(0.5, 0.08, 0.08, b.mat('metal', '#33363b'), lx + (lx < 0 ? 0.22 : -0.22), 2.62, D / 2 + 2.0, 0, 0, 0, 'lamp_arm');
      b.sph(0.11, b.mat('glow', '#ffe2a8'), lx + (lx < 0 ? 0.45 : -0.45), 2.56, D / 2 + 2.0, 1.3, 0.7, 1, 'lamp_head');
    });
    [-2.6, 2.6].forEach(function (px) {
      b.box(1.3, 0.42, 0.6, b.mat('concrete', '#6d7278'), px, 0.21, D / 2 + 1.5, 0, 0, 0, 'planter');
      bush(b, px, D / 2 + 1.5, 0.85);
    });
    smallTree(b, -4.6, 2.8, 1.05); smallTree(b, 4.7, 1.6, 0.9); smallTree(b, 4.4, -3.2, 1.1);
  }
  function wheel(b, x, z, r) {
    var tire = b.mat('rubber', '#1b1b1e'), rim = b.mat('metal', '#c9ccd2');
    b.tor(r * 0.78, r * 0.3, tire, x, r, z, 0, 0, 0, 'tire');
    b.cyl(r * 0.62, r * 0.62, r * 0.34, rim, x, r, z, Math.PI / 2, 0, 0, 'rim', 24);
    for (var i = 0; i < 5; i++) {
      var a = i / 5 * Math.PI * 2;
      b.box(r * 0.16, r * 0.95, r * 0.4, b.mat('metal', '#8a9099'),
        x + Math.cos(a) * r * 0.3, r + Math.sin(a) * r * 0.3, z, 0, 0, a + Math.PI / 2, 'spoke');
    }
    b.cyl(r * 0.2, r * 0.2, r * 0.44, b.mat('metal', '#3a3d42'), x, r, z, Math.PI / 2, 0, 0, 'hub', 16);
  }
  function buildCar(b) {
    var spec = b.spec;
    var paint = b.mat(spec.metal ? 'metal' : 'paint', spec.color || '#8c2f2f');
    var glassM = b.mat('glass', '#2e4256', null, { opacity: 0.82, roughness: 0.05 });
    var trim = b.mat('plastic', '#232327'), chrome = b.mat('metal', '#d4d8de');
    b.ground(4.6, '#33373c', 'concrete');
    b.box(5.6, 0.05, 0.16, b.mat('plain', '#e8e6df'), 0, 0.03, 1.55, 0, 0, 0, 'road_line');
    b.box(5.6, 0.05, 0.16, b.mat('plain', '#e8e6df'), 0, 0.03, -1.55, 0, 0, 0, 'road_line');
    var truck = spec.subtype === 'truck';
    // lower body: extruded side profile with bevel
    var prof = new b.THREE.Shape();
    if (truck) {
      prof.moveTo(-2.35, 0.42); prof.lineTo(-2.4, 1.02); prof.lineTo(0.55, 1.06);
      prof.lineTo(0.72, 1.62); prof.lineTo(1.72, 1.66); prof.lineTo(2.28, 1.06);
      prof.lineTo(2.42, 0.98); prof.lineTo(2.42, 0.42); prof.lineTo(-2.35, 0.42);
    } else {
      prof.moveTo(-2.3, 0.4); prof.quadraticCurveTo(-2.42, 0.86, -2.18, 0.94);
      prof.lineTo(-1.25, 0.98); prof.quadraticCurveTo(-0.72, 1.42, -0.1, 1.46);
      prof.lineTo(0.78, 1.44); prof.quadraticCurveTo(1.5, 1.08, 2.12, 0.96);
      prof.quadraticCurveTo(2.44, 0.9, 2.42, 0.62); prof.lineTo(2.36, 0.4); prof.lineTo(-2.3, 0.4);
    }
    var bodyGeo = new b.THREE.ExtrudeGeometry(prof, { depth: 1.62, bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.09, bevelSegments: 3, curveSegments: 14 });
    bodyGeo.translate(0, 0, -0.81);
    b.add(bodyGeo, paint, 0, 0, 0, 0, 0, 0, 'body');
    if (truck) {
      b.box(2.7, 0.5, 1.66, paint, -1.05, 1.3, 0, 0, 0, 0, 'cargo_bed_wall');
      b.box(2.5, 0.08, 1.44, b.mat('plastic', '#2c2c30'), -1.05, 1.58, 0, 0, 0, 0, 'cargo_bed_floor');
      b.box(0.9, 0.44, 1.5, glassM, 1.28, 1.42, 0, 0, 0, -0.06, 'cab_glass');
    } else {
      // glasshouse inset over cabin area
      var cab = new b.THREE.Shape();
      cab.moveTo(-1.18, 0.98); cab.quadraticCurveTo(-0.68, 1.4, -0.08, 1.44);
      cab.lineTo(0.72, 1.42); cab.quadraticCurveTo(1.34, 1.1, 1.72, 0.98); cab.lineTo(-1.18, 0.98);
      var cabGeo = new b.THREE.ExtrudeGeometry(cab, { depth: 1.5, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2, curveSegments: 12 });
      cabGeo.translate(0, 0, -0.75);
      b.add(cabGeo, glassM, 0, 0.015, 0, 0, 0, 0, 'glasshouse');
      b.box(1.05, 0.07, 1.52, paint, 0.3, 1.47, 0, 0, 0, 0, 'roof_panel');
      b.box(0.09, 0.5, 1.56, paint, 0.28, 1.2, 0, 0, 0, 0.1, 'b_pillar');
      // racing stripe
      b.box(4.5, 0.03, 0.34, b.mat('paint', '#ece9e0'), 0.05, 1.0, 0, 0, 0, 0.012, 'stripe');
      // spoiler
      b.box(0.34, 0.05, 1.62, trim, -2.28, 1.28, 0, 0, 0, 0.1, 'spoiler');
      [-0.62, 0.62].forEach(function (sz) { b.box(0.26, 0.3, 0.06, trim, -2.2, 1.1, sz, 0, 0, 0.12, 'spoiler_strut'); });
    }
    // details: grille, lights, bumpers, mirrors, handles, exhaust
    b.box(0.08, 0.3, 1.15, trim, 2.44, 0.68, 0, 0, 0, 0, 'grille');
    for (var gi = 0; gi < 4; gi++) b.box(0.03, 0.035, 1.05, chrome, 2.49, 0.57 + gi * 0.075, 0, 0, 0, 0, 'grille_bar');
    [-0.62, 0.62].forEach(function (lz) {
      b.box(0.09, 0.17, 0.44, b.mat('glow', '#fff3cf', null, { emissiveIntensity: 1.1 }), 2.43, 0.82, lz, 0, 0, 0, 'headlight');
      b.box(0.07, 0.15, 0.46, b.mat('glow', '#c92a22', null, { emissiveIntensity: 0.9 }), -2.42, 0.82, lz, 0, 0, 0, 'taillight');
      b.box(0.1, 0.09, 0.2, b.mat('glow', '#e08a2b', null, { emissiveIntensity: 0.7 }), 2.44, 0.6, lz * 1.22, 0, 0, 0, 'indicator');
    });
    b.box(0.22, 0.24, 1.86, trim, 2.36, 0.38, 0, 0, 0, 0, 'front_bumper');
    b.box(0.22, 0.24, 1.86, trim, -2.36, 0.38, 0, 0, 0, 0, 'rear_bumper');
    b.box(0.04, 0.24, 0.62, b.mat('plain', '#eef0f2'), 2.48, 0.42, 0, 0, 0, 0, 'plate_front');
    b.box(0.04, 0.24, 0.62, b.mat('plain', '#eef0f2'), -2.48, 0.5, 0, 0, 0, 0, 'plate_rear');
    [-1, 1].forEach(function (side) {
      b.box(0.3, 0.05, 0.05, paint, 0.98, 1.12, side * 0.94, 0, 0, 0, 'mirror_arm');
      b.box(0.09, 0.17, 0.26, paint, 0.98, 1.14, side * 1.06, 0, 0, 0, 'mirror');
      b.box(0.03, 0.13, 0.2, chrome, 0.93, 1.14, side * 1.06, 0, 0, 0, 'mirror_glass');
      b.box(0.34, 0.045, 0.04, chrome, 0.05, 0.92, side * 0.92, 0, 0, 0, 'door_handle');
      b.box(0.34, 0.045, 0.04, chrome, -0.95, 0.92, side * 0.92, 0, 0, 0, 'door_handle');
      b.box(2.1, 0.07, 0.05, trim, -0.1, 0.46, side * 0.91, 0, 0, 0, 'side_skirt');
      // wheel arch trims
      b.tor(0.47, 0.055, trim, 1.52, 0.44, side * 0.9, 0, 0, 0, 'wheel_arch', Math.PI);
      b.tor(0.47, 0.055, trim, -1.52, 0.44, side * 0.9, 0, 0, 0, 'wheel_arch', Math.PI);
    });
    b.cyl(0.055, 0.055, 0.3, chrome, -2.5, 0.32, 0.55, 0, 0, Math.PI / 2, 'exhaust', 14);
    b.cyl(0.04, 0.04, 0.34, b.mat('plastic', '#232327'), -2.5, 0.32, 0.55, 0, 0, Math.PI / 2, 'exhaust_tip', 14);
    wheel(b, 1.52, 0.88, 0.44); wheel(b, 1.52, -0.88, 0.44);
    wheel(b, -1.52, 0.88, 0.44); wheel(b, -1.52, -0.88, 0.44);
  }
  function buildRobot(b) {
    var spec = b.spec;
    var armor = b.mat('panel', spec.color || '#9aa3ad', [1.4, 1.4]);
    var dark = b.mat('metal', '#33373d'), joint = b.mat('metal', '#c9a227');
    var glowC = '#7fd4ff';
    b.ground(3.4, '#2b2e33', 'concrete');
    b.tor(1.55, 0.035, b.mat('glow', glowC, null, { emissiveIntensity: 0.8 }), 0, 0.03, 0, Math.PI / 2, 0, 0, 'floor_ring');
    b.tor(1.15, 0.025, b.mat('metal', '#565d66'), 0, 0.03, 0, Math.PI / 2, 0, 0, 'floor_ring2');
    [-0.42, 0.42].forEach(function (lx) {
      // foot + toes
      b.box(0.52, 0.16, 0.86, dark, lx, 0.08, 0.1, 0, 0, 0, 'foot');
      [-0.16, 0, 0.16].forEach(function (tx) { b.box(0.13, 0.1, 0.24, armor, lx + tx, 0.06, 0.6, 0, 0, 0, 'toe'); });
      b.sph(0.17, joint, lx, 0.3, 0, 1, 1, 1, 'ankle');
      b.cyl(0.15, 0.19, 0.72, armor, lx, 0.68, 0, 0, 0, 0, 'shin', 18);
      b.box(0.3, 0.5, 0.08, b.mat('glow', glowC, null, { emissiveIntensity: 0.55 }), lx, 0.68, 0.19, 0, 0, 0, 'shin_light');
      b.sph(0.2, joint, lx, 1.12, 0, 1, 1, 1, 'knee');
      b.cyl(0.19, 0.16, 0.68, armor, lx, 1.48, 0, 0, 0, 0, 'thigh', 18);
      b.sph(0.21, joint, lx, 1.88, 0, 1, 1, 1, 'hip');
    });
    b.box(1.15, 0.42, 0.72, dark, 0, 2.02, 0, 0, 0, 0, 'pelvis');
    b.box(0.5, 0.16, 0.06, b.mat('glow', glowC), 0, 2.02, 0.38, 0, 0, 0, 'belt_light');
    // torso: tapered chest
    b.cyl(0.62, 0.46, 1.05, armor, 0, 2.78, 0, 0, 0, 0, 'torso', 8);
    b.box(1.16, 0.86, 0.24, armor, 0, 2.92, 0.42, -0.08, 0, 0, 'chest_plate');
    b.cyl(0.21, 0.21, 0.08, b.mat('glow', glowC, null, { emissiveIntensity: 2 }), 0, 3.02, 0.56, Math.PI / 2, 0, 0, 'core', 24);
    b.tor(0.27, 0.035, joint, 0, 3.02, 0.56, 0, 0, 0, 'core_ring');
    [-0.38, 0.38].forEach(function (vx) {
      for (var vi = 0; vi < 3; vi++) b.box(0.3, 0.045, 0.04, dark, vx, 2.62 + vi * 0.11, 0.55, 0, 0, 0, 'vent');
      b.box(0.16, 0.16, 0.05, b.mat('glow', '#ffb35c'), vx, 3.3, 0.54, 0, 0, 0, 'chest_light');
    });
    // backpack + thrusters
    b.box(0.92, 1.05, 0.36, dark, 0, 2.86, -0.52, 0, 0, 0, 'backpack');
    [-0.28, 0.28].forEach(function (tx) {
      b.cyl(0.13, 0.17, 0.62, armor, tx, 3.35, -0.55, 0, 0, 0, 'tank', 16);
      b.cone(0.16, 0.3, joint, tx, 2.22, -0.55, Math.PI, 0, 0, 'thruster', 16);
      b.cone(0.1, 0.42, b.mat('glow', '#ffb35c', null, { transparent: true, opacity: 0.75, emissiveIntensity: 1.4 }), tx, 1.92, -0.55, Math.PI, 0, 0, 'flame', 14);
    });
    // arms
    [-1, 1].forEach(function (side) {
      var sx = side * 0.78;
      b.sph(0.34, armor, sx, 3.24, 0, 1, 1.05, 1, 'shoulder_pad');
      b.tor(0.35, 0.045, joint, sx, 3.24, 0, 0, Math.PI / 2, 0, 'shoulder_ring');
      b.cyl(0.16, 0.14, 0.66, armor, sx + side * 0.1, 2.78, 0, 0, 0, side * 0.16, 'upper_arm', 16);
      b.sph(0.17, joint, sx + side * 0.16, 2.42, 0, 1, 1, 1, 'elbow');
      b.cyl(0.2, 0.15, 0.66, armor, sx + side * 0.22, 2.05, 0.05, -0.12, 0, side * 0.1, 'forearm', 16);
      b.box(0.3, 0.42, 0.06, b.mat('glow', glowC, null, { emissiveIntensity: 0.5 }), sx + side * 0.24, 2.05, 0.26, -0.12, 0, side * 0.1, 'forearm_light');
      // claw hand
      b.sph(0.16, dark, sx + side * 0.26, 1.66, 0.09, 1, 0.9, 1, 'hand');
      [-0.5, 0, 0.5].forEach(function (fa) {
        b.cyl(0.035, 0.05, 0.34, joint, sx + side * 0.26 + Math.sin(fa) * 0.13, 1.42, 0.09 + Math.cos(fa) * 0.05, Math.cos(fa) * 0.5, 0, Math.sin(fa) * 0.7, 'finger', 10);
      });
    });
    // neck + head with visor
    b.cyl(0.17, 0.2, 0.26, dark, 0, 3.48, 0, 0, 0, 0, 'neck', 16);
    b.sph(0.46, armor, 0, 3.98, 0, 1, 1.08, 0.98, 'head');
    b.box(0.72, 0.3, 0.3, b.mat('glass', '#16222e', null, { opacity: 0.92, roughness: 0.04 }), 0, 4.04, 0.3, -0.06, 0, 0, 'visor');
    [-0.17, 0.17].forEach(function (ex) {
      b.sph(0.075, b.mat('glow', glowC, null, { emissiveIntensity: 2.2 }), ex, 4.06, 0.46, 1.25, 0.8, 0.5, 'eye');
    });
    b.box(0.3, 0.035, 0.04, b.mat('glow', glowC), 0, 3.8, 0.44, 0, 0, 0, 'mouth_light');
    [-1, 1].forEach(function (side) {
      b.cyl(0.13, 0.13, 0.1, joint, side * 0.47, 3.98, 0, 0, 0, Math.PI / 2, 'ear_disc', 18);
      b.box(0.06, 0.34, 0.2, armor, side * 0.4, 4.42, -0.05, 0, 0, side * -0.28, 'head_fin');
    });
    b.cyl(0.018, 0.028, 0.62, dark, 0.3, 4.62, -0.12, 0, 0, -0.18, 'antenna', 8);
    b.sph(0.06, b.mat('glow', '#ff4a3d', null, { emissiveIntensity: 1.8 }), 0.36, 4.93, -0.12, 1, 1, 1, 'antenna_tip');
    b.box(0.62, 0.09, 0.5, joint, 0, 4.42, 0, 0, 0, 0, 'head_crest');
  }
  function buildTree(b) {
    var spec = b.spec, R = b.R;
    var leafColor = spec.snow ? '#dfe7ee' : (spec.color || '#3e7a3e');
    b.ground(6.4, spec.snow ? '#e8edf2' : '#4a7d3c', spec.snow ? 'concrete' : 'grass');
    var trees = spec.subtype === 'forest'
      ? [[0, 0, 1.5], [-3.1, -1.6, 1.1], [3.2, -1.9, 1.2], [-2.7, 2.4, 0.95], [3.0, 2.5, 1.0], [0.4, -3.6, 0.9]]
      : [[0, 0, spec.big ? 1.85 : 1.45]];
    trees.forEach(function (t, ti) {
      var x = t[0], z = t[1], s = t[2];
      var bark = b.mat('bark', '#5d4230', [1.4, 2.6]);
      b.cyl(0.2 * s, 0.42 * s, 2.3 * s, bark, x, 1.15 * s, z, 0.03, 0, 0.05, 'trunk', 14);
      // roots
      for (var ri = 0; ri < 5; ri++) {
        var ra = ri / 5 * 6.28 + ti;
        b.cyl(0.05 * s, 0.13 * s, 0.95 * s, bark, x + Math.cos(ra) * 0.42 * s, 0.16 * s, z + Math.sin(ra) * 0.42 * s,
          Math.sin(ra) * 1.15, 0, -Math.cos(ra) * 1.15, 'root', 8);
      }
      // branches
      for (var bi = 0; bi < 6; bi++) {
        var ba = bi / 6 * 6.28 + R() * 0.7;
        var bl = (1.0 + R() * 0.5) * s;
        b.cyl(0.045 * s, 0.1 * s, bl, bark,
          x + Math.cos(ba) * bl * 0.32, (2.15 + R() * 0.5) * s, z + Math.sin(ba) * bl * 0.32,
          Math.sin(ba) * 0.95, 0, -Math.cos(ba) * 0.95, 'branch', 9);
      }
      var leaf = b.mat('leaf', leafColor, [3, 3]);
      var leaf2 = b.mat('leaf', shade(leafColor, 1.18), [3, 3]);
      b.sph(1.35 * s, leaf, x, 3.35 * s, z, 1.12, 1, 1.05, 'canopy');
      b.sph(0.95 * s, leaf2, x + 0.85 * s, 2.95 * s, z + 0.3 * s, 1, 0.9, 1, 'canopy_side');
      b.sph(0.9 * s, leaf, x - 0.85 * s, 3.05 * s, z - 0.25 * s, 1, 0.92, 1, 'canopy_side');
      b.sph(0.8 * s, leaf2, x + 0.15 * s, 4.15 * s, z - 0.2 * s, 1, 0.9, 1, 'canopy_top');
      b.sph(0.7 * s, leaf, x - 0.3 * s, 2.7 * s, z + 0.75 * s, 1, 0.85, 1, 'canopy_front');
      // apples / fruit
      if (!spec.snow) for (var ai = 0; ai < 14; ai++) {
        var aa = R() * 6.28, ay = (2.6 + R() * 1.5) * s, ar = (1.05 + R() * 0.45) * s;
        b.sph(0.075 * s, b.mat('plain', ai % 3 ? '#c23b2e' : '#e0a83c'),
          x + Math.cos(aa) * ar, ay, z + Math.sin(aa) * ar, 1, 1.05, 1, 'fruit');
      }
      // swing on the main tree
      if (ti === 0 && spec.subtype !== 'forest') {
        var rope = b.mat('plain', '#8a7a5c');
        [-0.32, 0.32].forEach(function (off) {
          b.cyl(0.016, 0.016, 1.9, rope, x + 1.55 + off, 1.85, z + 0.5, 0, 0, 0.06, 'swing_rope', 6);
        });
        b.box(0.92, 0.07, 0.34, b.mat('wood', '#8a6238', [1.4, 0.5]), x + 1.55, 0.92, z + 0.5, 0, 0, 0, 'swing_seat');
      }
    });
    bush(b, -2.5, 1.9, 1.25); bush(b, 2.7, 1.4, 1.05); bush(b, -3.4, -2.2, 1.15, '#2f5c36'); bush(b, 3.8, -2.8, 1.3);
    for (var mi = 0; mi < 6; mi++) {
      var ma = R() * 6.28, mr = 1.7 + R() * 3.6;
      var mx = Math.cos(ma) * mr, mz = Math.sin(ma) * mr;
      b.cyl(0.05, 0.07, 0.18, b.mat('plain', '#e8e0cc'), mx, 0.09, mz, 0, 0, 0, 'mushroom_stem', 10);
      b.sph(0.14, b.mat('plain', '#b23a2e'), mx, 0.2, mz, 1, 0.55, 1, 'mushroom_cap');
      b.sph(0.03, b.mat('plain', '#f2ead8'), mx + 0.05, 0.27, mz + 0.03, 1, 0.5, 1, 'mushroom_dot');
    }
    for (var fi = 0; fi < 34; fi++) {
      var fa = R() * 6.28, fr = 1.4 + R() * 4.4;
      var fx = Math.cos(fa) * fr, fz = Math.sin(fa) * fr;
      b.cyl(0.012, 0.016, 0.26, b.mat('plain', '#3e7a3e'), fx, 0.13, fz, 0, 0, 0, 'flower_stem', 6);
      b.sph(0.06, b.mat('plain', ['#c94f6d', '#e8e3d5', '#c9a227', '#9b6bc9'][fi % 4]), fx, 0.3, fz, 1, 0.85, 1, 'flower');
      b.sph(0.028, b.mat('plain', '#f2d06b'), fx, 0.345, fz, 1, 0.7, 1, 'flower_center');
    }
    for (var ri2 = 0; ri2 < 8; ri2++) {
      var ra2 = R() * 6.28, rr = 2.4 + R() * 3.2;
      b.sph(0.18 + R() * 0.26, b.mat('stone', '#a8a294'), Math.cos(ra2) * rr, 0.11, Math.sin(ra2) * rr, 1.25, 0.6, 1, 'rock');
    }
    // fallen log
    b.cyl(0.24, 0.27, 1.9, b.mat('bark', '#6b4a30', [2, 1]), -2.9, 0.25, 3.4, 0, 0.5, Math.PI / 2, 'fallen_log', 14);
    b.cyl(0.24, 0.24, 0.05, b.mat('wood', '#c9a876'), -2.05, 0.25, 2.98, 0, 0.5, Math.PI / 2, 'log_end', 14);
  }
  function buildChair(b) {
    var spec = b.spec;
    var fabricC = spec.color || '#5a6b7a';
    var woodM = b.mat('wood', spec.wood ? '#8a6238' : '#6b4a2f', [1, 2]);
    b.ground(3.6, '#4a4238', 'wood');
    b.cyl(2.15, 2.15, 0.045, b.mat('fabric', '#7a4a42', [5, 5]), 0, 0.025, 0, 0, 0, 0, 'rug', 40);
    b.tor(1.78, 0.035, b.mat('fabric', '#c9b18a', [8, 1]), 0, 0.055, 0, Math.PI / 2, 0, 0, 'rug_ring');
    if (spec.subtype === 'sofa') {
      var fab = b.mat('fabric', fabricC, [3, 2]);
      b.box(3.1, 0.62, 1.32, fab, 0, 0.55, 0, 0, 0, 0, 'sofa_base');
      b.box(3.1, 0.95, 0.34, fab, 0, 1.18, -0.52, -0.1, 0, 0, 'sofa_back');
      [-1.42, 1.42].forEach(function (ax) {
        b.box(0.42, 0.72, 1.36, fab, ax, 0.92, 0, 0, 0, 0, 'sofa_arm');
        b.cyl(0.21, 0.21, 1.3, fab, ax, 1.3, 0, Math.PI / 2, 0, 0, 'sofa_arm_roll', 16);
      });
      [-0.72, 0.72].forEach(function (cx) {
        b.box(1.34, 0.3, 1.08, b.mat('fabric', shade(fabricC, 1.12), [2.4, 2]), cx, 0.96, 0.08, 0, 0, 0, 'seat_cushion');
        b.box(1.3, 0.72, 0.24, b.mat('fabric', shade(fabricC, 1.06), [2.4, 1.6]), cx, 1.32, -0.34, -0.14, 0, 0, 'back_cushion');
      });
      b.box(0.56, 0.56, 0.18, b.mat('fabric', '#c9a227', [1.6, 1.6]), -1.05, 1.22, -0.18, -0.15, 0.2, 0.12, 'throw_pillow');
      b.box(0.52, 0.52, 0.18, b.mat('fabric', '#a84f42', [1.6, 1.6]), 1.08, 1.2, -0.16, -0.15, -0.18, -0.1, 'throw_pillow');
      [[-1.35, 0.55], [1.35, 0.55], [-1.35, -0.55], [1.35, -0.55]].forEach(function (p) {
        b.cyl(0.045, 0.065, 0.28, woodM, p[0], 0.14, p[1], 0, 0, 0, 'sofa_leg', 10);
      });
      // side table + lamp + book
      b.cyl(0.42, 0.42, 0.06, woodM, 2.25, 0.78, 0.15, 0, 0, 0, 'side_table_top', 24);
      b.cyl(0.05, 0.08, 0.75, woodM, 2.25, 0.39, 0.15, 0, 0, 0, 'side_table_leg', 12);
      b.box(0.4, 0.07, 0.3, b.mat('plain', '#8c2f2f'), 2.18, 0.85, 0.2, 0, 0.4, 0, 'book');
      b.box(0.36, 0.03, 0.26, b.mat('plain', '#f0ead8'), 2.18, 0.875, 0.2, 0, 0.4, 0, 'book_pages');
      return;
    }
    if (spec.subtype === 'table') {
      b.box(3.0, 0.14, 1.6, b.mat('wood', '#8a6238', [3.4, 1.8]), 0, 1.12, 0, 0, 0, 0, 'table_top');
      b.box(2.7, 0.16, 1.3, woodM, 0, 0.98, 0, 0, 0, 0, 'table_apron');
      [[-1.32, 0.62], [1.32, 0.62], [-1.32, -0.62], [1.32, -0.62]].forEach(function (p) {
        b.cyl(0.07, 0.095, 1.06, woodM, p[0], 0.53, p[1], 0, 0, 0, 'table_leg', 12);
        b.tor(0.09, 0.028, woodM, p[0], 0.78, p[1], Math.PI / 2, 0, 0, 'leg_ring');
      });
      // vase with flowers, plates, mugs, book stack
      var vasePts = [];
      [[0.01, 0], [0.17, 0.02], [0.21, 0.2], [0.12, 0.42], [0.1, 0.55], [0.14, 0.62]].forEach(function (p) { vasePts.push(new b.THREE.Vector2(p[0], p[1])); });
      b.add(new b.THREE.LatheGeometry(vasePts, 26), b.mat('marble', '#7a9bb5'), -0.85, 1.19, 0, 0, 0, 0, 'vase');
      for (var vi = 0; vi < 7; vi++) {
        var va = vi / 7 * 6.28;
        b.cyl(0.012, 0.016, 0.55, b.mat('plain', '#3e7a3e'), -0.85 + Math.cos(va) * 0.13, 2.02, Math.sin(va) * 0.13,
          Math.sin(va) * 0.42, 0, -Math.cos(va) * 0.42, 'flower_stem', 6);
        b.sph(0.085, b.mat('plain', ['#c94f6d', '#e8e3d5', '#c9a227'][vi % 3]),
          -0.85 + Math.cos(va) * 0.26, 2.32, Math.sin(va) * 0.26, 1, 0.9, 1, 'flower');
      }
      [0.55, 1.15].forEach(function (px, i) {
        b.cyl(0.3, 0.22, 0.045, b.mat('plain', '#eef0f2'), px, 1.21, i ? -0.35 : 0.38, 0, 0, 0, 'plate', 26);
        b.cyl(0.11, 0.09, 0.17, b.mat('plain', i ? '#8c2f2f' : '#2e5fa3'), px + 0.42, 1.28, i ? -0.35 : 0.38, 0, 0, 0, 'mug', 18);
        b.tor(0.07, 0.018, b.mat('plain', i ? '#8c2f2f' : '#2e5fa3'), px + 0.55, 1.28, i ? -0.35 : 0.38, 0, 0, 0, 'mug_handle', Math.PI);
      });
      b.box(0.46, 0.08, 0.34, b.mat('plain', '#3e5a4a'), 0.15, 1.23, -0.42, 0, -0.3, 0, 'book');
      b.box(0.42, 0.07, 0.3, b.mat('plain', '#c9a227'), 0.16, 1.3, -0.42, 0, -0.12, 0, 'book');
      return;
    }
    if (spec.subtype === 'lamp') {
      b.cyl(0.55, 0.66, 0.12, b.mat('metal', '#33373d'), 0, 0.06, 0, 0, 0, 0, 'lamp_base', 28);
      b.cyl(0.05, 0.05, 2.5, b.mat('metal', '#9aa0a8'), 0, 1.35, 0, 0, 0, 0, 'lamp_pole', 14);
      b.sph(0.12, b.mat('metal', '#c9a227'), 0, 1.55, 0, 1, 1, 1, 'lamp_joint');
      var shadeM = b.mat('fabric', spec.color || '#e6ddc8', [4, 2], { side: b.THREE.DoubleSide, emissive: new b.THREE.Color('#ffdf9e'), emissiveIntensity: 0.35 });
      b.cyl(0.52, 0.78, 0.95, shadeM, 0, 2.95, 0, 0, 0, 0, 'lamp_shade', 30);
      b.sph(0.2, b.mat('glow', '#ffe9b8', null, { emissiveIntensity: 2 }), 0, 2.82, 0, 1, 1.15, 1, 'bulb');
      b.tor(0.78, 0.025, b.mat('metal', '#c9a227'), 0, 2.48, 0, Math.PI / 2, 0, 0, 'shade_rim');
      b.tor(0.52, 0.025, b.mat('metal', '#c9a227'), 0, 3.42, 0, Math.PI / 2, 0, 0, 'shade_rim');
      // armchair beside it
      var fab2 = b.mat('fabric', '#6b4a42', [2.4, 2]);
      b.box(1.25, 0.5, 1.1, fab2, 1.55, 0.48, 0.35, 0, -0.4, 0, 'armchair_base');
      b.box(1.25, 0.95, 0.3, fab2, 1.78, 1.05, 0.02, -0.1, -0.4, 0, 'armchair_back');
      return;
    }
    // armchair (default chair)
    var fab = b.mat('fabric', fabricC, [2.6, 2]);
    var fabLight = b.mat('fabric', shade(fabricC, 1.14), [2.4, 1.8]);
    [[-0.62, 0.5], [0.62, 0.5], [-0.62, -0.5], [0.62, -0.5]].forEach(function (p) {
      b.cyl(0.045, 0.07, 0.52, woodM, p[0], 0.26, p[1], p[1] > 0 ? 0.06 : -0.06, 0, p[0] > 0 ? -0.05 : 0.05, 'chair_leg', 12);
      b.sph(0.055, b.mat('metal', '#c9a227'), p[0] * 1.03, 0.045, p[1] * 1.05, 1, 0.8, 1, 'leg_foot');
    });
    b.box(1.5, 0.34, 1.3, fab, 0, 0.68, 0, 0, 0, 0, 'seat_base');
    b.box(1.34, 0.3, 1.14, fabLight, 0, 0.98, 0.04, 0, 0, 0, 'seat_cushion');
    // tufting buttons
    for (var bx = -0.4; bx <= 0.41; bx += 0.4) for (var bz = -0.3; bz <= 0.41; bz += 0.35) {
      b.sph(0.032, b.mat('fabric', shade(fabricC, 0.72)), bx, 1.135, bz + 0.04, 1, 0.45, 1, 'tuft_button');
    }
    b.box(1.5, 1.55, 0.32, fab, 0, 1.62, -0.56, -0.12, 0, 0, 'backrest');
    b.box(1.3, 1.3, 0.2, fabLight, 0, 1.66, -0.42, -0.12, 0, 0, 'back_cushion');
    for (var by = 0; by < 3; by++) for (var bx2 = -0.4; bx2 <= 0.41; bx2 += 0.4) {
      b.sph(0.034, b.mat('fabric', shade(fabricC, 0.72)), bx2, 1.28 + by * 0.42, -0.3 - by * 0.05, 1, 1, 0.5, 'back_button');
    }
    b.cyl(0.17, 0.17, 1.42, fab, 0, 2.42, -0.66, 0, 0, Math.PI / 2, 'back_roll', 18);
    [-0.82, 0.82].forEach(function (ax) {
      b.box(0.3, 0.85, 1.28, fab, ax, 1.05, 0, 0, 0, 0, 'armrest');
      b.cyl(0.16, 0.16, 1.24, fabLight, ax, 1.52, 0, Math.PI / 2, 0, 0, 'arm_roll', 16);
      b.sph(0.17, fab, ax, 1.52, 0.62, 1, 1, 1, 'arm_front');
    });
    b.box(0.58, 0.58, 0.18, b.mat('fabric', '#c9a227', [1.6, 1.6]), -0.32, 1.42, -0.22, -0.16, 0.15, 0.14, 'throw_pillow');
    // ottoman + side table with book and mug
    b.box(1.05, 0.42, 0.72, fab, 0, 0.42, 1.55, 0, 0.06, 0, 'ottoman');
    b.box(0.95, 0.2, 0.62, fabLight, 0, 0.72, 1.55, 0, 0.06, 0, 'ottoman_top');
    [[-0.42, 1.32], [0.42, 1.32], [-0.42, 1.78], [0.42, 1.78]].forEach(function (p) {
      b.cyl(0.04, 0.06, 0.24, woodM, p[0], 0.12, p[1], 0, 0, 0, 'ottoman_leg', 10);
    });
    b.cyl(0.44, 0.44, 0.06, woodM, 1.85, 0.92, -0.3, 0, 0, 0, 'side_table_top', 26);
    b.cyl(0.05, 0.09, 0.88, woodM, 1.85, 0.46, -0.3, 0, 0, 0, 'side_table_leg', 12);
    b.cyl(0.3, 0.36, 0.06, woodM, 1.85, 0.03, -0.3, 0, 0, 0, 'side_table_base', 22);
    b.box(0.42, 0.07, 0.32, b.mat('plain', '#2e5fa3'), 1.78, 0.99, -0.36, 0, 0.35, 0, 'book');
    b.cyl(0.1, 0.085, 0.16, b.mat('plain', '#eef0f2'), 2.05, 1.03, -0.12, 0, 0, 0, 'mug', 18);
    b.cyl(0.085, 0.085, 0.02, b.mat('plain', '#4a2c1a'), 2.05, 1.1, -0.12, 0, 0, 0, 'coffee', 18);
  }
  function buildAnimal(b) {
    var spec = b.spec, R = b.R;
    if (spec.subtype === 'fish') {
      b.ground(3.6, '#2e4a5a', 'stone');
      var bodyC = spec.color || '#d97b36';
      var fish = b.mat('panel', bodyC, [2, 1.4]);
      b.sph(1.05, fish, 0, 1.45, 0, 1.55, 0.92, 0.52, 'fish_body');
      b.sph(0.62, b.mat('plain', shade(bodyC, 1.25)), 0.95, 1.42, 0, 1, 0.95, 0.6, 'fish_head');
      // tail + fins
      b.cone(0.72, 1.0, b.mat('plain', shade(bodyC, 0.85), null, { transparent: true, opacity: 0.9 }), -1.95, 1.5, 0, 0, 0, Math.PI / 2 + 0.5, 'tail_fin_top', 4);
      b.cone(0.72, 1.0, b.mat('plain', shade(bodyC, 0.85), null, { transparent: true, opacity: 0.9 }), -1.95, 1.28, 0, 0, 0, Math.PI / 2 - 0.5, 'tail_fin_bottom', 4);
      b.cone(0.5, 0.85, b.mat('plain', shade(bodyC, 0.9)), -0.25, 2.35, 0, 0, 0, 0.5, 'dorsal_fin', 4);
      [-1, 1].forEach(function (side) {
        b.cone(0.34, 0.72, b.mat('plain', shade(bodyC, 0.92), null, { transparent: true, opacity: 0.9 }),
          0.55, 1.15, side * 0.52, side * 1.9, 0, 0.7, 'pectoral_fin', 4);
        b.sph(0.11, b.mat('plain', '#ffffff'), 1.32, 1.62, side * 0.34, 1, 1, 0.6, 'eye_white');
        b.sph(0.062, b.mat('plain', '#14161a'), 1.38, 1.62, side * 0.4, 1, 1, 0.6, 'eye');
        b.tor(0.42, 0.03, b.mat('plain', shade(bodyC, 0.7)), 0.78, 1.45, side * 0.4, 0, side * 0.5, 0, 'gill', Math.PI * 1.2);
      });
      for (var si = 0; si < 4; si++) {
        b.tor(0.88 - si * 0.1, 0.045, b.mat('plain', si % 2 ? '#f2ead8' : shade(bodyC, 0.72)),
          0.35 - si * 0.48, 1.45, 0, 0, Math.PI / 2, 0, 'stripe');
      }
      b.tor(0.14, 0.035, b.mat('plain', '#8c4a3a'), 1.58, 1.34, 0, 0, Math.PI / 2, 0, 'mouth');
      // bubbles + coral + seaweed
      for (var bi = 0; bi < 9; bi++) {
        b.sph(0.05 + R() * 0.09, b.mat('glass', '#cfe8f2', null, { opacity: 0.45 }),
          1.7 + (R() - 0.5) * 0.5, 1.7 + bi * 0.3, (R() - 0.5) * 0.6, 1, 1, 1, 'bubble');
      }
      [[-2.3, 1.6], [2.4, -1.5], [-1.4, -2.2]].forEach(function (p) {
        for (var ci = 0; ci < 5; ci++) {
          b.cyl(0.035, 0.07, 0.5 + R() * 0.5, b.mat('plain', ci % 2 ? '#c96a7a' : '#d98a5a'),
            p[0] + (R() - 0.5) * 0.5, 0.35, p[1] + (R() - 0.5) * 0.5, (R() - 0.5) * 0.7, 0, (R() - 0.5) * 0.7, 'coral', 8);
        }
      });
      for (var wi = 0; wi < 10; wi++) {
        var wa = R() * 6.28, wr = 2.2 + R() * 1.2;
        b.cone(0.09, 0.9 + R() * 0.7, b.mat('leaf', '#2f7a5c'), Math.cos(wa) * wr, 0.55, Math.sin(wa) * wr,
          (R() - 0.5) * 0.5, 0, (R() - 0.5) * 0.5, 'seaweed', 7);
      }
      return;
    }
    if (spec.subtype === 'bird') {
      b.ground(3.2, '#4a7d3c', 'grass');
      // branch perch
      b.cyl(0.09, 0.13, 3.4, b.mat('bark', '#5d4230', [2, 1]), 0, 0.95, 0, 0, 0.25, Math.PI / 2 - 0.08, 'perch', 12);
      b.cyl(0.05, 0.08, 1.1, b.mat('bark', '#5d4230'), -1.35, 0.5, 0.35, 0.3, 0, 0.5, 'perch_leg', 10);
      var bodyC2 = spec.color || '#3a6ea8';
      var feather = b.mat('fur', bodyC2, [2, 2]);
      b.sph(0.72, feather, 0, 1.78, 0, 1.05, 1.12, 0.92, 'bird_body');
      b.sph(0.55, b.mat('fur', shade(bodyC2, 1.35), [2, 2]), 0.12, 1.62, 0.34, 0.92, 1, 0.72, 'bird_breast');
      b.sph(0.46, feather, 0.08, 2.62, 0.12, 1, 1, 0.95, 'bird_head');
      b.cone(0.16, 0.52, b.mat('plain', '#e0a83c'), 0.1, 2.56, 0.68, Math.PI / 2 + 0.25, 0, 0, 'beak', 14);
      b.cone(0.12, 0.36, b.mat('plain', '#c98f2e'), 0.1, 2.44, 0.6, Math.PI / 2 + 0.5, 0, 0, 'beak_lower', 12);
      [-1, 1].forEach(function (side) {
        b.sph(0.1, b.mat('plain', '#ffffff'), side * 0.3, 2.74, 0.42, 1, 1, 0.65, 'eye_white');
        b.sph(0.058, b.mat('plain', '#14161a'), side * 0.32, 2.74, 0.5, 1, 1, 0.6, 'eye');
        b.sph(0.02, b.mat('plain', '#ffffff'), side * 0.34, 2.78, 0.55, 1, 1, 0.6, 'eye_glint');
        // wing: layered flattened spheres
        for (var wi2 = 0; wi2 < 3; wi2++) {
          b.sph(0.52 - wi2 * 0.09, b.mat('fur', shade(bodyC2, 0.82 + wi2 * 0.1), [2, 2]),
            side * (0.62 + wi2 * 0.05), 1.95 - wi2 * 0.22, -0.12 - wi2 * 0.14, 0.42, 1.05, 1.25, 'wing');
        }
        // feet gripping perch
        b.cyl(0.035, 0.04, 0.34, b.mat('plain', '#c98f2e'), side * 0.26, 1.12, 0.12, 0.15, 0, 0, 'leg', 8);
        [-0.35, 0, 0.35].forEach(function (ta) {
          b.cyl(0.02, 0.028, 0.3, b.mat('plain', '#c98f2e'), side * 0.26 + Math.sin(ta) * 0.1, 0.98, 0.22, 1.15, ta, 0, 'toe', 7);
        });
      });
      // crest + tail feathers
      for (var cri = 0; cri < 4; cri++) {
        b.cone(0.07, 0.5, b.mat('fur', shade(bodyC2, 1.2)), (cri - 1.5) * 0.11, 3.14, -0.02, -0.35 - Math.abs(cri - 1.5) * 0.14, 0, (cri - 1.5) * 0.22, 'crest', 8);
      }
      for (var ti = 0; ti < 5; ti++) {
        b.box(0.16, 1.15, 0.045, b.mat('fur', shade(bodyC2, 0.78 + ti * 0.06), [1, 2]),
          (ti - 2) * 0.15, 1.05, -0.72, 0.62, 0, (ti - 2) * 0.13, 'tail_feather');
      }
      bush(b, -2.2, 1.7, 1.0); bush(b, 2.4, 1.5, 0.9);
      smallTree(b, -2.6, -1.9, 0.95); smallTree(b, 2.8, -2.1, 0.8);
      return;
    }
    // quadruped (dog / cat / dragon / generic animal)
    var dragon = spec.subtype === 'dragon', cat = spec.subtype === 'cat';
    var furC = spec.color || (dragon ? '#3e7a5c' : cat ? '#8a8d91' : '#a87a4e');
    var fur = b.mat(dragon ? 'panel' : 'fur', furC, [2.4, 2]);
    var belly = b.mat(dragon ? 'plain' : 'fur', shade(furC, 1.3), [2, 2]);
    b.ground(4.0, dragon ? '#4a4a42' : '#4a7d3c', dragon ? 'stone' : 'grass');
    var bodyY = 1.18;
    b.sph(0.95, fur, 0, bodyY, 0, 1.5, 0.92, 0.86, 'body');
    b.sph(0.8, belly, 0.08, bodyY - 0.28, 0, 1.45, 0.78, 0.74, 'belly');
    b.sph(0.72, fur, 0.95, bodyY + 0.12, 0, 1, 0.95, 0.88, 'chest');
    // legs + paws
    [[0.88, 0.42], [0.88, -0.42], [-0.92, 0.44], [-0.92, -0.44]].forEach(function (p) {
      b.cyl(0.17, 0.21, 0.72, fur, p[0], 0.72, p[1], 0, 0, p[0] > 0 ? -0.05 : 0.07, 'upper_leg', 14);
      b.cyl(0.12, 0.14, 0.55, fur, p[0] + (p[0] > 0 ? 0.04 : -0.03), 0.3, p[1], 0, 0, 0, 'lower_leg', 12);
      b.sph(0.19, fur, p[0] + 0.09, 0.11, p[1], 1.35, 0.62, 1, 'paw');
      [-0.09, 0, 0.09].forEach(function (tz) {
        b.cone(0.032, 0.13, b.mat('plain', dragon ? '#e8e0cc' : '#3a3230'), p[0] + 0.32, 0.07, p[1] + tz, 0, 0, -Math.PI / 2, 'claw', 8);
      });
    });
    // neck + head
    b.cyl(0.34, 0.46, 0.72, fur, 1.52, bodyY + 0.42, 0, 0, 0, -0.72, 'neck', 16);
    var hx = 1.98, hy = bodyY + 0.78;
    b.sph(0.52, fur, hx, hy, 0, 1.12, 0.98, 0.9, 'head');
    b.sph(0.34, belly, hx + 0.42, hy - 0.16, 0, 1.25, 0.78, 0.82, 'muzzle');
    b.sph(0.13, b.mat('plain', dragon ? '#2e4a3a' : '#26262a'), hx + 0.78, hy - 0.04, 0, 1, 0.85, 1.15, 'nose');
    [-1, 1].forEach(function (side) {
      b.sph(0.035, b.mat('plain', '#14161a'), hx + 0.86, hy - 0.02, side * 0.07, 1, 1, 1, 'nostril');
      b.sph(0.105, b.mat('plain', '#ffffff'), hx + 0.3, hy + 0.2, side * 0.34, 1, 1.1, 0.62, 'eye_white');
      b.sph(0.062, b.mat('plain', dragon ? '#e0a83c' : '#3a2a1a'), hx + 0.37, hy + 0.2, side * 0.4, 1, 1.15, 0.55, 'iris');
      b.sph(0.032, b.mat('plain', '#14161a'), hx + 0.41, hy + 0.2, side * 0.43, 1, 1.5, 0.5, 'pupil');
      b.sph(0.018, b.mat('plain', '#ffffff'), hx + 0.43, hy + 0.26, side * 0.45, 1, 1, 0.5, 'eye_glint');
      if (cat || dragon) {
        b.cone(0.17, 0.44, fur, hx - 0.18, hy + 0.52, side * 0.3, side * 0.28, 0, -0.14, 'ear', 12);
        b.cone(0.1, 0.3, b.mat('plain', dragon ? '#c9a876' : '#d9a0ae'), hx - 0.14, hy + 0.5, side * 0.32, side * 0.28, 0, -0.14, 'inner_ear', 10);
      } else {
        b.sph(0.3, b.mat('fur', shade(furC, 0.78), [1.6, 1.6]), hx - 0.16, hy + 0.12, side * 0.46, 0.72, 1.35, 0.42, 'floppy_ear');
      }
      if (dragon) {
        b.cone(0.09, 0.62, b.mat('plain', '#e8e0cc'), hx - 0.34, hy + 0.42, side * 0.26, side * 0.35, 0, 0.85, 'horn', 10);
      }
      // whiskers (cat) / cheek spikes (dragon)
      if (cat) for (var wi3 = 0; wi3 < 3; wi3++) {
        b.cyl(0.006, 0.008, 0.62, b.mat('plain', '#e8e6df'), hx + 0.62, hy - 0.14 + wi3 * 0.07, side * 0.42,
          side * (1.25 - wi3 * 0.22), 0, -0.5, 'whisker', 5);
      }
    });
    // mouth + tongue / teeth
    b.tor(0.17, 0.028, b.mat('plain', '#5a3a34'), hx + 0.66, hy - 0.3, 0, 0, Math.PI / 2, 0, 'mouth', Math.PI);
    if (!dragon) b.box(0.34, 0.05, 0.2, b.mat('plain', '#d97b8c'), hx + 0.62, hy - 0.42, 0, 0, 0, -0.22, 'tongue');
    if (dragon) for (var dti = 0; dti < 5; dti++) {
      b.cone(0.035, 0.16, b.mat('plain', '#f2ead8'), hx + 0.52 + dti * 0.11, hy - 0.38, (dti % 2 ? 0.13 : -0.13), Math.PI, 0, 0, 'tooth', 7);
    }
    // collar (dog/cat) with tag
    if (!dragon) {
      b.tor(0.44, 0.07, b.mat('fabric', '#8c2f2f', [4, 1]), 1.6, bodyY + 0.52, 0, 0, Math.PI / 2, 0.72, 'collar');
      b.cyl(0.09, 0.09, 0.03, b.mat('metal', '#c9a227'), 1.86, bodyY + 0.14, 0, Math.PI / 2, 0, 0, 'collar_tag', 16);
    }
    // tail: curved segments
    var tailSegs = dragon ? 7 : 5;
    for (var tsi = 0; tsi < tailSegs; tsi++) {
      var tt = tsi / tailSegs;
      var tx = -1.35 - tt * (dragon ? 1.7 : 0.95);
      var ty = bodyY + 0.18 + Math.sin(tt * 2.4) * (cat ? 0.75 : 0.42) - tt * (dragon ? 0.55 : 0.1);
      b.sph(0.19 * (1 - tt * 0.55), fur, tx, ty, Math.sin(tt * 3) * 0.14, 1.25, 0.95, 0.95, 'tail');
    }
    if (dragon) {
      b.cone(0.3, 0.62, b.mat('plain', shade(furC, 0.72)), -3.2, bodyY - 0.28, 0, 0, 0, Math.PI / 2 + 0.35, 'tail_spade', 4);
      // back spikes
      for (var spi = 0; spi < 7; spi++) {
        var sx = 1.45 - spi * 0.52;
        b.cone(0.11, 0.42 - Math.abs(spi - 3) * 0.04, b.mat('plain', '#e8e0cc'), sx, bodyY + 0.92 - Math.abs(spi - 3) * 0.05, 0, 0, 0, 0.32, 'back_spike', 8);
      }
      // wings: membrane fans
      [-1, 1].forEach(function (side) {
        var wingM = b.mat('plain', shade(furC, 1.25), null, { transparent: true, opacity: 0.88, side: b.THREE.DoubleSide });
        for (var wfi = 0; wfi < 4; wfi++) {
          var wa = wfi / 3;
          b.box(1.5 - wa * 0.35, 0.035, 0.78, wingM,
            -0.15 - wa * 0.55, bodyY + 1.15 + Math.sin(wa * 1.8) * 0.55, side * (0.85 + wa * 0.72),
            side * (0.5 - wa * 0.42), side * wa * 0.5, 0.28, 'wing_membrane');
        }
        b.cyl(0.05, 0.08, 1.9, fur, -0.35, bodyY + 1.42, side * 1.05, side * 1.05, 0, 0.55, 'wing_arm', 10);
        b.cone(0.06, 0.34, b.mat('plain', '#e8e0cc'), 0.28, bodyY + 1.78, side * 0.72, side * 0.4, 0, -0.5, 'wing_claw', 8);
      });
      // treasure pile
      for (var coi = 0; coi < 16; coi++) {
        var ca = R() * 6.28, cr = R() * 0.75;
        b.cyl(0.11, 0.11, 0.035, b.mat('metal', '#c9a227'), 2.6 + Math.cos(ca) * cr, 0.05 + R() * 0.16, 1.9 + Math.sin(ca) * cr,
          (R() - 0.5) * 0.6, R() * 3, (R() - 0.5) * 0.6, 'gold_coin', 14);
      }
      b.sph(0.13, b.mat('glow', '#c94f6d', null, { emissiveIntensity: 0.7 }), 2.6, 0.3, 1.9, 1, 0.85, 1, 'gem');
    } else {
      bush(b, -2.6, 2.0, 1.0); bush(b, 2.9, -1.9, 0.9);
      // ball toy
      b.sph(0.3, b.mat('plain', '#c23b2e'), 2.5, 0.3, 1.55, 1, 1, 1, 'ball');
      b.tor(0.3, 0.045, b.mat('plain', '#f2ead8'), 2.5, 0.3, 1.55, 0.7, 0.4, 0, 'ball_stripe');
    }
  }
  function buildSpaceship(b) {
    var spec = b.spec;
    var hull = b.mat('panel', spec.color || '#c8ccd2', [2.4, 2.4]);
    var accent = b.mat('paint', '#b23a2e'), dark = b.mat('metal', '#33373d');
    var glowM = b.mat('glow', '#7fd4ff', null, { emissiveIntensity: 1.8 });
    b.ground(4.4, '#26292e', 'concrete');
    b.tor(2.5, 0.045, b.mat('glow', '#ffb35c', null, { emissiveIntensity: 0.9 }), 0, 0.04, 0, Math.PI / 2, 0, 0, 'landing_ring');
    b.tor(1.9, 0.03, b.mat('metal', '#565d66'), 0, 0.04, 0, Math.PI / 2, 0, 0, 'landing_ring2');
    if (spec.subtype === 'rocket') {
      var pts = [];
      [[0.01, 0], [0.72, 0.05], [0.82, 0.7], [0.82, 2.6], [0.7, 3.5], [0.42, 4.3], [0.14, 4.95], [0.01, 5.3]]
        .forEach(function (p) { pts.push(new b.THREE.Vector2(p[0], p[1])); });
      b.add(new b.THREE.LatheGeometry(pts, 36), hull, 0, 0.85, 0, 0, 0, 0, 'rocket_body');
      b.tor(0.84, 0.07, accent, 0, 3.35, 0, Math.PI / 2, 0, 0, 'rocket_band');
      b.tor(0.84, 0.07, accent, 0, 1.65, 0, Math.PI / 2, 0, 0, 'rocket_band');
      // portholes
      for (var pi = 0; pi < 3; pi++) {
        var pa = pi / 3 * 6.28 + 0.5;
        b.tor(0.21, 0.045, b.mat('metal', '#c9a227'), Math.cos(pa) * 0.8, 4.05, Math.sin(pa) * 0.8, 0, -pa + Math.PI / 2, 0, 'porthole_rim');
        b.cyl(0.19, 0.19, 0.05, b.mat('glass', '#7fd4ff', null, { opacity: 0.75 }), Math.cos(pa) * 0.8, 4.05, Math.sin(pa) * 0.8,
          Math.PI / 2, 0, -pa, 'porthole', 20);
      }
      // fins + engine + flame
      for (var fi = 0; fi < 4; fi++) {
        var fa = fi / 4 * 6.28 + 0.4;
        b.box(0.08, 1.25, 0.78, accent, Math.cos(fa) * 0.98, 1.25, Math.sin(fa) * 0.98, 0, -fa, 0, 'fin');
      }
      b.cone(0.52, 0.72, dark, 0, 0.72, 0, Math.PI, 0, 0, 'engine_bell', 26);
      b.cone(0.34, 1.05, b.mat('glow', '#ffb35c', null, { transparent: true, opacity: 0.8, emissiveIntensity: 1.6 }), 0, 0.28, 0, Math.PI, 0, 0, 'flame', 20);
      b.cone(0.18, 0.7, b.mat('glow', '#fff3cf', null, { transparent: true, opacity: 0.9, emissiveIntensity: 2 }), 0, 0.42, 0, Math.PI, 0, 0, 'flame_core', 16);
      // gantry
      b.box(0.16, 4.6, 0.16, dark, -1.75, 2.3, 0, 0, 0, 0, 'gantry');
      b.box(0.16, 4.6, 0.16, dark, -1.75, 2.3, 0.75, 0, 0, 0, 'gantry');
      for (var gi = 0; gi < 6; gi++) b.box(0.1, 0.1, 0.85, dark, -1.75, 0.6 + gi * 0.75, 0.38, 0, 0, 0, 'gantry_rung');
      b.box(1.15, 0.12, 0.5, dark, -1.25, 4.35, 0.38, 0, 0, 0, 'gantry_arm');
      b.sph(0.09, b.mat('glow', '#ff4a3d'), -1.75, 4.72, 0.38, 1, 1, 1, 'gantry_beacon');
      return;
    }
    if (spec.subtype === 'plane') {
      var fus = b.cyl(0.52, 0.58, 4.6, hull, 0, 1.35, 0, 0, 0, Math.PI / 2, 'fuselage', 28);
      fus.scale.set(1, 1, 1);
      b.sph(0.54, hull, 2.35, 1.35, 0, 1.5, 1, 1, 'nose');
      b.cone(0.5, 1.3, hull, -2.85, 1.48, 0, 0, 0, Math.PI / 2 + 0.14, 'tail_cone', 24);
      b.box(0.85, 0.34, 0.92, b.mat('glass', '#2e4256', null, { opacity: 0.85 }), 2.05, 1.62, 0, 0, 0, -0.18, 'cockpit');
      for (var wi = 0; wi < 9; wi++) {
        [-1, 1].forEach(function (side) {
          b.box(0.2, 0.2, 0.04, b.mat('glass', '#9fc6dc', null, { opacity: 0.8 }), 1.35 - wi * 0.42, 1.52, side * 0.55, 0, 0, 0, 'cabin_window');
        });
      }
      b.box(4.4, 0.16, 0.06, accent, -0.1, 1.22, 0.56, 0, 0, 0, 'livery_stripe');
      b.box(4.4, 0.16, 0.06, accent, -0.1, 1.22, -0.56, 0, 0, 0, 'livery_stripe');
      // wings + engines
      [-1, 1].forEach(function (side) {
        b.box(1.35, 0.09, 2.6, hull, -0.15, 1.05, side * 1.7, side * 0.07, side * -0.22, 0, 'wing');
        b.box(0.5, 0.42, 0.08, accent, -0.72, 1.28, side * 2.92, 0, side * -0.22, 0, 'winglet');
        b.cyl(0.3, 0.34, 0.95, dark, 0.35, 0.72, side * 1.55, 0, 0, Math.PI / 2, 'engine', 22);
        b.tor(0.3, 0.05, b.mat('metal', '#9aa0a8'), 0.84, 0.72, side * 1.55, 0, Math.PI / 2, 0, 'engine_intake');
        b.cyl(0.2, 0.2, 0.06, b.mat('glow', '#ffb35c', null, { emissiveIntensity: 0.8 }), -0.14, 0.72, side * 1.55, 0, 0, Math.PI / 2, 'engine_glow', 18);
      });
      b.box(0.95, 1.05, 0.1, accent, -3.15, 2.05, 0, 0, 0, 0.32, 'tail_fin');
      [-1, 1].forEach(function (side) {
        b.box(0.7, 0.07, 1.05, hull, -3.2, 1.62, side * 0.62, side * 0.05, side * -0.18, 0, 'tail_wing');
      });
      // landing gear
      [[1.7, 0], [-0.3, 0.75], [-0.3, -0.75]].forEach(function (p) {
        b.cyl(0.045, 0.045, 0.72, dark, p[0], 0.48, p[1], 0, 0, 0, 'gear_strut', 10);
        b.tor(0.2, 0.09, b.mat('rubber', '#1b1b1e'), p[0], 0.2, p[1], 0, 0, 0, 'gear_wheel');
      });
      return;
    }
    // spaceship (hovering over pad)
    var hullPts = [];
    [[0.01, -1.9], [0.55, -1.75], [0.85, -1.1], [0.95, -0.2], [0.88, 0.8], [0.62, 1.6], [0.3, 2.25], [0.01, 2.6]]
      .forEach(function (p) { hullPts.push(new b.THREE.Vector2(p[0], p[1])); });
    var ship = b.add(new b.THREE.LatheGeometry(hullPts, 40), hull, 0, 1.85, 0, 0, 0, -Math.PI / 2, 'hull');
    ship.position.x = 0.1;
    b.tor(0.9, 0.09, accent, 0.55, 1.85, 0, 0, Math.PI / 2, 0, 'hull_band');
    b.tor(0.72, 0.06, glowM, -0.85, 1.85, 0, 0, Math.PI / 2, 0, 'hull_light_ring');
    // cockpit canopy
    b.sph(0.52, b.mat('glass', '#7fd4ff', null, { opacity: 0.6, roughness: 0.04 }), 1.35, 2.28, 0, 1.5, 0.78, 0.95, 'canopy');
    b.tor(0.5, 0.045, dark, 1.35, 2.14, 0, Math.PI / 2, 0, 0, 'canopy_frame');
    // nose probe + side pods
    b.cyl(0.02, 0.045, 0.85, dark, 2.95, 1.85, 0, 0, 0, -Math.PI / 2, 'nose_probe', 8);
    b.sph(0.07, b.mat('glow', '#ff4a3d'), 3.4, 1.85, 0, 1, 1, 1, 'probe_tip');
    [-1, 1].forEach(function (side) {
      // swept wing
      b.box(1.7, 0.09, 1.85, hull, -0.75, 1.72, side * 1.45, side * 0.1, side * 0.42, 0, 'wing');
      b.box(0.62, 0.5, 0.09, accent, -1.55, 1.98, side * 2.18, 0, side * 0.42, 0, 'winglet');
      b.box(1.2, 0.05, 0.16, glowM, -0.7, 1.66, side * 1.6, side * 0.1, side * 0.42, 0, 'wing_light');
      // engine pod
      b.cyl(0.3, 0.36, 1.7, hull, -0.55, 1.32, side * 1.28, 0, 0, Math.PI / 2, 'engine_pod', 22);
      b.cone(0.3, 0.55, accent, 0.55, 1.32, side * 1.28, 0, 0, -Math.PI / 2, 'pod_nose', 20);
      b.cyl(0.24, 0.3, 0.3, dark, -1.52, 1.32, side * 1.28, 0, 0, Math.PI / 2, 'pod_nozzle', 20);
      b.cone(0.2, 0.95, b.mat('glow', '#7fd4ff', null, { transparent: true, opacity: 0.75, emissiveIntensity: 1.7 }),
        -2.1, 1.32, side * 1.28, 0, 0, Math.PI / 2, 'engine_flame', 16);
      // landing leg
      b.cyl(0.05, 0.07, 1.05, dark, 0.7, 0.62, side * 0.72, side * 0.35, 0, -0.18, 'landing_leg', 10);
      b.cyl(0.3, 0.36, 0.09, dark, 0.88, 0.06, side * 0.92, 0, 0, 0, 'landing_foot', 18);
    });
    b.cyl(0.05, 0.07, 1.0, dark, -1.15, 0.6, 0, 0, 0, 0.3, 'landing_leg_rear', 10);
    b.cyl(0.3, 0.36, 0.09, dark, -1.32, 0.06, 0, 0, 0, 0, 'landing_foot_rear', 18);
    // main engine + dorsal fin + antenna + windows
    b.cone(0.55, 0.7, dark, -1.95, 1.85, 0, 0, 0, Math.PI / 2, 'main_nozzle', 26);
    b.cone(0.36, 1.25, b.mat('glow', '#7fd4ff', null, { transparent: true, opacity: 0.7, emissiveIntensity: 1.7 }), -2.85, 1.85, 0, 0, 0, Math.PI / 2, 'main_flame', 18);
    b.box(1.05, 0.72, 0.09, accent, -1.15, 2.72, 0, 0, 0, 0.38, 'dorsal_fin');
    b.cyl(0.016, 0.026, 0.8, dark, 0.35, 3.05, 0, 0, 0, -0.22, 'antenna', 8);
    b.sph(0.06, glowM, 0.44, 3.45, 0, 1, 1, 1, 'antenna_tip');
    for (var pwi = 0; pwi < 4; pwi++) {
      [-1, 1].forEach(function (side) {
        b.cyl(0.11, 0.11, 0.05, b.mat('glow', '#ffe9b8', null, { emissiveIntensity: 1 }), 0.75 - pwi * 0.48, 2.05, side * 0.88,
          Math.PI / 2, 0, 0, 'porthole', 16);
      });
    }
    // crates + fuel barrels on pad
    b.box(0.72, 0.72, 0.72, b.mat('panel', '#6d7278', [1, 1]), 2.9, 0.36, 2.2, 0, 0.4, 0, 'crate');
    b.box(0.55, 0.55, 0.55, b.mat('panel', '#8a9099'), 2.85, 1.0, 2.25, 0, 0.15, 0, 'crate');
    [-2.9, -2.25].forEach(function (bx) {
      b.cyl(0.3, 0.3, 0.85, accent, bx, 0.43, 2.5, 0, 0, 0, 'fuel_barrel', 18);
      b.tor(0.31, 0.03, dark, bx, 0.68, 2.5, Math.PI / 2, 0, 0, 'barrel_ring');
    });
  }
  function buildGeneric(b) {
    var spec = b.spec, R = b.R;
    var main = spec.color || '#b9bec6';
    b.ground(3.8, '#2b2e33', 'concrete');
    b.cyl(1.5, 1.7, 0.32, b.mat('marble', '#d8d5cc', [3, 0.6]), 0, 0.16, 0, 0, 0, 0, 'pedestal_base', 36);
    b.cyl(1.12, 1.3, 0.72, b.mat('stone', '#8a8d91', [3, 1]), 0, 0.68, 0, 0, 0, 0, 'pedestal', 36);
    b.cyl(1.32, 1.18, 0.2, b.mat('marble', '#e6e3da', [3, 0.5]), 0, 1.14, 0, 0, 0, 0, 'pedestal_top', 36);
    b.tor(1.32, 0.035, b.mat('metal', '#c9a227'), 0, 1.25, 0, Math.PI / 2, 0, 0, 'pedestal_trim');
    var kindMat = spec.metal || !spec.wood ? b.mat('metal', main) : b.mat('wood', main, [2, 2]);
    var knot = b.add(new b.THREE.TorusKnotGeometry(0.78, 0.27, 180, 28), kindMat, 0, 2.55, 0, 0.5, 0.4, 0, 'sculpture');
    knot.castShadow = true;
    b.sph(0.34, b.mat('glow', '#ffd98a', null, { emissiveIntensity: 1.1 }), 0, 2.55, 0, 1, 1, 1, 'core_orb');
    b.tor(1.45, 0.045, b.mat('metal', '#c9a227'), 0, 2.55, 0, Math.PI / 2.6, 0.3, 0, 'orbit_ring');
    b.tor(1.68, 0.03, b.mat('metal', '#8a9099'), 0, 2.55, 0, Math.PI / 1.8, -0.5, 0.4, 'orbit_ring2');
    for (var oi = 0; oi < 6; oi++) {
      var oa = oi / 6 * 6.28 + R() * 0.4;
      b.sph(0.11 + R() * 0.08, b.mat(oi % 2 ? 'metal' : 'marble', oi % 2 ? '#c9a227' : '#d8d5cc'),
        Math.cos(oa) * 1.45, 2.55 + Math.sin(oa * 2) * 0.42, Math.sin(oa) * 1.45, 1, 1, 1, 'orbit_orb');
    }
    // spotlights on floor
    for (var sli = 0; sli < 3; sli++) {
      var sa = sli / 3 * 6.28 + 0.6;
      var sx = Math.cos(sa) * 2.5, sz = Math.sin(sa) * 2.5;
      b.cyl(0.16, 0.22, 0.3, b.mat('metal', '#33373d'), sx, 0.15, sz, Math.sin(sa) * 0.5, 0, -Math.cos(sa) * 0.5, 'spotlight', 16);
      b.cyl(0.13, 0.13, 0.04, b.mat('glow', '#ffe9b8', null, { emissiveIntensity: 1.6 }), sx * 0.96, 0.32, sz * 0.96,
        Math.PI / 2 + Math.sin(sa) * 0.5, 0, -Math.cos(sa) * 0.5, 'spotlight_lens', 16);
    }
    // plaque
    b.box(0.85, 0.5, 0.06, b.mat('metal', '#c9a227'), 0, 0.68, 1.24, -0.12, 0, 0, 'plaque');
    b.box(0.68, 0.06, 0.02, b.mat('plain', '#4a3a14'), 0, 0.78, 1.28, -0.12, 0, 0, 'plaque_line');
    b.box(0.5, 0.05, 0.02, b.mat('plain', '#4a3a14'), 0, 0.64, 1.29, -0.12, 0, 0, 'plaque_line');
  }
  var BUILDERS = {
    house: buildHouse, building: buildBuilding, car: buildCar, robot: buildRobot,
    tree: buildTree, chair: buildChair, animal: buildAnimal, spaceship: buildSpaceship, generic: buildGeneric
  };

  /* ---------------- exporters ---------------- */
  function collectMeshes(THREE, root) {
    root.updateMatrixWorld(true);
    var inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    var out = [];
    root.traverse(function (o) {
      if (!o.isMesh || !o.geometry) return;
      var geo = o.geometry.clone();
      var m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
      geo.applyMatrix4(m);
      out.push({ name: o.name || 'part', geo: geo, mat: Array.isArray(o.material) ? o.material[0] : o.material });
    });
    return out;
  }
  function texturePngBytes(tex) {
    return new Promise(function (resolve) {
      try {
        var img = tex && tex.image;
        if (!img) return resolve(null);
        var c = document.createElement('canvas');
        c.width = img.width || 256; c.height = img.height || 256;
        c.getContext('2d').drawImage(img, 0, 0);
        c.toBlob(function (blob) {
          if (!blob) return resolve(null);
          blob.arrayBuffer().then(function (buf) { resolve(new Uint8Array(buf)); }, function () { resolve(null); });
        }, 'image/png');
      } catch (e) { resolve(null); }
    });
  }
  function exportGLB(THREE, root, title) {
    var meshes = collectMeshes(THREE, root);
    var matIndex = {}, materials = [], texImages = [], images = [], textures = [];
    var texJobs = [];
    meshes.forEach(function (mm) {
      var mat = mm.mat;
      if (!mat || matIndex[mat.uuid] != null) return;
      matIndex[mat.uuid] = materials.length;
      var col = mat.color ? mat.color : new THREE.Color('#ffffff');
      var pbr = {
        baseColorFactor: [col.r, col.g, col.b, mat.opacity != null ? mat.opacity : 1],
        metallicFactor: mat.metalness != null ? mat.metalness : 0,
        roughnessFactor: mat.roughness != null ? mat.roughness : 0.85
      };
      var entry = { name: mat.name || 'material', pbrMetallicRoughness: pbr, doubleSided: mat.side === THREE.DoubleSide };
      if (mat.emissive && (mat.emissive.r > 0.01 || mat.emissive.g > 0.01 || mat.emissive.b > 0.01)) {
        var ei = clamp(mat.emissiveIntensity || 1, 0, 1);
        entry.emissiveFactor = [mat.emissive.r * ei, mat.emissive.g * ei, mat.emissive.b * ei];
      }
      if (mat.transparent) entry.alphaMode = 'BLEND';
      materials.push(entry);
      if (mat.map && mat.map.image) {
        var tkey = texImages.indexOf(mat.map.image);
        if (tkey < 0) {
          texImages.push(mat.map.image);
          tkey = textures.length;
          textures.push({ sampler: 0, source: images.length });
          images.push(null);
          (function (slot, map) {
            texJobs.push(texturePngBytes(map).then(function (bytes) { images[slot] = bytes; }));
          })(images.length - 1, mat.map);
        }
        pbr.baseColorTexture = { index: tkey };
        // textured materials: color already baked into the canvas texture
        if (mat.userData && mat.userData.kind && mat.userData.kind !== 'plain') {
          pbr.baseColorFactor = [1, 1, 1, pbr.baseColorFactor[3]];
        }
      }
    });
    return Promise.all(texJobs).then(function () {
      var binParts = [], binLen = 0;
      var bufferViews = [], accessors = [];
      function addView(bytes, target) {
        var pad = (4 - (binLen % 4)) % 4;
        if (pad) { binParts.push(new Uint8Array(pad)); binLen += pad; }
        var view = { buffer: 0, byteOffset: binLen, byteLength: bytes.byteLength };
        if (target) view.target = target;
        bufferViews.push(view);
        binParts.push(bytes); binLen += bytes.byteLength;
        return bufferViews.length - 1;
      }
      function addAccessor(view, compType, count, type, minMax) {
        var acc = { bufferView: view, componentType: compType, count: count, type: type };
        if (minMax) { acc.min = minMax[0]; acc.max = minMax[1]; }
        accessors.push(acc);
        return accessors.length - 1;
      }
      var gltfMeshes = [], nodes = [];
      meshes.forEach(function (mm) {
        var geo = mm.geo;
        var pos = geo.getAttribute('position');
        var nor = geo.getAttribute('normal');
        var uv = geo.getAttribute('uv');
        var count = pos.count;
        var posArr = new Float32Array(count * 3);
        var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (var i = 0; i < count; i++) {
          for (var a = 0; a < 3; a++) {
            var v = pos.getComponent(i, a);
            posArr[i * 3 + a] = v;
            if (v < min[a]) min[a] = v;
            if (v > max[a]) max[a] = v;
          }
        }
        var attrs = { POSITION: addAccessor(addView(new Uint8Array(posArr.buffer), 34962), 5126, count, 'VEC3', [min, max]) };
        if (nor) {
          var norArr = new Float32Array(count * 3);
          for (var ni = 0; ni < count * 3; ni++) norArr[ni] = nor.array[ni];
          attrs.NORMAL = addAccessor(addView(new Uint8Array(norArr.buffer), 34962), 5126, count, 'VEC3');
        }
        if (uv) {
          var uvArr = new Float32Array(count * 2);
          for (var ui = 0; ui < count; ui++) { uvArr[ui * 2] = uv.getX(ui); uvArr[ui * 2 + 1] = 1 - uv.getY(ui); }
          attrs.TEXCOORD_0 = addAccessor(addView(new Uint8Array(uvArr.buffer), 34962), 5126, count, 'VEC2');
        }
        var idx;
        if (geo.index) idx = new Uint32Array(geo.index.array);
        else { idx = new Uint32Array(count); for (var ii = 0; ii < count; ii++) idx[ii] = ii; }
        var idxAcc = addAccessor(addView(new Uint8Array(idx.buffer), 34963), 5125, idx.length, 'SCALAR');
        var prim = { attributes: attrs, indices: idxAcc, mode: 4 };
        if (mm.mat && matIndex[mm.mat.uuid] != null) prim.material = matIndex[mm.mat.uuid];
        gltfMeshes.push({ name: mm.name, primitives: [prim] });
        nodes.push({ name: mm.name, mesh: gltfMeshes.length - 1 });
      });
      var gltfImages = images.map(function (bytes, i) {
        if (!bytes) return { name: 'texture_' + i, mimeType: 'image/png', bufferView: addView(new Uint8Array(0)) };
        return { name: 'texture_' + i, mimeType: 'image/png', bufferView: addView(bytes) };
      });
      var rootNode = nodes.length;
      nodes.push({ name: title || 'model', children: nodes.map(function (_, i) { return i; }) });
      var gltf = {
        asset: { version: '2.0', generator: 'Lokizenith 3D Model Generator' },
        scene: 0, scenes: [{ name: title || 'model', nodes: [rootNode] }],
        nodes: nodes, meshes: gltfMeshes, materials: materials,
        accessors: accessors, bufferViews: bufferViews,
        buffers: [{ byteLength: binLen }]
      };
      if (textures.length) {
        gltf.textures = textures; gltf.images = gltfImages;
        gltf.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
      }
      var jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
      var jsonPad = (4 - (jsonBytes.length % 4)) % 4;
      var binPad = (4 - (binLen % 4)) % 4;
      var total = 12 + 8 + jsonBytes.length + jsonPad + 8 + binLen + binPad;
      var out = new Uint8Array(total);
      var dv = new DataView(out.buffer);
      dv.setUint32(0, 0x46546C67, true); // glTF
      dv.setUint32(4, 2, true);
      dv.setUint32(8, total, true);
      dv.setUint32(12, jsonBytes.length + jsonPad, true);
      dv.setUint32(16, 0x4E4F534A, true); // JSON
      out.set(jsonBytes, 20);
      for (var jp = 0; jp < jsonPad; jp++) out[20 + jsonBytes.length + jp] = 0x20;
      var binOff = 20 + jsonBytes.length + jsonPad;
      dv.setUint32(binOff, binLen + binPad, true);
      dv.setUint32(binOff + 4, 0x004E4942, true); // BIN\0
      var cursor = binOff + 8;
      binParts.forEach(function (part) { out.set(part, cursor); cursor += part.byteLength; });
      return new Blob([out], { type: 'model/gltf-binary' });
    });
  }
  function exportOBJ(THREE, root, title, slug) {
    var meshes = collectMeshes(THREE, root);
    var lines = ['# ' + (title || '3D model') + ' - Lokizenith 3D Model Generator', 'mtllib ' + slug + '.mtl'];
    var mtlLines = ['# Materials for ' + slug + '.obj'];
    var seenMat = {}, vOff = 1, vtOff = 1, vnOff = 1;
    meshes.forEach(function (mm) {
      var mat = mm.mat;
      var matName = (mat && mat.name ? mat.name : 'material').replace(/[^A-Za-z0-9_-]/g, '_');
      if (mat && !seenMat[matName]) {
        seenMat[matName] = true;
        var c = mat.userData && mat.userData.baseColor ? new THREE.Color(mat.userData.baseColor)
          : (mat.color || new THREE.Color('#cccccc'));
        mtlLines.push('newmtl ' + matName);
        mtlLines.push('Kd ' + c.r.toFixed(4) + ' ' + c.g.toFixed(4) + ' ' + c.b.toFixed(4));
        mtlLines.push('Ka ' + (c.r * 0.25).toFixed(4) + ' ' + (c.g * 0.25).toFixed(4) + ' ' + (c.b * 0.25).toFixed(4));
        mtlLines.push('Ks 0.25 0.25 0.25');
        mtlLines.push('Ns ' + Math.round((1 - (mat.roughness != null ? mat.roughness : 0.85)) * 220 + 8));
        mtlLines.push('d ' + (mat.opacity != null ? mat.opacity : 1));
        mtlLines.push('');
      }
      var geo = mm.geo;
      var pos = geo.getAttribute('position'), nor = geo.getAttribute('normal'), uv = geo.getAttribute('uv');
      lines.push('o ' + String(mm.name).replace(/\s+/g, '_'));
      lines.push('usemtl ' + matName);
      for (var i = 0; i < pos.count; i++) {
        lines.push('v ' + pos.getX(i).toFixed(5) + ' ' + pos.getY(i).toFixed(5) + ' ' + pos.getZ(i).toFixed(5));
      }
      if (uv) for (var ui = 0; ui < uv.count; ui++) lines.push('vt ' + uv.getX(ui).toFixed(5) + ' ' + uv.getY(ui).toFixed(5));
      if (nor) for (var ni = 0; ni < nor.count; ni++) {
        lines.push('vn ' + nor.getX(ni).toFixed(5) + ' ' + nor.getY(ni).toFixed(5) + ' ' + nor.getZ(ni).toFixed(5));
      }
      var idx = geo.index ? geo.index.array : null;
      var triCount = idx ? idx.length / 3 : pos.count / 3;
      for (var t = 0; t < triCount; t++) {
        var face = [];
        for (var k = 0; k < 3; k++) {
          var vi = idx ? idx[t * 3 + k] : t * 3 + k;
          face.push((vOff + vi) + '/' + (uv ? vtOff + vi : '') + '/' + (nor ? vnOff + vi : ''));
        }
        lines.push('f ' + face.join(' '));
      }
      vOff += pos.count;
      if (uv) vtOff += uv.count;
      if (nor) vnOff += nor.count;
    });
    return { obj: lines.join('\n') + '\n', mtl: mtlLines.join('\n') + '\n' };
  }

  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function downloadDataUrl(dataUrl, name) {
    var a = document.createElement('a');
    a.href = dataUrl; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------------- page + viewer ---------------- */
  var EXAMPLES = [
    'Red brick house with garden and fence',
    'Blue sports car',
    'Friendly robot with glowing eyes',
    'Old oak tree with a swing',
    'Velvet armchair',
    'Spaceship on a landing pad',
    'Golden retriever dog',
    'Tall office building at night'
  ];
  var BGS = [
    { name: 'Dark studio', scene: 0x0a0a0a, css: 'radial-gradient(120% 90% at 50% 30%,#1b1b1b 0%,#0a0a0a 55%,#050505 100%)' },
    { name: 'Gray studio', scene: 0x2a2a2c, css: 'radial-gradient(120% 90% at 50% 30%,#3d3d40 0%,#262628 60%,#171718 100%)' },
    { name: 'Light studio', scene: 0xd9d9d6, css: 'radial-gradient(120% 90% at 50% 30%,#f4f4f1 0%,#dcdcd8 60%,#c4c4c0 100%)' },
    { name: 'Night', scene: 0x0b1020, css: 'radial-gradient(120% 90% at 50% 25%,#1a2440 0%,#0b1020 60%,#05070f 100%)' }
  ];
  var P = {
    el: null, THREE: null, renderer: null, scene: null, camera: null, controls: null,
    model: null, modelGroup: null, groundShadow: null, grid: null,
    title: '', prompt: '', kind: '', source: '', serverFiles: null, serverGlb: null,
    busy: false, serverAbort: null, genId: 0, raf: 0, ro: null,
    wire: false, textured: true, spin: true, bgIdx: 0, showGrid: false,
    history: [], stats: null, openedOnce: false, fallbackOrbit: null
  };
  function loadHistory() {
    try {
      var raw = localStorage.getItem('lz.model3d.history');
      P.history = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(P.history)) P.history = [];
    } catch (e) { P.history = []; }
  }
  function saveHistory() {
    try { localStorage.setItem('lz.model3d.history', JSON.stringify(P.history.slice(0, 12))); } catch (e) { /* quota */ }
  }
  function pageHtml() {
    return ''
    + '<header class="lzm3-head">'
    +   '<button type="button" class="lzm3-back" data-act="close" aria-label="Back to chat">' + IC.back + '</button>'
    +   '<div class="lzm3-tt"><h1>3D Model Generator</h1><p>Describe it, watch it build, orbit it, export GLB / OBJ / DAE / PNG</p></div>'
    +   '<span class="lzm3-src" data-el="src">Ready</span>'
    + '</header>'
    + '<div class="lzm3-body">'
    +   '<section class="lzm3-stage" data-el="stage">'
    +     '<canvas class="lzm3-canvas" data-el="canvas"></canvas>'
    +     '<div class="lzm3-stats" data-el="stats"></div>'
    +     '<div class="lzm3-hint">Drag to orbit &middot; Scroll to zoom &middot; Right-drag to pan</div>'
    +     '<div class="lzm3-empty" data-el="empty"><div>' + IC.cube + '<b>Your model appears here</b>'
    +       '<small>Write a prompt on the right and press Generate. Building starts immediately.</small></div></div>'
    +     '<div class="lzm3-tools" role="toolbar" aria-label="Viewer tools">'
    +       '<button type="button" class="lzm3-tool" data-tool="wire" title="Wireframe">' + IC.wire + 'Wireframe</button>'
    +       '<button type="button" class="lzm3-tool on" data-tool="tex" title="Textures on/off">' + IC.tex + 'Textures</button>'
    +       '<button type="button" class="lzm3-tool on" data-tool="spin" title="Auto-rotate">' + IC.rot + 'Rotate</button>'
    +       '<button type="button" class="lzm3-tool" data-tool="bg" title="Background">' + IC.bg + '<span data-el="bgName">Dark studio</span></button>'
    +       '<button type="button" class="lzm3-tool" data-tool="grid" title="Grid">' + IC.grid + 'Grid</button>'
    +       '<button type="button" class="lzm3-tool" data-tool="reset" title="Reset view">' + IC.reset + 'Reset view</button>'
    +     '</div>'
    +   '</section>'
    +   '<aside class="lzm3-side">'
    +     '<div class="lzm3-sec">'
    +       '<label class="lzm3-lbl" for="lzm3Prompt">' + IC.spark + 'Describe your model</label>'
    +       '<textarea class="lzm3-in" id="lzm3Prompt" data-el="prompt" rows="3" dir="auto" '
    +         'placeholder="A red brick house with a garden, fence and chimney smoke"></textarea>'
    +       '<label class="lzm3-field"><span>Reference image (optional)</span><input type="file" data-el="reference" accept="image/png,image/jpeg,image/webp"></label>'
    +       '<div class="lzm3-ex" data-el="examples">'
    +         EXAMPLES.map(function (e) { return '<button type="button" data-ex="' + esc(e) + '">' + esc(e) + '</button>'; }).join('')
    +       '</div>'
    +     '</div>'
    +     '<div class="lzm3-sec"><div class="lzm3-row">'
    +       '<label class="lzm3-field"><span>Detail</span><select class="lzm3-select" data-el="detail">'
    +         '<option value="standard">Standard</option><option value="high" selected>Detailed</option><option value="fast">Fast</option>'
    +       '</select></label>'
    +       '<label class="lzm3-field"><span>Finish</span><select class="lzm3-select" data-el="finish">'
    +         '<option value="auto" selected>Auto (from prompt)</option><option value="matte">Matte</option>'
    +         '<option value="glossy">Glossy</option><option value="metal">Metallic</option>'
    +       '</select></label>'
    +     '</div>'
    +     '<label class="lzm3-toggle"><input type="checkbox" data-el="serverAi" checked><span class="lzm3-sw"></span>'
    +       '<span class="lzm3-tg-t"><b>Server AI enhance</b><small>Instant local draft first; the server AI model replaces it when ready. Falls back to the draft on any failure.</small></span></label>'
    +     '<button type="button" class="lzm3-go" data-act="generate">' + IC.spark + 'Generate model</button>'
    +     '<div class="lzm3-prog" data-el="prog"><div class="lzm3-bar"><i data-el="bar"></i></div>'
    +       '<ol class="lzm3-steps" data-el="steps"></ol>'
    +       '<button type="button" class="lzm3-cancel" data-act="cancel" hidden>Keep draft, stop server AI</button></div>'
    +     '<p class="lzm3-status" data-el="status" role="status"></p>'
    +     '</div>'
    +     '<div class="lzm3-sec">'
    +       '<span class="lzm3-lbl">' + IC.dl + 'Export</span>'
    +       '<div class="lzm3-exp">'
    +         '<button type="button" data-act="glb" disabled>' + IC.cube + 'GLB<small>Blender / web</small></button>'
    +         '<button type="button" data-act="obj" disabled>' + IC.cube + 'OBJ<small>+ MTL materials</small></button>'
    +         '<button type="button" data-act="dae" disabled>' + IC.cube + 'DAE ZIP<small>With textures</small></button>'
    +         '<button type="button" data-act="png" disabled>' + IC.cam + 'PNG<small>Snapshot</small></button>'
    +       '</div>'
    +       '<div class="lzm3-files" data-el="serverFiles"></div>'
    +       '<p class="lzm3-note">GLB embeds the generated textures. OBJ downloads with its MTL material file. DAE ZIP includes the mesh and its PNG textures. Extract the ZIP before importing.</p>'
    +     '</div>'
    +     '<div class="lzm3-sec">'
    +       '<span class="lzm3-lbl">' + IC.hist + 'History</span>'
    +       '<div class="lzm3-hist" data-el="history"></div>'
    +     '</div>'
    +   '</aside>'
    + '</div>';
  }
  function el(name) { return P.el ? P.el.querySelector('[data-el="' + name + '"]') : null; }
  function setStatus(msg, bad) {
    var s = el('status'); if (!s) return;
    s.textContent = msg || '';
    s.classList.toggle('bad', !!bad);
  }
  function setSource(html) { var s = el('src'); if (s) s.innerHTML = html; }
  var STEP_DEFS = ['Interpreting prompt', 'Planning parts', 'Building geometry', 'Generating textures', 'Lighting the scene', 'Finalizing model'];
  function showSteps(extra) {
    var prog = el('prog'), list = el('steps');
    if (!prog || !list) return;
    prog.classList.add('on');
    var defs = STEP_DEFS.concat(extra || []);
    list.innerHTML = defs.map(function (d) {
      return '<li><span class="lzm3-dot">' + IC.check + '</span>' + esc(d) + '</li>';
    }).join('');
    setProgress(0, -1);
  }
  function setProgress(frac, activeIdx) {
    var bar = el('bar');
    if (bar) bar.style.width = Math.round(clamp(frac, 0, 1) * 100) + '%';
    var items = P.el ? P.el.querySelectorAll('.lzm3-steps li') : [];
    items.forEach(function (li, i) {
      li.classList.toggle('done', i < activeIdx || frac >= 1);
      li.classList.toggle('act', i === activeIdx && frac < 1);
    });
  }
  function hideSteps(delay) {
    setTimeout(function () {
      var prog = el('prog');
      if (prog && !P.serverAbort) prog.classList.remove('on');
      var cancel = P.el && P.el.querySelector('[data-act="cancel"]');
      if (cancel) cancel.hidden = true;
    }, delay || 650);
  }
  function ensureThree() {
    if (P.THREE) return Promise.resolve(P.THREE);
    return import('/vendor/three/three.module.js').then(function (THREE) {
      P.THREE = THREE;
      return THREE;
    });
  }
  function initViewer() {
    var THREE = P.THREE;
    var canvas = el('canvas'), stage = el('stage');
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, preserveDrawingBuffer: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    P.renderer = renderer;
    var scene = new THREE.Scene();
    P.scene = scene;
    P.camera = new THREE.PerspectiveCamera(42, 1.4, 0.05, 300);
    P.camera.position.set(8, 5.4, 9.5);
    scene.add(new THREE.HemisphereLight(0xf2f4ff, 0x3a342a, 0.85));
    var key = new THREE.DirectionalLight(0xfff1dd, 2.6);
    key.position.set(7, 11, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -9; key.shadow.camera.right = 9;
    key.shadow.camera.top = 9; key.shadow.camera.bottom = -9;
    key.shadow.camera.far = 40;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    scene.add(key);
    P.keyLight = key;
    var fill = new THREE.DirectionalLight(0xc9ddff, 0.75);
    fill.position.set(-8, 4, -5);
    scene.add(fill);
    var rim = new THREE.DirectionalLight(0xffffff, 0.9);
    rim.position.set(-3, 6, -9);
    scene.add(rim);
    P.modelGroup = new THREE.Group();
    scene.add(P.modelGroup);
    P.grid = new THREE.GridHelper(24, 24, 0x4a4a4a, 0x2c2c2c);
    P.grid.position.y = 0.01;
    P.grid.visible = false;
    if (P.grid.material) { P.grid.material.transparent = true; P.grid.material.opacity = 0.55; }
    scene.add(P.grid);
    applyBg();
    var resize = function () {
      var w = stage.clientWidth || 800, h = stage.clientHeight || 600;
      renderer.setSize(w, h, false);
      P.camera.aspect = w / h;
      P.camera.updateProjectionMatrix();
    };
    resize();
    if ('ResizeObserver' in window) {
      P.ro = new ResizeObserver(resize);
      P.ro.observe(stage);
    }
    return import('/vendor/three/jsm/controls/OrbitControls.js').then(function (mod) {
      var controls = new mod.OrbitControls(P.camera, canvas);
      controls.enableDamping = true;
      controls.dampingFactor = 0.07;
      controls.autoRotate = P.spin;
      controls.autoRotateSpeed = 1.1;
      controls.minDistance = 1.6;
      controls.maxDistance = 60;
      controls.maxPolarAngle = Math.PI * 0.55;
      controls.target.set(0, 1.4, 0);
      P.controls = controls;
    }).catch(function () {
      P.controls = null;
      installFallbackOrbit(canvas);
    }).then(function () {
      var tick = function () {
        if (!P.el) return;
        P.raf = requestAnimationFrame(tick);
        if (P.controls) P.controls.update();
        else if (P.fallbackOrbit) P.fallbackOrbit.update();
        renderer.render(scene, P.camera);
      };
      tick();
    });
  }
  function installFallbackOrbit(canvas) {
    var THREE = P.THREE;
    var target = new THREE.Vector3(0, 1.4, 0);
    var sph = new THREE.Spherical(13, 1.08, 0.72);
    var drag = null;
    var apply = function () {
      var pos = new THREE.Vector3().setFromSpherical(sph).add(target);
      P.camera.position.copy(pos);
      P.camera.lookAt(target);
    };
    canvas.addEventListener('pointerdown', function (e) { drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      if (drag.pan) {
        var right = new THREE.Vector3().setFromMatrixColumn(P.camera.matrix, 0);
        var up = new THREE.Vector3().setFromMatrixColumn(P.camera.matrix, 1);
        target.addScaledVector(right, -dx * sph.radius * 0.0012).addScaledVector(up, dy * sph.radius * 0.0012);
      } else {
        sph.theta -= dx * 0.006;
        sph.phi = clamp(sph.phi - dy * 0.006, 0.12, Math.PI * 0.55);
      }
      apply();
    });
    canvas.addEventListener('pointerup', function () { drag = null; });
    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      sph.radius = clamp(sph.radius * (e.deltaY > 0 ? 1.1 : 0.9), 1.6, 60);
      apply();
    }, { passive: false });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    P.fallbackOrbit = {
      target: target,
      update: function () { if (P.spin && !drag) { sph.theta += 0.0035; apply(); } },
      frame: function (center, dist) {
        target.copy(center);
        sph.radius = dist; sph.phi = 1.08; sph.theta = 0.72;
        apply();
      }
    };
    apply();
  }
  function applyBg() {
    var bg = BGS[P.bgIdx];
    var stage = el('stage');
    if (stage) stage.style.background = bg.css;
    var name = el('bgName');
    if (name) name.textContent = bg.name;
    if (P.scene && P.THREE) P.scene.background = null; // stage CSS shows through (alpha renderer)
  }
  function frameModel() {
    if (!P.model || !P.THREE) return;
    var THREE = P.THREE;
    var box = new THREE.Box3();
    var tmpBox = new THREE.Box3();
    var any = false;
    P.model.traverse(function (o) {
      if (o.isMesh && o.name !== 'ground') { tmpBox.setFromObject(o); box.union(tmpBox); any = true; }
    });
    if (!any) box.setFromObject(P.model);
    var size = box.getSize(new THREE.Vector3());
    var center = box.getCenter(new THREE.Vector3());
    var maxDim = Math.max(size.x, size.y, size.z, 0.5);
    var dist = maxDim * 1.72;
    var target = new THREE.Vector3(center.x, center.y * 0.92, center.z);
    if (P.controls) {
      P.controls.target.copy(target);
      P.camera.position.set(center.x + dist * 0.72, center.y + dist * 0.46, center.z + dist * 0.86);
      P.controls.update();
    } else if (P.fallbackOrbit) {
      P.fallbackOrbit.frame(target, dist * 1.18);
    }
    if (P.keyLight) {
      P.keyLight.position.set(center.x + maxDim * 0.9, maxDim * 1.5, center.z + maxDim * 0.65);
      var sc = P.keyLight.shadow.camera;
      sc.left = -maxDim; sc.right = maxDim; sc.top = maxDim; sc.bottom = -maxDim;
      sc.updateProjectionMatrix();
    }
    P.frameInfo = { size: size, center: center, maxDim: maxDim };
  }
  function computeStats() {
    if (!P.model) { P.stats = null; return null; }
    var tris = 0, verts = 0, parts = 0;
    P.model.traverse(function (o) {
      if (!o.isMesh || !o.geometry) return;
      parts++;
      var pos = o.geometry.getAttribute('position');
      if (pos) verts += pos.count;
      tris += (o.geometry.index ? o.geometry.index.count : (pos ? pos.count : 0)) / 3;
    });
    var size = P.frameInfo ? P.frameInfo.size : null;
    P.stats = {
      triangles: Math.round(tris), vertices: verts, parts: parts,
      dims: size ? [size.x, size.y, size.z].map(function (v) { return +v.toFixed(2); }) : null
    };
    var box = el('stats');
    if (box) {
      box.innerHTML =
        '<span class="lzm3-chip"><b>' + esc(P.title || 'Model') + '</b></span>'
        + '<span class="lzm3-chip">' + P.stats.parts + ' parts</span>'
        + '<span class="lzm3-chip">' + P.stats.triangles.toLocaleString() + ' triangles</span>'
        + (P.stats.dims ? '<span class="lzm3-chip">' + P.stats.dims.join(' x ') + ' m</span>' : '');
    }
    return P.stats;
  }
  function applyViewToggles() {
    if (!P.model) return;
    var seen = {};
    P.model.traverse(function (o) {
      if (!o.isMesh) return;
      var mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(function (m) {
        if (!m || seen[m.uuid]) return;
        seen[m.uuid] = true;
        if ('wireframe' in m) m.wireframe = P.wire;
        if (P.textured) {
          if (m.userData._savedMap) {
            m.map = m.userData._savedMap; m.bumpMap = m.userData._savedBumpMap || null;
            if (m.userData._savedMapColor && m.color) m.color.copy(m.userData._savedMapColor);
          }
        } else if (m.map) {
          m.userData._savedMap = m.map;
          m.userData._savedBumpMap = m.bumpMap;
          if (m.color) m.userData._savedMapColor = m.color.clone();
          m.map = null; m.bumpMap = null;
          if (m.userData.baseColor && m.color) m.color.set(m.userData.baseColor);
        }
        m.needsUpdate = true;
      });
    });
    if (P.controls) P.controls.autoRotate = P.spin;
    if (P.grid) P.grid.visible = P.showGrid;
  }
  function setModel(group, meta) {
    if (P.model && P.modelGroup) {
      P.modelGroup.remove(P.model);
      P.model.traverse(function (o) { if (o.geometry) o.geometry.dispose(); });
    }
    P.model = group;
    P.title = meta.title || P.title;
    P.kind = meta.kind || P.kind;
    P.source = meta.source || '';
    if (group) P.modelGroup.add(group);
    var empty = el('empty');
    if (empty) empty.style.display = group ? 'none' : 'grid';
    frameModel();
    computeStats();
    applyViewToggles();
    ['glb', 'obj', 'dae', 'png'].forEach(function (act) {
      var btn = P.el && P.el.querySelector('[data-act="' + act + '"]');
      if (btn) btn.disabled = !group;
    });
  }
  function snapshotThumb() {
    try {
      if (!P.renderer || !P.scene || !P.camera) return '';
      P.renderer.render(P.scene, P.camera);
      var src = P.renderer.domElement;
      var c = document.createElement('canvas');
      c.width = 168; c.height = 126;
      var x = c.getContext('2d');
      x.fillStyle = '#101010'; x.fillRect(0, 0, c.width, c.height);
      var scale = Math.max(c.width / src.width, c.height / src.height);
      var w = src.width * scale, h = src.height * scale;
      x.drawImage(src, (c.width - w) / 2, (c.height - h) / 2, w, h);
      return c.toDataURL('image/jpeg', 0.72);
    } catch (e) { return ''; }
  }
  function renderHistory() {
    var box = el('history');
    if (!box) return;
    if (!P.history.length) {
      box.innerHTML = '<span class="lzm3-hist-empty">No generations yet. Your models will be listed here.</span>';
      return;
    }
    box.innerHTML = P.history.map(function (h, i) {
      var when = h.ts ? new Date(h.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      return '<button type="button" class="lzm3-h' + (h.prompt === P.prompt && h.title === P.title ? ' on' : '') + '" data-hist="' + i + '">'
        + (h.thumb ? '<img alt="" src="' + h.thumb + '">' : '<img alt="">')
        + '<span class="lzm3-h-t"><b dir="auto">' + esc(h.title || h.prompt) + '</b>'
        + '<small>' + esc([h.kind, h.source, when].filter(Boolean).join(' · ')) + '</small></span></button>';
    }).join('');
    box.querySelectorAll('[data-hist]').forEach(function (btn) {
      btn.onclick = function () {
        var h = P.history[+btn.dataset.hist];
        if (!h) return;
        var input = el('prompt');
        if (input) input.value = h.prompt;
        generate(h.prompt, { localOnly: true, fromHistory: true });
      };
    });
  }
  function pushHistory(entry) {
    P.history = P.history.filter(function (h) { return h.prompt !== entry.prompt; });
    P.history.unshift(entry);
    P.history = P.history.slice(0, 12);
    saveHistory();
    renderHistory();
  }
  function buildProcedural(prompt, detail, finish) {
    var THREE = P.THREE;
    var spec = interpret(prompt);
    if (finish === 'metal') spec.metal = true;
    spec.detailed = detail === 'high';
    var b = new Builder(THREE, spec);
    (BUILDERS[spec.kind] || buildGeneric)(b);
    if (detail === 'fast') {
      // drop small decorative parts for a lighter mesh
      var drop = [];
      b.group.traverse(function (o) {
        if (o.isMesh && /flower|smoke|bubble|coin|tuft|button|dot|glint/.test(o.name || '')) drop.push(o);
      });
      drop.forEach(function (o) { o.parent && o.parent.remove(o); });
    }
    if (finish === 'matte' || finish === 'glossy') {
      Object.keys(b.mats).forEach(function (k) {
        var m = b.mats[k];
        if (m.userData.kind === 'glow' || m.userData.kind === 'glass') return;
        m.roughness = finish === 'matte' ? Math.min(1, m.roughness + 0.28) : Math.max(0.08, m.roughness - 0.3);
      });
    }
    if (spec.small) b.group.scale.setScalar(0.72);
    if (spec.big) b.group.scale.setScalar(1.22);
    return { group: b.group, spec: spec };
  }
  function revealParts(group, genId, onFrac) {
    var meshes = [];
    group.traverse(function (o) { if (o.isMesh) meshes.push(o); });
    meshes.forEach(function (m) { m.visible = false; });
    var i = 0;
    var started = Date.now();
    return new Promise(function (resolve) {
      var step = function () {
        if (genId !== P.genId) { meshes.forEach(function (m) { m.visible = true; }); return resolve(false); }
        var fracT = Math.min(1, (Date.now() - started) / 850);
        var end = Math.max(i + 1, Math.ceil(meshes.length * fracT));
        for (; i < end; i++) meshes[i].visible = true;
        if (onFrac) onFrac(meshes.length ? i / meshes.length : 1);
        if (i < meshes.length) requestAnimationFrame(step);
        else resolve(true);
      };
      requestAnimationFrame(step);
    });
  }
  function craftBlueprint(THREE, blueprint) {
    if (!blueprint || blueprint.units !== 'm' || blueprint.up !== 'Z' || !Array.isArray(blueprint.parts)) return null;
    var b = new Builder(THREE, { seed: 0 });
    var convert = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
    var back = convert.clone().invert();
    var materialFor = function (name, color) {
      if (/glass|glazing|pane/i.test(name)) return 'glass';
      if (/quoin|ashlar|stone|plinth|sill|pedestal|paver|column|marble/i.test(name)) return 'stone';
      if (/shutter|wood|timber|log|plank|desk|door|beam|chair/i.test(name)) return 'wood';
      if (/brick|masonry|wall\b|facade|course|chimney/i.test(name)) return 'brick';
      if (/roof|shingle|terracotta/i.test(name)) return 'shingle';
      if (/hinge|iron|brass|steel|metal|rim|handle|stud|latch/i.test(name)) return 'metal';
      if (/grass|lawn/i.test(name)) return 'grass';
      if (/leaf|shrub|foliage/i.test(name)) return 'leaf';
      if (/carpet|fabric|curtain|cushion/i.test(name)) return 'fabric';
      return 'plain';
    };
    blueprint.parts.slice(0,150).forEach(function(p) {
      if (!p || p.size?.length !== 3 || p.position?.length !== 3 || p.rotation?.length !== 3 ||
        ![...p.size,...p.position,...p.rotation].every(Number.isFinite)) return;
      var dims = p.size.map(function(v) { return Math.max(0.005, Math.abs(v)); });
      var x=dims[0], y=dims[1], z=dims[2], name=String(p.name||'Part'), g;
      var color=/^#[a-f0-9]{6}$/i.test(p.color)?p.color:'#a59e91';
      var kind=materialFor(name,color);
      switch(p.shape) {
        case 'box': g=new THREE.BoxGeometry(x,z,y); break;
        case 'sphere': g=new THREE.SphereGeometry(.5,24,14);g.scale(x,z,y);break;
        case 'cylinder': g=new THREE.CylinderGeometry(.5,.5,1,24);g.scale(x,z,y);break;
        case 'cone': g=new THREE.ConeGeometry(.5,1,24);g.scale(x,z,y);break;
        case 'torus': g=new THREE.TorusGeometry(.375,.125,12,32);g.scale(x,y,z*4);g.rotateX(-Math.PI/2);break;
        case 'wedge':
          var f=[[0,1,2],[3,5,4],[0,4,1],[0,3,4],[1,5,2],[1,4,5],[0,5,3],[0,2,5]];
          var v=[[-x/2,-z/2,y/2],[-x/2,z/2,y/2],[-x/2,-z/2,-y/2],[x/2,-z/2,y/2],[x/2,z/2,y/2],[x/2,-z/2,-y/2]];
          g=new THREE.BufferGeometry();
          g.setAttribute('position',new THREE.Float32BufferAttribute(f.flatMap(function(face){return face.flatMap(function(i){return v[i];});}),3));
          g.setAttribute('uv',new THREE.Float32BufferAttribute(f.flatMap(function(){return [0,0,1,0,1,1];}),2));
          g.computeVertexNormals();break;
        case 'hiproof':
          g=hipRoofGeo(THREE,Math.max(x,y),Math.min(x,y),z);g.translate(0,-z/2,0);
          if (y>x) g.rotateY(Math.PI/2);
          break;
        default: return;
      }
      var maxX=Math.max(x,y), ry=Math.max(1,Math.min(16,z/1.5)), rx=Math.max(1,Math.min(16,maxX/1.5));
      if (!/wall|floor|roof|plinth/i.test(name)) { rx=1; ry=1; }
      var m=b.mat(kind,color,[rx,ry]);
      if (p.shape === 'hiproof') m.side=THREE.DoubleSide;
      var part=b.add(g,m,p.position[0],p.position[2],-p.position[1],0,0,0,name);
      var rot = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...p.rotation.map(function(deg){return deg*Math.PI/180;}),'ZYX'));
      part.quaternion.setFromRotationMatrix(convert.clone().multiply(rot).multiply(back));
    });
    return b.group.children.length?b.group:null;
  }
  function serverEnhance(prompt, genId, title, reference) {
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    P.serverAbort = ctrl;
    var cancelBtn = P.el && P.el.querySelector('[data-act="cancel"]');
    if (cancelBtn) cancelBtn.hidden = false;
    var headers = { 'Content-Type': 'application/json' };
    try {
      var tok = localStorage.getItem('lz.authToken');
      if (tok) headers['x-lz-token'] = tok;
    } catch (e) { /* ignore */ }
    var isDetailed = el('detail') && el('detail').value === 'high';
    var timeout = setTimeout(function () { if (ctrl) ctrl.abort(); }, isDetailed ? 230000 : 150000);
    var t0 = Date.now();
    var tick = setInterval(function () {
      if (genId !== P.genId) { clearInterval(tick); return; }
      var secs = Math.round((Date.now() - t0) / 1000);
      setStatus('Draft ready. Server AI is sculpting the enhanced model... ' + secs + 's');
    }, 1000);
    return fetch('/api/model3d/generate', {
      method: 'POST', headers: headers,
      body: JSON.stringify({ prompt: prompt, quality: isDetailed ? 'detailed' : 'standard', image: reference || undefined }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j || !j.ok) {
          throw new Error((j && (j.message || j.error)) || ('Server answered ' + r.status));
        }
        return j;
      });
    }).then(function (j) {
      var files = Array.isArray(j.files) ? j.files : [];
      var glb = files.filter(function (f) { return /\.glb$/i.test(f.name || '') || /gltf-binary/.test(f.mime || ''); })[0];
      if (j.kind === 'craft' && j.blueprint) {
        var authored = craftBlueprint(P.THREE, j.blueprint);
        if (authored) return { scene: authored, authored: true };
      }
      if (!glb || !glb.dataUrl) throw new Error('Server returned no GLB file');
      return import('/vendor/three/jsm/loaders/GLTFLoader.js').then(function (mod) {
        var loader = new mod.GLTFLoader();
        return new Promise(function (resolve, reject) {
          loader.load(glb.dataUrl, resolve, undefined, reject);
        });
      }).then(function (gltf) {
        if (genId !== P.genId) return null;
        var root = gltf.scene || (gltf.scenes && gltf.scenes[0]);
        if (!root) throw new Error('Empty GLB from server');
        // normalize: center on origin, sit on ground, cap size
        var THREE = P.THREE;
        var box = new THREE.Box3().setFromObject(root);
        var size = box.getSize(new THREE.Vector3());
        var maxDim = Math.max(size.x, size.y, size.z, 0.001);
        var target = P.frameInfo ? P.frameInfo.maxDim : 7;
        var scale = gltf.authored ? 1 : target / maxDim;
        var wrap = new THREE.Group();
        root.scale.setScalar(scale);
        wrap.add(root);
        wrap.updateMatrixWorld(true);
        var box2 = new THREE.Box3().setFromObject(wrap);
        var c2 = box2.getCenter(new THREE.Vector3());
        root.position.x -= c2.x;
        root.position.z -= c2.z;
        root.position.y -= box2.min.y;
        root.traverse(function (o) {
          if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
        });
        P.serverFiles = gltf.authored ? files.filter(function(f){ return f !== glb; }) : files;
        P.serverGlb = gltf.authored ? null : glb;
        setModel(wrap, { title: j.title || title, kind: P.kind, source: 'server' });
        renderServerFiles();
        setSource('Source: <b>Server AI</b>' + (j.model ? ' · ' + esc(j.model) : ''));
        setStatus('Server AI model ready in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's. Export it below.');
        var entry = P.history[0];
        if (entry && entry.prompt === prompt) {
          entry.source = 'server';
          entry.title = P.title;
          entry.thumb = snapshotThumb() || entry.thumb;
          saveHistory(); renderHistory();
        }
        return j;
      });
    }).catch(function (err) {
      if (genId !== P.genId) return null;
      var aborted = err && (err.name === 'AbortError');
      setSource('Source: <b>Local draft</b>');
      setStatus(aborted
        ? 'Server AI stopped. Keeping the local draft model.'
        : 'Server AI unavailable (' + String(err && err.message || err).slice(0, 90) + '). Keeping the local draft model.');
      return null;
    }).then(function (result) {
      clearTimeout(timeout);
      clearInterval(tick);
      if (P.serverAbort === ctrl) P.serverAbort = null;
      hideSteps(400);
      return result;
    });
  }
  function renderServerFiles() {
    var box = el('serverFiles');
    if (!box) return;
    var files = P.serverFiles || [];
    box.classList.toggle('on', !!files.length);
    box.innerHTML = files.length
      ? '<span class="lzm3-lbl">Server files</span>' + files.map(function (f, i) {
          var ext = (String(f.name || '').split('.').pop() || 'file').toUpperCase().slice(0, 5);
          return '<button type="button" class="lzm3-file" data-sfile="' + i + '"><span class="lzm3-fext">' + esc(ext)
            + '</span><span dir="auto">' + esc(f.name || 'file') + '</span>' + IC.dl + '</button>';
        }).join('')
      : '';
    box.querySelectorAll('[data-sfile]').forEach(function (btn) {
      btn.onclick = function () {
        var f = files[+btn.dataset.sfile];
        if (f && f.dataUrl) downloadDataUrl(f.dataUrl, f.name || 'model-file');
      };
    });
  }
  function generate(prompt, opts) {
    opts = opts || {};
    prompt = String(prompt || '').trim();
    var reference = el('reference')?.files?.[0];
    if (reference && (!/^(image\/png|image\/jpeg|image\/webp)$/.test(reference.type) || reference.size>4*1024*1024)) {
      setStatus('Choose a PNG, JPEG or WebP reference under 4 MiB.',true);
      return Promise.resolve(null);
    }
    if (!prompt && reference) prompt='Build the main subject in the reference image.';
    if (!prompt) {
      setStatus('Write a prompt first, for example: a red brick house with a garden.', true);
      var input = el('prompt');
      if (input) input.focus();
      return Promise.resolve(null);
    }
    if (P.serverAbort) { try { P.serverAbort.abort(); } catch (e) { /* ignore */ } P.serverAbort = null; }
    var genId = ++P.genId;
    P.busy = true;
    P.prompt = prompt;
    P.serverFiles = null; P.serverGlb = null;
    renderServerFiles();
    var goBtn = P.el && P.el.querySelector('[data-act="generate"]');
    if (goBtn) goBtn.disabled = true;
    var useServer = !opts.localOnly && el('serverAi') && el('serverAi').checked;
    showSteps(useServer ? ['Server AI enhance (draft shown meanwhile)'] : []);
    setStatus('Working on it...');
    setSource('Building...');
    var t0 = Date.now();
    return ensureThree().then(function () {
      if (!P.renderer) return initViewer();
    }).then(function () {
      setProgress(0.08, 0);
      return sleep(140);
    }).then(function () {
      setProgress(0.2, 1);
      var detail = el('detail') ? el('detail').value : 'standard';
      var finish = el('finish') ? el('finish').value : 'auto';
      var built = buildProcedural(prompt, detail, finish);
      var title = titleFor(prompt, built.spec);
      setProgress(0.34, 2);
      setModel(built.group, { title: title, kind: built.spec.kind, source: 'local' });
      return revealParts(built.group, genId, function (frac) {
        setProgress(0.34 + frac * 0.4, frac < 0.55 ? 2 : 3);
      }).then(function () { return { built: built, title: title }; });
    }).then(function (res) {
      if (genId !== P.genId) return null;
      setProgress(0.84, 4);
      return sleep(160).then(function () { return res; });
    }).then(function (res) {
      if (!res || genId !== P.genId) return null;
      setProgress(useServer ? 0.9 : 1, useServer ? 6 : 5);
      var secs = ((Date.now() - t0) / 1000).toFixed(1);
      setSource(useServer ? 'Source: <b>Local draft</b> · server AI working' : 'Source: <b>Local procedural</b>');
      setStatus(useServer
        ? 'Draft ready in ' + secs + 's. Server AI is sculpting the enhanced model...'
        : 'Done in ' + secs + 's. Drag to orbit, or export below.');
      pushHistory({
        prompt: prompt, title: res.title, kind: res.built.spec.kind,
        source: useServer ? 'draft' : 'local', ts: Date.now(), thumb: snapshotThumb()
      });
      P.busy = false;
      if (goBtn) goBtn.disabled = false;
      if (useServer && !reference) return serverEnhance(prompt, genId, res.title);
      if (useServer && reference) {
        return new Promise(function(resolve,reject) {
          var reader=new FileReader();
          reader.onload=function(){resolve(reader.result);};
          reader.onerror=function(){reject(new Error('Could not read the reference image.'));};
          reader.readAsDataURL(reference);
        }).then(function(data){ return genId === P.genId ? serverEnhance(prompt,genId,res.title,data) : null; });
      }
      hideSteps(700);
      return res;
    }).catch(function (err) {
      P.busy = false;
      if (goBtn) goBtn.disabled = false;
      hideSteps(200);
      setStatus('Could not build the model: ' + String(err && err.message || err).slice(0, 120), true);
      return null;
    });
  }
  function doExport(act) {
    if (!P.model || !P.THREE) return;
    var slug = slugify(P.title || P.prompt);
    if (act === 'png') {
      P.renderer.render(P.scene, P.camera);
      downloadDataUrl(P.renderer.domElement.toDataURL('image/png'), slug + '.png');
      setStatus('PNG snapshot downloaded.');
      return;
    }
    if (act === 'glb') {
      if (P.serverGlb && P.serverGlb.dataUrl && P.source === 'server') {
        downloadDataUrl(P.serverGlb.dataUrl, P.serverGlb.name || (slug + '.glb'));
        setStatus('GLB downloaded (server file).');
        return;
      }
      setStatus('Packing GLB with embedded textures...');
      exportGLB(P.THREE, P.model, P.title).then(function (blob) {
        downloadBlob(blob, slug + '.glb');
        setStatus('GLB downloaded (' + Math.max(1, Math.round(blob.size / 1024)) + ' KB, textures embedded).');
      }).catch(function (err) {
        setStatus('GLB export failed: ' + String(err && err.message || err).slice(0, 100), true);
      });
      return;
    }
    if (act === 'obj') {
      var out = exportOBJ(P.THREE, P.model, P.title, slug);
      downloadBlob(new Blob([out.obj], { type: 'text/plain' }), slug + '.obj');
      setTimeout(function () {
        downloadBlob(new Blob([out.mtl], { type: 'text/plain' }), slug + '.mtl');
      }, 350);
      setStatus('OBJ + MTL downloaded.');
    }
    if (act === 'dae') {
      var model=P.model, title=P.title, THREE=P.THREE;
      var button=P.el && P.el.querySelector('[data-act="dae"]');
      if (button) button.disabled=true;
      setStatus('Packing the DAE and textures...');
      import('/model3d-collada.mjs?v=2').then(function(mod){
        return mod.packCollada(THREE,model,title);
      }).then(function(out){
        downloadBlob(out.blob,out.name);
        setStatus('DAE ZIP downloaded · '+out.textureCount+' texture image(s)'+
          (out.sizeWarnings?' · '+out.sizeWarnings+' thin part(s); see IMPORT.txt.':'. Extract before importing.'));
      }).catch(function(err){
        setStatus('DAE export failed: '+String(err && err.message || err).slice(0,160),true);
      }).finally(function(){ if(button)button.disabled=!P.model; });
    }
  }
  function bindEvents() {
    var root = P.el;
    root.querySelector('[data-act="close"]').onclick = function () { close(); };
    root.querySelector('[data-act="generate"]').onclick = function () {
      generate(el('prompt').value);
    };
    root.querySelector('[data-act="cancel"]').onclick = function () {
      if (P.serverAbort) { try { P.serverAbort.abort(); } catch (e) { /* ignore */ } }
    };
    ['glb', 'obj', 'dae', 'png'].forEach(function (act) {
      root.querySelector('[data-act="' + act + '"]').onclick = function () { doExport(act); };
    });
    el('examples').querySelectorAll('[data-ex]').forEach(function (btn) {
      btn.onclick = function () {
        el('prompt').value = btn.dataset.ex;
        generate(btn.dataset.ex);
      };
    });
    el('prompt').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        generate(el('prompt').value);
      }
    });
    root.querySelectorAll('[data-tool]').forEach(function (btn) {
      btn.onclick = function () {
        var tool = btn.dataset.tool;
        if (tool === 'wire') { P.wire = !P.wire; btn.classList.toggle('on', P.wire); }
        else if (tool === 'tex') { P.textured = !P.textured; btn.classList.toggle('on', P.textured); }
        else if (tool === 'spin') { P.spin = !P.spin; btn.classList.toggle('on', P.spin); }
        else if (tool === 'grid') { P.showGrid = !P.showGrid; btn.classList.toggle('on', P.showGrid); }
        else if (tool === 'bg') { P.bgIdx = (P.bgIdx + 1) % BGS.length; applyBg(); return; }
        else if (tool === 'reset') { frameModel(); return; }
        applyViewToggles();
      };
    });
  }
  function open(opts) {
    opts = opts || {};
    if (P.el) {
      if (opts.prompt) { el('prompt').value = opts.prompt; generate(opts.prompt, opts); }
      return Promise.resolve(true);
    }
    loadHistory();
    var page = document.createElement('div');
    page.className = 'lzm3';
    page.setAttribute('role', 'dialog');
    page.setAttribute('aria-label', '3D Model Generator');
    page.innerHTML = pageHtml();
    var main = document.querySelector('.main') || document.querySelector('main');
    if (main) main.appendChild(page);
    else { page.classList.add('lzm3-fixed'); document.body.appendChild(page); }
    P.el = page;
    bindEvents();
    renderHistory();
    try {
      if (!/^#(model3d|3d)$/.test(location.hash)) history.replaceState(null, '', '#model3d');
    } catch (e) { /* ignore */ }
    var prompt = opts.prompt || '';
    var ready = ensureThree().then(function () { return initViewer(); }).then(function () {
      applyBg();
      if (prompt) {
        el('prompt').value = prompt;
        return generate(prompt, opts);
      }
      if (!P.openedOnce) {
        P.openedOnce = true;
        var sample = 'Red brick house with garden, fence and chimney smoke';
        el('prompt').value = sample;
        return generate(sample, { localOnly: true });
      }
      var input = el('prompt');
      if (input) input.focus();
      return null;
    }).catch(function (err) {
      setStatus('Could not load the 3D engine: ' + String(err && err.message || err).slice(0, 120), true);
    });
    return ready.then(function () { return true; });
  }
  function close() {
    if (!P.el) return;
    P.genId++;
    if (P.serverAbort) { try { P.serverAbort.abort(); } catch (e) { /* ignore */ } P.serverAbort = null; }
    if (P.raf) cancelAnimationFrame(P.raf);
    if (P.ro) { P.ro.disconnect(); P.ro = null; }
    if (P.controls && P.controls.dispose) P.controls.dispose();
    P.controls = null;
    if (P.renderer) { P.renderer.dispose(); P.renderer = null; }
    P.el.remove();
    P.el = null; P.model = null; P.scene = null; P.camera = null; P.modelGroup = null;
    try {
      if (/^#(model3d|3d)$/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    } catch (e) { /* ignore */ }
  }
  function maybeAutoOpen() {
    if (/^#(model3d|3d)$/.test(location.hash)) open();
  }
  window.addEventListener('hashchange', maybeAutoOpen);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', maybeAutoOpen);
  else maybeAutoOpen();

  window.LZModel3D = {
    open: open,
    close: close,
    generate: function (prompt, opts) {
      if (!P.el) return open(Object.assign({}, opts || {}, { prompt: prompt }));
      el('prompt').value = prompt;
      return generate(prompt, opts || {});
    },
    isOpen: function () { return !!P.el; },
    state: function () {
      return {
        open: !!P.el, title: P.title, prompt: P.prompt, kind: P.kind, source: P.source,
        busy: P.busy, serverBusy: !!P.serverAbort,
        stats: P.stats, historyCount: P.history.length
      };
    },
    _interpret: interpret,
    _exportGLB: function () { return P.model ? exportGLB(P.THREE, P.model, P.title) : Promise.reject(new Error('no model')); },
    _exportOBJ: function () { return P.model ? exportOBJ(P.THREE, P.model, P.title, slugify(P.title)) : null; },
    _exportDAE: function () { return P.model ? import('/model3d-collada.mjs?v=2').then(function(m) { return m.packCollada(P.THREE,P.model,P.title); }) : null; }
  };
})();
