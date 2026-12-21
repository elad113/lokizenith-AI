/**
 * Public, live Plans catalog (BUI-20). Benefits + limits come from the admin "Limits" settings
 * (tierLimits.ts); built-in plan rules (subscriptionPlans.ts) fill anything the admin left empty.
 *   GET /api/plans/catalog  -> JSON snapshot
 *   GET /api/plans/stream   -> SSE: pushes the snapshot immediately and on every admin change
 */
import type express from 'express';
import { LIMIT_METRICS, getTierLimits, onTierLimitsChange, limitFor, type LimitTier } from './tierLimits.ts';
import { PLAN_CONFIGS, PLAN_PRICES, type PlanTier } from '../utils/subscriptionPlans.ts';

/** Yearly billing is shown on the page but not purchasable until a yearly PayPal plan exists. */
const YEARLY_SAVINGS_PCT = 20;
const YEARLY_AVAILABLE = false;

const META: Record<PlanTier, { subtitle: string; intro: string; base: PlanTier | null }> = {
  free: { subtitle: 'Starter access to Lokizenith AI and the core tools.', intro: 'Get started', base: null },
  pro: { subtitle: 'Higher limits, animated customization and 5x more usage.', intro: 'Introducing Loki Pro', base: 'free' },
  ultimate: { subtitle: 'No limits, Ultra thinking, full Stark access and the AI Designer.', intro: 'Introducing Loki Ultimate', base: 'pro' },
};

const GROUP_ICON: Record<string, string> = { Tokens: 'zap', Chat: 'chat', Media: 'image', Build: 'code', 'Developer API': 'terminal', Games: 'game', Files: 'file' };
const METRIC_ICON: Record<string, string> = {
  imagesDay: 'image', videosDay: 'video', visionDay: 'eye', voiceDay: 'mic', searchesDay: 'search', starkDay: 'bolt', lokicodeDay: 'code',
  websiteGenDay: 'globe', apiCallsDay: 'terminal', apiTokensDay: 'terminal', chessDay: 'game', gamesDay: 'game', filesDay: 'file', maxFileMB: 'file',
  tokensDay: 'zap', tokensMonth: 'zap', messagesDay: 'chat', maxOutputTokens: 'text', maxPromptChars: 'text',
};

function fmt(n: number): string { return n.toLocaleString('en-US'); }
function perLabel(period: string): string { return period === 'month' ? 'month' : period === 'request' ? '' : 'day'; }

/** Built-in fallback when the admin set nothing for that metric. */
function builtIn(tier: PlanTier, id: string): { text: string; unlimited: boolean } | null {
  const c = PLAN_CONFIGS[tier];
  const hrs = (ms: number) => Math.round(ms / 3600000) + 'h';
  if (id === 'imagesDay') return c.dailyImagesLimit == null ? { text: 'Unlimited', unlimited: true } : { text: `${c.dailyImagesLimit} per ${hrs(c.dailyImagesResetMs)}`, unlimited: false };
  if (id === 'lokicodeDay') return c.lokiCodeLimit == null ? { text: 'Unlimited', unlimited: true } : { text: `${c.lokiCodeLimit} per ${hrs(c.lokiCodeResetMs)}`, unlimited: false };
  if (id === 'starkDay') return c.starkMessagesLimit == null ? { text: 'Unlimited', unlimited: true } : { text: `${c.starkMessagesLimit} per ${hrs(c.starkResetMs)}`, unlimited: false };
  if (id === 'filesDay') return c.attachmentsLimit == null ? { text: 'Unlimited', unlimited: true } : { text: `${c.attachmentsLimit} per ${hrs(c.attachmentsResetMs)}`, unlimited: false };
  if (id === 'tokensDay') return c.unlimitedTokens ? { text: 'Unlimited', unlimited: true } : { text: `${fmt(c.tokenLimitBase)} per 6h`, unlimited: false };
  return null;
}

function metricRow(tier: PlanTier, m: (typeof LIMIT_METRICS)[number]) {
  const admin = limitFor(tier as LimitTier, m.id);
  let label = m.label;
  let text: string; let unlimited = false; let source: 'admin' | 'default' | 'none';
  if (admin !== null) {
    source = 'admin';
    text = admin === 0 ? 'Not included' : m.period === 'request' ? `${fmt(admin)} ${m.unit.replace(' / answer', '')}` : `${fmt(admin)} / ${perLabel(m.period)}`;
    if (admin === 0) return { id: m.id, icon: METRIC_ICON[m.id] || GROUP_ICON[m.group] || 'check', label, value: text, locked: true, unlimited: false, source };
  } else {
    const b = builtIn(tier, m.id);
    if (b) { text = b.text; unlimited = b.unlimited; source = 'default'; label = label.replace(/ per (day|month)$/, ''); } else { text = 'No set limit'; unlimited = true; source = 'none'; }
  }
  return { id: m.id, icon: METRIC_ICON[m.id] || GROUP_ICON[m.group] || 'check', label, value: text, locked: false, unlimited, source };
}

export function buildPlansCatalog() {
  const cfg = getTierLimits();
  const plans = (['free', 'pro', 'ultimate'] as PlanTier[]).map((tier) => {
    const c = PLAN_CONFIGS[tier];
    const groups: Record<string, any[]> = {};
    for (const m of LIMIT_METRICS) { const r = metricRow(tier, m); if (r.source !== 'none') (groups[m.group] ||= []).push(r); } // unset limits stay hidden until an admin sets them
    const sections = Object.keys(groups).map((title) => ({ title: title === 'Tokens' ? 'Usage' : title, rows: groups[title] }));
    sections.push({
      title: 'Perks',
      rows: [
        { id: 'perkBg', icon: 'sparkle', label: 'Animated backgrounds', value: c.animatedBackgrounds ? 'Included' : 'Pro and above', locked: !c.animatedBackgrounds, unlimited: false, source: 'default' },
        { id: 'perkBanner', icon: 'video', label: 'Animated video banner (4s loop)', value: c.animatedVideoBanner ? 'Included' : 'Pro and above', locked: !c.animatedVideoBanner, unlimited: false, source: 'default' },
        { id: 'perkShare', icon: 'share', label: 'Shared chats per week', value: c.weeklySharesLimit == null ? 'Unlimited' : String(c.weeklySharesLimit), locked: false, unlimited: c.weeklySharesLimit == null, source: 'default' },
        { id: 'perkUltra', icon: 'bolt', label: 'Ultra thinking mode', value: c.ultraThinkingUnlocked ? 'Included' : 'Ultimate only', locked: !c.ultraThinkingUnlocked, unlimited: false, source: 'default' },
        { id: 'perkDesign', icon: 'palette', label: 'AI Design studio', value: c.aiDesignUnlocked ? 'Included' : 'Ultimate only', locked: !c.aiDesignUnlocked, unlimited: false, source: 'default' },
      ],
    });
    const monthly = PLAN_PRICES[tier];
    return {
      tier, name: c.name, tag: c.shortTag, subtitle: META[tier].subtitle, intro: META[tier].intro, baseName: META[tier].base ? PLAN_CONFIGS[META[tier].base as PlanTier].name : null,
      monthly,
      yearly: monthly > 0 ? { perMonth: Math.round(monthly * (1 - YEARLY_SAVINGS_PCT / 100) * 100) / 100, savingsPct: YEARLY_SAVINGS_PCT, total: Math.round(monthly * 12 * (1 - YEARLY_SAVINGS_PCT / 100) * 100) / 100, available: YEARLY_AVAILABLE } : null,
      sections,
    };
  });
  return { ok: true, enabled: cfg.enabled, updatedAt: cfg.updatedAt, generatedAt: Date.now(), plans };
}

export function registerPlansCatalog(app: express.Express) {
  app.get('/api/plans/catalog', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildPlansCatalog());
  });
  const clients = new Set<express.Response>();
  let pending: ReturnType<typeof setTimeout> | null = null;
  const push = () => {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      if (!clients.size) return;
      const data = `event: catalog\ndata: ${JSON.stringify(buildPlansCatalog())}\n\n`;
      for (const c of clients) { try { c.write(data); } catch {} }
    }, 120);
  };
  onTierLimitsChange(push);
  app.get('/api/plans/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write('retry: 3000\n\n');
    res.write(`event: catalog\ndata: ${JSON.stringify(buildPlansCatalog())}\n\n`);
    clients.add(res);
    const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch {} }, 25000);
    req.on('close', () => { clearInterval(hb); clients.delete(res); });
  });
}
