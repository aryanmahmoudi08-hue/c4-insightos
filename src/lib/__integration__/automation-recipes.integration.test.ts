/**
 * The recipes beyond call reminders, against a real migrated database with
 * Sendblue and Resend faked:
 *  - Applied, not booked: nudges people who applied and didn't book; stops
 *    when they book or reply; no text if a rep already reached out; nothing
 *    for partial applications or anyone who applied before it was turned on.
 *  - Payment failed: one sequence per failure episode however many retries
 *    fail, stopping when they pay.
 *  - Welcome: once per new client, on their first payment only.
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

describe.skipIf(!isLocal)("more automation recipes", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let auto: typeof import("../automations.server");
  let lineId = "";
  const emails: SendEmailInput[] = [];
  const texts: Array<{ to: string; content: string }> = [];
  let n = 1;
  const resend: Send = async (input) => {
    emails.push(input);
    return { ok: true, id: `re_recipes_${n++}` };
  };
  const sendblue = async (i: { to: string; content: string; fromNumber: string }) => {
    texts.push({ to: i.to, content: i.content });
    return { ok: true as const, messageHandle: `sb_${n++}`, status: "QUEUED" };
  };
  const envBefore = { ...process.env };
  const tick = (iso: string) =>
    auto.processAutomations(admin, new Date(iso), { sendblue, resend }, { orgId: ws.orgId });
  const emailsTo = (to: string) => emails.filter((e) => e.to === to);
  const textsTo = (to: string) => texts.filter((t) => t.to === to);

  async function newLead(name: string, phone: string, email: string, extra = {}) {
    const { data, error } = await admin
      .from("leads")
      .insert({ org_id: ws.orgId, full_name: name, phone, email, ...extra })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }
  const applicant = (name: string, phone: string, email: string, at: string, extra = {}) =>
    newLead(name, phone, email, {
      created_at: at,
      application_data: { revenue: "$10k/mo" },
      ...extra,
    });
  async function newClient(name: string, email: string, leadId: string | null) {
    const { data, error } = await admin
      .from("clients")
      .insert({
        org_id: ws.orgId,
        full_name: name,
        email,
        lead_id: leadId,
        offer_name: "Accelerator",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }
  async function pay(
    clientId: string | null,
    status: "paid" | "failed",
    at: string,
    cents = 125_000,
  ) {
    const { data, error } = await admin
      .from("payments")
      .insert({
        org_id: ws.orgId,
        client_id: clientId,
        status,
        collected_at: at,
        amount_cents: cents,
        currency: "USD",
        original_amount_cents: cents,
        original_currency: "USD",
        fx_rate: 1,
        fx_source: "test",
        raw: {},
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }
  async function runFor(leadId: string, recipe: string) {
    const { data } = await admin
      .from("automation_runs")
      .select(
        "status, stop_reason, automations!inner(recipe), automation_step_sends(step_id, outcome, reason)",
      )
      .eq("lead_id", leadId)
      .eq("automations.recipe", recipe);
    return (data ?? []) as unknown as Array<{
      status: string;
      stop_reason: string | null;
      automation_step_sends: Array<{ step_id: string; outcome: string; reason: string | null }>;
    }>;
  }
  const outcomes = (r: { automation_step_sends: Array<{ step_id: string; outcome: string }> }) =>
    Object.fromEntries(r.automation_step_sends.map((s) => [s.step_id, s.outcome]));

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.RESEND_WEBHOOK_SECRET = "whsec_dGVzdA==";
    process.env.APP_URL = "https://app.test";
    auto = await import("../automations.server");

    ws = await createTestWorkspace(admin, "automation-recipes");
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
          address_value: "team@mail.recipes.test",
          display_name: "Brand Coaching",
          external_account_id: "dom_1",
          connection_status: "connected",
          is_default: true,
          settings: { domain: "mail.recipes.test", status: "verified", records: [] },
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
      ])
      .select("id, provider");
    if (error) throw new Error(error.message);
    lineId = accts!.find((a) => a.provider === "sendblue")!.id;
    for (const recipe of ["applied_not_booked", "payment_failed", "welcome"] as const)
      await auto.setAutomationEnabled(
        admin,
        { orgId: ws.orgId, userId: ws.userId, recipe, enabled: true },
        new Date("2027-01-10T00:00:00Z"),
      );
  });
  afterAll(async () => {
    process.env = envBefore;
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("applied, not booked: nudges, stops on booking or a reply, leaves texting to a rep who's on it", async () => {
    const at = "2027-01-10T15:00:00Z";
    const nia = await applicant("Nia Brooks", "+1 555 234 5678", "nia@example.com", at);
    const omar = await applicant("Omar Hale", "+1 555 345 6789", "omar@example.com", at);
    const pia = await applicant("Pia Ward", "+1 555 456 7890", "pia@example.com", at);
    const quinn = await applicant("Quinn Ray", "+1 555 567 8901", "quinn@example.com", at);
    await applicant("Half Done", "+1 555 678 1234", "half@example.com", at, {
      application_partial: true,
    });
    await applicant("Early Bird", "+1 555 789 2345", "early@example.com", "2027-01-09T15:00:00Z");

    await tick("2027-01-10T15:30:00Z");
    expect(emails).toHaveLength(0);

    await tick("2027-01-10T16:01:00Z");
    expect(emailsTo("nia@example.com")).toHaveLength(1);
    expect(emailsTo("nia@example.com")[0]).toMatchObject({ subject: "Grab a time, Nia" });
    expect(emailsTo("nia@example.com")[0].text).toContain(`Pick a time here: ${BOOKING}`);
    expect(emails.map((e) => e.to).sort()).toEqual([
      "nia@example.com",
      "omar@example.com",
      "pia@example.com",
      "quinn@example.com",
    ]);

    // Omar gets a call from a rep, Pia books, Quinn texts back.
    await admin.from("crm_call_sessions").insert({
      org_id: ws.orgId,
      legacy_lead_id: omar,
      provider: "twilio",
      direction: "outbound",
      status: "completed",
    });
    await admin.from("calls").insert({
      org_id: ws.orgId,
      lead_id: pia,
      status: "booked",
      scheduled_for: "2027-01-12T19:00:00Z",
    });
    const { data: thread } = await admin
      .from("crm_communication_threads")
      .insert({
        org_id: ws.orgId,
        account_id: lineId,
        channel: "sms",
        external_thread_id: "sms:+15555678901:+15550001111",
        legacy_lead_id: quinn,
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
      body_text: "yes I'm interested",
      created_at: "2027-01-10T16:30:00Z",
    });

    await tick("2027-01-10T17:01:00Z");
    expect(texts).toEqual([
      {
        to: "+15552345678",
        content:
          "Hi Nia, it's Brand Coaching. Saw your application come through. Want me to send you the link to book your call?",
      },
    ]);
    expect((await runFor(omar, "applied_not_booked"))[0].automation_step_sends).toContainEqual({
      step_id: "book_text",
      outcome: "skipped",
      reason: "Someone on the team already reached out.",
    });
    expect((await runFor(pia, "applied_not_booked"))[0]).toMatchObject({
      status: "stopped",
      stop_reason: "They booked a call",
    });
    expect((await runFor(quinn, "applied_not_booked"))[0]).toMatchObject({
      status: "stopped",
      stop_reason: "They replied",
    });

    await tick("2027-01-11T15:01:00Z");
    expect(emailsTo("nia@example.com").map((e) => e.subject)).toEqual([
      "Grab a time, Nia",
      "Still want to chat?",
    ]);
    expect(emailsTo("omar@example.com")).toHaveLength(2);
    expect(emailsTo("pia@example.com")).toHaveLength(1);
    expect(emailsTo("quinn@example.com")).toHaveLength(1);
    expect(emailsTo("half@example.com")).toHaveLength(0);
    expect(emailsTo("early@example.com")).toHaveLength(0);
    expect((await runFor(nia, "applied_not_booked"))[0].status).toBe("done");
  });

  it("payment failed: one sequence however many retries fail, and it stops when they pay", async () => {
    const rex = await newLead("Rex Vale", "+1 555 678 9012", "rex@example.com");
    const client = await newClient("Rex Vale", "rex@example.com", rex);

    await pay(client, "failed", "2027-02-01T15:00:00Z");
    await tick("2027-02-01T15:01:00Z");
    expect(emailsTo("rex@example.com")).toHaveLength(1);
    expect(emailsTo("rex@example.com")[0].text).toContain(
      "Your payment of $1,250 didn't go through.",
    );

    // The processor retries and it fails again: no second sequence, then or later.
    await pay(client, "failed", "2027-02-01T18:00:00Z");
    await tick("2027-02-01T18:01:00Z");
    await tick("2027-02-02T15:01:00Z");
    await tick("2027-02-02T15:02:00Z");
    await tick("2027-02-02T18:01:00Z");
    expect(emailsTo("rex@example.com")).toHaveLength(1);
    expect(textsTo("+15556789012").map((t) => t.content)).toEqual([
      "Hi Rex, it's Brand Coaching. Your payment of $1,250 didn't go through. Can you take a look? Reply here if you need a hand.",
    ]);

    // Next month's installment fails, then they pay: the text never goes.
    await pay(client, "failed", "2027-03-01T15:00:00Z", 9_950);
    await tick("2027-03-01T15:01:00Z");
    expect(emailsTo("rex@example.com").at(-1)!.text).toContain("$99.50");
    await pay(client, "paid", "2027-03-01T20:00:00Z", 9_950);
    await tick("2027-03-02T15:01:00Z");
    expect(textsTo("+15556789012")).toHaveLength(1);
    const runs = await runFor(rex, "payment_failed");
    expect(runs.map((r) => [r.status, r.stop_reason]).sort()).toEqual([
      ["done", null],
      ["stopped", "They paid"],
    ]);
  });

  it("welcome: once per new client, on the first payment, and never for someone with no lead", async () => {
    const sky = await newLead("Sky Lund", "+1 555 789 0123", "sky@example.com");
    const client = await newClient("Sky Lund", "sky@example.com", sky);
    await pay(client, "paid", "2027-04-01T15:00:00Z");
    await tick("2027-04-01T15:01:00Z");
    expect(emailsTo("sky@example.com").map((e) => e.subject)).toEqual([
      "Welcome to Brand Coaching",
    ]);
    await tick("2027-04-01T15:11:00Z");
    expect(textsTo("+15557890123")).toHaveLength(1);

    // Their second payment isn't a welcome.
    await pay(client, "paid", "2027-04-15T15:00:00Z");
    await tick("2027-04-15T15:01:00Z");
    expect(emailsTo("sky@example.com")).toHaveLength(1);

    // An existing client (paid before it was turned on) paying again, and a
    // buyer with no lead behind them: nothing.
    const old = await newLead("Tal Moe", "+1 555 890 1234", "tal@example.com");
    const oldClient = await newClient("Tal Moe", "tal@example.com", old);
    await pay(oldClient, "paid", "2027-01-05T15:00:00Z");
    await pay(oldClient, "paid", "2027-04-20T15:00:00Z");
    const stranger = await newClient("No Lead", "nolead@example.com", null);
    await pay(stranger, "paid", "2027-04-20T15:00:00Z");
    await tick("2027-04-20T15:01:00Z");
    expect(emailsTo("tal@example.com")).toHaveLength(0);
    expect(emailsTo("nolead@example.com")).toHaveLength(0);

    const page = await auto.listAutomations(
      admin,
      ws.orgId,
      ws.userId,
      new Date("2027-04-21T00:00:00Z"),
    );
    expect(page.automations.map((a) => [a.recipe, a.enabled])).toEqual([
      ["call_reminders", false],
      ["applied_not_booked", true],
      ["payment_failed", true],
      ["welcome", true],
      ["no_show", false],
    ]);
  });
});
