import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Main Hub "Best periods": every month/week/day's totals — see period-leaderboard.server.ts. */
export const periodBoardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ timeZone: z.string().min(1).max(64) }).parse(d))
  .handler(async ({ data, context }) => {
    const { getPeriodBoard } = await import("./period-leaderboard.server");
    return getPeriodBoard(context.supabase, context.userId, data.timeZone);
  });
