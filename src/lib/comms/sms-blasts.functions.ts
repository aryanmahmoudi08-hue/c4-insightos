import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const AudienceSchema = z.object({
  kind: z.enum(["leads", "clients"]).optional(),
  appliedNotBooked: z.boolean().optional(),
  clientStatuses: z.array(z.string().max(60)).max(20).optional(),
  offers: z.array(z.string().max(200)).max(30).optional(),
  statuses: z.array(z.string().max(40)).max(20).optional(),
  crmStageIds: z.array(z.string().uuid()).max(50).optional(),
  sources: z.array(z.string().max(80)).max(30).optional(),
  createdFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  createdTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

export const previewBlastAudienceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ orgId: z.string().uuid(), audience: AudienceSchema }).parse(d))
  .handler(async ({ data, context }) => {
    const { previewAudience } = await import("./sms-blasts.server");
    return previewAudience(data.orgId, context.userId, data.audience);
  });

export const createBlastFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        orgId: z.string().uuid(),
        name: z.string().trim().min(1).max(120),
        body: z.string().trim().min(1).max(1000),
        footer: z.boolean(),
        audience: AudienceSchema,
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { createBlast } = await import("./sms-blasts.server");
    return createBlast(data.orgId, context.userId, data);
  });

export const changeBlastStatusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        orgId: z.string().uuid(),
        blastId: z.string().uuid(),
        action: z.enum(["start", "pause", "cancel"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { changeBlastStatus } = await import("./sms-blasts.server");
    await changeBlastStatus(data.orgId, context.userId, data.blastId, data.action);
    return { ok: true };
  });
