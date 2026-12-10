import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CHANNEL_IDS } from "./content-dash/channels";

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
      channels: z.array(z.enum(CHANNEL_IDS)).max(10).optional(),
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

export const previewWorkspaceDeletionFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ orgId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { previewWorkspaceDeletion } = await import("./client-workspaces.server");
    return previewWorkspaceDeletion(data.orgId, context.userId);
  });

export const deleteClientWorkspaceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ orgId: z.string().uuid(), confirmName: z.string().max(200) }))
  .handler(async ({ data, context }) => {
    const { deleteClientWorkspace } = await import("./client-workspaces.server");
    return deleteClientWorkspace(data.orgId, data.confirmName, context.userId);
  });
