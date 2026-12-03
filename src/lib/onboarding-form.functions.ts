import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { OnboardingQuestionsSchema } from "./onboarding-questions";

/** The private link an onboarding form posts to. Managers only; `rotate`
 *  issues a new one and the old link stops working. */
export const getOnboardingFormTokenFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ orgId: z.string().uuid(), rotate: z.boolean().optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { onboardingFormToken } = await import("./onboarding-form.server");
    return onboardingFormToken(data.orgId, context.userId, !!data.rotate);
  });

/** Saves the workspace's whole question list (tags, wording, order, hidden). */
export const saveOnboardingQuestionsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ orgId: z.string().uuid(), questions: OnboardingQuestionsSchema.min(1) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { saveOnboardingQuestions } = await import("./onboarding-form.server");
    return saveOnboardingQuestions(data.orgId, context.userId, data.questions);
  });

/** Back to the built-in questions. */
export const resetOnboardingQuestionsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ orgId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { resetOnboardingQuestions } = await import("./onboarding-form.server");
    return resetOnboardingQuestions(data.orgId, context.userId);
  });
