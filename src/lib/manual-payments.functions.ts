import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PAYMENT_TYPE_KEYS, PROCESSOR_KEYS } from "./payments-ledger";

export const LogPaymentSchema = z.object({
  orgId: z.string().uuid(),
  clientId: z.string().uuid(),
  /** In the currency below, in cents. */
  amountCents: z.number().int().positive().max(100_000_000_00),
  currency: z.enum(["USD", "CAD", "EUR", "GBP"]),
  /** yyyy-mm-dd, the day the money arrived (or the attempt failed). */
  collectedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  processor: z.enum(PROCESSOR_KEYS),
  paymentType: z.enum(PAYMENT_TYPE_KEYS).nullable(),
  status: z.enum(["paid", "failed"]),
  failureReason: z.string().trim().max(300).optional(),
  reference: z.string().trim().max(200).optional(),
  note: z.string().trim().max(1000).optional(),
  /** team_members ids, from the roster. */
  closerMemberId: z.string().uuid().nullable().optional(),
  setterMemberId: z.string().uuid().nullable().optional(),
});
export type LogPaymentInput = z.infer<typeof LogPaymentSchema>;

/** A payment that arrived outside any connected processor — a Venmo, a
 *  Zelle, an e-Transfer, a wire, a crypto transfer — logged by hand. */
export const logPaymentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => LogPaymentSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { logManualPayment } = await import("./manual-payments.server");
    return logManualPayment(data, context.userId);
  });
