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
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";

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
  let listMyWorkspaces: typeof import("../workspace.server").listMyWorkspaces;
  let activeMembership: typeof import("../active-workspace.server").activeMembership;

  const stamp = Date.now();
  const clientEmail = `founder-${stamp}@client.example.test`;

  async function seedPayment(orgId: string, cents: number) {
    const { error } = await admin.from("payments").insert({
      org_id: orgId,
      amount_cents: cents,
      currency: "USD",
      original_amount_cents: cents,
      original_currency: "USD",
      fx_rate: 1,
      fx_source: "identity",
      status: "paid",
      collected_at: new Date().toISOString(),
      processor: "zelle",
    } as never);
    if (error) throw new Error(`seed payment: ${error.message}`);
  }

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
    ({ ensureWorkspaceForUser, listMyWorkspaces } = await import("../workspace.server"));
    ({ activeMembership } = await import("../active-workspace.server"));
    ({ createClientWorkspace } = await import("../client-workspaces.server"));

    // Ascend's own workspace, with a payment in it the client must never see.
    ascend = await createTestWorkspace(admin, "ascend-operator");
    await admin.from("operator_orgs").insert({ org_id: ascend.orgId });
    await seedPayment(ascend.orgId, 999900);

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

  it("puts the invited owner in their new workspace on first load", async () => {
    founder = await signUp(clientEmail);
    const ws = await ensureWorkspaceForUser(founder.id);
    expect(ws).toMatchObject({
      org_id: clientOrgId,
      role: "owner",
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
    const { count } = await admin
      .from("payments")
      .select("id", { count: "exact", head: true })
      .eq("org_id", ascend.orgId);
    expect(count).toBe(1); // there is something of Ascend's to see...
    const { data: pays } = await founder.client.from("payments").select("id");
    expect(pays ?? []).toEqual([]); // ...and they see none of it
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
    expect(await ensureWorkspaceForUser(rep.id)).toMatchObject({
      org_id: clientOrgId,
      role: "closer",
    });
  });

  it("doesn't let the client's admin set up workspaces of their own", async () => {
    await expect(
      createClientWorkspace(
        { name: "Sneaky", adminEmail: `x-${stamp}@example.test` },
        founder.id,
        admin,
      ),
    ).rejects.toThrow(/Only Ascend/);
  });
  describe("the operator, who is an owner of both", () => {
    it("is made an owner of the client's workspace when they set it up", async () => {
      const list = await listMyWorkspaces(ascend.userId);
      expect(list.map((w) => [w.orgId, w.role])).toEqual([
        [ascend.orgId, "admin"],
        [clientOrgId, "owner"],
      ]);
    });

    it("lands in Ascend's workspace by default, and in the client's when they switch", async () => {
      expect((await ensureWorkspaceForUser(ascend.userId, null))?.org_id).toBe(ascend.orgId);
      expect((await ensureWorkspaceForUser(ascend.userId, clientOrgId))?.org_id).toBe(clientOrgId);
      // Through the request's own (RLS-scoped) client too, as server functions do.
      expect((await activeMembership(ascend.userClient, ascend.userId, clientOrgId))?.org_id).toBe(
        clientOrgId,
      );
    });

    it("can't switch into a workspace they don't belong to", async () => {
      const elsewhere = await createTestWorkspace(admin, "not-theirs");
      try {
        expect((await ensureWorkspaceForUser(ascend.userId, elsewhere.orgId))?.org_id).toBe(
          ascend.orgId,
        );
        expect(
          (await activeMembership(ascend.userClient, ascend.userId, elsewhere.orgId))?.org_id,
        ).toBe(ascend.orgId);
        // And the client can't switch into Ascend's.
        expect((await ensureWorkspaceForUser(founder.id, ascend.orgId))?.org_id).toBe(clientOrgId);
      } finally {
        await teardownTestWorkspace(admin, elsewhere);
      }
    });

    it("sees the client's data from inside it, and the client still sees none of Ascend's", async () => {
      await seedPayment(clientOrgId, 120000);
      const { data: fromInside } = await ascend.userClient
        .from("payments")
        .select("amount_cents")
        .eq("org_id", clientOrgId);
      expect(fromInside).toEqual([{ amount_cents: 120000 }]);
      const { data: clientView } = await founder.client.from("payments").select("org_id");
      expect(new Set((clientView ?? []).map((p) => p.org_id))).toEqual(new Set([clientOrgId]));
    });
  });
});
