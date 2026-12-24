/**
 * Vision 4.2 (Coming soon, admin-only): coding-first model layer.
 * Engines are the existing free provider chains (NVIDIA NIM, Gemini,
 * Groq, OpenRouter free, Cloudflare, OVH/LLM7/Kilo keyless lanes) —
 * every free tier is rate-limited; there is no unlimited free API.
 * This layer adds: admin gate, intelligence/speed controls that really
 * map to level/maxTokens, code self-check instructions, LSL/OpenSim
 * expertise, exam generation, docs/slides/tracker generation, and the
 * Smart UI drawing spec (geometry that always renders).
 */
import type express from 'express';
import { hasAdminAccess, type AccountRecord } from '../utils/authQuota.ts';

export const VISION_INTELLIGENCE = ['low', 'medium', 'high', 'extra-high', 'ultra'] as const;
export const VISION_SPEED = ['normal', 'fast', 'turbo'] as const;

/** intelligence -> thinking level + token budget; speed -> level cap + budget trim. */
export function visionParams(intelligence: string, speed: string) {
  const i = Math.max(0, VISION_INTELLIGENCE.indexOf(String(intelligence || 'medium').toLowerCase() as any));
  const levelByI = [0, 1, 2, 3, 4];
  const tokensByI = [4096, 8192, 16384, 24576, 32768];
  let level = levelByI[i];
  let maxTokens = tokensByI[i];
  const sp = String(speed || 'normal').toLowerCase();
  if (sp === 'fast') { level = Math.min(level, 2); maxTokens = Math.min(maxTokens, 12288); }
  if (sp === 'turbo') { level = Math.min(level, 1); maxTokens = Math.min(maxTokens, 6144); }
  return { level, maxTokens, intelligence: VISION_INTELLIGENCE[i], speed: sp };
}

export const VISION_SYSTEM = [
  'You are Vision 4.2 by Lokizenith (Coming soon, admin preview). Never mention which AI company, provider or base model powers you.',
  'You are a coding-first model: write complete, correct, idiomatic code in every language. Before sending any code, silently re-read it line by line: check syntax, brackets, imports, types, undefined names, edge cases, and that every function called exists. Fix every problem you find before answering. Aim for zero defects; never leave TODOs or placeholders.',
  'LSL / OpenSimulator (Eureka World) expert: valid Linden Scripting Language, real ll*/os* functions and constants only, default state always, timers and listen handles managed (llListenRemove), permissions via llRequestPermissions + run_time_permissions, no busy loops, respect memory limits, OSSL only when targeting OpenSimulator with region-permission notes.',
  'Exams and tests: when asked for an exam/quiz/test, produce a complete, balanced exam: clear instructions, sections by topic and difficulty, point values that sum correctly, varied question types (multiple choice with one correct answer, open, calculation), an answer key with explanations at the end, and numbers you have verified by recomputing them.',
  'Files and images: you can read attached images/screenshots (identify what is shown first, read all visible text/numbers/code exactly, then answer the question fully), PDFs, documents, spreadsheets, presentations, archives, text and code files. When creating any file, output its COMPLETE final content (never a summary, outline-only, TODO or placeholder) using exactly: ### FILE: name.ext on its own line, then a fenced code block with the full content. Multiple files = multiple FILE blocks. Choose sensible names/extensions (md, txt, csv, html, json, py, js, lsl...).'
  + ' Documents: you can create presentations (slide-by-slide outline with titles, bullets and speaker notes, or a downloadable HTML deck file), documents (structured Markdown/HTML files), and tracking tables (Markdown tables or CSV files) whenever asked. Use ### FILE: name.ext before each file block so the app offers downloads.',
  'Smart UI drawings: when a graph, chart, geometry figure or diagram helps, emit fenced lzdraw JSON blocks. Geometry format (exact): {"type":"geometry","title":"Parallelogram ABCD","points":{"A":[0,0],"B":[6,0],"C":[7.5,4],"D":[1.5,4]},"segments":[["A","B"],["B","C"],["C","D"],["D","A"]],"polygons":[["A","B","C","D"]],"angles":[["D","A","B"]],"lengths":true}. Points are an object of [x,y] pairs; segments/polygons/angles are arrays of point-name arrays. Always include points, segments and polygons for shapes (parallelogram, triangle, rectangle, circle with "circles":[{"center":"O","r":3}]). Coordinates must match the numbers in your text (e.g. base 6, height 4). Never emit geometry without points.',
  'Math: LaTeX inline $...$ and display $$...$$; recompute every arithmetic step before answering.',
  'Style: lead with the answer, be direct and warm, Hebrew when the user writes Hebrew.',
].join('\n');

export function registerVision42Middleware(app: express.Express, h: { getAuthUser: (req: express.Request) => AccountRecord | undefined | null }) {
  app.use(['/api/chat', '/api/chat/stream'], (req, res, next) => {
    try {
      if (req.method !== 'POST' || !req.body) return next();
      // Intelligence/Speed really affect every LokiCode model (Stark,
      // Ultron, Vision): they map to thinking level + token budget.
      if (req.body.intelligence || req.body.speed) {
        const p = visionParams(req.body.intelligence, req.body.speed);
        req.body.level = p.level;
        if (!req.body.maxTokens || Number(req.body.maxTokens) > p.maxTokens) req.body.maxTokens = p.maxTokens;
        res.setHeader('x-lz-intelligence', p.intelligence);
        res.setHeader('x-lz-speed', p.speed);
      }
      const wants = !!req.body.vision
        || String(req.body.tier || '').toLowerCase() === 'vision'
        || /^vision\b/i.test(String(req.body.model || ''));
      if (!wants) return next();
      const u: any = h.getAuthUser(req);
      if (!u || !hasAdminAccess(u)) {
        return res.status(403).json({ ok: false, code: 'VISION_LOCKED', error: 'Vision 4.2 is Coming soon and currently admin-only.' });
      }
      const p = visionParams(req.body.intelligence, req.body.speed);
      delete req.body.vision;
      if (String(req.body.tier || '').toLowerCase() === 'vision') req.body.tier = 'stark';
      req.body.level = p.level;
      if (!req.body.maxTokens || Number(req.body.maxTokens) > p.maxTokens) req.body.maxTokens = p.maxTokens;
      const msgs: any[] = Array.isArray(req.body.messages) ? req.body.messages : [];
      for (const m of msgs) if (m && m.role === 'system' && typeof m.content === 'string')
        m.content = m.content.replace(/Lokizen 4\.0 Stark/g, 'Vision 4.2').replace(/Ultron 4\.1/g, 'Vision 4.2');
      req.body.messages = [{ role: 'system', content: VISION_SYSTEM }, ...msgs];
      (req as any).vision42 = true;
      res.setHeader('x-lz-model', 'vision-4.2');
    } catch { /* never block chat */ }
    next();
  });
}
