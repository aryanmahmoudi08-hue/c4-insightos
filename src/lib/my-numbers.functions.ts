import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Home "Your numbers": the signed-in rep's own cash, revenue, commission and counts. */
export const myNumbersFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ from: Day, to: Day, timeZone: z.string().min(1).max(64) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { getMyNumbers } = await import("./my-numbers.server");
    return getMyNumbers(context.supabase, context.userId, data);
  });
