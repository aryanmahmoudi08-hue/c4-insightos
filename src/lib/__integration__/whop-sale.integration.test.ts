/**
 * A Whop sale end to end, rehearsed before a real one arrives: a webhook
 * signed the way Whop signs it goes through the real /api/public/whop
 * handler into a real database, and the payment then credits the closer and
 * the setter the call report names ("Who set this call?").
 *
 * The handler uses the service-role client from process.env, so this file
 * points SUPABASE_URL at the throwaway test database before importing
 * anything — and refuses to run unless that database is on this machine,
 * so it can never write a fake sale to a real ledger or post to Discord.
 */
import { createHmac, randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, createTestWorkspace, teardownTestWorkspace, type TestWorkspace } from "./helpers";
import { formatDiscordMessage } from "../discord-format";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

const SECRET = "ws_rehearsal_secret_not_real";
const BUYER = `buyer-${Date.now()}@example.test`;

type Handler = (ctx: { request: Request }) => Promise<Response>;
let POST: Handler;
let repCashReport: typeof import("../rep-cash.server").repCashReport;

function signed(event: Record<string, unknown>, opts: { secret?: string; ageSeconds?: number } = {}) {
  const body = JSON.stringify(event);
  const id = `msg_${randomUUID()}`;
  const ts = String(Math.floor(Date.now() / 1000) - (opts.ageSeconds ?? 0));
  const sig = createHmac("sha256", opts.secret ?? SECRET).update(`${id}.${ts}.${body}`).digest("base64");
  return { body, headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` } };
}

/** Whop's envelope (id, data, type, timestamp, api_version) around a Payment
 *  in its current shape — the same fields readWhopPayment reads. */
function paymentEvent(type: string, data: Record<string, unknown>) {
  return {
    id: `evt_${randomUUID()}`,
    type,
    timestamp: new Date().toISOString(),
    api_version: "v1",
    data: {
      id: `pay_${randomUUID()}`,
      customer_email: BUYER.toUpperCase(),
      total: { amount: "3000.00", currency: "usd" },
      amount_after_fees: { amount: "2880.00", currency: "usd" },
      product_id: "prod_rehearsal",
      variant_id: "plan_rehearsal",
      line_items: [{ product_id: "prod_rehearsal", product_title: "Career AI Accelerator" }],
      billing_reason: "one_time",
      payment_method_type: "klarna",
      paid_at: new Date().toISOString(),
      ...data,
    },
  };
}

describe.skipIf(!isLocal)("a Whop sale, end to end", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let connectionId: string;
  let closerId: string;
  let setterId: string;
  let clientId: string;

  const send = (payload: { body: string; headers: Record<string, string> }, conn = connectionId) =>
    POST({
      request: new Request(`http://localhost/api/public/whop?connection_id=${conn}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...payload.headers },
        body: payload.body,
      }),
    });

  const paymentsFor = async () => {
    const { data } = await admin
      .from("payments")
      .select("*")
      .eq("org_id", ws.orgId)
      .order("collected_at");
    return (data ?? []) as Array<Record<string, unknown>>;
  };

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    ({ POST } = (await import("../../routes/api/public/whop")).Route.options.server!.handlers! as unknown as {
      POST: Handler;
    });
    ({ repCashReport } = await import("../rep-cash.server"));

    ws = await createTestWorkspace(admin, "whop-sale");
    const one = async (table: string, row: Record<string, unknown>) => {
      const { data, error } = await admin.from(table).insert({ org_id: ws.orgId, ...row }).select("id").single();
      if (error || !data) throw new Error(`${table}: ${error?.message}`);
      return (data as { id: string }).id;
    };

    connectionId = await one("connector_connections", {
      connector_id: "whop",
      state: "connected",
      config: { webhookSecret: SECRET },
    });
    closerId = await one("team_members", { name: "Casey Closer", role: "closer", active: true });
    setterId = await one("team_members", { name: "Sam Setter", role: "dm_setter", active: true });
    const leadId = await one("leads", { full_name: "Riley Buyer", email: BUYER });
    clientId = await one("clients", { full_name: "Riley Buyer", email: BUYER, lead_id: leadId });
    // The closer's call report: closed, and "Who set this call?" = Sam.
    await one("calls", {
      lead_id: leadId,
      lead_email: BUYER,
      closer_name: "Casey Closer",
      setter_member_id: setterId,
      status: "closed",
      closed: true,
      scheduled_for: new Date(Date.now() - 2 * 3600e3).toISOString(),
    });
  });

  afterAll(async () => {
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("refuses a webhook not signed with the connection's secret, and saves nothing", async () => {
    const res = await send(signed(paymentEvent("payment.succeeded", {}), { secret: "ws_wrong" }));
    expect(res.status).toBe(401);
    expect(await paymentsFor()).toEqual([]);
  });

  it("refuses a correctly signed webhook that's more than five minutes old (a replay)", async () => {
    const res = await send(signed(paymentEvent("payment.succeeded", {}), { ageSeconds: 600 }));
    expect(res.status).toBe(401);
    expect(await paymentsFor()).toEqual([]);
  });

  it("refuses a connection that isn't a connected Whop connection", async () => {
    const res = await send(signed(paymentEvent("payment.succeeded", {})), randomUUID());
    expect(res.status).toBe(404);
  });

  let firstEvent: ReturnType<typeof paymentEvent>;

  it("records a Klarna sale paid in full, matched to the client", async () => {
    firstEvent = paymentEvent("payment.succeeded", {});
    const res = await send(signed(firstEvent));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, matched_client: true });

    const [p] = await paymentsFor();
    expect(p).toMatchObject({
      client_id: clientId,
      status: "paid",
      processor: "whop",
      source_connector: "whop",
      amount_cents: 300000, // what the buyer paid, before Whop's fees
      currency: "USD",
      original_amount_cents: 300000,
      original_currency: "USD",
      payment_type: "pif", // one_time, even through Klarna
      payment_method: "klarna",
      product_name: "Career AI Accelerator",
      product_external_id: "prod_rehearsal",
      plan_external_id: "plan_rehearsal",
      billing_reason: "one_time",
    });
    expect((p.raw as { email: string }).email).toBe(BUYER);

    // The raw webhook is kept, as Whop sent it.
    const { data: raw } = await admin
      .from("raw_payloads")
      .select("resource, external_id")
      .eq("org_id", ws.orgId)
      .eq("connector_id", "whop");
    expect(raw).toEqual([{ resource: "payment.succeeded", external_id: (firstEvent.data as { id: string }).id }]);
  });

  it("announces it with the product, plan, Klarna, the amount and both reps", async () => {
    const { data: events } = await admin
      .from("events")
      .select("event_type, payload")
      .eq("org_id", ws.orgId)
      .eq("event_type", "payment.collected");
    expect(events).toHaveLength(1);
    const payload = events![0].payload as Record<string, unknown>;
    expect(payload).toMatchObject({
      product: "Career AI Accelerator",
      payment_type: "pif",
      payment_method: "klarna",
      amount_cents: 300000,
      processor: "whop",
      closer_name: "Casey Closer",
      setter_name: "Sam Setter",
    });
    // The #payments message, built from that event the way it's posted.
    const { content } = formatDiscordMessage("payment.collected", payload);
    for (const line of [
      "Payment collected — $3,000",
      "Processor: Whop",
      "Product: Career AI Accelerator",
      "Plan: Paid in Full",
      "Paid with: Klarna",
      "Cash collected: $3,000",
      "Closer: Casey Closer",
      "Setter: Sam Setter",
    ])
      expect(content).toContain(line);
  });

  it("ignores Whop retrying the same payment", async () => {
    const res = await send(signed(firstEvent));
    expect(await res.json()).toMatchObject({ ok: true, duplicate: true });
    expect(await paymentsFor()).toHaveLength(1);
  });

  it("credits the closer from the call report and the setter it names", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const report = await repCashReport(ws.orgId, ws.userId, today, today);
    expect(report.verifiedCents).toBe(300000);
    expect(report.unassigned).toEqual([]);
    const byId = Object.fromEntries(report.reps.map((r) => [r.memberId, r]));
    expect(byId[closerId]).toMatchObject({ name: "Casey Closer", closerCents: 300000, setterCents: 0 });
    expect(byId[setterId]).toMatchObject({ name: "Sam Setter", closerCents: 0, setterCents: 300000 });
    expect(report.via.closer.report).toBe(1);
    expect(report.via.setter.report).toBe(1);
  });

  it("records a plan's first charge as an installment, and a failed charge as failed", async () => {
    await send(
      signed(
        paymentEvent("payment.succeeded", {
          billing_reason: "subscription_create",
          payment_method_type: "card",
          total: { amount: "500.00", currency: "usd" },
        }),
      ),
    );
    await send(
      signed(
        paymentEvent("payment.failed", {
          billing_reason: "subscription_cycle",
          payment_method_type: "card",
          total: { amount: "500.00", currency: "usd" },
          substatus: "card_declined",
        }),
      ),
    );
    const rows = await paymentsFor();
    expect(rows).toHaveLength(3);
    const installment = rows.find((r) => r.billing_reason === "subscription_create");
    expect(installment).toMatchObject({ status: "paid", payment_type: "installment", amount_cents: 50000 });
    const failed = rows.find((r) => r.status === "failed");
    expect(failed).toMatchObject({
      payment_type: "installment",
      failure_reason: "card_declined",
      amount_cents: 50000,
    });

    // A failed charge is not cash: verified cash is the two that went through.
    const today = new Date().toISOString().slice(0, 10);
    const report = await repCashReport(ws.orgId, ws.userId, today, today);
    expect(report.verifiedCents).toBe(350000);
  });

  it("names no setter when the closer said the lead booked themselves", async () => {
    // A dialer is the lead's assigned setter in the CRM, but the closer's
    // report says nobody set the call: neither Discord nor cash credit
    // should fall back to the dialer.
    const selfBooker = `self-${Date.now()}@example.test`;
    const one = async (table: string, row: Record<string, unknown>) => {
      const { data, error } = await admin.from(table).insert({ org_id: ws.orgId, ...row }).select("id").single();
      if (error || !data) throw new Error(`${table}: ${error?.message}`);
      return (data as { id: string }).id;
    };
    const dialerId = await one("team_members", {
      name: "Dana Dialer",
      role: "inbound_dialer",
      active: true,
      user_id: ws.userId,
    });
    const leadId = await one("leads", { full_name: "Self Booker", email: selfBooker, assigned_setter_id: ws.userId });
    await one("clients", { full_name: "Self Booker", email: selfBooker, lead_id: leadId });
    await one("calls", {
      lead_id: leadId,
      lead_email: selfBooker,
      closer_name: "Casey Closer",
      self_booked: true,
      status: "closed",
      closed: true,
      scheduled_for: new Date(Date.now() - 3600e3).toISOString(),
    });

    const sale = paymentEvent("payment.succeeded", {
      customer_email: selfBooker,
      payment_method_type: "affirm",
      total: { amount: "1000.00", currency: "usd" },
    });
    const res = await send(signed(sale));
    const { payment_id } = (await res.json()) as { payment_id: string };

    const { data: events } = await admin
      .from("events")
      .select("payload")
      .eq("org_id", ws.orgId)
      .eq("event_type", "payment.collected")
      .eq("subject_id", payment_id);
    const payload = events![0].payload as Record<string, unknown>;
    expect(payload).toMatchObject({ closer_name: "Casey Closer", setter_name: null, payment_method: "affirm" });
    const { content } = formatDiscordMessage("payment.collected", payload);
    expect(content).toContain("Paid with: Affirm");
    expect(content).not.toContain("Setter:");

    const today = new Date().toISOString().slice(0, 10);
    const report = await repCashReport(ws.orgId, ws.userId, today, today);
    expect(report.reps.find((r) => r.memberId === dialerId)).toBeUndefined();
  });

  it("still records a sale from a buyer it can't match, and leaves it for an admin to credit", async () => {
    const stranger = `stranger-${Date.now()}@example.test`;
    const res = await send(signed(paymentEvent("payment.succeeded", { customer_email: stranger })));
    expect(await res.json()).toMatchObject({ ok: true, matched_client: false });
    const today = new Date().toISOString().slice(0, 10);
    const report = await repCashReport(ws.orgId, ws.userId, today, today);
    expect(report.unassigned).toHaveLength(1);
    expect(report.unassigned[0]).toMatchObject({ amountCents: 300000, processor: "whop" });
  });
  describe("refunds and disputes", () => {
    const payId = () => (firstEvent.data as { id: string }).id;
    const event = (type: string, data: Record<string, unknown>) => ({
      id: `evt_${randomUUID()}`,
      type,
      timestamp: new Date().toISOString(),
      api_version: "v1",
      data,
    });
    const firstPayment = async () => {
      const { data } = await admin
        .from("payments")
        .select("id, status")
        .eq("org_id", ws.orgId)
        .eq("external_id", payId())
        .single();
      return data as { id: string; status: string };
    };
    const announced = async (type: string) => {
      const { data } = await admin
        .from("events")
        .select("payload")
        .eq("org_id", ws.orgId)
        .eq("event_type", type);
      return (data ?? []).map((e) => e.payload as Record<string, unknown>);
    };
    const verified = async () => {
      const today = new Date().toISOString().slice(0, 10);
      return repCashReport(ws.orgId, ws.userId, today, today);
    };

    it("waits for a refund to go through before it changes anything", async () => {
      const res = await send(
        signed(
          event("refund.created", {
            id: "rfnd_rehearsal",
            payment: { id: payId() },
            status: "pending",
            amount: 1000,
            currency: "usd",
            reason: "requested_by_customer",
          }),
        ),
      );
      expect(await res.json()).toMatchObject({ ok: true, announced: false });
      expect((await firstPayment()).status).toBe("paid");
      expect(await announced("payment.refunded")).toEqual([]);
    });

    it("takes a partial refund off the sale, and off the reps' verified cash", async () => {
      const before = await verified();
      const res = await send(
        signed(
          event("refund.updated", {
            id: "rfnd_rehearsal",
            payment: { id: payId() },
            status: "succeeded",
            amount: 1000,
            currency: "usd",
            reason: "requested_by_customer",
          }),
        ),
      );
      expect(await res.json()).toMatchObject({ ok: true, announced: true });
      expect((await firstPayment()).status).toBe("partial");

      const after = await verified();
      expect(before.verifiedCents - after.verifiedCents).toBe(100000);
      const casey = (r: typeof after) => r.reps.find((x) => x.memberId === closerId)!.closerCents;
      const sam = (r: typeof after) => r.reps.find((x) => x.memberId === setterId)!.setterCents;
      expect(casey(before) - casey(after)).toBe(100000);
      expect(sam(before) - sam(after)).toBe(100000);

      const [refund] = await announced("payment.refunded");
      expect(refund).toMatchObject({
        amount_cents: 100000,
        processor: "whop",
        email: BUYER,
        product: "Career AI Accelerator",
        closer_name: "Casey Closer",
        setter_name: "Sam Setter",
      });
      const { content } = formatDiscordMessage("payment.refunded", refund);
      expect(content).toContain("Casey Closer");
      expect(content).toContain("Sam Setter");
    });

    it("records a chargeback with its deadline, names the reps, and posts again when it's decided", async () => {
      const due = new Date(Date.now() + 7 * 86400e3).toISOString();
      const dispute = (status: string) =>
        event(status === "needs_response" ? "dispute.created" : "dispute.updated", {
          id: "dspt_rehearsal",
          payment: { id: payId(), user: {} },
          status,
          reason: "fraudulent",
          amount: { amount: "2000.00", currency: "usd" },
          evidence_due_at: due,
        });
      await send(signed(dispute("needs_response")));
      const { data: rows } = await admin
        .from("payment_disputes")
        .select("kind, status, amount_cents, payment_id, email, evidence_due_at")
        .eq("org_id", ws.orgId)
        .eq("external_id", "dspt_rehearsal");
      expect(rows).toHaveLength(1);
      expect(rows![0]).toMatchObject({
        kind: "dispute",
        status: "needs_response",
        amount_cents: 200000,
        payment_id: (await firstPayment()).id,
        email: BUYER, // from the payment we saved; the dispute carried none
      });
      expect(new Date(rows![0].evidence_due_at as string).getTime()).toBe(new Date(due).getTime());
      const [opened] = await announced("payment.disputed");
      expect(opened).toMatchObject({ closer_name: "Casey Closer", setter_name: "Sam Setter", reason: "fraudulent" });

      // Whop resending the same state posts nothing new; a decision does.
      await send(signed(dispute("needs_response")));
      expect(await announced("payment.disputed")).toHaveLength(1);
      await send(signed(dispute("won")));
      expect(await announced("payment.dispute_resolved")).toHaveLength(1);
      // A dispute alone doesn't take the money off; only a refund or a loss does.
      expect((await firstPayment()).status).toBe("partial");
    });
  });
});
