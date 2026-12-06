/**
 * Sending email from Ascend OS through Resend. One path for everything that
 * sends (a rep from the Inbox, a mentee reminder from the scheduler):
 *   - from the workspace's verified sending domain (Integrations -> Email)
 *   - never to an address that unsubscribed, hard-bounced or complained
 *   - with an unsubscribe link and one-click List-Unsubscribe header
 *   - recorded on the lead's email thread, so it shows in their conversation
 * Replies go to the same address and come back through the Resend webhook.
 *
 * Every function takes the database client first, so the integration tests
 * run them against a throwaway database; `send` is injected the same way.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { resendConfig } from "./comms-config.server";
import { resendSend, type SendEmailInput, type SendEmailResult } from "./resend.server";
import {
  MAX_EMAIL_CHARS,
  MAX_SUBJECT_CHARS,
  SUPPRESSED_TEXT,
  formatFrom,
  normalizeEmail,
  renderEmail,
} from "./email-rules";
import { displayNames, markLeadWorked, prepareContact } from "../lead-claims.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- crm_* and email_* tables are ahead of the generated types
type Db = any;
export type Send = (input: SendEmailInput) => Promise<SendEmailResult>;

export type EmailAccount = {
  id: string;
  org_id: string;
  address_value: string;
  display_name: string | null;
};

/** The workspace's verified sending address, if it has one. */
export async function emailAccount(db: Db, orgId: string): Promise<EmailAccount | null> {
  const { data } = await db
    .from("crm_communication_accounts")
    .select("id, org_id, address_value, display_name")
    .eq("org_id", orgId)
    .eq("provider", "resend")
    .eq("connection_status", "connected")
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data as EmailAccount | null) ?? null;
}

export async function isSuppressed(db: Db, orgId: string, email: string) {
  const { data } = await db
    .from("email_suppressions")
    .select("reason")
    .eq("org_id", orgId)
    .eq("email", email)
    .maybeSingle();
  return (data?.reason as string | undefined) ?? null;
}

export async function suppress(
  db: Db,
  input: {
    orgId: string;
    email: string;
    reason: "unsubscribe" | "bounce" | "complaint" | "manual";
    detail?: string | null;
    messageId?: string | null;
  },
) {
  const email = normalizeEmail(input.email);
  if (!email) return;
  await db.from("email_suppressions").upsert(
    {
      org_id: input.orgId,
      email,
      reason: input.reason,
      detail: input.detail ?? null,
      message_id: input.messageId ?? null,
    },
    { onConflict: "org_id,email", ignoreDuplicates: true },
  );
}

/** The email thread between this address and the workspace's sending address. */
export async function ensureEmailThread(
  db: Db,
  account: EmailAccount,
  email: string,
  leadId: string | null,
  subject: string | null,
): Promise<string> {
  const externalThreadId = `email:${email}:${account.address_value}`;
  const { data: existing } = await db
    .from("crm_communication_threads")
    .select("id, legacy_lead_id")
    .eq("account_id", account.id)
    .eq("external_thread_id", externalThreadId)
    .maybeSingle();
  if (existing) {
    if (!existing.legacy_lead_id && leadId)
      await db
        .from("crm_communication_threads")
        .update({ legacy_lead_id: leadId })
        .eq("id", existing.id);
    return existing.id as string;
  }
  const { data: created, error } = await db
    .from("crm_communication_threads")
    .insert({
      org_id: account.org_id,
      account_id: account.id,
      channel: "email",
      external_thread_id: externalThreadId,
      legacy_lead_id: leadId,
      subject,
      status: "open",
      metadata: { email, from: account.address_value },
    })
    .select("id")
    .single();
  if (error?.code === "23505") return ensureEmailThread(db, account, email, leadId, subject);
  if (error) throw new Error(error.message);
  return created.id as string;
}

export function unsubscribeUrl(baseUrl: string, messageId: string, token: string) {
  return `${baseUrl}/api/public/email-unsubscribe?m=${messageId}&t=${token}`;
}

/**
 * Sends one email and records it. Checks the address and the do-not-email
 * list; whoever calls it has already decided this person may be emailed.
 * The message row is written before the send, so a failure is on record too.
 */
export async function sendWorkspaceEmail(
  db: Db,
  input: {
    orgId: string;
    to: string;
    subject: string;
    body: string;
    leadId: string | null;
    senderName?: string | null;
    createdBy?: string | null;
    source: "inbox" | "mentee_reminder" | "automation";
    /** Stored on the message, e.g. which automation sent it. */
    metadata?: Record<string, unknown>;
    /** Same key, same email: Resend drops a repeat within 24 hours. */
    idempotencyKey?: string;
  },
  send: Send = resendSend,
): Promise<{ messageId: string; threadId: string }> {
  const subject = input.subject.replace(/[\r\n]+/g, " ").trim();
  const body = input.body.trim();
  if (!subject) throw new Error("Add a subject.");
  if (subject.length > MAX_SUBJECT_CHARS)
    throw new Error(`Subjects can be up to ${MAX_SUBJECT_CHARS} characters.`);
  if (!body) throw new Error("Write the email first.");
  if (body.length > MAX_EMAIL_CHARS)
    throw new Error(`Emails can be up to ${MAX_EMAIL_CHARS.toLocaleString()} characters.`);

  const cfg = resendConfig();
  if (!cfg.ok) throw new Error("Email isn't set up on this deployment.");
  const account = await emailAccount(db, input.orgId);
  if (!account)
    throw new Error("Email isn't set up: verify a sending domain on Integrations -> Email.");
  const to = normalizeEmail(input.to);
  if (!to) throw new Error(input.to ? `Can't email "${input.to}".` : "No email address.");
  const blocked = await isSuppressed(db, input.orgId, to);
  if (blocked) throw new Error(SUPPRESSED_TEXT[blocked] ?? SUPPRESSED_TEXT.manual);

  const threadId = await ensureEmailThread(db, account, to, input.leadId, subject);
  const messageId = randomUUID();
  const token = randomBytes(24).toString("base64url");
  const unsub = unsubscribeUrl(cfg.config.baseUrl, messageId, token);
  const { text, html } = renderEmail({ body, unsubscribeUrl: unsub });
  const from = formatFrom(input.senderName || account.display_name, account.address_value);

  const now = new Date().toISOString();
  const { error: insertError } = await db.from("crm_communication_messages").insert({
    id: messageId,
    org_id: input.orgId,
    thread_id: threadId,
    account_id: account.id,
    provider: "resend",
    direction: "outbound",
    status: "sending",
    subject,
    from_address: account.address_value,
    to_addresses: [to],
    body_text: body,
    created_by: input.createdBy ?? null,
    metadata: { ...(input.metadata ?? {}), source: input.source, unsub: token, from },
  });
  if (insertError) throw new Error(insertError.message);

  const res = await send({
    from,
    to,
    subject,
    text,
    html,
    replyTo: account.address_value,
    headers: {
      "List-Unsubscribe": `<${unsub}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
    tags: [{ name: "source", value: input.source }],
    idempotencyKey: input.idempotencyKey ?? messageId,
  });
  if (!res.ok) {
    await db
      .from("crm_communication_messages")
      .update({ status: "failed", error_message: res.error, updated_at: now })
      .eq("id", messageId);
    throw new Error(`Resend didn't send it: ${res.error}`);
  }
  await db
    .from("crm_communication_messages")
    .update({ status: "sent", external_message_id: res.id, sent_at: now, updated_at: now })
    .eq("id", messageId);
  await db
    .from("crm_communication_threads")
    .update({ last_message_at: now, subject })
    .eq("id", threadId);
  return { messageId, threadId };
}

/** A rep emailing one lead from the Inbox. Emailing a pool lead claims it and counts as reaching out. */
export async function sendLeadEmail(
  db: Db,
  input: { orgId: string; userId: string; leadId: string; subject: string; body: string },
  send: Send = resendSend,
  now: Date = new Date(),
): Promise<{ messageId: string }> {
  if (!input.subject.trim()) throw new Error("Add a subject.");
  if (!input.body.trim()) throw new Error("Write the email first.");
  const { lead } = await prepareContact(db, input, now);
  if (!lead.email) throw new Error("This lead has no email address.");
  const names = await displayNames(db, [input.userId]);
  const { messageId } = await sendWorkspaceEmail(
    db,
    {
      orgId: input.orgId,
      to: lead.email,
      subject: input.subject,
      body: input.body,
      leadId: input.leadId,
      senderName: names.get(input.userId) ?? null,
      createdBy: input.userId,
      source: "inbox",
    },
    send,
  );
  await markLeadWorked(db, { ...input, via: "email" }, now);
  return { messageId };
}
