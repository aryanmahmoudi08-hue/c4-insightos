import type { SupabaseClient } from "@supabase/supabase-js";
import { collectFxPairs, type HistoricalFxRateMap } from "./currency";
import {
  buildMyNumbers,
  findMe,
  repKindOf,
  type MyCallRow,
  type MyEodRow,
  type MyNumbers,
  type RosterMember,
} from "./my-numbers";

type RateLookup = (currency: string, date: string) => Promise<{ rate: number } | null>;

export type MyNumbersResult =
  | { status: "ok"; numbers: MyNumbers; matchedBy: "account" | "name" }
  /** No roster row is this person, so there's nothing to count. */
  | { status: "not_on_roster" };

const shiftDay = (iso: string, days: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
/** A name as an exact, case-insensitive ilike pattern. */
const exactLike = (s: string) => s.trim().replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The signed-in rep's own numbers for `from`–`to` (dates in `timeZone`).
 * Reads through the caller's RLS-scoped client, pinned to their active
 * workspace; only ever returns the caller's own rows.
 */
export async function getMyNumbers(
  supabase: SupabaseClient,
  userId: string,
  input: { from: string; to: string; timeZone: string },
  deps: {
    rateFor?: RateLookup;
    verifiedFor?: (
      orgId: string,
      memberId: string,
      kind: "closer" | "setter",
    ) => Promise<{ cents: number; payments: number } | null>;
  } = {},
): Promise<MyNumbersResult> {
  const { activeOrgId } = await import("./active-workspace.server");
  const orgId = await activeOrgId(supabase, userId);
  // dm_setter_member_id and a few columns are ahead of the generated types.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [{ data: roster, error: rErr }, { data: profile }] = await Promise.all([
    db.from("team_members").select("id, name, role, user_id").eq("org_id", orgId),
    db.from("profiles").select("display_name").eq("id", userId).maybeSingle(),
  ]);
  if (rErr) throw new Error(rErr.message);
  const me = findMe((roster ?? []) as RosterMember[], userId, profile?.display_name);
  if (!me) return { status: "not_on_roster" };
  const kind = repKindOf(me.member.role)!;
  const name = me.member.name;

  // Widen by a day each side; buildMyNumbers keeps only the caller's local days.
  const lo = `${shiftDay(input.from, -1)}T00:00:00Z`;
  const hi = `${shiftDay(input.to, 1)}T23:59:59Z`;

  // A call is theirs by account (calls.closer_id, written on newer reports)
  // or, on older reports with no closer_id, by the closer name on it.
  const CALL_COLS =
    "scheduled_for, created_at, showed, closed, status, cancelled, cash_collected_cents, contract_value_cents, original_currency, self_booked";
  const inWindow = `and(scheduled_for.gte.${lo},scheduled_for.lte.${hi}),and(scheduled_for.is.null,created_at.gte.${lo},created_at.lte.${hi})`;
  const none = Promise.resolve({ data: [], error: null });
  const callsByAccount =
    kind === "closer" && me.member.user_id
      ? db
          .from("calls")
          .select(CALL_COLS)
          .eq("org_id", orgId)
          .eq("closer_id", me.member.user_id)
          .or(inWindow)
          .limit(5000)
      : none;
  const callsByName =
    kind === "closer"
      ? db
          .from("calls")
          .select(CALL_COLS)
          .eq("org_id", orgId)
          .is("closer_id", null)
          .ilike("closer_name", exactLike(name))
          .or(inWindow)
          .limit(5000)
      : none;
  const callsQ = Promise.all([callsByAccount, callsByName]).then(([a, b]) => ({
    data: [...(a.data ?? []), ...(b.data ?? [])],
    error: a.error ?? b.error,
  }));
  const eodQ =
    kind === "closer"
      ? Promise.resolve({ data: [], error: null })
      : db
          .from("setter_activity")
          .select(
            "activity_date, cash_collected_cents, total_revenue_cents, calls_on_calendar, sets, live_calls, closes, dials, original_currency",
          )
          .eq("org_id", orgId)
          .ilike("team_member_name", exactLike(name))
          .gte("activity_date", input.from)
          .lte("activity_date", input.to)
          .limit(5000);
  // Applications from leads assigned to this setter (by account or by
  // their link / claim), full applications only.
  const owners = [`dm_setter_member_id.eq.${me.member.id}`];
  if (me.member.user_id) owners.push(`assigned_setter_id.eq.${me.member.user_id}`);
  const appsQ =
    kind === "closer"
      ? Promise.resolve({ data: null, error: null })
      : db
          .from("leads")
          .select("created_at")
          .eq("org_id", orgId)
          .or(owners.join(","))
          .eq("application_partial", false)
          .neq("application_data", "{}")
          .gte("created_at", lo)
          .lte("created_at", hi)
          .limit(5000);
  const settingsQ = db.from("organizations").select("settings").eq("id", orgId).single();

  const [calls, eod, apps, settings] = await Promise.all([callsQ, eodQ, appsQ, settingsQ]);
  for (const r of [calls, eod, apps, settings]) if (r.error) throw new Error(r.error.message);

  const callRows = (calls.data ?? []) as MyCallRow[];
  const eodRows = (eod.data ?? []) as MyEodRow[];
  const { parseStoredSettings } = await import("./workspace-settings.functions");
  const rates = parseStoredSettings(
    (settings.data?.settings ?? {}) as Record<string, unknown>,
  ).commissions;

  const { localDate } = await import("./period-leaderboard");
  const applications =
    apps.data == null
      ? null
      : (apps.data as { created_at: string }[]).filter((l) => {
          const d = localDate(l.created_at, input.timeZone);
          return d >= input.from && d <= input.to;
        }).length;

  const pairs = new Map<string, { currency: string; date: string }>();
  for (const p of [
    ...collectFxPairs(
      callRows,
      (c) => c.original_currency,
      (c) => (c.scheduled_for ?? c.created_at)?.slice(0, 10),
    ),
    ...collectFxPairs(
      eodRows,
      (r) => r.original_currency,
      (r) => r.activity_date,
    ),
  ])
    pairs.set(`${p.currency}|${p.date}`, p);
  const lookup: RateLookup =
    deps.rateFor ?? (async (c, d) => (await import("./fx.server")).getHistoricalFxRate(c, d));
  const fxRates: HistoricalFxRateMap = Object.fromEntries(
    await Promise.all(
      [...pairs.entries()].map(async ([k, p]) => [k, await lookup(p.currency, p.date)]),
    ),
  );

  const verifiedFor = deps.verifiedFor ?? verifiedCashFor(userId, input.from, input.to);
  const verified = await verifiedFor(orgId, me.member.id, kind === "closer" ? "closer" : "setter");

  return {
    status: "ok",
    matchedBy: me.matchedBy,
    numbers: buildMyNumbers({
      kind,
      memberId: me.member.id,
      name,
      from: input.from,
      to: input.to,
      timeZone: input.timeZone,
      calls: callRows,
      eod: eodRows,
      applications,
      verified,
      rates,
      fxRates,
    }),
  };
}

/**
 * Cash credited to a rep from real payments, by the same rules as the
 * Payments page (rep-credit.ts). Null when the workspace has never recorded
 * a payment: "verified" would only ever read $0 there, which isn't true.
 */
function verifiedCashFor(userId: string, from: string, to: string) {
  return async (orgId: string, memberId: string, kind: "closer" | "setter") => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { count } = await supabaseAdmin
      .from("payments")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId);
    if (!count) return null;
    const { repCashReport } = await import("./rep-cash.server");
    const report = await repCashReport(orgId, userId, from, to);
    const mine = report.reps.find((r) => r.memberId === memberId);
    return {
      cents: mine ? (kind === "closer" ? mine.closerCents : mine.setterCents) : 0,
      payments: mine?.payments ?? 0,
    };
  };
}
