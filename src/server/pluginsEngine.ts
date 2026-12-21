import type express from 'express';
import { createTicketId } from '../utils/guestAndLength.ts';
import {
  GOOGLE_PLUGIN_SCOPES,
  PLUGIN_ACTIONS,
  isGooglePlugin,
  pluginConnection,
  disconnectPlugin,
  googlePluginAuthUrl,
  runPluginRequest,
  executePluginTicket,
} from './pluginsGoogle.ts';
import {
  GITHUB_PROD_CALLBACK_URL,
  GITHUB_SCOPES,
  githubConfigured,
  githubConnection,
  githubSetupHint,
  registerGithubPluginRoutes,
  runGithubPluginRequest,
  executeGithubTicket,
} from './pluginsGithub.ts';

export interface PluginActionSpec {
  name: string;
  description: string;
  write: boolean;
}

export interface PluginSpec {
  id: string;
  name: string;
  description: string;
  logo: string;
  color: string;
  auth: 'oauth' | 'none';
  scopes: string[];
  actions: PluginActionSpec[];
  envClientKey?: string;
  envSecretKey?: string;
}

export const PLUGIN_CATALOG: PluginSpec[] = [
  {
    id: 'gmail',
    name: 'Gmail',
    description: 'Search, read and summarize mail, send, reply and forward (you confirm first), save drafts, label, star, archive and clean up.',
    logo: '/plugin-logos/gmail.svg',
    color: '#EA4335',
    auth: 'oauth',
    envClientKey: 'GOOGLE_CLIENT_ID',
    scopes: GOOGLE_PLUGIN_SCOPES.gmail,
    actions: PLUGIN_ACTIONS.gmail.map(({ name, description, write }) => ({ name, description, write })),
  },
  {
    id: 'calendar',
    name: 'Google Calendar',
    description: 'See your agenda, find free time, and create, move or delete events (you confirm first). Can add Google Meet links.',
    logo: '/plugin-logos/calendar.svg',
    color: '#4285F4',
    auth: 'oauth',
    envClientKey: 'GOOGLE_CLIENT_ID',
    scopes: GOOGLE_PLUGIN_SCOPES.calendar,
    actions: PLUGIN_ACTIONS.calendar.map(({ name, description, write }) => ({ name, description, write })),
  },
  {
    id: 'drive',
    name: 'Google Drive',
    description: 'Search Drive, list recent files, read and summarize Docs, Sheets and text files, and create new Google Docs.',
    logo: '/plugin-logos/drive.svg',
    color: '#0F9D58',
    auth: 'oauth',
    envClientKey: 'GOOGLE_CLIENT_ID',
    scopes: GOOGLE_PLUGIN_SCOPES.drive,
    actions: PLUGIN_ACTIONS.drive.map(({ name, description, write }) => ({ name, description, write })),
  },
  {
    id: 'github',
    name: 'GitHub',
    description: 'List repositories, read files, search code, issues, and commit from chat (@github) and LokiCode.',
    logo: '/plugin-logos/github.svg',
    color: '#24292F',
    auth: 'oauth',
    envClientKey: 'GITHUB_CLIENT_ID',
    envSecretKey: 'GITHUB_CLIENT_SECRET',
    scopes: GITHUB_SCOPES,
    actions: [
      { name: 'repos', description: 'List your GitHub repositories', write: false },
      { name: 'repo', description: 'Repository info and root files', write: false },
      { name: 'read_file', description: 'Read a file from a repository', write: false },
      { name: 'search_code', description: 'Search code in a repository', write: false },
      { name: 'issues', description: 'List open issues', write: false },
      { name: 'commit_file', description: 'Commit a file (you confirm first)', write: true },
      { name: 'create_issue', description: 'Open an issue (you confirm first)', write: true },
    ],
  },
  {
    id: 'spotify',
    name: 'Spotify',
    description: 'View currently playing tracks, search music, and inspect playlists.',
    logo: '/plugin-logos/spotify.svg',
    color: '#1DB954',
    auth: 'oauth',
    envClientKey: 'SPOTIFY_CLIENT_ID',
    scopes: ['user-read-currently-playing', 'playlist-read-private'],
    actions: [
      { name: 'now_playing', description: 'Show the track currently playing on Spotify', write: false },
      { name: 'search', description: 'Search songs, artists, or albums', write: false },
    ],
  },
  {
    id: 'discord',
    name: 'Discord',
    description: 'View your Discord servers and post messages to connected channels.',
    logo: '/plugin-logos/discord.svg',
    color: '#5865F2',
    auth: 'oauth',
    envClientKey: 'DISCORD_CLIENT_ID',
    scopes: ['identify', 'guilds'],
    actions: [
      { name: 'guilds', description: 'List your connected Discord servers', write: false },
      { name: 'post', description: 'Post a Discord message (requires confirmation)', write: true },
    ],
  },
  {
    id: 'dropbox',
    name: 'Dropbox',
    description: 'Browse and search documents stored in Dropbox.',
    logo: '/plugin-logos/dropbox.svg',
    color: '#0061FF',
    auth: 'oauth',
    envClientKey: 'DROPBOX_CLIENT_ID',
    scopes: ['files.metadata.read', 'files.content.read'],
    actions: [
      { name: 'list', description: 'List files in Dropbox', write: false },
      { name: 'search', description: 'Search Dropbox files', write: false },
    ],
  },
  {
    id: 'todoist',
    name: 'Todoist',
    description: 'Inspect your tasks and add new to-dos in Todoist.',
    logo: '/plugin-logos/todoist.svg',
    color: '#E44332',
    auth: 'oauth',
    envClientKey: 'TODOIST_CLIENT_ID',
    scopes: ['data:read_write'],
    actions: [
      { name: 'list', description: 'List active Todoist tasks', write: false },
      { name: 'add', description: 'Create a new Todoist task (requires confirmation)', write: true },
    ],
  },
  {
    id: 'notion',
    name: 'Notion',
    description: 'Search pages and databases in your Notion workspace.',
    logo: '/plugin-logos/notion.svg',
    color: '#111111',
    auth: 'oauth',
    envClientKey: 'NOTION_CLIENT_ID',
    scopes: ['read_content'],
    actions: [
      { name: 'search', description: 'Search Notion pages and databases', write: false },
      { name: 'create_page', description: 'Create a new Notion page (requires confirmation)', write: true },
    ],
  },
  {
    id: 'slack',
    name: 'Slack',
    description: 'Read channels and post updates to your Slack workspace.',
    logo: '/plugin-logos/slack.svg',
    color: '#4A154B',
    auth: 'oauth',
    envClientKey: 'SLACK_CLIENT_ID',
    scopes: ['channels:read', 'chat:write'],
    actions: [
      { name: 'channels', description: 'List Slack channels', write: false },
      { name: 'post', description: 'Post a Slack message (requires confirmation)', write: true },
    ],
  },
  {
    id: 'weather',
    name: 'Weather',
    description: 'Live global weather, temperature, wind, and forecast with no account required.',
    logo: '/plugin-logos/weather.svg',
    color: '#38BDF8',
    auth: 'none',
    scopes: [],
    actions: [
      { name: 'current', description: 'Get current weather and forecast for any city', write: false },
    ],
  },
  {
    id: 'wikipedia',
    name: 'Wikipedia',
    description: 'Search and read concise Wikipedia articles instantly with no account required.',
    logo: '/plugin-logos/wikipedia.svg',
    color: '#94A3B8',
    auth: 'none',
    scopes: [],
    actions: [
      { name: 'search', description: 'Search Wikipedia articles', write: false },
      { name: 'summary', description: 'Get the summary of a Wikipedia article', write: false },
    ],
  },
  // BUI-50: five new keyless plugins
  {
    id: 'currency',
    name: 'Currency',
    description: 'Live exchange rates and conversions between 30+ currencies (ECB data), no account needed.',
    logo: '/plugin-logos/currency.svg',
    color: '#F59E0B',
    auth: 'none',
    scopes: [],
    actions: [{ name: 'convert', description: 'Convert an amount between currencies', write: false }],
  },
  {
    id: 'crypto',
    name: 'Crypto',
    description: 'Live prices and 24h change for Bitcoin, Ethereum and thousands of coins, no account needed.',
    logo: '/plugin-logos/crypto.svg',
    color: '#F7931A',
    auth: 'none',
    scopes: [],
    actions: [{ name: 'price', description: 'Get live crypto prices', write: false }],
  },
  {
    id: 'dictionary',
    name: 'Dictionary',
    description: 'English definitions, pronunciation audio, examples and synonyms, no account needed.',
    logo: '/plugin-logos/dictionary.svg',
    color: '#8B5CF6',
    auth: 'none',
    scopes: [],
    actions: [{ name: 'define', description: 'Define a word', write: false }],
  },
  {
    id: 'technews',
    name: 'Tech News',
    description: 'Top tech stories right now, or the latest on any topic, from Hacker News. No account needed.',
    logo: '/plugin-logos/technews.svg',
    color: '#FF6600',
    auth: 'none',
    scopes: [],
    actions: [{ name: 'top', description: 'Top or topic tech stories', write: false }],
  },
  {
    id: 'recipes',
    name: 'Recipes',
    description: 'Find recipes by dish or ingredient with photos, ingredients and step-by-step instructions.',
    logo: '/plugin-logos/recipes.svg',
    color: '#10B981',
    auth: 'none',
    scopes: [],
    actions: [{ name: 'search', description: 'Find recipes', write: false }],
  },
];

// Per-user connected plugins state (stored in memory; OAuth tokens never exposed to client)
const userConnections = new Map<string, Set<string>>();
const pendingTickets = new Map<
  string,
  { plugin: string; action: string; params: Record<string, unknown>; userId: string; createdAt: number }
>();

export function buildPluginCatalogForUser(userId?: string) {
  const connectedSet = userId ? userConnections.get(userId) : undefined;
  return PLUGIN_CATALOG.map((p) => {
    const isNoAuth = p.auth === 'none';
    const configured =
      isNoAuth ||
      Boolean(
        p.envClientKey &&
          String(process.env[p.envClientKey] || '').trim() &&
          (!p.envSecretKey || String(process.env[p.envSecretKey] || '').trim())
      );
    const g = isGooglePlugin(p.id) ? pluginConnection(userId, p.id) : null;
    const gh = p.id === 'github' ? githubConnection(userId) : null;
    const connected = isNoAuth || Boolean(g) || Boolean(gh) || Boolean(connectedSet?.has(p.id));
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      logo: p.logo,
      color: p.color,
      auth: p.auth,
      configured,
      connected,
      accountLabel: g?.email || gh?.login || undefined,
      ...(p.id === 'github'
        ? { callbackUrl: GITHUB_PROD_CALLBACK_URL, setupHint: configured ? undefined : githubSetupHint() }
        : {}),
      scopes: p.scopes,
      actions: p.actions,
    };
  });
}

export async function runLiveWeatherLookup(city: string): Promise<string> {
  const q = String(city || 'New York').trim();
  const geoRes = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=en&format=json`,
    { signal: AbortSignal.timeout(6000) }
  );
  if (!geoRes.ok) throw new Error('Geocoding service unavailable');
  const geo = (await geoRes.json()) as any;
  const hit = geo?.results?.[0];
  if (!hit) return `No weather location found for "${q}".`;
  const wRes = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${hit.latitude}&longitude=${hit.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=3`,
    { signal: AbortSignal.timeout(6000) }
  );
  if (!wRes.ok) throw new Error('Weather API unavailable');
  const w = (await wRes.json()) as any;
  const cur = w?.current || {};
  const place = [hit.name, hit.admin1, hit.country].filter(Boolean).join(', ');
  return `Weather in ${place}: ${cur.temperature_2m ?? '?'}°C (feels like ${cur.apparent_temperature ?? '?'}°C), humidity ${cur.relative_humidity_2m ?? '?'}%, wind ${cur.wind_speed_10m ?? '?'} km/h.`;
}

export async function runLiveWikipediaLookup(query: string): Promise<string> {
  const q = String(query || '').trim();
  if (!q) return 'Please provide a topic to look up on Wikipedia.';
  const sRes = await fetch(
    `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(q)}&limit=3&format=json`,
    { signal: AbortSignal.timeout(6000), headers: { 'User-Agent': 'LokizenithAI/2.7' } }
  );
  if (!sRes.ok) throw new Error('Wikipedia search unavailable');
  const sData = (await sRes.json()) as any;
  const topTitle = Array.isArray(sData?.[1]) ? sData[1][0] : q;
  if (!topTitle) return `No Wikipedia article found for "${q}".`;
  const sumRes = await fetch(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle)}`,
    { signal: AbortSignal.timeout(6000), headers: { 'User-Agent': 'LokizenithAI/2.7' } }
  );
  if (!sumRes.ok) return `Found Wikipedia topic "${topTitle}", but summary could not be loaded.`;
  const sum = (await sumRes.json()) as any;
  const url = sum?.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(topTitle)}`;
  return `${sum.title || topTitle}: ${sum.extract || 'No summary available.'}\nSource: ${url}`;
}

export function createPluginConfirmationTicket(
  userId: string,
  plugin: string,
  action: string,
  params: Record<string, unknown>
): string {
  const ticket = createTicketId();
  pendingTickets.set(ticket, { plugin, action, params, userId, createdAt: Date.now() });
  return ticket;
}

export function registerPluginRoutes(
  app: express.Express,
  getAuthUser: (req: express.Request) => { id: string; username?: string } | undefined
): void {
  registerGithubPluginRoutes(app, getAuthUser);

  app.get('/api/plugins/catalog', (req, res) => {
    const user = getAuthUser(req);
    return res.json({
      ok: true,
      plugins: buildPluginCatalogForUser(user?.id),
    });
  });

  app.get('/api/plugins/connect/:id', (req, res) => {
    const user = getAuthUser(req);
    if (!user) {
      return res.status(401).json({ ok: false, error: 'Sign in first to connect plugins.' });
    }
    const id = String(req.params.id || '').trim().toLowerCase();
    const spec = PLUGIN_CATALOG.find((p) => p.id === id);
    if (!spec) {
      return res.status(404).json({ ok: false, error: `Unknown plugin "${id}".` });
    }
    if (spec.auth === 'none') {
      return res.json({ ok: true, connected: true, message: `${spec.name} is ready immediately with no account.` });
    }
    const clientId = spec.envClientKey ? String(process.env[spec.envClientKey] || '').trim() : '';
    if (spec.id === 'github' && !githubConfigured()) {
      return res.status(400).json({
        ok: false,
        code: 'NOT_CONFIGURED',
        configured: false,
        callbackUrl: GITHUB_PROD_CALLBACK_URL,
        error: githubSetupHint(),
      });
    }
    if (!clientId) {
      return res.status(400).json({
        ok: false,
        error: `${spec.name} OAuth is not configured on this server yet (missing ${spec.envClientKey || 'OAuth credentials'}).`,
      });
    }
    const origin = String(req.query?.origin || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const redirectUri = `${origin}/api/plugins/callback/${encodeURIComponent(spec.id)}`;
    const state = Buffer.from(JSON.stringify({ uid: user.id, plugin: spec.id, ts: Date.now() })).toString('base64url');

    let authUrl = '';
    if (isGooglePlugin(spec.id)) {
      // BUI-50: reuse the sign-in redirect URI that is already registered for this OAuth client.
      const safeOrigin = /^https?:\/\/[\w.-]+(:\d+)?$/i.test(origin) ? origin : String(process.env.APP_URL || 'https://lokizenith.com').replace(/\/+$/, '');
      authUrl = googlePluginAuthUrl(user.id, spec.id, safeOrigin);
    } else if (spec.id === 'github') {
      // Same-origin start route: it seals the CSRF state and redirects to GitHub.
      authUrl = '/api/plugins/github/oauth/start';
    } else {
      return res.status(400).json({
        ok: false,
        error: `${spec.name} OAuth authorization URL requires provider configuration.`,
      });
    }
    return res.json({ ok: true, url: authUrl });
  });

  app.post('/api/plugins/disconnect/:id', (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, error: 'Unauthorized' });
    const id = String(req.params.id || '').trim().toLowerCase();
    userConnections.get(user.id)?.delete(id);
    if (isGooglePlugin(id) || id === 'github') disconnectPlugin(user.id, id);
    return res.json({ ok: true, disconnected: id });
  });

  // BUI-50: run a plugin request from chat (@gmail …). Reads run now; sends/deletes return a confirm ticket.
  const runHits = new Map<string, number[]>();
  app.post('/api/plugins/run', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const user = getAuthUser(req);
    const plugin = String(req.body?.plugin || '').trim().toLowerCase();
    const text = String(req.body?.text || '').slice(0, 4000);
    if (!plugin || !text.trim()) return res.status(400).json({ ok: false, error: 'Missing plugin or text.' });
    const who = user?.id || String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'anon').split(',')[0];
    const now = Date.now();
    const hits = (runHits.get(who) || []).filter((t) => now - t < 60_000);
    if (hits.length >= 30) return res.status(429).json({ ok: false, error: 'Too many plugin requests. Try again in a minute.' });
    hits.push(now);
    runHits.set(who, hits);
    const tz = String(req.body?.tz || 'UTC').slice(0, 60);
    const history = String(req.body?.history || '').slice(0, 6000);
    const out = plugin === 'github'
      ? await runGithubPluginRequest(user?.id, text, history)
      : await runPluginRequest(user?.id, plugin, text, history, tz);
    return res.status(out.ok || out.code === 'NOT_CONNECTED' || out.code === 'AUTH_REQUIRED' ? 200 : 200).json(out);
  });

  app.post('/api/plugins/execute', async (req, res) => {
    try {
      const user = getAuthUser(req);
      const ticket = String(req.body?.ticket || '').trim();
      if (ticket && !pendingTickets.has(ticket)) {
        const edits = req.body?.edits && typeof req.body.edits === 'object' ? req.body.edits : undefined;
        const ghOut = await executeGithubTicket(user?.id, ticket, edits);
        const out = ghOut || await executePluginTicket(user?.id, ticket, edits);
        return res.status(out.ok ? 200 : 400).json(out);
      }
      if (ticket) {
        const saved = pendingTickets.get(ticket);
        if (!saved) {
          return res.status(404).json({ ok: false, error: 'Confirmation ticket expired or not found.' });
        }
        if (user && saved.userId && saved.userId !== user.id) {
          return res.status(403).json({ ok: false, error: 'Ticket belongs to a different account.' });
        }
        pendingTickets.delete(ticket);
        return res.json({
          ok: true,
          summary: `Confirmed ${saved.plugin}.${saved.action} action.`,
        });
      }

      const plugin = String(req.body?.plugin || '').trim().toLowerCase();
      const query = String(req.body?.query || req.body?.city || req.body?.topic || '').trim();
      if (plugin === 'weather') {
        const summary = await runLiveWeatherLookup(query || 'New York');
        return res.json({ ok: true, plugin: 'weather', summary });
      }
      if (plugin === 'wikipedia') {
        const summary = await runLiveWikipediaLookup(query);
        return res.json({ ok: true, plugin: 'wikipedia', summary });
      }
      return res.status(400).json({ ok: false, error: `Plugin "${plugin}" is not connected or requires confirmation.` });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: e?.message || 'Plugin execution failed' });
    }
  });
}
