/**
 * Email-safe HTML sanitizer for admin-composed buttons (BUI-18).
 * Whitelist only: a small set of table/inline tags, a small set of attributes, a small set of CSS properties,
 * and only http, https and mailto links (or one of the named {{placeholders}} resolved at send time).
 * No dependencies. Node type-stripping safe (no enums, parameter properties or namespaces).
 */

const ALLOWED_TAGS = new Set(['table', 'tbody', 'thead', 'tr', 'td', 'th', 'a', 'span', 'div', 'p', 'br', 'strong', 'b', 'em', 'i', 'u', 'center']);
const VOID_TAGS = new Set(['br']);
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'noscript', 'form', 'textarea', 'select', 'title', 'head', 'link', 'meta', 'base', 'applet', 'frameset', 'frame']);

const GLOBAL_ATTRS = new Set(['style', 'align', 'valign', 'width', 'height', 'bgcolor', 'dir', 'lang', 'title', 'aria-label']);
const TAG_ATTRS: Record<string, Set<string>> = {
  table: new Set(['cellpadding', 'cellspacing', 'border', 'role']),
  td: new Set(['colspan', 'rowspan']),
  th: new Set(['colspan', 'rowspan']),
  a: new Set(['href', 'target', 'rel']),
};

export const BUTTON_PLACEHOLDERS = ['plans_url', 'site_url', 'support_url', 'login_url', 'verify_url'] as const;
const PLACEHOLDER_RE = /^\{\{(plans_url|site_url|support_url|login_url|verify_url)\}\}$/;

const STYLE_PROPS = new Set([
  'background', 'background-color', 'background-image', 'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
  'text-align', 'text-decoration', 'text-transform', 'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'border', 'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-color', 'border-style', 'border-width', 'border-radius', 'display', 'width', 'height', 'min-width', 'max-width', 'vertical-align',
  'mso-padding-alt', 'mso-line-height-rule', 'white-space', 'box-shadow', 'border-collapse', '-webkit-text-size-adjust', 'mso-table-lspace', 'mso-table-rspace',
]);
const BAD_VALUE_RE = /url\s*\(|expression|javascript|vbscript|data:|@import|behavior|binding|[<>\\{}]|\/\*|var\s*\(|attr\s*\(|image-set/i;
const DISPLAY_OK = new Set(['inline-block', 'block', 'inline', 'table', 'table-cell', 'none']);

export function sanitizeStyle(raw: string): string {
  const out: string[] = [];
  for (const decl of String(raw || '').split(';')) {
    const i = decl.indexOf(':');
    if (i < 1) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim().replace(/!important/gi, '').trim();
    if (!STYLE_PROPS.has(prop) || !val || val.length > 160 || BAD_VALUE_RE.test(val)) continue;
    if (prop === 'display' && !DISPLAY_OK.has(val.toLowerCase())) continue;
    if (prop === 'display' && val.toLowerCase() === 'none') continue;
    if (!/^[\w\s#%.,()+\-'"!/]*$/.test(val)) continue;
    out.push(`${prop}:${val}`);
  }
  return out.join(';');
}

/** Returns the cleaned URL or null. Only http, https, mailto or an allowed {{placeholder}}. */
export function safeLink(raw: string): string | null {
  const s = String(raw || '').trim();
  if (!s || s.length > 1500) return null;
  if (PLACEHOLDER_RE.test(s)) return s;
  // strip anything a browser would ignore inside a scheme (tabs, newlines, control chars) before testing
  const probe = s.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g, '').toLowerCase();
  if (!/^(https?:\/\/|mailto:)/.test(probe)) return null;
  if (/^(https?:)?\/\/[^/]*[\s@]/.test(s) && /^https?:\/\/[^/?#]*@/.test(s)) return null; // no user:pass@ tricks
  try {
    if (probe.startsWith('mailto:')) {
      const addr = decodeURIComponent(s.slice(7).split('?')[0]).trim();
      if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(addr)) return null;
      return 'mailto:' + encodeURI(s.slice(7)).replace(/%25/g, '%');
    }
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escText = (s: string) => s.replace(/&(?!(?:amp|lt|gt|quot|nbsp|#\d{1,6}|#x[0-9a-f]{1,6});)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function decodeAttr(v: string): string {
  return v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function cleanAttrs(tag: string, rawAttrs: string): string {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawAttrs))) {
    const name = m[1].toLowerCase();
    const value = decodeAttr(m[2] ?? m[3] ?? m[4] ?? '');
    if (name.startsWith('on') || seen.has(name)) continue;
    const ok = GLOBAL_ATTRS.has(name) || (TAG_ATTRS[tag] && TAG_ATTRS[tag].has(name));
    if (!ok) continue;
    let v = value;
    if (name === 'style') { v = sanitizeStyle(value); if (!v) continue; }
    else if (name === 'href') { const l = safeLink(value); if (!l) continue; v = l; }
    else if (name === 'target') { if (value !== '_blank') continue; v = '_blank'; }
    else if (name === 'rel') { v = 'noopener noreferrer'; }
    else if (name === 'role') { if (value !== 'presentation') continue; v = 'presentation'; }
    else if (name === 'dir') { if (!/^(ltr|rtl|auto)$/i.test(value)) continue; v = value.toLowerCase(); }
    else if (name === 'lang') { if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(value)) continue; }
    else if (name === 'align') { if (!/^(left|right|center|justify)$/i.test(value)) continue; v = value.toLowerCase(); }
    else if (name === 'valign') { if (!/^(top|middle|bottom|baseline)$/i.test(value)) continue; v = value.toLowerCase(); }
    else if (name === 'bgcolor') { if (!/^#[0-9a-f]{3,8}$/i.test(value) && !/^[a-z]{3,20}$/i.test(value)) continue; }
    else if (['width', 'height', 'cellpadding', 'cellspacing', 'border', 'colspan', 'rowspan'].includes(name)) { if (!/^\d{1,4}%?$/.test(value)) continue; }
    else if (name === 'title' || name === 'aria-label') { v = value.slice(0, 120); }
    seen.add(name);
    out.push(`${name}="${esc(v)}"`);
  }
  if (tag === 'a' && seen.has('href') && !seen.has('rel')) out.push('rel="noopener noreferrer"');
  return out.length ? ' ' + out.join(' ') : '';
}

export interface SanitizeResult { html: string; links: string[]; label: string; rejected: boolean; reason?: string }

/** Sanitize an AI/admin supplied button snippet. Requires at least one safe link. */
export function sanitizeEmailButtonHtml(input: string, maxLen = 6000): SanitizeResult {
  let src = String(input || '').replace(/\u0000/g, '').slice(0, 60_000);
  src = src.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const out: string[] = [];
  const stack: string[] = [];
  const links: string[] = [];
  let label = '';
  let skipUntil = '';
  let inAnchor = false;
  const tagRe = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const pushText = (t: string) => {
    if (!t || skipUntil) return;
    const e = escText(t);
    out.push(e);
    if (inAnchor && label.length < 80) label += t.replace(/\s+/g, ' ');
  };
  while ((m = tagRe.exec(src))) {
    pushText(src.slice(last, m.index));
    last = tagRe.lastIndex;
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (skipUntil) { if (closing && tag === skipUntil) skipUntil = ''; continue; }
    if (DROP_WITH_CONTENT.has(tag)) { if (!closing) skipUntil = tag; continue; }
    if (!ALLOWED_TAGS.has(tag)) continue;
    if (closing) {
      if (VOID_TAGS.has(tag)) continue;
      const idx = stack.lastIndexOf(tag);
      if (idx < 0) continue;
      while (stack.length > idx) { const t = stack.pop() as string; out.push(`</${t}>`); if (t === 'a') inAnchor = false; }
      continue;
    }
    const attrs = cleanAttrs(tag, m[3] || '');
    if (tag === 'a') {
      const hm = /href="([^"]*)"/.exec(attrs);
      if (hm) { links.push(decodeAttr(hm[1])); inAnchor = true; }
    }
    if (VOID_TAGS.has(tag)) { out.push(`<${tag}${attrs}>`); continue; }
    out.push(`<${tag}${attrs}>`);
    stack.push(tag);
  }
  pushText(src.slice(last));
  while (stack.length) { const t = stack.pop() as string; out.push(`</${t}>`); }
  let html = out.join('').replace(/\s{3,}/g, ' ').trim();
  // an <a> without href is useless as a button: drop empty anchors' tags but keep text
  html = html.replace(/<a(?![^>]*\shref=)[^>]*>([\s\S]*?)<\/a>/g, '$1');
  if (html.length > maxLen) return { html: '', links, label: label.trim(), rejected: true, reason: 'Button is too large.' };
  if (!links.length) return { html: '', links, label: label.trim(), rejected: true, reason: 'The button needs a safe link (http, https or mailto).' };
  return { html, links, label: label.trim().slice(0, 60), rejected: false };
}

/** The site-standard Support button: table based, inline styles, bulletproof in Gmail and Outlook. */
export function buildSupportButton(opts: { label: string; href: string; bg?: string; fg?: string; radius?: number; outline?: boolean }): string {
  const label = String(opts.label || 'Open').replace(/[<>]/g, '').trim().slice(0, 40) || 'Open';
  const href = safeLink(opts.href) || 'https://lokizenith.com';
  const hex = (v: string | undefined, d: string) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
  const bg = hex(opts.bg, '#00ff9c');
  const fg = hex(opts.fg, '#062318');
  const radius = Math.max(0, Math.min(999, Number(opts.radius) || 999));
  const border = opts.outline ? `border:2px solid ${bg};` : '';
  const fill = opts.outline ? 'transparent' : bg;
  const color = opts.outline ? bg : fg;
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="margin:0 auto"><tbody><tr><td align="center" bgcolor="${fill === 'transparent' ? '#0d1c16' : fill}" style="border-radius:${radius}px;background:${fill};${border}padding:14px 28px"><a href="${esc(href)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;color:${color};font-family:Inter,Segoe UI,Arial,sans-serif;font-weight:800;font-size:16px;line-height:20px;text-decoration:none;letter-spacing:.01em">${esc(label)}</a></td></tr></tbody></table>`;
}
