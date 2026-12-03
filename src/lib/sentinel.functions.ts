import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function orgOf(context: unknown) {
  const { supabase, userId } = context as { supabase: any; userId: string };
  const { activeOrgId } = await import("./active-workspace.server");
  return { supabase, orgId: await activeOrgId(supabase, userId) };
}

const MessageSchema = z.object({ role: z.enum(["user", "assistant"]), content: z.string() });
const AskInput = z.object({ messages: z.array(MessageSchema).min(1) });

export const askSentinelFn = createServerFn({ method: "POST" })
  .inputValidator((d) => AskInput.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { supabase, orgId } = await orgOf(context);
    const { askSentinel } = await import("./sentinel.server");
    const { fetchWorkspaceSettings } = await import("./workspace-settings.functions");
    const settings = await fetchWorkspaceSettings(supabase, orgId);
    return askSentinel(supabase, orgId, settings, data.messages);
  });
