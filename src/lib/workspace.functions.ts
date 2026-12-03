import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { ensureWorkspaceForUser, listMyWorkspaces } from "./workspace.server";

export const ensureCurrentWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    return ensureWorkspaceForUser(context.userId);
  });

/** Every workspace the caller belongs to (one for almost everyone). */
export const listMyWorkspacesFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => listMyWorkspaces(context.userId));
