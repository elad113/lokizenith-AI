/**
 * GitHub plugin: OAuth (authorization-code flow) + repo/file API for LokiCode.
 *
 * - Credentials come from GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET (server env
 *   only; the secret never reaches the browser). Without them every route
 *   answers a graceful "not configured" state with setup instructions.
 * - The OAuth `state` is an AES-256-GCM sealed, expiring payload carrying the
 *   user id (same pattern as the Google plugins), so callbacks cannot be
 *   forged or replayed for another account.
 * - The access token is sealed the same way and stored server-side on the
 *   account record (pluginAuth.github), exactly like Gmail/Calendar/Drive.
 *   It is never sent to the client.
 */
import type express from 'express';
import crypto from 'crypto';
import { store, persistStore, recordAuditLog } from './store.ts';
import { pluginConnection } from './pluginsGoogle.ts';

export const GITHUB_CALLBACK_PATH = '/api/plugins/github/oauth/callback';
export const GITHUB_PROD_CALLBACK_URL = `https://lokizenith.com${GITHUB_CALLBACK_PATH}`;
export const GITHUB_SCOPES = ['read:user', 'repo'];

export function githubConfigured(): boolean {
  return Boolean(String(process.env.GITHUB_CLIENT_ID || '').trim() && String(process.env.GITHUB_CLIENT_SECRET || '').trim());
}

export function githubSetupHint(): string {
  return (
    'GitHub OAuth is not configured on this server yet. Create an OAuth App at ' +
    'GitHub Settings > Developer settings > OAuth Apps > New OAuth App with Homepage URL ' +
    `https://lokizenith.com and Authorization callback URL ${GITHUB_PROD_CALLBACK_URL}, ` +
    'then set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in the server environment and restart.'
  );
}

// ---------- crypto helpers (same derivation family as pluginsGoogle) ----------
function secretKey(label: string): Buffer {
  const raw = String(
    process.env.LZ_PLUGIN_ENC_KEY || process.env.LZ_APIKEY_ENC_KEY || process.env.GITHUB_CLIENT_SECRET || ''
  ).trim();
  return crypto.createHash('sha256').update(`lz-plugins:${label}:v1:` + raw, 'utf8').digest();
}
function seal(obj: unknown, label: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secretKey(label), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}
function unseal<T = any>(blob: string, label: string): T | null {
  try {
    const b = Buffer.from(String(blob || ''), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', secretKey(label), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')) as T;
  } catch {
    return null;
  }
}

// ---------- per-user connection storage (shared pluginAuth record) ----------
type PluginAuthRec = { enc: string; email?: string; scopes?: string[]; connectedAt: number };
function authMap(uid: string): Record<string, PluginAuthRec> | null {
  const u: any = (store as any).users?.[uid];
  if (!u) return null;
  if (!u.pluginAuth || typeof u.pluginAuth !== 'object') u.pluginAuth = {};
  return u.pluginAuth;
}
export function githubConnection(uid: string | undefined): { login?: string; connectedAt: number } | null {
  if (!uid) return null;
  const rec = authMap(uid)?.github;
  return rec ? { login: rec.email, connectedAt: rec.connectedAt } : null;
}
function githubToken(uid: string | undefined): string | null {
  if (!uid) return null;
  const rec = authMap(uid)?.github;
  const sealed = rec ? unseal<{ token: string }>(rec.enc, 'github-token') : null;
  return sealed?.token || null;
}

// ---------- OAuth ----------
function redirectUriFor(req: express.Request): string {
  const override = String(process.env.GITHUB_OAUTH_REDIRECT_URI || '').trim();
  if (override) return override;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (host === 'lokizenith.com' || host === 'www.lokizenith.com') return GITHUB_PROD_CALLBACK_URL;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  return `${proto}://${host}${GITHUB_CALLBACK_PATH}`;
}

export function githubAuthUrl(req: express.Request, uid: string): string {
  const redirectUri = redirectUriFor(req);
  const state = seal({ uid, redirectUri, nonce: crypto.randomBytes(16).toString('base64url'), ts: Date.now() }, 'github-state');
  const p = new URLSearchParams({
    client_id: String(process.env.GITHUB_CLIENT_ID || '').trim(),
    redirect_uri: redirectUri,
    scope: GITHUB_SCOPES.join(' '),
    state,
    allow_signup: 'true',
  });
  return `https://github.com/login/oauth/authorize?${p.toString()}`;
}

function callbackPage(res: express.Response, payload: Record<string, unknown>): void {
  const json = JSON.stringify(payload).replace(/</g, '\\u003c');
  const ok = payload.type === 'LZ_PLUGIN_AUTH_SUCCESS';
  const esc = (s: unknown) => String(s || '').replace(/[<>&"]/g, '');
  res.setHeader('Cache-Control', 'no-store');
  res.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lokizenith</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d10;color:#f2f4f6;font:16px system-ui}div{text-align:center;padding:24px}b{font-size:1.3rem;color:${ok ? '#7ee2a8' : '#ff8aa0'}}</style></head>
<body><div><b>${ok ? 'GitHub connected' : 'Could not connect GitHub'}</b><p>${ok ? 'You can close this window.' : esc(payload.error)}</p></div>
<script>(function(){var d=${json};try{if(window.opener){window.opener.postMessage(d,location.origin);setTimeout(function(){window.close()},600);return;}}catch(e){}setTimeout(function(){location.replace('/?plugin=github&connected='+(d.type==='LZ_PLUGIN_AUTH_SUCCESS'?'1':'0'))},900);})();</script></body></html>`);
}

export async function handleGithubOAuthCallback(req: express.Request, res: express.Response): Promise<void> {
  const fail = (error: string) => callbackPage(res, { type: 'LZ_PLUGIN_AUTH_ERROR', pluginId: 'github', error });
  if (!githubConfigured()) return fail(githubSetupHint());
  const st = unseal<{ uid: string; redirectUri: string; ts: number }>(String(req.query?.state || ''), 'github-state');
  if (!st || !st.uid || Date.now() - st.ts > 20 * 60_000) return fail('This connection link expired. Please try again.');
  const err = String(req.query?.error || '').trim();
  const code = String(req.query?.code || '').trim();
  if (err || !code) return fail(err === 'access_denied' ? 'Permission was not granted.' : err || 'Missing authorization code.');
  try {
    const r = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_id: String(process.env.GITHUB_CLIENT_ID || '').trim(),
        client_secret: String(process.env.GITHUB_CLIENT_SECRET || '').trim(),
        code,
        redirect_uri: st.redirectUri,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const tok: any = await r.json().catch(() => ({}));
    if (!r.ok || !tok.access_token) {
      return fail(tok?.error_description || tok?.error || 'GitHub did not return a token.');
    }
    let login = '';
    try {
      const pr = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${tok.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Lokizenith' },
        signal: AbortSignal.timeout(8000),
      });
      login = String(((await pr.json().catch(() => ({}))) as any)?.login || '');
    } catch {}
    const m = authMap(st.uid);
    if (!m) return fail('Your Lokizenith session ended. Sign in and try again.');
    m.github = {
      enc: seal({ token: tok.access_token }, 'github-token'),
      email: login,
      scopes: String(tok.scope || '').split(',').map((s: string) => s.trim()).filter(Boolean),
      connectedAt: Date.now(),
    };
    persistStore({ immediate: true });
    try {
      const u: any = (store as any).users?.[st.uid];
      recordAuditLog({ category: 'security', actor: u?.username || st.uid, action: 'plugin_connect', target: u?.username || st.uid, detail: `Connected github (${login || 'github'})` } as any);
    } catch {}
    return callbackPage(res, { type: 'LZ_PLUGIN_AUTH_SUCCESS', pluginId: 'github', name: 'GitHub', accountLabel: login });
  } catch (e: any) {
    return fail(e?.message || 'Connection failed.');
  }
}

// ---------- GitHub API (LokiCode: list repos, read/edit files, commit) ----------
async function gh(uid: string, path: string, init: RequestInit = {}): Promise<any> {
  const token = githubToken(uid);
  if (!token) throw Object.assign(new Error('Connect the GitHub plugin first.'), { code: 'NOT_CONNECTED', status: 400 });
  const r = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Lokizenith',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(20000),
  });
  if (r.status === 204) return {};
  const body: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e: any = new Error(`GitHub ${r.status}: ${body?.message || 'request failed'}`);
    e.status = r.status === 401 ? 400 : r.status;
    if (r.status === 401) e.code = 'NOT_CONNECTED';
    throw e;
  }
  return body;
}

const NAME_RX = /^[A-Za-z0-9_.-]{1,100}$/;
function validRepo(owner: string, repo: string): boolean {
  return NAME_RX.test(owner) && NAME_RX.test(repo) && !owner.includes('..') && !repo.includes('..');
}
function validPath(p: string): boolean {
  return Boolean(p) && p.length <= 1024 && !p.startsWith('/') && !p.split('/').includes('..') && !/[\0-\x1f]/.test(p);
}
const encPath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

export function registerGithubPluginRoutes(
  app: express.Express,
  getAuthUser: (req: express.Request) => { id: string; username?: string } | undefined
): void {
  const notConfigured = (res: express.Response) =>
    res.status(400).json({ ok: false, code: 'NOT_CONFIGURED', configured: false, callbackUrl: GITHUB_PROD_CALLBACK_URL, error: githubSetupHint() });

  app.get('/api/plugins/github/oauth/start', (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, error: 'Sign in first to connect GitHub.' });
    if (!githubConfigured()) return notConfigured(res);
    return res.redirect(302, githubAuthUrl(req, user.id));
  });

  app.get(GITHUB_CALLBACK_PATH, (req, res) => handleGithubOAuthCallback(req, res));

  app.get('/api/plugins/github/status', (req, res) => {
    const user = getAuthUser(req);
    const conn = githubConnection(user?.id);
    return res.json({
      ok: true,
      configured: githubConfigured(),
      connected: Boolean(conn),
      login: conn?.login || undefined,
      connectedAt: conn?.connectedAt || undefined,
      callbackUrl: GITHUB_PROD_CALLBACK_URL,
      setupHint: githubConfigured() ? undefined : githubSetupHint(),
    });
  });

  app.get('/api/plugins/github/repos', async (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, error: 'Sign in first.' });
    if (!githubConfigured()) return notConfigured(res);
    try {
      const perPage = Math.min(100, Math.max(1, Number(req.query?.per_page) || 50));
      const page = Math.max(1, Number(req.query?.page) || 1);
      const list = await gh(user.id, `/user/repos?per_page=${perPage}&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`);
      const repos = (Array.isArray(list) ? list : []).map((r: any) => ({
        fullName: r.full_name,
        owner: r.owner?.login,
        name: r.name,
        private: Boolean(r.private),
        defaultBranch: r.default_branch,
        description: r.description || '',
        updatedAt: r.updated_at,
        htmlUrl: r.html_url,
        permissions: r.permissions || undefined,
      }));
      return res.json({ ok: true, repos });
    } catch (e: any) {
      return res.status(e?.status || 500).json({ ok: false, code: e?.code, error: e?.message || 'Could not list repositories.' });
    }
  });

  // Read a file (decoded text + sha) or list a directory.
  app.get('/api/plugins/github/repos/:owner/:repo/contents', async (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, error: 'Sign in first.' });
    if (!githubConfigured()) return notConfigured(res);
    const owner = String(req.params.owner || '');
    const repo = String(req.params.repo || '');
    const path = String(req.query?.path || '').replace(/^\/+/, '');
    const ref = String(req.query?.ref || '').trim();
    if (!validRepo(owner, repo) || (path && !validPath(path))) return res.status(400).json({ ok: false, error: 'Invalid repository or path.' });
    try {
      const q = ref ? `?ref=${encodeURIComponent(ref)}` : '';
      const data = await gh(user.id, `/repos/${owner}/${repo}/contents/${encPath(path)}${q}`);
      if (Array.isArray(data)) {
        return res.json({
          ok: true,
          type: 'dir',
          path,
          entries: data.map((x: any) => ({ name: x.name, path: x.path, type: x.type, size: x.size, sha: x.sha })),
        });
      }
      const content =
        data?.encoding === 'base64' && typeof data?.content === 'string'
          ? Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8')
          : '';
      return res.json({ ok: true, type: 'file', path: data.path, name: data.name, sha: data.sha, size: data.size, content, htmlUrl: data.html_url });
    } catch (e: any) {
      return res.status(e?.status || 500).json({ ok: false, code: e?.code, error: e?.message || 'Could not read that path.' });
    }
  });

  // Create or update a file = one commit on the given branch (default branch when omitted).
  app.put('/api/plugins/github/repos/:owner/:repo/contents', async (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, error: 'Sign in first.' });
    if (!githubConfigured()) return notConfigured(res);
    const owner = String(req.params.owner || '');
    const repo = String(req.params.repo || '');
    const path = String(req.body?.path || '').replace(/^\/+/, '');
    const content = typeof req.body?.content === 'string' ? req.body.content : null;
    const message = String(req.body?.message || '').trim().slice(0, 500) || `Update ${path} via Lokizenith`;
    const sha = String(req.body?.sha || '').trim();
    const branch = String(req.body?.branch || '').trim();
    if (!validRepo(owner, repo) || !validPath(path) || content === null) {
      return res.status(400).json({ ok: false, error: 'Invalid repository, path, or content.' });
    }
    if (content.length > 900_000) return res.status(413).json({ ok: false, error: 'File is too large for the GitHub contents API (max about 900 KB of text).' });
    try {
      const data = await gh(user.id, `/repos/${owner}/${repo}/contents/${encPath(path)}`, {
        method: 'PUT',
        body: JSON.stringify({
          message,
          content: Buffer.from(content, 'utf8').toString('base64'),
          ...(sha ? { sha } : {}),
          ...(branch ? { branch } : {}),
        }),
      });
      return res.json({
        ok: true,
        path: data?.content?.path || path,
        sha: data?.content?.sha,
        commitSha: data?.commit?.sha,
        commitUrl: data?.commit?.html_url,
      });
    } catch (e: any) {
      return res.status(e?.status || 500).json({ ok: false, code: e?.code, error: e?.message || 'Commit failed.' });
    }
  });
}

/* ================= GitHub tools for chat (@github) + LokiCode =================
 * The OAuth token never leaves the server: it is unsealed here and injected
 * into GitHub API calls on behalf of the signed-in user. Reads run
 * immediately; writes (commit / issue) return a sealed confirmation ticket
 * the user must confirm in chat or LokiCode before anything is pushed. */
export type GithubRunResult = {
  ok: boolean; plugin: 'github'; action: string;
  kind?: 'repos' | 'repo' | 'ghfile' | 'ghdir' | 'ghsearch' | 'issues' | 'done';
  items?: any[]; item?: any; answer?: string;
  confirm?: { ticket: string; title: string; fields: Array<{ k: string; label: string; v: string; multiline?: boolean; editable?: boolean }>; danger?: boolean };
  error?: string; code?: string; summary?: string;
};

const repoItem = (r: any) => ({
  fullName: r.full_name, owner: r.owner?.login, name: r.name, private: Boolean(r.private),
  defaultBranch: r.default_branch, description: r.description || '', updatedAt: r.updated_at,
  htmlUrl: r.html_url, language: r.language || '', stars: r.stargazers_count || 0,
  openIssues: r.open_issues_count || 0, permissions: r.permissions || undefined,
});

export async function githubListRepos(uid: string, perPage = 50): Promise<any[]> {
  const list = await gh(uid, `/user/repos?per_page=${Math.min(100, Math.max(1, perPage))}&sort=updated&affiliation=owner,collaborator,organization_member`);
  return (Array.isArray(list) ? list : []).map(repoItem);
}
export async function githubReadPath(uid: string, owner: string, repo: string, path = '', ref = ''): Promise<any> {
  if (!validRepo(owner, repo) || (path && !validPath(path))) throw Object.assign(new Error('Invalid repository or path.'), { status: 400 });
  const q = ref ? `?ref=${encodeURIComponent(ref)}` : '';
  const data = await gh(uid, `/repos/${owner}/${repo}/contents/${encPath(path)}${q}`);
  if (Array.isArray(data)) return { type: 'dir', path, entries: data.map((x: any) => ({ name: x.name, path: x.path, type: x.type, size: x.size, sha: x.sha })) };
  const content = data?.encoding === 'base64' && typeof data?.content === 'string'
    ? Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8') : '';
  return { type: 'file', path: data.path, name: data.name, sha: data.sha, size: data.size, content, htmlUrl: data.html_url };
}
export async function githubCommitFile(uid: string, owner: string, repo: string, path: string, content: string, message = '', branch = ''): Promise<any> {
  if (!validRepo(owner, repo) || !validPath(path)) throw Object.assign(new Error('Invalid repository or path.'), { status: 400 });
  if (content.length > 900_000) throw Object.assign(new Error('File is too large for the GitHub contents API (max about 900 KB of text).'), { status: 413 });
  let sha = '';
  try { const cur = await githubReadPath(uid, owner, repo, path, branch); if (cur?.type === 'file') sha = cur.sha || ''; } catch (e: any) { if (e?.status !== 404) throw e; }
  const data = await gh(uid, `/repos/${owner}/${repo}/contents/${encPath(path)}`, {
    method: 'PUT',
    body: JSON.stringify({ message: message.trim().slice(0, 500) || `Update ${path} via Lokizenith`, content: Buffer.from(content, 'utf8').toString('base64'), ...(sha ? { sha } : {}), ...(branch ? { branch } : {}) }),
  });
  return { path: data?.content?.path || path, sha: data?.content?.sha, commitSha: data?.commit?.sha, commitUrl: data?.commit?.html_url, created: !sha };
}

/* ---- deterministic planner (EN + HE): no extra AI round-trip, testable ---- */
export function parseGithubRequest(text: string): { action: string; owner?: string; repo?: string; path?: string; q?: string; title?: string; content?: string } {
  const t = String(text || '').trim();
  const fence = t.match(/```[\w+.#-]*\n([\s\S]*?)```/);
  const content = fence ? fence[1] : undefined;
  let owner: string | undefined, repo: string | undefined;
  const urlM = t.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
  const refM = urlM || t.match(/(?:^|[\s(])([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})(?=[\s):,.]|$)/);
  if (refM && !/^(https?|www)$/i.test(refM[1])) { owner = refM[1]; repo = refM[2].replace(/\.git$/i, ''); }
  // a file path: token with a slash + extension, or a bare known filename
  let path: string | undefined;
  const pathM = t.match(/(?:^|[\s("'`])((?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]{1,10})(?=[\s)"'`,.:;]|$)/)
    || t.match(/(?:file|קובץ)\s+["'`]?([\w.-]+\.[A-Za-z0-9]{1,10})/i)
    || t.match(/(?:^|[\s("'`])((?:README|LICENSE|Dockerfile|Makefile)(?:\.[\w]+)?)(?=[\s)"'`,.:;]|$)/i);
  if (pathM && !(owner && pathM[1] === `${owner}/${repo}`)) path = pathM[1];
  const he = /[\u0590-\u05FF]/.test(t);
  if (/\b(commit|push)\b|קומיט|דחוף|תעלה.*(לגיטהאב|לריפו|למאגר)/i.test(t) || (content && /\b(edit|update|create|write|save)\b|ערוך|עדכן|צור|שמור/i.test(t) && path))
    return { action: 'commit_file', owner, repo, path, content };
  if (/(create|open|new)\s+(an?\s+)?issue|פתח\s+אישו|צור\s+אישו|issue\s+חדש/i.test(t)) {
    const title = t.replace(/.*?(?:issue|אישו)\s*[:\-]?\s*/i, '').replace(/^(?:in|ב)\s+[\w.-]+\/[\w.-]+\s*/i, '').trim().slice(0, 200);
    return { action: 'create_issue', owner, repo, title: title || (he ? 'אישו מ-Lokizenith' : 'Issue from Lokizenith') };
  }
  if (/\bissues?\b|אישוז|באגים פתוחים/i.test(t)) return { action: 'issues', owner, repo };
  if (/\b(search|find|grep)\b|חפש|מצא/i.test(t) && !path) {
    const q = t.replace(/@github/gi, '').replace(/\b(search|find|grep)( for)?\b|חפש|מצא/gi, '')
      .replace(owner && repo ? new RegExp(`${owner}\\/${repo}`, 'g') : /$^/, '').replace(/\b(in|on|github|code|repo|repository)\b|בגיטהאב|בקוד/gi, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, 200);
    return { action: 'search_code', owner, repo, q };
  }
  if (path && (/\b(read|open|show|check|look|cat)\b|קרא|פתח|הראה|בדוק|תבדוק/i.test(t) || owner)) return { action: 'read_file', owner, repo, path };
  if (owner && repo) return { action: 'repo', owner, repo, path };
  return { action: 'repos' };
}

const usedGhTickets = new Map<string, number>();
export async function runGithubPluginRequest(uid: string | undefined, text: string, _history = ''): Promise<GithubRunResult> {
  const base = { plugin: 'github' as const, action: '' };
  if (!uid) return { ok: false, ...base, code: 'AUTH_REQUIRED', error: 'Sign in to use this plugin.' };
  if (!githubConfigured()) return { ok: false, ...base, code: 'NOT_CONFIGURED', error: githubSetupHint() };
  if (!githubConnection(uid)) return { ok: false, ...base, code: 'NOT_CONNECTED', error: 'Connect the GitHub plugin first (Settings → Plugins → GitHub).' };
  const he = /[\u0590-\u05FF]/.test(text);
  const plan = parseGithubRequest(text);
  const out: GithubRunResult = { ok: true, plugin: 'github', action: plan.action };
  try {
    if (plan.action === 'repos') {
      const repos = await githubListRepos(uid, 50);
      return { ...out, kind: 'repos', items: repos, answer: he
        ? `יש לך ${repos.length} מאגרים ב-GitHub. האחרונים שעודכנו: ${repos.slice(0, 8).map(r => r.fullName).join(', ')}.`
        : `You have ${repos.length} GitHub repositories. Most recently updated: ${repos.slice(0, 8).map(r => r.fullName).join(', ')}.` };
    }
    if (!plan.owner || !plan.repo) {
      const repos = await githubListRepos(uid, 20);
      return { ...out, ok: false, kind: 'repos', items: repos, error: he
        ? `לאיזה מאגר? כתוב owner/repo (למשל ${repos[0]?.fullName || 'owner/repo'}). המאגרים שלך למטה.`
        : `Which repository? Write owner/repo (for example ${repos[0]?.fullName || 'owner/repo'}). Your repositories are below.` };
    }
    const { owner, repo } = plan as { owner: string; repo: string };
    if (plan.action === 'repo') {
      const [info, root] = await Promise.all([
        gh(uid, `/repos/${owner}/${repo}`).then(repoItem),
        githubReadPath(uid, owner, repo, plan.path || '').catch(() => null),
      ]);
      return { ...out, kind: 'repo', item: { ...info, entries: root?.entries || [] }, items: root?.entries || [],
        answer: `${info.fullName}${info.private ? ' (private)' : ''} · ${info.language || ''} · branch ${info.defaultBranch}. ${info.description || ''}`.trim() };
    }
    if (plan.action === 'read_file') {
      const f = await githubReadPath(uid, owner, repo, plan.path || '');
      if (f.type === 'dir') return { ...out, kind: 'ghdir', item: { owner, repo, path: f.path }, items: f.entries, answer: he ? `${f.entries.length} פריטים ב-${owner}/${repo}/${f.path}` : `${f.entries.length} entries in ${owner}/${repo}/${f.path}` };
      return { ...out, kind: 'ghfile', item: { ...f, owner, repo, content: String(f.content || '').slice(0, 30000) },
        answer: he ? `הנה ${f.path} מ-${owner}/${repo} (${f.size} בתים).` : `Here is ${f.path} from ${owner}/${repo} (${f.size} bytes).` };
    }
    if (plan.action === 'search_code') {
      const q = `${plan.q || ''} repo:${owner}/${repo}`.trim();
      const data = await gh(uid, `/search/code?q=${encodeURIComponent(q)}&per_page=20`);
      const items = (data.items || []).map((x: any) => ({ path: x.path, name: x.name, repo: x.repository?.full_name, htmlUrl: x.html_url, score: x.score }));
      return { ...out, kind: 'ghsearch', items, answer: he ? `נמצאו ${data.total_count ?? items.length} תוצאות עבור "${plan.q}" ב-${owner}/${repo}.` : `Found ${data.total_count ?? items.length} results for "${plan.q}" in ${owner}/${repo}.` };
    }
    if (plan.action === 'issues') {
      const list = await gh(uid, `/repos/${owner}/${repo}/issues?state=open&per_page=20`);
      const items = (Array.isArray(list) ? list : []).filter((x: any) => !x.pull_request)
        .map((x: any) => ({ number: x.number, title: x.title, state: x.state, htmlUrl: x.html_url, user: x.user?.login, createdAt: x.created_at, comments: x.comments }));
      return { ...out, kind: 'issues', items, answer: he ? `${items.length} אישוז פתוחים ב-${owner}/${repo}.` : `${items.length} open issues in ${owner}/${repo}.` };
    }
    if (plan.action === 'commit_file' || plan.action === 'create_issue') {
      const isCommit = plan.action === 'commit_file';
      if (isCommit && !plan.path) return { ...out, ok: false, error: he ? 'איזה קובץ לקמט? כתוב נתיב כמו src/app.js וצרף את התוכן בבלוק קוד.' : 'Which file should I commit? Give a path like src/app.js and include the content in a code block.' };
      if (isCommit && !plan.content) return { ...out, ok: false, error: he ? 'צרף את תוכן הקובץ בבלוק קוד ואז אכין קומיט לאישור.' : 'Include the file content in a code block and I will prepare the commit for your confirmation.' };
      const params = isCommit
        ? { owner, repo, path: plan.path, content: plan.content, message: `Update ${plan.path} via Lokizenith` }
        : { owner, repo, title: plan.title || 'Issue from Lokizenith', body: '' };
      const ticket = seal({ uid, plugin: 'github', action: plan.action, params, exp: Date.now() + 30 * 60_000, n: crypto.randomBytes(6).toString('hex') }, 'github-ticket');
      return { ...out, confirm: {
        ticket,
        title: isCommit ? (he ? `קומיט ל-${owner}/${repo}` : `Commit to ${owner}/${repo}`) : (he ? `פתיחת אישו ב-${owner}/${repo}` : `Open issue in ${owner}/${repo}`),
        fields: isCommit ? [
          { k: 'path', label: 'Path', v: String(params.path || ''), editable: true },
          { k: 'message', label: 'Commit message', v: String((params as any).message || ''), editable: true },
          { k: 'content', label: 'Content', v: String((params as any).content || ''), multiline: true, editable: true },
        ] : [
          { k: 'title', label: 'Title', v: String((params as any).title || ''), editable: true },
          { k: 'body', label: 'Body', v: '', multiline: true, editable: true },
        ],
      } };
    }
    return { ...out, ok: false, error: 'Unknown GitHub action.' };
  } catch (e: any) {
    return { ...out, ok: false, code: e?.code, error: e?.code === 'NOT_CONNECTED' ? 'Connect the GitHub plugin first (Settings → Plugins → GitHub).' : (e?.message || 'GitHub request failed.') };
  }
}

export async function executeGithubTicket(uid: string | undefined, ticket: string, edits?: Record<string, unknown>): Promise<GithubRunResult | null> {
  const t = unseal<{ uid: string; plugin: string; action: string; params: any; exp: number; n: string }>(ticket, 'github-ticket');
  if (!t || t.plugin !== 'github') return null; // not ours: let the Google ticket handler try
  const base = { plugin: 'github' as const, action: t.action };
  if (!uid || uid !== t.uid) return { ok: false, ...base, error: 'Ticket belongs to a different account.' };
  if (t.exp < Date.now()) return { ok: false, ...base, error: 'This confirmation expired. Ask again.' };
  if (usedGhTickets.has(t.n)) return { ok: false, ...base, error: 'This action was already done.' };
  const params = { ...t.params };
  for (const k of ['path', 'message', 'content', 'title', 'body']) if (edits && typeof edits[k] === 'string') params[k] = String(edits[k]).slice(0, 900_000);
  usedGhTickets.set(t.n, Date.now());
  for (const [k, v] of usedGhTickets) if (Date.now() - v > 3600_000) usedGhTickets.delete(k);
  try {
    if (t.action === 'commit_file') {
      const r = await githubCommitFile(uid, params.owner, params.repo, params.path, String(params.content || ''), String(params.message || ''));
      const summary = `Committed ${r.path} to ${params.owner}/${params.repo}.`;
      return { ok: true, ...base, kind: 'done', summary, answer: summary, item: { link: r.commitUrl, ...r } };
    }
    if (t.action === 'create_issue') {
      const data = await gh(uid, `/repos/${params.owner}/${params.repo}/issues`, { method: 'POST', body: JSON.stringify({ title: String(params.title || 'Issue from Lokizenith').slice(0, 256), body: String(params.body || '') }) });
      const summary = `Opened issue #${data.number} in ${params.owner}/${params.repo}.`;
      return { ok: true, ...base, kind: 'done', summary, answer: summary, item: { link: data.html_url, number: data.number } };
    }
    return { ok: false, ...base, error: 'Unknown GitHub action.' };
  } catch (e: any) {
    usedGhTickets.delete(t.n);
    return { ok: false, ...base, code: e?.code, error: e?.message || 'GitHub action failed.' };
  }
}

/* ---- chat context injection: the model must KNOW it has access ---- */
const GH_TRIGGER = /@github|github|גיטהאב|גיט\s*האב|\brepo(sitory|sitories)?\b|ריפו|מאגר|commit|קומיט|pull\s*request|\bissues?\b|אישו|[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{2,100}/i;
const repoCache = new Map<string, { at: number; repos: any[] }>();
async function cachedRepos(uid: string): Promise<any[]> {
  const hit = repoCache.get(uid);
  if (hit && Date.now() - hit.at < 60_000) return hit.repos;
  const repos = await githubListRepos(uid, 50);
  repoCache.set(uid, { at: Date.now(), repos });
  return repos;
}
export async function githubChatContext(uid: string | undefined, text: string): Promise<string> {
  const connectedGoogle = uid ? ['gmail', 'calendar', 'drive'].filter((id) => pluginConnection(uid, id)) : [];
  const ghConn = uid ? githubConnection(uid) : null;
  if (!GH_TRIGGER.test(text) && !connectedGoogle.length && !ghConn) return '';
  const lines: string[] = [];
  if (connectedGoogle.length || ghConn) {
    const names = [...connectedGoogle.map((id) => '@' + id), ...(ghConn ? ['@github'] : [])];
    lines.push(`CONNECTED PLUGINS for this user: ${names.join(', ')}. These are real, live connections. NEVER say you have no access to them. The user can run them by typing ${names.join(' / ')} in chat or in LokiCode, and you should suggest that exact command when it would help.`);
  }
  if (!GH_TRIGGER.test(text)) return lines.join('\n');
  if (!uid) { lines.push('The user mentioned GitHub but is not signed in to Lokizenith. Tell them to sign in, then connect GitHub in Settings → Plugins.'); return lines.join('\n'); }
  if (!githubConfigured()) { lines.push('GitHub OAuth is not configured on this server yet, so the GitHub plugin cannot connect. Say exactly that (server setup needed), do not claim access.'); return lines.join('\n'); }
  if (!ghConn) { lines.push('The user mentioned GitHub but has NOT connected the GitHub plugin yet. Tell them: Settings → Plugins → GitHub → Connect. Do not claim you can see their repositories until they connect.'); return lines.join('\n'); }
  lines.push(`GitHub IS connected for this user as ${ghConn.login || 'their GitHub account'} (scopes: read:user, repo). You DO have access through the plugin: list repositories, read files, search code, list issues, and prepare commits/issues that the user confirms. NEVER say you have no GitHub access or cannot check their repositories.`);
  try {
    const repos = await cachedRepos(uid);
    lines.push(`Live GitHub data fetched just now with the user's token — their repositories (${repos.length}): ${repos.slice(0, 25).map((r) => `${r.fullName}${r.private ? ' (private)' : ''}`).join(', ')}${repos.length > 25 ? ', …' : ''}.`);
    const plan = parseGithubRequest(text);
    const named = plan.owner && plan.repo ? repos.find((r) => r.fullName.toLowerCase() === `${plan.owner}/${plan.repo}`.toLowerCase()) : null;
    const target = named || (plan.repo ? repos.find((r) => r.name.toLowerCase() === String(plan.repo).toLowerCase()) : null);
    if (target) {
      const root = await githubReadPath(uid, target.owner, target.name, plan.path && plan.action === 'read_file' ? '' : '').catch(() => null);
      if (root?.entries) lines.push(`Root of ${target.fullName} (branch ${target.defaultBranch}): ${root.entries.slice(0, 40).map((e: any) => e.path + (e.type === 'dir' ? '/' : '')).join(', ')}.`);
      if (plan.action === 'read_file' && plan.path) {
        const f = await githubReadPath(uid, target.owner, target.name, plan.path).catch(() => null);
        if (f?.type === 'file') lines.push(`File ${target.fullName}/${f.path} (live content, may be truncated):\n${String(f.content || '').slice(0, 12000)}`);
      } else {
        const readme = await githubReadPath(uid, target.owner, target.name, 'README.md').catch(() => null);
        if (readme?.type === 'file' && readme.content) lines.push(`README of ${target.fullName} (excerpt):\n${String(readme.content).slice(0, 3000)}`);
      }
    }
    lines.push('Answer from this live data. For anything deeper (a specific file, code search, issues) the exact commands are: @github read owner/repo path/to/file · @github search <text> owner/repo · @github issues owner/repo · in LokiCode pick the repo chip to commit files.');
  } catch (e: any) {
    lines.push(`GitHub is connected but the live fetch just failed (${e?.message || 'error'}). Say the connection exists and suggest retrying with @github repos; do not claim there is no access.`);
  }
  return lines.join('\n');
}

export function registerGithubChatMiddleware(app: express.Express, h: { getAuthUser: (req: express.Request) => { id: string } | undefined | null }): void {
  app.use(['/api/chat', '/api/chat/stream'], async (req, _res, next) => {
    try {
      if (req.method !== 'POST' || !req.body || !Array.isArray(req.body.messages)) return next();
      const msgs: any[] = req.body.messages;
      let txt = '';
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (m && m.role === 'user') { txt = typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.filter((p: any) => p && p.type === 'text').map((p: any) => p.text).join(' ') : ''; break; }
      }
      if (!txt) return next();
      const u: any = h.getAuthUser(req);
      const ctx = await githubChatContext(u?.id, txt);
      if (ctx) req.body.messages = [{ role: 'system', content: ctx }, ...msgs];
    } catch { /* never block chat */ }
    next();
  });
}
