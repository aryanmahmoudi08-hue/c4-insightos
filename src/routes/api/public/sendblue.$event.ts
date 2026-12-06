/**
 * Sendblue webhooks.
 *
 *   receive  a text or iMessage from a lead → stored on their thread; STOP
 *            (and the other opt-out words) adds them to the opt-out list and
 *            pulls them from any queued blast; START removes them.
 *   status   delivery progress for a message we sent (SENT, DELIVERED,
 *            ERROR, …) → the blast recipient and the message row.
 *
 * Sendblue does not sign its webhooks (it can echo a shared secret in a
 * header whose name it does not document), so the URL registered with it
 * carries SENDBLUE_WEBHOOK_SECRET as ?token=, and anything without it is
 * rejected. Deliveries are at least once; each is recorded in
 * crm_external_events first so a repeat changes nothing.
 */
import { createFileRoute } from "@tanstack/react-router";
import { safeEqual, sendblueConfig } from "@/lib/comms/comms-config.server";
import {
  db,
  ensureSmsThread,
  leadByPhone,
  lineByNumber,
  optIn,
  optOut,
} from "@/lib/comms/sendblue.server";
import { isOptInReply, isOptOutReply } from "@/lib/comms/sms-rules";
import { toE164 } from "@/lib/comms/phone";

const ok = () => Response.json({ ok: true });
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

async function firstTime(orgId: string, eventId: string, type: string, payload: unknown) {
  const { error } = await db.from("crm_external_events").insert({
    org_id: orgId,
    provider: "sendblue",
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

async function handleReceive(p: Record<string, unknown>) {
  const line = await lineByNumber(str(p.sendblue_number) ?? str(p.to_number));
  if (!line) return; // a number not connected to any workspace
  const handle = str(p.message_handle);
  if (!handle || !(await firstTime(line.org_id, `receive:${handle}`, "sms_received", p))) return;

  // Apple-ID senders arrive as an email address; keep it as the address.
  const rawFrom = str(p.from_number) ?? str(p.number) ?? "unknown";
  const phone = toE164(rawFrom) ?? rawFrom;
  const lead = phone.startsWith("+") ? await leadByPhone(line.org_id, phone) : null;
  const threadId = await ensureSmsThread(line, phone, lead?.id ?? null);
  const now = new Date().toISOString();
  const content = str(p.content);

  await db.from("crm_communication_messages").insert({
    org_id: line.org_id,
    thread_id: threadId,
    account_id: line.id,
    provider: "sendblue",
    external_message_id: handle,
    direction: "inbound",
    status: "received",
    from_address: phone,
    to_addresses: [line.address_value],
    body_text: content,
    received_at: now,
    metadata: { service: str(p.service), media_url: str(p.media_url) },
  });
  const { data: thread } = await db
    .from("crm_communication_threads")
    .select("unread_count")
    .eq("id", threadId)
    .maybeSingle();
  await db
    .from("crm_communication_threads")
    .update({ unread_count: (thread?.unread_count ?? 0) + 1, last_message_at: now, status: "open" })
    .eq("id", threadId);

  if (phone.startsWith("+")) {
    if (p.opted_out === true || isOptOutReply(content))
      await optOut(line.org_id, phone, p.opted_out === true ? "provider" : "reply");
    else if (isOptInReply(content)) await optIn(line.org_id, phone);
  }

  // "C" to a Call reminders text confirms the call (automations.server.ts).
  if (lead) {
    try {
      const { confirmFromReply } = await import("@/lib/automations.server");
      await confirmFromReply(db, { orgId: line.org_id, leadId: lead.id, body: content });
    } catch (err) {
      console.error("[sendblue] confirm from reply", err);
    }
  }

  if (lead) {
    const { data: activity } = await db
      .from("crm_activities")
      .insert({
        org_id: line.org_id,
        activity_type: "sms_received",
        source_type: "sendblue",
        source_id: handle,
        title: "Text received",
        payload: { body: content, service: str(p.service) },
      })
      .select("id")
      .single();
    if (activity)
      await db.from("crm_activity_targets").insert({
        org_id: line.org_id,
        activity_id: activity.id,
        entity_type: "legacy_lead",
        entity_id: lead.id,
      });
  }
}

const RECIPIENT_STATUS: Record<string, "sent" | "delivered" | "failed"> = {
  SENT: "sent",
  DELIVERED: "delivered",
  READ: "delivered",
  ERROR: "failed",
  DECLINED: "failed",
};
const MESSAGE_STATUS: Record<string, string> = {
  QUEUED: "queued",
  ACCEPTED: "sending",
  PENDING: "sending",
  SENT: "sent",
  DELIVERED: "delivered",
  READ: "read",
  ERROR: "failed",
  DECLINED: "failed",
};

async function handleStatus(p: Record<string, unknown>) {
  const handle = str(p.message_handle);
  const status = (str(p.status) ?? "").toUpperCase();
  if (!handle || !status) return;
  const { data: message } = await db
    .from("crm_communication_messages")
    .select("id, org_id, status")
    .eq("provider", "sendblue")
    .eq("external_message_id", handle)
    .maybeSingle();
  if (!message) return;
  if (!(await firstTime(message.org_id, `status:${handle}:${status}`, "sms_status", p))) return;

  const error = str(p.error_message) ?? str(p.error_reason);
  const msgStatus = MESSAGE_STATUS[status];
  // Never move a delivered message back to sent if callbacks cross.
  if (msgStatus && !(message.status === "delivered" && msgStatus === "sent"))
    await db
      .from("crm_communication_messages")
      .update({ status: msgStatus, error_message: error, updated_at: new Date().toISOString() })
      .eq("id", message.id);

  const rStatus = RECIPIENT_STATUS[status];
  if (rStatus) {
    let q = db
      .from("sms_blast_recipients")
      .update({
        status: rStatus,
        error: rStatus === "failed" ? error : null,
        updated_at: new Date().toISOString(),
      })
      .eq("message_handle", handle);
    if (rStatus === "sent") q = q.in("status", ["sending", "sent"]);
    await q;
  }

  const phone = toE164(str(p.number) ?? str(p.to_number));
  if (phone && (p.opted_out === true || str(p.error_key) === "OPTED_OUT"))
    await optOut(message.org_id, phone, "provider");
}

export const Route = createFileRoute("/api/public/sendblue/$event")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        if (params.event !== "receive" && params.event !== "status")
          return new Response("Not found", { status: 404 });
        const cfg = sendblueConfig();
        if (!cfg.ok) return new Response("Sendblue not configured", { status: 503 });
        const token = new URL(request.url).searchParams.get("token") ?? "";
        if (!safeEqual(token, cfg.config.webhookSecret))
          return new Response("Unauthorized", { status: 401 });

        const p = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!p) return new Response("Bad request", { status: 400 });
        try {
          if (params.event === "receive") await handleReceive(p);
          else await handleStatus(p);
          return ok();
        } catch (err) {
          console.error(`[sendblue] ${params.event}`, err);
          // 5xx makes Sendblue retry (up to 3 times).
          return new Response("Error", { status: 500 });
        }
      },
    },
  },
});
