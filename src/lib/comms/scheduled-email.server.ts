/**
 * Mentee payment and renewal reminders that a manager queued as email
 * (Payments -> Renewal & payment-plan communications). The scheduler calls
 * this every minute; each due reminder is taken by flipping it from queued to
 * sent before sending, so two ticks can never both send it, and is set to
 * failed with the reason if the send doesn't go through.
 */
import { resendSend } from "./resend.server";
import { sendWorkspaceEmail, type Send } from "./lead-email.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- scheduled_communications.error is ahead of the generated types
type Db = any;

const BATCH = 25;

export async function processScheduledEmails(
  db: Db,
  now: Date = new Date(),
  send: Send = resendSend,
): Promise<{ sent: number; failed: number }> {
  const { data: due, error } = await db
    .from("scheduled_communications")
    .select("id, org_id, client_id, subject, body, clients(full_name, email, lead_id)")
    .eq("channel", "email")
    .eq("send_status", "queued")
    .lte("scheduled_for", now.toISOString())
    .order("scheduled_for", { ascending: true })
    .limit(BATCH);
  if (error) throw new Error(error.message);

  let sent = 0;
  let failed = 0;
  for (const row of (due ?? []) as Array<{
    id: string;
    org_id: string;
    subject: string | null;
    body: string | null;
    clients: { full_name: string | null; email: string | null; lead_id: string | null } | null;
  }>) {
    const at = new Date().toISOString();
    const { data: taken } = await db
      .from("scheduled_communications")
      .update({ send_status: "sent", sent_at: at, error: null, updated_at: at })
      .eq("id", row.id)
      .eq("send_status", "queued")
      .select("id");
    if (!taken?.length) continue;
    try {
      if (!row.clients?.email) throw new Error("This mentee has no email address.");
      const { messageId } = await sendWorkspaceEmail(
        db,
        {
          orgId: row.org_id,
          to: row.clients.email,
          subject: row.subject ?? "A note from your coach",
          body: row.body ?? "",
          leadId: row.clients.lead_id,
          source: "mentee_reminder",
          idempotencyKey: `scheduled:${row.id}`,
        },
        send,
      );
      await db.from("scheduled_communications").update({ message_id: messageId }).eq("id", row.id);
      sent++;
    } catch (err) {
      failed++;
      await db
        .from("scheduled_communications")
        .update({
          send_status: "failed",
          sent_at: null,
          error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);
    }
  }
  return { sent, failed };
}
