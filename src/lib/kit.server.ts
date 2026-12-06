/**
 * Kit (formerly ConvertKit), server side: connecting a workspace's Kit
 * account, and filing what Kit tells us onto lead threads.
 *
 * Connecting: an owner/admin pastes a Kit v4 API key. We check it against
 * GET /v4/account, then register a webhook endpoint in their Kit account
 * pointing at /api/public/kit?connection_id=<this workspace's connection>,
 * subscribed to KIT_EVENT_NAMES. Kit returns the endpoint's signing secret
 * once; it and the API key go in connector_oauth_tokens (service-role only),
 * never in connector_connections.config, which members can read.
 *
 * Receiving: every delivery's X-Kit-Signature is checked with that secret
 * before the body is read. Each event about someone who is already a lead
 * (matched by email) becomes one lead_events row keyed by Kit's event id, so
 * Kit's retries land once. People who aren't leads are not invented into
 * leads: Kit stays the list, Ascend OS only annotates leads it already has.
 *
 * Kit's unsubscribes, bounces and spam reports are shown on the thread, not
 * copied into email_suppressions: they're about Kit's marketing email, and
 * the email a rep or an automation sends through Resend is a separate
 * consent with its own unsubscribe link.
 */
import { allRoles } from "./permissions";
import { publicBaseUrl } from "./comms/comms-config.server";
import { leadByEmail } from "./comms/resend-webhook.server";
import { KIT_EVENT_NAMES, parseKitDelivery } from "./kit-events";
import { verifyKitSignature } from "./kit-signature";

// connector_oauth_tokens and some columns here are ahead of the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type FetchImpl = typeof fetch;

export const KIT_API = "https://api.kit.com/v4";
const CONNECTOR = "kit";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type KitDeps = { fetchImpl?: FetchImpl; baseUrl?: string | null };

type KitResult = { ok: boolean; status: number; json: Record<string, unknown> | null };

async function kit(
  fetchImpl: FetchImpl,
  apiKey: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
): Promise<KitResult> {
  let res: Response;
  try {
    res = await fetchImpl(`${KIT_API}${path}`, {
      method,
      headers: {
        "X-Kit-Api-Key": apiKey,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Couldn't reach Kit. Try again in a minute.");
  }
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
}

/** Kit's own words for a refusal, when it gave any. */
function kitError(r: KitResult, fallback: string): string {
  const errors = r.json?.errors;
  const said = Array.isArray(errors) ? errors.filter((e) => typeof e === "string").join("; ") : "";
  if (r.status === 401)
    return "Kit didn't accept that API key. Use a v4 API key from Kit's Developer settings.";
  if (r.status === 429) return "Kit is rate-limiting requests right now. Try again in a minute.";
  return said ? `${fallback}: ${said}` : `${fallback} (Kit answered ${r.status}).`;
}

async function assertAdmin(db: Db, orgId: string, userId: string) {
  const { data } = await db
    .from("memberships")
    .select("role, additional_roles")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  const roles = data ? allRoles(data.role, data.additional_roles) : [];
  if (!roles.some((r: string) => r === "owner" || r === "admin"))
    throw new Error("Only owners and admins can connect Kit.");
}

async function isMember(db: Db, orgId: string, userId: string) {
  const { data } = await db
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  return !!data;
}

type ConnRow = {
  id: string;
  state: string;
  display_name: string | null;
  config: {
    accountName?: string;
    endpointId?: number;
    connectedAt?: string;
    lastDeliveryAt?: string;
  } | null;
};

async function connection(db: Db, orgId: string): Promise<ConnRow | null> {
  const { data } = await db
    .from("connector_connections")
    .select("id, state, display_name, config")
    .eq("org_id", orgId)
    .eq("connector_id", CONNECTOR)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data as ConnRow | null) ?? null;
}

async function tokens(db: Db, orgId: string) {
  const { data } = await db
    .from("connector_oauth_tokens")
    .select("access_token, webhook_secret")
    .eq("org_id", orgId)
    .eq("connector_id", CONNECTOR)
    .maybeSingle();
  return (data as { access_token: string; webhook_secret: string | null } | null) ?? null;
}

export type KitSetup = {
  connected: boolean;
  canManage: boolean;
  accountName: string | null;
  connectedAt: string | null;
  /** Kit's own status for our endpoint ("active"/"disabled"), or why we couldn't ask. */
  endpointStatus: string | null;
  endpointProblem: string | null;
  lastDeliveryAt: string | null;
  /** Kit events filed on lead threads in the last 30 days. */
  eventsLast30d: number;
  lastEventAt: string | null;
};

export async function kitSetup(
  db: Db,
  orgId: string,
  userId: string,
  deps: KitDeps = {},
  now: Date = new Date(),
): Promise<KitSetup> {
  if (!(await isMember(db, orgId, userId))) throw new Error("Not a member of this workspace.");
  const fetchImpl = deps.fetchImpl ?? fetch;
  let canManage = true;
  try {
    await assertAdmin(db, orgId, userId);
  } catch {
    canManage = false;
  }
  const conn = await connection(db, orgId);
  const connected = conn?.state === "connected";
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const [{ count }, { data: last }] = await Promise.all([
    db
      .from("lead_events")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .like("event_type", "kit.%")
      .gte("occurred_at", since),
    db
      .from("lead_events")
      .select("occurred_at")
      .eq("org_id", orgId)
      .like("event_type", "kit.%")
      .order("occurred_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  let endpointStatus: string | null = null;
  let endpointProblem: string | null = null;
  if (connected && conn?.config?.endpointId) {
    const tok = await tokens(db, orgId);
    if (!tok) endpointProblem = "The stored Kit key is missing. Reconnect Kit.";
    else {
      try {
        const r = await kit(
          fetchImpl,
          tok.access_token,
          "GET",
          `/webhook_endpoints/${conn.config.endpointId}`,
        );
        if (r.ok) {
          const ep = r.json?.webhook_endpoint as Record<string, unknown> | undefined;
          endpointStatus = typeof ep?.status === "string" ? ep.status : null;
        } else if (r.status === 404)
          endpointProblem = "The webhook was deleted in Kit. Reconnect Kit to add it again.";
        else endpointProblem = kitError(r, "Kit wouldn't say how the webhook is doing");
      } catch (e) {
        endpointProblem = e instanceof Error ? e.message : String(e);
      }
    }
  }

  return {
    connected,
    canManage,
    accountName: connected ? (conn?.config?.accountName ?? conn?.display_name ?? null) : null,
    connectedAt: connected ? (conn?.config?.connectedAt ?? null) : null,
    endpointStatus,
    endpointProblem,
    lastDeliveryAt: connected ? (conn?.config?.lastDeliveryAt ?? null) : null,
    eventsLast30d: count ?? 0,
    lastEventAt: (last as { occurred_at: string } | null)?.occurred_at ?? null,
  };
}

export async function connectKit(
  db: Db,
  orgId: string,
  userId: string,
  apiKey: string,
  deps: KitDeps = {},
  now: Date = new Date(),
) {
  await assertAdmin(db, orgId, userId);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const base = deps.baseUrl === undefined ? publicBaseUrl() : deps.baseUrl;
  if (!base)
    throw new Error(
      "The app's public address (APP_URL) isn't set, so Kit has nowhere to send events.",
    );
  const key = apiKey.trim();

  const acct = await kit(fetchImpl, key, "GET", "/account");
  if (!acct.ok) throw new Error(kitError(acct, "Kit refused the key"));
  const account = acct.json?.account as { id?: number | string; name?: string } | undefined;
  const accountName = account?.name?.trim() || "Kit account";

  // One Kit connection per workspace: reuse its row so the webhook URL's
  // connection_id stays the same one the Integrations page shows.
  let conn = await connection(db, orgId);
  if (!conn) {
    const { data, error } = await db
      .from("connector_connections")
      .insert({
        org_id: orgId,
        connector_id: CONNECTOR,
        display_name: accountName,
        state: "not_connected",
        created_by: userId,
        config: {},
      })
      .select("id, state, display_name, config")
      .single();
    if (error) throw new Error(error.message);
    conn = data as ConnRow;
  }

  // Reconnecting (say, with a new key): take our old endpoint out of Kit
  // first so events don't arrive twice. If the old key no longer works
  // there's nothing we can do about it from here; the old endpoint's
  // deliveries then fail their signature check and are refused.
  const old = await tokens(db, orgId);
  if (old && conn.config?.endpointId)
    await kit(
      fetchImpl,
      old.access_token,
      "DELETE",
      `/webhook_endpoints/${conn.config.endpointId}`,
    ).catch(() => null);

  const created = await kit(fetchImpl, key, "POST", "/webhook_endpoints", {
    url: `${base}/api/public/kit?connection_id=${conn.id}`,
    events: KIT_EVENT_NAMES,
    name: "Ascend OS",
    description: "Lead activity for Ascend OS lead threads",
  });
  if (!created.ok) throw new Error(kitError(created, "Kit wouldn't add the webhook"));
  const ep = created.json?.webhook_endpoint as { id?: number; secret?: string } | undefined;
  if (!ep?.id || !ep.secret)
    throw new Error("Kit added the webhook but didn't return its signing secret.");

  const { error: tokErr } = await db.from("connector_oauth_tokens").upsert(
    {
      org_id: orgId,
      connector_id: CONNECTOR,
      access_token: key,
      token_type: "api_key",
      webhook_secret: ep.secret,
      external_account_id: account?.id != null ? String(account.id) : null,
    },
    { onConflict: "org_id,connector_id" },
  );
  if (tokErr) {
    await kit(fetchImpl, key, "DELETE", `/webhook_endpoints/${ep.id}`).catch(() => null);
    throw new Error(tokErr.message);
  }

  const { error } = await db
    .from("connector_connections")
    .update({
      state: "connected",
      display_name: accountName,
      external_account_id: account?.id != null ? String(account.id) : null,
      config: { accountName, endpointId: ep.id, connectedAt: now.toISOString() },
    })
    .eq("id", conn.id);
  if (error) throw new Error(error.message);
  return { accountName };
}

export async function disconnectKit(db: Db, orgId: string, userId: string, deps: KitDeps = {}) {
  await assertAdmin(db, orgId, userId);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const conn = await connection(db, orgId);
  if (!conn) return { ok: true, removedInKit: false };
  const tok = await tokens(db, orgId);
  let removedInKit = false;
  if (tok && conn.config?.endpointId) {
    const r = await kit(
      fetchImpl,
      tok.access_token,
      "DELETE",
      `/webhook_endpoints/${conn.config.endpointId}`,
    ).catch(() => null);
    removedInKit = !!r && (r.ok || r.status === 404);
  }
  await db
    .from("connector_oauth_tokens")
    .delete()
    .eq("org_id", orgId)
    .eq("connector_id", CONNECTOR);
  const { error } = await db
    .from("connector_connections")
    .update({ state: "not_connected", external_account_id: null, config: {} })
    .eq("id", conn.id);
  if (error) throw new Error(error.message);
  return { ok: true, removedInKit };
}

export type KitDeliveryResult = { status: number; body: Record<string, unknown> };

/**
 * One POST from Kit. 410 for a connection that's been disconnected tells Kit
 * to stop retrying; 401 for a bad signature; 5xx only when we couldn't store,
 * so Kit retries the delivery (each event lands once, by its id).
 */
export async function handleKitDelivery(
  db: Db,
  connectionId: string | null,
  raw: string,
  signature: string | null,
  now: Date = new Date(),
): Promise<KitDeliveryResult> {
  if (!connectionId || !UUID.test(connectionId))
    return { status: 400, body: { error: "Missing or bad connection_id" } };
  const { data: conn } = await db
    .from("connector_connections")
    .select("id, org_id, state, config")
    .eq("id", connectionId)
    .eq("connector_id", CONNECTOR)
    .maybeSingle();
  if (!conn) return { status: 404, body: { error: "Unknown connection" } };
  if (conn.state !== "connected")
    return { status: 410, body: { error: "Kit is disconnected for this workspace" } };

  const tok = await tokens(db, conn.org_id);
  const check = verifyKitSignature(tok?.webhook_secret, signature, raw, now);
  if (!check.ok) return { status: 401, body: { error: check.reason } };

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { status: 400, body: { error: "Body isn't JSON" } };
  }
  const { events, skipped } = parseKitDelivery(body);

  const leadFor = new Map<string, string | null>();
  const rows: Record<string, unknown>[] = [];
  for (const e of events) {
    if (!leadFor.has(e.email)) leadFor.set(e.email, await leadByEmail(db, conn.org_id, e.email));
    const leadId = leadFor.get(e.email);
    if (!leadId) continue;
    rows.push({
      org_id: conn.org_id,
      lead_id: leadId,
      event_type: e.eventType,
      occurred_at: e.occurredAt,
      external_id: e.externalId,
      payload: e.payload,
    });
  }
  if (rows.length) {
    const { error } = await db
      .from("lead_events")
      .upsert(rows, { onConflict: "org_id,external_id", ignoreDuplicates: true });
    if (error) return { status: 500, body: { error: "Couldn't store the events" } };
  }

  await db
    .from("connector_connections")
    .update({ config: { ...(conn.config ?? {}), lastDeliveryAt: now.toISOString() } })
    .eq("id", conn.id);

  return {
    status: 200,
    body: { ok: true, onThreads: rows.length, notLeads: events.length - rows.length, skipped },
  };
}
