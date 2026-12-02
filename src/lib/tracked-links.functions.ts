import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** These run with the service role, so the org they act on has to be one the
 *  caller belongs to — otherwise any signed-in user could read or write
 *  another workspace's links by passing its id. */
async function assertMember(orgId: string, userId: string) {
  const { memberRoles } = await import("./comms/dialer.server");
  const roles = await memberRoles(orgId, userId);
  if (!roles?.length) throw new Error("Not a member of this workspace");
}

const CreateInput = z.object({
  orgId: z.string().uuid(),
  destinationUrl: z.string().min(1),
  label: z.string().optional().nullable(),
  kind: z.string().optional(),
  leadId: z.string().uuid().optional().nullable(),
});

export const createTrackedLinkFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => CreateInput.parse(d))
  .handler(async ({ data, context }) => {
    const { createTrackedLink, supabaseAdmin } = await import("./tracked-links.server");
    await assertMember(data.orgId, context.userId);
    return createTrackedLink(supabaseAdmin, {
      orgId: data.orgId,
      userId: context.userId,
      destinationUrl: data.destinationUrl,
      label: data.label ?? null,
      kind: data.kind,
      leadId: data.leadId ?? null,
    });
  });

export const listTrackedLinksFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ orgId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { listTrackedLinks, supabaseAdmin } = await import("./tracked-links.server");
    await assertMember(data.orgId, context.userId);
    return listTrackedLinks(supabaseAdmin, data.orgId);
  });

export const createRepLinkFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        orgId: z.string().uuid(),
        pageId: z.string().min(1).max(64),
        channel: z.string().min(1).max(40),
        content: z.string().max(60).optional().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { createRepLink } = await import("./rep-links.server");
    return createRepLink(data.orgId, context.userId, data);
  });
