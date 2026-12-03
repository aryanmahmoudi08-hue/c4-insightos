/**
 * Payments that don't come from a processor's webhook, against a real
 * database: a closer submits a Zelle they took, an admin approves or
 * rejects it, and an admin logs a payment by hand. Each lands in the
 * ledger credited to the reps named on it, and is announced like any other.
 *
 * Like whop-sale, this points the server code's SUPABASE_URL at the
 * throwaway test database, and only runs when that database is on this
 * machine.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, createTestWorkspace, teardownTestWorkspace, type TestWorkspace } from "./helpers";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const anonKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

const today = () => new Date().toISOString().slice(0, 10);

describe.skipIf(!isLocal)("hand-logged payments and rep submissions", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let outsider: TestWorkspace;
  let closerUserId: string;
  let closerClient: SupabaseClient;
  let caseyId: string;
  let samId: string;
  let clientId: string;
  let rc: typeof import("../rep-cash.server");
  let logManualPayment: typeof import("../manual-payments.server").logManualPayment;

  const submission = (overrides: Record<string, unknown> = {}) => ({
    orgId: ws.orgId,
    clientId,
    amountCents: 250000,
    currency: "USD" as const,
    collectedOn: today(),
    processor: "zelle" as const,
    paymentType: "pif" as const,
    reference: "ZELLE-123",
    note: "Sent from her business account",
    closerMemberId: caseyId,
    setterMemberId: samId,
    ...overrides,
  });

  const one = async (table: string, row: Record<string, unknown>) => {
    const { data, error } = await admin.from(table).insert({ org_id: ws.orgId, ...row }).select("id").single();
    if (error || !data) throw new Error(`${table}: ${error?.message}`);
    return (data as { id: string }).id;
  };

  const ledger = async () => {
    const { data } = await admin.from("payments").select("*").eq("org_id", ws.orgId).order("created_at");
    return (data ?? []) as Array<Record<string, unknown>>;
  };

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    rc = await import("../rep-cash.server");
    ({ logManualPayment } = await import("../manual-payments.server"));

    ws = await createTestWorkspace(admin, "hand-logged");
    outsider = await createTestWorkspace(admin, "hand-logged-outsider");
    // Approving and logging payments is an owner's job (admins only view
    // Payments by default — permissions.ts), so the reviewer here is the owner.
    await admin.from("memberships").update({ role: "owner" }).eq("org_id", ws.orgId).eq("user_id", ws.userId);

    // A closer with a login: can see Payments and submit, can't edit Payments.
    const email = `closer-${Date.now()}@example.test`;
    const password = `Test-${Math.random().toString(36).slice(2, 12)}!`;
    const { data: u, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !u.user) throw new Error(`closer user: ${error?.message}`);
    closerUserId = u.user.id;
    const { error: mErr } = await admin
      .from("memberships")
      .insert({ org_id: ws.orgId, user_id: closerUserId, role: "closer" });
    if (mErr) throw new Error(mErr.message);
    const signIn = createClient(testUrl, anonKey, { auth: { persistSession: false } });
    const { data: s } = await signIn.auth.signInWithPassword({ email, password });
    closerClient = createClient(testUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${s.session!.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    caseyId = await one("team_members", { name: "Casey Closer", role: "closer", active: true, user_id: closerUserId });
    samId = await one("team_members", { name: "Sam Setter", role: "dm_setter", active: true });
    const leadId = await one("leads", { full_name: "Riley Buyer", email: "riley@example.test" });
    clientId = await one("clients", { full_name: "Riley Buyer", email: "Riley@Example.test", lead_id: leadId });
  });

  afterAll(async () => {
    if (closerUserId) await admin.auth.admin.deleteUser(closerUserId);
    if (ws) await teardownTestWorkspace(admin, ws);
    if (outsider) await teardownTestWorkspace(admin, outsider);
  });

  let submissionId: string;

  it("takes a closer's submission without counting it as cash yet", async () => {
    ({ id: submissionId } = await rc.submitPayment(submission(), closerUserId));
    const { data: sub } = await admin.from("payment_submissions").select("status, submitted_by").eq("id", submissionId).single();
    expect(sub).toEqual({ status: "pending", submitted_by: closerUserId });
    expect(await ledger()).toEqual([]);
    const report = await rc.repCashReport(ws.orgId, ws.userId, today(), today());
    expect(report.verifiedCents).toBe(0);
  });

  it("refuses the same reference twice while the first is waiting", async () => {
    await expect(rc.submitPayment(submission(), closerUserId)).rejects.toThrow(/already in/);
  });

  it("refuses a future date, a client from another workspace, and a non-member", async () => {
    const future = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
    await expect(rc.submitPayment(submission({ reference: "F1", collectedOn: future }), closerUserId)).rejects.toThrow(
      /future/,
    );
    const otherClient = (
      await admin.from("clients").insert({ org_id: outsider.orgId, full_name: "Not Ours" }).select("id").single()
    ).data!.id as string;
    await expect(rc.submitPayment(submission({ reference: "F2", clientId: otherClient }), closerUserId)).rejects.toThrow(
      /isn't in this workspace/,
    );
    await expect(rc.submitPayment(submission({ reference: "F3" }), outsider.userId)).rejects.toThrow(/not a member/);
  });

  it("refuses a setter who isn't on the roster as a setter", async () => {
    await expect(rc.submitPayment(submission({ reference: "F4", setterMemberId: caseyId }), closerUserId)).rejects.toThrow(
      /setter isn't on this workspace's roster/,
    );
  });

  it("doesn't let the closer approve their own submission", async () => {
    await expect(
      rc.reviewSubmission({ orgId: ws.orgId, submissionId, decision: "approve" }, closerUserId),
    ).rejects.toThrow(/edit access/);
    expect(await ledger()).toEqual([]);
  });

  it("lets members of the workspace see submissions, and nobody else; nobody writes them directly", async () => {
    const { data: mine } = await closerClient.from("payment_submissions").select("id");
    expect(mine?.map((r) => r.id)).toEqual([submissionId]);
    const { data: theirs } = await outsider.userClient.from("payment_submissions").select("id");
    expect(theirs ?? []).toEqual([]);
    // No write policy: RLS matches no rows, so it's still pending.
    await closerClient.from("payment_submissions").update({ status: "approved" }).eq("id", submissionId);
    const { error: insErr } = await closerClient
      .from("payment_submissions")
      .insert({ org_id: ws.orgId, submitted_by: closerUserId, client_id: clientId, amount_cents: 1, currency: "USD", collected_on: today(), processor: "zelle" });
    expect(insErr).not.toBeNull();
    const { data: after } = await admin.from("payment_submissions").select("status").eq("id", submissionId).single();
    expect(after?.status).toBe("pending");
  });

  it("approves into the ledger, credited to the reps on it, and announces it", async () => {
    const r = await rc.reviewSubmission({ orgId: ws.orgId, submissionId, decision: "approve" }, ws.userId);
    expect(r.status).toBe("approved");

    const [p] = await ledger();
    expect(p).toMatchObject({
      id: r.paymentId,
      client_id: clientId,
      status: "paid",
      amount_cents: 250000,
      currency: "USD",
      processor: "zelle",
      source_connector: "manual",
      payment_type: "pif",
      external_id: "ZELLE-123",
      closer_member_id: caseyId,
      setter_member_id: samId,
    });
    expect(p.raw).toMatchObject({
      via: "manual",
      email: "riley@example.test",
      submitted_by: closerUserId,
      submission_id: submissionId,
    });
    const { data: sub } = await admin
      .from("payment_submissions")
      .select("status, payment_id, reviewed_by")
      .eq("id", submissionId)
      .single();
    expect(sub).toEqual({ status: "approved", payment_id: r.paymentId, reviewed_by: ws.userId });

    const report = await rc.repCashReport(ws.orgId, ws.userId, today(), today());
    expect(report.verifiedCents).toBe(250000);
    const byId = Object.fromEntries(report.reps.map((x) => [x.memberId, x]));
    expect(byId[caseyId]).toMatchObject({ closerCents: 250000 });
    expect(byId[samId]).toMatchObject({ setterCents: 250000 });
    expect(report.via.closer.payment).toBe(1);

    const { data: events } = await admin
      .from("events")
      .select("payload")
      .eq("org_id", ws.orgId)
      .eq("event_type", "payment.collected");
    expect(events).toHaveLength(1);
    expect(events![0].payload).toMatchObject({
      processor: "zelle",
      amount_cents: 250000,
      closer_name: "Casey Closer",
      setter_name: "Sam Setter",
      payment_type: "pif",
    });
  });

  it("won't approve it a second time", async () => {
    await expect(
      rc.reviewSubmission({ orgId: ws.orgId, submissionId, decision: "approve" }, ws.userId),
    ).rejects.toThrow(/already approved/);
    expect(await ledger()).toHaveLength(1);
  });

  it("refuses a submission whose reference is already in the ledger", async () => {
    await expect(rc.submitPayment(submission(), closerUserId)).rejects.toThrow(/already in/);
  });

  it("rejects only with a reason, and the rep can then resubmit with that reference", async () => {
    const { id } = await rc.submitPayment(submission({ reference: "WIRE-9", processor: "wire" }), closerUserId);
    await expect(
      rc.reviewSubmission({ orgId: ws.orgId, submissionId: id, decision: "reject" }, ws.userId),
    ).rejects.toThrow(/Say why/);
    const r = await rc.reviewSubmission(
      { orgId: ws.orgId, submissionId: id, decision: "reject", reason: "Wrong amount, it was $2,000" },
      ws.userId,
    );
    expect(r.status).toBe("rejected");
    const { data: sub } = await admin.from("payment_submissions").select("status, reject_reason").eq("id", id).single();
    expect(sub).toEqual({ status: "rejected", reject_reason: "Wrong amount, it was $2,000" });
    expect(await ledger()).toHaveLength(1);
    // Fixed and sent again under the same wire reference.
    await expect(
      rc.submitPayment(submission({ reference: "WIRE-9", processor: "wire", amountCents: 200000 }), closerUserId),
    ).resolves.toHaveProperty("id");
  });

  it("lets an admin log a payment by hand, and a failed one with its reason", async () => {
    const paid = await logManualPayment(
      {
        orgId: ws.orgId,
        clientId,
        amountCents: 50000,
        currency: "USD",
        collectedOn: today(),
        processor: "etransfer",
        paymentType: "installment",
        status: "paid",
        closerMemberId: caseyId,
        setterMemberId: null,
      },
      ws.userId,
    );
    const failed = await logManualPayment(
      {
        orgId: ws.orgId,
        clientId,
        amountCents: 50000,
        currency: "USD",
        collectedOn: today(),
        processor: "etransfer",
        paymentType: "installment",
        status: "failed",
        failureReason: "Bounced",
      },
      ws.userId,
    );
    const rows = await ledger();
    expect(rows.find((r) => r.id === paid.id)).toMatchObject({ status: "paid", closer_member_id: caseyId, setter_member_id: null });
    expect(rows.find((r) => r.id === failed.id)).toMatchObject({ status: "failed", failure_reason: "Bounced" });

    // Paid counts; failed doesn't. With no setter named on the e-Transfer,
    // the setter is found the usual way (here: nobody).
    const report = await rc.repCashReport(ws.orgId, ws.userId, today(), today());
    expect(report.verifiedCents).toBe(300000);
    const casey = report.reps.find((x) => x.memberId === caseyId)!;
    expect(casey.closerCents).toBe(300000);
  });

  it("doesn't let a closer log a payment straight into the ledger", async () => {
    await expect(
      logManualPayment(
        {
          orgId: ws.orgId,
          clientId,
          amountCents: 100,
          currency: "USD",
          collectedOn: today(),
          processor: "venmo",
          paymentType: null,
          status: "paid",
        },
        closerUserId,
      ),
    ).rejects.toThrow(/permission to log payments/);
  });
});
