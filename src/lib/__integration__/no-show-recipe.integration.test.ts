/**
 * The no-show recipe, against a real migrated database with Sendblue and
 * Resend faked: a closer marks a call "No Show" (the post-call form writes
 * its own call row, often with only the lead's email) and the lead gets a
 * re-book sequence that stops when they book again or reply; one sequence
 * per person even when the no-show is logged twice; texts left to a rep
 * who's already on it; nothing for a no-show marked days late, one undone
 * by the closer, or one marked before the recipe was turned on.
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

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);
const BOOKING = "https://calendly.com/brand/intro";

describe.skipIf(!isLocal)("no-show recipe", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let auto: typeof import("../automations.server");
  let lineId = "";
  const emails: SendEmailInput[] = [];
  const texts: Array<{ to: string; content: string }> = [];
  let n = 1;
  const resend: Send = async (input) => {
    emails.push(input);
    return { ok: true, id: `re_noshow_${n++}` };
  };
  const sendblue = async (i: { to: string; content: string; fromNumber: string }) => {
    texts.push({ to: i.to, content: i.content });
    return { ok: true as const, messageHandle: `sb_noshow_${n++}`, status: "QUEUED" };
  };
  const envBefore = { ...process.env };
  const tick = (iso: string) =>
    auto.processAutomations(admin, new Date(iso), { sendblue, resend }, { orgId: ws.orgId });
  const emailsTo = (to: string) => emails.filter((e) => e.to === to);
  const textsTo = (to: string) => texts.filter((t) => t.to === to);

  async function newLead(name: string, phone: string, email: string) {
    const { data, error } = await admin
      .from("leads")
      .insert({
        org_id: ws.orgId,
        full_name: name,
        phone,
        email,
        created_at: "2027-02-01T15:00:00Z",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }
  async function call(row: Record<string, unknown>) {
    const { data, error } = await admin
      .from("calls")
      .insert({ org_id: ws.orgId, ...row })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }
  /** What the post-call form writes: its own row, the email, the day at midnight NY. */
  const markedNoShow = (email: string, day: string, loggedAt: string, extra = {}) =>
    call({
      lead_email: email,
      status: "no_show",
      showed: false,
      closer_name: "Marcus",
      scheduled_for: `${day}T05:00:00Z`,
      created_at: loggedAt,
      ...extra,
    });
  async function runsFor(leadId: string) {
    const { data } = await admin
      .from("automation_runs")
      .select(
        "status, stop_reason, call_id, automations!inner(recipe), automation_step_sends(step_id, outcome, reason)",
      )
      .eq("lead_id", leadId)
      .eq("automations.recipe", "no_show");
    return (data ?? []) as unknown as Array<{
      status: string;
      stop_reason: string | null;
      call_id: string | null;
      automation_step_sends: Array<{ step_id: string; outcome: string; reason: string | null }>;
    }>;
  }

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.RESEND_WEBHOOK_SECRET = "whsec_dGVzdA==";
    process.env.APP_URL = "https://app.test";
    auto = await import("../automations.server");

    ws = await createTestWorkspace(admin, "no-show-recipe");
    await admin
      .from("organizations")
      .update({
        name: "Brand Coaching",
        settings: {
          notifications: { timeZone: "America/New_York" },
          scheduling: { calendlyUrl: BOOKING },
        },
      })
      .eq("id", ws.orgId);
    const { data: accts, error } = await admin
      .from("crm_communication_accounts")
      .insert([
        {
          org_id: ws.orgId,
          provider: "resend",
          channel: "email",
          address_value: "team@mail.noshow.test",
          display_name: "Brand Coaching",
          external_account_id: "dom_noshow",
          connection_status: "connected",
          is_default: true,
          settings: { domain: "mail.noshow.test", status: "verified", records: [] },
        },
        {
          org_id: ws.orgId,
          provider: "sendblue",
          channel: "sms",
          address_value: "+15550002222",
          display_name: "Brand line",
          external_account_id: null,
          connection_status: "connected",
          is_default: true,
          settings: {},
        },
      ])
      .select("id, provider");
    if (error) throw new Error(error.message);
    lineId = accts!.find((a) => a.provider === "sendblue")!.id;
    await auto.setAutomationEnabled(
      admin,
      { orgId: ws.orgId, userId: ws.userId, recipe: "no_show", enabled: true },
      new Date("2027-02-10T00:00:00Z"),
    );
  });
  afterAll(async () => {
    process.env = envBefore;
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("re-books a no-show once, and stops when they book again", async () => {
    const ana = await newLead("Ana Silva", "+1 555 212 3001", "ana@example.com");
    // Post-call form (email only, any case), then "Log a sales call" for the same miss.
    await markedNoShow("ANA@example.com", "2027-02-10", "2027-02-10T20:00:00Z");
    await call({
      lead_id: ana,
      status: "no_show",
      scheduled_for: "2027-02-10T19:00:00Z",
      created_at: "2027-02-10T20:03:00Z",
    });

    await tick("2027-02-10T20:05:00Z");
    expect(texts).toHaveLength(0);
    await tick("2027-02-10T20:11:00Z");
    expect(textsTo("+15552123001")).toEqual([
      {
        to: "+15552123001",
        content:
          "Hi Ana, it's Brand Coaching. Looks like we missed each other on the call. No worries! Want me to send you a link to grab a new time?",
      },
    ]);
    expect(await runsFor(ana)).toHaveLength(1);

    await tick("2027-02-11T20:01:00Z");
    expect(emailsTo("ana@example.com").map((e) => e.subject)).toEqual(["Want to find a new time?"]);
    expect(emailsTo("ana@example.com")[0].text).toContain(`pick a new time here: ${BOOKING}`);

    // She books again through Calendly.
    await call({
      lead_id: ana,
      lead_email: "ana@example.com",
      status: "booked",
      scheduled_for: "2027-02-15T19:00:00Z",
      created_at: "2027-02-12T10:00:00Z",
    });
    await tick("2027-02-13T20:01:00Z");
    expect(textsTo("+15552123001")).toHaveLength(1);
    expect((await runsFor(ana))[0]).toMatchObject({
      status: "stopped",
      stop_reason: "They booked again",
    });
  });

  it("stops on a reply, leaves texting to a rep who's on it, and skips late, undone or earlier no-shows", async () => {
    const ben = await newLead("Ben Ode", "+1 555 212 3002", "ben@example.com");
    const cy = await newLead("Cy Park", "+1 555 212 3003", "cy@example.com");
    const lou = await newLead("Lou Late", "+1 555 212 3004", "lou@example.com");
    const fay = await newLead("Fay Fix", "+1 555 212 3005", "fay@example.com");
    const eve = await newLead("Eve Early", "+1 555 212 3006", "eve@example.com");
    const at = "2027-02-20T18:00:00Z";
    await markedNoShow("ben@example.com", "2027-02-20", at);
    await markedNoShow("cy@example.com", "2027-02-20", at);
    await markedNoShow("lou@example.com", "2027-02-16", at);
    const fayCall = await markedNoShow("fay@example.com", "2027-02-20", at);
    await markedNoShow("eve@example.com", "2027-02-09", "2027-02-09T18:00:00Z");

    // Ben texts back; Marcus dials Cy himself.
    const { data: thread } = await admin
      .from("crm_communication_threads")
      .insert({
        org_id: ws.orgId,
        account_id: lineId,
        channel: "sms",
        external_thread_id: "sms:+15552123002:+15550002222",
        legacy_lead_id: ben,
        status: "open",
      })
      .select("id")
      .single();
    await admin.from("crm_communication_messages").insert({
      org_id: ws.orgId,
      thread_id: thread!.id,
      account_id: lineId,
      provider: "sendblue",
      direction: "inbound",
      status: "received",
      body_text: "sorry, got stuck at work",
      created_at: "2027-02-20T18:05:00Z",
    });
    await admin.from("crm_call_sessions").insert({
      org_id: ws.orgId,
      legacy_lead_id: cy,
      provider: "twilio",
      direction: "outbound",
      status: "completed",
      created_at: "2027-02-20T18:06:00Z",
    });
    // The closer corrects Fay's record: she did show.
    await admin.from("calls").update({ status: "showed", showed: true }).eq("id", fayCall);

    await tick("2027-02-20T18:11:00Z");
    expect(textsTo("+15552123002")).toHaveLength(0);
    expect(textsTo("+15552123003")).toHaveLength(0);
    expect((await runsFor(ben))[0]).toMatchObject({
      status: "stopped",
      stop_reason: "They replied",
    });
    expect((await runsFor(cy))[0].automation_step_sends).toContainEqual({
      step_id: "rebook_text",
      outcome: "skipped",
      reason: "Someone on the team already reached out.",
    });
    expect((await runsFor(lou))[0]).toMatchObject({
      status: "stopped",
      stop_reason: "Marked a no-show more than two days after the call.",
    });
    expect(await runsFor(fay)).toHaveLength(0);
    expect(await runsFor(eve)).toHaveLength(0);

    await tick("2027-02-21T18:01:00Z");
    expect(emailsTo("cy@example.com")).toHaveLength(1);
    expect(emailsTo("ben@example.com")).toHaveLength(0);
    expect(emailsTo("lou@example.com")).toHaveLength(0);
  });
});
