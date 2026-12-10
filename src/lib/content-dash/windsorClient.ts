/**
 * Thin client for the Windsor.ai connectors API. One API key covers every connector
 * (instagram, tiktok_organic, youtube, linkedin_organic, facebook) the workspace has
 * connected in Windsor. Field lists: https://windsor.ai/data-field/<connector>/
 *
 * Server-only in practice: the key is read from connector_oauth_tokens by
 * content-dash.server.ts and never sent to the browser.
 */

export const WINDSOR_BASE = "https://connectors.windsor.ai";
const CACHE_TTL_MS = 15 * 60 * 1000;

export type WindsorRow = Record<string, unknown>;

export interface QueryOptions {
  dateFrom?: string;
  dateTo?: string;
  datePreset?: string;
  forceRefresh?: boolean;
}

/** What the platform loaders call. Live: Windsor over HTTP. Demo mode: an in-memory fake (./sample). */
export type QueryFn = (
  connector: string,
  fields: string[],
  options?: QueryOptions,
) => Promise<WindsorRow[]>;

type FetchImpl = typeof fetch;

const cache = new Map<string, { rows: WindsorRow[]; expiresAt: number }>();

/**
 * A QueryFn for one workspace's key. `scope` (the workspace id) is part of
 * the cache key so two workspaces never share cached rows; the key itself is
 * kept out of it.
 */
export function windsorQueryFn(
  apiKey: string,
  scope: string,
  fetchImpl: FetchImpl = fetch,
  now: () => number = Date.now,
): QueryFn {
  return async (connector, fields, options = {}) => {
    const params = new URLSearchParams({ fields: fields.join(",") });
    if (options.dateFrom) params.set("date_from", options.dateFrom);
    if (options.dateTo) params.set("date_to", options.dateTo);
    if (options.datePreset) params.set("date_preset", options.datePreset);

    const cacheKey = `${scope}|${connector}?${params.toString()}`;
    const hit = cache.get(cacheKey);
    if (!options.forceRefresh && hit && hit.expiresAt > now()) return hit.rows;

    params.set("api_key", apiKey);
    let res: Response;
    try {
      res = await fetchImpl(`${WINDSOR_BASE}/${connector}?${params.toString()}`, {
        cache: "no-store",
      });
    } catch {
      throw new Error("Couldn't reach Windsor.ai. Try again in a minute.");
    }
    if (res.status === 401 || res.status === 403)
      throw new Error("Windsor.ai didn't accept the API key. Reconnect it on Integrations.");
    if (res.status === 429)
      throw new Error("Windsor.ai is rate-limiting requests right now. Try again in a minute.");
    if (!res.ok) throw new Error(`Windsor.ai answered ${res.status} for ${connector}.`);
    const rows = extractRows(await res.json().catch(() => null));
    cache.set(cacheKey, { rows, expiresAt: now() + CACHE_TTL_MS });
    return rows;
  };
}

/** Drop a workspace's cached rows (after it reconnects or disconnects Windsor). */
export function clearWindsorCache(scope: string) {
  for (const k of cache.keys()) if (k.startsWith(`${scope}|`)) cache.delete(k);
}

export function extractRows(payload: unknown): WindsorRow[] {
  if (Array.isArray(payload)) return payload as WindsorRow[];
  if (payload && typeof payload === "object") {
    const data = (payload as Record<string, unknown>).data;
    if (Array.isArray(data)) return data as WindsorRow[];
  }
  return [];
}

export function num(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function str(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

/** Windsor percent fields come back either as 0..1 or 0..100 depending on the connector; normalise to 0..1. */
export function pct(value: unknown): number | null {
  const n = numOrNull(value);
  if (n === null) return null;
  return n > 1 ? n / 100 : n;
}

/** Latest value of a field across rows (rows sorted by date ascending first). */
export function latest(rows: WindsorRow[], field: string): number | null {
  const sorted = [...rows].sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));
  for (let i = sorted.length - 1; i >= 0; i--) {
    const v = numOrNull(sorted[i][field]);
    if (v !== null) return v;
  }
  return null;
}

/** Group rows by an id field and sum numeric fields; keeps the first non-empty text value for the rest. */
export function groupBy(rows: WindsorRow[], idField: string): WindsorRow[] {
  const groups = new Map<string, WindsorRow>();
  for (const row of rows) {
    const id = str(row[idField]);
    if (!id) continue;
    const existing = groups.get(id);
    if (!existing) {
      groups.set(id, { ...row });
      continue;
    }
    for (const [k, v] of Object.entries(row)) {
      if (typeof v === "number" && typeof existing[k] === "number") {
        existing[k] = (existing[k] as number) + v;
      } else if (existing[k] === null || existing[k] === undefined || existing[k] === "") {
        existing[k] = v;
      }
    }
  }
  return Array.from(groups.values());
}
