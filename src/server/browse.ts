/**
 * Server-side website visiting for Lokizenith AI, with SSRF protections.
 */
import dns from 'dns/promises';
import net from 'net';
import type express from 'express';
import { getUserByToken } from './store.ts';

const MAX_BYTES = 1_200_000;
const TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 4;

export interface BrowsePage {
  url: string;
  finalUrl: string;
  status: number;
  title: string;
  text: string;
  links: { href: string; text: string }[];
  forms: { action: string; method: string; fields: string[] }[];
  contentType: string;
}

function extractToken(req: express.Request): string {
  const h = req.headers['x-lz-token'] || req.headers['authorization'];
  if (typeof h === 'string' && h.trim()) return h.replace(/^Bearer\s+/i, '').trim();
  return '';
}

function isPrivateIp(ip: string): boolean {
  const v = String(ip || '').trim().replace(/^\[|\]$/g, '');
  if (!v) return true;
  if (v === '::1' || v === '0.0.0.0' || v === '::') return true;
  if (v.toLowerCase().startsWith('fe80:') || v.toLowerCase().startsWith('fc') || v.toLowerCase().startsWith('fd')) return true;
  if (v.includes(':')) {
    // IPv4-mapped
    const m = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (m) return isPrivateIp(m[1]);
  }
  if (!net.isIP(v)) return true;
  if (net.isIPv4(v)) {
    const p = v.split('.').map(Number);
    const a = p[0], b = p[1];
    if (a === 10 || a === 127 || a === 0 || a === 255) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    if (a === 192 && b === 0 && p[2] === 2) return true;
  }
  return false;
}

function hostnameBlocked(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === 'metadata.google.internal' || h.endsWith('.metadata.google.internal')) return true;
  if (h === 'metadata' || h === '0.0.0.0') return true;
  if (net.isIP(h) && isPrivateIp(h)) return true;
  return false;
}

async function assertSafeUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('That does not look like a valid web address.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http and https websites can be visited.');
  }
  if (url.username || url.password) throw new Error('Addresses with embedded credentials are blocked.');
  if (hostnameBlocked(url.hostname)) throw new Error('That address is not allowed.');
  const resolved = await dns.lookup(url.hostname, { all: true, verbatim: true }).catch(() => []);
  if (!resolved.length) throw new Error('Could not resolve that website.');
  for (const rec of resolved) {
    if (isPrivateIp(rec.address)) throw new Error('That address is not allowed.');
  }
  return url;
}

function decodeEntities(s: string): string {
  return String(s || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function extractPage(html: string, base: string): Omit<BrowsePage, 'url' | 'finalUrl' | 'status' | 'contentType'> {
  const raw = String(html || '');
  const titleM = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeEntities((titleM?.[1] || '').replace(/\s+/g, ' ').trim()).slice(0, 200);
  let textSrc = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|tr|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ');
  textSrc = decodeEntities(textSrc).trim().slice(0, 14_000);

  const links: { href: string; text: string }[] = [];
  const seen = new Set<string>();
  const linkRe = /<a\s[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(raw)) && links.length < 40) {
    try {
      const href = new URL(m[1], base).toString();
      if (seen.has(href) || href.startsWith('javascript:') || href.startsWith('data:')) continue;
      seen.add(href);
      const text = decodeEntities(m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 80);
      links.push({ href, text: text || href });
    } catch {}
  }

  const forms: { action: string; method: string; fields: string[] }[] = [];
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let fm: RegExpExecArray | null;
  while ((fm = formRe.exec(raw)) && forms.length < 8) {
    const attrs = fm[1] || '';
    const inner = fm[2] || '';
    const actionM = attrs.match(/action\s*=\s*["']([^"']*)["']/i);
    const methodM = attrs.match(/method\s*=\s*["']([^"']*)["']/i);
    let action = base;
    try { action = new URL(actionM?.[1] || '', base).toString(); } catch {}
    const fields: string[] = [];
    const fieldRe = /<input\b([^>]*)>/gi;
    let inp: RegExpExecArray | null;
    while ((inp = fieldRe.exec(inner))) {
      const name = (inp[1].match(/name\s*=\s*["']([^"']+)["']/i) || [])[1];
      const type = ((inp[1].match(/type\s*=\s*["']([^"']+)["']/i) || [])[1] || 'text').toLowerCase();
      if (name && type !== 'hidden' && type !== 'submit') fields.push(name);
    }
    const taRe = /<textarea\b[^>]*name\s*=\s*["']([^"']+)["']/gi;
    let ta: RegExpExecArray | null;
    while ((ta = taRe.exec(inner))) fields.push(ta[1]);
    forms.push({ action, method: (methodM?.[1] || 'get').toLowerCase(), fields: fields.slice(0, 20) });
  }

  return { title: title || 'Untitled page', text: textSrc, links, forms };
}

async function fetchSafe(rawUrl: string, method: string = 'GET', body?: string, contentType?: string): Promise<BrowsePage> {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertSafeUrl(current);
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
    let resp: Response;
    try {
      resp = await fetch(url.toString(), {
        method,
        redirect: 'manual',
        signal: ac.signal,
        headers: {
          'User-Agent': 'LokizenithAI/4.9 (+https://lokizenith.com; browse)',
          Accept: 'text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.8',
          ...(body ? { 'Content-Type': contentType || 'application/x-www-form-urlencoded' } : {}),
        },
        body: method === 'GET' || method === 'HEAD' ? undefined : body,
      } as RequestInit);
    } catch (err) {
      clearTimeout(t);
      const msg = err instanceof Error && err.name === 'AbortError' ? 'The website took too long to respond.' : 'Could not reach that website.';
      throw new Error(msg);
    }
    clearTimeout(t);
    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const loc = resp.headers.get('location');
      if (!loc) throw new Error('The website sent a redirect without a destination.');
      current = new URL(loc, url).toString();
      if (hop === MAX_REDIRECTS) throw new Error('Too many redirects.');
      method = resp.status === 303 ? 'GET' : method;
      if (method === 'GET') body = undefined;
      continue;
    }
    const ctype = String(resp.headers.get('content-type') || '');
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error('That page is too large to open.');
    const html = buf.toString('utf8');
    const extracted = extractPage(html, url.toString());
    return {
      url: rawUrl,
      finalUrl: url.toString(),
      status: resp.status,
      contentType: ctype,
      ...extracted,
    };
  }
  throw new Error('Could not open that website.');
}

export async function browseOpen(url: string): Promise<BrowsePage> {
  return fetchSafe(url, 'GET');
}

export async function browseClick(pageUrl: string, href: string): Promise<BrowsePage> {
  const abs = new URL(href, pageUrl).toString();
  return fetchSafe(abs, 'GET');
}

export async function browseSubmit(action: string, method: string, fields: Record<string, string>): Promise<BrowsePage> {
  const url = new URL(action);
  const m = (method || 'get').toLowerCase();
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(fields || {})) {
    if (!k) continue;
    params.set(String(k).slice(0, 80), String(v ?? '').slice(0, 4000));
  }
  if (m === 'get') {
    url.search = params.toString();
    return fetchSafe(url.toString(), 'GET');
  }
  return fetchSafe(url.toString(), 'POST', params.toString(), 'application/x-www-form-urlencoded');
}

export function registerBrowseRoutes(app: express.Express): void {
  app.post('/api/browse', async (req, res) => {
    const token = extractToken(req);
    const user = token ? getUserByToken(token) : undefined;
    if (!user) return res.status(401).json({ error: 'Sign in to use website browsing.' });
    const action = String(req.body?.action || 'open').toLowerCase();
    try {
      let page: BrowsePage;
      if (action === 'click') {
        page = await browseClick(String(req.body?.url || ''), String(req.body?.href || req.body?.link || ''));
      } else if (action === 'submit') {
        page = await browseSubmit(
          String(req.body?.actionUrl || req.body?.url || ''),
          String(req.body?.method || 'post'),
          (req.body?.fields && typeof req.body.fields === 'object') ? req.body.fields : {}
        );
      } else {
        page = await browseOpen(String(req.body?.url || ''));
      }
      res.json({ ok: true, page });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not open that website.';
      res.status(400).json({ error: message });
    }
  });
}

export async function browseContextFromMessages(messages: any[]): Promise<string> {
  const last = [...(messages || [])].reverse().find((m) => m && m.role === 'user');
  if (!last) return '';
  const text = typeof last.content === 'string' ? last.content : Array.isArray(last.content)
    ? last.content.map((p: any) => p?.text || '').join(' ')
    : String(last.content || '');
  const wants = /\b(visit|open|browse|look into|go to|check this (site|page|link)|this website|look at this (url|site|page)|navigate)\b/i.test(text);
  const urls = [...text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)].map((m) => m[0].replace(/[.,;:]+$/, '')).slice(0, 2);
  if (!urls.length || !wants) return '';
  const parts: string[] = ['[VISITED WEBSITES]'];
  for (const url of urls) {
    try {
      const page = await browseOpen(url);
      const links = page.links.length
        ? ('Links:\n' + page.links.slice(0, 15).map((l) => `- ${l.text}: ${l.href}`).join('\n'))
        : '';
      parts.push(`URL: ${page.finalUrl}\nTitle: ${page.title}\nStatus: ${page.status}\nContent:\n${page.text.slice(0, 6000)}` + (links ? '\n' + links : ''));
    } catch (err) {
      parts.push(`URL: ${url}\nError: ${err instanceof Error ? err.message : 'Could not open.'}`);
    }
  }
  return parts.join('\n\n');
}
