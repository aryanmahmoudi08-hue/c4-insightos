import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Org = z.object({ orgId: z.string().uuid() });

export const getKitSetupFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { kitSetup } = await import("./kit.server");
    return kitSetup(supabaseAdmin, data.orgId, context.userId);
  });

export const connectKitFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ apiKey: z.string().trim().min(10).max(300) }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { connectKit } = await import("./kit.server");
    return connectKit(supabaseAdmin, data.orgId, context.userId, data.apiKey);
  });

export const disconnectKitFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { disconnectKit } = await import("./kit.server");
    return disconnectKit(supabaseAdmin, data.orgId, context.userId);
  });
