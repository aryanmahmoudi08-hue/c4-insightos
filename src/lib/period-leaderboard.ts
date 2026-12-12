/**
 * Best periods: rank the workspace's months, weeks or days by one metric
 * ("January was our best cash month, February second").
 *
 * Every metric is counted the way the Main Hub counts it for the same dates,
 * so a month's number here matches the hub with that month picked:
 *   - Cash collected = the larger of processor payments (paid / partial) and
 *     what the sales team logged (calls + EOD reports). The two usually record
 *     the same dollars, so they're never added together.
 *   - Booked / Showed / Closes = the larger of call rows and EOD reports, same
 *     reason.
 * Money is USD cents. A non-USD row with no exchange rate is left out, never
 * guessed, and flagged.
 */
import { usdCentsForRow, type HistoricalFxRateMap } from "./currency";

export type PeriodGrain = "month" | "week" | "day";

export const PERIOD_GRAINS: { key: PeriodGrain; label: string; plural: string }[] = [
  { key: "month", label: "Month", plural: "months" },
  { key: "week", label: "Week", plural: "weeks" },
  { key: "day", label: "Day", plural: "days" },
];

export type PeriodMetricKey =
  "cash" | "revenue" | "payments" | "leads" | "booked" | "showed" | "closes" | "sets" | "dials";

export const PERIOD_METRICS: {
  key: PeriodMetricKey;
  label: string;
  money: boolean;
  /** What the #1 spot means, in a sentence. */
  explains: string;
}[] = [
  {
    key: "cash",
    label: "Cash collected",
    money: true,
    explains:
      "Money actually received. The larger of processor payments and what the sales team logged, so nothing is counted twice. Failed and refunded payments don't count.",
  },
  {
    key: "revenue",
    label: "Revenue generated",
    money: true,
    explains: "Total contract value of the deals closed on calls, paid yet or not.",
  },
  {
    key: "payments",
    label: "Payments",
    money: false,
    explains: "How many successful payments came in (paid or partly refunded).",
  },
  {
    key: "leads",
    label: "New leads",
    money: false,
    explains: "Leads created: applications, opt-ins, DMs and every other source.",
  },
  {
    key: "booked",
    label: "Calls booked",
    money: false,
    explains:
      "Sales calls booked, from call records or the team's EOD reports, whichever is higher.",
  },
  {
    key: "showed",
    label: "Calls showed",
    money: false,
    explains: "Booked calls where the lead turned up.",
  },
  {
    key: "closes",
    label: "Closes",
    money: false,
    explains: "Deals closed, from call records or the team's EOD reports, whichever is higher.",
  },
  {
    key: "sets",
    label: "Sets",
    money: false,
    explains: "Calls set by setters and dialers, from their EOD reports.",
  },
  {
    key: "dials",
    label: "Dials",
    money: false,
    explains: "Outbound dials, from the reps' EOD reports.",
  },
];

export type PeriodRows = {
  /** Only paid / partial payments; amount_cents is already USD. */
  payments: { amount_cents: number | null; collected_at: string | null }[];
  leads: { created_at: string | null }[];
  calls: {
    created_at: string | null;
    scheduled_for?: string | null;
    showed: boolean | null;
    closed: boolean | null;
    cash_collected_cents: number | null;
    contract_value_cents: number | null;
    original_currency?: string | null;
  }[];
  setter: {
    activity_date: string;
    cash_collected_cents: number | null;
    calls_on_calendar: number | null;
    sets: number | null;
    live_calls: number | null;
    closes: number | null;
    dials: number | null;
    original_currency?: string | null;
  }[];
};

export type PeriodTotals = Record<PeriodMetricKey, number> & { key: string };

export type PeriodBoard = {
  grains: Record<PeriodGrain, PeriodTotals[]>;
  /** Some non-USD money couldn't be converted and was left out. */
  fxIncomplete: boolean;
};

const formatters = new Map<string, Intl.DateTimeFormat | null>();
function formatterFor(timeZone: string): Intl.DateTimeFormat | null {
  if (!formatters.has(timeZone)) {
    try {
      formatters.set(
        timeZone,
        new Intl.DateTimeFormat("en-CA", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }),
      );
    } catch {
      formatters.set(timeZone, null); // unknown zone: fall back to UTC
    }
  }
  return formatters.get(timeZone) ?? null;
}

/** The calendar date ("2026-12-11") a timestamp falls on in `timeZone`. */
export function localDate(ts: string, timeZone: string): string {
  // A bare date has no time to shift.
  if (/^\d{4}-\d{2}-\d{2}$/.test(ts)) return ts;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return formatterFor(timeZone)?.format(d) ?? d.toISOString().slice(0, 10);
}

/** The period a calendar date belongs to: "2026-12", the Monday "2026-12-07", or the date. */
export function periodKey(date: string, grain: PeriodGrain): string {
  if (grain === "month") return date.slice(0, 7);
  if (grain === "day") return date;
  const [y, m, d] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const back = (utc.getUTCDay() + 6) % 7; // Monday = 0
  utc.setUTCDate(utc.getUTCDate() - back);
  return utc.toISOString().slice(0, 10);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function periodLabel(key: string, grain: PeriodGrain): string {
  const [y, m, d] = key.split("-").map(Number);
  if (grain === "month") return `${MONTHS[m - 1]} ${y}`;
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (grain === "week") return `Week of ${MONTHS[m - 1]} ${d}, ${y}`;
  return `${DAYS[dow]}, ${MONTHS[m - 1]} ${d}, ${y}`;
}

type Acc = {
  payCash: number;
  callCash: number;
  setterCash: number;
  revenue: number;
  payments: number;
  leads: number;
  callBooked: number;
  setterBooked: number;
  callShowed: number;
  setterShowed: number;
  callCloses: number;
  setterCloses: number;
  sets: number;
  dials: number;
};

const emptyAcc = (): Acc => ({
  payCash: 0,
  callCash: 0,
  setterCash: 0,
  revenue: 0,
  payments: 0,
  leads: 0,
  callBooked: 0,
  setterBooked: 0,
  callShowed: 0,
  setterShowed: 0,
  callCloses: 0,
  setterCloses: 0,
  sets: 0,
  dials: 0,
});

/** Totals for every month, week and day that has any activity. */
export function buildPeriodBoard(
  rows: PeriodRows,
  timeZone: string,
  fxRates: HistoricalFxRateMap,
): PeriodBoard {
  let fxIncomplete = false;
  const byGrain: Record<PeriodGrain, Map<string, Acc>> = {
    month: new Map(),
    week: new Map(),
    day: new Map(),
  };
  const add = (date: string, fn: (a: Acc) => void) => {
    if (!date) return;
    for (const g of ["month", "week", "day"] as PeriodGrain[]) {
      const k = periodKey(date, g);
      const acc = byGrain[g].get(k) ?? emptyAcc();
      fn(acc);
      byGrain[g].set(k, acc);
    }
  };

  for (const p of rows.payments) {
    if (!p.collected_at) continue;
    add(localDate(p.collected_at, timeZone), (a) => {
      a.payCash += Number(p.amount_cents) || 0;
      a.payments += 1;
    });
  }
  for (const l of rows.leads) {
    if (!l.created_at) continue;
    add(localDate(l.created_at, timeZone), (a) => {
      a.leads += 1;
    });
  }
  for (const c of rows.calls) {
    if (!c.created_at) continue;
    // Same exchange-rate date the hub uses for a call.
    const fxDate = c.scheduled_for?.slice(0, 10) ?? c.created_at.slice(0, 10);
    const cash = usdCentsForRow(c.cash_collected_cents, c.original_currency, fxDate, fxRates);
    const rev = usdCentsForRow(c.contract_value_cents, c.original_currency, fxDate, fxRates);
    if (cash.excluded || rev.excluded) fxIncomplete = true;
    add(localDate(c.created_at, timeZone), (a) => {
      a.callCash += cash.usd;
      a.revenue += rev.usd;
      a.callBooked += 1;
      if (c.showed) a.callShowed += 1;
      if (c.closed) a.callCloses += 1;
    });
  }
  for (const s of rows.setter) {
    const cash = usdCentsForRow(
      s.cash_collected_cents,
      s.original_currency,
      s.activity_date,
      fxRates,
    );
    if (cash.excluded) fxIncomplete = true;
    add(s.activity_date, (a) => {
      a.setterCash += cash.usd;
      a.setterBooked += s.calls_on_calendar ?? s.sets ?? 0;
      a.setterShowed += s.live_calls ?? 0;
      a.setterCloses += s.closes ?? 0;
      a.sets += s.sets ?? 0;
      a.dials += s.dials ?? 0;
    });
  }

  const finish = (m: Map<string, Acc>): PeriodTotals[] =>
    Array.from(m.entries())
      .map(([key, a]) => ({
        key,
        cash: Math.max(a.payCash, a.callCash + a.setterCash),
        revenue: a.revenue,
        payments: a.payments,
        leads: a.leads,
        booked: Math.max(a.callBooked, a.setterBooked),
        showed: Math.max(a.callShowed, a.setterShowed),
        closes: Math.max(a.callCloses, a.setterCloses),
        sets: a.sets,
        dials: a.dials,
      }))
      .sort((x, y) => (x.key < y.key ? -1 : 1));

  return {
    grains: { month: finish(byGrain.month), week: finish(byGrain.week), day: finish(byGrain.day) },
    fxIncomplete,
  };
}

export type RankedPeriod = { key: string; label: string; value: number; rank: number };

export type PeriodRanking = {
  top: RankedPeriod[];
  /** The period we're in now, if it has any of this metric. */
  current: (RankedPeriod & { of: number }) | null;
  /** How many periods have any of this metric. */
  counted: number;
};

/**
 * The best `limit` periods for one metric, biggest first. A period with none
 * of the metric isn't ranked. Ties: the more recent period first.
 */
export function rankPeriods(
  periods: PeriodTotals[],
  metric: PeriodMetricKey,
  grain: PeriodGrain,
  today: string,
  limit = 5,
): PeriodRanking {
  const ranked = periods
    .filter((p) => p[metric] > 0)
    .sort((a, b) => b[metric] - a[metric] || (a.key < b.key ? 1 : -1))
    .map((p, i) => ({
      key: p.key,
      label: periodLabel(p.key, grain),
      value: p[metric],
      rank: i + 1,
    }));
  const nowKey = periodKey(today, grain);
  const cur = ranked.find((p) => p.key === nowKey);
  return {
    top: ranked.slice(0, limit),
    current: cur ? { ...cur, of: ranked.length } : null,
    counted: ranked.length,
  };
}
