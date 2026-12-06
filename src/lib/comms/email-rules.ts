/**
 * Email rules with no I/O: what counts as an address or a domain, how a
 * rep's plain message becomes the email that goes out (text and HTML, with
 * the unsubscribe line), how a reply is trimmed for the thread, and how a
 * Resend event moves a message's status. The sending and storing are in
 * lead-email.server.ts; the webhook in resend-webhook.server.ts.
 */

export const MAX_SUBJECT_CHARS = 200;
export const MAX_EMAIL_CHARS = 20_000;

/** Why an address can't be emailed, by email_suppressions.reason. */
export const SUPPRESSED_TEXT: Record<string, string> = {
  unsubscribe: "They unsubscribed from emails.",
  bounce: "Their address bounced, so it can't be emailed.",
  complaint: "They marked an email as spam, so they can't be emailed.",
  manual: "Their address is on the do-not-email list.",
};

const EMAIL =
  /^[^\s@<>()[\]\\,;:"]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** The address lowercased and trimmed, or null when it isn't one. */
export function normalizeEmail(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s || s.length > 254) return null;
  return EMAIL.test(s) ? s : null;
}

export function domainOf(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase();
}

/** A domain someone typed, cleaned up (no scheme, path, or trailing dot), or null. */
export function normalizeDomain(raw: string): string | null {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/\.$/, "");
  if (s.length > 253) return null;
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(s) ? s : null;
}

/** The part before the @: letters, digits, dot, dash, underscore, plus. */
export function validLocalPart(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  return /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/.test(s) && !s.includes("..") ? s : null;
}

/** `Name <address>`, with anything in the name that would break the header removed. */
export function formatFrom(name: string | null | undefined, address: string): string {
  const clean = (name ?? "")
    .replace(/[\r\n"<>\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return clean ? `"${clean}" <${address}>` : address;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

/** Plain text as HTML: escaped, links clickable, blank lines as paragraphs. */
export function textToHtml(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((para) => {
      const escaped = escapeHtml(para);
      const linked = escaped.replace(URL_RE, (u) => `<a href="${u}">${u}</a>`);
      return `<p style="margin:0 0 14px">${linked.replace(/\n/g, "<br>")}</p>`;
    })
    .join("\n");
}

/**
 * The email that goes out for a message a person wrote: their words, then a
 * quiet unsubscribe line. Both parts are given, so mail apps that show plain
 * text get the same message.
 */
export function renderEmail(input: { body: string; unsubscribeUrl: string; senderName?: string }) {
  const body = input.body.trim();
  const footer = `Don't want emails like this? Unsubscribe: ${input.unsubscribeUrl}`;
  const text = `${body}\n\n--\n${footer}\n`;
  const html = `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
${textToHtml(body)}
<p style="margin:28px 0 0;font-size:12px;color:#777">Don't want emails like this? <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#777">Unsubscribe</a>.</p>
</body></html>`;
  return { text, html };
}

/** "Re: subject", without stacking Re: Re:. */
export function replySubject(subject: string | null | undefined): string {
  const s = (subject ?? "").trim();
  if (!s) return "";
  return /^re:/i.test(s) ? s : `Re: ${s}`;
}

/**
 * A reply without the quoted email under it: stops at "On … wrote:", a
 * forwarded/original-message marker, or the first run of ">" lines. Keeps the
 * whole text if trimming would leave nothing.
 */
export function stripQuotedReply(text: string | null | undefined): string {
  const src = (text ?? "").replace(/\r\n/g, "\n");
  const lines = src.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (/^>/.test(t)) break;
    if (/^-{2,}\s*(original message|forwarded message)/i.test(t)) break;
    if (/^_{5,}$/.test(t)) break;
    if (/^from:\s.+/i.test(t) && out.length && /^(sent|date):\s/i.test((lines[i + 1] ?? "").trim()))
      break;
    // "On Mon, Dec 7, 2026 at 9:14 AM Dana Reed <dana@x.com> wrote:" — sometimes wrapped.
    const joined = `${t} ${(lines[i + 1] ?? "").trim()}`;
    if (/^on\s.+wrote:$/i.test(t) || (/^on\s/i.test(t) && /wrote:$/i.test(joined))) break;
    out.push(line);
  }
  const trimmed = out.join("\n").trim();
  return trimmed || src.trim();
}

/** HTML to readable text, for a reply that came without a text part. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type EmailStatus =
  "queued" | "sending" | "sent" | "delivered" | "opened" | "clicked" | "failed" | "bounced";

/** What a Resend email event means for the message, if anything. */
export const EVENT_STATUS: Record<string, EmailStatus> = {
  "email.sent": "sent",
  "email.delivered": "delivered",
  "email.opened": "opened",
  "email.clicked": "clicked",
  "email.bounced": "bounced",
  "email.failed": "failed",
  "email.suppressed": "failed",
};

const RANK: Record<string, number> = {
  queued: 0,
  sending: 1,
  sent: 2,
  delivered: 3,
  opened: 4,
  clicked: 5,
};

/**
 * The status after an event. Events can arrive out of order, so a message
 * only moves forward (delivered never goes back to sent), and a bounce or
 * failure is final.
 */
export function nextEmailStatus(current: string, incoming: EmailStatus): string {
  if (current === "bounced" || current === "failed") return current;
  if (incoming === "bounced" || incoming === "failed") return incoming;
  return (RANK[incoming] ?? -1) > (RANK[current] ?? -1) ? incoming : current;
}

/** Whether a bounce means the address is dead (vs. a full mailbox). */
export function isHardBounce(bounce: { type?: unknown } | null | undefined): boolean {
  const t = typeof bounce?.type === "string" ? bounce.type.toLowerCase() : "";
  // Resend reports Permanent / Temporary / Undetermined; only Permanent is final.
  return t === "permanent";
}
