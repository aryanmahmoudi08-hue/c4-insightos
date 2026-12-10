/**
 * Content Command Center data (server side).
 *
 * Social and ad numbers come from Windsor.ai with ONE key per workspace,
 * pasted on Integrations and kept in connector_oauth_tokens (service-role
 * only, never sent to the browser). Leads, calls and cash per channel come
 * from the workspace's own leads/calls rows, counted the way the rest of
 * Ascend OS counts them (content-dash/sales-board.ts).
 *
 * Which channels a workspace shows is `settings.content_channels.enabled`
 * on its organization: null until someone picks, then exactly those.
 */
import { allRoles } from "./permissions";
import { CHANNEL_IDS, isChannelId, shownChannels } from "./content-dash/channels";
import { windowsFor, type Windows } from "./content-dash/metrics";
import { getReport } from "./content-dash/platforms";
import {
  buildCashBoard,
  type AscendCall,
  type AscendContent,
  type AscendLead,
} from "./content-dash/sales-board";
import type { CashReport, PlatformId, PlatformReport } from "./content-dash/types";
import {
  WINDSOR_BASE,
  clearWindsorCache,
  extractRows,
  windsorQueryFn,
} from "./content-dash/windsorClient";
import type { HistoricalFxRateMap } from "./currency";

// connector_oauth_tokens and organizations.settings are looser than the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type FetchImpl = typeof fetch;
type FxLookup = (currency: string, isoDate: string) => Promise<{ rate: number } | null>;

export const WINDSOR_CONNECTOR = "windsor";

export type ContentDashDeps = { fetchImpl?: FetchImpl; fxRate?: FxLookup };

// ── membership ──────────────────────────────────────────────────────────

async function rolesIn(db: Db, orgId: string, userId: string): Promise<string[] | null> {
  const { data } = await db
    .from("memberships")
    .select("role, additional_roles")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ? allRoles(data.role, data.additional_roles) : null;
}

const MANAGER_ROLES = ["owner", "admin"];

async function assertMember(db: Db, orgId: string, userId: string) {
  const roles = await rolesIn(db, orgId, userId);
  if (!roles) throw new Error("Not a member of this workspace.");
  return roles;
}

async function assertManager(db: Db, orgId: string, userId: string) {
  const roles = await assertMember(db, orgId, userId);
  if (!roles.some((r) => MANAGER_ROLES.includes(r)))
    throw new Error("Only owners and admins can change this.");
}

// ── channel choice ──────────────────────────────────────────────────────

/** The stored pick: null = nobody has chosen yet (every channel shows). */
export function readEnabledChannels(settings: unknown): PlatformId[] | null {
  const cc = (settings as { content_channels?: { enabled?: unknown } } | null)?.content_channels;
  if (!cc || !Array.isArray(cc.enabled)) return null;
  return cc.enabled.filter(isChannelId);
}

async function orgSettings(db: Db, orgId: string): Promise<Record<string, unknown>> {
  const { data, error } = await db
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .single();
  if (error) throw new Error(error.message);
  return (data?.settings ?? {}) as Record<string, unknown>;
}

/** Write the channel pick into an org's settings (used on setup and when creating a workspace). */
export async function writeEnabledChannels(db: Db, orgId: string, channels: string[]) {
  const enabled = CHANNEL_IDS.filter((c) => channels.includes(c));
  const raw = await orgSettings(db, orgId);
  const { error } = await db
    .from("organizations")
    .update({ settings: { ...raw, content_channels: { enabled } } })
    .eq("id", orgId);
  if (error) throw new Error(error.message);
  return enabled;
}

export async function setContentChannels(
  db: Db,
  orgId: string,
  userId: string,
  channels: string[],
) {
  await assertManager(db, orgId, userId);
  return { enabled: await writeEnabledChannels(db, orgId, channels) };
}

// ── Windsor connection ──────────────────────────────────────────────────

type ConnRow = {
  id: string;
  state: string;
  display_name: string | null;
  config: { connectedAt?: string; sources?: string[] } | null;
};

async function connection(db: Db, orgId: string): Promise<ConnRow | null> {
  const { data } = await db
    .from("connector_connections")
    .select("id, state, display_name, config")
    .eq("org_id", orgId)
    .eq("connector_id", WINDSOR_CONNECTOR)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data as ConnRow | null) ?? null;
}

async function windsorKey(db: Db, orgId: string): Promise<string | null> {
  const { data } = await db
    .from("connector_oauth_tokens")
    .select("access_token")
    .eq("org_id", orgId)
    .eq("connector_id", WINDSOR_CONNECTOR)
    .maybeSingle();
  return (data as { access_token: string } | null)?.access_token ?? null;
}

export type ContentDashSetup = {
  canManage: boolean;
  windsorConnected: boolean;
  connectedAt: string | null;
  /** Windsor data sources the key could see when it was connected (e.g. "instagram"). */
  windsorSources: string[];
  /** null = the workspace hasn't picked its channels yet. */
  enabledChannels: PlatformId[] | null;
  shownChannels: PlatformId[];
};

export async function contentDashSetup(
  db: Db,
  orgId: string,
  userId: string,
): Promise<ContentDashSetup> {
  const roles = await assertMember(db, orgId, userId);
  const [conn, settings] = await Promise.all([connection(db, orgId), orgSettings(db, orgId)]);
  const connected = conn?.state === "connected";
  const enabled = readEnabledChannels(settings);
  return {
    canManage: roles.some((r) => MANAGER_ROLES.includes(r)),
    windsorConnected: connected,
    connectedAt: connected ? (conn?.config?.connectedAt ?? null) : null,
    windsorSources: connected ? (conn?.config?.sources ?? []) : [],
    enabledChannels: enabled,
    shownChannels: shownChannels(enabled).map((c) => c.id),
  };
}

/**
 * Ask Windsor what the key can see. Windsor answers a bad key with a 400
 * whose message repeats the key, so its words are never passed on.
 */
export async function checkWindsorKey(
  apiKey: string,
  fetchImpl: FetchImpl = fetch,
): Promise<{ sources: string[] }> {
  const params = new URLSearchParams({
    api_key: apiKey,
    date_preset: "last_7d",
    fields: "datasource,account_name",
  });
  let res: Response;
  try {
    res = await fetchImpl(`${WINDSOR_BASE}/all?${params.toString()}`, { cache: "no-store" });
  } catch {
    throw new Error("Couldn't reach Windsor.ai. Try again in a minute.");
  }
  if (res.status === 400 || res.status === 401 || res.status === 403)
    throw new Error(
      "Windsor.ai didn't accept that API key. Copy it again from windsor.ai → Settings → API key.",
    );
  if (res.status === 429)
    throw new Error("Windsor.ai is rate-limiting requests right now. Try again in a minute.");
  if (!res.ok) throw new Error(`Windsor.ai answered ${res.status}. Try again in a minute.`);
  const rows = extractRows(await res.json().catch(() => null));
  const sources = Array.from(
    new Set(
      rows
        .map((r) => (typeof r.datasource === "string" ? r.datasource.trim() : ""))
        .filter(Boolean),
    ),
  ).sort();
  return { sources };
}

export async function connectWindsor(
  db: Db,
  orgId: string,
  userId: string,
  apiKey: string,
  deps: ContentDashDeps = {},
  now: Date = new Date(),
) {
  await assertManager(db, orgId, userId);
  const key = apiKey.trim();
  const { sources } = await checkWindsorKey(key, deps.fetchImpl ?? fetch);

  let conn = await connection(db, orgId);
  if (!conn) {
    const { data, error } = await db
      .from("connector_connections")
      .insert({
        org_id: orgId,
        connector_id: WINDSOR_CONNECTOR,
        display_name: "Windsor.ai",
        state: "not_connected",
        created_by: userId,
        config: {},
      })
      .select("id, state, display_name, config")
      .single();
    if (error) throw new Error(error.message);
    conn = data as ConnRow;
  }

  const { error: tokErr } = await db.from("connector_oauth_tokens").upsert(
    {
      org_id: orgId,
      connector_id: WINDSOR_CONNECTOR,
      access_token: key,
      token_type: "api_key",
    },
    { onConflict: "org_id,connector_id" },
  );
  if (tokErr) throw new Error(tokErr.message);

  const { error } = await db
    .from("connector_connections")
    .update({
      state: "connected",
      display_name: "Windsor.ai",
      config: { connectedAt: now.toISOString(), sources },
    })
    .eq("id", conn.id);
  if (error) throw new Error(error.message);
  clearWindsorCache(orgId);
  return { sources };
}

export async function disconnectWindsor(db: Db, orgId: string, userId: string) {
  await assertManager(db, orgId, userId);
  await db
    .from("connector_oauth_tokens")
    .delete()
    .eq("org_id", orgId)
    .eq("connector_id", WINDSOR_CONNECTOR);
  const conn = await connection(db, orgId);
  if (conn) {
    const { error } = await db
      .from("connector_connections")
      .update({ state: "not_connected", config: {} })
      .eq("id", conn.id);
    if (error) throw new Error(error.message);
  }
  clearWindsorCache(orgId);
  return { ok: true };
}

// ── channel reports ─────────────────────────────────────────────────────

export type ChannelResult =
  | { platform: PlatformId; state: "not_connected" }
  | { platform: PlatformId; state: "ok"; report: PlatformReport };

export async function loadChannelReport(
  db: Db,
  orgId: string,
  userId: string,
  platform: PlatformId,
  from: string,
  to: string,
  refresh: boolean,
  deps: ContentDashDeps = {},
): Promise<ChannelResult> {
  await assertMember(db, orgId, userId);
  const key = await windsorKey(db, orgId);
  if (!key) return { platform, state: "not_connected" };
  const query = windsorQueryFn(key, orgId, deps.fetchImpl ?? fetch);
  const report = await getReport(platform, windowsFor(from, to), query, {
    sample: false,
    refresh,
  });
  return { platform, state: "ok", report };
}

// ── leads & cash per channel ────────────────────────────────────────────

const LEAD_COLS =
  "id, email, source_platform, source_medium, source_content_tag, source_content_id, first_touch_content_id, application_data, application_partial, created_at, traffic_source_id";
const CALL_COLS =
  "lead_id, lead_email, created_at, source_connector, cancelled, showed, offer_made, closed, cash_collected_cents, contract_value_cents, original_currency";
const PAGE = 1000;

/** Every row of a query, a page at a time (PostgREST caps a response at 1000). */
async function all<T>(build: () => Db): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return out;
  }
}

function dayAfter(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

export async function loadSalesBoard(
  db: Db,
  orgId: string,
  userId: string,
  from: string,
  to: string,
  deps: ContentDashDeps = {},
): Promise<CashReport> {
  await assertMember(db, orgId, userId);
  const w: Windows = windowsFor(from, to);
  const startIso = `${w.hasPrevious ? w.previousFrom : w.currentFrom}T00:00:00Z`;
  const endIso = dayAfter(w.currentTo);

  const [leads, calls] = await Promise.all([
    all<AscendLead>(() =>
      db
        .from("leads")
        .select(LEAD_COLS)
        .eq("org_id", orgId)
        .gte("created_at", startIso)
        .lt("created_at", endIso)
        .order("id"),
    ),
    all<AscendCall>(() =>
      db
        .from("calls")
        .select(CALL_COLS)
        .eq("org_id", orgId)
        .gte("created_at", startIso)
        .lt("created_at", endIso)
        .order("id"),
    ),
  ]);

  // Calls can belong to leads created before both windows.
  const have = new Set(leads.map((l) => l.id));
  const extra: AscendLead[] = [];
  const missing = Array.from(
    new Set(calls.map((c) => c.lead_id).filter((x): x is string => !!x && !have.has(x))),
  );
  for (let i = 0; i < missing.length; i += 200) {
    const { data, error } = await db
      .from("leads")
      .select(LEAD_COLS)
      .eq("org_id", orgId)
      .in("id", missing.slice(i, i + 200));
    if (error) throw new Error(error.message);
    extra.push(...((data ?? []) as AscendLead[]));
  }
  // As typed and lowercased, so either way a lead stored its email still matches.
  const emails = Array.from(
    new Set(
      calls
        .filter((c) => !c.lead_id && c.lead_email)
        .flatMap((c) => {
          const e = String(c.lead_email).trim();
          return [e, e.toLowerCase()];
        }),
    ),
  );
  for (let i = 0; i < emails.length; i += 200) {
    const { data, error } = await db
      .from("leads")
      .select(LEAD_COLS)
      .eq("org_id", orgId)
      .in("email", emails.slice(i, i + 200));
    if (error) throw new Error(error.message);
    extra.push(...((data ?? []) as AscendLead[]));
  }
  const knownLeads = [...leads, ...extra];

  // Paid traffic sources (Meta Ads, Google), as the Main Hub's Paid Ad Performance reads them.
  const { data: sources } = await db
    .from("traffic_sources")
    .select("id, category")
    .eq("org_id", orgId);
  const categoryOf = new Map(
    ((sources ?? []) as { id: string; category: string | null }[]).map((s) => [s.id, s.category]),
  );
  for (const l of knownLeads)
    l.traffic_category = l.traffic_source_id ? (categoryOf.get(l.traffic_source_id) ?? null) : null;

  const contentIds = Array.from(
    new Set(
      knownLeads
        .map((l) => l.source_content_id ?? l.first_touch_content_id)
        .filter((x): x is string => !!x),
    ),
  );
  const content = new Map<string, AscendContent>();
  for (let i = 0; i < contentIds.length; i += 200) {
    const { data, error } = await db
      .from("content_pieces")
      .select("id, title, platform, source_platform")
      .eq("org_id", orgId)
      .in("id", contentIds.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as AscendContent[]) content.set(r.id, r);
  }

  const fxRates = await ratesFor(calls, deps.fxRate);

  const inCurrent = (iso: string) =>
    iso.slice(0, 10) >= w.currentFrom && iso.slice(0, 10) <= w.currentTo;
  const board = buildCashBoard({
    current: {
      leads: leads.filter((l) => inCurrent(l.created_at)),
      calls: calls.filter((c) => inCurrent(c.created_at)),
    },
    previous: {
      leads: w.hasPrevious ? leads.filter((l) => !inCurrent(l.created_at)) : [],
      calls: w.hasPrevious ? calls.filter((c) => !inCurrent(c.created_at)) : [],
    },
    knownLeads,
    content,
    fxRates,
  });
  return { status: "ok", sample: false, ...board, fetchedAt: new Date().toISOString() };
}

/** USD rates for every non-USD (currency, day) on the calls; a pair with no rate stays missing. */
async function ratesFor(calls: AscendCall[], lookup?: FxLookup): Promise<HistoricalFxRateMap> {
  const pairs = new Map<string, { currency: string; date: string }>();
  for (const c of calls) {
    const cur = (c.original_currency ?? "USD").toUpperCase();
    if (cur === "USD" || !(c.cash_collected_cents || c.contract_value_cents)) continue;
    const date = c.created_at.slice(0, 10);
    pairs.set(`${cur}|${date}`, { currency: cur, date });
  }
  if (!pairs.size) return {};
  const fx: FxLookup =
    lookup ?? (async (cur, date) => (await import("./fx.server")).getHistoricalFxRate(cur, date));
  const out: HistoricalFxRateMap = {};
  await Promise.all(
    Array.from(pairs.entries()).map(async ([k, p]) => {
      out[k] = await fx(p.currency, p.date).catch(() => null);
    }),
  );
  return out;
}

// ── Main Hub: organic views ─────────────────────────────────────────────

export type OrganicViews =
  | { connected: false }
  | {
      connected: true;
      /** Views (impressions on LinkedIn) across the organic channels the workspace shows; null when none reported. */
      current: number | null;
      previous: number | null;
      hasPrevious: boolean;
      daily: { date: string; views: number }[];
      /** Channels that reported numbers, and ones that failed to load. */
      counted: string[];
      failed: string[];
    };

export async function loadOrganicViews(
  db: Db,
  orgId: string,
  userId: string,
  from: string,
  to: string,
  deps: ContentDashDeps = {},
): Promise<OrganicViews> {
  await assertMember(db, orgId, userId);
  const key = await windsorKey(db, orgId);
  if (!key) return { connected: false };
  const settings = await orgSettings(db, orgId);
  const organic = shownChannels(readEnabledChannels(settings)).filter((c) => c.kind === "organic");
  const w = windowsFor(from, to);
  const query = windsorQueryFn(key, orgId, deps.fetchImpl ?? fetch);
  const results = await Promise.all(
    organic.map(async (c) => {
      try {
        return { c, report: await getReport(c.id, w, query, { sample: false, refresh: false }) };
      } catch {
        return { c, report: null };
      }
    }),
  );
  let current: number | null = null;
  let previous: number | null = null;
  const byDay = new Map<string, number>();
  const counted: string[] = [];
  const failed: string[] = [];
  for (const { c, report } of results) {
    if (!report) {
      failed.push(c.name);
      continue;
    }
    if (report.status !== "ok") continue;
    const v = report.summary.views;
    if (v.current !== null) current = (current ?? 0) + v.current;
    if (v.previous !== null) previous = (previous ?? 0) + v.previous;
    for (const d of report.daily) byDay.set(d.date, (byDay.get(d.date) ?? 0) + d.views);
    counted.push(c.name);
  }
  const daily = Array.from(byDay.entries())
    .map(([date, views]) => ({ date, views }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { connected: true, current, previous, hasPrevious: w.hasPrevious, daily, counted, failed };
}
