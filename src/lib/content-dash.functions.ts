import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CHANNEL_IDS } from "./content-dash/channels";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Range = z.object({ from: Day, to: Day, refresh: z.boolean().optional() });
const Channel = z.enum(CHANNEL_IDS);

async function ctx(context: unknown) {
  const { supabase, userId } = context as { supabase: unknown; userId: string };
  const { activeOrgId } = await import("./active-workspace.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return { db: supabaseAdmin, orgId: await activeOrgId(supabase, userId), userId };
}

export const getContentDashSetupFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db, orgId, userId } = await ctx(context);
    const { contentDashSetup } = await import("./content-dash.server");
    return contentDashSetup(db, orgId, userId);
  });

export const setContentChannelsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ channels: z.array(Channel).max(10) }).parse(d))
  .handler(async ({ data, context }) => {
    const { db, orgId, userId } = await ctx(context);
    const { setContentChannels } = await import("./content-dash.server");
    return setContentChannels(db, orgId, userId, data.channels);
  });

export const connectWindsorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ apiKey: z.string().trim().min(10).max(300) }).parse(d))
  .handler(async ({ data, context }) => {
    const { db, orgId, userId } = await ctx(context);
    const { connectWindsor } = await import("./content-dash.server");
    return connectWindsor(db, orgId, userId, data.apiKey);
  });

export const disconnectWindsorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { db, orgId, userId } = await ctx(context);
    const { disconnectWindsor } = await import("./content-dash.server");
    return disconnectWindsor(db, orgId, userId);
  });

export const getContentChannelFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Range.extend({ platform: Channel }).parse(d))
  .handler(async ({ data, context }) => {
    const { db, orgId, userId } = await ctx(context);
    const { loadChannelReport } = await import("./content-dash.server");
    return loadChannelReport(db, orgId, userId, data.platform, data.from, data.to, !!data.refresh);
  });

export const getContentSalesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Range.parse(d))
  .handler(async ({ data, context }) => {
    const { db, orgId, userId } = await ctx(context);
    const { loadSalesBoard } = await import("./content-dash.server");
    return loadSalesBoard(db, orgId, userId, data.from, data.to);
  });

export const getOrganicViewsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Range.parse(d))
  .handler(async ({ data, context }) => {
    const { db, orgId, userId } = await ctx(context);
    const { loadOrganicViews } = await import("./content-dash.server");
    return loadOrganicViews(db, orgId, userId, data.from, data.to);
  });
