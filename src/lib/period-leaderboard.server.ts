import type { SupabaseClient } from "@supabase/supabase-js";
import { collectFxPairs, type HistoricalFxRateMap } from "./currency";
import { buildPeriodBoard, type PeriodBoard, type PeriodRows } from "./period-leaderboard";

type RateLookup = (currency: string, date: string) => Promise<{ rate: number } | null>;

const PAGE = 1000;
const MAX_PAGES = 100;

/** Every row a query matches, a page at a time (PostgREST returns at most 1,000). */
async function allRows<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const { data, error } = await page(i * PAGE, i * PAGE + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/**
 * The workspace's whole history, totalled by month, week and day, for the
 * Main Hub's Best periods board. Reads through the caller's own RLS-scoped
 * client, always pinned to their active workspace.
 */
export async function getPeriodBoard(
  supabase: SupabaseClient,
  userId: string,
  timeZone: string,
  rateFor?: RateLookup,
): Promise<PeriodBoard> {
  const { activeOrgId } = await import("./active-workspace.server");
  const orgId = await activeOrgId(supabase, userId);

  const [payments, leads, calls, setter] = await Promise.all([
    allRows<PeriodRows["payments"][number]>((a, b) =>
      supabase
        .from("payments")
        .select("amount_cents, collected_at")
        .eq("org_id", orgId)
        .in("status", ["paid", "partial"])
        .order("id")
        .range(a, b),
    ),
    allRows<PeriodRows["leads"][number]>((a, b) =>
      supabase.from("leads").select("created_at").eq("org_id", orgId).order("id").range(a, b),
    ),
    allRows<PeriodRows["calls"][number]>((a, b) =>
      supabase
        .from("calls")
        .select(
          "created_at, scheduled_for, showed, closed, cash_collected_cents, contract_value_cents, original_currency",
        )
        .eq("org_id", orgId)
        .order("id")
        .range(a, b),
    ),
    allRows<PeriodRows["setter"][number]>((a, b) =>
      supabase
        .from("setter_activity")
        .select(
          "activity_date, cash_collected_cents, calls_on_calendar, sets, live_calls, closes, dials, original_currency",
        )
        .eq("org_id", orgId)
        .order("id")
        .range(a, b),
    ),
  ]);

  const pairs = new Map<string, { currency: string; date: string }>();
  for (const p of [
    ...collectFxPairs(
      calls,
      (c) => c.original_currency,
      (c) => c.scheduled_for?.slice(0, 10) ?? c.created_at?.slice(0, 10),
    ),
    ...collectFxPairs(
      setter,
      (s) => s.original_currency,
      (s) => s.activity_date,
    ),
  ]) {
    pairs.set(`${p.currency}|${p.date}`, p);
  }
  const lookup: RateLookup =
    rateFor ?? (async (c, d) => (await import("./fx.server")).getHistoricalFxRate(c, d));
  const fxRates: HistoricalFxRateMap = Object.fromEntries(
    await Promise.all(
      Array.from(pairs.entries()).map(async ([k, p]) => [k, await lookup(p.currency, p.date)]),
    ),
  );

  return buildPeriodBoard({ payments, leads, calls, setter }, timeZone, fxRates);
}
