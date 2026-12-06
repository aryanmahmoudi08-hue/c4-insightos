/**
 * Kit, against a real migrated database with Kit's API faked:
 *  - connecting checks the key, registers a signed webhook, and keeps the key
 *    and signing secret where members can't read them;
 *  - deliveries are checked against that secret, filed on the matching
 *    lead's thread once (Kit retries), and never invent leads;
 *  - reconnecting replaces the webhook; disconnecting removes it and makes
 *    Kit stop retrying (410).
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
import { kitSignature } from "../kit-signature";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

type Call = { method: string; path: string; key: string | null; body: unknown };

describe.skipIf(!isLocal)("Kit connection", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let kit: typeof import("../kit.server");
  const envBefore = { ...process.env };
  const calls: Call[] = [];
  const endpoints = new Map<number, { secret: string; status: string }>();
  let nextId = 700;
  const GOOD_KEYS = new Set(["kit_key_first_0001", "kit_key_second_002"]);

  const fakeKit: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v4/, "");
    const key = new Headers(init?.headers).get("X-Kit-Api-Key");
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const method = init?.method ?? "GET";
    calls.push({ method, path, key, body });
    const json = (status: number, b?: unknown) =>
      new Response(b === undefined ? null : JSON.stringify(b), { status });
    if (!key || !GOOD_KEYS.has(key)) return json(401, { errors: ["The access token is invalid"] });
    if (method === "GET" && path === "/account")
      return json(200, { user: { email: "x@y.z", id: 1 }, account: { id: 4, name: "Brand Kit" } });
    if (method === "POST" && path === "/webhook_endpoints") {
      const id = nextId++;
      const secret = `whsec_kit_${id}`;
      endpoints.set(id, { secret, status: "active" });
      return json(201, {
        webhook_endpoint: { id, url: body.url, events: body.events, status: "active", secret },
      });
    }
    const m = path.match(/^\/webhook_endpoints\/(\d+)$/);
    if (m) {
      const ep = endpoints.get(Number(m[1]));
      if (!ep) return json(404, { errors: ["Not Found"] });
      if (method === "DELETE") {
        endpoints.delete(Number(m[1]));
        return json(204);
      }
      return json(200, { webhook_endpoint: { id: Number(m[1]), status: ep.status } });
    }
    return json(404, { errors: ["Not Found"] });
  };
  const deps = { fetchImpl: fakeKit, baseUrl: "https://app.test" };

  async function conn() {
    const { data } = await admin
      .from("connector_connections")
      .select("id, state, config")
      .eq("org_id", ws.orgId)
      .eq("connector_id", "kit")
      .single();
    return data as { id: string; state: string; config: { endpointId?: number } };
  }
  const deliver = (connectionId: string, events: unknown[], secret: string, now = new Date()) => {
    const raw = JSON.stringify({ delivery_id: 1, events });
    const t = String(Math.floor(now.getTime() / 1000));
    return kit.handleKitDelivery(
      admin,
      connectionId,
      raw,
      `t=${t},v1=${kitSignature(secret, t, raw)}`,
      now,
    );
  };
  const ev = (id: string, type: string, email: string, extra: Record<string, unknown> = {}) => ({
    id,
    type,
    created: "2026-12-05T15:00:00Z",
    data: { subscriber: { id: 1, email_address: email, state: "active", fields: {} }, ...extra },
  });

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    kit = await import("../kit.server");
    ws = await createTestWorkspace(admin, "kit");
  });
  afterAll(async () => {
    process.env = envBefore;
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("refuses a key Kit doesn't accept, and connects nothing", async () => {
    await expect(
      kit.connectKit(admin, ws.orgId, ws.userId, "kit_key_wrong_000", deps),
    ).rejects.toThrow(/didn't accept that API key/);
    const { data } = await admin
      .from("connector_connections")
      .select("id")
      .eq("org_id", ws.orgId)
      .eq("connector_id", "kit");
    expect(data).toEqual([]);
  });

  it("connects: registers a webhook for this connection and hides the key and secret from members", async () => {
    const r = await kit.connectKit(admin, ws.orgId, ws.userId, "kit_key_first_0001", deps);
    expect(r.accountName).toBe("Brand Kit");
    const c = await conn();
    expect(c.state).toBe("connected");
    const post = calls.find((x) => x.method === "POST")!;
    expect(post.body).toMatchObject({
      url: `https://app.test/api/public/kit?connection_id=${c.id}`,
      name: "Ascend OS",
    });
    expect((post.body as { events: string[] }).events).toContain("subscriber.subscribed_to_form");
    expect(JSON.stringify(c.config)).not.toMatch(/whsec_|kit_key/);

    // A member's own (RLS-scoped) client can't read the stored key or secret.
    const { data: leaked } = await ws.userClient
      .from("connector_oauth_tokens")
      .select("*")
      .eq("org_id", ws.orgId);
    expect(leaked ?? []).toEqual([]);

    const setup = await kit.kitSetup(admin, ws.orgId, ws.userId, deps);
    expect(setup).toMatchObject({
      connected: true,
      accountName: "Brand Kit",
      endpointStatus: "active",
      endpointProblem: null,
    });
  });

  it("files signed events on the matching lead's thread once, and invents no leads", async () => {
    const c = await conn();
    const secret = endpoints.get(c.config.endpointId!)!.secret;
    const { data: lead } = await admin
      .from("leads")
      .insert({ org_id: ws.orgId, full_name: "Ana Lead", email: "Ana@Brand.test" })
      .select("id")
      .single();
    const events = [
      ev("k1", "subscriber.subscribed_to_form", "ana@brand.test", {
        form: { id: 55, name: "Free guide" },
      }),
      ev("k2", "subscriber.tag_added", "ANA@brand.test", { tag: { id: 4, name: "customer" } }),
      ev("k3", "subscriber.subscribed_to_form", "stranger@brand.test", {
        form: { id: 55, name: "Free guide" },
      }),
    ];
    const first = await deliver(c.id, events, secret);
    expect(first).toEqual({
      status: 200,
      body: { ok: true, onThreads: 2, notLeads: 1, skipped: 0 },
    });
    // Kit retries the whole delivery: nothing doubles.
    expect((await deliver(c.id, events, secret)).status).toBe(200);

    const { data: rows } = await admin
      .from("lead_events")
      .select("lead_id, event_type, payload, external_id")
      .eq("org_id", ws.orgId)
      .like("event_type", "kit.%")
      .order("external_id");
    expect(rows).toEqual([
      {
        lead_id: lead!.id,
        event_type: "kit.subscribed_to_form",
        payload: { name: "Free guide", kit_subscriber_id: 1 },
        external_id: "kit:k1",
      },
      {
        lead_id: lead!.id,
        event_type: "kit.tag_added",
        payload: { name: "customer", kit_subscriber_id: 1 },
        external_id: "kit:k2",
      },
    ]);
    const { count } = await admin
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("org_id", ws.orgId);
    expect(count).toBe(1);

    // Members see it on the journey through their own client.
    const { data: visible } = await ws.userClient
      .from("lead_events")
      .select("event_type")
      .eq("lead_id", lead!.id);
    expect((visible ?? []).length).toBe(2);

    const setup = await kit.kitSetup(
      admin,
      ws.orgId,
      ws.userId,
      deps,
      new Date("2026-12-06T00:00:00Z"),
    );
    expect(setup.eventsLast30d).toBe(2);
    expect(setup.lastDeliveryAt).not.toBeNull();
  });

  it("refuses unsigned, wrongly signed and stale deliveries", async () => {
    const c = await conn();
    const raw = JSON.stringify({ events: [] });
    expect((await kit.handleKitDelivery(admin, c.id, raw, null)).status).toBe(401);
    expect((await deliver(c.id, [], "whsec_someone_else")).status).toBe(401);
    const secret = endpoints.get(c.config.endpointId!)!.secret;
    const stale = new Date(Date.now() - 10 * 60_000);
    const t = String(Math.floor(stale.getTime() / 1000));
    expect(
      (await kit.handleKitDelivery(admin, c.id, raw, `t=${t},v1=${kitSignature(secret, t, raw)}`))
        .status,
    ).toBe(401);
    expect((await kit.handleKitDelivery(admin, "not-a-uuid", raw, null)).status).toBe(400);
    expect(
      (await kit.handleKitDelivery(admin, "00000000-0000-4000-8000-000000000000", raw, null))
        .status,
    ).toBe(404);
  });

  it("reconnecting with a new key replaces the webhook; the old secret stops working", async () => {
    const before = await conn();
    const oldSecret = endpoints.get(before.config.endpointId!)!.secret;
    await kit.connectKit(admin, ws.orgId, ws.userId, "kit_key_second_002", deps);
    const after = await conn();
    expect(after.id).toBe(before.id);
    expect(endpoints.has(before.config.endpointId!)).toBe(false);
    expect(endpoints.has(after.config.endpointId!)).toBe(true);
    expect((await deliver(after.id, [], oldSecret)).status).toBe(401);
    const newSecret = endpoints.get(after.config.endpointId!)!.secret;
    expect((await deliver(after.id, [], newSecret)).status).toBe(200);
  });

  it("only owners and admins connect or disconnect", async () => {
    const { data: u } = await admin.auth.admin.createUser({
      email: `kit-viewer-${Date.now()}@example.test`,
      email_confirm: true,
    });
    await admin
      .from("memberships")
      .insert({ org_id: ws.orgId, user_id: u!.user!.id, role: "viewer" });
    try {
      await expect(kit.disconnectKit(admin, ws.orgId, u!.user!.id, deps)).rejects.toThrow(
        /owners and admins/,
      );
      const view = await kit.kitSetup(admin, ws.orgId, u!.user!.id, deps);
      expect(view.canManage).toBe(false);
    } finally {
      await admin.auth.admin.deleteUser(u!.user!.id);
    }
  });

  it("disconnecting removes the webhook in Kit and makes Kit stop retrying", async () => {
    const c = await conn();
    const secret = endpoints.get(c.config.endpointId!)!.secret;
    const r = await kit.disconnectKit(admin, ws.orgId, ws.userId, deps);
    expect(r).toEqual({ ok: true, removedInKit: true });
    expect(endpoints.size).toBe(0);
    expect((await conn()).state).toBe("not_connected");
    expect((await deliver(c.id, [], secret)).status).toBe(410);
    const { data: tok } = await admin
      .from("connector_oauth_tokens")
      .select("org_id")
      .eq("org_id", ws.orgId);
    expect(tok).toEqual([]);
  });
});
