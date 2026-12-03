/**
 * The whole funnel for one buyer, with nothing seeded by hand: they book on
 * Calendly, the closer files the call report, they pay on Whop, then get a
 * partial refund. Each step goes through the real webhook handler or the
 * same write the page makes, into a throwaway database on this machine.
 *
 * Refuses to run unless that database is local, so it can never write a fake
 * sale to a real ledger or post to Discord.
 */
import { createHmac, randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

const CALENDLY_KEY = "calendly_rehearsal_key_not_real";
const WHOP_SECRET = "ws_rehearsal_secret_not_real";
const BUYER = `jordan-${Date.now()}@example.test`;

type Handler = (ctx: { request: Request }) => Promise<Response>;

describe.skipIf(!isLocal)("one buyer, booking to refund", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let calendlyPost: Handler;
  let whopPost: Handler;
  let repCashReport: typeof import("../rep-cash.server").repCashReport;
  let calendlyConn: string;
  let whopConn: string;
  let closerId: string;
  let setterId: string;
  let leadId: string;
  const paymentId = `pay_${randomUUID()}`;
  const today = () => new Date().toISOString().slice(0, 10);

  const calendly = (event: string, payload: Record<string, unknown>) => {
    const body = JSON.stringify({ event, payload });
    const t = String(Math.floor(Date.now() / 1000));
    const sig = createHmac("sha256", CALENDLY_KEY).update(`${t}.${body}`).digest("hex");
    return calendlyPost({
      request: new Request(`http://localhost/api/public/calendly?connection_id=${calendlyConn}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "calendly-webhook-signature": `t=${t},v1=${sig}`,
        },
        body,
      }),
    });
  };

  const whop = (type: string, data: Record<string, unknown>) => {
    const body = JSON.stringify({
      id: `evt_${randomUUID()}`,
      type,
      timestamp: new Date().toISOString(),
      api_version: "v1",
      data,
    });
    const id = `msg_${randomUUID()}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac("sha256", WHOP_SECRET).update(`${id}.${ts}.${body}`).digest("base64");
    return whopPost({
      request: new Request(`http://localhost/api/public/whop?connection_id=${whopConn}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": id,
          "webhook-timestamp": ts,
          "webhook-signature": `v1,${sig}`,
        },
        body,
      }),
    });
  };

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    const handlers = async (path: string) =>
      (await import(path)).Route.options.server!.handlers! as unknown as { POST: Handler };
    calendlyPost = (await handlers("../../routes/api/public/calendly")).POST;
    whopPost = (await handlers("../../routes/api/public/whop")).POST;
    ({ repCashReport } = await import("../rep-cash.server"));

    ws = await createTestWorkspace(admin, "sale-journey");
    const one = async (table: string, row: Record<string, unknown>) => {
      const { data, error } = await admin
        .from(table)
        .insert({ org_id: ws.orgId, ...row })
        .select("id")
        .single();
      if (error || !data) throw new Error(`${table}: ${error?.message}`);
      return (data as { id: string }).id;
    };
    calendlyConn = await one("connector_connections", {
      connector_id: "calendly",
      state: "connected",
      config: { signingKey: CALENDLY_KEY },
    });
    whopConn = await one("connector_connections", {
      connector_id: "whop",
      state: "connected",
      config: { webhookSecret: WHOP_SECRET },
    });
    closerId = await one("team_members", { name: "Casey Closer", role: "closer", active: true });
    setterId = await one("team_members", { name: "Sam Setter", role: "dm_setter", active: true });
  });

  afterAll(async () => {
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("1. a Calendly booking creates the lead and the booked call", async () => {
    const res = await calendly("invitee.created", {
      uri: `https://api.calendly.com/scheduled_events/ev1/invitees/${randomUUID()}`,
      email: BUYER,
      name: "Jordan Buyer",
      event: "",
      questions_and_answers: [],
    });
    expect(await res.json()).toMatchObject({ ok: true, mapped: true, action: "booked" });

    const { data: leads } = await admin
      .from("leads")
      .select("id, full_name, email")
      .eq("org_id", ws.orgId);
    expect(leads).toHaveLength(1);
    expect(leads![0]).toMatchObject({ full_name: "Jordan Buyer" });
    leadId = leads![0].id;

    const { data: calls } = await admin
      .from("calls")
      .select("lead_id, lead_email, source_connector")
      .eq("org_id", ws.orgId);
    expect(calls).toEqual([
      expect.objectContaining({ lead_id: leadId, source_connector: "calendly" }),
    ]);
  });

  it("2. the closer files a closed call report naming the setter", async () => {
    // The same insert the closer page makes, as a signed-in member.
    const { error } = await ws.userClient.from("calls").insert({
      org_id: ws.orgId,
      lead_id: leadId,
      lead_email: BUYER,
      closer_name: "Casey Closer",
      setter_member_id: setterId,
      self_booked: false,
      status: "closed",
      showed: true,
      offer_made: true,
      closed: true,
      contract_value_cents: 300000,
      cash_collected_cents: 300000,
      scheduled_for: new Date(Date.now() - 3600e3).toISOString(),
    } as never);
    expect(error).toBeNull();
  });

  it("3. the Whop payment is recorded and matched to the buyer", async () => {
    const res = await whop("payment.succeeded", {
      id: paymentId,
      customer_email: BUYER,
      total: { amount: "3000.00", currency: "usd" },
      amount_after_fees: { amount: "2880.00", currency: "usd" },
      product_id: "prod_rehearsal",
      line_items: [{ product_id: "prod_rehearsal", product_title: "Career AI Accelerator" }],
      billing_reason: "one_time",
      payment_method_type: "card",
      paid_at: new Date().toISOString(),
    });
    const body = await res.json();
    expect(body).toMatchObject({ ok: true });
    expect(body.matched_client).toBe(true);

    // They're on the Clients list now, built from their lead.
    const { data: clients } = await admin
      .from("clients")
      .select("lead_id, full_name, email, offer_name")
      .eq("org_id", ws.orgId);
    expect(clients).toEqual([
      {
        lead_id: leadId,
        full_name: "Jordan Buyer",
        email: BUYER,
        offer_name: "Career AI Accelerator",
      },
    ]);
  });

  it("4. the closer and the setter are credited the cash", async () => {
    const report = await repCashReport(ws.orgId, ws.userId, today(), today());
    expect(report.unassigned).toEqual([]);
    expect(report.verifiedCents).toBe(300000);
    expect(report.reps.find((r) => r.memberId === closerId)?.closerCents).toBe(300000);
    expect(report.reps.find((r) => r.memberId === setterId)?.setterCents).toBe(300000);
  });

  it("5. a partial refund comes off the sale and off both reps", async () => {
    const res = await whop("refund.updated", {
      id: "rfnd_journey",
      payment: { id: paymentId },
      status: "succeeded",
      amount: 500,
      currency: "usd",
      reason: "requested_by_customer",
    });
    expect(await res.json()).toMatchObject({ ok: true });
    const report = await repCashReport(ws.orgId, ws.userId, today(), today());
    expect(report.verifiedCents).toBe(250000);
    expect(report.reps.find((r) => r.memberId === closerId)?.closerCents).toBe(250000);
    expect(report.reps.find((r) => r.memberId === setterId)?.setterCents).toBe(250000);
  });

  it("6. a buyer who was never a lead isn't made a client, and a failed charge makes no one a client", async () => {
    const pay = (email: string, type: string) =>
      whop(type, {
        id: `pay_${randomUUID()}`,
        customer_email: email,
        total: { amount: "500.00", currency: "usd" },
        paid_at: new Date().toISOString(),
      });
    const stranger = `stranger_1-${Date.now()}@example.test`;
    expect(await (await pay(stranger, "payment.succeeded")).json()).toMatchObject({
      matched_client: false,
    });

    // A lead whose card fails stays a lead.
    const declined = `declined-${Date.now()}@example.test`;
    await admin
      .from("leads")
      .insert({ org_id: ws.orgId, full_name: "Dee Declined", email: declined });
    expect(await (await pay(declined, "payment.failed")).json()).toMatchObject({
      matched_client: false,
    });

    const { count } = await admin
      .from("clients")
      .select("id", { count: "exact", head: true })
      .eq("org_id", ws.orgId);
    expect(count).toBe(1);
  });
});
