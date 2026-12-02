/**
 * Saving a hand-logged payment. Same shape as every processor handler —
 * amount_cents in USD with the original figures kept, then announced like
 * any other payment — so a Venmo logged here and a Stripe charge from its
 * webhook land in the ledger, totals and Discord the same way.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { LogPaymentInput } from "./manual-payments.functions";
import { resourcePermission } from "./resource-permission.server";

export async function logManualPayment(input: LogPaymentInput, userId: string) {
  const perm = await resourcePermission(input.orgId, userId, "payments");
  if (!perm.member) throw new Error("You are not a member of this workspace.");
  if (!perm.can_edit)
    throw new Error(
      "You don't have permission to log payments. Ask an owner to give you edit access to Payments.",
    );

  const { data: client } = await supabaseAdmin
    .from("clients")
    .select("id")
    .eq("org_id", input.orgId)
    .eq("id", input.clientId)
    .maybeSingle();
  if (!client) throw new Error("That client isn't in this workspace.");

  // Noon UTC on the chosen day, so the date doesn't shift across time zones.
  const collectedAt = new Date(`${input.collectedOn}T12:00:00Z`);
  if (Number.isNaN(collectedAt.getTime())) throw new Error("That date isn't valid.");
  if (collectedAt.getTime() > Date.now() + 36 * 3600e3)
    throw new Error("A payment can't be logged for a future date.");

  const reference = input.reference || null;
  if (reference) {
    const { data: dupe } = await supabaseAdmin
      .from("payments")
      .select("id")
      .eq("org_id", input.orgId)
      .eq("processor" as never, input.processor)
      .eq("external_id", reference)
      .maybeSingle();
    if (dupe) throw new Error("A payment with that reference is already logged.");
  }

  const { normalizePaymentToUsd } = await import("./fx.server");
  const normalized = await normalizePaymentToUsd(
    input.amountCents,
    input.currency,
    collectedAt.toISOString(),
  );

  const { data: saved, error } = await supabaseAdmin
    .from("payments")
    .insert({
      org_id: input.orgId,
      client_id: input.clientId,
      amount_cents: normalized.amountCents,
      currency: normalized.currency,
      original_amount_cents: input.amountCents,
      original_currency: input.currency,
      fx_rate: normalized.fxRate,
      fx_rate_date: normalized.fxRateDate,
      fx_source: normalized.fxSource,
      status: input.status,
      collected_at: collectedAt.toISOString(),
      source_connector: "manual",
      processor: input.processor,
      payment_type: input.paymentType,
      external_id: reference,
      failure_reason: input.status === "failed" ? input.failureReason || "Not recorded" : null,
      raw: { via: "manual", logged_by: userId, note: input.note || null },
    } as never)
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  const { announcePayment } = await import("./payment-events.server");
  await announcePayment(input.orgId, (saved as { id: string }).id);
  return { id: (saved as { id: string }).id };
}
