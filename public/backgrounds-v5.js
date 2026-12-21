/* Lokizenith — BUI-50 premium animated backgrounds (Silk, Lumen, Galaxy, Mandala, Dusk Tides).
   Every colour is derived from the user's accent (--acc-rgb), so the backgrounds follow the chosen theme.
   They plug into App.registerBackground and inherit its rules: reduced internal resolution, ~30 fps
   (15 in performance mode), full stop while the tab is hidden, one still frame when Reduce motion is on. */
(function(){
'use strict';
const A = window.App; if (!A || !A.registerBackground) return;
const TAU = Math.PI * 2, R = Math.random;
const secs = e => e.t * (e.perf ? 0.066 : 0.033);
function pal(e){
  const [r, g, b] = String(e.rgb || '0,255,156').split(',').map(n => (+n || 0) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d){ s = d / (1 - Math.abs(2 * l - 1)); h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
  const sat = s < 0.1 ? 8 : Math.max(62, Math.min(100, s * 100));
  return {h, sat, c: (off, li, a) => `hsla(${((h + off) % 360 + 360) % 360},${sat}%,${li}%,${a.toFixed(3)})`};
}
const k = e => Math.min(1.5, Math.max(.4, e.k || 1));
function base(e, top, bot){
  const {ctx, W, H} = e;
  if (!e.state.bg){ const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, top); g.addColorStop(1, bot); e.state.bg = g; }
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.fillStyle = e.state.bg; ctx.fillRect(0, 0, W, H);
}
function vignette(e){
  const {ctx, W, H, state: s} = e;
  if (!s.vig){ const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .25, W / 2, H / 2, Math.max(W, H) * .75); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.55)'); s.vig = g; }
  ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = s.vig; ctx.fillRect(0, 0, W, H);
}
function motes(e, n){
  const s = e.state; s.m = Array.from({length: n}, () => ({x: R() * e.W, y: R() * e.H, r: .6 + R() * 1.6, v: .08 + R() * .25, ph: R() * TAU, o: R() < .5 ? 0 : 40}));
}
function drawMotes(e, P, T){
  const {ctx, W, H, state: s} = e;
  ctx.globalCompositeOperation = 'lighter';
  for (const m of s.m){
    m.y -= m.v * (e.perf ? 2 : 1); m.x += Math.sin(T * .4 + m.ph) * .15;
    if (m.y < -4){ m.y = H + 4; m.x = R() * W; }
    const a = (.25 + .35 * (.5 + .5 * Math.sin(T * 1.3 + m.ph))) * k(e);
    ctx.fillStyle = P.c(m.o, 78, Math.min(.9, a)); ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, TAU); ctx.fill();
  }
}

/* 1. Silk — translucent ribbons of light folding slowly across the screen */
A.registerBackground('silk', {name: 'Silk',
  init(e){ const s = e.state, n = e.perf ? 4 : 6; s.rb = Array.from({length: n}, (_, i) => ({y: .2 + i * (.6 / n), amp: .06 + R() * .08, f: 1.2 + R() * 1.6, sp: .12 + R() * .14, ph: R() * TAU, th: .05 + R() * .07, off: [-40, 0, 35, -18, 60, 18][i % 6]})); motes(e, e.perf ? 20 : 50); },
  draw(e){
    const {ctx, W, H, state: s} = e, T = secs(e), P = pal(e);
    base(e, P.c(0, 4, 1), P.c(30, 3, 1));
    ctx.globalCompositeOperation = 'lighter';
    const step = Math.max(12, W / 60);
    for (const b of s.rb){
      const g = ctx.createLinearGradient(0, 0, W, 0);
      const a = .09 * k(e);
      g.addColorStop(0, P.c(b.off - 30, 55, 0)); g.addColorStop(.3, P.c(b.off, 60, a)); g.addColorStop(.65, P.c(b.off + 45, 62, a * 1.2)); g.addColorStop(1, P.c(b.off + 80, 55, 0));
      ctx.fillStyle = g; ctx.beginPath();
      const yAt = x => H * (b.y + b.amp * Math.sin(x / W * TAU * b.f * .5 + T * b.sp + b.ph) + b.amp * .5 * Math.sin(x / W * TAU * b.f * 1.3 - T * b.sp * .7));
      const thAt = x => H * b.th * (.55 + .45 * Math.sin(x / W * TAU * .8 + T * b.sp * 1.4 + b.ph * 2));
      ctx.moveTo(0, yAt(0));
      for (let x = step; x <= W + step; x += step) ctx.lineTo(x, yAt(x));
      for (let x = W + step; x >= 0; x -= step) ctx.lineTo(x, yAt(x) + thAt(x));
      ctx.closePath(); ctx.fill();
      // bright silk edge
      ctx.strokeStyle = P.c(b.off + 20, 75, .16 * k(e)); ctx.lineWidth = 1.2; ctx.beginPath();
      for (let x = 0; x <= W + step; x += step){ const y = yAt(x); x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    }
    drawMotes(e, P, T); vignette(e);
  }});

/* 2. Lumen — big soft orbs of coloured light drifting and blending (mesh-gradient look) */
A.registerBackground('lumen', {name: 'Lumen',
  init(e){ const s = e.state, n = e.perf ? 4 : 6; s.o = Array.from({length: n}, (_, i) => ({ax: .2 + R() * .3, ay: .15 + R() * .3, fx: .05 + R() * .07, fy: .04 + R() * .06, ph: R() * TAU, r: .35 + R() * .3, off: [0, 50, -45, 160, 25, -80][i % 6]})); motes(e, e.perf ? 16 : 36); },
  draw(e){
    const {ctx, W, H, state: s} = e, T = secs(e), P = pal(e), M = Math.max(W, H);
    base(e, P.c(0, 3, 1), P.c(0, 2, 1));
    ctx.globalCompositeOperation = 'lighter';
    for (const o of s.o){
      const x = W * (.5 + o.ax * Math.sin(T * o.fx * TAU * .3 + o.ph)), y = H * (.5 + o.ay * Math.cos(T * o.fy * TAU * .3 + o.ph * 1.3));
      const r = M * o.r * (.9 + .1 * Math.sin(T * .5 + o.ph));
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const a = .2 * k(e);
      g.addColorStop(0, P.c(o.off, 58, a)); g.addColorStop(.45, P.c(o.off + 15, 45, a * .45)); g.addColorStop(1, P.c(o.off, 30, 0));
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
    // a slow glassy light sweep
    const sx = (T * .03 % 1.6 - .3) * W;
    const sg = ctx.createLinearGradient(sx - W * .3, 0, sx + W * .3, H);
    sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(.5, `rgba(255,255,255,${(.025 * k(e)).toFixed(3)})`); sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H);
    drawMotes(e, P, T); vignette(e);
  }});

/* 3. Galaxy — a slowly turning spiral galaxy of thousands of stars */
A.registerBackground('galaxy', {name: 'Galaxy',
  init(e){ const s = e.state, n = Math.round((e.perf ? 420 : 1100) * Math.min(1.3, k(e)));
    s.n = n; s.r = new Float32Array(n); s.a = new Float32Array(n); s.z = new Float32Array(n); s.c = new Uint8Array(n); s.sz = new Float32Array(n);
    for (let i = 0; i < n; i++){ const arm = i % 3, rr = Math.pow(R(), .7); s.r[i] = rr; s.a[i] = arm * TAU / 3 + rr * 5.2 + (R() - .5) * (.55 - rr * .25); s.z[i] = (R() - .5) * .06; s.c[i] = rr < .18 ? 0 : ((R() * 3) | 0) + 1; s.sz[i] = .6 + R() * 1.5; }
    s.bgStars = Array.from({length: e.perf ? 40 : 110}, () => [R() * e.W, R() * e.H, R() * .6 + .2, R() * TAU]); },
  draw(e){
    const {ctx, W, H, state: s} = e, T = secs(e), P = pal(e);
    base(e, P.c(200, 3, 1), P.c(0, 2, 1));
    for (const st of s.bgStars){ ctx.fillStyle = `rgba(220,230,255,${(st[2] * (.6 + .4 * Math.sin(T * 1.2 + st[3]))).toFixed(3)})`; ctx.fillRect(st[0], st[1], 1.2, 1.2); }
    const cx = W * .5, cy = H * .5, RX = Math.max(W, H) * .46, RY = RX * .42, tilt = -.35 + .05 * Math.sin(T * .05);
    const ct = Math.cos(tilt), stl = Math.sin(tilt);
    ctx.globalCompositeOperation = 'lighter';
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, RX * .4);
    core.addColorStop(0, P.c(20, 85, .5 * k(e))); core.addColorStop(.25, P.c(0, 60, .16 * k(e))); core.addColorStop(1, P.c(0, 40, 0));
    ctx.fillStyle = core; ctx.fillRect(0, 0, W, H);
    const cols = [P.c(30, 92, .85), P.c(0, 68, .55), P.c(55, 66, .5), P.c(-60, 70, .5)];
    for (let b = 0; b < 4; b++){
      ctx.fillStyle = cols[b];
      for (let i = 0; i < s.n; i++){
        if (s.c[i] !== b) continue;
        const rr = s.r[i], ang = s.a[i] + T * (.06 + (1 - rr) * .12);
        const px = Math.cos(ang) * rr * RX, py = Math.sin(ang) * rr * RY + s.z[i] * RY;
        const x = cx + px * ct - py * stl, y = cy + px * stl + py * ct;
        const z = s.sz[i] * (1.25 - rr * .5);
        ctx.fillRect(x, y, z, z);
      }
    }
    vignette(e);
  }});

/* 4. Mandala — sacred-geometry line art that breathes and turns very slowly */
A.registerBackground('mandala', {name: 'Mandala',
  init(e){ motes(e, e.perf ? 18 : 44); },
  draw(e){
    const {ctx, W, H} = e, T = secs(e), P = pal(e), M = Math.min(W, H);
    base(e, P.c(0, 4, 1), P.c(40, 3, 1));
    const cx = W / 2, cy = H / 2;
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, M * .7);
    halo.addColorStop(0, P.c(0, 50, .14 * k(e))); halo.addColorStop(1, P.c(0, 30, 0));
    ctx.fillStyle = halo; ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter'; ctx.lineWidth = 1.1;
    const layers = e.perf ? 4 : 6, steps = e.perf ? 140 : 260;
    for (let L = 0; L < layers; L++){
      const petals = [5, 7, 8, 9, 12, 6][L], baseR = M * (.12 + L * .075) * (1 + .05 * Math.sin(T * .6 + L));
      const amp = baseR * (.18 + .08 * Math.sin(T * .45 + L * 1.7)), rot = T * (L % 2 ? -.05 : .04) * (1 + L * .15);
      ctx.strokeStyle = P.c(L * 22 - 40, 66, (.16 - L * .012) * k(e));
      ctx.beginPath();
      for (let i = 0; i <= steps; i++){
        const th = i / steps * TAU, r = baseR + amp * Math.cos(petals * th) + amp * .35 * Math.cos(petals * 2 * th + T * .3);
        const x = cx + Math.cos(th + rot) * r, y = cy + Math.sin(th + rot) * r;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
      // glowing nodes on each petal tip
      ctx.fillStyle = P.c(L * 22, 80, .45 * k(e) * (.6 + .4 * Math.sin(T * 1.4 + L)));
      for (let p = 0; p < petals; p++){ const th = p / petals * TAU, r = baseR + amp * 1.35; ctx.beginPath(); ctx.arc(cx + Math.cos(th + rot) * r, cy + Math.sin(th + rot) * r, 1.6 + (L % 3) * .5, 0, TAU); ctx.fill(); }
    }
    drawMotes(e, P, T); vignette(e);
  }});

/* 5. Dusk Tides — calm layered hills and waves under a glowing sky */
A.registerBackground('tides', {name: 'Dusk Tides',
  init(e){ motes(e, e.perf ? 24 : 60); e.state.stars = Array.from({length: e.perf ? 30 : 80}, () => [R() * e.W, R() * e.H * .5, R() * TAU]); },
  draw(e){
    const {ctx, W, H, state: s} = e, T = secs(e), P = pal(e);
    if (!s.sky){ const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, P.c(220, 5, 1)); g.addColorStop(.55, P.c(-20, 12, 1)); g.addColorStop(1, P.c(10, 6, 1)); s.sky = g; }
    ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = s.sky; ctx.fillRect(0, 0, W, H);
    for (const st of s.stars){ ctx.fillStyle = `rgba(235,240,255,${(.25 + .35 * Math.sin(T * 1.1 + st[2])).toFixed(3)})`; ctx.fillRect(st[0], st[1], 1.2, 1.2); }
    // soft sun/moon glow behind the hills
    const sx = W * (.5 + .12 * Math.sin(T * .03)), sy = H * .52;
    const sun = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(W, H) * .45);
    sun.addColorStop(0, P.c(30, 75, .35 * k(e))); sun.addColorStop(.2, P.c(10, 55, .14 * k(e))); sun.addColorStop(1, P.c(0, 30, 0));
    ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = sun; ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    const layers = e.perf ? 4 : 6, step = Math.max(10, W / 70);
    for (let L = 0; L < layers; L++){
      const q = L / (layers - 1), baseY = H * (.52 + q * .4), amp = H * (.05 - q * .02), sp = .08 + q * .22;
      const g = ctx.createLinearGradient(0, baseY - amp, 0, H);
      g.addColorStop(0, P.c(-30 + q * 50, 22 - q * 14, .92)); g.addColorStop(1, P.c(-10 + q * 40, 6, 1));
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(0, H);
      for (let x = 0; x <= W + step; x += step){ const y = baseY + Math.sin(x * (.004 + q * .003) + T * sp + L * 1.7) * amp + Math.sin(x * (.011 + q * .004) - T * sp * .6 + L) * amp * .35; ctx.lineTo(x, y); }
      ctx.lineTo(W + step, H); ctx.closePath(); ctx.fill();
      // shimmering crest line
      ctx.strokeStyle = P.c(20 + q * 40, 70, (.12 + .1 * q) * k(e)); ctx.lineWidth = 1; ctx.beginPath();
      for (let x = 0; x <= W + step; x += step){ const y = baseY + Math.sin(x * (.004 + q * .003) + T * sp + L * 1.7) * amp + Math.sin(x * (.011 + q * .004) - T * sp * .6 + L) * amp * .35; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    }
    drawMotes(e, P, T); vignette(e);
  }});
})();
