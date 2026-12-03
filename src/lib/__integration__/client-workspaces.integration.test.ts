import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";
import {
  cancelWorkspaceInvite,
  claimWorkspaceInvite,
  createClientWorkspace,
  isOperator,
  listClientWorkspaces,
} from "../client-workspaces.server";

/**
 * New client workspaces against a real database: only an operator can create
 * one, the named email claims it once (verified emails only), and nobody else
 * can.
 */

const admin = adminClient();
let operator: TestWorkspace;
let outsider: TestWorkspace;
const extraOrgs: string[] = [];
const extraUsers: string[] = [];

async function newUser(email: string, confirmed: boolean) {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: `Test-${Math.random().toString(36).slice(2, 12)}!`,
    email_confirm: confirmed,
  });
  if (error || !data.user) throw new Error(`seed user failed: ${error?.message}`);
  extraUsers.push(data.user.id);
  return data.user.id;
}

beforeAll(async () => {
  operator = await createTestWorkspace(admin, "cw-operator");
  outsider = await createTestWorkspace(admin, "cw-outsider");
  const { error } = await admin.from("operator_orgs").insert({ org_id: operator.orgId });
  if (error) throw new Error(error.message);
});

afterAll(async () => {
  for (const id of extraOrgs) await admin.from("organizations").delete().eq("id", id);
  for (const id of extraUsers) await admin.auth.admin.deleteUser(id);
  await teardownTestWorkspace(admin, operator);
  await teardownTestWorkspace(admin, outsider);
});

describe("client workspaces", () => {
  const stamp = Date.now();
  const clientEmail = `cw-admin-${stamp}@example.test`;

  it("only operators may create one", async () => {
    expect(await isOperator(operator.userId, admin)).toBe(true);
    expect(await isOperator(outsider.userId, admin)).toBe(false);
    await expect(
      createClientWorkspace({ name: "Nope", adminEmail: "x@example.test" }, outsider.userId, admin),
    ).rejects.toThrow(/Only Ascend/);
  });

  it("creates the workspace and an invite; the named, verified email claims it once", async () => {
    const r = await createClientWorkspace(
      { name: "Integration Client", adminEmail: ` ${clientEmail.toUpperCase()} ` },
      operator.userId,
      admin,
    );
    extraOrgs.push(r.orgId);

    // A second open invite for the same email is refused.
    await expect(
      createClientWorkspace({ name: "Dup", adminEmail: clientEmail }, operator.userId, admin),
    ).rejects.toThrow(/open invite/);

    const userId = await newUser(clientEmail, true);
    expect(await claimWorkspaceInvite(userId, admin)).toBe(true);
    const { data: m } = await admin
      .from("memberships")
      .select("org_id, role")
      .eq("user_id", userId)
      .single();
    expect(m).toEqual({ org_id: r.orgId, role: "owner" });

    // Used up: no second claim, and the list shows it joined.
    expect(await claimWorkspaceInvite(userId, admin)).toBe(false);
    const list = await listClientWorkspaces(operator.userId, admin);
    const row = list.rows.find((x) => x.orgId === r.orgId);
    // The client's owner and the operator who set it up.
    expect(row).toMatchObject({ state: "joined", members: 2, email: clientEmail });

    // Someone already in a workspace can't be invited into another.
    await expect(
      createClientWorkspace({ name: "Again", adminEmail: clientEmail }, operator.userId, admin),
    ).rejects.toThrow(/already belongs/);
  });

  it("an unverified email claims nothing; a cancelled invite claims nothing", async () => {
    const unverified = `cw-unverified-${stamp}@example.test`;
    const a = await createClientWorkspace(
      { name: "Unverified Client", adminEmail: unverified },
      operator.userId,
      admin,
    );
    extraOrgs.push(a.orgId);
    const u1 = await newUser(unverified, false);
    expect(await claimWorkspaceInvite(u1, admin)).toBe(false);

    const cancelled = `cw-cancelled-${stamp}@example.test`;
    const b = await createClientWorkspace(
      { name: "Cancelled Client", adminEmail: cancelled },
      operator.userId,
      admin,
    );
    extraOrgs.push(b.orgId);
    await cancelWorkspaceInvite(b.inviteId, operator.userId, admin);
    const u2 = await newUser(cancelled, true);
    expect(await claimWorkspaceInvite(u2, admin)).toBe(false);

    // Re-inviting that workspace with a new email works.
    const replacement = `cw-replacement-${stamp}@example.test`;
    await createClientWorkspace(
      { orgId: b.orgId, adminEmail: replacement },
      operator.userId,
      admin,
    );
    const u3 = await newUser(replacement, true);
    expect(await claimWorkspaceInvite(u3, admin)).toBe(true);
  });

  it("clients can't read invites or operator status directly", async () => {
    const { data: invites } = await outsider.userClient.from("workspace_invites").select("id");
    expect(invites ?? []).toEqual([]);
    const { error } = await outsider.userClient
      .from("operator_orgs")
      .insert({ org_id: outsider.orgId });
    expect(error).not.toBeNull();
  });
});
