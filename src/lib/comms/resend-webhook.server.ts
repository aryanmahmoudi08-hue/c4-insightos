/**
 * What Resend's webhook events do, after the route has checked the signature.
 *
 *   email.received   a reply (or any email) to a workspace's sending domain:
 *                    the body is fetched from Resend (the event only says who
 *                    and what) and added to the sender's email thread, on
 *                    their lead when the address matches one
 *   email.sent / delivered / opened / clicked
 *                    move the message forward, never back
 *   email.bounced    marks it bounced; a permanent bounce stops all email to
 *                    that address
 *   email.complained marked as spam: no more email to them
 *   email.failed / email.suppressed
 *                    marks it failed with Resend's reason
 *
 * Resend delivers at least once, repeating the same svix-id; each event is
 * recorded in crm_external_events first, so a repeat changes nothing.
 */
import { resendGetReceived, type ReceivedEmail, type ResendError } from "./resend.server";
import {
  EVENT_STATUS,
  domainOf,
  htmlToText,
  isHardBounce,
  nextEmailStatus,
  normalizeEmail,
} from "./email-rules";
import { ensureEmailThread, suppress, type EmailAccount } from "./lead-email.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- crm_* and email_* tables are ahead of the generated types
type Db = any;
type GetReceived = (id: string) => Promise<{ ok: true; data: ReceivedEmail } | ResendError>;

export type ResendEvent = {
  type: string;
  created_at?: string;
  data: Record<string, unknown>;
};

const MAX_STORED_BODY = 50_000;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** "Dana Reed <dana@x.com>" or "dana@x.com" -> "dana@x.com". */
export function bareAddress(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  const m = s.match(/<([^<>]+)>\s*$/);
  return normalizeEmail(m ? m[1] : s);
}

async function firstTime(db: Db, orgId: string, eventId: string, type: string, payload: unknown) {
  const { error } = await db.from("crm_external_events").insert({
    org_id: orgId,
    provider: "resend",
    external_event_id: eventId,
    event_type: type,
    processing_status: "processed",
    processed_at: new Date().toISOString(),
    payload,
  });
  if (error?.code === "23505") return false;
  if (error) throw new Error(error.message);
  return true;
}

/** The connected sending account an incoming email was addressed to. */
async function accountFor(db: Db, recipients: string[]): Promise<EmailAccount | null> {
  for (const r of recipients) {
    const { data } = await db
      .from("crm_communication_accounts")
      .select("id, org_id, address_value, display_name, connection_status")
      .eq("provider", "resend")
      .eq("settings->>domain", domainOf(r))
      .neq("connection_status", "disabled")
      .order("created_at", { ascending: true });
    const rows = (data ?? []) as Array<EmailAccount & { connection_status: string }>;
    const exact = rows.find((a) => a.address_value.toLowerCase() === r);
    const pick = exact ?? rows[0];
    if (pick) return pick;
  }
  return null;
}

/** The workspace's lead with this email address, newest first. */
export async function leadByEmail(db: Db, orgId: string, email: string) {
  const pattern = email.replace(/[\\%_]/g, (c) => `\\${c}`);
  const { data } = await db
    .from("leads")
    .select("id, email")
    .eq("org_id", orgId)
    .ilike("email", pattern)
    .order("created_at", { ascending: false })
    .limit(5);
  const exact = ((data ?? []) as Array<{ id: string; email: string | null }>).find(
    (l) => normalizeEmail(l.email) === email,
  );
  return exact?.id ?? null;
}

async function handleReceived(
  db: Db,
  eventId: string,
  evt: ResendEvent,
  getReceived: GetReceived,
): Promise<string> {
  const d = evt.data;
  const emailId = str(d.email_id);
  if (!emailId) return "ignored: no email_id";
  const recipients = [...list(d.to), ...list(d.received_for), ...list(d.cc)]
    .map(bareAddress)
    .filter((x): x is string => !!x);
  const account = await accountFor(db, recipients);
  if (!account) return "ignored: not a workspace's domain";
  if (!(await firstTime(db, account.org_id, `received:${emailId}`, evt.type, d)))
    return "duplicate";

  const from = bareAddress(str(d.from));
  if (!from) return "ignored: no sender";
  const r = await getReceived(emailId);
  if (!r.ok) throw new Error(`Couldn't fetch the email from Resend: ${r.error}`);
  const subject = str(r.data.subject) ?? str(d.subject);
  const text = (r.data.text?.trim() || (r.data.html ? htmlToText(r.data.html) : "")).slice(
    0,
    MAX_STORED_BODY,
  );

  const leadId = await leadByEmail(db, account.org_id, from);
  const threadId = await ensureEmailThread(db, account, from, leadId, subject);
  const at = str(d.created_at) ?? new Date().toISOString();
  const { error } = await db.from("crm_communication_messages").insert({
    org_id: account.org_id,
    thread_id: threadId,
    account_id: account.id,
    provider: "resend",
    external_message_id: `received:${emailId}`,
    direction: "inbound",
    status: "received",
    subject,
    from_address: from,
    to_addresses: recipients,
    body_text: text || null,
    received_at: at,
    metadata: { message_id: str(d.message_id) ?? str(r.data.message_id) },
  });
  if (error && error.code !== "23505") throw new Error(error.message);
  const { data: thread } = await db
    .from("crm_communication_threads")
    .select("unread_count")
    .eq("id", threadId)
    .maybeSingle();
  await db
    .from("crm_communication_threads")
    .update({ unread_count: (thread?.unread_count ?? 0) + 1, last_message_at: at, status: "open" })
    .eq("id", threadId);
  return leadId ? "reply added to lead" : "email added (no matching lead)";
}

async function handleOutboundEvent(db: Db, eventId: string, evt: ResendEvent): Promise<string> {
  const d = evt.data;
  const emailId = str(d.email_id);
  if (!emailId) return "ignored: no email_id";
  const { data: message } = await db
    .from("crm_communication_messages")
    .select("id, org_id, status, to_addresses")
    .eq("provider", "resend")
    .eq("external_message_id", emailId)
    .maybeSingle();
  if (!message) return "ignored: not sent from Ascend OS";
  if (!(await firstTime(db, message.org_id, `event:${eventId}`, evt.type, d))) return "duplicate";

  const to = bareAddress(list(message.to_addresses)[0] ?? list(d.to)[0]);
  const bounce = (d.bounce ?? null) as { type?: unknown; message?: unknown } | null;
  const incoming = EVENT_STATUS[evt.type];
  const at = str(d.created_at) ?? str(evt.created_at) ?? new Date().toISOString();

  let error: string | null = null;
  if (evt.type === "email.bounced")
    error = `Bounced${typeof bounce?.message === "string" ? `: ${bounce.message}` : ""}`.slice(
      0,
      300,
    );
  if (evt.type === "email.failed")
    error = String(
      str((d.failed as Record<string, unknown> | undefined)?.reason) ?? "Resend couldn't send it",
    ).slice(0, 300);
  if (evt.type === "email.suppressed")
    error =
      "Not sent: this address is on Resend's suppression list (an earlier bounce or spam report).";

  if (incoming) {
    const status = nextEmailStatus(message.status, incoming);
    if (status !== message.status || error)
      await db
        .from("crm_communication_messages")
        .update({
          status,
          ...(error ? { error_message: error } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", message.id);
    await db.from("crm_communication_deliveries").insert({
      org_id: message.org_id,
      message_id: message.id,
      provider: "resend",
      external_event_id: eventId,
      delivery_status: incoming,
      occurred_at: at,
      error_message: error,
      payload: d,
    });
    if (incoming === "bounced" || incoming === "failed")
      await db
        .from("scheduled_communications")
        .update({ send_status: "failed", error, updated_at: new Date().toISOString() })
        .eq("message_id", message.id);
  }

  if (to) {
    if (evt.type === "email.bounced" && isHardBounce(bounce))
      await suppress(db, {
        orgId: message.org_id,
        email: to,
        reason: "bounce",
        detail: error,
        messageId: message.id,
      });
    if (evt.type === "email.suppressed")
      await suppress(db, {
        orgId: message.org_id,
        email: to,
        reason: "bounce",
        detail: error,
        messageId: message.id,
      });
    if (evt.type === "email.complained")
      await suppress(db, {
        orgId: message.org_id,
        email: to,
        reason: "complaint",
        detail: "Marked as spam",
        messageId: message.id,
      });
  }
  return evt.type;
}

/** Applies one verified event. `eventId` is the svix-id, the same on every retry. */
export async function handleResendEvent(
  db: Db,
  eventId: string,
  evt: ResendEvent,
  getReceived: GetReceived = resendGetReceived,
): Promise<string> {
  if (!evt || typeof evt.type !== "string" || !evt.data || typeof evt.data !== "object")
    return "ignored: not an event";
  if (evt.type === "email.received") return handleReceived(db, eventId, evt, getReceived);
  if (evt.type.startsWith("email.")) return handleOutboundEvent(db, eventId, evt);
  return `ignored: ${evt.type}`;
}

/** An unsubscribe link: the message it came in, and the token only that email carried. */
export async function unsubscribeFromLink(db: Db, messageId: string, token: string) {
  const { data: message } = await db
    .from("crm_communication_messages")
    .select("id, org_id, to_addresses, metadata")
    .eq("id", messageId)
    .eq("provider", "resend")
    .eq("direction", "outbound")
    .maybeSingle();
  const expected = (message?.metadata as Record<string, unknown> | null)?.unsub;
  if (!message || typeof expected !== "string" || !safeTokenEqual(expected, token)) return null;
  const to = bareAddress(list(message.to_addresses)[0]);
  if (!to) return null;
  await suppress(db, {
    orgId: message.org_id,
    email: to,
    reason: "unsubscribe",
    detail: "Unsubscribe link",
    messageId: message.id,
  });
  return to;
}

function safeTokenEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
