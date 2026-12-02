import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { LogPaymentSchema } from "./manual-payments.functions";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Verified cash per rep, reported vs verified per closer, and the payments
 *  nobody is credited with, for a date range. */
export const repCashFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ orgId: z.string().uuid(), from: Day, to: Day }).parse(d))
  .handler(async ({ data, context }) => {
    const { repCashReport } = await import("./rep-cash.server");
    return repCashReport(data.orgId, context.userId, data.from, data.to);
  });

export const assignPaymentRepsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        orgId: z.string().uuid(),
        paymentId: z.string().uuid(),
        closerMemberId: z.string().uuid().nullable(),
        setterMemberId: z.string().uuid().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { assignPaymentReps } = await import("./rep-cash.server");
    return assignPaymentReps(data, context.userId);
  });

export const SubmitPaymentSchema = LogPaymentSchema.omit({ status: true, failureReason: true });
export type SubmitPaymentInput = z.infer<typeof SubmitPaymentSchema>;

/** A rep submits a payment they took (Zelle, wire, e-Transfer…) for approval. */
export const submitPaymentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => SubmitPaymentSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { submitPayment } = await import("./rep-cash.server");
    return submitPayment(data, context.userId);
  });

export const reviewSubmissionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        orgId: z.string().uuid(),
        submissionId: z.string().uuid(),
        decision: z.enum(["approve", "reject"]),
        reason: z.string().trim().max(300).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { reviewSubmission } = await import("./rep-cash.server");
    return reviewSubmission(data, context.userId);
  });
