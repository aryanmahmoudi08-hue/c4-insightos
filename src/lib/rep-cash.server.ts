/**
 * Verified cash per rep, the "Who sold this?" list, and rep payment
 * submissions (rep-credit.ts has the crediting rules).
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { collectFxPairs, usdCentsForRow, type HistoricalFxRateMap } from "./currency";
import { logManualPayment } from "./manual-payments.server";
import type { LogPaymentInput } from "./manual-payments.functions";
import { SETTER_ROSTER_ROLES } from "./payments-ledger";
import { resourcePermission } from "./resource-permission.server";
import {
  creditPayments,
  reportedVsVerified,
  type CreditCall,
  type CreditMember,
  type CreditPayment,
} from "./rep-credit";
import type { SubmitPaymentInput } from "./rep-cash.functions";

// payment_submissions and several payments columns are ahead of the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any;

const chunks = <T>(xs: T[], n = 200) =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

async function inChunks<T>(
  ids: string[],
  query: (ids: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (const part of chunks([...new Set(ids)])) {
    const { data, error } = await query(part);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
  }
  return out;
}

async function requireMember(orgId: string, userId: string) {
  const perm = await resourcePermission(orgId, userId, "payments");
  if (!perm.member) throw new Error("You are not a member of this workspace.");
  return perm;
}

type PaymentRow = CreditPayment & {
  collected_at: string;
  processor: string | null;
  original_amount_cents: number | null;
  original_currency: string | null;
};

export type UnassignedPayment = {
  id: string;
  amountCents: number;
  collectedAt: string;
  processor: string | null;
  clientName: string | null;
};

export async function repCashReport(orgId: string, userId: string, from: string, to: string) {
  await requireMember(orgId, userId);
  const fromISO = `${from}T00:00:00Z`;
  const toISO = `${to}T23:59:59Z`;

  const [{ data: memberRows, error: mErr }, { data: payRows, error: pErr }] = await Promise.all([
    db.from("team_members").select("id, name, role, user_id, calendar_email").eq("org_id", orgId),
    db
      .from("payments")
      .select(
        "id, amount_cents, status, client_id, call_id, closer_member_id, setter_member_id, collected_at, processor, original_amount_cents, original_currency",
      )
      .eq("org_id", orgId)
      .in("status", ["paid", "partial"])
      .gte("collected_at", fromISO)
      .lte("collected_at", toISO)
      .limit(10000),
  ]);
  if (mErr) throw new Error(mErr.message);
  if (pErr) throw new Error(pErr.message);
  const members = (memberRows ?? []) as CreditMember[];
  const payments = (payRows ?? []) as PaymentRow[];

  // Partial refunds come off the payment they refunded.
  const partialIds = payments.filter((p) => p.status === "partial").map((p) => p.id);
  const refunds = await inChunks<{ payment_id: string; amount_cents: number | null }>(
    partialIds,
    (ids) =>
      db
        .from("payment_disputes")
        .select("payment_id, amount_cents")
        .eq("org_id", orgId)
        .eq("kind", "refund")
        .in("payment_id", ids),
  );
  const refundedBy = new Map<string, number>();
  for (const r of refunds)
    refundedBy.set(r.payment_id, (refundedBy.get(r.payment_id) ?? 0) + (r.amount_cents ?? 0));
  for (const p of payments) p.refunded_cents = refundedBy.get(p.id) ?? 0;

  const clients = await inChunks<{
    id: string;
    lead_id: string | null;
    full_name: string | null;
    email: string | null;
  }>(
    payments.map((p) => p.client_id).filter((x): x is string => !!x),
    (ids) =>
      db.from("clients").select("id, lead_id, full_name, email").eq("org_id", orgId).in("id", ids),
  );
  // Call reports carry the lead's email even when no lead was picked.
  // Matched case-insensitively in rep-credit.ts; fetched as stored and
  // lower-cased, which covers how emails are typed in practice.
  const clientEmails = [
    ...new Set(
      clients.flatMap((c) => {
        const e = c.email?.trim();
        return e ? [e, e.toLowerCase()] : [];
      }),
    ),
  ];
  const leadIds = clients.map((c) => c.lead_id).filter((x): x is string => !!x);
  const CALL_COLS =
    "id, lead_id, lead_email, closed, scheduled_for, closer_name, setter_id, setter_member_id, self_booked, host_email, host_name";
  const [callsByLead, callsByEmail, leads] = await Promise.all([
    inChunks<CreditCall>(leadIds, (ids) =>
      db.from("calls").select(CALL_COLS).eq("org_id", orgId).in("lead_id", ids),
    ),
    inChunks<CreditCall>(clientEmails, (emails) =>
      db.from("calls").select(CALL_COLS).eq("org_id", orgId).in("lead_email", emails),
    ),
    inChunks<{
      id: string;
      assigned_setter_id: string | null;
      dm_setter_member_id: string | null;
    }>(leadIds, (ids) =>
      db
        .from("leads")
        .select("id, assigned_setter_id, dm_setter_member_id")
        .eq("org_id", orgId)
        .in("id", ids),
    ),
  ]);
  const dealCalls = [...new Map([...callsByLead, ...callsByEmail].map((c) => [c.id, c])).values()];
  const credit = creditPayments({
    payments,
    clients,
    calls: dealCalls,
    leadSetter: Object.fromEntries(leads.map((l) => [l.id, l.assigned_setter_id])),
    leadOwner: Object.fromEntries(leads.map((l) => [l.id, l.dm_setter_member_id])),
    members,
  });

  // Reported cash: what closers put on their call reports for calls in the
  // range — the same basis the Closer page uses — converted to USD.
  const { data: reportRows, error: rErr } = await db
    .from("calls")
    .select("closer_name, cash_collected_cents, original_currency, created_at")
    .eq("org_id", orgId)
    .gte("scheduled_for", fromISO)
    .lte("scheduled_for", toISO)
    .gt("cash_collected_cents", 0)
    .limit(10000);
  if (rErr) throw new Error(rErr.message);
  const reports = (reportRows ?? []) as Array<{
    closer_name: string | null;
    cash_collected_cents: number | null;
    original_currency: string | null;
    created_at: string | null;
  }>;
  const { getHistoricalFxRate } = await import("./fx.server");
  const rates: HistoricalFxRateMap = {};
  for (const pair of collectFxPairs(
    reports,
    (r) => r.original_currency,
    (r) => r.created_at?.slice(0, 10),
  )) {
    rates[`${pair.currency}|${pair.date}`] = await getHistoricalFxRate(pair.currency, pair.date);
  }
  const reportedByName: Record<string, number> = {};
  let fxIncomplete = false;
  for (const r of reports) {
    if (!r.closer_name) continue;
    const usd = usdCentsForRow(
      r.cash_collected_cents,
      r.original_currency,
      r.created_at?.slice(0, 10),
      rates,
    );
    if (usd.excluded) fxIncomplete = true;
    reportedByName[r.closer_name] = (reportedByName[r.closer_name] ?? 0) + usd.usd;
  }

  const clientName = new Map(clients.map((c) => [c.id, c.full_name]));
  const unassignedSet = new Set(credit.unassigned);
  const unassigned: UnassignedPayment[] = payments
    .filter((p) => unassignedSet.has(p.id))
    .map((p) => ({
      id: p.id,
      amountCents:
        p.status === "partial" ? p.amount_cents - (p.refunded_cents ?? 0) : p.amount_cents,
      collectedAt: p.collected_at,
      processor: p.processor,
      clientName: p.client_id ? (clientName.get(p.client_id) ?? null) : null,
    }))
    .sort((a, b) => b.collectedAt.localeCompare(a.collectedAt));

  return {
    verifiedCents: credit.verifiedCents,
    reps: Object.values(credit.byMember),
    closers: reportedVsVerified(reportedByName, credit, members),
    unassigned,
    via: credit.via,
    fxIncomplete,
  };
}

async function checkReps(
  orgId: string,
  closerMemberId: string | null,
  setterMemberId: string | null,
) {
  const ids = [closerMemberId, setterMemberId].filter((x): x is string => !!x);
  if (!ids.length) return;
  const { data } = await db
    .from("team_members")
    .select("id, role")
    .eq("org_id", orgId)
    .in("id", ids);
  const roleOf = new Map(
    ((data ?? []) as Array<{ id: string; role: string }>).map((r) => [r.id, r.role]),
  );
  if (closerMemberId && roleOf.get(closerMemberId) !== "closer")
    throw new Error("That closer isn't on this workspace's roster.");
  if (setterMemberId && !SETTER_ROSTER_ROLES.includes(roleOf.get(setterMemberId) ?? ""))
    throw new Error("That setter isn't on this workspace's roster.");
}

/** Credit a payment to a closer and setter (the "Who sold this?" list). */
export async function assignPaymentReps(
  input: {
    orgId: string;
    paymentId: string;
    closerMemberId: string | null;
    setterMemberId: string | null;
  },
  userId: string,
) {
  const perm = await requireMember(input.orgId, userId);
  if (!perm.can_edit) throw new Error("You need edit access to Payments to credit a payment.");
  await checkReps(input.orgId, input.closerMemberId, input.setterMemberId);
  const { error } = await db
    .from("payments")
    .update({ closer_member_id: input.closerMemberId, setter_member_id: input.setterMemberId })
    .eq("org_id", input.orgId)
    .eq("id", input.paymentId);
  if (error) throw new Error(error.message);
  return { ok: true };
}

/** A rep submits a payment; nothing counts until it's approved. */
export async function submitPayment(input: SubmitPaymentInput, userId: string) {
  await requireMember(input.orgId, userId);
  const { data: client } = await db
    .from("clients")
    .select("id")
    .eq("org_id", input.orgId)
    .eq("id", input.clientId)
    .maybeSingle();
  if (!client) throw new Error("That client isn't in this workspace.");
  await checkReps(input.orgId, input.closerMemberId ?? null, input.setterMemberId ?? null);
  const day = new Date(`${input.collectedOn}T12:00:00Z`).getTime();
  if (!Number.isFinite(day)) throw new Error("That date isn't valid.");
  if (day > Date.now() + 36 * 3600e3) throw new Error("A payment can't be for a future date.");
  const reference = input.reference?.trim() || null;
  if (reference) {
    const [{ data: logged }, { data: pending }] = await Promise.all([
      db
        .from("payments")
        .select("id")
        .eq("org_id", input.orgId)
        .eq("processor", input.processor)
        .eq("external_id", reference)
        .maybeSingle(),
      db
        .from("payment_submissions")
        .select("id")
        .eq("org_id", input.orgId)
        .eq("processor", input.processor)
        .eq("reference", reference)
        .neq("status", "rejected")
        .maybeSingle(),
    ]);
    if (logged || pending) throw new Error("A payment with that reference is already in.");
  }
  const { data, error } = await db
    .from("payment_submissions")
    .insert({
      org_id: input.orgId,
      submitted_by: userId,
      client_id: input.clientId,
      amount_cents: input.amountCents,
      currency: input.currency,
      collected_on: input.collectedOn,
      processor: input.processor,
      payment_type: input.paymentType,
      reference,
      note: input.note?.trim() || null,
      closer_member_id: input.closerMemberId ?? null,
      setter_member_id: input.setterMemberId ?? null,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return { id: (data as { id: string }).id };
}

type SubmissionRow = {
  id: string;
  org_id: string;
  submitted_by: string;
  client_id: string;
  amount_cents: number;
  currency: LogPaymentInput["currency"];
  collected_on: string;
  processor: LogPaymentInput["processor"];
  payment_type: LogPaymentInput["paymentType"];
  reference: string | null;
  note: string | null;
  closer_member_id: string | null;
  setter_member_id: string | null;
  status: string;
};

/** Approve (logs it as a real payment) or reject (with a reason). */
export async function reviewSubmission(
  input: { orgId: string; submissionId: string; decision: "approve" | "reject"; reason?: string },
  userId: string,
) {
  const perm = await requireMember(input.orgId, userId);
  if (!perm.can_edit) throw new Error("You need edit access to Payments to review submissions.");
  const { data, error } = await db
    .from("payment_submissions")
    .select("*")
    .eq("org_id", input.orgId)
    .eq("id", input.submissionId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const s = data as SubmissionRow | null;
  if (!s) throw new Error("That submission no longer exists.");
  if (s.status !== "pending") throw new Error(`That submission was already ${s.status}.`);

  if (input.decision === "reject") {
    const reason = input.reason?.trim();
    if (!reason) throw new Error("Say why it's rejected, so the rep can fix it.");
    const { error: upErr } = await db
      .from("payment_submissions")
      .update({
        status: "rejected",
        reviewed_by: userId,
        reviewed_at: new Date().toISOString(),
        reject_reason: reason,
      })
      .eq("id", s.id)
      .eq("status", "pending");
    if (upErr) throw new Error(upErr.message);
    return { status: "rejected" as const };
  }

  // Claim it first, so two reviewers can't log the same payment twice.
  const { data: claimed, error: claimErr } = await db
    .from("payment_submissions")
    .update({ status: "approved", reviewed_by: userId, reviewed_at: new Date().toISOString() })
    .eq("id", s.id)
    .eq("status", "pending")
    .select("id");
  if (claimErr) throw new Error(claimErr.message);
  if (!claimed?.length) throw new Error("Someone else already reviewed that submission.");
  try {
    const saved = await logManualPayment(
      {
        orgId: s.org_id,
        clientId: s.client_id,
        amountCents: s.amount_cents,
        currency: s.currency,
        collectedOn: s.collected_on,
        processor: s.processor,
        paymentType: s.payment_type,
        status: "paid",
        reference: s.reference ?? undefined,
        note: s.note ?? undefined,
        closerMemberId: s.closer_member_id,
        setterMemberId: s.setter_member_id,
      },
      userId,
      { submitted_by: s.submitted_by, submission_id: s.id },
    );
    await db.from("payment_submissions").update({ payment_id: saved.id }).eq("id", s.id);
    return { status: "approved" as const, paymentId: saved.id };
  } catch (e) {
    // Put it back in the queue rather than marking it approved with no payment.
    await db
      .from("payment_submissions")
      .update({ status: "pending", reviewed_by: null, reviewed_at: null })
      .eq("id", s.id);
    throw e;
  }
}
