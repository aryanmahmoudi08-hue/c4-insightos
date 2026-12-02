/**
 * Editing CRM pipelines and stages. Every write checks the caller may edit
 * the CRM (owner, admin, sales manager, growth ops) and that the row belongs
 * to their workspace, then writes with the service role.
 *
 * Nothing is hard-deleted. A removed stage is archived, its leads move to a
 * stage the editor picks, and any Closer Lead Status that pointed at it
 * follows them — so no lead drops off the board and no form answer starts
 * pointing at a stage nobody can see. Stages with a system_key (the ones
 * Calendly and Typeform move leads into) can be renamed but not removed.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { memberRoles } from "./comms/dialer.server";
import {
  defaultSegment,
  flagsFor,
  nameProblem,
  removedName,
  type BoardSegment,
  type StageOutcome,
} from "./crm-pipeline-editor";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- crm_* tables are ahead of the generated types
const db = supabaseAdmin as any;
const EDITORS = ["owner", "admin", "sales_manager", "growth_ops"];

async function assertEditor(orgId: string, userId: string) {
  const roles = await memberRoles(orgId, userId);
  if (!roles?.some((r) => EDITORS.includes(r)))
    throw new Error("Only owners, admins, sales managers and growth ops can edit pipelines.");
}

async function pipelineOf(orgId: string, pipelineId: string) {
  const { data } = await db
    .from("crm_pipelines")
    .select("id, name, system_key, is_default, is_archived")
    .eq("org_id", orgId)
    .eq("id", pipelineId)
    .maybeSingle();
  if (!data || data.is_archived) throw new Error("Pipeline not found.");
  return data as { id: string; name: string; system_key: string | null; is_default: boolean };
}

async function stagesOf(pipelineId: string) {
  const { data } = await db
    .from("crm_pipeline_stages")
    .select("id, name, position, system_key, is_archived")
    .eq("pipeline_id", pipelineId)
    .order("position");
  return (data ?? []) as Array<{
    id: string;
    name: string;
    position: number;
    system_key: string | null;
    is_archived: boolean;
  }>;
}

async function stageOf(orgId: string, stageId: string) {
  const { data } = await db
    .from("crm_pipeline_stages")
    .select("id, name, pipeline_id, system_key, is_archived")
    .eq("org_id", orgId)
    .eq("id", stageId)
    .maybeSingle();
  if (!data || data.is_archived) throw new Error("Stage not found.");
  return data as { id: string; name: string; pipeline_id: string; system_key: string | null };
}

const fail = (e: { message: string } | null) => {
  if (e) throw new Error(e.message);
};

/* ---------------------------- pipelines ---------------------------- */

export async function createPipeline(orgId: string, userId: string, name: string) {
  await assertEditor(orgId, userId);
  const { data: existing } = await db
    .from("crm_pipelines")
    .select("name")
    .eq("org_id", orgId)
    .eq("is_archived", false);
  const problem = nameProblem(
    name,
    ((existing ?? []) as Array<{ name: string }>).map((p) => p.name),
  );
  if (problem) throw new Error(problem);
  const { data, error } = await db
    .from("crm_pipelines")
    .insert({ org_id: orgId, name: name.trim(), created_by: userId })
    .select("id")
    .single();
  fail(error);
  // A pipeline with no stages can't hold a lead; start it with one.
  const { error: e2 } = await db.from("crm_pipeline_stages").insert({
    org_id: orgId,
    pipeline_id: data.id,
    name: "New",
    position: 1,
  });
  fail(e2);
  return { pipelineId: data.id as string };
}

export async function renamePipeline(
  orgId: string,
  userId: string,
  pipelineId: string,
  name: string,
) {
  await assertEditor(orgId, userId);
  await pipelineOf(orgId, pipelineId);
  const { data: others } = await db
    .from("crm_pipelines")
    .select("name")
    .eq("org_id", orgId)
    .eq("is_archived", false)
    .neq("id", pipelineId);
  const problem = nameProblem(
    name,
    ((others ?? []) as Array<{ name: string }>).map((p) => p.name),
  );
  if (problem) throw new Error(problem);
  const { error } = await db
    .from("crm_pipelines")
    .update({ name: name.trim(), updated_at: new Date().toISOString() })
    .eq("id", pipelineId);
  fail(error);
}

export async function removePipeline(orgId: string, userId: string, pipelineId: string) {
  await assertEditor(orgId, userId);
  const p = await pipelineOf(orgId, pipelineId);
  if (p.system_key)
    throw new Error(
      `"${p.name}" is used by automations (bookings or applications) and can't be removed.`,
    );
  if (p.is_default) throw new Error("Make another pipeline the default before removing this one.");
  const ids = (await stagesOf(pipelineId)).map((s) => s.id);
  if (ids.length) {
    const { count } = await db
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .in("crm_stage_id", ids);
    if (count)
      throw new Error(`Move its ${count} lead${count === 1 ? "" : "s"} to another pipeline first.`);
  }
  const { error } = await db
    .from("crm_pipelines")
    .update({
      is_archived: true,
      name: removedName(p.name, new Date(), ` ${pipelineId.slice(0, 4)}`),
      updated_at: new Date().toISOString(),
    })
    .eq("id", pipelineId);
  fail(error);
}

/* ------------------------------ stages ------------------------------ */

export async function createStage(
  orgId: string,
  userId: string,
  input: { pipelineId: string; name: string; outcome: StageOutcome },
) {
  await assertEditor(orgId, userId);
  await pipelineOf(orgId, input.pipelineId);
  const all = await stagesOf(input.pipelineId);
  const problem = nameProblem(
    input.name,
    all.filter((s) => !s.is_archived).map((s) => s.name),
  );
  if (problem) throw new Error(problem);
  const position = Math.max(0, ...all.map((s) => s.position)) + 1;
  const { data, error } = await db
    .from("crm_pipeline_stages")
    .insert({
      org_id: orgId,
      pipeline_id: input.pipelineId,
      name: input.name.trim(),
      position,
      ...flagsFor(input.outcome),
      board_segment: defaultSegment(input.outcome),
    })
    .select("id")
    .single();
  fail(error);
  // New stages go at the end of the live ones, not after the removed ones.
  const order = [...all.filter((s) => !s.is_archived).map((s) => s.id), data.id as string];
  await reorder(input.pipelineId, order);
  return { stageId: data.id as string };
}

export async function updateStage(
  orgId: string,
  userId: string,
  input: { stageId: string; name?: string; outcome?: StageOutcome; segment?: BoardSegment },
) {
  await assertEditor(orgId, userId);
  const stage = await stageOf(orgId, input.stageId);
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) {
    const others = (await stagesOf(stage.pipeline_id)).filter(
      (s) => !s.is_archived && s.id !== stage.id,
    );
    const problem = nameProblem(
      input.name,
      others.map((s) => s.name),
    );
    if (problem) throw new Error(problem);
    patch.name = input.name.trim();
  }
  if (input.outcome) Object.assign(patch, flagsFor(input.outcome));
  if (input.segment) patch.board_segment = input.segment;
  const { error } = await db.from("crm_pipeline_stages").update(patch).eq("id", stage.id);
  fail(error);
}

async function reorder(pipelineId: string, ids: string[]) {
  const { error } = await db.rpc("reorder_crm_stages", {
    p_pipeline_id: pipelineId,
    p_stage_ids: ids,
  });
  fail(error);
}

export async function reorderStages(
  orgId: string,
  userId: string,
  pipelineId: string,
  ids: string[],
) {
  await assertEditor(orgId, userId);
  await pipelineOf(orgId, pipelineId);
  const live = (await stagesOf(pipelineId)).filter((s) => !s.is_archived).map((s) => s.id);
  if (live.length !== ids.length || !live.every((id) => ids.includes(id)))
    throw new Error("The stage list changed — reload and try again.");
  await reorder(pipelineId, ids);
}

export async function removeStage(
  orgId: string,
  userId: string,
  input: { stageId: string; moveTo: string | null },
) {
  await assertEditor(orgId, userId);
  const stage = await stageOf(orgId, input.stageId);
  if (stage.system_key)
    throw new Error(
      `"${stage.name}" is where automations put leads, so it can be renamed but not removed.`,
    );
  const live = (await stagesOf(stage.pipeline_id)).filter((s) => !s.is_archived);
  if (live.length <= 1) throw new Error("A pipeline needs at least one stage.");

  const { count } = await db
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId)
    .eq("crm_stage_id", stage.id);
  let target: { id: string; pipeline_id: string } | null = null;
  if (input.moveTo) {
    if (input.moveTo === stage.id) throw new Error("Pick a different stage to move its leads to.");
    target = await stageOf(orgId, input.moveTo);
  }
  if (count && !target)
    throw new Error(`Choose where its ${count} lead${count === 1 ? "" : "s"} should go.`);

  if (target && count) {
    const { error } = await db
      .from("leads")
      .update({ crm_stage_id: target.id })
      .eq("org_id", orgId)
      .eq("crm_stage_id", stage.id);
    fail(error);
  }
  // A Closer Lead Status that moved leads here now moves them to the target;
  // with no target the mapping is dropped (the status then moves nothing).
  if (target) {
    await db
      .from("crm_legacy_stage_mappings")
      .update({ pipeline_stage_id: target.id, pipeline_id: target.pipeline_id })
      .eq("org_id", orgId)
      .eq("pipeline_stage_id", stage.id);
  } else {
    await db
      .from("crm_legacy_stage_mappings")
      .delete()
      .eq("org_id", orgId)
      .eq("pipeline_stage_id", stage.id);
  }
  const { error } = await db
    .from("crm_pipeline_stages")
    .update({
      is_archived: true,
      name: removedName(stage.name, new Date(), ` ${stage.id.slice(0, 4)}`),
      updated_at: new Date().toISOString(),
    })
    .eq("id", stage.id);
  fail(error);
  // Close the gap so the remaining stages stay numbered 1..n.
  await reorder(
    stage.pipeline_id,
    live.filter((s) => s.id !== stage.id).map((s) => s.id),
  );
  return { moved: count ?? 0 };
}
