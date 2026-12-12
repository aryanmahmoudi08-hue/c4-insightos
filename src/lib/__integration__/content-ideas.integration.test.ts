/**
 * Content ideas, against a real migrated database through the caller's own
 * RLS-scoped client: an owner adds an idea and it lands in Draft with its
 * funnel stage, type and writing mode; a date puts it on the calendar; edits
 * stay in the workspace; a closer is refused; and a bad idea never writes.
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
import { getContentPipeline, saveContentIdea } from "../content-pipeline.server";
import type { ContentIdeaInput } from "../content-ideas";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

const idea: ContentIdeaInput = {
  title: "Your resume isn't the problem",
  funnel_stage: "TOF",
  content_type: "controversial",
  platform: "reel",
  script_mode: "hook_notes",
  hook: "Stop rewriting your resume.",
  body: "Point 1: recruiters skim. Point 2: the opener.",
  cta: "",
  scheduled_date: "",
};

describe.skipIf(!isLocal)("content ideas", () => {
  const admin = adminClient();
  let ws: TestWorkspace;

  async function setRole(role: string) {
    await admin
      .from("memberships")
      .update({ role } as never)
      .eq("user_id", ws.userId);
  }

  beforeAll(async () => {
    ws = await createTestWorkspace(admin, "content-ideas");
  });
  afterAll(async () => {
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("lets an owner add an idea, which lands in Draft with no date", async () => {
    await setRole("owner");
    const { id } = await saveContentIdea(ws.userClient, ws.userId, idea);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (admin as any)
      .from("content_pieces")
      .select(
        "org_id, created_by, pipeline_status, funnel_stage, content_type, script_mode, scheduled_date, cta",
      )
      .eq("id", id)
      .single();
    expect(data).toEqual({
      org_id: ws.orgId,
      created_by: ws.userId,
      pipeline_status: "draft",
      funnel_stage: "TOF",
      content_type: "controversial",
      script_mode: "hook_notes",
      scheduled_date: null,
      cta: null,
    });
    const pipeline = await getContentPipeline(ws.userClient, ws.userId);
    expect(pipeline.find((p) => p.id === id)).toMatchObject({ content_type: "controversial" });
  });

  it("puts a dated idea on the calendar, and edits it in place", async () => {
    const { id } = await saveContentIdea(ws.userClient, ws.userId, {
      ...idea,
      funnel_stage: "BOF",
      content_type: "objection_handling",
      script_mode: "full_script",
      body: "Q: Is it too late to switch careers?\nA: …",
      scheduled_date: "2026-12-20",
    });
    await saveContentIdea(ws.userClient, ws.userId, {
      ...idea,
      id,
      title: "FAQ: too late to switch?",
      funnel_stage: "BOF",
      content_type: "objection_handling",
      scheduled_date: "2026-12-21",
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (admin as any)
      .from("content_pieces")
      .select("title, scheduled_date, content_type")
      .eq("id", id)
      .single();
    expect(data).toEqual({
      title: "FAQ: too late to switch?",
      scheduled_date: "2026-12-21",
      content_type: "objection_handling",
    });
  });

  it("refuses an idea that isn't filled in, and writes nothing", async () => {
    const before = await admin
      .from("content_pieces")
      .select("id", { count: "exact", head: true })
      .eq("org_id", ws.orgId);
    await expect(
      saveContentIdea(ws.userClient, ws.userId, { ...idea, hook: "  " }),
    ).rejects.toThrow("Write the hook.");
    const after = await admin
      .from("content_pieces")
      .select("id", { count: "exact", head: true })
      .eq("org_id", ws.orgId);
    expect(after.count).toBe(before.count);
  });

  it("refuses a closer", async () => {
    await setRole("closer");
    await expect(saveContentIdea(ws.userClient, ws.userId, idea)).rejects.toThrow(/Forbidden/);
    await setRole("owner");
  });
});
