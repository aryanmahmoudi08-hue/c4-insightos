/**
 * Call reminders, against a real migrated database with Sendblue and Resend
 * faked: a booked call gets its confirmation email, the day-before and
 * hour-before texts, each exactly once and shown in the lead's thread; a "C"
 * reply confirms the call; a cancelled call stops; a step whose moment passed,
 * a call booked before the recipe was on, or a message with an empty field is
 * skipped with the reason, never sent late or with a hole; quiet hours hold a
 * first text back; and a recipe that's off sends nothing.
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
import type { Send } from "../comms/lead-email.server";
import type { SendEmailInput } from "../comms/resend.server";
import type { SendResult } from "../comms/sendblue.server";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

const MIN = 60_000;
const HOUR = 60 * MIN;

describe.skipIf(!isLocal)("call reminders", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let auto: typeof import("../automations.server");
  let loadConversation: typeof import("../conversation.server").loadConversation;
  const emails: SendEmailInput[] = [];
  const texts: Array<{ to: string; content: string }> = [];
  let n = 1;
  const resend: Send = async (input) => {
    emails.push(input);
    return { ok: true, id: `re_reminders_${n++}` };
  };
  let sendblueAnswer: SendResult | null = null;
  const sendblue = async (i: { to: string; content: string; fromNumber: string }) => {
    if (sendblueAnswer) return sendblueAnswer;
    texts.push({ to: i.to, content: i.content });
    return { ok: true as const, messageHandle: `sb_${n++}`, status: "QUEUED" };
  };
  const providers = { sendblue, resend };
  const envBefore = { ...process.env };
  const tick = (iso: string) =>
    auto.processAutomations(admin, new Date(iso), providers, { orgId: ws.orgId });

  async function newLead(name: string, phone: string, email: string) {
    const { data, error } = await admin
      .from("leads")
      .insert({ org_id: ws.orgId, full_name: name, phone, email })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }
  async function newCall(leadId: string, bookedAt: string, at: string, extra = {}) {
    const { data, error } = await admin
      .from("calls")
      .insert({
        org_id: ws.orgId,
        lead_id: leadId,
        status: "booked",
        cancelled: false,
        closer_name: "Alex",
        meeting_link: "https://zoom.test/j/1",
        scheduled_for: at,
        created_at: bookedAt,
        ...extra,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }
  async function sendsFor(callId: string) {
    const { data } = await admin
      .from("automation_step_sends")
      .select(
        "step_id, outcome, reason, message_id, automation_runs!inner(call_id, status, stop_reason)",
      )
      .eq("automation_runs.call_id", callId)
      .order("created_at");
    return (data ?? []) as unknown as Array<{
      step_id: string;
      outcome: string;
      reason: string | null;
      message_id: string | null;
      automation_runs: { status: string; stop_reason: string | null };
    }>;
  }
  async function runOf(callId: string) {
    const { data } = await admin
      .from("automation_runs")
      .select("status, stop_reason")
      .eq("call_id", callId)
      .maybeSingle();
    return data;
  }

  beforeAll(async () => {
    // Texting reads the database through the module-level service client.
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.RESEND_WEBHOOK_SECRET = "whsec_dGVzdA==";
    process.env.APP_URL = "https://app.test";
    auto = await import("../automations.server");
    ({ loadConversation } = await import("../conversation.server"));

    ws = await createTestWorkspace(admin, "automations");
    await admin
      .from("organizations")
      .update({
        name: "Brand Coaching",
        settings: { notifications: { timeZone: "America/New_York" } },
      })
      .eq("id", ws.orgId);
    const { error: e1 } = await admin.from("crm_communication_accounts").insert([
      {
        org_id: ws.orgId,
        provider: "resend",
        channel: "email",
        address_value: "team@mail.reminders.test",
        display_name: "Brand Coaching",
        external_account_id: "dom_1",
        connection_status: "connected",
        is_default: true,
        settings: { domain: "mail.reminders.test", status: "verified", records: [] },
      },
      {
        org_id: ws.orgId,
        provider: "sendblue",
        channel: "sms",
        address_value: "+15550001111",
        display_name: "Brand line",
        external_account_id: null,
        connection_status: "connected",
        is_default: true,
        settings: {},
      },
    ]);
    if (e1) throw new Error(e1.message);
    await auto.setAutomationEnabled(
      admin,
      { orgId: ws.orgId, userId: ws.userId, recipe: "call_reminders", enabled: true },
      new Date("2027-01-10T14:00:00Z"),
    );
  });
  afterAll(async () => {
    process.env = envBefore;
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("emails on booking, texts the day before and the hour before, once each, in the thread", async () => {
    const leadId = await newLead("Dana Reed", "(555) 222-3333", "dana@example.com");
    const callAt = "2027-01-14T19:00:00Z"; // Thursday 2:00 PM in New York
    const callId = await newCall(leadId, "2027-01-10T15:00:00Z", callAt);

    expect(await tick("2027-01-10T15:01:00Z")).toMatchObject({ sent: 1, errors: [] });
    expect(emails.at(-1)).toMatchObject({
      to: "dana@example.com",
      subject: "You're booked: Thursday, Jan 14 at 2:00 PM EST",
      idempotencyKey: expect.stringMatching(/^automation:.+:confirm$/),
    });
    expect(emails.at(-1)!.text).toContain("Join here: https://zoom.test/j/1");
    expect(texts).toHaveLength(0);

    // Another tick a minute later changes nothing.
    expect(await tick("2027-01-10T15:02:00Z")).toMatchObject({ sent: 0, skipped: 0 });
    expect(emails).toHaveLength(1);

    await tick("2027-01-13T19:01:00Z");
    expect(texts).toEqual([
      {
        to: "+15552223333",
        content:
          "Hi Dana, it's Brand Coaching. You're on with Alex tomorrow at 2:00 PM EST. Reply C to confirm.",
      },
    ]);

    // They reply C: the call is confirmed.
    expect(
      await auto.confirmFromReply(
        admin,
        { orgId: ws.orgId, leadId, body: "C" },
        new Date("2027-01-13T19:05:00Z"),
      ),
    ).toBe(callId);
    const { data: conf } = await admin
      .from("call_confirmations")
      .select("overall_status")
      .eq("call_id", callId)
      .single();
    expect(conf!.overall_status).toBe("confirmed");

    await tick("2027-01-14T18:01:00Z");
    expect(texts).toHaveLength(2);
    expect(texts[1].content).toBe(
      "Hi Dana, see you in an hour with Alex. The link is in your confirmation email.",
    );
    expect((await sendsFor(callId)).map((s) => [s.step_id, s.outcome])).toEqual([
      ["confirm", "sent"],
      ["day_before", "sent"],
      ["hour_before", "sent"],
    ]);
    expect(await runOf(callId)).toMatchObject({ status: "done" });

    const conv = await loadConversation(admin, { orgId: ws.orgId, leadId, userId: ws.userId });
    const sentByAuto = conv.thread!.messages.filter(
      (m) => (m.kind === "text" || m.kind === "email") && m.automation === "Call reminders",
    );
    expect(sentByAuto.map((m) => m.kind).sort()).toEqual(["email", "text", "text"]);
  });

  it("a cancelled call stops, and its remaining reminders never go", async () => {
    const leadId = await newLead("Sam Ortiz", "+1 555 444 5555", "sam@example.com");
    const callId = await newCall(leadId, "2027-02-01T15:00:00Z", "2027-02-04T19:00:00Z");
    await tick("2027-02-01T15:01:00Z");
    expect(emails.at(-1)!.to).toBe("sam@example.com");
    await admin.from("calls").update({ cancelled: true }).eq("id", callId);
    const before = texts.length;
    await tick("2027-02-03T19:01:00Z");
    expect(texts).toHaveLength(before);
    expect(await runOf(callId)).toMatchObject({ status: "stopped", stop_reason: "Call cancelled" });
  });

  it("skips with a reason: booked before it was on, a missing link, a moment already passed", async () => {
    // Booked before the recipe was turned on: no booking email, but the texts still go.
    const lead1 = await newLead("Kai Ito", "+1 555 666 7777", "kai@example.com");
    const early = await newCall(lead1, "2027-01-09T12:00:00Z", "2027-03-04T19:00:00Z");
    // No meeting link: the booking email would have a hole in it.
    const lead2 = await newLead("Lee Park", "+1 555 888 9999", "lee@example.com");
    const noLink = await newCall(lead2, "2027-03-01T15:00:00Z", "2027-03-04T20:00:00Z", {
      meeting_link: null,
    });
    const sentBefore = emails.length;
    await tick("2027-03-01T15:01:00Z");
    expect(emails).toHaveLength(sentBefore);
    expect((await sendsFor(early))[0]).toMatchObject({
      step_id: "confirm",
      outcome: "skipped",
      reason: "Booked before this automation was turned on.",
    });
    expect((await sendsFor(noLink))[0]).toMatchObject({
      step_id: "confirm",
      outcome: "skipped",
      reason: "Nothing to fill {call_link} (the meeting link) for this call.",
    });

    // The scheduler was down through the day-before moment: skipped, not sent late.
    const textsBefore = texts.length;
    await tick("2027-03-03T22:00:00Z");
    expect(texts).toHaveLength(textsBefore);
    expect((await sendsFor(early)).find((s) => s.step_id === "day_before")).toMatchObject({
      outcome: "skipped",
      reason: "Too late to send.",
    });
  });

  it("holds a first text back in quiet hours, then skips it once its moment has passed", async () => {
    const leadId = await newLead("Ana Cruz", "+1 555 212 3434", "ana@example.com");
    // 9:30 AM in New York (EDT): the hour-before text falls at 8:30, before sending hours.
    const callId = await newCall(leadId, "2027-04-01T15:00:00Z", "2027-04-05T13:30:00Z");
    await tick("2027-04-01T15:01:00Z");
    await tick("2027-04-04T13:31:00Z");
    const before = texts.length;
    await tick("2027-04-05T12:31:00Z");
    expect(texts).toHaveLength(before);
    expect((await sendsFor(callId)).find((s) => s.step_id === "hour_before")).toBeUndefined();
    await tick("2027-04-05T12:50:00Z");
    expect((await sendsFor(callId)).find((s) => s.step_id === "hour_before")).toMatchObject({
      outcome: "skipped",
      reason: "Too late to send.",
    });
  });

  it("a Sendblue failure is recorded as failed, not retried", async () => {
    const leadId = await newLead("Bo Diaz", "+1 555 909 8080", "bo@example.com");
    const callId = await newCall(leadId, "2027-05-01T15:00:00Z", "2027-05-04T19:00:00Z");
    await tick("2027-05-01T15:01:00Z");
    sendblueAnswer = { ok: false, httpStatus: 400, errorKey: null, error: "Number not reachable" };
    await tick("2027-05-03T19:01:00Z");
    sendblueAnswer = null;
    expect((await sendsFor(callId)).find((s) => s.step_id === "day_before")).toMatchObject({
      outcome: "failed",
      reason: "Sendblue didn't send it: Number not reachable",
    });
    const before = texts.length;
    await tick("2027-05-03T19:05:00Z");
    expect(texts).toHaveLength(before);
  });

  it("only managers change it, and when it's off nothing sends", async () => {
    const { data: u } = await admin.auth.admin.createUser({
      email: `setter-${Date.now()}@example.test`,
      password: `Test-${Math.random().toString(36).slice(2, 12)}!`,
      email_confirm: true,
    });
    const setterId = u.user!.id;
    await admin.from("memberships").insert({ org_id: ws.orgId, user_id: setterId, role: "setter" });
    await expect(
      auto.setAutomationEnabled(admin, {
        orgId: ws.orgId,
        userId: setterId,
        recipe: "call_reminders",
        enabled: false,
      }),
    ).rejects.toThrow(/managers/);
    await admin.auth.admin.deleteUser(setterId);

    await auto.setAutomationEnabled(admin, {
      orgId: ws.orgId,
      userId: ws.userId,
      recipe: "call_reminders",
      enabled: false,
    });
    const leadId = await newLead("Cy Moss", "+1 555 303 4040", "cy@example.com");
    await newCall(leadId, "2027-06-01T15:00:00Z", "2027-06-04T19:00:00Z");
    const before = emails.length;
    await tick("2027-06-01T15:01:00Z");
    expect(emails).toHaveLength(before);

    const page = await auto.listAutomations(admin, ws.orgId, ws.userId, new Date());
    expect(page.canEdit).toBe(true);
    expect(page.channels).toEqual({ sms: true, email: true });
    expect(page.automations[0]).toMatchObject({ recipe: "call_reminders", enabled: false });
  });

  it("templates come filled in for the lead, with anything unfillable left to edit", async () => {
    const tpl = await import("../message-templates.server");
    await tpl.saveTemplate(admin, ws.orgId, ws.userId, {
      name: "Running late",
      channel: "sms",
      body: "Hi {first_name}, {closer_name} is running 5 minutes late for your {call_time} call.",
    });
    const leadId = await newLead("Rae Lin", "+1 555 717 2020", "rae@example.com");
    const callId = await newCall(leadId, "2027-07-01T15:00:00Z", "2027-07-08T18:00:00Z");
    const now = new Date("2027-07-02T12:00:00Z");
    const [t] = await tpl.templatesForLead(
      admin,
      { orgId: ws.orgId, leadId, userId: ws.userId },
      now,
    );
    expect(t).toMatchObject({
      name: "Running late",
      body: "Hi Rae, Alex is running 5 minutes late for your 2:00 PM EDT call.",
      missing: [],
    });
    await admin.from("calls").update({ cancelled: true }).eq("id", callId);
    const [u] = await tpl.templatesForLead(
      admin,
      { orgId: ws.orgId, leadId, userId: ws.userId },
      now,
    );
    expect(u.missing).toEqual(["closer_name", "call_time"]);
    expect(u.body).toBe(
      "Hi Rae, {closer_name} is running 5 minutes late for your {call_time} call.",
    );
  });
});
