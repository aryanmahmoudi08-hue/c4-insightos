import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Who's on which Live activity item, who holds each lead, and what the
 *  viewer may do. */
export const activityContextFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        itemKeys: z.array(z.string().min(1).max(80)).max(200),
        leadIds: z.array(z.string().uuid()).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { getActivityContext } = await import("./live-activity.server");
    return getActivityContext(context.supabase as never, context.userId, data);
  });

/** "I'm on it" / let it go. */
export const setActivityHandleFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ itemKey: z.string().min(1).max(80), on: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { setActivityHandle } = await import("./live-activity.server");
    return setActivityHandle(context.supabase as never, context.userId, data);
  });
