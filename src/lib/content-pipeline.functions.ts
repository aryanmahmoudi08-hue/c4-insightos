import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Content Pipeline read — see content-pipeline.server.ts for the real
 * enforcement (Admin/Growth Operator only, re-checked server-side from
 * `memberships` on every call). */
export const contentPipelineFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getContentPipeline } = await import("./content-pipeline.server");
    return getContentPipeline(context.supabase, context.userId);
  });

const scheduleSchema = z.object({
  scheduled_date: z.string(),
  scheduled_time: z.string(),
  post_format: z.string(),
  repurpose_plan: z.string(),
  voice_notes: z.string(),
  why_it_works: z.string(),
  posting_instructions: z.string(),
});

export const updateContentPipelineStatusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.string(),
        schedule: scheduleSchema.optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { updateContentPipelineStatus } = await import("./content-pipeline.server");
    return updateContentPipelineStatus(context.supabase, context.userId, data);
  });

/** Create or edit a content idea — see saveContentIdea. */
export const saveContentIdeaFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().uuid().optional(),
        title: z.string().max(300),
        funnel_stage: z.enum(["TOF", "MOF", "BOF"]),
        content_type: z.string().max(60),
        platform: z.string().max(40),
        script_mode: z.enum(["hook_notes", "full_script"]),
        hook: z.string().max(2000),
        body: z.string().max(20000),
        cta: z.string().max(2000),
        scheduled_date: z.string().max(10),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { saveContentIdea } = await import("./content-pipeline.server");
    return saveContentIdea(context.supabase, context.userId, data);
  });
