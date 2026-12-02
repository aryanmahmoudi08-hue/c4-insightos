import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type HiringStage =
  | "applied"
  | "needs_grading"
  | "interview_worthy"
  | "trial_call"
  | "offer_sent"
  | "hired"
  | "rejected";

/** Candidate region/location — a single source of truth for the option list
 *  used by both the application form (what a candidate can pick) and the
 *  Hiring dashboard's region filter, so the two can never drift apart. The
 *  DB column (`hiring_applicants.region`) is a plain text field with no
 *  check constraint, matching this table's existing role_applied/stage
 *  convention — adding a region here never requires a migration. */
export const HIRING_REGIONS = [
  "North America",
  "Latin America",
  "Europe",
  "Middle East",
  "Africa",
  "Asia",
  "Oceania",
  "Other",
] as const;
export type HiringRegion = (typeof HIRING_REGIONS)[number];

/** The secret URL a hiring form posts applicants to. Owners, admins, sales
 *  managers and growth ops can see it; `rotate` issues a new one (the old
 *  URL stops working). */
export const getHiringFormTokenFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ orgId: z.string().uuid(), rotate: z.boolean().optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { hiringFormToken } = await import("./hiring.server");
    return hiringFormToken(data.orgId, context.userId, !!data.rotate);
  });
