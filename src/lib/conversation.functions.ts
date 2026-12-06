import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Org = z.object({ orgId: z.string().uuid() });
const OrgLead = Org.extend({ leadId: z.string().uuid() });

/** The Inbox resource gate: View to read, Edit to claim, text and note. */
async function gate(orgId: string, userId: string, need: "view" | "edit") {
  const { resourcePermission } = await import("./resource-permission.server");
  const p = await resourcePermission(orgId, userId, "inbox");
  if (!p.member) throw new Error("You are not a member of this workspace.");
  if (need === "view" ? !p.can_view : !p.can_edit)
    throw new Error(
      need === "view"
        ? "You don't have access to the Inbox."
        : "You can view the Inbox but not send from it.",
    );
}

export const getInboxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ view: z.enum(["new", "mine", "all"]) }).parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "view");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { inboxList } = await import("./conversation.server");
    return inboxList(supabaseAdmin, { orgId: data.orgId, userId: context.userId, view: data.view });
  });

export const getConversationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => OrgLead.parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "view");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadConversation } = await import("./conversation.server");
    return loadConversation(supabaseAdmin, { ...data, userId: context.userId });
  });

export const claimLeadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => OrgLead.parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "edit");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { claimLead } = await import("./lead-claims.server");
    return claimLead(supabaseAdmin, { ...data, userId: context.userId });
  });

export const releaseClaimFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => OrgLead.parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "edit");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { releaseClaim } = await import("./lead-claims.server");
    await releaseClaim(supabaseAdmin, { ...data, userId: context.userId });
    return { ok: true };
  });

export const reassignLeadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => OrgLead.extend({ toUserId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "edit");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { reassignLead } = await import("./lead-claims.server");
    await reassignLead(supabaseAdmin, {
      orgId: data.orgId,
      leadId: data.leadId,
      toUserId: data.toUserId,
      byUserId: context.userId,
    });
    return { ok: true };
  });

/** Who a manager can hand a lead to: the workspace's setters and dialers. */
export const listClaimersFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "view");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { listClaimers } = await import("./conversation.server");
    return listClaimers(supabaseAdmin, data.orgId);
  });

export const sendLeadTextFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => OrgLead.extend({ body: z.string().max(2000) }).parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "edit");
    const { sendLeadText } = await import("./comms/lead-text.server");
    return sendLeadText({ ...data, userId: context.userId });
  });

export const sendLeadEmailFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    OrgLead.extend({ subject: z.string().max(200), body: z.string().max(20_000) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "edit");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sendLeadEmail } = await import("./comms/lead-email.server");
    return sendLeadEmail(supabaseAdmin, { ...data, userId: context.userId });
  });

export const addLeadNoteFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => OrgLead.extend({ body: z.string().max(4000) }).parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "edit");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { addLeadNote } = await import("./conversation.server");
    await addLeadNote(supabaseAdmin, { ...data, userId: context.userId });
    return { ok: true };
  });
