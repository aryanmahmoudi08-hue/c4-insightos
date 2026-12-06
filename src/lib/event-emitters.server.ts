/**
 * Events fired by something a person did inside AscendOS: ticking the
 * confirmation touchpoint, submitting a closer's post-call form, submitting a
 * setter's EOD. Each is best-effort and never throws — the action it follows
 * has already been saved.
 */
import { TOUCHPOINT_LABELS, type Touchpoint } from "./call-confirmations";
import {
  db,
  fireOnce,
  leadSummary,
  loadNotificationSettings,
  memberName,
  type LeadSummary,
} from "./notify.server";
import { followUpEventType, followUpLoggedType } from "./scheduler-rules";
import { bookedVia } from "./lead-card";

/** Name and phone from the Calendly delivery that created a booking. */
async function calendlyInvitee(orgId: string, inviteeUri: string) {
  const { data } = await db
    .from("raw_payloads")
    .select("payload")
    .eq("org_id", orgId)
    .eq("connector_id", "calendly")
    .eq("external_id", inviteeUri)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const inv = ((data?.payload as { payload?: Record<string, unknown> } | null)?.payload ??
    {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return { name: str(inv.name), phone: str(inv.text_reminder_number) };
}

/** The fields every call-shaped event carries. */
export async function callPayload(orgId: string, callId: string) {
  const { data: call } = await db
    .from("calls")
    .select(
      "id, lead_id, lead_email, scheduled_for, closer_id, closer_name, setter_id, meeting_link, status, cancelled, source_connector, created_at, external_id",
    )
    .eq("org_id", orgId)
    .eq("id", callId)
    .maybeSingle();
  if (!call) return null;
  const [lead, setterName, closerFromId] = await Promise.all([
    leadSummary(orgId, { leadId: call.lead_id, email: call.lead_email }),
    memberName(orgId, call.setter_id),
    call.closer_name ? Promise.resolve(null) : memberName(orgId, call.closer_id),
  ]);
  // A booking with no lead record (Calendly delivered it before lead linking
  // existed, or linking failed) still has the invitee's name and phone on
  // the delivery Calendly sent, so every call message can name the person.
  const shown: Record<string, unknown> = { ...lead };
  if (
    (!shown.full_name || !shown.phone) &&
    call.source_connector === "calendly" &&
    call.external_id
  ) {
    const invitee = await calendlyInvitee(orgId, call.external_id as string);
    if (!shown.full_name && invitee.name) shown.full_name = invitee.name;
    if (!shown.phone && invitee.phone) shown.phone = invitee.phone;
    if (!shown.email && call.lead_email) shown.email = call.lead_email;
  }
  return {
    call,
    payload: {
      call_id: call.id,
      lead_id: lead.id,
      lead: shown,
      lead_email: call.lead_email ?? lead.email,
      scheduled_for: call.scheduled_for,
      closer_name: call.closer_name ?? closerFromId,
      setter_name: setterName,
      meeting_link: call.meeting_link,
      booked_via: bookedVia(call.source_connector, setterName, lead.source_platform),
    } as Record<string, unknown>,
  };
}

/**
 * A touchpoint was ticked. If it is the one the workspace treats as
 * "confirmed", fire call.confirmed — once per call per booking time, so
 * unticking and re-ticking does not ping the channel twice.
 */
export async function notifyTouchpointMarked(
  orgId: string,
  callId: string,
  touchpoint: Touchpoint,
) {
  try {
    const settings = await loadNotificationSettings(orgId);
    if (settings.confirmTouchpoint !== touchpoint) return;
    const built = await callPayload(orgId, callId);
    if (!built) return;
    const key = `${callId}:${built.call.scheduled_for ?? ""}`;
    await fireOnce(
      orgId,
      "call.confirmed",
      key,
      { type: "call", id: callId },
      {
        ...built.payload,
        touchpoint,
        touchpoint_label: TOUCHPOINT_LABELS[touchpoint],
        time_zone: settings.timeZone || null,
      },
    );
  } catch (err) {
    console.error("notifyTouchpointMarked:", err);
  }
}

/** A closer submitted the post-call form: every answer, in readable form. */
export async function notifyCloserPostCall(orgId: string, callId: string) {
  try {
    const { data: call } = await db
      .from("calls")
      .select(
        "id, lead_id, lead_email, closer_name, scheduled_for, eod_lead_status, offer_made, cash_collected_cents, contract_value_cents, original_currency, payment_plan, call_summary, recording_url, requested_followup_at, followup_amount_pitched_cents, followup_reason, followup_reason_other, followup_notes, payment_followup_at, payment_followup_amount_cents, payment_followup_method, payment_followup_notes",
      )
      .eq("org_id", orgId)
      .eq("id", callId)
      .maybeSingle();
    if (!call) return;
    const [{ data: objections }, lead, settings] = await Promise.all([
      db.from("call_objections").select("objection").eq("org_id", orgId).eq("call_id", callId),
      leadSummary(orgId, { leadId: call.lead_id, email: call.lead_email }),
      loadNotificationSettings(orgId),
    ]);
    await fireOnce(
      orgId,
      "closer.post_call_submitted",
      callId,
      { type: "call", id: callId },
      {
        call_id: call.id,
        lead_id: lead.id,
        lead,
        lead_email: call.lead_email,
        closer_name: call.closer_name,
        scheduled_for: call.scheduled_for,
        lead_status: call.eod_lead_status,
        offer_made: call.offer_made,
        cash_collected_cents: call.cash_collected_cents,
        contract_value_cents: call.contract_value_cents,
        currency: call.original_currency,
        payment_plan: call.payment_plan,
        objections: ((objections ?? []) as Array<{ objection: string }>).map((o) => o.objection),
        call_summary: call.call_summary,
        recording_url: call.recording_url,
        requested_followup_at: call.requested_followup_at,
        followup_amount_pitched_cents: call.followup_amount_pitched_cents,
        followup_reason: call.followup_reason_other || call.followup_reason,
        followup_notes: call.followup_notes,
        time_zone: settings.timeZone || null,
      },
    );

    // A follow-up posts to its closer channel when it is logged; the
    // scheduler posts "FOLLOW UP ASAP" at its due time, linking this one.
    const followUpType = followUpEventType(call.eod_lead_status);
    if (followUpType && call.requested_followup_at) {
      await fireOnce(
        orgId,
        followUpLoggedType(followUpType),
        `${call.id}:${call.requested_followup_at}`,
        { type: "call", id: callId },
        followUpPayload(call, lead, settings.timeZone),
      );
    }

    // Money still owed: post it to #payment-follow-ups now; the scheduler
    // posts "COLLECT PAYMENT ASAP" at the due time, linking this one.
    if (call.payment_followup_at) {
      await fireOnce(
        orgId,
        "payment.followup_logged",
        `${call.id}:${call.payment_followup_at}`,
        { type: "call", id: callId },
        paymentFollowUpPayload(call, lead, settings.timeZone),
      );
    }
  } catch (err) {
    console.error("notifyCloserPostCall:", err);
  }
}

/** The fields both follow-up messages (logged, and due) carry. */
export function followUpPayload(
  c: Record<string, unknown>,
  lead: LeadSummary,
  timeZone: string | null | undefined,
): Record<string, unknown> {
  return {
    call_id: c.id,
    lead_id: lead.id,
    lead,
    lead_email: c.lead_email,
    closer_name: c.closer_name,
    requested_followup_at: c.requested_followup_at,
    followup_amount_pitched_cents: c.followup_amount_pitched_cents,
    followup_reason: c.followup_reason_other || c.followup_reason,
    followup_notes: c.followup_notes,
    currency: c.original_currency,
    time_zone: timeZone || null,
  };
}

/** The fields both payment follow-up messages (logged, and due) carry. */
export function paymentFollowUpPayload(
  c: Record<string, unknown>,
  lead: LeadSummary,
  timeZone: string | null | undefined,
): Record<string, unknown> {
  return {
    call_id: c.id,
    lead_id: lead.id,
    lead,
    lead_email: c.lead_email,
    closer_name: c.closer_name,
    lead_status: c.eod_lead_status,
    cash_collected_cents: c.cash_collected_cents,
    contract_value_cents: c.contract_value_cents,
    payment_followup_at: c.payment_followup_at,
    payment_followup_amount_cents: c.payment_followup_amount_cents,
    payment_followup_method: c.payment_followup_method,
    payment_followup_notes: c.payment_followup_notes,
    currency: c.original_currency,
    time_zone: timeZone || null,
  };
}

/** A setter or dialer submitted their EOD. */
export async function notifySetterEod(orgId: string, activityId: string) {
  try {
    const { data: row } = await db
      .from("setter_activity")
      .select("*")
      .eq("org_id", orgId)
      .eq("id", activityId)
      .maybeSingle();
    if (!row) return;
    const { org_id: _org, user_id: _user, ...fields } = row as Record<string, unknown>;
    await fireOnce(
      orgId,
      "setter.eod_submitted",
      activityId,
      { type: "setter_activity", id: activityId },
      fields,
    );
  } catch (err) {
    console.error("notifySetterEod:", err);
  }
}
