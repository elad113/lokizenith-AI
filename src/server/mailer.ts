/**
 * Transactional mail for Lokizenith Support.
 * From display name is always "Lokizenith Support".
 * One sender for every message: Lokizenith Support <support@lokizenith.com>
 * with Reply-To set to the same address so ticket replies can be threaded back.
 * Configure with (first match wins):
 *   RESEND_API_KEY
 *   BREVO_API_KEY
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS
 * EMAIL_FROM defaults to support@lokizenith.com; EMAIL_FROM_NAME defaults to Lokizenith Support.
 * Never log secrets or message bodies that include codes/tokens.
 */
const SUPPORT_NAME = String(process.env.EMAIL_FROM_NAME || process.env.MAIL_FROM_NAME || 'Lokizenith Support').trim() || 'Lokizenith Support';
const DEFAULT_FROM_ADDRESS = 'support@lokizenith.com';

export const MAIL_SENDER_NAME = SUPPORT_NAME;

/** LZ_MAIL_DRYRUN=1: nothing leaves the server (used for local testing). */
export function mailDryRun(): boolean { return String(process.env.LZ_MAIL_DRYRUN || '') === '1'; }
export function mailProvider(): 'resend' | 'brevo' | 'smtp' | 'dryrun' | 'none' {
  if (mailDryRun()) return 'dryrun';
  if (String(process.env.RESEND_API_KEY || '').trim()) return 'resend';
  if (String(process.env.BREVO_API_KEY || process.env.SENDINBLUE_API_KEY || '').trim()) return 'brevo';
  if (String(process.env.SMTP_HOST || '').trim() && String(process.env.SMTP_PASS || process.env.SMTP_PASSWORD || '').trim()) return 'smtp';
  return 'none';
}
/** Display names only: no address characters, quotes or line breaks (prevents header injection / spoofed addresses). */
export function cleanSenderName(raw: unknown): string {
  return String(raw || '').replace(/[<>"\r\n\u0000-\u001f@:;,\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

export function mailConfigured(): boolean {
  return mailDryRun() || Boolean(
    String(process.env.RESEND_API_KEY || '').trim() ||
      String(process.env.BREVO_API_KEY || process.env.SENDINBLUE_API_KEY || '').trim() ||
      (String(process.env.SMTP_HOST || '').trim() && String(process.env.SMTP_PASS || process.env.SMTP_PASSWORD || '').trim())
  );
}

export function mailFromAddress(): string {
  const raw = String(process.env.EMAIL_FROM || DEFAULT_FROM_ADDRESS).replace(/[<>\r\n]/g, '').trim();
  const emailOnly = raw.includes('<') ? (raw.split('<').pop() || '').replace('>', '').trim() : raw;
  return emailOnly || DEFAULT_FROM_ADDRESS;
}

export function mailFromHeader(): string {
  return `${SUPPORT_NAME} <${mailFromAddress()}>`;
}

/** Default display / signature name when the admin does not set a custom sender name. */
export const DEFAULT_SUPPORT_SENDER = 'Lokizenith Support';
export function supportSenderName(raw?: unknown): string {
  return cleanSenderName(raw) || DEFAULT_SUPPORT_SENDER;
}

/** Turn a plain admin/support message into HTML paragraphs (no markdown). */
export function messageBodyHtml(text: string): string {
  return String(text || '')
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

export function supportSignatureHtml(name?: string, rtl?: boolean): string {
  const who = supportSenderName(name);
  return `<p style="margin:26px 0 0;color:#d7f6e8;font-size:15px;line-height:1.65">${rtl ? 'בברכה,' : 'Best regards,'}<br><span style="color:#00ff9c;font-weight:800">${escapeHtml(who)}</span></p>`;
}

export function brandedEmailHtml(opts: {
  preheader?: string;
  title: string;
  greeting?: string;
  bodyHtml: string;
  buttonLabel?: string;
  buttonUrl?: string;
  rules?: string[];
  /** Shown in the header, signature and footer. Custom name if given, else Lokizenith Support. */
  fromName?: string;
  /** Right-to-left layout (Hebrew etc.): body, signature and footer are aligned and worded for RTL. */
  rtl?: boolean;
}): string {
  const signer = supportSenderName(opts.fromName);
  const rtl = !!opts.rtl;
  const rules = (opts.rules || [])
    .map((r) => `<li style="margin:0 0 8px;color:#c9efe0;font-size:14px;line-height:1.55">${escapeHtml(r)}</li>`)
    .join('');
  const button =
    opts.buttonLabel && opts.buttonUrl
      ? `<p style="margin:28px 0 8px;text-align:center">
          <a href="${escapeAttr(opts.buttonUrl)}" style="display:inline-block;background:linear-gradient(135deg,#00ff9c,#00d4aa);color:#062318;font-weight:800;font-size:16px;text-decoration:none;padding:14px 28px;border-radius:999px;letter-spacing:.01em">${escapeHtml(opts.buttonLabel)}</a>
        </p>
        <p style="margin:0 0 18px;text-align:center;color:#8fb8a5;font-size:12px">Or paste this link into your browser:<br>
          <a href="${escapeAttr(opts.buttonUrl)}" style="color:#00ff9c;word-break:break-all">${escapeHtml(opts.buttonUrl)}</a>
        </p>`
      : '';
  const greeting = opts.greeting ? `<p style="margin:0 0 12px;font-size:16px;color:#e8fff4">${escapeHtml(opts.greeting)}</p>` : '';
  return `<!doctype html>
<html lang="${rtl ? 'he' : 'en'}"${rtl ? ' dir="rtl"' : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(opts.title)}</title></head>
<body style="margin:0;padding:0;background:#06110c;font-family:Inter,Segoe UI,Arial,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(opts.preheader || opts.title)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#06110c;padding:28px 12px">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%;background:linear-gradient(180deg,#0d1c16,#0a1612);border:1px solid rgba(0,255,156,.22);border-radius:22px;overflow:hidden">
        <tr><td style="padding:22px 28px 10px;background:radial-gradient(420px 120px at 0 0,rgba(0,255,156,.18),transparent)">
          <div style="font-weight:800;font-size:18px;color:#00ff9c;letter-spacing:-.03em">Lokizenith <span style="color:#e8fff4">AI</span></div>
          <div style="color:#8fb8a5;font-size:12px;margin-top:2px">by Lokiz Studios · ${escapeHtml(signer)}</div>
        </td></tr>
        <tr><td${rtl ? ' dir="rtl" align="right"' : ''} style="padding:8px 28px 8px${rtl ? ';text-align:right' : ''}">
          <h1 style="margin:12px 0 16px;font-size:24px;line-height:1.25;color:#e8fff4;letter-spacing:-.03em">${escapeHtml(opts.title)}</h1>
          ${greeting}
          <div style="color:#d7f6e8;font-size:15px;line-height:1.65">${opts.bodyHtml}</div>
          ${supportSignatureHtml(signer, rtl)}
          ${button}
          ${rules ? `<div style="margin:8px 0 0;padding:14px 16px;background:rgba(0,255,156,.06);border:1px solid rgba(0,255,156,.14);border-radius:14px">
            <div style="color:#00ff9c;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin-bottom:8px">Rules</div>
            <ul style="margin:0;padding-left:18px">${rules}</ul>
          </div>` : ''}
        </td></tr>
        <tr><td${rtl ? ' dir="rtl" align="right"' : ''} style="padding:22px 28px 26px;color:#7ea894;font-size:12px;line-height:1.6;border-top:1px solid rgba(0,255,156,.12)${rtl ? ';text-align:right' : ''}">
          ${rtl
            ? `ההודעה נשלחה על ידי ${escapeHtml(signer)} <span dir="ltr">&lt;support@lokizenith.com&gt;</span>. אפשר להשיב למייל הזה, והתשובה תגיע לצוות התמיכה.`
            : `This message was sent by ${escapeHtml(signer)} &lt;support@lokizenith.com&gt;. You can reply to this email; your reply goes to Support.
          If you did not request this, you can ignore it and your account will stay unchanged.`}
          <br><br>© Lokiz Studios · lokizenith.com
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}


const STATUS_CHIP: Record<string, { label: string; fg: string; bg: string }> = {
  open: { label: 'Open', fg: '#062318', bg: '#00ff9c' },
  awaiting_reply: { label: 'Awaiting reply', fg: '#2a2100', bg: '#ffd166' },
  answered: { label: 'Answered', fg: '#062318', bg: '#7dd3c0' },
  closed: { label: 'Closed', fg: '#e8fff4', bg: '#3d5a4e' },
};

export function ticketThreadEmailHtml(opts: {
  preheader?: string;
  title: string;
  greeting?: string;
  ticketId: string;
  status: string;
  category?: string;
  problem?: string;
  latestFrom?: string;
  latestHtml: string;
  buttonUrl: string;
  extraHtml?: string;
  fromName?: string;
}): string {
  const signer = supportSenderName(opts.fromName || opts.latestFrom);
  const chip = STATUS_CHIP[opts.status] || STATUS_CHIP.open;
  const greeting = opts.greeting ? `<p style="margin:0 0 12px;font-size:16px;color:#e8fff4">${escapeHtml(opts.greeting)}</p>` : '';
  const metaBits = [opts.category, opts.problem].filter(Boolean).map((x) => escapeHtml(String(x))).join(' · ');
  const who = opts.latestFrom ? `<div style="color:#8fb8a5;font-size:12px;margin-bottom:6px">${escapeHtml(opts.latestFrom)}</div>` : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(opts.title)}</title></head>
<body style="margin:0;padding:0;background:#06110c;font-family:Inter,Segoe UI,Arial,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(opts.preheader || opts.title)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#06110c;padding:28px 12px">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%;background:linear-gradient(180deg,#0d1c16,#0a1612);border:1px solid rgba(0,255,156,.22);border-radius:22px;overflow:hidden">
        <tr><td style="padding:22px 28px 10px;background:radial-gradient(420px 120px at 0 0,rgba(0,255,156,.18),transparent)">
          <div style="font-weight:800;font-size:18px;color:#00ff9c;letter-spacing:-.03em">Lokizenith <span style="color:#e8fff4">AI</span></div>
          <div style="color:#8fb8a5;font-size:12px;margin-top:2px">by Lokiz Studios · ${escapeHtml(signer)}</div>
        </td></tr>
        <tr><td style="padding:4px 28px 0">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr>
              <td style="padding:8px 0">
                <span style="display:inline-block;background:rgba(0,255,156,.12);border:1px solid rgba(0,255,156,.28);color:#00ff9c;font-weight:800;font-size:13px;letter-spacing:.04em;padding:5px 10px;border-radius:999px">${escapeHtml(opts.ticketId)}</span>
              </td>
              <td style="padding:8px 0;text-align:right">
                <span style="display:inline-block;background:${chip.bg};color:${chip.fg};font-weight:800;font-size:12px;padding:5px 10px;border-radius:999px">${escapeHtml(chip.label)}</span>
              </td>
            </tr>
          </table>
          ${metaBits ? `<div style="color:#8fb8a5;font-size:13px;margin:0 0 10px">${metaBits}</div>` : ''}
          <h1 style="margin:4px 0 14px;font-size:22px;line-height:1.25;color:#e8fff4;letter-spacing:-.03em">${escapeHtml(opts.title)}</h1>
          ${greeting}
        </td></tr>
        <tr><td style="padding:0 28px 8px">
          <div style="padding:14px 16px;background:rgba(0,255,156,.06);border:1px solid rgba(0,255,156,.14);border-left:3px solid #00ff9c;border-radius:14px">
            ${who}
            <div style="color:#d7f6e8;font-size:15px;line-height:1.65">${opts.latestHtml}</div>
            ${supportSignatureHtml(signer)}
          </div>
          ${opts.extraHtml || ''}
          <p style="margin:22px 0 8px;text-align:center">
            <a href="${escapeAttr(opts.buttonUrl)}" style="display:inline-block;background:linear-gradient(135deg,#00ff9c,#00d4aa);color:#062318;font-weight:800;font-size:16px;text-decoration:none;padding:14px 28px;border-radius:999px;letter-spacing:.01em">View ticket</a>
          </p>
          <p style="margin:0 0 8px;text-align:center;color:#8fb8a5;font-size:12px">Or paste this link into your browser:<br>
            <a href="${escapeAttr(opts.buttonUrl)}" style="color:#00ff9c;word-break:break-all">${escapeHtml(opts.buttonUrl)}</a>
          </p>
          <p style="margin:16px 0 8px;text-align:center;color:#00ff9c;font-size:14px;font-weight:700">Reply to this email to answer</p>
          <p style="margin:0 0 8px;text-align:center;color:#8fb8a5;font-size:12px;line-height:1.55">Your reply is added to this ticket on the site at the same time, and ${escapeHtml(SUPPORT_NAME)} writes back in this same email thread.</p>
        </td></tr>
        <tr><td style="padding:22px 28px 26px;color:#7ea894;font-size:12px;line-height:1.6;border-top:1px solid rgba(0,255,156,.12)">
          This message was sent by ${escapeHtml(signer)} &lt;support@lokizenith.com&gt;.
          <br><br>© Lokiz Studios · lokizenith.com
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

export function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
export function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/'/g, '&#39;');
}

export async function sendSupportEmail(opts: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
  tags?: { name: string; value: string }[];
  /** BUI-18: custom sender display name (the address stays the verified sender address). */
  fromName?: string;
  /** Optional explicit From address (per-bot mail). Only pass an address on a
   *  domain the provider has verified (DKIM/SPF); callers gate this. Invalid
   *  values fall back to the verified support address. */
  fromAddress?: string;
}): Promise<{ ok: true; provider: string; id?: string } | { ok: false; error: string }> {
  const to = String(opts.to || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { ok: false, error: 'Invalid destination.' };
  if (!mailConfigured()) return { ok: false, error: 'Mail is not configured.' };

  const customName = supportSenderName(opts.fromName);
  const wantedFrom = String(opts.fromAddress || '').replace(/[<>\r\n]/g, '').trim().toLowerCase();
  const fromAddr = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(wantedFrom) ? wantedFrom : mailFromAddress() || 'support@lokizenith.com';
  const fromHeader = `${customName} <${fromAddr}>`;
  if (mailDryRun()) { console.log('[Mail] DRY RUN, not sent'); return { ok: true, provider: 'dryrun', id: 'dry_' + Date.now().toString(36) }; }
  const replyToAddr = String(opts.replyTo || fromAddr).replace(/[<>\r\n]/g, '').trim() || fromAddr;
  const replyToHeader = `${customName} <${replyToAddr}>`;
  const extraHeaders = opts.headers && Object.keys(opts.headers).length ? { ...opts.headers } : undefined;

  const resendKey = String(process.env.RESEND_API_KEY || '').trim();
  if (resendKey) {
    const payload: Record<string, unknown> = {
      from: fromHeader,
      to: [to],
      reply_to: replyToAddr,
      subject: opts.subject,
      html: opts.html,
      text: opts.text,
    };
    if (extraHeaders) payload.headers = extraHeaders;
    if (opts.tags && opts.tags.length) payload.tags = opts.tags;
    const post = async (body: Record<string, unknown>) => {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; LokizenithAI/1.0; +https://lokizenith.com)' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(4000),
      });
      return r;
    };
    try {
      let r = await post(payload);
      if (!r.ok && extraHeaders && extraHeaders['Message-ID'] && r.status >= 400 && r.status < 500) {
        const retry = { ...payload, headers: { ...extraHeaders } } as Record<string, unknown>;
        const h = { ...(retry.headers as Record<string, string>) };
        delete h['Message-ID'];
        if (Object.keys(h).length) retry.headers = h;
        else delete retry.headers;
        r = await post(retry);
      }
      if (!r.ok) {
        console.error('[Mail] Resend failed', r.status);
        return { ok: false, error: 'Could not send email.' };
      }
      let id: string | undefined;
      try {
        const j = await r.json() as { id?: string };
        if (j && typeof j.id === 'string') id = j.id;
      } catch {}
      return { ok: true, provider: 'resend', id };
    } catch (err) {
      console.error('[Mail] Resend error');
      return { ok: false, error: 'Could not send email.' };
    }
  }

  const brevoKey = String(process.env.BREVO_API_KEY || process.env.SENDINBLUE_API_KEY || '').trim();
  if (brevoKey) {
    try {
      const r = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': brevoKey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: customName, email: fromAddr },
          to: [{ email: to }],
          replyTo: { name: customName, email: replyToAddr },
          subject: opts.subject,
          htmlContent: opts.html,
          textContent: opts.text,
        }),
        signal: AbortSignal.timeout(4000),
      });
      if (!r.ok) {
        console.error('[Mail] Brevo failed', r.status);
        return { ok: false, error: 'Could not send email.' };
      }
      return { ok: true, provider: 'brevo' };
    } catch {
      console.error('[Mail] Brevo error');
      return { ok: false, error: 'Could not send email.' };
    }
  }

  const host = String(process.env.SMTP_HOST || '').trim();
  if (host) {
    try {
      const nodemailer = await import('nodemailer');
      const port = Number(process.env.SMTP_PORT || 587);
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465 || String(process.env.SMTP_SECURE || '') === '1',
        connectionTimeout: 4000,
        greetingTimeout: 4000,
        socketTimeout: 4000,
        auth: {
          user: String(process.env.SMTP_USER || process.env.SMTP_USERNAME || '').trim(),
          pass: String(process.env.SMTP_PASS || process.env.SMTP_PASSWORD || '').trim(),
        },
      });
      await transporter.sendMail({
        from: fromHeader,
        replyTo: replyToHeader,
        headers: extraHeaders,
        to,
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
        envelope: { from: fromAddr, to },
      });
      return { ok: true, provider: 'smtp' };
    } catch (err) {
      console.error('[Mail] SMTP error');
      return { ok: false, error: 'Could not send email.' };
    }
  }

  return { ok: false, error: 'Mail is not configured.' };
}
