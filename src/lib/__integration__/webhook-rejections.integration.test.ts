/**
 * Refused webhooks are noted against the connection they were aimed at, so
 * the Integrations page can tell a broken webhook from a quiet one. Only the
 * server writes them; only the workspace's owners and admins can read them.
 *
 * Only runs when the throwaway test database is on this machine.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";
import { withRejectionLog } from "../webhook-rejections.server";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const anonKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

type Health = {
  connector_id: string;
  last_received_at: string | null;
  last_rejected_at: string | null;
  last_rejected_status: number | null;
  last_rejected_reason: string | null;
  rejected_count: number;
};

describe.skipIf(!isLocal)("webhook rejections", () => {
  const admin = adminClient();
  let mine: TestWorkspace;
  let theirs: TestWorkspace;
  let connectionId: string;
  let closerId: string;
  let closer: SupabaseClient;

  const whopRoute = withRejectionLog(
    "whop",
    async ({ request }: { request: Request }) => {
      const ok = request.headers.get("webhook-signature") === "good";
      return ok
        ? Response.json({ ok: true })
        : Response.json({ error: "Invalid signature" }, { status: 401 });
    },
    admin as never,
  );
  const hit = (id: string, sig = "bad") =>
    whopRoute({
      request: new Request(`https://example.test/api/public/whop?connection_id=${id}`, {
        method: "POST",
        headers: { "webhook-signature": sig },
        body: "{}",
      }),
    });

  async function health(client: SupabaseClient, orgId: string) {
    return client.rpc("webhook_health" as never, { _org_id: orgId } as never) as unknown as {
      data: Health[] | null;
      error: { message: string } | null;
    };
  }

  beforeAll(async () => {
    mine = await createTestWorkspace(admin, "hooks-mine");
    theirs = await createTestWorkspace(admin, "hooks-theirs");
    const { data: conn, error } = await admin
      .from("connector_connections")
      .insert({ org_id: mine.orgId, connector_id: "whop", state: "connected", config: {} } as never)
      .select("id")
      .single();
    if (error || !conn) throw new Error(`seed connection: ${error?.message}`);
    connectionId = (conn as { id: string }).id;

    const email = `hooks-closer-${Date.now()}@example.test`;
    const password = `Test-${Math.random().toString(36).slice(2, 12)}!`;
    const { data: u } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    closerId = u.user!.id;
    await admin
      .from("memberships")
      .insert({ org_id: mine.orgId, user_id: closerId, role: "closer" } as never);
    const c = createClient(testUrl, anonKey, { auth: { persistSession: false } });
    const { data: s } = await c.auth.signInWithPassword({ email, password });
    closer = createClient(testUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${s.session!.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
  });

  afterAll(async () => {
    if (closerId) await admin.auth.admin.deleteUser(closerId);
    if (mine) await teardownTestWorkspace(admin, mine);
    if (theirs) await teardownTestWorkspace(admin, theirs);
  });

  it("notes a refused request against its connection, once per reason with a count", async () => {
    expect((await hit(connectionId)).status).toBe(401);
    expect((await hit(connectionId)).status).toBe(401);
    const { data } = await admin
      .from("webhook_rejections")
      .select("org_id, connector_id, status, reason, count")
      .eq("connection_id", connectionId);
    expect(data).toEqual([
      {
        org_id: mine.orgId,
        connector_id: "whop",
        status: 401,
        reason: "Invalid signature",
        count: 2,
      },
    ]);
  });

  it("records nothing for an accepted request, an unknown id or the wrong provider", async () => {
    expect((await hit(connectionId, "good")).status).toBe(200);
    await hit("00000000-0000-4000-8000-000000000000");
    await hit("not-a-uuid");
    await withRejectionLog(
      "stripe",
      async () => Response.json({ error: "Nope" }, { status: 400 }),
      admin as never,
    )({
      request: new Request(`https://example.test/x?connection_id=${connectionId}`),
    });
    const { count } = await admin
      .from("webhook_rejections")
      .select("id", { count: "exact", head: true })
      .eq("connection_id", connectionId);
    expect(count).toBe(1);
  });

  it("shows the workspace's admins the latest refusal, and when something last got through", async () => {
    const first = await health(mine.userClient, mine.orgId);
    expect(first.error).toBeNull();
    let data = first.data;
    expect(data).toHaveLength(1);
    expect(data![0]).toMatchObject({
      connector_id: "whop",
      last_received_at: null,
      last_rejected_status: 401,
      last_rejected_reason: "Invalid signature",
      rejected_count: 2,
    });

    await admin.from("raw_payloads").insert({
      org_id: mine.orgId,
      connector_id: "whop",
      connection_id: connectionId,
      resource: "payment.succeeded",
      payload: {},
    } as never);
    ({ data } = await health(mine.userClient, mine.orgId));
    expect(data![0].last_received_at).not.toBeNull();
  });

  it("hides it from everyone else", async () => {
    expect((await health(closer, mine.orgId)).error).not.toBeNull();
    expect((await health(theirs.userClient, mine.orgId)).error).not.toBeNull();
    const { data: rows } = await theirs.userClient
      .from("webhook_rejections" as never)
      .select("id")
      .eq("connection_id", connectionId);
    expect(rows ?? []).toEqual([]);
    const { data: closerRows } = await closer
      .from("webhook_rejections" as never)
      .select("id")
      .eq("connection_id", connectionId);
    expect(closerRows ?? []).toEqual([]);
  });

  it("can't be written from a browser", async () => {
    const { error } = await mine.userClient.rpc(
      "record_webhook_rejection" as never,
      {
        _connection_id: connectionId,
        _connector_id: "whop",
        _status: 401,
        _reason: "forged",
      } as never,
    );
    expect(error).not.toBeNull();
    const { error: insErr } = await mine.userClient.from("webhook_rejections" as never).insert({
      org_id: mine.orgId,
      connection_id: connectionId,
      connector_id: "whop",
      status: 400,
      reason: "forged",
    } as never);
    expect(insErr).not.toBeNull();
  });
});
