/* Lokizenith chess engine — self-hosted Stockfish 19 (lite, single-thread WASM) in a Web Worker. No CDN.
   Files: /vendor/stockfish/stockfish-19-lite-single.{js,wasm} (GPL-3.0, see COPYING.txt). Falls back to the old
   stockfish.js v10 worker, then to the built-in JS searcher (games-arena.js) if neither can start.
   The AI always uses a 1.2s think after the user's move (no early stop, no instant ponder/book reply).
   Pondering still runs on the user's clock, then search continues until the 1.2s reply. */
(function(){
  'use strict';
  /* Difficulty ladder. elo = UCI_Elo (Stockfish 19 calibrated weakening, 1320–3190); full = no strength limit.
     Every level thinks for AI_REPLY_MS after the user's move; elo/skill still cap weaker levels. */
  const AI_REPLY_MS = 1200;
  const LEVELS = {
    easy:       { elo: 1320, depth: 8,  skill: 0,  label: 'Easy',        he: 'קל',          approx: 1000 },
    medium:     { elo: 1700, depth: 12, skill: 20, label: 'Medium',      he: 'בינוני',      approx: 1500 },
    hard:       { elo: 2100, depth: 16, skill: 20, label: 'Hard',        he: 'קשה',         approx: 1900 },
    pro:        { elo: 2500, depth: 20, skill: 20, label: 'Master',      he: 'מאסטר',       approx: 2300 },
    gm:         { elo: 2900, depth: 24, skill: 20, label: 'Grandmaster', he: 'גרנדמאסטר',   approx: 2700 },
    impossible: { full: true, depth: 99, skill: 20, label: 'Impossible',  he: 'בלתי אפשרי',  approx: 3300, ponder: true }
  };
  const ENGINES = ['/vendor/stockfish/stockfish-19-lite-single.js', '/vendor/stockfish.js'];

  let worker = null, engIdx = -1, ready = false, readyP = null, waiters = [], dead = false;
  const state = { engine: '', last: null, thinking: null, ponderMove: '', ponderHits: 0, hash: 0 };
  let running = false, idleWaiters = [], pd = null;   // running = a 'go' is in flight; pd = active ponder search

  function emit(line){ waiters.slice().forEach((w) => { try { w(line); } catch (_) {} }); }
  function send(cmd){ if (worker) worker.postMessage(cmd); }
  function go(cmd){ running = true; send(cmd); }
  function whenIdle(ms){
    return new Promise((res) => {
      if (!running) return res();
      const t = setTimeout(() => { running = false; res(); }, ms || 800);
      idleWaiters.push(() => { clearTimeout(t); res(); });
    });
  }
  function onBestmove(){ running = false; idleWaiters.splice(0).forEach((f) => { try { f(); } catch (_) {} }); }

  function boot(idx){
    return new Promise((resolve) => {
      let w;
      try { w = new Worker(ENGINES[idx]); } catch (_) { return resolve(false); }
      let done = false;
      const fin = (ok) => { if (done) return; done = true; clearTimeout(tm); if (!ok) { try { w.terminate(); } catch (_) {} } else { worker = w; engIdx = idx; } resolve(ok); };
      w.onmessage = (e) => {
        const data = typeof e.data === 'string' ? e.data : (e.data && e.data.text) || '';
        String(data).split(/\r?\n/).forEach((ln) => { if (!ln) return; if (/^uciok/.test(ln) && !done) { w.postMessage('isready'); } if (/^readyok/.test(ln)) fin(true); if (ln.charCodeAt(0) === 98 && /^bestmove/.test(ln)) onBestmove(); emit(ln); });
      };
      w.onerror = () => fin(false);
      const tm = setTimeout(() => fin(false), 12000);
      w.postMessage('uci');
    });
  }

  function ensure(){
    if (dead) return Promise.resolve(false);
    if (ready) return Promise.resolve(true);
    if (readyP) return readyP;
    readyP = (async () => {
      for (let i = 0; i < ENGINES.length; i++) {
        if (await boot(i)) {
          state.engine = i === 0 ? 'Stockfish 19' : 'Stockfish 10';
          const mobile = /Android|iPhone|iPad|iPod|Mobi/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '');
          const mem = (typeof navigator !== 'undefined' && navigator.deviceMemory) || 4;
          state.hash = i === 0 ? (mobile ? 32 : mem >= 8 ? 128 : 64) : 32;
          send('setoption name Hash value ' + state.hash); send('setoption name Threads value 1');
          if (i === 0) { send('setoption name Move Overhead value 5'); waiters.push(trackPonder); }
          send('ucinewgame'); ready = true; return true;
        }
      }
      dead = true; return false;
    })();
    return readyP;
  }

  function boardToFen(st){
    const rows = [];
    for (let r = 0; r < 8; r++){
      let empty = 0, row = '';
      for (let c = 0; c < 8; c++){
        const p = st.board[r][c];
        if (!p) empty++; else { if (empty){ row += empty; empty = 0; } row += p; }
      }
      if (empty) row += empty;
      rows.push(row);
    }
    const cas = st.castle || {};
    const rights = `${cas.wK?'K':''}${cas.wQ?'Q':''}${cas.bK?'k':''}${cas.bQ?'q':''}` || '-';
    let ep = '-';
    if (st.enPassant){
      if (typeof st.enPassant === 'string') ep = st.enPassant;
      else if (Array.isArray(st.enPassant)){ const r = st.enPassant[0], c = st.enPassant[1]; if (Number.isFinite(r) && Number.isFinite(c)) ep = 'abcdefgh'[c] + String(8 - r); }
    }
    const half = Number.isFinite(st.halfmove) ? st.halfmove : 0;
    return `${rows.join('/')} ${st.turn || 'w'} ${rights} ${ep} ${half} ${Math.max(1, Math.floor(((st.movesCount || 0) + 2) / 2))}`;
  }

  function uciOf(m){ return 'abcdefgh'[m.from[1]] + String(8 - m.from[0]) + 'abcdefgh'[m.to[1]] + String(8 - m.to[0]) + (m.promotion ? String(m.promotion).toLowerCase() : ''); }

  function parseInfo(line){
    if (!/^info /.test(line) || line.indexOf(' score ') < 0 || line.indexOf(' pv ') < 0) return null;
    const g = (re) => { const m = line.match(re); return m ? +m[1] : null; };
    const o = { depth: g(/ depth (\d+)/), nodes: g(/ nodes (\d+)/), nps: g(/ nps (\d+)/), mpv: g(/ multipv (\d+)/) };
    const pvm = line.match(/ pv ([a-h1-8qrbn ]+)/); if (pvm) { o.pv = pvm[1].trim().split(/\s+/).slice(0, 8); }
    let m = line.match(/ score cp (-?\d+)/); if (m) o.cp = +m[1];
    m = line.match(/ score mate (-?\d+)/); if (m) o.mate = +m[1];
    return o;
  }

  function configure(cfg){
    if (engIdx === 0) {
      if (cfg.full) { send('setoption name UCI_LimitStrength value false'); send('setoption name Skill Level value 20'); }
      else { send('setoption name UCI_LimitStrength value true'); send('setoption name UCI_Elo value ' + cfg.elo); }
    } else send('setoption name Skill Level value ' + Math.min(20, Math.round(((cfg.elo || 3200) - 1000) / 120)));
  }

  /* ---- Pondering: while the player thinks, search the position after our move + the predicted reply (go infinite).
     If the player plays that reply the search is already deep -> answer at once (or after the remaining budget). ---- */
  function trackPonder(line){
    if (!pd) return;
    if (line.charCodeAt(0) === 70 && line.indexOf('Fen: ') === 0) { pd.placed = line.slice(5).trim().split(/\s+/).slice(0, 3).join(' '); return; }
    const inf = parseInfo(line);
    if (inf && (inf.mpv == null || inf.mpv === 1)) pd.info = inf;
  }
  async function stopPonder(){
    if (!pd) return;
    clearTimeout(pd.timer); pd = null; state.ponderMove = '';
    if (running) { send('stop'); await whenIdle(900); }
  }
  function startPonder(fen, aiUci, replyUci){
    if (engIdx !== 0 || !aiUci || !replyUci || pd || running) return;
    pd = { startedAt: performance.now(), placed: '', info: null, timer: null };
    state.ponderMove = replyUci;
    send('position fen ' + fen + ' moves ' + aiUci + ' ' + replyUci);
    send('d');
    go('go infinite');
    pd.timer = setTimeout(() => { stopPonder(); }, 20000);   // never burn battery for long
  }

  /* Ask the engine for the AI's move. Returns {move, info} or null (caller then uses its own searcher). */
  async function search(st, diff, legalMoves, opts){
    const cfg = LEVELS[diff] || LEVELS.pro;
    if (!(await ensure())) return null;
    const t0 = performance.now();
    const fen = boardToFen(st);
    const placed = fen.split(' ').slice(0, 3).join(' ');
    const hit = !!(cfg.ponder && engIdx === 0 && pd && running && pd.placed && pd.placed === placed);
    let ponderMs = 0, seed = null;
    if (hit) { ponderMs = t0 - pd.startedAt; seed = pd.info; clearTimeout(pd.timer); pd = null; state.ponderMove = ''; state.ponderHits++; }
    else { await stopPonder(); if (running) { send('stop'); await whenIdle(900); } }   // never start while a stopped search's bestmove is still in flight
    const ms = Math.max(40, (opts && opts.ms != null) ? opts.ms : Math.max(200, AI_REPLY_MS - 80));
    state.thinking = { start: Date.now(), level: diff, depth: seed && seed.depth || 0, cp: null, mate: null, nps: 0, ponder: hit };
    return new Promise((resolve) => {
      let best = null, finished = false, stopSent = false, stable = 0, lastPv0 = '', lastCp = null;
      const lastInfo = { depth: 0, cp: null, mate: null, nps: 0, nodes: 0, pv: null };
      if (seed) { lastInfo.depth = seed.depth || 0; lastInfo.nps = seed.nps || 0; lastInfo.nodes = seed.nodes || 0; lastInfo.cp = seed.cp != null ? seed.cp : null; lastInfo.mate = seed.mate != null ? seed.mate : null; lastInfo.pv = seed.pv || null; }
      const done = (uci, ponderTok) => {
        if (finished) return; finished = true; clearTimeout(guard); clearTimeout(hitTimer);
        waiters = waiters.filter((fn) => fn !== on);
        const total = Math.round(performance.now() - t0);
        const info = { ms: total, depth: lastInfo.depth, cp: lastInfo.cp, mate: lastInfo.mate, nps: lastInfo.nps, nodes: lastInfo.nodes, pv: lastInfo.pv, level: diff, engine: state.engine, fen, uci: uci || '', ponderHit: hit, ponderMs: Math.round(ponderMs), early: stopSent && !hit };
        state.last = info; state.thinking = null;
        resolve(uci ? { uci, info } : null);
        if (uci && cfg.ponder && ponderTok && !/^\(none\)/.test(ponderTok)) startPonder(fen, uci, ponderTok);
      };
      const stopNow = () => { if (!stopSent) { stopSent = true; send('stop'); } };
      const on = (line) => {
        const inf = parseInfo(line);
        if (inf && (inf.mpv == null || inf.mpv === 1)) {
          if (inf.depth != null) lastInfo.depth = inf.depth; if (inf.nps != null) lastInfo.nps = inf.nps; if (inf.nodes != null) lastInfo.nodes = inf.nodes;
          lastInfo.cp = inf.cp != null ? inf.cp : null; lastInfo.mate = inf.mate != null ? inf.mate : null; if (inf.pv) lastInfo.pv = inf.pv;
          if (state.thinking) { state.thinking.depth = lastInfo.depth; state.thinking.cp = lastInfo.cp; state.thinking.mate = lastInfo.mate; state.thinking.nps = lastInfo.nps; }
        }
        if (line.startsWith('bestmove')) {
          const parts = line.split(/\s+/);
          best = (parts[1] || '').replace('(none)', '');
          done(best, parts[2] === 'ponder' ? parts[3] : '');
        }
      };
      waiters.push(on);
      const guard = setTimeout(() => { send('stop'); setTimeout(() => done(best || ''), 400); }, ms + 4000 + (hit ? 0 : 0));
      let hitTimer = null;
      if (hit) {
        // keep searching the pondered position for the full reply budget; never move instantly on a hit
        hitTimer = setTimeout(() => { stopNow(); }, ms);
      } else {
        configure(cfg);
        send('position fen ' + fen);
        go(`go movetime ${ms} depth ${cfg.depth}`);
      }
    });
  }

  function pickLegal(legalMoves, uci){
    if (!uci || !Array.isArray(legalMoves)) return null;
    const base = uci.slice(0, 4), promo = (uci[4] || '').toLowerCase();
    const cands = legalMoves.filter((m) => uciOf(m).slice(0, 4) === base);
    if (!cands.length) return null;
    if (cands.length === 1) return cands[0];
    return cands.find((m) => (m.promotion || '').toLowerCase() === promo) || cands.find((m) => (m.promotion || '').toLowerCase() === 'q') || cands[0];
  }

  try { document.addEventListener('visibilitychange', () => { if (document.hidden) { stopPonder(); } }); } catch (_) {}

  window.LZChessEngine = {
    LEVELS, AI_REPLY_MS, boardToFen, state, pickLegal,
    warm(){ return ensure(); },
    newGame(){ if (ready) { if (pd) { clearTimeout(pd.timer); pd = null; state.ponderMove = ''; } send('stop'); send('ucinewgame'); } },
    stop(){ if (ready) { if (pd) { clearTimeout(pd.timer); pd = null; state.ponderMove = ''; } if (running) send('stop'); } },
    /* st: game state, diff: level id, legalMoves: legal moves for the AI, fallback: sync built-in picker */
    async pick(st, diff, legalMoves, fallback, opts){
      if (Array.isArray(legalMoves) && legalMoves.length === 1 && !(opts && opts.forceSearch)) {
        state.last = { ms: 0, depth: 0, cp: null, mate: null, level: diff, engine: state.engine || 'Stockfish', forced: true };
        return legalMoves[0];
      }
      try {
        const r = await search(st, diff, legalMoves, opts);
        const mv = r && pickLegal(legalMoves, r.uci);
        if (mv) return mv;
      } catch (_) {}
      const t0 = performance.now();
      const fb = typeof fallback === 'function' ? fallback() : null;
      state.last = { ms: Math.round(performance.now() - t0), depth: 0, cp: null, mate: null, level: diff, engine: 'built-in', fallback: true };
      return fb;
    }
  };
})();
