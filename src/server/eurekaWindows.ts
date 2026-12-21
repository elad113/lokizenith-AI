/** Owner-only attachment to a separately provisioned EurekaWorld Windows app gateway.
 * This is not a generic desktop agent. Never accept a client-provided URL, window,
 * shell command, account credentials, or remote session identifier. */
import crypto from 'node:crypto';
import type express from 'express';
import { sanitizeAccount, type AccountRecord } from '../utils/authQuota.ts';

function origin(value: string | undefined) {
  try {
    const u = new URL(value || '');
    if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash) return '';
    return u.origin;
  } catch { return ''; }
}

const PROVIDERS = [
  { id: 'vdeskworks', label: 'vDeskWorks', env: 'VDESKWORKS' },
  { id: 'thinkmay', label: 'Thinkmay', env: 'THINKMAY' },
  { id: 'apponfly', label: 'AppOnFly', env: 'APPONFLY' },
  { id: 'concero', label: 'Concero', env: 'CONCERO' },
  { id: 'windows-pc', label: 'Spare Windows PC', env: 'WINDOWS_PC' },
  { id: 'google-cloud', label: 'Google Cloud', env: 'GOOGLE_CLOUD' },
  { id: 'azure', label: 'Microsoft Azure', env: 'AZURE' },
  { id: 'aws', label: 'Amazon Web Services', env: 'AWS' },
] as const;
type Provider = typeof PROVIDERS[number];
type Caller = {userId: string; token: string};
type ProviderConfig = {provider: Provider; broker: string; stream: string; token: string};

function rawConfig(provider: Provider): ProviderConfig | null {
  const prefix = 'EW_WINDOWS_' + provider.env + '_';
  const read = (name: string) => process.env[prefix + name] ??
    (provider.id === 'windows-pc' ? process.env['EW_WINDOWS_' + name] : undefined);
  const broker = origin(read('BROKER_ORIGIN'));
  const stream = origin(read('STREAM_ORIGIN'));
  const site = origin(process.env.APP_URL) || 'https://lokizenith.com';
  const token = read('BROKER_TOKEN')?.trim() || '';
  if (!broker || !stream || broker === stream || stream === site || broker === site ||
      ['lokizenith.com','www.lokizenith.com'].some(host => new URL(stream).hostname === host) || token.length < 32) return null;
  return { provider, broker, stream, token };
}


function configs() {
  const all = PROVIDERS.map(rawConfig).filter((c): c is ProviderConfig => c !== null);
  // Do not let two supplier entries alias the same host or reuse the broker credential.
  const unique = all.filter(c => !all.some(d => c !== d &&
    (d.broker === c.broker || d.stream === c.stream || d.broker === c.stream || d.stream === c.broker || d.token === c.token)));
  return new Map(unique.map(c => [c.provider.id, c] as const));
}

export function parseEurekaWindowCommand(input: unknown) {
  const text = typeof input === 'string' ? input.trim().replace(/[.!?]$/, '') : '';
  if (text.length > 100) return null;
  if (/^(?:show|look around|refresh)(?: the (?:app|viewer|preview))?$/i.test(text)) return { action: 'observe' } as const;
  const walk = text.match(/^(?:walk|move) (forward|backward)(?: ([1-5]) (?:meters?|m))?$/i);
  if (walk) return { action: 'move', direction: walk[1].toLowerCase(), meters: Number(walk[2] || 1) } as const;
  const turn = text.match(/^turn (left|right)(?: (45|90)(?: degrees)?)?$/i);
  if (turn) return { action: 'turn', direction: turn[1].toLowerCase(), degrees: Number(turn[2] || 45) } as const;
  if (/^(?:stop|stop moving)$/i.test(text)) return { action: 'stop' } as const;
  return null;
}

export function registerEurekaWindowsRoutes(app: express.Express, helpers: { getAuthUser: (req: express.Request) => AccountRecord | undefined | null }) {
  function owner(req: express.Request, res: express.Response) {
    res.set('Cache-Control', 'no-store');
    // Require an explicit session header; browser cross-site forms cannot supply it.
    const token = req.get('x-lz-token')?.trim();
    if (!token || req.get('authorization')) {
      res.status(401).json({error: 'Sign in with the verified owner account to use the Windows Workspace.'});
      return null;
    }
    const user = helpers.getAuthUser(req);
    if (!user || sanitizeAccount(user).ownerGoogleAdmin !== true) {
      res.status(user ? 403 : 401).json({error: 'Sign in with the verified owner account to use the Windows Workspace.'});
      return null;
    }
    return {userId: user.id, token};
  }
  function selectedProvider(req: express.Request, res: express.Response) {
    const id: unknown = req.body?.provider;
    const provider = PROVIDERS.find(p => p.id === id);
    if (!provider) { res.status(400).json({error: 'Choose a Windows Workspace provider from the list.'}); return null; }
    const settings = configs().get(provider.id);
    if (!settings) { res.status(503).json({error: provider.label + ' is not configured for Windows Workspace.'}); return null; }
    return settings;
  }
  app.get('/api/eureka/windows/providers', (req, res) => {
    if (!owner(req, res)) return;
    const available = configs();
    return res.json({providers: PROVIDERS.map(p => ({id: p.id, label: p.label, configured: available.has(p.id)}))});
  });
  function principal(settings: ProviderConfig, caller: Caller) {
    // Pairwise identifier scoped to the signed-in Loki session and the chosen provider.
    // Never put the Loki session token itself in a broker request or browser stream URL.
    return crypto.createHmac('sha256', settings.token)
      .update(JSON.stringify(['lz-ew-windows-v2', settings.provider.id, caller.userId, caller.token]))
      .digest('hex');
  }
  async function invoke(settings: ProviderConfig, operation: 'open' | 'act' | 'close', user: Caller, command?: NonNullable<ReturnType<typeof parseEurekaWindowCommand>>) {
    const r = await fetch(settings.broker + '/v1/eureka/' + operation, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: 'Bearer ' + settings.token, 'content-type': 'application/json' },
      body: JSON.stringify({ principal: principal(settings, user), provider: settings.provider.id, app: 'EurekaWorld', ...(command ? { command } : {}) }),
      signal: AbortSignal.timeout(operation === 'open' ? 45_000 : 10_000),
    });
    if (!r.ok) throw new Error('Eureka gateway unavailable');
    return operation === 'close' ? {} : await r.json();
  }
  app.post('/api/eureka/windows/open', async (req, res) => {
    const user = owner(req, res); if (!user) return;
    const settings = selectedProvider(req, res); if (!settings) return;
    try {
      const data = await invoke(settings, 'open', user);
      const u = new URL(typeof data.previewUrl === 'string' ? data.previewUrl : '');
      const now = Date.now();
      if (u.origin !== settings.stream || u.username || u.password || u.hash ||
          !/^\/eureka\/viewer(?:\/[A-Za-z0-9_-]+)?$/.test(u.pathname) ||
          !Number.isFinite(data.expiresAt) || data.expiresAt <= now || data.expiresAt > now+120_000) throw new Error('Invalid preview');
      return res.json({ok: true, previewUrl: u.href});
    } catch { return res.status(502).json({error: 'The Windows EurekaWorld host did not return a valid preview.'}); }
  });
  app.post('/api/eureka/windows/act', async (req, res) => {
    const user = owner(req, res); if (!user) return;
    const settings = selectedProvider(req, res); if (!settings) return;
    const command = parseEurekaWindowCommand(req.body?.prompt);
    if (!command) return res.status(400).json({error: 'Try “look around”, “walk forward 2 meters”, “turn left 90 degrees”, or “stop”. Other actions are not enabled yet.'});
    try {
      const data = await invoke(settings, 'act', user, command);
      if (data.ok !== true) throw new Error('Action not verified');
      return res.json({ok: true, message: typeof data.message === 'string' ? data.message.slice(0, 240) : 'EurekaWorld confirmed the action.'});
    } catch { return res.status(502).json({error: 'The Windows viewer did not confirm this action.'}); }
  });
  app.post('/api/eureka/windows/close', async (req, res) => {
    const user = owner(req, res); if (!user) return;
    const settings = selectedProvider(req, res); if (!settings) return;
    try { await invoke(settings, 'close', user); return res.json({ok: true}); }
    catch { return res.status(502).json({error: 'Preview closed here, but the host did not confirm disconnection.'}); }
  });
}
