import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { RECIPES } from "./automations";

const Org = z.object({ orgId: z.string().uuid() });
const RecipeZ = z.enum(RECIPES);
const StepZ = z.object({
  id: z.string().min(1).max(40),
  channel: z.enum(["sms", "email"]),
  when: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("on_trigger") }),
    z.object({ kind: z.literal("after_trigger"), minutes: z.number().int() }),
    z.object({ kind: z.literal("before_call"), minutes: z.number().int() }),
  ]),
  subject: z.string().max(200).optional(),
  body: z.string().max(5000),
});

/** The Automations resource gate: View to read the page, Edit to change it. */
async function gate(orgId: string, userId: string, need: "view" | "edit") {
  const { resourcePermission } = await import("./resource-permission.server");
  const p = await resourcePermission(orgId, userId, "automations");
  if (!p.member) throw new Error("You are not a member of this workspace.");
  if (need === "view" ? !p.can_view : !p.can_edit)
    throw new Error(
      need === "view"
        ? "You don't have access to Automations."
        : "You can view Automations but not change them.",
    );
}

const admin = async () => (await import("@/integrations/supabase/client.server")).supabaseAdmin;

export const listAutomationsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "view");
    const { listAutomations } = await import("./automations.server");
    return listAutomations(await admin(), data.orgId, context.userId);
  });

export const saveAutomationStepsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ recipe: RecipeZ, steps: z.array(StepZ).max(6) }).parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "edit");
    const { saveAutomationSteps } = await import("./automations.server");
    await saveAutomationSteps(await admin(), { ...data, userId: context.userId });
    return { ok: true };
  });

export const setAutomationEnabledFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ recipe: RecipeZ, enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "edit");
    const { setAutomationEnabled } = await import("./automations.server");
    await setAutomationEnabled(await admin(), { ...data, userId: context.userId });
    return { ok: true };
  });

const TemplateZ = z.object({
  id: z.string().uuid().optional(),
  name: z.string().max(80),
  channel: z.enum(["sms", "email"]),
  subject: z.string().max(200).nullable().optional(),
  body: z.string().max(20_000),
});

export const listTemplatesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "view");
    const { listTemplates } = await import("./message-templates.server");
    return listTemplates(await admin(), data.orgId);
  });

export const saveTemplateFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ template: TemplateZ }).parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "edit");
    const { saveTemplate } = await import("./message-templates.server");
    await saveTemplate(await admin(), data.orgId, context.userId, data.template);
    return { ok: true };
  });

export const deleteTemplateFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await gate(data.orgId, context.userId, "edit");
    const { deleteTemplate } = await import("./message-templates.server");
    await deleteTemplate(await admin(), data.orgId, context.userId, data.id);
    return { ok: true };
  });

/** Templates filled in for one lead, for the Inbox reply box (gated by the Inbox). */
export const templatesForLeadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ leadId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { resourcePermission } = await import("./resource-permission.server");
    const p = await resourcePermission(data.orgId, context.userId, "inbox");
    if (!p.member || !p.can_view) throw new Error("You don't have access to the Inbox.");
    const { templatesForLead } = await import("./message-templates.server");
    return templatesForLead(await admin(), { ...data, userId: context.userId });
  });
