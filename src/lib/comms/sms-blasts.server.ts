/**
 * SMS blasts through Sendblue: build the list, queue it, and drip it out.
 *
 * A blast is never "send to everyone now". It is a queue of recipients that
 * the minute scheduler works through under the workspace's per-line caps
 * (Sendblue's new-contacts-per-hour and per-day limits) and only inside the
 * allowed hours in the business timezone. Every send re-checks the opt-out
 * list, so someone who replies STOP mid-blast gets nothing more.
 */
import { memberRoles } from "./dialer.server";
import { db, ensureSmsThread, isOptedOut, sendblueLine, sendblueSend } from "./sendblue.server";
import {
  SENDBLUE_RETRY_LATER_KEYS,
  preReplyIssues,
  renderSmsBody,
  sendBudget,
  sendWindowOpen,
  type SmsPacing,
} from "./sms-rules";
import {
  buildAudience,
  estimateSendingDays,
  isFullApplication,
  type Audience,
  type AudienceLead,
} from "./sms-audience";
import { sendblueConfig } from "./comms-config.server";
import { parseStoredSettings } from "../workspace-settings.functions";
import { zonedDayRangeUtc } from "../zoned-time";

const MANAGER_ROLES = ["owner", "admin", "sales_manager", "growth_ops"];
/** Per tick per line, well under Sendblue's 10 messages a second burst cap
 *  and short enough to finish inside one request. */
const MAX_PER_TICK = 10;

export async function assertCanBlast(orgId: string, userId: string) {
  const roles = await memberRoles(orgId, userId);
  if (!roles) throw new Error("You are not a member of this workspace.");
  if (!roles.some((r) => MANAGER_ROLES.includes(r)))
    throw new Error("Only owners, admins, sales managers and growth ops can send blasts.");
}

async function orgSettings(orgId: string) {
  const { data } = await db.from("organizations").select("settings").eq("id", orgId).maybeSingle();
  return parseStoredSettings((data?.settings ?? {}) as Record<string, unknown>);
}

const pacingOf = (s: ReturnType<typeof parseStoredSettings>): SmsPacing => ({
  perHour: s.comms.smsPerHour,
  perDay: s.comms.smsPerDay,
  quietEndHour: s.comms.smsSendFromHour,
  quietStartHour: s.comms.smsSendUntilHour,
});

async function audienceLeads(
  orgId: string,
  a: Audience,
  timeZone: string,
): Promise<AudienceLead[]> {
  if (a.kind === "clients") return audienceClients(orgId, a);
  const out: AudienceLead[] = [];
  const PAGE = 1000;
  for (let from = 0; from < 20000; from += PAGE) {
    let q = db
      .from("leads")
      .select("id, full_name, phone, email, application_data, application_partial")
      .eq("org_id", orgId)
      .order("created_at", { ascending: true })
      .range(from, from + PAGE - 1);
    if (a.statuses?.length) q = q.in("status", a.statuses);
    if (a.crmStageIds?.length) q = q.in("crm_stage_id", a.crmStageIds);
    if (a.sources?.length) q = q.in("source_platform", a.sources);
    if (a.createdFrom || a.createdTo) {
      const tz = timeZone || "UTC";
      const { startIso, endIso } = zonedDayRangeUtc(
        a.createdFrom || "1970-01-01",
        a.createdTo || "2999-12-31",
        tz,
      );
      q = q.gte("created_at", startIso).lt("created_at", endIso);
    }
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    type Row = AudienceLead & {
      email: string | null;
      application_data: unknown;
      application_partial: boolean | null;
    };
    let rows = (data ?? []) as Row[];
    if (a.appliedNotBooked) {
      rows = rows.filter((l) => isFullApplication(l.application_data, l.application_partial));
      const booked = await leadsWithCalls(
        orgId,
        rows.map((l) => ({ id: l.id!, email: l.email })),
      );
      rows = rows.filter((l) => !booked.has(l.id!));
    }
    out.push(...rows.map((l) => ({ id: l.id, full_name: l.full_name, phone: l.phone })));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** Of these leads, the ones with any call on record (by lead or by email). */
async function leadsWithCalls(
  orgId: string,
  leads: Array<{ id: string; email: string | null }>,
): Promise<Set<string>> {
  const booked = new Set<string>();
  for (let i = 0; i < leads.length; i += 200) {
    const chunk = leads.slice(i, i + 200);
    const { data: byId } = await db
      .from("calls")
      .select("lead_id")
      .eq("org_id", orgId)
      .in(
        "lead_id",
        chunk.map((l) => l.id),
      );
    for (const c of (byId ?? []) as Array<{ lead_id: string }>) booked.add(c.lead_id);
    // Matched case-insensitively, as typed and lowercased (the two ways a
    // booking tool stores it).
    const emails = new Map<string, string>();
    const asTyped = new Set<string>();
    for (const l of chunk) {
      const raw = l.email?.trim();
      if (!raw || booked.has(l.id)) continue;
      emails.set(raw.toLowerCase(), l.id);
      asTyped.add(raw).add(raw.toLowerCase());
    }
    if (!emails.size) continue;
    const { data: byEmail } = await db
      .from("calls")
      .select("lead_email")
      .eq("org_id", orgId)
      .not("lead_email", "is", null)
      .in("lead_email", [...asTyped]);
    for (const c of (byEmail ?? []) as Array<{ lead_email: string }>) {
      const id = emails.get(c.lead_email.trim().toLowerCase());
      if (id) booked.add(id);
    }
  }
  return booked;
}

/** Clients, with their lead's number when the client has none of its own. */
async function audienceClients(orgId: string, a: Audience): Promise<AudienceLead[]> {
  let q = db
    .from("clients")
    .select("id, full_name, phone, lead_id")
    .eq("org_id", orgId)
    .order("created_at", { ascending: true })
    .limit(20000);
  if (a.clientStatuses?.length) q = q.in("status", a.clientStatuses);
  if (a.offers?.length) q = q.in("offer_name", a.offers);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const clients = (data ?? []) as Array<{
    full_name: string | null;
    phone: string | null;
    lead_id: string | null;
  }>;
  const needPhone = clients.filter((c) => !c.phone?.trim() && c.lead_id).map((c) => c.lead_id!);
  const leadPhone = new Map<string, string | null>();
  for (let i = 0; i < needPhone.length; i += 500) {
    const { data: leads } = await db
      .from("leads")
      .select("id, phone")
      .eq("org_id", orgId)
      .in("id", needPhone.slice(i, i + 500));
    for (const l of (leads ?? []) as Array<{ id: string; phone: string | null }>)
      leadPhone.set(l.id, l.phone);
  }
  return clients.map((c) => ({
    id: c.lead_id,
    full_name: c.full_name,
    phone: c.phone?.trim() || (c.lead_id ? (leadPhone.get(c.lead_id) ?? null) : null),
  }));
}

async function optedOutSet(orgId: string) {
  const { data } = await db.from("sms_opt_outs").select("phone").eq("org_id", orgId);
  return new Set(((data ?? []) as Array<{ phone: string }>).map((r) => r.phone));
}

export async function previewAudience(orgId: string, userId: string, audience: Audience) {
  await assertCanBlast(orgId, userId);
  const settings = await orgSettings(orgId);
  const leads = await audienceLeads(orgId, audience, settings.notifications.timeZone);
  const r = buildAudience(leads, await optedOutSet(orgId));
  const count = (reason: string) => r.skipped.filter((s) => s.reason === reason).length;
  return {
    matched: leads.length,
    sendable: r.sendable.length,
    skipped: {
      noPhone: count("no phone"),
      invalid: count("invalid number"),
      optedOut: count("opted out"),
      duplicate: count("duplicate number"),
    },
    sample: r.sendable.slice(0, 5).map((s) => s.fullName ?? s.phone),
    estimatedDays: estimateSendingDays(r.sendable.length, settings.comms.smsPerDay),
    perDay: settings.comms.smsPerDay,
  };
}

export async function createBlast(
  orgId: string,
  userId: string,
  input: { name: string; body: string; footer: boolean; audience: Audience },
) {
  await assertCanBlast(orgId, userId);
  const issues = preReplyIssues(input.body, input.footer);
  if (issues.length) throw new Error(issues.map((i) => i.message).join(" "));
  const line = await sendblueLine(orgId);
  if (!line) throw new Error("Add your Sendblue line on Integrations before creating a blast.");
  const settings = await orgSettings(orgId);
  const leads = await audienceLeads(orgId, input.audience, settings.notifications.timeZone);
  const r = buildAudience(leads, await optedOutSet(orgId));
  if (!r.sendable.length) throw new Error("Nobody in that list can be texted.");

  const { data: blast, error } = await db
    .from("sms_blasts")
    .insert({
      org_id: orgId,
      name: input.name.trim(),
      body: input.body.trim(),
      include_opt_out_footer: input.footer,
      audience: input.audience,
      account_id: line.id,
      status: "draft",
      created_by: userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  const rows = [
    ...r.sendable.map((s) => ({
      org_id: orgId,
      blast_id: blast.id,
      lead_id: s.leadId,
      phone: s.phone,
      full_name: s.fullName,
      status: "queued",
    })),
    // Skipped leads with a number are kept so the blast can show who was left
    // out and why. Without a number there is nothing to key them on.
    ...r.skipped
      .filter((s) => s.phone && s.reason !== "duplicate number")
      .map((s) => ({
        org_id: orgId,
        blast_id: blast.id,
        lead_id: s.leadId,
        phone: s.phone,
        full_name: s.fullName,
        status: "skipped",
        skip_reason: s.reason,
      })),
  ];
  for (let i = 0; i < rows.length; i += 500) {
    const { error: e } = await db
      .from("sms_blast_recipients")
      .upsert(rows.slice(i, i + 500), { onConflict: "blast_id,phone", ignoreDuplicates: true });
    if (e) {
      await db.from("sms_blasts").delete().eq("id", blast.id);
      throw new Error(e.message);
    }
  }
  return { blastId: blast.id as string, queued: r.sendable.length };
}

const TRANSITIONS: Record<string, { from: string[]; to: string }> = {
  start: { from: ["draft", "paused"], to: "sending" },
  pause: { from: ["sending"], to: "paused" },
  cancel: { from: ["draft", "sending", "paused"], to: "canceled" },
};

export async function changeBlastStatus(
  orgId: string,
  userId: string,
  blastId: string,
  action: keyof typeof TRANSITIONS,
) {
  await assertCanBlast(orgId, userId);
  if (action === "start" && !sendblueConfig().ok) throw new Error("Sendblue is not set up yet.");
  const t = TRANSITIONS[action];
  const patch: Record<string, unknown> = { status: t.to, updated_at: new Date().toISOString() };
  if (action === "start") patch.start_at = new Date().toISOString();
  const { data, error } = await db
    .from("sms_blasts")
    .update(patch)
    .eq("org_id", orgId)
    .eq("id", blastId)
    .in("status", t.from)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data)
    throw new Error(`This blast can't be ${action === "start" ? "started" : action + "ed"} now.`);
  if (action === "cancel")
    await db
      .from("sms_blast_recipients")
      .update({
        status: "skipped",
        skip_reason: "blast canceled",
        updated_at: new Date().toISOString(),
      })
      .eq("blast_id", blastId)
      .eq("status", "queued");
}

/* ------------------------------------------------------------------ */
/* The sender, run by the minute scheduler                              */
/* ------------------------------------------------------------------ */

async function sentSince(accountId: string, sinceIso: string) {
  const { data: blasts } = await db.from("sms_blasts").select("id").eq("account_id", accountId);
  const ids = ((blasts ?? []) as Array<{ id: string }>).map((b) => b.id);
  if (!ids.length) return 0;
  const { count } = await db
    .from("sms_blast_recipients")
    .select("id", { count: "exact", head: true })
    .in("blast_id", ids)
    .gte("sent_at", sinceIso);
  return count ?? 0;
}

type Recipient = { id: string; lead_id: string | null; phone: string; full_name: string | null };

export async function processSmsBlasts(now: Date = new Date()) {
  if (!sendblueConfig().ok) return { sent: 0 };
  const { data: blasts } = await db
    .from("sms_blasts")
    .select("id, org_id, body, include_opt_out_footer, account_id")
    .eq("status", "sending")
    .order("start_at", { ascending: true });
  let sent = 0;
  const lineBudget = new Map<string, number>();

  for (const b of (blasts ?? []) as Array<{
    id: string;
    org_id: string;
    body: string;
    include_opt_out_footer: boolean;
    account_id: string | null;
  }>) {
    const { data: line } = await db
      .from("crm_communication_accounts")
      .select("id, org_id, address_value, connection_status")
      .eq("id", b.account_id)
      .maybeSingle();
    if (!line || line.connection_status !== "connected") continue;

    const settings = await orgSettings(b.org_id);
    const pacing = pacingOf(settings);
    if (!sendWindowOpen(settings.notifications.timeZone, pacing, now)) continue;

    if (!lineBudget.has(line.id)) {
      const hour = await sentSince(line.id, new Date(now.getTime() - 3600_000).toISOString());
      const day = await sentSince(line.id, new Date(now.getTime() - 86400_000).toISOString());
      lineBudget.set(line.id, Math.min(MAX_PER_TICK, sendBudget(hour, day, pacing)));
    }
    let budget = lineBudget.get(line.id)!;
    if (budget <= 0) continue;

    const { data: queue } = await db
      .from("sms_blast_recipients")
      .select("id, lead_id, phone, full_name")
      .eq("blast_id", b.id)
      .eq("status", "queued")
      .order("id", { ascending: true })
      .limit(budget);

    for (const r of (queue ?? []) as Recipient[]) {
      if (budget <= 0) break;
      // Claim it, so two overlapping ticks cannot both send.
      const { data: claimed } = await db
        .from("sms_blast_recipients")
        .update({ status: "sending", updated_at: new Date().toISOString() })
        .eq("id", r.id)
        .eq("status", "queued")
        .select("id")
        .maybeSingle();
      if (!claimed) continue;
      if (await isOptedOut(b.org_id, r.phone)) {
        await db
          .from("sms_blast_recipients")
          .update({ status: "skipped", skip_reason: "opted out" })
          .eq("id", r.id);
        continue;
      }
      const content = renderSmsBody(b.body, { full_name: r.full_name }, b.include_opt_out_footer);
      const res = await sendblueSend({ to: r.phone, content, fromNumber: line.address_value });
      const at = new Date().toISOString();
      if (res.ok) {
        budget -= 1;
        sent += 1;
        await db
          .from("sms_blast_recipients")
          .update({
            status: "sent",
            message_handle: res.messageHandle,
            sent_at: at,
            updated_at: at,
          })
          .eq("id", r.id);
        const threadId = await ensureSmsThread(line, r.phone, r.lead_id);
        await db.from("crm_communication_messages").insert({
          org_id: b.org_id,
          thread_id: threadId,
          account_id: line.id,
          provider: "sendblue",
          external_message_id: res.messageHandle,
          direction: "outbound",
          status: "sent",
          from_address: line.address_value,
          to_addresses: [r.phone],
          body_text: content,
          sent_at: at,
          metadata: { blast_id: b.id },
        });
        await db
          .from("crm_communication_threads")
          .update({ last_message_at: at })
          .eq("id", threadId);
      } else if (
        res.httpStatus === 429 ||
        (res.errorKey && SENDBLUE_RETRY_LATER_KEYS.has(res.errorKey)) ||
        res.httpStatus === 0 ||
        res.httpStatus >= 500
      ) {
        // The line is out of budget or Sendblue is briefly unavailable: put
        // the recipient back and stop using this line this tick.
        await db
          .from("sms_blast_recipients")
          .update({ status: "queued", error: res.error, updated_at: at })
          .eq("id", r.id);
        budget = 0;
      } else {
        await db
          .from("sms_blast_recipients")
          .update({
            status: "failed",
            error: `${res.errorKey ?? ""} ${res.error}`.trim(),
            sent_at: at,
            updated_at: at,
          })
          .eq("id", r.id);
        budget -= 1; // a declined first message still counts against the line
      }
    }
    lineBudget.set(line.id, budget);

    const { count: left } = await db
      .from("sms_blast_recipients")
      .select("id", { count: "exact", head: true })
      .eq("blast_id", b.id)
      .in("status", ["queued", "sending"]);
    if (!left)
      await db
        .from("sms_blasts")
        .update({ status: "completed", completed_at: new Date().toISOString() })
        .eq("id", b.id)
        .eq("status", "sending");
  }
  return { sent };
}
