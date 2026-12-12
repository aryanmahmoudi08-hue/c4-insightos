/**
 * New leads land on the CRM board, against a real migrated database: a new
 * workspace's Applications pipeline opens with New Lead; any lead inserted
 * without a stage is placed there (a Typeform partial in Partial Submit);
 * finishing the form moves a partial to New Lead rather than off the board;
 * and a lead someone placed by hand is never moved.
 *
 * Only runs when the throwaway test database is on this machine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";
import { syncPartialStage } from "../typeform-ingest.server";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

describe.skipIf(!isLocal)("new leads on the CRM board", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  const stageId: Record<string, string> = {};

  async function lead(name: string, extra: Record<string, unknown> = {}) {
    const { data, error } = await admin
      .from("leads")
      .insert({ org_id: ws.orgId, full_name: name, ...extra })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }

  async function stageOf(leadId: string) {
    const { data } = await admin.from("leads").select("crm_stage_id").eq("id", leadId).single();
    return (data as { crm_stage_id: string | null }).crm_stage_id;
  }

  beforeAll(async () => {
    ws = await createTestWorkspace(admin, "crm-new-lead");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: stages } = await (admin as any)
      .from("crm_pipeline_stages")
      .select("id, name, system_key, position, crm_pipelines!inner(system_key)")
      .eq("org_id", ws.orgId)
      .eq("crm_pipelines.system_key", "applications");
    for (const s of stages ?? []) stageId[s.system_key ?? s.name] = s.id;
  });
  afterAll(async () => {
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("gives a new workspace a New Lead stage first in Applications", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (admin as any)
      .from("crm_pipeline_stages")
      .select("name, system_key, position, crm_pipelines!inner(system_key)")
      .eq("org_id", ws.orgId)
      .eq("crm_pipelines.system_key", "applications")
      .order("position");
    expect(data?.[0]).toMatchObject({ name: "New Lead", system_key: "new_lead" });
  });

  it("puts a lead added with no stage into New Lead", async () => {
    const id = await lead("Opt-in Olive");
    expect(await stageOf(id)).toBe(stageId.new_lead);
  });

  it("keeps a stage the insert chose", async () => {
    const id = await lead("Placed Pat", { crm_stage_id: stageId["Qualified Application"] });
    expect(await stageOf(id)).toBe(stageId["Qualified Application"]);
  });

  it("moves a Typeform partial to New Lead once the form is finished", async () => {
    const id = await lead("Partial Paul", { application_partial: true });
    expect(await stageOf(id)).toBe(stageId.partial_submit);

    await syncPartialStage(admin, ws.orgId, id, false);
    expect(await stageOf(id)).toBe(stageId.new_lead);
  });

  it("never moves a lead someone placed by hand", async () => {
    const id = await lead("Moved Mia", { application_partial: true });
    await admin
      .from("leads")
      .update({ crm_stage_id: stageId["Qualified Application"] } as never)
      .eq("id", id);

    await syncPartialStage(admin, ws.orgId, id, false);
    expect(await stageOf(id)).toBe(stageId["Qualified Application"]);
  });
});
