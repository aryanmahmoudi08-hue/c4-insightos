import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const listClientWorkspacesFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listClientWorkspaces } = await import("./client-workspaces.server");
    return listClientWorkspaces(context.userId);
  });

export const createClientWorkspaceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      name: z.string().trim().max(80).optional(),
      adminEmail: z.string().trim().min(3).max(320),
      orgId: z.string().uuid().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const { createClientWorkspace } = await import("./client-workspaces.server");
    return createClientWorkspace(data, context.userId);
  });

export const cancelWorkspaceInviteFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ inviteId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { cancelWorkspaceInvite } = await import("./client-workspaces.server");
    return cancelWorkspaceInvite(data.inviteId, context.userId);
  });
