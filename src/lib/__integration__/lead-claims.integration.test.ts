/**
 * Claiming new leads, against a real migrated database: two dialers race for
 * one lead and only one gets it; the winner has five minutes to reach out or
 * the other can take it; a rep holds one unworked lead at a time; DM leads
 * can't be claimed; and nobody can give themselves a lead from the browser.
 *
 * Only runs when the throwaway test database is on this machine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";
import {
  claimLead,
  markLeadWorked,
  prepareContact,
  reassignLead,
  releaseClaim,
} from "../lead-claims.server";
import { CLAIM_WINDOW_MS } from "../lead-claims";
import { inboxList, loadConversation } from "../conversation.server";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const anonKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

describe.skipIf(!isLocal)("lead claims", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  const reps: Record<string, { id: string; client: SupabaseClient }> = {};

  async function addMember(name: string, role: string) {
    const email = `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.test`;
    const password = `Test-${Math.random().toString(36).slice(2, 12)}!`;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(error?.message);
    await admin.from("memberships").insert({ org_id: ws.orgId, user_id: data.user.id, role });
    await admin.from("profiles").upsert({ id: data.user.id, display_name: name });
    const c = createClient(testUrl, anonKey, { auth: { persistSession: false } });
    const { data: s } = await c.auth.signInWithPassword({ email, password });
    reps[name] = {
      id: data.user.id,
      client: createClient(testUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${s.session!.access_token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      }),
    };
  }

  async function newLead(extra: Record<string, unknown> = {}) {
    const { data, error } = await admin
      .from("leads")
      .insert({ org_id: ws.orgId, full_name: "Dana Reed", phone: "+14045550182", ...extra })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }

  beforeAll(async () => {
    ws = await createTestWorkspace(admin, "lead-claims");
    await addMember("Maya", "inbound_dialer");
    await addMember("Sam", "inbound_dialer");
    await addMember("Jordan", "setter");
    await addMember("Cleo", "closer");
  });
  afterAll(async () => {
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("two dialers race for one lead and only one gets it", async () => {
    const leadId = await newLead();
    const results = await Promise.allSettled([
      claimLead(admin, { orgId: ws.orgId, leadId, userId: reps.Maya.id }),
      claimLead(admin, { orgId: ws.orgId, leadId, userId: reps.Sam.id }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const { data } = await admin.from("leads").select("claimed_by").eq("id", leadId).single();
    expect([reps.Maya.id, reps.Sam.id]).toContain(data!.claimed_by);
    const winner = data!.claimed_by === reps.Maya.id ? reps.Maya.id : reps.Sam.id;
    await releaseClaim(admin, { orgId: ws.orgId, leadId, userId: winner });
  });

  it("the claim runs out after five minutes if they don't reach out", async () => {
    const leadId = await newLead();
    const t0 = new Date();
    await claimLead(admin, { orgId: ws.orgId, leadId, userId: reps.Maya.id }, t0);
    await expect(
      claimLead(admin, { orgId: ws.orgId, leadId, userId: reps.Sam.id }, t0),
    ).rejects.toThrow(/already has this lead/);

    const later = new Date(t0.getTime() + CLAIM_WINDOW_MS + 1000);
    await claimLead(admin, { orgId: ws.orgId, leadId, userId: reps.Sam.id }, later);
    const { data: claims } = await admin
      .from("lead_claims")
      .select("user_id, outcome")
      .eq("lead_id", leadId)
      .order("claimed_at");
    expect(claims).toEqual([
      { user_id: reps.Maya.id, outcome: "expired" },
      { user_id: reps.Sam.id, outcome: null },
    ]);

    // Sam reaches out: the lead is Sam's for good.
    expect(
      await markLeadWorked(admin, { orgId: ws.orgId, leadId, userId: reps.Sam.id, via: "call" }),
    ).toBe(true);
    const muchLater = new Date(later.getTime() + 10 * CLAIM_WINDOW_MS);
    await expect(
      claimLead(admin, { orgId: ws.orgId, leadId, userId: reps.Maya.id }, muchLater),
    ).rejects.toThrow(/already has this lead/);
  });

  it("a rep holds one lead they haven't contacted at a time", async () => {
    const a = await newLead();
    const b = await newLead();
    await claimLead(admin, { orgId: ws.orgId, leadId: a, userId: reps.Jordan.id });
    await expect(
      claimLead(admin, { orgId: ws.orgId, leadId: b, userId: reps.Jordan.id }),
    ).rejects.toThrow(/one new lead at a time/);
    await markLeadWorked(admin, {
      orgId: ws.orgId,
      leadId: a,
      userId: reps.Jordan.id,
      via: "text",
    });
    await claimLead(admin, { orgId: ws.orgId, leadId: b, userId: reps.Jordan.id });
    await releaseClaim(admin, { orgId: ws.orgId, leadId: b, userId: reps.Jordan.id });
  });

  it("DM leads can't be claimed, and dialers can't contact them", async () => {
    const leadId = await newLead({
      dm_owned_via: "link",
      dm_setter_name: "Jordan",
      assigned_setter_id: reps.Jordan.id,
    });
    await expect(
      claimLead(admin, { orgId: ws.orgId, leadId, userId: reps.Maya.id }),
    ).rejects.toThrow(/DM leads/);
    await expect(
      prepareContact(admin, { orgId: ws.orgId, leadId, userId: reps.Maya.id }),
    ).rejects.toThrow(/DM lead, Jordan's/);
    const r = await prepareContact(admin, { orgId: ws.orgId, leadId, userId: reps.Jordan.id });
    expect(r.access.canMessage).toBe(true);
  });

  it("closers don't claim new leads, but managers can hand one over", async () => {
    const leadId = await newLead();
    await expect(
      claimLead(admin, { orgId: ws.orgId, leadId, userId: reps.Cleo.id }),
    ).rejects.toThrow(/setters and dialers/);
    await reassignLead(admin, {
      orgId: ws.orgId,
      leadId,
      toUserId: reps.Cleo.id,
      byUserId: ws.userId,
    });
    const r = await prepareContact(admin, { orgId: ws.orgId, leadId, userId: reps.Cleo.id });
    expect(r.access.canMessage).toBe(true);
    await expect(
      reassignLead(admin, {
        orgId: ws.orgId,
        leadId,
        toUserId: reps.Sam.id,
        byUserId: reps.Maya.id,
      }),
    ).rejects.toThrow(/Only managers/);
  });

  it("nobody can give themselves a lead from the browser", async () => {
    const leadId = await newLead();
    const { error } = await reps.Maya.client
      .from("leads")
      .update({ claimed_by: reps.Maya.id, claimed_at: new Date().toISOString() })
      .eq("id", leadId);
    // Either RLS hides the row from the rep, or the guard refuses the change.
    const { data } = await admin.from("leads").select("claimed_by").eq("id", leadId).single();
    expect(data!.claimed_by).toBeNull();
    if (error) expect(error.message).toMatch(/claims|permission|denied/i);
  });

  it("the Inbox shows new leads to dialers and hides other reps' threads", async () => {
    const leadId = await newLead({ full_name: "Pool Lead" });
    const pool = await inboxList(admin, { orgId: ws.orgId, userId: reps.Sam.id, view: "new" });
    expect(pool.rows.some((r) => r.leadId === leadId && r.claim.state === "open")).toBe(true);

    await claimLead(admin, { orgId: ws.orgId, leadId, userId: reps.Maya.id });
    const forSam = await loadConversation(admin, { orgId: ws.orgId, leadId, userId: reps.Sam.id });
    expect(forSam.thread).toBeNull();
    expect(forSam.access.reason).toMatch(/Maya claimed this lead/);
    const forMaya = await loadConversation(admin, {
      orgId: ws.orgId,
      leadId,
      userId: reps.Maya.id,
    });
    expect(forMaya.thread).not.toBeNull();
    const mine = await inboxList(admin, { orgId: ws.orgId, userId: reps.Maya.id, view: "mine" });
    expect(mine.rows.some((r) => r.leadId === leadId)).toBe(true);
  });
});
