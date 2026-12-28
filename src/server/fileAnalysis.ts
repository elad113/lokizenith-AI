/**
 * BUI-33 — Fast file analysis.
 *  POST /api/files/extract  -> server-side parse (DOCX/XLSX/PPTX/ODF/ZIP/CSV/JSON/code), cached by SHA-256.
 *  POST /api/files/analyze  -> SSE answer about attached files/images:
 *     - hedged race across the fastest hosts for the request size (first token wins, losers are aborted)
 *     - images and scanned-PDF pages go to the fastest vision models (Groq Qwen 3.8 → Cerebras → OpenRouter VL → Gemini)
 *     - big documents go to long-context hosts; huge ones are split, read in parallel, then merged
 *     - answer cache by content hash, live status events, auto-continue for long answers
 */
import type express from 'express';
import crypto from 'crypto';
import {
  PROVIDER_CHAIN_SPECS,
  chainCooldowns,
  estimatePromptTokens,
  fitOutputTokens,
  getHotProviderSlots,
  streamKeyedAiChain,
  streamKeyedProviderOnce,
  type ChainCandidate,
  type ChainProviderId,
} from './aiKeyChain.ts';
import { GEMINI_CHAIN_IDS } from './geminiModels.ts';
import { isAvailable as healthAvailable } from './aiHealth.ts';
import { VISION_ROUTES, orientVisionDataUrl, tileVisionDataUrl, validateVisionAnswer, visionImageDims } from './visionFast.ts';
import { createActionStream, ACTION_SYSTEM } from './workAction.ts';
import { extractDataUrl, type ExtractedFile } from './fileExtract.ts';
import { buildLongFormDirective } from '../utils/fastChatRouting.ts';
import { buildAnswerLengthInstruction, consumeGuestQuota, getGuestQuota, normalizeAnswerLength } from '../utils/guestAndLength.ts';

type Route = { provider: ChainProviderId; model: string };

/** BUI-11: every Gemini route = Neon -> Hydrogen -> Argon -> Flash 3.8. */
const GEMINI_CHAIN_ROUTES: Route[] = GEMINI_CHAIN_IDS.map((model) => ({ provider: 'gemini', model }));

const SMALL_TEXT_ROUTES: Route[] = [
  { provider: 'groq', model: 'openai/gpt-oss-120b' },
  { provider: 'cerebras', model: 'qwen-3.8-27b' },
  { provider: 'groq', model: 'qwen/qwen3.8-27b' },
  { provider: 'cerebras', model: 'gpt-oss-120b' },
  ...GEMINI_CHAIN_ROUTES,
  { provider: 'openrouter', model: 'nvidia/nemotron-3.5-lightning:free' },
  { provider: 'nvidia', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
];
const LARGE_TEXT_ROUTES: Route[] = [
  { provider: 'cerebras', model: 'qwen-3.8-27b' },
  { provider: 'openrouter', model: 'nvidia/nemotron-3.5-lightning:free' },
  ...GEMINI_CHAIN_ROUTES,
  { provider: 'cerebras', model: 'gpt-oss-120b' },
  { provider: 'nvidia', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
  { provider: 'openrouter', model: 'openrouter/free' },
  ...GEMINI_CHAIN_ROUTES,
];
const MAP_ROUTES: Route[] = [
  { provider: 'cerebras', model: 'qwen-3.8-27b' },
  { provider: 'openrouter', model: 'nvidia/nemotron-3.5-lightning:free' },
  { provider: 'nvidia', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
  ...GEMINI_CHAIN_ROUTES,
  { provider: 'cerebras', model: 'gpt-oss-120b' },
];

/** Single-request token ceiling we send to the long-context hosts before switching to parallel chunk reading. */
const DIRECT_CONTEXT_TOKENS = 90_000;
const CHUNK_TOKENS = 38_000;

const extractCache = new Map<string, { at: number; file: ExtractedFile }>();
const answerCache = new Map<string, { at: number; text: string }>();
const CACHE_TTL = 30 * 60 * 1000;
function cacheGet<T extends { at: number }>(m: Map<string, T>, k: string): T | null {
  const v = m.get(k);
  if (!v) return null;
  if (Date.now() - v.at > CACHE_TTL) { m.delete(k); return null; }
  return v;
}
function cacheSet<T extends { at: number }>(m: Map<string, T>, k: string, v: T, max = 200) {
  m.set(k, v);
  if (m.size > max) m.delete(m.keys().next().value as string);
}

export function candidatesFor(routes: Route[], skip = new Set<string>(), perRoute = 0): ChainCandidate[] {
  const out: ChainCandidate[] = [];
  const seen = new Set<string>();
  for (const r of routes) {
    const spec = PROVIDER_CHAIN_SPECS.find((s) => s.id === r.provider);
    if (!spec) continue;
    const slots = getHotProviderSlots(r.provider).slice(0, perRoute > 0 ? perRoute : undefined);
    for (const slot of slots) {
      const key = `${slot.slotId}|${r.model}`;
      if (seen.has(key) || skip.has(key)) continue;
      if (!healthAvailable(r.provider, r.model, slot.slotId)) continue; // BUI-11 shared cooldown registry
      seen.add(key);
      out.push({ spec, slot, model: r.model });
    }
  }
  return out;
}

/**
 * Hedged race: launch the first candidate, then another every `hedgeMs` until one emits a token.
 * The first to stream wins and every other attempt is aborted. Failures launch the next one immediately.
 */
export async function hedgedStream(opts: {
  candidates: ChainCandidate[];
  messages: any[];
  systemInstruction: string;
  maxTokens: number;
  promptTokens: number;
  hedgeMs: number;
  maxParallel?: number;
  firstTokenTimeoutMs: number;
  totalTimeoutMs: number;
  onDelta: (d: string) => void;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; text: string; winner?: string; finishReason?: string; cutOff?: boolean }> {
  const queue = opts.candidates.filter((c) => fitOutputTokens(c.spec.id, c.model, opts.maxTokens, opts.promptTokens) > 0);
  if (!queue.length) return { ok: false, text: '' };
  let winner: string | null = null;
  let running = 0;
  const maxParallel = opts.maxParallel ?? 3;
  const ctls = new Map<string, AbortController>();
  return await new Promise((resolve) => {
    let settled = false;
    let hedgeTimer: NodeJS.Timeout | null = null;
    const finish = (r: { ok: boolean; text: string; winner?: string; finishReason?: string; cutOff?: boolean }) => {
      if (settled) return;
      settled = true;
      if (hedgeTimer) clearTimeout(hedgeTimer);
      for (const [id, c] of ctls) if (id !== winner) c.abort();
      resolve(r);
    };
    if (opts.signal) opts.signal.addEventListener('abort', () => { for (const c of ctls.values()) c.abort(); finish({ ok: false, text: '' }); }, { once: true });
    const launchNext = () => {
      if (settled || winner) return;
      const cand = queue.shift();
      if (!cand) {
        if (running === 0) finish({ ok: false, text: '' });
        return;
      }
      const id = `${cand.slot.slotId}|${cand.model}`;
      const ctl = new AbortController();
      ctls.set(id, ctl);
      running++;
      const fitted = fitOutputTokens(cand.spec.id, cand.model, opts.maxTokens, opts.promptTokens);
      streamKeyedProviderOnce({
        candidate: cand,
        modelOverride: cand.model,
        messages: opts.messages,
        systemInstruction: opts.systemInstruction,
        maxTokens: opts.maxTokens,
        exactMaxTokens: fitted,
        temperature: 0.2,
        firstTokenTimeoutMs: opts.firstTokenTimeoutMs,
        totalTimeoutMs: opts.totalTimeoutMs,
        signal: ctl.signal,
        onDelta: (d) => {
          if (winner && winner !== id) { ctl.abort(); return; }
          if (!winner) {
            winner = id;
            for (const [oid, c] of ctls) if (oid !== id) c.abort();
          }
          opts.onDelta(d);
        },
      }).then((res) => {
        running--;
        if (winner === id) {
          finish({ ok: true, text: res.text, winner: id, finishReason: res.finishReason, cutOff: res.cutOff });
          return;
        }
        if (!winner && !res.ok && !ctl.signal.aborted) {
          const st = Number(res.status || 0);
          // 4xx: skip this host immediately (401/402/403/429 cool the key; 400/404 just mean wrong model).
          if (st === 402 || st === 401 || st === 403 || st === 429) chainCooldowns.coolForHttpStatus(cand.slot.slotId, st, res.retryAfter);
          if (running < maxParallel) launchNext();
        }
        if (!winner && running === 0 && !queue.length) finish({ ok: false, text: '' });
      }).catch(() => {
        running--;
        if (!winner && running < maxParallel) launchNext();
        if (!winner && running === 0 && !queue.length) finish({ ok: false, text: '' });
      });
      if (hedgeTimer) clearTimeout(hedgeTimer);
      hedgeTimer = setTimeout(() => { if (!winner && running < maxParallel) launchNext(); }, Math.max(0, opts.hedgeMs));
    };
    launchNext();
    if ((opts.hedgeMs || 0) <= 0 && maxParallel >= 2) launchNext();
  });
}

const FILE_RULES = `FILE ANALYSIS MODE — you are reading files the user attached (their extracted text, tables and/or page images are below).
Rules:
1. First sentence = the direct answer to the user's question. No preamble like "Based on the document".
2. Use only what is in the files for facts about them. Quote exact numbers, names and dates. Point to where it is when known (e.g. "p. 12", "Sheet Sales, row South", "Slide 3", "line 40").
3. If the files do not contain the answer, say so plainly in one line, then give the closest relevant info. Never invent content.
4. Keep tables as Markdown tables. Do calculations step by step and show the result.
5. Reply in the language of the user's question (Hebrew question → fluent Hebrew answer).
6. Math: use LaTeX ($...$ or $$...$$, it is rendered) only for real formulas and equations. Write ordinary numbers, totals and money as plain text (e.g. 154,300 or ₪4.7M or 1,287.00 USD) — never wrap plain numbers or currency in $...$, and never use {,} separators. Never leave raw \\[ \\] blocks.
7. Code files: name the language, explain what it does, and show fixes as complete code blocks.
8. Several files: label each by file name, then combine or compare when the question needs it.
9. No question given → structured summary: what the file is, key points, key numbers/table, notable issues or action items.`;

const DETAIL_RULES = `IMAGE DETAIL MODE — the attached image(s) include a full overview plus overlapping zoom tiles of the same image (in reading order). Use the tiles for small details and the overview for context; do not treat tiles as separate images.
- Read ALL visible text exactly, including tiny labels, footnotes, watermarks, axis labels, legends, button text, code and error messages. Quote numbers digit-for-digit; never round or guess a digit.
- Note small details: icons, badges, ticks, colors, positions (top-left/center/bottom-right), counts of repeated items, and anything unusual or out of place.
- If a character or digit is not fully legible, mark it with [?] instead of inventing it, and say what is uncertain.
- Structure: direct answer first, then "Details found" with exact text/numbers, then anything uncertain.`;

const HEBREW_IMAGE_RULES = `HEBREW IN IMAGES: Hebrew reads right-to-left. Transcribe line by line in correct RTL order, keep numbers/dates/Latin words in place, and check each word against context (names, places, dates). If a word is uncertain mark it [?] instead of guessing a fluent-sounding word. Never invent text that is not visible.`;

const INTENT_RULES = `UNDERSTANDING THE REQUEST: infer the user's real goal, context and implied requirements from the question and attachments. Answer the goal, not just the literal words. Silently check your answer against every part of the request before sending; if a part is missing, add it. Ask a clarifying question only when answering without it would likely be wrong or harmful; otherwise state your assumption in one short line and proceed.`;

function langHint(q: string): string {
  return /[\u0590-\u05FF]/.test(q) ? '\nThe user wrote in Hebrew: answer in Hebrew.' : /[\u0600-\u06FF]/.test(q) ? '\nThe user wrote in Arabic: answer in Arabic.' : '';
}

function chunkText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(text.length, i + maxChars);
    if (end < text.length) {
      const pageBreak = text.lastIndexOf('\n--- page ', end);
      const para = text.lastIndexOf('\n\n', end);
      const cut = pageBreak > i + maxChars * 0.6 ? pageBreak : para > i + maxChars * 0.6 ? para : end;
      end = cut;
    }
    out.push(text.slice(i, end));
    i = end;
  }
  return out;
}

export function registerFileAnalysisRoutes(
  app: express.Express,
  deps: { getAuthUser: (req: express.Request) => any; getGuestIdentityKey: (req: express.Request) => string; aiDirective?: () => string }
) {
  app.post('/api/files/extract', (req, res) => {
    try {
      const files = Array.isArray(req.body?.files) ? req.body.files.slice(0, 16) : [{ name: req.body?.name, mime: req.body?.mime, dataUrl: req.body?.dataUrl }];
      const out = files.map((f: any) => {
        const name = String(f?.name || 'file').slice(0, 200);
        const dataUrl = String(f?.dataUrl || '');
        if (!dataUrl) return { name, ok: false, error: 'Missing file data' };
        const key = crypto.createHash('sha256').update(dataUrl).digest('hex');
        const hit = cacheGet(extractCache, key);
        const file = hit ? hit.file : extractDataUrl(name, String(f?.mime || ''), dataUrl);
        if (!hit) cacheSet(extractCache, key, { at: Date.now(), file }, 300);
        return { ok: !!file.text, cached: !!hit, ...file, name };
      });
      res.json({ ok: true, files: out });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message || 'Extract failed' });
    }
  });

  app.post('/api/files/analyze', async (req, res) => {
    const t0 = Date.now();
    const user = deps.getAuthUser(req);
    if (!user) {
      const gKey = deps.getGuestIdentityKey(req);
      if (getGuestQuota(gKey).remaining <= 0) {
        return res.status(403).json({ code: 'GUEST_LIMIT_REACHED', error: 'You have used your 7,500 free guest tokens. Sign up free for 25,000 tokens every 6 hours.' });
      }
      consumeGuestQuota(gKey, 350);
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    const send = (obj: any) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`); };
    const actionStream = createActionStream({ enabled: true, initial: 'Reading your files', send });
    res.on('close', () => actionStream.stop());
    const status = (s: string) => { actionStream.report(s); send({ status: s, action: s, t: Date.now() - t0 }); };
    const progress = (stage: string, pct: number) => send({ progress: { stage, pct, ms: Date.now() - t0 } });
    const hb = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 5000);
    let full = ''; let firstTokenMs = 0;
    const delta = (raw: string) => { const d = actionStream.push(raw); if (!d) return; if (!firstTokenMs) firstTokenMs = Date.now() - t0; full += d; send({ delta: d }); };
    try {
      const body = req.body || {};
      const question = String(body.question || '').slice(0, 20_000).trim();
      const lengthId = normalizeAnswerLength(body.answerLength);
      const maxTokens = ({ short: 600, medium: 1800, detailed: 16384, long: 32768 } as any)[lengthId] || 1800;
      const filesIn: any[] = Array.isArray(body.files) ? body.files.slice(0, 64) : [];
      const imagesIn: any[] = Array.isArray(body.images) ? body.images.slice(0, 48) : [];
      const history: any[] = Array.isArray(body.history) ? body.history.slice(-8) : [];
      const clientSys = String(body.system || '').slice(0, 7000);

      // 1. Parse anything the browser could not (in parallel).
      const files: Array<ExtractedFile & { pageImages?: string[]; pagesMeta?: string }> = await Promise.all(
        filesIn.map(async (f) => {
          const name = String(f?.name || 'file').slice(0, 200);
          let text = String(f?.text || '');
          let kindLabel = String(f?.kindLabel || '');
          let hash = String(f?.hash || '');
          if (!text && f?.dataUrl) {
            const key = crypto.createHash('sha256').update(String(f.dataUrl)).digest('hex');
            const hit = cacheGet(extractCache, key);
            const ex = hit ? hit.file : extractDataUrl(name, String(f?.mime || ''), String(f.dataUrl));
            if (!hit) cacheSet(extractCache, key, { at: Date.now(), file: ex }, 300);
            text = ex.text; kindLabel = ex.kindLabel; hash = ex.hash;
          }
          if (!hash) hash = crypto.createHash('sha256').update(text).digest('hex');
          const pageImages = (Array.isArray(f?.pageImages) ? f.pageImages : []).filter((u: any) => /^data:image\//.test(String(u))).slice(0, 10);
          return { name, text, kindLabel: kindLabel || 'file', hash, ms: 0, pages: Number(f?.pages) || undefined, language: f?.language, pageImages };
        })
      );
      const rawImages: string[] = [
        ...imagesIn.map((im) => String(im?.dataUrl || im?.url || im || '')).filter((u) => /^data:image\//.test(u)),
        ...files.flatMap((f) => f.pageImages || []),
      ].slice(0, 48);
      progress('Preparing images', 15);
      const detailWanted = /detail|small|tiny|read|ocr|text|number|exact|zoom|פרט|קטן|טקסט|מספר|מדויק|קרא|תמלל/i.test(question) || rawImages.length === 1;
      const orientedImgs = await Promise.all(rawImages.map((u, i) => orientVisionDataUrl(u, 1600, i < 2)));
      const earlyOcr = orientedImgs.map((o) => o.ocr).filter((t) => t.length > 60).join('\n---\n');
      if (earlyOcr) delta((/[\u0590-\u05FF]/.test(question) ? 'קריאת טקסט ראשונית מהתמונה:\n\n' : 'Initial text read from the image:\n\n') + earlyOcr.slice(0, 3000) + '\n\n---\n\n');
      const tileUrls = detailWanted && orientedImgs.length
        ? (await Promise.all(orientedImgs.slice(0, 2).map((o) => tileVisionDataUrl(o.url, true)))).flat()
        : [];
      const overviewUrls = orientedImgs.map((o) => o.url);
      let ocrText = orientedImgs.map((o) => o.ocr).filter((t) => t.length > 30).join('\n---\n');
      const ocrPromise = Promise.resolve(ocrText);
      const rotations = orientedImgs.map((o) => o.rotation).filter(Boolean);
      if (rotations.length) progress(`Straightened rotated photo (${rotations.join(',')}°)`, 25);
      const imageUrls: string[] = [...overviewUrls, ...tileUrls].slice(0, 64);
      const tileCount = Math.max(0, imageUrls.length - overviewUrls.length);
      if (tileCount) progress(`Zooming into ${tileCount} detail tiles`, 35);
      const nFiles = files.length + imagesIn.length;
      if (nFiles) status(`Reading ${nFiles} file${nFiles > 1 ? 's' : ''}${files.some((f) => f.pageImages?.length) ? ' · scanning pages (OCR)' : ''}`);

      // 2. Cache.
      const ckey = crypto.createHash('sha256').update(JSON.stringify([question, lengthId, files.map((f) => f.hash), imageUrls.map((u) => crypto.createHash('sha1').update(u).digest('hex')), history.slice(-2).map((h) => String(h?.content || '').slice(0, 400))])).digest('hex');
      const cached = cacheGet(answerCache, ckey);
      if (cached) {
        status('Instant answer (same file & question as before)');
        const parts = cached.text.match(/[\s\S]{1,160}/g) || [];
        for (const p of parts) delta(p);
        send({ meta: { cached: true, ms: Date.now() - t0 } });
        return;
      }

      // 3. Build the document context.
      const docBlocks = files
        .filter((f) => f.text && f.text.trim())
        .map((f, i) => {
          const meta = [f.kindLabel, f.pages ? `${f.pages} pages` : '', f.language ? `language: ${f.language}` : ''].filter(Boolean).join(' · ');
          return `<<<FILE ${i + 1}: ${f.name}${meta ? ` (${meta})` : ''}>>>\n${f.text}\n<<<END FILE ${i + 1}>>>`;
        });
      let docText = docBlocks.join('\n\n');
      const ocrBlock = ocrText ? `OCR GROUND TRUTH (machine-read from the upright image; verify against the image, correct OCR errors from context, never contradict clear OCR text with invented text):\n"""\n${ocrText.slice(0, 5000)}\n"""` : '';
      const sys = [clientSys, ACTION_SYSTEM, FILE_RULES, INTENT_RULES, imageUrls.length ? HEBREW_IMAGE_RULES : '', ocrBlock, tileCount ? DETAIL_RULES : '', buildAnswerLengthInstruction(lengthId) + buildLongFormDirective(lengthId, question), deps.aiDirective?.() || ''].filter(Boolean).join('\n\n') + langHint(question);
      const userQ = question || 'Analyze the attached file(s) and give a clear structured summary.';
      const histMsgs = history
        .filter((h) => h && (h.role === 'user' || h.role === 'assistant'))
        .map((h) => ({ role: h.role, content: String(h.content || '').slice(0, 3000) }));

      // 4. Huge documents: read chunks in parallel, keep only what matters for the question, then answer.
      let docTokens = Math.ceil(docText.length / 3.6);
      if (docTokens > DIRECT_CONTEXT_TOKENS) {
        const chunks = chunkText(docText, CHUNK_TOKENS * 3.6);
        status(`Large file (${Math.round(docText.length / 1000)}k chars) · reading ${chunks.length} parts in parallel`);
        const mapSys = 'You extract information from one part of a larger document. Output dense notes in the document\'s language: every fact, number, name, date, table row and quote that could help answer the question (keep page markers like "--- page 12 ---" as "(p. 12)"), plus a 3-line summary of the part. If nothing in this part is relevant to the question, output the 3-line summary only. No preamble.';
        let doneParts = 0;
        const notes: string[] = new Array(chunks.length).fill('');
        const routesRot = MAP_ROUTES;
        const runPart = async (idx: number) => {
          const rotated = [...routesRot.slice(idx % routesRot.length), ...routesRot.slice(0, idx % routesRot.length)];
          const msgs = [{ role: 'user', content: `Question: ${userQ}\n\nDocument part ${idx + 1} of ${chunks.length}:\n"""\n${chunks[idx]}\n"""` }];
          let txt = '';
          const r = await hedgedStream({
            candidates: candidatesFor(rotated),
            messages: msgs,
            systemInstruction: mapSys,
            maxTokens: 1800,
            promptTokens: estimatePromptTokens(msgs, mapSys),
            hedgeMs: 2500,
            maxParallel: 2,
            firstTokenTimeoutMs: 9000,
            totalTimeoutMs: 45_000,
            onDelta: (d) => { txt += d; },
            signal: abort.signal,
          });
          notes[idx] = r.ok ? txt : chunks[idx].slice(0, 6000);
          doneParts++;
          status(`Read part ${doneParts}/${chunks.length}`);
        };
        const CONC = 4;
        let next = 0;
        await Promise.all(new Array(Math.min(CONC, chunks.length)).fill(0).map(async () => { while (next < chunks.length) { const i = next++; await runPart(i); } }));
        docText = `The document was too large to read at once, so it was read in ${chunks.length} parts. Notes per part (in order):\n\n` + notes.map((n, i) => `### Part ${i + 1}/${chunks.length}\n${n}`).join('\n\n');
        docTokens = Math.ceil(docText.length / 3.6);
      }

      // 5. Answer (streamed).
      const userText = `${userQ}\n\n${docText ? `ATTACHED FILES:\n${docText}` : ''}${imageUrls.length ? `\n\n[${imageUrls.length} image(s) attached${files.some((f) => f.pageImages?.length) ? ' — includes rendered pages of scanned PDFs; read their text carefully (OCR)' : ''}]` : ''}`;
      const userMsg = imageUrls.length
        ? { role: 'user', content: [{ type: 'text', text: userText }, ...imageUrls.map((url) => ({ type: 'image_url', image_url: { url } }))] }
        : { role: 'user', content: userText };
      const messages = [...histMsgs, userMsg];
      const promptTokens = estimatePromptTokens(messages, sys);
      const routes = imageUrls.length ? VISION_ROUTES : promptTokens <= 6500 ? SMALL_TEXT_ROUTES : LARGE_TEXT_ROUTES;
      progress(imageUrls.length ? 'Analyzing image details' : 'Analyzing', 55);
      status(imageUrls.length ? 'Looking at the images' : promptTokens > 6500 ? `Analyzing ${Math.round(promptTokens / 1000)}k tokens` : 'Analyzing');
      const longMode = lengthId === 'detailed' || lengthId === 'long';
      // First useful text fast: upright OCR streams immediately, model answer is
      // buffered + validated against it before release (accuracy not traded for speed).
      const hebrewQ = /[\u0590-\u05FF]/.test(question);
      let ocrStreamed = !!earlyOcr;
      if (imageUrls.length) {
        void ocrPromise.then((t) => {
          if (t.length > 60 && !ocrStreamed && !res.writableEnded) {
            ocrStreamed = true;
            delta((hebrewQ ? 'קריאת טקסט ראשונית מהתמונה:\n\n' : 'Initial text read from the image:\n\n') + t.slice(0, 3000) + '\n\n---\n\n');
            progress('Text read, verifying details', 70);
          }
        });
      }
      let modelBuf = '';
      const collect = (d: string) => { modelBuf += d; };
      const raced = await hedgedStream({
        candidates: candidatesFor(routes, new Set(), imageUrls.length ? 1 : 0),
        messages,
        systemInstruction: sys,
        maxTokens,
        promptTokens,
        hedgeMs: imageUrls.length ? 700 : promptTokens > 6500 ? 1800 : 1100, // Google vision gets a head start; fallback hedges in after 2s
        maxParallel: imageUrls.length ? 6 : 3,
        firstTokenTimeoutMs: imageUrls.length ? 2500 : promptTokens > 6500 ? 12_000 : 6000,
        totalTimeoutMs: imageUrls.length ? 25_000 : longMode ? 150_000 : 60_000,
        onDelta: imageUrls.length ? collect : delta,
        signal: abort.signal,
      });
      let winner = raced.winner || '';
      if (imageUrls.length) {
        await ocrPromise;
        let verdict = validateVisionAnswer(modelBuf, ocrText, question);
        for (let round = 0; round < 1 && (!raced.ok || !verdict.ok) && !abort.signal.aborted && Date.now() - t0 < 35_000; round++) {
          status(round ? `Vision providers busy, retrying (round ${round + 1})` : 'Verifying with another vision model');
          if (round) await new Promise((r) => setTimeout(r, 500));
          const retryBuf: string[] = [];
          const retry = await hedgedStream({
            candidates: candidatesFor(routes, new Set(winner ? [winner] : []), 1),
            messages,
            systemInstruction: sys + '\n\nA previous answer was rejected as inaccurate. Read the upright image exactly; do not invent text. OCR GROUND TRUTH:\n' + ocrText.slice(0, 5000),
            maxTokens,
            promptTokens,
            hedgeMs: 500,
            maxParallel: 6,
            firstTokenTimeoutMs: 2000,
            totalTimeoutMs: 20_000,
            onDelta: (d) => retryBuf.push(d),
            signal: abort.signal,
          });
          const retryText = retryBuf.join('');
          const retryVerdict = validateVisionAnswer(retryText, ocrText, question);
          if (retry.ok && (retryVerdict.ok || retryVerdict.overlap > verdict.overlap)) {
            modelBuf = retryText; winner = retry.winner || winner; verdict = retryVerdict;
          }
          if (verdict.ok) break;
        }
        if (modelBuf.trim() && verdict.ok) delta(modelBuf);
        else if (modelBuf.trim() && !ocrText) delta(modelBuf);
        else if (!full.trim()) {
          // Never fall back to a text-only model for images (it invents). Vision chain with the image, else honest busy.
          const r = Date.now() - t0 < 40_000 ? await streamKeyedAiChain({ messages, systemInstruction: sys, maxTokens, purpose: 'vision', firstTokenTimeoutMs: 2500, totalTimeoutMs: 15_000, onDelta: delta, signal: abort.signal }) : { providerId: '', model: '' } as any;
          winner = r.providerId ? `${r.providerId}|${r.model || ''}` : winner;
        }
      } else if (!raced.ok && !full) {
        status('Switching to backup AI');
        const textOnly = [...histMsgs, { role: 'user', content: userText }];
        const r = await streamKeyedAiChain({ messages: textOnly, systemInstruction: sys, maxTokens, purpose: 'quality', longForm: longMode, firstTokenTimeoutMs: 9000, totalTimeoutMs: 90_000, onDelta: delta, signal: abort.signal, autoContinueRounds: longMode ? 3 : 0, fastReserve: true });
        winner = r.providerId ? `${r.providerId}|${r.model || ''}` : winner;
      }
      if (raced.ok && (/^(length|max_tokens|MAX_TOKENS)$/.test(String(raced.finishReason || '')) || raced.cutOff) && !abort.signal.aborted && full.trim()) {
        for (let round = 0; round < (longMode ? 4 : 1); round++) {
          const cont = [...histMsgs, userMsg, { role: 'assistant', content: full }, { role: 'user', content: 'Continue exactly where you stopped. Do not repeat anything, no preamble. Finish the answer completely.' }];
          const r = await streamKeyedAiChain({ messages: cont, systemInstruction: sys, maxTokens, purpose: imageUrls.length ? 'vision' : 'quality', longForm: true, firstTokenTimeoutMs: 9000, totalTimeoutMs: 120_000, onDelta: delta, signal: abort.signal });
          if (!r.ok || !/^(length|max_tokens|MAX_TOKENS)$/.test(String(r.finishReason || ''))) break;
        }
      }
      if (!full.trim()) {
        delta(/[\u0590-\u05FF]/.test(question) ? 'כל שירותי ה-AI עמוסים כרגע. נסה שוב בעוד רגע.' : 'All AI services are busy right now. Please try again in a moment.');
      } else {
        cacheSet(answerCache, ckey, { at: Date.now(), text: full }, 150);
      }
      progress('Done', 100);
      send({ meta: { ms: Date.now() - t0, firstTokenMs, provider: winner.split('|')[0], model: winner.split('|')[1] || '', promptTokens, tiles: tileCount, images: overviewUrls.length, rotations, ocrChars: ocrText.length } });
    } catch (e: any) {
      if (!full) delta(`Could not analyze the file right now (${e?.message || 'error'}).`);
    } finally {
      clearInterval(hb); actionStream.stop();
      if (!res.writableEnded) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
    }
  });
}
