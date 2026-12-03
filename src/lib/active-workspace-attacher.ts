import { createMiddleware } from "@tanstack/react-start";
import { ACTIVE_WORKSPACE_HEADER, getActiveWorkspaceId } from "./active-workspace";

/**
 * Sends the workspace picked in this browser with every server function
 * call. Registered globally in src/start.ts next to attachSupabaseAuth. The
 * server checks membership before using it (active-workspace.server.ts).
 */
export const attachActiveWorkspace = createMiddleware({ type: "function" }).client(
  async ({ next }) => {
    const id = getActiveWorkspaceId();
    return next({ headers: id ? { [ACTIVE_WORKSPACE_HEADER]: id } : {} });
  },
);
