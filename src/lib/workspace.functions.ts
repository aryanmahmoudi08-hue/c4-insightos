import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { ensureWorkspaceForUser, listMyWorkspaces, setWorkspaceIcon } from "./workspace.server";

export const ensureCurrentWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    return ensureWorkspaceForUser(context.userId);
  });

/** Every workspace the caller belongs to (one for almost everyone). */
export const listMyWorkspacesFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => listMyWorkspaces(context.userId));

/** Set or clear the current workspace's icon (owners and admins). */
export const setWorkspaceIconFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ path: z.string().max(200).nullable() }).parse(d))
  .handler(async ({ data, context }) => setWorkspaceIcon(context.userId, data.path));
