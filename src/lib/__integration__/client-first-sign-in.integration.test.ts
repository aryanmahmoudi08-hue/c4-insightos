/**
 * A new client's first sign-in, through the path the app actually takes:
 * Ascend sets up their workspace, their admin signs up with that email,
 * and on first load ensureWorkspaceForUser (what _authenticated.tsx calls)
 * puts them in it — and nowhere else. Someone without an invite still gets
 * "Access Required".
 *
 * Points the server code's SUPABASE_URL at the throwaway test database;
 * only runs when that database is on this machine.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, createTestWorkspace, teardownTestWorkspace, type TestWorkspace } from "./helpers";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const anonKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

describe.skipIf(!isLocal)("a new client's first sign-in", () => {
  const admin = adminClient();
  let ascend: TestWorkspace;
  let clientOrgId: string;
  const users: string[] = [];
  let ensureWorkspaceForUser: typeof import("../workspace.server").ensureWorkspaceForUser;
  let createClientWorkspace: typeof import("../client-workspaces.server").createClientWorkspace;

  const stamp = Date.now();
  const clientEmail = `founder-${stamp}@client.example.test`;

  /** Sign up the way the app's form does, then sign in. */
  async function signUp(email: string): Promise<{ id: string; client: SupabaseClient }> {
    const password = `Test-${Math.random().toString(36).slice(2, 12)}!`;
    const anon = createClient(testUrl, anonKey, { auth: { persistSession: false } });
    const { data, error } = await anon.auth.signUp({ email, password });
    if (error || !data.user) throw new Error(`sign-up: ${error?.message}`);
    users.push(data.user.id);
    const { data: s, error: sErr } = await anon.auth.signInWithPassword({ email, password });
    if (sErr || !s.session) throw new Error(`sign-in: ${sErr?.message}`);
    const client = createClient(testUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${s.session.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return { id: data.user.id, client };
  }

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    ({ ensureWorkspaceForUser } = await import("../workspace.server"));
    ({ createClientWorkspace } = await import("../client-workspaces.server"));

    // Ascend's own workspace, with a payment in it the client must never see.
    ascend = await createTestWorkspace(admin, "ascend-operator");
    await admin.from("operator_orgs").insert({ org_id: ascend.orgId });
    await admin.from("payments").insert({
      org_id: ascend.orgId,
      amount_cents: 999900,
      currency: "USD",
      status: "paid",
      collected_at: new Date().toISOString(),
      processor: "whop",
    } as never);

    ({ orgId: clientOrgId } = await createClientWorkspace(
      { name: "Northside Coaching", adminEmail: clientEmail },
      ascend.userId,
      admin,
    ));
  });

  afterAll(async () => {
    for (const id of users) await admin.auth.admin.deleteUser(id);
    if (clientOrgId) await admin.from("organizations").delete().eq("id", clientOrgId);
    if (ascend) await teardownTestWorkspace(admin, ascend);
  });

  it("gives someone with no invite nothing: Access Required", async () => {
    const stranger = await signUp(`stranger-${stamp}@example.test`);
    expect(await ensureWorkspaceForUser(stranger.id)).toBeNull();
    // Signing up alone never makes a workspace or a membership.
    const { data } = await admin.from("memberships").select("id").eq("user_id", stranger.id);
    expect(data).toEqual([]);
  });

  let founder: { id: string; client: SupabaseClient };

  it("puts the invited admin in their new workspace on first load", async () => {
    founder = await signUp(clientEmail);
    const ws = await ensureWorkspaceForUser(founder.id);
    expect(ws).toMatchObject({
      org_id: clientOrgId,
      role: "admin",
      organizations: { name: "Northside Coaching" },
    });
    // Second load: same workspace, no second membership.
    expect((await ensureWorkspaceForUser(founder.id))?.org_id).toBe(clientOrgId);
    const { data } = await admin.from("memberships").select("org_id").eq("user_id", founder.id);
    expect(data).toEqual([{ org_id: clientOrgId }]);
  });

  it("shows them their workspace and none of Ascend's", async () => {
    const { data: orgs } = await founder.client.from("organizations").select("id");
    expect(orgs?.map((o) => o.id)).toEqual([clientOrgId]);
    const { data: pays } = await founder.client.from("payments").select("id");
    expect(pays ?? []).toEqual([]);
    const { data: invites } = await founder.client.from("workspace_invites").select("id");
    expect(invites ?? []).toEqual([]);
  });

  it("lets them approve their own team into their workspace", async () => {
    const anon = createClient(testUrl, anonKey, { auth: { persistSession: false } });
    const applicantEmail = `rep-${stamp}@client.example.test`;
    const { data: requestId, error } = await anon.rpc("submit_membership_request", {
      _admin_email: clientEmail,
      _email: applicantEmail,
      _full_name: "New Rep",
      _requested_role: "closer",
      _requested_roles: ["closer"],
    });
    expect(error).toBeNull();
    const rep = await signUp(applicantEmail);
    expect(await ensureWorkspaceForUser(rep.id)).toBeNull(); // not until approved
    const { error: aErr } = await founder.client.rpc("approve_membership_request", {
      _request_id: requestId,
      _role: "closer",
      _additional_roles: [],
    });
    expect(aErr).toBeNull();
    expect(await ensureWorkspaceForUser(rep.id)).toMatchObject({ org_id: clientOrgId, role: "closer" });
  });

  it("doesn't let the client's admin set up workspaces of their own", async () => {
    await expect(
      createClientWorkspace({ name: "Sneaky", adminEmail: `x-${stamp}@example.test` }, founder.id, admin),
    ).rejects.toThrow(/Only Ascend/);
  });
});
