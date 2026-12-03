/**
 * A connected onboarding form, end to end against a throwaway local database:
 * the Google Form script's install pulls in the questions, a Typeform
 * submission becomes an intake linked to the mentee by email, retries and
 * partials don't double up, and members can read the question list but only
 * the server can change it.
 */
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

type Handler = (ctx: { request: Request }) => Promise<Response>;

describe.skipIf(!isLocal)("connected onboarding form", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let post: Handler;
  let clientId: string;
  const token = randomUUID().replace(/-/g, "") + "0123456789abcdef";
  const MENTEE = `mia-${Date.now()}@example.test`;

  const send = (body: unknown, t = token) =>
    post({
      request: new Request(`http://localhost/api/public/onboarding-form?token=${t}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    });

  const typeform = (tok: string, eventType = "form_response") => ({
    event_type: eventType,
    form_response: {
      token: tok,
      definition: {
        fields: [
          { id: "f1", ref: "r1", type: "short_text", title: "What's your why?" },
          {
            id: "f2",
            ref: "r2",
            type: "long_text",
            title: "What hesitations or doubts almost stopped you from joining?",
          },
          { id: "f3", ref: "r3", type: "email", title: "Your email" },
        ],
      },
      answers: [
        { type: "text", text: "Freedom", field: { id: "f1", ref: "r1" } },
        { type: "text", text: "The price", field: { id: "f2", ref: "r2" } },
        { type: "email", email: MENTEE.toUpperCase(), field: { id: "f3", ref: "r3" } },
      ],
    },
  });

  const formRow = async () =>
    (await admin.from("onboarding_form").select("*").eq("org_id", ws.orgId).maybeSingle()).data;
  const intakes = async () =>
    (
      await admin
        .from("onboarding_responses")
        .select("client_id, responses, mechanism_signals")
        .eq("org_id", ws.orgId)
    ).data ?? [];

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    const mod = await import("../../routes/api/public/onboarding-form");
    post = (mod.Route.options.server!.handlers! as unknown as { POST: Handler }).POST;
    ws = await createTestWorkspace(admin, "onboarding-form");
    const { error } = await admin
      .from("organizations")
      .update({ settings: { onboarding_form_token: token } })
      .eq("id", ws.orgId);
    if (error) throw error;
    const { data: client, error: cErr } = await admin
      .from("clients")
      .insert({ org_id: ws.orgId, full_name: "Mia Mentee", email: MENTEE })
      .select("id")
      .single();
    if (cErr) throw cErr;
    clientId = client.id;
  });

  afterAll(async () => {
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("refuses an unknown link", async () => {
    const res = await send({ source: "google_form", questions: ["Q"] }, "f".repeat(48));
    expect(res.status).toBe(401);
  });

  it("starts on the built-in questions (no row)", async () => {
    expect(await formRow()).toBeNull();
  });

  it("pulls in the form's questions before anyone submits (Google script install)", async () => {
    const res = await send({
      source: "google_form",
      questions: ["What's your why?", "Which content type helped most?"],
    });
    expect(await res.json()).toMatchObject({ ok: true, synced: true, questionsAdded: 2 });
    const row = await formRow();
    expect(row?.source).toBe("google_form");
    expect(row?.questions).toEqual([
      {
        key: "What's your why?",
        label: "What's your why?",
        signal: null,
        type: "long",
        fromForm: true,
      },
      expect.objectContaining({
        key: "content_type_helped",
        signal: "double_down",
        fromForm: true,
      }),
    ]);
    expect(await intakes()).toEqual([]);
  });

  it("a Typeform submission adds the new questions and saves an intake linked by email", async () => {
    const res = await send(typeform("tok-1"));
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, clientId, questionsAdded: 2 });
    const row = await formRow();
    expect((row?.questions as { key: string }[]).map((q) => q.key)).toEqual([
      "What's your why?",
      "content_type_helped",
      "objections_before",
      "Your email",
    ]);
    const [intake] = await intakes();
    expect(intake.client_id).toBe(clientId);
    expect(intake.responses).toEqual({
      "What's your why?": "Freedom",
      objections_before: "The price",
      "Your email": MENTEE.toUpperCase(),
      _submission_id: "typeform:tok-1",
    });
  });

  it("ignores a retry of the same submission and a partial one", async () => {
    expect(await (await send(typeform("tok-1"))).json()).toMatchObject({ duplicate: true });
    expect(await (await send(typeform("tok-2", "form_response_partial"))).json()).toMatchObject({
      synced: true,
    });
    expect(await intakes()).toHaveLength(1);
  });

  it("members read the question list; only the server writes it", async () => {
    const { data } = await ws.userClient
      .from("onboarding_form")
      .select("org_id")
      .eq("org_id", ws.orgId);
    expect(data).toEqual([{ org_id: ws.orgId }]);
    await ws.userClient.from("onboarding_form").update({ questions: [] }).eq("org_id", ws.orgId);
    expect(((await formRow())?.questions as unknown[]).length).toBe(4);
  });

  it("an admin's re-tag survives the next submission", async () => {
    const { saveOnboardingQuestions } = await import("../onboarding-form.server");
    const row = await formRow();
    const qs = (row!.questions as { key: string; signal: string | null }[]).map((q) =>
      q.key === "What's your why?" ? { ...q, signal: "double_down" } : q,
    );
    await saveOnboardingQuestions(ws.orgId, ws.userId, qs as never);
    await send(typeform("tok-3"));
    const after = (await formRow())!.questions as { key: string; signal: string | null }[];
    expect(after.find((q) => q.key === "What's your why?")?.signal).toBe("double_down");
    expect(await intakes()).toHaveLength(2);
  });
});
