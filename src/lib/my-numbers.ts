/**
 * "Your numbers" on Home: the signed-in rep's own cash collected, revenue
 * generated, commission and activity counts for a period.
 *
 * Counted exactly like the rep's own page, so the two never disagree:
 *   - Closers: their call reports (calls.closer_name), dated by the call.
 *   - Setters / dialers: their EOD reports (setter_activity.team_member_name).
 * Commission = the workspace's rate for the role (Settings → Commissions) ×
 * that cash, the same "Payout owed" the rep pages show. No rate set → no
 * commission figure, never an assumed one. Cash verified by real payments is
 * shown beside it when the workspace records payments; it is never added in.
 */
import { usdCentsForRow, type HistoricalFxRateMap } from "./currency";
import { localDate } from "./period-leaderboard";

export type RepKind = "closer" | "setter" | "dialer";

export function repKindOf(rosterRole: string | null | undefined): RepKind | null {
  if (rosterRole === "closer") return "closer";
  if (rosterRole === "dm_setter" || rosterRole === "setter") return "setter";
  if (rosterRole === "inbound_dialer") return "dialer";
  return null;
}

export type CommissionRates = {
  closerPct: number | null;
  setterPct: number | null;
  dialerPct: number | null;
};

export function commissionPctFor(kind: RepKind, rates: CommissionRates): number | null {
  const pct =
    kind === "closer" ? rates.closerPct : kind === "dialer" ? rates.dialerPct : rates.setterPct;
  return typeof pct === "number" && Number.isFinite(pct) ? pct : null;
}

export type RosterMember = { id: string; name: string; role: string; user_id: string | null };

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/**
 * The roster row that is this person: linked by account first, otherwise the
 * one rep whose name matches their profile name. Two matches = no guess.
 */
export function findMe(
  roster: RosterMember[],
  userId: string,
  displayName: string | null | undefined,
): { member: RosterMember; matchedBy: "account" | "name" } | null {
  const linked = roster.find((m) => m.user_id === userId && repKindOf(m.role));
  if (linked) return { member: linked, matchedBy: "account" };
  const name = norm(displayName);
  if (!name) return null;
  const byName = roster.filter((m) => !m.user_id && repKindOf(m.role) && norm(m.name) === name);
  return byName.length === 1 ? { member: byName[0], matchedBy: "name" } : null;
}

export type MyCallRow = {
  scheduled_for: string | null;
  created_at: string | null;
  showed: boolean | null;
  closed: boolean | null;
  status?: string | null;
  cancelled?: boolean | null;
  cash_collected_cents: number | null;
  contract_value_cents: number | null;
  original_currency?: string | null;
};

export type MyEodRow = {
  activity_date: string;
  cash_collected_cents: number | null;
  total_revenue_cents: number | null;
  calls_on_calendar: number | null;
  sets: number | null;
  live_calls: number | null;
  closes: number | null;
  dials: number | null;
  original_currency?: string | null;
};

export type MyNumbers = {
  kind: RepKind;
  name: string;
  cashCents: number;
  revenueCents: number;
  /** null pct = the workspace hasn't set a rate for this role. */
  commission: { pct: number | null; cents: number | null };
  /** Cash credited to them from real payments; null when the workspace records none. */
  verified: { cents: number; payments: number } | null;
  counts: {
    booked: number;
    showed: number;
    closes: number;
    payments: number | null;
    applications: number | null;
    dials: number | null;
  };
  /** One point per day of the period, oldest first ("YYYY-MM-DD"). */
  daily: { d: string; cash: number; revenue: number }[];
  fxIncomplete: boolean;
};

/** Every date from `from` to `to` inclusive (capped at 400 days). */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const [y, m, d] = from.split("-").map(Number);
  const cur = new Date(Date.UTC(y, m - 1, d));
  for (let i = 0; i < 400; i++) {
    const iso = cur.toISOString().slice(0, 10);
    if (iso > to) break;
    out.push(iso);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

export function buildMyNumbers(input: {
  kind: RepKind;
  name: string;
  from: string;
  to: string;
  timeZone: string;
  calls: MyCallRow[];
  eod: MyEodRow[];
  /** Applications from leads assigned to them (setters/dialers); null for closers. */
  applications: number | null;
  verified: { cents: number; payments: number } | null;
  rates: CommissionRates;
  fxRates: HistoricalFxRateMap;
}): MyNumbers {
  const { kind, from, to, timeZone, fxRates } = input;
  const days = datesBetween(from, to);
  const byDay = new Map(days.map((d) => [d, { d, cash: 0, revenue: 0 }]));
  let cash = 0;
  let revenue = 0;
  let booked = 0;
  let showed = 0;
  let closes = 0;
  let dials = 0;
  let fxIncomplete = false;
  const inRange = (d: string) => !!d && d >= from && d <= to;

  if (kind === "closer") {
    for (const c of input.calls) {
      const when = c.scheduled_for ?? c.created_at;
      if (!when) continue;
      const day = localDate(when, timeZone);
      if (!inRange(day)) continue;
      const fxDate = when.slice(0, 10);
      const ca = usdCentsForRow(c.cash_collected_cents, c.original_currency, fxDate, fxRates);
      const rv = usdCentsForRow(c.contract_value_cents, c.original_currency, fxDate, fxRates);
      if (ca.excluded || rv.excluded) fxIncomplete = true;
      cash += ca.usd;
      revenue += rv.usd;
      const point = byDay.get(day);
      if (point) {
        point.cash += ca.usd;
        point.revenue += rv.usd;
      }
      if (!c.cancelled) booked += 1;
      if (c.showed) showed += 1;
      if (c.closed || c.status === "closed") closes += 1;
    }
  } else {
    for (const r of input.eod) {
      if (!inRange(r.activity_date)) continue;
      const ca = usdCentsForRow(
        r.cash_collected_cents,
        r.original_currency,
        r.activity_date,
        fxRates,
      );
      const rv = usdCentsForRow(
        r.total_revenue_cents,
        r.original_currency,
        r.activity_date,
        fxRates,
      );
      if (ca.excluded || rv.excluded) fxIncomplete = true;
      cash += ca.usd;
      revenue += rv.usd;
      const point = byDay.get(r.activity_date);
      if (point) {
        point.cash += ca.usd;
        point.revenue += rv.usd;
      }
      // A setter's "booked" is their sets: calls_on_calendar defaults to 0,
      // so preferring it would hide the sets they logged.
      booked += r.sets ?? 0;
      showed += r.live_calls ?? 0;
      closes += r.closes ?? 0;
      dials += r.dials ?? 0;
    }
  }

  const pct = commissionPctFor(kind, input.rates);
  return {
    kind,
    name: input.name,
    cashCents: cash,
    revenueCents: revenue,
    commission: { pct, cents: pct == null ? null : Math.round((cash * pct) / 100) },
    verified: input.verified,
    counts: {
      booked,
      showed,
      closes,
      payments: input.verified ? input.verified.payments : null,
      applications: kind === "closer" ? null : input.applications,
      dials: kind === "dialer" ? dials : null,
    },
    daily: days.map((d) => byDay.get(d)!),
    fxIncomplete,
  };
}

export type MyPeriod = "today" | "week" | "month" | "last_month";

export const MY_PERIODS: { key: MyPeriod; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "last_month", label: "Last month" },
];

/** The dates a period covers, given today's date ("YYYY-MM-DD"). Weeks start Monday. */
export function periodRange(period: MyPeriod, today: string): { from: string; to: string } {
  const [y, m, d] = today.split("-").map(Number);
  const iso = (dt: Date) => dt.toISOString().slice(0, 10);
  if (period === "today") return { from: today, to: today };
  if (period === "week") {
    const t = new Date(Date.UTC(y, m - 1, d));
    t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
    return { from: iso(t), to: today };
  }
  if (period === "month") return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: today };
  return {
    from: iso(new Date(Date.UTC(y, m - 2, 1))),
    to: iso(new Date(Date.UTC(y, m - 1, 0))),
  };
}
