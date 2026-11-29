import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Org = z.object({ orgId: z.string().uuid() });
const Provider = z.enum(["twilio", "sendblue"]);

export const getCommsSetupFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    const { commsSetup } = await import("./comms-admin.server");
    return commsSetup(data.orgId, context.userId);
  });

export const testCommsConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ provider: Provider }).parse(d))
  .handler(async ({ data, context }) => {
    const { testConnection } = await import("./comms-admin.server");
    return testConnection(data.orgId, context.userId, data.provider);
  });

export const addCommsLineFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    Org.extend({ provider: Provider, number: z.string().trim().min(7).max(30) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { addLine } = await import("./comms-admin.server");
    await addLine(data.orgId, context.userId, data.provider, data.number);
    return { ok: true };
  });

export const removeCommsLineFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ lineId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { removeLine } = await import("./comms-admin.server");
    await removeLine(data.orgId, context.userId, data.lineId);
    return { ok: true };
  });
