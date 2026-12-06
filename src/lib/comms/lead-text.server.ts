/**
 * A rep texting one lead from the Inbox, through the workspace's Sendblue
 * line. The same checks as a blast, applied to one message:
 *   - the rep may message this lead (lead-claims.ts); a pool lead is claimed
 *     by texting it, and the text counts as reaching out
 *   - the lead hasn't opted out
 *   - before the lead has ever replied: Sendblue's first-message rules (no
 *     links, numbers, emails, 300 characters) and the workspace's sending
 *     hours. Once they have replied it's a conversation, and neither applies.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { parseStoredSettings } from "../workspace-settings.functions";
import { markLeadWorked, prepareContact } from "../lead-claims.server";
import {
  db,
  ensureSmsThread,
  isOptedOut,
  sendblueLine,
  sendblueSend,
  type SendResult,
} from "./sendblue.server";
import { SENDBLUE_RETRY_LATER_KEYS, preReplyIssues, sendWindowOpen } from "./sms-rules";
import { toE164 } from "./phone";

export const MAX_TEXT_CHARS = 1600;

async function leadHasReplied(orgId: string, leadId: string) {
  const { data: threads } = await db
    .from("crm_communication_threads")
    .select("id")
    .eq("org_id", orgId)
    .eq("legacy_lead_id", leadId)
    .eq("channel", "sms");
  const ids = ((threads ?? []) as Array<{ id: string }>).map((t) => t.id);
  if (!ids.length) return false;
  const { data } = await db
    .from("crm_communication_messages")
    .select("id")
    .in("thread_id", ids)
    .eq("direction", "inbound")
    .limit(1);
  return !!data?.length;
}

export type TextOutcome =
  | { ok: true; messageId: string }
  /** retry: the same text may go through later (quiet hours, line at its cap). */
  | { ok: false; retry: boolean; reason: string };

/**
 * One text to one lead from the workspace's Sendblue line, with every check a
 * text needs: their number, the opt-out list, and before they've ever replied
 * Sendblue's first-message rules and the workspace's sending hours. Recorded
 * on their thread. Whoever calls it has already decided they may be texted.
 */
export async function sendTextToLead(
  input: {
    orgId: string;
    leadId: string;
    body: string;
    createdBy?: string | null;
    metadata?: Record<string, unknown>;
  },
  send: (i: {
    to: string;
    content: string;
    fromNumber: string;
  }) => Promise<SendResult> = sendblueSend,
  now: Date = new Date(),
): Promise<TextOutcome> {
  const body = input.body.trim();
  if (!body) return { ok: false, retry: false, reason: "The message is empty." };
  if (body.length > MAX_TEXT_CHARS)
    return { ok: false, retry: false, reason: `Texts can be up to ${MAX_TEXT_CHARS} characters.` };
  const line = await sendblueLine(input.orgId);
  if (!line)
    return {
      ok: false,
      retry: false,
      reason: "Texting isn't set up: add a Sendblue line on Integrations.",
    };
  const { data: lead } = await db
    .from("leads")
    .select("phone")
    .eq("org_id", input.orgId)
    .eq("id", input.leadId)
    .maybeSingle();
  const to = toE164(lead?.phone);
  if (!to)
    return {
      ok: false,
      retry: false,
      reason: lead?.phone ? `Can't text "${lead.phone}".` : "This lead has no phone number.",
    };
  if (await isOptedOut(input.orgId, to))
    return {
      ok: false,
      retry: false,
      reason: "They replied STOP, so they can't be texted until they reply START.",
    };

  if (!(await leadHasReplied(input.orgId, input.leadId))) {
    const issues = preReplyIssues(body, false);
    if (issues.length)
      return { ok: false, retry: false, reason: `They haven't replied yet. ${issues[0].message}` };
    const { data: org } = await db
      .from("organizations")
      .select("settings")
      .eq("id", input.orgId)
      .maybeSingle();
    const s = parseStoredSettings((org?.settings ?? {}) as Record<string, unknown>);
    const pacing = {
      perHour: s.comms.smsPerHour,
      perDay: s.comms.smsPerDay,
      quietEndHour: s.comms.smsSendFromHour,
      quietStartHour: s.comms.smsSendUntilHour,
    };
    if (!sendWindowOpen(s.notifications.timeZone, pacing, now))
      return s.notifications.timeZone
        ? {
            ok: false,
            retry: true,
            reason: `First texts go out between ${pacing.quietEndHour}:00 and ${pacing.quietStartHour}:00 business time.`,
          }
        : {
            ok: false,
            retry: false,
            reason: "Set the business time zone in Settings before texting new leads.",
          };
  }

  const res = await send({ to, content: body, fromNumber: line.address_value });
  if (!res.ok)
    return {
      ok: false,
      retry: !!res.errorKey && SENDBLUE_RETRY_LATER_KEYS.has(res.errorKey),
      reason: `Sendblue didn't send it: ${res.error}`,
    };

  const at = new Date().toISOString();
  const threadId = await ensureSmsThread(
    { id: line.id, org_id: input.orgId, address_value: line.address_value },
    to,
    input.leadId,
  );
  const { data: msg, error } = await db
    .from("crm_communication_messages")
    .insert({
      org_id: input.orgId,
      thread_id: threadId,
      account_id: line.id,
      provider: "sendblue",
      external_message_id: res.messageHandle,
      direction: "outbound",
      status: "sent",
      from_address: line.address_value,
      to_addresses: [to],
      body_text: body,
      sent_at: at,
      created_by: input.createdBy ?? null,
      metadata: input.metadata ?? {},
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  await db.from("crm_communication_threads").update({ last_message_at: at }).eq("id", threadId);
  return { ok: true, messageId: msg.id as string };
}

/** A rep texting one lead from the Inbox. Texting a pool lead claims it and counts as reaching out. */
export async function sendLeadText(
  input: { orgId: string; userId: string; leadId: string; body: string },
  send: (i: {
    to: string;
    content: string;
    fromNumber: string;
  }) => Promise<SendResult> = sendblueSend,
  now: Date = new Date(),
): Promise<{ messageId: string }> {
  const body = input.body.trim();
  if (!body) throw new Error("Write a message first.");
  if (body.length > MAX_TEXT_CHARS)
    throw new Error(`Texts can be up to ${MAX_TEXT_CHARS} characters.`);
  if (!(await sendblueLine(input.orgId)))
    throw new Error("Texting isn't set up: add a Sendblue line on Integrations.");

  await prepareContact(supabaseAdmin, input, now);
  const r = await sendTextToLead(
    {
      orgId: input.orgId,
      leadId: input.leadId,
      body,
      createdBy: input.userId,
      metadata: { source: "inbox" },
    },
    send,
    now,
  );
  if (!r.ok)
    throw new Error(
      r.reason.startsWith("First texts")
        ? `${r.reason} Call them instead, or text once it opens.`
        : r.reason,
    );
  // Opening the thread to reply means it's been read.
  await db
    .from("crm_communication_threads")
    .update({ unread_count: 0 })
    .eq("org_id", input.orgId)
    .eq("legacy_lead_id", input.leadId)
    .eq("channel", "sms");
  await markLeadWorked(supabaseAdmin, { ...input, via: "text" });
  return { messageId: r.messageId };
}
