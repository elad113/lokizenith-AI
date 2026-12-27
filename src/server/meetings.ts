import type express from 'express';
import crypto from 'node:crypto';
import { callKeyedAiChain } from './aiKeyChain.ts';

/**
 * Lokizenith Meetings — standalone Zoom-style meetings (More -> Meetings).
 * - Create a meeting, share a 3-3-3 code / invite link, join by code.
 * - Real-time video tiles: WebRTC mesh, signaling over SSE (same pattern as
 *   the Enterprise voice room). Audio/video flow peer-to-peer.
 * - Participants, reactions, chat, raise hand, screen share state,
 *   waiting room, lock, host controls (mute all / remove / admit / end),
 *   live transcript lines + AI summary, quick polls.
 * - Host can present an uploaded image as a big tile for everyone
 *   (like screen share); only the host can open/replace/close it.
 * Rooms are live/ephemeral (in-memory); a room disappears when empty.
 */

type H = { getAuthUser: (r: express.Request) => any };

type Participant = {
  id: string; name: string; username: string; host: boolean; cohost: boolean;
  muted: boolean; camera: boolean; hand: boolean; speaking: boolean;
  sharing: boolean; joinedAt: number; waiting: boolean;
};
type PresentedImage = {
  id: string; dataUrl: string; name: string;
  by: string; byName: string; at: number;
};
type Room = {
  code: string; title: string; hostId: string; createdAt: number;
  locked: boolean; waitingRoom: boolean; ended: boolean;
  announcement: string; chatMuted: boolean; allowShare: boolean; allowReactions: boolean;
  spotlightId: string | null; timerEndsAt: number | null; timerLabel: string;
  participants: Map<string, Participant>;
  chat: any[]; transcript: any[]; polls: any[];
  image: PresentedImage | null; board: any[]; notes: string;
};

const rooms = new Map<string, Room>();
type Client = { res: express.Response; pid: string };
const hub = new Map<string, Set<Client>>();
const pendingSignals = new Map<string, any[]>(); // code:pid -> queued WebRTC signals

const clean = (s: any, n = 80) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const cleanText = (s: any, n = 2000) => String(s || '').replace(/\r/g, '').trim().slice(0, n);
const normCode = (s: any) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 9);
const fmtCode = (c: string) => c.length === 9 ? `${c.slice(0, 3)}-${c.slice(3, 6)}-${c.slice(6)}` : c;

function newCode(): string {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 9; i++) c += a[crypto.randomInt(a.length)];
  return rooms.has(c) ? newCode() : c;
}

function broadcast(code: string, event: string, data: any, onlyPid?: string) {
  const set = hub.get(code);
  if (!set) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of [...set]) {
    if (onlyPid && c.pid !== onlyPid) continue;
    try { c.res.write(payload); } catch { set.delete(c); }
  }
}

// The presented image itself can be ~1MB of base64, so room payloads carry
// only its metadata; the full image travels in the dedicated 'image' event,
// in create/join responses and in the SSE hello (for late joiners).
const imageMeta = (r: Room) => r.image
  ? { id: r.image.id, name: r.image.name, by: r.image.by, byName: r.image.byName, at: r.image.at }
  : null;
const pubRoom = (r: Room) => ({
  code: fmtCode(r.code), rawCode: r.code, title: r.title, hostId: r.hostId,
  createdAt: r.createdAt, locked: r.locked, waitingRoom: r.waitingRoom, ended: r.ended,
  announcement: r.announcement, chatMuted: r.chatMuted, allowShare: r.allowShare,
  allowReactions: r.allowReactions, spotlightId: r.spotlightId,
  timerEndsAt: r.timerEndsAt, timerLabel: r.timerLabel,
  participants: [...r.participants.values()],
  chat: r.chat.slice(-100), transcript: r.transcript.slice(-200), polls: r.polls.slice(-5),
  imageMeta: imageMeta(r), board: r.board.slice(-400), notes: r.notes,
});

function identity(req: express.Request, h: H) {
  let u: any = null;
  try { u = h.getAuthUser(req); } catch {}
  const name = clean(req.body?.name, 40) || clean(u?.name || u?.displayName || u?.username, 40) || 'Guest';
  const username = clean(u?.username, 40);
  return { name, username };
}

export function registerMeetings(app: express.Express, h: H) {
  const getRoom = (req: express.Request, res: express.Response): Room | null => {
    const code = normCode(req.body?.code || req.query?.code);
    const r = rooms.get(code);
    if (!r || r.ended) { res.status(404).json({ ok: false, error: 'Meeting not found or already ended' }); return null; }
    return r;
  };
  const getMe = (req: express.Request, res: express.Response): { r: Room; me: Participant } | null => {
    const r = getRoom(req, res); if (!r) return null;
    const pid = clean(req.body?.pid || req.query?.pid, 80);
    const me = r.participants.get(pid);
    if (!me) { res.status(403).json({ ok: false, error: 'Not in this meeting' }); return null; }
    return { r, me };
  };
  const cleanup = (r: Room) => {
    if (r.participants.size === 0) { rooms.delete(r.code); hub.delete(r.code); }
  };

  app.get('/api/meetings/ice', (_req, res) => {
    const iceServers: any[] = [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'] },
    ];
    if (process.env.MEETINGS_TURN_URL && process.env.MEETINGS_TURN_USERNAME && process.env.MEETINGS_TURN_CREDENTIAL) {
      iceServers.push({
        urls: process.env.MEETINGS_TURN_URL.split(',').map((s) => s.trim()).filter(Boolean),
        username: process.env.MEETINGS_TURN_USERNAME,
        credential: process.env.MEETINGS_TURN_CREDENTIAL,
      });
    }
    res.json({ ok: true, iceServers });
  });

  app.post('/api/meetings/create', (req, res) => {
    const { name, username } = identity(req, h);
    const code = newCode();
    const pid = crypto.randomUUID();
    const room: Room = {
      code, title: clean(req.body?.title, 80) || `${name}'s meeting`,
      hostId: pid, createdAt: Date.now(), locked: false, waitingRoom: false, ended: false,
      announcement: '', chatMuted: false, allowShare: true, allowReactions: true,
      spotlightId: null, timerEndsAt: null, timerLabel: '',
      participants: new Map(), chat: [], transcript: [], polls: [], image: null, board: [], notes: '',
    };
    room.participants.set(pid, {
      id: pid, name, username, host: true, cohost: false, cohost: false, muted: false, camera: true,
      hand: false, speaking: false, sharing: false, joinedAt: Date.now(), waiting: false,
    });
    rooms.set(code, room);
    res.json({ ok: true, pid, host: true, meeting: pubRoom(room), image: room.image });
  });

  app.post('/api/meetings/join', (req, res) => {
    const r = getRoom(req, res); if (!r) return;
    if (r.locked) return res.status(423).json({ ok: false, error: 'This meeting is locked by the host' });
    if (r.participants.size >= 50) return res.status(403).json({ ok: false, error: 'Meeting is full (50)' });
    const { name, username } = identity(req, h);
    const pid = crypto.randomUUID();
    const waiting = r.waitingRoom;
    const p: Participant = {
      id: pid, name, username, host: false, cohost: false, muted: false, camera: true,
      hand: false, speaking: false, sharing: false, joinedAt: Date.now(), waiting,
    };
    r.participants.set(pid, p);
    broadcast(r.code, waiting ? 'waiting' : 'participant-joined', { participant: p, meeting: pubRoom(r) });
    res.json({ ok: true, pid, host: false, waiting, meeting: pubRoom(r), image: waiting ? null : r.image });
  });

  app.post('/api/meetings/leave', (req, res) => {
    const x = getMe(req, res); if (!x) return;
    const { r, me } = x;
    r.participants.delete(me.id);
    // Host leaving hands hosting to the earliest remaining participant.
    if (me.host && r.participants.size) {
      const next = [...r.participants.values()].filter((p) => !p.waiting)
        .sort((a, b) => a.joinedAt - b.joinedAt)[0] || [...r.participants.values()][0];
      if (next) {
        next.host = true; next.cohost = false; next.waiting = false; r.hostId = next.id;
        // The presented image stays up; the new host owns closing it.
        if (r.image) r.image.by = next.id;
      }
    }
    broadcast(r.code, 'participant-left', { pid: me.id, meeting: pubRoom(r) });
    cleanup(r);
    res.json({ ok: true });
  });

  app.post('/api/meetings/state', (req, res) => {
    const x = getMe(req, res); if (!x) return;
    const { r, me } = x;
    for (const k of ['muted', 'camera', 'hand', 'speaking', 'sharing'] as const) {
      if (typeof req.body?.[k] === 'boolean') (me as any)[k] = req.body[k];
    }
    if (me.sharing && !r.allowShare && !me.host && !me.cohost) me.sharing = false;
    broadcast(r.code, 'participant-state', { participant: me });
    res.json({ ok: true });
  });

  app.post('/api/meetings/signal', (req, res) => {
    const x = getMe(req, res); if (!x) return;
    const to = clean(req.body?.to, 80);
    if (!x.r.participants.has(to)) return res.status(404).json({ ok: false });
    const online = [...(hub.get(x.r.code) || [])].some((c) => c.pid === to);
    if (online) broadcast(x.r.code, 'signal', { from: x.me.id, data: req.body?.data }, to);
    else {
      // Offer can race the joiner's SSE connect; queue it instead of losing it.
      const key = x.r.code + ':' + to;
      const q = pendingSignals.get(key) || [];
      q.push({ from: x.me.id, data: req.body?.data });
      pendingSignals.set(key, q.slice(-100));
    }
    res.json({ ok: true });
  });

  app.post('/api/meetings/chat', (req, res) => {
    const x = getMe(req, res); if (!x) return;
    if (x.me.waiting) return res.status(403).json({ ok: false, error: 'Waiting room' });
    if (x.r.chatMuted && !x.me.host && !x.me.cohost) return res.status(403).json({ ok: false, error: 'Chat is muted by the host' });
    const text = cleanText(req.body?.text, 2000);
    if (!text) return res.status(400).json({ ok: false });
    const msg = { id: crypto.randomUUID(), from: x.me.id, name: x.me.name, text, at: Date.now() };
    x.r.chat.push(msg); x.r.chat = x.r.chat.slice(-200);
    broadcast(x.r.code, 'chat', { message: msg });
    res.json({ ok: true, message: msg });
  });

  app.post('/api/meetings/reaction', (req, res) => {
    const x = getMe(req, res); if (!x) return;
    if (!x.r.allowReactions && !x.me.host && !x.me.cohost) return res.status(403).json({ ok: false, error: 'Reactions are off' });
    const emoji = clean(req.body?.emoji, 10);
    if (!['like','clap','heart','laugh','party','think','eyes','hands'].includes(emoji)) return res.status(400).json({ ok: false });
    broadcast(x.r.code, 'reaction', { from: x.me.id, name: x.me.name, emoji, at: Date.now() });
    res.json({ ok: true });
  });

  // Host presents an uploaded image as a big tile for everyone (like a
  // screen share). POST with {dataUrl, name} opens/replaces it,
  // POST with {clear:true} closes it. Host only.
  app.post('/api/meetings/image', (req, res) => {
    const x = getMe(req, res); if (!x) return;
    const { r, me } = x;
    if (!me.host && !me.cohost) return res.status(403).json({ ok: false, error: 'Host only' });
    if (req.body?.clear) {
      r.image = null;
      broadcast(r.code, 'image', { image: null, byName: me.name });
      return res.json({ ok: true, image: null });
    }
    const dataUrl = String(req.body?.dataUrl || '');
    const m = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!m) return res.status(400).json({ ok: false, error: 'Invalid image' });
    const bytes = Math.floor(m[2].length * 3 / 4);
    if (bytes > 10 * 1024 * 1024) return res.status(413).json({ ok: false, error: 'Image too large (max 10MB)' });
    r.image = {
      id: crypto.randomUUID(), dataUrl,
      name: clean(req.body?.name, 80) || 'Image',
      by: me.id, byName: me.name, at: Date.now(),
    };
    broadcast(r.code, 'image', { image: r.image, byName: me.name });
    res.json({ ok: true, image: r.image });
  });

  // Full presented image, for a client that saw only the metadata.
  app.get('/api/meetings/image', (req, res) => {
    const r = getRoom(req, res); if (!r) return;
    const pid = clean(req.query?.pid, 80);
    const me = r.participants.get(pid);
    if (!me || me.waiting) return res.status(403).json({ ok: false });
    res.json({ ok: true, image: r.image });
  });

  app.post('/api/meetings/transcript', (req, res) => {
    const x = getMe(req, res); if (!x) return;
    const text = cleanText(req.body?.text, 1000);
    if (!text) return res.status(400).json({ ok: false });
    const line = { id: crypto.randomUUID(), from: x.me.id, name: x.me.name, text, at: Date.now() };
    x.r.transcript.push(line); x.r.transcript = x.r.transcript.slice(-500);
    broadcast(x.r.code, 'transcript', { line });
    res.json({ ok: true, line });
  });

  app.post('/api/meetings/poll', (req, res) => {
    const x = getMe(req, res); if (!x) return;
    const question = clean(req.body?.question, 200);
    const options = (Array.isArray(req.body?.options) ? req.body.options : [])
      .map((o: any) => clean(o, 80)).filter(Boolean).slice(0, 6);
    if (!question || options.length < 2) return res.status(400).json({ ok: false, error: 'Question + at least 2 options' });
    const poll = {
      id: crypto.randomUUID(), question, by: x.me.name, at: Date.now(), closed: false,
      options: options.map((t: string) => ({ text: t, votes: [] as string[] })),
    };
    x.r.polls.push(poll);
    broadcast(x.r.code, 'poll', { poll });
    res.json({ ok: true, poll });
  });

  app.post('/api/meetings/poll/vote', (req, res) => {
    const x = getMe(req, res); if (!x) return;
    const poll = x.r.polls.find((p) => p.id === clean(req.body?.pollId, 80));
    const idx = Number(req.body?.option);
    if (!poll || poll.closed || !poll.options[idx]) return res.status(404).json({ ok: false });
    for (const o of poll.options) o.votes = o.votes.filter((v: string) => v !== x.me.id);
    poll.options[idx].votes.push(x.me.id);
    broadcast(x.r.code, 'poll', { poll });
    res.json({ ok: true, poll });
  });

  app.post('/api/meetings/host', (req, res) => {
    const x = getMe(req, res); if (!x) return;
    const { r, me } = x;
    const isMod = me.host || me.cohost;
    if (!isMod) return res.status(403).json({ ok: false, error: 'Host only' });
    const action = clean(req.body?.action, 40);
    const targetId = clean(req.body?.target, 80);
    const target = r.participants.get(targetId);
    const hostOnly = ['end', 'make-host', 'cohost', 'uncohost'];
    if (hostOnly.includes(action) && !me.host) return res.status(403).json({ ok: false, error: 'Only the host can do that' });
    if (action === 'lock') r.locked = true;
    else if (action === 'unlock') r.locked = false;
    else if (action === 'waiting-on') r.waitingRoom = true;
    else if (action === 'waiting-off') {
      r.waitingRoom = false;
      for (const p of r.participants.values()) p.waiting = false;
    } else if (action === 'admit' && target) target.waiting = false;
    else if (action === 'admit-all') { for (const p of r.participants.values()) p.waiting = false; }
    else if (action === 'mute-all') { for (const p of r.participants.values()) if (p.id !== me.id) p.muted = true; }
    else if (action === 'mute' && target) target.muted = true;
    else if (action === 'ask-unmute' && target) broadcast(r.code, 'host-request', { kind: 'ask-unmute', by: me.name }, target.id);
    else if (action === 'ask-camera' && target) broadcast(r.code, 'host-request', { kind: 'ask-camera', by: me.name }, target.id);
    else if (action === 'camera-off' && target) { target.camera = false; broadcast(r.code, 'host-request', { kind: 'camera-off', by: me.name }, target.id); }
    else if (action === 'stop-share' && target) { target.sharing = false; broadcast(r.code, 'host-request', { kind: 'stop-share', by: me.name }, target.id); }
    else if (action === 'lower-hand' && target) target.hand = false;
    else if (action === 'lower-all-hands') { for (const p of r.participants.values()) p.hand = false; }
    else if (action === 'spotlight' && target) r.spotlightId = target.id;
    else if (action === 'spotlight-clear') r.spotlightId = null;
    else if (action === 'cohost' && target && !target.host) target.cohost = true;
    else if (action === 'uncohost' && target) target.cohost = false;
    else if (action === 'make-host' && target && target.id !== me.id) {
      me.host = false; me.cohost = true;
      target.host = true; target.cohost = false; target.waiting = false; r.hostId = target.id;
      if (r.image) r.image.by = target.id;
      broadcast(r.code, 'host-request', { kind: 'made-host', by: me.name }, target.id);
    }
    else if (action === 'rename') { const t = clean(req.body?.title, 80); if (!t) return res.status(400).json({ ok: false }); r.title = t; }
    else if (action === 'announce') r.announcement = cleanText(req.body?.text, 300);
    else if (action === 'clear-announce') r.announcement = '';
    else if (action === 'chat-mute') r.chatMuted = true;
    else if (action === 'chat-unmute') r.chatMuted = false;
    else if (action === 'clear-chat') r.chat = [];
    else if (action === 'share-on') r.allowShare = true;
    else if (action === 'share-off') {
      r.allowShare = false;
      for (const p of r.participants.values()) if (!p.host && !p.cohost && p.sharing) {
        p.sharing = false; broadcast(r.code, 'host-request', { kind: 'stop-share', by: me.name }, p.id);
      }
    }
    else if (action === 'reactions-on') r.allowReactions = true;
    else if (action === 'reactions-off') r.allowReactions = false;
    else if (action === 'timer') {
      const mins = Math.min(180, Math.max(0.1, Number(req.body?.minutes) || 5));
      r.timerEndsAt = Date.now() + mins * 60000;
      r.timerLabel = clean(req.body?.label, 60) || 'Timer';
    }
    else if (action === 'timer-clear') { r.timerEndsAt = null; r.timerLabel = ''; }
    else if (action === 'close-poll') {
      const poll = r.polls.find((p) => p.id === targetId);
      if (!poll) return res.status(404).json({ ok: false });
      poll.closed = true; broadcast(r.code, 'poll', { poll });
    }
    else if (action === 'remove' && target && target.id !== me.id && !target.host) {
      if (r.spotlightId === target.id) r.spotlightId = null;
      r.participants.delete(target.id);
      broadcast(r.code, 'removed', { pid: target.id }, target.id);
    } else if (action === 'end') {
      r.ended = true;
      broadcast(r.code, 'ended', { by: me.name });
      rooms.delete(r.code); hub.delete(r.code);
      return res.json({ ok: true, ended: true });
    } else return res.status(400).json({ ok: false, error: 'Unknown host action' });
    broadcast(r.code, 'meeting', { meeting: pubRoom(r) });
    res.json({ ok: true, meeting: pubRoom(r) });
  });

  app.post('/api/meetings/board', (req, res) => {
    const got = getMe(req, res); if (!got) return;
    const { r, me } = got;
    if (req.body?.clear) { if (!me.host && !me.cohost) return res.status(403).json({ ok: false, error: 'Host only' }); r.board = []; broadcast(r.code, 'board', { clear: true, from: me.id }); return res.json({ ok: true }); }
    const stroke = req.body?.stroke;
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length > 400) return res.status(400).json({ ok: false });
    const cleanStroke = { color: clean(stroke.color, 20) || '#22c55e', size: Math.min(24, Math.max(1, Number(stroke.size) || 4)),
      points: stroke.points.slice(0, 400).map((pt: any) => [Math.min(1, Math.max(0, Number(pt?.[0]) || 0)), Math.min(1, Math.max(0, Number(pt?.[1]) || 0))]) };
    r.board.push(cleanStroke); if (r.board.length > 400) r.board.splice(0, r.board.length - 400);
    broadcast(r.code, 'board', { stroke: cleanStroke, from: me.id });
    res.json({ ok: true });
  });
  app.post('/api/meetings/notes', (req, res) => {
    const got = getMe(req, res); if (!got) return;
    got.r.notes = cleanText(req.body?.notes, 20000);
    broadcast(got.r.code, 'notes', { notes: got.r.notes, from: got.me.id, name: got.me.name });
    res.json({ ok: true });
  });
  app.post('/api/meetings/summary', async (req, res) => {
    const x = getMe(req, res); if (!x) return;
    const lines = x.r.transcript.map((l) => `${l.name}: ${l.text}`).join('\n').slice(-12000);
    const chat = x.r.chat.map((m) => `${m.name}: ${m.text}`).join('\n').slice(-4000);
    if (!lines && !chat) return res.json({ ok: true, summary: 'אין עדיין תמלול או צ׳אט לסיכום. הפעל תמלול (CC) ודברו, ואז בקש סיכום שוב.' });
    try {
      const out = await callKeyedAiChain({
        messages: [{
          role: 'user',
          content: `Summarize this meeting in the language of the transcript. Include: short summary, decisions, action items with owners if mentioned.\n\nTRANSCRIPT:\n${lines}\n\nCHAT:\n${chat}`,
        }],
        maxTokens: 900, temperature: 0.3, purpose: 'fast', timeoutMs: 30000,
      });
      if (out.ok && out.text) return res.json({ ok: true, summary: out.text });
    } catch {}
    res.json({
      ok: true,
      summary: `סיכום מקומי (AI לא זמין כרגע):\n• ${x.r.transcript.length} שורות תמלול, ${x.r.chat.length} הודעות צ׳אט.\n• משתתפים: ${[...x.r.participants.values()].map((p) => p.name).join(', ')}\n\n${lines.slice(-1500)}`,
    });
  });

  app.get('/api/meetings/events', (req, res) => {
    const r = getRoom(req, res); if (!r) return;
    const pid = clean(req.query?.pid, 80);
    if (!r.participants.has(pid)) return res.status(403).json({ ok: false });
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const client: Client = { res, pid };
    if (!hub.has(r.code)) hub.set(r.code, new Set());
    hub.get(r.code)!.add(client);
    const meP = r.participants.get(pid);
    res.write(`event: hello\ndata: ${JSON.stringify({ meeting: pubRoom(r), image: meP?.waiting ? null : r.image })}\n\n`);
    const queued = pendingSignals.get(r.code + ':' + pid) || [];
    pendingSignals.delete(r.code + ':' + pid);
    for (const sig of queued) {
      try { res.write(`event: signal\ndata: ${JSON.stringify(sig)}\n\n`); } catch {}
    }
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
    req.on('close', () => { clearInterval(ping); hub.get(r.code)?.delete(client); });
  });
}
