/**
 * Several roles per member, end to end against a real migrated database:
 * apply as DM setter + closer, get approved with those roles, then have an
 * admin add the dialer role and take the setter role away.
 *
 * Every call under test goes through a real signed-in client, so the
 * SECURITY DEFINER functions' own admin checks are what is being exercised.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { adminClient, createTestWorkspace, teardownTestWorkspace, type TestWorkspace } from "./helpers";
import { resolveEodAuthorization } from "../eod-rbac";

const url = process.env.TEST_SUPABASE_URL!;
const anonKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY!;

async function signedIn(email: string, password: string): Promise<SupabaseClient> {
  const c = createClient(url, anonKey, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed: ${error?.message}`);
  return createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

describe("multi-role membership", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let applicantId: string;
  let applicantEmail: string;
  let applicant: SupabaseClient;
  let requestId: string;

  beforeAll(async () => {
    ws = await createTestWorkspace(admin, "multi-role");
    // The workspace's admin must be the one the request is addressed to;
    // submit_membership_request finds the workspace through an owner/admin.
    applicantEmail = `applicant-${Date.now()}@example.test`;
    const password = `Test-${Math.random().toString(36).slice(2, 12)}!`;
    const { data, error } = await admin.auth.admin.createUser({
      email: applicantEmail,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(`applicant user: ${error?.message}`);
    applicantId = data.user.id;
    applicant = await signedIn(applicantEmail, password);
  });

  afterAll(async () => {
    if (applicantId) await admin.auth.admin.deleteUser(applicantId);
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("takes an application for DM setter + closer", async () => {
    const anon = createClient(url, anonKey, { auth: { persistSession: false } });
    const { data, error } = await anon.rpc("submit_membership_request", {
      _admin_email: ws.email,
      _email: applicantEmail,
      _full_name: "Multi Role Tester",
      _requested_role: "closer",
      _requested_roles: ["closer", "setter"],
    });
    expect(error).toBeNull();
    requestId = data as string;

    const { data: req } = await ws.userClient
      .from("membership_requests")
      .select("requested_role, requested_roles, status")
      .eq("id", requestId)
      .single();
    expect(req?.requested_role).toBe("closer");
    expect([...(req?.requested_roles ?? [])].sort()).toEqual(["closer", "setter"]);
    expect(req?.status).toBe("pending");
  });

  it("refuses an application that asks for admin", async () => {
    const anon = createClient(url, anonKey, { auth: { persistSession: false } });
    const { error } = await anon.rpc("submit_membership_request", {
      _admin_email: ws.email,
      _email: `sneaky-${Date.now()}@example.test`,
      _full_name: "Sneaky",
      _requested_role: "setter",
      _requested_roles: ["setter", "admin"],
    });
    expect(error?.message).toMatch(/cannot be requested/);
  });

  it("approves with a primary role and an extra one, and seats them on both rosters", async () => {
    const { error } = await ws.userClient.rpc("approve_membership_request", {
      _request_id: requestId,
      _role: "closer",
      _additional_roles: ["setter"],
    });
    expect(error).toBeNull();

    const { data: m } = await admin
      .from("memberships")
      .select("role, additional_roles")
      .eq("org_id", ws.orgId)
      .eq("user_id", applicantId)
      .single();
    expect(m).toEqual({ role: "closer", additional_roles: ["setter"] });

    const { data: seats } = await admin
      .from("team_members")
      .select("role, active")
      .eq("org_id", ws.orgId)
      .eq("user_id", applicantId)
      .order("role");
    expect(seats).toEqual([
      { role: "closer", active: true },
      { role: "dm_setter", active: true },
    ]);
  });

  it("lets them into the EOD for each role they hold, and only those", async () => {
    const check = (eodRole: "dm_setter" | "inbound_dialer" | "closer") =>
      resolveEodAuthorization(applicant as never, ws.orgId, applicantId, eodRole);
    expect((await check("closer")).allowed).toBe(true);
    expect((await check("dm_setter")).allowed).toBe(true);
    expect((await check("inbound_dialer")).allowed).toBe(false);
  });

  it("counts an extra role in has_org_role", async () => {
    const { data } = await applicant.rpc("has_org_role", {
      _user_id: applicantId,
      _org_id: ws.orgId,
      _roles: ["setter"],
    });
    expect(data).toBe(true);
  });

  it("lets an admin add dialer and take setter away, retiring the old seat", async () => {
    const { error } = await ws.userClient.rpc("set_member_roles", {
      _org_id: ws.orgId,
      _user_id: applicantId,
      _role: "closer",
      _additional_roles: ["inbound_dialer"],
    });
    expect(error).toBeNull();

    const { data: seats } = await admin
      .from("team_members")
      .select("role, active")
      .eq("org_id", ws.orgId)
      .eq("user_id", applicantId)
      .order("role");
    expect(seats).toEqual([
      { role: "closer", active: true },
      { role: "dm_setter", active: false },
      { role: "inbound_dialer", active: true },
    ]);

    const { data: log } = await admin
      .from("access_audit_log")
      .select("action")
      .eq("org_id", ws.orgId)
      .eq("target_user_id", applicantId);
    expect(log?.map((r) => r.action)).toEqual(
      expect.arrayContaining(["membership_approved", "roles_changed"]),
    );
  });

  it("does not let a non-admin change roles, even their own", async () => {
    const { error } = await applicant.rpc("set_member_roles", {
      _org_id: ws.orgId,
      _user_id: applicantId,
      _role: "closer",
      _additional_roles: ["setter", "inbound_dialer"],
    });
    expect(error?.message).toMatch(/not authorized/);
  });

  it("only accepts sales roles as extras", async () => {
    const { error } = await ws.userClient.rpc("set_member_roles", {
      _org_id: ws.orgId,
      _user_id: applicantId,
      _role: "closer",
      _additional_roles: ["admin"],
    });
    expect(error?.message).toMatch(/only DM setter, inbound dialer and closer/);
  });

  it("does not let an admin change their own main role", async () => {
    const { error } = await ws.userClient.rpc("set_member_roles", {
      _org_id: ws.orgId,
      _user_id: ws.userId,
      _role: "viewer",
      _additional_roles: [],
    });
    expect(error?.message).toMatch(/your own main role/);
  });
});
