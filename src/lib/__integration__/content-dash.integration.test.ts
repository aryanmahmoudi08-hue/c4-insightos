/**
 * Content Command Center, against a real migrated database with Windsor.ai faked:
 *  - connecting checks the key with Windsor first and keeps it where members
 *    can't read it; a bad key connects nothing;
 *  - channel reports use the stored key; without one they say "not connected";
 *  - the workspace's channel pick is stored on its settings and only managers
 *    can change it;
 *  - leads, calls and cash per channel come from this workspace only.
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

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

describe.skipIf(!isLocal)("Content Command Center data", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let other: TestWorkspace;
  let cd: typeof import("../content-dash.server");
  const envBefore = { ...process.env };
  const GOOD = "windsor_good_key_01";
  const keysSeen: string[] = [];

  const fakeWindsor: typeof fetch = async (input) => {
    const url = new URL(String(input));
    const key = url.searchParams.get("api_key") ?? "";
    keysSeen.push(key);
    if (key !== GOOD)
      return new Response(JSON.stringify({ error: `Please check the API key used: ${key}` }), {
        status: 400,
      });
    if (url.pathname === "/all")
      return new Response(
        JSON.stringify({ data: [{ datasource: "youtube", account_name: "Ch" }] }),
      );
    if (url.pathname === "/youtube")
      return new Response(
        JSON.stringify({ data: [{ date: url.searchParams.get("date_to"), views: 120 }] }),
      );
    return new Response(JSON.stringify({ data: [] }));
  };
  const deps = { fetchImpl: fakeWindsor, fxRate: async () => null };
  const today = new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    cd = await import("../content-dash.server");
    ws = await createTestWorkspace(admin, "content-dash");
    other = await createTestWorkspace(admin, "content-dash-other");
  });
  afterAll(async () => {
    process.env = envBefore;
    if (ws) await teardownTestWorkspace(admin, ws);
    if (other) await teardownTestWorkspace(admin, other);
  });

  it("says not connected and shows every channel before anything is set up", async () => {
    const setup = await cd.contentDashSetup(admin, ws.orgId, ws.userId);
    expect(setup).toMatchObject({
      windsorConnected: false,
      enabledChannels: null,
      shownChannels: ["instagram", "tiktok", "youtube", "linkedin", "meta"],
      canManage: true,
    });
    const r = await cd.loadChannelReport(
      admin,
      ws.orgId,
      ws.userId,
      "youtube",
      today,
      today,
      false,
      deps,
    );
    expect(r).toEqual({ platform: "youtube", state: "not_connected" });
  });

  it("refuses a key Windsor doesn't accept, without repeating it, and connects nothing", async () => {
    const err = await cd
      .connectWindsor(admin, ws.orgId, ws.userId, "windsor_wrong_key_9", deps)
      .catch((e: Error) => e);
    expect(String(err)).toMatch(/didn't accept that API key/);
    expect(String(err)).not.toContain("windsor_wrong_key_9");
    const { data } = await admin
      .from("connector_connections")
      .select("id")
      .eq("org_id", ws.orgId)
      .eq("connector_id", "windsor");
    expect(data).toEqual([]);
  });

  it("connects a good key and keeps it away from members", async () => {
    expect(await cd.connectWindsor(admin, ws.orgId, ws.userId, GOOD, deps)).toEqual({
      sources: ["youtube"],
    });
    const setup = await cd.contentDashSetup(admin, ws.orgId, ws.userId);
    expect(setup).toMatchObject({ windsorConnected: true, windsorSources: ["youtube"] });
    const { data: leaked } = await ws.userClient
      .from("connector_oauth_tokens")
      .select("*")
      .eq("org_id", ws.orgId);
    expect(leaked ?? []).toEqual([]);
    const { data: conn } = await admin
      .from("connector_connections")
      .select("config")
      .eq("org_id", ws.orgId)
      .eq("connector_id", "windsor")
      .single();
    expect(JSON.stringify(conn)).not.toContain(GOOD);

    const r = await cd.loadChannelReport(
      admin,
      ws.orgId,
      ws.userId,
      "youtube",
      today,
      today,
      true,
      deps,
    );
    expect(r.state).toBe("ok");
    // Another workspace has no key of its own and gets nothing from this one.
    const o = await cd.loadChannelReport(
      admin,
      other.orgId,
      other.userId,
      "youtube",
      today,
      today,
      false,
      deps,
    );
    expect(o.state).toBe("not_connected");
  });

  it("stores the channel pick on the workspace, managers only", async () => {
    await cd.setContentChannels(admin, ws.orgId, ws.userId, ["youtube", "meta", "bogus"]);
    const setup = await cd.contentDashSetup(admin, ws.orgId, ws.userId);
    expect(setup.enabledChannels).toEqual(["youtube", "meta"]);
    expect(setup.shownChannels).toEqual(["youtube", "meta"]);

    await admin
      .from("memberships")
      .update({ role: "viewer" })
      .eq("org_id", ws.orgId)
      .eq("user_id", ws.userId);
    await expect(cd.setContentChannels(admin, ws.orgId, ws.userId, ["instagram"])).rejects.toThrow(
      /Only owners and admins/,
    );
    await admin
      .from("memberships")
      .update({ role: "admin" })
      .eq("org_id", ws.orgId)
      .eq("user_id", ws.userId);
  });

  it("counts leads, bookings and cash per channel from this workspace only", async () => {
    const at = `${today}T12:00:00Z`;
    const { data: yt } = await admin
      .from("leads")
      .insert({
        org_id: ws.orgId,
        full_name: "Yan Tube",
        email: "yan@t.test",
        source_platform: "youtube",
        created_at: at,
      })
      .select("id")
      .single();
    await admin.from("leads").insert({
      org_id: other.orgId,
      full_name: "Not Mine",
      email: "nm@t.test",
      source_platform: "youtube",
      created_at: at,
    });
    await admin.from("calls").insert({
      org_id: ws.orgId,
      lead_id: yt!.id,
      source_connector: "calendly",
      status: "booked",
      cancelled: false,
      showed: true,
      closed: true,
      cash_collected_cents: 250_000,
      contract_value_cents: 500_000,
      original_currency: "USD",
      created_at: at,
    });

    const board = await cd.loadSalesBoard(admin, ws.orgId, ws.userId, today, today, deps);
    const row = board.byPlatform.find((r) => r.label === "YouTube")!;
    expect(row.current).toMatchObject({
      leads: 1,
      booked: 1,
      showed: 1,
      closed: 1,
      cashCents: 250_000,
    });
    expect(board.totals.current.leads).toBe(1);
    await expect(
      cd.loadSalesBoard(admin, ws.orgId, other.userId, today, today, deps),
    ).rejects.toThrow(/Not a member/);
  });

  it("disconnects: the key is deleted and channels say not connected again", async () => {
    await cd.disconnectWindsor(admin, ws.orgId, ws.userId);
    const { data } = await admin
      .from("connector_oauth_tokens")
      .select("id")
      .eq("org_id", ws.orgId)
      .eq("connector_id", "windsor");
    expect(data).toEqual([]);
    const r = await cd.loadChannelReport(
      admin,
      ws.orgId,
      ws.userId,
      "youtube",
      today,
      today,
      false,
      deps,
    );
    expect(r.state).toBe("not_connected");
  });
});
