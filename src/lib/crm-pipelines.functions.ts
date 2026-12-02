import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Org = z.object({ orgId: z.string().uuid() });
const Name = z.string().trim().min(1).max(60);
const Outcome = z.enum(["open", "won", "lost"]);
const Segment = z.enum(["in_play", "partial", "closed_out"]);

export const createPipelineFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ name: Name }).parse(d))
  .handler(async ({ data, context }) => {
    const { createPipeline } = await import("./crm-pipelines.server");
    return createPipeline(data.orgId, context.userId, data.name);
  });

export const renamePipelineFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ pipelineId: z.string().uuid(), name: Name }).parse(d))
  .handler(async ({ data, context }) => {
    const { renamePipeline } = await import("./crm-pipelines.server");
    await renamePipeline(data.orgId, context.userId, data.pipelineId, data.name);
    return { ok: true };
  });

export const removePipelineFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ pipelineId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { removePipeline } = await import("./crm-pipelines.server");
    await removePipeline(data.orgId, context.userId, data.pipelineId);
    return { ok: true };
  });

export const createStageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    Org.extend({ pipelineId: z.string().uuid(), name: Name, outcome: Outcome }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { createStage } = await import("./crm-pipelines.server");
    return createStage(data.orgId, context.userId, data);
  });

export const updateStageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    Org.extend({
      stageId: z.string().uuid(),
      name: Name.optional(),
      outcome: Outcome.optional(),
      segment: Segment.optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { updateStage } = await import("./crm-pipelines.server");
    await updateStage(data.orgId, context.userId, data);
    return { ok: true };
  });

export const reorderStagesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    Org.extend({
      pipelineId: z.string().uuid(),
      stageIds: z.array(z.string().uuid()).max(100),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { reorderStages } = await import("./crm-pipelines.server");
    await reorderStages(data.orgId, context.userId, data.pipelineId, data.stageIds);
    return { ok: true };
  });

export const removeStageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    Org.extend({ stageId: z.string().uuid(), moveTo: z.string().uuid().nullable() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { removeStage } = await import("./crm-pipelines.server");
    return removeStage(data.orgId, context.userId, data);
  });
