/**
 * Resend inbound mail for support tickets.
 * Verifies Svix signatures, matches a ticket, and strips quoted replies.
 * Never logs secrets, codes, or full message bodies.
 */
import crypto from 'crypto';

const TICKET_ID_RE = /\b(LZ-[A-Z0-9]{4,12})\b/i;
const PLUS_ADDR_RE = /(?:^|<)\s*support\+([A-Za-z0-9-]+)@lokizenith\.com\s*(?:>|$)/i;
const SUBJECT_ID_RE = /\[Ticket\s+(LZ-[A-Z0-9]{4,12})\]/i;
const MSG_ID_TICKET_RE = /<(LZ-[A-Z0-9]{4,12})-\d+@lokizenith\.com>/i;

export function webhookSecret(): string {
  return String(process.env.RESEND_WEBHOOK_SECRET || '').trim();
}

export function normalizeEmail(raw: string): string {
  const s = String(raw || '').trim();
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim().toLowerCase();
}

export function extractTicketId(input: {
  to?: string[];
  receivedFor?: string[];
  subject?: string;
  inReplyTo?: string;
  references?: string;
}): string {
  const addrs = [...(input.to || []), ...(input.receivedFor || [])];
  for (const addr of addrs) {
    const plus = String(addr || '').match(PLUS_ADDR_RE);
    if (plus) return plus[1].toUpperCase();
  }
  const subject = String(input.subject || '');
  const fromSubject = subject.match(SUBJECT_ID_RE);
  if (fromSubject) return fromSubject[1].toUpperCase();
  for (const header of [input.inReplyTo, input.references]) {
    const m = String(header || '').match(MSG_ID_TICKET_RE);
    if (m) return m[1].toUpperCase();
  }
  const loose = subject.match(TICKET_ID_RE);
  if (loose) return loose[1].toUpperCase();
  return '';
}

export function stripQuotedEmail(raw: string): string {
  let text = String(raw || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return '';
  // If we were given HTML, drop tags conservatively.
  if (/<[a-z][\s\S]*>/i.test(text) && !text.includes('\n>')) {
    text = text
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<\/li>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'");
  }
  const cutPatterns = [
    /\nOn .+wrote:\s*$/i,
    /\nFrom:\s.+\nSent:\s/i,
    /\n-----Original Message-----/i,
    /\n_{5,}\s*$/i,
    /\n—+\s*Original Message\s*—+/i,
    /\nGet Outlook for /i,
    /\nSent from my (iPhone|iPad|Android)/i,
    /\n________________________________/i,
    /\nLokizenith Support\s*</i,
    /\nThis message was sent by Lokizenith Support/i,
    /\nReply to this email to answer/i,
  ];
  const lines = text.split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const rest = [line, ...lines.slice(i + 1)].join('\n');
    if (/^\s*>/.test(line) && kept.some((l) => l.trim())) break;
    let cut = false;
    for (const re of cutPatterns) {
      if (re.test('\n' + rest) && re.exec('\n' + line + (lines[i + 1] ? '\n' + lines[i + 1] : ''))) {
        // fall through to more precise checks below
      }
    }
    if (/^\s*On .+wrote:\s*$/i.test(line)) break;
    if (/^\s*From:\s.+/i.test(line) && /Sent:/i.test(lines[i + 1] || '')) break;
    if (/^\s*-----Original Message-----/i.test(line)) break;
    if (/^\s*Get Outlook for /i.test(line)) break;
    if (/^\s*Sent from my (iPhone|iPad|Android)/i.test(line)) break;
    if (/^\s*_{5,}\s*$/.test(line) || /^\s*________________________________/.test(line)) break;
    if (/^\s*This message was sent by Lokizenith Support/i.test(line)) break;
    if (/^\s*Reply to this email to answer/i.test(line)) break;
    if (/^--\s*$/.test(line)) break;
    kept.push(line);
    void cut;
  }
  return kept.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);
}

export function looksLikeAutomatedMail(from: string, subject: string, text: string): boolean {
  const addr = normalizeEmail(from);
  const local = addr.split('@')[0] || '';
  if (/^(mailer-daemon|postmaster|no-?reply|noreply|notifications|bounce|auto(?:mated)?)$/i.test(local)) return true;
  if (/\b(out of office|automatic reply|auto-reply|undeliverable|delivery status)\b/i.test(subject || '')) return true;
  if (!String(text || '').trim()) return true;
  return false;
}

/** Verify a Resend/Svix webhook. Returns the parsed payload or throws. */
export function verifyResendWebhook(
  rawPayload: string,
  headers: { id?: string; timestamp?: string; signature?: string },
  secret = webhookSecret(),
): Record<string, unknown> {
  if (!secret) throw new Error('webhook_secret_missing');
  const id = String(headers.id || '').trim();
  const timestamp = String(headers.timestamp || '').trim();
  const signatureHeader = String(headers.signature || '').trim();
  if (!id || !timestamp || !signatureHeader) throw new Error('webhook_headers_missing');
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) throw new Error('webhook_timestamp_invalid');
  const skew = Math.abs(Date.now() / 1000 - ts);
  if (skew > 5 * 60) throw new Error('webhook_timestamp_stale');

  let keyB64 = secret;
  if (keyB64.startsWith('whsec_')) keyB64 = keyB64.slice(6);
  const key = Buffer.from(keyB64, 'base64');
  const signed = `${id}.${timestamp}.${rawPayload}`;
  const expected = crypto.createHmac('sha256', key).update(signed).digest('base64');
  const candidates = signatureHeader
    .split(' ')
    .map((part) => {
      const comma = part.indexOf(',');
      return comma >= 0 ? part.slice(comma + 1) : part.replace(/^v1,/i, '');
    })
    .filter(Boolean);
  const expectedBuf = Buffer.from(expected);
  const ok = candidates.some((c) => {
    const got = Buffer.from(c);
    return got.length === expectedBuf.length && crypto.timingSafeEqual(got, expectedBuf);
  });
  if (!ok) throw new Error('webhook_signature_invalid');
  const parsed = JSON.parse(rawPayload);
  if (!parsed || typeof parsed !== 'object') throw new Error('webhook_payload_invalid');
  return parsed as Record<string, unknown>;
}

export function signResendWebhook(
  rawPayload: string,
  secret: string,
  opts?: { id?: string; timestamp?: number },
): { id: string; timestamp: string; signature: string } {
  const id = opts?.id || 'msg_test_' + crypto.randomBytes(8).toString('hex');
  const timestamp = String(opts?.timestamp ?? Math.floor(Date.now() / 1000));
  let keyB64 = secret;
  if (keyB64.startsWith('whsec_')) keyB64 = keyB64.slice(6);
  const key = Buffer.from(keyB64, 'base64');
  const sig = crypto.createHmac('sha256', key).update(`${id}.${timestamp}.${rawPayload}`).digest('base64');
  return { id, timestamp, signature: `v1,${sig}` };
}

export async function fetchReceivedEmail(
  emailId: string,
): Promise<{ text: string; html: string; from: string; to: string[]; subject: string; headers: Record<string, string> } | null> {
  const key = String(process.env.RESEND_API_KEY || '').trim();
  const id = String(emailId || '').trim();
  if (!key || !id) return null;
  const r = await fetch('https://api.resend.com/emails/receiving/' + encodeURIComponent(id), {
    headers: {
      Authorization: `Bearer ${key}`,
      'User-Agent': 'Mozilla/5.0 (compatible; LokizenithAI/1.0; +https://lokizenith.com)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    console.error('[Support] inbound fetch failed', r.status);
    return null;
  }
  const j = (await r.json()) as any;
  const headers: Record<string, string> = {};
  if (j?.headers && typeof j.headers === 'object') {
    for (const [k, v] of Object.entries(j.headers)) headers[String(k).toLowerCase()] = String(v ?? '');
  }
  return {
    text: String(j?.text || ''),
    html: String(j?.html || ''),
    from: String(j?.from || ''),
    to: Array.isArray(j?.to) ? j.to.map(String) : [],
    subject: String(j?.subject || ''),
    headers,
  };
}
