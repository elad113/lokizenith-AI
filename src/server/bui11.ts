/** BUI-11 wiring (2026-11-26): knowledge injection, knowledge updates admin, AI providers admin, AI 3D generator. */
import type express from 'express';
import type { AccountRecord } from '../utils/authQuota.ts';
import { accuracyMiddleware } from './accuracy57.ts';
import { initKnowledge, knowledgeInjectionMiddleware, registerKnowledgeRoutes } from './currentKnowledge.ts';
import { registerAiProvidersAdmin } from './aiProvidersAdmin.ts';
import { registerModel3dAiRoutes } from './model3dAi.ts';
import { registerInlineImages } from './inlineImages.ts';

export function registerBui11(app: express.Express, h: { getAuthUser: (req: express.Request) => AccountRecord | undefined | null }) {
  void initKnowledge();
  app.use(accuracyMiddleware()); // BUI-57: term resolution, corrections, capped Google grounding
  app.use(knowledgeInjectionMiddleware());
  registerKnowledgeRoutes(app, h.getAuthUser);
  registerAiProvidersAdmin(app, h.getAuthUser);
  registerModel3dAiRoutes(app);
  registerInlineImages(app); // BUI-15
}
